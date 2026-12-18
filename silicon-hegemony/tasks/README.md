# 项目任务看板

更新于 2026-12-18。

当前 **14 份进行中、5 份待办、90 份归档**。进行中的文件含 1 份父索引，待办含 4 份独立联调任务和 1 份暂停的素材任务。

- `done/` 保存已交付阶段及此前的历史任务。首版原卡的未勾选扩展由后续任务承接，已有验收记录及历史正文随原卡归档。
- `in-progress/` 跟踪开发与回归整改，`backlog/` 登记余下的联调。各联调卡标出本机证据、实际场景及通过条件。
- 现行依据：[战略指挥设计](../docs/requirements/2026-12-16-strategic-command-system-design.md)、[民用单位自治与工单](../../silicon-hegemony-WebGL/docs/civic-autonomy.md)、[单机仿真分线程实测](../docs/reports/2026-12-17-local-simulation-worker.md)、[进行中任务本轮实施与验证](../docs/reports/2026-12-17-in-progress-task-pass.md)、[本轮继续推进与验收](../docs/reports/2026-12-17-active-and-backlog-implementation.md)、[HUD、民用地图与画质验收](../docs/reports/2026-12-17-hud-civic-tools-quality.md)、[密集救护与无外部模型民用长局](../docs/reports/2026-12-17-live-rescue-and-civic-planning.md)、[历史进度](../progress.md)。

12 月 17 日的 11 项本地验证见[顺序验收记录](../docs/reports/2026-12-17-ordered-11-task-closeout.md)。12 月 18 日的完成范围和接续任务在下方登记。

## 进行中（14）

- [科研与实体建筑双向前置](in-progress/2026-12-17-research-building-prerequisites-plan.md) · 继续其他产业和科研组合、候选与权威执行的一致性。 [民用首链归档](done/2026-12-18-industry-rail-local.md)
- [战场创伤、装甲跳弹与载具撤离](in-progress/2026-12-17-battlefield-trauma-armor-evacuation-plan.md) · 继续多来源创伤、未覆盖动作、殉爆和连续撤离。 [装甲跳弹本地阶段](done/2026-12-18-armor-ricochet-local.md) · [民用照护本地阶段](done/2026-12-18-care-shuttle-local.md)
- [合并后民用复验：16 类设施、4 类居民接驳、私房真双端与长局](../docs/reports/2026-12-18-civic-post-merge-acceptance.md)。两张计划仍在进行，分母、网络和长局边界见报告。

- [审计后整改与验收计划](in-progress/2026-12-17-post-audit-remediation-plan.md)：本轮启动民用收粮、装卸、拓田、补粮调度和可独立复核的回归；发布与双端、真实设备测试保留后置，未标通过。 · [初轮本地报告](../docs/reports/2026-12-17-post-audit-remediation-local.md) · [磨坊扩容、带货工人与双种子长局](../docs/reports/2026-12-17-civic-milling-and-loaded-haul.md) · [P0/P1 装卸与备件磨粮复验](../docs/reports/2026-12-18-civic-p0-p1-warehouse-and-milling.md)

- [战场伤亡、救护与战后恢复实施计划](in-progress/2026-12-17-battlefield-human-cost-plan.md)：已支持卧姿担架车辆装卸，区域恢复趋势、医院粮药和避难/重建优先级已接入；已加伤情姿态、空间语音、四分钟恢复对照和密集救护定向回归；已实测 RTX 4070 Laptop 同屏 68 个角色、4 路并行救护和粮药单次结算；收治粮药不会被另一个调度提前扣，缺药现场稳定后继续等待；全模型、低端真机、其他密集/恢复场景及联机权限仍未完，不按仅联调归档。
- [大父任务：现代世界沙盒大战略融合](in-progress/2026-06-06-grand-fusion-sandbox-strategy-parent.md) · 跨系统总索引。原 P1、P2 基础阶段已归档，P9 联调进入新队列。
- [现代经济与科技后续开发](in-progress/2026-12-18-economy-technology-followups.md) · 承接 P1.2–P1.5、P2.2–P2.5 的产线、经济联动、科技图谱和策略扩展。
- [现代战略导弹与玩家沙盒工具任务](in-progress/2026-06-06-modern-strategic-missile-and-player-sandbox-tools.md)：民用部分已增加可选计费投放、己方落点校验和正常施工；四种现行许可人员和五种设施用权威物理报价，过期或重复拒绝零扣；正常桌面与窄屏按真点验收。原混合范围保留，旧入口不恢复。

### 上轮开工、仍在进行中（7）

