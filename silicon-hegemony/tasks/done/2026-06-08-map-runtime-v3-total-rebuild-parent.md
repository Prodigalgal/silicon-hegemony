# 地图 Runtime V3 彻底重做大父任务

- 创建日期：2026-06-08
- 状态：superseded（旧方案归档）
- 2026-12-17 复核：旧 V3 默认门禁已经通过，后续主发布改用独立 WebGL。旧资源物理删除不随此归档执行，仍仅保留为历史风险。
- 需求：`docs/requirements/2026-06-08-map-runtime-v3-total-rebuild.md`
- 决策：`docs/decisions/2026-06-08-map-runtime-v3-total-rebuild-technical-choice.md`

## Done Definition

- [x] V3 runtime 可通过 `?mapRuntime=v3` 独立打开。
- [x] V3 high zoom smoke 通过。
- [x] 默认 world view 不渲染全球 polygon mesh。
- [x] 缩放越高拖动灵敏度越低。
- [x] V3 支持地块 hover/click/selection。
- [x] V3 支持玩家地图工具 draft 基础接口。
- [x] V3 至少显示政治像素纹理、地块中心点、基础 Total War 对象计数。
- [x] 后续分块、单位 glyph、导弹轨迹和 combat effect 有明确子任务。
- [x] progress.md 同步每轮推进和验证结果。

## P0 当前证据

- `GpuGlobeMap.jsx` 约 `3658` 行，职责过多。
- `WorldMapRuntime.js` 约 `1291` 行，仍以 globe/boundary/center buffer 为主。
- V2 虽然显著降低 triangles，但拖动 p95 仍在 `50ms` 左右波动。
- 用户明确允许把地图作废重做。

## P1 V3 技术骨架

- [x] 新建 `src/map-v3/WorldMapV3Runtime.js`。
- [x] 新建 `src/components/MapRuntimeV3Bridge.jsx`。
- [x] `GameMap.jsx` 支持 `mapRuntime=v3`。
- [x] `render_map_v3_to_text()` 和兼容 `render_map_to_text()`。
- [x] `playwright:map-v3`。

## 2026-06-08 首轮实现记录

- 新增 V3 plain Three.js runtime，默认使用 OrthographicCamera 和 2:1 pixel strategic plane。
- V3 世界远景使用 `512x256` pixel atlas + nearest filtering，不加载旧全球 boundary/fill 缓存。
- V3 地块中心与 Total War 实体使用 `THREE.Points` buffer 层。
- V3 拖动期间进入 `interactionLod=reduced`，隐藏 grid、territory points 和 entity points，只保留 world texture。
- V3 缩放越高拖动灵敏度越低：本轮 smoke 中 `zoomPercent=2` 时 `dragSensitivity=0.983`，`zoomPercent=98` 时 `dragSensitivity=0.177`。
- `playwright:map-v3` 通过：high zoom normal `rendererDrawCalls=4`、`rendererTriangles=2`、`rendererPoints=23276`；drag reduced `rendererDrawCalls=1`、`rendererTriangles=2`、`rendererPoints=0`、p95 RAF gap `33ms`。
- 本轮尝试改派 4 个 subagent 做 V3 审计，但全部因 workspace credits 耗尽报错，后续改由主线程推进。

## P2 世界纹理与交互

- [x] Pixel political atlas。
- [x] 地块中心点 buffer。
- [x] CPU nearest picking。
- [x] 鼠标滚轮/按钮缩放。
- [x] 拖动灵敏度随 zoom 降低。
- [x] territory/entity/route/effect 动态 buffer 复用，避免高频 dispose/new geometry。

## P3 玩法层

- [x] 单位/载具/建筑 glyph atlas。
- [x] 类世界盒子像素小兵 shader 动画。
- [x] Mission route layer。
- [x] Strategic missile arc layer。
- [x] Strategic missile browser smoke。
- [x] Combat effect layer。
- [x] Radar/air-defense coverage layer。

## 2026-06-08 第二轮实现记录

- V3 route/effect 玩法层接入 `buildTotalWarSandboxDescriptors()`，优先消费 `marchTrailDescriptors`、`missionDescriptors` 和 `combatEffectDescriptors`，raw mission/event 派生只保留为 fallback。
- 新增 V3 `LineSegments` mission route layer，用 `totalWarMarchTrailStyle=pixel-plane-line-buffer` 暴露调试。
- 新增 V3 strategic missile arc，从 active `STRATEGIC_STRIKE` mission descriptor 生成 `pixel-plane-arc-buffer`。
- 新增 V3 combat effect `LineSegments + Points` 层，用 descriptor 的 projectile/impact/missile effect 契约派生。
- V3 debug 新增 `totalWarDescriptorVersion`、`totalWarMissionRouteSegmentCount`、`totalWarMissionRouteStyle`、`totalWarCombatEffectStyle`、`totalWarCombatEffectTypeCounts`。
- Heisenberg subagent 只读审计建议：V3 route/effect/missile 应尽快走 descriptor，避免 raw event 字段分叉；本轮已采纳。
- `MAP_RUNTIME=v3` assault smoke 通过，真实页面提交 ASSAULT 后能看到 V3 Mission 路线，并在交火阶段验证 V3 combat effect 线/点层。

## 2026-06-08 第三轮实现记录

- V3 territory point、entity point、mission route、combat effect line/point 层改为 reusable `BufferGeometry + BufferAttribute`。
- 动态层更新改用 typed-array copy、`DynamicDrawUsage`、`addUpdateRange()` 和 `geometry.setDrawRange()`，只在超过容量时扩容，不再每次 update `dispose()` / `new BufferGeometry()`。
- V3 debug 新增 `mapV3BufferMode=reusable-buffer-attributes-draw-range`、`mapV3BufferCapacities` 和 `mapV3DynamicBufferReallocations`，方便后续 smoke 观察是否仍在抖动分配。
- 修复 V3 mission route signature：当只有 `STRATEGIC_STRIKE` mission descriptor、没有 march trail 时，也会触发导弹弧线刷新。
- `tests/map-v3/worldMapV3Runtime.test.js` 新增 reusable dynamic buffer 契约测试，覆盖 geometry 引用复用、drawRange 更新和超容量扩容。
- Helmholtz subagent 新增 `scripts/playwright-map-v3-strategic-missile-smoke.mjs` 和 `playwright:map-v3-strategic-missile`，真实 UI 选择战略打击并断言 V3 导弹弧线 debug。
- 本轮在独占 5193 production server 上跑通 `playwright:map-v3`、`MAP_RUNTIME=v3 playwright:assault` 和 `playwright:map-v3-strategic-missile`。

## 2026-06-08 第四轮实现记录

- V3 entity layer 从普通 `PointsMaterial` 升级为 pixel atlas point-sprite shader，保持单个 `THREE.Points` draw call。
- 新增 8 格 `16x16` glyph atlas：unit、specialist、armor、supply、drone、missile、building、defense。
- V3 entity dynamic buffer 新增 `glyphIndex`、`hpRatio`、`stateCode` 标量属性，支持后续用血量/移动/攻击/禁用状态驱动像素表现。
- V3 debug 新增 `mapV3EntityGlyphAtlas`、`mapV3EntityGlyphStyle=pixel-atlas-point-sprite-shader`，并保留 `totalWarEntityGlyphAtlas`、`totalWarEntityGlyphStyle` 兼容字段。
- 新增 `scripts/playwright-map-v3-entity-glyph-smoke.mjs` 和 `playwright:map-v3-entity-glyph`，按 Mencius subagent 的 smoke 契约验证 glyph atlas/style/debug。
- Mencius subagent 只读新增 `tasks/done/2026-06-08-map-v3-entity-glyph-smoke.md`，后续脚本已由主线程落地。

## 2026-06-08 第五轮实现记录

- V3 新增 `pixel-plane-coverage-ring-buffer` coverage layer，用 `THREE.LineSegments` 承载 radar、air-defense 和 strike coverage rings。
- Coverage source 保持现代战争语义：`air_defense_site` 贡献防空圈，`missile_silo` / `mobile_missile_launcher` 贡献雷达/打击圈，避免把海量 `server_node` 逐个画成圆圈。
- V3 debug 新增 `mapV3CoverageCounts`、`mapV3CoverageStyle`、`rendersRadarCoverage`、`rendersAirDefenseCoverage`、`rendersStrikeCoverage`，并保留 `totalWarCoverageCounts` / `totalWarCoverageStyle` 兼容字段。
- Coverage layer 进入 reduced LOD 后隐藏；高缩放拖动期间 `rendererLines=0`、`rendererPoints=0`、`rendererDrawCalls=1`。
- `updateDynamicBuffer()` 修复漏传 scalar attributes 的问题，确保 entity glyph shader 的 `glyphIndex`、`hpRatio`、`stateCode` 会真正更新。
- Fermat subagent 只读新增 `tasks/done/2026-06-08-map-v3-radar-air-defense-smoke.md` smoke 契约；主线程已落地 `scripts/playwright-map-v3-radar-air-defense-smoke.mjs` 和 `playwright:map-v3-radar-air-defense`。
- 本轮真实 smoke 先暴露出 server node coverage 误把 3931 个节点画成 314898 条线，随后已改为军事 coverage source whitelist，复验降至 `rendererLines=418`、`mapV3CoverageCounts.total=10`。

## 2026-06-08 第六轮实现记录

- 修复 `scripts/playwright-map-v3-strategic-missile-smoke.mjs` 截图后超时的问题。
- Strategic missile smoke 改为预置 `SILICON_HEGEMONY_CONFIG_V1` 的德国/Niedersachsen 开局配置，保留真实 UI 提交战略打击流程，同时避开 Setup 巨型地区下拉。
- 新增可选 trace 和 watchdog，便于定位 Playwright/Chromium 卡点并避免残留进程污染后续 smoke。
- 5195 production server 上 `playwright:map-v3-strategic-missile` 已稳定通过：约 `14.4s`，`totalWarMissileArcCount=2`，`totalWarMissileArcStyle=pixel-plane-arc-buffer`，玩家指令 `accepted=1`。
- Huygens subagent 只读新增 `tasks/done/2026-06-08-map-v3-next-slice-readiness.md`，建议下一刀优先做默认 runtime 切 V3 前的 smoke gate。

## 2026-06-08 第七轮实现记录

- 复验 5195 production server：`playwright:map-v3` 通过，98% 高缩放 `rendererTriangles=2`、`rendererLines=418`、`rendererPoints=23270`，拖动 reduced LOD `rendererDrawCalls=1`、`rendererLines=0`、`rendererPoints=0`、`dragSensitivity=0.177`。
- 复验 `playwright:map-v3-radar-air-defense` 通过，coverage 仍限定在军事源，`rendererLines=578`，没有回退到 server node 海量圆圈。
- 复验 `MAP_RUNTIME=v3 playwright:assault` 通过，真实玩家进攻 `Niedersachsen, Germany -> Bremen, Germany`，V3 行军/交火链路未回退。
- 新增 `tasks/done/2026-06-08-map-v3-default-smoke-gate.md`。
- 新增 `scripts/playwright-map-v3-default-gate-smoke.mjs` 和 `playwright:map-v3-default-gate`，用于验证无 `?mapRuntime=`、无 `SILICON_HEGEMONY_MAP_RUNTIME` localStorage override 时的 V3 默认候选路径。
- Default gate 覆盖首局 V3 debug、无全球 polygon mesh、entity glyph、coverage ring、地图 sandbox tools、真实 canvas 点击、投放草稿、高缩放拖动降级、单 canvas 和控制台洁净。
- 修复 `GameMap.jsx` 默认 runtime env 读取方式，改为 `process.env.NEXT_PUBLIC_MAP_RUNTIME`，确保 Next 客户端生产构建可静态注入默认 runtime。
- `NEXT_PUBLIC_MAP_RUNTIME=v3 npm run build` 后，在 5196 production server 上 `playwright:map-v3-default-gate` 通过；默认候选路径无 query/localStorage override，真实点击 `Central, Ghana` 并生成 `DEPLOY_ENTITY` draft，高缩放拖动 reduced LOD p95 RAF gap `50ms`。

## 2026-06-08 第八轮实现记录

- 新增 `tasks/done/2026-06-08-map-v3-worldbox-pixel-agents.md`，把“小兵会动起来”拆成当前 shader 动画、显式位置、真实行军插值、spritesheet 和 AI 开关后续缺口。
- V3 entity shader 新增 `elapsedTime`、`animPhase`、`walkIntensity`，以 12fps 左右低频 tick 驱动 breathing、walking bob、side sway 和 attack pulse。
- `buildMapV3EntityPointBuffers()` 优先消费 `entity.position.longitude/latitude`，再 fallback 到 territory center；同地块实体可通过 `localX/localY` 拉开，避免全部钉在中心。
- V3 debug 新增 `mapV3EntityAnimationStyle=worldbox-pixel-sprite-shader-v1`、`mapV3EntityAnimationSummary`、`mapV3EntityPositionSourceCounts`、`mapV3EntityAnimationTime` 和兼容字段。
- 高缩放拖拽进入 reduced LOD 后会暂停 entity animation timer，并隐藏 entity/coverage/line layers，防止像素小兵动画把地图重新拖卡。
- Carver subagent 只读审计建议：先用 shader uniform 时间和 per-entity phase 做小兵动效，避免 CPU 每帧上传 entity buffer；本轮已采纳。
- 5196 production server 上 `playwright:map-v3-entity-glyph` 通过：`active=5739`、`shaderDriven=true`、`explicitPosition=18730`、`rendererPoints=23291`。
- 5196 production server 上 `playwright:map-v3-default-gate` 通过：高缩放拖拽 reduced LOD `rendererDrawCalls=1`、`rendererPoints=0`、`rendersTotalWarEntities=false`、p95 RAF gap `50ms`。
- 5196 production server 上 `playwright:map-v3` 通过：高缩放 `dragSensitivity=0.177`，拖拽 reduced LOD p95 RAF gap `33ms`。

## 2026-06-08 第九轮实现记录

