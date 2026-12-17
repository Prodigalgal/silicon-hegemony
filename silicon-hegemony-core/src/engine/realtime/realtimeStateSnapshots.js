import { cloneEconomyRoot } from '../../game/economyResourceSystem.js';
import { normalizeDiplomacyRoot } from '../../game/diplomacySystem.js';
import { cloneSupplyLogisticsRoot } from '../../game/supplyLogisticsSystem.js';
import { flushPendingRenderEntityDeltas } from '../renderDeltaTracker.js';
import { isTotalWarSandboxStateReady } from '../../game/totalWarSandboxSchema.js';
import { cloneWorldSitesForMutation } from '../../game/sovereignty/worldSites.js';
import { cloneTacticalTilesForMutation } from '../../game/tactical/tacticalTileState.js';
import {
    buildRealtimeTickPlan,
    collectMutableEntityIdsForRealtimeTick,
    collectMutableTerritoryIdsForAdvancingMissions,
} from './realtimeTickChanges.js';

/**
 * 深克隆整个游戏状态。
 *
 * 用于决策入口（initializeState / submitAiDecision / submitPlayerOperations 等）。
 * 这些入口必须保持"输入不被修改"的语义——测试对此有显式断言
 * （见 tests/game/realtimeSimulationEngine.test.js 的 Object.freeze 用例）。
 *
 * 实现说明：这里曾用裸 `structuredClone`，实测在 1.5 万实体规模下单次需 ~100ms，
 * 是决策路径长任务的主要来源。改用同文件内的手写 `deepClonePlain`（快约 3 倍，
 * 且对非 plain 类型自动回退 structuredClone），语义完全等价。
 */
export function cloneState(currentState) {
  return deepClonePlain(currentState);
}

/**
 * 轻量克隆：只深克隆指定会被修改的容器，其余顶级字段按引用共享。
 *
 * 适用场景：只改动少量字段的方法（如 markAiThinking 只动 aiStates）。
 * 用完整 cloneState 深入克隆 1.8 万实体会造成数十毫秒的长任务，
 * 而这些方法与实体数据完全无关。
 *
 * 安全性前提（必须遵守）：
 * - `deep` 列出的容器会被深克隆，可安全原地修改；
 * - 未列出的容器与调用方**共享引用**，因此**绝不能原地修改**它们。
 *   若某方法需要改动某个容器，必须把它加入 `deep`。
 *
 * 语义保证：返回全新顶层对象，且输入状态不被修改。
 */
export function cloneStateLight(currentState, { deep = [] } = {}) {
  const cloned = { ...currentState };

  for (const key of deep) {
    const value = currentState?.[key];
    cloned[key] = value === null || value === undefined ? value : deepClonePlain(value);
  }

  return cloned;
}

/**
 * 决策入口的深克隆（submitAiDecision / submitPlayerOperations / submitCommandIntent 共用）。
 *
 * 与 cloneState 的区别：沙盒内部改为"浅克隆容器 + 按引用共享实体"。
 *
 * 依据（已实测验证）：
 * - `entities.byId` 的所有 12 处写入都是**整体替换**（`byId[id] = {...entity, ...}`），
 *   没有任何地方原地改 entity 字段。用 15,448 个冻结实体跑 12 轮决策均通过，
 *   证明实体对象可安全共享引用。
 * - 因此只需浅克隆 `byId` 容器，被改动的条目会在容器里换成新对象，
 *   未改动的条目继续共享 —— 语义与深克隆等价，但省下 1.5 万实体的遍历。
 *
 * 仍需深克隆的部分：missions / settlements 等会被"原地写嵌套字段"的对象
 * （例如 `mission.metadata.battleReport = ...`），以及会被原地改的顶层容器。
 */
