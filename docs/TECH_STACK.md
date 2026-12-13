# InkLoom（墨织）— 技术栈选型与论证 (TECH_STACK)

> 选型方案。下列版本和运行方式是设计参考，安装时请按当前项目的清单和锁文件执行。本机示例端口已随工作台更新，当前可用范围见 [README](../README.md)。

| 文档属性 | 内容 |
| :--- | :--- |
| **文档版本** | v1.0.0 |
| **架构定位** | 全栈 TypeScript Monorepo · 本地优先 · 单容器自部署 · 桌面端零重写演进 |

---

## 1. 技术选型总原则

针对本产品“**本地优先 Web 应用 + 无限画布 + 分支状态机 + 多模型 BYOK + 后续可封装桌面端**”的核心定位，技术栈选型遵循五大原则：

1. **单一语言贯通全栈**：前后端、画布交互、状态折叠引擎、API 契约与 AI 结构化输出共享一套 TypeScript + Zod 类型体系，消除跨语言序列化漂移。
2. **零外部重型基础设施**：本地单机与 Docker 自部署均无需额外拉起 PostgreSQL、Redis、Elasticsearch 或独立向量数据库；单文件 SQLite 承载关系数据、全文索引与向量检索。
3. **高帧率画布与长文编辑兼得**：无限画布与长篇中文编辑器均采用业界最成熟的专精引擎，不重复造底层排版与视口虚拟化轮子。
4. **AI 模型供应商零锁定**：通过统一 SDK 抽象流式文本与结构化 JSON 输出，原生兼容主流云端 API 与本地 Ollama / OpenAI-Compatible 端点。
5. **桌面端平滑演进**：服务端采用轻量内嵌 HTTP/SSE 架构并统一托管前端静态构建产物，未来封装 Electron 或 Tauri 桌面客户端时核心业务代码零重写。

---

## 2. 技术栈选型矩阵

