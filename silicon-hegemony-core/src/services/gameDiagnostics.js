import {
    getStrategicWeaponProfile,
    selectStrategicWeaponProfileForEntity,
} from '../game/strategicWeaponCatalog.js';
import {
    getStrategicInterceptorAmmo,
    getStrategicInterceptorCooldownUntilMs,
    getStrategicLauncherStockpile,
} from '../game/strategicCoverage.js';
import { evaluateAreaAirDefenseCoverage } from '../game/totalWarSandboxMissionSystem.js';
import {
    DIPLOMACY_STATES,
    areFactionsAllied,
    canLaunchStrategicStrike,
    getDiplomaticRelation,
    isSanctionedBy,
} from '../game/diplomacySystem.js';
import {
    BUILDING_ENTITY_TYPES,
    ENTITY_CATEGORIES,
    ENTITY_STATES,
    UNIT_ENTITY_TYPES,
    VEHICLE_ENTITY_TYPES,
} from '../game/totalWarSandboxSchema.js';

const STRATEGIC_TARGET_ENTITY_PREVIEW_LIMIT = 32;

export function buildStrategicStrikeDiagnosticCandidates(game, options = {}) {
    const selectedFaction = options.factionId
        ? game?.factions?.[options.factionId]
        : Object.values(game?.factions || {}).find((faction) => faction?.isHuman);
    const factionId = selectedFaction?.id;
    const territories = game?.territories || {};
    const entitiesByTerritoryId = game?.totalWarSandbox?.entities?.byTerritoryId || {};
    const entitiesById = game?.totalWarSandbox?.entities?.byId || {};
    const weaponProfile = getStrategicWeaponProfile(options.weaponType || 'cruise_missile')
        ?? getStrategicWeaponProfile('cruise_missile');
    const nowMs = Number.isFinite(Number(options.nowMs)) ? Number(options.nowMs) : (game?.simulationTimeMs ?? 0);

    if (!factionId || !weaponProfile) {
        return [];
    }

    const launcherSources = Object.values(territories)
        .filter((territory) => territory?.owner === factionId)
        .map((territory) => {
            const allCompatibleLaunchers = (entitiesByTerritoryId[territory.id] || [])
                .map((entityId) => entitiesById[entityId])
                .filter((entity) => (
                    entity?.factionId === factionId
                    && entity.state !== ENTITY_STATES.DEAD
                    && entity.state !== ENTITY_STATES.DISABLED
                    && selectStrategicWeaponProfileForEntity(entity, weaponProfile.id)
                ));
            const idleLaunchers = allCompatibleLaunchers.filter((entity) => (
                !entity.missionId && entity.state === ENTITY_STATES.IDLE
            ));
            const launcherIds = idleLaunchers.map((entity) => entity.id);
            const includeSource = options.includeBusyLaunchers === true
                ? allCompatibleLaunchers.length > 0
                : launcherIds.length > 0;

            return includeSource
                ? {
                    allCompatibleLaunchers,
                    idleLaunchers,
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
        .flatMap(({ allCompatibleLaunchers, idleLaunchers, launcherIds, territory: source }) => {
            const launcherStockpiles = launcherIds.map((launcherId) => {
                const launcher = entitiesById[launcherId];
                const stockpile = getStrategicLauncherStockpile(launcher);
                return {
                    entityId: launcherId,
                    missileStockpile: stockpile,
                    ready: stockpile > 0,
                };
            });
            const launcherAvailability = buildLauncherAvailabilitySummary(allCompatibleLaunchers, idleLaunchers);
            const weaponStockpileReadiness = buildWeaponStockpileReadinessSummary(
                weaponProfile,
                launcherStockpiles,
                launcherAvailability,
            );

            return Object.values(territories)
                .filter((target) => target?.owner && target.owner !== factionId)
                .map((target) => {
                    const airDefenseEval = evaluateAreaAirDefenseCoverage(
                        game,
                        target.id,
                        factionId,
                        weaponProfile,
                        {
                            nowMs,
                            salvoSize: options.salvoSize,
                        },
                    );
                    const interceptorCoverageEntries = airDefenseEval.coverageEntries;
                    const interceptorIds = airDefenseEval.interceptorEntityIds;
                    const baseInterceptionChance = airDefenseEval.baseInterceptionChance;
                    const powerReadiness = airDefenseEval.powerReadiness;
                    const computeReadiness = airDefenseEval.computeReadiness;
                    const radarDetection = airDefenseEval.radarDetection;
                    const radarPowerQuality = airDefenseEval.radarPowerQuality;
                    const estimatedInterceptionChance = roundDiagnosticNumber(
                        airDefenseEval.estimatedInterceptionChance,
                    );
                    const targetEntityPreview = buildStrategicTargetEntityPreview(
                        game?.totalWarSandbox,
                        target.id,
                        factionId,
                        weaponProfile,
                    );
                    const escalationRisk = buildStrategicEscalationRisk(
                        game,
                        factionId,
                        target,
                        weaponProfile,
                        { nowMs },
                    );

                    return {
                        areaAirDefense: airDefenseEval.areaAirDefense,
                        baseInterceptionChance,
                        computeReadiness,
                        escalationRisk,
                        estimatedInterceptionChance,
                        estimatedInterceptProbability: estimatedInterceptionChance,
                        estimatedPenetrationProbability: roundDiagnosticNumber(1 - estimatedInterceptionChance),
                        fromLatitude: source.latitude ?? null,
                        fromLongitude: source.longitude ?? null,
                        fromName: source.name,
                        fromTerritoryId: source.id,
                        interceptorEntityIds: interceptorIds,
                        interceptorCoverage: interceptorCoverageEntries.map((entry) => ({
                            coverageMode: entry.coverageMode ?? (entry.sameTerritory ? 'local_point_defense' : 'area_umbrella'),
                            detectionKind: entry.detectionCoverage?.detectionKind ?? null,
                            distance: Number(entry.distance.toFixed(6)),
                            effectiveRadius: entry.effectiveRadius ?? entry.radius,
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
                        launcherAvailability,
                        launcherEntityIds: launcherIds,
                        launcherStockpiles,
                        overlappingSiteBonus: airDefenseEval.overlappingBonus,
                        powerReadiness,
                        radarDetection,
                        radarPowerQuality,
                        targetEntityPreview,
                        targetOwner: target.owner,
                        toLatitude: target.latitude ?? null,
                        toLongitude: target.longitude ?? null,
                        toName: target.name,
                        toTerritoryId: target.id,
                        weaponStockpileReadiness,
                        weaponType: weaponProfile.id,
                    };
                });
        })
        .sort((left, right) => (
            right.interceptorEntityIds.length - left.interceptorEntityIds.length
            || right.estimatedInterceptionChance - left.estimatedInterceptionChance
            || left.fromTerritoryId.localeCompare(right.fromTerritoryId)
            || left.toTerritoryId.localeCompare(right.toTerritoryId)
        ))
        .slice(0, 16);
}

function buildLauncherAvailabilitySummary(allCompatibleLaunchers = [], idleLaunchers = []) {
    const totalLaunchers = allCompatibleLaunchers.length;
    const idleCount = idleLaunchers.length;
    const readyLaunchers = idleLaunchers.filter((entity) => getStrategicLauncherStockpile(entity) > 0).length;
    const depletedLaunchers = idleLaunchers.filter((entity) => getStrategicLauncherStockpile(entity) <= 0).length;
    const busyLaunchers = allCompatibleLaunchers.filter((entity) => Boolean(entity.missionId) || entity.state !== ENTITY_STATES.IDLE).length;

    let status = 'unavailable';
    if (readyLaunchers > 0) {
        status = 'ready';
    } else if (depletedLaunchers > 0) {
        status = 'no_stockpile';
    } else if (busyLaunchers > 0) {
        status = 'busy';
    }

    return {
        available: readyLaunchers > 0,
        busyLaunchers,
        depletedLaunchers,
        idleLaunchers: idleCount,
        readyLaunchers,
        status,
        totalLaunchers,
    };
}

function buildWeaponStockpileReadinessSummary(weaponProfile, launcherStockpiles = [], launcherAvailability = {}) {
    const totalMissiles = launcherStockpiles.reduce((sum, item) => sum + (Number(item.missileStockpile) || 0), 0);
    const readyLauncherCount = launcherStockpiles.filter((item) => item.ready).length;
    const denominator = Math.max(1, launcherAvailability.totalLaunchers || launcherStockpiles.length || 1);
    return {
        maxSalvoSize: Math.min(8, Math.min(totalMissiles, readyLauncherCount)),
        readinessRatio: roundDiagnosticNumber(readyLauncherCount / denominator),
        ready: totalMissiles > 0 && readyLauncherCount > 0,
        readyLauncherCount,
        totalMissiles,
        weaponType: weaponProfile?.id ?? 'cruise_missile',
    };
}

function buildStrategicEscalationRisk(game, attackerFactionId, targetTerritory, weaponProfile, options = {}) {
    const targetOwnerId = targetTerritory?.owner ?? null;
    const relation = targetOwnerId
        ? getDiplomaticRelation(game, attackerFactionId, targetOwnerId)
        : { state: DIPLOMACY_STATES.PEACE, tension: 0 };
    const legality = targetOwnerId
        ? canLaunchStrategicStrike(game, attackerFactionId, targetOwnerId, options)
        : { ok: true, authorization: 'neutral_target', reason: 'neutral_target' };
    const breaksAlliance = Boolean(targetOwnerId && areFactionsAllied(game, attackerFactionId, targetOwnerId));
    const violatesCeasefire = relation.state === DIPLOMACY_STATES.CEASEFIRE;
    const triggersWar = Boolean(targetOwnerId && relation.state !== DIPLOMACY_STATES.WAR);
    const targetIsCapital = Boolean(targetTerritory?.is_capital);
    const underSanctions = Boolean(targetOwnerId && isSanctionedBy(game, attackerFactionId, targetOwnerId, options));

    const enemyLaunchers = targetOwnerId
        ? Object.values(game?.totalWarSandbox?.entities?.byId || {}).filter((entity) => (
            entity
            && entity.factionId === targetOwnerId
            && entity.state !== ENTITY_STATES.DEAD
            && entity.state !== ENTITY_STATES.DISABLED
            && (entity.type === BUILDING_ENTITY_TYPES.MISSILE_SILO || entity.type === VEHICLE_ENTITY_TYPES.MOBILE_MISSILE_LAUNCHER)
            && getStrategicLauncherStockpile(entity) > 0
        ))
        : [];

    const factors = [];
    let score = 0.22;

    if (weaponProfile?.id === 'strategic_icbm') {
        score += 0.36;
        factors.push('strategic_icbm_payload');
    } else if (weaponProfile?.id === 'theater_ballistic_missile') {
        score += 0.2;
        factors.push('ballistic_strike_profile');
    } else if (weaponProfile?.id === 'emp_payload') {
        score += 0.24;
        factors.push('emp_infrastructure_shock');
    } else {
        score += 0.1;
        factors.push('precision_cruise_profile');
    }

    if (breaksAlliance) {
        score += 0.55;
        factors.push('breaks_military_alliance');
    } else if (violatesCeasefire) {
        score += 0.48;
        factors.push('violates_active_ceasefire');
    } else if (triggersWar) {
        score += 0.32;
        factors.push('undeclared_war_escalation');
    } else {
        factors.push('active_war_theater');
    }

    if (targetIsCapital) {
        score += 0.18;
        factors.push('target_is_capital');
    }
    if (enemyLaunchers.length > 0) {
        score += 0.14;
        factors.push('enemy_retaliatory_launchers_ready');
    }
    if (underSanctions) {
        score += 0.06;
        factors.push('active_sanctions_friction');
    }
    if (!legality.ok) {
        score = Math.max(score, 0.72);
        factors.push(legality.reason);
    }

    const boundedScore = roundDiagnosticNumber(Math.max(0, Math.min(1, score)));
    let level = 'low';
    if (boundedScore >= 0.8) {
        level = 'extreme';
    } else if (boundedScore >= 0.58) {
        level = 'high';
    } else if (boundedScore >= 0.35) {
        level = 'moderate';
    }

    const retaliationRisk = enemyLaunchers.length >= 2 || (enemyLaunchers.length >= 1 && (targetIsCapital || weaponProfile?.id === 'strategic_icbm'))
        ? 'high'
        : (enemyLaunchers.length >= 1 ? 'moderate' : 'low');

    let summary = '战时常规战术打击，升级风险可控。';
    if (breaksAlliance) {
        summary = '极高风险：目标为军事盟友，外交规则禁止打击。';
    } else if (violatesCeasefire) {
        summary = '极高风险：双方处于停火协议窗口内，禁止发起打击。';
    } else if (!legality.ok) {
        summary = '高升级风险：缺少宣战、报复或威慑合法授权，将触发未宣而战。';
    } else if (level === 'extreme' || level === 'high') {
        summary = '高升级风险：战略打击目标敏感或敌方具备导弹反击能力。';
    }

    return {
        authorization: legality.authorization ?? null,
        blockingReason: legality.ok ? null : (legality.reason ?? 'strike_requires_war_retaliation_or_deterrence'),
        breaksAlliance,
        diplomaticState: relation.state,
        enemyReadyLauncherCount: enemyLaunchers.length,
        factors: [...new Set(factors)],
        legal: Boolean(legality.ok),
        level,
        retaliationRisk,
        score: boundedScore,
        summary,
        triggersWar,
        violatesCeasefire,
    };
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
