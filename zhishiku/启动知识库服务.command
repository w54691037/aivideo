#!/bin/bash
cd /Users/mac/Desktop/prompt-kb-service || exit 1
if [ ! -x ".venv/bin/uvicorn" ]; then
  python3 -m venv .venv || exit 1
  ./.venv/bin/pip install -r requirements.txt || exit 1
fi
source .venv/bin/activate
exec uvicorn app.main:app --host 127.0.0.1 --port 8765
