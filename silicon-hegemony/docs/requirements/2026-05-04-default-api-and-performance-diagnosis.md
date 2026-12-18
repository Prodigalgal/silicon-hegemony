# 默认 API 更新与实时地图性能诊断

## 背景

用户要求更新默认 OpenAI-Compatible API 配置，并反馈当前体验中存在两类明显卡顿：

1. 游戏长时间运行后，界面逐渐卡顿。
2. 拖动 3D 地球时，交互卡顿。

项目当前已经有默认 AI provider/sentinel 机制，但需要确认本地默认 key 已更新，并进一步分析实时制、React HUD 与 Three.js 地图之间的性能瓶颈。

## 目标

- 将本地默认 API key 更新为用户本次提供的新 key。
- 确认默认 Base URL 与默认模型仍为：
  - Base URL：`https://ai.mnnu.eu.org/v1`
  - Model：`gemma-4-26b-a4b-it`
- 先完成性能原因分析，不急于大范围改渲染路径。
- 对“长时间运行 UI 卡顿”和“拖动 3D 地球卡顿”分别给出可验证根因、证据和优化优先级。

## 安全策略

- 明文 API key 只写入 `.env.local`。
- 文档和源码不记录明文 key。
- 浏览器端继续使用 `SERVER_DEFAULT_CREDENTIAL_SENTINEL`，由本地 Next API proxy 读取服务端环境变量。

## 初步分析范围

- `src/components/GpuGlobeMap.jsx`
- `src/components/GameMap.jsx`
- `src/components/InfoPanel.jsx`
- `src/components/EventLogPanel.jsx`
- `src/services/GameLoopController.js`
- `src/engine/RealtimeSimulationEngine.js`
- `src/three/globeGameplayLayers.js`
- `src/store/gameSlice.js`
- `src/services/aiProviders.js`
- `pages/api/llm/openai.js`

## 风险

- 长时间运行卡顿可能同时来自 simulation tick、AI 请求失败重试、Redux 全量 game state 替换、日志/事件列表增长、GPU overlay 频繁重建，需要分层验证。
- 3D 拖动卡顿可能来自 pointer move raycast、hover 状态更新、DOM overlay 跟随地图、Three.js 每帧重建对象或材质，不能只凭体感下结论。
- 如果直接调低地图精度，可能违背“高精度边界 + 流畅渲染”的长期目标。

## 验收标准

- `.env.local` 使用本次新默认 key，默认模型和 Base URL 保持正确。
- 完成代码级性能热点分析，列出 P0/P1 优化建议。
- 至少运行静态检查或定向验证，确保默认 API 配置没有破坏现有测试。
- 回写任务和需求文档，标注本轮只完成“配置更新 + 根因分析”，后续优化按任务推进。

## 实现结果

- 已更新 `.env.local` 的本地默认 API 配置：
  - `SILICON_HEGEMONY_DEFAULT_AI_API_KEY` 使用用户本次提供的新 key。
  - `SILICON_HEGEMONY_DEFAULT_AI_BASE_URL=https://ai.mnnu.eu.org/v1`。
  - `SILICON_HEGEMONY_DEFAULT_AI_MODEL=gemma-4-26b-a4b-it`。
- `src/services/aiProviders.js` 继续保留 `SERVER_DEFAULT_CREDENTIAL_SENTINEL`，浏览器端不持有明文 key。
- `pages/api/llm/openai.js` 继续由服务端环境变量解析默认 key/baseUrl/model。

## 性能诊断结果

### 长时间运行后 UI 卡顿

主要根因不是单个动画，而是实时制切换后仍有部分“回合制全量快照/全量派发/全量派生”路径在运行：

