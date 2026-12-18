/**
 * @file matchChronicleAnalytics.js
 * @description 战局编年史里程碑记录、各势力与大模型战力天梯评分卡计算、跨局本地天梯聚合器。
 */

export const CHRONICLE_MILESTONE_LIMIT = 120;

function isLiveFormationEntity(entity = {}) {
    if (!entity || !entity.id || entity.state === 'dead') return false;
    if (entity.metadata?.isFacilityAnchor) return false;
    if (entity.metadata?.isFormation) return true;
    return entity.category === 'unit' || entity.category === 'vehicle';
}

export function estimateLiveFormationStrength(entity = {}) {
    if (!entity || entity.state === 'dead') return 0;
    const maxHp = Math.max(1, Number(entity.maxHp) || 1000);
    const hp = Math.max(0, Number(entity.hp ?? maxHp) || 0);
    const hpRatio = Math.max(0, Math.min(1, hp / maxHp));
    const baseCount = Number(entity.metadata?.representedCount) || 5000;
    return Math.round(baseCount * hpRatio);
}

export const CHRONICLE_CATEGORIES = Object.freeze({
    WAR: 'war',
    BETRAYAL: 'betrayal',
    CAPITAL: 'capital',
    COMBAT: 'combat',
    STRIKE: 'strike',
    ECONOMY: 'economy',
    CRISIS: 'crisis',
    COALITION: 'coalition',
    ELIMINATION: 'elimination',
    VICTORY: 'victory',
});

export const TIER_ORDER = Object.freeze({
    S: 5,
    A: 4,
    B: 3,
    C: 2,
    D: 1,
});

export function createDefaultFactionStat() {
    return {
        model: null,
        providerLabel: null,
        source: null,
        decisionsTotal: 0,
        decisionsFailed: 0,
        proposalsAccepted: 0,
        proposalsRejected: 0,
        proposalsDeferred: 0,
        totalLatencyMs: 0,
        latencySamples: 0,
        warsDeclared: 0,
        treatiesBroken: 0,
        territoriesCaptured: 0,
        territoriesLost: 0,
        capitalsCaptured: 0,
        capitalsLost: 0,
        formationsDestroyed: 0,
        formationsLost: 0,
        infantryDestroyed: 0,
        infantryLost: 0,
        armorDestroyed: 0,
        armorLost: 0,
        artilleryDestroyed: 0,
        artilleryLost: 0,
        airSorties: 0,
        airKills: 0,
        airLosses: 0,
        strategicBombings: 0,
        navalOperations: 0,
        navalKills: 0,
        navalLosses: 0,
        amphibiousLandings: 0,
        amphibiousCaptures: 0,
        supplyConvoys: 0,
        supplyShortageTicks: 0,
        missilesLaunched: 0,
        missilesIntercepted: 0,
        cablesSent: 0,
        deceptiveCablesSent: 0,
        cognitiveOpsCount: 0,
        airborneDrops: 0,
        scorchedEarthCount: 0,
        bankruptcyTicks: 0,
        peakTerritories: 0,
        peakPower: 0,
        peakMoney: 0,
    };
}

export function classifyFormationDomainBranch(entity = {}) {
    const branch = String(entity?.metadata?.formationBranch || entity?.type || '').toLowerCase();
    if (branch === 'fighter_wing' || branch === 'strike_wing' || branch === 'recon_wing' || branch.includes('air') || branch.includes('fighter') || branch.includes('strike_wing')) {
        if (branch === 'air_defense_brigade') return 'artillery';
        return 'air';
    }
    if (branch === 'naval_task_force' || branch.includes('naval') || branch.includes('fleet')) {
        return 'naval';
    }
    if (branch === 'armored_division' || branch.includes('armor') || branch.includes('tank')) {
        return 'armor';
    }
    if (
        branch === 'artillery_brigade'
        || branch === 'air_defense_brigade'
        || branch === 'missile_brigade'
        || branch.includes('artillery')
        || branch.includes('missile')
    ) {
        return 'artillery';
    }
    return 'infantry';
}

export function recordChronicleFormationLoss(state, {
    killerFactionId = null,
    victimFactionId = null,
    entity = null,
} = {}) {
    const domain = classifyFormationDomainBranch(entity);
    if (killerFactionId && killerFactionId !== victimFactionId) {
        incrementFactionChronicleStat(state, killerFactionId, 'formationsDestroyed', 1);
        if (domain === 'air') incrementFactionChronicleStat(state, killerFactionId, 'airKills', 1);
        else if (domain === 'naval') incrementFactionChronicleStat(state, killerFactionId, 'navalKills', 1);
        else if (domain === 'armor') incrementFactionChronicleStat(state, killerFactionId, 'armorDestroyed', 1);
        else if (domain === 'artillery') incrementFactionChronicleStat(state, killerFactionId, 'artilleryDestroyed', 1);
        else incrementFactionChronicleStat(state, killerFactionId, 'infantryDestroyed', 1);
    }
    if (victimFactionId) {
        incrementFactionChronicleStat(state, victimFactionId, 'formationsLost', 1);
        if (domain === 'air') incrementFactionChronicleStat(state, victimFactionId, 'airLosses', 1);
        else if (domain === 'naval') incrementFactionChronicleStat(state, victimFactionId, 'navalLosses', 1);
        else if (domain === 'armor') incrementFactionChronicleStat(state, victimFactionId, 'armorLost', 1);
        else if (domain === 'artillery') incrementFactionChronicleStat(state, victimFactionId, 'artilleryLost', 1);
        else incrementFactionChronicleStat(state, victimFactionId, 'infantryLost', 1);
    }
}

