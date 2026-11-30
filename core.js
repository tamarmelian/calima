// Calima: utilidades, almacenamiento local y galería (IndexedDB).

export const $ = (sel, root = document) => root.querySelector(sel);

/** h('div.clase', {onclick, ...attrs}, hijos...) */
export function h(spec, props, ...kids) {
  const [tag, ...cls] = spec.split('.');
  const el = document.createElement(tag || 'div');
  if (cls.length) el.className = cls.join(' ');
  if (props && (props instanceof Node || typeof props !== 'object' || Array.isArray(props))) {
    kids.unshift(props);
    props = null;
  }
  for (const [k, v] of Object.entries(props || {})) {
    if (v == null || v === false) continue;
    if (k.startsWith('on')) el.addEventListener(k.slice(2), v);
    else if (k === 'text') el.textContent = v;
    else if (k === 'value') el.value = v;
    else if (k === 'checked') el.checked = !!v;
    else if (k === 'style') Object.assign(el.style, v);
    else el.setAttribute(k, v === true ? '' : v);
  }
  for (const kid of kids.flat(Infinity)) {
    if (kid == null || kid === false) continue;
    el.append(kid instanceof Node ? kid : document.createTextNode(String(kid)));
  }
  return el;
}

// append/replaceChildren que aplanan listas y se saltan null/false.
const clean = (kids) => kids.flat(Infinity).filter((k) => k != null && k !== false);
if (typeof Element !== "undefined") for (const name of ["append", "replaceChildren"]) {
  const orig = Element.prototype[name];
  Element.prototype[name] = function (...kids) { return orig.apply(this, clean(kids)); };
}

export const sleep = (ms) => new Promise((r) => setTimeout(r, ms));

export function uuid() {
  if (crypto.randomUUID) return crypto.randomUUID();
  const b = crypto.getRandomValues(new Uint8Array(16));
  b[6] = (b[6] & 0x0f) | 0x40;
  b[8] = (b[8] & 0x3f) | 0x80;
  const x = [...b].map((v) => v.toString(16).padStart(2, '0')).join('');
  return `${x.slice(0, 8)}-${x.slice(8, 12)}-${x.slice(12, 16)}-${x.slice(16, 20)}-${x.slice(20)}`;
}

export function stamp(d = new Date()) {
  const p = (n) => String(n).padStart(2, '0');
  return `${d.getFullYear()}${p(d.getMonth() + 1)}${p(d.getDate())}-${p(d.getHours())}${p(d.getMinutes())}${p(d.getSeconds())}`;
}

export function fmtBytes(n) {
  if (!n) return '0 MB';
  return n > 1e9 ? (n / 1e9).toFixed(1) + ' GB' : Math.max(1, Math.round(n / 1e6)) + ' MB';
}

export const isIOS = /iPad|iPhone|iPod/.test(navigator.userAgent)
  || (navigator.platform === 'MacIntel' && navigator.maxTouchPoints > 1);

let toastTimer = null;
export function toast(msg, ms = 2600) {
  let el = $('#toast');
  if (!el) {
    el = h('div', { id: 'toast', role: 'status' });
    document.body.append(el);
  }
  el.textContent = msg;
  el.classList.add('on');
  clearTimeout(toastTimer);
  toastTimer = setTimeout(() => el.classList.remove('on'), ms);
}

// ------------------------------------------------------------ localStorage
export const store = {
  get(key, fallback) {
    try {
      const raw = localStorage.getItem('calima.' + key);
      return raw == null ? fallback : JSON.parse(raw);
    } catch { return fallback; }
  },
  set(key, value) {
    try { localStorage.setItem('calima.' + key, JSON.stringify(value)); } catch { /* lleno o bloqueado */ }
  },
};

// ---------------------------------------------------------------- IndexedDB
let dbp = null;
function open() {
  if (!dbp) {
    dbp = new Promise((res, rej) => {
      const rq = indexedDB.open('calima', 1);
      rq.onupgradeneeded = () => {
        rq.result.createObjectStore('items', { keyPath: 'id' });
        rq.result.createObjectStore('blobs');
      };
      rq.onsuccess = () => res(rq.result);
      rq.onerror = () => rej(rq.error);
    });
  }
  return dbp;
}
const done = (tx) => new Promise((res, rej) => {
  tx.oncomplete = () => res();
  tx.onerror = tx.onabort = () => rej(tx.error);
});
const req = (r) => new Promise((res, rej) => {
  r.onsuccess = () => res(r.result);
  r.onerror = () => rej(r.error);
});

/** Trozos de una descarga a medias: se guardan en el dispositivo según llegan, para seguir por donde iba si se corta. */
export const trozos = {
  async put(key, blob) { const db = await open(); const tx = db.transaction('blobs', 'readwrite'); tx.objectStore('blobs').put(blob, key); await done(tx); },
  async get(key) { const db = await open(); return req(db.transaction('blobs').objectStore('blobs').get(key)); },
  async del(keys) { const db = await open(); const tx = db.transaction('blobs', 'readwrite'); for (const k of keys) tx.objectStore('blobs').delete(k); await done(tx); },
};

