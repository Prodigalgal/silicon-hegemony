# P2 子任务：科技树核心

- 状态 已完成原基础阶段
- 2026-12-18 归档记录 科技核心与六个民用节点保留在本卡。[P2.2–P2.5 后续开发](../in-progress/2026-12-18-economy-technology-followups.md#科技扩展)及[外部 AI 与 MCP 联调](../backlog/2026-12-18-ai-endpoint-mcp-integration-acceptance.md)分别承接余项，以下原清单保留原样。
- 创建日期：2026-06-06
- 优先级：P1
- 关联父任务：`tasks/in-progress/2026-06-06-grand-fusion-sandbox-strategy-parent.md`
- 关联需求：`docs/requirements/2026-06-06-grand-fusion-sandbox-strategy-requirements.md`
- 关联 GDD：`docs/gdd/2026-06-06-grand-fusion-sandbox-strategy-gdd.md`

## 目标

把大策略成长线接入运行时：势力拥有可扩展科技状态，玩家和 AI 可以选择研究节点，研究进度随实时 tick 推进，科技完成后解锁能力、应用 modifier，并能被 UI、prompt、本地规则和调试接口读取。

## 已完成

- [x] 新增 `src/game/technologyCatalog.js`：
  - 民生城市
  - 工业物流
  - 计算与 AI
  - 赛博电子战
  - 常规军事
  - 战略武器
  - 外交治理
- [x] 新增 `src/game/technologySystem.js`：
  - faction technology state
  - available/locked/completed/researching 判定
  - research tick
  - completion events
  - unlock/modifier 聚合
- [x] 初始 faction 挂载 `technology` 状态。
- [x] 新增玩家动作 `RESEARCH_TECHNOLOGY`。
- [x] 玩家指挥面板支持选择科技、显示前置不足/可研究/研究中/已完成。
- [x] 实时引擎推进 `researchTickMs`，科技完成后写入 `technology` world event。
- [x] `render_game_to_text()` 暴露 `technologySummary`。
- [x] AI prompt 暴露新科技摘要和 `RESEARCH_TECHNOLOGY` action。
- [x] 本地规则 builder 评分读取已完成科技。

## 验收

- [x] 玩家能选择科技并让 `technologySummary.factions[].researching` 更新。
- [x] AI 能通过 prompt/准入控制启动 `RESEARCH_TECHNOLOGY`。
- [x] 科技完成能生成 `technology` world event。
- [x] T2 科技在前置未完成时显示为锁定。
- [x] `npm test -- tests/game/promptGenerator.test.js tests/game/localCommandPlanner.test.js tests/game/actionValidation.test.js tests/game/technologyCatalog.test.js tests/game/technologySystem.test.js tests/game/realtimeSimulationEngine.test.js tests/store/playerActionPanelSelectors.test.js`
- [x] `npm run lint`
- [x] `npm run build`
- [x] `BASE_URL=http://127.0.0.1:5183/silicon-hegemony npm run playwright:smoke`
- [x] 浏览器手动 smoke：指挥 tab 可见“研究科技”，下拉显示可研究/前置未满足；玩家选择 `ai_command_assist` 后 `technologySummary.researchingCount=1`。

本轮实施前复核：原[时代科研面板](../../../silicon-hegemony-WebGL/src/components/hud/EraResearchPanel.jsx)已有分组、锁定、研究进度与跨时代效率说明，不是原计划的带依赖连线的独立科技树。[本地选题](../../../silicon-hegemony-core/src/ai/strategy/localCommandPlanner.js)会筛前置和按成本排序，并未基于资源缺口优先研究；P2/P6 有真实开发缺口，不仅是界面联验。

## 2026-12-17 民生科技

势力详情新增可筛选的民用科技树，覆盖民生、工业物流、算力研发和外交治理四类的六个节点，显示层级、依赖、解锁、代价和研究进度；存档列表列出本方已研发、已解锁和当前进度，兼容旧摘要。动态沙盘仅通过受限的民生科研政策提交，权威入口检查所属势力、节点范围、前置及正在进行的研究。无端点本地规划按己方粮药、电力、运输、芯片和算力瓶颈选择研究，不打断在研项目、不跨前置。定向验证包含实际引擎提交和旧存档兼容，Chromium 实际从势力页的科技树点选智慧电网并确认开始研究。智慧电网已实际启用区域电力交易，算力节点不能跳过前置；保留原卡其他领域的图谱、效果与跨系统联动，不按仅联调归档。

## 2026-12-17 第三轮：研究效果以实体产出为准

半导体研究通过现行权威动作完成后，真实数据中心在相同电力投入下提高算力产出；断电、停厂、损毁或易主仍不生产。像素沙盘的研究加成依据上一轮实际生产、库存算力，不再读取旧的抽象数据设施计数。原来的非像素规则留存。民用研究对产业和电网有可核对影响，原卡其他领域和剩余效果不算完成。

## 2026-12-17 第四轮：危机感知的民用选题

当前气候、收成、市场或能源类事件确实对本方城镇民生产生压力时，本地规划可以选择危机治理，并在已有决策理由中解释。外方城镇、未生效/已结束事件及未受压城镇不会促成该选项；急性粮药或电力缺口可以优先，已有研究不抢占。沿用当前权威 AI 研究入口和原有公共城镇指标，不读取医疗私有历史。定向回归确认正常决策准入能实际开研并记录原因。其余原规划领域及跨系统效果仍保持待做。

## 继续推进：科研与恢复、供给竞争

民用选题加入本地共同排程；实际急需的补粮、供电与恢复可先于新科研，一个周期只新增一个事项，不更改正在研究节点。保留此前危机治理和智能电网、实体算力的可验证效果。没有承诺其余领域全部进入该排程。

## 后续拆分

- [ ] P2.2：独立科技树视图，按域和 tier 布局，展示节点连线、解锁和风险。
- [ ] P2.3：把科技 modifier 更深接入经济、Mission 效率、防空和导弹库存。
- [ ] P2.4：本地规则 planner 自动根据经济短缺/战争压力选择研究方向。
- [ ] P2.5：存档面板和势力详情页展示 completed/unlocked/current research。

## 顺序验收 03：六节点民用图谱、效果与冷存档

现行独立科研页覆盖六个已授权民用节点、四域、两条依赖和占用/锁定原因；中文桌面、英文触屏模拟经真实 Worker 开研智慧电网，正常保存/读档恢复到 66%，运行继续到 73%。旧槽位的科研摘要从有效存档数据读取、不会重写用户档；同一经济周期不能重复记进度或完成回执。

六个节点已核真实正向及限制效果：粮药、实体电网、实际同阵营付费民用道路油耗、研究产率、芯片/算力和民用危机负项。详见[顺序验收记录](../../docs/reports/2026-12-17-ordered-11-task-closeout.md)。原其他领域效果与联机不据此结项。
