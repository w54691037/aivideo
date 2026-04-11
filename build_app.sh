#!/bin/bash
# 运行此脚本，将 AppleScript 打包成可双击的 .app

set -euo pipefail

SCRIPT_DIR="$(cd "$(dirname "$0")" && pwd)"
APP_NAME="漫剧AI工作室"
APP_PATH="$SCRIPT_DIR/$APP_NAME.app"
SCRIPT_PATH="$SCRIPT_DIR/启动漫剧AI工作室.applescript"

if [ ! -f "$SCRIPT_PATH" ]; then
    echo "❌ 未找到 AppleScript：$SCRIPT_PATH"
    exit 1
fi

echo "正在打包 $APP_NAME.app ..."

# 删除旧版本，避免缓存导致行为不一致
rm -rf "$APP_PATH"

# 编译 AppleScript 为 .app
osacompile -o "$APP_PATH" "$SCRIPT_PATH"

echo "✅ 打包成功：$APP_PATH"
echo "   现在可以双击 '$APP_NAME.app' 启动"
