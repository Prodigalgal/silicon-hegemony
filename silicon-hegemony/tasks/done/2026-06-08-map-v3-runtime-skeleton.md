# Map V3 Runtime Skeleton

- 创建日期：2026-06-08
- 父任务：`tasks/done/2026-06-08-map-runtime-v3-total-rebuild-parent.md`
- 状态：done（原阶段完成）
- 2026-12-17 复核：骨架范围和 4 项验收已有实现记录；后续主发布入口改用独立 WebGL。

## 目标

建立不依赖旧全球边界缓存、不依赖 R3F 的 V3 最小运行时。

## Scope

- `src/map-v3/WorldMapV3Runtime.js`
- `src/components/MapRuntimeV3Bridge.jsx`
- `src/components/GameMap.jsx`
- `scripts/playwright-map-v3-smoke.mjs`
- `package.json`

## 验收

- [x] `node --check src/map-v3/WorldMapV3Runtime.js` 通过。
- [x] `node --check scripts/playwright-map-v3-smoke.mjs` 通过。
- [x] `npm test -- tests/map-v3/worldMapV3Runtime.test.js` 通过。
- [x] `BASE_URL=http://127.0.0.1:<port>/silicon-hegemony npm run playwright:map-v3` 通过。

## 2026-06-08 结果

- 骨架已接入 `GameMap.jsx`，支持 `?mapRuntime=v3`、`NEXT_PUBLIC_MAP_RUNTIME=v3` 和 localStorage runtime flag。
- `MapRuntimeV3Bridge.jsx` 提供 zoom/reset 控件、debug pill、selection dispatch 和 sandbox tool draft。
- `WorldMapV3Runtime.js` 提供 pixel atlas、grid buffer、territory point buffer、entity point buffer、CPU nearest picking、debug hook 和 dispose。
- V3 smoke 使用 5188 dev server 通过。

## 2026-06-08 玩法层扩展

- `WorldMapV3Runtime.js` 新增 descriptor-driven Mission route、strategic missile arc 和 combat effect layer。
- V3 仍使用 buffer/typed array，不创建大量 Object3D。
- `tests/map-v3/worldMapV3Runtime.test.js` 从 3 项扩到 9 项，覆盖 raw fallback 与 descriptor 契约。
- `scripts/playwright-assault-smoke.mjs` 增加 V3 combat effect 线/点和 descriptor debug 字段断言。

## 2026-06-08 动态层性能优化

- `WorldMapV3Runtime.js` 把 territory point、entity point、mission route、combat effect line/point 更新从重建 geometry 改成复用 buffer attribute。
- 动态层只在容量不足时扩容，平常用 `setDrawRange()` 控制可见顶点，降低 active mission 和高缩放拖动时的 GC/WebGL buffer 抖动。
- V3 debug 暴露 `mapV3BufferMode`、`mapV3BufferCapacities`、`mapV3DynamicBufferReallocations`。
- 修复 strategic missile arc 的 descriptor signature，避免只有战略打击 mission 时路线层不刷新。
- `tests/map-v3/worldMapV3Runtime.test.js` 扩到 11 项。
- `scripts/playwright-map-high-zoom-probe.mjs` 输出 V3 buffer mode/capacity/reallocation 调试字段。
- 新增 `scripts/playwright-map-v3-strategic-missile-smoke.mjs`，真实 UI 提交 `STRATEGIC_STRIKE` 并验证 `totalWarMissileArcCount > 0`。

## 2026-06-08 Entity Glyph Atlas

- V3 entity layer 改为 `pixel-atlas-point-sprite-shader`，仍保持单个 `THREE.Points` 批量层。
- 新增 `createMapV3EntityGlyphTexture()`，运行时用 CanvasTexture 生成 8 格 16x16 像素 atlas，不引入外部图片依赖。
- `buildMapV3EntityPointBuffers()` 新增 `glyphIndexes`、`hpRatios`、`stateCodes`，用于区分 unit/specialist/armor/supply/drone/missile/building/defense 和实体状态。
- `updateMapV3DynamicBufferGeometry()` 支持 scalar attribute，扩容后保留 `glyphIndex`、`hpRatio`、`stateCode` attributes。
- `tests/map-v3/worldMapV3Runtime.test.js` 扩到 14 项，覆盖 glyph atlas metadata、现代实体 glyph 分类和 scalar attribute 扩容。
- 新增 `scripts/playwright-map-v3-entity-glyph-smoke.mjs`，验证 V3 glyph atlas/style、entity summary 闭合和截图。

