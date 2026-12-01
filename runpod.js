// Calima: conexión con RunPod Serverless. La gráfica solo existe mientras hay trabajo:
// se manda el grafo de ComfyUI al endpoint y las imágenes vuelven dentro de la respuesta.
import { FAMILIES, guessFamily, isVPred, VERSION } from './data.js';
import { sleep, store, toast } from './core.js';
import * as cerebro from './cerebro.js';

export class AuthError extends Error {}

export const conn = {
  endpoint: store.get('endpoint', ''),
  key: store.get('apikey', ''),
  base: store.get('apibase', 'https://api.runpod.ai/v2'),
};
export const configured = () => !!(conn.endpoint && conn.key);

export function setConn(endpoint, key) {
  conn.endpoint = String(endpoint).trim();
  conn.key = String(key).trim();
  store.set('endpoint', conn.endpoint);
  store.set('apikey', conn.key);
  store.set('caps', null);
  caps.ready = false;
}

/** Llamada al endpoint. Sin body es GET; con body, POST. */
/** Todos los trabajos vivos, vistos al pasar por aquí: quién es, en qué estado está y desde cuándo no cambia. Lo usa el vigía. */
export const vistos = new Map();
function apunta(path, body, data, fallo) {
  try {
    const ahora = Date.now();
    const fin = ['COMPLETED', 'FAILED', 'CANCELLED', 'TIMED_OUT'];
    if ((path === '/run' || path.startsWith('/runsync')) && data?.id && !fin.includes(data.status)) { vistos.set(data.id, { id: data.id, op: body?.input?.op || 'prompt', t0: ahora, estado: data.status || 'IN_QUEUE', desde: ahora, visto: ahora, firma: '', msg: '', red: 0 }); return; }
    const m = /^\/status(?:-sync)?\/([^?]+)/.exec(path);
    if (!m) return;
    let j = vistos.get(m[1]);
    if (fallo) { if (j) j.red += 1; return; }
    if (!data) return;
    if (!j) { j = { id: m[1], op: 'director', t0: ahora, estado: '', desde: ahora, visto: ahora, firma: '', msg: '', red: 0 }; vistos.set(m[1], j); }      // un rodaje que se retoma al abrir la app
    j.red = 0; j.visto = ahora;
    if (!['IN_QUEUE', 'IN_PROGRESS'].includes(data.status)) { vistos.delete(m[1]); return; }
    const o = data.output || {};
    const firma = data.status + '|' + (o.msg || '') + '|' + (o.hechos ?? '') + '|' + (o.fase || '');
    if (firma !== j.firma) { j.firma = firma; j.desde = ahora; }
    j.estado = data.status; j.msg = o.msg || '';
  } catch { /* el vigía nunca rompe un trabajo */ }
}

/** Con cada encargo viajan: si el contenido adulto está activado y las opiniones pendientes de archivar en el volumen (para entrenar). */
function extras(path, body) {
  if (!body?.input || !(path === '/run' || path.startsWith('/runsync'))) return null;
  body.input._adultos = !!store.get('adultos', false);
  const cola = store.get('opiniones', []).slice(0, 20);
  if (!cola.length) { delete body.input._opiniones; return null; }
  body.input._opiniones = cola;
  return new Set(cola.map((o) => o.id));
}
export async function rp(path, body, timeout = 30000) {
  const enviadas = extras(path, body);
  if (body?.input && (path === '/run' || path.startsWith('/runsync')) && (body.input.llm || body.input.texto || body.input.op === 'director')) {
    const n = await cerebro.paraServidor(); if (n) body.input.nube = n; else delete body.input.nube;
  }
  const ctl = new AbortController();
  const timer = setTimeout(() => ctl.abort(), timeout);
  let res;
  try {
    res = await fetch(`${conn.base}/${conn.endpoint}${path}`, {
      method: body === undefined ? 'GET' : 'POST',
      headers: { Authorization: 'Bearer ' + conn.key, 'Content-Type': 'application/json' },
      body: body === undefined ? undefined : JSON.stringify(body),
      signal: ctl.signal,
    });
  } catch (e) { apunta(path, body, null, true); throw e; } finally { clearTimeout(timer); }
  if (res.status === 401 || res.status === 403) {
    window.dispatchEvent(new Event('calima:auth'));
    throw new AuthError('auth');
  }
  const text = await res.text();
  let data = null;
  try { data = text ? JSON.parse(text) : null; } catch { /* no es JSON */ }
  if (!res.ok) {
    const err = new Error(res.status === 404 ? 'RunPod no encuentra ese endpoint. Revisa el ID.' : (data?.error || data?.detail || `RunPod respondió ${res.status}`));
    err.status = res.status;
    if (res.status === 404 && path.startsWith('/status/')) vistos.delete(path.slice(8));
    throw err;
  }
  if (enviadas) store.set('opiniones', store.get('opiniones', []).filter((o) => !enviadas.has(o.id)));
  apunta(path, body, data, false);
  return data;
}

