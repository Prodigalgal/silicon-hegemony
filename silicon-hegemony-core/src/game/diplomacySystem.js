/**
 * @file diplomacySystem.js
 * @description 实时制外交状态与战争目标。
 *
 * 背景：此前游戏没有任何"战争/和平"状态——任意势力可以自由攻击任意相邻地块，
 * 本地规则与 LLM 都按"相邻非己方可打"决策。这使外交失去意义，也让战争缺少宣战、停火、目标这些层次。
 *
 * 本模块引入：
 * - 势力两两关系状态：peace / tension / war / ceasefire
 * - 战争目标：每场战争有具体目标与进度，达成或战损过高可停火
 * - 宣战/停火的状态转移与事件
 *
 * 设计原则：
 * - 状态是唯一真相，派生查询都从它计算，避免多处缓存漂移。
 * - 与既有 `diplomaticTies`（互不侵犯/贸易协定）分工：ties 表达条约，本模块表达敌对关系。
 * - 所有转移都产生可读原因，供 UI 与 AI 解释。
 */

import { queueWorldEvent } from '../engine/realtime/realtimeWorldEvents.js';
import { describeCivicTradePolicy } from './civicTradePolicy.js';
import { BROADCAST_CATEGORIES, recordBroadcastBubble } from './broadcastBubbles.js';
import {
    CHRONICLE_CATEGORIES,
    incrementFactionChronicleStat,
    recordChronicleMilestone,
} from './matchChronicleAnalytics.js';

export const DIPLOMACY_STATES = Object.freeze({
    PEACE: 'peace',
    TENSION: 'tension',
    WAR: 'war',
    CEASEFIRE: 'ceasefire',
});

export const WAR_GOAL_TYPES = Object.freeze({
    BORDER: 'border',
    RESOURCE: 'resource',
    FACILITY_STRIKE: 'facility_strike',
    DEFENSE: 'defense',
    DETERRENCE: 'deterrence',
});

/** 关系紧张度阈值：达到后进入 tension，为宣战积累合法性。 */
export const TENSION_THRESHOLD = 45;
/** 宣战所需的紧张度（低于此值强行宣战会带来额外外交代价）。 */
export const WAR_DECLARATION_TENSION_THRESHOLD = 30;
/** 停火默认持续时长（模拟毫秒）。 */
export const CEASEFIRE_DURATION_MS = 120000;
/** 战损比达到该值后，AI 倾向接受停火。 */
export const CEASEFIRE_LOSS_RATIO = 1.6;

export function createEmptyDiplomacyRoot() {
    return {
        // 关系以 `${a}::${b}` 为键（势力 id 排序后拼接），保证对称且不重复。
        relations: {},
        warGoals: {},
        civicTradePauses: {},
        recentEvents: [],
        lastTickAtMs: null,
    };
}

export function isDiplomacyRootReady(input) {
    return Boolean(
        input
        && typeof input === 'object'
        && !Array.isArray(input)
        && input.relations
        && typeof input.relations === 'object'
        && Array.isArray(input.recentEvents)
        && input.warGoals
        && typeof input.warGoals === 'object',
    );
}

export function normalizeDiplomacyRoot(input = {}) {
    const source = isDiplomacyRootReady(input) ? input : createEmptyDiplomacyRoot();
    return {
        relations: { ...(source.relations ?? {}) },
        warGoals: { ...(source.warGoals ?? {}) },
        civicTradePauses: { ...(source.civicTradePauses ?? {}) },
        recentEvents: Array.isArray(source.recentEvents) ? source.recentEvents.slice(0, 32) : [],
        lastTickAtMs: Number.isFinite(source.lastTickAtMs) ? source.lastTickAtMs : null,
    };
}

/**
 * 关系键：势力 id 排序拼接，保证 (a,b) 与 (b,a) 指向同一条记录。
 */
