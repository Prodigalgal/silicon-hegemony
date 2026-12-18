# 现代 WorldBox Agent / Settlement 基础任务

## 状态

- 状态：superseded（旧方案归档）
- 2026-12-17 复核：旧省域 Agent/Job 首版由实体自治与城镇工单接替。长期迁徙、家庭等设想保留在历史记录中，未标为完成。
- 创建日期：2026-06-02
- 最近推进：2026-06-02
- 优先级：P1
- 关联需求：`docs/requirements/2026-06-02-modern-worldbox-sandbox-and-ai-toggle.md`

## 目标

- 新增现代小人 Agent 概念：职业、需求、归属城市、当前 Job。
- 新增 Settlement 概念：人口、住房、仓储、产业、安全、扩张压力。
- 新增 Job 队列：采集、搬运、建设、维修、休息、巡逻、疏散。
- 让城市在没有 LLM 的情况下能分配基础工作。

## 待办清单

- [x] 设计 Agent / Settlement / Job schema。
- [x] 建立旧 `WorldEntity` 到 Agent 代表实体的兼容策略。
- [x] 实现第一版城市日常 tick。
- [ ] 地图/HUD 暴露城市人口、工作、建设和风险摘要。
- [x] 补单元测试和 Playwright 调试输出。

## 本轮完成记录

- `totalWarSandbox` 新增 `settlements`、`agents`、`civilianJobs` 与 `civilianEvents` 状态根，并补齐旧存档 normalize/index 迁移。
- 开局会为有 owner 的地块生成 `Settlement` 和少量代表 `CivilianAgent`；旧 `WorldEntity` 继续承担地图可视实体、Mission 和现代战斗表现，Agent 先作为城市日常 LOD 代表层并行存在。
- 新增本地规则城市日常 tick：城市可按食物、住房、安全、疲劳等压力自动创建并启动 `GATHER_FOOD`、`GATHER_MATERIALS`、`BUILD_HOUSING`、`PATROL`、`REST`。
- `RealtimeSimulationEngine` 已接入 civilian tick，完成工作会写入 `civilianEvents` 并转成 `settlement` 类 `worldEvents`。
- `render_game_to_text()` 已暴露 `civilianCounts`，真实页面验证开局有 settlement/agent，推进后会产生 running civilian jobs。

## 剩余工作

- HUD/地块详情还需要展示具体城市人口、仓储、产业、安全、扩张压力和最近 Job，而不只是调试计数。
- Job 类型还缺维修、搬运、疏散、医疗、供电/燃料/弹药相关任务。
- Agent 还没有近景 sprite/instanced mesh 表现，也没有逐个小人路径、住宅归属和家庭/社会关系。
- 城市 tick 暂未接入 InfluenceMap / ClaimMap，自动地盘规划仍在后续任务。

## 非目标

- 不在本任务实现完整现代战争。
- 不引入逐个小人高频全世界模拟；必须预留 LOD。
