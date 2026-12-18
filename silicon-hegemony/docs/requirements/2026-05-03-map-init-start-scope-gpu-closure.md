# 地图初始化提速、开局范围修复与 GPU 收尾需求

## 状态

- 当前状态：已完成
- 创建日期：2026-05-03
- 关联任务：`tasks/done/2026-05-03-map-init-start-scope-gpu-closure.md`
- 关联路线图：
  - `docs/requirements/2026-05-02-map-zoom-start-scope-i18n.md`
  - `docs/requirements/2026-05-02-gpu-map-optimization-roadmap.md`
  - `docs/requirements/2026-05-03-gpu-overlay-anchoring-render-architecture.md`

## 背景

用户反馈三项问题：

1. 地图初始化还需要继续提速。
2. 国家级或行政区块级别开局疑似有 bug，例如选择只以一个国家地图为基础似乎没有生效。
3. GPU 相关计划任务需要继续收尾。

当前项目已经有本地 GeoJSON、geometry cache、boundary LOD、stable fill cache 和 GPU gameplay overlay。但运行时仍需要加载完整 GeoJSON 并构建 `territoryCatalog`，设置页和开局范围逻辑也需要重新核对。

## 目标

- 降低进入游戏前的地图初始化阻塞时间。
- 修复国家级/行政区块级开局配置没有正确影响游戏状态或地图视角的问题。
- 明确“国家地图开局”的第一阶段语义：国家聚焦视角 + 可选国家范围开局，而不是只改变 UI 文案。
- 收尾 GPU geometry/cache/LOD 任务中已经完成但未迁移或未验证的事项。

## 当前疑点

- `TerritoryGeometryProvider` 可能在模式选择或设置页阶段就等待完整地图数据，导致初始化感知过慢。
- `startLocationConfig` 中的玩家开局范围和地图视角范围可能混淆：选择“国家地图”可能只设置了 `startView`，没有限制玩家或 AI 的领土初始化范围。
- 国家名称/行政区块 id 在 UI 选项、`territoryCatalog.definitionsById` 和 `createInitialGameState` 之间可能存在不一致或 fallback。
- GPU cache 已降低 geometry build 成本，但 picking index 和 territory catalog 仍在运行时构建。

## 本轮范围

- 优先让模式选择和设置页不被地图数据初始化阻塞。
- 排查并修复 `startLocationConfig` 的国家/行政区开局配置链路。
- 增加单元测试覆盖：
  - 指定国家开局只拥有该国家行政区。
  - 国家地图视角跟随指定国家或玩家国家。
  - 指定行政区开局只拥有该行政区。
- 增强 Playwright map smoke，验证国家地图开局后地图状态/文本状态与配置一致。
- 收尾 GPU geometry/cache/LOD 任务文档。

## 本轮不做

- 不把国家地图渲染改为真正裁剪后的平面地图。
- 不引入新的地图数据源。
- 不一次性把 picking index 完全二进制化，若发现成本可拆后续任务。
- 不恢复 Pixi fallback。

## 验收标准

- 模式选择和设置页可以更快出现，不被完整地图初始化阻塞。
- 指定国家开局会让玩家拥有该国家行政区，而不是只聚焦地图。
- 指定行政区开局会让玩家只拥有该行政区。
- 国家地图视角选择会在进入游戏后聚焦对应国家。
- `npm run lint`、`npm test`、`npm run build`、`npm run playwright:smoke`、`npm run playwright:map` 通过。
- 相关任务文档完成回写，GPU 已完成事项迁移到 done 或留下明确 backlog。

## 实现结果

- 地图初始化提速：
  - `TerritoryGeometryProvider` 不再用全屏 `INITIALIZING GLOBE MAP` 阻塞设置页。
  - 设置页会立即出现，地图数据在后台加载；地图未就绪时只禁用依赖地图目录的下拉和“保存配置并开始”。
  - geometry cache manifest 新增 `territory-catalog.json`，运行时优先从预构建 catalog 恢复 definitions、adjacency 和 representative point。
  - GeoJSON 只做 feature 挂接，不再每次从头推导 catalog。
  - 实测 4561 个行政区：运行时 catalog 重建约 2.3s，cache 挂接约 4ms。
- 国家/行政区开局修复：
  - `startScope` 明确控制玩家拥有范围。
  - `mapScope=COUNTRY` 明确控制 playable map scope，不再只是相机聚焦。
  - `createInitialGameState` 新增 `playableTerritoryIds`。
  - 国家地图会把 `territories` 初始化限制到目标国家行政区；指定国家地图目标时，也会约束随机国家开局的实际范围。
  - 指定行政区开局继续保持只拥有单个行政区。
- GPU scoped 渲染：
  - `GpuGlobeMap` 根据 `playableTerritoryIds` 构建 scoped territory catalog。
  - 国家地图下 boundary、fill、picking、capital marker、gameplay icons 和 action animations 都只消费 scoped catalog。
  - 全世界地图继续使用 geometry cache 和 boundary LOD。
- UI/UX：
  - 修复地图模式栏和缩放控件在底部互相抢点击的问题，缩放控件上移到独立层。
  - 修复地图数据加载期间 MUI Select 因保存过的国家值触发 out-of-range warning。
- GPU 计划收尾：
  - `tasks/in-progress/2026-05-02-gpu-map-geometry-cache-and-lod.md` 已完成并迁移到 `tasks/done/2026-05-02-gpu-map-geometry-cache-and-lod.md`。
  - 后续 fill LOD 与 picking cache 拆分为 `tasks/backlog/2026-05-03-gpu-fill-lod-picking-cache.md`。

## 验证结果

- `npm run map:geometry`：通过。
- `npm run lint`：通过。
- `npm test`：通过，68 个测试全部通过。
- `npm run build`：通过。
- `npm run playwright:smoke`：通过，`Canvas count: 1`。
- `npm run playwright:map`：通过，`Canvas=1440x900, zoom=93->99/99/100`。
- 德国密集区 scoped map smoke：通过，`country=Germany, territories=16, zoom=99%`。
- in-app browser 复查：
  - 点击“本地游玩”后设置页直接出现。
  - console 无 error，地图数据加载期间无 MUI Select warning。

## 遗留事项

- 国家地图当前是 GPU globe scoped country map，不是平面地图；后续如需要可单独设计平面国家战区模式。
- picking index 仍在运行时从 scoped/full feature 构建，已拆到后续 backlog。
- full world 仍需要加载完整 GeoJSON feature 供 picking 和 scoped runtime geometry 使用；更长期可推进二进制/Worker 管线。