- `advanceTotalWarSandboxMissions()` 在 running 阶段持续更新 assigned entity 的 `position.longitude/latitude`，MOVE 和 ASSAULT 都不再只在完成瞬间迁移实体。
- Mission position interpolation 会优先使用 `mission.metadata.entityOriginsById`，旧 Mission 缺失 origin 时从 source territory 和实体 `localX/localY/altitude` 构造稳定 fallback 起点。
- V3 entity sample 排序优先展示 mission/moving/attacking 单位和载具，避免 movement debug 在 1.8 万个建筑点里被挤掉。
- V3 debug 新增 `mapV3MovingEntitySamples`、`totalWarMovingEntitySamples`、`mapV3TrackedEntitySamples`、`totalWarTrackedEntitySamples`，Playwright 可通过 `window.__siliconHegemonyMapV3TrackedEntityIds` 追踪指定实体。
- `render_game_to_text()` 新增 `movementCandidates` 和 `missionDiagnostics`，用于真实 UI smoke 从玩家指令找到 accepted mission 与 assigned entity。
- 新增 `scripts/playwright-map-v3-entity-movement-smoke.mjs` 和 `playwright:map-v3-entity-movement`，在无 LLM、local rules 开局下提交真实玩家 ATTACK/MOVE，并断言同一实体坐标发生变化。
- Noether subagent 只读审计建议：mission 期间只改 `position`，不要提前改 `territoryId`/索引；本轮已采纳，完成后再由 Mission 原有 completion path 迁移实体归属。
- 5196 production server 上 `playwright:map-v3-entity-movement` 通过：`Niedersachsen, Germany -> Brandenburg, Germany`，追踪实体 `initial:niedersachsen_germany:infantry:5` 从 `52.416891, 11.922772` 到 `52.171415, 13.889575`，最终进入目标地块。
- 复验 5196 production server：`playwright:map-v3-default-gate` 通过，默认 V3 路径高缩放拖拽仍降级到 `rendererDrawCalls=1`；`playwright:map-v3` 通过，高缩放 `dragSensitivity=0.177`。

## 2026-06-08 第十轮实现记录

- V3 entity layer 新增 `facingOctant` 和 `actionCode` scalar attributes，保持单个 `THREE.Points + ShaderMaterial` 批量层。
- `facingOctant` 采用八向契约：`0=E, 1=NE, 2=N, 3=NW, 4=W, 5=SW, 6=S, 7=SE`，优先由 Mission target 平面方向推导，fallback 到显式 facing / entity heading / 稳定 hash。
- `actionCode` 采用动作契约：`0 idle, 1 walk, 2 attack, 3 work, 4 disabled, 5 death`；`entity.state` 优先，Mission type 只作兜底。
- 动作帧不作为 CPU 每实体动态 attribute 上传，而是在 shader 内用 `elapsedTime + animPhase + actionCode` 计算，避免每 83ms 重传全量 entity buffer。
- V3 debug 新增 `mapV3EntityActionFrameStyle=octant-action-frame-shader-v1`、`mapV3EntityDirectionStyle=mission-target-octant-v1`、`mapV3EntityActionFrameSummary`、`mapV3EntityDirectionSummary`；moving/tracked samples 暴露 `actionCode` 和 `facingOctant`。
- `render_game_to_text()` 的 movement/assault candidates 新增来源/目标经纬度，便于真实 smoke 计算目标方向。
- Hubble subagent 只读审计建议：只新增极少 scalar、不要用 CPU actionFrame attribute、shader 内计算 frame、signature 纳入 mission target；本轮已采纳。
- 5196 production server 上 `playwright:map-v3-entity-glyph` 通过：action/direction metadata 完整，`framesComputedInShader=true`，动画推进不增加 `rendererDrawCalls`、`rendererPoints` 或 dynamic buffer reallocations。
- 5196 production server 上 `playwright:map-v3-entity-movement` 通过：真实玩家 ATTACK 行军阶段 tracked entity `actionCode=1`、`facingOctant=0`，完成后回到 `actionCode=0` idle。

## 2026-06-08 第十一轮实现记录

- 新增 `scripts/generate-map-v3-entity-spritesheet.mjs` 和 `npm run map:v3-entity-spritesheet`，用确定性代码生成 V3 现代像素 entity spritesheet。
- 新增 `public/assets/map-v3/entities/map-v3-entity-spritesheet.png` 与 `.json`，尺寸 `512x1024`，`16x16` tile，`32` columns，`64` rows，覆盖 8 个 glyph、6 个 action、8 个 facing direction。
- `WorldMapV3Runtime` 保留 Canvas fallback，浏览器侧异步加载 PNG + JSON；加载成功后只替换 shader uniform texture 和 debug metadata，不重建 `THREE.Points`、geometry 或 material。
- Entity shader 的 UV 采样升级为 `glyphIndex * 4 + frame` 列、`actionCode * 8 + facingOctant` 行，继续在 shader 内计算 frame。
- V3 debug 新增 `mapV3EntityGlyphAtlasSource=asset`、`mapV3EntityGlyphAtlasStatus=loaded`、`mapV3EntityDrawPointCount`、`mapV3EntityLayerDrawCallBudget=1`、`mapV3EntityMaterialCount=1`、`mapV3EntityTextureCount=1`。
- `public/assets/asset-manifest.json` 和 `docs/assets/2026-05-02-generated-vfx-prompts.md` 已登记 spritesheet 资产来源、尺寸和用途。
- Newton subagent 只读审计建议：保留 fallback、异步 asset load、单 material/uniform 替换、smoke 守 draw call / reallocation；本轮已采纳。
- 5196 production server 上 `playwright:map-v3-entity-glyph` 通过：spritesheet asset loaded，entity draw points 等于 totalWarEntityCount，动画推进不增加 draw call / points / buffer reallocations。
- 5196 production server 上 `playwright:map-v3-entity-movement` 通过：真实玩家 ATTACK 后 tracked entity 仍输出 action/facing，并保持 spritesheet asset loaded。

## 2026-06-08 第十二轮实现记录

- V3 entity spritesheet metadata 新增 `glyphFeatureSchema=modern-unit-signature-features-v1`、每 glyph `signatureFeatures`、`frameTags` 和 `featureRects`。
- 第一版现代兵种专属像素动作落地：步兵 `rifle-muzzle-flash`、坦克 `cannon-muzzle-flash / track-tread-cycle / turret-recoil`、无人机 `rotor-spin-cycle / belly-strike-flash`、导弹车 `rocket-exhaust / launcher-rail`、防空 `radar-sweep / interceptor-flash`、补给车和建筑也有对应工作/窗口特征。
- `tests/map-v3/worldMapV3Runtime.test.js` 新增 PNG 解码与 `featureRects` alpha 采样，避免“metadata 写了但图没画”的假通过。
- `scripts/playwright-map-v3-entity-glyph-smoke.mjs` 新增浏览器运行时 metadata 断言，验证 asset atlas 暴露现代兵种特征 schema 和关键 glyph feature，同时继续守单 material/texture/draw budget。
- Anscombe subagent 只读审计指出 metadata/图像可能脱节，并建议 feature rect + smoke/单测验证；本轮已采纳。
- 验证：`npm test -- tests/map-v3/worldMapV3Runtime.test.js tests/game/totalWarSandboxMissionSystem.test.js` 通过 36 项，`npm run lint` 通过，5196 production server 上 `playwright:map-v3-entity-glyph` 通过。

## 2026-06-08 第十三轮实现记录

- `buildTotalWarSandboxDescriptors()` 升级到 descriptor version 2，新增 `entityActionDescriptors`，把 Mission 和 combat event 转成实体级短动作脉冲。
- Combat event 会驱动 source/target 相关实体进入 `attack`：`shot_fired`、`hit`、`miss`、`out_of_range`、`missile_launched`、`missile_intercepted`、`strategic_impact`；建设/维修 Mission 和 building damage 可进入 `work`。
- `MISSILE_INTERCEPTED` 事件补充 `interceptorEntityIds`，避免后续防空拦截动作只能靠事件 source fallback 猜。
- V3 entity buffer 在构建时索引 active action descriptor，按优先级覆盖 `actionCode`、`facingOctant` 和 `walkIntensity`，tracked/moving samples 暴露 `actionKind`、`actionSource`、`actionEventId` 和 `actionUntilMs`。
- `renderSnapshotSelectors` 新增 combat action pulse signature，只在动作脉冲活跃/过期边界更新地图签名，避免 arbitrary `simulationTimeMs` 触发常态地图重渲染。
- Rawls subagent 只读审计建议：descriptor 由 simulation 派生、runtime 只消费；combat/missile/construction event 都走同一 action descriptor 合同。本轮已采纳。
- 验证：`npm run lint` 通过；`npm test -- tests/map-v3/worldMapV3Runtime.test.js tests/three/totalWarSandboxDescriptors.test.js tests/game/totalWarSandboxMissionSystem.test.js tests/store/renderSnapshotSelectors.test.js` 通过 50 项；`NEXT_PUBLIC_MAP_RUNTIME=v3 npm run build` 通过。
- 5196 production server 上 `playwright:map-v3-entity-glyph`、`playwright:map-v3-entity-movement`、`playwright:map-v3-radar-air-defense`、`playwright:map-v3-strategic-missile` 和 `MAP_RUNTIME=v3 playwright:assault` 均通过；移动 smoke 证明步兵 combat event 进入 `actionCode=2` attack，战略导弹 smoke 证明发射实体进入 attack pulse。

## 2026-06-08 第十四轮实现记录

- Ampere subagent 只读审计了战略打击拦截链路，确认 `MISSILE_LAUNCHED -> getStrategicInterceptors -> calculateStrategicInterceptionChance -> MISSILE_INTERCEPTED` 已有基础，但缺少稳定 smoke 和可追踪防空实体样本。
- `playerCommandIntentAdapter` 和 Mission metadata 新增可选 `interceptionPolicy`，仅支持 `force_intercept` / `force_impact` 调试策略；普通玩家流程仍走原概率拦截。
- `completeStrategicStrikeMission()` 现在通过 `resolveStrategicInterceptionRoll()` 统一处理拦截投掷，强制策略只在有可拦截武器和目标防空阵地时生效，旧存档 metadata 缺失保持兼容。
- 新增 `src/services/gameDiagnostics.js`，从当前沙盘状态派生 `strategicStrikeCandidates`，优先列出有人类发射平台、敌方目标、防空阵地和估算拦截概率的候选。
- `render_game_to_text()` 暴露 `strategicStrikeCandidates`、mission battle report 拦截字段、`recentCombatEvents` 和 `combatEventCounts.missileIntercepts`，同时提供 `window.submitPlayerOperationsForTest()` 让 smoke 走真实 Redux/player-operation 路径。
- 新增 `scripts/playwright-map-v3-missile-intercept-smoke.mjs` 和 `playwright:map-v3-missile-intercept`，在无 AI 依赖的德国/Niedersachsen 开局中提交真实 `STRATEGIC_STRIKE`，强制触发防空拦截，并追踪发射井/防空阵地的 V3 attack action sample。
- 验证：`npm test -- tests/game/playerCommandIntentAdapter.test.js tests/game/totalWarSandboxMissionSystem.test.js tests/services/gameLoopController.test.js tests/three/totalWarSandboxDescriptors.test.js tests/map-v3/worldMapV3Runtime.test.js tests/store/renderSnapshotSelectors.test.js` 通过 60 项；`npm run lint` 通过；`NEXT_PUBLIC_MAP_RUNTIME=v3 npm run build` 通过。
- 5196 production server 上 `playwright:map-v3-missile-intercept` 通过：`missile_intercepted` 事件携带 `interceptorEntityIds`，防空阵地 tracked sample 为 `actionCode=2`、`actionKind=attack`、`actionSource=combat_event`，combat effect counts 为 `missile_intercept=1`、`missile_launch=1`。
- 同一 server 上 `playwright:map-v3-strategic-missile` 复验通过，普通战略打击未被调试策略污染，命中路径仍能让发射实体进入 attack pulse。

## 2026-06-09 第十五轮实现记录

- Lovelace subagent 只读审计了防空覆盖接线点，确认当前拦截只看目标地块内 `air_defense_site`，而 V3 coverage 半径是渲染私有常量，建议抽到 game 层共享，避免 mission 和 diagnostics 分叉。
- 新增 `src/game/strategicCoverage.js`，统一 2:1 战略平面坐标、`airDefense/radar/strike` coverage 半径、实体 coverage 解析和 `selectStrategicInterceptorsForMission()`。
- `completeStrategicStrikeMission()` 的 interceptor 选择从“目标地块内防空”升级为“敌方非死亡防空阵地覆盖目标地块中心”，同地块防空继续兼容为距离 `0`。
- `gameDiagnostics.buildStrategicStrikeDiagnosticCandidates()` 改用同一套 coverage selector，并在候选中暴露 `interceptorCoverage`，包括 `entityId`、`sameTerritory`、`distance`、`radius`、source/target territory。
- V3 coverage ring 改为读取 `resolveStrategicEntityCoverage()`，地图显示和玩法规则使用同源半径。
- 为避免共享规则后全量防空圈把地图再次拖卡，`WorldMapV3Runtime` 保留全量 `mapV3CoverageCounts`，但新增预算化 `mapV3CoverageRenderedCounts` / `mapV3CoverageRenderedRingCount` / `mapV3CoverageRingRenderLimit=40`，实际只绘制代表 coverage rings。
- `scripts/playwright-map-v3-missile-intercept-smoke.mjs` 收紧为必须验证跨地块 coverage 防空实体参与 `MISSILE_INTERCEPTED` 且该实体进入 V3 combat-event `attack` 帧。
- 验证：`npm test -- tests/game/strategicWeaponCatalog.test.js tests/game/totalWarSandboxMissionSystem.test.js tests/services/gameLoopController.test.js tests/map-v3/worldMapV3Runtime.test.js` 通过 49 项；`npm run lint` 通过；`NEXT_PUBLIC_MAP_RUNTIME=v3 npm run build` 通过。
- 5196 production server 上 `playwright:map-v3-missile-intercept` 通过：真实战略打击触发多层防空网络拦截，跨地块 `Thüringen, Germany` 防空阵地被事件包含并进入 `actionCode=2` attack；`interceptChance=0.72`。
- 同一 server 上 `playwright:map-v3-radar-air-defense` 通过：coverage debug 保持全量/渲染计数闭合，默认样本 `mapV3CoverageRenderedRingCount=10`、`mapV3CoverageRingRenderLimit=40`、`rendererLines=418`。
- 同一 server 上 `playwright:map-v3-strategic-missile` 通过：普通战略导弹链路仍可运行，发射实体进入 attack pulse。

