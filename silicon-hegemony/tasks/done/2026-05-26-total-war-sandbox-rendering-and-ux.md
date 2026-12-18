# 全面战争沙盒 Phase 5：实体渲染与战场可读性

## 状态

- 状态：superseded（旧方案归档）
- 2026-12-17 复核：老网页的点阵、图层和尾迹计划由后续 V3 和 WebGL 实体呈现接替；不据此宣布所有渲染目标达成。
- 创建日期：2026-05-26
- 优先级：P1
- 关联需求：`docs/requirements/2026-05-26-total-war-sandbox-roadmap.md`

## 已提前落地的前置能力

### 2026-05-26

- `GpuGlobeMap` 已先接入轻量 `TotalWarEntityLayer`，用 point geometry 显示代表化小人、载具和建筑点位。
- `buildTotalWarSandboxDescriptors()` 已支持按国家聚焦范围过滤实体，并使用 `localX/localY` 错开同地块代表点位。
- `buildTotalWarSandboxDescriptors()` 已提前接入 `combatEffectDescriptors`，从 combat event 派生射击、命中、未中、射程外、毁伤、撤退和占领 effect。
- `GpuGlobeMap` 已提前接入 `TotalWarCombatEffectLayer`，用短射击线和目标脉冲表现第一版战斗事件；`InfoPanel` 已显示最近实体战报摘要。
- 该能力仅满足“开局地图能看到建筑和代表性小人/载具”的最小前置，不代表本 Phase 的完整渲染系统已完成。
- 已通过 `playwright:world-lod`、`playwright:map`、`playwright:military-perf` 和 `playwright:assault` 验证实体层计数、国家聚焦 hover/details、世界地图拖动 LOD、军事视图性能预算，以及进攻期间 combat effect / battle report 调试输出。

## 本轮已落地

### 2026-05-26 实体 glyph 战场可读性第一版

- `TotalWarEntityLayer` 已从统一圆点 shader 升级为 Total War 专用 glyph shader。
- 兵种、载具、建筑在同一个批量 point geometry 中以不同轮廓显示，继续避免为每个实体创建 React 组件。
- 实体 buffer 已接入 `categoryCode`、`stateCode` 和 `hpRatio`：
  - `categoryCode` 驱动小人/载具/建筑轮廓。
  - `stateCode` 驱动移动、交战、施工、瘫痪状态色彩。
  - `hpRatio` 驱动受损外圈、低血量色彩和损伤斜纹。
- 国家聚焦下的旧战略屏幕图标在存在 Total War 实体时会缩小并降透明，保留提示但不再遮挡实体点阵。
- `render_map_to_text()` 新增 `totalWarEntityGlyphs` 摘要，输出 unit/vehicle/building、moving/attacking/constructing/disabled、damaged/lowHp 计数。
- `scripts/playwright-assault-smoke.mjs` 已新增真实页面 glyph 摘要断言，保证进入战场后至少存在兵种和建筑，并且分类计数与总数一致。

### 2026-05-26 Mission 行军表现契约第一版

- Mission 创建时会把每个 assigned entity 的起点写入 `metadata.entityOriginsById`，后续推进时按 origin -> target 计算当前位置，避免每 tick 基于上一次当前位置重复插值导致轨迹偏移。
- `buildTotalWarSandboxDescriptors()` 已为执行中实体输出 `movement` 描述，包括 missionId、missionType、status、progress、fromPosition、targetPosition、targetTerritoryId。
- `render_map_to_text()` 的 `totalWarEntityGlyphs` 已新增 `withMission`，可在真实页面里验证当前有实体正在执行 Mission。
- `renderSnapshot` 地图签名已纳入 Total War 实体位置/状态、Mission 进度和最近 combat event，确保实体移动和战斗表现会触发地图层刷新，同时继续忽略普通 HUD/AI 日志噪音。
- `scripts/playwright-assault-smoke.mjs` 已在玩家提交 ASSAULT 后验证地图摘要中存在 `withMission` 与 `moving` 实体。

### 2026-05-26 Mission 行军路线/进度尾迹第一版

- `buildTotalWarSandboxDescriptors()` 已新增 `marchTrailDescriptors`，从 active mission entity 的 `movement` 派生 from/current/target 三点路径。
- `GpuGlobeMap` 新增 `TotalWarMarchTrailLayer`，用批量 `lineSegments` 绘制出发点 -> 当前点 -> 目标点的行军线，放在实体 glyph 下方，避免为每个实体挂 React 组件或 SVG 路径。
- 国家聚焦地图下行军线使用独立 `marchTrailRadius`，与实体/任务点位保持相近高度，减少线条漂浮和遮挡。
- `render_map_to_text()` 新增 `totalWarMarchTrailCount` 与 `rendersTotalWarMarchTrails`，供真实页面 smoke 断言行军线是否处在可渲染状态。
- `scripts/playwright-assault-smoke.mjs` 已在玩家提交 ASSAULT 后同时验证 moving entity 和 march trail，并支持通过 `ASSAULT_SMOKE_SCREENSHOT_PATH` 保存行军中截图。

### 2026-05-27 Mission 行军 ribbon-arrow 可读性第二版

