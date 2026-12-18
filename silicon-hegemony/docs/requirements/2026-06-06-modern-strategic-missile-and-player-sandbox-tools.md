# 现代战略导弹与玩家沙盒工具需求

## 背景

用户希望把“先发制人”一类战略导弹玩法加入当前游戏，用现代导弹、拦截、防空和远程打击丰富武器系统与兵种系统。同时补充确认：玩家不仅要像 WorldBox 一样投放各种单位，也要能直接参与游戏操作。

本需求不复制参考游戏的素材、UI、专有命名或完整规则，只吸收适合本项目的现代战争张力：远程打击、发射平台、拦截、防空层级、战略威慑与战报反馈。

## 目标

- 在 Total War Sandbox 实体体系里加入现代战略武器单位和设施。
- 建立独立武器目录，让 UI、AI、本地规则、测试和后续生产系统读取同一套武器 profile。
- 新增 `STRIKE -> STRATEGIC_STRIKE` Mission，让导弹从非相邻地块打击目标。
- 新增玩家沙盒投放工具，让玩家可直接在地块投放单位、载具或军事设施。
- 保持 AI 可开关：导弹系统和投放系统都不能依赖 LLM；关闭 AI 后玩家和本地规则仍可正常运作。

## 玩家入口定义

玩家需要有两条并行入口：

1. 沙盒投放
   - 类似 WorldBox 的工具式投放。
   - 第一版通过玩家操作面板提交 `DEPLOY_ENTITY`。
   - 投放会直接生成玩家势力实体，不要求工程兵、建筑任务或 AI。
   - 第一版投放到地块中心附近的代表点位；后续升级为地图点选精确落点。

2. 直接操作
   - 玩家继续通过操作面板提交建设、移动、补给、侦察、进攻等指令。
   - 可迁移动作走 Mission；未迁移能力继续保留 legacy operation 兼容链路。
   - 战略导弹打击走 `STRATEGIC_STRIKE` Mission，便于 AI、本地规则和玩家共享同一套执行器。

## 第一版武器概念

- 移动导弹发射车
  - 类型：vehicle
  - 用途：战区弹道导弹、巡航导弹发射平台。
  - 战斗定位：高射程、高伤害、低装甲、长冷却。

- 导弹井
  - 类型：building
  - 用途：固定战略发射平台，可发射更重型的战略导弹/EMP 载荷。
  - 战斗定位：战略威慑、远程打击、可被敌方战略打击优先压制。

- 防空阵地
  - 类型：building
  - 用途：战略导弹拦截和普通战斗防御。
  - 战斗定位：目标区防御层，拦截概率随防空数量提高。

- 武器 profile
  - `cruise_missile`
  - `theater_ballistic_missile`
  - `strategic_icbm`
  - `emp_payload`

## Mission 规则

`STRATEGIC_STRIKE`：

- 输入：`sourceTerritories`、`targetTerritory`、可选 `weaponType`、`entityPolicy`。
- 分配：从发射地自动选择导弹井或移动导弹发射车。
- 不要求目标相邻。
- 不能打击己方已控制地块。
- 完成时生成：
  - `missile_launched`
  - `missile_intercepted` 或 `strategic_impact`
  - 必要时生成 `building_damaged` / `entity_destroyed`
- 战报记录：
  - `strategicStrike`
  - `weaponType`
  - `intercepted`
  - `interceptorEntityIds`
  - `damageDealt`
  - `destroyedEntityIds`
  - `damagedBuildingIds`

## AI 边界

- `STRIKE` 第一版进入 AI prompt 的 experimental 列表，而不是 preferred。
- 本地规则可把移动导弹发射车当作普通战斗实体，但暂不自动发起远程战略打击。
- 后续再根据玩家体验和防御系统成熟度，决定 AI 何时、在什么阈值下使用战略打击。

## 验收标准

- 玩家可提交 `DEPLOY_ENTITY` 并在 `totalWarSandbox.entities` 中生成实体。
- 玩家可提交 `STRATEGIC_STRIKE` 并创建 `STRATEGIC_STRIKE` Mission。
- 战略打击可跨非相邻地块造成实体/建筑伤害。
- 防空阵地可参与拦截概率计算。
- combat event、battle report、world event 均能表达发射、拦截、命中和毁伤。
- AI 关闭或缺 API Key 时，玩家投放和战略导弹系统仍可运行。
- `npm test` 目标用例、`npm run lint`、`npm run build` 通过。

## 后续方向

- 地图右键/工具栏式投放，支持从地图点选落点。
- 投放工具增加势力选择、中立/敌方投放、批量数量和冷却。
- 导弹弹道可视化升级为大圆弧线、分段飞行、拦截点爆闪。
- 防空网络从单地块防御升级为区域覆盖圈。
- 加入炮兵、火箭炮、自行榴弹炮、无人机蜂群、电子战车、舰载发射平台。
- AI 使用 STRIKE 前要求满足侦察、威慑、报复或前线突破条件。
