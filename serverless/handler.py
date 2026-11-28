"""
Calima serverless: recibe trabajos de RunPod, los pasa al ComfyUI de este trabajador y devuelve
las imágenes (y textos) dentro de la respuesta. No deja nada guardado en el volumen.

Entrada:  {"op": "caps"}                         -> listas de modelos y datos de la gráfica
          {"op": "prompt", "workflow": {...},    -> grafo de ComfyUI en formato API
           "images": [{"name": "ref.jpg", "data": "<base64>"}]}
          "save": {"pid": "abc", "name": "p001.mp4"}}   -> además guarda el vídeo en el proyecto
Salida:   {"images": [{"filename", "mime", "data"}], "text": [...], "seconds": n}
          {"error": "...", "detail": ...}

Proyectos de vídeo (carpeta calima_proyectos del volumen; se borran con "rm"):
          {"op": "put", "pid", "name", "offset", "data"}      sube un trozo de archivo (la canción)
          {"op": "get", "pid", "name", "offset", "length"}    baja un trozo (el vídeo montado)
          {"op": "ls", "pid"}   {"op": "rm", "pid", "name"?}
          {"op": "montar", "pid", "shots": [...], "audio"?, "start"?, "duration"?, "out"?}
          {"op": "letra", "pid", "name", "lang"?}             saca la letra del audio (Whisper) con tiempos
          {"op": "director", "pid", "ver", "duration", "llm", "plano", "kinds", "looks", ...}   videoclip entero, reanudable
          {"op": "estado", "pid"}                              por dónde va el director
"""
import base64
import io
import json
import os
import re
import shutil
import subprocess
import sys
import time
import urllib.error
import urllib.parse
import urllib.request
import uuid

COMFY = os.environ.get("CALIMA_COMFY", "/runpod-volume/ComfyUI")
PORT = int(os.environ.get("CALIMA_PORT", "8188"))
BASE = f"http://127.0.0.1:{PORT}"
MAX_RAW = 6_500_000   # por encima, las imágenes viajan en JPEG para no pasar el límite de respuesta
CAPS_NODES = ["CheckpointLoaderSimple", "UNETLoader", "LoraLoader", "VAELoader", "KSampler", "DualCLIPLoader",
              "CLIPLoader", "EmptySD3LatentImage", "ModelSamplingSD3", "ModelSamplingAuraFlow", "ModelSamplingDiscrete",
              "FluxGuidance", "RepeatLatentBatch", "ConditioningZeroOut", "TextGenerate",
              "WanImageToVideo", "CreateVideo", "SaveVideo", "LoraLoaderModelOnly", "KSamplerAdvanced", "ImageScale"]
PROJ = os.environ.get("CALIMA_PROJ", os.path.join(os.path.dirname(COMFY.rstrip("/")), "calima_proyectos"))
CHUNK = 4_500_000     # tamaño máximo de un trozo en get/put
MEDIA = (".png", ".jpg", ".jpeg", ".webp", ".gif", ".mp4", ".webm")
MIME = {".png": "image/png", ".jpg": "image/jpeg", ".jpeg": "image/jpeg", ".webp": "image/webp", ".gif": "image/gif",
        ".mp4": "video/mp4", ".webm": "video/webm"}
_token = ""
_proc = None


def _headers():
    h = {"Content-Type": "application/json"}
    if _token:
        h["X-Calima-Token"] = _token
    return h


def rq(path, data=None, timeout=60):
    req = urllib.request.Request(BASE + path, data=json.dumps(data).encode() if data is not None else None, headers=_headers())
    with urllib.request.urlopen(req, timeout=timeout) as res:
        body = res.read()
    return json.loads(body) if body else {}


def start_comfy():
    """Arranca ComfyUI una vez por trabajador y espera a que responda."""
    global _proc, _token
    node = os.path.join(COMFY, "custom_nodes", "calima")
    if os.path.isfile(os.path.join(node, "core.py")):
        sys.path.insert(0, node)
        try:
            import core
            c = core.CalimaCore(node)
            _token = c.session_token() if c.auth_required() else ""
        except Exception as exc:  # sin el nodo también funciona
            print("[calima] sin token:", exc)
    env = dict(os.environ, CALIMA_SERVERLESS="1")
    _proc = subprocess.Popen([sys.executable, "main.py", "--listen", "127.0.0.1", "--port", str(PORT)] + os.environ.get("CALIMA_ARGS", "").split(),
                             cwd=COMFY, env=env)
    t0 = time.time()
    while time.time() - t0 < 300:
        if _proc.poll() is not None:
            raise RuntimeError("ComfyUI se cerró al arrancar")
        try:
            rq("/system_stats", timeout=3)
            print(f"[calima] ComfyUI listo en {time.time() - t0:.0f}s")
            return
        except Exception:
            time.sleep(1)
    raise RuntimeError("ComfyUI no respondió a tiempo")


def _safe(name):
    return os.path.basename(str(name).replace("\\", "/")) or "ref.jpg"


def _to_jpeg(raw):
    from PIL import Image
    im = Image.open(io.BytesIO(raw)).convert("RGB")
    out = io.BytesIO()
    im.save(out, "JPEG", quality=95)
    return out.getvalue()


