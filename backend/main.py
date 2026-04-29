"""Backward-compatible thin entrypoint for the backend app."""

import sys
from pathlib import Path

_BACKEND_DIR = Path(__file__).resolve().parent
if str(_BACKEND_DIR) not in sys.path:
    # Keep imports stable for both:
    # 1) running from repo root (python -m backend.main / uvicorn backend.main:app)
    # 2) running from backend directory (python main.py)
    sys.path.insert(0, str(_BACKEND_DIR))

from app.context import app
from app.helpers.settings_ops import (
    merge_settings,
    _normalize_global_settings,
    _validate_global_settings_payload,
    migrate_project_data,
)

# Register routes for side effects.
import app.routes.core as _routes_core  # noqa: F401
import app.routes.story as _routes_story  # noqa: F401
import app.routes.assets_extract as _routes_assets_extract  # noqa: F401
import app.routes.assets_generate as _routes_assets_generate  # noqa: F401
import app.routes.assets_library as _routes_assets_library  # noqa: F401
import app.routes.images as _routes_images  # noqa: F401
import app.routes.videos_storyboard as _routes_videos_storyboard  # noqa: F401
import app.routes.knowledge_bridge as _routes_knowledge_bridge  # noqa: F401
import app.routes.misc as _routes_misc  # noqa: F401
import app.routes.system as _routes_system  # noqa: F401


if __name__ == "__main__":
    import uvicorn

    uvicorn.run(app, host="0.0.0.0", port=8000)