export const health = () => rp('/health');

/** Trabajos cortos (bajar un trozo de vídeo): una sola petición que espera el resultado, sin la pausa fija de 2 s entre preguntas.
 *  Si la gráfica está arrancando, sigue esperando con status-sync; si eso no existiera, vuelve a preguntar como siempre. */
async function runJobRapido_(input, limit = 8 * 60000) {
  const t0 = Date.now();
  const fin = ['COMPLETED', 'FAILED', 'CANCELLED', 'TIMED_OUT'];
  let st = await rp('/runsync?wait=60000', { input }, 75000);
  let sinSync = false;
  while (st && !fin.includes(st.status)) {
    if (!st.id) throw new Error('RunPod no devolvió el trabajo.');
    if (Date.now() - t0 > limit) throw new Error('La gráfica no respondió a tiempo.');
    if (!sinSync) {
      try { st = await rp(`/status-sync/${st.id}?wait=60000`, undefined, 75000); continue; } catch (e) { if (e.status !== 404 && e.status !== 405) throw e; sinSync = true; }
    }
    await sleep(2000);
    st = await rp('/status/' + st.id, undefined, 20000);
  }
  apuntaGasto(st);
  if (st?.status === 'COMPLETED') {
    if (st.output?.error) throw new Error(detailText(st.output));
    notaGpu(st.output?.gpu);
    return st.output || {};
  }
  throw new Error(typeof st?.error === 'string' && st.error ? st.error.slice(0, 200) : 'El trabajo falló en RunPod');
}

const gpusVistas = new Set();
/** El trabajo lo hizo una gráfica de reserva (no la 4090 de siempre): se avisa una vez por sesión y gráfica. */
// ---------------------------------------------------------------- cola única: los grafos de ComfyUI van de uno en uno
// Mandados a la vez, RunPod despierta una gráfica para cada uno y cada arranque en frío (1–2 min cargando modelos) se cobra.
// De uno en uno caen en la misma gráfica ya caliente. Las operaciones ligeras (estado, archivos…) no esperan.
let turnoGpu = Promise.resolve();
const pesado = (input) => input?.op === 'prompt' || !!input?.workflow;
function enCola(fn, input) {
  if (!pesado(input)) return fn();
  const t = turnoGpu.then(fn, fn);
  turnoGpu = t.catch(() => {});
  return t;
}
export const runJob = (input, limit) => enCola(() => runJob_(input, limit), input);
export const runJobRapido = (input, limit) => enCola(() => runJobRapido_(input, limit), input);

