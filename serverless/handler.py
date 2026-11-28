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
        out = {"images": result, "text": texts, "seconds": round(time.time() - t0, 1)}
        if saved:
            out["saved"] = saved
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


OPS = {"nodo": op_nodo, "modelos": op_modelos, "put": op_put, "get": op_get, "ls": op_ls, "rm": op_rm, "montar": op_montar, "letra": op_letra}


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
            return {"info": info, "stats": rq("/system_stats"), "loras": loras}
        if op == "prompt":
            if not isinstance(inp.get("workflow"), dict):
                return {"error": "invalid", "detail": {"message": "Falta el workflow"}}
            return run_prompt(inp)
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
