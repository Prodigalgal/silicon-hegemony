import { AMMO_LABELS } from '../../../game/strategicAmmunitionLedger.js';
import { AMMUNITION_RESOURCE_TYPES, isAmmunitionResource, RESOURCE_TYPES } from '../../../game/economyResourceCatalog.js';
import { REALTIME_RESOURCE_TUNING } from '../../../game/constants.js';
import { ACTIVE_MISSION_STATUSES, SUPPLY_ENTITY_TYPES, countIdleEntities } from './localPlannerWorld.js';
import { BUILDING_ENTITY_TYPES, ENTITY_STATES, MISSION_TYPES } from '../../../game/totalWarSandboxSchema.js';
import { STRATEGIC_INTERCEPTOR_DEFAULT_AMMO } from '../../../game/strategicCoverage.js';
import { normalizeResponseLanguage } from '../../policy/responseLanguage.js';
import { getAlliedFactionIds } from '../../../game/diplomacySystem.js';
import { hasSupplyLine } from '../../../game/mapUtils.js';

const PLANNER_SUPPLY_RESOURCE_TYPES = Object.freeze([
    ...AMMUNITION_RESOURCE_TYPES,
    RESOURCE_TYPES.FUEL,
    RESOURCE_TYPES.POWER,
]);

export const DEFAULT_SUPPLY_CARGO_AMOUNT = 8;

const SUPPLY_SHORTAGE_SEVERITY_THRESHOLD = 0.2;

const SUPPLY_RECENT_CARGO_COOLDOWN_MS = REALTIME_RESOURCE_TUNING.economyTickMs;

function getOwnedSettlements(gameState, factionId) {
    return Object.values(gameState.totalWarSandbox?.settlements?.byId ?? {})
        .filter((settlement) => (
            settlement
            && settlement.factionId === factionId
            && settlement.territoryId
            && gameState.territories?.[settlement.territoryId]?.owner === factionId
        ))
        .sort((left, right) => left.territoryId.localeCompare(right.territoryId));
}

export function getSupplyNeedCandidates(gameState, factionId, settlements = getOwnedSettlements(gameState, factionId)) {
    return settlements
        .flatMap((settlement) => PLANNER_SUPPLY_RESOURCE_TYPES.map((resourceType) => {
            const territory = gameState.territories?.[settlement.territoryId] ?? null;
            const currentStockpile = getSettlementResourceStockpile(settlement, resourceType);
            const shortageSeverity = getResourceShortageSeverity(gameState, settlement, resourceType);
            const missingInterceptorAmmo = resourceType === RESOURCE_TYPES.MISSILE_AMMUNITION
                ? getMissingInterceptorAmmo(gameState, factionId, settlement.territoryId)
                : 0;
            const shortageNeed = shortageSeverity >= SUPPLY_SHORTAGE_SEVERITY_THRESHOLD
                ? Math.max(0, DEFAULT_SUPPLY_CARGO_AMOUNT - currentStockpile)
                : 0;
            const interceptorNeed = Math.max(0, missingInterceptorAmmo - currentStockpile);
            const neededAmount = Math.ceil(Math.max(shortageNeed, interceptorNeed));

            if (
                neededAmount <= 0
                || hasActiveSupplyMission(gameState, factionId, settlement.territoryId, resourceType)
                || hasRecentSupplyCargoReport(gameState, factionId, settlement.territoryId, resourceType)
            ) {
                return null;
            }

            return {
                neededAmount,
                resourceType,
                settlement,
                shortageSeverity,
                territory,
                score: 82
                    + Math.min(30, Math.round(shortageSeverity * 30))
                    + Math.min(24, missingInterceptorAmmo * 4)
                    + (isAmmunitionResource(resourceType) ? 6 : 4)
                    + (currentStockpile <= 0 ? 8 : 0),
            };
        }))
        .filter(Boolean);
}

