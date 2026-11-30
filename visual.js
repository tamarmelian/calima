// Calima: la parte visual de los botones. Cada estilo lleva su muestra de color, y cada género y cada apartado de vídeo su icono,
// para elegir de un vistazo sin leer. Se aplica solo a cualquier botón que aparezca en pantalla, esté donde esté.
const G = (a, b, c) => (c ? `linear-gradient(135deg, ${a}, ${b}, ${c})` : `linear-gradient(135deg, ${a}, ${b})`);
const MUESTRAS = {
  libre: 'conic-gradient(#ff5d5d, #ffd166, #06d6a0, #4cc9f0, #b388ff, #ff5d5d)', foto: G('#b7c9d3', '#4f5d66'), retrato: G('#f0c2a8', '#7a4e3b'), moda: G('#f6f0f4', '#c9a0dc', '#3a2c40'),
  cine: G('#0f4c5c', '#e36414'), analogico: G('#e2b872', '#6b4f2a'), flash: G('#ffffff', '#1a1a1a'), 'blanco y negro': 'linear-gradient(135deg, #fff 50%, #000 50%)', neon: G('#ff2bd6', '#00e5ff'),
  anime: G('#ffb3c6', '#8ecae6'), ilustracion: G('#f4a261', '#2a9d8f'), oleo: G('#7f4f24', '#dda15e', '#283618'), acuarela: G('#a8dadc', '#f1faee', '#ffc8dd'), comic: G('#ffd60a', '#e63946', '#1d3557'),
  '3d': G('#7b2ff7', '#f107a3'), 'fantasia oscura': G('#10002b', '#7b2cbf', '#e0aaff'), 'pixel art': 'repeating-conic-gradient(#3ddc97 0 25%, #1b4332 0 50%) 0 0 / 8px 8px', 'asset cenital': G('#606c38', '#dda15e'),
  'glamour (adultos)': G('#ff006e', '#ffbe0b'), terror: G('#000000', '#7f1d1d'), plastilina: G('#ff9f1c', '#e71d36', '#2ec4b6'), pop: G('#ff4d6d', '#ffe66d', '#4ecdc4'), 'foto realista': G('#cfd8dc', '#607d8b'),
  'anos 80': G('#ff6ec7', '#7873f5', '#2de2e6'), 'animacion 3d': G('#4cc9f0', '#f72585'), cyberpunk: G('#f5d300', '#ff0090', '#00f0ff'), 'terror gotico': G('#1b1b1b', '#5a189a', '#9d0208'),
  western: G('#c2703d', '#f2cc8f', '#3d2c1e'), documental: G('#8d99ae', '#2b2d42'), onirico: G('#cdb4db', '#a2d2ff', '#ffafcc'), urbano: G('#4a4e69', '#f77f00'), tropical: G('#06d6a0', '#ffd166', '#ef476f'),
  'comic americano': G('#ffd60a', '#e63946', '#1d3557'), manga: 'repeating-linear-gradient(45deg, #fff 0 4px, #111 4px 8px)', 'anime a color': G('#ffb3c6', '#8ecae6', '#ffd6a5'), 'linea clara': G('#f7d154', '#3d8bfd'),
  'anime de accion': G('#ff3c38', '#ffb703', '#023047'), 'anime anos 90': G('#f4a6c0', '#6a4c93', '#ffd166'), 'anime pastoral': G('#b7e4c7', '#74c0fc', '#fff3b0'), 'anime oscuro': G('#0b090a', '#660708', '#b1a7a6'),
  chibi: G('#ffc8dd', '#bde0fe', '#fff1a8'), rotoscopia: G('#3a86ff', '#ffbe0b', '#fb5607'), 'papel recortado': G('#f8edeb', '#fcd5ce', '#d8e2dc'), fieltro: G('#bc6c25', '#606c38', '#fefae0'), 'low poly': 'conic-gradient(from 45deg, #2a9d8f, #e9c46a, #f4a261, #e76f51, #2a9d8f)',
  'tinta china': G('#f8f9fa', '#212529'), tiza: G('#2f3e46', '#cad2c5'), 'dibujo anos 30': 'repeating-radial-gradient(circle, #f5f0e1 0 3px, #2b2b2b 3px 5px)', collage: 'conic-gradient(#e63946 0 25%, #f1faee 0 50%, #457b9d 0 75%, #ffd166 0)', vaporwave: G('#ff71ce', '#01cdfe', '#b967ff'), 'boceto a lapiz': G('#f1f3f5', '#868e96'),
  'cine negro': G('#000', '#adb5bd'), 'super 8': G('#e9c46a', '#bc6c25', '#3d2c1e'), 'analogico 35 mm': G('#d4a373', '#588157', '#344e41'), 'hora dorada': G('#ffb703', '#fb8500', '#6a040f'), 'simetrico pastel': G('#ffc8dd', '#fdf0d5', '#a2d2ff'),
  'camara encontrada': G('#1b4332', '#081c15', '#52b788'), 'ciencia ficcion retro': G('#e76f51', '#264653', '#e9c46a'), 'fantasia epica': G('#3a0ca3', '#f9c74f', '#2d6a4f'), 'videoclip 2000': G('#f8f9fa', '#00b4d8', '#ff006e'), giallo: G('#d00000', '#03045e', '#ffba08'),
  'dron epico': G('#90e0ef', '#588157', '#f4a261'), miniatura: G('#80ed99', '#ffd166', '#ef476f'), 'stop motion': G('#a47148', '#e6ccb2', '#6f1d1b'), 'glitch digital': 'linear-gradient(90deg, #ff0054 0 33%, #00f5d4 33% 66%, #3a0ca3 66%)', vidriera: 'conic-gradient(#d00000, #ffba08, #3f88c5, #136f63, #d00000)', 'grabado antiguo': 'repeating-linear-gradient(45deg, #f1e3c6 0 3px, #3d2c1e 3px 4px)',
  noir: G('#000', '#6c757d'), cartoon: G('#ff9f1c', '#2ec4b6'), underground: G('#6b705c', '#b5838d'), 'novela grafica': G('#264653', '#e9c46a'), 'cuento ilustrado': G('#ffd6a5', '#caffbf', '#bde0fe'),
  'cinematografico': G('#1d3557', '#e76f51', '#0b090a'), 'pop art': G('#ffbe0b', '#ff006e', '#3a86ff'), 'dibujos animados': G('#ffd166', '#06d6a0', '#118ab2'), 'cartoon cuqui': G('#ffc8dd', '#bde0fe', '#cdb4db'), 'garabato': G('#ffffff', '#adb5bd', '#ff595e'), 'libro para colorear': 'repeating-linear-gradient(45deg, #fff 0 6px, #111 6px 7px)', 'isometrico': G('#a2d2ff', '#ffafcc', '#caf0f8'), 'impresionista': G('#90be6d', '#f9c74f', '#577590'), 'puntillismo': 'radial-gradient(#f94144 25%, transparent 26%) 0 0 / 6px 6px, radial-gradient(#277da1 25%, #f9c74f 26%) 3px 3px / 6px 6px', 'anime acuarela': G('#bde0fe', '#ffc8dd', '#fefae0'), 'globo de helio': 'radial-gradient(circle at 35% 30%, #fff 0 8%, #ff4d6d 9% 60%, #c9184a 100%)', 'origami': 'linear-gradient(135deg, #f8f9fa 0 50%, #e9ecef 50% 75%, #ff8fab 75%)', 'ganchillo': G('#f4a261', '#e9c46a', '#2a9d8f'), 'juguetes de vinilo': G('#ff70a6', '#70d6ff', '#ffd670'), 'bloques de juguete': 'radial-gradient(#ffd60a 30%, #e63946 31%) 0 0 / 10px 10px', 'cristal': G('#e0fbfc', '#98c1d9', '#3d5a80'), 'ukiyo-e': G('#f1e3c8', '#2b5876', '#c1121f'), 'art deco': 'repeating-linear-gradient(90deg, #111 0 6px, #d4af37 6px 9px)', 'art nouveau': G('#ccd5ae', '#d4a373', '#606c38'), 'steampunk': G('#b08968', '#7f5539', '#ddb892'), 'synthwave': G('#240046', '#ff00a0', '#ffbe0b'), 'videojuego ps1': 'repeating-conic-gradient(#6c757d 0 25%, #343a40 0 50%) 0 0 / 6px 6px', 'tecnicolor': G('#d00000', '#ffba08', '#3f88c5'), 'cine mudo': 'radial-gradient(circle, #e6ccb2 0 45%, #3b2f2f 75%)', 'anos 70': G('#dda15e', '#bc6c25', '#606c38'), 'sombras chinescas': 'radial-gradient(circle at 50% 60%, #000 0 25%, #f77f00 26%, #d62828 100%)', 'cartel': G('#e63946', '#f1faee', '#1d3557'), 'hentai (adultos)': G('#ff4d6d', '#7209b7', '#f72585'), 'pixel moderno': 'repeating-conic-gradient(#ff006e 0 25%, #3a86ff 0 50%) 0 0 / 8px 8px', 'game boy': 'repeating-conic-gradient(#8bac0f 0 25%, #306230 0 50%) 0 0 / 8px 8px',
};
const ICONOS = {
  accion: '💥', 'ciencia ficcion': '🚀', drama: '🎭', thriller: '🕶️', comedia: '😂', telenovela: '💔', romance: '❤️', fantasia: '🐉', policiaco: '🕵️', 'falso documental': '🎥',
  serio: '🧐', oscuro: '🌑', ligero: '🪶', epico: '⚔️', intimo: '🕯️', gamberro: '🤘', poetico: '🌙', crudo: '🥩',
};
const MODOS = { videoclip: '🎵', serie: '📺', pelicula: '🎬', short: '📱', 'video suelto': '✨', podcast: '🎙️' };
// Miniaturas reales: una hoja con una imagen pequeña por estilo, hecha en la gráfica. Si está, sustituye a la muestra de color.
let hoja = null;
const clave = (t) => norma(t).replace(/[^a-z0-9]+/g, '-').replace(/^-|-$/g, '');
function ponHoja(m) {
  if (!m || !m.sheet || !Array.isArray(m.keys) || !m.keys.length) return;
  const cols = m.cols || 10; const rows = Math.ceil(m.keys.length / cols);
  hoja = { keys: m.keys, cols, rows };
  let st = document.getElementById('vi-hoja');
  if (!st) { st = document.createElement('style'); st.id = 'vi-hoja'; document.head.append(st); }
  st.textContent = `.vi-sw.real { background-image: url(data:image/jpeg;base64,${m.sheet}) !important; background-size: ${cols * 100}% ${rows * 100}%; }`;
  for (const b of document.querySelectorAll('[data-v]')) { b.querySelectorAll(':scope > .vi-sw, :scope > .vi-em, :scope > .vi-ic').forEach((x) => x.remove()); delete b.dataset.v; }
  decora(document.body);
}
/** Trae la hoja de miniaturas: de lo guardado en el dispositivo o, la primera vez, de la gráfica (un trabajo de un par de segundos). */
export async function cargaMuestras({ runJob, store, server, version }) {
  try {
    const g = store.get('muestras', null);
    if (g && g.sheet && g.v === version && Date.now() - (g.t || 0) < 7 * 86400000) { if (!hoja) ponHoja(g); return; }      // se refresca una vez por semana y con cada versión nueva (estilos nuevos)
    if (g && g.sheet && !hoja) ponHoja(g);
    if ((server || 0) < 37 || cargaMuestras.pidiendo) return;
    cargaMuestras.pidiendo = true;
    const out = await runJob({ op: 'muestras' }, 5 * 60000);
    if (out && out.sheet && out.keys && out.keys.length) { const m = { v: version, t: Date.now(), keys: out.keys, cols: out.cols, sheet: out.sheet }; try { store.set('muestras', m); } catch { /* sin sitio: se pedirá otra vez */ } ponHoja(m); }
  } catch { /* sin miniaturas se quedan las muestras de color */ }
  cargaMuestras.pidiendo = false;
}
const norma = (t) => String(t || '').toLowerCase().normalize('NFD').replace(/[̀-ͯ]/g, '').trim();

