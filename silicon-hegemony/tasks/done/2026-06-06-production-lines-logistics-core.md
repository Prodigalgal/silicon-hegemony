# P3 生产线与后勤核心第一刀

- 状态：done（生产线与后勤第一刀；原后续边界保留，未重跑联调）
- 创建日期：2026-06-06
- 父任务：`tasks/in-progress/2026-06-06-grand-fusion-sandbox-strategy-parent.md`
- 关联 GDD：`docs/gdd/2026-06-06-grand-fusion-sandbox-strategy-gdd.md`
- 关联需求：`docs/requirements/2026-06-06-grand-fusion-sandbox-strategy-requirements.md`

## 目标

把“现代经济资源”从展示型库存推进为可解释的生产系统：城市产业会派生生产线，生产线消耗电力、燃料、工业材料、芯片等输入并产出食物、电力、弹药、芯片、算力等资源；输入不足时形成可见瓶颈。

## 本轮范围

- [x] 新增生产线目录。
- [x] 新增 settlement 生产线运行时汇总。
- [x] 生产线产出接入 economy tick。
- [x] 生产线输入需求接入 economy demand。
- [x] 生产线瓶颈进入 settlement/faction/economy summary。
- [x] 科技 modifier 接入生产线效率和基础需求。
- [x] 地块详情展示生产线与效率。
- [x] 单元测试覆盖生产、瓶颈和科技 modifier。
- [x] P3.7 第一版：`SUPPLY_CONVOY` 补给车队完成时执行弹药装载、运输、卸载，并把目标城市库存接入后续防空补弹。
- [x] P3.8.1 第一版：无 LLM / local rules 模式下，planner 可根据弹药短缺和防空缺弹主动创建 `SUPPLY` intent。
- [x] P3.8.2 第一版：planner 可根据燃料短缺主动创建 `SUPPLY fuel` intent，载具移动/补给/进攻 Mission 会读取源地燃料短缺并延长默认时长。
- [x] P3.6.1 第一版：战略防空/拦截会读取防守方电力短缺并降低最终拦截效率。
- [x] P3.8.3 第一版：planner 可根据电力短缺主动创建 `SUPPLY power` intent，并通过 `SUPPLY_CONVOY` 完成 settlement 库存级电力转运。
- [x] P3.6.2 第一版：跨地块 `radar_network` 预警质量会读取雷达源地块 `power` shortage，并作为 `radarPowerQuality.modifier` 降低最终拦截概率。
- [x] P3.6.3 第一版：AI 调度读取 faction `power/compute` shortage 与数据中心 `power` bottleneck，按 `aiComputeReadiness.extraDelayMs` 延后 ready。
- [x] P3.4 第一版：`ASSAULT_TERRITORY` 读取进攻源地 `ammunition` shortage，通过 `ammunitionReadiness.damageModifier` 降低攻击方伤害。
- [x] P3.5 第一版：`ASSAULT_TERRITORY` 读取进攻源地 `fuel` shortage，通过 `fuelReadiness.sortieModifier` 降低装甲/载具攻击方火力。
- [x] P3.2 第一版：玩家可直接调整城市生产线取向，支持 `balanced`、`war_supply`、`logistics_fuel`、`digital_compute`、`civilian_relief` 预设。
- [x] P3.3 第一版：生产线取向由 economy tick 应用并生成 `production_focus_applied` economy event，再桥接为 economy world event。

## 当前实现

- `src/game/productionLineCatalog.js`
  - 食品加工
  - 电网
  - 燃料炼制
  - 材料工厂
  - 弹药工坊
  - 医疗补给
  - 芯片产线
  - 数据中心
- `src/game/productionLineSystem.js`
  - 从 settlement industry、territory factories、supply depots、server node 和 capital bonus 派生槽位。
  - 读取 settlement `productionLineFocus`，按预设权重重排各生产线槽位，并通过 `baseTotal / weightedTotal` 归一，保证玩家调整只改变结构、不凭空增加总产能。
  - 根据 stockpile 输入满足度计算效率。
  - 记录 line bottlenecks 和 bottlenecksByResource。
  - 读取科技 modifier：`powerProduction`、`chipProduction`、`computeProduction`、`ammunitionEfficiency`。
