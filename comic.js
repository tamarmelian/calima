// Calima: modo cómic. Un modelo de texto del pod escribe el guion (páginas, viñetas, diálogos),
// el modelo de imagen dibuja cada viñeta y la app monta las páginas con sus bocadillos.
import { sizeFor, ratioOf } from './data.js';
import { $, h, toast, store, gallery, loadBitmap, makeThumb, toJpeg } from './core.js';
import { caps, uploadRef, short, explain } from './runpod.js';

const PAGE_W = 1240;
const PAGE_H = 1754;
const MARGIN = 44;
const GUTTER = 22;
// Viñetas por fila según cuántas tenga la página.
const LAYOUTS = { 1: [1], 2: [1, 1], 3: [1, 2], 4: [2, 2], 5: [2, 1, 2], 6: [2, 2, 2] };
const AUTO_COUNTS = [4, 5, 3, 5, 4, 6, 4, 5, 3, 4];

// ----------------------------------------------------------------- modelo de texto
export function llmGraph({ llm, prompt, image, maxLength = 1200, seed = 1 }) {
  const g = {
    1: { class_type: 'CLIPLoader', inputs: { clip_name: llm, type: 'stable_diffusion' } },
    3: {
      class_type: 'TextGenerate',
      inputs: {
        clip: ['1', 0], prompt, max_length: maxLength, thinking: false,
        sampling_mode: 'on', 'sampling_mode.temperature': 0.75, 'sampling_mode.top_k': 64, 'sampling_mode.top_p': 0.95,
        'sampling_mode.min_p': 0.05, 'sampling_mode.repetition_penalty': 1.05, 'sampling_mode.seed': seed,
      },
    },
    4: { class_type: 'PreviewAny', inputs: { source: ['3', 0] } },
  };
  if (image) {
    g[2] = { class_type: 'LoadImage', inputs: { image } };
    g[3].inputs.image = ['2', 0];
  }
  return g;
}

