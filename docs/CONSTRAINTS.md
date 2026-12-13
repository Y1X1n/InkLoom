# InkLoom（墨织）— 开发约束与工程规范 (CONSTRAINTS)

> 工程约束。下列门禁规定交付要求，不表示每项能力已实现或已通过验证。当前可用范围见 [README](../README.md)。

| 文档属性 | 内容 |
| :--- | :--- |
| **文档版本** | v1.0.0 |
| **适用范围** | 全体人类开发者与 AI 辅助编程代理 |
| **约束等级** | `[MUST]` 强制红线（CI/评审阻断） · `[SHOULD]` 强推荐规范 · `[MAY]` 可选建议 |

---

## 1. 核心领域不变量（Domain Invariants）

以下七条铁律是 InkLoom 守住长篇前后文本一致性与多分支可控性的根基（详见 [CONSISTENCY_ENGINE.md](CONSISTENCY_ENGINE.md)），任何代码修改均不得破坏：

### 1.1 单父无环叙事树铁律 `[MUST]`
- `story_nodes.parent_id` 构成的叙事图必须是严格无环的有根树（Rooted Tree）。
- 每个作品仅允许存在一个根节点（`parent_id IS NULL`）。
- 任何修改 `parent_id` 的操作（如移动节点、插入中间章）必须先在 `packages/core/src/graph` 中执行环检测（禁止将节点挂到自身或其任意后代下），校验失败必须拒绝事务。
- 跨章伏笔、呼应等非父子关系只能写入 `reference_edges`，绝不允许破坏单父树结构。

### 1.2 绝对分支隔离与防旧检索覆写铁律 `[MUST]`
- **状态折叠隔离**：计算任意节点 $v$ 的 `EffectiveState` 时，只允许折叠 $v$ 的唯一祖先链 $\text{Ancestors}(v)$ 上的 `committed_delta_json`，绝不允许混入兄弟分支、旁系分支或已归档分支的变更。
- **检索严格隔离**：无论 SQLite FTS5 全文检索还是 Phase 2 的 `sqlite-vec` 语义向量检索，在为节点 $v$ 编译上下文时，**必须在查询条件中强制限定 `node_id IN (Ancestors(v))`**。任何未带祖先链过滤的全局全文/向量召回均视为严重 P0 缺陷。
- **旧检索时序防呆**：任何从较早祖先节点 $a$ 召回进入上下文的片段，若命中实体在路径 $(a, p]$ 上发生过已提交状态变更，**必须经过 `TemporalOverrideWrapper` 注入「后续状态已变更」覆写警告头**，严禁裸塞过时片段诱导大模型吃书。

### 1.3 基线不可变、状态门禁与精准波纹铁律 `[MUST]`
- `bible_entities` 表示作品的第 0 版静态基线，AI 自动抽取流程**禁止直接篡改基线实体的核心属性**（新增实体只能写入 `newEntityProposals` 由作者确认后收录）。
- AI 写后抽取的 `StateDeltaV2` 只能写入 `pending_delta_json`，未经作者确认（或用户显式在设置中开启“低风险自动采纳”）前，不得合入 `committed_delta_json`。
- 每当任意节点的 `committed_delta_json` 发生变化时，**必须在同一事务内将该节点及其全部后代节点的 `state_snapshots.is_stale` 置为 `1`**，并运行 `RippleAnalyzer` 精准计算受变更实体影响的下游节点写入 `ripple_impacts`（严禁无差别将整个子树全部标红制造告警疲劳）。

### 1.4 分支零静默丢失铁律 `[MUST]`
- 执行「采纳为主线（Promote to Mainline）」时，原主线被替换下来的分支节点只能变更 `branch_status = 'archived'`，**严禁物理删除**，并必须记录可撤销的切换日志。
- 涉及物理删除一个拥有子节点的 `story_node` 时，接口必须要求前端显式传入 `cascade: true` 二次确认参数，默认直接拒绝防止误删整条剧情树。

### 1.5 AI 改写前自动保护快照 `[MUST]`
- 在对已有正文的节点执行任何会覆盖或大段修改 `content_md` 的 AI 操作（如全章重写、采纳多处改写）前，服务端必须自动写入一条 `reason = 'before_ai'` 的 `node_versions` 快照，保障作者稿件永不可逆丢失。