- `src/game/productionFocusSystem.js`
  - 定义生产线取向预设和 line-type 权重：均衡、战时供给、能源物流、数字算力、民生救援。
  - 保留旧别名 `military/civilian/logistics/technology/power` 到新预设的兼容归一化。
- `src/game/totalWarSandboxSchema.js`
  - `createSettlement()` 会规范化并保留 `productionLineFocus`，作为玩家生产取向的持久 truth source。
  - `createEmptyTotalWarSandboxState()` / `normalizeTotalWarSandboxState()` 会保留 `supplyLogistics` 根，旧存档会补齐后勤 recent event 列表和 last tick 时间。
- `src/game/economyResourceSystem.js`
  - economy tick 使用生产线产出作为生产来源。
  - production line input demand 进入资源消费。
  - `summarizeEconomyState()` 输出生产线总数、槽位和瓶颈。
  - `transferSettlementResources()` 作为 settlement 库存转运入口，当前支持补给车队转运 catalog 内合法资源，已覆盖 `ammunition`、`fuel` 和 `power`。
  - 在 `productionLines.focus.signature` 变化时记录 `production_focus_applied`，默认 balanced 首 tick 不刷噪音事件。
- `src/game/totalWarSandboxMissionSystem.js`
  - `SUPPLY_CONVOY` Mission metadata 会记录 `cargoManifest`。
  - 车队到达目标地块后按源/目标 settlement faction 校验，按 `cargoManifest.resourceType` 转运弹药、燃料或电力并写 `cargoReport`。
  - 转运成功/失败会追加 `supply_cargo_transferred` / `supply_cargo_unavailable` mission event。
  - 默认 `MOVE_TO_TERRITORY` / `SUPPLY_CONVOY` / `ASSAULT_TERRITORY` 如果分配到车辆实体，会读取源 settlement 的 `fuel` shortage，并把 `logisticsModifiers.fuel.durationMultiplier` 写入 mission metadata；显式 `durationMs` 仍作为测试/调试 override。
  - `ASSAULT_TERRITORY` running/completion 交火会读取 Mission 源地 settlement/economy 的 `ammunition` shortage，写入 `battleReport.ammunitionReadiness` 和 combat event；当前只降低攻击方命中后的伤害，不减少射击次数，也不读取目标地弹药短缺。
  - `ASSAULT_TERRITORY` running/completion 交火会读取 Mission 源地 settlement/economy 的 `fuel` shortage，若攻击方射手是 vehicle，则把 `fuelReadiness.sortieModifier` 乘入伤害修正；纯步兵不受燃料短缺火力惩罚影响，目标地 fuel shortage 不影响攻击方。
  - `STRATEGIC_STRIKE` 拦截结算会读取参与防空阵地所在 settlement 的 `power` shortage，通过 `powerReadiness.modifier` 降低最终 `interceptChance`，并写入 battle report / combat event。
  - 跨地块 `radar_network` 的雷达源地块 `power` shortage 会生成 `radarPowerQuality`，作为额外质量 modifier 乘入最终 `interceptChance`。
- `src/game/strategicCoverage.js`
  - 新增 `buildStrategicInterceptionPowerReadiness()`，统一 Mission 结算与诊断候选的电力短缺拦截效率修正。
  - 新增 `buildStrategicRadarPowerQuality()`，读取 radar source territory 的 `power` shortage，降低预警质量但不改变 radar coverage 半径或 `radar_network` 授权布尔。
