# LTX 2.3 Model API

This is the cloud model API expected by the manga AI system.

It exposes exactly these endpoints:

- `POST /v1/ltx/submit`
- `GET /v1/tasks/{task_id}`
- `GET /health`

It does not use ComfyUI, an upstream proxy, `@` tags, image indexes, or timeline rules.

## Contract

Submit:

```http
POST /v1/ltx/submit
Authorization: Bearer <token>
Content-Type: application/json
```

```json
{
  "prompt": "殷绯月走向窗边，矮胖乞丐蹲在角落",
  "images": [
    {"url": "data:image/png;base64,...", "entity": "殷绯月", "type": "character"},
    {"url": "data:image/png;base64,...", "entity": "矮胖乞丐", "type": "character"},
    {"url": "data:image/png;base64,...", "entity": "破庙内殿", "type": "scene"}
  ]
}
```

Response:

```json
{"task_id": "a1b2c3d4e5f67890", "status": "polling"}
```

Status:

```http
GET /v1/tasks/{task_id}
Authorization: Bearer <token>
```

```json
{
  "task_id": "a1b2c3d4e5f67890",
  "status": "done",
  "video_url": "https://your-server/output.mp4",
  "error": ""
}
```

`status` must be one of `polling`, `done`, or `failed`.

## Model Integration

The LTX 2.3 integration point is in [app.py](/Users/mac/Desktop/manga-ai-studio/cloud_video_api/app.py):

```python
async def _run_ltx_generation(task_id: str):
```

Inside that function:

- `TASKS[task_id].prompt` is the text prompt.
- `TASKS[task_id].images` contains every reference image with `url`, `entity`, and `type`.
- The model should match names in `prompt` to `images[].entity`.
- When generation finishes, set `task.status = "done"` and `task.video_url = "<mp4 url>"`.
- If generation fails, set `task.status = "failed"` and `task.error = "<reason>"`.

## Run

```bash
python3 -m venv .venv
source .venv/bin/activate
pip install -r requirements.txt
./start.sh
```

Default port: `8788`.

Current token:

```text
manga_ltx_2026_633ef5b0029a68a7daca01f12a2c7389
```

Manga system settings:

```text
Server: http://your-cloud-server-ip:8788
Auth: Authorization: Bearer manga_ltx_2026_633ef5b0029a68a7daca01f12a2c7389
Submit: POST /v1/ltx/submit
Status: GET /v1/tasks/{task_id}
```