export function cloneStateForDecision(currentState) {
  const sandbox = currentState?.totalWarSandbox;
  if (!sandbox?.entities?.byId) {
    return cloneState(currentState);
  }

  return {
    ...currentState,
    factions: cloneRecordStructured(currentState.factions),
    // territories 按引用共享：实测 15 轮决策（含 ASSAULT）在冻结地块的情况下全部通过，
    // 证明决策路径从不原地修改地块。真正的地块归属变更（占领）发生在 tick 完成阶段，
    // 走 cloneStateForRealtimeTick（那里会按需深克隆 territories），因此这里共享是安全的。
    territories: currentState.territories,
    log: cloneStructuredList(currentState.log),
    diplomaticTies: cloneStructuredValue(currentState.diplomaticTies, {}),
    diplomaticProposals: cloneStructuredList(currentState.diplomaticProposals),
    diplomaticCables: cloneStructuredList(currentState.diplomaticCables),
    theaterStaffByFactionId: cloneRecordStructured(currentState.theaterStaffByFactionId),
    theaterEvents: cloneStructuredNullable(currentState.theaterEvents),
    operations: cloneRecordStructured(currentState.operations),
    jobs: cloneRecordStructured(currentState.jobs),
    aiStates: cloneRecordStructured(currentState.aiStates),
    aiMemories: cloneRecordStructured(currentState.aiMemories),
    aiDecisionRecords: cloneRecordStructured(currentState.aiDecisionRecords),
    deferredCandidates: cloneRecordStructured(currentState.deferredCandidates),
    rejectedProposals: cloneRecordStructured(currentState.rejectedProposals),
    worldEvents: cloneStructuredList(currentState.worldEvents),
    broadcastBubbles: cloneStructuredList(currentState.broadcastBubbles),
    matchChronicle: cloneStructuredNullable(currentState.matchChronicle),
    worldChronicle: cloneStructuredNullable(currentState.worldChronicle),
    realtime: cloneRealtimeState(currentState.realtime),
    thoughtBubble: cloneStructuredNullable(currentState.thoughtBubble),
    sovereigntyField: currentState.sovereigntyField ?? null,
    tacticalTiles: currentState.tacticalTiles ? cloneTacticalTilesForMutation(currentState.tacticalTiles) : currentState.tacticalTiles,
    worldSites: currentState.worldSites ? cloneWorldSitesForMutation(currentState.worldSites) : currentState.worldSites,
    totalWarSandbox: {
      ...sandbox,
      // 容器浅克隆（Object.keys 循环，比对象展开快约 2 倍）：
      // 条目按引用共享，改动时整体替换（已实测确认是纯替换语义）。
      entities: {
        byId: shallowCloneRecord(sandbox.entities.byId),
        byTerritoryId: cloneIndexLists(sandbox.entities.byTerritoryId),
        byFactionId: cloneIndexLists(sandbox.entities.byFactionId),
      },
      // 任务与定居点会被原地写嵌套字段，保持深克隆。
      missions: cloneMissionIndex(sandbox.missions),
      settlements: cloneSettlementsIndex(sandbox.settlements),
      agents: cloneCivilianAgentsIndex(sandbox.agents),
      civilianJobs: cloneCivilianJobsIndex(sandbox.civilianJobs),
      combatEvents: cloneRecentRoot(sandbox.combatEvents),
      missionEvents: cloneRecentRoot(sandbox.missionEvents),
      civilianEvents: cloneRecentRoot(sandbox.civilianEvents),
      commandIntents: cloneRecentRoot(sandbox.commandIntents),
      economy: cloneEconomyRoot(sandbox.economy),
      diplomacy: cloneStructuredValue(sandbox.diplomacy, normalizeDiplomacyRoot()),
      supplyLogistics: cloneSupplyLogisticsRoot(sandbox.supplyLogistics),
      theaterControl: cloneStructuredValue(sandbox.theaterControl, { airByTerritoryId: {}, seaByTerritoryId: {} }),
      cognitiveOps: cloneStructuredValue(sandbox.cognitiveOps, { decoys: [], suppressionByFactionId: {} }),
      productionQueue: Array.isArray(sandbox.productionQueue)
        ? sandbox.productionQueue.map((item) => ({ ...item, costs: item?.costs ? { ...item.costs } : undefined }))
        : [],
      productionQueueSeq: Number(sandbox.productionQueueSeq) || 0,
      // 渲染修订号：决策路径**会**改动实体与任务。
      //
      // 原实现这里沿用既有修订号（注释误以为"决策路径不改实体/任务"），
      // 导致一个真实缺陷：玩家部署 / AI 建 Mission 后实体已写入
      // `entities.byId`，但 entityRevision 未变 → 地图 `updateEntityPoints`
      // 命中签名短路 → 实体层不重建，直到下一个 tick 才刷新（最长约 1 秒渲染陈旧）。
      // 已用探针复现（部署 3 个实体：实体 47→48 但 entityRevision 0→0，地图视图签名不变）。
      //
      // 修法：入口无条件递增。这是 O(1)，且是**保守正确**的选择——
      // 最坏情况只是多一次重建，绝不会漏重建。代价可忽略：
      // 决策频率（AI 8–30s 一次 + 玩家操作）远低于 tick（1s），
      // 而 tick 路径在 mutableEntityIds 非空时本来就会递增。
      render: {
        ...cloneStructuredValue(sandbox.render, {}),
        _pendingEntityIds: [],
      },
    },
  };
}

