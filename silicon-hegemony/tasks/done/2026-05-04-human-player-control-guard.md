# 任务：人类玩家控制边界与观战面板隐藏

关联需求：`docs/requirements/2026-05-04-human-player-control-guard.md`

## 状态

done

## 背景

用户指出：

1. 人类玩家不能控制 AI 的阵营。
2. 如果全场都没有人类玩家，则侧边可以不需要出现人类玩家的控制面板。

当前实时制玩家操作 UI 存在 fallback 到第一个 faction 的逻辑，纯 AI 看海模式下会误把 AI 阵营暴露给人类控制。

## 计划

1. 创建本地需求文档与任务文件，明确控制边界。
2. 新增 human faction selector，统一判断是否存在人类玩家。
3. 修改 `PlayerActionPanel`，移除 AI fallback，并在无 human faction 时隐藏。
4. 修改 `InfoPanel`，无 human faction 时隐藏“指挥/Command”标签和控制面板。
5. 修改地块详情抽屉，无 human faction 时不显示快捷操作。
6. 修改 `submitPlayerOperations` thunk，拒绝向 AI faction 提交玩家指令。
7. 补测试并运行 lint/test/build。
8. 回写需求和任务，完成后迁移到 `tasks/done/`。

## 验收

- 纯 AI 局没有人类控制面板。
- 纯 AI 局地块详情没有玩家快捷操作。
- `submitPlayerOperations` 不能控制 AI faction。
- 有 human faction 时玩家操作功能保持可用。

## 进度记录

- 2026-05-04：任务创建，已确认主要风险来自 `PlayerActionPanel` 与地块详情抽屉的 AI fallback。
- 2026-05-04：已新增 human faction selectors，统一避免把第一个 AI faction 当作玩家控制势力。
- 2026-05-04：已隐藏纯 AI 局的“指挥/Command”标签和 `PlayerActionPanel`。
- 2026-05-04：已隐藏纯 AI 局地块详情抽屉中的玩家快捷操作。
- 2026-05-04：已在 thunk 和 engine 两层阻止玩家指令提交到 AI faction。

## 实现结果

- 纯 AI 看海局不再出现人类玩家控制面板。
- 玩家控制面板只绑定 `isHuman === true` 的 faction。
- 直接调用 `submitPlayerOperations` 指向 AI faction 会被拒绝，不会创建 operation。
- 有 human faction 的既有实时玩家操作路径保持可用。

## 验证记录

- `npm test -- tests/store/selectors.test.js tests/store/gameSlice.test.js tests/game/realtimeSimulationEngine.test.js` 通过。
- `npm run lint` 通过。
- `npm test` 通过，115 个测试通过。
- `npm run build` 通过。
- 纯 AI 浏览器复核通过：右侧无“指挥/Command”，无 `player-action-panel`。
- `npm run playwright:smoke` 首次因旧 dev server 缓存 500 失败；重启 dev server 后通过。

## 后续建议

- 新增任何玩家操作入口时，必须复用 `selectPrimaryHumanFaction` 或 `selectHasHumanPlayer`，不要自己实现 faction fallback。
- 当前默认 AI key 在浏览器复核时返回 401，需要后续单独处理 AI 网关配置可用性。
