/**
 * @file supplyLogisticsSystem.js
 * @description Lightweight modern logistics tick: supply trucks load ammunition and unload it into local air-defense interceptors.
 */

import { AMMUNITION_RESOURCE_TYPES, isAmmunitionResource, RESOURCE_TYPES } from './economyResourceCatalog.js';
import { STRATEGIC_INTERCEPTOR_DEFAULT_AMMO } from './strategicCoverage.js';
import {
    BUILDING_ENTITY_TYPES,
    ENTITY_STATES,
    VEHICLE_ENTITY_TYPES,
} from './totalWarSandboxSchema.js';

const SUPPLY_LOGISTICS_EVENT_LIMIT = 64;
const SUPPLY_TRUCK_AMMUNITION_CAPACITY = 8;
const SUPPLY_TRUCK_ENTITY_TYPE = VEHICLE_ENTITY_TYPES.SUPPLY_TRUCK;
const AIR_DEFENSE_ENTITY_TYPE = BUILDING_ENTITY_TYPES.AIR_DEFENSE_SITE;

export function createEmptySupplyLogisticsRoot() {
    return {
        recent: [],
        lastTickAtMs: null,
    };
}

export function isSupplyLogisticsRootReady(input) {
    return Boolean(input && typeof input === 'object' && Array.isArray(input.recent));
}

export function normalizeSupplyLogisticsRoot(input = {}) {
    const source = input && typeof input === 'object' ? input : {};
    return {
        recent: Array.isArray(source.recent)
            ? source.recent.filter((item) => item && typeof item === 'object').map((item) => ({ ...item }))
            : [],
        lastTickAtMs: Number.isFinite(source.lastTickAtMs) ? Math.max(0, source.lastTickAtMs) : null,
    };
}

export function cloneSupplyLogisticsRoot(input = {}) {
    const root = isSupplyLogisticsRootReady(input) ? input : createEmptySupplyLogisticsRoot();
    return {
        ...root,
        recent: root.recent.map((event) => ({ ...event })),
    };
}

export function advanceSupplyLogisticsSimulation(state, options = {}) {
    const sandbox = state?.totalWarSandbox;
    if (!sandbox) {
        return { events: [] };
    }

    sandbox.supplyLogistics = isSupplyLogisticsRootReady(sandbox.supplyLogistics)
        ? sandbox.supplyLogistics
        : createEmptySupplyLogisticsRoot();

    const nowMs = Number.isFinite(options.nowMs) ? options.nowMs : state.simulationTimeMs ?? 0;
    if (sandbox.supplyLogistics.lastTickAtMs === nowMs) return { events: [] };
    const eventsBefore = sandbox.supplyLogistics.recent.length;

    Object.values(sandbox.settlements?.byId ?? {})
        .filter((settlement) => settlement?.id && settlement.factionId && settlement.territoryId
            && state.territories?.[settlement.territoryId]?.owner === settlement.factionId)
        .forEach((settlement) => {
            const trucks = getReadySupplyTrucksForSettlement(sandbox, settlement)
                .sort((left, right) => left.id.localeCompare(right.id));
            if (trucks.length === 0) {
                return;
            }

            const airDefenseSites = getReadyAirDefenseSitesForSettlement(sandbox, settlement, nowMs)
                .sort((left, right) => left.id.localeCompare(right.id));

            trucks.forEach((truck) => {
                unloadTruckToAirDefenseSites(sandbox, settlement, truck, airDefenseSites, nowMs);
                loadTruckFromSettlement(sandbox, settlement, truck, nowMs);
            });
        });

    sandbox.supplyLogistics.lastTickAtMs = nowMs;
    const newEventCount = Math.max(0, sandbox.supplyLogistics.recent.length - eventsBefore);
    trimSupplyLogisticsEvents(sandbox.supplyLogistics);
    return {
        events: sandbox.supplyLogistics.recent.slice(0, newEventCount),
    };
}

