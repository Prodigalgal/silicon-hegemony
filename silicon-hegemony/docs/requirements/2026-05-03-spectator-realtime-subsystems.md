# 看海模式实时制子系统细化设计

## 状态

- 当前状态：设计中
- 创建日期：2026-05-03
- 关联总需求：`docs/requirements/2026-05-02-realtime-simulation-transition.md`
- 关联任务：`tasks/in-progress/2026-05-03-spectator-realtime-subsystems-design.md`

## 背景

实时制改造已经确认一个关键产品定位：游戏主打“看海模式”。玩家默认不是高频操作者，而是观看 AI 大乱斗、理解战局演化、在必要时进行低频战略介入。

更准确的核心理念是：这是一款需要深度战略思考的实时策略沙盘游戏，气质上接近 `Civilization` 的长期发展取舍、`Stellaris` 的宏观叙事与势力演化、`Hearts of Iron` 的前线/补给/战争计划，但主打“看海模式”。玩家首先是观察者、分析者和偶尔的战略干预者，而不是高频微操玩家。

因此各子系统的设计目标不只是“规则更深”，还必须满足：

- AI 能根据这些规则做出连续、有差异的策略。
- 规则变化能在地图、事件流、时间线和 AI 解释中被玩家看见。
- 系统复杂度不会迫使玩家微操；玩家可以看懂局势，而不是被迫接管每个细节。
- 后续玩家介入时，使用同一套规则，不给玩家单独开一套破坏平衡的操作体系。

## 核心设计原则

1. 观战优先
   - 每个系统都必须产出可观察的事件、热点、趋势或 AI 理由。
   - 如果一个规则只在后台改变小数值，却不会影响玩家理解，应推迟实现。

2. AI 优先
   - AI 不是陪衬，而是主角。
   - 子系统需要提供足够清晰的状态摘要，方便 AI 判断“现在最值得做什么”。

3. 玩家低频介入
   - 玩家操作不是默认主循环。
   - 玩家介入应像导演或战略顾问：指定目标、切换观察、接管势力、调整战略倾向，而不是拼手速。

4. 深度战略沙盘
   - 系统要支持长期发展路线、地缘战略、外交格局、战争计划、经济结构和技术路线。
   - AI 应能形成阶段性战略，而不是只做局部最优动作。
   - 观众应该能看出“这个势力正在走什么路线、为什么这一段时间会这样行动”。

5. 规则可解释
   - 战斗失败、经济崩溃、补给断裂、外交结盟、叛乱爆发，都要能追溯原因。
   - AI 决策记录必须包含原因、目标、备选方案和放弃理由。

6. 渲染与模拟分离
   - 模拟系统只输出可序列化状态和事件。
   - GPU 地图只消费渲染描述，例如 operation path、hotspot、pulse、frontline、supply line。

## 共享数据契约

### 1. 模拟时钟

实时制应以 `simulationTimeMs` 为规则时间源，不直接用真实 wall clock 结算规则。

建议第一版节拍：

```text
logicTickMs = 250 或 500
progressTick = 1s
economyTick = 5s 或 10s
apTick = 10s
supplyTick = 30s
diplomacyTick = 30s 或 60s
stabilityTick = 60s
aiEligibilityCheck = 2s-5s，便宜检查，不触发 LLM
```

注意：

- `aiEligibilityCheck` 只判断 AI 是否满足进入 thinking 的条件，不等于每隔几秒请求 LLM。
- LLM 请求仍由 AI 状态机控制：`idle -> thinking -> executing -> cooldown -> idle`。
- 暂停时模拟时间停止；倍速只改变模拟时间推进速度。

### 2. 核心实体

建议实时制核心围绕这些实体：

```text
FactionState
TerritoryState
Operation
Job
WorldEvent
AiDecisionRecord
IntelSnapshot
StoryArc
```

其中：

- `Operation` 是玩家和观众能理解的高层行动，例如“英格兰东南攻势”“黑海补给破坏”“北欧防御集结”。
- `Job` 是内部执行单元，例如一次 `ATTACK`、一次 `BUILD`、一次 `CYBER_EXPLOIT`。
- `WorldEvent` 是观战 UI 的主要内容来源。
- `AiDecisionRecord` 是 AI 可解释性的证据。
- `StoryArc` 用于把多个事件聚合成一段可观看的故事线。

### 3. Operation 草案

```text
id
type
factionId
objective
status
sourceTerritoryIds
targetTerritoryIds
jobIds
startedAtMs
estimatedEndAtMs
progress
priority
reason
expectedOutcome
riskSummary
cameraHint
visibility
```

设计意图：

- 地图上展示 operation，而不是散落的底层 job。
- 多个邻接领土共同攻击同一目标时，合并成一个 offensive operation。
- UI 可以展示“这个 AI 正在做什么、为什么做、预计多久结束”。

### 4. WorldEvent 草案

```text
id
occurredAtMs
category
severity
title
summary
factionIds
territoryIds
operationId
sourceSystem
causes
consequences
watchPriority
dedupeKey
cameraHint
ttlMs
```

`category` 建议：

```text
MILITARY
ECONOMY
SUPPLY
CYBER
DIPLOMACY
INTERNAL
TECH
CRISIS
AI_DECISION
WORLD_STATE
```

`severity` 建议：

```text
INFO
NOTICE
IMPORTANT
CRITICAL
ERA_DEFINING
```

观战 UI 不应显示所有底层变化，应按 `watchPriority`、`severity`、距离当前镜头、玩家关注势力等规则过滤。

## 子系统 1：AI 自治与决策解释

### 目标

AI 系统是看海模式的主循环。它需要持续制造有战略意义的行动，同时能解释自己为什么这么做。

### 分层

1. 便宜的局势评估
   - 周期性运行，不调用 LLM。
   - 计算资源是否足够、是否有空闲 operation slot、是否出现危机、是否有明显机会。

2. 策略思考
   - 只有进入 `thinking` 状态才触发。
   - 可以调用 LLM，也可以用本地策略 fallback。
   - 输出是一个带优先级的 `OperationProposalBatch`，可以包含多个 operation proposal。
   - AI 可以根据自己掌握的 AP、资源、局势和战略目标决定想提交多少动作；程序层负责 admission control。

3. 执行调度
   - 将主行动意图转换成 operation/job。
   - 重新验证当前状态，避免 AI 思考期间局势变化导致非法操作。

4. 结果复盘
   - job 完成或失败后生成 `AiDecisionRecord` 更新。
   - 记录成功、失败、取消或目标变化的原因。

### AI 状态草案

