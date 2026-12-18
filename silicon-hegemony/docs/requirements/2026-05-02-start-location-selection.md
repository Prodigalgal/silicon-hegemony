# 开局国家 / 行政区块选择需求记录

## 状态

- 当前状态：已完成
- 创建日期：2026-05-02
- 关联任务：`tasks/done/2026-05-02-start-location-selection.md`

## 背景

当前游戏开始时只配置势力数量、势力控制方式和 AI 服务，初始领土由 `createInitialGameState` 随机为每个势力分配一个首都。用户希望在游戏开始前决定玩家的开局尺度：可以从一个国家开始，也可以从一个行政区块开始，并且两种尺度都支持指定或随机。

这个需求会影响开局公平性、玩家战略预期和后续地图交互，因此不能只在 UI 中增加选项，必须把开局选择作为 simulation 的正式输入，并纳入测试。

## 目标

1. 游戏开始前允许选择开局范围：
   - 国家。
   - 行政区块。
2. 国家开局支持：
   - 指定国家。
   - 随机国家。
3. 行政区块开局支持：
   - 指定行政区块。
   - 随机行政区块。
4. 选择结果写入本地 setup 配置，并传入 `startGame`。
5. `createInitialGameState` 根据开局配置生成玩家初始控制范围。

## 规则定义

- 本轮实现作用于首个人类势力；如果没有人类势力，则作用于 `faction_1`。
- 国家开局：
  - 随机或指定一个国家。
  - 玩家初始拥有该国家下所有行政区块。
  - 玩家首都从该国家行政区块中按战略价值选择，优先考虑 `serverNodeLevel`、`moneyYield` 和 `basePopulation`。
- 行政区块开局：
  - 随机或指定一个行政区块。
  - 玩家初始只拥有该行政区块，并将其设为首都。
- AI 势力：
  - 继续从玩家未占领的连通行政区块中随机选择首都。
  - 若剩余连通区块不足，再从全量未占领区块补足。

## 范围

- 修改 setup UI 的全局设定步骤，增加开局范围和指定目标选择。
- 新增地图目录查询 helper，用于提供国家和行政区块选项。
- 修改游戏初始化规则，支持 `startLocationConfig`。
- 保持地图渲染、GPU picking、回合引擎和 AI 配置流程不变。
- 保持旧 localStorage 配置可读取，避免历史配置导致 setup 崩溃。

## 非目标

- 本轮不实现每个势力分别选择开局国家或行政区块。
- 本轮不新增国家平衡评分、难度评级或高级筛选。
- 本轮不改变 AI 指挥官 prompt。
- 本轮不改变地图边界渲染和行政区命中算法。

## 风险

- 某些国家只有一个行政区块，国家开局与行政区块开局体验接近。
- 小国开局和大国开局强度差异会很大，这是玩法选择的一部分，后续可能需要难度提示。
- 如果目录尚未初始化，setup UI 需要优雅显示空选项或回退默认随机。
- localStorage 旧格式需要兼容，否则会影响已保存 AI 配置的玩家。

## 验收标准

- setup 第一阶段可以选择“国家 / 行政区块”和“随机 / 指定”。
- 指定国家时，下拉列表显示国家选项；指定行政区块时，下拉列表显示行政区块选项。
- 开始游戏后：
  - 国家开局会让首个人类势力拥有该国家全部行政区块。
  - 行政区块开局只拥有指定或随机行政区块。
  - AI 首都不会覆盖玩家已拥有的行政区块。
- 旧 localStorage 格式仍能恢复势力配置。
- 单元测试覆盖指定国家开局、指定行政区块开局和选项 helper。

## 实现记录

- 已新增开局配置模型：
  - `START_LOCATION_SCOPE`。
  - `START_LOCATION_SELECTION_MODE`。
  - `DEFAULT_START_LOCATION_CONFIG`。
  - `normalizeStartLocationConfig`。
- 已新增地图目录选项 helper：
  - `getCountryNames`。
  - `getTerritoriesByCountry`。
  - `getCountrySelectionOptions`。
  - `getTerritorySelectionOptions`。
  - `buildCountrySelectionOptionsFromCatalog`。
  - `buildTerritorySelectionOptionsFromCatalog`。
- 已修改 setup UI：
  - 全局设定中增加“玩家开局”配置。
  - 支持国家 / 行政区块。
  - 支持随机 / 指定。
  - 指定国家和指定行政区块显示对应下拉选项。
  - 审阅步骤显示开局摘要。
- 已修改本地保存格式：
  - 新格式保存 `{ factionsConfig, startLocationConfig }`。
  - 旧格式仍按纯 `factionsConfig` map 读取。
- 已修改游戏初始化：
  - `startGame` 将 `startLocationConfig` 传入 `createInitialGameState`。
  - 首个人类势力按配置获得国家或行政区块。
  - AI 从玩家未占领行政区块中随机建都。
- 已修正 setup 选项初始化问题：
  - setup UI 直接从 `TerritoryGeometryContext` 的 `territoryCatalog` 派生国家 / 行政区块选项。
  - 不再依赖下一拍才写入的全局 territory catalog 单例。

## 验证情况

- `npm run test`：通过，25 个测试全部通过。
- `npm run lint`：通过。
- `npm run build`：通过。
- `npm run playwright:smoke`：通过，`Canvas count: 1`。
- 临时 Playwright 指定国家流程：通过，已验证“指定国家：China”可以完成 setup 并进入地图。

## 遗留问题

- 国家开局会显著强于行政区块开局，后续可以增加难度提示或国家强度评分。
- 本轮只支持首个人类势力选择开局位置，暂未支持每个势力分别选择。
- `next build` 后当前 dev server 需要重启再跑 Playwright smoke，否则可能命中 Next dev 缓存 500。