## 2026-06-09 第十六轮实现记录

- Avicenna subagent 只读审计了拦截弹库存/冷却/饱和攻击接线点，建议继续使用 `WorldEntity.metadata`，不 bump schema；本轮已采纳并关闭 subagent。
- `strategicCoverage` 新增防空默认弹药、冷却和 ready 过滤；无弹或仍在冷却的防空阵地不会参与 `STRATEGIC_STRIKE` interceptor selector。
- 玩家战略打击 action/command intent 新增 `salvoSize`，Mission metadata 保留齐射规模；普通玩法默认 `1`，smoke 可提交 `salvo_size=3`。
- `completeStrategicStrikeMission()` 新增最多 4 个防空阵地参与单次交战、拦截成功/失败都会消耗弹药、写入 `interceptorCooldownUntilMs`、`lastInterceptMissionId` 和 `lastInterceptedAtMs`。
- Battle report 与 recent combat event 新增 `interceptorAmmoSpent` 和 `interceptSaturation`，齐射数量大于 ready interceptor 时降低最终拦截概率，但不改武器 catalog 基础公式。
- `gameDiagnostics` 的防空候选 coverage 现在显示默认 `interceptorAmmo=4` 和 `interceptorCooldownUntilMs=0`，方便 UI / smoke 读到真实可用状态。
- `playwright:map-v3-missile-intercept` 已收紧断言：真实 `salvo_size=3` 玩家战略打击触发多地块防空拦截，战报记录 `interceptorAmmoSpent=4`、`incomingMissiles=3`，4 个防空阵地进入 V3 attack pulse。
- 验证：32 项战略意图/武器/mission 单测通过；26 项 GameLoop/V3 runtime 单测通过；`npm run lint` 通过；`NEXT_PUBLIC_MAP_RUNTIME=v3 npm run build` 通过。
- 5196 production server 上 `playwright:map-v3-missile-intercept`、`playwright:map-v3-strategic-missile`、`playwright:map-v3-radar-air-defense` 均通过。

## 2026-06-09 第十七轮实现记录

- Pascal subagent 只读审计了防空拦截弹补给/生产线接线点，建议下一刀接 `advanceEconomySimulation()`，用 settlement `storage.ammunition` 给同地块 `air_defense_site.metadata.interceptorAmmo` 补弹；本轮未改补给代码，避免和雷达授权切片混线。
- `strategicCoverage` 新增 radar coverage selector：`resolveStrategicRadarCoverage()`、`selectStrategicRadarCoverageEntries()` 和 `resolveStrategicRadarCoverageForTarget()`。
- 跨地块防空现在需要同阵营 radar network 覆盖目标才可参与战略导弹拦截；目标地块内防空保留 `local_fire_control` 自卫能力。
- `selectStrategicInterceptorCoverageEntries()` 会把每个 interceptor 的 `detectionCoverage` 一并返回，包含 `detectionKind`、`radarEntityIds`、`radarSourceTerritoryIds` 和 `radarTrackCount`。
- `completeStrategicStrikeMission()` 的 combat event / battle report 新增 `radarDetection`，把 `local_fire_control` 与 `radar_network` 探测链写进真实战报。
- `gameDiagnostics.buildStrategicStrikeDiagnosticCandidates()` 暴露 `radarDetection` 和每个 `interceptorCoverage` 的 radar 授权细节，Playwright 可直接挑选 radar-network 候选。
- `playwright:map-v3-missile-intercept` 已收紧断言：真实拦截必须在 candidate、battleReport、intercept event 三处都出现 `radarDetection.radarEntityIds` 和 `radar_network`。
- 验证：34 项 strategic coverage / mission / GameLoop 单测通过；26 项 GameLoop/V3 runtime 单测通过；`npm run lint` 通过；`NEXT_PUBLIC_MAP_RUNTIME=v3 npm run build` 通过。
- 5196 production server 上 `playwright:map-v3-missile-intercept` 通过：拦截事件记录 `local_fire_control + radar_network`，6 条 radar tracks 参与授权，4 个防空阵地进入 attack pulse。
- 同一 server 上 `playwright:map-v3-strategic-missile`、`playwright:map-v3-radar-air-defense` 通过，普通打击链路和 coverage 渲染预算未退化。

## 2026-06-09 第十八轮实现记录

- Epicurus subagent 只读审计了 smoke/diagnostic 接线点，确认 `strategicStrikeCandidates[].interceptorCoverage[]` 已足够追踪同一防空实体的 ammo/cooldown/radar/source/target，本轮采纳其“补弹诊断用 render_game_to_text，不绑 UI 文案”的建议并关闭 subagent。
- `advanceEconomySimulation()` 已接入防空拦截弹补给：经济 tick 会用同地块 settlement 的 `storage.ammunition` 给同阵营、非死亡/非 disabled、冷却结束的 `air_defense_site.metadata.interceptorAmmo` 补到默认 4 发。
- 补弹发生时会扣 settlement 弹药、写 `interceptorAmmoSourceSettlementId` / `interceptorResuppliedAtMs`，并在 settlement summary 与 `economy.recent` 追加 `interceptor_resupply` 事件，避免后续无补弹 tick 覆盖诊断证据。
- `RealtimeSimulationEngine` 的轻量 clone 策略新增“经济 tick 需要补弹的防空实体”可写集合，修复浏览器真实 Redux 冻结状态下 `Cannot assign to read only property 'metadata'` 的补弹崩溃，同时避免全量克隆几万实体。
- `GameLoopController.render_game_to_text()` 改为优先读取 Redux 当前 game state，`advanceTime()` 测试钩子返回 before/after/payload，并在手动推进期间暂停自动 tick 竞态；`interceptorResupplyDiagnostics` 合并 settlement summary 与 economy recent。
- `gameDiagnostics` 的 `interceptorCoverage` 现在暴露补弹来源 settlement 与补弹时间，Playwright 可直接确认“消耗 -> 冷却 -> 经济补弹 -> ready coverage 恢复”闭环。
- `playwright:map-v3-missile-intercept` 已扩展为补弹 smoke：真实 `salvo_size=3` 战略打击先消耗 4 个防空阵地弹药，再推进经济 tick，确认跨地块 `Thüringen, Germany` 防空站从 3 发恢复到 4 发，来源为 `settlement:th_ringen_germany`。
- 验证：`npm test -- tests/game/economyResourceSystem.test.js tests/game/realtimeSimulationEngine.test.js tests/game/totalWarSandboxMissionSystem.test.js tests/services/gameLoopController.test.js` 通过 66 项；`npm test -- tests/game/totalWarSandboxMissionSystem.test.js tests/services/gameLoopController.test.js tests/game/strategicWeaponCatalog.test.js` 通过 34 项；`npm run lint` 通过；`npm run build` 通过。
- 5197 production server 上 `playwright:map-v3-missile-intercept`、`playwright:map-v3-strategic-missile`、`playwright:map-v3-radar-air-defense`、`playwright:map-v3-entity-glyph` 均通过；当前本地可用地址为 `http://127.0.0.1:5197/silicon-hegemony`。

## 2026-06-09 第十九轮实现记录

- Parfit subagent 只读审计了“补给车 cargo/load-unload”最低风险挂点，建议先复用现有 `SUPPLY_CONVOY` Mission：补给车移动完成时把 `ammunition` 从 source settlement `storage` 转到 target settlement `storage`，下一次 economy tick 再复用已有防空补弹逻辑。
- 本轮采纳该路线，没有启用未接线的 supply tick 模型；这样玩家可见的补给车移动、settlement 库存账本和防空补弹共用一条可测链路。
- `economyResourceSystem.transferSettlementResources()` 新增 settlement 到 settlement 的库存转运 helper，默认资源为 `ammunition`、默认请求量为 `8`，会按源库存和目标存储上限截断。
- `createMissionFromCommandIntent()` 对 `SUPPLY_CONVOY` 写入 `cargoManifest`，玩家/AI intent adapter 可透传 `amount` 与 `resourceType`，未传时保持默认弹药补给。
- `completeMission()` 在 `SUPPLY_CONVOY` 到达后校验源/目标 settlement 是否仍属本 faction，成功则写 `cargoReport`、扣源库存、增目标库存，并在补给车 metadata 上记录最近 cargo 报告。
- 补给转运会追加 `supply_cargo_transferred` / `supply_cargo_unavailable` mission event；`RealtimeSimulationEngine` 将其转成 `logistics` world event，后续 UI/HUD 可直接读取。
- 新增端到端实时测试：玩家提交 `MOVE_SUPPLY` 后补给车到达目标城市，目标 settlement 获得弹药；下一 economy tick 目标防空阵地从目标 settlement 消耗弹药补满拦截弹。
- 验证：`npm test -- tests/game/economyResourceSystem.test.js tests/game/totalWarSandboxMissionSystem.test.js tests/game/realtimeSimulationEngine.test.js tests/game/playerCommandIntentAdapter.test.js tests/game/aiCommandIntentAdapter.test.js` 通过 77 项。
- 验证：`npm test -- tests/game/productionLineSystem.test.js tests/store/renderSnapshotSelectors.test.js tests/services/gameLoopController.test.js` 通过 14 项；`npm run lint` 通过；`npm run build` 通过。
- 5197 production server 上 `BASE_URL=http://127.0.0.1:5197/silicon-hegemony npm run playwright:map-v3-entity-movement` 通过，V3 实体移动链路未回退。
- 5197 production server 上 `BASE_URL=http://127.0.0.1:5197/silicon-hegemony npm run playwright:map-v3-missile-intercept` 通过，导弹拦截、经济补弹和 V3 attack pulse 未回退。
- 当前边界：补给车第一版是 settlement 库存级装卸，不含道路路线、中途 cargo 实体、运输抢劫、多资源 UI、AI planner 主动补给或前线仓库调度。

## 2026-06-09 第二十轮实现记录

- Nash subagent 只读审计了 P3.8 本地后勤 planner 接线点，确认最低风险路线是收束 `localCommandPlanner -> createFallbackDecision -> submitAiDecision -> SUPPLY_CONVOY`，不改 LLM provider、prompt schema 或新增 Mission type。
- `localCommandPlanner` 的本地规则优先级保持 `SUPPLY -> ASSAULT -> BUILD -> RECON -> MUSTER`，其中 `SUPPLY` 会读取 settlement `resourceShortages`、economy `bySettlementId.shortages` 和同地块防空拦截弹缺口。
- 本地规则补给源选择要求同 faction、不同目标 settlement、源库存有 `ammunition` 且源地块有 idle `SUPPLY_TRUCK`，生成的 intent 会携带 `resourceType=ammunition`、`amount`、source/target territory 和 `createdBy=local_rules`。
- 新增 active mission 去重和近一个 economy tick `cargoReport` cooldown：同 target/resource 已有 running/queued `SUPPLY_CONVOY` 或刚完成/刚失败的 cargo 记录时，不会立刻重复派车。
- `GameLoopController.render_game_to_text()` 新增 `cargoManifest` / `cargoReport` 诊断字段；新增 `window.requestLocalRuleDecisionForTest()`，让浏览器 smoke 在无 LLM 配置下通过真实 Redux/engine 路径提交 fallback decision。
- 新增 `scripts/playwright-local-rule-supply-smoke.mjs` 和 `playwright:local-rule-supply`：德国国家开局、V3 地图、LLM 全关，构造缺弹 planner 场景，断言本地规则创建 `SUPPLY_CONVOY` 并完成 cargo transfer。
- 验证：`npm test -- tests/game/localCommandPlanner.test.js tests/services/AIServiceController.test.js tests/game/realtimeSimulationEngine.test.js tests/game/economyResourceSystem.test.js tests/game/totalWarSandboxMissionSystem.test.js` 通过 79 项；`npm run lint` 通过；`npm run build` 通过。
- 5174 production server 上 `npm run playwright:local-rule-supply` 通过：`mission_00001` 从 `Bayern, Germany` 向 `Baden-Württemberg, Germany` 转运 8 `ammunition`，`cargoReport.ok=true`，V3 runtime 正常。
- 当前边界：P3.8 只完成主动补弹药；主动补燃料、补电，以及 Mission 效率读取短缺仍是后续切片。

## 2026-06-09 第二十一轮实现记录

- Gibbs subagent 只读审计了 fuel 后勤接线点，确认 `fuel` 已是正式 economy resource，`SUPPLY_CONVOY` cargo manifest 和 settlement transfer 已支持任意 `RESOURCE_TYPES`，最低风险路线是不新增 Mission type、不改 LLM/prompt，先扩展 local rules 与 Mission duration。
- `localCommandPlanner` 的 SUPPLY 候选从弹药专用泛化为 `ammunition + fuel`：读取 settlement `resourceShortages` 和 economy `bySettlementId.shortages`，保留防空缺弹只影响 ammunition 的特例。
- 本地规则现在可生成 `resourceType=fuel` 的 `SUPPLY` intent，源 settlement 要求有 fuel 库存和 idle `SUPPLY_TRUCK`，目标 settlement 是 fuel shortage 城市。
- `totalWarSandboxMissionSystem` 对 `MOVE_TO_TERRITORY` / `SUPPLY_CONVOY` / `ASSAULT_TERRITORY` 新增 fuel logistics modifier：默认时长会按源 settlement fuel shortage 延长，且只在分配到 vehicle entity 时生效；显式 `durationMs` 保持测试/调试 override。
- `SUPPLY_CONVOY` fuel cargo 已通过通用 `transferSettlementResources()` 转运，Mission `cargoReport.resourceType=fuel`，logistics world event 继续复用原 cargo event 链路。
- `GameLoopController` 测试钩子新增 `fuel-shortage` 场景；`playwright:local-rule-supply` 扩展为同一真实浏览器局内依次验证 ammunition 与 fuel 两个 cargo transfer。
- 验证：`npm test -- tests/game/localCommandPlanner.test.js tests/game/totalWarSandboxMissionSystem.test.js tests/services/AIServiceController.test.js tests/game/realtimeSimulationEngine.test.js tests/game/economyResourceSystem.test.js` 通过 83 项；`npm run lint` 通过；`npm run build` 通过。
- 5174 production server 上 `npm run playwright:local-rule-supply` 通过：`mission_00001` 转运 8 `ammunition`，`mission_00002` 转运 8 `fuel`，两者 `cargoReport.ok=true`，V3 runtime 正常。
- 当前边界：燃料短缺第一版只影响载具 Mission 默认时长，不消耗 fuel、不建道路/车辆油箱/前线仓库，也未让非车辆步兵移动受影响。

