# 现代战略导弹与玩家沙盒工具任务

- 状态：in-progress
- 创建时间：2026-06-06
- 关联需求：`docs/requirements/2026-06-06-modern-strategic-missile-and-player-sandbox-tools.md`
- 触发背景：用户希望引入“先发制人”式战略导弹玩法，并确认玩家既可以像 WorldBox 一样投放单位，也可以直接参与游戏操作。

## 本轮目标

- 新增战略导弹武器目录。
- 新增导弹兵种/设施：移动导弹发射车、导弹井、防空阵地。
- 新增 `STRIKE -> STRATEGIC_STRIKE` Mission。
- 新增玩家 `DEPLOY_ENTITY` 沙盒投放动作。
- 接入玩家操作面板和中英文文本。
- 用测试锁住 schema、adapter、mission、engine 和 prompt 契约。

## 已完成

- [x] 新增 `src/game/strategicWeaponCatalog.js`，集中定义导弹 weapon profile、发射平台、防空平台和拦截概率。
- [x] `totalWarSandboxSchema` 新增：
  - `mobile_missile_launcher`
  - `missile_silo`
  - `air_defense_site`
  - `STRATEGIC_STRIKE`
  - `STRIKE`
  - `missile_launched`
  - `missile_intercepted`
  - `strategic_impact`
- [x] 开局实体生成会在首都、高军工或高防御地块生成导弹/防空代表实体。
- [x] `totalWarSandboxMissionSystem` 已支持 `STRATEGIC_STRIKE`：
  - 自动分配导弹井或移动发射车。
  - 跨非相邻地块打击目标。
  - 按防空阵地数量计算拦截概率。
  - 会读取防守方防空阵地所在 settlement 的 `power` shortage，以 `powerReadiness.modifier` 降低最终拦截概率。
  - 对目标实体和建筑造成战略打击伤害。
  - 写入 missile combat event 与 battle report。
- [x] 玩家 action 新增：
  - `DEPLOY_ENTITY`：直接投放实体，不依赖 AI 或工程单位。
  - `STRATEGIC_STRIKE`：转为 `STRIKE` command intent 创建 Mission。
- [x] 玩家操作面板新增投放实体和战略打击参数表单，并补齐动作、实体、武器中英文显示名。
- [x] AI prompt 将 `STRIKE` 标为 experimental，避免 AI 第一版过度使用远程打击。
- [x] 本地规则把移动导弹发射车识别为战斗实体，但暂不自动发战略打击。
- [x] Three.js descriptor 支持新建筑码和导弹 combat effect。
- [x] `gameDiagnostics` 的战略打击候选会显示基础拦截概率、受电力短缺影响后的预计拦截概率和 `powerReadiness`。

## 验证

- [x] `npm test -- tests/game/strategicWeaponCatalog.test.js tests/game/totalWarSandboxSchema.test.js tests/game/playerCommandIntentAdapter.test.js tests/game/aiCommandIntentAdapter.test.js tests/game/actionValidation.test.js tests/game/totalWarSandboxMissionSystem.test.js tests/game/realtimeSimulationEngine.test.js tests/game/promptGenerator.test.js tests/three/totalWarSandboxDescriptors.test.js`
  - 82 项通过。
- [x] `npm test -- tests/game/strategicWeaponCatalog.test.js tests/game/totalWarSandboxMissionSystem.test.js tests/services/gameLoopController.test.js`
  - 39 项通过，覆盖 `powerReadiness`、防空拦截战报和战略候选诊断。
- [x] `npm run playwright:map-v3-missile-intercept`
  - 5174 production server 通过，真实浏览器中防守方电力短缺将 `interceptChance` 从基础 `0.72` 降至 `0.324`，战报与 `missile_intercepted` event 均记录 `powerReadiness.modifier=0.45`。

## 2026-12-17 民用沙盒子项

现行 WebGL 保留免费创造工具，并新增计费民生投放。只有己方陆地可以投放许可的民生单位、按实际成功人数扣国库；设施使用原建造费用、解锁、施工和材料流程。失败不扣款，成功有短冷却，多个单位可选择 2、8 或 16 米散布；确定性落点逐个校验所属及相互间距，悬停预览随地形提示允许和拒绝区域。引擎测试已覆盖成功扣款、冷却、资金不足、越权落点和创造模式仍免费。旧 V2 或已退役的旧指挥入口没有重新启用。原卡涉及的数据中心短缺已按 P1 民用方案落到实体：正常运营时消耗真实电力，断电不产算力；未接原武器、攻防与预警子项，混合卡不结项。

## 后续切片

- [ ] 原复合通用工具范围保留；现行地图工具支持 Esc 和原地单击右键取消，右拖仍是地图操作。民用核验见 [P4](../done/2026-06-06-map-sandbox-tools.md)。原武器与攻防边界不变。
- [ ] 通用投放工具原需求仍保留；当前民生子项已有数量、己方归属、米制散布、权威冷却与创造/计费切换。
- [ ] 给 `STRATEGIC_STRIKE` 增加可视化大圆弧弹道、飞行中拦截点和爆炸 VFX。
- [ ] 给防空阵地增加区域覆盖，而不是只保护目标地块。
- [ ] 设计炮兵、火箭炮、无人机蜂群、电子战、舰载/空基平台的 weapon profile。
- [ ] 评估 AI 使用 STRIKE 的门槛：侦察可信度、报复阈值、战略目标价值、防空压制状态。
- [ ] 在玩家面板展示发射平台可用性和目标预计拦截概率。
- [ ] 把电力短缺继续扩展到雷达质量、预警延迟、数据中心算力与防空建筑 disabled/降级状态。

## 风险

- 沙盒投放是强玩家工具，第一版不扣 AP；后续如果需要平衡模式，需要加入“创造模式/挑战模式”开关。
- 战略打击第一版是完成时结算，不是逐帧弹道物理；表现层还需要后续 VFX 切片。
- 电力短缺第一版只影响拦截概率，不影响 coverage 半径、radar 授权布尔门槛、建筑启停或发射平台可用性。
- `STRIKE` 暂不进入 AI preferred，避免 AI 在防御/外交/预警系统未成熟前过度使用。

## 顺序验收 07：现行民用地图工具

- 四种许可人员按实际人体净空、所属、地形和剩余容量报价，只对实际产生的实体收费；报价失效、冷却或不安全坐标零扣费，冷却与余额在正常存读档中保持。点在城市实体内部不再直接生成角色。
- 五种许可设施按全地基、干地、归属、既有建筑和在用农田审核；预览与建造锚点一致，报价过期不自动挪位收费，同类旧址不会意外买升级；现行民用真实施工和已归档 P4 各有回归。
- 延续原混合卡的非民用模式、历史旧链路和跨端范围不改、不计通过；本地民用详情见 [顺序验收 07](../../docs/reports/2026-12-17-ordered-11-task-closeout.md#07-玩家沙盒工具混合卡)。
