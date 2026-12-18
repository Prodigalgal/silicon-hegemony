# GPU Overlay 锚点、UI/UX 与渲染架构优化需求

## 状态

- 当前状态：第一阶段已完成
- 创建日期：2026-05-03
- 关联路线图：`docs/requirements/2026-05-02-gpu-gameplay-visual-ux-roadmap.md`
- 关联任务：`tasks/done/2026-05-03-gpu-overlay-anchoring-render-architecture.md`

## 背景

GPU globe 已经承接行政边界、稳定填充、精确 picking、首都 marker、行动动画和第一批玩法图标。用户在浏览器复查中发现：

1. 部分图标在转动或近景视角下看起来没有贴在行政区块上。
2. 执行 operation 时游戏有明显卡顿。
3. 需要继续收尾 GPU 相关任务，并进一步优化 UI/UX。
4. 需要分析当前渲染模式，明确数据、渲染、行为是否应进一步分离，以及是否有成熟设计模式可参考。

## 当前判断

- 当前图标是通过经纬度/球面锚点投影到地球上的 `THREE.Points` 显示，跟随 globe group 旋转。
- 视觉错位的主要风险不是没有投影到球面，而是锚点来源过去使用 territory 的普通 `longitude/latitude`。这类值来自 `geoCentroid` 时，在 multi-polygon、岛屿、凹形行政区上可能落在可见区块外。
- 近景时 `gl_Point` 永远面向屏幕，且屏幕尺寸固定，行政区块很小时更容易产生“图标漂在边界外”的视觉错觉。
- op 执行卡顿主要来自三类来源：
  - 高频 Redux 状态更新导致 HUD/日志/地图整树重渲染。
  - 每次状态变更都重写大规模 fill/center color buffer。
  - React dev 模式下 Redux middleware 对大规模实时状态做深度 serializable/immutable 检查，operation 结算时会出现几十到上百毫秒的 warning。

## 目标

- 修复玩法图标锚点，让图标优先使用预处理/几何缓存中的稳定行政区内部锚点。
- 在近景和旋转时减少图标“漂浮”感。
- 优化 op 执行期间的渲染开销，降低不必要的 GPU buffer 重写与 React 重渲染。
- 梳理数据、渲染、行为分离方案，给出适合本项目的长期架构方向。
- 不恢复 Pixi fallback，不引入新的历史兼容渲染入口。

## 范围

### 本轮实现范围

- 为 gameplay icon builder 支持外部 anchor map，优先使用 geometry cache 的 center positions。
- 在 `GpuGlobeMap` 中建立 `territoryAnchorById`，让首都 marker、玩法图标、行动动画共享同一套稳定球面锚点。
- 在 `territoryCatalog` 中补充 representative point 算法：当 `geoCentroid` 不在 feature 内部时，从 polygon 内部采样出稳定锚点。
- 重建本地 `public/data/geometry` cache，让正常缓存路径也使用新的内部锚点。
- 对图标层增加背面/边缘可见性控制，避免转到球体边缘或背面时仍然强显示。
- 降低普通中心点层的密度或在深度近景/交互时弱化，减少 UI 噪声。
- 增加针对 anchor map 的单元测试。
- 写一份轻量渲染架构分析与后续拆分建议。

### 本轮不做

- 不重写完整 simulation engine。
- 不一次性引入 ECS runtime。
- 不引入 Web Worker 或 OffscreenCanvas。
- 不做完整 profiler 面板。
- 不做前线/补给线完整实现，相关工作继续在既有 overlay 任务中推进。

## 架构方向

长期推荐采用“仿 ECS 的分层沙盘架构”，但不必立即引入完整 ECS 框架：

- Data / Model：Redux 或独立 immutable world state 保存权威游戏状态。
- Simulation / Systems：实时 tick、AI、准入控制、operation/job resolver 只处理规则，不直接驱动 React 组件细节。
- View Models / Selectors：把大型 world state 转成小而稳定的 render descriptors。
- Renderers：GPU globe、HUD、日志分别消费 descriptors，不扫描完整规则状态。
- Commands / Events：AI 和玩家都提交 command/proposal，规则系统产出 world events，渲染系统只监听表现事件。

这类思路接近 Entity Component System、Model-View-Intent、Redux/Flux 单向数据流和 Command/Event Sourcing 的组合。对本项目最实用的是渐进式拆分，而不是马上换框架。

## 风险

