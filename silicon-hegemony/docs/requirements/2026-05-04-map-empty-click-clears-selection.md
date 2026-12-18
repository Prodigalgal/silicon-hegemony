# 地图空白点击清除区块选中态

## 背景

当前地图点击某个行政区块后，该区块会变为黄色选中态。用户反馈：当随后点击地图空白区域时，选中态应恢复，否则会误以为该区块仍处于当前操作目标或当前查看对象。

## 目标

- 点击有效行政区块时维持现有选中逻辑。
- 点击地图空白区域时清空 `selectedTerritory`。
- 清空后黄色填充/中心点选中高亮应恢复为普通地图颜色。
- 不影响 hover、拖动平移/旋转、缩放控件和 HUD 点击。

## 方案

- 在 GPU 地图 picking 链路中区分“点击命中 territory”和“点击未命中 territory”。
- `SphereInteractionLayer` 在 click 后始终回调点击结果，未命中时传 `null`。
- `GpuGlobeMap` 收到 `null` 后派发 `territorySelected(null)`。
- 保持拖动判定：拖动过程仍不触发点击清空，避免拖动地图时意外取消选中。
- 在 `render_map_to_text` 中暴露 `selectedTerritoryId`，便于 Playwright 验证。

## 范围

- 本轮只修复 GPU 地图点击交互。
- 不新增右键取消、Esc 取消或点选 action 参数联动。
- 不调整选中色彩方案。

## 风险

- 如果空白点击事件没有落到 interaction mesh，需要确认 mesh 覆盖范围是否足够。
- 国家聚焦模式隐藏球体但仍有 interaction mesh，空白区域点击也应可清空。

## 验收标准

- 点击行政区块后 `selectedTerritoryId` 有值。
- 点击空白区域后 `selectedTerritoryId` 变为 `null`。
- 页面不报 console error。
- `npm run lint`、相关单元测试、`npm run playwright:map` 或专项浏览器验证通过。

## 实现结果

- `render_map_to_text` 增加 `selectedTerritoryId`，用于自动化确认选中态。
- `GpuGlobeMap` 的 fill layer 现在参与点击命中，使用真实填充三角面 `faceIndex -> territoryIdsByTriangle` 解析区块。
- 透明球面底层点击改为清空选中态，只在真实填充区域命中时选中 territory。
- Canvas 完全未命中点击也会清空选中态。
- 保留拖动保护：拖动/平移地图不会误清空选中态。

## 验证结果

- `npm test -- tests/store/gameSlice.test.js` 通过。
- `npm run lint` 通过。
- `npm run playwright:map` 通过，脚本已覆盖点击区块后有 `selectedTerritoryId`、点击空白后清空。
- `npm test` 通过，91 个测试通过。
- `npm run build` 通过。

## 过程备注

- 首次简单修复后，地图专项暴露出国家聚焦视图中透明 interaction sphere 会把视觉空白区域反查为大行政区的问题。
- 最终改为真实 fill geometry 优先命中，避免“看起来是空白但经纬度反查仍命中”的错位体验。
