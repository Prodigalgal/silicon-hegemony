# GPU Fill LOD 与 Picking Cache 后续任务

## 状态

- 当前状态：已完成
- 创建日期：2026-05-03
- 启动日期：2026-05-03
- 完成日期：2026-05-03
- 优先级：P2
- 关联需求：`docs/requirements/2026-05-02-gpu-map-optimization-roadmap.md`
- 拆分来源：`tasks/done/2026-05-02-gpu-map-geometry-cache-and-lod.md`

## 背景

GPU geometry cache 与 boundary LOD 已闭环，运行时也可以从预构建 `territory-catalog.json` 快速恢复 catalog。当前 fill layer 仍使用高精度 cache，picking index 仍从 GeoJSON feature 运行时构建。它们不是当前唯一卡顿来源，但随着地图范围、国家 scoped map 和更多 gameplay overlay 增加，后续仍值得继续压缩。

本轮优先推进 `picking index cache/manifest`。实现过程中曾评估完整 polygon picking JSON，但真实资产约 29.5 MB，只为节省约 138ms 的 bucket 构建，不划算。因此最终采用小体积 `picking bucket cache`：polygon 仍从当前 GeoJSON catalog 构建，bucket 候选表由构建期预处理并在运行时 hydrate。

## 目标

- 增加 picking index 构建/加载耗时指标，便于后续判断收益。
- 设计 picking cache manifest，并在构建期输出稳定资产。
- 运行时优先使用 picking cache，失败时回退运行时构建。
- 保证精确命中、稳定填充和国家 scoped map 不回退。
- 评估 fill layer 是否需要 LOD 或区域裁剪，本轮只做结论和后续拆分，不贸然降低填充精度。

## 实现结果

- `src/three/globePickingIndex.js`
  - 拆分 `buildGlobePickingPolygons` 与 bucket 构建逻辑。
  - 新增 `serializeGlobePickingBucketCache`。
  - 新增 `hydrateGlobePickingIndexFromBucketCache`。
  - 增加 polygon key 校验，避免 cache 与 GeoJSON 顺序不一致时误命中。
- `scripts/build-map-geometry-cache.mjs`
  - 在 `npm run map:geometry` 中输出 `public/data/geometry/picking-buckets.json`。
  - 在 `map-geometry-manifest.json` 中登记 `assets.pickingBuckets`。
  - 在 manifest `meta.picking` 中记录 bucket 数、polygon 数、schema、构建耗时和资产字节数。
- `src/game/mapGeometryCache.js`
  - 运行时加载可选 `pickingBucketCache`。
  - cache 资源缺失或加载失败时不让 geometry cache 整体失败。
- `src/components/GpuGlobeMap.jsx`
  - full world cache 可用时 hydrate 预构建 bucket。
  - cache 不可用时 fallback 到 `buildGlobePickingIndex`。
  - scoped country map 仍使用 scoped runtime picking index，避免命中范围外领土。
- `tests/three/globePickingIndex.test.js`
  - 覆盖 bucket cache hydrate 命中一致性。
  - 覆盖损坏 bucket index 拒绝。
  - 覆盖 polygon 顺序不一致拒绝。
- `tests/game/mapGeometryCache.test.js`
  - 覆盖 manifest 可选 picking bucket cache 加载。

## 资产结果

- `public/data/geometry/picking-buckets.json`：约 295 KB。
- bucket 数量：491。
- polygon key 数量：8353。
- 构建期记录 picking bucket 构建耗时：约 142ms。
- 未保留完整 `picking-index.json`，避免引入约 29.5 MB 的额外 JSON parse 成本。

## 待办清单

- [x] 增加 picking index 构建耗时指标。
- [x] 设计 picking cache manifest。
- [x] 构建期输出 picking bucket 数据。
- [x] 运行时优先加载 picking cache，失败时 fallback。
- [x] 增加 full world 与 country scoped map 验证。
- [x] 评估 fill LOD 是否必要，并形成后续任务或明确暂缓。

## 验收结果

- picking bucket cache 不改变现有命中结果。
- full world 地图优先使用预构建 bucket cache。
- country scoped map 不误命中范围外领土。
- fill LOD 本轮明确暂缓，保留高精度 fill cache 以维持稳定填充。

## 验证情况

- `npm run map:geometry`：通过，生成 491 个 picking bucket，`picking-buckets.json` 约 295 KB。
- `npm run lint`：通过。
- `npm test`：通过，72 个测试全部通过。
- `npm run build`：通过。
- `npm run playwright:map`：通过，国家地图 scoped smoke、缩放、滚轮缩放、拖拽响应均通过。
- `npm run playwright:smoke`：通过，Canvas count: 1。
- 浏览器复查：重启 dev server 后访问 `http://127.0.0.1:5174/silicon-hegemony`，console 无新增 error/warning。

## 遗留问题与后续建议

- 本轮只把 bucket 候选表迁移到构建期；polygon 构建仍依赖运行时 GeoJSON catalog。
- 下一步若继续压缩初始化，应推进 `tasks/backlog/2026-05-02-gpu-map-binary-pipeline-worker.md`，把 GeoJSON parse、polygon 构建和 scoped geometry 迁到 Worker 或二进制资产。
- fill LOD 暂不启用；除非后续有稳定填充专项验证，否则不要为了远景性能牺牲行政区填充精度。