## 2026-06-09 第二十二轮实现记录

- Kepler subagent 只读审计了战略导弹、防空、雷达和经济短缺接线点，确认最低风险路线是在 `completeStrategicStrikeMission()` 的最终拦截概率上叠加防守方 `power` shortage modifier，而不是改 coverage 半径或 interceptor ready 过滤。
- `strategicCoverage` 新增 `buildStrategicInterceptionPowerReadiness()`，按参与拦截的防空阵地所在 settlement 读取 `power` shortage，生成 `modifier`、`severity`、source settlement/territory 证据。
- `totalWarSandboxMissionSystem` 的 `STRATEGIC_STRIKE` 拦截结算会把基础拦截概率、齐射饱和和 `powerReadiness.modifier` 相乘；结果写入 `MISSILE_INTERCEPTED` combat event 与 Mission battle report。
- `gameDiagnostics.buildStrategicStrikeDiagnosticCandidates()` 同步显示 `baseInterceptionChance`、受电力影响后的 `estimatedInterceptionChance` 和 `powerReadiness`，避免 UI / smoke 预估与真实结算分叉。
- `GameLoopController.render_game_to_text()` 暴露 mission / recent combat event 的 `powerReadiness`；新增窄口测试钩子 `injectStrategicPowerShortageForTest()`，用于 browser smoke 制造持续电力瓶颈。
- `playwright:map-v3-missile-intercept` 扩展为真实浏览器 power-readiness smoke：给参与拦截的防空阵地制造电力短缺，提交真实玩家 `STRATEGIC_STRIKE`，断言 candidate、battleReport、`missile_intercepted` event 均记录 `powerReadiness`。
- 验证：`npm test -- tests/game/strategicWeaponCatalog.test.js tests/game/totalWarSandboxMissionSystem.test.js tests/game/economyResourceSystem.test.js tests/services/gameLoopController.test.js tests/services/AIServiceController.test.js tests/game/realtimeSimulationEngine.test.js tests/game/localCommandPlanner.test.js` 通过 97 项；`npm run lint` 通过；`npm run build` 通过。
- 5174 production server 上 `npm run playwright:map-v3-missile-intercept` 通过：真实浏览器中 `powerReadiness.modifier=0.45`，`interceptChance=0.324`，雷达授权、防空 attack pulse 和拦截弹补给闭环均未回退。
- 当前边界：电力短缺第一版只降低战略防空拦截效率，不改变 radar 授权布尔门槛、coverage ring 半径、防空建筑 disabled 状态、数据中心算力或 AI 调度。

## 2026-06-09 第二十三轮实现记录

- Arendt subagent 只读审计了 P3.8.3 主动补电链路，确认最低风险路线是复用当前通用 `SUPPLY_CONVOY` cargo 链，不新增 Mission type、不改 economy production、不扩展 LLM prompt schema。
- `localCommandPlanner` 的 SUPPLY 候选从 `ammunition + fuel` 扩展为 `ammunition + fuel + power`，本地规则会读取 settlement/economy 的 `power` shortage，并在有源 settlement 库存和 idle `SUPPLY_TRUCK` 时创建 `SUPPLY power` intent。
- `GameLoopController.requestLocalRuleDecisionForTest()` 新增 `power-shortage` 场景；`render_game_to_text()` 新增 `latestLogisticsEvents`，避免大量 economy shortage event 把物流 cargo event 挤出最近 5 条事件观察窗口。
- `scripts/playwright-local-rule-supply-smoke.mjs` 扩展为同一真实浏览器局内依次验证 ammunition、fuel、power 三种 local rules cargo transfer，并断言 Mission `cargoReport` 与 logistics world event 一致。
- 新增窄口测试：`selectLocalRuleCommandIntent` 直接生成 `SUPPLY power`，fallback decision 可创建电力补给 Mission，`transferSettlementResources(power)` 遵守 `POWER` storage cap，`SUPPLY_CONVOY` 可按 `cargoManifest.resourceType=power` 转运电力。
- 验证：`node --check src/game/localCommandPlanner.js`、`src/services/GameLoopController.js`、`scripts/playwright-local-rule-supply-smoke.mjs` 通过；`npm test -- tests/game/localCommandPlanner.test.js tests/game/totalWarSandboxMissionSystem.test.js tests/game/economyResourceSystem.test.js tests/services/gameLoopController.test.js` 通过 53 项；`npm run lint` 通过；`npm run build` 通过。
- 5174 production server 上 `npm run playwright:local-rule-supply` 通过：`mission_00001` 转运 8 `ammunition`，`mission_00002` 转运 8 `fuel`，`mission_00003` 转运 8 `power`，三者 `cargoReport.ok=true`，V3 runtime 正常。
- 当前边界：主动补电是 settlement storage 级 cargo transfer；不模拟电网潮流、道路输电、储能、停电恢复，也不改变 radar quality / data center / AI scheduler 规则，这些继续留给 P3.6.2/P3.6.3。

## 2026-06-09 第二十四轮实现记录

- Fermat subagent 只读审计了 `radar_network` 授权链路，确认最低风险路线是把电力短缺作为 radar / warning quality modifier 接入最终拦截概率，不改 coverage 半径、radar 授权布尔、local fire-control 或 V3 coverage ring。
- `strategicCoverage` 新增 `buildStrategicRadarPowerQuality()`，复用 settlement/economy shortage 语义读取 radar source territory 的 `power` shortage；短缺只降低 `radarPowerQuality.modifier`，不会取消 `radar_network`。
- `totalWarSandboxMissionSystem` 的 `STRATEGIC_STRIKE` 最终 `interceptChance` 现在由基础拦截概率、齐射饱和、`powerReadiness.modifier` 和 `radarPowerQuality.modifier` 共同决定，并把 `radarPowerQuality` 写入 battle report / `MISSILE_INTERCEPTED` combat event。
- `gameDiagnostics.buildStrategicStrikeDiagnosticCandidates()` 同步把 `radarPowerQuality` 纳入 `estimatedInterceptionChance`，并在 `interceptorCoverage` 暴露 `radarSourceTerritoryIds`，便于浏览器 smoke 精准注入 radar source power shortage。
- `GameLoopController.render_game_to_text()` 暴露 mission / recent combat event 的 `radarPowerQuality`；`playwright:map-v3-missile-intercept` 扩展为同时验证候选、battleReport、intercept event 的 radar power quality。
- 验证：`node --check src/game/strategicCoverage.js src/game/totalWarSandboxMissionSystem.js src/services/gameDiagnostics.js src/services/GameLoopController.js scripts/playwright-map-v3-missile-intercept-smoke.mjs` 通过；`npm test -- tests/game/strategicWeaponCatalog.test.js tests/game/totalWarSandboxMissionSystem.test.js tests/services/gameLoopController.test.js` 通过 42 项；`npm test -- tests/game/strategicWeaponCatalog.test.js tests/game/totalWarSandboxMissionSystem.test.js tests/game/economyResourceSystem.test.js tests/game/realtimeSimulationEngine.test.js tests/services/gameLoopController.test.js tests/services/AIServiceController.test.js tests/game/localCommandPlanner.test.js` 通过 103 项；`npm run lint` 通过；`npm run build` 通过。
- 5174 production server 上 `npm run playwright:map-v3-missile-intercept` 通过：真实浏览器中 `powerReadiness.modifier=0.45`、`radarPowerQuality.modifier=0.55`、最终 `interceptChance=0.178`，导弹拦截、radar network、V3 防空 attack pulse 和补弹闭环均未回退。
- 当前边界：P3.6.2 只降低跨地块 radar-network 预警质量，不改变 radar coverage 半径、目标地块 local fire-control、自身防空 ready 判定、prompt schema、AI scheduler 或数据中心算力。

## 2026-06-09 第二十五轮实现记录

- Dewey subagent 只读审计了 AI 调度和经济资源接线点，确认当前没有 `nextEligibleAtMs` 持久字段，最低风险路线是在 `RealtimeSimulationEngine._updateAiEligibility()` 派生有效 eligible 时间，不碰 LLM provider、prompt、fallback、玩家 guard 或生产线算法。
- 新增 `src/game/aiComputeReadiness.js`，读取 faction economy summary 的 `power/compute` shortage，以及 settlement production line 中 `data_center` 的 `power` bottleneck，输出 `modifier`、`extraDelayMs`、`effectiveEligibleAtMs` 和 source settlement 诊断。
- `RealtimeSimulationEngine` 的 AI eligibility 现在会在基础 `cooldownUntilMs` 外叠加 AI compute readiness delay：严重缺电/算力时最大额外延迟 12 秒，最低吞吐 modifier 0.35；达到 `effectiveEligibleAtMs` 后才进入 `ready`。
- `saveGameStorage` 保存/加载时会清理 `aiComputeReadiness` 派生字段，避免把诊断对象变成长期 schema。
- `GameLoopController` 新增 AI compute shortage smoke 钩子，`scripts/playwright-ai-compute-readiness-smoke.mjs` 在 V3 真实浏览器局内注入数据中心缺电，验证 `faction_2` 基础 cooldown 到点后仍 `idle`，额外 delay 后进入 `ready`。
- 验证：`node --check src/game/aiComputeReadiness.js src/engine/RealtimeSimulationEngine.js src/services/GameLoopController.js src/services/saveGameStorage.js scripts/playwright-ai-compute-readiness-smoke.mjs` 通过；`npm test -- tests/game/aiComputeReadiness.test.js tests/game/realtimeSimulationEngine.test.js tests/services/gameLoopController.test.js tests/services/AIServiceController.test.js tests/services/saveGameStorage.test.js` 通过 52 项；`npm test` 通过 329 项；`npm run lint` 通过；`npm run build` 通过。
- 5174 production server 上 `npm run playwright:ai-compute-readiness` 通过：真实浏览器中 `aiComputeReadiness.extraDelayMs=12000`、`effectiveEligibleAtMs=13000`，AI 在 1000ms 仍 `idle`，13000ms 进入 `ready`。
- 当前边界：P3.6.3 只影响 AI scheduler 的 ready 节奏，不拒绝 proposal、不消耗 compute、不修改 LLM 开关/fallback/prompt，也不改变数据中心产线效率公式；AI 关闭时本地规则与普通模拟仍可运行。

## 2026-06-09 第二十六轮实现记录

- Carson subagent 只读审计了 ASSAULT 与经济短缺接线点，确认 P3.4 最低风险路线是读取 Mission 源地 settlement/economy 的 `ammunition` shortage，并降低攻击方有效伤害；不减少射击次数，不读取目标地短缺。
- `ASSAULT_TERRITORY` running/completion 交火现在会生成 `ammunitionReadiness`，把源地 `ammunition` severity 转成 `damageModifier`，并写入 battle report 与攻击方 combat event。
- `calculateCombatDamage()` 新增可选 damage modifier，弹药短缺在 armor 计算前降低原始伤害；severity=1 时当前最低伤害系数为 `0.45`，且最低仍保留 1 点伤害。
- `GameLoopController.render_game_to_text()` 暴露 mission / latest battle report / recent combat event 的 `ammunitionReadiness`；新增 `injectAssaultAmmunitionShortageForTest()` 用于真实浏览器稳定构造缺弹突击。
- 新增 `src/services/gameLoopTestScenarios.js`，把 ASSAULT 候选和缺弹场景准备拆成纯 helper，避免 Node 单测直接 import React 控制器依赖。
- `scripts/playwright-assault-smoke.mjs` 扩展为真实 UI 缺弹突击 smoke：注入源地弹药短缺，提交玩家 ASSAULT，断言地图行军/交火层正常，并验证 `ammunitionReadiness.applies=true`、`damageModifier<1`。
- 验证：`node --check src/game/totalWarSandboxMissionSystem.js src/services/GameLoopController.js src/services/gameLoopTestScenarios.js scripts/playwright-assault-smoke.mjs` 通过；`npm test -- tests/services/gameLoopController.test.js tests/game/totalWarSandboxMissionSystem.test.js tests/game/economyResourceSystem.test.js` 通过 45 项；`npm test` 通过 332 项；`npm run lint` 通过；`npm run build` 通过。
- 5174 production server 上 `npm run playwright:assault` 通过：真实浏览器中 `Niedersachsen, Germany -> Brandenburg, Germany` 的玩家 ASSAULT 验证了源地缺弹火力降低，同时保持 V3/地图行军、交火和单 canvas 正常。
- 当前边界：P3.4 只影响 ASSAULT 攻击方伤害，不消耗 settlement 弹药库存、不改变 fireRate/accuracy/射击次数、不模拟弹药车队持续补给，也不改变目标地弹药短缺对防守方的影响。

## 2026-06-09 第二十七轮实现记录

