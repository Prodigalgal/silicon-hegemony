# 国家聚焦拖动与图标投影稳定性修复

## 状态

- 当前状态：已完成
- 创建日期：2026-05-03
- 完成日期：2026-05-03
- 优先级：P0
- 关联需求：`docs/requirements/2026-05-03-country-focus-drag-icon-projection-stability.md`

## 背景

拖动专项验证发现 COUNTRY 模式仍使用 globe rotation，局部战区会被旋出视野，screen-space icon overlay 随后被过滤为 0。需要把 COUNTRY 交互从旋转切换为局部平移。

## 待办清单

- [x] 记录拖动专项验证发现。
- [x] COUNTRY 模式拖动改为平移局部战区。
- [x] WORLD 模式保持旋转交互。
- [x] startView/重置时清空 COUNTRY pan。
- [x] screen-space icon overlay 随 COUNTRY pan 同步更新。
- [x] Playwright map smoke 增加拖动后 icon count 检查。
- [x] 运行 lint/test/build/Playwright 验证。
- [x] 回写需求、任务和 progress。

## 验收标准

- COUNTRY 拖动后地图不消失。
- COUNTRY 拖动后 icon 不消失，且仍贴合地图。
- WORLD 模式不回归。
- 任务完成后迁移到 done。

## 实现结果

- COUNTRY 拖动不再旋转 globe，而是更新 `countryPanOffset`。
- WORLD 拖动继续旋转 globe。
- `countryPanOffset` 应用到 Three group position，screen-space icons 通过同一 group/camera 投影同步移动。
- 地图重置和 startView 切换会清空 COUNTRY pan。
- map smoke 增加 panDiff 和拖动后 icon count 检查。

## 验证结果

- `npm run lint` 通过。
- 关键 targeted tests 通过，23 个测试通过。
- `npm test` 通过，80 个测试全部通过。
- `npm run build` 通过。
- `npm run playwright:map` 通过。
- `npm run playwright:smoke` 通过。

## 遗留问题

- COUNTRY 仍不是完整 2D renderer；后续可按国家 bounds 自动调整初始 zoom。
