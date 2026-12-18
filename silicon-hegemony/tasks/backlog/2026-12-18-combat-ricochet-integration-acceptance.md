# 装甲跳弹与受击表现联调

- 登记日期 2026-12-18
- 状态 待联调
- 负责人 待分派
- 本地交付 [A1 与 A2 实现及验收](../done/2026-12-18-armor-ricochet-local.md)
- 原任务 [战场创伤、装甲跳弹与载具撤离](../in-progress/2026-12-17-battlefield-trauma-armor-evacuation-plan.md)

## 工作与通过条件

- [ ] 从生产 WebGL 的正常战斗入口复现装甲阻挡、贯穿、跳弹和爆炸。记录屏幕命中反馈、Core 结果、伤害与事件身份的对应关系；跳弹分别命中沿途人员、被掩体截停和擦过。
- [ ] 按现行已接入的单位和模型核对 A3。覆盖人员当前动作、载具方向、接触音效、画质与减动态，确认模型表现和实际命中位置相符。缺失的单位或动作记回原卡，保留实际验收分母。
- [ ] 同一构建的两个房间席位比较原弹、二次碰撞和伤害。覆盖增量更新、中途快照、冷读档或房主接管后的事件去重和迷雾可见性。使用[民用双端与真机联调](2026-12-18-civic-network-device-acceptance.md)记录的房间环境。
- [ ] 在代表性的密集交火场景记录弹体、渲染与帧时数据。留存构建、画质、硬件、场景种子、前后两端日志和可复现录屏。

本机基线可复用[装甲 Core 回归](../../../silicon-hegemony-core/tests/game/armorRicochetBallistics.test.js)及[浏览器场景](../../../silicon-hegemony-WebGL/scripts/playwright-armor-ricochet.mjs)。多伤源创伤、殉爆和连续撤离按原卡开发成熟度进入后续场景。
