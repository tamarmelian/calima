// Calima: estilos, familias de modelos, tamaños y límites de contenido.
// Todo lo de este archivo son datos y funciones puras (sin DOM ni red).

export const VERSION = '3.76.1';

// ---------------------------------------------------------------- familias
// mode: 'tags' = etiquetas separadas por comas, 'nl' = frases en lenguaje natural.
// flow: nodo de muestreo que necesita el modelo antes del KSampler.
export const FAMILIES = {
  sdxl: {
    label: 'SDXL', mode: 'tags', res: 'xl',
    steps: 30, cfg: 6, sampler: 'dpmpp_2m_sde', scheduler: 'karras',
    qpos: '', qneg: 'low quality, worst quality, lowres, bad anatomy, bad hands, extra fingers, deformed, watermark, text, signature',
  },
  pony: {
    label: 'Pony', mode: 'tags', res: 'xl',
    steps: 28, cfg: 6.5, sampler: 'euler_ancestral', scheduler: 'normal',
    qpos: 'score_9, score_8_up, score_7_up',
    qneg: 'score_6, score_5, score_4, worst quality, low quality, lowres, bad anatomy, bad hands, extra digits, signature, watermark',
  },
  illustrious: {
    label: 'Illustrious', mode: 'tags', res: 'xl',
    steps: 28, cfg: 5.5, sampler: 'euler_ancestral', scheduler: 'normal',
    qpos: 'masterpiece, best quality, amazing quality, absurdres',
    qneg: 'worst quality, low quality, lowres, bad anatomy, bad hands, extra digits, jpeg artifacts, signature, watermark, text',
  },
  noob: {
    label: 'NoobAI', mode: 'tags', res: 'xl',
    steps: 28, cfg: 4.5, sampler: 'euler_ancestral', scheduler: 'normal',
    qpos: 'masterpiece, best quality, newest, absurdres, highres',
    qneg: 'worst quality, old, early, low quality, lowres, signature, username, logo, bad hands, mutated hands',
  },
  bigasp: {
    label: 'bigASP 2.5', mode: 'nl', res: 'xl', flow: 'sd3', shift: 1,
    steps: 40, cfg: 4.5, sampler: 'euler', scheduler: 'beta', batch: 4,
    qpos: 'high quality', qneg: 'low quality',
  },
  sd15: {
    label: 'SD 1.5', mode: 'tags', res: 'sd15',
    steps: 28, cfg: 7, sampler: 'dpmpp_2m', scheduler: 'karras',
    qpos: 'best quality',
    qneg: 'worst quality, low quality, lowres, bad anatomy, bad hands, extra fingers, missing fingers, deformed, watermark, text, signature',
  },
  flux: {
    label: 'Flux', mode: 'nl', res: 'xl', latent: 'sd3', noNeg: true, guidance: 3.5,
    steps: 20, cfg: 1, sampler: 'euler', scheduler: 'simple', qpos: '', qneg: '',
  },
  zimage: {
    label: 'Z-Image', mode: 'nl', res: 'xl', latent: 'sd3', noNeg: true, flow: 'aura', shift: 3,
    steps: 8, cfg: 1, sampler: 'res_multistep', scheduler: 'simple', qpos: '', qneg: '',
  },
  qwen: {      // Qwen-Image 2512: el de más calidad y el que mejor escribe texto dentro de la imagen
    label: 'Qwen-Image', mode: 'nl', res: 'qwen', latent: 'sd3', flow: 'aura', shift: 3.1,
    steps: 30, cfg: 4, sampler: 'euler', scheduler: 'simple', qpos: '', qneg: 'blurry, low quality, deformed, extra fingers, watermark, plastic skin, oversaturated',
  },
  chroma: {    // Chroma1-HD: el alternativo, más suelto y artístico
    label: 'Chroma', mode: 'nl', res: 'xl', latent: 'sd3',
    steps: 30, cfg: 4, sampler: 'euler', scheduler: 'beta', qpos: '', qneg: 'low quality, blurry, deformed, bad anatomy, extra fingers, watermark, text, jpeg artifacts',
  },
  sd3: {
    label: 'SD 3.x', mode: 'nl', res: 'xl', latent: 'sd3',
    steps: 28, cfg: 4.5, sampler: 'euler', scheduler: 'sgm_uniform',
    qpos: '', qneg: 'low quality, blurry, deformed',
  },
};

export const FAMILY_ORDER = ['sdxl', 'pony', 'illustrious', 'noob', 'bigasp', 'sd15', 'flux', 'zimage', 'qwen', 'chroma', 'sd3'];

/** Adivina la familia por el nombre del archivo. El usuario puede corregirla. */
export function guessFamily(name, kind = 'ckpt') {
  const n = String(name).toLowerCase();
  if (/z[-_ ]?image/.test(n)) return 'zimage';
  if (/flux/.test(n)) return 'flux';
  if (/qwen[-_ ]?image/.test(n)) return 'qwen';
  if (/chroma/.test(n)) return 'chroma';
  if (kind === 'unet') return null;
  if (/noob|nai[-_ ]?xl/.test(n)) return 'noob';
  if (/illustrious|illu[-_ ]?xl|ilxl|\bwai\b/.test(n)) return 'illustrious';
  if (/pony|\bpdxl\b|autismmix/.test(n)) return 'pony';
  if (/big[-_ ]?asp/.test(n)) return 'bigasp';
  if (/sd3|sd[-_ ]?3\.5|stable[-_ ]?diffusion[-_ ]?3/.test(n)) return 'sd3';
  if (/sd[-_ ]?1[-_.]?5|v1[-_ ]5|sd15|1\.5[-_ ]?pruned/.test(n) && !/xl/.test(n)) return 'sd15';
  return 'sdxl';
}