## 2026-06-08 Radar / Air-Defense Coverage

- V3 新增 radar、air-defense、strike coverage ring buffer，使用 `LineSegments + reusable BufferGeometry`，不为每个覆盖圈创建 Object3D。
- `buildMapV3CoverageRingBuffers()` 输出 source breakdown，区分 `airDefenseSources`、`radarSources`、`strikeSources`。
- Coverage source 先限定在军事相关实体：`air_defense_site`、`missile_silo`、`mobile_missile_launcher`、`drone`、`recon`；海量 `server_node` 后续应进入 cyber heatmap 或聚合层。
- `tests/map-v3/worldMapV3Runtime.test.js` 扩到 15 项，覆盖 coverage ring counts、source breakdown、dead/disabled 过滤和 buffer 长度。
- 新增 `scripts/playwright-map-v3-radar-air-defense-smoke.mjs`，验证 V3 coverage style/count/source breakdown/线段预算并保存截图。
- `scripts/playwright-map-high-zoom-probe.mjs` 输出 coverage debug 字段，验证拖动 reduced LOD 会隐藏 coverage layer。

## 2026-06-08 Default Gate

- `scripts/playwright-map-v3-strategic-missile-smoke.mjs` 截图后超时问题已修复，战略导弹 smoke 可稳定退出。
- 新增 `scripts/playwright-map-v3-default-gate-smoke.mjs`，专门验证默认候选路径：无 `?mapRuntime=v3`，无 `SILICON_HEGEMONY_MAP_RUNTIME` localStorage 强制值。
- Gate 读取 V3 debug、sandbox tools、coverage/glyph 字段，并验证高缩放拖动 reduced LOD。
- Gate 用 V3 2:1 像素战略平面、camera zoom 和 canvas bounding box 将 `readPickTargets()` 的经纬度反算为屏幕坐标，再执行真实 canvas 点击和 `DEPLOY_ENTITY` draft 验证。
- 当前还没有把 `GameMap.jsx` 的代码默认值永久切到 V3；default gate 需要在 `NEXT_PUBLIC_MAP_RUNTIME=v3` 的 production build 上通过后，再进入默认切换。

## 2026-06-08 WorldBox Pixel Agents

- V3 entity layer 在 glyph atlas 基础上新增 shader-driven animation，暴露 `mapV3EntityAnimationStyle=worldbox-pixel-sprite-shader-v1`。
- `buildMapV3EntityPointBuffers()` 新增 `animPhase`、`walkIntensity`，并输出 `animationSummary`、`positionSourceCounts`。
- Entity position 优先来自 `entity.position.longitude/latitude`，支持 `localX/localY` 局部偏移；没有显式位置时才回落到 territory center。
- Render loop 不再持续 60fps RAF，小兵动画使用 `ENTITY_ANIMATION_FRAME_INTERVAL_MS=83` 的低频 timer，只更新 shader uniform 时间。
- Reduced LOD 会清理 animation timer，并在拖拽期间隐藏 animated total-war entities。
- `tests/map-v3/worldMapV3Runtime.test.js` 扩到 17 项，覆盖动画属性、稳定 phase、显式位置优先级和 scalar attribute 扩容。
- `scripts/playwright-map-v3-entity-glyph-smoke.mjs` 增加动画 style/summary/time/source count 断言。

## 2026-06-08 Mission Entity Movement Contract

