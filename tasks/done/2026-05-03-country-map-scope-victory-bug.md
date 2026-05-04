# 国家地图开局胜利判定 BUG

## 状态

- 当前状态：已完成
- 创建日期：2026-05-03
- 完成日期：2026-05-03
- 优先级：P1
- 关联需求：`docs/requirements/2026-05-03-country-map-scope-victory-bug.md`

## 背景

只要地图范围选择“国家地图”，游戏开局后一号玩家就立刻胜利。该问题会破坏国家地图和行政区块开局的核心玩法，也说明显示范围和游戏世界范围存在错误耦合。

## 根因

`createInitialGameState` 中把 `mapScope=COUNTRY` 解析出的国家领土列表写入 `playableTerritoryIds`，随后又把 `allTerritories` 替换为该列表，导致：

- `state.territories` 只剩显示国家内的领土。
- 一号玩家如果选择国家开局，就拥有显示国家内全部领土。
- `RealtimeSimulationEngine._checkWinCondition` 只看到一个存活势力，于是在首个 tick 触发胜利。

这本质上是“地图显示范围”被误当成“游戏世界范围”。

## 实现结果

- `src/game/utils.js`
  - `state.territories` 始终初始化完整世界领土。
  - `state.playableTerritoryIds` 保持完整可玩世界集合。
  - 新增 `state.mapDisplayTerritoryIds` 表达地图显示裁剪范围。
  - `mapScope=COUNTRY` 不再改写玩家初始拥有范围。
- `src/components/GpuGlobeMap.jsx`
  - scoped 渲染优先读取 `data.mapDisplayTerritoryIds`。
  - 兼容旧字段 `data.playableTerritoryIds`，但不再用它表达国家地图显示范围。
- `src/services/GameLoopController.js`
  - 测试状态输出增加 `mapDisplayTerritoryCount` 和 `winner`。
- `src/i18n/translations.js`
  - 全局设定文案已区分“玩家初始控制”和“地图显示范围”。
  - 中文和英文均已更新。
- `scripts/playwright-map-visual-smoke.mjs`
  - 国家地图选项更新为“国家聚焦地图”。
  - 新增国家聚焦地图不裁剪游戏世界、不立即胜利的浏览器断言。
- `tests/game/utils.test.js`
  - 覆盖国家开局 + 国家聚焦地图不裁剪游戏世界。
  - 覆盖行政区块开局 + 国家聚焦地图不立即胜利。
  - 覆盖指定地图显示国家不改写玩家实际开局范围。
- `tests/game/realtimeSimulationEngine.test.js`
  - 覆盖首个 realtime tick 后仍不触发胜利。

## 待办清单

- [x] 复现并定位 `mapScope=COUNTRY` 的状态差异。
- [x] 修复地图显示范围误影响游戏世界范围。
- [x] 优化全局设定中地图相关文案。
- [x] 补充国家开局 + 国家地图不立即胜利测试。
- [x] 补充行政区块开局 + 国家地图不立即胜利测试。
- [x] 修正 smoke 中错误的 active territory 断言。
- [x] 跑自动化验证。
- [x] 回写结果并迁移任务。

## 验收结果

- 国家聚焦地图只是显示/聚焦范围，不会让一号玩家因为占据整个显示范围而胜利。
- 国家开局和行政区块开局在国家聚焦地图下均不立即胜利。
- 地图 scoped 渲染仍可工作。
- 全局设定文案更明确区分了初始控制范围和地图显示范围。

## 验证情况

- `node --experimental-specifier-resolution=node --test tests/game/utils.test.js`：通过。
- `node --experimental-specifier-resolution=node --test tests/game/realtimeSimulationEngine.test.js`：通过。
- `npm run lint`：通过。
- `npm test`：通过，74 个测试全部通过。
- `npm run build`：通过。
- `npm run playwright:map`：通过。
- `npm run playwright:smoke`：通过。
- `npm run playwright:action`：未通过，原因是脚本仍等待旧玩家操作面板 `MOVE` 按钮；实时制第一阶段当前隐藏玩家操作面板，该脚本需要后续重写为观战 operation 动画验证。

## 后续建议

- 将 `scripts/playwright-action-animation-smoke.mjs` 拆成新的观战动画 smoke，触发 AI operation 或直接注入 operation descriptor，不再依赖旧玩家操作面板。
- 后续如果增加玩家接管功能，再新增单独的玩家 proposal/操作面板 smoke。
