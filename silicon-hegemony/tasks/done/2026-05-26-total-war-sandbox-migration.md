# 全面战争沙盒 Phase 6-7：生产补给实体化与旧数值系统退场

## 状态

- 状态：superseded（旧方案归档）
- 2026-12-17 复核：旧阶段迁移已由后续运行审计、实体后勤和战略准入分步承接；不以此认定所有建筑状态、长局或历史兼容目标已全部验收。
- 创建日期：2026-05-26
- 优先级：P1
- 关联需求：`docs/requirements/2026-05-26-total-war-sandbox-roadmap.md`

## 背景

当实体战斗跑通后，需要把生产、补给、维修和旧地块级军队数值逐步迁移到实体系统。最终目标是 `territory.army.regulars/militia` 不再作为战斗真相，只作为旧存档兼容或实体统计派生。

## 目标

- 工厂和兵营能真实生产实体。
- 补给车队能影响前线弹药/维修。
- 建筑可损坏、停用、修复。
- 旧军队数值从 UI、AI prompt、战斗规则中退场。
- 存档迁移稳定。

## 计划

1. 新增 production system：
   - barracks 生产 infantry/militia/engineer。
   - military_factory 生产 armored_car/tank/drone。
   - civilian_factory 参与建筑施工和维修。
2. 新增 logistics system：
   - supply_depot 生成补给。
   - supply_truck 执行补给 Mission。
   - 前线单位消耗弹药或维修点。
3. 新增 building damage system：
   - disabled
   - burning
   - repairing
   - captured
4. 更新 UI：
   - 地块面板只展示实体统计。
   - 势力详情展示单位/载具/建筑汇总。
   - 历史图表从军队数值改为实体数量。
5. 更新 AI prompt：
   - 删除地块级军队真相。
   - 提供实体 summary、生产能力、补给状态。
6. 更新旧存档迁移：
   - 若只有 `regulars/militia`，按规则生成等价实体。
   - 写入新 save version。
7. 删除或冻结旧 combat calculator。
8. 完整回归测试和长局 smoke。

## 验收标准

- 新游戏不依赖 `territory.army` 完成战斗。
- 旧存档可以迁移生成实体。
- AI prompt 不再要求按 regulars/militia 下令。
- 建筑生产和补给车队能改变实体世界。
- `npm run lint`、`npm test`、`npm run build`、Playwright 主链路通过。

## 风险

- 旧测试会大面积依赖军队数值，需要分批迁移。
- save migration 一旦设计不稳，后续存档兼容成本会很高。

