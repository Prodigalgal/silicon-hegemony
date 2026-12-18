# Three.js 地图 Runtime 重做与 LOD

- 状态：superseded（旧方案归档）
- 2026-12-17 复核：正文已经明确该任务转为旧版止血并把长期方案移交 V2，随后 V3 和 WebGL 又接替了原路径。
- 创建时间：2026-06-02
- 关联需求：`docs/requirements/2026-05-04-react-ui-three-render-performance-plan.md`
- 触发背景：用户反馈当前游戏地图依然卡顿，并允许重做地图；同时要求缩放变化联动鼠标拖动灵敏度。
- 2026-06-06 结论：本任务转为 legacy stopgap。长期地图重做迁移到 `tasks/done/2026-06-06-map-runtime-v2-rebuild.md`。

## 目标

- 把地图从“React/R3F 承载大量动态图层”的形态，逐步迁移为独立 imperative Three.js runtime。
- WORLD 远景必须接近流畅地球 demo 的负载：纹理球体、低密度边界、轻量 marker，不默认绘制百万级行政 fill mesh。
- 国家近景、选中邻域和编辑/决策模式再启用局部高精度行政填充、拾取、实体详情与局部特效。
- WORLD 模式高缩放不得再恢复全球 dense fill 或全球 high boundary；高缩放细节必须由 V2 local chunk 提供。
- 鼠标拖动、旋转和平移灵敏度必须随缩放下降，避免高缩放下拖动滑飞。

## 已完成切片

- [x] 跑真实页面专项性能 smoke，确认卡顿不来自 Three.js 本身，而来自世界视图仍渲染 `1284170` 个 fill triangles、`363500` 个 boundary vertices 和约 `18708` 个 Total War 沙盒实体。
- [x] WORLD 默认远景关闭 dense fill mesh，只在国家聚焦或高缩放阈值内恢复完整填充层。
- [x] `render_map_to_text` 增加 `dragSensitivity`，用于脚本和现场调试。
- [x] 鼠标拖动灵敏度随缩放降低，高缩放下拖动更稳。
- [x] `playwright:military-perf` 和 `playwright:world-lod` 覆盖 no-fill world overview 与缩放灵敏度回归。
- [x] A/B 验证 simulation tick 是剩余拖动大帧主因：运行中拖动 p95 约 `217-233ms`，暂停后约 `83ms`。
- [x] 地图交互期设置 `__siliconHegemonyMapInteractionActive`，GameLoopController 跳过本次 simulation tick，保障拖动 frame budget。
- [x] WORLD reduced interaction LOD 期间冻结地图 render snapshot，松手后再同步最新世界状态。
- [x] Total War / gameplay 大图层改为常驻 geometry + `visible` 切换，减少拖动时 unmount/remount。
- [x] 军事 WORLD 拖动 p95 降到 `83ms` 档，`playwright:military-perf` 通过。
- [x] reduced WORLD interaction LOD 增加 boundary segment stride 抽样，拖动期真实边界顶点从 `182798` 降到 `36560`。
- [x] `render_map_to_text` 暴露 `boundaryInteractionStride` 和 `renderedBoundaryVertexCount`。
- [x] 军事 WORLD 拖动 p95 进一步降到 `50ms`，`dragMs=3594`。
- [x] `advanceSimulation` 日常 tick 使用结构化轻量克隆，无 Mission/无地块变化时共享只读军事实体索引和 territories。
- [x] 已规范化 `totalWarSandbox` 跳过每 tick 全量 normalize，空 Mission 推进器早退。
- [x] 真实全量地图日常 tick 从修复前 `avgMs=241` 降到 `avgMs=20`、`p95Ms=28`。
- [x] active MOVE Mission tick 只克隆相关实体、source/target occupation 和必要地块，避免 active Mission 把 tick 拉回全量克隆路径。
- [x] 非战斗 Mission 运行中不重建实体索引，完成结算时再按需重建；真实全量地图 active MOVE 从 `avgMs=219`、`p95Ms=235` 降到 `avgMs=26`、`p95Ms=33`。
- [x] FPS 浮层和 `render_map_to_text` 接入 Three.js `renderer.info`，输出 draw calls、triangles、lines、points、geometries、textures 和 programs。
- [x] WORLD 远景球体接入 `512x256` polygon canvas atlas，用低成本政治纹理表达 `4561` 个地块势力色块，同时保持 dense fill mesh 关闭。
- [x] 新增 `playwright:map-high-zoom` 专项探针，复现高缩放恢复全球重图层的问题。
- [x] WORLD 高缩放禁止恢复全球 dense fill，`rendererTriangles` 从 `2,592,532` 降到 `24,192`。
- [x] WORLD 高缩放 boundary LOD 封顶到 `low`，避免切到 `1,065,340` 顶点的 high boundary。
- [x] 高缩放拖动 p95 frame gap 从 `167ms` 降到 `50-67ms` 实测区间。

## 后续切片

- [ ] 按 Map Runtime V2 任务建立 `WorldMapRuntime`，旧 `GpuGlobeMap.jsx` 不再承接新玩法地图功能。
- [ ] 把 polygon canvas atlas 升级为地形纹理、国家/视域分块离屏 atlas 或抗锯齿边界纹理。
- [ ] 为国家近景建立局部高精度 fill / boundary LOD，只加载当前国家和邻近区域。
- [ ] 将 Total War / WorldBox entity glyph 改为 InstancedMesh 或固定 BufferGeometry，按 typed array 原地更新位置、颜色和状态。
- [ ] 评估 color-id picking 或空间索引，降低鼠标拾取与 hover 对百万级几何的依赖。
- [ ] 评估 simulation worker / 分片 tick，把本轮交互期暂停和 tick 轻量克隆升级为长期架构隔离。
- [ ] 评估远景边界贴图化，把拖动期稀疏线段升级为更稳定的纹理边界表现。
- [ ] 在 FPS 浮层中继续补 instance 数与分图层 draw call 拆分，默认关闭，只用于诊断。

## 验收标准

- WORLD 默认远景下拖动不触发 dense fill mesh，Playwright debug state 保持 `rendersFillMesh=false`。
- WORLD 默认远景必须输出 `rendersWorldOverviewTexture=true` 和 `worldOverviewTextureStrategy=polygon-canvas-atlas`，并由 `playwright:military-perf` 验证。
- WORLD 高缩放仍必须保持 `rendersFillMesh=false`，不得恢复全球 high boundary。
- 国家聚焦或局部编辑时，详细填充和高密度边界只能在局部 chunk 内恢复。
- 放大后 `dragSensitivity` 必须低于放大前，并由 `playwright:world-lod` 验证。
- `npm run lint`、`npm run build`、`playwright:military-perf`、`playwright:world-lod` 通过。
