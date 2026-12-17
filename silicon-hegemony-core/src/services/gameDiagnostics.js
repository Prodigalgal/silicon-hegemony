import {
    calculateStrategicInterceptionChance,
    getStrategicWeaponProfile,
    selectStrategicWeaponProfileForEntity,
} from '../game/strategicWeaponCatalog.js';
import {
    buildStrategicInterceptionPowerReadiness,
    buildStrategicRadarPowerQuality,
    getStrategicInterceptorAmmo,
    getStrategicInterceptorCooldownUntilMs,
    getStrategicLauncherStockpile,
    selectStrategicInterceptorCoverageEntries,
} from '../game/strategicCoverage.js';
import {
    BUILDING_ENTITY_TYPES,
    ENTITY_CATEGORIES,
    ENTITY_STATES,
    UNIT_ENTITY_TYPES,
    VEHICLE_ENTITY_TYPES,
} from '../game/totalWarSandboxSchema.js';

const STRATEGIC_TARGET_ENTITY_PREVIEW_LIMIT = 32;

export function buildStrategicStrikeDiagnosticCandidates(game) {
    const humanFaction = Object.values(game?.factions || {}).find((faction) => faction?.isHuman);
    const factionId = humanFaction?.id;
    const territories = game?.territories || {};
    const entitiesByTerritoryId = game?.totalWarSandbox?.entities?.byTerritoryId || {};
    const entitiesById = game?.totalWarSandbox?.entities?.byId || {};
    const cruiseProfile = getStrategicWeaponProfile('cruise_missile');

    if (!factionId) {
        return [];
    }

    const launcherSources = Object.values(territories)
        .filter((territory) => territory?.owner === factionId)
        .map((territory) => {
            const launcherIds = (entitiesByTerritoryId[territory.id] || [])
                .map((entityId) => entitiesById[entityId])
                .filter((entity) => (
                    entity?.factionId === factionId
                    && !entity.missionId
                    && entity.state === 'idle'
                    && selectStrategicWeaponProfileForEntity(entity, cruiseProfile?.id)
                ))
                .map((entity) => entity.id);

            return launcherIds.length > 0
                ? {
                    launcherIds,
                    territory,
                }
                : null;
        })
        .filter(Boolean);

    if (launcherSources.length === 0) {
        return [];
    }

    return launcherSources
        .flatMap(({ launcherIds, territory: source }) => (
            Object.values(territories)
                .filter((target) => target?.owner && target.owner !== factionId)
                .map((target) => {
                    const interceptorCoverageEntries = selectStrategicInterceptorCoverageEntries(
                        game?.totalWarSandbox,
                        {
                            factionId,
                            targetTerritoryId: target.id,
                        },
                        territories,
                        { nowMs: game?.simulationTimeMs ?? 0 },
                    );
                    const interceptors = interceptorCoverageEntries.map((entry) => entry.entity);
                    const interceptorIds = interceptors.map((entity) => entity.id);
                    const radarDetection = buildDiagnosticRadarDetection(interceptorCoverageEntries);
                    const baseInterceptionChance = calculateStrategicInterceptionChance(
                        cruiseProfile,
                        interceptors,
                    );
                    const powerReadiness = buildStrategicInterceptionPowerReadiness(
                        game,
                        interceptorCoverageEntries,
                    );
                    const radarPowerQuality = buildStrategicRadarPowerQuality(
                        game,
                        interceptorCoverageEntries,
                    );
                    const estimatedInterceptionChance = roundDiagnosticNumber(
                        baseInterceptionChance * powerReadiness.modifier * radarPowerQuality.modifier,
                    );
                    const targetEntityPreview = buildStrategicTargetEntityPreview(
                        game?.totalWarSandbox,
                        target.id,
                        factionId,
                        cruiseProfile,
                    );

                    return {
                        baseInterceptionChance,
                        estimatedInterceptionChance,
                        fromLatitude: source.latitude ?? null,
                        fromLongitude: source.longitude ?? null,
                        fromName: source.name,
                        fromTerritoryId: source.id,
                        interceptorEntityIds: interceptorIds,
                        interceptorCoverage: interceptorCoverageEntries.map((entry) => ({
                            detectionKind: entry.detectionCoverage?.detectionKind ?? null,
                            distance: Number(entry.distance.toFixed(6)),
                            entityId: entry.entity.id,
                            interceptorAmmo: getStrategicInterceptorAmmo(entry.entity),
                            interceptorCooldownUntilMs: getStrategicInterceptorCooldownUntilMs(entry.entity),
                            interceptorAmmoSourceSettlementId: entry.entity.metadata?.interceptorAmmoSourceSettlementId ?? null,
                            interceptorResuppliedAtMs: entry.entity.metadata?.interceptorResuppliedAtMs ?? null,
                            radarEntityIds: entry.detectionCoverage?.radarEntityIds || [],
                            radarSourceTerritoryIds: entry.detectionCoverage?.radarSourceTerritoryIds || [],
                            radarTrackCount: entry.detectionCoverage?.radarTrackCount || 0,
                            radius: entry.radius,
                            sameTerritory: entry.sameTerritory,
                            sourceTerritoryId: entry.sourceTerritoryId,
                            targetTerritoryId: entry.targetTerritoryId,
                        })),
                        launcherEntityIds: launcherIds,
                        launcherStockpiles: launcherIds.map((launcherId) => {
                            const launcher = entitiesById[launcherId];
                            return {
                                entityId: launcherId,
                                missileStockpile: getStrategicLauncherStockpile(launcher),
                                ready: getStrategicLauncherStockpile(launcher) > 0,
                            };
                        }),
                        targetOwner: target.owner,
                        toLatitude: target.latitude ?? null,
                        toLongitude: target.longitude ?? null,
                        toName: target.name,
                        toTerritoryId: target.id,
                        powerReadiness,
                        radarDetection,
                        radarPowerQuality,
                        targetEntityPreview,
                        weaponType: cruiseProfile?.id ?? 'cruise_missile',
                    };
                })
        ))
        .sort((left, right) => (
            right.interceptorEntityIds.length - left.interceptorEntityIds.length
            || right.estimatedInterceptionChance - left.estimatedInterceptionChance
            || left.fromTerritoryId.localeCompare(right.fromTerritoryId)
            || left.toTerritoryId.localeCompare(right.toTerritoryId)
        ))
        .slice(0, 16);
}

