// Calima: modo cómic. Un modelo de texto del pod escribe el guion (páginas, viñetas, diálogos),
// el modelo de imagen dibuja cada viñeta y la app monta las páginas con sus bocadillos.
import { sizeFor, ratioOf, FAMILIES, composePrompt, checkLimits, adultos } from './data.js';
import { gustosTexto } from './asistente.js';
import { $, h, toast, store, gallery, loadBitmap, makeThumb, toJpeg, fitImage, saveFiles, plegar } from './core.js';
import { caps, uploadRef, short, explain } from './runpod.js';
import * as cerebro from './cerebro.js';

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
  const limpia = (t) => JSON.parse(t.replace(/,\s*([}\]])/g, '$1'));
  const pila = []; let str = false; let esc = false; let ultimo = null;      // ultimo: dónde acabó el último objeto completo y qué quedaba abierto
  for (let i = a; i < s.length; i++) {
    const c = s[i];
    if (str) { if (esc) esc = false; else if (c === '\\') esc = true; else if (c === '"') str = false; continue; }
    if (c === '"') str = true;
    else if (c === '{' || c === '[') pila.push(c);
    else if (c === '}' || c === ']') {
      pila.pop();
      if (!pila.length) return limpia(s.slice(a, i + 1));
      if (c === '}') ultimo = [i, pila.slice()];
    }
  }
  // El modelo se quedó sin sitio a mitad: se aprovecha hasta el último objeto entero y se cierran las llaves que faltan.
  if (ultimo) { try { return limpia(s.slice(a, ultimo[0] + 1) + ultimo[1].reverse().map((x) => (x === '{' ? '}' : ']')).join('')); } catch { /* ni así */ } }
  throw new Error('JSON cortado');
}

const lookRule = (mode) => (mode === 'tags'
  ? 'a comma-separated list of short English visual tags (gender and age group, hair color and style, eye color, skin tone, body build, outfit with colors, one or two distinctive features)'
  : 'one English sentence describing gender and age group, hair, eyes, skin tone, build, outfit with colors and one or two distinctive features');

export function describePrompt(mode) {
  return `Look at the character in this image. Write ${lookRule(mode)}. Describe only what is visible. Do not mention the background, the art style or the pose. Answer with the description only.`;
}

export function outlinePrompt({ idea, pages, chars, mode, adult, sexo }) {
  const given = chars.filter((c) => c.name && c.look.trim()).map((c) => `- ${c.name}: ${c.look}`).join('\n');
  return `You are a professional comic book writer. Plan a ${pages}-page comic from this idea (the idea may be in Spanish):
"""${idea}"""
${given ? `Use these characters, keeping their names. Their descriptions may be in Spanish and may mix personality with appearance: use the personality in the story, and write their "look" yourself in English, visual only, faithful to what is said and inventing the visual details that are missing:\n${given}\nYou may add at most two more characters if the story needs them.` : 'Invent two to four main characters.'}
Rules:
- All characters are adults.
- ${adult ? `This is a comic for adults: violence, gore, nudity and adult themes are allowed when the idea asks for them.${sexo ? ' The author wants an erotic story: sexual tension and sex scenes between the adult characters are part of the plot, with a real story around them.' : ' Do not make sex the subject of the story.'}` : 'Keep it suitable for a general audience: no nudity and no sexual content.'}
- Keep every character as the kind of being the idea says (a cat stays a cat, a demon goat stays a demon goat, a robot stays a robot). Do not turn animals or creatures into humans; describe them as that creature.
- "look" is ${lookRule(mode)}. It must stay identical through the whole comic.
- "summary" is one sentence in Spanish saying what happens on that page. The story needs a clear beginning, a turn and an ending on the last page.
Answer with JSON only, no extra text, in exactly this shape:
{"title":"título en español","characters":[{"name":"Name","look":"..."}],"pages":[{"summary":"..."}]}
The "pages" array must have exactly ${pages} items, each an object with a "summary".`;
}

