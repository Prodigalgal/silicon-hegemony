# GPU 地图精确命中与稳定填充任务

## 状态

- 当前状态：已完成
- 创建日期：2026-05-01
- 关联需求：`docs/requirements/2026-05-01-gpu-map-accurate-picking-stable-fill.md`
- 关联回归任务：`tasks/done/2026-05-01-gpu-globe-fill-and-picking.md`

## 优先级判断

- 优先级：P1
- 原因：用户已明确指出第二轮 GPU 地图显示错乱。虽然当前已恢复第一轮视觉基线，但中心点近似 picking 仍不足以支撑高精度边界玩法。这个任务是下一次地图质量提升的关键。

## 任务目标

1. 把命中判定从可见填充中拆出来。
2. 设计球面 raycast + GeoJSON point-in-polygon + 空间索引的短期方案。
3. 设计构建期 triangulation / 二进制数据的中期方案。
4. 明确测试样本、风险和验收方式。

## 详细规划

### 阶段 A：样本与回归保护

- 收集容易出问题的行政区样本：
  - 多环岛屿。
  - 大面积行政区。
  - 跨经线区域。
  - 狭长或凹形边界。
- 建立纯函数测试，覆盖 point-in-polygon、hole、多环、跨经线和边界点。
- 扩展 Playwright 地图视觉 smoke，保留像素变化和非空验证。

### 阶段 B：短期精确命中

- 优先实现球面 raycast + GeoJSON point-in-polygon：
  - pointer raycast 到球体，得到球面点。
  - 将球面点转换为 lon/lat。
  - 使用 picking index 筛选候选 polygon。
  - 使用 point-in-polygon 判定 outer ring，hole 命中则排除。
- 空间索引：
  - 第一版采用经纬度 bbox + bucket grid。
  - 查询时只检查当前格和邻近格候选。
  - 对跨经线 ring 使用拆分 bbox 或 unwrap bbox。

### 阶段 C：历史代码收敛

- 移除默认运行时的中心点近似 picking。
- `findNearestTerritoryId` 不得继续作为正式 hover/click 路径。
- 不恢复 `fillPositions`、`fillTerritoryIdsByFace`、`buildFillColorBuffer`、`getTerritoryIdFromFace`。
- 拆分 `globeGeometry.js`，避免继续吸收数学、边界、picking、fill 多重职责。

### 阶段 D：稳定可见填充

- 不再使用运行时三角扇。
- 增加构建期预处理脚本：
  - 标准化 rings。
  - 处理洞和多环。
  - 处理跨经线切割。
  - 输出顶点、索引和 territoryId 映射。
- 可见填充作为独立层接入，默认低透明度，不覆盖边界细节。

### 阶段 E：最终验收与任务关闭

- 默认 GPU 地图使用精确 picking。
- 默认运行时只有一套 picking 逻辑。
- 所有第二轮三角扇 API 不再出现在 `src/` 默认路径。
- 稳定填充如未实现，拆为独立后续任务，P1 不继续挂长期遗留项。

## 待办清单

- [x] 创建本地需求文档。
- [x] 创建本地任务文件。
- [x] 完成优先级判断。
- [x] 完成阶段拆分。
- [x] 完成闭环架构决策。
- [x] 完成技术债删除规则。
- [x] 增加几何样本清单。
- [x] 实现 `globeMath` 纯函数测试。
- [x] 实现 `globePickingIndex` 纯函数测试。
- [x] 接入 raycast lon/lat 精确 picking。
- [x] 移除默认中心点近似 picking。
- [x] 评估构建期 triangulation 工具链。
- [x] 拆分实现子任务。
- [x] 完成稳定可见填充预处理。
- [x] 默认 GPU 地图接入稳定 fill layer。
- [x] 完成最终验收并关闭任务。

## 本轮推进范围

- 新增 `src/three/globeMath.js`，承接经纬度和球面向量互转、经度归一化等纯数学能力。
- 新增 `src/three/globePickingIndex.js`，实现 GeoJSON rings 的空间索引和 point-in-polygon 命中。
- 新增 `tests/three/` 几何样本和单元测试，覆盖简单 polygon、hole、MultiPolygon、凹多边形、狭长区域、跨经线和边界点。
- 修改 `GpuGlobeMap`，默认 hover/click 改为 `raycast -> lon/lat -> picking index`。
- 从默认运行时移除中心点近似 picking。