function buildStrategicTargetEntityPreview(sandbox = {}, targetTerritoryId, factionId, weaponProfile) {
    const areaTargetLimit = Math.max(1, Math.round(weaponProfile?.blastRadius || 1));
    return (sandbox.entities?.byTerritoryId?.[targetTerritoryId] || [])
        .map((entityId) => sandbox.entities?.byId?.[entityId])
        .filter((entity) => entity && entity.factionId && entity.factionId !== factionId)
        .filter((entity) => entity.state !== ENTITY_STATES.DEAD)
        .sort((left, right) => strategicTargetPriority(left) - strategicTargetPriority(right) || left.id.localeCompare(right.id))
        .slice(0, STRATEGIC_TARGET_ENTITY_PREVIEW_LIMIT)
        .map((entity, index) => {
            const includedInAreaStrike = index < areaTargetLimit;
            const estimatedDamage = includedInAreaStrike
                ? calculateDiagnosticStrategicDamage(weaponProfile, entity, index)
                : 0;
            const estimatedPinnedDamage = calculateDiagnosticStrategicDamage(weaponProfile, entity, 0);
            const hp = Number.isFinite(Number(entity.hp))
                ? Number(entity.hp)
                : Number(entity.maxHp ?? 1);
            return {
                category: entity.category ?? null,
                entityId: entity.id,
                estimatedDamage,
                estimatedDestroyed: includedInAreaStrike && estimatedDamage >= hp,
                estimatedPinnedDamage,
                estimatedPinnedDestroyed: estimatedPinnedDamage >= hp,
                hp,
                includedInAreaStrike,
                maxHp: Number.isFinite(Number(entity.maxHp)) ? Number(entity.maxHp) : null,
                priority: strategicTargetPriority(entity),
                targetIndex: index,
                type: entity.type ?? null,
            };
        });
}

