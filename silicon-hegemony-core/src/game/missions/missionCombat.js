import {
    BUILDING_ENTITY_TYPES,
    COMBAT_EVENT_TYPES,
    ENTITY_CATEGORIES,
    ENTITY_STATES,
    UNIT_ENTITY_TYPES,
    VEHICLE_ENTITY_TYPES,
} from '../totalWarSandboxSchema.js';
import { appendCombatEvent } from './missionState.js';
import { roundMissionNumber } from './missionLogistics.js';
import { markPendingRenderEntityDelta } from '../../engine/renderDeltaTracker.js';
import { isAirFormation, isNavalFormation } from '../formations/formationCatalog.js';
import { areFactionsAllied, hasTerritoryControlShare } from '../diplomacySystem.js';
import { formatEntityDisplayName } from '../formatters/combatTextFormatter.js';

const DEFAULT_COMBAT_PROFILE = Object.freeze({
    damage: 10,
    armor: 0,
    range: 0.32,
    accuracy: 0.72,
    fireRateMs: 2200,
});

const COMBAT_PROFILE_BY_ENTITY_TYPE = Object.freeze({
    [UNIT_ENTITY_TYPES.INFANTRY]: { damage: 42, armor: 4, range: 0.34, accuracy: 0.82, fireRateMs: 2000 },
    [UNIT_ENTITY_TYPES.MILITIA]: { damage: 28, armor: 2, range: 0.28, accuracy: 0.68, fireRateMs: 2400 },
    [UNIT_ENTITY_TYPES.ENGINEER]: { damage: 18, armor: 2, range: 0.22, accuracy: 0.6, fireRateMs: 2600 },
    [UNIT_ENTITY_TYPES.RECON]: { damage: 24, armor: 1, range: 0.4, accuracy: 0.78, fireRateMs: 1800 },
    [VEHICLE_ENTITY_TYPES.ARMORED_CAR]: { damage: 72, armor: 18, range: 0.42, accuracy: 0.76, fireRateMs: 2600 },
    [VEHICLE_ENTITY_TYPES.TANK]: { damage: 132, armor: 38, range: 0.52, accuracy: 0.88, fireRateMs: 3200 },
    [VEHICLE_ENTITY_TYPES.SUPPLY_TRUCK]: { damage: 8, armor: 4, range: 0.18, accuracy: 0.42, fireRateMs: 3000 },
    [VEHICLE_ENTITY_TYPES.DRONE]: { damage: 34, armor: 0, range: 0.62, accuracy: 0.86, fireRateMs: 1600 },
    [VEHICLE_ENTITY_TYPES.MOBILE_MISSILE_LAUNCHER]: { damage: 220, armor: 10, range: 0.78, accuracy: 0.72, fireRateMs: 7000 },
    [VEHICLE_ENTITY_TYPES.FIGHTER_AIRCRAFT]: { damage: 64, armor: 8, range: 0.85, accuracy: 0.88, fireRateMs: 1800 },
    [VEHICLE_ENTITY_TYPES.CARRIER_FIGHTER]: { damage: 62, armor: 9, range: 0.8, accuracy: 0.89, fireRateMs: 1850 },
    [VEHICLE_ENTITY_TYPES.BOMBER_AIRCRAFT]: { damage: 96, armor: 12, range: 0.85, accuracy: 0.84, fireRateMs: 2200 },
    [VEHICLE_ENTITY_TYPES.WARSHIP]: { damage: 112, armor: 30, range: 0.82, accuracy: 0.84, fireRateMs: 2400 },
    [BUILDING_ENTITY_TYPES.HOUSE]: { damage: 0, armor: 0, range: 0, accuracy: 0, fireRateMs: 999999 },
    [BUILDING_ENTITY_TYPES.COMMAND_CENTER]: { damage: 18, armor: 24, range: 0.35, accuracy: 0.65, fireRateMs: 2800 },
    [BUILDING_ENTITY_TYPES.BARRACKS]: { damage: 12, armor: 14, range: 0.25, accuracy: 0.58, fireRateMs: 3200 },
    [BUILDING_ENTITY_TYPES.MILITARY_FACTORY]: { damage: 10, armor: 10, range: 0.2, accuracy: 0.5, fireRateMs: 3600 },
    [BUILDING_ENTITY_TYPES.CIVILIAN_FACTORY]: { damage: 4, armor: 4, range: 0.12, accuracy: 0.35, fireRateMs: 4000 },
    [BUILDING_ENTITY_TYPES.SUPPLY_DEPOT]: { damage: 4, armor: 6, range: 0.12, accuracy: 0.35, fireRateMs: 4000 },
    [BUILDING_ENTITY_TYPES.FORTIFICATION]: { damage: 64, armor: 42, range: 0.48, accuracy: 0.84, fireRateMs: 2200 },
    [BUILDING_ENTITY_TYPES.SERVER_NODE]: { damage: 6, armor: 8, range: 0.12, accuracy: 0.35, fireRateMs: 4000 },
    [BUILDING_ENTITY_TYPES.MISSILE_SILO]: { damage: 360, armor: 18, range: 0.9, accuracy: 0.78, fireRateMs: 9000 },
    [BUILDING_ENTITY_TYPES.AIR_DEFENSE_SITE]: { damage: 80, armor: 28, range: 0.7, accuracy: 0.84, fireRateMs: 2500 },
    [BUILDING_ENTITY_TYPES.AIRBASE]: { damage: 14, armor: 16, range: 0.4, accuracy: 0.6, fireRateMs: 3000 },
    [BUILDING_ENTITY_TYPES.NAVAL_BASE]: { damage: 28, armor: 24, range: 0.5, accuracy: 0.72, fireRateMs: 2800 },
});

