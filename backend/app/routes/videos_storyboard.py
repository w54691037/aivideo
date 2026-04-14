"""Compatibility shim: keep old import path while routes are split by domain."""

import app.routes.videos as _videos  # noqa: F401
import app.routes.storyboard as _storyboard  # noqa: F401
