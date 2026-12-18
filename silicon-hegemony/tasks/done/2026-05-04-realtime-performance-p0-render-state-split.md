# 任务：实时制 P0 性能优化：状态增长治理与拖动渲染解耦

关联需求：

- `docs/requirements/2026-05-04-default-api-and-performance-diagnosis.md`
- `docs/requirements/2026-05-04-react-ui-three-render-performance-plan.md`

## 状态

- 状态：done（原阶段完成）
- 2026-12-17 复核：P0 快照与历史裁剪、HUD 订阅拆分、拖动解耦均已有实现和 smoke 记录；长期 Worker 化是后续性能议题。

## 背景

默认 API 更新后，用户反馈当前主要卡顿集中在长时间运行后的 UI 卡顿和拖动 3D 地球卡顿。诊断显示问题来自旧回合制历史快照、实时 state 全量替换、operation/job 持续增长，以及 3D rotation 高频进入 React state。

## 目标

- 长时间运行不因 history snapshots、completed operations、completed jobs 持续增长而逐步变卡。
- 拖动 3D 地球时减少 React 高频重渲染，保持高精度边界但在交互中使用更轻的渲染路径。
- 保持实时制、观战、玩家控制、存档逻辑可用，不恢复回合制入口。

## 计划

1. 禁用或重写 `useGameSnapshots` 的实时制完整快照逻辑，避免每个模拟日深拷贝完整 `gameData`。
2. 为 completed/failed/cancelled operations 和 jobs 增加归档与上限，running/queued 仍保留完整对象。
3. 将 HUD 派生列表改为 memoized selector 或 `useMemo`，减少每 tick 排序和全量扫描。
4. 暴露性能诊断计数：snapshots、operations、jobs、archives。
5. 将拖动中的 globe rotation 从 React 高频 state 拆到 ref/imperative Three group 更新，只低频同步 React 可观察状态。
6. 拖动期间暂停 hover picking，并对非拖动 hover picking 做节流。
7. 拖动期间启用轻量渲染档：降低 DPR/弱化边界，松手后恢复高精度。

## 验收

- 长局运行时 `history.snapshots` 不再无上限增长。
- completed/failed/cancelled operations/jobs 数量有明确上限或归档摘要。
- 拖动地球时 `render_map_to_text` 中 render reason 不再显示大量由 React rotation state 引发的全量组件重渲染。
- 拖动时 hover popover 不抖动、不频繁触发 picking。
- `npm run playwright:smoke` 通过，地图仍可拖动、点击、缩放。

## 风险

- rotation 解耦需要小心保持点击命中、屏幕图标投影、country focus 平移逻辑一致。
- operation/job 归档不能破坏 AI 下一次 prompt 对近期失败/准入结果的反馈。
- 降低交互期渲染成本不能让用户误以为高精度边界消失。

## 进度记录

- 2026-05-04：任务从 backlog 推进到 in-progress，补充 React UI / Three render / simulation 解耦实施文档。
- 2026-05-04：完成第一批 P0：实时完整快照禁用、history 上限、operation/job 归档、HUD 派生列表 memo、地图 hover picking 节流与拖动期间跳过。
- 2026-05-05：完成 P1 rotation 高频状态解耦：世界球体拖动中的 rotation 改为 Three renderer ref/imperative 更新，React 只在 pointer up 后低频提交最终 rotation。
- 2026-05-05：继续推进 P1 renderSnapshot：先拆出地图层独立订阅，避免 HUD/日志实时 tick 重渲染时连带拉起 `GameMap` / `GpuGlobeMap` React 子树。
- 2026-05-05：完成 renderSnapshot 第一刀：`LiveGameMap` 无 props memo 子树 + 地图专用签名订阅，实时 idle tick 不再触发地图 React render。
- 2026-05-05：继续推进 renderSnapshot 模块化：将地图签名逻辑从 `GameView` 抽到 selector 模块，并补单元测试，避免后续在组件内堆性能规则。
- 2026-05-05：完成 renderSnapshot 模块化：新增 `renderSnapshotSelectors` 与专项测试，地图签名规则已从 UI 组件沉淀到可测试 store 边界。
- 2026-05-05：继续推进 HUD snapshot 第一刀：先拆 `GameView` shell 与左侧事件日志，右侧 `InfoPanel` 后续单独处理。
- 2026-05-05：继续推进 InfoPanel snapshot 第一刀：右侧 HUD 默认展示数据改为消费最小快照，不再直接订阅完整 `gameData`。
- 2026-05-05：完成 HUD / InfoPanel snapshot 第一刀：`GameView` shell、左侧事件日志、右侧默认 global tab 均已切到可测试最小快照。
- 2026-05-05：继续推进 PlayerActionPanel snapshot：command tab 打开后不再直接消费完整 `state.game.game`。
- 2026-05-05：完成 PlayerActionPanel snapshot：玩家指挥面板改为专用 live view model，并按国家聚焦范围裁剪可选地块。
- 2026-05-05：继续推进 FactionDetails snapshot：faction tab 打开后不再通过 hook 组合订阅完整 faction、controlled territories、faction stats 和 room AI config。
- 2026-05-05：完成 FactionDetails snapshot：势力详情改为单一 selector view model，并补充专项测试与浏览器 faction tab smoke。
- 2026-05-05：继续推进 History snapshot UI 解耦：`InfoPanel` 不再常驻订阅完整 `history.snapshots`。
- 2026-05-05：完成 History snapshot UI 解耦：timeline/chart 改为 history UI 最小 view model，并补充 selector 测试和 chart tab smoke。
- 2026-05-05：同时推进 selector 增量缓存与交互期 LOD：history/faction selector 噪音更新复用 view model，地图拖动期间进入 reduced LOD。

