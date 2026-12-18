# 移除观战热点地图 Pulse 任务

## 状态

- 当前状态：已完成
- 创建日期：2026-05-03
- 优先级：P0
- 关联需求：`docs/requirements/2026-05-03-spectator-realtime-subsystems.md`
- 关联任务：`tasks/done/2026-05-03-realtime-observer-explainability.md`

## 背景

上一轮为了让看海模式更容易观察，在 GPU 地图上增加了观战热点 pulse。实际视觉效果容易被误解为选中范围、技能范围或目标标记，且用户明确表示不需要该地图光圈功能。

## 目标

- 移除 GPU 地图上的观战热点 pulse 渲染。
- 保留引擎中的 `hotspots` 数据和右侧热点列表，继续作为观战信息摘要。
- 保持 `WorldEvent`、`AiDecisionRecord`、operation 动画不受影响。

## 范围

- `GpuGlobeMap.jsx` 中的 `HotspotLayer` / `HotspotPrimitive` 和相关 shader/import。
- `globeGameplayLayers.js` 中专用于地图 pulse 的 hotspot descriptor builder。
- 对应单元测试。
- 需求文档补充设计变更。

## 非目标

- 不移除右侧“观战热点”列表。
- 不移除引擎 `hotspots` 状态。
- 不移除 operation path、action pulse、首都 marker。

## 待办清单

- [x] 创建本地任务。
- [x] 更新需求文档，说明地图热点 pulse 已移除。
- [x] 移除 GPU map hotspot pulse 渲染代码。
- [x] 移除不再需要的 descriptor 测试。
- [x] 运行测试和验证。
- [x] 回写实现结果并迁移到 done。

## 验收标准

- 地图不再显示观战热点大光圈。
- operation 动画和首都 marker 继续正常。
- 右侧 AI 决策解释和热点列表继续存在。
- `npm run lint`、`npm test`、`npm run build`、`npm run playwright:smoke` 通过。

## 实现结果

- 已移除 `GpuGlobeMap.jsx` 中的 `HotspotLayer`、`HotspotPrimitive`、热点 shader 和 `buildHotspotDescriptors` 调用。
- 已移除 `globeGameplayLayers.js` 中专用于地图 pulse 的 hotspot descriptor builder。
- 已移除对应单元测试。
- `hotspots` 状态、prompt 反馈和右侧热点列表保留。

## 验证记录

- `npm run lint`：通过。
- `npm test`：通过，55 个测试通过。
- `npm run build`：通过。
- `npm run playwright:smoke`：通过。
