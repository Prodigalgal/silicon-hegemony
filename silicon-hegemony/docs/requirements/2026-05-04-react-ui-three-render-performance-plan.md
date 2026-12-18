# React UI 与 Three 地图渲染解耦性能优化计划

## 背景

用户确认采用“React 只负责 UI，其余高频渲染交给 Three.js，实时模拟与渲染/UI 解耦”的长期方向。上一轮性能诊断已经定位两类核心卡顿：

1. 长时间运行后 UI 越来越卡：旧回合制完整快照、实时 state 全量替换、operation/job 持续增长、HUD 重复扫描排序。
2. 拖动 3D 地球卡顿：地图 rotation 作为 React context state 高频更新，拖动进入 React 渲染链路，同时高精度边界和高 DPR 增加渲染成本。

## 核心原则

- React 保留为 UI shell：菜单、HUD、日志、玩家操作、存档、I18N。
- 实时模拟独立为 simulation engine：资源、AI、operation/job、战斗、补给、事件。
- Three.js 作为地图渲染器：地球、国家聚焦图、边界、图标、动画、相机、hover/pick。
- 高频 transient state 不进入 React/Redux：拖动、hover、动画帧、临时投影、pointer 状态留在 Three/renderer 内部。
- React 与 Three 之间只交换低频、可序列化的 descriptors/snapshots。

## 目标

### P0：本轮推进

1. 禁用或重写旧 `useGameSnapshots` 实时完整快照，避免每个模拟日深拷贝完整 `gameData`。
2. 为 completed/failed/cancelled operations 和 jobs 增加归档上限，running/queued 继续保留完整对象。
3. 补充性能诊断输出：暴露 snapshots 数量、operation/job 总量、归档数量，方便后续浏览器验证。
4. 先做 HUD 派生数据的低风险降噪：使用 `useMemo` 或 selector，减少每 tick 重复排序。

### P1：下一轮推进

1. 将 globe rotation 从 React 高频 state 改为 renderer-local ref/imperative 更新。
2. 拖动期间暂停 hover picking，非拖动 hover picking 做 rAF/30Hz 节流。
3. 拖动期间启用交互低成本渲染档，结束后恢复高精度边界。
4. 将 `GameMap`/`GpuGlobeMap` 输入从完整 `gameData` 改成稳定 render descriptor。

### P2：后续演进

1. 将 simulation tick 移入 Web Worker 或独立外部 store。
2. React 只订阅 `hudSnapshot`，地图只订阅 `renderSnapshot`。
3. 事件日志窗口化/虚拟化，battle report 默认折叠。

## 范围

- 本轮不更换 React，也不重新引入 Pixi 作为地图主渲染器。
- 本轮不牺牲高精度地图边界；如降低交互期成本，需要在停止拖动后恢复高精度。
- 本轮只处理本地实时制主路径，不恢复回合制，不处理 online。

## 详细方案

### 1. History Snapshot 治理

旧 `useGameSnapshots` 是回合制回溯工具，在实时制下每个模拟日保存完整状态会造成长局内存膨胀。方案：

- 实时制默认不自动写完整快照。
- 保留 hook 文件，但变为 no-op 或仅在明确 `enableRealtimeHistorySnapshots` 调试开关时运行。
- 如果后续需要 replay，单独实现轻量事件流或关键帧快照，不复用旧完整回合快照。

### 2. Operation/Job 归档

当前 `operations`、`jobs` 主字典会长期保存 completed/failed/cancelled 项。方案：

- 新增 `operationArchives` / `jobArchives` 或 `realtime.archivedOperations` / `realtime.archivedJobs` 摘要列表。
- running/queued 保留在主字典。
- completed/failed/cancelled 达到保留窗口后移入归档摘要，只保留最近 N 条完整对象。
- AI 决策记录、世界事件和日志只依赖摘要信息，不反查已被裁剪的完整 job。

### 3. HUD 派生数据降噪

- `InfoPanel` 的 operation list、AI state list、decision record list 使用 `useMemo`。
- `GameView` 的 active operation count 使用 `useMemo`。
- 后续再引入更细 selector，降低整包 `gameData` 更新导致的派生计算。

### 4. 渲染器解耦路线

- 当前先记录计划，不一次性大改。
- 目标是 `TerritoryGeometryContext` 只发布低频相机状态；拖动中的 rotation 保存在 renderer ref 中。
- `GpuGlobeMap` 的 Three group 直接应用 rotation，React 只在拖动结束同步。
- picking 和 screen icon projection 改为 renderer 内部节流。

## 风险

- 归档 operations/jobs 时，如果 decision record、world event、battle report 仍需要完整引用，可能出现详情缺失。
- 禁用 history snapshots 后，旧 TimelineScrubber/HistoryChart 可能没有数据，需要 UI 显示“实时制暂不生成回合快照”。
- rotation 解耦涉及命中检测和屏幕图标投影，必须配合 Playwright 地图测试逐步推进。

## 验收标准

- 长局运行时 `history.snapshots` 不再随模拟日无上限增长。
- `operations/jobs` 主字典不会因 completed/failed/cancelled 项无限增大。
- `render_game_to_text` 或调试入口可看到 snapshots、operations、jobs、archives 数量。
- UI 仍可显示最近 operation、AI 决策和事件。
- `npm test`、`npm run build`、`npm run playwright:smoke` 通过。

## 实现结果

### 已完成：P0 第一批

- `useGameSnapshots` 在实时制默认不再自动写完整 `gameData` 快照，仅保留显式 debug 开关入口。
- `historySlice` 增加完整快照硬上限，最多保留 24 条，避免旧回合制历史模块在未来误用时再次无上限增长。
- `RealtimeSimulationEngine` 增加实时制保留策略：
  - 终态 operations 主字典最多保留 80 条。
  - 终态 jobs 主字典最多保留 80 条。
  - 旧终态 operation/job 会转成轻量摘要归档到 `state.realtime.operationArchives` / `state.realtime.jobArchives`。
  - `state.log` 保留最近 200 条。
- `render_game_to_text` 增加性能诊断计数：
  - `operationCounts.total/running/queued/completed/failed/archived`
  - `jobCounts.total/running/queued/completed/failed/archived`
  - `historySnapshotCount`
- `InfoPanel`、`GameView` 的 operation/AI/decision 派生列表改为 `useMemo`。
- `GameView` 移除 status strip 的动态 `key`，避免状态数字变化时无意义 remount。
- `GpuGlobeMap` 做首轮拖动减压：
  - Canvas DPR 上限从 2 降为 1.5。
  - 拖动/双指缩放期间跳过 hover picking。
  - 非拖动 hover picking 节流到约 30Hz。
  - `render_map_to_text` 暴露 `canvasDpr`。

### 已完成：P1 rotation 高频状态解耦

- `TerritoryGeometryContext` 增加 renderer-local rotation 订阅：
  - `getRotation()` 返回最新 renderer rotation。
  - `subscribeRotation(listener)` 以 rAF 节奏推送拖动中的 rotation。
  - `beginRotationInteraction()` / `finishRotationInteraction()` 让 pointer down/up 明确控制交互生命周期。
- 拖动世界球体时，rotation 不再每次 pointer move 写入 React context state；Three group 通过 imperative `rotation.set(...)` 即时更新。
- React 只在拖动结束后提交一次最终 rotation，保留调试、命中与外部可观察状态的一致性。
- `GpuGlobeMap` 的 `render_map_to_text` 增加 `rotationDrivenByRendererRef`，用于验证 rotation 已由 renderer ref 驱动。
- 专项探针结果：
  - 修复前：世界球体一次 28-step 拖动期间 `mapRenderCount` 增加 156 次，`rotation` reason 增加 28 次。
  - 修复后：同样拖动期间 `mapRenderCount` 增加 2 次，松手后总增加 6 次，`rotation` reason 只增加 1 次。
  - `rotationDeltaDuring` 仍保持约 276，说明 Three 层拖动旋转即时生效。

### 已完成：P1 renderSnapshot 第一刀

- `GameView` 将地图层拆成 `LiveGameMap`，作为无 props 的 `React.memo` 子树独立订阅 Redux。
- `LiveGameMap` 使用地图专用签名判断是否需要更新，签名覆盖：
  - `mapMode`
  - 选中地块
  - 势力名称/颜色/玩家控制标记
  - 地图视图相关地块字段
  - 国家聚焦显示范围
  - 当前选中地块相关 operation
