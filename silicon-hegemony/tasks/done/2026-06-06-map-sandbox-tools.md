# P4 地图沙盒工具

- 状态：done（现行 WebGL 民用地图工具首版；原 V2 记录保留）
- 2026-12-17 复核：原正文状态是 pending。原 V2 路径不再续做；若重开，按现行沙盘工具与准入核对剩余工作。
- 创建日期：2026-06-06
- 优先级：P0
- 父任务：`tasks/in-progress/2026-06-06-grand-fusion-sandbox-strategy-parent.md`
- 关联需求：`docs/requirements/2026-06-06-grand-fusion-sandbox-strategy-requirements.md`
- 依赖：`tasks/done/2026-06-06-map-runtime-v2-rebuild.md`

## 目标

把玩家投放从指挥面板升级为地图工具，形成现代 WorldBox 式操作感：玩家能在地球地图上选择工具、预览落点、点击投放实体或设施，并在创造/挑战模式下走不同成本规则。

2026-12-17 复核：现行[沙盒工具栏](../../../silicon-hegemony-WebGL/src/components/SandboxToolbar.jsx)已有数量、势力、连续工具及部分半径参数，[地图桥](../../../silicon-hegemony-WebGL/src/components/MapRuntimeWebgl3dBridge.jsx)接入实际点选和反馈；[单机分线程短测](../../docs/reports/2026-12-17-local-simulation-worker.md)实走了工人投放与存读档。原 V2 条目保留为历史；未找到当作同一玩法的创造/挑战成本开关与资源准入规则，待按现版设计确认，不把旧 V2 当开发目标。

## 当前基础

- `DEPLOY_ENTITY` 第一版已能通过玩家操作面板向指定地块投放实体。
- Map Runtime V2 已支持地块 picking、实体点层和 Mission 行军尾迹第一版。
- 当前仍缺地图工具状态机、hover 预览、点选落点、创造/挑战成本和浏览器 smoke。

2026-12-17 实施：创造与计费民生两种投放已在当前界面分开。计费规则在权威侧验证己方落点、数量、余额、冷却和民生类型，设施走原建造流程。民生落点支持 2、8、16 米可复现散布，悬停着色预览与权威拒绝；原通用右键取消仍未在本卡验收。保留旧 V2 与通用工具的完整验收记录，不以新切片宣布整张旧计划完成。

## 第一刀范围

- 工具栏模式：
  - `select`
  - `deploy_unit`
  - `deploy_vehicle`
  - `deploy_building`
- 工具参数：
  - entity type
  - faction
  - count
  - spread radius
  - creative/challenge mode
- 地图交互：
  - hover 地块预览
  - click 生成 `DEPLOY_ENTITY` draft
  - escape/right click 取消工具
- 反馈：
  - accepted/rejected reason
  - world event
  - `render_game_to_text()` 暴露最近工具投放摘要

## 原 V2 验收（历史，未复跑）

- [ ] 玩家能在 V2 地图上点选地块投放步兵。
- [ ] 投放实体写入 `totalWarSandbox.entities` 并出现在 V2 entity layer。
- [ ] 创造模式不扣 AP；挑战模式至少检查 AP 或资源成本。
- [ ] 拒绝原因可读，例如目标无效、数量非法、资源不足。
- [ ] 浏览器 smoke 覆盖地图点选投放。
- [ ] `npm run lint`
- [ ] 相关单元测试通过。

## 建议写入范围

- `src/components/MapRuntimeBridge.jsx`
- `src/components/PlayerActionPanel.jsx`
- `src/game/actionValidation.js`
- `src/game/playerActionCatalog.js`
- `src/game/playerCommandIntentAdapter.js`
- `src/store/*selectors.js`
- `scripts/playwright-map-sandbox-tools-smoke.mjs`
- `tests/game/actionValidation.test.js`

## 风险

- 地图 picking 和工具状态混在 UI 表单里会变乱；第一刀应只做一个 deploy flow，不要同时做灾变、归属修改和资源刷子。
- V2 默认切换前，smoke 必须能显式指定 `MAP_RUNTIME=v2`。
- 投放数量过大可能瞬间制造 2 万级实体；需要 count 上限和 challenge 成本。

## 2026-12-17 开启推进

继续现行 WebGL，接续地图工具撤回、一致的站点操作和已有落点预览；中文桌面点击、右拖与右键撤回，英文触屏撤回通过正常浏览器入口；保留其余模式覆盖，不恢复 V2。

### 本轮现行 WebGL

地图单击右键可撤销已启用工具，右拖地图不撤销、不扣款；撤销后重新选择工具，实体投放仍由权威规则结算。桌面中文实际点击付费工人减少国库 160，取消未扣款。保留原通用模式与覆盖范围，V2 旧路径不复活。

## 现行 WebGL 民用首版验收

- [x] 原选择／投放流程的现行替代走正式沙盘地图。无工具选择厂站不扣款；创造工人费用 0、AP 不变；计费工人付 160 且实际增加一个渲染实体模型。
- [x] 实际住宅合法预览与放置使用同一个地点。扣 170 后创建正常施工工地，不把地基当完工设施。
- [x] 选择合法己方厂生成一辆民用货车的正常生产订单：真实预览、实际扣款 120、队列反馈及世界事件。Core 按正常工期和材料推进至车辆实际 +1，未即时生成。创造豁免游戏货币但不豁免材料与时间。
- [x] 余额不足与非厂站落点均可读拒绝且零扣费；Escape 和右键取消零扣费，右拖保留工具；原触屏取消由前轮现行 WebGL 证据覆盖。
- [x] `render_game_to_text()` 包含最近结构化民用结果，保留其他阵营的权限边界。Core 4 项、WebGL 完整 ESLint、生产构建及 Chromium 正常读档点选通过，无页面错误。
- 复现：`silicon-hegemony-WebGL/scripts/playwright-p4-civic-tools.mjs`。只结项现行民用首版；不重启 V2、未扩展非民用模式，不以此关闭原混合沙盒卡或联机验收。