// ---------------------------------------------------------------- lo que se gasta: segundos que cobra RunPod × precio de cada gráfica (aprox.)
const PRECIO_H = [[/5090/, 1.89], [/4090/, 1.10], [/L40|6000 Ada/i, 1.89], [/A6000|A40\b/i, 1.22], [/A100/, 2.99], [/H100|H200/, 4.18], [/PRO 4500/i, 1.15], [/A5000|3090|\bL4\b|A4500|A4000/i, 0.69]];
export const precioSeg = (gpu) => ((PRECIO_H.find(([r]) => r.test(String(gpu || ''))) || [0, 1.10])[1]) / 3600;
const ESPERA_FINAL = 150;      // lo que sigue encendida (y cobrando) la gráfica tras el último trabajo
const hoyUTC = () => new Date().toISOString().slice(0, 10);
/** Apunta un trabajo acabado en el libro de gasto (una sola vez por trabajo). */
export function apuntaGasto(st) {
  try {
    if (!st?.id || !['COMPLETED', 'FAILED', 'CANCELLED', 'TIMED_OUT'].includes(st.status)) return;
    const libro = store.get('gasto', { dias: {}, ids: [] });
    if (libro.ids.includes(st.id)) return;
    const o = st.output && typeof st.output === 'object' ? st.output : {};
    const seg = Number(o.facturable) || (Number(st.executionTime) || 0) / 1000;
    libro.ids = [...libro.ids, st.id].slice(-500);
    if (seg > 0) libro.dias[hoyUTC()] = Math.round(((libro.dias[hoyUTC()] || 0) + (seg + (o.primero ? ESPERA_FINAL : 0)) * precioSeg(o.gpu)) * 10000) / 10000;
    if (o.volumen_gb > 0 && o.volumen_gb < 5000) libro.volumen = o.volumen_gb;
    store.set('gasto', libro);
    window.dispatchEvent(new CustomEvent('calima-gasto'));
  } catch { /* el libro es orientativo */ }
}
/** Gasto de hoy y del mes (con lo que cuesta tener el volumen) y el tope diario. */
export function gastoResumen() {
  const libro = store.get('gasto', { dias: {}, ids: [] });
  const hoy = hoyUTC(); const mes = hoy.slice(0, 7);
  const gb = Number(store.get('volGB', 0)) || (libro.volumen < 5000 ? libro.volumen : 0) || 0;
  const vol = gb * 0.07 / 30;
  const gpuMes = Object.entries(libro.dias).filter(([k]) => k.startsWith(mes)).reduce((a, [, v]) => a + v, 0);
  return { hoy: (libro.dias[hoy] || 0) + vol, mes: gpuMes + vol * Number(hoy.slice(8, 10)), vol, gb, tope: Number(store.get('topeDia', 0)) || 0 };
}
/** ¿Se ha pasado del tope de hoy? Devuelve el texto del aviso o ''. */
export function pasaTope(extra = 0) {
  const g = gastoResumen();
  return g.tope && g.hoy + extra > g.tope ? `Hoy llevas ${g.hoy.toFixed(2)} $${extra ? ` y esto suma unos ${extra.toFixed(2)} $` : ''}: te pasas de tu tope de ${g.tope.toFixed(2)} $ al día.` : '';
}

export function notaGpu(nombre) {
  const g = String(nombre || '').replace(/NVIDIA|GeForce/gi, '').replace(/\s+/g, ' ').trim();
  if (!g || /4090/.test(g) || gpusVistas.has(g)) return;
  gpusVistas.add(g);
  const fuerte = /5090|L40|6000|A6000|A40|H100|A100/i.test(g);
  toast(`No había 4090 libre: esta vez trabaja una ${g} de reserva. ${fuerte ? 'Es más potente: cobra algo más por segundo pero tarda menos.' : 'Va algo más lenta, pero no se queda esperando.'}`, 8000);
}

function detailText(out) {
  const d = out?.detail || {};
  const first = d.node_errors && Object.values(d.node_errors)[0];
  const e = first?.errors?.[0];
  if (e) {
    const what = e.extra_info?.input_name ? ` (${e.extra_info.input_name})` : '';
    if (/not in list/i.test(e.message || '')) return `Falta un archivo en el volumen${what}: ${String(e.details || '').slice(0, 120)}`;
    return `${first.class_type}${what}: ${e.message}`;
  }
  return d.error?.message || d.message || 'La gráfica devolvió un error';
}

/** Lanza un trabajo y espera el resultado (para cosas cortas, como la lista de modelos). */
async function runJob_(input, limit = 8 * 60000) {
  const res = await rp('/run', { input }, 60000);
  const t0 = Date.now();
  while (Date.now() - t0 < limit) {
    await sleep(2000);
    const st = await rp('/status/' + res.id, undefined, 20000);
    apuntaGasto(st);
    if (st.status === 'COMPLETED') {
      if (st.output?.error) throw new Error(detailText(st.output));
      notaGpu(st.output?.gpu);
      return st.output || {};
    }
    if (['FAILED', 'CANCELLED', 'TIMED_OUT'].includes(st.status)) throw new Error(typeof st.error === 'string' ? st.error.slice(0, 200) : 'El trabajo falló en RunPod');
  }
  throw new Error('La gráfica no respondió a tiempo.');
}

function applyCaps(c) {
  Object.assign(caps, c, { nodes: new Set(c.nodes || []), ready: true });
}

/** Lista de modelos del volumen. Se guarda en el dispositivo; force la vuelve a pedir a la gráfica. */
export async function loadCaps(force = false) {
  if (!force) {
    const saved = store.get('caps', null);
    // La lista se vuelve a pedir sola una vez al día y cuando cambia la versión de la app.
    if (saved) {
      applyCaps(saved);
      if (!(saved.app === VERSION && Date.now() - (saved.at || 0) < 24 * 3600e3)) fetchCaps().then(() => window.dispatchEvent(new Event('calima:caps'))).catch(() => {});
      return caps;
    }
  }
  return fetchCaps();
}

