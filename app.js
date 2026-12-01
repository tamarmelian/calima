// Calima: interfaz.
import { initVisual, cargaMuestras } from './visual.js';
import { initAsistente } from './asistente.js';
import { initVigia } from './vigia.js';
import {
  VERSION, FAMILIES, FAMILY_ORDER, DEFAULT_STYLES, adultos, setAdultos, esAdulto, RATIOS, guessFamily, modelDefaults, ignoresNegative,
  sizeFor, sizeForImage, ratioOf, composePrompt, checkLimits, modelInfo,
} from './data.js';
import { $, h, sleep, toast, store, gallery, stamp, fmtBytes, isIOS, makeThumb, fitImage, toJpeg, saveFiles, loadBitmap } from './core.js';
import { initComic, llmGraph } from './comic.js';
import { initVideo, micBtn, ESTILOS_LORA, lookAdultos } from './video.js';
import * as voces from './voces.js';
import * as cerebro from './cerebro.js';
import { gastoResumen, caps, loadCaps, runJob, listModels, encodersFor, short, buildGraph, analyzeWorkflow, prepareWorkflow, Jobs, uploadRef, explain, AuthError, conn, configured, setConn, health } from './runpod.js';

const app = $('#app');
const ICON = {
  film: '<path d="M4 5h16v14H4zM8 5v14M16 5v14M4 9h4M4 15h4M16 9h4M16 15h4"/>',
  book: '<path d="M4 5a2 2 0 0 1 2-2h6v18H6a2 2 0 0 1-2-2zM12 3h6a2 2 0 0 1 2 2v14a2 2 0 0 1-2 2h-6M8 8h1M8 12h1M15 8h2M15 12h2"/>',
  grid: '<path d="M4 4h6v6H4zM14 4h6v6h-6zM4 14h6v6H4zM14 14h6v6h-6z"/>',
  image: '<rect x="3" y="5" width="18" height="14" rx="2"/><path d="M3 16l5-5 4 4 3-3 6 6"/><circle cx="16" cy="9" r="1.3"/>',
  gear: '<circle cx="12" cy="12" r="3"/><path d="M12 2v3M12 19v3M2 12h3M19 12h3M4.9 4.9l2.1 2.1M17 17l2.1 2.1M19.1 4.9 17 7M7 17l-2.1 2.1"/>',
  back: '<path d="M15 5l-7 7 7 7"/>',
  close: '<path d="M6 6l12 12M18 6 6 18"/>',
  save: '<path d="M12 4v11M7 11l5 5 5-5M5 20h14"/>',
  again: '<path d="M4 12a8 8 0 0 1 14-5.3L20 9M20 4v5h-5M20 12a8 8 0 0 1-14 5.3L4 15M4 20v-5h5"/>',
  ref: '<rect x="4" y="5" width="16" height="14" rx="2"/><circle cx="9" cy="10" r="1.6"/><path d="M4 17l5-4 4 3 3-2 4 3"/>',
  reuse: '<path d="M5 7h10M5 12h14M5 17h8"/>',
  info: '<circle cx="12" cy="12" r="9"/><path d="M12 11v6M12 7.5v.5"/>',
  thumb: '<path d="M7 11v9H4v-9zM7 11l4-7c1.5 0 2.5 1 2.5 2.5V10H19a2 2 0 0 1 2 2.3l-1 6A2 2 0 0 1 18 20H7"/>',
  trash: '<path d="M5 7h14M9 7V4h6v3M7 7l1 13h8l1-13"/>',
};
const svg = (name) => { const s = document.createElementNS('http://www.w3.org/2000/svg', 'svg'); s.setAttribute('viewBox', '0 0 24 24'); s.innerHTML = ICON[name]; return s; };
const icoBtn = (name, label, onclick) => h('button.ico', { 'aria-label': label, onclick }, svg(name));

// --------------------------------------------------------------------- estado
const S = Object.assign({
  prompt: '', negative: '', styleId: 'foto', ratio: '2:3', count: null, model: null, wfId: null,
  seedFixed: false, seed: 0, loras: [], denoise: 0.6, quality: true, autosave: !isIOS, jpg: false,
  autoStop: 'never', wakeUrl: '', velocidad: 'rapido', refinar: true, ampliar: 0,
}, store.get('s', {}));
let prefs = store.get('models', {});
let styles = store.get('styles', null) || DEFAULT_STYLES;
{ // estilos nuevos de la app: entran también en la lista guardada (una vez; si luego lo borras, no vuelve)
  const vistos = store.get('estilosVistos', null) || DEFAULT_STYLES.map((d) => d.id).filter((id) => id !== 'hentai');
  for (const d of DEFAULT_STYLES) if (!vistos.includes(d.id) && !styles.some((x) => x.id === d.id)) styles = [...styles, d];
  store.set('estilosVistos', DEFAULT_STYLES.map((d) => d.id));
}
const vis = (s) => adultos() || !esAdulto(s);      // con el contenido adulto apagado, los estilos para adultos ni aparecen
let workflows = store.get('workflows', []);
let ref = null;             // { blob, url, w, h }
let current = null;         // trabajo que se ve en el escenario
let results = [];           // [{ id, url, kind }] del último trabajo
let view = 'create';
const urls = new Map();

const persist = () => store.set('s', S);
const style = () => styles.find((s) => s.id === S.styleId && vis(s)) || styles.find(vis) || styles[0];
const workflow = () => workflows.find((w) => w.id === S.wfId) || null;
const models = () => listModels(prefs);
function model() {
  const list = models().usable;
  return list.find((m) => m.name === S.model?.name && m.kind === S.model?.kind) || list[0] || null;
}
function params(m = model()) {
  if (!m) return null;
  const d = modelDefaults(m.name, m.family);
  const p = { ...d, ...(prefs[m.name] || {}) };
  if (!caps.samplers.includes(p.sampler)) p.sampler = caps.samplers.includes(d.sampler) ? d.sampler : (caps.samplers[0] || 'euler');
  if (!caps.schedulers.includes(p.scheduler)) p.scheduler = caps.schedulers.includes(d.scheduler) ? d.scheduler : (caps.schedulers[0] || 'normal');
  return p;
}
function setParam(key, value) {
  const m = model();
  if (!m) return;
  prefs[m.name] = { ...(prefs[m.name] || {}), [key]: value };
  store.set('models', prefs);
}
const blobUrl = (id, blob) => { if (!urls.has(id)) urls.set(id, URL.createObjectURL(blob)); return urls.get(id); };

// ------------------------------------------------------------------- trabajos
const jobs = new Jobs({
  onChange() { store.set('jobs', jobs.list()); },
  onUpdate(job) { if (current && job.pid === current.pid) paintStage(); app.classList.toggle('busy', jobs.jobs.size > 0); paintPod(); },
  onError(job, msg) { toast(msg, 6000); },
  onRetry(job, motivo) { toast({ atascado: 'Se quedó colgado en la gráfica: lo he relanzado solo.', vacio: 'La gráfica no devolvió nada: lo relanzo solo.', timeout: 'Tardaba demasiado: lo relanzo en otra gráfica.', caida: 'La gráfica se cayó: lo relanzo solo.', fallo: 'Falló en RunPod: lo relanzo una vez.' }[motivo] || 'Lo relanzo solo.', 6000); },
  onSlow() { toast('Sigue en cola: RunPod está arrancando una gráfica o no tiene libres ahora mismo. Espera, que sale sola.', 7000); },
  onText(job, text) { comic.onText(job, text); },
  onFail(job, msg) { comic.onFail(job, msg); },
  async onFiles(job, got) {
    if (job.meta?.comic) { comic.onPanel(job, got); return; }
    if (job.meta?.kind === 'text') return;
    const made = [];
    let i = 0;
    for (const { file, blob } of got) {
      const video = /\.(mp4|webm|mov)$/i.test(file.filename);
      const t = video ? { thumb: null, w: 0, h: 0 } : await makeThumb(blob);
      const item = {
        ...job.meta, id: `${job.pid}-${i++}`, created: Date.now() + i, name: file.filename,
        mime: blob.type || (video ? 'video/mp4' : 'image/png'), kind: video ? 'video' : 'image',
        thumb: t.thumb, pw: t.w, ph: t.h,
      };
      await gallery.put(item, blob);
      made.push({ item, blob });
    }
    if (current && job.pid === current.pid) {
      results = made.map(({ item, blob }) => ({ id: item.id, url: blobUrl(item.id, blob), kind: item.kind, clean: !item.photo }));
    } else if (made.length) toast(made.length > 1 ? `${made.length} imágenes listas en la galería` : 'Imagen lista en la galería');
    if (navigator.vibrate) navigator.vibrate(12);
    if (S.autosave && !isIOS && made.length) saveFiles(await asFiles(made)).catch(() => {});
    if (view === 'gallery') showGallery();
  },
}, store.get('jobs', []));

/** Prompt y grafo de una imagen suelta (lo usa el cómic para cada viñeta). */
/** Acelerador de pocos pasos según el modelo: Lightning en Qwen-Image (8 o 4 pasos), DMD2 en SDXL/Pony/Illustrious. Null = sin acelerar. */
function acelerador(m) {
  const v = S.velocidad || 'rapido';
  if (v === 'max' || !m || m.kind === 'wf') return null;
  if (m.family === 'qwen' && !/edit/i.test(m.name || '')) {
    const ocho = v !== 'turbo' && caps.loras.find((n) => /Qwen-Image-2512-Lightning-8steps/i.test(n));
    const lora = ocho || caps.loras.find((n) => /Qwen-Image-2512-Lightning-4steps/i.test(n));
    return lora ? { lora, steps: ocho ? 8 : 4, cfg: 1, sampler: 'euler', scheduler: 'simple' } : null;
  }
  if (['sdxl', 'pony', 'illustrious', 'noob'].includes(m.family) && !/v[-_ ]?pred/i.test(m.name || '') && (adultos() || !modelInfo(m.name)?.adult)) {      // con el adulto apagado, los modelos NSFW van sin acelerar: el negativo (sin desnudos) solo funciona con CFG
    const lora = caps.loras.find((n) => /dmd2_sdxl/i.test(n));
    return lora ? { lora, steps: v === 'turbo' ? 4 : 8, cfg: 1, sampler: 'lcm', scheduler: 'exponential' } : null;
  }
  return null;
}
/** El ampliador con IA elegido: rápido (RealPLKSR, unos 5 s) o máxima nitidez (UltraSharp V2, unos 20 s en una 4090). Si falta, el otro. */
const ampliador = () => {
  const u = caps.upscalers || []; const f = (rx) => u.find((n) => rx.test(n));
  const max = f(/UltraSharpV2(?!_Lite)/i); const rap = f(/RealPLKSR/i) || f(/RealESRGAN/i);
  return (S.ampliaModo === 'max' ? max || rap : rap || max) || f(/UltraSharp|ESRGAN/i) || u[0] || '';
};
/** Una imagen de la galería ampliada por la IA del servidor (×2): sale como imagen nueva al lado de la original. */
async function ampliarItem(it) {
  if (it.kind === 'video') return toast('Esto amplía imágenes. Para los vídeos está «Mejorar calidad» en el editor.');
  const modelo = ampliador();
  if (!modelo) return toast('Falta el ampliador en la gráfica: actualiza la lista de modelos en Ajustes.', 6000);
  const b = await gallery.blob(it.id); if (!b) return;
  try {
    const bm = await createImageBitmap(b); const W = bm.width; const H = bm.height; bm.close?.();
    const k = Math.min(2, 4096 / Math.max(W, H));      // ×2, sin pasar de 4096 px (la respuesta de la gráfica no admite más)
    const up = await uploadRef(b, `amp-${stamp()}-${Math.random().toString(36).slice(2, 6)}.${/png/.test(b.type) ? 'png' : 'jpg'}`);
    const g = { a: { class_type: 'LoadImage', inputs: { image: up.image } }, m: { class_type: 'UpscaleModelLoader', inputs: { model_name: modelo } },
      u: { class_type: 'ImageUpscaleWithModel', inputs: { upscale_model: ['m', 0], image: ['a', 0] } }, s: { class_type: 'ImageScaleBy', inputs: { image: ['u', 0], upscale_method: 'lanczos', scale_by: Math.round(k / 4 * 1000) / 1000 } },
      v: { class_type: 'SaveImage', inputs: { images: ['s', 0], filename_prefix: `calima/${stamp()}-amp` } } };
    await jobs.submit(g, { prompt: it.prompt || '', promptEn: it.promptEn, negative: it.negative, styleId: it.styleId, styleName: `${it.styleName || 'Imagen'} · ampliada ×2`, model: it.model, family: it.family,
      seed: it.seed, ratio: it.ratio, w: Math.round(W * k), h: Math.round(H * k) });
    toast('Ampliando ×2 con IA en la gráfica. Sale en la galería al lado de la original.', 6000);
  } catch (e) { toast(e.message || explain(e), 6000); }
}
/** Palabras clave de los LoRA de estilo puestos: las pide su ficha para que el estilo se note. */
const conTrig = (text, m) => [...new Set(S.loras.filter((l) => l.trig && caps.loras.includes(l.name) && (!m || loraFit(l.name, m))).map((l) => l.trig)), text].join(', ');
/** 2 o 3 LoRA de estilo del catálogo que valen para este modelo, con fuerzas al azar: para experimentos raros. */
function mezclaCrear(m) {
  const disp = ESTILOS_LORA.map((e) => ({ e, name: caps.loras.find((n) => e.rx.test(n)) })).filter((x) => x.name && loraFit(x.name, m));
  if (disp.length < 2) return null;
  return disp.sort(() => Math.random() - 0.5).slice(0, Math.random() < 0.5 ? 3 : 2).map(({ e, name }) => ({ name, strength: Math.round((0.35 + Math.random() * 0.4) * 20) / 20, trig: e.trig }));
}
function prepare(text, st, m, o) {
  const mp = params(m);
  const made = composePrompt({ prompt: conTrig(text, m), negative: S.negative, style: st, family: m.family, modelName: m.name, quality: S.quality, hasRef: !!o.hasRef });
  const stop = checkLimits({ positive: made.positive, negative: made.negative, hasRef: !!o.hasRef });
  if (stop) return { stop };
  return {
    graph: buildGraph({
      positive: made.positive, negative: made.negative, w: o.w, h: o.h, batch: 1, seed: o.seed, prefix: o.prefix, ref: null,
      model: m, family: m.family, enc: m.kind === 'unet' ? encodersFor(m.family) : null,
      loras: S.loras.filter((l) => caps.loras.includes(l.name) && loraFit(l.name, m)), noNeg: ignoresNegative(m.family, m.name),
      steps: mp.steps, cfg: mp.cfg, sampler: mp.sampler, scheduler: mp.scheduler, shift: mp.shift, guidance: mp.guidance, clipSkip: mp.clipSkip,
      acel: acelerador(m), refina: !!o.refina,
    }),
  };
}

