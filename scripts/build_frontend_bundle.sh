#!/bin/bash
set -euo pipefail

ROOT="$(cd "$(dirname "$0")/.." && pwd)"
FRONTEND_DIR="$ROOT/frontend"
SRC_DIR="$FRONTEND_DIR/src"
DIST_DIR="$FRONTEND_DIR/dist"
TMP_FILE="$(mktemp /tmp/manga_frontend_bundle.XXXXXX.jsx)"

cleanup() {
  rm -f "$TMP_FILE"
}
trap cleanup EXIT

FILES=(
  "app/core/constants.jsx"
  "app/core/hooks.jsx"
  "app/core/helpers.jsx"
  "app/workflow/shared/video_utils.jsx"
  "app/workflow/components/asset_selector_modal.jsx"
  "app/workflow/components/workflow_progress.jsx"
  "app/workflow/components/frame_card.jsx"
  "app/workflow/components/storyboard_nav.jsx"
  "app/workflow/pages/storyboard_page.jsx"
  "app/workflow/pages/text_import_page.jsx"
  "app/workflow/pages/video_preview_page.jsx"
  "app/content/components/zoom_overlay.jsx"
  "app/content/components/char_img_slot.jsx"
  "app/content/components/scene_img_slot.jsx"
  "app/content/pages/story_page.jsx"
  "app/content/pages/assets_goal_helpers.jsx"
  "app/content/pages/assets_goal_board.jsx"
  "app/content/pages/assets_extract_panel.jsx"
  "app/content/pages/assets_workbench_panel.jsx"
  "app/content/pages/assets_page.jsx"
  "app/content/pages/asset_target_helpers.jsx"
  "app/content/pages/asset_target_studio_components.jsx"
  "app/content/pages/asset_target_studio_page.jsx"
  "app/content/pages/global_settings_page.jsx"
  "app/content/pages/knowledge_ingest_panel.jsx"
  "app/content/pages/knowledge_base_page.jsx"
  "app/content/pages/asset_library_helpers.jsx"
  "app/content/pages/asset_library_page.jsx"
  "app/shell_components/basics.jsx"
  "app/shell_components/sidebar.jsx"
  "app/shell_components/mobile.jsx"
  "app/shell_components/api_settings.jsx"
  "app/shell_components/modals.jsx"
  "app/content_pages.jsx"
  "app/workflow_pages.jsx"
  "app/app_state.jsx"
  "app/page_renderer.jsx"
  "app/app_shell.jsx"
  "app/error_boundary.jsx"
  "app.jsx"
  "bootstrap.jsx"
)

: > "$TMP_FILE"
for rel in "${FILES[@]}"; do
  file="$SRC_DIR/$rel"
  if [ ! -f "$file" ]; then
    echo "[build] 缺少文件: $file" >&2
    exit 1
  fi
  printf "\n/* ---- %s ---- */\n" "$rel" >> "$TMP_FILE"
  cat "$file" >> "$TMP_FILE"
  printf "\n" >> "$TMP_FILE"
done

mkdir -p "$DIST_DIR"
GIT_HASH=$(git -C "$ROOT" rev-parse --short HEAD 2>/dev/null || echo "dev")
OUTPUT_FILE="$DIST_DIR/app.bundle.js"
npx --yes esbuild "$TMP_FILE" \
  --loader:.jsx=jsx \
  --platform=browser \
  --format=iife \
  --target=es2018 \
  --minify \
  --banner:js="/* build: ${GIT_HASH} */" \
  --outfile="$OUTPUT_FILE"

echo "[build] 已生成: $OUTPUT_FILE (${GIT_HASH})"
