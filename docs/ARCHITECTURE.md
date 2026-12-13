# InkLoom（墨织）— 系统架构设计文档 (ARCHITECTURE)

> 架构蓝图。下列目录、表结构、路由和协议描述目标形态。本机示例端口已随工作台更新，当前可用范围见 [README](../README.md)。

| 文档属性 | 内容 |
| :--- | :--- |
| **文档版本** | v1.0.0 |
| **架构风格** | 本地优先分层单体（Modular Monolith）+ 纯函数领域内核 + 反应式画布前端 |
| **核心攻坚点** | 分支隔离的状态演化（Git-like Delta Folding）、确定性上下文编译、流式并发多分支推演 |

---

## 1. 整体分层架构

```mermaid
flowchart TB
    subgraph Client["前端应用 (apps/web — React 19 + Vite)"]
        CanvasUI["无限画布层\n@xyflow/react + Dagre + LOD 节点"]
        EditorUI["沉浸式写作抽屉\nTipTap + @实体提及 + Inline Diff"]
        InspectorUI["上下文透视与审校面板\nToken 预算条 + Pending StateDelta"]
        ClientState["状态层\nZustand(UI/Undo) + TanStack Query(Server Cache)"]
    end

    subgraph Server["本地服务网关 (apps/server — Hono on Node 22)"]
        RestAPI["REST API (Zod 校验)\n/api/projects, /nodes, /bible, /branches, /export"]
        SSEStream["SSE 流式引擎\n正文流式生成 / 多分支并发推演 / 审校推送"]
        ModelHub["AI 多模型适配网关\nVercel AI SDK + 场景路由 + AES-256-GCM 密钥库"]
        JobRunner["本地异步任务队列\n摘要生成 / StateDelta 抽取 / 向量索引"]
    end

    subgraph Core["纯领域内核 (packages/core — 零框架依赖)"]
        GraphEngine["DAG 图引擎\n无环校验 / LCA 主线切换 / 祖先链遍历"]
        StateFolder["分支状态与波纹引擎\n物理态+认知边界+称谓折叠 / Ripple 影响分析"]
        ContextCompiler["7槽位上下文编译器 v2\n章末锚点 / 祖先隔离检索 / 时序覆写防呆"]
        RuleLinter["规则与证据验真引擎\n写前Beats预检 / 写后规则审校 / 证据链过滤"]
    end

    subgraph Storage["本地单一存储引擎 (SQLite WAL)"]
        RelDB[("关系表\nProjects / Nodes / Edges / Bible / Deltas / Snapshots")]
        FTS5[("SQLite FTS5\n中文 Trigram 全文索引")]
        VecDB[("sqlite-vec (Phase 2)\n本地语义向量索引")]
    end

    Client <-->|"HTTP JSON + SSE (同源单端口)"| Server
    Server --> Core
    Server --> Storage
    ModelHub <-->|"HTTPS / Localhost"| ExternalLLM["OpenAI / Claude / Gemini /\nDeepSeek / Ollama / Compatible"]
```

---

## 2. 仓库目录结构规划（Monorepo）