const video = initVideo({
  app, prepare, model, models: () => models().usable, icoBtn, sheet: (t, b) => sheet(t, b), aComic: (d) => comic.deVideo(d), chipAdultos: (luego) => chipAdultos(luego), chipCerebro: (luego) => chipCerebro(luego),
  limits: (text, hasRef) => checkLimits({ positive: text, negative: '', hasRef }),
  memoria: () => memoriaEnvio(), votar: (id, v, t, motivos) => votarTexto(id, v, t, motivos), motivos: () => MOTIVOS,
  onGallery: () => { if (view === 'gallery') showGallery(); },
  download: async (id) => { const it = await itemsById([id]); if (!it.length) return false; await saveItems(it); return true; },
  view: () => view, setView: (v) => { view = v; }, showCreate: () => showCreate(),
  autosave: (items) => { if (S.autosave && !isIOS) saveItems(items).catch(() => {}); },
});

const comic = initComic({
  app, jobs, prepare, model, styles: () => styles.filter(vis), icoBtn, models: () => models().usable, adult: (m) => !!modelInfo(m.name)?.adult, sheet: (t, b) => sheet(t, b), pjNuevo: (...x) => video.pjNuevo(...x), aVideo: (tipo, sc, idea, estilo) => video.deComic(tipo, sc, idea, estilo),
  familyMode: () => (FAMILIES[model()?.family] || FAMILIES.sdxl).mode,
  view: () => view, setView: (v) => { view = v; },
  showCreate: () => showCreate(), showGallery: () => showGallery(),
  autosave: (items) => { if (S.autosave && !isIOS) saveItems(items).catch(() => {}); },
});

async function asFiles(list) {
  const out = [];
  for (const { item, blob } of list) {
    let b = blob;
    let name = item.name || `calima-${item.id}.png`;
    if (S.jpg && item.kind === 'image') { b = await toJpeg(blob); name = name.replace(/\.\w+$/, '') + '.jpg'; }
    out.push(new File([b], name, { type: b.type }));
  }
  return out;
}

async function saveItems(items) {
  const list = [];
  for (const item of items) list.push({ item, blob: await gallery.blob(item.id) });
  const ok = await saveFiles(await asFiles(list.filter((x) => x.blob)));
  if (ok && !isIOS) toast(list.length > 1 ? `${list.length} archivos guardados` : 'Guardada en Descargas');
}

// --------------------------------------------------------------------- generar
async function generate(over = {}) {
  if (!configured()) return connSheet();
  if (!caps.ready) {
    toast('Preguntando a la gráfica qué modelos hay. La primera vez tarda uno o dos minutos.', 6000);
    try { await loadCaps(); muestras(); } catch (e) { if (!(e instanceof AuthError)) toast(explain(e), 6000); return; }
    paintPod(); paintComposer();
  }
  const wf = over.wf !== undefined ? over.wf : workflow();
  const m = wf ? null : (over.model || model());
  if (!wf && !m) return toast('No hay modelos en el volumen. Pon alguno en ComfyUI/models/checkpoints.');
  const escrito = (over.prompt ?? S.prompt).trim();
  if (!escrito) { $('#prompt')?.focus(); return toast('Escribe qué quieres ver.'); }
  const text = over.prompt === undefined && poseText() ? `${escrito}. ${poseText()}` : escrito;      // la postura elegida va detrás de lo escrito
  const st = over.style || style();
  const family = wf ? null : m.family;
  const mp = wf ? {} : params(m);
  const useRef = over.noRef ? null : ref;
  const photoRef = !!useRef && !useRef.clean; // referencia subida (o derivada de una subida)
  const plain = composePrompt({
    prompt: wf ? text : conTrig(text, m), negative: S.negative, style: st, family, modelName: m?.name, quality: S.quality,
    hasRef: photoRef, mode: wf ? wf.mode : undefined,
  });
  const stop = checkLimits({ positive: plain.positive, negative: plain.negative, hasRef: photoRef });
  if (stop) return toast(stop.message, 6000);
  // Lo escrito en español se traduce al inglés en la gráfica antes de generar; «Mejorar» lo convierte además en un prompt profesional.
  const llm = !wf && (caps.clipsSingle?.find((n) => /qwen3\.?5.*4b/i.test(n)) || caps.clipsSingle?.find((n) => /qwen3\.?5|gemma4/i.test(n)));
  const entiende = family === 'qwen' || family === 'zimage';      // su codificador de texto entiende español: no hace falta traducir (un paso y una carga de modelo menos)
  const fix = llm && (caps.server || 0) >= 5 && !over.raw && (S.improve || (!entiende && S.translate !== false && (looksSpanish(text) || looksSpanish(S.negative))));
  const made = !fix ? plain : composePrompt({
    prompt: conTrig('CALIMA_IMG', m), negative: [looksSpanish(S.negative) ? 'CALIMA_USRNEG' : S.negative, 'CALIMA_NEG'].filter(Boolean).join(', '), style: st, family,
    modelName: m?.name, quality: S.quality, hasRef: photoRef,
  });
  const extra = !fix ? null : { texto: {
    es: text, neg: looksSpanish(S.negative) ? S.negative : '', mejorar: !!S.improve, modo: (FAMILIES[family] || FAMILIES.sdxl).mode === 'nl' ? 'nl' : 'tags',
    has_ref: photoRef, llm: llmGraph({ llm, prompt: 'x', maxLength: 400, seed: 1 }), memoria: S.improve ? memoriaEnvio() : null,
  } };
  if (wf && wf.needsImage && !useRef) return toast('Este workflow necesita una imagen de referencia.');

  const go = $('.go');
  if (go) go.disabled = true;
  try {
    const fam = family || 'sdxl';
    const [w, hh] = useRef && S.ratio === 'orig' ? sizeForImage(useRef.w, useRef.h, fam) : sizeFor(S.ratio === 'orig' ? '1:1' : S.ratio, fam);
    const batch = over.batch ?? S.count ?? mp.batch ?? 1;
    const seed = over.seed ?? (S.seedFixed ? Number(S.seed) || 0 : Math.floor(Math.random() * 2 ** 48));
    const prefix = `calima/${stamp()}-${String(seed).slice(-5)}`;
    let up = null;
    if (useRef) up = await uploadRef(await fitImage(useRef.blob, w, hh), `ref-${stamp()}-${Math.random().toString(36).slice(2, 7)}.jpg`);
    const p = {
      positive: made.positive, negative: made.negative, w, h: hh, batch, seed, prefix,
      ref: up ? { image: up.image, denoise: S.denoise } : null,
    };
    let graph;
    if (wf) graph = prepareWorkflow(wf.wf, { ...p, safetyNeg: made.explicit ? 'child, loli, underage' : '' });
    else {
      graph = buildGraph({
        ...p, model: m, family, enc: m.kind === 'unet' ? encodersFor(family) : null,
        loras: S.loras.filter((l) => caps.loras.includes(l.name) && loraFit(l.name, m)), noNeg: ignoresNegative(family, m.name),
        steps: mp.steps, cfg: mp.cfg, sampler: mp.sampler, scheduler: mp.scheduler, shift: mp.shift, guidance: mp.guidance,
        clipSkip: mp.clipSkip, acel: acelerador(m), refina: S.refinar !== false && batch <= 2, ampliar: S.ampliar && ampliador() && batch <= 2 ? { modelo: ampliador(), factor: S.ampliar } : null,
      });
    }
    const meta = {
      prompt: text, negative: S.negative, positive: made.positive, styleId: st.id, styleName: st.name,
      model: wf ? wf.name : m.name, modelKind: wf ? 'wf' : m.kind, family, w, h: hh, seed, batch,
      steps: mp.steps, cfg: mp.cfg, sampler: mp.sampler, scheduler: mp.scheduler, ratio: S.ratio,
      ref: !!up, photo: photoRef, denoise: up ? S.denoise : null,
    };
    results = [];
    current = await jobs.submit(graph, meta, up?.file, extra);
    paintStage();
  } catch (e) {
    if (!(e instanceof AuthError)) toast(explain(e), 6000);
  } finally {
    if (go) go.disabled = false;
  }
}

// --------------------------------------------------------------------- hojas
function sheet(title, build) {
  const body = h('div.body');
  const close = () => veil.remove();
  const veil = h('div.veil', { onclick: (e) => { if (e.target === veil) close(); } },
    h('div.sheet', { role: 'dialog', 'aria-label': title },
      h('header', h('h2', title), icoBtn('close', 'Cerrar', close)), body));
  const api2 = { body, close, redraw: () => { body.replaceChildren(); build(api2); } };
  build(api2);
  document.body.append(veil);
  return api2;
}
const row = (label, control, note) => h('label.row', h('span', label, note ? h('small', note) : null), control);
const toggle = (value, onchange) => h('input.sw', { type: 'checkbox', checked: value, onchange: (e) => onchange(e.target.checked) });
const select = (list, value, onchange, label = (x) => x) => {
  const el = h('select', { onchange: (e) => onchange(e.target.value) }, list.map((x) => h('option', { value: x }, label(x))));
  el.value = value;
  return el;
};
const number = (value, step, onchange) => h('input', { type: 'number', inputmode: 'decimal', step, value, onchange: (e) => onchange(Number(e.target.value)) });
const seg = (list, value, onpick, label = (x) => x) => h('div.seg', list.map((x) => h('button', { class: x === value ? 'on' : '', onclick: () => onpick(x) }, label(x))));

