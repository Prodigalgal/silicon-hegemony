# GPU 地图本地数据缓存任务

## 状态

- 当前状态：已完成
- 创建日期：2026-05-02
- 优先级：P0
- 关联需求：`docs/requirements/2026-05-02-gpu-map-optimization-roadmap.md`

## 任务目标

1. 将当前运行时依赖的 Natural Earth admin_1 GeoJSON 缓存到项目本地。
2. 运行时优先加载本地静态资源，避免首屏强依赖 GitHub raw。
3. 提供可重复执行的缓存刷新脚本，并记录来源 manifest。
4. 保留开发兜底，但不把远端 URL 作为默认路径。

## 详细规划

### 阶段 A：文档与任务

- 创建 GPU 地图优化路线图。
- 创建本任务文件，并关联路线图。
- 明确本轮只处理地图数据加载来源，不引入几何二进制缓存。

### 阶段 B：缓存脚本与静态资源

- 新增 `scripts/cache-admin-regions.mjs`。
- 下载 `ne_10m_admin_1_states_provinces.geojson` 到 `public/data/`。
- 写入 `public/data/admin-regions-manifest.json`，记录源 URL、生成时间、字节大小。
- 在 `package.json` 增加 `map:cache` script。

### 阶段 C：运行时 local-first 加载

- 修改 `TerritoryGeometryContext`。
- 优先请求 `${NEXT_PUBLIC_BASE_PATH}/data/ne_10m_admin_1_states_provinces.geojson`。
- 本地请求失败时再尝试远端 URL，并在 console 中给出 warning。
- 错误信息包含本地和远端加载失败原因。

### 阶段 D：验证与回写

- 运行单元测试、lint、build。
- 重启 dev server 后运行 Playwright smoke 和地图视觉 smoke。
- 回写需求路线图和本任务。

## 待办清单

- [x] 创建路线图文档。
- [x] 创建本任务文件。
- [x] 新增缓存刷新脚本。
- [x] 增加 npm script。
- [x] 生成本地地图数据文件和 manifest。
- [x] 接入运行时 local-first 加载。
- [x] 运行自动化验证。
- [x] 回写实现结果与遗留问题。

## 验收标准

- 默认运行时不直接依赖远端 GitHub GeoJSON。
- `npm run map:cache` 可刷新本地地图数据。
- 本地资源缺失时有清晰 fallback 和错误信息。
- 地图 smoke 仍能渲染非空 GPU canvas。
- 所有自动化验证通过。

## 实现记录

- 已新增 `scripts/cache-admin-regions.mjs`：
  - 下载 Natural Earth `ne_10m_admin_1_states_provinces.geojson`。
  - 校验 payload 是 GeoJSON `FeatureCollection`。
  - 写入 `public/data/ne_10m_admin_1_states_provinces.geojson`。
  - 写入 `public/data/admin-regions-manifest.json`。
- 已在 `package.json` 增加 `map:cache` script。
- 已新增 `src/game/mapDataSources.js`：
  - 集中定义 app basePath、本地静态路径和远端 fallback URL。
  - 提供 `getAdminRegionDataUrls`，避免路径散落在组件中。
- 已修改 `src/context/TerritoryGeometryContext.jsx`：
  - 优先加载本地静态地图数据。
  - 本地加载失败时 fallback 到远端 URL。
  - 对大型地图数据 fetch 使用 `cache: 'no-store'`，避免开发和测试环境浏览器缓存写入错误。
- 已新增 `tests/game/mapDataSources.test.js`，覆盖 basePath 和 root deployment 路径。
- 已生成本地地图数据：
  - feature 数：4596。
  - GeoJSON 大小：40726851 bytes。

## 验证情况

- `npm run map:cache`：通过。
- `npm run test`：通过，38 个测试全部通过。
- `npm run lint`：通过。
- `npm run build`：通过。
- `npm run playwright:smoke`：通过，`Canvas count: 1`。
- `npm run playwright:map`：通过，`Canvas=1440x900, zoom=93->99/99/100, brightRatio=0.6246, chromaRatio=0.4245, dragDiff=0.0601`。

## 遗留问题

- 本地 GeoJSON 约 40.7 MB，适合作为 P0 离线/稳定性改进，但仍不是最终性能形态。
- 首次加载仍需要 JSON parse、catalog build、geometry build 和 picking index build。
- 下一步应推进几何缓存与 LOD，把运行时预处理转为构建期资产。
