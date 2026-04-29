from __future__ import annotations

import asyncio
import hashlib
import json
import shutil
from datetime import datetime
from pathlib import Path
from typing import Any

from modules.file_manager import PROJECTS_DIR, get_assets, get_storyboard


def _safe_name(text: str, fallback: str = "unnamed") -> str:
    raw = str(text or "").strip()
    if not raw:
        raw = fallback
    for ch in r'\/:*?"<>|':
        raw = raw.replace(ch, "_")
    raw = raw.replace("\n", " ").replace("\r", " ").strip()
    return raw or fallback


def _parse_frame_ids_from_source_note(source_note: str) -> list[str]:
    text = str(source_note or "")
    if "frames=" not in text:
        return []
    import re
    match = re.search(r"frames=([^;]+)", text)
    if not match or not match.group(1):
        return []
    return [x.strip() for x in match.group(1).split(",") if x.strip()]


def _build_frame_meta(storyboard: dict | None) -> tuple[dict[str, dict[str, Any]], dict[int, dict[str, Any]]]:
    rows = ((storyboard or {}).get("frames") if isinstance(storyboard, dict) else None) or []
    by_id: dict[str, dict[str, Any]] = {}
    by_seq: dict[int, dict[str, Any]] = {}
    for frame in rows:
        if not isinstance(frame, dict):
            continue
        frame_id = str(frame.get("id") or "").strip()
        seq = int(frame.get("sequence") or 0)
        chapter = str(frame.get("chapter") or "").strip()
        meta = {"id": frame_id, "seq": seq, "chapter": chapter}
        if frame_id:
            by_id[frame_id] = meta
        if seq > 0:
            if seq not in by_seq:
                by_seq[seq] = meta
            elif not by_seq[seq].get("chapter") and chapter:
                by_seq[seq]["chapter"] = chapter
    return by_id, by_seq


def _look_label(category: str, item: dict) -> str:
    outfit = str((item or {}).get("outfit_label") or "").strip()
    if outfit:
        return outfit
    return "基础场景" if category == "scenes" else "基础形象"


def _stable_look_id(category: str, entity_id: str, label: str) -> str:
    key = f"{category}|{entity_id}|{label}".encode("utf-8")
    return hashlib.md5(key).hexdigest()[:12]


def _entity_dir_name(prefix: str, entity_id: str, entity_name: str) -> str:
    return f"{prefix}__{_safe_name(entity_name)}__{_safe_name(entity_id)}"


def ensure_resource_library(project_id: str) -> str:
    root = PROJECTS_DIR / project_id / "resource_library"
    (root / "by_character").mkdir(parents=True, exist_ok=True)
    (root / "by_frame").mkdir(parents=True, exist_ok=True)
    (root / "by_scene").mkdir(parents=True, exist_ok=True)
    return str(root.resolve())


