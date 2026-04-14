#!/usr/bin/env bash
set -euo pipefail

ROOT_DIR="$(cd "$(dirname "$0")/../.." && pwd)"
BACKEND_PORT="${MANGA_E2E_BACKEND_PORT:-18000}"
FRONTEND_PORT="${MANGA_E2E_FRONTEND_PORT:-14173}"
MANGA_API="http://127.0.0.1:${BACKEND_PORT}"
MANGA_WEB="http://127.0.0.1:${FRONTEND_PORT}"

PY_BIN="${MANGA_E2E_PYTHON:-}"
if [[ -z "${PY_BIN}" ]]; then
  if [[ -x "/Users/mac/Desktop/manga-ai-studio/.venv/bin/python" ]]; then
    PY_BIN="/Users/mac/Desktop/manga-ai-studio/.venv/bin/python"
  else
    PY_BIN="python3"
  fi
fi

BACKEND_LOG="/tmp/manga_e2e_backend.log"
FRONTEND_LOG="/tmp/manga_e2e_frontend.log"
BACKEND_PID=""
FRONTEND_PID=""
PLAYWRIGHT_INSTALLED_BY_SCRIPT="0"

cleanup() {
  if [[ -n "${BACKEND_PID}" ]] && kill -0 "${BACKEND_PID}" >/dev/null 2>&1; then
    kill "${BACKEND_PID}" >/dev/null 2>&1 || true
  fi
  if [[ -n "${FRONTEND_PID}" ]] && kill -0 "${FRONTEND_PID}" >/dev/null 2>&1; then
    kill "${FRONTEND_PID}" >/dev/null 2>&1 || true
  fi
  if [[ "${PLAYWRIGHT_INSTALLED_BY_SCRIPT}" == "1" ]]; then
    rm -rf "${ROOT_DIR}/node_modules" >/dev/null 2>&1 || true
  fi
}
trap cleanup EXIT

wait_http_ok() {
  local url="$1"
  local retry="${2:-80}"
  local sleep_ms="${3:-0.2}"
  local i=0
  while [[ "$i" -lt "$retry" ]]; do
    if curl -fsS "$url" >/dev/null 2>&1; then
      return 0
    fi
    sleep "$sleep_ms"
    i=$((i + 1))
  done
  return 1
}

echo "[e2e] preparing fixture data"
cd "$ROOT_DIR"
python3 scripts/e2e/prepare_fixture.py

if ! node -e "require.resolve('playwright')" >/dev/null 2>&1; then
  echo "[e2e] installing playwright package"
  npm install --no-save playwright >/dev/null
  PLAYWRIGHT_INSTALLED_BY_SCRIPT="1"
fi

if [[ "${MANGA_E2E_INSTALL_PLAYWRIGHT:-1}" == "1" ]]; then
  echo "[e2e] ensuring playwright chromium is installed"
  npx --yes playwright install chromium >/dev/null
fi

echo "[e2e] starting backend on ${MANGA_API}"
(
  cd "$ROOT_DIR/backend"
  "$PY_BIN" -m uvicorn main:app --host 127.0.0.1 --port "$BACKEND_PORT"
) >"$BACKEND_LOG" 2>&1 &
BACKEND_PID=$!

if ! wait_http_ok "${MANGA_API}/api/projects" 120 0.25; then
  echo "[e2e] backend failed to start"
  tail -n 120 "$BACKEND_LOG" || true
  exit 1
fi

echo "[e2e] starting frontend on ${MANGA_WEB}"
(
  cd "$ROOT_DIR/frontend"
  python3 -m http.server "$FRONTEND_PORT" --bind 127.0.0.1
) >"$FRONTEND_LOG" 2>&1 &
FRONTEND_PID=$!

if ! wait_http_ok "${MANGA_WEB}/index.html" 120 0.25; then
  echo "[e2e] frontend failed to start"
  tail -n 120 "$FRONTEND_LOG" || true
  exit 1
fi

echo "[e2e] running playwright checks"
MANGA_API="$MANGA_API" MANGA_WEB="$MANGA_WEB" node scripts/e2e/ui_acceptance.mjs

echo "[e2e] all checks passed"
