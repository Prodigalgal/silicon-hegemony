# GPU 地图后续优化路线图

## 状态

- 当前状态：进行中
- 创建日期：2026-05-02
- 关联上游需求：`docs/requirements/2026-05-01-gpu-globe-boundary-renderer.md`
- 关联运行时优化：`docs/requirements/2026-05-02-gpu-map-runtime-render-optimization.md`
- 关联稳定填充：`docs/requirements/2026-05-02-gpu-map-stable-visible-fill-preprocessing.md`
- 关联任务：
  - `tasks/done/2026-05-02-gpu-map-local-data-cache.md`
  - `tasks/done/2026-05-02-gpu-map-geometry-cache-and-lod.md`
  - `tasks/in-progress/2026-05-02-gpu-map-gameplay-layers.md`
  - `tasks/backlog/2026-05-02-gpu-map-binary-pipeline-worker.md`
  - `tasks/backlog/2026-05-03-gpu-fill-lod-picking-cache.md`

## 背景

GPU globe 已经完成基础渲染、Pixi fallback 移除、滚轮/按钮/触控缩放、精确 picking、稳定可见填充和按需渲染。但还有一些长期优化事项之前只记录在需求和遗留问题中，没有独立拆成 task。

当前最大问题是地图数据仍在运行时从 GitHub raw URL 拉取。即使渲染已经转向 GPU，首屏加载仍会受到网络、跨域、GitHub 可用性和大型 GeoJSON JSON parse 的影响。后续还需要进一步把运行时几何预处理迁移为构建期资产，并补齐 GPU globe 上的玩法图层。

## 目标

1. 补齐此前未任务化的 GPU 地图优化事项。
2. 以本地数据和本地任务为唯一推进依据，避免依赖线上文档。
3. 优先推进能明显降低首屏不确定性的 P0 任务：本地地图数据缓存。
4. 为后续几何缓存、LOD、二进制资产、Worker 化和玩法图层迁移保留清晰边界。

## 优先级拆分

### P0：本地地图数据缓存

- 将 Natural Earth `ne_10m_admin_1_states_provinces.geojson` 缓存到项目本地静态资源。
- 运行时优先读取本地资源，远端 URL 只作为开发兜底。
- 提供脚本用于刷新缓存文件，并输出 manifest 记录来源、时间和大小。
- 目标是降低首屏加载受外部网络影响的风险。

### P1：几何缓存与 LOD

- 将边界线、填充面、中心点和 picking index 的预处理结果逐步迁移到构建期。
- 引入 manifest 驱动的资产加载，避免每次进入游戏都重建大规模 geometry。
- 为欧洲等密集区域准备多层级 LOD，近景保留高精度，远景减少顶点和 draw 压力。

### P1 / P2：GPU 玩法图层

- 将前线、补给线、行动路径、势力图标、天气和特效动画设计为 globe overlay layers。
- 保证玩法表达不依赖旧 2D/Pixi 思路。
- 先建立 layer API，再逐步迁移具体视觉效果。

### P2：二进制资产与 Worker 管线

- 将 GeoJSON JSON parse 和 triangulation 等重工作迁移到构建期或 Web Worker。
- 输出 `.bin` / `.json manifest`，运行时只加载 typed arrays 和轻量 metadata。
- 在数据规模继续上升时降低主线程阻塞。

## 范围

- 本轮先创建完整路线图和 task。
- 本轮优先实现 P0 本地地图数据缓存。
- 其余优化进入 backlog，不在本轮强行编码。

## 非目标

- 不回退 Pixi。
- 不恢复旧 SVG / d3-geo 逐帧投影渲染方案。
- 不在本轮重写地图视觉风格。
- 不在本轮一次性完成所有 GPU overlay layer。

## 风险

- 本地缓存 GeoJSON 文件体积较大，需要接受仓库体积增加，后续再用二进制资产压缩。
- 如果只做本地缓存，不做几何缓存，首次 JSON parse 和 geometry build 仍然存在。
- Next `basePath` 为 `/silicon-hegemony`，静态资源路径必须兼容开发与生产。
- 远端兜底只能作为开发恢复手段，不能成为常规运行路径。

