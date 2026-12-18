# P6 本地规则大战略

- 状态：in-progress（民用子项）
- 2026-12-17 复核：原正文状态是 pending。已有本地规划与无端点运行基线，但原卡片的长局验收尚未核实。
- 创建日期：2026-06-06
- 优先级：P0
- 父任务：`tasks/in-progress/2026-06-06-grand-fusion-sandbox-strategy-parent.md`
- 关联需求：`docs/requirements/2026-06-06-grand-fusion-sandbox-strategy-requirements.md`
- 关联既有任务：`tasks/done/2026-06-02-local-rule-command-intent-planner.md`

## 目标

让 LLM 关闭时，AI 势力仍能基于资源、科技、生产、前线和导弹威胁做可解释的长期规划，并输出与 LLM 相同的 CommandIntent/Mission 契约。

## 当前基础

- 本地规则第一版已能输出 `ASSAULT`、`BUILD`、`RECON`、`MUSTER`。
- 经济、科技、生产线 summary 已进入运行时。
- `STRIKE` 仍处于 experimental，AI 不应在防空/升级风险成熟前自动滥用。

## 第一刀范围

- 输入摘要：
  - economy shortage
  - production bottleneck
  - technology available/completed
  - frontline pressure
  - idle combat entities
  - missile threat / air defense readiness
- Utility scoring：
  - build economy
  - research
  - reinforce border
  - assault weak neighbor
  - supply frontline
  - avoid strike unless strict conditions pass
- 输出：
  - unified `commandIntents`
  - human-readable `reason`
  - rejected/deferred reason for unsafe strategic strike

## 验收

- [x] 关闭 LLM 后，正式生产本地局覆盖原三类要求中的建设、科研两类；不认作原非民用范围已验收。
- [ ] 资源短缺时更倾向建设/生产线，而不是盲目进攻。
- [ ] 没有侦察、没有高价值目标或没有成熟防御时，不自动发起 `STRIKE`。
- [ ] 每个本地 CommandIntent 都带 reason。
- [x] `render_game_to_text()` 暴露本地规则最近决策摘要；已核实际派系自主决定及原因。
- [ ] 单元测试覆盖 utility scoring。
- [x] 生产 Edge 从普通读档入口完成 10 模拟分钟无 LLM 本地局。

本轮实施前复核：[现行本地规划器](../../../silicon-hegemony-core/src/ai/strategy/localCommandPlanner.js)有决策理由、可用节点筛选和效用评分，[诊断](../../../silicon-hegemony-core/src/services/gameLoopDiagnostics.js)已提供最近 AI 决策；但研究选题仍主要按前置和成本，民用缺口驱动生产、建设、研究的共同优先级未成闭环，因此保留开发卡。长局运行确认另看 P9；不能以 P9 归档推定 P6 功能完成。

## 2026-06-09 审计补充

- Linnaeus subagent 只读审计确认：LLM off / local_rules 和全人类开局的本地规则补给 smoke 已可运行，`playwright:local-rule-supply` 能在无 LLM 下完成 ammunition / fuel / power 三类 `SUPPLY_CONVOY`。
- 当前仍不能把“无 LLM 本地 AI 长局”验收标成完成：还缺非 human AI faction 在 `llmEnabled=false` 时由 AI scheduler 自然进入 ready、调用 fallback planner、提交建设/研究/军事决策的真实浏览器 smoke。

## 建议写入范围

- `src/game/localCommandPlanner.js`
- `src/services/aiScheduler.js`
- `src/services/GameLoopController.js`
- `src/game/promptGenerator.js`
- `tests/game/localCommandPlanner.test.js`
- `tests/services/gameLoopController.test.js`

## 风险

- 本地规则如果直接读 UI 派生状态会失真；必须读统一 summary/selectors。
- 早期不要让 AI 自动发战略打击，除非防空、升级风险和外交代价都有硬约束。

## 2026-12-17 开启推进

实际本地 AI 将补粮药、恢复住房/诊所、发电扩产及民用科研同轮比较，至多新增一个事项；按预算和当前承诺、有效到货时间计算。原十分钟浏览器长局与非民用验收未代替。

## 2026-12-17 民用生产长局

非人类派系经正常 AI 调度 / Worker 运行 603.000 模拟秒，4×，墙钟 150.933 秒。37 次自然决策、4 个已接受的民用目标，单轮至多一项；一单住房实际完工，已建城市的重复拒绝从 17 降到 0。民生城市、智慧电网、自动化物流各真实完成；同一辆货车两站实收 9+6，AI 补粮目标另有实际送达 12 的货车回执。读取存档时拦下的本地主机 GET 仅查凭据存在，对局无模型推理。

发电站/地区进口没有在本局发生，不能由智慧电网研究推定供电已恢复；独立 Core 电网试验与原其他验收范围保持分开。原非民用范围未验收，保留进行中。见[实测报告](../../docs/reports/2026-12-17-live-rescue-and-civic-planning.md)和[本地生产脚本](../../../silicon-hegemony-WebGL/scripts/playwright-civilian-p6-long.mjs)。

## 顺序验收 04：本地快照承诺、可解释性和真发电

修复旧公开摘要让本地 Worker 重复承诺，以及关闭模型时缺少端点配置被误标为备用模式。新民用决策页只从实际接收/拒绝的本地行为和科研展示类型与判断原因；单机存档保留，房间快照/增量剔除，未给出复核时间也不猜测。中英生产正常入口验证了补粮和民生科研的自然更新。

无外部模型生产 Worker 运行 601 模拟秒，40 次自然决策。孤区先批准并完工真实发电站，末期产出 6.18；另一地区实际进口 3.99，未重复建电站，科研与工单并存。两站货运在新电力夹具仅首站收到，单独跟踪到物流第 05 项，不把此场景标全项通过。原非民用与联机范围仍保留。见[顺序验收记录](../../docs/reports/2026-12-17-ordered-11-task-closeout.md)。
