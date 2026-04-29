# -*- coding: utf-8 -*-
"""
漫剧AI工作室 - 系统托盘启动器
双击 start.bat / start.sh 后由本脚本接管：
  1. 静默启动后端（无黑框）
  2. 等待后端就绪后自动打开浏览器
  3. 系统托盘驻留，右键菜单控制
"""

import sys, os, time, subprocess, webbrowser, threading, socket, json
from urllib.request import urlopen
from pathlib import Path

ROOT_DIR     = Path(__file__).parent
BACKEND_DIR  = ROOT_DIR / "backend"
PROJECTS_DIR = ROOT_DIR / "projects"
VENV_DIR     = BACKEND_DIR / "venv"
BACKEND_URL  = "http://localhost:8000"
FRONTEND_URL = f"{BACKEND_URL}/app/index.html"
FRONTEND_BUNDLE = ROOT_DIR / "frontend" / "dist" / "app.bundle.js"
FRONTEND_BUILD_SCRIPT = ROOT_DIR / "scripts" / "build_frontend_bundle.sh"
PORT         = 8000
KB_SERVICE_DIR = Path.home() / "Desktop" / "prompt-kb-service"
KB_VENV_DIR    = KB_SERVICE_DIR / ".venv"
KB_SERVICE_URL = "http://127.0.0.1:8765"
KB_PORT        = 8765
LOCK_API_PATH = "/api/image-locks/reference"

_backend_proc = None
_kb_proc      = None
_tray_icon    = None
_instance_lock_file = None


def get_python():
    if sys.platform == "win32":
        return str(VENV_DIR / "Scripts" / "python.exe")
    return str(VENV_DIR / "bin" / "python")


def get_kb_python():
    if sys.platform == "win32":
        return str(KB_VENV_DIR / "Scripts" / "python.exe")
    return str(KB_VENV_DIR / "bin" / "python")


def is_port_open(port):
    with socket.socket(socket.AF_INET, socket.SOCK_STREAM) as s:
        s.settimeout(0.5)
        return s.connect_ex(("127.0.0.1", port)) == 0


def backend_supports_lock_api(timeout=1.5):
    try:
        with urlopen(f"{BACKEND_URL}/openapi.json", timeout=timeout) as r:
            data = json.loads(r.read().decode("utf-8", errors="ignore"))
        paths = data.get("paths") or {}
        return LOCK_API_PATH in paths
    except Exception:
        return False


def kb_service_ready(timeout=1.5):
    try:
        with urlopen(f"{KB_SERVICE_URL}/api/health", timeout=timeout) as r:
            return r.status == 200
    except Exception:
        return False


def get_listen_pid(port):
    try:
        out = subprocess.check_output(
            ["lsof", "-nP", f"-iTCP:{port}", "-sTCP:LISTEN", "-t"],
            text=True,
            stderr=subprocess.DEVNULL,
        ).strip().splitlines()
        if not out:
            return None
        return int(out[0].strip())
    except Exception:
        return None


def is_our_backend_pid(pid):
    if not pid:
        return False
    try:
        out = subprocess.check_output(
            ["lsof", "-p", str(pid)],
            text=True,
            stderr=subprocess.DEVNULL,
        )
        return str(BACKEND_DIR) in out
    except Exception:
        return False


def is_our_kb_pid(pid):
    if not pid:
        return False
    try:
        out = subprocess.check_output(
            ["lsof", "-p", str(pid)],
            text=True,
            stderr=subprocess.DEVNULL,
        )
        return str(KB_SERVICE_DIR) in out
    except Exception:
        return False


def stop_pid(pid):
    if not pid:
        return
    try:
        os.kill(pid, 15)
        time.sleep(0.8)
    except Exception:
        pass


def wait_for_backend(timeout=30):
    deadline = time.time() + timeout
    while time.time() < deadline:
        if is_port_open(PORT):
            return True
        time.sleep(0.5)
    return False


def wait_for_kb_service(timeout=12):
    deadline = time.time() + timeout
    while time.time() < deadline:
        if kb_service_ready():
            return True
        time.sleep(0.5)
    return False


def open_browser():
    webbrowser.open(f"{FRONTEND_URL}?_v={int(time.time())}")


def acquire_single_instance_lock():
    """
    macOS/Linux 单实例锁：
    - 已有实例：直接退出，避免重复托盘/重复动作
    - 无实例：持有文件锁继续运行
    """
    global _instance_lock_file

    if sys.platform == "win32":
        return True

    try:
        import fcntl
    except Exception:
        # 无法加锁时不阻断主流程
        return True

    lock_path = Path("/tmp/manga_ai_studio_launcher.lock")
    fh = open(lock_path, "a+", encoding="utf-8")
    try:
        fcntl.flock(fh.fileno(), fcntl.LOCK_EX | fcntl.LOCK_NB)
    except BlockingIOError:
        try:
            fh.close()
        except Exception:
            pass
        return False

    try:
        fh.seek(0)
        fh.truncate()
        fh.write(str(os.getpid()))
        fh.flush()
    except Exception:
        pass
    _instance_lock_file = fh
    return True


