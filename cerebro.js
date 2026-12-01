// Cerebro en la nube: Gemini (Google) o Claude (Anthropic) con la clave del artista. Escribe ideas, guiones, planos y las respuestas
// del asistente; las imágenes y los vídeos se siguen haciendo en la gráfica. Con el contenido adulto activado se usa siempre el modelo local.
import { store } from './core.js';

export const PROVS = [['gemini', 'Gemini (Google)'], ['claude', 'Claude (Anthropic)']];
export const NIVELES = [['mejor', 'El mejor'], ['normal', 'Equilibrado'], ['barato', 'Rápido y barato']];
export const conf = () => ({ prov: 'gemini', clave: '', nivel: 'normal', usar: true, ...store.get('cerebro', {}) });
export const guarda = (o) => { store.set('cerebro', { ...conf(), ...o }); store.set('cerebroModelo', null); };
export const listo = () => !!conf().clave;
export const enUso = () => listo() && conf().usar !== false && !store.get('adultos', false);
export const nombreProv = () => (PROVS.find((p) => p[0] === conf().prov) || PROVS[0])[1];

const G = 'https://generativelanguage.googleapis.com/v1beta';
const A = 'https://api.anthropic.com/v1';
const SIS = 'You are the creative brain of Calima, the private film studio of an artist from the Canary Islands (music videos, shorts, series, ads, comics). '
  + 'You think like an award-winning film director, screenwriter, editor and prompt engineer at once: strong hooks, clear stakes, concrete visual actions, '
  + 'real camera language, consistent characters, wardrobe and places. When you talk to the artist, use Spanish from Spain with a light Canarian touch. '
  + 'Follow the requested output format exactly.';
const cabA = (k) => ({ 'x-api-key': k, 'anthropic-version': '2023-06-01', 'anthropic-dangerous-direct-browser-access': 'true', 'content-type': 'application/json' });

async function pideApi(url, opts) {
  const r = await fetch(url, opts);
  if (!r.ok) {
    let msg = '';
    try { const j = await r.json(); msg = j.error?.message || j.message || ''; } catch { /* sin cuerpo */ }
    if (r.status === 401 || r.status === 403 || /api.?key/i.test(msg)) msg = 'La clave del cerebro en la nube no vale o le faltan permisos.';
    else if (r.status === 429) msg = 'El cerebro en la nube está saturado o se acabó tu cupo: prueba en un rato.';
    else if (/credit|billing|balance|quota/i.test(msg)) msg = 'No queda saldo o cupo en tu cuenta del cerebro en la nube.';
    const e = new Error(msg || `El cerebro en la nube respondió ${r.status}`); e.status = r.status; throw e;
  }
  return r.json();
}

const version = (id) => { const m = /-(\d+(?:\.\d+)?)(?:-(\d+))?-/.exec(id.replace(/^models\//, '') + '-'); return m ? Number(m[1]) + (m[2] && m[2].length < 3 ? Number(m[2]) / 10 : 0) : 0; };
/** El modelo más nuevo de tu cuenta para el nivel elegido; se mira una vez al día. */
export async function modelo() {
  const c = conf(); const k = c.prov + c.nivel;
  const g = store.get('cerebroModelo', null);
  if (g && g.k === k && Date.now() - g.t < 86400000) return g.id;
  let id = '';
  if (c.prov === 'gemini') {
    const j = await pideApi(`${G}/models?pageSize=200`, { headers: { 'x-goog-api-key': c.clave } });
    const tipo = c.nivel === 'barato' ? 'flash' : 'pro';
    const ok = (j.models || []).map((m) => m.name.replace(/^models\//, '')).filter((n) => new RegExp(`^gemini-\\d+(\\.\\d+)?-${tipo}(-preview[-\\w]*)?$`).test(n));
    ok.sort((a, b) => version(b) - version(a) || (/preview/.test(a) ? 1 : 0) - (/preview/.test(b) ? 1 : 0));
    id = ok[0] || (tipo === 'pro' ? 'gemini-2.5-pro' : 'gemini-2.5-flash');
  } else {
    const j = await pideApi(`${A}/models?limit=100`, { headers: cabA(c.clave) });
    const tipo = { mejor: 'opus', normal: 'sonnet', barato: 'haiku' }[c.nivel] || 'sonnet';
    const ok = (j.data || []).filter((m) => m.id.includes(tipo)).sort((a, b) => String(b.created_at).localeCompare(String(a.created_at)));
    id = ok[0]?.id || (j.data || [])[0]?.id || '';
    if (!id) throw new Error('Tu cuenta de Anthropic no tiene modelos disponibles.');
  }
  store.set('cerebroModelo', { k, t: Date.now(), id });
  return id;
}

const aBase64 = (blob) => new Promise((res, rej) => { const fr = new FileReader(); fr.onload = () => res({ mime: blob.type || 'image/jpeg', data: String(fr.result).split(',')[1] }); fr.onerror = rej; fr.readAsDataURL(blob); });

/** Pregunta al cerebro en la nube. Devuelve el texto de la respuesta. */
export async function pide(prompt, { max = 1500, imagen = null, json = false } = {}) {
  const c = conf(); const m = await modelo();
  const img = imagen instanceof Blob ? await aBase64(imagen) : null;
  if (c.prov === 'gemini') {
    const partes = [{ text: prompt }, ...(img ? [{ inline_data: { mime_type: img.mime, data: img.data } }] : [])];
    const j = await pideApi(`${G}/models/${m}:generateContent`, { method: 'POST', headers: { 'content-type': 'application/json', 'x-goog-api-key': c.clave },
      body: JSON.stringify({ system_instruction: { parts: [{ text: SIS }] }, contents: [{ role: 'user', parts: partes }],
        generationConfig: { maxOutputTokens: max + 8192, ...(json ? { responseMimeType: 'application/json' } : {}) } }) });
    const txt = (j.candidates?.[0]?.content?.parts || []).filter((p) => !p.thought).map((p) => p.text || '').join('').trim();
    if (!txt) throw new Error('El cerebro en la nube no devolvió nada (puede que lo haya bloqueado su filtro).');
    return txt;
  }
  const j = await pideApi(`${A}/messages`, { method: 'POST', headers: cabA(c.clave),
    body: JSON.stringify({ model: m, max_tokens: max + 2048, system: SIS,
      messages: [{ role: 'user', content: [...(img ? [{ type: 'image', source: { type: 'base64', media_type: img.mime, data: img.data } }] : []), { type: 'text', text: prompt }] }] }) });
  const txt = (j.content || []).filter((b) => b.type === 'text').map((b) => b.text).join('').trim();
  if (!txt) throw new Error('El cerebro en la nube no devolvió nada.');
  return txt;
}

/** Lo que viaja a la gráfica para que el director escriba con este cerebro (null: se usa el modelo local). */
export async function paraServidor() {
  if (!enUso()) return null;
  try { const c = conf(); return { prov: c.prov, modelo: await modelo(), clave: c.clave }; } catch { return null; }
}
