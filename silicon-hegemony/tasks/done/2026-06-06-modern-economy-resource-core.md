# P1 子任务：现代经济资源核心

- 状态 已完成原基础阶段
- 2026-12-18 归档记录 原核心功能和民用首版保留在本卡。[P1.2–P1.5 后续开发](../in-progress/2026-12-18-economy-technology-followups.md#经济扩展)及[跨设备联调](../backlog/2026-12-18-civic-network-device-acceptance.md)分别承接余项，以下原清单保留原样。
- 创建日期：2026-06-06
- 优先级：P1
- 关联父任务：`tasks/in-progress/2026-06-06-grand-fusion-sandbox-strategy-parent.md`
- 关联需求：`docs/requirements/2026-06-06-grand-fusion-sandbox-strategy-requirements.md`
- 关联 GDD：`docs/gdd/2026-06-06-grand-fusion-sandbox-strategy-gdd.md`

## 目标

把现代大战略的经济真相接入运行时：每个城市拥有现代资源库存，经济 tick 能生产、消耗、记录短缺，并把结果暴露给 UI、调试接口和后续 Mission/生产线系统。

## 已完成

- [x] 新增 `src/game/economyResourceCatalog.js`：
  - 食物
  - 电力
  - 燃料
  - 工业材料
  - 弹药
  - 医疗品
  - 芯片
  - 算力
- [x] 支持旧 `materials` 存档迁移为 `industrial_materials`。
- [x] 新增 `src/game/economyResourceSystem.js`：
  - settlement resource production/demand/delta
  - faction aggregate economy summary
  - shortage state
  - recent economy events
- [x] `totalWarSandbox` 空状态、开局状态和 normalize 流程接入 economy root。
- [x] 实时引擎 economy tick 调用现代资源系统。
- [x] 资源短缺转为 `worldEvents` 的 `economy` 事件。
- [x] 城市 civilian job 的旧材料消耗迁移到工业材料。
- [x] 地块详情展示现代资源 summary 和短缺提示。
- [x] `render_game_to_text()` 暴露 `economySummary`。
- [x] 地图 render signature 纳入经济库存和短缺，避免 UI 缓存挡住资源变化。

## 验收

- [x] `npm test -- tests/game/economyResourceCatalog.test.js tests/game/economyResourceSystem.test.js tests/game/totalWarSandboxSchema.test.js tests/game/totalWarSandboxCivilianSystem.test.js tests/game/realtimeSimulationEngine.test.js tests/store/renderSnapshotSelectors.test.js`
- [x] `npm test -- tests/game/economyResourceCatalog.test.js tests/game/economyResourceSystem.test.js`
- [x] `npm run lint`
- [x] `npm run build`
- [x] 浏览器 smoke：开局后 `render_game_to_text()` 可见 `economySummary`。
- [x] `BASE_URL=http://127.0.0.1:5183/silicon-hegemony npm run playwright:smoke`

## 验证记录

- 相关单测：56/56 通过。
- 纯 economy 单测：5/5 通过。
- lint：通过。
- build：通过。
- 浏览器烟测：默认本地开局进入 `realtime_running`，canvas 数为 1；第一个经济 tick 后 `economySummary.settlementCount=19`、`factionCount=2`、`lastTickAtMs=170000`。
- 当前环境提示：默认 OpenAI-Compatible 代理返回 502，但页面仍继续运行，本切片不依赖 LLM。

2026-12-17 复核：旧 P1.2 的生产取向预设已存在，[当前界面](../../../silicon-hegemony-WebGL/src/components/PlayerActionPanel.jsx)与[经济 tick](../../../silicon-hegemony-core/src/game/economyResourceSystem.js)有对应入口；[资源台账](../../../silicon-hegemony-WebGL/src/components/hud/ResourceLedgerPanel.jsx)能显示收支和短缺。预设不等于各产业都能独立调整；对主动补粮、配给及不同短缺下的民用生产联动，不能仅凭已有库存和通用调产宣布结项。以下保留原拆分。

## 2026-12-17 民用闭环

已接入：粮药库存低时，对既有发电与民生产线优先分配本周期可用投入；仍受真实投入、仓容、科技及总槽位约束。现行城镇详情展示所需、已满足与优先状态；本地规则按预计断粮时间和在途货物推荐补粮目标。战略菜单可原地调整既有民生资源的产量，保留在建工程与预算，拒绝过期目标版本和不合法数值。新增定向回归验证电力确实竞争、原粮用尽不产粮且总产能不变。第二轮：城镇按实际厂房分别设定常规、优先或暂停。权威侧核对同阵营、设施启用、修订号与适用产业；短缺时优先厂实际先获得有限投入，暂停厂不生产；仍受原料、仓容和公共电网约束，界面可查上一经济周期实际结算。正常居民口粮随本人被统计在住宅、避难点或医院，不重复创造需求；旧档无法列出人口时保留聚落汇总口径。定向测试覆盖缺料竞争、暂停档位存读、越权和人员转移。原卡其余混合产业和跨任务扩展仍没完成，不视为仅待联调。

## 2026-12-17 第三轮：数据中心、发电和科研

像素沙盘的芯片和算力生产线都从实体服务器节点而不是旧地图工业数取得产能：产权、开工、时代、损毁及暂停会改变供给；只能消耗真实芯片与电力，库存和地块读数可核对。正常科研命令完成半导体工艺后，同等耗电的算力产出在定向模拟从 21.95 变为 25.90；断电为 0，未创造原料或电力。实际数据中心继承原逐厂优先/暂停入口。现有智慧电网与补粮已覆盖已连通电网的自动调拨和城镇补粮。原逐站电力与无网回退由第四轮接续；原卡混合范围不据此结项。

## 2026-12-17 第四轮：物理电站与无网补电

民用发电站加入正常建设和逐站排产，国库、材料、时代、归属、仓容及真实燃料约束仍生效，暂停只影响被调站点。电网足以送电时不追加建设；余量不足时，本地规则只考虑有供给条件、没有等效项目的己方城镇，通过既有战略动作补建一座电站，或提高现有未暂停的发电站出力，不增加瞬时产电、不覆盖既有目标。定向引擎覆盖燃料紧张时顺序、停运、存档、跨区进口与通过正常建设入口生成施工地；已有站的产出目标使同站实际发电从 5.98 增至 6.40。Chromium 从实际存档面板改动一站为停产再设优先，另一站仍为正常。原卡其他混合资源和攻防流程未实现，非纯联调。

## 继续推进：民用目标共同排序

补粮、住房/诊所恢复、缺电后的建设/调产与民用科研进入共同排程；本轮只补实际最紧的一项，按已有项目扣预算、按既有同资源承诺扣可调库存，并按实车顺路各站预计到货估算供给。不把在途视为库存，不重复整条既有目标。实测无端点 AI 同时面对缺粮、住房及缺电，发出一条补粮目标并在下一轮保留。原非民用资源及攻防联动仍未结。

## 后续拆分

- [ ] P1.2：生产线调整 UI，把民用/军工/电力/数据/芯片产业变成玩家可操作对象。
- [ ] P1.3：短缺影响 Mission 效率：弹药影响进攻、燃料影响载具、 电力影响防空/数据中心。
- [ ] P1.4：导弹库存与经济资源成本挂钩。
- [ ] P1.5：本地规则 planner 读取 economySummary 后主动补电、补粮、补弹药。

## 顺序验收 02：民用经济从输入到生产实账

现代民用路运由真实出发仓扣车用燃料，缺油不发不扣，车用油和商品油单独结算。修复市政发电晚于部分用电设施导致已有资源却提前限产。现行单机生产连续四期实测先缺电 9.05，再实际净进口 10.049、5.97、7.2，线损和两端库存逐期核对，冶炼和数据中心均复产；已有智慧电网为起始条件，不当作新科研或新建厂实测。

现行双语 UI 已验 8 类真实可调民用厂站、城市级粮药/电力/芯片结算、当期结算说明和原生 Space/触屏可达。城市预设仅经新民用权威动作，旧通用入口仍退役。详见[顺序验收记录](../../docs/reports/2026-12-17-ordered-11-task-closeout.md)。原非民用和其他混合产业范围仍不视为完成。
