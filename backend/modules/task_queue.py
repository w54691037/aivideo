"""
任务队列模块
使用 asyncio.Queue 实现轻量级后台任务队列，无需 Redis/Celery。

用途：
  - 批量提炼章节（adapt-all-chapters）
  - 批量生图
  - 任何耗时 AI 调用的非阻塞化

每个任务有唯一 task_id，前端通过 SSE 订阅进度。
"""

import asyncio
import uuid
import logging
from typing import Callable, Awaitable, Any
from datetime import datetime
from enum import Enum

logger = logging.getLogger(__name__)


class TaskStatus(str, Enum):
    PENDING  = "pending"
    RUNNING  = "running"
    DONE     = "done"
    FAILED   = "failed"


class Task:
    def __init__(self, task_id: str, name: str, total: int = 0, project_id: str = None):
        self.task_id   = task_id
        self.name      = name
        self.project_id = project_id  # 关联的项目 ID（可选）
        self.status    = TaskStatus.PENDING
        self.progress  = 0      # 已完成步数
        self.total     = total  # 总步数（0 表示未知）
        self.message   = ""
        self.result    = None
        self.error     = ""
        self.created_at = datetime.now().isoformat()
        self.updated_at = self.created_at
        self._subscribers: list[asyncio.Queue] = []

    def to_dict(self) -> dict:
        return {
            "task_id":    self.task_id,
            "name":       self.name,
            "project_id": self.project_id,
            "status":     self.status,
            "progress":   self.progress,
            "total":      self.total,
            "message":    self.message,
            "error":      self.error,
            "created_at": self.created_at,
            "updated_at": self.updated_at,
        }

    def _notify(self):
        self.updated_at = datetime.now().isoformat()
        dead = []
        for q in self._subscribers:
            try:
                q.put_nowait(self.to_dict())
            except asyncio.QueueFull:
                dead.append(q)
        for q in dead:
            self._subscribers.remove(q)

    def update(self, progress: int = None, message: str = None, status: TaskStatus = None):
        if progress is not None:
            self.progress = progress
        if message is not None:
            self.message = message
        if status is not None:
            self.status = status
        self._notify()

    def subscribe(self) -> asyncio.Queue:
        q: asyncio.Queue = asyncio.Queue(maxsize=64)
        self._subscribers.append(q)
        # 立即推送当前状态
        q.put_nowait(self.to_dict())
        return q

    def unsubscribe(self, q: asyncio.Queue):
        try:
            self._subscribers.remove(q)
        except ValueError:
            pass


class TaskQueue:
    """
    全局单例任务队列。
    - MAX_WORKERS：同时并发执行的任务数（避免 API 限流）
    - 任务完成后保留 _store 一段时间供前端查询
    """
    MAX_WORKERS = 2

    def __init__(self):
        self._queue: asyncio.Queue = asyncio.Queue()
        self._store: dict[str, Task] = {}
        self._started = False

    async def start(self):
        if self._started:
            return
        self._started = True
        for _ in range(self.MAX_WORKERS):
            asyncio.create_task(self._worker())
        asyncio.create_task(self._cleanup_loop())
        logger.info(f"TaskQueue 启动，并发数={self.MAX_WORKERS}")

    async def _cleanup_loop(self):
        """每 10 分钟清理一次已完成的旧任务。"""
        while True:
            await asyncio.sleep(600)
            self.cleanup_done(max_keep=200)

    async def _worker(self):
        while True:
            task, coro_fn = await self._queue.get()
            task.update(status=TaskStatus.RUNNING, message="开始执行")
            try:
                result = await coro_fn(task)
                task.result = result
                task.update(status=TaskStatus.DONE, message="完成")
            except Exception as e:
                task.error = str(e)
                task.update(status=TaskStatus.FAILED, message=f"失败：{e}")
                logger.error(f"任务 {task.task_id} 失败: {e}", exc_info=True)
            finally:
                self._queue.task_done()

    def submit(
        self,
        name: str,
        coro_fn: Callable[["Task"], Awaitable[Any]],
        total: int = 0,
        project_id: str = None,
    ) -> Task:
        """
        提交一个任务。
        coro_fn 签名：async def fn(task: Task) -> Any
        任务内部调用 task.update(progress=n, message="...") 上报进度。
        """
        task_id = uuid.uuid4().hex[:12]
        task = Task(task_id=task_id, name=name, total=total, project_id=project_id)
        self._store[task_id] = task
        self._queue.put_nowait((task, coro_fn))
        return task

    def get(self, task_id: str) -> Task | None:
        return self._store.get(task_id)

    def get_by_project(self, project_id: str) -> list[Task]:
        """返回指定项目的所有任务（包括已完成）。"""
        return [t for t in self._store.values() if t.project_id == project_id]

    def cleanup_done(self, max_keep: int = 200):
        """清理已完成的旧任务，避免内存无限增长。"""
        done = [t for t in self._store.values()
                if t.status in (TaskStatus.DONE, TaskStatus.FAILED)]
        if len(done) > max_keep:
            done.sort(key=lambda t: t.updated_at)
            for t in done[:len(done) - max_keep]:
                self._store.pop(t.task_id, None)


# 全局单例
task_queue = TaskQueue()
