# 漫剧 AI 工作室

面向“剧本 -> 素材 -> 分镜 -> 视频”的一体化本地工作台。

## 1. 运行方式

### 普通用户（推荐）
- Windows: 双击 `start.bat`
- macOS/Linux: 运行 `./start.sh`

启动器会完成这些事：
- 检查/安装 Python 依赖
- 检查前端 bundle（缺失时自动执行 `scripts/build_frontend_bundle.sh`）
- 自动尝试拉起桌面独立知识库服务 `~/Desktop/prompt-kb-service`（若存在）
- 拉起后端并打开浏览器 `http://127.0.0.1:8000/app/index.html`

### 开发者手动运行
```bash
cd backend
python -m venv venv
source venv/bin/activate
pip install -r requirements.txt
python main.py
```

前端修改后手动重打包：
```bash
./scripts/build_frontend_bundle.sh
```

## 2. 核心流程

1. 创建项目 / 上传剧本（txt/docx/pdf）
2. 生成或续写剧本
3. 提取角色与场景素材
4. 在生图工作台与目标创作页完成图片生产
5. 生成分镜与视频
6. 资产库管理（按人物/场景文件夹管理素材）
7. 知识库桥接（独立知识库服务 + 主系统自动召回）

## 3. 项目结构（精简）

```text
manga-ai-studio/
├── backend/                # FastAPI 后端
├── frontend/               # 前端页面与样式
├── projects/               # 项目运行数据（每个项目一个目录）
├── scripts/                # 构建与测试脚本
├── cloud_video_api/        # 云端视频 API（可选部署）
├── docs/提示词知识库系统开发文档_V2.md
├── launcher.py             # 托盘/启动控制器
├── start.sh / start.bat    # 一键启动脚本
└── docs/                   # 文档
```

## 4. 本轮整理结果

为降低与 AI 协作时的上下文爆炸，已做文件拆分：
- 新增 `frontend/src/app/content/pages/assets_goal_helpers.jsx`
- 新增 `frontend/src/app/content/pages/asset_library_helpers.jsx`
- 新增 `frontend/src/app/content/pages/asset_target_helpers.jsx`
- `assets_page.jsx` 中“目标看板层级构建/排序”逻辑已抽离到 helper 文件
- `asset_library_page.jsx` 中“筛选/分镜提示/文件夹层级构建”逻辑已抽离到 helper 文件
- `asset_target_studio_page.jsx` 中“分镜解析/形象匹配”逻辑已抽离到 helper 文件
- `scripts/build_frontend_bundle.sh` 已同步纳入新文件

逐文件职责地图已恢复并更新：
- `docs/逐文件职责地图.md`