export function createEmptyMatchChronicle(state = null) {
    const seed = state?.turnSeed || state?.campaignMap?.seed || 'match';
    const factionIds = Object.keys(state?.factions || {}).sort().join('-');
    return {
        matchId: `${seed}_${factionIds || 'sandbox'}`,
        milestones: [],
        monologues: [],
        factionStats: {},
    };
}

function ensureMutableChronicle(state) {
    if (!state || Object.isFrozen(state)) {
        return null;
    }
    const existing = state.matchChronicle;
    if (!existing || typeof existing !== 'object') {
        state.matchChronicle = createEmptyMatchChronicle(state);
        return state.matchChronicle;
    }

    if (Object.isFrozen(existing)) {
        state.matchChronicle = {
            ...existing,
            matchId: existing.matchId || createEmptyMatchChronicle(state).matchId,
            milestones: Array.isArray(existing.milestones) ? [...existing.milestones] : [],
            monologues: Array.isArray(existing.monologues) ? [...existing.monologues] : [],
            factionStats: existing.factionStats ? { ...existing.factionStats } : {},
        };
        return state.matchChronicle;
    }

    if (!existing.matchId) {
        existing.matchId = createEmptyMatchChronicle(state).matchId;
    }
    if (!Array.isArray(existing.milestones) || Object.isFrozen(existing.milestones)) {
        existing.milestones = Array.isArray(existing.milestones) ? [...existing.milestones] : [];
    }
    if (!Array.isArray(existing.monologues) || Object.isFrozen(existing.monologues)) {
        existing.monologues = Array.isArray(existing.monologues) ? [...existing.monologues] : [];
    }
    if (!existing.factionStats || Object.isFrozen(existing.factionStats)) {
        existing.factionStats = existing.factionStats ? { ...existing.factionStats } : {};
    }
    return existing;
}

export function ensureMatchChronicle(state) {
    return ensureMutableChronicle(state);
}

export function ensureFactionChronicleStat(state, factionId) {
    if (!factionId) return null;
    const root = ensureMutableChronicle(state);
    if (!root) return null;
    const existing = root.factionStats[factionId];
    if (!existing || Object.isFrozen(existing)) {
        root.factionStats[factionId] = {
            ...createDefaultFactionStat(),
            ...(existing || {}),
        };
    }
    return root.factionStats[factionId];
}

export function incrementFactionChronicleStat(state, factionId, field, delta = 1) {
    const stat = ensureFactionChronicleStat(state, factionId);
    if (!stat || !field) return null;
    stat[field] = Math.max(0, (Number(stat[field]) || 0) + (Number(delta) || 0));
    return stat;
}

export function recordChronicleMilestone(state, entry = {}) {
    const root = ensureMutableChronicle(state);
    if (!root) return null;

    const dedupeKey = entry.dedupeKey || null;
    if (dedupeKey && root.milestones.some((item) => item?.dedupeKey === dedupeKey)) {
        return null;
    }

    const timeMs = Number.isFinite(Number(entry.timeMs))
        ? Number(entry.timeMs)
        : (Number(state.simulationTimeMs) || 0);
    const seq = root.milestones.length + 1;
    const milestone = {
        id: entry.id || `ms_${String(seq).padStart(4, '0')}_${Math.round(timeMs)}`,
        dedupeKey,
        day: Math.max(1, Math.floor(timeMs / 60000) + 1),
        timeMs,
        category: entry.category || CHRONICLE_CATEGORIES.COMBAT,
        severity: entry.severity || 'info',
        title: entry.title || '',
        summary: entry.summary || '',
        factionIds: Array.isArray(entry.factionIds) ? entry.factionIds.filter(Boolean) : [],
        territoryId: entry.territoryId ?? null,
        badge: entry.badge ?? null,
    };

    root.milestones.push(milestone);
    if (root.milestones.length > CHRONICLE_MILESTONE_LIMIT) {
        root.milestones = root.milestones.slice(-CHRONICLE_MILESTONE_LIMIT);
    }
    return milestone;
}

export const CHRONICLE_MONOLOGUE_LIMIT = 80;