## 实现结果

- `useGameSnapshots` 实时制默认 no-op，避免每个模拟日深拷贝完整 `gameData`。
- `historySlice` 最多保留 24 条快照，防止旧历史模块误用后再次无限增长。
- `RealtimeSimulationEngine` 新增 `REALTIME_RETENTION_LIMITS`，终态 operation/job 主字典各保留 80 条，过量项进入轻量归档。
- `state.log` 保留最近 200 条。
- `GameLoopController.render_game_to_text` 暴露 operation/job/archive/history 计数。
- `InfoPanel` 和 `GameView` 的派生列表/计数改为 `useMemo`，并移除 status strip 动态 key。
- `GpuGlobeMap` 降低 DPR 上限，拖动/缩放期间跳过 hover picking，普通 hover picking 节流。
- `TerritoryGeometryContext` 增加 `getRotation`、`subscribeRotation`、`beginRotationInteraction`、`finishRotationInteraction`。
- `GpuGlobeMap` 订阅 renderer-local rotation，并直接对 Three group 执行 `rotation.set(...)` 与 `invalidate()`。
- 拖动中的 React rotation state 写入被移出 pointer move 链路，慢速拖动也不会因 idle timeout 反复提交 rotation。
- `render_map_to_text` 增加 `rotationDrivenByRendererRef`，用于浏览器探针验证。
- `GameView` 拆出 `LiveGameMap`，地图层不再接收父组件每 tick 变化的完整 `displayedData` prop。
- `LiveGameMap` 使用地图专用签名订阅：只有地块视觉字段、地图模式、国家聚焦范围、选中地块或相关 operation 变化时才重渲染地图层。
- 新增 `src/store/renderSnapshotSelectors.js`，集中维护 displayed game 选择、地图签名和 view model equality。
- 新增 `tests/store/renderSnapshotSelectors.test.js`，覆盖实时 HUD 噪音字段、地图视觉字段、选中地块相关 operation 和 history viewingTurn。
- 新增 `src/store/hudSnapshotSelectors.js`，集中维护 `GameView` shell、事件日志和右侧 `InfoPanel` 默认展示快照。
- `GameView` 改为使用 shell view model 和 `LiveEventLogPanel`，避免父组件直接消费完整 `gameData`。
- `InfoPanel` 默认 global tab 不再直接订阅完整 `gameData` / `selectHasHumanPlayer`，改为消费最小 HUD 快照；存档/退出仍从 `store.getState()` 获取完整状态。
- 新增 `tests/store/hudSnapshotSelectors.test.js`，覆盖 shell、event log、info panel 对实时噪音字段的忽略和展示字段变化。
- 新增 `src/store/playerActionPanelSelectors.js`，集中维护 command tab 的玩家可操作 live 快照。
- `PlayerActionPanel` 不再直接订阅完整 `state.game.game` / `selectPrimaryHumanFaction`，转为消费最小 view model。
- 玩家指挥面板的 territory options 会按 `mapDisplayTerritoryIds` 裁剪，国家聚焦地图下不会继续展示战区外可选地块。
- 新增 `tests/store/playerActionPanelSelectors.test.js`，覆盖 command tab 噪音忽略、地图范围裁剪、队列计数、玩家草案和纯 AI 局。
- 新增 `src/store/factionDetailsSelectors.js`，集中维护 faction tab 的势力详情最小展示快照。
- `useFactionDetailsViewModel` 改为单一 selector 订阅，保留语言相关 label/chip 格式化，不再在 hook 中组合多路完整状态 selector。
- `FactionDetails` 展示数据签名会忽略 simulation/log/worldEvents/AI 噪音，并跟随 faction 资源、军力、将领、controlled territory 展示字段、room commander 配置变化。
- 新增 `tests/store/factionDetailsSelectors.test.js`，覆盖噪音忽略、选中势力字段变化、非选中地块忽略、room commander 配置和 history viewingTurn。
- 新增 `src/store/historyUiSelectors.js`，集中维护 timeline scrubber 与 history chart 的最小展示快照。
- `InfoPanel` 移除常驻 `selectHistory` 订阅，chart tab 未打开时不再读取完整 snapshots 数组。
- `TimelineScrubber` 改为消费 `selectTimelineViewModel`，只读取 slider 所需 turnNumbers/viewingTurn/maxTurnIndex。
- `HistoryChart` 改为 lazy 子树内部订阅 `selectHistoryChartViewModel`，并使用预计算的 `datasetsByMetric` 渲染图表。
- 新增 `tests/store/historyUiSelectors.test.js`，覆盖快照不足、timeline slider 数据、旧快照噪音忽略、chart 数据集生成和展示字段变化。
- `historyUiSelectors` 增加模块级增量缓存，噪音字段不改变展示签名时复用 timeline/chart view model。
- `factionDetailsSelectors` 增加 factionId 级缓存，controlled territory 列表和完整 faction details 签名不变时复用对象。
- `GpuGlobeMap` 增加 `interactionLod` 诊断与交互期低成本渲染档：
  - 拖动/缩放时 `interactionLod=reduced`，结束后恢复 `normal`。
  - reduced 期间边界 LOD 偏向低成本档，中心点/首都 marker/gameplay icon 降低强度。
  - reduced 期间暂停 action pulse。
