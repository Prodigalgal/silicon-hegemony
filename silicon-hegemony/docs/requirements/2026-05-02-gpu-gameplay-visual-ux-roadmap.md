# GPU 游戏功能、画面动画与 UI/UX 优化路线图

## 状态

- 当前状态：进行中
- 创建日期：2026-05-02
- 关联任务：
  - `tasks/backlog/2026-05-02-generated-vfx-asset-pack.md`
  - `tasks/done/2026-05-02-css-action-feedback-and-hud-polish.md`
  - `tasks/done/2026-05-02-gpu-action-animation-layer.md`
  - `tasks/done/2026-05-02-gpu-gameplay-overlay-events.md`
  - `tasks/done/2026-05-02-hud-uiux-polish.md`
  - `tasks/in-progress/2026-05-02-vfx-performance-quality-settings.md`
  - `tasks/in-progress/2026-05-01-enhance-game-audio.md`
  - `tasks/in-progress/2026-05-01-enhance-vfx-animation.md`
  - `tasks/done/2026-05-03-gpu-overlay-icons-uiux-closure.md`
  - `tasks/done/2026-05-03-gpu-overlay-anchoring-render-architecture.md`

## 背景

GPU globe 已承接地图边界、稳定填充、精确命中、缩放和部分 gameplay marker。下一阶段需要把游戏功能、画面表现、行动动画和 UI/UX 继续对接到 GPU 路线，避免旧 2D/Pixi 思路、临时 DOM 动画和散落式 UI 状态继续扩散。

用户明确要求：

1. 游戏功能、画面、动画尽量优化对接到 GPU。
2. 动画方面调用图像生成制作游戏素材，再替换到项目中。
3. 优化整体 UI/UX。
4. 将需求细化拆分为本地 task，并逐步推进。

## 目标

1. 建立项目级生成素材管线，所有生成素材有路径、用途、prompt 和压缩/降级策略记录。
2. 将行动事件、首都/据点、补给线、攻击线、前线、赛博扫描、建设反馈等逐步接入 GPU gameplay overlay。
3. 将 `animationQueue` 转换为可渲染的地图动画事件，而不是只用于回合流程控制。
4. 优化 HUD/UI：降低遮挡、提高信息层级、让地图与命令面板协同，而不是互相抢空间。
5. 为高成本特效提供质量档位和降级策略，保证地图缩放/拖拽仍流畅。

## 非目标

- 不恢复 Pixi fallback。
- 不在本阶段一次性重做全部游戏规则。
- 不把所有 UI 都塞进 WebGL；菜单、表单、命令面板仍以 React/MUI 为主，地图相关动态视觉进入 GPU overlay。
- 不引入未经记录的在线 SaaS 管理流程。

## 任务拆分

### P0：CSS/代码绘制动画反馈

- 当前优先级最高：不依赖图片素材，先用 CSS/DOM 和代码绘制完成低风险动画反馈。
- 覆盖 UI 交互反馈、地图模式切换反馈、回合推进反馈和操作计划状态反馈。
- 遵守 `prefers-reduced-motion`，避免持续强动画干扰地图阅读。
- 当前阶段已完成第一轮：
  - 顶部战情状态条。
  - HUD 面板进入动画和扫描线。
  - 地图模式栏 active/hover/selected 动效。
  - 结束回合按钮 press/shine 反馈。
  - reduced-motion 降级。

### P1：生成素材与资产管线

- 建立 `public/assets/` 下的游戏资产分区。
- 后续再生成第一批 VFX/UI 素材：冲击波、扫描波、行动尾迹、命令面板纹理/背景。
- 建立素材 manifest，记录用途、prompt、来源、尺寸和推荐使用场景。
- 当前用户决定图片素材后续再处理，本路线图保留规划但不阻塞当前开发。

### P1：GPU 行动动画层

- 将 `animationQueue` 中的 `from`、`target`、`type` 映射为球面动画事件。
- 用 Three shader/points/line mesh 表达攻击、移动、补给、建设和赛博事件。
- 动画层默认不参与 raycast，不影响地图命中。

### P1：GPU 玩法 overlay 完整化

- 在现有 `CapitalMarkerLayer` 基础上扩展：
  - 前线/控制边界强调。
  - 补给线/行动路径。
  - 据点等级、军队集结、短缺/危机提示。
- 所有 overlay 与高精度边界、fill layer 和 picking index 解耦。

### P1：HUD/UI/UX 优化