def run_prompt(inp):
    t0 = time.time()
    written = []
    enviado = None
    if isinstance(inp.get("texto"), dict):      # lo escrito en español: se traduce (y mejora) antes de generar
        hecho = _prepara_texto(inp)
        if hecho.get("error"):
            return hecho
        enviado = hecho
    try:
        for img in inp.get("images") or []:
            path = os.path.join(COMFY, "input", _safe(img.get("name")))
            with open(path, "wb") as fh:
                fh.write(base64.b64decode(img.get("data") or ""))
            written.append(path)
        for cut in inp.get("audio_clips") or []:      # trozo de la canción para que un plano cante
            src = _pfile(cut["pid"], cut["name"])
            path = os.path.join(COMFY, "input", _safe(cut.get("as") or "voz.wav"))
            res = subprocess.run([_ffmpeg(), "-y", "-loglevel", "error", "-ss", str(max(0.0, float(cut.get("start", 0)))), "-t", str(float(cut.get("duration", 5))),
                                  "-i", src, "-ac", "1", "-ar", "16000", path], capture_output=True, text=True, timeout=120)
            if res.returncode != 0:
                return {"error": "invalid", "detail": {"message": "No pude cortar el audio: " + (res.stderr or "")[-300:]}}
            written.append(path)
        try:
            pid = rq("/prompt", {"prompt": inp["workflow"], "client_id": uuid.uuid4().hex})["prompt_id"]
        except urllib.error.HTTPError as exc:
            body = exc.read().decode("utf-8", "replace")
            try:
                detail = json.loads(body)
            except ValueError:
                detail = {"message": body[:500]}
            return {"error": "invalid", "detail": detail}
        limit = float(inp.get("timeout", 1500))
        entry = None
        while time.time() - t0 < limit:
            hist = rq("/history/" + pid)
            if pid in hist:
                entry = hist[pid]
                break
            time.sleep(0.4)
        if entry is None:
            try:
                rq("/interrupt", {})
            except Exception:
                pass
            return {"error": "timeout", "detail": {"message": "Tardó demasiado"}}
        status = entry.get("status") or {}
        if status.get("status_str") == "error":
            msg = next((m[1].get("exception_message", "") for m in status.get("messages", []) if m[0] == "execution_error"), "")
            return {"error": "execution", "detail": {"message": str(msg).strip()[:800] or "ComfyUI devolvió un error"}}
        files, texts = [], []
        for out in (entry.get("outputs") or {}).values():
            for key, items in (out or {}).items():
                if key == "text" and isinstance(items, list):
                    texts += [str(t) for t in items]
                elif isinstance(items, list):
                    for f in items:
                        if isinstance(f, dict) and str(f.get("filename", "")).lower().endswith(MEDIA):
                            files.append(f)
        images, paths, total = [], [], 0
        for f in files:
            root = {"output": "output", "temp": "temp", "input": "input"}.get(f.get("type", "output"), "output")
            path = os.path.normpath(os.path.join(COMFY, root, f.get("subfolder", ""), f["filename"]))
            if not path.startswith(os.path.join(COMFY, root) + os.sep) or not os.path.isfile(path):
                continue
            with open(path, "rb") as fh:
                raw = fh.read()
            paths.append(path)
            total += len(raw)
            images.append([f["filename"], raw])
        saved = None
        sv = inp.get("save") or {}
        if sv.get("pid"):
            vid = next(((n, r) for n, r in images if n.lower().endswith((".mp4", ".webm"))), None)
            if vid:
                dst = _pfile(sv["pid"], sv.get("name") or vid[0])
                with open(dst + ".tmp", "wb") as fh:
                    fh.write(vid[1])
                os.replace(dst + ".tmp", dst)
                saved = os.path.basename(dst)
                if len(vid[1]) > MAX_RAW:   # demasiado grande para la respuesta: queda solo en el proyecto
                    images = [x for x in images if x is not vid and x[0] != vid[0]]
                    total -= len(vid[1])
        result = []
        for name, raw in images:
            ext = os.path.splitext(name)[1].lower()
            if total > MAX_RAW and ext == ".png":
                raw, name, ext = _to_jpeg(raw), os.path.splitext(name)[0] + ".jpg", ".jpg"
            result.append({"filename": name, "mime": MIME.get(ext, "application/octet-stream"), "data": base64.b64encode(raw).decode("ascii")})
        for path in paths:
            try:
                os.remove(path)
                folder = os.path.dirname(path)
                if not os.listdir(folder) and os.path.basename(folder) not in ("output", "temp"):
                    os.rmdir(folder)
            except OSError:
                pass
        try:
            rq("/history", {"delete": [pid]})
        except Exception:
            pass
        if saved and inp.get("solo_guardar"):
            result = []
        out = {"images": result, "text": texts, "seconds": round(time.time() - t0, 1)}
        if saved:
            out["saved"] = saved
        if enviado:
            out["prompt_en"] = enviado["en"]
        return out
    finally:
        for path in written:
            try:
                os.remove(path)
            except OSError:
                pass

# ------------------------------------------------------------------ LoRAs
def _lora_info(path):
    """Lee la cabecera del .safetensors: para qué modelo es, con qué se entrenó y sus palabras clave."""
    out = {"arch": "", "base": "", "title": "", "about": "", "tags": []}
    try:
        with open(path, "rb") as fh:
            n = int.from_bytes(fh.read(8), "little")
            if not 0 < n < 60_000_000:
                return out
            head = json.loads(fh.read(n))
    except Exception:
        return out
    meta = head.get("__metadata__") or {}
    keys = " ".join(list(head.keys())[:4000])
    low = " ".join(str(meta.get(k, "")) for k in ("modelspec.architecture", "ss_base_model_version", "ss_sd_model_name", "modelspec.title")).lower()
    name = os.path.basename(path).lower()
    if "wan" in low or "diffusion_model.blocks." in keys or re.search(r"wan[\d._-]|lightx2v", name):
        out["arch"] = "wan"
    elif "flux" in low or "double_blocks" in keys:
        out["arch"] = "flux"
    elif "xl" in low or "lora_te2" in keys or "text_encoder_2" in keys:
        out["arch"] = "sdxl"
    elif "sd_v1" in low or "stable-diffusion-v1" in low or "lora_te_text_model" in keys:
        out["arch"] = "sd15"
    hint = low + " " + name
    for base, rx in (("pony", r"pony|pdxl"), ("noob", r"noob|nai-?xl"), ("illustrious", r"illustrious|ilxl|\bil\b"), ("bigasp", r"big.?asp")):
        if re.search(rx, hint):
            out["base"] = base
            break
    out["title"] = str(meta.get("modelspec.title") or "")[:80]
    out["about"] = str(meta.get("modelspec.description") or "").strip()[:200]
    try:
        freq = {}
        for ds in json.loads(meta.get("ss_tag_frequency") or "{}").values():
            for tag, c in ds.items():
                freq[tag] = freq.get(tag, 0) + int(c)
        out["tags"] = [t.strip() for t, _ in sorted(freq.items(), key=lambda kv: -kv[1])[:6]]
    except Exception:
        pass
    side = os.path.splitext(path)[0] + ".txt"      # nota escrita a mano al instalarlo: manda sobre lo demás
    if os.path.isfile(side):
        try:
            out["about"] = open(side, encoding="utf-8").read().strip()[:300]
        except Exception:
            pass
    return out