async function fetchCaps() {
  const out = await runJob({ op: 'caps' });
  const info = out.info || {};
  const d = (out.stats?.devices || [])[0] || {};
  const m = String(d.name || '').match(/(RTX|GTX|A\d{4}|L\d{1,2}S?|H100|A100|V100|T4|Tesla|Radeon)[^:]*/i);
  const c = {
    nodes: Object.keys(info),
    ckpts: options(info, 'CheckpointLoaderSimple', 'ckpt_name'), unets: options(info, 'UNETLoader', 'unet_name'),
    loras: options(info, 'LoraLoader', 'lora_name'), loraInfo: out.loras || {}, upscalers: options(info, 'UpscaleModelLoader', 'model_name'), vaes: options(info, 'VAELoader', 'vae_name'),
    samplers: options(info, 'KSampler', 'sampler_name'), schedulers: options(info, 'KSampler', 'scheduler'),
    clips1: options(info, 'DualCLIPLoader', 'clip_name1'), clipsSingle: options(info, 'CLIPLoader', 'clip_name'),
    gpu: m ? m[0].replace(/NVIDIA|GeForce/gi, '').trim() : '', comfy: out.stats?.system?.comfyui_version || '',
    server: out.v || 0, voces: out.voces, app: VERSION, at: Date.now(),
  };
  store.set('caps', c);
  applyCaps(c);
  return caps;
}

// --------------------------------------------------------------- capacidades

function options(info, node, input) {
  const spec = info?.[node]?.input?.required?.[input] ?? info?.[node]?.input?.optional?.[input];
  if (!spec) return [];
  if (Array.isArray(spec[0])) return spec[0];
  if (spec[0] === 'COMBO') return spec[1]?.options || [];
  return [];
}

export const caps = {
  ready: false, nodes: new Set(), ckpts: [], unets: [], loras: [], vaes: [], samplers: [], schedulers: [],
  clips1: [], clipsSingle: [], gpu: '', vram: null, comfy: '',
};

const pick = (list, rx) => list.find((n) => rx.test(n)) || null;

/** Codificadores de texto y VAE que necesita un modelo suelto (carpeta diffusion_models). */
export function encodersFor(family) {
  const vae = pick(caps.vaes, /(^|[\\/])ae\.(safetensors|sft)$/i) || pick(caps.vaes, /flux.*(vae|ae)|ae\./i);
  if (family === 'flux') {
    const t5 = pick(caps.clips1, /t5/i);
    const l = pick(caps.clips1, /clip[-_]?l/i);
    return t5 && l && vae ? { t5, clip_l: l, vae } : null;
  }
  if (family === 'zimage') {
    const qwen = pick(caps.clipsSingle, /qwen[-_]?3[-_]?4b/i);
    return qwen && vae ? { qwen, vae } : null;
  }
  if (family === 'qwen') {
    const te = pick(caps.clipsSingle, /qwen_2\.5_vl_7b/i);
    const qv = pick(caps.vaes, /qwen_image_vae/i);
    return te && qv ? { te, vae: qv } : null;
  }
  if (family === 'chroma') {
    const t5 = pick(caps.clipsSingle, /t5xxl_fp16/i) || pick(caps.clipsSingle, /t5xxl/i);
    return t5 && vae ? { t5, vae } : null;
  }
  return null;
}

/** Lista de modelos utilizables y de los que necesitan workflow propio. */
export function listModels(prefs = {}) {
  const usable = [];
  const other = [];
  for (const name of caps.ckpts) {
    usable.push({ kind: 'ckpt', name, family: prefs[name]?.family || guessFamily(name, 'ckpt') });
  }
  for (const name of caps.unets) {
    const family = guessFamily(name, 'unet');
    if (family && !/kontext|fill|canny|depth|redux|edit|control/i.test(name) && encodersFor(family)) {
      usable.push({ kind: 'unet', name, family });
    } else other.push(name);
  }
  return { usable, other };
}

export const short = (name) => String(name).split(/[\\/]/).pop().replace(/\.(safetensors|ckpt|sft|gguf|pt)$/i, '');

