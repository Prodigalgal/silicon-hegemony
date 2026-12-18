import { MISSION_STATUSES, MISSION_TYPES } from '../totalWarSandboxSchema.js';

const BATTLE_REPORT_ENTITY_LIMIT = 24;

export function mergeMissionBattleReport(mission, patch, now) {
    const previous = mission.metadata?.battleReport || createEmptyBattleReport(mission, now);
    const next = {
        ...previous,
        updatedAtMs: now,
        shotsFired: previous.shotsFired + (patch.shotsFired || 0),
        hits: previous.hits + (patch.hits || 0),
        misses: previous.misses + (patch.misses || 0),
        outOfRangeShots: previous.outOfRangeShots + (patch.outOfRangeShots || 0),
        cooldownSkips: previous.cooldownSkips + (patch.cooldownSkips || 0),
        damageDealt: previous.damageDealt + (patch.damageDealt || 0),
        damageTaken: previous.damageTaken + (patch.damageTaken || 0),
        destroyedEntityIds: appendUniqueLimited(previous.destroyedEntityIds, patch.destroyedEntityIds),
        damagedBuildingIds: appendUniqueLimited(previous.damagedBuildingIds, patch.damagedBuildingIds),
        retreatedEntityIds: appendUniqueLimited(previous.retreatedEntityIds, patch.retreatedEntityIds),
        interceptorEntityIds: appendUniqueLimited(previous.interceptorEntityIds, patch.interceptorEntityIds),
        combatEventIds: appendUniqueLimited(previous.combatEventIds, patch.combatEventIds),
        interceptorAmmoSpent: (previous.interceptorAmmoSpent || 0) + (patch.interceptorAmmoSpent || 0),
        // 导弹库存是发射平台状态快照，取最新值而非累加。
        missileStockpileAfter: Number.isFinite(patch.missileStockpileAfter)
            ? patch.missileStockpileAfter
            : previous.missileStockpileAfter,
        interceptSaturation: patch.interceptSaturation ?? previous.interceptSaturation,
        ammunitionReadiness: patch.ammunitionReadiness ?? previous.ammunitionReadiness,
        fuelReadiness: patch.fuelReadiness ?? previous.fuelReadiness,
        powerReadiness: patch.powerReadiness ?? previous.powerReadiness,
        computeReadiness: patch.computeReadiness ?? previous.computeReadiness,
        radarDetection: patch.radarDetection ?? previous.radarDetection,
        radarPowerQuality: patch.radarPowerQuality ?? previous.radarPowerQuality,
        areaAirDefense: patch.areaAirDefense ?? previous.areaAirDefense,
        maxRange: Math.max(previous.maxRange || 0, patch.maxRange || 0),
        minDistance: Number.isFinite(patch.minDistance)
            ? Math.min(previous.minDistance ?? patch.minDistance, patch.minDistance)
            : previous.minDistance,
        captured: patch.captured ?? previous.captured,
        contested: patch.contested ?? previous.contested,
        collapsed: patch.collapsed ?? previous.collapsed,
        collapseReason: patch.collapseReason ?? previous.collapseReason,
        defenderCohesion: Number.isFinite(patch.defenderCohesion) ? patch.defenderCohesion : previous.defenderCohesion,
        retreated: patch.retreated ?? previous.retreated,
        retreatReason: patch.retreatReason ?? previous.retreatReason,
        strategicStrike: patch.strategicStrike ?? previous.strategicStrike,
        weaponType: patch.weaponType ?? previous.weaponType,
        intercepted: patch.intercepted ?? previous.intercepted,
        airMission: patch.airMission ?? previous.airMission,
        grantedAirControl: patch.grantedAirControl ?? previous.grantedAirControl,
        damagedFacilityKey: patch.damagedFacilityKey ?? previous.damagedFacilityKey,
        blackoutTriggered: patch.blackoutTriggered ?? previous.blackoutTriggered,
        navalMission: patch.navalMission ?? previous.navalMission,
        wonSeaZone: patch.wonSeaZone ?? previous.wonSeaZone,
        fortReduced: patch.fortReduced ?? previous.fortReduced,
        occupationProgress: Number.isFinite(patch.occupationProgress)
            ? patch.occupationProgress
            : previous.occupationProgress,
        controllerFactionId: patch.controllerFactionId ?? previous.controllerFactionId,
    };

    mission.metadata = {
        ...(mission.metadata || {}),
        battleReport: next,
    };
    return next;
}

