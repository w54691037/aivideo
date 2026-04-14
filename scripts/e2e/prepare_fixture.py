#!/usr/bin/env python3
"""Prepare deterministic E2E fixture projects for UI acceptance tests."""

from __future__ import annotations

import base64
import json
import shutil
from datetime import datetime
from pathlib import Path

ROOT = Path(__file__).resolve().parents[2]
PROJECTS_DIR = ROOT / "projects"

FULL_ID = "zz_e2e_full"
EMPTY_ID = "zz_e2e_empty"
FULL_NAME = "E2E-全流程项目"
EMPTY_NAME = "E2E-空白项目"

PNG_1X1 = base64.b64decode(
    "iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAQAAAC1HAwCAAAAC0lEQVR42mP8Xw8AAoMBgA0fBq0AAAAASUVORK5CYII="
)


def write_json(path: Path, data: dict) -> None:
    path.parent.mkdir(parents=True, exist_ok=True)
    path.write_text(json.dumps(data, ensure_ascii=False, indent=2), encoding="utf-8")


def reset_project(project_id: str) -> Path:
    pdir = PROJECTS_DIR / project_id
    if pdir.exists():
        shutil.rmtree(pdir)
    pdir.mkdir(parents=True, exist_ok=True)
    return pdir


def build_full_project() -> None:
    pdir = reset_project(FULL_ID)
    now = datetime.now().isoformat()

    write_json(
        pdir / "meta.json",
        {
            "id": FULL_ID,
            "name": FULL_NAME,
            "created_at": now,
        },
    )

    write_json(
        pdir / "story.json",
        {
            "title": "测试故事",
            "summary": "用于自动验收的示例故事",
            "text": "第一章：阿青入城，故事开始。",
            "chapters": [
                {
                    "index": 1,
                    "title": "第一章",
                    "content": "阿青背着行囊走进城门。",
                }
            ],
        },
    )

    char_url = f"/images/{FULL_ID}/characters/char_hero/main.png"
    scene_url = f"/images/{FULL_ID}/scenes/scene_city/main.png"

    write_json(
        pdir / "assets.json",
        {
            "characters": [
                {
                    "id": "char_hero",
                    "name": "阿青",
                    "role": "主角",
                    "appearance": "黑发短衣，身形轻盈",
                    "approved_assets": [
                        {
                            "asset_id": "asset_char_hero_main",
                            "filename": "char_hero_main.png",
                            "url": char_url,
                            "asset_type": "R",
                            "source": "external_upload",
                            "source_note": "e2e-fixture",
                            "used_in_frames": [],
                        }
                    ],
                    "generation_sessions": [],
                }
            ],
            "scenes": [
                {
                    "id": "scene_city",
                    "name": "城门",
                    "type": "古风",
                    "description": "清晨城门，行人稀少",
                    "approved_assets": [
                        {
                            "asset_id": "asset_scene_city_main",
                            "filename": "scene_city_main.png",
                            "url": scene_url,
                            "asset_type": "M",
                            "source": "generated",
                            "source_note": "e2e-fixture",
                            "used_in_frames": [],
                        }
                    ],
                    "generation_sessions": [],
                }
            ],
            "asset_groups": [],
        },
    )

    write_json(
        pdir / "storyboard.json",
        {
            "frames": [
                {
                    "id": "frame_1",
                    "sequence": 1,
                    "chapter": "第一章",
                    "scene_id": "scene_city",
                    "characters_involved": ["char_hero"],
                    "scene_description": "阿青站在城门前深呼吸",
                    "camera_language": "中景",
                    "duration": "3s",
                    "video_prompt": "镜头缓慢推进，人物抬头观察城门。",
                }
            ]
        },
    )

    write_json(
        pdir / "video_results.json",
        {
            "videos": [
                {
                    "id": "video_e2e_1",
                    "frame_id": "frame_1",
                    "status": "done",
                    "source_url": "https://example.com/mock.mp4",
                    "created_at": now,
                }
            ]
        },
    )

    write_json(
        pdir / "settings.json",
        {
            "global_settings": {
                "ai_model": {
                    "story_model": "deepseek-chat",
                    "image_model": "wan-2.2",
                    "video_model": "seedance-2.0",
                },
                "default_params": {
                    "aspect_ratio": "16:9",
                    "video_duration": 5,
                    "output_quality": "high",
                },
                "api_keys": {
                    "text": "",
                    "image": "",
                    "video": "",
                },
            },
            "storyboard_settings": {
                "output_aspect": "16:9",
            },
            "image_locks": {
                "characters": {},
                "scenes": {},
            },
            "video_model": "seedance2.0",
            "last_updated": now,
        },
    )

    char_img = pdir / "characters" / "char_hero" / "main.png"
    scene_img = pdir / "scenes" / "scene_city" / "main.png"
    char_img.parent.mkdir(parents=True, exist_ok=True)
    scene_img.parent.mkdir(parents=True, exist_ok=True)
    char_img.write_bytes(PNG_1X1)
    scene_img.write_bytes(PNG_1X1)


def build_empty_project() -> None:
    pdir = reset_project(EMPTY_ID)
    now = datetime.now().isoformat()

    write_json(
        pdir / "meta.json",
        {
            "id": EMPTY_ID,
            "name": EMPTY_NAME,
            "created_at": now,
        },
    )

    write_json(
        pdir / "settings.json",
        {
            "global_settings": {
                "ai_model": {
                    "story_model": "deepseek-chat",
                    "image_model": "wan-2.2",
                    "video_model": "seedance-2.0",
                },
                "default_params": {
                    "aspect_ratio": "16:9",
                    "video_duration": 5,
                    "output_quality": "high",
                },
                "api_keys": {
                    "text": "",
                    "image": "",
                    "video": "",
                },
            },
            "storyboard_settings": {
                "output_aspect": "16:9",
            },
            "image_locks": {
                "characters": {},
                "scenes": {},
            },
            "last_updated": now,
        },
    )


def main() -> None:
    PROJECTS_DIR.mkdir(parents=True, exist_ok=True)
    build_full_project()
    build_empty_project()
    print(f"fixture_ready full={FULL_ID} empty={EMPTY_ID}")


if __name__ == "__main__":
    main()
