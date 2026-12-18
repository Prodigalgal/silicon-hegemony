# 国家聚焦拖动与图标投影稳定性修复

## 背景

用户指出仅看静态截图不能证明图标不会歪，需要拖动地图后验证。专项验证发现 COUNTRY 模式下拖动后 `renderedScreenIconCount` 从 8 变成 0，截图中局部国家地图被旋转到视野外，说明当前问题不仅是 icon overlay 投影，还包括 COUNTRY 模式仍复用 globe rotation 交互。

## 根因

COUNTRY 模式隐藏了完整球体，但底层仍是球面切片；拖动仍调用 `rotateBy(deltaX, deltaY)`，这会把国家局部切片绕球心旋转。由于没有显示完整 globe 作为上下文，局部战区会被旋到侧面或背面，导致地图和 icon 一起偏离甚至消失。

icon overlay 本身使用 screen-space 投影，但如果地图本体被 3D rotation 推离正面，overlay 的可见性过滤会把 icon 全部过滤掉。正确交互语义应该是：WORLD 拖动旋转地球；COUNTRY 拖动平移局部战区。

## 目标

- COUNTRY 模式拖动不再旋转 globe group，而是平移局部战区。
- COUNTRY 模式地图与 screen-space icon overlay 在拖动后保持同步，不消失、不明显漂移。
- WORLD 模式继续保持原有旋转地球交互。
- 地图重置/切换 startView 时重置 COUNTRY 平移偏移。
- Playwright 增加拖动后 icon count 与 screen-space overlay 稳定性检查。

## 非目标

- 本轮不实现完整 2D renderer。
- 本轮不重做地图拾取系统。
- 本轮不改变 WORLD 模式 globe rotation。

## 验收标准

- COUNTRY 模式拖动后 `renderedScreenIconCount` 仍大于 0。
- COUNTRY 模式拖动后地图主体仍在视野内。
- COUNTRY 模式拖动前后 icon 与行政区块保持同步移动。
- `npm run playwright:map` 包含拖动后 screen-space icon 检查并通过。
- `npm run lint`、`npm test`、`npm run build` 通过。

## 实现结果

- `GpuGlobeMap` 为 COUNTRY 模式增加 `countryPanOffset`。
- COUNTRY 拖动不再调用 `rotateBy`，改为更新局部战区 pan。
- WORLD 模式继续调用 `rotateBy`，保持 globe 旋转。
- 切换 `startView` 或重置地图缩放时清空 COUNTRY pan。
- `GpuGlobeScene` 按当前 camera fov、camera distance 和前侧地表深度估算 px -> world unit，把 `countryPanOffset` 应用到 group position。
- screen-space icon overlay 继续使用同一 group/camera 投影，因此随地图 pan 同步移动。
- `render_map_to_text` 增加 `countryPanOffset`，便于 smoke 判定拖动响应。
- `playwright-map-visual-smoke.mjs` 增加拖动后 icon 不消失断言，并把 `countryPanOffset` 纳入拖动响应判定。

## 验证结果

- 专项拖动验证初始发现：拖动后 `renderedScreenIconCount` 从 8 变成 0，地图被旋出视野。
- 修复后专项拖动验证：拖动前后 `renderedScreenIconCount` 均保持大于 0，`rotation` 不变，`countryPanOffset` 变化。
- `npm run lint` 通过。
- `node --experimental-specifier-resolution=node --test tests\three\globeGameplayLayers.test.js tests\game\realtimeSimulationEngine.test.js tests\game\promptGenerator.test.js` 通过，23 个测试通过。
- `npm test` 通过，80 个测试全部通过。
- `npm run build` 通过。
- 重启 5174 dev server 后，`npm run playwright:map` 通过，拖动后 `rotationDiff=0.00`，由 pan/画面变化确认 COUNTRY 拖动响应。
- `npm run playwright:smoke` 通过。

## 遗留与后续建议

- COUNTRY 当前仍是局部球面切片加 pan 交互，不是真正平面地图；如果后续需要完全平面化，可继续推进独立 2D/WebGL theater renderer。
- 小国家或单行政区国家在当前默认 zoom 下会显得较小，后续可按国家 bounds 自动调整初始 zoom。
