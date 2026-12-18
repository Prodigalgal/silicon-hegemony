# 地图几何缓存渐进式加载优化

## 状态

- 创建日期：2026-05-26
- 当前状态：已实现
- 关联任务：`tasks/done/2026-05-26-map-geometry-progressive-loading.md`
- 关联需求：`docs/requirements/2026-05-26-map-boundary-topology-quality.md`

## 背景

上一轮已将边界线改为拓扑线网并提升 High LOD 细节，但几何缓存体积也随之更明显：

- `fill-positions.f32.bin` 约 `46MB`
- `boundary-positions-high.f32.bin` 约 `12.8MB`
- `boundary-positions-medium.f32.bin` 约 `4.36MB`
- `boundary-positions-low.f32.bin` 约 `2.19MB`

当前 `loadMapGeometryCache()` 一次性并行加载 catalog、center、fill、所有 boundary LOD 和 picking buckets。Setup 页只需要国家/行政区目录，却会间接受重型渲染资产影响；地图首屏也没有“先 low，再补 high/fill”的加载分层。

## 目标

- 将几何缓存加载拆成轻量阶段和重型阶段。
- 轻量 catalog 阶段优先加载 manifest、territory catalog、territory ids，使 Setup 可以尽快可配置。
- outline 阶段在地图挂载后加载 center positions、center territory indexes、低/中 boundary 和 picking buckets。
- render 阶段再加载 high boundary、fill positions、fill territory indexes。
- 保持现有渲染语义：重型缓存未完成时允许运行时 fallback，不让 UI 卡死。
- 在 `render_map_to_text` 暴露 cache 阶段，方便 Playwright 与现场排查。

## 非目标

- 本轮不改变 fill triangulation 结果。
- 本轮不改 Three 材质、颜色或视觉设计。
- 本轮不把远景边界烘焙为纹理；该方案保留为后续性能路线。

## 验收

- `mapGeometryCache` 单元测试覆盖轻量 catalog 和渐进式完整加载。
- Setup 页在重型几何未完成时仍可切换开局范围和地图显示范围。
- 地图 smoke 和 world LOD smoke 通过。
- `npm run lint`、`npm test`、`npm run build` 通过。

## 实现结果

- `src/game/mapGeometryCache.js` 输出 `catalog`、`outline`、`render` 三个加载阶段。
- `TerritoryGeometryContext` 默认只加载 catalog，地图挂载后再请求 outline/render。
- `GpuGlobeMap` 在加载中避免同步重建全球 fill，待 outline/render 到达后再逐步恢复边界、picking 和 fill。
- `render_map_to_text` 暴露 `geometryCacheStage`、`boundaryLodKey`、`boundaryVertexCount`、`fillTriangleCount`。

## 验证摘要

- Setup 阶段实测 geometry 请求只有 `map-geometry-manifest.json`、`territory-catalog.json`、`territory-ids.json`。
- 地图阶段实测从 `loading` 到 `outline`，再到 `render`；outline 使用 medium boundary `363500` 顶点，render 恢复 fill `1284170` 三角。