export function buildRelationKey(factionAId, factionBId) {
    if (!factionAId || !factionBId || factionAId === factionBId) {
        return null;
    }

    return factionAId < factionBId ? `${factionAId}::${factionBId}` : `${factionBId}::${factionAId}`;
}

/**
 * 读取两势力关系。未建立时视为和平（默认中立），
 * 这样旧存档与新增势力都自然获得合理初值。
 */
export function getDiplomaticRelation(state, factionAId, factionBId) {
    const key = buildRelationKey(factionAId, factionBId);
    if (!key) {
        return createDefaultRelation();
    }

    const rels = state?.totalWarSandbox?.diplomacy?.relations;
    const rec = rels && typeof rels === 'object' ? rels[key] : null;
    if (!rec) {
        return createDefaultRelation();
    }
    return {
        state: rec.state ?? DIPLOMACY_STATES.PEACE,
        tension: rec.tension ?? 0,
        declaredBy: rec.declaredBy ?? null,
        warStartedAtMs: rec.warStartedAtMs ?? null,
        ceasefireUntilMs: rec.ceasefireUntilMs ?? null,
        lastChangeAtMs: rec.lastChangeAtMs ?? null,
        lastChangeReason: rec.lastChangeReason ?? null,
    };
}

function createDefaultRelation() {
    return {
        state: DIPLOMACY_STATES.PEACE,
        tension: 0,
        declaredBy: null,
        warStartedAtMs: null,
        ceasefireUntilMs: null,
        lastChangeAtMs: null,
        lastChangeReason: null,
    };
}

/** 是否处于战争状态（零分配快路径）。 */
export function isAtWar(state, factionAId, factionBId) {
    if (!factionAId || !factionBId || factionAId === factionBId) {
        return false;
    }
    const rels = state?.totalWarSandbox?.diplomacy?.relations;
    if (!rels || typeof rels !== 'object') {
        return false;
    }
    const key = factionAId < factionBId ? `${factionAId}::${factionBId}` : `${factionBId}::${factionAId}`;
    return rels[key]?.state === DIPLOMACY_STATES.WAR;
}

/**
 * 统一军事同盟真值源判定：
 * 1. 双方缔结了正式 `MILITARY_ALLIANCE` 军事同盟条约；
 * 2. 双方同属活跃反霸权同盟（`coalitionTarget` 存在、双方均非目标、且双方互不交战且共同对抗霸主）；
 * 3. 或显式共享同一 `allianceId`。
 * 只要双方处于 `WAR` 状态，即刻返回 false。
 */
export function areFactionsAllied(state, factionAId, factionBId) {
    if (!state || !factionAId || !factionBId || factionAId === factionBId) {
        return false;
    }
    if (isAtWar(state, factionAId, factionBId)) {
        return false;
    }
    const tieAB = state.diplomaticTies?.[factionAId]?.[factionBId]?.type;
    const tieBA = state.diplomaticTies?.[factionBId]?.[factionAId]?.type;
    if (tieAB === 'MILITARY_ALLIANCE' || tieBA === 'MILITARY_ALLIANCE') {
        return true;
    }
    const fA = state.factions?.[factionAId];
    const fB = state.factions?.[factionBId];
    if (fA?.allianceId && fB?.allianceId && fA.allianceId === fB.allianceId) {
        return true;
    }
    const coalitionTarget = state.coalitionTarget;
    if (
        coalitionTarget
        && coalitionTarget !== factionAId
        && coalitionTarget !== factionBId
        && state.diplomaticTies?.[factionAId]?.[coalitionTarget]?.type === 'COALITION_WAR'
        && state.diplomaticTies?.[factionBId]?.[coalitionTarget]?.type === 'COALITION_WAR'
    ) {
        return true;
    }
    return false;
}

export function getAlliedFactionIds(state, factionId) {
    if (!state || !factionId) return [];
    return Object.keys(state.factions || {}).filter((otherId) => (
        otherId !== factionId
        && !state.factions?.[otherId]?.isDefeated
        && areFactionsAllied(state, factionId, otherId)
    ));
}

