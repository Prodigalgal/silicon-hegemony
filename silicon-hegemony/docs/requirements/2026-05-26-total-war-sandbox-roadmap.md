# 全面战争沙盒改造路线图

## 状态

- 当前状态：Phase 3 实施中
- 创建日期：2026-05-26
- 关联任务：
  - `tasks/done/2026-05-26-total-war-sandbox-architecture.md`
  - `tasks/done/2026-05-26-total-war-sandbox-entity-foundation.md`
  - `tasks/done/2026-05-26-total-war-sandbox-mission-system.md`
  - `tasks/done/2026-05-26-total-war-sandbox-ai-command.md`
  - `tasks/done/2026-05-26-total-war-sandbox-combat-occupation.md`
  - `tasks/done/2026-05-26-total-war-sandbox-rendering-and-ux.md`
  - `tasks/done/2026-05-26-total-war-sandbox-migration.md`

## 产品定义

游戏从“地块数值战略 + 地图表现”升级为“全面战争沙盒”：

- AI 在国家/势力层做战略决策。
- 地块是容器、环境和占领空间，不再是战斗结算主体。
- 小人、载具、建筑、炮弹、无人机、施工队等实体成为战争与建设的真实执行者。
- 玩家主要观看 AI 大乱斗，也可以低频下达战略命令。
- 战争过程要可见：集结、行军、射击、建造、补给、撤退、占领都在地图上发生。

一句话目标：

```text
AI 指挥国家，实体执行战争，世界自己演化。
```

## 核心范式变化

### 旧模型

```text
Territory.army.regulars / militia -> 计算攻击力/防御力 -> operation 完成时一次性结算 -> 地图播放动画
```

### 新模型

```text
Territory 容纳真实实体 -> Mission 分配实体 -> Unit/Vehicle/Building 实时执行 -> Combat/Construction/Occupation 改变世界状态
```

地块不再保存抽象军队数值作为战斗真相。地块面板显示实体统计：

- 步兵数量
- 载具数量
- 工程单位数量
- 建筑数量
- 当前任务数量
- 控制方与占领状态

## 设计原则

1. 地块是容器，不是战斗单位。
2. 战斗由实体完成，不再由地块级兵力公式完成。
3. AI 下达战略意图，不逐帧微操小人。
4. Mission 是 AI/玩家命令与实体行为之间的中间层。
5. 实体模拟必须可降级、可裁剪、可测试，不能把全世界每个小人都做成高频 React 状态。
6. 视觉实体与规则实体需要统一 ID，但渲染 descriptor 可以独立派生。
7. 性能目标优先于实体数量幻想：优先做“看起来是全面战争”的代表性规模，再逐步扩容。
8. 迁移必须分阶段进行，避免一次性删除现有实时制导致不可玩。

## 实施记录

### 2026-05-26 Phase 0 启动

- 已将 `tasks/done/2026-05-26-total-war-sandbox-architecture.md` 移入 `tasks/done/2026-05-26-total-war-sandbox-architecture.md`。
- 已新增 `src/game/totalWarSandboxSchema.js`，冻结第一版实体、Mission、战斗事件、占领状态和 AI command intent 契约。
- `createInitialGameState()` 已接入空 `totalWarSandbox` 状态根；旧 `territory.army`、operation/job 仍保留，作为后续阶段迁移对象。
- 已新增 `tests/game/totalWarSandboxSchema.test.js`，用单元测试锁住 schema、索引和地块实体统计入口。

### 2026-05-26 Phase 0 save/load 与渲染边界

- 已新增 `normalizeTotalWarSandboxState()`，作为旧存档迁移和损坏 sandbox 索引修复入口。
- 存档保存/读取会统一补齐 `totalWarSandbox.schemaVersion`，并重新构建 entity/mission 索引。
- 已新增 `src/three/totalWarSandboxDescriptors.js`，明确 Three.js 只消费派生 descriptor，不直接消费权威实体状态。
- descriptor 第一版覆盖实体、建筑、载具和 Mission；projectile/effect descriptor 留到 Phase 3 combat event 落地时扩展。

### 2026-05-26 Phase 1 开局实体生成

