# 国家聚焦图标贴地图面锚点对齐

## 状态

- 当前状态：已完成
- 创建日期：2026-05-03
- 完成日期：2026-05-03
- 优先级：P0
- 关联需求：`docs/requirements/2026-05-03-country-focus-icons-surface-anchor-alignment.md`

## 背景

COUNTRY 模式图标已改成 screen-space DOM/MUI icon，但拖动到斜视角后仍可能与行政区块错位。当前判断是图标投影锚点半径高于地图填充/边界半径，透视视差导致屏幕坐标漂移。

## 待办清单

- [x] 创建本地需求文档并记录方案。
- [x] 为 COUNTRY 模式使用贴地图面的 gameplay icon anchor。
- [x] 保持 WORLD 模式浮起式 GPU 图标不变。
- [x] 暴露 icon 与 territory anchor 的投影偏移 debug 信息。
- [x] Playwright map smoke 增加拖动后偏移阈值检查。
- [x] 运行 lint/test/build/Playwright 验证。
- [x] 回写需求、任务和 progress，并迁移到 done。

## 验收标准

- COUNTRY 图标与行政区块 anchor 同源投影。
- 拖动后图标仍在对应行政区块附近，不出现明显视差漂移。
- 现有 GPU 地图、缩放、拖动、图例和 HUD 不回归。

## 实现结果

- `buildGameplayIconDescriptors` 增加 `preserveAnchorRadius`。
- COUNTRY 模式 gameplay icon 保留 `territoryAnchorsById` 原始半径，screen-space DOM/MUI icon 投影不再使用高 overlay 半径。
- WORLD 模式 descriptor 默认行为保持不变。
- `render_map_to_text` 暴露 screen icon anchor 样本数和最大偏移。
- `playwright-map-visual-smoke` 拖动前后检查 `screenIconMaxAnchorDelta <= 1.5`。

## 验证结果

- `npm run lint` 通过。
- `node --experimental-specifier-resolution=node --test tests\three\globeGameplayLayers.test.js` 通过，14 个测试通过。
- `npm test` 通过，81 个测试全部通过。
- `npm run build` 通过。
- `npm run playwright:map` 通过，`iconAnchorDelta=0`。
- `npm run playwright:smoke` 通过。
- 浏览器拖动复核通过，console error 为 0。

## 遗留问题

- COUNTRY 仍是局部球面切片；后续如追求完全平面化，可继续推进独立 2D/WebGL theater renderer。
