# 国家聚焦图标投影修复、移除变速与 HUD 游戏化

## 背景

用户反馈国家聚焦地图中图标仍存在斜视和漂浮感；顶部仍存在变速功能；整体 UI/UX 仍偏工具面板，不够像实时战略沙盘游戏。

当前 COUNTRY 模式虽然隐藏了完整球体，但仍复用球面坐标与 `THREE.Points` billboard 图标。图标绘制在球面外侧固定半径上，且始终朝向屏幕；当摄像机视角不是地图局部正上方时，图标、边界、填充会经历不同的透视投影，产生视觉上“离开区块中心”的斜视感。单纯降低高度只能减轻，不能根治。

## 目标

- 删除观战 UI 中的变速控制能力，不再向用户提供 0.5x/2x/4x/8x/16x 速度切换。
- 保留实时模拟默认速度，第一阶段只支持暂停/继续和重置。
- COUNTRY 模式下用 2D screen-space icon overlay 取代 3D billboard 玩法图标，解决图标随摄像机斜视漂移的问题。
- 地图 icon 可以使用现有 MUI icon 体系取代 shader 手绘符号，提升可识别性。
- WORLD 模式继续保留 GPU globe 上的轻量图标，避免本轮大范围重构。
- UI/UX 更接近实时战略/大战略游戏 HUD：少一点后台 dashboard 感，多一点指挥战情终端、阵营态势、战区仪表盘感。

## 范围

- `InfoPanel` 中移除 simulation speed 控件。
- `TopStatusBar` 或等价顶部状态只显示实时状态和 operation 计数，不显示倍速 chip。
- `GameLoopController` 保留内部默认 `simulationSpeed=1`，但 UI 不再改变它。
- `GpuGlobeMap` COUNTRY 模式暴露图标投影 overlay：从 3D anchor 经过当前 camera/group transform 投影到屏幕坐标，再由 DOM/MUI icon 绘制。
- COUNTRY 模式不再渲染 `GameplayIconLayer` 的 3D point sprites，避免同一图标两套视觉叠加。
- WORLD 模式维持现有 GPU gameplay icon layer。
- CSS 主题增加游戏 HUD 感：战术玻璃、扫描线、角标、状态灯、模块化按钮、紧凑信息密度。
- 更新 smoke/test hook，确认 COUNTRY 模式使用 screen-space icon overlay。

## 非目标

- 本轮不重做完整 2D 地图 renderer。
- 本轮不重做实时模拟数值系统。
- 本轮不移除内部 `simulationSpeed` 状态字段，避免破坏引擎测试；只是删除 UI 入口。
- 本轮不引入新的图标库，优先复用现有 `@mui/icons-material`。

## 设计解释

图标斜视根因不是 icon 画得不好，而是坐标空间混合：地图边界/填充在球面，图标是屏幕朝向 billboard，且图标所在半径略高于地表。摄像机侧看时，高度差和透视投影会放大屏幕偏移。若继续把 icon 当 3D sprite 放在球面上，永远会有类似“漂浮”的观感。

本轮采用折中但更稳定的方案：COUNTRY 模式仍用 GPU/Three 渲染地图本体，但 gameplay icon 改成 DOM overlay。每帧或交互变化时把同一 territory anchor 投影到屏幕空间，再用 MUI icon 绘制在绝对定位层。这样 icon 永远是屏幕 UI 元素，不再参与 3D 透视，也能使用真正的 icon glyph。

## 风险

- DOM overlay 需要和 Canvas 尺寸、摄像机旋转同步；如果投影状态更新频率不够，拖动中可能有短暂滞后。
- 大量图标 DOM 可能影响性能；COUNTRY 范围通常较小，本轮仍保留 icon 数量上限。
- WORLD 模式仍是 3D billboard；如果后续全球地图也要求完全无斜视，需要单独做全球 overlay 策略或聚合策略。

## 验收标准

- UI 中不再显示变速分段控制，也不显示 `1x` 类倍速 chip。
- 暂停/继续和重置仍可用。
- COUNTRY 模式地图图标由 MUI icon DOM overlay 绘制，不再由 3D gameplay point sprite 绘制。
- COUNTRY 模式图标在拖动/缩放后仍贴近对应行政区块中心，不出现明显悬浮斜视。
- WORLD 模式地图仍可正常加载和交互。
- UI 视觉更像游戏战情 HUD，且不遮挡主要地图视野。
- 自动化验证通过：`npm run lint`、`npm test`、`npm run build`、`npm run playwright:map`、`npm run playwright:smoke`。

## 实现结果

- 删除用户可见的变速功能：
  - 顶部状态条不再显示 `1x · Ops`，改为只显示 `Ops {count}`。
  - `InfoPanel` 移除了 0.5x/1x/2x/4x/8x/16x 分段按钮。
  - 暂停/继续、重置保留。
  - 内部 `simulationSpeed` 字段暂时保留默认 1，用于兼容实时引擎和既有测试。
- 修复 COUNTRY 图标斜视：
  - COUNTRY 模式不再渲染 `GameplayIconLayer` 的 3D point sprites。
  - 新增 `GameplayIconOverlay`，把同一 territory anchor 经当前 camera/group 投影为 screen-space 坐标，再用 DOM/MUI icon 绝对定位绘制。
  - `render_map_to_text` 增加 `usesScreenSpaceIcons`、`rendersGpuGameplayIcons`、`renderedScreenIconCount`，用于 smoke 检查。
- 图标替换：
  - 地图图标和底部图例统一使用现有 MUI icons。
  - 军力：`MilitaryTechIcon`；工业：`FactoryIcon`；防御：`GppGoodIcon`；补给：`WarningAmberIcon`；赛博：`CellTowerIcon`。
- UI/UX 美化：
  - HUD 增加战术扫描线、切角面板、状态灯、模块卡片和底部战术工具栏样式。
  - 右侧控制模块更像游戏指挥终端，左侧日志和右侧态势层级更清晰。
  - 底部图例从抽象几何符号改为真实 icon glyph。

## 验证结果

- `npm run lint` 通过。
- `node --experimental-specifier-resolution=node --test tests\three\globeGameplayLayers.test.js tests\game\realtimeSimulationEngine.test.js tests\game\promptGenerator.test.js` 通过，23 个测试通过。
- `npm test` 通过，80 个测试全部通过。
- `npm run build` 通过。
- 重启 5174 dev server 后，`npm run playwright:map` 通过：
  - `renderMode=country-focus`
  - `usesScreenSpaceIcons=true`
  - `rendersGpuGameplayIcons=false`
  - `renderedScreenIconCount>0`
- `npm run playwright:smoke` 通过，并断言变速 UI 不再可见。
- 视觉复核截图：`country-focus-icons-hud-polish.png`。画面中 COUNTRY 图标为 MUI icon overlay，顶部显示 `Ops 0`，没有变速按钮。

## 遗留与后续建议

- WORLD 模式仍使用 GPU point sprites；如果后续全球地图也要求完全 screen-space icon，需要单独实现全球 overlay 聚合和遮挡策略。
- COUNTRY 模式图标现在解决了透视漂移，但大量补给告警图标会形成高密度视觉压力；后续可做按 zoom/优先级聚合。
- 如果想进一步贴近《群星》《钢铁雄心》那类大战略观战感，下一步建议做“态势卡片折叠/展开”和“镜头关注事件”两条线。
