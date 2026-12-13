# 从创意到章节：四种写作流程的取舍

2026-12-13 查阅各产品公开的操作文档。以下记录的是文档描述的功能，不是登录实测、文笔评测或套餐比较。资料没有说明的能力记为未知；不能从一篇章节教程断定产品能或不能自动写完整部小说。

## 哪些操作值得借鉴？

| 产品和官方资料 | 文档描述的操作 | 对墨织的启发 |
| :--- | :--- | :--- |
| Sudowrite · [Story Bible](https://docs.sudowrite.com/using-sudowrite/1ow1qkGqof9rtcyGnrWUBS/what-is-story-bible/jmWepHcQdJetNrE991fjJC) / [Scenes & Draft](https://docs.sudowrite.com/using-sudowrite/1ow1qkGqof9rtcyGnrWUBS/scenes--draft/49p5MTVxTKkVFEC5rVUzpY) | 题材、梗概、人物和世界观参与规划。按场景写章前可检查场景、查看篇幅与用量估计，生成中可暂停。 | 在最便宜的纠错点停一次，比整本写完再发现设定反了更有用。 |
| Novelcrafter · [连接设置](https://www.novelcrafter.com/help/docs/ai-connections/openrouter) / [场景节拍](https://www.novelcrafter.com/courses/ultimate-beginners-guide/generating-prose-with-ai) / [设定演变](https://www.novelcrafter.com/help/docs/codex/progressions-additions) | 从已连接的模型里选择，按节拍、设定与上文生成，作者可接收、重试或保留另一版。设定变更可从指定场景起生效。 | 把“已保存模型配置”与“实际请求成功”分开；人物设定也要标出何时改变。不同供应商的用量能力不能一概而论。 |
| NovelAI · [Lorebook](https://docs.novelai.net/en/text/lorebook/) / [上下文查看器](https://docs.novelai.net/en/text/editor/advancedsettings/) | 关键词能触发设定条目。可查看本次或上次的上下文来源及未激活条目；部分模型有更细的条目预算控制。 | 让作者看出关键线索为什么出现或缺失，而不只展示一大段提示词。 |
| 番茄小说 · [AI 写作工具说明](https://fanqienovel.com/writer/zone/article/7327136545129906238) / [编辑器指南](https://fanqienovel.com/writer/zone/article/7455639656860762137) | 开书时从简单想法和分类获得多个方向，再选一个生成可编辑的大纲；卡文时可以指定类型寻找后续情节。 | 让中文作者从题材、开篇事件和章尾线索开始。历史上线说明不能证明不同端口、账号今天有相同权限。 |

## 0.3 为什么这样做？

本分支选择让作者从**一个设想**直接进入规划与逐章写作，同时保留三个决定权。实际操作见[自动创作指南](AUTOMATIC_FICTION.md)。

1. **连接由作者控制。** 在本机页面保存配置；测试连接是另一次可选请求，不附书稿。配置不随作品备份。
2. **可选的总纲检查点。** 默认连续写。希望先看方向时，总纲生成后先停，修订规则和章节摘要，重新授权后再写正文。
3. **把授权范围讲清楚。** 三章计划最多是一次规划加三次正文。已保存一章后，继续写剩余两章无需重做总纲。次数上限不是费用承诺；正文仍需作者复核。

## 下一轮只验证这三个假设

| 实验 | 通过条件 |
| :--- | :--- |
| 有生效章节的设定 | 在《明天失物招领处》的一条分支中，许灯为换回弟弟失去对他声音的记忆。回改上一章时她仍认识声音；事后不应无故认出，另一条未认领线不继承代价。 |
| 可编辑的中文题材起步模板 | 从“都市悬疑”带出异常物件开场、限知视角、章尾留一条可追查线索等可删改的建议。只有作者保留的文字进入规划，不额外请求模型。 |
| 有原文依据的连续性复核 | 发现“听声认出弟弟”时，同时给出交出记忆和后来认人的原句、章节与路径。若中间已有重新辨认的依据，允许作者说明并保留原稿，不自动改写。 |
