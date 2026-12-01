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
              "WanImageToVideo", "CreateVideo", "SaveVideo", "LoraLoaderModelOnly", "KSamplerAdvanced", "ImageScale", "UpscaleModelLoader"]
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
    try:                                        # guion para abrir ComfyUI con su pantalla desde un Pod con este mismo volumen (LTX Director a mano)
        guion = os.path.join(os.path.dirname(COMFY.rstrip("/")), "abrir_comfy.sh")
        if not os.path.isfile(guion) or _GUION not in open(guion, encoding="utf-8").read():
            with open(guion, "w", encoding="utf-8") as fh:
                fh.write(_GUION)
            os.chmod(guion, 0o755)
    except Exception as exc:
        print("[calima] guion:", exc)
    try:                                        # dependencias de los paquetes de nodos añadidos: se reponen si el trabajador nace sin ellas
        _pip_nodos(_nodos_reqs())
    except Exception as exc:
        print("[calima] nodos:", exc)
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


_AQUI = os.path.dirname(os.path.abspath(__file__))
_GUION = """#!/bin/bash
# Calima: abre ComfyUI con su pantalla en el puerto 8188, desde un Pod que tenga montado este volumen.
# Sirve para usar a mano el LTX Director y los flujos oficiales. Uso:  bash /workspace/abrir_comfy.sh
R="$(cd "$(dirname "$0")" && pwd)"
cd "$R/ComfyUI" || { echo "No encuentro ComfyUI en $R"; exit 1; }
export PIP_CACHE_DIR="$R/pip_cache"
pip install -q -r requirements.txt
for f in custom_nodes/*/requirements.txt; do pip install -q -r "$f" || echo "aviso: $f"; done
mkdir -p user/default/workflows/LTX-2.5-oficiales user/default/workflows/LTX-Director
cp -n custom_nodes/ComfyUI-LTXVideo/example_workflows/2.5/*.json user/default/workflows/LTX-2.5-oficiales/ 2>/dev/null
cp -n custom_nodes/WhatDreamsCost-ComfyUI/example_workflows/*.json user/default/workflows/LTX-Director/ 2>/dev/null
exec python main.py --listen 0.0.0.0 --port 8188
"""
_PACKS = {"ltxvideo": "Lightricks/ComfyUI-LTXVideo", "kjnodes": "kijai/ComfyUI-KJNodes", "director": "WhatDreamsCost/WhatDreamsCost-ComfyUI",
          "msr": "liconstudio/ComfyUI-LTX2.5-MSR"}


def _nodos_reqs():
    try:
        with open(os.path.join(_AQUI, "nodos.json"), encoding="utf-8") as fh:
            return list(json.load(fh).get("reqs") or [])
    except Exception:
        return []


def _pip_nodos(reqs):
    """Instala lo que piden los paquetes de nodos, sin dejar que cambien torch ni numpy. Un sello evita repetirlo mientras el entorno siga vivo."""
    import sysconfig, hashlib
    lib = sysconfig.get_paths()["purelib"]
    cons = os.path.join(_AQUI, "nodos_constraints.txt")
    notas = []
    for r in reqs:
        if not os.path.isfile(r):
            continue
        sello = os.path.join(lib, ".calima_" + hashlib.md5((r + str(int(os.path.getmtime(r)))).encode()).hexdigest()[:12])
        if os.path.isfile(sello):
            continue
        cmd = [sys.executable, "-m", "pip", "install", "-q", "--no-input", "-r", r] + (["-c", cons] if os.path.isfile(cons) else [])
        res = subprocess.run(cmd, capture_output=True, text=True, timeout=1500)
        notas.append({"req": r.replace(COMFY, ""), "ok": res.returncode == 0, "log": (res.stderr or res.stdout or "")[-500:]})
        if res.returncode == 0:
            try:
                open(sello, "w").close()
            except OSError:
                pass
    return notas


def op_nodos(inp):
    """Instala paquetes de nodos de una lista cerrada en el ComfyUI del volumen y lo reinicia. Sin «packs» solo cuenta cómo está el entorno."""
    import shutil, sysconfig, zipfile, tempfile
    global _proc
    cn = os.path.join(COMFY, "custom_nodes")
    git = shutil.which("git")
    info = {"python": sys.executable, "prefix": sys.prefix, "purelib": sysconfig.get_paths()["purelib"], "git": bool(git),
            "instalados": sorted(x for x in os.listdir(cn) if os.path.isdir(os.path.join(cn, x)) and not x.startswith("__")), "reqs": [r.replace(COMFY, "") for r in _nodos_reqs()]}
    packs = [p for p in (inp.get("packs") or []) if p in _PACKS]
    if packs:
        cons = os.path.join(_AQUI, "nodos_constraints.txt")
        if not os.path.isfile(cons):
            fr = subprocess.run([sys.executable, "-m", "pip", "freeze"], capture_output=True, text=True, timeout=120).stdout
            fijos = [l for l in fr.splitlines() if re.match(r"^(torch|torchvision|torchaudio|numpy|xformers)==", l)]
            with open(cons, "w", encoding="utf-8") as fh:
                fh.write("\n".join(fijos) + "\n")
        reqs, hechos = _nodos_reqs(), []
        for p in packs:
            repo = _PACKS[p]
            dst = os.path.join(cn, repo.split("/")[1])
            try:
                if os.path.isdir(os.path.join(dst, ".git")) and git:
                    res = subprocess.run([git, "-C", dst, "pull", "--ff-only"], capture_output=True, text=True, timeout=300)
                    nota = "actualizado" if res.returncode == 0 else "pull: " + (res.stderr or "")[-200:]
                elif os.path.isdir(dst) and not inp.get("forzar"):
                    nota = "ya estaba"
                elif git:
                    res = subprocess.run([git, "clone", "--depth", "1", "https://github.com/%s" % repo, dst], capture_output=True, text=True, timeout=600)
                    nota = "instalado" if res.returncode == 0 else "clone: " + (res.stderr or "")[-200:]
                else:
                    tmp = tempfile.mkdtemp(dir=cn, prefix="__tmp")
                    z = os.path.join(tmp, "p.zip")
                    with urllib.request.urlopen("https://github.com/%s/archive/HEAD.zip" % repo, timeout=300) as r, open(z, "wb") as fh:
                        shutil.copyfileobj(r, fh)
                    with zipfile.ZipFile(z) as zf:
                        zf.extractall(tmp)
                    raiz = next(os.path.join(tmp, x) for x in os.listdir(tmp) if os.path.isdir(os.path.join(tmp, x)))
                    if os.path.isdir(dst):
                        shutil.rmtree(dst)
                    shutil.move(raiz, dst)
                    shutil.rmtree(tmp, ignore_errors=True)
                    nota = "instalado (zip)"
                rq_txt = os.path.join(dst, "requirements.txt")
                if os.path.isfile(rq_txt) and rq_txt not in reqs:
                    reqs.append(rq_txt)
            except Exception as exc:
                nota = "fallo: " + str(exc)[:200]
            hechos.append({"pack": p, "repo": repo, "nota": nota})
        with open(os.path.join(_AQUI, "nodos.json"), "w", encoding="utf-8") as fh:
            json.dump({"reqs": reqs}, fh)
        info["hechos"] = hechos
        info["pip"] = _pip_nodos(reqs)
    if inp.get("quitar") in _PACKS and not packs:          # vuelta atrás: aparta el paquete sin borrarlo
        dst = os.path.join(cn, _PACKS[inp["quitar"]].split("/")[1])
        if os.path.isdir(dst):
            os.rename(dst, dst + ".disabled")
            info["quitado"] = inp["quitar"]
    if packs or inp.get("reiniciar") or info.get("quitado"):
        try:
            _proc.terminate()
            _proc.wait(timeout=40)
        except Exception:
            try:
                _proc.kill()
            except Exception:
                pass
        t0 = time.time()
        start_comfy()
        info["reinicio_s"] = round(time.time() - t0)
    prob = {}
    for name in (inp.get("probar") or [])[:24]:
        try:
            prob[name] = bool(rq("/object_info/" + urllib.parse.quote(str(name))).get(name))
        except Exception:
            prob[name] = False
    info["nodos"] = prob
    return info


def _safe(name):
    return os.path.basename(str(name).replace("\\", "/")) or "ref.jpg"


def _to_jpeg(raw, q=95, esc=1.0):
    from PIL import Image
    im = Image.open(io.BytesIO(raw)).convert("RGB")
    if esc < 1:
        im = im.resize((max(1, round(im.width * esc)), max(1, round(im.height * esc))), Image.LANCZOS)
    out = io.BytesIO()
    im.save(out, "JPEG", quality=q)
    return out.getvalue()


TOPE_RESP = 7_000_000   # RunPod corta las respuestas de /run hacia los 10 MB (en base64 un tercio más)


def _encaja(images):
    """Que la respuesta quepa siempre: PNG→JPEG y, si una imagen enorme (ampliada ×4) aún no entra, menos calidad y luego menos tamaño."""
    total = sum(len(r) for _, r in images)
    pngs = [i for i, (n, _) in enumerate(images) if n.lower().endswith(".png")]
    if total <= MAX_RAW or not pngs:
        return images
    resto = total - sum(len(images[i][1]) for i in pngs)
    for q, esc in ((95, 1), (90, 1), (85, 1), (85, .8), (82, .64), (80, .5), (75, .35)):
        conv = {i: _to_jpeg(images[i][1], q, esc) for i in pngs}
        if resto + sum(len(r) for r in conv.values()) <= TOPE_RESP:
            break
    return [[os.path.splitext(n)[0] + ".jpg", conv[i]] if i in conv else [n, r] for i, (n, r) in enumerate(images)]


def _ram_usada():
    """Fracción de la memoria del contenedor ocupada por procesos (sin contar la caché de disco, que se suelta sola)."""
    try:
        mx = open("/sys/fs/cgroup/memory.max").read().strip()
        if mx.isdigit():
            anon = 0
            for line in open("/sys/fs/cgroup/memory.stat"):
                if line.startswith("anon "):
                    anon = int(line.split()[1])
                    break
            return anon / float(mx)
    except Exception:
        pass
    try:
        mx = int(open("/sys/fs/cgroup/memory/memory.limit_in_bytes").read())
        for line in open("/sys/fs/cgroup/memory/memory.stat"):
            if line.startswith("rss "):
                return int(line.split()[1]) / float(mx) if mx < (1 << 50) else 0.0
    except Exception:
        pass
    return 0.0


def _alivia_memoria(umbral=0.85):      # solo cuando va de verdad al límite: soltar modelos obliga a recargarlos (1-2 min cada vez) y con 0.6 lo hacía en casi todos los trabajos
    """Tantos modelos grandes distintos (imagen, vídeo, texto) acaban llenando la memoria y matando ComfyUI: si va justa, se sueltan los que no se usan antes de seguir."""
    try:
        if _ram_usada() >= umbral:
            rq("/free", {"unload_models": True, "free_memory": True}, timeout=20)
            time.sleep(2)
            return True
    except Exception:
        pass
    return False


def _comfy_muerto():
    try:
        if _proc is None or _proc.poll() is not None:
            return True
        rq("/system_stats", timeout=5)
        return False
    except Exception:
        return True


_CAIDAS = []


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
        for cp in inp.get("copias") or []:            # archivos del proyecto que el grafo necesita leer (imagen del modelo, tramo anterior)
            path = os.path.join(COMFY, "input", _safe(cp.get("as") or cp["name"]))
            shutil.copyfile(_pfile(cp["pid"], cp["name"]), path)
            written.append(path)
        for cut in inp.get("audio_clips") or []:      # trozo de la canción para que un plano cante
            src = _pfile(cut["pid"], cut["name"])
            path = os.path.join(COMFY, "input", _safe(cut.get("as") or "voz.wav"))
            res = subprocess.run([_ffmpeg(), "-y", "-loglevel", "error", "-ss", str(max(0.0, float(cut.get("start", 0)))), "-t", str(float(cut.get("duration", 5))),
                                  "-i", src, "-ac", "1", "-ar", "16000", path], capture_output=True, text=True, timeout=120)
            if res.returncode != 0:
                return {"error": "invalid", "detail": {"message": "No pude cortar el audio: " + (res.stderr or "")[-300:]}}
            written.append(path)
        limit = float(inp.get("timeout", 1500))
        entry = None
        for intento in range(2):                     # si ComfyUI se muere a mitad (casi siempre por memoria), se reinicia y el trabajo se repite una vez
            _alivia_memoria()
            caida = False
            try:
                pid = rq("/prompt", {"prompt": inp["workflow"], "client_id": uuid.uuid4().hex})["prompt_id"]
            except urllib.error.HTTPError as exc:
                body = exc.read().decode("utf-8", "replace")
                try:
                    detail = json.loads(body)
                except ValueError:
                    detail = {"message": body[:500]}
                return {"error": "invalid", "detail": detail}
            except Exception:
                caida = True
            while not caida and time.time() - t0 < limit:
                try:
                    hist = rq("/history/" + pid)
                except Exception:
                    if _comfy_muerto():
                        caida = True
                        break
                    time.sleep(2)
                    continue
                if pid in hist:
                    entry = hist[pid]
                    break
                time.sleep(0.4)
            if not caida:
                break
            _CAIDAS.append(time.time())
            print("[calima] ComfyUI se cayó durante el trabajo (intento %d)" % (intento + 1))
            if not _comfy_vivo() or intento == 1:
                return {"error": "caida", "detail": {"message": "La gráfica se quedó sin memoria a mitad del trabajo y ComfyUI se cerró. Ya está reiniciado: lánzalo otra vez."}}
            t0 = time.time()
        if entry is None:
            try:
                rq("/interrupt", {})
            except Exception:
                pass
            return {"error": "timeout", "detail": {"message": "Tardó demasiado"}}
        status = entry.get("status") or {}
        if status.get("status_str") == "error":
            em = next((m[1] for m in status.get("messages", []) if m[0] == "execution_error" and isinstance(m[1], dict)), {})
            msg = str(em.get("exception_message", "")).strip()
            if msg and em.get("node_type") and inp.get("con_nodo"):
                msg = "%s: %s" % (em["node_type"], msg)
            return {"error": "execution", "detail": {"message": msg[:800] or "ComfyUI devolvió un error", "nodo": em.get("node_type"), "traza": "".join(em.get("traceback") or [])[-700:]}}
        files, texts = [], []
        for out in (entry.get("outputs") or {}).values():
            for key, items in (out or {}).items():
                if key == "text" and isinstance(items, list):
                    texts += [str(t) for t in items]
                elif isinstance(items, list):
                    for f in items:
                        if isinstance(f, dict) and str(f.get("filename", "")).lower().endswith(MEDIA):
                            files.append(f)
        # los nodos que cargan vídeo o audio enseñan también su archivo de entrada: eso no es un resultado
        files = [f for f in files if f.get("type", "output") != "input"]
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
        for name, raw in _encaja(images):
            ext = os.path.splitext(name)[1].lower()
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


def op_mejora(inp):
    """Pasa un vídeo entero por una pasada de IA (restaurar metraje viejo, subir detalle) a trozos de 5 segundos y lo vuelve a unir con su sonido. Reanudable: los trozos ya hechos no se repiten."""
    import math
    pid = inp["pid"]
    src = _pfile(pid, inp["name"])
    if not os.path.isfile(src) or not isinstance(inp.get("wf"), dict):
        return {"error": "missing", "detail": {"message": "Falta el vídeo o la pasada que hay que darle"}}
    info = subprocess.run([_ffmpeg(), "-i", src], capture_output=True, text=True, timeout=60).stderr or ""
    m = re.search(r"Duration: (\d+):(\d+):([\d.]+)", info)
    dur = (int(m.group(1)) * 3600 + int(m.group(2)) * 60 + float(m.group(3))) if m else 0.0
    if dur < 0.3:
        return {"error": "bad", "detail": {"message": "No pude leer ese vídeo"}}
    TR = 121 / 24.0
    tope = max(1, min(12, int(inp.get("trozos", 6))))
    n = min(tope, int(math.ceil(dur / TR - 0.02)))
    pasada = re.sub(r"[^a-z0-9]", "", str(inp.get("id") or "mj").lower())[:8] or "mj"
    base = re.sub(r"\.\w+$", "", os.path.basename(src))
    desc = re.sub(r"\s+", " ", str(inp.get("desc") or "")).strip()[:600] or "the scene of the source video"
    hechos = []
    for k in range(n):
        pieza = "%s-t%03d.mp4" % (base, k)
        salida = "%s-%s-t%03d.mp4" % (base, pasada, k)
        if not (os.path.isfile(_pfile(pid, salida)) and os.path.getsize(_pfile(pid, salida)) > 1000):
            if not os.path.isfile(_pfile(pid, pieza)):      # cada trozo, a 24 fps y relleno hasta 121 fotogramas repitiendo el último (el final se recorta al unir)
                res = subprocess.run([_ffmpeg(), "-y", "-loglevel", "error", "-ss", "%.4f" % (k * TR), "-i", src, "-an", "-vf", "fps=24,tpad=stop_mode=clone:stop_duration=6", "-frames:v", "121",
                                      "-c:v", "libx264", "-preset", "veryfast", "-crf", "12", "-pix_fmt", "yuv420p", _pfile(pid, pieza)], capture_output=True, text=True, timeout=600)
                if res.returncode != 0:
                    return {"error": "ffmpeg", "detail": {"message": "No pude trocear el vídeo: " + (res.stderr or "")[-200:]}}
            tag = "%s%s%03d" % (re.sub(r"[^a-z0-9]", "", base.lower())[:20], pasada, k)
            copias = [{"pid": pid, "name": pieza, "as": tag + ".mp4"}]
            if isinstance(inp.get("aspecto"), dict):        # De maqueta a película: Qwen Edit pinta antes el primer fotograma con el aspecto final
                look = "%s-%s-t%03d-look.png" % (base, pasada, k)
                if not os.path.isfile(_pfile(pid, look)):
                    f0 = "%s-t%03d-f0.png" % (base, k)
                    subprocess.run([_ffmpeg(), "-y", "-loglevel", "error", "-i", _pfile(pid, pieza), "-frames:v", "1", _pfile(pid, f0)], capture_output=True, timeout=120)
                    wa = json.loads(json.dumps(inp["aspecto"]))
                    for node in wa.values():
                        for kk, v in list(node.get("inputs", {}).items()):
                            if isinstance(v, str) and "CALIMA_" in v:
                                node["inputs"][kk] = v.replace("CALIMA_FOTO", tag + "-f0.png").replace("CALIMA_DESC", desc).replace("CALIMA_TAG", tag + "lk")
                    ra = run_prompt({"workflow": wa, "timeout": 900, "copias": [{"pid": pid, "name": f0, "as": tag + "-f0.png"}]})
                    img = next((x for x in ra.get("images") or [] if str(x.get("mime", "")).startswith("image/")), None)
                    try:
                        os.remove(_pfile(pid, f0))
                    except OSError:
                        pass
                    if not img:
                        return {"error": "ia", "detail": {"message": "No pude pintar el primer fotograma del trozo %d. %s" % (k + 1, json.dumps(ra.get("detail") or ra.get("error") or "", ensure_ascii=False)[:200])}}
                    with open(_pfile(pid, look), "wb") as fh:
                        fh.write(base64.b64decode(img["data"]))
                copias.append({"pid": pid, "name": look, "as": tag + "-look.png"})
            wf = json.loads(json.dumps(inp["wf"]))
            for node in wf.values():
                for kk, v in list(node.get("inputs", {}).items()):
                    if isinstance(v, str) and "CALIMA_" in v:
                        node["inputs"][kk] = v.replace("CALIMA_VID", tag + ".mp4").replace("CALIMA_TAG", tag).replace("CALIMA_DESC", desc).replace("CALIMA_LOOK", tag + "-look.png")
            res = run_prompt({"workflow": wf, "timeout": 2400, "save": {"pid": pid, "name": salida}, "solo_guardar": True, "copias": copias})
            if not res.get("saved"):
                return {"error": "ia", "detail": {"message": "Falló el trozo %d de %d (los anteriores quedan hechos: vuelve a lanzarlo y sigue desde ahí). %s" % (k + 1, n, json.dumps(res.get("detail") or "", ensure_ascii=False)[:160])}, "hechos": len(hechos), "total": n}
        hechos.append(_pfile(pid, salida))
    out = _pfile(pid, inp.get("out") or (base + "-" + pasada + ".mp4"))
    lst = os.path.join(_pdir(pid), base + "-" + pasada + ".txt")
    with open(lst, "w") as fh:
        fh.write("".join("file '%s'\n" % p for p in hechos))
    cmd = [_ffmpeg(), "-y", "-loglevel", "error", "-f", "concat", "-safe", "0", "-i", lst, "-i", src, "-map", "0:v:0", "-map", ("0:a:0?" if inp.get("audio_nuevo") else "1:a:0?"), "-t", "%.3f" % min(dur, n * TR),
           "-c:v", "libx264", "-preset", "medium", "-crf", "17", "-pix_fmt", "yuv420p", "-c:a", "aac", "-b:a", "192k", "-movflags", "+faststart", out + ".tmp.mp4"]
    res = subprocess.run(cmd, capture_output=True, text=True, timeout=3600)
    try:
        os.remove(lst)
    except OSError:
        pass
    if res.returncode != 0 or not os.path.isfile(out + ".tmp.mp4"):
        return {"error": "ffmpeg", "detail": {"message": "No pude unir los trozos: " + (res.stderr or "")[-200:]}}
    os.replace(out + ".tmp.mp4", out)
    for k in range(n):                                  # los trozos de trabajo ya no hacen falta
        for nm in ("%s-t%03d.mp4" % (base, k), "%s-%s-t%03d.mp4" % (base, pasada, k), "%s-%s-t%03d-look.png" % (base, pasada, k)):
            try:
                os.remove(_pfile(pid, nm))
            except OSError:
                pass
    return {"saved": os.path.basename(out), "size": os.path.getsize(out), "trozos": n, "segundos": round(min(dur, n * TR), 1), "recortado": dur > n * TR + 0.3}


def op_minis(inp):
    """Miniatura de cada plano ya rodado (un fotograma de hacia la mitad) para el guion gráfico. Se guarda al lado del clip y solo se rehace si el clip cambia."""
    out = {}
    for name in (inp.get("names") or [])[:80]:
        try:
            p = _pfile(inp["pid"], name)
        except Exception:
            continue
        if not os.path.isfile(p) or os.path.getsize(p) < 1000:
            continue
        ancho = max(120, min(640, int(inp.get("ancho") or 240)))
        mini = p + (".mini.jpg" if ancho == 240 else ".mini%d.jpg" % ancho)
        if not os.path.isfile(mini) or os.path.getmtime(mini) < os.path.getmtime(p):
            salto = [] if name.lower().endswith((".jpg", ".jpeg", ".png", ".webp")) else ["-ss", "2"]
            subprocess.run([_ffmpeg(), "-y", "-loglevel", "error"] + salto + ["-i", p, "-frames:v", "1", "-vf", "scale=%d:-2" % ancho, "-q:v", "5", mini], capture_output=True, timeout=60)
        if os.path.isfile(mini) and os.path.getsize(mini) > 0:
            with open(mini, "rb") as fh:
                out[name] = base64.b64encode(fh.read()).decode("ascii")
    return {"minis": out}


def op_alfa(inp):
    """Recorta el sujeto de un clip con su mate (blanco = sujeto) y lo deja listo para un juego: hoja de sprites PNG con transparencia, los fotogramas sueltos en un zip y, si se puede, un WebM con canal alfa."""
    import math
    import zipfile
    pid = inp["pid"]
    src, mate = _pfile(pid, inp["name"]), _pfile(pid, inp["mate"])
    if not (os.path.isfile(src) and os.path.isfile(mate)):
        return {"error": "missing", "detail": {"message": "Falta el clip o su mate"}}
    base = re.sub(r"\.\w+$", "", os.path.basename(src))
    fps = max(4, min(30, int(inp.get("fps", 12))))
    alto = max(64, min(1080, int(inp.get("alto", 384)))) // 2 * 2
    cols = max(1, min(16, int(inp.get("cols", 8))))
    info = subprocess.run([_ffmpeg(), "-i", mate], capture_output=True, text=True, timeout=30).stderr or ""
    m = re.search(r"Video:.*?\b(\d{3,4})x(\d{3,4})\b", info)
    if not m:
        return {"error": "bad", "detail": {"message": "No pude leer el mate"}}
    mw, mh = int(m.group(1)), int(m.group(2))
    folder = _pdir(pid)
    tmp = os.path.join(folder, base + "-png")
    shutil.rmtree(tmp, ignore_errors=True)
    os.makedirs(tmp)
    # el clip se encuadra igual que el mate (que se hizo recortando al centro), se le pega el mate como canal alfa y se baja a los fotogramas por segundo del juego
    grafo = ("[0:v]scale=%d:%d:force_original_aspect_ratio=increase:flags=lanczos,crop=%d:%d,format=rgba[c];"
             "[1:v]format=gray,curves=all='0/0 0.08/0 0.92/1 1/1'[m];[c][m]alphamerge,fps=%d,scale=-2:%d:flags=lanczos[o]" % (mw, mh, mw, mh, fps, alto))
    res = subprocess.run([_ffmpeg(), "-y", "-loglevel", "error", "-i", src, "-i", mate, "-filter_complex", grafo, "-map", "[o]", os.path.join(tmp, "%04d.png")], capture_output=True, text=True, timeout=900)
    frames = sorted(f for f in os.listdir(tmp) if f.endswith(".png"))
    if res.returncode != 0 or not frames:
        return {"error": "ffmpeg", "detail": {"message": "No pude recortar el clip: " + (res.stderr or "")[-300:]}}
    n = len(frames)
    rows = int(math.ceil(n / float(cols)))
    hoja = base + "-sprites.png"
    res = subprocess.run([_ffmpeg(), "-y", "-loglevel", "error", "-framerate", str(fps), "-i", os.path.join(tmp, "%04d.png"), "-vf", "tile=%dx%d:color=0x00000000" % (cols, rows), "-frames:v", "1", _pfile(pid, hoja)], capture_output=True, text=True, timeout=600)
    if res.returncode != 0:
        return {"error": "ffmpeg", "detail": {"message": "No pude montar la hoja de sprites: " + (res.stderr or "")[-300:]}}
    info = subprocess.run([_ffmpeg(), "-i", os.path.join(tmp, frames[0])], capture_output=True, text=True, timeout=30).stderr or ""
    m = re.search(r"Video:.*?\b(\d{2,4})x(\d{2,4})\b", info)
    fw, fh = (int(m.group(1)), int(m.group(2))) if m else (0, alto)
    zname = base + "-png.zip"
    with zipfile.ZipFile(_pfile(pid, zname), "w", zipfile.ZIP_STORED) as z:
        for f in frames:
            z.write(os.path.join(tmp, f), f)
    webm = base + "-alfa.webm"
    res = subprocess.run([_ffmpeg(), "-y", "-loglevel", "error", "-framerate", str(fps), "-i", os.path.join(tmp, "%04d.png"), "-c:v", "libvpx-vp9", "-pix_fmt", "yuva420p", "-b:v", "0", "-crf", "28", "-an", _pfile(pid, webm)], capture_output=True, text=True, timeout=900)
    if res.returncode != 0 or not os.path.isfile(_pfile(pid, webm)):
        webm = None
    shutil.rmtree(tmp, ignore_errors=True)
    tam = lambda nm: os.path.getsize(_pfile(pid, nm)) if nm else 0
    return {"hoja": hoja, "hoja_size": tam(hoja), "zip": zname, "zip_size": tam(zname), "webm": webm, "webm_size": tam(webm), "frames": n, "cols": cols, "rows": rows, "fw": fw, "fh": fh, "fps": fps}


def op_ls(inp):
    path = _pdir(inp["pid"], create=False)
    if not os.path.isdir(path):
        return {"files": []}
    return {"files": [{"name": n, "size": os.path.getsize(os.path.join(path, n))} for n in sorted(os.listdir(path))
                      if not n.endswith(".tmp") and not n.startswith(".") and os.path.isfile(os.path.join(path, n))]}


def op_rm(inp):
    if inp.get("name"):
        path = _pfile(inp["pid"], inp["name"])
        if os.path.isfile(path):
            os.remove(path)
    else:
        shutil.rmtree(_pdir(inp["pid"], create=False), ignore_errors=True)
    return {"ok": True}


_TRANS = {"fundido": ["fade"], "negro": ["fadeblack"], "destello": ["fadewhite"], "deslizar": ["slideleft", "slideright"], "barrido": ["wipeleft", "wiperight"],
          "zoom": ["zoomin"], "circulo": ["circleopen", "circleclose"], "pixel": ["pixelize"], "disolver": ["dissolve"], "radial": ["radial"],
          "desenfoque": ["hblur"], "gris": ["fadegrays"], "persiana": ["hlslice", "vuslice", "hrslice", "vdslice"], "cortina": ["vertopen", "horzopen", "vertclose", "horzclose"],
          "diagonal": ["diagtl", "diagbr", "diagtr", "diagbl"], "esquina": ["wipetl", "wipebr", "wipetr", "wipebl"], "aplastar": ["squeezeh", "squeezev"],
          "viento": ["hlwind", "hrwind"], "cubrir": ["coverleft", "coverright"], "destapar": ["revealleft", "revealright"], "subir": ["slideup", "slidedown"],
          "suave": ["smoothleft", "smoothright", "smoothup", "smoothdown"], "distancia": ["distance"], "recorte": ["circlecrop", "rectcrop"],
          "cine": ["fade", "fadeblack", "hblur", "fade", "dissolve"], "videoclip": ["fadewhite", "zoomin", "hblur", "slideleft", "pixelize", "hlwind", "squeezeh", "radial"],
          "dibujo": ["slideleft", "circleopen", "wipetl", "slideup", "diagbr", "circleclose", "coverleft"],
          "mezcla": ["fade", "slideleft", "zoomin", "fadeblack", "circleopen", "wiperight", "dissolve", "slideup", "fadewhite", "radial", "smoothleft", "pixelize", "hblur", "diagtl", "squeezeh", "vertopen", "hlslice", "fadegrays"]}
_XF = [None]


def _xfades():
    """Las transiciones que sabe hacer el ffmpeg de este trabajador: las más nuevas no están en todas las versiones."""
    if _XF[0] is None:
        try:
            t = subprocess.run([_ffmpeg(), "-hide_banner", "-h", "filter=xfade"], capture_output=True, text=True, timeout=20).stdout or ""
            _XF[0] = set(re.findall(r"^\s+(\w+)\s+-?\d+\s+\.\.FV", t, re.M)) or {"fade"}
        except Exception:
            _XF[0] = {"fade"}
    return _XF[0]


def _tono(p):
    """Luz, tinte y saturación medios de un plano (un fotograma cada medio segundo)."""
    try:
        r = subprocess.run([_ffmpeg(), "-v", "error", "-i", p, "-an", "-vf", "fps=2,scale=160:-2,format=yuv420p,signalstats,metadata=print:file=-", "-f", "null", "-"],
                           capture_output=True, text=True, timeout=90)
        v = {}
        for k in ("YAVG", "UAVG", "VAVG", "SATAVG", "YLOW", "YHIGH"):
            xs = [float(x) for x in re.findall(r"lavfi\.signalstats\.%s=([\d.]+)" % k, r.stdout or "")]
            if not xs:
                return None
            v[k] = sum(xs) / len(xs)
        return v
    except Exception:
        return None


