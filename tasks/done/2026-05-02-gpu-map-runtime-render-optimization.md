# GPU 地图运行时渲染优化任务

## 状态

- 当前状态：已完成
- 创建日期：2026-05-02
- 优先级：P1
- 关联需求：`docs/requirements/2026-05-02-gpu-map-runtime-render-optimization.md`

## 任务目标

1. 降低 GPU 球体地图静止状态下的渲染开销。
2. 降低 hover picking 在海洋区域和空 bucket 上的 CPU 开销。
3. 减少交互过程中的临时对象和 buffer 替换。
4. 保持当前地图视觉、缩放、拖动和精确命中不回归。

## 详细规划

### 阶段 A：文档与任务

- 新建需求文档。
- 新建任务文件。
- 明确本轮只做运行时优化，不改变稳定可见填充路线。

### 阶段 B：按需渲染

- 将 `Canvas` 改为 `frameloop="demand"`。
- 对 camera distance、rotation、map mode、selected territory、center color 更新显式触发 invalidate。
- 保留现有缩放和拖动交互。

### 阶段 C：picking 查询优化

- 移除空 bucket 时的全量 polygon fallback。
- 保留当前 bucket 邻域查询，避免边界附近漏判。
- 增加测试，确认远离 polygon 的查询返回 null。

### 阶段 D：buffer 与对象复用

- `globeGeometry` 增加 `writeCenterColorBuffer`。
- `GpuGlobeScene` 初始化一次 center color `BufferAttribute`，后续原地写入并设置 `needsUpdate`。
- `pickTerritory` 复用临时 `Vector3`。

### 阶段 E：验证与回写

- 运行单元测试、lint、build。
- 跑 Playwright smoke 和地图视觉 smoke。
- 回写需求文档与任务结果。

## 待办清单

- [x] 创建需求文档。
- [x] 创建任务文件。
- [x] 接入按需渲染。
- [x] 优化空 bucket picking。
- [x] 复用 center color buffer。
- [x] 复用 picking 临时对象。
- [x] 增加/调整测试。
- [x] 运行验证命令。
- [x] 回写实现结果和遗留事项。

## 验收标准

- 地图静止时不再持续渲染。
- hover 海洋区域不再扫描全部 polygon。
- 中心点颜色更新不替换 `BufferAttribute`。
- 缩放、拖动、hover、click 均保持可用。
- 所有自动化验证通过。

## 实现记录

- `Canvas` 已接入 `frameloop="demand"`。
- 相机缩放、场景状态变化和颜色 buffer 更新已显式触发 `invalidate`。
- `pickTerritory` 已复用临时 `Vector3`，避免 hover 高频分配。
- 中心点颜色从替换 `BufferAttribute` 改为复用同一个 attribute 并原地写入。
- `globePickingIndex` 已移除空 bucket 全量 fallback。
- 已修正 `-180` 经度分桶问题，避免跨经线 polygon 左侧 bucket 漏登记。
- 已新增空 bucket 不访问 polygon 的单元测试。

## 验证情况

- `npm run test`：通过，26 个测试全部通过。
- `npm run lint`：通过。
- `npm run build`：通过。
- `npm run playwright:smoke`：通过。
- `npm run playwright:map`：通过。

## 遗留问题

- 后续继续推进稳定可见填充时，需要保持本轮 `frameloop="demand"` 和 picking index 的低成本路径。