// --------------------------------------------------------------------- grafos
/** Grafo de ComfyUI (formato API) para texto→imagen o imagen→imagen. */
export function buildGraph(p) {
  const g = {};
  let n = 0;
  const add = (class_type, inputs) => { g[String(++n)] = { class_type, inputs }; return String(n); };
  const fam = FAMILIES[p.family] || FAMILIES.sdxl;
  let model; let clip; let vae;

  if (p.model.kind === 'unet') {
    model = [add('UNETLoader', { unet_name: p.model.name, weight_dtype: 'default' }), 0];
    clip = p.family === 'zimage'
      ? [add('CLIPLoader', { clip_name: p.enc.qwen, type: 'lumina2' }), 0]
      : p.family === 'qwen' ? [add('CLIPLoader', { clip_name: p.enc.te, type: 'qwen_image' }), 0]
      : p.family === 'chroma' ? [add('CLIPLoader', { clip_name: p.enc.t5, type: 'chroma' }), 0]
      : [add('DualCLIPLoader', { clip_name1: p.enc.t5, clip_name2: p.enc.clip_l, type: 'flux' }), 0];
    vae = [add('VAELoader', { vae_name: p.enc.vae }), 0];
  } else {
    const ck = add('CheckpointLoaderSimple', { ckpt_name: p.model.name });
    model = [ck, 0]; clip = [ck, 1]; vae = [ck, 2];
    if (p.vae) vae = [add('VAELoader', { vae_name: p.vae }), 0];
  }
  for (const l of p.loras || []) {
    const id = add('LoraLoader', { model, clip, lora_name: l.name, strength_model: l.strength, strength_clip: l.strength });
    model = [id, 0]; clip = [id, 1];
  }
  const acel = p.acel || null;      // LoRA de pocos pasos (Lightning en Qwen-Image, DMD2 en SDXL): la misma imagen en una fracción del tiempo
  if (acel) model = [add('LoraLoaderModelOnly', { model, lora_name: acel.lora, strength_model: 1 }), 0];
  if (isVPred(p.model.name)) model = [add('ModelSamplingDiscrete', { model, sampling: 'v_prediction', zsnr: false }), 0];
  if (fam.flow === 'sd3') model = [add('ModelSamplingSD3', { model, shift: p.shift ?? fam.shift }), 0];
  if (fam.flow === 'aura') model = [add('ModelSamplingAuraFlow', { model, shift: p.shift ?? fam.shift }), 0];
  if (p.clipSkip && p.clipSkip < -1) clip = [add('CLIPSetLastLayer', { clip, stop_at_clip_layer: p.clipSkip }), 0];

  let pos = [add('CLIPTextEncode', { text: p.positive, clip }), 0];
  const neg = p.noNeg
    ? [add('ConditioningZeroOut', { conditioning: pos }), 0]
    : [add('CLIPTextEncode', { text: p.negative || '', clip }), 0];
  if (p.family === 'flux') pos = [add('FluxGuidance', { conditioning: pos, guidance: p.guidance ?? 3.5 }), 0];

  let latent; let denoise = 1;
  if (p.ref) {
    const img = add('LoadImage', { image: p.ref.image });
    latent = [add('VAEEncode', { pixels: [img, 0], vae }), 0];
    if (p.batch > 1) latent = [add('RepeatLatentBatch', { samples: latent, amount: p.batch }), 0];
    denoise = p.ref.denoise;
  } else {
    const cls = fam.latent === 'sd3' && caps.nodes.has('EmptySD3LatentImage') ? 'EmptySD3LatentImage' : 'EmptyLatentImage';
    latent = [add(cls, { width: p.w, height: p.h, batch_size: p.batch }), 0];
  }
  const muestreo = acel ? { steps: acel.steps, cfg: acel.cfg, sampler_name: acel.sampler, scheduler: acel.scheduler } : { steps: p.steps, cfg: p.cfg, sampler_name: p.sampler, scheduler: p.scheduler };
  const ks = add('KSampler', { model, seed: p.seed, ...muestreo, positive: pos, negative: neg, latent_image: latent, denoise });
  let dec = add('VAEDecode', { samples: [ks, 0], vae });
  const esc = p.refina ? Math.min(1.5, 2048 / Math.max(p.w || 1024, p.h || 1024)) : 1;
  if (esc > 1.05) {      // refinado: se amplía y se repasa con poco ruido. Más resolución y detalle fino (piel, pelo, texturas) sin cambiar la imagen
    const up = add('ImageScaleBy', { image: [dec, 0], upscale_method: 'lanczos', scale_by: Math.round(esc * 100) / 100 });
    const l2 = add('VAEEncode', { pixels: [up, 0], vae });
    const k2 = add('KSampler', { model, seed: p.seed, ...muestreo, steps: acel ? Math.max(4, Math.round(acel.steps / 2)) : Math.max(10, Math.round(p.steps * 0.5)), positive: pos, negative: neg, latent_image: [l2, 0], denoise: acel ? 0.4 : 0.35 });
    dec = add('VAEDecode', { samples: [k2, 0], vae });
  }
  if (p.ampliar?.modelo) {      // ampliación con IA (UltraSharp, Real-ESRGAN…): el modelo saca ×4 y se baja con lanczos al tamaño pedido (×2 o ×4 del original, 4096 px como mucho)
    const um = add('UpscaleModelLoader', { model_name: p.ampliar.modelo });
    dec = add('ImageUpscaleWithModel', { upscale_model: [um, 0], image: [dec, 0] });
    const lado = Math.max(p.w || 1024, p.h || 1024);
    const k = Math.min(lado * (p.ampliar.factor || 2), 4096) / (lado * (esc > 1.05 ? Math.round(esc * 100) / 100 : 1) * 4);
    if (k < 0.98) dec = add('ImageScaleBy', { image: [dec, 0], upscale_method: 'lanczos', scale_by: Math.round(k * 1000) / 1000 });
  }
  add('SaveImage', { images: [dec, 0], filename_prefix: p.prefix });
  return g;
}

