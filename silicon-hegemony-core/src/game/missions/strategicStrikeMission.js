import { calculateStrategicInterceptionChance, selectStrategicWeaponProfileForEntity } from '../strategicWeaponCatalog.js';
import {
    BUILDING_ENTITY_TYPES,
    COMBAT_EVENT_TYPES,
    ENTITY_CATEGORIES,
    ENTITY_STATES,
    MISSION_STATUSES,
    indexWorldEntities,
} from '../totalWarSandboxSchema.js';
import { appendUniqueLimited, buildMissionBattleReport, mergeMissionBattleReport } from './missionBattleReport.js';
import { resolveLogisticsAndAirDefenseModifiers } from '../unifiedModifiers.js';
import { releaseMissionEntities } from './missionMovement.js';
import { appendCombatEvent, appendMissionEvent } from './missionState.js';
import {
    applyEntityDamage,
    deterministicCombatRoll,
    getCombatProfile,
    updateEntityWeaponCooldown,
} from './missionCombat.js';
import {
    STRATEGIC_INTERCEPTOR_DEFAULT_AMMO,
    STRATEGIC_INTERCEPTOR_DEFAULT_COOLDOWN_MS,
    STRATEGIC_INTERCEPTOR_MAX_ENGAGEMENTS_PER_STRIKE,
    buildStrategicInterceptionPowerReadiness,
    buildStrategicRadarPowerQuality,
    consumeStrategicLauncherMissile,
    getStrategicLauncherStockpile,
    selectStrategicInterceptorCoverageEntries,
} from '../strategicCoverage.js';
import { roundMissionNumber } from './missionLogistics.js';
import { normalizeStrategicSalvoSize } from './missionOrders.js';
import { markPendingRenderEntityDelta } from '../../engine/renderDeltaTracker.js';
import { formatMissionTypeLabel } from '../formatters/combatTextFormatter.js';
import { damageTacticalTileInfrastructure, hasTacticalTileMap } from '../tactical/tacticalTileState.js';
import { damageWorldSite } from '../sovereignty/worldSites.js';
import { isStrategicLauncherOperational } from '../strategicLauncherSites.js';

