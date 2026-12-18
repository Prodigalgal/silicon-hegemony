# GPU 地图精确命中与稳定填充需求记录

## 状态

- 当前状态：已完成
- 创建日期：2026-05-01
- 关联任务：`tasks/done/2026-05-01-gpu-map-accurate-picking-stable-fill.md`
- 关联需求：`docs/requirements/2026-05-01-gpu-globe-boundary-renderer.md`

## 背景

第二轮 GPU 地图尝试用三角扇构建行政区可见 fill mesh，并通过 `faceIndex -> territoryId` 做精确命中。但用户反馈显示错乱，没有第一轮 GPU 地图好。当前已把三角扇 fill 从默认路径撤下，恢复到边界线 + 中心点的稳定基线。

下一步不能简单重试同一个方案，需要把“可见填充”和“命中判定”拆开规划，选择更稳的算法和数据结构。

## 目标

1. 实现不破坏视觉质量的精确领土 hover/click。
2. 为后续行政区面填充建立稳定数据管线。
3. 支持复杂行政区、多环、洞、凹多边形和跨经线区域。
4. 不回退到 Pixi，不恢复旧 2D 投影链路。

## 推荐方案

优先采用“命中先行、填充后置”的闭环方案：

1. 短期：球面 raycast + GeoJSON point-in-polygon + 空间索引。
   - 可见层继续保持边界线 + 中心点，避免错乱面片影响玩家视觉。
   - 命中层直接使用原始 GeoJSON rings，不依赖可见 fill mesh。
   - pointer 命中球体后转换为经纬度，再在 picking index 中查询 territoryId。
2. 中期：构建期稳定 triangulation / 二进制数据。
   - 在构建期预处理 GeoJSON，处理洞、多环、跨经线。
   - 输出二进制顶点/索引/territoryId 映射，运行时只加载 GPU 友好数据。

## 非目标

- 不再使用当前三角扇作为默认可见填充方案。
- 不把离屏 color picking 作为第一阶段默认路线，因为它仍然需要一套稳定拾取面。
- 不在本规划内迁移天气、前线、图标和行动动画。
- 不用 Pixi 作为 fallback。

## 风险

- point-in-polygon 如果不做空间索引，pointer move 下可能过慢。
- 跨经线、多环和 hole 的判定需要纯函数测试先行。
- 稳定 triangulation 需要处理 GeoJSON 的大量边界异常，可能需要单独脚本和测试样本。
- 精确命中和高质量填充如果强行一次完成，容易再次引入显示错乱。

## 验收标准

- 形成明确实现路线，拆分可见层和命中层。
- 后续实现前先增加几何样本验证。
- hover/click 命中比中心点近似更可靠。
- 视觉层不得出现跨区域错乱三角形。

## 本轮规划结果

- 已将任务拆为三阶段：
  - 阶段 1：样本与回归保护。
  - 阶段 2：短期精确命中，优先评估离屏 color picking。
  - 阶段 3：稳定可见填充，走构建期 triangulation / 二进制数据。
- 已明确不再使用当前三角扇可见 fill mesh 作为默认方案。
- 已明确短期优先命中准确性，中期再恢复可见填充。
- 下一步需要补几何样本清单与 color picking 原型任务。

## 2026-05-02 闭环规划更新

- 新增架构决策：`docs/decisions/2026-05-02-gpu-map-picking-fill-architecture.md`。
- 新增闭环计划：`docs/reports/2026-05-02-gpu-map-p1-closure-plan.md`。
- 阶段顺序调整为：
  - 阶段 A：几何样本与纯函数测试。
  - 阶段 B：精确命中接入。
  - 阶段 C：历史代码收敛。
  - 阶段 D：稳定填充预处理规划。
  - 阶段 E：最终验收与任务关闭。
- P1 关闭前必须移除默认运行时里的中心点近似 picking，不能继续作为正式 hover/click 路径。
- 稳定可见填充如果无法在 P1 中完成，必须拆成独立后续任务，P1 本身以精确命中闭环为关闭条件。

## 2026-05-02 实现结果

- 已实现 `src/three/globeMath.js`：
  - 经纬度与球面向量互转。
  - 经度归一化。
  - 跨经线 ring unwrap。
- 已实现 `src/three/globePickingIndex.js`：
  - 从 GeoJSON Polygon / MultiPolygon 构建 picking polygons。
  - 支持 outer ring、holes、bbox、bucket grid。
  - 支持 `pickTerritoryIdByLonLat`。
- 已将 `GpuGlobeMap` 的默认 hover/click 改为精确命中：
  - raycast 命中球体。
  - local sphere point 转换为 lon/lat。
  - 查询 GeoJSON picking index 返回 territoryId。
- 已移除默认中心点近似 picking：
  - `findNearestTerritoryId` 已从 `src/three/globeGeometry.js` 删除。
  - `centerVectors` 已从 `buildGpuGlobeGeometry` 输出中删除。
- 已补单元测试：
  - `tests/three/globeMath.test.js`。
  - `tests/three/globePickingIndex.test.js`。
  - `tests/helpers/gpuMapGeometryFixtures.js`。

## 验证情况

- `npm run test`：通过，22 个测试全部通过。
- `npm run lint`：通过。
- `npm run build`：通过。
- `npm run playwright:smoke`：通过。
- `npm run playwright:map`：通过。

## 2026-05-02 稳定填充闭环结果

- 已新增稳定填充预处理需求：`docs/requirements/2026-05-02-gpu-map-stable-visible-fill-preprocessing.md`。
- 已新增并完成稳定填充任务：`tasks/done/2026-05-02-gpu-map-stable-visible-fill-preprocessing.md`。
- 已采用 `earcut` 替代第二轮运行时三角扇。
- 已新增 `src/three/globeFillPreprocess.js`：
  - 支持 `Polygon` / `MultiPolygon`。
  - 支持 holes、凹多边形和跨经线 unwrap。
  - 输出 typed arrays 与 `territoryIdsByTriangle`。
  - 对大三角执行递归细分，降低切球风险。
- 已将低透明度 fill layer 接回默认 `GpuGlobeMap`。
- fill mesh 不参与 picking；默认 hover/click 仍使用 `raycast -> lon/lat -> GeoJSON picking index`。
- 已补 `tests/three/globeFillPreprocess.test.js`。

## 最终验证情况

- `npm run test`：通过，33 个测试全部通过。
- `npm run lint`：通过。
- `npm run build`：通过。
- `npm run playwright:smoke`：通过。
- `npm run playwright:map`：通过，`zoom=66->75/75/99`、`brightRatio=0.3641`、`chromaRatio=0.2132`、`dragDiff=0.0277`。

## 关闭结论

- 精确命中已闭环。
- 历史无效三角扇 API 未恢复。
- 稳定可见填充已接入默认 GPU 地图。
- 后续二进制资产输出、LOD 和其他 GPU 图层迁移作为独立优化项处理。
