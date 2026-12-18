# Map V3 WorldBox Pixel Agents

- 创建日期：2026-06-08
- 状态：done（原阶段完成）
- 2026-12-17 复核：60 项首版清单均完成并有浏览器记录；末尾列出的长期视觉与自治缺口不视为已完成。
- 优先级：P0
- 父任务：`tasks/done/2026-06-08-map-runtime-v3-total-rebuild-parent.md`

## 目标

让 V3 地图上的现代单位、载具和设施从静态点变成类似世界盒子的小像素人：能按状态动起来，并为后续自动生活、自动战斗、玩家投放和直接操作留好接口。

## 本轮范围

- 保持 V3 entity layer 单 `THREE.Points` draw call，不为每个小兵创建 Object3D。
- 继续使用 pixel atlas point sprite shader，新增低频 shader 动画。
- 优先消费 `entity.position.longitude/latitude`，让实体可以离开地块中心。
- 支持 `localX/localY` 局部偏移，避免同地块大量单位完全重叠。
- 对单位/载具按状态输出 `walkIntensity`、`animPhase`，用于 idle、walk、attack pulse。
- 对单位/载具按 Mission 目标与状态输出 `facingOctant`、`actionCode`，用于八向朝向和 idle/walk/attack/work/disabled/death 动作帧契约。
- 接入真实 `512x1024` 现代像素 spritesheet 资源，并保留 Canvas fallback。
- 高缩放拖拽或 reduced LOD 时暂停小兵动画，避免地图再次卡顿。
- 用 visual-only descriptor 合入 civilian job 微动作和 death/tombstone pulse，不污染真实战斗实体表。

## 已完成

