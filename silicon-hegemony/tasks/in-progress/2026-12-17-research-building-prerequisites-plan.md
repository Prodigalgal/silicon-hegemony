# 科研与实体建筑双向前置实施计划

- 登记日期 2026-12-17
- 状态 进行中（两条民用实景链本地验收；其他产业与线上待验）
- 本轮证据 [工业铁路投产与民用转运](../../docs/reports/2026-12-18-civic-rail-and-care-commissioning.md) · [民用铁路与救护接驳](../../docs/reports/2026-12-17-civic-rail-and-shuttle-egress.md) · [科研队列、粮运与出院复工](../../docs/reports/2026-12-17-civic-queue-and-assisted-recovery.md) · [上一轮基础](../../docs/reports/2026-12-17-civic-prerequisites-and-recovery.md)
- 关联 [P2 科技树核心](../done/2026-06-06-technology-tree-core.md)及[现代生产与补给深化](2026-06-02-modern-worldbox-modern-combat-production-logistics.md)
- 本地交付 [民用科研前置与铁路投产](../done/2026-12-18-industry-rail-local.md)及[民用仓站装卸与备件磨粮](../done/2026-12-18-civic-warehouse-milling-local.md)
- 联调接续 [民用跨设备房间与真机](../backlog/2026-12-18-civic-network-device-acceptance.md)及[外部 AI 与 MCP](../backlog/2026-12-18-ai-endpoint-mcp-integration-acceptance.md)

## 铁路民用链补验

同一战略建设目标真实串起砖石窑、采石场、冶炼厂、机械零件厂、机车车辆厂。铁路科研要求同区两厂在役，走工业路线的厂房开工和施工核对同样条件；现代/硅基旧有独立建厂许可不改。冷读档和本机公开增量接管覆盖停工原位续作，正式 Worker 读档分别看到 41% 停工状态与投产模型。完整链通过 Core 定向，不以分段浏览器复现代替线上或全产业验收。

## F5 补验：两份状态与权威接续（本机）

新增[科研前置接续回归](../../../silicon-hegemony-core/tests/game/civicPrerequisiteHandover.test.js)。原实例先生成检查点，再停用采石场并生成增量；客端应用增量后保留同一研究进度和等待原因。再用检查点与同一增量恢复新的权威实例，恢复设施后反复提交相同时间点的科研结算，没有多收款，建材标准只完成一次，冶炼厂施工许可恢复。这里使用的是实际公开状态序列化、增量和接管入口，在一个测试进程中隔离状态；没有运行房间服务、远端 MCP 或实际两台设备，F5 仍未整项关闭。

## 规则与玩家体验

科研可以解锁建筑，已建成的建筑可以反过来提供下一步科研和建设所需的条件。同一目标声明有多项必需前置时，所有条件同时满足。现有目录中明确允许择一的科研继续作为可替代路线。

| 目标 | 必须同时满足的条件 |
| --- | --- |
| 开工建设 A 建筑 | 已完成 A 科研 |
| 开始并推进 B 科研 | 己方 A 建筑和 C 建筑均已竣工且可用 |
| 开工并推进 B 建筑 | 已完成 B 科研，且 A 建筑和 C 建筑仍由己方控制并可用 |

前置建筑默认按本势力统计。需要当地支持的项目在配置里指定同一城市或区域，并可声明最低等级与数量。建设目标、图纸、在建工程及其他势力建筑均不计入。停用、损毁到无法运营或易主的建筑会使相关条件失效。界面直接显示所缺设施、其当前状态以及能先做的前置步骤。

已经开研或在建时失去前置，暂停新增研究进度或施工结算，保留已完成的进度和存量。条件恢复后接原任务继续。已完成科研一直有效，已建成的设施按自身运营状态继续结算。

## 现有入口