def _show_error(msg):
    if sys.platform == "win32":
        import ctypes
        ctypes.windll.user32.MessageBoxW(0, msg, "漫剧AI工作室", 0x10)
    elif sys.platform == "darwin":
        os.system(f"osascript -e 'display alert \"漫剧AI工作室\" message \"{msg}\"'")
    else:
        print(f"[错误] {msg}", file=sys.stderr)


def ensure_frontend_bundle():
    if FRONTEND_BUNDLE.exists():
        return True
    if not FRONTEND_BUILD_SCRIPT.exists():
        _show_error(f"前端资源缺失：{FRONTEND_BUNDLE}，且未找到构建脚本。")
        return False
    try:
        subprocess.check_call([str(FRONTEND_BUILD_SCRIPT)], cwd=str(ROOT_DIR))
    except Exception as e:
        _show_error(f"前端预编译失败：{e}")
        return False
    if not FRONTEND_BUNDLE.exists():
        _show_error(f"前端预编译后仍未找到资源：{FRONTEND_BUNDLE}")
        return False
    return True


def start_backend():
    global _backend_proc
    if not ensure_frontend_bundle():
        return
    if is_port_open(PORT):
        if backend_supports_lock_api():
            return
        pid = get_listen_pid(PORT)
        if pid and is_our_backend_pid(pid):
            print("[INFO] 检测到旧版本后端，正在重启为最新版...")
            stop_pid(pid)
        else:
            _show_error("8000端口已被其他程序占用，请先关闭占用程序后重试。")
            return
    python = get_python()
    if not Path(python).exists():
        _show_error("找不到 Python 环境，请重新运行 start.bat 安装依赖。")
        return
    kwargs = {}
    if sys.platform == "win32":
        kwargs["creationflags"] = subprocess.CREATE_NO_WINDOW
    _backend_proc = subprocess.Popen(
        [python, "main.py"],
        cwd=str(BACKEND_DIR),
        stdout=subprocess.DEVNULL,
        stderr=subprocess.DEVNULL,
        **kwargs,
    )


def start_kb_service():
    global _kb_proc
    if not (KB_SERVICE_DIR / "app" / "main.py").exists():
        print(f"[WARN] 未找到独立知识库服务目录，跳过自动启动：{KB_SERVICE_DIR}")
        return
    if is_port_open(KB_PORT):
        if kb_service_ready():
            return
        pid = get_listen_pid(KB_PORT)
        if pid and is_our_kb_pid(pid):
            print("[INFO] 检测到旧知识库服务，正在重启...")
            stop_pid(pid)
        else:
            print(f"[WARN] {KB_PORT} 端口已被其他程序占用，知识库服务未自动启动。")
            return

    python = get_kb_python()
    if not Path(python).exists():
        print(f"[WARN] 知识库服务 Python 环境不存在，跳过自动启动：{python}")
        return

    kwargs = {}
    if sys.platform == "win32":
        kwargs["creationflags"] = subprocess.CREATE_NO_WINDOW
    _kb_proc = subprocess.Popen(
        [python, "-m", "uvicorn", "app.main:app", "--host", "127.0.0.1", "--port", str(KB_PORT)],
        cwd=str(KB_SERVICE_DIR),
        stdout=subprocess.DEVNULL,
        stderr=subprocess.DEVNULL,
        **kwargs,
    )


def stop_backend():
    global _backend_proc
    if _backend_proc and _backend_proc.poll() is None:
        _backend_proc.terminate()
        try:
            _backend_proc.wait(timeout=5)
        except subprocess.TimeoutExpired:
            _backend_proc.kill()
        _backend_proc = None


def stop_kb_service():
    global _kb_proc
    if _kb_proc and _kb_proc.poll() is None:
        _kb_proc.terminate()
        try:
            _kb_proc.wait(timeout=5)
        except subprocess.TimeoutExpired:
            _kb_proc.kill()
        _kb_proc = None


def restart_services():
    stop_kb_service()
    stop_backend()
    time.sleep(1)
    start_kb_service()
    start_backend()
    wait_for_kb_service(10)
    wait_for_backend(20)
    update_tray_status()


def backend_status():
    if _backend_proc and _backend_proc.poll() is None and is_port_open(PORT):
        return "运行中 ✓"
    return "已停止 ✗"


def kb_status():
    if not (KB_SERVICE_DIR / "app" / "main.py").exists():
        return "未安装"
    if (_kb_proc and _kb_proc.poll() is None and is_port_open(KB_PORT)) or kb_service_ready():
        return "运行中 ✓"
    return "已停止 ✗"