export function isTerritoryPartitioned(territory) {
    const shares = territory?.partitionByFactionId;
    if (!shares || typeof shares !== 'object') return false;
    let count = 0;
    for (const key in shares) {
        if (Object.hasOwn(shares, key) && Number(shares[key]) > 0.01) {
            count += 1;
            if (count >= 2) return true;
        }
    }
    return false;
}

export function getTerritoryControlShare(territory, factionId) {
    if (!territory || !factionId) return 0;
    const rawShare = Number(territory.partitionByFactionId?.[factionId]);
    if (Number.isFinite(rawShare) && rawShare > 0.01) {
        return rawShare;
    }
    if (isTerritoryPartitioned(territory)) {
        return 0;
    }
    return territory.owner === factionId ? 1 : 0;
}

export function hasTerritoryControlShare(territory, factionId) {
    return getTerritoryControlShare(territory, factionId) > 0.01;
}

export function getTerritoryControllerIds(territory) {
    if (!territory) return [];
    const shares = territory.partitionByFactionId;
    if (shares && typeof shares === 'object') {
        const listed = Object.entries(shares)
            .filter(([fid, share]) => Boolean(fid) && Number(share) > 0.01)
            .sort((a, b) => Number(b[1]) - Number(a[1]) || String(a[0]).localeCompare(String(b[0])))
            .map(([fid]) => fid);
        if (listed.length > 0) return listed;
    }
    return territory.owner ? [territory.owner] : [];
}

export function canShareTerritoryAccess(state, moverFactionId, territoryOrOwnerId) {
    if (!moverFactionId || !territoryOrOwnerId) return false;
    if (typeof territoryOrOwnerId === 'object') {
        const territory = territoryOrOwnerId;
        if (hasTerritoryControlShare(territory, moverFactionId)) {
            return true;
        }
        if (isTerritoryPartitioned(territory)) {
            const controllers = getTerritoryControllerIds(territory);
            return controllers.some((cid) => areFactionsAllied(state, moverFactionId, cid))
                && !controllers.some((cid) => isAtWar(state, moverFactionId, cid));
        }
        const ownerId = territory.owner;
        if (!ownerId) return false;
        if (moverFactionId === ownerId) return true;
        return areFactionsAllied(state, moverFactionId, ownerId);
    }
    if (moverFactionId === territoryOrOwnerId) return true;
    return areFactionsAllied(state, moverFactionId, territoryOrOwnerId);
}

/**
 * 是否可以发起敌对行动。
 *
 * 这是 P7 的核心门槛：只有战争状态才允许进攻。
 * 但保留一个逃生口——`allowUndeclared` 让沙盒/创造模式仍可直接动手，
 * 避免把玩家的自由玩法锁死。
 */
export function canInitiateHostilities(state, factionAId, factionBId, options = {}) {
    if (!factionAId || !factionBId || factionAId === factionBId) {
        return { ok: false, reason: 'invalid_factions' };
    }

    if (options.allowUndeclared) {
        return { ok: true, undeclared: true };
    }

    const relation = getDiplomaticRelation(state, factionAId, factionBId);
    if (relation.state === DIPLOMACY_STATES.WAR) {
        return { ok: true, relation };
    }

    if (relation.state === DIPLOMACY_STATES.CEASEFIRE) {
        return { ok: false, reason: 'ceasefire_active', relation };
    }

    return { ok: false, reason: 'not_at_war', relation };
}

/**
 * 宣战。返回新的外交根与事件（不可变更新，便于 Redux 使用）。
 */
