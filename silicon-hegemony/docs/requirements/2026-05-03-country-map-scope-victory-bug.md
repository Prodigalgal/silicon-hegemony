# 国家地图开局胜利判定 BUG 修复

## 背景

用户反馈：无论开局范围选择“行政区块”还是“国家”，只要地图范围选择“国家地图”，游戏开局后一号玩家就立刻胜利。当前表现说明 `mapScope=COUNTRY` 可能被错误地当成游戏世界裁剪条件，而不是地图显示/镜头范围条件。

## 问题定义

- `startScope` 表示玩家初始拥有范围：
  - `COUNTRY`：玩家拥有一个国家内的行政区块。
  - `TERRITORY`：玩家只拥有一个指定或随机行政区块。
- `mapScope` 表示地图显示/镜头范围：
  - `WORLD`：显示全球地图。
  - `COUNTRY`：优先聚焦/显示一个国家地图。
- 胜利判定必须基于完整游戏世界或明确的胜利规则，而不能因为地图显示范围被缩小就只检查国家地图内的领土。

## 目标

- 修复 `mapScope=COUNTRY` 导致一号玩家开局立即胜利的问题。
- 明确区分：
  - 游戏世界领土集合。
  - 地图显示范围。
  - 玩家初始拥有范围。
- 优化全局设定中的地图相关文案，避免用户把“地图范围”理解为“世界规则范围”。
- 保留国家地图显示能力，但不让它改变胜利判定的领土全集。
- 补充回归测试覆盖：
  - 国家开局 + 国家地图：不应开局胜利。
  - 行政区块开局 + 国家地图：不应开局胜利。
  - 国家地图仍能提供 `playableTerritoryIds` 或显示裁剪信息给地图层。

## 范围

- 排查并修复初始化状态、胜利判定、地图 scoped 渲染之间的耦合。
- 必要时调整 `playableTerritoryIds` 命名或语义，避免和游戏世界范围混淆。
- 更新 smoke 测试中对国家地图的断言，避免再次把“国家地图”误认为“只初始化国家内游戏领土”。
- 更新中文和英文 I18N 文案，让 setup 的含义更明确：
  - `startScope`：玩家初始控制范围。
  - `mapScope`：地图显示范围。
  - `COUNTRY map`：国家聚焦地图，只影响镜头和显示裁剪。

## 非目标

- 不重做完整胜利规则设计。
- 不取消国家地图显示/聚焦功能。
- 不改变 AI 实时主循环。
- 不引入 Pixi 或 SVG fallback。

## 风险

- 如果现有 UI 或测试已经把 `playableTerritoryIds` 当作 active `territories` 数量断言，需要同步修正。
- 如果地图显示裁剪依赖 `data.playableTerritoryIds`，需要保留该字段但避免影响 `state.territories`。
- 如果胜利判定散落在旧回合引擎和实时引擎，需要确认修复覆盖当前主路径。

## 验收标准

- `mapScope=COUNTRY` 不会裁剪 `state.territories` 到单一国家。
- 国家地图仍能显示/聚焦目标国家。
- `startScope=COUNTRY + mapScope=COUNTRY` 开局不立即胜利。
- `startScope=TERRITORY + mapScope=COUNTRY` 开局不立即胜利。
- 全局设定页的地图相关标签能明确表达“控制范围”和“显示范围”的差异。
- 自动化验证通过：`npm run test`、`npm run lint`、`npm run build`、`npm run playwright:map`。

## 实现结果

- 已将 `mapScope=COUNTRY` 从游戏世界裁剪语义中移除：
  - `state.territories` 始终保留完整世界领土集合。
  - `state.playableTerritoryIds` 保持完整可玩世界集合。
  - 新增 `state.mapDisplayTerritoryIds`，仅供地图显示裁剪和国家聚焦使用。
- `GpuGlobeMap` 改为优先使用 `mapDisplayTerritoryIds` 做 scoped 渲染；没有显示裁剪时仍回到完整 catalog。
- `GameLoopController` 的 `window.render_game_to_text` 增加：
  - `mapDisplayTerritoryCount`
  - `winner`
- 已更新全局设定 I18N 文案：
  - `玩家开局` 改为 `玩家初始控制`。
  - `开局范围` 改为 `初始控制范围`。
  - `地图范围` 改为 `地图显示范围`。
  - `国家地图` 改为 `国家聚焦地图`。
  - `国家地图目标` 改为 `显示国家`。
- 已更新 Playwright map smoke，明确断言：
  - 国家聚焦地图不裁剪游戏世界领土。
  - 国家聚焦地图仍裁剪地图显示范围。
  - 开局后 `winner === null`。

## 验证情况

- `node --experimental-specifier-resolution=node --test tests/game/utils.test.js`：通过。
- `node --experimental-specifier-resolution=node --test tests/game/realtimeSimulationEngine.test.js`：通过。
- `npm run lint`：通过。
- `npm test`：通过，74 个测试全部通过。
- `npm run build`：通过。
- `npm run playwright:map`：通过。
- `npm run playwright:smoke`：通过。
- 额外验证 `npm run playwright:action`：未通过，脚本仍等待旧玩家操作面板 `MOVE` 按钮；这与实时制第一阶段隐藏玩家操作面板的当前设定冲突，不属于本轮地图范围修复阻塞。

## 后续建议

- 后续应重写或归档 `scripts/playwright-action-animation-smoke.mjs`，让它验证观战模式的 operation 动画，而不是旧玩家操作按钮。
- 若未来引入“玩家接管/手动 proposal”，再恢复对应玩家操作 smoke。
