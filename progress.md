Original prompt: 增加需求：
1、缩放能力需要增强下，当前缩放尺度不够，在欧洲等地方由于国家、行政区域过于密集，导致目前缩放到最大级别，也无法看清行政区块等
2、用户可以选择是否以一整个地球开局，也可以选择是否以一个国家地图开局
3、做好I18N，英汉双语，全界面

## 2026-05-04 实时制数值、地图视图、日志与动画增强

- Original prompt: 开局军队/民兵数值重设计、资源/AP 获取提升、缩放跳变与拖动范围修正、各地图视图完善、事件日志详细展示、进攻/侦察等动画区分。
- 已创建需求文档：`docs/requirements/2026-05-04-realtime-balance-map-logs-vfx.md`。
- 已创建任务文件：`tasks/in-progress/2026-05-04-realtime-balance-map-logs-vfx.md`。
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
- 已创建任务文件：`tasks/in-progress/2026-05-03-ai-response-language-follows-ui.md`，完成后迁移到 `tasks/done/2026-05-03-ai-response-language-follows-ui.md`。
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
- 已创建本地任务文件：`tasks/in-progress/2026-05-02-map-zoom-start-scope-i18n.md`。
- 初步判断：国家地图开局先实现为 GPU globe 的国家聚焦视角，不在本轮裁剪为独立平面地图。
- 已完成实现并迁移任务到 `tasks/done/2026-05-02-map-zoom-start-scope-i18n.md`。
- 已增强地图缩放，国家地图开局 smoke 结果为 `zoom=93->99/99/100`。
- 已新增轻量 I18N，并覆盖主要中英文 UI。
- 已通过 `npm run test`、`npm run lint`、`npm run build`、`npm run playwright:smoke`、`npm run playwright:map`。

## 2026-05-02 GPU 几何缓存推进

- 已将 `tasks/backlog/2026-05-02-gpu-map-geometry-cache-and-lod.md` 迁移到 `tasks/in-progress/2026-05-02-gpu-map-geometry-cache-and-lod.md`。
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

- 已选择 `tasks/backlog/2026-05-02-gpu-map-gameplay-layers.md` 作为下一项推进任务。
- 已迁移到 `tasks/in-progress/2026-05-02-gpu-map-gameplay-layers.md`。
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
  - `tasks/backlog/2026-05-02-gpu-map-geometry-cache-and-lod.md`
  - `tasks/backlog/2026-05-02-gpu-map-gameplay-layers.md`
  - `tasks/backlog/2026-05-02-gpu-map-binary-pipeline-worker.md`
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
  - `tasks/backlog/2026-05-02-gpu-action-animation-layer.md`
  - `tasks/backlog/2026-05-02-gpu-gameplay-overlay-events.md`
  - `tasks/backlog/2026-05-02-hud-uiux-polish.md`
  - `tasks/backlog/2026-05-02-vfx-performance-quality-settings.md`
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
- 已继续推进 `tasks/in-progress/2026-05-02-gpu-action-animation-layer.md`。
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
- 已创建实施任务：`tasks/in-progress/2026-05-03-realtime-core-loop-replacement.md`。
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
- 已新增后续任务：`tasks/backlog/2026-05-03-render-model-systems-separation.md`。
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
  - `tasks/in-progress/2026-05-02-gpu-map-geometry-cache-and-lod.md` 已迁移到 `tasks/done/2026-05-02-gpu-map-geometry-cache-and-lod.md`。
  - 新增后续 backlog：`tasks/backlog/2026-05-03-gpu-fill-lod-picking-cache.md`。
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
- 已创建任务：`tasks/in-progress/2026-05-03-country-focus-start-distribution.md`。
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
- 已新增 backlog：`tasks/backlog/2026-05-04-realtime-operation-animation-smoke.md`。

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