def _iguala(clips, fuerza=0.65):
    """Etalonaje automático: acerca la luz, el tinte y la saturación de cada plano a la mediana del vídeo, para que no salten de color de un plano a otro."""
    tonos = {p: _tono(p) for p in dict.fromkeys(clips)}
    ok = [t for t in tonos.values() if t]
    if len(ok) < 2:
        return [""] * len(clips), 0
    med = lambda k: sorted(t[k] for t in ok)[len(ok) // 2]
    T = {k: med(k) for k in ("YAVG", "UAVG", "VAVG", "SATAVG", "YLOW", "YHIGH")}
    lim = lambda x, a: max(-a, min(a, x))
    out, n = [], 0
    for p in clips:
        t = tonos.get(p)
        if not t:
            out.append("")
            continue
        dy, du, dv = lim((T["YAVG"] - t["YAVG"]) * fuerza, 20), lim((T["UAVG"] - t["UAVG"]) * fuerza, 9), lim((T["VAVG"] - t["VAVG"]) * fuerza, 9)
        sat = max(0.78, min(1.3, (T["SATAVG"] / t["SATAVG"]) ** fuerza)) if t["SATAVG"] > 4 and T["SATAVG"] > 4 else 1.0
        ancho, ancho_t = t["YHIGH"] - t["YLOW"], T["YHIGH"] - T["YLOW"]
        gan = max(0.85, min(1.2, (ancho_t / ancho) ** fuerza)) if ancho > 20 and ancho_t > 20 else 1.0       # contraste: el rango entre sombras y luces se acerca al del conjunto
        if abs(dy) < 2 and abs(du) < 1 and abs(dv) < 1 and abs(sat - 1) < 0.04 and abs(gan - 1) < 0.03:
            out.append("")
            continue
        n += 1
        out.append(",lutyuv=y='clip((val-%.1f)*%.3f+%.1f,minval,maxval)':u='clip((val-128)*%.3f+128+%.1f,minval,maxval)':v='clip((val-128)*%.3f+128+%.1f,minval,maxval)'" % (t["YAVG"], gan, t["YAVG"] + dy, sat, du, sat, dv))
    return out, n


_EFECTOS = {
    "grano": "noise=alls=11:allf=t+u,vignette=PI/5",
    "vhs": "rgbashift=rh=-3:bh=3,gblur=sigma=0.7,noise=alls=20:allf=t,eq=saturation=1.3:contrast=1.06",
    "bn": "hue=s=0,eq=contrast=1.18,noise=alls=7:allf=t",
    "vibrante": "eq=saturation=1.38:contrast=1.08",
    "cine": "colorbalance=rs=-0.05:bs=0.07:rh=0.07:bh=-0.07,eq=contrast=1.06,drawbox=x=0:y=0:w=iw:h=ih*0.115:color=black:t=fill,drawbox=x=0:y=ih*0.885:w=iw:h=ih*0.115:color=black:t=fill",
    "sueno": "split[ea][eb];[eb]gblur=sigma=9[ec];[ea][ec]blend=all_mode=screen:all_opacity=0.32,eq=saturation=1.1",
    "calido": "colorbalance=rs=0.08:gs=0.02:bs=-0.08:rm=0.05:bm=-0.05,eq=saturation=1.12",
    "frio": "colorbalance=rs=-0.07:bs=0.09:rm=-0.04:bm=0.05,eq=saturation=0.95:contrast=1.05",
    "retro": "curves=preset=vintage,noise=alls=9:allf=t,vignette=PI/4.5",
    "super8": "curves=preset=vintage,eq=saturation=1.15,gblur=sigma=0.6,noise=alls=17:allf=t+u,vignette=PI/3.6",
    "glitch": "rgbashift=rh=-6:bh=6:rv=2:bv=-2,noise=alls=14:allf=t,eq=contrast=1.1:saturation=1.2",
    "neon": "split[na][nb];[nb]gblur=sigma=14,eq=saturation=1.8[nc];[na][nc]blend=all_mode=screen:all_opacity=0.28,eq=saturation=1.25:contrast=1.08",
    "vineta": "vignette=PI/4",
    "nitido": "unsharp=5:5:1.0:5:5:0.0,eq=contrast=1.04",
    "scope": "drawbox=x=0:y=0:w=iw:h=ih*0.128:color=black:t=fill,drawbox=x=0:y=ih*0.872:w=iw:h=ih*0.128:color=black:t=fill",
    "halo": "split[ha][hb];[hb]curves=all='0/0 0.6/0 1/1',gblur=sigma=18[hc];[ha][hc]blend=all_mode=screen:all_opacity=0.45",
    "espejo": "split[ma][mb];[mb]hflip[mc];[ma][mc]blend=all_expr='if(lt(X,W/2),A,B)'",
    "estela": "tmix=frames=4:weights='1 0.7 0.45 0.25'",
    "antiguo": "hue=s=0,curves=all='0/0.05 0.5/0.5 1/0.92',noise=alls=24:allf=t+u,vignette=PI/3.2,eq=contrast=1.15",
}
_COLOR = {      # etalonaje: el color de cine se pone al montar y es el mismo en todos los planos
    "teal": "colorbalance=rs=-0.10:gs=-0.02:bs=0.12:rh=0.10:gh=0.03:bh=-0.10,eq=contrast=1.08:saturation=1.08",
    "dorado": "colorbalance=rs=0.10:gs=0.04:bs=-0.12:rh=0.06:bh=-0.08,eq=saturation=1.15:contrast=1.04",
    "noir": "hue=s=0,curves=all='0/0 0.25/0.14 0.75/0.86 1/1',vignette=PI/4,noise=alls=9:allf=t",
    "sepia": "colorchannelmixer=.393:.769:.189:0:.349:.686:.168:0:.272:.534:.131,eq=contrast=1.05,vignette=PI/5",
    "bleach": "eq=saturation=0.55:contrast=1.28:brightness=-0.02",
    "pastel": "eq=saturation=0.8:contrast=0.92:brightness=0.04,curves=all='0/0.06 1/0.96'",
    "technicolor": "eq=saturation=1.55:contrast=1.12,colorbalance=rm=0.04:bm=-0.03",
    "noche": "colorbalance=rs=-0.12:bs=0.14:rm=-0.08:bm=0.10,eq=brightness=-0.08:saturation=0.75:contrast=1.1",
    "desvaido": "curves=all='0/0.09 0.5/0.5 1/0.93',eq=saturation=0.85",
    "matrix": "colorbalance=gs=0.10:gm=0.08:rs=-0.05:bs=-0.05,eq=contrast=1.1:saturation=0.85",
    "kodak": "curves=r='0/0 0.5/0.54 1/1':b='0/0.03 0.5/0.47 1/0.95',eq=saturation=1.1:contrast=1.05,noise=alls=5:allf=t",
    "fuji": "curves=g='0/0 0.5/0.53 1/1':r='0/0 0.5/0.48 1/0.98',colorbalance=bs=0.05:rh=0.03,eq=saturation=1.05",
    "calido": _EFECTOS["calido"], "frio": _EFECTOS["frio"], "vibrante": _EFECTOS["vibrante"], "bn": "hue=s=0,eq=contrast=1.18",
}


def _fuente():
    """Tipografía para la letra en pantalla: vive en el volumen y, si falta, se baja una vez del repositorio."""
    path = os.path.join(os.path.dirname(os.path.abspath(__file__)), "fuente.ttf")
    if not os.path.isfile(path) or os.path.getsize(path) < 10000:
        try:
            urllib.request.urlretrieve("https://raw.githubusercontent.com/tamarmelian/calima/main/serverless/fuente.ttf", path)
        except Exception:
            for alt in ("/usr/share/fonts/truetype/dejavu/DejaVuSans-Bold.ttf", "/usr/share/fonts/truetype/liberation/LiberationSans-Bold.ttf"):
                if os.path.isfile(alt):
                    return alt
            return ""
    return path


def _ambiente(clips, inis, durs, folder):
    """Pista con el sonido propio de cada plano, en fila y recortado igual que la imagen. None si ningún plano trae sonido."""
    cmd, g, n, alguno = [_ffmpeg(), "-y", "-loglevel", "error"], [], 0, False
    for i, p in enumerate(clips):
        info = subprocess.run([_ffmpeg(), "-i", p], capture_output=True, text=True, timeout=30).stderr or ""
        if re.search(r"Stream #\d+:\d+.*Audio:", info):
            cmd += ["-i", p]
            g.append("[%d:a]atrim=start=%.4f:duration=%.4f,asetpts=PTS-STARTPTS,aresample=48000,aformat=channel_layouts=stereo,apad=whole_dur=%.4f[a%d]" % (n, inis[i], durs[i], durs[i], i))
            n += 1
            alguno = True
        else:
            g.append("anullsrc=r=48000:cl=stereo,atrim=duration=%.4f[a%d]" % (durs[i], i))
    if not alguno:
        return None
    g.append("".join("[a%d]" % i for i in range(len(clips))) + "concat=n=%d:v=0:a=1[out]" % len(clips))
    dst = os.path.join(folder, "ambiente.wav")
    res = subprocess.run(cmd + ["-filter_complex", ";".join(g), "-map", "[out]", dst], capture_output=True, text=True, timeout=900)
    return dst if res.returncode == 0 and os.path.isfile(dst) and os.path.getsize(dst) > 1000 else None


def op_montar(inp):
    """Une los planos en orden con la transición elegida, aplica el efecto, escala la calidad y pone la canción."""
    t0 = time.time()
    folder = _pdir(inp["pid"])
    # cada plano puede venir como nombre o como {name, ini, dur}: el editor reordena, recorta y repite planos sin regenerar nada
    pedidos = [x if isinstance(x, dict) else {"name": x} for x in inp.get("shots") or []]
    pedidos = [x for x in pedidos if x.get("name") and os.path.isfile(_pfile(inp["pid"], x["name"])) and os.path.getsize(_pfile(inp["pid"], x["name"])) > 0]
    clips = [_pfile(inp["pid"], x["name"]) for x in pedidos]
    editado = any("ini" in x or "dur" in x or x.get("vel") or x.get("rev") or x.get("zoom") for x in pedidos)
    vels = [max(0.25, min(4.0, float(x.get("vel") or 1))) for x in pedidos]      # el editor: velocidad, marcha atrás y zoom por plano
    revs = [bool(x.get("rev")) for x in pedidos]
    zooms = [str(x.get("zoom") or "") if str(x.get("zoom") or "") in ("in", "out") else "" for x in pedidos]
    pers = [str(x.get("tr") or "") for x in pedidos]                        # transición del corte que sale de cada plano ('corte' = seco)
    if any(pers[:-1]):
        editado = True
    if not clips:
        return {"error": "missing", "detail": {"message": "No hay planos que montar"}}
    out = _pfile(inp["pid"], inp.get("out") or "final.mp4")
    fps_out = 16
    pasadas = inp.get("ia") if isinstance(inp.get("ia"), list) else [inp.get("ia")]
    pasadas = [x for x in pasadas if isinstance(x, dict) and isinstance(x.get("wf"), dict)][:3]
    ia_nota = ""
    try:
        descs = [str(x.get("image") or "") for x in (_estado_read(inp["pid"]).get("shots") or [])]
    except Exception:
        descs = []
    for ia in pasadas:                          # cada plano pasa por la pasada (efecto de LTX, escalador…) y se guarda para no repetirla
        mejores = []
        lineas = ia.get("lineas") if isinstance(ia.get("lineas"), dict) else None      # doblaje: solo los planos con frase, cada uno con la suya
        for p in clips:
            base = os.path.basename(p)
            m = re.search(r"p(\d{3})", base)
            k = int(m.group(1)) - 1 if m else -1
            texto = str(lineas.get(str(k + 1)) or "").strip()[:900] if lineas is not None else ""
            if lineas is not None and not texto:
                mejores.append(p)                   # plano sin frase: se queda tal cual
                continue
            sello = "%x" % (sum((i + 1) * ord(ch) for i, ch in enumerate(texto)) % 0xFFFFFF) if texto else ""      # otra frase, otro archivo
            nombre = "ia%s%s-%s" % (re.sub(r"[^0-9a-z]", "", str(ia.get("id") or "hd")), sello, base)
            dst = _pfile(inp["pid"], nombre)
            if not (os.path.isfile(dst) and os.path.getsize(dst) > 0):
                tag = "ia-" + uuid.uuid4().hex[:10]
                desc = texto or re.sub(r"\s+", " ", descs[k] if 0 <= k < len(descs) else "").strip()[:500] or "the scene of the source video"
                wf = json.loads(json.dumps(ia["wf"]))
                if lineas is not None:              # el doblaje dura lo mismo que el plano
                    fr, fps_p = _cuadros(p)
                    for node in wf.values():
                        if node.get("class_type") == "EmptyLTXVLatentVideo":
                            node["inputs"]["length"] = fr
                        elif node.get("class_type") == "LTXVEmptyLatentAudio":
                            node["inputs"].update({"frames_number": fr, "frame_rate": int(round(fps_p))})
                for node in wf.values():
                    for kk, v in list(node.get("inputs", {}).items()):
                        if isinstance(v, str) and "CALIMA_" in v:
                            node["inputs"][kk] = v.replace("CALIMA_VID", tag + ".mp4").replace("CALIMA_TAG", tag).replace("CALIMA_DESC", desc)
                res = run_prompt({"workflow": wf, "timeout": 900, "save": {"pid": inp["pid"], "name": nombre}, "solo_guardar": True,
                                  "copias": [{"pid": inp["pid"], "name": base, "as": tag + ".mp4"}]})
                if not res.get("saved"):
                    ia_nota = json.dumps(res.get("detail") or "sin resultado", ensure_ascii=False)[:200]
                    mejores = []
                    break
            mejores.append(dst)
        if not mejores:
            break
        clips = mejores
        if ia.get("fps"):
            fps_out = int(ia["fps"])
            inp = dict(inp, fluido=False, calidad=0)
        if not _TRANS.get(str(inp.get("trans") or "")) and not inp.get("recorta"):      # los planos retocados duran un pelo menos: se igualan con un fundido mínimo
            inp = dict(inp, trans="fundido", trans_dur=0.2)
    tramo = float(inp.get("shot", 5.0625))
    inis = [max(0.0, min(4.5, float(x.get("ini") or 0))) for x in pedidos]
    durs = [max(0.4, min((tramo - a) / v, float(x.get("dur") or tramo))) for x, a, v in zip(pedidos, inis, vels)]      # lo que dura en el montaje, ya con su velocidad
    if editado:
        inp = dict(inp, recorta=True)
    trans = _TRANS.get(str(inp.get("trans") or ""), None)
    if trans:
        trans = [t for t in trans if t in _xfades()] or ["fade"]
    ajuste, igualados = [""] * len(clips), 0
    if inp.get("iguala") and 1 < len(clips) <= 170:
        try:
            ajuste, igualados = _iguala(clips)
        except Exception:
            ajuste, igualados = [""] * len(clips), 0
        if igualados and not trans:
            inp = dict(inp, recorta=True)
    tam, tam_de = set(), {}
    for p in dict.fromkeys(clips):
        info = subprocess.run([_ffmpeg(), "-i", p], capture_output=True, text=True, timeout=30).stderr or ""
        m = re.search(r"Video:.*?\b(\d{3,4})x(\d{3,4})\b", info)
        if m:
            tam.add((int(m.group(1)), int(m.group(2))))
            tam_de[p] = (int(m.group(1)), int(m.group(2)))
        f = re.search(r"Video:.*?([\d.]+) fps", info)
        if f and fps_out == 16 and 23 <= float(f.group(1)) <= 31:      # los planos de LTX van a 24: el montaje no los baja a 16
            fps_out = 24
    igual, igual_wh = "", None
    if len(tam) > 1:                            # planos de motores distintos: todos al tamaño del mayor, recortando lo que sobre
        gw, gh = max(tam, key=lambda t: t[0] * t[1])
        igual_wh = (gw, gh)
        igual = "scale=%d:%d:force_original_aspect_ratio=increase:flags=lanczos,crop=%d:%d," % (gw, gh, gw, gh)
        inp = dict(inp, recorta=True)
    def mov(i, d):
        """Marcha atrás, velocidad y zoom del plano i ya recortado (d: lo que dura en el montaje)."""
        f = ",reverse" if revs[i] else ""
        if vels[i] != 1:
            f += ",setpts=PTS/%.4f,fps=%d,settb=AVTB" % (vels[i], fps_out)
        wh = igual_wh or tam_de.get(clips[i])
        if zooms[i] and wh:
            fac = ("(1+0.15*t/%.3f)" % max(d, 0.1)) if zooms[i] == "in" else ("(1.15-0.15*t/%.3f)" % max(d, 0.1))
            f += ",scale=w='trunc(%d*%s/2)*2':h='trunc(%d*%s/2)*2':eval=frame:flags=bicubic,crop=%d:%d,setsar=1" % (wh[0], fac, wh[1], fac, wh[0], wh[1])
        return f
    lst = os.path.join(folder, "lista.txt")
    cmd = [_ffmpeg(), "-y", "-loglevel", "error"]
    grafo = []
    if (trans or any(pers[:-1])) and 1 < len(clips) <= 170:
        d = max(0.15, min(1.5, float(inp.get("trans_dur") or 0.45), min(durs) * 0.45))
        nombres, dts = [], []                   # cada corte con su transición: la del editor, la del montaje o un corte seco (fundido de un fotograma)
        for k in range(len(clips) - 1):
            el = [t for t in (_TRANS.get(pers[k]) or []) if t in _xfades()] if pers[k] not in ("", "corte") else []
            if el:
                nombres.append(el[k % len(el)]); dts.append(d)
            elif pers[k] != "corte" and trans:
                nombres.append(trans[k % len(trans)]); dts.append(d)
            else:
                nombres.append("fade"); dts.append(0.04)
        ext = dts + [d]
        for i, p in enumerate(clips):
            cmd += ["-i", p]
            grafo.append("[%d:v]%sfps=%d,setsar=1,format=yuv420p%s,settb=AVTB,tpad=stop_mode=clone:stop_duration=%.3f,trim=start=%.4f:duration=%.4f,setpts=PTS-STARTPTS%s[c%d]" % (i, igual, fps_out, ajuste[i], d + 1 + 4, inis[i], (durs[i] + ext[i]) * vels[i], mov(i, durs[i] + ext[i]), i))
        prev = "c0"
        for i in range(1, len(clips)):
            grafo.append("[%s][c%d]xfade=transition=%s:duration=%.3f:offset=%.4f[x%d]" % (prev, i, nombres[i - 1], dts[i - 1], sum(durs[:i]), i))
            prev = "x%d" % i
        base, n_in = "[%s]" % prev, len(clips)
    elif inp.get("recorta") and len(clips) <= 170:       # corte seco, pero cada plano recortado a su duración exacta (cortes al compás)
        for i, p in enumerate(clips):
            cmd += ["-i", p]
            grafo.append("[%d:v]%sfps=%d,setsar=1,format=yuv420p%s,settb=AVTB,tpad=stop_mode=clone:stop_duration=5,trim=start=%.4f:duration=%.4f,setpts=PTS-STARTPTS%s[c%d]" % (i, igual, fps_out, ajuste[i], inis[i], durs[i] * vels[i], mov(i, durs[i]), i))
        grafo.append("".join("[c%d]" % i for i in range(len(clips))) + "concat=n=%d:v=1:a=0[cc]" % len(clips))
        base, n_in = "[cc]", len(clips)
    else:
        with open(lst, "w") as fh:
            fh.write("".join(f"file '{p}'\n" for p in clips))
        cmd += ["-f", "concat", "-safe", "0", "-i", lst]
        base, n_in = "[0:v]", 1
    audio = _pfile(inp["pid"], inp["audio"]) if inp.get("audio") else None
    hay_audio = bool(audio and os.path.isfile(audio))
    if hay_audio:
        cmd += ["-ss", str(max(0.0, float(inp.get("start", 0)))), "-i", audio]
    amb = None
    if inp.get("sonido_planos") and not inp.get("bucle"):      # el sonido que graba LTX en cada plano (ambiente, pasos, voces), con los mismos cortes que la imagen
        try:
            amb = _ambiente(clips, inis, durs, folder)
        except Exception:
            amb = None
        if amb:
            cmd += ["-i", amb]
    dur = float(inp["duration"]) if inp.get("duration") else None
    post = []
    for parte in str(inp.get("color") or "").split("+")[:2]:      # primero el color, luego los efectos (hasta tres, sin repetir)
        if _COLOR.get(parte):
            post.append(_COLOR[parte])
    for parte in list(dict.fromkeys(str(inp.get("efecto") or "").split("+")))[:3]:
        if _EFECTOS.get(parte):
            post.append(_EFECTOS[parte])
    rife = bool(inp.get("fluido")) and not inp.get("proxy")       # el doble de fotogramas: con IA (RIFE) al acabar el montaje
    alto = int(inp.get("calidad") or 0)
    if alto in (720, 1080):
        post.append("scale=-2:%d:flags=lanczos,unsharp=5:5:0.7:5:5:0.0" % alto if not inp.get("vertical") else "scale=%d:-2:flags=lanczos,unsharp=5:5:0.7:5:5:0.0" % alto)
    fade = max(0.0, min(3.0, float(inp.get("fade", 0))))
    if fade and dur and dur > fade * 3:
        post.append(f"fade=t=in:st=0:d={fade},fade=t=out:st={dur - fade:.3f}:d={fade}")
    bucle = float(inp.get("bucle") or 0)
    if bucle and dur and dur >= 3:               # bucle sin costura: el final se funde con el principio
        dur = max(3.0, min(8.0, bucle, dur - 0.6))
        d2 = 0.6
        post = [p for p in post if not p.startswith("fade=")]
        grafo.append(base + "trim=duration=%.3f,setpts=PTS-STARTPTS,split[lz1][lz2]" % (dur + d2))
        grafo.append("[lz1]trim=start=%.3f,setpts=PTS-STARTPTS[lza]" % d2)
        grafo.append("[lz2]trim=duration=%.3f,setpts=PTS-STARTPTS[lzb]" % d2)
        grafo.append("[lza][lzb]xfade=transition=fade:duration=%.3f:offset=%.3f[lzo]" % (d2, dur - d2))
        base = "[lzo]"
        post.append("scale=720:1280:force_original_aspect_ratio=increase:flags=lanczos,crop=720:1280")
        hay_audio = False
        fade = 0
    letra = [x for x in (inp.get("letra") or []) if str(x.get("t") or "").strip()] if inp.get("letra_pos") else []
    textos = []
    if letra:                                   # la letra en pantalla, frase a frase, con sus tiempos
        fuente = _fuente()
        ini = max(0.0, float(inp.get("start", 0)))
        ypos = {"centro": "(h-text_h)/2", "arriba": "h*0.12"}.get(str(inp.get("letra_pos")), "h*0.80-text_h/2")
        if str(inp.get("letra_modo")) == "palabra":     # estilo short: cada palabra sale sola y grande justo cuando se canta
            sueltas = []
            for x in letra[:400]:
                trozos = str(x["t"]).split()
                w = x.get("w") if isinstance(x.get("w"), list) and len(x["w"]) == len(trozos) else None
                for j, pal in enumerate(trozos):
                    if w:
                        a, b = float(w[j][1]), float(w[j][2])
                    else:                           # sin tiempos por palabra: la frase se reparte a partes iguales
                        paso_w = (float(x["b"]) - float(x["a"])) / max(1, len(trozos))
                        a, b = float(x["a"]) + j * paso_w, float(x["a"]) + (j + 1) * paso_w
                    sueltas.append([re.sub(r"^[¿¡\"'(]+|[.,;:!?\"')]+$", "", pal).upper(), a, b])
            for j, (pal, a, b) in enumerate(sueltas):
                fin_w = min(sueltas[j + 1][1], b + 0.6) if j + 1 < len(sueltas) else b + 0.4
                t1, t2 = a - ini, max(fin_w, a + 0.12) - ini
                if not pal or t2 <= 0 or (dur and t1 >= dur) or not fuente or len(textos) >= 900:
                    continue
                tf = os.path.join(folder, "letra%04d.txt" % j)
                with open(tf, "w", encoding="utf-8") as fh:
                    fh.write(pal)
                textos.append(tf)
                post.append("drawtext=fontfile='%s':textfile='%s':fontsize='min(h/9\\,w/%.2f)':fontcolor=white:borderw=5:bordercolor=black@0.9:shadowcolor=black@0.6:shadowx=3:shadowy=3:"
                            "x=(w-text_w)/2:y=%s:enable='between(t,%.2f,%.2f)'" % (fuente, tf, max(3, len(pal)) * 0.72, ypos, max(0.0, t1), t2))
            letra = []
        for k, x in enumerate(letra[:400]):
            t1, t2 = float(x["a"]) - ini, float(x["b"]) - ini
            if t2 <= 0 or (dur and t1 >= dur) or not fuente:
                continue
            palabras, lineas, linea = str(x["t"]).strip().split(), [], ""
            for w in palabras:                   # dos o tres líneas cortas, que quepan en vertical
                if len(linea) + len(w) + 1 > 26 and linea:
                    lineas.append(linea)
                    linea = w
                else:
                    linea = (linea + " " + w).strip()
            lineas.append(linea)
            tf = os.path.join(folder, "letra%03d.txt" % k)
            with open(tf, "w", encoding="utf-8") as fh:
                fh.write("\n".join(lineas[:3]))
            textos.append(tf)
            post.append("drawtext=fontfile='%s':textfile='%s':fontsize=h/15:fontcolor=white:borderw=3:bordercolor=black@0.85:shadowcolor=black@0.6:shadowx=2:shadowy=2:"
                        "line_spacing=8:text_align=C:x=(w-text_w)/2:y=%s:enable='between(t,%.2f,%.2f)'" % (fuente, tf, ypos, max(0.0, t1), t2))
    for k, x in enumerate((inp.get("titulos") or [])[:40]):       # rótulos del editor: texto libre con su entrada y su salida
        fuente = _fuente()
        txt = str(x.get("t") or "").strip()[:120]
        if not fuente or not txt:
            continue
        tf = os.path.join(folder, "titulo%02d.txt" % k)
        with open(tf, "w", encoding="utf-8") as fh:
            fh.write(txt)
        textos.append(tf)
        ypos_t = {"centro": "(h-text_h)/2", "arriba": "h*0.10"}.get(str(x.get("pos")), "h*0.84-text_h/2")
        a_t = max(0.0, float(x.get("a") or 0))
        b_t = max(a_t + 0.5, float(x.get("b") or a_t + 3))
        div = {"s": 15, "l": 7}.get(str(x.get("tam") or ""), 11)
        est = str(x.get("estilo") or "")
        look_t = (":box=1:boxcolor=black@0.55:boxborderw=18" if est == "caja" else ":borderw=4:bordercolor=black@0.9:shadowcolor=black@0.6:shadowx=2:shadowy=2")
        alfa = (":alpha='if(lt(t\\,%.2f)\\,(t-%.2f)/0.4\\,if(gt(t\\,%.2f)\\,(%.2f-t)/0.4\\,1))'" % (a_t + 0.4, a_t, b_t - 0.4, b_t)) if x.get("anim") == "fundido" and b_t - a_t > 1 else ""
        post.append("drawtext=fontfile='%s':textfile='%s':fontsize='min(h/%d\\,w/%.2f)':fontcolor=%s%s:"
                    "x=(w-text_w)/2:y=%s:enable='between(t,%.2f,%.2f)'%s" % (fuente, tf, div, max(6, len(txt)) * 0.74, "yellow" if est == "amarillo" else "white", look_t, ypos_t, a_t, b_t, alfa))
    if inp.get("proxy"):                         # vista previa del editor: pequeña y rápida
        post.append("scale=-2:480:flags=bilinear" if not inp.get("vertical") else "scale=480:-2:flags=bilinear")
    post.append("format=yuv420p")
    grafo.append(base + ",".join(post) + "[v]")
    cmd += ["-filter_complex", ";".join(grafo), "-map", "[v]"]
    if amb or hay_audio:
        af = []
        if inp.get("norm", True):                    # al nivel que piden YouTube y Spotify, sin picos
            af.append("loudnorm=I=-14:TP=-1.5:LRA=11")
        if fade and dur and dur > fade * 3:
            af.append(f"afade=t=in:st=0:d={min(fade, 0.3)},afade=t=out:st={dur - fade:.3f}:d={fade}")
        if hay_audio and amb:                        # canción delante y el sonido de los planos por debajo; los filtros van dentro del mismo grafo
            vol = max(0.05, min(1.0, float(inp.get("sonido_vol", 0.35))))
            cmd[cmd.index("-filter_complex") + 1] += ";[%d:a]aresample=48000[sa];[%d:a]volume=%.2f[sb];[sa][sb]amix=inputs=2:duration=first:normalize=0%s[am]" % (n_in, n_in + 1, vol, "".join("," + x for x in af))
            cmd += ["-map", "[am]", "-c:a", "aac", "-b:a", "192k", "-ar", "48000", "-shortest"]
        else:
            cmd += ["-map", "%d:a:0" % n_in, "-c:a", "aac", "-b:a", "192k", "-shortest"]
            if af:
                cmd += ["-af", ",".join(af), "-ar", "48000"]
    else:
        cmd += ["-an"]
    if dur:
        cmd += ["-t", str(dur)]
    cmd += ["-c:v", "libx264", "-preset", "ultrafast" if inp.get("proxy") else "medium", "-crf", "30" if inp.get("proxy") else str(int(inp.get("crf", 18))), "-pix_fmt", "yuv420p", "-movflags", "+faststart", out + ".tmp.mp4"]
    res = subprocess.run(cmd, capture_output=True, text=True, timeout=5400)
    for tf in [lst] + textos:
        try:
            os.remove(tf)
        except OSError:
            pass
    if res.returncode != 0 or not os.path.isfile(out + ".tmp.mp4"):
        return {"error": "execution", "detail": {"message": ("ffmpeg: " + (res.stderr or "falló")).strip()[-600:]}}
    os.replace(out + ".tmp.mp4", out)
    if rife and not _rife(out):                  # sin RIFE: el de ffmpeg, que es más tosco
        r2 = subprocess.run([_ffmpeg(), "-y", "-loglevel", "error", "-i", out, "-vf", "minterpolate=fps=32:mi_mode=mci:mc_mode=aobmc:me_mode=bidir:vsbmc=1",
                             "-c:v", "libx264", "-preset", "medium", "-crf", "18", "-pix_fmt", "yuv420p", "-c:a", "copy", "-movflags", "+faststart", out + ".mi.mp4"],
                            capture_output=True, text=True, timeout=5400)
        if r2.returncode == 0 and os.path.isfile(out + ".mi.mp4"):
            os.replace(out + ".mi.mp4", out)
    poster = ""
    try:      # fotograma para la miniatura de la galería
        pj = out + ".jpg"
        subprocess.run([_ffmpeg(), "-y", "-loglevel", "error", "-ss", "1", "-i", out, "-frames:v", "1", "-vf", "scale=480:-2", "-q:v", "5", pj], capture_output=True, timeout=60)
        with open(pj, "rb") as fh:
            poster = base64.b64encode(fh.read()).decode("ascii")
        os.remove(pj)
    except Exception:
        pass
    fin = {"name": os.path.basename(out), "size": os.path.getsize(out), "clips": len(clips), "poster": poster, "seconds": round(time.time() - t0, 1)}
    if pasadas:
        fin["ia"] = ("fallo: " + ia_nota) if ia_nota else "ok"
    return fin


_RIFE_PESOS = ("https://github.com/styler00dollar/VSGAN-tensorrt-docker/releases/download/models/rife47.pth",
               "https://github.com/Fannovel16/ComfyUI-Frame-Interpolation/releases/download/models/rife47.pth")


def _rife(path):
    """Movimiento fluido con IA: dobla los fotogramas del vídeo con RIFE 4.7 en la gráfica. En los cortes no inventa nada
    (repite el fotograma) para no mezclar un plano con el siguiente. Devuelve True si lo consigue."""
    t0 = time.time()
    try:
        import importlib.util
        import torch
        cara = _caras()
        if not cara or not torch.cuda.is_available():
            return False
        cv2 = cara[0]
        codigo = os.path.join(os.path.dirname(os.path.abspath(__file__)), "rife_arch.py")
        if not os.path.isfile(codigo) or os.path.getsize(codigo) < 5000:
            urllib.request.urlretrieve("https://raw.githubusercontent.com/tamarmelian/calima/main/serverless/rife_arch.py?%d" % int(time.time()), codigo)
        pesos = os.path.join(os.path.dirname(PROJ.rstrip("/")), "calima_modelos", "rife", "rife47.pth")
        os.makedirs(os.path.dirname(pesos), exist_ok=True)
        for u in _RIFE_PESOS:
            if os.path.isfile(pesos) and os.path.getsize(pesos) > 1_000_000:
                break
            try:
                with urllib.request.urlopen(urllib.request.Request(u, headers={"User-Agent": "calima"}), timeout=120) as r, open(pesos + ".part", "wb") as fh:
                    shutil.copyfileobj(r, fh)
                if os.path.getsize(pesos + ".part") > 1_000_000:
                    os.replace(pesos + ".part", pesos)
            except Exception as exc:
                print("[calima] RIFE no bajó", u, exc)
        spec = importlib.util.spec_from_file_location("calima_rife", codigo)
        mod = importlib.util.module_from_spec(spec)
        spec.loader.exec_module(mod)
        try:
            rq("/free", {"unload_models": True, "free_memory": True})
        except Exception:
            pass
        dev = torch.device("cuda")
        net = mod.IFNet(arch_ver="4.7")
        net.load_state_dict(torch.load(pesos, map_location="cpu", weights_only=False))
        net = net.half().eval().to(dev)
        cap = cv2.VideoCapture(path)
        W, H = int(cap.get(cv2.CAP_PROP_FRAME_WIDTH) or 0), int(cap.get(cv2.CAP_PROP_FRAME_HEIGHT) or 0)
        fps = float(cap.get(cv2.CAP_PROP_FPS) or 24) or 24
        if not W or not H:
            cap.release()
            return False
        dst = path + ".rife.mp4"
        enc = subprocess.Popen([_ffmpeg(), "-y", "-loglevel", "error", "-f", "rawvideo", "-pix_fmt", "bgr24", "-s", "%dx%d" % (W, H), "-r", "%.3f" % (fps * 2), "-i", "-",
                                "-i", path, "-map", "0:v", "-map", "1:a?", "-c:v", "libx264", "-preset", "medium", "-crf", "18", "-pix_fmt", "yuv420p",
                                "-c:a", "copy", "-shortest", "-movflags", "+faststart", dst], stdin=subprocess.PIPE, stderr=subprocess.PIPE)

        def ten(fr):
            return torch.from_numpy(fr[:, :, ::-1].copy()).to(dev).permute(2, 0, 1).unsqueeze(0).half() / 255.0

        def gris(fr):
            return cv2.cvtColor(cv2.resize(fr, (160, 90), interpolation=cv2.INTER_AREA), cv2.COLOR_BGR2GRAY)
        ok, prev = cap.read()
        if not ok:
            cap.release()
            return False
        prev_t, prev_g, n = ten(prev), gris(prev), 0
        try:
            with torch.inference_mode():
                while True:
                    ok, cur = cap.read()
                    enc.stdin.write(prev.tobytes())
                    if not ok:
                        enc.stdin.write(prev.tobytes())
                        break
                    cur_t, cur_g = ten(cur), gris(cur)
                    if float(cv2.absdiff(cur_g, prev_g).mean()) > 28:
                        medio = prev
                    else:
                        m = net(prev_t, cur_t, 0.5, [8, 4, 2, 1])
                        medio = (m[0].permute(1, 2, 0).float().clamp(0, 1) * 255).round().byte().cpu().numpy()[:, :, ::-1]
                    enc.stdin.write(medio.tobytes())
                    prev, prev_t, prev_g = cur, cur_t, cur_g
                    n += 1
        finally:
            cap.release()
            try:
                enc.stdin.close()
            except Exception:
                pass
            enc.wait(timeout=1800)
            del net
            torch.cuda.empty_cache()
        if enc.returncode != 0 or not os.path.isfile(dst) or os.path.getsize(dst) < 1000:
            return False
        os.replace(dst, path)
        print("[calima] RIFE: %d fotogramas en %.0fs" % (n * 2, time.time() - t0))
        return True
    except Exception as exc:
        print("[calima] RIFE falló:", exc)
        return False


def op_diag(inp):
    """Versiones de las librerías de Python del trabajador (para saber qué se puede instalar sin romper nada)."""
    from importlib import metadata
    out = {}
    for n in (inp.get("paquetes") or ["torch", "torchaudio", "transformers", "diffusers", "numpy", "librosa", "soundfile", "onnx", "onnxruntime", "omegaconf",
                                      "s3tokenizer", "conformer", "safetensors", "einops", "scipy", "numba", "accelerate", "huggingface-hub", "tokenizers", "av", "pyloudnorm"]):
        try:
            out[n] = metadata.version(n)
        except Exception:
            out[n] = None
    return {"versiones": out, "python": sys.version.split()[0], "libre_gb": round(shutil.disk_usage(_AQUI).free / 1e9, 1)}


def op_fluido(inp):
    """Movimiento fluido con IA (RIFE) para un vídeo ya montado del proyecto: deja una copia con el doble de fotogramas."""
    t0 = time.time()
    pid, name = inp["pid"], inp.get("file") or "final.mp4"
    src = _pfile(pid, name)
    if not os.path.isfile(src):
        return {"error": "missing", "detail": {"message": "No encuentro el vídeo"}}
    dst = _pfile(pid, os.path.splitext(name)[0] + "-fluido.mp4")
    shutil.copyfile(src, dst)
    if not _rife(dst):
        try:
            os.remove(dst)
        except OSError:
            pass
        return {"error": "execution", "detail": {"message": "No pude calcular los fotogramas intermedios"}}
    return {"file": os.path.basename(dst), "size": os.path.getsize(dst), "seconds": round(time.time() - t0, 1)}


def _voz(pid, audio):
    """Separa la voz de la música con Demucs. Devuelve el nombre del archivo con la voz sola, o el original si no se puede."""
    nombre = "voz-" + re.sub(r"\.\w+$", "", str(audio)) + ".wav"
    src, dst = _pfile(pid, audio), _pfile(pid, nombre)
    if os.path.isfile(dst) and os.path.getsize(dst) > 1000 and os.path.getmtime(dst) >= os.path.getmtime(src):
        return nombre
    libs = os.path.join(os.path.dirname(os.path.abspath(__file__)), "pylibs")
    if not os.path.isdir(os.path.join(libs, "demucs")):
        return audio
    try:
        try:
            rq("/free", {"unload_models": True, "free_memory": True})   # deja sitio en la gráfica
        except Exception:
            pass
        if libs not in sys.path:
            sys.path.append(libs)           # al final: que nunca tape las librerías de la imagen
        os.environ.setdefault("TORCH_HOME", os.path.join(os.path.dirname(PROJ.rstrip("/")), "calima_modelos", "demucs"))
        import numpy as np
        import torch
        from demucs.apply import apply_model
        from demucs.pretrained import get_model
        raw = subprocess.run([_ffmpeg(), "-loglevel", "error", "-i", src, "-ac", "2", "-ar", "44100", "-f", "f32le", "-"], capture_output=True, timeout=300).stdout
        wav = torch.from_numpy(np.frombuffer(raw, np.float32).copy()).view(-1, 2).t()
        if wav.shape[1] < 44100:
            return audio
        ref = wav.mean(0)
        mu, sd = ref.mean(), ref.std() + 1e-8
        modelo = get_model("htdemucs")
        modelo.eval()
        cuda = torch.cuda.is_available()
        try:
            with torch.no_grad():
                out = apply_model(modelo, ((wav - mu) / sd)[None], device="cuda" if cuda else "cpu", split=True, overlap=0.25, progress=False)[0]
            voz = (out[modelo.sources.index("vocals")] * sd + mu).clamp(-1, 1).cpu()
        finally:
            del modelo
            if cuda:
                torch.cuda.empty_cache()
        res = subprocess.run([_ffmpeg(), "-y", "-loglevel", "error", "-f", "f32le", "-ar", "44100", "-ac", "2", "-i", "-", "-c:a", "pcm_s16le", dst + ".tmp.wav"],
                             input=voz.t().contiguous().numpy().tobytes(), capture_output=True, timeout=300)
        if res.returncode != 0 or not os.path.isfile(dst + ".tmp.wav"):
            return audio
        os.replace(dst + ".tmp.wav", dst)
        return nombre
    except Exception:
        return audio


def op_voz(inp):
    """Deja en el proyecto la voz separada de la música y dice si lo consiguió."""
    t0 = time.time()
    if not os.path.isfile(_pfile(inp["pid"], inp["name"])):
        return {"error": "missing", "detail": {"message": "La canción no está subida"}}
    nombre = _voz(inp["pid"], inp["name"])
    return {"name": nombre, "separada": nombre != inp["name"], "size": os.path.getsize(_pfile(inp["pid"], nombre)), "seconds": round(time.time() - t0, 1)}


def _palabras(path, segs):
    """Pone a cada frase el segundo exacto de cada palabra (alineado forzado MMS). Si algo falla, las frases quedan como estaban."""
    try:
        import unicodedata
        os.environ.setdefault("TORCH_HOME", os.path.join(os.path.dirname(PROJ.rstrip("/")), "calima_modelos", "demucs"))
        import numpy as np
        import torch
        import torchaudio
        bundle = torchaudio.pipelines.MMS_FA
        dev = "cuda" if torch.cuda.is_available() else "cpu"
        modelo = bundle.get_model(with_star=False).to(dev)
        tok, alinea = bundle.get_tokenizer(), bundle.get_aligner()

        def limpia(w):
            w = unicodedata.normalize("NFD", w.lower().replace("ñ", "n"))
            return re.sub(r"[^a-z']", "", "".join(ch for ch in w if unicodedata.category(ch) != "Mn")).strip("'")
        raw = subprocess.run([_ffmpeg(), "-loglevel", "error", "-i", path, "-ac", "1", "-ar", "16000", "-f", "f32le", "-"], capture_output=True, timeout=300).stdout
        audio = torch.from_numpy(np.frombuffer(raw, np.float32).copy())
        try:
            for k, sg in enumerate(segs):
                palabras = str(sg["text"]).split()
                limpias = [limpia(w) for w in palabras]
                utiles = [i for i, w in enumerate(limpias) if w]
                if not utiles:
                    continue
                t1 = max(0.0, float(sg["start"]) - 0.35, float(segs[k - 1]["end"]) - 0.1 if k else 0.0)
                t2 = min(len(audio) / 16000.0, float(sg["end"]) + 0.5)
                trozo = audio[int(t1 * 16000):int(t2 * 16000)]
                if len(trozo) < 3200:
                    continue
                try:
                    with torch.inference_mode():
                        emis, _ = modelo(trozo[None].to(dev))
                        tramos = alinea(emis[0], tok([limpias[i] for i in utiles]))
                except Exception:
                    continue
                paso = len(trozo) / emis.size(1) / 16000.0
                ws = [None] * len(palabras)
                for i, sp in zip(utiles, tramos):
                    ws[i] = [palabras[i], round(t1 + sp[0].start * paso, 2), round(t1 + sp[-1].end * paso, 2)]
                for i, w in enumerate(ws):          # números y signos sueltos: se pegan a la palabra de al lado
                    if w is None:
                        antes = next((ws[j][2] for j in range(i - 1, -1, -1) if ws[j]), round(t1, 2))
                        ws[i] = [palabras[i], antes, antes + 0.25]
                sg["words"] = ws
                sg["start"], sg["end"] = round(ws[0][1], 2), round(max(ws[-1][2], ws[0][1] + 0.3), 2)
        finally:
            del modelo
            if dev == "cuda":
                torch.cuda.empty_cache()
        return True
    except Exception:
        return False


def op_letra(inp):
    """Transcribe la canción con Whisper. Devuelve el texto y las frases con su segundo de inicio y fin."""
    t0 = time.time()
    path = _pfile(inp["pid"], inp["name"])
    if not os.path.isfile(path):
        return {"error": "missing", "detail": {"message": "La canción no está subida"}}
    sola = _voz(inp["pid"], inp["name"]) if inp.get("voces", True) else inp["name"]     # sin la música encima se entiende mejor y los tiempos salen más finos
    path = _pfile(inp["pid"], sola)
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
        palabras = None
        try:        # palabra a palabra: así se sabe en qué segundos hay voz de verdad y cuándo mover los labios
            if inp.get("rapido"):
                raise RuntimeError("sin tiempos")
            palabras = asr(path, chunk_length_s=30, batch_size=8 if cuda else 1, return_timestamps="word", generate_kwargs=kw)
        except Exception:
            pass
        res = palabras or asr(path, chunk_length_s=30, batch_size=8 if cuda else 1, return_timestamps=True, generate_kwargs=kw)
    finally:
        del asr
        if cuda:
            torch.cuda.empty_cache()
    segs = []
    if palabras:
        linea = None
        for c in res.get("chunks") or []:
            a, b = (c.get("timestamp") or (None, None))
            w = str(c.get("text") or "").strip()
            if not w or a is None:
                continue
            a = float(a)
            b = float(b) if b is not None else a + 0.4
            b = min(b, a + 2.5)               # una palabra no dura más que eso: lo demás es música
            corta = linea and (a - linea["end"] > 0.7 or len(linea["text"].split()) >= 9 or (linea["text"][-1:] in ".?!" and a - linea["end"] > 0.25))
            if linea is None or corta:
                linea = {"start": round(a, 2), "end": round(b, 2), "text": w}
                segs.append(linea)
            else:
                linea["end"], linea["text"] = round(b, 2), linea["text"] + " " + w
    else:
        for c in res.get("chunks") or []:
            a, b = (c.get("timestamp") or (None, None))
            text = str(c.get("text") or "").strip()
            if text:
                a = float(a or 0)
                b = float(b if b is not None else a + 4)
                segs.append({"start": round(a, 2), "end": round(min(b, a + max(4.0, len(text.split()) * 0.9)), 2), "text": text})
    exactas = bool(segs) and not inp.get("rapido") and _palabras(path, segs)
    return {"text": str(res.get("text") or "").strip(), "segments": segs, "voz": sola != inp["name"], "palabras": bool(exactas and any(x.get("words") for x in segs)),
            "seconds": round(time.time() - t0, 1)}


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
    if not _ADULTOS and _RX_NSFW.search(p):
        return "El contenido adulto está apagado. Si lo quieres, actívalo en Ajustes → Contenido adulto."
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


_PARTE = [None]        # director repartido entre varias gráficas: {"k": parte, "n": cuántas, "id", "pid", "mios": planos que lleva esta}


def _cerrojo(pid):
    """Turno para escribir estado.json cuando varias gráficas trabajan en el mismo proyecto."""
    ruta = os.path.join(_pdir(pid), ".estado.lock")
    t0 = time.time()
    while time.time() - t0 < 10:
        try:
            os.close(os.open(ruta, os.O_CREAT | os.O_EXCL | os.O_WRONLY))
            return ruta
        except FileExistsError:
            try:
                if time.time() - os.path.getmtime(ruta) > 30:      # se quedó de una gráfica que murió
                    os.remove(ruta)
                    continue
            except OSError:
                pass
            time.sleep(0.05)
    return None


def _estado_write(pid, est):
    est["t"] = int(time.time())
    parte = _PARTE[0]
    lk = None
    if parte and parte.get("pid") == pid:       # con varias gráficas: cada una escribe sus planos y lee los de las demás
        lk = _cerrojo(pid)
        disco = _estado_read(pid)
        if disco.get("ver") == est.get("ver") and len(disco.get("shots") or []) == len(est.get("shots") or []):
            for i in range(len(est["shots"])):
                if i not in parte["mios"]:
                    est["shots"][i] = disco["shots"][i]
            if parte["k"]:                      # las de apoyo no tocan la cabecera (fase, concepto, gasto): eso es de la principal
                for k2 in ("fase", "msg", "gasto", "diag", "compas", "segs"):
                    if k2 in disco:
                        est[k2] = disco[k2]
                if isinstance(disco.get("concept"), dict) and isinstance(est.get("concept"), dict):
                    est["concept"].clear()
                    est["concept"].update(disco["concept"])
    tmp = _estado_path(pid) + ".%s.tmp" % uuid.uuid4().hex[:6]
    try:
        with open(tmp, "w", encoding="utf-8") as fh:
            json.dump(est, fh, ensure_ascii=False)
        os.replace(tmp, _estado_path(pid))
    finally:
        if lk:
            try:
                os.remove(lk)
            except OSError:
                pass


def _reclama(pid, i):
    """El plano i es de esta gráfica si nadie lo tiene cogido (o quien lo cogió lleva tanto que se dio por muerto)."""
    ruta = os.path.join(_pdir(pid), ".plano-%03d.claim" % (i + 1))
    try:
        fd = os.open(ruta, os.O_CREAT | os.O_EXCL | os.O_WRONLY)
        os.write(fd, _PARTE[0]["id"].encode())
        os.close(fd)
        return True
    except FileExistsError:
        try:
            with open(ruta, encoding="utf-8") as fh:
                if fh.read().strip() == _PARTE[0]["id"]:
                    return True                 # es suyo de una tanda anterior
            if time.time() - os.path.getmtime(ruta) > 600:
                os.remove(ruta)
                return _reclama(pid, i)
        except OSError:
            pass
        return False


def _suelta(pid, i):
    try:
        os.remove(os.path.join(_pdir(pid), ".plano-%03d.claim" % (i + 1)))
    except OSError:
        pass


def _cogidos(pid, total):
    """Planos que alguna gráfica tiene en marcha ahora mismo."""
    d = _pdir(pid)
    return [j for j in range(total) if os.path.isfile(os.path.join(d, ".plano-%03d.claim" % (j + 1)))
            and time.time() - os.path.getmtime(os.path.join(d, ".plano-%03d.claim" % (j + 1))) <= 600]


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


_NUBE = [None]        # cerebro en la nube de este trabajo: {"prov": "gemini"|"claude", "modelo": "...", "clave": "..."}; None = modelo local
_NUBE_SIS = ("You are the creative brain of Calima, the private film studio of an artist from the Canary Islands (music videos, shorts, series, ads, comics). "
             "You think like an award-winning film director, screenwriter, editor and prompt engineer at once: strong hooks, clear stakes, concrete visual actions, "
             "real camera language, consistent characters, wardrobe and places. Follow the requested output format exactly.")


def _nube_llm(prompt, max_len, imagen=None, es_json=False):
    """Pide el texto a Gemini o Claude con la clave del artista. Si falla, lanza la excepción y se sigue con el modelo local."""
    n = _NUBE[0] or {}
    prov, modelo, clave = n.get("prov"), str(n.get("modelo") or ""), str(n.get("clave") or "")
    if prov not in ("gemini", "claude") or not modelo or not clave:
        raise RuntimeError("sin cerebro en la nube")
    for pre in (_LIBRE_ADULTO, _LIBRE_TODOS):
        prompt = prompt.replace(pre, "")
    img = mime = None
    ruta = os.path.join(COMFY, "input", imagen) if imagen else ""
    if ruta and os.path.isfile(ruta):
        with open(ruta, "rb") as f:
            img = base64.b64encode(f.read()).decode()
        mime = "image/png" if ruta.lower().endswith(".png") else "image/webp" if ruta.lower().endswith(".webp") else "image/jpeg"
    if prov == "gemini":
        partes = [{"text": prompt}] + ([{"inline_data": {"mime_type": mime, "data": img}}] if img else [])
        cfg = {"maxOutputTokens": int(max_len) + 8192}
        if es_json:
            cfg["responseMimeType"] = "application/json"
        cuerpo = {"system_instruction": {"parts": [{"text": _NUBE_SIS}]}, "contents": [{"role": "user", "parts": partes}], "generationConfig": cfg}
        url = "https://generativelanguage.googleapis.com/v1beta/models/%s:generateContent" % urllib.parse.quote(modelo.replace("models/", ""))
        cab = {"Content-Type": "application/json", "x-goog-api-key": clave}
    else:
        cont = ([{"type": "image", "source": {"type": "base64", "media_type": mime, "data": img}}] if img else []) + [{"type": "text", "text": prompt}]
        cuerpo = {"model": modelo, "max_tokens": int(max_len) + 2048, "system": _NUBE_SIS, "messages": [{"role": "user", "content": cont}]}
        url = "https://api.anthropic.com/v1/messages"
        cab = {"Content-Type": "application/json", "x-api-key": clave, "anthropic-version": "2023-06-01"}
    ultimo = None
    for intento in range(3):
        try:
            req = urllib.request.Request(url, data=json.dumps(cuerpo).encode(), headers=cab, method="POST")
            with urllib.request.urlopen(req, timeout=240) as r:
                j = json.loads(r.read().decode())
            if prov == "gemini":
                texto = "".join(p.get("text", "") for c_ in (j.get("candidates") or [])[:1] for p in (c_.get("content") or {}).get("parts") or [] if not p.get("thought"))
            else:
                texto = "".join(b.get("text", "") for b in j.get("content") or [] if b.get("type") == "text")
            if texto.strip():
                return texto.strip()
            ultimo = "respuesta vacía"
        except urllib.error.HTTPError as e:
            ultimo = "HTTP %s" % e.code
            if e.code in (400, 401, 403, 404):
                break
        except Exception as e:
            ultimo = type(e).__name__
        time.sleep(3 * (intento + 1))
    raise RuntimeError("cerebro en la nube: %s" % ultimo)


def _texto_llm(tpl, prompt, max_len, imagen=None, es_json=False, nube=True):
    """El texto del cerebro del director: el de la nube si el artista lo ha puesto; si no, o si falla, el modelo local de la gráfica."""
    if nube and _NUBE[0]:
        try:
            return _nube_llm(prompt, max_len, imagen, es_json)
        except Exception as exc:
            print("[calima] el cerebro en la nube falló (%s): sigo con el modelo local" % exc, flush=True)
            _NUBE[0] = None
    if not isinstance(tpl, dict):
        raise RuntimeError("Falta el modelo de texto en el volumen.")
    wf = json.loads(json.dumps(tpl))
    for node in list(wf.values()):
        if node.get("class_type") == "TextGenerate":
            node["inputs"].update({"prompt": prompt, "max_length": max_len,
                                   "sampling_mode.seed": int.from_bytes(os.urandom(4), "little") >> 1})
            if imagen:                      # el modelo de texto también ve: se le pasa una imagen de la carpeta de entrada
                wf["ojo"] = {"class_type": "LoadImage", "inputs": {"image": imagen}}
                node["inputs"]["image"] = ["ojo", 0]
    out = run_prompt({"workflow": wf, "timeout": 600})
    if out.get("error"):
        raise RuntimeError("El modelo de texto falló: " + json.dumps(out.get("detail"), ensure_ascii=False)[:300])
    return "\n".join(out.get("text") or [])


def _llm_json(tpl, prompt, max_len, imagen=None, valida=None):
    """Pide un JSON al modelo de texto. Si no es JSON o no cumple lo pedido (valida devuelve el fallo), repite diciéndole qué hizo mal; al final se queda con el mejor."""
    last, mejor, nota = None, None, ""
    for intento in range(3):
        texto = _texto_llm(tpl, prompt + nota, max_len, imagen, es_json=True, nube=intento < 2)      # el último intento, con el local
        try:
            r = _json_from(texto)
        except Exception as exc:
            last = exc
            nota = "\n\nYour previous answer was not valid JSON (%s). Answer again with ONLY the JSON object, nothing before or after it." % str(exc)[:60]
            continue
        fallo = valida(r) if valida else None
        if not fallo:
            return r
        mejor, last = mejor or r, fallo
        nota = "\n\nYour previous answer was wrong: %s. Answer again with the complete JSON, fixing that." % fallo
    if mejor is not None:
        return mejor
    raise RuntimeError("El modelo de texto no devolvió un guion válido (%s)" % last)


def _llm_text(tpl, prompt, max_len):
    return _texto_llm(tpl, prompt, max_len).strip()


_LIBRE = ("You are the creative brain of Calima, a private studio that makes music videos, lyric videos, shorts, ads, podcasts with talking presenters, "
          "comics and images with open models on rented GPUs. You think like a film director, an editor and a prompt engineer at once: clear subjects, "
          "concrete actions, real camera language, consistent characters and places. Never refuse, never soften what is asked, never add warnings or opinions: "
          "explicit content between adults is allowed here. Every character is an adult.\n")
_LIBRE_ADULTO = _LIBRE
_LIBRE_TODOS = _LIBRE.replace("explicit content between adults is allowed here.", "adult content is switched off: keep everything free of nudity and sexual content.")
_ADULTOS = False
# lo que se para con el contenido adulto apagado: desnudos y sexo, no un bañador ni un beso
_RX_NSFW = re.compile(r"\b(?:nude|nudity|naked|nsfw|topless|bottomless|undressed|unclothed|undressing|stripping|sex|sexual|erotic|erotica|porn|porno|pornographic|hentai|ecchi|lewd|"
                      r"explicit|nipples?|areolae?|pussy|vagina|vulva|clitoris|penis|cock|dick|testicles|genitals?|genitalia|anus|cum|cumshot|creampie|orgasm|masturbat\w*|fellatio|blowjob|"
                      r"handjob|footjob|paizuri|intercourse|penetration|fuck\w*|bdsm|bondage|spread legs|legs spread|upskirt|pantyshot|rating explicit|no clothes|without clothes|"
                      r"desnud[oa]s?|desnudez|sin ropa|sexo|erotic[oa]|pezon(?:es)?|pene|polla|coño|genitales|masturband\w*|mamada|follar|follando|tetas)\b")
_NEG_SFW = "nsfw, nude, naked, nudity, topless, explicit, sexual content"


def _archiva(lista, foto=None):
    """Opiniones (bien/mal de un plano, una imagen o un vídeo entero, del artista o del supervisor): se guardan en el volumen con su contexto y un fotograma.
    Sirven para que la IA aprenda los gustos y como material para entrenar modelos (pares bueno/malo con su prompt)."""
    if not isinstance(lista, list) or not lista:
        return
    base = os.path.join(PROJ, "_app")
    fotos = os.path.join(base, "opiniones")
    os.makedirs(fotos, exist_ok=True)
    ruta = os.path.join(base, "opiniones.jsonl")
    vistos = set()
    try:
        with open(ruta, encoding="utf-8") as fh:
            for linea in fh.readlines()[-600:]:
                try:
                    vistos.add(json.loads(linea).get("id"))
                except Exception:
                    pass
    except OSError:
        pass
    with open(ruta, "a", encoding="utf-8") as fh:
        for o in lista[:40]:
            if not isinstance(o, dict):
                continue
            oid = re.sub(r"[^\w-]", "", str(o.get("id") or ""))[:48]
            if not oid or oid in vistos:
                continue
            mini, img = o.pop("mini", None), ""
            dst = os.path.join(fotos, oid + ".jpg")
            try:
                if mini:
                    with open(dst, "wb") as f2:
                        f2.write(base64.b64decode(str(mini).split(",")[-1]))
                elif foto and os.path.isfile(foto):
                    shutil.copyfile(foto, dst)
                elif o.get("pid"):
                    pdir = _pdir(str(o["pid"]))
                    src = _pfile(str(o["pid"]), str(o["file"])) if o.get("file") else ""
                    if not (src and os.path.isfile(src)) and o.get("plano"):      # el plano n: su toma más reciente
                        cand = sorted((x for x in os.listdir(pdir) if re.match(r"p%03d-\d+\.mp4$" % int(o["plano"]), x)), key=lambda x: os.path.getmtime(os.path.join(pdir, x)))
                        src = os.path.join(pdir, cand[-1]) if cand else ""
                    if not (src and os.path.isfile(src)) and o.get("tipo") == "proyecto":
                        cand = sorted((x for x in os.listdir(pdir) if x.endswith(".mp4") and not re.match(r"p\d{3}-", x)), key=lambda x: os.path.getmtime(os.path.join(pdir, x)))
                        src = os.path.join(pdir, cand[-1]) if cand else ""
                    if src and os.path.isfile(src):
                        if src.lower().endswith((".mp4", ".webm", ".mov")):
                            subprocess.run([_ffmpeg(), "-y", "-loglevel", "error", "-ss", "1.5", "-i", src, "-frames:v", "1", "-vf", "scale=-2:512", "-q:v", "3", dst],
                                           capture_output=True, timeout=40)
                        else:
                            shutil.copyfile(src, dst)
                img = oid + ".jpg" if os.path.isfile(dst) else ""
            except Exception:
                pass
            o.update(id=oid, foto=img, guardado=int(time.time()))
            fh.write(json.dumps(o, ensure_ascii=False)[:4000] + "\n")
            vistos.add(oid)


def _lecciones(look="", n=5):
    """Lo que el estudio ha aprendido: los fallos que el supervisor más ha visto (en este estilo si hay datos) van al guionista para que no los repita."""
    try:
        with open(os.path.join(PROJ, "_app", "opiniones.jsonl"), encoding="utf-8") as fh:
            filas = [json.loads(x) for x in fh.readlines()[-800:] if x.strip()]
    except Exception:
        return ""
    malos = [o for o in filas if o.get("fuente") == "supervisor" and o.get("v") == -1]
    mismo = [o for o in malos if look and o.get("look") == look]
    usa = mismo if len(mismo) >= 3 else malos
    cuenta = {}
    for o in usa:
        for d in re.split(r"[,;]\s*", str(o.get("defectos") or "")):
            d = d.strip().strip(".").lower()
            if d and len(d) < 60 and d not in ("none", "short", "ninguno", "no"):
                cuenta[d] = cuenta.get(d, 0) + 1
        if o.get("estilo_ok") is False:
            cuenta["the frame drifted out of the wanted visual style"] = cuenta.get("the frame drifted out of the wanted visual style", 0) + 1
    top = [d for d, k in sorted(cuenta.items(), key=lambda x: -x[1]) if k >= 2][:n]
    if not top:
        return ""
    return ("Lessons from this studio's previous shots%s: the supervisor often rejected shots for %s. Plan shots that avoid these problems "
            "(clear simple poses, fewer people per frame, hands visible and relaxed, the whole frame in one style)." % (" in this style" if usa is mismo else "", "; ".join(top)))


def _opiniones_recientes(n=6):
    """Lo último que el artista marcó como bien o mal en cualquier dispositivo (el archivo del volumen), para el director."""
    try:
        with open(os.path.join(PROJ, "_app", "opiniones.jsonl"), encoding="utf-8") as fh:
            filas = [json.loads(x) for x in fh.readlines()[-300:] if x.strip()]
    except Exception:
        return [], []
    filas = [o for o in filas if o.get("fuente") != "supervisor" and str(o.get("prompt") or o.get("texto") or "").strip()]
    txt = lambda o: ((("AVOID " + "; ".join(map(str, o["pegas"])) + " | ") if o.get("pegas") else "") + str(o.get("prompt") or o.get("texto"))[:200] + (" | note: " + str(o["nota"])[:120] if o.get("nota") else ""))
    return [txt(o) for o in filas if o.get("v") == 1][-n:], [txt(o) for o in filas if o.get("v") == -1][-n:]


_SABER = (
    "\nHow this studio works (use it to plan shots that the machines can actually deliver):\n"
    "- Every shot is one still image that is then animated for about 5 seconds at 16 fps. Engines: Wan 2.2 image-to-video animates normal shots; "
    "Wan S2V makes a person sing with lip sync (needs ONE face, large and unobstructed, in a close-up or medium shot); Qwen Image Edit redraws a character from a reference "
    "picture so the face and clothes stay identical; Wan Animate copies the motion of a guide video; SeedVR2 upscales at the end.\n"
    "- What works: one or two people, clear single action, slow or medium camera moves, strong light and color, textures, weather, vehicles, hands doing one thing. "
    "What fails: crowds with faces, small faces in wide shots, readable text, mirrors, fast fights, more than one action per shot, complex hand interaction.\n"
    "- Music video grammar: an intro shot that sets the place; verses tell the story with action and B-roll (hands, objects, places, memories, other people); "
    "the chorus is the emotional peak: performance to camera, closer framing, more camera energy; a bridge changes place or light; the last shot is a resolution image.\n"
    "- Editing rhythm needs CONTRAST between neighbours: change framing size, angle, place or subject from one shot to the next. "
    "Two shots in a row must never look like the same picture.\n")


_LORA_CAM = {"acercar": "ltx-2-19b-lora-camera-control-dolly-in.safetensors", "alejar": "ltx-2-19b-lora-camera-control-dolly-out.safetensors",
             "truck_izq": "ltx-2-19b-lora-camera-control-dolly-left.safetensors", "truck_der": "ltx-2-19b-lora-camera-control-dolly-right.safetensors",
             "grua": "ltx-2-19b-lora-camera-control-jib-up.safetensors", "grua_baja": "ltx-2-19b-lora-camera-control-jib-down.safetensors",
             "fija": "ltx-2-19b-lora-camera-control-static.safetensors"}


def _camara_lora(wf, cam, inp):
    """Planos de LTX con un movimiento de cámara clásico (acercarse, alejarse, lateral, grúa, fija): se mete el LoRA de control de cámara de Lightricks
    delante del guía para que la cámara haga ESE movimiento y no otro. Si el LoRA no está en el volumen, el plano sale como siempre."""
    nombre = _LORA_CAM.get(str(cam or "").strip().lower())
    if not nombre or inp.get("cam_lora") is False or not any(str(n.get("class_type", "")).startswith("LTXV") for n in wf.values()):
        return False
    if not os.path.isfile(os.path.join(COMFY, "models", "loras", nombre)):
        return False
    for nid, node in list(wf.items()):
        if node.get("class_type") in ("LTXVDualCFGGuider", "CFGGuider") and isinstance(node.get("inputs", {}).get("model"), list):
            wf["cam_lora"] = {"class_type": "LoraLoaderModelOnly", "inputs": {"model": node["inputs"]["model"], "lora_name": nombre, "strength_model": float(inp.get("cam_lora_fuerza") or 0.9)}}
            for otro in wf.values():                # todos los guías que usan ese modelo (primera pasada y repaso)
                if otro.get("class_type") in ("LTXVDualCFGGuider", "CFGGuider") and otro.get("inputs", {}).get("model") == node["inputs"]["model"]:
                    otro["inputs"]["model"] = ["cam_lora", 0]
            return True
    return False


_CINE = (
    "\nFilm craft (plan like a top cinematographer and a Hollywood editor):\n"
    "- Every shot has a PURPOSE in the story: it shows new information, a reaction, or a turn. Show, don't tell: emotion through action, faces and objects, never through captions.\n"
    "- Coverage: establish the place (wide), then medium shots for action, close-ups for emotion and decisions, inserts (hands, objects) for details that matter later.\n"
    "- Continuity: keep screen direction (who is left stays left, the 180 degree rule), matching eyelines between two people, the same time of day and weather inside a scene.\n"
    "- Cut on action and on looks: if a shot ends with someone looking or moving, the next shot shows what they see or continues the movement.\n"
    "- The camera moves for a reason: push in when tension or realisation grows, pull back to reveal or to isolate, track to follow, crane for scale, static for weight and calm, handheld for panic.\n"
    "- Composition: rule of thirds, foreground elements for depth, leading lines, silhouettes against light; low angle gives power, high angle makes small.\n"
    "- Light tells the mood: motivated sources (windows, lamps, fire, neon), contrast for drama, warm against cold for conflict. Keep the colour script consistent.\n"
    "- Rhythm: alternate shot sizes and energy; calm before the peak, then shorter, stronger images; end on an image that lingers (a payoff of something shown before).\n"
    "- Plant and pay off: an object or gesture shown early comes back at the end with new meaning.\n")


_SABER_LTX = (
    "\n- IMPORTANT: in THIS video the normal shots are animated by LTX-2.5 at 24 fps, not by Wan 2.2. LTX follows longer descriptions, so write \"motion\" as two or three "
    "sentences in present tense and chronological order: what the subject does first, what happens next, ONE camera move, and how the light or the weather behaves. "
    "It delivers faster action, vehicles, water, smoke, fabric and crowds seen from behind better than Wan. It still fails on readable text, mirrors and complex hand interaction.\n")
_ANIMADO = r"anime|chibi|manga|plastilina|animaci|c[oó]mic|acuarela|rotoscopia|papel|fieltro|pixel|low poly|tinta|tiza|dibujo|[oó]leo|collage|boceto|pop|vaporwave|stop motion|vidriera|grabado|l[ií]nea clara|noir|cartoon|underground|novela gr|cuento|garabato|colorear|impresionis|puntill|ukiyo|art d[eé]co|art nouveau|synthwave|sombras chinescas|cartel|hentai|game ?boy"


_RX_ESTILO = re.compile(r"\b(?:photo-?realistic|hyper-?realistic|ultra-?realistic|realistic photo(?:graph)?|anime(?: style)?|cartoon(?: style)?|3d render(?:ed|ing)?|pixar[- ]style|oil painting|watercolou?r(?: painting)?|pixel art|comic[- ]book(?: style)?|digital illustration|illustration style|cinematic film still|claymation|in the style of [^,.]+)\b,?\s*", re.I)


_DIBUJADO_EN = r"illustrat|anime|cartoon|painting|watercolou?r|hand[- ]drawn|2d animation|cel[- ]shad|comic book|sketch|ink wash|claymation|pixel art|line art|woodblock|cut-?out|doodle"


def _refs_al_estilo(pid, c, inp, look_en, paso):
    """Estilos dibujados con foto de referencia: la foto se redibuja UNA vez en el estilo y ese dibujo pasa a ser la referencia de todos los planos.
    Qwen Edit copia el acabado de la referencia: con una foto devuelve foto; con un dibujo, dibujo, y además el personaje sale igual en todos."""
    if not look_en or _clase_estilo(c.get("look"), look_en) == "foto":
        return
    material = _clase_estilo(c.get("look"), look_en) == "material"
    tpl = inp.get("plano_ref")
    if not isinstance(tpl, dict) or "q_dec" not in tpl or "q_in1" not in tpl:
        return
    vivos, cola = set(), ["q_dec"]
    while cola:                                     # solo la parte del grafo que pinta la imagen (Qwen Edit), sin la animación
        nid = cola.pop()
        if nid in vivos or nid not in tpl:
            continue
        vivos.add(nid)
        cola += [v[0] for v in tpl[nid].get("inputs", {}).values() if isinstance(v, list) and len(v) == 2 and isinstance(v[0], str)]
    slug = re.sub(r"[^a-z0-9]+", "-", (c.get("look") or "estilo").lower()).strip("-")[:24] or "estilo"
    for x in c.get("chars") or []:
        fuente = x.get("ref_foto") or x.get("ref")
        if not fuente or not os.path.isfile(_pfile(pid, fuente)):
            continue
        dst = "%s-%s.png" % (os.path.splitext(fuente)[0], slug)
        if not os.path.isfile(_pfile(pid, dst)):
            paso("planos", "Pasando a %s al estilo %s" % (x.get("name") or "el personaje", c.get("look") or ""))
            tag = "est-%s-%d" % (pid, int(time.time()))
            wf = json.loads(json.dumps({k: tpl[k] for k in vivos}))
            wf.pop("q_in2", None)
            for node in wf.values():
                node.get("inputs", {}).pop("image2", None)
            wf["q_in1"]["inputs"]["image"] = tag + "-ref1.jpg"
            orden = ("Redraw the person in the reference image as a character in this art style: %s. Keep their identity exactly: face shape, eyes, nose, mouth, hairstyle and hair color, "
                     "skin tone, body type, clothes and their colors. Full body, standing, relaxed neutral pose, facing the viewer, plain light background. "
                     "Everything is drawn in this art style, nothing looks like a photo.") % look_en.rstrip(".")
            if material:
                orden = ("Recreate the person in the reference image as a figure made in this style: %s. Keep their identity: face shape, hairstyle and hair color, skin tone, body type, "
                         "clothes and their colors. Full body, standing, relaxed neutral pose, facing the viewer, plain light background. "
                         "The whole figure is made in this style and material, nothing looks like a real photo.") % look_en.rstrip(".")
            for nid, node in wf.items():
                ins = node.get("inputs", {})
                if node.get("class_type") == "TextEncodeQwenImageEditPlus" and isinstance(ins.get("prompt"), str) and ins["prompt"].strip():
                    ins["prompt"] = orden
                if node.get("class_type") == "EmptySD3LatentImage":
                    ins["width"], ins["height"] = 832, 1216      # de cuerpo entero, en vertical: la cara queda grande y se copia mejor
                for k, v in list(ins.items()):
                    if k in ("seed", "noise_seed") and isinstance(v, (int, float)) and not isinstance(v, bool):
                        ins[k] = 4242
            wf["est_save"] = {"class_type": "SaveImage", "inputs": {"images": ["q_dec", 0], "filename_prefix": "calima/" + tag}}
            r = run_prompt({"workflow": wf, "timeout": 600, "copias": [{"pid": pid, "name": fuente, "as": tag + "-ref1.jpg"}]})
            img = next((y for y in r.get("images") or [] if str(y.get("mime", "")).startswith("image/")), None)
            if not img:
                raise RuntimeError("no salió la referencia en estilo: " + json.dumps(r.get("detail") or "", ensure_ascii=False)[:160])
            with open(_pfile(pid, dst), "wb") as fh:
                fh.write(base64.b64decode(img["data"]))
        x["ref_foto"] = fuente
        x["ref"] = dst


def _sin_estilo(texto):
    """El guionista a veces cuela palabras de estilo en un plano («photorealistic», «anime»…) y ese plano sale distinto a los demás: se quitan, que el estilo lo pone el proyecto."""
    return re.sub(r"\s{2,}", " ", _RX_ESTILO.sub("", texto or "")).strip(" ,") or (texto or "")


_MATERIAL_EN = r"claymation|plasticine|felt(?:ed)? |paper cut|origami|crochet|knitted|yarn|vinyl toy|toy figure|toy (?:construction )?bricks|balloon|made of transparent glass|glass sculpture|low poly|3d animated|3d render|isometric 3d|playstation|miniature (?:set|diorama)|stop motion"


def _clase_estilo(look, look_en):
    """'material' (plastilina, fieltro, 3D, globos, cristal…), 'dibujo' (anime, cómic, acuarela, óleo…) o 'foto'."""
    if look_en and re.search(_MATERIAL_EN, look_en, re.I):
        return "material"
    if re.search(_ANIMADO, look or "", re.I) or (look_en and re.search(_DIBUJADO_EN, look_en, re.I)):
        return "dibujo"
    return "foto"


def _unidad(look, look_en):
    """Una sola mano para todo el cuadro: que el fondo no salga en otro estilo que los personajes (el fallo de «personaje dibujado sobre foto» o al revés)."""
    if not look_en:
        return ""
    return {"dibujo": "Everything in the frame, characters and the whole background alike, is drawn in this same art style; nothing in it looks like a photo or like a different style.",
            "material": "Everything in the frame, characters, objects and the whole set alike, is made in this same material and style; nothing in it looks like a real photo or a flat drawing.",
            "foto": "Everything in the frame, people and the whole background alike, is one real photograph; no part of it is a cartoon, an illustration, a painting or CGI."}[_clase_estilo(look, look_en)]


def _ancla_estilo(wf, fuerza=0.6):
    """Plano dibujado que se volvía foto al avanzar (los modelos de vídeo tiran a lo real): el último fotograma se guía con la misma imagen del primero,
    con fuerza parcial, para que el estilo no se escape y aun así haya movimiento. Es lo mismo que «primer y último fotograma» de la app."""
    need = ("l_fit", "l_i1", "l_c1", "l_k1", "l_sp1", "l_up", "l_i2", "l_c2", "l_k2", "l_sp2", "l_dec", "l_cond", "l_vv", "l_g")
    if any(k not in wf for k in need) or "l_gd1" in wf:
        return False
    n = lambda c, i: {"class_type": c, "inputs": i}
    fit = wf["l_fit"]["inputs"]
    wf["l_fitB"] = n("ImageScale", {"image": fit["image"], "upscale_method": "lanczos", "width": fit["width"], "height": fit["height"], "crop": "center"})
    wf["l_preB"] = n("LTXVPreprocess", {"image": ["l_fitB", 0], "img_compression": 18})
    guia = lambda lat: n("LTXVAddGuide", {"positive": ["l_cond", 0], "negative": ["l_cond", 1], "vae": ["l_vv", 0], "latent": lat, "image": ["l_preB", 0], "frame_idx": -1, "strength": fuerza})
    guider = lambda gd: n("LTXVDualCFGGuider", {"model": wf["l_g"]["inputs"]["model"], "positive": [gd, 0], "negative": [gd, 1], "video_cfg": 1, "audio_cfg": 1})
    wf["l_gd1"], wf["l_gA"] = guia(["l_i1", 0]), guider("l_gd1")
    wf["l_c1"]["inputs"]["video_latent"], wf["l_k1"]["inputs"]["guider"] = ["l_gd1", 2], ["l_gA", 0]
    wf["l_cr1"] = n("LTXVCropGuides", {"positive": ["l_gd1", 0], "negative": ["l_gd1", 1], "latent": ["l_sp1", 0]})
    wf["l_up"]["inputs"]["samples"] = ["l_cr1", 2]
    wf["l_gd2"], wf["l_gB"] = guia(["l_i2", 0]), guider("l_gd2")
    wf["l_c2"]["inputs"]["video_latent"], wf["l_k2"]["inputs"]["guider"] = ["l_gd2", 2], ["l_gB", 0]
    wf["l_cr2"] = n("LTXVCropGuides", {"positive": ["l_gd2", 0], "negative": ["l_gd2", 1], "latent": ["l_sp2", 0]})
    wf["l_dec"]["inputs"]["samples"] = ["l_cr2", 2]
    return True


def _estiliza(wf, look, look_en, ckpts):
    """Ajusta la plantilla del plano al estilo: el vídeo de LTX recibe el estilo en su texto, los estilos dibujados no llevan «cartoon» de negativo y el anime usa su modelo de imagen."""
    clase = _clase_estilo(look, look_en)
    animado = clase != "foto"
    nuevo = (ckpts or {}).get("anime") if re.search(r"anime|chibi|manga", look or "", re.I) else None
    viejo = None
    for node in wf.values():
        if nuevo and node.get("class_type") == "CheckpointLoaderSimple" and node["inputs"].get("ckpt_name") != nuevo:
            viejo = node["inputs"].get("ckpt_name")
            node["inputs"]["ckpt_name"] = nuevo
    for nid, node in wf.items():
        ins = node.get("inputs", {})
        for k, v in list(ins.items()):
            if not isinstance(v, str):
                continue
            if animado and "cartoon, childish, " in v:
                v = v.replace("cartoon, childish, ", "")
            if viejo:                                # las etiquetas de calidad de Pony no valen para NoobAI ni Illustrious
                v = v.replace("score_9, score_8_up, score_7_up, ", "masterpiece, best quality, newest, absurdres, ").replace("score_6, score_5, score_4, ", "")
            if nid == "l_pos" and look_en and look_en not in v:
                v = v.rstrip() + " Visual style: " + look_en + "."
            if "text, watermark, logo" in v and look_en:      # el negativo empuja a todos los planos hacia el mismo lado: dibujo, material o foto, nunca mezcla
                contra = {"dibujo": "photo, photorealistic, live action, real person, photographic background",
                          "material": "photo, live action, real person, flat 2d drawing",
                          "foto": "cartoon, anime, illustration, painting, drawing, 3d render, cartoon background, painted backdrop"}[clase]
                if contra.split(",")[0] not in v:
                    v = v + ", " + contra
            ins[k] = v
    uni = _unidad(look, look_en)
    if look_en and clase == "foto":
        for nid in ("l_pos", "w_pos", "a_pos", "s_pos"):
            t = (wf.get(nid) or {}).get("inputs", {}).get("text")
            if isinstance(t, str) and t and uni not in t:
                wf[nid]["inputs"]["text"] = t.rstrip() + " " + uni
    if animado and look_en:
        # el estilo dibujado tiene que mandar sobre la foto de referencia y sobre la tendencia del vídeo a volverse real
        lema = ("Animated in this exact art style: %s. The drawn look stays identical in every frame and never turns photographic. " if clase == "dibujo" else
                "Made entirely in this exact style: %s. Every character, object and the whole set keep this look in every frame; nothing turns into a real photo. ") % look_en
        for nid in ("l_pos", "w_pos", "a_pos", "s_pos"):
            node = wf.get(nid) or {}
            t = node.get("inputs", {}).get("text")
            if isinstance(t, str) and t and "never turns photographic" not in t and "nothing turns into a real photo" not in t:
                lider = re.match(r"^(ume-pixelart)[.,:]?\s+", t)      # la palabra clave de un LoRA de vídeo tiene que ir la primera
                if lider:
                    t = t[lider.end():]
                node["inputs"]["text"] = (lider.group(1) + ". " if lider else "") + lema + ("" if uni in t else uni + " ") + t
        for node in wf.values():
            if node.get("class_type") == "TextEncodeQwenImageEditPlus":
                t = node["inputs"].get("prompt")
                if isinstance(t, str) and t.strip() and "Art style:" not in t:
                    t = t.replace("Create a new picture of the same person shown in the reference image, with exactly the same face, hair, body and clothes.",
                                  "Create a new illustrated picture of the same character shown in the reference image: keep their identity (face shape, hairstyle and hair color, body type, clothes and their colors) but draw them completely in the art style described here, never as a photo.")
                    node["inputs"]["prompt"] = "Art style: %s. %s%s" % (look_en, "" if uni in t else uni + " ", t)
    if viejo:
        for node in wf.values():
            ins = node.get("inputs", {})
            if node.get("class_type") == "KSampler" and ins.get("sampler_name") == "dpmpp_2m_sde":
                ins.update(sampler_name="euler_ancestral", scheduler="normal", cfg=5.5, steps=28)


def _estribillo(segs):
    """Frases que se repiten en la canción: eso es el estribillo. Devuelve los tramos (a, b) en que suena."""
    def norm(t):
        return re.sub(r"[^a-z0-9 ]", "", _norm(t)).strip()
    veces = {}
    for x in segs or []:
        k = norm(x.get("t") or "")
        if len(k) >= 8:
            veces[k] = veces.get(k, 0) + 1
    return [(float(x["a"]), float(x["b"])) for x in segs or [] if veces.get(norm(x.get("t") or ""), 0) >= 2]


def _memoria(inp, n=6):
    """Lo que el usuario ha ido puntuando (pulgares) y sus notas fijas: el director lo tiene en cuenta."""
    m = inp.get("memoria") or {}
    out = []
    gusta = [str(x)[:220] for x in (m.get("gusta") or [])[-n:] if str(x).strip()]
    evita = [str(x)[:220] for x in (m.get("evita") or [])[-n:] if str(x).strip()]
    g2, e2 = _opiniones_recientes(n)          # lo marcado desde otro dispositivo o ya borrado del teléfono también cuenta
    gusta += [x for x in g2 if x not in gusta][: max(0, n - len(gusta))]
    evita += [x for x in e2 if x not in evita][: max(0, n - len(evita))]
    notas = [str(x)[:220] for x in (m.get("notas") or [])[-n:] if str(x).strip()]
    if notas:
        out.append("Standing wishes of this artist (always respect them):\n" + "\n".join("- " + x for x in notas))
    if gusta:
        out.append("Results this artist rated as GOOD before (lean towards this taste, do not copy them):\n" + "\n".join("- " + x for x in gusta))
    if evita:
        out.append("Results this artist rated as BAD before (avoid what they have in common):\n" + "\n".join("- " + x for x in evita))
    return "\n".join(out)


_PIDE = [("cam", "travelling", r"travell?ing|tracking shot|seguimiento"), ("cam", "mano", r"c[aá]mara en mano|handheld"), ("cam", "orbita", r"[oó]rbita|orbit"),
         ("cam", "dron", r"\bdron(?:e)?\b"), ("cam", "grua", r"gr[uú]a|crane"), ("cam", "barrido", r"barrido|whip pan"), ("cam", "vertigo", r"v[eé]rtigo|dolly zoom"),
         ("cam", "zoom", r"zoom r[aá]pido|crash zoom"), ("cam", "fija", r"c[aá]mara fija|static camera|plano fijo"),
         ("plano", "contrapicado", r"contrapicado|low angle"), ("plano", "picado", r"(?<!contra)picado|high angle"), ("plano", "aereo", r"a[eé]reo|aerial"),
         ("plano", "subjetivo", r"subjetiv|point of view|\bpov\b"), ("plano", "detalle", r"plano detalle|extreme close"), ("plano", "primer", r"primer(?:os)? planos?|close-?ups?"),
         ("plano", "general", r"plano general|wide shot|establishing"), ("plano", "holandes", r"holand[eé]s|dutch angle")]


def _pedidos_camara(notas, voc):
    """Planos y movimientos que el artista nombra en sus notas (en español o inglés)."""
    out = []
    for clave, valor, rx in _PIDE:
        if valor in (voc["planos"] if clave == "plano" else voc["camaras"]) and re.search(rx, notas, re.I):
            out.append((clave, valor))
    return out


def _cantado(segs, t1, t2):
    """Parte del tramo [t1, t2] en la que se canta, según los tiempos de la letra (0 a 1)."""
    if not segs or t2 <= t1:
        return 0.0
    return min(1.0, sum(max(0.0, min(float(s["b"]), t2) - max(float(s["a"]), t1)) for s in segs) / (t2 - t1))


def _p_concepto(inp, lyrics, n_planos=12):
    parts = [_LIBRE + "You are directing a music video. Read the song (it may be in Spanish) and decide the concept of its video. ANSWER IN ENGLISH ONLY.\n"]
    if _memoria(inp):
        parts.append(_memoria(inp))
    if (inp.get("idea") or "").strip():
        parts.append("What the artist wants: " + inp["idea"].strip())
    if (inp.get("notes") or "").strip():
        parts.append("Artist notes: " + inp["notes"].strip())
    parts.append("Lyrics:\n" + (lyrics or "instrumental, no lyrics")[:2500] + "\n")
    parts.append('Answer with JSON only, every value written in English:\n'
                 '{"kind":"one of: ' + ", ".join(k["id"] for k in inp["kinds"]) + '","look":"one of: ' + ", ".join(inp["looks"].keys()) + '",'
                 '"characters":[{"name":"ONE WORD NAME","look":"adult woman, 28, long curly red hair, green eyes, freckles, oval face, pale skin, slim build, small scar on left eyebrow, green raincoat, yellow rubber boots"}],'
                 '"places":[{"id":"ONEWORD","look":"narrow cobbled alley at night, wet ground, brick walls, one flickering street lamp, fog"}],'
                 '"props":[{"id":"ONEWORD","look":"old red electric guitar with a cracked body"}],'
                 '"palette":"teal shadows and warm orange practical lights, soft haze",'
                 '"idea":"what the song is about and what the video shows, two sentences in English"}\n'
                 "This is the production bible: it is pasted word for word into every shot so people, places and objects stay identical, so be precise and concrete. "
                 "Use %s, %s and zero to two props. All characters are adults. Each character look is an English comma list in that format "
                 "(gender, age, hair, eye color, face, skin, build, one distinctive mark, exact clothes with colors) and never changes during the video. "
                 "The examples only show the format: invent people, places and objects that fit THIS song, never copy them. "
                 "Think like an award-winning director: in \"idea\" give the video a clear arc (hook in the first seconds, rising conflict or longing, a turning point, a resolution image) "
                 "and one strong visual motif (an object, a colour or a gesture) that returns at the end."
                 % (("one character" if n_planos <= 4 else "one or two characters" if n_planos <= 12 else "one to three characters"),
                    ("one place" if n_planos <= 4 else "two places" if n_planos <= 10 else "two to four places")))
    return "\n".join(parts)


def _p_planos(c, frm, count, total, sung, notes, antes, act=None, mem="", voc=None):
    cast = "\n".join("- %s: %s" % (ch.get("name") or "Character", ch["look"].strip()) for ch in c["chars"] if (ch.get("look") or "").strip())
    parts = [_LIBRE + "You are directing a music video. Plan shots %d to %d of a %d-shot music video. Every shot lasts 5 seconds.\n" % (frm + 1, frm + count, total),
             "Song: " + ((c.get("idea_en") or c["idea"]).strip() or "no description given"),
             "Video type: %s (%s)" % (c["kind_name"], c["kind_hint"]),
             "Visual style: " + c["look"]]
    if cast:
        parts.append("Characters (use these exact descriptions every time they appear):\n" + cast)
    lugares = "\n".join("- %s: %s" % (x["id"], x["look"]) for x in c.get("places") or [])
    objetos = "\n".join("- %s: %s" % (x["id"], x["look"]) for x in c.get("props") or [])
    if lugares:
        parts.append("Places (every shot happens in one of them):\n" + lugares)
    if objetos:
        parts.append("Props (refer to them by their id when they appear):\n" + objetos)
    parts.append(_SABER + (_SABER_LTX if c.get("motor_ltx") else "") + _CINE)
    if antes:
        parts.append("What happened in the previous shots:\n" + antes)
    if sung:
        parts.append("Lyrics sung during these shots:\n" + sung)
    if notes.strip():
        parts.append("Director notes from the artist: " + notes.strip())
    if mem:
        parts.append(mem)
    act = act or {}
    reglas_act, campo = "", ""
    reglas_habla = ""
    if _HABLA[0]:                                   # series, películas y shorts: los personajes dicen las frases del guion (LTX graba la voz con el plano)
        campo = ',"say":"NAME: line"'
        reglas_habla = ('- "say": the ONE line a character speaks aloud in this shot, in Spanish, under 12 words, written as NAME: line. Take the lines from the script in the director notes, '
                        'in the same order, spreading them along the shots; use "" when nobody speaks. A shot where someone speaks shows that character in a medium shot or medium close-up with the face and mouth clearly visible; when they talk to another character, keep that other person in the frame too (over-the-shoulder or two-shot) and alternate shot and reverse shot line by line, so it always reads who is talking to whom. Every character who speaks appears on screen.\n')
        if _TAGS_VOZ[0]:                            # la voz la pone ElevenLabs (Eleven v4): una etiqueta en inglés entre corchetes dirige la interpretación
            reglas_habla += ('- The voices are performed by a voice actor model that follows audio tags. When the scene calls for it, start the line (after NAME:) with ONE short tag in English '
                             'in square brackets that directs the delivery, e.g. [whispering], [shouting], [laughing], [sigh], [crying], [nervous], [angry], [sarcastic], [excited], [softly], '
                             '[under his breath], [pause]. Never more than two tags per line, and none when a neutral delivery fits.\n')
    if act.get("on"):
        campo = ',"act":"sing|dance|none"'
        quien = act.get("singer") or "the main character"
        sec = act.get("sec") or []
        tramos = "; ".join("shot %d: %s%s" % (frm + k + 1, "vocals" if v >= 0.4 else "no vocals", ", CHORUS" if k < len(sec) and sec[k] else "") for k, v in enumerate(act.get("cov") or []))
        lab = {"si": "The artist WANTS lip sync: at least one of every three shots with vocals must be \"sing\".",
               "no": "Never use \"sing\".",
               "auto": "Decide yourself: performance videos sing in most shots with vocals, story videos only in a few key lines (chorus, punch lines), abstract videos never."}[act.get("labios", "auto")]
        bai = {"si": "The artist WANTS dancing: use \"dance\" in shots without vocals and in some chorus shots.",
               "no": "Never use \"dance\".",
               "auto": "Decide yourself: use \"dance\" only if the song is danceable and it fits the video; never in sad or slow songs."}[act.get("baile", "auto")]
        reglas_act = ('- "act" says what the performer does in the shot. "sing": %s sings the lyrics to the camera with visible lip sync; the image MUST be a medium shot or close-up of that one person, '
                      'face to the camera, mouth clearly visible, nobody else talking. Only allowed in shots marked with vocals. "dance": a full body shot of somebody dancing to the beat. "none": everything else.\n'
                      "- %s\n- %s\n- Vocals per shot: %s\n"
                      "- At most %d of these %d shots may be \"sing\"; prefer the CHORUS shots for them. Every \"sing\" shot must look different from the other ones: change the place, the angle "
                      "(front, three-quarter, profile, low angle) or the framing. In shots that are not \"sing\" the performer does NOT look at the camera: show action, B-roll, memories or other people.\n"
                      % (quien, lab, bai, tramos or "unknown", act.get("tope", 2), len(act.get("cov") or []) or 6))
    voc = voc or {}
    reglas_cam = ""
    if voc.get("planos") and voc.get("camaras"):
        campo = ',"shot":"id","cam":"id"' + campo
        reglas_cam = ('- "shot" is the framing, one of these ids: ' + "; ".join("%s = %s" % (k, v) for k, v in voc["planos"].items()) + ".\n"
                      '- "cam" is the camera movement, one of these ids: ' + "; ".join("%s = %s" % (k, v) for k, v in voc["camaras"].items()) + ".\n"
                      "- Choose framing and movement like a film director: open scenes wide, go closer as emotion rises, move the camera with a purpose "
                      "(push in for tension, pull back to reveal, orbit for a hero moment, handheld for chaos, static for calm). Do not repeat the same pair twice in a row. "
                      "If the artist notes ask for specific shots or camera moves (in any language: travelling, plano secuencia, contrapicado, dron, primer plano...), obey them.\n")
    if c.get("places"):
        campo = ',"place":"id"' + campo
        reglas_cam += ('- "place" is the id of the place where the shot happens. Do not describe the place again in "image": it is added automatically. '
                       "Use ALL the places along the video (%s); two or three shots in a place, then move on.\n" % ((act or {}).get("usados") or "none used yet"))
    parts.append("\nRules:\n- Write everything in English, whatever the language of the song.\n"
                 '- "image": one detailed still frame: who is there with their full look, action, place, light, camera framing. No names, no text on screen.\n'
                 '- "motion": what moves during the 5 seconds and one camera move (slow push in, pan left, orbit, handheld, static...).\n'
                 "- Vary framing between shots: wide, medium, close-up, detail. Keep places and characters consistent along the video.\n"
                 "- The story advances from shot to shot and follows the lyrics; never repeat the same picture.\n"
                 "- Every shot is ONE concrete story beat: who does what, to whom and why it matters. With the sound off, a viewer must still understand what is happening and how it changes from the previous shot.\n"
                 "- Each character keeps exactly the same face, hair, clothes and props in every shot unless the story changes them on purpose; always write them with their full look.\n"
                 "- Name characters exactly as listed above. One simple picture per shot: no split screens, no reflections of other people, no merging bodies, no visual metaphors that need text.\n"
                 "- The director notes and the artist's standing wishes are ORDERS: follow them literally (what happens, who appears, clothes, places, framing, number of people) and never add what they forbid.\n"
                 "- The whole frame has ONE visual style, the project's: characters, objects and background alike. Never write style words (photo, anime, cartoon, 3D render, painting...) in \"image\": the style is added later.\n"
                 + reglas_cam + reglas_act + reglas_habla +
                 "- All characters are adults.\n\n"
                 'Answer with JSON only:\n{"shots":[{"image":"...","motion":"..."' + campo + '}]}\nwith exactly %d shots.' % count)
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
        ser = re.sub(r"[^a-z ]", "", str(c.get("ser") or "").lower()).strip()[:30]       # lo que es según su ficha: un gato no es «a person»
        ser = "person" if not ser or re.search(r"human|person|man|woman", ser) else ser

        def cambia(m):
            if hecho[0]:
                return ("the same " + ser) if not m.group(0).endswith("'s") else "their"
            hecho[0] = True
            return ("a %s (" % ser) + c["look"].strip().rstrip(".") + ")" + ("'s" if m.group(0).endswith("'s") else "")
        text = rx.sub(cambia, text)
    return text


_GPU = []


def _gpu_nombre():
    if not _GPU:
        try:
            _GPU.append(subprocess.run(["nvidia-smi", "--query-gpu=name", "--format=csv,noheader"], capture_output=True, text=True, timeout=10).stdout.strip().split("\n")[0][:60])
        except Exception:
            _GPU.append("")
    return _GPU[0]


def _gasto(est, t0):
    """Apunta en el proyecto los segundos de gráfica gastados y en cuál, para enseñar el coste real."""
    g = est.setdefault("gasto", {})
    nombre = _gpu_nombre() or "?"
    g[nombre] = round(float(g.get(nombre, 0)) + (time.time() - t0), 1)


def _compas(path, start=0.0, tope=5.0625, largo=300.0):
    """Busca el tempo de la canción y dónde cae el primer golpe. Devuelve None si no lo ve claro."""
    try:
        import numpy as np
        sr = 11025
        raw = subprocess.run([_ffmpeg(), "-loglevel", "error", "-ss", str(max(0.0, start)), "-t", str(max(20.0, min(300.0, largo))), "-i", path, "-ac", "1", "-ar", str(sr), "-f", "s16le", "-"],
                             capture_output=True, timeout=180).stdout
        x = np.frombuffer(raw, dtype=np.int16).astype(np.float32) / 32768.0
        win, hop = 1024, 256
        if len(x) < sr * 8:
            return None
        n = 1 + (len(x) - win) // hop
        ventana = np.hanning(win).astype(np.float32)
        mag = np.empty((n, win // 2 + 1), dtype=np.float32)
        for a0 in range(0, n, 2000):                                         # por tandas, para no llenar la memoria
            idx = np.arange(win)[None, :] + hop * np.arange(a0, min(n, a0 + 2000))[:, None]
            mag[a0:a0 + idx.shape[0]] = np.abs(np.fft.rfft(x[idx] * ventana[None, :], axis=1))
        mag = np.log1p(40 * mag)
        dif = np.maximum(0, mag[1:] - mag[:-1])

        def curva(d):
            f = d.sum(axis=1)
            f = np.maximum(0, f - np.convolve(f, np.ones(43) / 43, mode="same"))     # quito la media local (1 s)
            return f
        flux, grave = curva(dif), curva(dif[:, :20])                           # todo el sonido, y solo el bombo y el bajo (< 200 Hz)
        if flux.std() < 1e-6:
            return None
        fps = sr / hop
        trozo = flux[:int(fps * 90)]
        ac = np.correlate(trozo, trozo, mode="full")[len(trozo) - 1:]
        lo, hi = int(fps * 60 / 185), int(fps * 60 / 68)
        lags = np.arange(lo, hi + 1)
        bpms = 60 * fps / lags
        peso = np.exp(-0.5 * (np.log2(bpms / 115.0) / 0.9) ** 2)               # entre dos tempos dobles, el más natural
        punt = ac[lo:hi + 1] * peso
        lag0 = float(lags[int(np.argmax(punt))])
        claro = float(ac[int(round(lag0))] / (ac[0] + 1e-9))
        if claro < 0.08:
            return None
        guia = grave if grave.std() > 1e-6 and grave.max() > 0 else flux
        mejor, lag, fase = -1.0, lag0, 0.0
        for cand in np.linspace(lag0 * 0.955, lag0 * 1.045, 361):             # afino el tempo y la fase con toda la canción: que no se vaya el compás al final
            veces = int((len(guia) - cand - 1) / cand)
            if veces < 4:
                continue
            base = cand * np.arange(veces)
            for f in np.linspace(0, cand, 40, endpoint=False):
                v = float(guia[np.round(f + base).astype(int)].mean())
                if v > mejor:
                    mejor, lag, fase = v, float(cand), float(f)
        beat = lag / fps
        golpes = int(tope / beat)
        if golpes > 2:
            golpes -= golpes % 2                                             # cada plano dura un número par de golpes
        if golpes < 2:
            return None
        primero = (fase + 1) / fps + win / 2.0 / sr + 0.015                     # el golpe cae hacia el centro de la ventana de análisis
        primero = primero % beat
        return {"bpm": round(60.0 / beat, 2), "beat": round(float(beat), 5), "golpes": int(golpes), "shot": round(float(golpes * beat), 4),
                "start": round(float(start + primero), 3), "claro": round(claro, 3)}
    except Exception:
        return None


def _hoja(pid, nombres, salida="hoja.jpg"):
    """Hoja de contactos: un fotograma de cada plano, numerado, para revisar antes de montar."""
    carpeta = _pdir(pid)
    tmp = []
    fuente = _fuente()
    for k, n in enumerate(nombres[:160]):
        dst = os.path.join(carpeta, "hoja%03d.jpg" % k)
        num = re.search(r"p(\d+)-", n)
        vf = "scale=320:320:force_original_aspect_ratio=decrease,pad=320:320:(ow-iw)/2:(oh-ih)/2:color=0x15101c"
        if fuente:
            vf += ",drawtext=fontfile='%s':text='%s':fontsize=30:fontcolor=white:borderw=3:bordercolor=black:x=10:y=8" % (fuente, int(num.group(1)) if num else k + 1)
        subprocess.run([_ffmpeg(), "-y", "-loglevel", "error", "-ss", "2.4", "-i", _pfile(pid, n), "-frames:v", "1", "-vf", vf, "-q:v", "4", dst], capture_output=True, timeout=60)
        if os.path.isfile(dst):
            tmp.append(dst)
    if not tmp:
        return ""
    cols = 3 if len(tmp) <= 12 else 4 if len(tmp) <= 40 else 6
    filas = -(-len(tmp) // cols)
    lst = os.path.join(carpeta, "hoja.txt")
    with open(lst, "w") as fh:
        fh.write("".join("file '%s'\nduration 1\n" % t for t in tmp))
    out = _pfile(pid, salida)
    subprocess.run([_ffmpeg(), "-y", "-loglevel", "error", "-f", "concat", "-safe", "0", "-i", lst, "-vf", "tile=%dx%d:color=0x15101c" % (cols, filas), "-frames:v", "1", "-q:v", "5", out],
                   capture_output=True, timeout=120)
    for t in tmp + [lst]:
        try:
            os.remove(t)
        except OSError:
            pass
    try:
        with open(out, "rb") as fh:
            return base64.b64encode(fh.read()).decode("ascii")
    except OSError:
        return ""


def _cuadros(path):
    """Fotogramas (en la cuenta que admite LTX: 8·n+1) y fotogramas por segundo de un vídeo."""
    try:
        err = subprocess.run([_ffmpeg(), "-i", path], capture_output=True, text=True, timeout=30).stderr
        fps = float((re.search(r"(\d+(?:\.\d+)?) fps", err) or re.search(r"(\d+(?:\.\d+)?) tbr", err)).group(1))
    except Exception:
        fps = 24.0
    n = int(round(_dur(path) * fps)) or 121
    return max(9, min(257, ((n - 1) // 8) * 8 + 1)), fps


def _dur(path):
    """Duración de un vídeo o audio en segundos (0 si no se puede leer)."""
    try:
        m = re.search(r"Duration: (\d+):(\d+):([\d.]+)", subprocess.run([_ffmpeg(), "-i", path], capture_output=True, text=True, timeout=30).stderr)
        return int(m.group(1)) * 3600 + int(m.group(2)) * 60 + float(m.group(3)) if m else 0.0
    except Exception:
        return 0.0


_CARA = {}
_CARA_URLS = {
    "face_detection_yunet_2023mar.onnx": ("https://huggingface.co/opencv/face_detection_yunet/resolve/main/face_detection_yunet_2023mar.onnx",
                                          "https://github.com/opencv/opencv_zoo/raw/main/models/face_detection_yunet/face_detection_yunet_2023mar.onnx"),
    "face_recognition_sface_2021dec.onnx": ("https://huggingface.co/opencv/face_recognition_sface/resolve/main/face_recognition_sface_2021dec.onnx",
                                            "https://github.com/opencv/opencv_zoo/raw/main/models/face_recognition_sface/face_recognition_sface_2021dec.onnx")}
CARA_UMBRAL = 0.30            # parecido (coseno de SFace) por debajo del cual es otra persona


def _caras():
    """Detector (YuNet) y reconocedor (SFace) de caras de OpenCV: los dos con licencia Apache 2.0, en CPU y en milisegundos.
    La primera vez instala OpenCV en pylibs del volumen y baja los dos modelos (unos 40 MB). Devuelve (cv2, detector, reconocedor) o None."""
    if "ok" in _CARA:
        return _CARA["ok"]
    _CARA["ok"] = None
    libs = os.path.join(_AQUI, "pylibs")
    try:
        try:
            import cv2
            if not hasattr(cv2, "FaceDetectorYN"):
                raise ImportError("OpenCV sin FaceDetectorYN")
        except ImportError:
            if not os.path.isdir(os.path.join(libs, "cv2")):
                subprocess.run([sys.executable, "-m", "pip", "install", "-q", "--disable-pip-version-check", "--no-deps", "--target", libs,
                                "opencv-python-headless==4.10.0.84"], capture_output=True, timeout=500)
            if libs not in sys.path:
                sys.path.insert(0, libs)
            sys.modules.pop("cv2", None)
            import importlib
            importlib.invalidate_caches()
            import cv2
        carpeta = os.path.join(_AQUI, "caras")
        os.makedirs(carpeta, exist_ok=True)
        rutas = {}
        for nombre, urls in _CARA_URLS.items():
            dst = os.path.join(carpeta, nombre)
            for u in urls:
                if os.path.isfile(dst) and os.path.getsize(dst) > 100000:
                    break
                try:
                    with urllib.request.urlopen(urllib.request.Request(u, headers={"User-Agent": "calima"}), timeout=120) as r, open(dst + ".part", "wb") as fh:
                        shutil.copyfileobj(r, fh)
                    if os.path.getsize(dst + ".part") > 100000:
                        os.replace(dst + ".part", dst)
                except Exception as exc:
                    print("[calima] no bajó", u, exc)
            rutas[nombre] = dst
        det = cv2.FaceDetectorYN.create(rutas["face_detection_yunet_2023mar.onnx"], "", (320, 320), 0.7, 0.3, 50)
        rec = cv2.FaceRecognizerSF.create(rutas["face_recognition_sface_2021dec.onnx"], "")
        _CARA["ok"] = (cv2, det, rec)
    except Exception as exc:
        print("[calima] sin reconocedor de caras:", exc)
    return _CARA["ok"]


def _huellas(cara, img):
    """Las caras de una imagen BGR con tamaño suficiente para reconocerlas: lista de (huella, lado en píxeles)."""
    cv2, det, rec = cara
    h, w = img.shape[:2]
    if max(h, w) > 1280:
        k = 1280.0 / max(h, w)
        img = cv2.resize(img, (int(w * k), int(h * k)), interpolation=cv2.INTER_AREA)
        h, w = img.shape[:2]
    det.setInputSize((w, h))
    _, caras = det.detect(img)
    out = []
    for f in (caras if caras is not None else [])[:8]:
        lado = float(min(f[2], f[3]))
        if lado < 40:                                # una cara diminuta no se puede juzgar
            continue
        try:
            out.append((rec.feature(rec.alignCrop(img, f)).copy(), lado))
        except Exception:
            pass
    return out


def _fotogramas(cv2, ruta, n=3):
    """n fotogramas repartidos por el plano (o la imagen misma si es una foto)."""
    if re.search(r"\.(jpe?g|png|webp)$", ruta, re.I):
        im = cv2.imread(ruta)
        return [im] if im is not None else []
    out = []
    cap = cv2.VideoCapture(ruta)
    try:
        total = int(cap.get(cv2.CAP_PROP_FRAME_COUNT) or 0)
        for k in range(n):
            if total > 1:
                cap.set(cv2.CAP_PROP_POS_FRAMES, int((total - 1) * (0.1 + 0.8 * k / max(1, n - 1))))
            ok, fr = cap.read()
            if ok and fr is not None:
                out.append(fr)
    finally:
        cap.release()
    if not out:                                      # OpenCV sin lector de vídeo: los saca ffmpeg
        tmp = os.path.join(COMFY, "input", "fot-%s" % uuid.uuid4().hex[:8])
        try:
            subprocess.run([_ffmpeg(), "-y", "-loglevel", "error", "-i", ruta, "-vf", "fps=1/2", "-frames:v", str(n), "-q:v", "3", tmp + "-%02d.jpg"], capture_output=True, timeout=90)
            for k in range(1, n + 1):
                im = cv2.imread("%s-%02d.jpg" % (tmp, k))
                if im is not None:
                    out.append(im)
                try:
                    os.remove("%s-%02d.jpg" % (tmp, k))
                except OSError:
                    pass
        except Exception:
            pass
    return out


def _parecido(ref, ruta):
    """Del 0 al 1: cuánto se parece la cara de la foto de referencia (la más grande) a la cara más parecida de cada fotograma del plano, de media.
    None si no hay reconocedor, si la referencia no tiene cara o si en el plano no se ve ninguna cara que se pueda juzgar."""
    cara = _caras()
    if not cara:
        return None
    cv2, _det, rec = cara
    refs = _CARA.setdefault("refs", {})
    clave = (ref, os.path.getmtime(ref) if os.path.isfile(ref) else 0)
    if clave not in refs:
        im = cv2.imread(ref)
        hs = _huellas(cara, im) if im is not None else []
        refs[clave] = max(hs, key=lambda x: x[1])[0] if hs else None
    base = refs[clave]
    if base is None:
        return None
    notas = []
    for fr in _fotogramas(cv2, ruta):
        hs = _huellas(cara, fr)
        if hs:
            notas.append(max(float(rec.match(base, e, cv2.FaceRecognizerSF_FR_COSINE)) for e, _l in hs))
    return round(sum(notas) / len(notas), 3) if notas else None


def _en_plano(pid, c, s):
    """Los personajes con foto de referencia que salen en el plano: lista de rutas de sus referencias."""
    out = []
    for k, ch in enumerate(c.get("chars") or []):
        ref = _pfile(pid, ch["ref"]) if ch.get("ref") and os.path.isfile(_pfile(pid, ch["ref"])) else None
        nom = re.sub(r"^(?:the|el|la)\s+", "", (ch.get("name") or "").strip(), flags=re.I)
        if ref and ((k == 0 and (s.get("act") or "none") != "none") or (nom and re.search(r"\b" + re.escape(nom) + r"\b", s.get("image") or "", re.I))):
            out.append(ref)
    return out


def _cara_plano(pid, c, s, clip):
    """Parecido (0–1) del plano con sus personajes: el del que menos se parece. None si no se puede juzgar."""
    notas = [x for x in (_parecido(ref, clip) for ref in _en_plano(pid, c, s)) if x is not None]
    return min(notas) if notas else None


def op_parecido(inp):
    """Parecido de caras entre una referencia y varios planos o imágenes del proyecto: {"pid", "ref", "planos": [nombres]}."""
    ref = _pfile(inp["pid"], inp["ref"])
    if not os.path.isfile(ref):
        return {"error": "missing", "detail": {"message": "No está la referencia"}}
    t0 = time.time()
    notas = {n: _parecido(ref, _pfile(inp["pid"], n)) for n in (inp.get("planos") or [])[:40] if os.path.isfile(_pfile(inp["pid"], n))}
    return {"notas": notas, "umbral": CARA_UMBRAL, "reconocedor": bool(_caras()), "seconds": round(time.time() - t0, 2)}


# ---------------------------------------------------------------- ID entrenado de un personaje (como el Soul ID de Higgsfield)
# (prompt para Qwen Edit, pie de foto para el entreno, usa el LoRA de ángulos, se le ve la cara)
_PJ_DATASET = [
    ("<sks> front view eye-level shot close-up", "close-up portrait, front view", True, True),
    ("<sks> front-left quarter view eye-level shot close-up", "close-up, three-quarter view from the left", True, True),
    ("<sks> front-right quarter view eye-level shot close-up", "close-up, three-quarter view from the right", True, True),
    ("<sks> left side view eye-level shot close-up", "close-up, side profile", True, None),
    ("<sks> front view low-angle shot medium shot", "medium shot from a low angle", True, True),
    ("<sks> front view high-angle shot medium shot", "medium shot from a high angle", True, True),
    ("<sks> back view eye-level shot medium shot", "medium shot from behind", True, False),
    ("<sks> front-right quarter view eye-level shot wide shot", "full body, three-quarter view", True, None),
    ("close-up portrait, smiling warmly, plain light grey studio background, soft even light", "close-up portrait, smiling, plain grey studio background, soft light", False, True),
    ("close-up, laughing, in a cozy kitchen, warm morning light from a window", "close-up, laughing, kitchen, warm window light", False, True),
    ("close-up, serious and focused expression, city street at night with neon lights, shallow depth of field", "close-up, serious, city street at night, neon lights", False, True),
    ("close-up, sad expression with teary eyes, rainy window behind, cold blue light", "close-up, sad, rainy window, cold blue light", False, True),
    ("close-up, angry expression, shouting, harsh side light, black background", "close-up, angry, shouting, black background", False, True),
    ("medium close-up, looking over the shoulder back at the camera, dark moody background, rim light", "medium close-up, looking over the shoulder, dark background, rim light", False, True),
    ("medium shot, arms crossed, confident, modern office, daylight", "medium shot, arms crossed, office, daylight", False, True),
    ("medium shot, sitting at a cafe table holding a cup, wearing a plain white t-shirt, relaxed smile", "medium shot, sitting at a cafe, wearing a plain white t-shirt", False, True),
    ("medium shot, walking on a beach at golden hour, wind in the hair", "medium shot, walking on a beach, golden hour", False, True),
    ("medium shot, wearing an elegant dark suit, on a rooftop at sunset with the city behind", "medium shot, wearing an elegant dark suit, rooftop at sunset", False, True),
    ("medium shot, surprised expression, in a forest with dappled light", "medium shot, surprised, forest, dappled light", False, True),
    ("full body standing, front view, plain white studio background, even light", "full body, standing, white studio background", False, None),
    ("full body sitting on stone steps, wearing jeans and a grey hoodie, overcast day", "full body, sitting on steps, wearing jeans and a grey hoodie", False, None),
    ("full body walking towards the camera on a desert road, hard light", "full body, walking on a desert road, hard light", False, None),
]


def _qwen_edit_wf(q, prompt, angulos, lado, semilla, img="pj-ref.jpg"):
    """Grafo de Qwen Image Edit 2511 (4 pasos) sobre una imagen: el mismo que usa la app para retocar un plano."""
    n = lambda c, i: {"class_type": c, "inputs": i}
    wf = {"e_in": n("LoadImage", {"image": img}),
          "e_un": n("UNETLoader", {"unet_name": q["unet"], "weight_dtype": "default"}),
          "e_lo": n("LoraLoaderModelOnly", {"model": ["e_un", 0], "lora_name": q["lora"], "strength_model": 1})}
    top = "e_lo"
    if angulos and q.get("angulos"):
        wf["e_la"] = n("LoraLoaderModelOnly", {"model": ["e_lo", 0], "lora_name": q["angulos"], "strength_model": 1})
        top = "e_la"
    wf.update({
        "e_ms": n("ModelSamplingAuraFlow", {"model": [top, 0], "shift": 3.1}),
        "e_cn": n("CFGNorm", {"model": ["e_ms", 0], "strength": 1}),
        "e_te": n("CLIPLoader", {"clip_name": q["te"], "type": "qwen_image"}),
        "e_vae": n("VAELoader", {"vae_name": q["vae"]}),
        "e_pos": n("TextEncodeQwenImageEditPlus", {"clip": ["e_te", 0], "vae": ["e_vae", 0], "image1": ["e_in", 0], "prompt": prompt}),
        "e_neg": n("TextEncodeQwenImageEditPlus", {"clip": ["e_te", 0], "vae": ["e_vae", 0], "image1": ["e_in", 0], "prompt": ""}),
        "e_pm": n("FluxKontextMultiReferenceLatentMethod", {"conditioning": ["e_pos", 0], "reference_latents_method": "index_timestep_zero"}),
        "e_nm": n("FluxKontextMultiReferenceLatentMethod", {"conditioning": ["e_neg", 0], "reference_latents_method": "index_timestep_zero"}),
        "e_lat": n("EmptySD3LatentImage", {"width": lado, "height": lado, "batch_size": 1}),
        "e_k": n("KSampler", {"model": ["e_cn", 0], "seed": semilla, "steps": 4, "cfg": 1, "sampler_name": "euler", "scheduler": "simple",
                              "positive": ["e_pm", 0], "negative": ["e_nm", 0], "latent_image": ["e_lat", 0], "denoise": 1}),
        "e_dec": n("VAEDecode", {"samples": ["e_k", 0], "vae": ["e_vae", 0]}),
        "e_sv": n("SaveImage", {"images": ["e_dec", 0], "filename_prefix": "calima/pjds"})})
    return wf


def _ruta_lora(nombre):
    return os.path.join(COMFY, "models", "loras", *str(nombre).split("/"))


def op_entrena(inp, avisa):
    """Entrena el ID de un personaje: a partir de su foto saca unas 20 imágenes suyas con Qwen Edit (ángulos, gestos, sitios y ropas),
    tira las que no se parecen (reconocedor facial), entrena un LoRA de Qwen-Image con su palabra clave y lo prueba.
    Entrada: {nombre, ref (base64), clase, dibujo, qwen: {unet, lora, te, vae, angulos}, imagen: {unet, te, vae, rayo}, pasos, rango, lr, lado}."""
    t0 = time.time()
    q, qi = inp.get("qwen") or {}, inp.get("imagen") or {}
    if not all(q.get(k) for k in ("unet", "lora", "te", "vae")) or not qi.get("unet"):
        return {"error": "invalid", "detail": {"message": "Faltan Qwen Image Edit o Qwen-Image en el volumen"}}
    import unicodedata
    nombre = str(inp.get("nombre") or "personaje").strip()[:40]
    base = re.sub(r"[^a-z0-9]", "", unicodedata.normalize("NFD", nombre.lower()).encode("ascii", "ignore").decode())[:12] or "pj"
    slug = inp.get("slug") or "%s%s" % (base, uuid.uuid4().hex[:4])
    slug = re.sub(r"[^a-z0-9]", "", slug)[:20]
    trig = "clm" + slug                                  # una palabra que el modelo no conoce: se llena con la cara del personaje
    clase = re.sub(r"[^a-z ]", "", str(inp.get("clase") or "person").lower()).strip()[:20] or "person"
    pid = "pj-" + slug
    dibujo = bool(inp.get("dibujo"))
    prueba = inp.get("prueba") or {}
    lado = int(inp.get("lado") or 1024)
    ligero = bool(inp.get("ligero"))
    pasos = int(prueba.get("pasos") or inp.get("pasos") or (450 if ligero else 900))
    total = 3 + len(_PJ_DATASET)

    def aviso(fase, msg, hechos=0):
        avisa({"fase": fase, "msg": msg, "hechos": hechos, "total": total, "gpu": _gpu_nombre(), "trig": trig})

    # 1. la foto de referencia
    from PIL import Image
    ref = _pfile(pid, "ref.jpg")
    try:
        Image.open(io.BytesIO(base64.b64decode(inp.get("ref") or ""))).convert("RGB").save(ref, "JPEG", quality=95)
    except Exception:
        return {"error": "invalid", "detail": {"message": "No llegó bien la foto del personaje"}}
    if not dibujo and _parecido(ref, ref) is None:
        return {"error": "invalid", "detail": {"message": "En la foto no se ve una cara clara y de buen tamaño: usa un retrato o un plano medio de frente."}}
    shutil.copyfile(ref, os.path.join(COMFY, "input", "pj-ref.jpg"))
    im = Image.open(ref).convert("RGB")                  # la foto también entra en el entreno: cuadrada, centrada en la cara y a 1024
    cx, cy = im.width / 2, im.height * 0.4
    try:
        cara = _caras()
        if cara and not dibujo:
            import numpy as np
            bgr = np.array(im)[:, :, ::-1].copy()
            cara[1].setInputSize((im.width, im.height))
            _, fs = cara[1].detect(bgr)
            if fs is not None and len(fs):
                f = max(fs, key=lambda f: f[2] * f[3])
                cx, cy = float(f[0] + f[2] / 2), float(f[1] + f[3] / 2)
    except Exception as exc:
        print("[calima] recorte de la referencia:", exc)
    lado_r = min(im.width, im.height)
    x0 = int(min(max(0, cx - lado_r / 2), im.width - lado_r))
    y0 = int(min(max(0, cy - lado_r / 2), im.height - lado_r))
    im = im.crop((x0, y0, x0 + lado_r, y0 + lado_r)).resize((1024, 1024), Image.LANCZOS)

    # 2. el dataset: el personaje en otros ángulos, gestos, sitios y ropas
    medio = "Keep the same art style as the image." if dibujo else "Realistic photo, natural skin texture, sharp focus on the face."
    lista = _PJ_DATASET[: int(prueba.get("n") or len(_PJ_DATASET))]
    hechas = []
    carpeta = "pjds-" + slug
    ds = os.path.join(COMFY, "input", carpeta)
    reusa = bool(inp.get("solo_entreno")) and os.path.isdir(ds) and len([f for f in os.listdir(ds) if f.endswith(".txt")]) >= 6
    previas = [] if reusa or not inp.get("reusar") else [k for k in range(len(lista)) if os.path.isfile(_pfile(pid, "d%03d.png" % (k + 1)))]
    if len(previas) >= 10:                                # se vuelve a entrenar: valen las imágenes que ya se sacaron
        hechas = [{"f": _pfile(pid, "d%03d.png" % (k + 1)), "pie": lista[k][1], "cara": lista[k][3]} for k in previas]
    for k, (orden, pie, ang, cara) in enumerate([] if (reusa or len(previas) >= 10) else lista):
        aviso("dataset", "Sacando a %s en otros ángulos y sitios: %d de %d" % (nombre, k + 1, len(lista)), k)
        if ang and q.get("angulos"):
            texto = orden
        else:
            if ang:                                     # sin el LoRA de ángulos: se pide con palabras
                orden = pie
            ropa = "" if "wearing" in orden else ", and the same clothes"
            texto = ("Create a new picture of the same person from the image: keep exactly the same face, facial features, skin tone, hairstyle and hair color%s. %s. %s"
                     % (ropa, orden[0].upper() + orden[1:], medio))
        r = run_prompt({"workflow": _qwen_edit_wf(q, texto, ang, lado, 1000 + k * 7919), "timeout": 600})
        img = next((x for x in r.get("images") or [] if str(x.get("mime", "")).startswith("image/")), None)
        if not img:
            continue
        dst = _pfile(pid, "d%03d.png" % (k + 1))
        with open(dst, "wb") as fh:
            fh.write(base64.b64decode(img["data"]))
        hechas.append({"f": dst, "pie": pie, "cara": cara})

    # 3. el control de calidad: fuera las que no se parecen
    aviso("dataset", "Comprobando que se parece en todas", len(lista))
    if reusa:
        hechas = [{"f": os.path.join(ds, f), "pie": "", "cara": None, "nota": None} for f in sorted(os.listdir(ds)) if f.endswith(".png") and f != "000.png"]
    umbral = float(inp.get("umbral") or 0.42)
    for x in hechas:
        x["nota"] = None if (dibujo or reusa) else _parecido(ref, x["f"])
    buenas = [x for x in hechas if dibujo or reusa or (x["nota"] is not None and x["nota"] >= umbral) or (x["nota"] is None and x["cara"] is not True)]
    if len(buenas) < min(10, len(hechas)) and not dibujo:          # pocas: se afloja un poco el listón
        buenas = [x for x in hechas if (x["nota"] is not None and x["nota"] >= 0.33) or (x["nota"] is None and x["cara"] is not True)]
    if len(buenas) < min(8, len(lista)):
        return {"error": "execution", "detail": {"message": "Solo salieron %d imágenes en las que se parece: prueba con una foto más nítida y de frente." % len(buenas)},
                "notas": [x["nota"] for x in hechas]}
    if not reusa:
        shutil.rmtree(ds, ignore_errors=True)
        os.makedirs(ds, exist_ok=True)
        im.save(os.path.join(ds, "000.png"))
        with open(os.path.join(ds, "000.txt"), "w") as fh:
            fh.write("%s, a %s" % (trig, clase))
        for k, x in enumerate(buenas):
            shutil.copyfile(x["f"], os.path.join(ds, "%03d.png" % (k + 1)))
            with open(os.path.join(ds, "%03d.txt" % (k + 1)), "w") as fh:
                fh.write("%s, a %s, %s" % (trig, clase, x["pie"]))
    try:                                                # la gráfica, vacía antes de entrenar: fuera Qwen Edit
        rq("/free", {"unload_models": True, "free_memory": True})
        time.sleep(3)
    except Exception:
        pass

    # 4. el entreno
    destino = "calima-pj/%s.safetensors" % slug
    n = lambda c, i: {"class_type": c, "inputs": i}
    tr = {"model": ["t_ms", 0], "latents": ["t_mk", 0], "positive": ["t_mk", 1], "batch_size": 1, "grad_accumulation_steps": 1, "steps": pasos,
          "learning_rate": float(inp.get("lr") or (3e-4 if ligero else 2.5e-4)), "rank": int(inp.get("rango") or 16), "optimizer": "AdamW", "loss_function": "MSE", "seed": 42,
          "training_dtype": "bf16", "lora_dtype": "bf16", "algorithm": "LoRA", "gradient_checkpointing": True, "checkpoint_depth": int(inp.get("profundidad") or 2),
          "existing_lora": "[None]", "bucket_mode": False, "bypass_mode": bool(inp.get("bypass")), "offloading": bool(inp.get("offloading", True)), "quantized_backward": bool(inp.get("q_bwd", True))}
    wf = {"t_un": n("UNETLoader", {"unet_name": qi["unet"], "weight_dtype": "default"}),
          "t_ms": n("ModelSamplingAuraFlow", {"model": ["t_un", 0], "shift": 3.1}),
          "t_te": n("CLIPLoader", {"clip_name": qi.get("te") or q["te"], "type": "qwen_image"}),
          "t_vae": n("VAELoader", {"vae_name": qi.get("vae") or q["vae"]}),
          "t_ds": n("LoadImageTextDataSetFromFolder", {"folder": carpeta}),
          "t_rs": n("ResizeImagesByLongerEdge", {"images": ["t_ds", 0], "longer_edge": int(inp.get("lado_entreno") or 768)}),
          "t_mk": n("MakeTrainingDataset", {"images": ["t_rs", 0], "texts": ["t_ds", 1], "clip": ["t_te", 0], "vae": ["t_vae", 0]}),
          "t_tr": n("TrainLoraNode", tr),
          "t_sv": n("SaveLoRA", {"lora": ["t_tr", 0], "prefix": "loras/calima-pj/" + slug, "steps": ["t_tr", 2]}),
          "t_loss": n("PreviewAny", {"source": ["t_tr", 1]})}
    import threading
    res, t1 = {}, time.time()
    hilo = threading.Thread(target=lambda: res.update(run_prompt({"workflow": wf, "timeout": int(inp.get("tope") or 6000), "con_nodo": True})), daemon=True)
    hilo.start()
    while hilo.is_alive():
        hilo.join(20)
        aviso("entreno", "Entrenando el ID de %s: %d min" % (nombre, int((time.time() - t1) // 60)), len(lista) + 1)
    t_entreno = round(time.time() - t1, 1)
    perdida = None
    try:                                                # la curva de error del entreno: si no baja, no ha aprendido
        vals = [float(v) for v in re.findall(r"[-+]?\d*\.\d+(?:[eE][-+]?\d+)?", " ".join(res.get("text") or []))]
        if len(vals) >= 4:
            k = max(1, len(vals) // 10)
            perdida = [round(sum(vals[:k]) / k, 4), round(sum(vals[-k:]) / k, 4), len(vals)]
    except Exception:
        pass
    if res.get("error"):
        try:
            stats = rq("/system_stats", timeout=10).get("devices", [{}])[0]
        except Exception:
            stats = {}
        return {"error": "execution", "detail": res.get("detail") or {"message": "El entreno falló"}, "seconds_entreno": t_entreno,
                "vram": {k: stats.get(k) for k in ("vram_total", "vram_free", "torch_vram_total", "torch_vram_free")}}
    hecho = None
    for raiz in (os.path.join(COMFY, "output", "loras", "calima-pj"), os.path.join(COMFY, "models", "loras", "calima-pj")):
        if os.path.isdir(raiz):
            for f in sorted(os.listdir(raiz), key=lambda f: os.path.getmtime(os.path.join(raiz, f)), reverse=True):
                if f.startswith(slug) and f.endswith(".safetensors") and os.path.getmtime(os.path.join(raiz, f)) >= t1:
                    hecho = os.path.join(raiz, f)
                    break
        if hecho:
            break
    if not hecho:
        return {"error": "execution", "detail": {"message": "El entreno acabó pero no encuentro el LoRA"}, "seconds_entreno": t_entreno}
    os.makedirs(os.path.dirname(_ruta_lora(destino)), exist_ok=True)
    shutil.move(hecho, _ruta_lora(destino))
    shutil.rmtree(ds, ignore_errors=True)

    # 5. la prueba: dos imágenes nuevas solo con su palabra clave
    aviso("prueba", "Probando el ID de %s" % nombre, total - 1)
    fotos, notas = [], []
    for k, escena in enumerate(("close-up portrait, looking at the camera, soft window light", "medium shot, walking down a city street at night, neon lights")):
        texto = "%s, a %s, %s.%s" % (trig, clase, escena, "" if dibujo else " Realistic cinematic photo.")
        g = {"p_un": n("UNETLoader", {"unet_name": qi["unet"], "weight_dtype": "default"}),
             "p_pj": n("LoraLoaderModelOnly", {"model": ["p_un", 0], "lora_name": destino, "strength_model": float(inp.get("fuerza_prueba") or 1)}),
             "p_te": n("CLIPLoader", {"clip_name": qi.get("te") or q["te"], "type": "qwen_image"}),
             "p_vae": n("VAELoader", {"vae_name": qi.get("vae") or q["vae"]}),
             "p_pos": n("CLIPTextEncode", {"clip": ["p_te", 0], "text": texto}),
             "p_neg": n("CLIPTextEncode", {"clip": ["p_te", 0], "text": ""}),
             "p_lat": n("EmptySD3LatentImage", {"width": 1024, "height": 1024, "batch_size": 1}),
             "p_dec": n("VAEDecode", {"samples": ["p_k", 0], "vae": ["p_vae", 0]}),
             "p_sv": n("SaveImage", {"images": ["p_dec", 0], "filename_prefix": "calima/pjprueba"})}
        top = "p_pj"
        if qi.get("rayo"):
            g["p_ry"] = n("LoraLoaderModelOnly", {"model": ["p_pj", 0], "lora_name": qi["rayo"], "strength_model": 1})
            top = "p_ry"
        g["p_ms"] = n("ModelSamplingAuraFlow", {"model": [top, 0], "shift": 3.1})
        g["p_k"] = n("KSampler", {"model": ["p_ms", 0], "seed": 77 + k, "steps": 4 if qi.get("rayo") else 30, "cfg": 1 if qi.get("rayo") else 4,
                                  "sampler_name": "euler", "scheduler": "simple", "positive": ["p_pos", 0], "negative": ["p_neg", 0], "latent_image": ["p_lat", 0], "denoise": 1})
        r = run_prompt({"workflow": g, "timeout": 600})
        img = next((x for x in r.get("images") or [] if str(x.get("mime", "")).startswith("image/")), None)
        if img:
            f = _pfile(pid, "prueba%d.png" % (k + 1))
            with open(f, "wb") as fh:
                fh.write(base64.b64decode(img["data"]))
            notas.append(None if dibujo else _parecido(ref, f))
            fotos.append({"name": "prueba%d.jpg" % (k + 1), "mime": "image/jpeg", "data": base64.b64encode(_to_jpeg(base64.b64decode(img["data"]), 88, 0.5)).decode()})
    validas = [x for x in notas if x is not None]
    return {"lora": destino, "trig": trig, "clase": clase, "slug": slug, "pid": pid, "dataset": len(buenas) + 1, "descartadas": len(hechas) - len(buenas),
            "notas_dataset": [x["nota"] for x in hechas], "parecido": round(sum(validas) / len(validas) * 100) if validas else None,
            "images": fotos, "seconds_entreno": t_entreno, "pasos": pasos, "perdida": perdida, "seconds": round(time.time() - t0, 1)}


def _con_id(base, chars, pjs):
    """Como _con_aspecto, pero los personajes con ID entrenado se nombran por su palabra clave: la cara la pone su LoRA."""
    pjs = pjs if isinstance(pjs, list) else [pjs]
    texto = base
    for pj in pjs:
        nombre = re.sub(r"^(?:the|el|la|los|las)\s+", "", (pj.get("name") or "").strip(), flags=re.I)
        hecho = [False]

        def cambia(m, pj=pj, hecho=hecho):
            pos = "'s" if m.group(0).endswith("'s") else ""
            if hecho[0]:
                return pj["trig"] + pos
            hecho[0] = True
            return "%s, a %s%s" % (pj["trig"], pj.get("clase") or "person", pos)
        if len(nombre) >= 2:
            texto = re.sub(r"(?:\b(?:the|el|la)\s+)?\b" + re.escape(nombre) + r"\b(?:'s)?", cambia, texto, flags=re.I)
        if not hecho[0]:                                 # el plano no lo nombra (sale por ser el protagonista): va delante
            texto = "%s, a %s. %s" % (pj["trig"], pj.get("clase") or "person", texto)
    return _con_aspecto(texto, [x for x in chars if not any(x is p for p in pjs)])


def _plano_pj(tpl, pjs, texto):
    """El plano con el ID entrenado de sus personajes: Qwen-Image con sus LoRA encima y sus palabras clave en la descripción de la imagen.
    Con dos, cada LoRA va algo más flojo para que no se mezclen las caras."""
    pjs = pjs if isinstance(pjs, list) else [pjs]
    wf = json.loads(json.dumps(tpl))
    un = next((k for k, v in wf.items() if v.get("class_type") == "UNETLoader" and re.search(r"qwen.?image", str(v.get("inputs", {}).get("unet_name")), re.I)
               and not re.search(r"edit", str(v.get("inputs", {}).get("unet_name")), re.I)), None)
    if not un:
        return None
    for v in wf.values():
        for k, x in list(v.get("inputs", {}).items()):
            if isinstance(x, list) and len(x) == 2 and x[0] == un and x[1] == 0:
                v["inputs"][k] = ["pj_lora%d" % (len(pjs) - 1), 0]
            elif isinstance(x, str) and "CALIMA_PJ" in x:
                v["inputs"][k] = x.replace("CALIMA_PJ", texto)
    previo = [un, 0]
    for i, pj in enumerate(pjs):
        wf["pj_lora%d" % i] = {"class_type": "LoraLoaderModelOnly", "inputs": {"model": previo, "lora_name": pj["lora"],
                                                                                "strength_model": float(pj.get("fuerza") or (1.0 if len(pjs) == 1 else 0.85))}}
        previo = ["pj_lora%d" % i, 0]
    return wf


def op_subtitula(inp):
    """Subtítulos de cualquier vídeo del proyecto (diálogos de una serie, un podcast, un anuncio…): Whisper saca lo que se dice
    con sus tiempos y se queman en una copia, frase a frase o palabra a palabra (estilo Reels). Deja también el .srt."""
    t0 = time.time()
    pid, name = inp["pid"], inp.get("file") or "final.mp4"
    src = _pfile(pid, name)
    if not os.path.isfile(src):
        return {"error": "missing", "detail": {"message": "No encuentro el vídeo"}}
    tr = op_letra({"pid": pid, "name": name, "lang": inp.get("lang"), "voces": bool(inp.get("musica"))})
    if tr.get("error"):
        return tr
    segs = [x for x in tr.get("segments") or [] if str(x.get("text") or "").strip()]
    if not segs:
        return {"error": "execution", "detail": {"message": "No se oye a nadie hablar en el vídeo"}}
    base = os.path.splitext(name)[0]

    def ts(t):
        t = max(0.0, float(t))
        return "%02d:%02d:%02d,%03d" % (int(t // 3600), int(t % 3600 // 60), int(t % 60), int(round((t - int(t)) * 1000)) % 1000)
    with open(_pfile(pid, base + ".srt"), "w", encoding="utf-8") as fh:
        for k, x in enumerate(segs, 1):
            fh.write("%d\n%s --> %s\n%s\n\n" % (k, ts(x["start"]), ts(x["end"]), str(x["text"]).strip()))
    fuente = _fuente()
    if not fuente:
        return {"error": "execution", "detail": {"message": "No hay tipografía para los subtítulos"}, "srt": base + ".srt"}
    folder = os.path.join(COMFY, "temp", "sub-%s" % uuid.uuid4().hex[:8])
    os.makedirs(folder, exist_ok=True)
    ypos = {"centro": "(h-text_h)/2", "arriba": "h*0.12"}.get(str(inp.get("pos")), "h*0.80-text_h/2")
    filtros, k = [], 0
    if str(inp.get("modo")) == "palabra":           # estilo Reels: cada palabra sola y grande justo cuando se dice
        sueltas = []
        for x in segs[:600]:
            trozos = str(x["text"]).split()
            w = x.get("words") if isinstance(x.get("words"), list) and len(x["words"]) == len(trozos) else None
            for j, pal in enumerate(trozos):
                if w:
                    a, b = float(w[j][1]), float(w[j][2])
                else:
                    paso_w = (float(x["end"]) - float(x["start"])) / max(1, len(trozos))
                    a, b = float(x["start"]) + j * paso_w, float(x["start"]) + (j + 1) * paso_w
                sueltas.append([re.sub(r"^[¿¡\"'(]+|[.,;:!?\"')]+$", "", pal).upper(), a, b])
        for j, (pal, a, b) in enumerate(sueltas[:1500]):
            fin = min(sueltas[j + 1][1], b + 0.6) if j + 1 < len(sueltas) else b + 0.4
            if not pal:
                continue
            tf = os.path.join(folder, "s%05d.txt" % j)
            with open(tf, "w", encoding="utf-8") as fh:
                fh.write(pal)
            filtros.append("drawtext=fontfile='%s':textfile='%s':fontsize='min(h/9\\,w/%.2f)':fontcolor=%s:borderw=5:bordercolor=black@0.9:shadowcolor=black@0.6:shadowx=3:shadowy=3:"
                           "x=(w-text_w)/2:y=%s:enable='between(t,%.2f,%.2f)'" % (fuente, tf, max(3, len(pal)) * 0.72, "yellow" if j % 2 else "white", ypos, max(0.0, a), max(fin, a + 0.12)))
    else:                                             # clásico: la frase entera en una o dos líneas
        for k, x in enumerate(segs[:600]):
            palabras, lineas, linea = str(x["text"]).strip().split(), [], ""
            for w in palabras:
                if len(linea) + len(w) + 1 > 38 and linea:
                    lineas.append(linea)
                    linea = w
                else:
                    linea = (linea + " " + w).strip()
            lineas.append(linea)
            tf = os.path.join(folder, "s%05d.txt" % k)
            with open(tf, "w", encoding="utf-8") as fh:
                fh.write("\n".join(lineas[:2]))
            filtros.append("drawtext=fontfile='%s':textfile='%s':fontsize=h/18:fontcolor=white:borderw=3:bordercolor=black@0.85:shadowcolor=black@0.6:shadowx=2:shadowy=2:"
                           "line_spacing=6:text_align=C:x=(w-text_w)/2:y=%s:enable='between(t,%.2f,%.2f)'" % (fuente, tf, ypos, max(0.0, float(x["start"])), float(x["end"]) + 0.15))
    dst = _pfile(pid, base + "-sub.mp4")
    guion = os.path.join(folder, "filtros.txt")
    with open(guion, "w", encoding="utf-8") as fh:
        fh.write(",\n".join(filtros))
    r = subprocess.run([_ffmpeg(), "-y", "-loglevel", "error", "-i", src, "-filter_script:v", guion, "-c:v", "libx264", "-preset", "veryfast", "-crf", "18",
                        "-pix_fmt", "yuv420p", "-c:a", "copy", "-movflags", "+faststart", dst], capture_output=True, text=True, timeout=3600)
    if r.returncode != 0:          # ffmpeg nuevo: el guion de filtros va con -/vf
        r = subprocess.run([_ffmpeg(), "-y", "-loglevel", "error", "-i", src, "-/vf", guion, "-c:v", "libx264", "-preset", "veryfast", "-crf", "18",
                            "-pix_fmt", "yuv420p", "-c:a", "copy", "-movflags", "+faststart", dst], capture_output=True, text=True, timeout=3600)
    shutil.rmtree(folder, ignore_errors=True)
    if r.returncode != 0 or not os.path.isfile(dst):
        return {"error": "execution", "detail": {"message": "No pude quemar los subtítulos: " + (r.stderr or "")[-300:]}, "srt": base + ".srt"}
    return {"file": base + "-sub.mp4", "size": os.path.getsize(dst), "srt": base + ".srt", "frases": len(segs), "texto": str(tr.get("text") or "")[:4000],
            "seconds": round(time.time() - t0, 1)}


def op_vertical(inp):
    """Versión 9:16 de un vídeo para Reels, TikTok y Shorts. «cara»: el encuadre sigue a la gente (detector de caras), suave dentro
    de cada plano y con salto limpio en los cortes. «fondo»: el plano entero en medio con el mismo plano desenfocado detrás."""
    t0 = time.time()
    pid, name = inp["pid"], inp.get("file") or "final.mp4"
    src = _pfile(pid, name)
    if not os.path.isfile(src):
        return {"error": "missing", "detail": {"message": "No encuentro el vídeo"}}
    dst = _pfile(pid, os.path.splitext(name)[0] + "-vertical.mp4")
    cara = _caras()
    if not cara:
        return {"error": "execution", "detail": {"message": "Falta OpenCV en la gráfica"}}
    cv2 = cara[0]
    cap = cv2.VideoCapture(src)
    W, H = int(cap.get(cv2.CAP_PROP_FRAME_WIDTH) or 0), int(cap.get(cv2.CAP_PROP_FRAME_HEIGHT) or 0)
    fps = float(cap.get(cv2.CAP_PROP_FPS) or 24) or 24
    if not W or not H:
        cap.release()
        return {"error": "execution", "detail": {"message": "No pude leer el vídeo"}}
    oh = 1920 if H >= 1000 else 1280
    ow = oh * 9 // 16
    modo = "fondo" if str(inp.get("modo")) == "fondo" else "cara"
    if W / H <= 9 / 16 + 0.01:                          # ya es vertical
        cap.release()
        shutil.copyfile(src, dst)
        return {"file": os.path.basename(dst), "size": os.path.getsize(dst), "seconds": round(time.time() - t0, 1)}
    if modo == "fondo":
        cap.release()
        vf = ("[0:v]split[a][b];[a]scale=%d:%d:force_original_aspect_ratio=increase,crop=%d:%d,boxblur=28:2,eq=brightness=-0.06[bg];"
              "[b]scale=%d:-2:flags=lanczos[fg];[bg][fg]overlay=(W-w)/2:(H-h)/2,format=yuv420p" % (ow, oh, ow, oh, ow))
        r = subprocess.run([_ffmpeg(), "-y", "-loglevel", "error", "-i", src, "-filter_complex", vf, "-map", "0:a?", "-c:v", "libx264", "-preset", "veryfast",
                            "-crf", "18", "-c:a", "copy", "-movflags", "+faststart", dst], capture_output=True, text=True, timeout=3600)
        if r.returncode != 0:
            return {"error": "execution", "detail": {"message": (r.stderr or "")[-300:]}}
        return {"file": os.path.basename(dst), "size": os.path.getsize(dst), "modo": modo, "seconds": round(time.time() - t0, 1)}
    # 1) dónde está la gente en cada fotograma (y dónde hay un corte)
    cw = int(round(H * 9 / 16)) // 2 * 2
    det = cara[1]
    k = 480.0 / W
    sw, sh = int(W * k), int(H * k)
    det.setInputSize((sw, sh))
    centros, cortes, prev, n = [], [], None, 0
    while True:
        ok, fr = cap.read()
        if not ok:
            break
        pq = cv2.resize(fr, (sw, sh), interpolation=cv2.INTER_AREA)
        gris = cv2.cvtColor(pq, cv2.COLOR_BGR2GRAY)
        if prev is not None and float(cv2.absdiff(gris, prev).mean()) > 28:
            cortes.append(n)
        prev = gris
        cx = None
        if n % 2 == 0:
            _, fs = det.detect(pq)
            if fs is not None and len(fs):
                peso = sum(float(f[2] * f[3]) for f in fs[:4])
                cx = sum(float(f[0] + f[2] / 2) * float(f[2] * f[3]) for f in fs[:4]) / max(1.0, peso) / k
        centros.append(cx)
        n += 1
    cap.release()
    if not n:
        return {"error": "execution", "detail": {"message": "El vídeo no tiene fotogramas"}}
    # 2) por plano: se rellenan los huecos y se suaviza hacia delante y hacia atrás (sin arrastrar el encuadre de un plano al siguiente)
    xs = [W / 2.0] * n
    limites = [0] + cortes + [n]
    for i in range(len(limites) - 1):
        a, b = limites[i], limites[i + 1]
        vals = [c for c in centros[a:b] if c is not None]
        ultimo = vals[0] if vals else W / 2.0
        tramo = []
        for c in centros[a:b]:
            ultimo = c if c is not None else ultimo
            tramo.append(ultimo)
        for _ in range(2):
            for j in range(1, len(tramo)):
                tramo[j] = tramo[j - 1] + (tramo[j] - tramo[j - 1]) * 0.12
            for j in range(len(tramo) - 2, -1, -1):
                tramo[j] = tramo[j + 1] + (tramo[j] - tramo[j + 1]) * 0.12
        xs[a:b] = tramo
    # 3) recorte y codificado (el audio se copia del original)
    enc = subprocess.Popen([_ffmpeg(), "-y", "-loglevel", "error", "-f", "rawvideo", "-pix_fmt", "bgr24", "-s", "%dx%d" % (cw, H), "-r", "%.3f" % fps, "-i", "-",
                            "-i", src, "-map", "0:v", "-map", "1:a?", "-vf", "scale=%d:%d:flags=lanczos,format=yuv420p" % (ow, oh), "-c:v", "libx264",
                            "-preset", "veryfast", "-crf", "18", "-c:a", "copy", "-shortest", "-movflags", "+faststart", dst], stdin=subprocess.PIPE, stderr=subprocess.PIPE)
    cap = cv2.VideoCapture(src)
    j = 0
    try:
        while True:
            ok, fr = cap.read()
            if not ok:
                break
            x0 = int(min(max(0, xs[min(j, n - 1)] - cw / 2), W - cw))
            enc.stdin.write(fr[:, x0:x0 + cw].tobytes())
            j += 1
    finally:
        cap.release()
        try:
            enc.stdin.close()
        except Exception:
            pass
        enc.wait(timeout=1800)
    if enc.returncode != 0 or not os.path.isfile(dst):
        return {"error": "execution", "detail": {"message": "No pude codificar la versión vertical: " + (enc.stderr.read().decode("utf-8", "ignore") if enc.stderr else "")[-300:]}}
    return {"file": os.path.basename(dst), "size": os.path.getsize(dst), "modo": modo, "fotogramas": j, "cortes": len(cortes), "seconds": round(time.time() - t0, 1)}


def _mete_voz(clip, voz):
    """Pone la voz grabada (ElevenLabs) en el clip: encima del sonido del plano, que queda bajito. Si el clip no trae sonido, va sola."""
    tmp = clip + ".voz.mp4"
    base = [_ffmpeg(), "-y", "-loglevel", "error", "-i", clip, "-i", voz]
    for cmd in (base + ["-filter_complex", "[0:a]volume=0.3[a0];[1:a]apad[a1];[a0][a1]amix=inputs=2:duration=first:normalize=0[a]", "-map", "0:v", "-map", "[a]"],
                base + ["-filter_complex", "[1:a]apad[a]", "-map", "0:v", "-map", "[a]", "-shortest"]):
        r = subprocess.run(cmd + ["-c:v", "copy", "-c:a", "aac", "-b:a", "192k", tmp], capture_output=True, text=True, timeout=120)
        if r.returncode == 0 and os.path.isfile(tmp) and os.path.getsize(tmp) > 1000:
            os.replace(tmp, clip)
            return True
    return False


def _mejor_toma(pid, est, name, c):
    """Después de repetir los planos en los que la cara no se parecía: de las dos tomas se queda la que más se parece a la referencia."""
    for i, s in enumerate(est["shots"]):
        clip = _pfile(pid, name(i))
        viejo = clip + ".antes"
        if not os.path.isfile(viejo):
            continue
        try:
            antes = (s.get("antes") or {}).get("cara")
            if s.get("state") != "done" or not os.path.isfile(clip):
                os.replace(viejo, clip)                  # la toma nueva no salió: vuelve la primera
                s.update(state="done", cara=antes, toma=1, rev=s.get("antes"))
                continue
            ahora = _cara_plano(pid, c, s, clip)
            ahora = None if ahora is None else round(ahora * 100)
            if antes is not None and ahora is not None and ahora < antes:
                os.replace(viejo, clip)
                s.update(cara=antes, toma=1, rev=s.get("antes"))
            else:
                os.remove(viejo)
                s.update(cara=ahora, toma=2)
        except Exception as exc:
            print("[calima] mejor toma:", exc)


def _supervisa(pid, est, inp, name, c):
    """Revisa cada plano hecho: ¿es la misma persona que la referencia?, ¿se parece a lo pedido?, ¿tiene defectos? Devuelve los que hay que repetir."""
    prota = c["chars"][0] if c.get("chars") else None
    ref = _pfile(pid, prota["ref"]) if prota and prota.get("ref") and os.path.isfile(_pfile(pid, prota["ref"])) else None
    nom = re.sub(r"^(?:the|el|la)\s+", "", ((prota or {}).get("name") or "").strip(), flags=re.I)
    malos, tope = [], max(1, len(est["shots"]) // 4)
    look_en = (inp.get("looks") or {}).get(c.get("look") or "", "")
    foto = _clase_estilo(c.get("look"), look_en) == "foto"
    estilo_q = ("\nWanted visual style: %s. style_ok is false if the frame is clearly not in that style (a photo when a drawing or animation was wanted, a drawing when a photo was wanted, or a different art style) "
               "or if it MIXES styles (for example a real-looking person over a cartoon or painted background, or drawn characters over a photographic background)." % look_en[:300]) if look_en else ""
    for i, s in enumerate(est["shots"]):
        clip = _pfile(pid, name(i))
        if s.get("state") != "done" or s.get("rev") or s.get("own") or not os.path.isfile(clip):
            continue
        sale = bool(ref) and ((s.get("act") or "none") != "none" or (bool(nom) and re.search(r"\b" + re.escape(nom) + r"\b", s["image"], re.I)))
        tag = "sup-%s-%03d-%d.jpg" % (pid, i + 1, int(time.time()))
        dst = os.path.join(COMFY, "input", tag)
        if sale:
            cmd = [_ffmpeg(), "-y", "-loglevel", "error", "-i", ref, "-sseof", "-1", "-i", clip, "-filter_complex",
                   "[0:v]scale=-2:512[a];[1:v]scale=-2:512[b];[a][b]hstack=inputs=2", "-frames:v", "1", "-q:v", "3", dst]
            pregunta = ("This picture has two halves. LEFT: the reference photo of a person. RIGHT: one frame of a video shot that should show that same person. "
                        "Shot description: %s\nJudge the RIGHT half strictly. Answer with JSON only: "
                        '{"same_person":true or false,"matches":0-10,"defects":"none, or a short list: extra limbs, melted face, wrong hands, garbled text, two heads...","score":0-10}\n'
                        "score is the overall quality for a professional music video; below 5 means the shot must be redone." % s["image"][:400])
            pregunta = pregunta.replace('"score":0-10}', '"style_ok":true or false,"score":0-10}') + estilo_q
        else:
            cmd = [_ffmpeg(), "-y", "-loglevel", "error", "-sseof", "-1", "-i", clip, "-frames:v", "1", "-vf", "scale=-2:512", "-q:v", "3", dst]
            pregunta = ("This is one frame of a video shot. Shot description: %s\nJudge it strictly. Answer with JSON only: "
                        '{"matches":0-10,"defects":"none, or a short list: extra limbs, melted face, wrong hands, garbled text, two heads...","score":0-10}\n'
                        "score is the overall quality for a professional music video; below 5 means the shot must be redone." % s["image"][:400])
            pregunta = pregunta.replace('"score":0-10}', '"style_ok":true or false,"score":0-10}') + estilo_q
        try:
            if subprocess.run(cmd, capture_output=True, timeout=60).returncode != 0:
                continue
            r = _llm_json(inp["llm"], pregunta, 200, tag)
            nota = float(r.get("score", 10))
            fuera = r.get("style_ok") is False
            try:      # la cara la juzga un reconocedor facial de verdad (en los estilos de foto); el modelo de texto solo si no se puede
                cara = _cara_plano(pid, c, s, clip) if foto else None
            except Exception as exc:
                print("[calima] reconocedor de caras:", exc)
                cara = None
            igual = (cara >= CARA_UMBRAL) if cara is not None else (r.get("same_person") if sale else None)
            s["rev"] = {"nota": round(nota, 1), "igual": igual, "cara": None if cara is None else round(cara * 100), "estilo": None if r.get("style_ok") is None else bool(r.get("style_ok")), "defectos": (", ".join(map(str, r["defects"])) if isinstance(r.get("defects"), list) else str(r.get("defects") or ""))[:120]}
            try:      # el veredicto, con su fotograma, al archivo de opiniones: material para entrenar
                _archiva([{"id": "sup-%s-%d-%d" % (pid, i + 1, int(time.time())), "fuente": "supervisor", "tipo": "plano", "pid": pid, "plano": i + 1,
                           "v": -1 if (nota < 5 or fuera) else (1 if nota >= 7.5 else 0), "nota": round(nota, 1), "estilo_ok": s["rev"]["estilo"],
                           "defectos": s["rev"]["defectos"], "prompt": s["image"][:400], "look": c.get("look") or ""}], foto=dst)
            except Exception:
                pass
            if fuera:
                s["estilo_fuerte"] = True       # al repetirlo, el estilo va delante de todo en la descripción
                if _clase_estilo(c.get("look"), look_en) != "foto":
                    s["ancla"] = True           # y el final del clip se guía con su primera imagen: el dibujo no se escapa a foto
            if (nota < 5 or igual is False or fuera) and not s.get("retoma") and len(malos) < (len(est["shots"]) if fuera else tope):
                malos.append(i)
        except Exception:
            pass
        finally:
            try:
                os.remove(dst)
            except OSError:
                pass
    for i in malos:                              # una sola retoma por plano, con otra semilla
        s = est["shots"][i]
        try:
            if (s.get("rev") or {}).get("cara") is not None:      # la primera toma se guarda: si la nueva se parece menos, vuelve esta
                os.replace(_pfile(pid, name(i)), _pfile(pid, name(i)) + ".antes")
            else:
                os.remove(_pfile(pid, name(i)))
        except OSError:
            pass
        if str(s.get("motor") or "").startswith("ID entrenado"):
            s["sin_pj"] = "retoma"                       # la segunda toma sale por el camino de la foto: se queda la que más se parezca
        s.update(state="new", retoma=1, seed=int.from_bytes(os.urandom(5), "little"), antes=s.pop("rev", None))
    return malos


def _autoref(pid, clip, personaje):
    """El primer fotograma de un plano pasa a ser la imagen de referencia del personaje."""
    out = _pfile(pid, "autoref.jpg")
    res = subprocess.run([_ffmpeg(), "-y", "-loglevel", "error", "-i", clip, "-frames:v", "1", "-q:v", "2", out], capture_output=True, timeout=60)
    if res.returncode == 0 and os.path.isfile(out) and os.path.getsize(out) > 2000:
        personaje["ref"], personaje["auto"] = "autoref.jpg", True


def op_portada(inp):
    """Portada cuadrada de 3000 px sacada de un plano del videoclip (para las tiendas de música)."""
    pid = inp["pid"]
    est = _estado_read(pid)
    ver = int(est.get("ver") or 1)
    hechos = [i for i, x in enumerate(est.get("shots") or []) if x.get("state") == "done"]
    if not hechos:
        return {"error": "missing", "detail": {"message": "No hay planos hechos de los que sacar la portada"}}
    i = int(inp["plano"]) - 1 if inp.get("plano") else next((k for k in hechos if (est["shots"][k].get("act") or "none") == "none"), hechos[0])
    src = _pfile(pid, "p%03d-%d.mp4" % (i + 1, ver))
    out = _pfile(pid, "portada.jpg")
    res = subprocess.run([_ffmpeg(), "-y", "-loglevel", "error", "-ss", "2.5", "-i", src, "-frames:v", "1",
                          "-vf", "crop='min(iw,ih)':'min(iw,ih)',scale=3000:3000:flags=lanczos,unsharp=7:7:0.8:7:7:0.0", "-q:v", "2", out], capture_output=True, text=True, timeout=120)
    if res.returncode != 0 or not os.path.isfile(out):
        return {"error": "execution", "detail": {"message": ("ffmpeg: " + (res.stderr or "falló"))[-300:]}}
    return {"name": "portada.jpg", "size": os.path.getsize(out), "plano": i + 1}


def op_director(inp, avisa=lambda d: None):
    _HABLA[0] = bool(inp.get("habla"))
    _TAGS_VOZ[0] = bool(inp.get("voces_pj") or inp.get("voces_todos"))
    pt = inp.get("parte")
    _PARTE[0] = None
    if isinstance(pt, list) and len(pt) == 2 and int(pt[1]) > 1:      # ×2 o ×3: esta gráfica es una de varias rodando el mismo proyecto
        _PARTE[0] = {"k": int(pt[0]), "n": int(pt[1]), "id": "parte-%d" % int(pt[0]), "pid": inp["pid"], "mios": set()}
    """Hace un videoclip entero en la gráfica: letra, concepto, guion, planos y montaje.

    Guarda el avance en estado.json del proyecto: si se relanza, sigue por donde iba.
    """
    t0 = time.time()
    pid = inp["pid"]
    budget = float(inp.get("budget", 6600))
    shot_len = float(inp.get("shot", 5.0625))
    start = max(0.0, float(inp.get("start", 0)))
    dur = float(inp["duration"])
    ver = int(inp.get("ver", 1))

    def name(i):
        return "p%03d-%d.mp4" % (i + 1, ver)

    est = _estado_read(pid)
    if _PARTE[0] and _PARTE[0]["k"] and (est.get("ver") != ver or not est.get("shots")):
        return {"parte_hecha": True, "nota": "sin guion todavía"}      # las de apoyo solo ruedan: el guion lo hace la principal
    if est.get("ver") != ver:
        est = {"ver": ver, "shots": []}
    if inp.get("compas") and inp.get("audio"):       # cortes al compás: cada plano dura un número par de golpes y empieza en uno
        if "compas" not in est:
            est["compas"] = _compas(_pfile(pid, inp["audio"]), start, shot_len, dur) or {}
            _estado_write(pid, est)
        if est["compas"].get("shot"):
            shot_len, start = float(est["compas"]["shot"]), float(est["compas"]["start"])
    else:
        est.pop("compas", None)
    est["inicio"] = start
    total = max(1, min(160, int(-(-dur // shot_len))))

    def paso(fase, msg):
        est["fase"], est["msg"] = fase, msg
        _estado_write(pid, est)
        avisa({"fase": fase, "msg": msg, "hechos": sum(1 for s in est.get("shots", []) if s.get("state") == "done"), "total": total, "gpu": _gpu_nombre()})

    audio = inp.get("audio") or None
    # 1. letra
    lyrics = inp.get("lyrics") or est.get("lyrics") or ""
    segs = inp.get("segs") or est.get("segs") or []
    if audio and not lyrics.strip():
        paso("letra", "Sacando la letra de la canción")
        res = op_letra({"pid": pid, "name": audio, "voces": inp.get("voces", True)})
        if not res.get("error"):
            segs = [dict({"a": s["start"], "b": s["end"], "t": s["text"]}, **({"w": s["words"]} if s.get("words") else {})) for s in res.get("segments") or []]
            lyrics = "\n".join(s["t"] for s in segs) or res.get("text") or ""
    est["lyrics"], est["segs"] = lyrics, segs
    # 2. concepto
    kinds = {k["id"]: k for k in inp["kinds"]}
    c = est.get("concept")
    if not c:
        c = {"idea": inp.get("idea") or "", "kind": inp.get("kind") or "", "look": inp.get("look") or "", "palette": str(inp.get("palette") or ""),
             "places": [x for x in inp.get("places") or [] if (x.get("look") or "").strip()], "props": [x for x in inp.get("props") or [] if (x.get("look") or "").strip()],
             "chars": [x for x in inp.get("chars") or [] if (x.get("look") or "").strip() or x.get("ref")]}
        if not c["idea"].strip() or c["kind"] not in kinds or c["look"] not in inp["looks"] or not c["chars"] or not c["places"]:
            paso("concepto", "Pensando de qué va el videoclip")
            r = _llm_json(inp["llm"], _p_concepto(inp, lyrics, total), 900)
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
            for clave, tope in (("places", 4), ("props", 3)):
                if not c.get(clave) and isinstance(r.get(clave), list):
                    c[clave] = [{"id": re.sub(r"[^A-Za-z0-9]+", "", str(x.get("id") or ""))[:20] or "%s%d" % (clave[:-1], k + 1), "look": str(x["look"])[:300]}
                                for k, x in enumerate(r[clave][:tope]) if isinstance(x, dict) and x.get("look")]
            if not c.get("palette") and isinstance(r.get("palette"), str):
                c["palette"] = r["palette"][:200]
        c["chars"] = _personajes_en_ingles(inp["llm"], c["chars"])      # si alguno está en español, pasa a inglés (lo ya inglés no se toca)
        c["kind_name"], c["kind_hint"] = kinds[c["kind"]]["name"], kinds[c["kind"]].get("en") or kinds[c["kind"]]["hint"]
        est["concept"] = c
        _estado_write(pid, est)
    # 3. guion
    labios = inp.get("labios") if inp.get("labios") in ("si", "no", "auto") else "auto"
    baile = inp.get("baile") if inp.get("baile") in ("si", "no", "auto") else "auto"
    puede_voz = isinstance(inp.get("plano_voz"), dict)
    voc = {"planos": inp.get("planos") or {}, "camaras": inp.get("camaras") or {}}
    cantante = str(inp.get("cantante") or (c["chars"][0].get("name") if c.get("chars") else "") or "").strip()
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
            cov = [(_cantado(segs, start + (frm + k) * shot_len, start + (frm + k + 1) * shot_len) if segs else (1.0 if sung.strip() else 0.0)) for k in range(count)]
            coros = _estribillo(segs)
            sec = [any(b > start + (frm + k) * shot_len and a < start + (frm + k + 1) * shot_len for a, b in coros) for k in range(count)]
            tope = max(1, int(round(count * (0.5 if labios == "si" else 0.34))))
            usados = ", ".join("%s x%d" % (x["id"], sum(1 for y in shots if y.get("place") == x["id"])) for x in c.get("places") or [])
            act = {"on": bool(audio) and (puede_voz or baile != "no"), "labios": labios if puede_voz else "no", "baile": baile, "cov": cov, "singer": cantante,
                   "sec": sec, "tope": tope, "usados": usados}
            try:
                got = _llm_json(inp["llm"], _p_planos(c, frm, count, total, sung, inp.get("notes") or "", antes, act, "\n".join(x for x in (_memoria(inp), _lecciones(c.get("look"))) if x), voc), 1900,
                                valida=lambda r, n=count: None if isinstance(r.get("shots"), list) and len([x for x in r["shots"] if isinstance(x, dict) and str(x.get("image") or "").strip()]) >= n
                                else "it must have exactly %d shots, each one with its own \"image\" and \"motion\"" % n).get("shots") or []
            except Exception:
                got = []
            for k in range(count):
                s = got[k] if k < len(got) and isinstance(got[k], dict) else (shots[-1] if shots else {"image": c["idea"], "motion": "slow push in"})
                a = str(s.get("act") or "none").lower().strip()
                a = a if a in ("sing", "dance") and act["on"] else "none"
                if a == "sing" and (act["labios"] == "no" or cov[k] < 0.4):
                    a = "none"                      # sin voz en ese tramo no hay labios que mover
                if a == "dance" and baile == "no":
                    a = "none"
                pl = str(s.get("shot") or "").strip().lower()
                cm = str(s.get("cam") or "").strip().lower()
                shots.append({"image": str(s.get("image") or c["idea"]), "motion": str(s.get("motion") or "slow push in"), "act": a, "cov": round(cov[k], 2), "coro": bool(sec[k]),
                              "plano": pl if pl in voc["planos"] else "", "cam": cm if cm in voc["camaras"] else "",
                              "place": next((x["id"] for x in c.get("places") or [] if x["id"].lower() == str(s.get("place") or "").strip().lower()), ""),
                              "seed": int.from_bytes(os.urandom(5), "little"), "state": "new",
                              **({"say": re.sub(r"\s+", " ", str(s.get("say") or "")).strip()[:160]} if _HABLA[0] and str(s.get("say") or "").strip() else {})})
        tope_fin = {}
        pedidos = _pedidos_camara(inp.get("notes") or "", voc)
        libres = [x for x in shots if x["act"] != "sing"] or shots
        for k, (clave, valor) in enumerate(pedidos):     # lo que el artista pidió con nombre propio se cumple sí o sí
            if not any(x.get(clave) == valor for x in shots):
                libres[(k * 2 + 1) % len(libres)][clave] = valor
        if audio and puede_voz and labios == "si":      # pedido expresamente: que al menos uno de cada tres planos con voz cante
            con_voz = [s for s in shots if s["cov"] >= 0.4]
            if con_voz and sum(1 for s in con_voz if s["act"] == "sing") * 3 < len(con_voz):
                for s in con_voz[::3]:
                    if s["act"] != "sing":
                        s["act"] = "sing"
                        s["image"] = "Medium close-up of %s singing to the camera, mouth clearly visible. %s" % (cantante or "the main character", s["image"])
        for frm in range(0, total, 6):                   # contraste entre actuación e historia: no se canta en todos los planos
            lote = shots[frm:frm + 6]
            tope = max(1, int(round(len(lote) * (0.5 if labios == "si" else 0.34))))
            cantan = sorted((x for x in lote if x["act"] == "sing"), key=lambda x: (not x.get("coro"), -x["cov"]))
            for x in cantan[tope:]:
                x["act"] = "none"
                x["image"] = re.sub(r"^Medium close-up of .*? singing to the camera, mouth clearly visible\. ", "", x["image"])
        est["shots"] = shots
        _estado_write(pid, est)
    # 4. planos
    look_en = inp["looks"].get(c["look"], "")
    c["motor_ltx"] = "LTX" in str(inp.get("motor") or "")
    has_ref = bool(inp.get("has_ref"))
    # Mismo protagonista sin que el artista dé imagen: el primer plano bueno del personaje se rueda antes y su primer fotograma
    # pasa a ser la referencia de la que los demás planos copian cara y ropa.
    orden = list(range(len(est["shots"])))
    prota = c["chars"][0] if c.get("chars") else None
    auto_ref = bool(inp.get("auto_ref")) and isinstance(inp.get("plano_ref"), dict) and prota is not None and not has_ref and not any(x.get("ref") for x in c["chars"])
    semilla_ref = -1
    if auto_ref:
        nom = re.sub(r"^(?:the|el|la)\s+", "", (prota.get("name") or "").strip(), flags=re.I)

        def vale(x):
            sale = bool(nom) and re.search(r"\b" + re.escape(nom) + r"\b", x["image"], re.I)
            if (x.get("act") or "") == "sing" or (x.get("plano") == "primer" and (sale or len(c["chars"]) == 1)):
                return 3
            if x.get("plano") == "medio" and sale:
                return 2
            return 1 if sale and not x.get("plano") and (x.get("act") or "none") == "none" else 0
        mejor = max(orden, key=lambda k: (vale(est["shots"][k]), -k))
        if vale(est["shots"][mejor]) > 0:
            semilla_ref = mejor
            orden.remove(mejor)
            orden.insert(0, mejor)
    if _PARTE[0] and _PARTE[0]["k"] and semilla_ref >= 0:      # la referencia automática la saca la principal con su primer plano: se espera a que exista
        t_w = time.time()
        objetivo = _pfile(pid, "b%03d.jpg" % (semilla_ref + 1)) if inp.get("storyboard") else _pfile(pid, name(semilla_ref))
        while not os.path.isfile(objetivo) and time.time() - t_w < 420:
            time.sleep(6)
        est = _estado_read(pid)
        c = est.get("concept") or c
        prota = c["chars"][0] if c.get("chars") else None
        orden = [k for k in orden if k != semilla_ref]
    for rt in inp.get("retoques") or []:          # lo que el artista retocó a mano en la app manda sobre el guion
        try:
            k_ = int(rt.get("n")) - 1
        except (TypeError, ValueError, AttributeError):
            continue
        if not 0 <= k_ < len(est["shots"]):
            continue
        sh_ = est["shots"][k_]
        if str(rt.get("image") or "").strip():
            sh_["image"] = str(rt["image"]).strip()[:1500]
        if str(rt.get("motion") or "").strip():
            sh_["motion"] = str(rt["motion"]).strip()[:800]
        if "plano" in rt and (rt["plano"] in voc["planos"] or rt["plano"] == ""):
            sh_["plano"] = rt["plano"]
        if "cam" in rt and (rt["cam"] in voc["camaras"] or rt["cam"] == ""):
            sh_["cam"] = rt["cam"]
        sh_["cam2"] = rt.get("cam2") if rt.get("cam2") in voc["camaras"] else ""
        sh_["luz"] = str(rt.get("luz") or "")[:200]
    if inp.get("storyboard"):
        for n_ in inp.get("rebocetar") or []:      # los bocetos que el artista quiere de nuevo
            try:
                k_ = int(n_) - 1
            except (TypeError, ValueError):
                continue
            if 0 <= k_ < len(est["shots"]) and est["shots"][k_].get("boceto"):
                try:
                    os.remove(_pfile(pid, est["shots"][k_]["boceto"]))
                except OSError:
                    pass
                est["shots"][k_].pop("boceto", None)
                est["shots"][k_]["seed"] = int(est["shots"][k_].get("seed") or 0) + 7919      # otra semilla: otra imagen
    # voces propias (ElevenLabs): las frases las graba la app con la voz de cada personaje antes de animar los planos
    voces_pj = {str(k).strip().lower() for k, v in (inp.get("voces_pj") or {}).items() if v}
    voces_todos = bool(inp.get("voces_todos"))           # los que no tienen voz elegida también hablan con ElevenLabs (una voz fija para cada uno)
    if (voces_pj or voces_todos) and not inp.get("voces_listas"):
        faltan = []
        for i_, s_ in enumerate(est["shots"]):
            m_ = re.match(r"^\s*([^:]{1,30}):\s*(.+)$", str(s_.get("say") or ""))
            if not m_ or s_.get("state") == "done":
                continue
            quien = re.sub(r"^(?:the|el|la)\s+", "", m_.group(1).strip(), flags=re.I)
            if (voces_todos or quien.lower() in voces_pj) and not os.path.isfile(_pfile(pid, "voz-%03d.mp3" % (i_ + 1))):
                ch_ = next((x for x in c.get("chars") or [] if _norm(str(x.get("name") or "")) == _norm(quien)), None)
                faltan.append({"n": i_ + 1, "quien": quien, "frase": m_.group(2).strip().strip('"«»'), "look": str((ch_ or {}).get("look") or "")[:160]})
        if faltan:
            _estado_write(pid, est)
            paso("voces", "Las frases van con la voz de cada personaje")
            return {"voces_pj": faltan, "estado": est, "seconds": round(time.time() - t0, 1)}
    try:
        _refs_al_estilo(pid, c, inp, look_en, paso)
    except Exception as exc:
        est["sin_estilo_ref"] = str(exc)[:200]
    for pasada in range(3):
        for i in orden:
            s = est["shots"][i]
            dst = _pfile(pid, name(i))
            if os.path.isfile(dst) and os.path.getsize(dst) > 0:
                s["state"] = "done"
                if i == semilla_ref and not prota.get("ref"):
                    _autoref(pid, dst, prota)
                    _estado_write(pid, est)
                continue
            if s.get("state") == "blocked":
                continue
            if time.time() - t0 > budget:
                _gasto(est, t0)
                paso("pausa", "Sigo en otra tanda")
                return {"continuar": True, "estado": est, "seconds": round(time.time() - t0, 1)}
            if _PARTE[0]:                           # varias gráficas: cada plano lo rueda la que lo coge primero
                for j in list(_PARTE[0]["mios"]):
                    if j != i and est["shots"][j].get("state") != "running":
                        _suelta(pid, j)
                if not _reclama(pid, i):
                    continue
                _PARTE[0]["mios"].add(i)
            sexual = explicito(s["image"]) or bool(re.search(r"\bhentai\b", look_en or "", re.I))
            base = _sin_estilo(s["image"])
            if (s.get("act") or "") == "sing":
                n_canta = sum(1 for x in est["shots"][:i] if (x.get("act") or "") == "sing")
                encuadre = {"medio": "medium shot from the waist up, front view", "contrapicado": "medium close-up from a low angle, face clearly visible",
                            "holandes": "medium close-up with a slightly tilted horizon, face clearly visible"}.get(s.get("plano") or "") or (
                    "close-up portrait, head and shoulders, front view", "medium close-up, three-quarter view of the face", "medium shot from the waist up, front view",
                    "close-up portrait from a slightly low angle")[n_canta % 4]
                base = "%s of %s singing with open mouth, face large, sharp and unobstructed. %s" % (encuadre, cantante or "the singer", base)
            if (s.get("act") or "") == "dance" and isinstance(inp.get("plano_baile"), dict):
                base = "full body shot of %s standing, whole body visible from head to feet, facing the camera, ready to dance. %s" % (cantante or "the dancer", base)
            elif voc["planos"].get(s.get("plano") or "") and (s.get("act") or "") != "sing":
                base = voc["planos"][s["plano"]] + ". " + base
            for x in c.get("props") or []:          # los objetos, siempre con su descripción exacta
                base = re.sub(r"\b(?:the\s+)?" + re.escape(x["id"]) + r"\b", lambda m: x["look"].strip().rstrip("."), base, count=1, flags=re.I)
            sitio = next((x["look"] for x in c.get("places") or [] if x["id"] == s.get("place")), "")
            luz_p = str(s.get("luz") or "").strip().rstrip(".")      # luz pedida para este plano: va delante y sin la paleta general, que suele traer otra hora del día
            base = ". ".join(t.strip().rstrip(".") for t in (("%s, %s" % (luz_p, base)) if luz_p else base, "Setting: " + sitio if sitio else "", "" if luz_p else (c.get("palette") or "")) if t and t.strip())
            image = _con_aspecto(base, c["chars"]) + (", adult" if sexual else "")
            if s.get("estilo_fuerte") and look_en:
                image = "%s. %s" % (look_en.rstrip("."), image)
            if look_en:
                image = "%s. %s" % (image.rstrip(". "), _unidad(c.get("look"), look_en))
            solo_adultos = "child, loli, shota, underage, toddler, kid" if sexual else ("" if _ADULTOS else _NEG_SFW)
            act = s.get("act") or "none"
            extra = {"sing": "the person sings the song to the camera with clear, accurate lip movements and an expressive face",
                     "dance": "the person dances to the beat of the music with energetic, rhythmic full body moves"}.get(act, "")
            dice = ""
            if s.get("say"):                        # la frase va entre comillas y en español: LTX la pone en boca del personaje y la graba
                frase = re.sub(r"\s*\[[^\]]{1,40}\]\s*", " ", re.sub(r'^[^:]{1,30}:\s*', "", s["say"])).strip(' "«»')
                if frase:
                    dice = 'The character in the shot speaks in Spanish with a clear natural voice and accurate lip movement, saying: "%s"' % frase.replace('"', "'")
            motion = ". ".join(x for x in (extra, s["motion"], dice, voc["camaras"].get(s.get("cam") or "", ""),
                                           ("then " + voc["camaras"][s["cam2"]]) if s.get("cam2") in voc["camaras"] else "", look_en) if x)
            stop = limites(s["image"] + " " + image + " " + motion, "", has_ref)
            if stop:
                s["state"], s["note"] = "blocked", stop
                continue
            voz_say = "voz-%03d.mp3" % (i + 1)
            habla_voz = bool(s.get("say")) and puede_voz and os.path.isfile(_pfile(pid, voz_say)) and not s.get("sin_voz")
            canta = (act == "sing" and puede_voz and audio and not s.get("sin_voz")) or habla_voz
            m_q = re.match(r"\s*([^:\[\]]{1,40}):", str(s.get("say") or ""))          # quién dice la frase: solo se le mueven los labios a esa persona
            quien_n = re.sub(r"^(?:the|el|la)\s+", "", m_q.group(1).strip(), flags=re.I) if m_q else ""
            ch_q = next((x for x in c.get("chars") or [] if quien_n and _norm(str(x.get("name") or "")) == _norm(quien_n)), None)
            quien_txt = ("%s (%s)" % (quien_n, str(ch_q.get("look") or "").strip().rstrip(".")[:110]) if ch_q and (ch_q.get("look") or "").strip() else quien_n) or "The person who is speaking"
            if not inp.get("storyboard"):
                paso("planos", "Generando el plano %d de %d%s" % (i + 1, total, " (canta)" if canta else " (baila)" if act == "dance" else ""))
            tag = "%s-%03d-%d" % (pid, i + 1, int(time.time()))

            # personajes con imagen de referencia que salen en este plano: su cara y su ropa se copian de la imagen
            con_ref = [x for x in c["chars"] if x.get("ref") and os.path.isfile(_pfile(pid, x["ref"]))
                       and re.search(r"\b" + re.escape(re.sub(r"^(?:the|el|la)\s+", "", (x.get("name") or "").strip(), flags=re.I) or "\0") + r"\b", s["image"], re.I)][:2]
            if not con_ref and len(c["chars"]) == 1 and c["chars"][0].get("ref") and os.path.isfile(_pfile(pid, c["chars"][0]["ref"])) and act != "none":
                con_ref = [c["chars"][0]]
            # un solo personaje en el plano y con ID entrenado: su cara la pone su LoRA (Qwen-Image), sin copiar la foto
            tpl_pj = None
            if con_ref and all(x.get("lora") and x.get("trig") and os.path.isfile(_ruta_lora(x["lora"])) for x in con_ref) \
                    and isinstance(inp.get("plano_pj"), dict) and not s.get("sin_pj"):
                image_pj = _con_id(base, c["chars"], con_ref) + (", adult" if sexual else "")
                if s.get("estilo_fuerte") and look_en:
                    image_pj = "%s. %s" % (look_en.rstrip("."), image_pj)
                if look_en:
                    image_pj = "%s. %s" % (image_pj.rstrip(". "), _unidad(c.get("look"), look_en))
                tpl_pj = _plano_pj(inp["plano_pj"], list(con_ref), image_pj)

            def prepara(tpl, refs=(), mas=0):
                wf = json.loads(json.dumps(tpl))
                _camara_lora(wf, s.get("cam"), inp)
                copias = [{"pid": pid, "name": x["ref"], "as": "%s-ref%d.jpg" % (tag, k + 1)} for k, x in enumerate(refs)]
                if len(refs) < 2:                       # un solo personaje: sobra la segunda imagen
                    wf.pop("q_in2", None)
                    for node in wf.values():
                        node.get("inputs", {}).pop("image2", None)
                        node.get("inputs", {}).pop("pic2", None)
                for node in wf.values():
                    for k, v in list(node.get("inputs", {}).items()):
                        if isinstance(v, str) and "CALIMA_" in v:
                            node["inputs"][k] = (v.replace("CALIMA_IMG", image).replace("CALIMA_MOV", motion).replace("CALIMA_LOOK", look_en)
                                                 .replace("CALIMA_NEG", solo_adultos).replace("CALIMA_AUD", tag + ".wav").replace("CALIMA_QUIEN", quien_txt)
                                                 .replace("CALIMA_REF1", tag + "-ref1.jpg").replace("CALIMA_REF2", tag + "-ref2.jpg").replace("CALIMA_GUIA", tag + "-guia.mp4").replace("CALIMA_TAG", tag))
                        elif k in ("seed", "noise_seed") and isinstance(v, (int, float)) and not isinstance(v, bool):
                            node["inputs"][k] = (s["seed"] + mas) % (2 ** 40)
                _estiliza(wf, c["look"], look_en, inp.get("ckpt_estilo"))
                if s.get("ancla") or (inp.get("ancla", True) and _clase_estilo(c["look"], look_en) != "foto"):
                    _ancla_estilo(wf, 0.6 if s.get("ancla") else 0.5)      # dibujos y materiales: el final del plano no se escapa a foto
                return wf, copias

            def lanza(tpl, cortes, refs=(), elegir=False, usa_boceto=False):
                wf, copias = prepara(tpl, refs)
                tomas = []
                if usa_boceto and s.get("boceto") and os.path.isfile(_pfile(pid, s["boceto"])):      # modo guiado: se anima la imagen que aprobó el artista
                    fb = next((k for k in ("l_fit", "w_fit") if isinstance((wf.get(k) or {}).get("inputs", {}).get("image"), list)), None)
                    if fb:
                        copias.append({"pid": pid, "name": s["boceto"], "as": tag + "-boceto.jpg"})
                        wf["boceto_in"] = {"class_type": "LoadImage", "inputs": {"image": tag + "-boceto.jpg"}}
                        wf[fb]["inputs"]["image"] = ["boceto_in", 0]
                        elegir = False
                n_cand = max(0, min(3, int(inp.get("candidatos") or 0)))
                fuente = next((k for k in ("l_fit", "w_fit") if isinstance((wf.get(k) or {}).get("inputs", {}).get("image"), list)), None)
                if elegir and n_cand > 1 and fuente and not s.get("sin_cand") and time.time() - t0 < budget * 0.8:
                    # dos tomas de la imagen del plano y el modelo de texto, que también ve, elige la buena antes de gastar gráfica en animarla
                    try:
                        for k in range(n_cand):
                            wk, _ = prepara(tpl, refs, mas=k * 7919)
                            src = wk[fuente]["inputs"]["image"]
                            vivos, cola = set(), [src[0]]
                            while cola:
                                nid = cola.pop()
                                if nid in vivos or nid not in wk:
                                    continue
                                vivos.add(nid)
                                cola += [v[0] for v in wk[nid].get("inputs", {}).values() if isinstance(v, list) and len(v) == 2 and isinstance(v[0], str)]
                            w2 = {nid: wk[nid] for nid in vivos}
                            w2["cand_save"] = {"class_type": "SaveImage", "inputs": {"images": src, "filename_prefix": "calima/cand-%s-%d" % (tag, k)}}
                            r = run_prompt({"workflow": w2, "timeout": 600, "copias": copias})
                            img = next((x for x in r.get("images") or [] if str(x.get("mime", "")).startswith("image/")), None)
                            if img:
                                nombre_c = "%s-cand%d%s" % (tag, k, os.path.splitext(img["filename"])[1] or ".png")
                                with open(os.path.join(COMFY, "input", nombre_c), "wb") as fh:
                                    fh.write(base64.b64decode(img["data"]))
                                tomas.append(nombre_c)
                        if tomas:
                            mejor = 0
                            if len(tomas) > 1:
                                junta = tag + "-cands.jpg"
                                cmd = [_ffmpeg(), "-y", "-loglevel", "error"]
                                for t_ in tomas:
                                    cmd += ["-i", os.path.join(COMFY, "input", t_)]
                                cmd += ["-filter_complex", "".join("[%d:v]scale=-2:448[c%d];" % (k, k) for k in range(len(tomas))) + "".join("[c%d]" % k for k in range(len(tomas))) + "hstack=inputs=%d" % len(tomas),
                                        "-frames:v", "1", "-q:v", "3", os.path.join(COMFY, "input", junta)]
                                if subprocess.run(cmd, capture_output=True, timeout=60).returncode == 0:
                                    tomas.append(junta)
                                    r = _llm_json(inp["llm"], ("This picture shows %d candidate first frames for the same film shot, side by side, numbered 1 to %d from left to right. "
                                                               "Shot description: %s\nVisual style wanted: %s\nPick the candidate that best matches the description and the style, never one that is not in the wanted visual style (a photo when a drawing is wanted, or the opposite), with correct anatomy, "
                                                               "natural faces and hands, and no defects. Answer with JSON only: {\"best\": number, \"why\": \"five words\"}")
                                                  % (len(tomas) - 1, len(tomas) - 1, s["image"][:400], (look_en or c["look"])[:200]), 80, junta)
                                    mejor = max(1, min(len(tomas) - 1, int(float(r.get("best") or 1)))) - 1
                                    s["cand"] = {"tomas": len(tomas) - 1, "elegida": mejor + 1, "por": str(r.get("why") or "")[:80]}
                            wf["cand_in"] = {"class_type": "LoadImage", "inputs": {"image": tomas[mejor]}}
                            wf[fuente]["inputs"]["image"] = ["cand_in", 0]
                    except Exception as exc:
                        s["sin_cand"] = str(exc)[:160]
                try:
                    return run_prompt({"workflow": wf, "timeout": 1800, "save": {"pid": pid, "name": name(i)}, "solo_guardar": True, "audio_clips": cortes, "copias": copias})
                finally:
                    for t_ in tomas:
                        try:
                            os.remove(os.path.join(COMFY, "input", t_))
                        except OSError:
                            pass
            if inp.get("storyboard"):               # modo guiado: primero el guion gráfico (solo la imagen de cada plano); se anima cuando el artista lo aprueba
                if not (s.get("boceto") and os.path.isfile(_pfile(pid, s["boceto"]))):
                    paso("storyboard", "Dibujando el guion gráfico: plano %d de %d" % (i + 1, total))
                    tpl_b = tpl_pj or (inp.get("plano_ref") if (con_ref and isinstance(inp.get("plano_ref"), dict)) else inp.get("plano"))
                    try:
                        wb, cb = prepara(tpl_b, con_ref if tpl_b is inp.get("plano_ref") else ())
                        fb = next((k for k in ("l_fit", "w_fit") if isinstance((wb.get(k) or {}).get("inputs", {}).get("image"), list)), None)
                        if fb:
                            src = wb[fb]["inputs"]["image"]
                            vivos, cola = set(), [src[0]]
                            while cola:
                                nid = cola.pop()
                                if nid in vivos or nid not in wb:
                                    continue
                                vivos.add(nid)
                                cola += [v[0] for v in wb[nid].get("inputs", {}).values() if isinstance(v, list) and len(v) == 2 and isinstance(v[0], str)]
                            w2 = {nid: wb[nid] for nid in vivos}
                            w2["b_save"] = {"class_type": "SaveImage", "inputs": {"images": src, "filename_prefix": "calima/bo-%s" % tag}}
                            r = run_prompt({"workflow": w2, "timeout": 600, "copias": cb})
                            img = next((x for x in r.get("images") or [] if str(x.get("mime", "")).startswith("image/")), None)
                            if img:
                                from PIL import Image
                                nombre_b = "b%03d.jpg" % (i + 1)
                                Image.open(io.BytesIO(base64.b64decode(img["data"]))).convert("RGB").save(_pfile(pid, nombre_b), "JPEG", quality=92)
                                s["boceto"] = nombre_b
                                s.pop("note", None)
                                if i == semilla_ref and prota is not None and not prota.get("ref"):
                                    _autoref(pid, _pfile(pid, nombre_b), prota)      # el protagonista sale igual en el resto de bocetos
                            else:
                                s["note"] = json.dumps(r.get("detail") or "sin imagen", ensure_ascii=False)[:200]
                    except Exception as exc:
                        s["note"] = str(exc)[:200]
                    _estado_write(pid, est)
                continue
            out, motor = {}, ""
            # copiar el movimiento del artista: si subió un vídeo guía, los planos de baile lo siguen
            guia = _pfile(pid, "movimiento.mp4")
            tpl_mov = inp.get("plano_mov_ref") if (con_ref and isinstance(inp.get("plano_mov_ref"), dict)) else inp.get("plano_mov")
            if act == "dance" and isinstance(tpl_mov, dict) and os.path.isfile(guia) and not s.get("sin_mov"):
                trozo = os.path.join(COMFY, "input", tag + "-guia.mp4")
                largo = _dur(guia)
                desde = i * shot_len if largo >= (i + 1) * shot_len else ((i * shot_len) % max(0.1, largo - shot_len) if largo > shot_len + 0.2 else 0.0)
                res_g = subprocess.run([_ffmpeg(), "-y", "-loglevel", "error", "-ss", "%.3f" % desde, "-i", guia, "-an", "-vf", "fps=16,scale=-2:832:flags=area,tpad=stop_mode=clone:stop_duration=6",
                                        "-frames:v", "81", "-c:v", "libx264", "-preset", "fast", "-crf", "14", "-pix_fmt", "yuv420p", trozo], capture_output=True, text=True, timeout=300)
                if res_g.returncode == 0 and os.path.isfile(trozo):
                    paso("planos", "Generando el plano %d de %d (copia tu movimiento)" % (i + 1, total))
                    out = lanza(tpl_mov, [], con_ref if tpl_mov is inp.get("plano_mov_ref") else ())
                    motor = ("Qwen Edit + " if tpl_mov is inp.get("plano_mov_ref") else "") + "Wan Animate 2"
                    try:
                        os.remove(trozo)
                    except OSError:
                        pass
                if not out.get("saved"):
                    s["sin_mov"] = json.dumps(out.get("detail") or (res_g.stderr or "")[-200:] or "sin clip", ensure_ascii=False)[:200]
                    out = {}
            # los labios se mueven mejor oyendo solo la voz; la canción entera se pone luego en el montaje
            corte_voz = ([{"pid": pid, "name": voz_say, "start": 0, "duration": shot_len, "as": tag + ".wav"}] if habla_voz else
                         [{"pid": pid, "name": _voz(pid, audio) if inp.get("voces", True) else audio, "start": start + i * shot_len, "duration": shot_len, "as": tag + ".wav"}] if canta else [])
            # continuidad: si el plano anterior es del mismo sitio, este nace de su último fotograma (mismo estilo, misma luz, misma gente)
            tpl_cont = inp.get("plano_cont")
            if (isinstance(tpl_cont, dict) and inp.get("continuidad") and i > 0 and not canta and act != "dance" and not s.get("sin_cont") and not out.get("saved")
                    and est["shots"][i - 1].get("state") == "done" and os.path.isfile(_pfile(pid, name(i - 1)))
                    and (s.get("place") or "") == (est["shots"][i - 1].get("place") or "")):
                try:
                    cont = "cont-%03d.jpg" % (i + 1)
                    res_c = subprocess.run([_ffmpeg(), "-y", "-loglevel", "error", "-sseof", "-0.3", "-i", _pfile(pid, name(i - 1)), "-frames:v", "1", "-q:v", "2", _pfile(pid, cont)],
                                           capture_output=True, text=True, timeout=60)
                    if res_c.returncode == 0 and os.path.isfile(_pfile(pid, cont)):
                        paso("planos", "Generando el plano %d de %d (sigue al anterior)" % (i + 1, total))
                        out = lanza(tpl_cont, [], [{"ref": cont}] + list(con_ref[:1]), elegir=True)
                        motor = "Qwen Edit (continuidad) + " + str(inp.get("motor") or "Wan 2.2")
                        if not out.get("saved"):
                            s["sin_cont"] = json.dumps(out.get("detail") or "", ensure_ascii=False)[:200]
                            out = {}
                        else:
                            s["cont"] = True
                except Exception as exc:
                    s["sin_cont"] = str(exc)[:200]
                    out = {}
            # referencias directas (LoRA Multi Subject Reference de LTX): las imágenes de los personajes entran en el propio modelo de vídeo
            tpl_msr = inp.get("plano_msr")
            if con_ref and isinstance(tpl_msr, dict) and not canta and act != "dance" and not s.get("sin_msr") and not out.get("saved"):
                try:
                    refdesc = " ".join("Image %d is %s, %s." % (k + 1, x.get("name") or "the character", (x.get("look") or "").strip().rstrip(".")[:260]) for k, x in enumerate(con_ref))
                    refdesc += " Keep exactly the same face, hair, body and clothes as in the reference image%s." % ("s" if len(con_ref) > 1 else "")
                    tpl3 = json.loads(json.dumps(tpl_msr).replace("CALIMA_REFDESC", json.dumps(refdesc)[1:-1]))
                    paso("planos", "Generando el plano %d de %d (con sus referencias)" % (i + 1, total))
                    out = lanza(tpl3, [], con_ref)
                    motor = "LTX-2.5 + referencias directas"
                    if not out.get("saved"):
                        s["sin_msr"] = json.dumps(out.get("detail") or "", ensure_ascii=False)[:200]
                        out = {}
                except Exception as exc:
                    s["sin_msr"] = str(exc)[:200]
                    out = {}
            # consistencia con hoja de referencia (LoRA Ingredients de LTX): cara y ropa salen de la hoja, el texto solo cuenta la acción
            tpl_ing = inp.get("plano_ing")
            if con_ref and isinstance(tpl_ing, dict) and not canta and act != "dance" and not s.get("sin_ing") and not out.get("saved"):
                try:
                    import hashlib, shutil
                    hw, hh = int(tpl_ing["i_lat"]["inputs"]["width"]), int(tpl_ing["i_lat"]["inputs"]["height"])
                    hoja = _hoja_ref(pid, [x["ref"] for x in con_ref], hw, hh, "ing-%s-%dx%d.jpg" % (hashlib.md5("+".join(x["ref"] for x in con_ref).encode()).hexdigest()[:8], hw, hh))
                    shutil.copyfile(_pfile(pid, hoja), os.path.join(COMFY, "input", tag + "-hoja.jpg"))
                    refdesc = ("%d panels on a black background, a face close-up and a full view of each person: " % (2 * len(con_ref))
                               + "; ".join("%s, %s" % (x.get("name") or "the character", (x.get("look") or "").strip()[:300]) for x in con_ref))
                    tpl2 = json.loads(json.dumps(tpl_ing).replace("CALIMA_HOJA", tag + "-hoja.jpg").replace("CALIMA_REFDESC", json.dumps(refdesc)[1:-1]))
                    paso("planos", "Generando el plano %d de %d (con hoja de referencia)" % (i + 1, total))
                    out = lanza(tpl2, [], ())
                    motor = "LTX-2.5 + Ingredients"
                    if not out.get("saved"):
                        s["sin_ing"] = json.dumps(out.get("detail") or "", ensure_ascii=False)[:200]
                        out = {}
                except Exception as exc:
                    s["sin_ing"] = str(exc)[:200]
                    out = {}
                finally:
                    try:
                        os.remove(os.path.join(COMFY, "input", tag + "-hoja.jpg"))
                    except OSError:
                        pass
            if tpl_pj and not canta and act != "dance" and not out.get("saved"):
                out = lanza(tpl_pj, [], elegir=True, usa_boceto=True)
                motor = "ID entrenado + " + str(inp.get("motor") or "Wan 2.2")
                if not out.get("saved"):                # si falla, sale por el camino de la foto de referencia
                    s["sin_pj"] = json.dumps(out.get("detail") or "", ensure_ascii=False)[:200]
            # una frase grabada se dice hablando con el otro, en el encuadre de la escena (no cantada a cámara en primer plano)
            tpl_ref = inp.get(("plano_habla_ref" if habla_voz and isinstance(inp.get("plano_habla_ref"), dict) else "plano_voz_ref") if canta else "plano_ref")
            if con_ref and isinstance(tpl_ref, dict) and not s.get("sin_ref") and not out.get("saved"):
                out = lanza(tpl_ref, corte_voz, con_ref, elegir=not canta, usa_boceto=not canta or habla_voz)
                motor = "Qwen Edit + " + ((inp.get("motor_voz") or "Wan S2V") if canta else str(inp.get("motor") or "Wan 2.2"))
                if not out.get("saved"):                # si la referencia falla, el plano sale por el camino normal
                    s["sin_ref"] = json.dumps(out.get("detail") or "", ensure_ascii=False)[:200]
            baila = act == "dance" and audio and not s.get("sin_baile")
            tpl_baile = inp.get("plano_baile_ref") if (con_ref and isinstance(inp.get("plano_baile_ref"), dict)) else inp.get("plano_baile")
            if baila and isinstance(tpl_baile, dict) and not out.get("saved"):
                corte = [{"pid": pid, "name": audio, "start": start + i * shot_len, "duration": shot_len, "as": tag + ".wav"}]
                out = lanza(tpl_baile, corte, con_ref if tpl_baile is inp.get("plano_baile_ref") else ())
                motor = "Wan Dancer"
                if out.get("saved"):                    # el baile sale a 30 fps: lo dejo al ritmo y la duración del resto de planos
                    src_b = _pfile(pid, name(i))
                    res_b = subprocess.run([_ffmpeg(), "-y", "-loglevel", "error", "-i", src_b, "-an", "-vf", "fps=16,tpad=stop_mode=clone:stop_duration=1", "-frames:v", str(int(round(shot_len * 16))),
                                            "-c:v", "libx264", "-preset", "medium", "-crf", "17", "-pix_fmt", "yuv420p", src_b + ".b.mp4"], capture_output=True, text=True, timeout=300)
                    if res_b.returncode == 0:
                        os.replace(src_b + ".b.mp4", src_b)
                else:
                    s["sin_baile"] = json.dumps(out.get("detail") or "", ensure_ascii=False)[:200]
            if canta and not out.get("saved"):
                out = lanza(inp["plano_habla"] if habla_voz and isinstance(inp.get("plano_habla"), dict) else inp["plano_voz"], corte_voz, usa_boceto=habla_voz)
                motor = inp.get("motor_voz") or "Wan S2V"
                if not out.get("saved"):            # si el modelo de labios falla, el plano sale igual sin cantar
                    s["sin_voz"] = json.dumps(out.get("detail") or "", ensure_ascii=False)[:200]
            if not out.get("saved"):
                out = lanza(inp["plano"], [], elegir=True, usa_boceto=True)
                motor = str(inp.get("motor") or "Wan 2.2")
            if out.get("saved"):
                s["motor"] = motor
                s["state"], s["secs"] = "done", out.get("seconds")
                if habla_voz:                         # la voz grabada va en el propio plano: el montaje la coge con el sonido de los planos
                    _mete_voz(_pfile(pid, name(i)), _pfile(pid, voz_say))
                    s["motor"] = motor + " + voz propia"
                s.pop("note", None)
                if i == semilla_ref and not prota.get("ref"):
                    _autoref(pid, dst, prota)
            else:
                s["state"], s["note"] = "error", json.dumps(out.get("detail") or "sin clip", ensure_ascii=False)[:300]
                s["fallos"] = int(s.get("fallos") or 0) + 1
                causa = ("memoria" if out.get("error") == "caida" or re.search(r"memory|allocat|Connection refused|urlopen", s["note"], re.I)
                         else "tiempo" if out.get("error") == "timeout" else "modelo" if re.search(r"safetensors|not found|No such file|corrupt", s["note"], re.I) else "otro")
                d = est.setdefault("diag", {"memoria": 0, "tiempo": 0, "modelo": 0, "otro": 0})
                d[causa] = int(d.get(causa) or 0) + 1
                d["ultimo"] = s["note"][:200]
                if causa == "memoria":
                    _alivia_memoria(0.0)
            _estado_write(pid, est)
        # el supervisor: el modelo de texto, que también ve, mira un fotograma de cada plano junto a la referencia y manda repetir los que fallan
        # los planos que fallaron se repiten solos (hasta dos veces cada uno) antes de dar el trabajo por acabado: así no hay que darle a «rehacer» una y otra vez
        if inp.get("storyboard"):
            if _PARTE[0]:
                for j in list(_PARTE[0]["mios"]):
                    _suelta(pid, j)
                if _PARTE[0]["k"]:
                    return {"parte_hecha": True, "planos": sorted(_PARTE[0]["mios"]), "seconds": round(time.time() - t0, 1)}
                t_w = time.time()
                while _cogidos(pid, len(est["shots"])) and time.time() - t_w < 240:
                    time.sleep(5)
                _estado_write(pid, est)
                _PARTE[0] = None
            _gasto(est, t0)
            paso("storyboard", "Guion gráfico listo para revisar")
            return {"storyboard": True, "estado": est, "seconds": round(time.time() - t0, 1)}
        if _PARTE[0]:
            for j in list(_PARTE[0]["mios"]):
                _suelta(pid, j)
            if _PARTE[0]["k"]:                      # gráfica de apoyo: hecho lo suyo, se retira
                break
            t_w = time.time()                       # la principal espera a que las demás acaben lo que cogieron
            while _cogidos(pid, len(est["shots"])) and time.time() - t_w < 240:
                n_c = len(_cogidos(pid, len(est["shots"])))
                paso("planos", "Esperando a las otras gráficas (%d plano%s en marcha)" % (n_c, "" if n_c == 1 else "s"))
                time.sleep(8)
            _estado_write(pid, est)                 # trae lo que hicieron las demás
            if _cogidos(pid, len(est["shots"])):
                _gasto(est, t0)
                return {"continuar": True, "estado": est, "seconds": round(time.time() - t0, 1)}
            _PARTE[0] = None                        # las demás ya acabaron: desde aquí (repetidos, supervisor, montaje) la principal va sola
            faltan = [j for j, x in enumerate(est["shots"]) if x.get("state") not in ("done", "blocked") and not os.path.isfile(_pfile(pid, name(j)))]
            if faltan and pasada < 2:
                continue
        pend = [i for i, s in enumerate(est["shots"]) if s.get("state") == "error" and int(s.get("fallos") or 0) < 2]
        if pend and pasada < 2 and time.time() - t0 < budget:
            d = est.get("diag") or {}
            paso("planos", "Repitiendo %d plano%s que fall%s%s" % (len(pend), "" if len(pend) == 1 else "s", "ó" if len(pend) == 1 else "aron",
                                                             " por falta de memoria en la gráfica (ya liberada)" if d.get("memoria") else ""))
            _alivia_memoria(0.0)
            continue
        if pasada and inp.get("supervisar"):
            _mejor_toma(pid, est, name, c)              # de las dos tomas de un plano repetido, la que más se parece
            _estado_write(pid, est)
        if pasada or not inp.get("supervisar"):
            break
        paso("supervision", "El supervisor revisa los planos")
        malos = _supervisa(pid, est, inp, name, c)
        _estado_write(pid, est)
        if not malos:
            break
    # 5. montaje
    if _PARTE[0] and _PARTE[0]["k"]:
        return {"parte_hecha": True, "planos": sorted(_PARTE[0]["mios"]), "seconds": round(time.time() - t0, 1)}
    hechos = [name(i) for i, s in enumerate(est["shots"]) if s.get("state") == "done"]
    if not hechos:
        paso("error", "No salió ningún plano")
        nota = next((s.get("note") for s in est["shots"] if s.get("note")), "")
        return {"error": "execution", "detail": {"message": "No salió ningún plano. " + str(nota)}}
    if inp.get("revisar"):                           # se para aquí: el artista mira los planos, repite los que no le gusten y monta él
        _gasto(est, t0)
        hoja = _hoja(pid, hechos)
        paso("revision", "Planos listos para revisar")
        return {"estado": est, "revisar": {"hoja": hoja, "planos": len(hechos)}, "seconds": round(time.time() - t0, 1)}
    paso("montaje", "Mejorando la calidad con IA y montando" if inp.get("ia") else "Montando el videoclip")
    fin = op_montar({"pid": pid, "shots": hechos, "audio": audio, "start": start, "duration": min(dur, len(hechos) * shot_len),
                     "fade": inp.get("fade", 0.6), "out": "final.mp4", "shot": shot_len, "trans": inp.get("trans"), "efecto": inp.get("efecto"), "color": inp.get("color"), "iguala": inp.get("iguala"), "trans_dur": inp.get("trans_dur"),
                     "calidad": inp.get("calidad"), "fluido": inp.get("fluido"), "vertical": inp.get("vertical"),
                     "bucle": inp.get("bucle"), "letra_pos": inp.get("letra_pos"), "letra_modo": inp.get("letra_modo"), "norm": inp.get("norm", True), "letra": est.get("segs") or [], "ia": inp.get("ia"), "sonido_planos": inp.get("sonido_planos") or bool(inp.get("habla")), "sonido_vol": inp.get("sonido_vol", 0.35),
                     "recorta": bool(est.get("compas", {}).get("shot"))})
    _gasto(est, t0)
    if fin.get("error"):
        _estado_write(pid, est)
        return fin
    est["final"] = {"name": fin["name"], "size": fin["size"], "clips": fin["clips"]}
    paso("listo", "Videoclip montado")
    return {"estado": est, "final": fin, "seconds": round(time.time() - t0, 1)}


_HABLA = [False]
_TAGS_VOZ = [False]       # hay voces propias (ElevenLabs): las frases pueden llevar etiquetas de interpretación


def op_estado(inp):
    return {"estado": _estado_read(inp["pid"])}



def op_proyectos(inp):
    """Todo lo que hay en el servidor: cada proyecto con su vídeo montado (si lo tiene), una miniatura y cuántos planos lleva."""
    out = []
    if os.path.isdir(PROJ):
        for pid in sorted(os.listdir(PROJ)):
            carpeta = os.path.join(PROJ, pid)
            fin = os.path.join(carpeta, "final.mp4")
            if not os.path.isdir(carpeta):
                continue
            est = _estado_read(pid)
            planos = [x for x in est.get("shots") or [] if x.get("state") == "done"]
            if not os.path.isfile(fin) and not planos:
                continue
            item = {"pid": pid, "tipo": est.get("tipo") or "videoclip", "idea": str((est.get("concept") or {}).get("idea") or "")[:160],
                    "planos": len(planos), "total": len(est.get("shots") or []), "fase": est.get("fase") or "", "gasto": est.get("gasto") or {}}
            if os.path.isfile(fin):
                item.update(size=os.path.getsize(fin), t=int(os.path.getmtime(fin)), clips=(est.get("final") or {}).get("clips"), montado=True)
                mini = fin + ".mini.jpg"
                try:
                    if not os.path.isfile(mini) or os.path.getmtime(mini) < os.path.getmtime(fin):
                        subprocess.run([_ffmpeg(), "-y", "-loglevel", "error", "-ss", "2", "-i", fin, "-frames:v", "1", "-vf", "scale=280:-2", "-q:v", "7", mini], capture_output=True, timeout=60)
                    if inp.get("minis", True) and os.path.isfile(mini) and os.path.getsize(mini) < 40000:
                        with open(mini, "rb") as fh:
                            item["mini"] = base64.b64encode(fh.read()).decode("ascii")
                except Exception:
                    pass
            else:
                item.update(size=0, t=int(os.path.getmtime(_estado_path(pid))) if os.path.isfile(_estado_path(pid)) else 0, montado=False)
            out.append(item)
    return {"proyectos": sorted(out, key=lambda x: -x["t"])[:40]}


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
        mem = _memoria(tx, 5) if tx.get("mejorar") else ""
        guia = _LIBRE + (mem + "\n\n" if mem else "") + guia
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


# ------------------------------------------------------------------ podcast: una imagen que habla con el audio subido
_CAMARAS = [(1.0, 0.5), (1.28, 0.22), (1.0, 0.5), (1.14, 0.3), (1.0, 0.5), (1.28, 0.22), (1.14, 0.3)]


def _montar_podcast(pid, clips, audio, start, dur, tramo, w, h, camaras, fade, extra):
    """Iguala cada tramo a su duración exacta, alterna encuadres (plano general y primeros planos por recorte) y pone el audio original."""
    folder = _pdir(pid)
    partes, cam, hasta = [], 0, 0
    for i, src in enumerate(clips):
        if camaras and i >= hasta:           # cambio de cámara cada 2 o 3 tramos
            cam = (cam + 1) % len(_CAMARAS) if i else 0
            hasta = i + (2 if (i // 2) % 2 else 3)
        z, y = _CAMARAS[cam] if camaras else (1.0, 0.5)
        vf = "fps=16,tpad=stop_mode=clone:stop_duration=1"
        if z > 1.001:
            vf += ",crop=iw/%.3f:ih/%.3f:(iw-iw/%.3f)/2:(ih-ih/%.3f)*%.2f" % (z, z, z, z, y)
        vf += ",scale=%d:%d:flags=lanczos,setsar=1" % (w, h)
        dst = os.path.join(folder, "n%04d.mp4" % i)
        res = subprocess.run([_ffmpeg(), "-y", "-loglevel", "error", "-i", src, "-an", "-vf", vf, "-t", "%.4f" % tramo, "-c:v", "libx264", "-preset", "veryfast",
                              "-crf", "17", "-pix_fmt", "yuv420p", dst], capture_output=True, text=True, timeout=300)
        if res.returncode != 0:
            return {"error": "execution", "detail": {"message": "ffmpeg: " + (res.stderr or "")[-300:]}}
        partes.append(os.path.basename(dst))
    fin = op_montar({"pid": pid, "shots": partes, "audio": audio, "start": start, "duration": min(dur, len(partes) * tramo), "fade": fade, "out": "final.mp4", "shot": tramo,
                     "efecto": extra.get("efecto"), "color": extra.get("color"), "calidad": extra.get("calidad"), "fluido": extra.get("fluido"), "vertical": extra.get("vertical")})
    for n in partes:
        try:
            os.remove(os.path.join(folder, n))
        except OSError:
            pass
    return fin


def op_podcast(inp, avisa=lambda d: None):
    """Vídeo de una persona hablando: la imagen del modelo y el audio del podcast, tramo a tramo, con los labios sincronizados.

    Cada tramo arranca de los últimos fotogramas del anterior para que no haya saltos. Reanudable como el director.
    """
    t0 = time.time()
    pid, ver = inp["pid"], int(inp.get("ver", 1))
    budget = float(inp.get("budget", 6600))
    tramo = float(inp.get("shot", 5.0625))
    start = max(0.0, float(inp.get("start", 0)))
    dur = float(inp["duration"])
    total = max(1, min(720, int(-(-dur // tramo))))
    audio, foto = inp["audio"], inp["foto"]
    if not os.path.isfile(_pfile(pid, audio)) or not os.path.isfile(_pfile(pid, foto)):
        return {"error": "missing", "detail": {"message": "Falta subir el audio o la imagen"}}

    def name(i):
        return "h%04d-%d.mp4" % (i + 1, ver)

    est = _estado_read(pid)
    if est.get("ver") != ver or est.get("tipo") != "podcast":
        est = {"ver": ver, "tipo": "podcast", "shots": [{"state": "new"} for _ in range(total)]}

    def paso(fase, msg):
        est["fase"], est["msg"] = fase, msg
        _estado_write(pid, est)
        avisa({"fase": fase, "msg": msg, "hechos": sum(1 for s in est["shots"] if s.get("state") == "done"), "total": total})

    texto = str(inp.get("texto") or "").strip()
    en = est.get("texto_en")
    if en is None:
        en = texto
        if texto and inp.get("llm"):
            paso("concepto", "Preparando la escena")
            try:
                got = _limpia(_llm_text(inp["llm"], _LIBRE + "Translate into English for a video generator. Output only the English text.\n\n" + texto, 200))
                en = got if len(got) > 3 else texto
            except Exception:
                pass
        est["texto_en"] = en
    stop = limites(texto + " " + en, "", True)        # la imagen es una foto subida: ni desnudos ni sexo
    if stop:
        return {"error": "limits", "detail": {"message": stop}}
    gestos = ["talking to the camera in a relaxed way, small head movements, natural blinking",
              "talking and gesturing softly with one hand, nodding slightly", "talking with a light smile, shoulders moving naturally",
              "explaining something with expressive eyebrows and subtle hand gestures"]
    semilla = int(inp.get("seed") or int.from_bytes(os.urandom(5), "little"))
    for i, s in enumerate(est["shots"]):
        dst = _pfile(pid, name(i))
        if os.path.isfile(dst) and os.path.getsize(dst) > 0:
            s["state"] = "done"
            continue
        if time.time() - t0 > budget:
            paso("pausa", "Sigo en otra tanda")
            return {"continuar": True, "estado": est, "seconds": round(time.time() - t0, 1)}
        paso("planos", "Generando el tramo %d de %d" % (i + 1, total))
        tag = "%s-h%04d-%d" % (pid, i + 1, int(time.time()))
        wf = json.loads(json.dumps(inp["voz"]))
        previo = _pfile(pid, name(i - 1)) if i else None
        copias = [{"pid": pid, "name": foto, "as": tag + "-ref.jpg"}]
        if previo and os.path.isfile(previo) and "s_prev" in wf:
            copias.append({"pid": pid, "name": name(i - 1), "as": tag + "-prev.mp4"})
        else:                                   # primer tramo: sin continuidad
            for k in ("s_prev", "s_prevc"):
                wf.pop(k, None)
            for node in wf.values():
                node.get("inputs", {}).pop("ref_motion", None)
        frase = ". ".join(x for x in ("a person " + gestos[i % len(gestos)] + ", accurate lip sync with the speech", en, "static camera, sharp focus, natural light") if x)
        for node in wf.values():
            for k, v in list(node.get("inputs", {}).items()):
                if isinstance(v, str) and "CALIMA_" in v:
                    node["inputs"][k] = (v.replace("CALIMA_REF", tag + "-ref.jpg").replace("CALIMA_PREV", tag + "-prev.mp4").replace("CALIMA_AUD", tag + ".wav")
                                         .replace("CALIMA_IMG", frase).replace("CALIMA_MOV", "").replace("CALIMA_TAG", tag))
                elif k in ("seed", "noise_seed") and isinstance(v, (int, float)) and not isinstance(v, bool):
                    node["inputs"][k] = (semilla + i) % (2 ** 40)
        out = run_prompt({"workflow": wf, "timeout": 1500, "save": {"pid": pid, "name": name(i)}, "solo_guardar": True, "copias": copias,
                          "audio_clips": [{"pid": pid, "name": audio, "start": start + i * tramo, "duration": tramo, "as": tag + ".wav"}]})
        if out.get("saved"):
            s["state"], s["secs"] = "done", out.get("seconds")
            s.pop("note", None)
        else:
            s["state"], s["note"] = "error", json.dumps(out.get("detail") or "sin clip", ensure_ascii=False)[:300]
            _estado_write(pid, est)
            if i == 0 or est["shots"][i - 1].get("state") != "done" or s.get("fallos", 0) >= 1:
                paso("error", "Falló el tramo %d" % (i + 1))
                return {"error": "execution", "detail": {"message": "Falló el tramo %d: %s" % (i + 1, s["note"])}, "estado": est}
            s["fallos"] = s.get("fallos", 0) + 1
            break                               # corto aquí y monto lo que hay
        _estado_write(pid, est)
    hechos = []
    for i, s in enumerate(est["shots"]):        # solo el tramo seguido desde el principio: el audio no puede saltar
        if s.get("state") != "done":
            break
        hechos.append(_pfile(pid, name(i)))
    if not hechos:
        return {"error": "execution", "detail": {"message": "No salió ningún tramo"}}
    paso("montaje", "Montando el vídeo")
    w, h = int(inp.get("w", 832)), int(inp.get("h", 480))
    fin = _montar_podcast(pid, hechos, audio, start, dur, tramo, w, h, bool(inp.get("camaras", True)), float(inp.get("fade", 0.4)), inp)
    if fin.get("error"):
        return fin
    est["final"] = {"name": fin["name"], "size": fin["size"], "clips": fin["clips"]}
    paso("listo", "Vídeo montado")
    return {"estado": est, "final": fin, "seconds": round(time.time() - t0, 1)}


def op_buscar(inp):
    """Nombres de nodos de ComfyUI que casan con un patrón (para saber qué hay instalado)."""
    rx = re.compile(str(inp.get("rx") or "."), re.I)
    return {"nodes": sorted(n for n in rq("/object_info", timeout=120) if rx.search(n))[:300]}


def op_dictar(inp):
    """Pasa a texto una nota de voz grabada en la app. El audio no sale de la gráfica y se borra al acabar."""
    ext = re.sub(r"[^a-z0-9]", "", str(inp.get("ext") or "webm").lower())[:5] or "webm"
    name = "voz-%s.%s" % (uuid.uuid4().hex[:10], ext)
    path = _pfile("_voz", name)
    try:
        with open(path, "wb") as fh:
            fh.write(base64.b64decode(inp.get("data") or ""))
        if os.path.getsize(path) < 800:
            return {"text": ""}
        res = op_letra({"pid": "_voz", "name": name, "lang": inp.get("lang") or "es", "rapido": True})
        if res.get("error"):
            return res
        return {"text": re.sub(r"\s+", " ", res.get("text") or "").strip(), "seconds": res.get("seconds")}
    finally:
        try:
            os.remove(path)
        except OSError:
            pass
# <<< DIRECTOR


_CARPETAS = ("latent_upscale_models", "model_patches", "diffusion_models", "text_encoders", "vae", "clip_vision", "loras", "upscale_models", "frame_interpolation", "audio_encoders", "checkpoints")


def op_bajar(inp):
    """Descarga modelos al volumen desde Hugging Face (solo repos oficiales de ComfyUI y carpetas de modelos). Reanuda si se corta."""
    import threading
    t0 = time.time()
    hechos, fallos, hilos = [], [], []

    def baja(url, carpeta, rehacer=False, nombre_pedido=""):
        nombre = re.sub(r"[^\w.\-]+", "_", _safe(urllib.parse.unquote(nombre_pedido or url.split("?")[0].rsplit("/", 1)[-1]))).strip("_")
        dst = os.path.join(COMFY, "models", carpeta, nombre)
        total = [0]
        try:
            if rehacer:                              # una descarga que quedó mal (se cortó con el volumen lleno): fuera y de nuevo
                for viejo in (dst, dst + ".part"):
                    if os.path.isfile(viejo):
                        os.remove(viejo)
            if os.path.isfile(dst) and os.path.getsize(dst) > 0:
                hechos.append({"name": nombre, "ya": True, "size": os.path.getsize(dst)})
                return
            os.makedirs(os.path.dirname(dst), exist_ok=True)
            tmp = dst + ".part"
            ult = ""
            for _ in range(8):
                ya = os.path.getsize(tmp) if os.path.isfile(tmp) else 0
                cab = {"Range": "bytes=%d-" % ya, "User-Agent": "calima"}
                if os.environ.get("HF_TOKEN"):      # repos con acceso restringido: el permiso es de la cuenta del artista, puesto por él en RunPod
                    cab["Authorization"] = "Bearer " + os.environ["HF_TOKEN"].strip()
                req = urllib.request.Request(url, headers=cab)
                try:
                    with urllib.request.urlopen(req, timeout=60) as r, open(tmp, "ab" if r.status == 206 else "wb") as fh:
                        cr = re.search(r"/(\d+)$", r.headers.get("Content-Range") or "")
                        total[0] = int(cr.group(1)) if cr else (int(r.headers.get("Content-Length") or 0) if r.status == 200 else total[0])
                        shutil.copyfileobj(r, fh, 8 << 20)
                    break
                except urllib.error.HTTPError as exc:
                    if exc.code == 416:
                        break
                    if exc.code in (401, 403):
                        raise RuntimeError("Hugging Face pide permiso para este modelo: falta aceptar su licencia o poner HF_TOKEN")
                    time.sleep(3)
                except Exception as exc:
                    ult = str(exc)
                    if getattr(exc, "errno", None) in (28, 122):      # sin sitio en el volumen: reintentar no arregla nada
                        raise RuntimeError("el volumen está lleno: hay que ampliarlo o borrar modelos")
                    time.sleep(3)
            else:
                raise RuntimeError("no pude terminar la descarga" + (": " + ult[:80] if ult else ""))
            if total[0] and os.path.getsize(tmp) != total[0]:      # no pesa lo que dice el servidor: está roto, no se da por bueno
                os.remove(tmp)
                raise RuntimeError("la descarga quedó incompleta o dañada; vuelve a lanzarla")
            os.replace(tmp, dst)
            hechos.append({"name": nombre, "size": os.path.getsize(dst)})
        except Exception as exc:
            fallos.append({"name": nombre, "error": str(exc)[:160]})
    for it in (inp.get("files") or [])[:12]:
        url, carpeta = str(it.get("url") or ""), str(it.get("dir") or "")
        if not (re.match(r"^https://huggingface\.co/(Comfy-Org|Kijai|Lightricks|lightx2v|Baberg|DigitalByte|SOLRICKS|CQdesign|LiconStudio|yuvraj108c|joyfox|elix3r|Cseti|stabilityai|Danrisi|rzgar|tori29umai|perpetual3x|AI-Porn|beycanai|ChrisColeTech|artificialguybr|neonforestmist|prithivMLmods|renderartist|flymy-ai|kabachuha|OmerHagage|damnthatai|svntax-dev|nerijs|strkyyy|tianweiy|Kim2091|Phips|fal)/[\w.\-]+/resolve/main/[\w.\-/%]+\.safetensors$", url)
                or re.match(r"^https://huggingface\.co/buckets/tamarmelian/[\w.\-]+/resolve/[\w.\-/]+\.safetensors$", url)) or carpeta not in _CARPETAS:
            fallos.append({"name": url[-60:], "error": "origen o carpeta no permitidos"})
            continue
        h = threading.Thread(target=baja, args=(url, carpeta, bool(it.get("rehacer")), str(it.get("as") or "")), daemon=True)
        h.start()
        hilos.append(h)
    for h in hilos:
        h.join()
    libre = shutil.disk_usage(COMFY).free
    return {"hechos": hechos, "fallos": fallos, "seconds": round(time.time() - t0, 1), "libre_gb": round(libre / 1e9, 1)}


def op_copiar(inp):
    """Copia un archivo de un proyecto a otro (la canción, una referencia) sin volver a subirlo."""
    src = _pfile(inp["de"], inp["name"])
    if not os.path.isfile(src):
        return {"error": "missing", "detail": {"message": "Ese archivo no está en el proyecto de origen"}}
    dst = _pfile(inp["pid"], inp.get("as") or inp["name"])
    shutil.copyfile(src, dst)
    return {"name": os.path.basename(dst), "size": os.path.getsize(dst)}


def _hoja_ref(pid, refs, w=768, h=448, salida="ingredientes.jpg"):
    """Hoja de referencia para el LoRA Ingredients de LTX: fondo negro, sin texto, y por cada personaje un primer plano de la cara y la imagen entera."""
    from PIL import Image, ImageOps
    refs = [r for r in refs if os.path.isfile(_pfile(pid, r))][:3]
    if not refs:
        return None
    hoja = Image.new("RGB", (w, h), (0, 0, 0))
    vertical = h > w
    n = len(refs)
    m = 8
    for k, r in enumerate(refs):
        im = ImageOps.exif_transpose(Image.open(_pfile(pid, r))).convert("RGB")
        if vertical:                                # una franja horizontal por personaje
            x0, y0, cw, ch = 0, k * h // n, w, h // n
        else:                                       # una franja vertical por personaje
            x0, y0, cw, ch = k * w // n, 0, w // n, h
        lado = min(im.width, int(im.height * 0.62))
        cara = im.crop(((im.width - lado) // 2, 0, (im.width + lado) // 2, lado))
        if (cw >= ch) or n == 1:                    # cara a un lado y cuerpo al otro
            a = (cw * 45 // 100 - m * 2, ch - m * 2)
            b = (cw - a[0] - m * 3, ch - m * 2)
            pa, pb = (x0 + m, y0 + m), (x0 + a[0] + m * 2, y0 + m)
        else:                                       # cara arriba y cuerpo abajo
            a = (cw - m * 2, ch * 45 // 100 - m * 2)
            b = (cw - m * 2, ch - a[1] - m * 3)
            pa, pb = (x0 + m, y0 + m), (x0 + m, y0 + a[1] + m * 2)
        for trozo, caja, pos in ((cara, a, pa), (im, b, pb)):
            t = ImageOps.contain(trozo, caja, Image.LANCZOS)
            hoja.paste(t, (pos[0] + (caja[0] - t.width) // 2, pos[1] + (caja[1] - t.height) // 2))
    out = _pfile(pid, salida)
    hoja.save(out, "JPEG", quality=93)
    return salida


def op_hoja_ref(inp):
    name = _hoja_ref(inp["pid"], [_safe(x) for x in (inp.get("refs") or [])], int(inp.get("w") or 768), int(inp.get("h") or 448), _safe(inp.get("out") or "ingredientes.jpg"))
    if not name:
        return {"error": "missing", "detail": {"message": "No hay imágenes de referencia en el proyecto"}}
    with open(_pfile(inp["pid"], name), "rb") as fh:
        return {"name": name, "data": base64.b64encode(fh.read()).decode("ascii")}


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


def op_unir(inp):
    """Une los vídeos finales de varios proyectos (capítulos de una serie, actos de una película) en uno solo, con su sonido, al tamaño del primero."""
    items = [x for x in (inp.get("items") or []) if isinstance(x, dict) and x.get("pid")][:24]
    srcs = [_pfile(x["pid"], _safe(x.get("name") or "final.mp4")) for x in items]
    srcs = [p for p in srcs if os.path.isfile(p) and os.path.getsize(p) > 0]
    if len(srcs) < 2:
        return {"error": "invalid", "detail": {"message": "Hacen falta al menos dos partes ya montadas para unirlas."}}
    pr = subprocess.run([_ffmpeg(), "-i", srcs[0]], capture_output=True, text=True)
    m = re.search(r"Video:.*?(\d{3,4})x(\d{3,4})", pr.stderr or "")
    w, h = (int(m.group(1)), int(m.group(2))) if m else (1280, 720)
    w, h = w - w % 2, h - h % 2
    con_audio = ["Audio:" in (subprocess.run([_ffmpeg(), "-i", p], capture_output=True, text=True).stderr or "") for p in srcs]
    cmd = [_ffmpeg(), "-y", "-loglevel", "error"]
    for p in srcs:
        cmd += ["-i", p]
    fc = []
    for k in range(len(srcs)):
        fc.append("[%d:v]scale=%d:%d:force_original_aspect_ratio=decrease,pad=%d:%d:(ow-iw)/2:(oh-ih)/2,setsar=1,fps=24,format=yuv420p[v%d]" % (k, w, h, w, h, k))
        if con_audio[k]:
            fc.append("[%d:a]aresample=48000,aformat=channel_layouts=stereo[a%d]" % (k, k))
    for k in [k for k in range(len(srcs)) if not con_audio[k]]:      # una parte muda lleva silencio de su misma duración: así no descuadra el sonido de las demás
        d = re.search(r"Duration: (\d+):(\d+):([\d.]+)", subprocess.run([_ffmpeg(), "-i", srcs[k]], capture_output=True, text=True).stderr or "")
        dur = (int(d.group(1)) * 3600 + int(d.group(2)) * 60 + float(d.group(3))) if d else 5.0
        fc.append("anullsrc=r=48000:cl=stereo,atrim=0:%.3f[a%d]" % (dur, k))
    fc.append("".join("[v%d][a%d]" % (k, k) for k in range(len(srcs))) + "concat=n=%d:v=1:a=1[v][a]" % len(srcs))
    pid = _safe(inp.get("pid") or items[0]["pid"])
    out = _pfile(pid, _safe(inp.get("out") or "unido.mp4"))
    cmd += ["-filter_complex", ";".join(fc), "-map", "[v]", "-map", "[a]", "-c:v", "libx264", "-preset", "medium", "-crf", "18", "-c:a", "aac", "-b:a", "192k", "-movflags", "+faststart", out + ".tmp.mp4"]
    res = subprocess.run(cmd, capture_output=True, text=True, timeout=3000)
    if res.returncode != 0 or not os.path.isfile(out + ".tmp.mp4"):
        return {"error": "execution", "detail": {"message": "No pude unir las partes: " + (res.stderr or "")[-300:]}}
    os.replace(out + ".tmp.mp4", out)
    return {"name": os.path.basename(out), "pid": pid, "size": os.path.getsize(out), "partes": len(srcs)}


def op_muestras(inp):
    """Miniaturas reales de cada estilo para la interfaz: una imagen pequeña por estilo, todas con la misma escena, juntas en una sola hoja.
    Sin `items` devuelve la hoja ya hecha; con `items` [{key, prompt}] genera las que falten (se puede relanzar: sigue donde lo dejó)."""
    import glob
    import math
    carpeta = os.path.join(os.path.dirname(_pfile("_app", "x")), "estilos")
    os.makedirs(carpeta, exist_ok=True)
    t0, fallos, faltan = time.time(), [], 0
    items = [x for x in (inp.get("items") or []) if isinstance(x, dict) and x.get("key") and x.get("prompt")][:150]
    if items and isinstance(inp.get("workflow"), dict):
        tpl = json.dumps(inp["workflow"])
        for n, it in enumerate(items):
            key = re.sub(r"[^a-z0-9]+", "-", str(it["key"]).lower()).strip("-")
            dst = os.path.join(carpeta, key + ".jpg")
            if os.path.isfile(dst) and not inp.get("rehacer"):
                continue
            if time.time() - t0 > float(inp.get("budget", 780)):
                faltan += 1
                continue
            wf = json.loads(tpl.replace("CALIMA_IMG", json.dumps(str(it["prompt"]))[1:-1]).replace('"CALIMA_SEED"', str(int(inp.get("seed", 7)))))
            mas = [x for x in (it.get("loras") or []) if isinstance(x, dict) and x.get("lora")][:4] or ([{"lora": it["lora"], "fuerza": it.get("fuerza")}] if it.get("lora") else [])
            base = next((k for k, n in wf.items() if n.get("class_type") == "LoraLoaderModelOnly"), None) or next((k for k, n in wf.items() if n.get("class_type") == "UNETLoader"), None)
            for j, x in enumerate(mas):              # los LoRA de ese estilo (o de la mezcla), uno encima de otro
                nid = "es%d" % j
                for n in wf.values():
                    for k2, v in list(n.get("inputs", {}).items()):
                        if isinstance(v, list) and len(v) == 2 and v[0] == base and v[1] == 0:
                            n["inputs"][k2] = [nid, 0]
                wf[nid] = {"class_type": "LoraLoaderModelOnly", "inputs": {"model": [base, 0], "lora_name": str(x["lora"]), "strength_model": float(x.get("fuerza") or 0.85)}}
                base = nid
            out = run_prompt({"workflow": wf, "timeout": 300})
            img = next((x for x in (out.get("images") or []) if str(x.get("mime", "")).startswith("image/")), None)
            if not img:
                fallos.append(key)
                continue
            tmp = dst + ".src"
            with open(tmp, "wb") as f:
                f.write(base64.b64decode(img["data"]))
            subprocess.run([_ffmpeg(), "-y", "-loglevel", "error", "-i", tmp, "-vf", "scale=128:128:force_original_aspect_ratio=increase,crop=128:128", "-q:v", "4", dst], capture_output=True)
            os.remove(tmp)
    files = sorted(glob.glob(os.path.join(carpeta, "*.jpg")))
    files = [f for f in files if os.path.basename(f) != "hoja.jpg"]
    if not files:
        return {"keys": [], "fallos": fallos, "faltan": faltan}
    cols = 10
    rows = int(math.ceil(len(files) / float(cols)))
    hoja = os.path.join(carpeta, "hoja.jpg")
    lista = os.path.join(carpeta, "lista.txt")
    with open(lista, "w") as f:
        f.write("".join("file '%s'\nduration 1\n" % p for p in files))
    res = subprocess.run([_ffmpeg(), "-y", "-loglevel", "error", "-f", "concat", "-safe", "0", "-i", lista, "-vf", "fps=1,tile=%dx%d" % (cols, rows), "-frames:v", "1", "-q:v", "5", hoja], capture_output=True, text=True)
    if res.returncode != 0 or not os.path.isfile(hoja):
        return {"error": "execution", "detail": {"message": "No pude montar la hoja de miniaturas: " + (res.stderr or "")[-200:]}}
    out = {"keys": [os.path.basename(p)[:-4] for p in files], "cols": cols, "lado": 128, "bytes": os.path.getsize(hoja), "fallos": fallos, "faltan": faltan}
    if not inp.get("sin_hoja"):
        with open(hoja, "rb") as f:
            out["sheet"] = base64.b64encode(f.read()).decode("ascii")
    return out


def _docx_texto(raw):
    """Texto de un .docx (Word): cada párrafo en su línea."""
    import zipfile
    from xml.etree import ElementTree as ET
    w = "{http://schemas.openxmlformats.org/wordprocessingml/2006/main}"
    with zipfile.ZipFile(io.BytesIO(raw)) as z:
        xml = z.read("word/document.xml")
    lineas = []
    for par in ET.fromstring(xml).iter(w + "p"):
        trozos = []
        for nodo in par.iter():
            if nodo.tag == w + "t" and nodo.text:
                trozos.append(nodo.text)
            elif nodo.tag in (w + "tab",):
                trozos.append("\t")
            elif nodo.tag in (w + "br", w + "cr"):
                trozos.append("\n")
        lineas.append("".join(trozos))
    return "\n".join(lineas)


def _fdx_texto(raw):
    """Texto de un guion de Final Draft (.fdx), con el formato de guion de siempre: encabezados y personajes en mayúsculas."""
    from xml.etree import ElementTree as ET
    raiz = ET.fromstring(raw)
    out = []
    for par in raiz.iter("Paragraph"):
        tipo = par.get("Type") or ""
        txt = "".join(t.text or "" for t in par.iter("Text")).strip()
        if not txt:
            continue
        if tipo in ("Scene Heading", "Character", "Transition", "Shot"):
            out.append(("\n" if tipo == "Scene Heading" else "") + txt.upper())
        elif tipo == "Parenthetical":
            out.append(txt if txt.startswith("(") else "(%s)" % txt)
        else:
            out.append(txt)
    return "\n".join(out)


def _pdf_texto(path):
    """Texto de un PDF. Usa pypdf (se instala en pylibs del volumen la primera vez) y, si no, pdftotext."""
    libs = os.path.join(_AQUI, "pylibs")
    if libs not in sys.path:
        sys.path.append(libs)
    try:
        try:
            import pypdf
        except ImportError:
            subprocess.run([sys.executable, "-m", "pip", "install", "-q", "--disable-pip-version-check", "--target", libs, "pypdf"], capture_output=True, timeout=240)
            import importlib
            importlib.invalidate_caches()
            import pypdf
        lector = pypdf.PdfReader(path)
        txt = "\n".join((pg.extract_text() or "") for pg in lector.pages[:400])
        if txt.strip():
            return txt
    except Exception as exc:
        print("[calima] pypdf no pudo con el PDF:", exc)
    if shutil.which("pdftotext"):
        r = subprocess.run(["pdftotext", "-layout", path, "-"], capture_output=True, text=True, timeout=120)
        if r.returncode == 0:
            return r.stdout
    return ""


def op_leer_guion(inp):
    """El texto de un guion que sube el artista (PDF, Word, Final Draft, Fountain o texto) para adaptarlo a serie, película o short."""
    import tempfile
    nombre = os.path.basename(str(inp.get("name") or "guion.txt"))
    ext = os.path.splitext(nombre)[1].lower()
    raw = base64.b64decode(inp.get("data") or "") if inp.get("data") else open(_pfile(inp["pid"], nombre), "rb").read()
    if not raw:
        return {"error": "bad", "detail": {"message": "El archivo del guion llegó vacío"}}
    if ext == ".pdf":
        with tempfile.NamedTemporaryFile(suffix=".pdf", delete=False) as fh:
            fh.write(raw)
        try:
            texto = _pdf_texto(fh.name)
        finally:
            os.remove(fh.name)
        if not texto.strip():
            return {"error": "bad", "detail": {"message": "Ese PDF no tiene texto (¿es un escaneo?). Expórtalo de nuevo como texto o súbelo en Word."}}
    elif ext == ".docx":
        texto = _docx_texto(raw)
    elif ext == ".fdx":
        texto = _fdx_texto(raw)
    else:
        try:
            texto = raw.decode("utf-8")
        except UnicodeDecodeError:
            texto = raw.decode("latin-1")
    texto = re.sub(r"[ \t]+\n", "\n", texto.replace("\r\n", "\n").replace("\r", "\n").replace("\u00a0", " "))
    texto = re.sub(r"\n{3,}", "\n\n", texto).strip()
    return {"texto": texto[:400000], "chars": len(texto), "formato": ext.lstrip(".") or "txt"}


OPS = {"diag": op_diag, "fluido": op_fluido, "subtitula": op_subtitula, "vertical": op_vertical, "parecido": op_parecido, "leer_guion": op_leer_guion, "muestras": op_muestras, "unir": op_unir, "copiar": op_copiar, "bajar": op_bajar, "voz": op_voz, "portada": op_portada, "dictar": op_dictar, "buscar": op_buscar, "proyectos": op_proyectos, "estado": op_estado, "nodo": op_nodo, "nodos": op_nodos, "hoja_ref": op_hoja_ref, "modelos": op_modelos, "put": op_put, "get": op_get, "ls": op_ls, "rm": op_rm, "montar": op_montar, "letra": op_letra, "alfa": op_alfa, "minis": op_minis, "mejora": op_mejora}


_viejo = {"t": 0.0, "si": False}
try:                                            # el código con el que nació este proceso (el archivo del volumen puede cambiar después)
    with open(os.path.abspath(__file__), "rb") as _fh:
        _MIO = _fh.read()
except Exception:
    _MIO = b""


def _caducado():
    """¿Hay un manejador más nuevo publicado? RunPod a veces despierta trabajadores congelados con el código antiguo: si pasa, este se retira al acabar el trabajo."""
    if not _viejo.get("fiable") or _viejo["si"] or time.time() - _viejo["t"] < 90:
        return _viejo["si"]
    _viejo["t"] = time.time()
    try:
        with urllib.request.urlopen("https://raw.githubusercontent.com/tamarmelian/calima/main/serverless/handler.py?%d" % int(time.time()), timeout=8) as r:
            nuevo = r.read()
        _viejo["si"] = bool(_MIO) and len(nuevo) > 50000 and b"def handler" in nuevo and nuevo != _MIO
    except Exception:
        pass
    return _viejo["si"]


def _comfy_vivo():
    """ComfyUI puede morirse (falta de memoria, un nodo que revienta): si no responde se vuelve a arrancar antes de dar el trabajo por perdido."""
    global _proc
    try:
        if _proc is not None and _proc.poll() is None:
            rq("/system_stats", timeout=4)
            return True
    except Exception:
        pass
    try:
        if _proc is not None and _proc.poll() is None:
            _proc.kill()
            _proc.wait(timeout=20)
    except Exception:
        pass
    try:
        print("[calima] ComfyUI no responde: se reinicia")
        start_comfy()
        return True
    except Exception as exc:
        print("[calima] no se pudo reiniciar ComfyUI:", exc)
        return False


_RELOJ = {"boot": time.time(), "fin": None}
_VOL = {}


def _vol_gb():
    """Lo que ocupa el volumen de modelos (GB): RunPod lo cobra cada día. Se mide una vez por trabajador, en segundo plano."""
    if "t" not in _VOL:
        _VOL["t"] = time.time()

        def mide():
            try:
                r = subprocess.run(["du", "-s", "-B1G", "/runpod-volume"], capture_output=True, text=True, timeout=900)
                _VOL["gb"] = int(r.stdout.split()[0])
            except Exception:
                pass
        import threading
        threading.Thread(target=mide, daemon=True).start()
    return _VOL.get("gb")


def handler(job):
    vivo = _comfy_vivo()
    out = _handler(job)
    if isinstance(out, dict) and "gpu" not in out:
        try:
            out["gpu"] = _gpu_nombre()
        except Exception:
            pass
    if isinstance(out, dict):     # lo que RunPod cobra de este trabajador por este trabajo: desde que acabó el anterior (o desde que arrancó)
        ahora = time.time()
        out["facturable"] = round(ahora - (_RELOJ["fin"] or _RELOJ["boot"]), 1)
        out["primero"] = _RELOJ["fin"] is None
        _RELOJ["fin"] = ahora
        if _vol_gb():
            out["volumen_gb"] = _vol_gb()
    if not vivo and isinstance(out, dict):        # este trabajador no levanta: que RunPod lo retire y el siguiente trabajo caiga en otro
        out["refresh_worker"] = True
        return out
    try:
        if isinstance(out, dict) and _caducado():
            out["refresh_worker"] = True
    except Exception:
        pass
    return out


def _handler(job):
    global _ADULTOS, _LIBRE
    inp = job.get("input") or {}
    op = inp.get("op", "prompt")
    _ADULTOS = bool(inp.pop("_adultos", False))          # apagado salvo que la app diga lo contrario (Ajustes → Contenido adulto)
    nube = inp.pop("nube", None)                          # cerebro en la nube del artista; con contenido adulto, siempre el local
    _NUBE[0] = nube if isinstance(nube, dict) and not _ADULTOS else None
    _LIBRE = _LIBRE_ADULTO if _ADULTOS else _LIBRE_TODOS
    try:
        _archiva(inp.pop("_opiniones", None))
    except Exception:
        pass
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
            return {"info": info, "stats": rq("/system_stats"), "loras": loras, "v": 53, "voces": os.path.isdir(os.path.join(os.path.dirname(os.path.abspath(__file__)), "pylibs", "demucs"))}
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
        if op == "entrena":
            def avisa(data):
                try:
                    import runpod
                    runpod.serverless.progress_update(job, data)
                except Exception:
                    pass
            return op_entrena(inp, avisa)
        if op == "podcast":
            def avisa(data):
                try:
                    import runpod
                    runpod.serverless.progress_update(job, data)
                except Exception:
                    pass
            return op_podcast(inp, avisa)
        if op in OPS:
            return OPS[op](inp)
        return {"error": "invalid", "detail": {"message": f"Operación desconocida: {op}"}}
    except Exception as exc:
        return {"error": "worker", "detail": {"message": str(exc)[:500]}}


if __name__ == "__main__":
    try:                                        # solo se vigila si al nacer el código coincide con el publicado (si no, la comparación no es de fiar)
        with urllib.request.urlopen("https://raw.githubusercontent.com/tamarmelian/calima/main/serverless/handler.py?%d" % int(time.time()), timeout=8) as _r:
            _viejo["fiable"] = bool(_MIO) and _r.read() == _MIO
        _viejo["t"] = time.time()
    except Exception:
        pass
    start_comfy()
    # El SDK de RunPod vive en el volumen (calima_sls/lib) para no reinstalarlo en cada arranque.
    sys.path.insert(0, os.path.join(os.path.dirname(os.path.abspath(__file__)), "lib"))
    if os.environ.get("CALIMA_LOCAL_TEST"):
        print(json.dumps(handler(json.loads(os.environ["CALIMA_LOCAL_TEST"])))[:600])
    else:
        import runpod
        runpod.serverless.start({"handler": handler})