```text
InkLoom/
├── README.md
├── AGENTS.md                       # AI 编程代理与协作者执行总纲
├── package.json                    # pnpm workspace 根脚本
├── pnpm-workspace.yaml
├── turbo.json                      # Turborepo 构建与测试管线
├── biome.json                      # 全局统一 Lint & Format 配置
├── tsconfig.base.json              # 严格模式基础 TS 配置
├── docker/
│   ├── Dockerfile                  # 多阶段构建（编译前后端 -> 精简运行镜像）
│   └── docker-compose.yml          # 单容器单数据卷自部署配置
├── docs/
│   ├── PRD.md
│   ├── TECH_STACK.md
│   ├── ARCHITECTURE.md
│   ├── CONSISTENCY_ENGINE.md       # 前后文本一致性引擎深度专项设计
│   └── CONSTRAINTS.md
├── packages/
│   ├── shared/                     # 共享 Zod Schema、DTO、SSE 事件类型、中文字数工具
│   │   └── src/
│   │       ├── schemas/            # project / node / bible / state-delta-v2 / ai / export
│   │       ├── events/             # SSE discriminated union definitions
│   │       └── utils/              # cjk-word-count, id-generator (nanoid/ulid)
│   └── core/                       # 纯领域逻辑（严禁 import React/Hono/SQLite）
│       └── src/
│           ├── graph/              # DAG 拓扑校验、LCA 查找、Promote 主线算法、子树操作
│           ├── state/              # StateDelta v2 折叠器、认知边界视图、Snapshot 策略、Ripple 波纹分析、Branch Diff
│           ├── context/            # 7 槽位 ContextCompiler v2、Temporal Override 时序防呆包装、Token 预算分配器
│           ├── consistency/        # 写前 Beats 预检、确定性规则哨兵、审校证据链验真过滤器
│           └── prompts/            # 版本化 Prompt 模板集中管理（禁止散落硬编码）
└── apps/
    ├── server/                     # Hono 本地后端 + SQLite + AI 网关
    │   └── src/
    │       ├── index.ts            # 服务启动入口（托管静态前端 + 挂载 API）
    │       ├── db/                 # Drizzle Schema、迁移脚本、WAL/FTS5/vec 初始化
    │       ├── repositories/       # 数据访问层（唯一允许操作 Drizzle 的层级）
    │       ├── routes/             # REST & SSE 路由定义
    │       ├── services/           # 业务编排（连接 Core、Repository、AI Gateway）
    │       ├── ai/                 # Vercel AI SDK 适配器、任务路由、重试与限流
    │       ├── crypto/             # AES-256-GCM 本地主密钥与 BYOK 加解密
    │       └── jobs/               # 内存持久化混合异步任务执行器（摘要/抽取/向量）
    └── web/                        # React 19 + Vite 前端工作台
        └── src/
            ├── app/                # 路由、全局 Provider、主题系统
            ├── features/
            │   ├── canvas/         # React Flow 画布、自定义 LOD 节点、边渲染、Dagre 排版
            │   ├── editor/         # TipTap 写作抽屉、@实体提及、Inline AI Diff
            │   ├── branching/      # 多分支推演弹窗、分支横向对比、采纳为主线流程
            │   ├── bible/          # 设定库管理、硬性红线、伏笔追踪板
            │   ├── consistency/    # 上下文透明面板、Pending StateDelta 确认、审校告警列表
            │   ├── models/         # BYOK 模型配置、连通性测试、任务路由
            │   └── export/         # 主线导出、已有小说导入向导、项目备份
            ├── components/ui/      # shadcn/ui 基础组件
            └── lib/                # Typed API Client、SSE 流消费器、快捷键管理
```

---

## 3. 核心领域数据模型与算法设计

### 3.1 故事拓扑模型：单父叙事树 + 多边辅助图

为了同时满足“**无限画布自由连线表达伏笔**”与“**分支历史严格确定、状态可折叠**”，图结构被显式解耦为两类边：

1. **叙事流边（Narrative Tree Edge，通过 `story_nodes.parent_id` 表达）**：
   - 每个非根节点拥有**且仅有一个** `parent_id`，构成以虚拟/开篇根节点为起点的严格有根树（Rooted Tree）。
   - 任何节点 $v$ 的叙事历史路径 $\text{Ancestors}(v) = [v_0, v_1, \dots, v]$ 都是**数学上唯一且无环的**。
   - **好处**：彻底规避多父合并（Diamond Merge）带来的语义状态冲突难题；完美契合“单主线 + 多思路探索分支”的小说创作心智。
2. **辅助语义边（`reference_edges` 表）**：
   - 支持任意两个节点之间建立 `foreshadow`（伏笔埋设→回收）、`callback`（剧情呼应）、`contrast`（对比/参考）虚线连线。
   - 仅用于画布视觉关联与上下文编译器加权召回，不改变 `parent_id` 叙事继承关系。

### 3.2 采纳为主线算法（Promote to Mainline）

当作者决定将分支节点 $T$ 采纳为新主线时，系统在一个数据库事务内执行确定性切换：

```mermaid
flowchart LR
    R["Ch.1 (主线)"] --> C2["Ch.2 (主线 / LCA)"]
    C2 ==>|"旧主线 -> 自动降级 archived"| A3["Ch.3A (旧主线)"]
    A3 ==> A4["Ch.4A (旧主线)"]
    C2 -.->|"新采纳 -> 提升 mainline"| B3["Ch.3B (探索分支)"]
    B3 -.-> B4["Ch.4B (目标节点 T)"]
```