- 如果 anchor map 与 picking/fill 使用不同坐标来源，仍可能出现轻微错位，需要统一到 geometry cache 或同一 representative point 算法。
- 如果为了减少卡顿过度 memo，可能让动画/图标不及时刷新，需要覆盖状态变化测试。
- React dev 模式下 Redux middleware 本身会产生性能 warning，不能把全部开发态 warning 等同于生产卡顿。

## 验收标准

- 图标在旋转和近景时更稳定地落在行政区内部或其中心锚点附近。
- 图标在球体边缘/背面不会显得漂浮在地图外。
- op 执行期间无新增 console error。
- `npm run lint`、`npm test`、`npm run build`、`npm run playwright:smoke` 通过。
- 本地任务和需求文档记录实现结果、验证结果和后续架构建议。

## 实现结果

- `territoryCatalog` 新增 representative point 逻辑：
  - `geoCentroid` 若在行政区内部，继续作为稳定锚点。
  - `geoCentroid` 若落在 multi-polygon 空白区或凹形区块外，会从 polygon 内部采样并选择离边界更远的候选点。
- `GpuGlobeMap` 将首都 marker、玩法图标、行动动画统一接入 `territoryAnchorsById`，避免不同图层各自使用不同坐标来源。
- `globeGameplayLayers` 的 descriptor builder 支持 `anchorsByTerritoryId`，没有外部锚点时才回退到 catalog 经纬度。
- 图标 shader 增加基于 camera facing 的边缘/背面淡出，降低球体边缘漂浮感。
- op 性能侧完成三项收敛：
  - simulation clock 从 250ms tick 调整为 1000ms tick，减少实时大状态替换频率。
  - fill/center color buffer 改用稳定 signature 触发更新，避免每个普通 tick 都重写大 buffer。
  - Redux dev middleware 关闭 serializable/immutable 深度检查，消除本地调试时 operation 结算的主要卡顿 warning。
- 删除事件日志面板高频 `console.log` 调试输出。
- 修复 `scripts/playwright-smoke.mjs` 对入口按钮文案的脆弱精确匹配，改为可见按钮包含文本匹配。
- representative point 初版曾触发真实行政区 catalog 构建约 42 秒的性能回归；已改为“两阶段算法”：
  - 先尝试每个 polygon 的快速平面 centroid。
  - 只有快速 centroid 仍不在区块内时，才进入小网格采样。
  - 真实 4561 个行政区 catalog 构建约 2.4 秒，`npm run map:geometry` 约 7 秒。

## 验证结果

- `npm test -- tests/game/territoryCatalog.test.js` 通过。
- `npm test -- tests/three/globeGameplayLayers.test.js` 通过。
- `npm run map:geometry` 通过，并重建本地 geometry cache。
- `npm run lint` 通过。
- `npm test` 通过，65 个测试全部通过。
- `npm run build` 通过。
- 重启 dev server 后，`npm run playwright:smoke` 通过，`Canvas count: 1`。

## 架构结论

本项目适合采用“Data-Oriented + ECS 思路 + Redux Command/Event”组合，而不是马上整体替换为完整 ECS 框架：

- Data：权威 `world state` 只描述事实。
- Systems：AI、operation、job、资源、外交等只处理规则推进。
- ViewModel：用 selector/descriptor 把大型状态转成稳定、轻量、可渲染数据。
- Renderer：GPU globe、HUD、日志只消费 descriptors，不扫描完整规则状态。
- Events：规则系统产出 `WorldEvent` / animation descriptor，表现层按事件播放，不反向驱动规则。

这一分层能避免“执行 op 时规则结算、React 重渲染、GPU buffer 重写、日志渲染全绑在一起”的卡顿链路。后续性能任务应围绕这个方向继续拆。

## 遗留事项

- representative point 已解决“锚点来源不在 polygon 内部”的主要问题，但小岛、极小行政区、密集群岛在近景下仍可能因为固定像素图标比区块本身大而产生视觉覆盖感；后续可按 zoom/面积做图标聚合或自动隐藏。
- 当前仍在 React 主线程执行 simulation tick；如果 AI 数量、operation 数量继续增加，下一阶段应把 simulation reducer 与 render descriptor 构建进一步拆分，必要时引入 Web Worker。已拆分后续任务：`tasks/backlog/2026-05-03-render-model-systems-separation.md`。
- 地图模式栏图标已恢复第一批，前线、补给线、危机区域、天气区域仍在 GPU gameplay overlay 后续任务中继续推进。
