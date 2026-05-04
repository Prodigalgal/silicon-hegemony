# 国家聚焦图标投影修复、移除变速与 HUD 游戏化

## 状态

- 当前状态：已完成
- 创建日期：2026-05-03
- 完成日期：2026-05-03
- 优先级：P0
- 关联需求：`docs/requirements/2026-05-03-country-focus-icons-speed-hud-polish.md`

## 背景

国家聚焦地图已经隐藏完整球体，但图标仍是 3D billboard，所以在斜视摄像机下仍会漂移。用户也明确要求删除变速功能，并希望 UI/UX 更接近市面上的战略游戏。

## 待办清单

- [x] 梳理变速 UI、状态栏、图标 layer 和 HUD 样式路径。
- [x] 删除用户可见变速控制与顶部倍速 chip。
- [x] 保留暂停/继续、重置和默认实时速度。
- [x] 实现 COUNTRY 模式 2D DOM icon overlay。
- [x] COUNTRY 模式禁用 3D gameplay icon layer，避免双重绘制。
- [x] 使用现有 MUI icons 替换 shader 手绘图标。
- [x] 更新地图 smoke hook，确认 COUNTRY 使用 screen-space icon overlay。
- [x] 美化顶部状态条、底部模式栏、左右面板和按钮风格。
- [x] 运行 lint/test/build/Playwright 验证。
- [x] 回写需求、任务和 progress。

## 验收标准

- 界面不再出现变速控制。
- COUNTRY 图标不再有明显斜视漂浮。
- 图标使用真实 icon glyph，语义更清晰。
- HUD 更像实时战略观战终端。
- 文档与任务完成回写并迁移到 done。

## 实现结果

- 顶部状态条移除倍速，改为 `Ops {count}`。
- 右侧控制面板删除 0.5x/1x/2x/4x/8x/16x 按钮。
- COUNTRY 模式 gameplay icon 改为 screen-space DOM overlay，使用 MUI icon。
- COUNTRY 模式关闭 3D gameplay point sprite。
- 地图模式栏图例改为真实 icon glyph。
- HUD CSS 增加战术扫描线、切角、状态灯和模块化面板样式。
- Playwright smoke 增加变速 UI 不可见断言和 screen-space icon 断言。

## 验证结果

- `npm run lint` 通过。
- `node --experimental-specifier-resolution=node --test tests\three\globeGameplayLayers.test.js tests\game\realtimeSimulationEngine.test.js tests\game\promptGenerator.test.js` 通过，23 个测试通过。
- `npm test` 通过，80 个测试全部通过。
- `npm run build` 通过。
- `npm run playwright:map` 通过。
- `npm run playwright:smoke` 通过。
- 视觉复核截图：`country-focus-icons-hud-polish.png`。

## 遗留问题

- WORLD 模式仍保留 3D GPU point sprite 图标。
- COUNTRY 图标高密度场景后续可继续做聚合、分级显示或按地图模式过滤。