export function declareWar(state, factionAId, factionBId, options = {}) {
    const key = buildRelationKey(factionAId, factionBId);
    if (!key) {
        return { ok: false, reason: 'invalid_factions' };
    }

    const root = normalizeDiplomacyRoot(state?.totalWarSandbox?.diplomacy);
    const previous = { ...createDefaultRelation(), ...(root.relations[key] ?? {}) };
    const nowMs = Number.isFinite(options.nowMs) ? options.nowMs : (state?.simulationTimeMs ?? 0);

    const nextRelation = {
        ...previous,
        state: DIPLOMACY_STATES.WAR,
        tension: 100,
        declaredBy: options.declaredBy ?? factionAId,
        warStartedAtMs: previous.state === DIPLOMACY_STATES.WAR && Number.isFinite(previous.warStartedAtMs)
            ? previous.warStartedAtMs
            : nowMs,
        ceasefireUntilMs: null,
        lastChangeAtMs: nowMs,
        lastChangeReason: options.reason ?? 'war_declared',
    };

    return {
        ok: true,
        relationKey: key,
        relation: nextRelation,
        previousState: previous.state,
        event: {
            type: 'war_declared',
            factionIds: [factionAId, factionBId],
            declaredBy: nextRelation.declaredBy,
            occurredAtMs: nowMs,
            reason: nextRelation.lastChangeReason,
        },
    };
}

/**
 * 停火。设置 ceasefire 窗口，窗口内不能重新宣战（可通过 options 覆盖）。
 */
export function proposeCeasefire(state, factionAId, factionBId, options = {}) {
    const key = buildRelationKey(factionAId, factionBId);
    if (!key) {
        return { ok: false, reason: 'invalid_factions' };
    }

    const root = normalizeDiplomacyRoot(state?.totalWarSandbox?.diplomacy);
    const previous = { ...createDefaultRelation(), ...(root.relations[key] ?? {}) };
    if (previous.state !== DIPLOMACY_STATES.WAR) {
        return { ok: false, reason: 'not_at_war' };
    }

    const nowMs = Number.isFinite(options.nowMs) ? options.nowMs : (state?.simulationTimeMs ?? 0);
    const durationMs = Number.isFinite(options.durationMs) ? options.durationMs : CEASEFIRE_DURATION_MS;

    const nextRelation = {
        ...previous,
        state: DIPLOMACY_STATES.CEASEFIRE,
        ceasefireUntilMs: nowMs + durationMs,
        lastChangeAtMs: nowMs,
        lastChangeReason: options.reason ?? 'ceasefire_agreed',
    };

    return {
        ok: true,
        relationKey: key,
        relation: nextRelation,
        event: {
            type: 'ceasefire_agreed',
            factionIds: [factionAId, factionBId],
            occurredAtMs: nowMs,
            reason: nextRelation.lastChangeReason,
            ceasefireUntilMs: nextRelation.ceasefireUntilMs,
        },
    };
}

/**
 * 调整紧张度。战斗、宣战、谍报都会推高它；和平期缓慢回落。
 * 这是"关系自然演化"的入口，让外交不是纯手动开关。
 */
export function adjustTension(state, factionAId, factionBId, delta, options = {}) {
    const key = buildRelationKey(factionAId, factionBId);
    if (!key) {
        return { ok: false, reason: 'invalid_factions' };
    }

    const root = normalizeDiplomacyRoot(state?.totalWarSandbox?.diplomacy);
    const previous = { ...createDefaultRelation(), ...(root.relations[key] ?? {}) };
    const nowMs = Number.isFinite(options.nowMs) ? options.nowMs : (state?.simulationTimeMs ?? 0);
    const nextTension = clampNumber(previous.tension + (Number(delta) || 0), 0, 100);

    // 和平状态下紧张度累积到阈值会升级为 tension，为宣战提供铺垫。
    let nextState = previous.state;
    if (previous.state === DIPLOMACY_STATES.PEACE && nextTension >= TENSION_THRESHOLD) {
        nextState = DIPLOMACY_STATES.TENSION;
    } else if (previous.state === DIPLOMACY_STATES.TENSION && nextTension < TENSION_THRESHOLD * 0.6) {
        nextState = DIPLOMACY_STATES.PEACE;
    }

    return {
        ok: true,
        relationKey: key,
        relation: {
            ...previous,
            state: nextState,
            tension: nextTension,
            lastChangeAtMs: nowMs,
            lastChangeReason: options.reason ?? 'tension_adjusted',
        },
        tensionDelta: nextTension - previous.tension,
        escalated: nextState !== previous.state ? { from: previous.state, to: nextState } : null,
    };
}