- `scripts/playwright-map-visual-smoke.mjs` 增加 reduced/normal LOD 断言，并扩展 hover/空白点击采样点。

## 验证记录

- `node --experimental-specifier-resolution=node --test tests/game/realtimeSimulationEngine.test.js tests/store/historySlice.test.js tests/store/gameSlice.test.js`：通过。
- `npm run lint`：通过。
- `npm test`：通过，118 项测试通过。
- `npm run build`：通过。
- `npm run playwright:smoke`：通过。
- `npm run playwright:map`：通过。并行运行时曾出现一次 hover 采样未命中，单独重跑通过。
- `npm run playwright:action`：通过。
- 世界球体拖动专项探针：通过。修复后一次 28-step 拖动期间 `mapRenderCount` delta 为 2，松手后总 delta 为 6，`rotation` reason 仅增加 1 次；修复前同探针拖动期间 delta 为 156。
- renderSnapshot 第一刀专项探针：通过。实时 idle 2.4 秒 `mapRenderCount` delta 为 0；拖动期间 delta 继续保持 2。
- 视觉复核：已查看 `.codex/action-animation-mid.png`，玩家指令提交反馈、地图、HUD 和图标仍正常可见。
- `node --experimental-specifier-resolution=node --test tests/store/renderSnapshotSelectors.test.js`：通过。
- `npm test`：通过，122 项测试通过。
- renderSnapshot 模块化后专项探针：通过。实时 idle 2.4 秒 `mapRenderCount` delta 为 0，拖动期间 delta 为 2，松手后总 delta 为 6。
- `node --experimental-specifier-resolution=node --test tests/store/hudSnapshotSelectors.test.js`：通过，6 项通过。
- `npm run lint`：通过。
- `npm test`：通过，128 项测试通过。
- `npm run build`：通过。
- `npm run playwright:smoke`：通过。
- `npm run playwright:map`：通过，`iconAnchorDelta=0`。
- `npm run playwright:action`：通过。
- HUD / InfoPanel snapshot 后专项探针：通过。实时 idle 2.4 秒 `mapRenderCount` delta 为 0，40-step 拖动后 delta 为 3，`rotationDrivenByRendererRef=true`。
- 视觉复核：已查看 `.codex/action-animation-mid.png`，玩家指令提交反馈、地图、HUD 和右侧玩家控制面板仍正常可见。
- `node --experimental-specifier-resolution=node --test tests/store/playerActionPanelSelectors.test.js`：通过，4 项通过。
- `npm run lint`：通过。
- `npm test`：通过，132 项测试通过。
- `npm run build`：通过。
- `npm run playwright:smoke`：通过，玩家 command tab 提交 operation 主路径通过。
- `npm run playwright:map`：通过，`iconAnchorDelta=0`。
- `npm run playwright:action`：通过。
- PlayerActionPanel snapshot 后专项探针：通过。实时 idle 2.4 秒 `mapRenderCount` delta 为 0，40-step 拖动后 delta 为 6，`rotationDrivenByRendererRef=true`。
- 视觉复核：已查看 `.codex/action-animation-mid.png`，玩家指挥面板、地图、HUD 和提交反馈仍正常可见。
- `node --experimental-specifier-resolution=node --test tests/store/factionDetailsSelectors.test.js`：通过，5 项通过。
- `node --experimental-specifier-resolution=node --test tests/store/hudSnapshotSelectors.test.js tests/store/playerActionPanelSelectors.test.js`：通过，10 项通过。
- `npm run lint`：通过。
- `npm test`：通过，137 项测试通过。
- `npm run build`：通过。
- `npm run playwright:smoke`：通过。
- faction tab 浏览器专项 smoke：通过，能进入本地游戏并渲染 `Factions` tab、`High Command` 和 controlled territories 列表。
- `node --experimental-specifier-resolution=node --test tests/store/historyUiSelectors.test.js`：通过，5 项通过。
- `node --experimental-specifier-resolution=node --test tests/store/hudSnapshotSelectors.test.js tests/store/factionDetailsSelectors.test.js`：通过，11 项通过。
- `npm run lint`：通过。
- `npm test`：通过，142 项测试通过。
- `npm run build`：通过。
- `npm run playwright:smoke`：通过。第一次与 `npm run build` 并行时 5174 dev server 曾因 `.next/server/pages/index.js` 短暂缺失返回 500，服务恢复 200 后单独重跑通过。
- chart tab 浏览器专项 smoke：通过，实时制默认无完整历史快照时显示 `Not enough history to draw a chart yet.`。
- `node --experimental-specifier-resolution=node --test tests/store/historyUiSelectors.test.js tests/store/factionDetailsSelectors.test.js`：通过，10 项通过，已断言噪音更新复用同一 view model 对象。
- `npm run lint`：通过。
- `npm test`：通过，142 项测试通过。
- `npm run build`：通过。
- `npm run playwright:smoke`：通过。
- `npm run playwright:map`：通过，验证拖动中 `interactionLod=reduced`，松手后恢复 `normal`。
- `npm run playwright:action`：通过。

## 后续建议

