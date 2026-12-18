# 默认 AI 请求配置任务

## 状态

- 当前状态：已完成
- 创建日期：2026-05-03
- 优先级：P0
- 关联需求：`docs/requirements/2026-05-03-default-ai-provider-config.md`

## 目标

将用户提供的 OpenAI-compatible 地址和模型作为新建 AI faction 的默认请求配置，并通过本地服务端环境变量注入默认 key，避免在源码和文档中保存明文凭据。

## 待办清单

- [x] 创建本地需求文档。
- [x] 创建本地任务。
- [x] 设置 provider 默认 URL 和模型。
- [x] 新增服务端默认凭据 sentinel。
- [x] API proxy 支持 sentinel -> `.env.local` key。
- [x] 写入 `.env.local` 本地默认 key。
- [x] 补充单元测试。
- [x] 运行验证。
- [x] 回写结果并迁移到 done。

## 风险

- 如果把 key 写进源码，会导致凭据泄露。
- 如果只改 UI 默认值，不改 API proxy，浏览器端仍可能需要明文 key。
- Next dev server 读取 `.env.local` 后可能需要重启才能生效。

## 验收标准

- 新建 AI faction 默认模型为用户指定模型。
- 默认 Base URL 为用户指定 `/v1` 地址。
- 默认 key 不出现在源码和任务文档正文中。
- AIServiceController 不再因默认配置缺 key 直接 fallback。
- 测试通过。

## 实现结果

- `aiProviders` 默认模型已切换为 `gemma-4-26b-a4b-it`。
- `aiProviders` 默认 Base URL 已切换为用户提供的 OpenAI-compatible `/v1` 地址。
- 新增服务端默认凭据 sentinel：浏览器端只持有占位符，不持有明文 key。
- Next API proxy 会将 sentinel 解析为 `.env.local` 中的 `SILICON_HEGEMONY_DEFAULT_AI_API_KEY`。
- `.env.local` 已写入本地默认 key；该文件被 `.gitignore` 忽略。
- 新建 AI faction 默认会带出模型、URL 和服务端凭据占位符。

## 验证记录

- `npm run lint`：通过。
- `npm test`：通过，57 个测试通过。
- `npm run build`：通过，并识别 `.env.local`。
- `npm run playwright:smoke`：通过。
- 浏览器检查：清除旧本地配置后进入 AI 服务步骤，默认模型和默认 URL 正确显示。
- 本地 proxy 最小连通性请求：成功收到模型响应，确认 sentinel 到 `.env.local` 的链路可用。

## 遗留事项

- 当前密码框展示的是服务端凭据占位符，实际 key 不暴露；后续可进一步优化为只读提示 chip，避免用户误以为这是实际 key。
