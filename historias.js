// Calima: series, películas y shorts. Cada producción tiene su ficha (género, giros, inspiración, estilo), su
// estructura (capítulos, actos o propuestas), el guion de cada parte y el paso a rodaje en el director de vídeo.
// Todo se guarda solo en este dispositivo según se escribe.
import { h, toast, store } from './core.js';
import { parseJson } from './comic.js';
import { gustosTexto } from './asistente.js';
import { runJob } from './runpod.js';

const ES_CAB = /^\s*(?:\d+[.)]?\s+)?(?:(?:ESCENA|SECUENCIA|SCENE)\s+\d+[.:\s-]*)?(?:INT|EXT|INT\.?\s*\/\s*EXT|I\/E|INTERIOR|EXTERIOR)\b[.\s]/i;
/** Un guion en texto: escenas por sus encabezados (INT./EXT., ESCENA 1…) y personajes (los nombres en mayúsculas que dan paso a un diálogo). */
export function analizaGuion(txt) {
  const lineas = String(txt || '').split('\n');
  const esCab = (l) => ES_CAB.test(l) || /^\s*(?:ESCENA|SECUENCIA|SCENE)\s+\d+/i.test(l);
  const escenas = []; let cur = null;
  for (const l of lineas) {
    if (esCab(l)) { cur = { cab: l.trim(), texto: [] }; escenas.push(cur); continue; }
    if (!cur) { cur = { cab: '', texto: [] }; escenas.push(cur); }
    cur.texto.push(l);
  }
  const cuenta = new Map();
  for (let i = 0; i < lineas.length - 1; i++) {
    const l = lineas[i].trim().replace(/\s*\((?:V\.?O\.?|O\.?S\.?|O\.?C\.?|CONT'?D?\.?|cont\.?|off|en off)\)\s*$/i, '').replace(/\s*\([^)]*\)\s*$/, '');
    if (l.length >= 2 && l.length <= 28 && /^[A-ZÁÉÍÓÚÜÑ][A-ZÁÉÍÓÚÜÑ0-9 .'-]+$/.test(l) && !esCab(l) && !/^(CORTE|CORTA|FUNDIDO|FIN|CONTIN|TRANSICI|CUT|FADE|DISSOLVE|SMASH|TÍTULO|TITULO|CRÉDITOS|CREDITOS|ESCENA|SECUENCIA|NOCHE|DÍA|DIA)\b/.test(l) && lineas[i + 1].trim()) cuenta.set(l, (cuenta.get(l) || 0) + 1);
  }
  const todos = [...cuenta.entries()]; const fuertes = todos.filter(([, n]) => n >= 2);      // los que hablan más de una vez (fuera títulos sueltos)
  const personajes = (fuertes.length >= 2 ? fuertes : todos).sort((a, b) => b[1] - a[1]).slice(0, 8).map(([name, n]) => {
    const intro = lineas.find((x) => x.includes(name) && x.trim() !== name && x.trim().length > name.length + 10) || '';
    return { name, n, intro: intro.trim().slice(0, 240) };
  });
  let lista = escenas.map((e) => ({ cab: e.cab, texto: e.texto.join('\n').trim() })).filter((e) => e.cab || e.texto);
  let titulo = '';
  if (lista.length > 3 && !lista[0].cab && lista[0].texto.length < 700) { titulo = lista[0].texto.split('\n')[0].trim().slice(0, 60); lista = lista.slice(1); }      // la portada no es una escena
  if (lista.length < 3) {      // sin encabezados (un tratamiento, un relato): se trocea por párrafos
    const pars = String(txt).split(/\n\s*\n/).map((x) => x.trim()).filter(Boolean);
    const trozo = Math.max(1, Math.ceil(pars.length / 12));
    lista = []; for (let k = 0; k < pars.length; k += trozo) lista.push({ cab: '', texto: pars.slice(k, k + trozo).join('\n\n') });
  }
  return { escenas: lista, personajes, titulo };
}
/** Reparte las escenas en n partes de largo parecido, sin partir ninguna. */
export function repartePartes(escenas, n) {
  const largo = (e) => e.cab.length + e.texto.length + 1;
  const total = escenas.reduce((a, e) => a + largo(e), 0) || 1;
  const partes = Array.from({ length: n }, () => []);
  let acc = 0;
  for (const e of escenas) { partes[Math.min(n - 1, Math.floor((acc + largo(e) / 2) / (total / n)))].push(e); acc += largo(e); }
  return partes.filter((x) => x.length);
}
const textoEscenas = (lista, tope) => {
  let out = lista.map((e) => [e.cab, e.texto].filter(Boolean).join('\n')).join('\n\n');
  if (out.length > tope) {      // demasiado largo para el modelo de texto: se queda el principio de cada escena
    const cada = Math.max(200, Math.floor(tope / lista.length) - 20);
    out = lista.map((e) => [e.cab, e.texto.slice(0, cada)].filter(Boolean).join('\n')).join('\n\n').slice(0, tope);
  }
  return out;
};
/** Diálogos al formato de Calima (NOMBRE: «frase») aunque el guionista los deje como en un guion clásico (NOMBRE en una línea y la frase debajo). */
export function aDialogos(txt, nombres) {
  const N = new Set((nombres || []).map((n) => String(n || '').trim().toUpperCase()).filter(Boolean));
  const L = String(txt || '').split('\n'); const out = [];
  for (let k = 0; k < L.length; k++) {
    const nom = L[k].trim().replace(/\s*\([^)]*\)\s*$/, '');
    if (N.has(nom.toUpperCase()) && k + 1 < L.length && L[k + 1].trim() && !N.has(L[k + 1].trim().toUpperCase())) {
      let j = k + 1; let paren = '';
      if (/^\(.*\)$/.test(L[j].trim()) && j + 1 < L.length && L[j + 1].trim()) { paren = ' ' + L[j].trim(); j++; }
      out.push(`${nom.toUpperCase()}${paren}: «${L[j].trim().replace(/^[«"]+|[»"]+$/g, '')}»`); k = j; continue;
    }
    out.push(L[k]);
  }
  return out.join('\n');
}
const aBase64 = (file) => new Promise((ok, ko) => { const r = new FileReader(); r.onload = () => ok(String(r.result).split(',')[1] || ''); r.onerror = ko; r.readAsDataURL(file); });

export const GENEROS = [
  ['accion', 'Acción', 'action: physical stakes, chases and fights, short tense scenes, clear geography, a ticking clock'],
  ['scifi', 'Ciencia ficción', 'science fiction: one strong speculative idea with rules that never break, sense of wonder, technology that has a human cost'],
  ['drama', 'Drama', 'character drama: inner conflict, hard choices, silences and looks that say more than the lines'],
  ['thriller', 'Thriller', 'thriller: suspicion, withheld information, a threat that keeps getting closer, every scene ends on a question'],
  ['comedia', 'Comedia', 'comedy: a clear comic engine, escalation, rule of three, punchline at the end of every scene, visual gags'],
  ['telenovela', 'Telenovela', 'telenovela melodrama: forbidden love, family secrets, betrayals, big reveals, intense close-ups and dramatic pauses'],
  ['terror', 'Terror', 'horror: dread before the scare, what is not shown, a rule the characters break, isolation'],
  ['romance', 'Romance', 'romance: two people who want each other and one obstacle that keeps them apart, small gestures, longing'],
  ['fantasia', 'Fantasía', 'fantasy: a world with its own myths and a price for magic, a journey, wonder in the images'],
  ['policiaco', 'Policíaco', 'crime story: an investigation, clues planted early, a morally grey lead, a reveal that reorders everything seen before'],
  ['western', 'Western', 'western: wide empty landscapes, few words, honour and revenge, a final duel'],
  ['falso', 'Falso documental', 'mockumentary: handheld camera, interviews to camera, deadpan tone, reality cracking little by little'],
];
const TONOS = ['Serio', 'Oscuro', 'Ligero', 'Épico', 'Íntimo', 'Gamberro', 'Poético', 'Crudo'];

// Qué es cada tipo de producción y cómo se trabaja: de aquí salen los textos de la pantalla y las órdenes al guionista.
export const TIPOS = {
  serie: {
    nombre: 'Serie', nueva: 'Serie nueva', parte: 'Capítulo', partes: 'capítulos', kind: 'serie', ratio: '16:9',
    lema: 'Varios capítulos con los mismos personajes: cada uno acaba dejando con ganas del siguiente.',
    pasos: ['La idea y el género', 'La biblia: mundo, personajes y arco de la temporada', 'Los capítulos, con su giro y su final en alto', 'El guion de cada capítulo', 'Rodar capítulo a capítulo, con el reparto fijo'],
    durs: [[30, '30 s'], [60, '1 min'], [90, '1 min 30'], [120, '2 min']], dur: 60, nMin: 2, nMax: 12, n: 6,
    escribe: (n) => `a TV series season of exactly ${n} episodes. Every episode has its own small conflict, moves the season arc one step and ends on a cliffhanger. The last episode resolves the season arc`,
  },
  peli: {
    nombre: 'Película', nueva: 'Película nueva', parte: 'Acto', partes: 'actos', kind: 'corto', ratio: '16:9',
    lema: 'Una historia cerrada en tres actos: planteamiento, nudo y desenlace.',
    pasos: ['La idea y el género', 'El tratamiento: de qué va en una frase y quién la vive', 'Los tres actos, con sus puntos de giro', 'El guion de cada acto, escena a escena', 'Rodar acto a acto y unirlos al final'],
    durs: [[60, '1 min'], [90, '1 min 30'], [120, '2 min'], [180, '3 min']], dur: 90, nMin: 3, nMax: 5, n: 3,
    escribe: (n) => `a feature film told in exactly ${n} acts (setup, confrontation, resolution${n > 3 ? ', splitting the confrontation in parts' : ''}). Each act ends on a turning point; the last one ends on the closing image`,
  },
  short: {
    nombre: 'Short', nueva: 'Short nuevo', parte: 'Propuesta', partes: 'propuestas', kind: 'short', ratio: '9:16',
    lema: 'Vertical y directo: gancho en los dos primeros segundos, una sola idea y un remate.',
    pasos: ['La idea y el género', 'Tres propuestas distintas de gancho', 'Elegir la que más pega', 'El guion segundo a segundo: gancho, desarrollo y remate', 'Rodarlo en vertical'],
    durs: [[15, '15 s'], [30, '30 s'], [45, '45 s'], [60, '1 min']], dur: 30, nMin: 3, nMax: 3, n: 3,
    escribe: () => 'a vertical short for social media. Give exactly 3 DIFFERENT proposals for the same idea, each with a different scroll-stopping hook for the first two seconds, one single idea and a punchline or surprise at the end',
  },
};

export function initHistorias({ ctx, ask, llmOk, LOOKS, LOOK_EN, rodar, rodaje, abrirRodaje, unir }) {
  // Estilos visuales propios: se suman a los predeterminados y sirven también para los videoclips.
  const propios = () => store.get('looksPropios', []);
  const cargaPropios = () => { for (const p of propios()) { if (!LOOKS.includes(p.name)) LOOKS.push(p.name); LOOK_EN[p.name] = p.en; } };
  cargaPropios();

  const todas = () => store.get('historias', {});
  const nueva = (tipo) => ({ id: 'h' + Date.now().toString(36), tipo, t: Date.now(), titulo: '', idea: '', genero: 'drama', genero2: '', tono: 'Serio', giros: 2, inspira: '', look: 'Cine',
    dur: TIPOS[tipo].dur, n: TIPOS[tipo].n, logline: '', mundo: '', personajes: [], partes: [] });
  let H = null;            // la producción abierta
  let busy = '';
  let body = null; let tipoVista = 'serie';
  const guarda = () => { if (!H) return; H.t = Date.now(); const all = todas(); all[H.id] = H; const ids = Object.keys(all).sort((a, b) => all[b].t - all[a].t); ids.slice(60).forEach((id) => delete all[id]); store.set('historias', all); };
  const repinta = () => { if (body && body.isConnected) paint(body, tipoVista); };
  /** Referencias de cine y series para la inspiración: el guionista sugiere más cada vez que tiras el dado, sin repetir. */
  async function sugiereRefs() {
    if (!H || busy) return;
    const ya = [...(H.refsIA || []).map((r) => r.t), ...H.inspira.split(',').map((x) => x.trim()).filter(Boolean)];
    busy = 'Buscando referencias…'; repinta();
    try {
      const p = `You are a film and TV curator for a screenwriter. Suggest 6 real, famous films, series, directors or authors whose spirit, rhythm and tone fit this production. Only titles you are sure exist, with their real year. Mix eras and countries, some Spanish or Latin American when they fit. Never repeat any of these: ${ya.join('; ') || 'none'}.
Production: ${H.tipo}. Genre: ${H.genero}${H.genero2 ? ' + ' + H.genero2 : ''}. Tone: ${H.tono}. Idea: ${(H.idea || '').slice(0, 500) || 'not written yet'}
Answer with JSON only: {"refs":[{"t":"Title (year) or author name","por":"why it fits, in Spanish, max 12 words"}]}`;
      let r; try { r = parseJson(await ask(p, 500, true)); } catch { r = parseJson(await ask(p + '\nAnswer with ONLY the JSON object.', 500, true)); }
      const nuevas = (r.refs || []).filter((x) => x && x.t && !ya.includes(String(x.t).trim())).map((x) => ({ t: String(x.t).trim().slice(0, 60), por: String(x.por || '').slice(0, 90) }));
      if (!nuevas.length) toast('No salió ninguna nueva. Tira otra vez.');
      H.refsIA = [...nuevas, ...(H.refsIA || [])].slice(0, 24); guarda();
    } catch (e) { toast(e.message || 'No salió. Prueba otra vez.'); }
    busy = ''; repinta();
  }
  function toggleRef(t) {
    const l = H.inspira.split(',').map((x) => x.trim()).filter(Boolean);
    const k = l.indexOf(t);
    if (k >= 0) l.splice(k, 1); else l.push(t);
    H.inspira = l.join(', ').slice(0, 200); guarda(); repinta();
  }
  const T = () => TIPOS[H.tipo];
  const gen = (id) => GENEROS.find((g) => g[0] === id);

  // --------------------------------------------------------------- el guionista (modelo de texto de la gráfica)
  const ficha = () => {
    const g = gen(H.genero); const g2 = gen(H.genero2);
    return [`Title: ${H.titulo || 'untitled'}`, `Idea from the author (Spanish): ${H.idea.trim() || 'free choice'}`,
      `Genre: ${g[2]}${g2 ? `. Mixed with ${g2[2]}` : ''}`, `Tone: ${H.tono}`,
      `Plot twists: exactly ${H.giros} in the whole story${H.giros ? ', each one planted earlier so it feels earned, never random' : ' (a straight story, no twists)'}`,
      H.inspira.trim() ? `Inspiration (take the spirit, rhythm and kind of story, never copy plots, names or scenes): ${H.inspira.trim()}` : '',
      H.personajes.length ? `Characters already decided (keep them): ${H.personajes.map((p) => `${p.name} (${p.rol || 'role free'})`).join('; ')}` : '', gustosTexto()].filter(Boolean).join('\n');
  };
  async function trabaja(texto, fn) {
    if (busy) return toast('Espera a que termine lo que está escribiendo.');
    if (!llmOk()) return toast('Falta el modelo de texto en el volumen, o la lista de modelos está sin actualizar (Ajustes).', 7000);
    busy = texto; repinta();
    try { await fn(); guarda(); } catch (e) { toast(e instanceof SyntaxError || /JSON/.test(e.message || '') ? 'El guionista se lio con el formato. Dale otra vez.' : (e.message || 'No se pudo escribir.'), 7000); }
    busy = ''; repinta();
  }
  /** De un texto libre («una serie de 6 capítulos de thriller en Fuerteventura con dos giros») a la ficha rellena. */
  const rellenar = () => trabaja('Leyendo tu idea y rellenando la ficha…', async () => {
    const t = T();
    const res = parseJson(await ask(`You are the script editor of a studio app. The author describes, in Spanish, a ${t.nombre.toLowerCase()} he wants to make. Fill in the production sheet from what he says; for anything he does not say, choose what fits best. Answer ONLY with JSON:
{"titulo":"short catchy title in Spanish","genero":"one of: ${GENEROS.map((g) => g[0]).join(', ')}","genero2":"second genre from the same list or empty","tono":"one of: ${TONOS.join(', ')}","giros":number 0-5,"inspira":"works or authors he mentions as inspiration, or empty","n":number of ${t.partes} ${t.nMin}-${t.nMax},"dur":seconds per ${t.parte.toLowerCase()}, one of ${t.durs.map((d) => d[0]).join(', ')},"look":"one of: ${LOOKS.join(', ')}"}

Author: ${H.idea.trim()}`, 400));
    if (res.titulo && !H.titulo.trim()) H.titulo = String(res.titulo).slice(0, 60);
    if (gen(res.genero)) H.genero = res.genero;
    H.genero2 = gen(res.genero2) && res.genero2 !== H.genero ? res.genero2 : '';
    if (TONOS.includes(res.tono)) H.tono = res.tono;
    if (Number.isFinite(+res.giros)) H.giros = Math.max(0, Math.min(5, Math.round(+res.giros)));
    if (res.inspira && !H.inspira.trim()) H.inspira = String(res.inspira).slice(0, 200);
    if (Number.isFinite(+res.n)) H.n = Math.max(t.nMin, Math.min(t.nMax, Math.round(+res.n)));
    if (t.durs.some((d) => d[0] === +res.dur)) H.dur = +res.dur;
    if (LOOKS.includes(res.look)) H.look = res.look;
    toast('Ficha rellena. Repásala y cambia lo que no te cuadre.', 5000);
  });
  /** Guion propio: se sube (PDF, Word, Final Draft, Fountain o texto), el servidor lo lee y el guionista lo convierte en la ficha y las partes,
   *  respetando la historia, los personajes y las frases del autor. Cada parte guarda su trozo del original para adaptarlo fielmente. */
  function subirGuion() {
    if (busy) return toast('Espera a que termine lo que está escribiendo.');
    const inp = h('input', { type: 'file', accept: '.pdf,.docx,.fdx,.fountain,.txt,.md,.rtf,text/plain,application/pdf', style: { display: 'none' } });
    inp.onchange = () => { const f = inp.files?.[0]; inp.remove(); if (f) importaGuion(f); };
    document.body.append(inp); inp.click();
  }
  const importaGuion = (file) => trabaja(`Leyendo «${file.name}»…`, async () => {
    if (file.size > 7.5e6) throw new Error('Ese archivo pesa demasiado: hasta 7 MB. Si es un PDF con imágenes, expórtalo solo con texto.');
    if (/\.doc$/i.test(file.name)) throw new Error('Ese es el Word antiguo (.doc): guárdalo como .docx o PDF y súbelo otra vez.');
    const t = T();
    const r = await runJob({ op: 'leer_guion', name: file.name, data: await aBase64(file) }, 6 * 60000);
    const txt = String(r.texto || '');
    if (txt.length < 200) throw new Error('No saqué texto de ese archivo. Prueba en PDF con texto, Word o Final Draft.');
    const { escenas, personajes, titulo } = analizaGuion(txt);
    if (titulo && !H.titulo.trim()) H.titulo = titulo.charAt(0) + titulo.slice(1).toLowerCase();
    const n = Math.max(t.nMin, Math.min(t.nMax, Math.min(H.n || t.n, escenas.length)));
    const grupos = repartePartes(escenas, n);
    busy = `Entendiendo el guion: ${escenas.length} escenas, ${personajes.length} personajes…`; repinta();
    const indice = grupos.map((g, k) => `PART ${k + 1}:\n` + textoEscenas(g, Math.floor(9000 / grupos.length))).join('\n\n');
    const res = parseJson(await ask(`You are adapting an EXISTING screenplay written by the author into ${t.escribe(grupos.length)}.
Respect the author: keep his story, characters, names, places, tone and key lines. Do not invent a different plot; only name, summarise and organise what is there.
Characters found in the script (name, times they speak, how they are introduced): ${personajes.map((p) => `${p.name} (${p.n}) ${p.intro}`).join(' | ') || 'find them in the text'}
The script, already split in ${grupos.length} parts (beginning of each scene):
${indice}

Write in Spanish from Spain except "look", which is in English. Answer ONLY with JSON:
{"titulo":"the script's title or a short one in Spanish","logline":"the story in one sentence","mundo":"where and when it happens, two sentences","genero":"one of: ${GENEROS.map((g) => g[0]).join(', ')}","tono":"one of: ${TONOS.join(', ')}","personajes":[{"name":"name as in the script","rol":"who they are and what they want, one sentence","look":"English: adult, gender, age, hair, face, build, clothes, colors; take what the script says and complete the rest"}],"partes":[{"titulo":"title","sinopsis":"what happens in this part, three sentences","giro":"the twist or reveal in this part, or empty","final":"the last image or line of this part"}]}
Rules: 2 to 5 main characters, all adults. Exactly ${grupos.length} items in "partes", in order, each one about ITS part of the script.`, 1800, true));
    if (!Array.isArray(res.partes) || !res.partes.length) throw new Error('El guionista no devolvió la estructura. Dale otra vez.');
    if (res.titulo && !H.titulo.trim()) H.titulo = String(res.titulo).slice(0, 60);
    if (!H.idea.trim()) H.idea = String(res.logline || '').slice(0, 600);
    if (gen(res.genero)) H.genero = res.genero;
    if (TONOS.includes(res.tono)) H.tono = res.tono;
    H.logline = String(res.logline || ''); H.mundo = String(res.mundo || '');
    if (Array.isArray(res.personajes) && res.personajes.length) H.personajes = res.personajes.slice(0, 5).map((p) => ({ name: String(p.name || '').slice(0, 30), rol: String(p.rol || ''), look: String(p.look || '') }));
    H.n = grupos.length; H.fuente = { archivo: file.name, escenas: escenas.length, chars: txt.length };
    H.partes = grupos.map((g, i) => { const p = res.partes[i] || {}; return { ...(H.partes[i]?.pid ? { pid: H.partes[i].pid } : {}), titulo: String(p.titulo || `${t.parte} ${i + 1}`), sinopsis: String(p.sinopsis || ''), giro: String(p.giro || ''), final: String(p.final || ''), guion: '', original: textoEscenas(g, 14000), escenas: g.length }; });
    toast(`Guion cargado: ${escenas.length} escenas repartidas en ${grupos.length} ${t.partes}. Ahora dale a «Escribir los guiones que faltan»: se adaptan de tu original.`, 9000);
  });
  /** Biblia o tratamiento: frase de venta, mundo, personajes y las partes con su giro y su final. */
  const estructura = () => trabaja(`Escribiendo ${H.tipo === 'serie' ? 'la biblia y los capítulos' : H.tipo === 'peli' ? 'el tratamiento y los actos' : 'las tres propuestas'}…`, async () => {
    const t = T();
    const res = parseJson(await ask(`You are an award-winning screenwriter (the level of Oscar, Goya and Emmy winners). Plan ${t.escribe(H.n)}.
Craft: a protagonist with a concrete want and a hidden need, a real opposing force, stakes that grow part by part, a midpoint turn, a darkest moment and an earned ending that pays off what was planted. Every part ends on a hook that makes people want the next one. Fresh, specific details instead of clichés; if the story happens in a real place, use its real streets, light, food and way of talking.
${ficha()}
Each part lasts about ${H.dur} seconds on screen, so it holds ${Math.max(2, Math.round(H.dur / 15))} short scenes at most: keep it small and visual.
Write everything in Spanish from Spain except "look", which is in English. Answer ONLY with JSON:
{"titulo":"title","logline":"the story in one sentence","mundo":"where and when it happens and its rules, two sentences","personajes":[{"name":"short name","rol":"who they are and what they want, one sentence","look":"English: adult, gender, age, hair, face, build, clothes, colors"}],"partes":[{"titulo":"title","sinopsis":"what happens, three sentences","giro":"the twist or reveal in this part, or empty","final":"the last image or line that closes this part"}]}
Rules: 2 to 4 characters, all adults. Exactly ${H.n} items in "partes". Distribute the ${H.giros} twists among the parts and leave "giro" empty in the others.`, 1800));
    if (!Array.isArray(res.partes) || !res.partes.length) throw new Error('El guionista no devolvió las partes. Dale otra vez.');
    if (res.titulo && !H.titulo.trim()) H.titulo = String(res.titulo).slice(0, 60);
    H.logline = String(res.logline || ''); H.mundo = String(res.mundo || '');
    if (Array.isArray(res.personajes) && res.personajes.length) H.personajes = res.personajes.slice(0, 5).map((p) => ({ name: String(p.name || '').slice(0, 30), rol: String(p.rol || ''), look: String(p.look || '') }));
    H.partes = res.partes.slice(0, t.nMax).map((p, i) => ({ ...(H.partes[i]?.pid ? { pid: H.partes[i].pid } : {}), titulo: String(p.titulo || `${t.parte} ${i + 1}`), sinopsis: String(p.sinopsis || ''), giro: String(p.giro || ''), final: String(p.final || ''), guion: '' }));
    delete H.fuente;      // estructura nueva inventada: ya no sale del guion subido
  });
  const OFICIO = `Award-level craft: enter each scene late and leave it early; every scene has a conflict and ends different from how it started; characters never say exactly what they feel (subtext, actions, objects); one strong concrete image per scene; dialogue short, natural and specific to each character; plant something early and pay it off at the end; open with an image that hooks and close with one that lingers.`;
  const formato = () => (H.tipo === 'short'
    ? `Format, one line per beat with its time range, like "0-2 s · GANCHO: ...", then "DESARROLLO", then "REMATE". Under each beat: what is SEEN (one or two lines) and, only if needed, a spoken line as NAME: «line». Last line: "BUCLE:" how the last image links back to the first.`
    : `Format: screenplay. Each scene starts with a heading like "ESCENA 1. INT. BAR - NOCHE", then the action in present tense in two or three lines, then the dialogue as NAME: «line». Short lines that can be said in a few seconds. End with "FINAL:" and the closing image.`);
  const guion = (i) => trabaja(`Escribiendo el guion de ${T().parte.toLowerCase()} ${i + 1}…`, async () => {
    const p = H.partes[i]; const prev = H.partes[i - 1];
    const txt = p.original ? await ask(`You are an award-winning screenwriter adapting the AUTHOR'S OWN screenplay. Adapt, in Spanish from Spain, this fragment into the script of ${H.tipo === 'serie' ? `episode ${i + 1} of ${H.partes.length} of a series` : `act ${i + 1} of ${H.partes.length} of a film`} that lasts about ${H.dur} seconds on screen, ${Math.max(2, Math.round(H.dur / 15))} scenes at most.
Be faithful: same events, characters, names, places and meaning; keep the author's best lines word for word (you may shorten them) and merge or drop minor moments to fit the time. Never add a different plot. Every scene must be something a camera can film.
Story: ${H.logline}
Characters: ${H.personajes.map((c) => `${c.name}: ${c.rol}`).join(' | ')}
${prev?.final ? `The previous part ended with: ${prev.final}\n` : ''}${OFICIO}
${formato()}
The author's fragment:
${p.original}

Output only the adapted script, no comments.`, 1700, true) : await ask(`You are a professional screenwriter. Write in Spanish from Spain the script of ${H.tipo === 'serie' ? `episode ${i + 1} of ${H.partes.length} of a series` : H.tipo === 'peli' ? `act ${i + 1} of ${H.partes.length} of a film` : 'a vertical short for social media'}.
${ficha()}
Story: ${H.logline}
World: ${H.mundo}
Characters: ${H.personajes.map((c) => `${c.name}: ${c.rol}`).join(' | ')}
${H.tipo !== 'short' && prev ? `Previously: ${prev.sinopsis} It ended with: ${prev.final}\n` : ''}This part, "${p.titulo}": ${p.sinopsis}${p.giro ? `\nTwist that must happen here: ${p.giro}` : ''}${p.final ? `\nIt must end with: ${p.final}` : ''}
Length: about ${H.dur} seconds on screen, ${Math.max(2, Math.round(H.dur / 15))} scenes at most. Show, do not explain: every scene must be something a camera can film.
${OFICIO}
${formato()}
Output only the script, no comments.`, 1500);
    let limpio = String(txt || '').replace(/```\w*/g, '').trim();
    if (limpio.length < 40) throw new Error('El guion salió vacío. Dale otra vez.');
    if (p.original) limpio = aDialogos(limpio, H.personajes.map((c) => c.name));
    p.guion = limpio;
    if (H.pulir !== false && !p.original) {      // segunda pasada (no en guiones del autor: ahí manda su texto): un «script doctor» con el modelo grande lo reescribe más afilado, con la misma historia y el mismo formato
      busy = `Puliendo el guion de ${T().parte.toLowerCase()} ${i + 1} (segunda pasada)…`; repinta();
      try {
        const mejor = String(await ask(`You are a script doctor for award-winning films and series. Rewrite this script in Spanish from Spain to make it outstanding while keeping the same story, characters, scenes, format and length.
Fix: scenes without conflict or change, dialogue that says the feelings out loud (turn it into subtext and action), exposition, clichés, flat or generic images, weak opening and closing images. Make each line sound like real people from the place where it happens. Keep every scene filmable in a few seconds.
${OFICIO}
${formato()}
Script:
${limpio}

Output only the improved script, no comments.`, 1700, true) || '').replace(/```\w*/g, '').trim();
        if (mejor.length > limpio.length * 0.6) p.guion = mejor;
      } catch { /* se queda el primer borrador */ }
    }
  });
  /** Estilo visual propio: nombre y descripción en español; el guionista la pasa al inglés que entiende el modelo de imagen. */
  function estiloNuevo() {
    ctx.sheet('Estilo visual propio', (sh) => {
      const n = h('input.inp', { type: 'text', placeholder: 'Nombre: «Calima», «Mi noir canario»…', maxLength: 24 });
      const d = h('textarea.inp', { placeholder: 'Cómo se ve: colores, luz, tipo de cámara, textura, época… Ejemplo: «tonos tierra y naranja quemado, luz dura de mediodía con polvo en el aire, grano de película antigua, planos anchos de paisaje volcánico».', style: { minHeight: '110px' } });
      const lista = h('div');
      const pinta = () => lista.replaceChildren(...propios().map((p) => h('div.row', h('span', p.name, h('small', p.es || p.en)), h('button.link.warn', { onclick: () => { store.set('looksPropios', propios().filter((x) => x.name !== p.name)); const k = LOOKS.indexOf(p.name); if (k >= 0) LOOKS.splice(k, 1); delete LOOK_EN[p.name]; if (H && H.look === p.name) { H.look = 'Cine'; guarda(); } pinta(); repinta(); } }, 'Borrar'))));
      sh.body.append(h('p.note', 'Créalo una vez y lo tendrás en series, películas, shorts y videoclips.'), n, d,
        h('button.btn', { style: { width: '100%' }, onclick: async (e) => {
          const name = n.value.trim(); const es = d.value.trim();
          if (!name || es.length < 12) return toast('Ponle nombre y describe cómo se ve.');
          if (LOOKS.includes(name)) return toast('Ya hay un estilo con ese nombre.');
          e.currentTarget.disabled = true; e.currentTarget.textContent = 'Guardando…';
          let en = es;
          try { if (llmOk()) { const got = String(await ask(`Translate this visual style description into a compact English prompt for an image model: comma separated visual terms only (colors, light, lens, texture, era), no sentences, no names of living artists. Output only the terms.\n\n${es}`, 200)).replace(/\s+/g, ' ').trim(); if (got.length > 10) en = got.slice(0, 400); } } catch { /* se queda en español */ }
          store.set('looksPropios', [...propios(), { name, es, en }]); cargaPropios();
          if (H) { H.look = name; guarda(); }
          sh.close(); repinta(); toast('Estilo guardado.');
        } }, 'Guardar el estilo'),
        propios().length ? h('h3', 'Tus estilos') : null, lista);
      pinta();
    });
  }
  /** Pasa una parte a rodaje: crea (o reabre) su proyecto en el director con la idea, el guion, el género y el reparto ya puestos. */
  function aRodar(i) {
    const p = H.partes[i]; const t = T(); const g = gen(H.genero); const g2 = gen(H.genero2);
    if (p.pid && rodaje(p.pid)) return abrirRodaje(p.pid);
    if (!p.guion.trim() && !confirm('Esta parte aún no tiene guion: el director se lo inventará a partir de la sinopsis. ¿Rodar así?')) return;
    const prev = H.partes[i - 1];
    const notas = [`${t.nombre} «${H.titulo}», ${t.parte.toLowerCase()} ${i + 1} de ${H.partes.length}: «${p.titulo}».`, `Genre: ${g[2]}${g2 ? `, mixed with ${g2[2]}` : ''}. Tone: ${H.tono}.`,
      H.mundo ? `World: ${H.mundo}` : '', H.tipo !== 'short' && prev ? `Previously: ${prev.sinopsis}` : '', p.giro ? `Twist to show: ${p.giro}` : '', p.final ? `Last shot: ${p.final}` : '',
      p.guion.trim() ? `Follow this script scene by scene:\n${p.guion.trim().slice(0, 2600)}` : ''].filter(Boolean).join('\n');
    const pid = rodar({ nombre: `${H.titulo || t.nombre} · ${H.tipo === 'short' ? 'short' : `${t.parte.toLowerCase()} ${i + 1}`}`, idea: `${p.sinopsis}${p.giro ? ` Giro: ${p.giro}` : ''}`.trim(), director: notas,
      kind: H.genero === 'telenovela' && H.tipo !== 'short' ? 'drama' : t.kind, look: LOOKS.includes(H.look) ? H.look : 'Cine', ratio: t.ratio, span: 'custom', custom: H.dur,
      chars: H.personajes.filter((c) => c.name.trim() && c.look.trim()).map((c) => ({ name: c.name.trim(), look: c.look.trim(), ...(c.pj ? { pj: c.pj } : {}), ...(c.upload ? { upload: true } : {}) })), historia: { id: H.id, parte: i } });
    if (pid) { p.pid = pid; guarda(); }
  }
  function bajaGuiones() {
    const t = T();
    const txt = [`${(H.titulo || t.nombre).toUpperCase()}`, `${t.nombre} · ${gen(H.genero)[1]}${H.genero2 ? ' / ' + gen(H.genero2)[1] : ''} · tono ${H.tono.toLowerCase()} · ${H.giros} giros`, '', H.logline, '', H.mundo ? 'MUNDO\n' + H.mundo : '', '',
      'PERSONAJES', ...H.personajes.map((c) => `- ${c.name}: ${c.rol}`), '',
      ...H.partes.flatMap((p, i) => [`${'='.repeat(40)}`, `${t.parte.toUpperCase()} ${i + 1}: ${p.titulo}`, p.sinopsis, p.giro ? `Giro: ${p.giro}` : '', p.final ? `Final: ${p.final}` : '', '', p.guion || '(sin guion todavía)', ''])].join('\n');
    const a = h('a', { href: URL.createObjectURL(new Blob([txt], { type: 'text/plain' })), download: `${(H.titulo || t.nombre).toLowerCase().normalize('NFD').replace(/[^a-z0-9]+/g, '-').replace(/^-|-$/g, '') || 'guion'}.txt` });
    document.body.append(a); a.click(); setTimeout(() => { URL.revokeObjectURL(a.href); a.remove(); }, 4000);
  }

  // --------------------------------------------------------------- pantalla
  const paso = (n, titulo, hecho) => h('h3.hpaso', h('b', hecho ? '✓' : String(n)), titulo);
  const area = (obj, key, ph, min = 70) => h('textarea.inp', { placeholder: ph, value: obj[key] || '', style: { minHeight: min + 'px' }, oninput: (e) => { obj[key] = e.target.value; guarda(); } });
  const chips = (lista, val, set) => h('div.chips', { style: { margin: 0, padding: '0 0 6px', flexWrap: 'wrap', overflow: 'visible' } }, lista.map(([v, t]) => h('button', { class: v === val ? 'chip on' : 'chip', disabled: !!busy, onclick: () => { set(v); guarda(); repinta(); } }, t)));

  function portada(el, tipo) {
    const t = TIPOS[tipo];
    const mias = Object.values(todas()).filter((x) => x.tipo === tipo).sort((a, b) => b.t - a.t);
    el.replaceChildren(
      h('div.hcab', { class: 'hcab h-' + tipo }, h('i', { serie: '📺', peli: '🎬', short: '📱' }[tipo]), h('h2', t.nombre), h('p', t.lema)),
      h('ol.hflujo', t.pasos.map((p) => h('li', p))),
      h('button.btn', { style: { width: '100%', background: 'var(--calima)', margin: '6px 0 4px' }, onclick: () => { H = nueva(tipo); guarda(); repinta(); } }, t.nueva),
      mias.length ? h('h3', `Tus ${tipo === 'serie' ? 'series' : tipo === 'peli' ? 'películas' : 'shorts'}`) : h('p.note', 'Aún no tienes ninguna. Todo lo que escribas aquí se guarda solo en este dispositivo.'),
      ...mias.map((x) => {
        const con = x.partes.filter((p) => (p.guion || '').trim()).length; const rod = x.partes.filter((p) => p.pid && rodaje(p.pid)).length;
        return h('button.row', { onclick: () => { H = x; repinta(); } }, h('span', x.titulo || 'Sin título', h('small', `${gen(x.genero)[1]} · ${x.partes.length ? `${x.partes.length} ${t.partes}, ${con} con guion, ${rod} en rodaje` : 'solo la ficha'}`)), h('em', 'Abrir'));
      }));
  }

  function editor(el) {
    const t = T(); const w = !!busy;
    const hayEstr = H.partes.length > 0;
    el.replaceChildren(
      h('div', { style: { display: 'flex', gap: '8px', alignItems: 'center' } },
        h('button.link', { onclick: () => { H = null; repinta(); } }, `‹ Mis ${tipoVista === 'serie' ? 'series' : tipoVista === 'peli' ? 'películas' : 'shorts'}`),
        h('span', { style: { flex: 1 } }),
        h('button.link.warn', { disabled: w, onclick: () => { if (!confirm(`¿Borrar «${H.titulo || 'esta producción'}» con sus guiones? Lo que ya esté rodado se queda en tus proyectos.`)) return; const all = todas(); delete all[H.id]; store.set('historias', all); H = null; repinta(); } }, 'Borrar')),
      busy ? h('div.vivo', h('div.vivo-h', h('span.pulso'), h('span', busy)), h('p.note', 'El guionista es el modelo de texto de tu gráfica: tarda de medio minuto a un par de minutos, más si arranca en frío.')) : null,

      paso(1, 'La idea', !!H.idea.trim()),
      h('input.inp', { type: 'text', placeholder: 'Título (si lo dejas vacío, lo pone el guionista)', value: H.titulo, maxLength: 60, oninput: (e) => { H.titulo = e.target.value; guarda(); } }),
      area(H, 'idea', { serie: 'Cuéntalo a tu manera: de qué va, dónde pasa, quién sale, cuántos capítulos… «Una serie de seis capítulos sobre un operario de rampa que descubre contrabando en el aeropuerto de Fuerteventura, thriller con dos giros».', peli: 'Cuéntalo a tu manera: de qué va, dónde pasa, quién sale y cómo quieres que acabe.', short: 'Cuéntalo a tu manera: la idea en una frase y qué quieres que sienta quien lo vea (risa, susto, intriga…).' }[H.tipo], 100),
      h('button.btn.ghost', { disabled: w || !H.idea.trim(), style: { width: '100%', margin: '0 0 4px' }, onclick: rellenar }, 'Que la IA rellene la ficha con esto'),
      H.tipo !== 'short' ? h('button.btn.ghost', { disabled: w, style: { width: '100%', margin: '0 0 4px' }, onclick: () => { if (H.partes.some((p) => p.guion) && !confirm('Se reescribe la estructura con tu guion y se pierden los guiones que hay. ¿Seguir?')) return; subirGuion(); } }, H.fuente ? `📄 Cambiar el guion (${H.fuente.archivo})` : '📄 Subir tu guion (PDF, Word, Final Draft…)') : null,
      H.tipo !== 'short' ? h('p.note', H.fuente ? `De tu guion: ${H.fuente.escenas} escenas repartidas en ${H.partes.length} ${T().partes}. Cada uno se adapta de su trozo del original, con tus personajes y tus frases.` : 'Si ya tienes el guion escrito, súbelo: saca el reparto, las escenas y los capítulos o actos respetando tu historia.') : null,

      paso(2, 'Género, giros e inspiración', true),
      h('p.note', 'Género principal'), h('div.hgen', chips(GENEROS, H.genero, (v) => { H.genero = v; if (H.genero2 === v) H.genero2 = ''; })),
      h('p.note', 'Mezclado con (opcional)'), h('div.hgen', chips([['', 'Nada'], ...GENEROS.filter((g) => g[0] !== H.genero)], H.genero2, (v) => { H.genero2 = v; })),
      h('p.note', 'Tono'), chips(TONOS.map((x) => [x, x]), H.tono, (v) => { H.tono = v; }),
      h('label.row', h('span', 'Giros de guion', h('small', H.giros ? 'Cada giro se prepara antes para que no salga de la nada.' : 'Historia recta, sin sorpresas.')), h('div.seg', { style: { margin: 0, gridTemplateColumns: 'repeat(6, 38px)' } }, [0, 1, 2, 3, 4, 5].map((n) => h('button', { class: n === H.giros ? 'on' : '', disabled: w, style: { padding: '8px 0' }, onclick: () => { H.giros = n; guarda(); repinta(); } }, String(n))))),
      h('div', { style: { display: 'flex', gap: '6px', alignItems: 'center' } },
        h('input.inp', { type: 'text', placeholder: 'Inspiración: series, pelis o autores cuyo aire quieres (se coge el espíritu, no se copia)', value: H.inspira, maxLength: 200, style: { flex: 1, margin: 0 }, oninput: (e) => { H.inspira = e.target.value; guarda(); } }),
        h('button.chip', { disabled: w || !llmOk(), 'aria-label': 'Sugerir más referencias', title: 'Sugerir más referencias', onclick: sugiereRefs }, '🎲')),
      (H.refsIA || []).length ? h('div.chips', { style: { margin: '6px 0 0', padding: 0, flexWrap: 'wrap', overflow: 'visible' } }, H.refsIA.map((r) => h('button', {
        class: H.inspira.split(',').map((x) => x.trim()).includes(r.t) ? 'chip on' : 'chip', title: r.por, onclick: () => { toggleRef(r.t); } }, r.t))) : null,
      (H.refsIA || []).length ? h('p.note', 'Toca las que quieras y dale al dado para que salgan más.') : null,
      t.nMax > t.nMin ? h('label.row', h('span', `Número de ${t.partes}`), h('input', { type: 'number', min: t.nMin, max: t.nMax, value: H.n, disabled: w, onchange: (e) => { H.n = Math.max(t.nMin, Math.min(t.nMax, Math.round(+e.target.value) || t.n)); guarda(); repinta(); } })) : null,
      h('p.note', `Duración de cada ${t.parte.toLowerCase()}${H.tipo === 'short' ? '' : ` (en total, unos ${Math.round(H.n * H.dur / 60 * 10) / 10} min)`}`),
      h('div.seg', t.durs.map(([s, tx]) => h('button', { class: s === H.dur ? 'on' : '', disabled: w, onclick: () => { H.dur = s; guarda(); repinta(); } }, tx))),

      paso(3, 'Estilo visual', true),
      chips([...LOOKS.map((l) => [l, l])], H.look, (v) => { H.look = v; }),
      h('button.btn.ghost', { style: { width: '100%', margin: '0 0 4px' }, onclick: estiloNuevo }, propios().length ? 'Crear o borrar estilos propios' : 'Crear un estilo propio'),

      paso(4, { serie: 'Biblia y capítulos', peli: 'Tratamiento y actos', short: 'Tres propuestas' }[H.tipo], hayEstr),
      h('button.btn', { disabled: w, style: { width: '100%', margin: '0 0 6px', ...(hayEstr ? {} : { background: 'var(--calima)' }) }, onclick: () => { if (hayEstr && H.partes.some((p) => p.guion) && !confirm('Se reescribe la estructura y se pierden los guiones que ya tienes. ¿Seguir?')) return; estructura(); } }, hayEstr ? 'Reescribir la estructura' : { serie: 'Escribir la biblia y los capítulos', peli: 'Escribir el tratamiento y los actos', short: 'Proponer tres ganchos' }[H.tipo]),
      hayEstr ? h('div', null,
        h('p.note', 'La historia en una frase'), area(H, 'logline', '', 50),
        H.tipo === 'short' ? null : h('p.note', 'El mundo y sus reglas'), H.tipo === 'short' ? null : area(H, 'mundo', '', 60),
        h('p.note', 'Personajes (el aspecto va en inglés: es lo que lee el modelo de imagen). En el rodaje puedes cambiarlos por los de tu reparto guardado, con su imagen. Las frases del guion las dicen ellos en el plano, con voz.'),
        ...H.personajes.map((c, k) => h('div.hpj', h('div', { style: { display: 'flex', gap: '8px' } }, h('input.inp', { type: 'text', value: c.name, placeholder: 'Nombre', style: { margin: '0', flex: 1 }, oninput: (e) => { c.name = e.target.value; guarda(); } }), h('button.link.warn', { onclick: () => { H.personajes.splice(k, 1); guarda(); repinta(); } }, 'Quitar')), area(c, 'rol', 'Quién es y qué quiere', 44), area(c, 'look', 'Aspecto en inglés: adult woman, 30s, short black hair…', 44))),
        h('button.link', { onclick: () => { H.personajes.push({ name: '', rol: '', look: '' }); guarda(); repinta(); } }, '+ Añadir personaje')) : null,

      hayEstr ? paso(5, 'Guion y rodaje', H.partes.every((p) => p.guion.trim())) : null,
      ...H.partes.map((p, i) => {
        const r = p.pid ? rodaje(p.pid) : null;
        return h('div.hparte', null,
          h('div.hparte-h', h('b', `${t.parte} ${i + 1}`), h('input', { type: 'text', value: p.titulo, 'aria-label': 'Título', oninput: (e) => { p.titulo = e.target.value; guarda(); } }),
            r ? h('em', r.final ? 'Rodado' : r.hechos ? `${r.hechos} de ${r.total} planos` : 'En rodaje') : null),
          p.original ? h('small', { style: { display: 'block', opacity: 0.75, margin: '2px 0 4px' } }, `📄 Del guion original: ${p.escenas || 'varias'} escena${p.escenas === 1 ? '' : 's'}. Se adapta de ahí.`) : null,
          area(p, 'sinopsis', 'Qué pasa', 64),
          h('div', { style: { display: 'grid', gridTemplateColumns: '1fr 1fr', gap: '8px' } }, h('label', h('small', 'Giro'), area(p, 'giro', 'Sin giro', 44)), h('label', h('small', H.tipo === 'short' ? 'Remate' : 'Final en alto'), area(p, 'final', '', 44))),
          p.guion ? area(p, 'guion', '', 220) : null,
          h('div', { style: { display: 'flex', gap: '8px', flexWrap: 'wrap' } },
            h('button.btn.ghost', { disabled: w, style: { flex: 1, margin: '4px 0 0' }, onclick: () => { if (p.guion.trim() && !confirm('¿Reescribir este guion? Se pierde el actual.')) return; guion(i); } }, p.guion ? 'Reescribir guion' : 'Escribir guion'),
            h('button.btn', { disabled: w, style: { flex: 1, margin: '4px 0 0', ...(p.guion && !r ? { background: 'var(--calima)' } : {}) }, onclick: () => aRodar(i) }, r ? 'Abrir rodaje' : 'Rodar')));
      }),
      (() => {      // con dos o más partes ya montadas, se pueden juntar en un solo vídeo
        const listas = H.tipo === 'short' ? [] : H.partes.filter((p) => p.pid && rodaje(p.pid)?.final).map((p) => p.pid);
        if (listas.length < 2 || !unir) return null;
        return h('button.btn', { disabled: w, style: { width: '100%', margin: '12px 0 0', background: 'var(--calima)' }, onclick: () => trabaja(`Uniendo ${listas.length} ${t.partes} en un solo vídeo…`, async () => { if (await unir(listas, H.titulo || t.nombre)) toast('Hecho: el vídeo completo está en la galería.', 6000); }) },
          listas.length === H.partes.length ? `Unir ${H.tipo === 'serie' ? 'la serie' : 'la película'} entera en un vídeo` : `Unir ${listas.length === 2 ? 'los dos' : 'los ' + listas.length} ${t.partes} ya rodados en un vídeo`);
      })(),
      hayEstr ? h('div', { style: { display: 'flex', gap: '8px', margin: '10px 0 30px' } },
        h('button.btn.ghost', { disabled: w, style: { flex: 1, margin: 0 }, onclick: async () => { for (let i = 0; i < H.partes.length; i++) if (!H.partes[i].guion.trim()) { await guion(i); if (!H.partes[i].guion.trim()) break; } } }, 'Escribir los guiones que faltan'),
        h('button.btn.ghost', { style: { flex: 1, margin: 0 }, onclick: bajaGuiones }, 'Descargar guiones')) : null,
      hayEstr ? h('button.row', { disabled: w, style: { margin: '-20px 0 30px' }, onclick: () => { H.pulir = H.pulir === false; guarda(); repinta(); } }, h('span', 'Pulido de guionista', h('small', 'Cada guion pasa por una segunda lectura con el modelo de texto grande: más conflicto, subtexto y mejores imágenes. Tarda un poco más.')), h('em', H.pulir !== false ? 'Sí' : 'No')) : h('p.note', { style: { margin: '10px 0 30px' } }, `Cuando tengas la estructura, aquí salen ${t.partes === 'propuestas' ? 'las propuestas' : 'los ' + t.partes} para escribir su guion y rodarlos uno a uno.`));
  }

  function paint(el, tipo) {
    body = el; tipoVista = tipo;
    if (H && H.tipo !== tipo) H = null;
    const y = el.scrollTop;
    if (H) editor(el); else portada(el, tipo);
    el.scrollTop = y;
  }
  /** Crea una producción ya rellena (por ejemplo, a partir de un cómic) y la deja abierta. */
  const importa = (d) => { H = Object.assign(nueva(d.tipo), d, { n: Math.max(TIPOS[d.tipo].nMin, Math.min(TIPOS[d.tipo].nMax, d.partes.length)) }); guarda(); return H.id; };
  /** Lo que el asistente ve y puede cambiar en la producción abierta. */
  function ia() {
    if (!H) return null;
    const t = T();
    const campos = { titulo: { valor: H.titulo }, idea: { valor: H.idea }, genero: { valor: H.genero, opciones: GENEROS.map((g) => g[0]) }, genero2: { valor: H.genero2, opciones: ['', ...GENEROS.map((g) => g[0])] },
      tono: { valor: H.tono, opciones: TONOS }, giros: { valor: H.giros, tipo: 'number 0-5' }, inspira: { valor: H.inspira }, estilo: { valor: H.look, opciones: LOOKS }, duracion: { valor: H.dur, opciones: t.durs.map((d) => String(d[0])) } };
    H.partes.slice(0, 8).forEach((p, i) => { campos[`parte${i + 1}`] = { valor: p.sinopsis, tipo: `synopsis of ${t.parte.toLowerCase()} ${i + 1}, in Spanish` }; campos[`giro${i + 1}`] = { valor: p.giro, tipo: 'its twist, in Spanish, or empty' }; });
    return { nombre: `${t.nombre} «${H.titulo || 'sin título'}»`, resumen: [H.logline, H.mundo, ...H.partes.map((p, i) => `${t.parte} ${i + 1} "${p.titulo}": ${p.sinopsis}${p.giro ? ' Twist: ' + p.giro : ''}`)].filter(Boolean).join('\n') || 'Only the sheet is filled in.', campos,
      aplica(k) {
        if (busy) return toast('Espera a que termine lo que está escribiendo.');
        if (k.titulo != null) H.titulo = String(k.titulo).slice(0, 60);
        if (k.idea != null) H.idea = String(k.idea).slice(0, 1500);
        if (k.genero != null && gen(k.genero)) H.genero = k.genero;
        if (k.genero2 != null && (k.genero2 === '' || gen(k.genero2)) && k.genero2 !== H.genero) H.genero2 = k.genero2;
        if (k.tono != null && TONOS.includes(k.tono)) H.tono = k.tono;
        if (k.giros != null && Number.isFinite(+k.giros)) H.giros = Math.max(0, Math.min(5, Math.round(+k.giros)));
        if (k.inspira != null) H.inspira = String(k.inspira).slice(0, 200);
        if (k.estilo != null && LOOKS.includes(k.estilo)) H.look = k.estilo;
        if (k.duracion != null && t.durs.some((d) => d[0] === +k.duracion)) H.dur = +k.duracion;
        H.partes.forEach((p, i) => { if (k[`parte${i + 1}`] != null) p.sinopsis = String(k[`parte${i + 1}`]); if (k[`giro${i + 1}`] != null) p.giro = String(k[`giro${i + 1}`]); });
        guarda(); repinta();
      } };
  }
  return { paint, ia, importa, abrir: (id) => { const x = todas()[id]; if (x) H = x; return x?.tipo; } };
}