| 层级 | 选定技术 | 建议版本 | 核心职责与选型理由 | 备选方案及弃用原因 |
| :--- | :--- | :--- | :--- | :--- |
| **工程管理** | **pnpm Workspaces + Turborepo** | pnpm `9.x+` / Turbo `2.x` | 严格依赖隔离、构建缓存、多包并行编排 | npm/yarn workspaces（缺少任务级增量缓存与图依赖编排） |
| **编程语言** | **TypeScript** | `5.7+` | 开启 `strict` 全量静态类型检查，保障复杂 DAG 与 `StateDelta` 演进安全 | Python + TS 混合（割裂领域类型定义，增加桌面端打包体积与运维复杂度） |
| **代码质量** | **Biome** | `1.9+` | 单二进制 Rust 工具，统一 Lint + Format，毫秒级反馈，零配置冲突 | ESLint + Prettier（插件组合臃肿、速度慢、规则易冲突） |
| **前端框架** | **React + Vite** | React `19.x` / Vite `6.x` | SPA 本地应用最佳组合，极速 HMR、打包体积精简、便于内嵌服务端静态托管或桌面端加载 | Next.js（本地优先画布应用不需要 SSR/RSC 服务端渲染，反而增加流式状态与桌面封装负担） |
| **样式与 UI** | **Tailwind CSS + shadcn/ui (Radix UI)** | Tailwind `4.x` | 语义化 Design Token、可访问性键盘导航完备、组件源码可控便于深度定制写作抽屉与画布浮动面板 | Ant Design / MUI（视觉笨重，与暗色/护眼沉浸式创作台调性不符，深度定制成本高） |
| **无限画布** | **@xyflow/react (React Flow) + @dagrejs/dagre** | `@xyflow/react 12.x` | 专为节点拓扑图打造的 DOM/SVG 混合引擎：支持自定义富交互 React 节点、视口虚拟化、MiniMap、子图容器与自定义边；搭配 Dagre 实现毫秒级树形/分支自动排版 | tldraw / Excalidraw（偏向自由白板手绘而非严格语义 DAG 节点编排）；Canvas 2D 自研（文本排版与无障碍交互开发成本极高） |
| **长文编辑器** | **TipTap (ProseMirror)** | TipTap `2.x` | 模块化富文本内核：支持 Markdown 快捷输入、`@实体` 提及扩展、Inline AI Diff 装饰标记、精准选区操作，万字单章流畅不卡顿 | Monaco Editor（偏向代码而非小说阅读排布）；Textarea（无法实现行内 `@实体` 卡片与优雅的局部 Diff 改写视图） |
| **客户端状态** | **Zustand (+ zundo) + TanStack Query** | Zustand `5.x` / Query `5.x` | 明确区分**界面瞬时态**（选中节点、画布模式、撤回栈）与**服务端持久化态**（项目、节点图、设定库、乐观更新与缓存失效） | Redux Toolkit（样板代码冗余）；纯 Context（画布频繁拖拽时容易触发整树重渲染） |
| **前端路由** | **React Router (SPA Mode)** | `7.x` | 成熟稳定、轻量无黑盒代码生成，满足项目列表 / 画布主视图 / 设置页路由需求 | TanStack Router（强类型优势明显但引入构建期路由代码生成复杂度，本作路由层级简单） |
| **后端运行时与框架** | **Node.js LTS + Hono** | Node `22 LTS` / Hono `4.x` | 基于 Web Standards (`Request`/`Response`)，原生 `streamSSE` 极度契合 AI 流式生成与多分支并发推送；冷启动快、内存占用低 | Express（缺乏原生异步错误处理与现代流式支持）；NestJS（过度重量化，偏离本地轻量自部署定位） |
| **契约与校验** | **Zod** | `3.24+` | 单一事实源：同时驱动 API 入参校验、前端表单校验、LLM 结构化输出 Schema（`StateDelta` / `ConsistencyReport`） | Class-Validator（依赖装饰器与运行时反射，不适合与 Vercel AI SDK 共享 Schema） |
| **数据库与 ORM** | **SQLite (`better-sqlite3`) + Drizzle ORM** | Drizzle `0.38+` | 本地单文件落盘、WAL 模式高并发读、零运维、备份即拷贝；Drizzle 生成强类型 SQL 且无重型运行时引擎（对比 Prisma 二进制体积大） | PostgreSQL（要求用户额外安装或维护独立 DB 容器，违背极简本地优先目标）；IndexedDB（难以安全托管 BYOK 加密密钥、不支持后端直接流式代理与本地文件导出） |
| **本地混合检索** | **SQLite FTS5 + `sqlite-vec`** | SQLite 内置 / `sqlite-vec` | **MVP** 用 FTS5（`trigram` 分词器天然支持中文任意子串精确检索）；**Phase 2** 加载 `sqlite-vec` 扩展在同一事务库内执行祖先链隔离的向量检索 | 独立 Chroma / Qdrant / Milvus（运维组件翻倍，且跨库联表过滤祖先链易出现一致性裂缝） |
| **AI 模型网关** | **Vercel AI SDK (`ai`)** | `ai 4.x+` | 统一抽象 `streamText`（正文流式生成）、`generateObject`（Zod 强类型抽取 `StateDelta` 与一致性告警）、`embed`（向量化）；支持 `@ai-sdk/openai`、`@ai-sdk/anthropic`、`@ai-sdk/google`、`@ai-sdk/openai-compatible`（一站覆盖 DeepSeek、通义、硅基流动、OpenRouter、Ollama、LM Studio） | LangChain.js（抽象层过重、升级破坏性大、Prompt 控制不够透明）；各厂商原生 SDK 手写拼接（重复维护流式协议与错误重试逻辑） |
| **Token 计数** | **js-tiktoken + CJK 校准器** | `js-tiktoken 1.x` | 本地离线计算上下文各槽位 Token 预算，零网络耗时；对非 OpenAI 模型叠加安全系数（1.1x）防越界 | 依赖云端 CountTokens 接口（引入额外网络往返延迟，无法实现上下文面板实时拖动反馈） |
| **密钥加密** | **Node.js `node:crypto` (AES-256-GCM)** | Node 内置 | 认证加密本地存储用户 BYOK API Key，每次加密使用独立随机 96-bit IV + AuthTag，杜绝第三方弱加密依赖 | 明文存 SQLite 或前端 `localStorage`（严重安全隐患，存在 XSS 或数据库备份泄露密钥风险） |
| **测试体系** | **Vitest + Testing Library + Playwright** | Vitest `3.x` / PW `1.50+` | Vitest 毫秒级单元测试 `packages/core` 与 `:memory:` SQLite 集成测试；Playwright 覆盖画布交互、分支采纳与 Mock SSE 流式写作 E2E | Jest（ESM + TypeScript 配置繁琐且执行较慢） |
| **容器与部署** | **Docker (Multi-stage `node:22-slim`)** | Docker Compose v2 | 单镜像同时内置服务端与前端静态资源，仅暴露单端口（默认 `13721`）与单持久化数据卷 `/data` | 前后端双容器 + Nginx + DB 四容器编排（显著抬高个人作者自部署门槛） |