- HUD、事件日志、AI 状态等实时 tick 更新不再直接让 `GameMap` / `GpuGlobeMap` React 子树跟随父组件重渲染。
- 专项探针结果：
  - 实时 idle 2.4 秒内 `mapRenderCount` delta 为 0。
  - 世界球体拖动期间 `mapRenderCount` delta 继续保持 2，松手后总 delta 为 6。
  - `rotationDeltaDuring` 约 276，拖动交互未退化。

## 验证记录

- `node --experimental-specifier-resolution=node --test tests/game/realtimeSimulationEngine.test.js tests/store/historySlice.test.js tests/store/gameSlice.test.js`：通过。
- `npm run lint`：通过。
- `npm test`：通过，118 项测试通过。
- `npm run build`：通过。
- `npm run playwright:smoke`：通过。
- `npm run playwright:map`：通过，地图拖动响应、图标锚点对齐和 zoom 检查通过。
- `npm run playwright:action`：通过，实时 action smoke 正常。
- 世界球体拖动专项探针：通过，拖动期间 React render delta 从 156 收敛到 2。
- renderSnapshot 第一刀专项探针：通过，实时 idle 2.4 秒地图 render delta 为 0。
- 视觉复核：查看 `.codex/action-animation-mid.png`，地图、HUD、玩家指令提交反馈和动作图标可见。

## 后续建议

- 下一批继续推进 `renderSnapshot` / `hudSnapshot`：将当前地图签名逻辑从 `GameView` 抽成可测试 selector，并继续把右侧 HUD 拆为低频 `hudSnapshot`。
- 后续补充交互期 LOD：拖动期间可临时降低边界/中心点细节，松手后恢复高精度。
- History/Chart UI 后续需要显示“实时制默认不生成回合快照”，避免玩家误以为功能故障。

## 本轮继续推进范围：FactionDetails snapshot 第一刀

- 新增势力详情专用 selector，替代 `useFactionDetailsViewModel` 内部对完整 `gameData`、controlled territories 与 faction stats 的多路订阅。
- `FactionDetails` 只接收选中 faction 的最小展示快照：
  - faction name/color/commanderName
  - money/computing_power/population/satisfaction/doctrine/tech
  - armyBreakdown
  - generals 展示字段
  - controlled territories 展示字段和汇总 supply/factory 数
- selector 签名忽略 simulationTimeMs、log、worldEvents、AI 状态等 faction tab 不展示的高频噪音。
- 本轮不改变势力详情 UI 文案和布局，不改变 territory/faction 数值来源；只把订阅边界从 hook 内部的多个 selector 收敛为单个可测试 view model。

## 本轮实现结果：FactionDetails snapshot

- 新增 `src/store/factionDetailsSelectors.js`：
  - `makeSelectFactionDetailsViewModel()`
  - `selectFactionDetailsViewModel`
  - `areFactionDetailsViewModelsEqual`
- `useFactionDetailsViewModel` 改为只订阅一个 faction details view model selector，再按当前语言格式化 label、chip 和 commander 展示文案。
- faction tab 不再通过多个 selector 分别读取完整 faction、controlled territories、faction stats 和 room AI config。
- selector 输入收敛到 displayed HUD game 的 `factions` / `territories`、当前 factionId 和 room commander 配置；simulation/log/worldEvents/AI 噪音不会改变签名。
- 势力详情支持 history viewingTurn 下的历史快照展示，与当前 `InfoPanel` 的 faction 下拉数据源保持一致。

## 本轮验证记录：FactionDetails snapshot

- `node --experimental-specifier-resolution=node --test tests/store/factionDetailsSelectors.test.js`：通过，5 项通过。
- `node --experimental-specifier-resolution=node --test tests/store/hudSnapshotSelectors.test.js tests/store/playerActionPanelSelectors.test.js`：通过，10 项通过。
- `npm run lint`：通过。
- `npm test`：通过，137 项测试通过。
- `npm run build`：通过。
- `npm run playwright:smoke`：通过。
- faction tab 浏览器专项 smoke：通过，能进入本地游戏并渲染 `Factions` tab、`High Command` 和 controlled territories 列表。

## 后续建议：下一刀

- 拆 `TimelineScrubber` / `HistoryChart` 的历史数据入口，让实时制默认无完整快照时提供轻量提示，避免 chart tab 打开后误读旧回合制数据结构。
- 为 `hudSnapshotSelectors` 和 `factionDetailsSelectors` 继续引入更细粒度的增量缓存，降低大型 territory 集合在相关引用变化时的重算成本。

## 本轮继续推进范围：History snapshot UI 解耦

- `InfoPanel` 不再常驻订阅完整 `history.snapshots`，chart tab 未打开时不读取旧完整快照数组。
- 新增 history UI 专用 selector：
  - `selectTimelineViewModel`：只暴露 slider 所需的 turn labels、viewingTurn、maxTurnIndex。
  - `selectHistoryChartViewModel`：只在 chart tab 子树中把快照转换为 chart-friendly 摘要序列。
- `TimelineScrubber` 不再读取完整 snapshot 对象，只消费最小 timeline view model。
- `HistoryChart` 不再接收完整 snapshots prop，由 lazy 子组件内部订阅 chart view model。
- 本轮不恢复实时制完整 history snapshots，不改变 historySlice 上限策略，不改变图表 UI 指标含义。

## 本轮实现结果：History snapshot UI 解耦

- 新增 `src/store/historyUiSelectors.js`：
  - `selectTimelineViewModel`
  - `selectHistoryChartViewModel`
  - `areTimelineViewModelsEqual`
  - `areHistoryChartViewModelsEqual`
- `InfoPanel` 移除常驻 `selectHistory` 订阅，chart tab 未打开时不再把完整 snapshots 数组挂到右侧面板。
- `TimelineScrubber` 改为消费 timeline view model，只读取 `turnNumbers`、`viewingTurn`、`sliderValue` 和 `maxTurnIndex`。
- `HistoryChart` 改为 lazy 子树内部订阅 chart view model，并直接消费预计算的 `datasetsByMetric`。
- history UI selector 签名忽略旧完整快照中的 `log`、`worldEvents`、`aiStates`、`simulationTimeMs` 等图表/滑块无关字段。

## 本轮验证记录：History snapshot UI 解耦

- `node --experimental-specifier-resolution=node --test tests/store/historyUiSelectors.test.js`：通过，5 项通过。
- `node --experimental-specifier-resolution=node --test tests/store/hudSnapshotSelectors.test.js tests/store/factionDetailsSelectors.test.js`：通过，11 项通过。
- `npm run lint`：通过。
- `npm test`：通过，142 项测试通过。
- `npm run build`：通过。
- `npm run playwright:smoke`：通过。第一次与 `npm run build` 并行时 5174 dev server 曾因 `.next/server/pages/index.js` 短暂缺失返回 500，服务恢复 200 后单独重跑通过。
- chart tab 浏览器专项 smoke：通过，实时制默认无完整历史快照时显示 `Not enough history to draw a chart yet.`。

## 后续建议：下一刀

- 继续做 snapshot selector 的增量缓存，优先针对 `historyUiSelectors` 的 chart 数据集和 `factionDetailsSelectors` 的 controlled territory 列表。
- 或推进交互期 LOD：拖动期间临时降低边界/中心点细节，松手后恢复高精度。

## 本轮继续推进范围：selector 增量缓存 + 交互期 LOD

### selector 增量缓存

- `historyUiSelectors` 增加模块级增量缓存：
  - timeline view model 在 turnNumbers/viewingTurn 签名不变时复用上一次对象。
  - chart view model 在 labels/faction/metric 数据签名不变时复用上一次对象。
  - 旧完整快照中的 `log`、`worldEvents`、`aiStates`、`simulationTimeMs` 等噪音字段不应触发新对象。
- `factionDetailsSelectors` 增加每个 factionId 的轻量缓存：
  - controlled territory 展示签名不变时复用列表对象。
  - faction details 签名不变时复用 view model 对象。
- 本轮不引入新的状态管理库，不把缓存写入 Redux state。

### 交互期 LOD