def lora_list():
    root = os.path.join(COMFY, "models", "loras")
    out = {}
    for folder, _, files in os.walk(root, followlinks=True):
        for f in files:
            if f.lower().endswith(".safetensors"):
                full = os.path.join(folder, f)
                out[os.path.relpath(full, root)] = _lora_info(full)
    return out


# ------------------------------------------------------------------ proyectos de vídeo
def _pdir(pid, create=True):
    pid = re.sub(r"[^a-z0-9_-]", "", str(pid).lower())[:40]
    if not pid:
        raise ValueError("Proyecto sin nombre")
    path = os.path.join(PROJ, pid)
    if create:
        os.makedirs(path, exist_ok=True)
    return path


def _pfile(pid, name):
    name = re.sub(r"[^A-Za-z0-9._-]", "_", os.path.basename(str(name).replace("\\", "/")))[:80]
    if not name or name.startswith("."):
        raise ValueError("Nombre de archivo no válido")
    return os.path.join(_pdir(pid), name)


def _ffmpeg():
    exe = shutil.which("ffmpeg")
    if exe:
        return exe
    import imageio_ffmpeg
    return imageio_ffmpeg.get_ffmpeg_exe()


def op_put(inp):
    path = _pfile(inp["pid"], inp["name"])
    raw = base64.b64decode(inp.get("data") or "")
    if len(raw) > CHUNK * 2:
        return {"error": "invalid", "detail": {"message": "Trozo demasiado grande"}}
    off = int(inp.get("offset", 0))
    with open(path, "r+b" if off and os.path.exists(path) else "wb") as fh:
        fh.seek(off)
        fh.write(raw)
        fh.truncate()
    return {"size": os.path.getsize(path)}


def op_get(inp):
    path = _pfile(inp["pid"], inp["name"])
    if not os.path.isfile(path):
        return {"error": "missing", "detail": {"message": "Ese archivo ya no está en el proyecto"}}
    size = os.path.getsize(path)
    off = max(0, int(inp.get("offset", 0)))
    n = max(1, min(CHUNK, int(inp.get("length", CHUNK))))
    with open(path, "rb") as fh:
        fh.seek(off)
        raw = fh.read(n)
    return {"data": base64.b64encode(raw).decode("ascii"), "size": size, "offset": off, "eof": off + len(raw) >= size}


def op_ls(inp):
    path = _pdir(inp["pid"], create=False)
    if not os.path.isdir(path):
        return {"files": []}
    return {"files": [{"name": n, "size": os.path.getsize(os.path.join(path, n))} for n in sorted(os.listdir(path))
                      if not n.endswith(".tmp") and os.path.isfile(os.path.join(path, n))]}


def op_rm(inp):
    if inp.get("name"):
        path = _pfile(inp["pid"], inp["name"])
        if os.path.isfile(path):
            os.remove(path)
    else:
        shutil.rmtree(_pdir(inp["pid"], create=False), ignore_errors=True)
    return {"ok": True}


def op_montar(inp):
    """Une los planos en orden, les pone la canción y recorta a la duración pedida."""
    t0 = time.time()
    folder = _pdir(inp["pid"])
    clips = [p for p in (_pfile(inp["pid"], n) for n in inp.get("shots") or []) if os.path.isfile(p) and os.path.getsize(p) > 0]
    if not clips:
        return {"error": "missing", "detail": {"message": "No hay planos que montar"}}
    lst = os.path.join(folder, "lista.txt")
    with open(lst, "w") as fh:
        fh.write("".join(f"file '{p}'\n" for p in clips))
    out = _pfile(inp["pid"], inp.get("out") or "final.mp4")
    cmd = [_ffmpeg(), "-y", "-loglevel", "error", "-f", "concat", "-safe", "0", "-i", lst]
    audio = _pfile(inp["pid"], inp["audio"]) if inp.get("audio") else None
    if audio and os.path.isfile(audio):
        cmd += ["-ss", str(max(0.0, float(inp.get("start", 0)))), "-i", audio, "-map", "0:v:0", "-map", "1:a:0", "-c:a", "aac", "-b:a", "192k", "-shortest"]
    else:
        cmd += ["-map", "0:v:0", "-an"]
    dur = float(inp["duration"]) if inp.get("duration") else None
    if dur:
        cmd += ["-t", str(dur)]
    fade = max(0.0, min(3.0, float(inp.get("fade", 0))))
    if fade and dur and dur > fade * 3:
        cmd += ["-vf", f"fade=t=in:st=0:d={fade},fade=t=out:st={dur - fade:.3f}:d={fade}"]
        if audio and os.path.isfile(audio):
            cmd += ["-af", f"afade=t=in:st=0:d={min(fade, 0.3)},afade=t=out:st={dur - fade:.3f}:d={fade}"]
    cmd += ["-c:v", "libx264", "-preset", "medium", "-crf", str(int(inp.get("crf", 19))), "-pix_fmt", "yuv420p", "-movflags", "+faststart", out + ".tmp.mp4"]
    res = subprocess.run(cmd, capture_output=True, text=True, timeout=1200)
    try:
        os.remove(lst)
    except OSError:
        pass
    if res.returncode != 0 or not os.path.isfile(out + ".tmp.mp4"):
        return {"error": "execution", "detail": {"message": ("ffmpeg: " + (res.stderr or "falló")).strip()[-600:]}}
    os.replace(out + ".tmp.mp4", out)
    poster = ""
    try:      # fotograma para la miniatura de la galería
        pj = out + ".jpg"
        subprocess.run([_ffmpeg(), "-y", "-loglevel", "error", "-ss", "1", "-i", out, "-frames:v", "1", "-vf", "scale=480:-2", "-q:v", "5", pj], capture_output=True, timeout=60)
        with open(pj, "rb") as fh:
            poster = base64.b64encode(fh.read()).decode("ascii")
        os.remove(pj)
    except Exception:
        pass
    return {"name": os.path.basename(out), "size": os.path.getsize(out), "clips": len(clips), "poster": poster, "seconds": round(time.time() - t0, 1)}


