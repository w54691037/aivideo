#!/bin/bash
# 漫剧AI工作室 启动脚本

ROOT="$(cd "$(dirname "$0")" && pwd)"
VENV="$ROOT/backend/venv"
PYTHON="$VENV/bin/python"
LOG="$ROOT/launcher.log"
LOCK="/tmp/manga_ai_studio_start.lock"

green() { echo -e "\033[32m$1\033[0m"; }
red()   { echo -e "\033[31m$1\033[0m"; }
gray()  { echo -e "\033[90m$1\033[0m"; }

# ── 防重入：同一时刻只允许一个实例 ──
if ! mkdir "$LOCK" 2>/dev/null; then
    gray "已有启动流程正在执行，忽略。"
    exit 0
fi
trap 'rmdir "$LOCK" 2>/dev/null' EXIT

echo "========================================"
echo "   漫剧AI工作室"
echo "========================================"

# ── 检查后端是否已在运行 ──
backend_running() {
    curl -s --connect-timeout 1 http://localhost:8000 &>/dev/null
}

open_frontend() {
    local url="file://$ROOT/frontend/index.html"

    # macOS：先尝试激活已有标签，找不到才开新标签
    if [ "$(uname)" = "Darwin" ]; then
        /usr/bin/osascript << ASEOF 2>/dev/null
set targetURL to "$url"
set found to false

-- 尝试 Chrome
try
    tell application "Google Chrome"
        if it is running then
            repeat with w in windows
                set ti to (index of w)
                repeat with i from 1 to count of tabs of w
                    set t to tab i of w
                    if (URL of t) starts with targetURL then
                        set active tab index of w to i
                        set index of w to 1
                        activate
                        set found to true
                        exit repeat
                    end if
                end repeat
                if found then exit repeat
            end repeat
        end if
    end tell
end try

-- 尝试 Edge
if not found then
    try
        tell application "Microsoft Edge"
            if it is running then
                repeat with w in windows
                    repeat with i from 1 to count of tabs of w
                        set t to tab i of w
                        if (URL of t) starts with targetURL then
                            set active tab index of w to i
                            set index of w to 1
                            activate
                            set found to true
                            exit repeat
                        end if
                    end repeat
                    if found then exit repeat
                end repeat
            end if
        end tell
    end try
end if

-- 尝试 Safari
if not found then
    try
        tell application "Safari"
            if it is running then
                repeat with w in windows
                    repeat with i from 1 to count of tabs of w
                        set t to tab i of w
                        if (URL of t) starts with targetURL then
                            set current tab of w to t
                            activate
                            set found to true
                            exit repeat
                        end if
                    end repeat
                    if found then exit repeat
                end repeat
            end if
        end tell
    end try
end if

-- 都找不到，开新标签
if not found then
    do shell script "open " & quoted form of "$url"
end if
ASEOF
    else
        # Linux
        xdg-open "$url" 2>/dev/null || open "$url" 2>/dev/null || true
    fi
}

# ── 如果后端已在运行，只激活/打开浏览器，不重启 ──
if backend_running; then
    gray "后端已在运行，激活前端页面..."
    open_frontend
    exit 0
fi

# ── 检查 Python ──
if ! command -v python3 &>/dev/null; then
    red "[错误] 未找到 python3，请先安装 Python 3.11+"
    exit 1
fi

# ── 安装依赖（首次）──
if [ ! -f "$PYTHON" ]; then
    echo "[1/3] 首次启动，安装依赖（约 1-2 分钟）..."
    mkdir -p "$ROOT/projects"
    cd "$ROOT/backend"
    python3 -m venv venv
    source venv/bin/activate
    pip install -r requirements.txt -q
    pip install pystray Pillow -q
    deactivate
    cd "$ROOT"
    green "[1/3] 依赖安装完成"
else
    "$PYTHON" -c "import pystray, PIL" 2>/dev/null || {
        gray "补充安装托盘依赖..."
        "$VENV/bin/pip" install pystray Pillow -q
    }
fi

if [ "$1" = "--install-only" ]; then
    green "安装完成！"
    exit 0
fi

mkdir -p "$ROOT/projects"

# ── 启动后端 ──
echo "[2/3] 启动后端..."
cd "$ROOT/backend"
nohup "$PYTHON" main.py > "$LOG" 2>&1 &
cd "$ROOT"

# ── 等待就绪 ──
echo -n "[3/3] 等待后端就绪"
for i in $(seq 1 30); do
    sleep 1
    echo -n "."
    if backend_running; then
        echo ""
        green "✅ 启动成功！"
        gray "   日志: $LOG"
        open_frontend
        exit 0
    fi
done

echo ""
red "❌ 后端启动超时，查看日志："
cat "$LOG"
exit 1
