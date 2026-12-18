# 任务：实时制玩家操作回归与增强

关联需求：`docs/requirements/2026-05-04-realtime-player-operations.md`

## 状态

done

## 背景

用户要求恢复并增强玩家操作功能。旧玩家面板仍存在，但绑定旧回合入口，不适合直接恢复。

## 计划

1. 排查实时 engine、AdmissionController、store thunk 与旧 PlayerActionPanel。
2. 新增玩家提交实时 operation 的 store/engine 入口。
3. 改造 PlayerActionPanel：human faction、提交指令、准入反馈、实时队列信息。
4. 在右侧 UI 重新挂载玩家操作模块。
5. 补单元测试和 Playwright smoke。
6. 跑 lint/test/build/browser 验证。
7. 回写需求和任务，完成后迁移到 done。

## 验收

- 玩家操作入口可见。
- 不恢复“结束回合”按钮。
- 玩家提交操作进入实时 operation lifecycle。
- 自动化验证通过。

## 进度记录

- 2026-05-04：任务创建，已确认旧 `PlayerActionPanel` 依赖旧回合入口，需要改为实时 submission。
- 2026-05-04：已新增 `submitPlayerOperations` engine/store 入口，玩家指令复用 realtime proposal/admission/operation/job lifecycle。
- 2026-05-04：已改造 `PlayerActionPanel`，移除旧 `executeFactionTurn` 调用和“结束回合”按钮，改为 human faction 实时指挥面板。
- 2026-05-04：已在 `InfoPanel` 增加“指挥/Command”标签，右侧观战 UI 可随时提交玩家指令，不阻塞 AI 看海实时循环。
- 2026-05-04：已补单元测试、通用 smoke 和实时 action smoke，并查看行动截图。

## 实现结果

- 玩家可以一次规划多个 action，提交后由准入控制判定 accepted/deferred/rejected。
- 玩家提交不会让 human faction 进入 AI thinking/cooldown。
- 玩家操作反馈进入 `playerOperationFeedback`、`AiDecisionRecord` 和 `WorldEvent`。
- 操作完成后继续由实时 job lifecycle 结算，并触发事件和地图动画。

## 验证记录

- `npm test -- tests/game/realtimeSimulationEngine.test.js` 通过。
- `npm run lint` 通过。
- `npm test` 通过。
- `npm run build` 通过。
- `npm run playwright:smoke` 通过。
- `npm run playwright:action` 通过。

## 后续建议

- 增强地图点选目标与参数联动。
- 后续 online 实时协议重构时删除旧回合 WebSocket 订阅残留。
