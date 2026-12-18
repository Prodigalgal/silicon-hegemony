# 现代 WorldBox 沙盒与 AI 开关需求

## 状态

- 创建日期：2026-06-02
- 当前状态：设计已建立，第一/第二实现切片已完成，第三实现切片进行中
- 关联任务：
  - `tasks/done/2026-06-02-local-rule-command-intent-planner.md`
  - `tasks/done/2026-06-02-modern-worldbox-agent-settlement-foundation.md`
  - `tasks/in-progress/2026-06-02-modern-worldbox-modern-combat-production-logistics.md`

## 背景

项目当前已经从地块数值战略推进到全面战争沙盒：实体、Mission、战斗事件、占领、Three.js descriptor 与基础战场表现已经有第一版。下一阶段目标对标全量 WorldBox 的自演化体验，但时间点改为现代，且保留 `Silicon Hegemony` 的 AI 指挥、赛博、算力、现代工业战争和看海叙事特性。

WorldBox 的核心价值不是单一战斗系统，而是一个世界能在没有玩家操作时持续自发生活、建设、扩张、战争和毁灭。因此本项目必须保证：即使关闭 LLM 或完全没有 API Key，基础模拟仍可正常运行。

## 产品目标

一句话目标：

```text
现代世界自动生活、城市自动扩张、势力自动规划地盘，LLM 只增强战略与叙事，不承担底层游戏循环。
```

## 设计支柱

1. **现代时间点**：小人使用枪械、载具、炮击、无人机、导弹、防空、电子战、网络攻击和现代后勤，不回退到古代刀剑战斗。
2. **世界自驱动**：城市、聚落、单位和资源系统必须能在本地规则 AI 下持续运作。
3. **LLM 可开关**：LLM 模式只能替换或增强战略规划层，不能成为仿真、战斗、生产、占领和 UI 的必需依赖。
4. **实体优先**：地块仍是容器和归属空间，真实战争、建设、生产和补给由实体和 Mission 表达。
5. **可观察叙事**：每个重要事件都要能解释：为什么扩张、为什么开战、谁被击毁、哪条补给线断裂。
6. **分层性能**：近景按小人/载具代表实体模拟，远景按城市/势力统计模拟，避免全世界全实体高频 tick。

## AI 模式定义

### 本地规则模式

- 默认可用，无需网络、模型或 API Key。
- 使用 Utility/规则评分生成 `CommandIntent`。
- 输出与 LLM 模式完全相同的命令接口：`BUILD`、`MOVE`、`ASSAULT`、`SUPPLY`、`RECON`、后续 `DEFEND`、`MUSTER`、`REPAIR`。
- 目标是保证世界永远能继续演化。

### LLM 增强模式

- 可选开启。
- LLM 只读取摘要，不读取全量实体。
- LLM 输出高层 `CommandIntent`、战略倾向、外交和叙事解释。
- 如果 LLM 缺配置、缺 API Key、请求失败或被关闭，系统自动降级到本地规则模式。

### 禁止边界

- 不允许把战斗结算、生产消耗、占领归属、实体状态写成只能由 LLM 决定。
- 不允许 LLM 直接逐帧控制小人。
- 不允许关闭 LLM 后出现 AI 势力停止行动、世界停摆或只能靠玩家手动推进。

## 现代 WorldBox 概念补全

### Agent

现代小人或代表实体。建议新增字段：

```text
needs: hunger / fatigue / morale / fear / health
role: civilian / worker / engineer / medic / soldier / scout / driver / drone_operator
homeSettlementId
jobId
behaviorState
```

### Settlement

城市/聚落/基地，不等同于地块：

```text
id
factionId
territoryIds
population
housing
storage
industry
security
powerDemand
foodDemand
expansionPressure
```

### Job

小人日常工作队列：

```text
GATHER_RESOURCE
HAUL_RESOURCE
BUILD_STRUCTURE
REPAIR_STRUCTURE
REST
PATROL
EVACUATE
```

### InfluenceMap / ClaimMap

用于自动规划地盘：

- 城市向资源点、道路节点、港口、电站和安全边界扩张。
- 前线压力会触发防御建设。
- 资源缺口会触发生产/运输任务。
- 接壤冲突会触发侦察、巡逻、集结和进攻。

