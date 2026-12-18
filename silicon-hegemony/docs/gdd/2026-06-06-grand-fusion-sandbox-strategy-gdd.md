# Silicon Hegemony 融合型现代世界沙盒大战略 GDD

## 文档状态

- 创建日期：2026-06-06
- 状态：Draft 0.2，P1/P2/P3 第一刀已开始落地
- 关联需求：
  - `docs/requirements/2026-06-02-modern-worldbox-sandbox-and-ai-toggle.md`
  - `docs/requirements/2026-06-06-modern-strategic-missile-and-player-sandbox-tools.md`
  - `docs/requirements/2026-06-06-grand-fusion-sandbox-strategy-requirements.md`
- 目标版本：Pre-Production / Vertical Slice

## 一句话定义

```text
在一个现代地球沙盘上，世界会自己生活、生产、扩张、打仗和崩溃；玩家既能像神明一样投放单位和灾变，也能像国家指挥官一样经营科技、经济、军队、导弹、赛博和外交。
```

本项目不复制任何参考游戏的素材、UI、剧情、专有规则或命名。它吸收几类体验：

- WorldBox 式世界自演化和工具投放。
- 战略导弹游戏的全球威慑、拦截、升级和毁灭张力。
- 大战略游戏的科技树、经济、生产、外交、战争计划和长期局势判断。
- Silicon Hegemony 自身的现代时间点、AI 指挥、算力、赛博、半导体、数据中心、全球地图和实时战报。

## 目标玩家画像

### 主要玩家：系统观察型战略玩家

- 喜欢看世界自己运转，也喜欢在关键节点插手。
- 能接受复杂系统，但需要分层展示，不希望一上来被数百个菜单压住。
- 关心因果链：为什么扩张、为什么缺燃料、为什么导弹被拦截、为什么城市崩溃。
- 希望游戏能在没有 LLM、没有网络、没有额外 API Key 时依旧可玩。

### 次要玩家：沙盒创造型玩家

- 喜欢投放单位、武器、灾害、资源、基地，看局势如何改变。
- 更关心反馈速度、视觉爽感和实验自由。
- 需要创造模式与挑战模式分离，避免沙盒工具破坏挑战平衡。

## 设计支柱

1. **现代世界自驱动**
   - 城市、聚落、平民、工厂、军队、资源、补给和前线会在本地规则下持续运转。
   - LLM 只能增强策略与叙事，不能成为世界运行依赖。

2. **玩家双身份**
   - 神明/沙盒工具身份：投放单位、设施、资源、灾变、导弹、和平/战争触发器。
   - 国家/指挥官身份：规划科技、经济、生产、军队、外交、战争目标和战略打击。

3. **实体优先，地块承载**
   - 地块是空间、归属、资源和环境容器。
   - 战斗、建设、生产、运输、拦截和死亡由实体、设施、Mission、Job 和事件表达。

4. **经济与后勤是真相**
   - 枪炮、坦克、导弹和数据中心不是凭空运转。
   - 食物、燃料、电力、弹药、芯片、算力、工业材料和物流瓶颈决定战争能力。

5. **科技树改变玩法动词**
   - 科技不只是加数字，还要解锁新能力：无人机、电子战、防空网络、自动工厂、AI 指挥、EMP、卫星侦察、精确制导。
   - 早期科技提供清晰成长，后期科技提供战略分歧和反制。

6. **战略威慑有反制**
   - 导弹、核/EMP 级战略武器必须有预警、防空、库存、发射平台、外交代价和升级风险。
   - 不能让单次点击成为无反制的胜利按钮。

7. **可观察、可解释、可调试**
   - 每个重要系统都要产生事件、战报、经济摘要、AI/本地规则原因。
   - 地图表现要优先服务读局势，而不是只堆视觉特效。

8. **分层性能**
   - 近景可显示代表实体和战斗特效。
   - 远景使用聚合统计、LOD、descriptor 和低频模拟。
   - React/UI 不保存渲染对象，Three.js 只消费派生 descriptor。

## 融合矩阵