- 任务继续保持 in-progress，下一步推进 `TimelineScrubber` / `HistoryChart` 的订阅边界，避免 chart tab 打开后重新依赖旧回合制完整快照热路径。
- 可以为 `hudSnapshotSelectors`、`playerActionPanelSelectors`、`factionDetailsSelectors` 增加更细粒度的增量缓存，降低大型 territory / operation 集合在相关引用变化时的重算成本。
- 后续补充交互期 LOD：拖动期间临时降低边界/中心点细节，松手后恢复高精度。

## 本轮继续推进范围：FactionDetails snapshot

- 新增 `factionDetailsSelectors`，集中生成势力详情页最小展示 view model。
- `FactionDetails` 不再通过 `useFactionDetailsViewModel` 组合订阅完整 faction、controlled territories、faction stats 和 AI 配置。
- selector 签名需要忽略 simulation/log/worldEvents/AI 噪音，并跟随 faction 资源、军力、将领、controlled territory 展示字段、room AI commander 配置变化。
- 本轮只降低 faction tab 热路径订阅和扫描成本，不调整势力详情 UI、数值规则或回合/实时制逻辑。

## 本轮实现结果：FactionDetails snapshot

- 已完成 `factionDetailsSelectors` 与 hook 替换。
- 已完成专项单元测试和浏览器 faction tab smoke。
- 任务继续保持 in-progress，下一步建议拆 `TimelineScrubber` / `HistoryChart` 或继续给 snapshot selectors 加增量缓存。

## 本轮继续推进范围：History snapshot UI 解耦

- 新增 history UI selector，分别为 timeline scrubber 和 history chart 提供最小 view model。
- `InfoPanel` 移除常驻 `selectHistory` 订阅，避免全局面板在非 chart tab 下持有完整 snapshots 数组。
- `TimelineScrubber` 不再读取完整 snapshots 对象，只读取 turnNumbers、viewingTurn、maxTurnIndex、hasTimeline。
- `HistoryChart` 改为 lazy 子树内部订阅 chart 摘要数据，不再由 `InfoPanel` 传入完整 snapshots。
- 验收重点：实时制默认无完整快照时仍显示空历史提示；有历史快照时 slider 与 chart 数据保持原行为；噪音字段不会改变 timeline/chart view model 签名。

## 本轮实现结果：History snapshot UI 解耦

- 已完成 `historyUiSelectors`、`TimelineScrubber`、`HistoryChart` 和 `InfoPanel` 订阅边界调整。
- 已完成专项 selector 测试、全量验证和 chart tab 浏览器 smoke。
- 任务继续保持 in-progress，下一步建议做 snapshot selector 增量缓存或交互期 LOD。

## 本轮继续推进范围：selector 增量缓存 + 交互期 LOD

- 为 `historyUiSelectors` 增加增量缓存，噪音字段不变更展示签名时复用 timeline/chart view model 对象。
- 为 `factionDetailsSelectors` 增加 factionId 级缓存，controlled territory 和完整 faction details 签名不变时复用对象。
- 为 `GpuGlobeMap` 增加交互期 LOD：
  - 拖动/缩放中降低点图层与图标强度。
  - 交互期间暂停 action pulse。
  - `render_map_to_text` 暴露当前 LOD 状态。
- 验收重点：缓存不吞掉真实展示字段变化；交互结束后恢复 normal LOD；地图拖动和玩家操作主流程仍通过 smoke。

## 本轮实现结果：selector 增量缓存 + 交互期 LOD

- 已完成 `historyUiSelectors` 与 `factionDetailsSelectors` 的增量缓存。
- 已完成 `GpuGlobeMap` 交互期 reduced LOD 与 `render_map_to_text` 诊断输出。
- 已完成 selector 引用复用测试、全量测试、生产构建、主 smoke、地图 smoke 和 action smoke。
- 任务继续保持 in-progress，下一步建议给 `playerActionPanelSelectors` 做分段缓存，或补 world-globe 专项 drag LOD 探针。

## 本轮继续推进范围：PlayerActionPanel 分段缓存 + World Globe LOD 探针

- 为 `playerActionPanelSelectors` 增加 factions、territories、options、operation counts、feedback、顶层 view model 分段缓存。
- 噪音字段、无关 faction/territory 字段变化不应重建 command tab view model。
- 玩家 AP、玩家军力、playerActionDraft、playerOperationFeedback、玩家 running/queued operation 变化仍必须生成新 view model。
- 新增 world-globe 专项 drag LOD Playwright 脚本，验证默认 WORLD 地图拖动时 `interactionLod` reduced/normal 切换、renderer ref rotation、render delta 和视觉响应。
- 将新增探针挂到 `package.json` scripts。

## 本轮实现结果：PlayerActionPanel 分段缓存 + World Globe LOD 探针

- 已完成 `playerActionPanelSelectors` 分段缓存：
  - factions、scoped territories、player/enemy territory options、other faction options、operation counts、player feedback 与顶层 view model 均按独立签名复用。
  - 噪音字段和无关展示字段变化时复用同一个 command view model。
  - 玩家 AP、玩家地块军力、草案和队列计数等真实展示字段变化仍生成新 view model。
- 已扩展 `tests/store/playerActionPanelSelectors.test.js`，新增引用复用和分段复用断言。
- 已新增 `scripts/playwright-world-globe-lod-smoke.mjs`，并在 `package.json` 增加 `playwright:world-lod`。
- 任务继续保持 in-progress；本轮完成后，下一步建议继续细拆 command tab action catalog / 表单派生逻辑，或进一步压缩 world-globe reduced LOD 下的非关键图标成本。

