import {
    RESOURCE_TYPES,
} from './economyResourceCatalog.js';
import {
    BUILDING_ENTITY_TYPES,
    UNIT_ENTITY_TYPES,
    VEHICLE_ENTITY_TYPES,
} from './totalWarSandboxSchema.js';
import { isStrategicInterceptorEntity } from './strategicWeaponCatalog.js';

export const STRATEGIC_MAP_PLANE_WIDTH = 4;
export const STRATEGIC_MAP_PLANE_HEIGHT = 2;

export const STRATEGIC_COVERAGE_KINDS = Object.freeze({
    AIR_DEFENSE: 'airDefense',
    RADAR: 'radar',
    STRIKE: 'strike',
});

export const STRATEGIC_COVERAGE_RADII = Object.freeze({
    airDefense: 0.31,
    droneRadar: 0.19,
    missileRadar: 0.27,
    missileStrike: 0.42,
    reconRadar: 0.17,
});

export const STRATEGIC_INTERCEPTOR_DEFAULT_AMMO = 4;
export const STRATEGIC_INTERCEPTOR_DEFAULT_COOLDOWN_MS = 4000;
export const STRATEGIC_INTERCEPTOR_MAX_ENGAGEMENTS_PER_STRIKE = 4;
export const STRATEGIC_POWER_SHORTAGE_INTERCEPTION_THRESHOLD = 0.15;
export const STRATEGIC_POWER_SHORTAGE_MIN_INTERCEPTION_MODIFIER = 0.35;
export const STRATEGIC_RADAR_POWER_SHORTAGE_THRESHOLD = 0.15;
export const STRATEGIC_RADAR_POWER_SHORTAGE_MIN_QUALITY = 0.4;

/**
 * 发射平台默认导弹库存。
 * 库存挂在 launcher 实体的 metadata.missileStockpile 上，与防空拦截弹 metadata.interceptorAmmo 对称：
 * 发射消耗、经济 tick 用同地块 settlement 库存补给。这样「无库存不能发射」成为可观测、可补给的真实约束，
 * 而不是靠按钮禁用。
 */
export const STRATEGIC_LAUNCHER_DEFAULT_MISSILE_STOCKPILE = 3;

export function strategicMapPositionFromLonLat(longitude, latitude) {
    const numericLongitude = Number(longitude);
    const numericLatitude = Number(latitude);
    if (!Number.isFinite(numericLongitude) || !Number.isFinite(numericLatitude)) {
        return null;
    }

    return {
        x: (normalizeLongitude(numericLongitude) / 180) * (STRATEGIC_MAP_PLANE_WIDTH / 2),
        y: (clamp(numericLatitude, -90, 90) / 90) * (STRATEGIC_MAP_PLANE_HEIGHT / 2),
        z: 0,
    };
}

export function resolveStrategicEntityCoverage(entity = {}) {
    if (!entity?.id || entity.state === 'dead' || entity.state === 'disabled') {
        return [];
    }

    if (entity.type === BUILDING_ENTITY_TYPES.AIR_DEFENSE_SITE) {
        return [{ kind: STRATEGIC_COVERAGE_KINDS.AIR_DEFENSE, radius: STRATEGIC_COVERAGE_RADII.airDefense }];
    }
    if (entity.type === BUILDING_ENTITY_TYPES.MISSILE_SILO) {
        return [
            { kind: STRATEGIC_COVERAGE_KINDS.RADAR, radius: STRATEGIC_COVERAGE_RADII.missileRadar },
            { kind: STRATEGIC_COVERAGE_KINDS.STRIKE, radius: STRATEGIC_COVERAGE_RADII.missileStrike },
        ];
    }
    if (entity.type === VEHICLE_ENTITY_TYPES.MOBILE_MISSILE_LAUNCHER) {
        return [
            { kind: STRATEGIC_COVERAGE_KINDS.RADAR, radius: STRATEGIC_COVERAGE_RADII.missileRadar * 0.92 },
            { kind: STRATEGIC_COVERAGE_KINDS.STRIKE, radius: STRATEGIC_COVERAGE_RADII.missileStrike * 0.86 },
        ];
    }
    if (entity.type === VEHICLE_ENTITY_TYPES.DRONE) {
        return [{ kind: STRATEGIC_COVERAGE_KINDS.RADAR, radius: STRATEGIC_COVERAGE_RADII.droneRadar }];
    }
    if (entity.type === UNIT_ENTITY_TYPES.RECON) {
        return [{ kind: STRATEGIC_COVERAGE_KINDS.RADAR, radius: STRATEGIC_COVERAGE_RADII.reconRadar }];
    }
    return [];
}

