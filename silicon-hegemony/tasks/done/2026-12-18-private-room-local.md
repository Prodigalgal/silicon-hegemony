# 民用私有房间本机双端验收

- 归档日期 2026-12-18
- 状态 已完成本机协议阶段
- 原任务 [审计后整改 S1](../in-progress/2026-12-17-post-audit-remediation-plan.md)、[科研建筑 F5](../in-progress/2026-12-17-research-building-prerequisites-plan.md)及[战场恢复私有台账](../in-progress/2026-12-17-battlefield-human-cost-plan.md)

两个真实 WebSocket 客户端通过本机隔离 Spring Boot 私有房提交生产调度，Core 主机完成权威处理，来宾实际收到增量。主机离开后由另一端接管，原主机重连后能观察到停复产，私有照护账未进入房间广播。另有科研前置等待的本机快照、增量与恢复回归。见[房间复验记录](../../docs/reports/2026-12-18-civic-post-merge-acceptance.md#已修与可重做的验收)及[科研接管回归](../../../silicon-hegemony-core/tests/game/civicPrerequisiteHandover.test.js)。

跨物理设备的房间、联网接管后私账可见性、权限撤回和真机输入进入[民用双端与真机联调](../backlog/2026-12-18-civic-network-device-acceptance.md)。外部端点另见[AI 与 MCP 联调](../backlog/2026-12-18-ai-endpoint-mcp-integration-acceptance.md)。