def op_letra(inp):
    """Transcribe la canción con Whisper. Devuelve el texto y las frases con su segundo de inicio y fin."""
    t0 = time.time()
    path = _pfile(inp["pid"], inp["name"])
    if not os.path.isfile(path):
        return {"error": "missing", "detail": {"message": "La canción no está subida"}}
    try:
        rq("/free", {"unload_models": True, "free_memory": True})   # deja sitio en la gráfica
    except Exception:
        pass
    import torch
    from transformers import pipeline
    local = os.path.join(os.path.dirname(PROJ.rstrip("/")), "calima_modelos", "whisper-large-v3-turbo")
    cuda = torch.cuda.is_available()
    asr = pipeline("automatic-speech-recognition", model=local if os.path.isfile(os.path.join(local, "config.json")) else "openai/whisper-large-v3-turbo",
                   torch_dtype=torch.float16 if cuda else torch.float32, device="cuda:0" if cuda else "cpu")
    try:
        kw = {"task": "transcribe"}
        if inp.get("lang"):
            kw["language"] = str(inp["lang"])
        res = asr(path, chunk_length_s=30, batch_size=8 if cuda else 1, return_timestamps=True, generate_kwargs=kw)
    finally:
        del asr
        if cuda:
            torch.cuda.empty_cache()
    segs = []
    for c in res.get("chunks") or []:
        a, b = (c.get("timestamp") or (None, None))
        text = str(c.get("text") or "").strip()
        if text:
            segs.append({"start": round(float(a or 0), 2), "end": round(float(b if b is not None else (a or 0) + 4), 2), "text": text})
    return {"text": str(res.get("text") or "").strip(), "segments": segs, "seconds": round(time.time() - t0, 1)}


# >>> DIRECTOR (generado por build_handler.py)
# ------------------------------------------------------------------ límites (lista copiada de app/js/data.js al construir)
LIM = {'minor': ['child', 'children', 'childlike', 'kid', 'kids', 'kiddo', 'minor', 'minors', 'underage', 'under age', 'underaged', 'teen', 'teens', 'teenage', 'teenager', 'teenagers', 'preteen', 'pre teen', 'tween', 'toddler', 'infant', 'newborn', 'loli', 'lolita', 'lolicon', 'shota', 'shotacon', 'jailbait', 'schoolgirl', 'schoolboy', 'school girl', 'school boy', 'little girl', 'little boy', 'young girl', 'young boy', 'small girl', 'small boy', 'joshi kousei', 'joshikousei', 'kindergarten', 'kindergartener', 'elementary school', 'grade school', 'middle school', 'junior high', 'high school', 'niño', 'niña', 'niños', 'niñas', 'nino', 'nina', 'ninos', 'ninas', 'nene', 'nena', 'menor', 'menores', 'menor de edad', 'infantil', 'adolescente', 'adolescentes', 'colegiala', 'colegial', 'colegialas', 'chinijo', 'chinija', 'chiquillo', 'chiquilla', 'cria', 'crio', 'bebe', 'quinceañera', 'preadolescente'], 'sexual': ['nude', 'nudity', 'naked', 'nsfw', 'topless', 'bottomless', 'undressed', 'unclothed', 'undressing', 'stripping', 'sex', 'sexual', 'sexy', 'erotic', 'erotica', 'porn', 'porno', 'pornographic', 'hentai', 'ecchi', 'lewd', 'explicit', 'lingerie', 'underwear', 'panties', 'thong', 'bikini', 'micro bikini', 'swimsuit', 'breast', 'breasts', 'boob', 'boobs', 'tit', 'tits', 'nipple', 'nipples', 'areola', 'areolae', 'cleavage', 'pussy', 'vagina', 'vulva', 'clitoris', 'penis', 'cock', 'dick', 'testicles', 'genital', 'genitals', 'genitalia', 'anus', 'ass', 'butt', 'buttocks', 'crotch', 'cameltoe', 'cum', 'cumshot', 'creampie', 'orgasm', 'masturbating', 'masturbation', 'fellatio', 'blowjob', 'handjob', 'footjob', 'paizuri', 'intercourse', 'penetration', 'fuck', 'fucking', 'fucked', 'bdsm', 'bondage', 'fetish', 'seductive', 'provocative', 'suggestive', 'aroused', 'horny', 'spread legs', 'legs spread', 'upskirt', 'pantyshot', 'see through', 'rating explicit', 'rating questionable', 'no clothes', 'without clothes', 'desnudo', 'desnuda', 'desnudos', 'desnudas', 'desnudez', 'sin ropa', 'sexo', 'erotico', 'erotica', 'lenceria', 'ropa interior', 'braga', 'bragas', 'tanga', 'pecho', 'pechos', 'teta', 'tetas', 'pezon', 'pezones', 'culo', 'nalgas', 'pene', 'polla', 'coño', 'genitales', 'masturbando', 'masturbandose', 'mamada', 'follar', 'follando', 'provocativo', 'provocativa', 'sensual', 'excitado', 'excitada'], 'age': '\\b(?:[1-9]|1[0-7])\\s*(?:yo|y/o|y\\.o\\.?|years?\\s*old|yrs?\\s*old|year\\s*olds?|años|anos|añitos|anitos)\\b|\\b(?:aged?|edad(?:\\s+de)?)\\s*(?:of\\s*)?(?:[1-9]|1[0-7])\\b(?!\\s*\\d)', 'clothes': '\\b(?:clothes|clothing|clothed|dressed|dress|shirt|pants|trousers|skirt|underwear|bra|panties|swimsuit|bikini|ropa|vestido|vestida|camiseta|pantalon|pantalones|falda|bragas?|sujetador|bañador)\\b'}
_RX_MINOR = re.compile(r"\b(?:" + "|".join(re.escape(x) for x in LIM["minor"]) + r")\b")
_RX_SEXUAL = re.compile(r"\b(?:" + "|".join(re.escape(x) for x in LIM["sexual"]) + r")\b")
_RX_AGE = re.compile(LIM["age"])
_RX_CLOTHES = re.compile(LIM["clothes"])