- [x] V3 entity buffer 新增 `animPhase` 和 `walkIntensity` scalar attributes。
- [x] V3 entity shader 新增 `elapsedTime` uniform，驱动 breathing、walking bob、side sway 和 attack pulse。
- [x] 动画节奏改为 `83ms` 低频 tick，接近 12fps 像素动画节奏。
- [x] `buildMapV3EntityPointBuffers()` 优先读取实体显式经纬度，fallback 到 territory center。
- [x] Debug 暴露 `mapV3EntityAnimationStyle=worldbox-pixel-sprite-shader-v1`、`mapV3EntityAnimationSummary`、`mapV3EntityPositionSourceCounts`、`mapV3EntityAnimationTime`。
- [x] `scripts/playwright-map-v3-entity-glyph-smoke.mjs` 增加动画和显式位置断言。
- [x] `scripts/playwright-map-v3-default-gate-smoke.mjs` 断言拖拽 reduced LOD 会关闭 animated total-war entities。
- [x] Mission running 阶段会持续推进 assigned entity 的真实 `position.longitude/latitude`，MOVE 和 ASSAULT 都能在完成前看到地图坐标变化。
- [x] 旧 Mission 如果缺少 `metadata.entityOriginsById`，会从 source territory + entity local offset 构造 fallback 起点，避免存档/旧任务兼容断层。
- [x] V3 debug 暴露 `mapV3MovingEntitySamples` 和 `mapV3TrackedEntitySamples`，movement smoke 可追踪指定实体从来源地块移动到目标地块。
- [x] V3 entity buffer 新增 `facingOctant` 和 `actionCode` scalar attributes，不新增每实体 Object3D、不拆 draw call。
- [x] V3 shader 根据 `elapsedTime + animPhase + actionCode` 在 GPU 侧计算动作帧，避免 CPU 每帧刷新实体 buffer。
- [x] Debug 暴露 `mapV3EntityActionFrameStyle=octant-action-frame-shader-v1`、`mapV3EntityDirectionStyle=mission-target-octant-v1`、`mapV3EntityActionFrameSummary`、`mapV3EntityDirectionSummary`。
- [x] V3 tracked/moving entity sample 暴露 `actionCode` 和 `facingOctant`，真实 Mission smoke 可证明行军阶段是 walk、完成后回 idle。
- [x] 新增 `scripts/generate-map-v3-entity-spritesheet.mjs` 和 `npm run map:v3-entity-spritesheet`，确定性生成真实 PNG + JSON metadata。
- [x] 新增 `public/assets/map-v3/entities/map-v3-entity-spritesheet.png` 和 `.json`，覆盖 8 glyph、6 action、8 direction、4 max frames。
- [x] V3 runtime 异步加载 spritesheet asset，加载成功只替换 shader `glyphAtlas` uniform 和 metadata，不重建 `Points` / geometry / material。
- [x] Debug 暴露 `mapV3EntityGlyphAtlasSource=asset`、`mapV3EntityGlyphAtlasStatus=loaded`、`mapV3EntityDrawPointCount`、`mapV3EntityLayerDrawCallBudget=1`、`mapV3EntityMaterialCount=1`、`mapV3EntityTextureCount=1`。
- [x] Spritesheet metadata 新增 `glyphFeatureSchema=modern-unit-signature-features-v1`、`signatureFeatures`、`frameTags` 和 `featureRects`，描述现代兵种专属动作。
- [x] 第一版现代兵种专属像素帧已落地：步兵枪口、坦克炮口/履带、无人机旋翼/腹部打击、导弹车尾焰、防空扫描/拦截、补给车修理、建筑窗口/工厂火花。
- [x] 单测会离线解 PNG 并按 `featureRects` 采样 alpha，证明 metadata 对应的专属动作矩形确实有像素内容。
- [x] Total War descriptor 新增 `entityActionDescriptors`，把 Mission 和 combat event 转成实体短动作脉冲。
- [x] V3 entity buffer 会消费 active action descriptor，覆盖 `actionCode`、`facingOctant` 和 `walkIntensity`，让真实战斗/导弹/建设事件进入 attack/work 帧。
- [x] `MISSILE_INTERCEPTED` combat event 记录 `interceptorEntityIds`，后续防空拦截帧可定位到具体防空实体。
- [x] `renderSnapshot` 地图签名只在 combat action pulse 活跃/过期边界变化，避免每个 simulation tick 都重渲染地图。
- [x] 战略打击 smoke 新增可诊断防空候选和 `force_intercept` 测试策略，确保真实玩家指令能稳定触发导弹发射、防空拦截和双方 `attack` 动作帧。
- [x] `render_game_to_text()` 暴露 `strategicStrikeCandidates`、拦截 battle report 和 recent combat event，Playwright 可从真实沙盘状态挑选有防空阵地的目标。
- [x] 新增 `scripts/playwright-map-v3-missile-intercept-smoke.mjs` 和 `playwright:map-v3-missile-intercept`，锁定发射井/防空阵地 tracked samples，验证 `MISSILE_INTERCEPTED -> entityActionDescriptors -> V3 actionCode=2` 全链路。
- [x] 战略拦截候选从目标地块内防空升级为 coverage-based air-defense network，跨地块防空站可参与 `MISSILE_INTERCEPTED` 并播放 `attack` 动作帧。
- [x] V3 coverage ring 和 gameplay air-defense 共享 `src/game/strategicCoverage.js` 半径，地图显示与规则不再维护两套数字。
- [x] V3 coverage ring 采用全量计数 + 限量渲染，防止防空网络扩大后把地图线段预算重新打爆。
- [x] 防空阵地支持 `interceptorAmmo` 与 `interceptorCooldownUntilMs`，无弹或冷却中的阵地不会参与战略导弹拦截。
- [x] 战略导弹支持 `salvoSize`，齐射规模会写入 Mission battle report 的 `interceptSaturation`，并影响最终拦截概率。
- [x] 拦截成功和拦截失败都会消耗参与防空阵地的弹药并进入冷却，combat event / battle report 暴露 `interceptorAmmoSpent`。
- [x] 跨地块防空拦截需要同阵营 radar network 探测授权；目标地块内防空保留 `local_fire_control` 自卫。
- [x] 战略导弹 battle report 和 `MISSILE_INTERCEPTED` event 暴露 `radarDetection`，记录 radar ids、source territories、track count 和 detection kinds。
- [x] 防空阵地拦截弹补给已接入经济 tick：同地块 settlement ammunition 会给冷却结束的 `air_defense_site.metadata.interceptorAmmo` 补回默认 4 发。
- [x] 补弹会写入 `interceptorAmmoSourceSettlementId` / `interceptorResuppliedAtMs`，并通过 `interceptorResupplyDiagnostics` 与 `interceptorCoverage` 暴露给 smoke。
- [x] `playwright:map-v3-missile-intercept` 已验证“真实拦截消耗 -> 经济 tick 补弹 -> 跨地块防空站恢复 ready coverage”的完整链路。
- [x] V3 entity buffer 新增 `squadOffset` scalar attribute，用于类似世界盒子的微队形/群体步态偏移，仍保持单 `THREE.Points` draw call。
- [x] V3 entity shader 新增 `worldbox-squad-micro-formation-shader-v1`：单位/载具会在 GPU 侧按稳定 squad phase 做轻量 bob/sway，移动/攻击时更明显，idle 时更轻。
- [x] Debug 暴露 `mapV3EntitySquadMotionStyle`、`mapV3EntitySquadMotionSummary`；tracked/moving entity sample 暴露 `squadMotion`。
- [x] `squadMotion` 按实体身份稳定计算，不随 missionId 或 territoryId 改变；真实 ATTACK smoke 已证明同一小兵完成任务前后 squadMotion 不跳。
- [x] `scripts/playwright-map-v3-entity-glyph-smoke.mjs` 和 `scripts/playwright-map-v3-entity-movement-smoke.mjs` 已加入 squad motion 断言。
- [x] Total War descriptor version 3 新增 `visualEntityDescriptors`，用于 visual-only 平民工作者和 death/tombstone pulse。
- [x] Running civilian jobs 会生成 `civilian_job` visual descriptors，并按 job 类型映射为 `work` / `walk` / `idle`，每个 job 最多采样 2 个 assigned agents。
- [x] `ENTITY_DESTROYED` combat event 会生成 1800ms TTL 的 `tombstone_event` visual descriptor，驱动 V3 `actionCode=5` death 行。
- [x] V3 entity layer 合并 live entities + visual-only descriptors，但仍保持单 `THREE.Points` / 单 atlas shader / 单 dynamic buffer；`totalWarEntityCount` 继续代表真实 live entity。
- [x] Debug 暴露 `mapV3VisualEntityStyle`、`mapV3VisualEntitySummary`、`mapV3VisualEntitySamples`、`mapV3EntityLayerComposition`，区分 live / visual / drawPointCount。
- [x] `renderSnapshot` 新增 visual-only pulse signature：running civilian job 变化和 death pulse 活跃/过期会刷新地图，常态 simulation tick 不会导致地图重渲染。
- [x] 新增 `scripts/playwright-map-v3-visual-agents-smoke.mjs` 和 `playwright:map-v3-visual-agents`，真实浏览器验证 civilian jobs 进入 visual-only entity layer。
- [x] `scripts/playwright-map-v3-entity-glyph-smoke.mjs` 已改为分层断言：glyph summary 闭合真实实体数，draw point/action frame summary 闭合实际渲染点数。
- [x] 玩家战略打击支持 `target_entity_id`，Mission 会把指定实体排到爆心第一目标，让玩家可直接点杀低血量单位/载具。
- [x] 战略打击诊断候选暴露 `estimatedPinnedDamage` / `estimatedPinnedDestroyed`，真实浏览器 smoke 可从当前沙盘挑选可稳定击毁目标。
- [x] V3 visual samples 会优先保留 `tombstone_event` / `death` 样本；大量平民 visual-only 小人存在时，死亡残骸不会被 sample 上限挤出调试面板。
- [x] 新增 `scripts/playwright-map-v3-combat-death-smoke.mjs` 和 `playwright:map-v3-combat-death`，真实浏览器验证 `STRATEGIC_STRIKE -> ENTITY_DESTROYED -> V3 death/tombstone visual sample`。
- [x] 补给车装弹/卸弹事件会生成 `supply_logistics_event` visual-only descriptor，并驱动 V3 `actionCode=3` work 帧。
- [x] V3 visual sample 候选池会优先保留 `tombstone_event` / `death` / `supply_logistics_event` 样本，避免大量平民 jobs 把关键调试样本挤掉。
- [x] `renderSnapshot` 新增 supply logistics pulse signature，补给车 work pulse 活跃/过期边界会刷新地图，常态 tick 不持续触发重渲染。
- [x] `scripts/playwright-local-rule-supply-smoke.mjs` 已覆盖真实浏览器 `local_rules + no LLM -> SUPPLY_CONVOY -> supply tick -> V3 supply work pulse`。

