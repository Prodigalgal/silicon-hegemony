# CSS 动画反馈与 HUD 第一轮优化任务

## 状态

- 当前状态：已完成
- 创建日期：2026-05-02
- 优先级：P0
- 关联需求：`docs/requirements/2026-05-02-gpu-gameplay-visual-ux-roadmap.md`

## 背景

用户决定：动画素材先不用图片生成，先用 CSS 绘制。当前应优先推进不依赖外部图片素材的游戏功能、画面和 UI/UX 优化。

当前主界面已有 GPU globe、左右 HUD、底部地图模式栏和缩放控件，但缺少轻量的状态变化反馈；部分面板是固定大块 HUD，对地图可视区域有遮挡。

## 目标

1. 用 CSS/DOM 实现第一批轻量动画反馈，不依赖位图素材。
2. 优化 HUD 的视觉层级与操作反馈，减少“静态后台面板”感。
3. 保持地图画面为主，动画不遮挡核心视野。
4. 支持 `prefers-reduced-motion`，为后续 VFX 档位做铺垫。

## 本轮范围

- 主游戏 HUD 第一轮 polish：
  - 左右面板增加更清晰的玻璃/扫描线边缘和轻量进入动画。
  - 当前回合/当前势力状态做更明确的状态条。
  - 底部地图模式栏加入切换动效和活跃态反馈。
- CSS 事件反馈：
  - 回合变化时显示短暂 pulse。
  - 结束回合按钮点击时提供明确 loading/press 反馈。
  - 地图模式切换时给工具栏增加短暂 active ripple。
- 不依赖图片素材，不新增外部动画库。

## 非目标

- 本轮不生成图片素材。
- 本轮不实现完整 GPU 行动路径动画。
- 本轮不大改游戏规则和行动系统。

## 验收标准

- 不使用图片素材即可看到明显但克制的动画反馈。
- HUD 不遮挡地图中心关键区域。
- 中英文 UI 不溢出。
- `prefers-reduced-motion` 下非必要动画关闭或弱化。
- `npm run test`、`npm run lint`、`npm run build`、`npm run playwright:smoke`、`npm run playwright:map` 通过。

## 待办清单

- [x] 梳理现有 `GameView`、`MapControls`、`InfoPanel` 的 HUD 结构。
- [x] 添加 CSS 动画与主题变量。
- [x] 接入回合/势力状态条。
- [x] 优化地图模式栏 active/hover/press 状态。
- [x] 增加 reduced-motion 降级。
- [x] 浏览器截图复查。
- [x] 回写任务与路线图。

## 实现结果

- 已修改 `styles/globals.css`：
  - 新增 HUD 主题变量。
  - 新增 `game-status-strip` 战情状态条样式。
  - 新增 HUD 面板进入动画、扫描线、地图模式栏 sweep、选中 pulse、结束回合按钮 press/shine。
  - 新增 `prefers-reduced-motion` 降级。
- 已修改 `src/components/GameView.jsx`：
  - 新增顶部轻量战情状态条，显示当前回合、当前势力和阶段。
  - 左右 HUD 面板接入 CSS class，保留边缘布局，不遮挡地图中心。
- 已修改 `src/components/MapControls.jsx`：
  - 地图模式栏接入 active/hover/selected 动效。
- 已修改 `src/components/PlayerActionPanel.jsx`：
  - 结束回合按钮接入轻量 press/shine 反馈。
- 已修改 `src/i18n/translations.js`：
  - 补充战情状态条与阶段文案的中英文翻译。

## 验证情况

- `npm run test`：通过，45 个测试全部通过。
- `npm run lint`：通过。
- `npm run build`：通过。
- `npm run playwright:smoke`：通过，`Canvas count: 1`。
- `npm run playwright:map`：通过，`Canvas=1440x900, zoom=93->99/99/100, brightRatio=0.7003, chromaRatio=0.5107, dragDiff=0.0358`。
- Browser 截图复查：状态条和 HUD 动效不遮挡地图中心；console 无 warning/error。

## 结论

- 第一轮 CSS/代码绘制动画反馈已完成。
- 图片素材任务已退回 backlog，不再阻塞当前 UI/UX 与动画推进。
- 下一阶段建议推进 `GPU 行动动画层任务`，将 `animationQueue` 的移动/攻击事件转为地图上的行动线和冲击反馈。
