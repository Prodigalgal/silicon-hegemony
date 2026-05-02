# GPU 球体地图边界渲染需求记录

## 状态

- 当前状态：已完成（GPU globe 第一阶段闭环，后续优化已拆分并部分闭环）
- 创建日期：2026-05-01
- 关联任务：`tasks/done/2026-05-01-gpu-globe-boundary-renderer.md`
- 关联决策：`docs/decisions/2026-05-01-adopt-gpu-globe-renderer.md`
- 关联调研：`docs/reports/2026-05-01-map-boundary-rendering-performance-research.md`

## 背景

当前地图使用 `10m admin_1 GeoJSON + d3-geo 投影 + Pixi Graphics` 渲染行政区边界。该方案能提供较细边界，但在拖拽旋转时需要在 JS 主线程反复对大量经纬度点做投影并重绘复杂 `Graphics`，导致加载和交互卡顿。

用户明确选择长期方向：采用 GPU 球体方案，同时保留高精度边界和优秀流畅的渲染体验。

## 目标

1. 将地图边界长期演进方向确认为 GPU 球体渲染。
2. 新增一个可运行的 GPU globe 渲染路径，用于验证经纬边界点预转换为球面顶点后的交互流畅度。
3. 在第一阶段尽量复用现有 `territoryCatalog` 和游戏状态，不重写核心玩法规则。
4. 以 GPU globe 作为唯一地图方向，移除 Pixi fallback，降低长期维护分叉。
5. 为后续 LOD、PMTiles/MVT、自定义二进制边界和 GPU picking 打好模块边界。

## 范围

- 新增 React-hosted Three.js / React Three Fiber 地图组件。
- 新增球面边界几何构建工具，将行政区经纬点转换成球面线段。
- 在游戏地图入口接入 GPU globe 渲染路径。
- 支持基础拖拽旋转、滚轮缩放、领土 hover / click 的第一版能力。
- 记录当前阶段限制、验证结果与后续实施计划。

## 非目标

- 本阶段允许移除 Pixi fallback；旧 Pixi 代码不再作为长期维护目标。
- 本阶段不实现完整 PMTiles/MVT 数据管线。
- 本阶段不实现最终版 GPU polygon fill、前线、天气、动画、图标全部迁移。
- 本阶段不重写规则层、AI、联机或游戏状态结构。

## 技术方案

第一阶段采用 `three` + `@react-three/fiber`：

- React 继续负责 UI、Redux 状态、Popover 和游戏交互。
- GPU globe 组件负责三维球体、边界线、基础交互。
- 从 `territoryCatalog.featuresById` 读取行政区 GeoJSON。
- 将经纬度点转换为球面坐标后生成 `BufferGeometry`。
- 地球拖拽时旋转 group/camera，避免每帧重投影全部经纬点。
- 领土中心点也转换为球面坐标，用于后续图标、链接和 picking。

## 风险

- 旧 Pixi 图层中已有前线、链接、图标、天气、动画等系统，迁移到 GPU globe 需要分阶段处理。
- 行政区填充如果直接做球面 polygon triangulation，复杂度高，第一阶段可先渲染球体底色与边界线。
- 仅使用 line boundary 时，hover/click 命中需要额外机制，第一阶段可先采用中心点近似 picking 或 raycast 后最近中心点匹配。
- `src/context/TerritoryGeometryContext.jsx` 当前已有未提交改动，后续改动必须谨慎合并，不覆盖用户工作。
- 2026-05-01 用户反馈：第二轮 GPU 地图引入的行政区可见面填充显示有错乱，没有第一轮 GPU 地图好。初步判断风险来自三角扇近似填充对复杂行政区、多环、凹多边形和跨经线区域不稳。

## 验收标准

- 本地需求、决策、任务文档齐备并互相关联。
- 依赖安装和代码接入完成后，项目能够构建。
- 游戏地图能显示 GPU 球体与行政区边界线。
- 拖拽地球时不再触发 d3 全量重投影作为主要交互路径。
- Pixi fallback 已移除，后续只维护 GPU globe 地图链路。
- 文档回写实现结果、验证情况、遗留问题和下一步计划。

## 进展记录