function calculateDiagnosticStrategicDamage(weaponProfile, target, targetIndex) {
    const falloff = Math.max(0.35, 1 - targetIndex * 0.18);
    const armor = getDiagnosticCombatArmor(target);
    return Math.max(1, Math.round(((weaponProfile?.damage ?? 1) * falloff) - armor));
}

function getDiagnosticCombatArmor(entity = {}) {
    return DIAGNOSTIC_COMBAT_ARMOR_BY_ENTITY_TYPE[entity.type] ?? 0;
}

function strategicTargetPriority(entity = {}) {
    if (entity.type === BUILDING_ENTITY_TYPES.AIR_DEFENSE_SITE) {
        return 0;
    }
    if (entity.type === BUILDING_ENTITY_TYPES.MISSILE_SILO) {
        return 1;
    }
    if (entity.type === BUILDING_ENTITY_TYPES.COMMAND_CENTER) {
        return 2;
    }
    if (entity.type === BUILDING_ENTITY_TYPES.FORTIFICATION) {
        return 3;
    }
    if (entity.category === ENTITY_CATEGORIES.VEHICLE) {
        return 4;
    }
    if (entity.category === ENTITY_CATEGORIES.UNIT) {
        return 5;
    }
    return 6;
}

const DIAGNOSTIC_COMBAT_ARMOR_BY_ENTITY_TYPE = Object.freeze({
    [UNIT_ENTITY_TYPES.INFANTRY]: 4,
    [UNIT_ENTITY_TYPES.MILITIA]: 2,
    [UNIT_ENTITY_TYPES.ENGINEER]: 2,
    [UNIT_ENTITY_TYPES.RECON]: 1,
    [VEHICLE_ENTITY_TYPES.ARMORED_CAR]: 18,
    [VEHICLE_ENTITY_TYPES.TANK]: 38,
    [VEHICLE_ENTITY_TYPES.SUPPLY_TRUCK]: 4,
    [VEHICLE_ENTITY_TYPES.DRONE]: 0,
    [VEHICLE_ENTITY_TYPES.MOBILE_MISSILE_LAUNCHER]: 10,
    [BUILDING_ENTITY_TYPES.COMMAND_CENTER]: 24,
    [BUILDING_ENTITY_TYPES.BARRACKS]: 14,
    [BUILDING_ENTITY_TYPES.MILITARY_FACTORY]: 10,
    [BUILDING_ENTITY_TYPES.CIVILIAN_FACTORY]: 4,
    [BUILDING_ENTITY_TYPES.SUPPLY_DEPOT]: 6,
    [BUILDING_ENTITY_TYPES.FORTIFICATION]: 42,
    [BUILDING_ENTITY_TYPES.SERVER_NODE]: 8,
    [BUILDING_ENTITY_TYPES.MISSILE_SILO]: 18,
    [BUILDING_ENTITY_TYPES.AIR_DEFENSE_SITE]: 28,
});

function roundDiagnosticNumber(value) {
    return Number.isFinite(value) ? Math.round(value * 1000) / 1000 : 0;
}

function buildDiagnosticRadarDetection(interceptorCoverageEntries = []) {
    const radarEntityIds = [
        ...new Set(interceptorCoverageEntries.flatMap((entry) => entry.detectionCoverage?.radarEntityIds || [])),
    ];
    const radarSourceTerritoryIds = [
        ...new Set(interceptorCoverageEntries.flatMap((entry) => entry.detectionCoverage?.radarSourceTerritoryIds || [])),
    ];
    const localFireControlEntityIds = interceptorCoverageEntries
        .filter((entry) => entry.detectionCoverage?.detectionKind === 'local_fire_control')
        .map((entry) => entry.entity.id);
    const detectionKinds = [
        ...new Set(interceptorCoverageEntries
            .map((entry) => entry.detectionCoverage?.detectionKind)
            .filter(Boolean)),
    ];

    return {
        detected: interceptorCoverageEntries.length > 0,
        detectionKinds,
        localFireControlEntityIds,
        radarEntityIds,
        radarSourceTerritoryIds,
        radarTrackCount: interceptorCoverageEntries.reduce(
            (sum, entry) => sum + (entry.detectionCoverage?.radarTrackCount || 0),
            0,
        ),
    };
}
