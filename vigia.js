// Calima: el vigía. Mira todos los trabajos que hay en la gráfica y, cuando alguno se queda parado (en cola o sin avanzar),
// pregunta a RunPod cómo están los trabajadores y explica el porqué en cristiano, con lo que se puede hacer.
import { h, toast } from './core.js';
import { vistos, health, rp, explain } from './runpod.js';

const NOMBRES = { prompt: 'Imagen o texto', director: 'Rodaje', montar: 'Montaje', caps: 'Lista de modelos', muestras: 'Miniaturas', mejora: 'Mejora de vídeo', podcast: 'Podcast', voz: 'Voz', letra: 'Letra', unir: 'Unir vídeos', bajar: 'Descarga de modelo', get: 'Bajada de vídeo', put: 'Subida', estado: 'Consulta', ls: 'Consulta' };
// Minutos sin ninguna novedad a partir de los cuales un trabajo en marcha se da por parado.
const TOPE = { prompt: 8, director: 14, montar: 12, mejora: 20, podcast: 14, bajar: 30, muestras: 15 };
const mmss = (ms) => { const s = Math.max(0, Math.round(ms / 1000)); return `${Math.floor(s / 60)}:${String(s % 60).padStart(2, '0')}`; };

let salud = null; let saludAt = 0; let saludErr = '';
async function pideSalud() {
  if (Date.now() - saludAt < 15000) return;
  saludAt = Date.now();
  try { salud = await health(); saludErr = ''; } catch (e) { saludErr = e.message || explain(e); }
}

/** Por qué está parado un trabajo: devuelve { nivel, corto, largo, hacer }. */
function porQue(j) {
  const w = salud?.workers || {}; const q = salud?.jobs || {};
  const n = (k) => Number(w[k] || 0);
  const vivos = n('idle') + n('ready') + n('running') + n('initializing');
  const espera = Date.now() - j.desde;
  if (j.red >= 3) return { nivel: 2, corto: 'sin conexión', largo: 'El móvil no consigue hablar con RunPod desde hace un rato. El trabajo sigue en la gráfica: en cuanto vuelva la conexión se retoma solo.', hacer: 'Mira la wifi o los datos. No hace falta relanzar nada.' };
  if (j.estado === 'IN_QUEUE') {
    if (!salud) return { nivel: 1, corto: 'en cola', largo: saludErr ? `No pude preguntar a RunPod cómo están las gráficas (${saludErr}).` : 'Esperando una gráfica libre.', hacer: '' };
    if (n('initializing') > 0) return { nivel: 1, corto: 'arrancando en frío', largo: `Hay ${n('initializing')} gráfica arrancando: tiene que encender ComfyUI y cargar los modelos. Es normal que tarde de 2 a 4 minutos la primera vez o después de actualizar el servidor.`, hacer: espera > 6 * 60000 ? 'Ya pasa de 6 minutos: no es normal. Cancela y lánzalo otra vez.' : 'Solo esperar.' };
    if (n('throttled') > 0 && vivos === 0) return { nivel: 2, corto: 'RunPod sin gráficas libres', largo: `RunPod tiene ${n('throttled')} trabajador(es) frenados: ahora mismo no le quedan RTX 4090 libres en el centro de datos. No es un fallo de Calima ni de tu proyecto.`, hacer: 'Suele durar unos minutos. Si se alarga, en RunPod se pueden añadir más tipos de gráfica al endpoint.' };
    if (n('unhealthy') > 0 && vivos === 0) return { nivel: 2, corto: 'trabajadores averiados', largo: `RunPod marca ${n('unhealthy')} trabajador(es) como averiados y no hay ninguno sano.`, hacer: 'En la consola de RunPod, termina esos trabajadores para que arranquen otros nuevos.' };
    if (n('running') > 0 && n('idle') === 0) return { nivel: 1, corto: 'gráficas ocupadas', largo: `Las ${n('running')} gráfica(s) despiertas están ocupadas con otros trabajos tuyos (${q.inProgress || 0} en marcha, ${q.inQueue || 0} en cola). Este entra en cuanto acabe uno.`, hacer: 'Esperar, o cancelar algo de lo que hay en marcha.' };
    if (n('idle') > 0 && espera > 90000) return { nivel: 2, corto: 'la gráfica no lo coge', largo: 'Hay una gráfica libre pero no está cogiendo el trabajo. Suele pasar justo después de publicar una versión nueva del servidor: los trabajadores se reinician para cargarla.', hacer: espera > 5 * 60000 ? 'Lleva demasiado: cancela y lánzalo otra vez.' : 'Dale un par de minutos.' };
    if (vivos === 0) return { nivel: espera > 3 * 60000 ? 2 : 1, corto: 'ninguna gráfica despierta', largo: 'No hay ningún trabajador encendido todavía. RunPod los despierta al llegar un trabajo.', hacer: espera > 3 * 60000 ? 'Si no arranca ninguno en 3 minutos suele ser el saldo de RunPod agotado o el máximo de trabajadores a cero: míralo en la consola de RunPod.' : 'Solo esperar.' };
    return { nivel: 1, corto: 'en cola', largo: 'Esperando turno en la gráfica.', hacer: '' };
  }
  const tope = (TOPE[j.op] || 6) * 60000;
  const fase = j.msg ? `«${j.msg}»` : 'el mismo punto';
  return { nivel: 2, corto: 'sin avanzar', largo: `Lleva ${mmss(espera)} en ${fase} sin dar señales, y lo normal es que no pase de ${Math.round(tope / 60000)} minutos. Lo más probable: un modelo grande cargando por primera vez en esa gráfica, o ComfyUI colgado por falta de memoria (el servidor lo reinicia y reintenta solo una vez).`, hacer: espera > tope * 1.6 ? 'Ya es demasiado. Cancela: lo hecho hasta aquí queda guardado y al continuar sigue por donde iba.' : 'Dale unos minutos más antes de cancelar.' };
}