- 拖动/双指缩放期间进入地图低成本渲染档：
  - 降低中心点图层不透明度与点尺寸。
  - 降低首都 marker / gameplay icon 可见强度。
  - 暂停 action pulse，仅保留必要路径反馈。
  - 暴露 `interactionLod` 到 `render_map_to_text`，用于 Playwright 探针验证。
- 松手/结束交互后恢复正常渲染质量。
- 本轮不牺牲静止状态高精度边界，不改变 picking 精度和地块选择行为。

## 本轮验收标准：selector 增量缓存 + 交互期 LOD

- selector 单元测试能证明噪音字段变化时复用同一个 view model 对象。
- 展示字段变化时 selector 仍生成新 view model，并保持 UI 数据正确。
- 拖动期间 `render_map_to_text` 能报告低成本 `interactionLod`，松手后恢复 normal。
- `npm test`、`npm run build`、`npm run playwright:smoke` 通过。

## 本轮实现结果：selector 增量缓存 + 交互期 LOD

- `historyUiSelectors` 增加模块级增量缓存：
  - timeline 在 turnNumbers/viewingTurn 签名不变时复用 view model。
  - chart 在 labels/faction/metric 数据签名不变时复用 view model。
- `factionDetailsSelectors` 增加 factionId 级缓存：
  - controlled territories 展示签名不变时复用列表对象。
  - faction details 完整展示签名不变时复用 view model 对象。
- `GpuGlobeMap` 增加 `interactionLod`：
  - 拖动/双指缩放期间为 `reduced`，结束后恢复 `normal`。
  - `reduced` 期间边界选择偏向低成本 LOD，中心点、首都 marker、gameplay icon 降低强度。
  - `reduced` 期间暂停 action pulse。
  - `render_map_to_text` 暴露 `interactionLod` 和 `rendersActionPulse`。
- `playwright-map-visual-smoke` 增加拖动中 `interactionLod === reduced`、松手后 `normal` 的断言，并扩展 hover/空白点击采样点以降低国家聚焦范围下的误判。

## 本轮验证记录：selector 增量缓存 + 交互期 LOD

- `node --experimental-specifier-resolution=node --test tests/store/historyUiSelectors.test.js tests/store/factionDetailsSelectors.test.js`：通过，10 项通过。
- `npm run lint`：通过。
- `npm test`：通过，142 项测试通过。
- `npm run build`：通过。
- `npm run playwright:smoke`：通过。
- `npm run playwright:map`：通过，验证拖动中 reduced LOD 和松手后 normal LOD。
- `npm run playwright:action`：通过。

## 后续建议：下一刀

- 继续把增量缓存扩展到 `playerActionPanelSelectors` 的 territory/options 分段缓存。
- 对 world-globe 模式补单独 drag LOD 探针，采集 `mapRenderCount`、`interactionLod`、`rotationDrivenByRendererRef` 和拖动后的视觉变化。
- 后续如需更进一步，可在 `reduced` 期间临时隐藏非关键 gameplay icon，而不只是降低透明度。

## 本轮继续推进范围：PlayerActionPanel 分段缓存 + World Globe LOD 探针

### PlayerActionPanel 分段缓存

- `playerActionPanelSelectors` 增加模块级分段缓存：
  - factions 快照按 faction 展示/可操作字段签名复用。
  - scoped territories 快照按 mapDisplay scope 和 territory 可操作字段签名复用。
  - player/enemy territory options 按 activeFactionId + territory 签名复用。
  - other faction options 按 activeFactionId + faction option 签名复用。
  - operation running/queued 计数按 activeFactionId + operation 状态签名复用。
  - player feedback 摘要按反馈签名复用。
  - 顶层 command view model 签名不变时复用对象。
- 本轮不改变 `PlayerActionPanel` UI，不改变玩家操作校验规则。

### World Globe LOD 探针

- 新增 world-globe 专项 Playwright 探针：
  - 默认 WORLD 地图开局。
  - 拖动过程中断言 `interactionLod=reduced`、`rendersActionPulse=false`。
  - 松手后断言 `interactionLod=normal`、`rotationDrivenByRendererRef=true`。
  - 记录 `mapRenderCount`、rotation delta、drag visual delta。
- 将探针挂到 `package.json`，方便后续稳定运行。

## 本轮验收标准：PlayerActionPanel 分段缓存 + World Globe LOD 探针

- player action selector 的噪音字段变化复用同一个 view model 对象。
- 非玩家可操作字段变化不导致 territory/options 分段重建。
- 玩家 AP、军力、草案、反馈、队列计数变化仍生成新 view model。
- world-globe drag LOD 探针通过。
- `npm test`、`npm run build`、主 smoke 和地图/action smoke 继续通过。

## 本轮继续推进范围

- 将 `LiveGameMap` 里的地图签名与 displayed game 选择逻辑抽到 `renderSnapshotSelectors`。
- 为 render snapshot selector 补单元测试，覆盖：
  - 实时 tick 中的 `simulationTimeMs`、AI 状态、事件日志变化不会改变地图签名。
  - 地图模式、地块视觉字段、选中地块相关 operation 会改变地图签名。
  - history viewingTurn 能正确切换到历史快照地图数据。
- 本轮仍不改变渲染视觉、不调整数值、不引入新的状态管理库。

## 本轮实现结果

- 新增 `src/store/renderSnapshotSelectors.js`：
  - `selectDisplayedGameMapViewModel(state)`
  - `areGameMapViewModelsEqual(left, right)`
  - `buildGameMapViewSignature(game, mapMode, selectedTerritoryId)`
- `GameView` 移除组件内地图签名 helpers，`LiveGameMap` 改为消费 selector 模块。
- 新增 `tests/store/renderSnapshotSelectors.test.js`，覆盖 selector 对实时 HUD 噪音字段的忽略、对地图视觉字段的敏感、选中地块相关 operation 签名和 history viewingTurn。

## 本轮验证记录

- `node --experimental-specifier-resolution=node --test tests/store/renderSnapshotSelectors.test.js`：通过。
- `npm run lint`：通过。
- `npm test`：通过，122 项测试通过。
- `npm run build`：通过。
- `npm run playwright:smoke`：通过。
- `npm run playwright:map`：通过。
- `npm run playwright:action`：通过。
- renderSnapshot 专项探针：实时 idle 2.4 秒 `mapRenderCount` delta 为 0，世界球体拖动期间 delta 为 2，松手后总 delta 为 6。
- 视觉复核：查看 `.codex/action-animation-mid.png`，地图、HUD、玩家指令提交反馈和动作图标仍可见。

## 本轮继续推进范围：HUD snapshot 第一刀

- 新增 `hudSnapshotSelectors`，先覆盖 `GameView` shell 和左侧事件日志。
- `GameView` 不再直接订阅完整 `gameData`，改为消费轻量 shell view model：
  - turnNumber
  - phase
  - gameStatus
  - thinkingAiCount
  - activeOperationCount
  - winner
  - activeCrisis
- `EventLogPanel` 不再由 `GameView` 传入完整 displayedData 派生值，改为由独立 `LiveEventLogPanel` 订阅事件日志快照。
- 本轮暂不拆 `InfoPanel` 内部存档、玩家面板和 faction 详情，避免一次性扩大风险；下一轮再处理右侧 HUD。

## 本轮继续推进范围：InfoPanel snapshot 第一刀

- 在 `hudSnapshotSelectors` 中补充 `InfoPanel` 只读展示快照，覆盖：
  - gameStatus / simulationDay / hasHumanPlayer
  - faction name/color/isHuman 最小快照
  - AI 状态列表
  - 最新 AI 决策解释摘要
  - active operation 摘要
  - hotspot 列表摘要
  - world event 列表摘要
- `InfoPanel` 不再直接订阅完整 `gameData` 和 `selectHasHumanPlayer`。
- 暂时保留 `PlayerActionPanel`、`FactionDetails`、`TimelineScrubber` 的内部订阅方式，本轮只降低右侧 HUD 默认 global tab 的重渲染压力。
- 签名需要忽略 territory、simulationTimeMs 同一天内变化、日志噪音等不会改变右侧面板展示的字段。

## 本轮实现结果：HUD / InfoPanel snapshot

- 新增 `src/store/hudSnapshotSelectors.js`：
  - `selectGameShellViewModel`
  - `selectEventLogViewModel`
  - `selectInfoPanelViewModel`
  - 对应 equality helpers