- `totalWarSandboxMissionSystem` 在 Mission running 阶段持续写入 assigned entity 的显式经纬度，V3 直接消费该位置渲染小兵。
- MOVE 和 ASSAULT 均覆盖真实插值；completion 阶段仍由 Mission 原逻辑迁移 `territoryId` 并重建索引，避免 mission 中途破坏地块归属查询。
- 旧 Mission 缺少 `metadata.entityOriginsById` 时，会从 source territory 和 entity local offset 生成 fallback origin，保证老存档/旧队列可以继续移动。
- `WorldMapV3Runtime.readDebug()` 暴露 moving/tracked entity samples；测试和 smoke 可以锁定某个 entity id，确认地图上的同一个小兵真的从起点移动到终点。
- `tests/map-v3/worldMapV3Runtime.test.js` 和 `tests/game/totalWarSandboxMissionSystem.test.js` 合计 33 项通过，覆盖 ASSAULT 接战前位置、fallback origin 和 V3 moving sample。
- `scripts/playwright-map-v3-entity-movement-smoke.mjs` 已在 5196 production server 通过真实玩家指令 smoke。

## 2026-06-08 Entity Direction / Action Frames

- V3 entity layer 新增 `facingOctant` 和 `actionCode` scalar attributes，仍保持单个 `THREE.Points` draw call。
- `facingOctant` 使用 V3 平面坐标推导 Mission target 方向，并保留显式 facing / heading / hash fallback。
- `actionCode` 使用 `0 idle / 1 walk / 2 attack / 3 work / 4 disabled / 5 death` 契约；`entity.state` 优先，Mission type 兜底。
- Shader 内用 `elapsedTime + animPhase + actionCode` 计算当前动作帧，不新增 CPU `actionFrame` buffer，避免动画帧推进触发全量 entity buffer 上传。
- `createMapV3EntityGlyphAtlasMetadata()` 暴露 action/direction metadata 和 `framesComputedInShader=true`，后续真实 spritesheet 可直接替换当前 shader 形变表现。
- `tests/map-v3/worldMapV3Runtime.test.js` 扩到 18 项，覆盖 Mission target facing、actionCode、action/direction metadata 和 scalar attribute 扩容。
- `scripts/playwright-map-v3-entity-glyph-smoke.mjs` 和 `scripts/playwright-map-v3-entity-movement-smoke.mjs` 已在 5196 production server 通过方向/动作帧断言。

## 2026-06-08 Real Entity Spritesheet Asset

- 新增确定性像素资产生成器 `scripts/generate-map-v3-entity-spritesheet.mjs`，并通过 `npm run map:v3-entity-spritesheet` 复现输出。
- 新增 `public/assets/map-v3/entities/map-v3-entity-spritesheet.png` 和 `.json`，真实 atlas 从一行 fallback 升级为 `glyph-frame-columns/action-direction-rows-v1`。
- Runtime 创建 entity layer 时先使用 Canvas fallback，随后异步加载 spritesheet metadata + PNG；加载成功只替换 `glyphAtlas` uniform、`atlasColumns`/`atlasRows` 和 debug metadata。
- Shader UV 采样支持多行 spritesheet：列为 `glyphIndex * 4 + frame`，行为 `actionCode * 8 + facingOctant`；fallback 仍兼容旧 `128x16` Canvas atlas。
- `tests/map-v3/worldMapV3Runtime.test.js` 扩到 19 项，覆盖真实 spritesheet metadata schema、尺寸闭合、glyph/action/direction 数量和行列布局。
- `scripts/playwright-map-v3-entity-glyph-smoke.mjs` 现在断言真实 asset loaded、entity layer 单 material/texture/budget、entity draw point count 未拆点，以及动画推进不增加 draw call / points / buffer reallocations。

## 2026-06-08 Modern Unit Signature Frames