| 参考体验 | 取其精髓 | 本项目落点 | 明确不做 |
| --- | --- | --- | --- |
| 现代 WorldBox | 自动生活、自动扩张、工具投放、灾变试验 | Agent、Settlement、Job、ClaimMap、Sandbox Tool Palette | 不复制古代时间点和刀剑战斗 |
| 战略导弹张力 | 发射、拦截、升级、报复、全球威慑 | StrategicWeaponCatalog、导弹井、移动发射车、防空阵地、Escalation Meter | 不做无反制一键灭世 |
| 群星式长期战略 | 帝国身份、科技分支、政策、事件链 | Faction Doctrine、AI/算力/赛博/产业路线、动态事件 | 不做太空帝国换皮 |
| 钢铁雄心式生产战争 | 生产线、装备、补给、前线、军工 | 工厂槽位、装备库存、弹药燃料、Mission/前线压力 | 不做高门槛表格战争模拟 |
| 文明式发展曲线 | 科技树、城市成长、时代推进、胜利条件 | 多层科技树、城市/区域成长、挑战模式胜利目标 | 不做纯回合制 4X |
| Silicon Hegemony | 现代全球地图、AI 指挥、赛博、算力、芯片 | GPU Globe、CommandIntent、LLM toggle、本地规则、数据中心/半导体经济 | 不让 LLM 接管底层结算 |

## 核心体验循环

### 5 秒循环

```text
观察地图变化 -> 点击热点/警报 -> 看到原因 -> 投放或下达小指令 -> 立即看到事件反馈
```

示例：

- 城市缺电，玩家投放发电设施或调整电网优先级。
- 前线被无人机侦察，玩家部署防空阵地。
- 敌方导弹升空，玩家看到拦截概率和命中结果。

### 5 分钟循环

```text
选择阶段目标 -> 调整经济/科技/军队/外交 -> 等待世界自演化 -> 处理危机 -> 复盘收益和代价
```

示例：

- 走“芯片强国”路线，建设数据中心和晶圆厂，用算力强化本地规则/LLM 指挥。
- 走“军工动员”路线，扩大弹药、燃料、装甲车辆生产。
- 走“防御威慑”路线，建设防空网络和导弹井，但外交压力上升。

### 5 小时循环

```text
形成国家路线 -> 建立经济和科技优势 -> 触发区域战争/全球危机 -> 重构世界秩序 -> 解锁新挑战模式
```

示例：

- 通过经济和技术优势获胜。
- 通过联盟体系稳定世界。
- 通过军事和战略威慑取得霸权。
- 在 AI 完全关闭的创造模式里只做世界实验和灾变推演。

## 顶层系统图

```mermaid
flowchart TD
    Player["玩家：沙盒工具 + 国家指挥"]
    Tools["投放工具/灾变/导弹/资源"]
    Command["玩家指挥面板/地图右键指令"]
    AI["LLM 战略层，可关闭"]
    Local["本地规则规划器，默认可用"]
    Intent["CommandIntent"]
    Mission["Mission 系统"]
    World["世界模拟：Settlement/Agent/Job/Production/Logistics"]
    Combat["现代战斗：枪炮/载具/无人机/导弹/防空/赛博"]
    Events["WorldEvents/BattleReport/EconomyReport"]
    Render["Three.js GPU Globe Descriptor"]

    Player --> Tools
    Player --> Command
    Tools --> World
    Command --> Intent
    AI --> Intent
    Local --> Intent
    Intent --> Mission
    Mission --> Combat
    Mission --> World
    World --> Events
    Combat --> Events
    Events --> Render
    World --> Render
```

## 世界模型

### 分层对象

| 层级 | 对象 | 作用 |
| --- | --- | --- |
| 全球层 | WorldState、Factions、Diplomacy、TechEra、Escalation | 宏观局势、胜利目标、危机等级 |
| 区域层 | Region、Theater、Frontline、AirDefenseNetwork | 战区、前线、战略覆盖和战争计划 |
| 地块层 | Territory | 归属、资源、地形、城市承载、设施承载 |
| 城市层 | Settlement | 人口、住房、仓储、产业、安全、需求、扩张 |
| 实体层 | Agent、Unit、Vehicle、Building | 执行工作、战斗、建设、运输和生产 |
| 任务层 | CivilianJob、Mission、Operation | 本地日常工作和战略指令执行 |
| 事件层 | WorldEvent、CombatEvent、EconomicEvent | UI、战报、AI 反馈和回放的可观察事实 |

### 世界自演化循环

```text
Settlement Needs
-> Job Generation
-> Agent/Entity Assignment
-> Resource Production and Consumption
-> Security and Expansion Pressure
-> ClaimMap and Frontline Pressure
-> CommandIntent or CivilianJob
-> WorldEvent and UI Feedback
```