---

## 3. 关键技术取舍深度说明

### 3.1 为什么是“本地后端 + SQLite”，而不是“纯浏览器 IndexedDB 直连 AI”？

许多轻工具尝试纯前端直连大模型 API，但在 AI 小说创作台场景下会撞上四堵硬墙：
1. **CORS 拦截**：Anthropic (Claude)、本地 Ollama（未配置跨域头时）及部分中转站会直接拒绝浏览器端跨域请求。
2. **密钥安全**：将 API Key 存入浏览器 `localStorage` / `IndexedDB` 极易被浏览器插件或 XSS 窃取；放在本地后端加密后，前端永不接触明文 Key。
3. **重计算与大文件处理**：百万字长篇的全文检索、祖先链状态折叠缓存、批量章节导入解析、`sqlite-vec` 向量查询以及 DOCX/EPUB 导出在 Node.js 后端运行更稳定且不阻塞浏览器主线程（确保画布 60 FPS）。
4. **桌面端与 Docker 复用**：单机运行 `node` 服务、Docker 自部署、未来封装 Electron/Tauri 桌面端完全共享同一套本地后端，无需维护两套存储与网络代码。

### 3.2 为什么选择 SQLite FTS5 (`trigram`) + `sqlite-vec` 而不是独立向量库？

本产品最致命的一致性红线是 **“严格分支隔离检索”** —— 在第 25 章分支 B 写作时，绝对不能召回第 25 章分支 A 或已废弃分支里的设定和剧情。
- 如果将文本切块塞进外部向量库，当分支频繁创建、改写、删除或重挂时，极易产生孤儿向量或过滤滞后。
- 将关系表（节点图）、FTS5 全文索引表、`sqlite-vec` 向量表全部放在**同一个 SQLite 数据库**中，不仅增删改在同一个 ACID 事务内完成，还能在查询阶段严格限定 `WHERE node_id IN (SELECT ancestor_id ...)`，从根源消灭跨分支幻觉污染。
- 针对中文检索，SQLite 内置 `tokenize='trigram'` 无需编译第三方中文分词动态库即可在跨平台（Windows/macOS/Linux）开箱支持任意中文词组子串匹配（如搜索“青云剑”准确命中“手中青云剑鸣响”），兼顾部署零痛点与中文检索召回率。

### 3.3 为什么将领域引擎抽离为纯 TypeScript `packages/core`？

画布 DAG 拓扑、最近公共祖先（LCA）主线切换、分支 `StateDelta v2` 折叠（物理态/认知边界/称谓）、上游回改精准波纹分析、7 槽位上下文编译与防旧检索覆写、以及审校证据验真过滤是本系统最核心也最容易出隐蔽 Bug 的逻辑。将其完全与 React、Hono、Drizzle 解耦放入 `packages/core`：
- 所有核心不变量可通过纯函数单元测试在 **< 1 秒内**跑完上百组极端分支/循环/长链用例。
- 架构清晰度高，后续即便演进至多端同步或更换存储后端，核心领域资产 100% 复用。

---

## 4. 运行与部署形态演进路线

```mermaid
flowchart LR
    Core["统一代码库 (Monorepo)\nReact SPA + Hono Local API + SQLite"]

    Mode1["形态 1 (MVP): 本机一键启动\npnpm start -> 127.0.0.1:13721\n数据落盘 ~/.inkloom/data/"]
    Mode2["形态 2 (MVP): Docker 单容器自部署\ndocker compose up -d\n挂载单卷 /data"]
    Mode3["形态 3 (Phase 3): 桌面客户端\nTauri / Electron 外壳\n内嵌 Local API (随机端口+会话Token)\nOS Keychain 托管主密钥"]

    Core --> Mode1
    Core --> Mode2
    Core --> Mode3
```

---

## 5. 环境前置要求

- **开发环境**：Node.js `>= 22.12.0`（LTS）、pnpm `>= 9.15.0`、Git。
- **原生模块构建说明**：`better-sqlite3` 在主流平台（Windows x64、macOS arm64/x64、Linux x64/arm64）提供预编译二进制（prebuild）；Docker 镜像内通过 `node:22-slim` 构建阶段处理原生依赖并裁剪运行镜像（目标体积 `< 180MB`）。
- **浏览器兼容**：现代常青浏览器（Chrome / Edge / Safari / Firefox 最新两个大版本）。