def sync_resource_library(
    project_id: str,
    assets: dict | None = None,
    storyboard: dict | None = None,
) -> dict[str, Any]:
    assets_data = assets if isinstance(assets, dict) else (get_assets(project_id) or {})
    storyboard_data = storyboard if isinstance(storyboard, dict) else (get_storyboard(project_id) or {})

    project_dir = PROJECTS_DIR / project_id
    root = project_dir / "resource_library"
    tmp_root = project_dir / "resource_library.__tmp__"
    if tmp_root.exists():
        shutil.rmtree(tmp_root)
    (tmp_root / "by_character").mkdir(parents=True, exist_ok=True)
    (tmp_root / "by_frame").mkdir(parents=True, exist_ok=True)
    (tmp_root / "by_scene").mkdir(parents=True, exist_ok=True)

    frame_meta_by_id, frame_meta_by_seq = _build_frame_meta(storyboard_data)
    look_registry: dict[str, dict[str, Any]] = {}
    totals = {"characters": 0, "scenes": 0, "looks": 0, "frames": 0, "images": 0}

    def register_entity(category: str, entity: dict):
        entity_id = str((entity or {}).get("id") or "").strip()
        if not entity_id:
            return
        entity_name = str((entity or {}).get("name") or entity_id).strip()
        approved_assets = (entity or {}).get("approved_assets") or []
        if category == "characters":
            totals["characters"] += 1
            parent_dir = tmp_root / "by_character" / _entity_dir_name("CHAR", entity_id, entity_name)
            entity_prefix = "CHAR"
        else:
            totals["scenes"] += 1
            parent_dir = tmp_root / "by_scene" / _entity_dir_name("SCENE", entity_id, entity_name)
            entity_prefix = "SCENE"
        parent_dir.mkdir(parents=True, exist_ok=True)

        for item in approved_assets:
            if not isinstance(item, dict):
                continue
            filename = str(item.get("filename") or "").strip()
            asset_url = str(item.get("url") or "").strip()
            if not filename and asset_url:
                filename = Path(asset_url).name
            if not filename:
                continue

            label = _look_label(category, item)
            look_id = _stable_look_id(category, entity_id, label)
            look_key = f"{category}:{entity_id}:{look_id}"
            look_dir_name = f"LOOK__{_safe_name(label)}__{look_id}"
            look_dir = parent_dir / look_dir_name
            images_dir = look_dir / "images"
            images_dir.mkdir(parents=True, exist_ok=True)

            source_file = project_dir / category / entity_id / filename
            if source_file.exists():
                target_file = images_dir / filename
                shutil.copy2(source_file, target_file)
                totals["images"] += 1

            if look_key not in look_registry:
                totals["looks"] += 1
                look_registry[look_key] = {
                    "category": category,
                    "entity_id": entity_id,
                    "entity_name": entity_name,
                    "entity_prefix": entity_prefix,
                    "label": label,
                    "look_id": look_id,
                    "look_dir": look_dir,
                    "assets": [],
                    "frame_seqs": set(),
                    "chapters": set(),
                    "first_preview": None,
                }

            rec = look_registry[look_key]
            rec["assets"].append({
                "asset_id": item.get("asset_id"),
                "filename": filename,
                "url": item.get("url"),
                "approved_at": item.get("approved_at"),
            })
            if rec["first_preview"] is None and source_file.exists():
                rec["first_preview"] = source_file

            frame_ids = []
            for x in (item.get("used_in_frames") or []):
                t = str(x or "").strip()
                if t:
                    frame_ids.append(t)
            frame_ids.extend(_parse_frame_ids_from_source_note(item.get("source_note")))
            for frame_id in frame_ids:
                meta = frame_meta_by_id.get(frame_id)
                if not meta:
                    continue
                seq = int(meta.get("seq") or 0)
                chapter = str(meta.get("chapter") or "").strip()
                if seq > 0:
                    rec["frame_seqs"].add(seq)
                if chapter:
                    rec["chapters"].add(chapter)

    for char in (assets_data.get("characters") or []):
        register_entity("characters", char)
    for scene in (assets_data.get("scenes") or []):
        register_entity("scenes", scene)

    for rec in look_registry.values():
        manifest = {
            "category": rec["category"],
            "entity_id": rec["entity_id"],
            "entity_name": rec["entity_name"],
            "look_id": rec["look_id"],
            "look_label": rec["label"],
            "frame_seqs": sorted(rec["frame_seqs"]),
            "chapters": sorted(rec["chapters"]),
            "assets": rec["assets"],
        }
        (rec["look_dir"] / "manifest.json").write_text(
            json.dumps(manifest, ensure_ascii=False, indent=2),
            encoding="utf-8",
        )

    for rec in look_registry.values():
        if not rec["frame_seqs"]:
            continue
        look_label = rec["label"]
        look_id = rec["look_id"]
        target_dir = rec["look_dir"]
        entity_folder = _entity_dir_name(rec["entity_prefix"], rec["entity_id"], rec["entity_name"])
        for seq in sorted(rec["frame_seqs"]):
            frame_meta = frame_meta_by_seq.get(seq, {})
            chapter = str(frame_meta.get("chapter") or "未标注章节").strip() or "未标注章节"
            frame_dir = tmp_root / "by_frame" / f"FRAME__{seq:04d}__{_safe_name(chapter, '未标注章节')}"
            ref_dir = frame_dir / entity_folder / f"LOOK_REF__{_safe_name(look_label)}__{look_id}"
            ref_dir.mkdir(parents=True, exist_ok=True)
            ref_payload = {
                "kind": "look_reference",
                "target": str(target_dir.relative_to(tmp_root)),
                "entity_id": rec["entity_id"],
                "entity_name": rec["entity_name"],
                "category": rec["category"],
                "look_id": look_id,
                "look_label": look_label,
                "frame_seq": seq,
                "chapter": chapter,
            }
            (ref_dir / "REF.json").write_text(
                json.dumps(ref_payload, ensure_ascii=False, indent=2),
                encoding="utf-8",
            )
            if rec["first_preview"] and Path(rec["first_preview"]).exists():
                preview_target = ref_dir / f"preview__{Path(rec['first_preview']).name}"
                shutil.copy2(rec["first_preview"], preview_target)
            totals["frames"] += 1

    index_payload = {
        "project_id": project_id,
        "generated_at": datetime.now().isoformat(),
        "stats": totals,
        "by_character": "by_character",
        "by_frame": "by_frame",
        "by_scene": "by_scene",
    }
    (tmp_root / "index.json").write_text(
        json.dumps(index_payload, ensure_ascii=False, indent=2),
        encoding="utf-8",
    )

    if root.exists():
        shutil.rmtree(root)
    tmp_root.rename(root)
    return {"ok": True, "path": str(root.resolve()), "stats": totals}


async def async_sync_resource_library(
    project_id: str,
    assets: dict | None = None,
    storyboard: dict | None = None,
) -> dict[str, Any]:
    return await asyncio.to_thread(sync_resource_library, project_id, assets, storyboard)
