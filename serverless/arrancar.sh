#!/bin/bash
# Calima serverless: lo ejecuta cada trabajador de RunPod al nacer.
# Todo vive en el volumen (/runpod-volume): ComfyUI, modelos y este manejador.
export PIP_CACHE_DIR=/runpod-volume/pip_cache
cd /runpod-volume/ComfyUI || { echo "No encuentro /runpod-volume/ComfyUI"; exit 1; }
python -c "import tqdm, aiohttp, av, comfy_kitchen" 2>/dev/null || pip install -q -r requirements.txt
exec python -u /runpod-volume/calima_sls/handler.py
