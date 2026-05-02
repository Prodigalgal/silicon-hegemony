# Favicon 品牌资产任务

## 状态

- 当前状态：已完成（已迁移到 done）
- 创建日期：2026-05-01
- 关联需求：`docs/requirements/2026-05-01-favicon-brand-asset.md`

## 背景

用户追加要求绘制 favicon。当前项目仅有默认 `vite.svg`，浏览器访问项目页时会请求 `/favicon.ico` 并产生 404。

## 目标

1. 绘制适合小尺寸显示的 `Silicon Hegemony` favicon。
2. 将 favicon 接入 Next 页面 head。
3. 与当前赛博地图和 GPU globe 方向保持视觉一致。

## 待办清单

- [x] 创建本地需求文档。
- [x] 创建本地任务文件。
- [x] 绘制 favicon SVG。
- [x] 接入页面 head。
- [x] 运行验证。
- [x] 回写任务和需求文档。

## 风险

- 过于复杂的图形在 16px 下不可读，因此图形必须保持高对比和简洁轮廓。
- 项目配置了 `basePath: /silicon-hegemony`，favicon 引用路径需要带上 base path。

## 验收标准

- favicon 在浏览器页签和 head 链接中可用。
- 不再出现 favicon 缺失 404。
- 构建和 lint 通过。

## 实现结果

- 新增 `public/favicon.svg`。
- 修改 `pages/_app.jsx`，使用 `next/head` 注册 favicon 和 `theme-color`。
- favicon 使用 SVG 绘制，避免小尺寸显示模糊。

## 验证情况

- 浏览器 head 已包含 `rel="icon"`，地址为 `/silicon-hegemony/favicon.svg`。
- favicon 资源请求返回 `200 image/svg+xml`。
- `npm run lint`：通过。
- `npm run build`：通过。