/** Posturas y encuadres: unas cuantas de serie y las que guardes tú con tus palabras. La elegida se añade sola a lo que escribas. */
const POSES = [
  ['frente', 'De pie, de frente', 'standing facing the camera, relaxed posture, full body visible'],
  ['trescuartos', 'Tres cuartos', 'three-quarter view, body turned slightly, looking at the camera'],
  ['perfil', 'De perfil', 'side profile view, looking ahead'],
  ['espaldas', 'De espaldas, mirando atrás', 'seen from behind, looking back over the shoulder'],
  ['caminando', 'Caminando hacia cámara', 'walking toward the camera mid-stride, natural arm swing'],
  ['pared', 'Apoyado en la pared', 'leaning against a wall, one foot up, relaxed'],
  ['sentado', 'Sentado', 'sitting on a chair, leaning slightly forward, elbows on knees'],
  ['suelo', 'Sentado en el suelo', 'sitting on the floor, legs crossed, hands resting on knees'],
  ['tumbado', 'Tumbado boca arriba', 'lying on the back, seen from above, arms relaxed'],
  ['lado', 'Tumbado de lado', 'lying on one side, head propped on one hand'],
  ['rodillas', 'De rodillas', 'kneeling upright, hands resting on thighs'],
  ['agachado', 'Agachado', 'crouching low, forearms on knees, looking up at the camera'],
  ['cintura', 'Manos en la cintura', 'standing with hands on hips, confident stance'],
  ['brazos', 'Brazos cruzados', 'standing with arms crossed, chin slightly raised'],
  ['cara', 'Primer plano de cara', 'extreme close-up of the face, eyes in sharp focus'],
  ['medio', 'Plano medio', 'medium shot from the waist up'],
  ['entero', 'Cuerpo entero', 'full body shot, head to toe in frame'],
  ['picado', 'Desde arriba', 'high-angle shot looking down at the subject'],
  ['contrapicado', 'Desde abajo', 'low-angle shot looking up at the subject, imposing'],
];
function poseText() {
  if (!S.pose) return '';
  const p = POSES.find((x) => x[0] === S.pose);
  return p ? p[2] : ((S.poses || []).find((x) => x.name === S.pose) || {}).text || '';
}
const poseName = () => (POSES.find((x) => x[0] === S.pose) || [])[1] || ((S.poses || []).find((x) => x.name === S.pose) || {}).name || '';
function poseSheet() {
  sheet('Postura y encuadre', (s) => {
    const pick = (id) => () => { S.pose = S.pose === id ? null : id; persist(); s.redraw(); paintComposer(); };
    const mias = S.poses || [];
    const nom = h('input.inp', { type: 'text', placeholder: 'Nombre (por ejemplo: bailando reguetón)', 'aria-label': 'Nombre de la postura' });
    const txt = h('textarea.inp', { placeholder: 'Descríbela con tus palabras, mejor en inglés. Se añadirá tal cual detrás de lo que escribas.', style: { minHeight: '70px' } });
    s.body.append(
      h('p.note', 'La que elijas se suma a tu texto al generar. Toca otra vez para quitarla.'),
      h('div.chips', { style: { flexWrap: 'wrap', overflow: 'visible', margin: 0, padding: '4px 0 10px' } }, POSES.map(([id, name]) => h('button', { class: S.pose === id ? 'chip on' : 'chip', onclick: pick(id) }, name))),
      h('h3', 'Las tuyas'),
      mias.length ? h('div', mias.map((x, i) => h('div.row', h('button', { class: S.pose === x.name ? 'chip on' : 'chip', onclick: pick(x.name) }, x.name),
        h('button.link', { onclick: () => { if (S.pose === x.name) S.pose = null; S.poses = mias.filter((_, j) => j !== i); persist(); s.redraw(); paintComposer(); } }, 'Borrar'))))
        : h('p.note', 'Aún no has guardado ninguna. Aquí van las que uses mucho, del tipo que sea: se quedan solo en este dispositivo.'),
      nom, txt,
      h('button.btn', { onclick: () => { const n = nom.value.trim(); const t = txt.value.trim(); if (!n || !t) return toast('Pon nombre y descripción.'); S.poses = [...mias.filter((x) => x.name !== n), { name: n, text: t }]; S.pose = n; persist(); s.redraw(); paintComposer(); } }, 'Guardar postura'));
  });
}
function formatSheet() {
  sheet('Formato', (s) => {
    const list = ref ? ['orig', ...RATIOS] : RATIOS;
    const m = model();
    const count = S.count ?? params(m)?.batch ?? 1;
    s.body.append(
      seg(list, S.ratio, (r) => { S.ratio = r; persist(); s.redraw(); paintComposer(); }, (r) => (r === 'orig' ? 'Original' : r)),
      h('h3', 'Imágenes por tanda'),
      seg([1, 2, 3, 4], count, (n) => { S.count = n; persist(); s.redraw(); paintComposer(); }),
      m?.family === 'bigasp' ? h('p.note', 'bigASP acierta más o menos una de cada ocho. Tira de cuatro en cuatro.') : null,
    );
  });
}

function modelSheet(after) {
  sheet('Modelo', (s) => {
    const { usable, other } = models();
    const pick = (fn) => () => { fn(); persist(); s.close(); paintComposer(); after?.(); };
    if (!usable.length && !workflows.length) s.body.append(h('p.note', 'No veo modelos en el pod. Súbelos a models/checkpoints y vuelve a abrir esta lista.'));
    const adult = (m) => (modelInfo(m.name)?.adult ? 0 : 1);
    if (usable.some((m) => modelInfo(m.name)?.adult)) s.body.append(h('p.note', 'Los que llevan la marca NSFW son los que sirven para contenido adulto. Para ese contenido, usa además el estilo Glamour (adultos) o Libre.'));
    for (const m of [...usable].sort((x, y) => adult(x) - adult(y))) {
      const on = !S.wfId && model()?.name === m.name;
      const info = modelInfo(m.name);
      s.body.append(h('button.row', { onclick: pick(() => { S.model = { kind: m.kind, name: m.name }; S.wfId = null; S.count = null; }) },
        h('span', { style: on ? { color: 'var(--calima)' } : null }, short(m.name),
          info?.adult ? h('b', { style: { marginLeft: '8px', padding: '2px 7px', borderRadius: '999px', background: 'var(--calima)', color: '#1b1612', fontSize: '11px', fontWeight: 600, letterSpacing: '.02em' } }, 'NSFW') : null,
          info ? h('small', { style: { color: 'var(--polvo)' } }, h('b', { style: { color: 'var(--cal)', fontWeight: 500 } }, info.best), '. ', info.note) : null), h('em', on ? 'En uso' : 'Elegir')));
    }
    if (workflows.length) s.body.append(h('h3', 'Workflows propios'));
    for (const w of workflows) {
      s.body.append(h('button.row', { onclick: pick(() => { S.wfId = w.id; }) },
        h('span', { style: S.wfId === w.id ? { color: 'var(--calima)' } : null }, w.name), h('em', w.needsImage ? 'con referencia' : 'workflow')));
    }
    const video = other.filter((n) => /wan[\d._-]|dancer|animate/i.test(n));
    const rest = other.filter((n) => !video.includes(n));
    if (video.length) s.body.append(h('h3', 'Vídeo'), h('p.note', 'Los modelos de vídeo se usan solos desde el apartado Videoclip.'));
    if (rest.length) {
      s.body.append(h('h3', 'Necesitan workflow propio'),
        h('p.note', rest.map(short).join(', ') + '. Impórtales su workflow desde Ajustes.'));
    }
  });
}

const ARCH = { sdxl: 'sdxl', pony: 'sdxl', illustrious: 'sdxl', noob: 'sdxl', bigasp: 'sdxl', sd15: 'sd15', flux: 'flux', chroma: 'flux', qwen: 'qwen' };
/** Por el nombre, cuando la cabecera del archivo no dice para qué modelo es: los de vídeo (LTX, Wan) y los de edición no salen entre los de imagen. */
const archPorNombre = (n) => /wan[\d._-]|lightx2v/i.test(n) ? 'wan' : /ltx|btsmovie|xpldv/i.test(n) ? 'ltx' : /qwen.*edit|qie[-_]?\d|edit[-_]?2511/i.test(n) ? 'qwenedit' : /qwen|samsung\.safetensors|easternfemale|v?2512/i.test(n) ? 'qwen' : /chroma/i.test(n) ? 'flux' : '';
const BASE_TXT = { pony: 'Pony', noob: 'NoobAI', illustrious: 'Illustrious', bigasp: 'bigASP', '': 'SDXL en general' };
const loraMeta = (name) => { const i = (caps.loraInfo || {})[name] || (caps.loraInfo || {})[name.replace(/\\/g, '/')] || { arch: '', base: '', tags: [] }; return i.arch ? i : { ...i, arch: archPorNombre(name) }; };
/** 2 = hecho para este modelo, 1 = misma arquitectura pero otra base o sin identificar, 0 = no vale. */
function loraFit(name, m) {
  const info = loraMeta(name);
  const arch = ARCH[m.family] || m.family;
  if (info.arch === 'wan' || (info.arch && info.arch !== arch)) return 0;
  if (!info.arch) return 1;
  if (arch !== 'sdxl') return 2;
  const fam = m.family === 'noob' ? 'illustrious' : m.family;
  const base = info.base === 'noob' ? 'illustrious' : info.base;
  if (!base) return fam === 'sdxl' || fam === 'bigasp' ? 2 : 1;
  return base === fam ? 2 : 0;
}
function loraLine(name) {
  const i = loraMeta(name);
  const what = i.about || i.title || '';
  const forWhat = i.arch === 'sdxl' ? `Para ${BASE_TXT[i.base] || 'SDXL'}` : i.arch ? `Para ${i.arch.toUpperCase()}` : 'Base sin identificar';
  return [forWhat, what, i.tags?.length ? `Palabras clave: ${i.tags.slice(0, 5).join(', ')}` : ''].filter(Boolean).join('. ') + '.';
}

function loraSheet(after) {
  sheet('Añadir LoRA', (s) => {
    const m = model();
    const all = caps.loras.filter((n) => loraMeta(n).arch !== 'wan');
    const good = m ? all.filter((n) => loraFit(n, m) === 2) : [];
    const maybe = m ? all.filter((n) => loraFit(n, m) === 1) : [];
    const add = (name) => h('button.row', { onclick: () => { if (!S.loras.some((l) => l.name === name)) S.loras.push({ name, strength: 0.8, trig: (ESTILOS_LORA.find((e) => e.rx.test(name)) || {}).trig || '' }); persist(); s.close(); after(); } },
      h('span', short(name), h('small', loraLine(name))), h('em', 'Añadir'));
    s.body.append(h('p.note', m ? `Solo salen los que valen para ${short(m.name)}. Un LoRA le enseña al modelo un estilo, un personaje o un detalle concreto.` : 'Elige antes un modelo.'));
    if (m && !good.length && !maybe.length) s.body.append(h('p.note', all.length ? `Hay ${all.length} LoRA en el volumen, pero ninguno es para este modelo.` : 'Todavía no hay ningún LoRA de imagen en el volumen. Pásale a Claude el enlace del que quieras y lo instala.'));
    good.forEach((n) => s.body.append(add(n)));
    if (maybe.length) { s.body.append(h('h3', 'Puede que sirvan'), h('p.note', 'Son de la misma familia técnica, pero no consta para qué modelo se entrenaron.')); maybe.forEach((n) => s.body.append(add(n))); }
  });
}

/** ¿Está escrito en español? Tildes, eñes o un par de palabras muy comunes. */
function looksSpanish(text) {
  const t = String(text || '').toLowerCase();
  if (!t.trim()) return false;
  if (/[áéíóúñ¿¡]/.test(t)) return true;
  return (t.match(/\b(?:una?|el|la|los|las|con|sin|para|por|del|que|muy|mujer|hombre|chica|chico|pelo|ojos|playa|noche|dia|ropa|fondo|mirando|sentad[ao]|de|en|y)\b/g) || []).length >= 2;
}

const SAMPLER_TXT = {
  dpmpp_2m_sde: 'DPM++ 2M SDE: el recomendado para foto', dpmpp_2m: 'DPM++ 2M: equilibrado', euler_ancestral: 'Euler A: el recomendado para anime',
  euler: 'Euler: rápido y limpio', dpmpp_sde: 'DPM++ SDE: más detalle, más lento', dpmpp_3m_sde: 'DPM++ 3M SDE: detalle fino',
};
const SCHED_TXT = { karras: 'Karras: el recomendado', normal: 'Normal', simple: 'Simple', beta: 'Beta: para bigASP', sgm_uniform: 'SGM uniforme', exponential: 'Exponencial' };
/** Solo las opciones que tienen explicación (más la que esté puesta), en vez de las cuarenta de ComfyUI. */
const shortList = (all, txt, current) => [...Object.keys(txt).filter((k) => all.includes(k)), ...(current && !txt[current] ? [current] : [])];
const touched = (m) => Object.keys(prefs[m.name] || {}).some((k) => k !== 'family');

