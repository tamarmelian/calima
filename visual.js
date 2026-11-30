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
  noir: G('#000', '#6c757d'), cartoon: G('#ff9f1c', '#2ec4b6'), underground: G('#6b705c', '#b5838d'), 'novela grafica': G('#264653', '#e9c46a'), 'cuento ilustrado': G('#ffd6a5', '#caffbf', '#bde0fe'),
};
const ICONOS = {
  accion: '💥', 'ciencia ficcion': '🚀', drama: '🎭', thriller: '🕶️', comedia: '😂', telenovela: '💔', romance: '❤️', fantasia: '🐉', policiaco: '🕵️', 'falso documental': '🎥',
  serio: '🧐', oscuro: '🌑', ligero: '🪶', epico: '⚔️', intimo: '🕯️', gamberro: '🤘', poetico: '🌙', crudo: '🥩',
};
const MODOS = { videoclip: '🎵', serie: '📺', pelicula: '🎬', short: '📱', 'video suelto': '✨', podcast: '🎙️' };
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
      if (genero ? ico : !MUESTRAS[k] && ico) { i.className = 'vi-em'; i.textContent = ico; }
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