- [增强游戏音效任务](in-progress/2026-05-01-enhance-game-audio.md)：民用施工、翻新、入库、研究完成、贸易及可见严重短缺用独立提示；真实许可/拒绝和静音、暂停恢复通过双语 Web Audio 量测。原其他声场并非仅差联调。
- [增强特效动画任务](in-progress/2026-05-01-enhance-vfx-animation.md)：现行 WebGL 增加已行过的实体货车轨迹、真实城镇短缺、科研/贸易状态及民用地图模式切换；正式帧验证暂停和减动态，不依赖旧 GPU globe 或图片资产。原其他范围保留。
- [VFX 性能与质量档位任务](in-progress/2026-05-02-vfx-performance-quality-settings.md)：民用事件增加玩家可选关闭、低、中、高四档，局部标记上限 0/2/4/8，低资源和减少动画使用静态标记。最终 RTX 生产矩阵覆盖四档真实地图操作、两种语言与触屏模拟；关档释放驻留且继续 Worker，低档限制与画质选择分开。全局其他特效及低端真机仍留原卡。
- [现代生产、补给与枪炮战斗深化任务](in-progress/2026-06-02-modern-worldbox-modern-combat-production-logistics.md)：已接续民用生产与后勤：同步判断粮药、住房、用电、实体两站运输到达时间与资源承诺；在途不是库存。原狭窄第二站 9+6 实收，封仓另局 9 实收、6 真实返库不丢。原非民用范围继续未做，旧入口不恢复。
- [P7 外交与战争目标](in-progress/2026-06-06-diplomacy-war-goals.md)：接续既有民用贸易协议：短暂停止游戏内贸易收益；撤回、到期及失效有独立权威履历，读档保留，未改关系或通行，实际药品跨城仍到账。只做民用外交，不把原攻防目标当作联调完成。
- [P6 本地规则大战略](in-progress/2026-06-06-local-grand-strategy-planner.md)：实际本地 AI 将补粮药、恢复住房/诊所、发电扩产及民用科研同轮比较，至多新增一个事项；按预算和当前承诺、有效到货时间计算。正式无 LLM 浏览器已跑 603 模拟秒，住房和科研实结、补粮真实送达；修复已完工却重开、已建址却重复建议及旧摘要让规划重复承诺；本地双语民生原因可核对且不发给房间。不把该民用长局或独立电网定向当作其余验收。
- [P8 UI 信息架构](in-progress/2026-06-06-ui-information-architecture.md)：实际双语民用导航两步进入资源/科研/关系/自治，三步进己方真城市；键盘、焦点、桌面/手机尺寸生产验收通过。原其他面板、实体机和跨端保留。

## 待办（5）

### 待联调（4）

- [装甲跳弹与受击表现联调](backlog/2026-12-18-combat-ricochet-integration-acceptance.md) · 正常交战、跨端二次碰撞、各单位命中表现与密集场面。
- [民用玩法跨设备房间与真机联调](backlog/2026-12-18-civic-network-device-acceptance.md) · 实际双端、房主接管、权限撤回、密集救护与触控设备。
- [外部 AI 端点与 MCP 实际联调](backlog/2026-12-18-ai-endpoint-mcp-integration-acceptance.md) · 真实端点降级、科研候选与权威准入、回执及授权。
- [P9 现行 WebGL 30 分钟可玩性与交付联验](backlog/2026-12-18-p9-playability-integration-acceptance.md) · 本地与端点增强整局、持续供给、性能证据和候选版本。

### 暂停（1）

- [生成 VFX/UI 素材包与资产管线任务](backlog/2026-05-02-generated-vfx-asset-pack.md)：按原记录保持暂停。

## 12 月 18 日已完成阶段（8）

- [P1 现代经济资源核心](done/2026-06-06-modern-economy-resource-core.md) · 基础资源、经济结算与民用首版。
- [P2 科技树核心](done/2026-06-06-technology-tree-core.md) · 科研状态、基础准入及六个民用节点。
- [装甲判定与跳弹续飞](done/2026-12-18-armor-ricochet-local.md) · A1、A2 的 Core、WebGL 和生产浏览器本地验收。
- [民用科研前置与铁路投产](done/2026-12-18-industry-rail-local.md) · 两条民用链、停复工、真实施工和冷读档。
- [民用救护、出院复工与道路接驳](done/2026-12-18-care-shuttle-local.md) · 改送、实体上下车及四种市政车型。
- [民用仓站装卸与备件磨粮](done/2026-12-18-civic-warehouse-milling-local.md) · 装卸位、动作交接、实体到仓和磨粮账本。
- [民用私有房间本机双端](done/2026-12-18-private-room-local.md) · 实际 WebSocket 增量、接管、重连和本机隔离。
- [民用战略指挥、界面与声画](done/2026-12-18-civic-ui-strategy-local.md) · 已验收的本地策略、工具、导航、音效和画质范围。

## 12 月 17 日归档 · 现行 WebGL 首版（2）

