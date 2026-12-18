# 地图边界拓扑质量与细节修复

- 状态：done（原阶段完成）
- 2026-12-17 复核：边界拓扑、LOD、缓存和浏览器验收已有记录，后续源数据打磨不属于本切片。

## 关联

- 需求：`docs/requirements/2026-05-26-map-boundary-topology-quality.md`

## 范围

- [x] 将边界线生成从固定步长抽样改为拓扑线网生成。
- [x] 对共享边界做唯一化，减少邻接行政区重合线。
- [x] 对中低 LOD 使用形状简化和长段补点，避免乱勾。
- [x] 提升 High LOD 细节表现，并保留性能可控的 LOD 分层。
- [x] 补充边界几何单元测试。
- [x] 重建几何缓存并更新 manifest。
- [x] 运行地图相关回归。

## 实施记录

- 2026-05-26：确认当前 `boundaryStep` 固定跳点抽样会制造长线段、破坏共享边界去重，并导致最大缩放细节损失。
- 2026-05-26：`src/three/globeGeometry.js` 改为 `unique-topology-linework`，先从所有行政区 outer ring 提取无向唯一边界段，再追踪成 line string，最后按 LOD 简化和补点输出 GPU line segments。
- 2026-05-26：删除运行时固定步长抽样语义，High LOD 使用 `0.0025°` 容差和 `0.35°` 最大输出线段，Medium 使用 `0.018°` / `0.55°`，Low 使用 `0.07°` / `0.9°`。
- 2026-05-26：`scripts/playwright-map-visual-smoke.mjs` 清理本地配置缓存，并显式切到“行政区块 + 国家聚焦地图”路径；`src/components/SetupScreen.jsx` 给初始控制范围 Select 增加稳定 `data-testid`。
- 2026-05-26：已重建 `public/data/geometry`。manifest 指标：
  - High：`1065340` boundary vertices，`431747` duplicate segments removed，`maxOutputSegmentDegrees≈0.3516`。
  - Medium：`363500` boundary vertices，`maxOutputSegmentDegrees≈0.5634`。
  - Low：`182798` boundary vertices，`maxOutputSegmentDegrees≈0.9145`。
  - 原始边界段 `1274705`，唯一边界段 `842958`，说明源数据邻接重复边界量较大，本轮已在构建期合并。

## 验证记录

- `node --experimental-specifier-resolution=node --test tests/three/globeGeometry.test.js`：通过。
- `npm run map:geometry`：通过。
- `npm test -- tests/three/globeGeometry.test.js tests/three/globeFillPreprocess.test.js tests/three/globePickingIndex.test.js`：通过，23 项。
- `npm run lint`：通过。
- `npm test`：通过，155 项。
- `npm run build`：通过。
- `BASE_URL=http://127.0.0.1:5174 npm run playwright:world-lod`：通过，`duringDelta=4`、`totalDelta=8`。
- `BASE_URL=http://127.0.0.1:5174 npm run playwright:map`：通过，`Canvas=1440x900`、`zoom=93->150/150/150`、`brightRatio=0.1323`、`chromaRatio=0.0918`、`iconAnchorDelta=0`。

## 后续事项

- 若拓扑线网方案后仍有明显近似重合线，下一步需要检查 Natural Earth 源数据中 disputed/overlay feature，并增加源数据清洗规则。
- 如果后续仍追求更强的远景性能，建议把远景边界烘焙为球面贴图，近景继续使用本轮二进制矢量线网。
