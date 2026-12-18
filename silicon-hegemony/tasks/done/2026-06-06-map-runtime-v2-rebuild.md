# 地图 Runtime V2 彻底重做

- 状态：superseded（旧方案归档）
- 2026-12-17 复核：V3 的技术决策明确不再延续 V2，现行 WebGL 也没有把 V2 当主入口；未勾选项按历史保留。
- 创建日期：2026-06-06
- 优先级：P0
- 关联决策：`docs/decisions/2026-06-06-map-runtime-v2-technical-choice.md`
- 关联需求：`docs/requirements/2026-06-06-map-runtime-v2-rebuild.md`

## 目标

废弃旧 `GpuGlobeMap.jsx` 的长期架构，建立独立 Map Runtime V2。旧地图只保留过渡能力，不再继续扩展新系统。

## Phase 0：Legacy Stopgap 与基线

- [x] 新增高缩放专项探针：`scripts/playwright-map-high-zoom-probe.mjs`。
- [x] `package.json` 新增 `playwright:map-high-zoom`。
- [x] 记录旧策略高缩放基线：
  - `rendersFillMesh=true`
  - `rendererTriangles=2,592,532`
  - `boundaryLodKey=high`
  - `boundaryVertexCount=1,065,340`
  - `drag p95=167ms`
- [x] world 模式高缩放不再打开全球 dense fill。
- [x] world 模式 boundary LOD 封顶到 low。
- [x] 过渡修复后高缩放基线：
  - `rendersFillMesh=false`
  - `rendererTriangles=24,192`
  - `boundaryLodKey=low`
  - `boundaryVertexCount=182,798`
  - `drag p95=50-67ms`

## Phase 1：Runtime Skeleton

- [x] 新建 `src/map-v2/WorldMapRuntime.js`。
- [x] 新建 `src/components/MapRuntimeBridge.jsx`。
- [x] 使用 plain Three.js 管理 renderer/scene/camera。
- [x] 渲染 globe body + political atlas + low boundary + center points。
- [x] 接入 resize、drag、wheel zoom 和按钮缩放。
- [x] 暴露 `window.render_map_v2_to_text()`，并为现有脚本兼容 `window.render_map_to_text()`。
- [x] 增加 feature flag：`NEXT_PUBLIC_MAP_RUNTIME=v2`、`?mapRuntime=v2`、`SILICON_HEGEMONY_MAP_RUNTIME=v2`。
- [x] V2 拖动 reduced LOD 只保留 globe texture，并设置 `__siliconHegemonyMapInteractionActive`。
- [ ] 接入 touch pinch zoom。

## Phase 2：Gameplay Layers

- [x] settlement/agent/entity glyph instancing 第一版：V2 使用批量 `Points` 渲染 Total War 实体。
- [x] mission trail buffer layer 第一版：V2 使用单个 `LineSegments` buffer 渲染 Mission 出发点 -> 当前点 -> 目标点。
- [ ] missile trajectory layer。
- [x] combat effect layer 第一版：V2 使用批量 `LineSegments` + `Points` 表达 projectile、impact、missile launch/intercept/strategic impact。
- [ ] 地图模式颜色 atlas dirty update。

## Phase 3：Local Detail Chunk

- [ ] 按国家/视域/选中邻域加载局部 fill/boundary。
- [ ] local chunk LOD。
- [ ] local picking index。
- [ ] 地图工具投放落点接入 V2 picking。

## Phase 4：Default Switch

- [x] `playwright:map-high-zoom` 支持 V2 断言。
- [x] 新增 `npm run playwright:map-v2`。
- [x] `playwright:map`、`playwright:world-lod`、`playwright:military-perf` 支持 `MAP_RUNTIME=v2` 分支断言。
- [ ] V2 默认开启。
- [ ] 旧 `GpuGlobeMap.jsx` 移入 legacy 或删除。

## 验证命令

```powershell
$env:BASE_URL='http://127.0.0.1:5183/silicon-hegemony'
npm run playwright:map-high-zoom
npm run playwright:map-v2
$env:MAP_RUNTIME='v2'
npm run playwright:assault
npm run playwright:world-lod
npm run playwright:military-perf
npm run lint
npm run build
```

### 2026-06-06 V2 Mission Trail 验证

