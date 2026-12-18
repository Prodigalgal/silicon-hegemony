# 全面战争沙盒 Phase 0：架构冻结与数据契约

## 状态

- 状态：done（原阶段完成）
- 2026-12-17 复核：Phase 0 架构与数据契约已有 schema、保存兼容和回归记录。
- 创建日期：2026-05-26
- 优先级：P0
- 关联需求：`docs/requirements/2026-05-26-total-war-sandbox-roadmap.md`

## 背景

游戏方向升级为全面战争沙盒后，旧的地块级军队数值和 operation 一次性结算不再适合作为核心真相。需要先冻结实体、Mission、战斗、占领和渲染的边界，避免后续实现时在 UI、AI、engine、renderer 之间来回返工。

## 目标

- 明确 `WorldEntity`、`Unit`、`Vehicle`、`Building`、`Mission`、`CombatEvent`、`OccupationState` 的基础 schema。
- 明确实体 state 放在 Redux、engine 内部 state 或外部 simulation store 的位置。
- 明确旧 `territory.army.regulars/militia` 的迁移策略。
- 明确 AI command intent 到 Mission 的转换边界。
- 明确渲染 descriptor 与权威实体 state 的同步频率。

## 计划

1. [x] 盘点当前依赖 `territory.army`、工厂、补给、operation/job 的代码和测试。
2. [x] 编写实体/建筑/Mission/战斗/占领 schema 草案。
3. [x] 设计 state layout：
   - `entities.byId`
   - `entities.byTerritoryId`
   - `entities.byFactionId`
   - `missions.byId`
   - `missions.byFactionId`
   - `missions.byTerritoryId`
   - `combatEvents.recent`
   - `occupation.byTerritoryId`
4. [x] 设计 save/load 版本迁移字段。
5. [x] 设计 AI command intent schema 和 validator 输入输出。
6. [x] 设计 renderer descriptor：
   - unit descriptors
   - vehicle descriptors
   - building descriptors
   - mission descriptors
   - projectile/effect descriptors 后续 Phase 3 跟随 combat event 落地
7. [ ] 输出测试矩阵和阶段门禁。

## 实施记录

### 2026-05-26

- 已盘点旧运行时依赖：`territory.army` 仍被 `utils`、action validation、movement/battle handlers、turn/realtime engine、prompt、selectors 和多组测试使用，本阶段不直接删除。
- 新增 `src/game/totalWarSandboxSchema.js` 作为全面战争沙盒权威状态契约：
  - `WorldEntity` 覆盖 unit、vehicle、building 三类实体。
  - `Mission` 独立索引 `byId`、`byFactionId`、`byTerritoryId`。
  - `CombatEvent`、`OccupationState`、`CommandIntent` 先落结构和 validator。
  - `summarizeTerritoryEntities()` 提供地块面板未来替代军队数值的实体统计入口。
- `createInitialGameState()` 已挂载空 `totalWarSandbox` 状态根，旧玩法逻辑继续由现有字段驱动。
- 新增 `tests/game/totalWarSandboxSchema.test.js`，覆盖空状态、初始状态接入、实体规范化、实体索引、Mission 索引、地块实体统计、AI intent validator、占领进度规范化。
- 验证通过：
  - `npm test -- tests/game/totalWarSandboxSchema.test.js tests/game/utils.test.js`，23 项通过。
  - `npm run lint`
  - `npm test`，165 项通过。

### 2026-05-26 save/load 与 renderer descriptor

- 新增 `normalizeTotalWarSandboxState()`，用于旧存档和损坏索引的迁移兜底：
  - 缺失 `totalWarSandbox` 时补空状态根。
  - 以 `entities.byId` / `missions.byId` 为真相重建 territory/faction 索引。
  - 丢弃未知 entity type、未知 mission type 等损坏记录。
- `sanitizeGameForSave()` / `sanitizeGameForLoad()` 已统一调用 sandbox 规范化，保证新旧存档都带 `schemaVersion=1`。
- 新增 `src/three/totalWarSandboxDescriptors.js`：
  - 从权威 `totalWarSandbox` 派生 `entityDescriptors` 和 `missionDescriptors`。
  - descriptor 只保存渲染所需字段、位置、颜色、状态 code、hp ratio，不成为玩法真相。
  - 支持 `allowedTerritoryIds`，和现有国家聚焦地图范围一致。
- 新增 `tests/three/totalWarSandboxDescriptors.test.js`，覆盖实体/任务 descriptor、死亡实体过滤、完成任务过滤和地图范围裁剪。
- 验证通过：
  - `npm test -- tests/game/totalWarSandboxSchema.test.js tests/services/saveGameStorage.test.js tests/three/totalWarSandboxDescriptors.test.js`，15 项通过。

## 验收标准

- 形成可执行 schema 文档或 ADR。
- 明确哪些旧字段保留、派生、废弃。
- 明确第一版实体数量预算和 tick 频率。
- 明确 Phase 1-3 的最小可用测试用例。
- 不改玩法逻辑也可以通过 `npm run lint`、`npm test`。

## 风险

- schema 过度设计会拖慢实现。
- schema 太薄会导致后续 AI、渲染、存档重复返工。
- 需要主动约束 P0，不把所有兵种和经济系统一次性塞进去。