- Goodall subagent 只读审计了玩家调整城市生产线取向的接线点，确认最低风险路线是 settlement 本体保存 `productionLineFocus`、production summary 按 line type 权重重排槽位并归一、economy tick 发 `production_focus_applied`，不走 Mission、不依赖 AI 或工程单位。
- 新增 `productionFocusSystem`，支持 `balanced`、`war_supply`、`logistics_fuel`、`digital_compute`、`civilian_relief` 预设，并把旧别名 `military/civilian/logistics/technology/power` 兼容映射到现代预设。
- `productionLineSystem` 现在读取 settlement `productionLineFocus`，按预设权重重排各生产线槽位；通过 `baseTotal / weightedTotal` 和 rounding drift 回收保持总槽位稳定，避免玩家调整凭空增产。
- `totalWarSandboxSchema.createSettlement()` 会保留并规范化 `productionLineFocus`，作为玩家生产取向 truth source；`economyResourceSystem` 在 focus signature 变化时记录 `production_focus_applied`，默认 balanced 首 tick 不刷噪音事件。
- `RealtimeSimulationEngine` 新增玩家 direct action `ADJUST_PRODUCTION_FOCUS`，写入 settlement focus 后由下一 economy tick 桥接 economy world event；该链路在 AI 关闭时也能正常运作。
- `PlayerActionPanel` 经济组新增“调整生产线”入口，中英文文案补齐，玩家可选择城市和预设；`render_game_to_text()` 暴露 `settlementProductionFocuses` 与 `latestEconomyEvents` 供 smoke 追踪。
- 新增 `scripts/playwright-production-focus-smoke.mjs` 和 `npm run playwright:production-focus`，真实页面提交 `war_supply` direct action 并推进 economy tick，断言 settlement focus、production summary 和 economy world event 均可观测。
- 验证：`node --check src/game/productionFocusSystem.js src/game/productionLineSystem.js src/game/economyResourceSystem.js src/game/totalWarSandboxSchema.js src/engine/RealtimeSimulationEngine.js` 通过；`node --check scripts/playwright-production-focus-smoke.mjs` 通过。
- 验证：`node --experimental-specifier-resolution=node --test tests/game/productionLineSystem.test.js tests/game/economyResourceSystem.test.js tests/game/actionValidation.test.js tests/game/playerCommandIntentAdapter.test.js tests/game/totalWarSandboxSchema.test.js tests/game/realtimeSimulationEngine.test.js tests/game/playerActionCatalog.test.js` 通过 77 项；`npm test` 通过 337 项；`npm run lint` 通过；`npm run build` 通过。
- 5175 dev server 上 `BASE_URL=http://127.0.0.1:5175/silicon-hegemony npm run playwright:production-focus` 通过：真实浏览器中 `settlement:alajuela_costa_rica` / `Alajuela, Costa Rica` 成功切到 `war_supply`，并生成 economy world event。
- 当前边界：生产线调整第一版是预设式结构重排，不是逐线滑杆、逐工厂实体排班、长期生产计划、资源库存锁定或 AI 自动政策；后续可以把 shortage / 战争态势接到本地规则或 AI 策略，但当前功能已经不依赖 AI。

## 2026-06-09 第二十八轮实现记录

- Aristotle subagent 只读审计了 P3.5 fuel readiness，确认最低风险路线是继续复用 source settlement/economy shortage，不改 economy 账本、不拒绝车辆分配、不改变 entity state，只在 ASSAULT 攻击方 vehicle 火力上套 `sortieModifier`。
- `ASSAULT_TERRITORY` running/completion 交火新增 `fuelReadiness`，读取 Mission 源地 `fuel` shortage；severity=1 时 vehicle `sortieModifier=0.5`，纯步兵不受缺油火力惩罚，目标地 fuel shortage 不影响攻击方。
- `fuelReadiness` 写入 battle report、攻击方 combat event、mission diagnostics、recent combat events 和 latest battle reports，字段包含 `effect=attacker_vehicle_combat_effectiveness`、source settlement/territory、vehicle/armored entity ids。
- `scripts/playwright-assault-smoke.mjs` 从缺弹 smoke 升级为缺弹+缺油 smoke；测试场景 helper 会在源地按需注入测试专用坦克，避免真实初始局没有装甲单位导致燃料断言漂移。
- 验证：`node --check src/game/totalWarSandboxMissionSystem.js src/services/GameLoopController.js src/services/gameLoopTestScenarios.js scripts/playwright-assault-smoke.mjs` 通过；`node --experimental-specifier-resolution=node --test tests/game/totalWarSandboxMissionSystem.test.js tests/game/realtimeSimulationEngine.test.js` 通过 71 项。
- 验证：`npm test` 通过 341 项；`npm run lint` 通过；`npm run build` 通过。
- 5175 dev server 上 `MAP_RUNTIME=v3 ASSAULT_SMOKE_SCREENSHOT_PATH=.codex/total-war-v3-fuel-readiness-assault.png BASE_URL=http://127.0.0.1:5175/silicon-hegemony npm run playwright:assault` 通过：真实玩家进攻 `Niedersachsen, Germany -> Bremen, Germany`，V3 行军/交火层、`ammunitionReadiness`、`fuelReadiness.sortieModifier<1` 和单 canvas 均未回退。
- 运行备注：`next build` 会覆盖运行中 dev server 的 `.next`，浏览器 smoke 前需重启 5175 dev server；本轮已恢复到 `http://127.0.0.1:5175/silicon-hegemony?mapRuntime=v3` HTTP 200。

## 2026-06-09 第二十九轮实现记录

- Cicero subagent 只读审计了 P5 默认切换阻塞，确认 `GameMap.jsx` fallback 仍是 `legacy`，且 `playwright:military-perf` / `playwright:action` / 通用 map smoke 仍带旧 runtime 断言。本轮已采纳：先补 V3 gate 分支，再切代码默认。
- `GameMap.jsx` 默认 runtime 已从 `legacy` 改为 `v3`；仍保留 `NEXT_PUBLIC_MAP_RUNTIME=v2/v3`、`?mapRuntime=v2/v3/legacy` 和 `SILICON_HEGEMONY_MAP_RUNTIME=v2/v3/legacy` 逃生/回归入口。
- V3 runtime `readDebug()` 新增 `totalWarConstructionSites`、`rendersTotalWarConstructionSites`、`mapMode`、`selectedTerritoryId`、`hoveredTerritoryId`，让 BUILD 施工现场、玩家点选和地图模式切换能被默认 smoke 直接验证。
- `scripts/playwright-action-animation-smoke.mjs` 支持 `MAP_RUNTIME` / 默认代码路径，并在 V3 下验证玩家 BUILD 后的 construction-site debug、完成事件和单 canvas。
- `scripts/playwright-military-performance-smoke.mjs` 新增 V3 分支：验证 `pixel-strategic-plane-v3`、无 global polygon/fill mesh、军事视图切换、拖动 reduced LOD、draw calls/lines/points 预算，以及默认无 env 时按实际 runtime 分流。
- `scripts/playwright-map-visual-smoke.mjs` 新增 V3 分支：验证像素平面首局、军事模式、真实地块点击、缩放后拖动灵敏度下降、拖动 reduced LOD 和 canvas 像素非空。
- `scripts/playwright-world-globe-lod-smoke.mjs` 兼容默认 V3：脚本名仍保留，但 V3 下语义为“默认地图拖动 LOD”，验证平面像素地图的拖动响应和高缩放灵敏度联动。
- 验证：`node --check` 覆盖 4 个 Playwright 脚本和 `src/map-v3/WorldMapV3Runtime.js`，均通过；`npm test -- tests/map-v3/worldMapV3Runtime.test.js tests/three/totalWarSandboxDescriptors.test.js tests/store/renderSnapshotSelectors.test.js` 通过 35 项；`npm run lint` 通过；`npm run build` 通过。
- 验证：`npm test` 全量通过 341 项。
- 5175 dev server 无 `MAP_RUNTIME` / 无 `NEXT_PUBLIC_MAP_RUNTIME` 下验证默认代码路径：`playwright:map-v3-default-gate`、`playwright:action`、`playwright:military-perf`、`playwright:map`、`playwright:world-lod`、`playwright:assault`、`playwright:smoke` 均通过；default gate 输出 `buildDefaultRuntimeSignal=code-default-or-unknown`、`mapRuntime=v3`、`rendererDrawCalls=8`、拖动 reduced LOD `rendererDrawCalls=1` / `rendererLines=0` / `rendererPoints=0`。
- 5175 dev server 显式 `MAP_RUNTIME=v3` 回归：`playwright:action`、`playwright:military-perf`、`playwright:assault` 均通过。
- 当前边界：P5 默认切换完成；旧 `GpuGlobeMap.jsx` / V2 bridge 仍作为 feature flag 回退路径存在。后续 P5 继续做 legacy 移出或删除，以及旧 high global boundary / dense fill 热路径清理。

## 2026-06-09 第三十轮实现记录

- Socrates subagent 只读审计了 P5 legacy 清理，确认 `GpuGlobeMap.jsx` 只有 `GameMap.jsx` 一个静态引用，移动到 `src/components/legacy/` 需要把内部相对 import 从 `../` 升为 `../../`，并保留 `?mapRuntime=legacy` 逃生口。
- `src/components/GpuGlobeMap.jsx` 已移动到 `src/components/legacy/GpuGlobeMap.jsx`。
- `GameMap.jsx` legacy 分支改为 `next/dynamic(() => import('./legacy/GpuGlobeMap.jsx'), { ssr:false })`，默认 V3 bundle 不再静态拉入旧 R3F globe 组件；`v3` / `v2` 分支保持原状。
- `scripts/playwright-map-high-zoom-probe.mjs` 修复 legacy runtime 判定：旧地图 debug 不写 `mapRuntime` 时按 `legacy` 处理，避免 `expected=legacy, actual=legacy` 的假失败。
- 验证：`npm run lint` 通过；`npm test -- tests/map-v3/worldMapV3Runtime.test.js tests/store/renderSnapshotSelectors.test.js tests/game/mapGeometryCache.test.js` 通过 37 项；`npm run build` 通过。
- 5175 dev server 默认 V3 路径：`BASE_URL=http://127.0.0.1:5175/silicon-hegemony npm run playwright:map-v3-default-gate` 通过，default gate 仍显示 `mapRuntime=v3`、单 canvas、reduced LOD `rendererDrawCalls=1`。
- 5175 dev server 默认主流程：`playwright:smoke` 通过。
- 5175 dev server 回退路径：`MAP_RUNTIME=legacy npm run playwright:map-high-zoom` 通过，证明 moved legacy chunk 仍能加载；输出显示旧热路径仍只存在于 legacy：`fillTriangleCount=1284170`、高缩放 normal `rendererLines=91399`。
- 5175 dev server V2 回退：`playwright:map-v2` 通过。
- 当前边界：`GpuGlobeMap.jsx` 已完成“移入 legacy”；旧 high boundary / dense fill 资产、`mapGeometryCache` render cache 和 `globeFillPreprocess` 仍保留给 legacy 与构建脚本，下一刀再单独隔离或删除。

## 2026-06-09 第三十一轮实现记录

- Gauss subagent 只读审计了旧 render cache 热路径，确认默认 `mapRuntime=v3` 不会触发 `requestGeometryRenderCache()`；真正会请求旧重资产的是显式 legacy `GpuGlobeMap` 挂载路径，V2 只请求 outline cache。
- `TerritoryGeometryContext.requestGeometryRenderCache()` 增加 legacy-only 注释，明确它会加载 dense fill 和 high-boundary render assets，避免后续把这条旧热路径误接回默认地图。
- `scripts/playwright-map-v3-default-gate-smoke.mjs` 新增 network request gate：默认 V3 入口禁止请求 `boundary-positions-*`、`center-positions.f32.bin`、`center-territory-indexes.u32.bin`、`fill-positions.f32.bin`、`fill-territory-indexes.u32.bin`、`picking-buckets.json` 等旧 render geometry assets。
- Default gate 输出会列出实际 `/data/geometry/` 请求；本轮干净 5198 production server 只请求 `map-geometry-manifest.json`、`territory-catalog.json`、`territory-ids.json`，`legacyRenderGeometryRequestCount=0`。
- 验证：`node --check scripts/playwright-map-v3-default-gate-smoke.mjs` 通过；`npm test -- tests/game/mapGeometryCache.test.js tests/map-v3/worldMapV3Runtime.test.js tests/store/renderSnapshotSelectors.test.js` 通过 37 项；`npm run lint` 通过；`npm run build` 通过。
- 5198 production server 默认 V3：`BASE_URL=http://127.0.0.1:5198/silicon-hegemony npm run playwright:map-v3-default-gate` 通过，高缩放 `zoomPercent=98` 时 `dragSensitivity=0.177`、拖动 reduced LOD `rendererDrawCalls=1` / `rendererLines=0` / `rendererPoints=0`、p95 RAF gap `67ms`。
- 5198 production server 默认主流程：`BASE_URL=http://127.0.0.1:5198 npm run playwright:smoke` 通过。
- 5198 production server legacy 回退：`MAP_RUNTIME=legacy BASE_URL=http://127.0.0.1:5198 npm run playwright:map-high-zoom` 通过；输出再次确认旧高成本路径仍限制在 legacy，`fillTriangleCount=1284170`、高缩放 normal `rendererLines=91399`、拖动 reduced LOD `rendererLines=18280`。
- 当前边界：默认 V3 已有硬门禁防止旧 high global boundary / dense fill 热路径回流；但实际删除旧资产和 render cache 仍需先废弃或重写 legacy runtime、legacy smoke 与相关构建脚本。

## 2026-06-09 第三十二轮实现记录

- Mill subagent 只读审计了 P4 local detail 数据源，确认最低风险首版是新增独立静态 `Points` 层，主源用 `totalWarSandbox.entities.byId` 中的 building entities，settlement 仅做城市/据点补充点，不复用旧 boundary/fill/geometry。
- `WorldMapV3Runtime` 新增 `pixel-local-facility-points-v1` 局部设施点层：使用 `createMapV3DynamicBufferGeometry + THREE.PointsMaterial`，一个 draw call，不加纹理、不加动画、不加 DOM marker。
- 局部层只在 `zoomPercent >= 72` 且 normal LOD 下可见；拖动 reduced LOD 时隐藏，继续保持 default gate 的 `rendererPoints=0` 交互预算。
- 局部层按当前视域和 chunk key 选点，输出 `activeChunkCount`、`mapV3LocalDetailCounts`、`mapV3LocalDetailPointBudget`、`mapV3LocalDetailPointCount`、`mapV3LocalDetailDrawPointCount`、`mapV3LocalDetailSourceCounts`、`mapV3LocalDetailTypeCounts`、`rendersMapV3LocalDetails`。
- `buildMapV3LocalDetailPointBuffers()` 会过滤 dead 和非 building entity，消费 `position.longitude/latitude/localX/localY`，同时保留 settlement 点；测试覆盖 explicit position、territory fallback、视域过滤和 stable samples。
- `scripts/playwright-map-v3-default-gate-smoke.mjs` 增加局部层门禁：低缩放不可见，高缩放可见且 point count > 0 / <= budget，拖动中隐藏，拖动后恢复，同时继续断言旧 geometry 请求为 0。
- 验证：`node --check src/map-v3/WorldMapV3Runtime.js tests/map-v3/worldMapV3Runtime.test.js scripts/playwright-map-v3-default-gate-smoke.mjs` 通过；`npm test -- tests/map-v3/worldMapV3Runtime.test.js tests/store/renderSnapshotSelectors.test.js` 通过 30 项；`npm run lint` 通过；`npm run build` 通过。
- 5201 production server 默认 V3：`BASE_URL=http://127.0.0.1:5201/silicon-hegemony npm run playwright:map-v3-default-gate` 通过；低缩放 `mapV3LocalDetailVisible=false`，98% 高缩放后 `mapV3LocalDetailPointCount=280`、`chunkCount=10`、`rendersMapV3LocalDetails=true`，拖动中 `rendererDrawCalls=1` / `rendererLines=0` / `rendererPoints=0` / `rendersMapV3LocalDetails=false`，旧 geometry request 仍为 0。
- 当前边界：P4 第一版是局部设施/据点 point chunk，不是道路、建筑 footprint、本地 polygon/boundary 或 local picking；这些继续留在 P4 后续项。

