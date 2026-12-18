# GPU 球体行政区面填充与精确命中任务

## 状态

- 当前状态：已完成并由稳定填充方案替代
- 创建日期：2026-05-01
- 关联需求：`docs/requirements/2026-05-01-gpu-globe-boundary-renderer.md`
- 关联决策：`docs/decisions/2026-05-01-adopt-gpu-globe-renderer.md`
- 前置任务：`tasks/done/2026-05-01-gpu-globe-boundary-renderer.md`

## 背景

上一阶段已接入 GPU globe，支持球体、行政区边界线、中心点、拖拽旋转和基础 hover/click。但当前 hover/click 仍使用“最近中心点”近似匹配，行政区面填充也尚未迁移。这会导致狭长区域、小岛区域和密集行政区的交互精度不足，也无法完整替代 Pixi 的区域填色能力。

## 任务目标

1. 为 GPU globe 新增行政区球面面填充。
2. 基于填充面片的 `faceIndex -> territoryId` 映射实现更准确的 hover/click。
3. 支持政治、补给、经济、军事、赛博地图模式的基础填色。
4. 保留边界线作为高精度轮廓层。
5. Pixi fallback 不再保留，GPU globe 是唯一地图方向。

## 本轮范围

- 修改 `src/three/globeGeometry.js`，新增 fill mesh 构建和颜色 buffer 构建。
- 修改 `src/components/GpuGlobeMap.jsx`，新增 fill mesh 渲染与面片 picking。
- 更新本地文档记录实现结果、验证情况和后续遗漏项。

## 非目标

- 不在本轮实现最终的 PMTiles/MVT 数据管线。
- 不在本轮迁移前线、补给线、天气、行动动画和图标层。
- 不在本轮做复杂球面多边形布尔/洞处理的最终版算法。

## 方案

- 构建期仍使用现有 GeoJSON feature。
- 对每个行政区 outer ring 做球面三角扇近似填充：
  - 使用 ring 的平均球面方向作为扇心。
  - 以相邻边界点构建三角形。
  - 为每个三角面记录所属 `territoryId`。
- R3F pointer 事件命中 fill mesh 后，使用 `event.faceIndex` 反查 `territoryId`。
- 地图模式变化时只更新颜色 attribute，不重建几何。

## 风险

- 三角扇是第一阶段近似方案，极大区域、凹多边形、多环区域或跨日期变更线区域可能产生明显错乱三角形。
- 洞和内环暂不填充裁剪，已确认不适合作为默认可见填充方案，后续需要更严谨的 triangulation 或离屏 picking。
- 单一大 mesh 的颜色更新需要谨慎控制 attribute 更新频率。

## 验收标准

- GPU globe 显示行政区基础面填充，而不仅是边界线。
- hover/click 使用面片命中，不再优先依赖最近中心点。
- 地图模式切换后填充色可更新。
- `npm run lint`、`npm run build`、`npm run test` 通过。
- Playwright smoke 和 canvas 像素验证通过。

## 待办清单

- [x] 创建本地任务文件。
- [x] 新增 fill geometry 构建。
- [x] 新增 fill color buffer 构建。
- [x] 接入 fill mesh 渲染。
- [x] 改用 faceIndex 命中 territory。
- [x] 运行验证。
- [x] 回写任务与需求文档。
- [x] 根据用户反馈确认第二轮可见 fill mesh 存在视觉回归。
- [x] 从默认 GPU 地图中移除第二轮可见 fill mesh 和 `faceIndex` picking。
- [x] 通过地图视觉 smoke 验证回滚后的 GPU 地图仍非空且可拖拽。

## 遗漏事项跟踪

- [ ] GPU 前线/边界态势层。
- [ ] GPU 补给线/外交链接层。
- [ ] GPU 图标层。
- [ ] GPU 天气层。
- [ ] GPU 行动动画层。
- [ ] 构建期 LOD / 本地地图数据管线。
- [ ] 更严谨的球面 polygon triangulation。
- [ ] 音效增强长期需求，见 `tasks/in-progress/2026-05-01-enhance-game-audio.md`。
- [ ] 特效动画增强长期需求，见 `tasks/in-progress/2026-05-01-enhance-vfx-animation.md`。