function decora(root) {
  for (const b of root.querySelectorAll('.chip:not([data-v]), .modos button:not([data-v])')) {
    b.dataset.v = '1';
    const modo = b.parentElement && b.parentElement.classList.contains('modos');
    const k = norma(modo ? (b.querySelector('b') || b).textContent : b.textContent);
    const i = document.createElement('i');
    if (modo && MODOS[k]) { i.className = 'vi-ic'; i.textContent = MODOS[k]; }
    else if (modo) continue;
    else {
      const genero = !!b.closest('.hgen');      // en la lista de géneros, «Terror» o «Western» son géneros, no estilos de imagen
      const ico = ICONOS[k] || (genero ? { terror: '👻', western: '🤠' }[k] : '');
      if (genero ? ico : !MUESTRAS[k] && !(hoja && hoja.keys.indexOf(clave(k)) >= 0) && ico) { i.className = 'vi-em'; i.textContent = ico; }
      else if (!genero && hoja && hoja.keys.indexOf(clave(k)) >= 0) {
        const n = hoja.keys.indexOf(clave(k)); i.className = 'vi-sw real';
        i.style.backgroundPosition = `${hoja.cols > 1 ? (n % hoja.cols) * 100 / (hoja.cols - 1) : 0}% ${hoja.rows > 1 ? Math.floor(n / hoja.cols) * 100 / (hoja.rows - 1) : 0}%`;
      }
      else if (!genero && MUESTRAS[k]) { i.className = 'vi-sw'; i.style.background = MUESTRAS[k]; }
      else continue;
    }
    b.prepend(i);
  }
}

export function initVisual() {
  let pend = false;
  const run = () => { pend = false; decora(document.body); };
  new MutationObserver(() => { if (!pend) { pend = true; requestAnimationFrame(run); } }).observe(document.body, { childList: true, subtree: true });
  run();
}
