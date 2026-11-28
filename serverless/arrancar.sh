#!/bin/bash
# Calima serverless: lo ejecuta cada trabajador de RunPod al nacer.
# Todo vive en el volumen (/runpod-volume): ComfyUI, modelos y este manejador.
export PIP_CACHE_DIR=/runpod-volume/pip_cache
S=/runpod-volume/calima_sls
# Se pone al día solo desde el repositorio de la app: publicar ahí basta para desplegar.
if wget -q -T 15 -O $S/handler.new "https://raw.githubusercontent.com/tamarmelian/calima/main/serverless/handler.py?$(date +%s)" \
   && python -m py_compile $S/handler.new && grep -q "def handler" $S/handler.new; then
  cmp -s $S/handler.new $S/handler.py || { cp $S/handler.py $S/handler.py.bak; mv $S/handler.new $S/handler.py; echo "Manejador actualizado"; }
fi
rm -f $S/handler.new
cd /runpod-volume/ComfyUI || { echo "No encuentro /runpod-volume/ComfyUI"; exit 1; }
python -c "import tqdm, aiohttp, av, comfy_kitchen" 2>/dev/null || pip install -q -r requirements.txt
exec python -u $S/handler.py