export function resolveStrategicAirDefenseCoverage(entity = {}) {
    return resolveStrategicEntityCoverage(entity)
        .find((coverage) => coverage.kind === STRATEGIC_COVERAGE_KINDS.AIR_DEFENSE) ?? null;
}

export function resolveStrategicRadarCoverage(entity = {}) {
    return resolveStrategicEntityCoverage(entity)
        .find((coverage) => coverage.kind === STRATEGIC_COVERAGE_KINDS.RADAR) ?? null;
}

export function selectStrategicInterceptorsForMission(sandbox, mission, territories = {}, options = {}) {
    return selectStrategicInterceptorCoverageEntries(sandbox, mission, territories, options)
        .map((entry) => entry.entity);
}

export function selectStrategicInterceptorCoverageEntries(sandbox, mission, territories = {}, options = {}) {
    const targetTerritory = territories?.[mission?.targetTerritoryId] ?? null;
    const nowMs = Number.isFinite(Number(options.nowMs))
        ? Number(options.nowMs)
        : Number(mission?.createdAtMs ?? 0);
    const radarCoverageEntries = selectStrategicRadarCoverageEntries(sandbox, mission, territories);

    return Object.values(sandbox?.entities?.byId || {})
        .filter((entity) => (
            entity
            && entity.factionId
            && entity.factionId !== mission?.factionId
            && entity.state !== 'dead'
            && isStrategicInterceptorEntity(entity)
            && isStrategicInterceptorReady(entity, nowMs)
        ))
        .map((entity) => {
            const coverage = resolveStrategicInterceptorCoverage(entity, targetTerritory, territories);
            const detectionCoverage = selectInterceptorDetectionCoverage(entity, coverage, radarCoverageEntries);
            return coverage
                && detectionCoverage
                ? {
                    ...coverage,
                    detectionCoverage,
                    entity,
                }
                : null;
        })
        .filter(Boolean)
        .sort((left, right) => (
            Number(right.sameTerritory) - Number(left.sameTerritory)
            || left.distance - right.distance
            || left.entity.id.localeCompare(right.entity.id)
        ));
}

export function selectStrategicRadarCoverageEntries(sandbox, mission, territories = {}) {
    const targetTerritory = territories?.[mission?.targetTerritoryId] ?? null;

    return Object.values(sandbox?.entities?.byId || {})
        .filter((entity) => (
            entity
            && entity.factionId
            && entity.factionId !== mission?.factionId
            && entity.state !== 'dead'
            && entity.state !== 'disabled'
        ))
        .map((entity) => {
            const coverage = resolveStrategicRadarCoverageForTarget(entity, targetTerritory, territories);
            return coverage
                ? {
                    ...coverage,
                    entity,
                }
                : null;
        })
        .filter(Boolean)
        .sort((left, right) => (
            Number(right.sameTerritory) - Number(left.sameTerritory)
            || left.distance - right.distance
            || left.entity.id.localeCompare(right.entity.id)
        ));
}

export function getStrategicInterceptorAmmo(entity = {}) {
    const value = Number(entity.metadata?.interceptorAmmo);
    return Number.isFinite(value)
        ? Math.max(0, Math.floor(value))
        : STRATEGIC_INTERCEPTOR_DEFAULT_AMMO;
}

export function getStrategicInterceptorCooldownUntilMs(entity = {}) {
    const value = Number(entity.metadata?.interceptorCooldownUntilMs);
    return Number.isFinite(value) ? value : 0;
}

export function isStrategicInterceptorReady(entity = {}, now = 0) {
    return getStrategicInterceptorAmmo(entity) > 0
        && getStrategicInterceptorCooldownUntilMs(entity) <= now;
}

/**
 * 读取发射平台的导弹库存。未初始化时按默认库存处理，保证旧存档与既有开局行为不变。
 */
export function getStrategicLauncherStockpile(entity = {}) {
    const value = Number(entity.metadata?.missileStockpile);
    return Number.isFinite(value)
        ? Math.max(0, Math.floor(value))
        : STRATEGIC_LAUNCHER_DEFAULT_MISSILE_STOCKPILE;
}

/**
 * 发射平台是否可以开火：需要有余弹，且不在武器冷却中。
 * 冷却沿用实体上的 lastFiredAtMs + 武器 profile 的 cooldownMs（由 mission 系统写入）。
 */