```text
factionId
status: idle | thinking | executing | cooldown
currentGoal
activeOperationId
lastThinkStartedAtMs
nextEligibleThinkAtMs
cooldownUntilMs
lastDecisionRecordId
decisionBudget
personality
doctrine
```

### AI 决策输出草案

```text
batchId
factionId
strategicGoal
planningHorizon
proposals[]
overallReason
riskSummary
resourcePlan
contingencyNotes
```

单个 `proposal` 建议：

```text
proposalId
operationType
priority
objective
sourceTerritoryIds
targetTerritoryIds
estimatedApCost
estimatedResourceCost
queuePolicy: run_now | queue_if_slot_busy | reconsider_if_insufficient
reason
expectedGain
mainRisk
dependencies
cancelIf
fallback
```

硬性约束：

- AI 可以在一次 thinking 中提交多个 operation proposal。
- AI 不能因为响应快而突破 `operationSlots`、`commandQueueCap`、`AP`、资源预留等限制。
- 程序层必须重新计算真实成本和合法性，不能信任 AI 自报成本。
- AI 提交的 proposal 只是“申请”，不是直接生效的命令。
- AI prompt 只能读取该势力可知信息；观众 UI 可以额外提供上帝视角，但 AI 不应作弊。

### AI 批量提案的准入控制

AI 一次 thinking 可以提交多项行动，但必须进入 `AdmissionController`：

```text
OperationProposalBatch
  -> normalize
  -> validate legality
  -> recalculate cost
  -> sort by priority
  -> reserve AP/resources
  -> admit to running / queued / deferred / rejected
```

准入结果建议：

```text
RUNNING
QUEUED_RESERVED
DEFERRED_CANDIDATE
REJECTED_INVALID
REJECTED_OVER_BUDGET
REJECTED_QUEUE_FULL
```

规则建议：

1. `RUNNING`
   - 合法。
   - AP/资源足够。
   - 有空闲 operation slot。
   - 立即创建 operation/job 并扣除或预留成本。

2. `QUEUED_RESERVED`
   - 合法。
   - AP/资源足够并已预留。
   - 只是执行槽暂时不足。
   - 进入正式队列，等待 slot 空出。

3. `DEFERRED_CANDIDATE`
   - 战略上可能合理，但当前 AP/资源不足。
   - 不进入正式执行队列，不预留资源。
   - 写入短期候选池和下一次 AI context，让 AI 之后重新判断。

4. `REJECTED_INVALID`
   - 不合法，例如目标不存在、距离不满足、外交状态不允许、领土归属变化。
   - 写入 rejection feedback，下一次 AI 思考时告知原因。

5. `REJECTED_OVER_BUDGET`
   - 提交数量超过 AP、资源、队列或全局限制。
   - 按优先级接受前面的可行 proposal，其余拒绝或转入 candidate。

6. `REJECTED_QUEUE_FULL`
   - 正式队列已满。
   - 不应无限挂起，避免 AI 用一次 thinking 塞满长期旧计划。

推荐策略：

- 正式队列只放“已验证且已预留资源”的 operation。
- 资源不足的 proposal 默认不放入正式队列，而是进入 `DEFERRED_CANDIDATE`。
- 如果允许资源不足也排队，会产生旧计划长期占位、局势变化后执行过期命令、AI 误以为自己已经安排好战略等问题。
- `DEFERRED_CANDIDATE` 必须有较短 TTL，例如 `30s-120s`，下一次 thinking 时由 AI 决定是否保留、修改或放弃。

### AI 上下文信息范围

AI 思考时必须知道自己的现有 operation 和队列，否则会重复下单、互相打架或无法做长期计划。

必须提供：

- 当前资源：AP、money、industry、computingPower、supply、资源 cap、收入/消耗趋势。
- 资源预留：已被 running/queued operation 占用的 AP 和资源。
- 执行能力：operation slots、队列上限、当前 cooldown、可用 action types。
- Running operations：目标、进度、ETA、已投入资源、当前风险、是否可取消。
- Queued operations：优先级、预留成本、等待原因、预计开始条件。
- Deferred candidates：上一轮 AI 想做但资源不足或条件不足的 proposal。
- Rejection feedback：上一轮被拒绝的 proposal 及原因。
- 最近关键事件：领土变化、战争、外交、经济危机、补给断裂、赛博暴露。
- 已知邻接与边境：己方领土的邻接领土、边境接触势力、可见进攻路径、海峡/港口/通道。
- 敌情估计：按情报等级提供敌方兵力区间、补给压力估计、建设倾向、operation 迹象和可信度。
- AI 当前战略：长期目标、doctrine、人格倾向、敌友关系、风险偏好。

不建议每次提供：

- 全图所有领土完整数据。
- 全部历史日志。
- 所有势力的真实隐藏信息。
- 与当前势力无关的低价值资源变动。

推荐上下文结构：

```text
1. 自身战略摘要
2. 当前资源与约束
3. running/queued/deferred operations
4. 最近变化 since last thinking
5. 前 N 个热点和边境威胁
6. 已知外交与敌我关系
7. 可执行 operation catalog
8. 上次决策结果反馈
```

长期可做两层上下文：

- `StrategicContext`：每次 thinking 都给，短而稳定。
- `FocusedContext`：根据 AI 当前想看的热点、敌人或地区补充细节，避免 prompt 爆炸。

### 战争迷雾对 AI 决策的影响

AI 决策不能读取真实全图状态。推荐区分：

1. 静态地图常识
   - 领土存在、基础边界、基础邻接拓扑可以视为已知，尤其当前项目使用真实世界行政边界。
   - 地形、海峡、港口、主要通道等长期地理信息可以作为战略常识。

2. 动态战争迷雾
   - 领土归属变化、敌军数量、补给状态、建设项目、正在执行的 operation、AI 意图、赛博访问权限，都需要受情报系统影响。
   - 邻接敌方领土的信息更新更快，因为边境接触、侦察和交战会自然提高可见度。
   - 非邻接远方区域默认只提供低精度摘要，除非有外交、侦察、赛博、盟友共享或全球事件暴露。

3. 程序校验使用真实状态
   - `AdmissionController` 可以使用真实状态做合法性验证，确保模拟不会执行不可能的行动。
   - 但如果 AI 因过期情报提交了错误 proposal，应生成 `REJECTED_STALE_INTEL` 或 `REJECTED_INVALID`，并把原因以“情报过期/目标状态变化”的形式反馈给 AI。
   - 这样 AI 会犯合理错误，但系统不会被错误命令破坏。

