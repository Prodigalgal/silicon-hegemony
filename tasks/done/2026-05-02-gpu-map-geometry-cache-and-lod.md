# GPU 地图几何缓存与 LOD 任务

## 状态

- 当前状态：已完成
- 创建日期：2026-05-02
- 优先级：P1
- 关联需求：`docs/requirements/2026-05-02-gpu-map-optimization-roadmap.md`
- 前置任务：`tasks/done/2026-05-02-gpu-map-local-data-cache.md`

## 任务目标

1. 将边界线、稳定填充、中心点和 picking index 的预处理逐步迁移到构建期。
2. 建立 manifest 驱动的 geometry asset 加载流程。
3. 为密集区域准备 LOD，远景降低顶点压力，近景保留高精度边界。
4. 降低每次进入游戏时的主线程 geometry build 成本。

## 初步方案

- 先复用现有 `globeGeometry`、`globeFillPreprocess` 和 `globePickingIndex` 的纯函数能力。
- 新增构建脚本输出 typed array 可加载资源。
- manifest 记录版本、源数据 hash、LOD 层级、buffer 字节范围。
- 运行时根据相机距离与视图范围选择 LOD。

## 本轮详细规划

### 阶段 A：任务迁移与范围收敛

- 将 backlog 迁移到 in-progress。
- 本轮先做单层高精度 geometry cache 基线。
- LOD 先写入 manifest 设计和后续任务边界，不在同一轮引入多层级切换，避免同时动资产格式和相机策略。

### 阶段 B：构建期 geometry cache

- 新增 `scripts/build-map-geometry-cache.mjs`。
- 从 `public/data/ne_10m_admin_1_states_provinces.geojson` 读取本地缓存。
- 复用 `buildTerritoryCatalog`、`buildGpuGlobeGeometry`、`buildStableGlobeFillGeometry` 生成：
  - boundary positions。
  - center positions。
  - center territory ids。
  - fill positions。
  - fill territory ids by triangle。
- 输出到 `public/data/geometry/`。
- manifest 记录 version、source file、source hash、LOD key、各 buffer 文件、统计信息。

### 阶段 C：运行时读取 cache

- 新增 `src/game/mapGeometryCache.js`。
- `TerritoryGeometryContext` 在地图数据加载后并行尝试加载 geometry cache。
- `GpuGlobeMap` 优先使用 cache 中的 typed arrays 创建 `BufferGeometry`。
- 如果 cache 缺失、版本不匹配或加载失败，回退现有运行时构建路径。

### 阶段 D：测试与验证

- 增加单元测试覆盖 cache URL 与 manifest 解析。
- 运行 `npm run map:geometry`。
- 运行 `npm run test`、`npm run lint`、`npm run build`。
- 重启 dev server 后运行 `npm run playwright:smoke` 和 `npm run playwright:map`。

### 阶段 E：回写与后续

- 回写任务和路线图。
- 若单层 cache 稳定，再把多层 LOD 切换作为下一阶段继续推进。

## 待办清单

- [x] 迁移任务到 in-progress。
- [x] 补充本轮详细规划。
- [x] 新增 geometry cache 构建脚本。
- [x] 增加 npm script。
- [x] 生成 geometry cache 静态资产和 manifest。
- [x] 接入运行时 cache 加载。
- [x] 保留运行时 fallback。
- [x] 增加测试。
- [x] 运行验证。
- [x] 回写实现结果和后续建议。
- [x] 设计多层 LOD 生成参数。
- [x] 接入基于相机距离的 LOD 切换。
- [x] 对欧洲等密集区做近景/远景视觉对比验证。

## 验收标准

- 构建期可以生成至少一个 geometry cache manifest。
- 运行时可以读取 cache 并跳过主要 geometry rebuild。
- 欧洲等密集区域深度缩放仍保留清晰边界。
- Playwright 地图 smoke 通过，视觉指标不低于当前版本。

