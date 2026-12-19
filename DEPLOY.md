# Deploy SPONSURF on one NVIDIA L4

Use a fresh EU Linux VM with one NVIDIA L4, Ubuntu 24.04 x86-64, a static public IPv4 address and persistent storage. Start with 8 vCPUs, 32 GB RAM and 100 GB disk. These are sizing estimates. Measure actual load before admitting clients.

| Host | Access | Services |
| --- | --- | --- |
| demo.sponsurf.ro | Public, read-only application and public relay | `demo` runs the API and capture threads together, with `demo-postgres` and `mediamtx` |
| pilot.sponsurf.ro | Login required, five live slots per default tenant | `api` handles login, media and health. `stream-worker` owns the live application, MJPEG, tracking and WebSockets. Both use `postgres` |

Caddy serves the compiled SPA and proxies both hosts. Each site has separate data volumes and a separate Docker network. Both capture processes share GPU 0. Keep one replica of each service. Multiple capture owners would double-count events. Only the demo uses the public MediaMTX relay. Pilot cameras use authenticated MJPEG unless a separate private player is configured.

## 1. Prepare the VM and DNS

1. Select an image with an NVIDIA driver compatible with CUDA 12.6. Verify `uname -m` reports `x86_64` and `nvidia-smi` shows the L4. If needed, install the provider's recommended Linux GPU driver and reboot.
2. Point both hostnames' DNS A records at the VM. Remove stale AAAA records unless IPv6 reaches this machine. Use DNS-only records for initial testing.
3. At the cloud firewall allow TCP 80/443 for HTTP and HTTPS, UDP 443 for HTTP/3 and UDP 8189 for WebRTC. Restrict SSH to operator addresses. Keep 5432, 8000, 8554, 8888 and 8889 closed externally. Allow outbound HTTPS and the intended camera destinations. Block access to VM metadata and unrelated private networks from containers.
4. Keep ports 80 and 443 free. [Caddy automatic HTTPS](https://caddyserver.com/docs/automatic-https) handles certificate issuance, renewal and redirects. Preserve the `caddy-data` volume.

## 2. Install Docker and GPU support

Install [Docker Engine and the Compose plugin for Ubuntu](https://docs.docker.com/engine/install/ubuntu/) and the [NVIDIA Container Toolkit](https://docs.nvidia.com/datacenter/cloud-native/container-toolkit/latest/install-guide.html) using their signed package repositories. Use the rootful Docker service. On a fresh VM with the repositories configured, run

```bash
sudo apt-get update
sudo apt-get install -y git curl jq openssl docker-ce docker-ce-cli containerd.io docker-buildx-plugin docker-compose-plugin nvidia-container-toolkit
sudo nvidia-ctk runtime configure --runtime=docker
sudo systemctl restart docker
sudo docker compose version
sudo docker run --rm --gpus all nvidia/cuda:12.6.3-cudnn-runtime-ubuntu24.04 nvidia-smi
```

Stop if the last command cannot see the GPU. The image pairs CUDA 12 with cuDNN 9 and [ONNX Runtime GPU](https://onnxruntime.ai/docs/execution-providers/CUDA-ExecutionProvider.html). An installed provider alone does not establish that inference uses it. Both GPU processes check the detector session at startup.

## 3. Check out the release and configure secrets

Use the reviewed release commit. For a pre-merge VM test, use `infra/gpu-deploy` instead of `main`.

```bash
git clone --branch main https://github.com/StefanPoe/hackstage.git
cd hackstage
git rev-parse HEAD
umask 077
cp -n .env.prod.example .env.prod
chmod 600 .env.prod
```

Edit `.env.prod` locally. Keep it out of Git and logs. Generate **three independent values** with `openssl rand -hex 32` for `POSTGRES_PASSWORD`, `DEMO_POSTGRES_PASSWORD` and `SPONSURF_JWT_SECRET`. Hex passwords can be embedded in the database URLs without escaping.

- Set `WEBRTC_HOST` to the VM's public IPv4 address.
- Set `SPONSURF_ADMIN_EMAIL` and `SPONSURF_ADMIN_PASSWORD` for first boot. Use a unique random password. To bootstrap a sponsor, supply all three sponsor fields, including the intended brand ID. A missing brand will be created. Leave all three blank to skip.
- Leave `SPONSURF_MAX_CAMERAS=5` for the pilot. Set optional notification destinations only for the pilot. Use single quotes for Compose values containing literal dollar signs.
- The image contains `yolo11n.onnx`. To use another supported detector, mount its ONNX file read-only under `/app/data/models/` in both GPU services and set `SPONSURF_DETECTOR_MODEL` to its filename. Check logs for fallback warnings.
  - **5-Camera Pilot (`rtdetr-l-960.onnx`):** On a single L4 GPU, you can export Apache-2.0 RT-DETR-L at `960×960` for sharper dense-stand detection (`python -c "from ultralytics import RTDETR; RTDETR('rtdetr-l.pt').export(format='onnx', imgsz=960, opset=17)" && mv rtdetr-l.onnx rtdetr-l-960.onnx`), mount it under `/app/data/models/rtdetr-l-960.onnx`, and set `SPONSURF_DETECTOR_MODEL=rtdetr-l-960.onnx`.
- Leave `DEMO_CAMERA_SOURCE=publisher` for RTSP push, or use a permitted public RTSP or HLS upstream reachable from the relay. The application never needs the upstream password when using the relay path.

## 4. Build and start

Run from the checkout. Define the function again in each new shell. The production file is independent of the development Compose file.

```bash
stack() { sudo docker compose --env-file .env.prod -f docker-compose.prod.yml "$@"; }
stack config -q
stack pull postgres demo-postgres mediamtx
stack build --pull api caddy
stack up -d --no-build --pull never --wait --wait-timeout 240
stack ps
stack logs --tail 60 caddy stream-worker demo
```

The API build also supplies the worker and demo image. The frontend build produces Caddy with static files baked in. No Node server is needed at runtime. Use `config -q` because full Compose output includes expanded secrets.

## 5. Check the deployment

```bash
curl -fsS https://demo.sponsurf.ro/api/health | jq .status
curl -fsS https://pilot.sponsurf.ro/api/health | jq .status
curl -sS -o /dev/null -w '%{http_code}\n' https://pilot.sponsurf.ro/api/cv/sources/quota
curl -sS -o /dev/null -w '%{http_code}\n' -X POST https://demo.sponsurf.ro/api/cv/sources
stack exec -T stream-worker python -c 'from cv_engine.people import _get_onnx_detector; print(_get_onnx_detector()._ensure_session().get_providers())'
nvidia-smi
```

Expect two `ok` responses, then HTTP 401 and 403 respectively. The first detector provider must be `CUDAExecutionProvider`. Sign in as the pilot organizer over HTTPS. Confirm the five-slot quota, a working live connection in the browser, and a camera preview. Check that the sponsor account sees only its assigned brand. Native media and WebSockets use a secure host-only cookie. JSON API calls use bearer tokens.

After successful login remove the bootstrap emails, passwords and sponsor ID from `.env.prod`, then run `stack up -d --no-build --pull never --wait`. Stored accounts persist. Changing seed passwords in the file does not reset existing users. PostgreSQL passwords also persist after initialization.

## 6. Connect the public demo

Use only feeds cleared for public viewing. Demo source metadata and media are public. Never put private credentials, client feeds or sensitive labels there. Do not expose the demo container directly. For a pull source configured above, verify the player at `https://demo.sponsurf.ro/webrtc/camera/` and the HLS playlist at `https://demo.sponsurf.ro/hls/camera/index.m3u8`. For push, publish compatible H.264 over RTSP/TCP to `rtsp://127.0.0.1:8554/camera` from the VM. Use an SSH tunnel for a remote publisher. The relay preserves the input codec and rate. Caddy rewrites [MediaMTX subfolder redirects](https://mediamtx.org/docs/features/expose-the-server-in-a-subfolder) for both players.

Create a source from the VM once the relay is live. This uses the private admin interface inside the demo container. Public writes are denied.

```bash
stack exec -T demo python - <<'PY'
import httpx
payload = dict(name="Public camera", source_type="cctv", role="stand", state="live",
               url="rtsp://mediamtx:8554/camera",
               webrtc_url="https://demo.sponsurf.ro/webrtc/camera/")
r = httpx.post("http://127.0.0.1:8000/api/cv/sources", json=payload)
print(r.raise_for_status().json()["id"])
PY
```

Check WebRTC from another network, then check the annotated MJPEG endpoint at `/api/cv/sources/{id}/stream`. For a pilot camera use the authenticated pilot UI and a camera URL reachable from the VM. The pilot network deliberately has no public relay.

## 7. Maintain and recover

- Monitor `stack ps`, `stack logs --tail 100`, `sudo docker stats`, `nvidia-smi` and `df -h`. If Caddy fails to issue a certificate, verify both DNS records and inbound TCP 80/443. If WebRTC connects without video, verify UDP 8189, the announced public IP and the source codec.
- Before an upgrade record the running Git SHA and image IDs. Back up both databases using the commands below. Also snapshot the persistent disk with services stopped for a consistent copy of media, Caddy state and database volumes. Store encrypted backups and the environment file separately from the VM.
- To upgrade, check out the next reviewed commit and repeat steps 4 and 5. To roll back, check out the previous SHA and rebuild. If schema changes are incompatible, restore the matching pre-upgrade snapshot first. Avoid `down -v` because it removes named volumes.

```bash
umask 077
backup=$(mktemp -d "$HOME/sponsurf-backup.XXXXXXXX")
for db in postgres demo-postgres; do
  stack exec -T "$db" pg_dump -U sponsurf -d sponsurf -Fc > "$backup/$db.dump" || exit 1
  stack exec -T "$db" pg_restore -l < "$backup/$db.dump" > /dev/null || exit 1
done
```

## 8. Task 7.1 pre-launch burn-in

Use a staging L4 running the release images and five approved test feeds, including both camera roles. Confirm the CUDA provider as in step 5. Keep the public demo workload representative of launch. Use synthetic subjects for evidence checks.

1. Record the commit, image IDs, driver version and start time. Open the dashboard and one MJPEG preview. Save the following measurements every five minutes for at least 12 hours. The commands collect resource counts without capturing frames, request headers or stream URLs.

   ```bash
   umask 077
   samples=$(mktemp "$HOME/sponsurf-burn-in.XXXXXXXX")
   for sample in $(seq 0 144); do
     {
       date -u
       nvidia-smi --query-gpu=memory.used,utilization.gpu --format=csv,noheader
       sudo docker stats --no-stream --format '{{.Name}} {{.MemUsage}} {{.PIDs}}'
       stack exec -T stream-worker python -c 'from pathlib import Path
   for proc in Path("/proc").glob("[0-9]*"):
       try:
           print(proc.name, (proc/"comm").read_text().strip(), "fds", len(list((proc/"fd").iterdir())), "threads", len(list((proc/"task").iterdir())))
       except (FileNotFoundError, PermissionError):
           continue'
     } >> "$samples" 2>&1
     if [ "$sample" -lt 144 ]; then sleep 300; fi
   done
   ```

2. Interrupt and restore a test feed, rapidly pause and resume a second camera, and close the preview. Check that offline previews clear, processing resumes once per camera, and worker thread and descriptor counts return to baseline. Compare host and GPU memory after warm-up and after each reconnect. Investigate sustained growth, restarts or stalled frame counters before launch.
3. At the eight-hour JWT expiry, confirm the original event and video subscriptions close. Sign in again and check organizer and sponsor access separately. Export CSV and PDF for a test sponsor and verify the brand, totals and redacted images. With privacy enabled, saved evidence uses full-frame redaction plus detected head masks. Unreadable proof images should appear as unavailable.
4. Save the elapsed time, resource ranges, disconnect and recovery times, failures and report review result in the release record. Keep the hardware check open until the live run is complete.