- Entity spritesheet metadata 新增 `glyphFeatureSchema=modern-unit-signature-features-v1`，每个 glyph 都声明 `signatureFeatures`、`frameTags` 和 `featureRects`。
- 生成器强化了各兵种 frame：步兵枪口、坦克炮口/履带、无人机旋翼/腹部打击、导弹车尾焰、防空扫描/拦截、补给车修理和建筑窗口/工厂火花。
- `normalizeMapV3EntitySpritesheetMetadata()` 保留 feature schema 和 glyph metadata，浏览器 debug 可直接暴露这些合同。
- `tests/map-v3/worldMapV3Runtime.test.js` 扩到 20 项，新增 PNG 解码和 feature rect alpha 采样，确保关键现代兵种动作不是纯 metadata 声明。
- `scripts/playwright-map-v3-entity-glyph-smoke.mjs` 断言运行时 asset metadata 包含 unit/armor/drone/missile/defense 的关键 feature，同时继续验证 draw call / point / buffer reallocation 不增加。

## 2026-06-08 Event-Driven Entity Action Pulses

- `WorldMapV3Runtime` 现在消费 `totalWarDescriptors.entityActionDescriptors`，把 combat event / Mission event 派生出的动作脉冲写入 entity scalar buffer。
- Active action descriptor 会覆盖实体 `actionCode`、`facingOctant` 和 `walkIntensity`，让步兵开火、导弹发射/命中、防空拦截、建设维修进入对应 attack/work spritesheet 行。
- Debug samples 新增 `actionKind`、`actionSource`、`actionEventId`、`actionUntilMs`，浏览器 smoke 可以追踪某个小兵为什么正在播放攻击帧。
- Entity signature 纳入 active descriptor key，render snapshot 只在 combat action pulse 活跃/过期边界刷新，避免 idle 地图随 simulation tick 抖动。
- `tests/map-v3/worldMapV3Runtime.test.js` 扩到 21 项，覆盖 idle missile/defense 被 descriptor 切到 `actionCode=2`，以及 action TTL 过期后回到 idle。
- `scripts/playwright-map-v3-entity-movement-smoke.mjs`、`scripts/playwright-map-v3-strategic-missile-smoke.mjs` 和 `scripts/playwright-assault-smoke.mjs` 都会断言真实战斗/导弹链路产生 V3 attack action sample。

## 2026-06-08 Missile Intercept Smoke

- 新增 `src/services/gameDiagnostics.js`，把可执行的战略打击候选从 `GameLoopController` 中拆成纯函数，方便单测和 smoke 复用。
- `render_game_to_text()` 暴露 `strategicStrikeCandidates`、recent combat events 和 mission battle report 拦截摘要，支持浏览器端从真实沙盘状态挑选有防空阵地的目标。
- `window.submitPlayerOperationsForTest()` 仅作为测试 hook 提供，Playwright 仍通过 `submitPlayerOperations` thunk 进入真实玩家操作链路。
- `scripts/playwright-map-v3-missile-intercept-smoke.mjs` 会提交带 `interception_policy=force_intercept` 的战略打击，等待 missile arc、推进模拟、确认 `MISSILE_INTERCEPTED`，再断言防空阵地 V3 tracked sample 进入 `actionCode=2` attack。
- `tests/services/gameLoopController.test.js` 覆盖 diagnostic candidates；`tests/game/totalWarSandboxMissionSystem.test.js` 覆盖强制拦截 battle report、interceptor ids 和目标未受损。
- 5196 production server 上 `playwright:map-v3-missile-intercept` 与原 `playwright:map-v3-strategic-missile` 均通过，证明拦截 smoke 与普通命中路径可以并存。

## 2026-06-09 Coverage-Based Air Defense Network

- 新增 `src/game/strategicCoverage.js`，让 V3 coverage ring 和战略导弹拦截共用同一份战略平面半径配置。
- `WorldMapV3Runtime.mapPositionFromLonLat()` 现在转发到 `strategicMapPositionFromLonLat()`，保持 V3 2:1 像素战略平面和 gameplay coverage 尺度一致。
- `buildMapV3CoverageRingBuffers()` 保留全量 `coverageCounts` 作为规则/诊断规模，同时新增 `renderedCoverageCounts` 和 `renderedRingCount`，避免全量防空网络直接变成几千条线段。
- Debug 新增 `mapV3CoverageRenderedCounts`、`mapV3CoverageRenderedRingCount`、`mapV3CoverageRingRenderLimit`，Playwright 可同时断言“规则层全量”和“渲染层预算”。
- `scripts/playwright-map-v3-radar-air-defense-smoke.mjs` 改为检查 rendered coverage budget，继续保证 coverage layer 不退回海量逐节点绘制。
- `scripts/playwright-map-v3-missile-intercept-smoke.mjs` 会追踪跨地块 coverage 防空站，证明防空网络规则和 V3 action frame 均生效。

