# 地图几何缓存渐进式加载优化

- 状态：done（原阶段完成）
- 2026-12-17 复核：轻量目录与重型几何分开加载已实施；Setup 与地图加载探针已有实测。

## 关联

- 需求：`docs/requirements/2026-05-26-map-geometry-progressive-loading.md`
- 前置：`tasks/done/2026-05-26-map-boundary-topology-quality.md`

## 范围

- [x] 拆分 map geometry cache 的轻量 manifest/catalog 加载。
- [x] 拆分 runtime 渲染所需的重型 fill/boundary/picking 加载。
- [x] 调整 `TerritoryGeometryContext`，让 Setup 目录 readiness 不再等待重型几何。
- [x] 在地图诊断中暴露 cache 加载阶段。
- [x] 补充单元测试和浏览器回归。

## 实施记录

- 2026-05-26：确认当前 `loadMapGeometryCache()` 会一口气加载 `fill-positions`、三档 boundary、picking buckets 等重资产；Setup 页只需要 catalog，却被重型渲染资产耦合。
- 2026-05-26：新增 `loadMapGeometryCatalogCache()`，Setup 目录阶段只加载 `map-geometry-manifest.json`、`territory-catalog.json`、`territory-ids.json`。
- 2026-05-26：新增 `loadMapGeometryOutlineCacheFromCatalog()`，地图挂载后先加载中心点、picking bucket、medium/low boundary，形成 `outline` 阶段。
- 2026-05-26：完整 `render` 阶段再加载 `fill-positions`、`fill-territory-indexes` 和 high boundary；`render_map_to_text` 暴露 `geometryCacheStage`、boundary/fill 计数。
- 2026-05-26：全球地图在缓存加载中不再同步重建全量 GeoJSON fill；国家聚焦地图仍允许局部 runtime fill，保证点击选区交互可用。
- 2026-05-26：`playwright-world-globe-lod-smoke` 的入口点击增加 hydration 等待，降低初始页事件尚未绑定时的偶发失败。

## 验证记录

- `npm run lint`
- `npm test`
- `npm run build`
- `BASE_URL=http://127.0.0.1:5174 npm run playwright:map`
- `BASE_URL=http://127.0.0.1:5174 npm run playwright:world-lod`
- Browser 最终检查：`http://127.0.0.1:5174/silicon-hegemony` 首屏非空，console error/warn 为空。
- Setup 网络探针：进入 Setup 后 geometry 请求只有 `map-geometry-manifest.json`、`territory-catalog.json`、`territory-ids.json`，`heavyAtSetup=[]`。
- 地图阶段探针：初始 `loading`，随后 `outline` 使用 medium boundary `363500` 顶点，最终 `render` 恢复 fill `1284170` triangles。

## 后续事项

- 若渐进式加载后远景仍有明显 GPU 压力，再推进远景边界贴图化或 fill LOD。
- 若需要进一步压缩网络体积，可以考虑把 `fill-positions.f32.bin` 切片或按视域/国家分块加载。
