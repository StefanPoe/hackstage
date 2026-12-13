#!/usr/bin/env bash
set -euo pipefail

ROOT_DIR="$(cd "$(dirname "${BASH_SOURCE[0]}")" && pwd)"
cd "$ROOT_DIR"

if ! command -v python3 >/dev/null 2>&1; then
  echo "Error: python3 is required (Python 3.10+)." >&2
  exit 1
fi

if ! command -v npm >/dev/null 2>&1; then
  echo "Error: npm is required (Node.js 18+)." >&2
  exit 1
fi

if [ ! -d "backend/.venv" ]; then
  echo "Creating Python virtual environment in backend/.venv..."
  python3 -m venv backend/.venv
fi

if [ ! -f "backend/.venv/.deps_installed" ] || [ "backend/requirements.txt" -nt "backend/.venv/.deps_installed" ]; then
  echo "Installing backend dependencies..."
  backend/.venv/bin/python -m pip install --upgrade pip -q
  backend/.venv/bin/pip install -r backend/requirements.txt
  touch backend/.venv/.deps_installed
fi

if [ ! -d "frontend/node_modules" ]; then
  echo "Installing frontend dependencies..."
  npm --prefix frontend install
fi

BACKEND_PID=""
FRONTEND_PID=""

cleanup() {
  echo ""
  echo "Stopping SPONSURF..."
  if [ -n "$FRONTEND_PID" ] && kill -0 "$FRONTEND_PID" 2>/dev/null; then
    kill "$FRONTEND_PID" 2>/dev/null || true
  fi
  if [ -n "$BACKEND_PID" ] && kill -0 "$BACKEND_PID" 2>/dev/null; then
    kill "$BACKEND_PID" 2>/dev/null || true
  fi
  wait 2>/dev/null || true
}

trap cleanup INT TERM

echo "Starting SPONSURF..."
echo "  Frontend: http://127.0.0.1:5173"
echo "  Backend:  http://127.0.0.1:8000"

backend/.venv/bin/uvicorn main:app --app-dir backend --host 127.0.0.1 --port 8000 --reload &
BACKEND_PID=$!

npm --prefix frontend run dev -- --host 127.0.0.1 --port 5173 &
FRONTEND_PID=$!

wait "$BACKEND_PID" "$FRONTEND_PID"
