import unittest
from unittest.mock import AsyncMock, patch

import main
from app.helpers import assets_ops
from modules import file_manager
from fastapi.testclient import TestClient
from modules.file_manager import (
    create_project,
    delete_project,
    save_assets,
    get_assets,
    save_settings,
    save_story,
    save_storyboard,
    save_video_results,
    get_video_results,
)


class TestSettingsHelpers(unittest.TestCase):
    def test_merge_settings_deep(self):
        existing = {
            "a": 1,
            "nested": {"x": 1, "keep": "ok"},
        }
        patch_data = {
            "nested": {"x": 2, "new": 3},
            "b": 9,
        }
        merged = main.merge_settings(existing, patch_data)
        self.assertEqual(merged["a"], 1)
        self.assertEqual(merged["b"], 9)
        self.assertEqual(merged["nested"]["x"], 2)
        self.assertEqual(merged["nested"]["new"], 3)
        self.assertEqual(merged["nested"]["keep"], "ok")

    def test_validate_global_settings_payload(self):
        ok, msg = main._validate_global_settings_payload({
            "default_params": {"output_quality": "high", "aspect_ratio": "16:9"}
        })
        self.assertTrue(ok)
        self.assertEqual(msg, "")

        ok, msg = main._validate_global_settings_payload({
            "default_params": {"output_quality": "ultra"}
        })
        self.assertFalse(ok)
        self.assertIn("output_quality", msg)

    def test_normalize_global_settings_adds_compat_keys(self):
        normalized = main._normalize_global_settings({
            "api_keys": {"deepseek": "dk_test", "seedance": "sd_test"},
            "default_params": {"aspect_ratio": "9:16", "video_duration": "6"},
        })
        self.assertEqual(normalized["api_keys"]["text"], "dk_test")
        self.assertEqual(normalized["api_keys"]["video"], "sd_test")
        self.assertEqual(normalized["default_params"]["aspect_ratio"], "9:16")
        self.assertNotIn("video_duration", normalized["default_params"])


class TestFileManagerPatchSettings(unittest.TestCase):
    def test_patch_settings_deep_merge(self):
        initial = {
            "storyboard_settings": {
                "template_name": "v1",
                "output_aspect": "16:9",
            },
            "project_settings": {
                "world_setting": "A",
            },
        }

        with patch.object(file_manager, "get_settings", return_value=initial), patch.object(file_manager, "save_settings") as mock_save:
            file_manager.patch_settings("p_test", {
                "storyboard_settings": {
                    "output_aspect": "9:16",
                }
            })
            self.assertTrue(mock_save.called)
            saved = mock_save.call_args[0][1]
            self.assertEqual(saved["storyboard_settings"]["template_name"], "v1")
            self.assertEqual(saved["storyboard_settings"]["output_aspect"], "9:16")
            self.assertEqual(saved["project_settings"]["world_setting"], "A")


class TestAssetsLibraryLegacyImport(unittest.TestCase):
    def setUp(self):
        self.meta = create_project("codex_test_assets_legacy")
        self.project_id = self.meta["id"]

    def tearDown(self):
        delete_project(self.project_id)

    def test_legacy_scan_marks_entity_and_skips_repeat_scan(self):
        save_assets(self.project_id, {
            "characters": [{"id": "char_1", "name": "角色A", "approved_assets": []}],
            "scenes": [],
            "asset_groups": [],
        })
        legacy_images = {
            "characters": {"char_1": {"main": "/images/demo/characters/char_1/main.png"}},
            "scenes": {},
        }

        with patch.object(assets_ops, "list_project_images", return_value=legacy_images) as mock_list:
            first = assets_ops._load_assets_library(self.project_id, persist=True, scan_legacy_slots=True)
            second = assets_ops._load_assets_library(self.project_id, persist=True, scan_legacy_slots=True)

        self.assertEqual(mock_list.call_count, 1)
        first_char = (first.get("characters") or [{}])[0]
        second_char = (second.get("characters") or [{}])[0]
        self.assertEqual(len(first_char.get("approved_assets") or []), 1)
        self.assertEqual(len(second_char.get("approved_assets") or []), 1)
        imported_entities = ((second.get("_meta") or {}).get("legacy_imported_entities") or [])
        self.assertIn("characters:char_1", imported_entities)

    def test_readonly_load_skips_legacy_scan_by_default(self):
        save_assets(self.project_id, {
            "characters": [{"id": "char_2", "name": "角色B", "approved_assets": []}],
            "scenes": [],
            "asset_groups": [],
        })
        with patch.object(assets_ops, "list_project_images", return_value={}) as mock_list:
            assets_ops._load_assets_library(self.project_id, persist=False)
        self.assertEqual(mock_list.call_count, 0)


