#!/bin/bash
# 漫剧AI工作室 启动脚本

ROOT="$(cd "$(dirname "$0")" && pwd)"
VENV="$ROOT/backend/venv"
PYTHON="$VENV/bin/python"
LOG="$ROOT/launcher.log"
LOCK="/tmp/manga_ai_studio_start.lock"
FRONTEND_STATE="/tmp/manga_ai_studio_frontend.state"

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

backend_pid() {
    lsof -nP -iTCP:8000 -sTCP:LISTEN -t 2>/dev/null | head -n1
}

frontend_marked_for_pid() {
    local pid="$1"
    [ -n "$pid" ] || return 1
    [ -f "$FRONTEND_STATE" ] || return 1
    local marked_pid
    marked_pid="$(awk 'NR==1 {print $1}' "$FRONTEND_STATE" 2>/dev/null)"
    [ "$marked_pid" = "$pid" ]
}

frontend_marked_recent_for_pid() {
    local pid="$1"
    local max_age="${2:-15}"
    frontend_marked_for_pid "$pid" || return 1
    local ts now
    ts="$(awk 'NR==3 {print $1}' "$FRONTEND_STATE" 2>/dev/null)"
    now="$(date +%s)"
    [[ "$ts" =~ ^[0-9]+$ ]] || return 1
    [ $((now - ts)) -le "$max_age" ]
}

mark_frontend_opened() {
    local pid="$1"
    local url="$2"
    [ -n "$pid" ] || return 0
    {
        echo "$pid"
        echo "$url"
        date +%s
    } > "$FRONTEND_STATE" 2>/dev/null || true
}

open_frontend() {
    local url="file://$ROOT/frontend/index.html"
    local pid
    pid="$(backend_pid)"
    local already_marked_recent=0
    if frontend_marked_recent_for_pid "$pid" 15; then
        already_marked_recent=1
    fi

    # macOS：先尝试激活已有标签，找不到才开新标签
    # 并基于后端 PID 做“单会话防重复打开”。
    if [ "$(uname)" = "Darwin" ]; then
        local script_out=""
        script_out="$(/usr/bin/osascript << ASEOF 2>/dev/null || true
set targetURL to "$url"
set found to false
set failedByPermission to false

-- 尝试 Chrome
try
    tell application "Google Chrome"
        if it is running then
            repeat with w in windows
                set ti to (index of w)
                repeat with i from 1 to count of tabs of w
                    set t to tab i of w
                    if (URL of t) starts with targetURL then
                        set URL of t to targetURL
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
on error errMsg number errNum
    if errNum is -1743 then set failedByPermission to true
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
                            set URL of t to targetURL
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
    on error errMsg number errNum
        if errNum is -1743 then set failedByPermission to true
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
                            set URL of t to targetURL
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
    on error errMsg number errNum
        if errNum is -1743 then set failedByPermission to true
    end try
end if

if found then
    return "FOUND"
end if

if failedByPermission then
    return "NO_PERMISSION"
end if

return "NOT_FOUND"
ASEOF
)"

        if [ "$script_out" = "FOUND" ]; then
            mark_frontend_opened "$pid" "$url"
            return 0
        fi

        # 权限受限或找不到现有标签时，若当前后端会话已打开过前端，则不再重复 open
        if [ "$already_marked_recent" -eq 1 ]; then
            gray "前端页面已打开（当前会话），跳过重复打开。"
            return 0
        fi

        open "$url" >/dev/null 2>&1 || true
        mark_frontend_opened "$pid" "$url"
    else
        # Linux
        xdg-open "$url" 2>/dev/null || open "$url" 2>/dev/null || true
        mark_frontend_opened "$pid" "$url"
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