## 验收标准

- 本路线图与所有新增任务文件已落地。
- P0 任务实现后，运行时默认从本地静态资源读取地图数据。
- 提供刷新本地地图缓存的 npm script。
- P0 完成后回写本路线图、任务、验证情况和遗留问题。
- 自动化验证通过：`npm run test`、`npm run lint`、`npm run build`、`npm run playwright:smoke`、`npm run playwright:map`。

## 进展记录

- 2026-05-02：创建路线图，补齐此前未任务化的 GPU 优化事项。
- 2026-05-02：已完成 P0 本地地图数据缓存任务，默认运行时从本地静态资源加载 admin_1 GeoJSON，远端 GitHub raw 仅作为兜底。
- 2026-05-02：启动 P1 几何缓存与 LOD 任务，本轮先推进单层高精度 geometry cache 基线，LOD 切换作为后续阶段继续推进。
- 2026-05-02：启动 GPU 玩法图层迁移任务，本轮先推进首都/势力据点图标层。
- 2026-05-03：完成 P1 几何缓存与 LOD 任务并迁移到 done；后续 fill LOD 与 picking cache 已拆分到独立 backlog。

## GPU 玩法图层阶段计划

- 当前任务：`tasks/in-progress/2026-05-02-gpu-map-gameplay-layers.md`。
- 本轮切片：首都/势力据点图标层。
- 目标：
  - 在 GPU globe 上建立第一条 gameplay overlay layer。
  - 使用领土中心点作为球面锚点。
  - 使用势力颜色显示首都/据点。
  - 图层不参与 picking，不影响已有 hover/click。
- 后续：
  - 在同一 layer 边界上继续扩展前线、补给线、行动路径、天气和动画。

## GPU 玩法图层阶段结果

- 已新增首都/势力据点图标层：
  - 数据工具：`src/three/globeGameplayLayers.js`。
  - 单元测试：`tests/three/globeGameplayLayers.test.js`。
  - 渲染接入：`src/components/GpuGlobeMap.jsx` 的 `CapitalMarkerLayer`。
- marker 基于 `territory.is_capital` 和 `territory.owner` 生成，颜色来自势力颜色。
- marker 不参与 raycast，不影响现有 hover/click。
- 首版 sprite / mesh marker 出现过大方块和过大圆形覆盖问题，已修正为固定像素 shader point badge。
- 行政区中心点原本以方块感 `PointsMaterial` 显示，实际用途是行政区中心/状态锚点；当前已弱化为小圆点，精确命中继续由 GeoJSON picking index 负责。
- 验证通过：
  - `npm run test`
  - `npm run lint`
  - `npm run build`
  - `npm run playwright:smoke`
  - `npm run playwright:map`
- 视觉复查：超大红绿色块已消失，首都显示为势力色圆环徽章，普通行政区中心点显示为弱化小圆点。

### 首都 marker 与领土填充同步排查

- 2026-05-02 用户反馈：玩家首都 marker 看起来定在英国，但 marker 所在英国行政区没有显示玩家势力填充色。
- 排查方向：
  - 首都 marker 的 territory id、owner、经纬度锚点是否来自同一个 territory catalog 定义。
  - fill layer 的三角形 territory id 是否与游戏状态 territory id 完全一致。
  - 国家/行政区开局配置是否只改变了首都 marker 或 startView，而没有同步设置对应领土 owner。
- 验收标准：首都 marker、领土 owner、fill color buffer 三者必须一致，截图中 marker 所在行政区应显示势力色。

## P0 实现结果

- 已新增 `scripts/cache-admin-regions.mjs`，可通过 `npm run map:cache` 刷新本地地图数据。
- 已生成本地静态资源：
  - `public/data/ne_10m_admin_1_states_provinces.geojson`
  - `public/data/admin-regions-manifest.json`
