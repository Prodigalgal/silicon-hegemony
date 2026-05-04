# 国家聚焦地图开局分配规则审视

## 背景

上一轮已修复 `mapScope=COUNTRY` 误裁剪游戏世界导致一号玩家开局胜利的问题。但用户进一步指出：如果玩家选择“以行政区块开局”，并且地图显示选择“国家聚焦地图”，那么在玩家没有为 AI 指定行政区块时，AI 的初始行政区块应从该国家范围内抽取，而不是随机散落到全球。

这说明开局系统至少有三层语义需要继续拆清：

- 游戏世界范围：完整世界，用于胜利判定、全局模拟和长期沙盘。
- 地图显示范围：当前镜头和 GPU scoped 渲染范围。
- 初始首都分配池：玩家和 AI 开局落点的候选范围。

## 目标

- 当 `mapScope=COUNTRY` 时，未指定起点的 AI 首都优先从 `mapDisplayTerritoryIds` 对应国家内抽取。
- 当玩家以行政区块开局且国家聚焦地图跟随玩家国家时，AI 首都优先从玩家所在国家的其他行政区块抽取。
- 当玩家以行政区块开局且指定了显示国家时：
  - 玩家显式指定行政区块时，玩家仍按指定行政区块开局。
  - 玩家随机行政区块时，玩家也优先从显示国家内抽取。
  - 未指定起点的 AI 优先从显示国家内抽取。
- 如果国家内剩余行政区块不足以容纳所有 AI，剩余 AI 再 fallback 到全局未占领领土，避免空首都或开局直接结束。
- 不把初始首都分配池误用于裁剪 `state.territories` 或胜利判定。

## 范围

- 调整 `createInitialGameState` 的 AI random capital 分配顺序。
- 保持 `state.territories` 为完整世界集合。
- 保持 `mapDisplayTerritoryIds` 只表达地图显示范围。
- 补充单元测试覆盖国家聚焦地图下的 AI 起点池。
- 必要时更新 Playwright map smoke 的文本状态输出，便于验证。

## 非目标

- 本轮不新增完整 AI 起点指定 UI。
- 本轮不实现每个 AI 的独立国家/行政区块选择。
- 本轮不改变胜利规则。
- 本轮不重新设计国家地图是否代表局部战役模式。

## 风险

- 小国家或单行政区国家无法容纳多势力；必须 fallback 到全局，不能让 AI 没有首都。
- 指定显示国家和玩家指定行政区块可能不一致；需要明确它们互不改写。
- 如果未来增加 AI 指定起点，需要把“指定优先，未指定才使用显示国家池”写入规则。

## 验收标准

- 行政区块开局 + 国家聚焦地图：未指定起点的 AI 优先出生在该国家内剩余行政区块。
- 指定显示国家 + 玩家行政区块开局：玩家起点不被改写，AI 优先出生在显示国家内。
- 国家内可用行政区块不足时，剩余 AI fallback 到全局未占领领土。
- `state.territories` 仍保持完整世界集合。
- 自动化验证通过：`npm run test`、`npm run lint`、`npm run build`、`npm run playwright:map`。

## 实施方案

`mapScope=COUNTRY` 不再参与世界裁剪和胜利判定，但会为“未指定起点的 AI”提供一个首都分配优先池：

1. 玩家起点先按 `startScope` 与 `selectionMode` 正常解析。
2. 如果玩家起点是随机国家/随机行政区块，并且已显式选择 `mapCountryName`，玩家随机池优先使用显示国家。
3. `startView` 与 `mapDisplayTerritoryIds` 决定当前国家聚焦地图显示范围。
4. 当 `mapDisplayTerritoryIds` 是完整世界的真子集时，未指定 AI 的 random capital 优先从该集合抽取。
5. 如果该集合已被玩家占满或容量不足，再回退到全局未占领领土。
6. 任何情况下都不修改 `state.territories` 的完整世界集合。

## 当前实现结果

- 已在 `createInitialGameState` 中加入国家聚焦地图下的 AI 首都优先池。
- 已覆盖三类测试：
  - 行政区块开局 + 国家聚焦地图，AI 优先出生在同一国家剩余行政区块。
  - 随机行政区块开局 + 指定国家聚焦地图，玩家和未指定 AI 都优先出生在显示国家。
  - 指定显示国家与玩家行政区块不一致时，玩家起点不变，AI 优先使用显示国家。
  - 单行政区国家容量不足时，AI fallback 到全局未占领领土。

## 验证结果

- `node --experimental-specifier-resolution=node --test tests\game\utils.test.js` 通过，11 个测试通过。
- `npm run lint` 通过。
- `npm test` 通过，77 个测试全部通过。
- `npm run build` 通过。
- 重启 5174 dev server 后，`npm run playwright:map` 通过，`rotationDiff=138.82`。
- `npm run playwright:smoke` 通过。
- 浏览器复核到“审阅与开始”页，确认“随机行政区块 + 国家聚焦：United States of America”配置展示正确，console error 为 0。
- `GpuGlobeMap` 新增 `window.render_map_to_text` 轻量测试钩子，只暴露 rotation、zoom、mapDisplay 数量，供地图 smoke 稳定验证拖拽状态。

## 遗留问题与后续建议

- 本轮只实现“未指定 AI 起点”的默认分配池；后续如果支持为每个 AI 指定国家/行政区块，需要保持“指定起点优先，未指定才使用地图显示国家池”的规则。
- 当前浏览器复核没有点击“保存配置并开始”，避免在验证阶段触发外部 AI 请求和敏感 key 传输；开局分配逻辑已由单元测试和现有 smoke 覆盖。
