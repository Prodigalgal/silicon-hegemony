# GPU 地图图层高度与投影一致性审计

## 状态

- 当前状态：已完成
- 创建日期：2026-05-03
- 完成日期：2026-05-03
- 优先级：P1
- 关联需求：`docs/requirements/2026-05-03-gpu-map-layer-height-projection-audit.md`

## 背景

玩法图标投影已通过贴地图面 anchor 修复。需要继续排查其他图层是否存在同类高度不一致风险，尤其是 COUNTRY 模式下的首都 marker、行动路径端点、目标动画和中心点。

## 待办清单

- [x] 创建本地需求文档。
- [x] 梳理 GPU 图层半径/高度来源。
- [x] 标记 P0/P1/P2 投影错位风险。
- [x] 修复高风险 COUNTRY 锚点型图层。
- [x] 补充或更新回归测试。
- [x] 运行 lint/test/build/Playwright 验证。
- [x] 回写需求、任务和 progress，并迁移到 done。

## 验收标准

- 有清晰的图层高度审计结果。
- COUNTRY 锚点型 overlay 与 territory anchor 同源。
- WORLD 模式视觉浮起不被破坏。
- 验证命令通过。

## 审计结论

- fill `1.0035`、boundary `1.006`、center `1.018` 属于合理近地表分层，保留。
- gameplay icon 的 COUNTRY 投影高度已在上一轮修复。
- 本轮发现 P1 风险：COUNTRY capital marker 和 action endpoint 仍使用 `1.052` overlay 半径。
- action path 中段 lift 是合理特效，但端点应贴面。
- picking sphere 半径为 `1.0`，经纬度转换与半径无关，不属于投影错位源。

## 实现结果

- `buildCapitalMarkerDescriptors` 和 `buildActionAnimationDescriptors` 增加 `preserveAnchorRadius`。
- COUNTRY 模式调用 capital/action descriptor 时启用 `preserveAnchorRadius`。
- WORLD 模式默认不变，继续使用浮起式 overlay。
- 新增单元测试覆盖首都 marker 和行动端点贴原始 anchor 半径。

## 验证结果

- `npm run lint` 通过。
- `node --experimental-specifier-resolution=node --test tests\three\globeGameplayLayers.test.js` 通过，15 个测试通过。
- `npm test` 通过，82 个测试全部通过。
- `npm run build` 通过。
- `npm run playwright:map` 通过，`rotationDiff=0.00`，`iconAnchorDelta=0`。
- `npm run playwright:smoke` 通过。

## 遗留问题

- COUNTRY target-only action 后续应设计贴面目标反馈，替代已移除的 pulse。
