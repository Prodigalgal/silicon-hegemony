# 运行时与物理引擎选择

继续使用 Core 和 Three.js 客户端。Godot 作为可选的离线验证工具。当前游戏启动、联机、生成存档和生产构建都不需要 Godot 或 Unreal。

## 浏览器刚体物理

Core 和 WebGL 共用 Rapier 3D 确定性构建，WASM 随前端发布。散落箱、人物布偶、载具残骸与碎片用独立的固定步世界。碰撞地形与画面共用高度采样，地形分片在附近物体移除后回收。卸货箱最多保留 48 个，其模型尺寸和碰撞尺寸沿用货运配置。

Core 在固定仿真步中用 Rapier 推进弹道位移、空投刚体和地面单位接触。目标归属、库存结算、时间、航路、路面可通行性和状态转换仍由玩法模块负责。地面单位碰撞按俯视地面平面约束求解，行驶控制、轮胎悬挂、船舶和飞机动力、地形边界和部分特效仍保留原方法。当前拆分允许按系统替换这些求解，并为原存档重建临时物理对象。

## 选择依据

- 项目继续支持浏览器、本地单机和关闭外部 AI 时的仿真。Core 按 20 Hz 步进，单位数组上限为 1,800。上限只代表容量，无法用它推断同屏帧率。WebGL 按渲染时刻在两个仿真状态之间插值。
- `silicon-hegemony-core/src/game` 中的物流、AI、成本和单位身份由仿真维护。地形采样、程序化网格、着色器骨骼和实例缓冲在 WebGL 侧。换渲染器还要重新实现这些绑定、选中反馈和输入，并验证历史存档、回放和联机一致性。
- Godot 可作为独立客户端或制作工具。其 [Web 导出](https://docs.godotengine.org/en/stable/tutorials/export/exporting_for_web.html)使用兼容渲染器和 WebGL 2。官方 [VehicleBody3D 指南](https://docs.godotengine.org/en/stable/classes/class_vehiclebody3d.html)提示精细车辆动力学仍需要专门实现。
- Unreal 更适合在独立高画质客户端上验证复杂角色和近景刚体。可先评估 [Control Rig 全身 IK](https://dev.epicgames.com/documentation/unreal-engine/control-rig-full-body-ik-in-unreal-engine?lang=en-US) 和 [Chaos Vehicles](https://dev.epicgames.com/documentation/unreal-engine/chaos-vehicles)。[UE 5.9 的浏览器目标](https://www.unrealengine.com/news/unreal-engine-5-9-is-now-available)仍为实验性功能，使用移动渲染路径。[Pixel Streaming](https://dev.epicgames.com/documentation/unreal-engine/pixel-streaming-in-unreal-engine?lang=en-US)需要主机运行 Unreal 并把画面传给浏览器，会引入主机容量、连接延迟与离线使用的约束。[UE6 路线图](https://www.unrealengine.com/news/the-road-to-ue-6)将抢先体验目标设在 2027 年底。正式切换前需要重新核对。
 
## 可复现的 Godot 验证

在本目录的上一级运行 `npm run probe:godot`。使用本机的 `godot`，也可以用 `GODOT_BIN` 指向命令行程序。测试只在临时目录生成项目、GLB 和行驶数据，完成后清理。无需浏览器导出模板。验证脚本在 `scripts/engine-probe`。

| 检查 | 本机 Godot 4.6.3 结果 | 解释 |
| --- | --- | --- |
| 静态外观 | 导入 6 个网格、3,856 个三角形 | 使用实际木轮马车、车夫、马腿和粮捆。计数一致，未验证两种渲染器的光照和材质一致 |
| 车身位移 | 121 个时刻，最大误差低于 0.001 毫米 | 用 Core 预先生成 6 秒位置和朝向，用 AnimationPlayer 重放并核对车身原点和前方一点。只测关键帧，未替换游戏仿真 |
| 骨骼与动作 | 导出前 7,764 个带关节标记的顶点，直接导入后 0 根标准骨骼、0 条内置动画 | 内置模型在运行时通过顶点属性及着色器变形。导入 GLB 不会自动重建这些逻辑。若采用其他客户端，需转换为标准骨骼动画或重写关节求解和实例数据上传 |
| 独立落箱 | 0.40 × 0.32 × 0.40 米箱体，中心从 1.6 米下落，60 Hz 运行 180 步 | 默认 Jolt 设置下箱底低于地面约 20 毫米。临时项目将 [penetration_slop](https://docs.godotengine.org/en/4.6/classes/class_projectsettings.html#class-projectsettings-property-physics-jolt-physics-3d-simulation-penetration-slop) 调到 0.002 米后约为 2 毫米。这只测一个碰撞体，不代表大规模稳定性 |

未执行 Godot Web 导出、Unreal 编译或不同引擎间的帧率对比。无窗口模式的物理和数据回放无法证明最终画面质量。

## 后续接入条件

1. 当前动作继续按任务进度、身体尺寸、道路弧长、地面和支撑面求解。同一动作产生的库存转移、人员状态与通行判定只由 Core 确认。渲染帧率和相机距离不能改变结算。
2. 确认有大量相互堆叠的物体、关节碰撞或翻覆需求时，先在近景验证独立刚体求解器。用相同路径、相同可见单位量和相同硬件记录帧时间分位数、固定步耗时、内存及接触误差。无人观看的区域仍由低成本仿真推进，涉及玩法的结果需要单独设计权威结算和快照。
3. 若独立桌面客户端成为主交付形式，或同一场景在现有方案下持续无法满足画质和性能要求，再比较 Godot 和 Unreal 的完整可运行样例。样例必须覆盖载入同一局、实体身份、手脚与货箱接触、车辆转向、断开外部 AI、命令回传与暂停恢复。
