# GPU Overlay 锚点与渲染架构优化任务

## 状态

- 当前状态：已完成
- 创建日期：2026-05-03
- 优先级：P1
- 关联需求：`docs/requirements/2026-05-03-gpu-overlay-anchoring-render-architecture.md`
- 关联路线图：`docs/requirements/2026-05-02-gpu-gameplay-visual-ux-roadmap.md`

## 目标

继续收尾 GPU 相关任务，修复玩法图标近景/旋转时看起来不贴合行政区块的问题，并排查 op 执行期间卡顿的主要来源，形成数据、渲染、行为分离的阶段性方案。

## 待办清单

- [x] 创建本地需求文档。
- [x] 创建本地任务文件。
- [x] 盘点当前 GPU 图标锚点来源。
- [x] 支持 gameplay icon 外部 anchor map。
- [x] 让首都、玩法图标、行动动画共享稳定 territory anchor。
- [x] 增加 representative point 预处理，避免 `geoCentroid` 落在 multi-polygon 空白区。
- [x] 重建本地 geometry cache。
- [x] 增加图标边缘/背面淡出，减少漂浮感。
- [x] 排查 op 执行卡顿与重渲染热点。
- [x] 补充单元测试。
- [x] 运行 lint/test/build/smoke。
- [x] 浏览器复查图标锚点和 console。
- [x] 回写需求、任务和 progress。

## 实施原则

- 不恢复 Pixi fallback。
- 优先复用 geometry cache / territoryCatalog 中的稳定数据。
- 图标层仍不参与 picking。
- 性能优化优先减少重复计算和大组件重渲染，不提前引入大框架。
- UI/UX 要保护地图主体，不增加新的常驻大面板。

## 预期方案

- `buildGameplayIconDescriptors` 增加 `anchorsByTerritoryId` 参数。
- `GpuGlobeMap` 从 `globeGeometry.centerTerritoryIds` 与 `centerPositions` 建立 anchor map。
- 对 `GameplayIconLayer` 增加基于世界法线与 camera direction 的 alpha 衰减。
- 对中心点层在政治视图或近景时进一步弱化，减少与玩法图标竞争。
- 文档中记录长期架构：仿 ECS 的 Data / Systems / ViewModel / Renderer / Event 分层。

## 验收标准

- GPU 图标在浏览器复查中不再明显漂在区块外。
- op 执行期间无新增 console error。
- 自动化验证通过。
- 留下明确的后续性能拆分任务建议。

## 实现记录

- 当前图标确实是投影到 GPU 地球上显示的：玩法图标、首都 marker 和行动动画都以球面 position 进入 `THREE.Points` / GPU layer，并跟随 globe group 旋转。
- 错位根因收敛为两类：
  - 锚点层面：旧 `longitude/latitude` 主要来自 `geoCentroid`，在复杂 multi-polygon、岛屿和凹形区块上可能不在可见行政区内部。
  - 表现层面：固定像素 `gl_Point` 总是面向屏幕，在球体边缘和近景下容易看起来漂浮。
- 已在 `territoryCatalog` 增加 representative point：
  - centroid 在区块内部时保持不变。
  - centroid 不在区块内部时，对 polygon 内部做采样并选择离边界更远的点。
- 已修复 representative point 初版性能回归：
  - 不再对所有候选点使用昂贵的 spherical `geoContains`。
  - 改为本地 planar polygon contains。
  - 使用快速 polygon centroid 优先，只有必要时才做小网格采样。
  - 真实 4561 个行政区 catalog 构建约 2.4 秒。
- 已让 `GpuGlobeMap` 从 `globeGeometry.centerTerritoryIds/centerPositions` 建立 `territoryAnchorsById`，并传给：
  - `buildCapitalMarkerDescriptors`
  - `buildGameplayIconDescriptors`
  - `buildActionAnimationDescriptors`
- 已重建 `public/data/geometry` 缓存，确保正常缓存加载路径也使用新的内部锚点。
- 已对 gameplay/capital icon shader 增加 camera facing 衰减，图标到球体边缘或背面时淡出。
- op 卡顿排查结果：
  - React dev 模式 Redux serializable/immutable middleware 会深度遍历大规模实时状态，operation 结算时出现过 90ms 以上 warning，是本地卡顿主因之一。
  - 频繁 tick 会带来大状态替换和 HUD/地图更新压力。
  - fill/center color buffer 过去容易被普通 state 引用变化触发重写。
- 已完成性能收敛：
  - simulation tick 调整为 1000ms。
  - GPU fill/center buffer 写入改为 signature 驱动。
  - 关闭 dev middleware 深度检查。
  - 删除事件日志高频调试输出。
- 已修复 `playwright:smoke` 入口按钮匹配方式，避免 UI 描述文案改变后无法进入本地设置页。

## 验证记录

- `npm test -- tests/game/territoryCatalog.test.js`：通过。
- `npm test -- tests/three/globeGameplayLayers.test.js`：通过。
- `npm run map:geometry`：通过。
- `npm run lint`：通过。
- `npm test`：通过，65 个测试全部通过。
- `npm run build`：通过。
- `npm run playwright:smoke`：通过，`Canvas count: 1`。

## 架构建议

- 长期采用渐进式 Data / Systems / ViewModel / Renderer / Events 分层。
- 不建议马上引入完整 ECS 框架；先把 simulation tick、operation resolver、AI scheduler 从 React render tree 的高频路径里继续拆出去。
- 下一批 GPU/UI 性能任务建议：
  - 为图标层增加按 zoom/面积/聚合规则的 density controller。
  - 把 operation descriptor 构建从组件内 `useMemo` 迁移到稳定 selector 或独立 render-model builder。
  - 给事件流和 AI 决策面板增加列表虚拟化或截断渲染，避免长时间观战后 DOM 变重。
