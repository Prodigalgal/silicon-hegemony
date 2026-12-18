# 地图 Runtime V2 技术选型决策

- 日期：2026-06-06
- 状态：accepted
- 关联任务：`tasks/done/2026-06-06-map-runtime-v2-rebuild.md`
- 关联旧任务：`tasks/done/2026-06-02-threejs-map-runtime-rewrite-and-lod.md`

## 结论

旧 `GpuGlobeMap.jsx` 不再作为长期地图架构继续扩展。它保留为过渡 legacy runtime，只接收止血式性能修复。

Map Runtime V2 采用：

```text
React HUD shell + imperative Three.js map runtime + texture/tile world map + local detail chunks + instanced gameplay layers
```

不采用 MapLibre/Deck.gl 作为主地图引擎，不直接跳到 raw WebGPU。

## 当前证据

2026-06-06 新增高缩放探针：

```powershell
$env:BASE_URL='http://127.0.0.1:5183/silicon-hegemony'
$env:TARGET_ZOOM_PERCENT='92'
npm run playwright:map-high-zoom
```

旧策略修复前：

| 指标 | 高缩放 normal |
| --- | ---: |
| zoom | 99% |
| dense fill | true |
| fill triangles | 1,284,170 |
| renderer triangles | 2,592,532 |
| boundary key | high |
| boundary vertices | 1,065,340 |
| renderer lines | 532,670 |
| drag p95 frame gap | 167ms |

过渡止血后：

| 指标 | 高缩放 normal |
| --- | ---: |
| zoom | 99% |
| dense fill | false |
| renderer triangles | 24,192 |
| boundary key | low |
| boundary vertices | 182,798 |
| renderer lines | 91,399 |
| drag p95 frame gap | 50-67ms |

这说明高缩放卡顿的主因不是 Three.js 不能渲染地球，而是旧 runtime 在高缩放时重新启用全球级重图层。

## 方案对比

| 方案 | 判断 | 原因 |
| --- | --- | --- |
| 继续维护当前 R3F `GpuGlobeMap.jsx` | rejected | 组件已同时承担场景、LOD、picking、DOM 图标、性能面板、atlas、特效和数据桥。继续堆功能会让每次优化都牵扯全局。 |
| MapLibre GL JS | rejected as core | 适合真实 GIS 底图和矢量瓦片，不适合作为本游戏的规则地图核心。自定义现代战争实体、导弹、像素风 glyph、沙盒投放和本地模拟同步会变成 custom layer 叠加问题。 |
| deck.gl | rejected as core, borrow ideas | 大数据 layer、binary attributes、picking 思路有价值，但它是数据可视化 layer runtime，不是本游戏的 3D 战争沙盒 runtime。可借鉴 binary buffer、chunk、pickable=false 默认等原则。 |
| raw WebGPU | future option | 性能上有潜力，但浏览器覆盖、调试、迁移成本和现有 Three.js 资产链不适合作为当前主线。后续可通过 Three WebGPU renderer 做实验分支。 |
| plain Three.js imperative runtime | accepted | 直接控制 renderer、scene、camera、buffers、instancing、render invalidation 和生命周期；React 只做 HUD 和表单。与当前技术栈兼容，能逐步替换。 |

## Map V2 架构

```text
Game simulation state
  -> map view snapshot selector
  -> MapRuntimeBridge.jsx
  -> WorldMapRuntime
      - renderer/camera/scene lifecycle
      - WorldTextureLayer
      - BoundaryTextureLayer
      - LocalDetailChunkLayer
      - InstancedGameplayLayer
      - MissileTrajectoryLayer
      - PickingService
      - MapDebugProbe
```

### 关键边界

- Simulation state 仍是唯一真相。
- Three.js runtime 不保存游戏规则状态。
- React 不持有 camera 高频状态，不参与拖动逐帧渲染。
- 默认 world view 不渲染全球 polygon mesh。
- 高缩放不是“全世界高精度”，而是“当前视域局部 chunk 高精度”。

## 渲染层设计

### WorldTextureLayer