- 已将 `tasks/done/2026-05-26-total-war-sandbox-entity-foundation.md` 移入 `tasks/done/2026-05-26-total-war-sandbox-entity-foundation.md`。
- 已新增 `src/game/totalWarSandboxInitialEntities.js`，让开局地块按人口、首都、旧军队数值、工业、补给、节点生成真实 `WorldEntity`。
- `createInitialGameState()` 初始化结束时会挂载带实体索引和占领状态的 `totalWarSandbox`。
- 已新增 `selectTerritoryEntitySummary()`，为地块 hover/details 后续替换旧军队数值提供 selector 入口。

### 2026-05-26 Phase 1 UI 与地图代表实体点位

- 地块 hover popover、details drawer、阵营详情中的控制地块 chip 已切换为 `totalWarSandbox` 实体 summary，不再主展示旧 `regulars/militia` 驻军数值。
- `buildTotalWarSandboxDescriptors()` 已支持使用 `localX/localY` 错开同地块实体点位，降低小人、载具、建筑重合。
- `GpuGlobeMap` 已接入轻量 `TotalWarEntityLayer`，通过批量 point geometry 显示代表化实体点位，并在拖拽/缩放 LOD 时降级隐藏。
- 这只是 Phase 5 渲染目标的第一步：当前显示的是代表点位，不包含完整小人动画、射击、施工特效和 projectile 层。
- 验证已覆盖单元、构建和 Playwright 地图 smoke：`npm test` 174 项通过，`npm run build` 通过，`playwright:world-lod`、`playwright:map`、`playwright:military-perf` 均通过。

### 2026-05-26 Phase 2 Mission 执行系统启动

- 已将 `tasks/done/2026-05-26-total-war-sandbox-mission-system.md` 移入 `tasks/done/2026-05-26-total-war-sandbox-mission-system.md`。
- 已新增 `src/game/totalWarSandboxMissionSystem.js`，把 AI/玩家的 command intent 转换为 Mission，并负责实体分配、准备、运行、完成、取消和拒绝记录。
- Mission 生命周期已扩展 `preparing`，并接入 `buildTotalWarSandboxDescriptors()` 的活动任务识别。
- `RealtimeSimulationEngine` 已新增 `submitCommandIntent()`，并在实时 tick 内推进 Mission，将任务创建、启动和完成转成 world event。
- 当前第一条可执行链路已打通：建造任务会占用工程实体，完成后生成建筑实体；移动任务会把实体迁移到目标地块并重建实体索引。
- 这仍是 Phase 2 的基础层：尚未把玩家面板、AI prompt schema 和 assault/combat 全部迁入 Mission。
- 验证已覆盖 Mission 服务、实时引擎接入和全量回归：`npm test` 180 项通过，`npm run lint` 通过，`npm run build` 通过。

### 2026-05-26 Phase 2 玩家入口桥接到 Mission

- 已新增 `playerCommandIntentAdapter`，把玩家面板的旧 action 分流为 Mission command intent 或 legacy operation。
- 玩家建造、移动、补给、侦察动作已经可以通过 `submitPlayerOperations()` 进入 Mission 系统；未迁移动作继续走旧 operation，保证迁移期仍可玩。
- 玩家 Mission 会扣 AP、尊重 `commandQueueCap`，并写入 `playerOperationFeedback.acceptedMissionIds`、decision record、world event。
- 玩家面板队列统计已把 active Mission 合并进“执行/排队”数字。
- 当前仍保留旧表单参数：MOVE/MOVE_SUPPLY 下一步要改成实体分配/自动分配 UI，AI prompt schema 也仍待迁移。
- 验证已覆盖 adapter、玩家 Mission 创建/拒绝/推进、selector 队列统计和全量回归：`npm test` 185 项通过，`npm run lint` 通过，`npm run build` 通过。

### 2026-05-26 Phase 2 玩家移动/补给实体化