4. 观众视角与势力视角分离
   - 看海默认可以提供全局真实视角，保证观众看得爽。
   - 势力视角用于解释 AI 决策：玩家可以切到某个 AI 的情报视角，看它当时为什么误判。
   - 玩家接管势力后，默认应使用势力视角；是否允许临时切回上帝视角属于观战辅助设置，不应改变该势力的 AI/规则输入。

### 观战输出

AI 系统需要产出这些可见内容：

- “正在思考”：势力头像或地图徽记轻量提示。
- “本次目标”：例如“巩固首都圈”“夺取港口”“切断补给线”。
- “行动理由”：例如“目标补给压力高，防御兵力低，且邻接我方两个领土”。
- “失败原因”：资源不足、战线过宽、补给断裂、外交风险过高等。

## 子系统 2：事件、故事线与热点

### 目标

看海模式不能只显示原始日志。事件系统要把 AI 行为和系统变化整理成可观看的战局叙事。

### 事件分层

1. Raw event
   - 系统内部事件，例如 job started、resource changed。
   - 默认不直接展示。

2. World event
   - 面向玩家展示的事件，例如“黑海补给线中断”。

3. Story arc
   - 多个事件聚合形成的故事线，例如“东欧攻势”“北海制衡联盟”“西欧经济危机”。

### StoryArc 草案

```text
id
title
category
status: emerging | active | resolved | failed
factionIds
territoryIds
eventIds
startedAtMs
lastUpdatedAtMs
summary
stakes
cameraHint
```

### 热点评分

热点不应只看战斗数量。建议综合：

```text
hotspotScore =
  militaryEvents * 3
  + territoryChanged * 5
  + criticalSupplyPressure * 3
  + aiDecisionImportance * 2
  + diplomacyShift * 2
  + crisisSeverity * 4
  - recentlyViewedPenalty
```

### 观战输出

- 左侧事件流：显示高价值 WorldEvent。
- 地图热点：用柔和脉冲、边界高亮、operation path 展示。
- 自动镜头：可在“自动观战”模式下跟随最高热点。
- 时间线：按 `StoryArc` 聚合，方便回看关键事件链。

## 子系统 3：经济与财政

### 目标

经济系统不只是“钱够不够”，而是决定势力长期路线、扩张代价和危机承受力。

### 核心资源

```text
money
industry
administration
reserves
debt
taxPressure
corruption
```

### 收入公式草案

```text
grossIncome =
  populationValue
  * taxPolicy
  * integration
  * stability
  * infrastructureModifier
  * blockadeModifier

corruptionLoss =
  max(0, controlledWeight - administrationCapacity)
  * corruptionRate

netIncome =
  grossIncome
  + tradeIncome
  - armyUpkeep
  - buildingUpkeep
  - cyberUpkeep
  - corruptionLoss
  - debtInterest
```

### 战略取舍

- 高税率：短期现金强，长期稳定下降。
- 战争经济：军工和补给强，民生和外交声誉下降。
- 行政投资：短期不显眼，但降低腐败、扩大治理上限、提升队列和 operation slots。
- 借债：危机救命，但利息和信誉风险会形成后续故事线。

### 观战输出

- 经济崩溃前兆：赤字、债务、腐败、稳定下滑。
- 大国过度扩张：地盘变大但行政跟不上。
- 战争经济切换：军事增强，社会压力上升。
- 经济奇迹：连续投资工业和行政后进入高速增长。

## 子系统 4：建设与地区发展

### 目标

建设系统要让领土形成角色差异，而不是所有地区最终建成同一套建筑。

### 核心字段

```text
constructionCapacity
constructionQueue
infrastructureLevel
buildingSlots
regionRole
damageLevel
```

`regionRole` 是推导结果，不一定需要玩家手动选择：

```text
INDUSTRIAL
MILITARY
LOGISTICS
CYBER
CIVILIAN
ADMINISTRATIVE
```

### 多项目并行规则

- 同一领土允许多个建设项目并行。
- 所有项目共享 `constructionCapacity`。
- 高优先级项目优先吃容量，低优先级吃剩余容量。
- 唯一建筑或同类升级可限制重复，但不应阻止不同类型项目并行。

### 建设进度草案

```text
allocatedCapacity = constructionCapacity * priorityShare
progressPerSecond = allocatedCapacity * efficiency * supplyModifier * stabilityModifier
```

### 观战输出

- 地区转型：例如“伊斯坦布尔正在变成物流枢纽”。
- 大型工程：高优先级建设进入 StoryArc。
- 战争破坏：被攻击地区建设停滞或倒退。
- 行政过载：建设很多但稳定/补给跟不上。

## 子系统 5：补给与物流

### 目标

补给系统要让地图边界、地形、港口、海峡、首都和交通节点有真实战略意义。

### 核心字段

```text
supplySourceValue
supplyDemand
supplyThroughput
supplyPressure
routeCapacity
infrastructureLevel
blockadeLevel
```

### 更新策略

第一版不应每秒全图 BFS。建议：

- `supplyTick = 30s`。
- 只有领土归属、关键建筑、战争状态、封锁状态变化时标记 dirty region。
- 对 dirty region 局部重算。
- UI 显示的是最近一次 supply snapshot，不要求逐帧实时。

### 补给效果

```text
supplyModifier =
  clamp(1.2 - supplyPressure * 0.4, 0.4, 1.1)
```

影响：

- 行动时长。
- 战斗有效战力。
- 士气恢复。
- 建设效率。
- attrition 风险。

### 观战输出

- 补给线高亮：显示关键 route，不展示全图噪声。
- 补给危机事件：某前线 supplyPressure 长期高于阈值。
- 断点提示：港口被封锁、节点被赛博破坏、山地路线吞吐不足。

## 子系统 6：军事与战争

### 目标

军事系统要从“兵多赢”升级为“组织、地形、补给、战线宽度、时机和多方向协同”。

### 核心字段

```text
manpower
equipment
readiness
morale
organization
supplyState
frontage
stagingCapacity
terrainModifier
leaderModifier
```

### 战斗 Operation 阶段

```text
PREPARING
MANEUVERING
ENGAGING
EXPLOITING
CONSOLIDATING
RESOLVED
```

第一版可以简化为：

- `PREPARING`：集结和消耗 AP/补给。
- `ENGAGING`：持续显示战斗进度，完成时结算。
- `RESOLVED`：领土归属、损耗、士气、事件。

### 有效战力草案

```text
effectivePower =
  manpower
  * equipment
  * readiness
  * morale
  * organization
  * supplyModifier
  * terrainModifier
  * frontageEfficiency
  * leaderModifier
```

```text
frontageEfficiency = min(1, targetFrontage / committedWidth)
```