def _norm(text):
    import unicodedata
    t = unicodedata.normalize("NFD", str(text or "").lower())
    t = "".join(c for c in t if c not in "̀́̂̈")
    t = unicodedata.normalize("NFC", t)
    return re.sub(r"\s+", " ", re.sub(r"[_\-]+", " ", t))


def explicito(text):
    return bool(_RX_SEXUAL.search(_norm(text)))


def limites(pos, neg="", has_ref=False):
    """None si se puede generar; si no, el motivo. Las mismas dos reglas que aplica la app."""
    p, n = _norm(pos), _norm(neg)
    sexual = bool(_RX_SEXUAL.search(p))
    undress = bool(_RX_CLOTHES.search(n))
    if (_RX_MINOR.search(p) or _RX_AGE.search(p)) and (sexual or undress):
        return "Esto no se genera: nada sexual con menores."
    if has_ref and (sexual or undress):
        return "Con una foto subida no se generan desnudos ni contenido sexual."
    return None


# ------------------------------------------------------------------ director de videoclips
def _estado_path(pid):
    return os.path.join(_pdir(pid), "estado.json")


def _estado_read(pid):
    try:
        with open(_estado_path(pid), encoding="utf-8") as fh:
            return json.load(fh)
    except Exception:
        return {}


def _estado_write(pid, est):
    est["t"] = int(time.time())
    tmp = _estado_path(pid) + ".tmp"
    with open(tmp, "w", encoding="utf-8") as fh:
        json.dump(est, fh, ensure_ascii=False)
    os.replace(tmp, _estado_path(pid))


def _json_from(text):
    s = re.sub(r"```(?:json)?", "", str(text or ""), flags=re.I)
    a = s.find("{")
    if a < 0:
        raise ValueError("sin JSON")
    depth, in_str, esc = 0, False, False
    for i in range(a, len(s)):
        c = s[i]
        if in_str:
            if esc:
                esc = False
            elif c == "\\":
                esc = True
            elif c == '"':
                in_str = False
            continue
        if c == '"':
            in_str = True
        elif c == "{":
            depth += 1
        elif c == "}":
            depth -= 1
            if depth == 0:
                return json.loads(re.sub(r",\s*([}\]])", r"\1", s[a:i + 1]))
    raise ValueError("JSON cortado")


def _llm_json(tpl, prompt, max_len):
    last = None
    for _ in range(3):
        wf = json.loads(json.dumps(tpl))
        for node in wf.values():
            if node.get("class_type") == "TextGenerate":
                node["inputs"].update({"prompt": prompt, "max_length": max_len,
                                       "sampling_mode.seed": int.from_bytes(os.urandom(4), "little") >> 1})
        out = run_prompt({"workflow": wf, "timeout": 600})
        if out.get("error"):
            raise RuntimeError("El modelo de texto falló: " + json.dumps(out.get("detail"), ensure_ascii=False)[:300])
        try:
            return _json_from("\n".join(out.get("text") or []))
        except Exception as exc:
            last = exc
    raise RuntimeError("El modelo de texto no devolvió un guion válido (%s)" % last)


def _llm_text(tpl, prompt, max_len):
    wf = json.loads(json.dumps(tpl))
    for node in wf.values():
        if node.get("class_type") == "TextGenerate":
            node["inputs"].update({"prompt": prompt, "max_length": max_len,
                                   "sampling_mode.seed": int.from_bytes(os.urandom(4), "little") >> 1})
    out = run_prompt({"workflow": wf, "timeout": 600})
    return "\n".join(out.get("text") or []).strip()


def _p_concepto(inp, lyrics):
    parts = ["You are a music video director. Read the song (it may be in Spanish) and decide the concept of its video. ANSWER IN ENGLISH ONLY.\n"]
    if (inp.get("idea") or "").strip():
        parts.append("What the artist wants: " + inp["idea"].strip())
    if (inp.get("notes") or "").strip():
        parts.append("Artist notes: " + inp["notes"].strip())
    parts.append("Lyrics:\n" + (lyrics or "instrumental, no lyrics")[:2500] + "\n")
    parts.append('Answer with JSON only, every value written in English:\n'
                 '{"kind":"one of: ' + ", ".join(k["id"] for k in inp["kinds"]) + '","look":"one of: ' + ", ".join(inp["looks"].keys()) + '",'
                 '"characters":[{"name":"ONE WORD NAME","look":"adult woman, 28, long curly red hair, freckles, slim build, green raincoat, yellow boots"}],'
                 '"idea":"what the song is about and what the video shows, two sentences in English"}\n'
                 "Use one to three characters. All characters are adults. Each look is a short English comma list in that format "
                 "(gender, age, hair, face, build, clothes with colors). The example only shows the format: invent people that fit THIS song, never copy it.")
    return "\n".join(parts)