// ----------------------------------------------------------- workflows propios
const isLink = (v) => Array.isArray(v) && v.length === 2 && (typeof v[0] === 'string' || typeof v[0] === 'number');
const TEXT_KEYS = ['text', 'prompt', 'value', 'string', 'text_g', 't5xxl'];

function findText(wf, link, depth = 0, seen = new Set()) {
  if (!isLink(link) || depth > 8) return null;
  const id = String(link[0]);
  if (seen.has(id) || !wf[id]) return null;
  seen.add(id);
  const inp = wf[id].inputs || {};
  for (const k of TEXT_KEYS) if (typeof inp[k] === 'string') return { id, key: k };
  for (const k of [...TEXT_KEYS, 'conditioning', 'positive', 'conditioning_1', 'conditioning_to', 'cond']) {
    const r = isLink(inp[k]) ? findText(wf, inp[k], depth + 1, seen) : null;
    if (r) return r;
  }
  return null;
}

function tracePrompt(wf) {
  let pos = null; let neg = null;
  for (const node of Object.values(wf)) {
    const inp = node.inputs || {};
    if (!pos && isLink(inp.positive)) {
      pos = findText(wf, inp.positive);
      neg = isLink(inp.negative) ? findText(wf, inp.negative) : null;
    }
  }
  if (!pos) {
    for (const node of Object.values(wf)) {
      if (/Guider/.test(node.class_type) && isLink(node.inputs?.conditioning)) { pos = findText(wf, node.inputs.conditioning); break; }
    }
  }
  if (neg && pos && neg.id === pos.id) neg = null;
  return { pos, neg };
}

/** Comprueba un JSON exportado con «Export (API)» y dice qué sabe hacer. */
export function analyzeWorkflow(json) {
  const wf = typeof json === 'string' ? JSON.parse(json) : json;
  if (!wf || typeof wf !== 'object' || Array.isArray(wf)) throw new Error('No es un workflow');
  if (wf.nodes && wf.links) throw new Error('Ese es el formato del editor. En ComfyUI usa «Exportar (API)».');
  const nodes = Object.values(wf);
  if (!nodes.length || !nodes.every((n) => n && n.class_type && n.inputs)) throw new Error('No es un workflow en formato API');
  const text = JSON.stringify(wf);
  const { pos } = tracePrompt(wf);
  const loads = nodes.filter((n) => n.class_type === 'LoadImage').length;
  if (!text.includes('{{prompt}}') && !pos) throw new Error('No encuentro dónde va el prompt. Escribe {{prompt}} en el nodo de texto y exporta otra vez.');
  return { wf, needsImage: text.includes('{{image}}') || loads > 0 };
}