- `GameView` 改为消费 shell view model，不再直接订阅完整 `gameData`。
- 左侧 `EventLogPanel` 改为 `LiveEventLogPanel` 独立订阅事件日志快照。
- 右侧 `InfoPanel` 默认 global tab 改为消费最小展示快照，不再直接使用 `selectGameData` / `selectHasHumanPlayer`。
- `InfoPanel` 仍保留存档/退出时从 `store.getState()` 获取完整状态，避免性能优化影响存档完整性。
- 新增 `tests/store/hudSnapshotSelectors.test.js`，覆盖：
  - shell 快照忽略地图和日志噪音。
  - event log 快照忽略 AI/simulation 噪音。
  - info panel 快照忽略地块变化、同一天 simulationTimeMs 和日志噪音。
  - info panel 快照跟随 operation、AI 决策、human 控制标记和 simulationDay 变化。
  - history viewingTurn 能切换 HUD 数据来源。

## 本轮验证记录：HUD / InfoPanel snapshot

- `node --experimental-specifier-resolution=node --test tests/store/hudSnapshotSelectors.test.js`：通过，6 项通过。
- `npm run lint`：通过。
- `npm test`：通过，128 项测试通过。
- `npm run build`：通过。
- `npm run playwright:smoke`：通过。
- `npm run playwright:map`：通过，`iconAnchorDelta=0`。
- `npm run playwright:action`：通过。
- 世界球体拖动专项探针：通过，实时 idle 2.4 秒 `mapRenderCount` delta 为 0，40-step 拖动后 delta 为 3，`rotationDrivenByRendererRef=true`。
- 视觉复核：已查看 `.codex/action-animation-mid.png`，地图、HUD、玩家指令面板和提交反馈仍正常可见。

## 本轮继续推进范围：PlayerActionPanel snapshot

- 新增玩家指挥面板专用 selector，优先处理 command tab 打开后的热路径：
  - live game only，不跟随 history snapshot。
  - active human faction 最小快照。
  - 当前地图范围内的 territory 最小快照。
  - player/enemy territory options。
  - other factions options。
  - 当前玩家 running/queued operation 计数。
  - selectedTerritory 与 playerActionDraft。
  - playerOperationFeedback。
- `PlayerActionPanel` 不再直接订阅完整 `state.game.game` 和 `selectPrimaryHumanFaction`。
- 本轮不改变玩家操作规则；UI 仍只生成 proposal，最终仍由 `submitPlayerOperations` 和 `AdmissionController` 校验。
- 本轮先降低 command tab 的 React 重渲染压力，`FactionDetails` / `TimelineScrubber` 后续继续拆。

## 本轮实现结果：PlayerActionPanel snapshot

- 新增 `src/store/playerActionPanelSelectors.js`：
  - `selectPlayerActionPanelViewModel`
  - `arePlayerActionPanelViewModelsEqual`
- `PlayerActionPanel` 改为消费玩家指挥面板专用 live view model，不再直接使用完整 `state.game.game`。
- 指挥面板 selector 会按 `mapDisplayTerritoryIds` 裁剪 territory options，避免国家聚焦地图下 command tab 扫描和展示战区外地块。
- 玩家操作的本地 UI 预校验只读取最小 `territories` 上下文；最终准入仍由 `submitPlayerOperations` / engine 执行。
- 新增 `tests/store/playerActionPanelSelectors.test.js`，覆盖：
  - 忽略 simulation/log/AI/worldEvents 噪音。
  - 国家聚焦范围裁剪。
  - 玩家 running/queued operation 计数。
  - AP、军力、playerActionDraft 等可操作字段变化。
  - 纯 AI 局不暴露可控阵营。

## 本轮验证记录：PlayerActionPanel snapshot

- `node --experimental-specifier-resolution=node --test tests/store/playerActionPanelSelectors.test.js`：通过，4 项通过。
- `npm run lint`：通过。
- `npm test`：通过，132 项测试通过。
- `npm run build`：通过。
- `npm run playwright:smoke`：通过，玩家 command tab 提交 operation 主路径通过。
- `npm run playwright:map`：通过，`iconAnchorDelta=0`。
- `npm run playwright:action`：通过。
- 世界球体拖动专项探针：通过，实时 idle 2.4 秒 `mapRenderCount` delta 为 0，40-step 拖动后 delta 为 6，`rotationDrivenByRendererRef=true`。
- 视觉复核：已查看 `.codex/action-animation-mid.png`，玩家指挥面板、地图、HUD 和提交反馈仍正常可见。

## 本轮实现结果：PlayerActionPanel 分段缓存 + World Globe LOD 探针

- `playerActionPanelSelectors` 增加模块级分段缓存：
  - factions 快照按 faction 可展示/可操作字段签名复用。
  - scoped territories 快照按地图显示范围与 territory 可操作字段签名复用。
  - player/enemy territory options 按 `activeFactionId + territory` 展示签名复用。
  - other faction options 按 `activeFactionId + faction option` 签名复用。
  - 玩家 running/queued operation 计数按 `activeFactionId + operation status` 签名复用。
  - player operation feedback 摘要按反馈签名复用。
  - 顶层 command view model 在整体签名不变时直接复用同一对象。
- `tests/store/playerActionPanelSelectors.test.js` 扩展缓存边界断言：
  - simulation/log/AI/worldEvents 噪音变化复用同一个 view model 对象。
  - 玩家 AP、玩家地块军力、playerActionDraft 变化仍正确生成新 view model。
  - draft/AP 变化复用未变化的 territory/options 分段。
  - 非面板展示的 AI faction AP 和无关 territory 字段变化不会让 command tab view model 重建。
- 新增 `scripts/playwright-world-globe-lod-smoke.mjs`：
  - 默认 WORLD 地图开局。
  - 拖动中验证 `interactionLod=reduced`、`rendersActionPulse=false`、`rotationDrivenByRendererRef=true`。
  - 松手后验证 `interactionLod=normal`，并采集 `mapRenderCount`、rotation delta 与 canvas visual delta。
- `package.json` 新增 `npm run playwright:world-lod`。

## 本轮验证记录：PlayerActionPanel 分段缓存 + World Globe LOD 探针

- `node --experimental-specifier-resolution=node --test tests/store/playerActionPanelSelectors.test.js`：通过，5 项通过。
- `npm run playwright:world-lod`：通过，WORLD 拖动 `mapRenderCount` 从 3 到 13，拖动中 delta=6，总 delta=10，`rotationDiff=273.02`，`dragDiff=0.0300`。
- `npm run lint`：通过。
- `npm test`：通过，143 项测试通过。
- `npm run playwright:action`：通过，玩家实时 operation 提交与完成主路径正常。
- `npm run build`：通过。
- `npm run playwright:smoke`：通过，Canvas count=1。
- `npm run playwright:map`：通过，国家聚焦地图拖动 LOD、zoom、screen icon 锚点对齐正常，`iconAnchorDelta=0`。
- 环境说明：5174 端口已有旧 Node 进程且首页返回 500，本轮 Playwright 验证使用临时 5175 dev server，验证结束后已停止该临时进程。

## 后续建议：下一刀

- 继续把 command tab 的 action catalog / 表单草案派生逻辑拆成更细 selector，减少 action 类型切换时的局部重算。
- world-globe 的 reduced LOD 已有专项探针兜底，下一步可评估拖动中临时隐藏非关键 gameplay icon 或进一步降低边界材质开销。

## 本轮继续推进范围：多 AI 并行思考

### 背景

- 当前实时制 AI 调度仍保留旧式串行约束：
  - `RealtimeSimulationEngine` 默认 `maxConcurrentAiThinking=1`。
  - `_updateAiEligibility` 每次只把一个 AI faction 标记为 `ready`。
  - `GameLoopController` 每次只取第一个 ready AI 调用 `processAiDecision`。
- 一局游戏里如果存在多个 AI，思考应并行触发；各 faction 的 LLM 调用、fallback 决策和 in-flight 状态应互不干扰。

### 目标

- 同一 tick 中多个满足条件的 AI faction 可以同时进入 `ready`。
- `GameLoopController` 会调度全部 ready AI，而不是只调度第一个。
- `AIServiceController` 保留按 faction 的 in-flight 防重入，并增加状态写入队列，确保并行思考完成后的 Redux state 更新按顺序应用，不互相覆盖。
- 保持 operation admission、资源扣减、队列上限仍以提交时的最新状态为准。

