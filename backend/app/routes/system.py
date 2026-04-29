"""系统管理路由：ngrok 隧道、系统状态等。"""

from app.context import app
from modules.ngrok_manager import start_tunnel, stop_tunnel, get_status


@app.post("/api/system/ngrok/start")
async def api_ngrok_start():
    """启动 ngrok 公网隧道。"""
    return await start_tunnel()


@app.post("/api/system/ngrok/stop")
async def api_ngrok_stop():
    """停止 ngrok 公网隧道。"""
    return await stop_tunnel()


@app.get("/api/system/ngrok/status")
async def api_ngrok_status():
    """查询 ngrok 隧道状态。"""
    return await get_status()