export function recordChronicleMonologue(state, factionId, entry = {}) {
    const root = ensureMutableChronicle(state);
    if (!root || !factionId) return null;
    const faction = state.factions?.[factionId];
    const timeMs = Number.isFinite(Number(entry.timeMs))
        ? Number(entry.timeMs)
        : (Number(state.simulationTimeMs) || 0);
    const summary = String(entry.reasoningSummary || '').trim().slice(0, 320);
    const trace = String(entry.thinkingTrace || '').trim().slice(0, 1200);
    if (!summary && !trace) return null;

    const monologue = {
        id: entry.decisionRecordId || `mono_${factionId}_${Math.round(timeMs)}_${root.monologues.length + 1}`,
        factionId,
        factionName: faction?.name || factionId,
        color: faction?.color || '#94a3b8',
        model: entry.model || null,
        providerLabel: entry.providerLabel || null,
        source: entry.source || 'llm',
        day: Math.max(1, Math.floor(timeMs / 60000) + 1),
        timeMs,
        reasoningSummary: summary,
        thinkingTrace: trace,
        acceptedTypes: Array.isArray(entry.acceptedTypes) ? entry.acceptedTypes.slice(0, 6) : [],
    };
    root.monologues.push(monologue);
    if (root.monologues.length > CHRONICLE_MONOLOGUE_LIMIT) {
        root.monologues = root.monologues.slice(-CHRONICLE_MONOLOGUE_LIMIT);
    }
    return monologue;
}

export function recordChronicleDecision(state, factionId, {
    source = null,
    model = null,
    providerLabel = null,
    accepted = 0,
    rejected = 0,
    deferred = 0,
    failed = false,
    latencyMs = null,
} = {}) {
    const stat = ensureFactionChronicleStat(state, factionId);
    if (!stat) return null;

    if (model) stat.model = model;
    if (providerLabel) stat.providerLabel = providerLabel;
    if (source) stat.source = source;

    stat.decisionsTotal += 1;
    if (failed) stat.decisionsFailed += 1;
    stat.proposalsAccepted += Math.max(0, Number(accepted) || 0);
    stat.proposalsRejected += Math.max(0, Number(rejected) || 0);
    stat.proposalsDeferred += Math.max(0, Number(deferred) || 0);
    if (Number.isFinite(latencyMs) && latencyMs >= 0) {
        stat.totalLatencyMs += Math.round(latencyMs);
        stat.latencySamples += 1;
    }
    return stat;
}

export function computeLiveArmyByFaction(state) {
    const armyMap = {};
    const sandbox = state?.totalWarSandbox;
    const isCampaign = Boolean(state?.campaignMap && sandbox?.entities?.byId);
    if (isCampaign) {
        Object.values(sandbox.entities.byId).forEach((entity) => {
            if (!isLiveFormationEntity(entity) || !entity.factionId) return;
            armyMap[entity.factionId] = (armyMap[entity.factionId] || 0) + estimateLiveFormationStrength(entity);
        });
    }
    Object.values(state?.factions || {}).forEach((faction) => {
        if (!faction?.id || armyMap[faction.id] !== undefined) return;
        const legacy = (faction.totalArmy?.regulars ?? 0) + (faction.totalArmy?.militia ?? 0);
        armyMap[faction.id] = Math.round(faction.militaryPower ?? legacy);
    });
    return armyMap;
}

export function recordChroniclePeakSnapshot(state) {
    // 峰值统计不需要每个经济 tick 都重算：30 游戏秒一次即可，
    // 避免 4x 推演时每 2.5 秒执行一次全量军队/领地扫描造成主线程长任务。
    const nowMs = Number(state.simulationTimeMs) || 0;
    const lastPeakMs = Number(state?.chronicle?.lastPeakSnapshotMs) || 0;
    if (nowMs - lastPeakMs < 30000) return;
    const root = ensureMutableChronicle(state);
    if (!root) return;
    root.lastPeakSnapshotMs = nowMs;

    const territoryCountByFaction = {};
    const supplyShortageByFaction = {};
    Object.values(state.territories || {}).forEach((territory) => {
        if (territory?.owner) {
            territoryCountByFaction[territory.owner] = (territoryCountByFaction[territory.owner] || 0) + 1;
            if (territory.has_supply_shortage || territory.is_supplied === false) {
                supplyShortageByFaction[territory.owner] = true;
            }
        }
    });
    const armyMap = computeLiveArmyByFaction(state);

    Object.values(state.factions || {}).forEach((faction) => {
        if (!faction?.id) return;
        const stat = ensureFactionChronicleStat(state, faction.id);
        if (!stat) return;
        const owned = territoryCountByFaction[faction.id] || 0;
        const power = Math.round(armyMap[faction.id] || 0);
        const money = Math.round(Number(faction.money) || 0);
        if (owned > stat.peakTerritories) stat.peakTerritories = owned;
        if (power > stat.peakPower) stat.peakPower = power;
        if (money > stat.peakMoney) stat.peakMoney = money;
        if (money <= 0 && (Number(faction.lastUpkeepDeficit) || 0) > 0) {
            stat.bankruptcyTicks += 1;
        }
        if (supplyShortageByFaction[faction.id]) {
            stat.supplyShortageTicks = (Number(stat.supplyShortageTicks) || 0) + 1;
        }
    });
}
