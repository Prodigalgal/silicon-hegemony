# 国家聚焦地图开局分配规则审视

## 状态

- 当前状态：已完成
- 创建日期：2026-05-03
- 优先级：P1
- 关联需求：`docs/requirements/2026-05-03-country-focus-start-distribution.md`

## 背景

用户指出：如果玩家以行政区块开局，并且地图显示选择国家聚焦地图，那么未指定起点的 AI 不应该随机散落到全球，而应从该国家的行政区块中抽取。

## 待办清单

- [x] 审视当前 `createInitialGameState` 的 AI 首都分配池。
- [x] 设计国家聚焦地图下的 AI random capital 优先级。
- [x] 实现 `mapDisplayTerritoryIds` 优先池。
- [x] 补充行政区块开局 + 国家聚焦地图测试。
- [x] 补充显示国家与玩家行政区块不一致测试。
- [x] 补充国家内行政区块不足时 fallback 测试。
- [x] 跑验证并回写结果。

## 验收标准

- 国家聚焦地图不会裁剪游戏世界。
- 未指定 AI 起点时，AI 优先从显示国家内抽取。
- 国家容量不足时仍能 fallback 到全局，避免坏局。

## 实现记录

- `createInitialGameState` 新增国家聚焦地图下的 AI 首都优先池。
- 优先池只使用 `mapDisplayTerritoryIds`，并且只在 `mapScope=COUNTRY` 且显示范围是世界真子集时启用。
- 玩家指定行政区块不被改写；`state.territories`、`playableTerritoryIds` 和胜利判定仍保持完整世界语义。
- 玩家随机行政区块且显式选择显示国家时，玩家也优先从显示国家内抽取。
- 分配顺序：显示国家内 connected territory -> 显示国家内任意 territory -> 全局 connected territory -> 全局任意 territory。
- 如果显示国家可用行政区块不足，剩余 AI 会 fallback 到全局未占领领土。
- `GpuGlobeMap` 增加 `render_map_to_text` 测试钩子，辅助地图 smoke 稳定验证拖拽 rotation。

## 已执行验证

- `node --experimental-specifier-resolution=node --test tests\game\utils.test.js` 通过，11 个测试通过。
- `npm run lint` 通过。
- `npm test` 通过，77 个测试全部通过。
- `npm run build` 通过。
- `npm run playwright:map` 通过，`rotationDiff=138.82`。
- `npm run playwright:smoke` 通过。

## 完成结果

- 国家聚焦地图仍然只限制地图显示，不裁剪世界，不会导致一号玩家开局胜利。
- 随机行政区块开局 + 指定国家聚焦地图时，玩家会从显示国家内抽取首都。
- 行政区块开局 + 国家聚焦地图时，未指定 AI 会优先从该国家剩余行政区块抽取。
- 显示国家与玩家实际起点不一致时，玩家起点保持不变，AI 随机池跟随显示国家。
- 国家容量不足时，AI fallback 到全局未占领领土。

## 遗留问题

- 后续新增每个 AI 独立指定起点 UI 时，需要复用本规则：AI 显式指定优先，未指定才使用国家聚焦优先池。
- 浏览器复核没有点击“保存配置并开始”，避免验证阶段触发外部 AI 请求。
