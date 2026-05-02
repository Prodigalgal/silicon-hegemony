# GPU 地图稳定可见填充预处理任务

## 状态

- 当前状态：已完成
- 创建日期：2026-05-02
- 优先级：P1
- 关联需求：`docs/requirements/2026-05-02-gpu-map-stable-visible-fill-preprocessing.md`
- 关联 P1 任务：`tasks/done/2026-05-01-gpu-map-accurate-picking-stable-fill.md`

## 任务目标

1. 用稳定 triangulation 替代已删除的运行时三角扇。
2. 让 GPU 地图默认恢复行政区低透明度填充。
3. 保持精确 picking 独立于 fill mesh。
4. 用测试覆盖复杂几何，避免再次出现视觉错乱回归。

## 详细规划

### 阶段 A：文档与依赖

- 创建本地需求文档和任务文件。
- 明确 fill mesh 不参与 picking。
- 增加 `earcut` 依赖。

### 阶段 B：预处理模块

- 新增 `globeFillPreprocess`。
- 从 GeoJSON 提取 `Polygon` / `MultiPolygon` rings。
- 过滤无效点，闭合 ring，unwrap dateline。
- 使用 `earcut` 输出三角索引。
- 将三角形投射回球面。
- 对过长球面边细分，降低大三角切球风险。
- 输出 positions、territoryIdsByFace、meta。

### 阶段 C：颜色与渲染接入

- 新增 fill color buffer 写入函数。
- `GpuGlobeScene` 创建 fill `BufferGeometry`。
- fill layer 使用低透明度 `meshBasicMaterial`，放在边界线下方。
- 保持 `frameloop="demand"`，颜色更新后显式 `invalidate`。

### 阶段 D：测试与视觉验证

- 单元测试覆盖：
  - 简单 polygon。
  - hole。
  - MultiPolygon。
  - 凹多边形。
  - 跨经线 polygon。
  - 大三角细分。
- 运行 `npm run test`、`npm run lint`、`npm run build`。
- 重启 dev server 后运行 `npm run playwright:smoke` 和 `npm run playwright:map`。

### 阶段 E：闭环回写

- 回写本任务和新需求文档。
- 更新 P1 精确命中与稳定填充任务，标记阶段 D/E 完成。
- 更新 P1 需求文档剩余范围。

## 待办清单

- [x] 创建需求文档。
- [x] 创建任务文件。
- [x] 安装并记录 `earcut`。
- [x] 实现 `globeFillPreprocess`。
- [x] 接入 fill color buffer。
- [x] 接入 GPU fill layer。
- [x] 补充单元测试。
- [x] 运行自动化验证。
- [x] 回写所有关联文档和任务。

## 验收标准

- 默认 GPU 地图有稳定行政区 fill layer。
- fill layer 不参与 picking。
- 不恢复旧三角扇 API。
- 所有自动化验证通过。

## 实现记录

- 已安装 `earcut@3.0.2`。
- 已新增 `src/three/globeFillPreprocess.js`：
  - 基于 `earcut` 生成稳定 triangulation。
  - 处理 holes、MultiPolygon、凹多边形、跨经线 unwrap。
  - 对大三角按最大边长递归细分。
  - 输出 `Float32Array positions` 与 `territoryIdsByTriangle`。
- 已新增 `tests/three/globeFillPreprocess.test.js`。
- 已修改 `GpuGlobeMap`：
  - 默认渲染 fill mesh。
  - fill mesh 不参与 raycast / picking。
  - fill color attribute 原地更新。
- 已导出 `resolveTerritoryColor`，统一中心点与 fill 的地图模式颜色规则。

## 验证情况

- `npm run test`：通过，33 个测试全部通过。
- `npm run lint`：通过。
- `npm run build`：通过。
- `npm run playwright:smoke`：通过。
- `npm run playwright:map`：通过。

## 遗留问题

- 后续可把当前预处理模块迁移为构建期二进制资产输出，以进一步减少运行时首屏成本。
- 其他 GPU 图层迁移另行排期，不阻塞稳定可见填充闭环。