- `src/engine/RealtimeSimulationEngine.js`
  - 补给 cargo event 会转为 `logistics` world event，玩家侧事件流可追踪车队是否真的卸货。
  - 30s supply logistics tick 已接入主循环：空闲补给车会从所在 settlement 装载弹药，载有弹药时会给同地块缺弹且冷却结束的防空阵地卸载，并写入 `supply_truck_loaded` / `supply_truck_unloaded` 后勤事件。
  - AI eligibility 会读取 `buildAiComputeEligibility()`：基础 `cooldownUntilMs` 到点后，若 faction 电力/算力短缺或数据中心电力瓶颈严重，会派生 `effectiveEligibleAtMs` 并延后进入 `ready`。
  - 玩家 `ADJUST_PRODUCTION_FOCUS` 作为 direct action 写入 settlement `productionLineFocus`，不走 Mission，不依赖 AI、工程单位或行动队列。
  - `production_focus_applied` economy event 会桥接成 economy world event，表示模拟 tick 已真正应用该取向。
- `src/game/aiComputeReadiness.js`
  - 新增 AI compute readiness helper，读取 `totalWarSandbox.economy.byFactionId[factionId].shortages.power/compute.maxSeverity` 和 settlement `productionLines.lines[type=data_center]` 的 `power` bottleneck。
  - 输出 `modifier`、`extraDelayMs`、`effectiveEligibleAtMs`、`sourceSettlementIds` 等诊断字段；当前最大额外延迟 12 秒，最低吞吐 modifier 0.35。
- `src/game/localCommandPlanner.js`
  - 本地规则优先检查弹药短缺、防空拦截弹缺口、燃料短缺、电力短缺和可用补给车，生成 `COMMAND_INTENT_TYPES.SUPPLY`。
  - 同目标/同资源 active `SUPPLY_CONVOY` 会被去重。
  - 近一个 economy tick 内已有同目标 `cargoReport` 的补给，会先 cooldown，避免短缺摘要刷新前重复派车。
- `src/services/GameLoopController.js`
  - `render_game_to_text()` 暴露 `cargoManifest` / `cargoReport`，便于浏览器 smoke 追踪真实卸货结果。
  - `render_game_to_text()` 暴露 `supplyLogisticsSummary` / `latestSupplyLogisticsEvents`，便于浏览器 smoke 直接追踪补给车装弹/卸弹 tick。
  - `render_game_to_text()` 暴露 mission / recent combat event 的 `radarPowerQuality`，便于 Playwright 验证 radar power quality 与真实结算一致。
  - `render_game_to_text()` 暴露 `aiStates[].aiComputeReadiness`；新增 `injectAiComputePowerShortageForTest()` 测试钩子和 `__siliconHegemonySuspendAiSchedulerForTest` 旗标，用于 smoke 精准验证 scheduler delay。
  - `render_game_to_text()` 暴露 mission / recent combat event / latest battle report 的 `ammunitionReadiness`；新增 `injectAssaultAmmunitionShortageForTest()` 测试钩子，用于真实浏览器局内稳定制造源地缺弹突击。
  - `render_game_to_text()` 暴露 mission / recent combat event / latest battle report 的 `fuelReadiness`；缺油 assault smoke 会在测试场景中补一个专用坦克，稳定验证装甲出勤惩罚。
  - `render_game_to_text()` 暴露 `latestLogisticsEvents`，避免 logistics cargo event 被大量 economy shortage event 挤出最近事件观察窗口。
  - `render_game_to_text()` 暴露 `settlementProductionFocuses` 和 `latestEconomyEvents`，用于 smoke 追踪玩家生产取向提交、经济应用事件和 world event。
  - `window.requestLocalRuleDecisionForTest()` 可在无 LLM 配置下走 `createFallbackDecision() -> submitAiDecision()` 的真实 Redux/engine 链路，并支持 `supply-shortage`、`fuel-shortage`、`power-shortage` 场景。
- `src/services/gameLoopTestScenarios.js`
  - 拆出 `buildAssaultDiagnosticCandidates()` 和 `prepareAssaultAmmunitionShortageScenarioForTest()` 纯场景 helper，供 `GameLoopController` 与 Node 测试共用；缺油场景会按需注入测试专用坦克，避免初始局没有装甲单位导致 smoke 漂移。
