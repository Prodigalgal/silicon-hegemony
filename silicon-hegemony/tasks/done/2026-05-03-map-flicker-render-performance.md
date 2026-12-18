# 地图闪烁与渲染性能优化

## 状态

- 当前状态：已完成，已迁移到 `tasks/done/`
- 创建日期：2026-05-03
- 优先级：P0
- 关联需求：`docs/requirements/2026-05-03-map-flicker-render-performance.md`

## 背景

地图出现“一闪一闪”的视觉问题，需要排查是否由 GPU map 图层重建、Canvas remount、descriptor 高频重算、动画层或实时 tick 引起，并做渲染性能优化。

## 待办清单

- [x] 创建本地需求文档。
- [x] 创建本地任务文件。
- [x] 排查 `GpuGlobeMap` 的 Canvas/图层 remount 与 descriptor 重算路径。
- [x] 排查 Three.js 材质、geometry、uniform 更新是否会造成闪烁。
- [x] 实现稳定引用 / memoization / 诊断输出。
- [x] 运行单元测试、lint、build。
- [x] 运行浏览器 smoke / 地图视觉检查。
- [x] 回写需求、任务和 progress，并迁移到 done。

## 验收标准

- 地图主体不会因为实时 tick 或 UI 更新出现短暂消失。
- Canvas 数量保持稳定。
- operation 和 gameplay icons 保持可见且不明显抖动。
- 验证命令通过。

## 实现记录

- `GameMap` 改为向 `GpuGlobeMap` 传递稳定地图快照，避免实时 tick 的 `structuredClone` 让地图误判为全量数据变化。
- 非 `SUPPLY` 视图不再订阅频繁变化的 `supply` 数值；切换到 `SUPPLY` 时才重新纳入签名。
- `GpuGlobeMap` 增加 `mapRenderCount`、`lastRenderReasons`、`renderReasonCounts` 诊断输出。
- 修复 `animationCompleted` 只清顶层队列、不清 nested `game.animationQueue` 的问题，避免完成动画被下一次 tick 复活。
- 新增 `tests/store/gameSlice.test.js` 覆盖动画队列同步清理。
- `playwright:smoke` 增加 idle realtime tick 不应重绘地图的回归检查。

## 验证记录

- `npm run lint` 通过。
- `node --experimental-specifier-resolution=node --test tests/store/gameSlice.test.js tests/game/realtimeSimulationEngine.test.js tests/three/globeGameplayLayers.test.js` 通过。
- `npm test` 通过，87 个测试通过。
- `npm run build` 通过。
- `npm run playwright:smoke` 通过。
- `npm run playwright:map` 通过。
- 浏览器采样确认：Canvas 始终为 1；无视觉变化的实时 tick 不增加 `mapRenderCount`；有 operation 运行时，只有动画入队/出队或真实领土变化触发有限重绘。

## 遗留事项

- 国家聚焦 geometry cache 仍可继续优化，作为后续初始化速度专项。
- 大规模 operation 同屏动画可进一步合并为 batched/instanced layer。
