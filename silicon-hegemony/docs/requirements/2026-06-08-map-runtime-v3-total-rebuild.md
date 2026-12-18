# 地图 Runtime V3 彻底重做需求

- 创建日期：2026-06-08
- 状态：draft -> implementation started
- 决策：`docs/decisions/2026-06-08-map-runtime-v3-total-rebuild-technical-choice.md`
- 父任务：`tasks/done/2026-06-08-map-runtime-v3-total-rebuild-parent.md`

## 用户意图

用户要求“把整个地图彻底作废重做，寻找最好的技术方案”。本需求不再把目标定义成“修复旧地图卡顿”，而是建立一个可替代旧地图的新 runtime。

## 产品目标

地图必须服务“现代世界盒子 + 先发制人 + 本游戏特性 + 群星/钢铁雄心/文明式科技与经济系统”的混合玩法：

- 玩家可以像世界盒子一样投放单位、建筑、导弹和事件。
- 玩家也可以直接操作国家、部队、生产、科技、经济、外交和战争。
- AI 可以开启/关闭；关闭 AI 时地图和模拟仍能运作。
- 现代战争地图要表达枪炮、装甲、无人机、雷达、防空、导弹、核威慑和基础设施。
- 美术风格走像素战略地图，而不是写实 GIS。

## 核心验收

### FR-001 独立 Three.js Runtime

- V3 必须是 plain Three.js imperative runtime。
- React 只传递 view snapshot 和接收 selection/tool events。
- runtime 自己管理 renderer、camera、layers、resize、input、debug、dispose。

验收：

- `?mapRuntime=v3` 可打开 V3。
- `window.render_map_v3_to_text()` 可读。
- `window.render_map_to_text()` 在 V3 下指向 V3 debug。

### FR-002 世界远景不使用全球 Polygon Mesh

- 世界远景使用低分辨率像素纹理。
- 地块颜色变化写 atlas 或 tile，不重建全球地块 mesh。
- 不再在 high zoom world view 打开全球 dense fill 或 high boundary。

验收：

- debug 输出 `rendersGlobalPolygonMesh=false`。
- world high zoom triangles <= 20k。

### FR-003 高缩放交互必须流畅

- 缩放越高，拖动灵敏度越低。
- 拖动期间隐藏或降级非必要图层。
- 交互期间不触发 React 高频 render。

验收：

- debug 输出 `dragSensitivity`。
- high zoom drag p95 frame gap <= 32ms 作为目标，短期 first pass <= 50ms。

### FR-004 地图对象走实例层

- 单位、载具、建筑、城市、任务、导弹、爆炸、雷达覆盖等全部使用 batched/instanced/buffer layer。
- 不能为每个对象创建独立 React element 或 Object3D。

验收：

- debug 输出 `instanceCounts`。
- 2 万级对象不突破个位数主要 draw calls。

### FR-005 局部分块承载细节

- 局部 chunk 才允许高精度边界、地块填充、道路、建筑 footprint、战线和城市细节。
- chunk 由视域、选中地块、国家聚焦、玩家工具决定。

验收：

- debug 输出 `activeChunkCount`。
- local chunk triangles <= 120k。

### FR-006 Picking 与工具接口

- hover 默认 CPU 空间索引，低频采样。
- click 可 CPU nearest 或 color-id picking。
- 玩家投放单位/建筑/导弹必须通过 bridge 生成 action draft。

验收：

- `window.__siliconHegemonyMapSandboxTools.read()` 返回 V3 状态。
- `prepareDeployEntity()` 可在 V3 选择地块后生成 draft。

## 非目标

- 不做在线真实地图服务。
- 不引入 MapLibre 作为主 runtime。
- 不把 WebGPU 设为默认。
- 不在第一阶段实现完整局部分块。
- 不立即删除 legacy 文件，先用 feature flag 验证 V3。

## 技术需求

### View Snapshot

V3 接收最小化 snapshot：

```js
{
  factions,
  territories,
  totalWarSandbox,
  mapDisplayTerritoryIds,
  playableTerritoryIds,
  startView,
  turnSeed
}
```

禁止传入 renderer 对象、React component、DOM 节点、Redux store 或可变游戏规则实例。

### Debug Probe

V3 debug 至少输出：

```js
{
  mapRuntime: 'v3',
  runtimeVersion: 3,
  renderMode: 'pixel-strategic-plane-v3',
  zoomPercent,
  cameraZoom,
  dragSensitivity,
  rendererDrawCalls,
  rendererTriangles,
  rendererPoints,
  activeChunkCount,
  textureTileCount,
  instanceCounts,
  pickingMode,
  rendersGlobalPolygonMesh
}
```

### 视觉约束

- atlas 和 sprites 使用 nearest filtering。
- UI 文本仍用 DOM，地图对象用像素 glyph。
- 避免单色调；政治、军事、经济、赛博图层要有清晰色彩语义。

## 当前第一刀

第一刀目标是“能打开、能缩放拖动、能选中地块、能被探针测试”，不是最终视觉。

交付：

- [x] `src/map-v3/WorldMapV3Runtime.js`
- [x] `src/components/MapRuntimeV3Bridge.jsx`
- [x] `scripts/playwright-map-v3-smoke.mjs`
- [x] `package.json` 增加 `playwright:map-v3`

## 第一轮验收结果

- `npm run lint` 通过。
- `npm run build` 通过。
- `npm test -- tests/map-v3/worldMapV3Runtime.test.js tests/map-v2/worldMapRuntime.test.js tests/three/totalWarSandboxDescriptors.test.js` 通过，13 项通过。
- `BASE_URL=http://127.0.0.1:5188/silicon-hegemony npm run playwright:map-v3` 通过。
- V3 high zoom normal：`zoomPercent=98`、`rendererDrawCalls=4`、`rendererTriangles=2`、`rendererPoints=23276`、`rendersGlobalPolygonMesh=false`。
- V3 drag reduced：`rendererDrawCalls=1`、`rendererTriangles=2`、`rendererPoints=0`、p95 RAF gap `33ms`。
- 缩放灵敏度联动：`zoomPercent=2` 时 `dragSensitivity=0.983`，`zoomPercent=98` 时 `dragSensitivity=0.177`。

## 第二轮验收结果

- V3 玩法层已接入 Total War descriptor 契约：
  - Mission route：`marchTrailDescriptors`
  - Strategic missile arc：`missionDescriptors` 中的 `STRATEGIC_STRIKE`
  - Combat effect：`combatEffectDescriptors`
- 新增 debug 字段：
  - `totalWarDescriptorVersion`
  - `totalWarMissionRouteSegmentCount`
  - `totalWarMissionRouteStyle`
  - `totalWarCombatEffectStyle`
  - `totalWarCombatEffectTypeCounts`
  - `totalWarMissileArcStyle`
- `npm test -- tests/map-v3/worldMapV3Runtime.test.js` 通过，9 项通过。
- `npm test -- tests/map-v3/worldMapV3Runtime.test.js tests/map-v2/worldMapRuntime.test.js tests/three/totalWarSandboxDescriptors.test.js tests/game/totalWarSandboxMissionSystem.test.js` 通过，33 项通过。
- `npm run lint` 通过。
- `npm run build` 通过。
- `BASE_URL=http://127.0.0.1:5190/silicon-hegemony npm run playwright:map-v3` 通过。
- `MAP_RUNTIME=v3 BASE_URL=http://127.0.0.1:5190/silicon-hegemony npm run playwright:assault` 通过，真实页面提交 ASSAULT 后验证 V3 route 与 combat effect layer。
