// Calima: el asistente. Un botón que está en todas las pantallas: le pides cambios con tus palabras, revisa lo que tienes
// y propone arreglos, recuerda tus gustos de un proyecto a otro y guarda un apartado de inspiración por géneros.
// Piensa con el modelo de texto de tu gráfica; no sale nada a ningún otro sitio.
import { h, toast, store } from './core.js';
import { caps, runJobRapido, explain } from './runpod.js';
import { llmGraph, parseJson } from './comic.js';
import * as cerebro from './cerebro.js';
import { vigiaTexto, vigiaResumen } from './vigia.js';

// Referencias por género: qué se le puede coger a cada una (ritmo, estructura, imagen), nunca la trama.
export const INSPIRA = {
  'Acción': [['Mad Max: Fury Road', 'una sola persecución con geografía clara; casi sin diálogo'], ['John Wick', 'peleas en planos largos y un mundo con reglas propias'], ['The Raid', 'un solo edificio, tensión que sube piso a piso']],
  'Ciencia ficción': [['Blade Runner 2049', 'planos lentos, color por escenas, soledad'], ['Black Mirror', 'una idea tecnológica llevada a su consecuencia humana'], ['Arrival', 'misterio que se resuelve cambiando el punto de vista']],
  'Drama': [['Manchester by the Sea', 'lo importante se calla; silencios y miradas'], ['Succession', 'diálogo afilado, cámara inquieta que busca reacciones'], ['Roma', 'vida cotidiana en planos amplios y pacientes']],
  'Thriller': [['Se7en', 'lluvia, sombra y una revelación preparada desde el principio'], ['Breaking Bad', 'cada capítulo cierra con una decisión sin vuelta atrás'], ['Parásitos', 'el giro cambia el género a mitad de historia']],
  'Comedia': [['The Office', 'falso documental: miradas a cámara y silencios incómodos'], ['Aterriza como puedas', 'un gag por segundo, todo dicho muy en serio'], ['Paquita Salas', 'ternura y vergüenza ajena con personajes muy concretos']],
  'Telenovela': [['Pasión de gavilanes', 'amores prohibidos, secretos de familia y finales en alto'], ['La casa de las flores', 'melodrama con humor negro y colores saturados'], ['Café con aroma de mujer', 'dos mundos enfrentados y una pareja en medio']],
  'Terror': [['Hereditary', 'el miedo llega antes que el susto; planos fijos'], ['REC', 'cámara en mano y un solo lugar cerrado'], ['It Follows', 'una regla simple que no deja descansar']],
  'Romance': [['Antes del amanecer', 'dos personas hablando y un reloj que corre'], ['Normal People', 'gestos pequeños, primeros planos muy cerca'], ['Deseando amar', 'color, música y lo que no se dice']],
  'Fantasía': [['El laberinto del fauno', 'cuento oscuro pegado a un mundo real duro'], ['El viaje de Chihiro', 'un mundo con normas propias y criaturas con carácter'], ['Juego de tronos', 'intriga política donde la magia tiene precio']],
  'Policíaco': [['True Detective', 'dos tiempos, atmósfera pesada, narrador poco fiable'], ['Zodiac', 'obsesión, datos y una investigación que no cierra'], ['La isla mínima', 'paisaje que pesa y un país de fondo']],
  'Western': [['El bueno, el feo y el malo', 'primerísimos planos, espera y música'], ['Sin perdón', 'un héroe cansado y violencia con consecuencias'], ['Los odiosos ocho', 'un solo escenario y desconfianza']],
  'Falso documental': [['Lo que hacemos en las sombras', 'lo absurdo contado con cara seria'], ['This Is Spinal Tap', 'entrevistas que desmienten lo que se ve'], ['Distrito 9', 'reportaje que se convierte en historia personal']],
  'Videoclip': [['Michel Gondry', 'trucos hechos en cámara y bucles'], ['Spike Jonze', 'una sola idea simple y humana'], ['Hype Williams', 'gran angular, color saturado y brillo']],
  'Cortometraje': [['Pixar (cortos)', 'sin diálogo: una emoción, un giro y un cierre'], ['Whiplash (corto)', 'una sola escena con la tensión al máximo'], ['Love, Death & Robots', 'un mundo completo en diez minutos']],
};