### 多方向进攻

- 多个邻接领土可以共同攻击同一个目标。
- UI 和模拟层应合并为一个 offensive operation。
- 每个出发地受 `stagingCapacity` 限制。
- 目标受 `frontage` 限制。
- 多方向进攻可以提高包围、突破和战线效率，但不是无限叠加。

### 观战输出

- 大型攻势：operation path、目标边界脉冲、战线进度。
- 苦战：双方战力接近且持续时间长。
- 崩溃：士气、补给或组织跌破阈值。
- 经典小国防守：地形和 frontage 抵消兵力差。

## 子系统 7：外交与联盟

### 目标

外交系统在看海模式里主要用于制造 AI 世界的“群体政治”：制衡、背叛、代理战争、联盟扩张、孤立和声誉崩坏。

### 核心字段

```text
trust
threat
dependency
reputation
leverage
ideologyDistance
borderTension
sharedEnemyScore
treatyHistory
```

### 外交行为

```text
NON_AGGRESSION
TRADE_DEAL
DEFENSE_PACT
MILITARY_ACCESS
TECH_EXCHANGE
SANCTION
COALITION
PROXY_SUPPORT
PEACE_OFFER
BETRAYAL
```

### AI 外交判断

AI 不应只看好感度，而是同时看：

- 对方是否威胁自己。
- 自己是否依赖对方贸易或补给。
- 是否有共同敌人。
- 背约收益是否大于长期声誉损失。
- 当前 doctrine 是否鼓励联盟或孤立主义。

### 观战输出

- 联盟形成：多个小国围堵扩张大国。
- 外交破裂：边境摩擦、赛博暴露、背约。
- 代理冲突：不直接参战但提供资源/赛博/军事援助。
- 和平窗口：双方补给或财政压力过高。

## 子系统 8：赛博与信息战

### 目标

赛博系统不应是一次性“法术按钮”，而应是有潜伏、风险、暴露和反制的链式系统。

赛博系统负责数字空间的访问、破坏、信息泄露和基础设施攻击；它不应完全替代间谍系统。间谍系统负责人力情报、人脉渗透、军政机构线人、抵抗组织、外交圈和战略误导。两者可以联动，但应有不同优势和风险。

### 渗透链

```text
SCAN -> FOOTHOLD -> EXPLOIT -> PERSIST / BURN
```

### 核心字段

```text
computingPower
cyberDefense
accessLevel
exposureRisk
persistence
traceProgress
nodeValue
```

### 行动类型

```text
SCAN_NODE
ESTABLISH_FOOTHOLD
DISRUPT_SUPPLY
BLACKOUT
STEAL_FUNDS
INFLUENCE_PUBLIC
LEAK_INTEL
CLEAN_TRACE
BURN_ACCESS
```

### 战略取舍

- 立即 `BURN`：强效果，但失去长期访问且暴露风险高。
- `PERSIST`：长期收益，但被反侦测会形成外交危机。
- 赛博攻击可以配合军事，例如进攻前破坏补给或降低防空/基础设施。

### 观战输出

- 赛博事件应保留一部分悬疑：观众可以看到“疑似攻击”，但不一定立即知道发起方。
- 重大暴露会触发外交事件和声誉损失。
- 地图表现可用短促故障脉冲、节点闪烁、补给线断续。

## 子系统 9：间谍、情报与视角

### 目标

看海模式需要同时处理两个视角：

- 观众视角：为了看懂 AI 大乱斗，可以接近上帝视角。
- 势力视角：AI 和玩家接管时只能基于该势力掌握的信息决策。

战争迷雾不是为了让玩家迷路，而是为了制造战略判断风险：侦察是否充分、敌人是否虚弱、补给线是否真的断裂、对方是不是在佯攻，这些都应该成为 AI 和玩家接管时的核心问题。

间谍系统是战争迷雾的主要“主动破解”手段。它的核心价值不是直接造成伤害，而是让敌情信息更精确、更及时、更可信，并在关键时刻提供行动窗口。

### 间谍系统定位

间谍系统应覆盖 `HUMINT`，也就是人力情报：

- 军事情报：军力、战备、前线计划、预备队位置。
- 经济情报：财政状态、工业项目、债务、贸易依赖。
- 政治情报：稳定、派系、叛乱风险、外交意图。
- 科技情报：研究方向、关键项目、技术泄露机会。
- 反情报：发现敌方间谍、降低渗透、制造假情报。

赛博系统更擅长：

- 数字节点。
- 基础设施。
- 资金与数据。
- 补给网络扰动。
- 大规模信息泄露。

间谍系统更擅长：

- 战略意图。
- 军政机构。
- 隐藏部队与前线计划。
- 外交秘密。
- 长期潜伏与假情报。

### 信息模型

```text
intelLevel
confidence
lastUpdatedAtMs
source
estimatedValue
trueValue
```

建议扩展为：

```text
factionId
targetType: territory | faction | operation | route | cyber_node
targetId
visibilityState: unknown | discovered | observed | contested | revealed
intelLevel: none | low | medium | high | exact
confidence
lastUpdatedAtMs
expiresAtMs
source
estimatedValues
knownAdjacency
knownOwner
knownEnemyPresence
knownOperations
```

### 间谍网络模型

建议不要把间谍做成单次按钮，而是做成“情报网络”：

```text
SpyNetwork
  ownerFactionId
  targetFactionId
  targetRegionIds
  infiltrationLevel
  coverage
  focus
  risk
  heat
  counterIntelPressure
  assets
  lastReportAtMs
```

`focus` 建议：

```text
MILITARY
ECONOMY
POLITICS
TECHNOLOGY
DIPLOMACY
COUNTER_INTEL
SABOTAGE_PREP
```

`assets` 可以是抽象数量，也可以后续升级为命名角色：

```text
informants
handlers
safehouses
fieldAgents
doubleAgents
```

### 间谍行动链

```text
BUILD_NETWORK -> INFILTRATE -> COLLECT -> ANALYZE -> EXPLOIT / MAINTAIN / WITHDRAW
```

行动说明：

1. `BUILD_NETWORK`
   - 在目标势力或地区建立基础情报网络。
   - 早期收益低，但暴露风险较低。

2. `INFILTRATE`
   - 提高目标机构渗透等级。
   - 不同机构对应不同情报：
     - 军方：部队、作战计划、战备。
     - 政府：政策、稳定、外交。
     - 工业：建设、产能、供应链。
     - 科研：科技方向和项目。

3. `COLLECT`
   - 生成情报报告，提高特定 `IntelSnapshot` 的精度和新鲜度。

