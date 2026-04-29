#!/bin/bash
# 漫剧AI工作室 启动脚本

ROOT="$(cd "$(dirname "$0")" && pwd)"
VENV="$ROOT/backend/venv"
PYTHON="$VENV/bin/python"
LOG="$ROOT/launcher.log"
LOCK="/tmp/manga_ai_studio_start.lock"
FRONTEND_STATE="/tmp/manga_ai_studio_frontend.state"
FRONTEND_URL_BASE="http://127.0.0.1:8000/app/index.html"
BUNDLE_FILE="$ROOT/frontend/dist/app.bundle.js"
FRONTEND_BUILD_SCRIPT="$ROOT/scripts/build_frontend_bundle.sh"

# ── 知识库服务配置 ──
KB_DIR="$ROOT/zhishiku/prompt-kb-service"
KB_VENV="$KB_DIR/.venv"
KB_PYTHON="$KB_VENV/bin/python"
KB_LOG="$ROOT/zhishiku/service.log"
KB_PORT=8765

green() { echo -e "\033[32m$1\033[0m"; }
red()   { echo -e "\033[31m$1\033[0m"; }
gray()  { echo -e "\033[90m$1\033[0m"; }

kb_running() {
    curl -s --connect-timeout 1 http://localhost:${KB_PORT}/api/health &>/dev/null
}

kb_pid() {
    lsof -nP -iTCP:${KB_PORT} -sTCP:LISTEN -t 2>/dev/null | head -n1
}

start_knowledge_base() {
    if [ ! -d "$KB_DIR" ]; then
        gray "知识库目录不存在（$KB_DIR），跳过启动。"
        return 0
    fi

    if kb_running; then
        gray "知识库服务已在运行（端口 ${KB_PORT}）。"
        return 0
    fi

    echo "启动知识库服务..."

    # 首次安装依赖
    if [ ! -f "$KB_PYTHON" ]; then
        gray "  首次安装知识库依赖..."
        cd "$KB_DIR"
        python3 -m venv .venv
        "$KB_VENV/bin/pip" install -r requirements.txt -q
        cd "$ROOT"
    fi

    mkdir -p "$(dirname "$KB_LOG")"
    cd "$KB_DIR"
    nohup "$KB_PYTHON" -m uvicorn app.main:app --host 127.0.0.1 --port ${KB_PORT} > "$KB_LOG" 2>&1 &
    cd "$ROOT"

    # 等待就绪（最多 10 秒）
    for _ in $(seq 1 10); do
        sleep 1
        if kb_running; then
            green "  ✅ 知识库服务已就绪（端口 ${KB_PORT}）"
            return 0
        fi
    done
    gray "  ⚠️  知识库服务启动超时，主程序继续启动（知识库功能暂不可用）"
}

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
    local base_url="$FRONTEND_URL_BASE"
    local ts
    ts="$(date +%s)"
    local open_url="${base_url}?_v=${ts}"
    local pid
    pid="$(backend_pid)"
    local already_marked_recent=0
    if frontend_marked_recent_for_pid "$pid" 5; then
        already_marked_recent=1
    fi

    # macOS：先尝试激活已有标签，找不到才开新标签
    # 并基于后端 PID 做“单会话防重复打开”。
    if [ "$(uname)" = "Darwin" ]; then
        local script_out=""
        script_out="$(/usr/bin/osascript << ASEOF 2>/dev/null || true
set targetBaseURL to "$base_url"
set targetOpenURL to "$open_url"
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
                    if (URL of t) starts with targetBaseURL then
                        set URL of t to targetOpenURL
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
                        if (URL of t) starts with targetBaseURL then
                            set URL of t to targetOpenURL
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
                        if (URL of t) starts with targetBaseURL then
                            set URL of t to targetOpenURL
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
            mark_frontend_opened "$pid" "$base_url"
            return 0
        fi

        # 仅在“确实没找到现有标签”且极短时间内重复点击时，跳过重复 open
        if [ "$script_out" = "NOT_FOUND" ] && [ "$already_marked_recent" -eq 1 ]; then
            gray "前端页面已打开（当前会话），跳过重复打开。"
            return 0
        fi

        open "$open_url" >/dev/null 2>&1 || true
        mark_frontend_opened "$pid" "$base_url"
    else
        # Linux
        xdg-open "$open_url" 2>/dev/null || open "$open_url" 2>/dev/null || true
        mark_frontend_opened "$pid" "$base_url"
    fi
}

# ── 如果后端已在运行：先重启，确保加载最新代码 ──
if backend_running; then
    old_pid="$(backend_pid)"
    gray "检测到后端正在运行（PID: ${old_pid:-unknown}），正在重启以加载最新代码..."
    if [ -n "$old_pid" ]; then
        kill "$old_pid" >/dev/null 2>&1 || true
        for _ in $(seq 1 20); do
            sleep 0.2
            if ! backend_running; then
                break
            fi
        done
        # 兜底强制结束
        if backend_running; then
            kill -9 "$old_pid" >/dev/null 2>&1 || true
            sleep 0.3
        fi
    fi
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

# ── 确保前端已预编译（去掉运行时 Babel 依赖） ──
if [ ! -f "$BUNDLE_FILE" ]; then
    gray "检测到前端 bundle 缺失，正在执行预编译..."
    if [ ! -x "$FRONTEND_BUILD_SCRIPT" ]; then
        red "[错误] 缺少前端构建脚本：$FRONTEND_BUILD_SCRIPT"
        exit 1
    fi
    if ! "$FRONTEND_BUILD_SCRIPT"; then
        red "[错误] 前端预编译失败，无法启动。"
        exit 1
    fi
fi

# ── 启动知识库服务 ──
start_knowledge_base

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
