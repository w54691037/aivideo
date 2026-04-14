# 漫剧AI工作室 使用说明

## 环境要求

- Python 3.11+（必须）
- 现代浏览器（Chrome / Edge 推荐）
- Node.js（仅前端预编译时需要，推荐 18+）
- Claude API Key（在 https://console.anthropic.com 申请）

## 快速启动

### Windows
双击 `start.bat`，首次运行自动安装依赖（约 1-2 分钟）。
安装完成后系统托盘出现图标，浏览器自动打开界面。

### macOS / Linux
```bash
chmod +x start.sh
./start.sh
```
`start.sh` 会自动检查前端预编译产物（`frontend/dist/app.bundle.js`），缺失时会尝试构建。

## 托盘图标说明

启动成功后，任务栏（Windows）或菜单栏（macOS）会出现「漫」字图标：

| 图标颜色 | 含义 |
|---------|------|
| 绿色边框 | 后端运行中，可正常使用 |
| 红色边框 | 后端已停止 |

**右键托盘图标菜单：**
- 🎬 打开界面 — 在浏览器中打开工作台
- 🔄 重启后端 — 后端异常时可重启
- ❌ 退出 — 停止后端并退出托盘

> 关闭浏览器不会停止后端，需要从托盘退出才会完全停止。

## 使用流程

### 1️⃣ 创建或上传项目
- 点击左侧「＋ 新建项目」从零开始创作
- 或点击「📄 上传剧本」上传已有剧本（txt/docx/pdf）

### 2️⃣ 填写 API Key
在「API 配置中心」填写：
- 文本模型 API Key
- 图片模型 API Key
- 视频模型 API Key + 视频提交接口 URL（可选填状态查询接口 URL）

### 3️⃣ 剧本创作
- 选择题材、填写主题和大纲
- 点击「生成剧本」，AI 自动创作并分章节

### 4️⃣ 素材提取 & 图片管理
- 点击「提取素材」，AI 自动提取角色和场景
- 在素材页先确定项目统一画幅（16:9 / 9:16）
- 每个角色卡片右侧有三视图图片槽（正面/侧面/背面）
- 填写即梦 API Key 后可一键生图，或手动上传
- 点击图片可放大查看，下载按钮自动命名
- 角色图、场景图会按统一画幅生成，后续视频提示词沿用同一比例

### 5️⃣ 分镜生成
- 选择提示词风格模板（仿真人写实/2D动漫风/古风水墨等）
- AI 自动提取全局基底（可手动编辑）
- 选择目标视频模型（`Seedance 2.0` / `Wan 2.2`）
- 选择统一输出画幅（`16:9 横屏` / `9:16 竖屏`）
- 点击「生成分镜」，输出连贯的中文导演语言提示词
- 分镜提示词强制全中文，并写入统一画幅约束
- 每格分镜点击即可复制：
  - Seedance：复制 `提示词 + @素材引用`
  - Wan：复制 `JSON请求体（input.prompt + input.img_url）`
- 每个分镜卡可直接点击「生成视频」：
  - 系统直接调用视频 API（无需手工粘贴返回 URL）
  - 自动轮询任务、自动下载结果到本地
  - 自动回填到该分镜卡片旁边实时预览
  - 生成视频保存在 `projects/<project_id>/videos/`

## 云 GPU 部署视频模型（推荐）

如果本地机器显卡不足，建议把视频模型部署到云 GPU，再由本地工作室调用云端 API。

- 云端部署文档：`cloud_video_api/README.md`
- 部署后在「API 配置中心」填写：
  - 视频 API Key：云端 `CLOUD_VIDEO_API_TOKEN`
  - 视频提交接口 URL：`http://云服务器IP:8788/v1/videos/submit`
  - 视频状态接口 URL：`http://云服务器IP:8788/v1/videos/tasks/{task_id}`

## 文件结构

```
manga-ai-studio/
├── backend/            后端服务
│   ├── main.py
│   ├── requirements.txt
│   ├── templates/      提示词风格模板（可直接编辑 txt 文件）
│   │   ├── 仿真人写实.txt
│   │   ├── 2D动漫风.txt
│   │   ├── 萌宠动物主角.txt
│   │   ├── 古风水墨.txt
│   │   ├── 科幻赛博朋克.txt
│   │   └── 空白自定义.txt
│   └── modules/
├── frontend/
│   ├── index.html
│   ├── dist/           前端预编译产物（app.bundle.js）
│   └── src/            前端源码（jsx/css）
├── projects/           项目数据（自动创建）
├── scripts/
│   └── build_frontend_bundle.sh  前端预编译脚本
├── launcher.py         托盘启动器
├── start.bat           Windows 启动脚本
├── start.sh            macOS/Linux 启动脚本
└── README.md
```

## 常见问题

**Q: 托盘图标没有出现？**
检查任务栏右下角隐藏图标区（Windows 点击 ^ 展开）。
macOS 检查菜单栏右侧。

**Q: 浏览器没有自动打开？**
在浏览器手动访问：`http://127.0.0.1:8000/app/index.html`

**Q: 后端启动超时？**
检查 8000 端口是否被其他程序占用。
右键托盘 → 重启后端。

**Q: 即梦生图 API Key 从哪里获取？**
登录火山引擎控制台 → 视觉智能 API → 创建 Access Key。

**Q: 提示词模板如何更新？**
直接编辑 `backend/templates/` 里的 txt 文件，保存后立即生效。
也可以在分镜页「查看/编辑」选项卡里在线编辑。
