# 国家聚焦图标贴地图面锚点对齐

## 背景

用户在 COUNTRY 国家聚焦地图中拖动一定角度后发现玩法图标没有稳定落在对应行政区块上，并判断可能是地图图层和图标图层不在同一高度导致的投影视差。

当前实现中，COUNTRY 模式已经把玩法图标改为 screen-space DOM/MUI icon overlay，但图标屏幕坐标仍来自 3D 世界点投影。地图填充面、边界、中心点和玩法图标使用了不同半径：填充面更贴近地表，玩法图标默认使用更高的 overlay 半径。正面视角下差异不明显，拖动或斜视后会被透视投影放大，形成图标相对行政区块漂移。

## 目标

- COUNTRY 模式下，玩法图标使用与 territory anchor 同源的“贴地图面”坐标，不再使用高于地图面的通用 overlay 半径。
- WORLD 模式继续保留当前浮起式 GPU 图标表达，不改变全球球体视觉。
- COUNTRY 模式下，DOM/MUI icon 继续作为 screen-space overlay 绘制，但投影输入应来自贴地图面的 3D anchor。
- 增加拖动后的图标锚点稳定性验证，避免只检查图标数量而漏掉错位。

## 方案

- 在 `GpuGlobeMap` 中为 COUNTRY 模式构建专用 gameplay icon descriptors。
- COUNTRY 专用 descriptors 显式传入贴地图面的 `radius`，优先与边界或中心点 anchor 保持同源，减少透视视差。
- 暴露 debug-only 的 screen icon projection 信息，至少包含 icon 的屏幕坐标和对应 territory anchor 的屏幕坐标，用于 Playwright 回归。
- `playwright-map-visual-smoke` 在拖动前后检查：
  - screen-space icon 仍存在。
  - COUNTRY 拖动走 pan，不走 rotation。
  - icon 与对应 territory anchor 的屏幕偏移在阈值内。

## 非目标

- 本轮不实现完整 2D theater renderer。
- 本轮不重做 territory centroid 或地图几何预处理。
- 本轮不改变 WORLD 模式图标、行动线和首都 marker 的视觉高度。
- 本轮不重新设计图标语义和图例。

## 风险

- 如果贴地图面半径过低，图标 screen-space 位置更准，但视觉上可能与边界线重叠；需要由 DOM overlay 的 CSS 尺寸、阴影和 z-index 负责可读性。
- 如果验证只用随机国家，可能抽到小国家或单行政区，图标样本过少；脚本应检查至少一个稳定样本，并优先使用现有国家聚焦路径。
- COUNTRY 当前仍是局部球面切片，极端边缘视角仍可能有轻微几何投影差异；本轮目标是消除由图标高半径造成的明显视差。

## 验收标准

- COUNTRY 模式 gameplay icon 使用贴地图面的 anchor 半径。
- 拖动后 screen-space icon 不消失，且与 territory anchor 的投影偏移保持在阈值内。
- WORLD 模式 globe rotation 和 GPU point sprite 图标不回归。
- `npm run lint`、相关单元测试、`npm run build`、`npm run playwright:map` 通过。

## 实现结果

- `buildGameplayIconDescriptors` 新增 `preserveAnchorRadius` 选项。
- 默认行为保持不变：WORLD/通用 GPU 图标仍会把外部 anchor 归一化到 overlay 半径，保留浮起式视觉。
- COUNTRY 模式调用 gameplay icon descriptor 时传入 `preserveAnchorRadius: true`，并使用 `COUNTRY_SCREEN_ICON_SURFACE_RADIUS` 作为 fallback。
- COUNTRY screen-space DOM/MUI icon 的投影输入现在保留 `territoryAnchorsById` 原始半径，不再被抬高到 `DEFAULT_OVERLAY_RADIUS`。
- `render_map_to_text` 增加：
  - `screenIconAnchorSampleCount`
  - `screenIconMaxAnchorDelta`
- `playwright-map-visual-smoke` 增加拖动前后图标与 territory anchor 屏幕偏移阈值检查。
- 单元测试增加 `preserveAnchorRadius` 回归，确保国家聚焦可保留外部 anchor 原始半径。

## 验证结果

- `npm run lint` 通过。
- `node --experimental-specifier-resolution=node --test tests\three\globeGameplayLayers.test.js` 通过，14 个测试通过。
- `npm test` 通过，81 个测试全部通过。
- `npm run build` 通过。
- `npm run playwright:map` 通过，输出：`rotationDiff=0.00, iconAnchorDelta=0`。
- `npm run playwright:smoke` 通过。
- 浏览器拖动复核：
  - 拖动前 `screenIconMaxAnchorDelta=0`。
  - 拖动后 `screenIconMaxAnchorDelta=0`。
  - 拖动后 `countryPanOffset` 变化，`rotation` 不变。
  - console error 为 0。

## 遗留与后续建议

- COUNTRY 当前仍是局部球面切片，不是完整 2D renderer；本轮已消除图标高半径带来的明显视差。
- 小国家/单行政区国家的默认视野大小仍建议后续用 bounds-based auto zoom 继续优化。
- 如果后续 WORLD 模式也要求完全无图标透视漂移，需要单独设计全球地图图标聚合与 screen-space overlay 策略。