## 2026-06-09 第三十三轮实现记录

- Jason subagent 只读审计了 V3 local detail picking 最小契约，确认应新增独立 `readLocalDetailPickTargets()`，不要把设施点混入现有 `pickTargets`；本轮采纳，`pickTargets` 继续只表示 territory center。
- `WorldMapV3Runtime` 新增 local detail hit-test：高缩放 normal LOD 下先按屏幕半径命中局部设施点，命中后把 `localDetail.territoryId` 交给现有地块选择/投放链路；未命中时 fallback 到原 territory center picking。
- V3 debug 新增 `hoveredLocalDetail`、`lastClickedLocalDetail`、`mapV3LocalDetailPickTargetCount`、`mapV3LocalDetailPickTargets`，并把 `pickingMode` 标记为 `cpu-local-detail-then-nearest-center-90ms`。
- `MapRuntimeV3Bridge` 的 sandbox tools 单独暴露 `localDetailPickTargets`、`hoveredLocalDetail`、`lastClickedLocalDetail`；`prepareDeployEntity()` 仍只消费 territoryId，因此玩家点击设施后仍能直接向所属地块投放单位。
- `buildMapV3LocalDetailPointBuffers()` 为每个可见设施输出 `pickKind/detailId/id/type/kind/source/territoryId/chunkId/x/y/owner/factionId` pick target；低缩放或 reduced LOD 下 `readLocalDetailPickTargets()` 返回空数组。
- `scripts/playwright-map-v3-default-gate-smoke.mjs` 增加真实设施点击门禁：高缩放读取 `localDetailPickTargets`，按 `x/y` 逆变换点击 canvas，断言 hover/click 记录具体设施，再断言 `DEPLOY_ENTITY` draft 落到设施所属地块；拖动期间 targets 必须清空，拖动后恢复。
- 验证：`node --check src/map-v3/WorldMapV3Runtime.js tests/map-v3/worldMapV3Runtime.test.js scripts/playwright-map-v3-default-gate-smoke.mjs` 通过；`node --check src/components/MapRuntimeV3Bridge.jsx` 因 Node 不识别 `.jsx` 扩展无法执行，已由 lint/build 覆盖。
- 验证：`npm test -- tests/map-v3/worldMapV3Runtime.test.js tests/store/renderSnapshotSelectors.test.js` 通过 30 项；`npm run lint` 通过；`npm run build` 通过。
- 5202 production server 默认 V3：`BASE_URL=http://127.0.0.1:5202/silicon-hegemony npm run playwright:map-v3-default-gate` 通过；真实点击 local detail `initial:sud-como_ivory_coast:server_node:3`，所属地块 `Sud-Comoé, Ivory Coast`，拖动中 `rendererDrawCalls=1` / `rendererLines=0` / `rendererPoints=0` / `localDetailPickTargets=[]`，拖动后 `mapV3LocalDetailPointCount=375`、`mapV3LocalDetailPickTargetCount=375`、p95 RAF gap `50ms`，旧 geometry request 仍为 0。
- 当前边界：P4 local picking 完成的是局部设施/据点 point picking；selected territory neighborhood chunk、道路/建筑 footprint、本地 polygon/boundary layer 仍未完成。

## 2026-06-09 第三十四轮实现记录

- Feynman subagent 只读审计了 selected territory neighborhood chunk，确认 `selectedTerritoryId` 已进入 V3 runtime 但此前没有进入 local detail signature/options/buffer；本轮采纳其“只改 local detail，不碰 entity/coverage/route”的低风险建议。
- `WorldMapV3Runtime` 的 local detail filter 升级为 `viewport-plus-selected-neighborhood-v1`：高缩放 normal LOD 下，候选点会保留当前 viewport chunk，也会保留选中地块中心半径内的设施/据点点。
- `selectedTerritoryId` 已纳入 `buildMapV3LocalDetailSignature()` 和 `buildMapV3LocalDetailPointBuffers()` options，避免玩家点击地块后 local detail buffer 因签名不变而不刷新。
- `buildMapV3LocalDetailCandidates()` 的 viewport 过滤后移到统一阶段，确保远离当前视野但属于选中地块邻域的设施不会在 settlement/building 源头被提前丢弃。
- local detail counts/debug 新增 `selectedNeighborhood`、`selectedNeighborhoodChunkIds`、`selectedTerritoryId`、`mapV3LocalDetailFilterMode`、`mapV3LocalDetailSelectedNeighborhoodChunkIds`、`mapV3LocalDetailSelectedNeighborhoodCount`、`mapV3LocalDetailSelectedTerritoryId`。
- selected neighborhood 点在排序中优先于普通 viewport 点，仍受 `LOCAL_DETAIL_POINT_LIMIT=900` 约束，仍复用同一个 `THREE.PointsMaterial` / dynamic buffer / drawRange，不新增 GPU attribute 或旧 geometry 请求。
- `tests/map-v3/worldMapV3Runtime.test.js` 新增纯函数测试：远离相机视野的 `far` 地块未选中时被过滤，选中后其 settlement + missile silo 会作为 selected neighborhood 点进入 buffer，并带 chunk ids / selected territory 诊断。
- `scripts/playwright-map-v3-default-gate-smoke.mjs` 增加真实运行门禁：高缩放验证 filter mode；点击 local detail 后断言 `mapV3LocalDetailSelectedTerritoryId`、selected neighborhood count/chunk ids 和 `inSelectedNeighborhood` pick target；拖动 reduced LOD 继续清空 local detail targets。
- 验证：`node --check src/map-v3/WorldMapV3Runtime.js tests/map-v3/worldMapV3Runtime.test.js scripts/playwright-map-v3-default-gate-smoke.mjs` 通过。
- 验证：`npm test -- tests/map-v3/worldMapV3Runtime.test.js tests/store/renderSnapshotSelectors.test.js` 通过 31 项；`npm run lint` 通过；`npm run build` 通过。
- 5203 production server 默认 V3：`BASE_URL=http://127.0.0.1:5203/silicon-hegemony npm run playwright:map-v3-default-gate` 通过；真实点击 local detail `initial:sud-como_ivory_coast:server_node:3` 后，selected neighborhood 刷新到 `Sud-Comoé, Ivory Coast`，`selectedNeighborhoodChunkIds=["8:4"]`、`selectedNeighborhood=1`；拖动中 `rendererDrawCalls=1` / `rendererLines=0` / `rendererPoints=0` / `localDetailPickTargets=[]`，拖动后恢复 `mapV3LocalDetailPointCount=280`、p95 RAF gap `50ms`，旧 geometry request 仍为 0。
- 当前边界：P4 selected territory neighborhood chunk 是设施/据点 point chunk 第一版；道路、建筑 footprint、本地 polygon/boundary layer 仍未完成。

## 2026-06-09 第三十五轮实现记录

- Noether subagent 只读审计了 P4 local polygon/boundary 首版，确认应继续复用 V3 本地 settlement/building candidates、使用 `THREE.LineSegments` 做 footprint/boundary，避免接回旧 `boundary-positions-*` / fill assets 或 polygon mesh。
- `WorldMapV3Runtime` 新增 `pixel-local-footprint-line-v1` 局部 footprint line layer：在 local detail 点层下方创建独立 `LineSegments`，复用 dynamic buffer + drawRange + vertexColors，不新建 per-frame geometry/material。
- local boundary 只在 `zoomPercent >= 72` 且 normal LOD 下显示，拖动 reduced LOD 会与 local detail points、coverage/route/combat layers 一起隐藏；line budget 固定为 260 segments，每个 candidate 4 条边，第一版最多 65 个 footprint。
- footprint 数据源复用 `buildMapV3LocalDetailPointBuffers()` 的 settlement/building candidates；settlement 画 diamond，building 画 square，颜色沿用 local detail 色系并向浅色混合，避免引入旧 global boundary/fill 热路径。
- Debug/counts 新增 `mapV3LocalBoundaryCounts`、`mapV3LocalBoundaryDrawSegmentCount`、`mapV3LocalBoundaryLineBudget`、`mapV3LocalBoundaryStyle`、`mapV3LocalBoundaryVisible`、`rendersMapV3LocalBoundaries`，buffer capacity 里新增 `localBoundaryVertices`。
- `tests/map-v3/worldMapV3Runtime.test.js` 增加 boundary 纯函数契约：positions/colors 长度与 segment count 闭合、每个 footprint 4 段、rendered 不超过 renderLimit、selected neighborhood 会贡献 boundary segments 和 chunk ids。
- `scripts/playwright-map-v3-default-gate-smoke.mjs` 增加真实运行门禁：低缩放 boundary 隐藏；高缩放 boundary 可见且 `drawSegmentCount <= lineBudget`；点击 local detail 后 selected neighborhood boundary count > 0；拖动 reduced LOD 中 boundary 隐藏，拖动后恢复。
- 验证：`node --check src/map-v3/WorldMapV3Runtime.js tests/map-v3/worldMapV3Runtime.test.js scripts/playwright-map-v3-default-gate-smoke.mjs` 通过。
- 验证：`npm test -- tests/map-v3/worldMapV3Runtime.test.js tests/store/renderSnapshotSelectors.test.js` 通过 31 项；`npm run lint` 通过；`npm run build` 通过。
- 5204 production server 默认 V3：`BASE_URL=http://127.0.0.1:5204/silicon-hegemony npm run playwright:map-v3-default-gate` 通过；98% 高缩放后 `mapV3LocalBoundaryDrawSegmentCount=260` / `mapV3LocalBoundaryLineBudget=260` / `rendersMapV3LocalBoundaries=true`；拖动中 `rendererDrawCalls=1` / `rendererLines=0` / `rendererPoints=0` / `rendersMapV3LocalBoundaries=false`，拖动后恢复 boundary；p95 RAF gap `50ms`，旧 geometry request 仍为 0。
- 当前边界：P4 local polygon/boundary layer 已完成设施/据点 footprint line 第一版；道路/真实建筑轮廓/区域 polygon fill 仍未做，继续避免回到旧 global polygon/fill 热路径。

## 2026-06-09 第三十六轮实现记录

- Tesla subagent 只读审计了 P4 local infrastructure corridor / road line 首版，确认应继续贴着 local detail candidates 做，使用 `candidate.basePosition -> candidate.position`，不新开旧地图或全局道路重路径。
- `WorldMapV3Runtime` 新增 `pixel-local-infrastructure-corridor-v1` 局部基础设施廊道线层：在 local detail footprint 下方使用独立 `THREE.LineSegments`、`LineBasicMaterial`、vertexColors、reusable dynamic buffer 和 drawRange。
- corridor 数据和 local detail points/footprints 同步生成：复用 settlement/building candidates、viewport + selected neighborhood 过滤、local detail signature、zoom threshold 和 reduced LOD，不新增高频 combat/event/mission 签名。
- 第一版 corridor 只连接 building candidate 的 `basePosition` 到带 offset 的 `position`，用于表现现代设施的道路/管线/数据链/补给廊道底纹；settlement 本身不生成 corridor，仍作为 hub/据点点。
- corridor budget 固定 `LOCAL_DETAIL_CORRIDOR_LINE_LIMIT=360` segments；debug 新增 `mapV3LocalCorridorCounts`、`mapV3LocalCorridorDrawSegmentCount`、`mapV3LocalCorridorLineBudget`、`mapV3LocalCorridorStyle`、`mapV3LocalCorridorVisible`、`rendersMapV3LocalCorridors`，buffer capacity 新增 `localCorridorVertices`。
- `tests/map-v3/worldMapV3Runtime.test.js` 增加 corridor 纯函数契约：positions/colors 长度闭合、rendered 等于 segment count、renderLimit=360、settlement 不进 corridor、selected neighborhood corridor count/chunk ids 不为空。
- `scripts/playwright-map-v3-default-gate-smoke.mjs` 增加真实运行门禁：低缩放 corridor 隐藏；高缩放 corridor 可见且 `drawSegmentCount <= lineBudget`；点击 local detail 后 selected neighborhood corridor count > 0；拖动 reduced LOD 中 corridor 隐藏，拖动后恢复。
- 验证：`node --check src/map-v3/WorldMapV3Runtime.js tests/map-v3/worldMapV3Runtime.test.js scripts/playwright-map-v3-default-gate-smoke.mjs` 通过。
- 验证：`npm test -- tests/map-v3/worldMapV3Runtime.test.js tests/store/renderSnapshotSelectors.test.js` 通过 31 项；`npm run lint` 通过；`npm run build` 通过。
- 5205 production server 默认 V3：`BASE_URL=http://127.0.0.1:5205/silicon-hegemony npm run playwright:map-v3-default-gate` 通过；98% 高缩放后 `mapV3LocalCorridorDrawSegmentCount=281` / `mapV3LocalCorridorLineBudget=360` / `rendersMapV3LocalCorridors=true`；拖动中 `rendererDrawCalls=1` / `rendererLines=0` / `rendererPoints=0` / `rendersMapV3LocalCorridors=false`，拖动后恢复 corridor；p95 RAF gap `50ms`，旧 geometry request 仍为 0。
- 当前边界：P4 local infrastructure corridor 已完成建筑到地块 hub 的视觉廊道第一版；不是真实道路寻路、道路资产、运输实体路径、电网潮流、管线容量或地形避障。

