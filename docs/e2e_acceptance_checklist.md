# 端到端验收清单（针对未闭环步骤）

## 覆盖步骤
- 第9步：工作流在不同项目状态下显示
- 第10步：工作流响应式适配
- 第19步：资产库网格响应式
- 第20步：资产筛选与搜索正确性
- 第25步：AssetSelectorModal 与分镜页集成
- 第40步：全功能协同验证

## 测试环境
1. 一键自动验收（推荐）：`scripts/e2e/run_ui_acceptance.sh`
2. 手工启动后端：`cd backend && /Users/mac/Desktop/manga-ai-studio/.venv/bin/python main.py`
3. 手工打开前端：`http://127.0.0.1:8000/app/index.html`

## 用例清单
1. 空项目工作流状态
- 新建项目，不导入任何数据
- 预期：`global-settings` 可进入；`story/assets/asset-library/storyboard/video` 为 pending；`preview` 可见

2. 完整项目工作流状态
- 依次完成：全局设定、故事、资产提取、资产入库、分镜生成、视频生成
- 预期：工作流状态按步骤变更为 completed，导航可点击并正确跳转

3. 资产库筛选与搜索
- 分类切换：全部/角色/场景
- 搜索输入：`asset_id`、实体名、来源、多关键词（空格分隔）
- 预期：结果为 AND 匹配，数量变化正确，无结果时显示提示文案

4. 资产库响应式
- 宽度：>=1280、768-1279、<=767 三档
- 预期：筛选胶囊、搜索框、批量工具栏与卡片网格无重叠/截断

5. 分镜双模式上传集成
- 在分镜卡中分别执行：本地上传、资产库选择
- 预期：按钮出现“处理中/锁定中”状态；完成后锁定状态与缩略图更新

6. 资产使用追踪一致性
- 同一资产在同一 frame 重复锁定
- 切换资产 / 切换到 slot / 取消锁定
- 预期：`used_in_frames` 不重复、切换后旧引用清理、`last_used_at` 更新

7. 全局设定保存流程
- 修改字段后保存，再刷新重载
- 预期：保存按钮状态准确（未修改显示“已保存”），数据回填一致

8. 故事板与视频联动
- 生成分镜 -> 单镜头生成视频 -> 预览
- 预期：视频预览区展示状态、异常提示、下载入口正常

## 自动化回归（已实现）
- 后端回归：`cd backend && /Users/mac/Desktop/manga-ai-studio/.venv/bin/python -m unittest discover -s tests -v`
- 前端端到端：`scripts/e2e/run_ui_acceptance.sh`
- 当前结果（2026-04-13）：后端 15 项通过 + 前端 7 个验收场景通过

## 自动化脚本清单
- 数据夹具生成：`scripts/e2e/prepare_fixture.py`
- UI 验收脚本：`scripts/e2e/ui_acceptance.mjs`
- 统一执行入口：`scripts/e2e/run_ui_acceptance.sh`
