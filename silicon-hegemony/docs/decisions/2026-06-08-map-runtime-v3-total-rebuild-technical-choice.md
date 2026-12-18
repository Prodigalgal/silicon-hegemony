# 地图 Runtime V3 彻底重做技术选型

- 日期：2026-06-08
- 状态：accepted
- 取代：`docs/decisions/2026-06-06-map-runtime-v2-technical-choice.md` 的长期路线
- 关联需求：`docs/requirements/2026-06-08-map-runtime-v3-total-rebuild.md`
- 关联任务：`tasks/done/2026-06-08-map-runtime-v3-total-rebuild-parent.md`

## 结论

当前地图不再继续沿 `GpuGlobeMap.jsx` 或 V2 globe polygon 方向扩展。V2 只保留为迁移期对照和 smoke 基线。

V3 采用：

```text
React HUD shell
  -> serializable map view snapshot
  -> plain Three.js imperative runtime
  -> pixel strategic world surface
  -> local detail chunks
  -> instanced gameplay sprites / lines / missile arcs
  -> CPU spatial index + optional color-id picking
```

核心变化：地图不再是“全球行政区 polygon 地球”，而是“游戏战略棋盘”。世界远景只是一张可更新的低分辨率政治/态势纹理；高精度边界、地块填充、建筑、单位、导弹只在当前视域或局部 chunk 里出现。

## 为什么当前地图必须作废

当前证据：

- `src/components/GpuGlobeMap.jsx` 已达 `3658` 行，同时承担 R3F 场景、地图输入、LOD、picking、DOM 图标、性能面板、atlas、Total War 图层、特效与 debug hook。
- `src/map-v2/WorldMapRuntime.js` 已达 `1291` 行，虽然脱离了 R3F，但仍以 globe、boundary、center points、line buffers 为中心。
- V2 在多处 update 路径里 dispose 并重建 `BufferGeometry`，仍然容易在高频状态变化时产生 GPU/GC 压力。
- 旧性能探针已经证明高缩放卡顿来自“高缩放重新打开全球重图层”，不是 Three.js 无法渲染地球。

因此，继续修 V2 只会让地图越来越像“轻一点的旧地图”。V3 必须改变主模型：世界远景是纹理，细节是局部分块，玩法对象是实例层。

## 外部资料判断

- Three.js 官方 API 支持 `InstancedMesh`、`BufferGeometry`、`Points`、`DataTexture`、`CanvasTexture`、`WebGLRenderer` 等我们需要的底层能力，适合自建游戏地图 runtime。
- deck.gl 官方性能资料强调大数据渲染成本主要来自 vertex/fragment 次数，picking 会绘制离屏 buffer，且不需要 picking 的 layer 应保持 `pickable=false`。这些原则适合借鉴，但 deck.gl 本身不是本游戏的主 runtime。
- MapLibre GL JS 的 custom layer 允许直接绘制到地图 GL context，但它的核心是 GIS 地图/样式层。本游戏需要现代战争单位、导弹、沙盒投放、局部 chunk、像素风 glyph 和本地模拟同步，把这些塞进 GIS custom layer 会让游戏 runtime 受制于地图引擎。
- MDN 标注 WebGPU 仍非 Baseline，虽然 WebGPU 对 compute、GPU culling、低 CPU draw overhead 有长期价值，但不适合作为当前默认路线。后续只做实验分支。

## 选型矩阵

| 方案 | 结论 | 原因 |
| --- | --- | --- |
| 继续维护 `GpuGlobeMap.jsx` | reject | 旧组件过大，React/R3F 与渲染热路径纠缠，高缩放性能问题会反复出现。 |
| 继续把 V2 globe 做完整 | reject as long term | V2 是过渡运行时，已经比 legacy 轻，但仍围绕 globe boundary 和全局中心点，不能承载全量现代世界盒子。 |
| plain Three.js imperative | accept | 可直接控制 renderer、camera、buffer、texture、DPR、dirty update、dispose、debug probe，和现有栈兼容。 |
| React Three Fiber | reject for map core | React shell 仍可用，但地图核心不应让 React frame/render 生命周期参与拖动和高频图层更新。 |
| MapLibre GL JS | reject as core | GIS 底图优秀，但本游戏主地图是可玩战略棋盘，不是在线地图应用。 |
| deck.gl | borrow ideas | binary attributes、减少 data changes、关闭无用 picking 值得借鉴；不采用其 layer runtime 作为主场景。 |
| Canvas 2D | reject as core | 可用于生成像素 atlas/tiles，但不适合承载 2 万级单位、导弹轨迹和 3D/透视效果。 |
| raw WebGPU | future | 当前浏览器覆盖和工程迁移成本不适合默认。未来用 `mapRuntime=webgpu-experiment` 做分支。 |