**执行步骤（事务原子操作）**：
1. 计算当前主线头节点 $H_{\text{old}}$ 的祖先集合 $A(H_{\text{old}})$ 与目标节点 $T$ 的祖先路径 $P(T) = [v_0, \dots, v_k = T]$。
2. 找到 $P(T)$ 与 $A(H_{\text{old}})$ 的最深交点，即最近公共祖先 $\text{LCA}$。
3. 将原主线中位于 $\text{LCA}$ 之后的节点（$\text{LCA} \to \dots \to H_{\text{old}}$）的 `branch_status` 从 `mainline` 更新为 `archived`。
4. 将路径 $\text{LCA} \to \dots \to T$ 上所有节点的 `branch_status` 更新为 `mainline`。
5. 若 $T$ 下方存在唯一未分叉子链且作者选择「连带后续草稿提升」，则沿该子链推进至末端 $T_{\text{leaf}}$；否则止步于 $T$。
6. 更新 `projects.main_head_id = new_head_id`，并在 `branch_events` 审计表写入一条切换记录以支持一键回退（Undo Promote）。

---

### 3.3 分支隔离状态机（Git-like StateDelta Folding）

传统 AI 小说工具把角色当前境界、生死、道具存在一张全局可变表里，一旦开分支就会立刻串线。InkLoom 采用 **基线不可变 + 节点挂增量 + 定期快照加速** 模式：

```text
EffectiveState(Node_k) = Fold(
    StoryBible(Project),
    StateDelta(Node_0),
    StateDelta(Node_1),
    ...
    StateDelta(Node_k)
)
```

#### `StateDeltaV2` 与 `EndingAnchor` 核心结构（Zod Schema 强约束）

为覆盖长篇创作中的物理状态、道具损毁、动态称谓、**角色认知边界（防上帝视角泄密）**以及非递归原子事件账本，`StateDelta` 采用 v2 结构（完整字段说明与演进策略详见 [CONSISTENCY_ENGINE.md](CONSISTENCY_ENGINE.md)）：

```typescript
interface StateDeltaV2 {
  version: 2;
  timelineAnchor?: {
    eraLabel: string;          // 如 "天元历三年·十月十二·子时"
    dayOffset?: number;        // 相对开篇天数（非回忆节点单调非减）
    isFlashback?: boolean;     // 显式插叙/回忆标记
  };
  characterUpdates: Array<{
    entityId: string;
    alive?: boolean;
    location?: string;
    injuriesAdd?: Array<{ name: string; severity: 'minor' | 'severe' | 'critical'; note?: string }>;
    injuriesHeal?: string[];
    statusTagsAdd?: string[];
    statusTagsRemove?: string[];
    attributesPatch?: Record<string, string | number | boolean>;
  }>;
  inventoryUpdates: Array<{
    ownerEntityId: string;
    itemId?: string;
    itemName: string;
    action: 'acquire' | 'transfer' | 'consume' | 'damage' | 'destroy' | 'repair';
    targetOwnerEntityId?: string;
    conditionAfter?: string;
  }>;
  relationshipUpdates: Array<{
    fromEntityId: string;
    toEntityId: string;
    relation?: string;
    trustDelta?: number;
    publicAddressTerm?: string;   // 动态公开称谓
    privateAddressTerm?: string;  // 动态私下称谓
  }>;
  knowledgeUpdates: Array<{       // 角色认知边界（Epistemic State）
    holderEntityId: string;       // 可用 "__READER__" 表示仅读者知晓
    factKey: string;
    summary: string;
    epistemicStatus: 'unaware' | 'suspects' | 'knows' | 'misled';
    misledBelief?: string;
  }>;
  foreshadowingUpdates: Array<{
    foreshadowId?: string;
    title: string;
    action: 'plant' | 'advance' | 'resolve' | 'abandon';
    importance?: 'major' | 'minor';
    detail: string;
  }>;
  atomicEvents: Array<{           // L1 非递归原子事件账本（杜绝摘要传话失真）
    eventId: string;
    summary: string;
    involvedEntityIds: string[];
    quoteAnchor?: string;
  }>;
  newEntityProposals?: Array<{
    type: 'character' | 'location' | 'faction' | 'item';
    name: string;
    aliases?: string[];
    description: string;
  }>;
}
```