- `scripts/playwright-ai-compute-readiness-smoke.mjs`
  - V3 真实浏览器局内注入 AI compute power shortage，断言基础 cooldown 到点后仍 `idle`，额外 delay 后才进入 `ready`。
- `scripts/playwright-assault-smoke.mjs`
  - 真实页面提交玩家 `ASSAULT` 前注入源地 `ammunition + fuel` shortage，断言地图行军/交火层仍正常，并确认 `battleReport.ammunitionReadiness.applies=true`、`battleReport.fuelReadiness.applies=true`、`sortieModifier<1`。
- `scripts/playwright-production-focus-smoke.mjs`
  - 真实页面通过玩家 direct action 提交 `ADJUST_PRODUCTION_FOCUS war_supply`，推进 economy tick 后断言 settlement focus、production summary 和 economy world event 均可观测。
- `scripts/playwright-local-rule-supply-smoke.mjs`
  - 德国国家开局、V3 地图、LLM 全关，依次构造缺弹、缺燃料和缺电 planner 场景并断言本地规则创建 `SUPPLY_CONVOY`、完成多资源 cargo transfer 和 logistics world event。
  - 继续推进 30s supply tick，断言 V3 debug 中出现 `supply_logistics_event` work pulse，证明补给车装弹/卸弹已经进入地图像素反馈。
- `src/components/GameMap.jsx`
  - 地块详情展示前 4 条生产线，显示槽位和效率，瓶颈以 warning tone 呈现。

## 待办

- [x] P3.2：生产线调整 UI，让玩家在民用/军工/电力/数据/芯片产能之间做取舍。
- [x] P3.3：生产线调整生成 economy event。
- [x] P3.4：弹药不足降低进攻 Mission 输出或延迟。
- [x] P3.5：燃料不足降低载具移动或装甲出勤。
- [ ] P3.6：电力不足降低数据中心、防空和导弹预警能力。
  - [x] P3.6.1：防空拦截效率读取防守方 `power` shortage。
  - [x] P3.6.2：跨地块 `radar_network` 预警质量读取雷达源地块 `power` shortage。
  - [x] P3.6.3：数据中心算力/AI 调度读取 `power` shortage。
- [x] P3.7：补给车队升级为装载、运输、卸载第一版。
  - [x] P3.7.1：补给车装弹/卸弹后勤 tick 接入主循环和 V3 visual work pulse。
- [x] P3.8：本地规则 planner 读取生产线瓶颈并主动补电、补燃料、补弹药第一版。
  - [x] P3.8.1：主动补弹药，并覆盖防空缺弹城市。
  - [x] P3.8.2：主动补燃料，并让载具移动/补给/进攻 Mission 默认时长读取燃料瓶颈。
  - [x] P3.8.3：主动补电第一版；防空读取电力瓶颈已归入 P3.6.1，雷达质量和数据中心算力继续归 P3.6.2 / P3.6.3。

## 验收

