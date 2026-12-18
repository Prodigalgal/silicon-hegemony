# 2026-05-02 生成 VFX/UI 素材 Prompt 记录

## 状态

- 当前状态：待生成
- 关联任务：`tasks/backlog/2026-05-02-generated-vfx-asset-pack.md`
- 目标目录：
  - `public/assets/vfx/`
  - `public/assets/ui/`
- 资产 manifest：`public/assets/asset-manifest.json`

## 当前生成通道

- 用户要求使用 `gpt-image-2` 生成游戏素材。
- 本地 CLI fallback 的默认模型是 `gpt-image-2`，但当前环境缺少 `OPENAI_API_KEY`，因此暂不能直接从 CLI 生成最终素材。
- 不使用临时占位图冒充生成结果；待 key 可用或生成结果可落盘后，再把最终 PNG 放入 `public/assets/` 并更新 manifest `status`。

## Prompt 1：攻击冲击波

- 资产 id：`vfx-impact-ring`
- 目标路径：`public/assets/vfx/impact-ring.png`
- 尺寸建议：`1024x1024`
- 用途：攻击命中、战斗结算、首都受击和危机爆发反馈。

```text
Use case: stylized-concept
Asset type: browser strategy game VFX texture
Primary request: A clean futuristic impact shockwave ring texture for a cyber-geopolitical strategy game.
Subject: one circular energy impact ring, bright white core rim with cyan and magenta edge accents, subtle radial sparks.
Composition: centered, symmetrical, generous padding, readable at small size, no background scenery.
Style: high-end sci-fi UI/VFX, crisp, luminous, tactical hologram, not cartoonish.
Constraints: no text, no logos, no watermark, no characters, no weapons, no flags.
Output intent: PNG texture for additive blending on a GPU globe.
```

## Prompt 2：赛博扫描波

- 资产 id：`vfx-cyber-scan`
- 目标路径：`public/assets/vfx/cyber-scan.png`
- 尺寸建议：`1024x1024`
- 用途：CYBER 地图模式、节点扫描、侦察和系统干扰反馈。

```text
Use case: stylized-concept
Asset type: browser strategy game VFX texture
Primary request: A circular cyber scan pulse texture for a GPU globe map.
Subject: translucent concentric scan rings, fine circuit-like radial ticks, cyan-blue luminous data sweep.
Composition: centered radial asset, clean edges, strong silhouette when alpha blended.
Style: restrained premium sci-fi interface, tactical cyber operations, high detail but not noisy.
Constraints: no text, no numbers, no logos, no watermark, no globe, no map labels.
Output intent: PNG texture for additive blending and animated opacity/scale.
```

## Prompt 3：行动路径尾迹

- 资产 id：`vfx-action-trail`
- 目标路径：`public/assets/vfx/action-trail.png`
- 尺寸建议：`1024x512`
- 用途：移动路径、补给线、AI 行动预览。

```text
Use case: stylized-concept
Asset type: browser strategy game VFX strip texture
Primary request: A horizontal sci-fi action trail texture for animated movement lines.
Subject: tapered luminous trail with small particles, white-hot front, cyan body, faint magenta interference at the tail.
Composition: left-to-right strip, transparent-looking negative space around the trail, strongest brightness near the leading edge.
Style: tactical holographic energy, clean and readable, suitable for WebGL additive blending.
Constraints: no text, no logos, no watermark, no background scene, no hard rectangular frame.
Output intent: texture strip sampled along GPU map paths.
```

## Prompt 4：命令面板纹理

- 资产 id：`ui-command-panel-surface`
- 目标路径：`public/assets/ui/command-panel-surface.png`
- 尺寸建议：`1536x1024`
- 用途：命令面板、日志面板或 HUD 背景的微弱纹理。

```text
Use case: ui-mockup
Asset type: browser game HUD panel surface texture
Primary request: A subtle dark sci-fi command panel surface texture for a geopolitical strategy game HUD.
Subject: dark graphite material with very subtle grid lines, faint cyan edge glow, small technical noise, restrained tactical interface feel.
Composition: seamless-feeling panel texture, no central object, no readable UI text, enough quiet space for overlaying real UI.
Style: premium operational SaaS meets military command center, dense but calm, polished and readable.
Constraints: no text, no logos, no symbols that look like real brands, no bright full-image gradients, no decorative blobs.
Output intent: lightweight background texture behind React HUD panels.
```

## 后续处理

1. 使用 `gpt-image-2` 生成后，将最终 PNG 放入目标路径。
2. 若输出带背景但需要透明贴图，优先使用 chroma-key 工作流并验证 alpha。
3. 更新 `public/assets/asset-manifest.json` 中对应 `status`、实际尺寸和文件大小。
4. 在动画层或 UI 层接入前先做浏览器截图验证。

## 2026-06-08：V3 Entity 像素 spritesheet

- 资产 id：`map-v3-entity-spritesheet`
- 目标路径：`public/assets/map-v3/entities/map-v3-entity-spritesheet.png`
- Metadata：`public/assets/map-v3/entities/map-v3-entity-spritesheet.json`
- 生成方式：确定性代码生成，不走 AI 图片生成；来源脚本 `scripts/generate-map-v3-entity-spritesheet.mjs`。
- 尺寸：`512x1024`，`16x16` tile，`32` columns，`64` rows。
- 用途：V3 `WorldMapV3Runtime` 的现代像素单位、载具、无人机、防空、导弹车和建筑 point-sprite atlas。
- 合同：8 个 glyph、6 个 action、8 个 facing direction，shader 按 `glyphIndex + actionCode + facingOctant + elapsedTime` 采样动作帧；保持单 `THREE.Points` entity layer。
