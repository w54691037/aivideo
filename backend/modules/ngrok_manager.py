"""ngrok 隧道管理器：自动启动/停止公网隧道，返回公网 URL。"""

import asyncio
import logging
import os
import shutil
import signal
import subprocess

import httpx

_log = logging.getLogger(__name__)

_ngrok_process: subprocess.Popen | None = None
_public_url: str = ""


def _find_ngrok() -> str | None:
    """查找 ngrok 可执行文件路径。"""
    return shutil.which("ngrok")


def is_ngrok_installed() -> bool:
    """检查 ngrok 是否已安装。"""
    return _find_ngrok() is not None


async def _query_tunnel_url() -> str:
    """查询 ngrok API 获取公网 URL。"""
    try:
        async with httpx.AsyncClient(timeout=5.0) as client:
            resp = await client.get("http://127.0.0.1:4040/api/tunnels")
        if resp.status_code != 200:
            return ""
        data = resp.json()
        tunnels = data.get("tunnels", [])
        for t in tunnels:
            if t.get("proto") == "https":
                return t.get("public_url", "")
        # 回退到第一个 tunnel
        if tunnels:
            return tunnels[0].get("public_url", "")
        return ""
    except Exception as e:
        _log.warning(f"[ngrok] 查询隧道 URL 失败: {e}")
        return ""


async def start_tunnel(port: int = 8000) -> dict:
    """启动 ngrok 隧道，返回 {ok, public_url, error}。"""
    global _ngrok_process, _public_url

    # 如果已有运行中的隧道，直接返回 URL
    if _ngrok_process and _ngrok_process.poll() is None:
        if not _public_url:
            _public_url = await _query_tunnel_url()
        if _public_url:
            return {"ok": True, "public_url": _public_url}
        # 进程活着但 URL 为空，尝试重查
        _public_url = await _query_tunnel_url()
        if _public_url:
            return {"ok": True, "public_url": _public_url}
        # 进程异常，清理后重新启动
        _stop_process()

    ngrok_path = _find_ngrok()
    if not ngrok_path:
        return {"ok": False, "error": "未找到 ngrok，请先安装：brew install ngrok"}

    try:
        _ngrok_process = subprocess.Popen(
            [ngrok_path, "http", str(port), "--log=stdout"],
            stdout=subprocess.DEVNULL,
            stderr=subprocess.DEVNULL,
        )
        # 等待 ngrok 初始化
        for i in range(20):
            await asyncio.sleep(0.5)
            _public_url = await _query_tunnel_url()
            if _public_url:
                _log.info(f"[ngrok] 隧道启动成功: {_public_url}")
                return {"ok": True, "public_url": _public_url}

        # 启动了但获取不到 URL，可能 ngrok 需要认证
        _stop_process()
        return {
            "ok": False,
            "error": "ngrok 已启动但无法获取公网 URL，可能需要登录：ngrok config add-authtoken <token>",
        }
    except Exception as e:
        _stop_process()
        return {"ok": False, "error": f"启动 ngrok 失败: {e}"}


def _stop_process():
    """停止 ngrok 进程。"""
    global _ngrok_process
    if _ngrok_process:
        try:
            _ngrok_process.terminate()
            _ngrok_process.wait(timeout=5)
        except Exception:
            try:
                _ngrok_process.kill()
            except Exception:
                pass
        _ngrok_process = None


async def stop_tunnel() -> dict:
    """停止 ngrok 隧道。"""
    global _public_url
    _public_url = ""
    _stop_process()
    _log.info("[ngrok] 隧道已停止")
    return {"ok": True}


async def get_status() -> dict:
    """获取隧道状态。"""
    global _public_url

    # 先检查本模块管理的进程
    running = _ngrok_process is not None and _ngrok_process.poll() is None
    if running and not _public_url:
        _public_url = await _query_tunnel_url()

    # 如果本模块没有管理进程，但 ngrok API 在响应（外部启动的 ngrok 进程）
    if not running:
        external_url = await _query_tunnel_url()
        if external_url:
            running = True
            _public_url = external_url

    return {
        "ok": True,
        "installed": is_ngrok_installed(),
        "running": running,
        "public_url": _public_url if running else "",
    }


def cleanup():
    """进程退出时清理（同步）。"""
    _stop_process()