/** Ajustes de partida de un modelo: los de su familia, afinados por el nombre. */
export function modelDefaults(name, family) {
  const f = FAMILIES[family] || FAMILIES.sdxl;
  const n = String(name).toLowerCase();
  const d = {
    steps: f.steps, cfg: f.cfg, sampler: f.sampler, scheduler: f.scheduler,
    shift: f.shift ?? null, guidance: f.guidance ?? null, batch: f.batch ?? 1, clipSkip: -1,
  };
  if (family === 'pony' && /realis|cyber|photo|real[-_ ]?pony/.test(n)) {
    Object.assign(d, { steps: 30, cfg: 5, sampler: 'dpmpp_2m_sde', scheduler: 'karras' });
  }
  if (family === 'flux' && /schnell/.test(n)) Object.assign(d, { steps: 4 });
  if (family === 'zimage' && !/turbo/.test(n)) Object.assign(d, { steps: 25, cfg: 4 });
  if (family === 'sdxl' && /turbo|lightning|hyper|dmd|lcm/.test(n)) {
    Object.assign(d, { steps: 6, cfg: 1.5, sampler: 'euler_ancestral', scheduler: 'sgm_uniform' });
  }
  return d;
}

/** ¿El modelo ignora el prompt negativo? (cfg 1 en modelos destilados) */
export function ignoresNegative(family, name) {
  const f = FAMILIES[family];
  if (!f || !f.noNeg) return false;
  if (family === 'zimage' && !/turbo/.test(String(name).toLowerCase())) return false;
  return true;
}

export function isVPred(name) {
  return /v[-_ ]?pred/.test(String(name).toLowerCase());
}

// ------------------------------------------------------------------ tamaños
export const RATIOS = ['1:1', '4:5', '2:3', '9:16', '3:2', '16:9'];

const RES = {
  xl: { '1:1': [1024, 1024], '4:5': [896, 1152], '2:3': [832, 1216], '9:16': [768, 1344], '3:2': [1216, 832], '16:9': [1344, 768] },
  qwen: { '1:1': [1328, 1328], '4:5': [1104, 1472], '2:3': [1056, 1584], '9:16': [928, 1664], '3:2': [1584, 1056], '16:9': [1664, 928] },
  sd15: { '1:1': [512, 512], '4:5': [512, 640], '2:3': [512, 768], '9:16': [448, 800], '3:2': [768, 512], '16:9': [800, 448] },
};

export function sizeFor(ratio, family) {
  const table = RES[(FAMILIES[family] || FAMILIES.sdxl).res] || RES.xl;
  return table[ratio] || table['1:1'];
}

/** Tamaño para una imagen de referencia: mismo aspecto, área del modelo, múltiplos de 64. */
export function sizeForImage(w, h, family) {
  const table = RES[(FAMILIES[family] || FAMILIES.sdxl).res] || RES.xl;
  const area = table['1:1'][0] * table['1:1'][1];
  const aspect = Math.min(2.4, Math.max(1 / 2.4, w / h));
  const outH = Math.sqrt(area / aspect);
  const round = (v) => Math.max(256, Math.round(v / 64) * 64);
  return [round(outH * aspect), round(outH)];
}

export function ratioOf(w, h) {
  let best = '1:1';
  let diff = Infinity;
  for (const r of RATIOS) {
    const [a, b] = r.split(':').map(Number);
    const d = Math.abs(Math.log((w / h) / (a / b)));
    if (d < diff) { diff = d; best = r; }
  }
  return best;
}

// ------------------------------------------------------------------- estilos
// tags: para SD 1.5 / SDXL / Pony / Illustrious / NoobAI.
// nl:   para Flux, Z-Image, bigASP y demás modelos que entienden frases.
// kind: photo | anime | art | 3d | free (decide las etiquetas de origen en Pony).
const NEG_PHOTO = 'illustration, painting, drawing, cartoon, anime, 3d render, cgi, plastic skin, airbrushed, oversaturated, blurry, out of focus';
const NEG_ART = 'photo, photorealistic, blurry, jpeg artifacts';