- 玩家 MOVE/MOVE_SUPPLY 表单已移除旧地块军队/补给数量输入，改为自动实体分配提示。
- 玩家 MOVE/MOVE_SUPPLY 提交时会生成带 `entityPolicy: { count: 1, assignment: 'auto' }` 的 command intent，由 Mission 系统选择空闲实体执行。
- MOVE/MOVE_SUPPLY UI 校验已不再读取旧 `territory.army.regulars` / `territory.supply` 数值作为提交门槛。
- 浏览器调试快照 `render_game_to_text()` 已加入 `missionCounts`，让 smoke 和开发调试能同时观察 legacy operation 与 Mission。
- `playwright:smoke`、`playwright:action` 已更新为按 Mission 接收/完成事件验证玩家操作；其中动作 smoke 会按 `preparing -> running -> completed` 生命周期推进时间。
- 当前边界：MOVE 已能迁移实体，MOVE_SUPPLY 仍是补给实体移动基础链路，真实装载、卸载、补给消耗和前线供给要放到补给系统增强阶段。
- 验证已覆盖玩家 MOVE/MOVE_SUPPLY 校验、adapter、实时引擎、Playwright smoke 和全量回归：`npm run lint` 通过，`npm test` 189 项通过，`npm run build` 通过。

### 2026-05-26 Phase 4 AI command intent 第一版

- 已将 `tasks/done/2026-05-26-total-war-sandbox-ai-command.md` 移入 `tasks/done/2026-05-26-total-war-sandbox-ai-command.md`。
- 已新增 `aiCommandIntentAdapter`，让 AI 可以输出 `commandIntents` 创建 Mission，同时保留旧 `proposals` 兼容未迁移系统。
- `submitAiDecision()` 已接入 AI Mission 创建、AP 扣除、队列上限、decision record、missionIds 和 world event。
- AI prompt 已加入 `CommandIntentCatalog`，第一版要求优先输出 `BUILD` / `MOVE` / `SUPPLY` / `RECON`，并暂时锁定 `ASSAULT` / `DEFEND` 到战斗阶段；后续 Phase 3 已开启 `ASSAULT`。
- prompt 上下文已把地块主信息切为 `entitySummary` 和 active Mission，旧军队数值退为 `legacyArmyEstimate`，避免 AI 继续把 `regulars/militia` 当战斗真相。
- 当前边界：真实进攻、射击、死亡、占领还没接入；AI 能创建建造 Mission，MOVE/SUPPLY/RECON 具备契约和 adapter，但真实模型输出质量还需要后续 smoke。
- 验证已覆盖 adapter、prompt、AI Mission 接收/拒绝和全量回归：`npm run lint` 通过，`npm test` 194 项通过，`npm run build` 通过。

### 2026-05-26 Phase 3 `ASSAULT_TERRITORY` 实体进攻第一版

- 已将 `tasks/done/2026-05-26-total-war-sandbox-combat-occupation.md` 移入 `tasks/done/2026-05-26-total-war-sandbox-combat-occupation.md`。
- `ASSAULT` command intent 已映射到 `ASSAULT_TERRITORY` Mission，并校验己方出发地、目标存在、非己方目标和相邻关系。
- `ASSAULT_TERRITORY` 会自动分配空闲 unit/vehicle，优先坦克、装甲车、步兵和民兵；玩家 `ATTACK` 已从旧 `army_to_send` 迁移为自动实体分配。
- Mission 完成时，进攻实体进入目标地块并执行第一版确定性交火：按实体类型 profile 计算 damage/armor，更新实体 hp/state，并生成 `shot_fired`、`hit`、`entity_destroyed` 和 `occupation_changed` combat event。
- 死亡实体仍保留在 `entities.byId` 以便战报追溯，但会从 `byTerritoryId` / `byFactionId` 活动索引移除。
- 若目标守军清空，攻击方更新 `territory.owner` 和 occupation controller；若守军存活，则保留原 owner 并进入 contested occupation。
- `RealtimeSimulationEngine` 已把 combat event 转成 `worldEvents`，便于日志、热点和后续 UI 展示战斗/占领。
- AI prompt 已把 `ASSAULT` 从 combat phase 锁定项提升为 preferred command intent；旧 `ATTACK` action catalog 标为 legacy fallback。
- 当前边界：这不是完整 RTS 战斗循环，还没有连续射击 tick、射程/命中率/攻速、撤退、建筑受损专属链路和完整 battle report。
- 验证已覆盖 Mission、schema、玩家入口、AI adapter/prompt 和 realtime combat event：`npm test -- tests/game/totalWarSandboxMissionSystem.test.js tests/game/totalWarSandboxSchema.test.js tests/game/actionValidation.test.js tests/game/playerCommandIntentAdapter.test.js tests/game/aiCommandIntentAdapter.test.js tests/game/promptGenerator.test.js tests/game/realtimeSimulationEngine.test.js` 55 项通过。
- 全量验证：`npm run lint` 通过，`npm test` 202 项通过，`npm run build` 通过。

