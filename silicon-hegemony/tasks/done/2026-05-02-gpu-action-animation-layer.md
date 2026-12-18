# GPU 行动动画层任务

## 状态

- 当前状态：已完成
- 创建日期：2026-05-02
- 启动日期：2026-05-02
- 完成日期：2026-05-02
- 优先级：P1
- 关联需求：`docs/requirements/2026-05-02-gpu-gameplay-visual-ux-roadmap.md`

## 目标

将游戏行动事件从 `animationQueue` 映射到 GPU globe 上的可见动画层，使攻击、移动、补给、建设、赛博和外交行动具有明确的地图反馈。

## 初步方案

- 定义地图动画事件 schema：`id`、`type`、`fromTerritoryId`、`targetTerritoryId`、`factionId`、`startedAt`、`durationMs`。
- 在 `GpuGlobeMap` 中新增 `ActionAnimationLayer`。
- 线类动画使用球面 polyline / great-circle。
- 点类动画使用 shader point / sprite atlas。
- 动画结束后派发 `animationCompleted`，保持回合推进逻辑稳定。

## 本轮详细规划

### 阶段 A：事件盘点与 schema 收敛

- 以现有 `animationQueue` payload 为源，不改变游戏规则结算。
- 支持以下第一批事件：
  - `ATTACK`：从 `from` 到 `to`，红色/势力色行动弧线 + 目标冲击脉冲。
  - `MOVE`：从 `from` 到 `to`，势力色行动弧线 + 末端到达脉冲。
  - `MOVE_SUPPLY`：从 `from` 到 `to`，青蓝补给弧线 + 末端到达脉冲。
  - 通用 `target` 行动：在目标 territory 上显示短促脉冲。
- 暂不引入图片素材，所有视觉通过 Three shader/material 或 CSS/代码绘制完成。

### 阶段 B：数据转换层

- 在 `src/three/globeGameplayLayers.js` 中新增 `buildActionAnimationDescriptors`。
- 输入 `animationQueue`、`territories`、`factions`、`territoryCatalog`，输出稳定排序的 descriptor。
- descriptor 至少包含：
  - `id`
  - `type`
  - `factionId`
  - `fromTerritoryId`
  - `targetTerritoryId`
  - `fromPosition`
  - `targetPosition`
  - `color`
  - `durationMs`
  - `kind`
- 遇到缺少 territory 定义或经纬度无效时跳过，避免渲染层异常。

### 阶段 C：GPU 渲染层

- 在 `GpuGlobeMap` 中新增 `ActionAnimationLayer`。
- 路径事件使用球面插值生成轻量 line geometry，使用 draw range 表达流动进度。
- 目标事件使用 shader point badge/pulse，固定像素或轻量透明点，不参与 raycast。
- 每帧只在有行动动画时 `invalidate`，空队列不触发持续渲染。

### 阶段 D：动画完成与流程闭环

- 动画开始后本地记录 `startedAt`，到达 `durationMs` 后 dispatch `animationCompleted(key)`。
- 同一 key 只完成一次，避免重复 dispatch。
- 保持动画层是表现层，不修改 `game.game` 规则状态。
- 浏览器验证时发现 `PlayerActionPanel` 的 `stagedActions` 会在势力切换后残留；该问题会让下一势力误带上一回合计划，纳入本任务一并修复。

### 阶段 E：验证

- 补充 `globeGameplayLayers` 单元测试：
  - path descriptor 生成。
  - target pulse descriptor 生成。
  - 无效 territory 跳过。
  - 默认颜色和稳定排序。
- 自动化验证：
  - `npm run test`
  - `npm run lint`
  - `npm run build`
  - `npm run playwright:smoke`
  - `npm run playwright:map`
- 浏览器复查地图动画不会遮挡核心地图，不影响 hover/click。

## 待办清单

- [x] 迁移任务到 `tasks/in-progress/`。
- [x] 盘点现有 `animationQueue` payload。
- [x] 定义动画事件 schema。
- [x] 实现 territory id 到球面点/路径的转换。
- [x] 接入移动/攻击两类动画。
- [x] 连接 Redux `animationCompleted`。
- [x] 势力切换后清理行动面板本地计划状态。
- [x] 补充测试和 Playwright 验证。

## 实现记录

- 新增 `buildActionAnimationDescriptors`：
  - 将 `animationQueue` 转换为 GPU 行动 descriptor。
  - 支持 `ATTACK`、`MOVE`、`MOVE_SUPPLY` 的球面路径。
  - 支持带 `target` 的通用目标脉冲。
  - 对缺少 territory 或经纬度无效的事件自动跳过。
- 在 `GpuGlobeMap` 中新增 `ActionAnimationLayer`：
  - 路径使用 great-circle line geometry 和 draw range 展开。
  - 目标点使用 shader pulse point。
  - 图层 `raycast={() => null}`，不干扰地图 hover/click。
  - 仅有动画时通过 `useFrame` 推进并 `invalidate`。
- 动画结束后 dispatch `animationCompleted(queueKey)`，回合流程可继续进入下一个势力。
- 扩展 `GameEngine._queueAnimation`：
  - 将 `RECRUIT_GENERAL`、`MOVE_GENERAL`、`CYBER_ATTACK_BLACKOUT`、`CYBER_ATTACK_DEEPFAKE` 等有明确目标区块的行动纳入目标脉冲。
- 修复 `PlayerActionPanel`：
  - 在 `activeFactionId` 或 `turn.number` 变化时清理 `stagedActions` 和当前参数。
  - 避免下一势力继承上一势力未清理的本地行动计划。
- 新增 `npm run playwright:action`：
  - 自动选择多行政区国家开局。
  - 添加真实 `MOVE` 行动。
  - 验证动画结束后进入 Faction 2。
  - 验证势力切换后行动计划不残留。

## 验收标准

- 至少移动和攻击有 GPU 地图动画。
- 动画不影响 hover/click。
- 动画结束后回合推进不被阻塞。

## 验证情况

- `npm run test`：通过，48 个测试全部通过。
- `npm run lint`：通过。
- `npm run build`：通过。
- `npm run playwright:smoke`：通过，`Canvas count: 1`。
- `npm run playwright:map`：通过，`Canvas=1440x900, zoom=93->99/99/100, brightRatio=0.6291, chromaRatio=0.4419, dragDiff=0.0609`。
- `npm run playwright:action`：通过，`Country=United Kingdom (231), canvas=1`。
- 浏览器截图复查：
  - MOVE 行动完成后进入 Faction 2。
  - 地图上可见目标脉冲/行动反馈。
  - 右侧行动计划已清空，不再残留 Faction 1 的 MOVE 计划。

## 遗留事项

- 后续可以继续为 `ATTACK`、`MOVE_SUPPLY`、赛博行动增加更具差异化的 shader 表现。
- `CYBER_ATTACK_HEIST` 目前是目标势力型行动，没有明确 territory anchor；后续需要设计“势力首都/最高级节点”作为默认锚点。
