# 任务：3D 全球地图图标贴地图面一致性

关联需求：`docs/requirements/2026-05-04-world-globe-icon-surface-alignment.md`

## 状态

done

## 背景

用户反馈：2D 地图上图标和地图图层已经靠近，但 3D 地图似乎没有。初步排查显示 COUNTRY 分支使用 `preserveAnchorRadius`，WORLD 分支仍使用默认 `1.052` overlay 半径，可能导致斜视视差。

## 计划

1. 对比 2D/3D descriptor 生成路径，确认高度差来源。
2. 调整 WORLD 默认 gameplay overlay 半径到近地表层。
3. 降低行动路径中段 lift，减少高悬浮视觉。
4. 补充 WORLD 默认半径回归测试。
5. 跑 lint/test/build/Playwright 验证。
6. 回写需求和任务，并完成后迁移到 done。

## 验收

- 3D WORLD 的首都 marker、玩法 icon、行动端点不再高悬浮。
- 2D COUNTRY 拖动对齐回归不受影响。
- 自动化验证通过。

## 进度记录

- 2026-05-04：任务创建，准备进入代码排查与修复。
- 2026-05-04：完成排查。根因是 WORLD 默认 overlay 半径仍为 `1.052`，而 COUNTRY 已保留贴地图面 anchor 半径。
- 2026-05-04：将 `DEFAULT_OVERLAY_RADIUS` 调整为 `1.018`，并将行动路径 lift 降为 `0.018`。
- 2026-05-04：新增 WORLD 默认 overlay 近地表单元测试。
- 2026-05-04：验证通过：`tests\three\globeGameplayLayers.test.js`、`npm run lint`、`npm test`、`npm run build`、`npm run playwright:map`、`npm run playwright:smoke`。
- 2026-05-04：补充运行 `npm run playwright:action`，失败原因是旧脚本仍寻找隐藏的玩家操作面板 `MOVE` 按钮；记录为后续脚本维护项，不作为本轮 3D overlay 验收失败。

## 实现结果

- 3D WORLD 的首都 marker、玩法 icon、行动端点不再使用高悬浮半径。
- 行动路径仍保留轻微中段弧线，避免完全贴面后难以读出行动方向。
- COUNTRY screen-space icon overlay 既有对齐回归保持通过。

## 遗留事项

- WORLD 模式仍使用 GPU point sprite，极端斜视角仍会有少量透视感；如需完全消除，需要后续实现全球 screen-space icon overlay 与密度聚合。
- `playwright:action` 仍是旧回合制/玩家操作面板验证脚本，需要后续改造为实时 operation 动画脚本。
- 已创建后续 backlog：`tasks/backlog/2026-05-04-realtime-operation-animation-smoke.md`。
