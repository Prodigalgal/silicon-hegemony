# 全面战争沙盒 Phase 3：实体移动、射击与占领

## 状态

- 状态：done（原阶段完成）
- 2026-12-17 复核：Phase 3 原计划的 6 项切片已完成，原文有单测和浏览器记录；只归档首版范围。
- 创建日期：2026-05-26
- 优先级：P0
- 关联需求：`docs/requirements/2026-05-26-total-war-sandbox-roadmap.md`

## 背景

全面战争沙盒的核心是小人和载具真实战斗。攻击不能再只通过地块攻击力/防御力公式一次性结算，而要由实体移动、射击、受损、死亡和占领共同决定。

## 目标

- 实体可以跨地块移动。
- 实体进入射程后自动射击。
- 实体可以受伤、死亡、撤退。
- 建筑可以受损或被占领。
- 地块归属由占领点或守军状态决定。

## 计划

1. 新增 movement system：
   - 地块内移动。
   - 相邻地块跨边界移动。（第一版已由 Mission progress 插值与完成落点覆盖）
   - 简化路径规划。
2. 新增 combat stats：
   - hp（已在实体 schema 持久化）
   - range（已完成系统侧 profile 第一版）
   - damage（第一版使用系统侧 profile）
   - fireRate（已完成系统侧 profile 第一版）
   - accuracy（已完成系统侧 profile 第一版）
   - armor（第一版使用系统侧 profile）
   - moveSpeed
3. 新增 target acquisition：
   - 优先攻击附近敌方战斗单位。
   - 无战斗单位时攻击建筑或占领点。
4. 新增 projectile/effect event：
   - 射击事件。（已完成）
   - 命中事件。（已完成）
   - 未命中事件。（已完成）
   - 射程外事件。（已完成）
   - 死亡事件。（已完成）
   - combat effect descriptor。（已完成第一版）
5. 新增 `ASSAULT_TERRITORY` Mission：
   - 从源地块分配实体。（已完成第一版）
   - 移动到目标地块。（已完成第一版）
   - 进入 combat。（已完成一次性交火第一版）
   - 完成占领或失败撤退。（已完成守军清空后占领与战损撤退第一版）
6. 新增 occupation system：
   - 守军清空。
   - 占领点进度。
   - command center 被占领。
7. 更新 battle report。
8. 补测试覆盖小规模战斗、建筑受损、占领和撤退。

## 实施记录

### 2026-05-26 `ASSAULT_TERRITORY` 第一条实体进攻链路

- 已将 `ASSAULT` command intent 映射为 `ASSAULT_TERRITORY` Mission，并要求出发地为己方控制、目标地块存在且至少与一个出发地相邻。
- `ASSAULT_TERRITORY` 会从出发地自动选择空闲 unit/vehicle，优先选择坦克、装甲车、步兵和民兵。
- Mission 运行时沿用实体移动插值；完成时进攻实体进入目标地块并进入交火结算。
- 已新增第一版确定性交火：
  - combat profile 由系统侧常量提供 `damage` / `armor`，暂不扩展存档 schema。
  - 优先打击敌方 unit，其次 vehicle，再到 fortification。
  - 生成 `shot_fired`、`hit`、`entity_destroyed`、`occupation_changed` combat event。
  - 死亡实体保留在 `entities.byId` 便于追溯，但从 `byTerritoryId` / `byFactionId` 活动索引移除。
- 已新增占领第一版：
  - 若守军清空，攻击方取得地块归属并写入 occupation controller。
  - 若守军仍存活，地块保持原 owner，但 occupation 进入 contested，并推进攻击方占领进度。
  - 当旧 occupation controller 与当前地块 owner 不一致时，结算前会按当前 owner 纠正 stale occupation，避免调试态或旧存档污染占领进度。
- `RealtimeSimulationEngine` 已把新增 combat event 转为 `worldEvents`，使 UI/日志/热点能观察实体交战和占领变化。
- 玩家 `ATTACK` 已通过 `playerCommandIntentAdapter` 转为 `ASSAULT` Mission；`PlayerActionPanel` 的进攻表单不再填写正规军/民兵数量，改为自动实体分配提示。
- AI prompt 已把 `ASSAULT` 从锁定项提升为优先 command intent；旧 `ATTACK` action catalog 标为 legacy fallback。

### 2026-05-26 运行期持续交火推进范围