function tuneSheet() {
  sheet('Ajustes de la imagen', (s) => {
    const wf = workflow();
    const m = model();
    const info = !wf && m ? modelInfo(m.name) : null;
    s.body.append(h('button.row', { onclick: () => modelSheet(s.redraw) }, h('span', 'Modelo', h('small', info ? `${info.adult ? 'NSFW. ' : ''}${info.best}. Toca para cambiarlo.` : 'Toca para cambiarlo')), h('em', wf ? wf.name : (m ? short(m.name) : 'ninguno'))));
    if (!wf && m) {
      const p = params(m);
      const fam = FAMILIES[m.family];
      const neg = !ignoresNegative(m.family, m.name);
      s.body.append(
        m.kind === 'ckpt' && !(modelInfo(m.name) && guessFamily(m.name) === m.family) ? row(modelInfo(m.name) ? 'Tipo técnico (no es el modelo)' : 'Tipo técnico del modelo', select(FAMILY_ORDER, m.family, (v) => { prefs[m.name] = { family: v }; store.set('models', prefs); s.redraw(); paintComposer(); }, (f) => FAMILIES[f].label),
          guessFamily(m.name) === m.family ? 'Detectado solo. No hace falta tocarlo.' : `Cambiado a mano. Este modelo es ${FAMILIES[guessFamily(m.name)]?.label || 'otro tipo'}: así dará peores resultados.`) : null,
        m.kind === 'ckpt' && guessFamily(m.name) !== m.family ? h('button.btn', { onclick: () => { prefs[m.name] = {}; store.set('models', prefs); s.redraw(); paintComposer(); toast('Modelo puesto como recomienda su autor.'); } }, 'Arreglar: volver al tipo correcto') : null,
        h('p.note', touched(m) ? 'Has cambiado los ajustes técnicos de este modelo. Si las imágenes salen raras, vuelve a los recomendados.' : 'Los ajustes técnicos ya están puestos como recomienda el autor del modelo. No hace falta tocar nada.'),
        touched(m) ? h('button.btn', { onclick: () => { const fam2 = prefs[m.name]?.family; prefs[m.name] = fam2 ? { family: fam2 } : {}; store.set('models', prefs); s.redraw(); toast('Ajustes recomendados puestos.'); } }, 'Volver a los valores recomendados') : null,
        h('button.row', { onclick: () => { S.advanced = !S.advanced; persist(); s.redraw(); } }, h('span', 'Ajustes técnicos', h('small', 'Pasos, fuerza del prompt y método de dibujo. Solo para afinar.')), h('em', S.advanced ? 'Ocultar' : 'Mostrar')),
        S.advanced ? [
          row('Pasos', number(p.steps, 1, (v) => setParam('steps', Math.max(1, Math.round(v)))), 'Más pasos, más detalle y más tiempo. Entre 25 y 35 va bien.'),
          row(m.family === 'flux' ? 'Guía' : 'Fuerza del prompt (CFG)', m.family === 'flux'
            ? number(p.guidance, 0.1, (v) => setParam('guidance', v)) : number(p.cfg, 0.5, (v) => setParam('cfg', v)), 'Cuánto obedece al texto. Muy alto quema la imagen.'),
          fam.flow ? row('Shift', number(p.shift, 0.5, (v) => setParam('shift', v)), m.family === 'bigasp' ? 'Con scheduler beta, déjalo en 1' : null) : null,
          row('Método de dibujo (sampler)', select(shortList(caps.samplers, SAMPLER_TXT, p.sampler), p.sampler, (v) => setParam('sampler', v), (v) => SAMPLER_TXT[v] || v)),
          row('Ritmo de los pasos (scheduler)', select(shortList(caps.schedulers, SCHED_TXT, p.scheduler), p.scheduler, (v) => setParam('scheduler', v), (v) => SCHED_TXT[v] || v)),
        ] : null,
        h('h3', 'Velocidad y calidad'),
        row('Velocidad', select(['rapido', 'turbo', 'max'], S.velocidad || 'rapido', (v) => { S.velocidad = v; persist(); s.redraw(); }, (v) => ({ rapido: 'Rápida con detalle (8 pasos)', turbo: 'Turbo (4 pasos)', max: 'Sin acelerador (lenta)' })[v]),
          acelerador(m) ? `Acelerador: ${short(acelerador(m).lora)}. Los pasos y el CFG de abajo no se usan.` : (S.velocidad === 'max' ? 'Usa los pasos y el CFG de abajo.' : 'Este modelo no tiene acelerador instalado: va a su velocidad normal.')),
        row('Ampliar con IA', select(['0', '2', '4'], String(S.ampliar || 0), (v) => { S.ampliar = Number(v); persist(); s.redraw(); }, (v) => ({ 0: 'No', 2: '×2 (recomendado)', 4: '×4 (enorme)' })[v]),
          ampliador() ? `Después de generar, otra IA del servidor la amplía (${short(ampliador())}). Con 1 o 2 imágenes por tanda. Hasta 4096 px.` : 'Falta el ampliador en la gráfica: actualiza la lista de modelos.'),
        S.ampliar ? row('Ampliador', select(['rapido', 'max'], S.ampliaModo || 'rapido', (v) => { S.ampliaModo = v; persist(); s.redraw(); }, (v) => ({ rapido: 'Rápido (unos 5 s)', max: 'Máxima nitidez (unos 20 s)' })[v])) : null,
        row('Refinar ×1,5', toggle(S.refinar !== false, (v) => { S.refinar = v; persist(); }), 'Segunda pasada: más resolución y detalle fino (piel, pelo, texturas) sin cambiar la imagen. Con 1 o 2 imágenes por tanda'),
        h('h3', 'LoRA'),
        S.loras.map((l, i) => h('div', null,
          h('div.row', h('span', short(l.name), h('small', loraFit(l.name, m) ? loraLine(l.name) : 'No vale para este modelo: no se aplica.')), h('button.link.warn', { onclick: () => { S.loras.splice(i, 1); persist(); s.redraw(); } }, 'Quitar')),
          h('div.range', 'Fuerza', h('input', { type: 'range', min: 0, max: 1.5, step: 0.05, value: l.strength, oninput: (e) => { l.strength = Number(e.target.value); e.target.nextSibling.textContent = l.strength.toFixed(2); persist(); } }), h('output', l.strength.toFixed(2))))),
        S.loras.length < 4 ? h('button.row', { onclick: () => loraSheet(s.redraw) }, h('span', 'Añadir LoRA')) : null,
        h('button.row', { onclick: () => { const x = mezclaCrear(m); if (!x) { toast('No hay dos LoRA de estilo que valgan para este modelo. Prueba con Qwen-Image.', 6000); return; } S.loras = x; persist(); s.redraw(); toast('Mezcla rara: ' + x.map((l) => `${short(l.name)} ${l.strength}`).join(' + '), 6000); } },
          h('span', '🎲 Mezcla rara de estilos', h('small', 'Pone 2 o 3 LoRA de estilo a la vez con fuerzas al azar. Para experimentar.'))),
        h('h3', 'Prompt'),
        row('Etiquetas de calidad', toggle(S.quality, (v) => { S.quality = v; persist(); }), fam.qpos ? `Añade «${fam.qpos}» por ti` : 'Este modelo no las usa'),
        neg ? h('textarea.inp', { placeholder: 'Lo que no quieres ver, en inglés. Ejemplo: extra fingers, watermark', value: S.negative, oninput: (e) => { S.negative = e.target.value; persist(); } })
          : h('p.note', 'Este modelo no usa prompt negativo.'),
      );
    }
    s.body.append(
      h('h3', 'Semilla'),
      row('Semilla fija', toggle(S.seedFixed, (v) => { S.seedFixed = v; persist(); s.redraw(); }), 'Repite la misma imagen con los mismos ajustes'),
      S.seedFixed ? row('Número', number(S.seed, 1, (v) => { S.seed = Math.max(0, Math.round(v)); persist(); })) : null,
    );
  });
}

// --------------------------------------------------------------------- crear
function pickRef() {
  const input = h('input', { type: 'file', accept: 'image/*', hidden: true, onchange: async () => {
    const file = input.files[0];
    input.remove();
    if (file) await setRef(file);
  } });
  document.body.append(input);
  input.click();
}
async function setRef(blob, clean = false) {
  try {
    const bmp = await loadBitmap(blob);
    if (ref) URL.revokeObjectURL(ref.url);
    ref = { blob, url: URL.createObjectURL(blob), w: bmp.width, h: bmp.height, clean };
    S.ratio = 'orig';
    persist();
    paintComposer();
  } catch { toast('No puedo abrir esa imagen.'); }
}
function clearRef() {
  if (ref) URL.revokeObjectURL(ref.url);
  ref = null;
  if (S.ratio === 'orig') S.ratio = '2:3';
  persist();
  paintComposer();
}

function paintPod() {
  const el = $('.pod');
  if (!el) return;
  el.classList.toggle('on', configured());
  const n = jobs.jobs.size;
  el.lastChild.textContent = !configured() ? 'Sin conectar' : n > 1 ? `${n} en marcha` : n === 1 ? 'Generando' : 'Lista';
}

function paintStage() {
  const stage = $('.stage');
  const under = $('.under');
  if (!stage) return;
  const job = current && jobs.jobs.has(current.pid) ? current : null;
  under.replaceChildren();
  if (job) {
    const frac = job.max ? job.value / job.max : 0;
    const ratio = `${job.meta.w} / ${job.meta.h}`;
    let work = $('.work', stage);
    if (!work) {
      work = h('div.work', h('div.frame', h('img', { alt: '', hidden: true }), h('div.tell'), h('i.line')));
      stage.replaceChildren(work);
    }
    const frame = work.firstChild;
    frame.style.aspectRatio = ratio;
    const img = frame.firstChild;
    if (job.preview && job.preview !== img._b) {
      const old = img.src;
      img._b = job.preview;
      img.src = URL.createObjectURL(job.preview);
      img.hidden = false;
      if (old) setTimeout(() => URL.revokeObjectURL(old), 500);
    }
    const secs = Math.round((Date.now() - job.created) / 1000);
    $('.tell', frame).textContent = job.state === 'running' ? `Generando, ${secs} s`
      : secs > 12 ? `Arrancando la gráfica, ${secs} s` : 'Enviada';
    $('.line', frame).style.width = job.state === 'running' ? `${Math.min(92, Math.round((Date.now() - (job.started || job.created)) / 400))}%` : '0%';
    under.append(h('button.link.warn', { onclick: () => jobs.cancel(job) }, 'Cancelar'));
    return;
  }
  if (results.length) {
    stage.replaceChildren(h('div.slides', results.map((r, i) => h('div', { onclick: () => openViewerById(r.id) },
      r.kind === 'video' ? h('video', { src: r.url, controls: true, playsinline: true, loop: true }) : h('img', { src: r.url, alt: `Resultado ${i + 1}` })))));
    const first = () => results[currentSlide(stage)] || results[0];
    under.append(
      h('button.link', { onclick: async () => saveItems(await itemsById([first().id])) }, 'Guardar'),
      h('button.link', { onclick: () => generate() }, 'Variar'),
      h('button.link', { onclick: async () => { const r = first(); const b = await gallery.blob(r.id); if (b) setRef(b, r.clean); } }, 'Usar de referencia'),
    );
    return;
  }
  stage.replaceChildren(h('p.hint', configured() ? 'Describe una imagen abajo. Aparecerá aquí.' : 'Conecta tu gráfica de RunPod en Ajustes para empezar.'));
}
const currentSlide = (root) => { const s = $('.slides', root); return s ? Math.round(s.scrollLeft / Math.max(1, s.clientWidth)) : 0; };
async function itemsById(ids) { const all = await gallery.all(); return all.filter((i) => ids.includes(i.id)); }