#### 状态提交门禁、快照加速与上游波纹传播
- **双轨存储**：每个节点区分 `pending_delta_json`（AI 刚抽取出、等待作者审核）与 `committed_delta_json`（作者确认生效的权威增量）。只有 `committed_delta_json` 参与下游节点的 `EffectiveState` 折叠。
- **章末衔接锚点 (`ending_anchor_json`)**：每个节点同时沉淀章末现场锚点（精确位置、天气时间、在场人员、瞬时动作/手持物、最后对白），供直系子节点无缝承接。
- **快照缓存（Snapshot Checkpointing）**：每当路径深度满足 `depth % 10 === 0` 时，系统自动将折叠后的 `EffectiveState` 序列化缓存到 `state_snapshots` 表并记录 `lineage_hash`。
- **上游回改精准波纹传播（Ripple Impact Engine）**：当上游节点修改 `committed_delta_json` 时，在同一事务内将全部后代快照置为 `is_stale = 1`；同时通过 `DeltaDiff` 提取变更的实体/道具/伏笔/认知键，仅将**实际引用或依赖了受影响键的下游节点**标为 `consistency_status = 'impacted'` 并写入 `ripple_impacts`，避免大范围告警疲劳。

---

## 4. 数据库 Schema 设计（SQLite + Drizzle ORM）

```mermaid
erDiagram
    projects ||--o{ story_nodes : "contains"
    projects ||--o{ arc_groups : "organizes"
    projects ||--o{ bible_entities : "defines"
    projects ||--o{ hard_rules : "enforces"
    projects ||--o{ style_anchors : "calibrates"
    story_nodes ||--o{ story_nodes : "parent_id (Tree)"
    story_nodes ||--o{ reference_edges : "source / target"
    story_nodes ||--o{ node_versions : "history"
    story_nodes ||--o| state_snapshots : "caches"
    story_nodes ||--o{ consistency_issues : "diagnoses"
    story_nodes ||--o{ ripple_impacts : "tracks"
    ai_providers ||--o{ ai_task_routes : "routes"
```

### 核心数据表清单