4. `ANALYZE`
   - 把多个低可信情报合并成更可靠的估计。
   - 可以减少误判，但耗费时间和情报能力。

5. `EXPLOIT`
   - 使用网络执行更激进的行动，例如煽动、策反、支援叛乱、偷取科技。
   - 会显著增加 `heat` 和暴露风险。

6. `MAINTAIN`
   - 维持网络，降低衰减。

7. `WITHDRAW`
   - 撤出或休眠网络，降低暴露风险，但情报更新变慢。

### 渗透等级与情报精度

```text
infiltrationLevel 0: 无网络，只能得到全球新闻和外交公开信息。
infiltrationLevel 1: 基础线人，得到低精度区间和较慢更新。
infiltrationLevel 2: 地区网络，能看到边境外一圈更可靠敌情。
infiltrationLevel 3: 机构渗透，能识别建设、军力集中和大致 operation 意图。
infiltrationLevel 4: 深层资产，能看到高置信度计划、弱点和短期调动。
infiltrationLevel 5: 核心渗透，接近精确情报，但暴露后外交和反情报代价极高。
```

情报精度可以由多个来源叠加：

```text
intelAccuracy =
  baseVisibility
  + borderContactBonus
  + spyNetworkBonus
  + cyberAccessBonus
  + allySharedIntelBonus
  - counterIntelPenalty
  - stalePenalty
```

间谍网络主要提高：

- `confidence`
- `lastUpdatedAtMs`
- `knownOperations`
- `knownEnemyPresence`
- `estimatedValues` 的区间精度

它不一定直接 reveal 全部真实值。高等级网络也应该保留少量误差，除非触发特殊“核心渗透”事件。

### 反间谍与假情报

如果只有渗透，没有反制，间谍系统会变成纯收益按钮。需要加入：

```text
counterIntelLevel
spyHeat
deceptionLevel
purgeProgress
doubleAgentRisk
```

规则方向：

- `heat` 越高，越容易被反情报发现。
- 频繁 `EXPLOIT` 会快速增加 `heat`。
- 被发现后可能触发：
  - 外交危机。
  - 公开丑闻。
  - 网络清洗。
  - 假情报反制。
  - 双面间谍。
- 防守方可以投入资源到 `COUNTER_INTEL`，降低敌方情报精度或制造假信号。

### 间谍与 AI 决策

AI prompt 需要知道自己的情报来源质量：

```text
spyNetworksSummary
highValueIntelReports
intelConfidenceByRegion
staleIntelWarnings
suspectedDeception
counterIntelPressure
```

AI 可以基于这些信息做更深的战略判断：

- 情报不足时先侦察或建立网络。
- 发现敌军集结时提前防守。
- 发现敌方财政崩溃时发起战争或外交施压。
- 发现科技项目时偷取、破坏或加速自身路线。
- 怀疑假情报时保守行动或执行二次验证。

### 邻接与敌情规则

需要考虑邻接情况，但要分清“真实拓扑”和“已知局势”：

1. 真实邻接拓扑
   - 由地图数据提供，供 pathfinding、攻击合法性、补给计算和程序校验使用。
   - 不应由 AI prompt 自己猜，也不应从渲染层读取。

2. 已知邻接信息
   - AI prompt 只得到该势力当前知道或合理推断的邻接信息。
   - 己方领土的邻接关系应完整提供。
   - 己方边境外一圈应提供较高精度敌情，因为有边境接触。
   - 更远地区只给摘要和热点，除非有侦察、盟友、外交或赛博来源。

3. 敌对方情况
   - 不应直接给真实精确值。
   - 使用区间、等级和置信度，例如：

```text
enemyForceEstimate: 40-70
supplyPressureEstimate: high
fortificationKnown: maybe
operationSignal: preparing_attack
confidence: 0.62
lastUpdatedAtMs: ...
```

4. 情报新鲜度
   - 邻接区域更新快。
   - 交战区域更新非常快。
   - 远方区域会逐渐过期。
   - 过期信息应在 AI context 中明确标出，而不是直接删除。

### 可见性来源

```text
BORDER_CONTACT
ACTIVE_COMBAT
SCOUTING
SPY_NETWORK
CYBER_ACCESS
ALLY_SHARED_INTEL
DIPLOMATIC_REPORT
TRADE_ROUTE
GLOBAL_NEWS
SATELLITE_OR_TECH
```

不同来源提供不同情报质量：

- `BORDER_CONTACT`：边境归属、粗略军力、明显建设。
- `ACTIVE_COMBAT`：当前战斗双方投入和损耗更清楚。
- `SCOUTING`：短时间提高区域准确度。
- `SPY_NETWORK`：长期提高目标势力或地区的情报精度，可发现意图和隐藏计划。
- `CYBER_ACCESS`：经济、建设、补给、operation 意图更清楚。
- `ALLY_SHARED_INTEL`：受盟友可信度影响。
- `GLOBAL_NEWS`：只暴露大事件，不暴露细节。

### AI prompt 信息预算

AI 不需要全图精确数据，而需要足够做战略判断的“可知世界摘要”。

推荐提供：

```text
ownTerritoriesSummary
ownedFrontierAdjacency
visibleEnemyFrontiers
knownThreats
knownOpportunities
staleIntelWarnings
runningReconOrIntelOps
spyNetworksSummary
highValueIntelReports
topUnknowns
```

`topUnknowns` 很重要，它告诉 AI “哪里不知道”。例如：

```text
- 北方边境敌军超过 90 秒未更新，进攻风险未知。
- 目标港口补给状态缺失，建议先侦察或小规模试探。
- 敌方首都近期有赛博防御升级迹象，但置信度低。
```

这样 AI 会自然产生侦察、试探、保守推进和误判，而不是永远像全知棋手。

### 视角模式

建议 UI 支持：

1. 全局观战
   - 展示真实局势，适合看海。

2. 势力视角
   - 展示某个 AI 实际知道什么。
   - 用于理解“为什么 AI 做了看似奇怪的决定”。

3. 接管视角
   - 玩家接管势力后，默认使用该势力视角，避免获得不公平上帝信息。

### 观战输出

- AI 误判事件：例如“基于过期情报发动攻势”。
- 侦察成功：某地区从未知变成高置信。
- 情报欺骗：赛博/外交/宣传制造假象。
- 间谍渗透：某势力对某地区的敌情精度提升，但观众可选择隐藏发起方。
- 间谍暴露：外交危机、反情报清洗、假情报反制。
- 势力视角切换：用地图遮罩、模糊、置信度颜色或区间标签展示该势力实际知道的世界。
- 边境接触提示：显示哪些邻接敌方领土被认为是威胁，哪些只是未知。

