from __future__ import annotations

from typing import Literal

from pydantic import BaseModel, Field, HttpUrl


class IngestTextRequest(BaseModel):
    title: str = ""
    content: str = Field(min_length=1)
    note: str = ""
    source_ref: str = ""
    source_name: str = ""
    workflow: str = ""
    knowledge_type: str = "general"
    project_scope: str = ""
    tags: list[str] = Field(default_factory=list)


class IngestUrlRequest(BaseModel):
    url: HttpUrl
    note: str = ""
    workflow: str = ""
    knowledge_type: str = "general"
    project_scope: str = ""
    tags: list[str] = Field(default_factory=list)


class SearchRequest(BaseModel):
    query: str = Field(min_length=1)
    top_k: int = Field(default=6, ge=1, le=20)
    workflow: str = ""
    knowledge_type: str = ""
    project_scope: str = ""
    tags: list[str] = Field(default_factory=list)
    include_content: bool = False
    mode: Literal["prompt", "raw"] = "prompt"


class EntryUpdateRequest(BaseModel):
    title: str | None = None
    content: str | None = None
    source_name: str | None = None
    source_ref: str | None = None
    workflow: str | None = None
    knowledge_type: str | None = None
    project_scope: str | None = None
    tags: list[str] | None = None
    metadata: dict | None = None
