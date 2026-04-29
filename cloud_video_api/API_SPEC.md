# Cloud Video API 合约

## 概述

Manga AI Studio 系统发送视频生成请求到云 API，云 API 调度 LTX 2.3（或其他视频模型）执行生成，返回结果。系统负责轮询和下载视频。

## 接口

### 1. 提交视频生成任务

```
POST /v1/video/jobs
Authorization: Bearer <token>
Content-Type: application/json
```

**请求体：**

```json
{
  "prompt": "殷绯月走向窗边，矮胖乞丐蹲在角落。镜头时长：6秒。",
  "negative_prompt": "多余的手,多余的手指,多余的手臂,多余的脸,多余的嘴,双嘴,双脸,嘴长在身体上,脸部错位,五官错位,身体融合,多人身体粘连,肢体穿插,畸形手,错误手指数量,人物身份混乱,角色混合,多人融合,换脸,闪烁,跳帧,模糊,低清晰度,画风混乱,AI artifacts",
  "images": [
    "data:image/png;base64,iVBORw0KGgoAAAANSUhEUg...",
    "data:image/png;base64,iVBORw0KGgoAAAANSUhEUg...",
    "data:image/png;base64,iVBORw0KGgoAAAANSUhEUg..."
  ],
  "width": 720,
  "height": 1280
}
```

| 字段 | 类型 | 必需 | 说明 |
|------|------|------|------|
| `prompt` | string | 是 | 视频提示词，尾部已包含镜头时长 |
| `negative_prompt` | string | 否 | 如为空，服务端应使用默认值 |
| `images` | array[string] | 否 | 多张参考图，data URI 格式（可能是 0~6 张） |
| `width` | int | 是 | 视频宽，当前传 720 |
| `height` | int | 是 | 视频高，当前传 1280 |

> **关于 images：**
> - 可能是 0 张（无参考图）、1 张、或多张
> - 格式始终为 `data:image/{png/jpeg};base64,{base64字符串}`
> - 服务端应能正确处理任意数量的图片

**立即返回响应：**

```json
{
  "job_id": "a1b2c3d4-e5f6-7890-abcd-ef1234567890",
  "status": "polling"
}
```

| 字段 | 类型 | 说明 |
|------|------|------|
| `job_id` | string | 唯一任务 ID，后续轮询使用 |
| `status` | string | 固定为 `"polling"` |

---

### 2. 查询任务状态

```
GET /v1/video/jobs/{job_id}
Authorization: Bearer <token>
```

**生成中：**

```json
{
  "job_id": "a1b2c3d4-e5f6-7890-abcd-ef1234567890",
  "status": "polling"
}
```

**生成完成：**

```json
{
  "job_id": "a1b2c3d4-e5f6-7890-abcd-ef1234567890",
  "status": "done",
  "video_url": "https://your-storage.example.com/output.mp4"
}
```

**生成失败：**

```json
{
  "job_id": "a1b2c3d4-e5f6-7890-abcd-ef1234567890",
  "status": "failed",
  "error": "模型推理超时"
}
```

| 字段 | 类型 | 说明 |
|------|------|------|
| `job_id` | string | 任务 ID |
| `status` | string | `"polling"` / `"done"` / `"failed"`，**必须严格按照这三个值，不可用其他写法** |
| `video_url` | string | status=done 时必填，可下载的 mp4 URL |
| `error` | string | status=failed 时必填，错误描述 |

**`status` 值严格限制：**

| 值 | 含义 |
|----|------|
| `"polling"` | 生成中，系统会继续轮询 |
| `"done"` | 生成完成，同时返回 `video_url` |
| `"failed"` | 生成失败，同时返回 `error` |

> 不要使用 `success`、`complete`、`running`、`pending`、`error` 等其他值，系统只识别以上三种。

---

### 3. 健康检查

```
GET /health
```

**响应：**

```json
{"status": "ok"}
```

---

## 系统行为说明（给 codex 参考）

1. **negative_prompt 建议默认值：**
   ```
   多余的手,多余的手指,多余的手臂,多余的脸,多余的嘴,双嘴,双脸,嘴长在身体上,脸部错位,五官错位,身体融合,多人身体粘连,肢体穿插,畸形手,错误手指数量,人物身份混乱,角色混合,多人融合,换脸,闪烁,跳帧,模糊,低清晰度,画风混乱,AI artifacts
   ```

2. **seed：** 服务端每次自动生成随机 seed，系统不传 seed 参数。

3. **video_url 要求：**
   - 必须是一个直接可下载的 mp4 文件 URL（HTTP GET 直接返回文件流）
   - 建议上传到对象存储（OSS/S3）返回 CDN URL
   - video_url 有效期建议至少 30 分钟（系统可能稍后才下载）

4. **超时：**
   - 系统默认轮询 600 秒（10 分钟）
   - 如果超过 10 分钟未完成会被判定为超时
   - 建议服务端内部设置合理超时，超时后返回 `status: "failed"`

5. **认证方式：**
   - 固定 Bearer Token
   - Token 在系统配置中设定

---

## Token

```
manga_ltx_2026_633ef5b0029a68a7daca01f12a2c7389
```