/** Saca el primer objeto JSON de la respuesta del modelo, tolerando texto o vallas alrededor. */
export function parseJson(text) {
  const s = String(text || '').replace(/```(?:json)?/gi, '');
  const a = s.indexOf('{');
  if (a < 0) throw new Error('sin JSON');
  let depth = 0; let str = false; let esc = false;
  for (let i = a; i < s.length; i++) {
    const c = s[i];
    if (str) { if (esc) esc = false; else if (c === '\\') esc = true; else if (c === '"') str = false; continue; }
    if (c === '"') str = true;
    else if (c === '{') depth++;
    else if (c === '}' && --depth === 0) return JSON.parse(s.slice(a, i + 1).replace(/,\s*([}\]])/g, '$1'));
  }
  throw new Error('JSON cortado');
}

const lookRule = (mode) => (mode === 'tags'
  ? 'a comma-separated list of short English visual tags (gender and age group, hair color and style, eye color, skin tone, body build, outfit with colors, one or two distinctive features)'
  : 'one English sentence describing gender and age group, hair, eyes, skin tone, build, outfit with colors and one or two distinctive features');

export function describePrompt(mode) {
  return `Look at the character in this image. Write ${lookRule(mode)}. Describe only what is visible. Do not mention the background, the art style or the pose. Answer with the description only.`;
}

export function outlinePrompt({ idea, pages, chars, mode }) {
  const given = chars.filter((c) => c.name && c.look).map((c) => `- ${c.name}: ${c.look}`).join('\n');
  return `You are a professional comic book writer. Plan a ${pages}-page comic from this idea (the idea may be in Spanish):
"""${idea}"""
${given ? `Use these characters exactly as described, keeping their names and looks:\n${given}\nYou may add at most two more characters if the story needs them.` : 'Invent two to four main characters.'}
Rules:
- All characters are adults.
- Keep every character as the kind of being the idea says (a cat stays a cat, a demon goat stays a demon goat, a robot stays a robot). Do not turn animals or creatures into humans; describe them as that creature.
- "look" is ${lookRule(mode)}. It must stay identical through the whole comic.
- "summary" is one sentence in Spanish saying what happens on that page. The story needs a clear beginning, a turn and an ending on the last page.
Answer with JSON only, no extra text, in exactly this shape:
{"title":"título en español","characters":[{"name":"Name","look":"..."}],"pages":[{"summary":"..."}]}
The "pages" array must have exactly ${pages} items, each an object with a "summary".`;
}

export function pagePrompt({ script, index, panels, mode }) {
  const cast = script.characters.map((c) => c.name).join(', ');
  const plan = script.pages.map((p, i) => `${i + 1}. ${p.summary}`).join('\n');
  const scene = mode === 'tags'
    ? 'a comma-separated list of short English visual tags: what each character is doing, their expression, the setting, lighting and mood. Do not describe hair or clothes (they are added automatically). No names.'
    : 'one or two English sentences describing what is visible: who does what, expressions, setting, lighting and mood. Refer to characters by role (the woman, the old man), not by name, and do not describe hair or clothes.';
  return `You are a professional comic book writer. Comic title: "${script.title}". Characters: ${cast}.
Page plan:
${plan}
Write page ${index + 1} as exactly ${panels} panels that tell: "${script.pages[index].summary}"
For each panel give:
- "shot": one of "wide shot", "medium shot", "close-up", "extreme close-up", "low angle shot", "high angle shot", "over the shoulder shot". Vary them.
- "scene": ${scene}
- "who": array with the names of the characters visible in the panel (at most two; use [] for scenery).
- "caption": a short narration box in Spanish, or "" if not needed.
- "dialogue": array of at most two lines, each {"who":"Name","text":"line in Spanish, under 14 words"}. Use [] for silent panels.
Answer with JSON only, in exactly this shape:
{"panels":[{"shot":"...","scene":"...","who":["Name"],"caption":"...","dialogue":[{"who":"Name","text":"..."}]}]}
The "panels" array must have exactly ${panels} items. Each panel shows a different moment.`;
}

// ------------------------------------------------------------------ maquetación
export function slotsFor(count) {
  const rows = LAYOUTS[Math.min(6, Math.max(1, count))];
  const rowH = (PAGE_H - MARGIN * 2 - 56 - GUTTER * (rows.length - 1)) / rows.length;
  const slots = [];
  rows.forEach((cols, r) => {
    const w = (PAGE_W - MARGIN * 2 - GUTTER * (cols - 1)) / cols;
    for (let c = 0; c < cols; c++) slots.push({ x: MARGIN + c * (w + GUTTER), y: MARGIN + r * (rowH + GUTTER), w, h: rowH });
  });
  return slots;
}

function wrap(ctx, text, maxW) {
  const lines = []; let line = '';
  for (const word of String(text).split(/\s+/)) {
    const next = line ? line + ' ' + word : word;
    if (ctx.measureText(next).width > maxW && line) { lines.push(line); line = word; } else line = next;
  }
  if (line) lines.push(line);
  return lines;
}

function box(ctx, x, y, w, hh, r, fill) {
  ctx.beginPath();
  if (ctx.roundRect) ctx.roundRect(x, y, w, hh, r); else ctx.rect(x, y, w, hh);
  ctx.fillStyle = fill; ctx.fill();
  ctx.lineWidth = 3; ctx.strokeStyle = '#111'; ctx.stroke();
}

function drawText(ctx, lines, x, y, lh) { lines.forEach((l, i) => ctx.fillText(l, x, y + i * lh)); }

/** Monta una página: viñetas recortadas a su hueco, cartelas de narración y bocadillos. */
export async function composePage(page, images, { title, number, total }) {
  const c = h('canvas', { width: PAGE_W, height: PAGE_H });
  const ctx = c.getContext('2d');
  ctx.fillStyle = '#f6f1e7'; ctx.fillRect(0, 0, PAGE_W, PAGE_H);
  ctx.textBaseline = 'top';
  const slots = slotsFor(page.panels.length);
  page.panels.forEach((panel, i) => {
    const s = slots[i]; const img = images[i];
    ctx.save();
    ctx.beginPath(); ctx.rect(s.x, s.y, s.w, s.h); ctx.clip();
    if (img) {
      const k = Math.max(s.w / img.width, s.h / img.height);
      ctx.drawImage(img, s.x + (s.w - img.width * k) / 2, s.y + (s.h - img.height * k) / 2, img.width * k, img.height * k);
    } else {
      ctx.fillStyle = '#d9d2c3'; ctx.fillRect(s.x, s.y, s.w, s.h);
      ctx.fillStyle = '#6b6457'; ctx.font = '500 32px "Mona Sans", sans-serif';
      ctx.fillText(panel.blocked ? 'Viñeta no generada' : 'Viñeta fallida', s.x + 24, s.y + 24);
    }
    ctx.restore();
    ctx.lineWidth = 5; ctx.strokeStyle = '#111'; ctx.strokeRect(s.x, s.y, s.w, s.h);

    const pad = 14; const maxW = Math.min(s.w - 48, 620);
    if (panel.caption) {
      ctx.font = '500 30px "Mona Sans", sans-serif';
      const lines = wrap(ctx, panel.caption, maxW - pad * 2);
      const w = Math.max(...lines.map((l) => ctx.measureText(l).width)) + pad * 2;
      box(ctx, s.x + 14, s.y + 14, w, lines.length * 38 + pad * 2 - 6, 4, '#fff1b8');
      ctx.fillStyle = '#111'; drawText(ctx, lines, s.x + 14 + pad, s.y + 14 + pad - 2, 38);
    }
    let y = s.y + s.h - 16;
    (panel.dialogue || []).slice(0, 2).reverse().forEach((d, n, all) => {
      ctx.font = '500 32px "Mona Sans", sans-serif';
      const lines = wrap(ctx, d.text, maxW - pad * 2);
      ctx.font = '700 20px "Mona Sans", sans-serif';
      const nameW = d.who ? ctx.measureText(d.who.toUpperCase()).width : 0;
      ctx.font = '500 32px "Mona Sans", sans-serif';
      const w = Math.max(nameW, ...lines.map((l) => ctx.measureText(l).width)) + pad * 2 + 8;
      const hh = lines.length * 40 + pad * 2 + (d.who ? 24 : 0) - 4;
      const right = (all.length - 1 - n) % 2 === 1;
      const x = right ? s.x + s.w - w - 16 : s.x + 16;
      y -= hh;
      box(ctx, x, y, w, hh, 22, '#fff');
      ctx.fillStyle = '#8a5a12';
      if (d.who) { ctx.font = '700 20px "Mona Sans", sans-serif'; ctx.fillText(d.who.toUpperCase(), x + pad + 4, y + pad - 3); }
      ctx.fillStyle = '#111'; ctx.font = '500 32px "Mona Sans", sans-serif';
      drawText(ctx, lines, x + pad + 4, y + pad + (d.who ? 23 : 0) - 2, 40);
      y -= 10;
    });
  });
  ctx.fillStyle = '#4a443a'; ctx.font = '500 22px "Mona Sans", sans-serif';
  ctx.fillText(title || '', MARGIN, PAGE_H - MARGIN - 26);
  const num = `${number} / ${total}`;
  ctx.fillText(num, PAGE_W - MARGIN - ctx.measureText(num).width, PAGE_H - MARGIN - 26);
  return new Promise((res) => c.toBlob(res, 'image/png'));
}

// ------------------------------------------------------------------------ interfaz
export function initComic(ctx) {
  const D = Object.assign({ idea: '', pages: 5, panels: 'auto', styleId: 'comic', chars: [], script: null }, store.get('comic', {}));
  const save = () => store.set('comic', D);
  const waiting = new Map();   // pid -> { res, rej } de trabajos de texto
  let run = null;              // dibujo en curso: { id, total, done, images: Map, pending: Map }
  let busy = '';

  const llmName = () => caps.clipsSingle.find((n) => /qwen3\.?5.*(4b|9b)/i.test(n)) || caps.clipsSingle.find((n) => /qwen3\.?5|gemma4/i.test(n));
  const mode = () => (ctx.familyMode() === 'tags' ? 'tags' : 'nl');

  async function ask(prompt, opts = {}) {
    const llm = llmName();
    if (!llm) throw new Error('Falta el modelo de texto en el pod (qwen3.5 en models/text_encoders).');
    const graph = llmGraph({ llm, prompt, image: opts.image, maxLength: opts.max || 1200, seed: Math.floor(Math.random() * 2 ** 31) });
    const job = await ctx.jobs.submit(graph, { kind: 'text', noStop: true }, opts.ref);
    return new Promise((res, rej) => waiting.set(job.pid, { res, rej }));
  }
  async function askJson(prompt, max) {
    try { return parseJson(await ask(prompt, { max })); } catch (e) {
      if (e.fatal) throw e;
      return parseJson(await ask(prompt, { max }));
    }
  }

  async function describe(file) {
    busy = 'Mirando al personaje…'; paint();
    try {
      const up = await uploadRef(await toJpeg(file), `pj-${Date.now().toString(36)}.jpg`);
      const look = (await ask(describePrompt(mode()), { image: up.image, max: 220, ref: up.file })).replace(/\s+/g, ' ').trim();
      D.chars.push({ name: `Personaje ${D.chars.length + 1}`, look, upload: true });
      save();
    } catch (e) { toast(e.message || explain(e), 6000); }
    busy = ''; paint();
  }

  async function write() {
    if (!D.idea.trim()) return toast('Cuenta de qué va el cómic.');
    busy = 'Escribiendo la historia…'; paint();
    try {
      const outline = await askJson(outlinePrompt({ idea: D.idea, pages: D.pages, chars: D.chars, mode: mode() }), 1400);
      if (!Array.isArray(outline.pages) || !outline.pages.length) throw new Error('El guion salió vacío. Prueba otra vez.');
      const uploads = new Set(D.chars.filter((c) => c.upload).map((c) => c.name));
      const script = {
        title: String(outline.title || 'Cómic'),
        characters: (outline.characters || []).map((c) => ({ name: String(c.name), look: String(c.look || ''), upload: uploads.has(c.name) })),
        pages: outline.pages.slice(0, D.pages).map((p) => ({ summary: String(typeof p === 'string' ? p : (p.summary || '')), panels: [] })),
      };
      let n = 0;
      await Promise.all(script.pages.map(async (p, i) => {
        const count = D.panels === 'auto' ? AUTO_COUNTS[i % AUTO_COUNTS.length] : Number(D.panels);
        const res = await askJson(pagePrompt({ script, index: i, panels: count, mode: mode() }), 1500);
        p.panels = (res.panels || []).slice(0, 6).map((x) => ({
          shot: String(x.shot || 'medium shot'), scene: String(x.scene || ''), who: Array.isArray(x.who) ? x.who.map(String) : [],
          caption: String(x.caption || ''), dialogue: Array.isArray(x.dialogue) ? x.dialogue.filter((d) => d && d.text).map((d) => ({ who: String(d.who || ''), text: String(d.text) })) : [],
        }));
        busy = `Escribiendo el guion: página ${++n} de ${script.pages.length}`; paint();
      }));
      script.pages = script.pages.filter((p) => p.panels.length);
      if (!script.pages.length) throw new Error('No salieron viñetas. Prueba otra vez.');
      D.script = script; save();
    } catch (e) { toast(e instanceof SyntaxError || /JSON/.test(e.message) ? 'El modelo de texto se lio con el guion. Dale otra vez.' : (e.message || explain(e)), 6000); }
    busy = ''; paint();
  }

  async function draw() {
    const m = ctx.model();
    if (!m) return toast('Elige un modelo de imagen en la pantalla de crear.');
    const st = ctx.styles().find((s) => s.id === D.styleId) || ctx.styles()[0];
    const sc = D.script;
    const id = Date.now().toString(36);
    const seed = Math.floor(Math.random() * 2 ** 40);
    run = { id, total: 0, done: 0, images: new Map(), pending: new Map(), title: sc.title, pages: sc.pages.length, saved: 0 };
    const looks = Object.fromEntries(sc.characters.map((c) => [c.name, c]));
    busy = 'Mandando viñetas al pod…'; paint();
    for (const [pi, page] of sc.pages.entries()) {
      const slots = slotsFor(page.panels.length);
      for (const [qi, panel] of page.panels.entries()) {
        const cast = panel.who.map((n) => looks[n]).filter(Boolean).slice(0, 2);
        // Los nombres propios no le dicen nada al modelo de imagen: se quitan y entra el aspecto del personaje.
        const names = sc.characters.map((c) => c.name.replace(/[.*+?^${}()|[\]\\]/g, '\\$&')).filter(Boolean);
        const scene = names.length ? panel.scene.replace(new RegExp(`\\b(?:${names.join('|')})(?:'s)?\\b`, 'gi'), '').replace(/\s+,/g, ',').replace(/\s{2,}/g, ' ').trim() : panel.scene;
        const text = [panel.shot, scene, ...cast.map((c) => c.look)].filter(Boolean).join(', ');
        const [w, hh] = sizeFor(ratioOf(slots[qi].w, slots[qi].h), m.family);
        const key = `${pi}-${qi}`;
        const made = ctx.prepare(text, st, m, { w, h: hh, seed: seed + pi * 10 + qi, hasRef: cast.some((c) => c.upload), prefix: `calima/comic-${id}-${pi + 1}-${qi + 1}` });
        if (made.stop) { panel.blocked = true; continue; }
        delete panel.blocked;
        try {
          const job = await ctx.jobs.submit(made.graph, { comic: { id, page: pi, panel: qi } });
          run.pending.set(job.pid, key); run.total++;
        } catch (e) { toast(explain(e), 6000); }
      }
    }
    if (!run.total) { run = null; busy = ''; paint(); return toast('No se pudo lanzar ninguna viñeta.'); }
    busy = `Dibujando: 0 de ${run.total} viñetas`; paint();
  }

  async function finishPage(pi) {
    const sc = D.script; const page = sc.pages[pi];
    const images = await Promise.all(page.panels.map(async (_, qi) => {
      const b = run.images.get(`${pi}-${qi}`);
      return b ? loadBitmap(b).catch(() => null) : null;
    }));
    try { await document.fonts.load('500 24px "Mona Sans"'); } catch { /* usa la del sistema */ }
    const blob = await composePage(page, images, { title: sc.title, number: pi + 1, total: sc.pages.length });
    const t = await makeThumb(blob);
    const slug = sc.title.toLowerCase().normalize('NFD').replace(/[^a-z0-9]+/g, '-').replace(/^-|-$/g, '').slice(0, 40) || 'comic';
    const item = {
      id: `comic-${run.id}-p${String(pi + 1).padStart(2, '0')}`, created: Date.now() + pi, name: `${slug}-p${String(pi + 1).padStart(2, '0')}.png`,
      prompt: `${sc.title}, página ${pi + 1}: ${page.summary}`, styleName: 'Cómic', mime: 'image/png', kind: 'image', thumb: t.thumb, pw: t.w, ph: t.h, w: PAGE_W, h: PAGE_H,
    };
    await gallery.put(item, blob);
    run.saved++;
    ctx.autosave([item]);
  }

  function settle(pid, blob) {
    if (!run || !run.pending.has(pid)) return;
    const key = run.pending.get(pid);
    run.pending.delete(pid);
    if (blob) run.images.set(key, blob);
    run.done++;
    busy = `Dibujando: ${run.done} de ${run.total} viñetas`;
    const pi = Number(key.split('-')[0]);
    const left = [...run.pending.values()].some((k) => Number(k.split('-')[0]) === pi);
    const after = async () => {
      if (!left) await finishPage(pi).catch(() => toast('No se pudo montar una página.'));
      if (run && run.pending.size === 0) {
        const n = run.saved; run = null; busy = '';
        toast(`Cómic listo: ${n} páginas en la galería.`, 5000);
        if (ctx.view() === 'comic') ctx.showGallery();
      } else paint();
    };
    after();
  }

  function paint() {
    if (ctx.view() !== 'comic') return;
    const body = $('#comicBody');
    if (!body) return;
    const working = !!busy;
    const m = ctx.model();
    const seg = (list, value, pick, label = (x) => x) => h('div.seg', list.map((x) => h('button', { class: x === value ? 'on' : '', disabled: working, onclick: () => { pick(x); save(); paint(); } }, label(x))));
    const file = h('input', { type: 'file', accept: 'image/*', hidden: true, onchange: () => { if (file.files[0]) describe(file.files[0]); } });
    const sc = D.script;
    body.replaceChildren(
      h('textarea.inp', { placeholder: 'De qué va el cómic. Cuenta la historia en dos o tres frases.', value: D.idea, style: { minHeight: '110px' }, oninput: (e) => { D.idea = e.target.value; save(); } }),
      h('h3', 'Páginas'), seg([3, 5, 8, 10], D.pages, (v) => { D.pages = v; }),
      h('h3', 'Viñetas por página'), seg(['auto', 3, 4, 5, 6], D.panels, (v) => { D.panels = v; }, (v) => (v === 'auto' ? 'Variado' : v)),
      h('h3', 'Estilo'),
      h('div.chips', { style: { margin: '0', padding: '0 0 6px' } }, ctx.styles().map((s) => h('button', { class: s.id === D.styleId ? 'chip on' : 'chip', onclick: () => { D.styleId = s.id; save(); paint(); } }, s.name))),
      h('p.note', m ? `Se dibuja con ${short(m.name)}. Para cambiarlo, elige otro modelo en la pantalla de crear.` : 'Elige un modelo de imagen en la pantalla de crear.'),
      h('h3', 'Personajes'),
      D.chars.length ? null : h('p.note', 'Opcional. Si no pones ninguno, los inventa la historia.'),
      D.chars.map((c, i) => h('div', null,
        h('div.row', h('input', { type: 'text', value: c.name, 'aria-label': 'Nombre', style: { maxWidth: 'none', flex: 1 }, oninput: (e) => { c.name = e.target.value; save(); } }),
          h('button.link.warn', { onclick: () => { D.chars.splice(i, 1); save(); paint(); } }, 'Quitar')),
        h('textarea.inp', { placeholder: 'Aspecto, en inglés: pelo, ojos, ropa, rasgos…', value: c.look, oninput: (e) => { c.look = e.target.value; save(); } }),
        c.upload ? h('p.note', 'Sacado de una imagen subida: sus viñetas no llevan desnudos ni contenido sexual.') : null)),
      file,
      h('button.btn.ghost', { disabled: working, onclick: () => { D.chars.push({ name: '', look: '' }); save(); paint(); } }, 'Añadir personaje'),
      h('button.btn.ghost', { disabled: working, onclick: () => file.click() }, 'Subir imagen de un personaje'),
      h('div', { style: { height: '14px' } }),
      working ? h('p.note', { style: { color: 'var(--calima)' } }, busy) : null,
      h('button.btn', { disabled: working, onclick: write }, sc ? 'Reescribir el guion' : 'Escribir el guion'),
      sc ? h('button.btn', { disabled: working, style: { background: 'var(--calima)' }, onclick: draw }, 'Dibujar el cómic') : null,
      sc ? [h('h3', sc.title),
        sc.characters.map((c) => h('p.note', h('b', { style: { color: 'var(--cal)' } }, c.name), ': ', c.look)),
        sc.pages.map((p, i) => h('div', null, h('div.row', h('span', `Página ${i + 1}`, h('small', p.summary)), h('em', `${p.panels.length} viñetas`)),
          p.panels.map((x) => h('p.note', { style: { margin: '4px 0 4px 12px' } }, x.caption || x.dialogue.map((d) => `${d.who}: ${d.text}`).join(' / ') || x.scene))))] : null,
    );
  }

  function show() {
    ctx.setView('comic');
    ctx.app.replaceChildren(
      h('header.bar', ctx.icoBtn('back', 'Volver', ctx.showCreate), h('h1', 'Cómic')),
      h('main', h('div.scroll', { id: 'comicBody', style: { flex: 1 } })));
    paint();
    if (!llmName() && caps.ready) toast('Falta el modelo de texto en el pod para escribir guiones.', 5000);
  }

  return {
    show,
    onText(job, text) { const w = waiting.get(job.pid); if (w) { waiting.delete(job.pid); w.res(text); } },
    onFail(job, msg) {
      const w = waiting.get(job.pid);
      if (w) { waiting.delete(job.pid); const e = new Error(msg || 'Cancelado'); e.fatal = true; w.rej(e); }
      settle(job.pid, null);
    },
    onPanel(job, got) { settle(job.pid, got[0]?.blob || null); },
  };
}
