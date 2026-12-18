# 删除百科功能

## 背景

用户要求删除游戏中的百科功能。当前右侧 `COMMAND CENTER` 面板存在“百科/Encyclopedia”入口，属于观战 UI 的附加信息页。项目当前核心方向是实时制 AI 看海沙盘，右侧面板应优先服务观战状态、事件、势力和图表信息，百科功能暂时移除以降低 UI 噪声和维护面。

## 目标

- 删除所有可见的百科入口。
- 移除百科 tab 对应的 UI 渲染分支。
- 清理百科相关 i18n 文案，避免后续误用。
- 保持右侧面板其他 tab、观战信息和地图交互不回归。

## 非目标

- 本轮不重做右侧面板布局。
- 本轮不删除游戏规则常量或底层说明数据，除非它们只服务百科 UI。
- 本轮不新增替代教程或帮助系统。

## 风险

- 如果只删 tab label 不删状态分支，可能留下不可达死代码。
- 如果默认 tab 或切换逻辑引用被删除的 tab，可能导致面板空白。
- i18n 中英双语需要同时清理或同步替换。

## 验收标准

- 页面不显示“百科”或 “Encyclopedia” tab。
- `InfoPanel` 不再渲染百科内容。
- `npm run lint`、相关测试、`npm run build`、`npm run playwright:smoke` 通过。

## 实现结果

- `InfoPanel` 删除第四个 disabled 百科 tab。
- `InfoPanel` 删除百科 placeholder `TabPanel`，不再保留不可达 UI 分支。
- `translations.js` 删除中英文百科 tab 和 placeholder 文案：
  - `info.tabs.codex`
  - `info.codexPlaceholder`
- `playwright-smoke.mjs` 增加百科不可见断言：
  - 开局后不允许出现“百科 / Codex / Encyclopedia”。
  - 切换英文后也不允许出现“百科 / Codex / Encyclopedia”。

## 验证结果

- 全仓搜索确认功能残留只剩 smoke 断言关键词和 `.codex` 截图目录名，不是百科功能入口。
- `npm run lint` 通过。
- `npm test` 通过，82 个测试全部通过。
- `npm run build` 通过。
- 首次 `npm run playwright:smoke` 因构建后旧 dev server 返回 500 超时；重启 5174 dev server 后通过。
- 补充英文切换后百科不可见断言后，`npm run lint` 和 `npm run playwright:smoke` 再次通过。

## 遗留与后续建议

- 当前只删除可见百科功能和对应 UI 文案；没有引入替代帮助系统。
- 后续若需要教程/机制说明，建议单独设计为观战模式的轻量 tooltip 或外部文档入口，而不是恢复右侧常驻百科 tab。
