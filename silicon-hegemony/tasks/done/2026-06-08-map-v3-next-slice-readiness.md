# Map V3 Next Slice Readiness

- 创建日期：2026-06-08
- 状态：done（原阶段完成）
- 2026-12-17 复核：就绪审计已交付，正文明确默认切换阻塞解除；后续局部分块未据此标完成。
- 建议方向：默认 runtime 切 V3 前的 smoke gate
- 本轮写入范围：仅新增本文件

## 结论

原始审计结论：下一刀更关键的不是立刻开 `P4 局部分块/local detail chunks`，而是先做“默认 runtime 切 V3 前的 smoke gate”。

原始原因：V3 已经有世界底图、高缩放、entity glyph、coverage ring、ASSAULT 运行期等正向证据；当时默认入口仍会落回 legacy，且已有通用 smoke 里仍有 V2/legacy 专用断言。没有一个完整门禁能证明“把默认 runtime 切到 V3 后，玩家首局、地图交互、沙盒工具、战斗可视化和性能预算都不会倒退”。

2026-06-08 主线程更新：战略导弹 smoke 超时问题已修复，`playwright:map-v3-strategic-missile` 已稳定通过；默认 gate 已开始落地为 `scripts/playwright-map-v3-default-gate-smoke.mjs` / `playwright:map-v3-default-gate`。

2026-06-09 主线程更新：本审计中的默认切换阻塞已解除。`GameMap.jsx` 代码默认值已改为 `v3`；`playwright:map-v3-default-gate` 在无 `?mapRuntime`、无 runtime localStorage、无 `MAP_RUNTIME` 下通过；通用 `playwright:map` / `playwright:world-lod` / `playwright:action` / `playwright:military-perf` / `playwright:assault` / `playwright:smoke` 已在默认 V3 下通过。

## 当前缺口

- 原始缺口：`GameMap.jsx` 的 runtime 选择仍是迁移期逻辑：`NEXT_PUBLIC_MAP_RUNTIME`、`?mapRuntime=` 或 `SILICON_HEGEMONY_MAP_RUNTIME` 指定 `v2/v3` 时才进入新 runtime，否则默认回到 `legacy`。2026-06-09 已修正为默认 `v3`。
- V3 正向 smoke 已分散存在：
  - `scripts/playwright-map-v3-smoke.mjs` 覆盖 V3 high zoom / no global polygon mesh / reduced LOD。
  - `scripts/playwright-map-v3-entity-glyph-smoke.mjs` 覆盖 V3 entity glyph atlas。
  - `scripts/playwright-map-v3-radar-air-defense-smoke.mjs` 覆盖 radar / air-defense / strike coverage ring。
  - `scripts/playwright-assault-smoke.mjs` 支持 `MAP_RUNTIME=v3`，可覆盖 V3 ASSAULT route、mission trail 和 combat effect。
- 原始缺口：仍缺一个“默认切换候选”门禁。2026-06-09 已由 `playwright:map-v3-default-gate` 覆盖真实默认路径，并通过默认 V3 smoke 组。
- 原始缺口：`scripts/playwright-map-visual-smoke.mjs` 和 `scripts/playwright-world-globe-lod-smoke.mjs` 当时主要是 legacy/V2 断言结构。2026-06-09 已补 V3 分支，默认 V3 下均通过。
- 原始缺口：V3 sandbox tools 已在 `MapRuntimeV3Bridge.jsx` 暴露 `__siliconHegemonyMapSandboxTools.read()` 和 `prepareDeployEntity()`，但当时缺少 V3 picking / selection / deploy draft 的独立门禁。2026-06-09 已由 default gate 覆盖。
- `P4 local detail chunks` 仍是 V3 长期形态的关键缺口；当前可见文档只把它列为 Phase 3/P4 目标，没有看到独立完成的 chunk index、dirty update、local detail picking gate。

2026-06-09 状态修正：

- 默认 runtime 已切到 V3；`legacy`、`v2`、`v3` 仍可通过 env/query/localStorage 显式选择。
- 默认候选 gate 已升级为真实默认 gate，并覆盖 V3 sandbox tools 的 pick/select/deploy draft。
- `scripts/playwright-map-visual-smoke.mjs` 和 `scripts/playwright-world-globe-lod-smoke.mjs` 已新增 V3 分支。
- 下一批真正剩余项是 P5 legacy 移出/删除旧高成本热路径，以及 P4 local detail chunks。

## 推荐下一刀的最小可交付 slice

交付一个“V3 default smoke gate”，先不真正切默认 runtime，只证明它可以切。

最小范围：

