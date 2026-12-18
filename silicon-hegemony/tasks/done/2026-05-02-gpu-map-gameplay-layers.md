# GPU 地图玩法图层迁移任务

## 状态

- 状态：superseded（旧方案归档）
- 2026-12-17 复核：这是旧 GPU globe 的图层迁移方案；V3 技术决策及现行 WebGL 主运行时已接替，不再沿旧图层扩展。
- 创建日期：2026-05-02
- 优先级：P1/P2
- 关联需求：`docs/requirements/2026-05-02-gpu-map-optimization-roadmap.md`

## 任务目标

1. 在 GPU globe 上建立玩法图层 API。
2. 逐步迁移前线、补给线、行动路径、图标、天气和动画。
3. 保持高精度边界与稳定 fill layer 不受玩法图层影响。
4. 为后续增强音效、特效动画提供地图事件锚点。

## 初步方案

- 图层统一使用经纬度锚点或 territory center。
- 线类图层使用球面 great-circle / polyline geometry。
- 图标类图层优先使用 sprite / instanced mesh。
- 天气和行动动画使用独立 shader/material 或粒子层。
- 所有图层默认不参与 territory picking，避免干扰基础命中。

## 本轮范围

本轮先推进“首都/势力据点图标层”：

- 从 `data.territories` 中筛选 `is_capital` 且有 owner 的领土。
- 使用 territory catalog 中的经纬度中心点生成球面锚点。
- 在 GPU globe 上渲染轻量 sprite/marker 图标。
- marker 使用势力颜色，提供固定像素圆环和白色核心点。
- marker 不参与 raycast，不干扰 hover/click 精确命中。
- 保持 `frameloop="demand"`，数据或旋转变化时继续正常刷新。

### 追加排查：首都 marker 与领土填充不同步

- 现象：玩家首都 marker 显示在英国区域，但 marker 所在行政区没有显示玩家势力填充色。
- 初步风险：首都锚点、初始 owner 分配和 fill color buffer 可能使用了不同的数据来源或不同 territory id。
- 排查目标：
  - 确认 `buildCapitalMarkerDescriptors` 使用的首都 id 是否就是玩家实际拥有的 territory。
  - 确认 fill layer 的 `territoryIdsByTriangle` 是否能命中同一个 territory id。
  - 确认初始游戏状态里 `is_capital`、`owner` 与行政区填充颜色同步。
- 验收标准：
  - 首都 marker 所在 territory 必须有对应势力填充色。
  - 若 marker 与 fill 使用不同 id 或不同锚点来源，补充测试覆盖。
  - 自动化验证与浏览器截图复查通过。

## 非目标

- 本轮不做前线、补给线、天气或行动路径。
- 本轮不引入贴图资产或图像生成素材。
- 本轮不改变游戏规则和势力分配。
- 本轮不改变已有 fill、boundary、picking index 路线。

## 详细规划

### 阶段 A：任务与文档

- 将本任务迁移到 `tasks/in-progress/`。
- 在路线图中更新任务状态。
- 明确本轮只做首都/势力据点图标层。

### 阶段 B：数据转换

- 新增 GPU gameplay layer 工具模块。
- 基于 `territories`、`factions` 和 `territoryCatalog` 输出 marker descriptors。
- marker descriptor 包含 territoryId、factionId、颜色和球面 position。
- 增加单元测试，覆盖无效领土、无 owner、无经纬度和排序稳定性。

### 阶段 C：渲染接入

- 在 `GpuGlobeScene` 中新增 `CapitalMarkerLayer`。
- 使用固定像素 shader point badge，不参与 raycast。
- marker 跟随 globe group 旋转，但屏幕尺寸不随深度缩放失控。
- 地图模式切换和势力状态变更时显式 invalidate。

### 阶段 D：验证与回写

- 运行 `npm run test`、`npm run lint`、`npm run build`。
- 重启 dev server 后运行 `npm run playwright:smoke` 和 `npm run playwright:map`。
- 回写任务、路线图和 `progress.md`。

## 待办清单

- [x] 迁移任务到 in-progress。
- [x] 补充本轮范围与详细规划。
- [x] 新增玩法图层数据工具。
- [x] 新增首都 marker 单元测试。
- [x] 接入 `CapitalMarkerLayer`。
- [x] 验证 marker 不影响 hover/click。
- [x] 修正首版 marker 过大的 sprite 方块问题。
- [x] 运行自动化验证。
- [x] 回写实现结果和后续建议。
- [x] 排查并修复首都 marker 与领土填充不同步问题。

