# GPU Overlay 图标与 UI/UX 收尾需求

## 状态

- 当前状态：已完成
- 创建日期：2026-05-03
- 关联路线图：`docs/requirements/2026-05-02-gpu-gameplay-visual-ux-roadmap.md`
- 关联任务：
  - `tasks/in-progress/2026-05-02-gpu-map-gameplay-layers.md`
  - `tasks/backlog/2026-05-02-gpu-gameplay-overlay-events.md`
  - `tasks/backlog/2026-05-02-hud-uiux-polish.md`
  - `tasks/done/2026-05-03-gpu-overlay-icons-uiux-closure.md`

## 背景

项目已经从 Pixi/2D 地图路线迁移到 GPU globe。迁移后边界、fill、picking、首都 marker、行动路径和实时制观战层已经基本接入 GPU，但旧 Pixi 阶段地图上用于表达设施、军力、补给和赛博状态的若干图标提示丢失，导致玩家在 GPU 地图上只能看到边界和少量行动动画，战局信息密度不足。

用户要求先收尾 GPU 相关内容，把迁移过程中丢失的图标重新补回，并继续丰富 UI/UX 细节。

## 目标

- 在 GPU globe 上补回轻量玩法图标层，表达核心地图状态。
- 保持图标不参与 picking，不影响高精度命中。
- 图标尺寸采用固定像素或稳定缩放，避免再次出现大色块/大光圈遮挡。
- UI 提供图例和可读的状态提示，让图标语义明确。
- 本轮优先闭环 GPU overlay 与 UI/UX 第一批，不引入图片生成素材。

## 图标范围

第一批地图图标只覆盖高价值状态：

- 首都/势力据点：沿用现有 capital marker。
- 军力集结：军队超过阈值的领土显示小型军力 badge。
- 工业/建设：军工厂、民用工厂、补给站、要塞显示设施 badge。
- 补给状态：补给短缺或未补给显示警示 badge。
- 赛博节点：server node level 大于 0 的领土显示赛博节点 badge。
- 行动状态：继续使用现有 operation path / action pulse，不恢复观战热点 pulse。

## UI/UX 范围

- 在地图模式/控制附近增加紧凑图例，说明 GPU overlay 图标语义。
- 在右侧观战面板中增加地图图标说明或状态统计摘要。
- 保持中央地图区域清爽，不增加大面积遮挡。
- 支持中英文文案。

## 非目标

- 不恢复 Pixi fallback。
- 不恢复已移除的观战热点 pulse。
- 不加入图片素材和外部图标贴图，本轮使用 shader point / DOM/MUI icon / 代码绘制。
- 不重做地图 fill、boundary、picking index。
- 不做完整自动镜头或 StoryArc。

## 技术方案

- 在 `src/three/globeGameplayLayers.js` 新增 gameplay icon descriptor builder。
- 在 `GpuGlobeMap.jsx` 增加 `GameplayIconLayer`，用固定像素 shader point 绘制不同形状/颜色的 badge。
- 通过 `mapMode` 和 territory 状态决定图标透明度和优先级，密集区域只显示 top N 或高价值状态。
- 图标层统一 `raycast={() => null}`。
- UI 图例使用 MUI/lucide/MUI icons，不塞进 WebGL。

## 风险

- 图标过多会让欧洲等密集区域变脏，需要限制数量、尺寸和透明度。
- 图标语义不清会重演“热点光圈”误解，需要图例和一致视觉编码。
- 如果图标计算每帧执行，会影响 GPU 地图流畅度；必须用 memoized descriptor。

## 验收标准

- GPU 地图能显示军力、设施、补给、赛博等轻量图标。
- 图标不遮挡行政边界，不出现大色块。
- 图标不参与 raycast，不影响 hover/click。
- 地图图例能说明图标语义。
- `npm run lint`、`npm test`、`npm run build`、`npm run playwright:smoke` 通过。

## 实现结果

- 新增 GPU 玩法图标 descriptor builder：从现有 territory 状态派生军力、工业、防御、补给、赛博五类图标。
- 新增 GPU `GameplayIconLayer`：使用 shader point 绘制小型符号，不加载图片素材，不参与 raycast。
- 政治视图采用更克制的密度策略：
  - 普通观战只突出补给告警、赛博节点、设施和少量高价值军力集结。
  - 军事视图放宽军力阈值，更适合查看部队部署。
- 底部地图模式栏新增紧凑图例，支持英汉双语。
- 保留已移除的观战热点 pulse 不恢复。

## 验证结果

- `npm run lint`：通过。
- `npm test`：通过，61 个测试通过。
- `npm run build`：通过。
- `npm run playwright:smoke`：通过。
- 浏览器复查：
  - GPU 地图图标显示为小型符号，不再出现大色块/大光圈。
  - 底部图例没有遮挡地图主体。
  - console 无 error；开发模式下出现 Redux serializable middleware 性能 warning，生产构建不启用。

## 后续建议

- 继续推进前线、补给线、行动路径增强、天气/危机区域等非点状 overlay。
- 后续素材阶段再评估图片生成资产；本轮保持 CSS/shader 绘制，降低加载与缓存复杂度。