- 2026-05-01：创建需求记录，确认长期采用 GPU 球体地图方案。
- 2026-05-01：已新增 `three` 与 `@react-three/fiber` 依赖。
- 2026-05-01：已新增球面边界几何构建工具 `src/three/globeGeometry.js`。
- 2026-05-01：已新增 GPU globe 地图组件 `src/components/GpuGlobeMap.jsx`。
- 2026-05-01：已在 `GameMap` 默认接入 GPU globe。
- 2026-05-01：已从 `TerritoryGeometryContext` 移除旧 2D 投影构建，避免继续维护 Pixi fallback 所需的投影链路。
- 2026-05-01：已新增行政区球面面填充，并基于 `faceIndex -> territoryId` 实现更准确的 hover/click 命中。
- 2026-05-01：根据用户反馈，确认第二轮可见 fill mesh 造成视觉回归；项目方向不是回到 Pixi，而是恢复第一轮 GPU 视觉基线并移除 Pixi fallback。
- 2026-05-01：已从默认 GPU globe 移除三角扇 fill mesh 和 `faceIndex` picking，恢复边界线 + 中心点视觉基线。
- 2026-05-01：已删除 Pixi fallback、旧 Pixi 渲染目录，并卸载 `pixi.js` / `pixi-filters`。
- 2026-05-01：已新增 `npm run playwright:map`，用于检查 GPU canvas 非空、有色彩细节、拖拽后画面变化。

## 第一阶段实现结果

- 地图默认渲染路径已切换到 GPU globe。
- 行政区边界从经纬度转换为球面 `BufferGeometry` 线段，由 Three/WebGL 渲染。
- 地球拖拽改为旋转三维 group，不再把 d3 2D 投影作为 GPU 模式主交互路径。
- 已加入行政区中心点 `Points`，并按地图模式/势力状态着色，作为第一阶段可视状态表达。
- 已加入基础 hover/click：通过球面 raycast 位置匹配最近行政区中心点，作为后续 GPU picking 前的过渡方案。
- Pixi fallback 已移除；地图入口只保留 GPU globe。

## 第二阶段回归修正结果

- 第二轮新增的可见行政区 fill mesh 已从默认渲染路径移除。
- 触发原因：三角扇近似填充对复杂行政区、多环、凹多边形和跨经线区域不稳定，容易画出跨区域错乱三角形。
- hover/click 暂时恢复为最近中心点近似，优先保证视觉稳定和交互流畅。
- 精确 picking 和行政区面填充继续保留为后续专项，不再沿用当前三角扇可见填充方案。
- Pixi fallback 已彻底移除，后续地图只维护 GPU globe。

## 验证情况

- `npm run lint`：通过。
- `npm run build`：通过。
- `npm run test`：通过，10 个测试全部通过。
- `npm run playwright:smoke`：通过，`Canvas count: 1`。
- `npm run playwright:map`：通过，`brightRatio=0.3142`、`chromaRatio=0.0893`、`dragDiff=0.0142`。
- Playwright 视觉验证：
  - 桌面视口 `1440x900`：canvas 非空，拖拽后画面像素变化 `dragDiff=0.0458`。
  - 移动视口 `390x844`：canvas 非空，无遮挡顶部区域拖拽后画面像素变化 `dragDiff=0.0059`。

## 当前限制

- 已迁移 globe、边界线、中心点、基础交互、精确命中、稳定可见填充和运行时按需渲染。
- 行政区面填充不再使用三角扇近似方案；稳定填充由 `docs/requirements/2026-05-02-gpu-map-stable-visible-fill-preprocessing.md` 记录闭环。
- 前线、补给线、图标、天气、行动动画仍未迁移到 GPU globe。
- 当前 hover/click 走 `raycast -> lon/lat -> GeoJSON picking index`，不再依赖中心点近似或 `faceIndex` 试验路径。

## 后续建议

1. 将 frontlines/link/icon/weather/animation 分层迁移到 GPU globe。
2. 建立构建期 LOD 或 PMTiles/MVT 数据管线，降低初始 GeoJSON 解析压力。
3. 将边界和填充顶点数据改为二进制静态资源，进一步压缩首屏加载。
4. 若后续命中性能成为瓶颈，再评估离屏 color picking 或更细空间索引。
