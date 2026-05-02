# 开局国家 / 行政区块选择任务

## 状态

- 当前状态：已完成
- 创建日期：2026-05-02
- 优先级：P1
- 关联需求：`docs/requirements/2026-05-02-start-location-selection.md`

## 任务目标

1. 在 setup 流程中增加开局范围与选择方式。
2. 把开局选择保存到本地配置，并传给 `startGame`。
3. 在 simulation 初始化中执行玩家国家开局或行政区块开局。
4. 用测试闭环关键规则，避免后续玩法改动时回归。

## 详细规划

### 阶段 A：文档与任务

- 创建本地需求文档。
- 创建本地任务文件。
- 明确国家开局和行政区块开局的 ownership 语义。

### 阶段 B：目录 helper

- 增加国家列表 helper。
- 增加按国家查询行政区块 helper。
- 增加 setup 使用的行政区块选项 helper。
- helper 保持纯读取，不改变 territory catalog。

### 阶段 C：setup UI 与配置保存

- 增加 `startLocationConfig` state。
- 兼容旧 localStorage 中只保存 `factionsConfig` 的格式。
- 新 localStorage 保存 `{ factionsConfig, startLocationConfig }`。
- 全局设定步骤展示开局范围、选择方式和目标下拉框。
- 审阅步骤展示开局配置摘要。

### 阶段 D：simulation 初始化

- `createInitialGameState` 接收 `startLocationConfig`。
- 找到首个人类势力，作为玩家开局目标。
- 国家开局让玩家拥有该国家全部行政区块，并选择一个首都。
- 行政区块开局让玩家拥有单个行政区块，并设为首都。
- AI 从剩余可用行政区块中随机建都。

### 阶段 E：验证与回写

- 补充 `mapUtils` 和 `createInitialGameState` 单元测试。
- 运行 `npm run test`。
- 运行 `npm run lint`。
- 运行 `npm run build`。
- 回写需求文档与任务文件。

## 待办清单

- [x] 创建需求文档。
- [x] 创建任务文件。
- [x] 增加地图目录选项 helper。
- [x] 增加 setup UI 与本地保存兼容。
- [x] 修改游戏初始化规则。
- [x] 增加单元测试。
- [x] 运行验证命令。
- [x] 回写实现结果、验证情况和遗留问题。

## 验收标准

- setup 可以选择开局范围和选择方式。
- 指定模式下可以选择国家或行政区块。
- 国家开局拥有完整国家行政区块。
- 行政区块开局只拥有一个行政区块。
- AI 首都不会落在玩家已占领区块。
- 旧本地配置格式兼容。

## 实现记录

- `SetupScreen` 已新增玩家开局配置：
  - 开局范围：国家 / 行政区块。
  - 选择方式：随机 / 指定。
  - 指定国家 / 指定行政区块下拉选择。
  - 审阅页显示开局摘要。
- `localStorage` 保存格式已升级为 `{ factionsConfig, startLocationConfig }`，并兼容旧的纯势力配置对象。
- `gameSlice.startGame` 已向 `createInitialGameState` 传入 `startLocationConfig`。
- `createInitialGameState` 已实现：
  - 国家开局：玩家拥有目标国家全部行政区块，并自动选最高战略价值区块为首都。
  - 行政区块开局：玩家拥有目标行政区块，并设为首都。
  - AI 首都从玩家未占领区块中分配。
- `mapUtils` 已新增国家和行政区块选项 helper。
- 测试 mock catalog 已补充 `countryName` 和 `regionName`。
- 已补充 `mapUtils` 和 `createInitialGameState` 单元测试。

## 验证情况

- `npm run test`：通过，25 个测试全部通过。
- `npm run lint`：通过。
- `npm run build`：通过。
- `npm run playwright:smoke`：通过。
- 临时 Playwright 指定国家 setup 流程：通过。

## 遗留问题

- 后续可增加国家强度评分与难度提示。
- 后续可扩展为每个玩家 / 每个势力单独选择开局位置。
