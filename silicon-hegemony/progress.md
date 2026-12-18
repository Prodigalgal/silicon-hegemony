当前任务入口：[项目任务看板](tasks/README.md)。以下为历史进度。

Original prompt: 增加需求：
1、缩放能力需要增强下，当前缩放尺度不够，在欧洲等地方由于国家、行政区域过于密集，导致目前缩放到最大级别，也无法看清行政区块等
2、用户可以选择是否以一整个地球开局，也可以选择是否以一个国家地图开局
3、做好I18N，英汉双语，全界面

## 2026-05-04 实时制数值、地图视图、日志与动画增强

- Original prompt: 开局军队/民兵数值重设计、资源/AP 获取提升、缩放跳变与拖动范围修正、各地图视图完善、事件日志详细展示、进攻/侦察等动画区分。
- 已创建需求文档：`docs/requirements/2026-05-04-realtime-balance-map-logs-vfx.md`。
- 已创建任务文件：`tasks/done/2026-05-04-realtime-balance-map-logs-vfx.md`。
- 已确认取舍：
  - 开局平衡采用人口分层压缩，避免大人口地块中立守军爆表。
  - 地图视图采用数据精细方向，每个视图提供明确数值口径、颜色等级和说明。
- 已完成实现：
  - `START_BALANCE` 与 `REALTIME_RESOURCE_TUNING` 已接入开局与实时 engine，AP 初始 8、上限 16、8 秒 +1，资金 1500，经济 tick 系数 0.18，operation slots 2。
  - 开局中立民兵、占领地民兵、首都正规军改为 sqrt 人口压缩，并按相邻中立威胁补强首都正规军。
  - 国家聚焦地图缩放改为百分比步进，按钮/键盘每次 10%，滚轮连续；高 zoom 下 pan 范围随画布扩大。
  - 新增 `mapViewMetrics`，五种地图视图均有颜色档位、图例、hover 简卡和详情抽屉指标。
  - 实时 job 完成事件写入 `WorldEvent.details`，攻击完成生成 `battle` 事件并在日志内嵌 `BattleReportLog`。
  - operation 动画按攻击、侦察、间谍、移动、补给、建设、招募、赛博区分 `effectKind/pathStyle/targetEffect`。
- 已通过验证：
  - `node --experimental-specifier-resolution=node --test tests/game/utils.test.js tests/game/realtimeSimulationEngine.test.js tests/game/mapViewMetrics.test.js tests/three/globeGameplayLayers.test.js`，48 项通过。
  - `npm run lint`
  - `npm test`，111 项通过。
  - `npm run build`
  - `npm run playwright:smoke`
  - `npm run playwright:map`
  - `npm run playwright:action`
- 任务已完成并迁移到 `tasks/done/2026-05-04-realtime-balance-map-logs-vfx.md`。

## 2026-05-04 实时制存档、退出、地块详情与玩家控制增强

- Original prompt: 增加退出游戏、游戏存档、地块详情卡片、hover 简要信息和玩家控制增强。
- 已创建需求文档：`docs/requirements/2026-05-04-save-exit-territory-control.md`。
- 已创建并完成任务文件：`tasks/done/2026-05-04-save-exit-territory-control.md`。
- 已锁定本轮交互决策：
  - 退出前必须先保存。
  - 存档为本地多槽位，主菜单和游戏内都提供读档入口。
  - hover 只显示简要卡片，点击地块后在底部抽屉显示完整详情。
  - 玩家操作保持实时制 proposal/admission，不恢复回合制入口。
- 已完成实现：
  - 新增 `saveGameStorage` 本地 5 槽位存档服务，保存 game、暂停状态、地图模式、选中地块、语言和 AI 配置快照。
  - 读档默认暂停，清空 transient animation，并把残留 `thinking/ready` AI 状态恢复为 cooldown，避免读档后卡死。
  - 主菜单和游戏内均可读取存档；游戏内支持保存、读取、保存并退出。
  - hover 改为简要地块卡片；点击地块显示底部详情抽屉，完整展示地堡、防御、补给、工业、军力、经济、网络/间谍和相关 operation。
  - 玩家控制面板接入选中地块和 `playerActionDraft`，详情抽屉可生成建设、招募、攻击、侦察、间谍等实时 proposal 草案。
- 已通过验证：
  - `npm run lint`
  - `npm test`，102 个测试通过。
  - `npm run build`
  - `npm run playwright:smoke`
  - `npm run playwright:map`
  - `npm run playwright:action`
- 注意：build 后 dev server 如果残留旧 Next 开发缓存，可能临时返回 500；本轮重启 5174 dev server 后三个 Playwright smoke 均已通过。

## 2026-05-03 地图闪烁与渲染性能优化

- Original prompt: 地图现在会一闪一闪的？是渲染问题吗？再次优化下渲染性能。
- 已创建并完成需求：`docs/requirements/2026-05-03-map-flicker-render-performance.md`。
- 已创建并完成任务：`tasks/done/2026-05-03-map-flicker-render-performance.md`。
- 已定位两个主要性能/闪烁来源：
  - 实时制每秒 tick 会 `structuredClone` game state，原先 `GameMap` 把完整 state 传给 GPU 地图，导致相同视觉内容也被当成新 props。
  - `animationCompleted` 只清理 Redux 顶层 `animationQueue`，没有同步清理 nested `game.animationQueue`，下一次 tick 会把已完成动画复活，造成 operation 动画重复播放和地图重复重绘。
- 已完成修复：
  - `GameMap` 传入稳定地图快照，按视觉字段生成签名并复用引用。
  - 非 `SUPPLY` 模式不再订阅高频 `supply` 数值；`SUPPLY` 模式仍保持补给视图准确。
  - `GpuGlobeMap` 增加 `mapRenderCount`、`lastRenderReasons`、`renderReasonCounts` 诊断。
  - `Canvas` 配置、shader material args、animationQueue selector 都做稳定化。
  - `animationCompleted` 同步清理顶层和 nested game 动画队列。
  - 新增 `tests/store/gameSlice.test.js`，并在 `playwright:smoke` 增加 idle tick 不重绘地图的回归检查。
- 验证通过：
  - `npm run lint`
  - `npm test`，87 个测试通过。
  - `npm run build`
  - `npm run playwright:smoke`
  - `npm run playwright:map`
- 浏览器实测：Canvas 始终为 1；无视觉变化的实时 tick 不再增加 `mapRenderCount`；有 running/queued operation 时，等待 3.5 秒 `mapRenderCount` 保持不变，只在动画入队/出队和真实领土变化时有限重绘。
- 后续 TODO：国家聚焦 geometry cache、同屏大量 operation 动画 batching/instancing 可作为下一轮性能专项。

Original prompt: 追加一个需求，如果用户选择中文界面，则AI思考回复的内容需要是中文，如果用户选择是EN界面，则AI思考回复的内容需要是EN，当然除了那些需要被系统解析的数据不用考虑中文

## 2026-05-03 AI 思考回复语言跟随 UI

- 已创建需求文档：`docs/requirements/2026-05-03-ai-response-language-follows-ui.md`。
- 已创建任务文件：`tasks/done/2026-05-03-ai-response-language-follows-ui.md`，完成后迁移到 `tasks/done/2026-05-03-ai-response-language-follows-ui.md`。
- 已实现 UI language 到 AI prompt/fallback 的同步：
  - `GameProviderContent` 将 `zh/en` 同步给 `AIServiceController`。
  - `PromptGenerator` 新增 `ResponseLanguage`，并按语言切换 `OutputContract` 的自然语言字段说明。
  - Prompt 明确禁止翻译 JSON key、`ACTION_TYPES`、enum、ID、status 和数值字段。
  - 本地 fallback proposal 的 `reason`、`memoryPatch`、`reasoningSummary` 相关自然语言跟随界面语言。
- 已新增中英文回归测试：
  - `tests/game/promptGenerator.test.js`
  - `tests/services/AIServiceController.test.js`
- 已通过 `npm test -- tests/game/promptGenerator.test.js tests/services/AIServiceController.test.js`、`npm run lint`、`npm test`、`npm run build`、`npm run playwright:smoke`。

## 2026-05-02

- 已创建本地需求文档：`docs/requirements/2026-05-02-map-zoom-start-scope-i18n.md`。
- 已创建本地任务文件：`tasks/done/2026-05-02-map-zoom-start-scope-i18n.md`。
- 初步判断：国家地图开局先实现为 GPU globe 的国家聚焦视角，不在本轮裁剪为独立平面地图。
- 已完成实现并迁移任务到 `tasks/done/2026-05-02-map-zoom-start-scope-i18n.md`。
- 已增强地图缩放，国家地图开局 smoke 结果为 `zoom=93->99/99/100`。
- 已新增轻量 I18N，并覆盖主要中英文 UI。
- 已通过 `npm run test`、`npm run lint`、`npm run build`、`npm run playwright:smoke`、`npm run playwright:map`。

## 2026-05-02 GPU 几何缓存推进

- 已将 `tasks/done/2026-05-02-gpu-map-geometry-cache-and-lod.md` 迁移到 `tasks/done/2026-05-02-gpu-map-geometry-cache-and-lod.md`。
- 本轮范围收敛为单层高精度 geometry cache 基线：
  - 构建期生成 boundary、center、fill typed array 静态资产。
  - 运行时优先读取 cache，失败时回退现有运行时 geometry build。
  - 多层 LOD 切换保留为后续阶段，避免一次性引入过多风险。
- 已完成单层高精度 geometry cache 基线：
  - 新增 `scripts/build-map-geometry-cache.mjs` 和 `npm run map:geometry`。
  - 生成 `public/data/geometry/` 下的 manifest 与 typed array 资产。
  - `TerritoryGeometryContext` 后台加载 geometry cache，不阻塞主界面。
  - `GpuGlobeMap` 优先使用 cache，失败时回退运行时构建。
- 已通过 `npm run map:geometry`、`npm run test`、`npm run lint`、`npm run build`、`npm run playwright:smoke`、`npm run playwright:map`。
- 已继续推进边界 LOD：
  - `high`：855414 boundary vertices。
  - `medium`：325998 boundary vertices。
  - `low`：123960 boundary vertices。
  - runtime 按 `cameraDistance` 自动选择 boundary LOD。
- fill layer 继续使用高精度 cache，避免行政区稳定填充出现简化破面。
- 已通过 `npm run map:geometry`、`npm run test`、`npm run lint`、`npm run build`、`npm run playwright:smoke`、`npm run playwright:map`。
- 下一步 TODO：对欧洲密集区做专项近景/远景截图验证，再评估 fill LOD 或 picking index cache。

## 2026-05-02 GPU 玩法图层推进

- 已选择 `tasks/done/2026-05-02-gpu-map-gameplay-layers.md` 作为下一项推进任务。
- 已迁移到 `tasks/done/2026-05-02-gpu-map-gameplay-layers.md`。
- 本轮范围收敛为首都/势力据点图标层：
  - 基于 `is_capital` 领土生成 GPU globe marker。
  - marker 使用势力颜色。
  - marker 不参与 raycast，避免影响 hover/click。
- 已完成首都/势力据点图标层：
  - 新增 `src/three/globeGameplayLayers.js`。
  - 新增 `tests/three/globeGameplayLayers.test.js`。
  - `GpuGlobeMap` 接入 `CapitalMarkerLayer`。
- 发现并修正首版 marker 过大问题：sprite billboard 会显示成超大的红绿方块，已改为小型球面光点并降低尺寸。
- 已通过 `npm run test`、`npm run lint`、`npm run build`、`npm run playwright:smoke`、`npm run playwright:map`。
- 继续修正深度缩放后的玩法 marker 视觉问题：
  - 首都/势力据点已改为固定像素 shader point badge，不再用世界坐标 scale 表达屏幕尺寸。
  - 行政区内部的白色/灰蓝小方块确认是行政区中心/状态锚点，当前已改为弱化小圆点；精确命中由 GeoJSON picking index 负责。
  - 复测通过 `npm run test`、`npm run lint`、`npm run build`、`npm run playwright:smoke`、`npm run playwright:map`。
  - 浏览器截图确认超大红绿色块消失，console 无 shader warning/error。

Original prompt: 之前还有一些GPU地图优化工作，没有制作task任务，现在制作下，然后开始推进项目

## 2026-05-02 GPU 地图后续优化任务化

- 已创建 GPU 地图后续优化路线图：`docs/requirements/2026-05-02-gpu-map-optimization-roadmap.md`。
- 已补齐未任务化事项：
  - `tasks/done/2026-05-02-gpu-map-local-data-cache.md`
  - `tasks/done/2026-05-02-gpu-map-geometry-cache-and-lod.md`
  - `tasks/done/2026-05-02-gpu-map-gameplay-layers.md`
  - `tasks/done/2026-05-02-gpu-map-binary-pipeline-worker.md`
- 已完成 P0 本地地图数据缓存：
  - 新增 `npm run map:cache`。
  - 生成 `public/data/ne_10m_admin_1_states_provinces.geojson` 和 `public/data/admin-regions-manifest.json`。
  - 运行时改为本地静态资源优先，远端 GitHub raw 仅兜底。
- 已通过 `npm run test`、`npm run lint`、`npm run build`、`npm run playwright:smoke`、`npm run playwright:map`。

## 2026-05-02 I18N 切换语言地图重载修复

- 用户反馈：游戏内切换语言会出现 `INITIALIZING GLOBE MAP`。
- 已定位根因：`GameProviderContent` 内部定义 `AppContent`，语言切换触发重渲染时该内部组件函数身份变化，导致 React 卸载并重挂载 `TerritoryGeometryProvider`。
- 已修复：删除内部 `AppContent`，改为稳定 JSX 条件分支直接渲染地图 Provider。
- 已新增 Playwright smoke 回归：游戏内切换到 English 后监听 `INITIALIZING GLOBE MAP` 是否出现，并确认 canvas 仍为 1。
- 已迁移任务到 `tasks/done/2026-05-02-i18n-language-switch-map-remount.md`。
- 已通过 `npm run test`、`npm run lint`、`npm run build`、`npm run playwright:smoke`、`npm run playwright:map`。

## 2026-05-02 GPU 游戏画面、动画与 UI/UX 推进

- 已创建总路线图：`docs/requirements/2026-05-02-gpu-gameplay-visual-ux-roadmap.md`。
- 已拆分任务：
  - `tasks/backlog/2026-05-02-generated-vfx-asset-pack.md`
  - `tasks/done/2026-05-02-gpu-action-animation-layer.md`
  - `tasks/done/2026-05-02-gpu-gameplay-overlay-events.md`
  - `tasks/done/2026-05-02-hud-uiux-polish.md`
  - `tasks/in-progress/2026-05-02-vfx-performance-quality-settings.md`
- 用户决定图片素材后续再处理；已停止继续图像生成，并清理本轮复制到项目中的临时 PNG，素材任务退回 backlog。
- 已完成 CSS 动画反馈与 HUD 第一轮优化：
  - 顶部战情状态条。
  - HUD 面板进入动画和扫描线。
  - 地图模式栏 active/hover/selected 动效。
  - 结束回合按钮 press/shine 反馈。
  - reduced-motion 降级。
- 已迁移任务到 `tasks/done/2026-05-02-css-action-feedback-and-hud-polish.md`。
- 已通过 `npm run test`、`npm run lint`、`npm run build`、`npm run playwright:smoke`、`npm run playwright:map`。
- 浏览器截图复查：新增状态条不遮挡地图中心，console 无 warning/error。
- 已继续推进 `tasks/done/2026-05-02-gpu-action-animation-layer.md`。
- 本轮范围：先用 Three 代码绘制移动/攻击/补给路径与通用目标脉冲，并连接 `animationCompleted`，不使用图片生成素材。
- 已完成 GPU 行动动画层第一阶段并迁移到 done：
  - `animationQueue` 已映射为 GPU 行动路径/目标脉冲 descriptor。
  - `GpuGlobeMap` 已接入 `ActionAnimationLayer`。
  - 动画结束后 dispatch `animationCompleted`，真实 MOVE 行动验证可进入 Faction 2。
  - 修复 `PlayerActionPanel` 在势力切换后残留 staged actions 的问题。
  - 新增 `npm run playwright:action` 作为行动动画回归。
- 验证通过：`npm run test`、`npm run lint`、`npm run build`、`npm run playwright:smoke`、`npm run playwright:map`、`npm run playwright:action`。

## 2026-05-03 实时制核心循环替换

- Original prompt: 第一阶段直接抛弃回合制执行入口，全量切换到实时制，避免遗留过多兼容代码、历史技术债。
- 已创建实施需求：`docs/requirements/2026-05-03-realtime-core-loop-replacement.md`。
- 已创建实施任务：`tasks/done/2026-05-03-realtime-core-loop-replacement.md`。
- 已确认本轮范围：
  - 本地单机看海实时沙盘为唯一主路径。
  - online 第一阶段禁用。
  - 玩家操作面板第一阶段隐藏。
  - 旧 action handler 可复用，但回合制入口不保留 fallback。
- 已完成第一阶段核心实现：
  - `RealtimeSimulationEngine` 接管模拟 tick、资源、AI eligibility、operation/job lifecycle 和 world events。
  - `AdmissionController` 接管 proposal normalize、准入校验、deferred/rejected 反馈。
  - `GameLoopController` 改为实时 tick + AI scheduler，不再依赖 `activeFactionId`、`awaiting_ai_input` 或动画队列清空。
  - `AIServiceController` 改为实时 proposal batch；缺 API Key 时走本地保底 proposal。
  - UI 改为观战控制、AI 状态、operation 队列、世界事件；online 入口禁用。
- 验证：`npm run lint`、`npm test`、`npm run build`、`npm run playwright:smoke` 均通过。

## 2026-05-03 实时制 P0 可解释观战层

- Original prompt: 继续推进上一轮 plan 的任务，补齐 `AiDecisionRecord`、结构化 `WorldEvent`、热点提示，并接入观战 UI 和 GPU 地图。
- 已迁移核心循环任务到 `tasks/done/2026-05-03-realtime-core-loop-replacement.md`。
- 已创建并完成任务：`tasks/done/2026-05-03-realtime-observer-explainability.md`。
- 已更新需求：`docs/requirements/2026-05-03-spectator-realtime-subsystems.md`。
- 已完成实现：
  - `RealtimeSimulationEngine` 新增 `aiDecisionRecords`、`hotspots`、decision record lifecycle、world event dedupe、watchPriority、cameraHint。
  - `AdmissionController` 为 operation 写入 `decisionRecordId`、`objective`、`expectedOutcome`、`riskSummary`。
  - Prompt `SubsystemSignals` 新增 recent decision records、admission feedback、hotspots。
  - `InfoPanel` 展示 AI 决策解释和观战热点。
  - `EventLogPanel` 优先渲染结构化 world events。
  - `GpuGlobeMap` 接入柔和热点 pulse layer，地图层只消费 descriptors。
- 验证：
  - `npm run lint` 通过。
  - `npm test` 通过，56 个测试通过。
  - `npm run build` 通过。
  - `npm run playwright:smoke` 重跑通过。
  - 浏览器实测：canvas 正常，AI 决策解释、热点列表、结构化事件流可见，console 无 error/warning。
- 遗留：
  - `npm run playwright:map` 本轮运行超时，后续建议单独修正脚本等待点或拆分地图视觉 smoke。
  - `StoryArc`、自动镜头、势力情报视角 UI 后置。
  - develop-web-game 技能客户端无法从技能脚本目录解析项目内 `playwright` 包，未运行成功；项目自带 Playwright 验证已覆盖主路径。

## 2026-05-03 移除地图观战热点 Pulse

- Original prompt: 观战热点 pulse 这个功能去除掉，不需要。
- 已创建并完成任务：`tasks/done/2026-05-03-remove-observer-hotspot-pulse.md`。
- 已更新需求：`docs/requirements/2026-05-03-spectator-realtime-subsystems.md`。
- 已移除 GPU 地图上的热点光圈渲染链路：
  - 删除 `GpuGlobeMap` 的 `HotspotLayer` / `HotspotPrimitive` / hotspot shader。
  - 删除 `globeGameplayLayers` 的 `buildHotspotDescriptors`。
  - 删除对应测试。
- 保留 `hotspots` 状态、prompt 反馈和右侧热点列表。
- 验证：`npm run lint`、`npm test`、`npm run build`、`npm run playwright:smoke` 均通过。

## 2026-05-03 默认 AI 请求配置

- Original prompt: 使用用户提供的 OpenAI-compatible URL、key 和 `gemma-4-26b-a4b-it` 作为默认请求配置。
- 已创建并完成需求：`docs/requirements/2026-05-03-default-ai-provider-config.md`。
- 已创建并完成任务：`tasks/done/2026-05-03-default-ai-provider-config.md`。
- 安全处理：
  - 明文 key 只写入 `.env.local`。
  - `.env.local` 被 `.gitignore` 的 `*.local` 忽略。
  - 源码只保存服务端默认凭据 sentinel。
- 已完成实现：
  - 默认模型改为 `gemma-4-26b-a4b-it`。
  - 默认 Base URL 改为用户提供的 `/v1` 地址。
  - API proxy 支持 sentinel -> `SILICON_HEGEMONY_DEFAULT_AI_API_KEY`。
  - 新建 AI faction 默认带出模型、URL 和服务端凭据占位符。
- 验证：
  - `npm run lint` 通过。
  - `npm test` 通过，57 个测试通过。
  - `npm run build` 通过。
  - `npm run playwright:smoke` 通过。
  - 浏览器检查默认字段通过。
  - 本地 proxy 最小连通性请求成功收到模型响应。

## 2026-05-03 GPU Overlay 图标与 UI/UX 收尾

- Original prompt: 继续推进项目进度，先收尾 GPU 相关的内容，之前试用 pixi 的时候还有很多图标的，现在改用 GPU 这些都丢失了，需要重新补回，丰富 UI/UX 细节。
- 已创建并完成需求：`docs/requirements/2026-05-03-gpu-overlay-icons-uiux-closure.md`。
- 已创建并完成任务：`tasks/done/2026-05-03-gpu-overlay-icons-uiux-closure.md`。
- 已完成实现：
  - `buildGameplayIconDescriptors` 负责把 territory 状态转换为 GPU 玩法图标 descriptor。
  - `GpuGlobeMap` 新增 `GameplayIconLayer`，用固定像素 shader point 绘制军力、工业、防御、补给、赛博图标。
  - 地图模式栏新增紧凑图例，并补齐中英文 I18N。
  - 政治视图限制军力图标密度，军事视图放宽显示，避免普通观战视角被红色点位铺满。
- 验证：
  - `npm run lint` 通过。
  - `npm test` 通过，61 个测试通过。
  - `npm run build` 通过。
  - `npm run playwright:smoke` 重启 dev server 后通过，canvas count 为 1。
  - 浏览器复查：图标尺寸克制、图例可见、console 无 error；开发模式下仅有 Redux serializable middleware 性能 warning。
- 遗留：
  - 前线、补给线、天气/危机区域等线型或区域型 overlay 继续在既有 GPU gameplay layers/overlay events 任务中推进。

## 2026-05-03 GPU Overlay 锚点与渲染架构优化

- Original prompt: 继续收尾 GPU 相关任务，优化 UI/UX，排查图标投影错位和执行 op 卡顿，并分析数据、渲染、行为分离模式。
- 已创建并完成需求：`docs/requirements/2026-05-03-gpu-overlay-anchoring-render-architecture.md`。
- 已创建并完成任务：`tasks/done/2026-05-03-gpu-overlay-anchoring-render-architecture.md`。
- 已新增后续任务：`tasks/done/2026-05-03-render-model-systems-separation.md`。
- 已确认图标渲染方式：
  - 玩法图标、首都 marker、行动动画都是投影到 GPU 地球球面上的 `THREE.Points` / GPU layer。
  - 之前看起来漂移的主因是锚点来源来自 `geoCentroid`，复杂 multi-polygon、岛屿和凹形区块可能不在可见行政区内部。
- 已完成实现：
  - `territoryCatalog` 增加 representative point：centroid 不在 feature 内部时，改用 polygon 内部采样锚点。
  - representative point 初版暴露出约 42 秒 catalog 构建性能回归，已改为本地 planar contains + 快速 polygon centroid 优先，真实 4561 个行政区构建约 2.4 秒。
  - 重建 `public/data/geometry` cache，使正常缓存加载路径也使用内部锚点。
  - `GpuGlobeMap` 将首都 marker、玩法图标、行动动画统一接入 `territoryAnchorsById`。
  - `globeGameplayLayers` 支持 `anchorsByTerritoryId`。
  - 图标 shader 增加 camera facing 淡出，降低球体边缘/背面漂浮感。
  - op 卡顿侧完成 tick 降频、GPU buffer signature 更新、关闭 Redux dev 深度检查、删除事件日志调试输出。
- 已补测试：
  - `tests/game/territoryCatalog.test.js`
  - `tests/three/globeGameplayLayers.test.js` anchor 覆盖。
- 验证：
  - `npm test -- tests/game/territoryCatalog.test.js` 通过。
  - `npm test -- tests/three/globeGameplayLayers.test.js` 通过。
  - `npm run map:geometry` 通过。
  - `npm run lint` 通过。
  - `npm test` 通过，65 个测试全部通过。
  - `npm run build` 通过。
  - 重启 dev server 后，`npm run playwright:smoke` 通过，`Canvas count: 1`。
- 后续建议：
  - 做 `mapRenderModel` selector，把 operation/gameplay icon descriptor 构建迁出组件主体。
  - 为事件流和 AI 决策面板增加截断或虚拟化。
  - 小岛/极小行政区后续按 zoom、面积和密度做图标聚合或隐藏。

## 2026-05-03 地图初始化、开局范围与 GPU 收尾

- Original prompt: 初始化地图也需要提速；国家级或者行政区块级别开局似乎有 bug；继续收尾 GPU 相关计划任务。
- 已创建并完成需求：`docs/requirements/2026-05-03-map-init-start-scope-gpu-closure.md`。
- 已创建并完成任务：`tasks/done/2026-05-03-map-init-start-scope-gpu-closure.md`。
- 初始化提速：
  - `TerritoryGeometryProvider` 不再用全屏 loading 阻塞设置页。
  - 设置页先出现，地图数据后台加载，地图未就绪时只禁用依赖地图目录的下拉和开始按钮。
  - geometry cache 新增 `territory-catalog.json`。
  - 运行时从预构建 catalog 恢复 definitions、adjacency、representative point，再轻量挂接 GeoJSON features。
  - 实测 4561 个行政区：运行时重建 catalog 约 2.3s，cache 挂接约 4ms。
- 开局范围修复：
  - `mapScope=COUNTRY` 不再只是聚焦视角，现在会生成 `playableTerritoryIds` 并限制 active territories 到目标国家。
  - `GpuGlobeMap` 使用 scoped catalog，国家地图只渲染目标国家范围。
  - `startScope` 继续控制玩家拥有国家或行政区块。
  - 指定国家地图目标时，随机国家开局也会被约束到该国家。
- UI/UX：
  - 缩放控件上移，避开底部地图模式栏点击区域。
  - 修复地图数据加载期间 MUI Select out-of-range warning。
- GPU 收尾：
  - `tasks/done/2026-05-02-gpu-map-geometry-cache-and-lod.md` 已迁移到 `tasks/done/2026-05-02-gpu-map-geometry-cache-and-lod.md`。
  - 新增后续 backlog：`tasks/done/2026-05-03-gpu-fill-lod-picking-cache.md`。
- 验证：
  - `npm run map:geometry` 通过。
  - `npm run lint` 通过。
  - `npm test` 通过，68 个测试全部通过。
  - `npm run build` 通过。
  - `npm run playwright:smoke` 通过。
  - `npm run playwright:map` 通过。
  - 德国密集区专项 smoke 通过：`country=Germany, territories=16, zoom=99%`。
  - in-app browser 复查：设置页非阻塞出现，console 无 error/warning。

## 2026-05-03 国家聚焦地图开局分配规则

- Original prompt: 如果玩家选择以行政区块开局，并且只以一个国家为地图，则需要从整个国家抽取行政区块分配，如果玩家没有给 AI 指定区块的话。这个开局细节需要重新审视。
- 已创建需求：`docs/requirements/2026-05-03-country-focus-start-distribution.md`。
- 已创建任务：`tasks/done/2026-05-03-country-focus-start-distribution.md`。
- 已完成实现：
  - `mapScope=COUNTRY` 继续只表达地图显示范围，不裁剪游戏世界和胜利判定。
  - 玩家随机行政区块且显式选择显示国家时，玩家优先从显示国家抽取首都。
  - 未指定 AI 起点时，AI random capital 优先从 `mapDisplayTerritoryIds` 对应国家内抽取。
  - 国家内剩余行政区块不足时，剩余 AI fallback 到全局未占领领土。
  - 指定显示国家和玩家指定行政区块不一致时，玩家实际起点不被改写。
- 已通过 `node --experimental-specifier-resolution=node --test tests\game\utils.test.js`，11 个测试通过。
- 已通过 `npm run lint`、`npm test`（77 个测试通过）、`npm run build`、`npm run playwright:map`、`npm run playwright:smoke`。
- 地图 smoke 补强：`GpuGlobeMap` 暴露 `render_map_to_text` 测试钩子，脚本同时检查 `dragDiff` 与 `rotationDiff`；最终 `rotationDiff=138.82`。
- 浏览器复核停在“审阅与开始”页，确认配置展示为“随机行政区块 · 显示：国家聚焦：United States of America”，console error 为 0；未点击开始，避免验证阶段触发外部 AI 请求。
- 已完成并迁移任务到 `tasks/done/2026-05-03-country-focus-start-distribution.md`。

## 2026-05-03 国家聚焦局部地图与图标对齐

- Original prompt: 如果用户选择了国家聚焦类型，则不需要渲染这个国家以外的内容，也不需要渲染这个球体，只需要一个 2D 平面即可；图标投影仍会出现不对齐，怀疑与 3D 斜视和悬浮高度有关。
- 已创建需求：`docs/requirements/2026-05-03-country-focus-flat-map-overlay-alignment.md`。
- 已创建并完成任务：`tasks/done/2026-05-03-country-focus-flat-map-overlay-alignment.md`。
- 初步判断：
  - WORLD 继续使用 3D globe。
  - COUNTRY 第一阶段改为同一套 GPU/Three 视觉下的局部国家战区切片：隐藏完整球体和 halo，只显示 scoped 国家内容。
  - 如果局部 3D 切片仍无法消除图标斜视，再升级为独立 2D canvas 战区地图。
  - 3D 模式下图标不对齐主要来自 screen-facing billboard 与球面透视的组合；国家 2D 模式应让边界、填充、icon 和行动动画共用同一平面投影。
- 需求扩展：国家聚焦模式还需要限制 AI prompt 和 admission，国家外 operation 不能执行或渲染，只能进入 rejected 并反馈给下一次 AI 思考。
- 需求扩展：国家聚焦地图不需要红色热点球/热点 pulse，热点只保留列表/事件信息，不在地图上画红球。
- 已完成实现：
  - COUNTRY 渲染模式隐藏完整 sphere 和 halo，继续复用 GPU/Three 局部国家战区切片。
  - `GpuGlobeMap` 和 `globeGameplayLayers` 按 `mapDisplayTerritoryIds` 过滤边界、填充、中心点、首都 marker、玩法图标和 action animation。
  - 首都 marker、玩法图标、行动目标和路径统一 overlay 半径与 territory anchor，减少图标和行动特效相对错位。
  - COUNTRY 模式关闭红色 action pulse/热点球类地图提示；热点只保留右侧列表和事件流。
  - Prompt 增加 `TheaterContext`，并过滤战区外 operational/intel/subsystem 信息。
  - Admission 增加国家聚焦战区校验，引用显示国家外 territory 的 proposal 进入 rejected，不创建 operation/job。
  - 地图 smoke 增加 `renderMode=country-focus`、`rendersGlobeBody=false`、`rendersActionPulse=false` 断言。
- 验证：
  - `node --experimental-specifier-resolution=node --test tests\three\globeGameplayLayers.test.js tests\game\realtimeSimulationEngine.test.js tests\game\promptGenerator.test.js` 通过，23 个测试通过。
  - `npm run lint` 通过。
  - `npm test` 通过，80 个测试全部通过。
  - `npm run build` 通过。
  - `npm run playwright:map` 通过。
  - `npm run playwright:smoke` 通过。
  - 浏览器视觉复核通过，国家聚焦画面没有完整球体轮廓、国家外图标或红色热点球，console error 为 0。
- 注意：
  - `npm run build` 后第一次通用 smoke 因旧 dev server 持有过期 `.next` chunk 返回 500；重启 5174 dev server 后通过。
  - 当前 COUNTRY 是局部球面切片，不是真正 2D renderer；如后续仍不满意透视感，再推进独立 2D theater renderer。

## 2026-05-03 国家聚焦图标投影修复、移除变速与 HUD 游戏化

- Original prompt: 删除变速功能；图标斜视问题仍未处理，说明原因；图标能否用 icon 取代；再次美化 UI/UX，让它更贴近游戏。
- 已创建并完成需求：`docs/requirements/2026-05-03-country-focus-icons-speed-hud-polish.md`。
- 已创建并完成任务：`tasks/done/2026-05-03-country-focus-icons-speed-hud-polish.md`。
- 原因确认：
  - 斜视根因是坐标空间混合。地图边界/填充仍在球面局部切片上，旧 gameplay icon 是 `THREE.Points` billboard，图标位置又略高于地表半径。
  - 摄像机侧看时，地表和图标在不同深度被透视投影，屏幕坐标自然产生偏移；只降低高度不能彻底解决。
- 已完成实现：
  - 顶部状态条移除倍速显示，改为 `Ops {count}`。
  - 右侧控制面板移除 0.5x/1x/2x/4x/8x/16x 变速按钮，只保留暂停/继续和重置。
  - COUNTRY 模式不再渲染 3D gameplay point sprite。
  - 新增 screen-space DOM icon overlay：把同一 territory anchor 投影到屏幕坐标，再用 MUI icon 绘制。
  - 地图图标和图例改用 MUI icon：军力、工业、防御、补给、赛博分别对应真实 icon glyph。
  - HUD 样式增强为更游戏化的战术终端：切角、扫描线、状态灯、模块卡片、图标化底部栏。
  - `playwright:map` 增加 `usesScreenSpaceIcons=true`、`rendersGpuGameplayIcons=false`、`renderedScreenIconCount>0` 断言。
  - `playwright:smoke` 增加变速 UI 不可见断言。
- 验证：
  - `npm run lint` 通过。
  - `node --experimental-specifier-resolution=node --test tests\three\globeGameplayLayers.test.js tests\game\realtimeSimulationEngine.test.js tests\game\promptGenerator.test.js` 通过，23 个测试通过。
  - `npm test` 通过，80 个测试全部通过。
  - `npm run build` 通过。
  - 重启 5174 dev server 后，`npm run playwright:map` 通过。
  - `npm run playwright:smoke` 通过。
  - 视觉复核截图：`country-focus-icons-hud-polish.png`，顶部无倍速，COUNTRY 图标为 screen-space MUI icon overlay。
- 后续建议：
  - WORLD 模式仍是 GPU point sprite；后续如要求全球地图也无斜视，可做全球 screen-space icon overlay 与 zoom 聚合。
  - COUNTRY 高密度补给告警图标后续可按 zoom、优先级和地图模式做聚合或隐藏。

## 2026-05-03 国家聚焦拖动与图标投影稳定性

- Original prompt: 需要稍微拖动下才知道会不会歪掉，估计是因为投影问题才会歪。
- 已创建并完成需求：`docs/requirements/2026-05-03-country-focus-drag-icon-projection-stability.md`。
- 已创建并完成任务：`tasks/done/2026-05-03-country-focus-drag-icon-projection-stability.md`。
- 拖动专项验证发现：
  - 修复前，COUNTRY 模式拖动后 `renderedScreenIconCount` 从 8 变为 0。
  - 原因是 COUNTRY 仍复用 globe rotation，局部国家被旋转到视野外，screen-space icon 随后被可见性过滤。
- 已完成实现：
  - COUNTRY 拖动改为平移局部战区，不再调用 `rotateBy`。
  - WORLD 拖动继续旋转 globe。
  - 新增 `countryPanOffset`，并把它应用到 Three group position。
  - screen-space icon overlay 使用同一 group/camera 投影，随 pan 同步移动。
  - startView 切换和地图重置会清空 COUNTRY pan。
  - map smoke 增加 `countryPanOffset` 判定和拖动后 icon 不消失断言。
- 验证：
  - `npm run lint` 通过。
  - 关键 targeted tests 通过，23 个测试通过。
  - `npm test` 通过，80 个测试全部通过。
  - `npm run build` 通过。
  - 重启 dev server 后 `npm run playwright:map` 通过，拖动后 `rotationDiff=0.00`。
  - `npm run playwright:smoke` 通过。
- 后续建议：
  - 小国家/单行政区国家需要按 bounds 自动初始 zoom，否则在默认国家聚焦视图下视觉面积偏小。

## 2026-05-03 国家聚焦图标贴地图面锚点对齐

- Original prompt: 直接使用同一套 territory anchor 的“贴地图面”坐标，会不会更好？同意按该方向推进，补拖动后图标偏移验证。
- 已创建并完成需求：`docs/requirements/2026-05-03-country-focus-icons-surface-anchor-alignment.md`。
- 已创建并完成任务：`tasks/done/2026-05-03-country-focus-icons-surface-anchor-alignment.md`。
- 原因确认：
  - COUNTRY screen-space DOM/MUI icon 本身不歪，但它的屏幕坐标来自 3D 投影。
  - 旧 descriptor 会把外部 territory anchor 归一化并抬高到通用 overlay 半径；拖动到斜视角时，图标锚点高于地图面，透视视差被放大。
- 已完成实现：
  - `buildGameplayIconDescriptors` 增加 `preserveAnchorRadius`。
  - COUNTRY 模式保留 `territoryAnchorsById` 原始半径作为 icon 投影输入。
  - WORLD 模式默认行为不变，继续使用浮起式 GPU point sprite 图标。
  - `render_map_to_text` 增加 `screenIconAnchorSampleCount` 和 `screenIconMaxAnchorDelta`。
  - `playwright-map-visual-smoke` 增加拖动前后 screen icon 与 territory anchor 偏移阈值检查。
- 验证：
  - `npm run lint` 通过。
  - `node --experimental-specifier-resolution=node --test tests\three\globeGameplayLayers.test.js` 通过，14 个测试通过。
  - `npm test` 通过，81 个测试全部通过。
  - `npm run build` 通过。
  - `npm run playwright:map` 通过，`rotationDiff=0.00`，`iconAnchorDelta=0`。
  - `npm run playwright:smoke` 通过。
  - 浏览器拖动复核通过：拖动后 `countryPanOffset` 变化、`rotation` 不变、`screenIconMaxAnchorDelta=0`、console error 为 0。
- 后续建议：
  - 小国家/单行政区国家继续做 bounds-based auto zoom。
  - WORLD 模式如后续也追求无透视漂移，需要另开全球 screen-space icon overlay 与 zoom 聚合任务。

## 2026-05-03 GPU 地图图层高度与投影一致性审计

- Original prompt: 投影问题修复得差不多了，继续排查还有哪些因为高度不一致可能导致的投影问题。
- 已创建并完成需求：`docs/requirements/2026-05-03-gpu-map-layer-height-projection-audit.md`。
- 已创建并完成任务：`tasks/done/2026-05-03-gpu-map-layer-height-projection-audit.md`。
- 审计结果：
  - fill `1.0035`、boundary `1.006`、center `1.018` 是合理近地表分层，保留。
  - picking sphere `1.0` 只用于经纬度转换，转换与半径无关，不属于投影错位源。
  - globe halo 只在 WORLD 显示，COUNTRY 已隐藏。
  - WORLD 的 gameplay/capital/action 使用 `1.052` overlay 半径是合理浮起视觉，保留。
  - COUNTRY 的 gameplay icon 已在上一轮改为保留 anchor 原始半径。
  - 本轮发现并修复 P1：COUNTRY capital marker 和 action endpoint 仍使用 `1.052`，可能斜视漂移。
- 已完成实现：
  - `buildCapitalMarkerDescriptors` 增加 `preserveAnchorRadius`。
  - `buildActionAnimationDescriptors` 增加 `preserveAnchorRadius`。
  - COUNTRY 模式 capital marker、action endpoint 贴同一套 `territoryAnchorsById` 原始半径。
  - action path 端点贴面，中段保留 `lift=0.035` 作为可读性弧线。
  - WORLD 模式不变。
  - 单元测试增加“首都 marker 和行动端点可为国家聚焦保留外部锚点原始半径”。
- 验证：
  - `npm run lint` 通过。
  - `node --experimental-specifier-resolution=node --test tests\three\globeGameplayLayers.test.js` 通过，15 个测试通过。
  - `npm test` 通过，82 个测试全部通过。
  - `npm run build` 通过。
  - `npm run playwright:map` 通过，`rotationDiff=0.00`，`iconAnchorDelta=0`。
  - `npm run playwright:smoke` 通过。
- 后续建议：
  - COUNTRY target-only action 因 pulse 关闭，目前地图反馈较弱，后续应做贴面短闪/边界高亮。
  - WORLD 如后续也要求无透视漂移，单独做全球 screen-space overlay 与 zoom 聚合。

## 2026-05-03 删除百科功能

- Original prompt: 百科功能删除掉。
- 已创建并完成需求：`docs/requirements/2026-05-03-remove-encyclopedia-feature.md`。
- 已创建并完成任务：`tasks/done/2026-05-03-remove-encyclopedia-feature.md`。
- 已完成实现：
  - 删除 `InfoPanel` 右侧面板的百科 disabled tab。
  - 删除百科 placeholder `TabPanel`，不再保留不可达 UI 分支。
  - 删除中英文 `info.tabs.codex` 和 `info.codexPlaceholder` 文案。
  - `playwright-smoke` 增加开局后和切换英文后百科不可见断言。
- 验证：
  - 全仓搜索确认功能残留只剩 smoke 断言关键词和 `.codex` 截图目录名，不是百科入口。
  - `npm run lint` 通过。
  - `npm test` 通过，82 个测试全部通过。
  - `npm run build` 通过。
  - 第一次 `npm run playwright:smoke` 因 build 后旧 dev server chunk 返回 500 超时；重启 5174 dev server 后通过。
  - 补充英文切换后断言后，`npm run lint` 和 `npm run playwright:smoke` 再次通过。

## 2026-05-04 3D 全球地图图标贴地图面一致性

- Original prompt: 现在2D地图上，图标和地图图层靠近了，但是3D地图上似乎没有，排查下。
- 已创建并完成需求：`docs/requirements/2026-05-04-world-globe-icon-surface-alignment.md`。
- 已创建并完成任务：`tasks/done/2026-05-04-world-globe-icon-surface-alignment.md`。
- 根因确认：
  - COUNTRY 分支已经使用 `preserveAnchorRadius`，图标投影保留 `territoryAnchorsById` 的贴地图面半径。
  - WORLD 分支仍使用 `DEFAULT_OVERLAY_RADIUS = 1.052`，高于 fill、boundary 和 center 图层，拖动到斜视角时会产生明显屏幕视差。
- 已完成实现：
  - 将 WORLD 默认 overlay 半径调整为 `1.018`，与中心点/国家聚焦 fallback 近地表层一致。
  - 将行动路径中段 lift 从 `0.035` 降到 `0.018`，保留轻微弧线但不再高悬浮。
  - 新增 WORLD 默认 overlay 贴面单元测试，覆盖首都 marker、玩法 icon、行动端点和行动路径最大半径。
- 验证通过：
  - `node --experimental-specifier-resolution=node --test tests\three\globeGameplayLayers.test.js`
  - `npm run lint`
  - `npm test`
  - `npm run build`
  - `npm run playwright:map`
  - `npm run playwright:smoke`
  - in-app browser 当前 WORLD 页面复核：`renderMode=world-globe`，console error 为 0。
- 补充尝试：`npm run playwright:action` 失败，旧脚本仍等待隐藏的玩家操作面板 `MOVE` 按钮；这是实时看海阶段后的脚本技术债，不是本轮 3D overlay 高度回归。
- 后续 TODO：如果 WORLD 极端斜视角还要求完全没有透视漂移，单独推进全球 screen-space icon overlay 与 zoom 聚合。
- 后续 TODO：将 `playwright:action` 改造成实时 operation 动画队列验证，或从主验证清单中移除旧玩家回合路径。
- 已新增 backlog：`tasks/done/2026-05-04-realtime-operation-animation-smoke.md`。

## 2026-05-04 地图缩放等级增加 50%

- Original prompt: 缩放等级再增加50%。
- 已创建并完成需求：`docs/requirements/2026-05-04-map-zoom-plus-50.md`。
- 已创建并完成任务：`tasks/done/2026-05-04-map-zoom-plus-50.md`。
- 实现：
  - 保留旧 `100%` 缩放锚点 `CAMERA_DISTANCE_LEGACY_MIN = 1.22`。
  - 新增 `150%` 超近景段，最近相机距离为 `1.12`。
  - 超近景段将 FOV 从 `42` 动态收窄到 `30`，形成约 50% 更近的视觉放大。
  - 相机 near clip 降到 `0.025`，避免超近景裁切地图面。
  - `render_map_to_text` 增加 `cameraFov` 诊断字段。
  - `playwright:map` 更新为按钮、键盘、滚轮三条路径都必须能达到 `150%`。
- 验证通过：
  - `npm run lint`
  - `npm test`
  - `npm run build`
  - `npm run playwright:map`，输出 `zoom=93->150/150/150`，`iconAnchorDelta=0`
  - `npm run playwright:smoke`
- 后续 TODO：如果 150% 近景下图标仍显密集，优先做图标聚合和 zoom 分层显示。

## 2026-05-04 实时制玩家操作回归与增强

- Original prompt: 之前禁用了玩家操作，现在将玩家操作的功能添加回来，并且进行增强。
- 用户补充确认：玩家加入后也必须是实时制，不恢复回合制。
- 已创建并完成需求：`docs/requirements/2026-05-04-realtime-player-operations.md`。
- 已创建并完成任务：`tasks/done/2026-05-04-realtime-player-operations.md`。
- 已完成实现：
  - `RealtimeSimulationEngine.submitPlayerOperations` 将玩家草案包装为 realtime proposal batch。
  - `AdmissionController` 支持玩家提交不更新 AI 状态，human faction 不进入 AI cooldown。
  - `gameSlice` 新增 `submitPlayerOperations` thunk。
  - `PlayerActionPanel` 改为实时手动指挥面板，读取 human faction，展示 AP、资源、预留、队列和准入反馈。
  - `InfoPanel` 增加“指挥/Command”标签，旧“结束回合”按钮不再出现在 UI。
  - `GameLoopController` 的 AI scheduler 跳过 human faction，并在 `render_game_to_text` 暴露 `playerOperationFeedback`。
  - `playwright:action` 改为实时玩家 operation 提交/完成 smoke，不再依赖旧回合路径。
- 验证通过：
  - `npm test -- tests/game/realtimeSimulationEngine.test.js`
  - `npm run lint`
  - `npm test`，90 个测试通过。
  - `npm run build`
  - `npm run playwright:smoke`
  - `npm run playwright:action`
- 视觉检查：已打开 `.codex/action-animation-mid.png`，确认指挥 UI、PLAYER 事件和 operation 提交反馈可见。
- 后续 TODO：地图点选生成行动参数；online 实时玩家协议重构时删除禁用 online 里的旧回合订阅残留。

## 2026-05-04 地图空白点击清除选中态

- Original prompt: BUG修复：当用户点击某个区块，区块会变黄变成选中状态，那当用户点击空白区域，区块应该恢复。
- 已创建并完成需求：`docs/requirements/2026-05-04-map-empty-click-clears-selection.md`。
- 已创建并完成任务：`tasks/done/2026-05-04-map-empty-click-clears-selection.md`。
- 根因：
  - 初始点击链路使用透明 interaction sphere 做经纬度反查。
  - 在国家聚焦视图里，视觉上的空白底面仍可能被透明球面反查到某个大行政区，导致选中态无法清空。
- 已完成实现：
  - `GpuGlobeMap` 的 fill geometry 参与点击，使用真实填充三角面 `faceIndex -> territoryIdsByTriangle` 解析选中区块。
  - 透明球面底面点击只负责清空 `selectedTerritory`。
  - Canvas 未命中点击也会清空。
  - 拖动地图时仍不会误触发清空。
  - `render_map_to_text` 增加 `selectedTerritoryId`，`playwright:map` 增加点击区块/点击空白回归。
- 验证通过：
  - `npm test -- tests/store/gameSlice.test.js`
  - `npm run lint`
  - `npm run playwright:map`
  - `npm test`，91 个测试通过。
  - `npm run build`
- 注意：`npm run build` 后旧 dev server 仍可能出现 stale chunk 500，需要重启 5174 dev server 后跑浏览器 smoke；本轮已重启并通过地图专项。

## 2026-05-04 丰富地图区块 Hover 情报面板

- Original prompt: 当前的区块hover信息太简陋了，不够丰富，甚至无法看到地堡数量等等。
- 已创建并完成需求：`docs/requirements/2026-05-04-rich-territory-hover-intel.md`。
- 已创建并完成任务：`tasks/done/2026-05-04-rich-territory-hover-intel.md`。
- 已完成实现：
  - `GameMap` hover 面板改为分组式战术情报 HUD。
  - 新增显示地堡/防御工事、驻军、正规军、民兵、军工厂、民用工厂、补给仓、本地补给、人口、预计增长、满意度、预计收入、服务器节点、算力产出、宣传塔、游说疲劳。
  - 补齐中英文 I18N 和地形名称翻译。
  - `GpuGlobeMap` 的区块填充层接入 `onPointerMove`，修复 hover 只挂透明底面导致真实区块悬停不稳定的问题。
  - `playwright:map` 增加 hover 情报字段专项检查。
- 验证通过：
  - `npm run lint`
  - `npm test`，91 个测试通过。
  - `npm run build`
  - `npm run playwright:map`
- 后续 TODO：战争迷雾上线后，hover 内容需要按玩家视角、已侦察状态和间谍渗透置信度裁剪。

## 2026-05-04 补给线判定与补给缺陷告警规则深化

- Original prompt: 补给线的判定、补给缺陷的告警规则，可能需要再深化下。我发现有时候开局，即使只有一个首都也会判定补给告警，这不对吧。
- 已创建并完成需求：`docs/requirements/2026-05-04-supply-line-warning-rules.md`。
- 已创建并完成任务：`tasks/done/2026-05-04-supply-line-warning-rules.md`。
- 根因：
  - `hasSupplyLine` 对终点 owner 的校验不够严格，存在先命中邻接终点再返回 true 的风险。
  - 补给消耗按士兵原始人数直接乘 upkeep，25,000 初始首都正规军会消耗 37,500 补给，远超首都初始库存和工厂产出，导致开局误告警。
- 已完成实现：
  - `hasSupplyLine` 要求 start/end 都属于同一 faction，首都自连通返回 true，BFS 只穿过己方领土。
  - 新增 `SUPPLY_CONSTANTS.TROOP_SUPPLY_SCALE = 1000`。
  - `processSupplyAndAttrition` 将正规军/民兵补给消耗改为每千人计量，并整数化网络最终补给。
  - 测试覆盖单首都开局不短缺、孤立 outpost 仍短缺、非己方终点不连通、健康单首都不生成地图 supply warning 图标。
- 验证通过：
  - `node --experimental-specifier-resolution=node --test tests\game\mapUtils.test.js tests\game\turnProcessor.test.js tests\three\globeGameplayLayers.test.js`
  - `npm run lint`
  - `npm test`，95 个测试通过。
  - `npm run build`
  - `npm run playwright:map`
- 后续 TODO：补给系统继续深化时，拆出 `supply_line_status`、`supply_balance_status`、`supply_warning_level` 这类显式状态，减少 UI/prompt 端布尔组合推断。

## 2026-05-04 React UI 与 Three 地图渲染解耦性能优化

- Original prompt: 按“React 只负责 UI，Three 负责地图高频渲染，simulation 独立”的建议推进项目性能优化，先做详细计划再逐步推进。
- 已创建需求文档：`docs/requirements/2026-05-04-react-ui-three-render-performance-plan.md`。
- 已将任务推进到：`tasks/done/2026-05-04-realtime-performance-p0-render-state-split.md`。
- 已完成第一批 P0：
  - `useGameSnapshots` 在实时制默认不再自动保存完整 `gameData` 快照。
  - `historySlice` 增加 24 条快照上限。
  - `RealtimeSimulationEngine` 增加 operation/job 终态保留上限与轻量归档，`state.log` 限制 200 条。
  - `render_game_to_text` 暴露 operation/job/archive/history 计数，便于后续 Playwright 性能诊断。
  - `InfoPanel`、`GameView` 的派生数据改为 `useMemo`，并移除 status strip 动态 key。
  - `GpuGlobeMap` 将 Canvas DPR 上限从 2 降为 1.5，拖动/缩放期间跳过 hover picking，普通 hover picking 限制到约 30Hz。
- 验证通过：
  - `node --experimental-specifier-resolution=node --test tests/game/realtimeSimulationEngine.test.js tests/store/historySlice.test.js tests/store/gameSlice.test.js`
  - `npm run lint`
  - `npm test`，118 项通过。
  - `npm run build`
  - `npm run playwright:smoke`
  - `npm run playwright:map`
  - `npm run playwright:action`
- 后续 TODO：
  - 继续做 P1：globe rotation 从 React context 高频 state 解耦为 Three renderer 内部 ref/imperative 更新。
  - 设计 `hudSnapshot` / `renderSnapshot`，让 React 和 Three 不再消费完整 `gameData`。
  - History/Chart UI 显示实时制不自动生成回合快照的提示。

## 2026-05-05 世界球体拖动性能优化：rotation renderer-local 化

- Original prompt: 继续推进性能优化，重点处理“游戏长时间运行界面卡顿”和“拖动 3D 地球卡顿”。
- 关联需求：`docs/requirements/2026-05-04-react-ui-three-render-performance-plan.md`。
- 关联任务：`tasks/done/2026-05-04-realtime-performance-p0-render-state-split.md`。
- 根因复核：
  - 初版 rotation ref 化后，Three 层已经能即时旋转，但慢速拖动仍会通过 idle timeout 多次提交 React rotation。
  - `render_map_to_text` 专项探针显示，修复前一次 28-step 世界球体拖动期间 `GpuGlobeMap.mapRenderCount` 增加 156 次，`rotation` reason 增加 28 次。
- 已完成实现：
  - `TerritoryGeometryContext` 增加 `getRotation`、`subscribeRotation`、`beginRotationInteraction`、`finishRotationInteraction`。
  - 拖动世界球体时，rotation 通过 renderer-local ref 与 rAF listener 推给 Three group，不再在 pointer move 链路写 React state。
  - pointer up/cancel 后才把最终 rotation 低频提交给 React，避免慢速拖动被 idle timeout 切成多次 React 更新。
  - `GpuGlobeMap` 使用 imperative `group.rotation.set(...)` 和 `invalidate()` 应用 rotation，并在 `render_map_to_text` 暴露 `rotationDrivenByRendererRef`。
- 验证通过：
  - 世界球体拖动专项探针：修复后 28-step 拖动期间 `mapRenderCount` delta 为 2，松手后总 delta 为 6，`rotation` reason 只增加 1 次，`rotationDeltaDuring` 约 276。
  - `npm run lint`
  - `npm test`，118 项通过。
  - `npm run build`
  - `npm run playwright:smoke`
  - `npm run playwright:action`
  - `npm run playwright:map`，单独重跑通过；并行跑时曾有一次 hover 采样未命中。
- 后续 TODO：
  - 继续拆 `hudSnapshot` / `renderSnapshot`，让 React HUD 和 Three 地图不再消费完整实时 `gameData`。
  - 给拖动阶段补交互期 LOD，减少高精度边界在拖动中的 GPU 压力。

## 2026-05-05 地图 renderSnapshot 第一刀：地图层独立订阅

- Original prompt: 继续推进性能优化，继续按照 React UI / Three 渲染 / simulation 解耦方向推进。
- 关联需求：`docs/requirements/2026-05-04-react-ui-three-render-performance-plan.md`。
- 关联任务：`tasks/done/2026-05-04-realtime-performance-p0-render-state-split.md`。
- 已完成实现：
  - `GameView` 将地图层改为 `LiveGameMap`。
  - `LiveGameMap` 是无 props 的 `React.memo` 子树，内部独立 `useSelector` 订阅地图专用签名。
  - 地图签名覆盖地图模式、选中地块、势力视觉字段、地块视觉字段、国家聚焦范围、当前选中地块相关 operation。
  - HUD、日志、AI 状态实时 tick 更新不再通过父组件 prop 变化连带重渲染 `GameMap` / `GpuGlobeMap`。
- 性能探针：
  - 实时 idle 2.4 秒内 `mapRenderCount` delta 为 0。
  - 世界球体 28-step 拖动期间 `mapRenderCount` delta 为 2，松手后总 delta 为 6。
  - `rotationDeltaDuring` 约 276，说明拖动仍由 Three 层即时响应。
- 验证通过：
  - `npm run lint`
  - `npm test`，118 项通过。
  - `npm run build`
  - `npm run playwright:smoke`
  - `npm run playwright:map`
  - `npm run playwright:action`
  - 已查看 `.codex/action-animation-mid.png`，确认地图、HUD、图标和玩家指令提交反馈仍可见。
- 后续 TODO：
  - 将 `LiveGameMap` 的签名/快照逻辑抽到 selector 或 `renderSnapshot` 模块并补单元测试。
  - 拆 `hudSnapshot`，降低右侧面板和日志对完整 `gameData` 的依赖。

## 2026-05-05 renderSnapshot 模块化与专项测试

- Original prompt: 继续推进性能优化，继续按照 renderSnapshot / hudSnapshot 边界拆分。
- 关联需求：`docs/requirements/2026-05-04-react-ui-three-render-performance-plan.md`。
- 关联任务：`tasks/done/2026-05-04-realtime-performance-p0-render-state-split.md`。
- 已完成实现：
  - 新增 `src/store/renderSnapshotSelectors.js`。
  - 从 `GameView` 中移除地图签名 helpers，`LiveGameMap` 改为消费 `selectDisplayedGameMapViewModel` 和 `areGameMapViewModelsEqual`。
  - 新增 `tests/store/renderSnapshotSelectors.test.js`，覆盖：
    - `simulationTimeMs`、`aiStates`、`log`、`worldEvents` 不改变地图签名。
    - 地图模式与地块 owner 等视觉字段会改变地图签名。
    - 只有当前选中地块相关 operation 会进入地图签名。
    - `history.viewingTurn` 能正确切到历史地图数据。
- 验证通过：
  - `node --experimental-specifier-resolution=node --test tests/store/renderSnapshotSelectors.test.js`
  - `npm run lint`
  - `npm test`，122 项通过。
  - `npm run build`
  - `npm run playwright:smoke`
  - `npm run playwright:map`
  - `npm run playwright:action`
  - renderSnapshot 专项探针：实时 idle 2.4 秒 `mapRenderCount` delta 为 0，世界球体拖动期间 delta 为 2，松手后总 delta 为 6。
  - 已查看 `.codex/action-animation-mid.png`，确认地图、HUD、图标和玩家指令提交反馈仍可见。
- 后续 TODO：
  - 开始拆 `hudSnapshot`，优先处理 `InfoPanel` 和 `EventLogPanel` 的输入边界。
  - 考虑把 render snapshot 签名进一步做增量缓存，避免每次 Redux 更新都遍历全量 territory。

## 2026-05-05 HUD / InfoPanel snapshot 第一刀

- Original prompt: 继续推进性能优化，继续减少完整 `gameData` 进入 React UI 热路径。
- 关联需求：`docs/requirements/2026-05-04-react-ui-three-render-performance-plan.md`。
- 关联任务：`tasks/done/2026-05-04-realtime-performance-p0-render-state-split.md`。
- 已完成实现：
  - 新增 `src/store/hudSnapshotSelectors.js`，提供 `GameView` shell、左侧事件日志、右侧 `InfoPanel` 默认展示快照。
  - `GameView` 改为消费 shell view model：turn、phase、AI thinking 数、active operation 数、winner、activeCrisis。
  - 左侧事件日志改为 `LiveEventLogPanel` 独立订阅，不再由父组件从完整 displayed game 派生。
  - `InfoPanel` 默认 global tab 改为使用 `selectInfoPanelViewModel`，不再直接订阅完整 `gameData` 和 `selectHasHumanPlayer`。
  - 存档/退出仍通过 `store.getState()` 获取完整状态，避免快照化影响存档 payload。
  - 新增 `tests/store/hudSnapshotSelectors.test.js`，覆盖 HUD 快照对实时噪音字段的忽略和展示字段变化。
- 验证通过：
  - `node --experimental-specifier-resolution=node --test tests/store/hudSnapshotSelectors.test.js`，6 项通过。
  - `npm run lint`
  - `npm test`，128 项通过。
  - `npm run build`
  - `npm run playwright:smoke`
  - `npm run playwright:map`，`iconAnchorDelta=0`。
  - `npm run playwright:action`
  - 世界球体拖动专项探针：实时 idle 2.4 秒 `mapRenderCount` delta 为 0，40-step 拖动后 delta 为 3，`rotationDrivenByRendererRef=true`。
  - 已查看 `.codex/action-animation-mid.png`，地图、HUD、玩家指令面板和提交反馈仍正常可见。
- 后续 TODO：
  - 继续拆 `PlayerActionPanel`、`FactionDetails`、`TimelineScrubber` 的订阅边界。
  - 为 HUD selector 增加增量缓存，减少每次 Redux 更新时的列表扫描成本。
  - 继续评估交互期 LOD，拖动期间降低边界/点位渲染成本，松手恢复高精度。

## 2026-05-05 PlayerActionPanel snapshot 第一刀

- Original prompt: 继续推进性能优化，继续处理玩家控制面板打开后重新消费完整实时状态的问题。
- 关联需求：`docs/requirements/2026-05-04-react-ui-three-render-performance-plan.md`。
- 关联任务：`tasks/done/2026-05-04-realtime-performance-p0-render-state-split.md`。
- 已完成实现：
  - 新增 `src/store/playerActionPanelSelectors.js`，为 command tab 提供玩家可操作 live view model。
  - `PlayerActionPanel` 不再直接订阅完整 `state.game.game` 和 `selectPrimaryHumanFaction`。
  - 玩家指挥面板的 territory options 会按 `mapDisplayTerritoryIds` 裁剪，国家聚焦地图下不再把战区外地块带进 command tab。
  - 本地 UI 预校验只读取最小 territory 上下文；最终规则校验仍由 `submitPlayerOperations` / engine 准入控制负责。
  - 新增 `tests/store/playerActionPanelSelectors.test.js`，覆盖噪音忽略、地图范围裁剪、队列计数、玩家草案和纯 AI 局。
- 验证通过：
  - `node --experimental-specifier-resolution=node --test tests/store/playerActionPanelSelectors.test.js`，4 项通过。
  - `npm run lint`
  - `npm test`，132 项通过。
  - `npm run build`
  - `npm run playwright:smoke`，包含 command tab 提交玩家 operation。
  - `npm run playwright:map`，`iconAnchorDelta=0`。
  - `npm run playwright:action`
  - 世界球体拖动专项探针：实时 idle 2.4 秒 `mapRenderCount` delta 为 0，40-step 拖动后 delta 为 6，`rotationDrivenByRendererRef=true`。
  - 已查看 `.codex/action-animation-mid.png`，玩家指挥面板、地图、HUD 和提交反馈仍正常可见。
- 后续 TODO：
  - 给 command selector 增加按 `territories` / `operations` 的增量缓存，减少面板打开时每次 Redux 更新的列表扫描成本。
  - 下一刀拆 `useFactionDetailsViewModel`，减少 faction tab 打开时的 controlled territories 扫描。

## 2026-05-26 地图边界拓扑质量与细节修复

- Original prompt: SVG 加载地区边界线仍然卡，且现有边界线有很多重合、边界不够细致、乱勾，需要一起解决。
- 已创建需求文档：`docs/requirements/2026-05-26-map-boundary-topology-quality.md`。
- 已创建任务文件：`tasks/done/2026-05-26-map-boundary-topology-quality.md`。
- 初步定位：`src/three/globeGeometry.js` 当前使用 `boundaryStep` 固定跳点抽样，high 也会每 3 个点直连，medium/low 更激进；这会造成共享边界抽样点不一致、细节丢失和长 chord 乱勾。
- 本轮方案：改为先构建唯一拓扑边界线网，再按 LOD 做线简化与长段补点；high 提升细节，medium/low 保持交互性能。
- 已完成实现：
  - `src/three/globeGeometry.js` 改为 `unique-topology-linework`，先提取唯一无向边界段，再追踪 line string，最后按 LOD 简化和长段补点。
  - High LOD 不再用固定步长抽样，重建后边界顶点从上一轮约 `765480` 提升到 `1065340`。
  - manifest 新增边界策略、简化容差、最大输出段角度、原始/唯一/重复段数量等诊断字段。
  - `tests/three/globeGeometry.test.js` 新增高精细节保留与长段补点回归。
  - `scripts/playwright-map-visual-smoke.mjs` 清理本地配置缓存，并显式走“行政区块 + 国家聚焦地图”路径；`SetupScreen` 增加 `setup-start-scope-select` 测试入口。
- 数据结果：
  - 原始边界段 `1274705`，唯一边界段 `842958`，重复段 `431747`。
  - High / Medium / Low boundary vertices 分别为 `1065340` / `363500` / `182798`。
  - High / Medium / Low 最大输出段角度约 `0.3516°` / `0.5634°` / `0.9145°`。
- 验证通过：
  - `npm run map:geometry`
  - `npm test -- tests/three/globeGeometry.test.js tests/three/globeFillPreprocess.test.js tests/three/globePickingIndex.test.js`
  - `npm run lint`
  - `npm test`，155 项通过。
  - `npm run build`
  - `BASE_URL=http://127.0.0.1:5174 npm run playwright:world-lod`
  - `BASE_URL=http://127.0.0.1:5174 npm run playwright:map`
- 后续建议：如果远景仍觉得线多，可以把远景边界烘焙为球面贴图，近景继续使用本轮二进制矢量线网；若仍有局部近似重合线，再清洗 Natural Earth disputed/overlay feature。

## 2026-05-26 地图几何缓存渐进式加载优化

- Original prompt: 继续深度优化。
- 已创建需求文档：`docs/requirements/2026-05-26-map-geometry-progressive-loading.md`。
- 已创建任务文件：`tasks/done/2026-05-26-map-geometry-progressive-loading.md`。
- 初步定位：`loadMapGeometryCache()` 当前一次性加载 catalog、center、fill、三档 boundary 和 picking buckets；Setup 页只需要 catalog，却会被 `fill-positions.f32.bin`、high boundary 等重资产拖慢。
- 本轮方案：把 cache loader 拆为轻量阶段和重型阶段，先让 Setup/目录可用，再后台补齐渲染几何。
- 已完成实现：
  - `src/game/mapGeometryCache.js` 拆出 `catalog`、`outline`、`render` 三阶段 loader。
  - `TerritoryGeometryContext` 默认只加载 catalog；`GpuGlobeMap` 挂载后请求 outline/render。
  - outline 阶段只拉 center positions、center indexes、medium/low boundary、picking buckets，不拉 high boundary 和 fill。
  - render 阶段再拉 high boundary、`fill-positions.f32.bin`、`fill-territory-indexes.u32.bin`。
  - 全球地图在缓存加载中不再同步重建全量 GeoJSON fill；国家聚焦地图保留局部 runtime fill 以支持点击选区。
  - `render_map_to_text` 暴露 `geometryCacheStage`、boundary/fill 计数，便于 Playwright 和现场诊断。
- 实测结果：
  - Setup 阶段 geometry 请求只有 `map-geometry-manifest.json`、`territory-catalog.json`、`territory-ids.json`，`heavyAtSetup=[]`。
  - 地图阶段先 `loading`，随后 `outline` 使用 medium boundary `363500` 顶点，最终 `render` 恢复 fill `1284170` triangles。
- 验证通过：
  - `npm run lint`
  - `npm test`，158 项通过。
  - `npm run build`
  - `BASE_URL=http://127.0.0.1:5174 npm run playwright:map`
  - `BASE_URL=http://127.0.0.1:5174 npm run playwright:world-lod`
  - Browser 检查：`http://127.0.0.1:5174/silicon-hegemony` 首屏非空，console error/warn 为空。
- 后续建议：
  - 若还要继续压网络，可以把 `fill-positions.f32.bin` 按国家/视域分块，或给远景 fill 做更粗 LOD。
  - 若远景边界仍觉得密，可推进边界贴图化，近景保留二进制矢量线网。

## 2026-05-26 全面战争沙盒改造排期与任务拆分

- Original prompt: 把全部的改造流程进行排期和计划，详细编写任务。
- 已创建总路线图：`docs/requirements/2026-05-26-total-war-sandbox-roadmap.md`。
- 已拆分 backlog 任务：
  - `tasks/done/2026-05-26-total-war-sandbox-architecture.md`
  - `tasks/done/2026-05-26-total-war-sandbox-entity-foundation.md`
  - `tasks/done/2026-05-26-total-war-sandbox-mission-system.md`
  - `tasks/done/2026-05-26-total-war-sandbox-combat-occupation.md`
  - `tasks/done/2026-05-26-total-war-sandbox-ai-command.md`
  - `tasks/done/2026-05-26-total-war-sandbox-rendering-and-ux.md`
  - `tasks/done/2026-05-26-total-war-sandbox-migration.md`
- 总体阶段：
  - Phase 0：架构冻结与数据契约。
  - Phase 1：实体基础与开局生成。
  - Phase 2：Mission 执行系统。
  - Phase 3：实体移动、射击与占领。
  - Phase 4：AI 战略指挥接入。
  - Phase 5：实体渲染与战场可读性。
  - Phase 6-7：生产补给实体化与旧数值系统退场。
- 核心设计结论：
  - 地块作为容器和环境，不再作为战斗结算主体。
  - 小人、载具、建筑成为战争和建设的真实执行者。
  - AI 输出 command intent，系统校验后转成 Mission，再由实体执行。
  - 旧 `territory.army.regulars/militia` 将逐步退为旧存档兼容或实体统计派生。

## 2026-05-26 全面战争沙盒 Phase 0 数据契约启动

- Original prompt: 开始推进全面战争沙盒改造。
- 关联需求：`docs/requirements/2026-05-26-total-war-sandbox-roadmap.md`。
- 关联任务：`tasks/done/2026-05-26-total-war-sandbox-architecture.md`。
- 已完成实现：
  - 新增 `src/game/totalWarSandboxSchema.js`，定义 `WorldEntity`、unit/vehicle/building 类型、`Mission`、`CombatEvent`、`OccupationState`、AI `CommandIntent` 的第一版 schema。
  - 新增实体/Mission 索引 helper：`indexWorldEntities()`、`indexMissions()`。
  - 新增 `summarizeTerritoryEntities()`，作为后续地块面板替代旧 `army.regulars/militia` 的实体统计入口。
  - `createInitialGameState()` 已挂载空 `totalWarSandbox` 状态根，旧实时制玩法逻辑暂不拆除。
  - 新增 `tests/game/totalWarSandboxSchema.test.js`，覆盖空状态、初始状态接入、实体规范化、索引、统计、AI intent validator 和占领进度。
- 验证通过：
  - `npm test -- tests/game/totalWarSandboxSchema.test.js tests/game/utils.test.js`，23 项通过。
  - `npm run lint`
  - `npm test`，165 项通过。
- 后续 TODO：
  - 补 save/load 版本迁移字段，避免旧存档没有 `totalWarSandbox` 时读档失败。
  - 设计 renderer descriptor，明确权威实体 state 到 Three.js 表现层的派生边界。
  - 推进 Phase 1：按地块人口/建筑生成初始小人、载具、建筑实体，并让地块面板先读实体统计。

## 2026-05-26 全面战争沙盒 Phase 0 存档与渲染边界

- Original prompt: 继续推进全面战争沙盒改造。
- 关联需求：`docs/requirements/2026-05-26-total-war-sandbox-roadmap.md`。
- 关联任务：`tasks/done/2026-05-26-total-war-sandbox-architecture.md`。
- 已完成实现：
  - `src/game/totalWarSandboxSchema.js` 新增 `normalizeTotalWarSandboxState()`，用于旧存档缺失 sandbox、索引过期、损坏记录混入时的迁移兜底。
  - `src/services/saveGameStorage.js` 的保存和读取清理链路会统一规范化 `totalWarSandbox`，保证旧存档读入后也有 `schemaVersion=1`。
  - 新增 `src/three/totalWarSandboxDescriptors.js`，把权威 sandbox state 派生为 Three.js 可消费的 `entityDescriptors` / `missionDescriptors`。
  - descriptor 支持按 `allowedTerritoryIds` 过滤，和国家聚焦地图裁剪规则对齐。
  - 新增 `tests/three/totalWarSandboxDescriptors.test.js`，覆盖实体、载具、建筑、Mission、死亡实体过滤、完成任务过滤和战区裁剪。
- 验证通过：
  - `npm test -- tests/game/totalWarSandboxSchema.test.js tests/services/saveGameStorage.test.js tests/three/totalWarSandboxDescriptors.test.js`，15 项通过。
- 后续 TODO：
  - 输出 Phase 1 开局实体生成器，把现有首都正规军、占领民兵、建筑数值派生为真实 `WorldEntity`。
  - 让地块详情/玩家面板先读 `summarizeTerritoryEntities()`，逐步退掉旧军队数值展示。

## 2026-05-26 全面战争沙盒 Phase 1 开局实体生成

- Original prompt: 继续推进全面战争沙盒改造。
- 关联需求：`docs/requirements/2026-05-26-total-war-sandbox-roadmap.md`。
- 关联任务：`tasks/done/2026-05-26-total-war-sandbox-entity-foundation.md`。
- 已完成实现：
  - 新增 `src/game/totalWarSandboxInitialEntities.js`，把地块人口、首都、旧 `army`、工厂、补给站、防御工事和 server node 派生成真实 `WorldEntity`。
  - `createInitialGameState()` 不再只挂空 sandbox，初始化结束时会生成实体索引和 `occupation.byTerritoryId`。
  - 每个地块实体数量限制为 18，人口/军队使用代表化实体，避免开局实体爆量。
  - 新增 `selectTerritoryEntitySummary()`，作为地块详情/hover 下一步替换旧军队数字的 selector。
  - 更新测试，让初始状态断言真实实体存在，并覆盖首都指挥中心、工程单位、补给车、民兵、房屋和占领状态。
- 验证通过：
  - `npm test -- tests/game/utils.test.js tests/game/totalWarSandboxSchema.test.js tests/store/selectors.test.js`，29 项通过。
- 后续 TODO：
  - 替换 hover/details 中 `regulars/militia` 主展示为实体 summary。
  - 将 `buildTotalWarSandboxDescriptors()` 接入地图渲染层，先显示代表化实体点位。

## 2026-05-26 全面战争沙盒 Phase 1 实体 UI 与地图代表点位

- Original prompt: 继续推进全面战争沙盒改造。
- 关联需求：`docs/requirements/2026-05-26-total-war-sandbox-roadmap.md`。
- 关联任务：
  - `tasks/done/2026-05-26-total-war-sandbox-entity-foundation.md`
  - `tasks/done/2026-05-26-total-war-sandbox-rendering-and-ux.md`
- 已完成实现：
  - `src/store/factionDetailsSelectors.js` controlled territory 快照新增 `entitySummary`，随 `totalWarSandbox` 实体和 Mission 变化刷新。
  - `src/hooks/useFactionDetailsViewModel.js` 的控制地块 chip 改为实体、小人、载具、建筑和任务统计。
  - `src/components/GameMap.jsx` 的地块 hover popover 与详情 drawer 改为展示实体统计，不再主展示旧 `regulars/militia` 驻军数值。
  - `src/three/totalWarSandboxDescriptors.js` 使用实体 `localX/localY` 错开同地块代表点位，避免所有实体重合在单一地块锚点。
  - `src/components/GpuGlobeMap.jsx` 新增轻量 `TotalWarEntityLayer`，通过批量 point geometry 显示代表化小人、载具、建筑，并在世界地图交互降级时隐藏。
  - `src/i18n/translations.js` 新增实体统计与性能图层文案。
- 新增/更新测试：
  - `tests/store/factionDetailsSelectors.test.js` 覆盖阵营详情地块实体 summary 和 sandbox 变化刷新。
  - `tests/three/totalWarSandboxDescriptors.test.js` 覆盖同地块实体点位错开。
- 验证通过：
  - `npm test -- tests/store/factionDetailsSelectors.test.js tests/three/totalWarSandboxDescriptors.test.js tests/store/selectors.test.js`，14 项通过。
  - `npm run lint`
  - `npm test`，174 项通过。
  - `npm run build`
  - `BASE_URL=http://127.0.0.1:5174 npm run playwright:world-lod`
  - `BASE_URL=http://127.0.0.1:5174 npm run playwright:map`
  - `BASE_URL=http://127.0.0.1:5174 npm run playwright:military-perf`
- 后续 TODO：
  - 下一阶段推进 Mission 分配与实体行为队列，让 AI 战略命令真正驱动小人移动、集结和建造。

## 2026-05-26 全面战争沙盒 Phase 2 Mission 执行系统启动

- Original prompt: 继续推进全面战争沙盒改造。
- 关联需求：`docs/requirements/2026-05-26-total-war-sandbox-roadmap.md`。
- 关联任务：`tasks/done/2026-05-26-total-war-sandbox-mission-system.md`。
- 已完成实现：
  - 新增 `src/game/totalWarSandboxMissionSystem.js`，把 command intent 转成 Mission，并处理实体分配、准备、运行、完成、取消和非法拒绝。
  - `totalWarSandbox` schema 新增 `preparing` Mission 状态和 `missionEvents.recent`，旧存档归一化会补齐该字段。
  - `RealtimeSimulationEngine` 新增 `submitCommandIntent()`，并在实时 tick 内推进 Mission。
  - 建造 Mission 已能占用工程实体，完成后生成 building entity，并同步迁移期旧建筑计数字段。
  - 移动 Mission 已能把实体迁移到目标地块，并重建实体索引。
  - Mission 创建、启动、完成和拒绝会写入结构化事件，供 UI、日志和后续 AI feedback 使用。
- 新增/更新测试：
  - 新增 `tests/game/totalWarSandboxMissionSystem.test.js`，覆盖建造、移动、非法拒绝和实体释放。
  - 更新 `tests/game/realtimeSimulationEngine.test.js`，覆盖 `submitCommandIntent()` 创建、推进、完成和拒绝。
- 验证通过：
  - `npm test -- tests/game/totalWarSandboxMissionSystem.test.js tests/game/realtimeSimulationEngine.test.js tests/game/totalWarSandboxSchema.test.js`，31 项通过。
  - `npm run lint`
  - `npm test`，180 项通过。
  - `npm run build`
- 当前边界：
  - Mission 基础执行链路已打通，但玩家面板和 AI prompt 还没有切到 command intent 主路径。
  - 集结、补给、侦察、维修目前具备 Mission 入口和实体分配基础，尚未有完整专属行为。
  - 进攻、射击、死亡和占领会进入 Phase 3，不在本轮混入。
- 下一步 TODO：
  - 将玩家指挥面板改为提交 command intent，并展示 Mission 进度与拒绝原因。
  - 将 AI 输出 schema 从旧 action proposal 迁移到 command intent。
  - 启动 Phase 3：`ASSAULT_TERRITORY`、实体移动/射击、战斗事件和占领点推进。

## 2026-05-26 全面战争沙盒 Phase 2 玩家入口桥接

- Original prompt: 继续推进全面战争沙盒改造。
- 关联需求：`docs/requirements/2026-05-26-total-war-sandbox-roadmap.md`。
- 关联任务：`tasks/done/2026-05-26-total-war-sandbox-mission-system.md`。
- 已完成实现：
  - 新增 `src/game/playerCommandIntentAdapter.js`，把旧玩家 action 转换为 Mission command intent，不能转换的动作保留 legacy operation 路径。
  - `submitPlayerOperations()` 现在会先处理可迁移 Mission，再把未迁移动作交给旧 operation 准入控制。
  - 已迁移动作包括建造工厂/民用工厂/防御工事/补给站、移动、补给运输和侦察。
  - 玩家 Mission 会扣除 AP、尊重 `commandQueueCap`，并与旧 operation 共享执行/排队上限。
  - 玩家 Mission 结果写入 `playerOperationFeedback.acceptedMissionIds`、decision record、world event 和热点。
  - `selectPlayerActionPanelViewModel()` 已把 active Mission 纳入玩家面板执行/排队统计。
- 新增/更新测试：
  - 新增 `tests/game/playerCommandIntentAdapter.test.js`，覆盖旧 action 到 command intent 的转换与分流。
  - 更新 `tests/game/realtimeSimulationEngine.test.js`，覆盖玩家建造 Mission 创建、拒绝、推进完成和旧 operation fallback。
  - 更新 `tests/store/playerActionPanelSelectors.test.js`，覆盖 active Mission 队列统计。
- 验证通过：
  - `npm test -- tests/game/playerCommandIntentAdapter.test.js tests/game/totalWarSandboxMissionSystem.test.js tests/game/realtimeSimulationEngine.test.js tests/store/playerActionPanelSelectors.test.js`，33 项通过。
  - `npm run lint`
  - `npm test`，185 项通过。
  - `npm run build`
- 当前边界：
  - 玩家入口已经能实际创建 Mission，但 `PlayerActionPanel` 的 MOVE/MOVE_SUPPLY 表单仍沿用旧“军队数值/补给数值”参数。
  - AI prompt schema 还没有切到 command intent。
  - 进攻、射击、死亡、占领仍属于 Phase 3。
- 下一步 TODO：
  - 把玩家移动/补给 UI 改成实体/自动分配语义。
  - 在地块详情中显示 active Mission 进度、分配实体和拒绝原因。
  - 启动 AI command intent 输出 schema，并把 Mission 拒绝原因写回 AI feedback。

## 2026-05-26 全面战争沙盒 Phase 2 玩家移动/补给实体化

- Original prompt: 继续深度优化全面战争沙盒改造。
- 关联需求：`docs/requirements/2026-05-26-total-war-sandbox-roadmap.md`。
- 关联任务：`tasks/done/2026-05-26-total-war-sandbox-mission-system.md`。
- 已完成实现：
  - `src/components/PlayerActionPanel.jsx` 的 MOVE/MOVE_SUPPLY 表单移除旧军队/补给数值输入，改为自动实体分配提示和计划摘要。
  - `src/game/actionValidation.js` 不再要求玩家 MOVE/MOVE_SUPPLY 填写旧 `army_amount` / `supply_amount`。
  - `src/game/playerCommandIntentAdapter.js` 为 MOVE/MOVE_SUPPLY 写入默认 `entityPolicy: { count: 1, assignment: 'auto' }`。
  - `src/engine/RealtimeSimulationEngine.js` 测试覆盖玩家 MOVE Mission 自动分配实体、准备、执行和迁移完成。
  - `src/services/GameLoopController.js` 的 `render_game_to_text()` 增加 `missionCounts`，供浏览器 smoke 观察 Mission。
  - `scripts/playwright-smoke.mjs`、`scripts/playwright-action-animation-smoke.mjs` 支持 Mission 接收/完成口径，不再只依赖 legacy operation。
- 新增/更新测试：
  - 新增 `tests/game/actionValidation.test.js`，覆盖 MOVE/MOVE_SUPPLY 不再依赖旧数量。
  - 更新 `tests/game/playerCommandIntentAdapter.test.js`，覆盖补给运输自动实体分配 intent。
  - 更新 `tests/game/realtimeSimulationEngine.test.js`，覆盖玩家 MOVE Mission 自动实体分配。
- 验证通过：
  - `npm test -- tests/game/actionValidation.test.js tests/game/playerCommandIntentAdapter.test.js tests/game/realtimeSimulationEngine.test.js tests/store/playerActionPanelSelectors.test.js tests/services/gameLoopController.test.js`，34 项通过。
  - `npm run lint`
  - `npm test`，189 项通过。
  - `npm run build`
  - `BASE_URL=http://127.0.0.1:5175 npm run playwright:smoke`
  - `BASE_URL=http://127.0.0.1:5175 npm run playwright:action`
- 当前边界：
  - MOVE_SUPPLY 目前仍是实体移动基础链路，真实补给装载、卸载、前线消耗和补给车容量未接入。
  - AI prompt schema 仍待切换到 command intent。
  - `ASSAULT_TERRITORY`、射击、死亡、占领点推进仍属于下一阶段。

## 2026-05-26 全面战争沙盒 Phase 4 AI command intent 第一版

- Original prompt: 开始推进全面战争沙盒改造。
- 关联需求：`docs/requirements/2026-05-26-total-war-sandbox-roadmap.md`。
- 关联任务：`tasks/done/2026-05-26-total-war-sandbox-ai-command.md`。
- 已完成实现：
  - 将 AI command 任务从 backlog 移入 in-progress。
  - 新增 `src/game/aiCommandIntentAdapter.js`，支持 AI 输出 `commandIntents` / `command_intents` / `missionIntents` / `intents`。
  - `RealtimeSimulationEngine.submitAiDecision()` 已先处理 AI command intent 创建 Mission，再保留旧 proposal admission fallback。
  - AI Mission 会扣 AP、尊重 `commandQueueCap`，并写入 decision record 的 `commandIntents`、`missionIds`、accepted/rejected。
  - AI Mission 成功和拒绝都会生成结构化 world event。
  - `src/game/promptGenerator.js` 加入 `CommandIntentCatalog` 和 `commandIntents` 输出契约。
  - prompt 地块上下文改为主展示 `entitySummary` 和 active Mission，旧军队数值降级为 `legacyArmyEstimate`。
  - 修复 `tests/game/realtimeSimulationEngine.test.js` 中玩家 MOVE Mission 用例的提前胜利停表耦合，保留第二势力地块后再推进 Mission。
- 新增/更新测试：
  - 新增 `tests/game/aiCommandIntentAdapter.test.js`，覆盖 AI intent 字段别名、BUILD/MOVE/SUPPLY 归一化和自动实体分配 policy。
  - 更新 `tests/game/promptGenerator.test.js`，覆盖 command intent schema、实体 summary 和旧 army 主字段退场。
  - 更新 `tests/game/realtimeSimulationEngine.test.js`，覆盖 AI command intent 创建 Mission、非法 intent rejected 和 decision record 反馈。
- 验证通过：
  - `npm test -- tests/game/aiCommandIntentAdapter.test.js tests/game/promptGenerator.test.js tests/game/realtimeSimulationEngine.test.js`，30 项通过。
  - `npm run lint`
  - `npm test`，194 项通过。
  - `npm run build`
- 当前边界：
  - AI 现在能用 command intent 创建建造 Mission；MOVE/SUPPLY/RECON 已有契约和 adapter，但还没有真实模型 smoke。
  - 旧 proposals 仍保留，供科技、外交、政治、间谍等未迁移系统继续运行。
  - 当时 `ASSAULT` / `DEFEND` 暂时锁定到 Phase 3 combat/occupation 完成后启用；后续 Phase 3 第一版已开启 `ASSAULT`。

## 2026-05-26 全面战争沙盒 Phase 3 ASSAULT 实体进攻第一版

- Original prompt: 继续深度优化全面战争沙盒改造。
- 关联需求：`docs/requirements/2026-05-26-total-war-sandbox-roadmap.md`。
- 关联任务：
  - `tasks/done/2026-05-26-total-war-sandbox-combat-occupation.md`
  - `tasks/done/2026-05-26-total-war-sandbox-mission-system.md`
  - `tasks/done/2026-05-26-total-war-sandbox-ai-command.md`
- 已完成实现：
  - 将 combat/occupation 任务从 backlog 移入 in-progress，并把路线图当前状态更新为 Phase 3 实施中。
  - `ASSAULT` command intent 已映射为 `ASSAULT_TERRITORY` Mission，校验己方出发地、目标存在、非己方目标和相邻关系。
  - `ASSAULT_TERRITORY` 会自动分配空闲 unit/vehicle，完成时把实体移动到目标地块。
  - 新增第一版实体交火：按系统侧 combat profile 计算 damage/armor，更新 hp/state，生成 `shot_fired`、`hit`、`entity_destroyed`、`occupation_changed` combat event。
  - 守军清空时更新 `territory.owner` 和 occupation controller；守军存活时进入 contested occupation 并推进攻击方占领进度。
  - 死亡实体仍保留在 `entities.byId` 便于战报追溯，但从地块/势力活动索引移除。
  - `RealtimeSimulationEngine` 会将 combat event 转成 `worldEvents`，让日志、热点和 UI 后续可观察交战与占领。
  - 玩家 `ATTACK` 已迁移为自动实体分配的 `ASSAULT` Mission，`PlayerActionPanel` 不再填写正规军/民兵数量。
  - AI prompt 已把 `ASSAULT` 放入 preferred command intent，旧 `ATTACK` action catalog 标为 legacy fallback。
- 新增/更新测试：
  - 更新 `tests/game/totalWarSandboxMissionSystem.test.js`，覆盖 ASSAULT 占领、争夺和非相邻拒绝。
  - 更新 `tests/game/realtimeSimulationEngine.test.js`，覆盖玩家 ATTACK 通过 ASSAULT Mission 完成实体进攻并生成 combat world event。
  - 更新 `tests/game/actionValidation.test.js`、`tests/game/playerCommandIntentAdapter.test.js`、`tests/game/aiCommandIntentAdapter.test.js`、`tests/game/promptGenerator.test.js`、`tests/game/totalWarSandboxSchema.test.js`。
- 验证通过：
  - `npm test -- tests/game/totalWarSandboxMissionSystem.test.js tests/game/totalWarSandboxSchema.test.js tests/game/actionValidation.test.js tests/game/playerCommandIntentAdapter.test.js tests/game/aiCommandIntentAdapter.test.js tests/game/promptGenerator.test.js tests/game/realtimeSimulationEngine.test.js`，55 项通过。
  - `npm run lint`
  - `npm test`，202 项通过。
  - `npm run build`
- 当前边界：
  - 这版是实体进攻第一条可测链路，不是完整 RTS combat loop。
  - 尚未实现连续射击 tick、射程、命中率、攻速、撤退、建筑受损专属链路和完整 battle report。
  - AI 已能输出 ASSAULT contract，但还没有真实模型 smoke 和长期策略反馈。

## 2026-05-26 全面战争沙盒 Phase 3 运行期持续交火与基础战报

- Original prompt: 开始推进全面战争沙盒改造。
- 关联需求：`docs/requirements/2026-05-26-total-war-sandbox-roadmap.md`。
- 关联任务：`tasks/done/2026-05-26-total-war-sandbox-combat-occupation.md`。
- 已完成实现：
  - `ASSAULT_TERRITORY` 在运行进度达到接战阈值后，会按固定间隔执行持续交火 tick，不再只在完成瞬间结算第一轮伤害。
  - 运行期 target acquisition 已按 unit、vehicle、fortification、command center 优先级选取目标。
  - 建筑目标受损会生成 `building_damaged` combat event，并写入 Mission battle report。
  - Mission `metadata.battleReport` 汇总 shots、hits、damageDealt、damageTaken、destroyedEntityIds、damagedBuildingIds、combatEventIds、captured、contested 和 occupationProgress。
  - `RealtimeSimulationEngine` 转发 combat world event 时会附带 battleReport，供 HUD 战报和 AI feedback 后续消费。
- 新增/更新测试：
  - 更新 `tests/game/totalWarSandboxMissionSystem.test.js`，覆盖运行期持续交火、建筑受损和 Mission battle report。
  - 更新 `tests/game/realtimeSimulationEngine.test.js`，覆盖 combat world event 附带 battleReport。
- 验证通过：
  - `npm test -- tests/game/totalWarSandboxMissionSystem.test.js`，8 项通过。
  - `npm test -- tests/game/totalWarSandboxMissionSystem.test.js tests/game/realtimeSimulationEngine.test.js`，33 项通过。
  - `npm run lint`
  - `npm test`，203 项通过。
  - `npm run build`
  - `npm run playwright:action`，实时建造 Mission 页面冒烟通过。
  - `BASE_URL=http://127.0.0.1:5176/silicon-hegemony npm run playwright:assault`，真实 UI 从 `Niedersachsen, Germany` 进攻 `Hamburg, Germany`，观察到运行期 combat battleReport 和占领/争夺 world event。
- 当前边界：
  - 仍未实现真实射程、命中率、攻速、撤退、逐发 projectile 轨迹和完整 UI battle report。

## 2026-05-26 全面战争沙盒 Phase 3 射程、命中率与攻速第一版

- Original prompt: 开始推进全面战争沙盒改造。
- 关联需求：`docs/requirements/2026-05-26-total-war-sandbox-roadmap.md`。
- 关联任务：`tasks/done/2026-05-26-total-war-sandbox-combat-occupation.md`。
- 已完成实现：
  - combat profile 从 `damage/armor` 扩展为 `damage/armor/range/accuracy/fireRateMs`，仍保持系统侧配置，不扩大存档 schema。
  - ASSAULT combat tick 会按实体 `localX/localY` 计算接战距离，射程外生成 `out_of_range` event 且不造成伤害。
  - 实体开火会写入 `metadata.lastFiredAtMs` 并受 `fireRateMs` 冷却节流。
  - 命中使用 mission/entity/时间组合的确定性 roll，未命中生成 `miss` event。
  - Mission battleReport 新增 `misses`、`outOfRangeShots`、`cooldownSkips`、`maxRange`、`minDistance`。
- 新增/更新测试：
  - 更新 `tests/game/totalWarSandboxMissionSystem.test.js`，覆盖双方开火、fireRate 冷却、射程外无伤害和 accuracy 未命中。
- 验证通过：
  - `npm test -- tests/game/totalWarSandboxMissionSystem.test.js`，11 项通过。
  - `npm test -- tests/game/realtimeSimulationEngine.test.js`，25 项通过。
  - `npm run lint`
  - `npm test`，206 项通过。
  - `npm run build`
  - `BASE_URL=http://127.0.0.1:5176/silicon-hegemony npm run playwright:assault`，真实 UI 从 `Niedersachsen, Germany` 进攻 `Brandenburg, Germany`，新射程/命中/攻速规则后主链路仍通过。
- 当前边界：
  - 仍未实现撤退、逐发 projectile 轨迹和完整 UI battle report。

## 2026-05-26 全面战争沙盒 Phase 3 战损撤退第一版

- Original prompt: 开始推进全面战争沙盒改造。
- 关联需求：`docs/requirements/2026-05-26-total-war-sandbox-roadmap.md`。
- 关联任务：`tasks/done/2026-05-26-total-war-sandbox-combat-occupation.md`。
- 已完成实现：
  - `ASSAULT_TERRITORY` 新增战损撤退判断：攻击实体全灭、幸存数量低于阈值，或幸存攻击实体总血量低于阈值且守军仍存在时，Mission 会失败撤退。
  - 撤退时幸存攻击实体会回到第一个源地块，释放 `missionId` 并恢复 `idle`，目标地块不改变归属。
  - 新增 `retreat` combat event 的真实触发，并新增 `mission_failed` mission event。
  - `RealtimeSimulationEngine` 会把撤退转成“战斗撤退” combat world event，把失败转成“Mission 失败” world event。
  - Mission battleReport 新增 `retreated`、`retreatReason`、`retreatedEntityIds`、`failedAtMs`。
- 新增/更新测试：
  - 更新 `tests/game/totalWarSandboxMissionSystem.test.js`，覆盖攻击方战损撤退、实体回源地、目标不被占领和 Mission failed。
  - 更新 `tests/game/realtimeSimulationEngine.test.js`，覆盖撤退 combat world event 与 Mission failed world event。
- 验证通过：
  - `npm test -- tests/game/totalWarSandboxMissionSystem.test.js tests/game/realtimeSimulationEngine.test.js`，38 项通过。
  - `npm run lint`
  - `npm test`，208 项通过。
  - `npm run build`
  - `BASE_URL=http://127.0.0.1:5176/silicon-hegemony npm run playwright:assault`，正常玩家进攻/占领主链路通过。
- 当前边界：
  - 撤退第一版按整体战损阈值触发，还没有士气、补给、弹药、包围和指挥官加成。
  - 仍未实现逐发 projectile 轨迹、命中特效和完整 UI battle report。

## 2026-05-26 全面战争沙盒 Phase 3 combat effect 与 HUD 战报第一版

- Original prompt: 开始推进全面战争沙盒改造。
- 关联需求：`docs/requirements/2026-05-26-total-war-sandbox-roadmap.md`。
- 关联任务：
  - `tasks/done/2026-05-26-total-war-sandbox-combat-occupation.md`
  - `tasks/done/2026-05-26-total-war-sandbox-rendering-and-ux.md`
- 已完成实现：
  - `buildTotalWarSandboxDescriptors()` 新增 `combatEffectDescriptors`，从 `combatEvents.recent` 派生射击、命中、未中、射程外、毁伤、建筑受损、撤退和占领表现契约。
  - `GpuGlobeMap` 新增 `TotalWarCombatEffectLayer`，复用现有 action animation primitive，用短线和目标脉冲表现 combat event，并在世界交互 reduced LOD 下隐藏。
  - `selectInfoPanelViewModel()` 新增 `recentBattleReports`，`InfoPanel` 全局页新增“实体战报”区块，展示射击、命中、未中和伤害摘要。
  - `render_game_to_text()` 新增 `combatEventCounts` 和 `latestBattleReports`，`playwright:assault` 会验证运行期 combat effect 计数与最近战报快照。
- 新增/更新测试：
  - `tests/three/totalWarSandboxDescriptors.test.js` 覆盖 projectile、impact、retreat、occupation effect descriptor。
  - `tests/store/hudSnapshotSelectors.test.js` 覆盖 HUD 最近实体战报派生和签名更新。
  - `scripts/playwright-assault-smoke.mjs` 覆盖真实页面中的 combat projectile/effect 计数和最近战报快照。
- 验证通过：
  - `npm test -- tests/three/totalWarSandboxDescriptors.test.js tests/store/hudSnapshotSelectors.test.js`，12 项通过。
  - `npm run lint`
  - `npm test`，211 项通过。
  - `npm run build`
  - `BASE_URL=http://127.0.0.1:5176/silicon-hegemony npm run playwright:assault`，真实页面进攻链路通过并观察到 combat effect / battle report 调试输出。
- 当前边界：
  - 这版是表现管线打通，不是完整逐发 projectile 物理、sprite sheet 小人开火、爆炸粒子和镜头特写。
  - HUD 战报仍是简要摘要，后续要做可展开的完整 battle report 面板。

## 2026-05-26 全面战争沙盒 Phase 5 实体 glyph 战场可读性第一版

- Original prompt: 开始推进全面战争沙盒改造。
- 关联需求：`docs/requirements/2026-05-26-total-war-sandbox-roadmap.md`。
- 关联任务：
  - `tasks/done/2026-05-26-total-war-sandbox-rendering-and-ux.md`
- 已完成实现：
  - `tasks/done/2026-05-26-total-war-sandbox-rendering-and-ux.md` 已移入 `tasks/done/2026-05-26-total-war-sandbox-rendering-and-ux.md`，Phase 5 从“待开始”切到“进行中”。
  - `GpuGlobeMap` 新增 Total War 专用实体 glyph shader，不再用单一圆点表现小人、载具和建筑。
  - `TotalWarEntityLayer` 的 buffer 新增 `entityKindCode`、`entityStateCode`、`entityHpRatio`，分别驱动类别轮廓、状态色彩和战损反馈。
  - 国家聚焦地图中，旧战略屏幕图标在存在 Total War 实体时会缩小并降低透明度，保留提示但不再压住实体点阵。
  - `render_map_to_text()` 新增 `totalWarEntityGlyphs`，输出 unit/vehicle/building、moving/attacking/constructing/disabled、damaged/lowHp 计数。
- 新增/更新测试：
  - `tests/three/totalWarSandboxDescriptors.test.js` 锁定 `categoryCode`、`stateCode`、`hpRatio` descriptor 输出。
  - `scripts/playwright-assault-smoke.mjs` 在真实页面读取 `render_map_to_text()`，验证 Total War glyph 摘要非空、分类计数一致，且至少有兵种和建筑。
- 验证通过：
  - `npm test -- tests/three/totalWarSandboxDescriptors.test.js`，5 项通过。
  - `npm run lint`
  - `npm test`，211 项通过。
  - `npm run build`
  - `BASE_URL=http://127.0.0.1:5176/silicon-hegemony npm run playwright:assault`，真实页面通过，`Niedersachsen, Germany -> Bremen, Germany`，验证 glyph 摘要、玩家进攻链路、combat effect 和 battle report 未回退。
  - 已查看 `.codex/total-war-glyph-map.png` 与 `.codex/total-war-glyph-map-crop.png`，确认实体点阵可见，旧战略图标已降级为背景提示。
- 当前边界：
  - 这版仍是 point glyph，不是 sprite sheet 小人动画，也不是 instanced mesh 房屋/载具模型。
  - 状态反馈以 shader 色彩/轮廓为主，还没有独立施工粒子、载具履带动画、士兵行走帧和命中爆炸 sprite。

## 2026-05-26 全面战争沙盒 Phase 5 Mission 行军表现契约第一版

- Original prompt: 开始推进全面战争沙盒改造。
- 关联需求：`docs/requirements/2026-05-26-total-war-sandbox-roadmap.md`。
- 关联任务：
  - `tasks/done/2026-05-26-total-war-sandbox-rendering-and-ux.md`
- 已完成实现：
  - `createMissionFromCommandIntent()` 会把 assigned entity 的原始起点记录到 `mission.metadata.entityOriginsById`。
  - `advanceTotalWarSandboxMissions()` 推进 MOVE/SUPPLY/RECON/ASSAULT 时，使用 origin -> target 计算实体当前位置，避免每 tick 基于上一次当前位置重复插值造成轨迹漂移。
  - `buildTotalWarSandboxDescriptors()` 为执行中实体输出 `movement` 描述，包含 missionId、missionType、status、progress、fromPosition、targetPosition 和 targetTerritoryId。
  - `render_map_to_text()` 的 `totalWarEntityGlyphs` 新增 `withMission` 计数。
  - `renderSnapshot` 地图签名纳入 Total War 实体位置/状态、Mission 进度和最近 combat event，修复地图层不随实体/Mission 更新重渲染的问题，同时继续忽略普通 HUD/AI 日志噪音。
- 新增/更新测试：
  - `tests/game/totalWarSandboxMissionSystem.test.js` 覆盖 MOVE Mission 的起点记录、running 状态、半程坐标和完成落点。
  - `tests/three/totalWarSandboxDescriptors.test.js` 覆盖实体 descriptor 的 movement metadata。
  - `tests/store/renderSnapshotSelectors.test.js` 覆盖地图签名会跟随 Total War 实体位置、Mission 和 combat event 变化。
  - `scripts/playwright-assault-smoke.mjs` 在真实页面提交 ASSAULT 后验证 `withMission` 与 `moving` 实体计数。
- 验证通过：
  - `npm test -- tests/game/totalWarSandboxMissionSystem.test.js tests/three/totalWarSandboxDescriptors.test.js`，17 项通过。
  - `npm test -- tests/store/renderSnapshotSelectors.test.js tests/game/totalWarSandboxMissionSystem.test.js tests/three/totalWarSandboxDescriptors.test.js`，22 项通过。
  - `npm run lint`
  - `npm test`，211 项通过。
  - `npm run build`
  - `BASE_URL=http://127.0.0.1:5176/silicon-hegemony npm run playwright:assault`，真实页面通过，`Niedersachsen, Germany -> Bremen, Germany`，验证提交 ASSAULT 后地图可见 `withMission` / `moving` 实体，combat effect 和 battle report 未回退。
- 当前边界：
  - 这轮建立的是稳定行军表现契约，还不是 sprite sheet 行走帧或载具履带动画。
  - 当前 movement descriptor 暂未单独绘制行军路线尾迹，后续可以基于 fromPosition/targetPosition/progress 直接做 marching trail。

## 2026-05-26 全面战争沙盒 Phase 5 Mission 行军路线/进度尾迹第一版

- Original prompt: 开始推进全面战争沙盒改造。
- 关联需求：`docs/requirements/2026-05-26-total-war-sandbox-roadmap.md`。
- 关联任务：
  - `tasks/done/2026-05-26-total-war-sandbox-rendering-and-ux.md`
- 已完成实现：
  - `buildTotalWarSandboxDescriptors()` 新增 `marchTrailDescriptors`，从 active mission entity 的 `movement` 派生 from/current/target 三点路径、missionId、missionType、progress 和 targetTerritoryId。
  - `GpuGlobeMap` 新增 `TotalWarMarchTrailLayer`，用批量 `lineSegments` 绘制出发点 -> 当前点 -> 目标点的行军路线，位于实体 glyph 下方，不引入 SVG/DOM 路径。
  - 国家聚焦地图传入独立 `marchTrailRadius`，让路线尾迹贴近实体/任务点位高度，减少漂浮和遮挡。
  - `render_map_to_text()` 新增 `totalWarMarchTrailCount` 与 `rendersTotalWarMarchTrails`，便于 Playwright 和现场调试确认路线层状态。
  - `scripts/playwright-assault-smoke.mjs` 在玩家提交 ASSAULT 后验证 `totalWarMarchTrailCount > 0`，并支持 `ASSAULT_SMOKE_SCREENSHOT_PATH` 保存行军中截图。
- 新增/更新测试：
  - `tests/three/totalWarSandboxDescriptors.test.js` 覆盖 `marchTrailDescriptors` 的 entityId、mission metadata、progress、9 浮点 pathPositions 和三点坐标。
- 验证通过：
  - `npm test -- tests/three/totalWarSandboxDescriptors.test.js`，5 项通过。
  - `npm run lint`
  - `npm test`，212 项通过。
  - `npm run build`
  - `ASSAULT_SMOKE_SCREENSHOT_PATH=.codex/total-war-march-trail.png BASE_URL=http://127.0.0.1:5176/silicon-hegemony npm run playwright:assault`，真实页面通过，`Niedersachsen, Germany -> Bremen, Germany`，验证提交 ASSAULT 后地图存在 moving entity 和 `totalWarMarchTrailCount > 0`。
  - 已查看 `.codex/total-war-march-trail.png`：地图、实体点阵、Mission 日志和提交反馈正常；行军线偏细且容易与实体点阵重合，后续建议升级为屏幕空间宽线/箭头/流光。
- 当前边界：
  - 这版是行军路线和进度尾迹，不是 sprite sheet 小人行走帧、载具履带动画、朝向插值或真实道路寻路。

## 2026-05-27 全面战争沙盒 Phase 5 Mission 行军 ribbon-arrow 可读性第二版

- Original prompt: 开始推进全面战争沙盒改造。
- 关联需求：`docs/requirements/2026-05-26-total-war-sandbox-roadmap.md`。
- 关联任务：
  - `tasks/done/2026-05-26-total-war-sandbox-rendering-and-ux.md`
- 已完成实现：
  - `TotalWarMarchTrailLayer` 从 WebGL 细线升级为贴球面 ribbon mesh；已行进段更亮更宽，未行进段更暗更窄。
  - 当前实体位置会生成三角箭头，指向目标地块，让玩家能从地图直接读出进攻方向。
  - ribbon geometry 仍然是单个批量 `BufferGeometry`，没有引入 SVG/DOM 路径；索引会按顶点量自动选择 Uint16/Uint32，给后续更多 Mission 留余量。
  - `render_map_to_text()` 新增 `totalWarMarchTrailStyle: "ribbon-arrow"`。
  - `scripts/playwright-assault-smoke.mjs` 已断言 `totalWarMarchTrailStyle === "ribbon-arrow"`，防止路线层退回细线版本。
- 验证通过：
  - `npm run lint`
  - `npm test -- tests/three/totalWarSandboxDescriptors.test.js`，5 项通过。
  - `npm run build`
  - `ASSAULT_SMOKE_SCREENSHOT_PATH=.codex/total-war-march-ribbon.png BASE_URL=http://127.0.0.1:5176/silicon-hegemony npm run playwright:assault`，真实页面通过，`Niedersachsen, Germany -> Brandenburg, Germany`，验证提交 ASSAULT 后存在 moving entity、`totalWarMarchTrailCount > 0` 和 `totalWarMarchTrailStyle === "ribbon-arrow"`。
  - 已查看 `.codex/total-war-march-ribbon.png`：行军路线已从偏细线条变成明显宽带和箭头，方向可读性明显增强。
- 当前边界：
  - ribbon-arrow 仍是路线表现，不是道路寻路、队列间隔、载具朝向插值、sprite 行走帧或流光动画。

## 2026-06-02 现代 WorldBox 沙盒需求与本地规则 AI 切片

- Original prompt: 接下来编写任务和需求单，然后开始推进项目进度。
- 关联需求：
  - `docs/requirements/2026-06-02-modern-worldbox-sandbox-and-ai-toggle.md`
- 关联任务：
  - `tasks/done/2026-06-02-local-rule-command-intent-planner.md`
  - `tasks/done/2026-06-02-modern-worldbox-agent-settlement-foundation.md`
  - `tasks/in-progress/2026-06-02-modern-worldbox-modern-combat-production-logistics.md`
- 已完成实现：
  - 新增 `src/game/localCommandPlanner.js`，让无 LLM 配置、无 API Key 或模型失败时仍可按本地规则产出 `commandIntents`。
  - `aiFallbackDecision` 已从旧 action proposal fallback 迁移到 Mission 主线，优先进攻，其次建设，再侦察/集结。
  - `submitAiDecision()` 已能消费 fallback command intent 并创建实体 Mission，满足“AI 可关闭但游戏仍正常运作”的第一切片。
- 新增/更新测试：
  - `tests/game/localCommandPlanner.test.js` 覆盖 `ASSAULT`、`BUILD`、fallback decision 到 Mission 创建链路。
  - `tests/services/AIServiceController.test.js` 覆盖 fallback command intent 的中英文自然语言输出。
- 验证通过：
  - `npm test -- tests/services/AIServiceController.test.js tests/game/localCommandPlanner.test.js`，6 项通过。
  - `npm test`，216 项通过。
  - `npm run lint`
  - `npm run build`
- 当前边界：
  - 这轮完成的是“无 LLM 也能自动下令”的本地规则薄切片，不是完整现代 WorldBox 小人生态。
  - 后续重点是 Agent/Settlement/Job/InfluenceMap、现代枪炮作战、生产后勤、AI 开关 UI 和自动规划地盘。

## 2026-06-02 LLM 开关与本地规则运行时降级

- Original prompt: 继续推进项目进度。
- 关联需求：
  - `docs/requirements/2026-06-02-modern-worldbox-sandbox-and-ai-toggle.md`
- 关联任务：
  - `tasks/done/2026-06-02-ai-llm-toggle-local-rule-runtime.md`
- 已完成实现：
  - `normalizeAiConfig()` 新增 `llmEnabled` 与 `aiExecutionMode`，默认保持 LLM 开启，同时支持恢复 `local_rules` 本地规则模式。
  - `SetupScreen` 的 AI 服务配置页新增 LLM 策略开关；关闭后不再要求 API Key、模型名或 Base URL，审阅页显示本地规则模式。
  - `AIServiceController` 尊重 LLM 开关，并在 LLM 请求失败时提交本地规则 fallback decision，避免 AI 状态卡死。
  - `llmService` 本地导入补齐 `.js` 扩展名，让服务层可被 Node 测试直接加载。
- 新增/更新测试：
  - `tests/services/aiProviders.test.js` 覆盖 LLM 默认开启、显式关闭和旧 `aiExecutionMode` 兼容。
  - `tests/services/AIServiceController.test.js` 覆盖关闭 LLM、请求失败 fallback reason 和 LLM 开关判断。
- 验证通过：
  - `npm test -- tests/services/aiProviders.test.js tests/services/AIServiceController.test.js tests/game/localCommandPlanner.test.js`，12 项通过。
  - `npm run lint`
  - `npm run build`
  - `npm test`，220 项通过。
  - 浏览器打开 `http://127.0.0.1:5174/silicon-hegemony` 主页面成功，当前外层开始界面可渲染；`SetupScreen` 交互 smoke 待后续补独立入口。
- 当前边界：
  - 这轮关闭的是 LLM 策略层，不是冻结 AI 阵营；关闭后 AI 仍由本地规则行动。
  - 后续若需要完全无自动势力，需要新增 faction automation mode。

## 2026-06-02 现代 WorldBox Agent / Settlement / Job 基础推进

- Original prompt: 继续推进项目进度。
- 关联需求：
  - `docs/requirements/2026-06-02-modern-worldbox-sandbox-and-ai-toggle.md`
- 关联任务：
  - `tasks/done/2026-06-02-modern-worldbox-agent-settlement-foundation.md`
- 已完成实现：
  - `totalWarSandbox` 新增 `settlements`、`agents`、`civilianJobs`、`civilianEvents` 状态根，并补齐旧存档 normalize/index 迁移。
  - 开局会为有 owner 的地块生成 `Settlement` 与代表 `CivilianAgent`；旧 `WorldEntity` 继续作为地图实体、Mission 和现代战斗表现层，Agent 先作为城市日常 LOD 代表层。
  - 新增 `advanceCivilianSimulation()`，城市可按食物、住房、安全和疲劳压力自动创建并启动采集、建房、巡逻、休息等本地规则 Job。
  - `RealtimeSimulationEngine` 接入 civilian tick，完成城市工作后写入 `civilianEvents` 并转成 `settlement` 类 `worldEvents`。
  - `render_game_to_text()` 已输出 `civilianCounts`，供 Playwright 和开发调试确认 settlement/agent/job 状态。
- 新增/更新测试：
  - 更新 `tests/game/totalWarSandboxSchema.test.js`，覆盖 Agent / Settlement / Job schema、索引、摘要和旧存档迁移。
  - 新增 `tests/game/totalWarSandboxCivilianSystem.test.js`，覆盖城市自动排队、启动、完成工作与世界事件转发。
- 验证通过：
  - `npm test -- tests/game/totalWarSandboxSchema.test.js tests/game/totalWarSandboxCivilianSystem.test.js tests/game/realtimeSimulationEngine.test.js`，39 项通过。
  - `npm run lint`
  - `npm test`，224 项通过。
  - `npm run build`
  - `BASE_URL=http://127.0.0.1:5181/silicon-hegemony npm run playwright:smoke`
  - 真实页面额外读取 `render_game_to_text()`：开局 `settlements=29`、`agents=94`，推进 1 秒后 `jobs=60`、`runningJobs=60`。
- 当前边界：
  - HUD/地块详情还没有正式展示城市人口、仓储、产业、安全、扩张压力和最近 Job；目前先通过 `civilianCounts` 调试输出验证。
  - Job 类型还缺维修、搬运、疏散、医疗、供电/燃料/弹药生产链。
  - InfluenceMap / ClaimMap 和自动地盘规划仍未接入。

## 2026-06-02 地图卡顿根因诊断与缩放拖动灵敏度

- Original prompt: 游戏地图还是很卡为什么？我允许重做游戏地图，依靠threejs；还有缩放变化需要联动鼠标拖动灵敏度。
- 关联需求：
  - `docs/requirements/2026-05-04-react-ui-three-render-performance-plan.md`
- 关联任务：
  - `tasks/done/2026-05-04-realtime-performance-p0-render-state-split.md`
  - `tasks/done/2026-06-02-threejs-map-runtime-rewrite-and-lod.md`
- 诊断结论：
  - Three.js 本身不是瓶颈；当前 WORLD/MILITARY 远景仍渲染 `1284170` 个 fill triangles、`363500` 个 boundary vertices 和约 `18708` 个 Total War 沙盒实体，负载远高于常见流畅地球 demo。
  - 修复前军事拖动专项 smoke 出现约 `1009ms` 最长 long task、`maxRafGapMs=1133`、`p95RafGapMs=300`。
- 已完成实现：
  - WORLD 默认远景关闭 dense fill mesh，仅在国家聚焦或高缩放阈值内恢复完整填充层。
  - `render_map_to_text` 增加 `dragSensitivity`。
  - 鼠标拖动灵敏度随缩放降低，高缩放下不会一拖就滑飞。
  - `playwright:military-perf` 改为验证 no-fill world overview；`playwright:world-lod` 增加缩放灵敏度回归。
- 验证通过：
  - `npm run lint`
  - `BASE_URL=http://127.0.0.1:5181/silicon-hegemony npm run playwright:military-perf`
  - `BASE_URL=http://127.0.0.1:5181/silicon-hegemony npm run playwright:world-lod`
  - `npm run build`
- 当前边界：
  - 这轮是最高收益的降载修复，不是完整地图 runtime 重写。
  - 完整重做已拆到 Three.js runtime / LOD 任务，后续重点是 runtime ownership、纹理化政治远景、局部高精度 LOD、instanced entity glyph 和 color-id picking。

## 2026-06-02 地图交互期 simulation tick 让帧

- Original prompt: 继续优化地图。
- 关联需求：
  - `docs/requirements/2026-05-04-react-ui-three-render-performance-plan.md`
- 关联任务：
  - `tasks/done/2026-05-04-realtime-performance-p0-render-state-split.md`
  - `tasks/done/2026-06-02-threejs-map-runtime-rewrite-and-lod.md`
- 新诊断：
  - no-fill world overview 后，军事 WORLD 拖动仍有 `p95RafGapMs=250` 档大帧。
  - 细探针拆分后发现 running drag 中 long task 按约 1 秒节奏出现；暂停游戏后同样拖动 p95 降到约 `83ms`。
  - 结论：剩余地图拖动卡顿主要来自 `advanceSimulation` 主线程 tick，而不是 Three.js 图层本身。
- 已完成实现：
  - 新增 `src/services/mapInteractionClock.js`，管理地图交互期让帧旗标。
  - `GpuGlobeMap` 在拖动/捏合 reduced LOD 期间开启 `__siliconHegemonyMapInteractionActive`，结束和卸载时关闭。
  - `GameLoopController` 看到交互旗标时跳过本次 simulation tick，并重置 `lastTickRef`，避免松手后补算大 tick。
  - WORLD reduced interaction LOD 期间冻结地图 `renderData` snapshot，Canvas 使用拖动前数据，松手后同步最新世界状态。
  - Total War / gameplay 大图层改为常驻 Three geometry，只切换 `visible`，减少交互期卸载和恢复开销。
- 验证通过：
  - `npm run lint`
  - `npm test -- tests/services/gameLoopController.test.js`
  - `BASE_URL=http://127.0.0.1:5182/silicon-hegemony npm run playwright:military-perf`，`pressedMs=93`、`switchLongest=251ms`、`dragMs=4655`、`dragP95Gap=83ms`
  - `BASE_URL=http://127.0.0.1:5182/silicon-hegemony npm run playwright:world-lod`
  - `npm run build`
- 当前边界：
  - 交互期间 simulation clock 会暂停，不会在松手后补算交互期 elapsed time；这是优先保障地图操作手感的体验修复。
  - 长期方案仍是把 simulation tick worker 化或分片执行，并继续推进独立 Three.js map runtime。

## 2026-06-02 地图交互期边界抽样优化

- Original prompt: 继续优化地图。
- 关联需求：
  - `docs/requirements/2026-05-04-react-ui-three-render-performance-plan.md`
- 关联任务：
  - `tasks/done/2026-05-04-realtime-performance-p0-render-state-split.md`
  - `tasks/done/2026-06-02-threejs-map-runtime-rewrite-and-lod.md`
- 新诊断：
  - simulation tick 让帧后，军事 WORLD 拖动 p95 已到 `83ms` 档，但 reduced LOD 仍渲染 `182798` 个 low boundary vertices。
  - 生成更低二进制 LOD 的快速参数试验没有明显低于现有 low，因此本轮选择运行时 segment stride 抽样，只影响拖动期间。
- 已完成实现：
  - `GpuGlobeMap` 新增 `INTERACTION_BOUNDARY_SEGMENT_STRIDE=5`。
  - reduced WORLD interaction LOD 期间把 lineSegments positions 抽样到约 `36560` 个真实渲染边界顶点，普通视图仍使用原始 low/medium/high。
  - `render_map_to_text` 增加 `boundaryInteractionStride` 和 `renderedBoundaryVertexCount`。
  - `playwright:military-perf` 和 `playwright:world-lod` 增加边界抽样断言。
- 验证通过：
  - `npm run lint`
  - `BASE_URL=http://127.0.0.1:5183/silicon-hegemony npm run playwright:military-perf`，`pressedMs=97`、`switchLongest=304ms`、`dragMs=3594`、`dragP95Gap=50ms`、`boundaryVertices=36560/182798`
  - `BASE_URL=http://127.0.0.1:5183/silicon-hegemony npm run playwright:world-lod`
- 当前边界：
  - 拖动中边界会变稀疏，松手恢复正常 LOD；这是交互期响应优先。
  - 后续如果要继续压到更稳定的 60fps，应做远景边界贴图化或独立 imperative Three runtime。

## 2026-06-02 日常 simulation tick 结构化克隆降载

- Original prompt: 继续优化地图。
- 关联需求：
  - `docs/requirements/2026-05-04-react-ui-three-render-performance-plan.md`
- 关联任务：
  - `tasks/done/2026-05-04-realtime-performance-p0-render-state-split.md`
  - `tasks/done/2026-06-02-threejs-map-runtime-rewrite-and-lod.md`
- 新诊断：
  - 交互期让帧和边界抽样后，地图非拖动时仍受每秒 `advanceSimulation` 主线程 tick 影响。
  - 真实全量地图 benchmark 修复前约 `avgMs=241`、`p50Ms=238`、`p95Ms=267`、`maxMs=267`。
  - 拆分后主要热点是整棵 `structuredClone` 约 `150-158ms`、每 tick `totalWarSandbox` normalize 约 `33ms`、无 Mission 仍推进 Mission 系统约 `34ms`。
- 已完成实现：
  - `totalWarSandboxSchema` 新增 `isTotalWarSandboxStateReady()`，已规范化状态跳过全量 normalize。
  - `advanceTotalWarSandboxMissions()` 在无可推进 Mission 时早退，不重建 mission/entity 索引。
  - `RealtimeSimulationEngine.advanceSimulation()` 使用 tick 专用结构化克隆；无 Mission tick 共享只读军事实体索引，无地块变化 tick 共享 `territories`。
  - 地块 totals、淘汰/胜利判断和 hotspots 改为地块或事件变化时按需刷新。
  - `calculateFactionTotals()` 增加 `controlledTerritoryCount`，大地图 AI eligibility 走缓存计数，小地图/测试图继续扫描。
- 验证通过：
  - `npm test -- tests/game/realtimeSimulationEngine.test.js tests/game/totalWarSandboxMissionSystem.test.js tests/game/totalWarSandboxSchema.test.js tests/game/utils.test.js`，69 项通过。
  - `npm test -- tests/services/gameLoopController.test.js`，2 项通过。
  - 真实全量地图 benchmark：`4561` territories、`18835` entities、`240` civilianJobs、`0` missions，`avgMs=20`、`p50Ms=22`、`p95Ms=28`、`maxMs=29`。
  - `npm run lint`
  - `npm run build`
  - `BASE_URL=http://127.0.0.1:5183/silicon-hegemony npm run playwright:military-perf`，`pressedMs=147`、`switchLongest=125ms`、`dragMs=3157`、`dragP95Gap=50ms`、`boundaryVertices=36560/182798`
  - `BASE_URL=http://127.0.0.1:5183/silicon-hegemony npm run playwright:world-lod`
  - `BASE_URL=http://127.0.0.1:5183/silicon-hegemony npm run playwright:smoke`，`Canvas count: 1`
- 当前边界：
  - active Mission 或 legacy job 到期仍可能触发重克隆和地块派生刷新；长期仍建议 worker 化或 tick 分片。
  - 无变化 tick 会安全共享只读子树，渲染层仍必须遵守不可变状态约定。

## 2026-06-02 active Mission tick 选择性克隆与索引降载

- Original prompt: 继续优化地图。
- 关联需求：
  - `docs/requirements/2026-05-04-react-ui-three-render-performance-plan.md`
- 关联任务：
  - `tasks/done/2026-05-04-realtime-performance-p0-render-state-split.md`
  - `tasks/done/2026-06-02-threejs-map-runtime-rewrite-and-lod.md`
- 新诊断：
  - 日常 tick 已降到 `avgMs=20` 后，active MOVE Mission 仍会让全量地图 tick 回到 `avgMs=219`、`p95Ms=235`。
  - 根因是 active Mission tick 过早克隆全部军事实体索引、occupation 和 territories，且非战斗 MOVE 运行中也会每 tick 重建实体索引。
- 已完成实现：
  - `RealtimeSimulationEngine` active Mission tick 只克隆 Mission 分配实体、metadata 目标实体、目标地块实体，以及 source/target occupation 记录。
  - MOVE 等非地块结算中的 Mission 不再克隆全部 `territories`；只有任务完成或会改地块状态时才进入重路径。
  - `advanceTotalWarSandboxMissions()` 增加 reindex 判定：ASSAULT 保守重索引，PREPARING 和未完成的非战斗 Mission 不重建索引，完成时再按需重建。
  - 测试覆盖无关实体引用共享、MOVE 运行中索引保持、完成后索引重建。
- 验证通过：
  - `npm test -- tests/game/realtimeSimulationEngine.test.js tests/game/totalWarSandboxMissionSystem.test.js`，41 项通过。
  - `npm test -- tests/services/gameLoopController.test.js`，2 项通过。
  - 真实全量地图 active MOVE benchmark：`4561` territories、约 `18753` entities、1 个 running Mission，修复前 `avgMs=219`、`p95Ms=235`、`maxMs=262`，修复后 `avgMs=26`、`p95Ms=33`、`maxMs=34`。
  - `npm run lint`
  - `npm run build`
  - `BASE_URL=http://127.0.0.1:5183/silicon-hegemony npm run playwright:military-perf`，`pressedMs=129`、`switchLongest=99ms`、`dragMs=3096`、`dragP95Gap=50ms`、`boundaryVertices=36560/182798`
  - `BASE_URL=http://127.0.0.1:5183/silicon-hegemony npm run playwright:world-lod`
  - `BASE_URL=http://127.0.0.1:5183/silicon-hegemony npm run playwright:smoke`，`Canvas count: 1`
- 当前边界：
  - ASSAULT、legacy job 到期和 Mission 完成结算仍可能走重路径；这部分需要后续按战斗/施工/占领结算阶段继续分片。

## 2026-06-02 renderer.info 地图诊断指标

- Original prompt: 继续优化地图。
- 关联需求：
  - `docs/requirements/2026-05-04-react-ui-three-render-performance-plan.md`
- 关联任务：
  - `tasks/done/2026-06-02-threejs-map-runtime-rewrite-and-lod.md`
- 已完成实现：
  - `GpuGlobeMap` 在 Canvas 内采样 Three.js `gl.info`，记录 draw calls、triangles、lines、points、geometries、textures 和 programs。
  - FPS 性能浮层新增 `Draw/面数` 与 `GPU资源`，保持默认关闭。
  - `render_map_to_text` 新增 `rendererInfo` 聚合对象和 `rendererDrawCalls`、`rendererTriangles` 等扁平字段。
  - `playwright:military-perf` 增加 renderer info 字段和浮层文案断言。
- 验证通过：
  - `npm run lint`
  - `npm run build`
  - `BASE_URL=http://127.0.0.1:5183/silicon-hegemony npm run playwright:military-perf`，`pressedMs=131`、`switchLongest=108ms`、`dragMs=2867`、`dragP95Gap=67ms`、`rendererDrawCalls=3`、`rendererTriangles=24192`
  - `BASE_URL=http://127.0.0.1:5183/silicon-hegemony npm run playwright:world-lod`
  - `BASE_URL=http://127.0.0.1:5183/silicon-hegemony npm run playwright:smoke`
  - in-app Browser 打开 5183 页面，欢迎页可见，console 无 warning/error。
- 当前边界：
  - 这轮是诊断能力补强，不是完整 runtime 重写；后续还需要分图层 draw call、instance count 和 worker / imperative runtime A/B。

## 2026-06-02 WORLD 远景政治纹理 atlas

- Original prompt: 继续优化地图。
- 关联需求：
  - `docs/requirements/2026-05-04-react-ui-three-render-performance-plan.md`
- 关联任务：
  - `tasks/done/2026-06-02-threejs-map-runtime-rewrite-and-lod.md`
- 已完成实现：
  - WORLD 远景球体使用 `512x256` polygon canvas atlas 表达 `4561` 个地块势力色块，不再是纯单色底球。
  - atlas 优先绘制行政 polygon 轮廓，缺失 polygon 的地块再回退到 centroid 色点。
  - atlas 复用 `resolveTerritoryColor()`，跟随 mapMode、势力颜色和选中地块变化。
  - dense fill mesh 仍保持关闭，默认远景不回到百万级行政填充三角形。
  - `render_map_to_text` 输出 `rendersWorldOverviewTexture`、`worldOverviewTextureStrategy`、`worldOverviewTexturePolygonTerritoryCount`、`worldOverviewTextureCentroidTerritoryCount` 和 `worldOverviewTextureSize`。
  - `playwright:military-perf` 增加 WORLD 远景纹理断言。
- 验证通过：
  - `npm run lint`
  - `BASE_URL=http://127.0.0.1:5183/silicon-hegemony npm run playwright:military-perf`，`dragP95Gap=67ms`、`worldTexture=512x256/4561`、`rendererDrawCalls=3`、`rendererTriangles=24192`
  - `BASE_URL=http://127.0.0.1:5183/silicon-hegemony npm run playwright:world-lod`
  - `BASE_URL=http://127.0.0.1:5183/silicon-hegemony npm run playwright:smoke`
  - `npm run build`
  - 重启 dev server 后 5183 页面返回 200。
- 当前边界：
  - 当前 atlas 是低分辨率离屏政治纹理，不是精确高缩放行政面；下一步可升级为地形纹理、国家/视域分块 atlas 或抗锯齿边界。

## 2026-06-06 现代战略导弹与玩家沙盒投放

- Original prompt: 用户希望参考“先发制人”的导弹玩法加入当前游戏，同时确认玩家不仅能像 WorldBox 一样投放各种单位，也可以直接参与游戏操作。
- 关联需求：
  - `docs/requirements/2026-06-06-modern-strategic-missile-and-player-sandbox-tools.md`
- 关联任务：
  - `tasks/in-progress/2026-06-06-modern-strategic-missile-and-player-sandbox-tools.md`
- 已完成实现：
  - 新增 `src/game/strategicWeaponCatalog.js`，集中定义巡航导弹、战区弹道导弹、战略洲际导弹和 EMP 载荷的 profile。
  - Total War Sandbox schema 新增移动导弹发射车、导弹井、防空阵地、`STRATEGIC_STRIKE` Mission、`STRIKE` command intent，以及导弹发射/拦截/命中 combat event。
  - 开局实体生成会在首都、高军工或高防御地块生成导弹/防空代表实体。
  - `STRATEGIC_STRIKE` 可跨非相邻地块打击目标，按防空阵地计算拦截概率，并写入 battle report。
  - 玩家 action 新增 `DEPLOY_ENTITY`：直接在目标地块投放玩家势力实体，不依赖 AI 或工程单位。
  - 玩家 action 新增 `STRATEGIC_STRIKE`：从玩家面板转为 `STRIKE` command intent 创建 Mission。
  - 玩家操作面板新增投放实体和战略打击表单，并补齐中英文动作、实体、武器文本。
  - AI prompt 将 `STRIKE` 放入 experimental；本地规则只把移动导弹发射车视为普通战斗实体，不自动发战略打击。
  - Three.js descriptor 支持新建筑码和导弹 combat effect。
- 验证通过：
  - `npm test -- tests/game/strategicWeaponCatalog.test.js tests/game/totalWarSandboxSchema.test.js tests/game/playerCommandIntentAdapter.test.js tests/game/aiCommandIntentAdapter.test.js tests/game/actionValidation.test.js tests/game/totalWarSandboxMissionSystem.test.js tests/game/realtimeSimulationEngine.test.js tests/game/promptGenerator.test.js tests/three/totalWarSandboxDescriptors.test.js`，82 项通过。
- 当前边界：
  - `DEPLOY_ENTITY` 第一版通过操作面板选择地块，不是地图右键精确落点。
  - `STRATEGIC_STRIKE` 第一版是完成时结算，不是逐帧弹道物理。
  - `STRIKE` 暂不进入 AI preferred，避免防御和预警系统成熟前 AI 过度使用远程打击。

## 2026-06-06 现代世界沙盒大战略融合顶层设计

- Original prompt: 用户希望把现代 WorldBox、战略导弹玩法、项目自身特色，以及群星/钢铁雄心/文明式科技树和经济系统融合在一起，并要求详细编写 GDD、需求文档和大父任务文档。
- 关联 GDD：
  - `docs/gdd/2026-06-06-grand-fusion-sandbox-strategy-gdd.md`
- 关联需求：
  - `docs/requirements/2026-06-06-grand-fusion-sandbox-strategy-requirements.md`
- 关联任务：
  - `tasks/in-progress/2026-06-06-grand-fusion-sandbox-strategy-parent.md`
- 已完成设计：
  - 明确融合后的一句话定义：现代地球自演化沙盒，玩家可投放/干预，也可像国家指挥官一样经营科技、经济、军队、导弹、赛博和外交。
  - 建立设计支柱：现代世界自驱动、玩家双身份、实体优先、经济后勤是真相、科技改变玩法动词、战略威慑有反制、可解释和分层性能。
  - 写入融合矩阵：吸收 WorldBox 的自演化与工具投放、战略导弹游戏的威慑和拦截、大战略游戏的科技/经济/生产/外交长期规划，以及本项目的 AI/赛博/算力/GPU Globe 特色。
  - 设计经济资源、生产线、科技域、研发公式、战略升级等级、AI 三层开关、UI 信息架构和首个垂直切片。
  - 需求文档拆出 FR-001 到 FR-011，覆盖世界自演化、AI 开关、沙盒工具、玩家直接指挥、经济、科技树、现代战争、战略武器、外交、UI 和测试。
  - 父任务按 P0-P9 拆分：经济资源核心、科技树核心、生产线与后勤、地图沙盒工具、战略武器增强、本地规则大战略、外交战争目标、UI 信息架构和 30 分钟可玩性验收。
- 当前边界：
  - 这轮是顶层设计和任务治理，没有改动运行时代码。
  - 下一步建议从 P1 经济资源核心开始，先做资源目录、库存、economy tick、短缺事件和地块详情摘要。

## 2026-06-06 P1 现代经济资源核心第一刀

- Original prompt: 继续推进“现代 WorldBox + 先发制人 + Silicon Hegemony 特性 + 群星/钢铁雄心/文明式科技树/经济系统”的融合项目进度。
- 关联 GDD：
  - `docs/gdd/2026-06-06-grand-fusion-sandbox-strategy-gdd.md`
- 关联需求：
  - `docs/requirements/2026-06-06-grand-fusion-sandbox-strategy-requirements.md`
- 关联任务：
  - `tasks/in-progress/2026-06-06-grand-fusion-sandbox-strategy-parent.md`
  - `tasks/done/2026-06-06-modern-economy-resource-core.md`
- 已完成实现：
  - 新增 `src/game/economyResourceCatalog.js`，定义食物、电力、燃料、工业材料、弹药、医疗品、芯片和算力，并支持旧 `materials` 迁移。
  - 新增 `src/game/economyResourceSystem.js`，实现 settlement/faction 经济摘要、生产、消费、库存、短缺和 recent economy events。
  - `totalWarSandbox` 空状态、normalize、开局 settlement storage 和实时引擎 economy tick 接入现代资源。
  - 城市 civilian job 的材料消耗迁移为 `industrial_materials`。
  - 资源短缺会转为 `worldEvents` 的 `economy` 事件。
  - 地图地块详情展示现代资源库存和短缺提示，`render_game_to_text()` 暴露 `economySummary`。
  - 地图 render signature 纳入 settlement storage 和 economy shortage，资源变化会触发地图视图更新。
- 验证通过：
  - `npm test -- tests/game/economyResourceCatalog.test.js tests/game/economyResourceSystem.test.js tests/game/totalWarSandboxSchema.test.js tests/game/totalWarSandboxCivilianSystem.test.js tests/game/realtimeSimulationEngine.test.js tests/store/renderSnapshotSelectors.test.js`，56 项通过。
  - `npm test -- tests/game/economyResourceCatalog.test.js tests/game/economyResourceSystem.test.js`，5 项通过。
  - `npm run lint`
  - `npm run build`
  - 浏览器默认本地开局：canvas 数 1，`render_game_to_text()` 包含 `economySummary`，第一个经济 tick 后 `settlementCount=19`、`factionCount=2`。
  - `BASE_URL=http://127.0.0.1:5183/silicon-hegemony npm run playwright:smoke`
- 当前边界：
  - 经济资源已经成为运行时事实，但还没有反向影响 Mission 效率、生产线调整、导弹库存和本地规则 planner。
  - 默认 OpenAI-Compatible 代理在本机 smoke 中返回 502；页面仍继续运行，本切片已验证不依赖 LLM。
  - 下一步建议做 P1.2 生产线调整 UI，或切到 P2 科技树核心。

## 2026-06-06 P2 科技树核心第一刀

- Original prompt: 继续推进“现代 WorldBox + 先发制人 + Silicon Hegemony 特性 + 群星/钢铁雄心/文明式科技树/经济系统”的融合项目进度。
- 关联 GDD：
  - `docs/gdd/2026-06-06-grand-fusion-sandbox-strategy-gdd.md`
- 关联需求：
  - `docs/requirements/2026-06-06-grand-fusion-sandbox-strategy-requirements.md`
- 关联任务：
  - `tasks/in-progress/2026-06-06-grand-fusion-sandbox-strategy-parent.md`
  - `tasks/done/2026-06-06-technology-tree-core.md`
- 已完成实现：
  - 新增 `src/game/technologyCatalog.js`，定义 7 个科技域和 11 个现代科技节点。
  - 新增 `src/game/technologySystem.js`，支持 faction technology state、可研究/锁定/完成判定、当前研究、research tick、completion event 和 modifier/unlock 聚合。
  - 初始 faction 挂载 `technology`，旧 `techLevel/doctrine/attack_bonus` 保留兼容。
  - 新增玩家动作 `RESEARCH_TECHNOLOGY`，0 AP、短时完成，作用是选择当前研究项目。
  - 实时引擎新增 `researchTickMs`，科技完成后生成 `technology` world event。
  - 玩家指挥面板新增“研究科技”，下拉展示可研究、前置未满足、研究中、已完成状态。
  - `render_game_to_text()` 暴露 `technologySummary`。
  - AI prompt 暴露 `technology.availableTechnologyIds/currentResearch/completedTechnologyIds`，action catalog 支持 `RESEARCH_TECHNOLOGY`。
  - 本地规则 planner 已读取 completed technology 作为建设评分 modifier。
- 验证通过：
  - `npm test -- tests/game/promptGenerator.test.js tests/game/localCommandPlanner.test.js tests/game/actionValidation.test.js tests/game/technologyCatalog.test.js tests/game/technologySystem.test.js tests/game/realtimeSimulationEngine.test.js tests/store/playerActionPanelSelectors.test.js`，55 项通过。
  - `npm test -- tests/game/technologySystem.test.js tests/game/realtimeSimulationEngine.test.js tests/store/playerActionPanelSelectors.test.js`，41 项通过。
  - `npm run lint`
  - `npm run build`
  - `BASE_URL=http://127.0.0.1:5183/silicon-hegemony npm run playwright:smoke`
  - 浏览器手动 smoke：指挥 tab 可见“研究科技”，下拉显示 T1 可研究与 T2 前置未满足；玩家提交 `ai_command_assist` 后 `technologySummary.researchingCount=1`。
  - 同一局中 AI 通过 prompt/准入控制提交 `RESEARCH_TECHNOLOGY` 并完成 `smart_grid`，生成 `technology` world event。
- 当前边界：
  - 当前 UI 是指挥面板内的第一版研究选择，不是完整科技树画布。
  - 科技 modifier 已有最小收益，但还没有全面接入经济生产线、Mission 效率、防空网络、导弹库存和外交系统。
  - 下一步建议做 P2.2 科技树视图，或 P1.2/P3 生产线与后勤，把经济和科技真正反向约束战争。

## 2026-06-06 P3 生产线与后勤核心第一刀

- Original prompt: 继续推进“现代 WorldBox + 先发制人 + Silicon Hegemony 特性 + 群星/钢铁雄心/文明式科技树/经济系统”的融合项目进度。
- 关联 GDD：
  - `docs/gdd/2026-06-06-grand-fusion-sandbox-strategy-gdd.md`
- 关联需求：
  - `docs/requirements/2026-06-06-grand-fusion-sandbox-strategy-requirements.md`
- 关联任务：
  - `tasks/in-progress/2026-06-06-grand-fusion-sandbox-strategy-parent.md`
  - `tasks/done/2026-06-06-production-lines-logistics-core.md`
- 已完成实现：
  - 新增 `src/game/productionLineCatalog.js`，定义食品加工、电网、燃料炼制、材料工厂、弹药工坊、医疗补给、芯片产线和数据中心。
  - 新增 `src/game/productionLineSystem.js`，从 settlement industry、territory 工厂、补给仓、服务器节点和首都加成派生生产线槽位。
  - 生产线根据输入库存计算效率，输入不足会形成 line bottlenecks 和 bottlenecksByResource。
  - economy tick 改为使用生产线产出，并把生产线输入需求纳入资源消费。
  - settlement/faction/economy summary 暴露生产线数量、槽位和瓶颈；`render_game_to_text().economySummary` 可读取。
  - 科技 modifier 已接入部分生产线效率和基础资源需求：电力、芯片、算力、弹药、燃料、医疗品。
  - 地图地块详情新增生产线摘要，显示槽位和效率，瓶颈以 warning tone 呈现。
  - GDD、需求和大父任务已同步 P3 第一刀状态。
- 验证通过：
  - `npm test -- tests/game/productionLineSystem.test.js tests/game/economyResourceSystem.test.js tests/game/technologySystem.test.js tests/game/realtimeSimulationEngine.test.js tests/store/renderSnapshotSelectors.test.js`，47 项通过。
  - `npm test`，255 项通过。
  - `npm run lint`
  - `npm run build`
  - `BASE_URL=http://127.0.0.1:5183/silicon-hegemony npm run playwright:smoke`
  - 浏览器默认本地局：`gameStatus=realtime_running`、`canvasCount=1`、`economySummary.productionLineCount=141`、`productionLineSlots=133.56`、`productionLineBottleneckCount=0`。
- 当前边界：
  - 当前是城市级自动派生产线，还不是玩家可调整生产线 UI。
  - Mission 效率尚未读取弹药、燃料、电力短缺。
  - 导弹库存、生产成本和防空电力/算力约束仍未接入。
  - 下一步建议做 P3.2 生产线调整 UI 与 economy event，或 P3.4 把弹药/燃料/电力短缺接入 Mission 效率。

## 2026-06-06 地图 Runtime V2 彻底重做方案

- Original prompt: 用户要求把整个地图彻底作废重做，并寻找最好的技术方案。
- 关联决策：
  - `docs/decisions/2026-06-06-map-runtime-v2-technical-choice.md`
- 关联需求：
  - `docs/requirements/2026-06-06-map-runtime-v2-rebuild.md`
- 关联任务：
  - `tasks/done/2026-06-06-map-runtime-v2-rebuild.md`
  - `tasks/done/2026-06-02-threejs-map-runtime-rewrite-and-lod.md`
- 已确定技术路线：
  - 旧 `GpuGlobeMap.jsx` 不再作为长期地图架构扩展，只保留 legacy stopgap。
  - 新地图采用 `React HUD shell + imperative Three.js runtime + texture/tile world map + local detail chunks + instanced gameplay layers`。
  - 不把 MapLibre/Deck.gl 当核心 runtime，不直接切 raw WebGPU；它们的 tile、buffer、picking 思路可借鉴。
  - WORLD 模式任何缩放都不得恢复全球 dense fill 或全球 high boundary；高缩放细节必须走局部 chunk。
- 已完成止血实现：
  - 新增 `scripts/playwright-map-high-zoom-probe.mjs` 和 `npm run playwright:map-high-zoom`。
  - WORLD 高缩放禁止恢复全球 dense fill。
  - WORLD 高缩放 boundary LOD 封顶到 `low`。
  - 旧 LOD 任务已同步为 legacy stopgap。
- 关键性能证据：
  - 修复前高缩放：`rendersFillMesh=true`、`rendererTriangles=2,592,532`、`boundaryLodKey=high`、`boundaryVertexCount=1,065,340`、拖动 p95 `167ms`。
  - 止血后高缩放：`rendersFillMesh=false`、`rendererTriangles=24,192`、`boundaryLodKey=low`、`boundaryVertexCount=182,798`、拖动 p95 `50-67ms`。
- 当前边界：
  - 这轮不是最终地图 V2，只是把旧地图的高缩放致命路径关掉并完成技术方案落地。
  - 下一步进入 Phase 1：`WorldMapRuntime` + `MapRuntimeBridge` + `NEXT_PUBLIC_MAP_RUNTIME=v2`，先做可切换的最小 plain Three.js runtime。

## 2026-06-06 地图 Runtime V2 Phase 1 最小可运行切片

- Original prompt: 继续推进“持续完善游戏”，沿用上一轮“地图彻底作废重做”的 V2 技术路线。
- 关联任务：
  - `tasks/done/2026-06-06-map-runtime-v2-rebuild.md`
- 已完成实现：
  - 新增 `src/map-v2/WorldMapRuntime.js`，用 plain Three.js 直接管理 renderer、scene、camera、globe group、pointer input 和 debug hook。
  - 新增 `src/components/MapRuntimeBridge.jsx`，负责 React 生命周期、Redux 选中地块、地图模式、hover/click 事件和 V2 缩放按钮。
  - `GameMap` 支持 runtime feature flag：`NEXT_PUBLIC_MAP_RUNTIME=v2`、`?mapRuntime=v2`、`SILICON_HEGEMONY_MAP_RUNTIME=v2`。
  - `TerritoryGeometryContext` 新增 outline-only 请求入口，V2 不再为了 low boundary 拉取 dense fill render cache。
  - V2 渲染 globe body、512x256 政治 atlas、low boundary 和 4561 个 center points。
  - V2 暴露 `window.render_map_v2_to_text()`，并临时兼容 `window.render_map_to_text()`。
  - V2 拖动 reduced LOD 期间隐藏 boundary 和 center points，只保留 globe texture，并设置 `__siliconHegemonyMapInteractionActive`。
  - 新增 `scripts/playwright-map-v2-smoke.mjs` 和 `npm run playwright:map-v2`。
  - `scripts/playwright-map-high-zoom-probe.mjs` 支持 `MAP_RUNTIME=v2` 断言。
- 验证结果：
  - `npm run lint` 通过。
  - `npm run build` 通过。
  - `BASE_URL=http://127.0.0.1:5183/silicon-hegemony npm run playwright:map-v2` 通过。
  - V2 normal high zoom：`rendererDrawCalls=3`、`rendererTriangles=9,024`、`rendererLines=91,399`、`rendererPoints=4,561`。
  - V2 drag reduced LOD：`rendererDrawCalls=1`、`rendererTriangles=9,024`、`rendererLines=0`、`rendererPoints=0`、p95 `50ms`。
  - `BASE_URL=http://127.0.0.1:5183/silicon-hegemony npm run playwright:map-high-zoom` 通过，legacy 路径仍可用。
  - `BASE_URL=http://127.0.0.1:5183/silicon-hegemony npm run playwright:world-lod` 通过。
  - `BASE_URL=http://127.0.0.1:5183/silicon-hegemony npm run playwright:military-perf` 通过，本次 drag p95 `67ms`。
- 当前边界：
  - V2 仍是 feature flag 切片，默认地图仍是 legacy。
  - V2 还没有导弹轨迹、实体 instancing、mission trails、local detail chunk、pinch zoom 和 V2 版地图模式完整图例。
  - V2 拖动已降到 1 draw call，但 p95 仍约 `50ms`，下一步要继续从模拟 tick、事件派发、边界纹理化或连续渲染节流方向压到目标 `<=40ms`。

## 2026-06-06 地图 Runtime V2 实体层第一刀

- Original prompt: 继续推进“持续完善游戏”，让 V2 地图从底图 skeleton 继续承接现代战争沙盒表现层。
- 关联任务：
  - `tasks/done/2026-06-06-map-runtime-v2-rebuild.md`
- 已完成实现：
  - `WorldMapRuntime` 引入 `buildTotalWarSandboxDescriptors()`，从权威 `totalWarSandbox` 派生实体表现数据。
  - V2 新增批量 Total War entity layer，使用单个 `THREE.Points` 渲染单位、载具和建筑。
  - V2 debug hook 新增 `rendersTotalWarEntities` 和 `totalWarEntityCount`。
  - reduced LOD 拖动期间隐藏 boundary、center points 和 Total War entity layer，只保留 globe texture。
  - `playwright:map-v2` 断言 normal LOD 必须显示实体层，drag reduced LOD 必须隐藏实体层。
- 验证结果：
  - `npm run lint` 通过。
  - `npm run build` 通过。
  - `BASE_URL=http://127.0.0.1:5185/silicon-hegemony npm run playwright:map-v2` 通过。
    - V2 normal high zoom：`rendererDrawCalls=4`、`rendererTriangles=9,024`、`rendererLines=91,399`、`rendererPoints=23,342`、`totalWarEntityCount=18,781`。
    - V2 drag reduced LOD：`rendererDrawCalls=1`、`rendererTriangles=9,024`、`rendererLines=0`、`rendererPoints=0`，p95 `67ms`。
  - `BASE_URL=http://127.0.0.1:5185/silicon-hegemony npm run playwright:map-high-zoom` 通过，legacy 默认路径仍可运行。
- 当前边界：
  - V2 实体层现在是批量点表现，不是最终像素 glyph shader。
  - 本轮没有迁移 mission trail、missile trajectory 和 combat effect。
  - V2 渲染负载已低于 legacy，但本机 p95 仍在 `50-67ms` 波动，后续需要继续压模拟/事件调度和地图输入链路。

## 2026-06-06 地图 Runtime V2 Mission 行军尾迹第一刀

- Original prompt: 继续推进“把整个地图彻底作废重做”，优先让 V2 地图承接旧地图 gameplay layer。
- 关联任务：
  - `tasks/done/2026-06-06-map-runtime-v2-rebuild.md`
- 已完成实现：
  - `WorldMapRuntime` 复用 `buildTotalWarSandboxDescriptors()` 生成 Mission 行军 descriptor，不再单独重复扫描 sandbox state。
  - V2 新增单个 `THREE.LineSegments` Mission trail buffer layer，批量渲染 Mission 出发点 -> 当前点 -> 目标点。
  - V2 reduced LOD 拖动期间隐藏 Mission trail 和 entity layer，只保留 globe texture。
  - V2 debug hook 新增 `totalWarEntityGlyphs` legacy smoke 摘要、`totalWarMarchTrailCount`、`rendersTotalWarMarchTrails` 和 `totalWarMarchTrailStyle=line-segment-buffer`。
  - `scripts/playwright-assault-smoke.mjs` 支持 `MAP_RUNTIME=v2`，并按 runtime 区分 legacy `ribbon-arrow` 与 V2 `line-segment-buffer`。
  - 新增 `tests/map-v2/worldMapRuntime.test.js`，覆盖 V2 行军线 buffer 和 glyph 摘要契约。
- 当前验证：
  - `npm test -- tests/map-v2/worldMapRuntime.test.js tests/three/totalWarSandboxDescriptors.test.js` 通过，8 项通过。
  - `npm run lint` 通过。
  - `npm run build` 通过。
  - `BASE_URL=http://127.0.0.1:5186/silicon-hegemony npm run playwright:map-v2` 通过；V2 high zoom normal `drawCalls=4`、`triangles=9,024`、`points=23,264`，drag reduced LOD `drawCalls=1`、`lines=0`、`points=0`，本次 p95 `67ms`。
  - `MAP_RUNTIME=v2 ASSAULT_SMOKE_SCREENSHOT_PATH=.codex/total-war-v2-march-line.png BASE_URL=http://127.0.0.1:5186/silicon-hegemony npm run playwright:assault` 通过；玩家提交 ASSAULT 后 V2 暴露 moving entity 与 Mission 行军尾迹。
  - in-app Browser 打开 `http://127.0.0.1:5186/silicon-hegemony?mapRuntime=v2` 成功，开始界面无 console warning/error；完整 gameplay path 以独立 Playwright smoke 为准。
- 当前边界：
  - V2 行军线第一版是性能优先的线段 buffer，不是最终像素风路线，也没有恢复 legacy 宽带箭头可读性。
  - missile trajectory、combat effect、local detail chunk 和默认切换仍待后续阶段推进。

## 2026-06-06 并行 subagent 加速推进

- Original prompt: 用户要求继续完善游戏、加速推进项目进度，并分配任务给 subagent，每个 agent 使用 `5.5 xh`。
- 已启动并完成的 subagent：
  - Boyle `019e9d29-4263-7f90-b2da-ecae77ac658d`：Map Runtime V2 combat effect layer 第一刀。
  - Heisenberg `019e9d29-5e70-7963-9123-05a3843f4cb1`：V2 smoke scripts 扩展。
  - Einstein `019e9d29-72a7-7511-869d-87c53c34f672`：全局像素风美术第一刀。
  - Nash `019e9d29-9255-7a23-abce-a9b9afdb2d69`：只读整理 1-2 天最高杠杆任务包。
- 任务治理：
  - 新增 `tasks/done/2026-06-06-map-sandbox-tools.md`。
  - 新增 `tasks/in-progress/2026-06-06-local-grand-strategy-planner.md`。
  - 新增 `tasks/in-progress/2026-06-06-diplomacy-war-goals.md`。
  - 新增 `tasks/in-progress/2026-06-06-ui-information-architecture.md`。
  - 新增 P9 可玩性验收任务（原在待办，现见 `tasks/done/2026-06-06-playability-30-minute-acceptance.md`，未验收）。
  - 新增 `tasks/done/2026-06-06-pixel-art-style-pass.md`。
  - 更新 `tasks/in-progress/2026-06-06-grand-fusion-sandbox-strategy-parent.md`，记录 agent ownership、并行结果和验证。
- V2 地图推进：
  - `WorldMapRuntime` 新增 combat effect `LineSegments` + `Points` 批量层，读取 `combatEffectDescriptors`。
  - V2 debug hook 新增 `totalWarCombatEffectCount`、`totalWarCombatEffectLineCount`、`totalWarCombatEffectPointCount` 和 `totalWarCombatEffectStyle=line-point-buffer`。
  - reduced LOD 拖动期间隐藏 entity、march trail、combat effect 和 boundary 高成本层。
  - `playwright:map`、`playwright:world-lod`、`playwright:military-perf` 均支持 `MAP_RUNTIME=v2` 分支断言。
- 像素风推进：
  - `styles/globals.css` 新增像素风视觉 token、硬边/无圆角 MUI 覆盖、pixelated canvas/img、HUD/按钮/面板/日志高对比像素边框和移动端 HUD 收束。
  - `EventLogPanel` 增加日志 className，方便全局 CSS 控制。
- 主线程集成验证：
  - `node --check scripts/playwright-world-globe-lod-smoke.mjs; node --check scripts/playwright-military-performance-smoke.mjs; node --check scripts/playwright-map-visual-smoke.mjs; node --check scripts/playwright-assault-smoke.mjs` 通过。
  - `npm test -- tests/map-v2/worldMapRuntime.test.js tests/three/totalWarSandboxDescriptors.test.js` 通过，10 项通过。
  - `npm run lint` 通过。
  - `npm run build` 通过。
  - `npm test` 通过，260 项通过。
  - `BASE_URL=http://127.0.0.1:5187/silicon-hegemony npm run playwright:map-v2` 通过，V2 high zoom drag p95 `50ms`。
  - `MAP_RUNTIME=v2 ASSAULT_SMOKE_SCREENSHOT_PATH=.codex/total-war-v2-combat-effect.png BASE_URL=http://127.0.0.1:5187/silicon-hegemony npm run playwright:assault` 通过。
  - `MAP_RUNTIME=v2 BASE_URL=http://127.0.0.1:5187/silicon-hegemony npm run playwright:world-lod` 通过。
  - `MAP_RUNTIME=v2 BASE_URL=http://127.0.0.1:5187/silicon-hegemony npm run playwright:military-perf` 通过，`pressedMs=361`、`switchLongest=272ms`、`dragP95Gap=50ms`。
  - `MAP_RUNTIME=v2 BASE_URL=http://127.0.0.1:5187/silicon-hegemony npm run playwright:map` 通过。
  - `BASE_URL=http://127.0.0.1:5187/silicon-hegemony npm run playwright:world-lod` 通过 legacy 默认路径。
- 当前边界：
  - V2 combat effect 是轻量 buffer 表现，还不是最终 shader、淡出动画或像素爆闪。
  - 像素风第一刀主要是全局 UI token 和硬边 HUD，还没有完成地图图标、单位 sprite、地块纹理和导弹 VFX 像素资产化。
  - Nash 建议下一步优先做 P3.4-P3.6：弹药、燃料、电力短缺影响 Mission 效率、移动、进攻和防空。

## 2026-06-08 地图 Runtime V3 彻底作废重做第一刀

- Original prompt: 用户要求“把整个地图彻底作废重做，寻找最好的技术方案”，并指出当前地图放大后仍卡顿。
- 关联文档：
  - `docs/decisions/2026-06-08-map-runtime-v3-total-rebuild-technical-choice.md`
  - `docs/requirements/2026-06-08-map-runtime-v3-total-rebuild.md`
  - `tasks/done/2026-06-08-map-runtime-v3-total-rebuild-parent.md`
  - `tasks/done/2026-06-08-map-v3-runtime-skeleton.md`
- 技术结论：
  - V2 只作为迁移期对照，不再作为长期主线继续扩展。
  - V3 采用 `React HUD shell + plain Three.js imperative runtime + pixel strategic plane + local detail chunks + instanced gameplay layers`。
  - 不采用 MapLibre/deck.gl 作为主 runtime；deck.gl 的 binary attributes、减少 data changes、关闭无用 picking 原则只作为借鉴。
  - WebGPU 保留为后续实验分支，不作为当前默认。
- 已完成实现：
  - 新增 `src/map-v3/WorldMapV3Runtime.js`，使用 OrthographicCamera、2:1 pixel strategic plane、`512x256` pixel atlas、nearest filtering、grid buffer、territory point buffer、Total War entity point buffer。
  - 新增 `src/components/MapRuntimeV3Bridge.jsx`，提供 V3 mount/dispose、selection dispatch、sandbox tool draft、zoom/reset 控件和 debug pill。
  - `GameMap.jsx` 支持 `?mapRuntime=v3`、`NEXT_PUBLIC_MAP_RUNTIME=v3` 和 localStorage `SILICON_HEGEMONY_MAP_RUNTIME=v3`。
  - 新增 `tests/map-v3/worldMapV3Runtime.test.js`。
  - 新增 `scripts/playwright-map-v3-smoke.mjs` 和 `npm run playwright:map-v3`。
  - `scripts/playwright-map-high-zoom-probe.mjs` 增加 V3 断言：不渲染全球 polygon mesh、high zoom triangles <= 20k、拖动期间进入 reduced LOD。
- 验证结果：
  - `node --check src/map-v3/WorldMapV3Runtime.js` 通过。
  - `node --check scripts/playwright-map-high-zoom-probe.mjs; node --check scripts/playwright-map-v3-smoke.mjs` 通过。
  - `npm test -- tests/map-v3/worldMapV3Runtime.test.js` 通过，3 项通过。
  - `npm run lint` 通过。
  - `npm run build` 通过。
  - `npm test -- tests/map-v3/worldMapV3Runtime.test.js tests/map-v2/worldMapRuntime.test.js tests/three/totalWarSandboxDescriptors.test.js` 通过，13 项通过。
  - `BASE_URL=http://127.0.0.1:5188/silicon-hegemony npm run playwright:map-v3` 通过。
    - V3 high zoom normal：`zoomPercent=98`、`rendererDrawCalls=4`、`rendererTriangles=2`、`rendererPoints=23276`、`rendersGlobalPolygonMesh=false`。
    - V3 drag reduced：`rendererDrawCalls=1`、`rendererTriangles=2`、`rendererPoints=0`、p95 RAF gap `33ms`。
    - 缩放灵敏度：`zoomPercent=2` 时 `dragSensitivity=0.983`，`zoomPercent=98` 时 `dragSensitivity=0.177`。
- 并行 agent 状态：
  - 本轮尝试把 Banach/Hypatia/Plato/Hume 改派到 V3 审计，但四个 subagent 均因 workspace credits 耗尽报错；本轮改由主线程完成 V3 决策、骨架和验证。
- 当前边界：
  - V3 目前是最小技术骨架，仍未实现 local detail chunk、真实像素地块纹理、单位 glyph atlas、导弹轨迹、雷达/防空覆盖、combat effect 和最终拾取服务。
  - 默认 runtime 暂未切 V3，仍通过 `mapRuntime=v3` feature flag 验证。

## 2026-06-08 地图 Runtime V3 玩法层 descriptor 对齐

- Original prompt: 持续完善游戏、加速推进项目进度；上一轮已经完成 V3 地图重做第一刀，本轮继续把 V3 从技术骨架推进到真实玩法地图。
- 关联任务：
  - `tasks/done/2026-06-08-map-runtime-v3-total-rebuild-parent.md`
  - `tasks/done/2026-06-08-map-v3-runtime-skeleton.md`
- Subagent：
  - Heisenberg `019ea6a2-e9fa-7393-9537-78ee6b31effa` 使用 `gpt-5.5` + `xhigh` 完成只读审计，指出 V3 route/effect/missile 应消费 `buildTotalWarSandboxDescriptors()`，避免 raw combat event 字段分叉。本轮已采纳。
- 已完成实现：
  - `WorldMapV3Runtime` 接入 `buildTotalWarSandboxDescriptors()`，生成 `totalWarDescriptors` 后再更新 V3 route/effect layer。
  - V3 route builder 优先消费 `marchTrailDescriptors`，raw mission 路线只作为 fallback。
  - V3 strategic missile arc 从 `missionDescriptors` 中 active `STRATEGIC_STRIKE` 生成 5 点/4 段像素平面导弹弧线。
  - V3 combat effect builder 优先消费 `combatEffectDescriptors`，支持 projectile、impact、missile launched/intercepted/strategic impact 等 line + point buffer。
  - V3 debug 新增：
    - `totalWarDescriptorVersion`
    - `totalWarMissionRouteSegmentCount`
    - `totalWarMissionRouteStyle=pixel-plane-line-buffer`
    - `totalWarCombatEffectStyle=pixel-plane-line-point-buffer`
    - `totalWarCombatEffectTypeCounts`
    - `totalWarMissileArcStyle=pixel-plane-arc-buffer`
  - `scripts/playwright-assault-smoke.mjs` 增加 V3 分支：ASSAULT 运行期必须渲染 combat effect 线/点并暴露 descriptor debug 字段。
  - `scripts/playwright-map-high-zoom-probe.mjs` 增加 V3 entity/reduced LOD 断言和 V3 玩法层 debug 字段采样。
- 验证结果：
  - `node --check src/map-v3/WorldMapV3Runtime.js` 通过。
  - `node --check scripts/playwright-assault-smoke.mjs; node --check scripts/playwright-map-high-zoom-probe.mjs; node --check scripts/playwright-map-v3-smoke.mjs` 通过。
  - `npm test -- tests/map-v3/worldMapV3Runtime.test.js` 通过，9 项通过。
  - `npm run lint` 通过。
  - `MAP_RUNTIME=v3 ASSAULT_SMOKE_SCREENSHOT_PATH=.codex/total-war-v3-route-effect-descriptor.png BASE_URL=http://127.0.0.1:5190/silicon-hegemony npm run playwright:assault` 通过，`Niedersachsen, Germany -> Brandenburg, Germany`。
  - `npm test -- tests/map-v3/worldMapV3Runtime.test.js tests/map-v2/worldMapRuntime.test.js tests/three/totalWarSandboxDescriptors.test.js tests/game/totalWarSandboxMissionSystem.test.js` 通过，33 项通过。
  - `npm run build` 通过。
  - `BASE_URL=http://127.0.0.1:5190/silicon-hegemony npm run playwright:map-v3` 通过；high zoom normal `drawCalls=4`、`triangles=2`、`points=23271`；drag reduced `drawCalls=1`、`points=0`。
- 运行环境备注：
  - 5188 dev server 曾出现 Next dev cache 缺失 `.next/server/pages/index.js` 导致 500；已另起 5190 fresh dev server 完成验证。
- 当前边界：
  - V3 route/effect 当前仍是轻量 line/point buffer，不是最终像素 sprite/glyph shader。
  - V3 仍未做 local detail chunk、单位 glyph atlas、雷达/防空覆盖、地图工具全套投放和默认 runtime 切换。
  - 后续应把 `BufferGeometry` 频繁重建改为复用 BufferAttribute + drawRange，降低 active Mission 高频更新成本。

## 2026-06-08 地图 Runtime V3 动态 Buffer 复用

- Original prompt: 持续完善游戏、继续推进“整个地图彻底作废重做”，重点处理地图放大后仍卡顿。
- 关联任务：
  - `tasks/done/2026-06-08-map-runtime-v3-total-rebuild-parent.md`
  - `tasks/done/2026-06-08-map-v3-runtime-skeleton.md`
- 已完成实现：
  - `WorldMapV3Runtime` 新增 reusable dynamic buffer helper，使用 `BufferAttribute`、`DynamicDrawUsage`、`addUpdateRange()` 和 `setDrawRange()`。
  - V3 territory point、entity point、mission route、combat effect line/point 层不再每次状态变化都 `dispose()` / `new BufferGeometry()`。
  - V3 debug 新增 `mapV3BufferMode=reusable-buffer-attributes-draw-range`、`mapV3BufferCapacities`、`mapV3DynamicBufferReallocations`。
  - 修复 V3 mission route signature，让只有 `STRATEGIC_STRIKE` mission descriptor 时也会刷新导弹弧线。
  - `tests/map-v3/worldMapV3Runtime.test.js` 新增 2 项动态 buffer 契约测试，目前 V3 单测 11 项。
- 已验证：
  - `node --check src/map-v3/WorldMapV3Runtime.js; node --check tests/map-v3/worldMapV3Runtime.test.js` 通过。
  - `node --check scripts/playwright-map-v3-strategic-missile-smoke.mjs; node --check scripts/playwright-map-high-zoom-probe.mjs` 通过。
  - `npm test -- tests/map-v3/worldMapV3Runtime.test.js tests/map-v2/worldMapRuntime.test.js tests/three/totalWarSandboxDescriptors.test.js tests/game/totalWarSandboxMissionSystem.test.js` 通过，35 项通过。
  - `npm run lint` 通过。
  - `npm run build` 通过。
  - `BASE_URL=http://127.0.0.1:5193/silicon-hegemony npm run playwright:map-v3` 通过；V3 debug 显示 `mapV3BufferMode=reusable-buffer-attributes-draw-range`、entity buffer capacity `32768`、territory buffer capacity `8192`，高缩放 normal `drawCalls=7`、`triangles=2`、`points=23290`，drag reduced `drawCalls=1`、`points=0`，本轮 p95 RAF gap `50ms`。
  - `MAP_RUNTIME=v3 ASSAULT_SMOKE_SCREENSHOT_PATH=.codex/total-war-v3-reusable-buffer-assault.png BASE_URL=http://127.0.0.1:5193/silicon-hegemony npm run playwright:assault` 通过。
  - `BASE_URL=http://127.0.0.1:5193/silicon-hegemony npm run playwright:map-v3-strategic-missile` 通过；真实 UI 选择 `Niedersachsen, Germany -> Baden-Württemberg, Germany`，武器 `巡航导弹`，V3 debug `totalWarMissileArcCount=2`、`totalWarMissileArcStyle=pixel-plane-arc-buffer`，截图 `.codex/map-v3-strategic-missile-smoke.png`。
  - in-app Browser 打开 `http://127.0.0.1:5193/silicon-hegemony?mapRuntime=v3` 首屏无 Internal Server Error。
- 并行 agent：
  - Helmholtz `019ea6b5-2a7d-7362-9fd6-63ade9832796` 使用 `gpt-5.5` + `xhigh` 新增 V3 strategic missile smoke 脚本和 package 入口；主线程在独占 5193 production server 上完成真实浏览器复验。
- 运行环境备注：
  - 本轮曾发现多个 `next dev` / `next start` 同时写同一个 `.next`，导致 `_document.js`、`index.html`、`required-server-files.json` 缺失和 500；已停止旧 dev/start 后重新 `npm run build`，再用单一 5193 production server 完成验证。
- 当前边界：
  - V3 默认 runtime、local detail chunk、单位 glyph atlas、雷达/防空覆盖仍未完成。
  - V3 地图高缩放拖动已经避免旧全球 mesh/fill 和动态 geometry 重建，但本机 p95 RAF gap 仍会在 `33-50ms` 波动；下一刀应继续压 React/模拟 tick、输入链路和地图工具交互期间的 update 频率。

## 2026-06-08 地图 Runtime V3 Entity Glyph Atlas

- Original prompt: 持续完善游戏、加速推进项目进度；沿“现代世界盒子 + 先发制人 + 像素风 V3 地图”继续推进。
- 关联任务：
  - `tasks/done/2026-06-08-map-runtime-v3-total-rebuild-parent.md`
  - `tasks/done/2026-06-08-map-v3-runtime-skeleton.md`
  - `tasks/done/2026-06-08-map-v3-entity-glyph-smoke.md`
- Subagent：
  - Mencius `019ea6d1-2973-7ad3-b6d7-02ab797657df` 使用 `gpt-5.5` + `xhigh` 只读新增 V3 entity glyph smoke 契约报告，建议 atlas/style/debug 断言；主线程已按该契约落地真实 smoke。
- 已完成实现：
  - `WorldMapV3Runtime` entity layer 从普通 `PointsMaterial` 升级为 `pixel-atlas-point-sprite-shader`，仍保持单个 `THREE.Points` 批量 draw call。
  - 新增运行时 CanvasTexture glyph atlas，8 格 `16x16`：`unit`、`specialist`、`armor`、`supply`、`drone`、`missile`、`building`、`defense`。
  - V3 entity dynamic buffer 新增 `glyphIndex`、`hpRatio`、`stateCode` scalar attributes，后续可继续接弹药、燃料、电力、士气等状态。
  - V3 debug 新增 `mapV3EntityGlyphAtlas`、`mapV3EntityGlyphStyle=pixel-atlas-point-sprite-shader`，并保留 `totalWarEntityGlyphAtlas`、`totalWarEntityGlyphStyle`。
  - `tests/map-v3/worldMapV3Runtime.test.js` 扩到 14 项，覆盖 glyph metadata、现代实体分类和 scalar attribute 扩容。
  - 新增 `scripts/playwright-map-v3-entity-glyph-smoke.mjs` 和 `playwright:map-v3-entity-glyph`。
- 已验证：
  - `node --check src/map-v3/WorldMapV3Runtime.js; node --check tests/map-v3/worldMapV3Runtime.test.js; node --check scripts/playwright-map-v3-entity-glyph-smoke.mjs; node --check scripts/playwright-map-high-zoom-probe.mjs` 通过。
  - `npm test -- tests/map-v3/worldMapV3Runtime.test.js tests/map-v2/worldMapRuntime.test.js tests/three/totalWarSandboxDescriptors.test.js tests/game/totalWarSandboxMissionSystem.test.js` 通过，38 项通过。
  - `npm run lint` 通过。
  - `npm run build` 通过。
  - `BASE_URL=http://127.0.0.1:5194/silicon-hegemony npm run playwright:map-v3-entity-glyph` 通过；V3 debug `mapV3EntityGlyphStyle=pixel-atlas-point-sprite-shader`、atlas `8x16` glyphs、`rendererPoints=23278`、`totalWarEntityCount=18717`。
  - `BASE_URL=http://127.0.0.1:5194/silicon-hegemony npm run playwright:map-v3` 通过；high zoom normal `drawCalls=7`、`triangles=2`、`points=23294`，drag reduced `drawCalls=1`、`points=0`，p95 RAF gap `50ms`。
  - `BASE_URL=http://127.0.0.1:5194/silicon-hegemony npm run playwright:map-v3-strategic-missile` 通过；提交 `Niedersachsen, Germany -> Baden-Württemberg, Germany` 巡航导弹后，V3 debug `totalWarMissileArcCount=2`、`rendersTotalWarMissileArcs=true`。
  - 已查看 `.codex/map-v3-entity-glyph-smoke.png` 和 `.codex/map-v3-strategic-missile-smoke.png`，确认真实页面地图非空，entity glyph 与任务路线可见。
- 当前边界：
  - V3 glyph 当前是点精灵 atlas，不是最终多帧动画 spritesheet；后续可加 idle/move/attack frame、阵营轮廓和低血量闪烁。

## 2026-06-08 地图 Runtime V3 Radar / Air-Defense Coverage

- Original prompt: 持续优化地图，并把现代世界盒子、先发制人战略导弹和像素风 V3 地图继续融合。
- 关联任务：
  - `tasks/done/2026-06-08-map-runtime-v3-total-rebuild-parent.md`
  - `tasks/done/2026-06-08-map-v3-runtime-skeleton.md`
  - `tasks/done/2026-06-08-map-v3-radar-air-defense-smoke.md`
- Subagent：
  - Fermat `019ea6e8-3cab-7071-96f2-19984bc1ce81` 使用 `gpt-5.5` + `xhigh` 只读新增 coverage smoke 契约报告；主线程已按契约落地 runtime、测试和真实 smoke。
- 已完成实现：
  - `WorldMapV3Runtime` 新增 `pixel-plane-coverage-ring-buffer`，使用 `THREE.LineSegments` 和 reusable dynamic buffer 渲染 radar、air-defense、strike coverage rings。
  - Coverage source 使用军事白名单：`air_defense_site` 提供防空圈，`missile_silo` / `mobile_missile_launcher` 提供雷达和打击圈，`drone` / `recon` 提供雷达圈。
  - 真实 smoke 曾暴露 `server_node` 逐节点 coverage 会产生 `314898` 条线；本轮已把 server node 从 ring source 移除，后续改走 cyber heatmap 或聚合层。
  - V3 debug 新增 `mapV3CoverageCounts`、`mapV3CoverageStyle=pixel-plane-coverage-ring-buffer`、`rendersRadarCoverage`、`rendersAirDefenseCoverage`、`rendersStrikeCoverage`。
  - `updateDynamicBuffer()` 修复漏传 scalar attributes，确保 entity glyph shader 的 `glyphIndex`、`hpRatio`、`stateCode` 属性真正更新。
  - 新增 `scripts/playwright-map-v3-radar-air-defense-smoke.mjs` 和 `playwright:map-v3-radar-air-defense`，并在 high zoom probe 输出 coverage debug 字段。
- 已验证：
  - `node --check src/map-v3/WorldMapV3Runtime.js; node --check tests/map-v3/worldMapV3Runtime.test.js; node --check scripts/playwright-map-v3-radar-air-defense-smoke.mjs; node --check scripts/playwright-map-high-zoom-probe.mjs` 通过。
  - `npm test -- tests/map-v3/worldMapV3Runtime.test.js tests/map-v2/worldMapRuntime.test.js tests/three/totalWarSandboxDescriptors.test.js tests/game/totalWarSandboxMissionSystem.test.js` 通过，39 项通过。
  - `npm run lint` 通过。
  - `npm run build` 通过。
  - `BASE_URL=http://127.0.0.1:5195/silicon-hegemony npm run playwright:map-v3-radar-air-defense` 通过；`mapV3CoverageCounts.total=10`、`radar=4`、`airDefense=2`、`strike=4`、`rendererLines=418`，截图 `.codex/map-v3-radar-air-defense-smoke.png`。
  - `BASE_URL=http://127.0.0.1:5195/silicon-hegemony npm run playwright:map-v3` 通过；98% high zoom normal `rendererDrawCalls=8`、`rendererTriangles=2`、`rendererLines=418`、`rendererPoints=23260`、`dragSensitivity=0.177`；drag reduced `rendererDrawCalls=1`、`rendererLines=0`、`rendererPoints=0`、coverage/entity layers 均隐藏。
  - `.codex/map-v3-strategic-missile-smoke.png` 已更新并可见 V3 战略导弹弧线；本轮后续已修复 `playwright:map-v3-strategic-missile` 超时问题。
- 当前边界：
  - Radar/air-defense coverage 目前是战略层 ring，可读性和性能优先；还不是最终雷达扫描动画、防空拦截概率可视化或赛博节点热力图。
  - High zoom probe 本轮 p95 RAF gap 样本为 `67ms`，但拖动期间 draw calls/lines/points 已正确降级；下一刀应继续压 React/模拟 tick、UI 面板与 WebGL 同帧竞争。

## 2026-06-08 地图 Runtime V3 Strategic Missile Smoke Stabilization

- Original prompt: 持续完善游戏、加速推进项目进度；上一轮 V3 战略导弹截图可见但 smoke 命令在截图后超时，本轮先把门禁修稳。
- 已完成实现：
  - `scripts/playwright-map-v3-strategic-missile-smoke.mjs` 改为通过 `SILICON_HEGEMONY_CONFIG_V1` 预置德国/Niedersachsen 开局配置，避开 Setup 巨型地区下拉的慢路径。
  - 保持真实 UI 流程：进入本地游玩、走设置步骤、打开指挥面板、选择 `STRATEGIC_STRIKE`、提交玩家指令、等待 V3 导弹弧线 debug。
  - 新增可选 trace：`MAP_V3_STRATEGIC_MISSILE_TRACE=1` 打印阶段日志，`MAP_V3_STRATEGIC_MISSILE_TRACE_FILE=1` 写 `.codex/map-v3-strategic-missile-trace.log`。
  - 新增 watchdog：`MAP_V3_STRATEGIC_MISSILE_TIMEOUT_MS` 默认 `60000`，防止 Playwright/Chromium 偶发卡死污染后续验证。
  - `browser.close()` 改为带超时的 `closeBrowserWithTimeout()`，超时会 kill browser process；修复截图后命令不退出的问题。
- 已验证：
  - `node --check scripts/playwright-map-v3-strategic-missile-smoke.mjs` 通过。
  - `npm test -- tests/map-v3/worldMapV3Runtime.test.js tests/map-v2/worldMapRuntime.test.js tests/three/totalWarSandboxDescriptors.test.js tests/game/totalWarSandboxMissionSystem.test.js` 通过，39 项通过。
  - `npm run lint` 通过。
  - `npm run build` 通过。
  - 重启 5195 production server 后，`BASE_URL=http://127.0.0.1:5195/silicon-hegemony npm run playwright:map-v3-strategic-missile` 通过；耗时约 `14434ms`，选择 `Niedersachsen, Germany -> Baden-Württemberg, Germany`、武器 `巡航导弹`，V3 debug `totalWarMissileArcCount=2`、`totalWarMissileArcStyle=pixel-plane-arc-buffer`，玩家反馈 `accepted=1`。
  - 查看 `.codex/map-v3-strategic-missile-smoke.png`，确认导弹弧线和 V3 像素地图可见，且无残留 strategic missile smoke 进程。
- Subagent：
  - Huygens `019ea709-bfa3-7951-9e15-d508e6648ac7` 只读新增 `tasks/done/2026-06-08-map-v3-next-slice-readiness.md`，建议下一刀优先做“默认 runtime 切 V3 前的 smoke gate”，而不是立刻开 P4 local detail chunks。
- 当前边界：
  - Strategic missile smoke 已不再是默认切 V3 的阻塞点。
  - 下一刀建议实现 `scripts/playwright-map-v3-default-gate-smoke.mjs` / `tasks/done/2026-06-08-map-v3-default-smoke-gate.md`，验证无 query/localStorage 强制时的 V3 默认候选路径、sandbox tools、V3 综合 smoke 组合和通用 visual/world smoke 分支。

## 2026-06-08 地图 Runtime V3 Default Gate

- Original prompt: 继续“把整个地图彻底作废重做，寻找最好的技术方案”；本轮接着推进默认切换前的 V3 门禁。
- 已完成实现：
  - 新增 `tasks/done/2026-06-08-map-v3-default-smoke-gate.md`。
  - 新增 `scripts/playwright-map-v3-default-gate-smoke.mjs` 和 `playwright:map-v3-default-gate`。
  - `GameMap.jsx` 默认 runtime env 读取从 `globalThis.process?.env?.NEXT_PUBLIC_MAP_RUNTIME` 改为 `process.env.NEXT_PUBLIC_MAP_RUNTIME`，确保 Next 客户端生产构建能静态注入 `NEXT_PUBLIC_MAP_RUNTIME=v3`。
  - Default gate 明确拒绝 `?mapRuntime=` 和 `MAP_RUNTIME` 强制值，并在 page init 清理 `SILICON_HEGEMONY_MAP_RUNTIME`，专门验证默认候选路径。
  - Gate 覆盖 V3 debug、无全球 polygon mesh、entity glyph、radar/air-defense/strike coverage ring、sandbox tools、真实 canvas 点击、`DEPLOY_ENTITY` draft、高缩放拖动降级、单 canvas 和控制台洁净。
- 已验证：
  - `node --check scripts/playwright-map-v3-default-gate-smoke.mjs` 通过。
  - `npm test -- tests/map-v3/worldMapV3Runtime.test.js tests/map-v2/worldMapRuntime.test.js tests/three/totalWarSandboxDescriptors.test.js tests/game/totalWarSandboxMissionSystem.test.js` 通过，39 项通过。
  - `npm run lint` 通过。
  - `NEXT_PUBLIC_MAP_RUNTIME=v3 npm run build` 通过。
  - 5196 production server 上 `BASE_URL=http://127.0.0.1:5196/silicon-hegemony npm run playwright:map-v3-default-gate` 通过。
  - Default gate 结果：无 URL query/runtime localStorage override；`mapRuntime=v3`、`runtimeVersion=3`、`renderMode=pixel-strategic-plane-v3`；初始 `rendererTriangles=2`、`rendererLines=418`、`rendererPoints=23296`；真实点击 `Central, Ghana` 并生成 `DEPLOY_ENTITY` draft；高缩放 `dragSensitivity=0.177`；拖动 reduced LOD `rendererDrawCalls=1`、`rendererLines=0`、`rendererPoints=0`；p95 RAF gap `50ms`。
  - 查看 `.codex/map-v3-default-gate-smoke.png`，确认 V3 像素地图、glyph、覆盖圈、地块详情和指挥面板可见。
- 默认构建回归：
  - 同一 5196 production server 上 `BASE_URL=http://127.0.0.1:5196/silicon-hegemony npm run playwright:map-v3-strategic-missile` 通过；耗时约 `12890ms`，`totalWarMissileArcCount=2`、`totalWarMissileArcStyle=pixel-plane-arc-buffer`。
  - `MAP_RUNTIME=v3 BASE_URL=http://127.0.0.1:5196/silicon-hegemony npm run playwright:assault` 通过；真实玩家进攻 `Niedersachsen, Germany -> Hamburg, Germany`，canvas 数量 `1`。
  - `BASE_URL=http://127.0.0.1:5196/silicon-hegemony npm run playwright:map-v3` 通过；98% 高缩放 `rendererTriangles=2`、拖动 reduced LOD `rendererDrawCalls=1`、`rendererLines=0`、`rendererPoints=0`、p95 RAF gap `33ms`。
  - `BASE_URL=http://127.0.0.1:5196/silicon-hegemony npm run playwright:map-v3-radar-air-defense` 通过；`mapV3CoverageCounts.total=10`、`rendererLines=418`。
- 当前边界：
  - Default gate 已证明“默认候选可以进 V3”，但尚未把代码默认值永久改为 V3。
  - 通用 `playwright:map` / `playwright:world-lod` 仍需补 V3 分支或由 default gate 替代。
  - `p95RafGapMs=50` 仍只是短期预算通过；长期目标继续压到 `<=32ms`。

## 2026-06-08 地图 Runtime V3 WorldBox Pixel Agents

- Original prompt: 用户要求地图里的各种小兵需要会动起来，类似世界盒子里的像素小人。
- 使用技能：`threejs-3d-game-dev`、`game-playtest`、`dot`。本轮采用代码生成的 pixel atlas / shader 动画路线，先不引入外部 raster spritesheet，保证 draw call 和验证可控。
- 关联任务：
  - `tasks/done/2026-06-08-map-runtime-v3-total-rebuild-parent.md`
  - `tasks/done/2026-06-08-map-v3-runtime-skeleton.md`
  - `tasks/done/2026-06-08-map-v3-entity-glyph-smoke.md`
  - `tasks/done/2026-06-08-map-v3-worldbox-pixel-agents.md`
- Subagent：
  - Carver `019ea73b-d7e0-79e0-a00f-21bcc3a398db` 使用 `gpt-5.5` + `xhigh` 做只读审计，建议当前最小切片消费 `entity.position`、增加 shader uniform time 与 per-entity phase、暴露动画 debug，并避免 CPU 每帧上传 buffer。本轮已采纳。
- 已完成实现：
  - `WorldMapV3Runtime` 新增 `ENTITY_ANIMATION_STYLE=worldbox-pixel-sprite-shader-v1` 和 `ENTITY_ANIMATION_FRAME_INTERVAL_MS=83`。
  - V3 entity buffer 新增 `animPhase`、`walkIntensity` scalar attributes，保留单个 `THREE.Points` 批量层。
  - Entity shader 新增 `elapsedTime` uniform，以 breathing、walking bob、side sway 和 attack pulse 让像素小兵/载具动起来。
  - `buildMapV3EntityPointBuffers()` 优先读取 `entity.position.longitude/latitude`，再 fallback 到 territory center，并支持 `localX/localY` 局部偏移。
  - V3 debug 新增 `mapV3EntityAnimationSummary`、`mapV3EntityPositionSourceCounts`、`mapV3EntityAnimationTime`，以及兼容的 `totalWarEntityAnimationSummary` 字段。
  - Render loop 不再为小兵动画持续 60fps RAF，改为低频 timer 只推进 shader uniform；reduced LOD 会暂停动画并隐藏 entity layer。
  - `scripts/playwright-map-v3-entity-glyph-smoke.mjs` 增加动画 style/summary/time/source count 断言，确认动画时间推进时 `rendererPoints` 不变。
  - `scripts/playwright-map-v3-default-gate-smoke.mjs` 增加默认 V3 路径下的动画断言，并确认拖拽 reduced LOD 期间 `rendersTotalWarEntities=false`。
- 已验证：
  - `node --check src/map-v3/WorldMapV3Runtime.js` 通过。
  - `node --check scripts/playwright-map-v3-entity-glyph-smoke.mjs` 通过。
  - `node --check scripts/playwright-map-v3-default-gate-smoke.mjs` 通过。
  - `npm test -- tests/map-v3/worldMapV3Runtime.test.js` 通过，17 项。
  - `npm run lint` 通过。
  - `NEXT_PUBLIC_MAP_RUNTIME=v3 npm run build` 通过；曾因旧 Next build worker 残留卡住，清理 `D:\DevlopEnv\nodeJs\node.exe` 的构建残留后恢复正常。
  - 5196 production server 上 `BASE_URL=http://127.0.0.1:5196/silicon-hegemony npm run playwright:map-v3-entity-glyph` 通过：`active=5739`、`shaderDriven=true`、`explicitPosition=18730`、`rendererPoints=23291`，截图 `.codex/map-v3-entity-glyph-smoke.png`。
  - 5196 production server 上 `BASE_URL=http://127.0.0.1:5196/silicon-hegemony npm run playwright:map-v3-default-gate` 通过：高缩放 `dragSensitivity=0.177`，拖拽 reduced LOD `rendererDrawCalls=1`、`rendererPoints=0`、`rendersTotalWarEntities=false`、p95 RAF gap `50ms`。
  - 5196 production server 上 `BASE_URL=http://127.0.0.1:5196/silicon-hegemony npm run playwright:map-v3` 通过：高缩放拖拽 reduced LOD `rendererDrawCalls=1`、p95 RAF gap `33ms`。
- 当前边界：
  - 本轮解决的是“可见像素小兵动效 + 显式位置消费”，不是最终完整 AI 寻路。
  - 下一刀应让 Mission system 持续更新 `entity.position`，让单位沿路线真实位移；随后再接多帧 spritesheet、朝向、开火/换弹/死亡动画。
  - 自动生活、自动战斗、自动规划地盘必须作为可开关模块接入；关闭 AI 时，玩家投放、直接操作和本地规则模拟仍应能正常运作。

## 2026-06-08 地图 Runtime V3 Mission Entity Movement Contract

- Original prompt: 继续推进“地图里的各种小兵需要会动起来，类似世界盒子里的像素小人”；上一刀只有 shader 动效，本轮补真实 Mission 位移。
- 使用技能：`threejs-3d-game-dev`、`game-playtest`、`game-engine`。
- 关联任务：
  - `tasks/done/2026-05-26-total-war-sandbox-mission-system.md`
  - `tasks/done/2026-06-08-map-runtime-v3-total-rebuild-parent.md`
  - `tasks/done/2026-06-08-map-v3-runtime-skeleton.md`
  - `tasks/done/2026-06-08-map-v3-worldbox-pixel-agents.md`
- Subagent：
  - Noether `019ea75f-cc99-7002-a34a-6e01e4d35625` 做只读审计，建议优先让 Mission 推进 `entity.position`，mission 中途不提前改 `territoryId`/索引，并补旧 Mission fallback origin。本轮已采纳。
- 已完成实现：
  - `advanceTotalWarSandboxMissions()` running 阶段持续更新 assigned entity 的显式 `position.longitude/latitude`。
  - MOVE 和 ASSAULT 都具备完成前位置插值；completion 阶段继续由 Mission 原流程迁移 `territoryId` 和重建 entity index。
  - 旧 Mission 缺少 `metadata.entityOriginsById` 时，会从 source territory + entity local offset 构造稳定 fallback 起点。
  - `WorldMapV3Runtime` entity sample 排序优先 mission/moving/attacking 单位和载具，新增 moving/tracked samples debug。
  - `render_game_to_text()` 新增 `movementCandidates` 和 `missionDiagnostics`，让浏览器 smoke 可以从玩家指令追到 accepted mission 与 assigned entity。
  - 新增 `scripts/playwright-map-v3-entity-movement-smoke.mjs` 和 `playwright:map-v3-entity-movement`，在无 LLM、local rules 配置下走真实 UI 提交 ATTACK/MOVE，并断言同一个小兵坐标变化。
- 已验证：
  - `node --check src/game/totalWarSandboxMissionSystem.js` 通过。
  - `node --check src/map-v3/WorldMapV3Runtime.js` 通过。
  - `node --check src/services/GameLoopController.js` 通过。
  - `node --check scripts/playwright-map-v3-entity-movement-smoke.mjs` 通过。
  - `npm test -- tests/map-v3/worldMapV3Runtime.test.js tests/game/totalWarSandboxMissionSystem.test.js` 通过，33 项。
  - `npm run lint` 通过。
  - `NEXT_PUBLIC_MAP_RUNTIME=v3 npm run build` 通过。
  - 5196 production server 上 `BASE_URL=http://127.0.0.1:5196/silicon-hegemony npm run playwright:map-v3-entity-movement` 通过：真实玩家 ATTACK `Niedersachsen, Germany -> Brandenburg, Germany`，追踪实体 `initial:niedersachsen_germany:infantry:5` 从 `52.416891, 11.922772` 移动到 `52.171415, 13.889575`，最终进入 `Brandenburg, Germany`。
  - 同一 5196 production server 上 `playwright:map-v3-default-gate` 通过：默认 V3 路径高缩放 `dragSensitivity=0.177`，拖拽 reduced LOD `rendererDrawCalls=1`、`rendererPoints=0`、p95 RAF gap `50ms`。
  - 同一 5196 production server 上 `playwright:map-v3` 通过：V3 高缩放 `dragSensitivity=0.177`，拖拽 reduced LOD `rendererDrawCalls=1`，本轮 p95 RAF gap `67ms`。
- 当前边界：
  - 本轮完成的是 Mission 直线插值和 V3 可追踪渲染，不是道路/地形/敌情感知寻路。
  - 小兵视觉仍是点精灵 + shader 动效；下一刀适合补多帧 spritesheet、朝向、开火/换弹/死亡动作，以及现代枪炮/导弹车/无人机差异。
  - AI 开关仍需后续和自动生活、自动战斗、自动规划地盘系统一起做成可禁用模块；关闭 AI 时仍保持玩家投放、直接操作和本地规则运转。

## 2026-06-08 地图 Runtime V3 Entity Direction / Action Frames

- Original prompt: 持续完善游戏、加速推进项目进度，分配任务给 subagent；沿“像世界盒子一样的小兵会动起来”继续做方向和动作帧。
- 使用技能：`threejs-3d-game-dev`、`game-playtest`、`dot`。
- 关联任务：
  - `tasks/done/2026-06-08-map-runtime-v3-total-rebuild-parent.md`
  - `tasks/done/2026-06-08-map-v3-runtime-skeleton.md`
  - `tasks/done/2026-06-08-map-v3-worldbox-pixel-agents.md`
- Subagent：
  - Hubble `019ea787-4089-78b3-b26a-cb60a19865d8` 做只读审计，建议只新增 `facingOctant/actionCode` 少量 scalar、不要做 CPU `actionFrame` attribute、shader 内根据 `elapsedTime + animPhase` 算帧，并把 mission target 纳入 entity signature。本轮已采纳。
- 已完成实现：
  - `WorldMapV3Runtime` entity buffer 新增 `facingOctant` 和 `actionCode` scalar attributes，保持单个 `THREE.Points + ShaderMaterial` draw call。
  - `facingOctant` 契约：`0=E, 1=NE, 2=N, 3=NW, 4=W, 5=SW, 6=S, 7=SE`；优先由 Mission target 的 V3 平面方向推导，fallback 到显式 facing / heading / 稳定 hash。
  - `actionCode` 契约：`0 idle, 1 walk, 2 attack, 3 work, 4 disabled, 5 death`；`entity.state` 优先，Mission type 兜底。
  - Shader 内根据 `elapsedTime + animPhase + actionCode` 推导当前帧，walk 4 帧、attack 4 帧、work 3 帧、idle 2 帧，不每帧上传 CPU actionFrame buffer。
  - V3 debug 新增 `mapV3EntityActionFrameStyle=octant-action-frame-shader-v1`、`mapV3EntityDirectionStyle=mission-target-octant-v1`、`mapV3EntityActionFrameSummary`、`mapV3EntityDirectionSummary`。
  - V3 moving/tracked entity sample 新增 `actionCode` 和 `facingOctant`，真实 smoke 可证明同一个实体行军阶段是 walk，完成后回到 idle。
  - `render_game_to_text()` 的 movement/assault candidates 新增来源/目标经纬度，movement smoke 用它计算目标 octant。
- 已验证：
  - `node --check src/map-v3/WorldMapV3Runtime.js` 通过。
  - `node --check src/services/GameLoopController.js` 通过。
  - `node --check scripts/playwright-map-v3-entity-glyph-smoke.mjs` 通过。
  - `node --check scripts/playwright-map-v3-entity-movement-smoke.mjs` 通过。
  - `npm test -- tests/map-v3/worldMapV3Runtime.test.js tests/game/totalWarSandboxMissionSystem.test.js` 通过，34 项。
  - `npm run lint` 通过。
  - `NEXT_PUBLIC_MAP_RUNTIME=v3 npm run build` 通过。
  - 5196 production server 上 `BASE_URL=http://127.0.0.1:5196/silicon-hegemony npm run playwright:map-v3-entity-glyph` 通过：`framesComputedInShader=true`、`rendererDrawCalls=8`、`rendererPoints=23276`，动画推进不增加 draw call / points / buffer reallocations。
  - 5196 production server 上 `BASE_URL=http://127.0.0.1:5196/silicon-hegemony npm run playwright:map-v3-entity-movement` 通过：真实玩家 ATTACK `Niedersachsen, Germany -> Brandenburg, Germany`，追踪实体行军阶段 `actionCode=1`、`facingOctant=0`，完成后 `actionCode=0` idle。
- 当前边界：
  - 本轮完成的是方向和动作帧契约，以及 shader 内像素动作表现；还没有引入外部多行 spritesheet 贴图资源。
  - 现代兵种专属表现仍需下一刀继续：步兵枪口闪烁、坦克炮口/履带、无人机旋翼、导弹车尾焰、防空阵地扫描/拦截。

## 2026-06-08 地图 Runtime V3 Real Entity Spritesheet Asset

- Original prompt: 持续完善游戏、加速推进项目进度，分配任务给 subagent；沿“世界盒子式小兵会动”继续接入真实像素 spritesheet。
- 使用技能：`threejs-3d-game-dev`、`game-playtest`、`dot`。
- 关联任务：
  - `tasks/done/2026-06-08-map-runtime-v3-total-rebuild-parent.md`
  - `tasks/done/2026-06-08-map-v3-runtime-skeleton.md`
  - `tasks/done/2026-06-08-map-v3-worldbox-pixel-agents.md`
- Subagent：
  - Newton `019ea79f-b1a2-7303-96b8-f771c885a7d0` 做只读审计，建议真实 spritesheet 通过 PNG + JSON metadata 接入，保留 Canvas fallback，加载成功只替换 shader uniform，并用 smoke 守住单 draw call / buffer reallocation。本轮已采纳。
- 已完成实现：
  - 新增 `scripts/generate-map-v3-entity-spritesheet.mjs` 和 `npm run map:v3-entity-spritesheet`，确定性生成现代像素 entity spritesheet。
  - 新增 `public/assets/map-v3/entities/map-v3-entity-spritesheet.png` 与 `.json`；PNG 大小 `512x1024`，约 `24,860` bytes；metadata 约 `4,508` bytes。
  - Spritesheet 契约：`16x16` tile，`32` columns，`64` rows，8 个 glyph、6 个 action、8 个 facing direction、每动作最多 4 帧。
  - `WorldMapV3Runtime` 保留 `128x16` Canvas fallback，浏览器异步加载真实 PNG + JSON；加载成功只替换 `glyphAtlas` uniform、`atlasColumns`/`atlasRows` 和 debug metadata，不重建 `THREE.Points`、geometry 或 material。
  - Shader UV 采样升级为 `glyphIndex * 4 + frame` 列、`actionCode * 8 + facingOctant` 行；fallback 仍兼容旧单行 atlas。
  - V3 debug 新增 `mapV3EntityGlyphAtlasSource`、`mapV3EntityGlyphAtlasStatus`、`mapV3EntityDrawPointCount`、`mapV3EntityLayerDrawCallBudget`、`mapV3EntityMaterialCount`、`mapV3EntityTextureCount`。
  - `public/assets/asset-manifest.json` 和 `docs/assets/2026-05-02-generated-vfx-prompts.md` 已登记该 spritesheet 资产。
- 已验证：
  - `node --check src/map-v3/WorldMapV3Runtime.js` 通过。
  - `node --check scripts/generate-map-v3-entity-spritesheet.mjs` 通过。
  - `node --check scripts/playwright-map-v3-entity-glyph-smoke.mjs` 通过。
  - `node --check scripts/playwright-map-v3-entity-movement-smoke.mjs` 通过。
  - `npm test -- tests/map-v3/worldMapV3Runtime.test.js` 通过，19 项。
  - `npm test -- tests/map-v3/worldMapV3Runtime.test.js tests/game/totalWarSandboxMissionSystem.test.js` 通过，35 项。
  - `npm run lint` 通过。
  - `NEXT_PUBLIC_MAP_RUNTIME=v3 npm run build` 通过。
  - 5196 production server 上 `BASE_URL=http://127.0.0.1:5196/silicon-hegemony npm run playwright:map-v3-entity-glyph` 通过：`mapV3EntityGlyphAtlas.source=asset`、`textureLoaded=true`、`columns=32`、`rows=64`、`mapV3EntityDrawPointCount=totalWarEntityCount`、`rendererDrawCalls=8`，动画推进不增加 draw call / points / buffer reallocations。
  - 5196 production server 上 `BASE_URL=http://127.0.0.1:5196/silicon-hegemony npm run playwright:map-v3-entity-movement` 通过：真实玩家 ATTACK `Niedersachsen, Germany -> Bremen, Germany`，tracked entity 行军阶段 `actionCode=1`、`facingOctant=4`，完成后 `actionCode=0` idle，spritesheet asset 仍 loaded。
- 当前边界：
  - 本轮完成真实 spritesheet 资源和 shader atlas 采样接入，但动作图形仍是第一版代码生成美术；后续需要更精细的枪口、炮口、履带、旋翼、尾焰、防空扫描/拦截帧。
  - 真实寻路仍是直线插值，尚未做道路、地形、障碍、阵线与战术散开。
  - 初始 idle 单位方向仍多为 E；下一刀可给初始实体稳定分布 heading，让远景小兵不全朝同一方向。

## 2026-06-08 地图 Runtime V3 Modern Unit Signature Frames

- Original prompt: 持续完善游戏、加速推进项目进度，分配任务给 subagent；沿现代世界盒子的小兵动画继续补兵种专属动作。
- 使用技能：`threejs-3d-game-dev`、`game-playtest`、`dot`。
- 关联任务：
  - `tasks/done/2026-06-08-map-runtime-v3-total-rebuild-parent.md`
  - `tasks/done/2026-06-08-map-v3-runtime-skeleton.md`
  - `tasks/done/2026-06-08-map-v3-worldbox-pixel-agents.md`
- Subagent：
  - Anscombe `019ea7b5-c337-71f2-a62c-550e4b640088` 做只读审计，指出 metadata/图像容易脱节，建议新增 `signatureFeatures`、`frameTags`、`featureRects`，并用 smoke/PNG 采样守住像素证据。本轮已采纳。
- 已完成实现：
  - `scripts/generate-map-v3-entity-spritesheet.mjs` 的 `GLYPHS` 新增 `signatureFeatures`；metadata 新增 `glyphFeatureSchema=modern-unit-signature-features-v1`、`frameTags` 和 `featureRects`。
  - 强化像素帧：步兵枪口、坦克炮口/履带/炮塔后坐、无人机旋翼/腹部打击、导弹车尾焰/发射架、防空扫描/拦截、补给车修理、建筑窗口/工厂火花。
  - `normalizeMapV3EntitySpritesheetMetadata()` 保留 feature schema 和 glyph metadata，浏览器 debug 可暴露这些现代兵种动作合同。
  - `tests/map-v3/worldMapV3Runtime.test.js` 新增无依赖 PNG 解码器，按 metadata `featureRects` 对 unit/armor/drone/missile/defense 的关键矩形采样 alpha，证明图上确实有像素内容。
  - `scripts/playwright-map-v3-entity-glyph-smoke.mjs` 新增运行时 feature schema / key feature 断言，并继续守住单 material、单 texture、单 draw budget、动画不触发 buffer reallocation。
- 已验证：
  - `node --check scripts/generate-map-v3-entity-spritesheet.mjs` 通过。
  - `node --check src/map-v3/WorldMapV3Runtime.js` 通过。
  - `node --check scripts/playwright-map-v3-entity-glyph-smoke.mjs` 通过。
  - `npm test -- tests/map-v3/worldMapV3Runtime.test.js` 通过，20 项。
  - `npm test -- tests/map-v3/worldMapV3Runtime.test.js tests/game/totalWarSandboxMissionSystem.test.js` 通过，36 项。
  - `npm run lint` 通过。
  - `NEXT_PUBLIC_MAP_RUNTIME=v3 npm run build` 通过。
  - 5196 production server 上 `BASE_URL=http://127.0.0.1:5196/silicon-hegemony npm run playwright:map-v3-entity-glyph` 通过：runtime atlas 暴露 `glyphFeatureSchema=modern-unit-signature-features-v1`，并验证 unit/armor/drone/missile/defense key features；`rendererDrawCalls=8`，动画推进不增加 draw call / points / buffer reallocations。
- 当前边界：
  - 本轮证明 atlas 已有现代兵种专属帧；真实战斗事件还未把某个实体短暂锁定到开火、发射、拦截等动作帧。
  - 像素资源仍是代码生成第一版，可继续通过 `featureRects` 合同逐步加细节，或后续用 imagegen 生成更精细图后再用同一 metadata 约束接入。

## 2026-06-08 地图 Runtime V3 Event-Driven Entity Action Pulses

- Original prompt: 继续推进项目进度；让地图里的各种小兵像世界盒子像素小人一样真正按战斗/导弹/建设事件动起来。
- 使用技能：`threejs-3d-game-dev`、`game-playtest`。
- 关联任务：
  - `tasks/done/2026-06-08-map-runtime-v3-total-rebuild-parent.md`
  - `tasks/done/2026-06-08-map-v3-runtime-skeleton.md`
  - `tasks/done/2026-06-08-map-v3-worldbox-pixel-agents.md`
- Subagent：
  - Rawls `019ea7c4-3010-7f52-9116-ab678480da00` 做只读审计，建议把 Mission/combat/missile/construction event 统一派生成 `entityActionDescriptors`，simulation 负责语义，V3 runtime 只消费动作合同。本轮已采纳。
- 已完成实现：
  - `buildTotalWarSandboxDescriptors()` 升级到 descriptor version 2，新增 `entityActionDescriptors`。
  - Mission `CONSTRUCT_BUILDING` / `REPAIR_BUILDING` 会让工程实体进入 `work`；`STRATEGIC_STRIKE` 和 combat event 会让发射/攻击/拦截相关实体进入 `attack`。
  - `MISSILE_INTERCEPTED` combat event 新增 `interceptorEntityIds`，后续防空实体可以被精确锁到拦截帧。
  - `WorldMapV3Runtime` 在 entity buffer 构建阶段索引 active action descriptor，覆盖 `actionCode`、`facingOctant` 和 `walkIntensity`，tracked/moving samples 暴露 `actionKind`、`actionSource`、`actionEventId`、`actionUntilMs`。
  - `renderSnapshotSelectors` 新增 combat action pulse signature，只在动作脉冲活跃/过期边界刷新地图签名，避免闲置地图随 `simulationTimeMs` 持续重渲染。
  - `scripts/playwright-map-v3-entity-movement-smoke.mjs` 隔离外部 OpenAI-compatible 502 噪音，确保 AI 关闭/失败时地图 smoke 仍只看本地玩法与渲染。
- 已验证：
  - `node --check src/three/totalWarSandboxDescriptors.js` 通过。
  - `node --check src/map-v3/WorldMapV3Runtime.js` 通过。
  - `node --check src/game/totalWarSandboxMissionSystem.js` 通过。
  - `node --check src/store/renderSnapshotSelectors.js` 通过。
  - `node --check scripts/playwright-map-v3-entity-movement-smoke.mjs` 通过。
  - `node --check scripts/playwright-map-v3-strategic-missile-smoke.mjs` 通过。
  - `node --check scripts/playwright-assault-smoke.mjs` 通过。
  - `npm run lint` 通过。
  - `npm test -- tests/map-v3/worldMapV3Runtime.test.js tests/three/totalWarSandboxDescriptors.test.js tests/game/totalWarSandboxMissionSystem.test.js tests/store/renderSnapshotSelectors.test.js` 通过，50 项。
  - `NEXT_PUBLIC_MAP_RUNTIME=v3 npm run build` 通过。
  - 5196 production server 上 `BASE_URL=http://127.0.0.1:5196/silicon-hegemony npm run playwright:map-v3-entity-glyph` 通过：entity layer 仍保持 `mapV3EntityLayerDrawCallBudget=1`、`rendererDrawCalls=8`。
  - 5196 production server 上 `BASE_URL=http://127.0.0.1:5196/silicon-hegemony npm run playwright:map-v3-entity-movement` 通过：真实玩家 ATTACK `Niedersachsen, Germany -> Bremen, Germany`，tracked infantry 由 combat event 进入 `actionCode=2`、`actionKind=attack`、`actionSource=combat_event`。
  - 5196 production server 上 `BASE_URL=http://127.0.0.1:5196/silicon-hegemony npm run playwright:map-v3-strategic-missile` 通过：真实战略打击提交后出现 missile arc，并追踪导弹发射实体进入 attack pulse。
  - 5196 production server 上 `MAP_RUNTIME=v3 BASE_URL=http://127.0.0.1:5196/silicon-hegemony npm run playwright:assault` 通过：真实 ASSAULT 交火后 V3 samples 出现 combat-event attack action。
  - 5196 production server 上 `BASE_URL=http://127.0.0.1:5196/silicon-hegemony npm run playwright:map-v3-radar-air-defense` 通过：coverage 仍限定军事源，`rendererLines=418`、`mapV3CoverageCounts.total=10`。
- 当前边界：
  - 本轮把事件接到了 attack/work 动作帧，但还没细分成枪口闪光、炮口后坐、导弹点火、拦截弹、爆炸死亡等独立动作状态。
  - 防空拦截已有 `interceptorEntityIds` 和动作合同，但还需要专门做“战略导弹被拦截”的端到端 smoke。
  - 地图 V3 已能承载现代世界盒子小兵动作，下一刀适合继续做局部 detail chunk 与更细武器/兵种动作分层。

## 2026-06-08 地图 Runtime V3 Missile Intercept Action Smoke

- Original prompt: 继续推进项目进度；把类似先发制人的导弹系统接进现代世界盒子地图，并让防空拦截也驱动像素小兵动作。
- 使用技能：`threejs-3d-game-dev`、`game-playtest`。
- 关联任务：
  - `tasks/done/2026-06-08-map-runtime-v3-total-rebuild-parent.md`
  - `tasks/done/2026-06-08-map-v3-runtime-skeleton.md`
  - `tasks/done/2026-06-08-map-v3-worldbox-pixel-agents.md`
- Subagent：
  - Ampere `019ea7e8-96ce-7463-bd65-7d19886ca523` 做只读审计，建议通过拦截候选诊断和可控 mission metadata 稳定触发 `MISSILE_INTERCEPTED`，并在 smoke 中追踪防空阵地的 combat-event attack sample。本轮已采纳。
- 已完成实现：
  - `playerCommandIntentAdapter` 支持战略打击动作中的可选 `interception_policy`，仅规范化为 `force_intercept` / `force_impact` 调试策略。
  - `totalWarSandboxMissionSystem` 把 `interceptionPolicy` 写入 Mission metadata，并用 `resolveStrategicInterceptionRoll()` 统一处理普通概率投掷与 smoke 强制投掷；默认玩法不传该字段时行为不变。
  - 新增 `src/services/gameDiagnostics.js`，从当前 game state 派生 `strategicStrikeCandidates`，列出可发射巡航导弹、目标有敌方防空阵地、可估算拦截概率的候选。
  - `GameLoopController.render_game_to_text()` 新增战略打击候选、mission battle report 拦截摘要、recent combat events、`combatEventCounts.missileIntercepts`，并暴露 `window.submitPlayerOperationsForTest()` 供 smoke 走真实 Redux/player-operation 路径。
  - 新增 `scripts/playwright-map-v3-missile-intercept-smoke.mjs` 和 `playwright:map-v3-missile-intercept`，提交真实 `STRATEGIC_STRIKE`，等待 missile arc，推进模拟后断言 `MISSILE_INTERCEPTED` 和防空阵地 V3 `actionCode=2` attack pulse。
- 已验证：
  - `node --check src/services/gameDiagnostics.js` 通过。
  - `node --check src/services/GameLoopController.js` 通过。
  - `node --check src/game/playerCommandIntentAdapter.js` 通过。
  - `node --check src/game/totalWarSandboxMissionSystem.js` 通过。
  - `node --check scripts/playwright-map-v3-missile-intercept-smoke.mjs` 通过。
  - `npm test -- tests/game/playerCommandIntentAdapter.test.js tests/game/totalWarSandboxMissionSystem.test.js tests/services/gameLoopController.test.js tests/three/totalWarSandboxDescriptors.test.js tests/map-v3/worldMapV3Runtime.test.js tests/store/renderSnapshotSelectors.test.js` 通过，60 项。
  - `npm run lint` 通过。
  - `NEXT_PUBLIC_MAP_RUNTIME=v3 npm run build` 通过。
  - 5196 production server 上 `BASE_URL=http://127.0.0.1:5196/silicon-hegemony npm run playwright:map-v3-missile-intercept` 通过：真实玩家 `STRATEGIC_STRIKE` 触发 `missile_intercepted`，防空阵地 tracked sample 为 `actionCode=2`、`actionKind=attack`、`actionSource=combat_event`，`totalWarCombatEffectTypeCounts.missile_intercept=1`。
  - 同一 5196 production server 上 `BASE_URL=http://127.0.0.1:5196/silicon-hegemony npm run playwright:map-v3-strategic-missile` 复验通过：普通战略打击仍能走命中路径，发射实体进入 `actionCode=2` attack pulse。
- 当前边界：
  - 这轮完成的是“战略导弹被目标地块防空阵地拦截”的稳定端到端合同；还不是完整先发制人式全球核战争/多弹种/多层反导系统。
  - 防空规则下一步应从目标地块内防空扩展到覆盖半径、雷达发现、拦截弹库存、饱和攻击、命中后碎片/污染/士气影响。
  - `interception_policy` 目前是 smoke/debug 合同，不应直接做成普通玩家作弊按钮；玩家 UI 后续应提供真实作战指令、武器选择和自动/手动防空策略。

## 2026-06-09 地图 Runtime V3 Coverage-Based Air Defense Network

- Original prompt: 持续完善游戏、加速推进项目进度，分配任务给 subagent；沿“先发制人导弹系统 + 现代世界盒子防空网络”继续推进。
- 使用技能：`threejs-3d-game-dev`、`game-playtest`。
- 关联任务：
  - `tasks/done/2026-06-08-map-runtime-v3-total-rebuild-parent.md`
  - `tasks/done/2026-06-08-map-v3-runtime-skeleton.md`
  - `tasks/done/2026-06-08-map-v3-worldbox-pixel-agents.md`
- Subagent：
  - Lovelace `019ea80d-f37f-7d11-a510-dbdb9c6bf9cb` 做只读审计，确认旧拦截只看目标地块内防空，V3 coverage 半径是渲染私有常量；建议抽 game 层共享 selector，并同步 mission 与 diagnostics。本轮已采纳。
- 已完成实现：
  - 新增 `src/game/strategicCoverage.js`，统一战略平面坐标、coverage 半径、实体 coverage 解析、air-defense coverage 和 mission interceptor selector。
  - `totalWarSandboxMissionSystem` 的战略导弹拦截从“目标地块内防空”升级为“目标地块中心在敌方防空 coverage 内”，目标地块本地防空继续兼容为距离 `0`。
  - `gameDiagnostics` 的 `strategicStrikeCandidates` 使用同一 selector，并输出 `interceptorCoverage`，包括 `entityId`、`sameTerritory`、`distance`、`radius` 和 source/target territory。
  - `WorldMapV3Runtime` 的 coverage ring 改为读取 `resolveStrategicEntityCoverage()`，V3 显示和 gameplay 规则共用半径。
  - V3 coverage layer 改为全量计数 + 限量渲染：`mapV3CoverageCounts` 保留规则规模，`mapV3CoverageRenderedCounts` / `mapV3CoverageRenderedRingCount` / `mapV3CoverageRingRenderLimit=40` 控制实际线段预算。
  - `scripts/playwright-map-v3-missile-intercept-smoke.mjs` 会验证跨地块 coverage 防空实体参与拦截事件，并进入 V3 `actionCode=2` attack pulse。
  - `scripts/playwright-map-v3-radar-air-defense-smoke.mjs` 改为检查 rendered coverage budget，防止防空网络扩大后重新造成地图线段爆炸。
- 已验证：
  - `node --check src/game/strategicCoverage.js` 通过。
  - `node --check src/map-v3/WorldMapV3Runtime.js` 通过。
  - `node --check scripts/playwright-map-v3-missile-intercept-smoke.mjs` 通过。
  - `node --check scripts/playwright-map-v3-radar-air-defense-smoke.mjs` 通过。
  - `npm test -- tests/game/strategicWeaponCatalog.test.js tests/game/totalWarSandboxMissionSystem.test.js tests/services/gameLoopController.test.js tests/map-v3/worldMapV3Runtime.test.js` 通过，49 项。
  - `npm run lint` 通过。
  - `NEXT_PUBLIC_MAP_RUNTIME=v3 npm run build` 通过。
  - 5196 production server 上 `BASE_URL=http://127.0.0.1:5196/silicon-hegemony npm run playwright:map-v3-missile-intercept` 通过：跨地块 `Thüringen, Germany` 防空阵地被 `missile_intercepted` 包含并进入 `actionCode=2` attack；`interceptChance=0.72`。
  - 5196 production server 上 `BASE_URL=http://127.0.0.1:5196/silicon-hegemony npm run playwright:map-v3-radar-air-defense` 通过：默认样本 `mapV3CoverageRenderedRingCount=10`、`mapV3CoverageRingRenderLimit=40`、`rendererLines=418`。
  - 5196 production server 上 `BASE_URL=http://127.0.0.1:5196/silicon-hegemony npm run playwright:map-v3-strategic-missile` 通过：普通战略导弹链路仍可运行，发射实体进入 attack pulse。
- 当前边界：
  - 当前 coverage 距离仍是 V3 2:1 战略平面归一化距离，不是公里制或球面航线距离；下一步可把弹道/航线、雷达发现和地形遮蔽纳入。
  - 当前防空网络把所有覆盖目标的防空站都记入 `interceptorEntityIds`，适合多层防空表现；后续需要拦截弹库存、冷却、饱和攻击和拦截批次。
  - V3 只画预算内 coverage ring；全量网络规模通过 debug counts 暴露，后续局部 detail chunk 可在放大/选中区域显示更多本地覆盖圈。

## 2026-06-09 地图 Runtime V3 Interceptor Ammo Cooldown Saturation

- Original prompt: 继续推进项目进度；把“先发制人”式导弹/防空系统继续补成现代世界盒子的可持续武器规则。
- 使用技能：`threejs-3d-game-dev`、`game-playtest`。
- 关联任务：
  - `tasks/done/2026-06-08-map-runtime-v3-total-rebuild-parent.md`
  - `tasks/done/2026-06-08-map-v3-runtime-skeleton.md`
  - `tasks/done/2026-06-08-map-v3-worldbox-pixel-agents.md`
- Subagent：
  - Avicenna `019ea824-fe1a-7fe2-86d3-9de2403baecb` 做只读审计，建议 ammo/cooldown 放在 `WorldEntity.metadata`、不 bump schema、饱和攻击只在 mission 层乘 modifier，并补 battle report / smoke 字段。本轮已采纳，subagent 已关闭。
- 已完成实现：
  - `strategicCoverage` 新增 `STRATEGIC_INTERCEPTOR_DEFAULT_AMMO=4`、`STRATEGIC_INTERCEPTOR_DEFAULT_COOLDOWN_MS=4000`、`STRATEGIC_INTERCEPTOR_MAX_ENGAGEMENTS_PER_STRIKE=4`，并用 `isStrategicInterceptorReady()` 过滤无弹或冷却中的防空阵地。
  - `playerCommandIntentAdapter` 支持战略打击 `salvo_size`，Mission metadata 写入 `salvoSize`，默认 1、上限 8。
  - `completeStrategicStrikeMission()` 在拦截成功和拦截失败但已尝试防空两条路径都会扣除参与防空阵地的弹药，写入冷却、最近拦截 Mission 和时间。
  - 单次导弹交战最多 4 个防空阵地参与，多层防空仍可表现；齐射数量超过 ready interceptor 时通过 `interceptSaturation.modifier` 降低最终拦截概率。
  - Mission battle report、GameLoop diagnostics 和 recent combat events 新增 `interceptorAmmoSpent`、`interceptSaturation`，Playwright 可直接断言库存/齐射已进入真实战报。
  - `gameDiagnostics` 的 `interceptorCoverage` 现在暴露默认 ammo/cooldown，避免候选面板显示空值。
  - `scripts/playwright-map-v3-missile-intercept-smoke.mjs` 真实提交 `salvo_size=3` 战略打击，并断言战报弹药消耗、齐射数量和防空 attack pulse。
- 已验证：
  - `node --check src/game/strategicCoverage.js` 通过。
  - `node --check src/game/totalWarSandboxMissionSystem.js` 通过。
  - `node --check src/services/gameDiagnostics.js` 通过。
  - `node --check src/services/GameLoopController.js` 通过。
  - `node --check src/game/playerCommandIntentAdapter.js` 通过。
  - `node --check scripts/playwright-map-v3-missile-intercept-smoke.mjs` 通过。
  - `npm test -- tests/game/playerCommandIntentAdapter.test.js tests/game/strategicWeaponCatalog.test.js tests/game/totalWarSandboxMissionSystem.test.js` 通过，32 项。
  - `npm test -- tests/services/gameLoopController.test.js tests/map-v3/worldMapV3Runtime.test.js` 通过，26 项。
  - `npm run lint` 通过。
  - `NEXT_PUBLIC_MAP_RUNTIME=v3 npm run build` 通过。
  - 5196 production server 上 `BASE_URL=http://127.0.0.1:5196/silicon-hegemony npm run playwright:map-v3-missile-intercept` 通过：真实 `salvo_size=3` 战略打击触发 4 个防空阵地参与拦截，战报 `interceptorAmmoSpent=4`、`interceptSaturation.incomingMissiles=3`，V3 attack pulse 覆盖发射井和多地块防空阵地。
  - 同一 server 上 `BASE_URL=http://127.0.0.1:5196/silicon-hegemony npm run playwright:map-v3-strategic-missile` 通过，普通战略导弹链路仍可运行。
  - 同一 server 上 `BASE_URL=http://127.0.0.1:5196/silicon-hegemony npm run playwright:map-v3-radar-air-defense` 通过，coverage budget 未回退。
- 当前边界：
  - 防空弹药目前是 metadata 默认库存，还没有经济生产线、补给车或基地补弹逻辑。
  - 冷却是固定 4000ms，尚未接入科技树、雷达质量、指挥链和武器等级。
  - 齐射饱和目前只影响拦截概率，不做多枚导弹的独立轨迹、分批拦截、漏网弹分摊伤害。
  - 下一刀适合接“雷达发现 -> 防空开火授权 -> 弹药补给/生产线”，把武器系统和经济系统进一步融合。

## 2026-06-09 地图 Runtime V3 Radar-Gated Interception

- Original prompt: 继续推进项目进度；沿“雷达发现 -> 防空开火授权 -> 弹药补给/生产线”继续把先发制人导弹系统和现代世界盒子规则咬合起来。
- 使用技能：`threejs-3d-game-dev`、`game-playtest`。
- 关联任务：
  - `tasks/done/2026-06-08-map-runtime-v3-total-rebuild-parent.md`
  - `tasks/done/2026-06-08-map-v3-runtime-skeleton.md`
  - `tasks/done/2026-06-08-map-v3-worldbox-pixel-agents.md`
- Subagent：
  - Pascal `019ea835-0773-7bb1-b55a-5f8bc4c0a59c` 做只读审计，建议拦截弹补给下一刀接 `advanceEconomySimulation()`，用本地 settlement `storage.ammunition` 给同地块防空阵地补弹；本轮未修改补给代码，避免和 radar 授权切片混线。
- 已完成实现：
  - `strategicCoverage` 新增 `resolveStrategicRadarCoverage()`、`selectStrategicRadarCoverageEntries()` 和 `resolveStrategicRadarCoverageForTarget()`。
  - 跨地块 `air_defense_site` 只有在同阵营 radar coverage 发现目标时才参与战略导弹拦截；目标地块内防空保留 `local_fire_control` 自卫能力。
  - `selectStrategicInterceptorCoverageEntries()` 返回 `detectionCoverage`，包含 `detectionKind`、`radarEntityIds`、`radarSourceTerritoryIds` 和 `radarTrackCount`。
  - `completeStrategicStrikeMission()` 的 `MISSILE_INTERCEPTED` event 和 Mission battle report 新增 `radarDetection`，把探测链写进真实规则结果。
  - `GameLoopController.render_game_to_text()` 的 mission / recent combat event diagnostic 暴露 `radarDetection`。
  - `gameDiagnostics.buildStrategicStrikeDiagnosticCandidates()` 输出候选级 `radarDetection`，并在每条 `interceptorCoverage` 上暴露 `detectionKind`、`radarEntityIds` 和 `radarTrackCount`。
  - `scripts/playwright-map-v3-missile-intercept-smoke.mjs` 收紧为必须验证 candidate、battleReport、intercept event 三处都包含 `radar_network` 与 radar ids。
- 已验证：
  - `node --check src/game/strategicCoverage.js` 通过。
  - `node --check src/game/totalWarSandboxMissionSystem.js` 通过。
  - `node --check src/services/gameDiagnostics.js` 通过。
  - `node --check src/services/GameLoopController.js` 通过。
  - `node --check scripts/playwright-map-v3-missile-intercept-smoke.mjs` 通过。
  - `npm test -- tests/game/strategicWeaponCatalog.test.js tests/game/totalWarSandboxMissionSystem.test.js tests/services/gameLoopController.test.js` 通过，34 项。
  - `npm test -- tests/services/gameLoopController.test.js tests/map-v3/worldMapV3Runtime.test.js` 通过，26 项。
  - `npm run lint` 通过。
  - `NEXT_PUBLIC_MAP_RUNTIME=v3 npm run build` 通过。
  - 5196 production server 上 `BASE_URL=http://127.0.0.1:5196/silicon-hegemony npm run playwright:map-v3-missile-intercept` 通过：真实拦截事件记录 `detectionKinds=["local_fire_control","radar_network"]`、`radarTrackCount=6`、6 条 radar tracks 和 4 个防空 attack pulse。
  - 同一 server 上 `BASE_URL=http://127.0.0.1:5196/silicon-hegemony npm run playwright:map-v3-strategic-missile` 通过：普通战略打击仍可走 impact 链路，发射井进入 attack pulse。
  - 同一 server 上 `BASE_URL=http://127.0.0.1:5196/silicon-hegemony npm run playwright:map-v3-radar-air-defense` 通过：coverage layer 保持 `mapV3CoverageRenderedRingCount=10`、`rendererLines=418`。
- 当前边界：
  - Radar detection 目前是 coverage + faction 授权，不含 radar quality、隐身、电子战、地形遮蔽、航线和高度。
  - 同地块防空的 `local_fire_control` 是第一版自卫规则；后续可让雷达损毁、断电、干扰影响本地火控。
  - 拦截弹补给尚未实现；下一刀按 Pascal 建议先做 settlement ammunition stockpile -> 同地块 air-defense interceptor ammo 的低风险经济 tick 补弹。

## 2026-06-09 地图 Runtime V3 Interceptor Economy Resupply

- Original prompt: 继续；沿“弹药补给/生产线”继续把先发制人式导弹系统和现代世界盒子经济系统咬合起来。
- 使用技能：`threejs-3d-game-dev`、`game-playtest`。
- 关联任务：
  - `tasks/done/2026-06-08-map-runtime-v3-total-rebuild-parent.md`
  - `tasks/done/2026-06-08-map-v3-runtime-skeleton.md`
  - `tasks/done/2026-06-08-map-v3-worldbox-pixel-agents.md`
- Subagent：
  - Epicurus `019ea83f-f4d1-72a1-a17e-6a203835630c` 做只读审计，建议补弹验证走 `render_game_to_text()` 的 `strategicStrikeCandidates` / `interceptorCoverage` / `economySummary`，并新增轻量 `interceptorResupplyDiagnostics`，不把本轮验证绑到 UI 文案。本轮已采纳并关闭 subagent。
- 已完成实现：
  - `advanceEconomySimulation()` 在每个 settlement economy tick 中给同地块、同阵营、非死亡/非 disabled、冷却结束的 `air_defense_site` 补拦截弹，补到默认 `4` 发。
  - 补弹消耗 settlement `storage.ammunition`，会更新 `summary.consumed.ammunition` / `summary.deltas.ammunition` / settlement storage，并写 `interceptorAmmoSourceSettlementId`、`interceptorResuppliedAtMs`。
  - 补弹结果写入 `settlement.interceptorResupplySummary`、`economy.bySettlementId[].interceptorResupply` 和 `economy.recent[]` 的 `interceptor_resupply` 事件；后续 tick 即使无补弹，也能保留最近补弹证据。
  - `GameLoopController.render_game_to_text()` 优先读 Redux 当前 game state，避免手动推进后读到旧 React ref；新增/扩展 `interceptorResupplyDiagnostics`，合并 economy recent 与 settlement summary。
  - `window.advanceTime()` 测试钩子改为异步返回 before/after/payload，并在手动推进期间避让自动 tick，Playwright 可稳定推进 economy tick。
  - `gameDiagnostics` 的 `interceptorCoverage` 暴露 `interceptorAmmoSourceSettlementId` 和 `interceptorResuppliedAtMs`。
  - `RealtimeSimulationEngine` clone 策略新增“经济 tick 会补弹的防空实体”可写集合，修复 production browser smoke 中 frozen Redux entity metadata 写入失败。
  - `scripts/playwright-map-v3-missile-intercept-smoke.mjs` 新增补弹闭环断言：拦截后 ammo/cooldown 不会凭空满弹，推进 economy tick 后同一跨地块防空站补回 ready coverage。
- 已验证：
  - `node --check src/game/economyResourceSystem.js`、`src/engine/RealtimeSimulationEngine.js`、`src/services/GameLoopController.js`、`src/services/gameDiagnostics.js`、`scripts/playwright-map-v3-missile-intercept-smoke.mjs` 均通过。
  - `npm test -- tests/game/economyResourceSystem.test.js tests/game/realtimeSimulationEngine.test.js tests/game/totalWarSandboxMissionSystem.test.js tests/services/gameLoopController.test.js` 通过，66 项。
  - `npm test -- tests/game/totalWarSandboxMissionSystem.test.js tests/services/gameLoopController.test.js tests/game/strategicWeaponCatalog.test.js` 通过，34 项。
  - `npm run lint` 通过。
  - `npm run build` 通过。
  - 5197 production server 上 `BASE_URL=http://127.0.0.1:5197/silicon-hegemony npm run playwright:map-v3-missile-intercept` 通过：真实 `salvo_size=3` 拦截事件 `interceptorAmmoSpent=4`，随后 `Thüringen, Germany` 防空站由 `settlement:th_ringen_germany` 补给，ammo 回到 4，`interceptorResuppliedAtMs=20000`。
  - 同一 server 上 `playwright:map-v3-strategic-missile`、`playwright:map-v3-radar-air-defense`、`playwright:map-v3-entity-glyph` 通过，普通导弹链路、coverage budget 和像素小兵 atlas 未回退。
- 当前边界：
  - 本轮只做 settlement ammunition -> 同地块 air-defense 的低风险补弹，不包含补给车 cargo、装卸、道路/补给线、前线仓库或运输中断。
  - 补弹目前按默认 4 发补满，未接科技树、指挥链、维护状态、雷达质量、基地等级和弹种等级。
  - `interceptor_resupply` 暂时只作为 economy diagnostic event，尚未在 HUD/InfoPanel 做玩家可见面板。

## 2026-06-09 SUPPLY_CONVOY Cargo Logistics

- Original prompt: 继续；让类似世界盒子的小兵和现代后勤继续动起来，并把补给车从装饰物推进到真实玩法规则。
- 使用技能：`threejs-3d-game-dev`、`game-playtest`。
- 关联任务：
  - `tasks/done/2026-06-06-production-lines-logistics-core.md`
  - `tasks/done/2026-06-08-map-runtime-v3-total-rebuild-parent.md`
- Subagent：
  - Parfit `019ea85f-a90b-7132-b3c6-04198a8bc2d4` 做只读审计，建议最低风险切片是复用 `SUPPLY_CONVOY` Mission：完成移动时把 `ammunition` 从 source settlement `storage` 转到 target settlement `storage`，后续 economy tick 再复用防空补弹。本轮已采纳并关闭 subagent。
- 已完成实现：
  - `economyResourceSystem.transferSettlementResources()` 新增 settlement 库存转运 helper，默认 `ammunition`、默认请求量 `8`，会按源库存和目标容量截断。
  - `createMissionFromCommandIntent()` 会给 `SUPPLY_CONVOY` 写 `cargoManifest`，并支持玩家/AI intent 透传 `amount` 与 `resourceType`。
  - `SUPPLY_CONVOY` 到达目标地块后执行 cargo transfer：校验源/目标 settlement 仍属于 mission faction，成功则扣源库存、增目标库存、写 Mission `cargoReport` 和补给车 `lastCargoReport`。
  - 转运成功/失败会追加 `supply_cargo_transferred` / `supply_cargo_unavailable` mission event；`RealtimeSimulationEngine` 会转成 `logistics` world event。
  - 新增实时端到端测试：玩家 `MOVE_SUPPLY` 让补给车到达目标城市，目标 settlement 获得弹药，下一 economy tick 目标防空阵地从该 settlement 消耗弹药补满拦截弹。
- 已验证：
  - `npm test -- tests/game/economyResourceSystem.test.js tests/game/totalWarSandboxMissionSystem.test.js tests/game/realtimeSimulationEngine.test.js tests/game/playerCommandIntentAdapter.test.js tests/game/aiCommandIntentAdapter.test.js` 通过，77 项。
  - `npm test -- tests/game/productionLineSystem.test.js tests/store/renderSnapshotSelectors.test.js tests/services/gameLoopController.test.js` 通过，14 项。
  - `npm run lint` 通过。
  - `npm run build` 通过。
  - 5197 production server 上 `BASE_URL=http://127.0.0.1:5197/silicon-hegemony npm run playwright:map-v3-entity-movement` 通过，V3 实体移动链路未回退。
  - 5197 production server 上 `BASE_URL=http://127.0.0.1:5197/silicon-hegemony npm run playwright:map-v3-missile-intercept` 通过，导弹拦截、经济补弹和 V3 attack pulse 未回退。
- 当前边界：
  - 当前是 settlement 库存级装卸，不含道路/补给线、中途 cargo 实体、抢劫/拦截、前线仓库、车辆容量 UI 或多资源配送表单。
  - `supplyLogisticsSystem.js` 仍是未接入主链的后勤 tick 草案；当前主链以 `SUPPLY_CONVOY` Mission 完成事件为准。
  - AI planner 还不会主动根据瓶颈创建补给任务；下一步可以接 P3.8，让本地规则 planner 读取 `resourceShortages` / `cargoReport` 后主动补弹、补燃料、补电。

## 2026-06-09 Local Rule Supply Planner

- Original prompt: 继续；在 AI 可关闭/无 LLM 的前提下，让现代世界盒子里的自动生活/自动战斗/自动后勤继续运作。
- 使用技能：`threejs-3d-game-dev`、`game-playtest`。
- 关联任务：
  - `tasks/done/2026-06-06-production-lines-logistics-core.md`
  - `tasks/done/2026-06-08-map-runtime-v3-total-rebuild-parent.md`
- Subagent：
  - Nash `019ea877-4541-7cf2-904d-44c365ce2189` 做只读审计，确认 P3.8 最低风险路线是收束 `localCommandPlanner -> createFallbackDecision -> submitAiDecision -> SUPPLY_CONVOY`，不改 LLM provider、prompt schema 或新增 Mission type。本轮已采纳并关闭 subagent。
- 已完成实现：
  - `localCommandPlanner` 本地规则优先级保持 `SUPPLY -> ASSAULT -> BUILD -> RECON -> MUSTER`，先检查 settlement 弹药短缺、economy summary 瓶颈和防空拦截弹缺口。
  - 本地规则 `SUPPLY` intent 会选择同 faction、有 `ammunition` 库存、有 idle `SUPPLY_TRUCK` 的源 settlement，向缺弹目标 settlement 派 `SUPPLY_CONVOY`。
  - 新增同 target/resource active convoy 去重；新增近一个 economy tick `cargoReport` cooldown，避免短缺摘要刷新前重复派同一趟补给。
  - `createFallbackDecision()` 在缺 LLM / LLM 关闭时可产出 `SUPPLY` command intent，`submitAiDecision()` 会把它接成真实 `SUPPLY_CONVOY` Mission。
  - `GameLoopController.render_game_to_text()` 暴露 `cargoManifest` / `cargoReport`，便于 browser smoke 直接追踪补给卸货。
  - 新增 `window.requestLocalRuleDecisionForTest()` 测试钩子，浏览器中可构造缺弹 planner 场景，并通过真实 Redux/engine 路径提交 fallback decision。
  - 新增 `scripts/playwright-local-rule-supply-smoke.mjs` 和 `playwright:local-rule-supply`，德国国家开局、V3 地图、LLM 全关，断言本地规则自动派补给车并完成弹药转运。
- 已验证：
  - `node --check src/game/localCommandPlanner.js` 通过。
  - `node --check src/services/GameLoopController.js` 通过。
  - `node --check scripts/playwright-local-rule-supply-smoke.mjs` 通过。
  - `npm test -- tests/game/localCommandPlanner.test.js tests/services/AIServiceController.test.js tests/game/realtimeSimulationEngine.test.js tests/game/economyResourceSystem.test.js tests/game/totalWarSandboxMissionSystem.test.js` 通过，79 项。
  - `npm run lint` 通过。
  - `npm run build` 通过。
  - 5174 production server 上 `npm run playwright:local-rule-supply` 通过：本地规则创建 `mission_00001`，从 `Bayern, Germany` 向 `Baden-Württemberg, Germany` 转运 8 `ammunition`，`cargoReport.ok=true`。
  - in-app Browser 打开 `http://127.0.0.1:5174/silicon-hegemony?mapRuntime=v3` 成功。
- 当前边界：
  - P3.8 当前只完成主动补弹药；主动补燃料、补电、多资源配送表单和前线仓库调度仍未接入。
  - planner 读取的是 settlement/economy 瓶颈摘要，不是逐道路/逐车辆 cargo 实体模拟。
  - Mission 效率尚未读取弹药、燃料、电力短缺；下一刀可把燃料瓶颈接入载具移动/装甲出勤，或把电力瓶颈接入雷达、防空和数据中心。

## 2026-06-09 Fuel Logistics Planner

- Original prompt: 继续；持续完善游戏、加速推进项目进度，并保持 AI 可关闭时本地规则仍能运作。
- 使用技能：`threejs-3d-game-dev`、`game-playtest`。
- 关联任务：
  - `tasks/done/2026-06-06-production-lines-logistics-core.md`
  - `tasks/done/2026-06-08-map-runtime-v3-total-rebuild-parent.md`
- Subagent：
  - Gibbs `019ea88b-98c9-7903-8caf-4e06d46abb99` 做只读审计，确认 fuel 已在 economy catalog/storage/shortage summary 中存在，`SUPPLY_CONVOY` cargo manifest 和 transfer 已支持任意 `RESOURCE_TYPES`，最低风险路线是扩展 local planner 与载具 Mission duration，不新增 Mission type。本轮已采纳并关闭 subagent。
- 已完成实现：
  - `localCommandPlanner` 的 SUPPLY 候选从弹药专用升级为 `ammunition + fuel`，统一读取 `settlement.resourceShortages` 和 `economy.bySettlementId[].shortages`。
  - 保留防空缺弹只影响 ammunition 的特例；fuel candidate 只根据 fuel shortage 和目标库存判断。
  - 本地规则可生成 `resourceType=fuel` 的 `SUPPLY` intent，源 settlement 必须同阵营、有 fuel 库存、有 idle `SUPPLY_TRUCK`。
  - `totalWarSandboxMissionSystem` 新增 fuel logistics modifier：默认 `MOVE_TO_TERRITORY`、`SUPPLY_CONVOY`、`ASSAULT_TERRITORY` 如果分配车辆实体且源地 fuel shortage 达阈值，会写入 `metadata.logisticsModifiers.fuel` 并延长默认 `durationMs`。
  - 显式 `durationMs` 仍作为测试/调试 override，不受 fuel modifier 影响。
  - `SUPPLY_CONVOY` 已可按 `cargoManifest.resourceType=fuel` 转运 fuel，Mission `cargoReport` 和 logistics world event 继续复用原链路。
  - `GameLoopController` 测试钩子新增 `fuel-shortage` 场景；`playwright-local-rule-supply-smoke.mjs` 扩展为同一浏览器局内依次验证 ammunition 与 fuel。
- 已验证：
  - `node --check src/services/GameLoopController.js`、`scripts/playwright-local-rule-supply-smoke.mjs`、`src/game/localCommandPlanner.js`、`src/game/totalWarSandboxMissionSystem.js` 均通过。
  - `npm test -- tests/game/localCommandPlanner.test.js tests/game/totalWarSandboxMissionSystem.test.js` 通过，35 项。
  - `npm test -- tests/game/localCommandPlanner.test.js tests/game/totalWarSandboxMissionSystem.test.js tests/services/AIServiceController.test.js tests/game/realtimeSimulationEngine.test.js tests/game/economyResourceSystem.test.js` 通过，83 项。
  - `npm run lint` 通过。
  - `npm run build` 通过。
  - 5174 production server 上 `npm run playwright:local-rule-supply` 通过：本地规则先创建 ammunition cargo mission，再创建 fuel cargo mission；`mission_00001` 转运 8 `ammunition`，`mission_00002` 转运 8 `fuel`，两者 `cargoReport.ok=true`。
- 当前边界：
  - Fuel shortage 当前只延长载具 Mission 默认时长，不消耗 fuel、不建车辆油箱、道路、抢劫/拦截或前线仓库。
  - 步兵 Mission 不受 fuel modifier 影响；弹药战斗输出、电力雷达/防空/数据中心短缺仍未接入。
  - Prompt schema 仍未扩展 `SUPPLY.resourceType` 说明；本轮只保证 local rules / adapter / mission chain 可运行。

## 2026-06-09 Power Readiness For Strategic Defense

- Original prompt: 继续；持续完善游戏、加速推进项目进度，继续把现代经济资源和“先发制人”式导弹/防空系统咬合起来。
- 使用技能：`threejs-3d-game-dev`、`game-studio:three-webgl-game`。
- 关联任务：
  - `tasks/done/2026-06-06-production-lines-logistics-core.md`
  - `tasks/in-progress/2026-06-06-modern-strategic-missile-and-player-sandbox-tools.md`
  - `tasks/done/2026-06-08-map-runtime-v3-total-rebuild-parent.md`
- Subagent：
  - Kepler `019ea897-2e66-7940-ae5e-7f466fcc5a52` 做只读审计，确认最低风险接线点是 `completeStrategicStrikeMission()` 的最终 `interceptChance`，短缺来源应读取防守方防空阵地所在 settlement 的 `power` shortage，不改 coverage 半径或 ready 过滤。本轮采纳。
- 已完成实现：
  - `strategicCoverage` 新增 `buildStrategicInterceptionPowerReadiness()`，按参与拦截的防空阵地所在 settlement 读取 `power` shortage，输出 `modifier`、`severity`、source settlement/territory 证据。
  - `totalWarSandboxMissionSystem` 的战略导弹拦截概率现在由基础防空概率、齐射饱和 modifier 和 `powerReadiness.modifier` 共同决定，结果写入 battle report 与 `MISSILE_INTERCEPTED` combat event。
  - `gameDiagnostics` 的战略打击候选现在同时暴露 `baseInterceptionChance`、受电力短缺影响后的 `estimatedInterceptionChance` 和 `powerReadiness`，避免诊断预估与真实结算分叉。
  - `GameLoopController.render_game_to_text()` 暴露 mission / recent combat event 的 `powerReadiness`；新增窄口测试钩子 `injectStrategicPowerShortageForTest()`，用于 browser smoke 制造持续电力瓶颈。
  - `playwright-map-v3-missile-intercept-smoke.mjs` 扩展为 power-readiness smoke：给参与拦截的防空阵地制造电力短缺后提交真实玩家 `STRATEGIC_STRIKE`。
- 已验证：
  - `node --check src/game/strategicCoverage.js`、`src/game/totalWarSandboxMissionSystem.js`、`src/services/gameDiagnostics.js`、`src/services/GameLoopController.js`、`scripts/playwright-map-v3-missile-intercept-smoke.mjs` 均通过。
  - `npm test -- tests/game/strategicWeaponCatalog.test.js tests/game/totalWarSandboxMissionSystem.test.js tests/services/gameLoopController.test.js` 通过，39 项。
  - `npm test -- tests/game/strategicWeaponCatalog.test.js tests/game/totalWarSandboxMissionSystem.test.js tests/game/economyResourceSystem.test.js tests/services/gameLoopController.test.js tests/services/AIServiceController.test.js tests/game/realtimeSimulationEngine.test.js tests/game/localCommandPlanner.test.js` 通过，97 项。
  - `npm run lint` 通过。
  - `npm run build` 通过。
  - 5174 production server 上 `npm run playwright:map-v3-missile-intercept` 通过：真实浏览器中 `powerReadiness.modifier=0.45`，`interceptChance=0.324`，导弹拦截、radar network、V3 防空 attack pulse 和防空补弹闭环均未回退。
- 当前边界：
  - 电力短缺第一版只降低战略防空拦截效率，不影响 coverage ring 半径、radar 授权布尔门槛、防空建筑 disabled 状态、导弹发射平台可用性、数据中心算力或 AI 调度。
  - Browser smoke 的 `injectStrategicPowerShortageForTest()` 是测试钩子，不是玩家可见工具；正式玩法仍需要生产线调整、补电 planner、停电事件和 UI 告警。
  - 下一刀适合做 P3.8.3：本地规则主动补电，并把 power shortage 继续接入 radar quality / data center / AI scheduler。

## 2026-06-09 Local Rule Power Supply Planner

- Original prompt: 继续；持续推进现代世界盒子/先发制人/经济后勤融合，保证 AI 关闭时游戏仍能自动运作。
- 使用技能：`threejs-3d-game-dev`、`game-playtest`。
- 关联任务：
  - `tasks/done/2026-06-06-production-lines-logistics-core.md`
  - `tasks/done/2026-06-08-map-runtime-v3-total-rebuild-parent.md`
- Subagent：
  - Arendt `019ea8a9-932b-7b60-ac46-d368dca39003` 做只读审计，确认主动补电首版应复用 `localCommandPlanner -> createFallbackDecision -> submitAiDecision -> SUPPLY_CONVOY -> transferSettlementResources()`，不新增 Mission type、不改 economy production、不扩展 LLM prompt schema。本轮已采纳并关闭。
- 已完成实现：
  - `localCommandPlanner` 的 SUPPLY 候选扩展为 `ammunition + fuel + power`；power candidate 读取 settlement/economy 的 `resourceShortages.power`，源 settlement 需要有 `storage.power` 和 idle `SUPPLY_TRUCK`。
  - `getSupplyResourceName()` 补齐 `power/电力` 文案，fallback/local rules reason 能明确显示运输电力。
  - `GameLoopController.preparePlannerScenarioForTest()` 支持 `power-shortage`，浏览器测试钩子可构造真实缺电 planner 场景。
  - `GameLoopController.render_game_to_text()` 新增 `latestLogisticsEvents`，避免大量 economy shortage event 把 logistics cargo event 挤出 `latestEvents` 前 5 条。
  - `scripts/playwright-local-rule-supply-smoke.mjs` 扩展为同一真实浏览器局内依次验证 ammunition、fuel、power 三种补给，断言 `SUPPLY_CONVOY` manifest、cargoReport 和 logistics world event。
  - 新增电力窄口测试：planner 直接输出 `SUPPLY power`，fallback decision 创建电力补给 Mission，`SUPPLY_CONVOY` 可转运 power，`transferSettlementResources(power)` 遵守 `POWER` storage cap。
- 已验证：
  - `node --check src/game/localCommandPlanner.js`、`node --check src/services/GameLoopController.js`、`node --check scripts/playwright-local-rule-supply-smoke.mjs` 通过。
  - `npm test -- tests/game/localCommandPlanner.test.js` 通过，12 项。
  - `npm test -- tests/game/localCommandPlanner.test.js tests/game/totalWarSandboxMissionSystem.test.js tests/services/AIServiceController.test.js tests/game/realtimeSimulationEngine.test.js tests/game/economyResourceSystem.test.js tests/services/gameLoopController.test.js` 通过，90 项。
  - `npm test -- tests/game/localCommandPlanner.test.js tests/game/totalWarSandboxMissionSystem.test.js tests/game/economyResourceSystem.test.js tests/services/gameLoopController.test.js` 通过，53 项。
  - `npm run lint` 通过。
  - `npm run build` 通过。
  - 5174 production server 上 `npm run playwright:local-rule-supply` 通过：本地规则依次创建 `mission_00001`、`mission_00002`、`mission_00003`，分别转运 8 `ammunition`、8 `fuel`、8 `power`，三者 `cargoReport.ok=true`，V3 runtime 正常。
- 当前边界：
  - 主动补电当前是 settlement storage 级 `power` cargo transfer，不是电网潮流、道路输电、储能、停电恢复或城市电网拓扑。
  - Power shortage 已影响战略防空拦截效率；radar quality、data center compute、AI scheduler 电力瓶颈仍留给 P3.6.2/P3.6.3。
  - Prompt schema 仍未扩展 `SUPPLY.resourceType` 说明；本轮只保证 local rules / fallback / mission chain 在 LLM 关闭时可运行。

## 2026-06-09 Radar Power Quality

- Original prompt: 继续；持续完善游戏，加速推进项目进度，并分配任务给 subagent。
- 使用技能：`threejs-3d-game-dev`、`game-playtest`。
- 关联任务：
  - `tasks/done/2026-06-06-production-lines-logistics-core.md`
  - `tasks/done/2026-06-08-map-runtime-v3-total-rebuild-parent.md`
- Subagent：
  - Fermat `019ea8b6-ccd9-76b2-b249-414ca7d1d5c6` 做只读审计，确认 `radar_network` 授权由 coverage 阶段决定，P3.6.2 最低风险应作为预警质量 modifier 接入最终拦截概率，不改 coverage 半径、radar 授权布尔、local fire-control、ready interceptor 或 V3 coverage ring。本轮已采纳并关闭。
- 已完成实现：
  - `strategicCoverage` 新增 `buildStrategicRadarPowerQuality()`，读取参与 `radar_network` 的 radar source territory 的 `power` shortage，输出 `modifier`、`severity`、source settlement/territory 和 radar track 证据。
  - `buildStrategicRadarPowerQuality()` 复用 settlement/economy shortage 语义，但与 `powerReadiness` 分开报告：前者代表 radar/warning quality，后者代表防空阵地供电 readiness。
  - `totalWarSandboxMissionSystem` 的 `STRATEGIC_STRIKE` 最终 `interceptChance` 现在乘上 `radarPowerQuality.modifier`；结果写入 Mission battle report 和 `MISSILE_INTERCEPTED` combat event。
  - `gameDiagnostics.buildStrategicStrikeDiagnosticCandidates()` 把 `radarPowerQuality` 纳入 `estimatedInterceptionChance`，并在 `interceptorCoverage` 暴露 `radarSourceTerritoryIds`。
  - `GameLoopController.render_game_to_text()` 在 mission diagnostics 和 recent combat events 中暴露 `radarPowerQuality`。
  - `playwright-map-v3-missile-intercept-smoke.mjs` 会给防空源和 radar source 都注入 power shortage，并断言候选、battleReport、intercept event 三处均记录 `radarPowerQuality.modifier < 1`。
- 已验证：
  - `node --check src/game/strategicCoverage.js`、`node --check src/game/totalWarSandboxMissionSystem.js`、`node --check src/services/gameDiagnostics.js`、`node --check src/services/GameLoopController.js`、`node --check scripts/playwright-map-v3-missile-intercept-smoke.mjs` 均通过。
  - `npm test -- tests/game/strategicWeaponCatalog.test.js tests/game/totalWarSandboxMissionSystem.test.js tests/services/gameLoopController.test.js` 通过，42 项。
  - `npm test -- tests/game/strategicWeaponCatalog.test.js tests/game/totalWarSandboxMissionSystem.test.js tests/game/economyResourceSystem.test.js tests/game/realtimeSimulationEngine.test.js tests/services/gameLoopController.test.js tests/services/AIServiceController.test.js tests/game/localCommandPlanner.test.js` 通过，103 项。
  - `npm run lint` 通过。
  - `npm run build` 通过。
  - 5174 production server 上 `npm run playwright:map-v3-missile-intercept` 通过：真实浏览器中 `powerReadiness.modifier=0.45`、`radarPowerQuality.modifier=0.55`、最终 `interceptChance=0.178`，导弹拦截、radar network、V3 防空 attack pulse 和经济补弹闭环均未回退。
- 当前边界：
  - Radar power quality 当前只影响跨地块 `radar_network` 预警质量，不改变 coverage ring 半径、radar coverage 选择、local fire-control 自卫、防空弹药/cooldown ready 判定或 V3 coverage 渲染预算。
  - 这不是数据中心算力/AI scheduler 电力瓶颈；P3.6.3 仍待接入。
  - `force_intercept` 仍只在存在合法 interceptor 时保证拦截，不会凭空授权。

## 2026-06-09 AI Compute Power Readiness

- Original prompt: 继续。
- 使用技能：`threejs-3d-game-dev`、`game-playtest`。
- 关联任务：
  - `tasks/done/2026-06-06-production-lines-logistics-core.md`
  - `tasks/done/2026-06-08-map-runtime-v3-total-rebuild-parent.md`
- Subagent：
  - Dewey `019ea8c3-6005-7003-9d55-dec4479c8531` 做只读审计，确认 P3.6.3 最低风险路线是让 `_updateAiEligibility()` 派生 `effectiveEligibleAtMs`，复用 economy summary，不碰 LLM provider、prompt、fallback、本地规则结构、玩家 guard、并发上限或生产线效率算法。本轮已采纳并关闭。
- 已完成实现：
  - 新增 `src/game/aiComputeReadiness.js`，读取 faction `power/compute` shortage 和 `data_center` 产线的 `power` bottleneck，输出 `modifier`、`extraDelayMs`、`effectiveEligibleAtMs`、source settlement 证据。
  - `RealtimeSimulationEngine._updateAiEligibility()` 现在在基础 `cooldownUntilMs` 之外叠加 AI compute readiness delay；严重缺电/算力时最大额外延迟 12 秒，最低吞吐 modifier 0.35。
  - `saveGameStorage` 会清理 `aiComputeReadiness` 派生字段，避免把诊断对象保存成长期 schema。
  - `GameLoopController` 新增 `injectAiComputePowerShortageForTest()` 和 smoke 专用 AI scheduler suspend 旗标；`render_game_to_text()` 可直接读到 `aiStates[].aiComputeReadiness`。
  - 新增 `scripts/playwright-ai-compute-readiness-smoke.mjs` 和 `npm run playwright:ai-compute-readiness`，在真实 V3 页面验证 AI scheduler delay。
- 已验证：
  - `node --check src/game/aiComputeReadiness.js`、`src/engine/RealtimeSimulationEngine.js`、`src/services/GameLoopController.js`、`src/services/saveGameStorage.js`、`scripts/playwright-ai-compute-readiness-smoke.mjs` 通过。
  - `npm test -- tests/game/aiComputeReadiness.test.js tests/game/realtimeSimulationEngine.test.js tests/services/gameLoopController.test.js tests/services/AIServiceController.test.js tests/services/saveGameStorage.test.js` 通过，52 项。
  - `npm test` 通过，329 项。
  - `npm run lint` 通过。
  - `npm run build` 通过。
  - 5174 production server 上 `npm run playwright:ai-compute-readiness` 通过：真实浏览器中 `faction_2` 在 `cooldownUntilMs=1000` 时因 `aiComputeReadiness.extraDelayMs=12000` 保持 `idle`，到 `effectiveEligibleAtMs=13000` 后进入 `ready`。
- 当前边界：
  - P3.6.3 当前只延后 AI scheduler ready，不拒绝 proposal、不消耗 settlement `compute`、不重写数据中心产线效率，不扩展 prompt schema，也不改变 AI 关闭时的本地规则和普通模拟链路。
  - `__siliconHegemonySuspendAiSchedulerForTest` 只用于 Playwright smoke，不是玩家可见开关；正式 AI 开关仍由现有 AI 配置控制。

## 2026-06-09 Assault Ammunition Readiness

- Original prompt: 继续。
- 使用技能：`threejs-3d-game-dev`、`game-playtest`。
- 关联任务：
  - `tasks/done/2026-06-06-production-lines-logistics-core.md`
  - `tasks/done/2026-06-08-map-runtime-v3-total-rebuild-parent.md`
- Subagent：
  - Carson `019ea8e1-7f6a-7123-8e8a-9df507e27cfd` 做只读审计，确认 P3.4 最低风险路线是让 ASSAULT 读取源地 `ammunition` shortage 并降低攻击方有效伤害；不要减少射击次数，不要读取目标地/防守方短缺。本轮已采纳并关闭。
- 已完成实现：
  - `totalWarSandboxMissionSystem` 新增 ASSAULT `ammunitionReadiness`：running/completion 交火都会从 Mission 源地 settlement/economy 读取 `ammunition` shortage。
  - 弹药短缺会把 severity 转成 `damageModifier`，在 armor 计算前降低攻击方命中后的伤害；severity=1 时当前最低系数为 `0.45`。
  - `ammunitionReadiness` 写入 battle report、hit/shot combat event、mission diagnostics 和 latest battle report diagnostics，包含 source settlement/territory 与 combat entity 证据。
  - `calculateCombatDamage()` 支持可选 damage modifier；未传时保持旧行为。
  - 新增 `src/services/gameLoopTestScenarios.js`，拆出 ASSAULT 候选与缺弹测试场景 helper；`GameLoopController` 新增 `injectAssaultAmmunitionShortageForTest()`。
  - `scripts/playwright-assault-smoke.mjs` 扩展为真实浏览器缺弹突击 smoke：提交玩家 ASSAULT 后，断言地图行军/交火层正常，并验证 `ammunitionReadiness.applies=true`、`damageModifier<1`。
- 已验证：
  - `node --check src/game/totalWarSandboxMissionSystem.js`、`src/services/GameLoopController.js`、`src/services/gameLoopTestScenarios.js`、`scripts/playwright-assault-smoke.mjs` 通过。
  - `npm test -- tests/services/gameLoopController.test.js tests/game/totalWarSandboxMissionSystem.test.js tests/game/economyResourceSystem.test.js` 通过，45 项。
  - `npm test` 通过，332 项。
  - `npm run lint` 通过。
  - `npm run build` 通过。
  - 5174 production server 上 `npm run playwright:assault` 通过：真实页面中 `Niedersachsen, Germany -> Brandenburg, Germany` 的玩家 ASSAULT 验证了源地缺弹火力降低，且地图行军/交火和单 canvas 未回退。
- 当前边界：
  - P3.4 当前只降低 ASSAULT 攻击方伤害，不消耗 settlement 弹药库存、不减少 shot count、不改变 fireRate/accuracy、不模拟持续弹药补给。
  - 目标地或防守方弹药短缺不会影响攻击方输出；防守方火力短缺和弹药库存消耗应作为后续更细兵种/武器系统切片。
  - `injectAssaultAmmunitionShortageForTest()` 是 Playwright/开发测试钩子，不是玩家可见沙盒工具。

## 2026-06-09 Player Production Focus Control

- Original prompt: 继续。
- 使用技能：`threejs-3d-game-dev`、`game-playtest`。
- 关联任务：
  - `tasks/done/2026-06-06-production-lines-logistics-core.md`
  - `tasks/done/2026-06-08-map-runtime-v3-total-rebuild-parent.md`
- Subagent：
  - Goodall `019ea8f3-9fc5-76c3-a5ec-2936b4d0729c` 做只读审计，确认玩家生产线取向应保存在 settlement 本体，按 line type 权重重排槽位并归一，由 economy tick 生成应用事件，不走 Mission，不依赖 AI。本轮已采纳并关闭。
- 已完成实现：
  - 新增 `productionFocusSystem`，提供 `balanced / war_supply / logistics_fuel / digital_compute / civilian_relief` 预设和旧别名兼容。
  - `productionLineSystem` 按 focus 权重重排生产线槽位，并回收 rounding drift，保持总槽位稳定。
  - `totalWarSandboxSchema.createSettlement()` 保留 `productionLineFocus`，作为玩家生产取向 truth source。
  - `economyResourceSystem` 在 focus signature 变化时记录 `production_focus_applied`，并由 `RealtimeSimulationEngine` 桥接为 economy world event。
  - `RealtimeSimulationEngine` 新增玩家 direct action `ADJUST_PRODUCTION_FOCUS`，不走 Mission，不需要工程单位，不依赖 AI。
  - `PlayerActionPanel` 经济组新增“调整生产线”入口，支持城市选择和预设选择；中英文文案补齐。
  - 新增 `scripts/playwright-production-focus-smoke.mjs` 和 `playwright:production-focus`。
- 已验证：
  - `node --check src/game/productionFocusSystem.js`、`src/game/productionLineSystem.js`、`src/game/economyResourceSystem.js`、`src/game/totalWarSandboxSchema.js`、`src/engine/RealtimeSimulationEngine.js` 通过。
  - `node --check scripts/playwright-production-focus-smoke.mjs` 通过。
  - `node --experimental-specifier-resolution=node --test tests/game/productionLineSystem.test.js tests/game/economyResourceSystem.test.js tests/game/actionValidation.test.js tests/game/playerCommandIntentAdapter.test.js tests/game/totalWarSandboxSchema.test.js tests/game/realtimeSimulationEngine.test.js tests/game/playerActionCatalog.test.js` 通过 77 项。
  - `npm test` 通过 337 项。
  - `npm run lint` 通过。
  - `npm run build` 通过。
  - 5175 dev server 上 `BASE_URL=http://127.0.0.1:5175/silicon-hegemony npm run playwright:production-focus` 通过：真实浏览器中 `Alajuela, Costa Rica` 成功切到 `war_supply`，并出现 economy world event。
- 当前边界：
  - 第一版是预设式生产结构重排，不是逐线滑杆、逐工厂实体排班或长期生产计划。
  - focus 只改变生产线 slots 结构，不直接乘 output，所以不会凭空增产。
  - 后续可让 local rules / AI 根据战争态势和 shortage 自动建议或执行 focus，但当前玩家 direct action 已经在 AI 关闭时可运行。

## 2026-06-09 Assault Fuel Readiness

- Original prompt: 继续。
- 使用技能：`threejs-3d-game-dev`、`game-playtest`。
- 关联任务：
  - `tasks/done/2026-06-06-production-lines-logistics-core.md`
  - `tasks/done/2026-06-08-map-runtime-v3-total-rebuild-parent.md`
- Subagent：
  - Aristotle `019ea913-8619-77c2-8464-c1b91d1536b6` 做只读审计，确认 P3.5 最低风险路线是让 ASSAULT 读取源地 `fuel` shortage 并降低攻击方 vehicle 出勤火力；不要改 economy 账本、不要拒绝车辆分配、不要影响步兵或防守方。本轮已采纳并关闭。
- 已完成实现：
  - `totalWarSandboxMissionSystem` 新增 ASSAULT `fuelReadiness`：running/completion 交火都会从 Mission 源地 settlement/economy 读取 `fuel` shortage。
  - fuel severity 会转为 vehicle-only `sortieModifier` / `damageModifier`；severity=1 时当前最低系数为 `0.5`，与弹药 `ammunitionReadiness` 乘算。
  - `fuelReadiness` 写入 battle report、攻击方 combat event、mission diagnostics、recent combat events 和 latest battle report diagnostics。
  - 纯步兵不受缺油火力惩罚；目标地 fuel shortage 不影响攻击方。
  - `GameLoopController.render_game_to_text()` 暴露 fuel readiness；ASSAULT smoke 场景 helper 会在缺油场景下按需注入测试专用坦克，避免真实初始局没有装甲单位导致 smoke 漂移。
  - `scripts/playwright-assault-smoke.mjs` 扩展为缺弹+缺油真实浏览器 smoke，断言 `ammunitionReadiness.applies=true`、`fuelReadiness.applies=true`、`sortieModifier<1`。
- 已验证：
  - `node --check src/game/totalWarSandboxMissionSystem.js src/services/GameLoopController.js src/services/gameLoopTestScenarios.js scripts/playwright-assault-smoke.mjs` 通过。
  - `node --experimental-specifier-resolution=node --test tests/game/totalWarSandboxMissionSystem.test.js tests/game/realtimeSimulationEngine.test.js` 通过 71 项。
  - `npm test` 通过 341 项。
  - `npm run lint` 通过。
  - `npm run build` 通过。
  - 5175 dev server 上 `MAP_RUNTIME=v3 ASSAULT_SMOKE_SCREENSHOT_PATH=.codex/total-war-v3-fuel-readiness-assault.png BASE_URL=http://127.0.0.1:5175/silicon-hegemony npm run playwright:assault` 通过：真实浏览器中 `Niedersachsen, Germany -> Bremen, Germany` 的玩家 ASSAULT 验证了源地缺弹与缺油装甲出勤惩罚，V3 行军/交火和单 canvas 正常。
  - `next build` 后曾导致运行中的 dev server `.next` 失配而 500；已重启 5175 dev server 并确认 `http://127.0.0.1:5175/silicon-hegemony?mapRuntime=v3` 返回 HTTP 200。
- 当前边界：
  - P3.5 当前只降低 ASSAULT 攻击方 vehicle 火力，并延续既有 fuel shortage Mission duration multiplier；不消耗 fuel 库存、不模拟油箱、道路、前线油料仓库、车辆抛锚或防守方 fuel readiness。
  - `injectAssaultAmmunitionShortageForTest()` 的缺油坦克注入只用于 Playwright/开发测试，不是玩家可见沙盒工具。

## 2026-06-09 Map V3 Code Default Cutover

- Original prompt: 继续。
- 使用技能：`threejs-3d-game-dev`、`game-playtest`。
- 关联任务：
  - `tasks/done/2026-06-08-map-runtime-v3-total-rebuild-parent.md`
  - `tasks/done/2026-06-08-map-v3-default-smoke-gate.md`
  - `tasks/done/2026-06-08-map-v3-next-slice-readiness.md`
- Subagent：
  - Cicero `019ea928-1f9c-78d0-8db3-8f3b61018af1` 做只读审计，确认默认 fallback 仍是 legacy，且 `playwright:military-perf` / `playwright:action` / 通用 map smoke 仍有旧 runtime 断言。本轮已采纳并关闭。
- 已完成实现：
  - `GameMap.jsx` 默认 runtime 从 `legacy` 改为 `v3`；仍保留 `NEXT_PUBLIC_MAP_RUNTIME=v2/v3`、`?mapRuntime=v2/v3/legacy`、`SILICON_HEGEMONY_MAP_RUNTIME=v2/v3/legacy` 回归/逃生路径。
  - `WorldMapV3Runtime.readDebug()` 暴露 `totalWarConstructionSites`、`rendersTotalWarConstructionSites`、`mapMode`、`selectedTerritoryId`、`hoveredTerritoryId`。
  - `playwright:action` 支持 `MAP_RUNTIME` 与默认代码路径，并能在 V3 下验证 BUILD 施工现场、完成事件和单 canvas。
  - `playwright:military-perf` 增加 V3 分支，验证像素战略平面、无 global polygon/fill mesh、军事模式切换、拖动 reduced LOD 和 draw/line/point 预算。
  - `playwright:map` 增加 V3 分支，验证首局像素平面、军事模式、真实地块点击、缩放后拖动灵敏度下降、拖动 reduced LOD 和 canvas 非空。
  - `playwright:world-lod` 兼容默认 V3；V3 下验证默认地图拖动 LOD 和高缩放灵敏度联动。
- 已验证：
  - `node --check` 覆盖 4 个 Playwright 脚本和 `src/map-v3/WorldMapV3Runtime.js`，通过。
  - `npm test -- tests/map-v3/worldMapV3Runtime.test.js tests/three/totalWarSandboxDescriptors.test.js tests/store/renderSnapshotSelectors.test.js` 通过 35 项。
  - `npm test` 通过 341 项。
  - `npm run lint` 通过。
  - `npm run build` 在无 `NEXT_PUBLIC_MAP_RUNTIME=v3` 情况下通过。
  - 默认路径（清理 `MAP_RUNTIME` / `NEXT_PUBLIC_MAP_RUNTIME`）下，5175 dev server 通过：`playwright:map-v3-default-gate`、`playwright:action`、`playwright:military-perf`、`playwright:map`、`playwright:world-lod`、`playwright:assault`、`playwright:smoke`。
  - default gate 输出 `buildDefaultRuntimeSignal=code-default-or-unknown`、`mapRuntime=v3`、初始 `rendererDrawCalls=8` / `rendererTriangles=2`，高缩放拖动 `dragSensitivity=0.177`、reduced LOD `rendererDrawCalls=1` / `rendererLines=0` / `rendererPoints=0`。
  - 显式 `MAP_RUNTIME=v3` 回归下，5175 dev server 通过：`playwright:action`、`playwright:military-perf`、`playwright:assault`。
- 当前边界：
  - P5 默认切换已完成；`GpuGlobeMap.jsx` / V2 bridge 仍作为显式回归和 escape hatch 保留。
  - 后续 P5 继续做 legacy 移出或删除，以及旧 high global boundary / dense fill 热路径清理。
  - P4 local detail chunks 仍未完成；高缩放局部边界/道路/建筑 footprint 是默认 V3 之后的下一批地图质量项。

## 2026-06-09 Legacy GpuGlobeMap Isolation

- Original prompt: 继续。
- 使用技能：`threejs-3d-game-dev`、`game-playtest`。
- 关联任务：
  - `tasks/done/2026-06-08-map-runtime-v3-total-rebuild-parent.md`
- Subagent：
  - Socrates `019ea93e-779d-79f2-9bb5-9914bf4442f1` 做只读审计，确认最小安全切片是把 `GpuGlobeMap.jsx` 移入 `src/components/legacy/`，保留 `?mapRuntime=legacy` / localStorage legacy 逃生口，并先不要删除 dense fill/high boundary 资产。本轮已采纳并关闭。
- 已完成实现：
  - `src/components/GpuGlobeMap.jsx` 移动到 `src/components/legacy/GpuGlobeMap.jsx`，内部相对 import 改为 `../../...`。
  - `GameMap.jsx` legacy 分支改用 `next/dynamic` 动态加载旧地图，`ssr:false`，默认 V3 入口不再静态 import 旧 R3F globe。
  - 保留 `v3` 默认、`v2` bridge、`legacy` escape hatch 三条 runtime 路径。
  - `scripts/playwright-map-high-zoom-probe.mjs` 修复 legacy runtime 判定，把旧地图 debug 缺省 `mapRuntime` 视为 `legacy`。
- 已验证：
  - `npm run lint` 通过。
  - `npm test -- tests/map-v3/worldMapV3Runtime.test.js tests/store/renderSnapshotSelectors.test.js tests/game/mapGeometryCache.test.js` 通过 37 项。
  - `npm run build` 通过。
  - 5175 dev server 默认 V3：`BASE_URL=http://127.0.0.1:5175/silicon-hegemony npm run playwright:map-v3-default-gate` 通过。
  - 5175 dev server 默认主流程：`npm run playwright:smoke` 通过。
  - 5175 dev server legacy 回退：`MAP_RUNTIME=legacy npm run playwright:map-high-zoom` 通过；输出确认旧高成本路径仍在 legacy，`fillTriangleCount=1284170`、高缩放 normal `rendererLines=91399`、拖动 reduced LOD `rendererLines=18280`。
  - 5175 dev server V2 回退：`npm run playwright:map-v2` 通过。
- 当前边界：
  - P5 的 `GpuGlobeMap.jsx` 移入 legacy 已完成。
  - 旧 high global boundary / dense fill 热路径尚未删除；当前只是从默认 V3 入口隔离，仍服务 legacy runtime 和 `map:geometry` 构建脚本。
  - 下一刀建议先把 `requestGeometryRenderCache()` 标记为 legacy-only 并增加默认 V3 不触发 render cache 的 smoke/diagnostic，再考虑删除 fill/high-boundary 资产与对应单测。

## 2026-06-09 Map V3 Legacy Heavy Geometry Gate

- Original prompt: 继续。
- 使用技能：`threejs-3d-game-dev`、`game-playtest`。
- 关联任务：
  - `tasks/done/2026-06-08-map-runtime-v3-total-rebuild-parent.md`
- Subagent：
  - Gauss `019ea947-c98d-71a3-8d05-20e470a471be` 做只读审计，确认默认 `mapRuntime=v3` 不会触发旧 render cache；旧重资产入口来自 legacy `GpuGlobeMap` 挂载后调用 `requestGeometryRenderCache()`，再进入 `loadMapGeometryRenderCacheFromCatalog()`。
- 已完成实现：
  - `TerritoryGeometryContext.requestGeometryRenderCache()` 标记为 legacy globe-only，明确该入口会加载 dense fill 和 high-boundary render assets。
  - `scripts/playwright-map-v3-default-gate-smoke.mjs` 新增 network request gate，默认 V3 禁止请求旧 render geometry assets：`boundary-positions-*`、center buffers、`fill-positions.f32.bin`、`fill-territory-indexes.u32.bin`、`picking-buckets.json`。
  - Default gate 输出实际 geometry request summary，便于现场直接看到默认 V3 是否只走轻量 catalog。
- 已验证：
  - `node --check scripts/playwright-map-v3-default-gate-smoke.mjs` 通过。
  - `npm test -- tests/game/mapGeometryCache.test.js tests/map-v3/worldMapV3Runtime.test.js tests/store/renderSnapshotSelectors.test.js` 通过 37 项。
  - `npm run lint` 通过。
  - `npm run build` 通过。
  - 5198 production server 默认 V3：`BASE_URL=http://127.0.0.1:5198/silicon-hegemony npm run playwright:map-v3-default-gate` 通过；`geometryRequests=["map-geometry-manifest.json","territory-catalog.json","territory-ids.json"]`，`legacyRenderGeometryRequestCount=0`。
  - 5198 production server 默认主流程：`BASE_URL=http://127.0.0.1:5198 npm run playwright:smoke` 通过。
  - 5198 production server legacy 回退：`MAP_RUNTIME=legacy BASE_URL=http://127.0.0.1:5198 npm run playwright:map-high-zoom` 通过，旧热路径仍只在 legacy 出现：`fillTriangleCount=1284170`、高缩放 normal `rendererLines=91399`。
- 当前边界：
  - 默认 V3 已有硬门禁阻止旧 high boundary / dense fill 路径回流。
  - 旧 render cache 和资产尚未删除；删除前需要先废弃或重写 legacy runtime、legacy smoke、`map:geometry` 构建输出和依赖 full render cache 的测试。

## 2026-06-09 Map V3 Local Facility Detail Layer

- Original prompt: 继续。
- 使用技能：`threejs-3d-game-dev`、`game-playtest`。
- 关联任务：
  - `tasks/done/2026-06-08-map-runtime-v3-total-rebuild-parent.md`
- Subagent：
  - Mill `019ea950-3bfa-7700-a2f9-81abe9d6bff2` 做只读审计，确认 P4 local detail 首版应使用独立静态 `Points` 层，主源为 building entities，settlement 仅做补充，不复用旧 boundary/fill/geometry。
- 已完成实现：
  - `WorldMapV3Runtime` 新增 `pixel-local-facility-points-v1` 局部设施点层，使用 reusable dynamic buffer 和 `THREE.PointsMaterial`，保持单 draw call 级别。
  - 局部层只在 `zoomPercent >= 72` 且 normal LOD 下可见；拖动 reduced LOD 自动隐藏，避免高缩放拖动再次卡顿。
  - 局部层按当前视域 chunk key 选点，默认 point budget 为 900，debug 暴露 `activeChunkCount`、`mapV3LocalDetailCounts`、`mapV3LocalDetailPointCount`、`mapV3LocalDetailDrawPointCount`、`mapV3LocalDetailTypeCounts`、`rendersMapV3LocalDetails`。
  - `buildMapV3LocalDetailPointBuffers()` 过滤 dead 和非 building entity，消费 entity 显式经纬度/local offset 或 territory fallback，并把 settlement 作为城市据点补充点。
  - `playwright:map-v3-default-gate` 增加局部层门禁：低缩放不可见，高缩放可见且点数在预算内，拖动时隐藏并保持 `rendererPoints=0`，旧 geometry 请求仍为 0。
- 已验证：
  - `node --check src/map-v3/WorldMapV3Runtime.js tests/map-v3/worldMapV3Runtime.test.js scripts/playwright-map-v3-default-gate-smoke.mjs` 通过。
  - `npm test -- tests/map-v3/worldMapV3Runtime.test.js tests/store/renderSnapshotSelectors.test.js` 通过 30 项。
  - `npm run lint` 通过。
  - `npm run build` 通过。
  - 5201 production server 默认 V3：`BASE_URL=http://127.0.0.1:5201/silicon-hegemony npm run playwright:map-v3-default-gate` 通过；低缩放 `mapV3LocalDetailVisible=false`，98% 高缩放后 `mapV3LocalDetailPointCount=280` / `chunkCount=10`，拖动中 `rendererDrawCalls=1` / `rendererLines=0` / `rendererPoints=0`，旧 geometry request 仍为 0。
- 当前边界：
  - P4 已完成 chunk index 和 viewport chunk loader 的第一版，但内容是设施/据点 point layer。
  - selected territory neighborhood chunk、道路/建筑 footprint/local polygon boundary、local picking 尚未完成。
  - 5201 是本轮用于验证当前 production build 的独立预览端口；之前 5198 在 build 后出现旧服务 chunk 失配导致页面空白，未作为失败代码证据。

## 2026-06-09 Map V3 Local Detail Picking

- Original prompt: 继续。
- 使用技能：`threejs-3d-game-dev`、`game-playtest`。
- 关联任务：
  - `tasks/done/2026-06-08-map-runtime-v3-total-rebuild-parent.md`
- Subagent：
  - Jason `019ea95e-9400-7980-af62-fdec0e542372` 做只读审计，确认 local detail picking 应新增独立 `readLocalDetailPickTargets()`，不污染现有 territory center `pickTargets` 契约；本轮已采纳并关闭。
- 已完成实现：
  - `WorldMapV3Runtime` 新增高缩放局部设施命中：先按屏幕半径命中 `localDetailPickTargets`，再 fallback 到 territory center。
  - Runtime debug 新增 `hoveredLocalDetail`、`lastClickedLocalDetail`、`mapV3LocalDetailPickTargetCount`、`mapV3LocalDetailPickTargets`，并把 picking mode 改为 `cpu-local-detail-then-nearest-center-90ms`。
  - `MapRuntimeV3Bridge` 的 sandbox tools 暴露 `localDetailPickTargets`、`hoveredLocalDetail`、`lastClickedLocalDetail`；点击设施后仍通过所属 `territoryId` 进入现有选择和 `DEPLOY_ENTITY` 草案链路。
  - `buildMapV3LocalDetailPointBuffers()` 为设施点输出 `pickKind/detailId/id/type/kind/source/territoryId/chunkId/x/y/owner/factionId`，低缩放和 reduced LOD 下 pick targets 返回空数组。
  - `playwright:map-v3-default-gate` 新增真实设施 hover/click/投放断言，并验证拖动期间 `localDetailPickTargets=[]`、拖动后恢复。
- 已验证：
  - `node --check src/map-v3/WorldMapV3Runtime.js tests/map-v3/worldMapV3Runtime.test.js scripts/playwright-map-v3-default-gate-smoke.mjs` 通过。
  - `node --check src/components/MapRuntimeV3Bridge.jsx` 因 Node 不识别 `.jsx` 扩展无法执行，已由 `npm run lint` 和 `npm run build` 覆盖。
  - `npm test -- tests/map-v3/worldMapV3Runtime.test.js tests/store/renderSnapshotSelectors.test.js` 通过 30 项。
  - `npm run lint` 通过。
  - `npm run build` 通过。
  - 5202 production server 默认 V3：`BASE_URL=http://127.0.0.1:5202/silicon-hegemony npm run playwright:map-v3-default-gate` 通过；真实点击 local detail `initial:sud-como_ivory_coast:server_node:3`，所属地块 `Sud-Comoé, Ivory Coast`，拖动中 `rendererDrawCalls=1` / `rendererLines=0` / `rendererPoints=0` / `localDetailPickTargets=[]`，拖动后 `mapV3LocalDetailPointCount=375` / `mapV3LocalDetailPickTargetCount=375`，p95 RAF gap `50ms`，旧 geometry request 仍为 0。
- 当前边界：
  - P4 local picking 已完成设施/据点 point picking 第一版。
  - selected territory neighborhood chunk、道路/建筑 footprint、本地 polygon/boundary layer 仍未完成。

## 2026-06-09 Map V3 Selected Territory Neighborhood Chunk

- Original prompt: 继续。
- 使用技能：`threejs-3d-game-dev`、`game-playtest`。
- 关联任务：
  - `tasks/done/2026-06-08-map-runtime-v3-total-rebuild-parent.md`
- Subagent：
  - Feynman `019ea96a-7517-7380-b8fa-9504dc8f1117` 做只读审计，确认 `selectedTerritoryId` 已进入 V3 runtime 但此前未进入 local detail signature/options/buffer；建议只改 local detail 链路，不碰 entity/coverage/route。
- 已完成实现：
  - V3 local detail filter 升级为 `viewport-plus-selected-neighborhood-v1`。
  - `selectedTerritoryId` 进入 local detail signature 和 buffer options；点击地块后 local detail buffer 会刷新。
  - local detail 候选会保留当前 viewport chunk，也会保留选中地块中心半径内的设施/据点点。
  - settlement/building 源头不再提前 viewport 过滤，统一在候选阶段做 `viewport OR selected neighborhood` 过滤。
  - selected neighborhood 点排序优先，但仍受 900 点预算约束，继续复用同一 Points layer 和 dynamic buffer。
  - Debug/counts 新增 `mapV3LocalDetailFilterMode`、`mapV3LocalDetailSelectedTerritoryId`、`mapV3LocalDetailSelectedNeighborhoodCount`、`mapV3LocalDetailSelectedNeighborhoodChunkIds`。
  - `playwright:map-v3-default-gate` 增加真实点击后 selected neighborhood 断言，并继续验证拖动期间 targets 清空。
- 已验证：
  - `node --check src/map-v3/WorldMapV3Runtime.js tests/map-v3/worldMapV3Runtime.test.js scripts/playwright-map-v3-default-gate-smoke.mjs` 通过。
  - `npm test -- tests/map-v3/worldMapV3Runtime.test.js tests/store/renderSnapshotSelectors.test.js` 通过 31 项。
  - `npm run lint` 通过。
  - `npm run build` 通过。
  - 5203 production server 默认 V3：`BASE_URL=http://127.0.0.1:5203/silicon-hegemony npm run playwright:map-v3-default-gate` 通过；真实点击 local detail `initial:sud-como_ivory_coast:server_node:3` 后，selected neighborhood 刷新到 `Sud-Comoé, Ivory Coast`，`selectedNeighborhoodChunkIds=["8:4"]` / `selectedNeighborhood=1`，拖动中 `rendererDrawCalls=1` / `rendererLines=0` / `rendererPoints=0`，拖动后 local detail 恢复，p95 RAF gap `50ms`。
- 当前边界：
  - P4 selected territory neighborhood chunk 已完成设施/据点 point chunk 第一版。
  - 道路、建筑 footprint、本地 polygon/boundary layer 仍未完成。

## 2026-06-09 Map V3 Local Footprint Boundary Layer

- Original prompt: 继续。
- 使用技能：`threejs-3d-game-dev`、`game-playtest`。
- 关联任务：
  - `tasks/done/2026-06-08-map-runtime-v3-total-rebuild-parent.md`
- Subagent：
  - Noether `019ea973-3586-7bf0-b5d6-04e99d507fe1` 做只读审计，确认 P4 boundary 首版应继续复用 settlement/building local candidates，用 `THREE.LineSegments`，保持 260 segments 预算，不接旧 `boundary-positions-*` 或 fill assets。
- 已完成实现：
  - `WorldMapV3Runtime` 新增 `pixel-local-footprint-line-v1` 局部 footprint line layer。
  - 局部边界使用独立 `LineSegments`、vertexColors、reusable dynamic buffer 和 drawRange，避免 per-frame geometry/material。
  - boundary 与 local detail 共用高缩放阈值和 reduced LOD：低缩放隐藏，高缩放显示，拖动时隐藏，拖动后恢复。
  - footprint 数据源复用 local detail 的 settlement/building candidates；settlement 为 diamond，building 为 square，每个 candidate 4 条边。
  - Debug 新增 `mapV3LocalBoundaryCounts`、`mapV3LocalBoundaryDrawSegmentCount`、`mapV3LocalBoundaryLineBudget`、`mapV3LocalBoundaryStyle`、`mapV3LocalBoundaryVisible`、`rendersMapV3LocalBoundaries`。
  - `playwright:map-v3-default-gate` 新增 boundary 门禁：低缩放隐藏、高缩放可见且不超预算、selected neighborhood 有 boundary count、拖动 reduced LOD 隐藏且拖动后恢复。
- 已验证：
  - `node --check src/map-v3/WorldMapV3Runtime.js tests/map-v3/worldMapV3Runtime.test.js scripts/playwright-map-v3-default-gate-smoke.mjs` 通过。
  - `npm test -- tests/map-v3/worldMapV3Runtime.test.js tests/store/renderSnapshotSelectors.test.js` 通过 31 项。
  - `npm run lint` 通过。
  - `npm run build` 通过。
  - 5204 production server 默认 V3：`BASE_URL=http://127.0.0.1:5204/silicon-hegemony npm run playwright:map-v3-default-gate` 通过；98% 高缩放 `mapV3LocalBoundaryDrawSegmentCount=260` / `mapV3LocalBoundaryLineBudget=260` / `rendersMapV3LocalBoundaries=true`；拖动中 `rendererDrawCalls=1` / `rendererLines=0` / `rendererPoints=0` / `rendersMapV3LocalBoundaries=false`；拖动后 boundary 恢复，p95 RAF gap `50ms`，旧 geometry request 仍为 0。
  - 截图证据：`.codex/map-v3-default-gate-smoke.png` 可见像素设施点和淡紫色 footprint 线框，非空画布。
- 当前边界：
  - P4 local polygon/boundary layer 已完成设施/据点 footprint line 第一版。
  - 道路、真实建筑外轮廓、区域 polygon fill 仍未完成；继续禁止把旧 global polygon/fill 热路径接回默认 V3。

## 2026-06-09 Map V3 Local Infrastructure Corridor Layer

- Original prompt: 继续。
- 使用技能：`threejs-3d-game-dev`、`game-playtest`。
- 关联任务：
  - `tasks/done/2026-06-08-map-runtime-v3-total-rebuild-parent.md`
- Subagent：
  - Tesla `019ea97e-b8e9-7620-b64e-63ebe36c0dec` 做只读审计，确认 corridor 首版应复用 local detail candidates、`candidate.basePosition -> candidate.position`、`THREE.LineSegments` 和 360 segments 预算，不接旧地图重资产。
- 已完成实现：
  - `WorldMapV3Runtime` 新增 `pixel-local-infrastructure-corridor-v1` 局部基础设施廊道线层。
  - corridor 使用独立 `LineSegments`、vertexColors、reusable dynamic buffer 和 drawRange，不使用 mesh、TubeGeometry、宽线 shader 或旧 boundary/fill asset。
  - corridor 与 local detail 共用高缩放阈值、viewport + selected neighborhood 过滤和 reduced LOD；低缩放隐藏，高缩放显示，拖动时隐藏，拖动后恢复。
  - 第一版 corridor 连接 building candidate 的 `basePosition` 到 offset 后的 `position`，settlement 只作为 hub/据点点，不单独生成 corridor。
  - Debug 新增 `mapV3LocalCorridorCounts`、`mapV3LocalCorridorDrawSegmentCount`、`mapV3LocalCorridorLineBudget`、`mapV3LocalCorridorStyle`、`mapV3LocalCorridorVisible`、`rendersMapV3LocalCorridors`。
  - `playwright:map-v3-default-gate` 新增 corridor 门禁：低缩放隐藏、高缩放可见且不超预算、selected neighborhood 有 corridor count、拖动 reduced LOD 隐藏且拖动后恢复。
- 已验证：
  - `node --check src/map-v3/WorldMapV3Runtime.js tests/map-v3/worldMapV3Runtime.test.js scripts/playwright-map-v3-default-gate-smoke.mjs` 通过。
  - `npm test -- tests/map-v3/worldMapV3Runtime.test.js tests/store/renderSnapshotSelectors.test.js` 通过 31 项。
  - `npm run lint` 通过。
  - `npm run build` 通过。
  - 5205 production server 默认 V3：`BASE_URL=http://127.0.0.1:5205/silicon-hegemony npm run playwright:map-v3-default-gate` 通过；98% 高缩放 `mapV3LocalCorridorDrawSegmentCount=281` / `mapV3LocalCorridorLineBudget=360` / `rendersMapV3LocalCorridors=true`；拖动中 `rendererDrawCalls=1` / `rendererLines=0` / `rendererPoints=0` / `rendersMapV3LocalCorridors=false`；拖动后 corridor 恢复，p95 RAF gap `50ms`，旧 geometry request 仍为 0。
  - 截图证据：`.codex/map-v3-default-gate-smoke.png` 可见细廊道线、设施点和 footprint 线框，非空画布，未明显遮挡 UI。
- 当前边界：
  - P4 local infrastructure corridor / road line layer 已完成建筑到 hub 廊道线第一版。
  - 这还不是真实道路寻路、道路资产、运输实体路径、电网潮流、管线容量、地形避障或地块级 polygon fill。

## 2026-06-09 Map V3 Local District Tile Fill Layer

- Original prompt: 继续。
- 使用技能：`threejs-3d-game-dev`、`game-playtest`。
- 关联任务：
  - `tasks/done/2026-06-08-map-runtime-v3-total-rebuild-parent.md`
- Subagent：
  - Boyle `019ea988-9128-7951-ab07-21c8c5aea213` 做只读审计，确认 district fill 首版应作为 local detail 管线的小面积伴生层，使用 dynamic Mesh 小 quad，不接旧 global polygon/fill。
- 已完成实现：
  - `WorldMapV3Runtime` 新增 `pixel-local-district-tile-fill-v1` 局部区块底色层。
  - district 使用独立 dynamic `THREE.Mesh`、`MeshBasicMaterial`、vertexColors、reusable buffer 和 drawRange；每个候选一个 quad / 两个三角。
  - district 与 local detail 共用高缩放阈值、viewport + selected neighborhood 过滤和 reduced LOD；低缩放隐藏，高缩放显示，拖动时隐藏，拖动后恢复。
  - district budget 为 180 tiles / 360 triangles，作为高缩放局部“地盘/建筑区”底色，不回接旧 `fill-positions.f32.bin` 或全球 polygon mesh。
  - Debug 新增 `mapV3LocalDistrictCounts`、`mapV3LocalDistrictDrawTriangleCount`、`mapV3LocalDistrictTileBudget`、`mapV3LocalDistrictStyle`、`mapV3LocalDistrictVisible`、`rendersMapV3LocalDistricts`。
  - `playwright:map-v3-default-gate` 新增 district 门禁：低缩放隐藏、高缩放可见且 tile/triangle 不超预算、selected neighborhood 有 district count、拖动 reduced LOD 隐藏且拖动后恢复。
- 已验证：
  - `node --check src/map-v3/WorldMapV3Runtime.js tests/map-v3/worldMapV3Runtime.test.js scripts/playwright-map-v3-default-gate-smoke.mjs` 通过。
  - `npm test -- tests/map-v3/worldMapV3Runtime.test.js tests/store/renderSnapshotSelectors.test.js` 通过 31 项。
  - `npm run lint` 通过。
  - `npm run build` 通过。
  - 5206 production server 默认 V3：`BASE_URL=http://127.0.0.1:5206/silicon-hegemony npm run playwright:map-v3-default-gate` 通过；98% 高缩放 `mapV3LocalDistrictCounts.rendered=180` / `mapV3LocalDistrictTileBudget=180` / `mapV3LocalDistrictDrawTriangleCount=360` / `rendersMapV3LocalDistricts=true`；拖动中 `rendererDrawCalls=1` / `rendererTriangles=2` / `rendererLines=0` / `rendererPoints=0` / `rendersMapV3LocalDistricts=false`；拖动后 district 恢复，p95 RAF gap `50ms`，旧 geometry request 仍为 0。
  - 截图证据：`.codex/map-v3-default-gate-smoke.png` 可见局部区块底色、设施点、廊道和 footprint 线框，非空画布，未明显遮挡 UI。
- 当前边界：
  - P4 local district / influence tile fill layer 已完成小面积 quad 底色第一版。
  - 这不是真实行政区 polygon、旧 global fill mesh、地形分区、道路寻路、可交互区块或玩家地盘规划 AI。

## 2026-06-09 Legacy Heavy Render Cache Opt-In Gate

- Original prompt: 继续。
- 使用技能：`threejs-3d-game-dev`、`game-playtest`。
- 关联任务：
  - `tasks/done/2026-06-08-map-runtime-v3-total-rebuild-parent.md`
- Subagent：
  - Planck `019ea993-0098-7233-8e1f-3cdb9703bcf8` 做只读审计，确认旧 heavy render assets 的唯一生产触发链是 legacy `GpuGlobeMap` -> `requestGeometryRenderCache()` -> `loadMapGeometryRenderCacheFromCatalog()`；V2 只走 outline，V3 不使用该 loader。
- 已完成实现：
  - `loadMapGeometryCache()`、`loadMapGeometryRenderCache()`、`loadMapGeometryRenderCacheFromCatalog()` 新增 `legacyHeavyRenderCache` 显式 opt-in。
  - full render cache 默认拒绝加载旧 dense fill/high-boundary assets，并提示必须从 legacy globe path 传 `legacyHeavyRenderCache: true`。
  - `TerritoryGeometryContext.requestGeometryRenderCache()` 也改为 legacy-only API；调用方不传 `{ legacyHeavyRenderCache: true }` 会抛错。
  - legacy `GpuGlobeMap` 挂载时显式调用 `requestGeometryRenderCache({ legacyHeavyRenderCache: true })`，保留回退路径。
  - `mapGeometryCache` 单测覆盖默认拒绝、显式 opt-in 成功、outline cache 仍不请求 high/fill。
- 已验证：
  - `node --check src/game/mapGeometryCache.js tests/game/mapGeometryCache.test.js scripts/playwright-map-v3-default-gate-smoke.mjs` 通过。
  - `npm test -- tests/game/mapGeometryCache.test.js tests/map-v3/worldMapV3Runtime.test.js tests/store/renderSnapshotSelectors.test.js` 通过 39 项。
  - `npm run lint` 通过。
  - `npm run build` 通过。
  - 5208 production server 默认 V3：`BASE_URL=http://127.0.0.1:5208/silicon-hegemony npm run playwright:map-v3-default-gate` 通过；默认 geometry requests 只有 `map-geometry-manifest.json`、`territory-catalog.json`、`territory-ids.json`，`legacyRenderGeometryRequestCount=0`。
  - 5208 production server legacy 回退：`MAP_RUNTIME=legacy BASE_URL=http://127.0.0.1:5208/silicon-hegemony npm run playwright:map-high-zoom` 通过；legacy 仍可显式加载旧 full render cache，`fillTriangleCount=1284170`、高缩放 normal `rendererLines=91399`、拖动 reduced `rendererLines=18280`。
- 当前边界：
  - P5 已完成旧 heavy full render cache 的 legacy explicit opt-in 硬门。
  - 旧 `fill-positions`、high boundary asset、`map:geometry` 生成和 legacy full render runtime 尚未物理删除；下一步删除需要先退场或重写 legacy globe/probe。

## 2026-06-09 Map V3 WorldBox Squad Motion

- Original prompt: 继续。
- 使用技能：`threejs-3d-game-dev`、`develop-web-game`、`dot`、`game-playtest`。
- 关联任务：
  - `tasks/done/2026-06-08-map-runtime-v3-total-rebuild-parent.md`
  - `tasks/done/2026-06-08-map-v3-worldbox-pixel-agents.md`
- Subagent：
  - Pascal `019ea835-0773-7bb1-b55a-5f8bc4c0a59c` 做只读审计，确认 V3 像素小兵 atlas / shader / Mission action descriptor 已闭合；后续缺口是生活/工作微动作、death pulse、civilian agents 和非战斗 glyph 的更完整资产校验。
  - Goodall `019ea8f3-9fc5-76c3-a5ec-2936b4d0729c` 做只读审计，确认默认 V3 已隔离旧 dense fill/high boundary；高缩放卡顿下一刀更应关注 `updateLocalDetails()` 与 local detail signature/扫描成本。
- 已完成实现：
  - `WorldMapV3Runtime` 的 entity dynamic buffer 新增 `squadOffset` scalar attribute，继续保持单 `THREE.Points` entity layer。
  - V3 entity shader 新增 `worldbox-squad-micro-formation-shader-v1`，通过稳定 squad phase 在 GPU 侧做轻量 bob/sway，让小兵群体更像世界盒子里的像素人活动。
  - `squadMotion` 按实体身份稳定计算，不再随 missionId / territoryId 改变；moving/tracked samples 暴露 `squadMotion`。
  - Debug 新增 `mapV3EntitySquadMotionStyle`、`mapV3EntitySquadMotionSummary`；glyph/movement smoke 加入真实浏览器断言。
  - `tests/map-v3/worldMapV3Runtime.test.js` 覆盖 `squadOffset` scalar、summary、dynamic buffer 扩容、moving sample 和跨任务稳定性。
- 已验证：
  - `node --check src/map-v3/WorldMapV3Runtime.js tests/map-v3/worldMapV3Runtime.test.js scripts/playwright-map-v3-entity-glyph-smoke.mjs scripts/playwright-map-v3-entity-movement-smoke.mjs` 通过。
  - `npm test -- tests/map-v3/worldMapV3Runtime.test.js tests/store/renderSnapshotSelectors.test.js` 通过 32 项。
  - `npm run lint` 通过。
  - `NEXT_PUBLIC_MAP_RUNTIME=v3 npm run build` 通过。
  - 5210 production server：`BASE_URL=http://127.0.0.1:5210/silicon-hegemony npm run playwright:map-v3-entity-glyph` 通过，`mapV3EntitySquadMotionSummary.active=5739`、`shaderDriven=true`、entity layer draw call budget 仍为 1。
  - 5210 production server：`BASE_URL=http://127.0.0.1:5210/silicon-hegemony npm run playwright:map-v3-entity-movement` 通过；真实 ATTACK 的 tracked infantry 起点和终点 `squadMotion=0.49951`，证明同一小兵完成任务后队形节奏不跳。
  - 5210 production server：`BASE_URL=http://127.0.0.1:5210/silicon-hegemony npm run playwright:map-v3-default-gate` 通过；默认 V3 仍不请求旧 heavy render geometry，拖动 reduced LOD 仍降到 `rendererDrawCalls=1` / `rendererPoints=0`。
- 当前边界：
  - 本轮完成的是小兵群体运动感与可验证 shader 契约，不是完整 WorldBox 生活 AI。
  - 下一刀建议二选一：要么做生活/工作微动作 descriptor + death/tombstone pulse；要么先做高缩放 local detail signature/index 轻量化，进一步压卡顿风险。

## 2026-06-09 Map V3 Local Detail Chunked Candidate Index

- Original prompt: 继续。
- 使用技能：`threejs-3d-game-dev`、`game-playtest`。
- 关联任务：
  - `tasks/done/2026-06-08-map-runtime-v3-total-rebuild-parent.md`
- Subagent：
  - Noether `019ea973-3586-7bf0-b5d6-04e99d507fe1` 做只读审计，确认高缩放 local detail 卡顿热路径是 `updateLocalDetails()` / signature 全量扫描 settlements/buildings 和长字符串构造。
  - Tesla `019ea97e-b8e9-7620-b64e-63ebe36c0dec` 做只读审计，确认像素小人下一刀应走 visual-only descriptor，不应把 civilian/death 直接塞进战斗实体表。
- 已完成实现：
  - `WorldMapV3Runtime` 新增 `chunked-candidate-index-v1` local detail candidate index。
  - settlement/building local detail 候选按 chunk 和 territory 建索引；高缩放镜头移动时从 viewport chunks + selected territory neighborhood 取候选池。
  - local detail signature 改成 `mapMode + selectedTerritoryId + viewportChunkKey + sourceSignatureHash`；低缩放和拖动 reduced LOD 不再扫描 settlements/buildings。
  - Runtime 缓存 local detail index、源 refs 和 source signature；引用未变时复用索引，引用变化但签名未变时复用旧索引。
  - Debug 新增 `mapV3LocalDetailIndexMode`、`mapV3LocalDetailIndexStats`，并更新 `mapV3LocalDetailFilterMode=chunked-candidate-index-v1+viewport-selected-neighborhood`。
  - `scripts/playwright-map-v3-default-gate-smoke.mjs` 加入索引门禁，并修复配置向导按钮枚举在 React 更新期间偶发超时的问题。
- 已验证：
  - `node --check src/map-v3/WorldMapV3Runtime.js` 通过。
  - `node --check scripts/playwright-map-v3-default-gate-smoke.mjs` 通过。
  - `npm test -- tests/map-v3/worldMapV3Runtime.test.js tests/store/renderSnapshotSelectors.test.js` 通过 32 项。
  - `npm run lint` 通过。
  - `NEXT_PUBLIC_MAP_RUNTIME=v3 npm run build` 通过。
  - 5212 production server：`BASE_URL=http://127.0.0.1:5212/silicon-hegemony npm run playwright:map-v3-default-gate` 通过；高缩放 normal `candidateCount=3963`、`poolCount=280`、`viewportChunkCount=20`、`chunkCount=101`，拖动 reduced LOD `rendererDrawCalls=1` / `rendererLines=0` / `rendererPoints=0`，p95 RAF gap `50ms`，旧 geometry request 仍为 0。
- 当前边界：
  - 本轮优化的是高缩放 local detail 查询/签名 CPU 热路径，不是完整 worker 化、真实道路寻路、生活 AI 或 legacy asset 物理删除。
  - 下一刀建议按 Tesla 审计补 visual-only civilian job 微动作和 death/tombstone pulse。

## 2026-06-09 Map V3 Visual-Only Civilian Agents And Tombstone Pulse

- Original prompt: 继续。
- 使用技能：`threejs-3d-game-dev`、`game-playtest`。
- 关联任务：
  - `tasks/done/2026-06-08-map-runtime-v3-total-rebuild-parent.md`
  - `tasks/done/2026-06-08-map-v3-worldbox-pixel-agents.md`
- Subagent：
  - Newton `019ea9dd-c673-7951-bf6e-eca4336ba212` 做只读审计，确认 visual-only descriptor 应进入 snapshot/render 签名，但不能把原始 `simulationTimeMs` 变成常态重渲染源。
  - Hume `019ea9dd-e3ea-7160-8baa-53c62a74d8f6` 做只读浏览器 smoke 审计，确认需要新增 visual agents smoke，并把 composition/summary/samples 写入 V3 debug。
- 已完成实现：
  - `buildTotalWarSandboxDescriptors()` 升级到 version 3，新增 `visualEntityDescriptors`，专门承载纯视觉平民工作者和死亡残骸脉冲。
  - Running civilian jobs 会生成 `civilian_job` visual descriptors，按 job 类型映射到 `work` / `walk` / `idle`，每个 job 最多采样 2 个 assigned agents，避免视觉层无界膨胀。
  - `ENTITY_DESTROYED` combat event 会生成 1800ms TTL 的 `tombstone_event` visual descriptor，驱动 V3 `actionCode=5` death 行。
  - V3 entity layer 合并 live entities + visual-only descriptors，仍复用单个 `THREE.Points`、单 atlas shader 和 dynamic buffer。
  - Debug 新增 `mapV3VisualEntityStyle`、`mapV3VisualEntitySummary`、`mapV3VisualEntitySamples`、`mapV3EntityLayerComposition`；`totalWarEntityCount` 继续代表真实 live entity，`drawPointCount` 代表实际绘制 point。
  - `renderSnapshotSelectors` 新增 visual-only pulse signature：running civilian job 和 death pulse 活跃/过期边界会刷新地图，普通 tick 不会触发地图重渲染。
  - `scripts/playwright-map-v3-visual-agents-smoke.mjs` + `playwright:map-v3-visual-agents` 已落地，真实浏览器验证 civilian jobs 以 visual-only 小人进入 V3 layer。
  - `scripts/playwright-map-v3-entity-glyph-smoke.mjs` 已改成分层断言，兼容 visual-only 小人：glyph summary 闭合真实实体数，action/direction summary 闭合实际 draw points。
- 已验证：
  - `node --check src/three/totalWarSandboxDescriptors.js src/map-v3/WorldMapV3Runtime.js src/store/renderSnapshotSelectors.js scripts/playwright-map-v3-visual-agents-smoke.mjs scripts/playwright-map-v3-entity-glyph-smoke.mjs` 通过。
  - `npm test -- tests/map-v3/worldMapV3Runtime.test.js tests/three/totalWarSandboxDescriptors.test.js tests/store/renderSnapshotSelectors.test.js` 通过 41 项。
  - `npm run lint` 通过。
  - `NEXT_PUBLIC_MAP_RUNTIME=v3 npm run build` 通过。
  - 5213 production server：`BASE_URL=http://127.0.0.1:5213/silicon-hegemony npm run playwright:map-v3-visual-agents` 通过；`civilianCounts.jobs=240`，V3 composition `live=18825` / `visual=240` / `drawPointCount=19065`，visual summary `civilianJobs=240` / `byActionKind.work=240`。
  - 5213 production server：`BASE_URL=http://127.0.0.1:5213/silicon-hegemony npm run playwright:map-v3-entity-glyph` 通过；spritesheet asset、action/direction、squad motion 和 draw call budget 仍闭合。
  - 5213 production server：`BASE_URL=http://127.0.0.1:5213/silicon-hegemony npm run playwright:map-v3-default-gate` 通过；默认 V3 仍只请求 manifest/catalog/ids，拖动 reduced LOD 仍为 `rendererDrawCalls=1` / `rendererPoints=0`，p95 RAF gap `50ms`。
- 当前边界：
  - 浏览器 smoke 已覆盖 civilian job visual agents；death/tombstone pulse 已由 descriptor/runtime/signature 单测覆盖。
  - 下一刀适合补真实 combat death 浏览器场景，或者继续把 `repair/resupply/load/unload/flee/scan` 做成更细的 visual action descriptor。

## 2026-06-09 Map V3 Combat Death Tombstone Smoke

- Original prompt: 继续。
- 使用技能：`threejs-3d-game-dev`、`game-playtest`。
- 关联任务：
  - `tasks/done/2026-06-08-map-runtime-v3-total-rebuild-parent.md`
  - `tasks/done/2026-06-08-map-v3-worldbox-pixel-agents.md`
- Subagent：
  - Rawls `019ea9fd-76b6-71a1-9dd3-4acff5d834c5b156` 做只读审计，确认真实 combat death smoke 应通过玩家 `target_entity_id`、`force_impact` 和 battle report destroyed ids 锁定。
  - Dewey `019ea9fd-bba0-77d1-9d7e-e2d5d9c5b156` 做只读审计，确认 V3 death/tombstone smoke 应断言 visual summary、composition、draw point count、position source 和 tombstone sample 的闭环。
- 已完成实现：
  - 玩家 `STRATEGIC_STRIKE` action 支持 `target_entity_id` / `targetEntityId`，并进入 `STRIKE` intent。
  - 战略打击 Mission 会优先把玩家指定目标实体排到爆心第一位，玩家现在可直接点杀当前地块内的单位/载具。
  - `strategicStrikeCandidates[].targetEntityPreview` 暴露 `includedInAreaStrike`、`estimatedPinnedDamage`、`estimatedPinnedDestroyed`，用于真实页面中选择稳定可击毁目标。
  - Mission diagnostic battle report 暴露 `destroyedEntityIds`，Playwright 可对齐 `battleReport`、`recentCombatEvents` 和 V3 tombstone target。
  - V3 `visualEntitySamples` 优先保留 `tombstone_event` / `death` 样本，避免大量 civilian visual-only 小人把死亡反馈挤出调试样本。
  - 新增 `scripts/playwright-map-v3-combat-death-smoke.mjs` 和 `playwright:map-v3-combat-death`，覆盖真实浏览器 `STRATEGIC_STRIKE -> ENTITY_DESTROYED -> V3 death/tombstone visual`。
- 已验证：
  - `node --check src/services/gameDiagnostics.js src/game/playerCommandIntentAdapter.js src/game/totalWarSandboxMissionSystem.js src/services/GameLoopController.js src/map-v3/WorldMapV3Runtime.js scripts/playwright-map-v3-combat-death-smoke.mjs` 通过。
  - `npm test -- tests/game/totalWarSandboxMissionSystem.test.js tests/services/gameLoopController.test.js tests/game/playerCommandIntentAdapter.test.js tests/map-v3/worldMapV3Runtime.test.js tests/three/totalWarSandboxDescriptors.test.js tests/store/renderSnapshotSelectors.test.js` 通过 88 项。
  - `npm test -- tests/map-v3/worldMapV3Runtime.test.js tests/services/gameLoopController.test.js tests/game/totalWarSandboxMissionSystem.test.js tests/three/totalWarSandboxDescriptors.test.js tests/store/renderSnapshotSelectors.test.js` 通过 82 项。
  - `npm run lint` 通过。
  - `$env:NEXT_PUBLIC_MAP_RUNTIME='v3'; npm run build` 通过。
  - 5214 production server：`BASE_URL=http://127.0.0.1:5214/silicon-hegemony npm run playwright:map-v3-combat-death` 通过；真实 `cruise_missile` 从 `Niedersachsen, Germany` 的 missile silo 发射，点杀 `Baden-Württemberg, Germany` 的 supply truck，V3 输出 `deathPulses=1`、`bySource.tombstone_event=1`、`byActionKind.death=1`，截图 `.codex/map-v3-combat-death-smoke.png`。
- 当前边界：
  - 已闭合真实战斗死亡视觉反馈；下一刀更适合扩展武器系统弹种/兵种、爆炸与残骸多帧资产、补给车 load-unload / resupply 动作，或者补 AI 关闭状态下的规则模拟 smoke。

## 2026-06-09 Map V3 Supply Logistics Work Pulse

- Original prompt: 继续。
- 使用技能：`threejs-3d-game-dev`、`game-playtest`。
- 关联任务：
  - `tasks/done/2026-06-08-map-runtime-v3-total-rebuild-parent.md`
  - `tasks/done/2026-06-08-map-v3-worldbox-pixel-agents.md`
  - `tasks/done/2026-06-06-production-lines-logistics-core.md`
  - `tasks/in-progress/2026-06-06-local-grand-strategy-planner.md`
- Subagent：
  - Linnaeus `019eaa16-b930-7932-acf5-024f84094259` 做只读审计，确认 LLM off / local_rules 与全人类开局已可运行；后续仍缺非 human AI faction 在 LLM disabled 下由 scheduler 自然调度的 smoke。
  - Galileo `019eaa16-f7c6-7080-a4fc-c8e701d7b97c` 做只读审计，确认 `supplyLogisticsSystem.js` 有装弹/卸弹 tick 草案但未接主循环；本轮采纳 no-AI local rule supply tick + V3 work pulse 切片。
- 已完成实现：
  - `totalWarSandboxSchema` 新增 `supplyLogistics` 状态根，新局和旧档 normalize 都会保留后勤 recent events 与 last tick。
  - `RealtimeSimulationEngine` 接入 30s supply logistics tick，并为需要变更的补给车、防空实体做选择性克隆。
  - 空闲 `supply_truck` 会从所在 settlement 装载 ammunition；载货补给车会给同地块缺弹且冷却结束的 `air_defense_site` 卸弹。
  - 后勤 tick 产生 `supply_truck_loaded` / `supply_truck_unloaded`，并桥接为 `logistics` world event。
  - `buildTotalWarSandboxDescriptors()` 新增 `supply_logistics_event` visual-only descriptor，驱动 V3 `actionCode=3` / `actionKind=work` 补给车装卸 pulse。
  - V3 visual sample 采样拆出候选池，并优先保留 `tombstone_event` / `death` / `supply_logistics_event` 样本，避免大量 civilian jobs 把关键样本挤掉。
  - `renderSnapshotSelectors` 新增 supply logistics pulse signature，补给 work pulse 活跃/过期会刷新地图，普通 simulation tick 不持续重渲染。
  - `GameLoopController.render_game_to_text()` 暴露 `supplyLogisticsSummary` 和 `latestSupplyLogisticsEvents`。
  - `scripts/playwright-local-rule-supply-smoke.mjs` 扩展为真实浏览器验证本地规则补给后继续推进 supply tick，并断言 V3 supply work pulse。
- 已验证：
  - `node --check src/engine/RealtimeSimulationEngine.js src/three/totalWarSandboxDescriptors.js src/map-v3/WorldMapV3Runtime.js src/store/renderSnapshotSelectors.js src/services/GameLoopController.js src/game/totalWarSandboxSchema.js scripts/playwright-local-rule-supply-smoke.mjs tests/game/realtimeSimulationEngine.test.js tests/game/totalWarSandboxSchema.test.js` 通过。
  - `npm test -- tests/game/realtimeSimulationEngine.test.js tests/game/totalWarSandboxSchema.test.js tests/three/totalWarSandboxDescriptors.test.js tests/map-v3/worldMapV3Runtime.test.js tests/store/renderSnapshotSelectors.test.js tests/game/economyResourceSystem.test.js tests/game/totalWarSandboxMissionSystem.test.js` 通过 138 项。
  - `npm test -- tests/map-v3/worldMapV3Runtime.test.js tests/store/renderSnapshotSelectors.test.js tests/three/totalWarSandboxDescriptors.test.js` 通过 43 项。
  - `npm test -- tests/map-v3/worldMapV3Runtime.test.js` 通过 27 项。
  - `npm run lint` 通过。
  - `$env:NEXT_PUBLIC_MAP_RUNTIME='v3'; npm run build` 通过。
  - 5215 production server：`BASE_URL=http://127.0.0.1:5215/silicon-hegemony npm run playwright:local-rule-supply` 通过；真实页面完成 ammunition/fuel/power 三类本地规则 `SUPPLY_CONVOY`，并抓到 `supplyLogisticsPulses=8`、`visualSource=supply_logistics_event`、`actionCode=3`、`actionKind=work`、`logisticsEventType=supply_truck_loaded`，截图 `.codex/local-rule-supply-smoke.png`。
- 当前边界：
  - 已闭合补给车装弹/卸弹主循环和 V3 像素 work pulse。
  - 后续仍缺道路/中途 cargo 实体、补给车被拦截/抢劫、玩家可视化调度 UI、多站点配送优化。
  - AI 关闭/开启功能的系统护栏仍需补一个非 human AI faction + LLM disabled 的 scheduler smoke，证明没有外部 AI 时也能长期自动规划。
## 2026-11-13 AI 端点接入、模拟 tick 性能优化与 P5 导弹库存

- Original prompt: 提供可用的 AI 调用端点（中兴云 deepseek-v4.1-flash），要求继续完成未完成任务、继续优化游戏性能。
- 关联任务：
  - `tasks/in-progress/2026-06-06-grand-fusion-sandbox-strategy-parent.md`（P5 战略武器增强）
- 已完成实现：
  - **AI 端点接入**：`aiProviders.js` 默认 `baseUrl`/`defaultModel` 改为 `https://zhenze-huhehaote.cmecloud.cn/tokenplan/v1` + `deepseek-v4.1-flash`，支持 `NEXT_PUBLIC_*` 覆盖；`llmService.js` 新增推理控制（`thinking: {type:'disabled'}`）与 `max_tokens` 预算，避免推理型模型把正文挤到 length 截断；连通性探测 `max_tokens` 由 8 提升到 256 并同样关闭思考。
  - **模拟 tick 性能**：`cloneRecordStructured`/`cloneRecordValues` 等热路径由 `structuredClone` 改为手写 plain 深拷贝（非 plain 类型仍回退 `structuredClone`）；新增 economy tick gate，非经济 tick 不再克隆整个经济根；civilian `getSettlementJobs` 由 O(settlements × jobs) 改为单遍分组索引；`_startQueuedJobs` 由 O(factions × jobs) 改为单遍分组；`aiComputeReadiness` 新增按势力预聚合，避免每个候选势力全扫 settlement。
  - **地图渲染**：`update()` 内视觉签名去重（atlas 与 territory points 复用同一签名）；`renderSnapshotSelectors` 用 `createSelector` 记忆化，避免与地图无关的 dispatch 重建全量签名；拖动路径 `getBoundingClientRect` 改为 resize 时缓存；`resolveEntitySpread` 去掉 `Array.from` 逐实体分配；生产线 focus 权重单次解析并复用。
  - **P5 导弹库存（新功能）**：`strategicCoverage.js` 新增 `getStrategicLauncherStockpile`/`isStrategicLauncherReady`/`consumeStrategicLauncherMissile`；发射时消耗一枚，空仓则任务以 `no_missile_stockpile` 失败；经济 tick 用同地块 settlement `ammunition` 给发射平台补弹（敌方不补）；战报与 `strategicStrikeCandidates[].launcherStockpiles` 暴露库存与 ready 状态。
  - **P0 修复**：导弹补给会写 `entity.metadata`，但发动机未把发射平台纳入 tick 可写实体集合，导致 Redux 冻结状态下抛 `Cannot assign to read only property 'metadata'`，整次 `advanceSimulation` 被拒绝、模拟卡死。已新增 `collectMutableLauncherStockpileEntityIds` 修复。
  - 新增 `scripts/playwright-map-v3-missile-stockpile-smoke.mjs` 与 `playwright:map-v3-missile-stockpile`，真实浏览器验证"消耗一枚 → 空仓不可用 → 经济 tick 补给恢复"。新增 `injectLauncherStockpileForTest` 窄口测试钩子。
  - `next.config.mjs` 支持 `NEXT_DIST_DIR`，可在 dev server 运行期间并行构建生产 smoke 包，避免 `next build` 覆盖运行中的 `.next`。
- 已验证：
  - `npm test` 通过 357 项（新增导弹库存与补给用例）；`npm run lint` 通过；`NEXT_PUBLIC_MAP_RUNTIME=v3 npm run build` 通过。
  - 规模化基准（4000 地块 / 19099 实体 / 535 settlement）：模拟 tick 平均由 68.8ms 降至 16.2ms，p50 由 59.2ms 降至 9.8ms；经济 tick 由 ~82ms 降至 ~45ms。
  - 生产服务（5199）smoke 全绿：`playwright:map-v3-default-gate`（p95 RAF 50ms、legacy geometry request 0）、`playwright:map-v3-missile-stockpile`（`stockpileHistory=[2,2,2]`、空仓 `ready=false`、补给后 `missileStockpile=3`）、`playwright:map-v3-missile-intercept`、`playwright:map-v3-combat-death`、`playwright:map-v3-entity-glyph`、`playwright:map-v3-radar-air-defense`、`playwright:local-rule-supply`、`playwright:ai-compute-readiness`、`playwright:production-focus`。
  - 真实浏览器 AI 决策链路验证：`proxyRequestCount=22`，AI 势力经新端点产出 `decision_00001` 并准入 6 条行动，无控制台错误。
- 当前边界：
  - 导弹库存是"每平台持有 + settlement 弹药补给"的第一版，不含弹种分库存、工厂产能联动、拦截弹与导弹共用弹药的优先级仲裁。
  - P5 仍缺战略武器 UI 面板与升级风险（escalation）结算；P4 地图工具栏模式、P7 外交与战争目标、P8 经济/科技/外交独立视图仍未实现（见子代理审计结论）。
  - tick 长尾（经济 tick 约 45ms）主要来自结算本身的向量运算与摘要对象构建，未做进一步结构优化。

## 2026-11-13 FR-002 AI 三层开关（世界自演化 / 本地势力规划 / LLM 战略）

- Original prompt: 继续推进未完成任务。
- 关联任务：	asks/in-progress/2026-06-06-grand-fusion-sandbox-strategy-parent.md（P8 AI 三层开关）；需求 FR-002。
- 背景：worldAutonomyEnabled / localFactionPlannerEnabled 此前只存在于需求文档，代码零实现，与 GDD 第一设计支柱（LLM 不能成为世界运行依赖）不符。

### 已完成实现

- 新增 src/game/aiControlSwitches.js 作为单一真相：三个开关键、默认全开、归一化、读取器与判定器（isWorldAutonomyEnabled / isLocalFactionPlannerEnabled / isLlmStrategyEnabled / shouldPlanFactionLocally）。缺字段一律回退默认全开，保证旧存档与旧开局行为不变。
- 状态落盘：createInitialGameState 新增第三参数 config，写入 iControls（与 simulationSpeed/isPaused 同层）；gameSlice.startGame 透传 setupConfig.aiControls。
- 新增 reducer iControlSwitchChanged，只改 state.game.aiControls；存档 sanitizeGameForSave 显式归一化 iControls，旧存档读档后不漂移。
- 三处运行时门控：
  - 世界自演化：RealtimeSimulationEngine._processCivilianSimulation 开头 gate，关闭后不再自动生成/推进 civilian job。
  - 本地势力规划：iScheduler.selectReadyAiFactionIds 关闭时直接返回空数组，AI 势力不再被调度决策。
  - LLM 战略：AIServiceController.generateRealtimeDecision 并入全局开关，关闭后复用既有 fallback 分支降级为本地规则，不发上游请求。
- 新增 src/components/AiControlSwitches.jsx 并挂载到 InfoPanel 全局 tab；中英文案齐备（每项含说明文字，满足 FR-002「UI 必须说明三者区别」）。
- 新增 scripts/playwright-ai-controls-smoke.mjs 与 playwright:ai-controls。

### 顺带修复

- playwright:assault 的既有 flaky（约 33% 失败率）：根因是它从截断的 latestEvents(slice 0..5) 里找占领事件，而世界自演化会持续产生 civilian 事件把占领事件挤出窗口。已在 
ender_game_to_text() 新增按类别过滤的 latestOccupationEvents，smoke 优先使用它。修复后 4/4 稳定通过。

### 已验证

- 
pm test 通过 365 项（新增 8 项：开关归一化、独立性与组合、调度器门控、世界自演化门控回归保护）；
pm run lint 通过；NEXT_PUBLIC_MAP_RUNTIME=v3 npm run build 通过。
- 生产服务 smoke（5199）隔离验证三个门控均有实证：世界自演化关闭后 civilian job 计数停止增长（62→62、88→88）；LLM 战略开启时发出 2 次上游请求、关闭后停止增长（2→2）；全 AI 关闭时玩家指令仍被接受（FR-002 验收）。consoleProblems 为空。
- 回归：playwright:map-v3-default-gate（p95 RAF 稳定 50ms，预算 70ms）、playwright:map-v3-missile-stockpile、playwright:map-v3-missile-intercept、playwright:map-v3-combat-death、playwright:map-v3-entity-glyph、playwright:local-rule-supply、playwright:ai-compute-readiness、playwright:production-focus、playwright:smoke 全部通过。

### 当前边界

- per-faction 的 llmEnabled（单个势力是否用 LLM）与全局 llmStrategyEnabled（是否全局允许 LLM）是两个维度：全局关闭时强制全员降级，符合 FR-002；当前不做「全局开但按势力白名单」的细粒度控制。
- 世界自演化门控作用于整个 civilian 子系统（含 settlement 所有权同步）。若后续需要「停止自动派工但保留账本同步」，需把 gate 下沉到 seedSettlementJobs。
- 开关目前只在对局中通过 InfoPanel 调整，SetupScreen 尚未提供开局前置设定。

## 2026-11-13 本地 AI 增强（Utility AI + 性格）、P7 外交战争目标、P4 沙盒工具栏、P9 长局验收

- Original prompt: P9、P4、P7 并行处理，并增强本地 AI，使其在不使用 LLM 时也展现智慧。
- 关联任务：`tasks/in-progress/2026-06-06-grand-fusion-sandbox-strategy-parent.md`（P4/P7/P9）；`2026-06-06-local-grand-strategy-planner.md`。

### 一、本地 AI 增强（核心）

问题：旧实现是固定优先级链 `supply || assault || build || recon || muster` 配硬编码分数，导致（1）不会权衡——只要缺弹药就永远先运补给；（2）四种指挥官原型行为完全一致，本地 AI 没有性格；（3）每轮独立评分易摇摆。

方案：三层结构 —— Consideration 响应曲线 → 性格权重 → 战略承诺。

- 新增 `src/game/aiPersonalityProfiles.js`：把 `COMMANDER_ARCHETYPES` 的自然语言描述量化成 7 维性格权重（aggression/industry/welfare/fortification/logistics/riskTolerance/research），范围 0.35-2.0，中性 1.0。未识别原型回退中性档，保证旧行为不变。
- 新增 `src/game/aiUtilityScoring.js`：响应曲线（linear/inverse/logistic/step）、加权几何平均（惩罚短板）、带迟滞的候选选择（避免反复横跳）。
- `localCommandPlanner.js`：保留原有 intent 构造函数（合法性校验不动），只把「选哪个」改为效用评分；每个 intent 附带 `utilityScore` 与 `utilityBreakdown` 明细。承诺写入 `aiMemories.localPlannerCommitment`，跨 tick 保持。
- 实测四种原型在同一局势下选出不同事务（好战/经济→BUILD，民粹/防御→RECON），权重分布各不相同——本地 AI 首次具备可观测的性格差异。
- 科技选择：新增 `selectNextTechnologyForFaction`，AI 决策附带 `researchSelection`，由引擎 `_applyAiResearchSelection` 直接落地（不走 Mission 链路，因为研发是即时状态变更）。

### 二、P7 外交与战争目标

问题：此前无任何战争/和平状态，任意势力可自由攻击任意相邻地块，外交没有意义。

- 新增 `src/game/diplomacySystem.js`：势力两两关系 peace/tension/war/ceasefire、紧张度 0-100、战争目标（border/resource/facility_strike/defense/deterrence）与进度评估、宣战/停火/紧张度调整。关系键对称（排序拼接）。
- 状态接入 `totalWarSandbox.diplomacy`，旧存档经 `normalizeDiplomacyRoot` 补齐。
- 引擎：新增 `_processDiplomacyTick`（紧张度自然回落、停火到期回和平）与 `_applyCombatDiplomacyPressure`（战斗事件推高紧张度）；新增公开方法 `applyDiplomaticAction`（DECLARE_WAR / PROPOSE_CEASEFIRE）并写入 diplomacy 类 worldEvent。
- 反哺 AI：进攻效用新增 `warGoalAlignment` 与 `diplomaticWindow` 两个考虑因素；`shouldDeclareWarOnTarget` 在紧张度达阈值时判定可开战。实测「持续摩擦 → tension 98 → 可宣战」链路成立。
- LLM prompt 新增 `diplomacySummary`，与本地规则读同一份摘要，保证两条 AI 路径一致。

### 三、P4 地图沙盒工具栏

- 新增 `src/components/SandboxToolbar.jsx`：分组工具（单位/载具/建筑）、数量选择（1-5）、装备后可点击地块投放并自动卸下（deploy-guard 防重复触发）。挂载到 `GameView` 底部栏上方。
- `_deployPlayerEntity` 支持批量投放：`count`/`entityCount`，默认 1、clamp 至 5，id 唯一、位置错开。
- `uiSlice` 新增 `sandboxTool` 状态与 `sandboxToolChanged`。中英文案齐备。

### 四、P9 长局验收 —— 发现并修复两个真实缺陷

新增 `scripts/playwright-playability-acceptance.mjs` 与 `playwright:playability`。关键设计：默认走真实时钟，因为 AI 调度器由 React effect 驱动，手动 `advanceTime` 会绕过它（初版脚本因此误判 AI 不活跃）。

**P0 修复（既有 bug，非本轮引入）**：`technologySystem.advanceTechnologyResearch` 先捕获 `technology` 引用，随后 `calculateResearchOutput` 内部调用 `ensureFactionTechnologyState` 重建并替换 `faction.technology`，使捕获的引用变成孤儿，本次进度写入全部丢弃 —— 科技系统自项目存在以来从未真正推进过。已改为在 `calculateResearchOutput` 中只读访问，不再重建状态。修复后长局 `researchedTechDelta` 由 0 变为 33。

**顺带修复**：`playwright:local-rule-supply` 的间歇性 flaky（约 1/3 失败）。根因是脚本硬编码向导步数，写死 `clickNext()` 次数会在某些配置下越过「配置总览」页；已改为循环探测目标元素。修复后 4/4 稳定。

### 已验证

- `npm test` 通过 400 项（新增性格档、效用评分、外交系统、研发选择、批量投放等用例）；`npm run lint` 通过；`NEXT_PUBLIC_MAP_RUNTIME=v3 npm run build` 通过。
- P9 长局验收（真实时钟）：7.4 模拟日、150 城市、124 任务完成、240 平民工作、33 项科技完成、玩家指令被接受、console 零错误。
- 回归 smoke：`playwright:map-v3-default-gate`、`playwright:map-v3-missile-stockpile`、`playwright:ai-controls`、`playwright:assault`、`playwright:local-rule-supply`（4/4 稳定）全部通过。

### 当前边界

- 战争在无摩擦时不会自动爆发（8 天零战争），需摩擦累积到 tension 阈值；这是刻意的节奏设计，但 AI 主动制造摩擦尚未实现。
- 外交仅有 war/ceasefire 转移，尚无 alliance/trade/sanctions；战争目标已能创建与评估，但尚无 UI 视图展示进度。
- `ACCEPTANCE_MINUTES` 默认 20 分钟；完整 30 分钟局与人工 playtest 报告仍待补。

## 2026-11-13 高刷数据流重构：Phase 1 尝试与负面结论

- Original prompt: 完全重构数据模型、重新设计数据流，要求超高性能、支持 244Hz 及以上刷新率。
- 关联文档：`docs/decisions/2026-11-13-high-refresh-data-flow-rewrite.md`（设计）。

### 架构诊断（实测）

- CDP CPU profiler 归因：`cloneState` 8.7%、8 个全量签名 builder 合计约 15%、Immer `finalizeProperty` 2.5%，而 **React 本体仅约 2%**。
- 真实 GPU（RTX 4070/D3D11）下暂停游戏 frameP50 = 17ms（60fps），证明渲染与 React 都不是瓶颈。
- 根因：模拟状态住在 Redux 内、被 Immer 深度冻结，导致每 tick 必须产出全新不可变树。
- **结论：问题 100% 在数据流，不在数据模型；换专业引擎无法解决。**

### Phase 1 实施与负面结论

- 新增 `src/engine/worldVersionTracker.js`（版本追踪器 + 快照工具）。
- 在 `WorldMapV3Runtime.update()` 加版本门控，实测命中率：
  - 逐层引用门控：territorySkips 96% 命中，但 entitySkips 仅 12%。
  - 保守整体门控：`updates: 25, skips: 0` —— 0% 命中。
- **失败原因（关键数据）**：`entities.byId` 引用每 tick 都变——引擎只要 `mutableEntityIds.size > 0`（真实运行中几乎每 tick 都有 AI 决策/任务推进）就重建整个实体索引；`settlements`/`civilianJobs`/`diplomacy` 每 tick 被无条件重建。因此「世界未变化」在真实负载下永不成立。
- 另一关键测量：单次遍历 18,700 实体做轻量哈希需 **5.54ms**，已超 244Hz 的 4.1ms 帧预算。证明任何每帧 O(n) 全量扫描都不可接受，必须 O(1)。
- **结论：门控类优化在此架构下无效，必须进入 Phase 2（状态移出 Redux 冻结边界）。**

### 附带修复（有效）

- `totalWarSandboxCivilianSystem.syncSettlementOwnership` 原先每 tick 无条件写所有定居点的 `updatedAtMs`（只写不读），是「每 tick 全量变脏」的人为来源。已改为条件写入（仅在 factionId/population/expansionPressure 真正变化时写）。

### 验证

- `npm test` 通过 400 项；`npm run lint` 通过；`NEXT_PUBLIC_MAP_RUNTIME=v3 npm run build` 通过。
- 生产服务 smoke：`playwright:map-v3-default-gate` 通过（p95 RAF 50ms，旧几何资产请求 0）。

### 过程中发现的两个陷阱

- **构建 + lint + 400 单测全通过仍可能让游戏崩溃**：一次插入常量位置错误导致 `SNAPSHOT_KEYS is not defined`，游戏白屏；单测不渲染地图，只有真实浏览器验证能发现。
- **dev server 与 prod server 同时运行会让帧率测量失真**：dev 累计 429s CPU 与 prod 争抢，使 p95 RAF 从 50ms 恶化到 333ms，易被误判为代码回归。测帧率前必须独占 CPU。

### 测量局限（必须说明）

- **headless Chromium 的 requestAnimationFrame 被 vsync 锁在 60Hz**（实测 p50 17ms），本机无法验证真实 244Hz 帧率。
- 因此只能以「每帧 CPU 耗时 ≤ 4.1ms」与「长任务数 = 0」作为代理指标。
- 生产构建函数名被压缩，CPU 归因必须用 dev server。

### 下一步（需架构决策）

- Phase 2：新增 `WorldStore` 持有可变 `totalWarSandbox`，引擎原地 mutate，Redux 只收 1Hz 节流投影。
- 风险：26 个测试文件触及 `totalWarSandbox`、18 个涉及索引、6 个涉及 gameSlice；`normalizeTotalWarSandboxState` 是存档硬契约。
- Phase 3：`RenderDataPlane` SoA TypedArray，地图只读 buffer、零遍历零分配。

## 2026-11-13 高刷重构 Phase 2：消除深层克隆与全量签名（实测驱动）

- Original prompt: 逐步推进到 P3。
- 关联文档：`docs/decisions/2026-11-13-high-refresh-data-flow-rewrite.md`。

### 关键量化发现

- 在 1.5 万实体规模下：`structuredClone(whole state)` 101.6ms、`deepClonePlain` 仅 29.9ms（**手写版快 3.1 倍**）。
- `cloneState` 是**唯一**仍用裸 `structuredClone` 的热路径（上轮优化漏网），每次 AI 决策都调用。
- 实体字符串签名（`Object.values().sort().map().join`）**32.4ms**，数值哈希仅 **0.2ms**（快约 160 倍）。
- `indexWorldEntities` 全量重建 **13.4ms**，其中 `Object.values` 取值就占 5.7ms。

### 已完成改动

- `cloneState` 改用同文件内的 `deepClonePlain`（语义等价，含非 plain 回退）。
- 新增 `cloneStateLight`：只深克隆指定容器，其余按引用共享。应用于 `markAiThinking` / `markAiFailure`（这两个方法完全不碰实体）。
- 新增 `cloneStateForDecision`：决策入口的沙盒改为「浅克隆容器 + 按引用共享实体」，`territories` 也按引用共享。
- 新增 `shallowCloneRecord`（`Object.keys` 循环，比对象展开快约 2 倍）与 `cloneIndexLists` 直循环版。
- 新增 `src/game/renderSignatureHash.js`：实体/任务/地块渲染签名的数值双哈希，取代字符串拼接。
- 沙盒 `render` 根新增 `entityRevision` / `missionRevision` / `territoryRevision`，由引擎每 tick 按已知的可变集合递增，供渲染侧做 **O(1)** 变化判断。
- 新增 `updateWorldEntityInIndexes`：实体索引增量维护，取代全量重建（已用三场景逐字段验证等价）。
- 移除上轮加入但实测**命中率 0** 的地图版本门控（`skips: 0`），避免白付快照比较开销。

### 等价性验证方法（本轮核心方法论）

1. **冻结输入探针**：把 15,448 个实体与 3,000 个地块 `Object.freeze` 后跑 12–15 轮决策（含 ASSAULT），全部通过 → 证明引擎对实体/地块是纯替换语义，可安全共享引用。
2. **同输入双跑比对**：同一输入的深拷贝分别跑两次，逐字段 JSON 比对一致。（注意不能两次 `createInitialGameState`，地块归属使用 `Math.random`。已验证输入未被污染。）
3. **索引等价性**：增量索引与全量重建在「状态变更 / 跨地块迁移 / 进入终态」三场景下逐字段一致。

### 被测试拦下的真实缺陷

- `_queueWorldEvent` 在 dedupe 命中时会**原地修改已有事件对象**（`repeatCount++`、`lastOccurredAtMs`）。
- 我最初把 `worldEvents` 列为浅克隆，导致这些写入泄漏到输入状态，被既有测试 `world event dedupe 会合并短时间重复 AI failure` 捕获。已改为深克隆。
- 另一次：把 `render: nextRenderRoot` 误插到另一个函数作用域，导致 `nextRenderRoot is not defined`，8 个测试失败。已修正。

### 实测效果（生产构建，55 秒真实浏览器观察）

- 长任务总时长 **26.8s → 17.1s（-36%）**；最大单任务 **935ms → 690ms**。
- CPU profiler 中 `cloneState` **完全消失**（原本占 8.7%）；`(idle)` 从 23% 升到 30%。
- 决策入口 `submitAiDecision` **66ms → 13.2ms**；`markAiThinking` **~55ms → 0.03ms**。

### 验证

- `npm test` 通过 400 项；`npm run lint` 通过；`NEXT_PUBLIC_MAP_RUNTIME=v3 npm run build` 通过。
- 核心 smoke 5/5 通过：`map-v3-default-gate`（p95 RAF 50ms）、`map-v3-missile-stockpile`、`ai-controls`、`local-rule-supply`、`assault`。

### 环境教训

- **同时运行 3 个服务（prod + 我的 dev + 用户 dev）会让帧率 smoke 大面积假失败**（p95 从 50ms 恶化到 83ms，5 个 smoke 中 4 个失败）。关掉多余服务后 3/3 稳定。测帧率前必须独占 CPU。
- `playwright-production-focus-smoke.mjs` 存在既有的向导硬编码步数问题（与本次性能改动无交集）；已修复向导循环探测，但未彻底解决其 flaky，并回退了未验证的预置配置改动。

### Phase 3 待办（已归因）

Phase 2 后剩余热点全部是地图层全量遍历：`hashEntityRenderState` 5.3%、`buildMapV3EntityPointBuffers` 3.4%、`compareMapV3EntityRenderOrder` 2.8%、`buildTotalWarDescriptorSignature` 2.7%。
下一步：`RenderDataPlane` 用 TypedArray 承载渲染字段、由引擎写入时增量更新 slot，地图只读 buffer、零遍历零分配。