### Agent 基础需求

第一版不用模拟每个真实人口，可使用代表 Agent。

```text
health       0-100
fatigue      0-100
morale       0-100
fear         0-100
skill        0-100
role         civilian / worker / engineer / medic / soldier / scout / driver / drone_operator
state        idle / working / moving / fighting / resting / fleeing / injured
```

需求结算公式：

```text
needPressure = shortageSeverity * populationWeight + dangerLevel * fearWeight + fatigue * fatigueWeight
jobPriority = basePriority + needPressure + factionPolicyModifier + emergencyModifier
```

## 玩家操作模式

### 创造模式

- 投放单位、车辆、建筑、资源、城市、灾变、导弹。
- 可自由调整势力归属和地块状态。
- 默认不受 AP、资源、生产线限制。
- 适合实验、观察和调试。

### 挑战模式

- 玩家控制一个势力。
- 投放工具受规则限制，或只能使用已解锁的战略能力。
- 需要通过经济、科技、外交、生产和战争达成目标。
- AP、资源、库存、冷却和外交代价生效。

### 观察者模式

- 玩家不控制任何势力，只观察 AI/本地规则世界演化。
- 可以开启或关闭 LLM 解释。
- 可保存、回放、加速、暂停和查看事件因果。

### 直接操作清单

| 动作 | 入口 | 是否依赖 AI | 第一版状态 |
| --- | --- | --- | --- |
| 投放单位/设施 | 指挥面板，后续地图工具栏 | 否 | 已有第一版 `DEPLOY_ENTITY` |
| 建设 | 指挥面板/地图右键 | 否 | Mission 部分已接入 |
| 移动/补给 | 指挥面板/地图右键 | 否 | Mission 部分已接入 |
| 侦察/进攻 | 指挥面板/地图右键 | 否 | Mission 部分已接入 |
| 战略打击 | 指挥面板/导弹面板 | 否 | 已有第一版 `STRATEGIC_STRIKE` |
| 科技研发 | 科技树 UI | 否 | 已有第一版 `RESEARCH_TECHNOLOGY` |
| 生产线调整 | 经济/军工 UI | 否 | 运行时已接入，调整 UI 待实现 |
| 外交/战争目标 | 外交 UI | 本地规则可用，LLM 增强 | 待实现 |

## 现代经济系统

### 资源分类

| 类别 | 资源 | 主要用途 |
| --- | --- | --- |
| 民生 | 食物、住房、消费品、医疗品 | 人口稳定、满意度、城市成长 |
| 工业 | 工业材料、机械零件、燃料、电力 | 建筑、维修、生产线、物流 |
| 军事 | 小口径弹药、炮弹、导弹组件、无人机、装甲车辆 | 战斗、战略打击、前线补给 |
| 数字 | 芯片、算力、带宽、情报 | AI 指挥、赛博攻击、防御、科研 |
| 政治 | 影响力、合法性、外交资本 | 政策、外交、动员、战争目标 |
| 金融 | 资金、债务、贸易收入 | 建设、维护、进口、研发 |

### 生产与消费公式

每个资源每个经济 tick 计算：

```text
available = stockpile + localProduction + imports + aid
demand = civilianDemand + factoryDemand + militaryDemand + maintenanceDemand + exportCommitments
consumed = min(available, demand)
shortage = max(0, demand - available)
stockpileNext = clamp(stockpile + localProduction + imports - consumed - exports - spoilage, 0, storageCap)
shortageSeverity = demand <= 0 ? 0 : shortage / demand
```

### 经济健康指标

| 指标 | 目标区间 | 触发反馈 |
| --- | --- | --- |
| Sink Coverage | 95%-105% | 低于 95% 通胀风险，高于 105% 通缩风险 |
| 月度通胀 | 2%-5% | 高于 5% 增加维护/进口/税收压力 |
| Wealth Gini | 0.4-0.6 | 高于 0.6 触发社会不满和治理问题 |
| Strategic Stockpile Days | 7-30 天 | 低于 7 天触发战备预警 |
| Logistics Fulfillment | 80%-100% | 低于 80% 降低战斗效率 |

通胀简化公式：

```text
priceMultiplier = 1 + clamp((moneySupplyGrowth - realOutputGrowth) * inflationSensitivity, -0.1, 0.25)
```

