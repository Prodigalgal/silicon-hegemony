# 架构重设计：面向 244Hz 的数据流与渲染数据平面

- 日期：2026-11-13
- 状态：implementation
- 目标：单帧 CPU 预算 ≤ 4.1ms（244Hz），且与模拟规模解耦

## 一、问题诊断（实测，非推测）

用 CDP CPU profiler 采样主线程（dev 下函数名可读），关键结论：

| 项目 | 占比 | 性质 |
|---|---|---|
| `(idle)` | 23.1% | 并非全程阻塞 |
| `cloneState @ RealtimeSimulationEngine.js:125` | **8.7%** | 每 tick/决策全量深克隆 |
| `buildTotalWarEntityRenderSignature` | 3.2% | 18k 实体签名 |
| `compareMapV3EntityRenderOrder` | 3.1% | 实体排序比较 |
| `buildMapV3EntityPointBuffers` | 2.5% | 缓冲重建 |
| `buildMapV3EntitySignature` | 2.5% | **又一次**同样遍历 |
| `finalizeProperty @ immer.mjs` | 2.5% | Immer 深度冻结 |
| `buildTotalWarDescriptorSignature` | 1.7% | 第三次同类遍历 |
| `createElement @ react.development.js` | **0.9%** | React 本体 |

**React 合计约 2%**。真实 GPU 下暂停时 frameP50 = **17ms（60fps）**，
证明渲染与 React 都不是瓶颈；运行中的卡顿全部来自模拟 tick 阻塞主线程。

### 根因链

```mermaid
flowchart TD
    A["模拟状态住在 Redux 内"] --> B["Immer autoFreeze 递归冻结整棵树"]
    B --> C["引擎无法原地修改"]
    C --> D["每 tick 必须产出全新不可变树<br/>cloneState 8.7%"]
    D --> E["对象图持续增长"]
    E --> F["Immer finalize 2.5%"]
    A --> G["地图每帧重算 8 个签名<br/>每个 Object.values().sort().join()"]
    G --> H["~15%"]
    D --> I["GC 压力"]
```

**结论：性能问题 100% 在数据流，不在数据模型。** 换专业引擎无法解决
"18k 实体被遍历 8 次"和"每 tick 全量深克隆"这两个纯 CPU 成本。

## 二、目标架构

核心思想：**把"世界模拟"与"UI/渲染"彻底解耦，各自用最适合的数据结构。**

```mermaid
flowchart LR
    subgraph WS["WorldStore（可变，React 之外）"]
        E["entities / territories / settlements<br/>原地可变，无冻结"]
        V["version counters + dirty flags"]
    end
    subgraph S["模拟层"]
        T["Simulation tick 1Hz<br/>原地修改 WorldStore"]
    end
    subgraph R["渲染层"]
        DP["RenderDataPlane SoA<br/>TypedArray，增量更新"]
        MR["Three.js runtime<br/>每帧只读 buffer"]
    end
    subgraph U["UI 层"]
        RX["Redux：仅 UI 状态<br/>+ 节流投影"]
        HUD["React HUD 面板"]
    end
    T -->|"原地写 + bump version"| E
    E --> V
    V -->|"版本变化才重建"| DP
    DP -->|"零分配"| MR
    E -->|"1Hz 节流投影"| RX
    RX --> HUD
```

### 三条关键设计

**1. 模拟状态移出 Redux（消除 8.7% + 2.5%）**

`WorldStore` 持有可变 `totalWarSandbox`。引擎**原地修改**，不再克隆、不再冻结。
Redux 只保留 UI 状态，以及一个 1Hz 更新的**轻量投影**（HUD 需要的汇总数字）。

保持 `totalWarSandbox` 的**语义形状不变**——这样 26 个测试文件、
所有 `*System.js` 子系统、存档 normalize 契约全部继续有效。改动的是
"它住在哪、怎么被写入"，不是"它长什么样"。

**2. 版本号取代 8 个签名（消除 ~15%）**

每次 mutate 时 bump 对应版本号：

```js
world.markDirty('entities');  // version.entities++
world.markDirty('territories');
```

