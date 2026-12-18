# 任务：默认 API 更新与实时地图性能诊断

关联需求：`docs/requirements/2026-05-04-default-api-and-performance-diagnosis.md`

## 状态

done

## 背景

用户要求更新默认 API，并反馈游戏长时间运行、拖动 3D 地球时明显卡顿。本轮先完成默认配置更新和原因分析，避免未经定位的大范围性能改动。

## 计划

1. 更新/确认默认 API key、Base URL、模型配置。
2. 排查默认 provider、proxy、AI 配置归一化逻辑。
3. 分析长时间运行 UI 卡顿：simulation tick、Redux state 替换、事件/日志增长、HUD 重渲染、AI 失败重试。
4. 分析 3D 地球拖动卡顿：pointer move、raycast/picking、hover state、overlay descriptor、Three.js 渲染对象生命周期。
5. 运行必要测试。
6. 回写根因分析、优先级和后续优化任务建议。

## 验收

- 默认 API 配置已更新，明文 key 不进入源码和文档。
- 长时间运行卡顿和拖动地球卡顿有清晰原因分析。
- 形成可推进的 P0/P1 优化项。

## 进度记录

- 2026-05-04：任务创建，开始排查默认 provider 和性能热点。
- 2026-05-04：已更新 `.env.local` 默认 API 配置；已完成长局 UI 卡顿与 3D 拖动卡顿代码级根因分析。

## 实现结果

- 默认 API key 已更新到本地 `.env.local`，文档和源码不记录明文 key。
- 默认 Base URL 与模型保持为 `https://ai.mnnu.eu.org/v1`、`gemma-4-26b-a4b-it`。
- 诊断出两条 P0 主线：
  - 长局卡顿：旧回合快照、全量 state clone/replace、operations/jobs 无上限增长、HUD 重复扫描排序。
  - 3D 拖动卡顿：rotation 通过 React context 高频更新，拖动与 React render/Three render 绑定，高 DPI/antialias/高精度边界增加交互成本。

## 验证记录

- `node --experimental-specifier-resolution=node --test tests/services/aiProviders.test.js tests/api/openaiProxy.test.js`：通过。
- `npm run playwright:smoke`：通过。

## 后续建议

- 新建 P0 性能优化任务，按“状态增长治理 -> 拖动渲染解耦 -> HUD 派生数据优化”的顺序推进。