### 生产线

生产线借鉴现代战争工业逻辑，但保持可读。

```text
lineOutput = factorySlots * efficiency * powerFactor * materialFactor * laborFactor * techModifier
efficiencyNext = efficiency + rampRate * continuityBonus - disruptionPenalty
```

生产线类型：

- 民用工厂：消费品、住房材料、医疗品。
- 军工厂：枪械弹药、炮弹、车辆、无人机、导弹组件。
- 能源设施：电力、燃料加工。
- 数据中心：算力、AI 指挥能力、科研加速。
- 芯片厂：芯片、精密组件、导弹/无人机/AI 产能瓶颈。

当前第一刀实现为城市级自动派生产线：

- 食品加工、电网、燃料炼制、材料工厂、弹药工坊、医疗补给、芯片产线、数据中心。
- 生产线从 settlement industry、工厂、补给仓、服务器节点和首都加成派生槽位。
- 输入不足会降低效率并记录瓶颈。
- 科技 modifier 已能影响电力、芯片、算力、弹药效率和部分基础需求。
- 后续玩家调整 UI 需要把这些自动槽位变成可调战略旋钮。

## 科技树系统

### 设计目标

- 科技要改变玩家可做什么，而不只是堆叠数值。
- 科技路线要制造国家差异：工业强国、AI 强国、军工强国、防御强国、外交强国、赛博强国。
- 科技树必须可被本地规则和 LLM 共同理解，不能只存在 UI 里。

### 科技域

| 科技域 | 代表解锁 | 战略身份 |
| --- | --- | --- |
| 民生与城市 | 高密住房、自动医院、稳定电网、应急避难 | 稳定发展 |
| 工业与物流 | 高效工厂、自动仓库、铁路/港口/机场物流 | 生产优势 |
| 计算与 AI | 数据中心、边缘 AI、指挥辅助、预测维护 | 智能优势 |
| 赛博与电子战 | 网络渗透、电子干扰、通信防护、深伪防御 | 信息优势 |
| 常规军事 | 自动步枪、装甲、炮兵、无人机、精确制导 | 战场优势 |
| 战略武器与防御 | 导弹井、巡航导弹、EMP、防空网络、预警雷达 | 威慑优势 |
| 外交与治理 | 联盟机制、贸易协定、动员法案、危机调停 | 秩序优势 |

### 科技节点结构

```text
id
domain
tier
name
cost
prerequisites
unlocks
modifiers
risks
uiTags
aiTags
```

### 研发公式

```text
researchCost = baseCost * tierMultiplier^tier * aheadOfTimePenalty * domainComplexity
researchOutput = labs + compute * aiResearchCoefficient + scientistSkill + allianceSharing - disruption
turnsToComplete = ceil(remainingCost / max(1, researchOutput))
```

建议初值：

- `tierMultiplier = 1.65`
- `aheadOfTimePenalty = 1.0-2.5`
- `aiResearchCoefficient = 0.15-0.35`
- 单节点平均完成时间：早期 3-6 分钟，中期 8-15 分钟，后期 20-40 分钟，按实时加速倍率调整。

### 科技反模式防护

- 单一科技域不得提供所有答案。
- 高阶导弹必须被防空、预警、赛博、外交和库存共同制衡。
- 科技加成尽量采用解锁、效率和能力组合，避免无限数值膨胀。
- 允许重置或转向，避免玩家早期误点导致长局报废。

## 战斗、导弹与升级系统

### 常规战斗层

常规战斗由实体和 Mission 推进。

```text
expectedDamage = baseDamage * accuracy * armorEffect * supplyFactor * moraleFactor * terrainFactor
hitChance = clamp(baseAccuracy + techBonus + reconBonus - targetEvasion - suppressionPenalty, 0.05, 0.95)
combatPower = firepower * readiness * logisticsFulfillment * morale * commandModifier
```

### 兵种与反制矩阵

