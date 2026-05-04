# 地图闪烁与渲染性能优化

## 背景

用户反馈：当前地图会出现“一闪一闪”的视觉问题，并希望再次优化地图渲染性能。项目近期已经把地图从 SVG/Pixi 路线迁移到 GPU/Three.js 渲染，并陆续补回国家聚焦、玩法图标、行动动画和 UI/UX。闪烁问题很可能来自以下几类风险：

- React state 高频更新导致 `Canvas` 内部图层或 geometry 反复重建。
- 玩法图标、行动动画、首都 marker 等 overlay 每次 tick 都生成新对象，触发材质/BufferGeometry 重建。
- 地图边界、填充、图标和事件动画共用同一渲染循环，但数据、行为、渲染边界仍不够稳定。
- 初始化或实时 tick 时，地图数据尚未稳定就切换 fallback/cache，造成瞬时空帧。

## 目标

- 降低地图闪烁概率，避免实时 tick、operation 变化或 UI 状态变化导致 GPU map 层短暂消失。
- 减少 `GpuGlobeMap` 内高成本 descriptor/geometry/material 重建。
- 保持国家聚焦、图标贴图面、行动动画、地图缩放和实时观战 UI 正常工作。
- 增加浏览器侧轻量诊断信息，便于后续确认是否还有 canvas remount、frame drop 或图层重建。

## 范围

- `GpuGlobeMap` 与 Three.js 图层组件。
- 玩法 descriptor 构建链路。
- React memoization 与稳定引用。
- Playwright smoke / map visual 检查。
- 必要时扩展 `render_game_to_text` 输出轻量地图诊断。

## 非目标

- 本轮不重写地图数据管线。
- 本轮不改变 AI/实时制规则。
- 本轮不引入新的渲染引擎或 Pixi fallback。
- 本轮不做大规模 UI 重设计。

## 方案假设

优先排查并修复“对象引用不稳定导致的重建”，包括：

- 把高频变化数据转换为 memoized descriptors。
- 把材质、geometry、shader uniforms 的创建与每帧更新拆开。
- 对国家聚焦和平面投影视图使用稳定图层高度和 anchor 数据。
- 避免 UI tab、事件流、AI 状态变化导致地图根组件重挂载。

## 风险

- 过度 memoization 可能导致图标/operation 状态不更新。
- 图层复用如果没有正确 dispose，可能造成 GPU 内存泄漏。
- 降低渲染频率可能让动画观感变钝，需要保留关键 pulse/path 动画流畅度。

## 验收标准

- 地图在本地 smoke 场景中不会出现 canvas 数量变化或明显空白帧。
- 实时 tick / operation 更新期间地图主体不闪烁。
- `npm run lint`、相关测试、`npm run build` 通过。
- `npm run playwright:smoke` 通过；如可行，补充地图截图或 console 诊断。

## 实现记录

- `GameMap` 不再把完整实时 game state 直接传入 GPU 地图，改为稳定的地图渲染快照：
  - faction 只保留 `id/name/color`。
  - territory 只保留地图填充、图标和行动动画需要的字段。
  - `mapDisplayTerritoryIds`、`playableTerritoryIds`、`startView` 通过签名复用引用。
- 地图视觉签名改为按视图订阅数据：
  - 默认政治/军事/经济视图不再因为实时补给数值 tick 触发地图快照变化。
  - `SUPPLY` 视图仍会跟踪 `supply` 数值，避免补给视图失真。
- `GpuGlobeMap` 增加 `render_map_to_text` 诊断字段：
  - `mapRenderCount`
  - `lastRenderReasons`
  - `renderReasonCounts`
  - Canvas/图标投影/渲染模式摘要
- 修复 operation 动画闪烁根因：
  - `animationCompleted` 过去只移除 Redux 顶层 `animationQueue`。
  - nested `game.animationQueue` 没有同步移除，下一次实时 tick 会把已完成动画重新带回，导致动画反复重播、地图重复重绘。
  - 现在顶层队列和 nested game state 队列会同步清理。
- `Canvas` 的 `camera`、`dpr`、`gl` 配置改为模块级稳定常量，降低 React/R3F 不必要 diff。
- center point、capital marker、gameplay icon shader material 改为稳定 material args + uniform 更新，减少材质重建。
- `useSelector(selectAnimationQueue)` 增加内容相等比较，避免 structured clone 后相同队列触发渲染。
- `playwright:smoke` 增加 idle realtime tick render 稳定性检查，防止无视觉变化时地图被每秒 tick 唤醒。

## 验证记录

- `npm run lint` 通过。
- `npm test` 通过，87 个测试通过。
- `npm run build` 通过。
- `npm run playwright:smoke` 通过，并包含 idle tick 不重绘地图的回归检查。
- `npm run playwright:map` 通过，结果包含 `Canvas=1440x900`、`iconAnchorDelta=0`。
- 浏览器人工采样：
  - 无 operation 的实时 tick：`mapRenderCount` 保持不变，Canvas 数量为 1。
  - 有 running/queued operation 的实时模拟：operation 运行期间等待 3.5 秒，`mapRenderCount` 保持不变；operation 完成/动画入队/出队时才发生有限重绘。
  - `INITIALIZING GLOBE MAP` 未出现。

## 后续建议

- 后续如继续优化初始化速度，可把国家聚焦范围的 geometry 也做成可复用 cache，而不是运行时从 scoped catalog 重建。
- 如果同时出现大量 operation 动画，可以继续做动画批处理，把多个 `ActionAnimationPrimitive` 合并到单个 instanced/batched layer。