export function completeStrategicStrikeMission(state, mission, now) {
    const sandbox = state.totalWarSandbox;
    const launcher = mission.assignedEntityIds
        .map((entityId) => sandbox.entities.byId?.[entityId])
        .find((entity) => entity?.factionId === mission.factionId && isStrategicLauncherOperational(state, entity)
            && (!entity.metadata?.worldSiteId || entity.missionId === mission.id));
    const weaponProfile = selectStrategicWeaponProfileForEntity(launcher, mission.metadata?.weaponType);

    if (!launcher || !weaponProfile) {
        const failed = {
            ...mission,
            status: MISSION_STATUSES.FAILED,
            failureReason: 'strategic launcher has no compatible weapon',
        };
        failed.metadata = {
            ...(failed.metadata || {}),
            battleReport: {
                ...buildMissionBattleReport(failed, now),
                strategicStrike: true,
                weaponType: mission.metadata?.weaponType ?? null,
            },
        };
        releaseMissionEntities(sandbox, failed);
        appendMissionEvent(sandbox, {
            type: 'mission_failed',
            missionId: mission.id,
            factionId: mission.factionId,
            territoryIds: [mission.targetTerritoryId, ...mission.sourceTerritoryIds].filter(Boolean),
            message: `${formatMissionTypeLabel(mission.type, 'zh')}失败：${failed.failureReason}。`,
            occurredAtMs: now,
        });
        return failed;
    }

    // 导弹库存：无余弹的发射平台不能开火。库存由经济 tick 用同地块 settlement 库存补给。
    const firingLauncher = { ...launcher };
    if (!consumeStrategicLauncherMissile(firingLauncher)) {
        const failed = {
            ...mission,
            status: MISSION_STATUSES.FAILED,
            failureReason: 'strategic launcher has no missile stockpile',
        };
        failed.metadata = {
            ...(failed.metadata || {}),
            battleReport: {
                ...buildMissionBattleReport(failed, now),
                strategicStrike: true,
                weaponType: weaponProfile.id,
                missileStockpileAfter: 0,
                failureReason: 'no_missile_stockpile',
            },
        };
        releaseMissionEntities(sandbox, failed);
        appendMissionEvent(sandbox, {
            type: 'mission_failed',
            missionId: mission.id,
            factionId: mission.factionId,
            territoryIds: [mission.targetTerritoryId, ...mission.sourceTerritoryIds].filter(Boolean),
            message: `${launcher.id} 导弹库存不足，无法发射 ${weaponProfile.id}。`,
            occurredAtMs: now,
        });
        return failed;
    }

    sandbox.entities.byId[launcher.id] = firingLauncher;
    updateEntityWeaponCooldown(sandbox, firingLauncher, now);
    const missileStockpileAfter = getStrategicLauncherStockpile(firingLauncher);
    const targetCandidates = getStrategicStrikeTargets(sandbox, mission);
    const primaryTarget = targetCandidates[0] ?? null;
    const launchSourceTerritoryId = launcher.territoryId || mission.sourceTerritoryIds?.[0] || null;
    const launchEvent = appendCombatEvent(sandbox, {
        type: COMBAT_EVENT_TYPES.MISSILE_LAUNCHED,
        missionId: mission.id,
        factionId: mission.factionId,
        territoryId: mission.targetTerritoryId,
        sourceTerritoryId: launchSourceTerritoryId,
        sourceEntityIds: [launcher.id],
        targetEntityId: primaryTarget?.id ?? null,
        weaponType: weaponProfile.id,
        rangeBand: weaponProfile.rangeBand,
        damage: 0,
        missileStockpileAfter,
        message: `${launcher.id} launched ${weaponProfile.id} toward ${mission.targetTerritoryId}.`,
        occurredAtMs: now,
    });

    const interceptorCoverageEntries = selectStrategicInterceptorsForEngagement(
        getStrategicInterceptorCoverageEntries(state, mission, now),
        mission,
    );
    const interceptors = interceptorCoverageEntries.map((entry) => entry.entity);
    const interceptorTerritoryIds = [...new Set(interceptors.map((entity) => entity.territoryId).filter(Boolean))];
    const interceptSaturation = buildStrategicInterceptionSaturationReport(mission, interceptors);
    const radarDetection = buildStrategicRadarDetectionReport(interceptorCoverageEntries);
    const powerReadiness = buildStrategicInterceptionPowerReadiness(state, interceptorCoverageEntries);
    const radarPowerQuality = buildStrategicRadarPowerQuality(state, interceptorCoverageEntries);
    const defenderOwnerId = state.territories?.[mission.targetTerritoryId]?.owner
        ?? interceptors[0]?.factionId
        ?? null;
    const defenderAirMods = defenderOwnerId
        ? resolveLogisticsAndAirDefenseModifiers(state, defenderOwnerId, mission.targetTerritoryId)
        : null;
    const rawInterceptChance = calculateStrategicInterceptionChance(weaponProfile, interceptors)
        * interceptSaturation.modifier
        * powerReadiness.modifier
        * radarPowerQuality.modifier;
    const interceptChance = roundMissionNumber(
        interceptors.length > 0 && rawInterceptChance > 0
            ? Math.min(0.95, Math.max(0, rawInterceptChance * (defenderAirMods?.airDefenseMult ?? 1) + (defenderAirMods?.airDefenseInterceptBonus ?? 0)))
            : rawInterceptChance,
    );
    const interceptRoll = resolveStrategicInterceptionRoll(mission, launcher, weaponProfile, interceptors, now);
    const combatEventIds = [launchEvent.id];
    const interceptorEntityIds = interceptors.map((entity) => entity.id);
    const interceptorAmmoSpent = interceptorEntityIds.length;

    if (interceptors.length > 0 && interceptRoll <= interceptChance) {
        consumeStrategicInterceptorAmmo(sandbox, interceptors, mission, now);
        const interceptEvent = appendCombatEvent(sandbox, {
            type: COMBAT_EVENT_TYPES.MISSILE_INTERCEPTED,
            missionId: mission.id,
            factionId: mission.factionId,
            territoryId: mission.targetTerritoryId,
            sourceTerritoryId: launchSourceTerritoryId,
            interceptorTerritoryIds,
            sourceEntityIds: [launcher.id, ...interceptorEntityIds],
            interceptorEntityIds,
            targetEntityId: primaryTarget?.id ?? null,
            weaponType: weaponProfile.id,
            interceptorAmmoSpent,
            interceptChance,
            interceptSaturation,
            powerReadiness,
            radarDetection,
            radarPowerQuality,
            roll: interceptRoll,
            damage: 0,
            message: `${weaponProfile.id} was intercepted over ${mission.targetTerritoryId}.`,
            occurredAtMs: now,
        });
        combatEventIds.push(interceptEvent.id);
        mergeMissionBattleReport(mission, {
            strategicStrike: true,
            weaponType: weaponProfile.id,
            intercepted: true,
            interceptorEntityIds,
            interceptorAmmoSpent,
            interceptSaturation,
            powerReadiness,
            radarDetection,
            radarPowerQuality,
            missileStockpileAfter,
            combatEventIds,
            shotsFired: 1,
            misses: 1,
            maxRange: 1,
        }, now);
        mission.metadata.battleReport = buildMissionBattleReport(mission, now);
        sandbox.entities = indexWorldEntities(Object.values(sandbox.entities.byId || {}));
        return mission;
    }

    consumeStrategicInterceptorAmmo(sandbox, interceptors, mission, now);
    const attackerUnlocks = state?.factions?.[mission.factionId]?.technology?.unlocked || [];
    const precisionMult = attackerUnlocks.includes('fire_mission_bonus') ? 1.12 : 1.0;
    const strikeReport = applyStrategicStrikeDamage(state, mission, weaponProfile, targetCandidates, now, precisionMult, launchSourceTerritoryId);
    // 导弹与战略火力命中时同步摧毁目标微地块的关键设施（铁轨、工厂、防空、导弹井、补给站等）
    let infraDamage = { damagedRailTileIds: [], destroyedBuildings: [], summaryText: '' };
    if (hasTacticalTileMap(state) && mission.targetTerritoryId) {
        const blast = Math.max(1, Number(weaponProfile.blastRadius) || 1);
        const isHeavy = blast >= 2 || (Number(weaponProfile.damage) || 0) >= 260;
        infraDamage = damageTacticalTileInfrastructure(state, {
            territoryId: mission.targetTerritoryId,
            tileId: mission.metadata?.targetTileId || null,
            targetPriority: 'all',
            maxRailHits: isHeavy ? 2 : 1,
            maxBuildingHits: isHeavy ? 2 : 1,
            hitRatio: 1,
            nowMs: now,
        });
        if (infraDamage.summaryText) {
            const infraEvent = appendCombatEvent(sandbox, {
                type: COMBAT_EVENT_TYPES.BUILDING_DAMAGED,
                missionId: mission.id,
                factionId: mission.factionId,
                territoryId: mission.targetTerritoryId,
                tileId: infraDamage.damagedRailTileIds[0] || infraDamage.destroyedBuildings[0]?.tileId || null,
                sourceEntityIds: [...mission.assignedEntityIds],
                weaponType: weaponProfile.id,
                damagedRailTileIds: infraDamage.damagedRailTileIds,
                destroyedBuildings: infraDamage.destroyedBuildings,
                message: `战略导弹命中 ${state.territories?.[mission.targetTerritoryId]?.name || mission.targetTerritoryId}，${infraDamage.summaryText}！`,
                occurredAtMs: now,
            });
            strikeReport.combatEventIds.push(infraEvent.id);
        }
    }
    combatEventIds.push(...strikeReport.combatEventIds);
    mergeMissionBattleReport(mission, {
        strategicStrike: true,
        weaponType: weaponProfile.id,
        intercepted: false,
        interceptorEntityIds,
        interceptorAmmoSpent,
        interceptSaturation,
        powerReadiness,
        radarDetection,
        radarPowerQuality,
        missileStockpileAfter,
        shotsFired: 1,
        hits: strikeReport.hits,
        damageDealt: strikeReport.damageDealt,
        destroyedEntityIds: strikeReport.destroyedEntityIds,
        damagedBuildingIds: strikeReport.damagedBuildingIds,
        damagedRailTileIds: infraDamage.damagedRailTileIds,
        destroyedTileBuildings: infraDamage.destroyedBuildings,
        combatEventIds,
        maxRange: 1,
    }, now);
    mission.metadata.battleReport = buildMissionBattleReport(mission, now);
    sandbox.entities = indexWorldEntities(Object.values(sandbox.entities.byId || {}));
    return mission;
}

