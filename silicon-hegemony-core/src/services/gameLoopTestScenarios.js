import { typicalScenarioAmmunition } from './gameLoopResourceScenarios.js';
import { isAmmunitionResource, RESOURCE_TYPES } from '../game/economyResourceCatalog.js';
import { getAdjacentTerritories } from '../game/mapUtils.js';
import {
    VEHICLE_ENTITY_TYPES,
    createWorldEntity,
    indexWorldEntities,
} from '../game/totalWarSandboxSchema.js';

export function buildAssaultDiagnosticCandidates(game) {
    const humanFaction = Object.values(game?.factions || {}).find((faction) => faction?.isHuman);
    const factionId = humanFaction?.id;
    const territories = game?.territories || {};
    const entitiesByTerritoryId = game?.totalWarSandbox?.entities?.byTerritoryId || {};
    const entitiesById = game?.totalWarSandbox?.entities?.byId || {};

    if (!factionId) {
        return [];
    }

    const hasAssignableCombatEntity = (territoryId) => (entitiesByTerritoryId[territoryId] || [])
        .map((entityId) => entitiesById[entityId])
        .some((entity) => (
            entity?.factionId === factionId
            && !entity.missionId
            && entity.state === 'idle'
            && (entity.category === 'unit' || entity.category === 'vehicle')
        ));
    const getAssignableCombatEntities = (territoryId) => (entitiesByTerritoryId[territoryId] || [])
        .map((entityId) => entitiesById[entityId])
        .filter((entity) => (
            entity?.factionId === factionId
            && !entity.missionId
            && entity.state === 'idle'
            && (entity.category === 'unit' || entity.category === 'vehicle')
        ));
    const hasArmoredVehicle = (entities) => entities.some((entity) => (
        entity.type === VEHICLE_ENTITY_TYPES.TANK
        || entity.type === VEHICLE_ENTITY_TYPES.ARMORED_CAR
    ));

    return Object.values(territories)
        .filter((territory) => territory?.owner === factionId)
        .filter((territory) => hasAssignableCombatEntity(territory.id))
        .flatMap((territory) => (
            getAdjacentTerritories(territory.id)
                .map((targetTerritoryId) => territories[targetTerritoryId])
                .filter((target) => target && target.owner !== factionId)
                .map((target) => ({
                    armoredVehicleAvailable: hasArmoredVehicle(getAssignableCombatEntities(territory.id)),
                    fromTerritoryId: territory.id,
                    fromName: territory.name,
                    fromLongitude: territory.longitude ?? null,
                    fromLatitude: territory.latitude ?? null,
                    toTerritoryId: target.id,
                    toName: target.name,
                    toLongitude: target.longitude ?? null,
                    toLatitude: target.latitude ?? null,
                    targetOwner: target.owner,
                    vehicleAvailable: getAssignableCombatEntities(territory.id).some((entity) => entity.category === 'vehicle'),
                }))
        ))
        .sort((left, right) => Number(Boolean(right.targetOwner)) - Number(Boolean(left.targetOwner))
            || Number(right.armoredVehicleAvailable) - Number(left.armoredVehicleAvailable)
            || Number(right.vehicleAvailable) - Number(left.vehicleAvailable)
            || left.fromTerritoryId.localeCompare(right.fromTerritoryId)
            || left.toTerritoryId.localeCompare(right.toTerritoryId))
        .slice(0, 12);
}