### 2026-05-26 Phase 3 运行期持续交火与基础战报

- `ASSAULT_TERRITORY` 已从“完成时一次性交火”升级为运行期持续交火：Mission 进度达到接战阈值后，会按固定间隔执行 combat tick。
- 交火 tick 使用实体 target acquisition：优先攻击敌方 unit，其次 vehicle，再压制 fortification / command center。
- 建筑目标受损会生成 `building_damaged` combat event，实体目标继续生成 `shot_fired` / `hit` / `entity_destroyed`。
- Mission `metadata.battleReport` 已汇总 shots、hits、damageDealt、damageTaken、destroyedEntityIds、damagedBuildingIds、combatEventIds、captured、contested 和 occupationProgress。
- `RealtimeSimulationEngine` 转发 combat world event 时会附带 battleReport，为后续 HUD 战报和 AI feedback 铺路。
- `COMBAT_EVENT_TYPES` 已扩展 `miss` 和 `out_of_range`，combat profile 已加入 `range`、`accuracy` 和 `fireRateMs`；战报继续记录 `misses`、`outOfRangeShots`、`cooldownSkips`、`maxRange` 与 `minDistance`。
- `ASSAULT_TERRITORY` 已新增战损撤退第一版：攻击方全部损失、实体数量低于阈值，或幸存攻击实体血量过低且守军仍在时，Mission 会进入 failed，幸存攻击实体撤回源地块，目标不被占领。
- 撤退会生成 `retreat` combat event、`mission_failed` mission event 和 world event，battleReport 记录 `retreated`、`retreatReason`、`retreatedEntityIds`、`failedAtMs`。
- `combatEvents.recent` 已可派生 `combatEffectDescriptors`，地图层第一版用短射击线和目标脉冲表现射击、命中、未中、射程外、毁伤、撤退与占领。
- HUD 全局页已新增最近实体战报摘要，`render_game_to_text()` 也暴露 `combatEventCounts` 与 `latestBattleReports`，供 Playwright 和调试读取。
- 当前边界：仍未实现逐发 projectile 物理轨迹、sprite/粒子级命中特效和完整 UI battle report。
- 验证：`npm test -- tests/game/totalWarSandboxMissionSystem.test.js tests/game/realtimeSimulationEngine.test.js` 33 项通过。

### 2026-05-26 Phase 5 实体 glyph 战场可读性第一版

- `tasks/done/2026-05-26-total-war-sandbox-rendering-and-ux.md` 已移入 `tasks/done/2026-05-26-total-war-sandbox-rendering-and-ux.md`。
- `GpuGlobeMap` 的 `TotalWarEntityLayer` 已从统一圆点升级为专用 glyph shader：兵种显示为小人轮廓，载具显示为车体/炮管轮廓，建筑显示为房屋/设施轮廓。
- 实体渲染 buffer 已接入 `categoryCode`、`stateCode` 和 `hpRatio`，用于区分类别、移动/交战/施工/瘫痪状态，以及受损低血量反馈。
- 国家聚焦地图中，旧战略屏幕图标在存在 Total War 实体时会降为小尺寸、低透明背景提示，避免遮挡小人/建筑点阵。
- `render_map_to_text()` 已新增 `totalWarEntityGlyphs`，输出 unit/vehicle/building/state/damaged 分类摘要，供 Playwright 真实页面 smoke 验证。
- `playwright:assault` 已新增地图 glyph 摘要断言，避免渲染层退化成不可读的单一圆点。

### 2026-05-26 Phase 5 Mission 行军表现契约第一版

