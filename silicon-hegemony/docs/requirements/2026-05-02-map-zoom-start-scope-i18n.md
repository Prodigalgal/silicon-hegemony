# 地图深度缩放、开局地图范围与 I18N 需求记录

## 状态

- 当前状态：已完成
- 创建日期：2026-05-02
- 关联任务：`tasks/done/2026-05-02-map-zoom-start-scope-i18n.md`
- 关联上游：
  - `docs/requirements/2026-05-01-gpu-map-zoom-and-camera-controls.md`
  - `docs/requirements/2026-05-02-start-location-selection.md`

## 背景

用户新增三项需求：

1. 当前 GPU 地图最大缩放仍不足以查看欧洲等行政区高度密集区域，需要增强缩放尺度。
2. 开局时用户不仅要选择玩家以国家或行政区块开始，还要选择地图初始视角是完整地球还是国家地图。
3. 全界面需要做好 I18N，至少支持简体中文和英文双语。

当前项目已经只保留 GPU globe 地图，缩放由相机距离控制；玩家开局归属已经支持随机/指定国家和随机/指定行政区块；界面文案仍大量硬编码在组件中。

## 目标

1. 扩大 GPU 地图近距离缩放范围，使密集行政区在最大缩放下更容易辨认。
2. 在开局设置中新增地图初始范围选项：
   - 完整地球。
   - 国家地图/国家视角。
3. 国家地图开局时，地图进入游戏后自动聚焦到目标国家或玩家开局国家。
4. 建立项目级 I18N 基础设施，支持简体中文和 English。
5. 覆盖当前主要界面文案：
   - 模式选择。
   - 游戏设置。
   - 地图 HUD 与缩放控件。
   - 信息面板、地图模式、事件日志、势力详情。
   - 玩家行动面板。
   - 在线菜单、房间列表和大厅。

## 范围

- 修改 `src/components/GpuGlobeMap.jsx`，增强近距离缩放范围并支持开局相机距离。
- 修改 `src/context/TerritoryGeometryContext.jsx`，提供根据经纬度聚焦地图的能力。
- 修改 `src/game/utils.js`，扩展 `startLocationConfig`，保存地图初始视角解析结果。
- 修改 `src/components/SetupScreen.jsx`，增加地图初始范围配置。
- 新增 `src/i18n/`，提供翻译表、provider、hook 和语言切换控件。
- 修改主要 UI 组件接入 `useI18n()`。
- 更新相关测试和 Playwright 地图 smoke。

## 非目标

- 2026-05-02 首轮不把全球地图裁剪为真正的平面国家地图；国家地图先定义为“国家聚焦视角 + 深度缩放”。
- 本轮不翻译 AI prompt、内部 console 日志和历史事件动态文本。
- 本轮不引入大型第三方 i18n 框架，先使用轻量本地字典，降低迁移风险。
- 本轮不改变地图数据来源和 LOD 管线。

## 技术方案

1. 缩放增强：
   - 降低 `CAMERA_DISTANCE_MIN`，允许相机更靠近球面。
   - 保留滚轮、按钮、键盘和双指缩放输入。
   - 更新 Playwright smoke，要求最大缩放明显高于当前能力。
2. 开局地图范围：
   - 新增 `START_MAP_SCOPE.WORLD` / `START_MAP_SCOPE.COUNTRY`。
   - `createInitialGameState` 解析 `startView`：
     - `WORLD`：使用默认全球视角。
     - `COUNTRY`：根据指定地图国家、玩家开局国家或玩家首都所在国家计算中心经纬度。
   - GPU 地图加载游戏数据后，根据 `startView` 聚焦国家并设置更近默认相机距离。
3. I18N：
   - 新增 `I18nProvider`，默认语言为简体中文，用户选择持久化到 localStorage。
   - 新增 `useI18n()`，提供 `t(key, params)` 和当前语言。
   - 新增语言切换组件，放置在模式选择、设置页和游戏 HUD 中。
   - 逐步替换主要 UI 文案为翻译 key。

## 风险

- 相机过近可能产生球面裁切、拾取误差或移动端拖拽不适，需要通过 Playwright smoke 验证。
- 国家聚焦依赖行政区目录的 centroid，如果国家由离岛组成，中心可能不完全符合视觉预期。
- 一次性替换大量硬编码文案容易漏项，本轮需要优先覆盖玩家可见界面，后续通过扫描继续收敛。
- 英文文案可能比中文更长，需要检查按钮、标签和 HUD 宽度。

## 验收标准