- 当前缓存数据来自 Natural Earth GitHub raw，包含 4596 个 admin_1 feature，GeoJSON 字节大小约 40.7 MB。
- 已新增 `src/game/mapDataSources.js`，集中管理本地静态路径和远端兜底 URL。
- 已修改 `src/context/TerritoryGeometryContext.jsx`：
  - 优先加载 `/silicon-hegemony/data/ne_10m_admin_1_states_provinces.geojson`。
  - 本地加载失败时再 fallback 到远端 URL。
  - 对大型本地地图数据使用 `cache: 'no-store'`，避免开发和测试环境出现浏览器缓存写入噪声；长期缓存交给后续 hash 化二进制资产任务处理。
- 已新增 `tests/game/mapDataSources.test.js`，覆盖 basePath 静态路径构建。

## 验证情况

- `npm run map:cache`：通过，生成 4596 个 admin_1 feature 的本地缓存和 manifest。
- `npm run test`：通过，38 个测试全部通过。
- `npm run lint`：通过。
- `npm run build`：通过。
- `npm run playwright:smoke`：通过，`Canvas count: 1`。
- `npm run playwright:map`：通过，`Canvas=1440x900, zoom=93->99/99/100, brightRatio=0.6246, chromaRatio=0.4245, dragDiff=0.0601`。

## 遗留问题

- 40.7 MB GeoJSON 已解决外部网络依赖，但没有解决 JSON parse 和 geometry rebuild 的主线程成本。
- 下一步优先推进 `tasks/backlog/2026-05-02-gpu-map-geometry-cache-and-lod.md`，将边界、fill、center 和 picking index 预处理迁移到构建期资产。
- 更长期推进 `tasks/backlog/2026-05-02-gpu-map-binary-pipeline-worker.md`，用 hash manifest + `.bin` typed arrays 替代完整 GeoJSON 运行时解析。

## P1 几何缓存阶段结果

- 已启动并推进 `tasks/in-progress/2026-05-02-gpu-map-geometry-cache-and-lod.md`。
- 已完成单层高精度 geometry cache 基线：
  - 构建脚本：`scripts/build-map-geometry-cache.mjs`。
  - npm script：`npm run map:geometry`。
  - 资产目录：`public/data/geometry/`。
  - 运行时 loader：`src/game/mapGeometryCache.js`。
- 已生成 manifest 驱动的 typed array 资产：
  - boundary positions：855414 vertices，约 10.3 MB。
  - fill positions：1284170 triangles，约 46.2 MB。
  - fill territory indexes：约 5.1 MB。
  - territory ids：4561 个。
- 已修改运行时：
  - cache 后台加载，不阻塞主界面。
  - GPU globe 优先使用 cache；cache 缺失时回退现有运行时构建。
  - picking index 仍保持运行时构建，避免本阶段改变命中行为。
- 验证通过：
  - `npm run map:geometry`
  - `npm run test`
  - `npm run lint`
  - `npm run build`
  - `npm run playwright:smoke`
  - `npm run playwright:map`

## P1 下一阶段

- 已生成 `high` / `medium` / `low` boundary LOD 资产。
- 已按相机距离切换 boundary LOD。
- 已完成欧洲密集区域专项验证：德国 scoped map smoke 通过，`territories=16`，近景缩放达到 `99%`。
- 评估 fill layer 是否需要简化 LOD；当前继续使用高精度 fill cache，避免破坏行政区稳定填充。
- 将 picking index 也迁移到可缓存结构，或在二进制/Worker 管线中处理；后续任务：`tasks/in-progress/2026-05-03-gpu-fill-lod-picking-cache.md`。

## P1.5 Picking Cache 阶段计划

- 当前任务：`tasks/in-progress/2026-05-03-gpu-fill-lod-picking-cache.md`。
- 本轮优先目标：
  - 将 full world picking index 从运行时构建迁移到 `npm run map:geometry` 构建期。
  - 在 geometry manifest 中登记 picking cache schema 与资产路径。
  - 运行时 full world 优先 hydrate cache，失败时 fallback 到现有构建逻辑。
  - 国家/行政区 scoped map 保持 scoped runtime index，避免 full world index 命中不可玩领土。