function rankSupplySources(gameState, factionId, settlements, resourceType) {
    const isCampaign = Boolean(gameState?.campaignMap);
    return settlements
        .map((settlement) => {
            const resourceAvailable = getSettlementResourceStockpile(settlement, resourceType);
            if (!resourceAvailable) return null;
            const idleSupplyTruckCount = countIdleEntities(gameState, factionId, settlement.territoryId, SUPPLY_ENTITY_TYPES);
            if (!isCampaign && idleSupplyTruckCount <= 0) {
                return null;
            }
            return {
                idleSupplyTruckCount: isCampaign ? Math.max(1, idleSupplyTruckCount) : idleSupplyTruckCount,
                resourceAvailable,
                settlement,
                territory: gameState.territories?.[settlement.territoryId] ?? null,
            };
        })
        .filter(Boolean)
        .sort((left, right) => (
            right.resourceAvailable - left.resourceAvailable
            || right.idleSupplyTruckCount - left.idleSupplyTruckCount
            || left.settlement.territoryId.localeCompare(right.settlement.territoryId)
        ));
}

export function selectSupplySource(gameState, factionId, targetSettlement, resourceType, {
    rankedSources = null,
    alliedFactionIds = getAlliedFactionIds(gameState, factionId),
} = {}) {
    const sources = rankedSources ?? rankSupplySources(gameState, factionId, getOwnedSettlements(gameState, factionId), resourceType);
    const adjacency = gameState.campaignMap?.adjacencyById;
    return sources.find(({ settlement }) => (
        settlement.id !== targetSettlement.id
        && hasSupplyLine(settlement.territoryId, targetSettlement.territoryId, factionId, gameState.territories, adjacency, { alliedFactionIds })
    )) ?? null;
}

export function selectSupplyShipment(gameState, factionId, {
    targetTerritoryIds = null,
    excludeShortageSources = false,
} = {}) {
    const settlements = getOwnedSettlements(gameState, factionId);
    const eligibleSources = excludeShortageSources
        ? settlements.filter((settlement) => !gameState.territories?.[settlement.territoryId]?.has_supply_shortage)
        : settlements;
    const targets = getSupplyNeedCandidates(gameState, factionId, settlements)
        .filter(({ settlement }) => !targetTerritoryIds || targetTerritoryIds.has(settlement.territoryId))
        .sort((left, right) => right.score - left.score || left.settlement.territoryId.localeCompare(right.settlement.territoryId));
    const sourcesByResource = new Map();
    const alliedFactionIds = getAlliedFactionIds(gameState, factionId);
    for (const target of targets) {
        const { resourceType } = target;
        if (!sourcesByResource.has(resourceType)) {
            sourcesByResource.set(resourceType, rankSupplySources(gameState, factionId, eligibleSources, resourceType));
        }
        const source = selectSupplySource(gameState, factionId, target.settlement, resourceType, {
            rankedSources: sourcesByResource.get(resourceType),
            alliedFactionIds,
        });
        if (source) return { target, source };
    }
    return null;
}

function getSettlementResourceStockpile(settlement = {}, resourceType) {
    const value = Number(settlement.storage?.[resourceType]);
    return Number.isFinite(value) ? Math.max(0, Math.floor(value)) : 0;
}

export function getResourceShortageSeverity(gameState, settlement = {}, resourceType) {
    const fromSettlement = Number(settlement.resourceShortages?.[resourceType]?.severity);
    if (Number.isFinite(fromSettlement) && fromSettlement > 0) {
        return fromSettlement;
    }

    const economySummary = gameState.totalWarSandbox?.economy?.bySettlementId?.[settlement.id] ?? {};
    if ((economySummary.factionId && economySummary.factionId !== settlement.factionId)
        || (economySummary.territoryId && economySummary.territoryId !== settlement.territoryId)
        || (economySummary.settlementId && economySummary.settlementId !== settlement.id)) return 0;
    const fromEconomy = Number(economySummary.shortages?.[resourceType]?.severity);
    return Number.isFinite(fromEconomy) ? Math.max(0, fromEconomy) : 0;
}