## 子系统 10：内政、稳定与整合

### 目标

内政系统用于限制滚雪球，并制造可观看的内部危机。

### 核心字段

```text
stability
integration
legitimacy
warExhaustion
unrest
autonomy
garrisonPressure
policyPressure
```

### 规则方向

- 新占领领土 `integration` 低，税收和补给效率差，叛乱风险高。
- 高税率、长期战争、补给短缺、战败会增加 `unrest`。
- 驻军可以压制叛乱，但增加补给消耗和外交/民意代价。
- 自治可以降低叛乱，但降低收入和征兵效率。

### 观战输出

- 占领区骚乱。
- 大国扩张后治理崩坏。
- 战争疲劳迫使 AI 寻求和平。
- 内政改革让弱国恢复竞争力。

## 子系统 11：科技与 Doctrine

### 目标

科技路线应塑造 AI 风格，而不是提供线性加成。

当前“花钱买攻击力”的科技树过于简陋，不适合深度战略沙盘。科技系统应该从“购买数值”升级为“研究能力 + 路线承诺 + 解锁机制 + 时代突破 + 扩散/窃取/封锁”的组合。

科技的核心价值不应是 `attack +10%`，而应是改变势力能做什么、擅长什么、害怕什么，以及 AI 在长期战略中如何选择发展道路。

### 设计原则

1. 科技不是商店
   - 不能只用 money 直接买。
   - 需要 `researchOutput`、研究机构、人才、工业基础、稳定和情报来源共同影响。

2. 科技改变规则
   - 优先解锁新 operation、新建筑、新 doctrine、新情报能力、新补给模式。
   - 纯数值加成只作为附带效果，并且要小而克制。

3. 科技有路线承诺
   - 深入某条路线会带来强身份和强能力，但也会形成短板。
   - 不应允许所有势力轻松点满所有路线。

4. 科技有世界叙事
   - 重大科技突破应触发 WorldEvent、外交反应、军备竞赛或全球紧张度变化。
   - 观众要能看懂某个 AI 为什么突然变得危险。

5. 科技可以被窃取、扩散和封锁
   - 间谍可以偷研究进度或发现敌方研究方向。
   - 外交可以技术交换。
   - 大国可以技术封锁。
   - 落后势力可以通过逆向工程追赶，而不是永远滚雪球失败。

### 研究资源与速度

建议引入：

```text
researchOutput
researchCapacity
scientistPool
labs
universities
industrialBase
computingSupport
stabilityModifier
warDisruption
brainDrain
```

研究进度草案：

```text
researchProgressPerSecond =
  researchOutput
  * focusAllocation
  * institutionModifier
  * stabilityModifier
  * supplyModifier
  * doctrineModifier
  * catchUpModifier
```

其中：

- `researchOutput`：总科研产出。
- `researchCapacity`：同时研究项目上限，防止大国无限并行。
- `focusAllocation`：研究资源分配比例。
- `catchUpModifier`：落后势力在已扩散技术上获得追赶加成。
- `warDisruption`：本土被轰炸、补给断裂、稳定崩溃会拖慢研究。

### 科技数据结构草案

```text
TechNode
  id
  name
  domain
  tier
  prerequisites
  excludes
  researchCost
  upkeep
  unlocks
  modifiers
  doctrineAffinity
  worldTensionImpact
  visibility
  stealDifficulty
```

`domain` 建议：

```text
ECONOMY
INDUSTRY
MILITARY
LOGISTICS
CYBER
INTELLIGENCE
DIPLOMACY
ADMINISTRATION
SOCIETY
SPACE_OR_ADVANCED
```

`unlocks` 不应只包含加成，而应包含：

```text
operationTypes
buildingTypes
policyOptions
doctrinePerks
unitCapabilities
spyActions
cyberActions
diplomaticTreaties
mapOverlays
victoryProjects
```

### 科技树形态

推荐不是一棵单纯树，而是“领域网 + doctrine 门派 + 时代门槛”：

1. 领域网
   - 经济、军事、补给、赛博、情报、外交等领域互有关联。
   - 例如高级补给科技需要工业基础和行政科技，不只是军事前置。

2. Doctrine 门派
   - Doctrine 决定某些科技更便宜、某些科技更难，甚至互斥。
   - 例如 `CYBER_INSURGENCY` 更容易研究渗透、假情报和代理战争，但正面重装科技更慢。

3. 时代门槛
   - 某些突破需要世界阶段、设施、资源或前置事件。
   - 例如“全球监控网络”需要高算力、高行政和情报节点。

### 科技领域示例

#### 经济与工业

目标：改变发展路线，而不是单纯加钱。

```text
Automated Industry
  解锁：自动化工厂、工业维护成本下降
  代价：能源/算力需求上升，赛博脆弱性上升

Distributed Manufacturing
  解锁：分布式产能，轰炸和封锁抗性提高
  代价：集中爆发产能低于工业巨构路线
```

#### 后勤与补给

目标：决定战争投送能力。

```text
Integrated Logistics Command
  解锁：跨区域补给调度、前线 supplyPressure 降低
  代价：行政负担增加，被赛博攻击时影响更大

Expeditionary Supply Doctrine
  解锁：远征 operation、港口补给效率提升
  代价：本土防御补给优先级下降
```

#### 军事

目标：改变作战方式。

```text
Deep Battle Planning
  解锁：多阶段 offensive operation、突破后 exploitation
  代价：准备时间更长，情报错误时惩罚更大

Elastic Defense
  解锁：纵深防御、撤退保组织度、预备队自动响应
  代价：主动进攻效率较低
```

#### 赛博

目标：让赛博成为战略路线。

```text
Persistent Access Tooling
  解锁：长期 cyber foothold，降低维护成本
  代价：暴露后外交惩罚更高

Critical Infrastructure Exploits
  解锁：BLACKOUT、DISRUPT_SUPPLY 强化
  代价：需要高 computingPower 和高暴露风险
```

#### 情报与间谍

目标：让战争迷雾成为可投资系统。

```text
Professional Intelligence Service
  解锁：SpyNetwork、BUILD_NETWORK、COLLECT
  代价：维护成本和政治风险

Deep Cover Operations
  解锁：infiltrationLevel 上限提升、假身份、长期潜伏
  代价：建立慢，暴露后损失大

Counterintelligence Bureau
  解锁：COUNTER_INTEL、双面间谍侦测、假情报识别
  代价：降低对外渗透效率
```

#### 外交与社会

目标：让非军事路线有终局意义。