- Mission 创建时会记录 assigned entity 的原始起点 `metadata.entityOriginsById`，移动/补给/侦察/进攻推进时按起点到目标地块线性计算当前位置，避免长任务中实体轨迹因重复插值产生漂移。
- `buildTotalWarSandboxDescriptors()` 已为执行中实体新增 `movement` 描述，包含 missionId、missionType、status、progress、fromPosition、targetPosition 和 targetTerritoryId。
- `render_map_to_text()` 的 `totalWarEntityGlyphs` 已新增 `withMission`，`playwright:assault` 会在玩家提交 ASSAULT 后验证地图上存在正在执行 Mission 的 moving 实体。
- 地图 `renderSnapshot` 签名已纳入 Total War 实体位置/状态、Mission 进度和最近 combat event，确保实体行军和战斗表现会触发地图刷新，同时继续忽略 HUD/AI 日志噪音。
- 这仍不是逐帧 sprite 动画，但已经让“实体正在执行任务并沿战线移动”成为可测试的表现契约。

### 2026-05-26 Phase 5 Mission 行军路线/进度尾迹第一版

- `buildTotalWarSandboxDescriptors()` 已新增 `marchTrailDescriptors`，按 active mission entity 派生 from/current/target 三点路径和 mission metadata。
- `GpuGlobeMap` 已新增 `TotalWarMarchTrailLayer`，通过批量 `lineSegments` 显示出发点 -> 当前点 -> 目标点的行军路线，不走 SVG/DOM 路径。
- `render_map_to_text()` 已新增 `totalWarMarchTrailCount` 与 `rendersTotalWarMarchTrails`，`playwright:assault` 会在玩家提交 ASSAULT 后验证路线尾迹出现。
- 这一步让“全面战争沙盒”的战场从点位移动进一步变成可读战线；后续仍需 sprite 行走帧、载具履带/朝向、补给车队和施工粒子。

### 2026-05-27 Phase 5 Mission 行军 ribbon-arrow 可读性第二版

- `TotalWarMarchTrailLayer` 已从细线升级为贴球面 ribbon mesh：已行进路段高亮、未行进路段压暗，当前位置显示三角箭头。
- 渲染仍保持单个批量 `BufferGeometry`，不会回退到 SVG/DOM 路径；索引根据顶点量自动使用 Uint16/Uint32，给后续大规模 Mission 留余量。
- `render_map_to_text()` 新增 `totalWarMarchTrailStyle: "ribbon-arrow"`，`playwright:assault` 会断言该样式，防止视觉层退回难以读清的细线。
- 视觉方向：这版先保证战线可读，后续可继续做流光、道路寻路、车队间隔、载具朝向和 sprite 行走帧。

## 新核心对象

### WorldEntity

真实存在于世界中的实体。

建议字段：

```text
id
type
factionId
territoryId
position
heading
state
hp
maxHp
missionId
createdAtMs
```

### Unit

小人或小队实体。

第一阶段类型：

- `infantry`
- `militia`
- `engineer`
- `recon`

### Vehicle

载具实体。

第一阶段类型：

- `armored_car`
- `tank`
- `supply_truck`
- `drone`

### Building

地块内实体建筑。

第一阶段类型：

- `house`
- `command_center`
- `barracks`
- `military_factory`
- `civilian_factory`
- `supply_depot`
- `fortification`
- `server_node`

### Mission

战略命令拆解后的执行任务。

建议字段：

```text
id
type
factionId
status
sourceTerritoryIds
targetTerritoryId
assignedEntityIds
createdBy
intentSummary
startedAtMs
progress
failureReason
```

第一阶段类型：

- `CONSTRUCT_BUILDING`
- `MUSTER_FORCE`
- `MOVE_TO_TERRITORY`
- `ASSAULT_TERRITORY`
- `SUPPLY_CONVOY`
- `REPAIR_BUILDING`
- `PATROL`
- `RECON`

### CombatEvent

实体战斗事件。

- 射击
- 命中
- 死亡
- 建筑受损
- 撤退
- 占领点变化

## 系统分层

### 1. Strategic AI Layer

职责：

- 观察势力、地块、实体、任务、敌情。
- 生成战略意图。
- 不直接控制每个实体。