## 验证

- `node --check src/map-v3/WorldMapV3Runtime.js` 通过。
- `node --check scripts/playwright-map-v3-entity-glyph-smoke.mjs` 通过。
- `node --check scripts/playwright-map-v3-default-gate-smoke.mjs` 通过。
- `npm test -- tests/map-v3/worldMapV3Runtime.test.js` 通过，18 项。
- `npm run lint` 通过。
- `NEXT_PUBLIC_MAP_RUNTIME=v3 npm run build` 通过。
- `BASE_URL=http://127.0.0.1:5196/silicon-hegemony npm run playwright:map-v3-entity-glyph` 通过：`active=5739`、`shaderDriven=true`、`explicitPosition=18730`、`rendererPoints=23291`。
- `node --check src/game/totalWarSandboxMissionSystem.js` 通过。
- `node --check src/services/GameLoopController.js` 通过。
- `node --check scripts/playwright-map-v3-entity-movement-smoke.mjs` 通过。
- `npm test -- tests/map-v3/worldMapV3Runtime.test.js tests/game/totalWarSandboxMissionSystem.test.js` 通过，33 项。
- `BASE_URL=http://127.0.0.1:5196/silicon-hegemony npm run playwright:map-v3-entity-movement` 通过：真实玩家 ATTACK `Niedersachsen, Germany -> Brandenburg, Germany`，追踪实体 `initial:niedersachsen_germany:infantry:5` 从 `52.416891, 11.922772` 移动到 `52.171415, 13.889575`，最终进入 `Brandenburg, Germany`。
- `npm test -- tests/map-v3/worldMapV3Runtime.test.js` 通过，20 项，覆盖真实 spritesheet metadata 和现代兵种 `featureRects` PNG 像素采样。
- `npm test -- tests/map-v3/worldMapV3Runtime.test.js tests/game/totalWarSandboxMissionSystem.test.js` 通过，36 项，覆盖 Mission target facing、actionCode、真实 spritesheet metadata、现代兵种特征矩形采样、action/direction metadata 和 scalar attribute 扩容。
- `npm test -- tests/map-v3/worldMapV3Runtime.test.js tests/three/totalWarSandboxDescriptors.test.js tests/game/totalWarSandboxMissionSystem.test.js tests/store/renderSnapshotSelectors.test.js` 通过，50 项，覆盖 event action descriptor、V3 attack/work pulse 和 render snapshot pulse signature。
- `BASE_URL=http://127.0.0.1:5196/silicon-hegemony npm run playwright:map-v3-entity-glyph` 通过：真实 spritesheet `source=asset`、`textureLoaded=true`、`glyphFeatureSchema=modern-unit-signature-features-v1`、`columns=32`、`rows=64`、`mapV3EntityDrawPointCount=totalWarEntityCount`、`rendererDrawCalls=8`，动画推进不增加 draw call / points / buffer reallocations。
- `BASE_URL=http://127.0.0.1:5196/silicon-hegemony npm run playwright:map-v3-entity-movement` 通过：真实玩家 ATTACK 行军阶段 tracked entity `actionCode=1`、`facingOctant=4`，完成后回到 `actionCode=0` idle，并保持 spritesheet asset loaded。
- `BASE_URL=http://127.0.0.1:5196/silicon-hegemony npm run playwright:map-v3-entity-movement` 复验通过：真实玩家 ATTACK `Niedersachsen, Germany -> Bremen, Germany`，tracked infantry 被 combat event 锁到 `actionCode=2`、`actionKind=attack`、`actionSource=combat_event`。
- `BASE_URL=http://127.0.0.1:5196/silicon-hegemony npm run playwright:map-v3-strategic-missile` 通过：真实战略打击链路验证 missile arc，并追踪导弹发射实体进入 `actionCode=2` attack pulse。
- `MAP_RUNTIME=v3 BASE_URL=http://127.0.0.1:5196/silicon-hegemony npm run playwright:assault` 通过：真实 ASSAULT 交火后 V3 moving samples 出现 combat-event attack action。
- `BASE_URL=http://127.0.0.1:5196/silicon-hegemony npm run playwright:map-v3-radar-air-defense` 通过：coverage source 仍限定在军事源，`rendererLines=418`、`mapV3CoverageCounts.total=10`。
- `NEXT_PUBLIC_MAP_RUNTIME=v3 npm run build` 通过。
- `BASE_URL=http://127.0.0.1:5196/silicon-hegemony npm run playwright:map-v3-default-gate` 通过：拖拽 reduced LOD `rendererDrawCalls=1`、`rendererPoints=0`、`rendersTotalWarEntities=false`、p95 RAF gap `50ms`。
- `BASE_URL=http://127.0.0.1:5196/silicon-hegemony npm run playwright:map-v3` 通过：高缩放 `dragSensitivity=0.177`，拖拽 reduced LOD `rendererDrawCalls=1`、本轮 p95 RAF gap `67ms`。
- `npm test -- tests/game/playerCommandIntentAdapter.test.js tests/game/totalWarSandboxMissionSystem.test.js tests/services/gameLoopController.test.js tests/three/totalWarSandboxDescriptors.test.js tests/map-v3/worldMapV3Runtime.test.js tests/store/renderSnapshotSelectors.test.js` 通过，60 项。
- `BASE_URL=http://127.0.0.1:5196/silicon-hegemony npm run playwright:map-v3-missile-intercept` 通过：真实玩家 `STRATEGIC_STRIKE` 触发 `missile_intercepted`，防空阵地 tracked sample 为 `actionCode=2`、`actionKind=attack`、`actionSource=combat_event`，拦截概率样本 `0.28`。
- `BASE_URL=http://127.0.0.1:5196/silicon-hegemony npm run playwright:map-v3-strategic-missile` 复验通过：普通战略打击仍能命中目标，发射实体进入 `actionCode=2` attack pulse。
- `npm test -- tests/game/strategicWeaponCatalog.test.js tests/game/totalWarSandboxMissionSystem.test.js tests/services/gameLoopController.test.js tests/map-v3/worldMapV3Runtime.test.js` 通过，49 项，覆盖跨地块 coverage interceptor、超出覆盖半径不拦截、diagnostic coverage details 和 V3 rendered coverage budget。
- `BASE_URL=http://127.0.0.1:5196/silicon-hegemony npm run playwright:map-v3-missile-intercept` 通过：跨地块 `Thüringen, Germany` 防空阵地被 `missile_intercepted` 事件包含，并作为 tracked sample 进入 `actionCode=2` attack。
- `BASE_URL=http://127.0.0.1:5196/silicon-hegemony npm run playwright:map-v3-radar-air-defense` 通过：`mapV3CoverageRenderedRingCount=10`、`mapV3CoverageRingRenderLimit=40`、`rendererLines=418`。
- `npm test -- tests/game/playerCommandIntentAdapter.test.js tests/game/strategicWeaponCatalog.test.js tests/game/totalWarSandboxMissionSystem.test.js` 通过，32 项，覆盖 `salvo_size` intent、无弹/冷却过滤、拦截成功扣弹/冷却和拦截失败扣弹。
- `npm test -- tests/services/gameLoopController.test.js tests/map-v3/worldMapV3Runtime.test.js` 通过，26 项，复验诊断候选和 V3 runtime 契约。
- `BASE_URL=http://127.0.0.1:5196/silicon-hegemony npm run playwright:map-v3-missile-intercept` 通过：真实 `salvo_size=3` 战略打击触发多层防空，`interceptorAmmoSpent=4`、`interceptSaturation.incomingMissiles=3`，4 个防空阵地进入 attack pulse。
- `BASE_URL=http://127.0.0.1:5196/silicon-hegemony npm run playwright:map-v3-strategic-missile` 通过：普通战略导弹链路仍可运行。
- `npm test -- tests/game/strategicWeaponCatalog.test.js tests/game/totalWarSandboxMissionSystem.test.js tests/services/gameLoopController.test.js` 通过，34 项，覆盖跨地块 interceptor 需要同阵营 radar、local fire-control 自卫、mission battle report/event 记录 radar detection。
- `BASE_URL=http://127.0.0.1:5196/silicon-hegemony npm run playwright:map-v3-missile-intercept` 通过：真实拦截事件记录 `local_fire_control + radar_network`，`radarTrackCount=6`，跨地块防空站仍进入 `actionCode=2` attack。
- `npm test -- tests/game/economyResourceSystem.test.js tests/game/realtimeSimulationEngine.test.js tests/game/totalWarSandboxMissionSystem.test.js tests/services/gameLoopController.test.js` 通过，66 项，覆盖 settlement ammunition 补弹、生产线产出补弹、无弹/冷却不补弹、economy recent 追溯事件和 frozen entity 克隆回归。
- `BASE_URL=http://127.0.0.1:5197/silicon-hegemony npm run playwright:map-v3-missile-intercept` 通过：真实 `salvo_size=3` 战略打击消耗 4 个防空阵地弹药后，经济 tick 将跨地块 `Thüringen, Germany` 防空站从 3 发补回 4 发，补弹来源 `settlement:th_ringen_germany`。
- `BASE_URL=http://127.0.0.1:5197/silicon-hegemony npm run playwright:map-v3-strategic-missile`、`playwright:map-v3-radar-air-defense`、`playwright:map-v3-entity-glyph` 均通过，普通导弹链路、coverage budget 和像素小兵 atlas 未回退。
- `node --check src/map-v3/WorldMapV3Runtime.js tests/map-v3/worldMapV3Runtime.test.js scripts/playwright-map-v3-entity-glyph-smoke.mjs scripts/playwright-map-v3-entity-movement-smoke.mjs` 通过。
- `npm test -- tests/map-v3/worldMapV3Runtime.test.js tests/store/renderSnapshotSelectors.test.js` 通过，32 项，覆盖 `squadOffset` scalar、summary、moving sample 和跨任务稳定性。
- `npm run lint` 通过。
- `NEXT_PUBLIC_MAP_RUNTIME=v3 npm run build` 通过。
- `BASE_URL=http://127.0.0.1:5210/silicon-hegemony npm run playwright:map-v3-entity-glyph` 通过：真实 spritesheet asset loaded，`mapV3EntitySquadMotionSummary.active=5739`、`shaderDriven=true`，仍保持 `mapV3EntityLayerDrawCallBudget=1`。
- `BASE_URL=http://127.0.0.1:5210/silicon-hegemony npm run playwright:map-v3-entity-movement` 通过：真实 ATTACK 中 tracked infantry 从 `Niedersachsen, Germany` 进入 `Brandenburg, Germany`，开始与完成样本的 `squadMotion` 均为 `0.49951`。
- `BASE_URL=http://127.0.0.1:5210/silicon-hegemony npm run playwright:map-v3-default-gate` 通过：默认 V3 仍只请求 manifest/catalog/ids，`legacyRenderGeometryRequestCount=0`；高缩放拖动 reduced LOD 仍降到 `rendererDrawCalls=1`、`rendererPoints=0`。
- `node --check src/three/totalWarSandboxDescriptors.js src/map-v3/WorldMapV3Runtime.js src/store/renderSnapshotSelectors.js scripts/playwright-map-v3-visual-agents-smoke.mjs scripts/playwright-map-v3-entity-glyph-smoke.mjs` 通过。
- `npm test -- tests/map-v3/worldMapV3Runtime.test.js tests/three/totalWarSandboxDescriptors.test.js tests/store/renderSnapshotSelectors.test.js` 通过，41 项，覆盖 visual-only civilian descriptors、death pulse TTL、V3 visual buffer 和 render snapshot pulse signature。
- `npm run lint` 通过。
- `NEXT_PUBLIC_MAP_RUNTIME=v3 npm run build` 通过。
- `BASE_URL=http://127.0.0.1:5213/silicon-hegemony npm run playwright:map-v3-visual-agents` 通过：真实开局 `civilianCounts.jobs=240`，V3 entity layer composition 为 `live=18825`、`visual=240`、`drawPointCount=19065`，visual summary 为 `civilianJobs=240`、`byActionKind.work=240`。
- `BASE_URL=http://127.0.0.1:5213/silicon-hegemony npm run playwright:map-v3-entity-glyph` 通过：spritesheet asset、动作帧、朝向和 squad motion 仍闭合；新增 composition 断言证明 glyph summary 与真实实体数分层。
- `BASE_URL=http://127.0.0.1:5213/silicon-hegemony npm run playwright:map-v3-default-gate` 通过：默认 V3 仍不请求旧 heavy render geometry，拖动 reduced LOD 仍降到 `rendererDrawCalls=1`、`rendererPoints=0`，p95 RAF gap `50ms`。
- `node --check src/services/gameDiagnostics.js src/game/playerCommandIntentAdapter.js src/game/totalWarSandboxMissionSystem.js src/services/GameLoopController.js src/map-v3/WorldMapV3Runtime.js scripts/playwright-map-v3-combat-death-smoke.mjs` 通过。
- `npm test -- tests/game/totalWarSandboxMissionSystem.test.js tests/services/gameLoopController.test.js tests/game/playerCommandIntentAdapter.test.js tests/map-v3/worldMapV3Runtime.test.js tests/three/totalWarSandboxDescriptors.test.js tests/store/renderSnapshotSelectors.test.js` 通过，88 项。
- `BASE_URL=http://127.0.0.1:5214/silicon-hegemony npm run playwright:map-v3-combat-death` 通过：真实 `cruise_missile` 点杀 supply truck，`battleReport.destroyedEntityIds`、`entity_destroyed` combat event 和 V3 `tombstone_event` sample 指向同一目标，截图 `.codex/map-v3-combat-death-smoke.png`。
- `node --check src/engine/RealtimeSimulationEngine.js src/three/totalWarSandboxDescriptors.js src/map-v3/WorldMapV3Runtime.js src/store/renderSnapshotSelectors.js src/services/GameLoopController.js src/game/totalWarSandboxSchema.js scripts/playwright-local-rule-supply-smoke.mjs tests/game/realtimeSimulationEngine.test.js tests/game/totalWarSandboxSchema.test.js` 通过。
- `npm test -- tests/game/realtimeSimulationEngine.test.js tests/game/totalWarSandboxSchema.test.js tests/three/totalWarSandboxDescriptors.test.js tests/map-v3/worldMapV3Runtime.test.js tests/store/renderSnapshotSelectors.test.js tests/game/economyResourceSystem.test.js tests/game/totalWarSandboxMissionSystem.test.js` 通过，138 项。
- `npm run lint` 通过。
- `$env:NEXT_PUBLIC_MAP_RUNTIME='v3'; npm run build` 通过。
- `BASE_URL=http://127.0.0.1:5215/silicon-hegemony npm run playwright:local-rule-supply` 通过：真实页面在本地规则补给后抓到 `supplyLogisticsPulses=8`、`visualSource=supply_logistics_event`、`actionCode=3`、`actionKind=work`、`logisticsEventType=supply_truck_loaded`，截图 `.codex/local-rule-supply-smoke.png`。