## 实现记录

- 已新增 `scripts/build-map-geometry-cache.mjs`。
- 已新增 `npm run map:geometry`。
- 已生成高精度单层 geometry cache：
  - `public/data/geometry/map-geometry-manifest.json`
  - `public/data/geometry/boundary-positions.f32.bin`
  - `public/data/geometry/center-positions.f32.bin`
  - `public/data/geometry/center-territory-indexes.u32.bin`
  - `public/data/geometry/fill-positions.f32.bin`
  - `public/data/geometry/fill-territory-indexes.u32.bin`
  - `public/data/geometry/territory-ids.json`
- cache manifest 已记录：
  - version：1。
  - source sha256。
  - LOD key：`high`。
  - boundary vertices：855414。
  - fill triangles：1284170。
  - source feature count：4596。
- 已新增 `src/game/mapGeometryCache.js`：
  - 负责 manifest URL 构建。
  - 负责 typed array asset 加载。
  - 负责将 compact territory indexes 解码回 territory ids。
- 已修改 `TerritoryGeometryContext`：
  - geometry cache 在后台加载，不阻塞主界面和设置页。
  - cache 加载失败时 warning 并回退运行时构建。
- 已修改 `GpuGlobeMap`：
  - 优先使用 geometry cache 的 boundary、center 和 fill typed arrays。
  - cache 缺失时继续使用 `buildGpuGlobeGeometry` / `buildStableGlobeFillGeometry`。
  - picking index 暂时仍从 territory catalog 构建，保证命中逻辑不改变。
- 已新增 `tests/game/mapGeometryCache.test.js`。
- 2026-05-03 追加：
  - geometry cache manifest 新增 `territory-catalog.json`。
  - 运行时优先从预构建 catalog 恢复 definitions、adjacency 和 representative point。
  - GeoJSON feature 只做轻量挂接，避免每次初始化重新推导 catalog。
  - 实测 4561 个行政区：运行时重建 catalog 约 2.3s，cache 挂接约 4ms。
- 已扩展边界 LOD：
  - `high`：近景，855414 boundary vertices，约 10.3 MB。
  - `medium`：中景，325998 boundary vertices，约 3.9 MB。
  - `low`：远景，123960 boundary vertices，约 1.5 MB。
- 已修改 runtime LOD 选择：
  - `cameraDistance < 2.2` 使用 `high`。
  - `2.2 <= cameraDistance < 3.6` 使用 `medium`。
  - `cameraDistance >= 3.6` 使用 `low`。
- fill layer 暂时继续使用高精度 cache，避免简化 fill 引入行政区填充破面风险。
- picking index 继续运行时构建，避免本阶段改变命中结果。

## 验证情况

- `npm run map:geometry`：通过。
- `npm run test`：通过，42 个测试全部通过。
- `npm run lint`：通过。
- `npm run build`：通过。
- `npm run playwright:smoke`：通过，`Canvas count: 1`。
- `npm run playwright:map`：通过，`Canvas=1440x900, zoom=93->99/99/100, brightRatio=0.6806, chromaRatio=0.4690, dragDiff=0.0528`。
- 2026-05-03 追加验证：
  - `npm run map:geometry`：通过，生成 `territory-catalog.json`。
  - 德国密集区专项 smoke：通过，`country=Germany, territories=16, zoom=99%`。

## 阶段结论

- geometry cache 基线已完成，运行时不再必须即时重建 boundary/fill/center 几何。
- boundary 已完成 `high` / `medium` / `low` 三档 LOD，并按相机距离切换。
- 本任务的 geometry cache、boundary LOD、运行时 cache 加载、欧洲密集区验证已闭环。
- fill LOD 和 picking index cache 不继续混在本任务中，已拆分到后续 backlog，避免一个任务长期无法归档。

## 备注

- 本轮先做高精度单层 cache；多层 LOD 切换在 cache 基线稳定后继续推进。
