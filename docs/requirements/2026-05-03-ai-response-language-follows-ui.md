# AI 思考回复语言跟随界面语言

## 背景

用户新增需求：如果用户选择中文界面，AI 思考回复的自然语言内容需要使用中文；如果用户选择 EN 界面，AI 思考回复的自然语言内容需要使用英文。需要注意，operation schema、枚举、字段名、territoryId、factionId 等需要被系统解析的数据不参与本地化，必须保持稳定。

当前项目已经有中英双语 UI 与 AI prompt 系统，但 AI 输出自然语言是否跟随 UI 语言需要在 prompt 和回退策略中明确约束，避免观战面板出现界面语言和 AI reasoningSummary/事件摘要混杂的问题。

## 目标

- AI prompt 明确包含 `ResponseLanguage` 约束。
- 中文 UI 下，AI 的自然语言字段使用简体中文。
- EN UI 下，AI 的自然语言字段使用 English。
- 结构化字段保持稳定英文/枚举，不做翻译：
  - operation type
  - proposal 字段名
  - factionId / territoryId
  - schema key
  - machine-readable status/reason code
- 本地保底 AI proposal 的自然语言摘要也跟随 UI 语言。

## 范围

- `PromptGenerator` / realtime prompt 分层输入。
- `AIServiceController` 或 AI 调度入口传入当前 UI language。
- 本地 fallback proposal / failure summary。
- 单元测试覆盖中英文 prompt 约束。

## 非目标

- 本轮不翻译所有旧历史日志。
- 本轮不翻译 schema key 和 operation 枚举。
- 本轮不实现 AI 返回内容的自动机器翻译。

## 风险

- 如果把 schema/枚举翻译了，AdmissionController 会无法解析。
- 如果只靠 UI 翻译不改 prompt，LLM 仍可能按默认英文回复。
- 如果本地 fallback 不处理语言，缺少 API key 时仍会出现语言混杂。

## 验收标准

- 中文 UI prompt 包含“自然语言字段使用简体中文”的约束。
- EN UI prompt 包含“natural-language fields in English”的约束。
- prompt 同时明确 schema keys/enums 不翻译。
- 本地 fallback reasoningSummary/operation objective 能随语言切换。
- `npm run lint`、相关测试、`npm run build` 通过。

## 实现结果

- `GameProviderContent` 将当前 UI `language` 同步给 `AIServiceController`。
- `PromptGenerator` 新增 `ResponseLanguage` 分层上下文，并让 `OutputContract` 按 `zh/en` 明确自然语言字段的输出语言。
- Prompt 顶层指令明确：自然语言字段跟随 UI 语言，JSON key、`ACTION_TYPES`、enum、ID、status 和数值字段不翻译。
- 新增 `src/services/aiFallbackDecision.js`，把本地保底 proposal 的 `reason`、`memoryPatch` 和 `reasoningSummary` 相关文案统一按语言生成。
- `AIServiceController` 在无 AI 配置或无 API Key 时，也会提交与 UI 语言一致的本地 fallback proposal。

## 验证记录

- `npm test -- tests/game/promptGenerator.test.js tests/services/AIServiceController.test.js`：通过。
- `npm run lint`：通过。
- `npm test`：通过。
- `npm run build`：通过。
- `npm run playwright:smoke`：通过。

## 遗留事项

- 本轮只约束新生成的 AI 自然语言内容，不追溯翻译历史 `worldEvents`、旧 log 或已存在的 decision record。
- 后续如果增加新的 AI 自然语言字段，需要同步加入 `ResponseLanguage.naturalLanguageFields` 和测试。
