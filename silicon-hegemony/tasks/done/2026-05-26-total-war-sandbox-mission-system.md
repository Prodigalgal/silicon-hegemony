# 全面战争沙盒 Phase 2：Mission 执行系统

## 状态

- 状态：superseded（旧方案归档）
- 2026-12-17 复核：旧 Mission 阶段的基础工作保留为历史；未勾选的旧入口专属行为不作为当前沙盘待办，现行战略目标和单位工单分开管理。
- 创建日期：2026-05-26
- 优先级：P0
- 关联需求：`docs/requirements/2026-05-26-total-war-sandbox-roadmap.md`

## 背景

AI 和玩家不应直接逐帧控制小人，而应提交战略命令。Mission 系统负责把命令转换为实体执行过程，包括建造、集结、移动、巡逻、补给和侦察。

## 目标

- 建立 Mission 生命周期。
- 支持从 command intent 创建 Mission。
- 支持 Mission 分配真实实体。
- 支持 Mission 推进、完成、失败、取消。

## 计划

1. 新增 mission state：
   - queued
   - preparing
   - running
   - completed
   - failed
   - cancelled
2. 新增 Mission 类型：
   - `CONSTRUCT_BUILDING`
   - `MUSTER_FORCE`
   - `MOVE_TO_TERRITORY`
   - `PATROL`
   - `SUPPLY_CONVOY`
   - `RECON`
3. 新增 command intent validator：
   - 校验 faction 归属。
   - 校验实体可用。
   - 校验目标地块存在。
   - 校验资源和建筑条件。
4. 新增 entity assignment：
   - 按类型选择空闲实体。
   - 给实体写入 `missionId`。
   - 任务失败或完成后释放实体。
5. 新增 mission tick：
   - 推进准备、移动、施工进度。
   - 生成 mission event。
6. 接入事件日志和 debug probe。
7. 补单元测试和基础 smoke。

## 实施记录

### 2026-05-26 第一条 Mission 链路

- 已新增 `src/game/totalWarSandboxMissionSystem.js`。
- 已支持从 `BUILD`、`MUSTER`、`MOVE`、`SUPPLY`、`RECON`、`REPAIR` command intent 创建 Mission。
- 已支持 Mission 创建时按实体类型和地块归属分配空闲实体，并给实体写入 `missionId` 和 `assigned` 状态。
- 已支持 `preparing -> running -> completed` 主链路，完成后释放实体。
- 已支持建造任务：工程实体执行任务，完成后在目标地块生成 building entity，并同步旧 territory 建筑计数字段，便于迁移期兼容。
- 已支持移动任务：实体完成任务后迁移到目标地块，并重建 `byTerritoryId` / `byFactionId` 索引。
- 已支持非法命令拒绝记录：无效 faction、无效目标、无可分配实体、资源不足等会写入 `commandIntents.recent`。
- 已支持 `cancelMission()`，用于后续玩家取消任务和 AI 改令。
- `RealtimeSimulationEngine` 已新增 `submitCommandIntent()`，并在实时 tick 中推进 Mission。
- Mission 创建、启动和完成会转成 `worldEvents`，给 UI、日志和调试探针提供统一入口。
- `totalWarSandbox.missionEvents.recent` 已作为短期 Mission event ring buffer，避免高频事件无限增长。

### 2026-05-26 玩家入口迁移期桥接

- 已新增 `src/game/playerCommandIntentAdapter.js`，把旧玩家面板动作分流为 Mission command intent 或 legacy operation。
- 已将 `BUILD_FACTORY`、`BUILD_CIVILIAN_FACTORY`、`BUILD_FORTIFICATION`、`BUILD_SUPPLY_DEPOT`、`MOVE`、`MOVE_SUPPLY`、`SCOUT` 映射到 Mission command intent。
- `submitPlayerOperations()` 已先提交可迁移动作为 Mission，暂未迁移的动作继续走旧 operation 准入链路。
- 玩家 Mission 会扣除 AP、尊重 `commandQueueCap`，并与旧 running/queued operation 共享队列上限，避免迁移期绕过资源和队列约束。
- 玩家 Mission 接入 `playerOperationFeedback.acceptedMissionIds`、decision record、world event 和热点刷新。
- 玩家指挥面板 selector 已把 active Mission 纳入“执行/排队”统计，避免 UI 只看旧 operation。
- 当前 UI 表单仍沿用旧动作参数；MOVE/MOVE_SUPPLY 下一步需要改成实体/自动分配语义，而不是旧军队数量语义。