1. `src/hooks/useGameSnapshots.js` 仍按旧回合制语义监听整个 `gameData`，当 `turn.number` 随实时模拟日推进时，会把完整 `gameData` 深拷贝进入 `history.snapshots`，且 `src/store/historySlice.js` 没有快照上限。长局运行会持续增加内存、Redux 状态体积和序列化成本。
2. `src/engine/RealtimeSimulationEngine.js` 每个 simulation tick 都 `structuredClone(currentState)`，再整体替换 `state.game`。即使地图视觉没有变化，`GameView`、`InfoPanel`、`EventLogPanel` 和 `GameMap` 也会收到新的大对象引用。
3. `worldEvents` 和 `aiDecisionRecords` 已有限制，但 `operations`、`jobs` 没有归档/裁剪上限。`InfoPanel`、`GameView`、`PlayerActionPanel`、`GameMap` 和 `GameLoopController` 多处执行 `Object.values(operations/jobs)`，长时间运行后扫描成本逐步升高。
4. `InfoPanel` 每次渲染都会从 `operations`、`aiStates`、`aiDecisionRecords` 派生列表，并对 `aiDecisionRecords` 排序；`EventLogPanel` 每次渲染会完整渲染结构化事件列表，battle event 还会嵌入战报组件。
5. 如果默认 API key 不可用，AI 会进入 failure/cooldown 循环，反复写入 snackbar、decision record 和 world event。默认 API 更新后这类噪声应减少，但仍需要在性能优化里做失败节流。

### 拖动 3D 地球卡顿

拖动卡顿更像是“交互状态进入 React 主渲染链路”而不是单纯 GPU 算力不足：

1. `src/context/TerritoryGeometryContext.jsx` 把 `rotation` 放在 React context state 中，`rotateBy` 在拖动期间每个 `requestAnimationFrame` 都 `setRotation`。这会让所有订阅 `rotation` 的 React 组件参与高频重渲染。
2. `src/components/GpuGlobeMap.jsx` 中 `GpuGlobeScene` 依赖 `rotation` 生成 `eulerRotation` 并 `invalidate()`，同时 render debug effect 会把 `rotation` 记入 render reason；拖动期间 React render 与 Three render 绑定在一起。
3. 高精度边界通过一个大 `lineSegments` 绘制，拖动期间仍然随地球整体重绘。当前只降低了边界透明度，没有降低 LOD 或延迟细节恢复。
4. Canvas 配置 `dpr=[1, 2]` 且 `antialias=true`，在高 DPI 屏和高精度边界下拖动成本偏高。
5. pointer move 会走 `pickTerritory -> worldToLocal -> vector3ToLonLat -> pickTerritoryIdByLonLat`。虽然 `isInteracting` 会尽量跳过 hover picking，但该状态本身也是 React state，拖动开始/结束边界仍可能有额外 picking 和 hover 清理。

## 优化优先级

### P0

1. 实时制禁用或重写旧 `useGameSnapshots`：不再为每个模拟日保存完整快照，改为手动存档/有限关键帧，或仅在调试模式启用并设置上限。
2. 增加 operation/job 归档策略：running/queued 保留在主字典，completed/failed/cancelled 只保留最近 N 条摘要，供日志、AI 反馈和存档使用。
3. 将拖动 rotation 从 React 高频 state 改为 ref/imperative Three group 更新，只在拖动结束或低频节流时同步 React 状态。
4. 拖动期间暂停 hover picking，并把地图 hover picking 节流到 rAF 或 30Hz。
5. 拖动期间使用低成本渲染档：降低 DPR 上限、关闭或弱化 antialias，边界使用低 LOD/低透明度，交互结束后恢复高精度。

### P1

1. 将 `InfoPanel`、`EventLogPanel`、`PlayerActionPanel` 的派生列表改为 memoized selector 或组件内部 `useMemo`，避免每秒重复排序/扫描。
2. 事件日志做窗口化或固定只渲染最近 N 条，battle report 默认折叠。
3. `GameMap`/`GpuGlobeMap` 接收稳定的 render descriptor，而不是完整 `gameData` 大对象。
4. AI prompt 构建与 scheduler 输入改为增量摘要，避免每次 thinking 扫完整全局状态。
5. 增加性能 debug overlay：显示 map renders、render reason、operations/jobs 数量、snapshots 数量、平均 tick 耗时。

## 验证记录

- `node --experimental-specifier-resolution=node --test tests/services/aiProviders.test.js tests/api/openaiProxy.test.js`：通过。
- `npm run playwright:smoke`：通过，Canvas count 为 1。

## 后续建议

- 下一轮直接进入 P0 性能闭环：先处理 `useGameSnapshots` 与 operation/job 增长，再处理 3D 拖动 rotation 解耦。
- 这两个方向分别对应“长局越来越卡”和“拖动立刻卡”，收益最直接，也不会牺牲高精度边界目标。