export function prepareWorkflow(source, p) {
  const wf = JSON.parse(JSON.stringify(source));
  const raw = JSON.stringify(source);
  const hasP = raw.includes('{{prompt}}');
  const hasI = raw.includes('{{image}}');
  const trace = tracePrompt(wf);
  let firstLoad = true;
  for (const node of Object.values(wf)) {
    const inp = node.inputs;
    for (const [k, v] of Object.entries(inp)) {
      if (typeof v === 'string') {
        let s = v.split('{{prompt}}').join(p.positive).split('{{negative}}').join(p.negative || '');
        if (p.ref) s = s.split('{{image}}').join(p.ref.image);
        if (k === 'filename_prefix') s = p.prefix;
        inp[k] = s;
      } else if (typeof v === 'number' && (k === 'seed' || k === 'noise_seed')) inp[k] = p.seed;
    }
    if (/^Empty.*Latent/.test(node.class_type) && typeof inp.width === 'number' && typeof inp.height === 'number' && !p.ref) {
      inp.width = p.w; inp.height = p.h;
      if (typeof inp.batch_size === 'number') inp.batch_size = p.batch;
    }
    if (node.class_type === 'LoadImage' && p.ref && !hasI && firstLoad) { inp.image = p.ref.image; firstLoad = false; }
  }
  if (!hasP && trace.pos) wf[trace.pos.id].inputs[trace.pos.key] = p.positive;
  if (!raw.includes('{{negative}}') && trace.neg && p.safetyNeg) {
    const t = wf[trace.neg.id].inputs;
    t[trace.neg.key] = [t[trace.neg.key], p.safetyNeg].filter(Boolean).join(', ');
  }
  return wf;
}

// -------------------------------------------------------------------- trabajos
function b64ToBlob(data, mime) {
  const bin = atob(data);
  const u = new Uint8Array(bin.length);
  for (let i = 0; i < bin.length; i++) u[i] = bin.charCodeAt(i);
  return new Blob([u], { type: mime || 'image/png' });
}

function blobToB64(blob) {
  return new Promise((res, rej) => {
    const fr = new FileReader();
    fr.onload = () => res(String(fr.result).split(',')[1] || '');
    fr.onerror = () => rej(fr.error);
    fr.readAsDataURL(blob);
  });
}

/**
 * Cola de trabajos en RunPod. Avisa por callbacks:
 *  onUpdate(job)  estado      onFiles(job, [{file, blob}])  imágenes      onText(job, texto)
 *  onError(job, mensaje)      onFail(job, mensaje|null)     onChange()
 */
const esVideo = (g) => Object.values(g || {}).some((n) => /SaveVideo|VHS_VideoCombine|CreateVideo|SaveAnimated/.test(n?.class_type || ''));
export class Jobs {
  constructor(hooks, saved = []) {
    this.hooks = hooks;
    this.jobs = new Map(saved.map((j) => [j.pid, { ...j, state: 'queued', busy: false, misses: 0 }]));
    this.polling = false;
    this.timer = setInterval(() => this.poll(), 2000);
    document.addEventListener('visibilitychange', () => { if (!document.hidden) this.poll(); });
  }

  list() { return [...this.jobs.values()].map(({ pid, meta, created }) => ({ pid, meta, created })); }

  connect() { this.poll(); }

  /** Encola un grafo. ref = { name, data } es la imagen de referencia, que viaja dentro del trabajo. */
  async submit(graph, meta, ref, extra) {
    const input = { op: 'prompt', workflow: graph, ...(extra || {}) };
    if (ref?.data) input.images = [{ name: ref.name, data: ref.data }];
    if (!('timeout' in input) && !esVideo(graph)) input.timeout = 300;      // una imagen no espera más de 5 minutos en la gráfica: si se cuelga, vuelve con error y se relanza
    const res = await rp('/run', { input }, 60000);
    if (!res?.id) throw new Error('RunPod no aceptó el trabajo.');
    const job = { pid: res.id, meta, created: Date.now(), state: 'queued', busy: false, misses: 0, envio: input };
    this.jobs.set(job.pid, job);
    this.hooks.onChange?.();
    this.hooks.onUpdate?.(job);
    return job;
  }

  async cancel(job) {
    try { await rp('/cancel/' + job.pid, {}, 15000); } catch { /* se quita igual */ }
    this.fail(job, null);
  }