export function getDefendingCombatEntities(sandbox, mission, state = null) {
    const targetTerritory = state?.territories?.[mission.targetTerritoryId] || null;
    const targetOwnerId = targetTerritory?.owner ?? null;
    return (sandbox.entities?.byTerritoryId?.[mission.targetTerritoryId] || [])
        .map((entityId) => sandbox.entities.byId?.[entityId])
        .filter((entity) => {
            if (!entity || !(entity.factionId || entity.metadata?.isFormation)) return false;
            if (entity.factionId === mission.factionId) return false;
            // 同盟协同：攻方的同盟部队绝不被误判为守军；目标领主/分治共管方的非同盟驻军作为守军应战
            if (state && entity.factionId && areFactionsAllied(state, mission.factionId, entity.factionId)) {
                return false;
            }
            if (state && targetOwnerId && entity.factionId && entity.factionId !== targetOwnerId) {
                const isCoHolder = hasTerritoryControlShare(targetTerritory, entity.factionId);
                if (!isCoHolder && !areFactionsAllied(state, targetOwnerId, entity.factionId)) {
                    // 非领主/非分治共管/非盟友的滞留第三方不直接混入 1v1 守军，由多方混战系统独立处理
                    return false;
                }
            }
            return true;
        })
        .filter((entity) => entity.state !== ENTITY_STATES.DEAD)
        .filter((entity) => !isAirFormation(entity) && !isNavalFormation(entity))
        .filter((entity) => (
            entity.category === ENTITY_CATEGORIES.UNIT
            || entity.category === ENTITY_CATEGORIES.VEHICLE
            || entity.type === BUILDING_ENTITY_TYPES.FORTIFICATION
            || entity.type === BUILDING_ENTITY_TYPES.COMMAND_CENTER
        ))
        .sort((left, right) => combatTargetPriority(left) - combatTargetPriority(right) || left.id.localeCompare(right.id));
}

function combatTargetPriority(entity) {
    if (entity.category === ENTITY_CATEGORIES.UNIT) {
        return 0;
    }
    if (entity.category === ENTITY_CATEGORIES.VEHICLE) {
        return 1;
    }
    if (entity.type === BUILDING_ENTITY_TYPES.FORTIFICATION) {
        return 2;
    }
    if (entity.type === BUILDING_ENTITY_TYPES.COMMAND_CENTER) {
        return 3;
    }
    return 4;
}