| 表名 | 关键字段 | 索引与约束说明 |
| :--- | :--- | :--- |
| `projects` | `id`, `title`, `synopsis`, `style_prompt`, `default_pov_mode`, `anti_cliche_terms_json`, `main_head_id`, `settings_json`, `created_at`, `updated_at` | `anti_cliche_terms_json` 存去 AI 味黑名单；`settings_json` 存默认上下文预算与字数口径 |
| `style_anchors` | `id`, `project_id`, `category` (`dialogue`/`action`/`narration`), `title`, `excerpt`, `source_node_id`, `enabled` | 黄金文风范例库（Few-Shot 风格校准锚点） |
| `arc_groups` | `id`, `project_id`, `title`, `color`, `summary`, `pos_x`, `pos_y`, `width`, `height`, `collapsed` | 卷/幕画布容器，不干预叙事父子链；`summary` 基于卷内 L1 原子事件非递归聚合 |
| `story_nodes` | `id`, `project_id`, `parent_id`, `arc_group_id`, `node_type` (`chapter`/`scene`), `branch_status` (`mainline`/`exploring`/`archived`), `branch_label`, `depth`, `title`, `opening_mode` (`seamless`/`scene_cut`), `transition_note`, `pov_mode`, `pov_entity_id`, `beats_json`, `content_md`, `summary`, `ending_anchor_json`, `mentioned_entity_ids_json`, `word_count`, `pos_x`, `pos_y`, `committed_delta_json`, `pending_delta_json`, `delta_status`, `consistency_status` (`clean`/`warn`/`error`/`impacted`/`stale`), `updated_at` | 索引：`(project_id, parent_id)`、`(project_id, branch_status)`、`(project_id, consistency_status)`；外键删除策略严格禁止误删非空子树 |
| `reference_edges` | `id`, `project_id`, `source_node_id`, `target_node_id`, `edge_type` (`foreshadow`/`callback`/`reference`), `label` | 跨章辅助虚线，唯一约束 `(source, target, edge_type)` |
| `bible_entities` | `id`, `project_id`, `entity_type` (`character`/`location`/`faction`/`item`), `name`, `aliases_json`, `description`, `voice_samples_json`, `base_attributes_json`, `pinned_global` | 角色/地点/势力/道具基线档案；`voice_samples_json` 存人物典型原声语录防 OOC |
| `hard_rules` | `id`, `project_id`, `category` (`world`/`style`/`taboo`), `content`, `priority`, `enabled` | 绝对红线规则表，始终优先注入 ContextCompiler |
| `state_snapshots` | `node_id` (PK), `project_id`, `lineage_hash`, `effective_state_json`, `is_stale`, `computed_at` | 祖先链状态折叠缓存（含物理态、认知边界、动态称谓、活跃伏笔） |
| `consistency_issues` | `id`, `project_id`, `node_id`, `severity` (`error`/`warn`/`info`), `source` (`rule`/`llm`), `dimension` (`fact_inventory`/`epistemic_leak`/`pov_voice`/`seam_continuity`/`rule_foreshadow`/`cliche`), `message`, `current_excerpt`, `evidence_type`, `source_ref_id`, `source_quote`, `confidence`, `fix_suggestion`, `status` (`open`/`resolved`/`ignored`) | 双证据链审校告警；服务端入库前强制校验 `current_excerpt` 与 `source_ref_id` 真实性 |
| `ripple_impacts` | `id`, `project_id`, `source_node_id`, `target_node_id`, `changed_keys_json`, `reason`, `status` (`pending`/`resolved`/`dismissed`), `created_at` | 上游回改精准波纹记录，驱动「受影响章节巡检队列」 |
| `node_versions` | `id`, `node_id`, `content_md`, `beats_md`, `word_count`, `reason` (`autosave`/`before_ai`/`manual`), `created_at` | 章节级本地时间旅行快照（默认保留最近 50 版或按时间压缩） |
| `story_nodes_fts` | Virtual Table `USING fts5(node_id UNINDEXED, project_id UNINDEXED, title, summary, content_md, tokenize='trigram')` | 触发器或仓储事务同步维护，支持中文子串检索 |
| `node_chunks_vec` | *(Phase 2)* `sqlite-vec` 虚拟表 + 映射表 `(chunk_id, project_id, node_id, chunk_index, text_excerpt)` | 严格配合祖先链 `node_id IN (...)` 过滤执行语义检索 |
| `ai_providers` | `id`, `name`, `provider_type` (`openai`/`anthropic`/`google`/`openai_compatible`), `base_url`, `api_key_ciphertext`, `api_key_iv`, `api_key_tag`, `key_preview`, `models_json`, `enabled` | BYOK 加密密钥库，`api_key_*` 永不透出至前端响应 DTO |
| `ai_task_routes` | `task_type` (PK: `writing`/`planning`/`extraction`/`embedding`), `provider_id`, `model_id`, `temperature`, `max_output_tokens` | 按场景模型路由配置 |
| `ai_usage_logs` | `id`, `project_id`, `node_id`, `task_type`, `provider_id`, `model_id`, `prompt_tokens`, `completion_tokens`, `latency_ms`, `status`, `created_at` | 本地成本审计与调试日志 |

---

## 5. 上下文编译器与三道一致性防线流水线

> 完整的一致性算法与六大崩坏防护机制详见专项文档 [CONSISTENCY_ENGINE.md](CONSISTENCY_ENGINE.md)。

### 5.1 确定性上下文编译流程（ContextCompiler v2）

当作者在节点 $v$ 发起 AI 创作（分节拍生成 / 整章扩写 / 续写 / 多分支推演）时，`ContextCompiler v2` 执行完全确定性的编译流程，并可先通过 `POST /api/v1/nodes/:id/context-preview` 供前端「上下文透视面板」实时预览：

```mermaid
sequenceDiagram
    participant UI as 前端写作抽屉
    participant API as Hono Server
    participant Core as packages/core
    participant DB as SQLite (Rel + FTS5 + Vec)
    participant LLM as AI Gateway (Vercel AI SDK)

    UI->>API: 1. 写前 Beats 预检 / 请求上下文预览 / 发起流式生成
    API->>DB: 2. 递归 CTE 查询 Ancestors(node_id) + 父节点 EndingAnchor
    API->>Core: 3. StateFolder 折叠 EffectiveState(parent_id) (含认知边界与称谓矩阵)
    API->>Core: 4. 写前预检 (RuleLinter 校验 Beats 生死/道具/视角)
    API->>DB: 5. 仅在 Ancestors 集合内执行 FTS5 (+ Vec) 混合检索
    API->>Core: 6. TemporalOverrideWrapper 标注旧片段后续变更 + 7槽位预算编译
    alt 预览模式
        API-->>UI: 返回 7 槽位明细、认知边界清单与精确 Token 占比
    else 生成模式
        API->>LLM: 7. 按 task_type 路由模型发起 streamText
        LLM-->>API: Token Stream
        API-->>UI: SSE 推送 token_delta / usage / done
    end
```

