# 任务：实时 operation 动画 Playwright 验证脚本

关联背景：`docs/requirements/2026-05-04-world-globe-icon-surface-alignment.md`

## 状态

- 状态：superseded（旧方案归档）
- 2026-12-17 复核：旧 operation/job 计数与 GPU action path 不是现行像素沙盘验收入口，改用本地战略目标和实体动作 smoke。

## 背景

在 3D 全球地图图标贴地图面验证中，补充运行 `npm run playwright:action` 时发现该脚本仍依赖旧玩家操作面板：

- 等待 `MOVE` 按钮。
- 点击“添加至计划”。
- 点击“结束回合”。

实时看海阶段已经隐藏玩家操作面板并移除回合入口，因此该脚本不再能覆盖当前主路径。

## 目标

- 将旧 action smoke 改造成实时 operation 动画验证。
- 验证 AI/local fallback 创建 operation 后，GPU action path/target pulse 可以渲染、完成并清理队列。
- 不重新启用旧玩家操作面板或回合制入口。

## 建议方案

1. 启动本地实时看海游戏。
2. 等待 `operationCounts.running` 或 `operationCounts.queued` 出现。
3. 捕获动画期间 canvas 状态和 `render_game_to_text`。
4. 等待 operation/job 完成，确认 completed count 增长。
5. 校验 console error 为 0，canvas 数量为 1。

## 验收

- 新脚本不依赖 `MOVE`、`添加至计划`、`结束回合`。
- 新脚本可在实时主循环下稳定通过。
- 如保留 `npm run playwright:action`，其语义应改为实时 operation 动画 smoke。
