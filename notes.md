# Notes: 项目审阅与优化

## Scope

- 项目路径：`/Users/mac/Desktop/manga-ai-studio`
- 审阅目标：检查当前项目问题，记录发现，并优先修复可验证、低风险的问题。
- 约束：工作区已有大量未提交改动，本轮不回退非本次修改。

## Initial Observations

- 后端入口为 `backend/main.py`，通过导入 `app.routes.*` 注册路由。
- 项目没有发现 `package.json`，前端构建主要依赖 `scripts/build_frontend_bundle.sh`。
- Python 依赖分布在根目录、`backend/`、`cloud_video_api/` 和 `zhishiku/prompt-kb-service/`。
- 当前 git 工作区已有大量修改、删除和新增文件。

## Findings

- 根目录 `.venv` 与 `backend/venv` 均未安装 `pytest`，因此本轮使用 Python 内置 `unittest` 运行现有测试。
- 前端 bundle 构建链路可用，`scripts/build_frontend_bundle.sh` 能成功生成 `frontend/dist/app.bundle.js`。
- 后端应用可正常导入，当前注册路由数量为 104。
- 源码编译检查通过。首次误扫 `backend/venv` 时第三方 SDK 包存在 Python 3.14 语法错误，排除虚拟环境后项目源码无编译错误。
- 测试初始失败 5 项：
  - 图片服务配置测试仍按旧接口解包 `resolve_image_provider` 的 2 个返回值；当前实现返回 `(provider, endpoint, model_name)`。
  - 工作流状态只检查旧版平铺 `storyboard.frames`，没有识别新版 `storyboard.chapters[].frames`。
  - 视频资产同步只从旧版平铺分镜读取帧元数据，且优先使用视频记录里的旧章节名，导致章节目录和 `local_url` 不会跟随分镜更新。

## Fix Log

- `backend/app/helpers/settings_ops.py`：工作流状态增加对新版章节分镜结构的识别。
- `backend/modules/folder_manager.py`：视频同步帧元数据增加对 `chapters[].frames` 的兼容；章节名优先使用分镜帧上的最新章节。
- `backend/modules/video_model_adapter.py`：中转视频适配器开始使用 `public_base_url` 输出公网参考图 URL；需要转 data URI 的适配器优先读取本地 `/images/...` 路径，避免固定端口 URL 失效。
- `backend/tests/test_image_generation.py`：同步 `resolve_image_provider` 当前三元返回值的测试断言。

## Verification

- 后端测试：`/Users/mac/Desktop/manga-ai-studio/.venv/bin/python -m unittest discover -s tests -p 'test*.py' -v`，26 项通过。
- 源码编译：排除虚拟环境后，`backend`、`cloud_video_api`、`launcher.py` 编译通过。
- 前端构建：`./scripts/build_frontend_bundle.sh` 通过，已生成 `frontend/dist/app.bundle.js`。