## 2026-06-09 第三十七轮实现记录

- Boyle subagent 只读审计了 P4 local district / influence tile fill 首版，确认应走 local detail 管线的小面积伴生层，不新开全局 polygon/fill 或旧 render cache。
- `WorldMapV3Runtime` 新增 `pixel-local-district-tile-fill-v1` 局部区块底色层：使用独立 dynamic `THREE.Mesh` + `MeshBasicMaterial` + vertexColors + drawRange，每个候选一个 quad / 两个三角。
- district 数据和 local detail points/footprints/corridors 同步生成，复用 settlement/building candidates、viewport + selected neighborhood 过滤、local detail signature、zoom threshold 和 reduced LOD。
- district budget 固定 `LOCAL_DETAIL_DISTRICT_TILE_LIMIT=180` tiles / 360 triangles；debug 新增 `mapV3LocalDistrictCounts`、`mapV3LocalDistrictDrawTriangleCount`、`mapV3LocalDistrictTileBudget`、`mapV3LocalDistrictStyle`、`mapV3LocalDistrictVisible`、`rendersMapV3LocalDistricts`，buffer capacity 新增 `localDistrictVertices`。
- 第一版 district 只提供高缩放局部“地盘/建筑区”底色，不做真实地块 polygon fill；低缩放隐藏，拖动 reduced LOD 隐藏，拖动后恢复。
- `tests/map-v3/worldMapV3Runtime.test.js` 增加 district 纯函数契约：positions/colors 长度闭合、tile/triangle 数闭合、renderLimit=180、dead building/unit 不计入、selected neighborhood district count/chunk ids 不为空。
- `scripts/playwright-map-v3-default-gate-smoke.mjs` 增加真实运行门禁：低缩放 district 隐藏；高缩放 district 可见且 tile/triangle 不超预算；点击 local detail 后 selected neighborhood district count > 0；拖动 reduced LOD 中 district 隐藏，拖动后恢复。
- 验证：`node --check src/map-v3/WorldMapV3Runtime.js tests/map-v3/worldMapV3Runtime.test.js scripts/playwright-map-v3-default-gate-smoke.mjs` 通过。
- 验证：`npm test -- tests/map-v3/worldMapV3Runtime.test.js tests/store/renderSnapshotSelectors.test.js` 通过 31 项；`npm run lint` 通过；`npm run build` 通过。
- 5206 production server 默认 V3：`BASE_URL=http://127.0.0.1:5206/silicon-hegemony npm run playwright:map-v3-default-gate` 通过；98% 高缩放后 `mapV3LocalDistrictCounts.rendered=180` / `mapV3LocalDistrictTileBudget=180` / `mapV3LocalDistrictDrawTriangleCount=360` / `rendersMapV3LocalDistricts=true`；拖动中 `rendererDrawCalls=1` / `rendererTriangles=2` / `rendererLines=0` / `rendererPoints=0` / `rendersMapV3LocalDistricts=false`，拖动后恢复 district；p95 RAF gap `50ms`，旧 geometry request 仍为 0。
- 当前边界：P4 local district fill 已完成小面积 quad 底色第一版；不是真实行政区 polygon、旧 global fill mesh、地形分区、道路寻路或可交互区块。

## 2026-06-09 第三十八轮实现记录

- Planck subagent 只读审计了 P5 旧 high global boundary / dense fill 热路径，确认当前 heavy render assets 只应服务 legacy globe：`loadMapGeometryRenderCache*()` 会加载 `fill-positions`、`fill-territory-indexes` 和全部 boundary LOD；V2 只走 outline cache，V3 不触碰 geometry render cache。
- `mapGeometryCache` 给 full render cache 增加显式 legacy opt-in：`loadMapGeometryCache()`、`loadMapGeometryRenderCache()`、`loadMapGeometryRenderCacheFromCatalog()` 默认拒绝加载旧 dense fill/high-boundary assets，只有传 `legacyHeavyRenderCache: true` 才允许。
- `TerritoryGeometryContext.requestGeometryRenderCache()` 也升级为显式 legacy-only API；不传 `{ legacyHeavyRenderCache: true }` 会抛错，避免未来非 legacy 组件误调用旧 full render cache。
- `src/components/legacy/GpuGlobeMap.jsx` 挂载时显式调用 `requestGeometryRenderCache({ legacyHeavyRenderCache: true })`，保留 legacy escape hatch 的旧 globe/full render cache 能力。
- `tests/game/mapGeometryCache.test.js` 新增/更新契约：默认 `loadMapGeometryCache()`、`loadMapGeometryRenderCache()`、`loadMapGeometryRenderCacheFromCatalog()` 会拒绝 full render cache；显式 opt-in 才能加载；outline cache 仍只请求 medium/low boundary，不请求 high/fill。
- 验证：`node --check src/game/mapGeometryCache.js tests/game/mapGeometryCache.test.js scripts/playwright-map-v3-default-gate-smoke.mjs` 通过。
- 验证：`npm test -- tests/game/mapGeometryCache.test.js tests/map-v3/worldMapV3Runtime.test.js tests/store/renderSnapshotSelectors.test.js` 通过 39 项；`npm run lint` 通过；`npm run build` 通过。
- 5208 production server 默认 V3：`BASE_URL=http://127.0.0.1:5208/silicon-hegemony npm run playwright:map-v3-default-gate` 通过；实际 geometry requests 仍只有 `map-geometry-manifest.json`、`territory-catalog.json`、`territory-ids.json`，`legacyRenderGeometryRequestCount=0`。
- 5208 production server legacy 回退：`MAP_RUNTIME=legacy BASE_URL=http://127.0.0.1:5208/silicon-hegemony npm run playwright:map-high-zoom` 通过；legacy 仍可显式加载旧 full render cache，输出 `fillTriangleCount=1284170`、高缩放 normal `rendererLines=91399`、拖动 reduced `rendererLines=18280`。
- 当前边界：P5 已把旧 high global boundary / dense fill 热路径改成 legacy explicit opt-in；旧资产文件和 `map:geometry` 生成物尚未物理删除，删除需要先退场或重写 legacy globe/high-zoom probe。

## 2026-06-09 第三十九轮实现记录

- Pascal subagent 只读审计了像素小兵资产/动画管线，确认当前 atlas、shader action frame 和 Mission/combat descriptor 已闭合；下一步缺口是生活/工作微动作、death pulse、civilian agents 合入，以及 specialist/supply/building 的更完整 asset verification。
- Goodall subagent 只读审计了高缩放卡顿和 legacy 删除下一步，确认默认 V3 已隔离旧 dense fill/high boundary；当前更现实的性能风险是高缩放 normal LOD 下 `updateLocalDetails()` / local detail signature 全量扫描和长字符串构造，下一刀应优先做局部层签名/索引轻量化。
- `WorldMapV3Runtime` 给 entity buffer 新增 `squadOffset` scalar attribute，继续复用单 `THREE.Points`、单 material、单 texture，不新增 per-entity Object3D 或额外 draw call。
- V3 entity shader 新增 `worldbox-squad-micro-formation-shader-v1`：基于稳定 squad phase 做轻量 bob/sway；移动/攻击单位更明显，idle 单位更轻，形成类似世界盒子小人群体活动的微队形感。
- `squadMotion` 改为按实体身份稳定计算，不随 missionId 或 territoryId 变化；tracked/moving samples 暴露 `squadMotion`，debug 暴露 `mapV3EntitySquadMotionStyle` 与 `mapV3EntitySquadMotionSummary`。
- `tests/map-v3/worldMapV3Runtime.test.js` 新增/更新契约：`squadOffset` scalar 写入、summary 计数、moving sample 字段、dynamic buffer 扩容保留 attribute，以及同一小兵跨任务/跨地块 squad motion 不跳。
- `scripts/playwright-map-v3-entity-glyph-smoke.mjs` 和 `scripts/playwright-map-v3-entity-movement-smoke.mjs` 增加 squad motion 真实浏览器断言。
- 验证：`node --check src/map-v3/WorldMapV3Runtime.js tests/map-v3/worldMapV3Runtime.test.js scripts/playwright-map-v3-entity-glyph-smoke.mjs scripts/playwright-map-v3-entity-movement-smoke.mjs` 通过。
- 验证：`npm test -- tests/map-v3/worldMapV3Runtime.test.js tests/store/renderSnapshotSelectors.test.js` 通过 32 项；`npm run lint` 通过；`NEXT_PUBLIC_MAP_RUNTIME=v3 npm run build` 通过。
- 5210 production server：`BASE_URL=http://127.0.0.1:5210/silicon-hegemony npm run playwright:map-v3-entity-glyph` 通过，`mapV3EntitySquadMotionSummary.active=5739`、`shaderDriven=true`，entity layer 仍为 `mapV3EntityLayerDrawCallBudget=1`。
- 5210 production server：`BASE_URL=http://127.0.0.1:5210/silicon-hegemony npm run playwright:map-v3-entity-movement` 通过；真实 ATTACK 中 tracked infantry 从 `Niedersachsen, Germany` 移动到 `Brandenburg, Germany`，开始与完成样本 `squadMotion` 均为 `0.49951`。
- 5210 production server：`BASE_URL=http://127.0.0.1:5210/silicon-hegemony npm run playwright:map-v3-default-gate` 通过；默认 V3 geometry requests 仍只有 `map-geometry-manifest.json`、`territory-catalog.json`、`territory-ids.json`，`legacyRenderGeometryRequestCount=0`；高缩放拖动 reduced LOD 仍为 `rendererDrawCalls=1` / `rendererPoints=0`。
- 当前边界：本轮提升的是“像素小兵群体运动感”和可验证 debug 契约，不是完整 WorldBox 生活 AI；下一步应做生活/工作微动作 descriptor、death/tombstone pulse、civilian agent 合入，或先按 Goodall 建议优化高缩放 local detail signature。

## 2026-06-09 第四十轮实现记录

- Noether subagent 只读审计了 V3 高缩放卡顿热路径，确认 `updateLocalDetails()` 在 high-zoom visible 时会反复构造 local detail signature，并全量扫描 settlements/buildings；当前最小性能切片应把 local detail 候选改成源变更才重建的 chunked index。
- Tesla subagent 只读审计了像素小人下一刀，建议后续不要把 civilian/death 直接塞进战斗实体表，而是新增 visual-only descriptor：civilian job 生成 work/walk/idle 微动作，`ENTITY_DESTROYED` 生成短 TTL death/tombstone pulse。
- `WorldMapV3Runtime` 新增 `chunked-candidate-index-v1` local detail candidate index：按 chunk 和 territory 存储 settlement/building 候选；高缩放镜头移动时只从 viewport chunks + selected territory neighborhood 取候选池，不再每次 rebuild 都从全量对象池开始。
- local detail signature 改为 `mapMode + selectedTerritoryId + viewportChunkKey + sourceSignatureHash`；低缩放和拖动 reduced LOD 的 hidden 状态不再扫描 settlements/buildings。
- Runtime 缓存 `localDetailIndex`、源 refs 和 source signature；Redux/selector 引用未变时直接复用索引，引用变化但签名未变时复用旧索引，真正源数据变化才重建候选 index。
- Debug 新增 `mapV3LocalDetailIndexMode`、`mapV3LocalDetailIndexStats`，并把 filter mode 更新为 `chunked-candidate-index-v1+viewport-selected-neighborhood`；stats 暴露 `candidateCount`、`poolCount`、`viewportChunkCount`、`chunkCount`、`territoryCount` 和 `sourceSignatureHash`。
- `tests/map-v3/worldMapV3Runtime.test.js` 新增/更新契约：local detail index 总候选数包含远处 missile silo、dead building/unit 不进入 index；高缩放近景候选池只渲染当前 viewport；显式传入 candidateIndex 与默认路径输出一致；selected neighborhood 会从 territory index 保留远处设施。
- `scripts/playwright-map-v3-default-gate-smoke.mjs` 增加索引门禁，并修复向导按钮枚举在 React 更新期间偶发超时的问题；地图断言仍覆盖默认 V3、高缩放 local detail、拖动 reduced LOD、旧 geometry request 禁止和 p95 RAF。
- 验证：`node --check src/map-v3/WorldMapV3Runtime.js` 通过；`node --check scripts/playwright-map-v3-default-gate-smoke.mjs` 通过。
- 验证：`npm test -- tests/map-v3/worldMapV3Runtime.test.js tests/store/renderSnapshotSelectors.test.js` 通过 32 项；`npm run lint` 通过；`NEXT_PUBLIC_MAP_RUNTIME=v3 npm run build` 通过。
- 5212 production server：`BASE_URL=http://127.0.0.1:5212/silicon-hegemony npm run playwright:map-v3-default-gate` 通过；高缩放拖动后 `mapV3LocalDetailIndexStats.candidateCount=3963`、`poolCount=280`、`viewportChunkCount=20`、`chunkCount=101`、`sourceSignatureHash=ac7f0abd`；拖动中 `rendererDrawCalls=1` / `rendererLines=0` / `rendererPoints=0`；p95 RAF gap `50ms`，旧 geometry request 仍为 0。
- 当前边界：本轮优化的是 local detail 查询/签名 CPU 热路径，不是完整 worker 化、真实道路寻路、生活 AI 或物理删除 legacy assets；下一刀建议按 Tesla 的 visual-only descriptor 路线补 civilian job 微动作和 death/tombstone pulse。

## 2026-06-09 第四十一轮实现记录

