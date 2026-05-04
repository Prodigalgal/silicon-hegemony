# 实时制数值、地图视图、日志与动画增强

## 关联需求

- `docs/requirements/2026-05-04-realtime-balance-map-logs-vfx.md`

## 状态

- 已完成

## 任务清单

- [x] 新增 `START_BALANCE`、`REALTIME_RESOURCE_TUNING` 和开局兵力计算函数。
- [x] 调整开局初始化、邻接威胁补强和实时资源 tick。
- [x] 修复地图缩放跳变和国家聚焦拖动范围。
- [x] 新增地图视图 metric 层，接入 fill color、图例、hover 和详情抽屉。
- [x] 扩展 WorldEvent details，接入详细战斗结算日志。
- [x] 区分攻击、侦察、间谍、移动、补给、建设、赛博动画。
- [x] 补充单元测试和 Playwright smoke，回写需求与任务结果。

## 验收

- [x] 美国行政区块开局中立守军不再爆表，首都正规军按威胁补强。
- [x] AP、资金、operation slots、经济收入节奏符合需求。
- [x] 缩放平滑，150% 下拖动范围足以避让侧边栏。
- [x] 五种地图视图有明确数值档位和图例。
- [x] 战斗日志可详细展示战斗报告。
- [x] 不同 operation 动画视觉可区分。
- [x] `npm run lint`、`npm test`、`npm run build`、Playwright smoke 通过或记录明确原因。

## 实施备注

- 不处理 online。
- 不恢复回合制入口。
- 旧热点红球仍不在国家聚焦地图显示；本轮只恢复小型类型化 action effect。
- 已通过：
  - `node --experimental-specifier-resolution=node --test tests/game/utils.test.js tests/game/realtimeSimulationEngine.test.js tests/game/mapViewMetrics.test.js tests/three/globeGameplayLayers.test.js`
  - `npm run lint`
  - `npm test`
  - `npm run build`
  - `npm run playwright:smoke`
  - `npm run playwright:map`
  - `npm run playwright:action`
