# 地图 Runtime V2 重做需求

- 创建日期：2026-06-06
- 当前状态：Phase 1 runtime skeleton 已接入 feature flag
- 关联决策：`docs/decisions/2026-06-06-map-runtime-v2-technical-choice.md`
- 关联任务：`tasks/done/2026-06-06-map-runtime-v2-rebuild.md`

## 背景

用户明确要求旧地图彻底作废重做，并寻找最好的技术方案。当前地图已经经过多轮性能补丁，但核心组件仍然过于集中，高缩放时仍会暴露旧架构问题。

本需求把地图重做定义为新的 runtime，而不是继续扩展旧 `GpuGlobeMap.jsx`。

## 目标

```text
地图像流畅 Three.js 地球 demo 一样轻，但保留本游戏需要的现代战争、沙盒投放、科技/经济状态、导弹轨迹和像素风视觉表达。
```

## 必须满足

- 默认 world view 不渲染全球 dense polygon fill mesh。
- world zoom 不触发全球 high boundary。
- 高精度只在局部 chunk、国家聚焦或选中视域内出现。
- 实体、建筑、任务、导弹统一走 instanced/buffer layer。
- React 不参与拖动逐帧状态。
- `render_map_v2_to_text()` 暴露调试摘要。
- 旧 `render_map_to_text()` 在迁移期继续可用。
- 新旧 runtime 能通过 feature flag 切换。

## 非目标

- 不接入完整在线 GIS 底图。
- 不依赖 MapLibre 作为主 runtime。
- 不把 deck.gl 作为主场景管理器。
- 不在第一阶段做完整 WebGPU renderer。
- 不为所有 4561 个行政区在每个 zoom 都绘制高精度 polygon。

## 功能需求

### FR-001 Runtime Ownership

地图 runtime 必须拥有 renderer、scene、camera、controls、layers 和 dispose 生命周期。

验收：

- React 只向 runtime 传 view snapshot。
- 拖动期间 React map render count 不随 pointer move 增长。
- runtime unmount 后 geometry/material/texture 可 dispose。

### FR-002 World Texture Map

世界远景使用 atlas/tile 纹理表达政治、经济、军事、补给和赛博模式。

验收：

- world view draw calls <= 8。
- renderer triangles <= 80k。
- 地图模式切换不重建全球 polygon mesh。

### FR-003 Local Detail Chunk

高精度地块填充和边界必须局部化。

验收：

- 高 zoom world 不打开 global fill。
- 选中地块或国家聚焦时只加载相关 chunk。
- local detail renderer triangles <= 350k。

### FR-004 Instanced Gameplay Layers

单位、建筑、任务、导弹和资源热点不得以大量 React 或独立 mesh 表达。

验收：

- 同类实体共享 geometry/material。
- 更新位置、颜色、状态时只写 typed array 或 instance matrix/color。
- entity count 2 万级时不产生 2 万个 Object3D。

### FR-005 Picking

picking 必须脱离可见 polygon mesh。

验收：

- hover 默认 CPU 空间索引或低频采样。
- click 可以使用 color id picking。
- 交互期不做高频全量 picking。

### FR-006 Debug And Probes

V2 必须从第一天就可测。

验收：

- `render_map_v2_to_text()` 输出：
  - runtimeVersion
  - cameraDistance
  - zoomPercent
  - renderMode
  - activeChunkCount
  - drawCalls
  - triangles
  - instanceCounts
  - textureTileCount
  - pickingMode
- `playwright:map-high-zoom` 能同时记录 legacy 与 V2 指标。

## 质量门槛

| 指标 | 目标 |
| --- | ---: |
| world drag p95 | <= 40ms |
| high zoom world drag p95 | <= 40ms |
| map mode switch longest longtask | < 500ms |
| default world draw calls | <= 8 |
| default world triangles | <= 80k |
| local detail triangles | <= 350k |
| startup canvas visible | < 3s |

## 分阶段交付

1. Phase 0：旧地图止血和可复现探针。
2. Phase 1：V2 runtime skeleton。
3. Phase 2：V2 gameplay instancing。
4. Phase 3：local detail chunks 和 picking。
5. Phase 4：默认切换 V2，旧地图冻结/删除。

## 当前 Phase 0 结果

- 新增 `scripts/playwright-map-high-zoom-probe.mjs` 和 `npm run playwright:map-high-zoom`。
- world high zoom dense fill 已关闭。
- world boundary LOD 已封顶到 low。
- 旧地图高缩放拖动 p95 从 `167ms` 降到 `50-67ms` 实测区间。
- V2 runtime skeleton 已新增 `WorldMapRuntime`、`MapRuntimeBridge`、`?mapRuntime=v2` 切换和 `npm run playwright:map-v2`。
- V2 高缩放 normal 为 `rendererDrawCalls=3`、`rendererTriangles=9,024`；拖动 reduced LOD 为 `rendererDrawCalls=1`、`rendererLines=0`、`rendererPoints=0`、p95 约 `50ms`。
- V2 已接入 Total War entity layer 第一版，normal high zoom 可显示约 `18.8k` 个单位/载具/建筑点；reduced LOD 拖动期间实体层隐藏，保持 `rendererDrawCalls=1`。
- V2 已接入 Mission trail layer 第一版，使用单个 `LineSegments` buffer 渲染出发点 -> 当前点 -> 目标点，并在 reduced LOD 拖动期间隐藏。
- V2 已补齐 `totalWarEntityGlyphs`、`totalWarMarchTrailCount`、`rendersTotalWarMarchTrails`、`totalWarMarchTrailStyle=line-segment-buffer` 调试字段，`playwright:assault` 可通过 `MAP_RUNTIME=v2` 进入 V2 验证路径。
- 当前 V2 行军线仍是性能优先的线段层，不是 legacy `ribbon-arrow` 宽带箭头，也不是最终像素风/流光表现。
