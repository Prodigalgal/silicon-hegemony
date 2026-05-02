# GPU 第二轮地图视觉回归排查与继续完善任务

## 状态

- 当前状态：已完成（已迁移到 done）
- 创建日期：2026-05-01
- 关联需求：
  - `docs/requirements/2026-05-01-gpu-globe-boundary-renderer.md`
  - `docs/requirements/2026-05-01-audio-and-vfx-enhancement-roadmap.md`

## 背景

用户澄清：问题不是 Pixi 地图比 GPU 地图好，而是 GPU 地图第二轮修改后的显示效果有错乱，没有第一轮 GPU 地图清爽。第二轮主要新增了行政区球面面填充和 `faceIndex -> territoryId` 命中，当前需要排查该层是否引入了错误三角形、过强填色、穿面或错误拾取。

用户同时确认 Pixi fallback 不再需要，可以彻底移除。项目长期方向保持 GPU globe。

## 目标

1. 恢复第一轮 GPU 地图的清爽视觉基线。
2. 排查并修复第二轮行政区面填充导致的显示错乱。
3. 移除 Pixi fallback 和旧 2D 投影链路，避免后续维护两套地图。
4. 保留 GPU globe 作为唯一地图方向，并记录后续高精度填充、picking、LOD 和特效任务。
5. 做浏览器验证，确认 GPU 地图默认体验稳定。

## 本轮方案

- 默认地图保持 GPU globe，不切回 Pixi。
- 移除 `GameMap` 中的 renderer fallback 判断和 `PixiMap` 引用。
- 移除 Pixi runtime 组件、旧 Pixi 渲染目录和不再需要的 `pixi.js` / `pixi-filters` 依赖。
- 从 `TerritoryGeometryContext` 移除旧 d3 正交投影 geometry 构建，只保留 GPU 需要的地图数据、旋转和交互状态。
- 排查第二轮 fill mesh：当前三角扇近似对复杂、多环、凹多边形和跨经线区域风险较高，优先恢复第一轮边界线 + 中心点视觉；后续改为更严谨的 triangulation / 离屏 picking。

## 风险

- 直接保留第二轮三角扇可见填充可能继续造成错乱。
- 移除 Pixi 后，短期内不再有旧地图作为 fallback，因此 GPU 主链路必须通过构建和 smoke 验证。
- 行政区精确面命中如果暂时回退到中心点近似，需要在后续任务中改为离屏 color picking 或空间索引。
- 后续前线、补给线、图标、天气和动画仍需迁移到 GPU globe。

## 验收标准

- 默认地图保持 GPU globe，并恢复第一轮 GPU 地图的稳定视觉基线。
- Pixi fallback 从主入口和依赖中移除。
- 第二轮可见 fill mesh 的错乱问题被规避或修复。
- `npm run lint`、`npm run build`、`npm run test` 至少通过。
- 浏览器 smoke 验证通过。
- 任务和需求文档回写当前结论、验证结果和后续遗漏事项。

## 待办清单

- [x] 创建本地任务文件。
- [x] 根据用户澄清修正任务方向。
- [x] 检查当前 GPU 第二轮地图表现。
- [x] 修复或规避第二轮 fill mesh 视觉错乱。
- [x] 移除 Pixi fallback 和旧 2D 投影链路。
- [x] 运行验证。
- [x] 回写文档与任务。

## 实现结果

- 已确认第二轮 GPU 地图的视觉问题来自可见 fill mesh 方案风险：三角扇近似在复杂行政区、多环、凹多边形和跨经线区域容易产生错乱三角形。
- 已从默认 GPU globe 中移除第二轮可见 fill mesh 和 `faceIndex` picking，恢复第一轮“球体 + 高精度边界线 + 中心点状态”的稳定视觉基线。
- 已移除 Pixi fallback：
  - `GameMap` 只渲染 `GpuGlobeMap`。
  - 删除 `src/components/PixiMap.jsx`。
  - 删除 `src/pixi/` 旧渲染目录。
  - 卸载 `pixi.js` 和 `pixi-filters`。
  - `TerritoryGeometryContext` 不再构建旧 2D projected geometry。
- 已新增 `scripts/playwright-map-visual-smoke.mjs` 和 `npm run playwright:map`，用于验证 GPU canvas 非空、有色彩细节且拖拽后画面变化。

## 验证情况

- `npm run lint`：通过。
- `npm run build`：通过。
- `npm run test`：通过，10 个测试全部通过。
- `npm run playwright:smoke`：通过，`Canvas count: 1`。
- `npm run playwright:map`：通过，`brightRatio=0.3142`、`chromaRatio=0.0893`、`dragDiff=0.0142`。

## 后续事项

- 精确行政区 picking 不再继续使用当前三角扇 fill mesh；后续应改为离屏 color picking、空间索引或更严谨的 polygon triangulation。
- 前线、补给线、图标、天气和行动动画仍需迁移到 GPU globe。
- 地图数据仍需本地化、LOD 和二进制化，避免长期运行时拉取大型 GeoJSON。
