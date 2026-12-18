# GPU 地图运行时渲染优化需求记录

## 状态

- 当前状态：已完成
- 创建日期：2026-05-02
- 关联任务：`tasks/done/2026-05-02-gpu-map-runtime-render-optimization.md`
- 关联需求：`docs/requirements/2026-05-01-gpu-globe-boundary-renderer.md`
- 关联上游任务：`tasks/done/2026-05-01-gpu-map-accurate-picking-stable-fill.md`

## 背景

GPU 球体地图已经完成 Pixi 移除、缩放控制和 GeoJSON 精确命中。当前下一步优化重点不再是替换渲染路线，而是降低运行时交互成本：

- 地图静止时不需要持续 60fps 渲染。
- pointer hover 命中不应在海洋或空白 bucket 上退化为全量 polygon 扫描。
- 中心点颜色更新不应频繁替换 `BufferAttribute`。
- 高频 pointer move 中应减少临时对象分配。

本轮优化必须保持当前视觉效果和精确命中能力，不重新引入 Pixi，不恢复旧 2D 投影 fallback。

## 目标

1. 让 R3F Canvas 使用按需渲染，静止地图不持续消耗 GPU。
2. 优化 GeoJSON picking index 查询，空 bucket 直接返回无命中。
3. 中心点颜色 buffer 复用同一块 `Float32Array` / `BufferAttribute`。
4. 高频 picking 过程复用临时 `Vector3`，减少 pointer move 分配。
5. 保持地图拖动、滚轮缩放、按钮缩放、hover、click 都可用。

## 范围

- 修改 `GpuGlobeMap` 的 Canvas 渲染策略。
- 修改 `GpuGlobeScene` 的颜色 buffer 和临时对象使用方式。
- 修改 `globePickingIndex` 的空 bucket 查询行为。
- 修改 `globeGeometry`，提供可复用颜色 buffer 写入函数。
- 更新测试，覆盖空 bucket 不再回退全量扫描。

## 非目标

- 本轮不接入稳定可见填充 mesh。
- 本轮不改变行政区边界精度。
- 本轮不改变地图交互 UI 布局。
- 本轮不改变游戏规则、AI 或开局配置。

## 风险

- `frameloop="demand"` 如果缺少 invalidate，可能导致某些状态变化不刷新。
- 移除空 bucket 全量 fallback 后，需要确保跨经线和边界附近 bucket 仍能命中。
- 原地更新颜色 buffer 需要正确设置 `needsUpdate`，否则地图点色可能滞后。

## 验收标准

- `npm run test` 通过。
- `npm run lint` 通过。
- `npm run build` 通过。
- `npm run playwright:smoke` 通过。
- `npm run playwright:map` 通过。
- 地图仍可以拖动、滚轮缩放和按钮缩放。
- 指针在海洋区域移动不会触发全量 polygon fallback。

## 实现记录

- `GpuGlobeMap` 的 R3F `Canvas` 已切换为 `frameloop="demand"`，静止地图不再持续渲染。
- `CameraDistanceController` 会在缩放距离变化后显式更新相机并触发 `invalidate`。
- `GpuGlobeScene` 会在 rotation、map mode、selected territory、交互状态和中心点颜色更新时触发 `invalidate`。
- `GpuGlobeScene` 的 picking 临时点已改为复用 `Vector3` ref，减少 pointer move 过程中的对象分配。
- `globeGeometry` 已新增 `writeCenterColorBuffer`：
  - `buildCenterColorBuffer` 保持兼容。
  - 默认运行时改为复用同一个 `BufferAttribute` 并原地写入颜色。
- `globePickingIndex` 已移除空 bucket 的全量 polygon fallback。
- 修正了跨经线 bucket 边界问题：
  - 旧逻辑会把 `-180` 归一成 `180`，导致 dateline 左侧 bucket 缺失。
  - 新逻辑对 `[-180, 180]` 范围内的经度保留原值再分桶。
- 已新增单元测试保护：
  - 空 bucket 不访问 polygon。
  - 跨经线 polygon 仍可命中。

## 验证情况

- `npm run test`：通过，26 个测试全部通过。
- `npm run lint`：通过。
- `npm run build`：通过。
- `npm run playwright:smoke`：通过，`Canvas count: 1`。
- `npm run playwright:map`：通过，`zoom=66->75/75/99`、`brightRatio=0.3153`、`chromaRatio=0.0900`、`dragDiff=0.0141`。

## 遗留问题

- `next build` 后仍需要重启当前 dev server 再跑 Playwright，否则可能命中 Next dev 缓存 500。
- 下一轮 GPU 优化建议推进稳定可见填充预处理，优先评估构建期 triangulation / 二进制几何数据。