export function buildMissionBattleReport(mission, now) {
    const previous = mission.metadata?.battleReport || createEmptyBattleReport(mission, now);
    return {
        ...previous,
        completedAtMs: mission.status === MISSION_STATUSES.FAILED ? previous.completedAtMs : now,
        failedAtMs: mission.status === MISSION_STATUSES.FAILED ? now : previous.failedAtMs,
        summary: buildBattleReportSummary(mission, previous),
    };
}

function createEmptyBattleReport(mission, now) {
    return {
        missionId: mission.id,
        missionType: mission.type,
        factionId: mission.factionId,
        targetTerritoryId: mission.targetTerritoryId,
        startedAtMs: mission.startedAtMs ?? mission.createdAtMs ?? now,
        updatedAtMs: now,
        completedAtMs: null,
        failedAtMs: null,
        shotsFired: 0,
        hits: 0,
        misses: 0,
        outOfRangeShots: 0,
        cooldownSkips: 0,
        damageDealt: 0,
        damageTaken: 0,
        maxRange: 0,
        minDistance: null,
        destroyedEntityIds: [],
        damagedBuildingIds: [],
        retreatedEntityIds: [],
        interceptorEntityIds: [],
        combatEventIds: [],
        interceptorAmmoSpent: 0,
        missileStockpileAfter: null,
        interceptSaturation: null,
        ammunitionReadiness: null,
        fuelReadiness: null,
        powerReadiness: null,
        computeReadiness: null,
        radarDetection: null,
        radarPowerQuality: null,
        areaAirDefense: null,
        captured: false,
        contested: false,
        collapsed: false,
        collapseReason: null,
        defenderCohesion: 1,
        retreated: false,
        retreatReason: null,
        strategicStrike: false,
        weaponType: null,
        intercepted: false,
        airMission: null,
        grantedAirControl: false,
        damagedFacilityKey: null,
        blackoutTriggered: false,
        navalMission: null,
        wonSeaZone: false,
        fortReduced: false,
        occupationProgress: 0,
        controllerFactionId: null,
        summary: '',
    };
}

function buildBattleReportSummary(mission, battleReport) {
    if (mission.type === MISSION_TYPES.STRATEGIC_STRIKE) {
        if (battleReport.intercepted) {
            return `${mission.factionId} launched ${battleReport.weaponType || 'strategic strike'} at ${mission.targetTerritoryId}; missile was intercepted.`;
        }
        return `${mission.factionId} struck ${mission.targetTerritoryId} with ${battleReport.weaponType || 'strategic strike'} for ${battleReport.damageDealt || 0} damage.`;
    }
    if (mission.type === MISSION_TYPES.AIR_SORTIE || mission.type === MISSION_TYPES.NAVAL_OPERATION) {
        const mode = battleReport.airMission || battleReport.navalMission || mission.type;
        return `${mission.factionId} conducted ${mode} at ${mission.targetTerritoryId} and dealt ${battleReport.damageDealt || 0} damage.`;
    }
    if (battleReport.retreated) {
        return `${mission.factionId} retreated from ${mission.targetTerritoryId}: ${battleReport.retreatReason || 'assault force routed'}.`;
    }
    if (battleReport.captured) {
        return `${mission.factionId} captured ${mission.targetTerritoryId} after ${battleReport.shotsFired} assault exchanges.`;
    }
    if (battleReport.contested) {
        return `${mission.factionId} contested ${mission.targetTerritoryId}; occupation progress ${Math.round((battleReport.occupationProgress || 0) * 100)}%.`;
    }
    return `${mission.factionId} assaulted ${mission.targetTerritoryId} with ${battleReport.shotsFired} combat exchanges.`;
}

export function appendUniqueLimited(existingItems = [], newItems = []) {
    const items = Array.isArray(newItems) ? newItems : [];
    return [...new Set([...(existingItems || []), ...items.filter(Boolean)])].slice(-BATTLE_REPORT_ENTITY_LIMIT);
}