function paintComposer() {
  const box = $('.composer');
  if (!box) return;
  const st = style();
  const m = model();
  const wf = workflow();
  const count = S.count ?? params(m)?.batch ?? 1;
  const ta = h('textarea', { id: 'prompt', rows: 2, enterkeyhint: 'done', placeholder: 'Describe la imagen. Puedes escribir en español.', value: S.prompt,
    oninput: (e) => { S.prompt = e.target.value; persist(); grow(e.target); idea.hidden = !!S.prompt; } });
  const grow = (el) => { el.style.height = 'auto'; el.style.height = Math.min(132, el.scrollHeight) + 'px'; };
  const idea = h('button.idea', { hidden: !!S.prompt, onclick: () => {
    const list = st.ideas?.length ? st.ideas : DEFAULT_STYLES[0].ideas;
    S.prompt = list[Math.floor(Math.random() * list.length)];
    persist(); paintComposer();
  } }, 'Probar una idea para este estilo');
  box.replaceChildren(
    h('div.chips', { role: 'listbox', 'aria-label': 'Estilo' }, styles.filter(vis).map((s) => h('button.chip', {
      class: s.id === st.id ? 'chip on' : 'chip', role: 'option', 'aria-selected': s.id === st.id,
      onclick: () => { S.styleId = s.id; persist(); paintComposer(); },
    }, s.name))),
    h('div.field', ref ? h('div.refbox', h('img', { src: ref.url, alt: 'Referencia' }), h('button', { 'aria-label': 'Quitar referencia', onclick: clearRef }, '×')) : null, ta),
    ref ? h('div.range', 'Cambio', h('input', { type: 'range', min: 0.15, max: 0.95, step: 0.05, value: S.denoise,
      'aria-label': 'Cuánto cambia respecto a la referencia',
      oninput: (e) => { S.denoise = Number(e.target.value); e.target.nextSibling.textContent = Math.round(S.denoise * 100) + '%'; persist(); } }),
      h('output', Math.round(S.denoise * 100) + '%')) : null,
    idea,
    h('div.tools',
      h('button.tool', { onclick: formatSheet }, h('b', S.ratio === 'orig' ? 'Original' : S.ratio), count > 1 ? `×${count}` : null),
      ref ? null : h('button.tool', { onclick: pickRef }, 'Referencia'),
      h('button.tool', { onclick: poseSheet, style: S.pose ? { color: 'var(--calima)' } : null }, S.pose ? 'Postura ✓' : 'Postura'),
      typeof micBtn === 'function' ? (() => { const b = micBtn(() => $('#prompt')); b.className = 'tool'; return b; })() : null,
      h('button.tool', { 'aria-pressed': S.improve ? 'true' : 'false', style: S.improve ? { color: 'var(--calima)' } : null, onclick: () => { S.improve = !S.improve; persist(); paintComposer(); toast(S.improve ? 'La IA convertirá lo que escribas en un prompt profesional.' : 'Se envía lo que escribas, solo traducido si está en español.', 4000); } }, S.improve ? 'Mejorar: sí' : 'Mejorar'),
      h('button.tool', { onclick: tuneSheet, 'aria-label': 'Modelo y ajustes' }, wf ? wf.name : (m ? `${short(m.name).replace(/[_-]?v?\d[\w.]*$/i, '').slice(0, 18)}${modelInfo(m.name)?.adult ? ' · NSFW' : ''}` : 'Elegir modelo')),
      h('button.tool', { 'aria-pressed': adultos() ? 'true' : 'false', title: 'Contenido adulto (NSFW)', style: adultos() ? { color: 'var(--calima)', fontWeight: 700 } : null, onclick: () => cambiaAdultos(!adultos(), paintComposer) }, adultos() ? '🔞 NSFW' : 'NSFW'),
      h('button.go', { onclick: () => generate() }, 'Generar')),
  );
  const chip = $('.chip.on', box);
  chip?.scrollIntoView({ block: 'nearest', inline: 'center' });
  grow(ta);
}

function showCreate() {
  view = 'create';
  app.replaceChildren(
    h('header.bar', h('span.mark', { style: { display: 'inline-flex', alignItems: 'center', gap: '8px' } }, h('img', { src: './marca.png', alt: '', width: 26, height: 26 }), 'calima'), h('button.ver', { title: 'Buscar versión nueva y refrescar', 'aria-label': `Versión ${VERSION}. Tocar para refrescar la app`, onclick: refrescar }, `v${VERSION} ↻`), h('span.pod', h('i'), ''), chipGasto(),
      icoBtn('film', 'Videoclip', () => video.show()), icoBtn('book', 'Cómic', () => comic.show()), icoBtn('grid', 'Galería', showGallery), icoBtn('gear', 'Ajustes', showSettings)),
    h('main', h('div.stage'), h('div.under'), h('div.composer')),
  );
  paintPod(); paintStage(); paintComposer();
}

// -------------------------------------------------------------------- galería
let picked = null;
let galFilter = 'todo'; let galBusca = ''; let galOrden = 'nuevo'; let galPide = false; let galFallo = 0;
async function showGallery() {
  const veniaDeAqui = view === 'gallery';
  view = 'gallery';
  const todos = (await gallery.all()).filter((i) => i.kind !== 'personaje');
  const q = galBusca.trim().toLowerCase();
  const cat = (i) => (i.kind === 'video' ? 'video' : /^comic-/.test(i.id) || i.styleName === 'Cómic' ? 'comic' : /^edit-/.test(i.id) || i.styleName === 'Editada' ? 'edit' : 'imagen');
  const items = todos.filter((i) => (galFilter === 'todo' || (galFilter === 'fav' ? i.vote === 1 : cat(i) === galFilter))
    && (!q || [i.prompt, i.promptEn, i.name, i.styleName, i.model].some((t) => String(t || '').toLowerCase().includes(q))))
    .sort((a, b) => (galOrden === 'viejo' ? 1 : -1) * ((a.created || 0) - (b.created || 0)));
  const cuenta = { todo: todos.length, fav: todos.filter((i) => i.vote === 1).length }; for (const k of ['imagen', 'comic', 'edit', 'video']) cuenta[k] = todos.filter((i) => cat(i) === k).length;
  const sel = picked;
  const head = h('header.bar', icoBtn('back', 'Volver', () => { picked = null; showCreate(); }),
    h('h1', sel ? `${sel.size} elegidas` : 'Galería'),
    items.length ? h('button.link', { onclick: () => { picked = sel ? null : new Set(); showGallery(); } }, sel ? 'Hecho' : 'Elegir') : null);
  const grid = h('div.grid', items.map((it, i) => h('button', {
    class: sel?.has(it.id) ? 'sel' : '', 'aria-label': it.prompt || 'Imagen',
    onclick: () => { if (picked) { picked.has(it.id) ? picked.delete(it.id) : picked.add(it.id); showGallery(); } else openViewer(items, i); },
  }, it.thumb ? h('img', { src: blobUrl('t' + it.id, it.thumb), loading: 'lazy', decoding: 'async', alt: '' }) : h('span', it.kind === 'video' ? 'Vídeo' : ''),
    it.kind === 'video' || it.vote === 1 ? h('span', { style: { position: 'absolute', left: '6px', bottom: '6px', background: 'rgba(0,0,0,.65)', color: '#fff', borderRadius: '8px', padding: '2px 7px', fontSize: '11px', pointerEvents: 'none' } }, [it.kind === 'video' ? '▶ vídeo' : '', it.vote === 1 ? '★' : ''].filter(Boolean).join(' ')) : null)));
  for (const b of grid.children) b.style.position = 'relative';
  const chosen = () => items.filter((i) => sel.has(i.id));
  // Lo que está en el servidor y todavía no en este dispositivo: sale solo, con su miniatura, y se abre con un toque.
  let remotos = null;
  if (typeof video !== 'undefined' && video.servidor && !['imagen', 'comic', 'edit'].includes(galFilter) && !sel && configured()) {
    const cache = video.servidorCache();
    const fresco = cache && Date.now() - cache.at < 10 * 60000;
    if (!fresco && !galPide && Date.now() - galFallo > 60000) {      // una sola petición a la vez: antes se repintaba la galería en bucle mientras el servidor contestaba y no dejaba ni deslizar
      galPide = true;
      video.servidor(true).then(() => { galPide = false; if (view === 'gallery') showGallery(); }).catch(() => { galPide = false; galFallo = Date.now(); });
    }
    const lista = (cache?.lista || []).filter((p) => p.montado !== false && p.size > 0 && !todos.some((i) => i.pid === p.pid && i.bytes === p.size));
    const fecha = (t) => new Date(t * 1000).toLocaleString('es-ES', { day: 'numeric', month: 'short', hour: '2-digit', minute: '2-digit' });
    remotos = h('div', { style: { padding: '10px 16px 0' } },
      h('h3', { style: { margin: '6px 0' } }, 'En el servidor'),
      !cache ? h('p.note', 'Mirando qué vídeos hay en el servidor. Si la gráfica está parada tarda uno o dos minutos; no cierres esta pantalla.')
        : lista.length ? h('div', { style: { display: 'grid', gridTemplateColumns: 'repeat(auto-fill, minmax(150px, 1fr))', gap: '10px' } }, lista.map((p) => h('button', {
          style: { textAlign: 'left', background: 'var(--ceniza)', border: '1px solid var(--linea)', borderRadius: '12px', padding: '0', overflow: 'hidden', color: 'inherit' },
          onclick: async (e) => { const b = e.currentTarget; b.disabled = true; b.style.opacity = '.5'; try { await video.traer(p); } catch (err) { toast(err.message || 'No pude traerlo', 6000); } if (view === 'gallery') showGallery(); },
        }, p.mini ? h('img', { src: 'data:image/jpeg;base64,' + p.mini, alt: '', style: { width: '100%', aspectRatio: '16/10', objectFit: 'cover', display: 'block' } }) : h('div', { style: { aspectRatio: '16/10', display: 'grid', placeItems: 'center' } }, 'Vídeo'),
          h('div', { style: { padding: '8px 10px' } }, h('strong', { style: { fontSize: '13px' } }, `${p.tipo === 'podcast' ? 'Podcast' : 'Videoclip'} · ${p.clips || p.planos || '?'} planos`),
            h('small', { style: { display: 'block', color: 'var(--polvo)' } }, `${fecha(p.t)} · ${(p.size / 1e6).toFixed(1)} MB · tocar para verlo`)))))
          : h('p.note', 'Todo lo del servidor ya está en este dispositivo.'),
      cache ? h('button.link', { onclick: () => { toast('Actualizando la lista del servidor…'); video.servidor(true).then(() => { if (view === 'gallery') showGallery(); }).catch((e) => toast(e.message || 'No pude', 5000)); } }, 'Actualizar la lista del servidor') : null);
  }
  const antes = veniaDeAqui ? app.querySelector('.scroll')?.scrollTop || 0 : 0;      // al repintar no se pierde por dónde ibas
  requestAnimationFrame(() => { const sc = app.querySelector('.scroll'); if (sc && antes) sc.scrollTop = antes; });
  app.replaceChildren(head, h('main',
    h('div.chips', { style: { padding: '8px 16px 0', flexWrap: 'wrap', overflow: 'visible' } }, [['todo', 'Todo'], ['imagen', 'Imágenes'], ['comic', 'Cómics'], ['edit', 'Editadas'], ['video', 'Vídeos'], ['fav', 'Favoritas']].filter(([k]) => cuenta[k] || ['todo', 'imagen', 'video'].includes(k) || galFilter === k).map(([k, t]) => h('button', { class: galFilter === k ? 'chip on' : 'chip', onclick: () => { galFilter = k; picked = null; showGallery(); } }, `${t} (${cuenta[k]})`)),
      typeof video !== 'undefined' && video.personajes ? h('button', { class: 'chip', onclick: () => video.personajes() }, 'Personajes') : null,
      h('button', { class: 'chip', onclick: () => { galOrden = galOrden === 'viejo' ? 'nuevo' : 'viejo'; showGallery(); } }, galOrden === 'viejo' ? 'Antiguas primero' : 'Recientes primero'),
      typeof video !== 'undefined' && video.stored ? h('button', { class: 'chip', onclick: () => video.stored() }, 'Traer vídeos de RunPod') : null),
    todos.length > 8 || q ? h('div', { style: { padding: '8px 16px 0' } }, h('input.inp', { type: 'search', value: galBusca, placeholder: 'Buscar por descripción, estilo o modelo', 'aria-label': 'Buscar en la galería', style: { width: '100%', maxWidth: 'none' },
      onchange: (e) => { galBusca = e.target.value; showGallery(); } })) : null,
    h('div.scroll', { style: { flex: 1 } }, q ? null : remotos, items.length ? grid
      : q ? h('p.empty', `Nada en la galería con «${galBusca}».`)
      : h('p.empty', galFilter === 'video' ? 'Aún no hay vídeos bajados a este dispositivo.' : 'Aún no hay nada aquí.', h('br'), 'Los vídeos hechos en la gráfica aparecen arriba, en «En el servidor».')),
    sel && sel.size ? h('div.dock',
      h('button.btn', { onclick: async () => { await saveItems(chosen()); picked = null; showGallery(); } }, 'Guardar'),
      h('button.btn.ghost', { onclick: async () => { if (confirm(`¿Borrar ${sel.size} de la galería?`)) { await gallery.remove([...sel]); picked = null; showGallery(); } } }, 'Borrar')) : null));
}

async function openViewerById(id) {
  const items = await gallery.all();
  const i = items.findIndex((x) => x.id === id);
  if (i >= 0) openViewer(items, i);
}

