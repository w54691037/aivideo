# 前端逐文件职责地图

> 构建系统（`build_frontend_bundle.sh`）按以下顺序将 `src/` 下 JSX 文件拼接为 IIFE 包，
> 顺序即依赖顺序——前面的文件定义的全局函数对后面的文件可见。
> `frame_card.jsx`（891 行）因组件内部状态耦合度高，暂保留为单个文件，不做进一步拆分。

## 引导层

| 文件 | 职责 |
|------|------|
| `bootstrap.jsx` | 入口：DOMContentLoaded 后初始化 React 渲染，挂载 `<App />` 到 `#root` |
| `app.jsx` | 顶层 `<App>` 组件：管理 toast 列表、项目列表、当前项目/页面的 state；组合 Toasts + AppShell |

## 核心层

| 文件 | 职责 |
|------|------|
| `app/core/constants.jsx` | 全局常量：`API` 地址、`NAV` 导航定义、`DEFAULT_VIDEO_MODEL_OPTIONS` 等 |
| `app/core/hooks.jsx` | 自定义 Hooks：`useTaskProgress()`（SSE 进度订阅）、`useVideoPoll()`（视频轮询） |
| `app/core/helpers.jsx` | 纯工具函数：`getAspectMeta()`、`getWorkflowStatusIcon()`、`resolveVideoUrl()`、`appendAspectConstraint()`、`resolveLockReference()`、`getLockDisplayText()`、`toDataUriFromUrl()` 等 |

## Shell 层（框架组件）

| 文件 | 职责 |
|------|------|
| `app/error_boundary.jsx` | React 错误边界组件，捕获子组件渲染异常并显示降级 UI |
| `app/app_shell.jsx` | `<AppShell>` 布局框架：PC 端渲染 Sidebar + 页面内容，移动端渲染 MobileProjectBar + MobileNav |
| `app/app_state.jsx` | `<AppStateProvider>` + `<AppStateContext>`：全局应用状态的 Context 提供者，供子页面跨组件共享数据（toast、当前项目、模型配置等） |
| `app/page_renderer.jsx` | `<PageRenderer>`：根据 `pageName` 分发到对应页面组件（StoryPage、AssetsPage、StoryboardPage 等） |
| `app/content_pages.jsx` | 内容页面"壳"组件：读取 Context 中的项目数据、初始化各项状态，负责分发到各个内容子页并传递统一的 props |
| `app/workflow_pages.jsx` | 工作流页面"壳"组件：与 content_pages 类似，为 workflow 页面提供项目数据与状态管理 |

## Shell 组件层（`shell_components/`）

| 文件 | 职责 |
|------|------|
| `shell_components/basics.jsx` | `<CopyBox>` 点击复制文本组件；`<Toasts>` 通知列表渲染组件 |
| `shell_components/sidebar.jsx` | `<Sidebar>` 侧边栏：项目选择/新建/删除、模型配置入口、全局设定、剧本创作、项目基线设置（画幅/质量/风格）、Pipeline 导航 |
| `shell_components/mobile.jsx` | `<MobileProjectBar>` 顶部项目切换条；`<MobileNav>` 底部导航栏 |
| `shell_components/api_settings.jsx` | `<ApiSettingsModal>` API 配置模态框：文本/图片/视频模型的多提供商 Key 管理、中转地址、连接测试 |
| `shell_components/modals.jsx` | `<DeleteProjectModal>` 删除确认弹窗；`<NewProjectModal>` 新建项目弹窗；`<UploadScriptModal>` 上传剧本解析弹窗 |

## 工作流页面层（`workflow/`）

### pages/

| 文件 | 职责 |
|------|------|
| `workflow/pages/text_import_page.jsx` | `<TextImportPage>` 文本导入页：上传 txt/docx/pdf 剧本，调用后端解析并创建项目 |
| `workflow/pages/storyboard_page.jsx` | `<StoryboardPage>` 分镜生成页：风格锚定、提示词规则编辑、章节选择、生成分镜（generateDirect）、单帧重生成、视频生成/预览/删除、模型/画幅/分辨率切换 |
| `workflow/pages/video_preview_page.jsx` | `<VideoPreviewPage>` 视频预览页：展示已生成的视频列表，支持播放和下载 |

### components/

