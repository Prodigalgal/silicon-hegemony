# 装甲判定与跳弹续飞本地交付

- 归档日期 2026-12-18
- 状态 已完成本地阶段
- 原任务 [战场创伤、装甲跳弹与载具撤离 A1、A2](../in-progress/2026-12-17-battlefield-trauma-armor-evacuation-plan.md)

## 已交付

- Core 已接入装甲阻挡、贯穿、引爆和跳弹判定。跳弹保留原弹体身份，接续实体碰撞并结算后续伤害。
- Core 5 项定向回归通过，覆盖装甲结果、二次命中、掩体截停、擦过、步长和中途冷读档。见[装甲与跳弹回归](../../../silicon-hegemony-core/tests/game/armorRicochetBallistics.test.js)。
- WebGL 6 项投射物接触回归通过。本机生产浏览器通过击中、截停、擦过和跳弹途中读档 4 个场景。该浏览器试验使用同一套受控战斗存档。见[投射物渲染回归](../../../silicon-hegemony-WebGL/tests/map-webgl3d/webglProjectileImpacts.test.js)及[生产浏览器验证](../../../silicon-hegemony-WebGL/scripts/playwright-armor-ricochet.mjs)。

A3 已接入的逐单位受击表现、正常对局的密集交火与房间同步转由[装甲跳弹与受击表现联调](../backlog/2026-12-18-combat-ricochet-integration-acceptance.md)验证。多伤源创伤、载具殉爆和乘员连续撤离仍由原任务开发。