function openViewer(items, start) {
  const count = h('span');
  const slides = h('div.slides', items.map(() => h('div')));
  const load = async (i) => {
    const slot = slides.children[i];
    const it = items[i];
    if (!slot || slot.firstChild || !it) return;
    const blob = await gallery.blob(it.id);
    if (!blob || slot.firstChild) return;
    const url = blobUrl(it.id, blob);
    slot.append(it.kind === 'video' ? h('video', { src: url, controls: true, playsinline: true, loop: true }) : h('img', { src: url, alt: it.prompt || '' }));
  };
  const at = () => Math.min(items.length - 1, Math.max(0, Math.round(slides.scrollLeft / Math.max(1, slides.clientWidth))));
  const sync = () => { const i = at(); count.textContent = `${i + 1} / ${items.length}`; load(i); load(i + 1); load(i - 1); };
  const close = () => box.remove();
  const act = (icon, label, fn) => h('button', { onclick: () => fn(items[at()]) }, svg(icon), label);
  const box = h('div.viewer', { role: 'dialog', 'aria-label': 'Imagen' },
    h('div.top', icoBtn('close', 'Cerrar', close), count), slides,
    h('div.acts',
      act('save', 'Guardar', (it) => saveItems([it])),
      act('again', 'Variar', (it) => { close(); reuse(it); showCreate(); generate(); }),
      act('ref', 'Referencia', async (it) => { const b = await gallery.blob(it.id); close(); showCreate(); if (b) setRef(b, !(it.photo ?? it.ref)); }),
      act('reuse', 'Reusar', (it) => { close(); reuse(it); showCreate(); toast('Prompt y ajustes cargados'); }),
      act('thumb', 'Puntuar', voteSheet),
      act('reuse', 'Editar vídeo', (it) => { if (it.kind !== 'video') return toast('Esto es para los vídeos: abre sus planos en el editor.'); close(); video.editar(it.pid); }),
      act('ref', 'Personaje', async (it) => { if (it.kind === 'video') return toast('Para guardar un personaje hace falta una imagen, no un vídeo.'); const b = await gallery.blob(it.id); if (!b) return; const n = prompt('Nombre del personaje', 'Personaje'); if (n === null) return; await video.pjNuevo(b, n, it.promptEn || it.prompt || '', !!(it.photo ?? it.ref)); toast('Guardado en Personajes. Repasa su aspecto escrito antes de usarlo.', 6000); }),
      act('again', 'Animar', async (it) => { if (it.kind === 'video') return toast('Ya es un vídeo. Para animar hace falta una imagen.'); const b = await gallery.blob(it.id); if (!b) return; close(); video.animar(b, !(it.photo ?? it.ref)); }),
      act('reuse', 'Retocar', async (it) => { const b = await gallery.blob(it.id); if (!b) return; close(); if (it.kind === 'video') video.retocar(b, it); else video.editarImagen(b, it); }),
      act('save', 'Ampliar ×2', (it) => { close(); ampliarItem(it); }),
      act('info', 'Datos', infoSheet),
      act('trash', 'Borrar', async (it) => { if (confirm('¿Borrar esta imagen de la galería?')) { await gallery.remove([it.id]); close(); if (view === 'gallery') showGallery(); else { results = results.filter((r) => r.id !== it.id); paintStage(); } } })));
  slides.addEventListener('scroll', () => requestAnimationFrame(sync), { passive: true });
  document.body.append(box);
  slides.scrollLeft = start * slides.clientWidth;
  sync();
}

// -------------------------------------------------------------------- lo que la IA aprende de ti
// Los pulgares y los deseos fijos se guardan aquí y viajan con cada encargo: el director y «Mejorar» los tienen en cuenta.
function memoria() { return Object.assign({ votos: [], notas: '' }, store.get('memoria', {})); }
function memoriaEnvio() {
  const m = memoria();
  const txt = (v) => m.votos.filter((x) => x.v === v).slice(-8).map((x) => x.t);
  return { gusta: txt(1), evita: txt(-1), notas: m.notas.split('\n').map((l) => l.trim()).filter(Boolean).slice(0, 8) };
}
const MOTIVOS = [['cuerpo', 'Cuerpo deformado o partido', 'deformed or split body, broken anatomy'], ['cara', 'Cara rara', 'distorted or melted face'], ['manos', 'Manos mal', 'bad hands, extra or fused fingers'],
  ['reves', 'Imagen al revés o partida', 'upside down image, split frame, collage'], ['nopedi', 'No es lo que pedí', 'does not follow the description'], ['estilo', 'Estilo equivocado', 'wrong visual style'],
  ['mov', 'Movimiento raro', 'unnatural jerky motion, morphing'], ['feo', 'Feo sin más', 'ugly, low quality result']];