export function isStrategicLauncherReady(entity = {}) {
    return getStrategicLauncherStockpile(entity) > 0;
}

/**
 * 消耗一枚导弹库存。返回是否成功扣减，供发射路径在库存不足时判定失败。
 */
export function consumeStrategicLauncherMissile(entity = {}) {
    const current = getStrategicLauncherStockpile(entity);
    if (current <= 0) {
        return false;
    }

    entity.metadata = {
        ...(entity.metadata || {}),
        missileStockpile: current - 1,
    };
    return true;
}

export function buildStrategicInterceptionPowerReadiness(state, interceptorCoverageEntries = []) {
    const shortageRecords = interceptorCoverageEntries
        .map((entry) => resolveTerritoryResourceShortage(state, entry.sourceTerritoryId ?? entry.entity?.territoryId, RESOURCE_TYPES.POWER))
        .filter((record) => record.settlementId || record.territoryId);
    const activeShortages = shortageRecords
        .filter((record) => record.severity >= STRATEGIC_POWER_SHORTAGE_INTERCEPTION_THRESHOLD);
    const maxSeverity = Math.max(0, ...activeShortages.map((record) => record.severity));
    const modifier = activeShortages.length > 0
        ? Math.max(
            STRATEGIC_POWER_SHORTAGE_MIN_INTERCEPTION_MODIFIER,
            Math.min(1, 1 - (maxSeverity * 0.55)),
        )
        : 1;

    return {
        applies: activeShortages.length > 0,
        modifier: roundStrategicCoverageNumber(modifier),
        resourceType: RESOURCE_TYPES.POWER,
        severity: roundStrategicCoverageNumber(maxSeverity),
        sourceSettlementIds: appendUnique(activeShortages.map((record) => record.settlementId)),
        sourceTerritoryIds: appendUnique(activeShortages.map((record) => record.territoryId)),
    };
}

export function buildStrategicRadarPowerQuality(state, interceptorCoverageEntries = []) {
    const radarTerritoryIds = appendUnique(interceptorCoverageEntries
        .flatMap((entry) => entry.detectionCoverage?.radarSourceTerritoryIds || []));
    const shortageRecords = radarTerritoryIds
        .map((territoryId) => resolveTerritoryResourceShortage(state, territoryId, RESOURCE_TYPES.POWER))
        .filter((record) => record.settlementId || record.territoryId);
    const activeShortages = shortageRecords
        .filter((record) => record.severity >= STRATEGIC_RADAR_POWER_SHORTAGE_THRESHOLD);
    const maxSeverity = Math.max(0, ...activeShortages.map((record) => record.severity));
    const modifier = activeShortages.length > 0
        ? Math.max(
            STRATEGIC_RADAR_POWER_SHORTAGE_MIN_QUALITY,
            Math.min(1, 1 - (maxSeverity * 0.45)),
        )
        : 1;

    return {
        applies: activeShortages.length > 0,
        modifier: roundStrategicCoverageNumber(modifier),
        radarTrackCount: interceptorCoverageEntries.reduce(
            (sum, entry) => sum + (entry.detectionCoverage?.radarTrackCount || 0),
            0,
        ),
        resourceType: RESOURCE_TYPES.POWER,
        severity: roundStrategicCoverageNumber(maxSeverity),
        sourceSettlementIds: appendUnique(activeShortages.map((record) => record.settlementId)),
        sourceTerritoryIds: appendUnique(activeShortages.map((record) => record.territoryId)),
    };
}

function selectInterceptorDetectionCoverage(interceptor, interceptorCoverage, radarCoverageEntries = []) {
    if (!interceptorCoverage) {
        return null;
    }

    if (interceptorCoverage.sameTerritory) {
        return {
            radarEntityIds: [],
            radarSourceTerritoryIds: [],
            radarTrackCount: 0,
            detected: true,
            detectionKind: 'local_fire_control',
        };
    }

    const matchingRadarEntries = radarCoverageEntries
        .filter((entry) => entry.entity.factionId === interceptor.factionId);
    if (matchingRadarEntries.length === 0) {
        return null;
    }

    return {
        radarEntityIds: matchingRadarEntries.map((entry) => entry.entity.id),
        radarSourceTerritoryIds: [...new Set(matchingRadarEntries.map((entry) => entry.sourceTerritoryId))],
        radarTrackCount: matchingRadarEntries.length,
        detected: true,
        detectionKind: 'radar_network',
    };
}