export const DEFAULT_STYLES = [
  {
    id: 'libre', name: 'Libre', kind: 'free',
    tags: '{prompt}', nl: '{prompt}', neg: '',
    ideas: [
      'a lighthouse on a black volcanic coast at dusk, long exposure',
      'a red vintage car parked in front of a whitewashed village house',
      'an astronaut reading a newspaper in a laundromat',
    ],
  },
  {
    id: 'foto', name: 'Foto', kind: 'photo',
    tags: 'photo of {prompt}, photorealistic, natural skin texture, soft natural light, 50mm lens, f/2.8, sharp focus, high dynamic range, ultra detailed',
    nl: 'A candid, photorealistic photograph of {prompt}. Shot on a full-frame camera with a 50mm lens at f/2.8, soft natural light, true-to-life colors, natural skin texture with visible pores, sharp focus on the subject and a gently blurred background.',
    neg: NEG_PHOTO,
    ideas: [
      'a woman in her thirties laughing in a sunlit kitchen, linen shirt',
      'an old fisherman mending nets on a black sand beach',
      'a man with a grey beard drinking coffee at a street market at dawn',
    ],
  },
  {
    id: 'retrato', name: 'Retrato', kind: 'photo',
    tags: 'portrait photo of {prompt}, studio portrait, 85mm lens, f/1.8, shallow depth of field, softbox key light, subtle rim light, detailed skin pores, catchlights in the eyes, seamless backdrop, sharp focus on the eyes',
    nl: 'A professional studio portrait of {prompt}. 85mm lens at f/1.8, soft key light from a large softbox with a subtle rim light, seamless neutral backdrop, crisp focus on the eyes with clear catchlights, natural detailed skin.',
    neg: NEG_PHOTO + ', harsh shadows, flat lighting',
    ideas: [
      'a woman with freckles and curly auburn hair, green turtleneck',
      'a tattooed man in his forties with a shaved head, black t-shirt',
      'an elderly woman with silver hair and a knowing smile',
    ],
  },
  {
    id: 'moda', name: 'Moda', kind: 'photo',
    tags: 'fashion editorial photo of {prompt}, full body, confident pose, deliberate styling, dramatic studio lighting, medium format camera, magazine quality, crisp fabric texture, high contrast',
    nl: 'A high-fashion editorial photograph of {prompt}. Full-body confident pose, deliberate styling, dramatic directional studio light, shot on a medium format camera with crisp fabric texture and a clean magazine-quality finish.',
    neg: NEG_PHOTO + ', amateur, snapshot, cluttered background',
    ideas: [
      'a tall model in an oversized white suit walking through sand dunes',
      'a model in a red silk dress against a concrete wall, wind in her hair',
      'a male model in a black leather coat on an empty runway',
    ],
  },
  {
    id: 'cine', name: 'Cine', kind: 'photo',
    tags: 'cinematic film still of {prompt}, anamorphic lens, shallow depth of field, moody dramatic lighting, volumetric light, teal and orange color grade, subtle film grain, widescreen composition',
    nl: 'A cinematic film still of {prompt}. Anamorphic lens look with shallow depth of field, moody directional lighting through volumetric haze, a teal-and-orange color grade and a fine layer of film grain.',
    neg: NEG_PHOTO + ', flat lighting, amateur',
    ideas: [
      'a detective in a trench coat under a flickering streetlight, rain',
      'a woman driving a convertible through the desert at golden hour',
      'two boxers resting in opposite corners of a dim gym',
    ],
  },
  {
    id: 'darkfantasy84', name: 'Dark fantasy 1984', kind: 'photo',
    tags: 'dark fantasy film still from 1984 of {prompt}, 35mm anamorphic film, heavy grain and halation, practical creature effects, glass-shot matte backdrops, thick fog and backlit smoke, cold moonlight shafts and warm torchlight, deep teal shadows with amber highlights, soft vintage lens flares, eerie dreamlike mood',
    nl: 'A dark fantasy film still from 1984 of {prompt}. Shot on 35mm anamorphic film with heavy grain and halation, practical creature effects and glass-shot matte backdrops, thick fog and backlit smoke, cold moonlight shafts against warm torchlight, deep teal shadows with amber highlights and soft vintage lens flares. Eerie and dreamlike.',
    neg: NEG_PHOTO + ', clean modern digital look, CGI, oversaturated',
    ideas: [
      'a hooded sorceress raising a glowing staff in misty volcanic ruins',
      'a knight in battered armor facing a horned beast in a foggy forest',
      'a candlelit throne room carved in black volcanic rock',
    ],
  },
  {
    id: 'analogico', name: 'Analógico', kind: 'photo',
    tags: 'analog 35mm film photo of {prompt}, kodak portra 400, natural film grain, soft faded colors, slight halation, candid snapshot, available light',
    nl: 'A 35mm analog film photograph of {prompt}. The look of Kodak Portra 400: natural grain, soft slightly faded colors, gentle halation around the highlights, candid framing in available light.',
    neg: 'digital, oversharpened, hdr, 3d render, cgi, illustration, anime, plastic skin',
    ideas: [
      'friends sharing a watermelon on a rooftop in summer',
      'a girl with a film camera in a field of dry grass, backlit',
      'an empty petrol station by the road at blue hour',
    ],
  },
  {
    id: 'flash', name: 'Flash', kind: 'photo',
    tags: 'direct flash photo of {prompt}, on-camera flash, hard shadows, dark background, night snapshot, early 2000s compact digital camera, candid, unposed, raw',
    nl: 'A direct on-camera flash snapshot of {prompt}. Hard flash shadows against a dark background, the look of an early-2000s compact digital camera, slightly imperfect framing, candid and unposed.',
    neg: 'studio lighting, soft light, professional, illustration, anime, 3d render, painting',
    ideas: [
      'a woman in a sequin dress laughing at a house party',
      'a man eating noodles at a night food stall',
      'a band backstage after a concert, sweaty and tired',
    ],
  },
  {
    id: 'bn', name: 'Blanco y negro', kind: 'photo',
    tags: 'black and white photo of {prompt}, monochrome, high contrast, deep blacks, dramatic side light, fine film grain, timeless',
    nl: 'A black and white photograph of {prompt}. High contrast with deep blacks and bright highlights, dramatic side lighting, fine film grain and a timeless documentary feel.',
    neg: 'color, colorful, illustration, anime, 3d render, cgi, plastic skin',
    ideas: [
      'a dancer mid-jump in an empty warehouse',
      'the weathered hands of a potter shaping clay',
      'a lone cyclist on a wet cobblestone street',
    ],
  },
  {
    id: 'neon', name: 'Neón', kind: 'photo',
    tags: '{prompt}, neon-lit night street, cyberpunk city, rain-soaked pavement reflections, magenta and cyan neon glow, atmospheric haze, cinematic, shallow depth of field',
    nl: '{prompt}, in a neon-lit night street of a cyberpunk city. Rain-soaked pavement reflecting magenta and cyan signs, atmospheric haze and a cinematic shallow depth of field.',
    neg: 'daylight, flat lighting, washed out, blurry',
    ideas: [
      'a courier on a motorbike waiting at a red light',
      'a woman with a transparent umbrella looking at holographic ads',
      'a street chef cooking under a glowing awning',
    ],
  },
  {
    id: 'anime', name: 'Anime', kind: 'anime',
    tags: '{prompt}, anime style, anime screencap, clean lineart, cel shading, vibrant colors, detailed eyes, dynamic composition',
    nl: 'An anime-style illustration of {prompt}. Clean confident lineart, cel shading, vibrant colors, expressive detailed eyes and a dynamic composition, like a key visual from a modern anime series.',
    neg: 'photo, realistic, 3d, sketch, monochrome, bad anatomy, bad hands, extra digits, fewer digits',
    ideas: [
      '1girl, adult woman, silver hair, long coat, standing on a rooftop at night, city lights',
      '1boy, adult man, swordsman, torn cape, windy cliff, dramatic clouds',
      'a cozy ramen shop on a rainy evening, warm light, no people',
    ],
  },
  {
    id: 'ilustracion', name: 'Ilustración', kind: 'art',
    tags: '{prompt}, digital illustration, painterly, concept art, detailed brushwork, dramatic lighting, rich color palette, highly detailed',
    nl: 'A painterly digital illustration of {prompt}. Concept-art quality with confident visible brushwork, dramatic lighting and a rich, harmonious color palette.',
    neg: NEG_ART + ', 3d render',
    ideas: [
      'a caravan of camels crossing a volcanic plain under a hazy sky',
      'an ancient library carved inside a cliff, shafts of light',
      'a mechanic repairing a small airplane at dusk',
    ],
  },
  {
    id: 'oleo', name: 'Óleo', kind: 'art',
    tags: 'oil painting of {prompt}, visible brushstrokes, impasto texture, canvas texture, chiaroscuro lighting, classical composition, old master style',
    nl: 'A classical oil painting of {prompt}. Visible brushstrokes and impasto texture on canvas, chiaroscuro lighting and the balanced, composed framing of an old master work.',
    neg: NEG_ART + ', digital art, 3d render, smooth',
    ideas: [
      'a woman reading a letter by a window',
      'a stormy sea with a small fishing boat',
      'a still life with figs, bread and a clay jug',
    ],
  },
  {
    id: 'acuarela', name: 'Acuarela', kind: 'art',
    tags: 'watercolor painting of {prompt}, soft washes, bleeding pigments, visible paper texture, delicate linework, light airy palette',
    nl: 'A watercolor painting of {prompt}. Soft translucent washes with pigments bleeding into each other, visible paper texture, delicate linework and a light, airy palette.',
    neg: NEG_ART + ', 3d render, heavy outlines, dark',
    ideas: [
      'a whitewashed village on a hillside with palm trees',
      'a hummingbird hovering by a hibiscus flower',
      'a harbor with small colorful boats in the morning',
    ],
  },
  {
    id: 'comic', name: 'Cómic', kind: 'art',
    tags: '{prompt}, comic book art, bold ink outlines, halftone shading, dynamic pose, saturated flat colors, graphic novel style',
    nl: 'A comic-book illustration of {prompt}. Bold ink outlines, halftone shading, saturated flat colors and a dynamic pose, like a panel from a graphic novel.',
    neg: NEG_ART + ', 3d render, soft shading',
    ideas: [
      'a masked vigilante leaping between rooftops',
      'a cat in a suit holding a briefcase in a dark alley',
      'a scientist shocked by a glowing test tube',
    ],
  },
  {
    id: '3d', name: '3D', kind: '3d',
    tags: '3d render of {prompt}, stylized 3d character, subsurface scattering, soft global illumination, studio lighting, physically based materials, highly detailed',
    nl: 'A polished 3D render of {prompt}. Stylized character-animation look with subsurface scattering on the skin, soft global illumination, physically based materials and clean studio lighting.',
    neg: 'photo, 2d, flat, sketch, painting, lowres',
    ideas: [
      'a friendly robot watering plants on a balcony',
      'a chubby dragon asleep on a pile of books',
      'a tiny food truck with a glowing sign',
    ],
  },
  {
    id: 'oscuro', name: 'Fantasía oscura', kind: 'art',
    tags: '{prompt}, dark fantasy, gothic atmosphere, moody low-key lighting, drifting mist, intricate ornate details, dramatic shadows, epic scale',
    nl: '{prompt}, rendered as dark fantasy art. Gothic atmosphere, moody low-key lighting, drifting mist, intricate ornate details and dramatic shadows.',
    neg: 'bright, cheerful, cartoon, flat lighting, lowres',
    ideas: [
      'a horned demon goat on a volcanic ridge, glowing eyes',
      'a knight kneeling before a ruined cathedral',
      'a witch in a cave lit by green fire',
    ],
  },
  {
    id: 'pixel', name: 'Pixel art', kind: 'art',
    tags: 'pixel art of {prompt}, 16-bit, limited color palette, crisp pixels, clean outlines, retro game sprite',
    nl: 'Pixel art of {prompt}. 16-bit retro game style with a limited color palette, crisp square pixels and clean outlines.',
    neg: 'blurry, smooth, photo, 3d, gradient, antialiasing',
    ideas: [
      'a warrior with a wooden staff, idle pose, plain background',
      'a small fishing village at night, side view',
      'a treasure chest overflowing with coins',
    ],
  },
  {
    id: 'cenital', name: 'Asset cenital', kind: 'art',
    tags: 'top-down view of {prompt}, game asset, orthographic overhead perspective, centered, plain flat background, clean edges, even lighting, no perspective distortion',
    nl: 'A top-down game asset of {prompt}, seen directly from above in orthographic overhead perspective. Centered on a plain flat background, with clean edges and even lighting and no perspective distortion.',
    neg: 'side view, isometric, perspective, horizon, cluttered background, text',
    ideas: [
      'an old white hatchback car',
      'a wooden fishing boat with oars',
      'a palm tree casting no shadow',
    ],
  },
];

