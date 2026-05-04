# 任务：补给线判定与补给缺陷告警规则深化

关联需求：`docs/requirements/2026-05-04-supply-line-warning-rules.md`

## 状态

done

## 背景

用户反馈开局只有一个首都时也会出现补给告警，这不符合直觉。需要重新审视补给线、供需赤字和地图告警的边界。

## 计划

1. 排查当前 `hasSupplyLine`、`processSupplyAndAttrition` 和地图 supply icon 触发条件。
2. 修正补给线 BFS，确保只经过同势力领土，首都自连通为 true。
3. 将补给消耗单位改为每千人，避免初始首都驻军因单位错误开局赤字。
4. 增加单首都开局不告警、孤立 outpost 仍告警、非己方终点不可连通等回归测试。
5. 检查地图告警图标规则，确保健康首都不会被 supply warning 标记。
6. 跑 lint/test/build 验证。
7. 回写需求、任务和进度，完成后迁移到 done。

## 验收

- 单首都结算后不出现 `has_supply_shortage`。
- 首都 `is_supplied` 为 true。
- 断线部队仍能触发补给风险。
- 地图补给告警不误标健康首都。
- 自动化验证通过。

## 进度记录

- 2026-05-04：创建任务，已定位初步根因为补给消耗单位过大以及补给线 owner 校验不够严格。
- 2026-05-04：完成 `hasSupplyLine` owner 校验收紧，首都自身连通明确返回 true。
- 2026-05-04：新增 `SUPPLY_CONSTANTS.TROOP_SUPPLY_SCALE = 1000`，补给消耗改为每千人计量。
- 2026-05-04：补充单首都不误告警、孤立 outpost 仍短缺、非己方终点不可连通、健康首都无 supply warning 图标等测试。

## 实现结果

- `src/game/mapUtils.js`：修正补给线 BFS 判定。
- `src/game/constants.js`：新增 `TROOP_SUPPLY_SCALE`。
- `src/game/turnProcessor.js`：补给消耗按每千人计算，并将网络最终补给值整数化。
- `tests/game/mapUtils.test.js`：补充首都自连通和非己方终点测试。
- `tests/game/turnProcessor.test.js`：补充单首都开局不短缺回归测试。
- `tests/three/globeGameplayLayers.test.js`：补充健康单首都不生成补给告警图标测试。

## 验证结果

- `node --experimental-specifier-resolution=node --test tests\game\mapUtils.test.js tests\game\turnProcessor.test.js tests\three\globeGameplayLayers.test.js` 通过。
- `npm run lint` 通过。
- `npm test` 通过，95 个测试通过。
- `npm run build` 通过。
- `npm run playwright:map` 通过。

## 后续建议

- 继续深化补给系统时，应新增显式状态字段区分“补给线断开”“供需赤字”“库存低水位预警”，不要长期依赖 `is_supplied` 和 `has_supply_shortage` 两个布尔值组合推断全部语义。
