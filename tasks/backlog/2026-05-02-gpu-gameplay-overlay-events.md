# GPU 玩法 Overlay 完整化任务

## 状态

- 当前状态：未开始
- 创建日期：2026-05-02
- 优先级：P1
- 关联需求：`docs/requirements/2026-05-02-gpu-gameplay-visual-ux-roadmap.md`
- 关联任务：`tasks/in-progress/2026-05-02-gpu-map-gameplay-layers.md`

## 目标

在现有首都/势力据点 marker 基础上，逐步补齐前线、补给、行动路径、状态异常和危机提示等 GPU overlay。

## 待办清单

- [ ] 统一 overlay layer API。
- [ ] 前线/接壤冲突边界强调。
- [ ] 补给线和供应短缺提示。
- [ ] 军队集结/据点等级提示。
- [ ] 危机区域和赛博节点状态提示。
- [ ] 显隐和质量档位控制。

## 验收标准

- overlay 不参与 picking。
- 拖拽、缩放、地图模式切换时保持对齐。
- 密集区域不出现大色块遮挡。
