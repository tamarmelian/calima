// Calima: apartado Vídeo. Un videoclip se hace por planos de unos 5 segundos: cada plano es un trabajo
// (imagen fija + animación con Wan 2.2) que deja su clip en una carpeta del volumen. Al final la gráfica
// une los planos con la canción y el resultado baja a trozos a este dispositivo.
import { $, h, toast, store, gallery, trozos, makeThumb, toJpeg, fitImage, saveFiles, loadBitmap, plegar, sleep } from './core.js';
import { sizeFor } from './data.js';
import { caps, short, runJob, runJobRapido, rp, uploadRef, explain, loadCaps, notaGpu, apuntaGasto, pasaTope, precioSeg } from './runpod.js';
import { llmGraph, parseJson, COMIC_STYLES } from './comic.js';
import { initHistorias, TIPOS, GENEROS } from './historias.js';
import * as voces from './voces.js';
import * as cerebro from './cerebro.js';
import { gustosTexto } from './asistente.js';

const FPS = 16;
const FRAMES = 81;                 // 5 s largos por plano
const SHOT = FRAMES / FPS;
const CHUNK = 3_000_000;
const BAJADA = 4_500_000;         // trozo de bajada: el máximo que da el servidor (6 MB en base64, lejos del límite de 20 MB de runsync)
const SIZES = { '16:9': [832, 480], '9:16': [480, 832], '1:1': [624, 624] };
const KINDS = [
  { id: 'historia', name: 'Historia', hint: 'un cortometraje que cuenta lo que dice la canción' },
  { id: 'actuacion', name: 'Actuación', hint: 'el artista interpretando la canción en distintos sitios' },
  { id: 'mixto', name: 'Mixto', hint: 'alterna actuación del artista con escenas de la historia' },
  { id: 'visual', name: 'Visual', hint: 'imágenes y ambientes, sin trama' },
  { id: 'anuncio', name: 'Anuncio', hint: 'un anuncio: gancho en el primer plano, el producto o el artista como protagonista y cierre con llamada a la acción', en: 'a commercial: a hook in the first shot, the product or artist as the hero, benefits shown visually and never explained with text, a strong clean final shot that leaves room for the call to action' },
  { id: 'short', name: 'Short', hint: 'un short para redes: engancha en los dos primeros segundos, cortes rápidos y una sola idea', en: 'a short for social media: a scroll-stopping first two seconds, fast cuts, one clear idea, bold close framings that read on a phone, a last image that loops back to the first' },
  { id: 'canvas', name: 'Canvas de Spotify', hint: 'un bucle vertical de 8 segundos para el Canvas de Spotify: una sola imagen hipnótica en movimiento, sin cortes, sin nadie cantando y sin texto', en: 'a seamless 8 second vertical loop for a Spotify Canvas: ONE hypnotic image with continuous gentle motion that can repeat forever (drifting smoke, slow orbit, flowing fabric, pulsing light), the same subject and place in every shot, no cuts in the action, nobody singing or talking, no text' },
  { id: 'promo', name: 'Promo', hint: 'un adelanto de lanzamiento: ambiente, el artista, tensión que sube y un plano final para el título', en: 'a teaser for a release: mood pieces, glimpses of the artist, rising tension, and a final hero shot with empty space for the title' },
  { id: 'corto', name: 'Cortometraje', hint: 'un corto con planteamiento, giro y cierre; los personajes hablan poco y la imagen cuenta la historia', en: 'a short film with a clear setup, a turn and a closing image; visual storytelling first, consistent characters and locations, cinematic coverage with establishing shots, mediums and close-ups' },
  { id: 'serie', name: 'Capítulo de serie', hint: 'una escena o capítulo de serie: mismos personajes y decorados, tensión que crece y un final que deja con ganas', en: 'an episode scene of a TV series: recurring characters in recurring sets, rising tension, shot-reverse-shot coverage of conversations, ending on a cliffhanger' },
  { id: 'drama', name: 'Telenovela / drama', hint: 'drama de personajes: miradas, reproches, secretos y primeros planos intensos', en: 'a melodrama scene: intense close-ups, charged looks, confrontations and revelations between the characters, warm interior lighting' },
  { id: 'trailer', name: 'Tráiler de película', hint: 'un tráiler: los mejores momentos de una película que no existe, ritmo creciente y un último plano potente', en: 'a movie trailer: the best moments of a feature film, escalating pace, big establishing shots, action beats and a striking final image' },
];
// Lenguaje de cámara: lo elige el director (o tú en cada plano) y se traduce a lo que entiende el modelo de vídeo.
const PLANOS = [['', 'Como diga el guion', ''], ['general', 'Plano general', 'wide establishing shot'], ['entero', 'Plano entero', 'full body shot'], ['medio', 'Plano medio', 'medium shot from the waist up'],
  ['primer', 'Primer plano', 'close-up of the face'], ['detalle', 'Plano detalle', 'extreme close-up detail shot'], ['hombro', 'Sobre el hombro', 'over-the-shoulder shot'],
  ['contrapicado', 'Contrapicado', 'low angle shot looking up at the subject'], ['picado', 'Picado', 'high angle shot looking down at the subject'], ['aereo', 'Aéreo', 'aerial view from high above'],
  ['subjetivo', 'Subjetivo', 'first person point of view shot'], ['holandes', 'Holandés', 'dutch angle with tilted horizon']];
const CAMARAS = [['', 'Como diga el guion', ''], ['fija', 'Cámara fija', 'static locked-off camera'], ['acercar', 'Acercarse', 'slow dolly push in towards the subject'], ['alejar', 'Alejarse', 'slow dolly pull back revealing the scene'],
  ['pan_izq', 'Panorámica a la izquierda', 'the camera pans left'], ['pan_der', 'Panorámica a la derecha', 'the camera pans right'], ['tilt_arriba', 'Subir la mirada', 'the camera tilts up'], ['tilt_abajo', 'Bajar la mirada', 'the camera tilts down'],
  ['orbita', 'Órbita', 'the camera orbits around the subject'], ['travelling', 'Travelling', 'tracking shot following the subject'], ['mano', 'Cámara en mano', 'handheld camera with natural shake'],
  ['grua', 'Grúa', 'crane shot rising up'], ['dron', 'Dron', 'drone flying forward over the scene'], ['barrido', 'Barrido', 'fast whip pan'], ['vertigo', 'Vértigo', 'dolly zoom with the background stretching'], ['zoom', 'Zoom rápido', 'fast crash zoom in'],
  ['truck_izq', 'Lateral a la izquierda', 'the camera trucks sideways to the left, parallel to the subject'], ['truck_der', 'Lateral a la derecha', 'the camera trucks sideways to the right, parallel to the subject'],
  ['grua_baja', 'Grúa bajando', 'crane shot descending from above down to eye level'], ['arco', 'Arco', 'the camera arcs halfway around the subject'],
  ['pov', 'Subjetivo', 'first person point of view shot through the eyes of the character'], ['enfoque', 'Cambio de foco', 'rack focus from the foreground to the subject behind'],
  ['bala', 'Tiempo bala', 'bullet time, the action freezes while the camera circles around it'], ['aereo', 'Alejamiento aéreo', 'aerial pullback rising up and away to reveal the whole landscape'],
  ['snorricam', 'Snorricam', 'snorricam rig, the camera is fixed to the character body, the face stays centered while the world moves around'], ['zoom_lento', 'Zoom lento', 'very slow zoom in towards the subject']];
const vocab = (list) => Object.fromEntries(list.filter((x) => x[0]).map((x) => [x[0], x[2]]));
const LOOKS = ['Cine', 'Neón', 'Plastilina', 'Pop', 'Anime', 'Foto realista', 'Blanco y negro', 'Años 80', 'Animación 3D', 'Cómic', 'Acuarela', 'Cyberpunk', 'Terror gótico', 'Western', 'Documental', 'Onírico', 'Urbano', 'Tropical',
  'Anime de acción', 'Anime años 90', 'Anime pastoral', 'Anime oscuro', 'Chibi', 'Manga', 'Rotoscopia', 'Papel recortado', 'Fieltro', 'Pixel art', 'Low poly', 'Tinta china', 'Tiza', 'Dibujo años 30', 'Óleo', 'Collage', 'Vaporwave', 'Boceto a lápiz',
  'Cine negro', 'Super 8', 'Analógico 35 mm', 'Hora dorada', 'Simétrico pastel', 'Cámara encontrada', 'Ciencia ficción retro', 'Fantasía épica', 'Dark fantasy 1984', 'Videoclip 2000', 'Giallo', 'Dron épico', 'Miniatura', 'Stop motion', 'Glitch digital', 'Vidriera', 'Grabado antiguo',
  'Cinematográfico', 'Pop art', 'Dibujos animados', 'Cartoon cuqui', 'Garabato', 'Libro para colorear', 'Isométrico', 'Impresionista', 'Puntillismo', 'Anime acuarela', 'Globo de helio', 'Origami', 'Ganchillo', 'Juguetes de vinilo', 'Bloques de juguete', 'Cristal', 'Ukiyo-e', 'Art déco', 'Art nouveau', 'Steampunk', 'Synthwave', 'Videojuego PS1', 'Tecnicolor', 'Cine mudo', 'Años 70', 'Sombras chinescas', 'Cartel', 'Pixel moderno', 'Game Boy'];
const LOOK_EN = {
  Cine: 'cinematic film still, anamorphic lens, dramatic lighting, shallow depth of field, film grain',
  'Neón': 'neon noir, glowing neon signs, wet streets, magenta and cyan light, night',
  Plastilina: 'claymation, stop motion, plasticine figures, handmade miniature set, soft studio light',
  Pop: 'bold pop art colors, glossy fashion editorial, flat colored backdrops, playful',
  Anime: 'anime style, cel shading, detailed background art, expressive',
  'Foto realista': 'photorealistic, natural light, 35mm photo, true to life skin and textures',
  'Blanco y negro': 'black and white, high contrast, classic film photography',
  'Años 80': '1980s aesthetic, VHS look, retro fashion, synthwave colors',
  'Animación 3D': '3D animated feature film look, stylized characters, soft global illumination, vivid colors',
  'Cómic': 'comic book illustration, bold ink outlines, halftone shading, dynamic composition',
  Acuarela: 'watercolor painting, soft washes of color, visible paper texture, delicate',
  Cyberpunk: 'cyberpunk city, holograms, rain, dense futuristic architecture, teal and orange glow',
  'Terror gótico': 'gothic horror, fog, candlelight, deep shadows, desaturated colors, eerie mood',
  Western: 'western film, dusty desert town, harsh daylight, wide landscapes, warm earth tones',
  Documental: 'documentary footage, handheld camera, available light, candid and raw',
  'Onírico': 'dreamlike, soft glow, pastel haze, floating particles, surreal atmosphere',
  Urbano: 'urban street style, graffiti walls, concrete, wide angle lens, golden hour haze, hip hop video look',
  Tropical: 'tropical island, volcanic landscape, turquoise sea, palm trees, warm saturated colors',
  'Anime de acción': 'action anime, dynamic poses, speed lines, dramatic rim light, sharp cel shading, vivid colors',
  'Anime años 90': '1990s cel animation, slightly grainy film look, soft muted colors, hand painted backgrounds, retro anime',
  'Anime pastoral': 'hand-painted anime film, lush watercolor countryside backgrounds, gentle light, soft colors, calm and nostalgic',
  'Anime oscuro': 'dark seinen anime, heavy shadows, muted palette, gritty detailed linework, moody atmosphere',
  Chibi: 'chibi style, tiny bodies with big heads, cute simple shapes, pastel colors, kawaii',
  Manga: 'black and white manga page art, screentone shading, bold ink lines, dramatic contrast',
  Rotoscopia: 'rotoscoped animation, traced live action, flat shifting colors, wobbly outlines',
  'Papel recortado': 'paper cutout stop motion, layered colored paper, visible paper texture and soft shadows, handmade',
  Fieltro: 'needle felted wool puppets, stop motion, fuzzy felt textures, miniature handmade set, cozy light',
  'Pixel art': 'pixel art, 16-bit video game look, limited color palette, crisp square pixels',
  'Low poly': 'low poly 3D, faceted geometric shapes, flat shaded polygons, clean pastel colors',
  'Tinta china': 'ink wash painting animation, black ink brush strokes on rice paper, flowing and minimal',
  Tiza: 'chalk drawing animation on a blackboard, dusty white and colored chalk lines, hand drawn',
  'Dibujo años 30': '1930s rubber hose cartoon, black and white, bouncy rounded shapes, old film grain and flicker',
  'Óleo': 'oil painting in motion, thick visible brush strokes, rich textured paint, painterly light',
  Collage: 'surreal cut-and-paste collage animation, vintage magazine photo cutouts, mixed textures, absurd scale',
  Vaporwave: 'vaporwave aesthetic, pink and teal gradients, retro computer graphics, marble statues, glitchy grid horizon',
  'Boceto a lápiz': 'rough pencil sketch animation, graphite lines on paper, visible construction lines, hand drawn',
  'Cine negro': '1940s film noir, black and white, hard low-key lighting, venetian blind shadows, cigarette smoke, wet night streets',
  'Super 8': 'Super 8 home movie footage, heavy film grain, light leaks, soft focus, faded warm colors, 1970s',
  'Analógico 35 mm': 'shot on 35mm Kodak film, natural halation, fine grain, rich skin tones, soft contrast, practical lighting',
  'Hora dorada': 'golden hour backlight, warm rim light, long soft shadows, lens flare, amber and honey tones',
  'Simétrico pastel': 'perfectly symmetrical centered framing, flat pastel color palette, meticulous retro production design, deadpan storybook look',
  'Cámara encontrada': 'found footage, consumer camcorder, shaky handheld, on-camera light, digital noise, night vision moments, raw and unsettling',
  'Ciencia ficción retro': '1970s retro science fiction film, analog control panels, practical miniatures, soft anamorphic flares, muted orange and teal',
  'Fantasía épica': 'epic fantasy film, vast landscapes, volumetric god rays, ornate costumes and armor, painterly matte backgrounds, rich colors',
  'Dark fantasy 1984': 'dark fantasy film from 1984, 35mm anamorphic film still, heavy grain and halation, practical creature effects and animatronics, glass-shot matte backdrops, thick fog and backlit smoke, cold moonlight shafts and warm torchlight, deep teal shadows with amber highlights, gothic ruins and twisted misty forests, weathered armor, capes and robes, soft vintage lens flares, eerie dreamlike mood',
  'Videoclip 2000': 'early 2000s music video, fisheye lens, glossy high-key lighting, chrome and white sets, saturated colors, lens flares',
  Giallo: '1970s Italian giallo thriller, saturated red and blue gel lighting, deep blacks, vintage film grain, stylized and lurid',
  'Dron épico': 'epic aerial cinematography, sweeping wide vistas, tiny figures in huge landscapes, crisp detail, dramatic clouds',
  Miniatura: 'tilt-shift miniature look, tiny toy-like world seen from above, very shallow depth of field, saturated colors',
  'Stop motion': 'handcrafted stop motion puppet animation, real fabric and wood textures, miniature sets, slightly jerky frame by frame motion',
  'Glitch digital': 'datamosh glitch aesthetic, RGB channel split, scan lines, digital compression artifacts, neon accents on dark',
  Vidriera: 'stained glass animation, luminous colored glass pieces with black lead outlines, light shining through',
  'Grabado antiguo': 'antique engraving illustration in motion, fine black crosshatching on aged paper, 19th century etching',
  'Cinematográfico': 'cinematic film still from a big-budget movie, anamorphic widescreen, dramatic volumetric lighting, rich color grading, shallow depth of field, 35mm film grain',
  'Pop art': 'pop art illustration, bold black outlines, Ben-Day halftone dots, flat saturated primary colors, comic print look',
  'Dibujos animados': 'modern 2D cartoon animation, clean bold outlines, flat bright colors, expressive squash and stretch, simple painted cartoon backgrounds',
  'Cartoon cuqui': 'cute cartoon illustration, rounded chubby shapes, big shiny eyes, soft pastel colors, simple clean cartoon background',
  'Garabato': 'hand drawn doodle, loose marker lines on white paper, playful scribbles, minimal flat colors',
  'Libro para colorear': 'coloring book page, clean black line art on white, no shading, no color',
  'Isométrico': 'isometric 3D illustration, diorama cutaway view, clean geometric shapes, soft even lighting, pastel colors',
  'Impresionista': 'impressionist oil painting, loose visible brushstrokes, dappled light, soft broken color',
  'Puntillismo': 'pointillism painting made of tiny dots of pure color, luminous and shimmering',
  'Anime acuarela': 'watercolor anime illustration, soft color washes, delicate linework, pastel light, hand painted backgrounds',
  'Globo de helio': 'everything made of shiny inflated helium balloons, glossy latex balloon textures, balloon art sculptures, bright party colors, soft studio light',
  'Origami': 'origami paper craft world, folded paper characters and sets, crisp creases, soft studio light',
  'Ganchillo': 'crocheted amigurumi yarn figures and sets, visible knitted stitches, cozy handmade look, soft light',
  'Juguetes de vinilo': 'vinyl toy figures, glossy plastic collectible toys, miniature diorama set, studio lighting',
  'Bloques de juguete': 'world built from plastic toy construction bricks, visible studs, bright primary colors, miniature brick set',
  'Cristal': 'everything made of transparent glass, glass sculpture characters and sets, refractions and caustics, studio light',
  'Ukiyo-e': 'ukiyo-e Japanese woodblock print, flat colors, bold outlines, washi paper texture',
  'Art déco': 'art deco illustration, elegant geometric shapes, gold and black, 1920s poster style',
  'Art nouveau': 'art nouveau illustration, flowing organic lines, ornamental floral frames, muted elegant colors',
  'Steampunk': 'steampunk world, brass gears and pipes, Victorian costumes, steam, warm sepia light',
  'Synthwave': 'synthwave digital illustration, retro-futuristic 1980s, neon grid horizon, magenta sunset, chrome',
  'Videojuego PS1': '1990s PlayStation 3D graphics, jagged low poly models, blurry low resolution textures, dithering',
  'Tecnicolor': '1950s Technicolor film, saturated vivid colors, soft glow, classic Hollywood look',
  'Cine mudo': '1920s silent film, black and white with sepia tint, film scratches and flicker, iris vignette',
  'Años 70': '1970s film look, warm faded colors, heavy film grain, retro fashion and decor',
  'Sombras chinescas': 'shadow puppet silhouette animation, flat black cut-out figures against a glowing colored backdrop',
  'Cartel': 'graphic poster illustration, bold flat shapes, limited color palette, striking composition',
  'Pixel moderno': 'modern pixel art, crisp detailed pixels, vibrant limited palette, clean pixel shading, 2D game scene',
  'Game Boy': 'Game Boy camera pixel art photo, four shades of green-grey, chunky low resolution pixels, dithering',
  'Hentai (adultos)': 'adult hentai anime art style, every character a grown adult over 25 with a mature face and body, detailed cel shading, glossy highlights, vivid colors',
};
// El estilo para adultos solo aparece con el contenido adulto activado en Ajustes (y nunca lo elige la IA por su cuenta)
if (store.get('adultos', false)) LOOKS.push('Hentai (adultos)');
const LOOKS_IA = () => LOOKS.filter((l) => !/adultos/i.test(l));
/** Al activar o apagar el contenido adulto desde cualquier pantalla: el estilo para adultos entra o sale de la lista sin recargar. */
export function lookAdultos(v) { const x = 'Hentai (adultos)', i = LOOKS.indexOf(x); if (v && i < 0) LOOKS.push(x); if (!v && i >= 0) LOOKS.splice(i, 1); }
/** LoRA de estilo que instala Calima: archivo, palabra clave de su ficha, fuerza, estilo del proyecto que lo usa (look), nombre corto y en inglés para las mezclas. */
export const ESTILOS_LORA = [
  { rx: /redmond-filmstill/i, trig: 'CINEMATIC, FILM STILL', f: 0.8, look: /^cine$|cinematogr|anal[oó]gico/i, n: 'Cine', en: 'cinematic film still' },
  { rx: /redmond-clay/i, trig: 'Clay animation, Clay', f: 0.9, look: /plastilina|stop motion/i, n: 'Plastilina', en: 'claymation' },
  { rx: /redmond-3drender/i, trig: '3D Render Style, 3DRenderAF', f: 0.8, look: /animaci[oó]n 3d|juguetes de vinilo/i, n: '3D', en: '3d render' },
  { rx: /watercolor-anime/i, trig: 'watercolor anime', f: 0.9, look: /anime acuarela|anime pastoral/i, n: 'Acuarela anime', en: 'watercolor anime illustration' },
  { rx: /storybook-anime/i, trig: 'storybook anime illustration', f: 0.85, look: /cuento/i, n: 'Cuento', en: 'storybook illustration' },
  { rx: /redmond-anime/i, trig: 'Anime, AnimedREDAF', f: 0.85, look: /^anime|hentai/i, n: 'Anime', en: 'anime illustration' },
  { rx: /redmond-cutecartoon/i, trig: 'CuteCartoonAF, Cute Cartoon', f: 0.9, look: /cartoon cuqui|chibi/i, n: 'Cartoon cuqui', en: 'cute cartoon illustration' },
  { rx: /toon-tacular/i, trig: 't00n', f: 0.9, look: /dibujos animados|^cartoon$/i, n: 'Dibujos animados', en: '2D cartoon animation' },
  { rx: /redmond-doodle/i, trig: 'Doodle, DoodleRedm', f: 0.9, look: /garabato/i, n: 'Garabato', en: 'hand drawn doodle' },
  { rx: /redmond-coloringbook/i, trig: 'Coloring Book, ColoringBookAF', f: 0.9, look: /colorear/i, n: 'Para colorear', en: 'coloring book line art' },
  { rx: /redmond-isometric/i, trig: 'ISOMETRIC, ISOMETRICREDM', f: 0.9, look: /isom[eé]trico/i, n: 'Isométrico', en: 'isometric 3d illustration' },
  { rx: /redmond-poster/i, trig: 'POSTER', f: 0.85, look: /cartel/i, n: 'Cartel', en: 'graphic poster illustration' },
  { rx: /redmond-pixelart/i, trig: 'Pixel Art, PixArFK', f: 0.9, look: /pixel moderno/i, n: 'Pixel Redmond', en: 'pixel art' },
  { rx: /2512-pixelart/i, trig: 'Pixel Art', f: 0.9, look: /pixel/i, n: 'Pixel art', en: 'pixel art' },
  { rx: /gameboy-camera/i, trig: 'g4m3b0yc4m3r4, grayscale, pixel photo', f: 0.9, look: /game ?boy/i, n: 'Game Boy', en: 'Game Boy camera pixel art' },
  { rx: /pixel-portrait/i, trig: '', f: 0.8, look: null, n: 'Retrato pixel', en: 'pixel art portrait' },
  { rx: /2512-monet/i, trig: 'Monet Style', f: 0.9, look: /impresionista/i, n: 'Monet', en: 'impressionist painting' },
  { rx: /2512-pointillism/i, trig: 'pointillism painting', f: 0.9, look: /puntillismo/i, n: 'Puntillismo', en: 'pointillism painting' },
  { rx: /sketch-smudge/i, trig: 'Sketch Smudge', f: 0.85, look: /boceto/i, n: 'Boceto', en: 'pencil sketch' },
  { rx: /flymy-realism/i, trig: '', f: 0.8, look: /foto realista|documental/i, n: 'Realismo', en: 'photorealistic' },
  { rx: /sdxl-pixel-art-xl/i, trig: 'pixel art', f: 1, look: null, n: 'Pixel XL', en: 'pixel art' },
  { rx: /sdxl-pixel-art-16bit/i, trig: 'p1x3l16', f: 0.85, look: null, n: 'Pixel 16 bits', en: '16-bit pixel art' },
];
const TRANS = [['', 'Corte'], ['fundido', 'Fundido'], ['negro', 'A negro'], ['destello', 'Destello'], ['deslizar', 'Deslizar'], ['barrido', 'Barrido'], ['zoom', 'Zoom'], ['circulo', 'Círculo'], ['pixel', 'Píxel'], ['disolver', 'Disolver'], ['radial', 'Radial'], ['desenfoque', 'Desenfoque'], ['gris', 'Paso por gris'], ['persiana', 'Persiana'], ['cortina', 'Cortina'], ['diagonal', 'Diagonal'], ['esquina', 'Desde la esquina'], ['aplastar', 'Aplastar'], ['viento', 'Viento'], ['cubrir', 'Cubrir'], ['destapar', 'Destapar'], ['subir', 'Subir y bajar'], ['suave', 'Deslizar suave'], ['distancia', 'Distancia'], ['recorte', 'Recorte'],
  ['estilo', 'Según el estilo'], ['cine', 'Mezcla de cine'], ['videoclip', 'Mezcla de videoclip'], ['dibujo', 'Mezcla de dibujo'], ['mezcla', 'Mezcla de todas']];
const TRANS_VEL = [[0.25, 'Rápida'], [0.45, 'Normal'], [0.8, 'Lenta'], [1.3, 'Muy lenta']];
/** «Según el estilo»: cada familia de estilos lleva las transiciones que le pegan. */
const transDe = (look) => (/anime|chibi|manga|c[oó]mic|pixel|low poly|papel|cartoon|l[ií]nea|dibujo|plastilina|fieltro|stop motion|3d/i.test(look || '') ? 'dibujo' : /ne[oó]n|cyber|vapor|glitch|pop|urbano|videoclip|80/i.test(look || '') ? 'videoclip' : 'cine');
const COLORES = [['', 'Sin tocar'], ['teal', 'Azul y naranja (superproducción)'], ['dorado', 'Dorado'], ['kodak', 'Película Kodak'], ['fuji', 'Película Fuji'], ['noir', 'Cine negro'], ['bleach', 'Lavado (bleach bypass)'], ['technicolor', 'Technicolor'], ['pastel', 'Pastel'], ['desvaido', 'Desvaído'], ['noche', 'Noche americana'], ['matrix', 'Verde digital'], ['sepia', 'Sepia'], ['calido', 'Cálido'], ['frio', 'Frío'], ['vibrante', 'Colores vivos'], ['bn', 'Blanco y negro']];
/** Paleta fija: la misma frase de color y luz va en todos los planos, para que el estilo no baile. */
const PALETAS = [['', 'Libre', ''], ['calida', 'Cálida dorada', 'consistent warm golden color palette, amber highlights, soft brown shadows'], ['fria', 'Fría azulada', 'consistent cold blue color palette, steel blue shadows, pale highlights'], ['teal', 'Azul y naranja', 'consistent teal and orange color palette, teal shadows, warm orange skin tones'], ['pastel', 'Pastel', 'consistent soft pastel color palette, low contrast, airy light'], ['neon', 'Neón', 'consistent magenta and cyan neon color palette, deep dark shadows'], ['tierra', 'Tierra apagada', 'consistent muted earth tone palette, desaturated ochre, olive and brown'], ['mono', 'Un solo color', 'consistent monochromatic color palette, a single dominant hue'], ['contraste', 'Alto contraste', 'consistent high contrast look, deep blacks, bright highlights, bold saturated primaries'],
  ['lluvia_neon', 'Lluvia de neón', 'consistent palette of wet asphalt blacks, magenta and electric blue neon reflections, cold night air'], ['ocre', 'Óleo y ocre', 'consistent palette of ochre, burnt sienna and olive, soft painterly warmth'],
  ['niebla', 'Niebla industrial', 'consistent desaturated palette of steel grey, rust and sodium orange haze'], ['manana', 'Mañana tras la lluvia', 'consistent fresh palette of pale blue, wet green and silver morning light'],
  ['terciopelo', 'Terciopelo rosa', 'consistent palette of dusty pink, velvet burgundy and soft gold'], ['carmesi', 'Ballet carmesí', 'consistent palette of deep crimson, black and ivory, theatrical contrast'],
  ['fresco', 'Fresco desvaído', 'consistent faded palette of chalky terracotta, washed turquoise and bone white'], ['esmeralda', 'Emboscada esmeralda', 'consistent palette of deep emerald greens, black shadows and a single warm accent'],
  ['mediodia', 'Mediodía quieto', 'consistent bleached palette of harsh white noon light, pale sand and sky blue'], ['crepusculo', 'Fábula del crepúsculo', 'consistent dusk palette of violet, peach and deep navy'],
  ['volcan', 'Volcán y salitre', 'consistent palette of black lava rock, rust red earth, white surf and deep Atlantic blue'], ['blanqueado', 'Sin blanqueo', 'consistent bleach bypass look, desaturated colors, silvery highlights, crushed contrast']];
// Muestras para elegir de un vistazo: el color de cine se enseña sobre una escena en miniatura, los efectos con su icono y las paletas con sus colores.
const ESCENA = 'radial-gradient(circle at 68% 30%, #ffe9a8 0 9%, transparent 10%), linear-gradient(180deg, #4f9be0 0 46%, #e9b48a 46% 62%, #2f7d46 62%)';
const COLOR_CSS = { '': '', teal: 'contrast(1.12) saturate(1.15) hue-rotate(-10deg)', dorado: 'sepia(.4) saturate(1.35)', kodak: 'sepia(.2) saturate(1.15) contrast(1.05)', fuji: 'hue-rotate(10deg) saturate(1.05)', noir: 'grayscale(1) contrast(1.45)', bleach: 'saturate(.45) contrast(1.35)', technicolor: 'saturate(1.8) contrast(1.12)', pastel: 'saturate(.7) contrast(.88) brightness(1.1)', desvaido: 'saturate(.75) contrast(.8) brightness(1.06)', noche: 'hue-rotate(-18deg) brightness(.62) saturate(.7)', matrix: 'sepia(.5) hue-rotate(70deg) saturate(.9) contrast(1.1)', sepia: 'sepia(1)', calido: 'sepia(.28) saturate(1.15)', frio: 'hue-rotate(-14deg) saturate(.88)', vibrante: 'saturate(1.5) contrast(1.08)', bn: 'grayscale(1)' };
const FX_ICO = { '': '🚫', cine: '🎞️', grano: '🌫️', vhs: '📼', retro: '📻', bn: '◐', vibrante: '🌈', calido: '🔥', frio: '❄️', sueno: '✨', halo: '💡', neon: '🔮', super8: '🎥', antiguo: '🎩', glitch: '⚡', estela: '💨', espejo: '🪞', scope: '▬', vineta: '⭕', nitido: '🔍' };
const PALETA_CSS = { '': 'conic-gradient(#ff5d5d, #ffd166, #06d6a0, #4cc9f0, #b388ff, #ff5d5d)', calida: 'linear-gradient(135deg, #ffb703, #7f4f24)', fria: 'linear-gradient(135deg, #8ecae6, #023047)', teal: 'linear-gradient(135deg, #0f4c5c, #e36414)', pastel: 'linear-gradient(135deg, #ffc8dd, #bde0fe)', neon: 'linear-gradient(135deg, #ff2bd6, #00e5ff)', tierra: 'linear-gradient(135deg, #a68a64, #582f0e)', mono: 'linear-gradient(135deg, #03045e, #90e0ef)', contraste: 'linear-gradient(135deg, #000 0 40%, #ffd60a 40% 70%, #d00000 70%)',
  lluvia_neon: 'linear-gradient(135deg, #0b0b14, #ff2bd6 55%, #2b6cff)', ocre: 'linear-gradient(135deg, #c8913c, #8a3b12 60%, #6b6b2a)', niebla: 'linear-gradient(135deg, #8a8f94, #8b4513 60%, #ff9f43)',
  manana: 'linear-gradient(135deg, #bcd4e6, #4f7942 60%, #c0c0c0)', terciopelo: 'linear-gradient(135deg, #d8a7b1, #6d1a36 60%, #d4af37)', carmesi: 'linear-gradient(135deg, #9b111e, #000 60%, #fffff0)',
  fresco: 'linear-gradient(135deg, #c96f4a, #7fb7b0 60%, #f1ede4)', esmeralda: 'linear-gradient(135deg, #014421, #000 60%, #e9a23b)', mediodia: 'linear-gradient(135deg, #fffdf5, #e8d8b0 60%, #9ecbf0)',
  crepusculo: 'linear-gradient(135deg, #7b5ea7, #ffb38a 55%, #1b2a49)', volcan: 'linear-gradient(135deg, #111, #8b2e16 45%, #f5f5f5 65%, #0b3d6e)', blanqueado: 'linear-gradient(135deg, #3a3a3a, #c9c9c9 60%, #6b6b5a)' };
/** Tira de muestras que se desliza con el dedo. Tocar una no repinta la pantalla: solo cambia la marca, así la tira no salta al principio. */
function muestras(opts, activas, toca, pinta) {
  const caja = h('div.tira');
  const marca = () => { const on = activas(); [...caja.children].forEach((b) => b.classList.toggle('on', on.includes(b.dataset.v))); };
  caja.append(...opts.map(([v, t]) => { const p = pinta(v); return h('button', { type: 'button', 'data-v': v, title: t, onclick: () => { toca(v); marca(); } }, h('i', p.style ? { style: p.style } : null, p.text || ''), h('span', t)); }));
  marca();
  return caja;
}
const CUERPOS = [['', 'Libre', ''], ['digital', 'Digital de cine', 'shot on a modern digital cinema camera, clean and sharp'], ['35mm', 'Película 35 mm', 'shot on 35mm film, organic film grain, gentle halation'],
  ['16mm', 'Película 16 mm', 'shot on 16mm film, visible grain, softer detail'], ['super8', 'Super 8', 'Super 8 home movie film, heavy grain, faded colors, light leaks'],
  ['dv', 'Videocámara DV', 'early 2000s DV camcorder footage, video look, slightly blown highlights'], ['imax', 'IMAX 65 mm', 'shot on IMAX 65mm film, immense detail, huge dynamic range']];
const LENTES = [['', 'Libre', ''], ['nitida', 'Limpia y nítida', 'clean sharp modern prime lens'], ['anamorfica', 'Anamórfica', 'anamorphic lens, oval bokeh, horizontal lens flares'],
  ['vintage', 'Anamórfica vintage', 'vintage anamorphic lens, soft edges, blue streak flares'], ['calida', 'Vintage cálida', 'warm vintage lens, gentle softness, low contrast'],
  ['halation', 'Halation', 'glowing halation around the highlights, dreamy diffusion filter'], ['angular', 'Gran angular', 'wide angle 24mm lens, deep perspective, straight verticals'], ['tele', 'Teleobjetivo', 'long telephoto lens, compressed background']];
const APERTURAS = [['', 'Libre', ''], ['f14', 'f/1.4 · fondo muy desenfocado', 'shot wide open at f/1.4, very shallow depth of field, creamy bokeh'], ['f4', 'f/4 · equilibrado', 'moderate depth of field at f/4'],
  ['f11', 'f/11 · todo enfocado', 'deep focus at f/11, everything sharp from foreground to background']];
const EPOCAS = [['', 'Actual', ''], ['20s', 'Años 20', 'set in the 1920s'], ['50s', 'Años 50', 'set in the 1950s'], ['70s', 'Años 70', 'set in the 1970s'], ['80s', 'Años 80', 'set in the 1980s'],
  ['90s', 'Años 90', 'set in the late 1990s'], ['futuro', 'Futuro cercano', 'set in the near future'], ['medieval', 'Edad Media', 'set in medieval times']];
const TEMPOS = [['', 'Normal', ''], ['pausado', 'Pausado', 'Tempo: slow and contemplative. Long takes, gentle camera moves, linger on faces, hands and places.'],
  ['nervioso', 'Frenético', 'Tempo: fast and energetic. Strong framing changes from shot to shot, dynamic camera moves, constant action.']];
const fotoDe = (lista, v) => (lista.find((x) => x[0] === (v || '')) || [])[2] || '';
const LUCES = [['', 'Libre', ''], ['suave', 'Suave', 'soft diffused lighting in every shot'], ['dura', 'Dura con sombras', 'hard directional lighting with strong shadows in every shot'], ['contraluz', 'Contraluz', 'backlit with rim light in every shot'], ['noche', 'Nocturna', 'night time, dark sky, low-key lighting, no daylight in every shot'], ['estudio', 'De estudio', 'clean studio lighting in every shot'],
  ['rembrandt', 'Rembrandt', 'Rembrandt lighting, one key light at 45 degrees, a small triangle of light on the shadow cheek'], ['clave_baja', 'Clave baja (noir)', 'low-key noir lighting, hard shadows, pools of light in darkness'],
  ['clave_alta', 'Clave alta', 'high-key bright even lighting, almost no shadows'], ['dorada', 'Hora dorada', 'golden hour, low warm sunlight raking across the scene, long shadows'],
  ['azul', 'Hora azul', 'blue hour twilight, cool ambient light and warm practical lights turning on'], ['ventana', 'Luz de ventana', 'soft window light from one side, chiaroscuro falloff into shadow'],
  ['practica', 'Luces en cuadro', 'motivated practical lights visible in frame: lamps, screens, signs'], ['fuego', 'Fuego y velas', 'warm flickering firelight and candlelight, deep orange glow'],
  ['luna', 'Luz de luna', 'night time, dark night sky with a bright moon, cold silver moonlight, deep blue night shadows, no daylight'], ['fluor', 'Fluorescente sucio', 'harsh greenish fluorescent overhead light, institutional and uneasy'],
  ['neblina', 'Contraluz con neblina', 'backlight through haze, visible light beams, silhouettes']];
const FX = [['', 'Ninguno'], ['cine', 'Cine con bandas'], ['grano', 'Grano de película'], ['vhs', 'VHS'], ['retro', 'Retro'], ['bn', 'Blanco y negro'], ['vibrante', 'Colores vivos'], ['calido', 'Cálido'], ['frio', 'Frío'], ['sueno', 'Resplandor'], ['halo', 'Halo en las luces'], ['neon', 'Brillo neón'], ['super8', 'Super 8'], ['antiguo', 'Cine mudo'], ['glitch', 'Glitch'], ['estela', 'Estela de movimiento'], ['espejo', 'Espejo'], ['scope', 'Bandas panorámicas'], ['vineta', 'Viñeta'], ['nitido', 'Más nítido']];
const FX2 = [['', 'Ninguno'], ...FX.slice(1)];
const QUAL = [[0, '480p'], [720, 'HD 720p'], [1080, 'Full HD 1080p']];
const TRI = { auto: 'Que decida la IA', si: 'Sí', no: 'No' };
const NEG = 'static, frozen, blurry, low quality, distorted face, extra limbs, deformed hands, text, subtitles, watermark, jpeg artifacts';

const pad = (n) => String(n).padStart(3, '0');
const clipName = (i, v = 0) => `p${pad(i + 1)}${v ? '-' + v : ''}.mp4`;
const fmtTime = (s) => `${Math.floor(s / 60)}:${String(Math.round(s % 60)).padStart(2, '0')}`;
const pick = (list, rx) => list.find((n) => rx.test(n));
function b64Blob(data, mime) {
  const bin = atob(data);
  const u = new Uint8Array(bin.length);
  for (let k = 0; k < bin.length; k++) u[k] = bin.charCodeAt(k);
  return new Blob([u], { type: mime });
}

/** Archivos de Wan 2.2 que hay en el volumen, o null si falta alguno. */
export function wanFiles() {
  const f = {
    high: pick(caps.unets, /wan2\.2_i2v_high_noise_14B/i), low: pick(caps.unets, /wan2\.2_i2v_low_noise_14B/i),
    loraHigh: pick(caps.loras, /wan2\.2_i2v.*high.*lightx2v.*1022/i) || pick(caps.loras, /wan2\.2_i2v_lightx2v.*high/i),
    loraLow: pick(caps.loras, /wan2\.2_i2v.*low.*lightx2v.*1022/i) || pick(caps.loras, /wan2\.2_i2v_lightx2v.*low/i),
    te: pick(caps.clipsSingle, /umt5_xxl/i), vae: pick(caps.vaes, /wan_2\.1_vae/i),
  };
  return Object.values(f).every(Boolean) ? f : null;
}

/** Botón de dictado: graba tu voz, la pasa a texto en tu gráfica (Whisper) y lo escribe en el cuadro. El audio no pasa por nadie más. */
export function micBtn(getTarget, label = 'Dictar') {
  let rec = null; let chunks = []; let timer = null;
  const btn = h('button.btn.ghost', { type: 'button', onclick: async () => {
    if (rec) { rec.stop(); return; }
    if ((caps.server || 0) < 7) return toast('La gráfica tiene una versión antigua. Ve a Ajustes, Actualizar la lista de modelos, y prueba otra vez.', 7000);
    let stream;
    try { stream = await navigator.mediaDevices.getUserMedia({ audio: true }); } catch { return toast('No tengo permiso para usar el micrófono. Dáselo a esta página en el navegador.', 7000); }
    chunks = [];
    rec = new MediaRecorder(stream);
    rec.ondataavailable = (e) => { if (e.data.size) chunks.push(e.data); };
    rec.onstop = async () => {
      clearTimeout(timer);
      stream.getTracks().forEach((t) => t.stop());
      const blob = new Blob(chunks, { type: rec.mimeType || 'audio/webm' });
      rec = null;
      btn.textContent = 'Pasando a texto…'; btn.disabled = true;
      try {
        const data = await new Promise((res, rej) => { const fr = new FileReader(); fr.onload = () => res(String(fr.result).split(',')[1] || ''); fr.onerror = rej; fr.readAsDataURL(blob); });
        const out = await runJob({ op: 'dictar', data, ext: /mp4|m4a|aac/.test(blob.type) ? 'mp4' : /ogg/.test(blob.type) ? 'ogg' : 'webm', lang: 'es' }, 6 * 60000);
        const el = getTarget();
        if (out.text && el) { el.value = [el.value.trim(), out.text].filter(Boolean).join(' '); el.dispatchEvent(new Event('input', { bubbles: true })); }
        else if (!out.text) toast('No he entendido nada. Habla más cerca del micro.', 5000);
      } catch (e) { toast(e.message || explain(e), 7000); }
      btn.textContent = label; btn.disabled = false;
    };
    rec.start();
    btn.textContent = 'Parar y escribir';
    timer = setTimeout(() => { if (rec) rec.stop(); }, 90000);
  } }, label);
  return btn;
}

/** Archivos del modelo que mueve los labios con el audio (Wan 2.2 S2V). */
export function s2vFiles() {
  const f = {
    unet: pick(caps.unets, /wan2\.2_s2v/i), lora: pick(caps.loras, /lightx2v_I2V_14B_480p/i) || pick(caps.loras, /lightx2v.*(t2v|i2v)/i),
    te: pick(caps.clipsSingle, /umt5_xxl/i), vae: pick(caps.vaes, /wan_2\.1_vae/i),
  };
  return Object.values(f).every(Boolean) ? { ...f, enc: 'wav2vec2_large_english_fp16.safetensors' } : null;
}

/** Añade a un grafo una persona que habla o canta: src es su imagen, audio el archivo de sonido; prev, el clip anterior para seguir sin saltos. */
export function addS2V(g, src, { files, positive, w, hh, seed, prefix, audio, prev }) {
  Object.assign(g, {
    s_fit: { class_type: 'ImageScale', inputs: { image: src, upscale_method: 'lanczos', width: w, height: hh, crop: 'center' } },
    s_un: { class_type: 'UNETLoader', inputs: { unet_name: files.unet, weight_dtype: 'default' } },
    s_lo: { class_type: 'LoraLoaderModelOnly', inputs: { model: ['s_un', 0], lora_name: files.lora, strength_model: 1 } },
    s_ms: { class_type: 'ModelSamplingSD3', inputs: { model: ['s_lo', 0], shift: 8 } },
    s_te: { class_type: 'CLIPLoader', inputs: { clip_name: files.te, type: 'wan' } },
    s_pos: { class_type: 'CLIPTextEncode', inputs: { clip: ['s_te', 0], text: positive } },
    s_neg: { class_type: 'CLIPTextEncode', inputs: { clip: ['s_te', 0], text: NEG + ', closed mouth, out of sync lips' } },
    s_vae: { class_type: 'VAELoader', inputs: { vae_name: files.vae } },
    s_ael: { class_type: 'AudioEncoderLoader', inputs: { audio_encoder_name: files.enc } },
    s_au: { class_type: 'LoadAudio', inputs: { audio } },
    s_aee: { class_type: 'AudioEncoderEncode', inputs: { audio_encoder: ['s_ael', 0], audio: ['s_au', 0] } },
    s_s2v: { class_type: 'WanSoundImageToVideo', inputs: { positive: ['s_pos', 0], negative: ['s_neg', 0], vae: ['s_vae', 0], width: w, height: hh, length: FRAMES, batch_size: 1, audio_encoder_output: ['s_aee', 0], ref_image: ['s_fit', 0] } },
    s_k: { class_type: 'KSampler', inputs: { model: ['s_ms', 0], seed, steps: 4, cfg: 1, sampler_name: 'uni_pc', scheduler: 'simple', positive: ['s_s2v', 0], negative: ['s_s2v', 1], latent_image: ['s_s2v', 2], denoise: 1 } },
    s_dec: { class_type: 'VAEDecode', inputs: { samples: ['s_k', 0], vae: ['s_vae', 0] } },
    s_vid: { class_type: 'CreateVideo', inputs: { images: ['s_dec', 0], fps: FPS, audio: ['s_au', 0] } },
    s_save: { class_type: 'SaveVideo', inputs: { video: ['s_vid', 0], filename_prefix: prefix, format: 'mp4', codec: 'h264' } },
  });
  if (prev) {
    g.s_prev = { class_type: 'LoadVideo', inputs: { file: prev } };
    g.s_prevc = { class_type: 'GetVideoComponents', inputs: { video: ['s_prev', 0] } };
    g.s_s2v.inputs.ref_motion = ['s_prevc', 0];
  }
  return g;
}

const BAILES = [['街舞', 'Urbano'], ['韩舞', 'K-pop'], ['拉丁舞', 'Latino'], ['古典舞', 'Clásico chino'], ['踢踏舞', 'Claqué']];
const FUERZA = [['低', 'Suave'], ['中等', 'Media'], ['高', 'Alta'], ['最大', 'Máxima']];
const DANCE_NEG = '色调艳丽，过曝，静态，细节模糊不清，字幕，风格，作品，画作，画面，静止，整体发灰，最差质量，低质量，JPEG压缩残留，丑陋的，残缺的，多余的手指，画得不好的手部，画得不好的脸部，畸形的，毁容的，形态畸形的肢体，手指融合，静止不动的画面，杂乱的背景，三条腿，背景人很多，倒着走';
/** Archivos del modelo que baila con la música (Wan-Dancer: uno planifica el baile, otro lo afina). */
export function dancerFiles() {
  const f = {
    global: pick(caps.unets, /wan2\.2_dancer.*global/i), local: pick(caps.unets, /wan2\.2_dancer.*local/i), lora: pick(caps.loras, /lightx2v_I2V_14B_480p/i),
    te: pick(caps.clipsSingle, /umt5_xxl/i), vae: pick(caps.vaes, /wan_2\.1_vae/i),
  };
  return Object.values(f).every(Boolean) ? { ...f, cv: 'clip_vision_h.safetensors' } : null;
}

/** Añade a un grafo una persona bailando al ritmo del audio: src es su imagen de cuerpo entero. Sale a 30 fps; la gráfica lo pasa luego al ritmo del resto. */
export function addDancer(g, src, { files, w, hh, seed, prefix, audio, style = '街舞', amp = '高' }) {
  const L = 149;
  Object.assign(g, {
    d_fit: { class_type: 'ImageScale', inputs: { image: src, upscale_method: 'lanczos', width: w, height: hh, crop: 'center' } },
    d_cvl: { class_type: 'CLIPVisionLoader', inputs: { clip_name: files.cv } },
    d_cv: { class_type: 'CLIPVisionEncode', inputs: { clip_vision: ['d_cvl', 0], image: ['d_fit', 0], crop: 'none' } },
    d_te: { class_type: 'CLIPLoader', inputs: { clip_name: files.te, type: 'wan' } },
    d_vae: { class_type: 'VAELoader', inputs: { vae_name: files.vae } },
    d_au: { class_type: 'LoadAudio', inputs: { audio } },
    d_ea: { class_type: 'WanDancerEncodeAudio', inputs: { audio: ['d_au', 0], video_frames: L, audio_inject_scale: 1 } },
    d_txt: { class_type: 'StringConcatenate', inputs: { string_a: `一个人正在跳舞，舞蹈种类是${style}`, string_b: ['d_ea', 1], delimiter: ' ' } },
    d_pos: { class_type: 'CLIPTextEncode', inputs: { clip: ['d_te', 0], text: ['d_txt', 0] } },
    d_neg: { class_type: 'CLIPTextEncode', inputs: { clip: ['d_te', 0], text: DANCE_NEG } },
    d_g: { class_type: 'UNETLoader', inputs: { unet_name: files.global, weight_dtype: 'default' } },
    d_gl: { class_type: 'LoraLoaderModelOnly', inputs: { model: ['d_g', 0], lora_name: files.lora, strength_model: 3 } },
    d_gs: { class_type: 'ModelSamplingSD3', inputs: { model: ['d_gl', 0], shift: 5 } },
    d_gk: { class_type: 'SkipLayerGuidanceDiTSimple', inputs: { model: ['d_gs', 0], double_layers: '9', single_layers: '', start_percent: 0, end_percent: 1 } },
    d_w1: { class_type: 'WanDancerVideo', inputs: { positive: ['d_pos', 0], negative: ['d_neg', 0], vae: ['d_vae', 0], clip_vision_output: ['d_cv', 0], clip_vision_output_ref: ['d_cv', 0], start_image: ['d_fit', 0], audio_encoder_output: ['d_ea', 0], width: w, height: hh, length: L } },
    d_sig: { class_type: 'BasicScheduler', inputs: { model: ['d_gk', 0], scheduler: 'simple', steps: 6, denoise: 1 } },
    d_noise: { class_type: 'RandomNoise', inputs: { noise_seed: seed } },
    d_sel: { class_type: 'KSamplerSelect', inputs: { sampler_name: 'euler' } },
    d_gd: { class_type: 'CFGGuider', inputs: { model: ['d_gk', 0], positive: ['d_w1', 0], negative: ['d_w1', 1], cfg: 1 } },
    d_s1: { class_type: 'SamplerCustomAdvanced', inputs: { noise: ['d_noise', 0], guider: ['d_gd', 0], sampler: ['d_sel', 0], sigmas: ['d_sig', 0], latent_image: ['d_w1', 2] } },
    d_cut: { class_type: 'LatentCutToBatch', inputs: { samples: ['d_s1', 0], dim: 't', slice_size: 1 } },
    d_kf: { class_type: 'VAEDecode', inputs: { samples: ['d_cut', 0], vae: ['d_vae', 0] } },
    d_pad: { class_type: 'WanDancerPadKeyframesList', inputs: { images: ['d_kf', 0], audio: ['d_au', 0], segment_length: L, num_segments: 1 } },
    d_k0: { class_type: 'ImageFromBatch', inputs: { image: ['d_pad', 0], batch_index: 0, length: 1 } },
    d_cv2: { class_type: 'CLIPVisionEncode', inputs: { clip_vision: ['d_cvl', 0], image: ['d_k0', 0], crop: 'none' } },
    d_pos2: { class_type: 'CLIPTextEncode', inputs: { clip: ['d_te', 0], text: `一个人正在跳舞，舞蹈种类是${style},图像清晰程度高,人物动作幅度${amp}` } },
    d_neg2: { class_type: 'ConditioningZeroOut', inputs: { conditioning: ['d_pos2', 0] } },
    d_ea2: { class_type: 'WanDancerEncodeAudio', inputs: { audio: ['d_pad', 2], video_frames: L, audio_inject_scale: 1 } },
    d_w2: { class_type: 'WanDancerVideo', inputs: { positive: ['d_pos2', 0], negative: ['d_neg2', 0], vae: ['d_vae', 0], clip_vision_output: ['d_cv2', 0], clip_vision_output_ref: ['d_cv', 0], start_image: ['d_pad', 0], mask: ['d_pad', 1], audio_encoder_output: ['d_ea2', 0], width: w, height: hh, length: L } },
    d_l: { class_type: 'UNETLoader', inputs: { unet_name: files.local, weight_dtype: 'default' } },
    d_ll: { class_type: 'LoraLoaderModelOnly', inputs: { model: ['d_l', 0], lora_name: files.lora, strength_model: 1.03 } },
    d_sig2: { class_type: 'BasicScheduler', inputs: { model: ['d_ll', 0], scheduler: 'simple', steps: 6, denoise: 1 } },
    d_s2: { class_type: 'SamplerCustom', inputs: { model: ['d_ll', 0], add_noise: true, noise_seed: seed, cfg: 1, positive: ['d_w2', 0], negative: ['d_w2', 1], sampler: ['d_sel', 0], sigmas: ['d_sig2', 0], latent_image: ['d_w2', 2] } },
    d_dec: { class_type: 'VAEDecode', inputs: { samples: ['d_s2', 0], vae: ['d_vae', 0] } },
    d_vid: { class_type: 'CreateVideo', inputs: { images: ['d_dec', 0], fps: 30, audio: ['d_au', 0] } },
    d_save: { class_type: 'SaveVideo', inputs: { video: ['d_vid', 0], filename_prefix: prefix, format: 'mp4', codec: 'h264' } },
  });
  return g;
}

/** Añade a un grafo la animación de una imagen: src es la salida de imagen ([nodo, 0]). */
/** La variante sin censura de LTX-2.5 (modelo y codificador de texto), si está en el volumen. */
export function ltxLibreFiles() {
  const unet = pick(caps.unets, /ltx25_uncensored.*int8/i); const te = pick(caps.clipsSingle, /gemma4_12b_ltx25_uncensored/i);
  return unet && te ? { unet, te } : null;
}
export function ltxFiles() {
  const libre = store.get('ltxLibre', false) && store.get('adultos', false) ? ltxLibreFiles() : null;
  const f = { unet: libre?.unet || pick(caps.unets, /ltx-2\.5.*distilled.*int8/i), te: libre?.te || pick(caps.clipsSingle, /gemma4-12b.*ltx-2\.5/i), vv: pick(caps.vaes, /ltx-2\.5-video-vae-bf16/i), va: pick(caps.vaes, /ltx-2\.5-audio-vae/i) };
  return Object.values(f).every(Boolean) ? f : null;
}
const LTX_SIZES = { '16:9': [1280, 704], '9:16': [704, 1280], '1:1': [960, 960] };
/** Anima la imagen con LTX-2.5 (22B destilado): dos pasadas, la segunda al doble de tamaño. Genera también sonido. */
/** Plano que canta con LTX-2.5 (audio a vídeo en dos pasadas, el flujo oficial): la boca sigue la voz del corte de audio y sale a la misma resolución que el resto de planos de LTX. */
export function addLtxA2V(g, src, { files, positive, w, hh, prefix, audio }) {
  const N = 121; const F = 24;
  const n = (c, i) => ({ class_type: c, inputs: i });
  Object.assign(g, {
    a_te: n('CLIPLoader', { clip_name: files.te, type: 'ltxv', device: 'default' }),
    l_pos: n('CLIPTextEncode', { clip: ['a_te', 0], text: positive }),
    a_neg: n('CLIPTextEncode', { clip: ['a_te', 0], text: 'blurry, distorted face, warped mouth, closed mouth, static, frozen, text, subtitles, watermark, extra limbs, deformed hands' }),
    a_cond: n('LTXVConditioning', { positive: ['l_pos', 0], negative: ['a_neg', 0], frame_rate: F }),
    a_un: n('UNETLoader', { unet_name: files.unet, weight_dtype: 'default' }),
    a_vv: n('VAELoader', { vae_name: files.vv }), a_va: n('VAELoader', { vae_name: files.va }),
    a_fit: n('ImageScale', { image: src, upscale_method: 'lanczos', width: w, height: hh, crop: 'center' }),
    a_pre: n('LTXVPreprocess', { image: ['a_fit', 0], img_compression: 18 }),
    a_lat: n('EmptyLTXVLatentVideo', { width: w / 2, height: hh / 2, length: N, batch_size: 1 }),
    a_i1: n('LTXVImgToVideoInplace', { vae: ['a_vv', 0], image: ['a_pre', 0], latent: ['a_lat', 0], strength: 0.7, bypass: false }),
    a_au: n('LoadAudio', { audio }),
    a_tr: n('TrimAudioDuration', { audio: ['a_au', 0], start_index: 0, duration: 5 }),
    a_ae: n('LTXVAudioVAEEncode', { audio: ['a_tr', 0], audio_vae: ['a_va', 0] }),
    a_mk: n('SolidMask', { value: 0, width: 1024, height: 1024 }),
    a_am: n('SetLatentNoiseMask', { samples: ['a_ae', 0], mask: ['a_mk', 0] }),
    a_c1: n('LTXVConcatAVLatent', { video_latent: ['a_i1', 0], audio_latent: ['a_am', 0] }),
    a_n1: n('RandomNoise', { noise_seed: 1 }), a_ks: n('KSamplerSelect', { sampler_name: 'euler_ancestral' }),
    a_s1: n('ManualSigmas', { sigmas: '1.0, 0.99375, 0.9875, 0.98125, 0.975, 0.909375, 0.725, 0.421875, 0.0' }),
    a_g: n('CFGGuider', { model: ['a_un', 0], positive: ['a_cond', 0], negative: ['a_cond', 1], cfg: 1 }),
    a_k1: n('SamplerCustomAdvanced', { noise: ['a_n1', 0], guider: ['a_g', 0], sampler: ['a_ks', 0], sigmas: ['a_s1', 0], latent_image: ['a_c1', 0] }),
    a_sp1: n('LTXVSeparateAVLatent', { av_latent: ['a_k1', 0] }),
    a_um: n('LatentUpscaleModelLoader', { model_name: 'ltx-2.5-latent-spatial-upscaler-x2-bf16-1.0.safetensors' }),
    a_up: n('LTXVLatentUpsampler', { samples: ['a_sp1', 0], upscale_model: ['a_um', 0], vae: ['a_vv', 0] }),
    a_i2: n('LTXVImgToVideoInplace', { vae: ['a_vv', 0], image: ['a_fit', 0], latent: ['a_up', 0], strength: 1, bypass: false }),
    a_c2: n('LTXVConcatAVLatent', { video_latent: ['a_i2', 0], audio_latent: ['a_am', 0] }),
    a_n2: n('RandomNoise', { noise_seed: 42 }),
    a_s2: n('ManualSigmas', { sigmas: '0.909375, 0.725, 0.421875, 0.0' }),
    a_k2: n('SamplerCustomAdvanced', { noise: ['a_n2', 0], guider: ['a_g', 0], sampler: ['a_ks', 0], sigmas: ['a_s2', 0], latent_image: ['a_c2', 0] }),
    a_sp2: n('LTXVSeparateAVLatent', { av_latent: ['a_k2', 0] }),
    a_dec: n('VAEDecodeTiled', { samples: ['a_sp2', 0], vae: ['a_vv', 0], tile_size: 512, overlap: 64, temporal_size: 64, temporal_overlap: 8 }),
    a_v: n('CreateVideo', { images: ['a_dec', 0], audio: ['a_tr', 0], fps: F }),
    a_s: n('SaveVideo', { video: ['a_v', 0], filename_prefix: prefix, format: 'mp4', codec: 'h264' }),
  });
  return g;
}
export function addLtx(g, src, { files, positive, w, hh, seed, prefix }) {
  const N = 121; const F = 24;
  const n = (c, i) => ({ class_type: c, inputs: i });
  Object.assign(g, {
    l_te: n('CLIPLoader', { clip_name: files.te, type: 'ltxv', device: 'default' }),
    l_pos: n('CLIPTextEncode', { clip: ['l_te', 0], text: positive }),
    l_neg: n('CLIPTextEncode', { clip: ['l_te', 0], text: 'pc game, console game, video game, cartoon, childish, ugly, ' + NEG }),
    l_cond: n('LTXVConditioning', { positive: ['l_pos', 0], negative: ['l_neg', 0], frame_rate: F }),
    l_un: n('UNETLoader', { unet_name: files.unet, weight_dtype: 'default' }),
    l_vv: n('VAELoader', { vae_name: files.vv }), l_va: n('VAELoader', { vae_name: files.va }),
    l_fit: n('ImageScale', { image: src, upscale_method: 'lanczos', width: w, height: hh, crop: 'center' }),
    l_pre: n('LTXVPreprocess', { image: ['l_fit', 0], img_compression: 18 }),
    l_lat: n('EmptyLTXVLatentVideo', { width: w / 2, height: hh / 2, length: N, batch_size: 1 }),
    l_i1: n('LTXVImgToVideoInplace', { vae: ['l_vv', 0], image: ['l_pre', 0], latent: ['l_lat', 0], strength: 0.7, bypass: false }),
    l_la: n('LTXVEmptyLatentAudio', { audio_vae: ['l_va', 0], frames_number: N, frame_rate: F, batch_size: 1 }),
    l_c1: n('LTXVConcatAVLatent', { video_latent: ['l_i1', 0], audio_latent: ['l_la', 0] }),
    l_n1: n('RandomNoise', { noise_seed: seed }), l_ks: n('KSamplerSelect', { sampler_name: 'euler_ancestral' }),
    l_s1: n('ManualSigmas', { sigmas: '1.0, 0.99375, 0.9875, 0.98125, 0.975, 0.909375, 0.725, 0.421875, 0.0' }),
    l_g: n('LTXVDualCFGGuider', { model: ['l_un', 0], positive: ['l_cond', 0], negative: ['l_cond', 1], video_cfg: 1, audio_cfg: 1 }),
    l_k1: n('SamplerCustomAdvanced', { noise: ['l_n1', 0], guider: ['l_g', 0], sampler: ['l_ks', 0], sigmas: ['l_s1', 0], latent_image: ['l_c1', 0] }),
    l_sp1: n('LTXVSeparateAVLatent', { av_latent: ['l_k1', 0] }),
    l_um: n('LatentUpscaleModelLoader', { model_name: 'ltx-2.5-latent-spatial-upscaler-x2-bf16-1.0.safetensors' }),
    l_up: n('LTXVLatentUpsampler', { samples: ['l_sp1', 0], upscale_model: ['l_um', 0], vae: ['l_vv', 0] }),
    l_i2: n('LTXVImgToVideoInplace', { vae: ['l_vv', 0], image: ['l_pre', 0], latent: ['l_up', 0], strength: 1, bypass: false }),
    l_c2: n('LTXVConcatAVLatent', { video_latent: ['l_i2', 0], audio_latent: ['l_sp1', 1] }),
    l_n2: n('RandomNoise', { noise_seed: 42 }), l_s2: n('ManualSigmas', { sigmas: '0.85, 0.7250, 0.4219, 0.0' }),
    l_k2: n('SamplerCustomAdvanced', { noise: ['l_n2', 0], guider: ['l_g', 0], sampler: ['l_ks', 0], sigmas: ['l_s2', 0], latent_image: ['l_c2', 0] }),
    l_sp2: n('LTXVSeparateAVLatent', { av_latent: ['l_k2', 0] }),
    l_dec: n('VAEDecodeTiled', { samples: ['l_sp2', 0], vae: ['l_vv', 0], tile_size: 512, overlap: 64, temporal_size: 64, temporal_overlap: 16 }),
    l_ad: n('LTXVAudioVAEDecode', { samples: ['l_sp2', 1], audio_vae: ['l_va', 0] }),
    l_vid: n('CreateVideo', { images: ['l_dec', 0], audio: ['l_ad', 0], fps: F }),
    l_save: n('SaveVideo', { video: ['l_vid', 0], filename_prefix: prefix, format: 'mp4', codec: 'h264' }),
  });
  return g;
}

/** Plano con referencias directas (LoRA Multi Subject Reference de LTX): las imágenes de los personajes entran en el propio modelo de vídeo, sin pasar por una imagen intermedia. Dos pasadas: las referencias guían la primera y la segunda solo afina y sube de tamaño. */
export function ltxMsrGraph({ files, lora, ratio, seed = 1 }) {
  const [w, hh] = ratio === '9:16' ? [576, 1024] : ratio === '1:1' ? [768, 768] : [1024, 576];
  const N = 121; const F = 24;
  const n = (c, i) => ({ class_type: c, inputs: i });
  const guia = (pos, neg, lat) => n('ComfyUILTX25MSRMultiReferenceGuide', { positive: pos, negative: neg, vae: ['l_vv', 0], latent: lat, pic1: ['q_in1', 0], pic2: ['q_in2', 0], strength: 1, reference_frames: '33', use_tiled_encode: false, tile_size: 256, tile_overlap: 64, msr_parameters: ['m_lo', 1] });
  return {
    q_in1: n('LoadImage', { image: 'CALIMA_REF1' }), q_in2: n('LoadImage', { image: 'CALIMA_REF2' }),
    l_te: n('CLIPLoader', { clip_name: files.te, type: 'ltxv', device: 'default' }),
    l_pos: n('CLIPTextEncode', { clip: ['l_te', 0], text: 'CALIMA_REFDESC CALIMA_IMG. CALIMA_MOV' }),
    l_neg: n('CLIPTextEncode', { clip: ['l_te', 0], text: 'pc game, console game, video game, cartoon, childish, ugly, ' + NEG }),
    l_cond: n('LTXVConditioning', { positive: ['l_pos', 0], negative: ['l_neg', 0], frame_rate: F }),
    l_un: n('UNETLoader', { unet_name: files.unet, weight_dtype: 'default' }),
    m_lo: n('ComfyUILTX25MSRICLoRALoader', { model: ['l_un', 0], lora_name: lora, strength_model: 1 }),
    l_vv: n('VAELoader', { vae_name: files.vv }), l_va: n('VAELoader', { vae_name: files.va }),
    l_lat: n('EmptyLTXVLatentVideo', { width: w / 2, height: hh / 2, length: N, batch_size: 1 }),
    m_g1: guia(['l_cond', 0], ['l_cond', 1], ['l_lat', 0]),
    l_la: n('LTXVEmptyLatentAudio', { audio_vae: ['l_va', 0], frames_number: N, frame_rate: F, batch_size: 1 }),
    l_c1: n('LTXVConcatAVLatent', { video_latent: ['m_g1', 2], audio_latent: ['l_la', 0] }),
    l_n1: n('RandomNoise', { noise_seed: seed }), l_ks: n('KSamplerSelect', { sampler_name: 'euler_ancestral' }),
    l_s1: n('ManualSigmas', { sigmas: '1.0, 0.99375, 0.9875, 0.98125, 0.975, 0.909375, 0.725, 0.421875, 0.0' }),
    l_g: n('LTXVDualCFGGuider', { model: ['m_lo', 0], positive: ['m_g1', 0], negative: ['m_g1', 1], video_cfg: 1, audio_cfg: 1 }),
    l_k1: n('SamplerCustomAdvanced', { noise: ['l_n1', 0], guider: ['l_g', 0], sampler: ['l_ks', 0], sigmas: ['l_s1', 0], latent_image: ['l_c1', 0] }),
    l_sp1: n('LTXVSeparateAVLatent', { av_latent: ['l_k1', 0] }),
    m_x1: n('LTXVCropGuides', { positive: ['m_g1', 0], negative: ['m_g1', 1], latent: ['l_sp1', 0] }),
    l_um: n('LatentUpscaleModelLoader', { model_name: 'ltx-2.5-latent-spatial-upscaler-x2-bf16-1.0.safetensors' }),
    l_up: n('LTXVLatentUpsampler', { samples: ['m_x1', 2], upscale_model: ['l_um', 0], vae: ['l_vv', 0] }),
    l_c2: n('LTXVConcatAVLatent', { video_latent: ['l_up', 0], audio_latent: ['l_sp1', 1] }),      // la segunda pasada solo afina: repetir la guía aquí hace fallar al nodo
    l_n2: n('RandomNoise', { noise_seed: 42 }), l_s2: n('ManualSigmas', { sigmas: '0.85, 0.7250, 0.4219, 0.0' }),
    l_g2: n('LTXVDualCFGGuider', { model: ['m_lo', 0], positive: ['m_x1', 0], negative: ['m_x1', 1], video_cfg: 1, audio_cfg: 1 }),
    l_k2: n('SamplerCustomAdvanced', { noise: ['l_n2', 0], guider: ['l_g2', 0], sampler: ['l_ks', 0], sigmas: ['l_s2', 0], latent_image: ['l_c2', 0] }),
    l_sp2: n('LTXVSeparateAVLatent', { av_latent: ['l_k2', 0] }),
    l_dec: n('VAEDecodeTiled', { samples: ['l_sp2', 0], vae: ['l_vv', 0], tile_size: 512, overlap: 64, temporal_size: 64, temporal_overlap: 16 }),
    l_ad: n('LTXVAudioVAEDecode', { samples: ['l_sp2', 1], audio_vae: ['l_va', 0] }),
    l_vid: n('CreateVideo', { images: ['l_dec', 0], audio: ['l_ad', 0], fps: F }),
    l_save: n('SaveVideo', { video: ['l_vid', 0], filename_prefix: 'calima/CALIMA_TAG', format: 'mp4', codec: 'h264' }),
  };
}

/** Primer y último fotograma: sobre un grafo de addLtx, obliga a que el clip termine en la imagen `fin`. LTX inventa el camino entre las dos. */
export function ltxUltimo(g, fin) {
  const n = (c, i) => ({ class_type: c, inputs: i });
  const { width: w, height: hh } = g.l_fit.inputs;
  g.l_fitB = n('ImageScale', { image: fin, upscale_method: 'lanczos', width: w, height: hh, crop: 'center' });
  g.l_preB = n('LTXVPreprocess', { image: ['l_fitB', 0], img_compression: 18 });
  const guia = (lat) => n('LTXVAddGuide', { positive: ['l_cond', 0], negative: ['l_cond', 1], vae: ['l_vv', 0], latent: lat, image: ['l_preB', 0], frame_idx: -1, strength: 1 });
  const guider = (gd) => n('LTXVDualCFGGuider', { model: g.l_g.inputs.model, positive: [gd, 0], negative: [gd, 1], video_cfg: 1, audio_cfg: 1 });
  g.l_gd1 = guia(['l_i1', 0]); g.l_gA = guider('l_gd1');
  g.l_c1.inputs.video_latent = ['l_gd1', 2]; g.l_k1.inputs.guider = ['l_gA', 0];
  g.l_cr1 = n('LTXVCropGuides', { positive: ['l_gd1', 0], negative: ['l_gd1', 1], latent: ['l_sp1', 0] });
  g.l_up.inputs.samples = ['l_cr1', 2];
  g.l_gd2 = guia(['l_i2', 0]); g.l_gB = guider('l_gd2');
  g.l_c2.inputs.video_latent = ['l_gd2', 2]; g.l_k2.inputs.guider = ['l_gB', 0];
  g.l_cr2 = n('LTXVCropGuides', { positive: ['l_gd2', 0], negative: ['l_gd2', 1], latent: ['l_sp2', 0] });
  g.l_dec.inputs.samples = ['l_cr2', 2];
  return g;
}

/** Efectos de LTX sobre un plano ya rodado. Cada uno es un IC-LoRA: el clip entra como guía y el texto sigue la fórmula con la que se entrenó. CALIMA_DESC es la descripción del plano. */
export const LTX_FX = [
  { id: 'noche', name: 'De día a noche', rx: /ic-lora-day-to-night/i, hint: 'Reilumina el plano como si fuera de noche, con el mismo encuadre y movimiento.',
    pos: 'A realistic nighttime scene: CALIMA_DESC. Photorealistic moonlight, deep natural shadows, cool tones with a few warm practical lights. Only the lighting changes from day to night; identical composition, framing, camera movement and motion.',
    neg: 'daytime, bright sunlight, blue sky, overexposed, pitch black, crushed shadows' },
  { id: 'agua', name: 'Añadir agua', rx: /ic-lora-water-simulation/i, hint: 'Mete agua que se mueve con la escena: corriente por el suelo, salpicaduras, reflejos.',
    pos: 'Reference shows CALIMA_DESC. Edited shows the same scene with water added. ADD WATER a clear shallow stream flowing across the ground and around the subject with white foam crests, splashes and wet reflective surfaces. Subject identity, clothing, framing, and background geometry are identical to the reference; only water-related elements differ between reference and edited.',
    neg: 'deformed water, unnatural fluid, frozen water, morphing face' },
  { id: 'color', name: 'Dar color', rx: /ic-lora-colorization/i, hint: 'Para planos en blanco y negro o muy apagados: les devuelve un color natural.',
    pos: 'Reference shows CALIMA_DESC, rendered in monochrome. Edited shows the same scene with natural colors restored. COLORIZE CALIMA_DESC, with rich natural colors, warm skin tones and soft natural light. Subject identity, framing, and background geometry are identical to the reference; only color information differs between reference and edited.',
    neg: 'black and white, monochrome, desaturated, color bleeding' },
  { id: 'foco', name: 'Enfocar', rx: /ic-lora-deblur/i, hint: 'Recupera nitidez en planos desenfocados. No quita el barrido de movimiento.',
    pos: 'Reference shows CALIMA_DESC, heavily out of focus with soft defocused blur and no fine detail. Edited shows the same scene in sharp focus with crisp detail and clean edges. DEBLUR CALIMA_DESC Subject identity, framing, and background geometry are identical to the reference; only focus and sharpness differ between reference and edited.',
    neg: 'blurry, out of focus, defocused, soft, hazy, smeared, oversharpened, haloing, ringing' },
  { id: 'limpio', name: 'Quitar compresión', rx: /ic-lora-decompression/i, hint: 'Limpia cuadraditos, bandas y bordes sucios de un vídeo muy comprimido.',
    pos: 'Reference shows CALIMA_DESC, heavily compressed with visible macroblocking, chroma bleed, and ringing artifacts. Edited shows the same scene restored to high quality with sharp detail, clean edges, and no compression artifacts. ENHANCE QUALITY CALIMA_DESC. Subject identity, framing, and background geometry are identical to the reference; only compression artifacts and image quality differ between reference and edited.',
    neg: 'macroblocking, compression artifacts, banding, ringing' },
  { id: 'vacio', name: 'Vaciar de gente', rx: /ic-lora-clean-plate/i, hint: 'Deja el decorado sin personas ni vehículos. Funciona si se ve bastante fondo alrededor.',
    pos: 'An empty clean plate of the exact same location: identical background, environment, structures and lighting as the source video, with no people, no humans, no figures, and no body parts such as arms, hands or legs anywhere in the frame. Static photorealistic footage, natural light, high detail.',
    neg: 'person, people, human, figure, limb, arm, hand, leg, body part, shadow of a person, leftover figures, ghosting, semi-transparent remnants' },
  { id: 'dibujo', name: 'Pasar a dibujo animado', rx: /iclora-cartoon|ic-lora-cel/i, hint: 'Redibuja el plano como animación tradicional, copiando la interpretación.', w: 1152, h: 672, n: 97,
    pos: 'Live-action footage of CALIMA_DESC, re-animated as traditional hand-drawn cel animation with clean ink outlines and flat painted colors.',
    neg: '' },
  { id: 'reencuadre', name: 'Reencuadrar (rellenar con IA)', rx: /ic-lora-in-outpainting/i, reframe: true,
    hint: 'Pasa un plano horizontal a vertical o cuadrado sin recortarlo: la IA pinta lo que falta arriba y abajo (o a los lados). El formato lo marca el del proyecto.',
    pos: 'CALIMA_DESC. The frame is extended beyond its original borders with a seamless, natural continuation of the same environment, same lighting, same perspective and same camera movement.',
    neg: 'borders, black bars, letterbox, frame, split screen, duplicated subject, text, watermark' },
];
/** Efectos de sonido para un clip (LoRA Foley): la imagen entra congelada y LTX solo inventa el audio que le corresponde. El vídeo sale con sus mismos fotogramas y la pista nueva. */
export function ltxFoleyGraph({ files, lora, fuerza = 0.9 }) {
  const N = 121; const F = 24;
  const n = (c, i) => ({ class_type: c, inputs: i });
  return {
    f_te: n('CLIPLoader', { clip_name: files.te, type: 'ltxv', device: 'default' }),
    f_pos: n('CLIPTextEncode', { clip: ['f_te', 0], text: 'Synchronized sound effects, no music, no speech: CALIMA_DESC' }),
    f_neg: n('CLIPTextEncode', { clip: ['f_te', 0], text: 'music, song, singing, speech, voice, narration, silence, distortion, hiss' }),
    f_cond: n('LTXVConditioning', { positive: ['f_pos', 0], negative: ['f_neg', 0], frame_rate: F }),
    f_un: n('UNETLoader', { unet_name: files.unet, weight_dtype: 'default' }),
    f_lo: n('LoraLoaderModelOnly', { model: ['f_un', 0], lora_name: lora, strength_model: fuerza }),
    f_vv: n('VAELoader', { vae_name: files.vv }), f_va: n('VAELoader', { vae_name: files.va }),
    f_in: n('LoadVideo', { file: 'CALIMA_VID' }), f_c: n('GetVideoComponents', { video: ['f_in', 0] }),
    f_n: n('ImageFromBatch', { image: ['f_c', 0], batch_index: 0, length: N }),
    f_fit: n('ImageScale', { image: ['f_n', 0], upscale_method: 'lanczos', width: 768, height: 448, crop: 'center' }),
    f_ve: n('VAEEncodeTiled', { pixels: ['f_fit', 0], vae: ['f_vv', 0], tile_size: 512, overlap: 64, temporal_size: 64, temporal_overlap: 8 }),
    f_mk: n('SolidMask', { value: 0, width: 1024, height: 1024 }),
    f_vm: n('SetLatentNoiseMask', { samples: ['f_ve', 0], mask: ['f_mk', 0] }),
    f_la: n('LTXVEmptyLatentAudio', { audio_vae: ['f_va', 0], frames_number: N, frame_rate: F, batch_size: 1 }),
    f_cat: n('LTXVConcatAVLatent', { video_latent: ['f_vm', 0], audio_latent: ['f_la', 0] }),
    f_nz: n('RandomNoise', { noise_seed: 7 }), f_ks: n('KSamplerSelect', { sampler_name: 'euler_ancestral' }),
    f_sg: n('ManualSigmas', { sigmas: '1.0, 0.99375, 0.9875, 0.98125, 0.975, 0.909375, 0.725, 0.421875, 0.0' }),
    f_g: n('CFGGuider', { model: ['f_lo', 0], positive: ['f_cond', 0], negative: ['f_cond', 1], cfg: 1 }),
    f_k: n('SamplerCustomAdvanced', { noise: ['f_nz', 0], guider: ['f_g', 0], sampler: ['f_ks', 0], sigmas: ['f_sg', 0], latent_image: ['f_cat', 0] }),
    f_sp: n('LTXVSeparateAVLatent', { av_latent: ['f_k', 0] }),
    f_ad: n('LTXVAudioVAEDecode', { samples: ['f_sp', 1], audio_vae: ['f_va', 0] }),
    f_v: n('CreateVideo', { images: ['f_n', 0], audio: ['f_ad', 0], fps: ['f_c', 2] }),      // a la velocidad del clip original (Wan va a 16, LTX a 24)
    f_s: n('SaveVideo', { video: ['f_v', 0], filename_prefix: 'calima/CALIMA_TAG', format: 'mp4', codec: 'h264' }),
  };
}
/** Retoque de una zona con máscara pintada (mismo LoRA que el reencuadre). El texto dice qué debe haber en lo pintado. */
export const LTX_RETOQUE = { id: 'retoque', mask: true, pos: 'CALIMA_IMG. The edited region blends seamlessly with the rest of the scene, same lighting, same perspective, consistent across all frames.', neg: 'green screen, green patch, seams, borders, flicker, text, watermark' };
/** Grafo de un efecto de LTX: una pasada destilada al tamaño del efecto, con el clip (CALIMA_VID) como guía. Conserva el sonido del clip. */
export function ltxFxGraph(fx, { files, lora, vertical, cuadrado, fuerza = 1 }) {
  let [w, hh] = [fx.w || 960, fx.h || 544];
  if (cuadrado) [w, hh] = [768, 768];
  else if (vertical) [w, hh] = [hh, w];
  const N = fx.n || 121; const F = 24;
  const n = (c, i) => ({ class_type: c, inputs: i });
  const g = {
    x_te: n('CLIPLoader', { clip_name: files.te, type: 'ltxv', device: 'default' }),
    x_pos: n('CLIPTextEncode', { clip: ['x_te', 0], text: fx.pos }),
    x_neg: n('CLIPTextEncode', { clip: ['x_te', 0], text: [fx.neg, 'worst quality, inconsistent motion, blurry, jittery, distorted'].filter(Boolean).join(', ') }),
    x_cond: n('LTXVConditioning', { positive: ['x_pos', 0], negative: ['x_neg', 0], frame_rate: F }),
    x_un: n('UNETLoader', { unet_name: files.unet, weight_dtype: 'default' }),
    x_lo: n('LoraLoaderModelOnly', { model: ['x_un', 0], lora_name: lora, strength_model: fuerza }),
    x_icp: n('GetICLoRAParameters', { iclora_model: ['x_lo', 0] }),
    x_vv: n('VAELoader', { vae_name: files.vv }), x_va: n('VAELoader', { vae_name: files.va }),
    x_in: n('LoadVideo', { file: 'CALIMA_VID' }), x_c: n('GetVideoComponents', { video: ['x_in', 0] }),
    x_fit: n('ImageScale', { image: ['x_c', 0], upscale_method: 'lanczos', width: w, height: hh, crop: 'center' }),
    x_lat: n('EmptyLTXVLatentVideo', { width: w, height: hh, length: N, batch_size: 1 }),
    x_gd: n('LTXVAddGuide', { positive: ['x_cond', 0], negative: ['x_cond', 1], vae: ['x_vv', 0], latent: ['x_lat', 0], image: ['x_fit', 0], frame_idx: 0, strength: 1, iclora_parameters: ['x_icp', 0] }),
    x_la: n('LTXVEmptyLatentAudio', { audio_vae: ['x_va', 0], frames_number: N, frame_rate: F, batch_size: 1 }),
    x_cat: n('LTXVConcatAVLatent', { video_latent: ['x_gd', 2], audio_latent: ['x_la', 0] }),
    x_nz: n('RandomNoise', { noise_seed: 42 }), x_ks: n('KSamplerSelect', { sampler_name: 'euler_ancestral' }),
    x_sg: n('ManualSigmas', { sigmas: '1.0, 0.99375, 0.9875, 0.98125, 0.975, 0.909375, 0.725, 0.421875, 0.0' }),
    x_g: n('CFGGuider', { model: ['x_lo', 0], positive: ['x_gd', 0], negative: ['x_gd', 1], cfg: 1 }),
    x_k: n('SamplerCustomAdvanced', { noise: ['x_nz', 0], guider: ['x_g', 0], sampler: ['x_ks', 0], sigmas: ['x_sg', 0], latent_image: ['x_cat', 0] }),
    x_sp: n('LTXVSeparateAVLatent', { av_latent: ['x_k', 0] }),
    x_cr: n('LTXVCropGuides', { positive: ['x_gd', 0], negative: ['x_gd', 1], latent: ['x_sp', 0] }),
    x_dec: n('VAEDecodeTiled', { samples: ['x_cr', 2], vae: ['x_vv', 0], tile_size: 512, overlap: 64, temporal_size: 64, temporal_overlap: 16 }),
    x_v: n('CreateVideo', { images: ['x_dec', 0], audio: ['x_c', 1], fps: F }),
    x_s: n('SaveVideo', { video: ['x_v', 0], filename_prefix: 'calima/CALIMA_TAG', format: 'mp4', codec: 'h264' }),
  };
  if (fx.look) {      // fotograma de aspecto (Layout to Render): color, luz y materiales salen de este primer fotograma ya pintado
    g.x_li = n('LoadImage', { image: 'CALIMA_LOOK' });
    g.x_lf = n('ImageScale', { image: ['x_li', 0], upscale_method: 'lanczos', width: w, height: hh, crop: 'center' });
    g.x_kf = n('LTXVAddGuide', { positive: ['x_gd', 0], negative: ['x_gd', 1], vae: ['x_vv', 0], latent: ['x_gd', 2], image: ['x_lf', 0], frame_idx: 0, strength: 1 });
    g.x_cat.inputs.video_latent = ['x_kf', 2];
    Object.assign(g.x_g.inputs, { positive: ['x_kf', 0], negative: ['x_kf', 1] });
    Object.assign(g.x_cr.inputs, { positive: ['x_kf', 0], negative: ['x_kf', 1] });
  }
  if (fx.mask) {      // retoque de una zona: la máscara pintada (blanco = cambiar) marca qué rehace LTX; el resto vuelve tal cual del original
    g.x_mi = n('LoadImage', { image: 'CALIMA_MASK' });
    g.x_ms = n('ImageScale', { image: ['x_mi', 0], upscale_method: 'bilinear', width: w, height: hh, crop: 'center' });
    g.x_mr = n('RepeatImageBatch', { image: ['x_ms', 0], amount: N });      // una máscara por fotograma: si no, la mezcla final se queda en un solo fotograma
    g.x_mk = n('ImageToMask', { image: ['x_mr', 0], channel: 'red' });
    g.x_n = n('ImageFromBatch', { image: ['x_fit', 0], batch_index: 0, length: N });      // como mucho los 5 segundos que rueda LTX de una vez
    g.x_pre = n('LTXVInpaintPreprocess', { images: ['x_n', 0], mask: ['x_mk', 0] });
    g.x_gd.inputs.image = ['x_pre', 0];
    g.x_bl = n('LTXVLaplacianPyramidBlend', { image_a: ['x_dec', 0], image_b: ['x_n', 0], mask: ['x_mk', 0], trim_to_shortest: true, mask_low_res_dilation: 5 });
    g.x_v.inputs.images = ['x_bl', 0];
  }
  if (fx.reframe) {      // el plano entero cabe dentro del formato nuevo; lo que sobra se marca en verde y LTX lo pinta; al final se vuelve a poner el original encima
    g.x_n = n('ImageFromBatch', { image: ['x_c', 0], batch_index: 0, length: N });
    g.x_fit = n('ImagePadForOutpaintTargetSize', { image: ['x_n', 0], target_width: w, target_height: hh, feathering: 0, upscale_method: 'lanczos' });
    g.x_pre = n('LTXVInpaintPreprocess', { images: ['x_fit', 0], mask: ['x_fit', 1] });
    g.x_gd.inputs.image = ['x_pre', 0];
    g.x_bl = n('LTXVLaplacianPyramidBlend', { image_a: ['x_dec', 0], image_b: ['x_fit', 0], mask: ['x_fit', 1], trim_to_shortest: true, mask_low_res_dilation: 5 });
    g.x_v.inputs.images = ['x_bl', 0];
  }
  if (fx.canny) {      // recrear: del vídeo solo se quedan los contornos, y LTX pinta encima lo que diga el texto siguiendo ese movimiento
    g.x_n = n('ImageFromBatch', { image: ['x_fit', 0], batch_index: 0, length: N });
    g.x_cn = n('Canny', { image: ['x_n', 0], low_threshold: 0.3, high_threshold: 0.7 });
    g.x_gd.inputs.image = ['x_cn', 0];
  }
  if (fx.tracks) {      // dirigir el movimiento: parte de una imagen y las líneas dibujadas dicen por dónde se mueve cada cosa
    delete g.x_in; delete g.x_c;
    g.x_fit = n('ImageScale', { image: fx.src, upscale_method: 'lanczos', width: w, height: hh, crop: 'center' });
    g.x_pre = n('LTXVPreprocess', { image: ['x_fit', 0], img_compression: 18 });
    g.x_i2v = n('LTXVImgToVideoInplace', { vae: ['x_vv', 0], image: ['x_pre', 0], latent: ['x_lat', 0], strength: 1, bypass: false });
    g.x_tr = n('LTXVDrawTracks', { tracks: fx.tracks, width: w, height: hh });
    g.x_gd.inputs.latent = ['x_i2v', 0]; g.x_gd.inputs.image = ['x_tr', 0];
    g.x_ad = n('LTXVAudioVAEDecode', { samples: ['x_sp', 1], audio_vae: ['x_va', 0] });
    g.x_v.inputs.audio = ['x_ad', 0];
  }
  return g;
}
/** LoRA de LTX que cambian cómo se mueve o se ve un plano al rodarlo. Cada uno con lo que pide su ficha: fuerza, palabra clave o mando de velocidad. */
export const LTX_MOV = [
  { id: 'lenta2', name: 'Cámara lenta ×2', rx: /lora-slow-motion-control/i, speed: 0.5, fuerza: 1, hint: 'La acción va a la mitad de velocidad, como rodada a 48 fps.' },
  { id: 'lenta5', name: 'Cámara lenta ×5', rx: /lora-slow-motion-control/i, speed: 0.2, fuerza: 1, hint: 'Como una cámara de alta velocidad: salpicaduras, golpes, pelo y tela.' },
  { id: 'bucle', name: 'Cinemagraph (foto que respira)', rx: /lora-cinemagraph/i, fuerza: 1.1, hint: 'Cámara clavada y solo se mueve un elemento (agua, luces, humo). Sin personas moviéndose.',
    pre: 'CINEMAGRAPH_MOTION, tripod locked-off static camera, zero camera movement, only one element moves, everything else stays perfectly still, seamless natural loop. ' },
  { id: 'despiece', name: 'Despiece (vista explosionada)', rx: /xpldv/i, fuerza: 0.5, hint: 'El objeto se abre en piezas flotando. Para producto y mecánica.',
    pre: 'An animated exploded view: the exterior parts separate and float apart to reveal the components underneath. ' },
  { id: 'rodaje', name: 'Detrás de las cámaras', rx: /BTSMovieSet/i, fuerza: 1, hint: 'Lo convierte en un plató de rodaje: focos, grúas, equipo técnico alrededor.',
    pre: 'Behind the scenes on a movie set, film crew, camera rigs and lights visible around the action. ' },
  { id: 'globo', name: 'Inflar como globo de helio', rx: /ltx2-inflate/i, fuerza: 1, hint: 'Lo principal del plano se hincha como un globo de helio y sale flotando.',
    pre: 'The video showcases the main subject, then infl4t3 inflates it, the subject expanding into a giant, perfect inflated helium balloon that slowly floats up into the air. ' },
  { id: 'tarta', name: 'Por dentro es tarta', rx: /ltx2-cakeify/i, fuerza: 1, hint: 'Un cuchillo corta lo principal del plano y por dentro es bizcocho.',
    pre: 'A knife appears and cuts into the main subject to c4k3 cakeify it. As the knife slices it open, the inside is revealed to be layered cake. ' },
  { id: 'estruja', name: 'Mano gigante que lo estruja', rx: /ltx2-handsquish/i, fuerza: 1, hint: 'Una mano enorme entra, coge lo principal del plano y lo aprieta como un juguete blando.',
    pre: 'handsquish. A gigantic long human arm appears from the side, stretches all the way to the main subject, grabs it and squishes it in the hand like a soft toy. ' },
];
/** Doblaje (LoRA Dub It de LTX): el plano dice otra frase u otro idioma. Mueve los labios y genera la voz nueva imitando la que tenía el plano.
 * Dos pasadas como los planos de LTX: la primera a la mitad de tamaño y la segunda al tamaño del plano. Un solo hablante por plano. */
export function ltxDubGraph({ files, lora, ratio = '16:9' }) {
  const [w, hh] = LTX_SIZES[ratio] || LTX_SIZES['16:9'];
  const n = (c, i) => ({ class_type: c, inputs: i });
  const guia = (pos, neg, lat, img) => n('LTXAddVideoICLoRAGuide', { positive: pos, negative: neg, vae: ['d_vv', 0], latent: lat, image: img, frame_idx: 0, strength: 1, latent_downscale_factor: 1, crop: 'disabled', use_tiled_encode: true, tile_size: 256, tile_overlap: 64 });
  return {
    d_te: n('CLIPLoader', { clip_name: files.te, type: 'ltxv', device: 'default' }),
    d_pos: n('CLIPTextEncode', { clip: ['d_te', 0], text: 'CALIMA_DESC' }),
    d_neg: n('CLIPTextEncode', { clip: ['d_te', 0], text: 'pc game, console game, video game, cartoon, childish, ugly, worst quality, blurry, distorted, subtitles, text' }),
    d_un: n('UNETLoader', { unet_name: files.unet, weight_dtype: 'default' }),
    d_lo: n('LTXICLoRALoaderModelOnly', { model: ['d_un', 0], lora_name: lora, strength_model: 1 }),
    d_vv: n('VAELoader', { vae_name: files.vv }), d_va: n('VAELoader', { vae_name: files.va }),
    d_in: n('LoadVideo', { file: 'CALIMA_VID' }), d_c: n('GetVideoComponents', { video: ['d_in', 0] }),
    d_cond: n('LTXVConditioning', { positive: ['d_pos', 0], negative: ['d_neg', 0], frame_rate: ['d_c', 2] }),
    d_r1: n('ImageScale', { image: ['d_c', 0], upscale_method: 'area', width: w / 2, height: hh / 2, crop: 'center' }),
    d_r2: n('ImageScale', { image: ['d_c', 0], upscale_method: 'area', width: w, height: hh, crop: 'center' }),
    d_lat: n('EmptyLTXVLatentVideo', { width: w / 2, height: hh / 2, length: 121, batch_size: 1 }),
    d_g1: guia(['d_cond', 0], ['d_cond', 1], ['d_lat', 0], ['d_r1', 0]),
    d_ae: n('LTXVAudioVAEEncode', { audio: ['d_c', 1], audio_vae: ['d_va', 0] }),
    d_rt1: n('LTXVSetAudioRefTokens', { positive: ['d_g1', 0], negative: ['d_g1', 1], audio_latent: ['d_ae', 0] }),
    d_la: n('LTXVEmptyLatentAudio', { audio_vae: ['d_va', 0], frames_number: 121, frame_rate: 24, batch_size: 1 }),
    d_cat1: n('LTXVConcatAVLatent', { video_latent: ['d_g1', 2], audio_latent: ['d_la', 0] }),
    d_n1: n('RandomNoise', { noise_seed: 43 }), d_ks: n('KSamplerSelect', { sampler_name: 'euler' }),
    d_s1: n('ManualSigmas', { sigmas: '1.0, 0.99375, 0.9875, 0.98125, 0.975, 0.909375, 0.725, 0.421875, 0.0' }),
    d_gd1: n('CFGGuider', { model: ['d_lo', 0], positive: ['d_rt1', 0], negative: ['d_rt1', 1], cfg: 1 }),
    d_k1: n('SamplerCustomAdvanced', { noise: ['d_n1', 0], guider: ['d_gd1', 0], sampler: ['d_ks', 0], sigmas: ['d_s1', 0], latent_image: ['d_cat1', 0] }),
    d_sp1: n('LTXVSeparateAVLatent', { av_latent: ['d_k1', 0] }),
    d_cr1: n('LTXVCropGuides', { positive: ['d_g1', 0], negative: ['d_g1', 1], latent: ['d_sp1', 0] }),
    d_um: n('LatentUpscaleModelLoader', { model_name: 'ltx-2.5-latent-spatial-upscaler-x2-bf16-1.0.safetensors' }),
    d_up: n('LTXVLatentUpsampler', { samples: ['d_cr1', 2], upscale_model: ['d_um', 0], vae: ['d_vv', 0] }),
    d_rt2: n('LTXVSetAudioRefTokens', { positive: ['d_cr1', 0], negative: ['d_cr1', 1], audio_latent: ['d_sp1', 1] }),
    d_g2: guia(['d_rt2', 0], ['d_rt2', 1], ['d_up', 0], ['d_r2', 0]),
    d_cat2: n('LTXVConcatAVLatent', { video_latent: ['d_g2', 2], audio_latent: ['d_rt2', 2] }),
    d_n2: n('RandomNoise', { noise_seed: 42 }),
    d_s2: n('ManualSigmas', { sigmas: '0.909375, 0.725, 0.421875, 0.0' }),
    d_gd2: n('CFGGuider', { model: ['d_lo', 0], positive: ['d_g2', 0], negative: ['d_g2', 1], cfg: 1 }),
    d_k2: n('SamplerCustomAdvanced', { noise: ['d_n2', 0], guider: ['d_gd2', 0], sampler: ['d_ks', 0], sigmas: ['d_s2', 0], latent_image: ['d_cat2', 0] }),
    d_sp2: n('LTXVSeparateAVLatent', { av_latent: ['d_k2', 0] }),
    d_cr2: n('LTXVCropGuides', { positive: ['d_g2', 0], negative: ['d_g2', 1], latent: ['d_sp2', 0] }),
    d_dec: n('VAEDecodeTiled', { samples: ['d_cr2', 2], vae: ['d_vv', 0], tile_size: 512, overlap: 64, temporal_size: 64, temporal_overlap: 8 }),
    d_ad: n('LTXVAudioVAEDecode', { samples: ['d_sp2', 1], audio_vae: ['d_va', 0] }),
    d_v: n('CreateVideo', { images: ['d_dec', 0], audio: ['d_ad', 0], fps: ['d_c', 2] }),
    d_s: n('SaveVideo', { video: ['d_v', 0], filename_prefix: 'calima/CALIMA_TAG', format: 'mp4', codec: 'h264' }),
  };
}
/** Plano con hoja de referencia (LoRA Ingredients de LTX): la cara y la ropa salen de la hoja que monta el servidor; el texto solo cuenta la acción. */
export function ltxIngGraph({ files, lora, ratio }) {
  const [w, hh] = ratio === '9:16' ? [448, 768] : ratio === '1:1' ? [576, 576] : [768, 448];
  const N = 121; const F = 24;
  const n = (c, i) => ({ class_type: c, inputs: i });
  return {
    i_te: n('CLIPLoader', { clip_name: files.te, type: 'ltxv', device: 'default' }),
    l_pos: n('CLIPTextEncode', { clip: ['i_te', 0], text: 'Reference sheet: CALIMA_REFDESC\nGenerated video: CALIMA_IMG. CALIMA_MOV' }),
    i_neg: n('CLIPTextEncode', { clip: ['i_te', 0], text: 'worst quality, inconsistent motion, blurry, jittery, distorted, text, subtitles, watermark, split screen, CALIMA_NEG' }),
    i_cond: n('LTXVConditioning', { positive: ['l_pos', 0], negative: ['i_neg', 0], frame_rate: F }),
    i_un: n('UNETLoader', { unet_name: files.unet, weight_dtype: 'default' }),
    i_lo: n('LoraLoaderModelOnly', { model: ['i_un', 0], lora_name: lora, strength_model: 1 }),
    i_icp: n('GetICLoRAParameters', { iclora_model: ['i_lo', 0] }),
    i_vv: n('VAELoader', { vae_name: files.vv }), i_va: n('VAELoader', { vae_name: files.va }),
    i_img: n('LoadImage', { image: 'CALIMA_HOJA' }),
    i_fit: n('ImageScale', { image: ['i_img', 0], upscale_method: 'lanczos', width: w, height: hh, crop: 'center' }),
    i_rep: n('RepeatImageBatch', { image: ['i_fit', 0], amount: N }),
    i_lat: n('EmptyLTXVLatentVideo', { width: w, height: hh, length: N, batch_size: 1 }),
    i_gd: n('LTXVAddGuide', { positive: ['i_cond', 0], negative: ['i_cond', 1], vae: ['i_vv', 0], latent: ['i_lat', 0], image: ['i_rep', 0], frame_idx: 0, strength: 1, iclora_parameters: ['i_icp', 0] }),
    i_la: n('LTXVEmptyLatentAudio', { audio_vae: ['i_va', 0], frames_number: N, frame_rate: F, batch_size: 1 }),
    i_cat: n('LTXVConcatAVLatent', { video_latent: ['i_gd', 2], audio_latent: ['i_la', 0] }),
    i_nz: n('RandomNoise', { noise_seed: 1 }), i_ks: n('KSamplerSelect', { sampler_name: 'euler_ancestral' }),
    i_sg: n('ManualSigmas', { sigmas: '1.0, 0.99375, 0.9875, 0.98125, 0.975, 0.909375, 0.725, 0.421875, 0.0' }),
    i_g: n('CFGGuider', { model: ['i_lo', 0], positive: ['i_gd', 0], negative: ['i_gd', 1], cfg: 1 }),
    i_k: n('SamplerCustomAdvanced', { noise: ['i_nz', 0], guider: ['i_g', 0], sampler: ['i_ks', 0], sigmas: ['i_sg', 0], latent_image: ['i_cat', 0] }),
    i_sp: n('LTXVSeparateAVLatent', { av_latent: ['i_k', 0] }),
    i_cr: n('LTXVCropGuides', { positive: ['i_gd', 0], negative: ['i_gd', 1], latent: ['i_sp', 0] }),
    i_dec: n('VAEDecodeTiled', { samples: ['i_cr', 2], vae: ['i_vv', 0], tile_size: 512, overlap: 64, temporal_size: 64, temporal_overlap: 16 }),
    i_ad: n('LTXVAudioVAEDecode', { samples: ['i_sp', 1], audio_vae: ['i_va', 0] }),
    i_v: n('CreateVideo', { images: ['i_dec', 0], audio: ['i_ad', 0], fps: F }),
    i_s: n('SaveVideo', { video: ['i_v', 0], filename_prefix: 'calima/CALIMA_TAG', format: 'mp4', codec: 'h264' }),
  };
}
/** Subida de calidad con LTX (LoRA Refine Details, fusión por baldosas): rehace el detalle fino de un plano ya rodado y lo deja en Full HD o 4K. Es el flujo oficial de una pasada. */
export function ltxRefineGraph({ files, lora, salida }) {
  const g = JSON.parse("{ \"r_te\": { \"class_type\": \"CLIPLoader\", \"inputs\": { \"clip_name\": \"gemma4-12b-with-proj-ltx-2.5-comfy-int8-convrot.safetensors\", \"type\": \"ltxv\", \"device\": \"default\" } }, \"r_pos\": { \"class_type\": \"CLIPTextEncode\", \"inputs\": { \"clip\": [ \"r_te\", 0 ], \"text\": \"Sharp cinematic footage, fine skin texture, crisp detail, natural film grain, clean edges, rich contrast.\" } }, \"r_neg\": { \"class_type\": \"CLIPTextEncode\", \"inputs\": { \"clip\": [ \"r_te\", 0 ], \"text\": \"blurry, soft, smeared, low resolution, compression artifacts, oversharpened, haloing\" } }, \"r_cond\": { \"class_type\": \"LTXVConditioning\", \"inputs\": { \"positive\": [ \"r_pos\", 0 ], \"negative\": [ \"r_neg\", 0 ], \"frame_rate\": 24 } }, \"r_un\": { \"class_type\": \"UNETLoader\", \"inputs\": { \"unet_name\": \"ltx-2.5-22b-distilled-transformer-comfy-int8-convrot.safetensors\", \"weight_dtype\": \"default\" } }, \"r_lo\": { \"class_type\": \"LTXICLoRALoaderModelOnly\", \"inputs\": { \"model\": [ \"r_un\", 0 ], \"lora_name\": \"ltx-2.5-22b-ic-lora-refine-details-1.0.safetensors\", \"strength_model\": 1 } }, \"r_vv\": { \"class_type\": \"VAELoader\", \"inputs\": { \"vae_name\": \"ltx-2.5-video-vae-bf16.safetensors\" } }, \"r_in\": { \"class_type\": \"LoadVideo\", \"inputs\": { \"file\": \"CALIMA_VID\" } }, \"r_c\": { \"class_type\": \"GetVideoComponents\", \"inputs\": { \"video\": [ \"r_in\", 0 ] } }, \"r_n\": { \"class_type\": \"ImageFromBatch\", \"inputs\": { \"image\": [ \"r_c\", 0 ], \"batch_index\": 0, \"length\": 121 } }, \"r_ts\": { \"class_type\": \"LTXVGetTilingSizes\", \"inputs\": { \"image\": [ \"r_n\", 0 ], \"width\": 1920, \"height\": 1080, \"frame_count\": 121, \"tile_size\": \"HD\", \"initial_canvas_size\": \"FullHD\", \"output_size\": \"FullHD\" } }, \"r_fit\": { \"class_type\": \"ImageScale\", \"inputs\": { \"image\": [ \"r_n\", 0 ], \"upscale_method\": \"lanczos\", \"width\": [ \"r_ts\", 4 ], \"height\": [ \"r_ts\", 5 ], \"crop\": \"disabled\" } }, \"r_lat\": { \"class_type\": \"EmptyLTXVLatentVideo\", \"inputs\": { \"width\": [ \"r_ts\", 4 ], \"height\": [ \"r_ts\", 5 ], \"length\": 121, \"batch_size\": 1 } }, \"r_gd\": { \"class_type\": \"LTXAddVideoICLoRAGuide\", \"inputs\": { \"positive\": [ \"r_cond\", 0 ], \"negative\": [ \"r_cond\", 1 ], \"vae\": [ \"r_vv\", 0 ], \"latent\": [ \"r_lat\", 0 ], \"image\": [ \"r_fit\", 0 ], \"latent_downscale_factor\": [ \"r_lo\", 1 ], \"frame_idx\": 0, \"strength\": 1, \"crop\": \"disabled\", \"use_tiled_encode\": false, \"tile_size\": 256, \"tile_overlap\": 64, \"use_streaming\": true, \"tile_frames\": [ \"r_ts\", 7 ] } }, \"r_ks\": { \"class_type\": \"KSamplerSelect\", \"inputs\": { \"sampler_name\": \"euler\" } }, \"r_sg\": { \"class_type\": \"ManualSigmas\", \"inputs\": { \"sigmas\": \"1.0, 0.99375, 0.9875, 0.98125, 0.975, 0.909375, 0.725, 0.421875, 0.0\" } }, \"r_k\": { \"class_type\": \"LTXVTiledFusionSampler\", \"inputs\": { \"model\": [ \"r_lo\", 0 ], \"positive\": [ \"r_gd\", 0 ], \"negative\": [ \"r_gd\", 1 ], \"latents\": [ \"r_gd\", 2 ], \"sigmas\": [ \"r_sg\", 0 ], \"sampler\": [ \"r_ks\", 0 ], \"vae\": [ \"r_vv\", 0 ], \"seed\": 42, \"cfg\": 1, \"tile_width\": [ \"r_ts\", 2 ], \"tile_height\": [ \"r_ts\", 3 ], \"overlap_frac\": [ \"r_ts\", 6 ], \"blend_var\": 0.05, \"grid_cycle\": 1, \"tile_frames\": [ \"r_ts\", 7 ], \"canvas_device\": \"auto\" } }, \"r_dec\": { \"class_type\": \"VAEDecodeTiled\", \"inputs\": { \"samples\": [ \"r_k\", 0 ], \"vae\": [ \"r_vv\", 0 ], \"tile_size\": 512, \"overlap\": 64, \"temporal_size\": 128, \"temporal_overlap\": 32 } }, \"r_v\": { \"class_type\": \"CreateVideo\", \"inputs\": { \"images\": [ \"r_dec\", 0 ], \"audio\": [ \"r_c\", 1 ], \"fps\": 24 } }, \"r_s\": { \"class_type\": \"SaveVideo\", \"inputs\": { \"video\": [ \"r_v\", 0 ], \"filename_prefix\": \"calima/CALIMA_TAG\", \"format\": \"mp4\", \"codec\": \"h264\" } } }");
  g.r_te.inputs.clip_name = files.te; g.r_un.inputs.unet_name = files.unet; g.r_vv.inputs.vae_name = files.vv;
  g.r_lo.inputs.lora_name = lora; g.r_ts.inputs.output_size = salida;
  return g;
}
export function animateFiles() {
  const f = { unet: pick(caps.unets, /wan_animate_2/i), lora: pick(caps.loras, /lightx2v_I2V_14B_480p_cfg_step_distill/i), te: pick(caps.clipsSingle, /umt5_xxl/i),
    vae: pick(caps.vaes, /Wan2_1_VAE_bf16/i) || pick(caps.vaes, /wan_2\.1_vae/i) };
  return Object.values(f).every(Boolean) ? f : null;
}
/** Anima la imagen copiando el movimiento del vídeo guía (CALIMA_GUIA): Wan Animate 2 lee el vídeo directamente, sin esqueletos intermedios. */
export function addAnimate(g, src, { files, positive, w, hh, seed, prefix }) {
  Object.assign(g, {
    a_fit: { class_type: 'ImageScale', inputs: { image: src, upscale_method: 'lanczos', width: w, height: hh, crop: 'center' } },
    a_lv: { class_type: 'LoadVideo', inputs: { file: 'CALIMA_GUIA' } },
    a_vc: { class_type: 'GetVideoComponents', inputs: { video: ['a_lv', 0] } },
    a_pose: { class_type: 'ImageScale', inputs: { image: ['a_vc', 0], upscale_method: 'area', width: w, height: hh, crop: 'center' } },
    a_p0: { class_type: 'ImageFromBatch', inputs: { image: ['a_pose', 0], batch_index: 0, length: 1 } },
    a_un: { class_type: 'UNETLoader', inputs: { unet_name: files.unet, weight_dtype: 'default' } },
    a_lo: { class_type: 'LoraLoaderModelOnly', inputs: { model: ['a_un', 0], lora_name: files.lora, strength_model: 1 } },
    a_ca: { class_type: 'WanAnimate2Cache', inputs: { model: ['a_lo', 0], device: 'gpu', dtype: 'int8' } },
    a_ms: { class_type: 'ModelSamplingSD3', inputs: { model: ['a_ca', 0], shift: 5 } },
    a_te: { class_type: 'CLIPLoader', inputs: { clip_name: files.te, type: 'wan' } },
    a_pos: { class_type: 'CLIPTextEncode', inputs: { clip: ['a_te', 0], text: positive } },
    a_neg: { class_type: 'CLIPTextEncode', inputs: { clip: ['a_te', 0], text: NEG } },
    a_pp: { class_type: 'CLIPTextEncode', inputs: { clip: ['a_te', 0], text: 'The person copies the movement of the driving video exactly, background stationary' } },
    a_cvl: { class_type: 'CLIPVisionLoader', inputs: { clip_name: 'clip_vision_h.safetensors' } },
    a_cv: { class_type: 'CLIPVisionEncode', inputs: { clip_vision: ['a_cvl', 0], image: ['a_fit', 0], crop: 'none' } },
    a_cvp: { class_type: 'CLIPVisionEncode', inputs: { clip_vision: ['a_cvl', 0], image: ['a_p0', 0], crop: 'none' } },
    a_vae: { class_type: 'VAELoader', inputs: { vae_name: files.vae } },
    a_w2v: { class_type: 'WanAnimate2ToVideo', inputs: { positive: ['a_pos', 0], negative: ['a_neg', 0], vae: ['a_vae', 0], reference_image: ['a_fit', 0], pose_video: ['a_pose', 0],
      clip_vision_output: ['a_cv', 0], positive_pose: ['a_pp', 0], clip_vision_output_pose: ['a_cvp', 0], width: w, height: hh, length: FRAMES, batch_size: 1, video_frame_offset: 0,
      pose_strength: 1, pose_start_percent: 0, pose_end_percent: 1, reference_image_strength: 1 } },
    a_sig: { class_type: 'BasicScheduler', inputs: { model: ['a_ca', 0], scheduler: 'simple', steps: 6, denoise: 1 } },
    a_ks: { class_type: 'KSamplerSelect', inputs: { sampler_name: 'lcm' } },
    a_k: { class_type: 'SamplerCustom', inputs: { model: ['a_ms', 0], add_noise: true, noise_seed: seed, cfg: 1, positive: ['a_w2v', 0], negative: ['a_w2v', 1], sampler: ['a_ks', 0], sigmas: ['a_sig', 0], latent_image: ['a_w2v', 2] } },
    a_tr: { class_type: 'TrimVideoLatent', inputs: { samples: ['a_k', 0], trim_amount: ['a_w2v', 3] } },
    a_dec: { class_type: 'VAEDecode', inputs: { samples: ['a_tr', 0], vae: ['a_vae', 0] } },
    a_vid: { class_type: 'CreateVideo', inputs: { images: ['a_dec', 0], fps: FPS } },
    a_save: { class_type: 'SaveVideo', inputs: { video: ['a_vid', 0], filename_prefix: prefix, format: 'mp4', codec: 'h264' } },
  });
  return g;
}

export function addWan(g, src, { files, positive, w, hh, seed, prefix }) {
  Object.assign(g, {
    w_fit: { class_type: 'ImageScale', inputs: { image: src, upscale_method: 'lanczos', width: w, height: hh, crop: 'center' } },
    w_hi: { class_type: 'UNETLoader', inputs: { unet_name: files.high, weight_dtype: 'default' } },
    w_lo: { class_type: 'UNETLoader', inputs: { unet_name: files.low, weight_dtype: 'default' } },
    w_hil: { class_type: 'LoraLoaderModelOnly', inputs: { model: ['w_hi', 0], lora_name: files.loraHigh, strength_model: 1 } },
    w_lol: { class_type: 'LoraLoaderModelOnly', inputs: { model: ['w_lo', 0], lora_name: files.loraLow, strength_model: 1 } },
    w_his: { class_type: 'ModelSamplingSD3', inputs: { model: ['w_hil', 0], shift: 5 } },
    w_los: { class_type: 'ModelSamplingSD3', inputs: { model: ['w_lol', 0], shift: 5 } },
    w_te: { class_type: 'CLIPLoader', inputs: { clip_name: files.te, type: 'wan' } },
    w_pos: { class_type: 'CLIPTextEncode', inputs: { clip: ['w_te', 0], text: positive } },
    w_neg: { class_type: 'CLIPTextEncode', inputs: { clip: ['w_te', 0], text: NEG } },
    w_vae: { class_type: 'VAELoader', inputs: { vae_name: files.vae } },
    w_i2v: { class_type: 'WanImageToVideo', inputs: { positive: ['w_pos', 0], negative: ['w_neg', 0], vae: ['w_vae', 0], width: w, height: hh, length: FRAMES, batch_size: 1, start_image: ['w_fit', 0] } },
    w_k1: { class_type: 'KSamplerAdvanced', inputs: { model: ['w_his', 0], add_noise: 'enable', noise_seed: seed, steps: 4, cfg: 1, sampler_name: 'euler', scheduler: 'simple', positive: ['w_i2v', 0], negative: ['w_i2v', 1], latent_image: ['w_i2v', 2], start_at_step: 0, end_at_step: 2, return_with_leftover_noise: 'enable' } },
    w_k2: { class_type: 'KSamplerAdvanced', inputs: { model: ['w_los', 0], add_noise: 'disable', noise_seed: seed, steps: 4, cfg: 1, sampler_name: 'euler', scheduler: 'simple', positive: ['w_i2v', 0], negative: ['w_i2v', 1], latent_image: ['w_k1', 0], start_at_step: 2, end_at_step: 10000, return_with_leftover_noise: 'disable' } },
    w_dec: { class_type: 'VAEDecode', inputs: { samples: ['w_k2', 0], vae: ['w_vae', 0] } },
    w_vid: { class_type: 'CreateVideo', inputs: { images: ['w_dec', 0], fps: FPS } },
    w_save: { class_type: 'SaveVideo', inputs: { video: ['w_vid', 0], filename_prefix: prefix, format: 'mp4', codec: 'h264' } },
  });
  return g;
}

function directorPrompt({ D, from, count, total, lyrics }) {
  const kind = KINDS.find((k) => k.id === D.kind) || KINDS[0];
  const cast = D.chars.filter((c) => c.look.trim()).map((c) => `- ${c.name || 'Character'}: ${c.look.trim()}`).join('\n');
  return `You are a music video director. Plan shots ${from + 1} to ${from + count} of a ${total}-shot music video. Every shot lasts 5 seconds.

Song: ${D.idea.trim() || 'no description given'}
Video type: ${kind.name} (${kind.hint})
Visual style: ${D.look}
${cast ? `Characters (use these exact descriptions when they appear):\n${cast}\n` : ''}${lyrics ? `Lyrics sung during these shots:\n${lyrics}\n` : ''}${D.director.trim() ? `Director notes from the artist: ${D.director.trim()}\n` : ''}
Rules:
- Write everything in English, whatever the language of the song.
- "image": one detailed still frame: who is there with their full look, action, place, light, camera framing. No names, no text on screen.
- "motion": what moves during the 5 seconds and one camera move (slow push in, pan left, orbit, handheld, static...).
- Vary framing between shots: wide, medium, close-up, detail. Keep places and characters consistent along the video.
- All characters are adults.

Answer with JSON only:
{"shots":[{"image":"...","motion":"..."}]}
with exactly ${count} shots.`;
}

// Los estilos de cómic valen también como estilo de vídeo, con el mismo nombre: un cómic y su versión en vídeo se ven iguales.
for (const s of COMIC_STYLES) { if (!LOOKS.includes(s.name)) LOOKS.push(s.name); LOOK_EN[s.name] = s.tags.replace('{prompt}, ', ''); }

export function initVideo(ctx) {
  // Opciones de producción: lo que eliges aquí vale para todo lo que se ruede a partir de ahora (videoclips, series, películas, shorts y lo que venga de un cómic).
  const PERFILES = [['', 'A mi manera', null], ['borrador', 'Borrador rápido', { cont: false, cand: false, sup: false, q: 0, smooth: false }], ['equilibrado', 'Equilibrado', { cont: true, cand: false, sup: true, q: 720, smooth: false }], ['maxima', 'Máxima calidad', { cont: true, cand: true, sup: true, q: 1080, smooth: false }]];
  const PERFIL_NOTA = { '': 'Tú decides cada opción.', borrador: 'Para probar ideas: sin repasos ni tomas extra. Lo más rápido y barato.', equilibrado: 'Planos encadenados y supervisor, en HD. El punto medio para el día a día.', maxima: 'Planos encadenados, dos tomas por plano, supervisor y Full HD. Tarda más del doble: para la versión final.' };
  // Plantillas de historia: [id, nombre, ajustes del proyecto, idea de ejemplo]. Solo ponen lo que existe en esta instalación.
  const PLANTILLAS = [['trailer', '🎬 Tráiler de cine', { look: 'Cine', paleta: 'teal', luz: 'clave_baja', cuerpo: '35mm', lente: 'anamorfica', tempo: 'nervioso', genero: 'thriller', kind: 'trailer' }, 'El tráiler de una película: un secreto, una persecución y una última imagen que lo cambia todo.'],
    ['noir', '🕵️ Noir canario', { look: 'Cine', paleta: 'blanqueado', luz: 'clave_baja', cuerpo: '35mm', lente: 'vintage', epoca: '50s', tempo: 'pausado', genero: 'policiaco', kind: 'historia' }, 'Un detective cansado busca a una cantante desaparecida en un puerto de Canarias.'],
    ['infantil', '🧸 Cuento infantil', { look: 'Animación 3D', paleta: 'pastel', luz: 'clave_alta', tempo: 'pausado', genero: 'fantasia', kind: 'historia' }, 'Una cabra pequeña de Fuerteventura quiere ver el mar por primera vez.'],
    ['anime', '⚔️ Anime épico', { look: 'Anime', paleta: 'crepusculo', luz: 'dorada', tempo: 'nervioso', genero: 'fantasia', kind: 'historia' }, 'Una guerrera guanche defiende su isla de una tormenta que tiene voluntad propia.'],
    ['terror', '🩸 Terror', { look: 'Terror gótico', paleta: 'niebla', luz: 'fluor', cuerpo: '16mm', lente: 'tele', tempo: 'pausado', genero: 'terror', kind: 'historia' }, 'Un vigilante nocturno oye pasos en un hotel vacío fuera de temporada.'],
    ['western', '🤠 Western volcánico', { look: 'Western', paleta: 'volcan', luz: 'dorada', cuerpo: '35mm', lente: 'anamorfica', epoca: '20s', genero: 'western', kind: 'historia' }, 'Dos hermanos se juegan un pozo de agua en un pueblo entre volcanes.'],
    ['darkfantasy', '🗡️ Dark fantasy 1984', { look: 'Dark fantasy 1984', paleta: 'niebla', luz: 'clave_baja', cuerpo: '35mm', lente: 'anamorfica', epoca: '80s', tempo: 'pausado', genero: 'fantasia', kind: 'historia' }, 'Una hechicera guanche cruza un malpaís encantado para recuperar la luz que le robó un rey de obsidiana.'],
    ['scifi', '🚀 Ciencia ficción retro', { look: 'Cine', paleta: 'lluvia_neon', luz: 'practica', cuerpo: 'digital', lente: 'anamorfica', epoca: '80s', genero: 'scifi', kind: 'historia' }, 'Una mecánica encuentra en el desguace un robot que recuerda el futuro.'],
    ['documental', '🌋 Documental', { look: 'Documental', paleta: 'tierra', luz: 'suave', cuerpo: 'digital', lente: 'tele', apert: 'f4', tempo: 'pausado', genero: 'drama', kind: 'visual' }, 'Un día en la vida de un pastor de cabras en las montañas de la isla.'],
    ['anuncio', '🛍️ Anuncio', { look: 'Cine', paleta: 'contraste', luz: 'estudio', cuerpo: 'digital', lente: 'nitida', apert: 'f14', tempo: 'nervioso', genero: 'comedia', kind: 'anuncio' }, 'Anuncio de un queso majorero: del pastor a la mesa, con una sola frase al final.'],
    ['clip', '🎤 Videoclip urbano', { look: 'Cine', paleta: 'lluvia_neon', luz: 'practica', cuerpo: 'digital', lente: 'angular', tempo: 'nervioso', kind: 'actuacion' }, 'El artista canta por la ciudad de noche; cada estribillo cambia de sitio.']];
  const ponPlantilla = (pl) => {
    const a = pl[2]; const vale = (lista, v) => !v || lista.some((x) => x[0] === v);
    if (a.look && LOOKS.includes(a.look)) D.look = a.look;
    for (const [k, lista] of [['paleta', PALETAS], ['luz', LUCES], ['cuerpo', CUERPOS], ['lente', LENTES], ['apert', APERTURAS], ['epoca', EPOCAS], ['tempo', TEMPOS]]) D[k] = vale(lista, a[k]) ? (a[k] || '') : '';
    D.genero = a.genero && GENEROS.some((g) => g[0] === a.genero) ? a.genero : '';
    if (a.kind && KINDS.some((x) => x.id === a.kind)) D.kind = a.kind;
    if (!D.idea.trim()) D.idea = pl[3];
    D.plantilla = pl[0];
  };
  const CLAVES_PROD = ['perfil', 'ratio', 'look', 'paleta', 'luz', 'cuerpo', 'lente', 'apert', 'epoca', 'tempo', 'genero', 'trans', 'transVel', 'color', 'fx', 'fx2', 'iguala', 'cont', 'cand', 'sup', 'rev', 'guiado', 'q', 'smooth', 'fade', 'sonidoLtx'];
  const prod = () => store.get('produccion', {});
  const notasFijas = () => String(prod().notas || '').trim();
  const ponPerfil = (o, id) => { o.perfil = id || ''; const p = (PERFILES.find((x) => x[0] === id) || [])[2]; if (p) Object.assign(o, p); return o; };
  const deProd = () => { const o = {}; const g = prod(); for (const k of CLAVES_PROD) if (g[k] !== undefined && g[k] !== null) o[k] = g[k]; if (o.look && !LOOKS.includes(o.look)) delete o.look; return o; };
  function opciones(volver) {
    ctx.sheet('Opciones de producción', (sh) => {
      const G = prod();
      const guarda = () => store.set('produccion', G);
      const sel2 = (opts, value, set) => h('select', { 'aria-label': 'Elegir', onchange: (e) => { set(e.target.value); guarda(); sh.redraw(); } }, opts.map(([v, t]) => h('option', { value: v, selected: String(v) === String(value ?? '') }, t)));
      const sino = (k, titulo, nota, defecto) => h('button.row', { onclick: () => { G[k] = !(G[k] ?? defecto); G.perfil = ''; guarda(); sh.redraw(); } }, h('span', titulo, h('small', nota)), h('em', (G[k] ?? defecto) ? 'Sí' : 'No'));
      sh.body.replaceChildren(
        h('p.note', 'Lo que pongas aquí es el punto de partida de cada proyecto nuevo: videoclips, series, películas, shorts y lo que pases de un cómic a vídeo. Dentro de cada proyecto se puede cambiar.'),
        h('h3', 'Perfil'),
        h('div.chips', { style: { margin: 0, padding: '0 0 4px', flexWrap: 'wrap' } }, PERFILES.map(([id, nombre]) => h('button', { class: (G.perfil || '') === id ? 'chip on' : 'chip', onclick: () => { ponPerfil(G, id); guarda(); sh.redraw(); } }, nombre))),
        h('p.note', PERFIL_NOTA[G.perfil || '']),
        h('h3', 'Imagen'),
        h('div.row', h('span', 'Formato'), sel2([['', 'El de cada tipo de vídeo'], ['16:9', 'Horizontal 16:9'], ['9:16', 'Vertical 9:16'], ['1:1', 'Cuadrado 1:1']], G.ratio, (v) => { G.ratio = v || undefined; })),
        h('div.row', h('span', 'Estilo', h('small', 'Si eliges uno, la IA ya no lo decide por ti.')), sel2([['', 'Que lo decida la IA'], ...LOOKS.map((l) => [l, l])], G.look, (v) => { G.look = v || undefined; })),
        h('div.row', h('span', 'Paleta fija'), sel2(PALETAS.map((x) => [x[0], x[1]]), G.paleta, (v) => { G.paleta = v; })),
        h('div.row', h('span', 'Luz fija'), sel2(LUCES.map((x) => [x[0], x[1]]), G.luz, (v) => { G.luz = v; })),
        h('h3', 'Rodaje'),
        sino('cont', 'Encadenar los planos', 'Cada plano del mismo sitio nace del último fotograma del anterior. Suma en torno a un minuto por plano.', false),
        sino('cand', 'Dos tomas por plano', 'La IA saca dos imágenes y elige la buena antes de animar. Suma en torno a un minuto por plano.', false),
        sino('sup', 'Supervisor de calidad', 'Al acabar, la IA repasa cada plano y repite los que fallan.', true),
        sino('guiado', 'Modo guiado: primero el guion gráfico', 'Saca la imagen de cada plano, la apruebas y luego se anima. Ahorra gráfica.', false),
        sino('rev', 'Parar para revisar antes de montar', 'Te enseña una hoja con todos los planos y montas tú.', false),
        h('h3', 'Montaje'),
        h('div.row', h('span', 'Transición'), sel2(TRANS, G.trans ?? 'fundido', (v) => { G.trans = v; })),
        h('div.row', h('span', 'Velocidad de la transición'), sel2(TRANS_VEL, G.transVel ?? 0.45, (v) => { G.transVel = Number(v); })),
        h('div.row', h('span', 'Color de cine'), sel2(COLORES, G.color, (v) => { G.color = v; })),
        h('div.row', h('span', 'Efecto'), sel2(FX, G.fx, (v) => { G.fx = v; })),
        sino('iguala', 'Igualar el color entre planos', 'Acerca luz, tinte, saturación y contraste de un plano a otro.', true),
        sino('fade', 'Abrir y cerrar con fundido', 'El vídeo entra desde negro y se va a negro.', true),
        h('div.row', h('span', 'Calidad'), sel2(QUAL, G.q ?? 0, (v) => { G.q = Number(v); G.perfil = ''; })),
        ltxFiles() ? h('div.row', h('span', 'Sonido propio de los planos'), sel2([['', 'Automático'], ['si', 'Mantenerlo'], ['no', 'Quitarlo']], G.sonidoLtx, (v) => { G.sonidoLtx = v || undefined; })) : null,
        h('h3', 'Notas fijas para el director'),
        h('textarea.inp', { placeholder: 'Lo que debe respetar en todos tus rodajes: «nada de texto en pantalla», «planos largos», «siempre acaba en un plano general»…', value: G.notas || '', maxLength: 600, onchange: (e) => { G.notas = e.target.value.trim(); guarda(); } }),
        h('button.btn', { style: { background: 'var(--calima)' }, onclick: () => { if (busy || running > 0 || piloting) return toast('Hay un rodaje en marcha: espera a que termine.'); Object.assign(D, deProd()); if (G.look) D.auto = { ...(D.auto || {}), look: false }; save(); paint(); sh.close(); toast('Opciones puestas en el proyecto abierto.'); volver?.(); } }, 'Ponerlas también en el proyecto abierto'),
        h('button.btn.ghost', { onclick: () => { if (!confirm('¿Volver a las opciones de fábrica?')) return; store.set('produccion', {}); sh.close(); opciones(volver); } }, 'Volver a las de fábrica'));
    });
  }

  const blank = () => { const o = blank0(); const g = deProd(); Object.assign(o, g); if (g.look) o.auto = { ...o.auto, look: false }; return o; };
  const blank0 = () => ({
    id: 'v' + Date.now().toString(36), ver: 0, segs: null, idea: '', lyrics: '', director: '', kind: 'historia', look: 'Cine', ratio: '16:9',
    span: 'full', custom: 60, start: 0, fade: true, auto: { kind: true, look: true }, job: null, song: null, chars: [], shots: [], final: null,
    lips: 'auto', dance: 'auto', asked: false, trans: 'fundido', fx: '', q: 0, smooth: false, places: [], props: [], palette: '', motor: 'ltx',
  });
  let D = Object.assign(blank(), { graficas: store.get('graficas', 1) }, store.get('video', {}));
  let apoyando = false;      // lanzando gráficas de apoyo (para no lanzar dos veces)
  if (D.motor === undefined && !D.shots.length) D.motor = 'ltx';      // LTX-2.5 es el motor de partida; Wan queda como alternativa (y entra solo si LTX no está en el volumen)
  D.auto = D.auto || { kind: false, look: false };
  D = Object.assign({ lips: 'auto', dance: 'auto', asked: false, trans: 'fundido', fx: '', q: 0, smooth: false, places: [], props: [], palette: '' }, D);
  // Cada videoclip y cada podcast es un proyecto: se guarda solo y se puede volver a abrir para cambiarlo.
  const projs = () => store.get('proyectos', {});
  const keep = (tipo, data) => {
    if (!(data.song || data.audio || data.shots?.length || (data.idea || '').trim())) return;
    const all = projs();
    all[data.id] = { id: data.id, tipo, t: Date.now(), nombre: data.nombre || data.song?.name || data.audio?.name || (data.idea || '').slice(0, 40) || 'Sin nombre', data };
    const ids = Object.keys(all).sort((a, b) => all[b].t - all[a].t);
    ids.slice(40).forEach((id) => delete all[id]);
    store.set('proyectos', all);
  };
  const save = () => { store.set('video', D); keep('clip', D); };
  let audio = null;            // File de la canción (solo en memoria: hay que volver a elegirla tras recargar)
  let busy = '';
  let running = 0;
  let stopAll = false;
  let piloting = false;
  let following = false;
  let prog = null;            // avance que va contando la gráfica
  const thumbs = new Map();    // índice de plano -> URL de la imagen fija
  const owns = new Map();      // índice de plano -> imagen propia lista para viajar (solo en memoria)
  const refs = new Map();      // nombre de archivo -> { blob, url } de la imagen de referencia de un personaje (solo en memoria hasta subirla)
  let hoja = null;             // hoja de contactos de la última revisión (solo en memoria)
  const bocetos = new Map();   // modo guiado: nombre del boceto → imagen en memoria
  async function cargaBocetos() {
    const names = D.shots.map((x) => x.boceto).filter((n) => n && !bocetos.has(n));
    if (!names.length) return;
    try {
      const r = await runJob({ op: 'minis', pid: D.id, names, ancho: 360 });
      for (const [n, b64] of Object.entries(r.minis || {})) bocetos.set(n, URL.createObjectURL(b64Blob(b64, 'image/jpeg')));
    } catch { /* sin miniaturas: se pueden pedir otra vez */ }
    paint();
  }
  /** Modo guiado: el guion gráfico (solo imágenes, rápido y barato) para aprobar antes de gastar gráfica en animar. */
  function panelBocetos() {
    if (!D.guiado || D.storyOk === D.ver || !D.shots.some((x) => x.boceto)) return null;
    const working = !!busy || running > 0 || piloting;
    const marcados = new Set(D.rebocetar || []);
    const sinVer = D.shots.some((x) => x.boceto && !bocetos.has(x.boceto));
    return [h('h3', 'Guion gráfico'),
      h('p.note', 'Así va a quedar cada plano. Toca los que no te cuadren para repetir su imagen; cuando estén todos bien, dale a animar. Si quieres cambiar qué pasa en un plano, edítalo en «Planos» y márcalo.'),
      sinVer ? h('button.btn.ghost', { disabled: working, onclick: cargaBocetos }, 'Ver las imágenes') : null,
      h('div', { style: { display: 'grid', gridTemplateColumns: 'repeat(2, 1fr)', gap: '8px', margin: '8px 0' } }, D.shots.map((x, i) => {
        const n = i + 1; const on = marcados.has(n);
        return h('button', { disabled: working, style: { padding: 0, border: on ? '3px solid var(--calima)' : '1px solid var(--line, #333)', borderRadius: '10px', overflow: 'hidden', background: 'none', textAlign: 'left' },
          onclick: () => { const l = new Set(D.rebocetar || []); if (l.has(n)) l.delete(n); else l.add(n); D.rebocetar = [...l].sort((a, b) => a - b); save(); paint(); } },
          x.boceto && bocetos.has(x.boceto) ? h('img', { src: bocetos.get(x.boceto), alt: `Plano ${n}`, style: { width: '100%', display: 'block' } }) : h('div', { style: { aspectRatio: '16/9', display: 'grid', placeItems: 'center', fontSize: '12px', opacity: 0.7 } }, x.boceto ? '…' : 'Sin imagen'),
          h('small', { style: { display: 'block', padding: '4px 6px' } }, `${n}${on ? ' · se repite' : ''}${x.cam ? ' · ' + ((CAMARAS.find((c) => c[0] === x.cam) || [])[1] || '') : ''}`));
      })),
      (D.rebocetar || []).length ? h('button.btn.ghost', { disabled: working, onclick: () => autopilot(true) }, `Repetir ${D.rebocetar.length === 1 ? 'la imagen marcada' : `las ${D.rebocetar.length} imágenes marcadas`}`) : null,
      h('button.btn', { disabled: working, style: { background: 'var(--calima)' }, onclick: () => { D.storyOk = D.ver; D.rebocetar = []; save(); autopilot(true); } }, `Aprobar y animar los ${D.shots.length} planos`)];
  }
  const cola = () => store.get('cola', []);      // lo que se hace solo cuando acabe el trabajo en marcha
  const tramo = () => D.beat?.shot || SHOT;      // con cortes al compás cada plano dura un número par de golpes
  /** Lo que de verdad ha gastado un proyecto: segundos de gráfica que apuntó el servidor, al precio de cada una. */
  const gasto = (g) => {
    const e = Object.entries(g || {});
    if (!e.length) return '';
    const seg = e.reduce((a, [, v]) => a + v, 0);
    const usd = e.reduce((a, [k, v]) => a + v * precioSeg(k), 0);
    return `${Math.max(1, Math.round(seg / 60))} min de gráfica (${e.map(([k]) => k.replace(/^NVIDIA\s+/i, '')).join(', ')}), unos ${usd.toFixed(2)} $`;
  };

  const duration = () => {
    if (D.span === 'full' && D.start) D.start = 0;      // canción entera es desde el segundo cero
    const song = D.song?.duration || 0;
    if (D.span === '30') return song ? Math.min(30, Math.max(5, song - D.start)) : 30;
    if (D.span === 'custom') return Math.max(5, Math.min(Number(D.custom) || 30, song ? song - D.start : 600));
    return song ? Math.max(5, song - D.start) : 30;
  };
  const shotCount = () => Math.min(120, Math.ceil(duration() / SHOT));
  const llmName = () => caps.clipsSingle.find((n) => /qwen3\.?5.*(4b|9b)/i.test(n)) || caps.clipsSingle.find((n) => /qwen3\.?5|gemma4/i.test(n));
  const llmGrande = () => caps.clipsSingle.find((n) => /qwen3\.?5.*9b/i.test(n)) || llmName();      // el director y los guiones, con el modelo local grande si está
  const doneCount = () => D.shots.filter((s) => s.state === 'done').length;

  async function ask(prompt, max, image, grande, sabio) {      // sabio: preguntas de cultura (títulos reales, años): el 9B se inventa mucho menos que el 4B
    if (cerebro.enUso()) {        // con el cerebro en la nube no hace falta la gráfica para pensar
      try { return await cerebro.pide(prompt, { max, imagen: image?.file || null }); } catch (e) { if (e.status === 401 || e.status === 403) toast(e.message, 6000); }
    }
    const llm = sabio || grande ? llmGrande() : llmName();
    if (!llm) throw new Error('Falta el modelo de texto en el volumen (qwen3.5 en models/text_encoders).');
    const input = { op: 'prompt', workflow: llmGraph({ llm, prompt, image: image?.image, maxLength: max, seed: Math.floor(Math.random() * 2 ** 31) }) };
    if (image) input.images = [image.file];
    const out = await runJobRapido(input, 10 * 60000);      // una sola petición que espera la respuesta: sin la pausa fija entre preguntas
    return (out.text || []).join('\n');
  }

  // Series, películas y shorts: escriben su guion en su apartado y cada capítulo, acto o short se rueda como un proyecto del director.
  function rodarHistoria(data, voz = true) {
    if (busy || running > 0 || piloting || D.job) { toast('Hay un rodaje en marcha: espera a que termine antes de empezar otro.', 6000); return null; }
    D = Object.assign(blank(), data, { auto: { kind: false, look: false }, asked: true, ...(voz ? { lips: 'no', dance: 'no', habla: true, sonidoLtx: 'si' } : {}) });      // los personajes dicen las frases del guion y el montaje conserva esa voz audio = null; thumbs.clear(); owns.clear(); save();
    for (const c of D.chars) if (c.pj && !c.ref) { c.ref = `ref-${Date.now().toString(36)}${Math.random().toString(36).slice(2, 5)}.jpg`; c.refUp = false; }      // los que vienen del reparto guardado traen su imagen de referencia
    save(); refsDeGuardados();
    mode = 'clip'; store.set('videoMode', mode); show();
    toast(voz ? 'Rodaje preparado con su guion, su género y sus personajes. Repásalo y dale a hacerlo entero.' : 'Videoclip preparado con la historia y los personajes del cómic. Sube la canción y dale a crearlo.', 7000);
    return D.id;
  }
  const rodajeDe = (pid) => { const p = projs()[pid]; if (!p || !p.data) return null; const sh = p.data.shots || []; return { total: sh.length, hechos: sh.filter((x) => x.state === 'done').length, final: !!p.data.final }; };
  /** Un cómic ya escrito pasa a vídeo: serie (un capítulo por página), película (sus páginas en tres actos), short o videoclip, con los mismos personajes, la historia y los diálogos. */
  function deComic(tipo, sc, idea, estiloId) {
    const look = estiloId && typeof estiloId === 'object' ? estiloId.name : (COMIC_STYLES.find((s) => s.id === estiloId) || {}).name;      // el mismo estilo del cómic, con su mismo nombre
    const estilo = LOOKS.includes(look) ? look : 'Cine';
    const pj = sc.characters.filter((c) => c.name && c.look).map((c) => ({ name: c.name, rol: '', look: c.look, ...(c.pj ? { pj: c.pj } : {}), ...(c.upload ? { upload: true } : {}) }));
    let n = 0;
    const guion = (pags) => pags.flatMap((p) => p.panels.map((x) => [`ESCENA ${++n}. ${x.scene}`, x.caption ? `NARRADOR: «${x.caption}»` : '', ...x.dialogue.map((d) => `${String(d.who || 'VOZ').toUpperCase()}: «${d.text}»`)].filter(Boolean).join('\n'))).join('\n\n');
    const cierre = (pags) => { const u = pags[pags.length - 1].panels; const x = u[u.length - 1]; return x ? (x.caption || (x.dialogue[0] && x.dialogue[0].text) || '') : ''; };
    const parte = (pags, titulo) => { n = 0; return { titulo, sinopsis: pags.map((p) => p.summary).join(' '), giro: '', final: cierre(pags), guion: guion(pags) }; };
    const pags = sc.pages.filter((p) => p.panels.length);
    if (!pags.length) return toast('Ese cómic no tiene páginas escritas.');
    if (tipo === 'clip') {
      n = 0;
      rodarHistoria({ nombre: sc.title, idea: pags.map((p) => p.summary).join(' '), director: `Tell this story in order, one shot per scene:\n${guion(pags).slice(0, 2600)}`, kind: 'historia', look: estilo, chars: pj.map((c) => ({ name: c.name, look: c.look, ...(c.pj ? { pj: c.pj } : {}), ...(c.upload ? { upload: true } : {}) })) }, false);
      return;
    }
    let partes;
    if (tipo === 'serie') partes = pags.slice(0, 12).map((p, i) => parte([p], `Capítulo ${i + 1}`));
    else if (tipo === 'peli') { const t = Math.ceil(pags.length / 3); partes = [pags.slice(0, t), pags.slice(t, 2 * t), pags.slice(2 * t)].filter((g) => g.length).map((g, i) => parte(g, ['Planteamiento', 'Nudo', 'Desenlace'][i])); while (partes.length < 3) partes.push({ titulo: ['Planteamiento', 'Nudo', 'Desenlace'][partes.length], sinopsis: '', giro: '', final: '', guion: '' }); }
    else partes = [parte(pags, sc.title)];
    historias.importa({ tipo, titulo: sc.title, idea: idea || pags.map((p) => p.summary).join(' '), look: estilo, logline: pags[0].summary, mundo: '', personajes: pj, partes, dur: tipo === 'peli' ? 60 : 30, genero: 'comedia', giros: 0 });
    mode = tipo; store.set('videoMode', mode); show();
    toast({ serie: 'Serie creada: un capítulo por página del cómic, con su guion. Repasa el género y dale a «Rodar».', peli: 'Película creada: las páginas del cómic repartidas en tres actos, con su guion.', short: 'Short creado con la historia del cómic. Recorta el guion a lo esencial antes de rodar.' }[tipo], 8000);
  }

  /** Une los finales ya montados de varios rodajes (capítulos, actos) en un solo vídeo y lo trae a la galería. */
  async function unirPartes(pids, titulo) {
    if (busy || running > 0 || piloting) { toast('Hay un trabajo en marcha: espera a que termine.'); return false; }
    try {
      const out = await runJob({ op: 'unir', items: pids.map((pid) => ({ pid, name: 'final.mp4' })), pid: pids[0], out: 'unido.mp4' }, 2 * 3600000);
      if (out.error || !out.name) throw new Error(out.detail?.message || 'La gráfica no devolvió el vídeo unido.');
      await fetchFinal({ name: out.name, size: out.size || 2e9 }, out.pid || pids[0], { name: titulo, prompt: `Completo: ${titulo}` });
      return true;
    } catch (e) { toast(e.message || explain(e), 9000); return false; }
  }
  const historias = initHistorias({ ctx, ask: (p, max, sabio) => ask(p, max, null, true, sabio), llmOk: () => !!llmName(), LOOKS, LOOK_EN, rodar: rodarHistoria, rodaje: rodajeDe, abrirRodaje: (pid) => editar(pid), unir: unirPartes });
  function pickSong(file) {
    if (!file) return;
    const url = URL.createObjectURL(file);
    const a = new Audio();
    a.preload = 'metadata';
    a.onloadedmetadata = () => {
      audio = file;
      D.song = { name: file.name, size: file.size, duration: Math.round(a.duration * 10) / 10, uploaded: false };
      D.start = 0; D.final = null; delete D.segs; D.lyrics = '';
      URL.revokeObjectURL(url); save(); paint();
    };
    a.onerror = () => { URL.revokeObjectURL(url); toast('No pude leer ese audio. Prueba con MP3, M4A o WAV.', 5000); };
    a.src = url;
  }

  // Ficha del personaje: la IA mira la imagen y saca un JSON en inglés con lo que no puede cambiar de un plano a otro. De ahí sale el aspecto que se pega en cada plano.
  const FICHA_Q = 'Look at the main character in this picture and write its character sheet for an image generator. ENGLISH only, short concrete phrases, exact colors. Describe only what you see. Answer with JSON only:\n{"kind":"human, or what it is: cat, dog, robot, monster, cartoon animal...","gender":"man, woman, or empty if not human","age":"apparent age, always adult for humans","hair":"color, length and style (or fur color and pattern)","facial_hair":"","face":"shape, eyebrows, nose, lips","eyes":"color and shape","skin":"tone","build":"height and body type","distinctive":"marks, scars, tattoos, glasses, or empty","clothes":"each garment with its color, or empty if not visible","accessories":"hat, jewelry, bag, weapon, or empty","art_style":"photo, anime, comic, 3D, painting..."}';
  const lookDeFicha = (f) => {
    const humano = !f.kind || /human|person|man|woman/i.test(f.kind);
    return [humano ? 'adult ' + (f.gender || 'person') : f.kind, humano ? f.age : '', f.hair, f.facial_hair, f.face, f.eyes && (/eye/i.test(f.eyes) ? f.eyes : f.eyes + ' eyes'), humano && f.skin && (/skin/i.test(f.skin) ? f.skin : f.skin + ' skin'), f.build, f.distinctive, f.clothes && 'wearing ' + String(f.clothes).replace(/^wearing\s+/i, ''), f.accessories]
      .map((x) => String(x || '').trim()).filter((x) => x && !/^(none|empty|n\/a|not visible|no)$/i.test(x)).join(', ').replace(/\s+/g, ' ').slice(0, 420);
  };
  /** Mira una imagen (blob, o una ya subida) y devuelve la ficha en JSON y el aspecto en una frase. */
  async function fichaDe(blob, subida) {
    const up = subida || await uploadRef(await toJpeg(blob), `pj-${Date.now().toString(36)}.jpg`);
    const raw = await ask(FICHA_Q, 500, up);
    let ficha = null;
    try { ficha = parseJson(raw); } catch { /* texto libre */ }
    if (ficha && typeof ficha === 'object' && !Array.isArray(ficha)) {
      // el modelo a veces devuelve listas u objetos («clothes»: [{item, color}]): se aplanan a una frase, con el color delante
      const plano = (v) => (Array.isArray(v) ? v.map(plano).filter(Boolean).join(', ') : v && typeof v === 'object' ? [v.color, ...Object.entries(v).filter(([k]) => k !== 'color').map(([, x]) => plano(x))].filter(Boolean).join(' ') : String(v ?? '').trim());
      for (const k of Object.keys(ficha)) ficha[k] = plano(ficha[k]).slice(0, 200);
      return { ficha, look: lookDeFicha(ficha) };
    }
    return { ficha: null, look: raw.replace(/\s+/g, ' ').trim().slice(0, 420) };
  }
  // Los personajes guardados sacan su ficha solos, de uno en uno para no llenar la cola de la gráfica.
  let colaFichas = Promise.resolve();
  function pjFicha(id, pisar = true) {
    colaFichas = colaFichas.then(async () => {
      try {
        if (!llmName()) return;
        const p = (await gallery.all()).find((x) => x.id === id); const b = p && await gallery.blob(id);
        if (!b) return;
        const r = await fichaDe(b);
        if (!r.ficha) return;
        const q = (await gallery.all()).find((x) => x.id === id) || p;      // por si lo editaron mientras tanto
        q.ficha = r.ficha;
        if (r.look && (pisar || !String(q.look || '').trim())) { if (String(q.look || '').trim() && q.look !== r.look) q.lookAntes = q.look; q.look = r.look; }
        await gallery.put(q, b); pjCarga();
        for (const c of D.chars) if (c.pj === id) { c.ficha = q.ficha; c.look = q.look; }
        save();
      } catch { /* se queda con el aspecto escrito */ }
    });
    return colaFichas;
  }

  /** Mi estilo: la IA mira de una a cuatro imágenes (de la galería o subidas) y saca el estilo que tienen en común, con su paleta. Queda guardado como un estilo más. */
  function estiloDeImagenes() {
    ctx.sheet('Crear un estilo con imágenes', async (sh) => {
      const elegidas = [];      // { blob, url }
      const nombre = h('input.inp', { type: 'text', placeholder: 'Nombre del estilo (si lo dejas vacío, lo pone la IA)', maxLength: 30 });
      const tira2 = h('div', { style: { display: 'grid', gridTemplateColumns: 'repeat(4, 1fr)', gap: '6px', margin: '8px 0' } });
      const estado = h('p.note');
      const boton = h('button.btn', { style: { background: 'var(--calima)' } }, 'Sacar el estilo');
      const pinta = () => { tira2.replaceChildren(...elegidas.map((x, k) => h('button', { style: { padding: 0, borderRadius: '10px', overflow: 'hidden', aspectRatio: '1', border: '2px solid var(--calima)' }, title: 'Quitar', onclick: () => { elegidas.splice(k, 1); pinta(); } }, h('img', { src: x.url, alt: '', style: { width: '100%', height: '100%', objectFit: 'cover', display: 'block' } })))); boton.disabled = !elegidas.length; estado.textContent = elegidas.length ? `${elegidas.length} de 4. Toca una para quitarla.` : 'Elige de una a cuatro imágenes que compartan el aire que buscas.'; };
      const suma = (blob) => { if (elegidas.length >= 4) return toast('Cuatro como mucho.'); elegidas.push({ blob, url: URL.createObjectURL(blob) }); pinta(); };
      const sube = h('input', { type: 'file', accept: 'image/*', multiple: true, hidden: true, onchange: () => { [...sube.files].slice(0, 4).forEach(suma); sube.value = ''; } });
      const fotos = (await gallery.all()).filter((i) => i.kind !== 'video' && i.kind !== 'personaje' && i.thumb).slice(0, 60);
      boton.onclick = async () => {
        boton.disabled = true; estado.textContent = 'Mirando las imágenes… (medio minuto; más si la gráfica arranca en frío)';
        try {
          // todas en un solo cuadro: el modelo las ve juntas y saca lo que tienen en común
          const lado = 512; const cols = elegidas.length > 1 ? 2 : 1; const filas = Math.ceil(elegidas.length / cols);
          const c = document.createElement('canvas'); c.width = lado * cols; c.height = lado * filas; const g = c.getContext('2d'); g.fillStyle = '#000'; g.fillRect(0, 0, c.width, c.height);
          for (let k = 0; k < elegidas.length; k += 1) { const bm = await createImageBitmap(elegidas[k].blob); const e = Math.max(lado / bm.width, lado / bm.height); const w = bm.width * e; const hh = bm.height * e; g.save(); g.beginPath(); g.rect((k % cols) * lado, Math.floor(k / cols) * lado, lado, lado); g.clip(); g.drawImage(bm, (k % cols) * lado + (lado - w) / 2, Math.floor(k / cols) * lado + (lado - hh) / 2, w, hh); g.restore(); }
          const jpg = await new Promise((ok) => c.toBlob(ok, 'image/jpeg', 0.9));
          const up = await uploadRef(jpg, `estilo-${Date.now().toString(36)}.jpg`);
          const res = parseJson(await ask(`This picture is a board of ${elegidas.length} reference image(s). Ignore WHAT they show (people, objects, places) and describe only HOW they look: the shared visual style, so an image and video generator can reproduce that look on any subject. ENGLISH, concrete, no names of artists, films or brands. Answer with JSON only:\n{"name":"short style name in Spanish, 2 or 3 words","style":"medium and technique, rendering, texture, line or grain, lens and depth of field, composition habits; one dense sentence","palette":"the 4 or 5 dominant colors by name and how they are used","light":"type and direction of light, contrast","es":"one sentence in Spanish describing the style for the author"}`, 450, up));
          const en = [res.style, res.palette && 'color palette: ' + res.palette, res.light].map((x) => String(x || '').trim()).filter(Boolean).join(', ').replace(/\s+/g, ' ').slice(0, 520);
          if (!en) throw new Error('La IA no supo describir el estilo. Prueba con otras imágenes.');
          let name = (nombre.value.trim() || String(res.name || '').trim() || 'Mi estilo').slice(0, 30);
          while (LOOKS.includes(name)) name = (name.slice(0, 26) + ' ' + (Math.floor(Math.random() * 90) + 10));
          store.set('looksPropios', [...store.get('looksPropios', []), { name, en, es: String(res.es || '').slice(0, 200) }]);
          LOOKS.push(name); LOOK_EN[name] = en;
          D.look = name; D.auto = { ...(D.auto || {}), look: false }; save(); paint();
          sh.close(); toast(`Estilo «${name}» guardado y puesto en este vídeo. También sale en series, películas y shorts.`, 7000);
        } catch (e) { estado.textContent = e.message || explain(e); boton.disabled = false; }
      };
      sh.body.append(
        h('p.note', 'La IA mira las imágenes y saca lo que tienen en común: técnica, textura, colores y luz. No copia lo que sale en ellas, solo cómo se ven.'),
        nombre, tira2, estado, sube,
        h('button.btn.ghost', { onclick: () => sube.click() }, 'Subir imágenes'),
        fotos.length ? h('h3', 'De tu galería') : null,
        fotos.length ? h('div', { style: { display: 'grid', gridTemplateColumns: 'repeat(4, 1fr)', gap: '6px' } }, fotos.map((it) => h('button', { style: { padding: 0, borderRadius: '10px', overflow: 'hidden', aspectRatio: '1' }, onclick: async () => { const b = await gallery.blob(it.id); if (b) suma(b); } }, h('img', { src: URL.createObjectURL(it.thumb), alt: it.name || '', loading: 'lazy', style: { width: '100%', height: '100%', objectFit: 'cover', display: 'block' } })))) : null,
        boton);
      pinta();
    });
  }

  async function describe(file) {
    busy = 'Mirando al personaje…'; paint();
    try {
      const jpg = await toJpeg(file);
      const up = await uploadRef(jpg, `pj-${Date.now().toString(36)}.jpg`);
      const refName = `ref-${Date.now().toString(36)}.jpg`;
      refs.set(refName, { blob: jpg, url: URL.createObjectURL(jpg) });
      // Ficha del personaje en JSON y en inglés: es lo que se pega en cada plano junto con la imagen de referencia.
      const { ficha, look } = await fichaDe(null, up);
      D.chars.push({ name: `Personaje${D.chars.length + 1}`, look, upload: true, ref: refName, refUp: false, ...(ficha ? { ficha } : {}) });
      save();
    } catch (e) { toast(e.message || explain(e), 6000); }
    busy = ''; paint();
  }

  // ------------------------------------------------------------------ personajes guardados, cámara y creador
  /** Abre la cámara del móvil o del ordenador, deja encuadrar y devuelve la foto. */
  function camara(done) {
    ctx.sheet('Hacer una foto', (sh) => {
      let stream = null; let lado = 'user';
      const v = h('video', { autoplay: true, playsInline: true, muted: true, style: { width: '100%', borderRadius: '12px', background: '#000', minHeight: '220px' } });
      const parar = () => { if (stream) stream.getTracks().forEach((t) => t.stop()); stream = null; };
      const abrir = async () => {
        parar();
        try { stream = await navigator.mediaDevices.getUserMedia({ video: { facingMode: lado, width: { ideal: 1280 }, height: { ideal: 1280 } }, audio: false }); v.srcObject = stream; }
        catch { toast('No tengo permiso para usar la cámara. Dáselo a esta página en el navegador, o sube la foto desde la galería.', 8000); }
      };
      const vigia = setInterval(() => { if (!document.body.contains(v)) { parar(); clearInterval(vigia); } }, 800);
      sh.body.append(v,
        h('p.note', 'De cintura para arriba, mirando a la cámara y con buena luz. Tú mismo, o alguien que te haya dado permiso.'),
        h('button.btn', { style: { background: 'var(--calima)' }, onclick: () => {
          if (!v.videoWidth) return toast('La cámara todavía no está lista.');
          const c = document.createElement('canvas'); c.width = v.videoWidth; c.height = v.videoHeight;
          c.getContext('2d').drawImage(v, 0, 0);
          c.toBlob((b) => { parar(); clearInterval(vigia); sh.close(); if (b) done(b); }, 'image/jpeg', 0.92);
        } }, 'Capturar'),
        h('button.btn.ghost', { onclick: () => { lado = lado === 'user' ? 'environment' : 'user'; abrir(); } }, 'Cambiar de cámara'));
      abrir();
    });
  }
  /** Personajes guardados en este dispositivo (con su imagen), para usarlos en cualquier proyecto. */
  const pjAll = async () => (await gallery.all()).filter((i) => i.kind === 'personaje');
  /** Reparto a la vista: los personajes guardados, con su cara, para elegir quién sale en este vídeo con un toque. */
  let pjLista = []; const pjUrls = new Map();
  async function pjCarga() {
    try { pjLista = (await pjAll()).sort((a, b) => (b.created || 0) - (a.created || 0)); } catch { pjLista = []; }
    for (const p of pjLista) if (p.thumb && !pjUrls.has(p.id)) pjUrls.set(p.id, URL.createObjectURL(p.thumb));
    paint();
  }
  function reparto(working) {
    if (!pjLista.length) return null;
    return h('div', null,
      h('p.note', 'Tu reparto: toca a quien quieras que salga en este vídeo. En naranja, los que ya están dentro.'),
      h('div', { style: { display: 'flex', gap: '10px', overflowX: 'auto', padding: '4px 0 10px', scrollbarWidth: 'none' } }, pjLista.map((p) => {
        const dentro = D.chars.findIndex((c) => c.pj === p.id);
        return h('button', { disabled: working, 'aria-pressed': dentro >= 0 ? 'true' : 'false', style: { flex: 'none', width: '92px', textAlign: 'center', color: 'inherit', touchAction: 'pan-x' },
          onclick: () => {
            if (dentro >= 0) { D.chars.splice(dentro, 1); save(); paint(); return; }
            if (!String(p.look || '').trim()) return toast(`A ${p.name} le falta el aspecto escrito. Ábrelo en «Mis personajes guardados» y descríbelo.`, 6000);
            pjUse(p);
          } },
          h('div', { style: { width: '92px', height: '92px', borderRadius: '16px', overflow: 'hidden', background: 'var(--ceniza)', boxSizing: 'border-box', border: dentro >= 0 ? '3px solid var(--calima)' : '1px solid var(--linea)', opacity: dentro >= 0 ? 1 : 0.75 } },
            pjUrls.has(p.id) ? h('img', { src: pjUrls.get(p.id), alt: '', style: { width: '100%', height: '100%', objectFit: 'cover', display: 'block' } }) : null),
          h('small', { style: { display: 'block', marginTop: '4px', fontSize: '12px', overflow: 'hidden', textOverflow: 'ellipsis', whiteSpace: 'nowrap', color: dentro >= 0 ? 'var(--calima)' : 'var(--polvo)', fontWeight: dentro >= 0 ? 700 : 400 } }, p.name));
      })));
  }
  // ---------------------------------------------------------------- ID entrenado de un personaje (como el Soul ID de Higgsfield)
  /** Plantilla del plano con ID: la imagen la pinta Qwen-Image (el servidor le pone el LoRA del personaje) y se anima igual que las demás. */
  function plantillaPj() {
    const t = plantilla({ qwen: true, texto: 'CALIMA_PJ' });
    return t.workflow ? (conLtx() ? aLtx(t.workflow) : t.workflow) : null;
  }
  const idArchivos = () => {
    const q = qwenFiles(); const unet = pick(caps.unets, /qwen_image_2512/i) || pick(caps.unets, /qwen_image(?!_edit)/i);
    if (!q || !unet) return null;
    return { qwen: { ...q, angulos: pick(caps.loras, /multiple-angles-lora\.safetensors$/i) || lora(/multiple-angles/i) || '' },
      imagen: { unet, te: q.te, vae: q.vae, rayo: pick(caps.loras, /Qwen-Image-2512-Lightning-4steps/i) || '' } };
  };
  const idMsg = new Map();      // personaje guardado → lo que va contando su entreno
  const pjItem = async (id) => (await gallery.all()).find((x) => x.id === id);
  async function pjPatch(id, patch) {      // cambia el personaje guardado y sus copias en el proyecto abierto
    const p = await pjItem(id); const b = p && await gallery.blob(id);
    if (!p || !b) return;
    const pon = (o) => { for (const [k, v] of Object.entries(patch)) if (v === undefined) delete o[k]; else o[k] = v; };
    pon(p); await gallery.put(p, b);
    for (const c of D.chars) if (c.pj === id) pon(c);
    save(); paint();
  }
  async function entrenaId(c) {
    const f = idArchivos();
    if (!f) return toast('Faltan Qwen Image Edit o Qwen-Image en el volumen. Actualiza la lista de modelos en Ajustes.', 7000);
    if (!String(c.name || '').trim()) return toast('Ponle nombre antes de entrenarlo.');
    const otra = !!c.lora;
    ctx.sheet(otra ? `Reentrenar el ID de ${c.name}` : `Entrenar el ID de ${c.name}`, (sh) => {
      sh.body.append(
        h('p', otra ? 'Vuelve a entrenar su LoRA con las mismas imágenes que ya sacó (no las repite) y más pasos, para que se parezca más.'
          : 'Calima saca unas 20 imágenes suyas a partir de su foto (ángulos, gestos, sitios y ropas), tira las que no se parezcan y entrena un LoRA solo para él. Luego, en sus planos, su cara la pone su propio LoRA: aguanta perfiles, planos generales y caras pequeñas.'),
        h('p.note', 'Puedes cerrar la app: sigue entrenando en RunPod y lo recoges al volver. Se guarda en «Mis personajes» y sirve para todos tus proyectos.'),
        h('button.btn', { onclick: async () => { sh.close(); await lanzaId(c, f, false, otra); } }, otra ? 'Reentrenar (≈0,85 $, unos 45 min)' : 'Protagonista: máximo parecido (≈0,95 $, unos 50 min)'),
        otra ? null : h('button.btn.ghost', { onclick: async () => { sh.close(); await lanzaId(c, f, true); } }, 'Secundario: más barato (≈0,50 $, unos 30 min)'));
    });
  }
  async function lanzaId(c, f, ligero, reusar) {
    if (!await sigueGasto(ligero ? 0.5 : 0.95)) return;
    try {
      if (!c.pj) await pjSave(c);      // el ID va con el personaje guardado
      if (!c.pj) return;
      const blob = (c.ref && refs.get(c.ref)?.blob) || await gallery.blob(c.pj);
      if (!blob) return toast('Este personaje no tiene imagen: créala o súbela primero.');
      const ref = (await uploadRef(await fitImage(blob, 1280, 1280), 'pj.jpg')).file.data;
      const t = `${c.look} ${c.ficha?.kind || ''}`;
      const clase = /\b(woman|girl|female|mujer|chica|señora|niña)\b/i.test(t) ? 'woman' : /\b(man|boy|male|hombre|chico|señor)\b/i.test(t) ? 'man' : (c.ficha?.kind && !/human|person/i.test(c.ficha.kind) ? String(c.ficha.kind).toLowerCase().replace(/[^a-z ]/g, '').slice(0, 20) : 'person');
      const previo = reusar && /^calima-pj\/([a-z0-9]+)\.safetensors$/.exec(c.lora || '');
      const slug = previo ? previo[1] : (String(c.name).toLowerCase().normalize('NFD').replace(/[^a-z0-9]/g, '').slice(0, 12) || 'pj') + Date.now().toString(36).slice(-4);
      const res = await rp('/run', { input: { op: 'entrena', nombre: c.name, clase, slug, dibujo: esDibujo(D.look), ref, ...(ligero ? { ligero: true } : {}), ...(previo ? { reusar: true, pasos: 1100 } : {}), ...f } }, 60000);
      await pjPatch(c.pj, { entreno: { id: res.id, t0: Date.now(), slug, clase } });
      toast(`🧬 Entrenando el ID de ${c.name}. Te aviso cuando esté.`, 6000);
      sigueId(c.pj);
    } catch (e) { toast(e.message || explain(e), 7000); }
  }
  async function sigueId(id) {
    if (idMsg.has(id)) return;
    const p = await pjItem(id); const e = p?.entreno;
    if (!e?.id) return;
    idMsg.set(id, 'Arrancando la gráfica…'); paint();
    let fallos = 0;
    try {
      for (;;) {
        await sleep(15000);
        let st = null;
        try { st = await rp('/status/' + e.id, undefined, 20000); apuntaGasto(st); } catch { st = null; }
        if (st && (st.status === 'IN_QUEUE' || st.status === 'IN_PROGRESS')) {
          fallos = 0;
          const m = st.output?.msg || (st.status === 'IN_QUEUE' ? 'En cola, esperando gráfica…' : 'Arrancando…');
          if (m !== idMsg.get(id)) { idMsg.set(id, m); paint(); }
          continue;
        }
        if (!st || !['COMPLETED', 'FAILED', 'CANCELLED', 'TIMED_OUT'].includes(st.status)) {      // RunPod ya no guarda el trabajo: se mira si el LoRA está en el volumen
          fallos += 1;
          if (fallos < 4) continue;
          fallos = 0;
          await loadCaps(true);
          const f = `calima-pj/${e.slug}.safetensors`;
          if (caps.loras.some((x) => x.replace(/\\/g, '/') === f)) { await pjPatch(id, { lora: f, trig: 'clm' + e.slug, clase: e.clase, entreno: undefined }); toast(`🧬 ID de ${p.name} listo.`, 8000); }
          else if (Date.now() - e.t0 > 3 * 3600000) { await pjPatch(id, { entreno: undefined }); toast(`El entreno del ID de ${p.name} se perdió. Vuelve a lanzarlo.`, 8000); }
          else continue;
          break;
        }
        const o = st.output || {};
        if (st.status === 'COMPLETED' && o.lora) {
          await pjPatch(id, { lora: o.lora, trig: o.trig, clase: o.clase, idPar: o.parecido ?? null, entreno: undefined });
          toast(`🧬 ID de ${p.name} listo${o.parecido != null ? `: se parece un ${o.parecido} %` : ''}.`, 9000);
          if (o.images?.length) pruebaId(p.name, o.images, o.parecido);
        } else {
          await pjPatch(id, { entreno: undefined });
          toast(`No salió el ID de ${p.name}: ${o.detail?.message || (typeof st.error === 'string' ? st.error.slice(0, 160) : st.status)}`, 10000);
        }
        break;
      }
    } finally { idMsg.delete(id); paint(); }
  }
  function pruebaId(nombre, imgs, par) {
    ctx.sheet(`ID de ${nombre}`, (sh) => sh.body.append(
      h('p.note', `Dos imágenes nuevas hechas solo con su ID, sin foto de referencia${par != null ? `: se parece un ${par} %` : ''}.`),
      h('div', { style: { display: 'grid', gridTemplateColumns: '1fr 1fr', gap: '8px' } }, imgs.map((x) => h('img', { src: `data:${x.mime};base64,${x.data}`, alt: '', style: { width: '100%', borderRadius: '12px' } })))));
  }
  async function reanudaIds() {      // los entrenos que siguen en marcha (aunque se cerrara la app)
    for (const p of await gallery.all()) if (p.kind === 'personaje' && p.entreno?.id) sigueId(p.id);
  }
  function botonId(c, working) {
    if (!idArchivos()) return null;
    if (c.pj && idMsg.has(c.pj)) return h('p.note', { style: { color: 'var(--calima)' } }, `🧬 Entrenando su ID: ${idMsg.get(c.pj)}`);
    if (c.lora) return h('div', h('button.row', { disabled: working, onclick: () => { c.idOff = !c.idOff; save(); paint(); } },
      h('span', `🧬 ID entrenado${c.idPar != null ? ` · se parece un ${c.idPar} %` : ''}`, h('small', 'En sus planos (también con otro personaje con ID) su cara la pone su propio LoRA, sin copiar la foto.')), h('em', c.idOff ? 'No usarlo' : 'Usarlo')),
      c.pj && c.ref && (refs.has(c.ref) || c.pj) ? h('button.link', { disabled: working, onclick: () => entrenaId(c) }, 'Reentrenar para que se parezca más') : null);
    return c.ref && (refs.has(c.ref) || c.pj) ? h('button.btn.ghost', { disabled: working, onclick: () => entrenaId(c) }, '🧬 Entrenar su ID (≈1 $, 30–60 min)') : null;
  }
  // ---------------------------------------------------------------- voces propias (ElevenLabs, siempre el modelo más nuevo)
  const vocesTodos = () => store.get('vocesTodos', true);      // los que no tienen voz elegida, con una automática de ElevenLabs
  const hayVoces = () => voces.conVoces() && !!D.habla && (D.chars.some((c) => c.voz?.id) || vocesTodos());
  const sinTilde = (t) => String(t || '').toLowerCase().normalize('NFD').replace(/[\u0300-\u036f]/g, '').replace(/^(the|el|la)\s+/, '').trim();
  let sonando = null;
  const suena = (src) => { try { sonando?.pause(); sonando = new Audio(src); sonando.play(); } catch { toast('No pude reproducirla.'); } };
  async function ponVoz(c, v, idioma) {
    c.voz = { id: v.id, nombre: v.nombre, idioma }; save(); paint();
    if (c.pj) await pjPatch(c.pj, { voz: c.voz });
    toast(`${c.name} ya tiene voz: ${v.nombre}.`);
  }
  function botonVoz(c, working) {
    if (!voces.conVoces()) return null;
    return h('button.row', { disabled: working, onclick: () => vozSheet(c) },
      h('span', c.voz?.id ? `🎙️ Voz: ${c.voz.nombre}` : '🎙️ Ponerle voz', h('small', c.voz?.id ? `${voces.nombreIdioma(c.voz.idioma)}. En series y cortos sus frases se graban con esta voz y se le sincronizan los labios.` : 'De tus voces, de la biblioteca, diseñada con una descripción o clonada de una grabación.')),
      h('em', c.voz?.id ? 'Cambiar' : 'Elegir'));
  }
  function vozSheet(c) {
    let idioma = c.voz?.idioma || voces.idiomaDef();
    ctx.sheet(`La voz de ${c.name}`, (sh) => {
      const lista = h('div');
      const selIdioma = h('select', { onchange: (e) => { idioma = e.target.value; } }, voces.IDIOMAS.map(([k, n]) => h('option', { value: k }, n)));
      selIdioma.value = idioma;
      const fila = (v, usar) => h('div.row', { style: { gap: '6px' } },
        h('span', v.nombre, h('small', [v.labels?.acento || v.labels?.accent, v.labels?.genero || v.labels?.gender, v.labels?.edad || v.labels?.age, v.labels?.tono || v.labels?.descriptive, v.cat].filter(Boolean).join(' · '))),
        v.preview ? h('button.link', { onclick: () => suena(v.preview) }, '▶') : null, h('button.link', { onclick: usar }, 'Usar'));
      const nota = (t, mal) => h('p.note', mal ? { style: { color: 'var(--oxido)' } } : {}, t);
      const tuyas = async () => {
        lista.replaceChildren(nota('Cargando tus voces…'));
        try { const l = await voces.misVoces(); lista.replaceChildren(...(l.length ? l.map((v) => fila(v, async () => { sh.close(); await ponVoz(c, v, idioma); })) : [nota('Aún no tienes voces en tu cuenta.')])); }
        catch (e) { lista.replaceChildren(nota(e.message, true)); }
      };
      const biblio = () => {
        const q = h('input.inp', { placeholder: 'Busca: grave, narrador, joven, canaria…' });
        const res = h('div');
        const busca = async () => {
          res.replaceChildren(nota('Buscando…'));
          try {
            const l = await voces.biblioteca(q.value.trim(), idioma);
            res.replaceChildren(...(l.length ? l.map((v) => fila(v, async () => { try { const n = await voces.anadirBiblioteca(v); sh.close(); await ponVoz(c, n, idioma); } catch (e) { toast(e.message, 7000); } })) : [nota('Nada con eso en este idioma.')]));
          } catch (e) { res.replaceChildren(nota(e.message, true)); }
        };
        lista.replaceChildren(q, h('button.btn.ghost', { onclick: busca }, 'Buscar en la biblioteca'), res);
        busca();
      };
      const disena = () => {
        const d = h('textarea.inp', { placeholder: 'Ej.: hombre canario de unos 50 años, voz grave y ronca, habla despacio y con calma', style: { minHeight: '70px' } });
        const res = h('div');
        lista.replaceChildren(d, h('button.btn', { onclick: async () => {
          const t = d.value.trim();
          if (t.length < 20) return toast('Descríbela un poco más (20 letras como mínimo).');
          res.replaceChildren(nota('Diseñando tres voces…'));
          try {
            const { desc, muestras } = await voces.disenar(t, idioma);
            res.replaceChildren(...muestras.map((m, k) => h('div.row', h('span', `Opción ${k + 1}`), h('button.link', { onclick: () => suena(m.audio) }, '▶'),
              h('button.link', { onclick: async () => { try { const v = await voces.guardarDiseno(`${c.name} (Calima)`, desc, m.gid); sh.close(); await ponVoz(c, v, idioma); } catch (e) { toast(e.message, 7000); } } }, 'Usar'))));
          } catch (e) { res.replaceChildren(nota(e.message, true)); }
        } }, 'Diseñar'), res);
      };
      const clona = () => {
        const arch = h('input', { type: 'file', accept: 'audio/*', multiple: true });
        const ok = h('input', { type: 'checkbox' });
        lista.replaceChildren(nota('Sube 1 o 2 minutos de una sola persona hablando, sin música ni ruido. Cuanto mejor la grabación, mejor el clon.'), arch,
          h('label', { style: { display: 'flex', gap: '8px', alignItems: 'center', margin: '8px 0' } }, ok, 'La voz es mía o tengo permiso de su dueño para clonarla.'),
          h('button.btn', { onclick: async () => {
            if (!arch.files?.length) return toast('Elige la grabación.');
            if (!ok.checked) return toast('Solo se pueden clonar voces con permiso de su dueño.');
            try {
              lista.replaceChildren(nota('Clonando la voz…'));
              const v = await voces.clonar(`${c.name} (Calima)`, [...arch.files], idioma);
              sh.close(); await ponVoz(c, v, idioma);
              if (v.verificar) toast('ElevenLabs pide verificar esta voz antes de usarla: hazlo en su web.', 9000);
            } catch (e) { lista.replaceChildren(nota(e.message, true)); }
          } }, 'Clonar'));
      };
      sh.body.append(
        h('label', { style: { display: 'flex', gap: '8px', alignItems: 'center' } }, 'Idioma', selIdioma),
        h('div', { style: { display: 'flex', gap: '6px', flexWrap: 'wrap', margin: '8px 0' } },
          h('button.chip', { onclick: tuyas }, 'Tus voces'), h('button.chip', { onclick: biblio }, 'Biblioteca'), h('button.chip', { onclick: disena }, 'Diseñar'), h('button.chip', { onclick: clona }, 'Clonar')),
        c.voz?.id ? h('div', { style: { display: 'flex', gap: '6px', flexWrap: 'wrap', alignItems: 'center' } },
          h('button.btn.ghost', { onclick: async () => { try { suena(URL.createObjectURL(await voces.hablar(c.voz.id, `Hola, soy ${c.name}. [laughing] ¿Qué te parece mi voz?`, { idioma: c.voz.idioma, rapido: true }))); } catch (e) { toast(e.message, 7000); } } }, '▶ Probar su voz'),
          h('button.link', { onclick: async () => { delete c.voz; save(); paint(); if (c.pj) await pjPatch(c.pj, { voz: undefined }); sh.close(); } }, 'Quitarle la voz')) : null,
        lista);
      tuyas();
    });
  }
  /** La gráfica ha escrito el guion de planos: cada frase se graba con la voz de su personaje y se sigue rodando. */
  /** Una voz fija para quien habla sin voz elegida: de tu cuenta, del mismo género y que no use otro personaje; si no tienes ninguna en español, una de la biblioteca. */
  const generoDe = (nombre, look) => { const t = `${look || ''}`.toLowerCase();
    if (/\b(woman|female|girl|lady|mujer|chica|señora|madre|abuela)\b/.test(t)) return 'female';
    if (/\b(man|male|boy|guy|hombre|chico|señor|padre|abuelo)\b/.test(t)) return 'male';
    return /a$/i.test(sinTilde(nombre).trim()) ? 'female' : 'male'; };
  async function vozAuto(nombre, look) {
    D.vozAuto = D.vozAuto || {};
    const k = sinTilde(nombre);
    if (D.vozAuto[k]) return D.vozAuto[k];
    const g = generoDe(nombre, look);
    const usadas = new Set([...D.chars.map((c) => c.voz?.id), ...Object.values(D.vozAuto).map((v) => v.id)].filter(Boolean));
    let cache = store.get('vocesCuenta', null);
    if (!cache || Date.now() - cache.t > 86400000) { cache = { t: Date.now(), v: await voces.misVoces() }; store.set('vocesCuenta', cache); }
    const es = (v) => /spanish|español|castilian|spain|canar|latino/i.test(`${v.labels?.language || ''} ${v.labels?.accent || ''} ${v.desc} ${v.nombre}`);
    const cands = cache.v.filter((v) => String(v.labels?.gender || '').toLowerCase() === g).sort((a, b) => es(b) - es(a));
    let v = cands.find((x) => es(x) && !usadas.has(x.id));
    if (!v) {
      try {
        const fijas = store.get('vocesAutoEs', {});
        const libres = (fijas[g] || []).filter((x) => !usadas.has(x.id));
        if (libres.length) v = libres[0];
        else if ((fijas[g] || []).length < 3) {
          const lib = await voces.biblioteca('', voces.idiomaDef(), g);
          const el = lib.find((x) => !usadas.has(x.id));
          if (el) { v = await voces.anadirBiblioteca(el); store.set('vocesAutoEs', { ...fijas, [g]: [...(fijas[g] || []), v] }); }
        }
      } catch { /* sin biblioteca: la que haya en tu cuenta */ }
    }
    v = v || cands.find((x) => !usadas.has(x.id)) || cands[0];
    if (!v) return null;
    D.vozAuto[k] = { id: v.id, nombre: v.nombre, idioma: voces.idiomaDef() };
    save();
    return D.vozAuto[k];
  }
  async function grabaVoces(lista) {
    let ok = 0;
    try {
      for (const x of lista) {
        let c = D.chars.find((y) => y.voz?.id && sinTilde(y.name) === sinTilde(x.quien));
        if (!c && vocesTodos()) { const v = await vozAuto(x.quien, x.look).catch(() => null); if (v) c = { name: x.quien, voz: v }; }
        if (!c) continue;
        busy = `Grabando la voz de ${c.name} (plano ${x.n})…`; paint();
        try {
          const mp3 = await voces.hablar(c.voz.id, x.frase, { idioma: c.voz.idioma });
          await putFile(mp3, `voz-${pad(x.n)}.mp3`, D.id, 'la voz');
          ok += 1;
        } catch (e) { toast(e.message || explain(e), 7000); if (e.status === 401 || e.status === 402) break; }
      }
    } finally { busy = ''; paint(); }
    D.vocesOk = D.ver; save();
    toast(ok ? `${ok} frase${ok > 1 ? 's' : ''} grabada${ok > 1 ? 's' : ''} con la voz de cada personaje. Sigo con los planos.` : 'No pude grabar las voces: los planos llevan la voz de LTX.', 7000);
    autopilot(true);
  }
  async function pjSave(c) {
    const blob = c.ref && refs.get(c.ref)?.blob || (c.pj && await gallery.blob(c.pj));
    if (!blob) return toast('Este personaje no tiene imagen todavía: créala, súbela o haz una foto.');
    if (!String(c.name || '').trim()) return toast('Ponle nombre antes de guardarlo.');
    const id = c.pj || 'pj-' + Date.now().toString(36);
    let t = { thumb: null, w: 0, h: 0 };
    try { t = await makeThumb(blob, 320); } catch { /* sin miniatura */ }
    await gallery.put({ id, kind: 'personaje', created: Date.now(), name: c.name.trim(), look: c.look || '', upload: !!c.upload, mime: 'image/jpeg', thumb: t.thumb, pw: t.w, ph: t.h }, blob);
    c.pj = id; save(); paint();
    if (!c.ficha) pjFicha(id, !String(c.look || '').trim());
    toast('Guardado en tus personajes.');
  }
  async function pjUse(p) {
    const blob = await gallery.blob(p.id);
    const ref = `ref-${p.id}.jpg`;
    if (blob) refs.set(ref, { blob, url: URL.createObjectURL(blob) });
    D.chars.push({ name: p.name, look: p.look || '', ...(p.upload ? { upload: true } : {}), ...(p.ficha ? { ficha: p.ficha } : {}), ...(p.lora ? { lora: p.lora, trig: p.trig, clase: p.clase, idPar: p.idPar ?? null } : {}), ...(p.voz ? { voz: p.voz } : {}), ref, refUp: false, pj: p.id });
    save(); paint();
  }
  /** Guarda como personaje cualquier imagen (de la galería, una foto, una subida). */
  async function pjNuevo(blob, nombre, look, upload) {
    const id = 'pj-' + Date.now().toString(36);
    let t = { thumb: null, w: 0, h: 0 };
    try { t = await makeThumb(blob, 320); } catch { /* sin miniatura */ }
    await gallery.put({ id, kind: 'personaje', created: Date.now(), name: String(nombre || 'Personaje').trim().slice(0, 40), look: look || '', upload: !!upload, mime: 'image/jpeg', thumb: t.thumb, pw: t.w, ph: t.h }, await toJpeg(blob)); pjCarga();
    pjFicha(id);       // la IA mira la imagen y le añade su ficha: lo que se ve manda sobre lo que se escribió
    return id;
  }
  /** Otro ángulo del mismo personaje (Qwen Edit con su LoRA de ángulos): para tenerlo de perfil, de cerca, de cuerpo entero o visto desde arriba sin que cambie de cara ni de ropa. */
  // El LoRA de ángulos solo entiende su propio formato («<sks> vista altura distancia»); sin él se pide con una frase normal.
  const ANGULOS = [['izq', 'Girado a la izquierda', 'Rotate the camera 45 degrees to the left.', 'front-left quarter view eye-level shot medium shot'],
    ['der', 'Girado a la derecha', 'Rotate the camera 45 degrees to the right.', 'front-right quarter view eye-level shot medium shot'],
    ['perfil', 'De perfil', 'Show the person in side profile.', 'left side view eye-level shot medium shot'],
    ['espalda', 'De espaldas', 'Show the person from behind.', 'back view eye-level shot medium shot'],
    ['cerca', 'Primer plano', 'Turn the camera to a close-up.', 'front view eye-level shot close-up'],
    ['lejos', 'Cuerpo entero', 'Turn the camera to a wide-angle lens showing the full body from head to toe.', 'front view eye-level shot wide shot'],
    ['cenital', 'Visto desde arriba', 'Turn the camera to a top-down view, looking straight down from above.', 'front view high-angle shot wide shot']];
  /** Otro ángulo del mismo momento, como si hubiera una segunda cámara: Qwen Edit (con su LoRA de ángulos si está) sobre el fotograma del plano,
   *  y ese fotograma nuevo se anima. La escena, la gente y la luz se quedan; solo cambia desde dónde se mira. */
  const ANG_PLANO = [['izq', '↖ 3/4 izquierda', 'Rotate the camera 45 degrees to the left.', 'front-left quarter view eye-level shot'], ['der', '↗ 3/4 derecha', 'Rotate the camera 45 degrees to the right.', 'front-right quarter view eye-level shot'],
    ['lado', '➡ De lado', 'Show the same moment from the side.', 'right side view eye-level shot'], ['contra', '⬆ Contrapicado', 'Lower the camera and look up at the subject, low angle.', 'front view low-angle shot'],
    ['picado', '⬇ Picado', 'Raise the camera and look down at the subject, high angle.', 'front view high-angle shot'], ['detras', '🔄 Por detrás', 'Show the same moment from behind the subject.', 'back view eye-level shot'],
    ['cerca', '🔍 Más cerca', 'Move the camera closer, a close-up of the main subject.', 'front view eye-level shot', 'close-up'], ['lejos', '🔭 Más lejos', 'Pull the camera back to a wide shot of the whole place.', 'front view eye-level shot', 'wide shot']];
  /** Rehace el fotograma de un plano con Qwen Edit (ángulo nuevo, un cambio pedido con palabras o la cara de alguien del reparto) y lo anima.
   *  Parte de la imagen propia, del boceto del guion gráfico o del primer fotograma del clip ya hecho. */
  async function qwenPlano(i, { prompt, angulos = false, ref2 = null, etiqueta = 'cambio', solo = false }) {
    const s = D.shots[i]; const q = qwenFiles();
    if (!q) return toast('Falta Qwen Image Edit en el volumen. Actualiza la lista de modelos en Ajustes.', 7000);
    const [w, hh] = SIZES[D.ratio] || SIZES['16:9'];
    const k = Math.sqrt(1048576 / (w * hh)); const qw = Math.round((w * k) / 16) * 16; const qh = Math.round((hh * k) / 16) * 16;
    const g = {}; const input = { op: 'prompt', timeout: 900, copias: [] };
    if (s.own && owns.has(i)) { g.q_in1 = { class_type: 'LoadImage', inputs: { image: owns.get(i).image } }; input.images = [owns.get(i).file]; }
    else if (s.boceto) { g.q_in1 = { class_type: 'LoadImage', inputs: { image: `ed-${D.id}-${i}.jpg` } }; input.copias.push({ pid: D.id, name: s.boceto, as: `ed-${D.id}-${i}.jpg` }); }
    else if (s.state === 'done') {
      Object.assign(g, { q_v: { class_type: 'LoadVideo', inputs: { file: `ed-${D.id}-${i}.mp4` } }, q_vc: { class_type: 'GetVideoComponents', inputs: { video: ['q_v', 0] } },
        q_in1: { class_type: 'ImageFromBatch', inputs: { image: ['q_vc', 0], batch_index: 0, length: 1 } } });
      input.copias.push({ pid: D.id, name: clipName(i, D.ver), as: `ed-${D.id}-${i}.mp4` });
    } else return toast('Primero genera el plano (o su imagen en el guion gráfico) y luego lo retocas.', 6000);
    if (ref2) { g.q_in2 = { class_type: 'LoadImage', inputs: { image: `ed2-${D.id}-${i}.jpg` } }; input.copias.push({ pid: D.id, name: ref2, as: `ed2-${D.id}-${i}.jpg` }); }
    const la = angulos && lora(/multiple-angles/i);
    const img2 = ref2 ? { image2: ['q_in2', 0] } : {};
    Object.assign(g, {
      q_un: { class_type: 'UNETLoader', inputs: { unet_name: q.unet, weight_dtype: 'default' } },
      q_lo: { class_type: 'LoraLoaderModelOnly', inputs: { model: ['q_un', 0], lora_name: q.lora, strength_model: 1 } },
      ...(la ? { q_la: { class_type: 'LoraLoaderModelOnly', inputs: { model: ['q_lo', 0], lora_name: la, strength_model: 1 } } } : {}),
      q_ms: { class_type: 'ModelSamplingAuraFlow', inputs: { model: [la ? 'q_la' : 'q_lo', 0], shift: 3.1 } },
      q_cn: { class_type: 'CFGNorm', inputs: { model: ['q_ms', 0], strength: 1 } },
      q_te: { class_type: 'CLIPLoader', inputs: { clip_name: q.te, type: 'qwen_image' } },
      q_vae: { class_type: 'VAELoader', inputs: { vae_name: q.vae } },
      q_pos: { class_type: 'TextEncodeQwenImageEditPlus', inputs: { clip: ['q_te', 0], vae: ['q_vae', 0], image1: ['q_in1', 0], ...img2, prompt: typeof prompt === 'function' ? prompt(la) : prompt } },
      q_neg: { class_type: 'TextEncodeQwenImageEditPlus', inputs: { clip: ['q_te', 0], vae: ['q_vae', 0], image1: ['q_in1', 0], ...img2, prompt: '' } },
      q_posm: { class_type: 'FluxKontextMultiReferenceLatentMethod', inputs: { conditioning: ['q_pos', 0], reference_latents_method: 'index_timestep_zero' } },
      q_negm: { class_type: 'FluxKontextMultiReferenceLatentMethod', inputs: { conditioning: ['q_neg', 0], reference_latents_method: 'index_timestep_zero' } },
      q_lat: { class_type: 'EmptySD3LatentImage', inputs: { width: qw, height: qh, batch_size: 1 } },
      q_k: { class_type: 'KSampler', inputs: { model: ['q_cn', 0], seed: Math.floor(Math.random() * 2 ** 40), steps: 4, cfg: 1, sampler_name: 'euler', scheduler: 'simple', positive: ['q_posm', 0], negative: ['q_negm', 0], latent_image: ['q_lat', 0], denoise: 1 } },
      q_dec: { class_type: 'VAEDecode', inputs: { samples: ['q_k', 0], vae: ['q_vae', 0] } },
      q_sv: { class_type: 'SaveImage', inputs: { images: ['q_dec', 0], filename_prefix: 'calima/edp-' + Date.now().toString(36) } } });
    if (ref2) {      // primero un retrato limpio de la persona (sin su postura ni su fondo): así no se cuela la pose de la foto de referencia
      Object.assign(g, {
        f_pos: { class_type: 'TextEncodeQwenImageEditPlus', inputs: { clip: ['q_te', 0], vae: ['q_vae', 0], image1: ['q_in2', 0], prompt: 'Close-up portrait photo of this same person: face and hair only, looking at the camera, neutral expression, plain grey background, soft light.' } },
        f_neg: { class_type: 'TextEncodeQwenImageEditPlus', inputs: { clip: ['q_te', 0], vae: ['q_vae', 0], image1: ['q_in2', 0], prompt: '' } },
        f_posm: { class_type: 'FluxKontextMultiReferenceLatentMethod', inputs: { conditioning: ['f_pos', 0], reference_latents_method: 'index_timestep_zero' } },
        f_negm: { class_type: 'FluxKontextMultiReferenceLatentMethod', inputs: { conditioning: ['f_neg', 0], reference_latents_method: 'index_timestep_zero' } },
        f_lat: { class_type: 'EmptySD3LatentImage', inputs: { width: 768, height: 768, batch_size: 1 } },
        f_k: { class_type: 'KSampler', inputs: { model: ['q_cn', 0], seed: Math.floor(Math.random() * 2 ** 40), steps: 4, cfg: 1, sampler_name: 'euler', scheduler: 'simple', positive: ['f_posm', 0], negative: ['f_negm', 0], latent_image: ['f_lat', 0], denoise: 1 } },
        f_dec: { class_type: 'VAEDecode', inputs: { samples: ['f_k', 0], vae: ['q_vae', 0] } } });
      g.q_pos.inputs.image2 = ['f_dec', 0]; g.q_neg.inputs.image2 = ['f_dec', 0];
    }
    if (!input.copias.length) delete input.copias;
    input.workflow = g;
    busy = `Plano ${i + 1}: ${etiqueta}…`; paint();
    try {
      const out = await runJob(input, 15 * 60000);
      const img = (out.images || []).find((x) => /^image\//.test(x.mime));
      if (!img) throw new Error(out.detail?.message || 'La gráfica no devolvió la imagen.');
      const fit = await fitImage(b64Blob(img.data, img.mime), w * 2, hh * 2);
      if (solo) { busy = ''; paint(); return fit; }
      owns.set(i, await uploadRef(fit, `plano-${D.id}-${pad(i + 1)}-ed.jpg`));
      thumbs.set(i, URL.createObjectURL(fit));
      s.own = true; s.retoque = etiqueta; s.state = 'new'; save();
      busy = ''; paint();
      toast(`Plano ${i + 1}: ${etiqueta}. Animándolo…`, 5000);
      generate(i);
    } catch (e) { busy = ''; paint(); toast(e.message || explain(e), 7000); if (solo) return null; }
  }
  const planoAngulo = (i, ang) => {
    const s = D.shots[i];
    const dist = ang[4] || ({ primer: 'close-up', detalle: 'close-up', general: 'wide shot', entero: 'wide shot' })[s.plano] || 'medium shot';
    return qwenPlano(i, { angulos: true, etiqueta: 'otro ángulo (' + ang[1].replace(/^\S+\s/, '') + ')',
      prompt: (la) => (la ? `<sks> ${ang[3]} ${dist}` : `${ang[2]} Keep exactly the same scene, people, faces, clothes, objects, colors and light.`) });
  };
  /** «Editar con una frase», como en una sala de montaje: un cambio concreto en el plano y lo demás igual. */
  function planoFrase(i) {
    const caja = h('textarea.inp', { placeholder: 'Qué cambio quieres. Ej.: que llueva · el coche rojo · quita la farola · que sonría · ponle gafas de sol', style: { minHeight: '70px' } });
    ctx.sheet('Cambiar algo del plano', (sh) => {
      sh.body.append(caja, h('p.note', 'Cambia solo eso y deja igual el encuadre, la gente y la luz. Luego se anima solo.'),
        h('button.btn', { onclick: () => {
          const t = caja.value.trim(); if (!t) return toast('Escribe qué quieres cambiar.');
          const stop = ctx.limits(t, !!(D.shots[i].own || D.chars.some((c) => c.upload))); if (stop) return toast(stop, 6000);
          sh.close(); qwenPlano(i, { etiqueta: 'cambio («' + t.slice(0, 40) + '»)', prompt: `${t}. Change only that; keep everything else exactly the same: framing, people, faces, clothes, place, colors and light.` });
        } }, 'Hacer el cambio'));
      setTimeout(() => caja.focus(), 50);
    });
  }
  const conFoto = (i) => { const s = D.shots[i]; return !!((s.own && owns.has(i)) || s.boceto || s.state === 'done'); };
  /** «Cambiar el sitio» (el Change location de Higgsfield): la misma gente, con la misma postura y el mismo encuadre, en otro lugar. */
  function planoSitio(i) {
    const s = D.shots[i]; const foto = conFoto(i);
    const sitios = (D.places || []).filter((x) => x.id && x.look.trim() && x.id !== s.place);
    const caja = h('textarea.inp', { placeholder: 'O escríbelo. Ej.: una playa de arena negra al atardecer · un bar de carretera de noche · una azotea en plena ciudad', style: { minHeight: '60px' } });
    const lleva = (desc, nombre, id) => {
      if (id) s.place = id;
      if (!foto) { if (!id) s.image = `${s.image}. Location: ${desc}`; s.editado = true; s.seed = Math.floor(Math.random() * 2 ** 40); save(); toast(`Cambia de sitio: ${nombre}.`); return generate(i); }
      save();
      return qwenPlano(i, { etiqueta: `otro sitio (${nombre})`, prompt: `Move this scene to a new location: ${desc}. Keep the people exactly the same: same faces, hair, clothes, pose, position and size in the frame, and the same camera angle and framing. Replace only the background and surroundings, and make the light on the people match the new place. No readable letters or words on signs unless asked.` });
    };
    ctx.sheet('¿Dónde pasa este plano?', (sh) => {
      sh.body.append(h('p.note', foto ? 'La misma gente, con la misma postura y el mismo encuadre, en otro sitio. Luego se anima solo.' : 'Este plano aún no tiene imagen: se genera de nuevo en el sitio que elijas.'),
        ...sitios.map((x) => h('button.btn.ghost', { onclick: () => { sh.close(); lleva(x.look, x.id, x.id); } }, x.id)),
        caja, h('button.btn', { onclick: () => {
          const t = caja.value.trim(); if (!t) return toast('Escribe el sitio o elige uno de la lista.');
          const stop = ctx.limits(t, !!(s.own || D.chars.some((c) => c.upload))); if (stop) return toast(stop, 6000);
          sh.close(); lleva(t, t.slice(0, 30));
        } }, 'Llevarlo ahí'));
    });
  }
  /** «Reiluminar» (el Relight de Higgsfield): mismo encuadre, misma gente y mismo sitio; solo cambia la luz. */
  function planoLuz(i) {
    const s = D.shots[i]; const foto = conFoto(i);
    ctx.sheet('Cambiar la luz del plano', (sh) => {
      sh.body.append(h('p.note', foto ? 'Mismo encuadre, misma gente y mismo sitio; solo cambia la luz. Luego se anima solo.' : 'Este plano aún no tiene imagen: se genera con esta luz.'),
        h('div', { style: { display: 'flex', gap: '6px', flexWrap: 'wrap' } }, LUCES.filter((l) => l[0]).map((l) => h('button.chip', { onclick: () => {
          sh.close(); s.luz = l[0]; save();
          if (!foto) { s.seed = Math.floor(Math.random() * 2 ** 40); save(); toast(`Luz: ${l[1].toLowerCase()}.`); return generate(i); }
          return qwenPlano(i, { etiqueta: 'luz: ' + l[1].toLowerCase(), prompt: `Relight this image: ${l[2].replace(/ in every shot$/, '')}. Keep everything else exactly the same: framing, people, faces, pose, clothes, place and objects. Change only the light, the shadows and the colour of the light.` });
        } }, l[1]))));
    });
  }
  /** «Cambiar persona»: pone a alguien del reparto en el plano, en la misma postura y el mismo sitio. */
  function planoPersona(i) {
    const conFoto = D.chars.filter((c) => c.name && c.ref && c.refUp);
    if (!conFoto.length) return toast('Nadie del reparto tiene imagen subida. Ponle una foto o imagen a un personaje y vuelve.', 6000);
    ctx.sheet('¿Quién sale en este plano?', (sh) => {
      sh.body.append(h('p.note', 'Se cambia la persona principal del plano por esta, con la misma postura, el mismo sitio y la misma luz.'),
        ...conFoto.map((c) => h('button.btn.ghost', { onclick: () => { sh.close(); qwenPlano(i, { ref2: c.ref, etiqueta: `ahora sale ${c.name}`,
          prompt: 'Edit the first image. Keep its exact background, place, lighting, camera angle, composition and the exact pose, position and size of the person. Replace the person with the person from the second image: same face, hair and skin as in the second image. Keep the clothes of the first image.' }); } }, c.name)));
    });
  }
  async function pjAngulo(p, ang) {
    const q = qwenFiles();
    if (!q) { toast('Falta Qwen Image Edit en el volumen. Actualiza la lista de modelos en Ajustes.', 7000); return false; }
    const blob = await gallery.blob(p.id);
    if (!blob) { toast('No encuentro la imagen de ese personaje.'); return false; }
    toast(`Sacando a ${p.name} «${ang[1].toLowerCase()}»: un minuto o dos…`, 8000);
    try {
      const alto = ang[0] === 'lejos';
      const [qw, qh] = alto ? [704, 1248] : [928, 928];
      const up = await uploadRef(await fitImage(blob, 1024, 1024), `ang-${Date.now().toString(36)}.jpg`);
      const la = lora(/multiple-angles/i);
      const g = {
        q_un: { class_type: 'UNETLoader', inputs: { unet_name: q.unet, weight_dtype: 'default' } },
        q_lo: { class_type: 'LoraLoaderModelOnly', inputs: { model: ['q_un', 0], lora_name: q.lora, strength_model: 1 } },
        ...(la ? { q_la: { class_type: 'LoraLoaderModelOnly', inputs: { model: ['q_lo', 0], lora_name: la, strength_model: 1 } } } : {}),
        q_ms: { class_type: 'ModelSamplingAuraFlow', inputs: { model: [la ? 'q_la' : 'q_lo', 0], shift: 3.1 } },
        q_cn: { class_type: 'CFGNorm', inputs: { model: ['q_ms', 0], strength: 1 } },
        q_te: { class_type: 'CLIPLoader', inputs: { clip_name: q.te, type: 'qwen_image' } },
        q_vae: { class_type: 'VAELoader', inputs: { vae_name: q.vae } },
        q_in1: { class_type: 'LoadImage', inputs: { image: up.image } },
        q_pos: { class_type: 'TextEncodeQwenImageEditPlus', inputs: { clip: ['q_te', 0], vae: ['q_vae', 0], image1: ['q_in1', 0], prompt: la ? '<sks> ' + ang[3] : ang[2] + ' Keep exactly the same person, face, hair, body and clothes, on the same plain background.' } },
        q_neg: { class_type: 'TextEncodeQwenImageEditPlus', inputs: { clip: ['q_te', 0], vae: ['q_vae', 0], image1: ['q_in1', 0], prompt: '' } },
        q_posm: { class_type: 'FluxKontextMultiReferenceLatentMethod', inputs: { conditioning: ['q_pos', 0], reference_latents_method: 'index_timestep_zero' } },
        q_negm: { class_type: 'FluxKontextMultiReferenceLatentMethod', inputs: { conditioning: ['q_neg', 0], reference_latents_method: 'index_timestep_zero' } },
        q_lat: { class_type: 'EmptySD3LatentImage', inputs: { width: qw, height: qh, batch_size: 1 } },
        q_k: { class_type: 'KSampler', inputs: { model: ['q_cn', 0], seed: Math.floor(Math.random() * 2 ** 40), steps: 4, cfg: 1, sampler_name: 'euler', scheduler: 'simple', positive: ['q_posm', 0], negative: ['q_negm', 0], latent_image: ['q_lat', 0], denoise: 1 } },
        q_dec: { class_type: 'VAEDecode', inputs: { samples: ['q_k', 0], vae: ['q_vae', 0] } },
        q_sv: { class_type: 'SaveImage', inputs: { images: ['q_dec', 0], filename_prefix: 'calima/ang-' + Date.now().toString(36) } },
      };
      const out = await runJob({ op: 'prompt', workflow: g, images: [up.file] }, 15 * 60000);
      const img = (out.images || []).find((x) => /^image\//.test(x.mime));
      if (!img) throw new Error(out.detail?.message || 'La gráfica no devolvió la imagen.');
      await pjNuevo(await toJpeg(b64Blob(img.data, img.mime)), `${p.name} (${ang[1].toLowerCase()})`, p.look, p.upload);
      toast('Hecho: está en tus personajes.', 5000);
      return true;
    } catch (e) { toast(e.message || explain(e), 8000); return false; }
  }
  /** Galería de personajes: verlos en grande, corregir nombre y aspecto, usarlos en el vídeo, duplicarlos o borrarlos. */
  async function pjSheet() {
    const list = (await pjAll()).sort((a, b) => (b.created || 0) - (a.created || 0));
    ctx.sheet('Mis personajes', (sh) => {
      const guarda = async (p) => { const b = await gallery.blob(p.id); if (b) await gallery.put(p, b); };
      const enUso = (p) => D.chars.some((c) => c.pj === p.id);
      sh.body.append(
        h('p.note', list.length ? `${list.length} guardados en este dispositivo. Valen para cualquier vídeo: «Usar» lo mete con su cara y su ropa. El aspecto escrito es lo que el director pega en cada plano, así que conviene tenerlo fino.` : 'Todavía no has guardado ninguno. Hazle una foto a alguien con permiso, sube una imagen, créalo con la IA en «Protagonistas» o guarda como personaje cualquier imagen de la galería.'),
        h('div', { style: { display: 'flex', gap: '8px', flexWrap: 'wrap' } },
          h('button.btn.ghost', { style: { flex: 1 }, onclick: () => { sh.close(); camara(async (b) => { await pjNuevo(b, 'Personaje', '', true); pjSheet(); }); } }, 'Nuevo con foto'),
          h('button.btn.ghost', { style: { flex: 1 }, onclick: () => { const f = h('input', { type: 'file', accept: 'image/*' }); f.onchange = async () => { if (f.files[0]) { await pjNuevo(f.files[0], f.files[0].name.replace(/\.\w+$/, ''), '', true); sh.close(); pjSheet(); } }; f.click(); } }, 'Nuevo con imagen')),
        h('div', { style: { display: 'grid', gridTemplateColumns: 'repeat(auto-fill, minmax(150px, 1fr))', gap: '12px', marginTop: '10px' } }, list.map((p) => h('div', { style: { background: 'var(--ceniza)', border: '1px solid var(--linea)', borderRadius: '14px', overflow: 'hidden' } },
          p.thumb ? h('img', { src: URL.createObjectURL(p.thumb), alt: p.name, style: { width: '100%', aspectRatio: '1', objectFit: 'cover', display: 'block' } }) : h('div', { style: { aspectRatio: '1', display: 'grid', placeItems: 'center' } }, 'Sin imagen'),
          h('div', { style: { padding: '8px 10px' } },
            h('input', { type: 'text', value: p.name, 'aria-label': 'Nombre', style: { width: '100%', maxWidth: 'none' }, onchange: (e) => { p.name = e.target.value.trim() || p.name; guarda(p); } }),
            h('textarea.inp', { value: p.look || '', placeholder: 'Aspecto: edad, pelo, cara, complexión, ropa y colores', 'aria-label': 'Aspecto', style: { minHeight: '64px', fontSize: '13px' }, onchange: (e) => { p.look = e.target.value; guarda(p); } }),
            h('small', { style: { display: 'block', color: p.ficha ? 'var(--calima)' : 'var(--polvo)' } }, p.ficha ? 'Con ficha sacada de la imagen.' : 'Sin ficha todavía.'),
            p.ficha ? h('details', h('summary', { style: { fontSize: '12px', cursor: 'pointer' } }, 'Ver la ficha (JSON)'), h('pre', { style: { fontSize: '11px', whiteSpace: 'pre-wrap', wordBreak: 'break-word', margin: '4px 0' } }, JSON.stringify(p.ficha, null, 1))) : null,
            p.upload ? h('small', { style: { display: 'block', color: 'var(--polvo)' } }, 'De foto o imagen subida: sin desnudos ni contenido sexual.') : null,
            h('div', { style: { display: 'flex', gap: '10px', flexWrap: 'wrap', paddingTop: '4px' } },
              h('button.link', { disabled: enUso(p), onclick: () => { if (!String(p.look || '').trim()) return toast('Escríbele antes el aspecto: sin eso el director no sabe describirlo.', 6000); sh.close(); pjUse(p); toast(`${p.name} entra en este vídeo.`); } }, enUso(p) ? 'En este vídeo' : 'Usar'),
              llmName() ? h('button.link', { onclick: async (e) => { if (String(p.look || '').trim() && p.ficha && !confirm('Se vuelve a mirar la imagen y se cambia el aspecto escrito por lo que se ve. ¿Seguir?')) return; e.target.disabled = true; e.target.textContent = 'Mirando la imagen…'; await pjFicha(p.id); sh.close(); pjSheet(); } }, p.ficha ? 'Rehacer la ficha' : 'Sacar la ficha de la imagen') : null,
              h('button.link', { onclick: async () => { const b = await gallery.blob(p.id); if (b) { await pjNuevo(b, p.name + ' 2', p.look, p.upload); sh.close(); pjSheet(); } } }, 'Duplicar'),
              qwenFiles() ? h('select', { 'aria-label': 'Sacar otro ángulo', style: { maxWidth: '100%', fontSize: '13px' }, onchange: async (e) => { const a = ANGULOS.find((x) => x[0] === e.target.value); e.target.value = ''; if (a && await pjAngulo(p, a)) { sh.close(); pjSheet(); } } }, [['', 'Otro ángulo…'], ...ANGULOS].map(([v, t]) => h('option', { value: v }, t))) : null,
              h('button.link.warn', { onclick: async () => { if (!confirm(`¿Borrar a «${p.name}» de tus personajes?`)) return; await gallery.remove([p.id]); sh.close(); pjSheet(); } }, 'Borrar')))))));
    });
  }
  /** Las imágenes de los personajes guardados se recuperan del dispositivo al volver a abrir la app. */
  async function refsDeGuardados() {
    let cambio = false;
    for (const c of D.chars) {
      if (c.ref && !refs.has(c.ref) && c.pj) { const b = await gallery.blob(c.pj); if (b) { refs.set(c.ref, { blob: b, url: URL.createObjectURL(b) }); cambio = true; } }
    }
    // la ficha sacada de la imagen manda: los personajes guardados traen siempre su aspecto de ficha, vengan del cómic, de una serie o del reparto
    const sinId = D.chars.filter((c) => c.pj && !c.lora);
    if (sinId.length) { const todos = await gallery.all(); for (const c of sinId) { const p = todos.find((x) => x.id === c.pj); if (p?.lora) { Object.assign(c, { lora: p.lora, trig: p.trig, clase: p.clase, idPar: p.idPar ?? null }); cambio = true; } } }
    for (const c of D.chars) if (c.pj && !c.voz) { const p = (await gallery.all()).find((x) => x.id === c.pj); if (p?.voz) { c.voz = p.voz; cambio = true; } }
    const conPj = D.chars.filter((c) => c.pj && !c.ficha);
    if (conPj.length) {
      const todos = await gallery.all();
      for (const c of conPj) { const p = todos.find((x) => x.id === c.pj); if (p?.ficha) { c.ficha = p.ficha; if (String(p.look || '').trim()) c.look = p.look; cambio = true; } }
      if (cambio) save();
    }
    if (cambio) paint();
  }

  /** Crea con el modelo de imagen un retrato de referencia del personaje a partir de su descripción. */
  async function crearRef(c) {
    const m = imgModel(true);
    if (!m) return toast('Elige un modelo de imagen en la pantalla de crear.');
    if (!c.look.trim()) return toast('Escribe antes el aspecto del personaje.');
    busy = 'Creando la imagen de referencia…'; paint();
    try {
      const st = { id: 'ref', name: 'Referencia', kind: 'art', tags: '{prompt}, character reference, upper body portrait, front view, looking at viewer, neutral expression, plain grey studio background, soft even light', nl: 'Character reference portrait of {prompt}. Upper body, front view, looking at the camera, neutral expression, plain grey studio background, soft even light.', neg: 'text, watermark, multiple people, cropped head, busy background' };
      if (c.cuerpo) { st.tags = st.tags.replace('upper body portrait', 'full body, standing, head to toe'); st.nl = st.nl.replace('Upper body', 'Full body, standing, head to toe'); }
      const [iw, ih] = sizeFor(c.cuerpo ? '9:16' : '1:1', m.family);
      const es = /[áéíóúñ¿¡]|\b(?:con|pelo|ojos|años|mujer|hombre|chaqueta|camiseta|vestido|barba|moreno|rubia?|alto|delgad[oa])\b/i.test(c.look) && llmName();
      const made = ctx.prepare(es ? 'CALIMA_IMG' : c.look.trim(), st, m, { w: iw, h: ih, seed: Math.floor(Math.random() * 2 ** 40), hasRef: false, prefix: 'calima/ref-' + Date.now().toString(36) });
      if (made.stop) throw new Error(made.stop.message || made.stop);
      const out = await runJob({ op: 'prompt', workflow: made.graph, ...(es ? { texto: { es: c.look.trim(), neg: '', mejorar: false, modo: 'tags', has_ref: false, llm: llmGraph({ llm: llmName(), prompt: 'x', maxLength: 300, seed: 1 }) } } : {}) }, 15 * 60000);
      if (es && out.prompt_en) c.look = out.prompt_en;
      const img = (out.images || []).find((x) => /^image\//.test(x.mime));
      if (!img) throw new Error('La gráfica no devolvió la imagen.');
      const blob = await toJpeg(b64Blob(img.data, img.mime));
      if (c.ref) refs.delete(c.ref);
      c.ref = `ref-${Date.now().toString(36)}.jpg`; c.refUp = false; delete c.upload; delete c.pj;
      refs.set(c.ref, { blob, url: URL.createObjectURL(blob) });
      save();
    } catch (e) { toast(e.message || explain(e), 7000); }
    busy = ''; paint();
  }
  /** Modelos para rehacer cada plano a partir de la imagen de referencia (Qwen Image Edit). */
  const qwenFiles = () => {
    const f = { unet: pick(caps.unets, /qwen_image_edit_2511/i) || pick(caps.unets, /qwen_image_edit/i), lora: pick(caps.loras, /Qwen-Image-Edit-2511-Lightning-4steps/i),
      te: pick(caps.clipsSingle, /qwen_2\.5_vl_7b/i), vae: pick(caps.vaes, /qwen_image_vae/i) };
    return Object.values(f).every(Boolean) ? f : null;
  };
  /** Fotograma de aspecto para «De maqueta a película»: Qwen Edit convierte el primer fotograma gris en el plano terminado, sin mover nada de sitio. */
  function aspectoGraph(vertical, cuadrado) {
    const q = qwenFiles(); if (!q) return null;
    const [qw, qh] = cuadrado ? [1024, 1024] : vertical ? [768, 1344] : [1344, 768];
    const n = (c, i) => ({ class_type: c, inputs: i });
    const txt = 'Turn this grey untextured 3D layout render into a finished cinematic film frame: CALIMA_DESC. Keep exactly the same composition, camera angle, framing, object positions and silhouettes; add real materials, textures, natural lighting and colour. Photorealistic, no text.';
    return {
      a_in: n('LoadImage', { image: 'CALIMA_FOTO' }),
      a_un: n('UNETLoader', { unet_name: q.unet, weight_dtype: 'default' }),
      a_lo: n('LoraLoaderModelOnly', { model: ['a_un', 0], lora_name: q.lora, strength_model: 1 }),
      a_ms: n('ModelSamplingAuraFlow', { model: ['a_lo', 0], shift: 3.1 }), a_cn: n('CFGNorm', { model: ['a_ms', 0], strength: 1 }),
      a_te: n('CLIPLoader', { clip_name: q.te, type: 'qwen_image' }), a_vae: n('VAELoader', { vae_name: q.vae }),
      a_pos: n('TextEncodeQwenImageEditPlus', { clip: ['a_te', 0], vae: ['a_vae', 0], image1: ['a_in', 0], prompt: txt }),
      a_neg: n('TextEncodeQwenImageEditPlus', { clip: ['a_te', 0], vae: ['a_vae', 0], image1: ['a_in', 0], prompt: '' }),
      a_pm: n('FluxKontextMultiReferenceLatentMethod', { conditioning: ['a_pos', 0], reference_latents_method: 'index_timestep_zero' }),
      a_nm: n('FluxKontextMultiReferenceLatentMethod', { conditioning: ['a_neg', 0], reference_latents_method: 'index_timestep_zero' }),
      a_lat: n('EmptySD3LatentImage', { width: qw, height: qh, batch_size: 1 }),
      a_k: n('KSampler', { model: ['a_cn', 0], seed: 42, steps: 4, cfg: 1, sampler_name: 'euler', scheduler: 'simple', positive: ['a_pm', 0], negative: ['a_nm', 0], latent_image: ['a_lat', 0], denoise: 1 }),
      a_dec: n('VAEDecode', { samples: ['a_k', 0], vae: ['a_vae', 0] }),
      a_sv: n('SaveImage', { images: ['a_dec', 0], filename_prefix: 'calima/CALIMA_TAG' }),
    };
  }
  /** Plantilla de plano con personajes de referencia: la imagen fija la pinta Qwen Edit copiando cara y ropa, y luego se anima igual. */
  function plantillaRef(canta, cont, habla = false) {
    const q = qwenFiles();
    const cantaLtx = canta && labiosLtx();
    const anim = canta ? (cantaLtx ? ltxFiles() : s2vFiles()) : wanFiles();
    if (!q || !anim || (!cont && !D.chars.some((c) => c.ref) && D.autoRef === false)) return null;
    const [w, hh] = SIZES[D.ratio] || SIZES['16:9'];
    const [qw, qh] = { '16:9': [1248, 704], '9:16': [704, 1248], '1:1': [928, 928] }[D.ratio] || [1248, 704];
    const guia = cont ? 'The first image is the last frame of the previous shot of this film. Create the NEXT shot of the same film: keep exactly the same visual style, colour palette, lighting and place, and the same people with the same faces, hair and clothes. If there is a second image, it is the reference of the main character: keep that identity. Do not repeat the framing of the first image. New shot: CALIMA_IMG. CALIMA_LOOK' : 'Create a new picture of the same person shown in the reference image, with exactly the same face, hair, body and clothes. If there are two reference images, each one is a different person and both keep their own identity. New scene: CALIMA_IMG. CALIMA_LOOK';
    const g = {
      q_un: { class_type: 'UNETLoader', inputs: { unet_name: q.unet, weight_dtype: 'default' } },
      q_lo: { class_type: 'LoraLoaderModelOnly', inputs: { model: ['q_un', 0], lora_name: q.lora, strength_model: 1 } },
      q_ms: { class_type: 'ModelSamplingAuraFlow', inputs: { model: ['q_lo', 0], shift: 3.1 } },
      q_cn: { class_type: 'CFGNorm', inputs: { model: ['q_ms', 0], strength: 1 } },
      q_te: { class_type: 'CLIPLoader', inputs: { clip_name: q.te, type: 'qwen_image' } },
      q_vae: { class_type: 'VAELoader', inputs: { vae_name: q.vae } },
      q_in1: { class_type: 'LoadImage', inputs: { image: 'CALIMA_REF1' } },
      q_in2: { class_type: 'LoadImage', inputs: { image: 'CALIMA_REF2' } },
      q_pos: { class_type: 'TextEncodeQwenImageEditPlus', inputs: { clip: ['q_te', 0], vae: ['q_vae', 0], image1: ['q_in1', 0], image2: ['q_in2', 0], prompt: guia } },
      q_neg: { class_type: 'TextEncodeQwenImageEditPlus', inputs: { clip: ['q_te', 0], vae: ['q_vae', 0], image1: ['q_in1', 0], image2: ['q_in2', 0], prompt: '' } },
      q_posm: { class_type: 'FluxKontextMultiReferenceLatentMethod', inputs: { conditioning: ['q_pos', 0], reference_latents_method: 'index_timestep_zero' } },
      q_negm: { class_type: 'FluxKontextMultiReferenceLatentMethod', inputs: { conditioning: ['q_neg', 0], reference_latents_method: 'index_timestep_zero' } },
      q_lat: { class_type: 'EmptySD3LatentImage', inputs: { width: qw, height: qh, batch_size: 1 } },
      q_k: { class_type: 'KSampler', inputs: { model: ['q_cn', 0], seed: 1, steps: 4, cfg: 1, sampler_name: 'euler', scheduler: 'simple', positive: ['q_posm', 0], negative: ['q_negm', 0], latent_image: ['q_lat', 0], denoise: 1 } },
      q_dec: { class_type: 'VAEDecode', inputs: { samples: ['q_k', 0], vae: ['q_vae', 0] } },
    };
    if (cantaLtx) { const [lw, lh] = LTX_SIZES[D.ratio] || LTX_SIZES['16:9']; return addLtxA2V(g, ['q_dec', 0], { files: anim, positive: habla ? HABLA_LTX : CANTA_LTX, w: lw, hh: lh, prefix: 'calima/CALIMA_TAG', audio: 'CALIMA_AUD' }); }
    return canta ? addS2V(g, ['q_dec', 0], { files: anim, positive: habla ? HABLA_S2V : 'CALIMA_IMG. CALIMA_MOV', w, hh, seed: 1, prefix: 'calima/CALIMA_TAG', audio: 'CALIMA_AUD' })
      : addWan(g, ['q_dec', 0], { files: anim, positive: 'CALIMA_IMG. CALIMA_MOV', w, hh, seed: 1, prefix: 'calima/CALIMA_TAG' });
  }

  const audioName = () => 'cancion' + (/\.\w{2,4}$/.exec(D.song?.name || '')?.[0].toLowerCase() || '.mp3');
  async function ensureSong() {
    if (!D.song) throw new Error('Sube antes la canción.');
    if (D.song.uploaded) return;
    if (!audio) throw new Error('Vuelve a elegir la canción: al recargar la app se pierde el archivo.');
    await putFile(audio, audioName());
    D.song.uploaded = true; save();
  }

  /** Saca la letra del audio con Whisper, con el segundo en que se canta cada frase. */
  async function transcribe() {
    try {
      await ensureSong();
      busy = 'Escuchando la canción para sacar la letra…'; paint();
      const out = await runJob({ op: 'letra', voces: D.voz !== false, pid: D.id, name: audioName() }, 20 * 60000);
      D.segs = (out.segments || []).map((x) => ({ a: x.start, b: x.end, t: x.text, ...(x.words ? { w: x.words } : {}) }));
      D.lyrics = D.segs.length ? D.segs.map((x) => x.t).join('\n') : (out.text || '');
      save();
      busy = ''; paint();
      if (!D.lyrics) toast('No he entendido ninguna voz en el audio.', 5000);
      return !!D.lyrics;
    } catch (e) { busy = ''; paint(); toast(e.message || explain(e), 7000); return false; }
  }

  /** La IA decide de qué va, el tipo, el estilo y los protagonistas a partir de la letra y de lo que haya escrito el usuario. */
  async function concept() {
    busy = 'Pensando el videoclip…'; paint();
    try {
      const prompt = `You are a music video director. Read the song and decide the concept of its video.

${D.idea.trim() ? `What the artist wants: ${D.idea.trim()}\n` : ''}${D.director.trim() ? `Artist notes: ${D.director.trim()}\n` : ''}Lyrics:
${(D.lyrics || 'instrumental, no lyrics').slice(0, 2500)}

Answer with JSON only:
{"idea":"what the song is about and what the video shows, two sentences, in Spanish","kind":"one of: ${KINDS.map((k) => k.id).join(', ')}","look":"one of: ${LOOKS_IA().join(', ')}","characters":[{"name":"short name","look":"English description: adult, gender, age, hair, face, build, clothes, colors"}]}
Use one to three characters. All characters are adults.`;
      let res;
      try { res = parseJson(await ask(prompt, 700)); } catch { res = parseJson(await ask(prompt, 700)); }
      if (!D.idea.trim() && res.idea) D.idea = String(res.idea);
      if (KINDS.some((k) => k.id === res.kind)) D.kind = res.kind;
      if (LOOKS.includes(res.look)) D.look = res.look;
      if (!D.chars.length && Array.isArray(res.characters)) D.chars = res.characters.slice(0, 3).filter((c) => c && c.look).map((c) => ({ name: String(c.name || ''), look: String(c.look) }));
      save(); busy = ''; paint();
      return true;
    } catch (e) { busy = ''; paint(); toast(/JSON/.test(e.message || '') || e instanceof SyntaxError ? 'La IA se lio pensando el concepto. Dale otra vez.' : (e.message || explain(e)), 6000); return false; }
  }

  /** Plantilla de un plano con marcas (CALIMA_IMG, CALIMA_MOV…) que el director rellena en la gráfica. */
  function plantilla(op = {}) {
    const files = wanFiles();
    const m = (op.qwen && qwenImg()) || imgModel();
    if (!files) return { stop: 'Faltan los modelos de vídeo. Actualiza la lista de modelos en Ajustes.' };
    if (!m) return { stop: 'Elige un modelo de imagen en la pantalla de crear.' };
    const [w, hh] = SIZES[D.ratio] || SIZES['16:9'];
    const st = { id: 'video', name: 'Vídeo', kind: 'art', tags: 'CALIMA_LOOK, {prompt}', nl: 'CALIMA_LOOK. {prompt}. Style: CALIMA_LOOK.', neg: 'text, watermark, logo, split screen, collage, CALIMA_NEG' };
    const [iw, ih] = sizeFor(D.ratio, m.family);
    const made = ctx.prepare(op.texto || 'CALIMA_IMG', st, m, { w: iw, h: ih, seed: 1, hasRef: false, prefix: 'calima/CALIMA_TAG-img' });
    if (made.stop) return { stop: made.stop.message || made.stop };
    const g = relampago(made.graph, m);
    const key = Object.keys(g).find((k) => g[k].class_type === 'SaveImage');
    if (!key) return { stop: 'Ese modelo de imagen no sirve para el vídeo. Elige otro.' };
    const src = g[key].inputs.images;
    delete g[key];
    return { workflow: addWan(g, src, { files, positive: 'CALIMA_IMG. CALIMA_MOV', w, hh, seed: 1, prefix: 'calima/CALIMA_TAG' }) };
  }

  /** Igual que plantilla(), pero el plano canta: la imagen se anima con el trozo de canción que le toca. */
  const labiosLtx = () => conLtx() && D.lipsLtx !== false;
  const HABLA_LTX = 'CALIMA_IMG. CALIMA_QUIEN says the line in a natural conversational way to the other person in the scene, the lips clearly articulating every word, natural expression and small gestures; the others in the shot listen without talking. Not singing. CALIMA_MOV';
  const HABLA_S2V = 'CALIMA_IMG. CALIMA_QUIEN talks naturally to the other person in the scene. CALIMA_MOV';
  const CANTA_LTX = 'CALIMA_IMG. The person sings passionately straight to the camera, the mouth clearly articulating every word of the song, natural head movement, expressive eyes. CALIMA_MOV';
  function plantillaVoz(habla = false) {
    const files = labiosLtx() ? ltxFiles() : s2vFiles();
    const m = imgModel();
    if (!files || !m) return null;
    const [w, hh] = SIZES[D.ratio] || SIZES['16:9'];
    const st = { id: 'video', name: 'Vídeo', kind: 'art', tags: 'CALIMA_LOOK, {prompt}', nl: 'CALIMA_LOOK. {prompt}. Style: CALIMA_LOOK.', neg: habla ? 'text, watermark, logo, split screen, collage, from behind, CALIMA_NEG' : 'text, watermark, logo, split screen, collage, closed mouth, full body, wide shot, from behind, face far away, CALIMA_NEG' };
    const [iw, ih] = sizeFor(D.ratio, m.family);
    const made = ctx.prepare('CALIMA_IMG', st, m, { w: iw, h: ih, seed: 1, hasRef: false, prefix: 'calima/CALIMA_TAG-img' });
    if (made.stop) return null;
    const g = made.graph;
    const key = Object.keys(g).find((k) => g[k].class_type === 'SaveImage');
    if (!key) return null;
    const src = g[key].inputs.images;
    delete g[key];
    if (labiosLtx()) { const [lw, lh] = LTX_SIZES[D.ratio] || LTX_SIZES['16:9']; return addLtxA2V(g, src, { files, positive: habla ? HABLA_LTX : CANTA_LTX, w: lw, hh: lh, prefix: 'calima/CALIMA_TAG', audio: 'CALIMA_AUD' }); }
    return addS2V(g, src, { files, positive: habla ? HABLA_S2V : 'CALIMA_IMG. CALIMA_MOV', w, hh, seed: 1, prefix: 'calima/CALIMA_TAG', audio: 'CALIMA_AUD' });
  }
  /** Plantilla de un plano que baila con la música: imagen de cuerpo entero (del modelo de imagen o de la referencia) y Wan-Dancer. */
  const conLtx = () => D.motor === 'ltx' && !!ltxFiles();
  /** Modelo de imagen de los planos y de los retratos de referencia. Con «Máxima calidad» usa Qwen-Image si está instalado (más detalle y piel más real, pero tarda más); si no, el elegido en Crear. */
  const qwenImg = () => { const l = (ctx.models?.() || []).filter((x) => x.family === 'qwen' && !/edit/i.test(x.name)); return l.find((x) => /2512/.test(x.name)) || l[0] || null; };
  // Estilos dibujados: con un modelo realista acaban pareciendo foto. Para ellos la imagen de cada plano la pinta Qwen-Image (con el acelerador de 4 pasos), salvo el anime si hay modelo de anime.
  const DIBUJO_RX = /anime|chibi|manga|plastilina|animaci|c[oó]mic|acuarela|rotoscopia|papel|fieltro|pixel|low poly|tinta|tiza|dibujo|[oó]leo|collage|boceto|pop|vaporwave|l[ií]nea clara|noir|cartoon|underground|novela gr|cuento|stop motion|vidriera|grabado|garabato|colorear|isom|impresion|puntill|ukiyo|art d|art nou|synthwave|sombras|cartel|globo|origami|ganchillo|juguete|bloques|cristal|ps1|hentai|dibujos|game ?boy|mezcla/i;
  const esDibujo = (look) => !!look && (DIBUJO_RX.test(look) || /illustrat|anime|cartoon|painting|watercolou?r|hand[- ]drawn|2d animation|cel[- ]shad|comic book|sketch|ink wash|claymation|pixel art/i.test(LOOK_EN[look] || ''));
  const dibujoAuto = () => {
    const look = D.auto?.look ? '' : D.look;
    if (!esDibujo(look)) return false;
    if (/anime|chibi|manga/i.test(look) && (pick(caps.ckpts, /noob/i) || pick(caps.ckpts, /illustrious/i))) return false;      // el servidor ya cambia a su modelo de anime
    return !/noob|illustrious|anim|toon|cartoon|comic/i.test(ctx.model()?.name || '');
  };
  function imgModel(retrato) {      // los retratos de referencia se hacen una vez: siempre con el mejor. Los planos, según el estilo o lo que elijas
    const q = retrato || D.imgMotor === 'qwen' || (D.imgMotor !== 'propio' && (dibujoAuto() || D.mezcla?.length)) ? qwenImg() : null;
    return q || ctx.model();
  }
  /** El estilo del proyecto → sus LoRA: uno del catálogo, o varios si es una mezcla guardada como estilo. */
  const loraEstilo = (look) => {
    const pro = look && store.get('looksPropios', []).find((p) => p.name === look);
    if (pro?.mezcla?.length) return pro.mezcla.filter((x) => caps.loras.includes(x.file));
    for (const e of look ? ESTILOS_LORA : []) if (e.look && e.look.test(look)) { const file = pick(caps.loras, e.rx); return file ? [{ file, trig: e.trig, f: e.f }] : []; }
    return [];
  };
  /** Mezcla rara: 2 o 3 LoRA de estilo de Qwen-Image a la vez, con fuerzas al azar, para experimentar y sacar estilos nuevos. */
  function mezclaAlAzar() {
    const disp = ESTILOS_LORA.map((e) => ({ e, file: pick(caps.loras, e.rx) })).filter((x) => x.file && /^qwen-image-(?!edit)/i.test(x.file) && !/realism/i.test(x.file));
    if (disp.length < 2) return null;
    return disp.sort(() => Math.random() - 0.5).slice(0, Math.random() < 0.5 ? 3 : 2)
      .map(({ e, file }) => ({ file, trig: e.trig, f: Math.round((0.35 + Math.random() * 0.4) * 20) / 20, n: e.n, en: e.en }));
  }
  function guardaMezcla() {      // la mezcla que ha gustado pasa a ser un estilo más, con sus LoRA y fuerzas
    const mz = D.mezcla || [];
    if (!mz.length) return;
    let name = ('Mezcla ' + mz.map((x) => x.n).join(' × ')).slice(0, 40);
    while (LOOKS.includes(name)) name = name.slice(0, 36) + ' ' + (Math.floor(Math.random() * 90) + 10);
    const en = `experimental blend of ${mz.map((x) => x.en).join(', ')}`;
    store.set('looksPropios', [...store.get('looksPropios', []), { name, en, es: 'Mezcla de LoRA: ' + mz.map((x) => `${x.n} ${x.f}`).join(' + '), mezcla: mz.map(({ file, trig, f }) => ({ file, trig, f })) }]);
    LOOKS.push(name); LOOK_EN[name] = en;
    D.look = name; D.mezcla = null; D.auto = { ...(D.auto || {}), look: false }; save(); paint();
    toast(`Estilo «${name}» guardado: sus LoRA van con él en cualquier proyecto.`, 6000);
  }
  /** Qwen-Image con el acelerador de 4 pasos (la imagen del plano en segundos) y, encima, el LoRA del estilo del proyecto si está instalado. */
  function relampago(g, m) {
    let top = m?.family === 'qwen' ? Object.keys(g).find((k) => g[k].class_type === 'UNETLoader') : null;
    if (!top) return g;
    const encima = (id, file, fuerza) => {      // un LoRA entre el modelo y todo lo que lo usaba
      for (const n of Object.values(g)) for (const [i, v] of Object.entries(n.inputs || {})) if (Array.isArray(v) && v[0] === top && v[1] === 0) n.inputs[i] = [id, 0];
      g[id] = { class_type: 'LoraLoaderModelOnly', inputs: { model: [top, 0], lora_name: file, strength_model: fuerza } };
      top = id;
    };
    const lr = pick(caps.loras, /Qwen-Image-2512-Lightning-4steps/i);
    const ya = Object.values(g).some((n) => /Lightning/i.test(n.inputs?.lora_name || ''));      // la imagen ya viene acelerada desde Crear
    if (lr && !ya) { encima('p_lt', lr, 1); for (const n of Object.values(g)) if (n.class_type === 'KSampler') { n.inputs.steps = 4; n.inputs.cfg = 1; } }
    const lista = /edit/i.test(m.name || '') ? [] : D.mezcla?.length ? D.mezcla.filter((x) => caps.loras.includes(x.file)) : loraEstilo(D.auto?.look ? '' : D.look);
    lista.forEach((es, k) => encima(k ? 'p_es' + k : 'p_es', es.file, es.f));      // varios a la vez si es una mezcla
    const trig = [...new Set(lista.map((x) => x.trig).filter(Boolean))].join(', ');
    if (trig) {
      const ks = Object.values(g).find((n) => n.class_type === 'KSampler');
      let p = ks && g[ks.inputs.positive?.[0]];
      for (let k = 0; p && typeof p.inputs?.text !== 'string' && k < 3; k++) p = g[(Object.values(p.inputs || {}).find((v) => Array.isArray(v) && g[v[0]]) || [])[0]];
      if (p && typeof p.inputs.text === 'string' && !p.inputs.text.includes(trig)) p.inputs.text = `${trig}, ${p.inputs.text}`;
    }
    return g;
  }
  /** Cambia la animación Wan de una plantilla por LTX-2.5, conservando cómo se pinta la imagen fija. */
  function aLtx(g) {
    if (!g || !g.w_fit) return g;
    const src = g.w_fit.inputs.image;
    Object.keys(g).filter((k) => k.startsWith('w_')).forEach((k) => delete g[k]);
    const [w, hh] = LTX_SIZES[D.ratio] || LTX_SIZES['16:9'];
    addLtx(g, src, { files: ltxFiles(), positive: 'Use the provided start image as the first frame. CALIMA_IMG. CALIMA_MOV', w, hh, seed: 1, prefix: 'calima/CALIMA_TAG' });
    const m = movLtx();
    if (m) {      // un LoRA de LTX encima del modelo, con lo que pide su ficha
      g.l_lo = { class_type: 'LoraLoaderModelOnly', inputs: { model: ['l_un', 0], lora_name: m.file, strength_model: m.fuerza * (Number(D.ltxFuerza) || 1) } };
      g.l_g.inputs.model = ['l_lo', 0];
      if (m.pre) g.l_pos.inputs.text = m.pre + g.l_pos.inputs.text;
      // cámara lenta: al modelo se le dice que rueda a más fotogramas por segundo de los que luego se reproducen
      if (m.speed) g.l_cond.inputs.frame_rate = Math.round(24 / m.speed);
    }
    const ev = ltxEstilo();
    if (ev) {      // LoRA de estilo también en el vídeo: el movimiento sale en pixel art en vez de volverse dibujo suave
      g.l_ev = { class_type: 'LoraLoaderModelOnly', inputs: { model: g.l_g.inputs.model, lora_name: ev.file, strength_model: ev.f } };
      g.l_g.inputs.model = ['l_ev', 0];
      if (!g.l_pos.inputs.text.includes(ev.trig)) g.l_pos.inputs.text = `${ev.trig}. ${g.l_pos.inputs.text}`;
    }
    return g;
  }
  const ltxEstilo = () => { const look = D.auto?.look ? '' : D.look; const file = /pixel/i.test(look || '') && lora(/ume-pixelart/i); return file ? { file, trig: 'ume-pixelart', f: 0.9 } : null; };
  const lora = (rx) => caps.loras.find((n) => rx.test(n));
  const movsLtx = () => LTX_MOV.filter((m) => lora(m.rx));
  const movLtx = () => { const m = LTX_MOV.find((x) => x.id === D.ltxMov); const file = m && lora(m.rx); return file ? { ...m, file } : null; };
  const fxsLtx = () => (ltxFiles() ? LTX_FX.filter((f) => lora(f.rx)) : []);
  /** Pasada de efecto de LTX para el montaje: cada plano entra como guía de su IC-LoRA. */
  /** Pasada de efectos de sonido: cada plano recibe el audio que le pega (pasos, motor, viento, golpes), inventado por LTX mirando la imagen. */
  function foleyPass() {
    if (!D.foley || !ltxFiles() || !lora(/lora-foley/i)) return null;
    return { id: 'fo', wf: ltxFoleyGraph({ files: ltxFiles(), lora: lora(/lora-foley/i) }) };
  }
  function efectoLtx() {
    const fx = fxsLtx().find((f) => f.id === D.fxIA);
    if (!fx) return null;
    return { id: 'fx' + fx.id, wf: ltxFxGraph(fx, { files: ltxFiles(), lora: lora(fx.rx), vertical: D.ratio === '9:16', cuadrado: D.ratio === '1:1', fuerza: Number(D.fxFuerza) || 1 }) };
  }
  function plantillaMov(conRef) {
    const files = animateFiles();
    if (!files || !D.mov?.uploaded) return null;
    const [w, hh] = SIZES[D.ratio] || SIZES['16:9'];
    const extra = { files, positive: 'CALIMA_IMG', w, hh, seed: 1, prefix: 'calima/CALIMA_TAG' };
    if (conRef) {
      const base = plantillaRef(false);
      if (!base) return null;
      Object.keys(base).filter((k) => k.startsWith('w_')).forEach((k) => delete base[k]);
      return addAnimate(base, ['q_dec', 0], extra);
    }
    const t = plantilla();
    if (t.stop) return null;
    const g = t.workflow;
    const src = g.w_fit.inputs.image;
    Object.keys(g).filter((k) => k.startsWith('w_')).forEach((k) => delete g[k]);
    return addAnimate(g, src, extra);
  }
  function plantillaBaile(conRef) {
    const files = dancerFiles();
    if (!files) return null;
    const [w, hh] = SIZES[D.ratio] || SIZES['16:9'];
    const extra = { files, w, hh, seed: 1, prefix: 'calima/CALIMA_TAG', audio: 'CALIMA_AUD', style: D.dstyle || '街舞', amp: D.damp || '高' };
    if (conRef) {
      const base = plantillaRef(false);
      if (!base) return null;
      Object.keys(base).filter((k) => k.startsWith('w_')).forEach((k) => delete base[k]);
      return addDancer(base, ['q_dec', 0], extra);
    }
    const m = imgModel();
    if (!m) return null;
    const st = { id: 'video', name: 'Vídeo', kind: 'art', tags: 'CALIMA_LOOK, full body, standing, {prompt}', nl: 'CALIMA_LOOK. Full body shot. {prompt}. Style: CALIMA_LOOK.', neg: 'text, watermark, logo, split screen, collage, close-up, cropped legs, sitting, CALIMA_NEG' };
    const [iw, ih] = sizeFor(D.ratio, m.family);
    const made = ctx.prepare('CALIMA_IMG', st, m, { w: iw, h: ih, seed: 1, hasRef: false, prefix: 'calima/CALIMA_TAG-img' });
    if (made.stop) return null;
    const g = made.graph;
    const key = Object.keys(g).find((k) => g[k].class_type === 'SaveImage');
    if (!key) return null;
    const src = g[key].inputs.images;
    delete g[key];
    return addDancer(g, src, extra);
  }
  /** Mejora con IA de cada plano antes de montar: escalado con Real-ESRGAN y el doble de fotogramas con RIFE. */
  const seedFiles = () => { const f = { unet: pick(caps.unets, /seedvr2_3b/i) || pick(caps.unets, /seedvr2/i), vae: pick(caps.vaes, /seedvr2_ema_vae/i) }; return f.unet && f.vae ? f : null; };
  function mejoraIA() {
    if (!D.ia) return null;
    const alto = Number(D.ia);
    if (D.iaEng === 'cq' && ltxFiles() && lora(/CQ-enhancer-lora-V2/i)) {      // CQ Enhancer: una pasada de LTX que limpia y afina el plano, sin texto
      return { id: 'cq', fps: 24, wf: ltxFxGraph({ pos: '', neg: '', w: 1280, h: 704 }, { files: ltxFiles(), lora: lora(/CQ-enhancer-lora-V2/i), vertical: D.ratio === '9:16', cuadrado: D.ratio === '1:1' }) };
    }
    if (D.iaEng === 'refine' && ltxFiles() && lora(/ic-lora-refine-details/i)) {      // el detalle lo rehace el propio LTX, por baldosas
      const salida = alto >= 2160 ? '4K' : 'FullHD';
      return { id: 'rf' + salida.toLowerCase(), fps: 24, wf: ltxRefineGraph({ files: ltxFiles(), lora: lora(/ic-lora-refine-details/i), salida }) };
    }
    const [w, hh] = { '16:9': [Math.round(alto * 16 / 9 / 2) * 2, alto], '9:16': [alto, Math.round(alto * 16 / 9 / 2) * 2], '1:1': [alto, alto] }[D.ratio] || [Math.round(alto * 16 / 9 / 2) * 2, alto];
    const fin = {
      m_rl: { class_type: 'FrameInterpolationModelLoader', inputs: { model_name: 'rife_v4.26.safetensors' } },
      m_fi: { class_type: 'FrameInterpolate', inputs: { images: ['m_sc', 0], interp_model: ['m_rl', 0], multiplier: 2 } },
      m_v: { class_type: 'CreateVideo', inputs: { images: ['m_fi', 0], fps: 32 } },
      m_s: { class_type: 'SaveVideo', inputs: { video: ['m_v', 0], filename_prefix: 'calima/CALIMA_TAG', format: 'mp4', codec: 'h264' } },
    };
    const sv = D.iaEng !== 'esrgan' ? seedFiles() : null;
    if (sv) {      // SeedVR2: restaurador pensado para vídeo, mira varios fotogramas a la vez y no parpadea
      const up = (n) => Math.ceil(n / 16) * 16;
      return { id: `sv${alto}`, fps: 32, wf: {
        m_in: { class_type: 'LoadVideo', inputs: { file: 'CALIMA_VID' } },
        m_c: { class_type: 'GetVideoComponents', inputs: { video: ['m_in', 0] } },
        m_pre0: { class_type: 'ImageScale', inputs: { image: ['m_c', 0], upscale_method: 'lanczos', width: up(w), height: up(hh), crop: 'center' } },
        m_pre: { class_type: 'SeedVR2Preprocess', inputs: { resized_images: ['m_pre0', 0] } },
        m_vl: { class_type: 'VAELoader', inputs: { vae_name: sv.vae } },
        m_enc: { class_type: 'VAEEncodeTiled', inputs: { pixels: ['m_pre', 0], vae: ['m_vl', 0], tile_size: 512, overlap: 128, temporal_size: 64, temporal_overlap: 8 } },
        m_un: { class_type: 'UNETLoader', inputs: { unet_name: sv.unet, weight_dtype: 'default' } },
        m_cond: { class_type: 'SeedVR2Conditioning', inputs: { model: ['m_un', 0], vae_conditioning: ['m_enc', 0] } },
        m_k: { class_type: 'KSampler', inputs: { model: ['m_un', 0], positive: ['m_cond', 0], negative: ['m_cond', 1], latent_image: ['m_enc', 0], seed: 7, steps: 1, cfg: 1, sampler_name: 'euler', scheduler: 'simple', denoise: 1 } },
        m_dec: { class_type: 'VAEDecodeTiled', inputs: { samples: ['m_k', 0], vae: ['m_vl', 0], tile_size: 512, overlap: 128, temporal_size: 64, temporal_overlap: 8 } },
        m_post: { class_type: 'SeedVR2PostProcessing', inputs: { images: ['m_dec', 0], original_resized_images: ['m_pre0', 0], color_correction_method: 'none' } },
        m_sc: { class_type: 'ImageScale', inputs: { image: ['m_post', 0], upscale_method: 'lanczos', width: w, height: hh, crop: 'center' } },
        ...fin,
      } };
    }
    return { id: `${alto}`, fps: 32, wf: {
      m_in: { class_type: 'LoadVideo', inputs: { file: 'CALIMA_VID' } },
      m_c: { class_type: 'GetVideoComponents', inputs: { video: ['m_in', 0] } },
      m_ul: { class_type: 'UpscaleModelLoader', inputs: { model_name: 'RealESRGAN_x4plus.safetensors' } },
      m_up: { class_type: 'ImageUpscaleWithModel', inputs: { upscale_model: ['m_ul', 0], image: ['m_c', 0] } },
      m_sc: { class_type: 'ImageScale', inputs: { image: ['m_up', 0], upscale_method: 'lanczos', width: w, height: hh, crop: 'center' } },
      ...fin,
    } };
  }
  const esCanvas = () => !D.auto.kind && D.kind === 'canvas';
  const ancla = () => [(PALETAS.find((x) => x[0] === (D.paleta || '')) || [])[2], (LUCES.find((x) => x[0] === (D.luz || '')) || [])[2],
    fotoDe(CUERPOS, D.cuerpo), fotoDe(LENTES, D.lente), fotoDe(APERTURAS, D.apert), D.epoca ? fotoDe(EPOCAS, D.epoca) + ', period accurate clothes, objects and vehicles' : ''].filter(Boolean).join(', ');
  const looksFijos = () => { const a = ancla(); return a ? Object.fromEntries(Object.entries(LOOK_EN).map(([k, v]) => [k, v + ', ' + a])) : LOOK_EN; };
  const montaje = () => ({ trans: esCanvas() ? 'fundido' : (D.trans === 'estilo' ? transDe(D.look) : (D.trans || '')), trans_dur: D.transVel || 0.45, color: D.color || '', iguala: D.iguala !== false, efecto: [D.fx, D.fx2].filter(Boolean).join('+'), calidad: D.q || 0, fluido: !!D.smooth, vertical: D.ratio === '9:16', shot: tramo(), recorta: !!D.beat, sonido_vol: D.sonidoVol ?? 0.35,
    bucle: esCanvas() ? 8 : 0, letra_pos: esCanvas() ? '' : (D.lyr || ''), letra_modo: D.lyrStyle || '', norm: D.norm !== false, sonido_planos: D.sonidoLtx === 'si' || (D.sonidoLtx !== 'no' && (!D.song || !!foleyPass())), ia: esCanvas() ? null : [foleyPass(), efectoLtx(), mejoraIA()].filter(Boolean) });

  /** Lo que tarda y cuesta, a ojo: un plano son unos dos minutos de gráfica de 24 GB. */
  const usdMin = () => precioSeg('RTX 4090') * 60;
  const estimadoUsd = (n) => Math.round(n * 2 + 4) * usdMin();
  const estimate = (n) => { const min = Math.round(n * 2 + 4); return `unos ${min < 60 ? min + ' min' : (Math.round(min / 6) / 10) + ' h'} de gráfica, alrededor de ${(min * usdMin()).toFixed(2)} $`; };
  /** Si hoy ya se pasa del tope de gasto, pregunta antes de gastar más. */
  const sigueGasto = (extra) => new Promise((ok) => {
    const aviso = pasaTope(extra);
    if (!aviso) return ok(true);
    ctx.sheet('Tope de gasto', (sh) => sh.body.append(h('p', aviso),
      h('button.btn', { onclick: () => { sh.close(); ok(true); } }, 'Seguir igualmente'),
      h('button.btn.ghost', { onclick: () => { sh.close(); ok(false); } }, 'Mejor no')));
  });

  function applyEstado(est) {
    if (!est) return;
    D.beat = est.compas?.shot ? est.compas : null;
    if (est.gasto) D.gasto = est.gasto;
    if (est.lyrics && !D.lyrics.trim()) D.lyrics = est.lyrics;
    if (est.segs?.length) D.segs = est.segs;
    const c = est.concept;
    if (c) { if (c.idea) D.idea = c.idea; if (KINDS.some((k) => k.id === c.kind)) D.kind = c.kind; if (LOOKS.includes(c.look)) D.look = c.look; if (c.chars?.length && !D.chars.length) D.chars = c.chars.map((x) => ({ name: x.name || '', look: x.look || '' }));
      for (const k of ['places', 'props']) if (c[k]?.length && !(D[k] || []).length) D[k] = c[k].map((x) => ({ id: x.id || '', look: x.look || '' }));
      if (c.palette && !D.palette) D.palette = c.palette; }
    if (est.shots?.length) D.shots = est.shots.map((x, i) => ({ image: x.image, motion: x.motion, seed: x.seed, act: x.act || 'none', plano: x.plano || '', cam: x.cam || '', place: x.place || '', state: x.state === 'done' ? 'done' : x.state === 'blocked' ? 'blocked' : x.state === 'error' ? 'error' : 'new', note: x.note || '', motor: x.motor || '', rev: x.rev || null, retoma: x.retoma || 0, boceto: x.boceto || '', own: D.shots[i]?.own, ...(D.shots[i]?.luz ? { luz: D.shots[i].luz } : {}), ...(D.shots[i]?.cam2 ? { cam2: D.shots[i].cam2 } : {}), ...(D.shots[i]?.editado && D.shots[i]?.image ? { editado: true, image: D.shots[i].image, motion: D.shots[i].motion, plano: D.shots[i].plano || '', cam: D.shots[i].cam || '' } : {}) }));
    save();
  }

  // ---------------------------------------------------------------- publicar: vertical, subtítulos, fluidez con IA y paquete SEO
  /** Pasa el vídeo montado por una operación del servidor y trae el resultado a la galería. */
  async function postFinal(op, extra, etiqueta, nombre) {
    if (busy) return;
    busy = etiqueta; paint();
    try {
      const out = await runJob({ op, pid: D.id, file: 'final.mp4', ...extra }, 75 * 60000);
      if (out.error || !out.file) throw new Error(out.detail?.message || 'La gráfica no devolvió el vídeo.');
      busy = 'Trayendo el vídeo'; paint();
      await fetchFinal({ name: out.file, size: out.size, clips: D.final?.clips }, D.id, { name: `${nombre}`, prompt: `${D.idea || 'Videoclip'} · ${nombre}` });
      return out;
    } catch (e) { toast(e.message || explain(e), 8000); return null; }
    finally { busy = ''; paint(); }
  }
  /** Doblar a otro idioma (LoRA Dub It de LTX): cada plano con frase la dice traducida, con labios nuevos y una voz que imita la que tenía. */
  const LENG_EN = { es: 'Spanish', en: 'English', pt: 'Portuguese', fr: 'French', it: 'Italian', de: 'German', ca: 'Catalan', gl: 'Galician', eu: 'Basque', nl: 'Dutch', ja: 'Japanese', zh: 'Chinese', ar: 'Arabic' };
  const dubLora = () => (ltxFiles() ? lora(/ic-lora-dubit|ic-lora-lipdub/i) : null);
  const conFrases = () => D.shots.map((x, i) => [i + 1, x]).filter(([, x]) => x.state === 'done' && /^[^:]{1,40}:\s*\S/.test(x.say || ''));
  function dobladoSheet() {
    ctx.sheet('Doblar a otro idioma', (sh) => {
      const s = h('select', { 'aria-label': 'Idioma' }, voces.IDIOMAS.filter(([c]) => LENG_EN[c]).map(([c, t]) => h('option', { value: c, selected: c === 'en' }, t)));
      sh.body.append(
        h('p.note', `Cada personaje dice su frase en el idioma que elijas: LTX le mueve los labios y saca la voz nueva imitando la que tenía. Los planos sin frase no se tocan. Sale aparte en la galería. Hay ${conFrases().length} planos con frase: unos 2 minutos de gráfica por cada uno.`),
        s,
        h('button.btn', { onclick: () => { sh.close(); doblar(s.value); } }, '🌍 Doblar'),
        h('p.note', 'Un solo hablante por plano. Sale mejor si la frase traducida dura parecido a la original.'));
    });
  }
  async function doblar(code) {
    const nombre = (voces.IDIOMAS.find((x) => x[0] === code) || [code, code])[1];
    const lista = conFrases();
    if (!lista.length) return toast('Este vídeo no tiene frases dichas: no hay nada que doblar.');
    if (!dubLora()) return toast('Falta el LoRA Dub It de LTX en el volumen.', 6000);
    if (!await sigueGasto(estimadoUsd(lista.length))) return;
    busy = `Traduciendo las frases al ${nombre.toLowerCase()}…`; paint();
    try {
      const orig = Object.fromEntries(lista.map(([n, x]) => [n, x.say.replace(/^[^:]{1,40}:\s*/, '').replace(/\s*\[[^\]]{1,40}\]\s*/g, ' ').trim()]));
      const raw = await ask(`Translate these film dialogue lines into ${LENG_EN[code]} for dubbing. Keep the meaning and the tone, and keep each line about the same length as the original, because it has to fit the same seconds. Use the native script of the language. Answer ONLY with JSON with the same keys: {"1":"..."}\n${JSON.stringify(orig)}`, 1500, null, true);
      const tr = JSON.parse((raw.match(/\{[\s\S]*\}/) || ['{}'])[0]);
      const lineas = {};
      for (const [n, x] of lista) {
        const t = String(tr[n] || '').trim();
        if (t) lineas[n] = `${String(x.image || '').slice(0, 400).trim()} ${x.say.split(':')[0].trim()} speaks in ${LENG_EN[code]}, saying: "${t.replace(/"/g, "'")}"`;
      }
      if (!Object.keys(lineas).length) throw new Error('No salió la traducción. Prueba otra vez.');
      const shots = D.shots.map((x, i) => (x.state === 'done' ? clipName(i, D.ver) : null)).filter(Boolean);
      if (D.song) await ensureSong();
      busy = `Doblando ${Object.keys(lineas).length} ${Object.keys(lineas).length === 1 ? 'plano' : 'planos'} al ${nombre.toLowerCase()}…`; paint();
      const out = await runJob({ op: 'montar', pid: D.id, shots, audio: D.song ? audioName() : null, start: D.beat?.start ?? D.start, duration: Math.min(duration(), shots.length * tramo()), fade: D.fade ? 0.6 : 0,
        ...montaje(), ia: [{ id: 'dub' + code, wf: ltxDubGraph({ files: ltxFiles(), lora: dubLora(), ratio: D.ratio }), lineas }], out: `final-${code}.mp4`, letra: [] }, 90 * 60000);
      if (String(out.ia || '').startsWith('fallo')) throw new Error('El doblaje no salió: ' + String(out.ia).slice(7, 160));
      await fetchFinal({ name: out.name || `final-${code}.mp4`, size: out.size, clips: out.clips, poster: out.poster }, D.id, { name: `${D.nombre || 'video'} (${nombre})`, prompt: `Doblado al ${nombre.toLowerCase()}` });
      toast(`Versión en ${nombre.toLowerCase()} lista en la galería.`, 6000);
    } catch (e) { toast(e.message || explain(e), 8000); }
    busy = ''; paint();
  }
  function verticalSheet() {
    ctx.sheet('Versión vertical 9:16', (sh) => sh.body.append(
      h('p.note', 'Para Reels, TikTok y Shorts. Sale en la galería al lado del original.'),
      h('button.btn', { onclick: () => { sh.close(); postFinal('vertical', { modo: 'cara' }, 'Reencuadrando en vertical (sigue las caras)…', 'vertical'); } }, '🎯 Seguir a la gente'),
      h('p.note', 'Recorta el plano y el encuadre se mueve con las caras, suave y con saltos limpios en los cortes.'),
      h('button.btn.ghost', { onclick: () => { sh.close(); postFinal('vertical', { modo: 'fondo' }, 'Montando la versión vertical…', 'vertical'); } }, '🖼️ Plano entero con fondo desenfocado'),
      h('p.note', 'No se pierde nada del encuadre: va en medio y arriba y abajo el mismo plano desenfocado.')));
  }
  function subtitulosSheet() {
    ctx.sheet('Subtítulos', (sh) => sh.body.append(
      h('p.note', 'Whisper escucha lo que se dice en el vídeo y lo pone en pantalla con sus tiempos. Te deja también el .srt para YouTube.'),
      h('button.btn', { onclick: () => { sh.close(); subtitula('frase'); } }, '💬 Frase a frase (clásico)'),
      h('button.btn.ghost', { onclick: () => { sh.close(); subtitula('palabra'); } }, '⚡ Palabra a palabra, grande (estilo Reels)'),
      h('p.note', D.song ? 'En los videoclips la letra también puede ir en el montaje (opción «Letra en pantalla»); esto sirve sobre todo para diálogos y voces.' : '')));
  }
  async function subtitula(modo) {
    const out = await postFinal('subtitula', { modo, musica: !!D.song }, 'Poniendo subtítulos (Whisper)…', modo === 'palabra' ? 'subtítulos Reels' : 'subtítulos');
    if (!out?.srt) return;
    try {
      const st = await runJob({ op: 'get', pid: D.id, name: out.srt, offset: 0, length: 2000000 });
      const txt = st.data ? new TextDecoder().decode(Uint8Array.from(atob(st.data), (c) => c.charCodeAt(0))) : '';
      if (txt) ctx.sheet('Subtítulos listos', (sh) => sh.body.append(h('p.note', `${out.frases} frases. El vídeo con subtítulos está en la galería.`),
        h('button.btn', { onclick: () => saveFiles([new File([txt], `${(D.idea || 'video').slice(0, 30).replace(/[^\w-]+/g, '-')}.srt`, { type: 'text/plain' })]) }, 'Descargar el .srt')));
    } catch { /* el vídeo ya está */ }
  }
  async function paquetePublicar() {
    if (busy) return;
    busy = 'Escribiendo títulos y descripción…'; paint();
    try {
      const resumen = [D.idea, D.lyrics ? 'Letra: ' + D.lyrics.slice(0, 700) : '', 'Planos: ' + D.shots.slice(0, 10).map((x) => x.image).filter(Boolean).join(' / ').slice(0, 1200)].filter(Boolean).join('\n');
      const raw = await ask(`Eres un experto en SEO de YouTube, TikTok e Instagram en España. Prepara la publicación de este vídeo en español de España, con gancho y sin exagerar.
Devuelve SOLO un JSON con: "titulos" (3 títulos de 60 caracteres como mucho, con la palabra clave al principio), "descripcion" (120 a 180 palabras, palabras clave en la primera frase, una llamada a la acción al final), "etiquetas" (15 etiquetas de YouTube, de general a concreta), "hashtags" (6), "redes" (texto corto para TikTok o Reels con 3 hashtags) y "miniatura" (2 a 4 palabras en mayúsculas para la miniatura, que despierten curiosidad).

Vídeo:
${resumen}`, 1100, null, true, true);
      const j = JSON.parse((raw.match(/\{[\s\S]*\}/) || ['{}'])[0]);
      const mejores = D.shots.map((x, i) => [x, i]).filter(([x]) => x.state === 'done').sort((a, b2) => (b2[0].rev?.nota || 0) - (a[0].rev?.nota || 0)).slice(0, 2).map(([, i]) => i);
      const minis = [];
      for (const i of mejores) {
        const texto = String(j.miniatura || '').replace(/["«»]/g, '').slice(0, 40);
        const b = await qwenPlano(i, { etiqueta: 'miniatura', solo: true, prompt: `Turn this film frame into an eye-catching YouTube thumbnail: keep the people and the scene, make it more dramatic with stronger contrast, vivid color and a subtle glow around the subject${texto ? `, and add the big bold title text "${texto}" in a heavy sans-serif font with a thick dark outline, placed where it does not cover any face` : ''}.` });
        if (b) {
          const t = await makeThumb(b, 480);
          const item = { id: `mini-${D.id}-${Date.now().toString(36)}-${i}`, created: Date.now(), name: `miniatura-${i + 1}.jpg`, prompt: `Miniatura · ${D.idea || ''}`, styleName: 'Miniatura', mime: b.type || 'image/jpeg', kind: 'image', thumb: t.thumb, pw: t.w, ph: t.h };
          await gallery.put(item, b);
          minis.push(URL.createObjectURL(b));
        }
      }
      ctx.onGallery?.();
      const copia = (txt) => h('button.link', { onclick: () => { navigator.clipboard?.writeText(txt).then(() => toast('Copiado.')).catch(() => toast('No pude copiarlo.')); } }, 'Copiar');
      const bloque = (titulo, txt) => txt ? h('div', { style: { margin: '8px 0' } }, h('h3', titulo), h('p', { style: { whiteSpace: 'pre-wrap', userSelect: 'text' } }, txt), copia(txt)) : null;
      ctx.sheet('Paquete para publicar', (sh) => sh.body.append(
        minis.length ? h('div', { style: { display: 'grid', gridTemplateColumns: '1fr 1fr', gap: '8px' } }, minis.map((u) => h('img', { src: u, alt: 'Miniatura', style: { width: '100%', borderRadius: '10px' } }))) : null,
        minis.length ? h('p.note', 'Las miniaturas están en la galería.') : null,
        ...(j.titulos || []).slice(0, 3).map((t, k) => bloque(`Título ${k + 1}`, t)),
        bloque('Descripción', j.descripcion), bloque('Etiquetas', (j.etiquetas || []).join(', ')), bloque('Hashtags', (j.hashtags || []).join(' ')), bloque('Para TikTok y Reels', j.redes)));
    } catch (e) { toast(e.message || explain(e), 8000); }
    finally { busy = ''; paint(); }
  }

  async function fetchFinal(fin, pid, meta) {
    const blob = await getFile(fin.name, fin.size, pid, { fin: { name: fin.name, size: fin.size, clips: fin.clips }, propio: !pid, meta: meta || null });
    const slug = (meta?.name || D.song?.name || D.idea || 'videoclip').toLowerCase().normalize('NFD').replace(/\.\w{2,4}$/, '').replace(/[^a-z0-9]+/g, '-').replace(/^-|-$/g, '').slice(0, 40) || 'videoclip';
    let t = { thumb: null, w: 0, h: 0 };
    if (fin.poster) { try { t = await makeThumb(b64Blob(fin.poster, 'image/jpeg'), 480); } catch { /* sin miniatura */ } }
    if (!t.thumb) {      // sin cartel del servidor: la miniatura sale de un fotograma del propio vídeo
      try {
        const v = document.createElement('video'); v.muted = true; v.playsInline = true; v.src = URL.createObjectURL(blob);
        await new Promise((ok, ko) => { v.onloadeddata = ok; v.onerror = ko; setTimeout(ko, 8000); });
        v.currentTime = Math.min(0.5, (v.duration || 1) / 2);
        await new Promise((ok) => { v.onseeked = ok; setTimeout(ok, 3000); });
        const c = document.createElement('canvas'); c.width = v.videoWidth; c.height = v.videoHeight; c.getContext('2d').drawImage(v, 0, 0);
        const fb = await new Promise((ok) => c.toBlob(ok, 'image/jpeg', 0.85));
        URL.revokeObjectURL(v.src);
        if (fb) t = await makeThumb(fb, 480);
      } catch { /* sin miniatura */ }
    }
    const item = { id: `video-${pid || D.id}-${Date.now().toString(36)}`, created: Date.now(), name: `${slug}.mp4`, prompt: meta ? meta.prompt : D.idea, styleName: meta ? (meta.prompt === 'Podcast' ? 'Podcast' : 'Servidor') : D.look, mime: 'video/mp4', kind: 'video', thumb: t.thumb, pw: t.w, ph: t.h, pid: pid || D.id, bytes: blob.size };
    await gallery.put(item, blob);
    if (!pid) { D.final = { id: item.id, size: blob.size, clips: fin.clips }; save(); }
    ctx.autosave([item]);
    toast(meta ? 'Vídeo listo en la galería.' : 'Videoclip listo en la galería.', 6000);
    ctx.onGallery?.();
  }

  /** Guion gráfico: una miniatura de cada plano ya rodado, pedida al servidor (las guarda al lado del clip). */
  let minisPide = false; let minisT = 0; let minisH = -1;
  async function minisCarga(total) {
    const n = total || D.shots.length;
    if (!n || minisPide || Date.now() - minisT < 40000) return;
    const faltan = [];
    for (let i = 0; i < n; i++) if (!thumbs.has(i) && (total || D.shots[i]?.state === 'done')) faltan.push(clipName(i, D.ver));
    if (!faltan.length) return;
    minisPide = true; minisT = Date.now();
    try {
      const out = await runJob({ op: 'minis', pid: D.id, names: faltan.slice(0, 80) }, 4 * 60000);
      for (const [name, b64] of Object.entries(out.minis || {})) {
        const m = name.match(/^p(\d+)/);
        if (m) thumbs.set(Number(m[1]) - 1, URL.createObjectURL(b64Blob(b64, 'image/jpeg')));
      }
      paint();
    } catch { /* sin miniaturas: el guion gráfico sale con los huecos */ }
    minisPide = false;
  }
  /** Tira de planos con su fotograma: los hechos con imagen, los que faltan en gris. */
  function tira(total, hechos) {
    return h('div', { style: { display: 'grid', gridTemplateColumns: 'repeat(auto-fill, minmax(72px, 1fr))', gap: '6px', margin: '10px 0 4px' } }, Array.from({ length: total }, (_, i) =>
      h('div', { style: { position: 'relative', aspectRatio: D.ratio === '9:16' ? '9/16' : D.ratio === '1:1' ? '1' : '16/9', borderRadius: '8px', overflow: 'hidden', background: 'var(--ceniza)', border: i === hechos ? '2px solid var(--calima)' : '1px solid var(--linea)' } },
        thumbs.get(i) ? h('img', { src: thumbs.get(i), alt: '', style: { width: '100%', height: '100%', objectFit: 'cover', display: 'block' } }) : null,
        h('span', { style: { position: 'absolute', left: '4px', bottom: '3px', fontSize: '10px', color: '#fff', textShadow: '0 1px 2px #000', opacity: thumbs.get(i) ? 1 : 0.5 } }, String(i + 1)))));
  }
  /** El director a la vista: qué paso lleva, cuáles ha terminado y cuánto queda, en cristiano. */
  const FASES = [['letra', 'Escuchar la canción y sacar la letra'], ['concepto', 'Decidir la idea, el estilo y los personajes'], ['guion', 'Escribir el guion, plano a plano'],
    ['planos', 'Rodar los planos'], ['supervision', 'Revisar que todo cuadre'], ['montaje', 'Montar el vídeo']];
  function directorVivo() {
    const f = { pausa: 'planos', revision: 'supervision', listo: 'montaje' }[prog?.fase] || prog?.fase;
    const idx = FASES.findIndex((x) => x[0] === f);
    const pct = prog?.total ? Math.round((prog.hechos / prog.total) * 100) : 0;
    return h('div.vivo',
      h('div.vivo-h', h('i.pulso'), h('strong', idx < 0 ? (prog?.msg || busy || 'Arrancando la gráfica') : 'El director está trabajando')),
      FASES.map(([k, t], i) => h('div', { class: 'paso' + (i < idx ? ' ok' : i === idx ? ' on' : '') },
        h('i', i < idx ? '✓' : String(i + 1)),
        h('div', h('span', t),
          i === idx ? h('small', prog.msg + (k === 'planos' && prog.total ? ` · quedan ${estimate(prog.total - prog.hechos).split(',')[0]}` : '')) : null,
          i === idx && k === 'planos' && prog.total ? h('div.barra', h('b', { style: { width: Math.max(3, pct) + '%' } })) : null,
          i === idx && k === 'planos' && prog.total ? tira(prog.total, prog.hechos) : null))),
      prog?.fase === 'planos' ? masGraficas() : null,
      h('p.note', `Trabaja sola en RunPod${prog?.gpu ? ` (${String(prog.gpu).replace(/NVIDIA|GeForce/gi, '').trim()})` : ''}: puedes bloquear el móvil o cerrar la app y volver luego.`),
      D.job ? h('button.btn.ghost', { onclick: cancel }, 'Parar') : null);
  }
  /** Con muchos planos pendientes se ofrece meter más gráficas sin parar el rodaje; con varias, se dice cuántas van. */
  function masGraficas() {
    const quedan = (prog?.total || 0) - (prog?.hechos || 0); const g = Math.min(3, D.graficas || 1);
    const activas = 1 + (D.apoyo || []).length;
    if (g > 1) return h('p.note', { style: { color: 'var(--calima)' } }, `⚡ ×${g}: ${activas} gráfica${activas > 1 ? 's' : ''} rodando planos a la vez${activas < g ? ' (las demás arrancando)' : ''}.`);
    if (quedan < 5) return null;
    return h('div.row', h('span', `Quedan ${quedan} planos`, h('small', 'Con más gráficas se reparten y acaba antes. Cuesta casi lo mismo (cada una cobra mientras trabaja) más 1 o 2 minutos de arranque.')),
      h('div', { style: { display: 'flex', gap: '6px' } }, [2, 3].map((v) => h('button.chip', { disabled: apoyando, onclick: () => { D.graficas = v; store.set('graficas', v); save(); lanzaApoyo(true); } }, '×' + v))));
  }
  /** Lo que ya hay hecho en este proyecto, de un vistazo. */
  function resumenDirector() {
    const hechos = doneCount();
    if (!hechos) return null;
    const cantan = D.shots.filter((x) => x.act === 'sing').length; const bailan = D.shots.filter((x) => x.act === 'dance').length;
    const tipo = (KINDS.find((k) => k.id === D.kind) || {}).name;
    const lin = [
      `${hechos} de ${D.shots.length} planos rodados${cantan ? `, ${cantan} cantando` : ''}${bailan ? `, ${bailan} bailando` : ''}`,
      [tipo, D.look].filter(Boolean).join(' · '),
      D.chars.length ? 'Reparto: ' + D.chars.map((c) => c.name).filter(Boolean).join(', ') : '',
      D.final ? 'Vídeo montado y guardado en la galería' : hechos < D.shots.length ? 'Faltan planos: dale a continuar' : 'Planos listos: falta montar',
      D.gasto ? 'Gasto real: ' + gasto(D.gasto) : '',
    ].filter(Boolean);
    return h('div.vivo.hecho', h('div.vivo-h', h('strong', 'Cómo va este proyecto')), lin.map((t) => h('div.paso.ok', h('i', '✓'), h('div', h('span', t)))));
  }

  /** Sigue un trabajo del director hasta que acabe. Se puede cerrar la app: la gráfica sigue sola. */
  async function follow() {
    if (following || !D.job) return;
    following = true; piloting = true; paint();
    let acabado = false;
    try {
      for (;;) {
        let st;
        try { st = await rp('/status/' + D.job, undefined, 20000); } catch (e) {
          if (e.status === 404) { st = { status: 'GONE' }; } else { await new Promise((r) => setTimeout(r, 6000)); continue; }
        }
        apuntaGasto(st);
        if (!['IN_QUEUE', 'IN_PROGRESS'].includes(st.status)) for (const a of D.apoyo || []) rp('/status/' + (a.id || a), undefined, 15000).then(apuntaGasto).catch(() => {});      // lo que gastaron las gráficas de apoyo
        if (st.status === 'IN_QUEUE') { prog = { msg: 'Esperando una gráfica libre', hechos: 0, total: shotCount() }; }
        else if (st.status === 'IN_PROGRESS') {
          if (st.output?.msg) prog = st.output;
          if (st.output?.gpu) notaGpu(st.output.gpu);
          if (prog?.fase === 'planos' && (D.graficas || 1) > 1) lanzaApoyo();
          if (prog?.fase === 'planos' && prog.hechos && prog.hechos !== minisH) { minisH = prog.hechos; minisCarga(prog.total); }      // el guion gráfico se va llenando según salen los planos
        }
        else {
          let out = st.output || {};
          if (st.status !== 'COMPLETED') {      // caducó o falló: miro lo que dejó hecho en el volumen
            const est = (await runJob({ op: 'estado', pid: D.id }).catch(() => ({}))).estado;
            applyEstado(est);
            D.job = null; save();
            if (est?.final && !D.final) { busy = 'Trayendo el vídeo'; paint(); await fetchFinal(est.final); }
            else if (st.status !== 'GONE') toast(st.status === 'CANCELLED' ? 'Parado. Lo hecho se queda guardado.' : 'La gráfica cortó el trabajo. Dale a continuar y sigue por donde iba.', 7000);
            break;
          }
          if (out.error) { D.job = null; save(); toast(out.detail?.message || 'La gráfica devolvió un error', 8000); break; }
          applyEstado(out.estado);
          if (out.voces_pj) { D.job = null; save(); grabaVoces(out.voces_pj); break; }
          if (out.storyboard) {
            D.job = null; D.rebocetar = []; save();
            await cargaBocetos();
            toast('Guion gráfico listo: mira las imágenes, marca las que quieras repetir y dale a animar.', 9000);
            break;
          }
          if (out.revisar) {
            D.job = null; save();
            if (hoja) URL.revokeObjectURL(hoja);
            hoja = out.revisar.hoja ? URL.createObjectURL(b64Blob(out.revisar.hoja, 'image/jpeg')) : null;
            toast('Planos listos. Échales un ojo y monta cuando te cuadre.', 8000);
            break;
          }
          if (out.continuar) { D.job = (await rp('/run', { input: lastInput() }, 60000)).id; save(); continue; }
          D.job = null; save();
          if (out.final) { busy = 'Trayendo el vídeo'; paint(); await fetchFinal(out.final); acabado = true; }
          break;
        }
        paint();
        await new Promise((r) => setTimeout(r, 5000));
      }
    } catch (e) { toast(e.message || explain(e), 7000); }
    following = false; piloting = false; busy = ''; prog = null; paint();
    if (acabado) siguiente();
  }

  /** Lanzamiento de single: el videoclip y, cuando acabe, la portada, un short vertical y el Canvas con los mismos personajes y estilo. */
  function pack() {
    if (!D.song) return toast('Sube antes la canción.');
    if (!confirm(`Lanzamiento de single: primero el videoclip y después, solos, la portada, un short vertical de 15 segundos y el Canvas de Spotify, con los mismos personajes, sitios y estilo. En total ${estimate(shotCount() + 5)}. ¿Adelante?`)) return;
    store.set('cola', [{ tipo: 'portada' }, { tipo: 'short' }, { tipo: 'canvas' }]);
    D.rev = false; save();
    autopilot(false);
    if (audio) tramosFuertes(audio, 15, 1).then(([st]) => { const q = cola(); const it = q.find((x) => x.tipo === 'short'); if (it && st != null) { it.start = st; store.set('cola', q); } }).catch(() => {});
  }

  // ---------------------------------------------------------------- Auto Shorts
  /** Las partes más potentes de la canción (estribillo, subidón): ventanas de «len» segundos con más energía, sin pisarse, arrancando en el golpe. */
  async function tramosFuertes(file, len, n = 1) {
    const OAC = window.OfflineAudioContext || window.webkitOfflineAudioContext;
    const buf = await new OAC(1, 2, 22050).decodeAudioData(await file.arrayBuffer());
    const dur = buf.duration;
    if (dur <= len + 1) return [0];
    const paso = 0.5, sr = buf.sampleRate, ch = buf.getChannelData(0), e = [];
    for (let t = 0; t + paso <= dur; t += paso) {
      const a = Math.floor(t * sr), b = Math.floor((t + paso) * sr); let q = 0, k = 0;
      for (let i = a; i < b; i += 8) { q += ch[i] * ch[i]; k += 1; }
      e.push(Math.sqrt(q / Math.max(1, k)));
    }
    const w = Math.min(e.length, Math.round(len / paso)), pre = [0];
    for (const x of e) pre.push(pre[pre.length - 1] + x);
    const cand = [];
    for (let i = 0; i + w <= e.length; i++) cand.push([(pre[i + w] - pre[i]) / w, i]);
    cand.sort((x, y) => y[0] - x[0]);
    const elegidos = [];
    for (const [, i] of cand) { if (elegidos.every((j) => Math.abs(j - i) >= w)) elegidos.push(i); if (elegidos.length >= n) break; }
    return elegidos.map((i) => {        // que empiece justo donde entra el golpe: el mayor salto de energía cerca del arranque
      let mejor = i, salto = -Infinity;
      for (let j = Math.max(1, i - 20); j <= Math.min(e.length - w, i + 4); j++) { const d = e[j] - e[j - 1]; if (d > salto) { salto = d; mejor = j; } }
      return Math.round(mejor * paso * 10) / 10;
    });
  }
  let autoSong = null;          // { file, name, duration } solo para Auto Shorts
  const autoCfg = () => ({ look: 'Dark fantasy 1984', len: 30, n: 1, lyr: '', idea: '', pj: '', ...store.get('autoShorts', {}) });
  const cancionAuto = () => autoSong || (audio && D.song ? { file: audio, name: D.song.name, duration: D.song.duration } : null);
  function cargaAuto(file) {
    if (!file) return;
    const url = URL.createObjectURL(file); const a = new Audio(); a.preload = 'metadata';
    a.onloadedmetadata = () => { autoSong = { file, name: file.name, duration: Math.round(a.duration * 10) / 10 }; URL.revokeObjectURL(url); pinta(); };
    a.onerror = () => { URL.revokeObjectURL(url); toast('No pude leer ese audio. Prueba con MP3, M4A o WAV.', 5000); };
    a.src = url;
  }
  function paintAuto(body) {
    const A = autoCfg(), c = cancionAuto(), working = !!busy || running > 0 || piloting || !!D.job;
    const set = (k, v) => { store.set('autoShorts', { ...autoCfg(), [k]: v }); pinta(); };
    const segA = (list, value, k, label) => h('div.seg', list.map((x) => h('button', { class: x === value ? 'on' : '', disabled: working, onclick: () => set(k, x) }, label(x))));
    const songIn = h('input', { type: 'file', accept: 'audio/*', hidden: true, onchange: () => cargaAuto(songIn.files[0]) });
    const planos = Math.ceil(Math.min(A.len, c?.duration || A.len) / 5.0625) * A.n;
    body.replaceChildren(
      h('p.note', 'Sube tu música y Calima hace los shorts solo: busca la parte más potente de la canción (el estribillo o el subidón), se inventa la idea, rueda en vertical al compás y te lo deja montado para subir.'),
      songIn,
      h('button.row', { disabled: working, onclick: () => songIn.click() }, h('span', c ? c.name : 'Subir la canción', h('small', c ? `${Math.round(c.duration)} s${autoSong ? '' : ' · la del videoclip'}` : 'MP3, M4A o WAV')), h('em', c ? 'Cambiar' : 'Elegir')),
      h('h3', 'Estilo'),
      h('select', { disabled: working, 'aria-label': 'Estilo', onchange: (e) => set('look', e.target.value) }, [['auto', 'Lo elige la IA'], ...LOOKS_IA().map((l) => [l, l])].map(([v, t]) => h('option', { value: v, selected: v === A.look }, t))),
      h('h3', 'Protagonista'),
      h('select', { disabled: working, 'aria-label': 'Protagonista', onchange: (e) => set('pj', e.target.value) }, [['', 'Que lo invente la IA'], ...pjLista.map((p) => [p.id, p.name + (p.lora ? ' · con su ID' : '')])].map(([v, t]) => h('option', { value: v, selected: v === A.pj }, t))),
      h('p.note', A.pj ? 'Sale en todos los shorts con su cara de tus personajes guardados.' : 'Para salir tú o tu personaje en todos, guárdalo antes en «Mis personajes».'),
      h('h3', 'Duración de cada short'),
      segA([15, 30, 45, 60], A.len, 'len', (x) => x + ' s'),
      h('h3', 'Cuántos shorts'),
      segA([1, 2, 3], A.n, 'n', String),
      h('p.note', A.n > 1 ? 'Cada uno sale de una parte distinta de la canción y con su propia idea. Se ruedan uno detrás de otro, sin tocar nada.' : 'Sale de la parte más potente de la canción.'),
      h('h3', 'Letra en pantalla'),
      segA(['', 'abajo', 'centro'], A.lyr, 'lyr', (x) => ({ '': 'No', abajo: 'Abajo', centro: 'En el centro' })[x]),
      h('h3', 'De qué va (opcional)'),
      h('textarea.inp', { disabled: working, placeholder: 'Si lo dejas vacío, la IA se inventa la historia escuchando la letra y la música.', value: A.idea, oninput: (e) => store.set('autoShorts', { ...autoCfg(), idea: e.target.value }) }),
      h('button.btn', { disabled: working || !c, onclick: lanzaAuto }, A.n > 1 ? `⚡ Crear ${A.n} shorts` : '⚡ Crear el short'),
      h('p.note', working && D.job ? 'Hay algo rodándose: espera a que acabe.' : `En total ${estimate(planos + 2 * A.n)}.`),
      busy ? h('p.note', busy + '…') : null);
  }
  async function lanzaAuto() {
    const A = autoCfg(), c = cancionAuto();
    if (!c) return toast('Sube antes la canción.');
    if (D.job || piloting || running > 0) return toast('Espera a que acabe lo que se está rodando.');
    busy = 'Buscando la parte más potente de la canción'; pinta();
    let starts = [Math.max(0, Math.min((c.duration || 0) * 0.3, (c.duration || 0) - A.len))];
    try { const r = await tramosFuertes(c.file, A.len, A.n); if (r.length) starts = r; } catch { /* sin análisis: el primer tercio */ }
    busy = '';
    const len = Math.max(5, Math.min(A.len, Math.floor(c.duration || A.len))), nombre = c.name.replace(/\.\w{2,4}$/, ''), autoLook = A.look === 'auto';
    audio = c.file; autoSong = null;
    D = Object.assign(blank(), { graficas: D.graficas || store.get('graficas', 1) }, {
      song: { name: c.name, size: c.file.size, duration: c.duration, uploaded: false }, ratio: '9:16', span: 'custom', custom: len, start: starts[0] || 0,
      kind: 'short', auto: { kind: false, look: autoLook }, ...(autoLook ? {} : { look: A.look }), idea: A.idea || '', lyr: A.lyr || '', asked: true, rev: false,
      nombre: nombre + (starts.length > 1 ? ' · short 1' : ' · short') });
    thumbs.clear(); owns.clear(); hoja = null;
    const prota = A.pj && pjLista.find((p) => p.id === A.pj);
    if (prota) await pjUse(prota);
    store.set('cola', starts.slice(1).map((st, k) => ({ tipo: 'short', start: st, custom: len, n: k + 2, idea: A.idea || '', autoLook })));
    save(); mode = 'clip'; store.set('videoMode', 'clip'); show();
    autopilot(false);
  }
  async function siguiente() {
    const q = cola();
    if (!q.length || D.job) return;
    const it = q.shift(); store.set('cola', q);
    try {
      if (it.tipo === 'portada') {
        busy = 'Sacando la portada'; paint();
        const out = await runJob({ op: 'portada', pid: D.id }, 5 * 60000);
        const blob = await getFile(out.name, out.size, D.id);
        const t = await makeThumb(blob, 480);
        const item = { id: `portada-${D.id}-${Date.now().toString(36)}`, created: Date.now(), name: `portada-${D.id}.jpg`, prompt: D.idea, styleName: D.look, mime: 'image/jpeg', kind: 'image', thumb: t.thumb, pw: t.w, ph: t.h };
        await gallery.put(item, blob);
        ctx.autosave([item]); ctx.onGallery?.();
        toast('Portada de 3000 píxeles en la galería.', 5000);
        busy = ''; paint();
        return siguiente();
      }
      const base = JSON.parse(JSON.stringify(D));
      const nombre = (base.nombre || (base.song?.name || 'single').replace(/\.\w{2,4}$/, '')).replace(/ · (short( \d+)?|Canvas)$/, '');
      D = Object.assign(blank(), base, { id: 'v' + Date.now().toString(36), ver: 0, shots: [], final: null, job: null, beat: null, gasto: null, asked: true, rev: false, auto: { kind: false, look: false }, ratio: '9:16', span: 'custom' },
        it.tipo === 'short' ? { kind: 'short', custom: it.custom || 15, nombre: nombre + (it.n ? ` · short ${it.n}` : ' · short'), ...(it.start != null ? { start: it.start } : {}), ...(it.idea != null ? { idea: it.idea } : {}), ...(it.autoLook ? { auto: { kind: false, look: true } } : {}) } : { kind: 'canvas', custom: 10, lips: 'no', dance: 'no', nombre: nombre + ' · Canvas' });
      if (D.song) D.song.uploaded = false;
      D.chars.forEach((c) => { if (c.ref) { if (refs.has(c.ref)) c.refUp = false; else { delete c.ref; delete c.refUp; } } });
      thumbs.clear(); owns.clear(); hoja = null; save(); paint();
      await autopilot(false);
    } catch (e) { busy = ''; paint(); toast(e.message || explain(e), 7000); }
  }

  /** Lo que el artista retocó a mano en cada plano (texto, encuadre, cámaras, luz): el director lo respeta en el guion gráfico y al animar. */
  const retoques = () => D.shots.map((x, i) => (x.editado || x.cam2 || x.luz ? { n: i + 1, cam: x.cam || '', plano: x.plano || '', cam2: x.cam2 || '', luz: x.luz ? fotoDe(LUCES, x.luz).replace(/ in every shot$/, '') : '',
    ...(x.editado ? { image: x.image, motion: x.motion } : {}) } : null)).filter(Boolean);
  function lastInput() {
    const t = plantilla();
    if (t.stop) throw new Error(t.stop);
    return {
      op: 'director', motor_voz: labiosLtx() ? 'LTX-2.5 (canta)' : '', plano_ing: conLtx() && D.hojaRef !== false && (D.ratio || '16:9') === '16:9' && lora(/ic-lora-ingredients/i) ? ltxIngGraph({ files: ltxFiles(), lora: lora(/ic-lora-ingredients/i), ratio: D.ratio }) : null, ckpt_estilo: { anime: pick(caps.ckpts, /noob/i) || pick(caps.ckpts, /illustrious/i) || undefined }, pid: D.id, ver: D.ver, audio: D.song ? audioName() : null, start: D.start, duration: duration(),
      idea: D.idea, notes: [D.director, notasFijas(), gustosTexto(), D.epoca ? `Era: the story is ${fotoDe(EPOCAS, D.epoca)}; everything on screen belongs to that time.` : '', fotoDe(TEMPOS, D.tempo), D.genero ? `Genre conventions to follow: ${(GENEROS.find((g) => g[0] === D.genero) || [])[2] || D.genero}.` : ''].filter(Boolean).join('\n'), retoques: retoques(), kind: D.auto.kind ? '' : D.kind, look: D.auto.look ? '' : D.look, lyrics: D.lyrics, segs: D.segs || [],
      chars: D.chars.filter((c) => c.look.trim()).map((c) => ({ name: c.name, look: c.look, ...(c.ficha?.kind ? { ser: c.ficha.kind } : {}), ...(c.ref && c.refUp ? { ref: c.ref } : {}), ...(c.lora && !c.idOff ? { lora: c.lora, trig: c.trig, clase: c.clase || 'person' } : {}) })), ...(D.chars.some((c) => c.lora && !c.idOff) ? { plano_pj: plantillaPj() } : {}), has_ref: D.chars.some((c) => c.upload),
      plano_msr: conLtx() && D.refs === 'msr' && lora(/Licon-MSR/i) && caps.nodes.has('ComfyUILTX25MSRMultiReferenceGuide') ? ltxMsrGraph({ files: ltxFiles(), lora: lora(/Licon-MSR/i), ratio: D.ratio }) : null,
      parte: [0, Math.max(1, Math.min(3, D.graficas || 1))],      // la principal siempre reparte: si a mitad de rodaje se suben las gráficas, las nuevas cogen planos libres
      plano_cont: D.cont && !esCanvas() ? (conLtx() ? aLtx(plantillaRef(false, true)) : plantillaRef(false, true)) : null, continuidad: !!D.cont, candidatos: D.cand ? 2 : 0,
      plano_ref: conLtx() ? aLtx(plantillaRef(false)) : plantillaRef(false), plano_voz_ref: (D.song && D.lips !== 'no') || hayVoces() ? plantillaRef(true) : null,
      plano_baile: D.song && D.dance !== 'no' ? plantillaBaile(false) : null, plano_baile_ref: D.song && D.dance !== 'no' ? plantillaBaile(true) : null, fade: D.fade ? 0.6 : 0,
      kinds: KINDS, looks: looksFijos(), llm: llmGraph({ llm: llmGrande(), prompt: 'x', maxLength: 1200, seed: 1 }), plano: conLtx() ? aLtx(t.workflow) : t.workflow, motor: conLtx() ? 'LTX-2.5' : 'Wan 2.2',
      plano_voz: (D.song && D.lips !== 'no') || hayVoces() ? plantillaVoz() : null, plano_habla: hayVoces() ? plantillaVoz(true) : null, plano_habla_ref: hayVoces() ? plantillaRef(true, false, true) : null, labios: D.lips, baile: D.dance, memoria: ctx.memoria(), planos: vocab(PLANOS), camaras: vocab(CAMARAS), places: (D.places || []).filter((x) => x.look.trim() && x.id.trim()), props: (D.props || []).filter((x) => x.look.trim() && x.id.trim()), palette: (PALETAS.find((x) => x[0] === (D.paleta || '')) || [])[2] || D.palette || '', ...montaje(), shot: SHOT, revisar: !!D.rev, storyboard: !!D.guiado && D.storyOk !== D.ver, rebocetar: D.rebocetar || [], compas: !!D.beatOn && !!D.song, plano_mov: D.song && D.dance !== 'no' ? plantillaMov(false) : null, plano_mov_ref: D.song && D.dance !== 'no' ? plantillaMov(true) : null, supervisar: D.sup !== false, ancla: D.ancla !== 'no', voces: D.voz !== false, auto_ref: D.autoRef !== false && !!qwenFiles(), habla: !!D.habla, voces_todos: hayVoces() && vocesTodos(), voces_pj: hayVoces() ? Object.fromEntries(D.chars.filter((c) => c.voz?.id).map((c) => [c.name, true])) : null, voces_listas: D.vocesOk === D.ver,
    };
  }

  /** Videoclip entero en la gráfica: letra, idea, guion, planos y montaje. */
  async function autopilot(keep) {
    if ((caps.server || 0) < 32) {      // la gráfica se pone al día sola: no hay que ir a Ajustes
      busy = 'Poniendo al día la gráfica'; paint();
      try { await loadCaps(true); } catch { /* se avisa abajo */ }
      busy = ''; paint();
      if ((caps.server || 0) < 32) return toast('La gráfica sigue con una versión antigua. Espera un par de minutos y prueba otra vez.', 7000);
    }
    if (!llmName()) return toast('Falta el modelo de texto en el volumen.', 6000);
    if (!D.song && !D.idea.trim() && !D.lyrics.trim()) return toast('Sube la canción o cuenta de qué va.');
    if (D.song && !D.asked && !keep) return preguntas(() => autopilot(false));
    if (!await sigueGasto(keep ? 0 : estimadoUsd(shotCount()))) return;
    try {
      if (!keep || !D.ver) { D.ver = (D.ver || 0) + 1; D.shots = []; D.final = null; D.beat = null; D.gasto = null; hoja = null; thumbs.clear(); owns.clear(); }
      const input = lastInput();
      piloting = true; prog = { msg: 'Preparando', hechos: 0, total: shotCount() }; paint();
      if (D.song) await ensureSong();
      for (const c of D.chars) {      // las imágenes de referencia viajan al proyecto antes de rodar
        if (c.ref && !c.refUp && refs.has(c.ref)) { await putFile(refs.get(c.ref).blob, c.ref, D.id, 'la referencia'); c.refUp = true; save(); }
      }
      const input2 = lastInput();
      busy = '';
      D.job = (await rp('/run', { input: input2 }, 60000)).id; save();
      follow();
    } catch (e) { piloting = false; busy = ''; paint(); toast(e.message || explain(e), 7000); }
  }

  /** Asistente: escribes en español lo que quieres y la IA lo convierte en ajustes del proyecto (o cambia planos ya escritos). */
  async function asistente(texto) {
    if (!texto.trim()) return toast('Escribe qué quieres: «un short vertical de 15 segundos estilo neón con baile», «pon el plano 3 en primer plano con travelling»…');
    if (!llmName()) return toast('Falta el modelo de texto en el volumen.', 6000);
    const ids = (l) => l.filter((x) => x[0]).map((x) => `${x[0]} (${x[1]})`).join(', ');
    const estado = { nombre: D.nombre || '', idea: D.idea, kind: D.auto.kind ? 'auto' : D.kind, look: D.auto.look ? 'auto' : D.look, ratio: D.ratio, span: D.span, custom: D.custom, start: D.start,
      lips: D.lips, dance: D.dance, trans: D.trans, fx: D.fx, q: D.q, smooth: D.smooth, song: D.song ? `${D.song.name}, ${Math.round(D.song.duration)} s` : 'none',
      shots: D.shots.slice(0, 40).map((x, i) => ({ n: i + 1, state: x.state, plano: x.plano || '', cam: x.cam || '', act: x.act || 'none', image: (x.image || '').slice(0, 80) })) };
    const prompt = `You are the creative director and control brain of Calima, a private video studio app. You think like a seasoned music video and advertising director: you care about the hook, rhythm, framing and a consistent look. The user tells you in Spanish what they want; you turn it into project settings and shot changes. You understand film language in Spanish and English (plano general, primer plano, contrapicado, travelling, plano secuencia, dron, cámara en mano, barrido...).

Current project:
${JSON.stringify(estado)}

Allowed values:
- kind: auto, ${KINDS.map((k) => `${k.id} (${k.name})`).join(', ')}
- look: auto, ${LOOKS_IA().join(', ')}
- ratio: 16:9 (horizontal), 9:16 (vertical, shorts, reels, tiktok), 1:1
- span: full (whole song), 30, custom (then "custom" = seconds); "start" = second of the song where it begins
- lips, dance: auto, si, no
- trans: ${TRANS.map((x) => (x[0] || 'corte') + ' (' + x[1] + ')').join(', ')}
- fx: ${FX.map((x) => (x[0] || 'ninguno') + ' (' + x[1] + ')').join(', ')}
- color (colour grade): ${COLORES.map((x) => (x[0] || 'ninguno') + ' (' + x[1] + ')').join(', ')}
- paleta (fixed palette in every shot): ${PALETAS.map((x) => (x[0] || 'libre') + ' (' + x[1] + ')').join(', ')}
- q: 0, 720, 1080. smooth: true or false
- lyr (lyrics on screen, lyric video): no, abajo, centro, arriba
- shot "plano": ${ids(PLANOS)}
- shot "cam": ${ids(CAMARAS)}
- shot "act": sing, dance, none

Answer with JSON only. Include ONLY the keys the user asked to change: never touch a setting they did not mention, and never list shots that do not exist in the current project. "idea" and "reply" are written in Spanish.
{"nombre":"...","idea":"what the video shows, in Spanish","notes":"director notes in English, including any camera or framing wishes that apply to the whole video","kind":"...","look":"...","ratio":"...","span":"...","custom":15,"start":0,"lips":"...","dance":"...","trans":"...","fx":"...","q":0,"smooth":false,"lyr":"abajo",
"shots":[{"n":3,"plano":"id","cam":"id","act":"none","image":"new still description in English, only if the user asked to change what is seen","motion":"new movement in English, only if asked"}],
"reply":"one or two short sentences telling the user what you set up, or answering their question, with one concrete creative suggestion when it helps. Written in informal Spanish from the Canary Islands (words like chacho, mi niño, fuerte, ños; ustedes, never vosotros), warm and direct"}

User: ${texto.trim()}`;
    busy = 'La IA está preparando el proyecto…'; paint();
    try {
      let r;
      try { r = parseJson(await ask(prompt, 900)); } catch { r = parseJson(await ask(prompt, 900)); }
      const has = (list, v) => list.some((x) => x[0] === v);
      if (typeof r.nombre === 'string' && r.nombre.trim()) D.nombre = r.nombre.trim().slice(0, 60);
      if (typeof r.idea === 'string' && r.idea.trim()) D.idea = r.idea.trim();
      if (typeof r.notes === 'string' && r.notes.trim()) D.director = [D.director.trim(), r.notes.trim()].filter(Boolean).join('\n').slice(-900);
      if (r.kind === 'auto') D.auto.kind = true; else if (KINDS.some((k) => k.id === r.kind)) { D.kind = r.kind; D.auto.kind = false; }
      if (r.look === 'auto') D.auto.look = true; else if (LOOKS.includes(r.look)) { D.look = r.look; D.auto.look = false; }
      if (SIZES[r.ratio]) D.ratio = r.ratio;
      if (['full', '30', 'custom'].includes(String(r.span))) D.span = String(r.span);
      if (Number(r.custom) >= 5) { D.custom = Math.min(600, Math.round(Number(r.custom))); if (r.span === undefined) D.span = 'custom'; }
      if (Number(r.start) >= 0 && r.start !== undefined) D.start = Math.round(Number(r.start));
      // si el usuario pide el videoclip o la canción entera, manda eso por encima de lo que conteste el modelo
      if (/\b(complet[oa]|enter[oa]|toda la canci[oó]n|de principio a fin|desde el principio hasta el final)\b/i.test(texto) && !/\b\d+\s*(s|seg|segundos)\b/i.test(texto)) { D.span = 'full'; D.start = 0; }
      for (const k of ['lips', 'dance']) if (TRI[r[k]]) { D[k] = r[k]; D.asked = true; }
      if (r.trans !== undefined && has(TRANS, r.trans === 'corte' ? '' : r.trans)) D.trans = r.trans === 'corte' ? '' : r.trans;
      if (r.fx !== undefined && has(FX, r.fx === 'ninguno' ? '' : r.fx)) D.fx = r.fx === 'ninguno' ? '' : r.fx;
      if (r.color !== undefined && has(COLORES, r.color === 'ninguno' ? '' : r.color)) D.color = r.color === 'ninguno' ? '' : r.color;
      if (r.paleta !== undefined && has(PALETAS, r.paleta === 'libre' ? '' : r.paleta)) D.paleta = r.paleta === 'libre' ? '' : r.paleta;
      if ([0, 720, 1080].includes(Number(r.q)) && r.q !== undefined) D.q = Number(r.q);
      if (typeof r.smooth === 'boolean') D.smooth = r.smooth;
      if (['no', 'abajo', 'centro', 'arriba'].includes(r.lyr)) D.lyr = r.lyr === 'no' ? '' : r.lyr;
      if (r.kind === 'canvas') { D.ratio = '9:16'; D.span = 'custom'; D.custom = 10; D.lips = 'no'; D.dance = 'no'; D.asked = true; }
      let tocados = 0;
      for (const c of Array.isArray(r.shots) ? r.shots : []) {
        const x = D.shots[Number(c.n) - 1];
        if (!x) continue;
        if (has(PLANOS, c.plano)) x.plano = c.plano;
        if (has(CAMARAS, c.cam)) x.cam = c.cam;
        if (['sing', 'dance', 'none'].includes(c.act)) x.act = c.act;
        if (typeof c.image === 'string' && c.image.trim() && !x.own) x.image = c.image.trim();
        if (typeof c.motion === 'string' && c.motion.trim()) x.motion = c.motion.trim();
        x.state = 'new'; x.seed = Math.floor(Math.random() * 2 ** 40); tocados++;
      }
      if (tocados) D.final = null;
      save(); busy = ''; paint();
      toast((typeof r.reply === 'string' && r.reply.trim() ? r.reply.trim() : 'Hecho.') + (tocados ? ` ${tocados === 1 ? 'Un plano queda' : tocados + ' planos quedan'} pendiente${tocados === 1 ? '' : 's'} de volver a generar.` : ''), 9000);
    } catch (e) { busy = ''; paint(); toast(e instanceof SyntaxError || /JSON/.test(e.message || '') ? 'La IA no se aclaró. Dilo de otra forma, más corto.' : (e.message || explain(e)), 7000); }
  }

  /** El director te entrevista: piensa las preguntas que le faltan, contestas escribiendo o de viva voz y con eso prepara el proyecto. */
  async function entrevista() {
    if (!llmName()) return toast('Falta el modelo de texto en el volumen.', 6000);
    busy = 'El director está pensando qué preguntarte…'; paint();
    let qs = [];
    try {
      const prompt = `You are the creative director of Calima, a private video studio. Before shooting you interview the artist. Ask the 5 questions whose answers will most improve THIS video: who appears and what they look like, the place and mood, the story or hook, lip sync and dancing, camera style, where it will be published (which decides format and length). Skip what is already decided.

Already known: ${JSON.stringify({ idea: D.idea, notes: [D.director, notasFijas(), gustosTexto()].filter(Boolean).join('\n'), kind: D.auto.kind ? 'undecided' : D.kind, look: D.auto.look ? 'undecided' : D.look, format: D.ratio, characters: D.chars.map((c) => c.look), song: D.song ? D.song.name : 'none', lyrics: (D.lyrics || '').slice(0, 600) })}

Write the questions in informal Spanish from the Canary Islands (ustedes, never vosotros), short and concrete, each with one example answer in brackets.
Answer with JSON only: {"questions":["...","...","...","...","..."]}`;
      let r;
      try { r = parseJson(await ask(prompt, 600)); } catch { r = parseJson(await ask(prompt, 600)); }
      qs = (Array.isArray(r.questions) ? r.questions : []).map(String).filter((q) => q.trim()).slice(0, 6);
    } catch (e) { busy = ''; paint(); return toast(e instanceof SyntaxError || /JSON/.test(e.message || '') ? 'El director se lio. Dale otra vez.' : (e.message || explain(e)), 7000); }
    busy = ''; paint();
    if (!qs.length) return toast('El director no tiene preguntas: ya puedes rodar.');
    ctx.sheet('El director pregunta', (sh) => {
      const areas = qs.map(() => h('textarea.inp', { placeholder: 'Contesta aquí o usa el micro', style: { minHeight: '64px' } }));
      sh.body.append(
        h('p.note', 'Contesta lo que quieras, escribiendo o hablando. Lo que dejes en blanco lo decide la IA. La voz se pasa a texto en tu gráfica, no sale de ahí.'),
        qs.map((q, i) => [h('h3', q), areas[i], micBtn(() => areas[i], 'Contestar hablando')]),
        h('button.btn', { style: { background: 'var(--calima)', marginTop: '12px' }, onclick: async () => {
          const texto = qs.map((q, i) => (areas[i].value.trim() ? `Pregunta: ${q}\nRespuesta: ${areas[i].value.trim()}` : '')).filter(Boolean).join('\n');
          sh.close();
          if (texto) await asistente('Entrevista con el director. Ajusta el proyecto con mis respuestas y guarda en "notes" todo lo que sirva para dirigir:\n' + texto);
        } }, 'Preparar el proyecto con esto'));
    });
  }

  /** Todos los proyectos de vídeo: abrir para seguir o cambiar, bajar el vídeo o borrarlo. */
  function proyectos() {
    ctx.sheet('Proyectos', (sh) => {
      const all = Object.values(projs()).sort((a, b) => b.t - a.t);
      const fecha = (t) => new Date(t).toLocaleString('es-ES', { day: 'numeric', month: 'short', hour: '2-digit', minute: '2-digit' });
      sh.body.append(
        h('button.btn', { onclick: () => { if (mode === 'podcast') { P = blankPod(); podAudio = null; podFoto = null; podThumb = null; store.set('podcast', P); } else { D = blank(); audio = null; thumbs.clear(); owns.clear(); store.set('video', D); } sh.close(); paint(); } }, mode === 'podcast' ? 'Podcast nuevo' : 'Videoclip nuevo'),
        h('button.btn.ghost', { onclick: () => { sh.close(); stored(); } }, 'Ver los vídeos guardados en RunPod'),
        all.length ? null : h('p.note', 'Todavía no hay proyectos en este dispositivo. Cada videoclip o podcast que empieces aparece aquí. Los que se hicieron desde otro sitio están en «Ver los vídeos guardados en RunPod».'));
      for (const p of all) {
        const d = p.data;
        const hechos = p.tipo === 'clip' ? `${(d.shots || []).filter((x) => x.state === 'done').length} de ${(d.shots || []).length} planos` : (d.final ? `${d.final.clips} tramos` : 'sin terminar');
        const actual = p.id === (p.tipo === 'clip' ? D.id : P.id);
        sh.body.append(h('div', { style: { borderTop: '1px solid var(--linea)', padding: '10px 0' } },
          h('div.row', h('span', p.nombre, h('small', `${p.tipo === 'clip' ? 'Videoclip' : 'Podcast'} · ${fecha(p.t)} · ${hechos}${d.final ? ' · montado' : ''}${d.gasto ? ' · ' + gasto(d.gasto).split(',').pop().trim() : ''}${actual ? ' · abierto ahora' : ''}`))),
          h('div', { style: { display: 'flex', gap: '8px', flexWrap: 'wrap' } },
            h('button.btn.ghost', { style: { flex: 1 }, onclick: () => {
              if (p.tipo === 'clip') { D = Object.assign(blank(), d); audio = null; thumbs.clear(); owns.clear(); store.set('video', D); mode = 'clip'; }
              else { P = Object.assign(blankPod(), d); podAudio = null; podFoto = null; podThumb = null; store.set('podcast', P); mode = 'podcast'; }
              store.set('videoMode', mode); sh.close(); show();
            } }, 'Abrir'),
            h('button.btn.ghost', { style: { flex: 1 }, onclick: async () => {
              sh.close();
              try {
                if (d.final?.id && await ctx.download(d.final.id)) return;
                busy = 'Buscando el vídeo en RunPod'; paint();
                const f = ((await runJob({ op: 'ls', pid: p.id })).files || []).find((x) => x.name === 'final.mp4');
                if (!f) { busy = ''; paint(); return toast('Este proyecto no tiene vídeo montado todavía. Ábrelo y móntalo.', 6000); }
                await fetchFinal({ name: 'final.mp4', size: f.size }, p.id, { name: p.nombre, prompt: d.idea || d.texto || p.nombre });
              } catch (e) { toast(e.message || explain(e), 7000); }
              busy = ''; paint();
            } }, 'Descargar'),
            h('button.btn.ghost', { style: { flex: 1 }, onclick: async () => {
              if (!confirm(`¿Borrar el proyecto «${p.nombre}»? Se borran el guion y sus archivos de RunPod. El vídeo que ya esté en la galería se queda.`)) return;
              sh.close();
              const all2 = projs(); delete all2[p.id]; store.set('proyectos', all2);
              if (p.tipo === 'clip' && D.id === p.id) { D = blank(); audio = null; thumbs.clear(); owns.clear(); store.set('video', D); }
              if (p.tipo === 'podcast' && P.id === p.id) { P = blankPod(); podAudio = null; podFoto = null; podThumb = null; store.set('podcast', P); }
              paint();
              try { await runJob({ op: 'rm', pid: p.id }); toast('Proyecto borrado.'); } catch (e) { toast('Borrado aquí. En RunPod no pude: ' + (e.message || explain(e)), 7000); }
            } }, 'Borrar'))));
      }
    });
  }

  /** Antes de empezar, el director pregunta lo que no puede adivinar: si alguien canta a cámara y si hay baile. */
  function preguntas(go) {
    ctx.sheet('Antes de rodar', (sh) => {
      const tri = (key) => h('div.seg', Object.keys(TRI).map((v) => h('button', { class: D[key] === v ? 'on' : '', onclick: (e) => { D[key] = v; save(); [...e.target.parentNode.children].forEach((b) => b.classList.toggle('on', b === e.target)); } }, TRI[v])));
      sh.body.append(
        h('h3', '¿Alguien canta a cámara moviendo los labios?'), tri('lips'),
        h('p.note', s2vFiles() ? 'Los planos que canten se sincronizan con la voz de ese trozo de la canción. Solo se usan donde la letra tiene voz.' : 'Falta el modelo de labios en el volumen: de momento saldría sin cantar.'),
        h('h3', '¿Hay baile?'), tri('dance'),
        h('p.note', 'Si eliges «Que decida la IA», lo resuelve según la canción y el tipo de videoclip. El primer protagonista de la lista es quien canta.'),
        h('button.btn', { style: { background: 'var(--calima)' }, onclick: () => { D.asked = true; save(); sh.close(); go(); } }, 'Rodar'));
    });
  }

  /** Videoclips montados que siguen en el volumen: se pueden traer a este dispositivo o borrar. */
  async function stored() {
    busy = 'Mirando qué hay en RunPod'; paint();
    if (ctx.view() !== 'video') toast('Mirando qué hay en RunPod. Si la gráfica está parada tarda un par de minutos.', 6000);
    let list = [];
    try { list = (await runJob({ op: 'proyectos' })).proyectos || []; } catch (e) { toast(e.message || explain(e), 6000); }
    busy = ''; paint();
    ctx.sheet('Videoclips en RunPod', (sh) => {
      if (!list.length) sh.body.append(h('p.note', 'No hay ningún videoclip montado en el volumen.'));
      for (const p of list) {
        sh.body.append(h('div', null,
          h('div.row', h('span', new Date(p.t * 1000).toLocaleString('es-ES', { day: 'numeric', month: 'short', hour: '2-digit', minute: '2-digit' }), h('small', `${p.tipo === 'podcast' ? 'Podcast · ' : ''}${(p.size / 1e6).toFixed(1)} MB${p.clips ? ` · ${p.clips} planos` : ''}${p.idea ? '. ' + p.idea : ''}`))),
          h('button.btn', { onclick: async () => { sh.close(); try { busy = 'Trayendo el vídeo'; paint(); await fetchFinal({ name: 'final.mp4', size: p.size, clips: p.clips }, p.pid, p.tipo === 'podcast' ? { name: 'podcast', prompt: p.idea || 'Podcast' } : null); } catch (e) { toast(e.message || explain(e), 7000); } busy = ''; paint(); } }, 'Traer a la galería'),
          h('button.btn.ghost', { onclick: async () => { if (!confirm('¿Borrar este videoclip y sus planos de RunPod?')) return; sh.close(); try { await runJob({ op: 'rm', pid: p.pid }); toast('Borrado de RunPod.'); } catch (e) { toast(e.message || explain(e), 6000); } } }, 'Borrar de RunPod')));
      }
    });
  }

  async function cancel() {
    if (!D.job) return;
    for (const a of D.apoyo || []) rp('/cancel/' + (typeof a === 'string' ? a : a.id), {}, 15000).catch(() => {});      // y las gráficas de apoyo
    try { await rp('/cancel/' + D.job, {}, 20000); toast('Parando. Lo hecho se queda guardado.'); } catch (e) { toast(e.message || explain(e), 6000); }
  }
  /** ×2 o ×3: cuando el guion ya está, otras gráficas cogen planos pendientes a la vez que la principal (cada una el que esté libre). */
  async function lanzaApoyo(aMano) {
    const n = Math.min(3, D.graficas || 1);
    if (n < 2 || !D.job || (!aMano && D.apoyoDe === D.job) || apoyando) return;
    const quedan = (prog?.total || 0) - (prog?.hechos || 0);
    if (quedan < 2) { if (aMano) toast('Quedan muy pocos planos: con una gráfica acaba igual de rápido.', 5000); return; }
    apoyando = true; D.apoyoDe = D.job;
    try {
      const vivas = [];
      for (const a of D.apoyo || []) {      // las que siguen trabajando se quedan; solo se lanzan las que falten
        const id = typeof a === 'string' ? a : a.id; const k = typeof a === 'string' ? 0 : a.k;
        const st = await rp('/status/' + id, undefined, 15000).catch(() => null);
        if (st) apuntaGasto(st);
        if (st && ['IN_QUEUE', 'IN_PROGRESS'].includes(st.status) && k) vivas.push({ id, k });
      }
      const usadas = new Set(vivas.map((a) => a.k)); const nuevas = [];
      for (let k = 1; k < n && vivas.length + nuevas.length < Math.min(n - 1, quedan - 1); k++) {
        if (usadas.has(k)) continue;
        try { nuevas.push({ id: (await rp('/run', { input: { ...lastInput(), parte: [k, n] } }, 60000)).id, k }); } catch { /* la principal sigue sola */ }
      }
      D.apoyo = [...vivas, ...nuevas]; save();
      if (nuevas.length) toast(`Aplico ×${vivas.length + nuevas.length + 1}: arranco ${nuevas.length} gráfica${nuevas.length > 1 ? 's' : ''} más para rodar ${nuevas.length > 1 ? 'varios planos' : 'dos planos'} a la vez. Tarda${nuevas.length > 1 ? 'n' : ''} 1 o 2 minutos en ponerse.`, 7000);
    } finally { apoyando = false; paint(); }
  }

  async function plan() {
    if (!D.idea.trim() && !D.lyrics.trim()) { toast('Cuenta de qué va la canción o pega la letra.'); return false; }
    const total = shotCount();
    const lines = D.lyrics.split('\n').map((l) => l.trim()).filter(Boolean);
    const groups = [];
    for (let from = 0; from < total; from += 6) groups.push({ from, count: Math.min(6, total - from) });
    busy = `Escribiendo el guion: 0 de ${total} planos`; paint();
    try {
      const shots = new Array(total).fill(null);
      let made = 0;
      for (const g of groups) {   // de uno en uno: el modelo de texto vive en una sola gráfica
        const a = Math.floor((g.from / total) * lines.length); const b = Math.ceil(((g.from + g.count) / total) * lines.length);
        const t1 = D.start + g.from * SHOT; const t2 = t1 + g.count * SHOT;
        const sung = D.segs?.length ? D.segs.filter((x) => x.b > t1 && x.a < t2).map((x) => x.t).join('\n') : lines.slice(a, b).join('\n');
        const prompt = directorPrompt({ D, from: g.from, count: g.count, total, lyrics: sung });
        let res;
        try { res = parseJson(await ask(prompt, 1500)); } catch { res = parseJson(await ask(prompt, 1500)); }
        (res.shots || []).slice(0, g.count).forEach((s, k) => {
          shots[g.from + k] = { image: String(s.image || ''), motion: String(s.motion || ''), state: 'new', seed: Math.floor(Math.random() * 2 ** 40) };
        });
        made += g.count;
        busy = `Escribiendo el guion: ${Math.min(made, total)} de ${total} planos`; paint();
      }
      for (let i = 0; i < total; i++) if (!shots[i]?.image) shots[i] = { ...(shots[i - 1] || shots.find(Boolean) || { image: D.idea, motion: 'slow push in' }), state: 'new', seed: Math.floor(Math.random() * 2 ** 40) };
      D.shots = shots; D.final = null; D.ver = (D.ver || 0) + 1; thumbs.clear(); owns.clear(); save();
      busy = ''; paint();
      return true;
    } catch (e) { toast(e instanceof SyntaxError || /JSON/.test(e.message || '') ? 'El modelo de texto se lio con el guion. Dale otra vez.' : (e.message || explain(e)), 6000); }
    busy = ''; paint();
    return false;
  }

  /** Grafo completo de un plano: imagen fija (o la que subió el usuario) y su animación. */
  /** Un plano suelto (paso a paso) también se rueda con LTX si es el motor elegido: antes iba siempre por Wan. */
  /** LoRA de control de cámara de Lightricks para los planos sueltos de LTX: la cámara hace el movimiento elegido y no otro. */
  const LORA_CAM = { acercar: /camera-control-dolly-in/i, alejar: /camera-control-dolly-out/i, truck_izq: /camera-control-dolly-left/i, truck_der: /camera-control-dolly-right/i, grua: /camera-control-jib-up/i, grua_baja: /camera-control-jib-down/i, fija: /camera-control-static/i };
  function camLora(g, cam) {
    const rx = LORA_CAM[cam || '']; const file = rx && lora(rx);
    if (!file || !Object.values(g).some((n) => String(n.class_type).startsWith('LTXV'))) return g;
    const esGuia = (n) => ['LTXVDualCFGGuider', 'CFGGuider'].includes(n.class_type) && Array.isArray(n.inputs?.model);
    const guia = Object.values(g).find(esGuia); if (!guia) return g;
    const base = JSON.stringify(guia.inputs.model);
    g.cam_lora = { class_type: 'LoraLoaderModelOnly', inputs: { model: guia.inputs.model, lora_name: file, strength_model: 0.9 } };
    for (const n of Object.values(g)) if (esGuia(n) && JSON.stringify(n.inputs.model) === base) n.inputs.model = ['cam_lora', 0];
    return g;
  }
  function ltxManual(g, positive, seed, prefix) {
    if (!conLtx()) return g;
    aLtx(g);
    for (const n of Object.values(g)) for (const [k, v] of Object.entries(n.inputs || {})) {
      if (typeof v === 'string') n.inputs[k] = v.replace('CALIMA_IMG. CALIMA_MOV', positive).replace('calima/CALIMA_TAG', prefix);
      if (k === 'noise_seed') n.inputs[k] = seed;
    }
    return g;
  }
  function shotJob(i) {
    const s = D.shots[i];
    const files = wanFiles();
    if (!files) return { stop: 'Faltan los modelos de vídeo (Wan 2.2) en el volumen.' };
    const [w, hh] = SIZES[D.ratio] || SIZES['16:9'];
    const look = looksFijos()[D.look] || '';
    const prefix = `calima/${D.id}-${pad(i + 1)}-${Date.now().toString(36)}`;
    const motion = [s.motion, vocab(CAMARAS)[s.cam] || '', s.cam2 && vocab(CAMARAS)[s.cam2] ? 'then ' + vocab(CAMARAS)[s.cam2] : '', look].filter(Boolean).join('. ');
    const encuadre = (s.luz ? fotoDe(LUCES, s.luz).replace(/ in every shot$/, '') + '. ' : '') + (vocab(PLANOS)[s.plano] ? vocab(PLANOS)[s.plano] + '. ' : '');
    const sitio = (D.places || []).find((x) => x.id && x.id === s.place)?.look;
    const cola = [sitio ? 'Setting: ' + sitio : '', s.luz ? '' : (D.palette || '')].filter(Boolean).join('. ');
    const input = { op: 'prompt', timeout: 1500, save: { pid: D.id, name: clipName(i, D.ver) } };
    if (s.own && owns.has(i)) {
      const stop = ctx.limits(motion, true);
      if (stop) return { stop };
      input.workflow = camLora(ltxManual(addWan({ w_in: { class_type: 'LoadImage', inputs: { image: '' } } }, ['w_in', 0], { files, positive: motion, w, hh, seed: s.seed, prefix }), motion, s.seed, prefix), s.cam);
      input.workflow.w_in.inputs.image = owns.get(i).image;
      input.images = [owns.get(i).file];
      return { input };
    }
    const m = imgModel();
    if (!m) return { stop: 'Elige un modelo de imagen en la pantalla de crear.' };
    const st = { id: 'video', name: D.look, kind: 'art', tags: `{prompt}, ${look}`, nl: `{prompt}. ${look}.`, neg: 'text, watermark, logo, split screen, collage' };
    const [iw, ih] = sizeFor(D.ratio, m.family);
    const made = ctx.prepare(encuadre + s.image + (cola ? '. ' + cola : ''), st, m, { w: iw, h: ih, seed: s.seed, hasRef: D.chars.some((c) => c.upload), prefix: prefix + '-img' });
    if (made.stop) return { stop: made.stop };
    relampago(made.graph, m);
    const stop = ctx.limits(motion, D.chars.some((c) => c.upload));
    if (stop) return { stop };
    const g = made.graph;
    const saveImg = Object.values(g).find((n) => n.class_type === 'SaveImage');
    if (!saveImg) return { stop: 'Ese modelo de imagen no sirve para el vídeo. Elige otro.' };
    input.workflow = camLora(ltxManual(addWan(g, saveImg.inputs.images, { files, positive: `${s.image}. ${motion}`, w, hh, seed: s.seed, prefix }), `${s.image}. ${motion}`, s.seed, prefix), s.cam);
    return { input };
  }

  async function runShot(i) {
    const s = D.shots[i];
    const job = shotJob(i);
    if (job.stop) { s.state = 'blocked'; s.note = job.stop; save(); paint(); return; }
    s.state = 'running'; s.note = ''; save(); paint();
    try {
      const out = await runJob(job.input, 40 * 60000);
      const img = (out.images || []).find((x) => /^image\//.test(x.mime));
      if (img) {
        const t = await makeThumb(b64Blob(img.data, img.mime), 320);
        if (t.thumb) thumbs.set(i, URL.createObjectURL(t.thumb));
      }
      if (!out.saved) throw new Error('La gráfica no devolvió el clip.');
      s.state = 'done'; s.secs = out.seconds;
    } catch (e) { s.state = 'error'; s.note = e.message || explain(e); }
    D.final = null; save(); paint();
  }

  /** Lanza los planos que falten, de dos en dos (lo que da el endpoint). */
  async function generate(only, keepStop) {
    const todo = (only != null ? [only] : D.shots.map((_, i) => i)).filter((i) => only != null || !['done', 'running'].includes(D.shots[i].state));
    if (!todo.length) return toast('Todos los planos están hechos.');
    if (!keepStop) stopAll = false;
    const next = async () => {
      while (todo.length && !stopAll) await runShot(todo.shift());
    };
    running++; paint();
    await Promise.all([next(), next()]);
    running--; paint();
    if (only == null && !stopAll) toast(`Planos listos: ${doneCount()} de ${D.shots.length}.`, 5000);
  }

  /** Mira qué clips hay ya en el volumen (por si se cerró la app a medias). */
  async function sync() {
    busy = 'Mirando qué planos hay ya hechos…'; paint();
    try {
      const have = new Set(((await runJob({ op: 'ls', pid: D.id })).files || []).map((f) => f.name));
      D.shots.forEach((s, i) => { if (have.has(clipName(i, D.ver)) && s.state !== 'running') s.state = 'done'; });
      save();
    } catch (e) { toast(e.message || explain(e), 6000); }
    busy = ''; paint();
  }

  async function putFile(file, name, pid, what = 'la canción') {
    for (let off = 0; off < file.size; off += CHUNK) {
      busy = `Subiendo ${what}: ${Math.round((off / file.size) * 100)} %`; paint();
      const up = await uploadRef(file.slice(off, off + CHUNK), name);
      await runJob({ op: 'put', pid: pid || D.id, name, offset: off, data: up.file.data });
    }
  }

  // Descargas: cada trozo que llega se guarda en el dispositivo, así un vídeo largo no se pierde si se corta la conexión, se cierra la app o se bloquea el móvil: sigue por donde iba.
  const barra = h('div.descarga', { hidden: true }, h('span'), h('progress', { max: 100, value: 0 }), h('button', { type: 'button', hidden: true }));
  document.body.append(barra);
  const pintaBarra = (texto, pct, boton, accion) => { barra.hidden = !texto; barra.children[0].textContent = texto || ''; barra.children[1].value = pct || 0; const b = barra.children[2]; b.hidden = !boton; b.textContent = boton || ''; b.onclick = accion || null; };
  const mb = (n) => (n / 1048576).toFixed(n > 104857600 ? 0 : 1);
  let bajando = false; let candado = null; let pausar = false;
  // con la descarga en marcha la pantalla no se apaga sola (si el sistema lo permite)
  const despierta = async () => { try { if (bajando && !candado && navigator.wakeLock && !document.hidden) { candado = await navigator.wakeLock.request('screen'); candado.addEventListener('release', () => { candado = null; }); } } catch { /* el sistema no deja: se sigue igual */ } };
  document.addEventListener('visibilitychange', () => { if (!document.hidden) despierta(); });
  const visible = () => new Promise((ok) => { if (!document.hidden) { ok(); return; } const f = () => { if (!document.hidden) { document.removeEventListener('visibilitychange', f); ok(); } }; document.addEventListener('visibilitychange', f); });
  const colaDesc = () => store.get('descargas', []);
  const apunta = (d) => store.set('descargas', [...colaDesc().filter((x) => x.clave !== d.clave), d]);
  const tacha = (clave) => store.set('descargas', colaDesc().filter((x) => x.clave !== clave));
  async function borraTrozos(clave) {
    const ks = [];
    for (let n = 0; n < 5000; n += 1) { const b = await trozos.get(`${clave}|${n}`).catch(() => null); if (!b) break; ks.push(`${clave}|${n}`); }
    if (ks.length) await trozos.del(ks).catch(() => {});
  }
  async function getFile(name, size, pid, reanuda) {
    const proyecto = pid || D.id;
    let clave = `dl|${proyecto}|${name}|${size}`;
    const k = (n) => `${clave}|${n}`;
    let parts = []; let off = 0;
    for (let n = 0; off < size; n += 1) { const b = await trozos.get(k(n)).catch(() => null); if (!b || !b.size) break; parts.push(b); off += b.size; }      // lo que ya estaba bajado de antes
    const anota = () => { if (reanuda) apunta({ clave, ...reanuda, fin: { ...(reanuda.fin || {}), size }, pid: proyecto, name, size, at: Date.now() }); };
    anota();
    bajando = true; pausar = false; despierta();
    const pctDe = () => Math.floor((off / size) * 100);
    try {
      let fallos = 0;
      while (off < size) {
        if (pausar) { const err = new Error('Descarga en pausa. Toca «Seguir» cuando quieras y continúa por donde iba.'); err.pausa = true; throw err; }
        const pct = pctDe();
        busy = `Bajando el vídeo: ${pct} % (${mb(off)} de ${mb(size)} MB)`; paint();
        pintaBarra(`Bajando el vídeo · ${pct} % · ${mb(off)} de ${mb(size)} MB`, pct, reanuda ? 'Pausar' : '', () => { pausar = true; pintaBarra(`Pausando al acabar este trozo · ${pct} %`, pct); });
        let out;
        try { out = await runJobRapido({ op: 'get', pid: proyecto, name, offset: off, length: BAJADA }); fallos = 0; } catch (e) {
          if (/ya no está en el proyecto/.test(e.message || '')) { tacha(clave); await borraTrozos(clave); throw e; }
          if (e && e.message === 'auth') throw e;
          if (document.hidden) {      // pantalla bloqueada o app de fondo: el sistema la ha parado; no cuenta como fallo y sigue sola al volver
            pintaBarra(`En pausa con la pantalla bloqueada · ${pct} %`, pct);
            await visible(); despierta(); continue;
          }
          fallos += 1;
          if (fallos >= 8) { const err = new Error(`La descarga se ha quedado en pausa al ${pct} % por la conexión. No se pierde nada: toca «Seguir» y continúa por donde iba.`); err.pausa = true; throw err; }
          pintaBarra(`Sin conexión · reintento ${fallos} de 8 · ${pct} %`, pct);
          await new Promise((r) => setTimeout(r, Math.min(20000, 2000 * fallos)));
          continue;
        }
        if (out.size && out.size !== size) {      // el vídeo del servidor no es el que se empezó a bajar (se volvió a montar, o no se sabía su tamaño)
          if (off > 0) { await borraTrozos(clave); tacha(clave); parts = []; off = 0; size = out.size; clave = `dl|${proyecto}|${name}|${size}`; anota(); continue; }
          tacha(clave); size = out.size; clave = `dl|${proyecto}|${name}|${size}`; anota();
        }
        const part = b64Blob(out.data, 'video/mp4');
        if (!part.size) break;
        await trozos.put(k(parts.length), part).catch(() => {});
        parts.push(part); off += part.size;
        if (out.eof) break;
      }
      const blob = new Blob(parts, { type: 'video/mp4' });
      trozos.del(parts.map((_, n) => k(n))).catch(() => {});
      tacha(clave); pintaBarra('');
      return blob;
    } catch (e) {
      if (e.pausa && reanuda) pintaBarra(`Descarga en pausa · ${pctDe()} % · ${mb(off)} de ${mb(size)} MB`, pctDe(), 'Seguir', () => seguirDescargas());
      else pintaBarra('');
      throw e;
    } finally { bajando = false; try { candado?.release(); } catch { /* ya suelto */ } candado = null; }
  }
  /** Retoma las descargas que quedaron a medias (al tocar «Seguir» o al volver a abrir la app). */
  async function seguirDescargas() {
    if (bajando) return;
    for (const d of colaDesc()) {
      if (Date.now() - (d.at || 0) > 14 * 86400e3) { tacha(d.clave); borraTrozos(d.clave); continue; }      // muy viejas: el vídeo sigue en el servidor, se trae desde Mis proyectos
      const mio = d.propio && d.pid === D.id;
      try { await fetchFinal(d.fin, mio ? undefined : d.pid, mio ? undefined : (d.meta || { name: d.pid, prompt: 'Videoclip' })); } catch (e) { busy = ''; paint(); toast(e.message || explain(e), 8000); return; }
    }
    busy = ''; paint();
  }
  function avisaDescargas() { const d = colaDesc()[0]; if (d && !bajando) pintaBarra(`Descarga a medias: ${String(d.meta?.name || d.pid || 'vídeo').slice(0, 40)}${d.size ? ` · ${mb(d.size)} MB` : ''}`, 0, 'Seguir', () => seguirDescargas()); }

  // ------------------------------------------------------------------ editor: línea de tiempo con los planos ya hechos
  /** Reordenar, recortar, repetir o quitar planos y poner rótulos. No se genera nada: solo se vuelve a montar. */
  // ---- Montaje: utilidades que comparten el editor, el ojo de montador y el asistente
  const baseEdit = () => D.shots.map((x, i) => (x.state === 'done' ? { i, ini: 0, dur: 0, on: true } : null)).filter(Boolean);
  const aseguraEdit = () => { if (!D.edit?.items?.length || D.edit.ver !== D.ver) D.edit = { ver: D.ver, items: baseEdit(), titulos: [] }; return D.edit; };
  const largoIt = (it) => { const disp = (tramo() - it.ini) / (it.vel || 1); return Math.max(0.4, Math.min(disp, it.dur || disp)); };      // con su velocidad: lento dura más, rápido menos
  const numeros = (v) => (Array.isArray(v) ? v : typeof v === 'string' ? (v.match(/\d+/g) || []) : []).map(Number).filter((n) => n >= 1);
  // deshacer y rehacer: vale para lo que toques tú y para lo que cambie la IA
  const histo = { id: '', pasado: [], futuro: [], ultimo: '' };
  const fotoEdit = () => JSON.stringify({ items: D.edit.items, titulos: D.edit.titulos || [] });
  function anotaEdit() {
    if (!D.edit) return;
    const id = D.id + '|' + D.ver;
    if (histo.id !== id) { histo.id = id; histo.pasado = []; histo.futuro = []; histo.ultimo = fotoEdit(); return; }
    const f = fotoEdit(); if (f === histo.ultimo) return;
    histo.pasado.push(histo.ultimo); if (histo.pasado.length > 60) histo.pasado.shift();
    histo.futuro = []; histo.ultimo = f;
  }
  function deshaceEdit(atras) {
    const de = atras ? histo.pasado : histo.futuro; const a = atras ? histo.futuro : histo.pasado;
    if (!de.length || histo.id !== D.id + '|' + D.ver) return false;
    a.push(histo.ultimo); histo.ultimo = de.pop(); Object.assign(D.edit, JSON.parse(histo.ultimo)); save(); return true;
  }
  /** Pone un orden nuevo (números de plano, empezando en 1) y recortes; los planos que no salen quedan fuera, no se borran. */
  function aplicaCorte(E, orden, recortes) {
    const hechos = new Set(D.shots.map((x, i) => (x.state === 'done' ? i : -1)).filter((i) => i >= 0));
    const usados = new Set(); const nuevos = [];
    for (const n of numeros(orden).slice(0, 80)) {
      const i = Math.round(n) - 1; if (!hechos.has(i)) continue;
      const prev = E.items.find((x) => x.i === i && !usados.has(x));
      if (prev) usados.add(prev);
      nuevos.push(prev ? { ...prev, on: true } : { i, ini: 0, dur: 0, on: true });
    }
    if (!nuevos.length) return false;
    for (const x of E.items) if (!usados.has(x) && !nuevos.some((y) => y.i === x.i)) nuevos.push({ ...x, on: false });
    for (const [n, r] of Object.entries(recortes && typeof recortes === 'object' ? recortes : {})) {
      const it = nuevos.find((x) => x.i === Math.round(Number(n)) - 1 && x.on); if (!it || !r || typeof r !== 'object') continue;
      const a = Number(r.desde); const d = Number(r.dura);
      if (a >= 0 && a <= 3) it.ini = Math.round(a * 2) / 2;
      if (d === 0 || (d >= 0.5 && d <= 5)) it.dur = Math.round(d * 2) / 2;
    }
    E.items = nuevos; return true;
  }
  /** Hoja con un fotograma de cada plano y su número encima: así la IA, que también ve, juzga el montaje. */
  async function hojaPlanos(items) {
    const lista = items.filter((it) => thumbs.get(it.i)).slice(0, 16);
    if (!lista.length) return null;
    const cols = 4; const w = 224; const hh = D.ratio === '9:16' ? 398 : D.ratio === '1:1' ? 224 : 126;
    const c = document.createElement('canvas'); c.width = cols * w; c.height = Math.ceil(lista.length / cols) * hh;
    const g = c.getContext('2d'); g.fillStyle = '#000'; g.fillRect(0, 0, c.width, c.height);
    for (let k = 0; k < lista.length; k += 1) {
      try {
        const im = await new Promise((ok, ko) => { const x = new Image(); x.onload = () => ok(x); x.onerror = ko; x.src = thumbs.get(lista[k].i); });
        const e = Math.max(w / im.width, hh / im.height); const dw = im.width * e; const dh = im.height * e; const x0 = (k % cols) * w; const y0 = Math.floor(k / cols) * hh;
        g.save(); g.beginPath(); g.rect(x0, y0, w, hh); g.clip(); g.drawImage(im, x0 + (w - dw) / 2, y0 + (hh - dh) / 2, dw, dh); g.restore();
        g.fillStyle = 'rgba(0,0,0,.75)'; g.fillRect(x0 + 4, y0 + 4, 34, 26); g.fillStyle = '#fff'; g.font = 'bold 20px sans-serif'; g.fillText(String(lista[k].i + 1), x0 + 9, y0 + 24);
      } catch { /* plano sin imagen */ }
    }
    return new Promise((ok) => c.toBlob(ok, 'image/jpeg', 0.85));
  }
  /** Ojo de montador: la IA mira el montaje entero y propone orden, cortes y recortes. Se aplica con un toque y se puede deshacer. */
  function ojoMontador(repinta) {
    if (!llmName()) return toast('Falta el modelo de texto en el volumen.');
    const E = aseguraEdit(); const on = E.items.filter((x) => x.on);
    if (on.length < 2) return toast('Hacen falta al menos dos planos.');
    ctx.sheet('Ojo de montador', async (sh) => {
      const estado = h('p.note', 'Mirando el montaje… (medio minuto; más si la gráfica arranca en frío)');
      sh.body.append(estado);
      try {
        const total = on.reduce((a, x) => a + largoIt(x), 0);
        const hoja = await hojaPlanos(on);
        const up = hoja ? await uploadRef(hoja, `montaje-${Date.now().toString(36)}.jpg`) : null;
        const tipo = (KINDS.find((k) => k.id === D.kind) || {}).name || D.kind;
        const res = parseJson(await ask(`You are a senior film editor cutting a ${tipo} in ${D.look} style.${up ? ' The picture shows one frame of each shot with its number in the corner.' : ''} Current cut, in order:\n${on.map((x) => `${x.i + 1}: ${largoIt(x).toFixed(1)} s, ${String(D.shots[x.i]?.image || '').slice(0, 110)}`).join('\n')}\n${D.song ? `It is cut to a song: keep the total close to ${Math.round(total)} s.` : `Total now ${Math.round(total)} s.`}\nImprove it like a professional: open with the strongest image, keep the story or the energy clear, drop weak, repeated or broken shots, vary shot sizes, end on a strong image. Only use these shot numbers.\nAnswer with JSON only: {"orden":[shot numbers in the new order],"recortes":{"shot number":{"desde":0-3,"dura":0 for the whole shot or 1-5}},"por_que":"two or three sentences in Spanish explaining the changes"}`, 700, up));
        const prueba = { items: E.items.map((x) => ({ ...x })), titulos: E.titulos };
        if (!aplicaCorte(prueba, res.orden, res.recortes)) throw new Error('La IA no propuso un orden válido. Dale otra vez.');
        const nuevoOn = prueba.items.filter((x) => x.on);
        const fuera = E.items.filter((x) => x.on && !nuevoOn.some((y) => y.i === x.i)).map((x) => x.i + 1);
        sh.body.replaceChildren(
          h('p', { style: { lineHeight: 1.5, margin: '6px 0 10px' } }, String(res.por_que || 'Propuesta de montaje.')),
          h('div.cinta', nuevoOn.map((it) => h('div', { style: { flex: `${largoIt(it)} 1 0`, backgroundImage: thumbs.get(it.i) ? `url(${thumbs.get(it.i)})` : '' } }, h('b', String(it.i + 1))))),
          h('p.note', `Nuevo orden: ${nuevoOn.map((x) => x.i + 1).join(' · ')} (${fmtTime(nuevoOn.reduce((a, x) => a + largoIt(x), 0))}).${fuera.length ? ` Fuera: ${fuera.join(', ')}.` : ''} Se puede deshacer.`),
          h('button.btn', { style: { background: 'var(--calima)' }, onclick: () => { anotaEdit(); aplicaCorte(E, res.orden, res.recortes); anotaEdit(); save(); sh.close(); repinta?.(); toast('Montaje aplicado. «Deshacer» lo devuelve como estaba.', 5000); } }, 'Aplicar'),
          h('button.btn.ghost', { onclick: () => sh.close() }, 'Dejarlo como estaba'));
      } catch (e) { estado.textContent = e.message || explain(e); }
    });
  }

  // ---- editor profesional: línea de tiempo con los planos a escala, inspector del plano elegido y vista previa rápida
  const trozoDe = (x) => ({ name: clipName(x.i, D.ver), ...(x.ini ? { ini: x.ini } : {}), ...(x.dur ? { dur: x.dur } : {}), ...(x.vel && x.vel !== 1 ? { vel: x.vel } : {}),
    ...(x.rev ? { rev: true } : {}), ...(x.zoom ? { zoom: x.zoom } : {}), ...(x.tr ? { tr: x.tr } : {}) });
  let busyPrev = '';
  /** Vista previa en baja calidad del montaje tal cual está en el editor: segundos de gráfica, sin pasadas de IA. */
  async function vistaPrevia(video, repinta) {
    const its = (D.edit?.items || []).filter((x) => x.on && D.shots[x.i]?.state === 'done');
    if (!its.length) return toast('No hay planos en la línea de tiempo.');
    busyPrev = 'Montando la vista previa…'; repinta();
    try {
      if (D.song) await ensureSong();
      const out = await runJob({ op: 'montar', pid: D.id, shots: its.map(trozoDe), audio: D.song ? audioName() : null, start: D.beat?.start ?? D.start, duration: its.reduce((a, x) => a + largoIt(x), 0),
        fade: D.fade ? 0.6 : 0, out: 'vista-previa.mp4', ...montaje(), ia: null, fluido: false, calidad: 0, proxy: true, letra: D.segs || [], titulos: (D.edit.titulos || []).filter((x) => (x.t || '').trim()) }, 10 * 60000);
      busyPrev = 'Bajando la vista previa…'; repinta();
      const blob = await getFile(out.name, out.size);
      if (video.src) URL.revokeObjectURL(video.src);
      video.src = URL.createObjectURL(blob); video.style.display = 'block'; video.play().catch(() => {});
    } catch (e) { toast(e.message || explain(e), 7000); }
    busyPrev = ''; repinta();
  }
  function editor() {
    const base = baseEdit;
    aseguraEdit();
    const E = D.edit;
    const largo = largoIt;
    anotaEdit();
    let sel = 0;
    const TR_CORTE = TRANS.filter(([v]) => v && v !== 'estilo');
    ctx.sheet('Editor', (sh) => {
      const video = h('video', { controls: true, playsinline: true, style: { width: '100%', maxHeight: '42vh', borderRadius: '10px', background: '#000', display: 'none', margin: '6px 0' } });
      const pinta = () => {
        save(); anotaEdit();
        if (sel >= E.items.length) sel = Math.max(0, E.items.length - 1);
        const vivos = E.items.filter((x) => x.on);
        const total = vivos.reduce((a, x) => a + largo(x), 0);
        const it = E.items[sel];
        const sx = it ? D.shots[it.i] || {} : {};
        const inicio = (k) => E.items.slice(0, k).filter((x) => x.on).reduce((a, x) => a + largo(x), 0);
        const mueve = (k, d) => { const j = k + d; if (j < 0 || j >= E.items.length) return; [E.items[k], E.items[j]] = [E.items[j], E.items[k]]; sel = j; pinta(); };
        const partir = (k) => {      // corta el plano en dos trozos que se pueden mover por separado
          const x = E.items[k]; const L = largo(x);
          if (L < 1) { toast('Es demasiado corto para partirlo.'); return; }
          const a = Math.round((L / 2) * 10) / 10;
          E.items.splice(k + 1, 0, { ...x, ini: Math.round(((x.ini || 0) + a * (x.vel || 1)) * 10) / 10, dur: Math.round((L - a) * 10) / 10 });
          x.dur = a; sel = k + 1; pinta();
        };
        const chips = (opts, val, fn) => h('div.chips', { style: { margin: '2px 0 8px', padding: 0, flexWrap: 'wrap', overflow: 'visible' } },
          opts.map(([v, n]) => h('button', { class: v === val ? 'chip on' : 'chip', onclick: () => { fn(v); pinta(); } }, n)));
        const maxDur = it ? (tramo() - (it.ini || 0)) / (it.vel || 1) : 5;
        const beat = D.beat?.bpm ? 60 / D.beat.bpm : 0;
        const alRitmo = (n) => { E.items.forEach((x) => { const disp = (tramo() - (x.ini || 0)) / (x.vel || 1); x.dur = Math.round(Math.max(0.4, Math.min(disp, Math.max(1, Math.floor(disp / (n * beat))) * n * beat)) * 100) / 100; }); pinta(); };
        sh.body.replaceChildren(
          h('div', { style: { display: 'flex', gap: '6px', flexWrap: 'wrap' } },
            h('button.btn.ghost', { style: { flex: 1, margin: 0 }, disabled: !histo.pasado.length, 'aria-label': 'Deshacer', onclick: () => { if (deshaceEdit(true)) pinta(); } }, '↶'),
            h('button.btn.ghost', { style: { flex: 1, margin: 0 }, disabled: !histo.futuro.length, 'aria-label': 'Rehacer', onclick: () => { if (deshaceEdit(false)) pinta(); } }, '↷'),
            h('button.btn', { style: { flex: 4, margin: 0 }, disabled: !!busyPrev, onclick: () => vistaPrevia(video, pinta) }, busyPrev || '▶ Vista previa rápida'),
            h('button.btn', { style: { flex: '1 1 100%', margin: 0, background: 'var(--calima)' }, onclick: () => ojoMontador(pinta) }, '✦ Que la IA revise el montaje')),
          video,
          h('div', { style: { display: 'flex', gap: '3px', overflowX: 'auto', padding: '8px 0 4px' } }, E.items.map((x, k) => h('button', {
            'aria-label': `Plano ${x.i + 1}`, onclick: () => { sel = k; pinta(); },
            style: { flex: 'none', width: `${Math.max(46, Math.round(largo(x) * 34))}px`, height: '60px', padding: 0, borderRadius: '8px', position: 'relative', overflow: 'hidden', opacity: x.on ? 1 : 0.35,
              border: k === sel ? '2px solid var(--calima)' : '1px solid var(--linea)', background: thumbs.get(x.i) ? `center / cover no-repeat url(${thumbs.get(x.i)})` : 'var(--picon)' } },
            h('b', { style: { position: 'absolute', left: '4px', top: '3px', fontSize: '11px', background: 'rgba(0,0,0,.65)', color: '#fff', borderRadius: '6px', padding: '0 5px' } }, String(x.i + 1)),
            h('small', { style: { position: 'absolute', left: '4px', bottom: '3px', fontSize: '10px', background: 'rgba(0,0,0,.65)', color: '#fff', borderRadius: '6px', padding: '0 4px', whiteSpace: 'nowrap' } },
              [largo(x).toFixed(1) + 's', x.vel && x.vel !== 1 ? '×' + x.vel : '', x.rev ? '⏪' : '', x.zoom ? '🔍' : '', x.tr ? '◆' : ''].filter(Boolean).join(' '))))),
          h('p.note', `${fmtTime(total)} con ${vivos.length} planos${beat ? ` · ${D.beat.bpm} BPM` : ''}. Toca un plano para editarlo. Aquí no se genera nada: solo se vuelve a montar.`),
          it ? h('div', { style: { border: '1px solid var(--linea)', borderRadius: '12px', padding: '10px 12px', margin: '4px 0 10px' } },
            h('div.row', h('span', `Plano ${it.i + 1}${sx.act === 'sing' ? ' · canta' : sx.act === 'dance' ? ' · baila' : ''}`, h('small', it.on ? `entra en ${fmtTime(inicio(sel))} · dura ${largo(it).toFixed(1)} s` : 'fuera del montaje')),
              h('div', { style: { display: 'flex', gap: '4px' } }, h('button.chip', { 'aria-label': 'Mover a la izquierda', onclick: () => mueve(sel, -1) }, '◀'), h('button.chip', { 'aria-label': 'Mover a la derecha', onclick: () => mueve(sel, 1) }, '▶'))),
            sx.image ? h('p.note', { style: { margin: '0 0 6px' } }, String(sx.image).slice(0, 150)) : null,
            h('div.range', 'Empieza', h('input', { type: 'range', min: 0, max: Math.max(0, Math.min(4.5, tramo() - 0.5)).toFixed(1), step: 0.1, value: it.ini || 0, onchange: (e) => { it.ini = Number(e.target.value); pinta(); } }), h('output', `${(it.ini || 0).toFixed(1)} s`)),
            h('div.range', 'Dura', h('input', { type: 'range', min: 0.4, max: maxDur.toFixed(1), step: 0.1, value: largo(it).toFixed(1), onchange: (e) => { const v = Number(e.target.value); it.dur = v >= maxDur - 0.05 ? 0 : v; pinta(); } }), h('output', `${largo(it).toFixed(1)} s`)),
            h('small', 'Velocidad'), chips([[0.5, '×0,5'], [0.75, '×0,75'], [1, 'normal'], [1.5, '×1,5'], [2, '×2']], it.vel || 1, (v) => { it.vel = v; }),
            h('small', 'Cámara'), chips([['', 'fija'], ['in', 'acercar despacio'], ['out', 'alejar despacio']], it.zoom || '', (v) => { it.zoom = v; }),
            sel < E.items.length - 1 ? [h('small', 'Transición al siguiente'), chips([['', 'la del montaje'], ['corte', 'corte seco'], ...TR_CORTE], it.tr || '', (v) => { it.tr = v; })] : null,
            h('div', { style: { display: 'flex', gap: '6px', flexWrap: 'wrap' } },
              h('button', { class: it.rev ? 'chip on' : 'chip', onclick: () => { it.rev = !it.rev; pinta(); } }, '⏪ Marcha atrás'),
              h('button.chip', { onclick: () => partir(sel) }, '✂ Partir en dos'),
              h('button.chip', { onclick: () => { E.items.splice(sel + 1, 0, { ...it }); sel += 1; pinta(); } }, 'Duplicar'),
              h('button.chip', { onclick: () => { it.on = !it.on; pinta(); } }, it.on ? 'Quitar' : 'Volver a poner'))) : null,
          h('h3', 'Rótulos'),
          (E.titulos || []).map((x, k) => h('div', { style: { padding: '6px 0', borderTop: '1px solid var(--linea)' } },
            h('input.inp', { type: 'text', value: x.t, placeholder: 'Texto en pantalla', 'aria-label': 'Texto', oninput: (e) => { x.t = e.target.value; save(); } }),
            h('div', { style: { display: 'flex', gap: '8px', alignItems: 'center', flexWrap: 'wrap' } },
              h('span', 'del'), h('input', { type: 'number', min: 0, step: 0.5, value: x.a, style: { width: '64px' }, 'aria-label': 'Entra en el segundo', oninput: (e) => { x.a = Number(e.target.value) || 0; save(); } }),
              h('span', 'al'), h('input', { type: 'number', min: 0, step: 0.5, value: x.b, style: { width: '64px' }, 'aria-label': 'Sale en el segundo', oninput: (e) => { x.b = Number(e.target.value) || 0; save(); } }),
              h('select', { 'aria-label': 'Posición', onchange: (e) => { x.pos = e.target.value; save(); } }, [['abajo', 'Abajo'], ['centro', 'Centro'], ['arriba', 'Arriba']].map(([v, n]) => h('option', { value: v, selected: v === x.pos }, n))),
              h('select', { 'aria-label': 'Tamaño', onchange: (e) => { x.tam = e.target.value; save(); } }, [['s', 'Pequeño'], ['', 'Mediano'], ['l', 'Grande']].map(([v, n]) => h('option', { value: v, selected: v === (x.tam || '') }, n))),
              h('select', { 'aria-label': 'Estilo', onchange: (e) => { x.estilo = e.target.value; save(); } }, [['', 'Blanco con borde'], ['caja', 'Caja oscura'], ['amarillo', 'Amarillo']].map(([v, n]) => h('option', { value: v, selected: v === (x.estilo || '') }, n))),
              h('select', { 'aria-label': 'Animación', onchange: (e) => { x.anim = e.target.value; save(); } }, [['', 'Aparece'], ['fundido', 'Fundido']].map(([v, n]) => h('option', { value: v, selected: v === (x.anim || '') }, n))),
              h('button.link.warn', { onclick: () => { E.titulos.splice(k, 1); pinta(); } }, 'Quitar')))),
          h('button.btn.ghost', { onclick: () => { E.titulos.push({ t: '', a: Math.round(inicio(sel)), b: Math.round(inicio(sel)) + 3, pos: 'abajo', anim: 'fundido' }); pinta(); } }, 'Añadir rótulo aquí'),
          h('h3', 'Sonido'),
          h('div.range', 'Sonido de los planos', h('input', { type: 'range', min: 0, max: 1, step: 0.05, value: D.sonidoVol ?? 0.35, onchange: (e) => { D.sonidoVol = Number(e.target.value); pinta(); } }), h('output', `${Math.round((D.sonidoVol ?? 0.35) * 100)} %`)),
          h('p.note', 'El ambiente, los pasos y las voces que graba LTX en cada plano, por debajo de la canción.'),
          fxsLtx().length ? [h('h3', 'Efectos con IA'),
            h('p.note', 'Retoca los planos ya rodados con LTX, sin volver a generarlos. Unos 2 minutos de gráfica por plano la primera vez; después queda guardado y montar otra vez no cuesta.'),
            h('div.chips', { style: { margin: '0', padding: '0 0 6px' } }, [{ id: '', name: 'Ninguno' }, ...fxsLtx()].map((f) => h('button', { class: (D.fxIA || '') === f.id ? 'chip on' : 'chip', onclick: () => { D.fxIA = f.id; pinta(); } }, f.name))),
            D.fxIA ? h('p.note', (fxsLtx().find((f) => f.id === D.fxIA) || {}).hint || '') : null] : null,
          h('h3', 'Atajos'),
          h('div', { style: { display: 'flex', gap: '8px', flexWrap: 'wrap' } },
            beat ? h('button.link', { onclick: () => alRitmo(4) }, 'Cortes al ritmo (cada compás)') : null,
            beat ? h('button.link', { onclick: () => alRitmo(2) }, 'Cortes al ritmo (cada 2 tiempos)') : null,
            h('button.link', { onclick: () => { E.items.reverse(); pinta(); } }, 'Invertir el orden'),
            h('button.link', { onclick: () => { E.items.forEach((x) => { x.dur = 2; }); pinta(); } }, 'Cortes rápidos (2 s)'),
            h('button.link', { onclick: () => { E.items.forEach((x) => { x.ini = 0; x.dur = 0; }); pinta(); } }, 'Planos enteros'),
            h('button.link', { onclick: () => { E.items.forEach((x, k) => { x.vel = k % 2 ? 1.5 : 0.75; }); pinta(); } }, 'Ritmo loco (lento y rápido)'),
            h('button.link', { onclick: () => { E.items.forEach((x, k) => { x.zoom = k % 2 ? 'out' : 'in'; }); pinta(); } }, 'Zoom suave en todos'),
            h('button.link', { onclick: () => { const r = E.items.filter((x) => x.on); if (r.length) r[r.length - 1].vel = 0.5; pinta(); } }, 'Final a cámara lenta'),
            h('button.link', { onclick: () => { E.items.forEach((x) => { x.vel = 1; x.zoom = ''; x.rev = false; x.tr = ''; }); pinta(); } }, 'Quitar velocidades, zooms y transiciones'),
            h('button.link', { onclick: () => { E.items.forEach((x) => { x.on = true; }); pinta(); } }, 'Recuperar los quitados')),
          h('button.btn', { style: { background: 'var(--calima)' }, onclick: () => { sh.close(); assemble(true); } }, 'Montar en alta con esta edición'),
          h('button.btn.ghost', { onclick: () => { if (confirm('¿Volver al orden original y quitar recortes, velocidades y rótulos?')) { D.edit = { ver: D.ver, items: base(), titulos: [] }; Object.assign(E, D.edit); sel = 0; pinta(); } } }, 'Deshacer toda la edición'));
      };
      pinta();
    });
  }

  // Probar montajes: el mismo vídeo montado de cuatro maneras, para elegir viendo. No genera nada: cada uno tarda segundos.
  const VARIANTES = [['Cine', { trans: 'cine', color: 'teal', efecto: 'scope' }], ['Cine negro', { trans: 'negro', color: 'noir', efecto: 'grano' }], ['Videoclip', { trans: 'videoclip', color: 'vibrante', efecto: 'glitch+halo' }], ['Película antigua', { trans: 'gris', color: 'kodak', efecto: 'super8' }]];
  async function variantes() {
    const shots = D.shots.map((s, i) => (s.state === 'done' ? clipName(i, D.ver) : null)).filter(Boolean);
    if (!shots.length) return toast('Todavía no hay ningún plano hecho.');
    let hechas = 0;
    try {
      if (D.song) await ensureSong();
      for (const [nombre, v] of VARIANTES) {
        busy = `Montaje de prueba «${nombre}» (${hechas + 1} de ${VARIANTES.length})…`; paint();
        const out = await runJob({ op: 'montar', pid: D.id, shots, audio: D.song ? audioName() : null, start: D.beat?.start ?? D.start, duration: Math.min(duration(), shots.length * tramo()), fade: D.fade ? 0.6 : 0, ...montaje(), ia: null, letra: D.segs || [], ...v, trans_dur: 0.45, out: `variante-${hechas + 1}.mp4` }, 30 * 60000);
        await fetchFinal({ name: out.name || `variante-${hechas + 1}.mp4`, size: out.size, clips: out.clips, poster: out.poster }, D.id, { name: `${D.nombre || 'video'} ${nombre}`, prompt: `Montaje de prueba «${nombre}»: transición ${v.trans}, color ${v.color}, efecto ${v.efecto}` });
        hechas += 1;
      }
      toast('Los cuatro montajes están en la galería. El que te guste se pone igual en Montaje y «Montar otra vez».', 9000);
    } catch (e) { toast((hechas ? `Salieron ${hechas} de ${VARIANTES.length}. ` : '') + (e.message || explain(e)), 8000); }
    busy = ''; paint();
  }

  async function assemble(editado) {
    let shots = D.shots.map((s, i) => (s.state === 'done' ? clipName(i, D.ver) : null)).filter(Boolean);
    let durEd = 0; let titulos = [];
    if (editado === true && D.edit?.items?.length) {
      const its = D.edit.items.filter((x) => x.on && D.shots[x.i]?.state === 'done');
      shots = its.map(trozoDe);
      durEd = its.reduce((a, x) => a + largoIt(x), 0);
      titulos = (D.edit.titulos || []).filter((x) => (x.t || '').trim());
    }
    if (!shots.length) return toast('Todavía no hay ningún plano hecho.');
    try {
      if (D.song) await ensureSong();
      busy = 'Montando el videoclip…'; paint();
      const out = await runJob({ op: 'montar', pid: D.id, shots, audio: D.song ? audioName() : null, start: D.beat?.start ?? D.start, duration: durEd || Math.min(duration(), shots.length * tramo()), fade: D.fade ? 0.6 : 0, out: 'final.mp4', ...montaje(), letra: D.segs || [], titulos }, 90 * 60000);
      await fetchFinal(out);
      busy = ''; paint();
      if (String(out.ia || '').startsWith('fallo')) toast('El vídeo está montado, pero el retoque con IA falló y se usaron los planos sin retocar: ' + String(out.ia).slice(7, 160), 9000);
      return;
      const blob = await getFile(out.name, out.size);
      const slug = (D.song?.name || D.idea || 'videoclip').toLowerCase().normalize('NFD').replace(/\.\w{2,4}$/, '').replace(/[^a-z0-9]+/g, '-').replace(/^-|-$/g, '').slice(0, 40) || 'videoclip';
      const item = { id: `video-${D.id}-${Date.now().toString(36)}`, created: Date.now(), name: `${slug}.mp4`, prompt: D.idea, styleName: D.look, mime: 'video/mp4', kind: 'video', thumb: null, pw: 0, ph: 0 };
      await gallery.put(item, blob);
      D.final = { id: item.id, size: blob.size, clips: out.clips }; save();
      ctx.autosave([item]);
      toast('Videoclip listo en la galería.', 5000);
    } catch (e) { toast(e.message || explain(e), 7000); }
    busy = ''; paint();
  }

  async function wipe() {
    if (!confirm('¿Borrar los planos y la canción de RunPod? El vídeo que ya bajaste se queda en la galería.')) return;
    busy = 'Borrando de RunPod…'; paint();
    try { await runJob({ op: 'rm', pid: D.id }); D.shots.forEach((s) => { if (s.state === 'done') s.state = 'new'; }); if (D.song) D.song.uploaded = false; D.final = null; save(); toast('Borrado de RunPod.'); } catch (e) { toast(e.message || explain(e), 6000); }
    busy = ''; paint();
  }

  function shotSheet(i) {
    const s = D.shots[i];
    ctx.sheet(`Plano ${i + 1} · ${fmtTime(i * tramo())}`, (sh) => {
      if (s.state === 'done' && ctx.votar) {      // nota del plano: entra en la memoria de gustos que lee el director
        const pegas = new Set(s.pegas || []);
        const caja = h('div');
        const pon = (v) => { s.voto = v; s.pegas = v < 0 ? [...pegas] : []; ctx.votar(`plano-${D.id}-${i}`, v, [s.image, s.motion].filter(Boolean).join('. '), s.pegas); save(); toast(v > 0 ? 'Apuntado: más planos así.' : v < 0 ? 'Apuntado: esto no lo repite.' : 'Sin nota.'); pintaNota(); };
        const pintaNota = () => caja.replaceChildren(
          h('h3', '¿Qué tal este plano?'),
          h('div', { style: { display: 'flex', gap: '8px' } }, [[1, 'Bien'], [0, 'Regular'], [-1, 'Mal']].map(([v, n]) => h('button', { class: (s.voto || 0) === v && s.voto !== undefined ? 'chip on' : 'chip', onclick: () => pon(v) }, n))),
          h('div.chips', { style: { margin: '6px 0 0', padding: '0', flexWrap: 'wrap', overflow: 'visible' } }, ctx.motivos().map(([k, n]) => h('button', { class: pegas.has(k) ? 'chip on' : 'chip', onclick: () => { pegas.has(k) ? pegas.delete(k) : pegas.add(k); if (s.voto === -1) pon(-1); else pintaNota(); } }, n))),
          h('p.note', 'Marca qué falla y dale a «Mal»: el director lo evita en los siguientes vídeos.'));
        pintaNota();
        sh.body.append(caja);
      }
      const file = h('input', { type: 'file', accept: 'image/*', hidden: true, onchange: async () => {
        if (!file.files[0]) return;
        const [w, hh] = SIZES[D.ratio] || SIZES['16:9'];
        const fit = await fitImage(file.files[0], w * 2, hh * 2);
        owns.set(i, await uploadRef(fit, `plano-${D.id}-${pad(i + 1)}.jpg`));
        thumbs.set(i, URL.createObjectURL(fit));
        s.own = true; s.state = 'new'; save(); sh.close(); paint(); toast('Imagen puesta. Dale a generar este plano.');
      } });
      const player = h('div');
      sh.body.append(
        thumbs.get(i) ? h('img', { src: thumbs.get(i), alt: '', style: { width: '100%', borderRadius: '12px' } }) : null,
        player,
        s.state === 'done' ? h('button.btn.ghost', { onclick: async (e) => {
          e.target.disabled = true; e.target.textContent = 'Trayendo el clip…';
          try {
            const size = ((await runJob({ op: 'ls', pid: D.id })).files || []).find((f) => f.name === clipName(i, D.ver))?.size || 0;
            const out = await runJob({ op: 'get', pid: D.id, name: clipName(i, D.ver), offset: 0, length: Math.max(1, size) });
            const blob = b64Blob(out.data, 'video/mp4');
            player.replaceChildren(h('video', { src: URL.createObjectURL(blob), controls: true, loop: true, autoplay: true, playsInline: true, style: { width: '100%', borderRadius: '12px' } }));
            e.target.remove();
          } catch (err) { e.target.disabled = false; e.target.textContent = 'Ver el clip'; toast(err.message || explain(err), 6000); }
        } }, 'Ver el clip') : null,
        s.note ? h('p.note', { style: { color: 'var(--calima)' } }, s.note) : null,
        typeof (s.rev?.cara ?? s.cara) === 'number' ? h('p.note', `Parecido con la foto de referencia: ${s.rev?.cara ?? s.cara} %${(s.rev?.cara ?? s.cara) < 30 ? '. No parece la misma persona: prueba «👤 Cambiar persona» o genera otra toma.' : ''}`) : null,
        s.own ? h('p.note', 'Este plano parte de una imagen tuya: se anima tal cual, sin desnudos ni contenido sexual.') : h('h3', 'Imagen'),
        s.own ? null : h('textarea.inp', { value: s.image, style: { minHeight: '90px' }, 'aria-label': 'Descripción de la imagen', oninput: (e) => { s.image = e.target.value; s.editado = true; save(); } }),
        h('h3', 'Movimiento'),
        h('textarea.inp', { value: s.motion, 'aria-label': 'Movimiento', oninput: (e) => { s.motion = e.target.value; s.editado = true; save(); } }),
        s.own ? null : h('div.row', h('span', 'Plano'), h('select', { 'aria-label': 'Plano', onchange: (e) => { s.plano = e.target.value; s.editado = true; save(); } }, PLANOS.map(([v, t]) => h('option', { value: v, selected: v === (s.plano || '') }, t)))),
        h('div.row', h('span', 'Cámara'), h('select', { 'aria-label': 'Cámara', onchange: (e) => { s.cam = e.target.value; s.editado = true; save(); } }, CAMARAS.map(([v, t]) => h('option', { value: v, selected: v === (s.cam || '') }, t)))),
        h('div.row', h('span', 'Y luego', h('small', 'Un segundo movimiento en el mismo plano, por orden.')), h('select', { 'aria-label': 'Segundo movimiento', onchange: (e) => { s.cam2 = e.target.value; save(); } }, [['', 'Nada más'], ...CAMARAS.filter((c) => c[0])].map(([v, t]) => h('option', { value: v, selected: v === (s.cam2 || '') }, t)))),
        h('div.row', h('span', 'Luz del plano'), h('select', { 'aria-label': 'Luz del plano', onchange: (e) => { s.luz = e.target.value; save(); } }, [['', 'La del proyecto'], ...LUCES.filter((l) => l[0])].map(([v, t]) => h('option', { value: v, selected: v === (s.luz || '') }, t)))),
        h('h3', 'Otro ángulo del mismo momento', h('small', { style: { display: 'block', fontWeight: 'normal' } }, 'Como una segunda cámara: misma escena y misma luz, mirada desde otro sitio.')),
        h('div', { style: { display: 'flex', gap: '6px', flexWrap: 'wrap', margin: '0 0 8px' } }, ANG_PLANO.map((a) => h('button.chip', { disabled: s.state === 'running' || !!busy, onclick: () => { sh.close(); planoAngulo(i, a); } }, a[1]))),
        h('div', { style: { display: 'flex', gap: '6px', flexWrap: 'wrap', margin: '0 0 8px' } },
          h('button.chip', { disabled: s.state === 'running' || !!busy, onclick: () => { sh.close(); planoFrase(i); } }, '✏️ Cambiar algo'),
          D.chars.some((c) => c.ref && c.refUp) ? h('button.chip', { disabled: s.state === 'running' || !!busy, onclick: () => { sh.close(); planoPersona(i); } }, '👤 Cambiar persona') : null,
          h('button.chip', { disabled: s.state === 'running' || !!busy, onclick: () => { sh.close(); planoLuz(i); } }, '💡 Cambiar la luz'),
          h('button.chip', { disabled: s.state === 'running' || !!busy, onclick: () => { sh.close(); planoSitio(i); } }, '📍 Cambiar el sitio')),
        s.own ? null : h('h3', 'Retoques rápidos'),
        s.own ? null : h('div', { style: { display: 'flex', gap: '6px', flexWrap: 'wrap', margin: '0 0 8px' } },
          h('button.chip', { disabled: s.state === 'running', onclick: () => { const ang = ['general', 'medio', 'primer', 'contrapicado', 'picado', 'hombro', 'detalle', 'entero'].filter((x) => x !== (s.plano || '') && vocab(PLANOS)[x]); s.plano = ang[Math.floor(Math.random() * ang.length)] || s.plano; s.editado = true; s.seed = Math.floor(Math.random() * 2 ** 40); save(); sh.close(); toast(`Otro ángulo: ${(PLANOS.find((x) => x[0] === s.plano) || [])[1] || s.plano}.`); generate(i); } }, '🎥 Otro encuadre'),
          h('button.chip', { disabled: s.state === 'running', onclick: () => { const movs = ['acercar', 'alejar', 'truck_izq', 'truck_der', 'grua', 'orbita', 'arco'].filter((x) => x !== (s.cam || '')); s.cam = movs[Math.floor(Math.random() * movs.length)]; s.editado = true; s.seed = Math.floor(Math.random() * 2 ** 40); save(); sh.close(); toast(`Mueve la cámara: ${(CAMARAS.find((x) => x[0] === s.cam) || [])[1]}.`); generate(i); } }, '↔️ Mover la cámara')),
        file,
        h('button.btn', { disabled: s.state === 'running', onclick: () => { s.seed = Math.floor(Math.random() * 2 ** 40); sh.close(); generate(i); } }, s.state === 'done' ? 'Generar otra toma' : 'Generar este plano'),
        h('button.btn.ghost', { onclick: () => file.click() }, s.own ? 'Cambiar mi imagen' : 'Usar una imagen mía'),
        s.own ? h('button.btn.ghost', { onclick: () => { delete s.own; owns.delete(i); thumbs.delete(i); s.state = 'new'; save(); sh.close(); paint(); } }, 'Volver a la imagen generada') : null);
    });
  }

  // ------------------------------------------------------------------ podcast: tu modelo hablando con el audio que subes
  const blankPod = () => ({ id: 'k' + Date.now().toString(36), ver: 0, audio: null, foto: null, texto: '', ratio: '16:9', span: 'full', custom: 60, start: 0, cams: true, fx: '', q: 0, smooth: false, job: null, final: null, mine: false });
  let P = Object.assign(blankPod(), store.get('podcast', {}));
  const saveP = () => { store.set('podcast', P); keep('podcast', P); };
  let mode = store.get('videoMode', 'clip');
  let podAudio = null; let podFoto = null; let podThumb = null; let podFollowing = false; let podProg = null;
  const podDur = () => {
    const a = P.audio?.duration || 0;
    if (P.span === 'custom') return Math.max(5, Math.min(Number(P.custom) || 60, a ? a - P.start : 3600));
    return a ? Math.max(5, a - P.start) : 60;
  };
  const podCount = () => Math.min(720, Math.ceil(podDur() / SHOT));
  const podEstimate = (n) => { const min = Math.round(n * 2.6 + 3); return `unos ${min < 60 ? min + ' min' : (Math.round(min / 6) / 10) + ' h'} de gráfica, alrededor de ${(min * usdMin()).toFixed(2)} $`; };
  const podAudioName = () => 'audio' + (/\.\w{2,4}$/.exec(P.audio?.name || '')?.[0].toLowerCase() || '.mp3');

  function podInput() {
    const files = s2vFiles();
    if (!files) throw new Error('Falta el modelo de labios en el volumen, o la lista está sin actualizar (Ajustes, Actualizar la lista de modelos).');
    const [w, hh] = SIZES[P.ratio] || SIZES['16:9'];
    const voz = addS2V({ s_in: { class_type: 'LoadImage', inputs: { image: 'CALIMA_REF' } } }, ['s_in', 0], { files, positive: 'CALIMA_IMG', w, hh, seed: 1, prefix: 'calima/CALIMA_TAG', audio: 'CALIMA_AUD', prev: 'CALIMA_PREV' });
    return { op: 'podcast', pid: P.id, ver: P.ver, audio: podAudioName(), foto: 'modelo.jpg', texto: P.texto, start: P.start, duration: podDur(), shot: SHOT, w, h: hh,
      camaras: P.cams, fade: 0.4, efecto: P.fx || '', calidad: P.q || 0, fluido: !!P.smooth, vertical: P.ratio === '9:16', voz,
      llm: llmName() ? llmGraph({ llm: llmName(), prompt: 'x', maxLength: 300, seed: 1 }) : null };
  }

  async function podFollow() {
    if (podFollowing || !P.job) return;
    podFollowing = true; paint();
    try {
      for (;;) {
        let st;
        try { st = await rp('/status/' + P.job, undefined, 20000); } catch (e) {
          if (e.status === 404) st = { status: 'GONE' }; else { await new Promise((r) => setTimeout(r, 6000)); continue; }
        }
        if (st.status === 'IN_QUEUE') podProg = { msg: 'Esperando una gráfica libre', hechos: 0, total: podCount() };
        else if (st.status === 'IN_PROGRESS') { if (st.output?.msg) podProg = st.output; }
        else {
          const out = st.output || {};
          if (st.status === 'COMPLETED' && out.continuar) { P.job = (await rp('/run', { input: podInput() }, 60000)).id; saveP(); continue; }
          P.job = null; saveP();
          let fin = st.status === 'COMPLETED' && !out.error ? out.final : null;
          if (st.status !== 'COMPLETED') fin = (await runJob({ op: 'estado', pid: P.id }).catch(() => ({}))).estado?.final;
          if (fin) { busy = 'Trayendo el vídeo'; paint(); await fetchFinal(fin, P.id, { name: (P.audio?.name || 'podcast'), prompt: P.texto || 'Podcast' }); P.final = { clips: fin.clips }; saveP(); }
          else toast(out.detail?.message || (st.status === 'CANCELLED' ? 'Parado. Lo hecho se queda guardado.' : 'La gráfica cortó el trabajo. Dale a continuar y sigue por donde iba.'), 8000);
          break;
        }
        paint();
        await new Promise((r) => setTimeout(r, 5000));
      }
    } catch (e) { toast(e.message || explain(e), 7000); }
    podFollowing = false; busy = ''; podProg = null; paint();
  }

  async function podGo(keep) {
    if ((caps.server || 0) < 6) return toast('La gráfica tiene una versión antigua. Ve a Ajustes, Actualizar la lista de modelos, y prueba otra vez.', 7000);
    if (!P.audio || !P.foto) return toast('Sube el audio del podcast y la imagen de quien habla.');
    if (!P.mine) return toast('Marca antes que la imagen es tuya o que tienes permiso para usarla.');
    const stop = ctx.limits(P.texto, true);
    if (stop) return toast(stop.message || stop, 6000);
    try {
      if (!keep || !P.ver) { P.ver = (P.ver || 0) + 1; P.final = null; }
      const input = podInput();
      podFollowing = false; podProg = { msg: 'Preparando', hechos: 0, total: podCount() };
      if (!P.audio.uploaded) { if (!podAudio) throw new Error('Vuelve a elegir el audio: al recargar la app se pierde el archivo.'); await putFile(podAudio, podAudioName(), P.id, 'el audio'); P.audio.uploaded = true; saveP(); }
      if (!P.foto.uploaded) { if (!podFoto) throw new Error('Vuelve a elegir la imagen.'); await putFile(podFoto, 'modelo.jpg', P.id, 'la imagen'); P.foto.uploaded = true; saveP(); }
      busy = '';
      P.job = (await rp('/run', { input }, 60000)).id; saveP();
      podFollow();
    } catch (e) { busy = ''; podProg = null; paint(); toast(e.message || explain(e), 7000); }
  }

  // ------------------------------------------------------------------ vídeo suelto: de un texto, o de una imagen tuya, a un clip de 5 segundos. Sin canción ni guion.
  let L = Object.assign({ texto: '', ratio: '16:9' }, store.get('suelto', {}));
  let sImg = null; let sFin = null; let sBusy = ''; let sAlfa = null;
  let sTracks = [];      // líneas de movimiento dibujadas sobre la imagen (puntos de 0 a 1): por dónde se mueve cada cosa
  /** Dibujar el movimiento: cada trazo es el camino que sigue lo que haya debajo de donde empieza. */
  function dibujaMov() {
    if (!sImg) return;
    ctx.sheet('Dibujar el movimiento', (sh) => {
      const cv = h('canvas', { width: 640, height: 360, style: { position: 'absolute', inset: 0, width: '100%', height: '100%', touchAction: 'none', cursor: 'crosshair' } });
      const k = cv.getContext('2d'); let cur = null; const tr = sTracks.map((t) => t.slice());
      const img = h('img', { src: sImg.url, alt: '', style: { width: '100%', display: 'block' }, onload: () => { cv.height = Math.round(640 * img.naturalHeight / img.naturalWidth); pinta(); } });
      const COL = ['#ff7043', '#4fc3f7', '#aed581', '#ffd54f'];
      const pinta = () => { k.clearRect(0, 0, cv.width, cv.height); [...tr, ...(cur ? [cur] : [])].forEach((t, i) => { if (t.length < 2) return; k.strokeStyle = COL[i % 4]; k.fillStyle = COL[i % 4]; k.lineWidth = 6; k.lineCap = 'round'; k.lineJoin = 'round'; k.beginPath(); t.forEach((p, j) => (j ? k.lineTo(p[0] * cv.width, p[1] * cv.height) : k.moveTo(p[0] * cv.width, p[1] * cv.height))); k.stroke(); const a = t[0]; const z = t[t.length - 1]; k.beginPath(); k.arc(a[0] * cv.width, a[1] * cv.height, 9, 0, 7); k.fill(); k.beginPath(); k.arc(z[0] * cv.width, z[1] * cv.height, 5, 0, 7); k.fill(); }); };
      const pos = (e) => { const r = cv.getBoundingClientRect(); return [Math.max(0, Math.min(1, (e.clientX - r.left) / r.width)), Math.max(0, Math.min(1, (e.clientY - r.top) / r.height))]; };
      cv.onpointerdown = (e) => { if (tr.length >= 4) return toast('Como mucho cuatro líneas: con más, el modelo se lía.'); e.preventDefault(); cv.setPointerCapture(e.pointerId); cur = [pos(e)]; };
      cv.onpointermove = (e) => { if (!cur) return; const p = pos(e); const u = cur[cur.length - 1]; if (Math.hypot(p[0] - u[0], p[1] - u[1]) > 0.012) { cur.push(p); pinta(); } };
      cv.onpointerup = cv.onpointercancel = () => { if (cur && cur.length > 2) tr.push(cur); cur = null; pinta(); };
      sh.body.append(
        h('p.note', 'Pon el dedo sobre lo que quieres que se mueva y arrástralo por donde debe ir: una persona, un coche, una nube. El punto gordo es dónde empieza. Hasta cuatro líneas; lo que no toques se queda más o menos quieto.'),
        h('div', { style: { position: 'relative', borderRadius: '12px', overflow: 'hidden', lineHeight: 0 } }, img, cv),
        h('div', { style: { display: 'flex', gap: '8px', marginTop: '10px' } },
          h('button.btn.ghost', { style: { flex: 1, margin: 0 }, onclick: () => { tr.pop(); pinta(); } }, 'Deshacer'),
          h('button.btn.ghost', { style: { flex: 1, margin: 0 }, onclick: () => { tr.length = 0; pinta(); } }, 'Borrar todo'),
          h('button.btn', { style: { flex: 1, margin: 0, background: 'var(--calima)' }, onclick: () => { sTracks = tr; sh.close(); paint(); } }, 'Listo')));
    });
  }
  const conAlfa = () => !!ltxFiles() && !!lora(/ic-lora-alpha-gen/i);
  const JUEGO = ' Single subject centered with the entire body inside the frame, isolated on a plain flat dark gray studio background, no other objects, no ground shadows.';
  const saveS = () => store.set('suelto', L);
  function animar(blob, limpia) {      // limpia: imagen creada aquí desde texto, no sale de una foto subida
    if (sImg) URL.revokeObjectURL(sImg.url);
    sImg = { blob, url: URL.createObjectURL(blob), clean: !!limpia }; sTracks = [];
    mode = 'suelto'; store.set('videoMode', mode); show();
  }
  async function sueltoGo() {
    const text = (L.texto || '').trim();
    const con = !!ltxFiles();
    if (!con && !wanFiles()) return toast('Faltan los modelos de vídeo en el volumen. Actualiza la lista de modelos en Ajustes.');
    if (!text && !sImg) return toast('Escribe qué quieres ver, o elige una imagen para animarla.');
    const [w, hh] = (con ? LTX_SIZES : SIZES)[L.ratio] || (con ? LTX_SIZES : SIZES)['16:9'];
    const sello = Date.now().toString(36); const seed = Math.floor(Math.random() * 2 ** 31);
    const pid = 'sueltos'; const name = `clip-${sello}.mp4`; const prefix = `calima/suelto-${sello}`;
    const input = { op: 'prompt', timeout: 1500, save: { pid, name } };
    sBusy = 'Preparando'; paint();
    try {
      let g; let src;
      if (sImg) {
        const up = await uploadRef(await fitImage(sImg.blob, w, hh), `suelto-${sello}.jpg`);
        g = { w_in: { class_type: 'LoadImage', inputs: { image: up.image } } }; src = ['w_in', 0]; input.images = [up.file];
      } else {
        const m = imgModel();
        if (!m) throw new Error('Elige un modelo de imagen en la pantalla de crear.');
        const st = { id: 'video', name: 'Vídeo', kind: 'art', tags: '{prompt}', nl: '{prompt}.', neg: 'text, watermark, logo, split screen, collage, CALIMA_NEG' };
        const [iw, ih] = sizeFor(L.ratio, m.family);
        const made = ctx.prepare('CALIMA_IMG', st, m, { w: iw, h: ih, seed, hasRef: false, prefix: prefix + '-img' });
        if (made.stop) throw new Error(made.stop.message || made.stop);
        g = made.graph;
        const key = Object.keys(g).find((k) => g[k].class_type === 'SaveImage');
        if (!key) throw new Error('Ese modelo de imagen no sirve para el vídeo. Elige otro.');
        src = g[key].inputs.images; delete g[key];
      }
      const mov = text ? 'CALIMA_IMG' : 'The scene comes alive with natural, subtle motion; the camera slowly pushes in.';
      const guiado = con && sImg && sTracks.length && lora(/ic-lora-motion-track/i);
      if (guiado) {      // con líneas de movimiento dibujadas: una sola pasada a 960×544 que sigue las líneas
        const vertical = L.ratio === '9:16'; const cuadrado = L.ratio === '1:1';
        const [tw, th] = cuadrado ? [768, 768] : vertical ? [576, 1024] : [1024, 576];      // múltiplos de 64: lo pide este LoRA
        const denso = sTracks.map((t) => { const out = []; for (let i = 0; i < 121; i++) { const f = i / 120 * (t.length - 1); const a = t[Math.floor(f)]; const b = t[Math.min(t.length - 1, Math.floor(f) + 1)]; const k = f - Math.floor(f); out.push({ x: Math.round((a[0] + (b[0] - a[0]) * k) * tw), y: Math.round((a[1] + (b[1] - a[1]) * k) * th) }); } return out; });
        const fxg = ltxFxGraph({ pos: 'Use the provided start image as the first frame. ' + mov, neg: '', tracks: JSON.stringify(denso), src, w: 1024, h: 576 }, { files: ltxFiles(), lora: lora(/ic-lora-motion-track/i), vertical, cuadrado });
        fxg.x_s.inputs.filename_prefix = prefix; fxg.x_nz.inputs.noise_seed = seed;
        Object.assign(g, fxg);
      } else if (con) addLtx(g, src, { files: ltxFiles(), positive: 'Use the provided start image as the first frame. ' + mov, w, hh, seed, prefix });
      else addWan(g, src, { files: wanFiles(), positive: mov, w, hh, seed, prefix });
      if (con && sImg && sFin && !guiado) {      // primer y último fotograma: el clip acaba en la segunda imagen
        const up2 = await uploadRef(await fitImage(sFin.blob, w, hh), `suelto-${sello}-fin.jpg`);
        g.w_fin = { class_type: 'LoadImage', inputs: { image: up2.image } }; input.images.push(up2.file);
        ltxUltimo(g, ['w_fin', 0]);
      }
      input.workflow = g;
      if (L.alfa && conAlfa()) {      // para juegos: un solo sujeto sobre fondo liso (se recorta mejor) y, si se pide, visto desde arriba
        const extra = JUEGO + (L.cenital !== false ? ' Top-down view from directly above, orthographic overhead camera.' : '');
        for (const n of Object.values(g)) for (const [k, v] of Object.entries(n.inputs || {})) if (typeof v === 'string' && v.includes('CALIMA_IMG')) n.inputs[k] = v.replace('CALIMA_IMG', 'CALIMA_IMG.' + extra);
      }
      if (text) {
        const llm = llmName();
        if (llm) input.texto = { es: text, neg: '', mejorar: L.mejorar !== false, modo: 'nl', has_ref: !!sImg && !sImg.clean, llm: llmGraph({ llm, prompt: 'x', maxLength: 400, seed: 1 }) };
        else for (const n of Object.values(g)) for (const [k, v] of Object.entries(n.inputs || {})) if (typeof v === 'string') n.inputs[k] = v.replace('CALIMA_IMG', text).replace('CALIMA_NEG', '');
      }
      sBusy = sImg ? 'Animando tu imagen: unos 3 minutos' : 'Creando la imagen y animándola: unos 4 minutos'; paint();
      const out = await runJob(input, 40 * 60000);
      if (out.error) throw new Error(out.detail?.message || 'La gráfica devolvió un error');
      if (!out.saved) throw new Error('La gráfica no devolvió el clip.');
      sAlfa = null;
      if (L.alfa && conAlfa()) {      // fondo transparente: LTX saca el mate del sujeto y el servidor monta la hoja de sprites
        sBusy = 'Recortando el sujeto del fondo: unos 3 minutos'; paint();
        const mate = `mate-${sello}.mp4`;
        const fxg = JSON.parse(JSON.stringify(ltxFxGraph({ pos: 'alpha matte of the main subject, white subject on a pure black background', neg: '' },
          { files: ltxFiles(), lora: lora(/ic-lora-alpha-gen/i), vertical: L.ratio === '9:16', cuadrado: L.ratio === '1:1' })).replace('CALIMA_VID', `alfa-${sello}.mp4`).replace('CALIMA_TAG', `alfa-${sello}`));
        const m1 = await runJob({ op: 'prompt', workflow: fxg, timeout: 1500, copias: [{ pid, name, as: `alfa-${sello}.mp4` }], save: { pid, name: mate }, solo_guardar: true }, 40 * 60000);
        if (!m1.saved) throw new Error('No salió el recorte del sujeto.');
        sBusy = 'Montando la hoja de sprites'; paint();
        const a = await runJob({ op: 'alfa', pid, name, mate, fps: Number(L.alfaFps) || 12, alto: Number(L.alfaAlto) || 384, cols: 8 }, 20 * 60000);
        if (a.error) throw new Error(a.detail?.message || 'No pude montar los sprites');
        const png = new Blob([await getFile(a.hoja, a.hoja_size, pid)], { type: 'image/png' });
        let t = { thumb: null, w: 0, h: 0 };
        try { t = await makeThumb(png, 480); } catch { /* sin miniatura */ }
        await gallery.put({ id: `sprites-${sello}`, created: Date.now(), name: `sprites-${sello}.png`, prompt: `${text || 'Sprites'} · hoja de ${a.cols}×${a.rows}: ${a.frames} fotogramas de ${a.fw}×${a.fh} a ${a.fps} fps`, styleName: 'Sprites', mime: 'image/png', thumb: t.thumb, pw: t.w, ph: t.h }, png);
        sAlfa = { pid, ...a };
      }
      const img = (out.images || []).find((x) => /^image\//.test(x.mime));
      sBusy = 'Trayendo el vídeo'; paint();
      await fetchFinal({ name, size: 2e9, poster: img ? null : null }, pid, { name: (text || 'clip').slice(0, 40), prompt: text || 'Imagen animada' });
    } catch (e) { toast(e.message || explain(e), 8000); }
    sBusy = ''; busy = ''; paint();
  }
  // ------------------------------------------------------------------ retocar una zona de un vídeo: se pinta con el dedo sobre un fotograma y LTX rehace solo eso
  /** Editar una imagen de la galería con Qwen Edit: cambiar algo escribiéndolo, borrar lo que se pinte, recortar el objeto sobre blanco (para los juegos) o ponerla en la pose de otra imagen. */
  const EDIT_MODOS = [
    ['libre', 'Cambiar algo', 'Escribe el cambio: «ponle una chaqueta roja», «que sea de noche», «cámbiale el fondo por una playa»…'],
    ['quitar', 'Quitar algo', 'Pinta con el dedo lo que sobra y la IA lo borra y rellena con el fondo.'],
    ['recortar', 'Recortar objeto', 'Deja solo el objeto principal sobre blanco, sin fondo ni sombras. Va bien para sacar piezas para los juegos.'],
    ['estilo', 'Cambiar de estilo', 'La misma imagen, redibujada en otro estilo. Elige cuál.'],
    ['pose', 'Copiar una pose', 'Elige otra imagen con la pose (un muñeco 3D, un dibujo o una foto) y tu personaje la copia sin cambiar de cara ni de ropa.'],
  ];
  const EDIT_GUIA = {
    quitar: 'Completely remove the masked object. Fill the area using only the background by extending surrounding textures, colors, and patterns. Preserve any elements behind the masked object, such as people or objects, ensuring they are fully visible. The result should look as if the masked object never existed. No traces, outlines, or new objects. Only continue the existing background.',
    recortar: 'Remove the background completely and place the main subject on a pure white background. Keep the subject exactly the same, with no shadows on the background.',
    pose: 'Make the person from image 1 take exactly the same body pose as the figure in image 2: same position of arms, legs, torso and head. Keep the face, hair, body, clothes and visual style of the person from image 1. Do not copy the look of the figure in image 2.',
  };
  const EDIT_ESTILOS = [['anime', 'Anime', 'anime style with cel shading and clean lineart'], ['comic', 'Cómic', 'American comic-book style with bold ink outlines, halftone shading and flat saturated colors'],
    ['3d', 'Animación 3D', 'a 3D animated film style: smooth stylized 3D render, soft global illumination, big expressive shapes'], ['acuarela', 'Acuarela', 'a soft watercolor painting on textured paper'],
    ['pixel', 'Pixel art', '16-bit pixel art with a limited palette and crisp pixels'], ['plasti', 'Plastilina', 'claymation: handmade plasticine figures on a miniature set, fingerprints visible in the clay'],
    ['lapiz', 'Boceto a lápiz', 'a detailed graphite pencil sketch on white paper'], ['plano', 'Manchas de color', null], ['foto', 'Foto realista', 'a realistic photograph with natural light, true-to-life skin and textures']];
  const EDIT_LORA = { quitar: /QIE2511_ObjectRemove/i };      // la pose también va sin LoRA: el de poses convierte las fotos en dibujo y no copia la postura      // recortar va mejor sin LoRA: el de extracción no despega a las personas del fondo
  async function editarImagen(blob, it) {
    if (!qwenFiles()) return toast('Para editar imágenes hace falta Qwen Image Edit en el volumen. Actualiza la lista de modelos en Ajustes.', 7000);
    let bmp; try { bmp = await loadBitmap(blob); } catch { return toast('No pude abrir esa imagen.'); }
    const k0 = Math.sqrt(1048576 / (bmp.width * bmp.height));
    const W = Math.max(512, Math.min(1664, Math.round(bmp.width * k0 / 16) * 16)); const H = Math.max(512, Math.min(1664, Math.round(bmp.height * k0 / 16) * 16));
    const cw = 640; const ch = Math.round(cw * H / W);
    const fondo = document.createElement('canvas'); fondo.width = cw; fondo.height = ch; fondo.getContext('2d').drawImage(bmp, 0, 0, cw, ch);
    ctx.sheet('Editar la imagen', (sh) => {
      let modo = 'libre'; let estiloId = 'anime'; let grosor = 46; let pintando = false; let ult = null; let hay = false; let pose = null;
      const capa = h('canvas', { width: cw, height: ch, style: { position: 'absolute', inset: 0, width: '100%', height: '100%', touchAction: 'none', cursor: 'crosshair' } });
      const k = capa.getContext('2d');
      const pos = (e) => { const r = capa.getBoundingClientRect(); return [(e.clientX - r.left) * cw / r.width, (e.clientY - r.top) * ch / r.height]; };
      const traza = (a, b) => { k.strokeStyle = 'rgb(255, 0, 0)'; k.lineWidth = grosor; k.lineCap = 'round'; k.lineJoin = 'round'; k.beginPath(); k.moveTo(a[0], a[1]); k.lineTo(b[0], b[1]); k.stroke(); hay = true; };
      capa.onpointerdown = (e) => { if (modo !== 'quitar') return; e.preventDefault(); capa.setPointerCapture(e.pointerId); pintando = true; ult = pos(e); traza(ult, [ult[0] + 0.1, ult[1] + 0.1]); };
      capa.onpointermove = (e) => { if (!pintando) return; const p = pos(e); traza(ult, p); ult = p; };
      capa.onpointerup = capa.onpointercancel = () => { pintando = false; };
      const txt = h('textarea.inp', { style: { minHeight: '80px' } });
      const nota = h('p.note'); const pinceles = h('div', { style: { display: 'flex', gap: '8px', alignItems: 'center', margin: '8px 0' } },
        h('div.seg', { style: { flex: 1 } }, [[22, 'Fino'], [46, 'Medio'], [90, 'Gordo']].map(([g, t]) => h('button', { class: g === grosor ? 'on' : '', onclick: (e) => { grosor = g; [...e.currentTarget.parentNode.children].forEach((b) => b.classList.toggle('on', b === e.currentTarget)); } }, t))),
        h('button.link', { onclick: () => { k.clearRect(0, 0, cw, ch); hay = false; } }, 'Borrar'));
      const poseBtn = h('button.btn.ghost', { style: { width: '100%', margin: '8px 0' }, onclick: () => { const f = h('input', { type: 'file', accept: 'image/*' }); f.onchange = () => { if (f.files[0]) { pose = f.files[0]; poseBtn.textContent = 'Pose elegida: ' + f.files[0].name.slice(0, 28); } }; f.click(); } }, 'Elegir la imagen de la pose');
      const estilosBox = h('div.chips', { style: { margin: '8px 0 0', padding: 0, flexWrap: 'wrap', overflow: 'visible' } }, EDIT_ESTILOS.map(([v, t]) => h('button', { class: v === estiloId ? 'chip on' : 'chip', onclick: (e) => { estiloId = v; [...e.currentTarget.parentNode.children].forEach((b) => b.classList.toggle('on', b === e.currentTarget)); } }, t)));
      const pon = () => {
        estilosBox.style.display = modo === 'estilo' ? 'flex' : 'none';
        const m = EDIT_MODOS.find((x) => x[0] === modo);
        nota.textContent = m[2] + (EDIT_LORA[modo] && !lora(EDIT_LORA[modo]) ? ' (Falta su LoRA en el volumen: se hace solo con el modelo y puede salir peor.)' : '');
        txt.style.display = modo === 'libre' ? '' : 'none'; pinceles.style.display = modo === 'quitar' ? 'flex' : 'none'; poseBtn.style.display = modo === 'pose' ? '' : 'none';
        capa.style.opacity = modo === 'quitar' ? 0.6 : 0; capa.style.pointerEvents = modo === 'quitar' ? 'auto' : 'none';
      };
      sh.body.append(
        h('div.seg', { style: { marginBottom: '8px', flexWrap: 'wrap' } }, EDIT_MODOS.map(([v, t]) => h('button', { class: v === modo ? 'on' : '', onclick: (e) => { modo = v; [...e.currentTarget.parentNode.children].forEach((b) => b.classList.toggle('on', b === e.currentTarget)); pon(); } }, t))),
        nota,
        h('div', { style: { position: 'relative', borderRadius: '12px', overflow: 'hidden', lineHeight: 0 } }, h('img', { src: fondo.toDataURL('image/jpeg', 0.85), alt: '', style: { width: '100%', display: 'block' } }), capa),
        pinceles, poseBtn, txt, estilosBox,
        h('button.btn', { style: { background: 'var(--calima)', width: '100%', marginTop: '8px' }, onclick: async () => {
          const text = txt.value.trim();
          if (modo === 'libre' && !text) return toast('Escribe qué quieres cambiar.');
          if (modo === 'quitar' && !hay) return toast('Pinta primero lo que quieres quitar.');
          if (modo === 'pose' && !pose) return toast('Elige la imagen con la pose.');
          const c = document.createElement('canvas'); c.width = W; c.height = H; const kk = c.getContext('2d'); kk.drawImage(bmp, 0, 0, W, H);
          if (modo === 'quitar') kk.drawImage(capa, 0, 0, W, H);
          const src = await new Promise((ok) => c.toBlob(ok, 'image/jpeg', 0.95));
          sh.close();
          await editarGo({ modo, src, pose, text, W, H, it, estiloId });
        } }, 'Editar'));
      pon();
    });
  }
  async function editarGo({ modo, src, pose, text, W, H, it, estiloId }) {
    const q = qwenFiles(); const sello = Date.now().toString(36);
    const foto = !!(it.photo ?? it.ref) || !!pose;
    toast('Editando la imagen: un minuto o dos (más si la gráfica arranca en frío)…', 8000);
    try {
      const up = await uploadRef(src, `edit-${sello}.jpg`);
      const up2 = pose ? await uploadRef(await toJpeg(pose), `edit-${sello}-pose.jpg`) : null;
      const est = modo === 'estilo' ? EDIT_ESTILOS.find((x) => x[0] === estiloId) || EDIT_ESTILOS[0] : null;
      const la = est ? (est[0] === 'plano' ? lora(/QIE2511_image2rakugaki/i) : null) : EDIT_LORA[modo] ? lora(EDIT_LORA[modo]) : null;
      const es = modo === 'libre' && llmName();
      const guia = modo === 'libre' ? (es ? 'CALIMA_IMG' : text) + '. Keep everything else in the picture exactly the same.'
        : est ? (est[0] === 'plano' ? 'Convert a detailed image into a flat abstract style using large, smooth color areas. Remove all lines and details, letting shapes blend softly. Focus on color and light balance rather than form accuracy' : `Redraw this whole picture as ${est[2]}. Keep the same composition, the same people with the same faces, poses and clothes, and the same background elements.`)
        : EDIT_GUIA[modo];
      const img2 = up2 ? { image2: ['q_in2', 0] } : {};
      const g = {
        q_un: { class_type: 'UNETLoader', inputs: { unet_name: q.unet, weight_dtype: 'default' } },
        q_lo: { class_type: 'LoraLoaderModelOnly', inputs: { model: ['q_un', 0], lora_name: q.lora, strength_model: 1 } },
        ...(la ? { q_la: { class_type: 'LoraLoaderModelOnly', inputs: { model: ['q_lo', 0], lora_name: la, strength_model: 1 } } } : {}),
        q_ms: { class_type: 'ModelSamplingAuraFlow', inputs: { model: [la ? 'q_la' : 'q_lo', 0], shift: 3.1 } },
        q_cn: { class_type: 'CFGNorm', inputs: { model: ['q_ms', 0], strength: 1 } },
        q_te: { class_type: 'CLIPLoader', inputs: { clip_name: q.te, type: 'qwen_image' } },
        q_vae: { class_type: 'VAELoader', inputs: { vae_name: q.vae } },
        q_in1: { class_type: 'LoadImage', inputs: { image: up.image } },
        ...(up2 ? { q_in2: { class_type: 'LoadImage', inputs: { image: up2.image } } } : {}),
        q_pos: { class_type: 'TextEncodeQwenImageEditPlus', inputs: { clip: ['q_te', 0], vae: ['q_vae', 0], image1: ['q_in1', 0], ...img2, prompt: guia } },
        q_neg: { class_type: 'TextEncodeQwenImageEditPlus', inputs: { clip: ['q_te', 0], vae: ['q_vae', 0], image1: ['q_in1', 0], ...img2, prompt: '' } },
        q_posm: { class_type: 'FluxKontextMultiReferenceLatentMethod', inputs: { conditioning: ['q_pos', 0], reference_latents_method: 'index_timestep_zero' } },
        q_negm: { class_type: 'FluxKontextMultiReferenceLatentMethod', inputs: { conditioning: ['q_neg', 0], reference_latents_method: 'index_timestep_zero' } },
        q_lat: { class_type: 'EmptySD3LatentImage', inputs: { width: W, height: H, batch_size: 1 } },
        q_k: { class_type: 'KSampler', inputs: { model: ['q_cn', 0], seed: Math.floor(Math.random() * 2 ** 40), steps: 4, cfg: 1, sampler_name: 'euler', scheduler: 'simple', positive: ['q_posm', 0], negative: ['q_negm', 0], latent_image: ['q_lat', 0], denoise: 1 } },
        q_dec: { class_type: 'VAEDecode', inputs: { samples: ['q_k', 0], vae: ['q_vae', 0] } },
        q_sv: { class_type: 'SaveImage', inputs: { images: ['q_dec', 0], filename_prefix: 'calima/edit-' + sello } },
      };
      const out = await runJob({ op: 'prompt', workflow: g, images: [up.file, ...(up2 ? [up2.file] : [])],
        ...(modo === 'libre' ? { texto: { es: text, neg: '', mejorar: false, modo: 'tags', has_ref: foto, ...(es ? { llm: llmGraph({ llm: llmName(), prompt: 'x', maxLength: 300, seed: 1 }) } : {}) } } : {}) }, 15 * 60000);
      const img = (out.images || []).find((x) => /^image\//.test(x.mime));
      if (!img) throw new Error(out.detail?.message || 'La gráfica no devolvió la imagen.');
      const b = b64Blob(img.data, img.mime); const t = await makeThumb(b);
      const titulo = EDIT_MODOS.find((x) => x[0] === modo)[1];
      const item = { id: `edit-${sello}`, created: Date.now(), name: `edit-${sello}.png`, prompt: modo === 'libre' ? text : `${titulo}${est ? ' (' + est[1] + ')' : ''}: ${it.prompt || it.name || ''}`.slice(0, 300), styleName: 'Editada', mime: b.type || 'image/png', kind: 'image', thumb: t.thumb, pw: t.w, ph: t.h, photo: foto };
      await gallery.put(item, b); ctx.autosave?.([item]); ctx.onGallery?.();
      toast('Hecho: la imagen editada está en la galería.', 6000);
      return true;
    } catch (e) { toast(e.message || explain(e), 8000); return false; }
  }
  async function retocar(blob, it) {
    if (!ltxFiles() || !lora(/ic-lora-in-outpainting/i)) return toast('Para retocar hace falta LTX y su LoRA de retoque en el volumen. Actualiza la lista de modelos en Ajustes.', 7000);
    const v = document.createElement('video'); v.muted = true; v.playsInline = true; v.src = URL.createObjectURL(blob);
    try { await new Promise((ok, ko) => { v.onloadeddata = ok; v.onerror = ko; setTimeout(ko, 9000); }); } catch { return toast('No pude abrir ese vídeo.'); }
    v.currentTime = Math.min(1, (v.duration || 2) / 2);
    await new Promise((ok) => { v.onseeked = ok; setTimeout(ok, 3000); });
    const vw = v.videoWidth; const vh = v.videoHeight;
    const cw = 640; const ch = Math.round(cw * vh / vw);
    const fondo = document.createElement('canvas'); fondo.width = cw; fondo.height = ch; fondo.getContext('2d').drawImage(v, 0, 0, cw, ch);
    URL.revokeObjectURL(v.src);
    ctx.sheet('Retocar una zona', (sh) => {
      let grosor = 46; let pintando = false; let ult = null; let hay = false;
      const capa = h('canvas', { width: cw, height: ch, style: { position: 'absolute', inset: 0, width: '100%', height: '100%', touchAction: 'none', cursor: 'crosshair' } });
      const k = capa.getContext('2d');
      const pos = (e) => { const r = capa.getBoundingClientRect(); return [(e.clientX - r.left) * cw / r.width, (e.clientY - r.top) * ch / r.height]; };
      const traza = (a, b) => { k.strokeStyle = 'rgba(255, 112, 67, 0.6)'; k.lineWidth = grosor; k.lineCap = 'round'; k.lineJoin = 'round'; k.globalCompositeOperation = 'source-over'; k.beginPath(); k.moveTo(a[0], a[1]); k.lineTo(b[0], b[1]); k.stroke(); hay = true; };
      capa.onpointerdown = (e) => { e.preventDefault(); capa.setPointerCapture(e.pointerId); pintando = true; ult = pos(e); traza(ult, [ult[0] + 0.1, ult[1] + 0.1]); };
      capa.onpointermove = (e) => { if (!pintando) return; const p = pos(e); traza(ult, p); ult = p; };
      capa.onpointerup = capa.onpointercancel = () => { pintando = false; };
      const txt = h('textarea.inp', { placeholder: 'Qué quieres que haya en la zona pintada: «una chaqueta de cuero roja», «el cielo lleno de estrellas», «sin el coche, solo la calle vacía»…', style: { minHeight: '80px' } });
      sh.body.append(
        h('p.note', 'Pinta con el dedo lo que quieres cambiar. Lo demás del vídeo se queda igual. La zona pintada se aplica a todo el clip, así que funciona mejor si lo que cambias no se mueve mucho de sitio.'),
        h('div', { style: { position: 'relative', borderRadius: '12px', overflow: 'hidden', lineHeight: 0 } }, h('img', { src: fondo.toDataURL('image/jpeg', 0.85), alt: '', style: { width: '100%', display: 'block' } }), capa),
        h('div', { style: { display: 'flex', gap: '8px', alignItems: 'center', margin: '8px 0' } },
          h('div.seg', { style: { flex: 1 } }, [[22, 'Fino'], [46, 'Medio'], [90, 'Gordo']].map(([g, t]) => h('button', { class: g === grosor ? 'on' : '', onclick: (e) => { grosor = g; [...e.currentTarget.parentNode.children].forEach((b) => b.classList.toggle('on', b === e.currentTarget)); } }, t))),
          h('button.link', { onclick: () => { k.clearRect(0, 0, cw, ch); hay = false; } }, 'Borrar')),
        txt,
        h('button.btn', { style: { background: 'var(--calima)', width: '100%' }, onclick: async () => {
          const text = txt.value.trim();
          if (!hay) return toast('Pinta primero la zona que quieres cambiar.');
          if (!text) return toast('Escribe qué quieres que aparezca ahí.');
          const m = document.createElement('canvas'); m.width = cw; m.height = ch;
          const mk = m.getContext('2d'); mk.fillStyle = '#000'; mk.fillRect(0, 0, cw, ch);
          const src = k.getImageData(0, 0, cw, ch); const dst = mk.getImageData(0, 0, cw, ch);
          for (let i = 0; i < src.data.length; i += 4) if (src.data[i + 3] > 8) { dst.data[i] = dst.data[i + 1] = dst.data[i + 2] = 255; }
          mk.putImageData(dst, 0, 0);
          const mascara = await new Promise((ok) => m.toBlob(ok, 'image/png'));
          sh.close();
          mode = 'suelto'; store.set('videoMode', mode); show();
          await retoqueGo(blob, mascara, text, vw, vh);
        } }, 'Retocar el vídeo'));
    });
  }
  async function retoqueGo(blob, mascara, text, vw, vh) {
    const sello = Date.now().toString(36); const pid = 'sueltos';
    const origen = `retoque-src-${sello}.mp4`; const salida = `retoque-${sello}.mp4`;
    sBusy = 'Subiendo el vídeo'; paint();
    try {
      await putFile(blob, origen, pid, 'el vídeo');
      const up = await uploadRef(mascara, `mascara-${sello}.png`);
      const vertical = vh > vw * 1.15; const cuadrado = !vertical && vw < vh * 1.15;
      const g = JSON.parse(JSON.stringify(ltxFxGraph(LTX_RETOQUE, { files: ltxFiles(), lora: lora(/ic-lora-in-outpainting/i), vertical, cuadrado }))
        .replace('CALIMA_VID', `rt-${sello}.mp4`).replace('CALIMA_TAG', `rt-${sello}`).replace('CALIMA_MASK', up.image));
      const input = { op: 'prompt', workflow: g, timeout: 1500, copias: [{ pid, name: origen, as: `rt-${sello}.mp4` }], images: [up.file], save: { pid, name: salida }, solo_guardar: true };
      const llm = llmName();
      if (llm) input.texto = { es: text, neg: '', mejorar: false, modo: 'nl', has_ref: false, llm: llmGraph({ llm, prompt: 'x', maxLength: 300, seed: 1 }) };
      else for (const n of Object.values(g)) for (const [k, v] of Object.entries(n.inputs || {})) if (typeof v === 'string') n.inputs[k] = v.replace('CALIMA_IMG', text).replace('CALIMA_NEG', '');
      sBusy = 'Rehaciendo la zona pintada: unos 4 minutos'; paint();
      const out = await runJob(input, 40 * 60000);
      if (out.error) throw new Error(out.detail?.message || 'La gráfica devolvió un error');
      if (!out.saved) throw new Error('La gráfica no devolvió el vídeo retocado.');
      sBusy = 'Trayendo el vídeo'; paint();
      await fetchFinal({ name: salida, size: 2e9 }, pid, { name: 'retoque', prompt: 'Retoque: ' + text });
      runJob({ op: 'rm', pid, name: origen }).catch(() => {});
    } catch (e) { toast(e.message || explain(e), 8000); }
    sBusy = ''; busy = ''; paint();
  }

  // ------------------------------------------------------------------ mejorar un vídeo tuyo: restaurar metraje viejo o subirle detalle, entero, a trozos de 5 segundos
  let sVid = null;
  async function mejoraGo() {
    if (!sVid) return toast('Elige primero el vídeo.');
    const modo = ['refine', 'foley', 'recrea', 'cq', 'maqueta'].includes(L.mejModo) ? L.mejModo : 'restore';
    const lr = lora(modo === 'restore' ? /ic-lora-restore/i : modo === 'foley' ? /lora-foley/i : modo === 'recrea' ? /ic-lora-union-control/i : modo === 'cq' ? /CQ-enhancer-lora-V2/i : modo === 'maqueta' ? /ic-lora-layout-to-render/i : /ic-lora-refine-details/i);
    if ((modo === 'recrea' || modo === 'maqueta') && !(L.mejDesc || '').trim()) return toast(modo === 'maqueta' ? 'Escribe cómo se ve el plano terminado.' : 'Escribe cómo quieres que se vea el vídeo nuevo.');
    if (!ltxFiles() || !lr) return toast('Falta LTX o su LoRA en el volumen. Actualiza la lista de modelos en Ajustes.', 7000);
    const sello = Date.now().toString(36); const pid = 'sueltos'; const name = `mio-${sello}.mp4`;
    let g; let aspecto = null;
    if (modo === 'recrea') {
      const dim = await new Promise((ok) => { const v = document.createElement('video'); v.preload = 'metadata'; v.onloadedmetadata = () => { ok([v.videoWidth, v.videoHeight]); URL.revokeObjectURL(v.src); }; v.onerror = () => ok([16, 9]); v.src = URL.createObjectURL(sVid); setTimeout(() => ok([16, 9]), 8000); });
      const r = dim[0] / dim[1];
      g = ltxFxGraph({ pos: 'CALIMA_DESC', neg: 'outlines, line drawing, sketch, edge map, black background', canny: true, w: 1024, h: 576 },      // este LoRA trabaja con la referencia a la mitad: el tamaño tiene que ser múltiplo de 64
        { files: ltxFiles(), lora: lr, vertical: r < 0.8, cuadrado: r >= 0.8 && r <= 1.25 });
    } else if (modo === 'maqueta') {      // Layout to Render: una animación gris (Blender, Godot, Unreal…) pasa a plano terminado con la misma cámara y posiciones
      const dim = await new Promise((ok) => { const v = document.createElement('video'); v.preload = 'metadata'; v.onloadedmetadata = () => { ok([v.videoWidth, v.videoHeight]); URL.revokeObjectURL(v.src); }; v.onerror = () => ok([16, 9]); v.src = URL.createObjectURL(sVid); setTimeout(() => ok([16, 9]), 8000); });
      const r = dim[0] / dim[1];
      aspecto = aspectoGraph(r < 0.8, r >= 0.8 && r <= 1.25);      // sin Qwen Edit en el volumen, el aspecto sale solo del texto
      g = ltxFxGraph({ pos: 'CALIMA_DESC', neg: 'grey clay render, untextured, flat shading, blockout, low poly, viewport, wireframe, worst quality, blurry, distorted', w: 1024, h: 576, look: !!aspecto },      // múltiplos de 64, como pide el LoRA
        { files: ltxFiles(), lora: lr, vertical: r < 0.8, cuadrado: r >= 0.8 && r <= 1.25 });
    } else if (modo === 'cq') {      // CQ Enhancer: restaura y afina vídeos viejos, pequeños o borrosos; no necesita texto
      const dim = await new Promise((ok) => { const v = document.createElement('video'); v.preload = 'metadata'; v.onloadedmetadata = () => { ok([v.videoWidth, v.videoHeight]); URL.revokeObjectURL(v.src); }; v.onerror = () => ok([16, 9]); v.src = URL.createObjectURL(sVid); setTimeout(() => ok([16, 9]), 8000); });
      const r = dim[0] / dim[1];
      g = ltxFxGraph({ pos: '', neg: '', w: 1280, h: 704 }, { files: ltxFiles(), lora: lr, vertical: r < 0.8, cuadrado: r >= 0.8 && r <= 1.25 });
    } else g = modo === 'foley' ? ltxFoleyGraph({ files: ltxFiles(), lora: lr }) : ltxRefineGraph({ files: ltxFiles(), lora: lr, salida: 'FullHD' });
    if (modo === 'restore') {      // lo que pide la ficha del LoRA: baldosa de 960×544, describir la escena y prohibir los defectos
      g.r_ts.inputs.tile_size = 'qHD';
      g.r_pos.inputs.text = 'CALIMA_DESC. A clean, sharp, natural colour, high-resolution modern capture of the same shot, steady exposure, no damage.';
      g.r_neg.inputs.text = 'blocky compression, banding, mosquito noise, ringing, blurry, smeared, ghosting, low resolution, scratches, dirt, flicker';
    }
    sBusy = 'Subiendo el vídeo'; paint();
    try {
      await putFile(sVid, name, pid, 'el vídeo');
      sBusy = modo === 'maqueta' ? 'Pasando la maqueta a película: unos 3 minutos por cada 5 segundos' : modo === 'cq' ? 'Mejorando la calidad: unos 2 minutos por cada 5 segundos de vídeo' : modo === 'recrea' ? 'Recreando el vídeo: unos 3 minutos por cada 5 segundos' : modo === 'restore' ? 'Restaurando: unos 12 minutos por cada 5 segundos de vídeo' : modo === 'foley' ? 'Poniéndole sonido: unos 2 minutos por cada 5 segundos de vídeo' : 'Subiendo el detalle: unos 10 minutos por cada 5 segundos de vídeo'; paint();
      let out = null;
      for (let intento = 0; intento < 6 && !out?.saved; intento++) {      // si la gráfica corta el trabajo, se relanza y sigue por el trozo que tocaba
        try { out = await runJob({ op: 'mejora', pid, name, id: modo === 'restore' ? 'rest' : modo === 'foley' ? 'son' : modo === 'recrea' ? 'rec' : modo === 'cq' ? 'cq' : modo === 'maqueta' ? 'maq' : 'ref', wf: g, aspecto, desc: (L.mejDesc || '').trim(), trozos: modo === 'foley' ? 12 : 6, audio_nuevo: modo === 'foley' }, 3 * 3600000); }
        catch (e) { if (intento === 5) throw e; }
        if (out?.error && out.error !== 'ia') throw new Error(out.detail?.message || 'La gráfica devolvió un error');
        if (out?.error === 'ia' && intento >= 2) throw new Error(out.detail?.message || 'No salió');
      }
      if (!out?.saved) throw new Error('La gráfica no devolvió el vídeo.');
      sBusy = 'Trayendo el vídeo'; paint();
      await fetchFinal({ name: out.saved, size: out.size || 2e9 }, pid, { name: (sVid.name || 'video').replace(/\.\w+$/, '') + (modo === 'restore' ? '-restaurado' : modo === 'foley' ? '-sonido' : modo === 'recrea' ? '-recreado' : '-detalle'), prompt: (modo === 'restore' ? 'Restaurado: ' : modo === 'foley' ? 'Con efectos de sonido: ' : modo === 'recrea' ? 'Recreado: ' : 'Más detalle: ') + (sVid.name || 'vídeo') });
      if (out.recortado) toast(`Hecho solo el principio (${out.segundos} s): de momento hay un tope por vídeo.`, 9000);
      runJob({ op: 'rm', pid, name }).catch(() => {});
      sVid = null;
    } catch (e) { toast(e.message || explain(e), 9000); }
    sBusy = ''; busy = ''; paint();
  }
  async function bajaAlfa(nombre, size, mime) {
    sBusy = 'Bajando ' + nombre; paint();
    try { const b = await getFile(nombre, size, sAlfa.pid); await saveFiles([new File([b], nombre, { type: mime })]); } catch (e) { toast(e.message || explain(e), 7000); }
    sBusy = ''; busy = ''; paint();
  }
  function paintSuelto(body) {
    const working = !!sBusy;
    const con = !!ltxFiles();
    const libre = con && store.get('ltxLibre', false) && store.get('adultos', false) && ltxLibreFiles();
    const imgIn = h('input', { type: 'file', accept: 'image/*', hidden: true, onchange: () => { if (imgIn.files[0]) { if (sImg) URL.revokeObjectURL(sImg.url); sImg = { blob: imgIn.files[0], url: URL.createObjectURL(imgIn.files[0]) }; sTracks = []; paint(); } } });
    const finIn = h('input', { type: 'file', accept: 'image/*', hidden: true, onchange: () => { if (finIn.files[0]) { if (sFin) URL.revokeObjectURL(sFin.url); sFin = { blob: finIn.files[0], url: URL.createObjectURL(finIn.files[0]) }; paint(); } } });
    const vidIn = h('input', { type: 'file', accept: 'video/*', hidden: true, onchange: () => { if (vidIn.files[0]) { sVid = vidIn.files[0]; paint(); } } });
    const ta = h('textarea.inp', { id: 'sueltoTxt', placeholder: sImg ? 'Qué pasa en el vídeo: «gira la cabeza y sonríe, la cámara se acerca despacio»…' : 'Describe la escena y lo que ocurre: «un coche antiguo cruza un barranco al amanecer, levantando polvo, cámara siguiéndolo de lado»…',
      value: L.texto || '', style: { minHeight: '110px' }, disabled: working, oninput: (e) => { L.texto = e.target.value; saveS(); } });
    body.replaceChildren(imgIn, finIn, vidIn,
      h('p.note', 'Un clip de 5 segundos a partir de un texto o de una imagen tuya. Sin canción ni guion: para escenas, pruebas, bucles o material para tus montajes.'),
      ta, h('div', { style: { display: 'flex', gap: '8px', margin: '8px 0' } }, micBtn(() => $('#sueltoTxt'))),
      h('button.row', { disabled: working, onclick: () => (sImg ? (URL.revokeObjectURL(sImg.url), sImg = null, sTracks = [], paint()) : imgIn.click()) },
        sImg ? h('img', { src: sImg.url, alt: '', style: { width: '64px', height: '64px', objectFit: 'cover', borderRadius: '10px', marginRight: '12px' } }) : null,
        h('span', sImg ? 'Se anima esta imagen' : 'Partir de una imagen (opcional)', h('small', sImg ? (sImg.clean ? 'Creada en Calima: se anima tal cual, sea del tipo que sea. Toca para quitarla.' : 'Subida desde el dispositivo: con fotos de personas reales no se hace contenido sexual. Toca para quitarla.') : 'Si no pones ninguna, la imagen se crea a partir del texto y luego se anima.')), h('em', sImg ? 'Quitar' : 'Elegir')),
      sImg && con && lora(/ic-lora-motion-track/i) ? h('button.row', { disabled: working, onclick: dibujaMov }, h('span', 'Dibujar el movimiento', h('small', sTracks.length ? `${sTracks.length} ${sTracks.length === 1 ? 'línea dibujada' : 'líneas dibujadas'}: lo que haya debajo las sigue. Con esto el clip sale a 576p y sin imagen final.` : 'Arrastra el dedo sobre la imagen para decir por dónde se mueve cada cosa.')), h('em', sTracks.length ? 'Cambiar' : 'Dibujar')) : null,
      sImg && con ? h('button.row', { disabled: working, onclick: () => (sFin ? (URL.revokeObjectURL(sFin.url), sFin = null, paint()) : finIn.click()) },
        sFin ? h('img', { src: sFin.url, alt: '', style: { width: '64px', height: '64px', objectFit: 'cover', borderRadius: '10px', marginRight: '12px' } }) : null,
        h('span', sFin ? 'El vídeo acaba en esta imagen' : 'Imagen final (opcional)', h('small', sFin ? 'La IA inventa el camino entre la primera y la última. Toca para quitarla.' : 'Primer y último fotograma: para transiciones, transformaciones o un antes y después.')), h('em', sFin ? 'Quitar' : 'Elegir')) : null,
      h('h3', 'Formato'),
      h('div.seg', ['16:9', '9:16', '1:1'].map((x) => h('button', { class: x === L.ratio ? 'on' : '', disabled: working, onclick: () => { L.ratio = x; saveS(); paint(); } }, { '16:9': 'Horizontal', '9:16': 'Vertical', '1:1': 'Cuadrado' }[x]))),
      h('button.row', { disabled: working, onclick: () => { L.mejorar = L.mejorar === false; saveS(); paint(); } }, h('span', 'Que la IA mejore lo que escribo', h('small', 'Lo traduce al inglés y lo convierte en una descripción de cine. Apágalo para que se use tal cual.')), h('em', L.mejorar === false ? 'No' : 'Sí')),
      con && store.get('adultos', false) && ltxLibreFiles() ? h('button.row', { disabled: working, onclick: () => { store.set('ltxLibre', !store.get('ltxLibre', false)); paint(); } }, h('span', 'LTX sin censura', h('small', 'Activado: se rueda con la versión sin censura de LTX.')), h('em', { style: libre ? { color: 'var(--calima)', fontWeight: 700 } : null }, libre ? 'ACTIVADO' : 'Desactivado')) : null,
      conAlfa() ? h('button.row', { disabled: working, onclick: () => { L.alfa = !L.alfa; saveS(); paint(); } }, h('span', 'Fondo transparente (para juegos)', h('small', 'Además del vídeo, recorta al sujeto y te deja una hoja de sprites PNG, los fotogramas sueltos y un WebM con transparencia. Suma unos 3 minutos.')), h('em', { style: L.alfa ? { color: 'var(--calima)', fontWeight: 700 } : null }, L.alfa ? 'Sí' : 'No')) : null,
      L.alfa && conAlfa() ? [
        h('button.row', { disabled: working, onclick: () => { L.cenital = L.cenital === false; saveS(); paint(); } }, h('span', 'Vista cenital', h('small', 'Visto desde arriba, como en tus juegos. Solo afecta cuando la imagen se crea desde el texto.')), h('em', L.cenital === false ? 'No' : 'Sí')),
        h('div.row', h('span', 'Tamaño de cada sprite'), h('select', { disabled: working, 'aria-label': 'Alto del sprite', onchange: (e) => { L.alfaAlto = Number(e.target.value); saveS(); } }, [[128, '128 px'], [256, '256 px'], [384, '384 px'], [512, '512 px']].map(([v, t]) => h('option', { value: v, selected: v === (L.alfaAlto || 384) }, t)))),
        h('div.row', h('span', 'Fotogramas por segundo'), h('select', { disabled: working, 'aria-label': 'Fotogramas por segundo', onchange: (e) => { L.alfaFps = Number(e.target.value); saveS(); } }, [[8, '8 (retro)'], [12, '12'], [24, '24 (suave)']].map(([v, t]) => h('option', { value: v, selected: v === (L.alfaFps || 12) }, t)))),
      ] : null,
      sAlfa && !working ? h('div.vivo.hecho', h('div.vivo-h', h('strong', 'Sprites listos')),
        h('div.paso.ok', h('i', '✓'), h('div', h('span', `Hoja de ${sAlfa.cols}×${sAlfa.rows} en la galería: ${sAlfa.frames} fotogramas de ${sAlfa.fw}×${sAlfa.fh} a ${sAlfa.fps} fps`))),
        h('div', { style: { display: 'flex', gap: '8px', flexWrap: 'wrap' } },
          h('button.btn.ghost', { style: { flex: 1 }, onclick: () => bajaAlfa(sAlfa.zip, sAlfa.zip_size, 'application/zip') }, 'Bajar los PNG (zip)'),
          sAlfa.webm ? h('button.btn.ghost', { style: { flex: 1 }, onclick: () => bajaAlfa(sAlfa.webm, sAlfa.webm_size, 'video/webm') }, 'Bajar WebM con alfa') : null)) : null,
      h('p.note', con ? `Se rueda con LTX-2.5${libre ? ' sin censura' : ''}, a 720p y con sonido.` : 'Se rueda con Wan 2.2 (LTX no está disponible).'),
      working ? h('div.vivo', h('div.vivo-h', h('i.pulso'), h('strong', sBusy)), h('p.note', 'Puedes dejar la app abierta en segundo plano; al acabar aparece en la galería.'))
        : h('button.btn', { style: { background: 'var(--calima)', width: '100%', margin: '10px 0 0' }, onclick: sueltoGo }, sImg ? 'Animar la imagen' : 'Crear el vídeo'),
      con && (lora(/ic-lora-restore/i) || lora(/ic-lora-refine-details/i) || lora(/lora-foley/i) || lora(/ic-lora-union-control/i)) ? [
        h('h3', 'Mejorar un vídeo tuyo'),
        h('p.note', 'Para metraje viejo, grabaciones malas o vídeos pequeños: la IA lo rehace en Full HD plano a plano. Tarda (unos 12 minutos de gráfica por cada 5 segundos) y de momento hace como mucho los primeros 30 segundos.'),
        h('button.row', { disabled: working, onclick: () => vidIn.click() }, h('span', sVid ? sVid.name : 'Elegir el vídeo', h('small', sVid ? `${(sVid.size / 1e6).toFixed(1)} MB` : 'Del móvil o del ordenador.')), h('em', sVid ? 'Cambiar' : 'Elegir')),
        h('div.seg', [['cq', 'Mejorar calidad'], ['restore', 'Restaurar'], ['refine', 'Más detalle'], ['foley', 'Ponerle sonido'], ['recrea', 'Recrear'], ['maqueta', 'De maqueta a película']].filter(([k]) => lora(k === 'restore' ? /ic-lora-restore/i : k === 'foley' ? /lora-foley/i : k === 'recrea' ? /ic-lora-union-control/i : k === 'cq' ? /CQ-enhancer-lora-V2/i : k === 'maqueta' ? /ic-lora-layout-to-render/i : /ic-lora-refine-details/i)).map(([k, t]) => h('button', { class: (L.mejModo || 'restore') === k ? 'on' : '', disabled: working, onclick: () => { L.mejModo = k; saveS(); paint(); } }, t))),
        h('p.note', L.mejModo === 'recrea' ? 'Recrear: del vídeo se copian solo las formas y el movimiento, y la IA pinta encima lo que escribas. Para convertir una grabación tuya en otra cosa: tú andando por casa pasa a ser un astronauta en una nave. Sale a 576p, unos 3 minutos de gráfica por cada 5 segundos.' : (L.mejModo || 'restore') === 'restore' ? 'Restaurar: quita compresión, rayas, parpadeo y tonos sepia, y da color y nitidez. Para cine viejo, VHS o vídeos de internet.' : L.mejModo === 'foley' ? 'Ponerle sonido: para vídeo mudo. La IA mira la imagen y le pone efectos de sonido sincronizados, sin música ni voces. Hasta un minuto de vídeo, a unos 2 minutos de gráfica por cada 5 segundos. La imagen no se toca.' : 'Más detalle: para vídeo que ya está limpio pero se ve blando o pequeño.'),
        L.mejModo === 'maqueta' ? h('p.note', 'Para tus animaciones en gris de Blender, Godot o Unreal (un bloqueo con formas simples vale): mantiene la cámara y dónde está cada cosa, y lo convierte en un plano de película con el aspecto que describas. Primero Qwen Edit pinta el primer fotograma ya terminado y LTX sigue desde ahí. Mejor a 24 fps.') : null,
        L.mejModo === 'cq' ? h('p.note', 'CQ Enhancer: limpia y afina vídeos viejos, pequeños o borrosos (grabaciones antiguas, clips de otras IA) sin cambiar lo que pasa. No hace falta escribir nada. Es el más rápido.') : null,
        !['refine', 'cq'].includes(L.mejModo || 'restore') ? h('textarea.inp', { placeholder: L.mejModo === 'maqueta' ? 'Cómo se ve el plano terminado, mejor en inglés y sin decir «3D», «maqueta» ni «clay»: quién o qué sale, materiales, luz y época. «A knight in rusty armor crossing a misty stone bridge at dusk, torchlight, cinematic».' : L.mejModo === 'recrea' ? 'Cómo se ve el vídeo nuevo, mejor en inglés: quién sale, dónde, con qué luz y en qué estilo. «An astronaut in a white suit walking through a spaceship corridor, blue neon light, cinematic».' : L.mejModo === 'foley' ? 'Qué se oye, mejor en inglés: «footsteps on gravel, a door slams, distant traffic». Si lo dejas vacío, la IA se guía solo por la imagen.' : 'Describe la escena, mejor en inglés: época, sitio, luz, quién sale y de qué color son las cosas. La IA colorea y reconstruye a partir de esto.', value: L.mejDesc || '', style: { minHeight: '70px' }, disabled: working, oninput: (e) => { L.mejDesc = e.target.value; saveS(); } }) : null,
        h('button.btn', { disabled: working || !sVid, style: { width: '100%' }, onclick: mejoraGo }, L.mejModo === 'maqueta' ? 'Pasar a película' : L.mejModo === 'cq' ? 'Mejorar la calidad' : L.mejModo === 'recrea' ? 'Recrear el vídeo' : (L.mejModo || 'restore') === 'restore' ? 'Restaurar el vídeo' : L.mejModo === 'foley' ? 'Ponerle sonido' : 'Subirle el detalle'),
      ] : null);
  }

  function paintPod(body) {
    const working = !!busy || podFollowing;
    const sel = (opts, value, set) => h('select', { disabled: working, 'aria-label': 'Elegir', onchange: (e) => { set(e.target.value); saveP(); paint(); } }, opts.map(([v, t]) => h('option', { value: v, selected: String(v) === String(value) }, t)));
    const seg = (list, value, set, label) => h('div.seg', list.map((x) => h('button', { class: x === value ? 'on' : '', disabled: working, onclick: () => { set(x); saveP(); paint(); } }, label(x))));
    const audIn = h('input', { type: 'file', accept: 'audio/*,video/mp4', hidden: true, onchange: () => {
      const file = audIn.files[0]; if (!file) return;
      const url = URL.createObjectURL(file); const a = new Audio(); a.preload = 'metadata';
      a.onloadedmetadata = () => { podAudio = file; P.audio = { name: file.name, duration: Math.round(a.duration * 10) / 10, uploaded: false }; P.start = 0; P.final = null; P.id = blankPod().id; if (P.foto) P.foto.uploaded = false; URL.revokeObjectURL(url); saveP(); paint(); };
      a.onerror = () => { URL.revokeObjectURL(url); toast('No pude leer ese audio. Prueba con MP3, M4A o WAV.', 5000); };
      a.src = url;
    } });
    const fotoIn = h('input', { type: 'file', accept: 'image/*', hidden: true, onchange: async () => {
      if (!fotoIn.files[0]) return;
      const [w, hh] = SIZES[P.ratio] || SIZES['16:9'];
      podFoto = await fitImage(fotoIn.files[0], w * 2, hh * 2);
      if (podThumb) URL.revokeObjectURL(podThumb);
      podThumb = URL.createObjectURL(podFoto);
      P.foto = { name: fotoIn.files[0].name, uploaded: false }; P.final = null; P.ver = 0; saveP(); paint();
    } });
    const n = podCount();
    body.replaceChildren(
      audIn, fotoIn,
      h('input.inp', { type: 'text', placeholder: 'Nombre del proyecto', value: P.nombre || '', 'aria-label': 'Nombre del proyecto', oninput: (e) => { P.nombre = e.target.value; saveP(); } }),
      h('p.note', 'Sube el audio de tu podcast y la imagen de quien lo presenta. Sale un vídeo de esa persona hablando, con los labios sincronizados con la voz.'),
      h('h3', 'Audio'),
      h('button.row', { disabled: working, onclick: () => audIn.click() }, h('span', P.audio ? P.audio.name : 'Subir el audio', h('small', P.audio ? `${fmtTime(P.audio.duration)}${podAudio || P.audio.uploaded ? '' : ' · hay que volver a elegirlo'}` : 'MP3, M4A o WAV. Mejor solo voz, sin música de fondo.')), h('em', P.audio ? 'Cambiar' : 'Elegir')),
      h('h3', 'Quién habla'),
      podThumb ? h('img', { src: podThumb, alt: '', style: { width: '100%', maxHeight: '240px', objectFit: 'contain', borderRadius: '12px' } }) : null,
      h('button.row', { disabled: working, onclick: () => fotoIn.click() }, h('span', P.foto ? P.foto.name : 'Subir la imagen', h('small', 'De cintura para arriba, mirando a cámara y con la cara bien visible. Se recorta al formato elegido.')), h('em', P.foto ? 'Cambiar' : 'Elegir')),
      h('button.row', { disabled: working, onclick: () => { P.mine = !P.mine; saveP(); paint(); } }, h('span', 'La imagen es mía o tengo permiso', h('small', 'Un personaje creado por ti, tú mismo o alguien que te ha dado permiso para ponerle voz.')), h('em', P.mine ? 'Sí' : 'No')),
      h('textarea.inp', { placeholder: 'Cómo es la escena (opcional): estudio con micrófono, sentada en un sofá, gesticula mucho, sonríe…', value: P.texto, oninput: (e) => { P.texto = e.target.value; saveP(); } }),
      h('p.note', 'Con una imagen subida no se generan desnudos ni contenido sexual.'),
      h('h3', 'Duración'),
      seg(['full', 'custom'], P.span, (v) => { P.span = v; }, (v) => ({ full: 'Audio entero', custom: 'Un trozo' }[v])),
      P.span === 'custom' ? [h('div.row', h('span', 'Segundos'), h('input', { type: 'number', min: 5, max: 3600, value: P.custom, 'aria-label': 'Segundos', oninput: (e) => { P.custom = Number(e.target.value) || 60; saveP(); }, onchange: paint })),
        h('div.row', h('span', 'Empieza en el segundo'), h('input', { type: 'number', min: 0, value: P.start, 'aria-label': 'Segundo de inicio', oninput: (e) => { P.start = Math.max(0, Number(e.target.value) || 0); saveP(); }, onchange: paint }))] : null,
      h('p.note', `${fmtTime(podDur())} de vídeo en ${n} tramos: ${podEstimate(n)}. Prueba primero con un trozo de 30 segundos.`),
      h('h3', 'Formato'), seg(['16:9', '9:16', '1:1'], P.ratio, (v) => { P.ratio = v; if (P.foto) { P.foto = null; podFoto = null; podThumb = null; } }, (v) => ({ '16:9': 'Horizontal', '9:16': 'Vertical', '1:1': 'Cuadrado' }[v])),
      h('h3', 'Montaje'),
      h('button.row', { disabled: working, onclick: () => { P.cams = !P.cams; saveP(); paint(); } }, h('span', 'Cambios de cámara', h('small', 'Alterna plano general y primeros planos cada diez o quince segundos')), h('em', P.cams ? 'Sí' : 'No')),
      h('div.row', h('span', 'Efecto'), sel(FX, P.fx, (v) => { P.fx = v; })),
      h('div.row', h('span', 'Calidad'), sel(QUAL, P.q, (v) => { P.q = Number(v); })),
      h('button.row', { disabled: working, onclick: () => { P.smooth = !P.smooth; saveP(); paint(); } }, h('span', 'Movimiento fluido con IA (RIFE)', h('small', 'El montaje tarda algo más')), h('em', P.smooth ? 'Sí' : 'No')),
      podFollowing || podProg ? h('div.card', { style: { margin: '12px 0', padding: '14px', borderRadius: '14px', background: 'var(--picon)' } },
        h('strong', podProg?.msg || busy || 'En marcha'),
        h('div', { style: { height: '6px', borderRadius: '3px', background: 'var(--linea)', margin: '10px 0 8px', overflow: 'hidden' } },
          h('div', { style: { height: '100%', width: `${podProg?.total ? Math.round((podProg.hechos / podProg.total) * 100) : 3}%`, background: 'var(--calima)', transition: 'width .6s' } })),
        h('p.note', podProg?.total ? `${podProg.hechos} de ${podProg.total} tramos.` : ''),
        h('p.note', 'Trabaja sola en RunPod: puedes bloquear el móvil o cerrar la app y volver luego.'),
        P.job ? h('button.btn.ghost', { onclick: async () => { try { await rp('/cancel/' + P.job, {}, 20000); toast('Parando. Lo hecho se queda guardado.'); } catch (e) { toast(e.message || explain(e), 6000); } } }, 'Parar') : null) : [
        h('button.btn', { disabled: working, style: { background: 'var(--calima)', marginTop: '10px' }, onclick: () => podGo(false) }, P.final ? 'Hacer otro desde cero' : 'Hacer el vídeo del podcast'),
        P.ver && !P.final ? h('button.btn', { disabled: working, onclick: () => podGo(true) }, 'Continuar el que quedó a medias') : null,
        P.final ? h('p.note', `Montado con ${P.final.clips} tramos. Está en la galería.`) : null],
      busy ? h('p.note', { style: { color: 'var(--calima)' } }, busy) : null,
      h('button.btn.ghost', { disabled: working, onclick: stored }, 'Vídeos guardados en RunPod'),
      h('button.btn.ghost', { disabled: working, onclick: async () => { if (!confirm('¿Borrar este podcast de RunPod? El vídeo que ya bajaste se queda en la galería.')) return; try { await runJob({ op: 'rm', pid: P.id }); toast('Borrado de RunPod.'); } catch (e) { toast(e.message || explain(e), 6000); } P = blankPod(); podAudio = null; podFoto = null; podThumb = null; saveP(); paint(); } }, 'Borrar de RunPod y empezar otro'),
    );
  }

  function paint() {
    pinta();
    const body = $('#videoBody');
    if (!body || ctx.view() !== 'video' || mode !== 'clip') return;
    const y = body.scrollTop;
    plegar(body, 'clip', ['Canción', 'Duración', 'De qué va', 'Revisión antes de montar', ...(D.shots.length ? ['Paso a paso', 'Planos'] : [])], {
      Estilo: D.auto?.look ? 'Lo elige la IA' : D.look, Formato: ({ '16:9': 'Horizontal', '9:16': 'Vertical', '1:1': 'Cuadrado' })[D.ratio] || '', 'Motor de vídeo': D.motor === 'ltx' ? 'LTX' : 'Wan',
      Protagonistas: D.chars.length ? String(D.chars.length) : '', 'Tipo de videoclip': D.auto?.kind ? 'Lo elige la IA' : (KINDS.find((k) => k.id === D.kind) || {}).name || '' });
    body.scrollTop = y;
  }
  function pinta() {
    if (ctx.view() !== 'video') return;
    const body = $('#videoBody');
    if (!body) return;
    if (mode === 'podcast') return paintPod(body);
    if (mode === 'suelto') return paintSuelto(body);
    if (mode === 'auto') return paintAuto(body);
    if (TIPOS[mode]) return historias.paint(body, mode);
    const working = !!busy || running > 0 || piloting;
    const m = imgModel();
    const seg = (list, value, set, label = (x) => x) => h('div.seg', list.map((x) => h('button', { class: x === value ? 'on' : '', disabled: working, onclick: () => { set(x); save(); paint(); } }, label(x))));
    const sel = (opts, value, set) => h('select', { disabled: working, 'aria-label': 'Elegir', onchange: (e) => { set(e.target.value); save(); paint(); } }, opts.map(([v, t]) => h('option', { value: v, selected: String(v) === String(value) }, t)));
    const songIn = h('input', { type: 'file', accept: 'audio/*', hidden: true, onchange: () => pickSong(songIn.files[0]) });
    const charIn = h('input', { type: 'file', accept: 'image/*', hidden: true, onchange: () => { if (charIn.files[0]) describe(charIn.files[0]); } });
    let movIn;
    const n = shotCount();
    const done = doneCount();
    const stale = D.shots.length && D.shots.length !== n;
    const state = { new: 'Pendiente', running: 'Generando…', done: 'Hecho', error: 'Falló', blocked: 'No permitido' };
    body.replaceChildren(
      D.shots.length && ctx.aComic && !working ? h('button.proy', { style: { margin: '4px 0 8px', width: '100%' }, onclick: () => ctx.aComic({ title: D.nombre || 'Cómic', idea: D.idea, chars: D.chars.filter((c) => c.name && c.look).map((c) => ({ name: c.name, look: c.look, pj: c.pj, upload: c.upload })), shots: D.shots.map((s) => ({ image: s.image, say: s.say })), look: { name: D.look, en: LOOK_EN[D.look] || '' } }) },
        h('b', '📖 Hacer un cómic de este vídeo'), h('small', `${D.shots.length} planos pasan a viñetas`), h('em', '›')) : null,
      D.historia ? h('div.vivo', { style: { marginTop: '4px' } }, h('div.vivo-h', h('span', { style: { flex: 1 } }, `Rodaje de «${D.nombre || 'tu historia'}»`), h('button.link', { onclick: () => { const t = historias.abrir(D.historia.id); if (t) { mode = t; store.set('videoMode', mode); show(); } else toast('Esa producción ya no está en este dispositivo.'); } }, 'Volver al guion')),
        h('p.note', 'Viene con su guion, su género y sus personajes ya puestos. No hace falta canción: dale a crearlo y el director rueda los planos siguiendo el guion. Si quieres que salga alguien de tu reparto guardado, tócalo más abajo.')) : null,
      songIn, charIn,
      h('input.inp', { type: 'text', placeholder: 'Nombre del proyecto', value: D.nombre || '', 'aria-label': 'Nombre del proyecto', oninput: (e) => { D.nombre = e.target.value; save(); } }),
      h('textarea.inp', { id: 'orden', placeholder: 'Dile a la IA qué quieres y ella lo ajusta: «un short vertical de 15 segundos, estilo neón, con baile», «anuncio de mi single con travelling y planos cortos», «el plano 3 en primer plano con cámara en mano»…', style: { minHeight: '84px' } }),
      h('div', { style: { display: 'flex', gap: '8px', flexWrap: 'wrap' } }, h('button.btn', { disabled: working, style: { flex: 2 }, onclick: () => asistente($('#orden')?.value || '') }, 'Que lo prepare la IA'), micBtn(() => $('#orden'))),
      h('button.btn.ghost', { disabled: working, onclick: entrevista }, 'Que el director me pregunte antes de rodar'),
      h('h3', 'Canción'),
      h('button.row', { disabled: working, onclick: () => songIn.click() }, h('span', D.song ? D.song.name : 'Subir la canción',
        h('small', D.song ? `${fmtTime(D.song.duration)}${audio || D.song.uploaded ? '' : ' · hay que volver a elegirla para montar'}` : 'MP3, M4A o WAV. Sin canción sale un vídeo mudo.')), h('em', D.song ? 'Cambiar' : 'Elegir')),
      h('h3', 'Duración'),
      seg(D.song ? ['full', '30', 'custom'] : ['full', 'custom'], D.span === '30' && !D.song ? 'full' : D.span, (v) => { D.span = v; }, (v) => ({ full: D.song ? 'Canción entera' : '30 segundos', 30: '30 segundos', custom: 'A medida' }[v])),
      D.span === 'custom' ? h('div.row', h('span', 'Segundos'), h('input', { type: 'number', min: 5, max: 600, value: D.custom, 'aria-label': 'Segundos', oninput: (e) => { D.custom = Number(e.target.value) || 30; save(); }, onchange: paint })) : null,
      D.song && D.span !== 'full' ? h('div.row', h('span', 'Empieza en el segundo', h('small', 'Para coger el estribillo, por ejemplo')), h('input', { type: 'number', min: 0, max: Math.floor(D.song.duration), value: D.start, 'aria-label': 'Segundo de inicio', oninput: (e) => { D.start = Math.max(0, Number(e.target.value) || 0); save(); }, onchange: paint })) : null,
      h('p.note', `${fmtTime(duration())} de vídeo: ${n} planos de 5 segundos.`),
      piloting ? directorVivo() : [
        resumenDirector(),
        h('div.row', h('span', 'Gráficas a la vez', h('small', (D.graficas || 1) > 1 ? `Los planos se reparten entre ${D.graficas} gráficas: va unas ${D.graficas} veces más rápido. Cuesta parecido (cada una cobra mientras trabaja), algo más por arrancarlas. Compensa con 4 planos o más; te aviso cuando las arranco.` : 'Una sola gráfica, lo normal. Con ×2 o ×3 se reparten los planos y va más rápido; compensa con 4 planos o más. Puedes subirlo también a mitad de rodaje.')),
          h('div.seg', { style: { margin: 0, gridTemplateColumns: 'repeat(3, 46px)' } }, [1, 2, 3].map((v) => h('button', { class: (D.graficas || 1) === v ? 'on' : '', onclick: () => { const sube = v > (D.graficas || 1); D.graficas = v; store.set('graficas', v); save(); paint(); if (sube && D.job && prog?.fase === 'planos') lanzaApoyo(true); } }, '×' + v)))),
        h('button.btn', { disabled: working, style: { background: 'var(--calima)', marginTop: '10px' }, onclick: () => autopilot(false) }, D.shots.length ? 'Crear otro videoclip desde cero' : 'Crear el videoclip'),
        D.shots.length && doneCount() < D.shots.length ? h('button.btn', { disabled: working, onclick: () => autopilot(true) }, `Continuar: faltan ${D.shots.length - doneCount()} planos`) : null,
        h('p.note', `La IA saca la letra, decide la idea, escribe el guion, genera los ${shotCount()} planos y lo monta con la canción: ${estimate(shotCount())}. Lo que rellenes abajo lo respeta.`),
        D.song ? h('button.btn.ghost', { disabled: working, onclick: pack }, 'Lanzamiento de single: videoclip, short, Canvas y portada') : null,
      ],
      cola().length ? h('div.card', { style: { margin: '10px 0', padding: '12px 14px', borderRadius: '14px', background: 'var(--picon)' } },
        h('strong', 'En cola'),
        h('p.note', `Cuando acabe esto se hace solo: ${cola().map((x) => ({ portada: 'la portada', short: 'el short vertical', canvas: 'el Canvas de Spotify' }[x.tipo])).join(', ')}. Deja la app abierta para que encadene.`),
        h('button.btn.ghost', { onclick: () => { store.set('cola', []); paint(); } }, 'Vaciar la cola')) : null,
      !piloting ? panelBocetos() : null,
      hoja && !piloting ? [h('h3', 'Revisión antes de montar'),
        h('img', { src: hoja, alt: 'Un fotograma de cada plano, numerado', style: { width: '100%', borderRadius: '12px' } }),
        h('p.note', 'Un fotograma de cada plano. Si alguno no te cuadra, tócalo en la lista de «Planos» de abajo para verlo o sacar otra toma; el resto no se vuelve a generar.'),
        h('button.btn', { disabled: working, style: { background: 'var(--calima)' }, onclick: () => assemble() }, 'Montar el videoclip'), h('button.btn.ghost', { disabled: working, onclick: editor }, 'Abrir el editor')] : null,
      D.gasto ? h('p.note', `Gasto real de este proyecto hasta ahora: ${gasto(D.gasto)}.`) : null,
      !D.shots.length ? h('p.tit', 'Plantillas', h('small', 'Un toque y queda puesta la dirección: estilo, paleta, luz, cámara, género y ritmo. Luego cambias lo que quieras.')) : null,
      !D.shots.length ? h('div.tira', PLANTILLAS.map((pl) => h('button.chip', { disabled: working, style: { whiteSpace: 'nowrap' }, onclick: () => { ponPlantilla(pl); save(); paint(); toast(`Plantilla «${pl[1]}» puesta.${D.idea.trim() ? '' : ' Te dejo una idea de ejemplo: cámbiala por la tuya.'}`, 5000); } }, pl[1]))) : null,
      h('h3', 'De qué va'),
      h('textarea.inp', { placeholder: 'De qué va la canción y qué quieres ver. Dos o tres frases.', value: D.idea, style: { minHeight: '90px' }, oninput: (e) => { D.idea = e.target.value; save(); } }),
      h('textarea.inp', { placeholder: 'Letra (opcional). El guion sigue la letra plano a plano.', value: D.lyrics, style: { minHeight: '90px' }, oninput: (e) => { D.lyrics = e.target.value; const L = D.lyrics.split('\n').map((l) => l.trim()).filter(Boolean); if (D.segs?.length === L.length) D.segs.forEach((x, k) => { x.t = L[k]; }); else delete D.segs; save(); } }),
      D.song ? h('button.btn.ghost', { disabled: working, onclick: transcribe }, D.lyrics.trim() ? 'Volver a sacar la letra del audio' : 'Sacar la letra del audio') : null,
      D.segs?.length ? h('p.note', 'Letra sacada del audio con sus tiempos: cada plano sigue lo que se canta en ese momento. Corrige las palabras que haya entendido mal.') : null,
      h('h3', 'Tipo de videoclip'), h('button.row', { disabled: working, onclick: () => { D.auto.kind = !D.auto.kind; save(); paint(); } }, h('span', 'Que lo decida la IA'), h('em', D.auto.kind ? 'Sí' : 'No')),
      D.auto.kind ? null : h('div.chips', { style: { margin: '0', padding: '0 0 6px' } }, KINDS.map((k) => h('button', { class: k.id === D.kind ? 'chip on' : 'chip', disabled: working, onclick: () => { D.kind = k.id; if (k.id === 'canvas') { D.ratio = '9:16'; D.span = 'custom'; D.custom = 10; D.lips = 'no'; D.dance = 'no'; D.asked = true; } save(); paint(); } }, k.name))),
      esCanvas() ? h('p.note', 'Sale un MP4 vertical de 720 × 1280, de 8 segundos, sin sonido y en bucle sin costura: lo que pide Spotify para el Canvas.') : null,
      D.auto.kind ? null : h('p.note', KINDS.find((k) => k.id === D.kind).hint.replace(/^./, (c) => c.toUpperCase()) + '.'),
      h('h3', 'Estilo'),
      h('button.row', { disabled: working, onclick: () => { D.auto.look = !D.auto.look; save(); paint(); } }, h('span', 'Que lo decida la IA'), h('em', D.auto.look ? 'Sí' : 'No')),
      !D.auto.look && /Anime|Chibi|Manga/.test(D.look) && m && !/noob|illustrious|anim|pony(?!.*realis)/i.test(m.name) ? h('p.note', 'Para los estilos de anime sale mucho mejor con NoobAI o Illustrious: cámbialo en la pantalla de Imagen.') : null,
      D.auto.look ? null : h('div.chips', { style: { margin: '0', padding: '0 0 6px' } }, LOOKS.map((l) => h('button', { class: l === D.look ? 'chip on' : 'chip', disabled: working, onclick: () => { D.look = l; save(); paint(); } }, l))),
      h('div.row', h('span', 'Mezcla rara de LoRA', h('small', D.mezcla?.length ? D.mezcla.map((x) => `${x.n} ${x.f}`).join(' + ') : 'Experimento: 2 o 3 estilos a la vez con fuerzas al azar. Sale cada cosa…')),
        h('div', { style: { display: 'flex', gap: '6px', flexWrap: 'wrap' } },
          h('button.chip', { disabled: working, onclick: () => { const mz = mezclaAlAzar(); if (!mz) { toast('Hacen falta al menos dos LoRA de estilo instalados. Actualiza la lista de modelos en Ajustes.', 6000); return; } D.mezcla = mz; save(); paint(); } }, D.mezcla?.length ? '🎲 Otra' : '🎲 Mezclar'),
          D.mezcla?.length ? h('button.chip', { disabled: working, onclick: () => { D.mezcla = null; save(); paint(); } }, 'Quitar') : null,
          D.mezcla?.length ? h('button.chip', { disabled: working, onclick: guardaMezcla }, 'Guardar como estilo') : null)),
      h('button.btn.ghost', { disabled: working, onclick: estiloDeImagenes }, 'Crear un estilo con imágenes'),
      h('p.tit', 'Paleta fija', h('small', 'La misma frase de color en todos los planos: es lo que más ata el estilo.')),
      muestras(PALETAS.map((x) => [x[0], x[1]]), () => [D.paleta || ''], (v) => { D.paleta = v; save(); }, (v) => ({ style: { background: PALETA_CSS[v] || '' } })),
      h('div.row', h('span', 'Luz fija', h('small', 'La misma luz en todos los planos.')), sel(LUCES.map((x) => [x[0], x[1]]), D.luz || '', (v) => { D.luz = v; })),
      h('p.tit', 'Dirección de fotografía', h('small', 'Como en un rodaje de verdad: con qué cámara, qué óptica, en qué época y a qué ritmo. Se aplica a todos los planos.')),
      h('div.row', h('span', 'Cámara'), sel(CUERPOS.map((x) => [x[0], x[1]]), D.cuerpo || '', (v) => { D.cuerpo = v; })),
      h('div.row', h('span', 'Óptica'), sel(LENTES.map((x) => [x[0], x[1]]), D.lente || '', (v) => { D.lente = v; })),
      h('div.row', h('span', 'Diafragma'), sel(APERTURAS.map((x) => [x[0], x[1]]), D.apert || '', (v) => { D.apert = v; })),
      h('div.row', h('span', 'Género', h('small', 'Las convenciones que sigue el director: cómo se rueda un thriller no es como se rueda una comedia.')), sel([['', 'Libre'], ...GENEROS.map((g) => [g[0], g[1]])], D.genero || '', (v) => { D.genero = v; })),
      h('div.row', h('span', 'Época'), sel(EPOCAS.map((x) => [x[0], x[1]]), D.epoca || '', (v) => { D.epoca = v; })),
      h('div.row', h('span', 'Ritmo', h('small', 'Pausado: planos que respiran. Frenético: cambios fuertes y cámara viva.')), sel(TEMPOS.map((x) => [x[0], x[1]]), D.tempo || '', (v) => { D.tempo = v; })),
      ltxFiles() ? [h('h3', 'Motor de vídeo'),
        h('div.row', h('span', 'Planos que no cantan', h('small', D.motor === 'ltx' ? 'LTX-2.5: sale a 720p y con movimiento más rico. Los planos que cantan siguen con el modelo de labios.' : 'Wan 2.2: el de siempre, 480p.')), sel([['ltx', 'LTX-2.5 (recomendado)'], ['', 'Wan 2.2']], D.motor || '', (v) => { D.motor = v; })),
        D.motor === 'ltx' && ltxLibreFiles() ? h('button.row', { disabled: working, onclick: () => { store.set('ltxLibre', !store.get('ltxLibre', false)); paint(); } }, h('span', 'NSFW (contenido adulto)', h('small', 'Activado: los vídeos se ruedan con la versión sin censura de LTX, que no suaviza ni bloquea desnudos, sangre o violencia. Se queda así para todos los proyectos hasta que lo cambies.')), h('em', { style: store.get('ltxLibre', false) ? { color: 'var(--calima)', fontWeight: 700 } : null }, store.get('ltxLibre', false) ? 'ACTIVADO' : 'Desactivado')) : null,
        D.motor === 'ltx' && D.song ? h('button.row', { disabled: working, onclick: () => { D.lipsLtx = D.lipsLtx === false; save(); paint(); } }, h('span', 'Los planos que cantan, también con LTX', h('small', 'La boca sigue la voz con el propio LTX-2.5 y el plano sale a 720p como los demás. Si lo quitas, cantan con el modelo de labios de Wan, a 480p.')), h('em', D.lipsLtx !== false ? 'Sí' : 'No')) : null,
        qwenImg() ? h('div.row', h('span', 'Imagen de cada plano', h('small', dibujoAuto() ? 'Este estilo es dibujado: los planos los pinta Qwen-Image para que no se vuelvan foto. Tarda algo más porque la gráfica cambia de modelo.' : 'Automático: tu modelo de Crear en estilos de foto y Qwen-Image en los dibujados (anime, cómic, acuarela, plastilina…), para que no se vuelvan foto.')), sel([['', 'Automático según el estilo'], ['qwen', 'Qwen-Image siempre'], ['propio', 'Mi modelo de Crear siempre']], D.imgMotor || '', (v) => { D.imgMotor = v; })) : null,
        esDibujo(D.look) ? h('div.row', h('span', 'Anclar el estilo', h('small', 'En estilos dibujados o de material, el final de cada plano se guía con su primera imagen para que el fondo no se vuelva foto. Quítalo si quieres más movimiento.')), sel([['', 'Sí (recomendado)'], ['no', 'No']], D.ancla || '', (v) => { D.ancla = v; })) : null,
        D.motor === 'ltx' && lora(/ic-lora-ingredients/i) ? h('button.row', { disabled: working, onclick: () => { D.hojaRef = D.hojaRef === false; save(); paint(); } }, h('span', 'Consistencia con hoja de referencia', h('small', 'Los personajes con imagen de referencia se pasan a LTX en una hoja (cara y cuerpo): salen con la misma cara y ropa en todos los planos que no cantan. Solo en horizontal (en vertical copiaba la hoja); esos planos salen a 768×448: súbelos con «Mejora con IA».')), h('em', D.hojaRef !== false ? 'Sí' : 'No')) : null,
        D.motor === 'ltx' && movsLtx().length ? h('div.row', h('span', 'Movimiento especial', h('small', movLtx() ? movLtx().hint : 'Cámara lenta de verdad, foto que respira, despiece… Se aplica a todos los planos que no cantan.')), sel([['', 'Normal'], ...movsLtx().map((m) => [m.id, m.name])], D.ltxMov || '', (v) => { D.ltxMov = v; })) : null,
        D.motor === 'ltx' && movLtx() ? h('div.row', h('span', 'Cuánto se nota'), sel([[0.7, 'Suave'], [1, 'Normal'], [1.25, 'Fuerte']], D.ltxFuerza || 1, (v) => { D.ltxFuerza = Number(v); })) : null] : null,
      h('h3', 'Formato'), seg(['16:9', '9:16', '1:1'], D.ratio, (v) => { D.ratio = v; }, (v) => ({ '16:9': 'Horizontal', '9:16': 'Vertical', '1:1': 'Cuadrado' }[v])),
      h('button.row', { disabled: working, onclick: () => { D.fade = !D.fade; save(); paint(); } }, h('span', 'Fundido al empezar y al acabar'), h('em', D.fade ? 'Sí' : 'No')),
      D.song ? [h('h3', 'Labios y baile'),
        h('div.row', h('span', 'Cantar a cámara', h('small', 'Labios sincronizados con la voz')), sel(Object.entries(TRI), D.lips, (v) => { D.lips = v; D.asked = true; })),
        animateFiles() ? [movIn = h('input', { type: 'file', accept: 'video/*', hidden: true, onchange: async () => {
          const f = movIn.files[0];
          if (!f) return;
          if (f.size > 300e6) return toast('Ese vídeo pesa demasiado. Recórtalo a menos de un minuto o bájale la calidad.', 7000);
          try { busy = 'Subiendo tu vídeo de movimiento'; paint(); await putFile(f, 'movimiento.mp4', D.id, 'el vídeo'); D.mov = { name: f.name, size: f.size, uploaded: true }; save(); toast('Vídeo guía subido: los planos de baile copian ese movimiento.', 6000); } catch (e) { toast(e.message || explain(e), 7000); }
          busy = ''; paint();
        } }),
          h('button.row', { disabled: working, onclick: () => movIn.click() }, h('span', 'Copiar mi movimiento', h('small', D.mov?.uploaded ? `${D.mov.name}. Los planos de baile copian lo que haces en ese vídeo. Si lo grabaste con la canción puesta, va sincronizado.` : 'Grábate bailando o actuando (de cuerpo entero, fondo despejado) y el personaje hace lo mismo en los planos de baile.')), h('em', D.mov?.uploaded ? 'Cambiar' : 'Subir')),
          D.mov?.uploaded ? h('button.link.warn', { onclick: () => { D.mov = null; save(); paint(); } }, 'Quitar mi vídeo de movimiento') : null] : null,
        h('div.row', h('span', 'Baile', h('small', dancerFiles() ? 'Baila de verdad al ritmo de la canción' : 'Falta el modelo de baile: saldría solo indicado en el texto')), sel(Object.entries(TRI), D.dance, (v) => { D.dance = v; D.asked = true; })),
        h('button.row', { disabled: working, onclick: () => { D.voz = D.voz === false; save(); paint(); } }, h('span', 'Separar la voz de la música', h('small', caps.voces === false ? 'Falta instalarlo en el volumen: de momento usa la canción entera.' : 'La letra y los labios se sacan de la voz sola, sin instrumentos encima. En el vídeo suena la canción entera.')), h('em', D.voz !== false ? 'Sí' : 'No')),
        D.dance !== 'no' ? h('div.row', h('span', 'Estilo de baile'), sel(BAILES, D.dstyle || '街舞', (v) => { D.dstyle = v; })) : null,
        D.dance !== 'no' ? h('div.row', h('span', 'Intensidad del baile'), sel(FUERZA, D.damp || '高', (v) => { D.damp = v; })) : null] : null,
      h('h3', 'Montaje'),
      h('div.row', h('span', 'Perfil de producción', h('small', PERFIL_NOTA[D.perfil || ''])), sel(PERFILES.map((x) => [x[0], x[1]]), D.perfil || '', (v) => { ponPerfil(D, v); })),
      h('div.row', h('span', 'Transición entre planos'), sel(TRANS, D.trans, (v) => { D.trans = v; })),
      D.trans ? h('div.row', h('span', 'Velocidad de la transición'), sel(TRANS_VEL, D.transVel || 0.45, (v) => { D.transVel = Number(v); })) : null,
      h('p.tit', 'Color de cine', h('small', 'El etalonaje: un mismo color para todo el vídeo, puesto al montar.')),
      muestras(COLORES, () => [D.color || ''], (v) => { D.color = v; save(); }, (v) => ({ style: { background: ESCENA, filter: COLOR_CSS[v] || '' } })),
      h('p.tit', 'Efectos', h('small', 'Toca uno o dos: se suman.')),
      muestras(FX, () => (D.fx ? [D.fx, D.fx2].filter(Boolean) : ['']), (v) => {
        if (!v) { D.fx = ''; D.fx2 = ''; } else if (D.fx === v) { D.fx = D.fx2 || ''; D.fx2 = ''; } else if (D.fx2 === v) D.fx2 = ''; else if (!D.fx) D.fx = v; else D.fx2 = v;
        save();
      }, (v) => ({ text: FX_ICO[v] || '🎬' })),
      h('button.row', { disabled: working, onclick: () => { D.iguala = D.iguala === false; save(); paint(); } }, h('span', 'Igualar el color entre planos', h('small', 'Al montar mide la luz, el tinte y la saturación de cada plano y los acerca entre sí, para que el vídeo no salte de color de un plano a otro.')), h('em', D.iguala !== false ? 'Sí' : 'No')),
      D.song ? h('button.row', { disabled: working, onclick: () => { D.beatOn = !D.beatOn; save(); paint(); } }, h('span', 'Cortes al compás', h('small', D.beat ? `${D.beat.bpm} BPM: cada plano dura ${D.beat.golpes} golpes (${D.beat.shot.toFixed(2)} s) y cambia justo en el golpe.` : 'Detecta el tempo de la canción y hace que cada cambio de plano caiga en un golpe. Los planos salen algo más cortos.')), h('em', D.beatOn ? 'Sí' : 'No')) : null,
      ltxFiles() && lora(/Licon-MSR/i) && D.chars.some((c) => c.ref) ? h('div.row', h('span', 'Cómo se copia al personaje', h('small', 'Automático: su imagen se redibuja en cada escena y luego se anima. Referencias directas: la imagen entra tal cual en el modelo de vídeo (LoRA Multi Subject Reference), hasta dos personajes. En pruebas.')), sel([['', 'Automático'], ['msr', 'Referencias directas']], D.refs || '', (v) => { D.refs = v; })) : null,
      qwenFiles() ? h('button.row', { disabled: working, onclick: () => { D.cont = !D.cont; save(); paint(); } }, h('span', 'Encadenar los planos', h('small', 'Cuando dos planos seguidos pasan en el mismo sitio, el segundo nace del último fotograma del primero: misma luz, mismo color y misma gente. Es lo que más cose el vídeo. Suma en torno a un minuto por plano.')), h('em', D.cont ? 'Sí' : 'No')) : null,
      h('button.row', { disabled: working, onclick: () => { D.cand = !D.cand; save(); paint(); } }, h('span', 'Dos tomas por plano', h('small', 'De cada plano se sacan dos imágenes y la IA, que también ve, elige la buena antes de animarla. Menos planos raros. Suma en torno a un minuto por plano.')), h('em', D.cand ? 'Sí' : 'No')),
      h('button.row', { disabled: working, onclick: () => { D.sup = D.sup === false; save(); paint(); } }, h('span', 'Supervisor de calidad', h('small', 'Al acabar los planos, la IA mira un fotograma de cada uno junto a tu referencia: si no eres tú, no se parece a lo pedido o sale deforme, lo repite una vez. Añade unos minutos.')), h('em', D.sup !== false ? 'Sí' : 'No')),
      h('button.row', { disabled: working, onclick: () => { D.guiado = !D.guiado; save(); paint(); } }, h('span', 'Modo guiado: primero el guion gráfico', h('small', 'Antes de animar nada saca la imagen de cada plano (rápido y barato). Las repasas, repites las que no te gusten y apruebas: solo entonces se gasta gráfica en el vídeo.')), h('em', D.guiado ? 'Sí' : 'No')),
      h('button.row', { disabled: working, onclick: () => { D.rev = !D.rev; save(); paint(); } }, h('span', 'Revisar los planos antes de montar', h('small', 'Se para con todos los planos hechos y te enseña una hoja con un fotograma de cada uno: repites los que fallen y montas tú.')), h('em', D.rev ? 'Sí' : 'No')),
      h('div.row', h('span', 'Letra en pantalla', h('small', 'Lyric video: cada frase aparece cuando se canta')), sel([['', 'No'], ['abajo', 'Abajo'], ['centro', 'En el centro'], ['arriba', 'Arriba']], D.lyr || '', (v) => { D.lyr = v; })),
      D.lyr ? h('div.row', h('span', 'Estilo de la letra', h('small', D.segs?.some((x) => x.w) ? 'Con el segundo exacto de cada palabra.' : 'Palabra a palabra queda clavado si sacas la letra del audio con esta versión.')), sel([['', 'Frase a frase'], ['palabra', 'Palabra a palabra, grande']], D.lyrStyle || '', (v) => { D.lyrStyle = v; })) : null,
      D.song ? h('button.row', { disabled: working, onclick: () => { D.norm = D.norm === false; save(); paint(); } }, h('span', 'Volumen normalizado', h('small', 'Deja la canción al nivel que piden YouTube y Spotify (-14 LUFS), sin picos.')), h('em', D.norm !== false ? 'Sí' : 'No')) : null,
      D.lyr && !D.segs?.length ? h('p.note', 'Para poner la letra hacen falta sus tiempos: dale a «Sacar la letra del audio» más arriba, o deja que la saque el director al crear el videoclip.') : null,
      ltxFiles() ? h('div.row', h('span', 'Sonido propio de los planos', h('small', 'LTX graba ambiente, pasos y voces en cada plano. Sin canción se conserva; con canción se quita, o puedes dejarlo bajito por debajo.')), sel([['', 'Automático'], ['si', 'Mantenerlo'], ['no', 'Quitarlo']], D.sonidoLtx || '', (v) => { D.sonidoLtx = v || null; })) : null,
      ltxFiles() && lora(/lora-foley/i) ? h('button.row', { disabled: working, onclick: () => { D.foley = !D.foley; save(); paint(); } }, h('span', 'Efectos de sonido con IA', h('small', 'La IA mira cada plano y le pone su sonido: pasos, motores, viento, golpes, ambiente. Sin música ni voces. Suma unos 2 minutos de gráfica por plano y sustituye el sonido que traía el plano.')), h('em', { style: D.foley ? { color: 'var(--calima)', fontWeight: 700 } : null }, D.foley ? 'Sí' : 'No')) : null,
      fxsLtx().length ? h('div.row', h('span', 'Efecto con IA (LTX)', h('small', (fxsLtx().find((f) => f.id === D.fxIA) || {}).hint ? fxsLtx().find((f) => f.id === D.fxIA).hint + ' Cada plano se vuelve a pasar por LTX (unos 2 minutos de gráfica por plano) y sale a 540p; combínalo con «Mejora con IA» para subirlo.' : 'Retoca los planos ya rodados sin volver a generarlos: de día a noche, añadir agua, dar color, pasar a dibujo…')), sel([['', 'Ninguno'], ...fxsLtx().map((f) => [f.id, f.name])], D.fxIA || '', (v) => { D.fxIA = v; })) : null,
      fxsLtx().length && D.fxIA ? h('div.row', h('span', 'Fuerza del efecto'), sel([[0.8, 'Suave'], [1, 'Normal'], [1.2, 'Fuerte']], D.fxFuerza || 1, (v) => { D.fxFuerza = Number(v); })) : null,
      h('div.row', h('span', 'Mejora con IA', h('small', 'Escalador Real-ESRGAN y el doble de fotogramas (32 fps) en cada plano. Añade unos 4 minutos de gráfica por plano: úsalo para la versión final, no para pruebas.')), sel([['', 'No'], ['720', 'HD 720p'], ['1080', 'Full HD 1080p'], ...(D.iaEng === 'refine' ? [['2160', '4K (muy lento, sin probar)']] : [])], D.ia || '', (v) => { D.ia = v; })),
      D.ia && seedFiles() ? h('div.row', h('span', 'Motor de mejora', h('small', 'SeedVR2 restaura mirando varios fotogramas a la vez (caras y texturas más limpias, sin parpadeo). Real-ESRGAN va fotograma a fotograma.')), sel([['', 'SeedVR2 (vídeo)'], ['esrgan', 'Real-ESRGAN'], ...(ltxFiles() && lora(/CQ-enhancer-lora-V2/i) ? [['cq', 'CQ Enhancer (LTX, rápido)']] : []), ...(ltxFiles() && lora(/ic-lora-refine-details/i) ? [['refine', 'Refine Details (LTX)']] : [])], D.iaEng || '', (v) => { D.iaEng = v; })) : null,
      D.ia && D.iaEng === 'refine' ? h('p.note', 'Refine Details rehace el detalle fino con el propio LTX y deja el plano en Full HD a 24 fps. Es el más lento de los tres.') : null,
      D.ia ? null : h('div.row', h('span', 'Calidad', h('small', 'Escalado nítido al montar')), sel(QUAL, D.q, (v) => { D.q = Number(v); })),
      D.ia ? null : h('button.row', { disabled: working, onclick: () => { D.smooth = !D.smooth; save(); paint(); } }, h('span', 'Movimiento fluido con IA (RIFE)', h('small', 'Dobla los fotogramas calculando los intermedios con IA. El montaje tarda algo más.')), h('em', D.smooth ? 'Sí' : 'No')),
      h('div', { style: { display: 'flex', gap: '8px', flexWrap: 'wrap' } },
        h('button.btn.ghost', { style: { flex: 1, margin: 0 }, disabled: working, onclick: () => { const g = prod(); for (const k of CLAVES_PROD) if (k !== 'look' || !D.auto.look) g[k] = D[k]; if (D.auto.look) delete g.look; store.set('produccion', g); toast('Guardado: los proyectos nuevos empiezan con estas opciones.', 5000); } }, 'Guardar como mis opciones'),
        h('button.btn.ghost', { style: { flex: 1, margin: 0 }, disabled: working, onclick: () => opciones() }, 'Opciones de producción')),
      D.shots.length && done ? h('p.note', 'Para cambiar transición, efecto o calidad de un videoclip ya rodado no hace falta generar nada: toca «Montar otra vez» abajo.') : null,
      h('textarea.inp', { placeholder: 'Notas para el director (opcional): referencias de películas, sitios, qué no quieres ver…', value: D.director, oninput: (e) => { D.director = e.target.value; save(); } }),
      h('h3', 'Protagonistas'),
      reparto(working),
      D.chars.length ? null : h('p.note', 'Opcional. Describe al cantante o a los personajes para que salgan iguales en todos los planos.'),
      D.chars.map((c, i) => h('div', null,
        h('div.row', h('input', { type: 'text', value: c.name, placeholder: 'Nombre', 'aria-label': 'Nombre', style: { maxWidth: 'none', flex: 1 }, oninput: (e) => { c.name = e.target.value; save(); } }),
          h('button.link.warn', { onclick: () => { D.chars.splice(i, 1); save(); paint(); } }, 'Quitar')),
        h('textarea.inp', { placeholder: 'Aspecto: edad, pelo, cara, complexión, ropa y colores. En español vale si luego creas la imagen con la IA.', value: c.look, oninput: (e) => { c.look = e.target.value; save(); } }),
        c.ref && refs.get(c.ref) ? h('img', { src: refs.get(c.ref).url, alt: '', style: { width: '96px', height: '96px', objectFit: 'cover', borderRadius: '12px', margin: '6px 0' } }) : null,
        c.ref ? h('p.note', qwenFiles() ? (c.refUp || refs.has(c.ref) ? 'Con imagen de referencia: en cada plano se copian su cara y su ropa de esta imagen.' : 'La referencia se perdió al recargar: vuelve a crearla o súbela otra vez.') : 'Tiene imagen de referencia, pero falta el modelo que la usa o la lista de modelos está sin actualizar (Ajustes).') : null,
        c.upload ? null : h('button.row', { disabled: working, onclick: () => { c.cuerpo = !c.cuerpo; save(); paint(); } }, h('span', 'Referencia de cuerpo entero', h('small', 'Retrato: clava mejor la cara. Cuerpo entero: clava mejor la ropa y la complexión.')), h('em', c.cuerpo ? 'Sí' : 'No')),
        c.upload ? null : h('button.btn.ghost', { disabled: working, onclick: () => crearRef(c) }, c.ref ? 'Crear otra imagen de referencia' : 'Crear imagen de referencia con la IA'),
        c.ref && (refs.has(c.ref) || c.pj) ? h('button.btn.ghost', { disabled: working, onclick: () => pjSave(c) }, c.pj ? 'Actualizar en mis personajes' : 'Guardar en mis personajes') : null,
        botonId(c, working),
        botonVoz(c, working),
        c.upload ? h('p.note', 'Sacado de una imagen subida: sus planos no llevan desnudos ni contenido sexual.') : null)),
      h('button.btn.ghost', { disabled: working, onclick: () => { D.chars.push({ name: `Personaje${D.chars.length + 1}`, look: '' }); save(); paint(); } }, 'Añadir protagonista'),
      qwenFiles() ? h('button.row', { disabled: working, onclick: () => { D.autoRef = D.autoRef === false; save(); paint(); } }, h('span', 'Mismo protagonista en todos los planos', h('small', 'Si no le pones imagen de referencia, se rueda primero su mejor primer plano y los demás copian de ahí la cara y la ropa. Cada plano tarda algo más.')), h('em', D.autoRef !== false ? 'Sí' : 'No')) : null,
      h('div', { style: { display: 'flex', gap: '8px', flexWrap: 'wrap' } },
        h('button.btn.ghost', { disabled: working, style: { flex: 1 }, onclick: () => camara((b) => describe(b)) }, 'Hacer una foto'),
        h('button.btn.ghost', { disabled: working, style: { flex: 1 }, onclick: () => charIn.click() }, 'Subir imagen')),
      h('button.btn.ghost', { disabled: working, onclick: pjSheet }, 'Mis personajes guardados'),
      h('h3', 'Ficha de consistencia'),
      h('p.note', 'Lugares, objetos y paleta del vídeo. Se pegan palabra por palabra en cada plano para que todo salga igual. Si lo dejas vacío, lo escribe la IA al empezar y luego puedes corregirlo aquí.'),
      [['places', 'Lugar', 'Nombre corto, una palabra', 'Cómo es, en inglés: calle, luz, materiales…'], ['props', 'Objeto', 'Nombre corto, una palabra', 'Cómo es, en inglés: forma, color, material…']].map(([key, label, ph1, ph2]) => [
        (D[key] || []).map((x, i) => h('div', null,
          h('div.row', h('input', { type: 'text', value: x.id, placeholder: ph1, 'aria-label': label, style: { maxWidth: 'none', flex: 1 }, oninput: (e) => { x.id = e.target.value.replace(/[^A-Za-z0-9]/g, ''); save(); } }),
            h('button.link.warn', { onclick: () => { D[key].splice(i, 1); save(); paint(); } }, 'Quitar')),
          h('textarea.inp', { placeholder: ph2, value: x.look, oninput: (e) => { x.look = e.target.value; save(); } }))),
        h('button.btn.ghost', { disabled: working, onclick: () => { D[key] = [...(D[key] || []), { id: '', look: '' }]; save(); paint(); } }, `Añadir ${label.toLowerCase()}`)]),
      h('input.inp', { type: 'text', placeholder: 'Paleta y luz, en inglés (opcional): teal shadows, warm orange lights…', value: D.palette || '', 'aria-label': 'Paleta', oninput: (e) => { D.palette = e.target.value; save(); } }),
      h('button.btn.ghost', { onclick: () => ctx.sheet('Ficha en JSON', (sh) => {
        const txt = JSON.stringify({ idea: D.idea, tipo: D.kind, estilo: D.look, paleta: D.palette || '', personajes: D.chars.map((c) => ({ nombre: c.name, aspecto: c.look, ...(c.ficha ? { ficha: c.ficha } : {}), referencia: c.ref ? 'con imagen' : 'sin imagen' })), lugares: D.places || [], objetos: D.props || [],
          planos: D.shots.map((x, i) => ({ n: i + 1, lugar: x.place || '', plano: x.plano || '', camara: x.cam || '', accion: x.act || 'none', imagen: x.image, movimiento: x.motion })) }, null, 2);
        sh.body.append(h('p.note', 'Todo lo que el director usa para mantener la consistencia, junto. Cópialo para guardarlo o usarlo en otro sitio.'),
          h('textarea.inp', { value: txt, readOnly: true, style: { minHeight: '320px', fontSize: '12px' }, 'aria-label': 'Ficha en JSON' }),
          h('button.btn', { onclick: async () => { try { await navigator.clipboard.writeText(txt); toast('Copiado'); } catch { toast('No se pudo copiar'); } } }, 'Copiar'));
      }) }, 'Ver la ficha completa en JSON'),
      h('div', { style: { height: '14px' } }),
      h('p.note', wanFiles() ? (m ? `Las imágenes salen de ${short(m.name)} y se animan con ${conLtx() ? 'LTX-2.5' + (store.get('ltxLibre', false) && ltxLibreFiles() ? ' sin censura (NSFW activado)' : '') : 'Wan 2.2'}.` : 'Elige un modelo de imagen en la pantalla de crear.') : 'Faltan los modelos de vídeo en el volumen, o la lista está sin actualizar (Ajustes, Actualizar la lista de modelos).'),
      busy ? h('p.note', { style: { color: 'var(--calima)' } }, busy) : null,
      h('button.btn.ghost', { disabled: working, onclick: stored }, 'Videoclips guardados en RunPod'),
      h('h3', 'Paso a paso'),
      h('p.note', 'Si prefieres revisar el guion antes de gastar gráfica: escríbelo, corrige los planos y genera después.'),
      h('button.btn.ghost', { disabled: working, onclick: plan }, D.shots.length ? 'Reescribir el guion' : 'Escribir solo el guion'),
      stale ? h('p.note', `El guion tiene ${D.shots.length} planos y la duración pide ${n}. Reescríbelo para ajustarlo, o monta con los que hay.`) : null,
      D.shots.length ? [
        done === D.shots.length ? null : h('button.btn', { disabled: working || !wanFiles(), style: { background: 'var(--calima)' }, onclick: () => generate() }, done ? `Generar los ${D.shots.length - done} planos que faltan` : `Generar los ${D.shots.length} planos`),
        running ? h('button.btn.ghost', { onclick: () => { stopAll = true; toast('Paro cuando acaben los planos en marcha.'); } }, 'Parar') : null,
        h('p.note', `Hechos ${done} de ${D.shots.length}. Cada plano tarda unos minutos de gráfica; deja la app abierta mientras genera.`),
        h('button.btn', { disabled: working || !done, onclick: () => assemble() }, D.final ? 'Montar otra vez' : 'Montar el videoclip'),
        done > 1 ? h('button.btn.ghost', { disabled: working, onclick: variantes }, 'Probar 4 montajes distintos') : null,
        h('button.btn', { disabled: working || !done, onclick: editor }, 'Editor: reordenar, recortar y rótulos'),
        D.final ? h('p.note', `Montado con ${D.final.clips} planos. Está en la galería.`) : null,
        D.final ? h('div', { style: { display: 'flex', gap: '6px', flexWrap: 'wrap', margin: '4px 0 8px' } },
          h('button.chip', { disabled: !!busy, onclick: verticalSheet }, '📱 Vertical 9:16'),
          h('button.chip', { disabled: !!busy, onclick: subtitulosSheet }, '💬 Subtítulos'),
          dubLora() && conFrases().length ? h('button.chip', { disabled: !!busy, onclick: dobladoSheet }, '🌍 Doblar a otro idioma') : null,
          D.smooth ? null : h('button.chip', { disabled: !!busy, onclick: () => postFinal('fluido', {}, 'Fluidez con IA: calculando los fotogramas intermedios…', 'fluido') }, '✨ Fluidez IA'),
          h('button.chip', { disabled: !!busy, onclick: paquetePublicar }, '📦 Paquete para publicar')) : null,
        D.final && ctx.votar ? h('div', { style: { display: 'flex', gap: '6px', alignItems: 'center', flexWrap: 'wrap', margin: '4px 0 8px' } },
          h('span', { style: { fontSize: '14px' } }, '¿Qué tal el vídeo entero?'),
          ...[[1, '👍 Bien'], [-1, '👎 Mal']].map(([v, t]) => h('button', { class: D.voto === v ? 'chip on' : 'chip', onclick: () => {
            D.voto = D.voto === v ? 0 : v;
            ctx.votar(`video-${D.id}`, D.voto, [D.idea, D.look && `style: ${D.look}`, D.votoNota && `note: ${D.votoNota}`].filter(Boolean).join(' | '));
            save(); paint(); toast(D.voto > 0 ? 'Archivado: así sí. La IA y los modelos lo aprenden.' : D.voto < 0 ? 'Archivado: así no. Lo tendrá en cuenta.' : 'Sin nota.');
          } }, t)),
          h('input', { placeholder: 'Qué cambiarías (opcional)', value: D.votoNota || '', style: { flex: '1 1 160px' }, onchange: (e) => { D.votoNota = e.target.value.trim(); save(); if (D.voto) ctx.votar(`video-${D.id}`, D.voto, [D.idea, D.look && `style: ${D.look}`, D.votoNota && `note: ${D.votoNota}`].filter(Boolean).join(' | ')); } })) : null,
        h('h3', 'Planos'),
        (() => {      // el parte del supervisor en una línea
          const r = D.shots.filter((s) => s.rev);
          if (!r.length) return null;
          const media = (r.reduce((a, s) => a + (Number(s.rev.nota) || 0), 0) / r.length).toFixed(1);
          const fuera = r.filter((s) => s.rev.estilo === false).length; const rep = D.shots.filter((s) => s.retoma).length;
          const caras = D.shots.map((s) => s.rev?.cara ?? s.cara).filter((x) => typeof x === 'number');
          const parecido = caras.length ? ` · parecido de caras ${Math.round(caras.reduce((a, x) => a + x, 0) / caras.length)} %` : '';
          return h('p.note', `Supervisor: ${r.length} de ${D.shots.length} planos revisados · nota media ${media}${parecido}${fuera ? ` · ${fuera} fuera de estilo` : ''}${rep ? ` · ${rep} repetidos` : ''}`);
        })(),
        h('div', { style: { display: 'grid', gridTemplateColumns: 'repeat(auto-fill, minmax(150px, 1fr))', gap: '10px', margin: '6px 0 12px' } }, D.shots.map((s, i) => h('button', { onclick: () => shotSheet(i),
          style: { textAlign: 'left', color: 'inherit', background: 'var(--ceniza)', border: '1px solid var(--linea)', borderRadius: '12px', overflow: 'hidden', padding: 0 } },
          h('div', { style: { position: 'relative', aspectRatio: '16/9', background: 'var(--picon)', display: 'grid', placeItems: 'center' } },
            thumbs.get(i) ? h('img', { src: thumbs.get(i), alt: '', loading: 'lazy', style: { position: 'absolute', inset: 0, width: '100%', height: '100%', objectFit: 'cover' } }) : h('small', { style: { color: 'var(--polvo)' } }, state[s.state] || s.state),
            h('span', { style: { position: 'absolute', left: '6px', top: '6px', background: 'rgba(0,0,0,.65)', color: '#fff', borderRadius: '8px', padding: '1px 7px', fontSize: '11px' } }, `${i + 1} · ${fmtTime(i * tramo())}`),
            s.act === 'sing' || s.act === 'dance' ? h('span', { style: { position: 'absolute', right: '6px', top: '6px', background: 'var(--calima)', color: '#20170a', borderRadius: '8px', padding: '1px 7px', fontSize: '11px', fontWeight: 600 } }, s.act === 'sing' ? 'canta' : 'baila') : null,
            s.rev ? h('span', { style: { position: 'absolute', right: '6px', bottom: '6px', background: 'rgba(0,0,0,.65)', color: s.rev.nota >= 7 ? '#9fe870' : '#ffb347', borderRadius: '8px', padding: '1px 7px', fontSize: '11px' } }, `nota ${s.rev.nota}`) : null),
          h('div', { style: { padding: '7px 9px 9px' } },
            h('small', { style: { display: '-webkit-box', WebkitLineClamp: 2, WebkitBoxOrient: 'vertical', overflow: 'hidden', fontSize: '12px', lineHeight: 1.35, color: 'var(--cal)' } }, s.own ? 'Imagen tuya' : s.image),
            h('small', { style: { display: 'block', marginTop: '3px', fontSize: '11px', color: s.state === 'error' || s.state === 'blocked' ? 'var(--oxido)' : 'var(--polvo)' } }, [state[s.state] || s.state, s.motor, PLANOS.find((x) => x[0] === s.plano && x[0])?.[1]].filter(Boolean).join(' · ')),
            (s.rev?.estilo === false || s.retoma || s.voto || s.say || s.ancla || typeof (s.rev?.cara ?? s.cara) === 'number') ? h('div', { style: { display: 'flex', gap: '4px', flexWrap: 'wrap', marginTop: '5px' } },
              [typeof (s.rev?.cara ?? s.cara) === 'number' && [`🙂 ${s.rev?.cara ?? s.cara} %`, (s.rev?.cara ?? s.cara) < 30 ? 'var(--oxido)' : (s.rev?.cara ?? s.cara) < 45 ? '#ffb347' : '#9fe870'],
                s.rev?.estilo === false && ['🎨 fuera de estilo', 'var(--oxido)'], s.retoma && [s.toma === 1 ? '↻ repetido (mejor la 1.ª)' : '↻ repetido', ''], s.ancla && ['⚓ anclado', ''], s.say && ['💬 habla', ''], s.voto === 1 && ['👍', ''], s.voto === -1 && ['👎', 'var(--oxido)']].filter(Boolean)
                .map(([t, c]) => h('span', { style: { fontSize: '10.5px', padding: '1px 6px', borderRadius: '8px', background: 'var(--picon)', color: c || 'var(--cal)' } }, t))) : null)))),
        h('button.btn.ghost', { disabled: working, onclick: sync }, 'Comprobar planos ya hechos'),
        h('button.btn.ghost', { disabled: working, onclick: wipe }, 'Borrar el proyecto de RunPod'),
        h('button.btn.ghost', { disabled: working, onclick: () => { if (confirm('¿Empezar un videoclip nuevo? Se pierde el guion actual.')) { D = blank(); audio = null; thumbs.clear(); owns.clear(); save(); paint(); } } }, 'Videoclip nuevo'),
      ] : null,
    );
  }

  function show() {
    ctx.setView('video');
    D.shots.forEach((s, i) => { if (s.state === 'running' && !running) s.state = 'new'; if (s.own && !owns.has(i)) delete s.own; });
    if (D.job) follow();
    if (P.job) podFollow();
    refsDeGuardados(); pjCarga(); minisCarga(); avisaDescargas(); reanudaIds();
    const tab = (id, label, sub) => h('button', { class: mode === id ? 'on' : '', 'aria-pressed': mode === id ? 'true' : 'false', onclick: () => { mode = id; store.set('videoMode', id); show(); } }, h('b', label), h('small', sub));
    ctx.app.replaceChildren(
      h('header.bar', ctx.icoBtn('back', 'Volver', ctx.showCreate), h('h1', 'Vídeo'), ctx.chipCerebro?.(() => show()), ctx.chipAdultos?.(() => show())),
      h('main', h('div.modos', tab('clip', 'Videoclip', 'Con tu canción'), tab('serie', 'Serie', 'Capítulos y giros'), tab('peli', 'Película', 'Tres actos'), tab('short', 'Short', 'Vertical y rápido'), tab('auto', 'Auto Shorts', 'Tu música en vertical'), tab('suelto', 'Vídeo suelto', 'Un clip de 5 s'), tab('podcast', 'Podcast', 'Voz con imagen')),
        h('button.proy', { onclick: proyectos }, h('b', 'Mis proyectos'), h('small', 'Ver, descargar o seguir editando'), h('em', '›')),
        h('div.scroll', { id: 'videoBody', style: { flex: 1, marginTop: '10px', borderTop: '1px solid var(--linea)', paddingTop: '6px' } })));
    paint();
  }

  /** Lo que hay en el servidor, con miniatura. Se guarda la lista para enseñarla al instante y se refresca sola cada diez minutos. */
  let pidiendo = null;
  async function servidor(forzar) {
    const c = store.get('servidor', null);
    if (c && !forzar && Date.now() - c.at < 10 * 60000) return c.lista;
    if (!pidiendo) pidiendo = runJob({ op: 'proyectos' }, 6 * 60000).then((out) => { const lista = out.proyectos || []; try { store.set('servidor', { at: Date.now(), lista }); } catch { store.set('servidor', { at: Date.now(), lista: lista.map((x) => ({ ...x, mini: undefined })) }); } return lista; }).finally(() => { pidiendo = null; });
    return c && !forzar ? (pidiendo.then(() => ctx.onGallery?.()).catch(() => {}), c.lista) : pidiendo;
  }
  const servidorCache = () => store.get('servidor', null);
  /** Trae un vídeo del servidor a este dispositivo y lo abre. */
  async function traer(p) {
    toast('Trayendo el vídeo del servidor…', 4000);
    await fetchFinal({ name: 'final.mp4', size: p.size, clips: p.clips, poster: p.mini }, p.pid, { name: p.pid, prompt: p.idea || (p.tipo === 'podcast' ? 'Podcast' : 'Videoclip') });
    if (p.tipo !== 'podcast') adoptar(p.pid).catch(() => {});
  }
  /** Un videoclip hecho en el servidor pasa a ser un proyecto de este dispositivo: se puede abrir, editar y volver a montar. */
  async function adoptar(pid) {
    if (projs()[pid]) return;
    const [e, l] = await Promise.all([runJob({ op: 'estado', pid }), runJob({ op: 'ls', pid })]);
    const est = e.estado;
    if (!est?.shots?.length) return;
    const prev = D;
    try {
      D = Object.assign(blank(), { id: pid, ver: est.ver || 1, nombre: pid, asked: true, span: 'custom', beatOn: !!est.compas?.shot });
      const song = (l.files || []).find((f) => /^cancion\./.test(f.name));
      if (song) D.song = { name: song.name, size: song.size, duration: 0, uploaded: true };
      applyEstado(est);
      D.start = est.inicio ?? est.compas?.start ?? 0;
      D.custom = Math.round(est.shots.length * tramo());
      D.final = est.final ? { id: null, size: est.final.size, clips: est.final.clips } : null;
      save();
    } finally { D = prev; store.set('video', D); }
    toast('Añadido a Proyectos: ábrelo desde ahí para editarlo.', 5000);
  }
  /** Abre en el editor el proyecto de un vídeo de la galería. */
  async function editar(pid) {
    if (!pid) return toast('Este vídeo no viene de un proyecto de Calima, así que no tiene planos que editar.', 6000);
    if (busy) return toast('Hay un trabajo en marcha: espera a que termine.');
    if (!projs()[pid]) { toast('Buscando el proyecto en el servidor…', 4000); try { await adoptar(pid); } catch (e) { return toast(e.message || explain(e), 7000); } }
    const p = projs()[pid];
    if (!p || p.tipo !== 'clip') return toast('No encuentro los planos de este vídeo en el servidor: puede que se borraran.', 7000);
    D = Object.assign(blank(), p.data); audio = null; thumbs.clear(); owns.clear(); store.set('video', D); mode = 'clip'; store.set('videoMode', mode);
    show();
    if (D.shots.some((x) => x.state === 'done')) editor();
  }
  /** Lo que el asistente ve y puede cambiar en la pantalla de vídeo abierta. */
  const camposMontaje = () => {
    const E = D.edit?.items?.length && D.edit.ver === D.ver ? D.edit : { items: baseEdit(), titulos: [] }; const on = E.items.filter((x) => x.on);
    return { montaje_orden: { valor: on.map((x) => x.i + 1), tipo: 'JSON array of shot numbers (1-based) in the order they play in the final cut; leave a number out to remove that shot; a number may repeat' },
      montaje_recortes: { valor: Object.fromEntries(on.filter((x) => x.ini || x.dur).map((x) => [x.i + 1, { desde: x.ini, dura: x.dur }])), tipo: 'JSON object: shot number -> {"desde": start second 0-3, "dura": 1-5 seconds, or 0 for the whole shot}' },
      rotulos: { valor: (E.titulos || []).map((x) => ({ texto: x.t, desde: x.a, hasta: x.b, pos: x.pos || 'abajo' })), tipo: 'JSON array of on-screen titles {"texto": Spanish text, "desde": second, "hasta": second, "pos": "abajo|centro|arriba"}' },
      rehacer_planos: { valor: [], tipo: 'JSON array, only for shots the author wants changed: {"n": shot number, "image": new ENGLISH description of the shot first frame, full and concrete, keeping the characters, "motion": new ENGLISH description of the movement}; those shots are generated again' } };
  };
  function ia() {
    if (TIPOS[mode]) return historias.ia();
    if (mode !== 'clip') return null;
    return { nombre: `Videoclip «${D.nombre || 'sin nombre'}»`,
      resumen: D.shots.length ? D.shots.slice(0, 14).map((s, i) => `Shot ${i + 1}: ${String(s.image || '').slice(0, 140)}${s.say ? ` — says: ${s.say}` : ''}`).join('\n') : 'No shots yet.',
      campos: { nombre: { valor: D.nombre || '' }, idea: { valor: D.idea }, notas: { valor: D.director || '', tipo: 'director notes: shots, camera, rhythm, what must happen; free text' }, estilo: { valor: D.look, opciones: LOOKS },
        formato: { valor: D.ratio, opciones: ['16:9', '9:16', '1:1'] }, tipo: { valor: D.kind, opciones: KINDS.map((k) => k.id) },
        duracion: { valor: D.span === 'custom' ? D.custom : D.span, tipo: 'length in seconds, a number from 10 to 180' }, personajes: { valor: D.chars.map((c) => ({ name: c.name, look: c.look })), tipo: 'JSON array of {"name":"short name","look":"ENGLISH: adult, gender, age, hair, face, build, clothes with colors"}; only add new ones' },
        transicion: { valor: D.trans || 'corte', opciones: TRANS.map((x) => x[0] || 'corte') }, color: { valor: D.color || 'ninguno', opciones: COLORES.map((x) => x[0] || 'ninguno') }, efecto: { valor: D.fx || 'ninguno', opciones: FX.map((x) => x[0] || 'ninguno') }, paleta: { valor: D.paleta || 'libre', opciones: PALETAS.map((x) => x[0] || 'libre') }, ...(D.shots.some((x) => x.state === 'done') ? camposMontaje() : {}) },
      aplica(k) {
        if (busy || running > 0 || piloting) return toast('Hay un rodaje en marcha: espera a que termine.');
        if (k.nombre != null) D.nombre = String(k.nombre).slice(0, 60);
        if (k.idea != null) D.idea = String(k.idea).slice(0, 1500);
        if (k.notas != null) D.director = String(k.notas).slice(0, 3000);
        const seg = Number(k.duracion); if (seg >= 5 && seg <= 600) { D.span = 'custom'; D.custom = Math.round(Math.max(10, Math.min(180, seg))); }
        if (Array.isArray(k.personajes)) for (const c of k.personajes.slice(0, 4)) { const n = String(c?.name || '').trim().slice(0, 30); const l = String(c?.look || '').trim().slice(0, 400); if (n && l && !D.chars.some((x) => x.name.toLowerCase() === n.toLowerCase()) && D.chars.length < 4) D.chars.push({ name: n, look: /\badult\b/i.test(l) ? l : 'adult, ' + l }); }
        if (k.estilo != null && LOOKS.includes(k.estilo)) { D.look = k.estilo; D.auto = { ...(D.auto || {}), look: false }; }
        if (k.formato != null && ['16:9', '9:16', '1:1'].includes(k.formato)) D.ratio = k.formato;
        const pon = (lista, v, vacio, campo) => { const x = v === vacio ? '' : v; if (v != null && lista.some((y) => y[0] === x)) D[campo] = x; };
        pon(TRANS, k.transicion, 'corte', 'trans'); pon(COLORES, k.color, 'ninguno', 'color'); pon(FX, k.efecto, 'ninguno', 'fx'); pon(PALETAS, k.paleta, 'libre', 'paleta');
        if (k.tipo != null && KINDS.some((x) => x.id === k.tipo)) { D.kind = k.tipo; D.auto = { ...(D.auto || {}), kind: false }; }
        let rehechos = 0;
        for (const c of Array.isArray(k.rehacer_planos) ? k.rehacer_planos.slice(0, 12) : []) {      // planos concretos con otra descripción: quedan pendientes de volver a generar
          const x = D.shots[Number(c?.n) - 1]; if (!x) continue;
          if (typeof c.image === 'string' && c.image.trim() && !x.own) x.image = c.image.trim().slice(0, 900);
          if (typeof c.motion === 'string' && c.motion.trim()) x.motion = c.motion.trim().slice(0, 500);
          x.state = 'new'; x.seed = Math.floor(Math.random() * 2 ** 40); rehechos += 1;
        }
        if (rehechos) { D.final = null; toast(`${rehechos === 1 ? 'Un plano queda' : rehechos + ' planos quedan'} pendiente${rehechos === 1 ? '' : 's'} de volver a generar: dale a «Continuar».`, 7000); }
        if (k.montaje_orden != null || k.montaje_recortes != null || Array.isArray(k.rotulos)) {      // el montaje: orden, recortes y rótulos, con deshacer
          const E = aseguraEdit(); anotaEdit();
          aplicaCorte(E, numeros(k.montaje_orden).length ? k.montaje_orden : E.items.filter((x) => x.on).map((x) => x.i + 1), k.montaje_recortes);
          if (Array.isArray(k.rotulos)) E.titulos = k.rotulos.slice(0, 20).map((x) => ({ t: String(x?.texto || '').slice(0, 120), a: Math.max(0, Number(x?.desde) || 0), b: Math.max(0.5, Number(x?.hasta) || 3), pos: ['abajo', 'centro', 'arriba'].includes(x?.pos) ? x.pos : 'abajo' })).filter((x) => x.t);
          anotaEdit(); toast('Montaje cambiado. En el Editor lo ves, lo deshaces o lo montas.', 6000);
        }
        save(); paint();
      } };
  }
  setTimeout(avisaDescargas, 2500);      // al abrir la app, aunque se empiece por otra pantalla
  return { show, stored, servidor, servidorCache, traer, editar, personajes: pjSheet, pjNuevo, animar, retocar, editarImagen, deComic, ia, opciones };
}
