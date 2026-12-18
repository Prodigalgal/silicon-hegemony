# 实时制存档、退出、地块详情与玩家控制增强

## 背景

当前项目已经切换为本地单机实时制沙盘，玩家操作也重新接入 proposal/admission 链路。现阶段还缺少完整的游戏生命周期能力：玩家无法退出到主菜单后继续读档，hover 地块信息过重遮挡地图，点击地块后的详细情报和玩家控制之间也没有形成稳定联动。

## 目标

- 增加退出游戏功能，退出前必须保存，保存成功后返回主菜单。
- 增加本地多槽位存档功能，支持游戏内保存/读取和主菜单读取。
- 将 hover 地块信息改为简要卡片，完整地块详情改为点击后底部抽屉展示。
- 增强实时制玩家控制，让选中地块可生成上下文操作草案，并继续走 admission 校验。

## 范围

- 存档第一阶段只支持本地单机实时制，不支持 online。
- 存档使用浏览器 `localStorage`，默认 5 个槽位。
- 存档保存 `game`、暂停状态、地图模式、选中地块、语言和 AI 配置快照。
- 存档不保存 hover 状态、动画队列、旧 `history` 快照。
- 读档后默认暂停，避免刚加载完成立刻推进模拟。
- 地块详情底部抽屉显示地堡、防御、补给、工业、军力、经济、网络/间谍等完整字段。

## 方案

1. 新增 `saveGameStorage` 服务，统一处理槽位读取、写入、删除、摘要和版本化 payload。
2. 扩展 `gameSlice`，增加 `gameLoadedFromSave` 和玩家操作 draft 状态；读档时清理 transient animation，并修正残留 `thinking` AI 状态。
3. 扩展 `GameProvider` 和 client 接口，提供 `loadSavedGame(slotId)` 与 `exitToMainMenu()`。
4. 在主菜单和游戏内 HUD 增加存档/读档入口；退出按钮打开“保存并退出”流程。
5. 将 `GameMap` hover 改成简卡，并新增底部 `TerritoryDetailsDrawer` 读取 Redux 选中地块。
6. 增强 `PlayerActionPanel`，读取选中地块与 draft，提供上下文默认参数和快捷操作。

## 风险

- `game` state 较大，`localStorage` 可能接近容量上限；需要控制槽位数量并避免保存历史快照。
- 读档时如果 AI 正在 thinking，旧异步请求可能晚到；读档恢复需要把当前 state 的 thinking 标记改为 cooldown/idle，并让后续 admission 继续保护状态。
- hover 简化后不能丢失关键信息；完整信息必须在底部抽屉可见。
- 玩家快捷操作不能绕过规则，必须继续经过 admission。

## 验收标准

- 游戏内能保存到指定槽位、读取指定槽位、保存并退出到主菜单。
- 主菜单能读取本地存档进入游戏，读档后默认暂停。
- hover 只显示简要卡片，不再遮挡地图大面积区域。
- 点击地块显示底部详情抽屉，点击空白区域关闭。
- 底部详情抽屉能看到地堡、防御工事、补给仓、军力、工业等详细字段。
- 玩家控制面板能从选中地块生成实时操作草案，提交后展示 accepted/deferred/rejected 原因。
- 验证通过 `npm run lint`、`npm test`、`npm run build` 和相关 Playwright smoke。

## 实施记录

- 状态：已完成。
- 完成任务文件：`tasks/done/2026-05-04-save-exit-territory-control.md`。

### 已实现

- 新增 `src/services/saveGameStorage.js`，提供 5 槽位 `localStorage` 存档、读取、覆盖、删除、摘要生成和版本化 payload。
- 扩展 store/client/provider，新增 `gameLoadedFromSave(payload)`、`loadSavedGame(slotId)`、`exitToMainMenu()` 与 AI 配置快照读取。
- 读档时清空 transient animation，默认暂停模拟，并把残留 `thinking/ready` AI 状态恢复为可继续调度的 cooldown，避免读档后卡死。
- 主菜单新增读取存档入口；游戏内新增保存、读取、保存并退出入口。退出流程为保存成功后重置本局并返回主菜单。
- hover 地块信息已收敛为简要卡片；点击地块后改由底部详情抽屉展示完整字段，包括地堡、防御、补给、工业、军力、经济、网络/间谍和相关 operation。
- 玩家控制面板接入选中地块与 `playerActionDraft`，支持从详情抽屉生成建设、招募、攻击、侦察、间谍等上下文操作草案，并继续走 realtime proposal/admission。
- 新增 `src/game/playerActionCatalog.js`，让玩家操作面板覆盖已有 action handler，避免 UI 遗漏已实现规则能力。

### 验证结果

- `npm run lint`：通过。
- `npm test`：通过，102 个测试通过。
- `npm run build`：通过。
- `npm run playwright:smoke`：通过。
- `npm run playwright:map`：通过，覆盖 hover 简卡、点击详情抽屉、空白点击关闭、缩放与地图图层 smoke。
- `npm run playwright:action`：通过，确认实时 action/operation 链路仍可运行。
- 手动浏览器验证：游戏内保存、保存并退出、主菜单读档、读档后默认暂停、AI thinking 状态恢复为 cooldown 均可用。

### 遗留与后续建议

- 存档第一阶段仍是本地浏览器 `localStorage`，暂不支持 online、云同步或跨浏览器迁移。
- 旧 replay/history 快照未进入存档 payload；如后续需要战局回放，应单独设计轻量事件流存档，而不是直接保存完整历史。
- build 后如果 dev server 保留旧 Next 开发缓存，Playwright 可能遇到临时 500；本轮通过重启 5174 dev server 后复测通过。