## 本轮验证记录：PlayerActionPanel 分段缓存 + World Globe LOD 探针

- `node --experimental-specifier-resolution=node --test tests/store/playerActionPanelSelectors.test.js`：通过，5 项通过。
- `npm run playwright:world-lod`：通过，WORLD 拖动 `mapRenderCount` 3 -> 13，拖动中 delta=6，总 delta=10，`rotationDiff=273.02`，`dragDiff=0.0300`。
- `npm run lint`：通过。
- `npm test`：通过，143 项测试通过。
- `npm run playwright:action`：通过。
- `npm run build`：通过。
- `npm run playwright:smoke`：通过。
- `npm run playwright:map`：通过。
- 环境说明：5174 端口存在既有 Node 进程且返回 500；本轮 Playwright 使用临时 5175 dev server，验证后已停止。

## 本轮继续推进范围：多 AI 并行思考

- 修正当前实时制 AI 调度的串行限制：
  - 引擎默认不再用 `maxConcurrentAiThinking=1` 限制全局 AI 思考。
  - `_updateAiEligibility` 应一次性放行同一 tick 中所有符合条件的非玩家 AI。
  - `GameLoopController` 应调度所有 ready AI，而不是只调度第一个。
- `AIServiceController` 继续按 faction 防止重复 in-flight，同时为 Redux state 写入加队列，避免多个并行 AI 完成后互相覆盖 operation/job/aiStates。
- 验收重点：多 AI 同时 ready；显式并发上限仍可限制数量；全量测试和构建通过。

## 本轮实现结果：多 AI 并行思考

- 已完成实时制 AI 调度并行化：
  - `RealtimeSimulationEngine` 默认不再限制全局只能 1 个 AI thinking/ready。
  - `_updateAiEligibility` 同一 tick 可批量将多个非玩家 AI 标记为 `ready`。
  - `GameLoopController` 通过 `selectReadyAiFactionIds` 调度全部 ready AI。
- 已完成互不干扰保护：
  - `AIServiceController.inFlightFactionIds` 继续按 faction 防止重复启动同一 AI。
  - 新增 `stateDispatchQueue`，让多个并行 AI 的 Redux 写入串行落地，避免后完成的旧快照覆盖先完成的 operation/job。
- 已新增 `src/services/aiScheduler.js` 和 `tests/services/gameLoopController.test.js`。
- 已扩展 `tests/game/realtimeSimulationEngine.test.js`，覆盖多 AI 同 tick ready 与显式并发上限。

## 本轮验证记录：多 AI 并行思考

- `node --experimental-specifier-resolution=node --test tests/game/realtimeSimulationEngine.test.js tests/services/gameLoopController.test.js`：通过，18 项通过。
- `npm run lint`：通过。
- `npm test`：通过，146 项测试通过。
- `npm run build`：通过。

## 本轮继续推进范围：地图边界复用、军事视图卡顿与图标按钮白屏

- 整理地图几何边界数据，优先去重邻接区块共享边界线，避免 A/B 两侧重复渲染同一段线。
- 定位军事部署视图卡顿来源，优先检查 military map mode 的 boundary LOD、center point、gameplay icon 和 action effect 成本。
- 复现并修复图标按钮点击白屏，重点覆盖地图模式按钮、zoom 按钮和 HUD icon button。
- 新增或扩展测试：
  - 几何层共享边界去重单元测试。
  - Playwright 地图交互 smoke，验证 icon button 点击后不白屏且无 console error。
- 验收：`npm run lint`、`npm test`、`npm run build`、地图 smoke 通过。

## 本轮实现结果：军事视图加载修复与共享边界复用

- 状态：已完成。
- 修复：
  - `src/store/selectors.js`：`selectTerritoryVisuals` 军事视图对缺失 `army` 的旧存档/脏数据做容错，避免切换 `MILITARY` 时白屏。
  - `src/three/globeGeometry.js`：构建 boundary positions 时按无向经纬度线段 key 去重，共享边界只渲染一次。
  - `public/data/geometry/*boundary*.bin` 与 manifest：已通过 `npm run map:geometry` 重建，实际运行缓存已应用边界复用。
  - `scripts/playwright-map-visual-smoke.mjs`：新增国家聚焦地图切军事视图的非空画布与 icon overlay 回归探针。
- 测试：
  - `tests/store/selectors.test.js` 新增军事视图缺失 `army` 容错回归。
  - `tests/three/globeGeometry.test.js` 新增共享边界去重与关闭去重两组断言。
- 数据结果：
  - high boundary vertices：765480，去重共享段 44967。
  - medium boundary vertices：311498，去重共享段 7250。
  - low boundary vertices：120036，去重共享段 1962。

## 本轮验证记录：军事视图加载修复与共享边界复用

- `node --experimental-specifier-resolution=node --test tests/store/selectors.test.js tests/three/globeGeometry.test.js tests/three/globeGameplayLayers.test.js`：通过，23 项通过。
- `npm run map:geometry`：通过。
- `BASE_URL=http://127.0.0.1:5175 npm run playwright:map`：通过。
- WORLD 军事视图专项浏览器验证：通过，canvas 非空，无 console error。
- `npm run lint`：通过。
- `npm test`：通过，149 项测试通过。
- `npm run build`：通过。
- 临时 5175 dev server 已停止；既有 5174 进程未改动。

## 后续建议