/**
 * 原位（在已克隆可变 state 上）安全写入带上限的外交摩擦增量，绝不越界触发宣战。
 */
export function applyCappedDiplomaticTension(state, factionAId, factionBId, delta, options = {}) {
    if (!state?.totalWarSandbox || !factionAId || !factionBId || factionAId === factionBId) {
        return { ok: false, reason: 'invalid_factions' };
    }
    if (!state.factions?.[factionAId] || !state.factions?.[factionBId]) {
        return { ok: false, reason: 'invalid_factions' };
    }
    if (isAtWar(state, factionAId, factionBId)) {
        return { ok: false, skipped: 'already_at_war' };
    }

    const maxTension = Number.isFinite(options.maxTension) ? Math.max(0, Math.min(99, options.maxTension)) : 80;
    const prevRelation = getDiplomaticRelation(state, factionAId, factionBId);
    if ((prevRelation.tension ?? 0) >= maxTension && (Number(delta) || 0) >= 0) {
        return { ok: true, relationKey: buildRelationKey(factionAId, factionBId), relation: prevRelation, tensionDelta: 0 };
    }

    const res = adjustTension(state, factionAId, factionBId, delta, options);
    if (!res.ok) {
        return res;
    }

    const clampedTension = Math.min(maxTension, res.relation.tension);
    let nextState = res.relation.state;
    if (res.relation.state === DIPLOMACY_STATES.WAR) {
        nextState = prevRelation.state;
    } else if (prevRelation.state === DIPLOMACY_STATES.PEACE && clampedTension >= TENSION_THRESHOLD) {
        nextState = DIPLOMACY_STATES.TENSION;
    }
    const nextRelation = {
        ...res.relation,
        state: nextState,
        tension: clampedTension,
    };
    const root = normalizeDiplomacyRoot(state.totalWarSandbox.diplomacy);
    root.relations[res.relationKey] = nextRelation;
    state.totalWarSandbox.diplomacy = root;
    return {
        ...res,
        relation: nextRelation,
        tensionDelta: clampedTension - (prevRelation.tension ?? 0),
    };
}

/**
 * 创建一个战争目标。每场战争可以有一个主目标，用于指导 AI 与展示进度。
 */
export function createWarGoal(input = {}) {
    const type = Object.values(WAR_GOAL_TYPES).includes(input.type)
        ? input.type
        : WAR_GOAL_TYPES.BORDER;

    return {
        id: input.id ?? null,
        type,
        attackerFactionId: input.attackerFactionId ?? null,
        defenderFactionId: input.defenderFactionId ?? null,
        targetTerritoryIds: Array.isArray(input.targetTerritoryIds) ? [...input.targetTerritoryIds] : [],
        requiredControlCount: Number.isFinite(input.requiredControlCount)
            ? Math.max(1, Math.floor(input.requiredControlCount))
            : 1,
        status: input.status ?? 'active',
        createdAtMs: Number.isFinite(input.createdAtMs) ? input.createdAtMs : 0,
        resolvedAtMs: Number.isFinite(input.resolvedAtMs) ? input.resolvedAtMs : null,
        progress: Number.isFinite(input.progress) ? clamp01(input.progress) : 0,
        reason: input.reason ?? '',
    };
}

/**
 * 评估战争目标进度：统计攻击方已控制的目标地块比例。
 */