- `npm test -- tests/map-v2/worldMapRuntime.test.js tests/three/totalWarSandboxDescriptors.test.js`：通过，8 项通过。
- `npm run lint`：通过。
- `npm run build`：通过。
- `BASE_URL=http://127.0.0.1:5186/silicon-hegemony npm run playwright:map-v2`：通过；V2 high zoom normal `drawCalls=4`、`triangles=9,024`、`points=23,264`，drag reduced LOD `drawCalls=1`、`lines=0`、`points=0`，本次 p95 `67ms`。
- `MAP_RUNTIME=v2 ASSAULT_SMOKE_SCREENSHOT_PATH=.codex/total-war-v2-march-line.png BASE_URL=http://127.0.0.1:5186/silicon-hegemony npm run playwright:assault`：通过；验证 V2 中玩家提交 ASSAULT 后存在 moving entity 和 Mission 行军尾迹。
- in-app Browser 打开 `http://127.0.0.1:5186/silicon-hegemony?mapRuntime=v2` 成功，入口页无 warning/error。

### 2026-06-06 V2 Combat Effect 与 Smoke 扩展验证

- subagent Boyle `019e9d29-4263-7f90-b2da-ecae77ac658d` 完成 V2 combat effect buffer layer 第一刀。
- subagent Heisenberg `019e9d29-5e70-7963-9123-05a3843f4cb1` 完成 `playwright:map`、`playwright:world-lod`、`playwright:military-perf` 的 V2 分支。
- `node --check scripts/playwright-world-globe-lod-smoke.mjs; node --check scripts/playwright-military-performance-smoke.mjs; node --check scripts/playwright-map-visual-smoke.mjs; node --check scripts/playwright-assault-smoke.mjs`：通过。
- `npm test -- tests/map-v2/worldMapRuntime.test.js tests/three/totalWarSandboxDescriptors.test.js`：通过，10 项通过。
- `npm run lint`：通过。
- `npm run build`：通过。
- `npm test`：通过，260 项通过。
- `BASE_URL=http://127.0.0.1:5187/silicon-hegemony npm run playwright:map-v2`：通过；V2 high zoom drag p95 `50ms`，drag reduced LOD `drawCalls=1`、`triangles=9,024`、`lines=0`、`points=0`。
- `MAP_RUNTIME=v2 ASSAULT_SMOKE_SCREENSHOT_PATH=.codex/total-war-v2-combat-effect.png BASE_URL=http://127.0.0.1:5187/silicon-hegemony npm run playwright:assault`：通过；验证 V2 ASSAULT 行军/交火链路未回退。
- `MAP_RUNTIME=v2 BASE_URL=http://127.0.0.1:5187/silicon-hegemony npm run playwright:world-lod`：通过。
- `MAP_RUNTIME=v2 BASE_URL=http://127.0.0.1:5187/silicon-hegemony npm run playwright:military-perf`：通过；`pressedMs=361`、`switchLongest=272ms`、`dragP95Gap=50ms`。
- `MAP_RUNTIME=v2 BASE_URL=http://127.0.0.1:5187/silicon-hegemony npm run playwright:map`：通过。
- `BASE_URL=http://127.0.0.1:5187/silicon-hegemony npm run playwright:world-lod`：legacy 默认路径通过。

## 当前边界

- Phase 0 只是止血，不是最终地图。
- world high zoom 现在牺牲了全球 high boundary 细节，换取流畅性。
- 细节恢复必须走 V2 local chunk，不再允许 global high-detail fallback。
- Phase 1 已能通过 feature flag 打开 V2，但 V2 还没有导弹轨迹、实体 instancing、局部 chunk、pinch zoom 和默认替换。
- V2 已能显示 Total War 实体层，normal high zoom 为 `rendererDrawCalls=4`、`rendererTriangles=9,024`、`rendererPoints≈23k`、`totalWarEntityCount≈18.8k`。
- V2 已能显示 Mission 行军尾迹第一版，debug 输出 `totalWarMarchTrailCount`、`rendersTotalWarMarchTrails` 和 `totalWarMarchTrailStyle=line-segment-buffer`；旧地图的 `ribbon-arrow` 宽带/箭头可读性仍待 V2 第二刀补齐。
- V2 已能显示 combat effect 第一版，debug 输出 `totalWarCombatEffectCount`、`totalWarCombatEffectLineCount`、`totalWarCombatEffectPointCount` 和 `totalWarCombatEffectStyle=line-point-buffer`；当前是轻量 buffer 表现，不是最终 shader/动画淡出。
- V2 debug hook 已补齐 `totalWarEntityGlyphs` legacy smoke 摘要，`playwright:assault` 可通过 `MAP_RUNTIME=v2` 跑 V2 路径。
- 当前 V2 高缩放拖动 reduced LOD 为 `rendererDrawCalls=1`、`rendererTriangles=9,024`、`rendererLines=0`、`rendererPoints=0`，本机 smoke p95 约 `50-67ms`；仍需继续压到目标 `<=40ms`。
