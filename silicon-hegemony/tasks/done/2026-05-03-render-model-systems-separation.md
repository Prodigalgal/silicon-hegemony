# 实时沙盘渲染模型与系统分层任务

## 状态

- 状态：superseded（旧方案归档）
- 2026-12-17 复核：旧 GPU/operation 耦合的分层方案已由独立 Core 与 WebGL 的生产结构接替；新运行时若再出现性能问题，另按当前路径排查。
- 创建日期：2026-05-03
- 优先级：P1
- 关联需求：`docs/requirements/2026-05-03-gpu-overlay-anchoring-render-architecture.md`

## 背景

本轮 GPU overlay 和 op 卡顿排查确认：实时 simulation、operation 结算、Redux 大状态更新、GPU descriptor 构建和 HUD 日志渲染仍然存在耦合。当前已完成第一批止血优化，但随着 AI 数量、operation 数量和观战时长上升，还需要继续拆分数据、行为和渲染。

## 目标

- 建立稳定的 render model builder，把大型 world state 转换为小而稳定的 GPU/HUD descriptors。
- 将 simulation systems、AI scheduler、operation/job resolver 与 React render tree 的高频路径进一步解耦。
- 降低长时间观战时事件流、AI 决策面板和地图 overlay 的重渲染压力。

## 初步方案

- Data：保留 Redux 作为权威 world state，但避免 UI 组件订阅过大的原始对象。
- Systems：继续收敛 `RealtimeSimulationEngine`，让 tick 只产出状态 patch 和 `WorldEvent`。
- ViewModel：新增或扩展 selectors，输出：
  - `mapRenderModel`
  - `hudStatusModel`
  - `eventFeedModel`
  - `aiDecisionPanelModel`
- Renderer：`GpuGlobeMap` 只消费 `mapRenderModel`，不直接扫描完整 faction/territory/operation 规则状态。
- Events：operation 动画、事件 pulse、日志项全部从结构化 event/descriptor 派生。

## 待办清单

- [ ] 盘点当前 `useSelector` 订阅的大对象来源。
- [ ] 为 GPU 地图建立 `mapRenderModel` selector。
- [ ] 将 operation/gameplay icon descriptor 构建迁出组件主体。
- [ ] 为事件流和 AI 决策面板增加截断或虚拟化策略。
- [ ] 增加长时间观战 smoke，覆盖 60 秒 simulation 后 console 和 FPS/卡顿指标。
- [ ] 回写需求文档和任务状态。

## 验收标准

- 执行 operation 时不触发大面积无关 React 组件重渲染。
- GPU buffer 只在对应视觉签名变化时重写。
- 长时间观战后事件流和 AI 面板仍保持交互流畅。
- `npm run lint`、`npm test`、`npm run build`、`npm run playwright:smoke` 通过。
