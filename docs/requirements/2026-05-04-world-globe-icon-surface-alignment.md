# 3D 全球地图图标贴地图面一致性

## 背景

国家聚焦 2D/局部战区模式已经将图标、首都 marker、行动端点统一到 `territoryAnchorsById` 的贴地图面坐标，拖动后图标不再明显漂移。

当前 3D 全球地图仍使用默认 gameplay overlay 半径。该半径高于地图填充、边界和中心点图层，摄像机斜视时会产生屏幕空间视差，看起来像图标没有落在对应行政区块上。

## 目标

- 让 3D WORLD 模式的首都 marker、玩法图标和行动端点更贴近地图面。
- 保留少量高度偏移，避免和边界/填充 z-fighting。
- 行动路径仍保留轻微弧线，保证移动/攻击方向可读。
- 不回退已完成的 COUNTRY screen-space icon overlay。

## 范围

- 调整 GPU gameplay overlay 的默认世界半径。
- 调整行动路径中段 lift，使路径不再高悬浮。
- 补充单元测试覆盖 WORLD 默认 overlay 不再使用高悬浮半径。
- 通过现有地图/冒烟脚本验证 2D 与 3D 主路径。

## 非目标

- 本轮不改成全球 screen-space DOM icon overlay。
- 本轮不重做图标聚合、zoom 层级或前线系统。
- 本轮不改变地图填充、边界、picking sphere 的半径策略。

## 风险

- 半径过低可能和边界/填充产生闪烁或被遮挡。
- 半径过高会继续出现用户反馈的斜视错位。
- 行动路径 lift 降低后，远距离路径的可读性可能略降。

## 验收标准

- WORLD 默认 gameplay/capital/action endpoint 半径接近地图面，不再维持 `1.052` 高悬浮。
- COUNTRY 既有 `screenIconMaxAnchorDelta=0` 回归继续通过。
- `npm run lint`、`npm test`、`npm run build`、`npm run playwright:map`、`npm run playwright:smoke` 通过。
- 本地任务文件回写实现、验证和后续建议，并迁移到 `tasks/done/`。

## 实施结果

- 已确认 3D WORLD 与 COUNTRY 的差异来自 `src/three/globeGameplayLayers.js`：
  - COUNTRY 使用 `preserveAnchorRadius`，保留 `territoryAnchorsById` 原始贴地图面半径。
  - WORLD 之前使用 `DEFAULT_OVERLAY_RADIUS = 1.052`，高于 fill `1.0035`、boundary `1.006`、center `1.018`，斜视角会产生明显视差。
- 已将 WORLD 默认 overlay 半径调整为 `1.018`，与中心点/国家聚焦 screen icon fallback 使用的近地表层一致。
- 已将行动路径中段 lift 从 `0.035` 降至 `0.018`，保留方向可读性，同时降低高悬浮感。
- 已补充 `WORLD 默认玩法 overlay 贴近地图面并只保留轻微行动弧线` 单元测试，覆盖首都 marker、玩法 icon、行动端点和行动路径最高半径。

## 验证结果

- `node --experimental-specifier-resolution=node --test tests\three\globeGameplayLayers.test.js` 通过，16 个测试通过。
- `npm run lint` 通过。
- `npm test` 通过，88 个测试通过。
- `npm run build` 通过。
- `npm run playwright:map` 通过，`iconAnchorDelta=0`。
- `npm run playwright:smoke` 通过。
- in-app browser 复查当前 WORLD 页面：`renderMode=world-globe`、`rendersGpuGameplayIcons=true`、console error 为 0。
- 补充尝试 `npm run playwright:action`：失败点是旧脚本仍等待玩家操作面板 `MOVE` 按钮；实时看海阶段玩家操作面板已隐藏，因此该脚本当前不是本轮 3D overlay 高度的有效验收路径。

## 后续建议

- 如果后续仍希望 WORLD 全球地图在极端斜视角完全无透视漂移，需要单独推进“全球 screen-space icon overlay + zoom 聚合”，而不是继续提高 3D point sprite 高度。
- 当前修复已先把高悬浮导致的主要视差压低，保留 GPU 图标层性能优势。
- 建议后续单独更新或移除旧 `playwright:action` 玩家回合脚本，改为实时 operation 动画队列验证。
- 已创建后续 backlog：`tasks/backlog/2026-05-04-realtime-operation-animation-smoke.md`。
