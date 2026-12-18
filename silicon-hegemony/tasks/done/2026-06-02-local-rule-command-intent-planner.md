# 本地规则 CommandIntent 规划器任务

## 状态

- 当前状态：已完成
- 创建日期：2026-06-02
- 优先级：P0
- 关联需求：`docs/requirements/2026-06-02-modern-worldbox-sandbox-and-ai-toggle.md`

## 背景

项目后续需要支持 LLM 开关。关闭 LLM、缺少模型配置、缺少 API Key 或模型请求失败时，游戏仍必须像现代 WorldBox 一样自动运行。当前已有 fallback decision，但仍偏旧 action proposal，需要迁移到实体 Mission 主线。

## 目标

- 新增本地规则 `CommandIntent` 规划器。
- 本地规则与 LLM 使用同一个 Mission 入口。
- 缺少 LLM 配置或 API Key 时，AI 势力仍能创建实体 Mission。
- 优先覆盖建设、进攻、侦察/移动/集结的最小策略。

## 实施计划

1. 新增 `src/game/localCommandPlanner.js`。
2. 更新 `src/services/aiFallbackDecision.js`，让 fallback 输出 `commandIntents`。
3. 补测试覆盖：
   - 有相邻目标和空闲战斗实体时输出 `ASSAULT`。
   - 没有进攻机会但有建设能力时输出 `BUILD`。
   - fallback decision 能通过 `submitAiDecision()` 创建 Mission。
4. 回写需求与任务状态。

## 验收标准

- [x] 本地规则 planner 不依赖 LLM 配置。
- [x] fallback decision 优先输出 `commandIntents`。
- [x] `submitAiDecision()` 可把 fallback command intent 转成 Mission。
- [x] 相关测试、lint、build 通过。

## 完成记录

- 2026-06-02 新增 `src/game/localCommandPlanner.js`，提供 `ASSAULT`、`BUILD`、`RECON`、`MUSTER` 的最小本地规则决策。
- `src/services/aiFallbackDecision.js` 已改为在缺少 LLM 配置、API Key 或请求失败时输出 `commandIntents`，不再回退到旧 action proposal 主线。
- `tests/game/localCommandPlanner.test.js` 覆盖本地 planner 与 `submitAiDecision()` Mission 创建链路。
- `tests/services/AIServiceController.test.js` 覆盖 fallback 自然语言与 command intent 输出。
- 验证通过：
  - `npm test -- tests/services/AIServiceController.test.js tests/game/localCommandPlanner.test.js`，6 项通过。
  - `npm test`，216 项通过。
  - `npm run lint`
  - `npm run build`

## 风险

- 如果 planner 过早追求完整 WorldBox，会拖慢 P0；本任务只做“无 LLM 自动下令”的薄切片。
- 需要避免重新走旧 `territory.army` 战斗真相。
