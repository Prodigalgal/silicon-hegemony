# 任务：地图空白点击清除选中态

关联需求：`docs/requirements/2026-05-04-map-empty-click-clears-selection.md`

## 状态

done

## 背景

用户反馈：点击区块后会变黄选中，但点击空白区域后没有恢复。当前选中态由 `selectedTerritory` 驱动，需要让空白点击显式清空该状态。

## 计划

1. 排查 `GpuGlobeMap` picking 与 click handler。
2. 修改空白点击回调，让未命中 territory 时派发 `territorySelected(null)`。
3. 暴露/补充测试诊断字段，便于验证选中态变化。
4. 补浏览器专项验证：点击区块 -> 有选中；点击空白 -> 清空。
5. 跑 lint/test/Playwright。
6. 回写需求和任务并迁移到 done。

## 验收

- 点击区块后可选中。
- 点击空白后取消选中。
- 拖动地图不误清空。
- 自动化验证通过。

## 进度记录

- 2026-05-04：任务创建，准备排查 GPU 地图点击链路。
- 2026-05-04：已确认简单空白回调不够，国家聚焦下透明 interaction sphere 会在视觉空白区域反查到大行政区。
- 2026-05-04：已改为 fill geometry 点击优先命中真实区块，透明底面点击清空选中态。
- 2026-05-04：已在 `render_map_to_text` 暴露 `selectedTerritoryId`，并在 `playwright:map` 中加入点击区块/点击空白回归。

## 实现结果

- 点击真实行政区块填充面会设置选中态。
- 点击地图空白底面会派发 `territorySelected(null)`。
- Canvas 未命中点击也会清空选中态。
- 拖动地图时不触发清空。

## 验证记录

- `npm test -- tests/store/gameSlice.test.js` 通过。
- `npm run lint` 通过。
- `npm run playwright:map` 通过。
- `npm test` 通过。
- `npm run build` 通过。

## 后续建议

- 若后续实现地图点选填充玩家 action 参数，可复用 fill geometry 命中结果，避免再使用透明球面经纬度反查作为点击选择源。
