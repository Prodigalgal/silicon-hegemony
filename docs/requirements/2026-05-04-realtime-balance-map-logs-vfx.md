# 实时制数值、地图视图、日志与动画增强

## 背景

当前实时制本地沙盘已经具备存档、玩家操作和 GPU 地图主链路，但开局数值、资源节奏、地图视图、事件日志和行动动画还不够支撑“看海实时战略沙盘”的体验。典型问题是行政区块开局时，大人口国家的无主地民兵可能远高于 AI 初始总兵力，导致开局推进缓慢；地图缩放存在 97% 到 150% 的跳变；非政治视图缺少清晰数值口径；事件日志对战斗结算展示不够详细；不同 operation 动画缺少辨识度。

## 目标

- 使用人口分层压缩重做开局兵力与中立民兵，避免大地块人口估算导致守军爆表。
- 提升实时资源获取效率，特别是 AP、资金和并发 operation 能力。
- 修复国家聚焦地图缩放跳变，并扩大高缩放下拖动范围，避免边缘被侧边栏遮挡。
- 将政治、经济、军事、补给、赛博视图数据化，提供清晰颜色等级、图例和地块说明。
- 在事件日志中详细展示 battle/operation/admission 结算信息。
- 区分攻击、侦察、间谍、移动、补给、建设、赛博等行动动画。

## 范围

- 本轮只处理本地实时制主路径，不恢复回合制入口。
- 不处理 online 模式和云同步。
- 本轮不新增复杂难度设置，先使用统一默认平衡参数。
- 地图视图优先保证数据可读和性能稳定，不引入大量高频 DOM overlay。

## 方案

1. 新增 `START_BALANCE` 与 `REALTIME_RESOURCE_TUNING`，统一开局兵力、AP、资金、operation slots、经济 tick 系数。
2. 在开局初始化中使用 sqrt 压缩公式生成中立民兵、非首都民兵和首都正规军，并在所有中立守军初始化后按邻接威胁补强首都正规军。
3. 将地图 zoom 操作改为目标百分比步进，按钮/键盘每次 10%，滚轮连续变化；国家聚焦 pan clamp 按画布大小和 zoom 动态计算。
4. 新增 map view metric 层，供 fill color、MapControls 图例、hover 简卡和详情抽屉共用。
5. 扩展 WorldEvent details，攻击完成时从 action handler 产出的 `BATTLE_REPORT` 生成 `battle` 事件，EventLogPanel 嵌入 BattleReportLog。
6. 扩展 action animation descriptor，按 action type 输出 `effectKind`、`pathStyle`、`targetEffect`，GPU 层渲染不同颜色、虚实线/脉冲风格。

## 风险

- 数值调整会改变大量测试快照和开局节奏，需要补充针对美国行政区块开局的回归。
- 地图视图增加指标后可能造成不必要重绘，需要保持 metric 计算为纯函数，并通过现有签名机制控制更新。
- 战斗日志需要在实时 job 结算时捕获 handler 新增日志，避免重复展示或丢失原有 raw log fallback。
- 动画类型区分不能恢复国家聚焦地图中已移除的大红球热点。

## 验收标准

- 美国行政区块开局时，中立地块民兵单地块不超过 65000，首都正规军按邻接威胁补强。
- 小国/低人口地块仍有最低守军。
- 实时 AP 初始 8、上限 16、8 秒增长 1 点；初始资金 1500；经济 tick 使用新收入系数；默认 operation slots 为 2。
- 国家聚焦地图缩放从默认值到 150% 平滑变化，不再直接跳档；150% 时可拖出侧边栏遮挡区域。
- 五种地图视图切换后，颜色、图例、hover 指标和详情抽屉指标均随视图变化。
- 战斗事件日志展示双方兵力、战力计算、随机修正、损失和结果。
- 攻击、侦察、间谍、建设等动画可区分。
- `npm run lint`、`npm test`、`npm run build`、`npm run playwright:smoke`、`npm run playwright:map`、`npm run playwright:action` 通过或记录明确原因。

## 实施记录

- 状态：已完成。
- 任务文件：`tasks/done/2026-05-04-realtime-balance-map-logs-vfx.md`。

## 实现结果

- 新增 `START_BALANCE`、`REALTIME_RESOURCE_TUNING`、`getStartMilitiaForPopulation`、`getStartRegularsForCapital`，开局中立民兵、已占领地块民兵和首都正规军均改用 sqrt 人口压缩公式。
- 首都在中立守军初始化后按相邻最高中立民兵进行威胁补强，避免美国等大国家行政区块开局时 AI 初始正规军被 80 万级中立民兵压死。
- 实时资源节奏已调整：初始 AP 8、上限 16、8 秒 +1 AP、初始资金 1500、经济 tick 系数 0.18、operation slots 2、command queue cap 6。
- 地图缩放改为百分比目标步进：按钮/键盘每次 10%，滚轮连续变化；国家聚焦 pan 范围按画布尺寸和 zoom 动态扩大。
- 新增 `mapViewMetrics`，政治/经济/军事/补给/赛博视图统一输出颜色、档位、图例和 hover/详情指标。
- `WorldEvent.details` 已接入 operation/job/action/resources 快照；攻击 job 完成时自动捕获 `BATTLE_REPORT` 并生成 `category: battle` 的结构化事件，事件日志内嵌详细战斗报告。
- `ActionAnimationDescriptor` 已扩展 `effectKind`、`pathStyle`、`targetEffect`、`effectCode`，攻击、侦察、间谍、移动、补给、建设、招募、赛博动画使用不同颜色、路径和脉冲风格。
- 国家聚焦地图仍不恢复旧热点红球；仅允许小型、贴地、类型化 action effect。

## 验证结果

- `node --experimental-specifier-resolution=node --test tests/game/utils.test.js tests/game/realtimeSimulationEngine.test.js tests/game/mapViewMetrics.test.js tests/three/globeGameplayLayers.test.js`：48 项通过。
- `npm run lint`：通过。
- `npm test`：111 项通过。
- `npm run build`：通过。
- `npm run playwright:smoke`：通过。
- `npm run playwright:map`：通过，确认国家聚焦地图 zoom 为 `93 -> 150/150/150`，拖动后图标锚点偏差为 0。
- `npm run playwright:action`：通过，确认实时 operation 动画链路可运行。

## 遗留与后续建议

- 当前数值为统一默认平衡，后续可增加难度/世界模板配置，让低烈度、标准、全面战争使用不同 `START_BALANCE` 和 AP 节奏。
- 本轮动画已按类型区分，但仍是轻量 shader/line 效果；后续可以继续做批量 instancing 和质量档位，避免大规模前线同时行动时产生 GPU/CPU 峰值。
- 地图视图已数据化，后续可以把地块详情中的补给、经济、军力指标进一步和 AI prompt 的 `SubsystemSignals` 对齐，减少 UI 与 AI 判断口径漂移。
