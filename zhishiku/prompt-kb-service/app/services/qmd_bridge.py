from __future__ import annotations

import json
import shutil
import subprocess
from pathlib import Path

from app.config import settings
from app.services.extractors import json_dumps
from app.services.retrieval import normalize_text


def _parse_entry_id(file_ref: str) -> str:
    raw = str(file_ref or "").strip()
    if not raw:
        return ""
    if "://" in raw:
        raw = raw.split("://", 1)[1]
    return Path(raw).stem


class QmdBridge:
    def __init__(self) -> None:
        self.binary = settings.qmd_binary
        self.index_name = settings.qmd_index
        self.collection_name = settings.qmd_collection
        self.docs_dir = settings.qmd_docs_dir
        self.timeout = settings.qmd_timeout
        self.enabled = settings.enable_qmd
        self._collection_ready = False

    @property
    def available(self) -> bool:
        if not self.enabled:
            return False
        if Path(self.binary).is_file():
            return True
        return shutil.which(self.binary) is not None

    def _base_command(self) -> list[str]:
        return [self.binary, "--index", self.index_name]

    def _run(self, *args: str, timeout: float | None = None) -> subprocess.CompletedProcess[str]:
        if not self.available:
            raise RuntimeError("QMD CLI 不可用")
        run = subprocess.run(
            [*self._base_command(), *args],
            capture_output=True,
            text=True,
            check=False,
            timeout=timeout or self.timeout,
        )
        if run.returncode != 0:
            stderr = run.stderr.strip()
            stdout = run.stdout.strip()
            detail = stderr or stdout or "unknown error"
            raise RuntimeError(f"QMD 命令失败: {' '.join(args)}: {detail}")
        return run

    def ensure_collection(self) -> None:
        if not self.available or self._collection_ready:
            return
        probe = subprocess.run(
            [*self._base_command(), "collection", "show", self.collection_name],
            capture_output=True,
            text=True,
            check=False,
            timeout=self.timeout,
        )
        if probe.returncode != 0:
            self._run("collection", "add", str(self.docs_dir), "--name", self.collection_name)
        self._collection_ready = True

    def render_entry_markdown(self, entry: dict) -> str:
        tags = "、".join(entry.get("tags") or []) or "无"
        metadata_json = json_dumps(entry.get("metadata") or {})
        sections = [
            f"# {entry.get('title') or '未命名条目'}",
            "",
            "## Metadata",
            f"- entry_id: {entry.get('id', '')}",
            f"- source_type: {entry.get('source_type', '')}",
            f"- source_name: {entry.get('source_name', '')}",
            f"- source_ref: {entry.get('source_ref', '')}",
            f"- workflow: {entry.get('workflow', '')}",
            f"- knowledge_type: {entry.get('knowledge_type', '')}",
            f"- project_scope: {entry.get('project_scope', '')}",
            f"- tags: {tags}",
            f"- updated_at: {entry.get('updated_at', '')}",
            "",
            "## Summary",
            normalize_text(entry.get("summary") or ""),
            "",
            "## Content",
            normalize_text(entry.get("content") or ""),
            "",
            "## Raw Metadata",
            "```json",
            metadata_json,
            "```",
            "",
        ]
        return "\n".join(sections)

    def export_entry(self, entry: dict) -> Path:
        self.docs_dir.mkdir(parents=True, exist_ok=True)
        target = self.docs_dir / f"{entry['id']}.md"
        target.write_text(self.render_entry_markdown(entry), encoding="utf-8")
        return target

    def _cleanup_orphans(self, live_entry_ids: set[str]) -> int:
        removed = 0
        for path in self.docs_dir.glob("*.md"):
            if path.stem in live_entry_ids:
                continue
            path.unlink(missing_ok=True)
            removed += 1
        return removed

    def refresh(self) -> None:
        self.ensure_collection()
        self._run("update")
        self._run("embed")

    def sync_entry(self, entry: dict) -> dict:
        if not self.available:
            return {"enabled": self.enabled, "available": False, "synced": False, "backend": "sqlite"}
        try:
            self.ensure_collection()
            export_path = self.export_entry(entry)
            self.refresh()
            return {
                "enabled": self.enabled,
                "available": True,
                "synced": True,
                "backend": "qmd",
                "collection": self.collection_name,
                "index": self.index_name,
                "export_path": str(export_path),
            }
        except Exception as exc:
            return {
                "enabled": self.enabled,
                "available": True,
                "synced": False,
                "backend": "sqlite",
                "collection": self.collection_name,
                "index": self.index_name,
                "error": str(exc),
            }

    def sync_all(self, entries: list[dict]) -> dict:
        if not self.available:
            return {"enabled": self.enabled, "available": False, "synced": False, "backend": "sqlite", "exported": 0}
        try:
            self.ensure_collection()
            live_ids: set[str] = set()
            for entry in entries:
                live_ids.add(entry["id"])
                self.export_entry(entry)
            removed = self._cleanup_orphans(live_ids)
            self.refresh()
            return {
                "enabled": self.enabled,
                "available": True,
                "synced": True,
                "backend": "qmd",
                "collection": self.collection_name,
                "index": self.index_name,
                "exported": len(entries),
                "removed": removed,
            }
        except Exception as exc:
            return {
                "enabled": self.enabled,
                "available": True,
                "synced": False,
                "backend": "sqlite",
                "collection": self.collection_name,
                "index": self.index_name,
                "exported": 0,
                "error": str(exc),
            }

    def delete_entry(self, entry_id: str) -> dict:
        if not self.available:
            return {"enabled": self.enabled, "available": False, "synced": False, "backend": "sqlite", "deleted": False}
        try:
            self.ensure_collection()
            target = self.docs_dir / f"{entry_id}.md"
            existed = target.exists()
            target.unlink(missing_ok=True)
            self.refresh()
            return {
                "enabled": self.enabled,
                "available": True,
                "synced": True,
                "backend": "qmd",
                "collection": self.collection_name,
                "index": self.index_name,
                "deleted": existed,
            }
        except Exception as exc:
            return {
                "enabled": self.enabled,
                "available": True,
                "synced": False,
                "backend": "sqlite",
                "collection": self.collection_name,
                "index": self.index_name,
                "deleted": False,
                "error": str(exc),
            }

    def search(self, query: str, *, top_k: int = 6, candidate_limit: int = 24) -> list[dict]:
        self.ensure_collection()
        effective_limit = max(top_k, candidate_limit)
        run = self._run(
            "query",
            query,
            "--json",
            "-n",
            str(effective_limit),
            "-c",
            self.collection_name,
        )
        try:
            payload = json.loads(run.stdout or "[]")
        except json.JSONDecodeError as exc:
            raise RuntimeError(f"QMD 返回了无法解析的 JSON: {exc}") from exc
        items: list[dict] = []
        for raw in payload if isinstance(payload, list) else []:
            if not isinstance(raw, dict):
                continue
            items.append(
                {
                    "entry_id": _parse_entry_id(str(raw.get("file") or "")),
                    "chunk_id": str(raw.get("docid") or ""),
                    "score": float(raw.get("score") or 0.0),
                    "title": str(raw.get("title") or ""),
                    "snippet": normalize_text(str(raw.get("snippet") or "")),
                    "file": str(raw.get("file") or ""),
                }
            )
        return items


qmd_bridge = QmdBridge()