export function evaluateWarGoalProgress(state, warGoal) {
    if (!warGoal) {
        return { progress: 0, satisfied: false, controlledCount: 0 };
    }

    const targets = warGoal.targetTerritoryIds ?? [];
    if (targets.length === 0) {
        return { progress: 0, satisfied: false, controlledCount: 0 };
    }

    const controlledCount = targets.filter((territoryId) => (
        state?.territories?.[territoryId]?.owner === warGoal.attackerFactionId
    )).length;

    return {
        controlledCount,
        progress: clamp01(controlledCount / targets.length),
        satisfied: controlledCount >= targets.length,
    };
}

/**
 * 把战争目标写进外交根。返回新根，便于 Redux 不可变更新。
 */
export function upsertWarGoal(diplomacyRoot, warGoal) {
    const root = normalizeDiplomacyRoot(diplomacyRoot);
    if (!warGoal?.id) {
        return root;
    }

    return {
        ...root,
        warGoals: {
            ...root.warGoals,
            [warGoal.id]: warGoal,
        },
    };
}

/**
 * 外交态势摘要：同时供本地规则与 LLM prompt 使用，
 * 保证两条 AI 路径看到同一份事实。
 */
export function summarizeDiplomacy(state, factionId, options = {}) {
    const root = normalizeDiplomacyRoot(state?.totalWarSandbox?.diplomacy);
    const factionIds = Object.keys(state?.factions ?? {}).filter((id) => id !== factionId);

    const relations = factionIds
        .map((otherId) => {
            const relation = getDiplomaticRelation(state, factionId, otherId);
            const civicTrade = describeCivicTradePolicy(state, factionId, otherId, { includeAudit: options.includeCivicAudit === true });
            return {
                factionId: otherId,
                state: relation.state,
                tension: Math.round(relation.tension),
                atWar: relation.state === DIPLOMACY_STATES.WAR,
                ceasefireUntilMs: relation.ceasefireUntilMs,
                ...(civicTrade ? { civicTrade } : {}),
            };
        })
        .sort((left, right) => right.tension - left.tension);

    const activeWarGoals = Object.values(root.warGoals)
        .filter((goal) => goal?.status === 'active' && (
            goal.attackerFactionId === factionId || goal.defenderFactionId === factionId
        ))
        .map((goal) => ({
            ...goal,
            ...evaluateWarGoalProgress(state, goal),
            role: goal.attackerFactionId === factionId ? 'attacker' : 'defender',
        }));

    const alliedWith = getAlliedFactionIds(state, factionId);
    return {
        atWarWith: relations.filter((relation) => relation.atWar).map((relation) => relation.factionId),
        alliedWith,
        // 只有真正交战的势力才算"可攻击目标"。
        hostileFactionIds: relations
            .filter((relation) => relation.atWar)
            .map((relation) => relation.factionId),
        relations: options.verbose ? relations : relations.slice(0, 6),
        activeWarGoals,
        warCount: relations.filter((relation) => relation.atWar).length,
    };
}

/**
 * 当两势力发生实际军事入侵或战略打击时，自动将外交关系升级为正式战争（WAR），
 * 撕毁双方旧有和平条约，并为攻方自动建立/扩充活跃的边境战争目标，避免“明明在激战，外交面板却显示和平”。
 */
