# 国家聚焦局部地图与图标对齐修复

## 背景

用户指出：当选择国家聚焦地图时，不需要渲染国家以外的内容，也不需要渲染整个 3D 球体；可以是 2D 平面，也可以继续使用同一套 3D 视觉，但不应该把完整球体画出来。同时，当前玩法图标、首都 marker 和行动特效仍存在投影不对齐或漂浮感。

当前 3D globe 路径中，领土边界和填充被放在球面上，玩法图标主要通过 `THREE.Points` 以 billboard 方式绘制。即使锚点已经使用 representative point，图标仍是屏幕朝向的符号：当摄像机不是正对该地表法线时，符号会按屏幕空间展开，视觉上会出现离开区块中心、漂在地图上方或被斜视拉开的感觉。

## 目标

- `mapScope=COUNTRY` 时不再渲染完整地球球体、球体 halo 或国家外内容。
- 第一阶段可继续复用同一套 GPU/Three 视觉图层，形成“局部国家战区切片”。
- 国家聚焦局部地图只渲染 `mapDisplayTerritoryIds` 范围内的行政区块、图标和行动动画。
- 玩法图标、首都 marker、行动 pulse 和路径必须使用同一套 territory anchor，避免 icon 和 pulse 互相错位。
- 国家聚焦局部地图不显示红色热点球/热点 pulse；热点信息只保留在右侧观战列表或事件流中。
- AI prompt 在国家聚焦模式下必须明确限定可操作战区，避免 AI 主动生成国家外 operation。
- 程序准入层必须拒绝或延后国家聚焦战区外 operation，不能只记录为已执行或继续渲染。
- 保持 `mapScope=WORLD` 的 3D globe 路径不被破坏。
- 保持现有 `state.territories` 和胜利判定完整世界语义。

## 范围

- 在 `GpuGlobeMap` 中区分 WORLD 与 COUNTRY 的背景层。
- COUNTRY 模式隐藏 sphere mesh、球体 halo 和任何全球背景感。
- COUNTRY 模式复用 scoped `territoryCatalog`，并确保 gameplay descriptors 不扫描完整世界。
- COUNTRY 模式不渲染 hotspot pulse/红球类提示。
- Prompt 和 admission 统一使用 `mapDisplayTerritoryIds` 作为国家聚焦战区范围。
- 国家聚焦战区外 operation 进入 rejected，并把原因写入 decision record / world event，供下一轮 prompt 反馈。
- 如果第一阶段仍存在不可接受的透视错位，再切换为 Canvas 2D renderer。
- 更新地图 smoke，断言国家聚焦模式不再出现 globe renderer，并验证 2D canvas 非空、只渲染国家范围。

## 非目标

- 本轮不实现完整 Mapbox/TopoJSON tile 引擎。
- 本轮不重做全世界 2D 地图。
- 本轮不改世界模式的 3D globe 交互。
- 本轮不引入新的线上地图服务。

## 设计决策

- WORLD：继续使用 3D GPU globe，适合全球观战和地球尺度态势。
- COUNTRY 第一阶段：复用 GPU/Three 国家局部图层，但隐藏完整球体背景，只显示 scoped 国家战区。
- COUNTRY 后续备选：如果 3D 局部切片仍无法解决图标斜视，则升级为 2D canvas 战区视图。
- 国家聚焦视图中的图标锚点必须和行动 pulse、路径使用同一套 anchor，不能出现一个用 representative point、另一个用原始 centroid 的混合路径。

## 风险

- 部分国家跨越经线或面积很大，直接 equirectangular 投影可能有拉伸；第一阶段接受局部平面近似，后续可引入更合适的国家级投影。
- MultiPolygon 与 hole 需要避免边界明显错位；第一阶段填充可用 Canvas polygon 绘制，保留 holes。
- 当前 Playwright 脚本可能假设 globe rotation；需要让 smoke 区分 WORLD 和 COUNTRY。
- 如果 AI 首都因为容量不足 fallback 到国家外，国家聚焦准入会拒绝其国家外行动；后续需要更完整的 AI 起点指定或局部战役容量提示。

