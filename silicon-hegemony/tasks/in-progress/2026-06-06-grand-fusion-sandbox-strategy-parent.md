# 大父任务：现代世界沙盒大战略融合

- 状态：in-progress
- 创建日期：2026-06-06
- 优先级：P0
- 关联 GDD：`docs/gdd/2026-06-06-grand-fusion-sandbox-strategy-gdd.md`
- 关联需求：`docs/requirements/2026-06-06-grand-fusion-sandbox-strategy-requirements.md`
- 关联既有需求：
  - `docs/requirements/2026-06-02-modern-worldbox-sandbox-and-ai-toggle.md`
  - `docs/requirements/2026-06-06-modern-strategic-missile-and-player-sandbox-tools.md`
  - `docs/requirements/2026-05-26-total-war-sandbox-roadmap.md`

## 父目标

把当前 `Silicon Hegemony` 从“实时 AI 看海 + Total War Sandbox + 玩家手动指挥”升级为一个融合现代 WorldBox、自演化城市、现代经济、科技树、战略导弹、赛博、AI/本地规则和大地图战争的现代世界沙盒大战略游戏。

成功标准：

```text
玩家能在现代地球上观察世界自演化，也能直接投放、研发、生产、调兵、打击和处理危机；LLM 可关闭，本地规则和玩家操作仍能让游戏正常运行。
```

## 当前基础

- GPU Globe 已存在，地图性能已多轮优化。
- Total War Sandbox 已有实体、Mission、战斗事件、行军表现和占领。
- Agent/Settlement/Job 基础已存在。
- LLM 开关和本地规则降级已有第一版。
- 玩家 `DEPLOY_ENTITY` 和 `STRATEGIC_STRIKE` 已有第一版。
- 战略导弹、移动发射车、导弹井、防空阵地和导弹 combat event 已有第一版。

## 生产原则

- 每个阶段交付一个能跑、能看、能测的闭环。
- 不把新系统只写成文档或空 schema。
- 不让 LLM 直接决定结算。
- UI 先 summary，再 drilldown。
- Three.js 不持有规则真相，只消费 descriptor。
- 所有大系统必须有调试文本出口和测试。

## 阶段总览