- 如用户局面仍能复现白屏，下一步给 `render_map_to_text` 增加 `mapMode`、boundary LOD key、GPU gameplay icon count 和 screen icon count，直接定位是数据层、图标层还是材质层。
- 可继续把军事视图 icon descriptor 做按 mode 的分桶缓存，减少长局中频繁切换视图时的排序成本。

## 本轮继续推进范围：军事视图切换与 world-globe 拖动深度排查

- 状态：进行中。
- 问题：
  - 点击军事视图仍会卡很久，已确认不只是白屏崩溃问题。
  - 切换后拖动地球也很卡，说明 world-globe reduced LOD 仍不足。
- 排查方向：
  - 给军事视图切换和拖动路径加浏览器打点，拆分 mapMode dispatch、React commit、canvas 重绘、debug state 更新时间。
  - 检查全量 fill color buffer 写入、territory visual signature、gameplay icon descriptor、boundary LOD 选择、center point / action effect 图层。
  - 如果确认全量 buffer 写入阻塞主线程，优先做分片写入或缓存按 mode 的颜色 buffer。
  - 如果确认拖动中仍绘制过重图层，world-globe reduced LOD 期间进一步降级 fill / center / icon / action layers。
- 验收：
  - 军事视图切换专项浏览器脚本能通过并输出耗时。
  - WORLD 拖动专项验证 reduced LOD 生效、canvas 非空、无 console error。
  - `npm run lint`、`npm test`、`npm run build` 通过。

## 本轮实现结果：军事视图切换与 world-globe 拖动深度排查

- 状态：已完成。
- 根因：
  - `MILITARY` 切换会同步重算并写入 1284170 个 fill triangles 的颜色，旧实现每个 triangle 都重复跑 territory 颜色规则。
  - world-globe 拖动时虽然切到了 low boundary，但仍绘制完整 fill mesh 与多组 overlay 图层，导致每次旋转 invalidate 都变成重帧。
- 修复：
  - `src/three/globeFillPreprocess.js`：`writeFillColorBuffer` 增加 territory 级颜色缓存，每个 territory 只计算一次 RGB，后续直接铺写三角顶点。
  - `src/components/GpuGlobeMap.jsx`：
    - world-globe reduced LOD 隐藏 fill mesh、center points、capital markers、GPU gameplay icons、typed action effects。
    - map mode 切换期间增加短暂 transition LOD，避免按钮反馈被完整重绘压住。
    - `render_map_to_text` 增加 mapMode、boundary LOD、fill triangle count 和各图层开关诊断字段。
  - `scripts/playwright-world-globe-lod-smoke.mjs`：增加重图层关闭与恢复断言。
  - `scripts/playwright-military-performance-smoke.mjs` + `package.json`：新增 `npm run playwright:military-perf`。
- 指标：
  - 修复前：军事按钮 pressed 约 11135ms，最长 longtask 约 8768ms；军事拖动 80 步约 68541ms。
  - 修复后：军事按钮 pressed 约 958ms，最长 longtask 约 916ms；军事拖动 48 步约 3415ms，p95 RAF gap 约 67ms。

## 本轮验证记录：军事视图切换与 world-globe 拖动深度排查

- `node --experimental-specifier-resolution=node --test tests/three/globeFillPreprocess.test.js tests/three/globeGeometry.test.js tests/store/selectors.test.js`：通过，12 项通过。
- `BASE_URL=http://127.0.0.1:5175 npm run playwright:world-lod`：通过。
- `BASE_URL=http://127.0.0.1:5175 npm run playwright:map`：通过。
- `BASE_URL=http://127.0.0.1:5175 npm run playwright:military-perf`：通过。
- `npm run lint`：通过。
- `npm test`：通过，149 项测试通过。
- `npm run build`：通过。
- 临时 5175 dev server 已停止；既有 5174 进程未改动。

## 后续建议

- 如仍需继续优化完整军事视图，可做 fill geometry LOD 或 shader 查色，进一步减少 full-detail 恢复时的 1284170 triangle 绘制成本。

## 本轮继续推进范围：FPS 性能诊断按钮

- 状态：已完成。
- 目标：
  - 在地图 HUD 增加 FPS 开关按钮。
  - 默认关闭；开启后本地显示 FPS、frame gap、long task、mapMode、interactionLod、boundary LOD 和重图层状态。
  - 诊断采样不进入 Redux，避免导致额外全局重渲染。
- 验收：
  - 浏览器 smoke 可以点击 FPS 按钮并读取 overlay。
  - 关闭后 overlay 消失。
  - `npm run lint`、相关 Playwright smoke、`npm run build` 通过。

## 本轮实现结果：FPS 性能诊断按钮

- `src/components/GpuGlobeMap.jsx`：
  - 在现有地图缩放 HUD 增加 `SpeedIcon` FPS 按钮。
  - 新增 `PerformanceOverlay`，开启后每 500ms 汇总 FPS、frame gap 和 Long Task 指标。
  - 浮层同步显示当前地图模式、交互 LOD、边界 LOD、fill triangle 数和 fill/center/capital/icon 图层开关。
  - `render_map_to_text` 增加 `performanceOverlayVisible`，便于浏览器脚本和现场调试读取。
- `src/i18n/translations.js`：
  - 增加 FPS 按钮、性能浮层和图层状态的中英文文案。
- `scripts/playwright-military-performance-smoke.mjs`：
  - 增加 FPS 按钮开关、浮层关键指标文本和调试状态的回归断言。