- [x] `npm test -- tests/game/productionLineSystem.test.js tests/game/economyResourceSystem.test.js tests/game/technologySystem.test.js tests/game/realtimeSimulationEngine.test.js tests/store/renderSnapshotSelectors.test.js`
- [x] `npm test`，255 项通过
- [x] `npm run lint`
- [x] `npm run build`
- [x] `npm test -- tests/game/economyResourceSystem.test.js tests/game/totalWarSandboxMissionSystem.test.js tests/game/realtimeSimulationEngine.test.js tests/game/playerCommandIntentAdapter.test.js tests/game/aiCommandIntentAdapter.test.js`，77 项通过
- [x] `npm test -- tests/game/productionLineSystem.test.js tests/store/renderSnapshotSelectors.test.js tests/services/gameLoopController.test.js`，14 项通过
- [x] 5197 production server：`BASE_URL=http://127.0.0.1:5197/silicon-hegemony npm run playwright:map-v3-entity-movement`
- [x] 5197 production server：`BASE_URL=http://127.0.0.1:5197/silicon-hegemony npm run playwright:map-v3-missile-intercept`
- [x] `npm test -- tests/game/localCommandPlanner.test.js tests/services/AIServiceController.test.js tests/game/realtimeSimulationEngine.test.js tests/game/economyResourceSystem.test.js tests/game/totalWarSandboxMissionSystem.test.js`，79 项通过
- [x] `npm run lint`
- [x] `npm run build`
- [x] `npm test -- tests/game/localCommandPlanner.test.js tests/game/totalWarSandboxMissionSystem.test.js tests/services/AIServiceController.test.js tests/game/realtimeSimulationEngine.test.js tests/game/economyResourceSystem.test.js`，83 项通过
- [x] `npm run lint`
- [x] `npm run build`
- [x] 5174 production server：`npm run playwright:local-rule-supply`，真实浏览器验证本地规则 `SUPPLY ammunition/fuel` -> `SUPPLY_CONVOY` -> `cargoReport.ok`
- [x] `npm test -- tests/game/strategicWeaponCatalog.test.js tests/game/totalWarSandboxMissionSystem.test.js tests/game/economyResourceSystem.test.js tests/services/gameLoopController.test.js tests/services/AIServiceController.test.js tests/game/realtimeSimulationEngine.test.js tests/game/localCommandPlanner.test.js`，97 项通过
- [x] 5174 production server：`npm run playwright:map-v3-missile-intercept`，真实浏览器验证 `powerReadiness.modifier=0.45`、`interceptChance=0.324`、导弹拦截、雷达授权、防空 attack pulse 和补弹闭环
- [x] `node --check src/game/localCommandPlanner.js`、`node --check src/services/GameLoopController.js`、`node --check scripts/playwright-local-rule-supply-smoke.mjs`
- [x] `npm test -- tests/game/localCommandPlanner.test.js tests/game/totalWarSandboxMissionSystem.test.js tests/game/economyResourceSystem.test.js tests/services/gameLoopController.test.js`，53 项通过
- [x] `npm run lint`
- [x] `npm run build`
- [x] 5174 production server：`npm run playwright:local-rule-supply`，真实浏览器验证本地规则 `SUPPLY ammunition/fuel/power` -> `SUPPLY_CONVOY` -> `cargoReport.ok`，三种资源均转运 8
- [x] `node --check src/game/strategicCoverage.js`、`node --check src/game/totalWarSandboxMissionSystem.js`、`node --check src/services/gameDiagnostics.js`、`node --check src/services/GameLoopController.js`、`node --check scripts/playwright-map-v3-missile-intercept-smoke.mjs`
- [x] `npm test -- tests/game/strategicWeaponCatalog.test.js tests/game/totalWarSandboxMissionSystem.test.js tests/services/gameLoopController.test.js`，42 项通过
- [x] `npm test -- tests/game/strategicWeaponCatalog.test.js tests/game/totalWarSandboxMissionSystem.test.js tests/game/economyResourceSystem.test.js tests/game/realtimeSimulationEngine.test.js tests/services/gameLoopController.test.js tests/services/AIServiceController.test.js tests/game/localCommandPlanner.test.js`，103 项通过
- [x] `npm run lint`
- [x] `npm run build`
- [x] 5174 production server：`npm run playwright:map-v3-missile-intercept`，真实浏览器验证 `radarPowerQuality.modifier=0.55`、`interceptChance=0.178`、候选/战报/combat event 均记录 radar power quality
- [x] `node --check src/game/aiComputeReadiness.js`、`node --check src/engine/RealtimeSimulationEngine.js`、`node --check src/services/GameLoopController.js`、`node --check src/services/saveGameStorage.js`、`node --check scripts/playwright-ai-compute-readiness-smoke.mjs`
- [x] `npm test -- tests/game/aiComputeReadiness.test.js tests/game/realtimeSimulationEngine.test.js tests/services/gameLoopController.test.js tests/services/AIServiceController.test.js tests/services/saveGameStorage.test.js`，52 项通过
- [x] `npm test`，329 项通过
- [x] `npm run lint`
- [x] `npm run build`
- [x] 5174 production server：`npm run playwright:ai-compute-readiness`，真实浏览器验证 AI `cooldownUntilMs=1000` 时因 `extraDelayMs=12000` 保持 `idle`，到 `effectiveEligibleAtMs=13000` 后进入 `ready`
- [x] `node --check src/game/totalWarSandboxMissionSystem.js`、`src/services/GameLoopController.js`、`src/services/gameLoopTestScenarios.js`、`scripts/playwright-assault-smoke.mjs`
- [x] `npm test -- tests/services/gameLoopController.test.js tests/game/totalWarSandboxMissionSystem.test.js tests/game/economyResourceSystem.test.js`，45 项通过
- [x] `npm test`，332 项通过
- [x] `npm run lint`
- [x] `npm run build`
- [x] 5174 production server：`npm run playwright:assault`，真实浏览器验证源地 `ammunition` shortage 使 ASSAULT `ammunitionReadiness.damageModifier<1`，并保持地图行军、交火和单 canvas 正常
- [x] 浏览器 smoke：`BASE_URL=http://127.0.0.1:5183/silicon-hegemony npm run playwright:smoke`
- [x] 浏览器手动验证：默认本地局 `render_game_to_text().economySummary.productionLineCount=141`、`productionLineSlots=133.56`、`canvasCount=1`、`gameStatus=realtime_running`
- [x] `node --check src/game/productionFocusSystem.js`、`src/game/productionLineSystem.js`、`src/game/economyResourceSystem.js`、`src/game/totalWarSandboxSchema.js`、`src/engine/RealtimeSimulationEngine.js`
- [x] `node --check scripts/playwright-production-focus-smoke.mjs`
- [x] `node --experimental-specifier-resolution=node --test tests/game/productionLineSystem.test.js tests/game/economyResourceSystem.test.js tests/game/actionValidation.test.js tests/game/playerCommandIntentAdapter.test.js tests/game/totalWarSandboxSchema.test.js tests/game/realtimeSimulationEngine.test.js tests/game/playerActionCatalog.test.js`，77 项通过
- [x] `npm test`，337 项通过
- [x] `npm run lint`
- [x] `npm run build`
- [x] 5175 dev server：`BASE_URL=http://127.0.0.1:5175/silicon-hegemony npm run playwright:production-focus`，真实浏览器验证 `war_supply` direct action、economy tick 应用和 economy world event
- [x] `node --check src/game/totalWarSandboxMissionSystem.js src/services/GameLoopController.js src/services/gameLoopTestScenarios.js scripts/playwright-assault-smoke.mjs`
- [x] `node --experimental-specifier-resolution=node --test tests/game/totalWarSandboxMissionSystem.test.js tests/game/realtimeSimulationEngine.test.js`，71 项通过
- [x] `npm test`，341 项通过
- [x] `npm run lint`
- [x] `npm run build`
- [x] 5175 dev server：`MAP_RUNTIME=v3 ASSAULT_SMOKE_SCREENSHOT_PATH=.codex/total-war-v3-fuel-readiness-assault.png BASE_URL=http://127.0.0.1:5175/silicon-hegemony npm run playwright:assault`，真实浏览器验证 `ammunitionReadiness` 与 `fuelReadiness.sortieModifier<1`，路线 `Niedersachsen, Germany -> Bremen, Germany`，`canvas=1`
- [x] `node --check src/engine/RealtimeSimulationEngine.js src/three/totalWarSandboxDescriptors.js src/map-v3/WorldMapV3Runtime.js src/store/renderSnapshotSelectors.js src/services/GameLoopController.js src/game/totalWarSandboxSchema.js scripts/playwright-local-rule-supply-smoke.mjs tests/game/realtimeSimulationEngine.test.js tests/game/totalWarSandboxSchema.test.js`
- [x] `npm test -- tests/game/realtimeSimulationEngine.test.js tests/game/totalWarSandboxSchema.test.js tests/three/totalWarSandboxDescriptors.test.js tests/map-v3/worldMapV3Runtime.test.js tests/store/renderSnapshotSelectors.test.js tests/game/economyResourceSystem.test.js tests/game/totalWarSandboxMissionSystem.test.js`，138 项通过
- [x] `npm run lint`
- [x] `$env:NEXT_PUBLIC_MAP_RUNTIME='v3'; npm run build`
- [x] 5215 production server：`BASE_URL=http://127.0.0.1:5215/silicon-hegemony npm run playwright:local-rule-supply`，真实浏览器验证 `SUPPLY ammunition/fuel/power` cargo transfer 后，30s supply logistics tick 产生 `supply_truck_loaded`，V3 输出 `supplyLogisticsPulses=8` 和 `supply_logistics_event` work sample