class TestApiIntegration(unittest.TestCase):
    def setUp(self):
        self.client = TestClient(main.app)
        self.meta = create_project("codex_test_settings")
        self.project_id = self.meta["id"]

    def tearDown(self):
        delete_project(self.project_id)

    def test_settings_endpoint_preserves_existing_fields_on_partial_update(self):
        save_settings(self.project_id, {
            "global_settings": {
                "ai_model": {"story_model": "deepseek-chat", "image_model": "wan-2.2", "video_model": "seedance-2.0"},
                "default_params": {"aspect_ratio": "16:9", "output_quality": "medium"},
                "api_keys": {"deepseek": "dk", "text": "dk"},
            }
        })
        resp = self.client.post(
            f"/api/settings/{self.project_id}",
            json={"global_settings": {"default_params": {"output_quality": "low"}}},
        )
        self.assertEqual(resp.status_code, 200)
        data = resp.json()["global_settings"]
        self.assertEqual(data["default_params"]["output_quality"], "low")
        self.assertEqual(data["default_params"]["aspect_ratio"], "16:9")
        self.assertEqual(data["ai_model"]["story_model"], "deepseek-chat")

    def test_lock_reference_switch_to_group_cleans_asset_usage(self):
        save_assets(self.project_id, {
            "characters": [{
                "id": "char_1",
                "name": "角色A",
                "approved_assets": [{
                    "asset_id": "asset_char_A",
                    "url": "/images/mock.png",
                    "used_in_frames": [],
                }],
            }],
            "scenes": [],
            "asset_groups": [{
                "group_id": "group_char_1",
                "label": "组A",
                "composed_url": "/images/mock_group.png",
            }],
        })

        lock_resp = self.client.post(
            "/api/assets/lock-reference",
            json={
                "project_id": self.project_id,
                "category": "characters",
                "item_id": "char_1",
                "asset_id": "asset_char_A",
                "frame_id": "frame_1",
            },
        )
        self.assertEqual(lock_resp.status_code, 200)

        switch_resp = self.client.post(
            "/api/assets/lock-reference",
            json={
                "project_id": self.project_id,
                "category": "characters",
                "item_id": "char_1",
                "group_id": "group_char_1",
                "frame_id": "frame_1",
            },
        )
        self.assertEqual(switch_resp.status_code, 200)

        assets = get_assets(self.project_id) or {}
        approved = ((assets.get("characters") or [{}])[0].get("approved_assets") or [{}])[0]
        self.assertNotIn("frame_1", approved.get("used_in_frames", []))

    def test_settings_get_triggers_legacy_migration(self):
        # 模拟旧项目 settings（无 global_settings）
        save_settings(self.project_id, {
            "video_model": "wan2.2",
            "storyboard_settings": {"output_aspect": "9:16"},
        })
        resp = self.client.get(f"/api/settings/{self.project_id}")
        self.assertEqual(resp.status_code, 200)
        gs = resp.json()["global_settings"]
        self.assertEqual(gs["ai_model"]["video_model"], "wan2.2")
        self.assertEqual(gs["default_params"]["aspect_ratio"], "9:16")
        self.assertIn("text", gs["api_keys"])
        self.assertIn("video", gs["api_keys"])

    def test_settings_endpoint_rejects_invalid_payload(self):
        resp = self.client.post(
            f"/api/settings/{self.project_id}",
            json={"global_settings": {"default_params": {"output_quality": "super-high"}}},
        )
        self.assertEqual(resp.status_code, 400)
        detail = resp.json().get("detail", "")
        self.assertIn("output_quality", detail)

    def test_get_project_endpoint_triggers_legacy_migration(self):
        save_settings(self.project_id, {
            "video_model": "wan2.2",
            "storyboard_settings": {"output_aspect": "9:16"},
        })
        resp = self.client.get(f"/api/projects/{self.project_id}")
        self.assertEqual(resp.status_code, 200)
        data = resp.json()
        gs = data.get("global_settings") or {}
        self.assertEqual(gs.get("ai_model", {}).get("video_model"), "wan2.2")
        self.assertEqual(gs.get("default_params", {}).get("aspect_ratio"), "9:16")

    def test_workflow_status_endpoint_reports_completed_steps(self):
        save_settings(self.project_id, {
            "global_settings": {
                "ai_model": {"story_model": "deepseek-chat", "image_model": "wan-2.2", "video_model": "seedance-2.0"},
                "default_params": {"aspect_ratio": "16:9", "output_quality": "high"},
                "api_keys": {},
            }
        })
        save_story(self.project_id, {"text": "这是一个测试故事"})
        save_assets(self.project_id, {
            "characters": [{
                "id": "char_1",
                "name": "角色A",
                "approved_assets": [{"asset_id": "asset_1", "url": "/images/mock.png", "used_in_frames": []}],
            }],
            "scenes": [{"id": "scene_1", "name": "场景A", "approved_assets": []}],
            "asset_groups": [],
        })
        save_storyboard(self.project_id, {"frames": [{"id": "frame_1"}]})
        save_video_results(self.project_id, [{"id": "video_1", "frame_id": "frame_1", "status": "done"}])

        resp = self.client.get(f"/api/workflow/status/{self.project_id}")
        self.assertEqual(resp.status_code, 200)
        ws = resp.json()["workflow_status"]
        self.assertEqual(ws["global-settings"], "completed")
        self.assertEqual(ws["story"], "completed")
        self.assertEqual(ws["assets"], "completed")
        self.assertEqual(ws["asset-library"], "completed")
        self.assertEqual(ws["storyboard"], "completed")
        self.assertEqual(ws["video"], "completed")
        self.assertEqual(ws["preview"], "always-visible")

    def test_workflow_status_endpoint_reports_pending_steps(self):
        resp = self.client.get(f"/api/workflow/status/{self.project_id}")
        self.assertEqual(resp.status_code, 200)
        ws = resp.json()["workflow_status"]
        self.assertEqual(ws["global-settings"], "completed")  # 迁移会补齐默认 global_settings
        self.assertEqual(ws["story"], "pending")
        self.assertEqual(ws["assets"], "pending")
        self.assertEqual(ws["asset-library"], "pending")
        self.assertEqual(ws["storyboard"], "pending")
        self.assertEqual(ws["video"], "pending")
        self.assertEqual(ws["preview"], "always-visible")

    def test_poll_video_task_marks_stale_polling_record_failed_after_restart(self):
        save_video_results(self.project_id, [{
            "id": "vid_restart123",
            "project_id": self.project_id,
            "created_at": "2026-04-14T10:00:00",
            "updated_at": "2026-04-14T10:00:00",
            "frame_id": "frame_1",
            "model": "seedance2.0",
            "title": "镜头1",
            "task_id": "cloud_task_1",
            "source_url": "",
            "downloaded": False,
            "local_url": "",
            "filename": "",
            "size_bytes": 0,
            "download_error": "",
            "status": "polling",
            "error": "",
        }])

        resp = self.client.get("/api/videos/poll/restart123")
        self.assertEqual(resp.status_code, 200)
        payload = resp.json()
        self.assertEqual(payload.get("status"), "failed")
        self.assertTrue(payload.get("recovered"))
        self.assertIn("任务中断", str((payload.get("record") or {}).get("error") or ""))

        videos = get_video_results(self.project_id) or []
        updated = next((v for v in videos if v.get("id") == "vid_restart123"), {})
        self.assertEqual(updated.get("status"), "failed")

    def test_poll_video_task_resumes_when_poll_config_and_video_key_available(self):
        save_settings(self.project_id, {
            "global_settings": {
                "api_keys": {
                    "video": "vk_test_123",
                }
            }
        })
        save_video_results(self.project_id, [{
            "id": "vid_resume123",
            "project_id": self.project_id,
            "created_at": "2026-04-14T10:00:00",
            "updated_at": "2026-04-14T10:00:00",
            "frame_id": "frame_2",
            "model": "seedance2.0",
            "title": "镜头2",
            "task_id": "cloud_task_2",
            "source_url": "",
            "downloaded": False,
            "local_url": "",
            "filename": "",
            "size_bytes": 0,
            "download_error": "",
            "status": "polling",
            "error": "",
            "poll_config": {
                "status_endpoint": "https://example.com/status/{task_id}",
                "status_method": "GET",
                "poll_interval_seconds": 5,
                "poll_timeout_seconds": 600,
                "auto_download": True,
            },
        }])

        with patch(
            "app.routes.videos.resume_video_polling_from_record",
            new=AsyncMock(return_value={"ok": True, "status": "polling", "record": {"id": "vid_resume123", "status": "polling"}}),
        ) as mock_resume:
            resp = self.client.get("/api/videos/poll/resume123")

        self.assertEqual(resp.status_code, 200)
        payload = resp.json()
        self.assertEqual(payload.get("status"), "polling")
        self.assertTrue(payload.get("resumed"))
        self.assertTrue(payload.get("from_persisted"))
        mock_resume.assert_awaited_once()

    def test_asset_library_endpoint_returns_synced_videos(self):
        save_assets(self.project_id, {
            "characters": [],
            "scenes": [],
            "asset_groups": [],
        })
        save_storyboard(self.project_id, {
            "frames": [{
                "id": "frame_1",
                "sequence": 3,
                "chapter": "第一章",
            }]
        })

        videos_dir = file_manager.PROJECTS_DIR / self.project_id / "videos"
        videos_dir.mkdir(parents=True, exist_ok=True)
        (videos_dir / "shot.mp4").write_bytes(b"video")

        save_video_results(self.project_id, [{
            "id": "vid_asset_1",
            "project_id": self.project_id,
            "created_at": "2026-04-15T10:00:00",
            "updated_at": "2026-04-15T10:01:00",
            "frame_id": "frame_1",
            "model": "seedance2.0",
            "title": "3_旧标题",
            "task_id": "cloud_task_3",
            "source_url": "https://example.com/video.mp4",
            "downloaded": True,
            "local_url": f"/images/{self.project_id}/videos/shot.mp4",
            "filename": "shot.mp4",
            "size_bytes": 5,
            "download_error": "",
            "status": "done",
            "error": "",
        }])

        resp = self.client.get(f"/api/assets/library/{self.project_id}")
        self.assertEqual(resp.status_code, 200)
        payload = resp.json()
        self.assertEqual(payload.get("stats", {}).get("video_total"), 1)

        videos = payload.get("videos") or []
        self.assertEqual(len(videos), 1)
        video = videos[0]
        self.assertEqual(video.get("chapter"), "第一章")
        self.assertEqual(video.get("chapter_folder"), "第一章")
        self.assertEqual(video.get("frame_sequence"), 3)
        self.assertEqual(video.get("local_url"), f"/images/{self.project_id}/videos/第一章/shot.mp4")
        self.assertTrue((videos_dir / "第一章" / "shot.mp4").exists())

    def test_delete_video_endpoint_removes_nested_local_file(self):
        nested_dir = file_manager.PROJECTS_DIR / self.project_id / "videos" / "第一章"
        nested_dir.mkdir(parents=True, exist_ok=True)
        target_file = nested_dir / "shot.mp4"
        target_file.write_bytes(b"video")

        save_video_results(self.project_id, [{
            "id": "vid_delete_1",
            "project_id": self.project_id,
            "created_at": "2026-04-15T10:00:00",
            "updated_at": "2026-04-15T10:01:00",
            "frame_id": "frame_1",
            "model": "seedance2.0",
            "title": "1_第一章",
            "task_id": "cloud_task_4",
            "source_url": "https://example.com/video.mp4",
            "downloaded": True,
            "local_url": f"/images/{self.project_id}/videos/第一章/shot.mp4",
            "filename": "shot.mp4",
            "chapter": "第一章",
            "chapter_folder": "第一章",
            "frame_sequence": 1,
            "size_bytes": 5,
            "download_error": "",
            "status": "done",
            "error": "",
        }])

        resp = self.client.delete(f"/api/videos/{self.project_id}/vid_delete_1")
        self.assertEqual(resp.status_code, 200)
        self.assertFalse(target_file.exists())
        self.assertFalse(nested_dir.exists())
        self.assertEqual(get_video_results(self.project_id), [])

    def test_lock_reference_asset_usage_deduplicates_same_frame(self):
        save_assets(self.project_id, {
            "characters": [{
                "id": "char_1",
                "name": "角色A",
                "approved_assets": [{
                    "asset_id": "asset_char_A",
                    "url": "/images/mock.png",
                    "used_in_frames": [],
                }],
            }],
            "scenes": [],
            "asset_groups": [],
        })

        payload = {
            "project_id": self.project_id,
            "category": "characters",
            "item_id": "char_1",
            "asset_id": "asset_char_A",
            "frame_id": "frame_1",
        }
        first = self.client.post("/api/assets/lock-reference", json=payload)
        second = self.client.post("/api/assets/lock-reference", json=payload)
        self.assertEqual(first.status_code, 200)
        self.assertEqual(second.status_code, 200)

        assets = get_assets(self.project_id) or {}
        approved = ((assets.get("characters") or [{}])[0].get("approved_assets") or [{}])[0]
        self.assertEqual(approved.get("used_in_frames"), ["frame_1"])

    def test_lock_reference_without_frame_id_uses_entity_slot_usage_id(self):
        save_assets(self.project_id, {
            "characters": [{
                "id": "char_1",
                "name": "角色A",
                "approved_assets": [{
                    "asset_id": "asset_char_A",
                    "url": "/images/mock.png",
                    "used_in_frames": [],
                }],
            }],
            "scenes": [],
            "asset_groups": [],
        })

        resp = self.client.post(
            "/api/assets/lock-reference",
            json={
                "project_id": self.project_id,
                "category": "characters",
                "item_id": "char_1",
                "asset_id": "asset_char_A",
            },
        )
        self.assertEqual(resp.status_code, 200)
        self.assertEqual(resp.json().get("usage_frame_id"), "characters:char_1:main")

        assets = get_assets(self.project_id) or {}
        approved = ((assets.get("characters") or [{}])[0].get("approved_assets") or [{}])[0]
        self.assertIn("characters:char_1:main", approved.get("used_in_frames", []))

    def test_lock_reference_updates_last_used_at(self):
        save_assets(self.project_id, {
            "characters": [{
                "id": "char_1",
                "name": "角色A",
                "approved_assets": [{
                    "asset_id": "asset_char_A",
                    "url": "/images/mock.png",
                    "used_in_frames": [],
                }],
            }],
            "scenes": [],
            "asset_groups": [],
        })

        resp = self.client.post(
            "/api/assets/lock-reference",
            json={
                "project_id": self.project_id,
                "category": "characters",
                "item_id": "char_1",
                "asset_id": "asset_char_A",
                "frame_id": "frame_1",
            },
        )
        self.assertEqual(resp.status_code, 200)

        assets = get_assets(self.project_id) or {}
        approved = ((assets.get("characters") or [{}])[0].get("approved_assets") or [{}])[0]
        self.assertTrue(bool(str(approved.get("last_used_at") or "").strip()))

    def test_switch_asset_to_slot_and_clear_lock_removes_usage(self):
        save_assets(self.project_id, {
            "characters": [{
                "id": "char_1",
                "name": "角色A",
                "approved_assets": [{
                    "asset_id": "asset_char_A",
                    "url": "/images/mock.png",
                    "used_in_frames": [],
                }],
            }],
            "scenes": [],
            "asset_groups": [],
        })

        lock_resp = self.client.post(
            "/api/assets/lock-reference",
            json={
                "project_id": self.project_id,
                "category": "characters",
                "item_id": "char_1",
                "asset_id": "asset_char_A",
                "frame_id": "frame_1",
            },
        )
        self.assertEqual(lock_resp.status_code, 200)

        slot_dir = file_manager.PROJECTS_DIR / self.project_id / "characters" / "char_1"
        slot_dir.mkdir(parents=True, exist_ok=True)
        (slot_dir / "main.png").write_bytes(b"png")

        slot_resp = self.client.post(
            "/api/assets/lock-reference",
            json={
                "project_id": self.project_id,
                "category": "characters",
                "item_id": "char_1",
                "slot": "main",
                "frame_id": "frame_1",
            },
        )
        self.assertEqual(slot_resp.status_code, 200)

        clear_resp = self.client.post(
            "/api/assets/lock-reference",
            json={
                "project_id": self.project_id,
                "category": "characters",
                "item_id": "char_1",
                "frame_id": "frame_1",
            },
        )
        self.assertEqual(clear_resp.status_code, 200)

        assets = get_assets(self.project_id) or {}
        approved = ((assets.get("characters") or [{}])[0].get("approved_assets") or [{}])[0]
        self.assertNotIn("frame_1", approved.get("used_in_frames", []))

    def test_migrate_project_data_cleans_used_in_frames(self):
        save_assets(self.project_id, {
            "characters": [{
                "id": "char_1",
                "name": "角色A",
                "approved_assets": [{
                    "asset_id": "asset_char_A",
                    "url": "/images/mock.png",
                    "used_in_frames": ["frame_1", " frame_1 ", 123, "", "frame_2"],
                }],
            }],
            "scenes": [{
                "id": "scene_1",
                "name": "场景A",
                "approved_assets": [{
                    "asset_id": "asset_scene_A",
                    "url": "/images/mock_scene.png",
                    "used_in_frames": "broken",
                }],
            }],
            "asset_groups": [],
        })

        main.migrate_project_data(self.project_id)
        assets = get_assets(self.project_id) or {}
        char_used = (((assets.get("characters") or [{}])[0].get("approved_assets") or [{}])[0]).get("used_in_frames", [])
        scene_used = (((assets.get("scenes") or [{}])[0].get("approved_assets") or [{}])[0]).get("used_in_frames", [])

        self.assertEqual(char_used, ["frame_1", "frame_2"])
        self.assertEqual(scene_used, [])


if __name__ == "__main__":
    unittest.main()
