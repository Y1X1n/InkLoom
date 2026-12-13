# InkLoom（墨织）— 前后文本一致性引擎深度设计 (CONSISTENCY_ENGINE)

> 一致性设计。下列场景与性能阈值用于验收，不是实测结论。当前可用范围见 [README](../README.md)。

| 文档属性 | 内容 |
| :--- | :--- |
| **文档版本** | v1.0.0 |
| **定位** | InkLoom 核心护城河子系统专项架构设计，作为 [PRD.md](PRD.md)、[ARCHITECTURE.md](ARCHITECTURE.md) 与 [CONSTRAINTS.md](CONSTRAINTS.md) 的一致性权威规范 |
| **设计目标** | 在百万字长篇 + 多分支并行推演场景下，实现**事实不吃书、认知不泄密、章间不断裂、文风不漂移、回改不留雷、分支不串线** |

---

## 1. 长篇 AI 小说一致性的 6 大真实崩坏点

市面上绝大多数 AI 写作工具把“前后一致性”简化为“摘要 + 向量 RAG”，在实际连载超过 20 章后几乎必然在以下 6 个维度同时崩坏：

| 编号 | 崩坏维度 | 典型“出戏”事故 | 传统 RAG / 摘要方案为何失效 | InkLoom 系统性解法 |
| :--- | :--- | :--- | :--- | :--- |
| **D1** | **章间微衔接断裂**（Seam Discontinuity） | 第 14 章末尾主角淋雨持刀堵门刚说半句话；第 15 章开头突然变成“清晨阳光洒在桌上”，或复述上章最后三段 | 摘要抹掉了天气、站位、手持物、最后一句台词等瞬时现场状态 | **章末衔接锚点 (`EndingAnchor`)** + 显式「紧承上章 / 显式转场」双模式 |
| **D2** | **事实与物理状态漂移**（World-State Drift） | 第 8 章断掉的剑第 19 章完好挥舞；死人复活；左臂重伤下一章双手拉满弓；时间线倒流 | 旧 RAG 片段召回了“第 4 章拔出完好青云剑”，反而诱导模型覆盖最新状态 | **Git 式分支状态折叠 (`EffectiveState`)** + **时序覆写警告包装** |
| **D3** | **角色认知边界泄露**（Epistemic Leak） | 读者通过反派视角知道酒里有毒，主角明明不在场，下章却突然心理活动“他识破了毒酒” | 现有工具只存“客观世界事实”，不区分“读者知道”与“某角色知道” | **角色认知图谱 (`EpistemicState`)**：按角色追踪 `unaware / suspects / knows / misled` |
| **D4** | **视角、称谓与文风漂移**（Style, POV & Voice Drift） | 限制视角突入他人内心；师兄突然改口叫全名；冷峻剑客突然长篇大论说教；20 章后退化为“空气仿佛凝固/瞳孔骤缩”AI 味 | 仅靠几句形容词（“文笔冷峻”）约束力极弱，长程生成必然向模型默认腔调坍缩 | **POV 视角锁** + **动态称谓矩阵** + **黄金文风范例锚点** + **去 AI 味黑名单哨兵** |
| **D5** | **长程记忆衰减与分支串线**（Memory Decay & Leakage） | 摘要套摘要产生“传话游戏”失真；在分支 B 写正文时检索出分支 A 或废弃草案的剧情 | 递归压缩丢失原子细节；全局向量库未绑定分支祖先链 | **非递归三层记忆（L0 原文 / L1 原子事件账本 / L2 卷级聚合）** + **严格祖先链隔离检索** |
| **D6** | **上游回改引发下游暗雷**（Retroactive Ripple） | 写到第 25 章回头改了第 8 章的关键道具归属或人物生死，第 9~25 章悄然变成前后矛盾的雷区 | 线性或弱关联存储无法感知上游事实变更影响了下游哪些具体章节 | **实体级精准波纹传播引擎 (`Ripple Impact Engine`)** + **受影响章节巡检队列** |

---

## 2. 三道纵深防线总体架构

一致性不能只靠“写完再检查”（事后补救成本高），必须贯穿 **写前 → 写中 → 写后 → 回改** 全链路：

