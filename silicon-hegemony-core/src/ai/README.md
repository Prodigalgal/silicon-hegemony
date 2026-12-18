# 核心 AI 模块

浏览器、本地单机和联机房主使用同一套 AI 决策实现。战场与经济仿真持有游戏状态，命令执行层负责验证归属、前置条件和成本。AI 的战役计划、单位意图和控制开关沿用原有存档字段。

| 入口 | 职责 |
| --- | --- |
| `@silicon-hegemony/core/ai/strategy` | 本地势力规划、战役阶段、科研和基建候选 |
| `@silicon-hegemony/core/ai/tactics` | 单位战术建议、团队协同和掩体选取 |
| `@silicon-hegemony/core/ai/context` | 生成势力可见的态势和决策规则，供模型请求及 MCP 读取 |
| `@silicon-hegemony/core/ai/runtime` | 势力调度、请求串行与并发、本地保底、房主权限及结果提交 |
| `@silicon-hegemony/core/ai/endpoint` | 外部端点能力、连接测试、模型请求与响应规范化 |

本地规划可以直接从 strategy 入口调用。房主的客户端继续使用共享控制器。独立工具和测试可以通过 `createAiServiceController` 建立单独实例，并传入自己的端点执行器和联机权限适配器。每个实例应绑定相应的游戏状态读写接口，结束会话时调用 `resetSession()` 清理排队请求和正在思考的任务。

旧的 `game` 和 `services` 导入路径继续转发到同一实现。新的 AI 调用优先使用上述入口，命令验证、存档、物理状态和 MCP 会话仍由原模块维护。

## 实体沙盘的战略指挥

`pixelSandboxEnabled` 决定是否采用战略指挥。新局、旧档、房主接管和直接初始化均使用同一准入，不依赖存档是否带版本标记。联机写入由发送端附加 `strategicCommandVersion` 与 `battlefieldSessionId`，房主在分派前校验；版本不合的旧客户端不能继续下令。非实体模式仍使用其原有操作。

玩家提交 `SANDBOX_AUTONOMY_GOAL`，AI、本地参谋和 MCP 提交 `AUTONOMY_GOAL`。运行时决定发起者和所属势力。命令只给出目标，不接受坐标、单位 UID、军团、具体设施 ID、路径或免费执行开关。外交、研究、事件选择、参谋授权及独立的沙盒编辑走各自已授权入口。

| 目标 | 主要字段 |
| --- | --- |
| `hold_region`、`patrol_region` | `territoryId`、可选 `holdSeconds`；旧档 `hold_line` 可收尾，不再接受新坐标守线。 |
| `build_structures`、`fortify_region`、`demolish_structures` | `regionIds`、`siteKind`、`count`。 |
| `restore_settlement`、`stockpile_target` | 己方定居点 `territoryId`；恢复用 `foodTarget`，有未完工程时由仿真选定；库存用 `resourceType`、`stockTarget`。 |
| `production_target`、`equipment_target` | `regionIds`；调产用 `resourceType` 和 `targetOutput` 或 `outputDelta`，装备用 `equipmentKind`、`count`。 |

完整字段见 `strategicCommandPolicy.js` 和态势快照的 `rulesGuide`。目标可设 `priority`、`deadlineSeconds`、`cargoBudget` 和 `moneyBudget`。联网下令始终携带稳定的 `requestId`；同一来源、势力及对局下同号同内容返回原回执，内容不一致则拒绝。调整或撤回需提供 `goalId`、当前 `expectedRevision` 和新的请求号；撤回另加 `operation: "cancel"`。玩家目标不能被其他来源接管。

MCP 先用 `get_situation_report`、`list_action_options` 和 `preview_plan` 查看候选。用 `submit_command_batch` 提交目标数组或单独的预检 `planId`，网络重试沿用同一 `clientRequestId`。准入成功只表示已登记；`get_command_status` 返回原回执与关联运单，`get_operational_status` 查看实际执行进度。目标、预算及回执随快照保存。迁移时未执行的旧抽象任务释放预留；已派出的实体运输、工地及在岗任务不重复派发。

`get_operational_status` 支持按 `unitUid` 查看己方单位的任务和当前动作。批量查询时设 `includeUnits: true`，下一页将 `nextAfterUnitUid` 传入 `afterUnitUid`。单位任务可以延续到当前动作结束之后，例如守备岗位随单位去领弹仍会保留。

### 城镇恢复的货运接驳

直达调拨受阻时，本地规划器可以组合最多三段线路。它比较预计耗时、每段运力、源地余量、中转仓容和剩余额度，并用近期同线送达耗时校正线路估算。派车前重新校验每段使用的设施和路径，保留原运单，直到实体装卸完成才结算。每一段按运输数量计入目标的 `cargoBudget`，所以 16 单位货物走两段会使用 32 单位调拨额度。

货物卸到中转点后，以预留库存占用该定居点的仓容。等下一段实际装货后才释放这部分仓容，期间当地生产和其他运单无法支用预留货物。后续线路失效时，可以等待条件变化或用这批预留物资改派。目标终止时，中转仓里的货物转为当地库存。

目标的 `freight` 字段显示当前运输方式、进度和货物状态。车队满仓等待时，运单会报告 `waiting_warehouse_capacity`。工地有材料且还没有施工时，恢复目标会报告 `waiting_workers`。
