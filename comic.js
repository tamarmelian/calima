// Calima: modo cómic. Un modelo de texto del pod escribe el guion (páginas, viñetas, diálogos),
// el modelo de imagen dibuja cada viñeta y la app monta las páginas con sus bocadillos.
import { sizeFor, ratioOf, FAMILIES } from './data.js';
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

export function outlinePrompt({ idea, pages, chars, mode, adult }) {
  const given = chars.filter((c) => c.name && c.look.trim()).map((c) => `- ${c.name}: ${c.look}`).join('\n');
  return `You are a professional comic book writer. Plan a ${pages}-page comic from this idea (the idea may be in Spanish):
"""${idea}"""
${given ? `Use these characters, keeping their names. Their descriptions may be in Spanish and may mix personality with appearance: use the personality in the story, and write their "look" yourself in English, visual only, faithful to what is said and inventing the visual details that are missing:\n${given}\nYou may add at most two more characters if the story needs them.` : 'Invent two to four main characters.'}
Rules:
- All characters are adults.
- ${adult ? 'This is a comic for adults: violence, gore, nudity and adult themes are allowed when the idea asks for them.' : 'Keep it suitable for a general audience: no nudity and no sexual content.'}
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

// ------------------------------------------------------------------------ estilos de cómic y elección de modelo
const NEG_COMIC = 'photo, photorealistic, 3d render, blurry, text, speech bubble, watermark, signature, extra fingers, deformed hands';
export const COMIC_STYLES = [
  { id: 'americano', name: 'Cómic americano', kind: 'art', tags: '{prompt}, american comic book art, bold ink outlines, halftone shading, dynamic composition, saturated flat colors', nl: 'An American comic-book panel of {prompt}. Bold ink outlines, halftone shading, saturated flat colors, dynamic composition.', neg: NEG_COMIC },
  { id: 'manga', name: 'Manga', kind: 'anime', tags: '{prompt}, manga panel, monochrome, screentone shading, clean ink lineart, expressive faces, speed lines', nl: 'A black and white manga panel of {prompt}. Clean ink lineart, screentone shading, expressive faces.', neg: NEG_COMIC + ', color' },
  { id: 'anime', name: 'Anime a color', kind: 'anime', tags: '{prompt}, anime style, cel shading, clean lineart, vivid colors, detailed background', nl: 'An anime-style illustration of {prompt}. Cel shading, clean lineart, vivid colors and a detailed background.', neg: NEG_COMIC },
  { id: 'europeo', name: 'Línea clara', kind: 'art', tags: '{prompt}, european comic album, ligne claire, uniform clean outlines, flat colors, no hatching, detailed backgrounds', nl: 'A European comic album panel of {prompt}, in ligne claire style: uniform clean outlines, flat colors, no hatching, detailed backgrounds.', neg: NEG_COMIC + ', heavy shadows' },
  { id: 'noir', name: 'Noir', kind: 'art', tags: '{prompt}, noir comic, black and white, high contrast ink, heavy shadows, chiaroscuro, rain, dramatic angles', nl: 'A black and white noir comic panel of {prompt}. High-contrast ink, heavy shadows, dramatic angles.', neg: NEG_COMIC + ', color' },
  { id: 'cartoon', name: 'Cartoon', kind: 'art', tags: '{prompt}, cartoon style, thick outlines, exaggerated expressions, rounded shapes, bright flat colors, funny', nl: 'A cartoon panel of {prompt}. Thick outlines, rounded shapes, exaggerated funny expressions, bright flat colors.', neg: NEG_COMIC + ', realistic' },
  { id: 'under', name: 'Underground', kind: 'art', tags: '{prompt}, underground comix, gritty crosshatching, grotesque exaggerated characters, dirty ink, muted colors, satirical', nl: 'An underground comix panel of {prompt}. Gritty crosshatching, grotesque exaggerated characters, dirty ink and muted colors.', neg: NEG_COMIC },
  { id: 'novela', name: 'Novela gráfica', kind: 'art', tags: '{prompt}, graphic novel illustration, painterly realistic comic art, detailed ink and watercolor, cinematic lighting, muted palette', nl: 'A graphic-novel panel of {prompt}. Realistic comic art in ink and watercolor, cinematic lighting, muted palette.', neg: NEG_COMIC },
  { id: 'infantil', name: 'Cuento ilustrado', kind: 'art', tags: "{prompt}, children's picture book illustration, soft watercolor, gentle rounded shapes, warm pastel colors, cozy", nl: "A children's picture-book illustration of {prompt}. Soft watercolor, gentle rounded shapes, warm pastel colors.", neg: NEG_COMIC + ', scary' },
];
/** Nota de cada modelo para dibujar cómics: los que mejor siguen una escena con varios personajes arriba; los fotorrealistas, al fondo. */
export function comicScore(m, adult, isAdult) {
  const n = m.name.toLowerCase(); const f = m.family;
  let p = { qwen: 9, illustrious: 8, noob: 8, chroma: 7, flux: 6, pony: 6, sdxl: 5 }[f] ?? 3;
  if (/edit|inpaint|refiner|turbo|lightning/.test(n)) p -= 6;
  if (/real|photo|porn|cyber|juggernaut/.test(n)) p -= 3;                 // hechos para foto: los personajes de dibujo salen raros
  if (/anime|toon|comic|illust|manga|mix/.test(n)) p += 1;
  if (adult) { if (f === 'qwen' || f === 'flux') p -= 4; if (isAdult) p += 2; if (f === 'chroma') p += 1; } else if (isAdult) p -= 2;
  return p;
}

// ------------------------------------------------------------------------ interfaz
export function initComic(ctx) {
  const D = Object.assign({ idea: '', pages: 5, panels: 'auto', styleId: 'americano', chars: [], script: null, modelo: '', adulto: false }, store.get('comic', {}));
  if (!COMIC_STYLES.some((s) => s.id === D.styleId)) D.styleId = 'americano';
  const save = () => store.set('comic', D);
  const waiting = new Map();   // pid -> { res, rej } de trabajos de texto
  let run = null;              // dibujo en curso: { id, total, done, images: Map, pending: Map }
  let busy = '';

  // Para escribir guiones, el modelo de texto grande: tarda algo más y cumple mucho mejor el formato y la historia.
  const llmName = () => caps.clipsSingle.find((n) => /qwen3\.?5.*9b/i.test(n)) || caps.clipsSingle.find((n) => /qwen3\.?5.*(4b|9b)/i.test(n)) || caps.clipsSingle.find((n) => /qwen3\.?5|gemma4/i.test(n));
  const lista = () => (ctx.models ? ctx.models() : []).filter((m) => !/edit/i.test(m.name));
  const nota = (m) => comicScore(m, D.adulto, ctx.adult ? ctx.adult(m) : false);
  const mejor = () => [...lista()].sort((a, b) => nota(b) - nota(a))[0] || ctx.model();
  /** El modelo con el que se dibuja: el que elijas o, en automático, el mejor de tu volumen para cómic según sea para adultos o no. */
  const modelo = () => lista().find((m) => m.name === D.modelo) || mejor();
  const mode = () => ((FAMILIES[modelo()?.family] || FAMILIES.sdxl).mode === 'tags' ? 'tags' : 'nl');
  const estilo = () => { const st = COMIC_STYLES.find((s) => s.id === D.styleId) || COMIC_STYLES[0]; return D.adulto ? st : { ...st, neg: st.neg + ', nsfw, nude, nudity, explicit, cleavage' }; };

  async function ask(prompt, opts = {}) {
    const llm = llmName();
    if (!llm) throw new Error('Falta el modelo de texto en el pod (qwen3.5 en models/text_encoders).');
    const graph = llmGraph({ llm, prompt, image: opts.image, maxLength: opts.max || 1200, seed: Math.floor(Math.random() * 2 ** 31) });
    const una = async () => { const job = await ctx.jobs.submit(graph, { kind: 'text', noStop: true }, opts.ref); return new Promise((res, rej) => waiting.set(job.pid, { res, rej })); };
    try { return await una(); } catch (e) {
      if (!e.fatal || /Cancelado/.test(e.message || '')) throw e;
      await new Promise((r) => setTimeout(r, 4000));      // un trabajador que falla nada más empezar: el segundo intento cae en otro o lo encuentra ya recuperado
      return una();
    }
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
      const outline = await askJson(outlinePrompt({ idea: D.idea, pages: D.pages, chars: D.chars, mode: mode(), adult: D.adulto }), 1400);
      if (!Array.isArray(outline.pages) || !outline.pages.length) throw new Error('El guion salió vacío. Prueba otra vez.');
      const uploads = new Set(D.chars.filter((c) => c.upload).map((c) => c.name.trim().toLowerCase()));
      const script = {
        title: String(outline.title || 'Cómic'),
        characters: (outline.characters || []).map((c) => ({ name: String(c.name), look: String(c.look || ''), upload: uploads.has(String(c.name).trim().toLowerCase()) })),
        pages: outline.pages.slice(0, D.pages).map((p) => ({ summary: String(typeof p === 'string' ? p : (p.summary || '')), panels: [] })),
      };
      let n = 0;
      const pagina = async (p, i) => {
        const count = D.panels === 'auto' ? AUTO_COUNTS[i % AUTO_COUNTS.length] : Number(D.panels);
        const res = await askJson(pagePrompt({ script, index: i, panels: count, mode: mode() }), 1500);
        p.panels = (res.panels || []).slice(0, 6).map((x) => ({
          shot: String(x.shot || 'medium shot'), scene: String(x.scene || ''), who: Array.isArray(x.who) ? x.who.map(String) : [],
          caption: String(x.caption || ''), dialogue: Array.isArray(x.dialogue) ? x.dialogue.filter((d) => d && d.text).map((d) => ({ who: String(d.who || ''), text: String(d.text) })) : [],
        }));
        busy = `Escribiendo el guion: página ${++n} de ${script.pages.length}`; paint();
      };
      // Una página que se tuerce no tira el guion entero: se reintenta sola al final.
      const falladas = [];
      await Promise.all(script.pages.map((p, i) => pagina(p, i).catch((e) => { if (e.fatal && !/JSON/.test(e.message || '')) falladas.push([p, i, e]); else falladas.push([p, i, e]); })));
      for (const [p, i] of falladas) { try { await pagina(p, i); } catch { /* esa página se queda fuera */ } }
      const perdidas = script.pages.filter((p) => !p.panels.length).length;
      script.pages = script.pages.filter((p) => p.panels.length);
      if (!script.pages.length) throw new Error('No salieron viñetas. Prueba otra vez.');
      D.script = script; save();
      if (perdidas) toast(`${perdidas} ${perdidas === 1 ? 'página no salió' : 'páginas no salieron'} y se han quitado. Puedes reescribir el guion si las echas en falta.`, 7000);
    } catch (e) { toast(e instanceof SyntaxError || /JSON/.test(e.message) ? 'El modelo de texto se lio con el guion. Dale otra vez.' : (e.message || explain(e)), 6000); }
    busy = ''; paint();
  }

  async function draw() {
    const m = modelo();
    if (!m) return toast('No veo modelos de imagen en el volumen. Actualiza la lista en Ajustes.');
    const st = estilo();
    const sc = D.script;
    const id = Date.now().toString(36);
    const seed = Math.floor(Math.random() * 2 ** 40);
    run = { id, total: 0, done: 0, images: new Map(), pending: new Map(), grafos: new Map(), title: sc.title, pages: sc.pages.length, saved: 0 };
    const looks = Object.fromEntries(sc.characters.map((c) => [c.name, c]));
    busy = 'Mandando las viñetas a la gráfica…'; paint();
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
          run.pending.set(job.pid, key); run.total++; run.grafos.set(key, { graph: made.graph, meta: { comic: { id, page: pi, panel: qi } }, veces: 0 });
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
    const g = run.grafos.get(key);
    if (!blob && g && g.veces < 1) {            // una viñeta fallida se manda otra vez antes de darla por perdida
      g.veces++;
      const r = run;
      ctx.jobs.submit(g.graph, g.meta).then((job) => { if (run === r) { r.pending.delete(pid); r.pending.set(job.pid, key); } }).catch(() => { g.veces = 9; settle(pid, null); });
      return;
    }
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
    const m = modelo(); const auto = !lista().some((x) => x.name === D.modelo);
    const seg = (list, value, pick, label = (x) => x) => h('div.seg', list.map((x) => h('button', { class: x === value ? 'on' : '', disabled: working, onclick: () => { pick(x); save(); paint(); } }, label(x))));
    const file = h('input', { type: 'file', accept: 'image/*', hidden: true, onchange: () => { if (file.files[0]) describe(file.files[0]); } });
    const sc = D.script;
    body.replaceChildren(
      h('textarea.inp', { placeholder: 'De qué va el cómic. Cuenta la historia en dos o tres frases.', value: D.idea, style: { minHeight: '110px' }, oninput: (e) => { D.idea = e.target.value; save(); } }),
      h('h3', 'Páginas'), seg([3, 5, 8, 10], D.pages, (v) => { D.pages = v; }),
      h('h3', 'Viñetas por página'), seg(['auto', 3, 4, 5, 6], D.panels, (v) => { D.panels = v; }, (v) => (v === 'auto' ? 'Variado' : v)),
      h('h3', 'Estilo'),
      h('div.chips', { style: { margin: '0', padding: '0 0 6px', flexWrap: 'wrap', overflow: 'visible' } }, COMIC_STYLES.map((s) => h('button', { class: s.id === D.styleId ? 'chip on' : 'chip', disabled: working, onclick: () => { D.styleId = s.id; save(); paint(); } }, s.name))),
      h('h3', 'Contenido'),
      h('div.seg', [[false, 'Para todos'], [true, 'Adultos (NSFW)']].map(([v, t]) => h('button', { class: v === D.adulto ? 'on' : '', disabled: working, onclick: () => { D.adulto = v; save(); paint(); } }, t))),
      h('p.note', D.adulto ? 'El guion puede llevar violencia, gore y desnudos si la historia lo pide, y se dibuja con un modelo sin censura. Los personajes sacados de una foto subida siguen sin desnudos.' : 'Sin desnudos ni contenido sexual: el guion se escribe para todos los públicos y el dibujo lo evita.'),
      h('h3', 'Modelo de imagen'),
      h('label.row', h('span', auto ? 'Automático' : 'Elegido a mano', h('small', m ? `Se dibuja con ${short(m.name)}${auto ? ': el mejor de tu volumen para este cómic' : ''}.` : 'No veo modelos de imagen: actualiza la lista en Ajustes.')),
        h('select', { disabled: working, 'aria-label': 'Modelo de imagen', onchange: (e) => { D.modelo = e.target.value; save(); paint(); } },
          [h('option', { value: '' }, 'Automático (recomendado)'), ...[...lista()].sort((a, b) => nota(b) - nota(a)).map((x) => { const o = h('option', { value: x.name }, short(x.name) + (ctx.adult && ctx.adult(x) ? ' · NSFW' : '')); if (x.name === D.modelo) o.selected = true; return o; })])),
      m && /real|photo|porn|cyber/i.test(m.name) ? h('p.note', { style: { color: 'var(--calima)' } }, 'Ese modelo está hecho para foto realista: los personajes de dibujo y los animales le salen raros. Para cómic va mejor el automático.') : null,
      h('h3', 'Personajes'),
      D.chars.length ? null : h('p.note', 'Opcional. Si no pones ninguno, los inventa la historia.'),
      D.chars.map((c, i) => h('div', null,
        h('div.row', h('input', { type: 'text', value: c.name, 'aria-label': 'Nombre', style: { maxWidth: 'none', flex: 1 }, oninput: (e) => { c.name = e.target.value; save(); } }),
          h('button.link.warn', { onclick: () => { D.chars.splice(i, 1); save(); paint(); } }, 'Quitar')),
        h('textarea.inp', { placeholder: 'Cómo es: aspecto y carácter, en español o en inglés. El guionista lo pasa a lo que entiende el modelo de imagen.', value: c.look, oninput: (e) => { c.look = e.target.value; save(); } }),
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
    if (!llmName() && caps.ready) toast('Falta el modelo de texto en el volumen para escribir guiones.', 5000);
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
