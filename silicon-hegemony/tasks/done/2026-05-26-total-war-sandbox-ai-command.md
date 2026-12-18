# 全面战争沙盒 Phase 4：AI 战略指挥接入

## 状态

- 状态：superseded（旧方案归档）
- 2026-12-17 复核：旧 CommandIntent 迁移阶段留下的兼容入口已由现行战略目标契约接替，旧接口不再作为像素沙盘待办。
- 创建日期：2026-05-26
- 优先级：P0
- 关联需求：`docs/requirements/2026-05-26-total-war-sandbox-roadmap.md`

## 背景

AI 需要从旧 action proposal 迁移到 command intent。AI 的职责是选择战略目标、兵力政策、建设重点和任务优先级，系统负责把意图转为 Mission 并分配实体。

## 目标

- AI prompt 输出 command intent。
- AI 可以发起建造、集结、进攻、补给、侦察。
- Validator 能把非法意图转为拒绝原因或降级命令。
- AI 能读取 Mission 结果并调整下一步战略。

## 计划

1. 设计 AI command intent schema：
   - `BUILD`
   - `MUSTER`
   - `ASSAULT`
   - `DEFEND`
   - `SUPPLY`
   - `RECON`
   - `REPAIR`
2. 更新 prompt：
   - 提供实体统计，而不是抽象军队数值。
   - 提供可用建筑和 Mission 队列。
   - 限制输出 JSON schema。
3. 新增 AI intent parser。
4. 新增 AI intent validator。
5. 新增 AI mission planner：
   - 从 intent 创建 Mission。
   - 自动选择实体。
   - 自动拆成多个 Mission。
6. 更新 AI decision record：
   - command intent
   - accepted/rejected
   - missionIds
   - failure reason
7. 补测试覆盖 AI 输出合法/非法 intent。

## 实施记录

### 2026-05-26 第一版 AI command intent 桥接

- 已新增 `src/game/aiCommandIntentAdapter.js`，支持 AI 输出 `commandIntents` / `command_intents` / `missionIntents` / `intents`。
- 已支持 AI command intent 字段归一化：
  - `BUILD`：`territoryId` / `territory_id`，`buildingType` / `building_type`。
  - `MOVE` / `SUPPLY`：`sourceTerritories` / `source_territories` / `from_territory_id`，`targetTerritory` / `to_territory_id`。
  - `RECON`：`targetTerritory` / `territoryId`。
  - `entityPolicy` 默认归一为 `{ count: 1, assignment: 'auto' }`。
- `RealtimeSimulationEngine.submitAiDecision()` 已先提交 AI command intent 创建 Mission，再保留旧 proposal admission fallback。
- AI Mission 会扣 AP、尊重 `commandQueueCap`，并写入 decision record 的 `commandIntents`、`missionIds`、accepted/rejected。
- AI Mission 接入 world event：成功创建 Mission 和非法 intent 拒绝都会有结构化事件。
- `promptGenerator` 第一版已加入 `CommandIntentCatalog`，要求 AI 优先输出 `BUILD` / `MOVE` / `SUPPLY` / `RECON`，并把 `ASSAULT` / `DEFEND` 标为 combat phase 前锁定；Phase 3 第一版已将 `ASSAULT` 开启为 preferred command intent。
- prompt 的地块上下文已加入 `entitySummary` 和 active Mission 列表，旧 `army` 主字段退为 `legacyArmyEstimate`，避免 AI 继续把 `regulars/militia` 当战斗真相。
- 本轮仍保留 legacy `ActionCatalog` 和 `proposals`，供科技、外交、间谍、政治等未迁移系统继续可用。

### 2026-05-26 `ASSAULT` command intent 开启

- `aiCommandIntentAdapter` 已支持 `ASSAULT` 的字段归一化：`sourceTerritories` / `from_territory_id`，`targetTerritory` / `to_territory_id`，以及 `entityPolicy`。
- Mission 层已能接受合法 `ASSAULT` 并创建 `ASSAULT_TERRITORY`，非法目标、非相邻目标、己方目标和无可用实体都会被结构化拒绝。
- `promptGenerator` 已把 `ASSAULT` 放入 `CommandIntentCatalog.preferred`，并提示 AI 使用相邻己方地块作为出发地。
- legacy `ActionCatalog.ATTACK` 已标记为迁移期 fallback，避免 AI 继续优先输出 `army_to_send`。

## 当前完成度

- 已完成：AI 可以输出 `BUILD` command intent 并创建建造 Mission。
- 已完成：AI command intent parser/adapter。
- 已完成：AI Mission 接入 decision record 和 world event。
- 已完成：prompt 提供实体统计和 Mission 队列。
- 已完成：非法 AI command intent 会被结构化 rejected，且不破坏状态。
- 已完成：`ASSAULT` command intent 可进入 Mission 系统并触发实体 combat/occupation 第一版。
- 部分完成：`MOVE`、`SUPPLY`、`RECON` 已进入 schema 和 adapter，但 AI prompt smoke 还未用真实模型验证输出质量。
- 未完成：`DEFEND` 仍待设计；`ASSAULT` 还需要真实模型 smoke 和长期策略反馈。
- 未完成：Mission 结果反馈还没有形成更强的 AI 反思策略，例如自动降低重复非法 intent。

## 验收标准

- [x] AI 能提交建造 Mission。
- [x] AI 能提交进攻 Mission。
- [ ] AI 能提交集结 Mission。
- [x] 非法 intent 不会破坏状态，且反馈给 AI。
- [x] prompt 不再要求 AI 使用 `regulars/militia` 作为兵力真相。
- [x] `npm run lint`、`npm test`、`npm run build` 通过。

## 风险

- prompt 过大，不能把全部实体列表塞给 AI。
- AI 需要读聚合 summary 和候选目标，而不是读全量小人。
- 保留旧 proposals 的迁移期容易让 AI 同时输出两套命令；后续可以在 prompt 中逐步降低 legacy 权重。
- `ASSAULT` 已进入 prompt preferred，但真实模型可能仍输出旧 `ATTACK` proposal；后续需要逐步降低 legacy proposal 权重并做真实 AI smoke。

## 验证记录

- `npm test -- tests/game/aiCommandIntentAdapter.test.js tests/game/promptGenerator.test.js tests/game/realtimeSimulationEngine.test.js`：30 项通过。
- `npm run lint`：通过。
- `npm test`：194 项通过。
- `npm run build`：通过。
- `npm test -- tests/game/totalWarSandboxMissionSystem.test.js tests/game/totalWarSandboxSchema.test.js tests/game/actionValidation.test.js tests/game/playerCommandIntentAdapter.test.js tests/game/aiCommandIntentAdapter.test.js tests/game/promptGenerator.test.js tests/game/realtimeSimulationEngine.test.js`：55 项通过。
- `npm run lint`：通过。
- `npm test`：202 项通过。
- `npm run build`：通过。
