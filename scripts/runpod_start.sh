#!/usr/bin/env bash
# One-command launcher for SPONSURF on a fresh RunPod CUDA 12 (L4 / RTX 4000 Ada) Pod.
set -euo pipefail

REPO_ROOT="$(cd "$(dirname "${BASH_SOURCE[0]}")/.." && pwd)"
cd "$REPO_ROOT"

echo "[1/6] Ensuring ffmpeg and Node.js 20+ are installed..."
need_apt_update=0
if ! command -v ffmpeg >/dev/null 2>&1; then
  need_apt_update=1
fi
node_major=0
if command -v node >/dev/null 2>&1; then
  node_major="$(node -v | sed -E 's/^v([0-9]+).*/\1/')"
fi
if [ "$node_major" -lt 18 ]; then
  need_apt_update=1
fi

if [ "$need_apt_update" -eq 1 ]; then
  export DEBIAN_FRONTEND=noninteractive
  apt-get update
  if ! command -v ffmpeg >/dev/null 2>&1; then
    apt-get install -y --no-install-recommends ffmpeg curl ca-certificates
  fi
  if [ "$node_major" -lt 18 ]; then
    apt-get remove -y libnode-dev libnode72 || true
    apt-get -f install -y || true
    curl -fsSL https://deb.nodesource.com/setup_20.x | bash -
    apt-get install -y nodejs
  fi
fi

echo "[2/6] Installing Python GPU dependencies (CUDA 12 ORT)..."
pip uninstall -y onnxruntime onnxruntime-gpu >/dev/null 2>&1 || true
grep -Ev '^(onnxruntime|onnxruntime-gpu)([>=<~!]|$)' backend/requirements.txt > /tmp/runpod-requirements.txt
pip install --no-cache-dir -r /tmp/runpod-requirements.txt "onnxruntime-gpu==1.20.2" yt-dlp ultralytics onnx

TORCH_CUDA_LIBS="$(python - <<'PY'
import glob, os, torch
p = os.path.dirname(torch.__file__)
paths = glob.glob(os.path.join(p, "..", "nvidia", "*", "lib")) + [os.path.join(p, "lib")]
print(":".join(d for d in paths if os.path.isdir(d)))
PY
)"
export LD_LIBRARY_PATH="${TORCH_CUDA_LIBS}${LD_LIBRARY_PATH:+:$LD_LIBRARY_PATH}"

echo "[3/6] Preparing RT-DETR-L (960px Pilot) ONNX model and verifying CUDAExecutionProvider..."
mkdir -p backend/data/models
if [ ! -f backend/data/models/rtdetr-l-960.onnx ]; then
  python -c "from ultralytics import RTDETR; RTDETR('rtdetr-l.pt').export(format='onnx', imgsz=960, opset=17)"
  mv rtdetr-l.onnx backend/data/models/rtdetr-l-960.onnx
fi

export SPONSURF_DETECTOR_MODEL="${SPONSURF_DETECTOR_MODEL:-rtdetr-l-960.onnx}"
PYTHONPATH="$REPO_ROOT/backend" python - <<'PY'
from cv_engine.people import _get_onnx_detector
providers = _get_onnx_detector()._ensure_session().get_providers()
print("Active ONNX providers:", providers)
assert "CUDAExecutionProvider" in providers, f"Expected CUDAExecutionProvider, got {providers}"
PY

echo "[4/6] Building frontend SPA..."
npm --prefix frontend install --no-audit --no-fund
npm --prefix frontend run build

echo "[5/6] Starting MediaMTX (RTSP :8554, HLS disabled to avoid :8888 Jupyter conflict)..."
if ! command -v mediamtx >/dev/null 2>&1; then
  python - <<'PY'
import io, json, tarfile, urllib.request
rel = json.loads(urllib.request.urlopen("https://api.github.com/repos/bluenviron/mediamtx/releases/latest").read())
url = next(a["browser_download_url"] for a in rel["assets"] if a["name"].endswith("linux_amd64.tar.gz"))
with tarfile.open(fileobj=io.BytesIO(urllib.request.urlopen(url).read()), mode="r:gz") as tf:
    tf.extract("mediamtx", "/usr/local/bin")
PY
  chmod +x /usr/local/bin/mediamtx
fi

pkill -f "mediamtx $REPO_ROOT/mediamtx.yml" >/dev/null 2>&1 || true
MTX_HLS=no nohup mediamtx "$REPO_ROOT/mediamtx.yml" >/tmp/mediamtx.log 2>&1 &
sleep 2

if [ "${SPONSURF_RUNPOD_SEED_RTSP:-1}" = "1" ]; then
  echo "[5b/6] Publishing demo RTSP test feeds to rtsp://127.0.0.1:8554/stand1..6 & stage1..."
  pkill -f "rtsp://127.0.0.1:8554/" >/dev/null 2>&1 || true
  for pair in \
    "stand1:coca_cola_stand_cctv.mp4" \
    "stand2:lidl_stand_cctv.mp4" \
    "stand3:banca_transilvania_stand_cctv.mp4" \
    "stand4:orange_stand_cctv.mp4" \
    "stand5:emag_stand_cctv.mp4" \
    "stand6:ursus_stand_cctv.mp4" \
    "stage1:main_stage_brands.mp4"; do
    IFS=: read -r slug file <<< "$pair"
    if [ -f "backend/data/demo_cctv/$file" ]; then
      nohup ffmpeg -re -stream_loop -1 -i "backend/data/demo_cctv/$file" \
        -c copy -f rtsp -rtsp_transport tcp "rtsp://127.0.0.1:8554/$slug" \
        >"/tmp/ff_${slug}.log" 2>&1 &
    fi
  done
fi

PORT="${SPONSURF_PORT:-8000}"
if [ -z "${SPONSURF_BROWSER_ORIGIN:-}" ] && [ -n "${RUNPOD_POD_ID:-}" ]; then
  export SPONSURF_BROWSER_ORIGIN="https://${RUNPOD_POD_ID}-${PORT}.proxy.runpod.net"
fi
echo "[6/6] Starting SPONSURF API on 0.0.0.0:${PORT} (model=${SPONSURF_DETECTOR_MODEL})..."
exec uvicorn main:app --app-dir backend --host 0.0.0.0 --port "$PORT"
