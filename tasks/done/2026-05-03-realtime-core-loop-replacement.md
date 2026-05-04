# 实时制核心循环一次性替换任务

## 状态

- 当前状态：已完成
- 创建日期：2026-05-03
- 优先级：P0
- 关联需求：`docs/requirements/2026-05-03-realtime-core-loop-replacement.md`
- 关联总需求：`docs/requirements/2026-05-02-realtime-simulation-transition.md`

## 目标

将当前回合制运行入口一次性替换为实时制看海主循环，禁用 online 旧协议，隐藏玩家操作面板，建立 AI proposal、admission control、operation/job lifecycle 和观战 UI 的第一阶段闭环。

## 待办清单

- [x] 创建实施需求文档。
- [x] 创建实施任务。
- [x] 初始化实时制状态结构。
- [x] 新增 `RealtimeSimulationEngine`。
- [x] 新增 `AdmissionController`。
- [x] 改造 `GameLoopController` 为实时 tick。
- [x] 改造 AI 调度和 prompt 输出。
- [x] 隐藏玩家 action panel。
- [x] 禁用 online 入口。
- [x] 补充测试和 Playwright 验证。
- [x] 回写实现结果、验证情况和遗留问题。

## 实施原则

- 不保留回合制运行 fallback。
- 不再让动画队列清空驱动下一势力。
- 不让 AI 使用上帝视角。
- 程序校验使用真实状态，AI prompt 使用势力可知状态。
- 玩家操作第一阶段完全隐藏，避免半套实时/半套回合制 UI。

## 风险

- 改造范围触及 store、engine、AI、UI 和 client，容易出现旧字段残留。
- 旧测试可能依赖回合制语义，需要同步更新。
- LLM 不可用时需要 fallback proposal，避免看海模拟停摆。
- online 禁用需要显式 UI 提示，不能让用户进入旧协议。

## 验收标准

- 本地单机开局进入实时运行状态。
- 不显示结束回合和玩家行动提交 UI。
- AI 能在 realtime loop 中生成 proposal 或 fallback proposal。
- proposal 通过 admission control 进入 operation/job。
- job 完成后调用规则 handler 或 resolver，并生成事件。
- 测试和浏览器 smoke 通过。

## 实现结果

- `createInitialGameState` 和 `startGame` 已直接生成/初始化实时制状态。
- `RealtimeSimulationEngine` 已接管模拟时间、资源 tick、AI eligibility、operation/job lifecycle 和 world events。
- `AdmissionController` 已完成 proposal normalize、准入校验、资源预留、deferred/rejected 记录。
- `GameLoopController` 已切换为固定 tick 和 AI ready 调度，旧动画队列不再驱动下一势力。
- `AIServiceController` 已切换为实时 proposal batch，缺 API Key 时使用本地保底 proposal。
- `InfoPanel` 与 `GameView` 已改为观战 UI，online 入口已禁用。

## 验证记录

- `npm run lint`：通过。
- `npm test`：通过，52 个测试通过。
- `npm run build`：通过。
- `npm run playwright:smoke`：通过，GPU canvas 正常加载。

## 遗留事项

- 旧 `GameEngine` 文件仍作为规则函数与历史测试覆盖的一部分存在，运行入口已不再依赖它；建议后续单独拆分旧 engine 的 handler 复用边界。
- 低频 tick 数值仍需要围绕实时制节奏继续平衡。
- 玩家接管、完整科技 UI、命名间谍角色与高级外交队列后置。

## 迁移记录

- 2026-05-03：用户确认继续推进下一阶段，本任务作为实时制核心循环第一阶段闭环任务迁移到 `tasks/done/`。