function resolveTerritoryResourceShortage(state, territoryId, resourceType) {
    const sandbox = state?.totalWarSandbox ?? {};
    const settlementId = territoryId ? sandbox.settlements?.byTerritoryId?.[territoryId] : null;
    const settlement = settlementId ? sandbox.settlements?.byId?.[settlementId] : null;
    if (!settlement) {
        return {
            settlementId: null,
            territoryId: territoryId ?? null,
            severity: 0,
        };
    }

    const fromSettlement = Number(settlement.resourceShortages?.[resourceType]?.severity);
    const fromEconomy = Number(sandbox.economy?.bySettlementId?.[settlement.id]?.shortages?.[resourceType]?.severity);
    return {
        settlementId: settlement.id,
        territoryId: territoryId ?? settlement.territoryId ?? null,
        severity: Math.max(
            0,
            Number.isFinite(fromSettlement) ? fromSettlement : 0,
            Number.isFinite(fromEconomy) ? fromEconomy : 0,
        ),
    };
}

function appendUnique(items = []) {
    return [...new Set(items.filter(Boolean))];
}

function roundStrategicCoverageNumber(value) {
    return Number.isFinite(value) ? Math.round(value * 1000) / 1000 : 0;
}

export function resolveStrategicInterceptorCoverage(entity, targetTerritory, territories = {}) {
    if (!entity || !targetTerritory || !isStrategicInterceptorEntity(entity)) {
        return null;
    }

    const sourceTerritory = territories?.[entity.territoryId] ?? null;
    const airDefenseCoverage = resolveStrategicAirDefenseCoverage(entity);
    if (!airDefenseCoverage) {
        return null;
    }

    if (!sourceTerritory) {
        return null;
    }

    if (entity.territoryId === targetTerritory.id) {
        return {
            distance: 0,
            radius: airDefenseCoverage.radius,
            sameTerritory: true,
            sourceTerritoryId: sourceTerritory.id ?? entity.territoryId,
            targetTerritoryId: targetTerritory.id,
        };
    }

    const sourcePosition = strategicMapPositionFromLonLat(sourceTerritory.longitude, sourceTerritory.latitude);
    const targetPosition = strategicMapPositionFromLonLat(targetTerritory.longitude, targetTerritory.latitude);
    if (!sourcePosition || !targetPosition) {
        return null;
    }

    const distance = Math.hypot(sourcePosition.x - targetPosition.x, sourcePosition.y - targetPosition.y);
    if (distance > airDefenseCoverage.radius) {
        return null;
    }

    return {
        distance,
        radius: airDefenseCoverage.radius,
        sameTerritory: false,
        sourceTerritoryId: sourceTerritory.id ?? entity.territoryId,
        targetTerritoryId: targetTerritory.id,
    };
}

export function resolveStrategicRadarCoverageForTarget(entity, targetTerritory, territories = {}) {
    if (!entity || !targetTerritory) {
        return null;
    }

    const sourceTerritory = territories?.[entity.territoryId] ?? null;
    const radarCoverage = resolveStrategicRadarCoverage(entity);
    if (!radarCoverage || !sourceTerritory) {
        return null;
    }

    if (entity.territoryId === targetTerritory.id) {
        return {
            distance: 0,
            radius: radarCoverage.radius,
            sameTerritory: true,
            sourceTerritoryId: sourceTerritory.id ?? entity.territoryId,
            targetTerritoryId: targetTerritory.id,
        };
    }

    const sourcePosition = strategicMapPositionFromLonLat(sourceTerritory.longitude, sourceTerritory.latitude);
    const targetPosition = strategicMapPositionFromLonLat(targetTerritory.longitude, targetTerritory.latitude);
    if (!sourcePosition || !targetPosition) {
        return null;
    }

    const distance = Math.hypot(sourcePosition.x - targetPosition.x, sourcePosition.y - targetPosition.y);
    if (distance > radarCoverage.radius) {
        return null;
    }

    return {
        distance,
        radius: radarCoverage.radius,
        sameTerritory: false,
        sourceTerritoryId: sourceTerritory.id ?? entity.territoryId,
        targetTerritoryId: targetTerritory.id,
    };
}

function normalizeLongitude(value) {
    let normalized = value % 360;

    if (normalized > 180) {
        normalized -= 360;
    }

    if (normalized <= -180) {
        normalized += 360;
    }

    return normalized;
}

function clamp(value, min, max) {
    return Math.max(min, Math.min(max, value));
}