export function resolveAssaultExchange(sandbox, mission, attackers, defenders, now, options = {}) {
    const liveAttackers = attackers.filter((e) => e && e.state !== ENTITY_STATES.DEAD);
    const liveDefenders = defenders.filter((e) => e && e.state !== ENTITY_STATES.DEAD);
    if (liveAttackers.length === 0 || liveDefenders.length === 0) {
        return {
            shotsFired: 0,
            hits: 0,
            misses: 0,
            outOfRangeShots: 0,
            damageDealt: 0,
            damageTaken: 0,
            destroyedEntityIds: [],
            damagedBuildingIds: [],
            combatEventIds: [],
            cooldownSkips: 0,
            maxRange: 0,
            minDistance: 0,
        };
    }

    const combatEventIds = [];
    const destroyedEntityIds = [];
    const damagedBuildingIds = [];
    let shotsFired = 0;
    let hits = 0;
    let misses = 0;
    let outOfRangeShots = 0;
    let damageDealt = 0;
    let damageTaken = 0;
    let maxRange = 0;
    let minDistance = Number.POSITIVE_INFINITY;

    const anyAttackerReady = liveAttackers.some((a) => isEntityWeaponReady(a, now));
    const anyDefenderReady = liveDefenders.some((d) => isEntityWeaponReady(d, now));
    if (!anyAttackerReady && !anyDefenderReady) {
        const leadDist = calculateEntityEngagementDistance(liveAttackers[0], liveDefenders[0]);
        return {
            shotsFired,
            hits,
            misses,
            outOfRangeShots,
            damageDealt,
            damageTaken,
            destroyedEntityIds,
            damagedBuildingIds,
            combatEventIds,
            cooldownSkips: 1,
            maxRange: Math.max(getCombatProfile(liveAttackers[0]).range, getCombatProfile(liveDefenders[0]).range),
            minDistance: leadDist,
        };
    }

    const attackerVolleyScale = (options.normalizeVolley && liveAttackers.length > 1
        ? (options.damageScale ?? 1) / liveAttackers.length
        : (options.damageScale ?? 1)) * (Number.isFinite(options.attackerFactionModifier) ? options.attackerFactionModifier : 1);
    const defenderVolleyScale = (options.normalizeVolley && liveDefenders.length > 1
        ? (options.damageScale ?? 1) / liveDefenders.length
        : (options.damageScale ?? 1)) * (Number.isFinite(options.defenderFactionModifier) ? options.defenderFactionModifier : 1);

    liveAttackers.forEach((atkEntity, idx) => {
        const currentAtk = sandbox.entities.byId?.[atkEntity.id] || atkEntity;
        if (!currentAtk || currentAtk.state === ENTITY_STATES.DEAD) return;
        const activeTargets = liveDefenders
            .map((d) => sandbox.entities.byId?.[d.id] || d)
            .filter((d) => d && d.state !== ENTITY_STATES.DEAD);
        if (activeTargets.length === 0) return;
        const target = activeTargets[idx % activeTargets.length];
        const dist = calculateEntityEngagementDistance(currentAtk, target);
        maxRange = Math.max(maxRange, getCombatProfile(currentAtk).range);
        minDistance = Math.min(minDistance, dist);
        const shot = resolveCombatShot({
            sandbox,
            mission,
            shooter: currentAtk,
            target,
            targetSideEntities: activeTargets,
            now,
            distance: dist,
            ammunitionReadiness: options.attackerAmmunitionReadiness,
            fuelReadiness: options.attackerFuelReadiness,
            damageScale: attackerVolleyScale,
        });
        shotsFired += shot.shotsFired;
        hits += shot.hits;
        misses += shot.misses;
        outOfRangeShots += shot.outOfRangeShots;
        damageDealt += shot.damage;
        combatEventIds.push(...shot.combatEventIds);
        destroyedEntityIds.push(...shot.destroyedEntityIds);
        damagedBuildingIds.push(...shot.damagedBuildingIds);
    });

    // 所有未阵亡且已就绪的守军同步还击攻方参战编制（对称接入守方弹药/燃料战备与学说将领修正）
    liveDefenders.forEach((defEntity, idx) => {
        const currentDef = sandbox.entities.byId?.[defEntity.id] || defEntity;
        if (!currentDef || currentDef.state === ENTITY_STATES.DEAD) return;
        const activeTargets = liveAttackers
            .map((a) => sandbox.entities.byId?.[a.id] || a)
            .filter((a) => a && a.state !== ENTITY_STATES.DEAD);
        if (activeTargets.length === 0) return;
        const target = activeTargets[idx % activeTargets.length];
        const dist = calculateEntityEngagementDistance(target, currentDef);
        maxRange = Math.max(maxRange, getCombatProfile(currentDef).range);
        minDistance = Math.min(minDistance, dist);
        const shot = resolveCombatShot({
            sandbox,
            mission,
            shooter: currentDef,
            target,
            targetSideEntities: activeTargets,
            now,
            distance: dist,
            factionId: currentDef.factionId,
            ammunitionReadiness: options.defenderAmmunitionReadiness,
            fuelReadiness: options.defenderFuelReadiness,
            damageScale: defenderVolleyScale,
        });
        shotsFired += shot.shotsFired;
        hits += shot.hits;
        misses += shot.misses;
        outOfRangeShots += shot.outOfRangeShots;
        damageTaken += shot.damage;
        combatEventIds.push(...shot.combatEventIds);
        destroyedEntityIds.push(...shot.destroyedEntityIds);
        damagedBuildingIds.push(...shot.damagedBuildingIds);
    });

    return {
        shotsFired,
        hits,
        misses,
        outOfRangeShots,
        damageDealt,
        damageTaken,
        destroyedEntityIds,
        damagedBuildingIds,
        combatEventIds,
        cooldownSkips: 0,
        maxRange,
        minDistance: Number.isFinite(minDistance) ? minDistance : 0,
        ammunitionReadiness: options.attackerAmmunitionReadiness ?? null,
        fuelReadiness: options.attackerFuelReadiness ?? null,
    };
}