| 阶段 | 名称 | 目标 | 状态 |
| --- | --- | --- | --- |
| P0 | 顶层设计与父任务 | GDD、需求、父任务落地 | done |
| P1 | 经济资源核心 | 资源库存、生产、消费、短缺 | [首版完成](../done/2026-06-06-modern-economy-resource-core.md)，[后续开发](2026-12-18-economy-technology-followups.md#经济扩展) |
| P2 | 科技树核心 | 科技数据、研发、解锁、UI | [首版完成](../done/2026-06-06-technology-tree-core.md)，[后续开发](2026-12-18-economy-technology-followups.md#科技扩展) |
| P3 | 生产线与后勤 | 工厂槽位、库存与实体转运 | done（第一刀；原扩展待定） |
| P4 | 地图沙盒工具 | 地图点选投放、创造/挑战边界 | done（现行 WebGL 民用首版） |
| P5 | 战略武器增强 | 库存、防空覆盖、拦截预估、VFX | pending |
| P6 | 本地规则大战略 | 经济/科技/战争目标驱动 AI 行为 | in-progress（民用子项） |
| P7 | 外交与战争目标 | 开战、停火、条约、战争目标 | in-progress（民用子项） |
| P8 | UI 信息架构 | 经济、科技、战略武器、外交视图 | in-progress（民用子项） |
| P9 | 30 分钟可玩性验收 | 长局稳定、性能、playtest 报告 | [新联调卡待验](../backlog/2026-12-18-p9-playability-integration-acceptance.md) |

## 2026-12-18 执行索引

P1、P2 原基础阶段已归档。各自的后续扩展由[经济与科技后续开发](2026-12-18-economy-technology-followups.md)承接。民用双端、战斗、端点和完整长局的现场验收见[任务看板](../README.md)。

## 2026-12-17 执行索引

父卡不重复实现子卡，也不把未交付事项改成完成。当前六卡按看板顺序处理：救护/恢复 → 本索引 → P1 经济 → 混合沙盒迁移卡 → P3 生产物流 → P2 科技。P4、P6、P7、P8 的开放设计要求仍保留在各自卡片，不能由整理父卡结项；P9 为仅余确认的验收卡，已单独归档但未验收。民用切片已分别记录在救护、经济、混合沙盒、生产物流和科技五张卡；P3 第一刀的已知民用缺口验证后归档，其余未覆盖范围保留，不将父索引视为结项。第三轮补了单机民用四分钟恢复对照，以及算力、电力、实体厂房和研究效果的闭环，详见两张子卡；原其他子卡不改状态。第四轮已补电站本体、逐站排产及无网建设/调产策略，并把民用科研接到城镇危机压力；原跨任务依赖不据此关闭。单机仿真与绘制已分线程，[实测报告](../../docs/reports/2026-12-17-local-simulation-worker.md)原样保留，不代表房主/联机路径迁移。

继续推进轮：P4/P6/P7/P8 曾转进行中；P4 现行 WebGL 民用首版已定向验收归档，P6 将民用经济和科研同轮协调，其他子项按各自进度验证。父索引依赖真实开发仍未完成。

## P0 顶层设计与父任务

### 目标

- 固化融合方向。
- 把现代 WorldBox、战略导弹、大战略科技/经济和本项目特色写成统一系统，而不是散任务。

### 已完成

- [x] 新增 GDD：`docs/gdd/2026-06-06-grand-fusion-sandbox-strategy-gdd.md`
- [x] 新增需求：`docs/requirements/2026-06-06-grand-fusion-sandbox-strategy-requirements.md`
- [x] 新增父任务：`tasks/in-progress/2026-06-06-grand-fusion-sandbox-strategy-parent.md`
- [x] 已把完成情况同步到 `progress.md`。

### 待办

- [x] 创建 P3 子任务文件：`tasks/done/2026-06-06-production-lines-logistics-core.md`
- [x] 创建 P4 子任务文件：`tasks/done/2026-06-06-map-sandbox-tools.md`
- [x] 创建 P6 子任务文件：`tasks/in-progress/2026-06-06-local-grand-strategy-planner.md`
- [x] 创建 P7 子任务文件：`tasks/in-progress/2026-06-06-diplomacy-war-goals.md`
- [x] 创建 P8 子任务文件：`tasks/in-progress/2026-06-06-ui-information-architecture.md`
- [x] 创建 P9 子任务文件：`tasks/done/2026-06-06-playability-30-minute-acceptance.md`（现已移出开发队列，未验收）。
- [ ] 根据后续实现整合已有 P5 战略武器任务文件与 P5 增强验收。

## P1 经济资源核心

### 目标

建立现代经济的最小真相：资源进入、消耗、库存、短缺和事件。

### 子任务

- [x] 定义 `resourceCatalog`：
  - 食物
  - 电力
  - 燃料
  - 工业材料
  - 弹药
  - 医疗品
  - 芯片
  - 算力
- [x] 在 `totalWarSandbox` 或独立 economy state 中增加：
  - faction resource stockpile
  - settlement resource demand
  - production delta
  - shortage state
- [x] 新增 economy tick：
  - 生产
  - 消费
  - 库存上下限
  - 短缺事件
- [x] 地块详情展示资源 summary。
- [x] `render_game_to_text()` 暴露 economy summary。
- [ ] 把资源短缺进一步接入 Mission 效率、生产线调整和战略武器库存。
  - 2026-06-06：已接入生产线输入瓶颈；Mission 效率、玩家调整和战略武器库存仍待做。

### 验收

- [x] 无 LLM 开局后，经济 tick 可推进。
- [x] 至少一种资源短缺会生成 world event。
- [x] 单元测试覆盖生产、消费、短缺、库存上限。
- [x] `npm run lint`
- [x] `npm test -- tests/game/economyResourceCatalog.test.js tests/game/economyResourceSystem.test.js`
- [x] `npm run build`
- [x] 浏览器 smoke：`BASE_URL=http://127.0.0.1:5183/silicon-hegemony npm run playwright:smoke`

### 当前完成记录

  - 2026-06-06：完成第一刀 `tasks/done/2026-06-06-modern-economy-resource-core.md`。
- 资源目录和库存迁移已接入 `totalWarSandbox`。
- 实时 economy tick 已能写入 settlement/faction summary、短缺事件和 world event。
- 地图详情和 `render_game_to_text()` 已能读取 economy summary。
- 真实全量开局 smoke：第一个经济 tick 后 `economySummary.settlementCount=19`、`factionCount=2`。

### 设计公式

```text
available = stockpile + production + imports
demand = civilianDemand + factoryDemand + militaryDemand + maintenanceDemand
shortageSeverity = max(0, demand - available) / max(1, demand)
```

## P2 科技树核心

### 目标

建立可扩展科技树，让玩家和 AI 都能读取科技状态，科技能解锁系统能力。

### 子任务

- [x] 新增 `technologyCatalog`。
- [x] 定义科技域：
  - 民生与城市
  - 工业与物流
  - 计算与 AI
  - 赛博与电子战
  - 常规军事
  - 战略武器与防御
  - 外交与治理
- [x] 新增 faction technology state：
  - completed
  - researching
  - progress
  - available
- [x] 新增 research tick。
- [x] 科技完成后应用 unlock/modifier。
- [x] 新增科技树 UI 第一版。
- [x] prompt 和本地规则读取科技摘要。
- [ ] 完整科技树视图：按域/层级布局、节点连线、筛选和详情侧栏。

### 验收

- [x] 玩家能选择科技并看到进度。
- [x] 至少一个科技解锁新 action、entity、weapon 或 production modifier。
- [x] UI 展示锁定、可研究、进行中、已完成。
- [x] 测试覆盖前置、进度、完成、解锁。

### 当前完成记录

  - 2026-06-06：完成第一刀 `tasks/done/2026-06-06-technology-tree-core.md`。
- 玩家指挥面板新增 `RESEARCH_TECHNOLOGY`，可选择可研究节点。
- 实时 research tick 会推进当前研究，完成后生成 `technology` world event。
- `render_game_to_text()` 暴露 `technologySummary`。
- AI prompt 和本地规则已能读取科技摘要。

## P3 生产线与后勤

### 目标

把经济资源变成战争和城市发展的约束，而不是只显示数字。

### 子任务

- [x] 定义 production line：
  - 食品加工
  - 电网
  - 燃料炼制
  - 材料工厂
  - 弹药工坊
  - 医疗补给
  - 芯片产线
  - 数据中心
- [x] 工厂槽位和效率。
- [ ] 弹药/燃料/电力影响 Mission 效率。
- [ ] 补给车队从“移动实体”升级为装载、运输、卸载。
- [x] 地块详情展示生产线效率和瓶颈 summary。
- [ ] 短缺警报和经济面板 drilldown。

### 验收

- [x] 城市产业能派生生产线并输出资源。
- [x] 输入不足会形成生产线瓶颈。
- [x] 生产线摘要进入 `economySummary` 和地块详情。
- [ ] 弹药不足降低进攻 Mission 输出或延迟。
- [ ] 燃料不足降低载具移动或装甲出勤。
- [ ] 电力不足降低数据中心/防空能力。
- [ ] 生产线调整会产生 economy event。

### 当前完成记录

- 2026-06-06：完成第一刀 `tasks/done/2026-06-06-production-lines-logistics-core.md`。
- 新增生产线目录和 settlement 生产线汇总。
- economy tick 已使用生产线产出，并把生产线输入需求纳入消费。
- 科技 modifier 已能影响部分生产线效率和基础资源需求。
- 地块详情显示生产线槽位与效率，瓶颈使用 warning tone。
- 窄测试通过：`npm test -- tests/game/productionLineSystem.test.js tests/game/economyResourceSystem.test.js tests/game/technologySystem.test.js tests/game/realtimeSimulationEngine.test.js tests/store/renderSnapshotSelectors.test.js`。
- 全量 `npm test` 通过，255 项 pass。
- `npm run lint`、`npm run build` 和 `BASE_URL=http://127.0.0.1:5183/silicon-hegemony npm run playwright:smoke` 通过。
- 浏览器默认本地局验证：`gameStatus=realtime_running`、`canvasCount=1`、`economySummary.productionLineCount=141`、`productionLineSlots=133.56`。

## P4 地图沙盒工具

### 目标

把玩家投放从指挥面板升级为地图工具，形成现代 WorldBox 式操作感。

### 子任务

- [ ] 工具栏模式：
  - 选择工具
  - 地图 hover 预览
  - 点击投放
  - 取消/切换
- [ ] 投放参数：
  - 数量
  - 势力归属
  - 散布半径
  - entity type
  - challenge mode 费用/冷却
- [ ] 投放事件和历史记录。
- [ ] 浏览器 smoke 验证地图点选投放。

### 验收

- [ ] 玩家能在 globe 地图点选地块投放步兵/载具/建筑。
- [ ] 投放实体能在地图 glyph 层显示。
- [ ] 创造模式不扣 AP，挑战模式按规则扣资源或冷却。

## P5 战略武器增强

### 目标

把当前完成时结算的 `STRATEGIC_STRIKE` 升级为有库存、有防御、有可视化、有战略代价的系统。

### 子任务

- [ ] 导弹库存：
  - weaponType stockpile
  - production cost
  - launcher cooldown
- [ ] 防空网络：
  - 覆盖半径
  - overlapping bonus
  - 电力/算力/雷达依赖
- [ ] 战略武器面板：
  - 可用发射平台
  - 目标拦截概率
  - 命中伤害预估
  - 升级风险
- [ ] Three.js VFX：
  - 大圆弧弹道
  - 飞行轨迹
  - 拦截点爆闪
  - 命中冲击波
  - EMP 环形波

### 验收

- [ ] 玩家发射前能看到风险/拦截预估。
- [ ] 地图上能看到导弹飞行和拦截/命中。
- [ ] 防空阵地覆盖多个地块。
- [ ] 库存不足时发射会被拒绝并显示原因。

## P6 本地规则大战略

### 目标

让无 LLM 的 AI 势力也能根据经济、科技、战场和外交状态做基本大战略。

### 子任务

- [ ] 本地规则输入摘要：
  - 资源短缺
  - 科技路线
  - 前线压力
  - 军事实体
  - 战争目标
  - 导弹威胁
- [ ] Utility scoring：
  - 建设
  - 研发
  - 生产
  - 防御
  - 进攻
  - 补给
  - 外交
- [ ] 输出统一 CommandIntent。
- [ ] LLM prompt 只读取同一摘要。

### 验收

- [ ] 关闭 LLM 后 AI 仍能基于资源短缺选择建设或生产。
- [ ] AI 不会在没有侦察/高价值目标/升级条件时滥发战略打击。
- [ ] 本地规则决策写入 reason。

## P7 外交与战争目标

### 目标

把战争从“相邻进攻”升级为目标驱动。

### 子任务

- [ ] 外交状态：
  - peace
  - tension
  - war
  - ceasefire
  - alliance
  - trade
  - sanctions
- [ ] 战争目标：
  - border
  - resource
  - facility_strike
  - defense
  - deterrence
- [ ] 终战条件。
- [ ] 世界事件和 UI。

### 验收

- [ ] 至少一种战争目标可驱动 Mission 选择。
- [ ] 达成目标或战损过高可停火。
- [ ] 玩家能看到战争目标和进度。

## P8 UI 信息架构

### 目标

把复杂系统放进可扫描、可操作、不会压垮玩家的 UI。

### 子任务

- [ ] 经济视图。
- [ ] 科技树视图。
- [ ] 战略武器视图。
- [ ] 外交视图。
- [ ] 地块详情 drilldown。
- [ ] 设置页 AI 三层开关。

### 验收

- [ ] 关键面板无文字溢出。
- [ ] 中英文文案齐全。
- [ ] 新手 3 次点击内能找到经济、科技、导弹状态。

## P9 30 分钟可玩性验收

实际验收使用[新 P9 联调卡](../backlog/2026-12-18-p9-playability-integration-acceptance.md)。原剧本见[历史任务](../done/2026-06-06-playability-30-minute-acceptance.md)。

### 目标

用真实局验证系统不是“功能堆叠”，而是可玩的融合沙盘。

### 子任务

- [ ] 30 分钟无 LLM 本地局。
- [ ] 30 分钟 LLM 增强局。
- [ ] 创建 playtest report。
- [ ] 收集性能指标。
- [ ] 收集经济健康指标。
- [ ] 记录玩家是否理解：
  - 为什么短缺
  - 科技解锁了什么
  - 导弹为什么被拦截
  - AI/本地规则为什么开战

### 验收

- [ ] 无崩溃。
- [ ] 无世界停摆。
- [ ] 地图交互可接受。
- [ ] 玩家能完成至少一次研究、一次生产调整、一次投放、一次常规 Mission、一次战略打击。

## RICE 初始排序

| 项目 | Reach | Impact | Confidence | Effort | RICE | 排序 |
| --- | ---: | ---: | ---: | ---: | ---: | --- |
| 经济资源核心 | 100 | 3 | 0.85 | 4 | 63.75 | 1 |
| 科技树核心 | 100 | 3 | 0.8 | 4 | 60 | 2 |
| 地图沙盒工具 | 100 | 2.5 | 0.85 | 4 | 53.125 | 3 |
| 战略武器增强 | 80 | 2.5 | 0.8 | 4 | 40 | 4 |
| 本地规则大战略 | 80 | 2.5 | 0.75 | 5 | 30 | 5 |
| UI 信息架构 | 100 | 2 | 0.8 | 6 | 26.67 | 6 |
| 外交战争目标 | 70 | 2 | 0.65 | 6 | 15.17 | 7 |

说明：RICE 只做初始排序。若地图性能或 UI 可理解性阻塞体验，应临时提升对应任务优先级。

## 验证命令模板

每个实现切片至少运行：

```powershell
npm run lint
npm test
npm run build
```

涉及浏览器/Three.js 的切片增加：

```powershell
$env:BASE_URL='http://127.0.0.1:5183/silicon-hegemony'; npm run playwright:smoke
$env:BASE_URL='http://127.0.0.1:5183/silicon-hegemony'; npm run playwright:military-perf
```

涉及玩家操作的切片增加对应 action smoke。

## 风险登记

| 风险 | 严重度 | 触发信号 | 处理 |
| --- | --- | --- | --- |
| 经济和科技同时开工导致失控 | 高 | 连续 2 天无可玩闭环 | 缩回 P1，只做资源短缺影响一个 Mission |
| Three.js 表现层过重 | 高 | smoke 卡顿或 draw call 激增 | 先做 descriptor 和文本调试，再做 VFX |
| AI/本地规则行为难解释 | 中 | 玩家不知道为何行动 | 每个 CommandIntent 必须带 reason |
| UI 菜单过深 | 中 | 玩家找不到科技/经济/导弹 | 主 Command Center 增加固定标签 |
| 导弹系统破坏平衡 | 高 | 一次打击无反制灭国 | 上线库存、防空、升级风险和冷却 |

## 2026-06-06 原始下一步建议

以下保留当时的切片安排；生产预设已实现，当前开发顺序见[任务看板](../README.md)。

当时建议继续 P3.2：

```text
生产线调整 UI + economy event + Mission 效率读取弹药/燃料/电力短缺
```

这一步会把生产线从“自动运行的经济真相”推进到“玩家和本地规则都能操作的战略旋钮”。

## 2026-06-06 并行推进分配

本轮目标是加速推进项目进度，使用 `gpt-5.5` + `xhigh` subagent 并行拆分互不冲突的任务包。各 agent 都必须先检查当前 worktree，不能 revert 他人改动。

| Agent | 类型 | 任务 | 写入范围 | 关键验收 |
| --- | --- | --- | --- | --- |
| Boyle `019e9d29-4263-7f90-b2da-ecae77ac658d` | worker | Map Runtime V2 `combatEffectDescriptors` / missile trajectory 第一刀 | `src/map-v2/WorldMapRuntime.js`、`tests/map-v2/worldMapRuntime.test.js`；必要时小改 `scripts/playwright-assault-smoke.mjs` | V2 debug 输出 combat effect 计数；reduced LOD 隐藏；unit test 覆盖 buffer 构建；lint 尽量通过 |
| Heisenberg `019e9d29-5e70-7963-9123-05a3843f4cb1` | worker | 让 `playwright:map`、`playwright:world-lod`、`playwright:military-perf` 支持 `MAP_RUNTIME=v2` | `scripts/playwright-world-globe-lod-smoke.mjs`、`scripts/playwright-military-performance-smoke.mjs`、`scripts/playwright-map-visual-smoke.mjs`；必要时 `package.json` | V2 smoke 可显式打开 `?mapRuntime=v2`，并按 runtime 区分断言 |
| Einstein `019e9d29-72a7-7511-869d-87c53c34f672` | worker | 像素风美术第一刀 | `styles/globals.css`；必要时少量 UI className | 全局像素风 token、硬边框、pixelated canvas/image、现代战争指挥中心可读性保留 |
| Nash `019e9d29-9255-7a23-abce-a9b9afdb2d69` | explorer | 只读整理未来 1-2 天最高杠杆任务顺序 | 不写文件 | 输出 6-10 个可并行任务包、冲突关系和主线程下一步建议 |

### 主线程本地职责

- 不触碰上述 worker 的主要写入范围，优先做任务治理、验收清单和最终集成审查。
- 等 agent 返回后按写入范围逐个 review，先集成 V2 smoke / V2 combat effect / 像素风中风险最低且验证充分的改动。
- 集成顺序建议：Heisenberg smoke scripts -> Boyle V2 effect layer -> Einstein pixel CSS；Nash 结果用于重排 P4-P9 优先级。
- 本轮主线程已补齐 P4、P6、P7、P8、P9 子任务文件，方便继续按独立 worker 切片推进。

### 并行结果

- Nash `019e9d29-9255-7a23-abce-a9b9afdb2d69`：只读完成 1-2 天任务包排序；建议主线程后续优先做 P3 Mission 效率读取弹药/燃料/电力短缺。
- Boyle `019e9d29-4263-7f90-b2da-ecae77ac658d`：完成 V2 combat effect layer 第一刀，详见 `tasks/done/2026-06-06-map-runtime-v2-rebuild.md`。
- Heisenberg `019e9d29-5e70-7963-9123-05a3843f4cb1`：完成 V2 smoke scripts 扩展，`playwright:map`、`playwright:world-lod`、`playwright:military-perf` 均支持 `MAP_RUNTIME=v2`。
- Einstein `019e9d29-72a7-7511-869d-87c53c34f672`：完成全局像素风美术第一刀，详见 `tasks/done/2026-06-06-pixel-art-style-pass.md`。

### 主线程集成验证

- `node --check scripts/playwright-world-globe-lod-smoke.mjs; node --check scripts/playwright-military-performance-smoke.mjs; node --check scripts/playwright-map-visual-smoke.mjs; node --check scripts/playwright-assault-smoke.mjs`：通过。
- `npm test -- tests/map-v2/worldMapRuntime.test.js tests/three/totalWarSandboxDescriptors.test.js`：通过，10 项通过。
- `npm run lint`：通过。
- `npm run build`：通过。
- `npm test`：通过，260 项通过。
- `BASE_URL=http://127.0.0.1:5187/silicon-hegemony npm run playwright:map-v2`：通过。
- `MAP_RUNTIME=v2 BASE_URL=http://127.0.0.1:5187/silicon-hegemony npm run playwright:assault`：通过。
- `MAP_RUNTIME=v2 BASE_URL=http://127.0.0.1:5187/silicon-hegemony npm run playwright:world-lod`：通过。
- `MAP_RUNTIME=v2 BASE_URL=http://127.0.0.1:5187/silicon-hegemony npm run playwright:military-perf`：通过。
- `MAP_RUNTIME=v2 BASE_URL=http://127.0.0.1:5187/silicon-hegemony npm run playwright:map`：通过。
- `BASE_URL=http://127.0.0.1:5187/silicon-hegemony npm run playwright:world-lod`：legacy 默认路径通过。