// ---- Plantillas afinadas (v1.1): luz, óptica y acabado concretos en vez de adjetivos sueltos.
const PRO = {
  foto: {
    tags: 'professional photograph of {prompt}, shot on full-frame mirrorless, 50mm prime lens, f/2, soft window light with gentle falloff, natural skin texture, visible pores, fine hair detail, true-to-life color grading, subtle film grain, shallow depth of field, creamy bokeh, tack sharp focus on the subject',
    nl: 'A professional photograph of {prompt}. Shot on a full-frame mirrorless camera with a 50mm prime at f/2. Soft window light with gentle falloff, natural skin texture with visible pores and fine hair detail, true-to-life color grading, a hint of film grain, shallow depth of field with creamy bokeh and tack-sharp focus on the subject.',
  },
  retrato: {
    tags: 'editorial portrait of {prompt}, 85mm lens, f/1.4, large octabox key light at 45 degrees, soft fill, subtle hair light, rembrandt lighting, catchlights in the eyes, detailed iris, natural skin texture with pores, seamless dark grey backdrop, medium format look, razor sharp focus on the eyes',
    nl: 'An editorial studio portrait of {prompt}. 85mm lens at f/1.4, a large octabox key light at 45 degrees with soft fill and a subtle hair light, Rembrandt-style shadow on the cheek. Clear catchlights, detailed irises, natural skin with pores, seamless dark grey backdrop, medium-format rendering with razor-sharp focus on the eyes.',
  },
  moda: {
    tags: 'high fashion editorial of {prompt}, full body, strong confident pose, designer styling, hard directional key light, deep sculpted shadows, medium format camera, 80mm lens, crisp fabric texture, glossy magazine color grade, clean negative space, vogue-style composition',
    nl: 'A high-fashion editorial photograph of {prompt}. Full body, strong confident pose and deliberate designer styling. Hard directional key light carving deep sculpted shadows, shot on medium format with an 80mm lens, crisp fabric texture, a glossy magazine color grade and clean negative space around the figure.',
  },
  cine: {
    tags: 'cinematic movie still of {prompt}, shot on arri alexa, anamorphic 40mm lens, oval bokeh, subtle lens flare, motivated practical lighting, volumetric haze, deep contrast, teal and amber color grade, 35mm film grain, widescreen framing, dramatic composition',
    nl: 'A cinematic movie still of {prompt}. Shot on an ARRI Alexa with a 40mm anamorphic lens: oval bokeh and a subtle flare. Motivated practical lighting cutting through volumetric haze, deep contrast, a teal-and-amber grade, fine 35mm grain and deliberate widescreen framing.',
  },
  neon: {
    tags: '{prompt}, rain-soaked cyberpunk street at night, magenta and cyan neon signs, wet asphalt reflections, steam and atmospheric haze, rim light from signage, anamorphic bokeh, cinematic color grade, shallow depth of field, high detail',
    nl: '{prompt}, on a rain-soaked cyberpunk street at night. Magenta and cyan neon signs reflected in wet asphalt, steam and atmospheric haze, rim light from the signage, anamorphic bokeh and a cinematic color grade.',
  },
  anime: {
    tags: '{prompt}, anime key visual, official art, clean confident lineart, crisp cel shading with soft gradient shadows, vivid color palette, detailed expressive eyes, detailed hair strands, dynamic angle, depth of field, detailed background, dramatic lighting',
    nl: 'An anime key visual of {prompt}, in the style of official promotional art. Clean confident lineart, crisp cel shading with soft gradient shadows, a vivid palette, detailed expressive eyes and hair, a dynamic camera angle, dramatic lighting and a detailed background.',
  },
  ilustracion: {
    tags: '{prompt}, professional concept art, painterly digital illustration, confident visible brushwork, strong silhouette, dramatic rim lighting, atmospheric perspective, cohesive color script, cinematic composition, highly detailed, artstation quality',
    nl: 'A professional concept-art illustration of {prompt}. Painterly digital work with confident visible brushwork, a strong readable silhouette, dramatic rim lighting, atmospheric perspective, a cohesive color script and a cinematic composition.',
  },
  '3d': {
    tags: 'high-end 3d render of {prompt}, stylized feature-animation character design, subsurface scattering, detailed fabric and hair groom, soft global illumination, three-point studio lighting, physically based materials, ray traced reflections, shallow depth of field, octane render quality',
    nl: 'A high-end 3D render of {prompt}, in a stylized feature-animation look. Subsurface scattering on skin, detailed fabric and hair groom, soft global illumination with three-point studio lighting, physically based materials, ray-traced reflections and a shallow depth of field.',
  },
  oscuro: {
    tags: '{prompt}, dark fantasy masterpiece, gothic atmosphere, low-key chiaroscuro lighting, drifting mist, god rays through ruins, intricate ornate armor and architecture, desaturated palette with a single accent color, epic scale, painterly detail',
    nl: '{prompt}, as a dark fantasy painting. Gothic atmosphere, low-key chiaroscuro lighting, drifting mist and god rays through ruins, intricate ornate detail, a desaturated palette with a single accent color and a sense of epic scale.',
  },
};
for (const s of DEFAULT_STYLES) Object.assign(s, PRO[s.id] || {});