export function prepareAssaultAmmunitionShortageScenarioForTest(gameData, input = {}) {
    if (!gameData?.totalWarSandbox?.settlements) {
        return { ok: false, reason: 'totalWarSandbox settlements are not available' };
    }

    const gameState = cloneGameForTest(gameData);
    const sandbox = gameState.totalWarSandbox ?? {};
    const requestedFromTerritoryId = input.fromTerritoryId || input.sourceTerritoryId || null;
    const requestedToTerritoryId = input.toTerritoryId || input.targetTerritoryId || null;
    const candidates = buildAssaultDiagnosticCandidates(gameState);
    const candidate = candidates.find((item) => (
        (!requestedFromTerritoryId || item.fromTerritoryId === requestedFromTerritoryId)
        && (!requestedToTerritoryId || item.toTerritoryId === requestedToTerritoryId)
        && sandbox.settlements?.byTerritoryId?.[item.fromTerritoryId]
    )) ?? candidates.find((item) => sandbox.settlements?.byTerritoryId?.[item.fromTerritoryId]);

    if (!candidate) {
        return {
            ok: false,
            candidateCount: candidates.length,
            reason: 'no assault candidate with source settlement is available',
            requestedFromTerritoryId,
            requestedToTerritoryId,
        };
    }

    const settlementId = sandbox.settlements?.byTerritoryId?.[candidate.fromTerritoryId];
    const settlement = settlementId ? sandbox.settlements?.byId?.[settlementId] : null;
    if (!settlement) {
        return {
            ok: false,
            candidate,
            reason: `settlement for source territory ${candidate.fromTerritoryId} is not available`,
        };
    }

    const resourceType = input.resourceType ?? typicalScenarioAmmunition(gameState.factions?.[settlement.factionId]);
    if (!isAmmunitionResource(resourceType)) return { ok: false, reason: 'unknown ammunition SKU' };
    const severity = Number.isFinite(Number(input.severity))
        ? Math.max(0, Math.min(1, Number(input.severity)))
        : 1;
    const amount = Number.isFinite(Number(input.amount))
        ? Math.max(0, Number(input.amount))
        : 24;
    const fuelSeverity = Number.isFinite(Number(input.fuelSeverity))
        ? Math.max(0, Math.min(1, Number(input.fuelSeverity)))
        : null;
    const fuelAmount = Number.isFinite(Number(input.fuelAmount))
        ? Math.max(0, Number(input.fuelAmount))
        : amount;
    const injectFuelShortage = fuelSeverity !== null;

    settlement.resourceShortages = {
        ...(settlement.resourceShortages || {}),
        [resourceType]: {
            amount,
            severity,
        },
        ...(injectFuelShortage
            ? {
                [RESOURCE_TYPES.FUEL]: {
                    amount: fuelAmount,
                    severity: fuelSeverity,
                },
            }
            : {}),
    };
    settlement.storage = {
        ...(settlement.storage || {}),
        [resourceType]: 0,
        ...(injectFuelShortage ? { [RESOURCE_TYPES.FUEL]: 0 } : {}),
    };
    sandbox.economy = {
        bySettlementId: {},
        byFactionId: {},
        recent: [],
        ...(sandbox.economy || {}),
    };
    sandbox.economy.bySettlementId = {
        ...(sandbox.economy.bySettlementId || {}),
        [settlement.id]: {
            ...(sandbox.economy.bySettlementId?.[settlement.id] || {}),
            settlementId: settlement.id,
            territoryId: settlement.territoryId ?? candidate.fromTerritoryId,
            shortages: {
                ...(sandbox.economy.bySettlementId?.[settlement.id]?.shortages || {}),
                [resourceType]: {
                    amount,
                    severity,
                },
                ...(injectFuelShortage
                    ? {
                        [RESOURCE_TYPES.FUEL]: {
                            amount: fuelAmount,
                            severity: fuelSeverity,
                        },
                    }
                    : {}),
            },
        },
    };
    gameState.totalWarSandbox = sandbox;
    gameState.gameStatus = 'realtime_running';
    gameState.isPaused = false;
    gameState.playerOperationFeedback = null;
    if (input.deferEconomyTicks !== false) {
        const simulationTimeMs = Math.max(0, Number(gameState.simulationTimeMs) || 0);
        const deferMs = Number.isFinite(Number(input.deferEconomyTicksMs))
            ? Math.max(0, Number(input.deferEconomyTicksMs))
            : 60000;
        gameState.realtime = {
            ...(gameState.realtime || {}),
            lastEconomyTickMs: simulationTimeMs + deferMs,
        };
    }
    const createdArmoredEntityId = injectFuelShortage
        ? ensureAssaultArmoredVehicleForTest(gameState, candidate.fromTerritoryId, candidate.fromTerritoryId)
        : null;

    return {
        ok: true,
        amount,
        createdArmoredEntityId,
        fromTerritoryId: candidate.fromTerritoryId,
        fuelAmount: injectFuelShortage ? fuelAmount : null,
        fuelResourceType: injectFuelShortage ? RESOURCE_TYPES.FUEL : null,
        fuelSeverity: injectFuelShortage ? fuelSeverity : null,
        gameState,
        resourceType,
        settlementId: settlement.id,
        severity,
        sourceTerritoryIds: [candidate.fromTerritoryId],
        targetTerritoryId: candidate.toTerritoryId,
        toTerritoryId: candidate.toTerritoryId,
    };
}

function ensureAssaultArmoredVehicleForTest(gameState, territoryId, idSeed = territoryId) {
    const sandbox = gameState?.totalWarSandbox;
    const territory = gameState?.territories?.[territoryId];
    const factionId = territory?.owner ?? null;
    if (!sandbox?.entities || !territory || !factionId) {
        return null;
    }

    const existingArmoredVehicle = (sandbox.entities.byTerritoryId?.[territoryId] || [])
        .map((entityId) => sandbox.entities.byId?.[entityId])
        .find((entity) => (
            entity?.factionId === factionId
            && !entity.missionId
            && entity.state === 'idle'
            && (entity.type === VEHICLE_ENTITY_TYPES.TANK || entity.type === VEHICLE_ENTITY_TYPES.ARMORED_CAR)
        ));
    if (existingArmoredVehicle) {
        return existingArmoredVehicle.id;
    }

    const entityId = `test:${String(idSeed).toLowerCase().replace(/[^a-z0-9]+/g, '_')}:tank:fuel_readiness`;
    sandbox.entities = indexWorldEntities([
        ...Object.values(sandbox.entities.byId || {}).filter((entity) => entity?.id !== entityId),
        createWorldEntity({
            id: entityId,
            type: VEHICLE_ENTITY_TYPES.TANK,
            factionId,
            territoryId,
            position: {
                longitude: territory.longitude,
                latitude: territory.latitude,
                localX: 0.45,
                localY: 0.5,
            },
            metadata: {
                source: 'playwright_assault_fuel_shortage_scenario',
            },
        }),
    ]);
    return entityId;
}

function cloneGameForTest(gameData) {
    return typeof structuredClone === 'function'
        ? structuredClone(gameData)
        : JSON.parse(JSON.stringify(gameData));
}