#### 7 槽位预算分配默认策略（总输入预算可配，默认 `24,000` Tokens）

| 优先级 | 槽位 | 默认预算占比 | 核心内容与裁剪降级策略 |
| :--- | :--- | :--- | :--- |
| **P0** | **Slot 1: 宪法与文风锚点** | ~12% | 系统约束、`hard_rules`、POV 视角锁、匹配场景的 1~2 段 `style_anchors` 黄金文风范例、精简去 AI 味黑名单（永不裁剪） |
| **P0** | **Slot 2: 有效世界状态与认知边界** | ~18% | `EffectiveState(parent)` 裁剪视图：出场/活跃角色的物理态、伤势、道具、**动态称谓表**与 **POV 角色认知盲区禁令** |
| **P0** | **Slot 3: 章末无缝桥接区 (L0)** | ~22% | 父节点 `EndingAnchor` + 末尾 `1,000~2,500` 字完整原文（按 `openingMode` 附加无缝顺承或显式转场指令，按段落边界截断） |
| **P0** | **Slot 4: 本章任务与已写节拍** | ~12% | 本章结构化 Beats 清单与本节点已写完的前序节拍正文（保障 4,000+ 字单章内部起承转合不跑偏） |
| **P1** | **Slot 5: 活跃伏笔与显式连线** | ~12% | 当前分支未回收伏笔 + 画布 `reference_edges` 手动连线指向的历史节点原文/事实卡（用户 Pin 项受保护） |
| **P1** | **Slot 6: 非递归分层历史记忆 (L1/L2)** | ~14% | 近 6~10 章 L1 原子事件账本与摘要 + 更早 L2 卷级非递归聚合摘要（杜绝摘要套摘要失真） |
| **P2** | **Slot 7: 时序防呆祖先链隔离检索** | ~10% | 仅在 `Ancestors(node)` 内执行 FTS5 + `sqlite-vec` RRF 混合检索；经 **TemporalOverrideWrapper** 自动为已过时实体的早期片段注入「后续状态已变更」覆写警告头 |

### 5.2 写后双轨证据链审校与波纹传播流程

1. 作者保存章节正文或点击「分析一致性与状态」。
2. **Track A（即时确定性校验，< 10ms，0 Token）**：`RuleConsistencyLinter` 立即检查生死、时间单调性、伏笔状态机、动态称谓冲突、去 AI 味套话密度与基础 POV 越权。
3. **Track B（后台异步结构化抽取与五维审校）**：使用 `extraction` 路由模型调用 `generateObject`：
   - 提取本章 `summary`、`ending_anchor_json` 与候选 `pending_delta_json`（含 `atomicEvents` 与 `knowledgeUpdates`）；
   - 按五维度输出 `ConsistencyIssues`，并经 **服务端证据验真过滤器（Evidence Verifier）** 校验每条告警的 `current_excerpt` 是否真实存在于本章原文、`source_ref_id` 是否属于当前祖先链或设定库，**直接丢弃伪造引用或置信度 `< 0.65` 的幻觉告警**。
4. 作者在审校抽屉勾选确认 `pending_delta_json` 后，服务端在同一 SQLite 事务内合入 `committed_delta_json`、将全部后代 `state_snapshots.is_stale` 置为 `1`，并运行 `RippleAnalyzer` 精准标记实际依赖变更实体的下游章节为 `impacted`。

---

## 6. 多分支并发推演与 SSE 通信协议

长篇创作中「一键生成 3 个分支」属于高延迟并发流式任务，后端采用统一 SSE（Server-Sent Events）协议替代轮询或复杂 WebSocket：

