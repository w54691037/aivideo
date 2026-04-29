# Notes: 提示词知识库系统 V2

## Sources

### Source 1: V1 开发文档

- 文件: `/Users/mac/Desktop/提示词知识库系统开发文档.docx`
- 关键点:
  - V1 方案是“项目内 Markdown 词条 + 关键词匹配检索 + 注入 prompt_gen.py”
  - 词条格式、章节施工风格、验收标准写法可复用
  - 知识库存放在项目 `backend/knowledge_base/` 内，这一点与 V2 冲突

### Source 2: 现有代码链路

- `backend/modules/prompt_gen.py`
- `backend/app/routes/assets_extract.py`
- `backend/app/routes/storyboard.py`
- `backend/modules/ai_client.py`

## Synthesized Findings

### 当前系统已有能力

- 已有素材工作台 AI 提示词助手接口，可作为“知识入库对话框”的前身
- 已有分镜提示词 AI 助手接口，可作为视频知识调用和素材沉淀入口
- 已有统一 AI 调用层，可复用来做结构化整理、知识压缩、查询改写

### V2 必须改变的点

- 知识库不能再放在主项目 `backend/knowledge_base/` 中
- 检索不能只做关键词匹配，需要桥接独立知识库服务
- 输入源不能只靠手工 Markdown 录入，必须支持文字、截图、链接
- 需要定义 inbox -> 结构化 -> 索引 -> 检索 的完整流程

### 建议的职责划分

- 主系统：负责桥接调用、UI 入口、召回注入、失败降级
- 知识库系统：负责入库、结构化、向量索引、检索、条目维护
- 小模型：负责 query 改写、轻量 rerank、摘要压缩，不负责高质量视觉理解兜底