| 文件 | 职责 |
|------|------|
| `workflow/components/storyboard_nav.jsx` | `<StoryboardNav>` 分页章节导航组件：章节分组列表、帧序号、剧本正文折叠 |
| `workflow/components/frame_card.jsx` | `<FrameCard>` 分镜卡片组件：提示词编辑/AI 优化/AI 生成、英文翻译、参考图管理（上传/资产库选择/锁定/清除/多图）、视频生成与预览（3 槽位） |
| `workflow/components/asset_selector_modal.jsx` | `<AssetSelectorModal>` 资产库选择模态框：从资产库中选择角色/场景图片作为参考图锁定 |
| `workflow/components/workflow_progress.jsx` | `<WorkflowProgress>` 工作流进度栏：展示 Pipeline 各阶段的完成状态 |

### shared/

| 文件 | 职责 |
|------|------|
| `workflow/shared/video_utils.jsx` | 视频工具函数：`buildReferenceUploadKey()`、`resolveVideoUrl()` 等 |

## 内容页面层（`content/`）

### pages/

| 文件 | 职责 |
|------|------|
| `content/pages/story_page.jsx` | `<StoryPage>` 剧本创作页：编辑/保存剧本、AI 生成剧本（SSE 流式）、上传剧本、选择模板、管理章节 |
| `content/pages/assets_page.jsx` | `<AssetsPage>` 素材总控页面：拆分提取、目标管理、工作台三大模块的布局与 Tab 切换 |
| `content/pages/assets_extract_panel.jsx` | `<AssetsExtractPanel>` 素材提取面板：从剧本文字中提取角色和场景列表，支持自定义中文名、分人物/场景查看 |
| `content/pages/assets_goal_helpers.jsx` | `<AssetGoalSelector>` 目标选择组件：选择各章的人物和场景出镜目标 |
| `content/pages/assets_goal_board.jsx` | `<AssetGoalBoard>` 目标看板：展示每章的角色/场景目标、已出镜次数与缺失标记 |
| `content/pages/assets_workbench_panel.jsx` | `<AssetsWorkbenchPanel>` 素材工作台：角色/场景图生成、参考图管理、锁定选项、高级参数（image-to-image/换装）、批量生成 |
| `content/pages/asset_target_helpers.jsx` | `<AssetTargetPanel>` 出镜目标面板：为每章节指定出场角色和场景，管理已出镜/未出镜状态 |
| `content/pages/asset_target_studio_components.jsx` | `<TargetResultCards>` 结果卡片、`<TargetUploadSourcePicker>` 上传来源选择、`<TargetApprovedAssetsGrid>` 资产库网格 |
| `content/pages/asset_target_studio_page.jsx` | `<AssetTargetStudioPage>` 素材目标工作室：生成目标角色/场景图、评估满意/不满意、批量操作 |
| `content/pages/asset_library_helpers.jsx` | `<AssetItemCard>` 资产库条目卡片、`<AssetGroupPanel>` 资产组面板、filter/sort 过滤排序逻辑 |
| `content/pages/asset_library_page.jsx` | `<AssetLibraryPage>` 资产库页面：按角色/场景/资产组分类浏览、搜索筛选、上传/删除资产图 |
| `content/pages/global_settings_page.jsx` | `<GlobalSettingsPage>` 全局设定页：知识库桥接开关与地址、工作流、API Key 持久化、默认参数 |
| `content/pages/knowledge_base_page.jsx` | `<KnowledgeBasePage>` 知识库管理页：知识库状态、列表浏览/语义检索、条目编辑与维护、重建索引 |
| `content/pages/knowledge_ingest_panel.jsx` | `<QuickIngestPanel>` 知识库快速入库面板：文字/链接/截图三种模式，支持元数据标签分类 |

### components/

| 文件 | 职责 |
|------|------|
| `content/components/zoom_overlay.jsx` | `<ZoomOverlay>` 图片放大预览遮罩组件 |
| `content/components/char_img_slot.jsx` | `<CharImgSlot>` 角色图片槽位组件：显示角色不同朝向的图像 |
| `content/components/scene_img_slot.jsx` | `<SceneImgSlot>` 场景图片槽位组件：显示场景预览图 |

## 重命名/移动记录

| 原文件 | 新位置 | 日期 |
|--------|--------|------|
| `shell_components.jsx` | → `shell_components/basics.jsx` + `sidebar.jsx` + `mobile.jsx` + `api_settings.jsx` + `modals.jsx` | 2026-04-24 |
| `knowledge_base_page.jsx`（含内联 QuickIngestPanel） | → 提取 `knowledge_ingest_panel.jsx`，KB 页面瘦身 | 2026-04-24 |
| `storyboard_page.jsx`（含内联导航） | → 提取 `storyboard_nav.jsx` | 2026-04-24 |
| `asset_target_studio_page.jsx`（含内联结果卡片/上传选择/资产网格） | → 提取 `asset_target_studio_components.jsx` | 2026-04-24 |
