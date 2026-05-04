# 实时制存档、退出、地块详情与玩家控制增强

## 关联需求

- `docs/requirements/2026-05-04-save-exit-territory-control.md`

## 状态

- 已完成，待迁移到 `tasks/done/`

## 任务清单

- [x] 新增本地多槽位存档服务与测试。
- [x] 扩展 store/client/provider，支持读档、退出到主菜单和保存 AI 配置快照。
- [x] 增加主菜单和游戏内保存/读取/保存并退出 UI。
- [x] 将 hover 改为简要卡片，新增点击地块底部详情抽屉。
- [x] 增强玩家控制面板，支持选中地块上下文草案与快捷操作。
- [x] 补充单元测试、浏览器 smoke，并回写需求和任务结果。

## 验收

- [x] 保存、读取、退出、主菜单读档流程可用。
- [x] 读档后默认暂停，且不会残留永久 thinking AI。
- [x] hover 简卡不遮挡地图，完整详情只在底部抽屉展示。
- [x] 选中地块快捷操作仍走 realtime proposal/admission。
- [x] `npm run lint`、`npm test`、`npm run build`、Playwright smoke 通过或记录明确原因。

## 实施备注

- 本轮不实现 online 存档。
- 本轮不保存旧 `history` 快照，避免浏览器存储容量风险。
- 已新增 `saveGameStorage`、`SaveLoadDialog`、`playerActionCatalog`，并扩展 `GameProvider`、`LocalGameClient`、`gameSlice`、`InfoPanel`、`GameMap`、`PlayerActionPanel`。
- 已通过 `npm run lint`、`npm test`、`npm run build`、`npm run playwright:smoke`、`npm run playwright:map`、`npm run playwright:action`。
- build 后 dev server 曾出现旧缓存 500，已通过重启 5174 dev server 后复测通过。
