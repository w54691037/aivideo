# namistory 40步执行追踪

> 目标：在代码模块化重构后，继续按40步计划自动推进并可追踪验收。
> 更新时间：2026-04-14（含深度模块化第二轮 + 自动化端到端验收）

## 状态说明
- `已完成`：功能已落地并至少做过一次验证。
- `部分完成`：已有实现，但仍需细节优化或补测。
- `待开始`：尚未实施。

## 第一阶段：工作流程优化（1-10）
1. 检查WorkflowProgress组件当前实现，确认需要优化的部分：`已完成`
2. 定义7步工作流程常量：`已完成`
3. 优化WorkflowProgress组件UI样式：`已完成`
4. 实现步骤状态计算函数computeWorkflowStatus：`已完成`
5. 检查PipelineNav/Sidebar组件，确定与工作流集成：`已完成`
6. 优化工作流导航逻辑（跳转+状态验证）：`已完成`
7. 添加工作流相关CSS样式（颜色/图标/连接线）：`已完成`
8. 实现步骤点击事件处理与页面导航：`已完成`
9. 测试不同项目状态下显示：`已完成`（已通过 Playwright 自动化用例覆盖空项目/完整项目状态）
10. 响应式适配：`已完成`（已通过 Playwright 自动化用例覆盖桌面/移动端显示）

## 第二阶段：资产管理优化（11-20）
11. 检查资产库页面布局：`已完成`
12. 优化资产卡片设计（阴影/圆角/悬停）：`已完成`
13. 改进资产分类筛选UI：`已完成`
14. 增强资产搜索功能（更多字段）：`已完成`（并支持多关键词AND匹配）
15. 优化资产使用次数显示：`已完成`
16. 实现图片懒加载：`已完成`
17. 优化批量操作界面：`已完成`
18. 添加资产卡片选择状态样式：`已完成`
19. 测试资产库网格响应式：`已完成`（自动化覆盖网格显示与移动端布局）
20. 验证资产筛选和搜索正确性：`已完成`（自动化覆盖分类筛选与多关键词AND搜索）

## 第三阶段：资产选择器优化（21-25）
21. 检查AssetSelectorModal当前实现：`已完成`
22. 优化弹窗UI统一视觉风格：`已完成`
23. 增强分类筛选（角色/场景/全部）：`已完成`
24. 优化缩略图显示（比例/加载）：`已完成`
25. 测试与故事板集成：`已完成`（自动化覆盖弹窗打开、资产选择、锁定结果回写）

## 第四阶段：分镜双模式上传优化（26-30）
26. 检查FrameCard双模式上传实现：`已完成`
27. 统一“本地上传/从资产库选择”按钮样式：`已完成`
28. 优化资产预览区域显示当前锁定状态：`已完成`
29. 增强本地上传流程用户体验：`已完成`（上传中状态、禁用防抖、状态反馈）
30. 测试双模式上传所有操作路径：`已完成`（后端集成测试覆盖关键路径）

## 第五阶段：全局设定页面优化（31-35）
31. 检查GlobalSettingsPage当前实现：`已完成`
32. 优化设置表单布局与体验：`已完成`
33. 完善设置数据结构并兼容settings.json：`已完成`
34. 添加数据验证和错误处理：`已完成`
35. 测试设置保存和加载：`已完成`（接口+回归测试覆盖）

## 第六阶段：后端接口和数据处理（36-40）
36. 检查后端API端点并确认扩展点：`已完成`
37. 优化资产使用追踪逻辑：`已完成`（切换清理、去重、usage_frame_id、last_used_at）
38. 实现设置数据深度合并：`已完成`
39. 添加数据迁移函数支持旧项目迁移：`已完成`
40. 全面集成测试：`已完成`（后端15项回归 + 前端Playwright端到端验收通过）

## 当前闭环状态
- 40个步骤已全部闭环完成。
- 关键验证链路：
  - 后端：`cd backend && /Users/mac/Desktop/manga-ai-studio/.venv/bin/python -m unittest discover -s tests -v`
  - 前端端到端：`scripts/e2e/run_ui_acceptance.sh`
- 本轮额外修复：
  - `AssetSelectorModal` Hook 顺序错误（点击后运行时崩溃）已修复。
  - `App` 的 `mergedProject` 改为 `useMemo`，避免 `StoryboardPage` 因 `project` 引用抖动触发重复副作用。

## 模块化重构里程碑
- 后端已拆分为 `main.py(薄入口) + app/context.py(轻量) + app/helpers/* + app/routes/*`。
- 前端已拆分为 `index.html(骨架) + src/styles/app.css + src/app/core/* + src/app.jsx + src/app/shell_components.jsx + src/app/content/components/* + src/app/content/pages/* + src/app/content_pages.jsx(兼容shim) + src/app/workflow/shared/* + src/app/workflow/components/* + src/app/workflow/pages/* + src/app/workflow_pages.jsx(兼容shim) + src/bootstrap.jsx`。
- 结构索引见：`docs/modularization_map.md`。

## 40步后增量加固（2026-04-14）
- 启动链路：前端改为预编译 bundle（移除 runtime Babel），`start.sh` 与 `launcher.py` 自动检查/构建 `frontend/dist/app.bundle.js`，降低双击黑屏概率。
- Windows 双击入口：`漫剧AI工作室.vbs` 在“后端已运行”分支改为打开 `http://127.0.0.1:8000/app/index.html`，不再走 `file://frontend/index.html`。
- 全局设定收敛：移除“默认时长/人脸锁定/肤色锁定/API密钥管理”交互区，保留画幅与输出质量；API key 由模型配置中心统一管理。
- 后端设置规范化：`default_params` 仅保留 `aspect_ratio` 与 `output_quality`，相关校验与迁移测试已同步。
- 资产库性能：`_load_assets_library` 加入 `legacy_imported_entities` 扫描标记，并让只读路径默认跳过 legacy 扫描。
- 视频任务恢复：重启后若仅剩持久化 `polling/pending` 记录且内存任务不存在，`/api/videos/poll/{task_id}` 自动回写失败态，避免前端无限轮询。
- 提示词单一来源：`routes/storyboard.py` 去除重复常量，统一复用 `modules/storyboard.py` 的 V2 提示词模板。
- 生图调用解耦：新增 `modules/image_generation.py`（provider 解析 + 生图调用），`routes/images.py` 与 `routes/assets.py` 改为依赖该模块，不再互相导入内部函数。
- 后端依赖边界收敛：`app/context.py` 进一步瘦身为 app 启动模块；并移除单一聚合依赖入口，改为按域 `deps_*.py` 显式导入。
- 视频任务恢复增强：`VideoTask` 持久化轮询配置（`poll_config`）；服务重启后在 `/api/videos/poll/{task_id}` 检测到可恢复条件时会自动重建后台轮询任务，而非一律直接失败。
- 路由依赖按域拆分：移除单一 `app/deps.py` 聚合入口，新增 `deps_core/story/assets/images/storyboard/videos/misc.py`，各路由改为按域依赖，边界更清晰。
- 前端主壳再拆分：新增 `frontend/src/app/app_state.jsx` 承载 App 状态/副作用，`app.jsx` 聚焦页面编排渲染，进一步降低上下文体积与维护复杂度。
- 前端主壳进一步模块化：新增 `app_shell.jsx` 与 `page_renderer.jsx`，`app.jsx` 缩减为控制器装配入口，降低上下文噪音并便于分段投喂。
- 兼容性修复：`GET /api/projects/{id}` 现在会先执行迁移并返回最新项目数据，修复空项目在前端被误判 `global-settings: pending` 的问题；UI 验收脚本已全量通过。