function resolveStrategicInterceptionRoll(mission, launcher, weaponProfile, interceptors, now) {
    const policy = mission.metadata?.interceptionPolicy;
    if (policy === 'force_intercept' && interceptors.length > 0 && weaponProfile?.interceptable) {
        return 0;
    }
    if (policy === 'force_impact') {
        return 1;
    }
    return deterministicCombatRoll(mission.id, launcher.id, mission.targetTerritoryId, weaponProfile.id, 'intercept', now);
}

function getStrategicStrikeTargets(sandbox, mission) {
    const targets = (sandbox.entities?.byTerritoryId?.[mission.targetTerritoryId] || [])
        .map((entityId) => sandbox.entities.byId?.[entityId])
        .filter((entity) => entity && entity.factionId && entity.factionId !== mission.factionId)
        .filter((entity) => entity.state !== ENTITY_STATES.DEAD)
        .sort((left, right) => strategicTargetPriority(left) - strategicTargetPriority(right) || left.id.localeCompare(right.id));
    const targetEntityId = mission.metadata?.targetEntityId;
    if (!targetEntityId) {
        return targets;
    }

    const pinnedTarget = targets.find((entity) => entity.id === targetEntityId);
    if (!pinnedTarget) {
        return targets;
    }
    return [
        pinnedTarget,
        ...targets.filter((entity) => entity.id !== targetEntityId),
    ];
}