- 梳理主游戏界面：左日志、右命令、底部模式栏、地图缩放控件、语言切换。
- 降低 HUD 对地图的固定遮挡，提升响应式布局。
- 强化操作步骤反馈：选择行动、选择领土、确认计划、结束回合。
- 保持中英文双语完整。

### P2：特效质量与性能档位

- 增加 VFX quality：低/中/高/关闭。
- 对粒子数量、贴图尺寸、动画持续时间、shader pass 做档位控制。
- Playwright 增加截图和 console 验证。

### P2：音效系统

- 复用旧任务 `tasks/in-progress/2026-05-01-enhance-game-audio.md`。
- 先以 Web Audio API 程序化音效接 UI 和行动事件。
- 后续有音频生成能力时再替换短音效素材。

## 风险

- 生成素材如果没有本地持久化和 manifest，后续难以追溯来源和用途。
- 贴图特效过多会增加首屏资源和 GPU 负担，需要按需加载和质量档位。
- 动画如果阻塞回合推进，会让游戏流程变慢；动画应是表现层，不改变规则结算。
- HUD 过度重绘会影响地图交互，需要避免把频繁变化状态放在大组件树顶层。

## 验收标准

- 已创建并维护本地任务文件。
- 第一批生成素材进入项目资产目录并有 manifest 记录。
- 至少一个 GPU 动画/特效层接入真实游戏事件或地图状态。
- UI/UX 优化后通过浏览器截图复查。
- 自动化验证通过：`npm run test`、`npm run lint`、`npm run build`、`npm run playwright:smoke`、`npm run playwright:map`。

## 进展记录

- 2026-05-02：创建路线图并拆分本地任务。
- 2026-05-02：启动 P0 生成素材与资产管线任务。
- 2026-05-02：根据用户调整，图片素材任务退回 backlog，改为优先推进 CSS/代码绘制动画反馈与 HUD 优化。
- 2026-05-02：完成 CSS 动画反馈与 HUD 第一轮优化，验证通过 `npm run test`、`npm run lint`、`npm run build`、`npm run playwright:smoke`、`npm run playwright:map`。
- 2026-05-02：启动 GPU 行动动画层任务，本轮范围收敛为 `animationQueue` 到 GPU 行动线/目标脉冲/动画完成回调的闭环，不引入图片素材。
- 2026-05-02：完成 GPU 行动动画层第一阶段：
  - `ATTACK`、`MOVE`、`MOVE_SUPPLY` 支持球面行动路径。
  - 通用 target 行动支持 GPU 目标脉冲。
  - 动画完成后连接 `animationCompleted`，回合可进入下一势力。
  - 新增 `npm run playwright:action` 覆盖真实 UI 行动流程。
  - 修复势力切换后行动面板残留上一势力计划的问题。
- 2026-05-03：启动 GPU overlay 图标与 UI/UX 收尾任务。目标是补回 Pixi 阶段迁移到 GPU 后丢失的军力、设施、补给、赛博节点等轻量地图图标，并增加图例说明；明确不恢复 Pixi fallback，不恢复观战热点 pulse。
- 2026-05-03：完成 GPU overlay 图标与 UI/UX 收尾任务：
  - 新增 GPU 玩法图标 descriptor builder。
  - `GpuGlobeMap` 接入固定像素 shader point 图标层。
  - 地图模式栏增加英汉双语图例。
  - 政治视图限制军力图标密度，军事视图放宽显示。
  - 验证通过 `npm run lint`、`npm test`、`npm run build`、`npm run playwright:smoke`。
- 2026-05-03：启动 GPU overlay 锚点与渲染架构优化任务，聚焦图标贴合行政区、op 执行卡顿排查，以及数据/渲染/行为分层方案。
- 2026-05-03：完成 GPU overlay 锚点与渲染架构优化第一阶段：
  - 玩法图标、首都 marker、行动动画统一使用 geometry cache anchor。
  - `territoryCatalog` 增加 representative point，修复 `geoCentroid` 落在 multi-polygon 空白区导致的锚点漂移。
  - 重建 `public/data/geometry` 缓存。
  - 图标 shader 增加边缘/背面淡出。
  - op 卡顿排查后完成 tick 降频、GPU buffer signature 更新、关闭 dev middleware 深度检查和日志清理。
  - 修复 representative point 初版性能回归，真实行政区 catalog 构建约 2.4 秒；验证通过 `npm run lint`、`npm test`、`npm run build`、`npm run playwright:smoke`。