1. 新增一个 V3 默认候选 smoke gate 文档或脚本，聚合现有 V3 验收口径，避免重复写大型 Playwright 流程。
2. Gate 必须覆盖：
   - 首局进入后 `render_map_to_text()` / `render_map_v3_to_text()` 返回 `mapRuntime=v3`。
   - `renderMode=pixel-strategic-plane-v3`。
   - `rendersGlobalPolygonMesh=false` 且 high zoom `rendererTriangles <= 20000`。
   - high zoom drag 期间进入 `interactionLod=reduced`，实体/重图层降级，p95 RAF gap 短期仍按 `<=50ms`，目标保持 `<=32ms`。
   - entity glyph、coverage ring、ASSAULT mission trail、combat effect 至少各有一个稳定 debug 断言。
   - V3 sandbox tools 能读取 pick target、点击地块、生成 `DEPLOY_ENTITY` draft。
   - 页面只有 1 个 canvas，控制台无未豁免 error/warning。
3. Gate 不要求实现 local detail chunks；但要记录 `activeChunkCount` 和 local chunk 预算为默认切换后的 P4 阻塞项/后续项。
4. Gate 通过后，下一步再考虑把默认 runtime 从 `legacy` 改到 `v3`，并同步更新通用 visual/world smoke 的 V3 分支。

2026-06-09 完成记录：上述 slice 已完成并扩展为默认切换；`GameMap.jsx` 已默认 V3，通用 visual/world smoke 已补 V3 分支。

## 不要踩主线程的写入范围

本 slice 不要修改以下文件：

- `scripts/playwright-map-v3-strategic-missile-smoke.mjs`
- `src/map-v3/WorldMapV3Runtime.js`
- `tests/map-v3/worldMapV3Runtime.test.js`
- `package.json`
- `progress.md`
- `tasks/done/2026-06-08-map-runtime-v3-total-rebuild-parent.md`
- `tasks/done/2026-06-08-map-v3-runtime-skeleton.md`

建议下一刀如果需要写文件，优先新建非重叠文件，例如：

- `tasks/done/2026-06-08-map-v3-default-smoke-gate.md`
- `scripts/playwright-map-v3-default-gate-smoke.mjs`

如果必须补 `package.json` script、V3 runtime debug 字段或 V3 runtime 单测，等主线程完成战略导弹 smoke 超时修复并释放写域后再做。

## 建议验证命令

静态脚本校验：

```powershell
node --check scripts/playwright-map-high-zoom-probe.mjs
node --check scripts/playwright-map-v3-entity-glyph-smoke.mjs
node --check scripts/playwright-map-v3-radar-air-defense-smoke.mjs
node --check scripts/playwright-assault-smoke.mjs
```

复用已有本地服务时的 V3 gate 候选命令：

```powershell
$env:BASE_URL='http://127.0.0.1:5195/silicon-hegemony'
npm run playwright:map-v3
npm run playwright:map-v3-entity-glyph
npm run playwright:map-v3-radar-air-defense
$env:MAP_RUNTIME='v3'
npm run playwright:assault
```

默认切换候选需要单独跑一次“无 query、无 localStorage override”的服务级 smoke：

```powershell
$env:NEXT_PUBLIC_MAP_RUNTIME='v3'
$env:BASE_URL='http://127.0.0.1:<isolated-port>/silicon-hegemony'
node scripts/playwright-map-v3-default-gate-smoke.mjs
```

战略导弹 smoke 已由主线程修复；默认切换验证时可以继续把下面命令作为独立长链路门禁：

```powershell
npm run playwright:map-v3-strategic-missile
```

## 默认切 V3 前的阻塞点

- Strategic missile smoke 超时问题已解除；仍建议保留为默认切 V3 前的独立长链路门禁。
- 需要一个默认候选 gate 覆盖“无 `?mapRuntime=v3`、无 localStorage 强制值”的路径；现有 V3 smoke 多数会主动设置 query 或 localStorage。
- 通用 visual/world smoke 需要 V3 分支或由新的 default gate 替代，否则默认 V3 后旧断言会继续按 legacy/V2 形态检查。
- V3 sandbox tools 缺少独立 smoke；默认切换前至少要证明 click/select/deploy draft 在 V3 下可用。
- Local detail chunks 尚未形成可验收闭环。若默认切换要求“高缩放有局部高精度边界/地块填充/道路/footprint”，则它是阻塞点；若默认切换只要求先替代 legacy 主入口并保持像素战略图可玩，则它可以排到默认切换后的 P4。

2026-06-09 阻塞点更新：

- 默认候选 gate、通用 visual/world smoke V3 分支、V3 sandbox tools 默认路径均已完成。
- 默认切换前阻塞已经清空；默认切换后的主要风险转为 legacy 清理时不要误删显式回归路径，以及 P4 local detail chunks 仍未形成高缩放局部细节闭环。