export const gallery = {
  async put(item, blob) {
    const db = await open();
    const tx = db.transaction(['items', 'blobs'], 'readwrite');
    tx.objectStore('items').put(item);
    tx.objectStore('blobs').put(blob, item.id);
    await done(tx);
  },
  async all() {
    const db = await open();
    const items = await req(db.transaction('items').objectStore('items').getAll());
    return items.sort((a, b) => b.created - a.created);
  },
  async blob(id) {
    const db = await open();
    return req(db.transaction('blobs').objectStore('blobs').get(id));
  },
  async remove(ids) {
    const db = await open();
    const tx = db.transaction(['items', 'blobs'], 'readwrite');
    for (const id of ids) {
      tx.objectStore('items').delete(id);
      tx.objectStore('blobs').delete(id);
    }
    await done(tx);
  },
  async clear() {
    const db = await open();
    const tx = db.transaction(['items', 'blobs'], 'readwrite');
    tx.objectStore('items').clear();
    tx.objectStore('blobs').clear();
    await done(tx);
  },
};

// ------------------------------------------------------------------ imágenes
export async function loadBitmap(blob) {
  if (window.createImageBitmap) {
    try { return await createImageBitmap(blob); } catch { /* cae al <img> */ }
  }
  const url = URL.createObjectURL(blob);
  try {
    const img = new Image();
    img.src = url;
    await img.decode();
    return img;
  } finally { setTimeout(() => URL.revokeObjectURL(url), 1000); }
}

function toBlob(canvas, type, q) {
  return new Promise((res) => canvas.toBlob(res, type, q));
}

/** Miniatura JPEG para la cuadrícula. */
export async function makeThumb(blob, max = 400) {
  try {
    const bmp = await loadBitmap(blob);
    const k = Math.min(1, max / Math.max(bmp.width, bmp.height));
    const c = h('canvas', { width: Math.round(bmp.width * k), height: Math.round(bmp.height * k) });
    c.getContext('2d').drawImage(bmp, 0, 0, c.width, c.height);
    return { thumb: await toBlob(c, 'image/jpeg', 0.8), w: bmp.width, h: bmp.height };
  } catch { return { thumb: null, w: 0, h: 0 }; }
}

/** Recorta al centro y escala la referencia al tamaño del modelo. */
export async function fitImage(blob, w, hh) {
  const bmp = await loadBitmap(blob);
  const c = h('canvas', { width: w, height: hh });
  const k = Math.max(w / bmp.width, hh / bmp.height);
  const dw = bmp.width * k;
  const dh = bmp.height * k;
  c.getContext('2d').drawImage(bmp, (w - dw) / 2, (hh - dh) / 2, dw, dh);
  return toBlob(c, 'image/jpeg', 0.95);
}

export async function toJpeg(blob) {
  const bmp = await loadBitmap(blob);
  const c = h('canvas', { width: bmp.width, height: bmp.height });
  c.getContext('2d').drawImage(bmp, 0, 0);
  return toBlob(c, 'image/jpeg', 0.95);
}

/** Guarda archivos en el dispositivo: hoja de compartir en iPhone, descarga en el resto. */
export async function saveFiles(files) {
  if (isIOS && navigator.canShare && navigator.canShare({ files })) {
    try { await navigator.share({ files }); return true; } catch (e) { if (e.name === 'AbortError') return false; }
  }
  for (const f of files) {
    const url = URL.createObjectURL(f);
    const a = h('a', { href: url, download: f.name });
    document.body.append(a);
    a.click();
    a.remove();
    setTimeout(() => URL.revokeObjectURL(url), 4000);
    await sleep(250);
  }
  return true;
}


/** Pantallas largas: cada apartado (su título h3 y lo que cuelga de él) se convierte en un bloque que se abre y se cierra.
 *  Recuerda cómo lo dejó cada uno; `abiertas` dice cuáles van abiertos de fábrica y `valores` qué se enseña al lado del título cuando está cerrado. */
export function plegar(body, key, abiertas = [], valores = {}) {
  const mine = (store.get('plegado', {}) || {})[key] || {};
  for (const h3 of [...body.children].filter((n) => n.tagName === 'H3' && !n.classList.contains('hpaso'))) {
    const t = h3.textContent.trim();
    const d = document.createElement('details'); d.className = 'sec'; d.open = t in mine ? !!mine[t] : abiertas.includes(t);
    const s = document.createElement('summary'); const b = document.createElement('b'); b.textContent = t; s.append(b);
    if (valores[t]) { const v = document.createElement('small'); v.textContent = valores[t]; s.append(v); }
    d.append(s);
    const mov = []; let n = h3.nextSibling;
    while (n && n.tagName !== 'H3') { mov.push(n); n = n.nextSibling; }
    h3.replaceWith(d); const caja = document.createElement('div'); caja.className = 'sec-in'; caja.append(...mov); d.append(caja);
    d.addEventListener('toggle', () => { const all = store.get('plegado', {}) || {}; all[key] = all[key] || {}; all[key][t] = d.open; store.set('plegado', all); });
  }
}
