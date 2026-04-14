from __future__ import annotations

import asyncio
import logging
from datetime import datetime
from typing import Optional

logger = logging.getLogger(__name__)


class PipelineEventManager:
    """管理每个项目的 SSE 管道事件订阅。"""

    def __init__(self):
        # project_id -> list of asyncio.Queue
        self._subscribers: dict[str, list[asyncio.Queue]] = {}
        self._lock = asyncio.Lock()

    async def subscribe(self, project_id: str) -> asyncio.Queue:
        q = asyncio.Queue(maxsize=128)
        async with self._lock:
            if project_id not in self._subscribers:
                self._subscribers[project_id] = []
            self._subscribers[project_id].append(q)
        logger.debug(
            "PipelineEventManager: 项目 %s 新增订阅，当前 %s 个订阅者",
            project_id,
            len(self._subscribers.get(project_id, [])),
        )
        return q

    async def unsubscribe(self, project_id: str, q: asyncio.Queue):
        async with self._lock:
            if project_id in self._subscribers:
                try:
                    self._subscribers[project_id].remove(q)
                    if not self._subscribers[project_id]:
                        del self._subscribers[project_id]
                except ValueError:
                    pass

    async def publish(self, project_id: str, event: dict):
        async with self._lock:
            queues = self._subscribers.get(project_id, [])

        if not queues:
            return

        dead_queues = []
        for q in queues:
            try:
                q.put_nowait(event)
            except asyncio.QueueFull:
                dead_queues.append(q)
            except Exception as e:
                logger.warning("PipelineEventManager 发布事件失败: %s", e)

        if dead_queues:
            async with self._lock:
                for dq in dead_queues:
                    try:
                        self._subscribers[project_id].remove(dq)
                    except ValueError:
                        pass

        logger.debug(
            "PipelineEventManager: 向项目 %s 的 %s 个订阅者发布事件 %s",
            project_id,
            len(queues),
            event.get("type"),
        )


pipeline_event_manager = PipelineEventManager()


async def publish_pipeline_event(
    project_id: str,
    stage: str,
    status: str,
    message: str = "",
    progress: Optional[float] = None,
):
    event = {
        "type": "stage_update",
        "stage": stage,
        "status": status,
        "message": message,
        "timestamp": datetime.now().isoformat(),
    }
    if progress is not None:
        event["progress"] = progress
    await pipeline_event_manager.publish(project_id, event)