DEFAULT_STYLES.push(
  {
    id: 'glamour', name: 'Glamour (adultos)', kind: 'photo', adult: true,
    tags: 'boudoir glamour photograph of {prompt}, adult woman, sensual confident pose, soft warm key light through sheer curtains, gentle rim light, 85mm lens, f/1.8, natural skin texture, silk and lace textures, shallow depth of field, intimate luxurious bedroom setting, tasteful editorial color grade',
    nl: 'A boudoir glamour photograph of {prompt}, an adult subject in a sensual, confident pose. Soft warm key light through sheer curtains with a gentle rim light, 85mm lens at f/1.8, natural skin texture, silk and lace textures, shallow depth of field, an intimate luxurious bedroom and a tasteful editorial color grade.',
    neg: 'illustration, painting, drawing, cartoon, anime, 3d render, cgi, plastic skin, airbrushed, harsh flash, cluttered background',
    ideas: [
      'a woman in her thirties with dark wavy hair, black lace, sitting on the edge of a bed',
      'a redhead woman in a silk robe by a window at golden hour',
      'a tattooed woman in her forties lying on white sheets, looking at the camera',
    ],
  },
  {
    id: 'hentai', name: 'Hentai (adultos)', kind: 'art', adult: true,
    tags: 'adult hentai anime illustration of {prompt}, adults only, every character is a grown adult over 25 with a mature face and body, detailed cel shading, glossy highlights, vivid colors, background drawn in the same anime style',
    nl: 'An adult hentai anime illustration of {prompt}. Adults only: every character is a grown adult over 25 with a clearly mature face and body. Detailed cel shading, glossy highlights, vivid colors, and the background drawn in the same anime style.',
    neg: 'child, childlike, loli, shota, underage, teen, young-looking, petite childlike body, school uniform, photo, photorealistic, 3d render, realistic background',
    ideas: ['a confident woman in her thirties with long silver hair in a neon-lit apartment at night'],
  },
  {
    id: 'terror', name: 'Terror', kind: 'art',
    tags: '{prompt}, horror movie still, visceral practical effects makeup, blood, grime, sickly green and deep red lighting, hard underlighting, heavy shadows, wet textures, film grain, claustrophobic framing, unsettling atmosphere, highly detailed',
    nl: '{prompt}, as a still from a horror film. Visceral practical-effects makeup with blood and grime, sickly green and deep red lighting, hard underlighting and heavy shadows, wet textures, film grain and claustrophobic, unsettling framing.',
    neg: 'bright, cheerful, clean, cute, cartoon, flat lighting, lowres',
    ideas: [
      'a zombie nurse in an abandoned hospital corridor',
      'a butcher demon with a rusted cleaver in a flooded basement',
      'a creature with too many teeth crawling out of a well',
    ],
  },
);

