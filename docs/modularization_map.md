# 模块化结构地图（重构后）

## 后端
- 入口：`backend/main.py`（薄入口，兼容旧导入）
- 应用上下文：`backend/app/context.py`
  - 仅保留 `app` 启动、静态挂载、启动迁移（轻量）
- 核心运行模块：`backend/app/core/`
  - `pipeline_events.py`：SSE 管道事件订阅与发布
- 后端辅助模块：`backend/app/helpers/`
  - `settings_ops.py`：设置归一化、校验、迁移、工作流状态计算
  - `assets_ops.py`：资产库与锁定引用相关通用函数
  - `project_ops.py`：项目配置读取（模型/画幅）与资产库阶段事件发布
- 后端依赖分层（按路由域显式导入）：`backend/app/deps_*.py`
  - `deps_core.py`
  - `deps_story.py`
  - `deps_assets.py`
  - `deps_images.py`
  - `deps_storyboard.py`
  - `deps_videos.py`
  - `deps_misc.py`
- 后端能力模块：`backend/modules/`
  - `image_generation.py`：图片 provider 解析与生图调用（含 dreamina 实现）
- 路由模块：`backend/app/routes/`
  - `core.py`：项目、设置、任务、SSE 管道事件
  - `story.py`：剧本上传/生成/续写/改编
  - `assets.py`：资产提取、资产库、生成/审批、资产组
  - `images.py`：图片上传、锁定、角色/场景生图
  - `videos_storyboard.py`：视频接口、分镜规划与生成
  - `misc.py`：模板、模型配置、项目设定、风格、文件夹
- 路由总量已拆分完成，后续新增接口按 `routes/*.py` 归类扩展

## 前端
- 入口页面：`frontend/index.html`（仅保留HTML骨架与资源引入）
- 样式：`frontend/src/styles/app.css`
- React 主壳：`frontend/src/app.jsx`（主 App 编排）
- React App 状态控制：`frontend/src/app/app_state.jsx`（项目/工作流/API 运行态与副作用）
- React App 壳组件：`frontend/src/app/app_shell.jsx`（整体布局与弹窗容器）
- React 页面路由渲染：`frontend/src/app/page_renderer.jsx`（按 page 映射具体页面组件）
- React 核心常量：`frontend/src/app/core/constants.jsx`
- React 核心 hooks：`frontend/src/app/core/hooks.jsx`
- React 核心 helpers：`frontend/src/app/core/helpers.jsx`
- React 壳组件：`frontend/src/app/shell_components.jsx`（Sidebar/Modal/Toasts）
- React 内容组件：`frontend/src/app/content/components/*`
  - `zoom_overlay.jsx`
  - `char_img_slot.jsx`
  - `scene_img_slot.jsx`
- React 内容页面：`frontend/src/app/content/pages/*`
  - `story_page.jsx`
  - `assets_page.jsx`
  - `global_settings_page.jsx`
  - `asset_library_page.jsx`
- React 内容兼容 shim：`frontend/src/app/content_pages.jsx`
- React 工作流共享：`frontend/src/app/workflow/shared/video_utils.jsx`
- React 工作流组件：`frontend/src/app/workflow/components/*`
  - `asset_selector_modal.jsx`
  - `workflow_progress.jsx`
  - `frame_card.jsx`
- React 工作流页面：`frontend/src/app/workflow/pages/*`
  - `storyboard_page.jsx`
  - `text_import_page.jsx`
  - `video_preview_page.jsx`
- React 兼容 shim：`frontend/src/app/workflow_pages.jsx`（仅保留历史路径兼容）
- React 挂载入口：`frontend/src/bootstrap.jsx`
- 旧单体备份：`frontend/index.html.bak`

## 上下文投喂建议
1. 先发本文件（结构地图）
2. 再发目标模块文件（单个或少量）
3. 最后发本次 `git diff` 或关键函数片段