## 2026-06-09 Interceptor Ammo / Saturation

- `strategicCoverage` 新增 `STRATEGIC_INTERCEPTOR_DEFAULT_AMMO=4`、`STRATEGIC_INTERCEPTOR_DEFAULT_COOLDOWN_MS=4000` 和 `STRATEGIC_INTERCEPTOR_MAX_ENGAGEMENTS_PER_STRIKE=4`。
- 防空 selector 会按 `metadata.interceptorAmmo` 与 `metadata.interceptorCooldownUntilMs` 过滤 ready interceptor；旧实体无 metadata 时按默认值兼容。
- 战略打击 Mission metadata 支持 `salvoSize`，玩家 action 中的 `salvo_size` 会从 test/player operation 通路进入 Mission。
- 拦截交战会写 `interceptorAmmoSpent`、`interceptSaturation`，同时把参与拦截的防空实体扣弹并写入冷却时间。
- 齐射饱和作为 mission 层 modifier 乘到最终拦截概率上，不修改 `strategicWeaponCatalog` 的基础武器/规避公式。
- Missile intercept smoke 已验证 `salvo_size=3`、4 个防空阵地参与、多地块 attack pulse 和战报字段闭合。

## 2026-06-09 Radar-Gated Interception

- `strategicCoverage` 新增 radar selector，敌方 `missile_silo`、`mobile_missile_launcher`、`drone`、`recon` 的 radar coverage 可以为同阵营跨地块防空提供探测授权。
- 跨地块 interceptor 必须有同 faction radar track 才会进入 mission interceptor list；同地块 interceptor 走 `local_fire_control`，不依赖外部雷达。
- `interceptorCoverage` 现在包含 `detectionCoverage`，diagnostic/smoke 可看到 `detectionKind`、`radarEntityIds`、`radarSourceTerritoryIds` 和 `radarTrackCount`。
- Strategic strike battle report 和 `MISSILE_INTERCEPTED` event 新增 `radarDetection`，把雷达发现链写进规则结果而不是只停留在地图可视化。
- Missile intercept smoke 已验证 candidate、battleReport 和 intercept event 均包含 `radar_network` 与 radar ids。

## 2026-06-09 Interceptor Resupply Economy Tick

- `advanceEconomySimulation()` 会在 settlement economy tick 中给同地块 `air_defense_site` 补拦截弹，来源是 settlement `storage.ammunition`，目标是 entity `metadata.interceptorAmmo`。
- 补弹只作用于同阵营、非死亡/非 disabled、冷却结束且 ammo 少于默认 4 发的防空阵地；本轮不做补给车 cargo / load-unload。
- 补弹会写 `interceptorAmmoSourceSettlementId`、`interceptorResuppliedAtMs`、settlement `interceptorResupplySummary` 和 economy `interceptor_resupply` recent event。
- `render_game_to_text()` 新增/扩展 `interceptorResupplyDiagnostics`，从 economy recent 与 settlement summary 合并补弹证据；`interceptorCoverage` 暴露补弹来源和时间。
- `GameLoopController.advanceTime()` 测试钩子改为异步返回 before/after/payload，并在手动推进时避让自动 tick；diagnostic 读 Redux 当前 game state，避免读到 React ref 旧状态。
- `RealtimeSimulationEngine` 克隆策略把“经济 tick 将补弹的防空实体”加入可写 entity set，修复生产浏览器 smoke 中 frozen entity metadata 写入失败。
- `playwright:map-v3-missile-intercept` 已验证真实拦截后的经济补弹：跨地块防空站消耗到 3 发后，经 settlement ammunition 补回 4 发，并重新出现在 ready coverage。