### 2026-05-26 玩家移动/补给自动实体分配

- `PlayerActionPanel` 的 MOVE/MOVE_SUPPLY 表单已移除旧 `army_amount` / `supply_amount` 数字输入。
- 玩家 MOVE/MOVE_SUPPLY 现在显示自动实体分配提示，提交计划摘要也不再展示旧兵力/补给数值。
- `actionValidationRules` 已停止要求 MOVE 必须填写旧军队数量，也停止要求 MOVE_SUPPLY 必须填写旧补给数量。
- `playerCommandIntentAdapter` 会为 MOVE/MOVE_SUPPLY command intent 写入默认 `entityPolicy: { count: 1, assignment: 'auto' }`。
- `submitPlayerOperations()` 已覆盖玩家 MOVE Mission 自动选择空闲实体、推进准备阶段、完成后迁移实体到目标地块。
- `window.render_game_to_text()` 已补充 `missionCounts`，Playwright smoke 可同时识别 legacy operation 与 Mission。
- `playwright:smoke` 和 `playwright:action` 已改为按 Mission 接收/完成事件验证玩家指令，不再只看旧 operation 队列。

### 2026-05-26 `ASSAULT_TERRITORY` Mission 第一版

- `ASSAULT` command intent 已接入 Mission 系统，创建 `ASSAULT_TERRITORY`。
- Mission validator 已要求 ASSAULT 出发地为己方地块、目标地块存在、目标不属于己方，并且目标与至少一个出发地相邻。
- `ASSAULT_TERRITORY` 已支持自动分配 unit/vehicle，优先选择坦克、装甲车、步兵和民兵。
- Mission 完成时会把进攻实体移动到目标地块，并交给 Phase 3 combat/occupation 结算。
- 玩家 `ATTACK` 已通过 adapter 转为 `ASSAULT` Mission，不再依赖 `army_to_send`。

### 2026-06-08 Mission 实体真实位置插值

- Mission running 阶段会持续更新 assigned entity 的 `position.longitude/latitude`，V3 地图可在任务过程中看到同一实体移动。
- MOVE 和 ASSAULT 均支持完成前位置插值；Mission 未完成前保留原 `territoryId` 和索引，完成时再由原 completion path 迁移地块。
- 旧 Mission 缺少 `metadata.entityOriginsById` 时，会从 source territory 和 entity local offset 构造 fallback 起点。
- `render_game_to_text()` 已暴露 `movementCandidates` 和 `missionDiagnostics`，用于真实 UI smoke 找到 accepted mission 与 assigned entity。

## 当前完成度

- 已完成：Mission 状态根、schema 归一化、descriptor 活动状态扩展。
- 已完成：建造、移动任务的实体分配、推进、完成和实体释放。
- 已完成：实时引擎内的 Mission tick 接入。
- 已完成：非法命令结构化拒绝。
- 已完成：玩家建造/移动/补给/侦察动作的 command intent 桥接入口。
- 已完成：玩家 MOVE/MOVE_SUPPLY 表单从旧地块军队/补给数值改为自动实体分配语义。
- 已完成：玩家 ATTACK 表单从旧地块军队数值改为自动实体分配语义，并接入 `ASSAULT_TERRITORY` Mission。
- 已完成：MOVE/ASSAULT running 阶段持续推进 assigned entity 真实地图坐标，V3 可直接渲染小兵行军。
- 已完成：`ASSAULT_TERRITORY` Mission 的创建、校验、实体分配和完成交给 combat/occupation。
- 部分完成：集结、补给、侦察、维修已能进入 Mission 入口，但还没有完整专属行为和 UI 验证。
- 部分完成：`ASSAULT_TERRITORY` 已落地第一版；连续射击、撤退、建筑受损和完整 battle report 待 Phase 3 深化。
- 部分完成：玩家指挥面板可通过迁移期 adapter 提交 command intent，但 Mission 进度/分配实体详情展示仍待补强。
- 部分完成：AI prompt schema 已加入 command intent 第一版，并保留 legacy proposal 迁移期 fallback。

## 下一步任务

1. 玩家入口接入：
   - 已完成迁移期 adapter：可迁移动作提交 Mission，未迁移动作保留旧 operation fallback。
   - 已完成 `PlayerActionPanel` 的 MOVE/MOVE_SUPPLY 表单实体/自动分配语义。
   - UI 显示任务创建失败原因、已分配实体和任务进度。
