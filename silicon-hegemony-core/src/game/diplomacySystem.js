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
    ALLIANCE: 'alliance',
    SANCTIONS: 'sanctions',
});

export const WAR_GOAL_TYPES = Object.freeze({
    BORDER_PRESSURE: 'border_pressure',
    RESOURCE_CLAIM: 'resource_claim',
    FACILITY_STRIKE: 'facility_strike',
    DETERRENCE: 'deterrence',
    DEFENSIVE_BUFFER: 'defensive_buffer',
    // Legacy aliases preserved for backward compatibility
    BORDER: 'border_pressure',
    RESOURCE: 'resource_claim',
    DEFENSE: 'defensive_buffer',
});

export const CANONICAL_WAR_GOAL_TYPES = Object.freeze([
    WAR_GOAL_TYPES.BORDER_PRESSURE,
    WAR_GOAL_TYPES.RESOURCE_CLAIM,
    WAR_GOAL_TYPES.FACILITY_STRIKE,
    WAR_GOAL_TYPES.DETERRENCE,
    WAR_GOAL_TYPES.DEFENSIVE_BUFFER,
]);

const WAR_GOAL_TYPE_ALIASES = Object.freeze({
    border: WAR_GOAL_TYPES.BORDER_PRESSURE,
    border_pressure: WAR_GOAL_TYPES.BORDER_PRESSURE,
    resource: WAR_GOAL_TYPES.RESOURCE_CLAIM,
    resource_claim: WAR_GOAL_TYPES.RESOURCE_CLAIM,
    facility_strike: WAR_GOAL_TYPES.FACILITY_STRIKE,
    deterrence: WAR_GOAL_TYPES.DETERRENCE,
    defense: WAR_GOAL_TYPES.DEFENSIVE_BUFFER,
    defensive_buffer: WAR_GOAL_TYPES.DEFENSIVE_BUFFER,
});

export function normalizeWarGoalType(rawType) {
    const key = String(rawType ?? '').trim().toLowerCase();
    return WAR_GOAL_TYPE_ALIASES[key] ?? WAR_GOAL_TYPES.BORDER_PRESSURE;
}

/** 关系紧张度阈值：达到后进入 tension，为宣战积累合法性。 */
export const TENSION_THRESHOLD = 45;
/** 宣战所需的紧张度（低于此值强行宣战会带来额外外交代价）。 */
export const WAR_DECLARATION_TENSION_THRESHOLD = 30;
/** 停火默认持续时长（模拟毫秒）。 */
export const CEASEFIRE_DURATION_MS = 120000;
/** 战损比达到该值后，AI 倾向接受停火。 */
export const CEASEFIRE_LOSS_RATIO = 1.6;
/** 触发战损停火所需的最小单方损耗基数，避免首轮小摩擦立即停火。 */
export const CEASEFIRE_MIN_CASUALTIES = 3;
/** 战争厌倦度达到该值触发停火/降级评估。 */
export const CEASEFIRE_WAR_EXHAUSTION_THRESHOLD = 85;
/** 制裁默认持续时长（模拟毫秒）。 */
export const SANCTION_DEFAULT_DURATION_MS = 180000;
/** 施加制裁带来的默认双边紧张度抬升。 */
export const SANCTION_TENSION_DELTA = 18;
/** 遭敌方战略打击后的合法报复窗口（模拟毫秒）。 */
export const STRIKE_RETALIATION_WINDOW_MS = 300000;

export const SANCTION_POLICY_DEFAULTS = Object.freeze({
    tradePenalty: 0.25,
    maxTradePenalty: 0.6,
    economyPenalty: 0.08,
    maxEconomyPenalty: 0.35,
    tensionPerTick: 4,
    reputationDragPerSanctioner: -6,
});

