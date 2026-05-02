# GPU 地图精确命中与稳定填充架构决策

## 状态

- 当前状态：已采纳
- 创建日期：2026-05-02
- 关联需求：`docs/requirements/2026-05-01-gpu-map-accurate-picking-stable-fill.md`
- 关联任务：`tasks/done/2026-05-01-gpu-map-accurate-picking-stable-fill.md`

## 背景

GPU 地图第二轮曾尝试用运行时三角扇生成可见 fill mesh，并基于 `faceIndex -> territoryId` 做命中。该方案已被用户指出视觉错乱，原因是三角扇对复杂行政区、多环、洞、凹多边形和跨经线区域不稳定。

为了彻底闭环 P1，后续不能再把“可见填充”和“命中判定”绑在同一套临时面片上，也不能保留 Pixi 或旧 2D projected geometry 作为兼容路径。

## 决策

P1 分为两个解耦目标：

1. **精确命中先行**：采用 `raycast sphere -> lon/lat -> GeoJSON point-in-polygon -> territoryId`。
   - 可见层继续保持稳定的球体、边界线、中心点。
   - 命中层直接使用原始 GeoJSON rings，不依赖可见 fill mesh。
   - 通过空间索引减少候选 ring 数量。
2. **稳定填充后置**：采用构建期 triangulation / 二进制数据管线。
   - 不使用运行时三角扇。
   - 不在可见层引入未经样本验证的填充面。
   - 可见填充必须通过几何样本测试和 Playwright 视觉回归后再启用。

## 拒绝方案

- 拒绝恢复 Pixi fallback。
- 拒绝恢复旧 `projectedGeometry` 或 2D d3 投影链路。
- 拒绝继续使用第二轮的三角扇 fill mesh。
- 拒绝长期保留中心点近似 picking 作为正式路径。
- 拒绝为了兼容历史代码保留多套默认命中逻辑。

## 模块边界

- `src/three/globeMath.js`
  - 经纬度和球面向量互转。
  - 经度归一化、跨经线 unwrap、角距离等纯函数。
- `src/three/globeBoundaryGeometry.js`
  - 只负责边界线和中心点几何。
  - 从当前 `globeGeometry.js` 中拆出边界职责。
- `src/three/globePickingIndex.js`
  - 从 `territoryCatalog.featuresById` 构建 picking index。
  - 存储 outer rings、holes、bbox、territoryId。
  - 提供 `pickTerritoryIdByLonLat(lon, lat, index)`。
- `src/three/globeFillPreprocess.js`
  - 后续构建期填充预处理入口。
  - 负责 triangulation、索引、二进制输出规划。
- `src/components/GpuGlobeMap.jsx`
  - 只接入命中服务，不包含 polygon 算法细节。
  - pointer 事件中只做 raycast 和调用 picking API。

## 删除与收敛规则

- P1 命中路径落地后，运行时不得继续调用 `findNearestTerritoryId` 作为正式 hover/click 逻辑。
- 如果保留中心点匹配，只能作为测试或 debug 工具，并且不能接入默认 UI。
- 不重新引入 `fillPositions`、`fillTerritoryIdsByFace`、`buildFillColorBuffer`、`getTerritoryIdFromFace` 这组第二轮 API。
- 所有新增临时 feature flag 必须带结束条件；P1 完成时默认路径只能有一套命中逻辑。
- 若新增 triangulation 依赖，必须只服务稳定填充管线，不得混入游戏规则层。

## 验收门槛

- 单元测试覆盖 point-in-polygon、holes、跨经线、多环和边界点。
- Playwright 地图视觉 smoke 继续通过，且 hover/click 不造成视觉错乱。
- 命中准确性优先于可见填充；可见填充未完成不阻塞精确命中闭环。
- P1 完成后，任务文档必须列出删除的历史无效代码和剩余非阻塞事项。

## 2026-05-02 执行结果

- 精确命中路线已按本决策落地。
- 默认 hover/click 已从中心点近似切换到 GeoJSON picking index。
- `findNearestTerritoryId` 已从默认运行时删除。
- 第二轮 fill API 未恢复。
- 稳定填充已由 `src/three/globeFillPreprocess.js` 接管，走 `earcut` triangulation 与运行时只消费预处理几何的路线。
