import {
    ENTITY_CATEGORIES,
    ENTITY_STATES,
    MISSION_STATUSES,
    MISSION_TYPES,
    UNIT_ENTITY_TYPES,
    VEHICLE_ENTITY_TYPES,
} from '../../../game/totalWarSandboxSchema.js';
import { COSTS } from '../../../game/constants.js';
import { AIR_FORMATION_ENTITY_TYPES, NAVAL_FORMATION_ENTITY_TYPES, isFormationEntity } from '../../../game/formations/formationCatalog.js';
import { canFormationAffordAp, isFormationCombatIneffective, resolveFormationMissionApCost } from '../../../game/formations/formationApRules.js';
import { isAssaultMissionType } from '../../../game/missions/airNavalMission.js';

export const ACTIVE_MISSION_STATUSES = new Set([
    MISSION_STATUSES.QUEUED,
    MISSION_STATUSES.PREPARING,
    MISSION_STATUSES.RUNNING,
    MISSION_STATUSES.PAUSED,
]);

export const COMBAT_ENTITY_TYPES = new Set([
    UNIT_ENTITY_TYPES.INFANTRY,
    UNIT_ENTITY_TYPES.MILITIA,
    UNIT_ENTITY_TYPES.RECON,
    VEHICLE_ENTITY_TYPES.ARMORED_CAR,
    VEHICLE_ENTITY_TYPES.TANK,
    VEHICLE_ENTITY_TYPES.DRONE,
    VEHICLE_ENTITY_TYPES.MOBILE_MISSILE_LAUNCHER,
]);

export const BUILDER_ENTITY_TYPES = new Set([
    UNIT_ENTITY_TYPES.ENGINEER,
    UNIT_ENTITY_TYPES.INFANTRY,
]);

export const RECON_ENTITY_TYPES = new Set([
    UNIT_ENTITY_TYPES.RECON,
    VEHICLE_ENTITY_TYPES.DRONE,
    UNIT_ENTITY_TYPES.INFANTRY,
]);

export const SUPPLY_ENTITY_TYPES = new Set([
    VEHICLE_ENTITY_TYPES.SUPPLY_TRUCK,
]);

export const AIR_ENTITY_TYPES = new Set(AIR_FORMATION_ENTITY_TYPES);
export const NAVAL_ENTITY_TYPES = new Set(NAVAL_FORMATION_ENTITY_TYPES);

export const BUILDING_COST_BY_TYPE = Object.freeze({
    civilian_factory: COSTS.BUILD_CIVILIAN_FACTORY,
    military_factory: COSTS.BUILD_FACTORY,
    fortification: COSTS.BUILD_FORTIFICATION,
    supply_depot: COSTS.BUILD_SUPPLY_DEPOT,
    airbase: COSTS.BUILD_AIRBASE,
    naval_base: COSTS.BUILD_NAVAL_BASE,
});

export function getOwnedTerritories(gameState, factionId) {
    return Object.values(gameState.territories ?? {})
        .filter((territory) => territory.owner === factionId)
        .sort((left, right) => left.id.localeCompare(right.id));
}

export function countIdleEntities(gameState, factionId, territoryId, allowedTypes) {
    const sandbox = gameState.totalWarSandbox;
    return (sandbox?.entities?.byTerritoryId?.[territoryId] || [])
        .map((entityId) => sandbox.entities?.byId?.[entityId])
        .filter((entity) => (
            entity
            && entity.factionId === factionId
            && entity.territoryId === territoryId
            && entity.state === ENTITY_STATES.IDLE
            && !entity.missionId
            && allowedTypes.has(entity.type)
            && (entity.category === ENTITY_CATEGORIES.UNIT || entity.category === ENTITY_CATEGORIES.VEHICLE || entity.category === ENTITY_CATEGORIES.BUILDING)
        ))
        .length;
}

export function countReadyEntitiesForMission(gameState, factionId, sourceTerritory, targetTerritory, missionType, allowedTypes, isEligible = null) {
    const sandbox = gameState.totalWarSandbox;
    const isCampaign = Boolean(gameState?.campaignMap);
    return (sandbox?.entities?.byTerritoryId?.[sourceTerritory.id] || [])
        .map((entityId) => sandbox.entities?.byId?.[entityId])
        .filter((entity) => {
            if (
                !entity
                || entity.factionId !== factionId
                || entity.territoryId !== sourceTerritory.id
                || entity.state !== ENTITY_STATES.IDLE
                || entity.missionId
                || !allowedTypes.has(entity.type)
                || (isEligible && !isEligible(entity))
                || !(entity.category === ENTITY_CATEGORIES.UNIT || entity.category === ENTITY_CATEGORIES.VEHICLE || entity.category === ENTITY_CATEGORIES.BUILDING)
            ) {
                return false;
            }
            if (!isCampaign || !isFormationEntity(entity)) {
                return true;
            }
            // AI 自主规避：目标仍有敌军守备时，不拿 <20% 残编去白白送死覆灭；若目标为空城则仍可派残编抢占
            if (isAssaultMissionType(missionType) && isFormationCombatIneffective(entity)) {
                const targetDefenders = (gameState.totalWarSandbox?.entities?.byTerritoryId?.[targetTerritory?.id] || [])
                    .map((id) => gameState.totalWarSandbox?.entities?.byId?.[id])
                    .filter((e) => e && e.state !== ENTITY_STATES.DEAD && e.factionId !== factionId && (e.category === ENTITY_CATEGORIES.UNIT || e.category === ENTITY_CATEGORIES.VEHICLE));
                if (targetDefenders.length > 0) {
                    return false;
                }
            }
            const { apCost } = resolveFormationMissionApCost({
                missionType,
                fromTerritory: sourceTerritory,
                toTerritory: targetTerritory,
                formation: entity,
                campaignMap: gameState.campaignMap,
            });
            return canFormationAffordAp(entity, apCost);
        })
        .length;
}

export function countActiveMissions(gameState, factionId) {
    return Object.values(gameState.totalWarSandbox?.missions?.byId ?? {})
        .filter((mission) => mission?.factionId === factionId && ACTIVE_MISSION_STATUSES.has(mission.status))
        .length;
}

export function buildIntentId(prefix, factionId, gameState) {
    const time = Math.floor(gameState?.simulationTimeMs ?? 0);
    const nextMission = gameState?.realtime?.nextMissionId ?? 1;
    return `${prefix}_${factionId}_${time}_${nextMission}`;
}

export function factionHasTechnology(faction, technologyId) {
    return Array.isArray(faction?.technology?.completed) && faction.technology.completed.includes(technologyId);
}