```text
Multilateral Institutions
  解锁：联盟协调、共同制裁、技术共享
  代价：单边军事行动声誉惩罚更高

Mass Mobilization Media
  解锁：战时动员、宣传抵抗、稳定短期提升
  代价：长期战争疲劳反噬更强
```

### 科技突破与项目

重大科技不应瞬间购买完成。建议分为：

1. 普通科技
   - 持续研究，完成后解锁能力。

2. 突破科技
   - 需要研究进度 + 设施 + 特定条件。
   - 完成时触发 WorldEvent。

3. 终局项目
   - 与胜利路线绑定。
   - 可被间谍发现、破坏、偷取或引发制衡联盟。

示例：

```text
Global Surveillance Grid
  类型：突破科技
  前置：Professional Intelligence Service + Satellite Recon + High Computing
  解锁：全球热点识别、敌方 operation signal 提前预警
  风险：全球外交紧张度上升，敌方更倾向制裁或赛博攻击
```

```text
Autonomous Command Network
  类型：终局项目
  前置：Technocracy doctrine + Advanced AI Planning + Secure Cyber Infrastructure
  解锁：AI operation slots 上限提高、复杂多线作战能力
  风险：被赛博攻破时全局瘫痪事件
```

### 科技扩散、窃取与封锁

科技不能只靠自己研究：

- `TECH_EXCHANGE`：盟友共享部分研究。
- `SPY_STEAL_RESEARCH`：间谍窃取进度或前置信息。
- `REVERSE_ENGINEERING`：从战场缴获或被攻击样本中追赶。
- `TECH_EMBARGO`：外交封锁关键技术。
- `BRAIN_DRAIN`：稳定差或战败导致科研人才流失。

这能让看海局面更有戏剧性：

- 弱国靠间谍偷到关键防御科技守住战线。
- 大国技术封锁导致阵营分裂。
- 某 AI 突破先进后勤，引发邻国制衡。

### AI 科技决策

AI 不应只选择当前收益最高的节点，而应结合：

```text
doctrine
currentThreats
economicBase
warState
spyIntel
knownEnemyTech
victoryRoute
catchUpNeeds
worldTension
```

AI prompt 应提供：

```text
currentResearch
availableTechChoices
blockedTechReasons
knownEnemyTechEstimates
spyDetectedResearch
doctrineSynergies
recommendedResearchGoals
```

AI 可以提交：

```text
ResearchProposal
  techId
  priority
  allocation
  reason
  expectedStrategicEffect
  risk
  alternative
```

程序层校验：

- 前置是否满足。
- 研究容量是否足够。
- 互斥路线是否冲突。
- 资源和设施是否满足。
- 是否已经被封锁或需要特定项目。

### Doctrine 路线

```text
INDUSTRIAL_WARFARE
CYBER_INSURGENCY
TECHNOCRACY
POPULAR_MOBILIZATION
DIPLOMATIC_BLOC
LOGISTICS_SUPREMACY
```

每条路线必须有：

- 强项。
- 代价。
- 解锁行动。
- AI 行为倾向。
- 被克制方式。

### 示例

```text
INDUSTRIAL_WARFARE
强项：工业、补给、正面推进
代价：军费和补给压力高，赛博节点集中
AI 倾向：偏好持续攻势和物流建设
弱点：被赛博破坏补给线后损失严重
```

```text
CYBER_INSURGENCY
强项：破坏、渗透、代理战争
代价：正面战弱，暴露后外交惩罚高
AI 倾向：偏好打击补给、操控稳定、扶持叛乱
弱点：高行政和高 cyberDefense 势力能克制
```

### 观战输出

- Doctrine 选择应成为势力身份的一部分。
- UI 可以展示“该 AI 为什么总爱做这些事”。
- 科技突破应触发事件和世界紧张度变化。

## 子系统 12：胜利、时代与评分

### 目标

看海模式下，胜利不一定只服务玩家通关，也要服务“这局世界如何走向终局”的叙事。

### 胜利路线

```text
MILITARY_HEGEMONY
ECONOMIC_HEGEMONY
CYBER_DOMINANCE
DIPLOMATIC_ORDER
TECH_SINGULARITY
SURVIVAL_UNDERDOG
```

### 时代分数

建议引入非终局式 `eraScore`：

```text
eraScore =
  militaryPower
  + economicShare
  + allianceInfluence
  + cyberControl
  + technologyProgress
  + stabilityBonus
```

作用：

- 观众能随时看懂谁在领先。
- AI 能根据领先者形成制衡联盟。
- 不要求一局必须快速结束。

### 观战输出

- 领先者被围堵。
- 弱国逆袭。
- 某路线接近终局工程。
- 世界进入新阶段，例如“联盟时代”“总动员时代”“赛博冷战时代”。

## 子系统 13：玩家低频介入

### 目标

玩家操作应是增强功能，不应把游戏重新拉回高频微操。

### 介入模式

1. 观察模式
   - 默认模式。
   - 玩家只看 AI 大乱斗，不下命令。

2. 关注模式
   - 选择一个势力或地区，获得更详细解释。
   - 不改变模拟。

3. 顾问模式
   - 给某个势力设置战略倾向，例如“优先防守”“优先扩张”“避免战争”。
   - AI 可以参考，但不是强制瞬间执行。

4. 接管模式
   - 玩家接管一个势力。
   - 使用同一套 AP、operation slots、队列和情报限制。

### 防止破坏看海体验

- 玩家命令不应绕过 AI/系统约束。
- 接管前后的势力状态必须连续，不重置资源或队列。
- 玩家退出接管后，AI 能继续接手当前战略。

## 子系统 14：观战 UI/UX

### 主界面分层

```text
主地图：GPU 地图、operation path、热点、前线、补给危机
顶部：模拟时间、速度、世界紧张度、领先势力、热点切换
左侧：事件流和 StoryArc
右侧：势力/operation/AI 决策解释
底部：时间线、回放、镜头控制、过滤器
隐藏层：玩家介入面板
```

### 必备控件

- 暂停/继续。
- 倍速。
- 自动镜头开关。
- 下一个热点。
- 事件类型过滤。
- 势力视角切换。
- 时间线回看。
- 接管/退出接管。

### 地图视觉优先级

1. 当前最高优先级 operation。
2. 领土归属变化。
3. 热点区域。
4. 补给危机。
5. 赛博/外交/内政事件。
6. 普通资源变化。

普通资源变化不应污染地图；可以进入右侧面板或趋势图。

## 性能与实现边界

### 状态更新