export function escalateHostilitiesToWar(state, attackerFactionId, defenderFactionId, options = {}) {
    if (!state?.totalWarSandbox || !attackerFactionId || !defenderFactionId || attackerFactionId === defenderFactionId) {
        return { ok: false, escalated: false };
    }
    if (!state.factions?.[attackerFactionId] || !state.factions?.[defenderFactionId]) {
        return { ok: false, escalated: false };
    }

    const nowMs = Number.isFinite(options.nowMs) ? options.nowMs : (state.simulationTimeMs ?? 0);
    const root = normalizeDiplomacyRoot(state.totalWarSandbox.diplomacy);
    const key = buildRelationKey(attackerFactionId, defenderFactionId);
    const prev = root.relations[key] ?? createDefaultRelation();
    let escalated = false;
    let warEvent = null;

    if (prev.state !== DIPLOMACY_STATES.WAR) {
        const res = declareWar(state, attackerFactionId, defenderFactionId, {
            nowMs,
            declaredBy: attackerFactionId,
            reason: options.reason || 'hostile_offensive',
        });
        if (res.ok) {
            root.relations[res.relationKey] = res.relation;
            root.recentEvents = [res.event, ...(root.recentEvents ?? [])].slice(0, 32);
            escalated = true;
            warEvent = res.event;
        }
    } else if ((prev.tension ?? 0) < 100) {
        root.relations[key] = { ...prev, tension: 100, lastChangeAtMs: nowMs };
    }

    // 检查是否背信撕毁互不侵犯条约或军事同盟 -> 施加外交声誉惩罚与首都民心冲击
    const tieTypeAB = state.diplomaticTies?.[attackerFactionId]?.[defenderFactionId]?.type;
    const tieTypeBA = state.diplomaticTies?.[defenderFactionId]?.[attackerFactionId]?.type;
    const brokeNonAggression = tieTypeAB === 'NON_AGGRESSION'
        || tieTypeBA === 'NON_AGGRESSION'
        || tieTypeAB === 'MILITARY_ALLIANCE'
        || tieTypeBA === 'MILITARY_ALLIANCE';
    if (brokeNonAggression) {
        const atkFaction = state.factions?.[attackerFactionId];
        if (atkFaction && !Object.isFrozen(atkFaction)) {
            atkFaction.reputation_penalty = { turns: 8, value: -15 };
        }
        const atkCapital = Object.values(state.territories || {}).find((t) => t?.owner === attackerFactionId && t.is_capital);
        if (atkCapital && !Object.isFrozen(atkCapital)) {
            atkCapital.satisfaction = Math.max(0, Math.round((atkCapital.satisfaction ?? 70) - 6));
        }
        if (state.realtime) {
            const atkName = state.factions?.[attackerFactionId]?.name ?? attackerFactionId;
            const defName = state.factions?.[defenderFactionId]?.name ?? defenderFactionId;
            incrementFactionChronicleStat(state, attackerFactionId, 'treatiesBroken', 1);
            recordChronicleMilestone(state, {
                dedupeKey: `betrayal:${attackerFactionId}:${defenderFactionId}:${Math.floor(nowMs / 60000)}`,
                category: CHRONICLE_CATEGORIES.BETRAYAL,
                severity: 'warning',
                title: `${atkName} 背信撕毁互不侵犯条约`,
                summary: `${atkName} 违反与 ${defName} 的互不侵犯条约率先开火，声誉严重受损！`,
                factionIds: [attackerFactionId, defenderFactionId],
                territoryId: options.targetTerritoryId ?? null,
                timeMs: nowMs,
            });
            recordBroadcastBubble(state, {
                factionId: attackerFactionId,
                territoryId: options.targetTerritoryId ?? null,
                category: BROADCAST_CATEGORIES.BETRAYAL,
                priority: 95,
                title: '背信撕毁条约',
                text: `${atkName} 撕毁与 ${defName} 的互不侵犯条约率先开火！`,
                createdAtMs: nowMs,
            });
            queueWorldEvent(state, {
                category: 'diplomacy',
                severity: 'warning',
                factionIds: [attackerFactionId, defenderFactionId],
                dedupeKey: `nap_broken:${attackerFactionId}:${defenderFactionId}:${Math.floor(nowMs / 10000)}`,
                watchPriority: 88,
                title: `${atkName} 背信撕毁互不侵犯条约`,
                summary: `${atkName} 违反与 ${defName} 的互不侵犯条约率先开火，外交声誉暴跌并引发首都民众不满！`,
                occurredAtMs: nowMs,
            });
        }
    }

    // 撕毁双方既有互不侵犯/贸易协定
    if (state.diplomaticTies?.[attackerFactionId]?.[defenderFactionId]) {
        const nextA = { ...state.diplomaticTies[attackerFactionId] };
        delete nextA[defenderFactionId];
        state.diplomaticTies = { ...state.diplomaticTies, [attackerFactionId]: nextA };
    }
    if (state.diplomaticTies?.[defenderFactionId]?.[attackerFactionId]) {
        const nextB = { ...state.diplomaticTies[defenderFactionId] };
        delete nextB[attackerFactionId];
        state.diplomaticTies = { ...state.diplomaticTies, [defenderFactionId]: nextB };
    }

    // 确保该对交战国之间存在明确的活跃战争目标
    const targetTerritoryId = options.targetTerritoryId || null;
    const existingGoal = Object.values(root.warGoals || {}).find((goal) => (
        goal?.status === 'active'
        && goal.attackerFactionId === attackerFactionId
        && goal.defenderFactionId === defenderFactionId
    ));

    let warGoal = existingGoal || null;
    if (!existingGoal && targetTerritoryId) {
        const goalId = `wargoal:${attackerFactionId}:${defenderFactionId}:${Math.floor(nowMs)}`;
        warGoal = createWarGoal({
            id: goalId,
            type: options.goalType || WAR_GOAL_TYPES.BORDER,
            attackerFactionId,
            defenderFactionId,
            targetTerritoryIds: [targetTerritoryId],
            createdAtMs: nowMs,
            reason: options.reason || 'hostile_offensive',
        });
        root.warGoals[goalId] = warGoal;
    } else if (existingGoal && targetTerritoryId) {
        const currentTargets = existingGoal.targetTerritoryIds ?? [];
        if (!currentTargets.includes(targetTerritoryId) && currentTargets.length < 4) {
            warGoal = {
                ...existingGoal,
                targetTerritoryIds: [...currentTargets, targetTerritoryId],
            };
            root.warGoals[existingGoal.id] = warGoal;
        }
    }

    state.totalWarSandbox.diplomacy = root;
    return {
        ok: true,
        escalated,
        relationKey: key,
        relation: root.relations[key],
        event: warEvent,
        warGoal,
    };
}