- `TotalWarMarchTrailLayer` 已从 WebGL 细线升级为贴球面 ribbon mesh：已行进路段使用高亮宽带，未行进路段使用较暗窄带。
- 当前实体位置会生成一个三角箭头，直接指向目标地块，让玩家能从地图上读出进攻方向。
- ribbon geometry 仍在单个批量 `BufferGeometry` 中生成，按实体数量自动选择 Uint16/Uint32 index，避免后续大规模 Mission 路线溢出。
- `render_map_to_text()` 新增 `totalWarMarchTrailStyle: "ribbon-arrow"`，`playwright:assault` 已断言新表现层样式，防止回退成难以看清的细线。

## 背景

全面战争沙盒必须让玩家看见战争发生：小人移动、载具推进、建筑施工、炮火射击、补给车队、无人机侦察。但渲染必须走批量 descriptor 和 LOD，不能为每个实体创建 React 组件。

## 目标

- 地图上显示小人、载具、建筑和特效。
- 不同缩放层级有不同可见细节。
- 拖动/缩放期间自动降级。
- 战场可读，不被实体噪点淹没。

## 计划

1. [进行中] 新增 `entityRenderModel` selector：
   - unit descriptors
   - vehicle descriptors
   - building descriptors
   - projectile/effect descriptors（第一版已落地，后续需升级为精细 sprite/粒子层）
2. [进行中] 新增 Three 渲染层：
   - `TotalWarEntityLayer`（第一版已用专用 glyph shader 区分 unit/vehicle/building）
   - `TotalWarMarchTrailLayer`（第二版已用 ribbon-arrow mesh 显示 Mission 出发点/当前点/目标点）
   - `ProjectileEffectLayer`（第一版为 `TotalWarCombatEffectLayer`，复用行动动画 primitive）
   - `UnitInstanceLayer`
   - `VehicleInstanceLayer`
   - `BuildingInstanceLayer`
   - `ConstructionEffectLayer`
3. 设计视觉 LOD：
   - 世界远景：聚合图标和行动线。
   - 中景：显示小队和载具。
   - 国家聚焦：显示更多小人、建筑、射击。
4. 设计 faction 色彩和实体轮廓。
5. 设计战斗/施工/补给状态图标。
6. 增加性能开关：
   - entity quality low/medium/high。
   - max visible units。
   - hide minor civilians。
7. Playwright 视觉 smoke：
   - 非空实体层。
   - 进入战斗时出现射击/爆炸。
   - 拖动期间 LOD 降级。

## 验收标准

- 开局地图能看到建筑和代表性小人/载具。
- 进攻任务期间能看到单位移动和射击。
- 建造任务期间能看到施工状态。
- 世界地图拖动不卡顿。
- `npm run lint`、`npm test`、`npm run build`、地图 smoke 通过。

## 本轮验证

### 2026-05-26

- `npm test -- tests/three/totalWarSandboxDescriptors.test.js`：5 项通过。
- `npm test -- tests/game/totalWarSandboxMissionSystem.test.js tests/three/totalWarSandboxDescriptors.test.js`：17 项通过。
- `npm test -- tests/store/renderSnapshotSelectors.test.js tests/game/totalWarSandboxMissionSystem.test.js tests/three/totalWarSandboxDescriptors.test.js`：22 项通过。
- `npm run lint`：通过。
- `npm test`：211 项通过。
- `npm run build`：通过。
- `BASE_URL=http://127.0.0.1:5176/silicon-hegemony npm run playwright:assault`：通过，真实页面验证 Total War glyph 摘要非空、分类一致，玩家提交 ASSAULT 后存在 `withMission` / `moving` 实体，且 combat effect 和 battle report 未回退。
- 视觉检查：已生成并查看 `.codex/total-war-glyph-map.png` 与 `.codex/total-war-glyph-map-crop.png`，确认德国国家聚焦地图中实体点阵可见，旧战略图标已降为背景提示。
- 行军路线/进度尾迹复测：
  - `npm test -- tests/three/totalWarSandboxDescriptors.test.js`：5 项通过。
  - `npm run lint`：通过。
  - `npm test`：212 项通过。
  - `npm run build`：通过。
  - `ASSAULT_SMOKE_SCREENSHOT_PATH=.codex/total-war-march-trail.png BASE_URL=http://127.0.0.1:5176/silicon-hegemony npm run playwright:assault`：通过，真实页面验证玩家提交 ASSAULT 后存在 moving entity 和 `totalWarMarchTrailCount > 0`。
  - 视觉检查：已查看 `.codex/total-war-march-trail.png`，地图、实体点阵、任务日志和提交反馈正常；当前行军线偏细且容易与实体点阵重合，后续建议升级为屏幕空间宽线/箭头/流光以增强可读性。
- 行军 ribbon-arrow 复测：
  - `npm run lint`：通过。
  - `npm test -- tests/three/totalWarSandboxDescriptors.test.js`：5 项通过。
  - `npm run build`：通过。
  - `ASSAULT_SMOKE_SCREENSHOT_PATH=.codex/total-war-march-ribbon.png BASE_URL=http://127.0.0.1:5176/silicon-hegemony npm run playwright:assault`：通过，真实页面验证玩家提交 ASSAULT 后存在 moving entity、`totalWarMarchTrailCount > 0` 和 `totalWarMarchTrailStyle === "ribbon-arrow"`。
  - 视觉检查：已查看 `.codex/total-war-march-ribbon.png`，行军路线已变成明显宽带和箭头，方向可读性明显强于细线版本。

## 风险

- 视觉实体数量过多会造成 GPU buffer 更新压力。
- 需要提前定义 descriptor 稳定签名，避免每 tick 重建全部 buffer。
