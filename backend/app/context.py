"""Backend app context: only app/bootstrap/runtime wiring."""

import asyncio
import logging
from contextlib import asynccontextmanager
from pathlib import Path

from fastapi import FastAPI
from fastapi.middleware.cors import CORSMiddleware
from fastapi.responses import RedirectResponse
from fastapi.staticfiles import StaticFiles

from app.helpers.settings_ops import migrate_project_data
from modules.file_manager import PROJECTS_DIR, list_projects
from modules.ngrok_manager import cleanup as ngrok_cleanup
from modules.task_queue import task_queue

logging.basicConfig(level=logging.INFO)
logger = logging.getLogger(__name__)


@asynccontextmanager
async def lifespan(app: FastAPI):
    # startup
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

    yield

    # shutdown
    ngrok_cleanup()
    logger.info("正在等待任务队列完成...")
    try:
        await asyncio.wait_for(task_queue._queue.join(), timeout=30)
    except asyncio.TimeoutError:
        logger.warning("任务队列等待超时（30s），强制退出")
    logger.info("TaskQueue 已关闭")


app = FastAPI(title="漫剧AI工作室", version="3.0.0", lifespan=lifespan)
app.add_middleware(
    CORSMiddleware,
    allow_origins=["*"],
    allow_methods=["*"],
    allow_headers=["*"],
)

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

TEMPLATES_DIR = Path(__file__).parent.parent / "templates"
TEMPLATES_DIR.mkdir(exist_ok=True)