### 风险

- 并行 LLM 返回顺序不稳定，必须避免后返回的旧 state 覆盖先返回的 operation/job。
- 同时启动多个 LLM 可能增加 API 并发压力；本轮先实现游戏内并行语义，后续如需可增加显式并发上限配置。

### 验收标准

- 单元测试证明多个 AI 在同一模拟推进后都可进入 `ready`。
- 设置显式并发上限时仍可限制 ready AI 数量。
- `GameLoopController` 对多个 ready AI 会逐个调用 `processAiDecision`。
- `npm test`、`npm run build` 通过。

## 本轮实现结果：多 AI 并行思考

- `RealtimeSimulationEngine` 默认取消全局 `maxConcurrentAiThinking=1` 串行限制。
- `_updateAiEligibility` 改为在同一 tick 内批量放行所有符合条件的非玩家 AI；旧默认值 `maxConcurrentAiThinking=1` 会迁移为并行模式，如果后续显式设置大于 1 的数字，则仍按该上限截断 ready 数量。
- 新增 `src/services/aiScheduler.js`，集中提供 `selectReadyAiFactionIds(gameData)`。
- `GameLoopController` 改为调度所有 ready AI faction，而不是只取第一个 ready AI。
- `AIServiceController` 保留 `inFlightFactionIds` 按 faction 防重复启动，并新增 `stateDispatchQueue`：
  - 多个 AI 的 LLM / fallback 思考可以并行进行。
  - `markAiThinking`、`submitAiDecision`、`markAiFailure` 等 Redux state 写入按队列顺序应用，避免并行返回时互相覆盖 game state。
- 新增 `tests/services/gameLoopController.test.js`，覆盖多个 ready AI 的调度选择。
- 扩展 `tests/game/realtimeSimulationEngine.test.js`，覆盖多 AI 同 tick ready 和显式并发上限。

## 本轮验证记录：多 AI 并行思考

- `node --experimental-specifier-resolution=node --test tests/game/realtimeSimulationEngine.test.js tests/services/gameLoopController.test.js`：通过，18 项通过。
- `npm run lint`：通过。
- `npm test`：通过，146 项测试通过。
- `npm run build`：通过。

## 本轮继续推进范围：地图边界复用、军事视图卡顿与图标按钮白屏

### 背景

- 地图几何当前可能按每个区块 ring 生成边界线；当区块 A 和区块 B 邻接时，共享边界会被两侧重复渲染，尤其在世界球体和军事部署视图下会放大 draw / buffer 成本。
- 用户反馈“军事部署视图非常卡”，需要优先确认 military map mode 下图标、中心点、边界和 action effect 的渲染负载。
- 用户反馈“图标按钮点击白屏”，需要用浏览器复现并定位具体按钮/异常，避免继续引入会触发 React runtime 崩溃的 UI 交互。

### 目标

- 整理地图边界数据，在构建几何时复用或去重共享边界线，避免邻接区块重复绘制同一段边界。
- 降低军事部署视图的首次切换和持续渲染成本，优先从 boundary geometry、gameplay icon 数量、材质强度和 selector 签名热路径入手。
- 修复图标按钮点击白屏，至少覆盖地图视图 icon buttons、zoom icon buttons 和常用 HUD icon 交互。

### 范围

- 本轮不降低静止状态地图边界精度；如果采用边界去重，需要保持国家聚焦、世界球体、hover/click picking 与现有测试一致。
- 本轮不改变军事视图的语义，只降低渲染与交互成本。
- 白屏修复以实际复现的异常为准，不做无依据的大范围 UI 重写。

### 验收标准

- 单元测试覆盖共享边界去重，证明重复的反向边界段只生成一次渲染线段。
- `npm run playwright:map` 覆盖地图 icon button / zoom button 交互不白屏。
- 军事视图切换后 canvas 非空，`render_map_to_text` 可读，且没有浏览器 console error。
- `npm run lint`、`npm test`、`npm run build` 通过。

## 本轮实现结果：军事视图加载修复与共享边界复用

- 复现结论：
  - 干净新局的 WORLD 地图、国家聚焦地图和右侧指挥面板均未复现直接白屏。
  - 仍发现旧 `selectTerritoryVisuals` 军事分支对 `territory.army` 缺少空值保护；旧存档、脏数据或回放快照缺字段时会在切 `MILITARY` 后抛出 React runtime error，表现为军事视图无法加载。
- 修复内容：
  - `selectTerritoryVisuals` 的 `MILITARY` 分支改为容错读取 `army.regulars / army.militia`。
  - `buildGpuGlobeGeometry` 增加无向边界段去重：相邻区块共享边界只写入一次 boundary line segment。
  - 已重建 `public/data/geometry` 边界缓存，让实际地图加载使用去重后的边界数据。
  - 扩展 `scripts/playwright-map-visual-smoke.mjs`，加入国家聚焦地图切换 `MILITARY` 后 canvas 非空、screen-space icons 不丢失的回归探针。
- 边界缓存结果：
  - high boundary vertices：765480，去重段 44967。
  - medium boundary vertices：311498，去重段 7250。
  - low boundary vertices：120036，去重段 1962。

## 本轮验证记录：军事视图加载修复与共享边界复用

- `node --experimental-specifier-resolution=node --test tests/store/selectors.test.js tests/three/globeGeometry.test.js tests/three/globeGameplayLayers.test.js`：通过，23 项通过。
- `npm run map:geometry`：通过，已重建 geometry cache。
- `BASE_URL=http://127.0.0.1:5175 npm run playwright:map`：通过，军事视图回归探针、zoom、拖动 LOD 与 icon anchor 对齐均正常。
- WORLD 军事视图专项浏览器验证：通过，`renderMode=world-globe`，军事视图 canvas `brightRatio=0.3003`、`chromaRatio=0.1385`，无 console error。
- `npm run lint`：通过。
- `npm test`：通过，149 项测试通过。
- `npm run build`：通过。
- 环境说明：本轮使用临时 5175 dev server 验证，验证后已停止；5174 端口为既有进程，未处理。

## 遗留问题与后续建议

- 本轮没有在干净新局稳定复现“点击图标按钮白屏”，但已补上旧存档/脏数据最可能触发的军事视图崩溃防线和浏览器回归探针。
- 后续如仍出现白屏，建议让 `render_map_to_text` 暴露当前 `mapMode`、boundary LOD key 与 gameplay icon count，方便在用户局面里直接定位是哪一层失效。

## 本轮继续推进范围：军事视图切换与 world-globe 拖动深度排查

### 背景

- 用户反馈军事视图点击后仍会卡很久，说明上轮修复的空值崩溃防线没有覆盖主性能瓶颈。
- 用户反馈切换后拖动地球也很卡，问题可能同时存在于：
  - `mapMode` 切换触发的大规模 React/Redux 签名重算。
  - `writeFillColorBuffer` 对全量三角面颜色的同步写入。
  - world-globe 拖动期间仍绘制高负载 fill / center / icon / action 图层。
  - 拖动事件触发 React state 更新或过多 invalidate。

### 目标

- 用浏览器打点和源码路径排查，明确军事视图切换卡顿的主耗时来源。
- 降低 `MILITARY` 切换主线程阻塞，保持地图响应，避免一次性全量 buffer 写入造成长时间卡死。
- 降低 world-globe 拖动期间渲染负载，拖动中优先保证响应性，松手后恢复完整细节。

### 范围

- 本轮不改变军事视图数值语义和地图颜色规则。
- 本轮允许在拖动期间使用 reduced LOD 隐藏或降采样非关键图层，但必须在松手后恢复。
- 本轮优先修 bug 和卡顿，不重做地图视觉风格。

### 验收标准

- 浏览器专项脚本能输出军事视图切换耗时、拖动期间 `interactionLod`、地图渲染计数和 canvas 非空指标。
- `MILITARY` 切换后没有 console error，且 `render_map_to_text` 能暴露关键诊断字段。
- WORLD 地图拖动时 reduced LOD 生效，拖动响应明显改善，松手恢复 normal。
- `npm run lint`、`npm test`、`npm run build` 通过。

## 本轮实现结果：军事视图切换与 world-globe 拖动深度排查

