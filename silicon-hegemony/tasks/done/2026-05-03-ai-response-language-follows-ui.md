# AI 思考回复语言跟随界面语言

## 状态

- 当前状态：已完成，已归档
- 创建日期：2026-05-03
- 优先级：P1
- 关联需求：`docs/requirements/2026-05-03-ai-response-language-follows-ui.md`

## 背景

界面语言应约束 AI 思考回复的自然语言内容。系统解析字段保持英文和稳定枚举。

## 待办清单

- [x] 创建本地需求文档。
- [x] 定位当前 UI language 状态和 AI prompt 调用链。
- [x] 将语言偏好传入 prompt 生成器。
- [x] Prompt 增加自然语言输出语言约束。
- [x] 本地 fallback 自然语言摘要跟随语言。
- [x] 补充中英文测试。
- [x] 运行 lint/test/build 验证。
- [x] 回写需求、任务和 progress，并迁移到 done。

## 验收标准

- 中文界面下 AI 自然语言回复被要求为简体中文。
- EN 界面下 AI 自然语言回复被要求为英文。
- operation schema 和可解析枚举不被翻译。
- 验证命令通过。

## 实现记录

- `src/context/GameProvider.jsx` 同步 UI language 到 `AIServiceController`。
- `src/game/promptGenerator.js` 新增 `ResponseLanguage` 和按语言切换的 `OutputContract`。
- `src/services/aiFallbackDecision.js` 承载本地 fallback 的中英文自然语言文案。
- `src/services/AIServiceController.js` 使用当前语言生成 prompt 和 fallback decision。
- `tests/game/promptGenerator.test.js` 覆盖中英文 prompt 语言约束。
- `tests/services/AIServiceController.test.js` 覆盖中英文 fallback proposal。

## 验证记录

- `npm test -- tests/game/promptGenerator.test.js tests/services/AIServiceController.test.js`：通过。
- `npm run lint`：通过。
- `npm test`：通过。
- `npm run build`：通过。
- `npm run playwright:smoke`：通过。