const PERSONA = `You are the in-house creative lead of a small film studio app: a veteran film editor and showrunner who is also a screenwriter fluent in every genre (action, sci-fi, drama, thriller, comedy, telenovela, horror, romance, fantasy, crime, western, mockumentary, music video, short film, comics). You think in beats, turns and images; you care about rhythm, clear geography, eyelines, cutting on action, a hook in the first seconds and a last image that lands. You are bold and specific: you never give generic advice, you propose concrete, surprising but coherent ideas, and you adapt your writing style to the genre and tone at hand. You always answer in Spanish from Spain, direct and brief.`;

export const gustos = () => store.get('gustos', []);
/** Tus gustos, en una línea para los guionistas de cada apartado. */
export const gustosTexto = () => { const g = gustos(); return g.length ? `Standing preferences of the author (respect them unless the idea says otherwise): ${g.join('; ')}.` : ''; };
function guardaGustos(nuevos) {
  const g = gustos(); let n = 0;
  for (const x of nuevos || []) { const t = String(x || '').trim().slice(0, 140); if (t.length > 3 && !g.some((y) => y.toLowerCase() === t.toLowerCase())) { g.push(t); n++; } }
  if (n) store.set('gustos', g.slice(-24));
  return n;
}

export function initAsistente({ sheet, pantalla }) {
  const llm = () => (caps.clipsSingle || []).find((n) => /qwen3\.?5.*9b/i.test(n)) || (caps.clipsSingle || []).find((n) => /qwen3\.?5.*(4b|9b)/i.test(n)) || (caps.clipsSingle || []).find((n) => /qwen3\.?5|gemma4/i.test(n));
  async function pregunta(prompt, max = 1400) {
    if (cerebro.enUso()) {
      try { return await cerebro.pide(prompt, { max }); } catch (e) { if (e.status === 401 || e.status === 403) toast(e.message, 6000); }
    }
    const m = llm();
    if (!m) throw new Error('Falta el modelo de texto en el volumen, o la lista de modelos está sin actualizar (Ajustes).');
    const out = await runJobRapido({ op: 'prompt', workflow: llmGraph({ llm: m, prompt, maxLength: max, seed: Math.floor(Math.random() * 2 ** 31) }) }, 10 * 60000);
    return (out.text || []).join('\n');
  }
  async function preguntaJson(prompt, max) {      // un JSON roto o con texto alrededor no se da por bueno: se repite una vez pidiéndolo bien
    try { return parseJson(await pregunta(prompt, max)); } catch {
      return parseJson(await pregunta(`${prompt}\n\nYour previous answer was not valid JSON. Answer again with ONLY the JSON object, nothing before or after it.`, max));
    }
  }
  const describe = (p) => `Screen: ${p.nombre}.\nWhat is there now:\n${p.resumen || '(empty)'}\nFields you can change (key: current value — allowed values):\n${Object.entries(p.campos).map(([k, c]) => `- ${k}: ${JSON.stringify(c.valor)} — ${c.opciones ? 'one of: ' + c.opciones.join(', ') : c.tipo || 'free text in Spanish'}`).join('\n')}`;
  const base = (p) => `${PERSONA}\n${gustosTexto()}\n\n${describe(p)}\n\n${vigiaTexto()}\nIf the author asks why something is slow, waiting or stuck, answer from the job list above in plain Spanish (what is happening, why, what to do) and change no fields.\n`;

  function abre() {
    const p = pantalla();
    sheet('Asistente', (sh) => {
      let ocupado = false;
      const caja = h('textarea.inp', { placeholder: p ? `Pídeselo con tus palabras: «hazlo más oscuro y con un giro al final», «cámbialo a vertical», «dame tres ideas mejores para esto»…` : 'Aquí puedes preguntarle qué le pasa a la gráfica: «¿por qué va lento?», «¿qué está parado?». Para cambiar un proyecto, ve a Vídeo o a Cómic.', style: { minHeight: '84px' } });
      const salida = h('div');
      const estado = h('p.note');
      const pon = (t) => { estado.textContent = t; };
      const llano = (t) => String(t ?? '').normalize('NFD').replace(/[\u0300-\u036f]/g, '').toLowerCase().trim();
      // El modelo a veces escribe un valor parecido al permitido («Noir» por «Cine negro»): se busca el más cercano y, si no hay, ese cambio se descarta.
      const encaja = (c, v) => { if (!c.opciones) return v; const ops = c.opciones.map(String); const x = llano(v); if (!x) return undefined;
        return ops.find((o) => o === String(v)) ?? ops.find((o) => llano(o) === x) ?? ops.find((o) => llano(o).length > 2 && (llano(o).includes(x) || x.includes(llano(o)))); };
      const aplica = (cambios) => { const q = pantalla(); if (!q || !cambios || typeof cambios !== 'object') return 0; const ok = {}; for (const [k, v] of Object.entries(cambios)) { if (!q.campos[k]) continue; const w = encaja(q.campos[k], v); if (w !== undefined && JSON.stringify(w) !== JSON.stringify(q.campos[k].valor)) ok[k] = w; } if (Object.keys(ok).length) q.aplica(ok); return Object.keys(ok).length; };
      const trabaja = async (texto, fn) => {
        if (ocupado) return; ocupado = true; pon(texto + ' (medio minuto; más si la gráfica arranca en frío)');
        try { await fn(); pon(''); } catch (e) { pon(e instanceof SyntaxError || /JSON/.test(e.message || '') ? 'El asistente contestó mal formado. Dale otra vez.' : (e.message || explain(e))); }
        ocupado = false;
      };
      const pinta = (res) => {
        const prop = Array.isArray(res.propuestas) ? res.propuestas.filter((x) => x && x.titulo).slice(0, 6) : [];
        salida.replaceChildren(
          res.respuesta ? h('p', { style: { lineHeight: 1.5, margin: '10px 0' } }, String(res.respuesta)) : null,
          ...prop.map((x) => h('div.hparte', null, h('b', { style: { display: 'block', marginBottom: '4px' } }, String(x.titulo)), h('p.note', { style: { margin: '0 0 8px' } }, String(x.por_que || '')),
            x.cambios && Object.keys(x.cambios).length ? h('button.btn.ghost', { style: { margin: 0 }, onclick: (e) => { const n = aplica(x.cambios); e.currentTarget.disabled = true; e.currentTarget.textContent = n ? 'Aplicado' : 'No se pudo aplicar'; } }, 'Aplicar') : null)));
      };
      const formato = 'Answer ONLY with JSON: {"respuesta":"what you did or think, two or three sentences","cambios":{"field key":"new value"},"gustos":["a standing preference the author stated, if any"],"propuestas":[{"titulo":"short","por_que":"one sentence","cambios":{"field key":"new value"}}]}\nUse only field keys from the list. When a field lists allowed values, copy one of them EXACTLY as written, never a synonym. In \"respuesta\" mention only changes you really put in \"cambios\". Leave "cambios" empty when you only give advice. "gustos" only when the author states a lasting taste (\\"siempre\\", \\"nunca\\", \\"me gusta\\", \\"odio\\").';
      const pedir = () => { const t = caja.value.trim(); const q = pantalla(); if (!t) return toast('Escribe qué quieres.');
        // «¿por qué va lento?, ¿qué le pasa?»: se contesta al momento con lo que dice RunPod, en cualquier pantalla y sin tocar nada del proyecto
        if (/parad|atasc|colga|lent[oa]|tarda|en cola|no (se )?(mueve|avanza|arranca|termina|acaba|hace nada|responde)|qu[eé] le pasa|se qued[oó]|cu[aá]nto (le )?(falta|queda)/i.test(t)) {
          return trabaja('Mirando la gráfica…', async () => { const lineas = await vigiaResumen(); salida.replaceChildren(...lineas.map((x) => h('p', { style: { lineHeight: 1.5, margin: '10px 0' } }, x))); });
        }
        if (!q) return toast('Aquí no hay nada que cambiar. Ve a Vídeo o a Cómic.');
        const duda = /\?\s*$/.test(t) || /^[¿\s]*(por qu[eé]|qu[eé]|c[oó]mo|cu[aá]l|cu[aá]ndo|d[oó]nde|crees|deber[ií]a)\b/i.test(t);      // una pregunta no cambia nada sola: lo que proponga se ofrece con su botón
        trabaja('Pensando…', async () => {
          const res = (await preguntaJson(`${base(q)}\nThe author asks: """${t}"""\nDo what he asks by changing the fields (in "cambios"), and add up to two extra "propuestas" only if they clearly improve the piece.\n${formato}`));
          if (duda && res.cambios && Object.keys(res.cambios).length) { res.propuestas = [{ titulo: 'Lo que cambiaría', por_que: 'Era una pregunta: no he tocado nada. Si te cuadra, aplícalo.', cambios: res.cambios }, ...(Array.isArray(res.propuestas) ? res.propuestas : [])]; res.cambios = {}; }
          const n = aplica(res.cambios); const g = guardaGustos(res.gustos);
          pinta(res); if (n || g) toast(`${n ? `${n} ${n === 1 ? 'cambio aplicado' : 'cambios aplicados'}` : ''}${n && g ? ' · ' : ''}${g ? 'gusto apuntado' : ''}`, 4000);
        }); };
      const revisar = () => { const q = pantalla(); if (!q) return toast('Aquí no hay nada que revisar.');
        trabaja('Revisando lo que tienes…', async () => {
          pinta((await preguntaJson(`${base(q)}\nReview this piece as the editor and script doctor you are. Name its real weak points (flat hook, no turn, vague characters, look that fights the genre, wrong length or format, clichés) and give 3 to 5 concrete "propuestas", each one with the exact field changes that fix it. Be creative: at least one proposal must be a bolder idea the author did not think of. Do not change anything yourself: leave top-level "cambios" empty.\n${formato}`, 1800)));
        }); };
      // Crear hablando: el asistente hace de director en la primera reunión. Pregunta de una en una, ofrece respuestas para tocar y va rellenando el proyecto con lo que le dices.
      const charla = () => {
        if (!pantalla()) return toast('Abre Vídeo (videoclip, serie, película o short) o Cómic para crear hablando.');
        const hist = [];
        const zona = h('div.chat'); const ops = h('div.chatops');
        const entrada = h('input.inp', { type: 'text', placeholder: 'Escribe tu respuesta…', maxLength: 400, style: { flex: 1, margin: 0 } });
        const pintaChat = (opciones, listo) => {
          zona.replaceChildren(...hist.map((m) => h('p', { class: m.quien === 'yo' ? 'yo' : 'ia' }, m.t)));
          ops.replaceChildren(...(listo ? [h('button.btn', { style: { margin: 0, background: 'var(--calima)' }, onclick: () => sh.close() }, 'Ver el proyecto preparado')] : (opciones || []).slice(0, 4).map((o) => h('button.chip.on', { onclick: () => turno(String(o)) }, String(o)))));
          zona.lastElementChild?.scrollIntoView({ block: 'nearest', behavior: 'smooth' });
        };
        const turno = (texto) => {
          if (ocupado) return;
          if (texto) { hist.push({ quien: 'yo', t: texto }); pintaChat(); }
          trabaja('Pensando…', async () => {
            const q = pantalla(); if (!q) throw new Error('Se cerró el proyecto.');
            const res = (await preguntaJson(`${base(q)}\nYou are now in a first meeting with the author, building this piece with him step by step like a director would. Conversation so far:\n${hist.map((m) => (m.quien === 'yo' ? 'Author: ' : 'You: ') + m.t).join('\n') || '(nothing yet: greet in five words and ask the first question)'}\n\nRules: ask ONE short question at a time, in informal Spanish of Spain. Give 2 to 4 short tappable answers in "opciones": concrete, creative and different from each other, never yes/no. Each time the author answers, put what you learned into "cambios" using the field keys, and write it richer than he said it (a real logline in "idea", shot and rhythm ideas in "notas"). Order: what it is about, who appears, look and colors, format and length, rhythm and ending. Never ask about a field that already has a value or that he already answered. After 6 questions at most, or as soon as he says to go ahead, set "listo" to true and put in "decir" a two-sentence summary of what will be shot.\nAnswer ONLY with JSON: {"decir":"your question or the summary","opciones":["..."],"cambios":{"field key":"value"},"gustos":[],"listo":false}\nWhen a field lists allowed values, copy one of them EXACTLY as written.`, 900));
            aplica(res.cambios); guardaGustos(res.gustos);
            hist.push({ quien: 'ia', t: String(res.decir || '¿Seguimos?') });
            pintaChat(Array.isArray(res.opciones) ? res.opciones : [], res.listo === true || hist.filter((m) => m.quien === 'ia').length >= 8);
          });
        };
        const manda = () => { const t = entrada.value.trim(); if (!t) return; entrada.value = ''; turno(t); };
        entrada.addEventListener('keydown', (e) => { if (e.key === 'Enter') manda(); });
        salida.replaceChildren(h('p.note', 'Contesta tocando una opción o escribiendo lo tuyo. Lo que digas se va apuntando en el proyecto que tienes abierto.'), zona, ops,
          h('div', { style: { display: 'flex', gap: '8px', marginTop: '8px' } }, entrada, h('button.btn', { style: { margin: 0, flex: 'none', width: 'auto', padding: '0 18px' }, onclick: manda }, 'Enviar')));
        const arranque = caja.value.trim(); caja.value = '';
        turno(arranque);
      };
      const misGustos = () => {
        const g = gustos();
        const nuevo = h('input.inp', { type: 'text', placeholder: 'Añadir un gusto: «nada de finales felices», «siempre de noche»…', maxLength: 140 });
        salida.replaceChildren(h('p.note', 'Lo que el asistente y los guionistas tienen en cuenta en todos tus proyectos. Se apunta solo cuando dices cosas como «siempre» o «no me gusta», y lo puedes tocar aquí.'),
          ...g.map((x) => h('div.row', h('span', x), h('button.link.warn', { onclick: () => { store.set('gustos', gustos().filter((y) => y !== x)); misGustos(); } }, 'Quitar'))),
          nuevo, h('button.btn.ghost', { style: { margin: 0 }, onclick: () => { if (guardaGustos([nuevo.value])) misGustos(); } }, 'Guardar gusto'));
      };
      const inspiracion = () => {
        salida.replaceChildren(h('p.note', 'Toca una referencia para sumarla a la inspiración de lo que tienes abierto. Se coge el aire (ritmo, estructura, imagen), nunca la historia.'),
          ...Object.entries(INSPIRA).flatMap(([gen, refs]) => [h('h3', { style: { marginTop: '14px' } }, gen), ...refs.map(([t, que]) => h('button.row', { onclick: () => {
            const q = pantalla(); const k = q && (q.campos.inspira ? 'inspira' : q.campos.notas ? 'notas' : '');
            if (!k) return toast('Abre un vídeo, una serie o un cómic para sumarla.');
            const antes = String(q.campos[k].valor || ''); if (antes.includes(t)) return toast('Ya estaba.');
            q.aplica({ [k]: `${antes}${antes ? (k === 'inspira' ? ', ' : '\n') : ''}${k === 'inspira' ? `${t} (${que})` : `Inspiración: ${t}: ${que}.`}`.slice(0, k === 'inspira' ? 200 : 1500) }); toast(`Sumada: ${t}.`);
          } }, h('span', t, h('small', que)), h('em', '+')))]));
      };
      sh.body.append(
        p ? h('p.note', `Estás en: ${p.nombre}.`) : null, caja,
        h('div', { style: { display: 'flex', gap: '8px', flexWrap: 'wrap' } },
          h('button.btn', { style: { flex: '1 1 100%', margin: 0, background: 'var(--calima)' }, onclick: pedir }, 'Hazlo'),
          h('button.btn.ghost', { style: { flex: '1 1 100%', margin: 0 }, onclick: charla }, 'Crear hablando: que me pregunte'),
          h('button.btn.ghost', { style: { flex: 1, margin: 0 }, onclick: revisar }, 'Revisar y proponer'),
          h('button.btn.ghost', { style: { flex: 1, margin: 0 }, onclick: inspiracion }, 'Inspiración'),
          h('button.btn.ghost', { style: { flex: 1, margin: 0 }, onclick: misGustos }, `Mis gustos${gustos().length ? ` (${gustos().length})` : ''}`)),
        estado, salida);
    });
  }
  const boton = h('button.asis', { 'aria-label': 'Asistente', onclick: abre }, '✦');
  document.body.append(boton);      // fuera de las pantallas, que se repintan enteras
  return { abre };
}