```mermaid
flowchart TB
    subgraph G1["防线一：写前防呆与精准编译 (Pre-Write Gate)"]
        PreCheck["Beats 大纲写前预检\n(0 Token 阻断死人出场/视角越权/伏笔冲突)"]
        Fold["EffectiveState 折叠\n物理状态 + 认知边界 + 称谓矩阵 + 活跃伏笔"]
        Retrieve["祖先链隔离混合检索\nFTS5 + sqlite-vec + RRF + 时序覆写防呆包装"]
        Compile["7 槽位确定性 ContextCompiler\n精确 Token 预算 + 上下文透明面板"]
        PreCheck --> Compile
        Fold --> Compile
        Retrieve --> Compile
    end

    subgraph G2["防线二：写中锚定与实时哨兵 (In-Write Guard)"]
        BeatGen["分节拍接力生成 (Beat-by-Beat)\n保障 4000+ 字单章内部节奏与细节不跑偏"]
        LiveLint["编辑器零延迟规则哨兵\n实时标红：已故角色 / 禁忌词与AI味 / POV违规提示"]
    end

    subgraph G3["防线三：写后双轨闭环与波纹维护 (Post-Write & Ripple)"]
        RuleAudit["Track A: 确定性规则审校 (<10ms)"]
        LLMAudit["Track B: 五维证据链语义审校\n(强制附带 本章原句 + 冲突来源章原句)"]
        DeltaGate["Human-in-the-Loop 状态确认门禁\nPending Delta -> Committed Delta"]
        Ripple["上游回改精准波纹引擎\n仅标黄真正依赖变更实体的下游章节"]
    end

    G1 --> G2 --> G3
    DeltaGate --> Ripple
```

---

## 3. 核心数据结构升级详设

### 3.1 章末衔接锚点 (`EndingAnchor`) 与章首模式 (`OpeningMode`)

为根治**章间微衔接断裂**，每个 `StoryNode` 维护：
- **输入契约（写本章前声明）**：
  - `openingMode`: `'seamless'`（紧承上章现场，默认）| `'scene_cut'`（显式转场/跳时间，附带 `transitionNote` 如“三日后·青云山脚”）
  - `povMode`: `'first_person'` | `'third_limited'` | `'third_omniscient'`
  - `povEntityId`: 本章视角归属角色 ID（前两种模式必填）
- **输出锚点（本章写完提取）**：
  ```typescript
  interface EndingAnchor {
    location: string;                // 章末精确地点，如 "藏经阁三层东侧铜柱后"
    timeAndWeather: string;          // 瞬时时间与环境，如 "亥时暴雨，烛火已熄"
    onStageEntityIds: string[];      // 章末实际在场角色 ID 列表
    activeStates: string[];          // 瞬时动作/伤势/手持物，如 ["林墨右臂渗血，紧握断剑"]
    lastDialogueOrHook: string;      // 最后一句未完对话或悬念动作
    tailVerbatimHash: string;        // 末尾 1000 字哈希，用于检测是否需重新提取锚点
  }
  ```
- **编译器强制衔接规则**：
  - 当 `openingMode === 'seamless'` 时，ContextCompiler 必须注入父节点末尾原文 + `EndingAnchor`，并附加硬指令：**“直接顺延上章最后一幕与最后一句动作/对白展开，严禁复述上章已写完的情节，严格维持当前时间、天气、地点与在场人员列表，除非剧情内发生明确移动或离场。”**
  - 当 `openingMode === 'scene_cut'` 时，允许时间与地点按 `transitionNote` 切换，但依然强制继承持久状态（未愈伤势、物品损毁、心理余波与人物关系变化）。

---

### 3.2 扩展状态机：物理态 + 认知边界 + 动态称谓 + 原子事件账本

在原有 `StateDelta` 基础上，升级为四大正交状态面（均按分支祖先链独立折叠，永不跨分支污染）：

