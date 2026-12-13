# InkLoom（墨织）— AI 编码代理与开发执行总纲 (AGENTS.md)

本文件为在本仓库中开展开发的 AI 编程代理与工程师提供精炼的架构入口与强制红线。修改任何代码前，请先查阅对应的详细规范文档：

- 产品需求与交互规范：[docs/PRD.md](docs/PRD.md)
- 前后文本一致性专项设计：[docs/CONSISTENCY_ENGINE.md](docs/CONSISTENCY_ENGINE.md)
- 技术栈选型与版本锁：[docs/TECH_STACK.md](docs/TECH_STACK.md)
- 系统架构与数据库设计：[docs/ARCHITECTURE.md](docs/ARCHITECTURE.md)
- 完整开发约束与测试门禁：[docs/CONSTRAINTS.md](docs/CONSTRAINTS.md)

---

## 1. 架构一句话速览

InkLoom 是一个 **本地优先的 TypeScript Monorepo Web 应用**：
- **前端 (`apps/web`)**：React 19 + Vite 6 + Tailwind v4 + shadcn/ui + `@xyflow/react`（无限画布）+ TipTap（写作抽屉）+ Zustand + TanStack Query。
- **后端 (`apps/server`)**：Node.js 22 LTS + Hono（REST + SSE）+ SQLite (`better-sqlite3` WAL + FTS5 + Phase 2 `sqlite-vec`) + Drizzle ORM + Vercel AI SDK（多模型 BYOK 网关）。
- **核心 (`packages/core` & `packages/shared`)**：零框架、零 I/O 的纯 TypeScript 领域引擎（DAG 图引擎、Git 式 `StateDelta v2` 分支物理态/认知边界/称谓折叠器、精准波纹分析器、7 槽位确定性 `ContextCompiler v2` 与 `TemporalOverrideWrapper`、写前/写后规则审校与证据验真过滤器）。

---

## 2. 不可违背的 8 条硬红线

1. **单父无环树**：`story_nodes.parent_id` 构成严格有根树，跨章伏笔/引用只能写入 `reference_edges`。
2. **严格分支隔离 + 防旧检索覆写**：任何 FTS5 或向量检索在拼装上下文时，**必须强制过滤 `node_id IN (Ancestors(node))`**，严禁跨分支召回；早期片段若涉及后续已变更状态的实体，**必须注入时序覆写警告头**。
3. **状态门禁 + 精准波纹**：AI 抽取的 `StateDeltaV2` 先入 `pending_delta_json`，确认后合入 `committed_delta_json`；合入后必须在同一事务内将全部后代快照置为 `stale` 并运行精准波纹分析标记受影响下游章节。
4. **认知隔离与非递归记忆**：限制视角下必须注入 POV 角色认知边界禁令（防上帝视角泄密）；严禁“摘要套摘要”，章节原子事件只能从原文抽取。
5. **审校证据强制验真**：LLM 输出的一致性告警入库前必须校验 `current_excerpt` 与 `source_ref_id` 真实存在，伪造引用直接丢弃。
6. **纯领域内核边界**：`packages/core` 严禁引入 React、Hono、Drizzle、SQLite、Vercel AI SDK 或任何网络/文件 I/O。
7. **BYOK 安全与零泄漏**：API Key 仅在 `apps/server` 使用 AES-256-GCM 加密存盘；严禁返回前端明文、严禁写入日志、严禁包含在项目备份中；前端严禁直连第三方大模型 API。
8. **画布轻量化加载**：`GET /api/v1/projects/:id/graph` 严禁下发 `content_md` 正文大字段；所有 React Flow 自定义节点必须 `React.memo` 并避免订阅全量节点数组或连续浮点数 `zoom`。

---

## 3. 推荐实施顺序（MVP 阶段）

1. **阶段 0 — 脚手架搭建**：初始化 `pnpm` workspaces + `turbo.json` + `biome.json` + `tsconfig.base.json` + `packages/shared` + `packages/core` + `apps/server` + `apps/web`。
2. **阶段 1 — 纯领域内核先行 (`packages/shared` + `packages/core`)**：实现 Zod Schema、`GraphEngine`（含 LCA 采纳主线）、`StateFolder`、`ContextCompiler`、`RuleConsistencyLinter`，并写全 Vitest 单元测试（≥90% 覆盖）。
3. **阶段 2 — 本地存储与核心服务 (`apps/server`)**：实现 Drizzle Schema + SQLite WAL/FTS5 迁移、AES-256-GCM 密钥库、BYOK Vercel AI SDK 网关、核心 REST 与 SSE 接口及 `:memory:` SQLite 集成测试。
4. **阶段 3 — 无限画布与分支工作台 (`apps/web`)**：实现 React Flow 画布（LOD 节点、主线高亮、Dagre 排版、分叉与采纳为主线）+ 右侧沉浸写作抽屉（TipTap、`@实体`、Inline Diff、上下文透明面板、待确认 StateDelta 审阅）。
5. **阶段 4 — 导出备份与容器交付**：实现主线 TXT/MD 导出、`.inkloom.json` 导入导出、Docker 多阶段构建与 Playwright E2E 回归验证。

---

## 4. 校验命令约定（脚手架就绪后必须全部通过）

```bash
pnpm typecheck   # 全仓库 tsc --noEmit 零错误
pnpm lint        # Biome lint + format 零告警
pnpm test        # Vitest 单元测试与 SQLite 内存集成测试全绿
pnpm build       # 前后端及共享包全量编译通过
```