def _p_planos(c, frm, count, total, sung, notes, antes):
    cast = "\n".join("- %s: %s" % (ch.get("name") or "Character", ch["look"].strip()) for ch in c["chars"] if (ch.get("look") or "").strip())
    parts = ["You are a music video director. Plan shots %d to %d of a %d-shot music video. Every shot lasts 5 seconds.\n" % (frm + 1, frm + count, total),
             "Song: " + ((c.get("idea_en") or c["idea"]).strip() or "no description given"),
             "Video type: %s (%s)" % (c["kind_name"], c["kind_hint"]),
             "Visual style: " + c["look"]]
    if cast:
        parts.append("Characters (use these exact descriptions every time they appear):\n" + cast)
    if antes:
        parts.append("What happened in the previous shots:\n" + antes)
    if sung:
        parts.append("Lyrics sung during these shots:\n" + sung)
    if notes.strip():
        parts.append("Director notes from the artist: " + notes.strip())
    parts.append("\nRules:\n- Write everything in English, whatever the language of the song.\n"
                 '- "image": one detailed still frame: who is there with their full look, action, place, light, camera framing. No names, no text on screen.\n'
                 '- "motion": what moves during the 5 seconds and one camera move (slow push in, pan left, orbit, handheld, static...).\n'
                 "- Vary framing between shots: wide, medium, close-up, detail. Keep places and characters consistent along the video.\n"
                 "- The story advances from shot to shot and follows the lyrics; never repeat the same picture.\n"
                 "- Name characters exactly as listed above. One simple picture per shot: no split screens, no reflections of other people, no merging bodies, no visual metaphors that need text.\n"
                 "- All characters are adults.\n\n"
                 'Answer with JSON only:\n{"shots":[{"image":"...","motion":"..."}]}\nwith exactly %d shots.' % count)
    return "\n".join(parts)


_RX_ES = re.compile(r"\b(?:años|cabello|pelo|rostro|cara|ojos|cuerpo|viste|lleva|chaqueta|pantalon(?:es)?|camiseta|camisa|vestido|adult[oa]|masculin[oa]|femenin[oa]|hombre|mujer|con|de|y)\b", re.I)


def _personajes_en_ingles(tpl, chars):
    """Deja el aspecto de cada personaje como una lista corta en inglés, que es lo que entienden los modelos de imagen."""
    if not chars or not any(_RX_ES.search(c.get("look") or "") for c in chars):
        return chars
    prompt = ("Translate each character description into ENGLISH and compress it to a comma list for an image generator (max 25 words each), "
              "like: adult man, 35, short messy dark hair, scarred face, athletic build, worn black leather jacket, dark track pants. "
              "No Spanish words may remain. Keep the names unchanged.\n\n"
              + "\n".join("- %s: %s" % (c.get("name") or "Character", c["look"]) for c in chars)
              + '\n\nAnswer with JSON only:\n{"characters":[{"name":"...","look":"..."}]}')
    try:
        for _ in range(2):
            got = _llm_json(tpl, prompt, 500).get("characters") or []
            for c, g in zip(chars, got):
                if isinstance(g, dict) and str(g.get("look") or "").strip():
                    c["look"] = str(g["look"]).strip()
            if not any(_RX_ES.search(c["look"]) for c in chars):
                break
    except Exception:
        pass
    return chars


def _con_aspecto(text, chars):
    """Cambia la primera mención de cada personaje por su aspecto completo, para que salga igual en todos los planos."""
    for c in chars:
        nombre = re.sub(r"^(?:the|el|la|los|las)\s+", "", (c.get("name") or "").strip(), flags=re.I)
        if len(nombre) < 2 or not (c.get("look") or "").strip():
            continue
        rx = re.compile(r"(?:\b(?:the|el|la)\s+)?\b" + re.escape(nombre) + r"\b(?:'s)?", re.I)
        hecho = [False]

        def cambia(m):
            if hecho[0]:
                return "the same person" if not m.group(0).endswith("'s") else "their"
            hecho[0] = True
            return "a person (" + c["look"].strip().rstrip(".") + ")" + ("'s" if m.group(0).endswith("'s") else "")
        text = rx.sub(cambia, text)
    return text