### 1.6 认知边界与非递归记忆铁律 `[MUST]`
- 当节点处于 `first_person` 或 `third_limited` 视角时，`ContextCompiler v2` **必须输出当前 POV 角色的认知边界块**，明确区分「仅读者知晓 (`__READER__`)」「该角色 `unaware` / `misled`」与「已确认知晓」，严禁将未解锁秘密作为该角色已知前提灌入 Prompt。
- **禁止摘要套摘要（Zero-Telephone-Game）**：章节摘要与 `atomicEvents` 只能从**本章原文**直接抽取；卷级摘要只能基于卷内各章 L1 原子事件账本与摘要直接聚合，严禁将旧摘要递归再压缩导致细节不可逆失真。

### 1.7 审校证据链强制验真铁律 `[MUST]`
- LLM 产出的每一条一致性告警入库前**必须经过服务端确定性证据验真过滤器（Evidence Verifier）**：
  1. `current_excerpt` 必须能在本章 `content_md` 中真实匹配定位；
  2. `source_ref_id` 必须真实存在于当前祖先链节点或本项目 `hard_rules` / `EffectiveState`；
  3. 伪造引用或置信度低于阈值（默认 `0.65`）的告警必须丢弃，严禁向作者展示无据幻觉误报。

---

## 2. 模块边界与依赖方向约束

Monorepo 内严格执行单向依赖拓扑，严禁循环引用或跨层越权调用：

```text
apps/web  ──────────┐
                    ▼
apps/server ──> packages/core ──> packages/shared
```

| 包 / 目录 | 允许依赖 | 明确禁止 `[MUST NOT]` |
| :--- | :--- | :--- |
| `packages/shared` | `zod`、纯 JS 无副作用工具 | 禁止引入 React、Node `fs`/`crypto`、Hono、SQLite 或任何业务实现 |
| `packages/core` | `packages/shared`、`js-tiktoken` | 禁止引入 React、Hono、Drizzle、`better-sqlite3`、Vercel AI SDK、网络 `fetch` 或文件系统 I/O；必须保持纯函数可测性 |
| `apps/server/src/routes` | `services`、`packages/shared` | 禁止直接引用 Drizzle DB 实例或手写 SQL；禁止在路由内拼接 Prompt |
| `apps/server/src/services` | `repositories`、`packages/core`、`ai` | 禁止直接操控原始 SQLite 连接对象（须通过 `repositories` 事务方法） |
| `apps/server/src/repositories` | `db` (Drizzle)、`packages/shared` | 禁止调用外部 HTTP 或 LLM 接口 |
| `apps/web` | `packages/shared`、前端 UI 库 | 禁止直接 `fetch` 第三方 LLM 接口；禁止直接 import `apps/server` 源码（仅可共享类型/Schema）；禁止将明文 API Key 存入浏览器任何存储介质 |

---

## 3. AI 工程、Prompt 与流式调用约束

### 3.1 Prompt 集中治理与透明可复现 `[MUST]`
- 所有系统 Prompt、状态抽取 Prompt、审校 Prompt 必须集中声明在 `packages/core/src/prompts/` 下并标注版本号（如 `STATE_EXTRACTION_PROMPT_V1`），**禁止散落在路由、服务或 React 组件中硬编码拼接**。
- `ContextCompiler` 的输出必须完全确定性：给定相同的 `StoryBible`、祖先链节点内容、用户手动勾选/剔除配置与 Token 预算，预览接口（`context-preview`）与实际生成接口（`generate`）必须产出**逐字节一致的上下文消息列表**。

### 3.2 结构化输出容错与降级 `[MUST]`
- 调用 LLM 执行 `StateDelta` 抽取或语义一致性审校时，必须通过 `packages/shared` 的 Zod Schema 强校验返回体。
- 当第三方模型（尤其是本地小参数 Ollama 模型）未严格遵循 JSON Schema 时：
  1. 最多自动重试 1 次（附带 Zod 校验错误信息修复）；
  2. 若仍失败，必须捕获错误并将任务标记为 `extraction_failed` 友好提示用户，**绝不可阻断章节正文保存或导致服务端未捕获异常崩溃**。
