// Calima: voces de los personajes con ElevenLabs. Siempre con el modelo de voz más nuevo de la cuenta (Eleven v4 hoy;
// si sale otro, se usa solo). La clave vive únicamente en este dispositivo y las llamadas van directas de la app a
// ElevenLabs: no pasan por la gráfica ni se guardan en RunPod.
import { store } from './core.js';

const API = 'https://api.elevenlabs.io';
export const clave = () => store.get('elevenKey', '');
export const conVoces = () => !!clave();
export const IDIOMAS = [['es', 'Español'], ['en', 'Inglés'], ['pt', 'Portugués'], ['fr', 'Francés'], ['it', 'Italiano'], ['de', 'Alemán'],
  ['ca', 'Catalán'], ['gl', 'Gallego'], ['eu', 'Euskera'], ['nl', 'Neerlandés'], ['ja', 'Japonés'], ['zh', 'Chino'], ['ar', 'Árabe']];
export const idiomaDef = () => store.get('elevenLang', 'es');
export const nombreIdioma = (c) => (IDIOMAS.find((x) => x[0] === c) || [c, c])[1];
/** Las etiquetas de interpretación que entiende Eleven v4 (van en inglés, entre corchetes, delante de la frase). */
export const ETIQUETAS = ['whispering', 'shouting', 'laughing', 'sigh', 'crying', 'nervous', 'angry', 'sarcastic', 'excited', 'softly', 'under his breath', 'pause'];

async function api(path, { method = 'GET', json, form, query, binario = false } = {}) {
  const k = clave();
  if (!k) throw new Error('Pon tu clave de ElevenLabs en Ajustes › Voces.');
  const q = query ? '?' + new URLSearchParams(Object.entries(query).filter(([, v]) => v !== undefined && v !== null && v !== '')) : '';
  const r = await fetch(API + path + q, { method, headers: { 'xi-api-key': k, ...(json ? { 'Content-Type': 'application/json' } : {}) }, body: json ? JSON.stringify(json) : form });
  if (!r.ok) {
    let msg = '';
    try { const j = await r.json(); msg = j.detail?.message || (typeof j.detail === 'string' ? j.detail : '') || j.message || ''; } catch { /* sin cuerpo */ }
    if (r.status === 401) msg = 'La clave de ElevenLabs no vale o le faltan permisos.';
    else if (r.status === 402 || /quota|credit/i.test(msg)) msg = 'No quedan créditos en ElevenLabs este mes.';
    const e = new Error(msg || `ElevenLabs respondió ${r.status}`); e.status = r.status; throw e;
  }
  return binario ? r.blob() : r.json();
}

const version = (id) => { const m = /(?:^|_)v(\d+(?:\.\d+)?)/.exec(id); return m ? Number(m[1]) : 0; };
/** El modelo de voz más nuevo de la cuenta. «rapido»: la variante Turbo (la mitad de créditos), para probar voces. */
export async function modelo(rapido = false) {
  const g = store.get('elevenModels', null);
  let lista = g && Date.now() - g.t < 86400000 ? g.lista : null;
  if (!lista) {
    try {
      lista = (await api('/v1/models')).map((m) => ({ id: m.model_id, tts: m.can_do_text_to_speech !== false }));
      store.set('elevenModels', { t: Date.now(), lista });
    } catch { lista = []; }
  }
  const cand = lista.filter((m) => m.tts && /^eleven_/.test(m.id) && !/sts|ttv|music|sfx|scribe|english|monolingual/i.test(m.id)
    && (rapido ? /turbo|flash/.test(m.id) : !/turbo|flash/.test(m.id)));
  cand.sort((a, b) => version(b.id) - version(a.id) || (/turbo/.test(a.id) ? -1 : 1));
  return cand[0]?.id || (rapido ? 'eleven_v4_turbo' : 'eleven_v4');
}

/** Plan y caracteres que quedan este mes. */
export async function suscripcion() {
  const j = await api('/v1/user/subscription');
  return { plan: j.tier, usados: j.character_count, limite: j.character_limit, reinicio: j.next_character_count_reset_unix, clonar: j.can_use_instant_voice_cloning !== false };
}

