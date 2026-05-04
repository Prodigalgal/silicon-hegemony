# 删除百科功能

## 状态

- 当前状态：已完成
- 创建日期：2026-05-03
- 完成日期：2026-05-03
- 优先级：P1
- 关联需求：`docs/requirements/2026-05-03-remove-encyclopedia-feature.md`

## 背景

右侧 `COMMAND CENTER` 当前含有百科入口。用户要求删除百科功能，需要同步移除 UI、状态分支和文案，避免留下不可达代码。

## 待办清单

- [x] 创建本地需求文档。
- [x] 定位百科 UI、状态和 i18n 引用。
- [x] 删除百科 tab 和内容渲染。
- [x] 清理百科相关翻译和测试断言。
- [x] 运行 lint/test/build/Playwright 验证。
- [x] 回写需求、任务和 progress，并迁移到 done。

## 验收标准

- 游戏页面不再显示百科入口。
- 右侧面板默认和切换状态正常。
- 验证命令通过。

## 实现结果

- 删除 `InfoPanel` 的百科 tab 和 placeholder panel。
- 删除中英文 `info.tabs.codex`、`info.codexPlaceholder`。
- `playwright-smoke` 增加中英文状态下百科不可见断言。

## 验证结果

- `npm run lint` 通过。
- `npm test` 通过，82 个测试全部通过。
- `npm run build` 通过。
- 重启 5174 dev server 后 `npm run playwright:smoke` 通过。

## 遗留问题

- 无。
