# P8 UI 信息架构

- 状态：in-progress（民用子项）
- 2026-12-17 复核：原正文状态是 pending。已有部分界面，不等于跨端、中英文与关键流程验收完成。
- 创建日期：2026-06-06
- 优先级：P1
- 父任务：`tasks/in-progress/2026-06-06-grand-fusion-sandbox-strategy-parent.md`
- 关联需求：`docs/requirements/2026-06-06-grand-fusion-sandbox-strategy-requirements.md`

## 目标

把经济、科技、战略武器、外交、地图工具和 AI 开关整理成玩家能扫描、能操作、能理解后果的信息架构。UI 要服务现代战争指挥中心和像素风，不做营销页，不用说明性大段文字堆叠。

## 当前基础

- `Command Center` 已有指挥、图表、势力等基本 tab。
- 经济 summary、科技 summary、生产线 summary、战略打击和玩家投放已有第一版运行时数据。
- 当前 UI 仍偏功能堆叠：经济/科技/导弹状态分散，地图工具未成独立模式，AI 三层开关需要更明确入口。

2026-12-17 复核：现行已分设[资源台账](../../../silicon-hegemony-WebGL/src/components/hud/ResourceLedgerPanel.jsx)、[时代科研](../../../silicon-hegemony-WebGL/src/components/hud/EraResearchPanel.jsx)及[外交信息](../../../silicon-hegemony-WebGL/src/components/InfoPanel.jsx)，不要重新做基础面板；保留从全局状态到地块/城镇钻取、AI 设置入口统一以及跨视口的信息层级整理。

## 第一刀范围

- 信息层级：
  - 顶部状态条：回合/实时、AI 思考、本地规则、Ops/AP、警报数量。
  - 主 tab：全局、指挥、经济、科技、军事、外交/事件。
  - 地块详情：摘要优先，drilldown 展开资源、生产线、单位、设施、任务。
- 战略武器面板：
  - 发射平台数量
  - 可用 weapon type
  - 目标风险/拦截摘要
  - 最近战略事件
- AI 开关：
  - world autonomy
  - local planner
  - LLM strategy
  - 三者状态必须能在设置或全局面板中查看。

## 验收

- [ ] 新手 3 次点击内能找到经济、科技、战略武器状态。
- [ ] 关键面板移动端和桌面不溢出。
- [ ] 中英文文案齐全。
- [ ] 面板不新增长篇说明文本。
- [ ] 视觉风格符合像素风硬边框和现代战争 HUD。
- [ ] `npm run lint`
- [ ] `npm run build`
- [ ] 至少一个浏览器 smoke 或截图检查覆盖主面板。

## 建议写入范围

- `src/components/InfoPanel.jsx`
- `src/components/PlayerActionPanel.jsx`
- `src/components/GameView.jsx`
- `src/i18n/translations.js`
- `styles/globals.css`
- `tests/store/*selectors.test.js`

## 风险

- UI 容易先做“更多卡片”，但当前目标是可扫描的信息架构；避免 page section 变成嵌套卡片。
- 像素风不能牺牲密集数据可读性。
- 战略武器面板需要等 P5 的库存、防空和 V2 trajectory 数据更完整后再做深层交互。

## 2026-12-17 开启推进

站点摘要可点开所属城镇并返回设施，折叠库存不占初始视野。右抽屉显示世界自治、本地规则和外部策略三态并直达原设置；中文桌面与英文触屏通过真人可用的正常交互烟测。原其余信息、桌面与移动全流程以及非民用面板不以此标完成。

## 顺序验收 08：现行民生导航与无障碍

- 一个总览直达真实资源台账、科研、己方关系、自治设置，均两步；当前己方实际城镇三步可看实库存。未复制已有面板。
- 台账为原生开合按钮，也可读开合状态；修全局 Tab 和 Space 与控件焦点冲突，保留地图暂停，命令中心改 K。真实城镇详情支持 Esc 后焦点回地图。自治将外部许可和本地规则开关分开，不用它们推断外部服务已经运行。
- 中文 1440×900 桌面、英文 390×844 触屏生产真实回归、全仓 lint 与构建通过。这里的触屏是浏览器模拟；原非民用面板、实际其他终端及联调并未复核。见 [顺序验收 08](../../docs/reports/2026-12-17-ordered-11-task-closeout.md#08-p8-界面信息架构)。
