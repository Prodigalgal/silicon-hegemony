# LLM 开关与本地规则运行时任务

## 状态

- 当前状态：已完成
- 创建日期：2026-06-02
- 优先级：P0
- 关联需求：`docs/requirements/2026-06-02-modern-worldbox-sandbox-and-ai-toggle.md`

## 背景

项目已经具备本地规则 `CommandIntent` planner，但开局配置仍以 LLM 服务为默认前提。为了满足“AI 功能可以关闭或开启，游戏没有 AI 也能正常运作”，需要把 LLM 作为可选战略层，而不是启动游戏的硬依赖。

## 目标

- AI 势力配置支持关闭 LLM 策略引擎。
- 关闭 LLM 时不要求 API Key、模型名或 Base URL。
- 运行时关闭 LLM 或 LLM 请求失败时，AI 势力走本地规则 `CommandIntent`。
- 存档和本地缓存保留 LLM 开关。

## 实施计划

1. 在 AI 配置归一化中加入 `llmEnabled` / `aiExecutionMode`。
2. 更新 Setup AI 服务页与审阅页，显示并保存 LLM / 本地规则模式。
3. 更新 `AIServiceController`，尊重 LLM 开关，并在 LLM 请求失败时提交本地规则 fallback。
4. 补充配置与 fallback reason 测试。
5. 运行相关测试、lint 和 build。

## 验收标准

- [x] 关闭 LLM 的 AI 势力可不填 API Key 进入游戏。
- [x] 关闭 LLM 后运行时直接提交本地规则 `commandIntents`。
- [x] LLM 请求失败时降级到本地规则，不让 AI 状态卡死。
- [x] 相关测试、lint、build 通过。

## 完成记录

- 2026-06-02 `normalizeAiConfig()` 新增 `llmEnabled` 与 `aiExecutionMode`，旧配置默认保持 LLM 开启，`local_rules` 会恢复为本地规则模式。
- `SetupScreen` AI 服务页新增 LLM 策略开关；关闭后模型、Base URL、API Key 和测试连接入口禁用，开始游戏校验跳过 LLM 必填项。
- `AIServiceController` 在 LLM 关闭、缺配置、缺 API Key 和 LLM 请求失败时统一提交本地规则 fallback decision。
- `llmService` 的本地导入补齐 `.js` 扩展名，保证 Node 测试环境能直接加载服务层。
- 验证通过：
  - `npm test -- tests/services/aiProviders.test.js tests/services/AIServiceController.test.js tests/game/localCommandPlanner.test.js`，12 项通过。
  - `npm test`，220 项通过。
  - `npm run lint`
  - `npm run build`
- 浏览器检查：
  - `http://127.0.0.1:5174/silicon-hegemony` 可正常加载主页面。
  - 当前浏览器会话停在外层开始界面，未进入 `SetupScreen` 完整交互 smoke；后续可补独立 Setup route/smoke。

## 风险

- 这不是“关闭 AI 势力”，而是关闭 LLM 策略层；AI 阵营仍由本地规则自动运行。
- 后续如果要完全冻结某个 AI 阵营，需要单独做 faction automation mode。