const aVoz = (v) => ({ id: v.voice_id, nombre: v.name, preview: v.preview_url, cat: v.category, labels: v.labels || {}, desc: v.description || '' });
/** Las voces que ya tienes en tu cuenta (las de serie, las clonadas, las diseñadas y las añadidas de la biblioteca). */
export async function misVoces(buscar = '') {
  const j = await api('/v2/voices', { query: { page_size: 100, search: buscar || undefined } });
  return (j.voices || []).map(aVoz);
}
/** Voces de la biblioteca pública de ElevenLabs en un idioma. */
export async function biblioteca(buscar = '', idioma = idiomaDef(), genero = '') {
  const j = await api('/v1/shared-voices', { query: { page_size: 30, language: idioma, search: buscar || undefined, gender: genero || undefined } });
  return (j.voices || []).map((v) => ({ id: v.voice_id, owner: v.public_owner_id, nombre: v.name, preview: v.preview_url,
    labels: { acento: v.accent, genero: v.gender, edad: v.age, uso: v.use_case, tono: v.descriptive }, desc: v.description || '' }));
}
/** Añade a tu cuenta una voz de la biblioteca (hace falta para usarla). */
export async function anadirBiblioteca(v) {
  const j = await api(`/v1/voices/add/${encodeURIComponent(v.owner)}/${encodeURIComponent(v.id)}`, { method: 'POST', json: { new_name: v.nombre } });
  return { id: j.voice_id || v.id, nombre: v.nombre };
}
/** Clona una voz a partir de una o varias grabaciones (mejor 1–2 minutos, una sola persona, sin ruido ni música). */
export async function clonar(nombre, archivos, idioma = idiomaDef(), descripcion = '') {
  const f = new FormData();
  f.append('name', nombre);
  for (const a of archivos) f.append('files', a, a.name || 'muestra.mp3');
  f.append('remove_background_noise', 'true');
  if (descripcion) f.append('description', descripcion);
  f.append('labels', JSON.stringify({ language: idioma }));
  const j = await api('/v1/voices/add', { method: 'POST', form: f });
  return { id: j.voice_id, nombre, verificar: !!j.requires_verification };
}
/** Diseña una voz nueva a partir de una descripción: devuelve tres muestras para escoger. */
export async function disenar(descripcion, idioma = idiomaDef(), texto = '') {
  const desc = `${descripcion.trim()}${/acento|accent|idioma|language/i.test(descripcion) ? '' : `. Language: ${nombreIdioma(idioma)}`}`;
  const cuerpo = { voice_description: desc.slice(0, 1000), model_id: 'eleven_ttv_v3', ...(texto.length >= 100 ? { text: texto.slice(0, 1000) } : { auto_generate_text: true }) };
  let j;
  try { j = await api('/v1/text-to-voice/design', { method: 'POST', json: cuerpo }); }
  catch (e) {
    if (e.status !== 400 && e.status !== 422) throw e;
    j = await api('/v1/text-to-voice/design', { method: 'POST', json: { ...cuerpo, model_id: 'eleven_multilingual_ttv_v2' } });
  }
  return { desc, muestras: (j.previews || []).map((p) => ({ gid: p.generated_voice_id, audio: `data:${p.media_type || 'audio/mpeg'};base64,${p.audio_base_64}` })) };
}
export async function guardarDiseno(nombre, descripcion, gid) {
  const j = await api('/v1/text-to-voice', { method: 'POST', json: { voice_name: nombre, voice_description: descripcion.slice(0, 1000), generated_voice_id: gid } });
  return { id: j.voice_id, nombre };
}
/** Una frase con la voz del personaje (mp3). Las etiquetas entre corchetes ([whispering]…) dirigen la interpretación. */
export async function hablar(vozId, texto, { idioma = idiomaDef(), rapido = false, estabilidad = 0.5 } = {}) {
  const model_id = await modelo(rapido);
  return api(`/v1/text-to-speech/${encodeURIComponent(vozId)}`, { method: 'POST', binario: true, query: { output_format: 'mp3_44100_128' },
    json: { text: texto, model_id, language_code: idioma, voice_settings: { stability: estabilidad, similarity_boost: 0.8 } } });
}
