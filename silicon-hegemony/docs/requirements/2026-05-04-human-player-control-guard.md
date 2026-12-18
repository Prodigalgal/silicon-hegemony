# 人类玩家控制边界与观战面板隐藏

## 背景

实时制玩家操作回归后，`PlayerActionPanel` 和地块详情快捷操作会读取 `isHuman` faction 作为玩家阵营。但当前实现存在一个危险兜底：如果本局没有人类玩家，会退回到第一个 faction。这样在纯 AI 看海模式下，人类仍可能通过右侧指挥面板或地块详情按钮向 AI 阵营提交玩家 operation。

这与核心玩法定位冲突：看海模式可以没有人类玩家；AI 阵营只能由 AI 调度和规则系统控制，不能被人类操作面板接管。

## 目标

- 人类玩家只能控制 `isHuman === true` 的 faction。
- 没有人类玩家时，不显示右侧人类玩家控制面板。
- 没有人类玩家时，地块详情抽屉只显示信息，不显示“建设/攻击/侦察/间谍”等玩家快捷操作。
- `submitPlayerOperations` 入口增加规则级防护，拒绝向 AI faction 或不存在的 faction 提交玩家指令。
- 纯 AI 看海模式仍保留全局、图表、势力详情、事件日志等观战信息。

## 方案

1. 新增 selector：
   - `selectHumanFactions`
   - `selectPrimaryHumanFaction`
   - `selectHasHumanPlayer`
2. `PlayerActionPanel`：
   - 移除“找不到 human 就取第一个 faction”的兜底。
   - 没有人类 faction 时返回 `null`，并清理草案与 staged actions。
   - 提交前再次校验 `activeFaction.isHuman`。
3. `InfoPanel`：
   - 根据 `selectHasHumanPlayer` 决定是否渲染“指挥/Command”标签和 `PlayerActionPanel`。
   - 没有人类玩家时，`playerActionDraft` 不再自动切到隐藏的指挥页。
4. `GameMap / TerritoryDetailsDrawer`：
   - 地块详情只传入 human faction，不再 fallback 到 AI faction。
   - 没有人类玩家时隐藏快捷操作按钮，保留地块完整详情。
5. `submitPlayerOperations` thunk：
   - 检查目标 faction 是否存在且 `isHuman === true`。
   - 不满足时 `rejectWithValue`，避免绕过 UI 的程序调用误控 AI。

## 范围

- 本轮只处理本地实时制玩家控制边界。
- 不恢复回合制入口。
- 不处理 online 多人模式。
- 不改变 AI 自己的 operation admission 流程。

## 风险

- 如果存档中没有 human faction，读档后必须保持纯观战状态，不能因为旧 UI 状态恢复出控制面板。
- 地块详情抽屉要继续能展示 AI 阵营地块信息，不能因为隐藏快捷操作而丢失详情。
- 现有 Playwright smoke 默认可能依赖人类玩家指挥标签，需要只在有人类玩家时保留原路径。

## 验收标准

- 纯 AI 局右侧不显示“指挥/Command”标签，也不显示 `PlayerActionPanel`。
- 纯 AI 局点击地块详情时，没有玩家快捷操作按钮。
- 纯 AI 局即使手动 dispatch `submitPlayerOperations` 指向 AI faction，也会被拒绝。
- 有 human faction 的局仍显示玩家控制面板，既有实时玩家操作路径不回退。
- `npm run lint`、`npm test`、`npm run build` 通过。

## 实现结果

- 新增 `selectHumanFactions`、`selectPrimaryHumanFaction`、`selectHasHumanPlayer`，统一判断人类玩家是否存在。
- `PlayerActionPanel` 移除 fallback 到第一个 faction 的逻辑；没有 human faction 时不渲染控制面板，并清理无法使用的玩家草案。
- `InfoPanel` 改为动态 tab：纯 AI 局只显示“全局 / 图表 / 势力”，不再显示“指挥/Command”。
- `TerritoryDetailsDrawer` 只在存在 human faction 时显示快捷操作按钮；纯 AI 局保留地块详情但不生成玩家 draft。
- `submitPlayerOperations` thunk 增加 `isHuman` 校验，拒绝向 AI faction 或不存在的 faction 提交玩家指令。
- `RealtimeSimulationEngine.submitPlayerOperations` 增加兜底防护，直接调用 engine 控制 AI faction 时不会创建 operation，并写入拒绝反馈。

## 验证记录

- `npm test -- tests/store/selectors.test.js tests/store/gameSlice.test.js tests/game/realtimeSimulationEngine.test.js` 通过。
- `npm run lint` 通过。
- `npm test` 通过，115 个测试通过。
- `npm run build` 通过。
- 浏览器纯 AI 局复核：右侧 tabs 只有“全局 / 图表 / 势力”，没有“指挥”，`player-action-panel` 不存在。
- 首次 `npm run playwright:smoke` 遇到 Next dev server 旧构建缓存引用 `.next` chunk 的 500；重启 dev server 后 `npm run playwright:smoke` 通过。

## 遗留与后续建议

- 浏览器纯 AI 复核时，默认 AI 网关请求返回 401，提示当前 key 被服务端判定无效；这不影响本轮控制边界，但会影响 AI 正常思考。
- 后续如果新增地图右键菜单、快捷键或多选批量指挥，也必须复用 human faction selector 和 `submitPlayerOperations` 的 `isHuman` 防护。
