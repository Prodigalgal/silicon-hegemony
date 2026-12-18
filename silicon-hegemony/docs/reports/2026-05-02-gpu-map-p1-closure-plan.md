# GPU 地图 P1 精确命中与稳定填充闭环计划

## 状态

- 当前状态：已完成（阶段 A/B/C/D/E 均已闭环）
- 创建日期：2026-05-02
- 关联决策：`docs/decisions/2026-05-02-gpu-map-picking-fill-architecture.md`
- 关联任务：`tasks/done/2026-05-01-gpu-map-accurate-picking-stable-fill.md`

## 总体目标

P1 的闭环标准不是“把填充画回来”，而是：

1. hover/click 命中准确、稳定、可测试。
2. 可见地图不再出现第二轮那类错乱三角形。
3. 不保留 Pixi、旧 2D 投影、三角扇 fill、中心点近似 picking 等历史兼容默认路径。
4. 后续填充有明确的数据管线，不再把临时算法塞进运行时渲染组件。

## 当前状态盘点

- 已保留：
  - GPU globe。
  - 球体底图。
  - 高精度边界线。
  - 中心点状态显示。
  - 滚轮、按钮、键盘、双指缩放。
- 已移除：
  - Pixi fallback。
  - `src/pixi/`。
  - 旧 2D projected geometry。
  - 第二轮可见 fill mesh。
- 已于 2026-05-02 收敛：
  - 默认 hover/click 已替换为 `raycast -> lon/lat -> GeoJSON picking index`。
  - `findNearestTerritoryId` 已从默认运行时删除。
  - `globeMath` 和 `globePickingIndex` 已从 `globeGeometry` 中拆出。
- 后续可继续收敛：
  - `globeGeometry.js` 仍承担边界与中心点颜色构建，后续可继续拆薄为 `globeBoundaryGeometry.js`。
  - 地图数据仍可进一步本地化、LOD 化和二进制化。

## 阶段 A：几何样本与纯函数测试

目标：先建立回归保护，再实现命中。

新增或调整文件：

- `tests/three/globeMath.test.js`
- `tests/three/globePickingIndex.test.js`
- `tests/helpers/gpuMapGeometryFixtures.js`
- `src/three/globeMath.js`
- `src/three/globePickingIndex.js`

测试样本必须包含：

- 简单矩形 polygon。
- 带 hole 的 polygon。
- MultiPolygon 岛屿。
- 凹多边形。
- 狭长 polygon。
- 跨经线 polygon。
- 点落在边界线上。
- 点落在 hole 内。

验收：

- `pickTerritoryIdByLonLat` 对上述样本返回确定结果。
- 边界点规则明确：边界上算命中，优先返回面积更小或排序更靠前的 territory。
- 不依赖 Three scene 或 React 即可运行单元测试。
- 2026-05-02：已完成，22 个测试通过。

## 阶段 B：精确命中接入

目标：替换中心点近似 picking。

实现路线：

1. `GpuGlobeScene` raycast 到球体。
2. 将 local sphere point 转换为 lon/lat。
3. 调用 `pickTerritoryIdByLonLat(lon, lat, pickingIndex)`。
4. hover/click 使用返回的 `territoryId`。
5. 移除默认路径中的 `findNearestTerritoryId` 调用。

空间索引策略：

- 第一版使用经纬度 bbox + bucket grid。
- bucket key 采用固定经纬格，例如 5 度或 10 度。
- 查询时只检查当前格和邻近格候选。
- 对跨经线 ring 拆成两个 bbox 或使用 unwrap 后 bbox。

验收：

- hover/click 不再依赖中心点近似。
- `npm run test` 覆盖 picking index。
- `npm run playwright:map` 继续通过。
- 地图拖拽/缩放期间不触发高频 React 重渲染。
- 2026-05-02：已完成，Playwright smoke 与 map visual smoke 均通过。

## 阶段 C：历史代码收敛

目标：避免兼容路径变成长期技术债。

删除或改造：

- 从 `GpuGlobeMap.jsx` 移除 `findNearestTerritoryId` import。
- 从 `globeGeometry.js` 移除 `findNearestTerritoryId`，或移动到测试 helper，不能作为默认运行时 API。
- 将 `lonLatToVector3` 移到 `globeMath.js`。
- 将边界构建职责拆到 `globeBoundaryGeometry.js`。
- 保留 `buildGpuGlobeGeometry` 时必须让它变薄，不能继续吸收 picking/fill 职责。

验收：

- `rg "findNearestTerritoryId|fillTerritoryIdsByFace|buildFillColorBuffer|getTerritoryIdFromFace|projectedGeometry|PixiMap|src/pixi"` 在 `src/` 中无默认运行时引用。
- 文档回写删除清单。
- 2026-05-02：已完成，残留搜索无默认运行时引用。

## 阶段 D：稳定填充预处理规划

目标：为可见填充建立不污染运行时的路线。

原则：

- 可见填充不阻塞精确命中。
- 可见填充只在样本测试通过后接入。
- 运行时只消费预处理结果，不做复杂 polygon 修复。

候选工具链：

- 构建期读取 GeoJSON。
- 对每个 polygon 做经线 unwrap。
- 对 holes 做标准化。
- 对局部平面坐标做 triangulation。
- 输出：
  - `positions`
  - `indices`
  - `territoryIdByTriangle`
  - `metadata`

验收：

- 三角形边长有上限检查，避免跨球面大三角。
- holes 不被填满。
- MultiPolygon 不相互串联。
- 跨经线 polygon 不产生穿越全球的边。
- 2026-05-02：已完成，稳定填充由 `src/three/globeFillPreprocess.js` 实现，并通过单元测试与 Playwright 地图视觉 smoke。

## 阶段 E：最终验收与任务关闭

必须通过：

- `npm run lint`
- `npm run build`
- `npm run test`
- `npm run playwright:smoke`
- `npm run playwright:map`

必须回写：

- 需求文档。
- 任务文件。
- 架构决策。
- 技术债删除清单。
- 后续非阻塞事项。

任务关闭条件：

- 精确 hover/click 已接入默认 GPU 地图。
- 默认运行时只有一套 picking 逻辑。
- 第二轮三角扇 API 不再出现在 `src/` 默认路径。
- 稳定填充已闭环，后续只保留 LOD、二进制数据和玩法图层迁移等非阻塞事项。