## 实现结果

- 已验证 `src/three/globeGeometry.js` 的行政区球面 fill mesh 试验方案：
  - 以 GeoJSON outer ring 生成球面三角扇。
  - 为每个三角面记录 `territoryId`。
  - 曾新增 `fillPositions`、`fillTerritoryIdsByFace`、`buildFillColorBuffer`、`getTerritoryIdFromFace`。
- 根据 2026-05-01 用户反馈，该试验方案已从默认渲染路径移除：
  - `src/three/globeGeometry.js` 不再构建可见 fill mesh。
  - `src/components/GpuGlobeMap.jsx` 不再渲染三角扇 fill mesh。
  - hover/click 暂时恢复到第一轮 GPU 的球面最近中心点近似。
- 第二轮曾在 `src/components/GpuGlobeMap.jsx` 新增行政区填充 mesh：
  - 使用 `meshBasicMaterial` + `vertexColors` 渲染地图模式颜色。
  - 通过 `event.faceIndex` 反查行政区，实现比中心点近似更准确的 hover/click。
  - 该实现因视觉错乱不再作为默认方案。

## 验证情况

- `npm run lint`：通过。
- `npm run build`：通过。
- `npm run test`：通过，10 个测试全部通过。
- `npm run playwright:smoke`：通过。
- `npm run playwright:map`：通过，`brightRatio=0.3142`、`chromaRatio=0.0893`、`dragDiff=0.0142`。
- GPU fill canvas 验证：
  - `canvas=1440x900`
  - `brightRatio=0.3125`
  - `chromaRatio=0.2357`
  - `dragDiff=0.1675`

## 遗留问题

- 当前 fill triangulation 是三角扇近似方案，复杂多边形、洞、跨日期变更线区域已出现视觉回归，需要从默认可见路径中移除或替换。
- 前线、补给线、图标、天气、行动动画尚未迁移到 GPU globe。
- 地图数据仍在运行时加载 10m GeoJSON，后续需要本地化、LOD、二进制化或 PMTiles/MVT。

## 2026-05-01 回归记录

- 用户反馈第二轮 GPU 地图显示有点错乱，没有第一轮 GPU 地图好。
- 初步结论：可见 fill mesh 使用三角扇近似，容易在复杂行政区上生成跨区域三角形；该方案可作为技术试验，但不应继续作为默认可见渲染。
- 修正方向：先恢复第一轮 GPU 地图的边界线 + 中心点视觉基线；精确 picking 改列为后续离屏 color picking / 空间索引任务。

## 修正结果

- 已从 `src/three/globeGeometry.js` 移除默认 fill mesh 构建输出。
- 已从 `src/components/GpuGlobeMap.jsx` 移除 fill mesh 渲染、fill color buffer 更新和 `faceIndex` picking。
- 当前 GPU 地图回到第一轮视觉基线：球体、边界线、中心点、拖拽旋转、最近中心点 hover/click。
- 后续若继续做行政区面填充，需要采用更稳的方案：
  - 构建期 planar/球面 triangulation，并处理洞、多环、跨经线。
  - 或将可见填充与 picking 分离，使用离屏 color picking / 空间索引。

## 2026-05-02 替代方案闭环

- 精确 picking 已改为 `raycast -> lon/lat -> GeoJSON picking index`。
- 稳定可见填充已由 `src/three/globeFillPreprocess.js` 接管：
  - 使用 `earcut` 做 triangulation。
  - 支持 holes、MultiPolygon、凹多边形和跨经线。
  - 对大三角做细分，避免第二轮三角扇切球和跨区错乱。
- 默认 GPU 地图已重新显示低透明度 fill layer。
- fill mesh 不参与 picking，不恢复本任务中的 `faceIndex -> territoryId` 试验路径。
- 该任务作为失败试验和回归记录关闭，后续以 `tasks/done/2026-05-01-gpu-map-accurate-picking-stable-fill.md` 为最终闭环记录。