2026-12-17 复核：以下是原切片的技术边界，不是现版功能清单。现版已有[道路仓库入口](../../../silicon-hegemony-core/src/game/battlefield/logistics/roadCargoWarehouses.js)和[民用实体货物交接](../../../silicon-hegemony-WebGL/docs/civic-autonomy.md)。仍保留跨工地/仓点的多站配送调度、可操作的配送总览，以及电力供给不是普通仓储货运的规则缺口。与 P1 共同排期。

## 2026-12-17 城镇配送

已修复库存目标之间互相屏蔽：一个药品目标不会阻止同城自动补粮。缺粮早于现有货物的到达时间时，且没有同一中转链在进行，允许最多补发一批明显更快的运输；仍以运输、货量预算、仓容与到货结算约束。调度按优先级及同级最近发车时间选择。己方城镇可查看真实出发仓、在途货物、到达估时及等待仓容，未抵达货物不并进库存。三项定向回归通过。首版另外补齐一车两站、同一笔原仓扣款与分别收货，和同阵营有效邻接节点的限额输电、电损、断开条件。工厂可单独正常/优先/停产，核算不会超出生产周期实际产出。

## 结项证据（现行沙盘民用首版）

- 同一实体货车先送 9、再送 6，途中冷读档成功接续，原仓只扣 15，双收货端分别入账。预计第二站货物不会提前并入实库存。当前车次每单最多两站，未包括任意多站优化。
- 有效同阵营相邻城镇可通过已解锁的区域电网供电。可分配余电、线路容量和线路损耗各自结算，城镇失效或易手则断开；接到的电力计入厂级投入计算，不当作公路货物运输。
- 原首版已勾选条目保留历史时间与证据。未重跑多人/外部端点联调，未实施原旧记录范围内进一步的作战或武器功能。

