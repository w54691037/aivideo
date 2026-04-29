from __future__ import annotations

import os
from pathlib import Path


class ServiceSettings:
    def __init__(self) -> None:
        self.root_dir = Path(__file__).resolve().parents[1]
        self.data_dir = self.root_dir / "data"
        self.uploads_dir = self.data_dir / "uploads" / "images"
        self.qmd_docs_dir = self.data_dir / "qmd_docs"
        self.db_path = self.data_dir / "knowledge.db"

        self.vector_dim = int(os.getenv("KB_VECTOR_DIM", "512"))
        self.chunk_size = int(os.getenv("KB_CHUNK_SIZE", "680"))
        self.chunk_overlap = int(os.getenv("KB_CHUNK_OVERLAP", "120"))
        self.default_top_k = int(os.getenv("KB_DEFAULT_TOP_K", "6"))
        self.max_context_chars = int(os.getenv("KB_MAX_CONTEXT_CHARS", "1800"))

        self.enable_ollama = os.getenv("KB_ENABLE_OLLAMA", "0").strip().lower() in {"1", "true", "yes", "on"}
        self.ollama_base_url = os.getenv("KB_OLLAMA_BASE_URL", "http://127.0.0.1:11434").rstrip("/")
        self.ollama_model = os.getenv("KB_OLLAMA_MODEL", "qwen2.5:3b").strip()
        self.enable_qmd = os.getenv("KB_ENABLE_QMD", "1").strip().lower() in {"1", "true", "yes", "on"}
        self.qmd_binary = os.getenv("KB_QMD_BINARY", "/opt/homebrew/bin/qmd").strip()
        self.qmd_index = os.getenv("KB_QMD_INDEX", "prompt-kb-service").strip() or "prompt-kb-service"
        self.qmd_collection = os.getenv("KB_QMD_COLLECTION", "prompt-kb-service").strip() or "prompt-kb-service"
        self.qmd_timeout = float(os.getenv("KB_QMD_TIMEOUT", "120"))
        self.http_timeout = float(os.getenv("KB_HTTP_TIMEOUT", "20"))

        self.data_dir.mkdir(parents=True, exist_ok=True)
        self.uploads_dir.mkdir(parents=True, exist_ok=True)
        self.qmd_docs_dir.mkdir(parents=True, exist_ok=True)


settings = ServiceSettings()
