# GPU 地图稳定可见填充预处理需求记录

## 状态

- 当前状态：已完成
- 创建日期：2026-05-02
- 关联任务：`tasks/done/2026-05-02-gpu-map-stable-visible-fill-preprocessing.md`
- 关联需求：`docs/requirements/2026-05-01-gpu-map-accurate-picking-stable-fill.md`
- 关联决策：`docs/decisions/2026-05-02-gpu-map-picking-fill-architecture.md`

## 背景

GPU 地图第二轮曾使用运行时三角扇生成行政区填充面，用户反馈显示错乱。该方案已被移除，当前地图保留球体、边界线、中心点、精确 picking 和按需渲染。

现在需要彻底闭环“稳定可见填充预处理”：恢复行政区可见填充，但不能回到三角扇，也不能依赖命中面。填充需要独立预处理、可测试、可回归，并且不破坏高精度边界线。

## 目标

1. 增加稳定 triangulation 预处理模块。
2. 支持 GeoJSON `Polygon` / `MultiPolygon`。
3. 支持 holes、凹多边形和跨经线区域。
4. 输出 GPU 友好的 typed arrays：
   - position buffer。
   - color buffer。
   - territoryId / face 映射。
   - meta 统计。
5. 默认 GPU 地图接入低透明度 fill layer。
6. 保留当前精确 picking 路线，不用 fill mesh 做命中。

## 推荐方案

- 使用 `earcut` 做 2D polygon triangulation。
- 对 rings 执行：
  - 坐标过滤。
  - 闭合修正。
  - 经度 unwrap，处理跨经线。
  - hole flatten。
- 将 triangulated lon/lat 顶点投射到球面。
- 对三角形按最大球面边长做细分，避免大三角平面切进球体。
- 输出非索引 `BufferGeometry` 所需的 position array 和 face territory 映射。
- fill material 保持低透明度、`depthWrite=false`、`polygonOffset`，避免遮住边界线。

## 范围

- 新增 `src/three/globeFillPreprocess.js`。
- 新增 `tests/three/globeFillPreprocess.test.js`。
- 修改 `GpuGlobeMap` 接入 fill geometry 和 fill color buffer。
- 修改 `package.json` / `package-lock.json` 增加 `earcut`。
- 更新 P1 任务和需求文档，关闭稳定填充剩余项。

## 非目标

- 本轮不把 fill mesh 用作 picking。
- 本轮不实现离屏 color picking。
- 本轮不生成独立二进制缓存文件；先把预处理模块稳定落地，后续可迁移到构建脚本输出 `.bin`。
- 本轮不做国家/行政区标签和图标重排。

## 风险

- 大面积国家或跨经线区域如果不细分，三角面可能切入球体内部。
- 过度细分会增加顶点数，需要设置上限和测试。
- `earcut` 是新增依赖，需要纳入构建和测试。
- 行政区极端几何可能产生无效 polygon，需要跳过并记录 meta。

## 验收标准

- 单元测试覆盖简单 polygon、hole、MultiPolygon、凹多边形、跨经线和大三角细分。
- `npm run test` 通过。
- `npm run lint` 通过。
- `npm run build` 通过。
- `npm run playwright:smoke` 通过。
- `npm run playwright:map` 通过。
- 地图默认显示稳定低透明度行政区填充，边界线仍清晰。
- `src/` 默认路径中不恢复三角扇 fill API。

## 实现记录

- 已新增依赖 `earcut@3.0.2`，用于稳定 2D polygon triangulation。
- 已新增 `src/three/globeFillPreprocess.js`：
  - `buildStableGlobeFillGeometry` 输出 `positions`、`territoryIdsByTriangle` 和 `meta`。
  - `buildTriangulatedFillPolygons` 负责从 GeoJSON polygon rings 生成 earcut 输入。
  - `writeFillColorBuffer` / `buildStableFillColorBuffer` 负责 fill layer 顶点色。
  - 支持 `Polygon`、`MultiPolygon`、holes、凹多边形和跨经线 unwrap。
  - 对过长三角边做递归细分，降低大三角切入球体内部的风险。
- 已修改 `GpuGlobeMap`：
  - 默认接入低透明度 fill mesh。
  - fill mesh 只负责可见渲染，`raycast={() => null}`，不参与 hover/click。
  - fill color buffer 复用 `BufferAttribute` 并在状态变化时原地写入。
  - 继续保留 `frameloop="demand"`，颜色更新后显式 `invalidate`。
- 已修改 `globeGeometry`：
  - 导出 `resolveTerritoryColor`，让中心点和 fill layer 共享地图模式颜色规则。
- 已新增 `tests/three/globeFillPreprocess.test.js`，覆盖关键几何样本。

## 验证情况

- `npm run test`：通过，33 个测试全部通过。
- `npm run lint`：通过。
- `npm run build`：通过。
- `npm run playwright:smoke`：通过，`Canvas count: 1`。
- `npm run playwright:map`：通过，`zoom=66->75/75/99`、`brightRatio=0.3641`、`chromaRatio=0.2132`、`dragDiff=0.0277`。
- 地图视觉 smoke 中 `chromaRatio` 明显高于仅边界/中心点版本，确认默认 fill layer 已渲染。

## 遗留问题

- 本轮预处理模块已稳定接入默认运行时，但尚未输出独立 `.bin` / manifest 文件；后续若继续压缩首屏成本，可把当前模块迁移到构建脚本产物。
- 前线、补给线、图标、天气和行动动画仍是独立 GPU 图层任务，不属于稳定填充闭环。