2. AI 指挥接入：
   - 已修改 prompt 输出 schema，让 AI 优先输出 command intent。
   - 让 AI 先只使用建造、集结、移动、侦察四类低风险命令。
   - 已将 AI Mission 接收/拒绝写入 decision record；下一步将 Mission 拒绝原因强化为 AI feedback，降低重复非法输出。
3. Assault Mission：
   - 已新增 `ASSAULT_TERRITORY` command intent validator。
   - 已支持从来源地块分配步兵、民兵和载具实体。
   - 已进入目标地块后交给 Phase 3 combat/occupation system。
4. Mission debug/UX：
   - 在地块详情展示 active mission 列表。
   - 在地图上显示 Mission 路径和目标点。
   - 给 Mission descriptor 增加进度、任务类型和分配实体摘要。
5. 回归测试：
   - 覆盖任务取消、资源不足、实体被占用、多实体分配和旧存档归一化。
   - 增加玩家/AI command intent smoke。

## 验收标准

- [x] 可以创建建造任务，工程单位被分配并推进施工。
- [x] 可以创建移动任务，实体进入任务状态并迁移到目标地块。
- [x] Mission 完成后实体释放。
- [x] 拒绝非法命令时有结构化原因。
- [x] Mission tick 接入实时引擎。
- [x] 玩家建造动作可通过 `submitPlayerOperations()` 创建 Mission，并随 tick 完成建筑实体生成。
- [x] 玩家 MOVE/MOVE_SUPPLY 不再要求旧军队/补给数值，并可通过自动实体分配创建 Mission。
- [x] 玩家 ATTACK 不再要求旧军队数值，并可通过自动实体分配创建 `ASSAULT_TERRITORY` Mission。
- [x] MOVE/ASSAULT Mission 运行期间会更新 assigned entity 的显式位置，完成前可被地图渲染和 smoke 追踪。
- [ ] 集结、补给、侦察、维修具备完整专属行为。
- [x] Assault/Combat/Occupation 第一版主链路接入。
- [x] `npm run lint`、`npm test`、`npm run build` 通过。

## 风险

- Mission 和旧 operation/job 并存阶段容易重复表达同一动作。
- 需要明确 Phase 2 中旧 operation 是包裹 Mission，还是并行兼容。
- AI 和玩家入口尚未切换时，Mission 能力存在但还不是完整主路径。
- 玩家入口目前是迁移期桥接，不代表旧 operation 已退场；仍需要继续迁移 AI schema、进攻和专属任务行为。
- MOVE_SUPPLY 当前仍是“补给车/实体移动到目标地块”的基础 Mission，尚未实现真实补给装载、卸载和消耗链路。
- Phase 3 第一版已建立实体 combat event；后续要避免旧 operation `ATTACK` 继续成为 AI/玩家进攻主路径。

## 验证记录

- `npm test -- tests/game/totalWarSandboxMissionSystem.test.js tests/game/realtimeSimulationEngine.test.js tests/game/totalWarSandboxSchema.test.js`：31 项通过。
- `npm run lint`：通过。
- `npm test`：180 项通过。
- `npm run build`：通过。
- `npm test -- tests/game/playerCommandIntentAdapter.test.js tests/game/totalWarSandboxMissionSystem.test.js tests/game/realtimeSimulationEngine.test.js tests/store/playerActionPanelSelectors.test.js`：33 项通过。
- `npm test`：185 项通过。
- `npm test -- tests/game/actionValidation.test.js tests/game/playerCommandIntentAdapter.test.js tests/game/realtimeSimulationEngine.test.js tests/store/playerActionPanelSelectors.test.js tests/services/gameLoopController.test.js`：34 项通过。
- `BASE_URL=http://127.0.0.1:5175 npm run playwright:smoke`：通过。
- `BASE_URL=http://127.0.0.1:5175 npm run playwright:action`：通过。
- `npm run lint`：通过。
- `npm test`：189 项通过。
- `npm run build`：通过。
- `npm test -- tests/game/aiCommandIntentAdapter.test.js tests/game/promptGenerator.test.js tests/game/realtimeSimulationEngine.test.js`：30 项通过。
- `npm test`：194 项通过。
- `npm test -- tests/game/totalWarSandboxMissionSystem.test.js tests/game/totalWarSandboxSchema.test.js tests/game/actionValidation.test.js tests/game/playerCommandIntentAdapter.test.js tests/game/aiCommandIntentAdapter.test.js tests/game/promptGenerator.test.js tests/game/realtimeSimulationEngine.test.js`：55 项通过。
- `npm run lint`：通过。
- `npm test`：202 项通过。
- `npm run build`：通过。