- **端点**：`POST /api/nodes/:parentId/branches/generate`（请求体包含 `branches: Array<{ label, directionPrompt, tone? }>`，最多并发 4 路，支持 `AbortController` 客户端断连自动中止上游 LLM 调用以节省 Token 费！）。
- **事件流格式（强类型 Discriminated Union）**：
  - `event: branch_created` — 预先在数据库落盘探索节点并返回 `nodeId` 与推荐坐标 `(x, y)`，画布立刻出现骨架卡片。
  - `event: chunk` — `{ branchIndex, nodeId, field: 'title' | 'beats' | 'prose', delta }`，画布上的多张分支卡片可同步实时浮现文字！
  - `event: branch_done` — `{ branchIndex, nodeId, summary, estimatedImpact, usage }`。
  - `event: branch_error` — 单路失败不影响其他分支继续完成（部分成功隔离策略）。
  - `event: done` — 全部并发分支结束。

---

## 7. API 接口边界概览

所有 API 统一挂载在 `/api/v1`，请求与响应全部经 `packages/shared` 中的 Zod Schema 校验：

| 模块 | 核心端点 | 说明 |
| :--- | :--- | :--- |
| **Projects** | `GET/POST /projects`, `GET/PATCH/DELETE /projects/:id`, `POST /projects/:id/backup`, `POST /projects/restore` | 作品生命周期与 `.inkloom.json` 完整导入导出 |
| **Canvas Graph** | `GET /projects/:id/graph`, `POST /projects/:id/nodes`, `PATCH /nodes/:id`, `PATCH /nodes/positions/batch`, `DELETE /nodes/:id` | 一次拉取完整轻量化画布节点/边/卷容器（正文 `content_md` 按需懒加载以保持 500 节点首屏秒开！） |
| **Branching** | `POST /nodes/:id/fork`, `POST /nodes/:id/promote`, `POST /projects/:id/promote/undo`, `GET /nodes/compare?ids=a,b` | 分叉、采纳为主线、撤销切换、分支状态与正文 Diff |
| **Bible & State** | `CRUD /projects/:id/entities`, `CRUD /projects/:id/rules`, `CRUD /projects/:id/style-anchors`, `GET /nodes/:id/effective-state`, `POST /nodes/:id/delta/commit`, `GET /projects/:id/ripples` | 基线设定、黄金文风锚点、任意节点有效状态查询、增量确认与上游波纹巡检队列 |
| **AI & Consistency** | `POST /nodes/:id/preflight`, `POST /nodes/:id/context-preview`, `POST /nodes/:id/generate` (SSE), `POST /nodes/:id/rewrite` (SSE), `POST /nodes/:id/branches/generate` (SSE), `POST /nodes/:id/analyze` | 写前 Beats 预检、7 槽位上下文透视、分节拍/整章生成与改写、多分支推演、写后抽取与证据链审校 |
| **Models & Export** | `CRUD /providers`, `POST /providers/:id/test`, `GET/PUT /task-routes`, `POST /projects/:id/export`, `POST /projects/:id/import-text` | BYOK 加密配置、场景路由、主线导出与文本切章导入 |

> **关键性能优化设计**：`GET /projects/:id/graph` 仅返回画布渲染所需的元数据（标题、摘要、字数、坐标、状态灯、分支状态、关键角色 ID），**绝不一次性下发 500 章百万字正文**；正文 `content_md` 仅在打开右侧编辑抽屉时按单个节点懒加载 `GET /nodes/:id`。

---

## 8. 安全与本地主权架构

1. **绑定监听隔离**：本地单机模式默认仅监听 `127.0.0.1:13721`，拒绝局域网未授权探测；Docker 模式允许通过环境变量 `HOST=0.0.0.0` 显式放开（建议用户配合反代鉴权）。
2. **BYOK 信封加密**：首次启动时在数据目录生成高熵 256-bit 随机主密钥 `.master.key`（文件权限 `0600`，或通过环境变量 `INKLOOM_MASTER_KEY` 注入）；所有 Provider API Key 均经 AES-256-GCM 加密后写入 SQLite；API 返回给前端时仅展示前 3 后 4 位掩码（如 `sk-a***9f2b`）。
3. **导出脱敏保证**：项目备份 `.inkloom.json` 仅包含作品创作数据，物理隔离 `ai_providers` 表，确保分享工程文件给朋友或备份至网盘时绝不泄露任何 API Key。