```typescript
interface StateDeltaV2 {
  version: 2;

  // 1. 时空时钟
  timelineAnchor?: {
    eraLabel: string;          // 如 "天元历三年·十月十二·子时"
    dayOffset?: number;        // 单调递增相对天数（可同日持平，非倒叙节点禁止回退）
    isFlashback?: boolean;     // 显式回忆/插叙标记：允许跳过时间单调告警且不污染主时钟
  };

  // 2. 物理与属性状态（角色生死、位置、伤病与恢复期、境界、道具完整性）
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
    targetOwnerEntityId?: string; // transfer 时有效
    conditionAfter?: string;      // 如 "剑身齐腰折断，仅余半截"
  }>;

  // 3. 人物关系与动态称谓矩阵（解决称呼前后乱跳）
  relationshipUpdates: Array<{
    fromEntityId: string;
    toEntityId: string;
    relation?: string;
    trustDelta?: number;
    publicAddressTerm?: string;   // 公开场合怎么叫，如 "林长老"
    privateAddressTerm?: string;  // 私下怎么叫，如 "林墨" / "师兄"
  }>;

  // 4. 角色认知边界（Epistemic State — 彻底根治上帝视角泄密）
  knowledgeUpdates: Array<{
    holderEntityId: string;       // 谁的认知（可用 "__READER__" 表示仅读者知晓的秘密）
    factKey: string;              // 规范化事实键，如 "secret:poisoned_wine_by_elder_zhou"
    summary: string;              // 客观事实描述
    epistemicStatus: 'unaware' | 'suspects' | 'knows' | 'misled';
    misledBelief?: string;        // 若为 misled，记录该角色误以为的假真相
  }>;

  // 5. 伏笔生命周期
  foreshadowingUpdates: Array<{
    foreshadowId?: string;
    title: string;
    action: 'plant' | 'advance' | 'resolve' | 'abandon';
    importance?: 'major' | 'minor';
    detail: string;
  }>;

  // 6. 本章原子事件账本（L1 非递归记忆，拒绝传话游戏失真）
  atomicEvents: Array<{
    eventId: string;              // 本节点内唯一标识
    summary: string;              // 30~60 字高密度客观事实陈述
    involvedEntityIds: string[];  // 参与实体（供精准波纹分析与检索加权）
    quoteAnchor?: string;         // 原文关键短句锚点（≤30字，用于冲突溯源）
  }>;

  // 7. 新实体提案（必须经人工确认后写入 StoryBible）
  newEntityProposals?: Array<{
    type: 'character' | 'location' | 'faction' | 'item';
    name: string;
    aliases?: string[];
    description: string;
  }>;
}
```

#### 角色认知边界在生成时如何发挥作用？
当本章声明 `povEntityId = "char_linmo"`（林墨限制视角）时，`ContextCompiler` 自动从 `EffectiveState` 中筛选出与本章相关的秘密，生成明确的**认知隔离提示块**：

```text
[当前视角角色【林墨】认知边界（严格遵守，禁止上帝视角泄露）]
- 林墨【已知】：黑风崖埋伏与周长老有关（第12章确认）。
- 林墨【误以为】：苏晚已投靠魔教（实际真相：苏晚在潜伏卧底，但林墨目前并不知情，切勿在林墨内心独白或对话中流露她其实清白！）。
- 林墨【完全不知情】：酒壶已被掌门暗中调包（仅读者于第10章反派视角知晓）。
```

这一单点设计即可将长篇多线叙事中最难察觉的“信息差穿帮”降低一个数量级。

---

### 3.3 文风契约与去 AI 味系统（Style Contract & Anti-Cliché）

在项目级 `style_profile` 中固化四类强约束资产：
1. **黄金文风范例（Golden Prose Anchors）**：作者可从自己最满意的章节中钉选 1~3 段（每段 250~500 字，按类型标记 `dialogue` / `action` / `narration`）。ContextCompiler 根据本章 Beats 类型动态选入最匹配的 1~2 段作为风格 Few-Shot 校准，比抽象形容词稳定得多。
2. **人物语录样本（Character Voice Samples）**：每个核心角色卡维护 2~3 句典型原声台词 + 禁语风格（如“绝不使用反问排比或现代心理学词汇”）。
3. **动态称谓表（Active Addressing Table）**：由 `EffectiveState` 折叠出本章出场人物两两之间的最新公开/私下称谓，直接注入提示词，避免称呼漂移。
4. **去 AI 味黑名单与句式哨兵（Anti-AI-ism Lexicon）**：
   - 内置中文网文高频 AI 味套话库（可由作者增删开关，如“一丝不易察觉”“空气仿佛凝固”“瞳孔骤缩”“嘴角勾起一抹冷笑”“眼中闪过一抹复杂”“一股难以言喻的”）。
   - 同时作用于两处：写前注入精简负向约束 + 写中/写后零延迟确定性扫描高亮并支持一键改写替换。