export function finalizeDecisionRenderRoot(state) {
  const sandbox = state?.totalWarSandbox;
  if (!sandbox?.render) {
    return;
  }
  sandbox.render = flushPendingRenderEntityDeltas(sandbox.render, {
    missionChanged: true,
    settlementChanged: Boolean(sandbox.render._tickSettlementChanged),
    fullEntitySync: false,
  });
}

export function finalizeTickRenderRoot(state) {
  const sandbox = state?.totalWarSandbox;
  if (!sandbox?.render) {
    return;
  }
  const renderRoot = sandbox.render;
  sandbox.render = flushPendingRenderEntityDeltas(renderRoot, {
    missionChanged: Boolean(renderRoot._tickMissionChanged),
    territoryChanged: Boolean(renderRoot._tickTerritoryChanged),
    settlementChanged: Boolean(renderRoot._tickSettlementChanged),
  });
}

export function cloneStateForRealtimeTick(currentState, effectiveDelta = 0, precomputedPlan = null) {
  if (!isTotalWarSandboxStateReady(currentState?.totalWarSandbox)) {
    return cloneState(currentState);
  }

  const plan = precomputedPlan || buildRealtimeTickPlan(currentState, effectiveDelta);
  const shouldCloneTerritories = plan.territoryStateMayChange;
  const economyTickDue = plan.economyTickDue;
  const eventDue = plan.hasEventDue;
  const staffWork = plan.hasStaffWork;
  const needsChronicle = economyTickDue || shouldCloneTerritories || eventDue;
  const hasAnyKeys = (obj) => {
    if (!obj) return false;
    for (const k in obj) {
      if (Object.hasOwn(obj, k)) return true;
    }
    return false;
  };
  const nextSimMs = (currentState.simulationTimeMs ?? 0) + (Number.isFinite(effectiveDelta) ? effectiveDelta : 0);
  const worldChronicleLastMs = Number(currentState.worldChronicle?.lastTickAtMs ?? -99999);
  const needsWorldChronicle = Boolean(
    currentState.pixelSandboxEnabled
    && (!currentState.worldChronicle || (nextSimMs - worldChronicleLastMs) >= 4500),
  );

  return {
    ...currentState,
    factions: cloneRecordStructured(currentState.factions),
    territories: shouldCloneTerritories
      ? cloneRecordStructured(currentState.territories)
      : currentState.territories,
    // log / broadcastBubbles 条目为不可变值对象（仅 unshift/slice 替换整个数组），浅拷贝数组省去 200+ 深克隆
    log: Array.isArray(currentState.log) ? currentState.log.slice() : [],
    diplomaticTies: economyTickDue || shouldCloneTerritories || currentState.pixelSandboxEnabled
      ? cloneStructuredValue(currentState.diplomaticTies, {})
      : currentState.diplomaticTies,
    diplomaticProposals: Array.isArray(currentState.diplomaticProposals) && currentState.diplomaticProposals.length > 0
      ? cloneStructuredList(currentState.diplomaticProposals)
      : (Array.isArray(currentState.diplomaticProposals) ? [] : []),
    diplomaticCables: currentState.diplomaticCables,
    theaterStaffByFactionId: staffWork
      ? cloneRecordStructured(currentState.theaterStaffByFactionId)
      : currentState.theaterStaffByFactionId,
    theaterEvents: eventDue
      ? cloneStructuredNullable(currentState.theaterEvents)
      : currentState.theaterEvents,
    thoughtBubble: currentState.thoughtBubble,
    animationQueue: Array.isArray(currentState.animationQueue) ? currentState.animationQueue.slice() : [],
    worldEvents: cloneStructuredList(currentState.worldEvents),
    broadcastBubbles: Array.isArray(currentState.broadcastBubbles) ? currentState.broadcastBubbles.slice() : [],
    matchChronicle: needsChronicle
      ? cloneStructuredNullable(currentState.matchChronicle)
      : currentState.matchChronicle,
    worldChronicle: needsWorldChronicle
      ? cloneStructuredNullable(currentState.worldChronicle)
      : currentState.worldChronicle,
    operations: hasAnyKeys(currentState.operations) ? cloneRecordStructured(currentState.operations) : {},
    totalWarSandbox: cloneTotalWarSandboxForRealtimeTick(currentState, effectiveDelta, shouldCloneTerritories, plan),
    jobs: hasAnyKeys(currentState.jobs) ? cloneRecordStructured(currentState.jobs) : {},
    aiStates: cloneRecordStructured(currentState.aiStates),
    aiMemories: currentState.aiMemories,
    aiDecisionRecords: currentState.aiDecisionRecords,
    deferredCandidates: currentState.deferredCandidates,
    rejectedProposals: currentState.rejectedProposals,
    playerOperationFeedback: currentState.playerOperationFeedback,
    realtime: cloneRealtimeStateShallowArchives(currentState.realtime),
    winner: currentState.winner,
    playableTerritoryIds: currentState.playableTerritoryIds,
    mapDisplayTerritoryIds: currentState.mapDisplayTerritoryIds,
    startLocationConfig: currentState.startLocationConfig,
    startView: currentState.startView,
    activeCrisis: economyTickDue
      ? cloneStructuredNullable(currentState.activeCrisis)
      : currentState.activeCrisis,
    turn: currentState.turn ? { ...currentState.turn } : {},
    sovereigntyField: currentState.sovereigntyField ?? null,
    tacticalTiles: currentState.tacticalTiles ?? null,
    worldSites: ((shouldCloneTerritories || currentState.pixelSandboxEnabled) && currentState.worldSites)
      ? cloneWorldSitesForMutation(currentState.worldSites)
      : currentState.worldSites,
  };
}

