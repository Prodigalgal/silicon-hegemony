# 硅基霸权 3D 美术资产接入规范（Art Asset Pipeline）

本目录用于放置外部 3D 模型资产（`.glb` / `.gltf`）。渲染系统与玩法内核已完全解耦——美术团队无需修改任何渲染或逻辑代码，只需导出规范 `.glb` 并在 [`../art-manifest.json`](../art-manifest.json) 中将对应 `assetId` 改为 `"source": "gltf"` 即可热替换！

## 1. 坐标系与尺寸标准
- **朝向**：`+Z` 为模型正前方，`+Y` 为正上方，底部严格贴地于 `Y = 0`。
- **写实色彩规范**：主体采用写实 PBR 原色（底色或顶点色），势力徽记/旗帜/饰条仅占整机面积的 10%–25% 并归入 `accent`（建筑）或 `hull`（体素单位）槽位。
- **性能预算（InstancedMesh 合批零额外 DrawCall）**：
  - 士兵/步兵单位：≤ 400 三角面
  - 坦克/火炮/马拉木车/卡车/无人机：≤ 1,200 三角面
  - 建筑/首都地标：≤ 2,500 三角面

## 2. 槽位命名规范（Blender Object / Mesh Name）
导出 `.glb` 时，将子网格按如下前缀命名，加载器 (`src/assets/gltfBundleLoader.js`) 会自动合批拆分并驱动独立动画（如飞炮塔、兵器脱手、马腿小跑）：

| Schema | 适用对象 | 必需槽位命名（前缀） | 可选槽位 | 动态演出用途 |
| :--- | :--- | :--- | :--- | :--- |
| `unit_voxel` | 所有兵种 (`unit.*`) | `hull_*`、`accent_*`、`dark_*` | — | 坦克/火炮 `accent` 用于独立炮塔旋转与摧毁飞炮塔；`dark` 用于步兵/骑兵阵亡脱手武器与履带 |
| `site_pbr` | 所有建筑设施 (`site.*`) | `natural_*`、`accent_*` | `glow_*` | `natural` 保留写实原色（自动烘焙顶点色）；`accent` 按阵营染色；`glow` 自发光点缀 |
| `vehicle_tri` | 卡车/火车/运输机/无人机/宏观编组 | `primary_*`、`secondary_*`、`accent_*` | — | `primary` 阵营涂装；`secondary` 写实深色结构；`accent` 车灯/雷达/舱盖高亮 |
| `horse_cart` | 原始/古典马拉木轮大车 (`convoy.cart.wooden`) | `primary_*`、`secondary_*`、`accent_*`、`horseLegsA_*`、`horseLegsB_*`、`cargoGrain_*`、`cargoMaterials_*`、`cargoAmmo_*`、`cargoTrade_*`、`cargoRefugee_*` | — | `horseLegsA/B` 驱动对角小跑动画；5 个 `cargo*` 槽位按实时运输货种自动切换 |
| `airdrop_crate` | 空投降落伞物资箱 (`convoy.airdrop.crate`) | `crate_*`、`parachute_*`、`beacon_*` | — | `parachute` 在空投飘落段展开并随风摆动；落地后收起降落伞并亮起 `beacon` 信号标待士兵领取 |

## 3. 在 `art-manifest.json` 中替换示例
```json
{
  "assets": {
    "unit.tank.modern": {
      "source": "gltf",
      "schema": "unit_voxel",
      "url": "/assets/models/units/mbt_tank.glb",
      "transform": { "scale": 1.0, "rotationY": 0, "offsetY": 0 }
    }
  },
  "vfxProfiles": {
    "units": {
      "modern_armor": {
        "partPopVyBase": 3.1,
        "wreckDurationSec": 6.0
      }
    }
  }
}
```
若指定 `.glb` 文件尚未放置或损坏，`ArtAssetRegistry` 会自动无损回退至内置程序化模型，绝不会导致白屏或崩溃。
