# I18N 切换语言导致地图重新初始化排查任务

## 状态

- 当前状态：已完成
- 创建日期：2026-05-02
- 优先级：P1
- 关联需求：`docs/requirements/2026-05-02-map-zoom-start-scope-i18n.md`

## 背景

用户反馈：切换语言时会看到 `INITIALIZING GLOBE MAP`，表现为地图重新初始化。

正常行为应是只更新界面文案，不应重新加载行政区 GeoJSON、geometry cache，也不应重建 GPU globe 的 Provider 状态。

## 根因假设

- `GameProviderContent` 内部定义了 `AppContent` 组件函数。
- 切换语言会让 `I18nProvider` 更新 context，并触发 `GameProviderContent` 重渲染。
- 每次重渲染都会创建新的 `AppContent` 函数身份。
- React 会把新旧 `AppContent` 视为不同组件类型，从而卸载旧子树并重挂载新子树。
- `TerritoryGeometryProvider` 位于该子树内，因此被重挂载并重新进入地图加载态。

## 修复方案

- 移除内部组件定义，改为在 `GameProviderContent` 中直接渲染条件分支。
- 保持 `TerritoryGeometryProvider` 的组件类型和位置稳定。
- 不改变游戏模式、客户端初始化、I18N API 或地图数据加载逻辑。

## 实现结果

- 已修改 `src/context/GameProvider.jsx`：
  - 删除 `GameProviderContent` 内部的 `AppContent` 组件函数。
  - 改为稳定的 JSX 条件分支直接渲染 `TerritoryGeometryProvider` 和 `AppRouter`。
- 已修改 `scripts/playwright-smoke.mjs`：
  - 游戏进入地图后切换到 English。
  - 使用 `MutationObserver` 监听语言切换后是否出现 `INITIALIZING GLOBE MAP`。
  - 断言语言切换后 canvas 数量仍为 1。

## 验证情况

- `npm run test`：通过，45 个测试全部通过。
- `npm run lint`：通过。
- `npm run build`：通过。
- `npm run playwright:smoke`：通过，语言切换未触发地图重新初始化。
- `npm run playwright:map`：通过，`Canvas=1440x900, zoom=93->99/99/100, brightRatio=0.5741, chromaRatio=0.3556, dragDiff=0.0471`。

## 结论

- 切换语言不需要、也不应该初始化地图。
- 根因是内部组件函数导致 React 误判组件类型变化并重挂载地图子树。
- 当前已闭环，后续新增 Provider/路由壳组件时避免在 render 内定义组件类型。

## 验收标准

- 游戏内切换语言时，不出现 `INITIALIZING GLOBE MAP`。
- 地图 canvas 保持存在，不重新走地图加载屏。
- `npm run test`、`npm run lint`、`npm run build` 通过。
- Playwright smoke 覆盖游戏内语言切换。