- 远景和普通 world 模式使用政治/地形 texture atlas。
- atlas 后续升级为 tile pyramid：
  - `512x256` preview
  - `1024x512` normal
  - viewport/country scoped tiles
- texture 可由 worker/offscreen canvas 生成。
- 地块颜色变化走 dirty-region 更新，而不是重建全球 mesh。

### BoundaryTextureLayer

- world 模式边界默认 texture 化或 low vector line。
- 不再在 world zoom 下切到 high boundary。
- high boundary 只在 local detail chunk 内启用。

### LocalDetailChunkLayer

- 进入国家聚焦、选择地块或玩家使用地图工具时加载局部 chunk。
- chunk 范围：
  - 当前国家
  - 当前视域
  - 选中地块邻域
- 单 chunk 目标低于 80k triangles。
- 同屏 chunk 目标低于 350k triangles。

### InstancedGameplayLayer

- 城市、单位、载具、建筑、任务、导弹发射点全部使用 instancing 或固定 typed buffer。
- 按类别分少量 draw calls：
  - settlement
  - unit
  - vehicle
  - building
  - mission
  - missile/fx
- 只更新 dirty instance range。

### PickingService

- hover 默认 CPU 空间索引，30Hz 或更低。
- click/drag-end 可使用 GPU color id picking。
- picking 不依赖可见 polygon fill mesh。
- 交互期不做全量拾取。

## 性能预算

| 场景 | 目标 |
| --- | ---: |
| world idle draw calls | <= 8 |
| world idle renderer triangles | <= 80k |
| world drag p95 frame gap | <= 40ms |
| high zoom world drag p95 frame gap | <= 40ms |
| local detail draw calls | <= 20 |
| local detail renderer triangles | <= 350k |
| React map renders during drag | <= 2 |
| hover picking interval | >= 33ms |
| default DPR | <= 1.5 desktop, <= 1.25 mobile |

## 迁移阶段

### Phase 0 Legacy Stopgap

- [x] 新增高缩放探针。
- [x] world 模式高缩放禁止恢复全球 dense fill。
- [x] world 模式 boundary LOD 封顶到 low。

### Phase 1 Runtime Skeleton

- [x] 新增 `WorldMapRuntime`，不依赖 R3F。
- [x] 新增 `MapRuntimeBridge.jsx`。
- [x] 渲染球体、政治 atlas、low boundary、基础 center points。
- [x] 暴露 `window.render_map_v2_to_text()`，并临时兼容 `window.render_map_to_text()`。
- [x] 支持 `?mapRuntime=v2` 和 `SILICON_HEGEMONY_MAP_RUNTIME=v2`。
- [x] 新增 `npm run playwright:map-v2`。
- [ ] 继续补 touch pinch、local chunk、instanced gameplay layer 和默认切换。

### Phase 2 Gameplay Layers

- [x] 迁移 total-war entity glyph 第一版到 V2 batch `Points` layer。
- [x] 迁移 mission trail 第一版到 V2 batch `LineSegments` layer。
- [ ] 迁移 combat effect、missile trajectory。
- [ ] 把 V2 mission trail 从 `line-segment-buffer` 升级为像素风可读宽线/箭头/流光。
- 用 typed arrays 原地更新。

### Phase 3 Local Detail

- 国家/视域 chunk loader。
- 局部 polygon fill/boundary。
- 局部 picking。

### Phase 4 Default Switch

- `NEXT_PUBLIC_MAP_RUNTIME=v2` 可切换。
- `v2` smoke、high zoom probe、action/assault smoke 通过。
- 默认使用 V2。
- `GpuGlobeMap.jsx` 移入 legacy 或删除。

## 外部参考

- Three.js 官方文档：`InstancedMesh`、`BufferGeometry`、`CanvasTexture`、`DataTexture`。
- deck.gl 官方性能文档：大数据渲染的瓶颈在数据更新、buffer 重建、vertex/fragment 数量和 picking；这些原则适用于本项目，但不要求采用 deck.gl runtime。
- MapLibre 官方 globe 示例：证明 globe projection 是可用能力，但它更适合作为 GIS 底图，不是本游戏的核心沙盒 runtime。