## 本轮验证记录：FPS 性能诊断按钮

- `npm run lint`：通过。
- `BASE_URL=http://127.0.0.1:5175 npm run playwright:military-perf`：通过，输出 `pressedMs=127`、`switchLongest=911ms`、`dragMs=4295`、`dragP95Gap=67ms`。
- `npm run build`：通过。
- `npm test`：通过，149 项测试通过。
- 临时 5175 Next dev server 已停止。

## 后续建议：FPS 性能诊断

- 若要继续定位完整军事视图恢复阶段的 GPU 压力，可在 FPS 浮层后续加入 `renderer.info`、draw call 和 GPU timer query，但应保持默认关闭。

## 本轮继续推进范围：世界视图 dense fill 降载与拖动灵敏度

- 状态：已完成第一切片，后续地图重做已拆到 `tasks/done/2026-06-02-threejs-map-runtime-rewrite-and-lod.md`。
- 根因：
  - WORLD/MILITARY 远景仍在渲染 `1284170` 个 fill triangles、`363500` 个 boundary vertices 和约 `18708` 个 Total War 沙盒实体。
  - 拖动 reduced LOD 期间能降载，但松手后 full-detail fill mesh 恢复会再次制造明显 long task。
  - 当前卡顿不是 Three.js 地球能力不足，而是项目把政治填色、现代战争实体层和高密度边界压在了默认世界远景上。
- 修复：
  - `src/components/GpuGlobeMap.jsx`：WORLD 默认远景关闭 dense fill mesh，仅在国家聚焦或高缩放阈值内恢复完整填充层。
  - `src/components/GpuGlobeMap.jsx`：鼠标拖动灵敏度接入 `resolveDragSensitivity(cameraDistance)`，放大越多灵敏度越低。
  - `render_map_to_text`：输出 `dragSensitivity`，让 Playwright 和现场诊断可以读取。
  - `scripts/playwright-military-performance-smoke.mjs`：军事性能 smoke 改为验证 WORLD no-fill 远景。
  - `scripts/playwright-world-globe-lod-smoke.mjs`：增加放大后 `dragSensitivity` 下降的回归断言。
- 验证：
  - `npm run lint`：通过。
  - `BASE_URL=http://127.0.0.1:5181/silicon-hegemony npm run playwright:military-perf`：通过，输出 `pressedMs=227`、`switchLongest=322ms`、`dragMs=6545`、`dragP95Gap=283ms`。
  - `BASE_URL=http://127.0.0.1:5181/silicon-hegemony npm run playwright:world-lod`：通过。
  - `npm run build`：通过。

## 本轮继续推进范围：地图交互期 simulation tick 让帧

- 状态：已完成。
- 新诊断：
  - no-fill world overview 后，军事 WORLD 拖动仍出现 `p95RafGapMs=250` 左右。
  - 自定义 A/B 探针显示：运行中拖动 p95 约 `217-233ms`；点击暂停后同样拖动 p95 约 `83ms`。
  - 因此剩余卡顿主要来自 `GameLoopController` 每 1 秒 `advanceSimulation` 主线程 tick，而不是 Three.js 地图图层本身。
- 修复：
  - 新增 `src/services/mapInteractionClock.js`，集中管理地图交互期主线程让帧旗标。
  - `GpuGlobeMap` 在 pointer drag / pinch 进入 reduced LOD 时开启 `__siliconHegemonyMapInteractionActive`，结束或卸载时关闭。
  - `GameLoopController` 看到地图交互旗标时跳过本次 simulation tick，并重置 `lastTickRef`，避免松手后补算交互期间的累计时间。
  - `GpuGlobeMap` WORLD reduced interaction LOD 期间冻结 `renderData` snapshot，Canvas 使用拖动前地图数据，松手后恢复最新状态。
  - Total War / gameplay 大图层改为常驻 geometry + `visible` 切换，减少交互期 unmount/remount。
- 验证：
  - `npm run lint`：通过。
  - `npm test -- tests/services/gameLoopController.test.js`：通过，2 项通过。
  - `BASE_URL=http://127.0.0.1:5182/silicon-hegemony npm run playwright:military-perf`：通过，输出 `pressedMs=93`、`switchLongest=251ms`、`dragMs=4655`、`dragP95Gap=83ms`。
  - `BASE_URL=http://127.0.0.1:5182/silicon-hegemony npm run playwright:world-lod`：通过。
  - `npm run build`：通过。

## 本轮继续推进范围：交互期边界 segment stride 抽样

- 状态：已完成。
- 新诊断：
  - simulation tick 让帧后，拖动大帧主要下降到 `83ms` 档，但 reduced WORLD LOD 仍绘制完整 low boundary。
  - `boundaryLodKey=low` 对应 `182798` 个 boundary vertices，拖动中仍偏重。
- 修复：
  - `GpuGlobeMap` 新增 `INTERACTION_BOUNDARY_SEGMENT_STRIDE=5`。
  - reduced WORLD interaction LOD 期间，对 lineSegments positions 做运行时 segment stride 抽样，普通视图与几何缓存不降质。
  - `render_map_to_text` 增加 `boundaryInteractionStride` 和 `renderedBoundaryVertexCount`。
  - `playwright:military-perf` / `playwright:world-lod` 增加拖动期边界抽样断言。
