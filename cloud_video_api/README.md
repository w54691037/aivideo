# Cloud Video API（云 GPU 视频模型网关）

这个目录提供一套可部署在云 GPU 机器上的视频 API 网关，用来对接你的漫剧系统：

- 提交接口：`POST /v1/videos/submit`
- 状态接口：`GET /v1/videos/tasks/{task_id}`
- 健康检查：`GET /health`

你的本地漫剧系统可直接填写这两个 URL（提交 + 状态）来调用云端模型。

## 1. 适用架构

推荐架构：

1. 云 GPU 运行 ComfyUI + Wan2.2 工作流（真正执行推理）
2. 同机运行本服务（标准化 API、鉴权、状态轮询、视频 URL 输出）
3. 本地漫剧系统调用本服务，不直接对接 ComfyUI

## 2. 云端部署步骤（Ubuntu 示例）

### 2.1 启动 ComfyUI（云 GPU）

```bash
# 仅示例，路径可自定义
mkdir -p /data && cd /data
git clone https://github.com/comfyanonymous/ComfyUI.git
cd ComfyUI
python3 -m venv .venv
source .venv/bin/activate
pip install -r requirements.txt

# 这里按你的模型与节点要求放置 Wan2.2 权重和自定义节点
python main.py --listen 0.0.0.0 --port 8188
```

确认 `http://127.0.0.1:8188` 可访问。

### 2.2 部署 Cloud Video API

```bash
cd /path/to/manga-ai-studio/cloud_video_api
python3 -m venv .venv
source .venv/bin/activate
pip install -r requirements.txt

cp .env.example .env
# 编辑 .env
```

最关键的 `.env` 字段：

- `CLOUD_VIDEO_API_TOKEN`：你自己的网关令牌（前端视频 API Key 填这个）
- `COMFYUI_BASE_URL`：ComfyUI 地址（通常 `http://127.0.0.1:8188`）
- `PUBLIC_BASE_URL`：外网可访问本服务的地址
- `COMFYUI_INPUT_DIR` / `COMFYUI_OUTPUT_DIR`：必须与 ComfyUI 实际目录一致
- `WORKFLOW_TEMPLATE_PATH`：Wan2.2 工作流 JSON
- `WORKFLOW_PROMPT_NODE_ID`：提示词节点 ID
- `WORKFLOW_IMAGE_NODE_ID`：首帧图节点 ID（LoadImage）

启动：

```bash
./start.sh
```

默认监听 `8788` 端口。

## 3. 工作流配置说明（必须做）

1. 在 ComfyUI 中调通你的 Wan2.2 I2V 工作流
2. 导出 API 格式 JSON
3. 覆盖 `workflows/wan22_i2v.json`
4. 在 `.env` 填写对应节点 ID

说明：仓库里自带的 `workflows/wan22_i2v.json` 只是占位模板，不能直接用于生产推理。

## 4. 与漫剧系统对接

在你的漫剧系统「API 配置中心」填写：

- 视频 API Key：`CLOUD_VIDEO_API_TOKEN` 的值
- 视频提交接口 URL：`http://你的云服务器IP:8788/v1/videos/submit`
- 视频状态接口 URL：`http://你的云服务器IP:8788/v1/videos/tasks/{task_id}`

建议在分镜页将视频模型切到 `Wan 2.2` 再测试。

## 5. 自测

```bash
# 健康检查
curl http://127.0.0.1:8788/health

# 提交任务（示例，img_url 用 data URI 或公网图片 URL）
curl -X POST http://127.0.0.1:8788/v1/videos/submit \
  -H "Authorization: Bearer <CLOUD_VIDEO_API_TOKEN>" \
  -H "Content-Type: application/json" \
  -d '{
    "model": "wan2.2-i2v-plus",
    "input": {
      "prompt": "一个动漫少年在雨夜街道回头，镜头缓慢推进",
      "img_url": "https://example.com/first_frame.png"
    },
    "parameters": {"resolution": "1080P"}
  }'
```

拿到 `task_id` 后轮询：

```bash
curl -H "Authorization: Bearer <CLOUD_VIDEO_API_TOKEN>" \
  http://127.0.0.1:8788/v1/videos/tasks/<task_id>
```

当返回包含 `video_url` 时，说明生成完成。

## 6. 生产建议

- 通过 Nginx + HTTPS 暴露 8788
- 防火墙只开放必要端口
- `CLOUD_VIDEO_API_TOKEN` 使用高强度随机字符串
- 定期清理 `COMFYUI_INPUT_DIR` 与 `COMFYUI_OUTPUT_DIR` 历史文件