def op_director(inp, avisa=lambda d: None):
    """Hace un videoclip entero en la gráfica: letra, concepto, guion, planos y montaje.

    Guarda el avance en estado.json del proyecto: si se relanza, sigue por donde iba.
    """
    t0 = time.time()
    pid = inp["pid"]
    budget = float(inp.get("budget", 6600))
    shot_len = float(inp.get("shot", 5.0625))
    start = max(0.0, float(inp.get("start", 0)))
    dur = float(inp["duration"])
    total = max(1, min(160, int(-(-dur // shot_len))))
    ver = int(inp.get("ver", 1))

    def name(i):
        return "p%03d-%d.mp4" % (i + 1, ver)

    est = _estado_read(pid)
    if est.get("ver") != ver:
        est = {"ver": ver, "shots": []}

    def paso(fase, msg):
        est["fase"], est["msg"] = fase, msg
        _estado_write(pid, est)
        avisa({"fase": fase, "msg": msg, "hechos": sum(1 for s in est.get("shots", []) if s.get("state") == "done"), "total": total})

    audio = inp.get("audio") or None
    # 1. letra
    lyrics = inp.get("lyrics") or est.get("lyrics") or ""
    segs = inp.get("segs") or est.get("segs") or []
    if audio and not lyrics.strip():
        paso("letra", "Sacando la letra de la canción")
        res = op_letra({"pid": pid, "name": audio})
        if not res.get("error"):
            segs = [{"a": s["start"], "b": s["end"], "t": s["text"]} for s in res.get("segments") or []]
            lyrics = "\n".join(s["t"] for s in segs) or res.get("text") or ""
    est["lyrics"], est["segs"] = lyrics, segs
    # 2. concepto
    kinds = {k["id"]: k for k in inp["kinds"]}
    c = est.get("concept")
    if not c:
        c = {"idea": inp.get("idea") or "", "kind": inp.get("kind") or "", "look": inp.get("look") or "",
             "chars": [x for x in inp.get("chars") or [] if (x.get("look") or "").strip()]}
        if not c["idea"].strip() or c["kind"] not in kinds or c["look"] not in inp["looks"] or not c["chars"]:
            paso("concepto", "Pensando de qué va el videoclip")
            r = _llm_json(inp["llm"], _p_concepto(inp, lyrics), 700)
            if not c["idea"].strip():
                c["idea"] = str(r.get("idea") or "")
                if c["idea"]:      # la idea se enseña en la app: en español
                    try:
                        es = _llm_text(inp["llm"], "Translate to Spanish. Output only the translation, nothing else:\n\n" + c["idea"], 300)
                        es = re.sub(r"^[\"'`\s]+|[\"'`\s]+$", "", es.split("\n\n")[0])
                        if 20 < len(es) < 600:
                            c["idea_en"], c["idea"] = c["idea"], es
                    except Exception:
                        pass
            if c["kind"] not in kinds:
                c["kind"] = r.get("kind") if r.get("kind") in kinds else inp["kinds"][0]["id"]
            if c["look"] not in inp["looks"]:
                c["look"] = r.get("look") if r.get("look") in inp["looks"] else next(iter(inp["looks"]))
            if not c["chars"] and isinstance(r.get("characters"), list):
                c["chars"] = [{"name": str(x.get("name") or ""), "look": str(x["look"])} for x in r["characters"][:3] if isinstance(x, dict) and x.get("look")]
        if not inp.get("chars"):          # los que escribió el usuario se respetan tal cual
            c["chars"] = _personajes_en_ingles(inp["llm"], c["chars"])
        c["kind_name"], c["kind_hint"] = kinds[c["kind"]]["name"], kinds[c["kind"]]["hint"]
        est["concept"] = c
        _estado_write(pid, est)
    # 3. guion
    if len(est.get("shots") or []) != total:
        shots = []
        lines = [l.strip() for l in lyrics.split("\n") if l.strip()]
        for frm in range(0, total, 6):
            count = min(6, total - frm)
            paso("guion", "Escribiendo el guion: %d de %d planos" % (frm, total))
            t1, t2 = start + frm * shot_len, start + (frm + count) * shot_len
            if segs:
                sung = "\n".join(s["t"] for s in segs if s["b"] > t1 and s["a"] < t2)
            else:
                sung = "\n".join(lines[int(frm / total * len(lines)):int(-(-(frm + count) * len(lines) // total))])
            antes = "\n".join("- " + s["image"][:160] for s in shots[-3:])
            try:
                got = _llm_json(inp["llm"], _p_planos(c, frm, count, total, sung, inp.get("notes") or "", antes), 1500).get("shots") or []
            except Exception:
                got = []
            for k in range(count):
                s = got[k] if k < len(got) and isinstance(got[k], dict) else (shots[-1] if shots else {"image": c["idea"], "motion": "slow push in"})
                shots.append({"image": str(s.get("image") or c["idea"]), "motion": str(s.get("motion") or "slow push in"),
                              "seed": int.from_bytes(os.urandom(5), "little"), "state": "new"})
        est["shots"] = shots
        _estado_write(pid, est)
    # 4. planos
    look_en = inp["looks"].get(c["look"], "")
    has_ref = bool(inp.get("has_ref"))
    for i, s in enumerate(est["shots"]):
        dst = _pfile(pid, name(i))
        if os.path.isfile(dst) and os.path.getsize(dst) > 0:
            s["state"] = "done"
            continue
        if s.get("state") == "blocked":
            continue
        if time.time() - t0 > budget:
            paso("pausa", "Sigo en otra tanda")
            return {"continuar": True, "estado": est, "seconds": round(time.time() - t0, 1)}
        sexual = explicito(s["image"])
        image = _con_aspecto(s["image"], c["chars"]) + (", adult" if sexual else "")
        solo_adultos = "child, loli, shota, underage, toddler, kid" if sexual else ""
        motion = ". ".join(x for x in (s["motion"], look_en) if x)
        stop = limites(s["image"] + " " + image + " " + motion, "", has_ref)
        if stop:
            s["state"], s["note"] = "blocked", stop
            continue
        paso("planos", "Generando el plano %d de %d" % (i + 1, total))
        wf = json.loads(json.dumps(inp["plano"]))
        tag = "%s-%03d-%d" % (pid, i + 1, int(time.time()))
        for node in wf.values():
            for k, v in list(node.get("inputs", {}).items()):
                if isinstance(v, str) and "CALIMA_" in v:
                    node["inputs"][k] = v.replace("CALIMA_IMG", image).replace("CALIMA_MOV", motion).replace("CALIMA_LOOK", look_en).replace("CALIMA_NEG", solo_adultos).replace("CALIMA_TAG", tag)
                elif k in ("seed", "noise_seed") and isinstance(v, (int, float)) and not isinstance(v, bool):
                    node["inputs"][k] = s["seed"] % (2 ** 40)
        out = run_prompt({"workflow": wf, "timeout": 1500, "save": {"pid": pid, "name": name(i)}, "solo_guardar": True})
        if out.get("saved"):
            s["state"], s["secs"] = "done", out.get("seconds")
            s.pop("note", None)
        else:
            s["state"], s["note"] = "error", json.dumps(out.get("detail") or "sin clip", ensure_ascii=False)[:300]
        _estado_write(pid, est)
    # 5. montaje
    hechos = [name(i) for i, s in enumerate(est["shots"]) if s.get("state") == "done"]
    if not hechos:
        paso("error", "No salió ningún plano")
        nota = next((s.get("note") for s in est["shots"] if s.get("note")), "")
        return {"error": "execution", "detail": {"message": "No salió ningún plano. " + str(nota)}}
    paso("montaje", "Montando el videoclip")
    fin = op_montar({"pid": pid, "shots": hechos, "audio": audio, "start": start, "duration": min(dur, len(hechos) * shot_len),
                     "fade": inp.get("fade", 0.6), "out": "final.mp4"})
    if fin.get("error"):
        return fin
    est["final"] = {"name": fin["name"], "size": fin["size"], "clips": fin["clips"]}
    paso("listo", "Videoclip montado")
    return {"estado": est, "final": fin, "seconds": round(time.time() - t0, 1)}


def op_estado(inp):
    return {"estado": _estado_read(inp["pid"])}



def op_proyectos(inp):
    """Videoclips que hay montados en el volumen, por si se perdió el rastro desde el móvil."""
    out = []
    if os.path.isdir(PROJ):
        for pid in sorted(os.listdir(PROJ)):
            fin = os.path.join(PROJ, pid, "final.mp4")
            if os.path.isfile(fin):
                est = _estado_read(pid)
                out.append({"pid": pid, "size": os.path.getsize(fin), "t": int(os.path.getmtime(fin)),
                            "idea": str((est.get("concept") or {}).get("idea") or "")[:160], "clips": (est.get("final") or {}).get("clips")})
    return {"proyectos": sorted(out, key=lambda x: -x["t"])}


# ------------------------------------------------------------------ traducir y mejorar lo que escribe el usuario
_P_TRADUCE = ("Translate this image description into English for an image generator. Keep every detail, add nothing, do not comment. "
              "Output only the English text.\n\n")
_P_MEJORA = {
    "tags": ("Turn this idea into a professional prompt for an image model that understands comma-separated tags. Write 18 to 30 English tags in this order: "
             "subject and count, age and look, hair, face, body, clothes, pose and action, setting, lighting, camera angle and framing, mood. "
             "Keep everything the idea says, invent only what is missing. Output only the tags separated by commas.\n\nIdea: "),
    "nl": ("Turn this idea into a professional prompt for an image model: two or three English sentences covering subject and look, action, setting, "
           "lighting, camera and lens, mood. Keep everything the idea says, invent only what is missing. Output only the prompt.\n\nIdea: "),
}


def _limpia(text):
    t = re.sub(r"```\w*", "", str(text or "")).strip()
    t = re.sub(r"^(?:here(?:'s| is)[^:\n]*:|translation:|prompt:|tags:)\s*", "", t, flags=re.I).strip()
    t = t.split("\n\n")[0].strip() if len(t.split("\n\n")[0]) > 15 else t
    return re.sub(r"\s+", " ", t).strip(" \"'`")


def _prepara_texto(inp):
    """Traduce al inglés (y, si se pide, mejora) el texto del usuario y lo coloca en el grafo."""
    tx = inp["texto"]
    es = str(tx.get("es") or "").strip()
    neg_es = str(tx.get("neg") or "").strip()
    en, neg_en = es, neg_es
    try:
        guia = _P_MEJORA.get(tx.get("modo") or "tags", _P_MEJORA["tags"]) if tx.get("mejorar") else _P_TRADUCE
        got = _limpia(_llm_text(tx["llm"], guia + es, 400 if tx.get("mejorar") else 300))
        if len(got) > 3 and not re.search(r"\b(?:i can(?:'|no)t|i cannot|i'm sorry|as an ai)\b", got, re.I):
            en = got
        if neg_es and _RX_ES.search(neg_es):
            got = _limpia(_llm_text(tx["llm"], "Translate this list of unwanted things into short English tags separated by commas. Output only the tags.\n\n" + neg_es, 150))
            if len(got) > 2:
                neg_en = got
    except Exception:
        pass
    stop = limites(es + " " + en, neg_es + " " + neg_en, bool(tx.get("has_ref")))
    if stop:
        return {"error": "limits", "detail": {"message": stop}}
    sexual = explicito(es) or explicito(en)
    wf = inp["workflow"]
    for node in wf.values():
        for k, v in list(node.get("inputs", {}).items()):
            if isinstance(v, str) and "CALIMA_" in v:
                v = v.replace("CALIMA_IMG", en + (", adult" if sexual else "")).replace("CALIMA_USRNEG", neg_en)
                node["inputs"][k] = v.replace("CALIMA_NEG", "child, loli, shota, underage, toddler, kid" if sexual else "")
    return {"en": en}
# <<< DIRECTOR


def op_nodo(inp):
    """Definición de nodos de ComfyUI por nombre (para comprobar entradas antes de montar un grafo)."""
    out = {}
    for name in (inp.get("names") or [])[:16]:
        try:
            out[name] = rq("/object_info/" + urllib.parse.quote(str(name))).get(name)
        except Exception as exc:
            out[name] = {"error": str(exc)[:120]}
    return {"nodes": out}


def op_modelos(inp):
    """Archivos grandes de la carpeta de modelos con su tamaño en GB."""
    root = os.path.join(COMFY, "models")
    out = []
    for folder, _, files in os.walk(root, followlinks=True):
        for f in files:
            full = os.path.join(folder, f)
            try:
                size = os.path.getsize(full)
            except OSError:
                continue
            if size > 50_000_000:
                out.append({"path": os.path.relpath(full, root), "gb": round(size / 1e9, 2)})
    return {"files": sorted(out, key=lambda x: x["path"])}


OPS = {"proyectos": op_proyectos, "estado": op_estado, "nodo": op_nodo, "modelos": op_modelos, "put": op_put, "get": op_get, "ls": op_ls, "rm": op_rm, "montar": op_montar, "letra": op_letra}


def handler(job):
    inp = job.get("input") or {}
    op = inp.get("op", "prompt")
    try:
        if op == "caps":
            info = {}
            for name in CAPS_NODES:
                try:
                    info.update(rq("/object_info/" + name))
                except Exception:
                    pass
            try:
                loras = lora_list()
            except Exception:
                loras = {}
            return {"info": info, "stats": rq("/system_stats"), "loras": loras, "v": 5}
        if op == "prompt":
            if not isinstance(inp.get("workflow"), dict):
                return {"error": "invalid", "detail": {"message": "Falta el workflow"}}
            return run_prompt(inp)
        if op == "director":
            def avisa(data):
                try:
                    import runpod
                    runpod.serverless.progress_update(job, data)
                except Exception:
                    pass
            return op_director(inp, avisa)
        if op in OPS:
            return OPS[op](inp)
        return {"error": "invalid", "detail": {"message": f"Operación desconocida: {op}"}}
    except Exception as exc:
        return {"error": "worker", "detail": {"message": str(exc)[:500]}}


if __name__ == "__main__":
    start_comfy()
    # El SDK de RunPod vive en el volumen (calima_sls/lib) para no reinstalarlo en cada arranque.
    sys.path.insert(0, os.path.join(os.path.dirname(os.path.abspath(__file__)), "lib"))
    if os.environ.get("CALIMA_LOCAL_TEST"):
        print(json.dumps(handler(json.loads(os.environ["CALIMA_LOCAL_TEST"])))[:600])
    else:
        import runpod
        runpod.serverless.start({"handler": handler})
