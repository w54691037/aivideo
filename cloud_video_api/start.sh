#!/usr/bin/env bash
set -euo pipefail

cd "$(dirname "$0")"

if [ ! -f .env ]; then
  cp .env.example .env
  echo "[INFO] 已创建 .env，请先编辑后再启动。"
  exit 1
fi

set -a
source .env
set +a

PYTHON_BIN="${LTX_PYTHON:-python3}"
"${PYTHON_BIN}" -m uvicorn app:app --host 0.0.0.0 --port "${PORT:-8788}"