function resolveCombatShot({
    sandbox,
    mission,
    shooter,
    target,
    targetSideEntities,
    now,
    distance,
    factionId = mission.factionId,
    ammunitionReadiness = null,
    fuelReadiness = null,
    damageScale = 1,
}) {
    const profile = getCombatProfile(shooter);
    const combatEventIds = [];
    const destroyedEntityIds = [];
    const damagedBuildingIds = [];
    const sourceEntityIds = [shooter.id];
    const shotBase = {
        missionId: mission.id,
        factionId,
        territoryId: mission.targetTerritoryId,
        sourceEntityIds,
        targetEntityId: target.id,
        range: profile.range,
        distance,
        accuracy: profile.accuracy,
        ammunitionReadiness,
        fuelReadiness,
        occurredAtMs: now,
    };

    if (!isEntityWeaponReady(shooter, now)) {
        return createEmptyShotReport();
    }

    updateEntityWeaponCooldown(sandbox, shooter, now);
    const shooterLabel = formatEntityDisplayName(shooter);
    const targetLabel = formatEntityDisplayName(target);
    const shotEvent = appendCombatEvent(sandbox, {
        ...shotBase,
        type: COMBAT_EVENT_TYPES.SHOT_FIRED,
        damage: 0,
        message: `${shooterLabel} 向 ${targetLabel} 开火。`,
    });
    combatEventIds.push(shotEvent.id);

    if (distance > profile.range) {
        const outOfRangeEvent = appendCombatEvent(sandbox, {
            ...shotBase,
            type: COMBAT_EVENT_TYPES.OUT_OF_RANGE,
            damage: 0,
            message: `${shooterLabel} 射程不足，未能命中 ${targetLabel}。`,
        });
        combatEventIds.push(outOfRangeEvent.id);
        return {
            shotsFired: 1,
            hits: 0,
            misses: 0,
            outOfRangeShots: 1,
            damage: 0,
            destroyedEntityIds,
            damagedBuildingIds,
            combatEventIds,
        };
    }

    const roll = deterministicCombatRoll(mission.id, shooter.id, target.id, now);
    if (roll > profile.accuracy) {
        const missEvent = appendCombatEvent(sandbox, {
            ...shotBase,
            type: COMBAT_EVENT_TYPES.MISS,
            damage: 0,
            roll,
            message: `${shooterLabel} 的火力偏离 ${targetLabel}。`,
        });
        combatEventIds.push(missEvent.id);
        return {
            shotsFired: 1,
            hits: 0,
            misses: 1,
            outOfRangeShots: 0,
            damage: 0,
            destroyedEntityIds,
            damagedBuildingIds,
            combatEventIds,
        };
    }

    const baseDamage = calculateCombatDamage([shooter], target, {
        damageModifier: buildCombatDamageModifier(shooter, {
            ammunitionReadiness,
            fuelReadiness,
        }),
    });
    const damage = Math.max(1, Math.round(baseDamage * (Number.isFinite(damageScale) ? damageScale : 1)));
    const damagedTarget = applyEntityDamage(sandbox, target, damage, mission, now);
    const hitEvent = appendCombatEvent(sandbox, {
        ...shotBase,
        type: COMBAT_EVENT_TYPES.HIT,
        damage,
        roll,
        remainingHp: damagedTarget.hp,
        message: `${targetLabel} 遭受 ${damage} 点火力打击。`,
    });
    combatEventIds.push(hitEvent.id);

    if (target.category === ENTITY_CATEGORIES.BUILDING) {
        damagedBuildingIds.push(target.id);
        const buildingEvent = appendCombatEvent(sandbox, {
            ...shotBase,
            type: COMBAT_EVENT_TYPES.BUILDING_DAMAGED,
            damage,
            roll,
            remainingHp: damagedTarget.hp,
            message: `${targetLabel} 设施受损（-${damage} 耐久）。`,
        });
        combatEventIds.push(buildingEvent.id);
    }
    if (damagedTarget.state === ENTITY_STATES.DEAD) {
        destroyedEntityIds.push(target.id);
        const destroyedEvent = appendCombatEvent(sandbox, {
            ...shotBase,
            type: COMBAT_EVENT_TYPES.ENTITY_DESTROYED,
            sourceEntityIds: targetSideEntities.map((entity) => entity.id).includes(shooter.id)
                ? [shooter.id]
                : sourceEntityIds,
            damage,
            roll,
            message: `${targetLabel} 在激烈交火中被击溃歼灭。`,
        });
        combatEventIds.push(destroyedEvent.id);
    }

    return {
        shotsFired: 1,
        hits: 1,
        misses: 0,
        outOfRangeShots: 0,
        damage,
        destroyedEntityIds,
        damagedBuildingIds,
        combatEventIds,
    };
}