| 类型 | 强项 | 弱点 | 主要反制 |
| --- | --- | --- | --- |
| 步兵 | 占领、城市战、低成本 | 机动慢、怕炮击和装甲 | 炮兵、无人机、装甲 |
| 装甲 | 突破、抗轻武器 | 油耗高、怕反坦克/无人机 | 反坦克、无人机、燃料切断 |
| 炮兵/火箭炮 | 远程压制 | 需要侦察和弹药 | 反炮兵雷达、无人机、空袭 |
| 无人机 | 侦察、精确打击 | 怕电子战和防空 | 电子战、防空、天气 |
| 防空 | 拦截导弹/无人机 | 对地面低效、需供电 | 炮击、赛博、电力打击 |
| 电子战 | 压制无人机/通信 | 依赖算力和电力 | 反辐射、赛博、摧毁节点 |
| 战略导弹 | 远程打击、威慑 | 库存少、代价高、可拦截 | 防空网络、预警、赛博、外交 |

### 战略升级等级

| 等级 | 状态 | 可用动作 | 约束 |
| --- | --- | --- | --- |
| 0 | 和平 | 贸易、科研、建设、侦察受限 | 战争支持低 |
| 1 | 边境摩擦 | 侦察、巡逻、小规模冲突 | 外交压力上升 |
| 2 | 常规战争 | 进攻、防御、炮击、无人机 | 经济和民生受损 |
| 3 | 战区打击 | 巡航/战区导弹、关键设施打击 | 升级风险显著 |
| 4 | 战略交换 | ICBM/EMP、全国预警、防空全开 | 全球危机事件 |
| 5 | 崩溃/停火 | 废墟、难民、停火、重建 | 大量长期后果 |

升级风险公式：

```text
escalationRisk = baseRisk + weaponSeverity + civilianDamage + priorRetaliation - diplomaticRestraint - deterrenceStability
```

### 导弹结算

导弹不应只是伤害按钮。它需要以下链路：

```text
Recon/Targeting -> Launcher Availability -> Stockpile Check -> Launch Event -> Detection -> Interception -> Impact -> Damage -> Escalation/Diplomacy -> Cooldown/Repair
```

拦截概率：

```text
interceptChance = clamp(baseAirDefense + networkBonus + radarBonus + techBonus - missileEvasion - saturationPenalty, minChance, maxChance)
```

第一阶段接受完成时结算，第二阶段加入飞行中大圆弧、拦截点和可见爆炸。

## 外交、战争目标与胜利

### 外交对象

- 互不侵犯条约
- 贸易协定
- 军事同盟
- 技术共享
- 制裁
- 停火
- 共同防御
- 危机调停

### 战争目标

| 类型 | 目标 | 终战条件 |
| --- | --- | --- |
| 边境战争 | 占领指定地块/资源点 | 达成目标或战损过高 |
| 政权打击 | 摧毁指挥中心/宣传节点 | 目标设施被摧毁 |
| 资源战争 | 控制能源/芯片/港口 | 控制时间达到阈值 |
| 防御战争 | 守住核心地块 | 时间到或敌方撤退 |
| 战略威慑 | 迫使敌方停火 | 升级风险和损失达到阈值 |

### 胜利模式

沙盒默认无强制胜利。挑战模式提供：

- 经济霸权：全球贸易/产能/资金占比达到阈值。
- 科技霸权：完成关键科技域并保持领先。
- 军事霸权：控制关键战区和战略设施。
- 稳定世界：在大危机中维持低伤亡和低升级等级。
- 赛博霸权：控制算力、芯片、网络节点和情报优势。

## AI 与本地规则边界

### 三层开关

| 开关 | 作用 | 关闭后 |
| --- | --- | --- |
| World Autonomy | Settlement/Agent/Job 自动生活 | 世界暂停日常自动派工，但已提交任务仍可结算 |
| Local Faction Planner | 本地规则势力规划 | AI 势力不主动扩张或开战，玩家仍可操作 |
| LLM Strategy | LLM 战略增强和解释 | 自动降级到本地规则，或只保留玩家操作 |

### 设计原则

- 关闭 LLM 不影响仿真、战斗、生产、科技和 UI。
- 关闭 Local Faction Planner 后，玩家仍能用沙盒和指挥系统推进游戏。
- LLM 输出必须经过 schema、准入控制和本地规则校验。
- 任何 LLM 决策都不能直接改 HP、资源、归属或库存。

## UI 与可读性

### 主界面

- 左侧或浮层：工具栏，投放、灾变、导弹、资源、选择模式。
- 中央：Three.js GPU Globe，优先表现地块归属、前线、实体、导弹、补给线。
- 右侧：Command Center，地块详情、玩家指挥、科技、经济、势力、日志。
- 底部：时间控制、回放、警报队列、筛选。

