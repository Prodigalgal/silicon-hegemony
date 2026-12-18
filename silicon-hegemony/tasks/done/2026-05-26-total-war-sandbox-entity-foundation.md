# 全面战争沙盒 Phase 1：实体基础与开局生成

## 状态

- 状态：done（原阶段完成）
- 2026-12-17 复核：开局实体、地块摘要和持久化均有实现及测试，地图视图也有浏览器核验。
- 创建日期：2026-05-26
- 优先级：P0
- 关联需求：`docs/requirements/2026-05-26-total-war-sandbox-roadmap.md`

## 背景

新方向要求每个地块开局就拥有真实小人、载具和建筑。地块不再展示抽象兵力数值，而是展示当前地块内实体统计。第一阶段先让世界“有实体”，不要求实体立刻替代全部战斗结算。

## 目标

- 开局为每个地块生成基础实体和建筑。
- 地块面板改为展示实体统计。
- 旧军队数值不再作为 UI 主显示。
- 实体拥有稳定 ID、位置、阵营、地块归属和基础状态。

## 计划

1. [x] 新增实体类型定义：
   - infantry
   - militia
   - engineer
   - armored_car
   - tank
   - supply_truck
   - house
   - command_center
   - barracks
   - military_factory
   - civilian_factory
   - supply_depot
   - fortification
   - server_node
2. [x] 新增 `buildInitialTerritoryEntities()`：
   - 根据地块归属、人口、工业、首都、补给、节点等生成实体。
   - 对每个地块设置实体数量上限，避免开局直接爆量。
3. [x] 新增实体索引：
   - byId
   - byTerritoryId
   - byFactionId
4. [x] 新增 `selectTerritoryEntitySummary()`：
   - 小人数量
   - 载具数量
   - 建筑数量
   - 工程单位数量
   - 当前 mission 数量
5. [x] 替换 hover/details 中的军队数值展示。
6. [x] 存档 payload 支持 entities。
7. [x] 补测试覆盖实体生成稳定性和 summary 统计。

## 实施记录

### 2026-05-26

- 新增 `src/game/totalWarSandboxInitialEntities.js`，把开局地块人口、首都、旧军队数值和基础建筑派生成真实 `WorldEntity`。
- `createInitialGameState()` 不再返回空 sandbox，初始化结束时会挂载带实体索引和占领状态的 `totalWarSandbox`。
- 新增 `selectTerritoryEntitySummary()`，作为 UI 替换旧军队数值展示的 selector 入口。
- 新增/更新测试：
  - `tests/game/utils.test.js` 覆盖开局真实实体、首都指挥中心、工程单位、补给车、民兵和占领状态。
  - `tests/game/totalWarSandboxSchema.test.js` 更新为断言初始 sandbox 已带实体，而不是空状态根。
  - `tests/store/selectors.test.js` 覆盖 `selectTerritoryEntitySummary()`。
- 验证通过：
  - `npm test -- tests/game/utils.test.js tests/game/totalWarSandboxSchema.test.js tests/store/selectors.test.js`，29 项通过。

### 2026-05-26 UI 与地图代表点位接入

- `src/store/factionDetailsSelectors.js` 的 controlled territory 快照已挂载 `entitySummary`，并会随 `totalWarSandbox` 实体/Mission 变化刷新签名。
- `src/hooks/useFactionDetailsViewModel.js` 的地块 chip 已从旧驻军数值改为实体、小人、载具、建筑和进行中任务。
- `src/components/GameMap.jsx` 的 hover popover 与 details drawer 已改为展示实体统计，不再主展示 `regulars/militia`。
- `src/three/totalWarSandboxDescriptors.js` 已使用实体 `localX/localY` 错开同地块代表点位，避免所有小人/建筑堆在一个锚点。
- `src/components/GpuGlobeMap.jsx` 已接入 `buildTotalWarSandboxDescriptors()`，新增轻量 `TotalWarEntityLayer`，先在地图上显示代表化小人、载具和建筑点位。
- 新增/更新测试：
  - `tests/store/factionDetailsSelectors.test.js` 覆盖阵营详情地块实体 summary 与 sandbox 变化刷新。
  - `tests/three/totalWarSandboxDescriptors.test.js` 覆盖同地块实体点位错开。
- 验证通过：
  - `npm test -- tests/store/factionDetailsSelectors.test.js tests/three/totalWarSandboxDescriptors.test.js tests/store/selectors.test.js`，14 项通过。
  - `npm run lint`
  - `npm test`，174 项通过。
  - `npm run build`
  - `BASE_URL=http://127.0.0.1:5174 npm run playwright:world-lod`
  - `BASE_URL=http://127.0.0.1:5174 npm run playwright:map`
  - `BASE_URL=http://127.0.0.1:5174 npm run playwright:military-perf`

## 验收标准

- 新开局后每个可玩地块有基础实体或建筑。
- 地块 hover/details 显示实体统计，不再主展示 `regulars/militia`。
- 存档/读档能保留实体。
- `npm run lint`、`npm test`、`npm run build` 通过。
- Browser/Playwright smoke 能进入游戏并查看地块实体统计。

## 风险

- 如果每个地块生成过多实体，会影响存档体积和渲染性能。
- 旧 UI 和 prompt 仍可能读取 `territory.army`，需要阶段性兼容。