export function pagePrompt({ script, index, panels, mode, adult, sexo }) {
  const cast = script.characters.map((c) => `- ${c.name}: ${c.look}`).join('\n');
  const plan = script.pages.map((p, i) => `${i + 1}. ${p.summary}`).join('\n');
  const scene = mode === 'tags'
    ? 'a comma-separated list of short English visual tags: what each character is doing, their expression, the setting, lighting and mood. Do not describe hair or clothes (they are added automatically). No names.'
    : 'one or two English sentences describing what is visible: who does what, expressions, setting, lighting and mood. Never write the names: call each character by what it IS in two or three words taken from its description (the orange cat, the silver-haired woman, the robot), and never turn an animal or creature into a person. Do not describe hair or clothes.';
  return `You are a professional comic book writer. Comic title: "${script.title}".
Characters (use these exact names in "who" and in dialogue):
${cast}
Page plan:
${plan}
Write page ${index + 1} as exactly ${panels} panels that tell: "${script.pages[index].summary}"
${adult ? `This is a comic for adults.${sexo ? ' Erotic scenes between the adult characters are allowed when the page plan asks for them.' : ''}` : 'General audience: no nudity and no sexual content.'}
For each panel give:
- "shot": one of "wide shot", "medium shot", "close-up", "extreme close-up", "low angle shot", "high angle shot", "over the shoulder shot". Vary them.
- "scene": ${scene}
- "who": array with the exact names of the characters visible in the panel, copied from the list above (at most two; use [] for scenery).
- "caption": a short narration box in Spanish, or "" if not needed.
- "dialogue": array of at most two lines, each {"who":"exact name","text":"line in Spanish, under 14 words"}. Use [] for silent panels.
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

/** Un PDF de páginas A4, cada una con su imagen a sangre. Sin librerías: el PDF mínimo que abre cualquier lector. */
export async function pdfDe(blobs) {
  const enc = new TextEncoder(); const parts = []; const offs = []; let len = 0;
  const push = (x) => { const u = typeof x === 'string' ? enc.encode(x) : x; parts.push(u); len += u.length; };
  const obj = (n, body) => { offs[n] = len; push(`${n} 0 obj\n${body}`); };
  push('%PDF-1.4\n');
  const n = blobs.length;
  obj(1, '<< /Type /Catalog /Pages 2 0 R >>\nendobj\n');
  obj(2, `<< /Type /Pages /Count ${n} /Kids [${blobs.map((_, i) => `${3 + i * 3} 0 R`).join(' ')}] >>\nendobj\n`);
  for (let i = 0; i < n; i++) {
    const bmp = await loadBitmap(blobs[i]);
    const c = h('canvas', { width: bmp.width, height: bmp.height }); const k = c.getContext('2d'); k.fillStyle = '#fff'; k.fillRect(0, 0, c.width, c.height); k.drawImage(bmp, 0, 0);
    const jpg = new Uint8Array(await (await new Promise((res) => c.toBlob(res, 'image/jpeg', 0.9))).arrayBuffer());
    const W = 595; const H = Math.round(595 * bmp.height / bmp.width);
    const cont = `q ${W} 0 0 ${H} 0 0 cm /Im0 Do Q`;
    obj(3 + i * 3, `<< /Type /Page /Parent 2 0 R /MediaBox [0 0 ${W} ${H}] /Resources << /XObject << /Im0 ${5 + i * 3} 0 R >> >> /Contents ${4 + i * 3} 0 R >>\nendobj\n`);
    obj(4 + i * 3, `<< /Length ${cont.length} >>\nstream\n${cont}\nendstream\nendobj\n`);
    obj(5 + i * 3, `<< /Type /XObject /Subtype /Image /Width ${bmp.width} /Height ${bmp.height} /ColorSpace /DeviceRGB /BitsPerComponent 8 /Filter /DCTDecode /Length ${jpg.length} >>\nstream\n`);
    push(jpg); push('\nendstream\nendobj\n');
  }
  const total = 3 + n * 3; const xref = len;
  push(`xref\n0 ${total}\n0000000000 65535 f \n` + Array.from({ length: total - 1 }, (_, i) => `${String(offs[i + 1]).padStart(10, '0')} 00000 n \n`).join(''));
  push(`trailer\n<< /Size ${total} /Root 1 0 R >>\nstartxref\n${xref}\n%%EOF\n`);
  return new Blob(parts, { type: 'application/pdf' });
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
  const D = Object.assign({ idea: '', pages: 5, panels: 'auto', styleId: 'americano', chars: [], script: null, modelo: '', adulto: false, sexo: false, consist: 'alta' }, store.get('comic', {}));
  if (!COMIC_STYLES.some((s) => s.id === D.styleId) && !(D.styleId === 'video' && D.estiloLibre)) D.styleId = 'americano';
  const save = () => store.set('comic', D);
  const waiting = new Map();   // pid -> { res, rej } de trabajos de texto
  let run = null;              // dibujo en curso: { id, total, done, images: Map, pending: Map }
  let ultimo = null;           // el último cómic dibujado, con sus viñetas en memoria: permite rehacer una suelta
  let busy = '';

  // El guionista normal es el modelo de texto pequeño: carga rápido y no aprieta la memoria. El grande escribe mejor, pero tarda y es el que más tumba la gráfica.
  const llmName = () => (store.get('guionGrande', false) && caps.clipsSingle.find((n) => /qwen3\.?5.*9b/i.test(n))) || caps.clipsSingle.find((n) => /qwen3\.?5.*(4b|9b)/i.test(n)) || caps.clipsSingle.find((n) => /qwen3\.?5|gemma4/i.test(n));
  const lista = () => (ctx.models ? ctx.models() : []).filter((m) => !/edit/i.test(m.name));
  const nota = (m) => comicScore(m, D.adulto, ctx.adult ? ctx.adult(m) : false);
  const mejor = () => [...lista()].sort((a, b) => nota(b) - nota(a))[0] || ctx.model();
  /** El modelo con el que se dibuja: el que elijas o, en automático, el mejor de tu volumen para cómic según sea para adultos o no. */
  const modelo = () => lista().find((m) => m.name === D.modelo) || mejor();
  const mode = () => ((FAMILIES[modelo()?.family] || FAMILIES.sdxl).mode === 'tags' ? 'tags' : 'nl');
  // Consistencia alta: cada personaje se dibuja una vez (o se coge su imagen guardada) y todas sus viñetas las pinta Qwen Edit copiándolo de ahí.
  const qe = () => {
    const pick = (l, rx) => (l || []).find((n) => rx.test(n));
    const f = { unet: pick(caps.unets, /qwen_image_edit_2511/i) || pick(caps.unets, /qwen_image_edit/i), lora: pick(caps.loras, /Qwen-Image-Edit-2511-Lightning-4steps/i), te: pick(caps.clipsSingle, /qwen_2\.5_vl_7b/i), vae: pick(caps.vaes, /qwen_image_vae/i) };
    return Object.values(f).every(Boolean) ? f : null;
  };
  const alta = () => D.consist === 'alta' && !!qe();
  const nombreDe = (script, n) => { const k = String(n || '').trim().toLowerCase(); const c = script.characters.find((x) => x.name.trim().toLowerCase() === k) || script.characters.find((x) => k && (x.name.toLowerCase().includes(k) || k.includes(x.name.toLowerCase()))); return c ? c.name : ''; };
  function grafoRef({ files, refs, positive, w, hh, seed, prefix }) {
    const ims = Object.fromEntries(refs.map((r, i) => [`image${i + 1}`, [`q_in${i + 1}`, 0]]));
    const g = {
      q_un: { class_type: 'UNETLoader', inputs: { unet_name: files.unet, weight_dtype: 'default' } },
      q_lo: { class_type: 'LoraLoaderModelOnly', inputs: { model: ['q_un', 0], lora_name: files.lora, strength_model: 1 } },
      q_ms: { class_type: 'ModelSamplingAuraFlow', inputs: { model: ['q_lo', 0], shift: 3.1 } },
      q_cn: { class_type: 'CFGNorm', inputs: { model: ['q_ms', 0], strength: 1 } },
      q_te: { class_type: 'CLIPLoader', inputs: { clip_name: files.te, type: 'qwen_image' } },
      q_vae: { class_type: 'VAELoader', inputs: { vae_name: files.vae } },
      q_pos: { class_type: 'TextEncodeQwenImageEditPlus', inputs: { clip: ['q_te', 0], vae: ['q_vae', 0], ...ims, prompt: positive } },
      q_neg: { class_type: 'TextEncodeQwenImageEditPlus', inputs: { clip: ['q_te', 0], vae: ['q_vae', 0], ...ims, prompt: '' } },
      q_posm: { class_type: 'FluxKontextMultiReferenceLatentMethod', inputs: { conditioning: ['q_pos', 0], reference_latents_method: 'index_timestep_zero' } },
      q_negm: { class_type: 'FluxKontextMultiReferenceLatentMethod', inputs: { conditioning: ['q_neg', 0], reference_latents_method: 'index_timestep_zero' } },
      q_lat: { class_type: 'EmptySD3LatentImage', inputs: { width: w, height: hh, batch_size: 1 } },
      q_k: { class_type: 'KSampler', inputs: { model: ['q_cn', 0], seed, steps: 4, cfg: 1, sampler_name: 'euler', scheduler: 'simple', positive: ['q_posm', 0], negative: ['q_negm', 0], latent_image: ['q_lat', 0], denoise: 1 } },
      q_dec: { class_type: 'VAEDecode', inputs: { samples: ['q_k', 0], vae: ['q_vae', 0] } },
      q_sv: { class_type: 'SaveImage', inputs: { images: ['q_dec', 0], filename_prefix: prefix } },
    };
    refs.forEach((r, i) => { g[`q_in${i + 1}`] = { class_type: 'LoadImage', inputs: { image: r.name } }; });
    return g;
  }
  const libre = () => (D.styleId === 'video' && D.estiloLibre ? { id: 'video', name: D.estiloLibre.name, kind: 'art', tags: `{prompt}, ${D.estiloLibre.en}`, nl: `{prompt}. ${D.estiloLibre.en}.`, neg: 'text, speech bubble, watermark, signature, extra fingers, deformed hands' } : null);
  const estilo = () => { const st = libre() || COMIC_STYLES.find((s) => s.id === D.styleId) || COMIC_STYLES[0]; return D.adulto ? st : { ...st, neg: st.neg + ', nsfw, nude, nudity, explicit, cleavage' }; };

  async function ask(prompt, opts = {}) {
    if (cerebro.enUso() && !opts.image) {
      try { return await cerebro.pide(prompt, { max: opts.max || 1200 }); } catch (e) { if (e.status === 401 || e.status === 403) toast(e.message, 6000); }
    }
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
    busy = 'Escribiendo la historia… Si la gráfica estaba apagada tarda de 2 a 5 minutos en arrancar y cargar el modelo de texto; luego cada página sale en medio minuto.'; paint();
    try {
      const outline = await askJson(outlinePrompt({ idea: D.idea, pages: D.pages, chars: D.chars, mode: alta() ? 'nl' : mode(), adult: D.adulto, sexo: D.adulto && D.sexo }) + (gustosTexto() ? '\n' + gustosTexto() : ''), 2400);
      if (!Array.isArray(outline.pages) || !outline.pages.length) throw new Error('El guion salió vacío. Prueba otra vez.');
      const uploads = new Set(D.chars.filter((c) => c.upload).map((c) => c.name.trim().toLowerCase()));
      const script = {
        title: String(outline.title || 'Cómic'),
        characters: (outline.characters || []).map((c) => { const mio = D.chars.find((x) => x.name.trim().toLowerCase() === String(c.name).trim().toLowerCase()); return { name: String(c.name), look: String(c.look || ''), upload: uploads.has(String(c.name).trim().toLowerCase()), ...(mio?.pj ? { pj: mio.pj } : {}) }; }),
        pages: outline.pages.slice(0, D.pages).map((p) => ({ summary: String(typeof p === 'string' ? p : (p.summary || '')), panels: [] })),
      };
      let n = 0;
      const pagina = async (p, i) => {
        const count = D.panels === 'auto' ? AUTO_COUNTS[i % AUTO_COUNTS.length] : Number(D.panels);
        const res = await askJson(pagePrompt({ script, index: i, panels: count, mode: alta() ? 'nl' : mode(), adult: D.adulto, sexo: D.adulto && D.sexo }), 2400);
        p.panels = (res.panels || []).slice(0, 6).map((x) => ({
          shot: String(x.shot || 'medium shot'), scene: String(x.scene || ''), who: [...new Set((Array.isArray(x.who) ? x.who : []).map((n) => nombreDe(script, n)).filter(Boolean))],
          caption: String(x.caption || ''), dialogue: Array.isArray(x.dialogue) ? x.dialogue.filter((d) => d && d.text).map((d) => ({ who: nombreDe(script, d.who) || String(d.who || ''), text: String(d.text) })) : [],
        }));
        busy = `Escribiendo el guion: página ${++n} de ${script.pages.length}`; paint();
      };
      // Una página que se tuerce no tira el guion entero: se reintenta sola al final.
      const falladas = [];
      // De dos en dos: así como mucho dos gráficas tienen que cargar el modelo de texto, y las demás páginas las pillan ya en caliente.
      const cola = script.pages.map((p, i) => [p, i]);
      const obrero = async () => { while (cola.length) { const [p, i] = cola.shift(); try { await pagina(p, i); } catch (e) { falladas.push([p, i, e]); } } };
      busy = `Escribiendo el guion: página 0 de ${script.pages.length}`; paint();
      await Promise.all([obrero(), obrero()]);
      for (const [p, i] of falladas) { try { await pagina(p, i); } catch { /* esa página se queda fuera */ } }
      const perdidas = script.pages.filter((p) => !p.panels.length).length;
      script.pages = script.pages.filter((p) => p.panels.length);
      if (!script.pages.length) throw new Error('No salieron viñetas. Prueba otra vez.');
      D.script = script; save();
      if (perdidas) toast(`${perdidas} ${perdidas === 1 ? 'página no salió' : 'páginas no salieron'} y se han quitado. Puedes reescribir el guion si las echas en falta.`, 7000);
    } catch (e) { toast(e instanceof SyntaxError || /JSON/.test(e.message) ? 'El guionista devolvió el guion mal formado dos veces seguidas. Dale otra vez; si repite, baja el número de páginas o enciende el guionista grande.' : (e.message || explain(e)), 9000); }
    busy = ''; paint();
  }

  async function draw() {
    const m = modelo();
    if (!m) return toast('No veo modelos de imagen en el volumen. Actualiza la lista en Ajustes.');
    const sc = D.script;
    const id = Date.now().toString(36);
    run = { id, total: 0, done: 0, images: new Map(), pending: new Map(), grafos: new Map(), refs: new Map(), refPend: new Map(), guion: sc, seed: Math.floor(Math.random() * 2 ** 40), title: sc.title, pages: sc.pages.length, saved: 0 };
    if (!alta()) return vinetas();
    // Primero, una imagen de cada personaje: la suya guardada si viene de «Mis personajes», o una hoja nueva en el estilo del cómic.
    const st = estilo(); const usados = new Set(sc.pages.flatMap((p) => p.panels.flatMap((x) => x.who)));
    busy = 'Dibujando a los personajes para que salgan iguales en todas las viñetas…'; paint();
    for (const c of sc.characters.filter((x) => usados.has(x.name))) {
      if (c.pj) { try { const b = await gallery.blob(c.pj); if (b) { run.refs.set(c.name, await fitImage(b, 896, 1152)); continue; } } catch { /* se dibuja de nuevo */ } }
      // Todo el cómic lo pinta el mismo modelo (Qwen Edit, 4 pasos): así la gráfica no pierde minutos cambiando de modelo entre viñetas.
      const made = composePrompt({ prompt: `character reference sheet, full body, standing in a neutral pose, front view, plain light grey background, ${c.look}`, negative: '', style: st, family: 'qwen', modelName: qe().unet, quality: false, hasRef: false });
      if (checkLimits({ positive: made.positive, negative: made.negative, hasRef: false })) continue;
      try { const job = await ctx.jobs.submit(grafoRef({ files: qe(), refs: [], positive: made.positive, w: 896, hh: 1152, seed: run.seed + 7, prefix: `calima/comic-${id}-ref` }), { comic: { id, ref: c.name } }); run.refPend.set(job.pid, c.name); } catch (e) { toast(explain(e), 6000); }
    }
    if (!run.refPend.size) return vinetas();
    paint();
  }

  /** Con un modelo Qwen-Image y su LoRA rápido en el volumen, las viñetas del modo Normal salen en 4 pasos en vez de 30. */
  function rapido(graph, m) {
    const lr = m.family === 'qwen' ? (caps.loras || []).find((n) => /Qwen-Image-2512-Lightning-4steps/i.test(n)) : null;
    const u = lr ? Object.keys(graph).find((k) => graph[k].class_type === 'UNETLoader') : null;
    if (!u) return graph;
    for (const [k, n] of Object.entries(graph)) for (const [i, v] of Object.entries(n.inputs || {})) if (Array.isArray(v) && v[0] === u && v[1] === 0) n.inputs[i] = ['c_lt', 0];
    graph.c_lt = { class_type: 'LoraLoaderModelOnly', inputs: { model: [u, 0], lora_name: lr, strength_model: 1 } };
    for (const n of Object.values(graph)) if (n.class_type === 'KSampler') { n.inputs.steps = 4; n.inputs.cfg = 1; }
    return graph;
  }
  /** Prepara el grafo de una viñeta. Con consistencia alta, Qwen Edit copia a los personajes de su imagen. */
  function vineta(pi, qi, seed) {
    const m = modelo(); const st = estilo(); const sc = D.script; const id = run.id; const files = alta() ? qe() : null;
    const looks = Object.fromEntries(sc.characters.map((c) => [c.name, c]));
    const page = sc.pages[pi]; const panel = page.panels[qi]; const slot = slotsFor(page.panels.length)[qi];
    const cast = panel.who.map((n) => looks[n]).filter(Boolean).slice(0, 2);
    // Los nombres propios no le dicen nada al modelo de imagen: se quitan y entra el aspecto del personaje.
    const names = sc.characters.map((c) => c.name.replace(/[.*+?^${}()|[\]\\]/g, '\\$&')).filter(Boolean);
    const scene = names.length ? panel.scene.replace(new RegExp(`\\b(?:${names.join('|')})(?:'s)?\\b`, 'gi'), '').replace(/\s+,/g, ',').replace(/\s{2,}/g, ' ').trim() : panel.scene;
    const hasRef = cast.some((c) => c.upload);
    const prefix = `calima/comic-${id}-${pi + 1}-${qi + 1}`;
    const texto = [panel.shot, scene, ...cast.map((c) => c.look)].filter(Boolean).join(', ');
    if (files) {
      const conRef = cast.filter((c) => run.refB64.has(c.name));
      const [w, hh] = sizeFor(ratioOf(slot.w, slot.h), 'qwen');
      const refs = conRef.map((c, i) => ({ name: `comic-${id}-r${i + 1}-${c.name.toLowerCase().replace(/[^a-z0-9]+/g, '')}.jpg`, data: run.refB64.get(c.name) }));
      const quien = conRef.length === 2 ? 'The character in image 1 and the character in image 2 appear together, each keeping exactly its own face, body, colors, clothes and drawing style from its reference image. New picture, not a character sheet: ' : conRef.length === 1 ? 'The character in the reference image appears, keeping exactly the same face, body, colors, clothes and drawing style. New picture, not a character sheet: ' : '';
      const made = composePrompt({ prompt: texto, negative: '', style: st, family: 'qwen', modelName: files.unet, quality: false, hasRef });
      if (checkLimits({ positive: made.positive, negative: made.negative, hasRef })) return null;
      return { graph: grafoRef({ files, refs, positive: `${quien}${made.positive}${conRef.length ? ' Full scene with its background, no plain grey backdrop.' : ''}`, w, hh, seed, prefix }), extra: refs.length ? { images: refs } : undefined };
    }
    const [w, hh] = sizeFor(ratioOf(slot.w, slot.h), m.family);
    const made = ctx.prepare(texto, st, m, { w, h: hh, seed, hasRef, prefix });
    return made.stop ? null : { graph: rapido(made.graph, m) };
  }

  /** Manda todas las viñetas. */
  async function vinetas() {
    const sc = D.script; const id = run.id;
    const b64 = (blob) => new Promise((res, rej) => { const r = new FileReader(); r.onload = () => res(String(r.result).split(',')[1]); r.onerror = rej; r.readAsDataURL(blob); });
    run.refB64 = new Map();
    for (const [n, b] of run.refs) { try { run.refB64.set(n, await b64(await toJpeg(b))); } catch { /* sin esa referencia */ } }
    // Los personajes dibujados para este cómic se guardan en tu reparto: así, al llevarlo a vídeo (o a otro cómic), salen con esta misma imagen.
    if (ctx.pjNuevo && !run.redo) for (const c of sc.characters) {
      if (c.pj || !run.refs.has(c.name)) continue;
      try { c.pj = await ctx.pjNuevo(run.refs.get(c.name), c.name, c.look, !!c.upload); } catch { /* se queda sin guardar */ }
    }
    save();
    busy = 'Mandando las viñetas a la gráfica…'; paint();
    for (const [pi, page] of sc.pages.entries()) {
      for (const [qi, panel] of page.panels.entries()) {
        const key = `${pi}-${qi}`;
        const v = vineta(pi, qi, run.seed + pi * 10 + qi);
        if (!v) { panel.blocked = true; continue; }
        delete panel.blocked;
        try {
          const meta = { comic: { id, page: pi, panel: qi } };
          const job = await ctx.jobs.submit(v.graph, meta, null, v.extra);
          run.pending.set(job.pid, key); run.total++; run.grafos.set(key, { graph: v.graph, meta, extra: v.extra, veces: 0 });
        } catch (e) { toast(explain(e), 6000); }
      }
    }
    if (!run.total) { run = null; busy = ''; paint(); return toast('No se pudo lanzar ninguna viñeta.'); }
    busy = `Dibujando: 0 de ${run.total} viñetas`; paint();
  }

  /** Rehacer una sola viñeta del último cómic dibujado (mientras la app siga abierta): sale con otra semilla y se vuelve a montar su página. */
  async function rehacer(pi, qi) {
    if (!ultimo || run) return;
    run = { ...ultimo, total: 1, done: 0, pending: new Map(), grafos: new Map(), refPend: new Map(), saved: 0, redo: true };
    const v = vineta(pi, qi, Math.floor(Math.random() * 2 ** 40));
    if (!v) { run = null; return toast('Esa viñeta no se puede generar con los límites actuales.'); }
    busy = `Rehaciendo la viñeta ${qi + 1} de la página ${pi + 1}…`; paint();
    try {
      const meta = { comic: { id: run.id, page: pi, panel: qi } }; const key = `${pi}-${qi}`;
      const job = await ctx.jobs.submit(v.graph, meta, null, v.extra);
      run.pending.set(job.pid, key); run.grafos.set(key, { graph: v.graph, meta, extra: v.extra, veces: 0 });
    } catch (e) { run = null; busy = ''; paint(); toast(explain(e), 6000); }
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
    D.ultimo = { id: run.id, title: sc.title }; save();
    ctx.autosave([item]);
  }

  function settle(pid, blob) {
    if (run && run.refPend.has(pid)) {
      const n = run.refPend.get(pid); run.refPend.delete(pid);
      if (blob) run.refs.set(n, blob);
      if (!run.refPend.size) vinetas();
      return;
    }
    if (!run || !run.pending.has(pid)) return;
    const key = run.pending.get(pid);
    const g = run.grafos.get(key);
    if (!blob && g && g.veces < 1) {            // una viñeta fallida se manda otra vez antes de darla por perdida
      g.veces++;
      const r = run;
      ctx.jobs.submit(g.graph, g.meta, null, g.extra).then((job) => { if (run === r) { r.pending.delete(pid); r.pending.set(job.pid, key); } }).catch(() => { g.veces = 9; settle(pid, null); });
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
        const n = run.saved; const era = run.redo; ultimo = run; run = null; busy = '';
        toast(era ? 'Viñeta rehecha: su página está actualizada en la galería.' : `Cómic listo: ${n} páginas en la galería. Si una viñeta no te convence, vuelve aquí y dale a «Rehacer».`, 7000);
        if (ctx.view() === 'comic') { if (era) paint(); else ctx.showGallery(); }
      } else paint();
    };
    after();
  }

  /** Tu reparto guardado (el mismo de los vídeos): eliges a quién meter en el cómic y entra con su imagen y su aspecto. */
  async function misPersonajes() {
    const lista = (await gallery.all()).filter((i) => i.kind === 'personaje');
    if (!lista.length) return toast('Aún no tienes personajes guardados. Guarda uno desde la galería con «Personaje».', 6000);
    ctx.sheet('Mis personajes', (sh) => {
      sh.body.append(h('p.note', 'Toca a quien quieras meter en el cómic.'),
        h('div', { style: { display: 'grid', gridTemplateColumns: 'repeat(3, 1fr)', gap: '10px' } }, lista.map((p) => h('button', { style: { textAlign: 'center', color: 'inherit' }, onclick: () => {
          if (D.chars.some((c) => c.pj === p.id)) return toast('Ya está en el cómic.');
          D.chars.push({ name: p.name || 'Personaje', look: p.look || '', pj: p.id, upload: !!p.upload }); save(); sh.close(); paint();
          if (!String(p.look || '').trim()) toast('A este personaje le falta el aspecto escrito: descríbelo en su casilla.', 6000);
        } }, p.thumb ? h('img', { src: URL.createObjectURL(p.thumb), alt: '', style: { width: '100%', aspectRatio: '3 / 4', objectFit: 'cover', borderRadius: '12px', display: 'block' } }) : null, h('small', { style: { display: 'block', marginTop: '4px' } }, p.name || 'Personaje')))));
    });
  }

  /** El mismo guion, con sus personajes y sus diálogos, convertido en serie, película, short o videoclip. */
  function aVideo() {
    const sc = D.script;
    ctx.sheet('Llevar el cómic a vídeo', (sh) => {
      const op = (tipo, ico, titulo, texto) => h('button.row', { onclick: () => { sh.close(); ctx.aVideo(tipo, sc, D.idea, D.styleId === 'video' && D.estiloLibre ? { name: D.estiloLibre.name } : D.styleId); } }, h('span', `${ico}  ${titulo}`, h('small', texto)), h('em', 'Crear'));
      sh.body.append(
        h('p.note', `«${sc.title}»: ${sc.pages.length} páginas, ${sc.characters.length} personajes. Se llevan la historia, los personajes con su aspecto y los diálogos; en vídeo los personajes los dicen con voz.`),
        op('serie', '📺', 'Serie', `Un capítulo por página: ${Math.min(12, sc.pages.length)} capítulos de unos 30 segundos.`),
        op('peli', '🎬', 'Película o corto', 'Las páginas repartidas en tres actos de un minuto.'),
        op('short', '📱', 'Short', 'Toda la historia en un vídeo vertical de 30 segundos.'),
        op('clip', '🎵', 'Videoclip', 'La historia del cómic como videoclip: tú pones la canción.'));
    });
  }

  async function bajaPdf() {
    const pags = (await gallery.all()).filter((i) => String(i.id).startsWith(`comic-${D.ultimo.id}-p`)).sort((a, b) => String(a.id).localeCompare(String(b.id)));
    if (!pags.length) return toast('No encuentro las páginas de ese cómic en la galería (¿las borraste?).', 6000);
    toast('Montando el PDF…', 4000);
    try {
      const blobs = []; for (const p of pags) { const b = await gallery.blob(p.id); if (b) blobs.push(b); }
      const pdf = await pdfDe(blobs);
      const slug = (D.ultimo.title || 'comic').toLowerCase().normalize('NFD').replace(/[^a-z0-9]+/g, '-').replace(/^-|-$/g, '').slice(0, 40) || 'comic';
      await saveFiles([new File([pdf], `${slug}.pdf`, { type: 'application/pdf' })]);
    } catch (e) { toast('No pude montar el PDF: ' + (e.message || ''), 7000); }
  }

  function paint() {
    if (D?.adulto && !adultos()) { D.adulto = false; D.sexo = false; }      // con el contenido adulto apagado en Ajustes no hay cómic para adultos
    pinta();
    const body = $('#comicBody');
    if (!body || ctx.view() !== 'comic') return;
    const y = body.scrollTop; const m = modelo();
    plegar(body, 'comic', ['Personajes', ...(D.script ? [D.script.title] : [])], {
      Páginas: String(D.pages), 'Viñetas por página': D.panels === 'auto' ? 'Variado' : String(D.panels),
      Estilo: (libre() || COMIC_STYLES.find((x) => x.id === D.styleId) || COMIC_STYLES[0]).name, Contenido: D.adulto ? (D.sexo ? 'Adultos, temática sexual' : 'Adultos') : 'Para todos',
      'Personajes iguales en todas las viñetas': alta() ? 'Alta' : 'Normal', 'Modelo de imagen': alta() ? 'Qwen Edit' : m ? short(m.name) : '', Personajes: D.chars.length ? String(D.chars.length) : 'Los inventa el guionista' });
    body.scrollTop = y;
  }
  function pinta() {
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
      h('div.chips', { style: { margin: '0', padding: '0 0 6px', flexWrap: 'wrap', overflow: 'visible' } }, [...COMIC_STYLES, ...(D.estiloLibre ? [{ id: 'video', name: D.estiloLibre.name }] : [])].map((s) => h('button', { class: s.id === D.styleId ? 'chip on' : 'chip', disabled: working, onclick: () => { D.styleId = s.id; save(); paint(); } }, s.name))),
      h('h3', 'Contenido'),
      adultos() ? h('div.seg', [[false, 'Para todos'], [true, 'Adultos (NSFW)']].map(([v, t]) => h('button', { class: v === D.adulto ? 'on' : '', disabled: working, onclick: () => { D.adulto = v; save(); paint(); } }, t))) : null,
      h('p.note', D.adulto ? 'El guion puede llevar violencia, gore y desnudos si la historia lo pide, y se dibuja con un modelo sin censura. Los personajes sacados de una foto subida siguen sin desnudos.' : 'Sin desnudos ni contenido sexual: el guion se escribe para todos los públicos y el dibujo lo evita.'),
      D.adulto ? h('label.row', h('span', 'Guion de temática sexual', h('small', D.sexo ? 'El guionista escribe una historia erótica entre los personajes adultos.' : 'Adulto por violencia, lenguaje o desnudos sueltos, pero el sexo no es el tema.')), h('input.sw', { type: 'checkbox', checked: D.sexo, disabled: working, onchange: (e) => { D.sexo = e.target.checked; save(); paint(); } })) : null,
      h('h3', 'Personajes iguales en todas las viñetas'),
      h('div.seg', [['alta', 'Alta'], ['normal', 'Normal']].map(([v, t]) => h('button', { class: v === D.consist ? 'on' : '', disabled: working, onclick: () => { D.consist = v; save(); paint(); } }, t))),
      h('p.note', D.consist === 'alta'
        ? (qe() ? `Lo mejor que hay en tu volumen para esto: se dibuja primero a cada personaje y luego Qwen Edit lo copia en cada viñeta, con la misma cara, el mismo cuerpo y la misma ropa. Todo el cómic lo pinta Qwen Edit, así que el modelo de abajo solo cuenta en Normal.${D.adulto ? ' Ojo: Qwen Edit es recatado; para escenas explícitas la consistencia Normal con un modelo sin censura da más libertad y menos parecido.' : ''}` : 'Falta Qwen Image Edit en el volumen (o la lista de modelos está sin actualizar): de momento se dibuja en Normal.')
        : 'Cada viñeta se dibuja solo con la descripción escrita: más rápido, pero la cara y la ropa bailan de una viñeta a otra.'),
      h('h3', 'Modelo de imagen'),
      h('label.row', h('span', auto ? 'Automático' : 'Elegido a mano', h('small', m ? `Se dibuja con ${short(m.name)}${auto ? ': el mejor de tu volumen para este cómic' : ''}.` : 'No veo modelos de imagen: actualiza la lista en Ajustes.')),
        h('select', { disabled: working, 'aria-label': 'Modelo de imagen', onchange: (e) => { D.modelo = e.target.value; save(); paint(); } },
          [h('option', { value: '' }, 'Automático (recomendado)'), ...[...lista()].sort((a, b) => nota(b) - nota(a)).map((x) => { const o = h('option', { value: x.name }, short(x.name) + (ctx.adult && ctx.adult(x) ? ' · NSFW' : '')); if (x.name === D.modelo) o.selected = true; return o; })])),
      m && /real|photo|porn|cyber/i.test(m.name) ? h('p.note', { style: { color: 'var(--calima)' } }, 'Ese modelo está hecho para foto realista: los personajes de dibujo y los animales le salen raros. Para cómic va mejor el automático.') : null,
      h('label.row', h('span', 'Guionista grande', h('small', store.get('guionGrande', false) ? 'Escribe mejor, pero tarda varios minutos en cargar y aprieta la memoria de la gráfica.' : 'Apagado: el guion sale rápido con el modelo de texto pequeño. Enciéndelo si quieres historias más finas y no tienes prisa.')), h('input.sw', { type: 'checkbox', checked: store.get('guionGrande', false), disabled: working, onchange: (e) => { store.set('guionGrande', e.target.checked); paint(); } })),
      h('h3', 'Personajes'),
      D.chars.length ? null : h('p.note', 'Opcional. Si no pones ninguno, los inventa la historia.'),
      D.chars.map((c, i) => h('div', null,
        h('div.row', h('input', { type: 'text', value: c.name, 'aria-label': 'Nombre', style: { maxWidth: 'none', flex: 1 }, oninput: (e) => { c.name = e.target.value; save(); } }),
          h('button.link.warn', { onclick: () => { D.chars.splice(i, 1); save(); paint(); } }, 'Quitar')),
        h('textarea.inp', { placeholder: 'Cómo es: aspecto y carácter, en español o en inglés. El guionista lo pasa a lo que entiende el modelo de imagen.', value: c.look, oninput: (e) => { c.look = e.target.value; save(); } }),
        c.pj ? h('p.note', 'De tus personajes guardados: con consistencia Alta sale con su misma imagen en todas las viñetas.') : null,
        c.upload ? h('p.note', 'Sacado de una imagen subida: sus viñetas no llevan desnudos ni contenido sexual.') : null)),
      file,
      h('button.btn.ghost', { disabled: working, onclick: () => { D.chars.push({ name: '', look: '' }); save(); paint(); } }, 'Añadir personaje'),
      h('button.btn.ghost', { disabled: working, onclick: () => file.click() }, 'Subir imagen de un personaje'),
      h('button.btn.ghost', { disabled: working, onclick: misPersonajes }, 'Usar uno de mis personajes guardados'),
      h('div', { style: { height: '14px' } }),
      working ? h('p.note', { style: { color: 'var(--calima)' } }, busy) : null,
      h('button.btn', { disabled: working, onclick: write }, sc ? 'Reescribir el guion' : 'Escribir el guion'),
      sc ? h('button.btn', { disabled: working, style: { background: 'var(--calima)' }, onclick: draw }, 'Dibujar el cómic') : null,
      sc && !working && ctx.aVideo ? h('button.btn.ghost', { onclick: aVideo }, 'Llevar este cómic a vídeo') : null,
      D.ultimo && !working ? h('button.btn.ghost', { onclick: bajaPdf }, `Descargar «${D.ultimo.title || 'el último cómic'}» en PDF`) : null,
      sc ? [h('h3', sc.title),
        sc.characters.map((c) => h('p.note', h('b', { style: { color: 'var(--cal)' } }, c.name), ': ', c.look)),
        sc.pages.map((p, i) => h('div', null, h('div.row', h('span', `Página ${i + 1}`, h('small', p.summary)), h('em', `${p.panels.length} viñetas`)),
          p.panels.map((x, q) => h('p.note', { style: { margin: '4px 0 4px 12px' } }, x.caption || x.dialogue.map((d) => `${d.who}: ${d.text}`).join(' / ') || x.scene, ultimo && !working && ultimo.guion === sc ? h('button.link', { style: { padding: '2px 8px' }, onclick: () => rehacer(i, q) }, 'Rehacer') : null))))] : null,
    );
  }

  /** Un vídeo ya planificado (videoclip, capítulo, corto) pasa a cómic: cada plano es una viñeta, con los mismos personajes, sus frases y su estilo. */
  function deVideo({ title, idea, chars, shots, look }) {
    if (busy || run) return toast('Espera a que termine el cómic que hay en marcha.');
    const nombres = chars.map((x) => x.name).filter(Boolean);
    const igual = (a, b) => String(a).trim().toLowerCase() === String(b).trim().toLowerCase();
    const paneles = shots.map((s) => {
      const dice = String(s.say || '').match(/^([^:]{1,30}):\s*(.+)$/);
      const texto = String(s.image || '').toLowerCase();
      const who = nombres.filter((n) => texto.includes(n.toLowerCase())).slice(0, 2);
      const habla = dice ? nombres.find((n) => igual(n, dice[1])) : '';
      if (habla && !who.includes(habla)) who.unshift(habla);
      return { shot: 'medium shot', scene: String(s.image || '').slice(0, 400), who: who.slice(0, 2), caption: '', dialogue: dice ? [{ who: habla || dice[1].trim(), text: dice[2].replace(/^[«"]|[»"]$/g, '') }] : [] };
    }).filter((p) => p.scene);
    if (!paneles.length) return toast('Ese vídeo todavía no tiene planos escritos.');
    const pages = []; for (let i = 0; i < paneles.length; i += 4) pages.push({ summary: idea || title, panels: paneles.slice(i, i + 4) });
    const st = COMIC_STYLES.find((x) => x.name === look.name);
    Object.assign(D, { idea: idea || '', pages: Math.min(10, pages.length), chars: chars.map((x) => ({ name: x.name, look: x.look, ...(x.pj ? { pj: x.pj } : {}), ...(x.upload ? { upload: true } : {}) })),
      script: { title: title || 'Cómic', characters: chars.map((x) => ({ name: x.name, look: x.look, upload: !!x.upload, ...(x.pj ? { pj: x.pj } : {}) })), pages },
      styleId: st ? st.id : 'video', ...(st ? {} : { estiloLibre: { name: look.name, en: look.en } }) });
    save(); show();
    toast(`Cómic preparado: ${pages.length} ${pages.length === 1 ? 'página' : 'páginas'} con los planos del vídeo como viñetas. Repásalo y dale a «Dibujar el cómic».`, 8000);
  }

  function show() {
    ctx.setView('comic');
    ctx.app.replaceChildren(
      h('header.bar', ctx.icoBtn('back', 'Volver', ctx.showCreate), h('h1', 'Cómic')),
      h('main', h('div.scroll', { id: 'comicBody', style: { flex: 1 } })));
    paint();
    if (!llmName() && caps.ready) toast('Falta el modelo de texto en el volumen para escribir guiones.', 5000);
  }

  /** Lo que el asistente ve y puede cambiar en esta pantalla. */
  function ia() {
    const sc = D.script;
    return { nombre: 'Cómic' + (sc ? ` «${sc.title}»` : ''),
      resumen: sc ? `Script already written. Characters: ${sc.characters.map((x) => x.name).join(', ')}.\n${sc.pages.map((p, i) => `Page ${i + 1}: ${p.summary}`).join('\n')}` : 'No script yet.',
      campos: { idea: { valor: D.idea }, paginas: { valor: D.pages, opciones: ['3', '5', '8', '10'] }, estilo: { valor: (COMIC_STYLES.find((x) => x.id === D.styleId) || COMIC_STYLES[0]).name, opciones: COMIC_STYLES.map((x) => x.name) },
        adultos: { valor: D.adulto ? 'si' : 'no', opciones: ['si', 'no'] }, consistencia: { valor: D.consist, opciones: ['alta', 'normal'] } },
      aplica(k) {
        if (busy || run) return toast('Espera a que termine lo que hay en marcha.');
        if (k.idea != null) D.idea = String(k.idea).slice(0, 1500);
        if (k.paginas != null && [3, 5, 8, 10].includes(Number(k.paginas))) D.pages = Number(k.paginas);
        if (k.estilo != null) { const st = COMIC_STYLES.find((x) => x.name.toLowerCase() === String(k.estilo).toLowerCase()); if (st) D.styleId = st.id; }
        if (k.adultos != null) D.adulto = /^s/i.test(String(k.adultos));
        if (k.consistencia != null && ['alta', 'normal'].includes(String(k.consistencia))) D.consist = String(k.consistencia);
        save(); paint();
      } };
  }

  return {
    ia,
    deVideo,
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