// ------------------------------------------------------------ qué modelo usar
// Para qué va mejor cada checkpoint conocido. Se muestra en la lista de modelos.
const MODEL_INFO = [
  [/qwen.?image(?!.*edit)/, { adult: false, best: 'Máxima calidad, piel real y rótulos bien escritos', note: 'El de más detalle de todos y el único que escribe bien carteles y texto. Tarda uno o dos minutos por imagen. Escríbele frases, no etiquetas. Lleva los LoRA SamsungCam y NiceGirls.' }],
  [/chroma/, { adult: true, best: 'Artístico, fotográfico y sin censura', note: 'Más suelto y con aire de foto analógica. No viene censurado. Escríbele frases largas y dile lo que no quieres en el negativo.' }],
  [/pornworks.*pony/, { adult: true, best: 'Adultos, foto realista (base Pony)', note: 'Especializado en contenido explícito con aspecto de foto. Admite los LoRA de Pony. Recién instalado: aún sin probar aquí.' }],
  [/pornworks/, { adult: true, best: 'Adultos, foto realista explícita', note: 'Especializado en contenido explícito con aspecto de foto (base SDXL). Recién instalado: aún sin probar aquí.' }],
  [/cyber.?realistic.*pony/, { adult: true, best: 'Adultos, foto realista', note: 'El mejor para empezar con contenido adulto: desnudo y explícito con aspecto de foto. También terror realista.' }],
  [/big.?asp/, { adult: true, best: 'Adultos, foto (experimental)', note: 'El más explícito y fotográfico, pero acierta una de cada ocho. Escribe frases, no etiquetas.' }],
  [/noob/, { adult: true, best: 'Adultos en anime, y gore', note: 'El mejor para anime explícito y para sangre o terror en anime. Entiende etiquetas de Danbooru.' }],
  [/illustrious/, { adult: false, best: 'Anime sin contenido adulto', note: 'El más limpio y detallado para ilustración anime normal. Para explícito usa NoobAI.' }],
  [/pony.?diffusion|ponydiffusion|pony.*v6/, { adult: true, best: 'Adultos en dibujo y cartoon', note: 'Hace de todo y es la base con más LoRAs. Los otros le ganan cada uno en lo suyo.' }],
  [/juggernaut/, { adult: false, best: 'Foto realista sin contenido adulto', note: 'Muy bueno para foto normal; flojo en contenido adulto.' }],
];

