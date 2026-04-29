from __future__ import annotations

import json
import sqlite3
from pathlib import Path

from app.config import settings
from app.services.extractors import json_dumps
from app.services.retrieval import dumps_vector


class KnowledgeStorage:
    def __init__(self, db_path: Path) -> None:
        self.db_path = db_path
        self._ensure_schema()

    def _connect(self) -> sqlite3.Connection:
        conn = sqlite3.connect(self.db_path)
        conn.row_factory = sqlite3.Row
        return conn

    def _ensure_schema(self) -> None:
        with self._connect() as conn:
            conn.executescript(
                """
                CREATE TABLE IF NOT EXISTS entries (
                    id TEXT PRIMARY KEY,
                    title TEXT NOT NULL,
                    summary TEXT NOT NULL,
                    content TEXT NOT NULL,
                    source_type TEXT NOT NULL,
                    source_name TEXT NOT NULL,
                    source_ref TEXT NOT NULL,
                    workflow TEXT NOT NULL,
                    knowledge_type TEXT NOT NULL,
                    project_scope TEXT NOT NULL,
                    tags_json TEXT NOT NULL,
                    keywords_json TEXT NOT NULL,
                    metadata_json TEXT NOT NULL,
                    created_at TEXT NOT NULL,
                    updated_at TEXT NOT NULL
                );

                CREATE TABLE IF NOT EXISTS chunks (
                    id TEXT PRIMARY KEY,
                    entry_id TEXT NOT NULL,
                    chunk_index INTEGER NOT NULL,
                    content TEXT NOT NULL,
                    vector_json TEXT NOT NULL,
                    keywords_json TEXT NOT NULL,
                    metadata_json TEXT NOT NULL,
                    created_at TEXT NOT NULL DEFAULT CURRENT_TIMESTAMP,
                    FOREIGN KEY(entry_id) REFERENCES entries(id) ON DELETE CASCADE
                );

                CREATE INDEX IF NOT EXISTS idx_entries_workflow ON entries(workflow);
                CREATE INDEX IF NOT EXISTS idx_entries_knowledge_type ON entries(knowledge_type);
                CREATE INDEX IF NOT EXISTS idx_entries_project_scope ON entries(project_scope);
                CREATE INDEX IF NOT EXISTS idx_chunks_entry_id ON chunks(entry_id);
                """
            )

    def upsert_entry(self, entry: dict) -> None:
        with self._connect() as conn:
            conn.execute(
                """
                INSERT OR REPLACE INTO entries (
                    id, title, summary, content, source_type, source_name, source_ref,
                    workflow, knowledge_type, project_scope, tags_json, keywords_json,
                    metadata_json, created_at, updated_at
                ) VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?)
                """,
                (
                    entry["id"],
                    entry["title"],
                    entry["summary"],
                    entry["content"],
                    entry["source_type"],
                    entry.get("source_name", ""),
                    entry.get("source_ref", ""),
                    entry.get("workflow", ""),
                    entry.get("knowledge_type", "general"),
                    entry.get("project_scope", ""),
                    json_dumps(entry.get("tags", [])),
                    json_dumps(entry.get("keywords", [])),
                    json_dumps(entry.get("metadata", {})),
                    entry["created_at"],
                    entry["updated_at"],
                ),
            )
            conn.execute("DELETE FROM chunks WHERE entry_id = ?", (entry["id"],))
            for chunk in entry.get("chunks", []):
                conn.execute(
                    """
                    INSERT INTO chunks (
                        id, entry_id, chunk_index, content, vector_json, keywords_json, metadata_json
                    ) VALUES (?, ?, ?, ?, ?, ?, ?)
                    """,
                    (
                        chunk["id"],
                        entry["id"],
                        int(chunk["chunk_index"]),
                        chunk["content"],
                        dumps_vector(chunk["vector"]),
                        json_dumps(chunk.get("keywords", [])),
                        json_dumps(chunk.get("metadata", {})),
                    ),
                )

    def get_entry(self, entry_id: str) -> dict | None:
        with self._connect() as conn:
            entry_row = conn.execute("SELECT * FROM entries WHERE id = ?", (entry_id,)).fetchone()
            if not entry_row:
                return None
            chunk_rows = conn.execute(
                "SELECT * FROM chunks WHERE entry_id = ? ORDER BY chunk_index ASC",
                (entry_id,),
            ).fetchall()
        entry = self._entry_row_to_dict(entry_row)
        entry["chunks"] = [self._chunk_row_to_dict(row, include_vector=False) for row in chunk_rows]
        return entry

    def delete_entry(self, entry_id: str) -> bool:
        with self._connect() as conn:
            existing = conn.execute("SELECT 1 FROM entries WHERE id = ?", (entry_id,)).fetchone()
            if not existing:
                return False
            conn.execute("DELETE FROM chunks WHERE entry_id = ?", (entry_id,))
            conn.execute("DELETE FROM entries WHERE id = ?", (entry_id,))
        return True

    def iter_chunk_candidates(self, workflow: str = "", knowledge_type: str = "", project_scope: str = "") -> list[dict]:
        clauses = []
        params: list[str] = []
        if workflow:
            clauses.append("e.workflow IN ('', ?)")
            params.append(workflow)
        if project_scope:
            clauses.append("(e.project_scope = '' OR e.project_scope = ?)")
            params.append(project_scope)
        where = f"WHERE {' AND '.join(clauses)}" if clauses else ""
        sql = f"""
            SELECT
                e.id AS entry_id,
                e.title,
                e.summary,
                e.content AS entry_content,
                e.source_type,
                e.source_name,
                e.source_ref,
                e.workflow,
                e.knowledge_type,
                e.project_scope,
                e.tags_json,
                e.keywords_json AS entry_keywords_json,
                e.metadata_json AS entry_metadata_json,
                c.id AS chunk_id,
                c.chunk_index,
                c.content AS chunk_content,
                c.vector_json,
                c.keywords_json AS chunk_keywords_json,
                c.metadata_json AS chunk_metadata_json
            FROM chunks c
            JOIN entries e ON e.id = c.entry_id
            {where}
        """
        with self._connect() as conn:
            rows = conn.execute(sql, params).fetchall()
        return [dict(row) for row in rows]

    def list_entries(self) -> list[dict]:
        with self._connect() as conn:
            rows = conn.execute("SELECT * FROM entries ORDER BY updated_at DESC").fetchall()
        return [self._entry_row_to_dict(row) for row in rows]

    def counts(self) -> dict:
        with self._connect() as conn:
            entries = conn.execute("SELECT COUNT(*) FROM entries").fetchone()[0]
            chunks = conn.execute("SELECT COUNT(*) FROM chunks").fetchone()[0]
        return {"entries": int(entries), "chunks": int(chunks)}

    @staticmethod
    def _entry_row_to_dict(row: sqlite3.Row) -> dict:
        return {
            "id": row["id"],
            "title": row["title"],
            "summary": row["summary"],
            "content": row["content"],
            "source_type": row["source_type"],
            "source_name": row["source_name"],
            "source_ref": row["source_ref"],
            "workflow": row["workflow"],
            "knowledge_type": row["knowledge_type"],
            "project_scope": row["project_scope"],
            "tags": json.loads(row["tags_json"] or "[]"),
            "keywords": json.loads(row["keywords_json"] or "[]"),
            "metadata": json.loads(row["metadata_json"] or "{}"),
            "created_at": row["created_at"],
            "updated_at": row["updated_at"],
        }

    @staticmethod
    def _chunk_row_to_dict(row: sqlite3.Row, include_vector: bool = True) -> dict:
        payload = {
            "id": row["id"],
            "entry_id": row["entry_id"],
            "chunk_index": row["chunk_index"],
            "content": row["content"],
            "keywords": json.loads(row["keywords_json"] or "[]"),
            "metadata": json.loads(row["metadata_json"] or "{}"),
        }
        if include_vector:
            payload["vector_json"] = row["vector_json"]
        return payload


storage = KnowledgeStorage(settings.db_path)