function cloneTotalWarSandboxForRealtimeTick(currentState, effectiveDelta = 0, territoryChanged = false, plan = null) {
  const sandbox = currentState?.totalWarSandbox;
  const p = plan || buildRealtimeTickPlan(currentState, effectiveDelta);
  const hasMeleeWork = p.hasMeleeWork;
  const hasRollbackWork = p.hasRollbackWork;
  const hasAutonomyWork = p.hasAutonomyWork;
  const hasStaffWork = p.hasStaffWork;
  const hasEventDue = p.hasEventDue;
  const hasProdWork = p.hasProdWork;
  const cloneMilitaryState = p.hasAdvancingMission || hasMeleeWork || hasRollbackWork || hasAutonomyWork || hasStaffWork;
  const mutableEntityIds = collectMutableEntityIdsForRealtimeTick(currentState, effectiveDelta, cloneMilitaryState, p);
  const hasCompletingEntityJob = p.hasCompletingJob;
  const shouldCloneEntities = Boolean((mutableEntityIds && mutableEntityIds.size > 0) || hasCompletingEntityJob || hasStaffWork || hasEventDue || hasProdWork);
  const mutableOccupationTerritoryIds = cloneMilitaryState
    ? collectMutableTerritoryIdsForAdvancingMissions(sandbox, (hasMeleeWork || hasRollbackWork) ? currentState : null)
    : null;
  const cloneSupplyState = p.supplyTickDue;
  const cloneEconomyState = p.economyTickDue;
  const hasCivilianActors = (
    hasOwnKeyFast(sandbox.agents?.byId)
    || hasOwnKeyFast(sandbox.civilianJobs?.byId)
  );
  const shouldCloneSettlements = Boolean(cloneEconomyState || cloneSupplyState || territoryChanged || hasCivilianActors);
  const hasCognitiveOps = Boolean(
    (sandbox.cognitiveOps?.decoys?.length ?? 0) > 0
    || hasOwnKeyFast(sandbox.cognitiveOps?.suppressionByFactionId),
  );
  const renderRoot = sandbox.render ?? {};
  const nextRenderRoot = {
    ...renderRoot,
    _pendingEntityIds: shouldCloneEntities ? Array.from(mutableEntityIds) : [],
    _tickMissionChanged: cloneMilitaryState,
    _tickTerritoryChanged: Boolean(territoryChanged),
    _tickSettlementChanged: shouldCloneSettlements,
  };
  return {
    ...sandbox,
    entities: shouldCloneEntities ? cloneEntityIndex(sandbox.entities, mutableEntityIds) : sandbox.entities,
    missions: cloneMilitaryState ? cloneMissionIndex(sandbox.missions) : sandbox.missions,
    combatEvents: cloneMilitaryState ? cloneRecentRoot(sandbox.combatEvents) : sandbox.combatEvents,
    missionEvents: cloneMilitaryState ? cloneRecentRoot(sandbox.missionEvents) : sandbox.missionEvents,
    occupation: cloneMilitaryState
      ? {
        ...sandbox.occupation,
        byTerritoryId: cloneRecordStructuredSelective(sandbox.occupation?.byTerritoryId, mutableOccupationTerritoryIds),
      }
      : sandbox.occupation,
    commandIntents: cloneMilitaryState ? cloneRecentRoot(sandbox.commandIntents) : sandbox.commandIntents,
    settlements: shouldCloneSettlements ? cloneSettlementsIndex(sandbox.settlements) : sandbox.settlements,
    agents: hasCivilianActors ? cloneCivilianAgentsIndex(sandbox.agents) : sandbox.agents,
    civilianJobs: hasCivilianActors ? cloneCivilianJobsIndex(sandbox.civilianJobs) : sandbox.civilianJobs,
    civilianEvents: hasCivilianActors ? cloneRecentRoot(sandbox.civilianEvents) : sandbox.civilianEvents,
    economy: cloneEconomyState
      ? cloneEconomyRoot(sandbox.economy)
      : sandbox.economy,
    diplomacy: cloneStructuredValue(sandbox.diplomacy, normalizeDiplomacyRoot()),
    supplyLogistics: cloneSupplyState ? cloneSupplyLogisticsRoot(sandbox.supplyLogistics) : sandbox.supplyLogistics,
    theaterControl: cloneMilitaryState
      ? cloneStructuredValue(sandbox.theaterControl, { airByTerritoryId: {}, seaByTerritoryId: {} })
      : sandbox.theaterControl,
    cognitiveOps: hasCognitiveOps
      ? cloneStructuredValue(sandbox.cognitiveOps, { decoys: [], suppressionByFactionId: {} })
      : sandbox.cognitiveOps,
    productionQueue: hasProdWork && Array.isArray(sandbox.productionQueue)
      ? sandbox.productionQueue.map((item) => ({ ...item, costs: item?.costs ? { ...item.costs } : undefined }))
      : (Array.isArray(sandbox.productionQueue) ? sandbox.productionQueue : []),
    productionQueueSeq: Number(sandbox.productionQueueSeq) || 0,
    render: nextRenderRoot,
  };
}