function parados() {
  const ahora = Date.now(); const out = [];
  for (const j of vistos.values()) {
    if (ahora - j.visto > 90000 && j.red < 3) continue;        // nadie lo está siguiendo ya
    const espera = ahora - j.desde;
    if (j.red >= 3 || (j.estado === 'IN_QUEUE' && espera > 45000) || (j.estado === 'IN_PROGRESS' && espera > (TOPE[j.op] || 6) * 60000)) out.push(j);
  }
  return out.sort((a, b) => a.desde - b.desde);
}

/** Lo que el asistente necesita saber para contestar «¿por qué está parado?». En inglés, que es lo que lee el modelo. */
export function vigiaTexto() {
  const todos = [...vistos.values()].filter((j) => Date.now() - j.visto < 90000);
  if (!todos.length) return 'GPU jobs right now: none running.';
  const w = salud?.workers; const q = salud?.jobs;
  return 'GPU jobs right now:\n' + todos.map((j) => { const p = parados().includes(j) ? porQue(j) : null; return `- ${NOMBRES[j.op] || j.op}: ${j.estado === 'IN_QUEUE' ? 'waiting in queue' : 'running'} for ${mmss(Date.now() - j.t0)}${j.msg ? `, step "${j.msg}"` : ''}${p ? `. STUCK. Diagnosis (Spanish): ${p.largo} What to do: ${p.hacer}` : ', progressing normally'}`; }).join('\n')
    + (w ? `\nRunPod workers: ${JSON.stringify(w)}; queue: ${JSON.stringify(q || {})}.` : '');
}

/** Respuesta directa a «¿qué le pasa?, ¿por qué no avanza?»: se contesta al momento con lo que se ve en RunPod, sin gastar un trabajo de la gráfica. */
export async function vigiaResumen() {
  const todos = [...vistos.values()].filter((j) => Date.now() - j.visto < 90000 || j.red >= 3);
  if (!todos.length) return ['Ahora mismo no hay ningún trabajo en la gráfica, así que no hay nada parado. Si esperabas algo, o ya terminó o no llegó a lanzarse: mira la pantalla donde lo lanzaste.'];
  saludAt = 0; await pideSalud();
  const mal = parados();
  return todos.map((j) => {
    const nombre = NOMBRES[j.op] || 'Trabajo';
    if (mal.includes(j)) { const p = porQue(j); return `${nombre}: ${p.corto}. ${p.largo}${p.hacer ? ' Qué hacer: ' + p.hacer : ''}`; }
    return j.estado === 'IN_QUEUE' ? `${nombre}: lleva ${mmss(Date.now() - j.t0)} esperando gráfica. De momento es normal.` : `${nombre}: va bien. Lleva ${mmss(Date.now() - j.t0)}${j.msg ? ` y está en «${j.msg}»` : ''}; la última novedad fue hace ${mmss(Date.now() - j.desde)}.`;
  });
}

export function initVigia({ sheet }) {
  const pill = h('button.vigia', { type: 'button', hidden: true, 'aria-live': 'polite' });
  document.body.append(pill);
  let actual = null;
  const pinta = async () => {
    const lista = parados();
    if (!lista.length) { pill.hidden = true; actual = null; return; }
    await pideSalud();
    actual = lista[0];
    const p = porQue(actual);
    pill.hidden = false;
    pill.className = 'vigia' + (p.nivel > 1 ? ' mal' : '');
    pill.textContent = `${p.nivel > 1 ? '⚠️' : '⏳'} ${NOMBRES[actual.op] || 'Trabajo'} · ${p.corto} · ${mmss(Date.now() - actual.desde)}`;
  };
  setInterval(pinta, 5000);
  pill.onclick = () => {
    const j = actual; if (!j) return;
    sheet('Qué está pasando', (sh) => {
      const p = porQue(j); const w = salud?.workers || {}; const q = salud?.jobs || {};
      sh.body.append(
        h('p', { style: { lineHeight: 1.5, margin: '6px 0 10px' } }, h('b', `${NOMBRES[j.op] || 'Trabajo'}: ${p.corto}. `), p.largo),
        p.hacer ? h('p.note', { style: { margin: '0 0 12px' } }, 'Qué hacer: ' + p.hacer) : null,
        salud ? h('p.note', `Gráficas: ${w.running || 0} trabajando, ${w.idle || 0} libres, ${w.initializing || 0} arrancando, ${w.throttled || 0} frenadas, ${w.unhealthy || 0} averiadas. Trabajos: ${q.inProgress || 0} en marcha, ${q.inQueue || 0} en cola.`) : null,
        h('p.note', `Lleva ${mmss(Date.now() - j.t0)} en total y ${mmss(Date.now() - j.desde)} sin novedades.`),
        h('button.btn.ghost', { onclick: async (e) => {
          if (!confirm('¿Cancelar este trabajo en la gráfica? Lo que ya esté guardado no se pierde.')) return;
          e.currentTarget.disabled = true;
          try { await rp('/cancel/' + j.id, {}, 20000); vistos.delete(j.id); toast('Cancelado.'); sh.close(); pinta(); } catch (err) { toast(err.message || explain(err), 6000); }
        } }, 'Cancelar este trabajo'));
    });
  };
}