/** Nota suelta a algo que no está en la galería (un plano de un vídeo): entra en la misma memoria que los votos. */
/** Opiniones para entrenar: cada voto (imagen, plano o vídeo entero) se archiva en el volumen con su fotograma al mandar el siguiente encargo. */
function archiva(o) {
  const cola = store.get('opiniones', []);
  cola.push({ id: 'op' + Date.now().toString(36) + Math.random().toString(36).slice(2, 6), t: Date.now(), ...o });
  store.set('opiniones', cola.slice(-30));
}
async function miniDe(blob) {      // miniatura pequeña de una imagen de la galería: solo existe en el teléfono
  try {
    if (!blob || !/^image\//.test(blob.type)) return '';
    const b = await createImageBitmap(blob);
    const k = Math.min(1, 384 / Math.max(b.width, b.height));
    const c = document.createElement('canvas'); c.width = Math.round(b.width * k); c.height = Math.round(b.height * k);
    c.getContext('2d').drawImage(b, 0, 0, c.width, c.height);
    return c.toDataURL('image/jpeg', 0.8);
  } catch { return ''; }
}
function votarTexto(id, v, texto, motivos = []) {
  const m = memoria();
  const pl = /^plano-(.+)-(\d+)$/.exec(id), vi = /^video-(.+)$/.exec(id);
  if (v) archiva({ tipo: pl ? 'plano' : vi ? 'proyecto' : 'texto', ...(pl ? { pid: pl[1], plano: +pl[2] + 1 } : vi ? { pid: vi[1] } : {}), v, prompt: String(texto || '').slice(0, 400),
    pegas: motivos.map((k) => (MOTIVOS.find((x) => x[0] === k) || [])[2]).filter(Boolean) });
  m.votos = m.votos.filter((x) => x.id !== id);
  const pegas = motivos.map((k) => (MOTIVOS.find((x) => x[0] === k) || [])[2]).filter(Boolean).join('; ');
  if (v && texto) m.votos.push({ id, v, t: (pegas ? `AVOID ${pegas} | ` : '') + String(texto).slice(0, 220) });
  m.votos = m.votos.slice(-80);
  store.set('memoria', m);
}
async function vote(it, v, motivos = []) {
  const m = memoria();
  m.votos = m.votos.filter((x) => x.id !== it.id);
  const t = [it.promptEn || it.prompt, it.styleName && `style: ${it.styleName}`, it.model && `model: ${short(it.model)}`, it.kind === 'video' ? 'music video' : ''].filter(Boolean).join(' | ').slice(0, 260);
  const pegas = v < 0 ? motivos.map((k) => (MOTIVOS.find((x) => x[0] === k) || [])[2]).filter(Boolean).join('; ') : '';
  if (v && t) m.votos.push({ id: it.id, v, t: (pegas ? `AVOID ${pegas} | ` : '') + t, m: it.model || '', s: it.styleName || '' });
  m.votos = m.votos.slice(-80);
  store.set('memoria', m);
  it.vote = v;
  const blob = await gallery.blob(it.id);
  if (v) archiva({ tipo: it.kind === 'video' ? 'video' : 'imagen', v, prompt: String(it.promptEn || it.prompt || '').slice(0, 400), estilo: it.styleName || '', modelo: it.model || '',
    pegas: pegas ? pegas.split('; ') : [], mini: await miniDe(blob) });
  if (blob) await gallery.put(it, blob);
}
function voteSheet(it) {
  sheet('¿Qué tal ha salido?', (s) => {
    const pegas = new Set();
    const pinta = () => {
      const opt = (v, label, note) => h('button.row', { onclick: async () => { await vote(it, v, [...pegas]); s.close(); toast(v ? 'Apuntado. La IA lo tendrá en cuenta.' : 'Sin nota.'); if (view === 'gallery') showGallery(); } }, h('span', label, h('small', note)), h('em', (it.vote || 0) === v ? 'Elegido' : ''));
      s.body.replaceChildren(
        opt(1, 'Bien', 'Así me gusta: que tire hacia esto.'),
        opt(0, 'Regular', 'Ni fu ni fa. No cuenta.'),
        h('h3', 'Si está mal, ¿qué falla?'),
        h('div.chips', { style: { margin: '0', padding: '0 0 8px', flexWrap: 'wrap', overflow: 'visible' } }, MOTIVOS.map(([k, n]) => h('button', { class: pegas.has(k) ? 'chip on' : 'chip', onclick: () => { pegas.has(k) ? pegas.delete(k) : pegas.add(k); pinta(); } }, n))),
        opt(-1, pegas.size ? `Mal: ${pegas.size} ${pegas.size === 1 ? 'pega marcada' : 'pegas marcadas'}` : 'Mal', 'Esto no: que lo evite. Marca arriba qué falla y lo esquiva mejor.'),
        h('p.note', 'La IA no se reentrena sola: lo que apuntas aquí se le pasa como gustos tuyos cada vez que mejora un prompt o dirige un vídeo. Vale igual para imágenes y para vídeos.'));
    };
    pinta();
  });
}
function memoriaSheet(done) {
  sheet('Lo que la IA sabe de tus gustos', (s) => {
    const m = memoria();
    const n = (v) => m.votos.filter((x) => x.v === v).length;
    const tops = (key) => { const c = {}; m.votos.forEach((x) => { if (x[key]) { c[x[key]] = c[x[key]] || [0, 0]; c[x[key]][x.v > 0 ? 0 : 1]++; } }); return Object.entries(c).sort((a, b) => (b[1][0] - b[1][1]) - (a[1][0] - a[1][1])).slice(0, 5); };
    s.body.append(
      h('p.note', `Has puntuado ${m.votos.length} resultados: ${n(1)} bien y ${n(-1)} mal.`),
      tops('m').length ? [h('h3', 'Modelos que mejor te salen'), tops('m').map(([k, c]) => h('div.row', h('span', short(k)), h('em', `${c[0]} bien · ${c[1]} mal`)))] : null,
      tops('s').length ? [h('h3', 'Estilos'), tops('s').map(([k, c]) => h('div.row', h('span', k), h('em', `${c[0]} bien · ${c[1]} mal`)))] : null,
      h('h3', 'Deseos fijos'),
      h('p.note', 'Una frase por línea. La IA los respeta siempre: «nada de gente con gafas», «luz cálida de atardecer», «planos largos y lentos»…'),
      h('textarea.inp', { value: m.notas, style: { minHeight: '110px' }, 'aria-label': 'Deseos fijos', oninput: (e) => { const mm = memoria(); mm.notas = e.target.value; store.set('memoria', mm); } }),
      h('button.btn.ghost', { onclick: () => { if (confirm('¿Borrar todas las puntuaciones? Los deseos fijos se quedan.')) { const mm = memoria(); mm.votos = []; store.set('memoria', mm); s.close(); done && done(); } } }, 'Olvidar las puntuaciones'));
  });
}

function reuse(it) {
  S.prompt = it.prompt || '';
  S.negative = it.negative || '';
  if (styles.some((s) => s.id === it.styleId)) S.styleId = it.styleId;
  if (it.modelKind === 'wf') { const w = workflows.find((x) => x.name === it.model); if (w) S.wfId = w.id; }
  else if (it.model) { S.model = { kind: it.modelKind || 'ckpt', name: it.model }; S.wfId = null; }
  if (it.ratio && it.ratio !== 'orig') S.ratio = it.ratio;
  else if (it.w && it.h && !ref) S.ratio = ratioOf(it.w, it.h);
  persist();
}

function infoSheet(it) {
  sheet('Datos', (s) => {
    const pair = (k, v) => (v || v === 0 ? [h('dt', k), h('dd', String(v))] : null);
    s.body.append(h('dl.info',
      pair('Prompt', it.prompt), pair('Traducido por la IA', it.promptEn), pair('Estilo', it.styleName), pair('Prompt enviado', it.promptEn ? String(it.positive || '').replace('CALIMA_IMG', it.promptEn) : it.positive), pair('Negativo', it.negative),
      pair('Modelo', it.model && short(it.model)), pair('Tamaño', it.w && `${it.w} × ${it.h}`), pair('Semilla', it.seed),
      pair('Pasos', it.steps), pair('CFG', it.cfg), pair('Sampler', it.sampler && `${it.sampler}, ${it.scheduler}`),
      pair('Referencia', it.ref ? `sí, cambio ${Math.round(it.denoise * 100)}%` : null),
      pair('Fecha', new Date(it.created).toLocaleString('es-ES'))),
      h('button.btn', { onclick: () => { S.seedFixed = true; S.seed = it.seed; persist(); toast('Semilla fijada'); } }, 'Fijar esta semilla'),
      h('button.btn.ghost', { onclick: async () => { try { await navigator.clipboard.writeText(it.positive || it.prompt || ''); toast('Prompt copiado'); } catch { toast('No se pudo copiar'); } } }, 'Copiar prompt'));
  });
}

// -------------------------------------------------------------------- ajustes
function styleSheet(st, done) {
  const draft = st ? { ...st } : { id: 'e' + Date.now().toString(36), name: '', kind: 'free', tags: '{prompt}, ', nl: '{prompt}. ', neg: '', ideas: [] };
  sheet(st ? 'Editar estilo' : 'Estilo nuevo', (s) => {
    const field = (key, ph, area) => h(area ? 'textarea.inp' : 'input.inp', { placeholder: ph, value: draft[key] || '', oninput: (e) => { draft[key] = e.target.value; } });
    s.body.append(
      field('name', 'Nombre'),
      h('p.note', 'Usa {prompt} donde va lo que escribes.'),
      h('h3', 'Para SDXL, Pony, Illustrious, NoobAI (etiquetas)'), field('tags', '{prompt}, …', true),
      h('h3', 'Para bigASP, Flux, Z-Image (frases)'), field('nl', 'A photograph of {prompt}. …', true),
      h('h3', 'Negativo'), field('neg', 'Lo que este estilo debe evitar', true),
      h('button.btn', { onclick: () => {
        if (!draft.name.trim()) return toast('Ponle nombre.');
        styles = st ? styles.map((x) => (x.id === st.id ? draft : x)) : [...styles, draft];
        store.set('styles', styles); s.close(); done();
      } }, 'Guardar estilo'),
      st ? h('button.btn.ghost', { onclick: () => { styles = styles.filter((x) => x.id !== st.id); if (!styles.length) styles = DEFAULT_STYLES; store.set('styles', styles); s.close(); done(); } }, 'Borrar') : null);
  });
}

function workflowSheet(done) {
  sheet('Importar workflow', (s) => {
    let text = ''; let name = ''; let mode = 'nl';
    const file = h('input', { type: 'file', accept: '.json,application/json', hidden: true, onchange: async () => { text = await file.files[0].text(); name = name || file.files[0].name.replace(/\.json$/i, ''); s.redraw2(); } });
    const draw = () => {
      s.body.replaceChildren(
        h('ol.steps', h('li', 'En ComfyUI, abre el workflow y elige ', h('b', 'Archivo, Exportar (API)'), '.'),
          h('li', 'Tráelo aquí. La app le cambia el prompt, la semilla, el tamaño y la imagen de referencia.'),
          h('li', 'Si no acierta con el nodo, escribe ', h('b', '{{prompt}}'), ' o ', h('b', '{{image}}'), ' donde toque y exporta otra vez.')),
        file, h('button.btn.ghost', { onclick: () => file.click() }, text ? 'Archivo cargado' : 'Elegir archivo .json'),
        h('input.inp', { placeholder: 'Nombre', value: name, oninput: (e) => { name = e.target.value; } }),
        h('h3', 'Cómo le gusta el prompt a este modelo'),
        seg(['nl', 'tags'], mode, (v) => { mode = v; draw(); }, (v) => (v === 'nl' ? 'Frases' : 'Etiquetas')),
        h('button.btn', { onclick: () => {
          try {
            const a = analyzeWorkflow(text);
            workflows.push({ id: 'w' + Date.now().toString(36), name: name.trim() || 'Workflow', mode, wf: a.wf, needsImage: a.needsImage });
            store.set('workflows', workflows); s.close(); done();
          } catch (e) { toast(e instanceof SyntaxError ? 'Ese archivo no es un JSON válido.' : e.message, 6000); }
        } }, 'Importar'));
    };
    s.redraw2 = draw;
    draw();
  });
}


function connSheet(done) {
  sheet('Conectar la gráfica', (s) => {
    let ep = conn.endpoint; let key = conn.key;
    const out = h('p.note');
    s.body.append(
      h('p.note', 'Calima pide una gráfica a RunPod solo mientras genera. Hacen falta dos datos de tu cuenta de RunPod; se guardan únicamente en este dispositivo.'),
      h('input.inp', { placeholder: 'ID del endpoint', value: ep, autocapitalize: 'off', autocomplete: 'off', spellcheck: 'false', 'aria-label': 'ID del endpoint', oninput: (e) => { ep = e.target.value; } }),
      h('input.inp', { type: 'password', placeholder: 'Clave API de RunPod', value: key, autocomplete: 'off', 'aria-label': 'Clave API de RunPod', oninput: (e) => { key = e.target.value; } }),
      out,
      h('button.btn', { onclick: async () => {
        if (!ep.trim() || !key.trim()) return toast('Faltan los dos datos.');
        setConn(ep, key);
        paintPod();
        out.textContent = 'Probando la conexión…';
        try {
          const st = await health();
          const w = st?.workers || {};
          out.textContent = `Conectado. Preparando la lista de modelos${(w.idle || 0) + (w.running || 0) ? '' : ' (la gráfica está arrancando, uno o dos minutos)'}…`;
          await loadCaps(true); muestras();
          const list = models().usable;
          if (!workflow() && list[0] && !list.some((m) => m.name === S.model?.name)) { S.model = { kind: list[0].kind, name: list[0].name }; persist(); }
          out.textContent = `Listo: ${list.length} modelos disponibles.`;
          if (view === 'create') { paintStage(); paintComposer(); }
          done?.();
        } catch (e) { out.textContent = explain(e); }
      } }, 'Guardar y probar'));
  });
}

// ---------------------------------------------------------------- gasto: lo de hoy en la barra y el tope diario
/** Contenido adulto (NSFW): se activa o se apaga desde Ajustes o desde la propia pantalla de crear imagen o vídeo. */
function cambiaAdultos(v, luego) {
  const aplica = () => {
    store.set('adultos', !!v); setAdultos(!!v); lookAdultos(!!v);
    toast(v ? 'Contenido adulto activado: siempre con personajes adultos.' : 'Contenido adulto apagado: nada de desnudos ni sexo.');
    luego?.();
  };
  if (!v || store.get('adultosOk', false)) return aplica();
  // Sin confirm() del navegador: en algunas apps y pestañas ese diálogo no sale y el botón parecía no hacer nada.
  sheet('Contenido adulto (NSFW)', (s) => s.body.append(
    h('p', 'Se activan los estilos, guiones y modelos para adultos en imagen y vídeo.'),
    h('p.note', 'Siempre con personajes adultos, y lo que parte de una foto subida sigue sin desnudos. Se apaga con este mismo botón cuando quieras. Solo te lo pregunto esta vez.'),
    h('button.btn', { onclick: () => { store.set('adultosOk', true); s.close(); aplica(); } }, 'Activar'),
    h('button.btn.ghost', { onclick: () => { s.close(); luego?.(); } }, 'Ahora no')));
}
const chipAdultos = (luego) => h('button.ver', { title: 'Contenido adulto (NSFW): toca para activarlo o apagarlo', 'aria-pressed': adultos() ? 'true' : 'false',
  style: adultos() ? { color: 'var(--calima)', fontWeight: 700 } : null, onclick: () => cambiaAdultos(!adultos(), luego) }, adultos() ? '🔞 NSFW' : 'NSFW');
const chipGasto = () => {
  const b = h('button.ver', { title: 'Lo que llevas gastado en RunPod', onclick: () => verGasto() });
  const pinta = () => { const g = gastoResumen(); b.textContent = `${g.hoy.toFixed(2)} $`; b.style.color = g.tope && g.hoy > g.tope ? 'var(--oxido)' : ''; };
  pinta(); window.addEventListener('calima-gasto', pinta);
  return b;
};
function verGasto(again) {
  sheet('Gasto en RunPod', (s) => {
    const g = gastoResumen();
    const tope = h('input.inp', { type: 'number', min: 0, step: 0.5, value: g.tope || '', placeholder: 'Sin tope', style: { maxWidth: '140px' } });
    const vol = h('input.inp', { type: 'number', min: 0, step: 10, value: g.gb || '', placeholder: 'GB', style: { maxWidth: '140px' } });
    s.body.append(
      h('p', `Hoy: ${g.hoy.toFixed(2)} $ · Este mes: ${g.mes.toFixed(2)} $`),
      h('p.note', `Cuenta los segundos que RunPod cobra a cada gráfica (también el arranque y los ${150} s que sigue encendida al acabar) al precio de cada modelo${g.vol ? `, más el volumen de modelos (≈${g.vol.toFixed(2)} $ al día)` : ''}. Es orientativo: el saldo exacto lo ves en RunPod.`),
      h('label', { style: { display: 'flex', gap: '8px', alignItems: 'center' } }, 'Tope al día ($)', tope),
      h('p.note', 'Al pasarlo, Calima te pregunta antes de rodar o entrenar algo nuevo.'),
      h('label', { style: { display: 'flex', gap: '8px', alignItems: 'center' } }, 'Volumen de modelos (GB)', vol),
      h('p.note', 'El tamaño de tu volumen de RunPod (lo ves en Storage). Se cobra cada día, a unos 0,07 $ por GB al mes. Si lo dejas vacío, se calcula lo que ocupa.'),
      h('button.btn', { onclick: () => { const v = Math.max(0, Number(tope.value) || 0); store.set('topeDia', v); store.set('volGB', Math.max(0, Number(vol.value) || 0)); s.close(); toast(v ? `Tope de ${v.toFixed(2)} $ al día.` : 'Sin tope de gasto.'); window.dispatchEvent(new CustomEvent('calima-gasto')); again?.(); } }, 'Guardar'));
  });
}

// ---------------------------------------------------------------- cerebro del director (nube)
function cerebroSheet(again) {
  sheet('Cerebro del director', (s) => {
    const c = cerebro.conf();
    const prov = h('select', cerebro.PROVS.map(([v, t]) => h('option', { value: v, selected: v === c.prov }, t)));
    const nivel = h('select', cerebro.NIVELES.map(([v, t]) => h('option', { value: v, selected: v === c.nivel }, t)));
    const k = h('input.inp', { type: 'password', autocomplete: 'off', spellcheck: 'false', placeholder: 'Clave de API', value: c.clave });
    const info = h('p.note', '');
    const fila = (t, el) => h('label', { style: { display: 'flex', gap: '8px', alignItems: 'center', margin: '8px 0' } }, t, el);
    s.body.append(
      h('p.note', 'Con un cerebro en la nube, el director escribe las ideas, los guiones, los diálogos y los planos como un guionista de verdad, y el asistente responde al momento. Las imágenes y los vídeos se siguen haciendo en tu gráfica. Usa siempre el modelo más nuevo de tu cuenta.'),
      fila('Proveedor', prov), fila('Nivel', nivel), k,
      h('button.btn', { onclick: async () => {
        cerebro.guarda({ prov: prov.value, nivel: nivel.value, clave: k.value.trim(), usar: true });
        if (!cerebro.listo()) { info.textContent = 'Sin clave: el director usa el modelo local de tu gráfica.'; return again?.(); }
        info.textContent = 'Probando…';
        try { const r = await cerebro.pide('Responde solo con dos palabras: «Listo, chacho».', { max: 40 }); info.textContent = `Funciona con ${await cerebro.modelo()}: «${r.slice(0, 60)}»`; }
        catch (e) { info.textContent = e.message; }
        again?.();
      } }, 'Guardar y probar'),
      info,
      c.clave ? h('button.link', { onclick: () => { cerebro.guarda({ clave: '' }); s.close(); toast('Clave quitada: el director vuelve al modelo local.'); again?.(); } }, 'Quitar la clave') : null,
      h('p.note', 'Gemini: la clave se saca gratis en aistudio.google.com (tiene un cupo gratis al día). Claude: en console.anthropic.com, pagando por uso. La clave se guarda solo en este dispositivo. Los textos del guion viajan a Google o Anthropic; con el contenido adulto activado el director usa siempre el modelo local, que no sale de tu gráfica.'));
  });
}
const chipCerebro = (luego) => {
  const nube = cerebro.enUso();
  return h('button.ver', { title: 'Cerebro del director: en la nube o en tu gráfica', style: nube ? { color: 'var(--calima)', fontWeight: 700 } : null,
    onclick: () => {
      if (!cerebro.listo()) return cerebroSheet(luego);
      if (store.get('adultos', false)) return toast('Con el contenido adulto activado, el director piensa siempre en tu gráfica.', 5000);
      cerebro.guarda({ usar: !nube }); toast(!nube ? `Cerebro en la nube: ${cerebro.nombreProv()}.` : 'Cerebro local: el de tu gráfica.'); luego?.();
    } }, nube ? '🧠 Nube' : '🧠 Local');
};

// ---------------------------------------------------------------- voces (ElevenLabs)
function vocesSheet(again) {
  sheet('Voces (ElevenLabs)', (s) => {
    const k = h('input.inp', { type: 'password', autocomplete: 'off', spellcheck: 'false', placeholder: 'Clave de API de ElevenLabs (sk_…)', value: voces.clave() });
    const lang = h('select', voces.IDIOMAS.map(([c, n]) => h('option', { value: c }, n)));
    lang.value = voces.idiomaDef();
    const info = h('p.note', '');
    const comprueba = async () => {
      info.textContent = 'Comprobando…';
      try {
        const sus = await voces.suscripcion(); const m = await voces.modelo();
        info.textContent = `Plan ${sus.plan}: te quedan ${Math.max(0, (sus.limite || 0) - (sus.usados || 0)).toLocaleString('es-ES')} de ${(sus.limite || 0).toLocaleString('es-ES')} caracteres este mes. Modelo de voz: ${m}${sus.clonar ? '' : '. Tu plan no permite clonar voces (sí elegir y diseñar)'}.`;
      } catch (e) { info.textContent = e.message; }
    };
    s.body.append(
      h('p.note', 'Con tu cuenta de ElevenLabs cada personaje tiene su voz propia (una tuya, una de la biblioteca, una diseñada con una descripción o una clonada), y en series y cortos sus frases se graban con ella y se le sincronizan los labios. Siempre con el modelo de voz más nuevo de tu cuenta.'),
      k,
      h('label', { style: { display: 'flex', gap: '8px', alignItems: 'center', margin: '8px 0' } }, 'Idioma por defecto', lang),
      h('button.btn', { onclick: async () => { store.set('elevenKey', k.value.trim()); store.set('elevenLang', lang.value); await comprueba(); again?.(); } }, 'Guardar y comprobar'),
      info,
      h('label.row', h('span', 'Voz automática para el resto', h('small', 'Quien habla sin voz elegida (el camarero, un vecino…) recibe una voz fija de tu cuenta o de la biblioteca, del mismo género, y la mantiene en todo el vídeo.')), h('input.sw', { type: 'checkbox', checked: store.get('vocesTodos', true), onchange: (e) => store.set('vocesTodos', e.target.checked) })),
      voces.clave() ? h('button.link', { onclick: () => { store.set('elevenKey', ''); s.close(); toast('Clave de ElevenLabs quitada de este dispositivo.'); again?.(); } }, 'Quitar la clave') : null,
      h('p.note', 'La clave se guarda solo en este dispositivo y las voces se piden directamente a ElevenLabs, sin pasar por tu gráfica. Clona solo tu voz o voces con permiso de su dueño.'));
    if (voces.clave()) comprueba();
  });
}

async function showSettings() {
  view = 'settings';
  let used = '';
  try { const e = await navigator.storage.estimate(); used = fmtBytes(e.usage); } catch { /* no disponible */ }
  const again = () => { if (view === 'settings') showSettings(); };
  const scroll = h('div.scroll', { style: { flex: 1 } },
    h('h3', 'Gráfica'),
    h('button.row', { onclick: () => connSheet(again) }, h('span', 'Conexión con RunPod',
      h('small', configured() ? `Endpoint ${conn.endpoint}${caps.gpu ? ', última gráfica: ' + caps.gpu : ''}` : 'Sin conectar')), h('em', configured() ? 'Cambiar' : 'Conectar')),
    configured() ? h('button.row', { onclick: async () => {
      toast('Preguntando a la gráfica. Si estaba parada, tarda uno o dos minutos.', 6000);
      try { await loadCaps(true); muestras(); toast(`${models().usable.length} modelos disponibles`); again(); } catch (e) { toast(explain(e), 6000); }
    } }, h('span', 'Actualizar la lista de modelos', h('small', caps.ready ? `${models().usable.length} modelos` : 'Aún sin cargar'))) : null,
    h('p.note', 'La gráfica se enciende sola al generar y se suelta al terminar. Solo pagas los segundos que trabaja.'),
    h('button.row', { onclick: () => cerebroSheet(again) }, h('span', 'Cerebro del director', h('small', (cerebro.listo() ? `${cerebro.nombreProv()} · ${cerebro.enUso() ? 'en uso' : 'apagado: usa el local'}` : 'Pon Gemini o Claude para guiones de verdad') + ` · Local: ${(caps.clipsSingle || []).some((n) => /qwen3\.?5.*9b/i.test(n)) ? 'Qwen 9B' : (caps.clipsSingle || []).some((n) => /qwen3\.?5.*4b/i.test(n)) ? 'Qwen 4B (el 9B no está en tu volumen)' : 'sin modelo de texto'}`)), h('em', cerebro.listo() ? 'Ver' : 'Poner')),
    h('button.row', { onclick: () => vocesSheet(again) }, h('span', 'Voces (ElevenLabs)', h('small', voces.conVoces() ? 'Conectado: los personajes pueden tener voz propia' : 'Sin conectar')), h('em', voces.conVoces() ? 'Ver' : 'Conectar')),
    h('button.row', { onclick: () => verGasto(again) }, h('span', 'Gasto y tope diario', h('small', (() => { const g = gastoResumen(); return `Hoy ${g.hoy.toFixed(2)} $ · mes ${g.mes.toFixed(2)} $${g.tope ? ` · tope ${g.tope.toFixed(2)} $/día` : ''}`; })())), h('em', 'Ver')),
    h('h3', 'Producción'),
    h('button.row', { onclick: () => video.opciones(again) }, h('span', 'Opciones de producción', h('small', 'Perfil, formato, estilo, paleta, transiciones, color y calidad con los que empieza cada proyecto de vídeo')), h('em', 'Abrir')),
    h('h3', 'Contenido adulto'),
    row('Contenido adulto (NSFW)', toggle(adultos(), (v) => {
      cambiaAdultos(v, again);
    }), adultos() ? 'Activado: estilos, guiones y modelos para adultos disponibles' : 'Apagado: nada de desnudos ni sexo y los estilos para adultos no aparecen'),
    h('h3', 'Dónde acaban las imágenes'),
    isIOS ? h('p.note', 'En iPhone, pulsa Guardar en cada imagen para mandarla a Fotos. Aquí en la galería se quedan siempre.')
      : row('Descargar al terminar', toggle(S.autosave, (v) => { S.autosave = v; persist(); }), 'Cada imagen baja sola a Descargas de este dispositivo'),
    row('Guardar como JPG', toggle(S.jpg, (v) => { S.jpg = v; persist(); }), 'Pesa menos y no lleva el prompt dentro del archivo'),
    h('p.note', 'Las imágenes llegan dentro de la respuesta y se borran de RunPod al momento.'),
    h('h3', 'Estilos'),
    styles.filter(vis).map((st) => h('button.row', { onclick: () => styleSheet(st, again) }, h('span', st.name), h('em', 'Editar'))),
    h('button.row', { onclick: () => styleSheet(null, again) }, h('span', 'Estilo nuevo')),
    h('button.row', { onclick: () => { if (confirm('¿Volver a los estilos originales? Se pierden los tuyos.')) { styles = DEFAULT_STYLES; store.set('styles', null); again(); } } }, h('span', 'Restaurar los originales')),
    h('h3', 'Workflows propios'),
    h('p.note', 'Para modelos que no son un checkpoint normal (Qwen, Kontext, Flux 2, vídeo…).'),
    workflows.map((w) => h('div.row', h('span', w.name, h('small', w.needsImage ? 'Pide imagen de referencia' : 'Texto a imagen')),
      h('button.link.warn', { onclick: () => { workflows = workflows.filter((x) => x.id !== w.id); if (S.wfId === w.id) S.wfId = null; store.set('workflows', workflows); persist(); again(); } }, 'Quitar'))),
    h('button.row', { onclick: () => workflowSheet(again) }, h('span', 'Importar workflow')),
    h('h3', 'Aprendizaje'),
    h('button.row', { onclick: () => memoriaSheet(again) }, h('span', 'Tus gustos y deseos fijos', h('small', 'Lo que has puntuado y lo que la IA debe respetar siempre')), h('em', 'Ver')),
    h('h3', 'Este dispositivo'),
    h('div.row', h('span', 'Espacio usado por la galería'), h('em', used || 'sin datos')),
    h('button.row.danger', { onclick: async () => { if (confirm('¿Borrar toda la galería de este dispositivo?')) { await gallery.clear(); results = []; toast('Galería vacía'); again(); } } }, h('span', 'Borrar la galería')),
    h('p.note', { style: { marginTop: '26px' } }, `Calima ${VERSION}`));
  app.replaceChildren(h('header.bar', icoBtn('back', 'Volver', showCreate), h('h1', 'Ajustes')), h('main', scroll));
}

window.addEventListener('calima:caps', () => { if (view === 'create') { paintComposer(); } });
window.addEventListener('calima:auth', () => toast('RunPod rechaza la clave API. Revísala en Ajustes.', 6000));

// ---------------------------------------------------------------- pestañas
// Barra fija abajo: una pestaña por apartado, para no depender de iconos sueltos en la cabecera.
const TABS = [
  ['create', 'Imagen', 'image', () => showCreate()], ['video', 'Vídeo', 'film', () => video.show()],
  ['comic', 'Cómic', 'book', () => comic.show()], ['gallery', 'Galería', 'grid', () => showGallery()], ['settings', 'Ajustes', 'gear', () => showSettings()],
];
const nav = h('nav.tabs', { 'aria-label': 'Apartados' }, TABS.map(([id, label, icon, go]) => {
  const b = icoBtn(icon, label, go);
  b.className = 'tab'; b.dataset.v = id; b.append(h('span', label));
  return b;
}));
function syncNav() {
  if (view === 'login') { nav.remove(); return; }
  if (app.lastElementChild !== nav) app.append(nav);
  for (const b of nav.children) { const on = b.dataset.v === view; b.classList.toggle('on', on); if (on) b.setAttribute('aria-current', 'page'); else b.removeAttribute('aria-current'); }
}
new MutationObserver(syncNav).observe(app, { childList: true });

// --------------------------------------------------------------------- inicio
async function boot() {
  showCreate();
  if (!configured()) return connSheet();
  try {
    await loadCaps(); muestras();
    const list = models().usable;
    if (!workflow() && list[0] && !list.some((m) => m.name === S.model?.name)) { S.model = { kind: list[0].kind, name: list[0].name }; persist(); }
  } catch (e) { if (!(e instanceof AuthError)) toast(explain(e), 6000); }
  jobs.connect();
  if (view === 'create') { paintPod(); paintStage(); paintComposer(); }
}

/** Botón de arriba: mira qué versión hay publicada, vacía lo guardado de la app (no la galería ni los ajustes) y recarga. */
async function refrescar(e) {
  const b = e?.currentTarget;
  if (b) { b.disabled = true; b.textContent = 'Buscando…'; }
  let nueva = '';
  try {
    const sw = await (await fetch('./sw.js?t=' + Date.now(), { cache: 'no-store' })).text();
    nueva = /calima-(?:web-)?([\d.]+)/.exec(sw)?.[1] || '';
  } catch { /* sin conexión */ }
  if (!nueva) { if (b) { b.disabled = false; b.textContent = `v${VERSION} ↻`; } return toast('No hay conexión: sigues en la ' + VERSION + '.', 5000); }
  toast(nueva === VERSION ? `Ya tienes la última, la ${VERSION}. Refrescando por si acaso.` : `Hay versión nueva: pasas de la ${VERSION} a la ${nueva}.`, 4000);
  try {
    if (window.caches) await Promise.all((await caches.keys()).map((k) => caches.delete(k)));
    const reg = await navigator.serviceWorker?.getRegistration();
    if (reg) await reg.update().catch(() => {});
    await Promise.all(['./', './app.js', './app.css', './video.js', './data.js', './core.js', './runpod.js', './comic.js', './voces.js', './historias.js', './visual.js', './asistente.js', './vigia.js', './sw.js'].map((u) => fetch(u, { cache: 'reload' }).catch(() => {})));
  } catch { /* se recarga igual */ }
  setTimeout(() => location.reload(), 900);
}
if ('serviceWorker' in navigator) navigator.serviceWorker.register('./sw.js').catch(() => {});
navigator.storage?.persist?.().catch(() => {});
boot();
initVisual();
function muestras() { cargaMuestras({ runJob, store, server: caps.server, version: VERSION }); }
muestras();
initVigia({ sheet: (t, b) => sheet(t, b) });
initAsistente({ sheet: (t, b) => sheet(t, b), pantalla: () => (view === 'video' ? video.ia() : view === 'comic' ? comic.ia() : null) });