## V3 地图形态

### 默认形态：Pixel Strategic Plane

- 正投影/等距风格的 2:1 世界战略平面。
- 低分辨率政治纹理使用 nearest filtering，天然像素化。
- 相机为 OrthographicCamera，拖动和缩放都是显式控制。
- 高缩放拖动灵敏度随 zoom 降低，避免“一拖就飞”。

### 可选形态：World Globe Showcase

- 只作为世界概览/过场/外交展示，不作为主操作地图。
- 可以复用同一套政治 atlas。
- 不渲染全球行政区高精度 mesh。

## V3 模块边界

```text
src/map-v3/
  WorldMapV3Runtime.js
    - renderer/camera/scene lifecycle
    - PixelWorldSurfaceLayer
    - TerritoryPointLayer
    - GameplayGlyphLayer
    - MissionLineLayer
    - MissileArcLayer
    - LocalChunkLayer
    - MapV3PickingService
    - MapV3DebugProbe

src/components/MapRuntimeV3Bridge.jsx
  - React -> runtime snapshot bridge
  - Redux dispatch for territory selection and player map tools
```

## 保留与废弃

### 保留

- `totalWarSandbox` 作为模拟权威状态。
- `buildTotalWarSandboxDescriptors()` 的派生思路，但后续迁移到 V3 descriptor。
- `render_map_to_text()` 探针契约。
- Playwright high zoom probe。
- 地图模式、选中地块、玩家投放草稿等 UI 契约。

### 废弃

- `GpuGlobeMap.jsx` 作为主地图。
- 全球 dense polygon fill。
- 高缩放自动切 high global boundary。
- hover 依赖可见 polygon mesh。
- 拖动期间 React 高频状态更新。
- 为每个单位/建筑/任务创建独立 Object3D。

## 性能预算

| 场景 | V3 目标 |
| --- | ---: |
| world idle draw calls | <= 6 |
| world idle triangles | <= 20k |
| high zoom drag p95 frame gap | <= 32ms |
| drag期间 React map renders | <= 1 |
| default DPR desktop | <= 1.25 |
| texture atlas first pass | 512x256 |
| local chunk triangles | <= 120k |
| 同屏 gameplay instances | >= 50k |
| hover picking interval | >= 80ms |

## 迁移阶段

### Phase 0 决策与 V3 技术骨架

- [x] V3 决策文档。
- [x] V3 需求文档。
- [x] V3 大父任务。
- [ ] `mapRuntime=v3` 可打开最小 Three.js 地图。
- [ ] V3 high zoom probe 通过。

### Phase 1 世界纹理与基础交互

- [ ] 像素政治 atlas。
- [ ] 地块中心点 buffer。
- [ ] CPU 空间 picking。
- [ ] 缩放联动拖动灵敏度。

### Phase 2 玩法实例层

- [ ] 单位/载具/建筑 glyph atlas。
- [ ] Mission route。
- [ ] combat effects。
- [ ] strategic missile arcs。

### Phase 3 局部分块

- [ ] viewport/country chunk index。
- [ ] 局部边界/地块填充。
- [ ] chunk dirty update。
- [ ] local detail picking。

### Phase 4 默认切换与旧地图删除

- [ ] 默认 runtime 切到 V3。
- [ ] V2 只保留 emergency fallback。
- [ ] 删除/归档 `GpuGlobeMap.jsx`。
- [ ] 删除旧全球边界高精度热路径。