function getStrategicInterceptorCoverageEntries(state, mission, now) {
    return selectStrategicInterceptorCoverageEntries(
        state?.totalWarSandbox,
        mission,
        state?.territories,
        { nowMs: now },
    );
}

function selectStrategicInterceptorsForEngagement(interceptors = []) {
    const engagementLimit = STRATEGIC_INTERCEPTOR_MAX_ENGAGEMENTS_PER_STRIKE;
    return interceptors.slice(0, engagementLimit);
}

function buildStrategicRadarDetectionReport(interceptorCoverageEntries = []) {
    const detectionCoverages = interceptorCoverageEntries
        .map((entry) => entry.detectionCoverage)
        .filter(Boolean);
    const radarEntityIds = appendUniqueLimited(
        [],
        detectionCoverages.flatMap((coverage) => coverage.radarEntityIds || []),
    );
    const radarSourceTerritoryIds = appendUniqueLimited(
        [],
        detectionCoverages.flatMap((coverage) => coverage.radarSourceTerritoryIds || []),
    );
    const localFireControlEntityIds = interceptorCoverageEntries
        .filter((entry) => entry.detectionCoverage?.detectionKind === 'local_fire_control')
        .map((entry) => entry.entity.id);
    const detectionKinds = appendUniqueLimited(
        [],
        detectionCoverages.map((coverage) => coverage.detectionKind).filter(Boolean),
    );

    return {
        detected: interceptorCoverageEntries.length > 0,
        detectionKinds,
        localFireControlEntityIds,
        radarEntityIds,
        radarSourceTerritoryIds,
        radarTrackCount: detectionCoverages.reduce(
            (sum, coverage) => sum + (coverage.radarTrackCount || 0),
            0,
        ),
    };
}

function buildStrategicInterceptionSaturationReport(mission = {}, interceptors = []) {
    const incomingMissiles = normalizeStrategicSalvoSize(mission.metadata?.salvoSize);
    const readyInterceptors = interceptors.length;
    return {
        incomingMissiles,
        modifier: calculateStrategicSaturationModifier(mission, interceptors),
        readyInterceptors,
        saturated: readyInterceptors < incomingMissiles,
    };
}

function calculateStrategicSaturationModifier(mission = {}, interceptors = []) {
    const incomingMissiles = normalizeStrategicSalvoSize(mission.metadata?.salvoSize);
    if (incomingMissiles <= 1) {
        return 1;
    }

    const coverageRatio = interceptors.length / incomingMissiles;
    if (coverageRatio >= 1) {
        return 1;
    }

    return Math.max(0.28, Math.min(1, 0.45 + (coverageRatio * 0.55)));
}

function consumeStrategicInterceptorAmmo(sandbox, interceptors = [], mission, now) {
    interceptors.forEach((interceptor) => {
        const current = sandbox.entities.byId?.[interceptor.id] || interceptor;
        const currentAmmo = Number.isFinite(Number(current.metadata?.interceptorAmmo))
            ? Math.max(0, Math.floor(Number(current.metadata.interceptorAmmo)))
            : STRATEGIC_INTERCEPTOR_DEFAULT_AMMO;
        sandbox.entities.byId[interceptor.id] = {
            ...current,
            metadata: {
                ...(current.metadata || {}),
                interceptorAmmo: Math.max(0, currentAmmo - 1),
                interceptorCooldownUntilMs: now + STRATEGIC_INTERCEPTOR_DEFAULT_COOLDOWN_MS,
                lastInterceptMissionId: mission.id,
                lastInterceptedAtMs: now,
            },
        };
        markPendingRenderEntityDelta(sandbox.render, interceptor.id);
    });
}

