# 地图缩放等级增加 50%

## 背景

当前地图最大缩放显示为 `100%`，对应 3D 相机距离 `1.22`。在欧洲、国家聚焦等行政区块密集区域，用户仍希望进一步放大以看清细节。

3D WORLD 模式不能简单把相机距离降低到原来的 `1 / 1.5`，否则相机会进入球体内部或贴近 near clip，导致地图裁切和渲染不稳定。因此本轮采用“超近景段”方案。

## 目标

- 将地图最大缩放从 `100%` 扩展到 `150%`。
- 保留原 `0%` 到 `100%` 的手感和显示语义。
- 进入 `100%` 到 `150%` 后，通过更近的相机距离和更窄的 FOV 共同实现更高视觉放大。
- WORLD 与 COUNTRY 主路径都可使用新增缩放等级。

## 方案

- 保留旧最大缩放锚点 `CAMERA_DISTANCE_LEGACY_MIN = 1.22`，它继续表示 `100%`。
- 新增更近的安全相机距离 `CAMERA_DISTANCE_MIN = 1.12`，表示 `150%`。
- 当相机距离小于旧锚点时，把 FOV 从 `42` 逐步收窄到 `30`，补足视觉放大。
- 将 near clip 降低到 `0.025`，避免超近景段裁切地图面。

## 风险

- FOV 收窄会改变极近景的空间观感，需要 smoke 检查 canvas 是否仍非空、可拖动、图标仍显示。
- 超近景下密集图标仍可能重叠；图标聚合另开任务处理。

## 验收标准

- 缩放控件、键盘和滚轮可以达到 `150%`。
- 国家聚焦地图 smoke 中最大缩放断言更新为 `150%`。
- `render_map_to_text` 的 `zoomPercent` 可返回 `150`。
- `npm run lint`、`npm test`、`npm run build`、`npm run playwright:map`、`npm run playwright:smoke` 通过。

## 实施结果

- 已新增 `CAMERA_DISTANCE_LEGACY_MIN = 1.22`，旧 `100%` 缩放锚点保持不变。
- 已将安全最近相机距离扩展到 `CAMERA_DISTANCE_MIN = 1.12`，对应新 `150%`。
- 已新增 `resolveCameraFov`：
  - `0%` 到 `100%` 保持默认 FOV `42`。
  - `100%` 到 `150%` 逐步收窄到 FOV `30`，形成超近景段。
- 已将相机 near clip 从 `0.1` 降到 `0.025`，避免超近景裁切地图面。
- `render_map_to_text` 已增加 `cameraFov` 诊断字段。
- `playwright:map` 已更新为按钮、键盘、滚轮三种路径都必须达到新 `150%` 缩放段。

## 验证结果

- `npm run lint` 通过。
- `npm test` 通过，88 个测试通过。
- `npm run build` 通过。
- `npm run playwright:map` 通过，输出 `zoom=93->150/150/150`，`iconAnchorDelta=0`。
- `npm run playwright:smoke` 通过。

## 后续建议

- 缩放能力提升后，小行政区块更可读；如果图标在 150% 下仍显密集，后续应做图标聚合/分层显示，而不是继续无限放大。
