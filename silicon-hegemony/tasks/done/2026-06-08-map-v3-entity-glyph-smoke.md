# Map V3 Entity Glyph Atlas Smoke

- 状态：done（原阶段完成）
- 2026-12-17 复核：契约已进入实际 Playwright 脚本，正文记录原生产候选上的运行结果。
- 创建日期：2026-06-08
- 优先级：P0
- 关联父任务：`tasks/done/2026-06-08-map-runtime-v3-total-rebuild-parent.md`
- 写入范围：只读 smoke 契约与后续脚本建议；不修改 V3 runtime、runtime 单测或进度账本。

## 当前只读结论

- `scripts/playwright-map-v3-smoke.mjs` 当前通过 `MAP_RUNTIME=v3` 复用 `scripts/playwright-map-high-zoom-probe.mjs`，已覆盖 V3 runtime、high zoom、renderer budget、entity points visible/reduced LOD hidden 等基础断言。
- `scripts/playwright-map-v3-strategic-missile-smoke.mjs` 已提供更稳的 V3 debug 读取顺序：`render_map_v3_to_text()` -> `__siliconHegemonyMapV3Debug` -> `render_map_to_text()`。
- `package.json` 已有 `playwright:map-v3`、`playwright:map-v3-strategic-missile` 和 `playwright:assault` 入口。
- `src/map-v3/WorldMapV3Runtime.js` 当前 debug 已暴露：
  - `mapRuntime: "v3"`
  - `renderMode: "pixel-strategic-plane-v3"`
  - `rendererPoints`
  - `rendersTotalWarEntities`
  - `totalWarEntityCount`
  - `totalWarEntityGlyphs`
- `totalWarEntityGlyphs` 当前包含分类与状态摘要：`total`、`units`、`vehicles`、`buildings`、`unknown`、`moving`、`attacking`、`constructing`、`disabled`、`damaged`、`lowHp`、`withMission`。

## 当前缺口

- 已由主线程补齐独立 debug 字段 `mapV3EntityGlyphAtlas` 和 `mapV3EntityGlyphStyle`。
- V3 entity layer 已从 `THREE.PointsMaterial` 升级为 `pixel-atlas-point-sprite-shader`，仍用单个 `THREE.Points` 批量层。
- 已新增 `scripts/playwright-map-v3-entity-glyph-smoke.mjs` 和 `playwright:map-v3-entity-glyph`，下方断言已转成真实 smoke。

## 建议后续断言

等主线程补齐 V3 glyph atlas/style debug 后，新增 `scripts/playwright-map-v3-entity-glyph-smoke.mjs`，建议断言：

- 启动条件：
  - `process.env.PLAYWRIGHT_BROWSERS_PATH = "0"`
  - `process.env.MAP_RUNTIME = "v3"`
  - 默认 `BASE_URL=http://127.0.0.1:5174/silicon-hegemony`
  - URL 强制追加 `?mapRuntime=v3`
- Debug hook：
  - 优先读取 `window.render_map_v3_to_text()`
  - fallback 到 `window.__siliconHegemonyMapV3Debug`
  - 最后 fallback 到 `window.render_map_to_text()` 且要求 `mapRuntime === "v3"`
- 基础断言：
  - `state.mapRuntime === "v3"`
  - `state.renderMode === "pixel-strategic-plane-v3"`
  - `(state.totalWarEntityCount ?? 0) > 0`
  - `state.rendersTotalWarEntities === true`
  - `(state.rendererPoints ?? 0) > 0`
- Glyph summary 断言：
  - `state.totalWarEntityGlyphs.total === state.totalWarEntityCount`
  - `units + vehicles + buildings + unknown === total`
  - `units > 0`
  - `buildings > 0`
  - 在提交 ASSAULT 或推进时间后，`moving > 0` 或 `withMission > 0`
- Atlas/style 断言：
  - `state.mapV3EntityGlyphStyle === "pixel-atlas-point-sprite-shader"`
  - `state.mapV3EntityGlyphAtlas.tileSize === 16`
  - `state.mapV3EntityGlyphAtlas.columns === 8`
  - `state.mapV3EntityGlyphAtlas.glyphs.length === 8`
  - 若后续改用 sprite batch，可追加断言 `state.mapV3EntityGlyphBatch === "instanced-sprite-buffer"`。
- 可见性证据：
  - 保存截图到 `.codex/map-v3-entity-glyph-smoke.png`
  - 截图前将视口固定为 `1440x900`
  - 等待 canvas 首帧与 `COMMAND CENTER`
  - 可选对截图中心区域做非背景像素采样，确保 renderer points/sprites 不是只存在于 debug 字段。

## Package Script 草案

```json
"playwright:map-v3-entity-glyph": "node scripts/playwright-map-v3-entity-glyph-smoke.mjs"
```

状态：已落地。

## 静态验证建议

在脚本落地后，先只做静态验证，不启动 Next：

```powershell
node --check scripts/playwright-map-v3-entity-glyph-smoke.mjs
```

真实浏览器 smoke 需要已有 dev/start 服务时再运行：

```powershell
$env:BASE_URL='http://127.0.0.1:5174/silicon-hegemony'
npm run playwright:map-v3-entity-glyph
```

## 当前交接状态

- 本文件最初为 smoke 契约报告；主线程已补齐 runtime 字段并将契约转成 `scripts/playwright-map-v3-entity-glyph-smoke.mjs` 与 `package.json` script。
- 后续主线程又扩展为 WorldBox pixel agents 动画 smoke，新增 `mapV3EntityAnimationStyle`、`mapV3EntityAnimationSummary`、`mapV3EntityPositionSourceCounts` 和 `mapV3EntityAnimationTime` 断言。
- 最新真实验证已在 5196 production server 通过：
  - `BASE_URL=http://127.0.0.1:5196/silicon-hegemony npm run playwright:map-v3-entity-glyph`
  - 结果：`mapV3EntityAnimationStyle=worldbox-pixel-sprite-shader-v1`、`active=5739`、`shaderDriven=true`、`explicitPosition=18730`、`rendererPoints=23291`
  - 截图：`.codex/map-v3-entity-glyph-smoke.png`