function strategicTargetPriority(entity) {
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

function applyStrategicStrikeDamage(state, mission, weaponProfile, targets, now, damageMult = 1.0, sourceTerritoryId = null) {
    const sandbox = state.totalWarSandbox;
    const targetLimit = Math.max(1, Math.min(targets.length, Math.round(weaponProfile.blastRadius || 1)));
    const selectedTargets = targets.slice(0, targetLimit);
    const combatEventIds = [];
    const destroyedEntityIds = [];
    const damagedBuildingIds = [];
    let damageDealt = 0;

    const strikeSourceTerritoryId = sourceTerritoryId || mission.sourceTerritoryIds?.[0] || null;
    if (selectedTargets.length === 0) {
        const impactEvent = appendCombatEvent(sandbox, {
            type: COMBAT_EVENT_TYPES.STRATEGIC_IMPACT,
            missionId: mission.id,
            factionId: mission.factionId,
            territoryId: mission.targetTerritoryId,
            sourceTerritoryId: strikeSourceTerritoryId,
            sourceEntityIds: [...mission.assignedEntityIds],
            targetEntityId: null,
            weaponType: weaponProfile.id,
            damage: 0,
            message: `${weaponProfile.id} impacted ${mission.targetTerritoryId} but found no active target.`,
            occurredAtMs: now,
        });
        combatEventIds.push(impactEvent.id);
        return {
            hits: 0,
            damageDealt,
            destroyedEntityIds,
            damagedBuildingIds,
            combatEventIds,
        };
    }

    selectedTargets.forEach((target, index) => {
        const damage = calculateStrategicDamage(weaponProfile, target, index, damageMult);
        const siteId = target.metadata?.worldSiteId;
        if (siteId) damageWorldSite(state, siteId, damage, { attackerFactionId: mission.factionId });
        const damagedTarget = siteId ? (sandbox.entities.byId[target.id] ?? target) : applyEntityDamage(sandbox, target, damage, mission, now);
        damageDealt += damage;
        const impactEvent = appendCombatEvent(sandbox, {
            type: COMBAT_EVENT_TYPES.STRATEGIC_IMPACT,
            missionId: mission.id,
            factionId: mission.factionId,
            territoryId: mission.targetTerritoryId,
            sourceTerritoryId: strikeSourceTerritoryId,
            sourceEntityIds: [...mission.assignedEntityIds],
            targetEntityId: target.id,
            weaponType: weaponProfile.id,
            damage,
            remainingHp: damagedTarget.hp,
            message: `${target.id} took ${damage} strategic strike damage.`,
            occurredAtMs: now,
        });
        combatEventIds.push(impactEvent.id);

        if (target.category === ENTITY_CATEGORIES.BUILDING) {
            damagedBuildingIds.push(target.id);
            const buildingEvent = appendCombatEvent(sandbox, {
                type: COMBAT_EVENT_TYPES.BUILDING_DAMAGED,
                missionId: mission.id,
                factionId: mission.factionId,
                territoryId: mission.targetTerritoryId,
                sourceEntityIds: [...mission.assignedEntityIds],
                targetEntityId: target.id,
                weaponType: weaponProfile.id,
                damage,
                remainingHp: damagedTarget.hp,
                message: `${target.id} building was damaged by ${weaponProfile.id}.`,
                occurredAtMs: now,
            });
            combatEventIds.push(buildingEvent.id);
        }

        if (damagedTarget.state === ENTITY_STATES.DEAD) {
            destroyedEntityIds.push(target.id);
            const destroyedEvent = appendCombatEvent(sandbox, {
                type: COMBAT_EVENT_TYPES.ENTITY_DESTROYED,
                missionId: mission.id,
                factionId: mission.factionId,
                territoryId: mission.targetTerritoryId,
                sourceEntityIds: [...mission.assignedEntityIds],
                targetEntityId: target.id,
                weaponType: weaponProfile.id,
                damage,
                message: `${target.id} was destroyed by ${weaponProfile.id}.`,
                occurredAtMs: now,
            });
            combatEventIds.push(destroyedEvent.id);
        }
    });

    return {
        hits: selectedTargets.length,
        damageDealt,
        destroyedEntityIds,
        damagedBuildingIds,
        combatEventIds,
    };
}

function calculateStrategicDamage(weaponProfile, target, targetIndex, damageMult = 1.0) {
    const falloff = Math.max(0.35, 1 - targetIndex * 0.18);
    const armor = getCombatProfile(target).armor;
    return Math.max(1, Math.round((weaponProfile.damage * falloff * damageMult) - armor));
}