## 实现记录

- 已新增 `src/three/globeGameplayLayers.js`：
  - `buildCapitalMarkerDescriptors` 会从 `territories`、`factions` 和 `territoryCatalog` 生成首都 marker。
  - 仅处理 `is_capital && owner` 的领土。
  - marker 使用 territory center 经纬度投射到球面。
  - marker 使用势力颜色，颜色无效时回退默认浅色。
  - 输出稳定排序，避免 React key 与渲染顺序抖动。
- 已新增 `tests/three/globeGameplayLayers.test.js`：
  - 覆盖首都 marker 生成。
  - 覆盖无效经纬度跳过。
  - 覆盖默认颜色与稳定排序。
- 已在 `GpuGlobeMap` 接入 `CapitalMarkerLayer`：
  - marker 跟随 globe group 旋转。
  - marker 使用固定像素 shader point badge，不再使用大尺寸 sprite billboard 或世界坐标 mesh scale。
  - marker `raycast={() => null}`，不参与 hover/click。
  - 数据或地图状态变化时显式触发 `invalidate`。
- 已将普通行政区中心点从 `PointsMaterial` 方块感渲染改为 shader 圆点：
  - 该图层表示行政区中心/状态锚点，后续可承载轻量状态提示。
  - 精确命中已由 GeoJSON picking index 负责，中心点不再承担命中职责。
  - 圆点在拖拽交互时会略微弱化，降低密集区域视觉噪音。

## 问题修正

- 首版实现使用 sprite billboard，视觉上出现超大的红绿方块。
- 已改为贴近球面的微型 mesh marker，并降低 marker 尺寸：
  - marker 半径锚点从 `1.075` 调整为 `1.035`。
  - 基础 scale 从 `0.055` 调整为 `0.026`。
  - node level 增量从 `0.006` 调整为 `0.003`。
- 2026-05-02 用户复查反馈：深度缩放后 mesh marker 仍像覆盖省份的大圆形区域。
- 继续调整方案：
  - 首都 marker 改为固定像素级 shader point badge。
  - 使用势力颜色圆环 + 白色核心点。
  - 不再使用世界坐标 scale 表达屏幕尺寸。
  - 普通行政区中心点也从方块感 `PointsMaterial` 改为小圆点 shader，降低密集区域视觉噪音。
- 用户追问行政区内部白色/灰蓝小方块用途：它们是行政区中心点状态锚点；早期兼具 picking 辅助用途，但当前精确命中已由 GeoJSON picking index 接管，因此后续仅作为轻量状态点保留，并弱化显示。
- 2026-05-03 追加修复：
  - 首都 marker、玩法图标和行动动画统一通过 `GpuGlobeMap` 的 `territoryAnchorsById` 取 geometry cache anchor，避免 marker 与 fill/center 使用不同锚点来源。
  - `territoryCatalog` 增加 representative point 逻辑，当 `geoCentroid` 不在行政区内部时使用 polygon 内部采样点。
  - 已重建 geometry cache，正常缓存加载路径也会使用新的内部锚点。

## 验证情况

- `npm run test`：通过，45 个测试全部通过。
- `npm run lint`：通过。
- `npm run build`：通过。
- `npm run playwright:smoke`：通过，`Canvas count: 1`。
- `npm run playwright:map`：通过，`Canvas=1440x900, zoom=93->99/99/100, brightRatio=0.5444, chromaRatio=0.3257, dragDiff=0.0356`。
- Browser 截图复查：超大红绿方块已消失，首都显示为小型势力色圆环徽章，普通行政区中心点显示为弱化小圆点。
- Browser console 复查：无 `THREE.WebGLProgram` shader error，无 warning/error。
- 2026-05-03 追加验证：`npm test -- tests/game/territoryCatalog.test.js` 与 `npm test -- tests/three/globeGameplayLayers.test.js` 通过，`npm run map:geometry` 通过。

## 阶段结论

- 首都/势力据点图标层第一阶段已完成。
- 本任务仍保持 in-progress，因为前线、补给线、行动路径、天气和动画仍待迁移。
- 下一阶段建议优先做“行动路径/补给线”图层，以复用本轮建立的 overlay 边界。

## 验收标准

- 图层 API 能表达至少一种前线或行动路径。
- 图层显隐不影响 hover/click。
- 拖拽、缩放和地图模式切换时图层保持对齐。
- 自动化 smoke 通过。

## 备注

- 基础数据缓存和边界 LOD 已推进，本任务从首都/势力据点图标层开始接入 GPU gameplay overlay。