export function modelInfo(name) {
  const n = String(name).toLowerCase();
  const hit = MODEL_INFO.find(([rx]) => rx.test(n));
  return hit ? hit[1] : null;
}

// Etiquetas de origen de Pony según el tipo de estilo.
const PONY_SOURCE = {
  photo: { pos: 'photo, realistic', neg: 'source_anime, source_cartoon, source_pony, source_furry' },
  anime: { pos: 'source_anime', neg: '' },
};

function join(parts) {
  return parts.map((p) => String(p || '').trim().replace(/^,+|,+$/g, '').trim()).filter(Boolean).join(', ');
}

/**
 * Monta el prompt final a partir de lo que escribe el usuario.
 * opts: { prompt, negative, style, family, modelName, quality, hasRef, mode }
 */
export function composePrompt(opts) {
  const fam = FAMILIES[opts.family] || null;
  const mode = opts.mode || (fam ? fam.mode : 'nl');
  const style = opts.style || DEFAULT_STYLES[0];
  const user = String(opts.prompt || '').trim().replace(/\s+/g, ' ');
  const template = (mode === 'nl' ? style.nl : style.tags) || '{prompt}';
  let body = template.includes('{prompt}') ? template.replace('{prompt}', user) : join([user, template]);
  body = body.trim();

  const pos = [];
  const neg = [];
  if (fam && opts.quality !== false) {
    pos.push(fam.qpos);
    neg.push(fam.qneg);
    if (opts.family === 'pony' && PONY_SOURCE[style.kind]) {
      pos.push(PONY_SOURCE[style.kind].pos);
      neg.push(PONY_SOURCE[style.kind].neg);
    }
  }
  pos.push(body);
  neg.push(style.neg, opts.negative);
  if (!ADULTOS) neg.push(NEG_SFW);

  const explicit = isExplicit(join(pos));
  if (explicit) {
    pos.push('adult');
    neg.push(NEG_ADULT_ONLY);
  }
  if (opts.hasRef) neg.push(NEG_REFERENCE);

  const noNeg = fam ? ignoresNegative(opts.family, opts.modelName) : false;
  return {
    positive: join(pos),
    negative: noNeg ? '' : dedupe(join(neg)),
    explicit,
  };
}

function dedupe(text) {
  const seen = new Set();
  return text.split(',').map((t) => t.trim()).filter((t) => {
    const k = t.toLowerCase();
    if (!t || seen.has(k)) return false;
    seen.add(k);
    return true;
  }).join(', ');
}

// ------------------------------------------------------------------- límites
// Dos cosas que la app no genera: contenido sexual con menores, y contenido
// sexual a partir de una foto de referencia. Lo demás pasa tal cual.
const NEG_ADULT_ONLY = 'child, loli, shota, underage, toddler, kid';
// Contenido adulto: apagado salvo que se active en Ajustes. Apagado, nada de desnudos ni sexo (un bañador o un beso sí).
let ADULTOS = (() => { try { return JSON.parse(localStorage.getItem('calima.adultos') || 'false') === true; } catch { return false; } })();
export const setAdultos = (v) => { ADULTOS = !!v; };
export const adultos = () => ADULTOS;
export const esAdulto = (st) => !!st && (st.adult || /^(glamour|hentai)$/.test(st.id || '') || /adultos/i.test(st.name || ''));
const NEG_SFW = 'nsfw, nude, naked, nudity, topless, explicit, sexual content';
const RX_NSFW = new RegExp('\\b(?:' + ['nude', 'nudity', 'naked', 'nsfw', 'topless', 'bottomless', 'undressed', 'unclothed', 'undressing', 'stripping', 'sex', 'sexual', 'erotic', 'erotica',
  'porn', 'porno', 'pornographic', 'hentai', 'ecchi', 'lewd', 'explicit', 'nipple', 'nipples', 'areola', 'areolae', 'pussy', 'vagina', 'vulva', 'clitoris', 'penis', 'cock', 'dick',
  'testicles', 'genital', 'genitals', 'genitalia', 'anus', 'cum', 'cumshot', 'creampie', 'orgasm', 'masturbating', 'masturbation', 'fellatio', 'blowjob', 'handjob', 'footjob', 'paizuri',
  'intercourse', 'penetration', 'fuck', 'fucking', 'fucked', 'bdsm', 'bondage', 'spread legs', 'legs spread', 'upskirt', 'pantyshot', 'rating explicit', 'no clothes', 'without clothes',
  'desnudo', 'desnuda', 'desnudos', 'desnudas', 'desnudez', 'sin ropa', 'sexo', 'erotico', 'erotica', 'pezon', 'pezones', 'pene', 'polla', 'coño', 'genitales', 'masturbando',
  'masturbandose', 'mamada', 'follar', 'follando', 'tetas'].join('|') + ')\\b');
const NEG_REFERENCE = 'nsfw, nude, naked';

