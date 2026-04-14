"""Backend app context: only app/bootstrap/runtime wiring."""

import logging
from pathlib import Path

from fastapi import FastAPI
from fastapi.middleware.cors import CORSMiddleware
from fastapi.responses import RedirectResponse
from fastapi.staticfiles import StaticFiles

from app.helpers.settings_ops import migrate_project_data
from modules.file_manager import list_projects
from modules.task_queue import task_queue

logging.basicConfig(level=logging.INFO)
logger = logging.getLogger(__name__)

app = FastAPI(title="漫剧AI工作室", version="3.0.0")
app.add_middleware(
    CORSMiddleware,
    allow_origins=["*"],
    allow_credentials=True,
    allow_methods=["*"],
    allow_headers=["*"],
)

PROJECTS_DIR = Path("../projects")
PROJECTS_DIR.mkdir(exist_ok=True)
app.mount("/images", StaticFiles(directory=str(PROJECTS_DIR)), name="images")

FRONTEND_DIR = Path(__file__).resolve().parents[2] / "frontend"
if FRONTEND_DIR.exists():
    app.mount("/app", StaticFiles(directory=str(FRONTEND_DIR), html=True), name="frontend")

    @app.get("/", include_in_schema=False)
    async def root_redirect():
        return RedirectResponse(url="/app/index.html")
else:
    logger.warning("前端目录不存在，跳过 /app 挂载: %s", FRONTEND_DIR)

TEMPLATES_DIR = Path(__file__).parent / "templates"
TEMPLATES_DIR.mkdir(exist_ok=True)


@app.on_event("startup")
async def startup():
    await task_queue.start()
    for project_meta in list_projects():
        project_id = str((project_meta or {}).get("id") or "").strip()
        if not project_id:
            continue
        try:
            migrate_project_data(project_id)
        except Exception as exc:
            logger.warning("项目迁移失败 %s: %s", project_id, exc)
    logger.info("TaskQueue 已启动")