- 部分工业建筑已经根据时代和适用的已完成策略决定能否建设，包含允许多种策略择一解锁的设施。标准工地从真实世界建筑入口落地。见[工业建筑目录](../../../silicon-hegemony-core/src/game/industryCatalog.js)及[实体选址和建设](../../../silicon-hegemony-core/src/game/sovereignty/worldSites.js)。
- 普通科技已有科技节点前置，时代策略已有策略节点前置及超前研究效率。具体设施条件要接入两者的选题与推进。保留当前时代晋升所需策略数量、可走的研究分支和超前研究惩罚。见[普通科技](../../../silicon-hegemony-core/src/game/technologySystem.js)、[时代策略目录](../../../silicon-hegemony-core/src/game/eraResearchCatalog.js)及[时代进度](../../../silicon-hegemony-core/src/game/eraProgressionSystem.js)。
- 玩家和外部 AI 继续设定战略目标，本地规划安排前置研究和设施施工。同一准入结果供玩家查看和己方 MCP 查询，沿用当前的调用权限。见[战略工地](../../../silicon-hegemony-core/src/game/battlefield/autonomy/strategicWorksites.js)、[本地科研优先级](../../../silicon-hegemony-core/src/ai/strategy/civilResearchPriority.js)及[MCP 势力查询](../../../siliconhegemony-backend/src/main/java/com/pro/siliconhegemony/controller/McpFactionToolQueries.java)。

## 分派表

| 编号 | 交付项 | 前置 | 负责人 |
| --- | --- | --- | --- |
| F1 | 科研和建筑目录的前置定义、校验及可达性 | 可立即分派 | 两条民用链及独立许可定向通过 |
| F2 | 权威开研、开工、暂停与复工 | F1 | 两条民用链已验证权威停复工、原额结算 |
| F3 | 战略目标补齐前置及 WebGL、MCP 原因显示 | F1、F2 | 本地目标与隔离已测，候选与执行一致性红项仍跟踪；[真实端点联调](../backlog/2026-12-18-ai-endpoint-mcp-integration-acceptance.md) |
| F4 | 用实际产业链跑通并迁移适用设施 | F1、F2 | [两条民用链完成本地阶段](../done/2026-12-18-industry-rail-local.md)，其余产业迁移在本卡推进 |
| F5 | 入口一致性、旧档和长局验收 | F1–F4 | 本地冷读档、状态增量与工业长局基线有证据；[跨设备房间](../backlog/2026-12-18-civic-network-device-acceptance.md)、[端点](../backlog/2026-12-18-ai-endpoint-mcp-integration-acceptance.md)与[完整长局](../backlog/2026-12-18-p9-playability-integration-acceptance.md)待验 |

## 实施与验收

### F1 科研和建筑目录的前置定义、校验及可达性

沿用现有目录和标识，区分普通科技、时代策略与实体建筑条件。必需条件必须全部满足，择一条件在目录中显式定义。执行时从权威研究记录与当前地图设施判断，返回稳定的缺项、数量、归属范围和状态。配置校验覆盖未知标识、相互依赖、时代门槛导致的不可达路线，以及基础科研缺少可开工入口。

**验收**　以 A 科研、A 建筑、C 建筑、B 科研和 B 建筑构成最小用例。分别覆盖 A 缺失、C 缺失和二者齐备。故意配置 B 科研依赖 B 建筑且 B 建筑依赖 B 科研，校验能定位该环。按各个可选开局时代与现有研究路线检查可以走到最低晋升条件。见[时代路线回归](../../../silicon-hegemony-core/tests/game/eraResearchPlans.test.js)。

### F2 权威开研、开工、暂停与复工

普通科技选题、时代策略自动换题和进度推进共用前置判定。建筑的战略派工、正式工地、扩建和施工进度走同一判定。检查发生在费用预留和实际结算之前。设施状态变化后重新判断。已完工和已结算记录保留，暂停时按现有工料规则释放闲置分配或衔接在途物资，复工继续原任务。老档保留已完成的科研和已落地工程，未完成任务按当前条件判断。上帝编辑和开局场景投放沿用已有独立权限与入口。

**验收**　前置缺失时从正常入口提交科研或建设，验证原因可见且没有扣账或提前推进。研究和施工进行中分别拆除、停用或夺走 A、C 中任意一座，进度保持且阶段显示为等待。恢复前置后继续，同一周期的进度、资源和完成回执各结算一次。

### F3 战略目标补齐前置及 WebGL、MCP 原因显示