- 验证：
  - `npm run lint`：通过。
  - `BASE_URL=http://127.0.0.1:5183/silicon-hegemony npm run playwright:military-perf`：通过，输出 `pressedMs=97`、`switchLongest=304ms`、`dragMs=3594`、`dragP95Gap=50ms`、`boundaryVertices=36560/182798`。
  - `BASE_URL=http://127.0.0.1:5183/silicon-hegemony npm run playwright:world-lod`：通过。

## 本轮继续推进范围：日常 simulation tick 结构化克隆降载

- 状态：已完成。
- 新诊断：
  - 地图拖动期已经让帧后，非拖动状态仍会每秒出现 `advanceSimulation` 主线程尖峰。
  - 全量 Natural Earth benchmark 显示修复前普通 tick 平均约 `241ms`，拆分后 `structuredClone` 约 `150-158ms`，`totalWarSandbox` normalize 约 `33ms`，空 Mission 推进约 `34ms`。
- 修复：
  - `src/game/totalWarSandboxSchema.js`：新增 `isTotalWarSandboxStateReady()`，已规范化沙盘跳过全量 normalize。
  - `src/game/totalWarSandboxMissionSystem.js`：无可推进 Mission 时早退，不重建 mission/entity 索引。
  - `src/engine/RealtimeSimulationEngine.js`：`advanceSimulation` 使用 tick 专用结构化克隆；无 Mission 时共享只读军事实体索引，无地块变化时共享 `territories`。
  - `src/engine/RealtimeSimulationEngine.js`：地块派生扫描按需执行，普通 tick 不再每秒刷新 totals、淘汰/胜利判断和 hotspots。
  - `src/game/utils.js`：`calculateFactionTotals()` 增加 `controlledTerritoryCount`，大地图 AI eligibility 走缓存计数。
- 已完成验证：
  - `npm test -- tests/game/realtimeSimulationEngine.test.js tests/game/totalWarSandboxMissionSystem.test.js tests/game/totalWarSandboxSchema.test.js tests/game/utils.test.js`：通过，69 项通过。
  - `npm test -- tests/services/gameLoopController.test.js`：通过，2 项通过。
  - 真实全量地图 benchmark：`avgMs=20`、`p50Ms=22`、`p95Ms=28`、`maxMs=29`，对比修复前 `avgMs=241`。
  - `npm run lint`：通过。
  - `npm run build`：通过。
  - `BASE_URL=http://127.0.0.1:5183/silicon-hegemony npm run playwright:military-perf`：通过，`dragP95Gap=50ms`、`boundaryVertices=36560/182798`。
  - `BASE_URL=http://127.0.0.1:5183/silicon-hegemony npm run playwright:world-lod`：通过。
  - `BASE_URL=http://127.0.0.1:5183/silicon-hegemony npm run playwright:smoke`：通过，`Canvas count: 1`。

## 本轮继续推进范围：active Mission tick 选择性克隆与索引降载

- 状态：已完成。
- 新诊断：
  - 日常 tick 降到 `avgMs=20` 后，真实全量地图 active MOVE Mission 仍有 `avgMs=219`、`p95Ms=235`。
  - active Mission 会触发过宽的军事实体索引、occupation 和 territories 克隆；非战斗 MOVE 任务进度推进时也会每 tick 重建实体索引。
- 修复：
  - `src/engine/RealtimeSimulationEngine.js`：active Mission tick 只克隆 Mission 分配实体、metadata 目标实体、目标地块实体，以及 source/target occupation 记录。
  - `src/engine/RealtimeSimulationEngine.js`：MOVE 等非地块结算中的 Mission 不再提前克隆全部 `territories`。
  - `src/game/totalWarSandboxMissionSystem.js`：增加 Mission reindex 判定；ASSAULT 保守重索引，PREPARING 和未完成的非战斗 Mission 不重建实体索引，完成时再按需重建。
  - `tests/game/realtimeSimulationEngine.test.js`：补 bystander entity 引用共享断言，确认 Mission tick 不复制无关实体。
  - `tests/game/totalWarSandboxMissionSystem.test.js`：补 MOVE 运行中索引不重建、完成后索引重建的回归断言。
- 已完成验证：
  - `npm test -- tests/game/realtimeSimulationEngine.test.js tests/game/totalWarSandboxMissionSystem.test.js`，41 项通过。
  - `npm test -- tests/services/gameLoopController.test.js`，2 项通过。
  - 真实全量地图 active MOVE benchmark：`4561` territories、约 `18753` entities、1 个 running Mission，修复后 `avgMs=26`、`p50Ms=24`、`p95Ms=33`、`maxMs=34`。
  - `npm run lint`，通过。
  - `npm run build`，通过。
  - `BASE_URL=http://127.0.0.1:5183/silicon-hegemony npm run playwright:military-perf`，通过，`pressedMs=129`、`switchLongest=99ms`、`dragMs=3096`、`dragP95Gap=50ms`、`boundaryVertices=36560/182798`。
  - `BASE_URL=http://127.0.0.1:5183/silicon-hegemony npm run playwright:world-lod`，通过。
  - `BASE_URL=http://127.0.0.1:5183/silicon-hegemony npm run playwright:smoke`，通过，`Canvas count: 1`。
- 当前边界：
  - ASSAULT 仍保持更重但安全的索引刷新路径。
  - legacy job 到期和 Mission 完成结算仍可能触发 territories 克隆；长期仍应推进 worker 化或 tick 分片。
