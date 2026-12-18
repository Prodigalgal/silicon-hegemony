# 补给线判定与补给缺陷告警规则深化

## 背景

当前开局偶尔出现“只有一个首都也触发补给告警”的情况。排查发现现有规则把补给线连通性、补给库存赤字和地图告警图标混在一起，同时补给消耗按士兵原始人数直接乘 upkeep，导致初始首都驻军规模会被误判为严重补给赤字。

## 目标

- 首都本身必须被视为拥有补给线，不应因为“只有一个首都”而触发补给线告警。
- 补给线判定必须只允许经过同势力领土，不允许因为邻接到目标 id 就绕过 owner 校验。
- 补给消耗按“每千人”计量，而不是按单个士兵计量，避免初始军队规模导致系统性误报。
- 补给缺陷告警需要区分：
  - `is_supplied === false`：补给线断开。
  - `has_supply_shortage === true`：补给网络供需赤字。
- 地图告警只展示真实风险，不把健康的单首都开局标成补给告警。

## 方案

- 修正 `hasSupplyLine`：
  - start/end 缺失或不属于同一势力时返回 `false`。
  - start 等于 end 且该领土属于该势力时返回 `true`。
  - BFS 遍历时，邻接点必须存在且 owner 匹配后才能参与，包括终点。
- 修正 `processSupplyAndAttrition`：
  - 正规军和民兵补给消耗按 `troops / 1000 * upkeep` 计算。
  - 网络最终补给值转成整数后再分配。
  - 保持断补给或网络赤字时才设置 `has_supply_shortage`。
- 保持 UI/地图职责：
  - `has_supply_shortage` 表示供需赤字。
  - `is_supplied === false && 有军队` 表示断线风险。
  - 首都单点且 `is_supplied === true` 不产生补给告警。

## 范围

- 本轮修正补给线判定、补给消耗单位和地图补给告警条件。
- 不做完整补给 UI 重构。
- 不重做补给仓、工厂、季节和地形的数值平衡。
- 不引入复杂 supply route 可视化。

## 风险

- 消耗单位改为每千人会改变中长期补给平衡，需要测试断线 outpost 仍会触发短缺和损耗。
- 旧 prompt 文案中如果描述“补给消耗”过粗，后续需要统一成每千人语义。

## 验收标准

- 单首都开局执行补给结算后，首都 `is_supplied === true` 且 `has_supply_shortage === false`。
- 非首都孤立部队仍会被判定为补给线断开或供需赤字。
- `hasSupplyLine` 不会穿过或命中非己方领土。
- 地图玩法图标不会为健康单首都生成 supply warning。
- `npm run lint`、`npm test`、`npm run build` 通过。

## 实现结果

- `hasSupplyLine` 已收紧：
  - start/end/faction 缺失直接失败。
  - start/end 必须都属于同一 faction。
  - 首都自身连通返回 `true`。
  - BFS 只遍历 owner 匹配的邻接领土，不再先命中终点再校验 owner。
- `processSupplyAndAttrition` 已将补给消耗改为每千人计量：
  - `regulars / TROOP_SUPPLY_SCALE * REGULAR_UPKEEP`
  - `militia / TROOP_SUPPLY_SCALE * MILITIA_UPKEEP`
  - `TROOP_SUPPLY_SCALE` 当前为 `1000`。
- 增加回归测试：
  - 单首都开局不会触发 `has_supply_shortage`。
  - 孤立 outpost 仍会进入补给短缺并产生损耗。
  - 非己方终点不会被判定为补给线。
  - 健康单首都不会生成地图 supply warning 图标。

## 验证结果

- `node --experimental-specifier-resolution=node --test tests\game\mapUtils.test.js tests\game\turnProcessor.test.js tests\three\globeGameplayLayers.test.js` 通过。
- `npm run lint` 通过。
- `npm test` 通过，95 个测试通过。
- `npm run build` 通过。
- `npm run playwright:map` 通过。

## 遗留事项

- 这轮只修正明显误判和单位错误，未做完整 supply route 可视化。
- 后续如果继续深化补给系统，建议拆分 `supply_line_status`、`supply_balance_status`、`supply_warning_level` 三个显式字段，避免 UI 和 prompt 继续依赖布尔值组合推断。
