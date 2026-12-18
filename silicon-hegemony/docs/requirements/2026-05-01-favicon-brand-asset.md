# Favicon 品牌资产需求记录

## 状态

- 当前状态：已完成
- 创建日期：2026-05-01
- 关联任务：`tasks/done/2026-05-01-favicon-brand-asset.md`

## 背景

用户在 GPU 地图回归排查过程中追加要求：顺便绘制一个 favicon。当前浏览器验证中也发现 `/favicon.ico` 返回 404，说明项目还没有正式站点图标。

## 目标

1. 为 `Silicon Hegemony` 增加一个清晰、可识别的 favicon。
2. 图标需要适合 16px、32px 等小尺寸展示。
3. 风格贴合项目：硅基芯片、赛博地球、战略地图。
4. 在 Next 应用中显式注册 favicon，减少浏览器默认请求 404。

## 方案

- 使用矢量 SVG 绘制 favicon，保证小尺寸清晰。
- 图形采用“芯片轮廓 + 球体经纬线 + 权杖/霸权核心”的组合意象。
- 通过 `next/head` 在应用入口注册 `favicon.svg`。
- 暂不使用位图生成工具，避免小尺寸缩放后模糊。

## 验收标准

- `public/favicon.svg` 存在且可被浏览器加载。
- 页面 `<head>` 注册 favicon。
- 浏览器控制台不再出现 favicon 缺失导致的 404。
- `npm run lint`、`npm run build` 通过。

## 实现结果

- 已新增 `public/favicon.svg`。
- 已在 `pages/_app.jsx` 中通过 `next/head` 注册 favicon：
  - `href="/silicon-hegemony/favicon.svg"`
  - `type="image/svg+xml"`
- 图形采用深色芯片底座、青色电路针脚、粉色球体轮廓和金色核心，呼应赛博地球与战略地图主题。

## 验证情况

- 浏览器 head 中可读取 favicon 链接：`http://localhost:5174/silicon-hegemony/favicon.svg`。
- `fetch('/silicon-hegemony/favicon.svg')` 返回 `200`，`content-type` 为 `image/svg+xml`。
- `npm run lint`：通过。
- `npm run build`：通过。
