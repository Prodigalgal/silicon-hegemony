# 国家聚焦局部地图与图标对齐修复

## 状态

- 当前状态：已完成
- 创建日期：2026-05-03
- 完成日期：2026-05-03
- 优先级：P0
- 关联需求：`docs/requirements/2026-05-03-country-focus-flat-map-overlay-alignment.md`

## 背景

国家聚焦模式当前仍复用完整 3D globe，因此会显示球体背景和国家外视觉层；同时玩法图标通过 billboard 点精灵绘制，在 3D 侧视下会产生漂浮和不对齐观感。本轮先保留同一套 3D 视觉语言，但隐藏完整球体，只显示国家局部战区切片。

## 待办清单

- [x] 梳理当前 globe renderer 与 gameplay icon descriptor 数据路径。
- [x] 设计国家聚焦局部 renderer 的数据边界和测试钩子。
- [x] 实现 `mapScope=COUNTRY` 下隐藏完整球体和国家外内容。
- [x] 让 COUNTRY 模式只渲染 `mapDisplayTerritoryIds` 范围内内容。
- [x] 让图标、首都 marker、行动 pulse 和路径使用同一 anchor。
- [x] 去除国家聚焦地图上的红色热点球/热点 pulse。
- [x] 在 prompt 中加入国家聚焦战区限制。
- [x] 在 admission 中拒绝国家聚焦战区外 operation。
- [x] 保持 WORLD 模式继续使用 3D globe。
- [x] 更新或补充地图 smoke。
- [x] 跑验证并回写结果。

## 验收标准

- 国家聚焦模式不显示完整球体和国家外图标。
- 国家聚焦模式图标与行政区块视觉对齐。
- 国家聚焦模式不显示红色热点球/热点 pulse。
- 国家聚焦模式 AI 不会执行或渲染战区外 operation。
- 世界模式不回归。
- 文档、任务、progress 完成回写。

## 实现结果

- COUNTRY 渲染模式隐藏完整 sphere/halo，只显示 `mapDisplayTerritoryIds` 范围内的局部国家战区切片。
- gameplay descriptors 支持 `allowedTerritoryIds`，国家外首都 marker、玩法图标、行动动画不再进入 GPU 图层。
- 首都 marker、玩法图标和行动动画统一使用同一 overlay 半径与 territory anchor。
- COUNTRY 模式禁用红色 pulse/热点球类地图提示。
- Prompt 增加 `TheaterContext` 并过滤战区外 operational/intel/subsystem 信息。
- Admission 对国家聚焦战区外 action 返回 rejected，避免无效 operation 进入执行队列。
- 地图 smoke 增加 `country-focus`、`rendersGlobeBody=false`、`rendersActionPulse=false` 断言。

## 验证结果

- `node --experimental-specifier-resolution=node --test tests\three\globeGameplayLayers.test.js tests\game\realtimeSimulationEngine.test.js tests\game\promptGenerator.test.js` 通过，23 个测试通过。
- `npm run lint` 通过。
- `npm test` 通过，80 个测试全部通过。
- `npm run build` 通过。
- `npm run playwright:map` 通过。
- `npm run playwright:smoke` 通过。
- 浏览器视觉复核通过，国家聚焦画面未出现完整球体轮廓、国家外图标或红色热点球，console error 为 0。

## 遗留问题

- COUNTRY 当前仍复用 Three/GPU 局部球面切片，不是真正的 2D renderer；若后续仍有侧视透视不满意，再推进独立 2D theater renderer。
