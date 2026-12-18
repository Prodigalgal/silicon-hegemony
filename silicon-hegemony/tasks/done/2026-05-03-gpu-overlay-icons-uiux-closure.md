# GPU Overlay 图标与 UI/UX 收尾任务

## 状态

- 当前状态：已完成
- 创建日期：2026-05-03
- 优先级：P1
- 关联需求：`docs/requirements/2026-05-03-gpu-overlay-icons-uiux-closure.md`
- 关联路线图：`docs/requirements/2026-05-02-gpu-gameplay-visual-ux-roadmap.md`

## 目标

收尾 GPU 地图玩法图层，把迁移到 GPU 后丢失的关键地图图标补回来，并增加图例/状态细节，提升看海模式地图可读性。

## 待办清单

- [x] 创建本地需求文档。
- [x] 创建本地任务。
- [x] 盘点当前 GPU overlay 缺口。
- [x] 新增 gameplay icon descriptor builder。
- [x] 新增 GPU gameplay icon layer。
- [x] 补充军力、工业、防御、补给、赛博节点图标。
- [x] 增加地图图例与 UI/UX 说明。
- [x] 补充单元测试。
- [x] 运行 lint/test/build/smoke。
- [x] 浏览器截图复查图标不遮挡地图。
- [x] 回写文档、任务和进度记录。

## 实施原则

- 图标必须小、清楚、克制。
- 不使用大光圈，不恢复观战热点 pulse。
- 图标不参与 picking。
- 优先用现有 territory 数据，不引入新规则。
- UI 文案必须支持中英文。

## 验收标准

- GPU 地图显示至少四类玩法图标：军力、设施、补给、赛博。
- 地图图例解释图标语义。
- 图标密集区域不变成噪点墙。
- 自动化验证通过。

## 实现结果

- `src/three/globeGameplayLayers.js` 新增 `buildGameplayIconDescriptors`，将 territory 状态转换为 GPU 玩法图标 descriptor。
- `src/components/GpuGlobeMap.jsx` 新增 `GameplayIconLayer`，使用固定像素 shader point 绘制小型玩法图标，不参与 raycast。
- 图标覆盖五类语义：军力集结、工业/补给设施、防御工事、补给告警、赛博节点。
- 政治视图默认限制军力图标密度；军事视图会放宽军力显示，避免普通观战画面被红色军力点铺满。
- `src/components/MapControls.jsx` 增加紧凑图例，并补齐 `src/i18n/translations.js` 中英文文案。

## 验证记录

- `npm run lint`：通过。
- `npm test`：通过，61 个测试通过。
- `npm run build`：通过。
- `npm run playwright:smoke`：重启 dev server 后通过，canvas count 为 1。
- 浏览器复查：GPU 地图可见小型玩法图标和底部图例；图标不参与交互拾取；console 无 error。开发模式下仍有 Redux serializable middleware 性能 warning，生产构建不启用该检查。

## 遗留事项

- 前线、补给线、天气/危机区域等线型或区域型 overlay 继续保留在 `tasks/in-progress/2026-05-02-gpu-map-gameplay-layers.md` 与 `tasks/backlog/2026-05-02-gpu-gameplay-overlay-events.md` 中推进。
- 后续如果引入图片/音频素材，需要单独建立素材 pipeline 任务，不与当前 shader point 图标层混合。