/**
 * 全局战争摘要：供观察者席位和外交总览展示当前世界上正在进行的全部国家战争。
 */
export function summarizeGlobalWars(state) {
    const root = normalizeDiplomacyRoot(state?.totalWarSandbox?.diplomacy);
    const factions = state?.factions ?? {};
    const activeWars = [];

    Object.entries(root.relations || {}).forEach(([key, relation]) => {
        if (relation?.state !== DIPLOMACY_STATES.WAR) return;
        const [factionAId, factionBId] = key.split('::');
        if (!factionAId || !factionBId || !factions[factionAId] || !factions[factionBId]) return;
        const goals = Object.values(root.warGoals || {})
            .filter((g) => g?.status === 'active' && (
                (g.attackerFactionId === factionAId && g.defenderFactionId === factionBId)
                || (g.attackerFactionId === factionBId && g.defenderFactionId === factionAId)
            ))
            .map((g) => ({
                ...g,
                ...evaluateWarGoalProgress(state, g),
            }));
        activeWars.push({
            relationKey: key,
            factionAId,
            factionBId,
            factionAName: factions[factionAId]?.name || factionAId,
            factionBName: factions[factionBId]?.name || factionBId,
            factionAColor: factions[factionAId]?.color || '#ef4444',
            factionBColor: factions[factionBId]?.color || '#3b82f6',
            declaredBy: relation.declaredBy || factionAId,
            warStartedAtMs: relation.warStartedAtMs ?? 0,
            tension: Math.round(relation.tension ?? 100),
            goals,
        });
    });

    activeWars.sort((a, b) => (b.warStartedAtMs ?? 0) - (a.warStartedAtMs ?? 0));
    return activeWars;
}

export function clamp01(value) {
    return clampNumber(value, 0, 1, 0);
}

export function clampNumber(value, min, max, fallback = 0) {
    const numeric = Number(value);
    if (!Number.isFinite(numeric)) {
        return fallback;
    }

    return Math.max(min, Math.min(max, numeric));
}