- 当用户未配置 `embedding` 模型时，混合检索必须自动优雅降级为纯 SQLite FTS5 检索，不得报错阻断写作。

### 3.3 流式中止透传与资源防护 `[MUST]`
- 所有 SSE 流式端点（`generate` / `rewrite` / `branches/generate`）必须监听客户端断开信号（`c.req.raw.signal`），并在客户端点击「停止」或关闭页面时**立即透传 `AbortSignal` 中止上游 LLM HTTP 请求**，防止后台继续白烧用户 Token。
- 单次「多分支并发推演」最大并发数硬上限为 `4`，并对同一 Provider 实施可配置的并发队列限制，避免触发 API `429 Rate Limit`。

### 3.4 可观测性与隐私日志红线 `[MUST]`
- 每次 AI 调用（无论成功/失败/中止）必须将元数据（`task_type`、`provider_id`、`model_id`、`prompt_tokens`、`completion_tokens`、`latency_ms`、`status`）写入 `ai_usage_logs`。
- **隐私脱敏**：服务端控制台日志（`stdout`/`stderr`）与错误上报严禁打印用户小说正文原文、`api_key` 明文、加密密钥或完整 Authorization 请求头。

---

## 4. 无限画布与前端性能红线

### 4.1 列表与正文字段物理分离 `[MUST]`
- 画布初始化接口 `GET /api/v1/projects/:id/graph` **严禁返回节点的 `content_md` 与 `committed_delta_json` 大字段**，仅返回渲染卡片所需的轻量化元数据（含不超过 160 字的 `summary`）。
- 正文 `content_md` 与完整 `EffectiveState` 仅在用户点击/打开具体节点抽屉时按单节点懒加载。

### 4.2 React Flow 高帧率渲染守则 `[MUST]`
- 画布必须启用 `onlyRenderVisibleElements={true}` 视口虚拟化。
- 所有自定义节点组件与自定义边组件必须使用 `React.memo` 包裹，且组件内部**禁止订阅整个 `nodes` / `edges` 数组**；仅通过稳定回调或精细 Selector 订阅当前节点状态与 `zoom` 档位（布尔值 `isCompactZoom` 而非连续浮点数 `zoom`！避免缩放每帧重渲染全部节点）。
- 节点拖拽坐标同步必须采用**拖拽结束（`onNodeDragStop`）或 500ms 批量防抖**调用 `PATCH /api/v1/nodes/positions/batch`，严禁在 `onNodesChange` 每帧触发 HTTP 请求。
- 严禁在后台数据刷新（TanStack Query `refetch`）时覆盖用户正在拖拽或尚未提交的本地坐标。

### 4.3 编辑器与中文排版守则 `[SHOULD]`
- 正文自动保存采用 `1500ms` 防抖，且当有未落盘修改时若用户切换页面/关闭标签页须触发 `beforeunload` 提醒。
- 中文字数统计统一调用 `packages/shared` 的 `countNovelWords()` 工具函数，前后端保持绝对一致，禁止前后端各自手写正则导致字数跳变。
- 所有核心操作须提供键盘快捷键（如 `Cmd/Ctrl + K` 全局定位、`Cmd/Ctrl + S` 强制保存、`Esc` 退出全屏专注模式、`Space + Drag` 画布漫游）。

---

## 5. 数据库、安全与 BYOK 密钥约束

### 5.1 SQLite 事务与配置约束 `[MUST]`
- 数据库连接初始化时必须显式执行：
  ```sql
  PRAGMA journal_mode = WAL;
  PRAGMA synchronous = NORMAL;
  PRAGMA foreign_keys = ON;
  PRAGMA busy_timeout = 5000;
  ```
- 所有多步骤写操作（采纳主线、提交状态增量 + 失效后代快照、更新正文 + 同步 FTS5 索引）必须在 `db.transaction(...)` 同步事务内原子完成。
- 所有表结构变更必须通过 `drizzle-kit` 生成确定性迁移文件并在服务启动时自动按序执行，严禁手写临时 `ALTER TABLE` 绕过迁移记录。