- 本轮目标是把 `ASSAULT_TERRITORY` 从“完成时一次性交火”推进到“Mission 运行中持续交火 tick”。
- 运行中进攻实体到达接战进度后，应周期性进行 target acquisition、射击、命中、受损和击毁结算。
- 若目标地块没有可战斗 unit/vehicle，攻击方应开始压制防御建筑或 command center，并生成 `building_damaged` 事件。
- Mission 完成时应写入基础 assault battle report，用于后续 UI 战报面板和 AI feedback。
- 本轮仍不引入复杂弹道、逐发 projectile 轨迹和寻路；这些留给渲染/表现层。

### 2026-05-26 运行期持续交火第一版

- `ASSAULT_TERRITORY` 在运行进度达到接战阈值后，会按固定间隔执行交火 tick，不再只等 Mission 完成时打一轮。
- 交火 tick 会执行 target acquisition：优先 unit，其次 vehicle，再到 fortification 和 command center。
- 对建筑目标会生成 `building_damaged` combat event，并记录到 Mission `metadata.battleReport.damagedBuildingIds`。
- Mission `metadata.battleReport` 已记录 shots、hits、damageDealt、damageTaken、destroyedEntityIds、damagedBuildingIds、combatEventIds、captured、contested 和 occupationProgress。
- `RealtimeSimulationEngine` 转发 combat world event 时会附带 Mission battleReport，供 HUD 战报、热点和 AI feedback 继续消费。

### 2026-05-26 射程、命中率和攻速第一版

- combat profile 已扩展为系统侧 `damage` / `armor` / `range` / `accuracy` / `fireRateMs`，暂不扩大实体存档 schema。
- 运行期和完成期 ASSAULT 会按实体地块内 `localX/localY` 距离判断射程，射程外会生成 `out_of_range` combat event 且不造成伤害。
- 开火会按实体 `metadata.lastFiredAtMs` 和 profile `fireRateMs` 进行冷却节流，战报记录 `cooldownSkips`。
- 命中使用 mission/entity/时间组合的确定性 roll，命中生成 `hit`，未命中生成 `miss`，保证回归测试可复现。
- Mission `metadata.battleReport` 新增 `misses`、`outOfRangeShots`、`cooldownSkips`、`maxRange` 和 `minDistance`，供后续 HUD 战报和 AI feedback 展示。

### 2026-05-26 战损撤退与 Mission failed 第一版

- `ASSAULT_TERRITORY` 已新增攻击方战损撤退判断：当攻击实体全部损失、可用实体数量低于阈值，或幸存攻击实体总血量低于阈值且守军仍存在时，Mission 会失败撤退。
- 撤退时幸存攻击实体会回到第一个源地块，释放 `missionId` 并恢复 `idle`，目标地块不会被占领。
- 撤退会生成 `retreat` combat event 和 `mission_failed` mission event，`RealtimeSimulationEngine` 会转发为“战斗撤退”和“Mission 失败” world event。
- Mission `metadata.battleReport` 新增 `retreated`、`retreatReason`、`retreatedEntityIds` 和 `failedAtMs`，为后续 HUD 战报与 AI feedback 提供失败原因。

### 2026-05-26 Projectile/effect descriptor 与 HUD 战报第一版

- `buildTotalWarSandboxDescriptors()` 已从 `combatEvents.recent` 派生 `combatEffectDescriptors`，覆盖 `shot_fired`、`hit`、`miss`、`out_of_range`、`entity_destroyed`、`building_damaged`、`retreat`、`occupation_changed`。
- `GpuGlobeMap` 已新增 `TotalWarCombatEffectLayer`，复用现有行动动画 primitive 渲染短射击线、命中/撤退/占领脉冲，并在交互 LOD 下自动隐藏。
- `selectInfoPanelViewModel()` 已派生 `recentBattleReports`，`InfoPanel` 全局页新增“实体战报”区块，展示射击、命中、未中和伤害摘要。
- `render_game_to_text()` 已暴露 `combatEventCounts` 和 `latestBattleReports`，Playwright 可验证战斗表现链路进入真实页面。
- 这版是表现管线第一版，不是完整逐发弹道、sprite sheet、小人开火动画或爆炸粒子系统。

## 当前完成度

