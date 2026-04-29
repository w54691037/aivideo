"""
Storyboard routes — barrel import.

子模块按 side-effect 导入以注册 @app.get/post 装饰器。
"""
import app.routes._storyboard_settings  # noqa: F401 — settings CRUD
import app.routes._storyboard_gen       # noqa: F401 — generate endpoints
import app.routes._storyboard_assist    # noqa: F401 — assistant/template/translate/retry