---

## 4. 升级版 7 槽位确定性上下文编译器 (`ContextCompiler v2`)

针对旧版 6 槽位，升级为更精细的 **7 槽位上下文编译模型**，且严格保证 **“预览即所发”**（`context-preview` 与实际 `generate` 共用同一纯函数编译器）：

| 优先级 | 槽位 | 内容构成 | 默认预算 | 关键防崩坏机制 |
| :--- | :--- | :--- | :--- | :--- |
| **P0** | **Slot 1: 宪法与文风锚点** | 系统角色约束 + `hard_rules` 硬红线 + 本章 `povMode/povEntity` 视角锁 + 匹配的 1~2 段黄金文风范例 + 精简禁用词表 | ~12% | 永不裁剪；保证文风与世界铁律不动摇 |
| **P0** | **Slot 2: 精准有效状态与认知边界** | `EffectiveState(parent)` 裁剪视图：仅展开本章 `@提及`/Beats 涉及/近 2 章活跃角色的**最新物理状态、伤势、道具、动态称谓矩阵、认知边界** | ~18% | 按活跃度分层压缩非出场角色；显式标注 `unaware/misled` 防泄密 |
| **P0** | **Slot 3: 章末无缝桥接区 (L0)** | 父节点 `EndingAnchor` 结构化锚点 + 父节点末尾 `1,000~2,500` 汉字完整原文（视 `openingMode` 调整长度与衔接指令） | ~22% | 按完整段落边界截取，确保语气、现场、动作丝滑衔接 |
| **P0** | **Slot 4: 本章任务与已写节拍** | 本章标题、转场说明、Beats 清单、以及本章**已经写完的前序节拍正文**（分节拍生成时） | ~12% | 确保 4,000 字单章内部起承转合一致不跑偏 |
| **P1** | **Slot 5: 活跃伏笔与显式连线** | 当前分支路径上所有未回收（`open`/`advancing`）的关键伏笔 + 画布 `reference_edges` 手动连线指向的历史节点原文/事实卡 | ~12% | 用户拉线或钉选（Pin）的内容受保护不被自动裁剪 |
| **P1** | **Slot 6: 非递归分层历史记忆 (L1/L2)** | 近 6~10 章的 **L1 原子事件账本 + 摘要**；更早历史使用 **L2 卷级聚合摘要**（保留关键事实引用） | ~14% | 杜绝“摘要套摘要”传话失真 |
| **P2** | **Slot 7: 带时序防呆的祖先链隔离检索** | 基于本章 Beats + 出场实体 + 活跃伏笔自动扩展查询词，**仅在 `Ancestors(node)` 内**执行 FTS5 + `sqlite-vec` RRF 混合检索 | ~10% | **防旧 RAG 覆写包装器（核心创新，见 §4.1）** |

### 4.1 核心创新：防旧 RAG 片段覆写新状态（Temporal Override Wrapper）

这是长篇检索增强中极易被忽略的致命陷阱：
- 第 4 章正文写着“林墨抚摸着完好无损的青云剑”；第 12 章青云剑已折断。
- 写第 25 章时，因为本章 Beats 提到“青云剑”，混合检索把第 4 章这段生动的原文召回进了上下文。大模型看到这段生动细节后，极易产生近因/显著性幻觉，在第 25 章写出林墨挥舞完好青云剑！

**InkLoom 的确定性防护算法（位于 `packages/core/src/context/temporal-guard.ts`）**：
1. 对 Slot 7 召回的每一条历史片段 `chunk`（来源于祖先节点 $a$，深度 `depth(a)`），检查其命中的实体 ID 集合 $E_{\text{hit}}$。
2. 查询节点 $a$ 之后到当前父节点 $p$ 之间（即路径 $(a, p]$ 上）是否对 $E_{\text{hit}}$ 中的任意实体/道具/关系发生过 `committed_delta_json` 变更。
3. 若检测到后续变更，编译器**自动在该检索片段头部注入高亮时序警告**：
   ```text
   [历史片段 · 来源：第4章《初试锋芒》（早期记忆，仅作背景参考）]
   [⚠ 后续状态已变更，必须以 Slot 2 最新状态为准：第12章中【青云剑】已发生变更 -> 损毁（剑身齐腰折断，仅余半截）]
   原文片段：“林墨指尖轻抚青云剑……”
   ```