地图每帧只比较版本号（整数比较，O(1)），而非重新遍历 18k 实体拼字符串。
8 个 signature builder 从"每帧全量计算"变为"版本变化时才重建"。

**3. SoA 渲染数据平面（消除每帧扫描 + GC 压力）**

`RenderDataPlane` 用 TypedArray 存渲染所需字段：

```text
positions  Float32Array(n * 3)   // x, y, z
colors     Float32Array(n * 3)
scalars    Float32Array(n * 4)   // glyphIndex, hpRatio, stateCode, actionCode
count      number
```

只在实体**新增/删除/字段变化**时增量更新对应 slot，Three.js 直接读
`BufferAttribute`。渲染路径零对象分配、零遍历。

## 三、为什么保留 React

- 实测占 2%，且地图/模拟都不在 React 内（V3 runtime 是纯 `import * as THREE`）
- React 只负责低频 HUD（日志、面板、对话框）
- 移除它需重写全部 UI，收益 2%，风险高

**保留 React，但把它从热路径上彻底移开**——这才是正确的解耦，而非替换框架。

## 四、为什么不需要专业引擎

| 需求 | 现状 | 换引擎能否改善 |
|---|---|---|
| GPU 渲染 | 已是纯 Three.js，GPU 下 60fps | 否 |
| 物理/战斗 | 纯 JS 数值结算 | 否 |
| 每帧 8 次全量遍历 | 架构问题 | **否（引擎无关）** |
| 每 tick 全量深克隆 | Immer 冻结导致 | **否（引擎无关）** |

换 Unity/Godot 只会新增 wasm 边界开销并丢掉 400 项测试 + 20 个 smoke 脚本。

## 五、实施阶段

### Phase 1 尝试结果（2026-11-13，负面结论）

新增 `src/engine/worldVersionTracker.js`（`WorldVersionTracker` + `buildReferenceVersionSnapshot`），
在 `WorldMapV3Runtime.update()` 加版本门控。**实测命中率：**

| 门控方式 | 结果 |
|---|---|
| 逐层引用门控（视觉层/实体层分别判断） | territorySkips **96%** 命中；entitySkips 仅 **12%** |
| 保守整体门控（所有域未变才跳过） | `updates: 25, skips: 0` —— **0% 命中** |

**为什么失败（关键数据）**：
1. `entities.byId` 的引用**每 tick 都变**——`RealtimeSimulationEngine.js:168-173` 只要
   `mutableEntityIds.size > 0`（真实运行中几乎每 tick 都有 AI 决策/任务推进）就
   调 `cloneEntityIndex` 重建整个索引。
2. `settlements`/`civilianJobs`/`civilianEvents`/`diplomacy` 每 tick 被**无条件重建**。
3. 因此"世界未变化"这个前提在真实负载下**永不成立**。

**另一个关键测量**：单次遍历 18,700 实体做轻量哈希就需 **5.54ms**，
已超过 244Hz 的 4.1ms 帧预算。这说明**任何每帧 O(n) 全量扫描都不可接受**，
必须做到 O(1) —— 这从数据上排除了"低成本绕过 Immer"的可能。

**结论**：门控类优化在此架构下无效。**必须直接消除变化的成本**，即进入 Phase 2：
把模拟状态移出 Redux 冻结边界，让引擎原地修改、写入方显式标记脏版本。
Phase 1 保留的 `WorldVersionTracker` 与 `gateStats` 诊断计数器将作为 Phase 2 的基础设施。

#### 过程中发现的两个陷阱（供后续参考）

- **构建 + lint + 400 单测全通过，仍可能让游戏崩溃**：一次插入常量到错误位置导致
  `SNAPSHOT_KEYS is not defined`，整个游戏白屏——单测不渲染地图，只有真实浏览器验证能发现。
- **同时运行 dev server 与 prod server 会让帧率测量失真**：dev server 累计 429s CPU
  与 prod 争抢，使 p95 RAF 从 50ms 恶化到 333ms，容易被误判为代码回归。测帧率前必须独占 CPU。

### Phase 1 附带修复（有效）