function createEmptyShotReport() {
    return {
        shotsFired: 0,
        hits: 0,
        misses: 0,
        outOfRangeShots: 0,
        damage: 0,
        destroyedEntityIds: [],
        damagedBuildingIds: [],
        combatEventIds: [],
    };
}

function calculateCombatDamage(sources, target, options = {}) {
    const rawDamage = sources.reduce((sum, entity) => sum + getCombatProfile(entity).damage, 0);
    const armor = getCombatProfile(target).armor;
    const damageModifier = Number.isFinite(Number(options.damageModifier))
        ? Math.max(0, Number(options.damageModifier))
        : 1;
    return Math.max(1, Math.round((rawDamage * damageModifier) - armor));
}

function buildCombatDamageModifier(shooter, {
    ammunitionReadiness = null,
    fuelReadiness = null,
} = {}) {
    const ammunitionModifier = Number.isFinite(Number(ammunitionReadiness?.damageModifier))
        ? Math.max(0, Number(ammunitionReadiness.damageModifier))
        : 1;
    const fuelModifierValue = fuelReadiness?.damageModifier ?? fuelReadiness?.sortieModifier;
    const fuelModifier = shooter?.category === ENTITY_CATEGORIES.VEHICLE && Number.isFinite(Number(fuelModifierValue))
        ? Math.max(0, Number(fuelModifierValue))
        : 1;

    return roundMissionNumber(ammunitionModifier * fuelModifier);
}

export function getCombatProfile(entity) {
    return {
        ...DEFAULT_COMBAT_PROFILE,
        ...(COMBAT_PROFILE_BY_ENTITY_TYPE[entity?.type] || {}),
    };
}

function calculateEntityEngagementDistance(left, right) {
    const leftPosition = left?.position || {};
    const rightPosition = right?.position || {};
    const dx = normalizeLocalPosition(leftPosition.localX) - normalizeLocalPosition(rightPosition.localX);
    const dy = normalizeLocalPosition(leftPosition.localY) - normalizeLocalPosition(rightPosition.localY);

    return Math.hypot(dx, dy);
}

function normalizeLocalPosition(value) {
    return Number.isFinite(value) ? value : 0.5;
}

function isEntityWeaponReady(entity, now) {
    const profile = getCombatProfile(entity);
    const lastFiredAtMs = entity?.metadata?.lastFiredAtMs;

    return !Number.isFinite(lastFiredAtMs) || now - lastFiredAtMs >= profile.fireRateMs;
}

export function updateEntityWeaponCooldown(sandbox, entity, now) {
    const current = sandbox.entities.byId?.[entity.id] || entity;
    sandbox.entities.byId[entity.id] = {
        ...current,
        metadata: {
            ...(current.metadata || {}),
            lastFiredAtMs: now,
        },
    };
    markPendingRenderEntityDelta(sandbox.render, entity.id);
}

export function deterministicCombatRoll(...parts) {
    const text = parts.map((part) => String(part ?? '')).join('|');
    let hash = 2166136261;

    for (let index = 0; index < text.length; index += 1) {
        hash ^= text.charCodeAt(index);
        hash = Math.imul(hash, 16777619);
    }

    return ((hash >>> 0) % 10000) / 10000;
}

export function applyEntityDamage(sandbox, entity, damage, mission, now) {
    const current = sandbox.entities.byId?.[entity.id];
    if (!current || current.state === ENTITY_STATES.DEAD) {
        return current || entity;
    }

    const nextHp = Math.max(0, (current.hp ?? current.maxHp ?? 1) - damage);
    const nextEntity = {
        ...current,
        hp: nextHp,
        state: nextHp <= 0 ? ENTITY_STATES.DEAD : current.state,
        missionId: nextHp <= 0 ? null : current.missionId,
        metadata: {
            ...(current.metadata || {}),
            lastDamageMissionId: mission.id,
            lastDamagedAtMs: now,
        },
    };
    sandbox.entities.byId[current.id] = nextEntity;
    markPendingRenderEntityDelta(sandbox.render, current.id);
    return nextEntity;
}