- 已完成：`ASSAULT_TERRITORY` 创建、实体分配、相邻校验和目标合法性校验。
- 已完成：进攻实体移动到目标地块。
- 已完成：第一版运行期持续交火、受伤、死亡、建筑受损、射程、命中率、攻速、战损撤退和 combat event ring buffer。
- 已完成：守军清空后的占领归属变更，以及守军存活时的 contested occupation。
- 已完成：Mission 基础 battle report 汇总，并通过 combat world event 暴露。
- 已完成：combat event 到 projectile/effect descriptor、地图 effect layer 和 HUD 最近战报的第一版表现链路。
- 已完成：玩家攻击入口从旧地块军队数值迁移到实体 Mission。
- 部分完成：AI 可输出 `ASSAULT` command intent，但还未做真实模型 smoke 和长期策略反馈。
- 未完成：逐发 projectile 轨迹、sprite/粒子级命中特效和完整 UI battle report。

## 验收标准

- [x] 小规模实体战斗可在纯逻辑测试中跑出确定结果。
- [x] 攻击 Mission 可以改变地块归属。
- [x] 地块归属不再依赖 `territory.army` 公式。
- [x] 死亡实体会从 entity indexes 移除。
- [x] `npm run lint`、`npm test`、`npm run build` 通过。
- [x] Playwright smoke 能观察一次进攻和占领。

## 风险

- 实时射击如果每 tick 全量扫描敌人会很慢，需要空间索引或按地块局部扫描。
- 需要控制 combat event 数量，避免日志和 Redux 爆量。
- 第一版 combat profile 是系统侧常量，后续引入 range/fireRate/accuracy 时要避免扩大存档迁移面。

## 验证记录

- `npm test -- tests/game/totalWarSandboxMissionSystem.test.js tests/game/totalWarSandboxSchema.test.js tests/game/actionValidation.test.js tests/game/playerCommandIntentAdapter.test.js tests/game/aiCommandIntentAdapter.test.js tests/game/promptGenerator.test.js tests/game/realtimeSimulationEngine.test.js`：55 项通过。
- `npm test -- tests/game/totalWarSandboxMissionSystem.test.js`：8 项通过。
- `npm test -- tests/game/totalWarSandboxMissionSystem.test.js tests/game/realtimeSimulationEngine.test.js`：33 项通过。
- `npm run lint`：通过。
- `npm test`：203 项通过。
- `npm run build`：通过。
- `npm run playwright:action`：通过，`Realtime action smoke passed. Country=United Kingdom (231), canvas=1`。
- `BASE_URL=http://127.0.0.1:5176/silicon-hegemony npm run playwright:assault`：通过，`Niedersachsen, Germany -> Hamburg, Germany` 进攻链路生成运行期 combat battleReport 和占领/争夺 world event。
- `npm test -- tests/game/totalWarSandboxMissionSystem.test.js`：11 项通过，覆盖双方开火、fireRate 冷却、射程外和 accuracy 未命中。
- `npm test -- tests/game/realtimeSimulationEngine.test.js`：25 项通过。
- `npm run lint`：通过。
- `npm test`：206 项通过。
- `npm run build`：通过。
- `BASE_URL=http://127.0.0.1:5176/silicon-hegemony npm run playwright:assault`：通过，`Niedersachsen, Germany -> Brandenburg, Germany`，验证新射程/命中/攻速规则后玩家进攻主链路仍可完成。
- `npm test -- tests/game/totalWarSandboxMissionSystem.test.js tests/game/realtimeSimulationEngine.test.js`：38 项通过，覆盖攻击方战损撤退、实体回源地、Mission failed 和 combat world event。
- `npm run lint`：通过。
- `npm test`：208 项通过。
- `npm run build`：通过。
- `BASE_URL=http://127.0.0.1:5176/silicon-hegemony npm run playwright:assault`：通过，`Niedersachsen, Germany -> Brandenburg, Germany`，确认撤退分支不会误伤正常玩家进攻/占领主链路。
- `npm test -- tests/three/totalWarSandboxDescriptors.test.js tests/store/hudSnapshotSelectors.test.js`：12 项通过，覆盖 combat event 派生 projectile/impact/retreat/occupation effect descriptor，以及 HUD 最近实体战报快照。
- `npm run lint`：通过。
- `npm test`：211 项通过。
- `npm run build`：通过。
- `BASE_URL=http://127.0.0.1:5176/silicon-hegemony npm run playwright:assault`：通过，`Niedersachsen, Germany -> Bremen, Germany`，验证运行期 combat event 已暴露 projectile/effect 计数和最近战报快照。