## 原首版历史边界

- 玩家当前通过预设调整生产线结构，还不是逐产线滑杆、逐工厂实体排班或区域级生产计划。
- 生产线库存消耗是 tick 汇总模型，不是逐工厂实体模拟。
- Mission 当前读取弹药短缺并降低进攻方 ASSAULT 伤害，读取燃料短缺并延长载具移动/补给/进攻默认时长，同时对 ASSAULT 攻击方 vehicle 火力套用 `fuelReadiness.sortieModifier`；电力短缺会降低战略防空拦截效率、跨地块 `radar_network` 预警质量，并延后 AI scheduler ready。当前不改变射击次数、弹药/燃料库存消耗、coverage 半径、建筑启停、雷达授权布尔、生产线效率公式、LLM prompt schema 或 proposal 准入语义。
- 补给车第一版包含 `SUPPLY_CONVOY` settlement 库存级转运，以及 30s 后勤 tick 的补给车弹药装载/卸载；仍不含道路路线、中途 cargo 实体、拦截/抢劫、多资源 UI 或多站点配送优化。
- P3.8 当前完成弹药/燃料/电力主动补给第一版；多资源配送 UI、车辆油耗、道路/前线仓库、玩家可视化调度表仍未接入。
- 主动补电当前是 settlement storage 级 `power` cargo transfer，不是电网潮流、道路电力配送、储能或停电恢复模拟。