输出：

```json
{
  "type": "ASSAULT_TERRITORY",
  "sourceTerritories": ["territory_a"],
  "targetTerritory": "territory_b",
  "unitPolicy": {
    "infantry": 20,
    "armor": 4,
    "support": 2
  },
  "reason": "夺取边境工业节点"
}
```

### 2. Command Validation Layer

职责：

- 校验 AI/玩家意图是否合法。
- 校验实体是否存在、是否可用、是否归属该势力。
- 校验资源、建筑、路径、战区限制。

输出：

- 接受并创建 Mission。
- 拒绝并记录结构化原因。
- 调整为可执行的降级命令。

### 3. Mission Execution Layer

职责：

- 把 Mission 变成实体行为队列。
- 分配单位。
- 规划路径。
- 处理集结、移动、施工、攻击、补给。
- 在完成、失败、取消时回写世界状态。

### 4. Entity Simulation Layer

职责：

- 实体移动。
- 射击与命中。
- 建筑施工。
- 载具寻路。
- 占领点推进。
- 死亡、撤退、受损。

### 5. Territory Occupancy Layer

职责：

- 地块归属判断。
- 地块内实体统计。
- 建筑槽与占领点。
- 地块状态从实体和建筑派生。

### 6. Rendering Layer

职责：

- 将实体和 Mission 派生为 Three.js descriptor。
- 使用 instanced mesh / billboard / sprite sheet 批量渲染。
- 远景、中景、近景分级显示。
- 拖动/缩放时自动降级。

## 迁移阶段总览

### Phase 0：架构冻结与数据契约

目标：

- 明确新数据模型。
- 画出从 AI 意图到实体执行的完整链路。
- 确定旧字段迁移策略。

交付：

- entity/mission/combat/occupancy schema 文档。
- Redux/state 存储位置方案。
- save/load 迁移方案。
- 测试矩阵。

### Phase 1：实体基础与开局生成

目标：

- 开局每个地块生成真实实体和基础建筑。
- 地块军队数值退化为实体统计。
- 地块 UI 显示实体数量。

交付：

- `entities` state。
- `buildInitialTerritoryEntities()`。
- `selectTerritoryEntitySummary()`。
- 地块 hover/details 改为实体统计。

### Phase 2：Mission 系统

目标：

- AI/玩家命令不再直接改地块军队数值。
- 命令创建 Mission，Mission 分配实体并推进状态。

交付：

- `missions` state。
- mission lifecycle。
- build/muster/move/patrol 第一批任务。
- mission 事件日志和调试输出。

### Phase 3：实体移动、射击、占领

目标：

- 小人/载具可以移动、射击、死亡。
- 攻击领土由真实实体执行。
- 地块归属由占领点或守军清空决定。

交付：

- movement system。
- combat system。
- occupation system。
- assault mission。
- 基础 battle report。

### Phase 4：AI 战略指挥接入

目标：

- AI 输出从旧 action proposal 迁移为 command intent。
- AI 可以发起建造、集结、进攻、补给、侦察。
- 系统把 AI 意图转成 Mission。

交付：

- 新 AI prompt schema。
- command intent validator。
- AI mission planner。
- 失败/拒绝反馈闭环。

### Phase 5：全面战争渲染层

目标：

- 地图上可见小人、载具、建筑、施工、射击、爆炸、补给车队。
- 世界视角性能稳定。

交付：

- instanced unit layer。
- vehicle layer。
- building layer。
- projectile/effect layer。
- LOD/visibility/quality settings。

### Phase 6：经济、生产、补给实体化

目标：

- 建筑真实生产单位/载具。
- 补给车队真实影响前线弹药/维修。
- 工厂、兵营、仓库成为可攻击目标。

交付：

- production system。
- logistics system。
- repair/resupply mission。
- building damage/disabled state。

### Phase 7：旧数值系统退场

目标：

- 移除地块级 `army.regulars/militia` 战斗真相。
- 旧 operation 改为 command intent 或 mission。
- UI、prompt、测试全部切到实体模型。

交付：

- save migration。
- 旧字段兼容读取。
- 删除或冻结旧 combat calculator。
- 完整回归。