- Newton subagent 只读审计了 `renderSnapshot` / descriptor 签名接线，建议只把视觉语义摘要纳入签名，不把原始 `simulationTimeMs` 变成常态地图重渲染触发源；本轮采纳。
- Hume subagent 只读审计了真实浏览器 smoke 缺口，建议新增 visual-only 小人 smoke，并把 helper/summary 字段写进 V3 debug；本轮采纳。
- `buildTotalWarSandboxDescriptors()` 升级到 version 3，新增 `visualEntityDescriptors`，作为纯视觉层合同，不把平民工作者和死亡残骸塞回真实战斗实体表。
- Running civilian jobs 会生成 visual-only 小兵 descriptor：`BUILD_INFRASTRUCTURE` / `REPAIR_BUILDING` 等映射为 `work`，移动/巡逻类映射为 `walk`，其他保持 `idle`；每个 job 最多取 2 个 assigned agents，受视觉预算限制。
- `ENTITY_DESTROYED` combat event 会生成短 TTL tombstone / death pulse descriptor，默认 1800ms，使用目标实体或事件地块位置，并驱动 V3 `actionCode=5` death 行。
- V3 entity layer 合并 live entities + visual-only descriptors，仍走同一个 `THREE.Points` / atlas shader / dynamic buffer；debug 新增 `mapV3VisualEntityStyle`、`mapV3VisualEntitySummary`、`mapV3VisualEntitySamples` 和 `mapV3EntityLayerComposition`。
- `totalWarEntityCount` 继续代表真实 live entity 数；`mapV3EntityLayerComposition.drawPointCount` 才代表实际绘制 point 数，避免后续性能预算和战斗实体语义混在一起。
- `renderSnapshotSelectors` 新增 visual-only pulse signature：running civilian jobs 与 death pulse 活跃/过期边界会刷新地图，常态 tick 不会因为原始时间推进而重渲染。
- 新增 `scripts/playwright-map-v3-visual-agents-smoke.mjs` 和 `playwright:map-v3-visual-agents`，真实浏览器验证 civilian jobs 进入 visual-only entity layer、positionSource 为 `visualDescriptor`、actionCode 为工作/移动/闲置合同，且不增加 entity layer draw call budget。
- `scripts/playwright-map-v3-entity-glyph-smoke.mjs` 更新为分层断言：glyph summary 仍闭合到真实 `totalWarEntityCount`，action/direction summary 按实际 draw point 扣除 death pulse 后闭合。
- 验证：`npm test -- tests/map-v3/worldMapV3Runtime.test.js tests/three/totalWarSandboxDescriptors.test.js tests/store/renderSnapshotSelectors.test.js` 通过 41 项；`npm run lint` 通过；`NEXT_PUBLIC_MAP_RUNTIME=v3 npm run build` 通过。
- 5213 production server：`BASE_URL=http://127.0.0.1:5213/silicon-hegemony npm run playwright:map-v3-visual-agents` 通过；样本 `civilianCounts.jobs=240`、`mapV3EntityLayerComposition.live=18825`、`visual=240`、`drawPointCount=19065`、`mapV3VisualEntitySummary.civilianJobs=240`、`byActionKind.work=240`。
- 5213 production server：`BASE_URL=http://127.0.0.1:5213/silicon-hegemony npm run playwright:map-v3-default-gate` 通过；默认 V3 仍只请求 manifest/catalog/ids，`legacyRenderGeometryRequestCount=0`，拖动 reduced LOD `rendererDrawCalls=1` / `rendererLines=0` / `rendererPoints=0`，p95 RAF gap `50ms`。
- 5213 production server：`BASE_URL=http://127.0.0.1:5213/silicon-hegemony npm run playwright:map-v3-entity-glyph` 通过；spritesheet asset、动作帧、朝向、squad motion 仍闭合，新增 composition 样本 `live=19425`、`visual=0`、`drawPointCount=19425`。
- 当前边界：浏览器 smoke 已覆盖 civilian job visual agents；death/tombstone pulse 已由 descriptor/runtime/signature 单测覆盖，后续还要把真实战斗死亡链路做成可稳定触发的浏览器场景。

## 2026-06-09 第四十二轮实现记录

- Rawls subagent 只读审计了 `STRATEGIC_STRIKE -> ENTITY_DESTROYED -> V3 tombstone` 的稳定 smoke 入口，建议用玩家 `target_entity_id` + `force_impact` 锁定真实可击毁目标，并让 battle report 暴露 destroyed target；本轮采纳。
- Dewey subagent 只读审计了 V3 death/tombstone 浏览器断言，建议以 visual summary/composition 闭环为主，并保留具体 tombstone sample 作为目标级证据；本轮采纳。
- `playerCommandIntentAdapter` 支持把玩家战略打击动作中的 `target_entity_id` / `targetEntityId` 转成 `STRIKE` intent 的 `targetEntityId`。
- `totalWarSandboxMissionSystem` 的战略打击目标选择会把玩家指定目标实体排到爆心第一位，再按原有战略优先级补齐剩余目标；玩家现在可以直接点杀单位/载具，而不仅是让 AI 默认挑高优先级建筑。
- `gameDiagnostics` 的 `targetEntityPreview` 升级为同时暴露默认区域打击预估和玩家指定爆心预估：`includedInAreaStrike`、`estimatedPinnedDamage`、`estimatedPinnedDestroyed`，真实浏览器 smoke 可从现有沙盘中挑选稳定可击毁目标。
- `GameLoopController` mission diagnostic 的 `battleReport` 暴露 `destroyedEntityIds`，Playwright 可验证战斗报告和 `entity_destroyed` combat event 指向同一个目标。
- V3 `visualEntitySamples` 新增死亡样本保底选择：大量 `civilian_job` visual-only 小人存在时，`tombstone_event` / `death` sample 不再被前 8 个平民样本挤掉。
- 新增 `scripts/playwright-map-v3-combat-death-smoke.mjs` 和 `playwright:map-v3-combat-death`，真实浏览器完成“开局 -> 玩家战略打击 -> 指定 supply truck -> force impact -> `ENTITY_DESTROYED` -> V3 death/tombstone sample -> 截图”的全链路。
- 新增/更新单测覆盖玩家指定战略目标优先级、诊断可点杀预估、battle report destroyed ids、死亡 visual sample 保底和 V3 visual summary/composition 闭合。
- 验证：`node --check src/services/gameDiagnostics.js src/game/playerCommandIntentAdapter.js src/game/totalWarSandboxMissionSystem.js src/services/GameLoopController.js src/map-v3/WorldMapV3Runtime.js scripts/playwright-map-v3-combat-death-smoke.mjs` 通过。
- 验证：`npm test -- tests/game/totalWarSandboxMissionSystem.test.js tests/services/gameLoopController.test.js tests/game/playerCommandIntentAdapter.test.js tests/map-v3/worldMapV3Runtime.test.js tests/three/totalWarSandboxDescriptors.test.js tests/store/renderSnapshotSelectors.test.js` 通过 88 项；补充回归组 `npm test -- tests/map-v3/worldMapV3Runtime.test.js tests/services/gameLoopController.test.js tests/game/totalWarSandboxMissionSystem.test.js tests/three/totalWarSandboxDescriptors.test.js tests/store/renderSnapshotSelectors.test.js` 通过 82 项。
- 验证：`npm run lint` 通过；`$env:NEXT_PUBLIC_MAP_RUNTIME='v3'; npm run build` 通过。
- 5214 production server：`BASE_URL=http://127.0.0.1:5214/silicon-hegemony npm run playwright:map-v3-combat-death` 通过；真实样本为 `Niedersachsen, Germany` 的 missile silo 发射 `cruise_missile`，点杀 `Baden-Württemberg, Germany` 的 supply truck，V3 输出 `deathPulses=1`、`bySource.tombstone_event=1`、`byActionKind.death=1`，截图保存到 `.codex/map-v3-combat-death-smoke.png`。
- 当前边界：本轮闭合真实战斗死亡视觉反馈；后续仍需扩展更多武器弹种、爆炸/残骸多帧资产、补给车 cargo / load-unload、平民 flee/repair/resupply 等更细 visual action，以及 AI 开关下的非 AI 规则模拟验收。

## 2026-06-09 第四十三轮实现记录

- Linnaeus subagent 只读审计了 AI 关闭 / 本地规则护栏，确认当前 LLM off / local_rules 路径与全人类开局可运行；仍缺“非 human AI faction + LLM disabled 由 AI scheduler 自然调度”的真实浏览器 smoke，本轮记录为后续缺口。
- Galileo subagent 只读审计了补给装卸现状，确认 `supplyLogisticsSystem.js` 已有装弹/卸弹 tick 草案，但尚未接入主循环和 V3 visual descriptor；本轮采纳“no-AI local rule supply tick + V3 work pulse”的最小切片。
- `totalWarSandboxSchema` 新增 `supplyLogistics` 状态根，旧存档 normalize 会补齐 `recent` 与 `lastTickAtMs`，避免主循环后勤事件依赖临时兜底。
- `RealtimeSimulationEngine` 接入 30s supply tick：会克隆需要变更的补给车/防空实体、调用 `advanceSupplyLogisticsSimulation()`，并把 `supply_truck_loaded` / `supply_truck_unloaded` 桥接成 `logistics` world event。
- `buildTotalWarSandboxDescriptors()` 新增补给后勤 visual-only descriptor：补给车装弹/卸弹事件会生成 `source=supply_logistics_event`、`actionKind=work`、`actionCode=3` 的短 TTL pulse，并定位到对应 truck / settlement。
- V3 debug sample 采样拆分为常规 moving samples 与 visual-only 候选池；死亡残骸和补给后勤样本即使在大量 civilian visual jobs 存在时也会优先保留，避免 smoke 只能看到 summary 看不到具体样本。
- `renderSnapshotSelectors` 新增 supply logistics pulse signature；补给装卸 pulse 活跃/过期会刷新地图，普通模拟时间推进不会让地图持续重渲染。
- `GameLoopController.render_game_to_text()` 暴露 `supplyLogisticsSummary` 和 `latestSupplyLogisticsEvents`，Playwright 可以从真实页面追踪补给车 cargo、事件和 V3 visual pulse。
- `scripts/playwright-local-rule-supply-smoke.mjs` 扩展为在 LLM 全关、本地规则补给场景后继续推进 supply tick，并验证 V3 `supply_logistics_event` work pulse、`positionSource=visualDescriptor` 和真实后勤事件。
- 新增/更新单测覆盖 supply root schema、Realtime supply tick、descriptor work pulse、V3 visual summary/sample 优先级、render snapshot pulse signature 和 smoke 变量回归。
- 验证：`node --check src/engine/RealtimeSimulationEngine.js src/three/totalWarSandboxDescriptors.js src/map-v3/WorldMapV3Runtime.js src/store/renderSnapshotSelectors.js src/services/GameLoopController.js src/game/totalWarSandboxSchema.js scripts/playwright-local-rule-supply-smoke.mjs tests/game/realtimeSimulationEngine.test.js tests/game/totalWarSandboxSchema.test.js` 通过。
- 验证：`npm test -- tests/game/realtimeSimulationEngine.test.js tests/game/totalWarSandboxSchema.test.js tests/three/totalWarSandboxDescriptors.test.js tests/map-v3/worldMapV3Runtime.test.js tests/store/renderSnapshotSelectors.test.js tests/game/economyResourceSystem.test.js tests/game/totalWarSandboxMissionSystem.test.js` 通过 138 项。
- 验证：`npm test -- tests/map-v3/worldMapV3Runtime.test.js tests/store/renderSnapshotSelectors.test.js tests/three/totalWarSandboxDescriptors.test.js` 通过 43 项；补充 `npm test -- tests/map-v3/worldMapV3Runtime.test.js` 通过 27 项。
- 验证：`npm run lint` 通过；`$env:NEXT_PUBLIC_MAP_RUNTIME='v3'; npm run build` 通过。
- 5215 production server：`BASE_URL=http://127.0.0.1:5215/silicon-hegemony npm run playwright:local-rule-supply` 通过；真实页面完成 ammunition/fuel/power 三类本地规则 `SUPPLY_CONVOY`，并在 V3 debug 中抓到 `supplyLogisticsPulses=8`、`visualSource=supply_logistics_event`、`actionCode=3`、`actionKind=work`、`logisticsEventType=supply_truck_loaded` 的补给车样本，截图 `.codex/local-rule-supply-smoke.png`。
- 当前边界：本轮闭合补给车装弹/卸弹主循环与 V3 像素反馈；仍缺道路/中途 cargo 实体、补给车被拦截/抢劫、玩家可视化调度 UI、多资源配送优化，以及非 human AI faction 在 LLM disabled 下由 scheduler 自然产出本地规则决策的 smoke。

## P4 局部分块

- [x] chunk index。
- [x] viewport chunk loader。
- [x] selected territory neighborhood chunk（设施/据点 point chunk 第一版）。
- [x] local polygon/boundary layer（设施/据点 footprint line 第一版）。
- [x] local infrastructure corridor / road line layer（建筑到 hub 廊道线第一版）。
- [x] local district / influence tile fill layer（局部区块底色第一版）。
- [x] local detail candidate index / signature cache（高缩放局部设施候选分块索引）。
- [x] local picking（设施/据点 point picking 第一版）。

## P5 默认切换与删除旧地图

- [x] V3 分散 smoke 全绿。
- [x] V3 default smoke gate 全绿。
- [x] V3 action/assault/military perf smoke 全绿。
- [x] 默认 runtime 改 V3。
- [x] `GpuGlobeMap.jsx` 移入 legacy 或删除。
- [x] 默认 V3 smoke 禁止请求旧 high boundary / dense fill render assets。
- [x] 旧 high global boundary / dense fill full render cache 改为 legacy explicit opt-in。
- [ ] 物理删除旧 high global boundary / dense fill 资产与 legacy full render cache。

## 子任务清单

未加链接的原条目是当时的规划占位，仓库未见对应独立文件，原清单保留。

- [2026-06-08-map-v3-runtime-skeleton.md](2026-06-08-map-v3-runtime-skeleton.md)
- `2026-06-08-map-v3-pixel-world-atlas.md`
- `2026-06-08-map-v3-gameplay-instance-layers.md`
- `2026-06-08-map-v3-local-detail-chunks.md`
- `2026-06-08-map-v3-missile-and-radar-layers.md`
- [2026-06-08-map-v3-default-smoke-gate.md](2026-06-08-map-v3-default-smoke-gate.md)
- [2026-06-08-map-v3-worldbox-pixel-agents.md](2026-06-08-map-v3-worldbox-pixel-agents.md)