export function createEmptyDiplomacyRoot() {
    return {
        // 关系以 `${a}::${b}` 为键（势力 id 排序后拼接），保证对称且不重复。
        relations: {},
        warGoals: {},
        sanctions: {},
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
        sanctions: { ...(source.sanctions ?? {}) },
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
 * 制裁键：有向键 `${issuer}->${target}`，因为制裁可单向施加，
 * 与双边对称的 `buildRelationKey` 区分开。
 */
export function buildSanctionKey(issuerFactionId, targetFactionId) {
    if (!issuerFactionId || !targetFactionId || issuerFactionId === targetFactionId) {
        return null;
    }

    return `${issuerFactionId}->${targetFactionId}`;
}

function resolveDiplomacyNowMs(state, options = {}) {
    return Number.isFinite(options.nowMs) ? options.nowMs : (state?.simulationTimeMs ?? 0);
}

function isSanctionRecordLive(record, nowMs) {
    if (!record || record.status !== 'active' || record.liftedAtMs != null) {
        return false;
    }
    if (Number.isFinite(record.expiresAtMs) && record.expiresAtMs <= nowMs) {
        return false;
    }
    return true;
}

/**
 * 查询当前生效的制裁政策列表。
 * 绝不读取或修改 `civicTradePauses`，保持民用贸易暂停与国家制裁两条政策链正交。
 */
export function getActiveSanctions(state, factionId = null, options = {}) {
    const root = normalizeDiplomacyRoot(state?.totalWarSandbox?.diplomacy);
    const nowMs = resolveDiplomacyNowMs(state, options);
    const all = Object.values(root.sanctions || {})
        .filter((record) => {
            if (!isSanctionRecordLive(record, nowMs)) return false;
            const issuer = state?.factions?.[record.issuerFactionId];
            const target = state?.factions?.[record.targetFactionId];
            if (issuer?.isDefeated || issuer?.eliminated || target?.isDefeated || target?.eliminated) {
                return false;
            }
            return true;
        })
        .sort((left, right) => (right.startedAtMs ?? 0) - (left.startedAtMs ?? 0) || String(left.id).localeCompare(String(right.id)));

    if (!factionId) {
        return all;
    }

    return {
        all,
        imposedBySelf: all.filter((record) => record.issuerFactionId === factionId),
        imposedOnSelf: all.filter((record) => record.targetFactionId === factionId),
    };
}

export function isSanctionedBy(state, targetFactionId, issuerFactionId, options = {}) {
    const key = buildSanctionKey(issuerFactionId, targetFactionId);
    if (!key) return false;
    const record = state?.totalWarSandbox?.diplomacy?.sanctions?.[key];
    return isSanctionRecordLive(record, resolveDiplomacyNowMs(state, options));
}

export function hasSanctionsBetween(state, factionAId, factionBId, options = {}) {
    return isSanctionedBy(state, factionBId, factionAId, options)
        || isSanctionedBy(state, factionAId, factionBId, options);
}

/**
 * 计算制裁对目标势力的经济、贸易与外交综合施压效果。
 * 严格尊重既有民用贸易暂停（`civicTradePolicy`）：
 * 若双边已存在活跃民用贸易暂停，只记录 `civicTradePausedPartnerIds`，不覆盖、不双倍扣除其双边贸易红利，
 * 也不影响实体救济/粮药货运。
 */
export function evaluateSanctionsEffects(state, targetFactionId, options = {}) {
    const nowMs = resolveDiplomacyNowMs(state, options);
    if (!targetFactionId) {
        return {
            active: false,
            activeSanctions: [],
            sanctionerIds: [],
            civicTradePausedPartnerIds: [],
            tradeIncomePenalty: 0,
            tradeIncomeMultiplier: 1,
            economyOutputPenalty: 0,
            economyOutputMultiplier: 1,
            diplomacyTensionPerTick: 0,
            reputationDrag: 0,
            preservesCivicTradePause: true,
            summary: '',
        };
    }

    const activeSanctions = getActiveSanctions(state, targetFactionId, { nowMs }).imposedOnSelf;
    const sanctionerIds = [...new Set(activeSanctions.map((record) => record.issuerFactionId).filter(Boolean))];
    const civicTradePausedPartnerIds = [];
    let rawTradePenalty = 0;
    let rawEconomyPenalty = 0;

    activeSanctions.forEach((record) => {
        const civicPolicy = describeCivicTradePolicy(state, record.issuerFactionId, targetFactionId);
        const civicPaused = Boolean(civicPolicy?.paused);
        if (civicPaused) {
            civicTradePausedPartnerIds.push(record.issuerFactionId);
            // 既有民用贸易暂停已停掉该双边贸易红利，制裁仅施加宏观金融摩擦，避免重复篡改民用协议。
            rawTradePenalty += clampNumber(record.tradePenalty, 0.05, 0.75, SANCTION_POLICY_DEFAULTS.tradePenalty) * 0.4;
        } else {
            rawTradePenalty += clampNumber(record.tradePenalty, 0.05, 0.75, SANCTION_POLICY_DEFAULTS.tradePenalty);
        }
        rawEconomyPenalty += clampNumber(record.economyPenalty, 0.02, 0.35, SANCTION_POLICY_DEFAULTS.economyPenalty);
    });

    const tradeIncomePenalty = roundDiplomacyNumber(Math.min(SANCTION_POLICY_DEFAULTS.maxTradePenalty, rawTradePenalty));
    const economyOutputPenalty = roundDiplomacyNumber(Math.min(SANCTION_POLICY_DEFAULTS.maxEconomyPenalty, rawEconomyPenalty));
    const tradeIncomeMultiplier = roundDiplomacyNumber(Math.max(0.2, 1 - tradeIncomePenalty));
    const economyOutputMultiplier = roundDiplomacyNumber(Math.max(0.65, 1 - economyOutputPenalty));
    const diplomacyTensionPerTick = Math.min(20, sanctionerIds.length * SANCTION_POLICY_DEFAULTS.tensionPerTick);
    const reputationDrag = Math.max(-24, sanctionerIds.length * SANCTION_POLICY_DEFAULTS.reputationDragPerSanctioner);

    return {
        active: activeSanctions.length > 0,
        activeSanctions,
        sanctionerIds,
        civicTradePausedPartnerIds: [...new Set(civicTradePausedPartnerIds)],
        tradeIncomePenalty,
        tradeIncomeMultiplier,
        economyOutputPenalty,
        economyOutputMultiplier,
        diplomacyTensionPerTick,
        reputationDrag,
        preservesCivicTradePause: true,
        summary: activeSanctions.length > 0
            ? `正承受来自 ${sanctionerIds.length} 个势力的经济制裁（贸易系数 ${tradeIncomeMultiplier}，产值系数 ${economyOutputMultiplier}）。`
            : '',
    };
}

/**
 * 施加国家制裁政策：产生经济/贸易/外交压力并提升双边紧张度，
 * 但绝不越权自动宣战，也绝不改写既有民用贸易暂停记录（`civicTradePauses`）。
 */
export function imposeSanctions(state, issuerFactionId, targetFactionId, options = {}) {
    const sanctionKey = buildSanctionKey(issuerFactionId, targetFactionId);
    const relationKey = buildRelationKey(issuerFactionId, targetFactionId);
    if (!sanctionKey || !relationKey) {
        return { ok: false, reason: 'invalid_factions' };
    }
    if (state?.factions && (!state.factions[issuerFactionId] || !state.factions[targetFactionId])) {
        return { ok: false, reason: 'unknown_faction' };
    }
    if (!options.allowAllied && areFactionsAllied(state, issuerFactionId, targetFactionId)) {
        return { ok: false, reason: 'target_is_allied' };
    }

    const nowMs = resolveDiplomacyNowMs(state, options);
    const root = normalizeDiplomacyRoot(state?.totalWarSandbox?.diplomacy);
    const previousRelation = { ...createDefaultRelation(), ...(root.relations[relationKey] ?? {}) };
    const civicPolicy = describeCivicTradePolicy(state, issuerFactionId, targetFactionId);
    const durationMs = Number.isFinite(options.durationMs)
        ? (options.durationMs > 0 ? options.durationMs : null)
        : SANCTION_DEFAULT_DURATION_MS;
    const tensionDelta = Number.isFinite(options.tensionDelta) ? options.tensionDelta : SANCTION_TENSION_DELTA;

    const sanction = {
        id: `sanction:${issuerFactionId}:${targetFactionId}:${Math.floor(nowMs)}`,
        issuerFactionId,
        targetFactionId,
        status: 'active',
        startedAtMs: nowMs,
        expiresAtMs: durationMs != null ? nowMs + durationMs : null,
        liftedAtMs: null,
        reason: options.reason ?? 'economic_sanctions',
        scope: options.scope ?? 'trade_and_finance',
        tradePenalty: clampNumber(options.tradePenalty, 0.05, 0.75, SANCTION_POLICY_DEFAULTS.tradePenalty),
        economyPenalty: clampNumber(options.economyPenalty, 0.02, 0.35, SANCTION_POLICY_DEFAULTS.economyPenalty),
        tensionDelta,
        civicTradeAlreadyPaused: Boolean(civicPolicy?.paused),
        preservesCivicTradePause: true,
    };

    const nextTension = previousRelation.state === DIPLOMACY_STATES.WAR
        ? 100
        : clampNumber((previousRelation.tension ?? 0) + tensionDelta, 0, 95);
    const nextState = (previousRelation.state === DIPLOMACY_STATES.WAR || previousRelation.state === DIPLOMACY_STATES.CEASEFIRE)
        ? previousRelation.state
        : DIPLOMACY_STATES.SANCTIONS;

    const nextRelation = {
        ...previousRelation,
        state: nextState,
        tension: nextTension,
        lastChangeAtMs: nowMs,
        lastChangeReason: sanction.reason,
    };

    const event = {
        type: 'sanctions_imposed',
        sanctionId: sanction.id,
        issuerFactionId,
        targetFactionId,
        factionIds: [issuerFactionId, targetFactionId],
        occurredAtMs: nowMs,
        expiresAtMs: sanction.expiresAtMs,
        reason: sanction.reason,
        preservesCivicTradePause: true,
    };

    const nextRoot = {
        ...root,
        relations: {
            ...root.relations,
            [relationKey]: nextRelation,
        },
        sanctions: {
            ...root.sanctions,
            [sanctionKey]: sanction,
        },
        recentEvents: [event, ...(root.recentEvents ?? [])].slice(0, 32),
    };

    if (options.mutate !== false && state?.totalWarSandbox && !Object.isFrozen(state.totalWarSandbox)) {
        state.totalWarSandbox.diplomacy = nextRoot;
        if (state.realtime) {
            const issuerName = state.factions?.[issuerFactionId]?.name ?? issuerFactionId;
            const targetName = state.factions?.[targetFactionId]?.name ?? targetFactionId;
            queueWorldEvent(state, {
                category: 'diplomacy',
                severity: 'notice',
                factionIds: [issuerFactionId, targetFactionId],
                watchPriority: 66,
                dedupeKey: `sanctions_imposed:${issuerFactionId}:${targetFactionId}:${Math.floor(nowMs / 10000)}`,
                title: `${issuerName} 对 ${targetName} 实施经济制裁`,
                summary: `${issuerName} 对 ${targetName} 施加贸易与金融制裁（原因：${sanction.reason}），既有民用贸易暂停与人道货运不受篡改。`,
                details: {
                    diplomacyEventType: 'sanctions_imposed',
                    sanctionId: sanction.id,
                    issuerFactionId,
                    targetFactionId,
                },
                occurredAtMs: nowMs,
            });
        }
    }

    const previewState = options.mutate !== false && state?.totalWarSandbox
        ? state
        : {
            ...(state ?? {}),
            totalWarSandbox: {
                ...(state?.totalWarSandbox ?? {}),
                diplomacy: nextRoot,
            },
        };

    return {
        ok: true,
        sanctionKey,
        sanction,
        relationKey,
        relation: nextRelation,
        effects: evaluateSanctionsEffects(previewState, targetFactionId, { nowMs }),
        event,
        diplomacy: nextRoot,
    };
}

/**
 * 解除指定单向制裁，并在双方无剩余活跃制裁时恢复和平/紧张状态。
 */
export function liftSanctions(state, issuerFactionId, targetFactionId, options = {}) {
    const sanctionKey = buildSanctionKey(issuerFactionId, targetFactionId);
    const relationKey = buildRelationKey(issuerFactionId, targetFactionId);
    if (!sanctionKey || !relationKey) {
        return { ok: false, reason: 'invalid_factions' };
    }

    const nowMs = resolveDiplomacyNowMs(state, options);
    const root = normalizeDiplomacyRoot(state?.totalWarSandbox?.diplomacy);
    const existing = root.sanctions[sanctionKey];
    if (!isSanctionRecordLive(existing, nowMs)) {
        return { ok: false, reason: 'no_active_sanctions' };
    }

    const liftedSanction = {
        ...existing,
        status: 'lifted',
        liftedAtMs: nowMs,
        liftedReason: options.reason ?? 'sanctions_lifted',
    };
    const nextSanctions = {
        ...root.sanctions,
        [sanctionKey]: liftedSanction,
    };

    const reverseKey = buildSanctionKey(targetFactionId, issuerFactionId);
    const hasRemainingSanction = isSanctionRecordLive(nextSanctions[reverseKey], nowMs);
    const previousRelation = { ...createDefaultRelation(), ...(root.relations[relationKey] ?? {}) };
    const nextTension = previousRelation.state === DIPLOMACY_STATES.WAR
        ? 100
        : clampNumber((previousRelation.tension ?? 0) - 8, 0, 100);
    let nextState = previousRelation.state;
    if (previousRelation.state === DIPLOMACY_STATES.SANCTIONS && !hasRemainingSanction) {
        nextState = nextTension >= TENSION_THRESHOLD ? DIPLOMACY_STATES.TENSION : DIPLOMACY_STATES.PEACE;
    }

    const nextRelation = {
        ...previousRelation,
        state: nextState,
        tension: nextTension,
        lastChangeAtMs: nowMs,
        lastChangeReason: liftedSanction.liftedReason,
    };

    const event = {
        type: 'sanctions_lifted',
        sanctionId: liftedSanction.id,
        issuerFactionId,
        targetFactionId,
        factionIds: [issuerFactionId, targetFactionId],
        occurredAtMs: nowMs,
        reason: liftedSanction.liftedReason,
    };

    const nextRoot = {
        ...root,
        relations: {
            ...root.relations,
            [relationKey]: nextRelation,
        },
        sanctions: nextSanctions,
        recentEvents: [event, ...(root.recentEvents ?? [])].slice(0, 32),
    };

    if (options.mutate !== false && state?.totalWarSandbox && !Object.isFrozen(state.totalWarSandbox)) {
        state.totalWarSandbox.diplomacy = nextRoot;
    }

    return {
        ok: true,
        sanctionKey,
        sanction: liftedSanction,
        relationKey,
        relation: nextRelation,
        event,
        diplomacy: nextRoot,
    };
}

/**
 * 检查我方是否处于针对目标势力的合法战略打击报复窗口内：
 * 敌方近期对我方领土或实体发起过导弹打击或直接战略毁伤。
 */
export function hasStrategicStrikeRetaliationWindow(state, attackerFactionId, targetFactionId, options = {}) {
    if (!attackerFactionId || !targetFactionId || attackerFactionId === targetFactionId) {
        return false;
    }
    const nowMs = resolveDiplomacyNowMs(state, options);
    const relationKey = buildRelationKey(attackerFactionId, targetFactionId);
    const rawRelation = relationKey ? state?.totalWarSandbox?.diplomacy?.relations?.[relationKey] : null;
    const explicitUntil = rawRelation?.retaliationWindowByFactionId?.[attackerFactionId];
    if (Number.isFinite(explicitUntil) && explicitUntil > nowMs) {
        return true;
    }

    const windowMs = Number.isFinite(options.retaliationWindowMs)
        ? Math.max(0, options.retaliationWindowMs)
        : STRIKE_RETALIATION_WINDOW_MS;
    const recentCombatEvents = state?.totalWarSandbox?.combatEvents?.recent ?? [];
    return recentCombatEvents.some((event) => {
        if (!event || event.factionId !== targetFactionId) return false;
        if (!['missile_launched', 'strategic_impact', 'missile_intercepted', 'building_damaged', 'entity_destroyed'].includes(event.type)) {
            return false;
        }
        const occurredAtMs = Number(event.occurredAtMs);
        if (Number.isFinite(occurredAtMs) && nowMs >= occurredAtMs && (nowMs - occurredAtMs) > windowMs) {
            return false;
        }
        const targetTerritoryOwner = event.territoryId ? state?.territories?.[event.territoryId]?.owner : null;
        const targetEntityOwner = event.targetEntityId
            ? state?.totalWarSandbox?.entities?.byId?.[event.targetEntityId]?.factionId
            : null;
        return targetTerritoryOwner === attackerFactionId
            || targetEntityOwner === attackerFactionId
            || event.victimFactionId === attackerFactionId;
    });
}

/**
 * 检查是否满足合法威慑打击授权：
 * 1) 存在活跃的 `deterrence` 或 `facility_strike` 战争目标针对目标势力；或
 * 2) 已研发战略威慑协议（`strategic_deterrence_protocol` / `missile_stockpile_management`）且双边紧张度达到威慑门槛或遭制裁/导弹威慑。
 */
export function hasStrategicStrikeDeterrenceAuthorization(state, attackerFactionId, targetFactionId, options = {}) {
    if (!attackerFactionId || !targetFactionId || attackerFactionId === targetFactionId) {
        return false;
    }
    const root = normalizeDiplomacyRoot(state?.totalWarSandbox?.diplomacy);
    const hasDeterrenceGoal = Object.values(root.warGoals || {}).some((goal) => {
        if (!goal || goal.status !== 'active') return false;
        const normalizedType = normalizeWarGoalType(goal.type);
        const matchesPair = (goal.attackerFactionId === attackerFactionId && goal.defenderFactionId === targetFactionId)
            || (goal.defenderFactionId === attackerFactionId && goal.attackerFactionId === targetFactionId);
        return matchesPair && (normalizedType === WAR_GOAL_TYPES.DETERRENCE || normalizedType === WAR_GOAL_TYPES.FACILITY_STRIKE);
    });
    if (hasDeterrenceGoal) {
        return true;
    }

    const attacker = state?.factions?.[attackerFactionId];
    const completedTech = attacker?.technology?.completed ?? [];
    const unlockedTech = attacker?.technology?.unlocked ?? [];
    const hasDeterrenceDoctrine = completedTech.includes('strategic_deterrence_protocol')
        || unlockedTech.includes('missile_stockpile_management')
        || options.deterrenceAuthorized === true;
    if (!hasDeterrenceDoctrine) {
        return false;
    }

    const relation = getDiplomaticRelation(state, attackerFactionId, targetFactionId);
    const underSanctions = isSanctionedBy(state, attackerFactionId, targetFactionId, options);
    const enemyHasStrategicLaunchers = Object.values(state?.totalWarSandbox?.entities?.byId ?? {}).some((entity) => (
        entity
        && entity.factionId === targetFactionId
        && entity.state !== 'dead'
        && (entity.type === 'missile_silo' || entity.type === 'mobile_missile_launcher')
    ));
    return (relation.tension ?? 0) >= TENSION_THRESHOLD
        && (underSanctions || enemyHasStrategicLaunchers || relation.state === DIPLOMACY_STATES.TENSION || relation.state === DIPLOMACY_STATES.SANCTIONS);
}

/**
 * 战略打击（STRIKE）外交合法性门槛：
 * - 严禁打击己方、同盟或停火窗口内势力；
 * - 必须满足战争（war）、报复（retaliation）或威慑（deterrence）三者之一，
 *   除非显式开启 `allowUndeclared` 沙盒逃生口。
 */
export function canLaunchStrategicStrike(state, attackerFactionId, targetFactionId, options = {}) {
    if (!attackerFactionId || !targetFactionId || attackerFactionId === targetFactionId) {
        return {
            ok: false,
            code: 'STRIKE_INVALID_FACTIONS',
            reason: 'invalid_factions',
            authorization: null,
            missingConditions: ['valid_target_faction'],
            message: '战略打击目标势力无效。',
        };
    }

    const relation = getDiplomaticRelation(state, attackerFactionId, targetFactionId);
    if (!options.allowUndeclared && areFactionsAllied(state, attackerFactionId, targetFactionId)) {
        return {
            ok: false,
            code: 'STRIKE_TARGET_ALLIED',
            reason: 'target_is_allied',
            authorization: null,
            relation,
            missingConditions: ['dissolve_alliance'],
            message: '外交门禁拒绝：不能对军事同盟势力发起战略导弹打击。',
        };
    }

    if (!options.allowUndeclared && relation.state === DIPLOMACY_STATES.CEASEFIRE) {
        return {
            ok: false,
            code: 'STRIKE_CEASEFIRE_ACTIVE',
            reason: 'ceasefire_active',
            authorization: null,
            relation,
            missingConditions: ['ceasefire_expired_or_war'],
            message: '外交门禁拒绝：双方处于停火协议窗口内，禁止发起战略打击。',
        };
    }

    if (relation.state === DIPLOMACY_STATES.WAR) {
        return {
            ok: true,
            code: 'STRIKE_AUTHORIZED',
            authorization: 'active_war',
            reason: 'active_war',
            relation,
            message: '处于正式战争状态，战略打击合法。',
        };
    }

    if (options.retaliation === true || hasStrategicStrikeRetaliationWindow(state, attackerFactionId, targetFactionId, options)) {
        return {
            ok: true,
            code: 'STRIKE_AUTHORIZED',
            authorization: 'retaliation',
            reason: 'retaliation',
            relation,
            message: '敌方近期实施过敌对打击，满足合法报复反击条件。',
        };
    }

    if (options.deterrence === true || hasStrategicStrikeDeterrenceAuthorization(state, attackerFactionId, targetFactionId, options)) {
        return {
            ok: true,
            code: 'STRIKE_AUTHORIZED',
            authorization: 'deterrence',
            reason: 'deterrence',
            relation,
            message: '具备战略威慑授权，允许执行有限威慑打击。',
        };
    }

    if (options.allowUndeclared === true) {
        return {
            ok: true,
            code: 'STRIKE_SANDBOX_OVERRIDE',
            authorization: 'sandbox_override',
            reason: 'sandbox_override',
            undeclared: true,
            relation,
            message: '沙盒自由模式放行未宣战战略打击。',
        };
    }

    return {
        ok: false,
        code: 'STRIKE_DIPLOMATIC_GATING_REJECTED',
        reason: 'strike_requires_war_retaliation_or_deterrence',
        authorization: null,
        relation,
        missingConditions: ['war', 'retaliation', 'deterrence'],
        message: '战略打击被外交规则拒绝：需处于正式战争状态、满足报复条件或具备合法威慑授权。',
    };
}

/**
 * 面向 CommandIntent 的统一战略打击外交合法性校验入口。
 */
export function evaluateStrategicStrikeLegality(state, intent = {}, options = {}) {
    const attackerFactionId = intent?.factionId ?? null;
    const targetTerritoryId = intent?.targetTerritory ?? intent?.territoryId ?? null;
    const targetTerritory = targetTerritoryId ? state?.territories?.[targetTerritoryId] : null;
    if (!attackerFactionId || !targetTerritory) {
        return {
            ok: false,
            code: 'STRIKE_INVALID_TARGET',
            reason: 'invalid_strike_target',
            authorization: null,
            missingConditions: ['valid_target_territory'],
            message: '战略打击缺少有效目标领土。',
        };
    }

    const controllers = getTerritoryControllerIds(targetTerritory)
        .filter((controllerId) => controllerId && controllerId !== attackerFactionId && state?.factions?.[controllerId]);
    if (controllers.length === 0) {
        return {
            ok: true,
            code: 'STRIKE_NEUTRAL_TARGET',
            authorization: 'neutral_target',
            reason: 'neutral_target',
            targetFactionIds: [],
            message: '目标地块无归属势力，无外交门禁阻断。',
        };
    }

    const evaluations = controllers.map((targetFactionId) => ({
        targetFactionId,
        ...canLaunchStrategicStrike(state, attackerFactionId, targetFactionId, options),
    }));
    const rejected = evaluations.find((item) => !item.ok);
    if (rejected) {
        return {
            ...rejected,
            targetTerritoryId,
            targetFactionIds: controllers,
            evaluations,
        };
    }

    return {
        ok: true,
        code: evaluations[0].code,
        authorization: evaluations[0].authorization,
        reason: evaluations[0].reason,
        targetTerritoryId,
        targetFactionId: evaluations[0].targetFactionId,
        targetFactionIds: controllers,
        evaluations,
        message: evaluations[0].message,
    };
}

/**
 * 创建一个战争目标。每场战争可以有一个主目标，用于指导 AI 与展示进度。
 */
export function createWarGoal(input = {}) {
    const type = normalizeWarGoalType(input.type);
    const targetTerritoryIds = Array.isArray(input.targetTerritoryIds) ? [...input.targetTerritoryIds] : [];
    const targetEntityIds = Array.isArray(input.targetEntityIds) ? [...input.targetEntityIds] : [];
    const defaultRequired = type === WAR_GOAL_TYPES.FACILITY_STRIKE && targetEntityIds.length > 0
        ? targetEntityIds.length
        : Math.max(1, targetTerritoryIds.length || 1);

    return {
        id: input.id ?? null,
        type,
        attackerFactionId: input.attackerFactionId ?? null,
        defenderFactionId: input.defenderFactionId ?? null,
        targetTerritoryIds,
        targetEntityIds,
        targetResourceType: input.targetResourceType ?? null,
        requiredControlCount: Number.isFinite(input.requiredControlCount)
            ? Math.max(1, Math.floor(input.requiredControlCount))
            : defaultRequired,
        deterrenceExhaustionThreshold: Number.isFinite(input.deterrenceExhaustionThreshold)
            ? clampNumber(input.deterrenceExhaustionThreshold, 20, 100, 55)
            : 55,
        deadlineAtMs: Number.isFinite(input.deadlineAtMs) ? input.deadlineAtMs : null,
        status: input.status ?? 'active',
        createdAtMs: Number.isFinite(input.createdAtMs) ? input.createdAtMs : 0,
        resolvedAtMs: Number.isFinite(input.resolvedAtMs) ? input.resolvedAtMs : null,
        resolutionReason: input.resolutionReason ?? null,
        progress: Number.isFinite(input.progress) ? clamp01(input.progress) : 0,
        reason: input.reason ?? '',
    };
}

/**
 * 评估战争目标进度：支持全部 5 类战争目标
 * (`border_pressure` / `resource_claim` / `facility_strike` / `deterrence` / `defensive_buffer`)。
 */
export function evaluateWarGoalProgress(state, warGoal) {
    if (!warGoal) {
        return { progress: 0, satisfied: false, controlledCount: 0, targetCount: 0, goalType: null };
    }

    const goalType = normalizeWarGoalType(warGoal.type);
    const targets = warGoal.targetTerritoryIds ?? [];
    const targetEntities = warGoal.targetEntityIds ?? [];

    if (goalType === WAR_GOAL_TYPES.FACILITY_STRIKE) {
        if (targetEntities.length > 0) {
            const entitiesById = state?.totalWarSandbox?.entities?.byId ?? {};
            const destroyedCount = targetEntities.filter((entityId) => {
                const entity = entitiesById[entityId];
                return !entity || entity.state === 'dead' || (Number(entity.hp) || 0) <= 0;
            }).length;
            const required = Math.min(targetEntities.length, Math.max(1, Number(warGoal.requiredControlCount) || targetEntities.length));
            return {
                goalType,
                controlledCount: destroyedCount,
                destroyedCount,
                targetCount: targetEntities.length,
                progress: clamp01(destroyedCount / required),
                satisfied: destroyedCount >= required,
            };
        }

        if (targets.length === 0) {
            return { goalType, progress: 0, satisfied: false, controlledCount: 0, targetCount: 0 };
        }

        const recentEvents = state?.totalWarSandbox?.combatEvents?.recent ?? [];
        const struckCount = targets.filter((territoryId) => {
            if (state?.territories?.[territoryId]?.owner === warGoal.attackerFactionId) {
                return true;
            }
            return recentEvents.some((event) => (
                event
                && event.factionId === warGoal.attackerFactionId
                && event.territoryId === territoryId
                && (event.occurredAtMs ?? 0) >= (warGoal.createdAtMs ?? 0)
                && ['strategic_impact', 'building_damaged', 'entity_destroyed'].includes(event.type)
                && ((Number(event.damage) || 0) > 0 || event.type === 'entity_destroyed')
            ));
        }).length;
        const required = Math.min(targets.length, Math.max(1, Number(warGoal.requiredControlCount) || targets.length));
        return {
            goalType,
            controlledCount: struckCount,
            struckCount,
            targetCount: targets.length,
            progress: clamp01(struckCount / required),
            satisfied: struckCount >= required,
        };
    }

    if (goalType === WAR_GOAL_TYPES.DETERRENCE) {
        const defender = state?.factions?.[warGoal.defenderFactionId];
        const exhaustionThreshold = clampNumber(warGoal.deterrenceExhaustionThreshold, 20, 100, 55);
        const exhaustionProgress = clamp01((Number(defender?.warExhaustion) || 0) / exhaustionThreshold);
        const controlledCount = targets.filter((territoryId) => (
            state?.territories?.[territoryId]?.owner === warGoal.attackerFactionId
        )).length;
        const territorialProgress = targets.length > 0 ? clamp01(controlledCount / targets.length) : 0;
        const defenderDefeated = Boolean(defender?.isDefeated || defender?.eliminated);
        const recentStrikes = (state?.totalWarSandbox?.combatEvents?.recent ?? []).filter((event) => (
            event
            && event.factionId === warGoal.attackerFactionId
            && (event.occurredAtMs ?? 0) >= (warGoal.createdAtMs ?? 0)
            && event.type === 'strategic_impact'
            && (Number(event.damage) || 0) > 0
            && (!event.territoryId || state?.territories?.[event.territoryId]?.owner === warGoal.defenderFactionId || targets.includes(event.territoryId))
        )).length;
        const strikeProgress = clamp01(recentStrikes * 0.5);
        const progress = defenderDefeated
            ? 1
            : clamp01(Math.max(exhaustionProgress, territorialProgress, strikeProgress, Number(warGoal.progress) || 0));
        return {
            goalType,
            controlledCount,
            targetCount: targets.length,
            progress: roundDiplomacyNumber(progress),
            satisfied: progress >= 1 || (targets.length > 0 && controlledCount >= targets.length),
        };
    }

    if (targets.length === 0) {
        return { goalType, progress: 0, satisfied: false, controlledCount: 0, targetCount: 0 };
    }

    const controlledCount = targets.filter((territoryId) => (
        state?.territories?.[territoryId]?.owner === warGoal.attackerFactionId
    )).length;
    const required = Math.min(targets.length, Math.max(1, Number(warGoal.requiredControlCount) || targets.length));

    return {
        goalType,
        controlledCount,
        targetCount: targets.length,
        progress: roundDiplomacyNumber(clamp01(controlledCount / required)),
        satisfied: controlledCount >= required,
    };
}

/**
 * 记录双边战争中的阵亡/兵团战损，供停火与降级评估读取。
 */
export function recordWarCasualties(state, factionAId, factionBId, lossesByFactionId = {}, options = {}) {
    const key = buildRelationKey(factionAId, factionBId);
    if (!key || !state?.totalWarSandbox) {
        return { ok: false, reason: 'invalid_factions' };
    }

    const root = normalizeDiplomacyRoot(state.totalWarSandbox.diplomacy);
    const previous = { ...createDefaultRelation(), ...(root.relations[key] ?? {}) };
    const existingCasualties = { ...(previous.casualties ?? {}) };
    Object.entries(lossesByFactionId || {}).forEach(([fid, delta]) => {
        const numeric = Math.max(0, Number(delta) || 0);
        if (fid && numeric > 0) {
            existingCasualties[fid] = (Number(existingCasualties[fid]) || 0) + numeric;
        }
    });

    const nextRelation = {
        ...previous,
        casualties: existingCasualties,
        lastChangeAtMs: resolveDiplomacyNowMs(state, options),
    };
    root.relations[key] = nextRelation;
    state.totalWarSandbox.diplomacy = root;
    return {
        ok: true,
        relationKey: key,
        relation: nextRelation,
        casualties: existingCasualties,
    };
}

function resolveWarPairCasualties(state, relation, factionAId, factionBId, options = {}) {
    const override = options.casualtiesByFactionId ?? null;
    const fromRelation = relation?.casualties ?? {};
    const warStartedAtMs = Number.isFinite(relation?.warStartedAtMs) ? relation.warStartedAtMs : 0;

    const countFromCombatEvents = (victimFactionId, opponentFactionId) => (
        (state?.totalWarSandbox?.combatEvents?.recent ?? []).filter((event) => (
            event
            && (event.occurredAtMs ?? 0) >= warStartedAtMs
            && (event.type === 'entity_destroyed' || event.type === 'formation_annihilated')
            && event.factionId === opponentFactionId
            && (
                event.victimFactionId === victimFactionId
                || (event.territoryId && state?.territories?.[event.territoryId]?.owner === victimFactionId)
            )
        )).length
    );

    const resolveOne = (fid, opponentId) => {
        if (override && Number.isFinite(Number(override[fid]))) {
            return Math.max(0, Number(override[fid]));
        }
        const recorded = Number(fromRelation[fid]);
        if (Number.isFinite(recorded) && recorded > 0) {
            return recorded;
        }
        const factionField = Number(state?.factions?.[fid]?.warCasualties);
        if (Number.isFinite(factionField) && factionField > 0) {
            return factionField;
        }
        const chronicleLost = Number(state?.matchChronicle?.statsByFactionId?.[fid]?.formationsLost);
        const eventLost = countFromCombatEvents(fid, opponentId);
        return Math.max(0, Number.isFinite(chronicleLost) ? chronicleLost : 0, eventLost);
    };

    const lossesA = resolveOne(factionAId, factionBId);
    const lossesB = resolveOne(factionBId, factionAId);
    return {
        [factionAId]: lossesA,
        [factionBId]: lossesB,
    };
}

/**
 * 评估单对交战势力的战争目标进度与战损/厌战停火条件。
 */
export function evaluateWarPairOutcome(state, factionAId, factionBId, options = {}) {
    const relationKey = buildRelationKey(factionAId, factionBId);
    if (!relationKey) {
        return { ok: false, reason: 'invalid_factions' };
    }
    const nowMs = resolveDiplomacyNowMs(state, options);
    const root = normalizeDiplomacyRoot(state?.totalWarSandbox?.diplomacy);
    const relation = { ...createDefaultRelation(), ...(root.relations[relationKey] ?? {}) };
    const pairGoals = Object.values(root.warGoals || {}).filter((goal) => (
        goal?.status === 'active'
        && (
            (goal.attackerFactionId === factionAId && goal.defenderFactionId === factionBId)
            || (goal.attackerFactionId === factionBId && goal.defenderFactionId === factionAId)
        )
    ));

    const goalEvaluations = pairGoals.map((goal) => ({
        goal,
        evaluation: evaluateWarGoalProgress(state, goal),
    }));
    const achievedGoalEntries = goalEvaluations.filter(({ evaluation }) => evaluation.satisfied);
    const expiredGoalEntries = goalEvaluations.filter(({ goal, evaluation }) => (
        !evaluation.satisfied
        && Number.isFinite(goal.deadlineAtMs)
        && nowMs >= goal.deadlineAtMs
    ));

    const casualties = resolveWarPairCasualties(state, relation, factionAId, factionBId, options);
    const lossesA = casualties[factionAId] ?? 0;
    const lossesB = casualties[factionBId] ?? 0;
    const minCasualties = Number.isFinite(options.minCasualties) ? options.minCasualties : CEASEFIRE_MIN_CASUALTIES;
    const lossRatioThreshold = Number.isFinite(options.lossRatioThreshold) ? options.lossRatioThreshold : CEASEFIRE_LOSS_RATIO;
    const lossRatioA = lossesA / Math.max(1, lossesB);
    const lossRatioB = lossesB / Math.max(1, lossesA);
    const maxLossRatio = roundDiplomacyNumber(Math.max(lossRatioA, lossRatioB));
    const exhaustionA = Number(state?.factions?.[factionAId]?.warExhaustion) || 0;
    const exhaustionB = Number(state?.factions?.[factionBId]?.warExhaustion) || 0;
    const exhaustionThreshold = Number.isFinite(options.warExhaustionThreshold)
        ? options.warExhaustionThreshold
        : CEASEFIRE_WAR_EXHAUSTION_THRESHOLD;

    const excessiveAsymmetricLoss = (lossesA >= minCasualties && lossRatioA >= lossRatioThreshold)
        || (lossesB >= minCasualties && lossRatioB >= lossRatioThreshold);
    const excessiveMutualAttrition = (lossesA >= minCasualties * 2 && lossesB >= minCasualties * 2);
    const excessiveExhaustion = Math.max(exhaustionA, exhaustionB) >= exhaustionThreshold;
    const excessiveCasualties = relation.state === DIPLOMACY_STATES.WAR
        && (excessiveAsymmetricLoss || excessiveMutualAttrition || excessiveExhaustion);

    let recommendedCeasefireReason = null;
    if (relation.state === DIPLOMACY_STATES.WAR) {
        if (achievedGoalEntries.length > 0 && (options.ceasefireOnAnyAchievedGoal !== false || achievedGoalEntries.length === pairGoals.length)) {
            recommendedCeasefireReason = 'war_goal_achieved';
        } else if (excessiveCasualties) {
            recommendedCeasefireReason = excessiveExhaustion && !excessiveAsymmetricLoss && !excessiveMutualAttrition
                ? 'war_exhaustion_ceasefire'
                : 'excessive_casualties';
        }
    }

    return {
        ok: true,
        relationKey,
        relation,
        casualties,
        maxLossRatio,
        excessiveCasualties,
        achievedGoalIds: achievedGoalEntries.map(({ goal }) => goal.id),
        expiredGoalIds: expiredGoalEntries.map(({ goal }) => goal.id),
        goalEvaluations,
        shouldTriggerCeasefire: Boolean(recommendedCeasefireReason),
        ceasefireReason: recommendedCeasefireReason,
    };
}

/**
 * 权威结算所有活跃战争目标、过量战损停火与到期制裁。
 * - 目标达成：标记 `achieved`，写入 `war_goal_achieved`，并触发权威原因 `war_goal_achieved` 的停火/降级事件；
 * - 战损比过高或严重厌战：未完成目标标记 `failed`，写入 `war_goal_failed`，并触发权威原因 `excessive_casualties` 的停火/降级事件；
 * - 到期制裁：标记 `expired` 并在无剩余活跃制裁时将 `sanctions` 关系恢复为 `tension`/`peace`。
 */
export function evaluateWarGoalsAndCeasefire(state, options = {}) {
    if (!state?.totalWarSandbox) {
        return {
            ok: false,
            achievedGoals: [],
            failedGoals: [],
            ceasefires: [],
            expiredSanctions: [],
            events: [],
        };
    }

    const nowMs = resolveDiplomacyNowMs(state, options);
    const root = normalizeDiplomacyRoot(state.totalWarSandbox.diplomacy);
    const achievedGoals = [];
    const failedGoals = [];
    const ceasefires = [];
    const expiredSanctions = [];
    const events = [];

    // 1. 清理已到期制裁（不影响 civicTradePauses）
    Object.entries(root.sanctions || {}).forEach(([sanctionKey, sanction]) => {
        if (sanction?.status === 'active' && Number.isFinite(sanction.expiresAtMs) && sanction.expiresAtMs <= nowMs) {
            const expired = {
                ...sanction,
                status: 'expired',
                endedAtMs: sanction.expiresAtMs,
            };
            root.sanctions[sanctionKey] = expired;
            expiredSanctions.push(expired);
            const ev = {
                type: 'sanctions_expired',
                sanctionId: expired.id,
                issuerFactionId: expired.issuerFactionId,
                targetFactionId: expired.targetFactionId,
                factionIds: [expired.issuerFactionId, expired.targetFactionId],
                occurredAtMs: nowMs,
                reason: 'sanctions_duration_elapsed',
            };
            events.push(ev);

            const relKey = buildRelationKey(expired.issuerFactionId, expired.targetFactionId);
            const reverseKey = buildSanctionKey(expired.targetFactionId, expired.issuerFactionId);
            const rel = relKey ? root.relations[relKey] : null;
            if (rel && rel.state === DIPLOMACY_STATES.SANCTIONS && !isSanctionRecordLive(root.sanctions[reverseKey], nowMs)) {
                root.relations[relKey] = {
                    ...rel,
                    state: (rel.tension ?? 0) >= TENSION_THRESHOLD ? DIPLOMACY_STATES.TENSION : DIPLOMACY_STATES.PEACE,
                    lastChangeAtMs: nowMs,
                    lastChangeReason: 'sanctions_expired',
                };
            }
        }
    });

    // 2. 先同步处理非交战状态的残留活跃目标或已超时目标
    Object.entries(root.warGoals || {}).forEach(([goalId, goal]) => {
        if (!goal || goal.status !== 'active') return;
        const progressInfo = evaluateWarGoalProgress(state, goal);
        const relKey = buildRelationKey(goal.attackerFactionId, goal.defenderFactionId);
        const relation = relKey ? root.relations[relKey] : null;
        const attackerDefeated = Boolean(state.factions?.[goal.attackerFactionId]?.isDefeated);

        if (progressInfo.satisfied) {
            const resolvedGoal = {
                ...goal,
                type: normalizeWarGoalType(goal.type),
                status: 'achieved',
                progress: 1,
                resolvedAtMs: nowMs,
                resolutionReason: 'war_goal_achieved',
            };
            root.warGoals[goalId] = resolvedGoal;
            achievedGoals.push(resolvedGoal);
            events.push({
                type: 'war_goal_achieved',
                warGoalId: goalId,
                warGoalType: resolvedGoal.type,
                attackerFactionId: goal.attackerFactionId,
                defenderFactionId: goal.defenderFactionId,
                factionIds: [goal.attackerFactionId, goal.defenderFactionId],
                occurredAtMs: nowMs,
                reason: 'war_goal_achieved',
            });
        } else if (attackerDefeated || (Number.isFinite(goal.deadlineAtMs) && nowMs >= goal.deadlineAtMs) || (relation && relation.state !== DIPLOMACY_STATES.WAR)) {
            const failureReason = attackerDefeated
                ? 'attacker_defeated'
                : ((Number.isFinite(goal.deadlineAtMs) && nowMs >= goal.deadlineAtMs) ? 'war_goal_expired' : 'war_ended_before_goal');
            const failedGoal = {
                ...goal,
                type: normalizeWarGoalType(goal.type),
                status: 'failed',
                progress: progressInfo.progress,
                resolvedAtMs: nowMs,
                resolutionReason: failureReason,
            };
            root.warGoals[goalId] = failedGoal;
            failedGoals.push(failedGoal);
            events.push({
                type: 'war_goal_failed',
                warGoalId: goalId,
                warGoalType: failedGoal.type,
                attackerFactionId: goal.attackerFactionId,
                defenderFactionId: goal.defenderFactionId,
                factionIds: [goal.attackerFactionId, goal.defenderFactionId],
                occurredAtMs: nowMs,
                reason: failureReason,
            });
        } else {
            root.warGoals[goalId] = {
                ...goal,
                type: normalizeWarGoalType(goal.type),
                progress: progressInfo.progress,
            };
        }
    });

    // 3. 对每场活跃战争评估停火与降级（目标已达成 或 战损/厌战超阈值）
    state.totalWarSandbox.diplomacy = root;
    Object.entries(root.relations || {}).forEach(([relationKey, relation]) => {
        if (relation?.state !== DIPLOMACY_STATES.WAR) return;
        const [factionAId, factionBId] = relationKey.split('::');
        if (!factionAId || !factionBId) return;

        const pairAchievedGoals = achievedGoals.filter((goal) => (
            (goal.attackerFactionId === factionAId && goal.defenderFactionId === factionBId)
            || (goal.attackerFactionId === factionBId && goal.defenderFactionId === factionAId)
        ));
        const pairOutcome = evaluateWarPairOutcome(state, factionAId, factionBId, { ...options, nowMs });

        let ceasefireReason = null;
        if (pairAchievedGoals.length > 0 && options.ceasefireOnGoalAchieved !== false) {
            ceasefireReason = 'war_goal_achieved';
        } else if (pairOutcome.excessiveCasualties) {
            ceasefireReason = pairOutcome.ceasefireReason ?? 'excessive_casualties';
        }

        if (!ceasefireReason) return;

        // 若因过量战损停火，把该战场上仍未达成的活跃战争目标标记为 failed
        if (ceasefireReason !== 'war_goal_achieved') {
            Object.entries(root.warGoals || {}).forEach(([goalId, goal]) => {
                if (!goal || goal.status !== 'active') return;
                const matchesPair = (goal.attackerFactionId === factionAId && goal.defenderFactionId === factionBId)
                    || (goal.attackerFactionId === factionBId && goal.defenderFactionId === factionAId);
                if (!matchesPair) return;
                const progressInfo = evaluateWarGoalProgress(state, goal);
                const failedGoal = {
                    ...goal,
                    type: normalizeWarGoalType(goal.type),
                    status: 'failed',
                    progress: progressInfo.progress,
                    resolvedAtMs: nowMs,
                    resolutionReason: ceasefireReason,
                };
                root.warGoals[goalId] = failedGoal;
                failedGoals.push(failedGoal);
                events.push({
                    type: 'war_goal_failed',
                    warGoalId: goalId,
                    warGoalType: failedGoal.type,
                    attackerFactionId: goal.attackerFactionId,
                    defenderFactionId: goal.defenderFactionId,
                    factionIds: [goal.attackerFactionId, goal.defenderFactionId],
                    occurredAtMs: nowMs,
                    reason: ceasefireReason,
                });
            });
        }

        const ceasefireResult = proposeCeasefire(state, factionAId, factionBId, {
            nowMs,
            durationMs: options.ceasefireDurationMs,
            reason: ceasefireReason,
        });
        if (ceasefireResult.ok) {
            const enrichedRelation = {
                ...ceasefireResult.relation,
                lastCeasefireCause: ceasefireReason,
                lastLossRatio: pairOutcome.maxLossRatio,
            };
            root.relations[ceasefireResult.relationKey] = enrichedRelation;
            const enrichedEvent = {
                ...ceasefireResult.event,
                authoritativeReason: ceasefireReason,
                casualties: pairOutcome.casualties,
                lossRatio: pairOutcome.maxLossRatio,
                achievedGoalIds: pairAchievedGoals.map((goal) => goal.id),
            };
            ceasefires.push({
                relationKey: ceasefireResult.relationKey,
                relation: enrichedRelation,
                event: enrichedEvent,
                reason: ceasefireReason,
            });
            events.push(enrichedEvent);

            if (state.realtime) {
                const nameA = state.factions?.[factionAId]?.name ?? factionAId;
                const nameB = state.factions?.[factionBId]?.name ?? factionBId;
                const reasonText = ceasefireReason === 'war_goal_achieved'
                    ? '战争目标已达成，双方签订停火协议进入降级窗口。'
                    : `战损与战争负担超过承受上限（战损比 ${pairOutcome.maxLossRatio}），双方被迫停火止损。`;
                queueWorldEvent(state, {
                    category: 'diplomacy',
                    severity: 'notice',
                    factionIds: [factionAId, factionBId],
                    watchPriority: 74,
                    dedupeKey: `ceasefire_auto:${relationKey}:${ceasefireReason}:${Math.floor(nowMs / 10000)}`,
                    title: `${nameA} 与 ${nameB} 停火降级`,
                    summary: reasonText,
                    details: {
                        diplomacyEventType: 'ceasefire_agreed',
                        reason: ceasefireReason,
                        casualties: pairOutcome.casualties,
                        lossRatio: pairOutcome.maxLossRatio,
                        achievedGoalIds: pairAchievedGoals.map((goal) => goal.id),
                    },
                    occurredAtMs: nowMs,
                });
            }
        }
    });

    if (events.length > 0) {
        root.recentEvents = [...events.slice().reverse(), ...(root.recentEvents ?? [])].slice(0, 32);
    }
    state.totalWarSandbox.diplomacy = root;

    return {
        ok: true,
        achievedGoals,
        failedGoals,
        ceasefires,
        expiredSanctions,
        events,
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
 * 外交态势摘要：同时供本地规则、LLM prompt 与 `render_game_to_text()` 使用，
 * 保证三条链路看到同一份外交、制裁与战争目标真值。
 */
export function summarizeDiplomacy(state, factionId, options = {}) {
    const root = normalizeDiplomacyRoot(state?.totalWarSandbox?.diplomacy);
    const nowMs = resolveDiplomacyNowMs(state, options);
    const factionIds = Object.keys(state?.factions ?? {}).filter((id) => id !== factionId);
    const activeSanctions = getActiveSanctions(state, factionId, { nowMs });
    const sanctioningSet = new Set(activeSanctions.imposedBySelf.map((record) => record.targetFactionId));
    const sanctionedBySet = new Set(activeSanctions.imposedOnSelf.map((record) => record.issuerFactionId));
    const sanctionsEffects = evaluateSanctionsEffects(state, factionId, { nowMs });

    const relations = factionIds
        .map((otherId) => {
            const relation = getDiplomaticRelation(state, factionId, otherId);
            const allied = areFactionsAllied(state, factionId, otherId);
            const sanctioning = sanctioningSet.has(otherId);
            const sanctionedBy = sanctionedBySet.has(otherId);
            const sanctionsActive = sanctioning || sanctionedBy;
            const civicTrade = describeCivicTradePolicy(state, factionId, otherId, { includeAudit: options.includeCivicAudit === true });
            return {
                factionId: otherId,
                state: relation.state,
                tension: Math.round(relation.tension),
                atWar: relation.state === DIPLOMACY_STATES.WAR,
                allied,
                sanctioning,
                sanctionedBy,
                sanctionsActive,
                ceasefireUntilMs: relation.ceasefireUntilMs,
                lastChangeReason: relation.lastChangeReason ?? null,
                ...(civicTrade ? { civicTrade } : {}),
            };
        })
        .sort((left, right) => right.tension - left.tension);

    const activeWarGoals = Object.values(root.warGoals)
        .filter((goal) => goal?.status === 'active' && (
            goal.attackerFactionId === factionId || goal.defenderFactionId === factionId
        ))
        .map((goal) => {
            const normalizedType = normalizeWarGoalType(goal.type);
            const evaluation = evaluateWarGoalProgress(state, goal);
            return {
                ...goal,
                type: normalizedType,
                ...evaluation,
                role: goal.attackerFactionId === factionId ? 'attacker' : 'defender',
            };
        });

    const resolvedWarGoals = Object.values(root.warGoals)
        .filter((goal) => goal && goal.status !== 'active' && (
            goal.attackerFactionId === factionId || goal.defenderFactionId === factionId
        ))
        .sort((left, right) => (right.resolvedAtMs ?? 0) - (left.resolvedAtMs ?? 0))
        .slice(0, 6)
        .map((goal) => ({
            ...goal,
            type: normalizeWarGoalType(goal.type),
            role: goal.attackerFactionId === factionId ? 'attacker' : 'defender',
        }));

    const recentEvents = (root.recentEvents ?? [])
        .filter((event) => !event?.factionIds || event.factionIds.includes(factionId))
        .slice(0, 8);

    const alliedWith = getAlliedFactionIds(state, factionId);
    return {
        factionId,
        atWarWith: relations.filter((relation) => relation.atWar).map((relation) => relation.factionId),
        alliedWith,
        // 只有真正交战的势力才算"可攻击目标"。
        hostileFactionIds: relations
            .filter((relation) => relation.atWar)
            .map((relation) => relation.factionId),
        sanctionedTargets: [...sanctioningSet],
        sanctionedBy: [...sanctionedBySet],
        sanctions: {
            imposed: activeSanctions.imposedBySelf,
            received: activeSanctions.imposedOnSelf,
            effects: sanctionsEffects,
        },
        warGoalTypes: CANONICAL_WAR_GOAL_TYPES,
        relations: options.verbose ? relations : relations.slice(0, 6),
        activeWarGoals,
        resolvedWarGoals,
        recentEvents,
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
        const inferredGoalType = options.goalType
            || (options.reason === 'strategic_strike' ? WAR_GOAL_TYPES.FACILITY_STRIKE : WAR_GOAL_TYPES.BORDER_PRESSURE);
        warGoal = createWarGoal({
            id: goalId,
            type: inferredGoalType,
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
                type: normalizeWarGoalType(g.type),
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

function roundDiplomacyNumber(value) {
    return Number.isFinite(value) ? Math.round(value * 1000) / 1000 : 0;
}
