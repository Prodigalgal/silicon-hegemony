# P7 外交与战争目标

- 状态：in-progress（民用子项）
- 2026-12-17 复核：原正文状态是 pending，完整目标、反馈与验收没有闭环证据；回待办，不改玩法。
- 创建日期：2026-06-06
- 优先级：P2
- 父任务：`tasks/in-progress/2026-06-06-grand-fusion-sandbox-strategy-parent.md`
- 关联需求：`docs/requirements/2026-06-06-grand-fusion-sandbox-strategy-requirements.md`

## 目标

把战争从“相邻地块能打就打”升级为目标驱动：势力知道为什么开战、为什么停火、为什么进行制裁/威慑/防御，并把这些目标反馈给玩家。

## 当前基础

- `ASSAULT` Mission 已能执行相邻进攻、持续交火、撤退和占领/争夺。
- `STRATEGIC_STRIKE` 已有第一版远程打击，但 AI 仍不应自动滥用。
- 本地规则和 LLM prompt 已有 CommandIntent 契约，但外交/战争目标仍缺状态真相。

2026-12-17 复核：[外交引擎](../../../silicon-hegemony-core/src/game/diplomacySystem.js)已有关系、停火和目标数据，[现行界面](../../../silicon-hegemony-WebGL/src/components/InfoPanel.jsx)已展示关系及目标列表，不能再按零基础开工。仍需核对制裁是否有独立政策与规则，以及目标完成/失败原因是否能贯通现行沙盘与玩家界面；这部分未确认不是仅余联调。

## 第一刀范围

- 外交状态：
  - `peace`
  - `tension`
  - `war`
  - `ceasefire`
  - `alliance`
  - `sanctions`
- 战争目标：
  - border pressure
  - resource claim
  - facility strike
  - deterrence
  - defensive buffer
- 事件：
  - tension increased
  - war declared
  - ceasefire proposed
  - war goal achieved/failed
- AI/本地规则输入：
  - 不同外交状态允许不同 CommandIntent。
  - `STRIKE` 必须要求战争/报复/威慑条件。

## 验收

- [ ] 至少一种战争目标能驱动本地规则选择 Mission。
- [ ] 达成目标或战损过高时能产生停火/降级事件。
- [ ] 玩家能在 UI 或 `render_game_to_text()` 看到战争目标和进度。
- [ ] LLM prompt 和本地规则读取同一 diplomacy summary。
- [ ] 单元测试覆盖开战、停火、目标达成和非法战略打击拒绝。

## 建议写入范围

- `src/game/diplomacySystem.js`
- `src/game/localCommandPlanner.js`
- `src/game/promptGenerator.js`
- `src/engine/RealtimeSimulationEngine.js`
- `src/store/renderSnapshotSelectors.js`
- `tests/game/diplomacySystem.test.js`
- `tests/game/localCommandPlanner.test.js`

## 风险

- 外交系统不要先做复杂条约 UI；第一刀要先做状态真相和约束。
- 战略打击必须受到外交/升级风险约束，否则会破坏游戏节奏。

## 2026-12-17 开启推进

接续既有民用贸易协议：短暂停止游戏内贸易收益，可提前撤回，按模拟时间到期，不改关系、通行或实体粮药调拨。只做民用外交，不把原攻防目标当作联调完成。

### 实施证据

既有合法贸易协议可暂停 90 个模拟秒。双方独立作出决定，只能撤消本人暂停，倒计时结束后由同一经济规则自动恢复；经济证据为两方贸易额外收益 17/11 → 0/0 → 17/11，未改关系状态、实体库存和救援。生产 Chromium 从正常读档进入外交关系页，点击暂停后用 Enter 恢复，两次均通过 Worker；未跑联机、旧卡的武器及攻防目标。

## 顺序验收 06：民用贸易目标和回执

- 协定双方各自控制自家授权暂停；权威记录开始、计划到期、有效终止和原因；暂停、调速、冷存重载不改变原期限；协定失效需留独立终态，重签不继承旧周期；未复用旧入口。
- 独立药品货车在暂停期间实收 5，贸易收益 24/23→0/0→24/23，通行和实体车队不改。正式中文版键盘及英文窄屏触控均通过实际 Worker 操作、保存和恢复。
- 本地民用子项验收完成，原混合非民用目标、规则联动与跨端验证未做，不因此关闭全卡。证据见 [顺序验收 06](../../docs/reports/2026-12-17-ordered-11-task-closeout.md#06-p7-外交与目标)。