4. **效果**：既保留了早期章节生动的氛围与细节记忆，又 100% 阻断了过时片段反向污染当前最新状态！

---

## 5. 写前预检与分节拍接力生成

### 5.1 写前 Beats 预检（Pre-Write Consistency Gate）
作者写完本章 3~5 条大纲节拍（Beats）并点击生成正文前，系统自动执行 `< 10ms` 的确定性预检：
- Beats 中 `@提及` 的角色在 `EffectiveState(parent)` 中是否已死亡（`alive === false`）？
- Beats 中引用的关键道具是否已消耗或损毁？
- 声明为 `first_person` / `third_limited` 时，是否在 Beats 里显式标注了非 POV 角色的内心秘密揭示？
- 若存在 `ERROR` 级硬冲突，在发起昂贵的大模型正文生成前即刻弹窗拦截提示（允许作者修改 Beats 或勾选“回忆/幻觉场景，忽略此告警”放行）。

### 5.2 分节拍接力生成（Beat-by-Beat Progressive Generation）
针对网文单章动辄 3,000~5,000 字容易后半段失控的问题，提供双模式：
- **整章流式生成**：适合节奏紧凑的 1,500~2,500 字短章。
- **分节拍接力生成（推荐长章模式）**：
  1. 将本章拆为 $B_1, B_2, B_3, B_4$ 四个节拍（可由 AI 辅助拆拍，作者微调）。
  2. 逐拍生成：生成 $B_k$ 时，将 $B_1 \dots B_{k-1}$ 已落盘的真实正文作为高优先级局部窗口，确保场景过渡、动作连贯、字数节奏严格贴合大纲，每生成完一拍作者可微调再接下一拍，避免整章返工。

---

## 6. 写后双轨证据链审校（Evidence-Grounded Linter）

写后一致性审校的最大痛点是 **AI 审校本身产生幻觉误报（狼来了效应）**，导致作者烦躁关掉审校。InkLoom 通过**确定性规则优先 + 强制双证据链**彻底解决可信度问题：

### 6.1 Track A：确定性规则引擎（零延迟、零误报、0 Token）
纯 TypeScript 实现于 `packages/core/src/consistency/rule-linter.ts`：
1. **生死校验**：正文或 `@提及` 将 `alive === false` 的角色作为当前现场主动发言/行动者（回忆模式豁免）。
2. **时间线单调校验**：非 `isFlashback` 节点的 `dayOffset < parent.dayOffset`。
3. **伏笔状态机校验**：试图 `resolve` 一个尚未 `plant` 或早已 `resolved` 的伏笔。
4. **称谓合规扫描**：扫描对话引号内是否出现与当前 `AddressingTable` 明显冲突的已知旧称谓。
5. **去 AI 味黑名单与重复词密度扫描**：命中禁用套话或同一 500 字窗口内高频词（如“缓缓”“冷笑”“不由得”）超阈提示。
6. **基础人称视角校验**：第一人称模式下异常出现第三人称主角视角词或上帝视角内心词提示。

### 6.2 Track B：五维证据链语义审校（Structured LLM Linter）
使用 `extraction` 路由模型并发/单次结构化审查 5 个明确维度：
1. `fact_inventory`（事实、伤势、道具、境界与数值一致）
2. `epistemic_leak`（角色认知边界越权 / 上帝视角泄密）
3. `pov_voice`（视角串线、角色性格 OOC、称谓违和）
4. `seam_continuity`（与上章结尾现场、时间、天气、在场人物是否断裂或重复）
5. `rule_foreshadow`（违背硬红线、明显遗漏本章本应触发的关联伏笔）