## 里程碑排期建议

按“可持续推进”的节奏，建议每个阶段 1-3 个工作包：

| 阶段 | 名称 | 预估 | 可玩性变化 |
| --- | --- | --- | --- |
| Phase 0 | 架构冻结与数据契约 | 1-2 天 | 无直接变化 |
| Phase 1 | 开局实体与地块统计 | 3-5 天 | 地块开始显示真实小人/建筑统计 |
| Phase 2 | Mission 系统 | 4-6 天 | 命令开始变成执行过程 |
| Phase 3 | 移动/射击/占领 | 7-12 天 | 核心战争沙盒出现 |
| Phase 4 | AI 指挥接入 | 5-8 天 | AI 真正指挥实体 |
| Phase 5 | 渲染层强化 | 5-10 天 | 地图看起来像活战场 |
| Phase 6 | 生产/补给实体化 | 7-12 天 | 后方与前线联动 |
| Phase 7 | 旧系统退场 | 4-8 天 | 玩法模型统一 |

## 第一可玩版本范围

第一可玩版本建议只做到：

1. 每个地块有实体。
2. 地块显示实体统计。
3. AI 能下达建造任务。
4. AI 能下达集结任务。
5. AI 能下达进攻任务。
6. 实体能移动、射击、死亡。
7. 地块能被占领。
8. 地图上能看到小人/载具/建筑。

不要在第一版追求：

- 复杂弹道。
- 完整道路网。
- 多层建筑进出。
- 海陆空完整军种。
- 精细弹药/燃油系统。
- 城市内部复杂寻路。

## 技术风险

### 性能风险

- 实体数量过多会压垮 React/Redux 和 Three buffer 更新。
- 高频 combat event 不能全部进入日志或 Redux。
- 需要分离权威 state、模拟 transient state、渲染 descriptor。

缓解：

- 实体逻辑 tick 低频化。
- 渲染 descriptor 批量更新。
- 远景只显示聚合代表。
- 每个地块实体数量有上限或代表化策略。

### AI 风险

- AI 输出如果太自由，会产生不可执行命令。
- AI 若直接指定实体 ID，prompt 会膨胀且脆弱。

缓解：

- AI 只输出 command intent。
- 系统负责实体选择。
- validator 提供拒绝原因和可选修正。

### 迁移风险

- 当前大量 UI、prompt、测试依赖 `army.regulars/militia`。
- 直接删除会导致大面积不可用。

缓解：

- 先新增 entity summary selector。
- UI 从 army 数值改读 summary。
- 旧字段只做兼容派生，最后再移除。

## 验收总标准

- AI 能持续下达实体任务。
- 地图能可视化任务执行过程。
- 战斗结果由实体状态决定，不再由地块兵力公式决定。
- 地块面板不再展示抽象军队数值，改展示实体统计。
- 长时间运行不会因实体/事件增长导致明显卡顿。
- 存档/读档能恢复实体、Mission、建筑状态。
- Playwright 能验证建造、集结、进攻、占领主链路。

## 当前验证快照