- 本轮暂缓：
  - fill LOD 不直接启用。当前高精度 fill 是稳定可见填充的核心资产，只有在验证不会漏填、错填或破面后才拆分推进。
- 验收标准：
  - cache hydrate 与 runtime build 的基础命中结果一致。
  - full world 地图能加载预构建 picking cache。
  - scoped country map 仍只命中可玩范围。
  - 自动化验证通过：`npm run test`、`npm run lint`、`npm run build`、`npm run playwright:map`。

## P1.5 Picking Cache 阶段结果

- 已完成并迁移任务：`tasks/done/2026-05-03-gpu-fill-lod-picking-cache.md`。
- 已将 full world picking bucket 从运行时完整计算拆分到构建期：
  - 构建脚本：`scripts/build-map-geometry-cache.mjs`。
  - 运行时 loader：`src/game/mapGeometryCache.js`。
  - picking API：`src/three/globePickingIndex.js`。
  - 渲染接入：`src/components/GpuGlobeMap.jsx`。
- 已生成小体积 bucket cache：
  - `public/data/geometry/picking-buckets.json`：约 295 KB。
  - bucket 数量：491。
  - polygon key 数量：8353。
  - 构建期记录的 picking bucket 构建耗时：约 142ms。
- 曾评估完整 polygon picking JSON，资产约 29.5 MB，只为节省约 138ms bucket 构建，不划算；已改为小体积 bucket cache，避免新增大 JSON parse 成本。
- runtime 策略：
  - full world 且 cache 可用时，复用 cache bucket 并从当前 catalog 构建 polygon，保证命中精度不变。
  - cache 缺失、schema 不匹配或 polygon 顺序不一致时 fallback 到 runtime build。
  - country scoped map 继续使用 scoped runtime picking index，避免 full world bucket 命中不可玩领土。
- fill LOD 结论：
  - 本轮不启用 fill LOD。当前高精度 fill cache 是稳定可见填充的核心资产，暂不为了小幅性能收益承担漏填、错填或破面的风险。
  - 后续如果继续压缩初始化，应优先推进二进制/Worker 管线，让 GeoJSON parse、polygon 构建和 scoped geometry 进入后台或预处理资产。
- 验证通过：
  - `npm run map:geometry`
  - `npm run lint`
  - `npm test`
  - `npm run build`
  - `npm run playwright:map`
  - `npm run playwright:smoke`
- 浏览器复查：
  - 重启 dev server 后访问 `http://127.0.0.1:5174/silicon-hegemony`，console 无新增 error/warning。

## P1 边界 LOD 阶段结果

- 已扩展 `scripts/build-map-geometry-cache.mjs`，生成三档 boundary LOD：
  - `high`：855414 vertices，近景使用。
  - `medium`：325998 vertices，中景使用。
  - `low`：123960 vertices，远景使用。
- 已扩展 `src/game/mapGeometryCache.js`：
  - 加载所有 boundary LOD。
  - 提供 `selectMapGeometryBoundaryLod`。
- 已修改 `src/components/GpuGlobeMap.jsx`：
  - 将 `cameraDistance` 传入 GPU scene。
  - 根据相机距离选择 boundary positions。
  - LOD 切换时只替换 boundary geometry，fill/center/picking 保持稳定。
- 已新增 LOD 选择测试。
- 已新增预构建 `territory-catalog.json`，运行时不再需要从 GeoJSON 重新推导 definitions、adjacency 和 representative point。
- 实测 4561 个行政区：运行时 catalog 重建约 2.3s，cache 挂接约 4ms。
- 验证通过：
  - `npm run map:geometry`
  - `npm run test`
  - `npm run lint`
  - `npm run build`
  - `npm run playwright:smoke`
  - `npm run playwright:map`