### Modern Combat Layer

必须覆盖：

- 枪械射击、机枪压制、炮击、装甲突击、无人机侦察/打击。
- 建筑破坏、火力掩护、撤退、医疗、补给耗尽。
- 防空、电子战、通信中断和赛博攻击作为后续现代特色。

## 首个实现切片

本轮先推进最小但关键的架构切片：

1. 新增本地规则 `CommandIntent` 规划器。
2. 缺少 LLM 配置或 API Key 时，AI 势力改为输出本地规则 `CommandIntent`，而不是退回旧地块数值 proposal。
3. 本地规则优先生成：
   - 可进攻时创建 `ASSAULT` Mission。
   - 无进攻机会时补建设施 `BUILD` Mission。
   - 无建设机会时使用侦察/移动/集结类 Mission 保持世界活动。
4. 测试证明没有 LLM 时也能创建 Mission，世界不会停摆。

## 第二实现切片

2026-06-02 已完成 LLM 开关与故障降级：

1. AI 配置新增 `llmEnabled` 与 `aiExecutionMode`。
2. Setup AI 服务页可在 LLM 策略和本地规则之间切换。
3. 关闭 LLM 时不要求 API Key、模型名或 Base URL。
4. 运行时关闭 LLM、缺配置、缺 API Key 或 LLM 请求失败时，统一提交本地规则 `CommandIntent`。
5. 当前“关闭 AI”语义限定为关闭 LLM 策略层；AI 阵营仍由本地规则自动运行。

## 第三实现切片

2026-06-02 已推进 Agent / Settlement / Job 基础：

1. `totalWarSandbox` 新增 `settlements`、`agents`、`civilianJobs` 与 `civilianEvents` 状态根。
2. 开局会为有 owner 的地块生成 `Settlement` 与少量代表 `CivilianAgent`，并保留旧 `WorldEntity` 作为地图实体、Mission 与现代战斗表现层。
3. 本地规则城市 tick 已能自动排队并启动基础工作：采集食物、采集材料、建住房、巡逻和休息。
4. `RealtimeSimulationEngine` 会推进城市日常工作；完成工作会产生 `civilian_job_completed` 事件并转成 `settlement` 类 `worldEvents`。
5. `render_game_to_text()` 已暴露 `civilianCounts`，Playwright 真实页面验证开局有 settlement/agent，推进后会产生 running civilian jobs。
6. 当前 HUD 只暴露调试计数；地块详情中的城市人口、仓储、产业、安全、扩张压力和最近 Job 面板仍待补齐。

## 后续阶段

### Phase A：Agent / Settlement 基础

- 新增城市与小人日常需求模型。
- 小人可自动工作、休息、巡逻和建设。
- 城市可自动分配职业和基础 Job。

### Phase B：现代资源与生产

- 食物、燃料、电力、弹药、医疗品、工业材料、算力。
- 工厂、发电站、数据中心、兵营、仓库真实生产。

### Phase C：自动地盘规划

- InfluenceMap / ClaimMap。
- 城市向资源和战略点扩张。
- 边境冲突触发巡逻、侦察、集结和攻击。

### Phase D：现代战斗深化

- 枪炮、载具、无人机、炮击、防空和电子战。
- 补给线影响弹药/维修。
- 平民避难和基础战争后果。

### Phase E：LLM 增强层

- 本地规则可运行后，再让 LLM 做战略解释、外交、长期目标和故事总结。

## 验收标准

- 关闭 LLM 或缺失 API Key 时，AI 势力仍能持续生成 Mission。
- `CommandIntent` 是本地规则和 LLM 的共同接口。
- 本地规则产生的 Mission 能被现有 Mission 系统接收、推进、完成或拒绝。
- 全面战争实体、地块归属和战斗结果不依赖 LLM。
- 新增文档和任务单能明确后续 WorldBox 化方向。
- `npm run lint`、相关单元测试和 `npm run build` 通过。

## 反模式检查

- 避免复杂度爆炸：先做本地规则命令切片，再做 Agent/Settlement。
- 避免不可见强度：现代生产、补给、战斗必须有地图/HUD反馈。
- 避免 LLM 锁死：LLM 只能增强，不能成为运行依赖。
- 避免信息过载：WorldBox 化功能需要按观察层级逐步展示。