- [HUD 与 UI/UX 优化任务](done/2026-05-02-hud-uiux-polish.md)：资源/行动/日志、移动端镜头与图层、站点与抽屉互斥；双语桌面/触屏及可访问操作通过。独立 P8 不随此结项。

- [P4 地图沙盒工具](done/2026-06-06-map-sandbox-tools.md)：选择、民用人员、住房施工和货车厂生产完成首版；通过真实点选、拒绝/取消、收据和竣工证据，不恢复 V2。

## 12 月 17 日归档 · 不适用（1）

- [在线文档回迁与地图边界渲染优化任务](done/2026-05-01-online-docs-migration-map-render-optimization.md)：按用户确认，项目没有 Notion 文档。保留本地历史，不访问外部文档。

## 历史验收移交（1）

- [原 P9 30 分钟可玩性验收](done/2026-06-06-playability-30-minute-acceptance.md)保留原剧本。实际验证、指标及报告统一登记在[新 P9 任务](backlog/2026-12-18-p9-playability-integration-acceptance.md)。

## 此前归档：首版交付（1）

- [P3 生产线与后勤核心第一刀](done/2026-06-06-production-lines-logistics-core.md)：单厂排产、城镇在途明细、同一货车两站收货及区域电网守恒已验证；结项原首版，不把后续边界或联调标成完成。

## 后续开发顺序

1. 医疗继续其他恢复场景、不同硬件/更高密度及模型覆盖；本轮早援、晚援、无额外援助的同档时间线已有定向证据。
2. 民用生产、补给和科研继续其他跨目标联动；不重做已验证的单厂派工、逐站发电、双站到货与共同排程。
3. P4/HUD 首版已归档；P8、P7 与民用声画均已有运行切片；继续原卡其余允许的范围、不照搬 V2、不把真实开发缺口变成联调。素材生成保持暂停；Notion 外部事项不适用。

上轮清理记录：核对 36 份进行中和 12 份待办，原阶段结项 15 份、旧方案归档 15 份、另有 6 份移回待办。以下两组保留该轮记录。

## 上轮归档：原阶段完成（15）

- [任务：实时制 P0 性能优化：状态增长治理与拖动渲染解耦](done/2026-05-04-realtime-performance-p0-render-state-split.md)：P0 快照与历史裁剪、HUD 订阅拆分、拖动解耦均已有实现和 smoke 记录；长期 Worker 化是后续性能议题。
- [AI 国家领土分配完整性修复任务](done/2026-05-05-ai-country-territory-allocation.md)：正文已标完成，10 项清单已勾选，最终回归和构建已有记录。
- [地图边界拓扑质量与细节修复](done/2026-05-26-map-boundary-topology-quality.md)：边界拓扑、LOD、缓存和浏览器验收已有记录，后续源数据打磨不属于本切片。
- [地图几何缓存渐进式加载优化](done/2026-05-26-map-geometry-progressive-loading.md)：轻量目录与重型几何分开加载已实施；Setup 与地图加载探针已有实测。
- [全面战争沙盒 Phase 0：架构冻结与数据契约](done/2026-05-26-total-war-sandbox-architecture.md)：Phase 0 架构与数据契约已有 schema、保存兼容和回归记录。
- [全面战争沙盒 Phase 3：实体移动、射击与占领](done/2026-05-26-total-war-sandbox-combat-occupation.md)：Phase 3 原计划的 6 项切片已完成，原文有单测和浏览器记录；只归档首版范围。
- [全面战争沙盒 Phase 1：实体基础与开局生成](done/2026-05-26-total-war-sandbox-entity-foundation.md)：开局实体、地块摘要和持久化均有实现及测试，地图视图也有浏览器核验。
- [全局像素风美术第一刀](done/2026-06-06-pixel-art-style-pass.md)：全局 UI 第一轮美术样式已有实现、构建与烟测。后续资源和界面工作不是首版验收项。
- [Map V3 Default Smoke Gate](done/2026-06-08-map-v3-default-smoke-gate.md)：已有不使用强制参数的默认 V3 路径和同路径烟测结果，13 项清单已经勾选。
- [Map V3 Entity Glyph Atlas Smoke](done/2026-06-08-map-v3-entity-glyph-smoke.md)：契约已进入实际 Playwright 脚本，正文记录原生产候选上的运行结果。
- [Map V3 Next Slice Readiness](done/2026-06-08-map-v3-next-slice-readiness.md)：就绪审计已交付，正文明确默认切换阻塞解除；后续局部分块未据此标完成。
- [Map V3 Radar / Air-Defense Coverage Smoke](done/2026-06-08-map-v3-radar-air-defense-smoke.md)：正文已经标 `done`，有已落地的 smoke 脚本和历史验证记录。
- [Map V3 Runtime Skeleton](done/2026-06-08-map-v3-runtime-skeleton.md)：骨架范围和 4 项验收已有实现记录；后续主发布入口改用独立 WebGL。
- [Map V3 WorldBox Pixel Agents](done/2026-06-08-map-v3-worldbox-pixel-agents.md)：60 项首版清单均完成并有浏览器记录；末尾列出的长期视觉与自治缺口不视为已完成。
- [像素沙盘旧逻辑运行审计](done/2026-12-09-legacy-runtime-audit.md)：运行审计及各轮复核均有报告；归档审计，不代表审计列出的兼容代码、谨慎保留项已删除。

