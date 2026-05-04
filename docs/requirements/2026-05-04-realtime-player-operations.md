# 实时制玩家操作回归与增强

## 背景

实时制第一阶段为了快速闭环 AI 看海沙盘，隐藏了玩家操作面板，并废弃旧 `executeFactionTurn / endTurn` 回合入口。现在需要将玩家操作功能加回，但不能恢复旧回合制调度，否则会重新引入双轨状态机和历史技术债。

当前旧 `PlayerActionPanel` 仍存在，但它依赖：

- `activeFactionId`
- `turn.number`
- `executeFactionTurn`
- “结束回合”按钮

这些都不适合作为实时制主路径。

## 目标

- 重新提供玩家手动操作入口。
- 玩家操作接入实时制 proposal/admission/operation/job lifecycle。
- 不恢复“结束回合”流程。
- 玩家可以一次规划多个操作，由程序准入控制决定 accepted/deferred/rejected。
- UI 展示玩家可用 AP、资源预留、队列容量、已规划草案、提交结果。
- 操作完成后继续由实时 engine 结算并生成 `WorldEvent` 与地图动画。

## 方案

- 新增玩家提交入口：
  - `submitPlayerOperations(factionId, actions, metadata)`
  - 内部复用 `RealtimeSimulationEngine` + `AdmissionController`
  - 为玩家创建 lightweight decision record，或至少写入 world event/admission summary
- 改造 `PlayerActionPanel`：
  - 读取 human faction，而不是 `activeFactionId`
  - 将“结束回合”改为“提交指令”
  - 保留行动分组、参数输入、预检查和 staged actions
  - 增强实时状态展示：AP、running/queued、队列容量、预估成本
- 右侧观战 UI：
  - 重新挂载玩家操作面板，但作为可折叠/标签页里的手动指挥模块，不遮挡看海核心。
- 测试：
  - 单元测试覆盖玩家提交 accepted/deferred/rejected。
  - Playwright smoke 覆盖玩家操作入口可见、无“结束回合”、能提交至少一个建设/征兵类操作。

## 范围

- 本轮先恢复本地单机 human faction 的操作入口。
- 本轮不恢复 online 玩家操作。
- 本轮不实现复杂多选地图点选链路，仍以表单选项为主。
- 本轮不重做全部行动数值平衡。

## 风险

- 旧 action panel 支持的 action 类型多，部分 action handler 在实时 job 完成时可能尚未完整覆盖。
- 如果玩家一次提交过多操作，需要 admission 明确进入 deferred/rejected，不能直接执行。
- 国家聚焦地图下玩家操作也必须服从战区限制。

## 验收标准

- 页面显示玩家操作入口，但不显示“结束回合”。
- 玩家可以提交至少一个合法 operation，并进入 running/queued。
- AP/资源不足、队列满、非法目标会显示准入反馈。
- AI 看海实时主循环继续运行，不因玩家操作阻塞。
- `npm run lint`、`npm test`、`npm run build`、`npm run playwright:smoke` 通过。

## 实现结果

- 新增 `RealtimeSimulationEngine.submitPlayerOperations`，玩家操作被包装为 realtime proposal batch。
- `AdmissionController` 支持 `updateAiState: false`，玩家提交不会把 human faction 放进 AI cooldown。
- `gameSlice` 新增 `submitPlayerOperations` thunk，玩家 UI 直接进入实时 engine，不再调用 `executeFactionTurn`。
- `PlayerActionPanel` 改为读取 human faction，并挂到右侧 `COMMAND CENTER` 的“指挥/Command”标签页。
- 玩家操作面板展示实时 AP、资金、算力、资源预留、running/queued 队列、草案列表和准入反馈。
- 提交按钮改为“提交指令/Submit Orders”，旧“结束回合/End Turn”不再出现在玩家操作 UI。
- AI scheduler 跳过 human faction，玩家加入后仍是实时制，不会进入回合等待态。
- `render_game_to_text` 增加 `playerOperationFeedback`，便于浏览器 smoke 验证。
- `playwright:action` 已改造成实时 operation 提交和结算验证，不再依赖旧回合按钮。

## 验证结果

- `npm test -- tests/game/realtimeSimulationEngine.test.js` 通过，新增玩家提交和 human faction 跳过 AI eligibility 回归。
- `npm run lint` 通过。
- `npm test` 通过，90 个测试通过。
- `npm run build` 通过。
- `npm run playwright:smoke` 通过，并覆盖“Command”标签、玩家提交 operation、无 End Turn。
- `npm run playwright:action` 通过，验证玩家实时 operation 被接受并完成结算。
- 已查看 `.codex/action-animation-mid.png`，确认指挥 UI、PLAYER 事件和地图画面正常。

## 遗留与后续建议

- 本轮保留表单式操作配置，后续可做地图点选/拖拽生成 action 参数。
- online 第一阶段仍禁用，未恢复多人实时玩家操作协议。
- 旧 `executeFactionTurn` no-op 和禁用 online 内的旧订阅仍作为兼容残留存在，后续可在 online 实时协议重构时整体删除。