## 验收标准

- 国家聚焦模式下画面不显示完整球体轮廓、球体 halo 或国家外图标。
- 国家聚焦模式下只渲染显示国家行政区块。
- 国家聚焦模式下首都、玩法图标、行动 pulse 与路径共享同一 territory anchor。
- 国家聚焦模式下不显示红色热点球/热点 pulse。
- 国家聚焦模式下 prompt 包含战区限制和允许行政区块列表摘要。
- 国家聚焦模式下 AI 国家外 proposal 会被准入拒绝，不会进入 running operation，也不会渲染国家外行动动画。
- 世界模式仍能显示 3D globe。
- 自动化验证通过：`npm run lint`、`npm test`、`npm run build`、`npm run playwright:map`、`npm run playwright:smoke`。

## 实现结果

- `GpuGlobeMap` 在 `startView.scope=COUNTRY` 时进入 `country-focus` 渲染模式：
  - 继续复用 Three/GPU 边界、填充、图标和行动路径图层。
  - 隐藏完整地球球体材质和背面 halo，只保留当前国家范围的局部战区切片。
  - `render_map_to_text` 暴露 `renderMode`、`rendersGlobeBody`、`rendersActionPulse` 和 `allowedTerritoryCount`，供浏览器 smoke 断言。
- `buildScopedTerritoryCatalog` 继续使用 `mapDisplayTerritoryIds` 裁剪渲染目录；COUNTRY 模式不再把国家外边界、中心点和图标送入 GPU 图层。
- `globeGameplayLayers` 统一玩法 overlay 半径，让首都 marker、玩法图标、行动目标和路径使用同一套 territory anchor，降低 3D 斜视下的相对漂移。
- COUNTRY 模式关闭红色行动 pulse/热点球类地图提示；热点只保留在 UI 列表和事件流里。
- `promptGenerator` 增加 `TheaterContext`，并在 `OperationalContext`、`IntelContext`、`SubsystemSignals` 中按战区过滤可见领土、邻接、热点和自有领土。
- `AdmissionController` 增加国家聚焦战区校验；任何 action 引用 `mapDisplayTerritoryIds` 外领土都会进入 rejected，不会创建 running operation/job，也不会渲染到地图。
- `scripts/playwright-map-visual-smoke.mjs` 增加 COUNTRY 模式断言，覆盖不渲染完整 globe body、不启用红色 pulse、allowed count 与显示范围一致。

## 验证结果

- `node --experimental-specifier-resolution=node --test tests\three\globeGameplayLayers.test.js tests\game\realtimeSimulationEngine.test.js tests\game\promptGenerator.test.js` 通过，23 个测试通过。
- `npm run lint` 通过。
- `npm test` 通过，80 个测试全部通过。
- `npm run build` 通过。
- `npm run playwright:map` 通过，国家聚焦地图 smoke 确认 `renderMode=country-focus`、`rendersGlobeBody=false`、`rendersActionPulse=false`。
- `npm run playwright:smoke` 通过，Canvas count 为 1。
- 浏览器视觉复核通过：国家聚焦画面只显示 United States of America 局部战区，没有完整球体轮廓、国家外图标或红色热点球；console error 为 0。
- 注意：`npm run build` 后第一次通用 smoke 曾因旧 dev server 持有过期 `.next` chunk 返回 500；重启本地 5174 dev server 后 smoke 通过，判断为开发服务状态问题，不是本轮代码回归。

## 遗留与后续建议

- COUNTRY 模式当前是 Three/GPU 局部球面切片，不是真正独立 2D 平面投影。它已经移除了完整球体视觉，但在大范围国家或极端侧视下仍可能存在轻微透视感。
- 如果后续仍希望国家地图完全平面化，可继续实现独立 Canvas 2D / WebGL 2D theater renderer，并复用本轮已经沉淀的 `mapDisplayTerritoryIds`、anchor 和 admission 规则。
- 当前红色三角形是军事玩法图标，不是热点红球；如后续觉得颜色误导，可单独调整军事图标风格。