def make_icon(running=True):
    try:
        from PIL import Image, ImageDraw, ImageFont
        size = 64
        img  = Image.new("RGBA", (size, size), (0, 0, 0, 0))
        draw = ImageDraw.Draw(img)
        bg   = (18, 18, 26, 255) if running else (80, 40, 40, 255)
        draw.ellipse([2, 2, size-2, size-2], fill=bg)
        ring = (39, 174, 96, 255) if running else (192, 57, 43, 255)
        draw.ellipse([2, 2, size-2, size-2], outline=ring, width=3)
        font = None
        for fp in [
            "msyh.ttc",
            "/System/Library/Fonts/STHeiti Light.ttc",
            "/usr/share/fonts/truetype/wqy/wqy-zenhei.ttc",
            "/usr/share/fonts/opentype/noto/NotoSansCJK-Regular.ttc",
        ]:
            try:
                font = ImageFont.truetype(fp, 28)
                break
            except Exception:
                pass
        if font is None:
            font = ImageFont.load_default()
        text = "漫"
        bbox = draw.textbbox((0, 0), text, font=font)
        tw = bbox[2] - bbox[0]
        th = bbox[3] - bbox[1]
        draw.text(((size-tw)//2, (size-th)//2 - 2), text,
                  fill=(255, 255, 255, 255), font=font)
        return img
    except Exception:
        try:
            from PIL import Image
            return Image.new("RGB", (64, 64), (18, 18, 26))
        except Exception:
            return None


def update_tray_status():
    global _tray_icon
    if _tray_icon is None:
        return
    try:
        running = is_port_open(PORT)
        img = make_icon(running)
        if img:
            _tray_icon.icon = img
        _tray_icon.title = f"漫剧AI工作室 — 后端{backend_status()} | 知识库{kb_status()}"
        _tray_icon.update_menu()
    except Exception:
        pass


def build_menu():
    import pystray

    def open_ui(icon, item):
        open_browser()

    def on_restart(icon, item):
        threading.Thread(target=restart_services, daemon=True).start()

    def on_quit(icon, item):
        stop_kb_service()
        stop_backend()
        icon.stop()

    return pystray.Menu(
        pystray.MenuItem("🎬 打开界面", open_ui, default=True),
        pystray.Menu.SEPARATOR,
        pystray.MenuItem(
            lambda item: f"后端状态：{backend_status()}",
            None, enabled=False,
        ),
        pystray.MenuItem(
            lambda item: f"知识库状态：{kb_status()}",
            None, enabled=False,
        ),
        pystray.MenuItem("🔄 重启全部服务", on_restart),
        pystray.Menu.SEPARATOR,
        pystray.MenuItem("❌ 退出", on_quit),
    )


def main():
    global _tray_icon

    PROJECTS_DIR.mkdir(exist_ok=True)

    print("[1/4] 启动知识库服务...")
    start_kb_service()
    wait_for_kb_service(timeout=10)

    print("[2/4] 启动后端服务...")
    start_backend()

    print("[3/4] 等待后端就绪...")
    ready = wait_for_backend(timeout=30)

    if ready:
        print("[4/4] 启动托盘...")
    else:
        _show_error(
            "后端启动超时（30秒）。\n"
            "可能原因：\n"
            "· 8000 端口已被占用\n"
            "· 依赖未完整安装（重新运行 start.bat）\n"
            "· 防火墙拦截了本地端口"
        )
        return

    # 后端就绪后自动打开前端页面
    open_browser()

    # 托盘属于增强能力，失败时自动降级，不影响主流程。
    try:
        import pystray
        from PIL import Image  # noqa: F401
    except Exception as e:
        print(f"[WARN] 托盘不可用，已切换为无托盘模式：{e}")
        print(f"OK 后端已启动（无托盘模式）：{BACKEND_URL}")
        return

    threading.Thread(
        target=lambda: [time.sleep(5) or update_tray_status() for _ in iter(int, 1)],
        daemon=True
    ).start()

    running  = is_port_open(PORT)
    icon_img = make_icon(running)
    try:
        _tray_icon = pystray.Icon(
            name="manga_ai_studio",
            icon=icon_img,
            title=f"漫剧AI工作室 — 后端{backend_status()} | 知识库{kb_status()}",
            menu=build_menu(),
        )
        print(f"OK 托盘图标已显示，后端：{BACKEND_URL}")
        _tray_icon.run()
    except Exception as e:
        print(f"[WARN] 托盘启动失败，已切换为无托盘模式：{e}")
        print(f"OK 后端已启动（无托盘模式）：{BACKEND_URL}")


if __name__ == "__main__":
    # Windows 单实例检测
    if sys.platform == "win32" and "--allow-multi" not in sys.argv:
        import ctypes
        ctypes.windll.kernel32.CreateMutexW(None, False, "MangaAIStudio_Lock")
        if ctypes.windll.kernel32.GetLastError() == 183:
            webbrowser.open(FRONTEND_URL)
            sys.exit(0)

    # macOS / Linux 单实例检测
    if sys.platform != "win32" and "--allow-multi" not in sys.argv:
        if not acquire_single_instance_lock():
            sys.exit(0)

    main()
