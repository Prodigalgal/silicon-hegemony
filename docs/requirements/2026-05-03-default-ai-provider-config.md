# 默认 AI 请求配置需求

## 状态

- 当前状态：已完成
- 创建日期：2026-05-03
- 关联任务：`tasks/in-progress/2026-05-03-default-ai-provider-config.md`

## 背景

用户提供了一个 OpenAI-compatible 网关地址、API Key 和默认模型，希望本地 AI 决策请求默认使用这套配置，减少每次新建模拟都需要手动填写 AI 服务参数的问题。

## 目标

- 默认 Base URL 使用用户提供的 OpenAI-compatible `/v1` 地址。
- 默认模型使用用户指定模型。
- 默认 API Key 作为本地服务端环境凭据使用，不写入源码和需求正文。
- 新建 AI faction 时默认具备可用 LLM 配置，不再因为空 key 走本地 fallback。
- 测试连接和实际 AI 决策都能走同一套代理路径。

## 安全策略

- 明文 key 只写入 `.env.local`，该文件已被 `.gitignore` 的 `*.local` 规则忽略。
- 源码中只保存默认 URL、模型名和服务端凭据 sentinel。
- 浏览器端不暴露明文 key，只把 sentinel 传给本地 Next API proxy。
- Next API proxy 收到 sentinel 后从 `process.env.SILICON_HEGEMONY_DEFAULT_AI_API_KEY` 读取真实 key。

## 范围

- `src/services/aiProviders.js`
- `pages/api/llm/openai.js`
- `.env.local`
- 相关单元测试

## 非目标

- 不把 key 写进 git 可跟踪源码。
- 不引入多 provider UI。
- 不改变 AI prompt schema。
- 不改变实时制调度逻辑。

## 验收标准

- `normalizeAiConfig({})` 默认返回指定模型、指定 baseUrl 和服务端凭据 sentinel。
- OpenAI proxy 能把 sentinel 解析为服务端默认 key。
- 缺少服务端默认 key 时 proxy 能返回明确错误。
- `npm run lint`、`npm test`、`npm run build` 通过。

## 实现结果

- 默认 OpenAI-compatible provider 已使用用户指定模型与 `/v1` 地址。
- 默认 credential 使用服务端 sentinel，不在源码中保存明文 key。
- API proxy 已支持 sentinel 到 `SILICON_HEGEMONY_DEFAULT_AI_API_KEY` 的解析。
- `.env.local` 已保存本地默认 key，且该文件被 git 忽略。
- 新建 AI faction 默认不会因为 key 为空进入本地 fallback。

## 验证记录

- `npm run lint`：通过。
- `npm test`：通过，57 个测试通过。
- `npm run build`：通过。
- `npm run playwright:smoke`：通过。
- 本地 proxy 使用 sentinel 发起最小请求，已收到模型响应。

## 后续建议

- 将 AI 服务配置页里的 sentinel 密码框优化为“使用本地默认凭据”的只读状态提示。