- 排查证据：
  - 修复前专项打点显示：点击 `MILITARY` 到按钮 pressed 约 11135ms，最长 longtask 约 8768ms。
  - 修复前 WORLD 军事视图拖动 80 步约 68541ms，期间持续出现 700-850ms 级 longtask。
  - 主因不是按钮本身，而是：
    - `writeFillColorBuffer` 对 1284170 个 fill triangles 逐个重新计算 territory 颜色规则。
    - 拖动 reduced LOD 只降低了 boundary，仍每帧绘制完整 fill mesh、center points、capital markers、GPU gameplay icons 和 action effects。
- 修复内容：
  - `writeFillColorBuffer` 改为每个 territory 只计算一次颜色，再铺写到三角面 buffer，避免 128 万次重复执行 `resolveTerritoryColor/buildMapViewMetric`。
  - WORLD 拖动 reduced LOD 期间隐藏重图层：fill mesh、center points、capital markers、GPU gameplay icons、typed action effects；保留 globe body 和 low boundary LOD。
  - WORLD 地图模式切换增加短暂 transition LOD，先给按钮和地图低负载响应，再恢复完整军事填色。
  - `render_map_to_text` 增加诊断字段：`mapMode`、`mapModeTransitionLodActive`、`rendersFillMesh`、`rendersCenterPoints`、`rendersCapitalMarkers`、`boundaryLodKey`、`boundaryVertexCount`、`fillTriangleCount`。
  - 新增 `scripts/playwright-military-performance-smoke.mjs` 和 `npm run playwright:military-perf`，固化军事视图性能回归探针。
  - `scripts/playwright-world-globe-lod-smoke.mjs` 增加 reduced LOD 期间重图层关闭、`boundaryLodKey=low`、松手恢复完整图层的断言。
- 修复后指标：
  - 军事视图按钮响应：约 958ms。
  - 军事视图切换最长 longtask：约 916ms。
  - 军事视图 WORLD 拖动 48 步：约 3415ms。
  - 拖动期间 p95 RAF gap：约 67ms。
  - 拖动期间诊断为 `boundaryLodKey=low`、`rendersFillMesh=false`、`rendersGpuGameplayIcons=false`。

## 本轮验证记录：军事视图切换与 world-globe 拖动深度排查

- `node --experimental-specifier-resolution=node --test tests/three/globeFillPreprocess.test.js tests/three/globeGeometry.test.js tests/store/selectors.test.js`：通过，12 项通过。
- `BASE_URL=http://127.0.0.1:5175 npm run playwright:world-lod`：通过。
- `BASE_URL=http://127.0.0.1:5175 npm run playwright:map`：通过。
- `BASE_URL=http://127.0.0.1:5175 npm run playwright:military-perf`：通过，`pressedMs=958`、`switchLongest=916ms`、`dragMs=3415`、`dragP95Gap=67ms`。
- `npm run lint`：通过。
- `npm test`：通过，149 项测试通过。
- `npm run build`：通过。
- 环境说明：本轮使用临时 5175 dev server，验证后已停止；既有 5174 进程未改动。

## 遗留问题与后续建议：军事视图性能

- 当前 full-detail 恢复仍需要绘制 1284170 个 fill triangles，在低端 GPU 或软件渲染环境下仍可能有一次接近 1 秒的重绘。
- 后续若还要继续压低完整军事视图成本，建议新增 fill geometry LOD 或改为 territory-id attribute + shader/texture 查色，避免每个顶点持有完整 color attribute。

## 本轮继续推进范围：FPS 性能诊断按钮

### 背景

- 当前性能排查依赖 Playwright 专项脚本和 `render_map_to_text`，玩家在真实游玩中缺少一键可见的帧率指标。
- 需要在游戏内增加一个轻量 FPS 显示按钮，便于现场观察军事视图、拖动地球和复杂局面下的帧率变化。

### 目标

- 在地图 HUD 上增加 FPS/性能诊断按钮，默认关闭。
- 开启后显示一个小型浮层，展示 FPS、frame gap、long task、地图模式、LOD 和关键图层状态。
- 诊断逻辑只在开启时运行，不写 Redux，不影响正常游戏热路径。

### 范围

- 本轮只做前端本地性能探测，不上传数据、不接入外部监控。
- FPS 统计以浏览器 `requestAnimationFrame` 和 Long Task observer 为准，作为本地诊断指标，不作为严格 benchmark。

### 验收标准

- 点击 FPS 按钮可以显示/隐藏性能浮层。
- 浮层能显示 FPS、frame gap 和当前地图 LOD/模式。
- `render_map_to_text` 或 Playwright 能验证 FPS overlay 开关状态。
- `npm run lint`、相关 Playwright smoke、`npm run build` 通过。

## 本轮实现结果：FPS 性能诊断按钮

- 在地图缩放 HUD 中新增 FPS 性能探针按钮，默认关闭，点击后显示/隐藏诊断浮层。
- 浮层只在开启后运行本地 `requestAnimationFrame` 采样和 Long Task observer，不写 Redux，也不进入全局状态热路径。
- 浮层展示 FPS、平均/最大 frame gap、long task 次数/最长耗时、当前 `mapMode`、`interactionLod`、边界 LOD、fill triangle 数和关键图层开关状态。
- `render_map_to_text` 增加 `performanceOverlayVisible`，便于 Playwright 和真实局面调试确认 FPS 浮层开关状态。
- `scripts/playwright-military-performance-smoke.mjs` 已覆盖 FPS 按钮开关、浮层关键文本和调试状态回写。

## 本轮验证记录：FPS 性能诊断按钮

- `npm run lint`：通过。
- `BASE_URL=http://127.0.0.1:5175 npm run playwright:military-perf`：通过，FPS 浮层开关通过，军事视图性能探针仍通过，`pressedMs=127`、`switchLongest=911ms`、`dragMs=4295`、`dragP95Gap=67ms`。
- `npm run build`：通过。
- `npm test`：通过，149 项测试通过。
- 环境说明：本轮使用临时 5175 Next dev server 验证，验证后已停止。

## 遗留问题与后续建议：FPS 性能诊断

- 当前 FPS 是浏览器 RAF 采样值，不等同于 Three.js demand frameloop 的实际 draw call 次数，适合作为现场卡顿判断和 frame gap 观察。
- 后续若要继续做更细粒度 GPU 诊断，可补充 `renderer.info`、draw call、triangle count 和 GPU timer query，但需要避免诊断本身污染性能数据。

## 2026-06-02 世界视图 dense fill 降载与缩放拖动灵敏度

### 背景

- 用户反馈：游戏地图依然很卡，并允许重做游戏地图；同时高缩放下鼠标拖动灵敏度过高，轻微拖动就会滑飞。
- 对比对象：常见 Three.js 地球 demo 通常是一个纹理球体、少量线框或低密度 marker；当前项目的 WORLD/MILITARY 视图在同一个 Three 场景里承载了政治填色、边界、指令特效和 Total War 沙盒实体层，负载不是同一量级。

### 本轮诊断

- 军事视图切换到 WORLD 后，debug state 显示：
  - `fillTriangleCount=1284170`
  - `boundaryVertexCount=363500`
  - `totalWarEntityCount=18708`
  - `rendersFillMesh=true`
  - `rendersGpuGameplayIcons=true`
  - `rendersTotalWarEntities=true`
- 专项拖动 smoke 修复前失败：最长 long task 约 `1009ms`，`maxRafGapMs=1133`，`p95RafGapMs=300`。
- 根因判断：卡顿不是 Three.js 本身慢，而是当前世界视图在远景下仍恢复并绘制百万级行政填充三角形和万级实体图层；拖动 reduced LOD 结束后 full-detail 图层恢复也会造成一次明显主线程阻塞。

### 本轮修复

- WORLD 默认远景不再渲染 dense fill mesh；只有进入国家聚焦视图，或相机距离小于等于 `WORLD_DENSE_FILL_CAMERA_DISTANCE_MAX=1.72` 时才启用完整填充层。
- reduced interaction LOD 和默认远景保持 no-fill world overview，保留球体、低/中密度边界与轻量图层，避免松手后立刻把百万级 fill mesh 装回世界远景。
- `render_map_to_text` 增加 `dragSensitivity`，方便 Playwright 和现场诊断确认缩放联动。
- 鼠标拖动灵敏度改为跟随缩放变化：
  - 缩放越高，`dragSensitivity` 越低。
  - 当前范围约为 `1.0 -> 0.22`，避免近景拖动一小段就大幅横移或旋转。