- 2026-05-26 Phase 3 运行期持续交火第一版：`npm test -- tests/game/totalWarSandboxMissionSystem.test.js tests/game/realtimeSimulationEngine.test.js`，33 项通过。
- 2026-05-26 Phase 3 运行期持续交火第一版：`npm run lint`、`npm test`（203 项通过）、`npm run build` 通过。
- 2026-05-26 Phase 3 浏览器验证：`npm run playwright:action` 通过；`BASE_URL=http://127.0.0.1:5176/silicon-hegemony npm run playwright:assault` 通过，真实 UI 可提交 ASSAULT 并观察 combat battleReport 与占领/争夺事件。
- 2026-05-26 Phase 3 射程/命中/攻速第一版：`npm test -- tests/game/totalWarSandboxMissionSystem.test.js`，11 项通过；`npm test -- tests/game/realtimeSimulationEngine.test.js`，25 项通过。
- 2026-05-26 Phase 3 射程/命中/攻速第一版：`npm run lint`、`npm test`（206 项通过）、`npm run build`、`BASE_URL=http://127.0.0.1:5176/silicon-hegemony npm run playwright:assault` 通过。
- 2026-05-26 Phase 3 战损撤退第一版：`npm test -- tests/game/totalWarSandboxMissionSystem.test.js tests/game/realtimeSimulationEngine.test.js`，38 项通过。
- 2026-05-26 Phase 3 战损撤退第一版：`npm run lint`、`npm test`（208 项通过）通过。
- 2026-05-26 Phase 3 战损撤退第一版：`npm run build`、`BASE_URL=http://127.0.0.1:5176/silicon-hegemony npm run playwright:assault` 通过，正常玩家进攻/占领主链路未回退。
- 2026-05-26 Phase 3 combat effect / HUD 战报第一版：`npm test -- tests/three/totalWarSandboxDescriptors.test.js tests/store/hudSnapshotSelectors.test.js`，12 项通过。
- 2026-05-26 Phase 3 combat effect / HUD 战报第一版：`npm run lint`、`npm test`（211 项通过）、`npm run build`、`BASE_URL=http://127.0.0.1:5176/silicon-hegemony npm run playwright:assault` 通过，真实页面可观察 combat effect 计数和最近实体战报。
- 2026-05-26 Phase 5 实体 glyph 战场可读性第一版：`npm test -- tests/three/totalWarSandboxDescriptors.test.js`，5 项通过。
- 2026-05-26 Phase 5 实体 glyph 战场可读性第一版：`npm run lint`、`npm test`（211 项通过）、`npm run build`、`BASE_URL=http://127.0.0.1:5176/silicon-hegemony npm run playwright:assault` 通过，真实页面验证 glyph 摘要和玩家进攻链路未回退；已查看 `.codex/total-war-glyph-map-crop.png`，确认实体点阵可见且旧战略图标已降级。
- 2026-05-26 Phase 5 Mission 行军表现契约第一版：`npm test -- tests/game/totalWarSandboxMissionSystem.test.js tests/three/totalWarSandboxDescriptors.test.js`，17 项通过。
- 2026-05-26 Phase 5 Mission 行军表现契约第一版：`npm test -- tests/store/renderSnapshotSelectors.test.js tests/game/totalWarSandboxMissionSystem.test.js tests/three/totalWarSandboxDescriptors.test.js`，22 项通过；`npm run lint`、`npm test`（211 项通过）、`npm run build`、`BASE_URL=http://127.0.0.1:5176/silicon-hegemony npm run playwright:assault` 通过，真实页面验证提交 ASSAULT 后地图可见 `withMission` / `moving` 实体。
- 2026-05-26 Phase 5 Mission 行军路线/进度尾迹第一版：`npm test -- tests/three/totalWarSandboxDescriptors.test.js` 5 项通过；`npm run lint`、`npm test`（212 项通过）、`npm run build`、`ASSAULT_SMOKE_SCREENSHOT_PATH=.codex/total-war-march-trail.png BASE_URL=http://127.0.0.1:5176/silicon-hegemony npm run playwright:assault` 通过；已查看 `.codex/total-war-march-trail.png`，行军线存在但偏细，后续建议升级为屏幕空间宽线/箭头/流光。
- 2026-05-27 Phase 5 Mission 行军 ribbon-arrow 可读性第二版：`npm run lint`、`npm test -- tests/three/totalWarSandboxDescriptors.test.js`（5 项通过）、`npm run build`、`ASSAULT_SMOKE_SCREENSHOT_PATH=.codex/total-war-march-ribbon.png BASE_URL=http://127.0.0.1:5176/silicon-hegemony npm run playwright:assault` 通过；已查看 `.codex/total-war-march-ribbon.png`，路线宽带和当前箭头清晰可读。

## 推荐实施顺序

1. 先做 Phase 0，冻结 schema 和边界。
2. Phase 1 让世界“有实体”，但实体暂不改变规则。
3. Phase 2 让命令“变成任务”。
4. Phase 3 让任务“真的能战斗和占领”。
5. Phase 4 再让 AI 接管新命令。
6. Phase 5 补表现和可读性。
7. Phase 6 深化生产补给。
8. Phase 7 清理旧数值系统。
