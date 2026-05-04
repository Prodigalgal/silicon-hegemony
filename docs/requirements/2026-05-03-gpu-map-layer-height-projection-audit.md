# GPU 地图图层高度与投影一致性审计

## 背景

COUNTRY 国家聚焦地图的玩法图标视差问题已基本修复：screen-space DOM/MUI icon 现在保留同一套 `territoryAnchorsById` 原始半径作为投影输入，拖动后 `screenIconMaxAnchorDelta=0`。

用户要求继续排查还有哪些图层可能因为高度不一致导致投影问题。当前 GPU 地图由多个半径不同的图层组成：填充面、边界、中心点、首都 marker、玩法图标、行动路径、行动脉冲等。高度差在 WORLD 球体视角里有时是必要的视觉分层，但在 COUNTRY 局部地图里可能造成斜视投影错位。

## 目标

- 系统梳理 GPU 地图各图层的半径/高度来源。
- 区分：
  - 合理视觉浮起：为了避免 z-fighting 或表达弧线/特效。
  - 风险投影浮起：在 COUNTRY 模式下会让图标、marker、行动端点相对行政区块漂移。
- 修复 P0/P1 高风险项，优先让 COUNTRY 模式所有“锚点型”视觉元素与 territory anchor 同源。
- 保持 WORLD 模式 globe 的视觉层次不回归。

## 审计范围

- 地图填充：`globeFillPreprocess`
- 行政边界与中心点：`globeGeometry`
- 首都 marker：`buildCapitalMarkerDescriptors` / `CapitalMarkerLayer`
- 玩法图标：`buildGameplayIconDescriptors` / screen-space overlay / GPU icon layer
- 行动路径与目标动画：`buildActionAnimationDescriptors` / `ActionAnimationLayer`
- picking 与 hover：`globePickingIndex` / `GpuGlobeMap.pickTerritory`

## 非目标

- 本轮不实现完整独立 2D renderer。
- 本轮不重做地图数据预处理和 centroid 算法。
- 本轮不调整游戏规则或 AI prompt。
- 本轮不恢复热点 pulse。

## 风险

- 把所有图层都压到同一半径会增加 z-fighting，边界/填充可能闪烁。
- 行动路径如果完全贴面，会失去可读性；更合理的做法是端点贴面、路径中段适度抬高，或 COUNTRY 模式使用 screen-space/平面线。
- WORLD 模式需要保留一定浮起感，不能用 COUNTRY 的贴面策略直接覆盖全球球体。

## 验收标准

- 完成图层高度清单，列出每个图层的半径、用途和风险等级。
- COUNTRY 模式下，锚点型视觉元素不再使用明显高于地图面的投影输入。
- Playwright map smoke 能继续验证拖动后图标/锚点偏移。
- `npm run lint`、相关单元测试、`npm run build`、`npm run playwright:map` 通过。

## 审计结果

| 图层 | 当前半径/高度 | 用途 | 风险判断 | 处理策略 |
| --- | --- | --- | --- | --- |
| fill 面 | `1.0035` | 稳定可见填充 | 低 | 保持。贴近地表，主要避免 z-fighting。 |
| boundary 线 | `1.006` | 行政边界 | 低 | 保持。略高于 fill，避免闪烁，偏移很小。 |
| territory center point | `1.018` | 稳定锚点/中心点 | 低 | 保持。作为 COUNTRY 锚点同源高度。 |
| COUNTRY gameplay icon | 原先 `1.052`，已改为保留 anchor 原始半径 | 玩法图标 | 已修复 | 已使用 `preserveAnchorRadius`，拖动后 `iconAnchorDelta=0`。 |
| COUNTRY capital marker | 原先 `1.052` | 首都/势力据点 | P1 | 本轮改为保留 anchor 原始半径。 |
| COUNTRY action endpoint | 原先 `1.052` | 行动端点/目标 | P1 | 本轮改为端点贴 anchor 原始半径；路径中段保留轻微 lift。 |
| COUNTRY action pulse | 关闭 | 目标脉冲 | 已规避 | COUNTRY 不显示 pulse，避免红色热点/目标球误解。 |
| WORLD gameplay/capital/action | `1.052` + path lift | 全球球体 overlay | 合理浮起 | 保持。全球视角需要视觉分层，不按 COUNTRY 贴面策略修改。 |
| picking sphere | `1.0` | hover/click 经纬度转换 | 低 | 保持。`vector3ToLonLat` 与半径无关，不属于投影错位源。 |
| globe halo | `1.035` scale | 全球轮廓 | 低 | COUNTRY 隐藏，WORLD 保持。 |

## 实现结果

- `buildCapitalMarkerDescriptors` 增加 `preserveAnchorRadius` 支持。
- `buildActionAnimationDescriptors` 增加 `preserveAnchorRadius` 支持。
- COUNTRY 模式：
  - capital marker 保留 `territoryAnchorsById` 原始半径。
  - action endpoint 保留 `territoryAnchorsById` 原始半径。
  - action path 端点贴面，中段继续用 `lift=0.035` 表达行动弧线，避免线贴在地图面上难以阅读。
- WORLD 模式不传 `preserveAnchorRadius`，继续使用现有 overlay 浮起半径。
- `tests/three/globeGameplayLayers.test.js` 增加首都 marker 和行动端点原始半径回归测试。

## 验证结果

- `npm run lint` 通过。
- `node --experimental-specifier-resolution=node --test tests\three\globeGameplayLayers.test.js` 通过，15 个测试通过。
- `npm test` 通过，82 个测试全部通过。
- `npm run build` 通过。
- `npm run playwright:map` 通过，输出：`rotationDiff=0.00, iconAnchorDelta=0`。
- `npm run playwright:smoke` 通过。

## 遗留与后续建议

- COUNTRY target-only action 在当前设计中关闭 pulse 后可能没有明显地图动画，需要后续单独设计“贴面短闪/边界高亮”的 COUNTRY 目标型行动反馈。
- WORLD 模式如果后续也要完全避免透视漂移，需要做全球 screen-space overlay 和 zoom 聚合，而不是简单降低半径。
- 完整 2D theater renderer 仍是后续可选方向，但本轮已清理当前局部球面切片中最主要的高度投影风险。
