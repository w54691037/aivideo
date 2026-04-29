# Prompt KB Service

独立提示词知识库服务，负责：

- 接收文字、链接、截图/图片并入库
- 将内容导出为 Markdown 文档并交给 `QMD` 建索引
- 直接复用本机现成的 `QMD` 本地模型做 query expansion / embedding / rerank
- 提供检索接口，返回可直接注入主系统提示词的上下文
- SQLite 保留条目元数据和兜底搜索，`QMD` 负责主检索链路
- 可选接入本地 Ollama 小模型，用于 query 改写和结果压缩

## 启动

```bash
cd /Users/mac/Desktop/prompt-kb-service
python3 -m venv .venv
source .venv/bin/activate
pip install -r requirements.txt
uvicorn app.main:app --host 127.0.0.1 --port 8765 --reload
```

## 可选环境变量

```bash
export KB_ENABLE_QMD=1
export KB_QMD_BINARY=/opt/homebrew/bin/qmd
export KB_QMD_INDEX=prompt-kb-service
export KB_QMD_COLLECTION=prompt-kb-service
export KB_ENABLE_OLLAMA=1
export KB_OLLAMA_BASE_URL=http://127.0.0.1:11434
export KB_OLLAMA_MODEL=qwen2.5:3b
```

默认会优先走 `QMD` 检索；如果 `QMD` 不可用或结果为空，会自动退回 SQLite 本地检索。

`KB_ENABLE_OLLAMA=1` 时，服务会额外用本地 Ollama 小模型改写查询，并压缩检索结果；未启用时仍然使用 `QMD` 的本地模型链路完成主检索。

## 主要接口

- `GET /api/health`
- `POST /api/ingest/text`
- `POST /api/ingest/url`
- `POST /api/ingest/image`
- `POST /api/search`
- `GET /api/entries/{entry_id}`
- `POST /api/admin/reindex`

## 本地模型复用

当前服务默认复用 QMD 已下载的本地模型缓存：

- `embeddinggemma-300M`
- `qwen3-reranker-0.6b`
- `qmd-query-expansion-1.7B`

知识条目会导出到 `/Users/mac/Desktop/prompt-kb-service/data/qmd_docs`，并同步进独立的 `QMD index`，不会污染其他 `QMD/OpenClaw` collection。