## 验收标准

- 规划明确短期命中和中期填充路线。
- 不再重复使用已回归的三角扇可见填充。
- 下一轮实现能在进入代码前补齐样本和测试。
- P1 关闭前默认运行时只能保留一套正式 picking 逻辑。

## 本轮规划结果

- P1 任务已完成闭环规划，暂不直接实现，避免重复第二轮 fill mesh 回归。
- 后续实现拆分建议：
  - `GPU picking sample set`：收集跨经线、多环、凹多边形、狭长区域样本。
  - `GeoJSON picking index`：实现 raycast lon/lat + point-in-polygon + bucket index。
  - `Stable fill preprocessing`：评估构建期 triangulation 与二进制输出。
- 验收重点：
  - 命中准确性先于可见填充。
  - 可见填充不得遮蔽高精度边界。
  - 任一方案必须纳入 Playwright 视觉回归验证。

## 2026-05-02 闭环补充

- 已新增 `docs/decisions/2026-05-02-gpu-map-picking-fill-architecture.md`。
- 已新增 `docs/reports/2026-05-02-gpu-map-p1-closure-plan.md`。
- P1 的关闭定义调整为：先闭环精确命中和历史代码收敛；稳定可见填充若无法同轮完成，则拆为独立后续任务，不继续污染 P1。
- 实现前必须先补样本和纯函数测试，避免再次出现“视觉上通过 smoke，但复杂区域错乱”的问题。

## 2026-05-02 实现进展

- 阶段 A 已完成：
  - 新增 `src/three/globeMath.js`。
  - 新增 `tests/three/globeMath.test.js`。
  - 新增 `tests/helpers/gpuMapGeometryFixtures.js`。
  - 样本覆盖简单 polygon、hole、MultiPolygon、凹多边形、狭长区域、跨经线、边界点和重叠优先级。
- 阶段 B 已完成：
  - 新增 `src/three/globePickingIndex.js`。
  - 新增 `tests/three/globePickingIndex.test.js`。
  - `GpuGlobeMap` 默认 hover/click 已改为 `raycast -> lon/lat -> GeoJSON picking index`。
- 阶段 C 已完成：
  - 从默认运行时代码中移除中心点近似 picking。
  - 从 `globeGeometry.js` 移除 `findNearestTerritoryId`。
  - 从 `globeGeometry.js` 移除不再需要的 `centerVectors` 输出。
  - 残留搜索确认 `src/` 中无 `findNearestTerritoryId`、旧 fill API、Pixi 或 projectedGeometry 默认引用。

## 验证情况

- `npm run test`：通过，22 个测试全部通过。
- `npm run lint`：通过。
- `npm run build`：通过。
- `npm run playwright:smoke`：通过，`Canvas count: 1`。
- `npm run playwright:map`：通过，`zoom=66->75/75/99`、`brightRatio=0.3153`、`chromaRatio=0.0901`、`dragDiff=0.0141`。

## 剩余阶段 D

- 已由 `docs/requirements/2026-05-02-gpu-map-stable-visible-fill-preprocessing.md` 和 `tasks/done/2026-05-02-gpu-map-stable-visible-fill-preprocessing.md` 闭环。
- 已采用 `earcut` 实现稳定 triangulation 预处理。
- 已补充 hole、MultiPolygon、凹多边形、跨经线和大三角细分测试。
- 已接回默认 GPU 地图 fill layer。
- fill mesh 不参与 picking，精确命中仍由 GeoJSON picking index 负责。

## 2026-05-02 最终验证

- `npm run test`：通过，33 个测试全部通过。
- `npm run lint`：通过。
- `npm run build`：通过。
- `npm run playwright:smoke`：通过。
- `npm run playwright:map`：通过，`zoom=66->75/75/99`、`brightRatio=0.3637`、`chromaRatio=0.2121`、`dragDiff=0.0277`。

## 关闭结论

- 阶段 A/B/C/D/E 全部完成。
- 默认 GPU 地图已具备高精度边界、精确 picking、按需渲染和稳定可见填充。
- Pixi fallback 和第二轮三角扇 fill API 未恢复。