**硬性证据链门禁（抗审校幻觉机制）**：
- LLM 输出的每条告警 Schema **强制要求**：
  - `currentExcerpt`: 必须能在当前章节 `content_md` 中通过子串/模糊匹配实际定位到的原句；
  - `evidenceType`: `'prior_node' | 'hard_rule' | 'effective_state'`；
  - `sourceRefId` + `sourceQuote`: 冲突来源章 ID 或红线 ID 及对应原文/状态依据；
  - `confidence`: `0.0 ~ 1.0`。
- **服务端后置验真过滤**：服务端拿到 LLM 审校结果后，先用代码校验 `currentExcerpt` 是否真实存在于本章原文、`sourceRefId` 是否确实属于当前祖先链/设定库！**伪造引用或低置信度（`< 0.65`）的幻觉告警在入库前直接丢弃**，保证呈现在作者面前的每一条红黄告警都“有理有据、点击即定位”！

---

## 7. 上游回改精准波纹传播引擎（Upstream Edit Ripple Engine）

长篇创作中“写到第 30 章回头改第 8 章”是高频刚需。如果改完第 8 章后要么不管下游（留暗雷），要么粗暴把第 9~30 章全标红（告警疲劳），体验都很差。

### 精准波纹算法（位于 `packages/core/src/state/ripple-analyzer.ts`）

```mermaid
flowchart LR
    Edit["作者修改第8章\n并确认新的 StateDelta"] --> Diff["计算 DeltaDiff\n精确提取受影响键集合:\n{ item:青云剑, entity:林墨.injuries }"]
    Diff --> Invalidate["事务内将第8章全部后代\nstate_snapshots.is_stale = 1"]
    Invalidate --> Scan["遍历所有后代节点\n(匹配 提及实体 / 原子事件实体 / FTS 关键词)"]
    Scan -->|"第9~11章未提及青云剑或伤势"| Clean["保持 clean\n(静默重算快照，零打扰)"]
    Scan -->|"第12章、第19章引用了青云剑"| Impact["标记 consistency_status = 'impacted'\n写入 ripple_impacts 原因记录"]
    Impact --> Queue["前端生成「波纹巡检队列 (2章)」\n逐章查看上游差异 + 一键AI定点局部修补"]
```

**核心优势**：
- **状态零过期**：所有后代节点的 `state_snapshots` 立即标记 `stale`，确保下次打开任意下游章节都会自动折叠最新状态。
- **告警零噪音**：只有**真正引用或依赖了发生变更的实体、道具、伏笔或认知事实**的下游节点，才会被标为 `impacted` 并进入「波纹巡检队列」，附带精确原因（例如：“上游第 8 章将【青云剑】改为未获取，本章第 4 段出现【青云剑】”）。
- **分支安全**：波纹仅沿着第 8 章的**后代子树**传播；若第 8 章有多个子分支，各分支独立计算影响面，互不干扰。

---

## 8. 一致性质量评估指标与自动化回归基准

为了防止迭代过程中一致性退化，系统内置一套可自动化执行的 **Consistency Benchmark 回归测试集**（存放于 `packages/core/src/__tests__/consistency-benchmark.test.ts`）：

| 基准测试场景 | 验收通过标准 |
| :--- | :--- |
| **分支隔离压测** | 同一父节点分叉 Branch A（角色死亡 + 毁剑）与 Branch B（角色存活 + 获剑），各自编译上下文与执行 FTS5 检索，**0 条跨分支泄漏** |
| **旧 RAG 覆写防护** | 第 2 章出现完好神器，第 10 章神器损毁，第 25 章召回第 2 章原文时，编译器输出 **100% 注入时序变更警告头** |
| **认知隔离防泄密** | 设定“仅读者知晓反派下毒，主角 `unaware`”，检查编译器输出明确包含认知盲区禁令，且规则校验可识别视角声明完整性 |
| **百章深度折叠性能** | 构造 300 层深度树 + 每章 5 项 StateDelta，有快照命中时折叠 `EffectiveState` 耗时 **< 15ms**；无快照全量冷折叠 **< 60ms** |
| **精准波纹命中率** | 修改第 5 章某道具状态，在 50 章后代树中仅精确标黄引用该道具的 3 个下游节点，其余 47 章快照失效但保持 `clean` |
| **审校证据验真率** | 模拟 LLM 返回伪造 `currentExcerpt` 或跨分支 `sourceRefId`，服务端证据验真过滤器 **100% 拦截丢弃** |
