# AI 国家领土分配完整性修复任务

## 关联需求

- `docs/requirements/2026-05-05-ai-country-territory-allocation.md`

## 状态

- 已完成

## 任务清单

- [x] 定位 `createInitialGameState` 与 setup 配置中 AI 起始领土分配逻辑。
- [x] 复现“AI 国家只拿到一块区域”的路径。
- [x] 修复 AI 国家分配逻辑，确保国家级分配拿完整行政区块。
- [x] 增加或更新回归测试。
- [x] 运行验证并回写需求/任务文件。

## 验收

- AI 被分配国家时不会只拿代表行政区块。
- 不破坏明确行政区块开局与国家聚焦地图显示范围语义。
- `npm run lint`、相关测试、`npm test`、`npm run build` 通过。

## 实现结果

- `src/game/utils.js`：
  - 新增 AI 起点国家展开逻辑。
  - 当 `startScope=COUNTRY` 时，AI 从选中的种子行政区块扩展到所属国家的所有未占领行政区块。
  - 分配完整国家后重新选择该 AI 的最佳首都。
  - 仍从各个可用池中移除已占领行政区块，避免多个势力重复占领。
- `tests/game/utils.test.js`：
  - 新增“国家开局会让未指定 AI 按国家分配完整行政区块”回归测试。
  - 修复前该测试失败，实际只拿到 `Echo`；修复后 AI 拥有 `Echo/Foxtrot/Golf`。

## 验证记录

- `node --experimental-specifier-resolution=node --test tests\game\utils.test.js`：通过。
- `npm run lint`：通过。
- `npm test`：通过，150 项测试通过。
- `npm run build`：通过。

## 补充验证：多 AI 同国种子冲突

- 已确认当前实现为逐个 AI 串行分配。
- 一个 AI 领取完整国家后，会把该国家全部已领取行政区块从 preferred/connected/all 候选池移除。
- 已补充 `国家开局不会让多个 AI 拆分同一个国家` 回归测试，锁住多个 AI 不会从同一国家的不同种子区块各自领取部分领土。

## 规则收紧：国家级分配从首都种子开始

- 已将国家级 AI 分配从“任意行政区块 seed 后聚合国家”改为“候选国家首都 seed 后聚合国家”。
- 当前目录没有真实首都字段，首都 seed 使用现有 `chooseCapitalTerritoryId` 战略评分选出。
- 回归测试已断言 `Country Four` 分配给 AI 时首都是 `Foxtrot`，且第二个 AI 不能再拆分同国剩余区块。

## 规则收紧：国家级开局只能使用全球视角

- 状态：done（原阶段完成）
- 2026-12-17 复核：正文已标完成，10 项清单已勾选，最终回归和构建已有记录。
- 待办：
  - [x] `normalizeStartLocationConfig` 在 `startScope=COUNTRY` 时强制 `mapScope=WORLD`。
  - [x] Setup UI 在国家级开局时禁用/隐藏国家聚焦地图选择。
  - [x] 更新原有国家地图相关测试，避免继续允许 `COUNTRY + COUNTRY map`。
  - [x] 增加行政区块级全球视角可充分随机的回归测试。
  - [x] 重新运行 lint/test/build。

## 实现结果：国家级开局全球视角约束

- `src/game/utils.js`：
  - `startScope=COUNTRY` 强制归一为 `mapScope=WORLD`。
  - 全球视角会清空 `mapCountryName`，避免旧缓存残留影响随机池。
- `src/components/SetupScreen.jsx`：
  - 国家级开局时禁用地图显示范围选择，UI 只能保持全球地图。
- `tests/game/utils.test.js`：
  - 新增国家级开局强制全球地图测试。
  - 新增行政区块级全球视角随机不受旧 `mapCountryName` 限制测试。
  - 更新国家级 AI 分配测试，不再依赖被禁止的国家聚焦视角。
- `tests/game/realtimeSimulationEngine.test.js`：
  - 更新实时首 tick 胜利回归，分别覆盖国家级强制全球地图和行政区块级国家聚焦地图。

## 最终验证记录

- `node --experimental-specifier-resolution=node --test tests\game\utils.test.js`：通过。
- `node --experimental-specifier-resolution=node --test tests\game\realtimeSimulationEngine.test.js tests\game\utils.test.js`：通过。
- `npm run lint`：通过。
- `npm test`：通过，153 项测试通过。
- `npm run build`：通过。

## 后续建议

- 若要更精细地控制 AI 开局，后续可在 setup 增加每个 AI 的起点指定能力；本轮自动分配规则已经为该扩展保留了清晰边界。
