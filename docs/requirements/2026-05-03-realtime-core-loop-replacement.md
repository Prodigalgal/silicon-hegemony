# 实时制核心循环一次性替换实施需求

## 状态

- 当前状态：第一阶段实现完成，待持续调参
- 创建日期：2026-05-03
- 关联总需求：`docs/requirements/2026-05-02-realtime-simulation-transition.md`
- 关联子系统设计：`docs/requirements/2026-05-03-spectator-realtime-subsystems.md`
- 关联任务：`tasks/in-progress/2026-05-03-realtime-core-loop-replacement.md`

## 背景

用户确认第一阶段不再保留回合制兼容层，直接切换为实时制看海沙盘。旧的 `prepareTurn / executeFactionTurn / completeTurnForFaction / endTurn` 路径不再作为运行入口，避免双轨维护和历史技术债。

第一阶段以本地单机看海模式为唯一可用主路径。线上多人入口暂时禁用，玩家手动操作面板暂时隐藏。

## 目标

1. 开局直接进入实时制模拟，不进入 `awaiting_ai_input` 或 `awaiting_human_input`。
2. 新增实时制运行状态：`simulationTimeMs`、`simulationSpeed`、`worldEvents`、`operations`、`jobs`、`aiStates`、`aiMemories`、`deferredCandidates`、`rejectedProposals`。
3. 新增 `RealtimeSimulationEngine`、`AdmissionController` 和 AI 调度入口。
4. Prompt 改为分层单次 LLM 调用，并输出 `OperationProposalBatch`。
5. 隐藏玩家 action panel 和结束回合按钮，保留观战 UI。
6. online 入口明确禁用，不走旧 WebSocket 回合协议。

## 非目标

- 第一阶段不实现完整命名间谍角色。
- 第一阶段不实现完整科技 UI。
- 第一阶段不恢复玩家接管模式。
- 第一阶段不保留旧回合制运行入口作为 fallback。

## 实施范围

- Store 与主循环：
  - `startGame` 初始化实时制状态。
  - `GameLoopController` 改为固定 tick 推进模拟时间和 AI 调度。
  - 移除 UI 对 `activeFactionId` / `turn.phase` 的核心依赖。

- 引擎与规则：
  - 旧 action handler 可作为 job 完成时的规则函数复用。
  - action 不再立即结算，而是进入 operation/job lifecycle。
  - 低频 tick 负责资源、补给、事件和 AI eligibility。

- AI 与 prompt：
  - AI 不再按回合触发。
  - AI 输出 proposal，程序做准入控制。
  - prompt 包含 running/queued/deferred/rejected、资源预留、战争迷雾、间谍情报、科技路线和 topUnknowns。

- UI：
  - 隐藏玩家操作面板。
  - 展示暂停、倍速、事件流、AI 状态、operation 队列和热点提示。
  - 地图继续消费 animation/operation descriptors。

## 验收标准

- 页面不显示“结束回合”。
- 开局后 `gameStatus` 为实时制运行状态。
- 暂停时模拟时间不增长，AI 不 thinking。
- 倍速改变模拟时间推进速度。
- AI proposal 经过 admission control，非法/资源不足不会直接执行。
- job 完成后生成 `WorldEvent`，地图可播放行动动画。
- online 入口不可用并说明实时制重构中。
- `npm run test`、`npm run lint`、`npm run build` 至少通过。
- Playwright smoke 能进入本地游戏并看到实时制观战 UI。

## 实现结果

- `startGame` 已改为初始化 `RealtimeSimulationEngine`，不再调用 `prepareTurn`。
- 新增 `RealtimeSimulationEngine`，负责固定 tick 推进 `simulationTimeMs`、资源 tick、job 完成、queued job 启动、AI eligibility 和世界事件。
- 新增 `AdmissionController`，负责将 AI proposal normalize 为 operation，校验 AP/资源/领土归属/邻接/情报目标，并写入 running、queued、deferred、rejected。
- `GameLoopController` 已改为实时 tick + AI scheduler，不再依赖 `activeFactionId`、`awaiting_ai_input` 或动画队列清空。
- `AIServiceController` 已改为 `generateRealtimeDecision`，LLM 输出进入 `submitAiDecision`；缺 API Key 时走本地保底 proposal，LLM 失败只让该 AI cooldown。
- `promptGenerator` 已改为 `StrategicContext / OperationalContext / IntelContext / SubsystemSignals / ActionCatalog / OutputContract` 分层 prompt，并使用战争迷雾估算区间与 `topUnknowns`。
- 右侧 UI 已改为观战控制：暂停、倍速、AI 状态、operation 队列、世界事件；玩家 action panel 不再作为第一阶段入口。
- online 模式按钮已禁用，并展示实时制重构提示，不再触发旧 WebSocket 回合协议。

## 验证结果

- `npm run lint`：通过。
- `npm test`：通过，52 个测试通过。
- `npm run build`：通过。
- `npm run playwright:smoke`：通过，能够进入本地游戏并加载 1 个 GPU canvas。

## 遗留问题与后续建议

- 旧 `GameEngine` 与旧回合制测试仍保留为规则函数/历史测试覆盖；第一阶段运行入口已切走，后续可以逐步拆分 action handler 并删除旧回合 engine 测试。
- 经济、补给、民兵恢复、危机、外交过期目前只完成第一阶段低频 tick 骨架，后续需要按实时数值重新平衡。
- AI prompt 已预留间谍、科技路线和未知项，但完整命名间谍角色、科技 UI 与玩家接管模式仍在后续阶段。
