# 实时制 P0 可解释观战层任务

## 状态

- 当前状态：已完成
- 创建日期：2026-05-03
- 优先级：P0
- 关联需求：`docs/requirements/2026-05-03-spectator-realtime-subsystems.md`
- 前置任务：`tasks/done/2026-05-03-realtime-core-loop-replacement.md`

## 背景

实时制核心循环已经接管本地 AI 看海沙盘，但观众目前只能看到 operation 队列、AI 状态和普通事件。为了让“看海模式能看懂”，需要补齐 AI 一次 thinking 到 proposal 准入、operation/job 成败、世界事件与地图热点之间的可解释链路。

## 目标

- 新增 `AiDecisionRecord`，记录 AI 决策、准入结果和后续执行结果。
- 扩展 `WorldEvent`，支持 `operationId`、`decisionRecordId`、`watchPriority`、`cameraHint`、`dedupeKey`。
- 生成轻量 `hotspots`，供 UI 与 GPU 地图消费。
- 让 prompt 能看到上一轮 accepted/deferred/rejected 与失败原因。
- 让观战 UI 展示 AI 决策解释、热点和结构化 world events。

## 范围

- `RealtimeSimulationEngine` 的 decision record、world event、hotspot 生命周期。
- `AdmissionController` 的准入摘要与 operation 元数据。
- `promptGenerator` 的 recent decision feedback。
- `InfoPanel`、`EventLogPanel` 的观战解释展示。
- `globeGameplayLayers` 与 `GpuGlobeMap` 的热点 pulse。
- 单元测试和现有 smoke 验证。

## 非目标

- 不实现完整 `StoryArc` 引擎。
- 不默认开启自动镜头。
- 不重做经济、补给、军事公式。
- 不恢复玩家操作面板。

## 待办清单

- [x] 创建本地任务。
- [x] 在需求文档中收敛本轮 P0 范围。
- [x] 迁移已完成实时核心循环任务到 done。
- [x] 初始化 `aiDecisionRecords`、`hotspots` 和计数器。
- [x] 让 `submitAiDecision` 写入 decision record，并链接 accepted operations/jobs。
- [x] 让 deferred/rejected proposal 写入 decision record 与 world event。
- [x] 让 job 完成/失败回写 decision record outcome。
- [x] 增强 `queueWorldEvent` 的 dedupe、优先级、镜头提示和结构化字段。
- [x] 每 tick 刷新热点摘要。
- [x] prompt 增加 recent decision records 与准入反馈。
- [x] UI 显示 AI 决策解释、热点和结构化事件。
- [x] GPU 地图显示热点 pulse。
- [x] 补充测试与验证。
- [x] 回写实现结果、验证情况和遗留事项。

## 风险

- 事件过多会刷屏，需要 `dedupeKey` 与上限控制。
- decision record 不能保存过大的 prompt 全量上下文，避免 Redux 状态膨胀。
- 地图热点必须是 descriptor，不应把规则逻辑搬进 Three 层。
- AI prompt 不能因为观众全局视角而泄露不可见敌方精确值。

## 验收标准

- AI thinking 后产生可查询的 `AiDecisionRecord`。
- accepted operation 能链接回 `decisionRecordId`。
- deferred/rejected 有明确原因，并能进入下一次 prompt。
- job 完成或失败会更新 decision record outcome。
- 世界事件有结构化类别、势力、领土、优先级和去重能力。
- UI 可看到 AI 最新决策解释和热点列表。
- GPU 地图可看到柔和热点 pulse，且不参与 raycast。
- `npm run lint`、`npm test`、`npm run build`、`npm run playwright:smoke` 通过。

## 实现结果

- `RealtimeSimulationEngine` 已新增 `aiDecisionRecords`、`hotspots` 和 `nextDecisionRecordId`。
- `submitAiDecision` 已能创建 decision record，并将 accepted/deferred/rejected 准入结果写回记录。
- accepted operation/job 已链接 `decisionRecordId`，并保留 `objective`、`expectedOutcome`、`riskSummary`。
- job 完成或失败会回写 decision record 的 `outcomes`。
- `WorldEvent` 已支持 `operationId`、`decisionRecordId`、`watchPriority`、`cameraHint`、`dedupeKey` 与 `repeatCount`。
- tick 后会基于 world events 与 running operations 生成轻量热点。
- Prompt 的 `SubsystemSignals` 已包含 recent decision records、admission feedback 和 hotspots。
- `InfoPanel` 已展示 AI 决策解释和观战热点。
- `EventLogPanel` 已优先展示结构化 world events，保留 raw log fallback。
- GPU 地图已接入热点 pulse layer，不参与 raycast。

## 验证记录

- `npm run lint`：通过。
- `npm test`：通过，56 个测试通过。
- `npm run build`：通过。
- `npm run playwright:smoke`：首次运行撞上本地 dev server 500 窗口失败，确认服务恢复后重跑通过。
- 浏览器实测：本地开局后 canvas 为 1，左侧结构化事件流、右侧 AI 决策解释和热点列表可见，console 无 error/warning。

## 遗留事项

- `npm run playwright:map` 本轮运行超时；已用浏览器截图和 smoke 验证 GPU 地图未空白，建议后续单独调整该脚本的等待点或超时时间。
- 完整 `StoryArc`、自动镜头、势力情报视角 UI 仍后置。
- develop-web-game 技能客户端因脚本目录无法解析项目内 `playwright` 包而未能运行；本项目自带 Playwright smoke 已覆盖主路径。
