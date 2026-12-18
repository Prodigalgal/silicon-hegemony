# 任务：丰富地图区块 Hover 情报面板

关联需求：`docs/requirements/2026-05-04-rich-territory-hover-intel.md`

## 状态

done

## 背景

用户反馈当前区块 hover 信息太简陋，甚至看不到地堡/防御工事数量。需要补成能支撑看海模式判断的战术情报 HUD。

## 计划

1. 排查当前 hover tooltip/popover 数据来源和渲染组件。
2. 梳理 territory 字段，兼容读取防御工事、工厂、补给、赛博节点、驻军、满意度等信息。
3. 改造 hover 面板 UI，按军事、工业补给、经济社会、赛博内政分组。
4. 补充 I18N 文案。
5. 补测试或 Playwright hover 验证。
6. 跑 lint/test/build/browser 验证。
7. 回写需求和任务并迁移到 done。

## 验收

- Hover 能看到地堡/防御工事数量。
- Hover 能看到工厂、补给、驻军、满意度、赛博节点等关键字段。
- 信息分组清晰，不遮挡主地图。
- 自动化验证通过。

## 进度记录

- 2026-05-04：任务创建，准备排查 hover 面板实现。
- 2026-05-04：完成 `GameMap` hover 面板重构，按军事、工业与补给、经济与社会、赛博与内政分组展示区块情报。
- 2026-05-04：补齐地堡/防御工事、军工厂、民用工厂、补给仓、服务器节点、宣传塔、游说疲劳等关键字段。
- 2026-05-04：补齐中英文 I18N 文案和地形名称翻译。
- 2026-05-04：修复 hover 事件只挂透明底面的稳定性问题，区块填充层也绑定 `onPointerMove`。
- 2026-05-04：`playwright:map` 增加 hover 战术情报检查。

## 实现结果

- `src/components/GameMap.jsx`：rich hover HUD，字段缺失时使用安全默认值。
- `src/components/GpuGlobeMap.jsx`：fill mesh 接入 hover picking，提高真实区块悬停稳定性。
- `src/i18n/translations.js`：补充 hover 情报和地形 I18N。
- `scripts/playwright-map-visual-smoke.mjs`：新增 hover 面板字段验证。

## 验证结果

- `npm run lint` 通过。
- `npm test` 通过，91 个测试通过。
- `npm run build` 通过。
- `npm run playwright:map` 通过。

## 后续建议

- 后续实现战争迷雾后，hover 内容需要按玩家视角和间谍情报置信度裁剪。
