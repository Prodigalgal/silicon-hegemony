# GPU 地图缩放与视角控制任务

## 状态

- 当前状态：已完成（已迁移到 done）
- 创建日期：2026-05-01
- 关联需求：`docs/requirements/2026-05-01-gpu-map-zoom-and-camera-controls.md`
- 关联上游：`tasks/done/2026-05-01-restore-map-visual-quality-and-continue-polish.md`

## 优先级判断

- 优先级：P0
- 原因：缩放是地图的基础操作，直接影响玩家查看边界细节、选择领土和理解全球态势。GPU globe 已成为唯一地图入口，缩放体验必须先稳定。

## 任务目标

1. 增加正式的 GPU 相机距离控制。
2. 支持滚轮、按钮、键盘和触控双指缩放。
3. 提供缩放百分比和重置按钮。
4. 扩展地图视觉 smoke，自动验证缩放状态变化。

## 待办清单

- [x] 创建本地需求文档。
- [x] 创建本地任务文件。
- [x] 实现相机距离同步组件。
- [x] 实现缩放控件 UI。
- [x] 实现键盘缩放。
- [x] 实现触控双指缩放。
- [x] 修正滚轮缩放为非 passive 监听，避免 `preventDefault` 控制台报错。
- [x] 更新 Playwright 地图视觉 smoke。
- [x] 运行验证。
- [x] 回写文档和任务。

## 追加反馈

- 2026-05-01：用户强调滚轮缩放功能也需要加上。
- 当前实现已有 wheel 输入，但 Playwright 地图视觉 smoke 暴露 `Unable to preventDefault inside passive event listener invocation`，需要改为原生非 passive `wheel` 监听，确保滚轮缩放稳定且无控制台错误。

## 技术方案

- 在 `GpuGlobeMap` 中保留 `cameraDistance` 作为 React 状态。
- 新增 `CameraDistanceController`，通过 `useThree()` 明确同步 `camera.position.z`。
- 将缩放逻辑集中到 `adjustCameraDistance` / `resetCameraDistance`，避免 wheel、按钮、键盘和 pinch 各写一套 clamp 逻辑。
- 通过 `IconButton` + `Tooltip` 提供放大、缩小、重置三个控件。
- 使用 `pointerId -> pointer position` 跟踪双指距离，双指距离变大时放大，变小时缩小。
- `scripts/playwright-map-visual-smoke.mjs` 读取缩放百分比，验证按钮缩放会改变状态，重置按钮会回到默认状态。

## 验收标准

- 用户可以通过滚轮、按钮、键盘和双指完成地图缩放。
- 控件不会破坏地图拖拽旋转。
- Playwright 地图视觉 smoke 能验证缩放变化。
- 构建、测试和 smoke 通过。

## 实现结果

- `src/components/GpuGlobeMap.jsx`：
  - 新增 `CameraDistanceController` 同步 R3F camera。
  - 新增缩放控件，放置在左侧 HUD 右侧，避免被 `COMMAND CENTER` 面板遮挡。
  - 新增按钮、键盘、滚轮和双指缩放输入。
  - 滚轮缩放使用原生非 passive `wheel` 监听，避免控制台报错。
- `scripts/playwright-map-visual-smoke.mjs`：
  - 新增缩放百分比读取。
  - 新增按钮、键盘、滚轮缩放断言。
  - 保留 canvas 非空、色彩细节和拖拽响应验证。

## 验证情况

- `npm run lint`：通过。
- `npm run build`：通过。
- `npm run test`：通过，10 个测试全部通过。
- `npm run playwright:smoke`：通过，`Canvas count: 1`。
- `npm run playwright:map`：通过，`zoom=66->75/75/99`、`brightRatio=0.3153`、`chromaRatio=0.0901`、`dragDiff=0.0141`。

## 后续建议

- 可在后续加入平滑缩放动画和惯性，但当前版本先保持输入响应稳定。
- 若移动端 HUD 发生遮挡，再根据真实视口微调控件位置。