### 关键视图

| 视图 | 目标 |
| --- | --- |
| 世界概览 | 看谁控制哪里、哪里有危机 |
| 地块详情 | 看城市、实体、设施、资源、任务 |
| 经济面板 | 看资源流、生产线、库存和瓶颈 |
| 科技树 | 看路线、前置、解锁和战略身份 |
| 战略武器面板 | 看导弹库存、发射平台、防空覆盖、升级风险 |
| AI/规则解释 | 看本地规则或 LLM 为什么这么做 |
| 历史回放 | 看战争、经济、科技和领土变化 |

## 技术与性能边界

### 架构原则

- Simulation state 是唯一真相。
- Three.js 只消费 descriptor，不修改规则状态。
- React 负责 HUD、菜单、表单和可访问性。
- Save 只保存可序列化仿真状态，不保存 renderer 对象。
- 调试接口需要输出文本摘要，方便 Playwright 和自动化 smoke。

### 性能目标

| 场景 | 目标 |
| --- | --- |
| WORLD 远景地图 | 默认 30 FPS 以上，交互期不出现秒级卡顿 |
| 4561 地块全图 | 日常 tick 平均低于 35ms |
| 进行中 Mission | 非战斗移动 tick 平均低于 40ms |
| 战斗热点 | 允许局部降帧，但 UI 不冻结 |
| 存档读取 | 旧存档可 normalize，损坏索引可恢复 |

## 内容与资产方向

### 视觉资产

- 单位/载具/建筑 glyph 先保持轻量 shader 表现。
- 战略武器需要大圆弧弹道、拦截爆闪、命中冲击波、EMP 环形波。
- 经济系统需要资源图标、库存条、生产线图标。
- 科技树需要域图标、节点状态、解锁关系线。

### 音频方向

- UI：指挥中心、确认、警报、研究完成、库存不足。
- 战斗：枪火、炮击、无人机、导弹发射、拦截、远处爆炸。
- 世界：城市活动、电力故障、广播、危机警报。

### AI 生成资产边界

- 可以使用图像生成做概念图、图标草稿、VFX 素材。
- 进入游戏前必须经过人工筛选、尺寸规范、风格统一和性能压缩。
- 不直接使用未审核 AI 素材作为最终商用资产。

## 反模式检查

- **复杂度爆炸**：所有大系统必须按层级解锁，先做可玩切片，再扩深。
- **无反制毁灭按钮**：战略导弹必须有库存、预警、防空、外交代价和升级风险。
- **LLM 锁死**：LLM 永远不是底层仿真必需组件。
- **不可见经济**：资源短缺必须在地图、面板和事件中可见。
- **科技假选择**：每条科技路线都要有独特能力和反制，不做单一路线最优。
- **滚雪球不可逆**：领先势力会面临治理、物流、外交和维护压力。
- **信息过载**：玩家先看摘要，再钻取细节，不把所有表格塞到首屏。
- **P2W/暗黑商业化**：当前设计不包含付费数值优势或随机付费奖励。

## 首个垂直切片建议

### 切片目标

```text
玩家在 GPU 地球上选择一个势力，能研究第一层科技，调整一条生产线，投放/调动现代单位，发起一次战略打击，并看到本地规则世界继续生活和战争。
```

### 必须包含

- 2-3 个科技域，每域 4-6 个节点。
- 6-8 种资源，至少覆盖电力、燃料、弹药、工业材料、算力。
- 3 条以上生产线：民用、军工、数据中心。当前运行时已有 8 类城市级生产线。
- 投放工具地图化。
- 导弹发射与拦截 VFX。
- 本地规则无需 LLM 可运行。
- 经济短缺能影响 Mission 效率。

### 暂不包含

- 完整外交 AI。
- 全量科技树。
- 全量兵种和装备库存。
- 真实逐弹道物理。
- 多人联机。

## 开放问题

- 挑战模式是否需要默认胜利目标，还是先做开放沙盒。
- “AI 关闭”在 UI 上是否拆成三个开关：世界自演化、本地势力规划、LLM 策略。
- 战略武器是否引入核打击，还是先以常规/EMP 战略打击表达。
- 科技树是全局通用，还是按势力原型生成不同起始路线。
- 经济是否允许玩家直接买卖资源，还是先由自动贸易和政策表达。