  async poll() {
    if (this.polling || !this.jobs.size) return;
    this.polling = true;
    try {
      for (const job of [...this.jobs.values()]) {
        if (job.busy) continue;
        let st;
        try { st = await rp('/status/' + job.pid, undefined, 20000); } catch (e) {
          if (e.status === 404 && ++job.misses >= 3) this.fail(job, 'RunPod ya no tiene este trabajo. Lánzalo otra vez.');
          continue;
        }
        apuntaGasto(st);
        if (st.status === 'COMPLETED') { notaGpu(st.output?.gpu); await this.finish(job, st.output || {}); continue; }
        if (['FAILED', 'TIMED_OUT'].includes(st.status) && await this.relanza(job, 'fallo')) continue;
        if (['FAILED', 'CANCELLED', 'TIMED_OUT'].includes(st.status)) {
          this.fail(job, st.status === 'CANCELLED' ? null : (typeof st.error === 'string' && st.error ? st.error.slice(0, 200) : 'El trabajo falló en RunPod.'));
          continue;
        }
        if (st.status === 'IN_PROGRESS' && job.state !== 'running') { job.state = 'running'; job.started = Date.now(); }
        const imagen = job.envio && !esVideo(job.envio.workflow);
        if (imagen && job.state === 'running' && Date.now() - job.started > 6 * 60e3 && await this.relanza(job, 'atascado')) continue;      // colgado en la gráfica
        if (imagen && job.state === 'queued' && !job.avisado && Date.now() - job.created > 3 * 60e3) { job.avisado = true; this.hooks.onSlow?.(job); }
        this.hooks.onUpdate?.(job);
      }
    } finally { this.polling = false; }
  }

  /** Atascado, caído o terminado sin nada: se cancela y se relanza una vez el mismo trabajo (mismo objeto, otro id), sin que tengas que hacer nada. */
  async relanza(job, motivo) {
    if (job.reintentado || !job.envio) return false;
    job.reintentado = true; job.busy = true;
    try { await rp('/cancel/' + job.pid, {}, 15000); } catch { /* da igual: se lanza otro */ }
    try {
      const res = await rp('/run', { input: job.envio }, 60000);
      if (!res?.id) return false;
      this.jobs.delete(job.pid);
      Object.assign(job, { pid: res.id, created: Date.now(), started: 0, state: 'queued', misses: 0, avisado: false });
      this.jobs.set(job.pid, job);
      this.hooks.onRetry?.(job, motivo); this.hooks.onChange?.(); this.hooks.onUpdate?.(job);
      return true;
    } catch { return false; } finally { job.busy = false; }
  }

  async finish(job, out) {
    job.busy = true;
    if (out.error && ['timeout', 'caida'].includes(out.error) && await this.relanza(job, out.error)) return;
    if (out.error) return this.fail(job, detailText(out));
    const vacio = !(out.images || []).length && !(out.text || []).length && !job.envio?.save && Object.values(job.envio?.workflow || {}).some((n) => n.class_type === 'SaveImage');
    if (vacio && await this.relanza(job, 'vacio')) return;
    if (vacio) return this.fail(job, 'La gráfica terminó sin devolver ninguna imagen. Vuelve a darle: suele ser un trabajador recién arrancado.');
    if (out.prompt_en) job.meta.promptEn = out.prompt_en;
    const got = (out.images || []).map((i) => ({ file: { filename: i.filename, subfolder: '', type: 'output' }, blob: b64ToBlob(i.data, i.mime) }));
    const texts = out.text || [];
    try {
      if (texts.length) await this.hooks.onText?.(job, texts.join('\n'));
      if (got.length || !texts.length) await this.hooks.onFiles?.(job, got);
    } catch (e) { console.error(e); }
    this.jobs.delete(job.pid);
    job.state = 'done';
    this.hooks.onChange?.();
    this.hooks.onUpdate?.(job);
  }

  fail(job, message) {
    if (!this.jobs.has(job.pid)) return;
    this.jobs.delete(job.pid);
    job.state = message ? 'error' : 'cancelled';
    this.hooks.onChange?.();
    if (message) this.hooks.onError?.(job, message);
    this.hooks.onFail?.(job, message);
    this.hooks.onUpdate?.(job);
  }
}

/** Prepara la referencia para viajar dentro del trabajo. Devuelve { image, file }. */
export async function uploadRef(blob, name) {
  return { image: name, file: { name, data: await blobToB64(blob) } };
}

export function explain(err) {
  if (err instanceof AuthError) return 'RunPod rechaza la clave API. Revísala en Ajustes.';
  if (err?.name === 'AbortError' || err instanceof TypeError) return 'No hay conexión con RunPod.';
  return err?.message || 'No se pudo lanzar';
}