- 不要每 tick 更新全量 Redux 大对象。
- 模拟层维护内部状态，按节拍发布摘要。
- UI 消费 selector-friendly 的 derived state。
- 地图层消费轻量 descriptor。

### 事件流

- Raw event 可以高频，但 WorldEvent 必须聚合。
- 同类事件需要 `dedupeKey`，避免日志刷屏。
- 低优先级事件可以进入统计，不进入主事件流。

### GPU 地图对接

地图不应知道规则公式，只接收：

```text
operationDescriptors
hotspotDescriptors
frontlineDescriptors
supplyLineDescriptors
eventPulseDescriptors
```

这样未来替换模拟规则，不需要重写地图。

## 分阶段推进建议

### 阶段 A：观战骨架

- simulation clock。
- pause/speed。
- WorldEvent store。
- 基础事件流 UI。
- AI 状态显示。

### 阶段 B：AI 连续循环

- AI 状态机。
- cheap eligibility check。
- 批量 proposal thinking -> admission control -> executing/queued/deferred -> cooldown。
- `AiDecisionRecord`。
- 不接复杂经济/军事，仅先串通链路。

### 阶段 C：Operation 与地图表现

- Operation schema。
- job lifecycle。
- operation descriptors。
- 地图热点和路径动画。

### 阶段 D：经济、建设、补给 tick

- money/industry/administration。
- constructionCapacity。
- supplyPressure。
- 事件聚合。

### 阶段 E：军事深度

- frontage。
- stagingCapacity。
- readiness/morale/supply modifier。
- 多方向 offensive operation。

### 阶段 F：外交、赛博、情报、内政

- 先实现可观察事件和 AI 决策输入。
- 再逐步实现深层数值。

### 阶段 G：玩家低频介入

- 关注模式。
- 顾问模式。
- 接管模式。
- 接管后仍遵守同一套实时制约束。

## 当前建议的 P0/P1 切片

P0：先保证看海模式跑起来

- `SimulationClock`
- `WorldEvent`
- `AiDecisionRecord`
- AI 批量 proposal 与 admission control
- Operation 基础模型
- 事件流与热点镜头

### 2026-05-03 P0 实施收敛：可解释观战层

实时制核心循环已经完成第一阶段替换，下一步 P0 不继续扩张规则公式，而是补齐“观众为什么能看懂 AI 大乱斗”的解释层。

本轮实施范围：

- `AiDecisionRecord`：记录一次 AI thinking 的输入摘要、`reasoningSummary`、`memoryPatch`、原始 proposals、accepted/deferred/rejected 准入结果，以及后续 operation/job outcome。
- `WorldEvent` 增强：事件补充 `operationId`、`decisionRecordId`、`watchPriority`、`cameraHint`、`dedupeKey`，并支持同类低价值事件去重。
- 轻量热点：从高优先级 world events、running operations、失败/拒绝事件聚合 `hotspots`，供 UI 和 GPU 地图消费。
- Prompt 反馈：下一次 AI thinking 能看到近期 decision record、准入反馈、失败原因和未执行 proposal。
- 观战 UI：左侧事件流优先显示结构化 world events，右侧展示 AI 决策解释、热点列表和 operation 关联信息。
- GPU 地图：不再展示观战热点 pulse。热点只保留为 UI 列表和后续自动镜头/故事线输入，地图层继续展示 operation path、行动目标 pulse 和首都 marker。

本轮明确不做：

- 完整 `StoryArc` 引擎。
- 自动镜头默认开启。
- 经济、补给、军事数值公式重做。
- 玩家操作面板恢复。

### 2026-05-03 可解释观战层实现结果

本轮已完成第一批 P0 可解释观战层：

- AI thinking 会生成 `AiDecisionRecord`，记录 reasoning、memory patch、proposals、accepted/deferred/rejected 和执行 outcome。
- accepted operation/job 会链接 `decisionRecordId`，并携带 objective、expectedOutcome、riskSummary。
- deferred/rejected proposal 会进入 decision record 和 world event，下一次 prompt 可读取 admission feedback。
- `WorldEvent` 已支持 operation/decision 关联、watchPriority、cameraHint、dedupeKey 和 repeatCount。
- 实时 tick 会刷新轻量 `hotspots`，聚合近期高价值事件与 running operations。
- Prompt 的 `SubsystemSignals` 已包含 recent decision records、admission feedback 和 hotspots。
- 观战 UI 已展示结构化事件流、AI 决策解释、热点和 operation 说明。
- GPU 地图曾接入热点 pulse layer，但后续根据用户反馈移除该地图光圈表现。热点数据仍保留给右侧列表和后续故事线系统使用。

验证：

- `npm run lint` 通过。
- `npm test` 通过，56 个测试通过。
- `npm run build` 通过。
- `npm run playwright:smoke` 重跑通过。
- 浏览器实测显示左侧结构化 world events、右侧 AI 决策解释和热点列表，GPU canvas 正常，console 无 error/warning。

遗留：

- 完整 `StoryArc`、自动镜头、势力情报视角 UI 后置。
- 地图热点 pulse 已移除，后续若需要地图提示，优先采用更弱的边界闪烁、细线信标或只在 hover/选中热点列表时临时高亮。
- `npm run playwright:map` 本轮超时，建议后续单独修正脚本等待点或拆分更小的地图视觉 smoke。

P1：让战局有战略深度

- economy tick。
- supplyPressure。
- offensive operation。
- frontage/stagingCapacity。
- constructionCapacity。

P2：扩展世界政治与长期叙事

- diplomacy。
- cyber chain。
- intel perspective。
- doctrine。
- victory/era score。

## 待确认问题

1. 观众默认是否拥有全局真实视角，还是默认跟随某个势力视角？当前建议：默认全局真实视角，但可切换势力情报视角。
2. 自动镜头是否默认开启？
3. 事件流是否需要支持“只看军事/只看外交/只看某势力”过滤？
4. AI 决策理由是否全部展示，还是按情报视角隐藏部分原因？
5. 玩家接管后是否允许切回上帝视角，还是必须受该势力情报限制？
6. 第一版是否把外交和赛博只作为事件/AI 输入，不立刻做完整操作链？
7. 第一版是否实现完整战争迷雾 UI，还是先实现 AI context 的情报过滤和势力视角 debug 面板？

## 验收标准

- 每个核心子系统都有明确目标、核心字段、规则方向和观战输出。
- 系统设计明确支持 AI 自治，而不是围绕玩家微操。
- 玩家低频介入边界清晰，不会破坏实时制吞吐限制。
- 后续实现可以按 P0/P1/P2 切片推进。
- GPU 地图只消费 descriptors，不承载规则逻辑。
