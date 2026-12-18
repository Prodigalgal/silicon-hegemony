# 地图初始化、开局范围与 GPU 收尾任务

## 状态

- 当前状态：已完成
- 创建日期：2026-05-03
- 优先级：P1
- 关联需求：`docs/requirements/2026-05-03-map-init-start-scope-gpu-closure.md`

## 目标

继续收尾 GPU 地图相关任务，重点解决地图初始化慢、国家/行政区开局配置不生效或语义混乱的问题，并把已完成的 GPU geometry/cache/LOD 事项归档。

## 待办清单

- [x] 创建本地需求文档。
- [x] 创建本地任务文件。
- [x] 排查地图初始化阻塞路径。
- [x] 排查国家级/行政区级开局配置链路。
- [x] 修复设置页/模式选择被地图数据阻塞的问题。
- [x] 修复指定国家/行政区开局生效问题。
- [x] 增加或更新单元测试。
- [x] 更新 Playwright smoke/map 验证。
- [x] 收尾 GPU geometry/cache/LOD 任务状态。
- [x] 运行 lint/test/build/smoke/map。
- [x] 回写需求、任务和 progress。

## 初步方案

- 将 `TerritoryGeometryProvider` 的完整地图初始化从模式选择/设置页阶段延后到真正进入游戏后。
- 对设置页需要的国家/行政区选项使用独立轻量加载或惰性加载，避免一开始就挂起全局地图。
- 明确 `startLocationConfig`：
  - `startType` 控制玩家初始拥有范围。
  - `mapScope` 控制地图初始视角。
  - 两者互不覆盖，但默认值可以跟随用户选择。
- 若 Playwright 脚本只验证缩放，没有验证开局范围，需要补充 `render_game_to_text` 或 DOM 状态检查。

## 风险

- 延迟地图 provider 可能影响依赖 `territoryCatalog` 的设置页选项，需要保留选项加载能力。
- 修复开局范围时要避免破坏随机开局和实时 AI 初始化。
- GPU geometry/cache 任务迁移时不能误删仍在进行的 gameplay layer 任务。

## 验收标准

- 国家/行政区指定开局的单元测试稳定通过。
- 浏览器 smoke 能从设置页进入游戏，并保持单 canvas。
- 国家地图开局后 `startView` 与玩家开局范围一致。
- GPU geometry/cache/LOD 已完成部分的任务状态清晰。

## 实现记录

- 初始化提速：
  - `TerritoryGeometryProvider` 改为非阻塞 provider，设置页先出现，地图数据后台初始化。
  - `scripts/build-map-geometry-cache.mjs` 输出 `territory-catalog.json`。
  - `loadMapGeometryCache` 加载预构建 catalog。
  - `buildTerritoryCatalogFromCache` 将 GeoJSON feature 轻量挂接到预构建 definitions/adjacency。
  - 4561 个行政区 catalog 从运行时重建约 2.3s 降为 cache 挂接约 4ms。
- 开局范围：
  - `createInitialGameState` 新增 `playableTerritoryIds`。
  - `mapScope=COUNTRY` 会限制 active territories 到目标国家。
  - 指定国家地图目标时，随机国家开局也会被约束到该国家。
  - 仍保留指定国家拥有全国、指定行政区只拥有单区的语义。
- GPU 渲染：
  - `GpuGlobeMap` 支持 scoped territory catalog。
  - 国家地图不再渲染完整世界 geometry，而是渲染目标国家范围。
  - 全世界地图继续使用 geometry cache 和 LOD。
- UI/UX：
  - 缩放控件上移，避开底部地图模式栏。
  - 地图选项未加载时 Select 使用空值，消除 MUI out-of-range warning。
- GPU 任务收尾：
  - geometry cache/LOD 任务迁移到 done。
  - fill LOD/picking cache 拆分到 backlog。

## 验证记录

- `npm run map:geometry`：通过。
- `npm run lint`：通过。
- `npm test`：通过，68 个测试全部通过。
- `npm run build`：通过。
- `npm run playwright:smoke`：通过。
- `npm run playwright:map`：通过。
- 德国密集区专项 smoke：通过，`country=Germany, territories=16, zoom=99%`。
- in-app browser：设置页非阻塞出现，console 无 error/warning。

## 后续建议

- 推进 `tasks/backlog/2026-05-03-gpu-fill-lod-picking-cache.md`。
- 需要真正平面国家地图时，单独设计“国家战区投影模式”，不要混入 GPU globe scoped map。
