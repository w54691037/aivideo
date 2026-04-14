# CLAUDE.md

This file provides guidance to Claude Code (claude.ai/code) when working with code in this repository.

## Project Overview

漫剧AI工作室 (Manga AI Studio) is a desktop application for generating manga-style video stories using AI. It consists of:

- **Backend**: FastAPI server (`backend/main.py`) providing REST API for story generation, asset extraction, storyboarding, and video generation.
- **Frontend**: Single-page HTML application (`frontend/index.html`) using React with prebuilt bundle (`frontend/dist/app.bundle.js`) and source split in `frontend/src/`.
- **Cloud Video API**: Optional separate service (`cloud_video_api/`) for deploying video generation on cloud GPU with ComfyUI.
- **System Tray**: Launcher (`launcher.py`) with tray icon for starting/stopping backend and opening frontend.

Data is stored per-project in `projects/{project_id}/` with separate JSON files for metadata, story, assets, storyboard, settings, and video results.

## Common Development Tasks

### Running the Application

**Quick Start (macOS/Linux):**
```bash
./start.sh
```
- Installs dependencies if missing (Python 3.11+ required)
- Starts backend on port 8000
- Opens frontend in browser

**Quick Start (Windows):**
```bat
start.bat
```

**Manual Start (Development):**
```bash
cd backend
python -m venv venv
source venv/bin/activate  # venv\Scripts\activate on Windows
pip install -r requirements.txt
python main.py
```
Then open `http://127.0.0.1:8000/app/index.html` in browser.

**Stopping:** Use tray icon menu or kill the Python process.

### Running Cloud Video API

For video generation with cloud GPU:
```bash
cd cloud_video_api
cp .env.example .env  # Edit with your ComfyUI settings
python -m venv .venv
source .venv/bin/activate
pip install -r requirements.txt
./start.sh  # Listens on port 8788
```
See `cloud_video_api/README.md` for detailed setup.

### Key Dependencies

- **Backend**: FastAPI, Uvicorn, Anthropic/OpenAI SDKs, PyPDF, python-docx, pystray, Pillow
- **Cloud Video API**: FastAPI, ComfyUI client integration
- **Frontend**: React + esbuild bundle (`scripts/build_frontend_bundle.sh`)

### Testing

Automated tests exist in `backend/tests/`:
- `cd backend && ./venv/bin/python -m unittest discover -s tests -v`

## Architecture

### Backend Modules (`backend/modules/`)

- `ai_client.py`: Unified AI provider interface (DeepSeek, OpenAI, Anthropic, Gemini, Doubao) with streaming support.
- `story.py`: Story generation and chapter adaptation.
- `extractor.py`: Extracts characters and scenes from story text.
- `prompt_gen.py`: Generates image prompts for characters and scenes.
- `storyboard.py`: Creates storyboard with video prompts.
- `video_model_adapter.py`: Normalizes video model settings (Seedance 2.0, Wan 2.2) and aspect ratios.
- `video_service.py`: Submits video generation tasks and polls for results.
- `file_manager.py`: Manages project data storage (JSON files) in `projects/`.
- `task_queue.py`: Background task queue for long-running operations.
- `style_manager.py`: Manages visual style templates.
- `folder_manager.py`: Syncs asset folder structures.

### Data Storage

Each project has:
```
projects/{project_id}/
├── meta.json          # Project metadata
├── story.json         # Story text and chapters
├── assets.json        # Characters, scenes, image prompts
├── storyboard.json    # Storyboard frames
├── video_results.json # Video generation history
├── settings.json      # Model config, aspect ratio, image locks
├── characters/        # Character images (front/side/back/main)
├── scenes/           # Scene images
└── videos/           # Generated video files
```

### API Endpoints

Key endpoints (see `backend/main.py` for full list):
- `GET /api/projects` - List projects
- `POST /api/projects` - Create project
- `POST /api/story/generate` - Generate story with streaming
- `POST /api/assets/extract` - Extract characters and scenes
- `POST /api/storyboard/generate` - Generate storyboard
- `POST /api/videos/submit` - Submit video generation
- `GET /api/videos/poll/{task_id}` - Poll video task status
- `GET /api/tasks/{id}` - Check background task status

### AI Integration

Supports multiple AI providers via `ai_client.py`. Provider detection based on API key prefix:
- `sk-ant-`: Anthropic Claude
- `AIza`: Google Gemini
- UUID format: Doubao
- Default: DeepSeek

### Video Generation

Two modes:
1. **Local/Default**: Uses Seedance 2.0 API directly (requires API key).
2. **Cloud GPU**: Uses `cloud_video_api` gateway to ComfyUI with Wan 2.2 workflow.

Video prompts are generated in Chinese with aspect ratio constraints. The system automatically polls for completion and downloads results.

## Extending the System

- **New AI Provider**: Add entry to `PROVIDERS` dict in `ai_client.py` and update `_detect_provider`.
- **New Video Model**: Add profile to `VIDEO_MODEL_PROFILES` in `video_model_adapter.py`.
- **New Template**: Add `.txt` file to `backend/templates/`; it will appear automatically in UI.
- **New Asset Type**: Modify `extractor.py` and `assets.json` schema.

## Development Notes

- **Frontend**: Source is modularized under `frontend/src/`; runtime loads prebuilt bundle `frontend/dist/app.bundle.js`. Rebuild with `scripts/build_frontend_bundle.sh`.
- **Backend**: Uses SSE (Server-Sent Events) for streaming story and storyboard generation.
- **Templates**: Prompt templates in `backend/templates/*.txt` can be edited directly.
- **Ports**: Backend uses port 8000, Cloud Video API uses port 8788.
- **Logs**: Backend logs to `launcher.log` in project root.
- **Project migration**: Old `data.json` files are automatically split into separate JSON files on first access.
- **macOS Packaging**: `build_app.sh` creates a standalone .app from the AppleScript launcher.

## Configuration

- **API Keys**: Set in frontend UI under "API 配置中心". No backend config file.
- **Cloud Video API**: Requires `.env` file with `CLOUD_VIDEO_API_TOKEN`, `COMFYUI_BASE_URL`, workflow node IDs, etc.

## Troubleshooting

- If backend fails to start, check port 8000 availability.
- If video generation fails, verify API keys and (for cloud) ComfyUI workflow configuration.
- Check `launcher.log` for backend errors.
- For missing tray icon (macOS), ensure `pystray` and `Pillow` are installed in venv.
