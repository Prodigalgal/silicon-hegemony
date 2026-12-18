# 全局像素风美术第一刀

- 状态：done（原阶段完成）
- 2026-12-17 复核：全局 UI 第一轮美术样式已有实现、构建与烟测。后续资源和界面工作不是首版验收项。
- 创建日期：2026-06-06
- 优先级：P0
- 关联父任务：`tasks/in-progress/2026-06-06-grand-fusion-sandbox-strategy-parent.md`
- 关联 UI 任务：`tasks/in-progress/2026-06-06-ui-information-architecture.md`

## 目标

把整个游戏从偏通用 Material/HUD 风格推进到现代战争像素风：硬边框、像素字体感、高对比 HUD、地图和图片保持 pixelated，同时不牺牲密集信息可读性。

## 第一刀完成范围

- subagent Einstein `019e9d29-72a7-7511-869d-87c53c34f672` 完成基础视觉层。
- `styles/globals.css` 新增：
  - 像素风视觉 token。
  - 硬边/无圆角 MUI 覆盖。
  - `canvas/img` 的 `image-rendering: pixelated`。
  - HUD、按钮、面板、日志高对比像素边框。
  - 移动端 HUD 收束。
- `src/components/EventLogPanel.jsx` 新增日志 className，供全局 CSS 控制。

## 验证

- subagent 验证：
  - `npm run lint` 通过。
  - `npm run build` 通过。
  - Browser 桌面 `1280x720` 与移动 `390x844` 主界面无 console error/warn。
- 主线程集成验证：
  - `npm run lint` 通过。
  - `npm run build` 通过。
  - `npm test` 通过，260 项通过。
  - V2/legacy browser smoke 已通过，见 `tasks/done/2026-06-06-map-runtime-v2-rebuild.md`。

## 当前边界

- 当前是全局 UI 风格第一刀，不是所有地图图标、地块纹理、单位 sprite、导弹 VFX 都完成像素资产化。
- 下一刀建议做：
  - V2 entity glyph 像素点/图标 atlas。
  - Mission trail 宽线/箭头像素化。
  - 战略导弹发射/拦截/命中像素爆闪。
  - 科技/经济/导弹面板的像素信息架构。
