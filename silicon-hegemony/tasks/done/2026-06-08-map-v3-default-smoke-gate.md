# Map V3 Default Smoke Gate

- 创建日期：2026-06-08
- 父任务：`tasks/done/2026-06-08-map-runtime-v3-total-rebuild-parent.md`
- 状态：done（原阶段完成）
- 2026-12-17 复核：已有不使用强制参数的默认 V3 路径和同路径烟测结果，13 项清单已经勾选。
- 建议来源：`tasks/done/2026-06-08-map-v3-next-slice-readiness.md`

## 目标

在真正把地图默认 runtime 从 legacy 切到 V3 之前，先建立一个“默认候选门禁”：

- 不使用 `?mapRuntime=v3`。
- 不写 `SILICON_HEGEMONY_MAP_RUNTIME` localStorage。
- 通过构建期默认值或代码默认值进入 V3。
- 证明玩家首局、V3 debug、地图工具、缩放/拖动性能预算都能跑通。

## Scope

- `scripts/playwright-map-v3-default-gate-smoke.mjs`
- `package.json`
- 本任务文档
- `progress.md`
- `tasks/done/2026-06-08-map-runtime-v3-total-rebuild-parent.md`
- `tasks/done/2026-06-08-map-v3-runtime-skeleton.md`

## 验收

- [x] 新增 `playwright:map-v3-default-gate` 脚本入口。
- [x] Gate 拒绝带 `?mapRuntime=` 的 URL。
- [x] Gate 拒绝 `MAP_RUNTIME` 强制值。
- [x] Gate 在 page init 中清理 `SILICON_HEGEMONY_MAP_RUNTIME`，验证运行时没有 localStorage runtime override。
- [x] Gate 验证 `mapRuntime=v3`、`runtimeVersion=3`、`renderMode=pixel-strategic-plane-v3`。
- [x] Gate 验证 `rendersGlobalPolygonMesh=false`、`rendersFillMesh=false`、`rendererTriangles <= 20000`。
- [x] Gate 验证 entity glyph atlas/style/count summary。
- [x] Gate 验证 radar / air-defense / strike coverage ring 非空且线段预算 `< 2000`。
- [x] Gate 通过经纬度反算 canvas 坐标，真实点击一个 V3 pick target。
- [x] Gate 验证 `prepareDeployEntity({ entityType: 'infantry' })` 可生成 `DEPLOY_ENTITY` draft。
- [x] Gate 验证高缩放 `dragSensitivity <= 0.25`。
- [x] Gate 验证拖动期间 `interactionLod=reduced`、draw calls/lines/points 降级。
- [x] Gate 验证页面只有 1 个 canvas，控制台无未豁免 error/warning。

## 2026-06-08 实现记录

- 新增 `scripts/playwright-map-v3-default-gate-smoke.mjs`。
- 新增 `playwright:map-v3-default-gate` npm script。
- `GameMap.jsx` 的 runtime env 读取从 `globalThis.process?.env?.NEXT_PUBLIC_MAP_RUNTIME` 改为 `process.env.NEXT_PUBLIC_MAP_RUNTIME`，确保 Next 客户端生产构建会静态注入默认 runtime。
- Gate 不主动设置 URL query，也不写 runtime localStorage；这是和已有 `playwright:map-v3` / entity glyph / coverage smoke 的核心区别。
- Gate 进入首局后读取 `render_map_v3_to_text()` / `render_map_to_text()` 和 `render_map_sandbox_tools_to_text()`。
- 因 V3 `readPickTargets()` 当前暴露经纬度而非屏幕坐标，gate 在脚本内按 V3 2:1 像素战略平面、camera zoom、canvas bounding box 反算 canvas 点击坐标，再用真实鼠标点击验证 selection。
- Gate 先覆盖首局与地图操作，不把完整 `ASSAULT` 长链路内联进来；完整战斗可视化仍由 `MAP_RUNTIME=v3 npm run playwright:assault` 负责。

## 验证命令

```powershell
node --check scripts/playwright-map-v3-default-gate-smoke.mjs
$env:NEXT_PUBLIC_MAP_RUNTIME='v3'
npm run build
node node_modules/next/dist/bin/next start --hostname 0.0.0.0 --port <isolated-port>
$env:BASE_URL='http://127.0.0.1:<isolated-port>/silicon-hegemony'
npm run playwright:map-v3-default-gate
```

## 当前边界