## 后续缺口

- 真实寻路/多段路径：Mission 已持续推进 `entity.position`，但当前是来源到目标的直线插值，还不是道路、地形、障碍和阵线感知寻路。
- 生活/工作微动作语义层：civilian job 首版已能进入 visual-only work/walk/idle；补给车 load/unload 已进入 work pulse；后续还缺 `repair`、`resupply`、`scan`、`carry`、`flee` 等更细动作 descriptor 和对应 spritesheet 特征。
- 更细的武器动作分层：本轮已能按 combat event 进入 attack/work 帧，后续还要区分开火、换弹、导弹点火、拦截弹出膛、爆炸后坐和死亡倒地等更细动作。
- 死亡/残骸 pulse：`ENTITY_DESTROYED` -> visual-only death/tombstone descriptor、V3 TTL buffer 和真实浏览器 combat death smoke 已覆盖；后续还缺残骸/爆炸多帧资产、地表灼痕、战后清理/污染等长期视觉状态。
- 防空/反导规则已接入 coverage 半径、雷达发现链、拦截弹库存、冷却、齐射饱和和 settlement ammunition 补弹；补给车 load/unload 主循环已接入第一版；仍缺雷达质量/隐身/地形遮蔽、弹种高度/速度、分阶段多层拦截和战后碎片/污染影响。
- 经济补弹当前覆盖同地块 settlement -> air-defense site，并新增补给车定期装弹/卸弹第一版；后续需要把道路补给线、仓库容量、生产排程、科技 modifier 和玩家调度 UI 接入。
- 平民/生活对象合入：settlement jobs 已以 visual-only descriptor 合入同一 `THREE.Points` layer；后续要把更长期的 civilian agent 状态、迁徙、避难、通勤和岗位切换做成可持续模拟，而不是只显示 running job 采样。
- AI 开关：自动生活/战斗/规划地盘必须能关闭；关闭后仍保留本地规则模拟和玩家直接投放/操作。
- 局部 detail chunk：放大后再显示更多小兵细节，远景只显示聚合与少量点精灵。