- 最大缩放比当前更深，`npm run playwright:map` 能验证缩放上限达到新阈值。
- 开局设置中可以选择完整地球或国家地图。
- 选择国家地图后，进入游戏时地球自动聚焦目标国家/玩家开局国家。
- 界面存在中英文切换控件，切换后主要 UI 文案立即更新。
- 语言选择刷新后保持。
- `npm run test`、`npm run lint`、`npm run build`、`npm run playwright:smoke`、`npm run playwright:map` 通过。

## 实现记录

- 缩放增强：
  - `GpuGlobeMap` 的最近相机距离从 `1.9` 降到 `1.22`，远距离上限提高到 `5.2`。
  - 国家地图开局默认相机距离为 `1.48`，Playwright smoke 中初始缩放达到 `93%`。
  - 重置缩放会回到当前开局视角的默认距离，国家视角不会被重置成全球视角距离。
- 开局地图范围：
  - `startLocationConfig` 新增 `mapScope` 和 `mapCountryName`。
  - 游戏初始状态新增 `startView`，可解析完整地球或国家地图视角。
  - `TerritoryGeometryContext` 新增 `focusOnLonLat`，GPU 地图首次接收 `startView` 后自动聚焦目标国家。
  - 设置页新增“地图开局视角”配置，支持完整地球、国家地图和跟随玩家开局国家。
- I18N：
  - 新增 `src/i18n/translations.js` 和 `src/i18n/I18nContext.jsx`。
  - 新增 `LanguageSwitcher`，语言选择持久化到 localStorage。
  - 已接入模式选择、设置页、地图控件、HUD、信息面板、势力详情、玩家行动、在线菜单/房间/大厅和战斗报告等主要界面。
- 验证：
  - `scripts/playwright-map-visual-smoke.mjs` 会选择国家地图开局，并断言深度缩放达到新阈值。
  - 单元测试新增国家视角中心和 `startView` 解析覆盖。

## 验证情况

- `npm run test`：通过，36 个测试全部通过。
- `npm run lint`：通过。
- `npm run build`：通过。
- `npm run playwright:smoke`：通过，`Canvas count: 1`。
- `npm run playwright:map`：通过，`zoom=93->99/99/100`、`brightRatio=0.6343`、`chromaRatio=0.4411`、`dragDiff=0.0626`。
- 已用浏览器截图检查中英文模式选择页，未发现明显布局挤压。
- 构建后已重启本地 dev server，当前服务地址仍为 `http://localhost:5174/silicon-hegemony`。

## 遗留问题

- AI prompt、内部 console 日志和游戏动态事件文本尚未纳入本轮 I18N 范围。
- 2026-05-03 追加修正后，国家地图已从“仅聚焦视角”升级为 scoped country map：游戏状态只初始化目标国家行政区，GPU 渲染使用 scoped catalog；它仍不是平面地图，而是在 GPU globe 上仅渲染目标国家范围。
- 多岛国家或跨经线国家的视觉中心可能仍需后续按真实玩家体验微调。

## 2026-05-03 追加修正

- 用户反馈选择“以一个国家地图为基础”似乎没有生效。
- 根因：此前 `mapScope=COUNTRY` 主要控制 `startView`，并未限制 `territories` 游戏状态和 GPU 渲染 catalog。
- 修复：
  - `createInitialGameState` 新增 `playableTerritoryIds`，国家地图只初始化目标国家行政区。
  - `GpuGlobeMap` 在国家地图下使用 scoped territory catalog，边界、fill、picking 和 overlay 都只针对该国家范围。
  - Playwright map smoke 新增 `render_game_to_text` 断言，确保 `territoryCount === playableTerritoryCount` 且小于全世界行政区数量。
- 验证：德国密集区 scoped map smoke 通过，`territories=16`，近景缩放达到 `99%`。

## 追加排查：切换语言不应重载地图

- 2026-05-02 用户反馈：游戏内切换语言会出现 `INITIALIZING GLOBE MAP`。
- 预期行为：切换语言只更新 UI 文案，不重新加载地图数据，不重挂载 `TerritoryGeometryProvider`。
- 完成任务：`tasks/done/2026-05-02-i18n-language-switch-map-remount.md`。
- 根因：`GameProviderContent` 内部定义 `AppContent`，语言切换导致内部组件函数身份变化，React 将地图子树卸载后重挂载。
- 修复：移除内部组件函数，改为稳定 JSX 条件分支直接渲染 `TerritoryGeometryProvider`。
- 验证：`npm run test`、`npm run lint`、`npm run build`、`npm run playwright:smoke`、`npm run playwright:map` 均通过；smoke 已覆盖游戏内切换语言不出现 `INITIALIZING GLOBE MAP`。
