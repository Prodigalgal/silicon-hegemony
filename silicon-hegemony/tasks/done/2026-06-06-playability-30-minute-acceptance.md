# P9 30 分钟可玩性验收

- 状态 历史验收任务已移交
- 2026-12-18 接续任务 [P9 现行 WebGL 30 分钟可玩性与交付联验](../backlog/2026-12-18-p9-playability-integration-acceptance.md)。原剧本和记录按历史保留，当前验收结论在新卡登记。
- 2026-12-17 归档：本卡只安排整局验证，不含独立实现。无 LLM 本地局与 LLM 增强局的两份 30 分钟记录均未找到，验收产物全部保留为未完成。本轮未跑联调。
- 当前入口为独立 WebGL；下文 V2 指标、旧命令和原剧本保留供历史对照，不能作为当前结果。[单机仿真分线程实测](../../docs/reports/2026-12-17-local-simulation-worker.md)属于短场景验证，不替代 30 分钟长局或联机确认。
- 创建日期：2026-06-06
- 优先级：P1
- 父任务：`tasks/in-progress/2026-06-06-grand-fusion-sandbox-strategy-parent.md`
- 关联需求：`docs/requirements/2026-06-06-grand-fusion-sandbox-strategy-requirements.md`

## 目标

用真实长局验证现代世界沙盒大战略不是功能堆叠，而是可以理解、可以操作、会产生局势变化的游戏。

## 30 分钟局验收剧本

### 无 LLM 本地局

- world autonomy 开启。
- local planner 开启。
- LLM strategy 关闭。
- 玩家完成：
  - 一次研究选择
  - 一次生产线或建设调整
  - 一次地图/面板投放
  - 一次常规 Mission
  - 一次战略打击或战略武器面板检查

### LLM 增强局

- world autonomy 开启。
- local planner 开启。
- LLM strategy 开启。
- 验证 LLM 失败时可降级。
- 观察 AI reason 和本地规则 reason 是否可解释。

## 指标

- 稳定性：
  - 页面无崩溃
  - console error 为 0
  - save/load 可用
- 性能：
  - V2 world drag p95 目标 `<=40ms`
  - 当前可接受上限临时为 `<=67ms`
  - draw calls、triangles、points 有记录
- 游戏性：
  - economy shortage 不导致世界停摆
  - technology 至少完成或接近完成一个节点
  - mission/combat/world event 持续产生
  - 玩家能解释至少两个事件的原因

## 验收产物

- [ ] `docs/reports/2026-06-06-30-minute-local-playtest.md`
- [ ] `docs/reports/2026-06-06-30-minute-llm-playtest.md`
- [ ] Playwright 或手动截图证据。
- [ ] 性能指标记录。
- [ ] 问题清单和下一轮 P0/P1 修复建议。

## 建议命令

```powershell
$env:BASE_URL='http://127.0.0.1:5186/silicon-hegemony'
npm run playwright:smoke
$env:MAP_RUNTIME='v2'
npm run playwright:map-v2
npm run playwright:assault
```

## 风险

- 自动 30 分钟 Playwright 可能受 dev server 热更新或本机负载影响；需要保存 raw metrics，不只写“通过/失败”。
- 如果地图仍卡，应先回到 Map Runtime V2 默认切换和输入链路优化，不要继续堆系统。