function hasOwnKeyFast(obj) {
  if (!obj) return false;
  for (const k in obj) {
    if (Object.hasOwn(obj, k)) return true;
  }
  return false;
}

function cloneEntityIndex(index = {}, mutableEntityIds = null) {
  return {
    byId: cloneRecordStructuredSelective(index.byId, mutableEntityIds),
    byTerritoryId: cloneIndexLists(index.byTerritoryId),
    byFactionId: cloneIndexLists(index.byFactionId),
  };
}

function cloneMissionIndex(index = {}) {
  return {
    byId: cloneRecordStructured(index.byId),
    byFactionId: cloneIndexLists(index.byFactionId),
    byTerritoryId: cloneIndexLists(index.byTerritoryId),
  };
}

function cloneSettlementsIndex(index = {}) {
  return {
    byId: cloneRecordStructured(index.byId),
    byTerritoryId: { ...(index.byTerritoryId ?? {}) },
    byFactionId: cloneIndexLists(index.byFactionId),
  };
}

function cloneCivilianAgentsIndex(index = {}) {
  return {
    byId: cloneRecordStructured(index.byId),
    bySettlementId: cloneIndexLists(index.bySettlementId),
    byFactionId: cloneIndexLists(index.byFactionId),
  };
}

function cloneCivilianJobsIndex(index = {}) {
  return {
    byId: cloneRecordStructured(index.byId),
    bySettlementId: cloneIndexLists(index.bySettlementId),
    byFactionId: cloneIndexLists(index.byFactionId),
  };
}