## 上轮归档：旧方案接替或退役（15）

- [GPU 玩法 Overlay 完整化任务](done/2026-05-02-gpu-gameplay-overlay-events.md)：这是旧 GPU globe 玩法图层的未开子项。现行地图不沿用该旧图层入口；单项可读性需求可在新主线单独评估。
- [GPU 地图二进制资产与 Worker 管线任务](done/2026-05-02-gpu-map-binary-pipeline-worker.md)：旧 globe 的全量 GeoJSON 与二进制缓存后续方案不再作为主线任务；现行 WebGL 性能问题应按现有运行时重新测量。
- [GPU 地图玩法图层迁移任务](done/2026-05-02-gpu-map-gameplay-layers.md)：这是旧 GPU globe 的图层迁移方案；V3 技术决策及现行 WebGL 主运行时已接替，不再沿旧图层扩展。
- [实时制改造设计任务](done/2026-05-02-realtime-simulation-transition-design.md)：实时核心循环已有独立完成记录，后续规则以现代沙盒 GDD 与当前战略指挥契约为准。旧任务原有未勾选内容不改成完成。
- [实时沙盘渲染模型与系统分层任务](done/2026-05-03-render-model-systems-separation.md)：旧 GPU/operation 耦合的分层方案已由独立 Core 与 WebGL 的生产结构接替；新运行时若再出现性能问题，另按当前路径排查。
- [看海模式实时制子系统细化任务](done/2026-05-03-spectator-realtime-subsystems-design.md)：已有子系统细化文档；剩余的旧父任务状态同步已由后续沙盒 GDD 和战略指挥设计接替，未将旧设计的全部玩法标成完成。
- [任务：实时 operation 动画 Playwright 验证脚本](done/2026-05-04-realtime-operation-animation-smoke.md)：旧 operation/job 计数与 GPU action path 不是现行像素沙盘验收入口，改用本地战略目标和实体动作 smoke。
- [全面战争沙盒 Phase 4：AI 战略指挥接入](done/2026-05-26-total-war-sandbox-ai-command.md)：旧 CommandIntent 迁移阶段留下的兼容入口已由现行战略目标契约接替，旧接口不再作为像素沙盘待办。
- [全面战争沙盒 Phase 6-7：生产补给实体化与旧数值系统退场](done/2026-05-26-total-war-sandbox-migration.md)：旧阶段迁移已由后续运行审计、实体后勤和战略准入分步承接；不以此认定所有建筑状态、长局或历史兼容目标已全部验收。
- [全面战争沙盒 Phase 2：Mission 执行系统](done/2026-05-26-total-war-sandbox-mission-system.md)：旧 Mission 阶段的基础工作保留为历史；未勾选的旧入口专属行为不作为当前沙盘待办，现行战略目标和单位工单分开管理。
- [全面战争沙盒 Phase 5：实体渲染与战场可读性](done/2026-05-26-total-war-sandbox-rendering-and-ux.md)：老网页的点阵、图层和尾迹计划由后续 V3 和 WebGL 实体呈现接替；不据此宣布所有渲染目标达成。
- [现代 WorldBox Agent / Settlement 基础任务](done/2026-06-02-modern-worldbox-agent-settlement-foundation.md)：旧省域 Agent/Job 首版由实体自治与城镇工单接替。长期迁徙、家庭等设想保留在历史记录中，未标为完成。
- [Three.js 地图 Runtime 重做与 LOD](done/2026-06-02-threejs-map-runtime-rewrite-and-lod.md)：正文已经明确该任务转为旧版止血并把长期方案移交 V2，随后 V3 和 WebGL 又接替了原路径。
- [地图 Runtime V2 彻底重做](done/2026-06-06-map-runtime-v2-rebuild.md)：V3 的技术决策明确不再延续 V2，现行 WebGL 也没有把 V2 当主入口；未勾选项按历史保留。
- [地图 Runtime V3 彻底重做大父任务](done/2026-06-08-map-runtime-v3-total-rebuild-parent.md)：旧 V3 默认门禁已经通过，后续主发布改用独立 WebGL。旧资源物理删除不随此归档执行，仍仅保留为历史风险。