### 5.2 BYOK 密钥与本地网络安全 `[MUST]`
- 任何 API Key 入库前必须使用 AES-256-GCM + 随机 12 字节 IV 加密存储，主密钥来自环境变量 `INKLOOM_MASTER_KEY` 或数据目录下权限为 `0600` 的自动生成文件 `.master.key`。
- 服务端所有面向前端的 Provider DTO **严禁包含 `api_key`、`api_key_ciphertext`、`api_key_iv`、`api_key_tag` 字段**（通过 Zod 输出白名单强剥离），前端仅展示掩码 `key_preview`。
- 禁止在项目导出文件（`.inkloom.json`）中包含任何模型供应商密钥信息。
- 本地默认绑定 `127.0.0.1`；服务端针对 `POST /providers/:id/test` 及自定义 `base_url` 请求，须合理设置连接超时（默认 15s）与响应体大小上限，防止异常端点挂死本地服务。

---

## 6. 编码规范、测试门禁与协作约定

### 6.1 TypeScript 与代码风格 `[MUST]`
- `tsconfig.base.json` 必须开启：
  - `"strict": true`
  - `"noUncheckedIndexedAccess": true`
  - `"noImplicitOverride": true`
  - `"exactOptionalPropertyTypes": true`（在 DTO/核心引擎中优先保持精确可选性）
- **严禁滥用 `any` 与 `@ts-ignore`**：第三方边界必须使用 `unknown` + Zod parse 窄化类型。
- 所有代码提交前必须通过 `pnpm lint`（Biome 零 Error / 零 Warning）与 `pnpm typecheck`（`tsc --noEmit` 零错误）。
- 单文件长度原则上不超过 400 行（复杂组件或服务按职责拆分），单个函数圈复杂度保持克制。

### 6.2 分层测试门禁 `[MUST]`
| 测试层级 | 工具 | 覆盖目标与准入标准 |
| :--- | :--- | :--- |
| **领域单元测试** | Vitest | `packages/core` 全部算法（无环校验、LCA 采纳主线、跨分支物理态+认知边界+称谓折叠、快照失效、精准波纹分析、7 槽位预算裁剪、TemporalOverrideWrapper、写前/写后规则审校、证据链验真过滤）覆盖率 **≥ 90%** |
| **一致性专项基准测试** | Vitest Benchmark Suite | 必须包含 `consistency-benchmark.test.ts`：覆盖分支零泄漏、旧 RAG 覆写警告注入、认知盲区隔离、300 层折叠性能（热 `<15ms` / 冷 `<60ms`）、精准波纹命中率与伪造审校引用 100% 拦截 |
| **仓储与接口集成测试** | Vitest + SQLite `:memory:` | 覆盖事务一致性、FTS5 祖先链隔离检索验证（必须包含“验证绝不召回兄弟分支内容”的反向用例！）、上游改 Delta 触发快照失效与波纹写入、BYOK 加解密与 DTO 脱敏断言 |
| **核心链路 E2E** | Playwright (Mock LLM Server) | 覆盖：建书 → 设红线与角色 → 创建节点 → 分叉生成分支 → 写前预检与正文生成 → 确认 StateDelta → 采纳为主线 → 回改上游触发波纹巡检 → 导出主线 TXT |

- **回归铁律**：凡是修复分支串线、状态折叠偏差或图拓扑破坏类 Bug，必须先提交复现该 Bug 的失败测试用例，再修复代码使其转绿。

### 6.3 Git 提交与目录卫生 `[SHOULD]`
- 遵循 **Conventional Commits** 规范：
  - `feat(canvas): support LOD compact node rendering below 0.5x zoom`
  - `fix(core): prevent sibling branch leakage in FTS5 context retrieval`
  - `refactor(state): add snapshot checkpointing every 10 ancestor hops`
  - `docs(prd): refine mainline promotion rollback behavior`
- `.gitignore` 必须强制排除本地数据库与密钥文件：`*.db`, `*.db-wal`, `*.db-shm`, `.master.key`, `.env.local`, `data/`。
- 所有新增功能在合入主干前需完成自检清单：
  1. 是否破坏单父无环或分支隔离不变量？
  2. 是否修改了 DB Schema 并附带 Drizzle 迁移？
  3. 是否存在未脱敏的密钥或正文日志输出？
  4. `pnpm typecheck && pnpm lint && pnpm test` 是否全绿？