战略目标可以登记为等待条件。本地规划按预算、区域和已有承诺安排可行的前置工事和科研，复用已有在建项目，按真正竣工推进后续目标。科研树和建筑详情展示未研究、未建成、失效及缺少哪项并提示来源。MCP 查询与界面共享己方可见的缺项和阶段。见[战略目标](../../../silicon-hegemony-core/src/game/battlefield/autonomy/autonomyGoals.js)、[现有民用科研图](../../../silicon-hegemony-WebGL/src/components/hud/civilianResearchGraph.js)及[时代科研面板](../../../silicon-hegemony-WebGL/src/components/hud/EraResearchPanel.jsx)。

**验收**　给本地 AI 下达建设 B 的战略目标，关闭外部 AI 运行。它能从最先可做的前置推进，等 A、C 实际可用，再研究 B 并开工。故意限制预算或建设区域，目标停留在正确步骤，持续地回报原因且保持任务去重。

### F4 用实际产业链跑通并迁移适用设施

首个候选链使用现有铁路与工业目录。A 科研采用「陶窑与青铜冶炼计划」，A 建筑采用冶炼厂。C 建筑采用机械零件厂，并沿用其原有解锁。用两厂同时可用作为「高压蒸汽机与干线铁路网」和该进路下机车车辆厂的实体条件，再验证其他时代的既有替代解锁。随后按科研设施和专用厂房逐项补齐声明，确保早期开局能建造生存设施并启动基础研究。见[现有时代策略条目](../../../silicon-hegemony-core/src/game/eras/eraStrategicPlans.js)及[工业建筑与解锁策略](../../../silicon-hegemony-core/src/game/industryCatalog.js)。

**验收**　用一个从早期发展到铁路工业的存档走完候选链，记录每次解锁条件与实际建设时点。至少核对一次已研究 B 但现有支撑厂被停用的情况，确认 B 建筑新开工继续等待。再核对同一建筑由既有合规替代科研解锁的路线，以及既有产线与设备配方的回归。见[产线科研依赖回归](../../../silicon-hegemony-core/tests/game/productionResearchDependency.test.js)。

### F5 入口一致性、旧档和长局验收

用可复现的样本对照玩家、本地 AI、外部战略目标入口及 MCP 查询。覆盖区域条件、建筑数量与最低等级、在建及已竣工、停用、损毁、易主、前置撤回恢复、冷启动读档与房主接管。验收以权威模拟中真实完成的研究和建筑为准，同时记录界面原因、施工工料和进度。优先复用[科研存读档回归](../../../silicon-hegemony-core/tests/game/civilianResearchPersistence.test.js)、[战略指挥契约回归](../../../silicon-hegemony-core/tests/game/autonomyGoalContracts.test.js)和[WebGL 科研界面回归](../../../silicon-hegemony-WebGL/tests/ux/civicResearchGraph.test.js)。

**通过条件**　研究和建设均会在前置失效后停住，恢复后从原位置继续。同一进度和费用只结算一次。任意可选开局至少有基础发展和合法的时代推进路线，既有研究选择仍能按目录规定使用替代条件。


### 2026-12-18 合并后民用验收

F4 新增 16 类民用产能准入矩阵；停用、残损和未完工不再参与结算，停复产账本有实际回执。既有铁路竣工闭环和其他产业迁移按不同证据计，不等同所有新科技分支均已迁移。F5 两个真实回环网络客户端已验民用操作、增量与主机接管；公网异机仍未验。

[最新证据](../../docs/reports/2026-12-18-civic-post-merge-acceptance.md)。

### 2026-12-18 P1 原料、备件与民生消耗

F4 新增可控的建材科研→采石与砖石→冶炼与机加工→公路备件入库→实际磨粮消耗，以及油井→炼制→公路燃料入库；用工和产能受实体状态与真实库存约束。Core 41/41；生产浏览器受控冷读档覆盖缺备件、粮仓加班、建成前的市政应急班三种显示。此前 16 类是产能准入分母；不是 16 类都走过自然开局的全产业科研—施工—运转，也不代表公网异机通过。见[本轮报告](../../docs/reports/2026-12-18-civic-p0-p1-warehouse-and-milling.md)。