export function summarizeSupplyLogisticsState(totalWarSandboxState) {
    const sandbox = totalWarSandboxState ?? {};
    const root = isSupplyLogisticsRootReady(sandbox.supplyLogistics)
        ? sandbox.supplyLogistics
        : createEmptySupplyLogisticsRoot();
    const trucks = Object.values(sandbox.entities?.byId || {})
        .filter((entity) => entity?.type === SUPPLY_TRUCK_ENTITY_TYPE);
    const loadedTrucks = trucks.map(getTruckCargo).filter((cargo) => cargo.amount > 0 && isAmmunitionResource(cargo.resourceType));
    const cargoByResource = Object.fromEntries(AMMUNITION_RESOURCE_TYPES.map((id) => [id, 0]));
    for (const cargo of loadedTrucks) cargoByResource[cargo.resourceType] += cargo.amount;
    const ammunitionCargo = Object.values(cargoByResource).reduce((sum, value) => sum + value, 0);

    return {
        ammunitionCargo,
        cargoByResource,
        lastTickAtMs: root.lastTickAtMs ?? null,
        loadedTruckCount: loadedTrucks.length,
        recentEvents: root.recent.slice(0, 8),
        truckCount: trucks.length,
    };
}

function getReadySupplyTrucksForSettlement(sandbox, settlement) {
    return (sandbox.entities?.byTerritoryId?.[settlement.territoryId] || [])
        .map((entityId) => sandbox.entities?.byId?.[entityId])
        .filter((entity) => (
            entity
            && entity.type === SUPPLY_TRUCK_ENTITY_TYPE
            && entity.territoryId === settlement.territoryId
            && entity.factionId === settlement.factionId
            && !entity.missionId
            && entity.state !== ENTITY_STATES.DEAD
            && entity.state !== ENTITY_STATES.DISABLED
        ));
}

function getReadyAirDefenseSitesForSettlement(sandbox, settlement, nowMs) {
    return (sandbox.entities?.byTerritoryId?.[settlement.territoryId] || [])
        .map((entityId) => sandbox.entities?.byId?.[entityId])
        .filter((entity) => (
            entity
            && entity.type === AIR_DEFENSE_ENTITY_TYPE
            && entity.territoryId === settlement.territoryId
            && entity.factionId === settlement.factionId
            && entity.state !== ENTITY_STATES.DEAD
            && entity.state !== ENTITY_STATES.DISABLED
            && isInterceptorCooldownReady(entity, nowMs)
            && getInterceptorAmmo(entity) < STRATEGIC_INTERCEPTOR_DEFAULT_AMMO
        ));
}

function unloadTruckToAirDefenseSites(sandbox, settlement, truck, airDefenseSites, nowMs) {
    const cargo = getTruckCargo(truck);
    if (cargo.resourceType !== RESOURCE_TYPES.MISSILE_AMMUNITION || cargo.amount <= 0 || airDefenseSites.length === 0) {
        return;
    }

    let remainingCargo = cargo.amount;
    let ammunitionUnloaded = 0;
    const resuppliedEntityIds = [];

    airDefenseSites.forEach((entity) => {
        if (remainingCargo <= 0) {
            return;
        }
        const currentAmmo = getInterceptorAmmo(entity);
        const missingAmmo = Math.max(0, STRATEGIC_INTERCEPTOR_DEFAULT_AMMO - currentAmmo);
        const amount = Math.min(missingAmmo, remainingCargo);
        if (amount <= 0) {
            return;
        }

        entity.metadata = {
            ...(entity.metadata || {}),
            interceptorAmmo: currentAmmo + amount,
            interceptorAmmoSourceSettlementId: cargo.sourceSettlementId ?? settlement.id,
            interceptorAmmoSourceSupplyTruckId: truck.id,
            interceptorResuppliedAtMs: nowMs,
        };
        remainingCargo -= amount;
        ammunitionUnloaded += amount;
        resuppliedEntityIds.push(entity.id);
    });

    if (ammunitionUnloaded <= 0) {
        return;
    }

    writeTruckCargo(truck, {
        ...cargo,
        amount: remainingCargo,
        unloadedAtMs: nowMs,
    }, {
        action: 'unloaded',
        nowMs,
        settlementId: settlement.id,
    });
    pushSupplyLogisticsEvent(sandbox, {
        type: 'supply_truck_unloaded',
        ammunitionAmount: ammunitionUnloaded,
        resuppliedEntityIds,
        settlement,
        truck,
        nowMs,
    });
}

