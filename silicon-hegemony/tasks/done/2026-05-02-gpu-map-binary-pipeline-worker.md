# GPU 地图二进制资产与 Worker 管线任务

## 状态

- 状态：superseded（旧方案归档）
- 2026-12-17 复核：旧 globe 的全量 GeoJSON 与二进制缓存后续方案不再作为主线任务；现行 WebGL 性能问题应按现有运行时重新测量。
- 创建日期：2026-05-02
- 优先级：P2
- 关联需求：`docs/requirements/2026-05-02-gpu-map-optimization-roadmap.md`
- 前置任务：`tasks/done/2026-05-02-gpu-map-geometry-cache-and-lod.md`

## 任务目标

1. 将大型 GeoJSON parse、triangulation 和空间索引构建从主线程迁出。
2. 输出运行时友好的 `.bin` / manifest 资产。
3. 必要时引入 Web Worker 处理增量加载或调试模式重建。
4. 降低地图首屏主线程阻塞和内存峰值。

## 初步方案

- 构建期优先：生成 typed array 二进制资产。
- Worker 作为开发刷新或运行时 fallback，而不是默认每次重建。
- 保留源 GeoJSON manifest，便于数据更新和版本追踪。

## 验收标准

- 运行时可以不解析完整 GeoJSON 即完成基础地图显示。
- 二进制资产有版本和源数据 hash。
- Worker fallback 不阻塞 UI。
- 自动化 smoke 通过。

## 备注

- 该任务属于中长期性能工程，不在当前轮编码。
