# 大文件上下文管理指南

## 目标
在使用其他 AI 工具时，避免一次性喂入超大文件导致上下文溢出。

## 推荐投喂顺序
1. 先发结构地图：`docs/modularization_map.md`
2. 再发目标模块（只发本次要改的文件）
3. 最后发最小 diff（变更片段而非整文件）

## 前端按需投喂
- 主流程与状态管理：`frontend/src/app.jsx`
- 核心常量：`frontend/src/app/core/constants.jsx`
- 核心 hooks：`frontend/src/app/core/hooks.jsx`
- 核心 helpers：`frontend/src/app/core/helpers.jsx`
- 通用壳组件：`frontend/src/app/shell_components.jsx`
- 故事页：`frontend/src/app/content/pages/story_page.jsx`
- 素材工作台：`frontend/src/app/content/pages/assets_page.jsx`
- 全局设定页：`frontend/src/app/content/pages/global_settings_page.jsx`
- 资产库页：`frontend/src/app/content/pages/asset_library_page.jsx`
- 内容组件：`frontend/src/app/content/components/*.jsx`
- 内容兼容 shim：`frontend/src/app/content_pages.jsx`
- 分镜与视频共享工具：`frontend/src/app/workflow/shared/video_utils.jsx`
- 分镜组件：`frontend/src/app/workflow/components/frame_card.jsx`
- 资产选择器：`frontend/src/app/workflow/components/asset_selector_modal.jsx`
- 工作流进度条：`frontend/src/app/workflow/components/workflow_progress.jsx`
- 分镜主页面：`frontend/src/app/workflow/pages/storyboard_page.jsx`
- 文本导入页：`frontend/src/app/workflow/pages/text_import_page.jsx`
- 视频预览页：`frontend/src/app/workflow/pages/video_preview_page.jsx`
- 兼容 shim：`frontend/src/app/workflow_pages.jsx`
- 挂载入口：`frontend/src/bootstrap.jsx`
- 样式问题：`frontend/src/styles/app.css`
- 页面加载/脚本顺序：`frontend/index.html`

## 后端按需投喂
- 路由入口分发：`backend/main.py`
- 共享上下文：`backend/app/context.py`
- 设置与迁移能力：`backend/app/helpers/settings_ops.py`
- 资产库与引用锁能力：`backend/app/helpers/assets_ops.py`
- 具体功能路由：`backend/app/routes/*.py`
- 数据层：`backend/modules/file_manager.py`

## 最小上下文原则
- 不要一次粘贴整仓库。
- 优先只给：问题描述 + 1~2个相关文件 + 报错栈。
- 有历史改动时，优先贴 `git diff` 片段。

## 本地自动验收命令
- 后端回归：
  - `cd backend && /Users/mac/Desktop/manga-ai-studio/.venv/bin/python -m unittest discover -s tests -v`
- 前端端到端：
  - `scripts/e2e/run_ui_acceptance.sh`