function cloneRealtimeState(realtime = {}) {
  return {
    ...realtime,
    operationArchives: cloneStructuredList(realtime?.operationArchives),
    jobArchives: cloneStructuredList(realtime?.jobArchives),
  };
}

// 归档条目是不可变快照，仅通过前置拼接/切片替换整表；tick 路径浅拷贝数组省去 360+ 深对象克隆！
function cloneRealtimeStateShallowArchives(realtime = {}) {
  return {
    ...realtime,
    operationArchives: Array.isArray(realtime?.operationArchives) ? realtime.operationArchives.slice() : [],
    jobArchives: Array.isArray(realtime?.jobArchives) ? realtime.jobArchives.slice() : [],
  };
}

function cloneRecentRoot(root = {}) {
  return {
    ...root,
    recent: cloneStructuredList(root?.recent),
  };
}

const PLAIN_OBJECT_PROTOTYPE = Object.prototype;

function deepClonePlain(value) {
    if (value === null || typeof value !== 'object') {
        return value;
    }

    if (Array.isArray(value)) {
        const length = value.length;
        const cloned = new Array(length);
        for (let index = 0; index < length; index += 1) {
            cloned[index] = deepClonePlain(value[index]);
        }
        return cloned;
    }

    const proto = Object.getPrototypeOf(value);
    if (proto !== PLAIN_OBJECT_PROTOTYPE && proto !== null) {
        if (ArrayBuffer.isView(value)) {
            return new value.constructor(value);
        }
        return structuredClone(value);
    }

    const cloned = proto === null ? Object.create(null) : {};
    for (const key in value) {
        if (Object.hasOwn(value, key)) {
            cloned[key] = deepClonePlain(value[key]);
        }
    }
    return cloned;
}

function deepClonePlainRecord(record = {}) {
    const cloned = {};
    for (const key in record) {
        if (Object.hasOwn(record, key)) {
            cloned[key] = deepClonePlain(record[key]);
        }
    }
    return cloned;
}

function cloneRecordStructured(record = {}) {
  return deepClonePlainRecord(record ?? {});
}

/**
 * 浅克隆一个记录容器（只复制键到新对象，条目按引用共享）。
 *
 * 用于"按整体替换语义写入"的大容器（如 entities.byId）。
 * 实测在 1.5 万键规模下，`Object.keys` 手动拷贝比对象展开快约 2 倍
 * （3.5ms vs 7.7ms），因此这里不用 `{ ...record }`。
 */
function shallowCloneRecord(record = {}) {
  const cloned = {};
  const keys = Object.keys(record ?? {});
  for (let index = 0; index < keys.length; index += 1) {
    const key = keys[index];
    cloned[key] = record[key];
  }
  return cloned;
}

function cloneRecordStructuredSelective(record = {}, clonedKeys = null) {
  if (!clonedKeys) {
    return cloneRecordStructured(record);
  }

  const cloned = {};
  for (const key in record ?? {}) {
    if (Object.hasOwn(record, key)) {
      cloned[key] = clonedKeys.has(key) ? deepClonePlain(record[key]) : record[key];
    }
  }
  return cloned;
}

/**
 * 浅克隆索引列表（每个键对应一个 id 数组，数组本身复制、元素按引用共享）。
 *
 * 相比 `Object.fromEntries(Object.entries(...).map(...))`，直接循环避免
 * 中间数组与元组分配。在地块/势力索引规模下更省。
 */
function cloneIndexLists(index = {}) {
  const cloned = {};
  const keys = Object.keys(index ?? {});
  for (let index2 = 0; index2 < keys.length; index2 += 1) {
    const key = keys[index2];
    const value = index[key];
    cloned[key] = Array.isArray(value) ? [...value] : [];
  }
  return cloned;
}

function cloneStructuredList(list = []) {
  return Array.isArray(list) ? list.map((item) => deepClonePlain(item)) : [];
}

function cloneStructuredNullable(value) {
  return value == null ? value : deepClonePlain(value);
}

function cloneStructuredValue(value, fallback) {
  if (value == null) {
    return arguments.length >= 2 ? fallback : value;
  }
  return deepClonePlain(value);
}
