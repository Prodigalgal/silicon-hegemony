# GPU 地图缩放与视角控制需求记录

## 状态

- 当前状态：已完成
- 创建日期：2026-05-01
- 关联任务：`tasks/done/2026-05-01-gpu-map-zoom-and-camera-controls.md`
- 关联需求：`docs/requirements/2026-05-01-gpu-globe-boundary-renderer.md`

## 背景

用户反馈地图缩放也需要完善。当前 GPU globe 只有基础滚轮缩放雏形，缺少明确的相机控制层、可见缩放按钮、键盘操作、移动端双指缩放、重置视角和自动化验证。地图已经确定只保留 GPU globe，因此视角控制需要作为核心交互能力推进。

## 目标

1. 完善 GPU 地图缩放体验。
2. 支持鼠标滚轮、按钮、键盘和触控双指缩放。
3. 增加缩放百分比反馈和一键重置。
4. 保持拖拽旋转、hover/click 和现有 HUD 不被破坏。
5. 扩展 Playwright 地图视觉 smoke，验证缩放能力。

## 范围

- 修改 `src/components/GpuGlobeMap.jsx`：
  - 增加相机距离控制器。
  - 增加缩放控制 UI。
  - 增加键盘和双指缩放输入。
  - 保持 canvas 主体验不被控件遮挡。
- 修改 `scripts/playwright-map-visual-smoke.mjs`：
  - 增加缩放控件或缩放状态验证。

## 非目标

- 本轮不实现地图平移。
- 本轮不恢复行政区面填充。
- 本轮不做相机惯性、轨道控制器或复杂动画曲线。

## 风险

- R3F `Canvas` 的 camera 初始参数不应被当作唯一动态控制入口，需使用明确的相机同步组件。
- 缩放控件如果覆盖地图事件，可能影响拖拽或 hover。
- 双指缩放需要避免与单指拖拽旋转互相误触。

## 验收标准

- 鼠标滚轮可以稳定缩放地球。
- 缩放按钮和重置按钮可用。
- 键盘 `+` / `-` / `0` 可控制缩放。
- 触控双指缩放不会触发错误拖拽。
- `npm run lint`、`npm run build`、`npm run test`、`npm run playwright:smoke`、`npm run playwright:map` 通过。

## 实现结果

- 已新增 GPU 相机距离同步组件 `CameraDistanceController`。
- 已新增地图缩放控件：
  - 放大地图。
  - 缩小地图。
  - 重置地图缩放。
  - 缩放百分比显示。
- 已支持键盘缩放：
  - `+` / `=` / `NumpadAdd` 放大。
  - `-` / `NumpadSubtract` 缩小。
  - `0` / `Home` 重置。
- 已支持触控双指缩放。
- 已修正滚轮缩放为原生非 passive `wheel` 监听，避免 `preventDefault` 控制台报错。
- 已扩展 `scripts/playwright-map-visual-smoke.mjs`：
  - 验证按钮缩放。
  - 验证键盘缩放。
  - 验证滚轮缩放。
  - 验证 canvas 非空、色彩细节和拖拽响应。

## 验证情况

- `npm run lint`：通过。
- `npm run build`：通过。
- `npm run test`：通过，10 个测试全部通过。
- `npm run playwright:smoke`：通过，`Canvas count: 1`。
- `npm run playwright:map`：通过，`zoom=66->75/75/99`、`brightRatio=0.3153`、`chromaRatio=0.0901`、`dragDiff=0.0141`。