### 验收记录

- `npm run lint`：通过。
- `BASE_URL=http://127.0.0.1:5181/silicon-hegemony npm run playwright:military-perf`：通过，`pressedMs=227`、`switchLongest=322ms`、`dragMs=6545`、`dragP95Gap=283ms`、`dragLod=low/no-fill`。
- `BASE_URL=http://127.0.0.1:5181/silicon-hegemony npm run playwright:world-lod`：通过，拖动期间和拖动结束后均保持 world overview no-fill，并验证放大后 `dragSensitivity` 下降。
- `npm run build`：通过。

### 后续地图重做方向

- 允许重做后，建议把当前 R3F/React 混合地图逐步迁移为独立的 imperative Three.js runtime：React 只负责 HUD 与状态面板，地图 runtime 自己管理 scene、geometry、buffer 和 instance 更新。
- 世界远景使用政治/地形纹理、低密度边界和 instanced marker；国家近景或高缩放才加载/显示行政填充与高密度边界。
- 拾取从 CPU 面级查找逐步迁移到 color-id picking 或空间索引，避免鼠标交互碰到百万级几何热路径。
- Total War / WorldBox 沙盒实体层改为固定 BufferGeometry / InstancedMesh 原地更新，不让 React remount 万级 glyph。

## 2026-06-02 交互期 simulation tick 让帧与地图 snapshot 冻结

### 背景

- 上一轮 no-fill world overview 后，军事 WORLD 拖动仍偶发 `p95RafGapMs=250` 级帧间隔。
- 进一步 A/B：运行中拖动 p95 约 `217-233ms`，暂停游戏后拖动 p95 约 `83ms`。
- 结论：剩余大帧不是 Three.js 图层本身，而是实时 `advanceSimulation` 每 1 秒在主线程推进，和地图拖动争抢 frame budget。

### 本轮修复

- 地图 pointer drag / pinch 进入 reduced LOD 时，写入轻量浏览器旗标 `__siliconHegemonyMapInteractionActive`。
- `GameLoopController` 的固定 simulation tick 读取该旗标；地图交互中跳过本次 `advanceSimulation`，并重置 `lastTickRef`，避免松手后把交互期累计时间一次性补成大 tick。
- `GpuGlobeMap` 在 WORLD reduced interaction LOD 期间冻结 `renderData` snapshot，Canvas 和地图重型派生继续使用拖动前最后一份数据，松手后恢复最新世界状态。
- Total War / gameplay 大图层改为常驻 Three geometry，只切换 `visible`，避免拖动期间 unmount、松手后重新分配万级 typed array。

### 验收记录

- `npm run lint`：通过。
- `npm test -- tests/services/gameLoopController.test.js`：通过，2 项通过。
- `BASE_URL=http://127.0.0.1:5182/silicon-hegemony npm run playwright:military-perf`：通过，`pressedMs=93`、`switchLongest=251ms`、`dragMs=4655`、`dragP95Gap=83ms`、`dragLod=low/no-fill`。
- `BASE_URL=http://127.0.0.1:5182/silicon-hegemony npm run playwright:world-lod`：通过。
- `npm run build`：通过。

### 当前边界

- 交互期会让 simulation clock 暂停几秒，优先保障地图拖动手感；松手后 simulation 继续，不会补算一大段交互期间的 elapsed time。
- 这不是最终 runtime 重写；后续仍建议把地图完全迁移到 imperative Three runtime，并把 simulation 移到 worker 或分片执行，彻底避免主线程争抢。

## 2026-06-02 交互期边界 segment stride 抽样

### 背景

- simulation tick 让帧后，军事 WORLD 拖动已经从 `p95RafGapMs=250` 降到约 `83ms`。
- 继续检查 reduced LOD 期间仍绘制的内容，发现 `boundaryLodKey=low` 仍有 `182798` 个 boundary vertices。
- 对拖动来说，完整 low boundary 仍偏重；玩家拖动时更需要连续响应，松手后再恢复完整 low/medium 边界即可。

### 本轮修复

- `GpuGlobeMap` 新增 `INTERACTION_BOUNDARY_SEGMENT_STRIDE=5`。
- reduced WORLD interaction LOD 期间，不改变几何缓存、不降低普通视图质量，只对当前 lineSegments positions 做运行时 segment stride 抽样。
- `render_map_to_text` 增加：
  - `boundaryInteractionStride`
  - `renderedBoundaryVertexCount`
- `playwright:military-perf` 和 `playwright:world-lod` 增加断言：拖动期间真实渲染边界顶点数必须小于原始 low boundary 顶点数。

### 验收记录

- `npm run lint`：通过。
- `BASE_URL=http://127.0.0.1:5183/silicon-hegemony npm run playwright:military-perf`：通过，`pressedMs=97`、`switchLongest=304ms`、`dragMs=3594`、`dragP95Gap=50ms`、`boundaryVertices=36560/182798`。
- `BASE_URL=http://127.0.0.1:5183/silicon-hegemony npm run playwright:world-lod`：通过。

### 当前边界

- 拖动中边界会更稀疏，松手后恢复正常 LOD；这是交互期质量换响应速度。
- 后续若要进一步稳定到 60fps，应继续推进边界贴图化或完整 imperative Three runtime，减少 React/R3F demand frameloop 在拖动中的调度成本。

## 2026-06-02 日常 simulation tick 结构化克隆降载

### 背景

- 交互期让帧和边界抽样解决了拖动中的大帧，但不拖动时仍会每秒出现一次主线程尖峰。
- 真实 Natural Earth 全量地图 benchmark 显示，`advanceSimulation(state, 1000)` 在 `4561` 个地块、约 `18729` 个 Total War 实体下，修复前平均约 `241ms`。
- 拆分后根因集中在：
  - `structuredClone(currentState)` 约 `150-158ms`。
  - 每 tick `normalizeTotalWarSandboxState()` 重建沙盘索引约 `33ms`。
  - 无 Mission 时仍进入 Mission 推进器约 `34ms`。

### 本轮修复

- `totalWarSandboxSchema` 新增 `isTotalWarSandboxStateReady()`，旧存档/损坏结构继续 normalize，已规范化沙盘 tick 中直接复用索引。
- `RealtimeSimulationEngine.advanceSimulation()` 改为 tick 专用结构化克隆：
  - 无可推进 Mission 时不复制 `totalWarSandbox.entities/missions/occupation` 等军事实体大表。
  - 无 Mission 且无 legacy job 到期时共享只读 `territories`，只克隆会被本 tick 写入的 faction、realtime、civilian roots、jobs、events 等状态。
  - Mission/legacy job 可能改地块时仍克隆 territories 和军事实体索引，保持不可变状态边界。
- `advanceTotalWarSandboxMissions()` 无可推进 Mission 时早退，不重建 mission/entity 索引。
- `calculateFactionTotals()` 增加 `controlledTerritoryCount`；大地图 AI eligibility 优先用缓存计数判断 alive faction，小地图/测试图继续扫描，避免手工 mock 状态变旧。
- territory 派生扫描按需执行：只有地块可能变化或 world event 变化时刷新 totals、淘汰/胜利判断和 hotspots。

### 验收记录

- `npm test -- tests/game/realtimeSimulationEngine.test.js tests/game/totalWarSandboxMissionSystem.test.js tests/game/totalWarSandboxSchema.test.js tests/game/utils.test.js`：通过，69 项通过。
- `npm test -- tests/services/gameLoopController.test.js`：通过，2 项通过。
- 真实全量地图 tick benchmark：`4561` territories、`18835` entities、`240` civilianJobs、`0` missions，`avgMs=20`、`p50Ms=22`、`p95Ms=28`、`maxMs=29`。
- 对比修复前同口径：`avgMs=241`、`p50Ms=238`、`p95Ms=267`、`maxMs=267`。
- `npm run lint`：通过。
- `npm run build`：通过。
- `BASE_URL=http://127.0.0.1:5183/silicon-hegemony npm run playwright:military-perf`：通过，`pressedMs=147`、`switchLongest=125ms`、`dragMs=3157`、`dragP95Gap=50ms`、`boundaryVertices=36560/182798`。
- `BASE_URL=http://127.0.0.1:5183/silicon-hegemony npm run playwright:world-lod`：通过，`rotationDiff=96.23`、`dragDiff=0.0330`。
- `BASE_URL=http://127.0.0.1:5183/silicon-hegemony npm run playwright:smoke`：通过，`Canvas count: 1`。