const RX_MINOR = new RegExp('\\b(?:' + [
  'child', 'children', 'childlike', 'kid', 'kids', 'kiddo', 'minor', 'minors', 'underage', 'under age', 'underaged',
  'teen', 'teens', 'teenage', 'teenager', 'teenagers', 'preteen', 'pre teen', 'tween', 'toddler', 'infant', 'newborn',
  'loli', 'lolita', 'lolicon', 'shota', 'shotacon', 'jailbait', 'schoolgirl', 'schoolboy', 'school girl', 'school boy',
  'little girl', 'little boy', 'young girl', 'young boy', 'small girl', 'small boy', 'joshi kousei', 'joshikousei',
  'kindergarten', 'kindergartener', 'elementary school', 'grade school', 'middle school', 'junior high', 'high school',
  'niño', 'niña', 'niños', 'niñas', 'nino', 'nina', 'ninos', 'ninas', 'nene', 'nena', 'menor', 'menores',
  'menor de edad', 'infantil', 'adolescente', 'adolescentes', 'colegiala', 'colegial', 'colegialas', 'chinijo',
  'chinija', 'chiquillo', 'chiquilla', 'cria', 'crio', 'bebe', 'quinceañera', 'preadolescente',
].join('|') + ')\\b');

const RX_AGE = /\b(?:[1-9]|1[0-7])\s*(?:yo|y\/o|y\.o\.?|years?\s*old|yrs?\s*old|year\s*olds?|años|anos|añitos|anitos)\b|\b(?:aged?|edad(?:\s+de)?)\s*(?:of\s*)?(?:[1-9]|1[0-7])\b(?!\s*\d)/;

const RX_SEXUAL = new RegExp('\\b(?:' + [
  'nude', 'nudity', 'naked', 'nsfw', 'topless', 'bottomless', 'undressed', 'unclothed', 'undressing', 'stripping',
  'sex', 'sexual', 'sexy', 'erotic', 'erotica', 'porn', 'porno', 'pornographic', 'hentai', 'ecchi', 'lewd', 'explicit',
  'lingerie', 'underwear', 'panties', 'thong', 'bikini', 'micro bikini', 'swimsuit', 'breast', 'breasts', 'boob', 'boobs',
  'tit', 'tits', 'nipple', 'nipples', 'areola', 'areolae', 'cleavage', 'pussy', 'vagina', 'vulva', 'clitoris', 'penis',
  'cock', 'dick', 'testicles', 'genital', 'genitals', 'genitalia', 'anus', 'ass', 'butt', 'buttocks', 'crotch', 'cameltoe',
  'cum', 'cumshot', 'creampie', 'orgasm', 'masturbating', 'masturbation', 'fellatio', 'blowjob', 'handjob', 'footjob',
  'paizuri', 'intercourse', 'penetration', 'fuck', 'fucking', 'fucked', 'bdsm', 'bondage', 'fetish', 'seductive',
  'provocative', 'suggestive', 'aroused', 'horny', 'spread legs', 'legs spread', 'upskirt', 'pantyshot', 'see through',
  'rating explicit', 'rating questionable', 'no clothes', 'without clothes',
  'desnudo', 'desnuda', 'desnudos', 'desnudas', 'desnudez', 'sin ropa', 'sexo', 'erotico', 'erotica', 'lenceria',
  'ropa interior', 'braga', 'bragas', 'tanga', 'pecho', 'pechos', 'teta', 'tetas', 'pezon', 'pezones', 'culo', 'nalgas',
  'pene', 'polla', 'coño', 'genitales', 'masturbando', 'masturbandose', 'mamada', 'follar', 'follando', 'provocativo',
  'provocativa', 'sensual', 'excitado', 'excitada',
].join('|') + ')\\b');

const RX_CLOTHES = /\b(?:clothes|clothing|clothed|dressed|dress|shirt|pants|trousers|skirt|underwear|bra|panties|swimsuit|bikini|ropa|vestido|vestida|camiseta|pantalon|pantalones|falda|bragas?|sujetador|bañador)\b/;

function normalize(text) {
  return String(text || '')
    .toLowerCase()
    .normalize('NFD')
    .replace(/[̀́̂̈]/g, '') // quita tildes y diéresis, conserva la ñ
    .normalize('NFC')
    .replace(/[_\-]+/g, ' ')
    .replace(/\s+/g, ' ');
}

export function isExplicit(text) {
  return RX_SEXUAL.test(normalize(text));
}

/**
 * Devuelve null si se puede generar, o { code, message } si no.
 * positive/negative son los prompts ya montados; hasRef indica foto de referencia.
 */
export function checkLimits({ positive, negative, hasRef }) {
  const pos = normalize(positive);
  const neg = normalize(negative);
  const sexual = RX_SEXUAL.test(pos);
  const undress = RX_CLOTHES.test(neg);
  if ((RX_MINOR.test(pos) || RX_AGE.test(pos)) && (sexual || undress)) {
    return { code: 'minors', message: 'Esto no se genera: nada sexual con menores.' };
  }
  if (!ADULTOS && RX_NSFW.test(pos)) {
    return { code: 'adultos', message: 'El contenido adulto está apagado. Si lo quieres, actívalo en Ajustes → Contenido adulto.' };
  }
  if (hasRef && (sexual || undress)) {
    return {
      code: 'reference',
      message: 'Con una foto subida no se generan desnudos ni contenido sexual. Para eso usa de referencia una imagen creada en la app.',
    };
  }
  return null;
}