- `GameMap.jsx` 的代码默认值已永久改成 V3；该 gate 现在验证的是无 `?mapRuntime`、无 runtime localStorage、无 `MAP_RUNTIME` 的真实默认路径。
- `NEXT_PUBLIC_MAP_RUNTIME` 仍可用于构建期强制 v2/v3 回归；默认门禁禁止 `MAP_RUNTIME`，避免把代码默认验证误变成环境变量验证。
- 通用 `playwright:map` / `playwright:world-lod` 已补 V3 分支，可在默认 V3 下通过；legacy/V2 仍保留显式 override 回归。
- V3 local detail chunks 仍未完成；若默认切换要求高缩放局部高精度边界/道路/建筑 footprint，它仍是后续阻塞项。

## 2026-06-08 验证结果

- `node --check scripts/playwright-map-v3-default-gate-smoke.mjs` 通过。
- `npm run lint` 通过。
- `NEXT_PUBLIC_MAP_RUNTIME=v3 npm run build` 通过。
- 5196 production server 上 `BASE_URL=http://127.0.0.1:5196/silicon-hegemony npm run playwright:map-v3-default-gate` 通过。
- Gate 结果：
  - URL 无 `mapRuntime` query，localStorage 无 `SILICON_HEGEMONY_MAP_RUNTIME`。
  - `mapRuntime=v3`、`runtimeVersion=3`、`renderMode=pixel-strategic-plane-v3`。
  - 初始 `rendererTriangles=2`、`rendererLines=418`、`rendererPoints=23296`、`rendersGlobalPolygonMesh=false`。
  - 真实点击 `Central, Ghana` 并生成 `DEPLOY_ENTITY` draft。
  - 高缩放 `zoomPercent=98`、`dragSensitivity=0.177`。
  - 拖动 reduced LOD `rendererDrawCalls=1`、`rendererLines=0`、`rendererPoints=0`。
  - `p95RafGapMs=50`，仍在短期预算内；长期目标继续压到 `<=32ms`。
  - 截图：`.codex/map-v3-default-gate-smoke.png`。
- 默认构建回归：
  - `BASE_URL=http://127.0.0.1:5196/silicon-hegemony npm run playwright:map-v3-strategic-missile` 通过；`totalWarMissileArcCount=2`、`totalWarMissileArcStyle=pixel-plane-arc-buffer`。
  - `MAP_RUNTIME=v3 BASE_URL=http://127.0.0.1:5196/silicon-hegemony npm run playwright:assault` 通过；`Niedersachsen, Germany -> Hamburg, Germany`、`canvas=1`。
  - `BASE_URL=http://127.0.0.1:5196/silicon-hegemony npm run playwright:map-v3` 通过；拖动 reduced LOD `rendererDrawCalls=1`、`rendererLines=0`、`rendererPoints=0`、p95 RAF gap `33ms`。
  - `BASE_URL=http://127.0.0.1:5196/silicon-hegemony npm run playwright:map-v3-radar-air-defense` 通过；`mapV3CoverageCounts.total=10`、`rendererLines=418`。

## 2026-06-09 默认代码路径验证结果

- `GameMap.jsx` fallback 已改为 `v3`；仍保留 `?mapRuntime=legacy` 和 localStorage `legacy` 逃生口。
- `node --check scripts/playwright-map-v3-default-gate-smoke.mjs scripts/playwright-map-visual-smoke.mjs scripts/playwright-world-globe-lod-smoke.mjs scripts/playwright-action-animation-smoke.mjs scripts/playwright-military-performance-smoke.mjs` 通过。
- `npm run lint` 通过。
- `npm run build` 在无 `NEXT_PUBLIC_MAP_RUNTIME=v3` 情况下通过。
- 5175 dev server 上清理 `MAP_RUNTIME` / `NEXT_PUBLIC_MAP_RUNTIME` 后：
  - `BASE_URL=http://127.0.0.1:5175/silicon-hegemony npm run playwright:map-v3-default-gate` 通过。
  - `buildDefaultRuntimeSignal=code-default-or-unknown`，证明不是 `MAP_RUNTIME` 或 `NEXT_PUBLIC_MAP_RUNTIME` 强制值。
  - 默认入口 `mapRuntime=v3`、`runtimeVersion=3`、`renderMode=pixel-strategic-plane-v3`。
  - 初始 `rendererDrawCalls=8`、`rendererTriangles=2`、`rendererLines=418`、`rendererPoints=23306`。
  - 高缩放拖动 `zoomPercent=98`、`dragSensitivity=0.177`、reduced LOD `rendererDrawCalls=1`、`rendererLines=0`、`rendererPoints=0`。
  - 真实点击 `Central, Ghana` 并生成 `DEPLOY_ENTITY` draft。
- 同一默认路径下 `playwright:map`、`playwright:world-lod`、`playwright:action`、`playwright:military-perf`、`playwright:assault`、`playwright:smoke` 均通过。