### 当前边界

- 这轮显著降低日常 simulation tick 对地图帧的抢占，但 active Mission/legacy job 结算仍可能触发更重克隆；后续要完全平滑，应继续推进 worker 化或 tick 分片。
- `territories` 和军事实体索引在无变化 tick 中会被安全共享；调用方仍应把 Redux/game state 当不可变对象使用，不应在渲染层直接原地写入。

## 2026-06-02 active Mission tick 选择性克隆与索引降载

### 背景

- 日常 tick 降到 `avgMs=20` 后，继续压 active Mission 场景。
- 真实 Natural Earth 全量地图、`4561` territories、约 `18734` 个 Total War 实体、1 个长距离 MOVE Mission 的 benchmark 显示，修复前 `advanceSimulation(state, 1000)` 仍有 `avgMs=219`、`p50Ms=215`、`p95Ms=235`、`maxMs=262`。
- 根因：active Mission 会让 tick 专用克隆退回“复制全部军事实体索引 + territories + Mission 相关索引”的重路径；非战斗 MOVE 任务推进到一半时也会每 tick 重建实体索引。

### 本轮修复

- `RealtimeSimulationEngine` 在 active Mission tick 中只克隆本 tick 可能被 Mission 写入的实体：
  - 已分配到 Mission 的实体。
  - Mission metadata 中的目标实体。
  - 目标地块内可能被战斗影响的实体。
- active Mission 只克隆 source / target 相关 occupation 记录，不再整表复制 occupation。
- MOVE 等非攻坚任务不再为了“进度推进中”克隆全部 territories；只有任务完成且会改地块状态时才克隆 territories。
- `advanceTotalWarSandboxMissions()` 增加 Mission reindex 判定：
  - `ASSAULT_TERRITORY` 仍走安全重索引路径。
  - `PREPARING -> RUNNING` 不重建实体索引。
  - 非战斗任务只在完成并会产生地块/实体归属变化时重建索引。

### 验收记录

- `npm test -- tests/game/realtimeSimulationEngine.test.js tests/game/totalWarSandboxMissionSystem.test.js`：通过，41 项通过。
- `npm test -- tests/services/gameLoopController.test.js`：通过，2 项通过。
- 真实全量地图 active MOVE Mission benchmark：
  - 修复前：`avgMs=219`、`p50Ms=215`、`p95Ms=235`、`maxMs=262`。
  - 修复后：`avgMs=26`、`p50Ms=24`、`p95Ms=33`、`maxMs=34`。
- `npm run lint`：通过。
- `npm run build`：通过。
- `BASE_URL=http://127.0.0.1:5183/silicon-hegemony npm run playwright:military-perf`：通过，`pressedMs=129`、`switchLongest=99ms`、`dragMs=3096`、`dragP95Gap=50ms`、`boundaryVertices=36560/182798`。
- `BASE_URL=http://127.0.0.1:5183/silicon-hegemony npm run playwright:world-lod`：通过，`rotationDiff=96.23`、`dragDiff=0.0330`。
- `BASE_URL=http://127.0.0.1:5183/silicon-hegemony npm run playwright:smoke`：通过，`Canvas count: 1`。

### 当前边界

- ASSAULT 任务仍保留更保守的重索引策略，因为战斗可能造成阵亡、占领和实体归属变化；后续可按武器/伤害阶段继续细拆。
- legacy job 到期、建筑完成和占领结算仍可能触发 territories 克隆；长期方案仍是 worker 化、tick 分片或把结算切成多帧事务。

## 2026-06-02 renderer.info 地图诊断指标

### 背景

- 地图交互和 simulation tick 已明显降载，但后续完整 runtime 重写需要继续量化 Three.js 场景本身的 draw call、triangle 和 GPU resource 变化。
- 原 FPS 浮层只能看到 FPS、frame gap、long task 和业务图层开关，缺少 renderer 层的直接指标。

### 本轮修复

- `GpuGlobeMap` 新增 Canvas 内 renderer info sampler，从 `gl.info` 读取 draw calls、triangles、lines、points、geometries、textures 和 programs。
- FPS 浮层新增 `Draw/面数` 与 `GPU资源` 两行，仍然默认关闭，不增加常驻 HUD 遮挡。
- `render_map_to_text` 输出 `rendererInfo` 聚合对象，以及 `rendererDrawCalls`、`rendererTriangles`、`rendererGeometries` 等扁平字段，方便 Playwright 和现场复制诊断。
- `playwright:military-perf` 增加 overlay 文案与 renderer info 数值断言。

### 验收记录

- `npm run lint`：通过。
- `npm run build`：通过。
- `BASE_URL=http://127.0.0.1:5183/silicon-hegemony npm run playwright:military-perf`：通过，`pressedMs=131`、`switchLongest=108ms`、`dragMs=2867`、`dragP95Gap=67ms`、`rendererDrawCalls=3`、`rendererTriangles=24192`。
- `BASE_URL=http://127.0.0.1:5183/silicon-hegemony npm run playwright:world-lod`：通过，`rotationDiff=96.23`、`dragDiff=0.0330`。
- `BASE_URL=http://127.0.0.1:5183/silicon-hegemony npm run playwright:smoke`：通过，`Canvas count: 1`。
- in-app Browser 打开 `http://127.0.0.1:5183/silicon-hegemony`：通过，欢迎页可见，console 无 warning/error。

### 当前边界

- `renderer.info` 是当前帧/近帧 renderer 指标，不等于完整 GPU timer；它适合判断 draw call、triangle 和资源数量趋势。
- 分图层 draw call、instance count 和 GPU timer query 仍未接入；这些适合作为完整 imperative runtime 前后的 A/B 诊断项。

## 2026-06-02 WORLD 远景政治纹理 atlas

### 背景

- WORLD 默认远景关闭 dense fill mesh 后，地图拖动明显变稳，但球体本身主要是单色底图，政治归属阅读性不足。
- 完整行政填色 mesh 在默认远景成本太高；下一步应让远景更像流畅 Three.js 地球，用一张低成本纹理表达大势力色块，高精度行政面继续留给国家近景或高缩放。

### 本轮修复

- `GpuGlobeMap` 新增 `512x256` equirectangular polygon canvas atlas。
- atlas 优先按行政 polygon 绘制势力色块，缺失 polygon 的地块再回退到中心点绘制；颜色复用 `resolveTerritoryColor()`，因此会跟随政治/军事/补给/网络等 mapMode 和选中地块变化。
- WORLD 远景 sphere material 使用该 atlas 作为 `map`；dense fill mesh 仍保持 `rendersFillMesh=false`。
- `render_map_to_text` 新增：
  - `rendersWorldOverviewTexture`
  - `worldOverviewTextureStrategy`
  - `worldOverviewTexturePolygonTerritoryCount`
  - `worldOverviewTextureCentroidTerritoryCount`
  - `worldOverviewTextureTerritoryCount`
  - `worldOverviewTextureSize`
- `playwright:military-perf` 增加 WORLD 远景纹理断言，防止后续回退成空球或误开 dense fill。

### 验收记录

- `npm run lint`：通过。
- `BASE_URL=http://127.0.0.1:5183/silicon-hegemony npm run playwright:military-perf`：通过，`dragP95Gap=67ms`、`worldTexture=512x256/4561`、`rendererDrawCalls=3`、`rendererTriangles=24192`。
- `BASE_URL=http://127.0.0.1:5183/silicon-hegemony npm run playwright:world-lod`：通过，`rotationDiff=96.23`、`dragDiff=0.0087`。
- `BASE_URL=http://127.0.0.1:5183/silicon-hegemony npm run playwright:smoke`：通过，`Canvas count: 1`。
- `npm run build`：通过。
- 重启 dev server 后 `http://127.0.0.1:5183/silicon-hegemony` 返回 200。

### 当前边界

- 当前 atlas 是低分辨率 polygon 政治纹理；它解决默认远景可读性和性能，不替代高缩放/国家近景的高精度 fill。
- 后续可以把 atlas 升级为地形底纹、抗锯齿边界贴图或按国家/视域分块纹理。
