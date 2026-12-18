# Map V3 Radar / Air-Defense Coverage Smoke

- 状态：done（原阶段完成）
- 2026-12-17 复核：正文已经标 `done`，有已落地的 smoke 脚本和历史验证记录。
- 创建日期：2026-06-08
- 优先级：P0
- 关联父任务：`tasks/done/2026-06-08-map-runtime-v3-total-rebuild-parent.md`
- 写入范围：只读 smoke 契约与后续脚本建议；不修改 V3 runtime、runtime 单测、父任务账本或 `progress.md`。

## 当前只读结论

- `scripts/playwright-map-v3-entity-glyph-smoke.mjs` 已提供轻量开局流程，适合作为 coverage layer smoke 的启动模板。
- `scripts/playwright-map-v3-strategic-missile-smoke.mjs` 已提供更完整的 V3 debug 读取顺序：`render_map_v3_to_text()` -> `__siliconHegemonyMapV3Debug` -> `render_map_to_text()`。
- `package.json` 当前已有 `playwright:map-v3`、`playwright:map-v3-entity-glyph` 和 `playwright:map-v3-strategic-missile` 入口。
- 当前代码中尚未暴露 coverage smoke 所需的 V3 debug 字段：
  - `mapV3CoverageStyle`
  - `mapV3CoverageCounts`
  - `rendersRadarCoverage`
  - `rendersAirDefenseCoverage`
- 当前 V3 entity glyph 分类已能区分后续 coverage 来源对象：
  - `missile_silo` / `mobile_missile_launcher` -> missile glyph
  - `air_defense_site` / `server_node` -> defense glyph
- 因 runtime 字段尚未落地，本轮不新增可运行 smoke 脚本，避免引入预期失败的 package entry。

## 当前缺口

- V3 runtime 需要新增 coverage layer，并在 debug hook 中稳定暴露：
  - `rendersRadarCoverage: true`
  - `rendersAirDefenseCoverage: true`
  - `mapV3CoverageStyle: "pixel-plane-coverage-ring-buffer"` 或后续主线程确认的等价稳定字符串
  - `mapV3CoverageCounts.radar > 0`
  - `mapV3CoverageCounts.airDefense > 0`
- Coverage 来源对象需要保持分层语义：
  - Radar coverage 优先来自 `missile_silo` 和 `mobile_missile_launcher`
  - Air-defense coverage 优先来自 `air_defense_site` 和 `server_node`
- Coverage visual layer 应独立于 entity glyph layer；即 entity glyph 存在不等于 coverage 已渲染。

## 建议后续脚本

等主线程补齐 V3 coverage runtime/debug 字段后，新增 `scripts/playwright-map-v3-radar-air-defense-smoke.mjs`，建议复用 entity glyph smoke 的最短开局流程：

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
- Coverage debug 断言：
  - `state.rendersRadarCoverage === true`
  - `state.rendersAirDefenseCoverage === true`
  - `state.mapV3CoverageStyle === "pixel-plane-coverage-ring-buffer"`
  - `(state.mapV3CoverageCounts?.radar ?? 0) > 0`
  - `(state.mapV3CoverageCounts?.airDefense ?? 0) > 0`
  - `(state.mapV3CoverageCounts?.total ?? 0) === (state.mapV3CoverageCounts?.radar ?? 0) + (state.mapV3CoverageCounts?.airDefense ?? 0)`
- 分层语义断言：
  - `state.mapV3CoverageCounts?.radarSources?.missile_silo > 0` 或 `state.mapV3CoverageCounts?.radarSources?.mobile_missile_launcher > 0`
  - `state.mapV3CoverageCounts?.airDefenseSources?.air_defense_site > 0` 或 `state.mapV3CoverageCounts?.airDefenseSources?.server_node > 0`
  - 若后续 debug 不暴露 source breakdown，脚本应改为从 `render_game_to_text()` 的 Total War entities 中交叉统计 source 类型，再断言 coverage counts 与 source availability 同时成立。
- 可见性证据：
  - 保存截图到 `.codex/map-v3-radar-air-defense-smoke.png`
  - 视口固定为 `1440x900`
  - 等待 canvas 首帧、`COMMAND CENTER` 和 V3 debug hook 就绪
  - 截图前保留默认地图视角，优先验证开局防空/雷达覆盖不是依赖玩家操作的瞬时效果

## Package Script 草案

```json
"playwright:map-v3-radar-air-defense": "node scripts/playwright-map-v3-radar-air-defense-smoke.mjs"
```

状态：待 runtime/debug 字段落地后再新增。

## 静态验证建议

脚本落地后先只做静态验证，不启动 Next：

```powershell
node --check scripts/playwright-map-v3-radar-air-defense-smoke.mjs
```

真实浏览器 smoke 需要复用已有 dev/start 服务，不在本任务内启动服务端：

```powershell
$env:BASE_URL='http://127.0.0.1:5174/silicon-hegemony'
npm run playwright:map-v3-radar-air-defense
```

## 当前交接状态

- 本文件已完成 coverage layer smoke 契约记录。
- 本轮未修改 `src/map-v3/WorldMapV3Runtime.js`、`tests/map-v3/worldMapV3Runtime.test.js`、`package.json`、`progress.md` 或父任务文档。
- 本轮未启动 Next dev/start，未清理 `.next`。

## 主线程落地结果

- 主线程已新增 V3 coverage runtime/debug 字段：
  - `mapV3CoverageStyle=pixel-plane-coverage-ring-buffer`
  - `mapV3CoverageCounts`
  - `rendersRadarCoverage`
  - `rendersAirDefenseCoverage`
  - `rendersStrikeCoverage`
- 主线程已新增 `scripts/playwright-map-v3-radar-air-defense-smoke.mjs` 和 `playwright:map-v3-radar-air-defense`。
- Coverage source 最终口径调整为军事 source whitelist：
  - Radar：`missile_silo`、`mobile_missile_launcher`、`drone`、`recon`
  - Air-defense：`air_defense_site`
  - Strike：`missile_silo`、`mobile_missile_launcher`
- `server_node` 暂不进入 coverage ring；真实 smoke 曾证明逐节点画 ring 会把线段推到 314898，已改为后续 cyber heatmap/聚合层候选。
- `BASE_URL=http://127.0.0.1:5195/silicon-hegemony npm run playwright:map-v3-radar-air-defense` 通过：`mapV3CoverageCounts.total=10`、`rendererLines=418`，截图 `.codex/map-v3-radar-air-defense-smoke.png`。