function loadTruckFromSettlement(sandbox, settlement, truck, nowMs) {
    const cargo = getTruckCargo(truck);
    if (cargo.resourceType !== RESOURCE_TYPES.MISSILE_AMMUNITION) {
        return;
    }

    const balance = Number(settlement.storage?.[cargo.resourceType]);
    const available = Number.isFinite(balance) ? Math.max(0, Math.floor(balance)) : 0;
    const capacityRemaining = Math.max(0, cargo.capacity - cargo.amount);
    const amount = Math.min(available, capacityRemaining);
    if (amount <= 0) {
        return;
    }

    settlement.storage = { ...settlement.storage, [cargo.resourceType]: balance - amount };
    settlement.updatedAtMs = nowMs;
    writeTruckCargo(truck, {
        ...cargo,
        amount: cargo.amount + amount,
        loadedAtMs: nowMs,
        sourceSettlementId: settlement.id,
    }, {
        action: 'loaded',
        nowMs,
        settlementId: settlement.id,
    });
    pushSupplyLogisticsEvent(sandbox, {
        type: 'supply_truck_loaded',
        ammunitionAmount: amount,
        settlement,
        truck,
        nowMs,
    });
}

function getTruckCargo(entity = {}) {
    const source = entity.metadata?.supplyCargo;
    const capacity = Number.isFinite(Number(source?.capacity))
        ? Math.max(0, Math.floor(Number(source.capacity)))
        : SUPPLY_TRUCK_AMMUNITION_CAPACITY;
    const amount = Number.isFinite(Number(source?.amount))
        ? Math.max(0, Math.min(capacity, Math.floor(Number(source.amount))))
        : 0;

    return {
        amount,
        capacity,
        loadedAtMs: Number.isFinite(source?.loadedAtMs) ? source.loadedAtMs : null,
        resourceType: source?.resourceType ?? (amount === 0 ? RESOURCE_TYPES.MISSILE_AMMUNITION : null),
        sourceSettlementId: source?.sourceSettlementId ?? null,
        unloadedAtMs: Number.isFinite(source?.unloadedAtMs) ? source.unloadedAtMs : null,
    };
}

function writeTruckCargo(truck, cargo, metadata = {}) {
    truck.metadata = {
        ...(truck.metadata || {}),
        lastSupplyAction: metadata.action,
        lastSupplyActionAtMs: metadata.nowMs,
        lastSupplySettlementId: metadata.settlementId,
        supplyCargo: {
            amount: cargo.amount,
            capacity: cargo.capacity,
            loadedAtMs: cargo.loadedAtMs ?? null,
            resourceType: cargo.resourceType,
            sourceSettlementId: cargo.sourceSettlementId ?? null,
            unloadedAtMs: cargo.unloadedAtMs ?? null,
        },
    };
}

function getInterceptorAmmo(entity = {}) {
    const value = Number(entity.metadata?.interceptorAmmo);
    return Number.isFinite(value)
        ? Math.max(0, Math.floor(value))
        : STRATEGIC_INTERCEPTOR_DEFAULT_AMMO;
}

function isInterceptorCooldownReady(entity = {}, nowMs = 0) {
    const cooldownUntilMs = Number(entity.metadata?.interceptorCooldownUntilMs);
    return !Number.isFinite(cooldownUntilMs) || cooldownUntilMs <= nowMs;
}

function pushSupplyLogisticsEvent(sandbox, payload) {
    sandbox.supplyLogistics.recent = [
        createSupplyLogisticsEvent(payload),
        ...(sandbox.supplyLogistics.recent ?? []),
    ];
}

function createSupplyLogisticsEvent({ type, ammunitionAmount, resuppliedEntityIds = [], settlement, truck, nowMs }) {
    return {
        id: `supply:${type}:${truck.id}:${settlement.id}:${Math.round(nowMs)}`,
        type,
        ammunitionAmount,
        resourceType: RESOURCE_TYPES.MISSILE_AMMUNITION,
        factionId: settlement.factionId,
        resuppliedEntityIds,
        settlementId: settlement.id,
        territoryId: settlement.territoryId,
        truckId: truck.id,
        occurredAtMs: nowMs,
        message: `${truck.id} ${type} ${ammunitionAmount} ${RESOURCE_TYPES.MISSILE_AMMUNITION} at ${settlement.id}.`,
    };
}

function trimSupplyLogisticsEvents(root) {
    root.recent = (root.recent ?? []).slice(0, SUPPLY_LOGISTICS_EVENT_LIMIT);
}