`totalWarSandboxCivilianSystem.syncSettlementOwnership` 原先每 tick **无条件**写
所有定居点的 `updatedAtMs`（该字段只写不读）。已改为**条件写入**——仅在
factionId/population/expansionPressure 真正变化时才写。这消除了"每 tick 全量变脏"的
人为因素，为后续 Phase 2 铺路。（注意：仅此不足以让引用稳定，因为引擎在克隆阶段
无条件重建 settlements 索引，与内容无关。）

### Phase 2 实施结果（2026-11-13，已完成部分）

按"实测驱动、逐项验证等价性"推进，成果如下：

| 改动 | 前 | 后 | 说明 |
|---|---|---|---|
| `cloneState` 改用 `deepClonePlain` | 101.6ms | 29.9ms | 裸 `structuredClone` 是唯一漏网的；手写版快 3.1x |
| `markAiThinking` / `markAiFailure` 改轻量克隆 | ~55ms | **0.03ms** | 只改 aiStates/记录，不碰 1.5 万实体 |
| 决策入口 `cloneStateForDecision` | 66ms | **13.2ms** | 沙盒内改为「浅克隆容器 + 按引用共享实体」 |
| 实体/任务签名改数值哈希 | 32.4ms | **0.2ms** | 取代 `Object.values().sort().map().join(':')` |
| 引擎维护 `render.entityRevision` | — | O(1) | 引擎已知实体是否变化，无需渲染侧再扫描 |
| `indexWorldEntities` 增量化 | 13.4ms | 增量 | 只改 1 个实体不再重建 1.5 万索引 |

**端到端效果**（生产构建，55 秒真实浏览器观察）：
- 长任务总时长 **26.8s → 17.1s（-36%）**
- 最大单任务 **935ms → 690ms**
- CPU profiler 中 `cloneState` **已完全消失**（原 8.7%）

**验证等价性的手段（关键）**：
1. **冻结输入探针**：把 15,448 个实体与 3,000 个地块 `Object.freeze` 后跑 12–15 轮决策，
   全部通过 → 证明引擎对实体/地块是**纯替换语义**，可安全共享引用。
2. **同输入双跑比对**：同一输入的深拷贝分别跑两次，逐字段 JSON 比对完全一致。
3. **索引等价性**：增量索引与全量重建在「状态变更 / 跨地块迁移 / 终态」三场景下逐字段一致。

**过程中被测试拦下的真实缺陷**：
`_queueWorldEvent` 在 dedupe 命中时会**原地修改已有事件对象**（`repeatCount++`）。
我最初把 `worldEvents` 列为浅克隆，导致写入泄漏到输入状态，
被既有测试 `world event dedupe 会合并短时间重复 AI failure` 捕获。已改为深克隆。

### Phase 3 剩余工作（渲染数据平面）

CPU profiler 归因显示，Phase 2 后剩余热点**全部是地图层的全量遍历**：
`hashEntityRenderState` 5.3%、`buildMapV3EntityPointBuffers` 3.4%、
`compareMapV3EntityRenderOrder` 2.8%、`buildTotalWarDescriptorSignature` 2.7%。
它们仍在每帧扫描 1.8 万实体。

Phase 3 目标：`RenderDataPlane` 用 TypedArray 承载渲染字段，
由引擎在写入时**增量更新对应 slot**，地图只读 buffer、零遍历零分配。


## 六、验证口径（含测量局限）

**必须诚实说明的局限**：headless Chromium 的 `requestAnimationFrame` 被 vsync
锁在 60Hz（实测 p50 17ms），**无法在本机验证真实 244Hz 帧率**。

因此采用可验证的代理指标：

- **每帧 CPU 耗时**（`performance.now()` 包裹测量）≤ 4.1ms → 244Hz 有余量
- **长任务数量**（Long Task API，>50ms 的阻塞任务）= 0
- **每帧分配**（`performance.measureUserAgentSpecificMemory` 或堆增长）趋近 0
- **draw calls / triangles** 不退化

这两项加在一起，才能支撑"能否跑 244Hz"的结论。