function getMissingInterceptorAmmo(gameState, factionId, territoryId) {
    const sandbox = gameState.totalWarSandbox ?? {};
    return (sandbox.entities?.byTerritoryId?.[territoryId] || [])
        .map((entityId) => sandbox.entities?.byId?.[entityId])
        .filter((entity) => (
            entity
            && entity.factionId === factionId
            && entity.type === BUILDING_ENTITY_TYPES.AIR_DEFENSE_SITE
            && entity.state !== ENTITY_STATES.DEAD
            && entity.state !== ENTITY_STATES.DISABLED
        ))
        .reduce((sum, entity) => {
            const currentAmmo = Number(entity.metadata?.interceptorAmmo);
            const ammo = Number.isFinite(currentAmmo)
                ? Math.max(0, Math.floor(currentAmmo))
                : STRATEGIC_INTERCEPTOR_DEFAULT_AMMO;
            return sum + Math.max(0, STRATEGIC_INTERCEPTOR_DEFAULT_AMMO - ammo);
        }, 0);
}

function hasActiveSupplyMission(gameState, factionId, targetTerritoryId, resourceType) {
    return Object.values(gameState.totalWarSandbox?.missions?.byId ?? {})
        .some((mission) => (
            mission
            && mission.factionId === factionId
            && mission.type === MISSION_TYPES.SUPPLY_CONVOY
            && ACTIVE_MISSION_STATUSES.has(mission.status)
            && mission.targetTerritoryId === targetTerritoryId
            && mission.metadata?.cargoManifest?.resourceType === resourceType
        ));
}

function hasRecentSupplyCargoReport(gameState, factionId, targetTerritoryId, resourceType) {
    const nowMs = Number(gameState?.simulationTimeMs);
    const currentTimeMs = Number.isFinite(nowMs) ? nowMs : 0;
    const matchesCargoReport = (cargoReport = {}) => (
        cargoReport
        && (cargoReport.targetTerritoryId === targetTerritoryId
            || gameState.totalWarSandbox?.settlements?.byId?.[cargoReport.targetSettlementId]?.territoryId === targetTerritoryId)
        && cargoReport.resourceType === resourceType
    );
    const isRecent = (timestamp) => {
        const value = Number(timestamp);
        return Number.isFinite(value)
            && (value > currentTimeMs || currentTimeMs - value < SUPPLY_RECENT_CARGO_COOLDOWN_MS);
    };

    const recentMission = Object.values(gameState.totalWarSandbox?.missions?.byId ?? {})
        .some((mission) => (
            mission
            && mission.factionId === factionId
            && mission.type === MISSION_TYPES.SUPPLY_CONVOY
            && matchesCargoReport(mission.metadata?.cargoReport)
            && isRecent(mission.metadata?.cargoReport?.appliedAtMs)
        ));
    if (recentMission) {
        return true;
    }

    return (gameState.totalWarSandbox?.missionEvents?.recent ?? [])
        .some((event) => (
            event
            && (event.type === 'supply_cargo_transferred' || event.type === 'supply_cargo_unavailable')
            && event.factionId === factionId
            && matchesCargoReport(event.cargoReport)
            && isRecent(event.occurredAtMs ?? event.cargoReport?.appliedAtMs)
        ));
}

export function getSupplyResourceName(resourceType, language) {
    const isEnglish = normalizeResponseLanguage(language) === 'en';
    if (resourceType === RESOURCE_TYPES.FUEL) {
        return isEnglish ? 'fuel' : '燃料';
    }
    if (resourceType === RESOURCE_TYPES.POWER) {
        return isEnglish ? 'power' : '电力';
    }
    if (isAmmunitionResource(resourceType)) return AMMO_LABELS[resourceType][isEnglish ? 'en' : 'zh'];
    return resourceType;
}
