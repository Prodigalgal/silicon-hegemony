import assert from 'node:assert/strict';
import test from 'node:test';
import { RealtimeSimulationEngine } from '../../src/engine/RealtimeSimulationEngine.js';
import { ACTION_TYPES } from '../../src/game/constants.js';
import { ERA_IDS } from '../../src/game/eraCatalog.js';
import { AMMUNITION_RESOURCE_TYPES, RESOURCE_TYPES as R } from '../../src/game/economyResourceCatalog.js';
import { metresToWorld } from '../../src/game/physicalScale.js';
import { getSiteFootprint, getSiteFootprintWorkPoint } from '../../src/game/sovereignty/worldSiteGeometry.js';
import { buildProceduralCampaignGameState } from '../../src/game/campaignMap/campaignGameInitializer.js';
import { BATTLEFIELD_ROLES } from '../../src/game/battlefield/battlefieldCatalog.js';
import { disposeBattlefieldSimulation, getBattlefieldSimulation } from '../../src/game/battlefield/battlefieldRegistry.js';
import { applyConvoyCombatDamage } from '../../src/game/battlefield/logistics/convoyDamage.js';
import { WORK_MATERIAL_UNITS } from '../../src/game/battlefield/society/workMaterialLedger.js';
import { queueTransportVehicleBuild } from '../../src/game/battlefield/transportFleet.js';
import { getVehicleFuelCapacity } from '../../src/game/battlefield/logistics/unitFieldSupplies.js';
import { dispatchSettlementSupplyOrder } from '../../src/game/battlefield/logistics/settlementSupplyOrders.js';
import { constructWorldSiteAtPoint, damageWorldSite } from '../../src/game/sovereignty/worldSites.js';
import { buildMcpFactionSnapshot, executeMcpBridgeCommand } from '../../src/services/mcpFactionBridge.js';
import { buildOnlineGameState } from '../../src/services/client/online/onlineGameSync.js';
import { buildSavePayload } from '../../src/services/saveGameStorage.js';
import gameReducer, { gameLoadedFromSave, remoteStateSynced, setPaused } from '../../src/store/gameSlice.js';
import { cutLandRoute } from '../helpers/sandboxRoadCut.js';

const FACTION = 'faction_1';
const ORIGIN = 'sector_001';
const DESTINATION = 'sector_002';
const ISOLATED_CITY = 'sector_010';
const RETIRED_POOLS = ['ammunition', 'early_ammunition'];
const NO_AMMUNITION_CHANGE = Object.fromEntries(AMMUNITION_RESOURCE_TYPES.map(resource => [resource, 0]));
// This fixed modern map seed stocks all seven items. They share the original
// 20-unit mixed-road allowance, but remain separate cargo and ledger entries.
const MIXED_ROAD_CARGO = {
    food: 16,
    fuel: 18,
    [R.BULLET_AMMUNITION]: 4,
    [R.SHELL_AMMUNITION]: 4,
    [R.MISSILE_AMMUNITION]: 4,
    [R.ARROW_AMMUNITION]: 2,
    [R.JAVELIN_AMMUNITION]: 1,
    [R.STONE_AMMUNITION]: 2,
    [R.PELLET_AMMUNITION]: 3,
};

function createGame(t, sessionId = null) {
    const engine = new RealtimeSimulationEngine();
    const raw = buildProceduralCampaignGameState([
        { name: 'Blue', isHuman: true },
        { name: 'Red', isHuman: false },
    ], {
        pixelSandbox: true,
        startingEra: ERA_IDS.MODERN,
        frontierFounding: false,
        regionCount: 48,
        archetype: 'coastal_rim',
        mapSeed: 'LEGACY-ROTATION-AUDIT',
    });
    if (sessionId) raw.battlefieldSessionId = sessionId;
    const state = engine.initializeState(raw);
    const sim = getBattlefieldSimulation(state.battlefieldSessionId);
    t.after(() => disposeBattlefieldSimulation(state.battlefieldSessionId));
    return { engine, state, sim };
}

function stock(state, territoryId) {
    return state.totalWarSandbox.settlements.byId[`settlement:${territoryId}`].storage;
}

function buildVehicle(sim, state, mode, count = 1) {
    const res = queueTransportVehicleBuild(sim, state, FACTION, mode, { count, immediate: true, chargeCost: false });
    assert.equal(res.ok, true, res.error);
}

function buildReceivingDepot(state, city) {
    const result = constructWorldSiteAtPoint(state, {
        factionId: FACTION, kind: 'supply_depot', planeX: city.planeX + 0.005, planeY: city.planeY + 0.011,
        chargeCost: false, immediateOperational: true,
    });
    assert.equal(result.ok, true, result.error);
    assert.equal(result.site.regionId, city.regionId);
    return result.site;
}

function isolateSupplyLedger(state, sim) {
    state.realtime.lastEconomyTickMs = 600_000;
    sim._lastSocietyConvertSec = 600;
    sim._civilianBirthAccumByFaction[FACTION] = -60;
    for (let i = 0; i < sim.capacity; i += 1) {
        if (sim.alive[i] && ([BATTLEFIELD_ROLES.WORKER, BATTLEFIELD_ROLES.PIONEER, BATTLEFIELD_ROLES.CIVILIAN].includes(sim.role[i])
            || getVehicleFuelCapacity(sim.role[i], sim.unitEra[i]))) {
            sim.killUnit(i, -1);
        }
    }
}

function reportShipment(sim, convoy) {
    return sim.settlementShipmentHistory[FACTION]?.find((row) => row.convoyId === convoy.id);
}

function assertStockChange(before, after, territoryId, changes, { minimum = false } = {}) {
    const economyRan = before.totalWarSandbox.economy.lastTickAtMs !== after.totalWarSandbox.economy.lastTickAtMs;
    const economyResult = after.totalWarSandbox.economy.bySettlementId[`settlement:${territoryId}`];
    const baseline = (economyRan && economyResult?.stockpileAfter) || stock(before, territoryId);
    const balance = stock(after, territoryId);
    for (const retired of RETIRED_POOLS) {
        assert.equal(Object.hasOwn(baseline, retired), false, `retired cargo bin ${retired} present before transfer`);
        assert.equal(Object.hasOwn(balance, retired), false, `retired cargo bin ${retired} present after transfer`);
    }
    for (const [resource, amount] of Object.entries(changes)) {
        assert.ok(Number.isFinite(baseline[resource]) && Number.isFinite(balance[resource]),
            `expected finite ${resource} stock both before and after transfer`);
        const difference = balance[resource] - baseline[resource];
        assert.ok(minimum ? difference >= amount - 1e-6 : Math.abs(difference - amount) < 1e-6,
            `${resource} moved ${difference}, expected ${minimum ? 'at least ' : ''}${amount}`);
    }
}

test('单资源运单只预留指定库存，未知和退役资源都不出库', (t) => {
    const { engine, state, sim } = createGame(t);
    buildVehicle(sim, state, 'road');
    stock(state, ORIGIN).ore = 100;
    stock(state, DESTINATION).ore = 0;
    const order = {
        type: ACTION_TYPES.SANDBOX_DISPATCH_LOGISTICS,
        originTerritory: ORIGIN, targetTerritory: DESTINATION, mode: 'road',
    };
    const invalidResources = ['unknown', ...RETIRED_POOLS];
    for (const resource of invalidResources) {
        const rejected = engine.submitPlayerOperations(state, FACTION, [{ ...order, resource }]);
        assert.equal(rejected.playerOperationFeedback.accepted, 0, resource);
        assert.equal(sim.convoys.length, 0);
        assert.deepEqual(stock(rejected, ORIGIN), stock(state, ORIGIN));
        assert.deepEqual(stock(rejected, DESTINATION), stock(state, DESTINATION));
    }

    const engineDry = structuredClone(state);
    stock(engineDry, ORIGIN).fuel = 0;
    const dryStock = { ...stock(engineDry, ORIGIN) };
    const refused = dispatchSettlementSupplyOrder(sim, engineDry, FACTION, { ...order, resource: 'ore', amount: 11 });
    assert.equal(refused.ok, false);
    assert.equal(refused.reason, 'waiting_civic_transport_fuel');
    assert.deepEqual(stock(engineDry, ORIGIN), dryStock);
    assert.equal(sim.convoys.length, 0);

    const accepted = structuredClone(state);
    for (const resource of invalidResources) {
        assert.equal(dispatchSettlementSupplyOrder(sim, accepted, FACTION, { ...order, resource }).ok, false, resource);
    }
    assert.deepEqual(stock(accepted, ORIGIN), stock(state, ORIGIN));
    assert.deepEqual(stock(accepted, DESTINATION), stock(state, DESTINATION));
    assert.equal(sim.convoys.length, 0);
    const result = dispatchSettlementSupplyOrder(sim, accepted, FACTION, { ...order, resource: 'ore', amount: 11 });
    assert.ok(result.ok, result.error);
    assert.deepEqual(result.convoy.shipment.cargo, { ore: 11 });
    assert.equal(result.convoy.shipment.departureFuel, 1);
    assertStockChange(state, accepted, ORIGIN, { ore: -11, industrial_materials: 0, food: 0, fuel: -1, ...NO_AMMUNITION_CHANGE });
    assert.equal(stock(accepted, DESTINATION).ore, 0);
    assert.equal(stock(accepted, DESTINATION).fuel, stock(state, DESTINATION).fuel);
});

test('旧地块补给指令退役，已派出的实体车队在房主接管和冷读档后只到货一次', (t) => {
    const { engine, state, sim } = createGame(t);
    isolateSupplyLedger(state, sim);
    buildVehicle(sim, state, 'road');
    const tileId = (territoryId) => state.campaignMap.regionsById[territoryId].hubTileId;
    const rejected = engine.submitPlayerOperations(state, FACTION, [{
        type: ACTION_TYPES.DISPATCH_RAIL_SUPPLY,
        origin_tile_id: tileId(ORIGIN),
        target_tile_id: tileId(DESTINATION),
        transport_mode: 'road',
    }]);
    assert.equal(rejected.playerOperationFeedback.accepted, 0);
    assert.equal(sim.convoys.length, 0);
    const dispatched = structuredClone(rejected);
    const result = dispatchSettlementSupplyOrder(sim, dispatched, FACTION, {
        originTileId: tileId(ORIGIN), targetTileId: tileId(DESTINATION), transportMode: 'road',
    });
    assert.ok(result.ok, result.error);
    assert.equal(dispatched.tacticalTiles.railTrains.length, 0);
    const convoy = sim.convoys.find((c) => c.shipment);
    assert.ok(convoy);
    assert.equal(convoy.shipment.originTerritory, ORIGIN);
    assert.equal(convoy.shipment.targetTerritory, DESTINATION);
    assert.deepEqual(convoy.shipment.cargo, MIXED_ROAD_CARGO);
    const debits = Object.fromEntries(Object.entries(MIXED_ROAD_CARGO).map(([resource, amount]) => [resource, -amount]));
    assertStockChange(state, dispatched, ORIGIN, debits);
    assert.deepEqual(stock(dispatched, DESTINATION), stock(state, DESTINATION));
    assert.equal(rejected.totalWarSandbox.render.settlementRevision, state.totalWarSandbox.render.settlementRevision);

    const midTrip = engine.advanceSimulation(dispatched, 1000);
    const online = JSON.parse(JSON.stringify(buildOnlineGameState(midTrip)));
    disposeBattlefieldSimulation(midTrip.battlefieldSessionId);
    const host = gameReducer(undefined, remoteStateSynced({ game: online, authoritative: true })).game;
    assert.deepEqual(getBattlefieldSimulation(host.battlefieldSessionId).convoys[0].shipment, convoy.shipment);
    const save = JSON.parse(JSON.stringify(buildSavePayload({ state: { game: { game: host } } })));
    disposeBattlefieldSimulation(host.battlefieldSessionId);
    const loaded = gameReducer(undefined, gameLoadedFromSave(save));
    let current = gameReducer(loaded, setPaused(false)).game;
    t.after(() => disposeBattlefieldSimulation(current.battlefieldSessionId));
    const restored = getBattlefieldSimulation(current.battlefieldSessionId);
    const shipment = restored.convoys.find((c) => c.id === convoy.id);
    assert.deepEqual(shipment.shipment, convoy.shipment);
    assert.deepEqual(stock(current, ORIGIN), stock(midTrip, ORIGIN));

    // Both terminals now wait for the full physical handoff before dispatch/settlement.
    for (let i = 0; i < 420 && !shipment.payloadDelivered; i += 1) {
        const before = current;
        current = engine.advanceSimulation(current, 250);
        if (shipment.payloadDelivered) assertStockChange(before, current, DESTINATION, shipment.shipment.cargo);
    }
    assert.equal(shipment.payloadDelivered, true);
    for (let i = 0; i < 8; i += 1) {
        const before = current;
        current = engine.advanceSimulation(current, 250);
        assertStockChange(before, current, DESTINATION, { food: 0, fuel: 0, ...NO_AMMUNITION_CHANGE });
    }
});

test('主机在搬运工抱箱时存档，恢复同一工人和运单并只交付一次', (t) => {
    const { engine, state, sim } = createGame(t);
    isolateSupplyLedger(state, sim);
    buildVehicle(sim, state, 'road');
    const dispatched = dispatchSettlementSupplyOrder(sim, state, FACTION, {
        originTerritory: ORIGIN, targetTerritory: DESTINATION, transportMode: 'road',
    });
    assert.equal(dispatched.ok, true, dispatched.error);
    const { convoy } = dispatched;
    let current = state;
    for (let step = 0; step < 180 && convoy.cargoHandling?.phase !== 'carryCargo'; step += 1) {
        current = engine.advanceSimulation(current, 250);
    }
    assert.equal(convoy.status, 'loading');
    assert.equal(convoy.cargoHandling.phase, 'carryCargo');
    const savedHand = sim.cargoHandlersBySite.get(convoy.shipment.originSiteId);
    assert.equal(sim.unitUid[savedHand.index], savedHand.uid);
    assert.ok(sim.carryKind[savedHand.index] > 0);
    assert.equal(reportShipment(sim, convoy), undefined);

    const save = JSON.parse(JSON.stringify(buildSavePayload({ state: { game: { game: current } } })));
    disposeBattlefieldSimulation(current.battlefieldSessionId);
    current = gameReducer(gameReducer(undefined, gameLoadedFromSave(save)), setPaused(false)).game;
    const resumed = getBattlefieldSimulation(current.battlefieldSessionId);
    t.after(() => disposeBattlefieldSimulation(current.battlefieldSessionId));
    const inProgress = resumed.convoys.find((entry) => entry.id === convoy.id);
    assert.deepEqual(inProgress.cargoHandling, convoy.cargoHandling);
    assert.equal(resumed.cargoHandlingByUnit.get(savedHand.index), inProgress.cargoHandling);
    assert.equal(resumed.unitUid[savedHand.index], savedHand.uid);
    for (let step = 0; step < 360 && !reportShipment(resumed, inProgress); step += 1) {
        current = engine.advanceSimulation(current, 250);
    }
    assert.equal(reportShipment(resumed, inProgress)?.status, 'delivered');
    assert.deepEqual(reportShipment(resumed, inProgress).deliveredCargo, convoy.shipment.cargo);
    for (let step = 0; step < 8; step += 1) current = engine.advanceSimulation(current, 250);
    assert.equal(resumed.settlementShipmentHistory[FACTION].filter((entry) => entry.convoyId === convoy.id).length, 1);
});

test('本地调度识别缺粮，保护出发仓余量并用实体车队补货', (t) => {
    // The battlefield seed also uses the session id, which affects which porters arrive first.
    const { engine, state, sim } = createGame(t, 'bf_local_supply_orders');
    stock(state, DESTINATION).food = 0;
    buildVehicle(sim, state, 'road');
    let current = state;
    let shipment;
    // The truck makes two trips through the settlement and a crew carries the load.
    for (let i = 0; i < 500 && !shipment?.payloadDelivered; i += 1) {
        const before = current;
        current = engine.advanceSimulation(current, 250);
        shipment ??= sim.convoys.find((c) => c.shipment?.targetTerritory === DESTINATION);
        if (i === 459 && !shipment?.payloadDelivered) assert.equal(shipment?.status, 'unloading');
        if (shipment?.payloadDelivered) assertStockChange(before, current, DESTINATION, shipment.shipment.cargo);
        const enroute = sim.convoys.filter((c) => c.shipment?.targetTerritory === DESTINATION && !c.payloadDelivered);
        assert.ok(enroute.length <= 1);
    }
    assert.equal(shipment?.payloadDelivered, true);
    // This city's forecast requests its 12-unit minimum rather than a fixed truck load.
    assert.deepEqual(shipment.shipment.cargo, { food: 12 });
    const receipts = sim.settlementShipmentHistory[FACTION].filter(row => row.convoyId === shipment.id);
    assert.equal(receipts.length, 1);
    assert.equal(receipts[0].status, 'delivered');
    assert.equal(receipts[0].targetTerritory, DESTINATION);
    assert.deepEqual(receipts[0].deliveredCargo, { food: 12 });
    assert.deepEqual(receipts[0].returnedCargo, {});
    assert.deepEqual(receipts[0].lostCargo, {});
    assert.ok(stock(current, shipment.shipment.originTerritory).food >= 24);
    assert.ok(stock(current, DESTINATION).food >= 12);
    assert.equal(current.tacticalTiles.railTrains.length, 0);
});

test('沙盒刷地挡住旧路线时，载货车绕行并保留原运单交付', (t) => {
    const { engine, state, sim } = createGame(t);
    isolateSupplyLedger(state, sim);
    buildVehicle(sim, state, 'road');
    const order = { originTerritory: ORIGIN, targetTerritory: DESTINATION, transportMode: 'road' };
    const dispatch = dispatchSettlementSupplyOrder(sim, state, FACTION, order);
    assert.equal(dispatch.ok, true, dispatch.error);
    const convoy = dispatch.convoy;
    let current = state;
    for (let i = 0; i < 170 && convoy.status !== 'enroute'; i += 1) {
        current = engine.advanceSimulation(current, 250);
    }
    assert.equal(convoy.status, 'enroute');
    const terrainRevision = current.campaignMap.sandboxTerrainRevision ?? 0;
    current = engine.applySandboxInjection(current, {
        kind: 'world_edit', action: 'paint_terrain', terrainKind: 'mountain',
        planeX: 0.44, planeY: 0.14265, radius: 2.3,
    });
    assert.equal(current.campaignMap.sandboxTerrainRevision, terrainRevision + 1);
    let outcome;
    for (let i = 0; i < 360 && !outcome; i += 1) {
        const before = current;
        current = engine.advanceSimulation(current, 250);
        outcome = reportShipment(sim, convoy);
        if (outcome) assertStockChange(before, current, DESTINATION, convoy.shipment.cargo);
    }
    assert.equal(convoy.shipmentReplans, 1);
    assert.equal(outcome?.status, 'delivered');
    assert.equal(outcome.convoyId, convoy.id);
    assert.deepEqual(outcome.lostCargo, {});
});

test('本地缺粮城市在断路后重新选仓，原车队安全返仓且补派车队完成入库', (t) => {
    const { engine, state, sim } = createGame(t);
    isolateSupplyLedger(state, sim);
    const target = 'sector_010';
    stock(state, target).food = 0;
    buildVehicle(sim, state, 'road', 3);
    let current = state;
    let interrupted;
    for (let i = 0; i < 160 && interrupted?.status !== 'enroute'; i += 1) {
        current = engine.advanceSimulation(current, 250);
        interrupted ??= sim.convoys.find((c) => c.shipment?.targetTerritory === target);
    }
    assert.equal(interrupted?.status, 'enroute');
    assert.equal(interrupted.shipment.originTerritory, DESTINATION);
    const emergencyLoad = { food: 12 };
    assert.deepEqual(interrupted.shipment.cargo, emergencyLoad);
    current = cutLandRoute(current, 0.497);
    let delivered;
    let returned;
    for (let i = 0; i < 420 && !(delivered && returned); i += 1) {
        const before = current;
        current = engine.advanceSimulation(current, 250);
        const nextReturn = reportShipment(sim, interrupted);
        if (nextReturn && !returned) {
            returned = nextReturn;
            assertStockChange(before, current, returned.returnTerritory, emergencyLoad, { minimum: true });
        }
        if (!delivered) {
            delivered = sim.settlementShipmentHistory[FACTION]?.find((row) => (
                row.targetTerritory === target && row.status === 'delivered'
            ));
            if (delivered) assertStockChange(before, current, target, emergencyLoad, { minimum: true });
        }
        assert.ok(sim.convoys.filter((convoy) => (
            convoy.shipment?.targetTerritory === target && !convoy.shipmentRecovery && !convoy.payloadDelivered
        )).length <= 1);
    }
    assert.equal(returned?.status, 'returned');
    assert.equal(returned.reason, 'route_blocked');
    assert.deepEqual(returned.returnedCargo, emergencyLoad);
    assert.deepEqual(returned.lostCargo, {});
    assert.ok(delivered);
    assert.deepEqual(delivered.deliveredCargo, emergencyLoad);
    assert.notEqual(delivered.originTerritory, returned.originTerritory);
    assert.ok(stock(current, target).food >= emergencyLoad.food);
    assert.equal(current.tacticalTiles.railTrains.length, 0);
});

test('载粮车在收货城毁后改投同城仓库，冷读档后只在新仓实际卸一次货', (t) => {
    const { engine, state, sim } = createGame(t);
    const hub = state.worldSites.byId[`site:city:${ISOLATED_CITY}`];
    const depot = buildReceivingDepot(state, hub);
    buildVehicle(sim, state, 'road');
    const order = dispatchSettlementSupplyOrder(sim, state, FACTION, {
        originTerritory: DESTINATION, targetTerritory: ISOLATED_CITY, transportMode: 'road', foodOnly: true,
    });
    assert.equal(order.ok, true, order.error);
    const { convoy } = order;
    assert.equal(convoy.targetSiteId, hub.id);
    let current = state;
    for (let i = 0; i < 220 && !(convoy.status === 'enroute' && convoy.x < 0.49); i += 1) {
        current = engine.advanceSimulation(current, 250);
    }
    assert.equal(convoy.status, 'enroute');
    assert.ok(convoy.x < 0.49);

    current = cutLandRoute(current, 0.497);
    assert.equal(damageWorldSite(current, hub.id, 100_000).destroyed, true);
    current = engine.advanceSimulation(current, 250);
    const receivingSiteId = convoy.targetSiteId;
    assert.notEqual(receivingSiteId, hub.id);
    assert.equal(current.worldSites.byId[receivingSiteId]?.regionId, depot.regionId);
    assert.equal(current.worldSites.byId[receivingSiteId]?.status, 'operational');
    assert.equal(convoy.shipmentRecovery, undefined);
    assert.equal(convoy.shipmentReplans, 1);
    assert.equal(reportShipment(sim, convoy), undefined);

    const save = JSON.parse(JSON.stringify(buildSavePayload({ state: { game: { game: current } } })));
    disposeBattlefieldSimulation(current.battlefieldSessionId);
    const loaded = gameReducer(undefined, gameLoadedFromSave(save));
    current = gameReducer(loaded, setPaused(false)).game;
    const restored = getBattlefieldSimulation(current.battlefieldSessionId);
    t.after(() => disposeBattlefieldSimulation(current.battlefieldSessionId));
    assert.equal(restored.convoys.find((row) => row.id === convoy.id)?.targetSiteId, receivingSiteId);
    let delivered;
    for (let i = 0; i < 480 && !delivered; i += 1) {
        const before = current;
        current = engine.advanceSimulation(current, 250);
        delivered = reportShipment(restored, convoy);
        if (delivered) assertStockChange(before, current, ISOLATED_CITY, { food: 16 }, { minimum: true });
    }
    const pending = restored.convoys.find((row) => row.id === convoy.id);
    assert.equal(delivered?.status, 'delivered', `replanned shipment status: ${pending?.status ?? 'missing'}`);
    assert.equal(delivered.arrivalSiteId, receivingSiteId);
    assert.deepEqual(delivered.deliveredCargo, { food: 16 });
    assert.deepEqual(delivered.lostCargo, {});
    for (let i = 0; i < 12; i += 1) current = engine.advanceSimulation(current, 250);
    assert.equal(restored.settlementShipmentHistory[FACTION].filter((row) => row.convoyId === convoy.id).length, 1);
});

for (const withGoal of [false, true]) test(`城市断粮、主仓损毁、路基中断和工人损失后自主复工 ${withGoal ? '单一恢复目标' : '基础调度'}`, (t) => {
    const { engine, state, sim } = createGame(t);
    const target = ISOLATED_CITY;
    const alternateOrigin = 'sector_009';
    const hub = state.worldSites.byId[`site:city:${target}`];
    const work = constructWorldSiteAtPoint(state, {
        factionId: FACTION, kind: 'barracks', planeX: hub.planeX - 0.012, planeY: hub.planeY - 0.012,
    });
    assert.equal(work.ok, true, work.error);
    assert.equal(work.site.regionId, target);
    const depot = Object.values(state.worldSites.byId).find((site) => (
        site.kind === 'supply_depot' && site.regionId === target && site.ownerFactionId === FACTION
    ));
    assert.ok(depot);
    // Isolate the supply ledger from ambient production, harvest and workforce growth.
    isolateSupplyLedger(state, sim);
    sim._lastAutoLogisticsSec = 600;
    const ownSettlements = state.totalWarSandbox.settlements.byFactionId[FACTION];
    const sumStock = (current, resource) => ownSettlements.reduce((total, id) => (
        total + current.totalWarSandbox.settlements.byId[id].storage[resource]
    ), 0);
    for (const id of ownSettlements) {
        const settlement = state.totalWarSandbox.settlements.byId[id];
        settlement.storage.industrial_materials = settlement.territoryId === alternateOrigin ? 100 : 0;
    }
    stock(state, target).industrial_materials = WORK_MATERIAL_UNITS;
    stock(state, target).food = 0;
    const initialFood = sumStock(state, 'food');
    const initialMaterials = sumStock(state, 'industrial_materials');
    const foodOutageAtMs = state.simulationTimeMs;
    buildVehicle(sim, state, 'road', 3);

    let current = state;
    let goal;
    if (withGoal) {
        current = engine.submitPlayerOperations(current, FACTION, [{
            type: ACTION_TYPES.SANDBOX_AUTONOMY_GOAL, kind: 'restore_settlement', territoryId: target,
            foodTarget: 16, priority: 3, cargoBudget: 80,
        }]);
        assert.equal(current.playerOperationFeedback.accepted, 1, current.playerOperationFeedback.rejectedReasons.join(', '));
        goal = [...sim.autonomyGoals.values()][0];
        assert.equal(goal.siteId, work.site.id);
    }
    let interrupted;
    for (let i = 0; i < 140 && !(interrupted?.status === 'pickup' && interrupted.x > 0.47); i += 1) {
        current = engine.advanceSimulation(current, 250);
        interrupted ??= sim.convoys.find(({ shipment }) => shipment?.targetTerritory === target && shipment.cargo.food);
    }
    assert.equal(interrupted?.status, 'pickup');
    assert.ok(interrupted.x > 0.47);
    assert.equal(interrupted.shipment.originTerritory, DESTINATION);
    assert.equal(interrupted.targetSiteId, hub.id);
    const loadingWarehouse = Object.values(current.worldSites.byId)
        .find((site) => site.kind === 'material_warehouse' && site.regionId === target && site.ownerFactionId === FACTION);
    assert.ok(loadingWarehouse);
    const footprint = getSiteFootprint(loadingWarehouse, { campaignMap: current.campaignMap });
    const [x, y] = getSiteFootprintWorkPoint(footprint, 0, metresToWorld(0.6));
    const worker = sim.spawnUnit({
        factionId: FACTION, role: BATTLEFIELD_ROLES.WORKER, x, y,
        exactPosition: true, campaignMap: current.campaignMap,
    });
    assert.ok(worker >= 0);
    for (let i = 0; i < 80 && sim.workMaterialOrdersByUnit.get(worker)?.stage !== 'loaded'; i += 1) {
        current = engine.advanceSimulation(current, 250);
    }
    const lostOrder = sim.workMaterialOrdersByUnit.get(worker);
    assert.equal(lostOrder?.stage, 'loaded');
    assert.equal(lostOrder.targetSiteId, work.site.id);
    assert.equal(stock(current, target).industrial_materials, 0);
    sim.killUnit(worker, -1);
    for (let i = 0; i < 140 && interrupted.status !== 'enroute'; i += 1) {
        current = engine.advanceSimulation(current, 250);
    }
    assert.equal(interrupted.status, 'enroute');
    assert.ok(interrupted.x > 0.485, `Truck reached the destination side early at x=${interrupted.x}`);

    const failedAtMs = current.simulationTimeMs;
    const progress = current.worldSites.byId[work.site.id].buildProgress;
    current = cutLandRoute(current, 0.474);
    assert.equal(damageWorldSite(current, hub.id, 100_000).destroyed, true);
    current = engine.advanceSimulation(current, 250);
    assert.notEqual(sim.workMaterialOrdersByUnit.get(worker)?.id, lostOrder.id);
    assert.equal(stock(current, target).industrial_materials, 0);
    const replacement = sim.spawnUnit({
        factionId: FACTION, role: BATTLEFIELD_ROLES.WORKER, x: work.site.planeX + 0.006, y: work.site.planeY,
        campaignMap: current.campaignMap,
    });
    assert.ok(replacement >= 0);

    let foodDelivery;
    let materialDelivery;
    let resumeAtMs;
    for (let i = 0; i < 1600 && current.worldSites.byId[work.site.id].status !== 'operational'; i += 1) {
        current = engine.advanceSimulation(current, 250);
        const history = sim.settlementShipmentHistory[FACTION] ?? [];
        foodDelivery ??= history.find((row) => row.targetTerritory === target && row.deliveredCargo.food);
        materialDelivery ??= history.find((row) => row.targetTerritory === target && row.deliveredCargo.industrial_materials);
        const site = current.worldSites.byId[work.site.id];
        if (!foodDelivery) assert.equal(stock(current, target).food, 0);
        if (!materialDelivery) assert.equal(site.buildProgress, progress);
        if (site.buildProgress > progress) resumeAtMs ??= current.simulationTimeMs;
        const inbound = sim.convoys.filter((row) => (
            row.shipment?.targetTerritory === target && !row.shipmentRecovery && !row.payloadDelivered
        ));
        for (const resource of ['food', 'industrial_materials']) {
            assert.ok(inbound.filter((row) => row.shipment.cargo[resource]).length <= 1);
        }
    }

    const returned = reportShipment(sim, interrupted);
    assert.equal(returned?.status, 'returned');
    assert.deepEqual(returned.returnedCargo, { food: goal ? 16 : 12 });
    assert.deepEqual(returned.lostCargo, {});
    assert.notEqual(foodDelivery?.convoyId, interrupted.id);
    assert.notEqual(foodDelivery?.originTerritory, DESTINATION);
    assert.equal(foodDelivery?.arrivalSiteId, depot.id);
    assert.equal(materialDelivery?.originTerritory, alternateOrigin);
    assert.equal(materialDelivery?.arrivalSiteId, depot.id);
    if (goal) {
        assert.equal(foodDelivery.goalId, goal.id);
        assert.equal(materialDelivery.goalId, goal.id);
        assert.ok(goal.cargoUsed <= goal.cargoBudget);
    }
    const history = sim.settlementShipmentHistory[FACTION];
    assert.equal(new Set(history.map((row) => row.convoyId)).size, history.length);
    const completed = current.worldSites.byId[work.site.id];
    assert.equal(completed.status, 'operational', JSON.stringify({
        progress: completed.buildProgress,
        delivered: completed.materialsDelivered,
        required: completed.materialsRequired,
        yardStock: stock(current, target).industrial_materials,
        shipments: history.filter((row) => row.targetTerritory === target).map((row) => row.deliveredCargo),
        pending: [...sim.workMaterialOrdersByUnit.values()].filter((order) => order.targetSiteId === work.site.id),
        siteNeeds: [...sim.onSiteMaterialNeeds.values()].filter((need) => need.territoryId === target),
    }));
    assert.equal(completed.materialsStockUsed, WORK_MATERIAL_UNITS * work.site.materialsRequired);
    assert.equal(history.filter(row => row.targetTerritory === target)
        .reduce((total, row) => total + (row.deliveredCargo.industrial_materials ?? 0), 0),
    WORK_MATERIAL_UNITS * work.site.materialsRequired);
    assert.equal(sumStock(current, 'food'), initialFood);
    const otherReservedMaterials = [...sim.workMaterialOrdersByUnit.values()]
        .filter((order) => order.factionId === FACTION && ['reserved', 'loaded', 'returning'].includes(order.stage))
        .reduce((total, order) => total + order.amount, 0);
    assert.equal(sumStock(current, 'industrial_materials') + completed.materialsStockUsed + otherReservedMaterials,
        initialMaterials - lostOrder.amount);
    assert.ok(resumeAtMs >= materialDelivery.settledAtMs);
    if (goal) {
        current = engine.advanceSimulation(current, 500);
        assert.equal(goal.status, 'completed');
        assert.equal(goal.reason, 'settlement_restored');
        assert.equal(buildMcpFactionSnapshot(current, FACTION).board.pixelSandbox.goals[0].id, goal.id);
        assert.equal(buildMcpFactionSnapshot(current, 'faction_2').board.pixelSandbox.goals.length, 0);
    }
    t.diagnostic(`缺粮 ${foodDelivery.settledAtMs - foodOutageAtMs} ms，事故至复工 ${resumeAtMs - failedAtMs} ms，人工补令 0 次`);
});

test('收货点损毁且原仓隔绝时，载货车驶向可达仓库并在读档后入库', (t) => {
    const { engine, state, sim } = createGame(t);
    isolateSupplyLedger(state, sim);
    buildVehicle(sim, state, 'road');
    const result = dispatchSettlementSupplyOrder(sim, state, FACTION, {
        originTerritory: ORIGIN, targetTerritory: DESTINATION, transportMode: 'road',
    });
    assert.equal(result.ok, true, result.error);
    const { convoy } = result;
    let current = state;
    for (let i = 0; i < 240 && !(convoy.status === 'enroute' && convoy.x >= 0.45); i += 1) {
        current = engine.advanceSimulation(current, 250);
    }
    assert.ok(convoy.x >= 0.45);
    assert.equal(convoy.status, 'enroute');
    current = cutLandRoute(current, 0.42);
    assert.equal(damageWorldSite(current, convoy.targetSiteId, 100000, { attackerFactionId: 'faction_2' }).destroyed, true);
    current = engine.advanceSimulation(current, 250);
    assert.ok(convoy.shipmentRecovery?.siteId);
    assert.equal(reportShipment(sim, convoy), undefined);

    const save = JSON.parse(JSON.stringify(buildSavePayload({ state: { game: { game: current } } })));
    disposeBattlefieldSimulation(current.battlefieldSessionId);
    const loaded = gameReducer(undefined, gameLoadedFromSave(save));
    current = gameReducer(loaded, setPaused(false)).game;
    t.after(() => disposeBattlefieldSimulation(current.battlefieldSessionId));
    const restored = getBattlefieldSimulation(current.battlefieldSessionId);
    const resumed = restored.convoys.find((entry) => entry.id === convoy.id);
    assert.deepEqual(resumed.shipmentRecovery, convoy.shipmentRecovery);
    let outcome;
    for (let i = 0; i < 220 && !outcome; i += 1) {
        const before = current;
        current = engine.advanceSimulation(current, 250);
        outcome = reportShipment(restored, resumed);
        if (outcome) assertStockChange(before, current, outcome.returnTerritory, resumed.shipment.cargo);
    }
    assert.equal(outcome?.status, 'returned');
    assert.equal(outcome.returnTerritory, 'sector_010');
    assert.equal(outcome.reason, 'destination_unavailable');
    assert.deepEqual(outcome.returnedCargo, MIXED_ROAD_CARGO);
    assert.deepEqual(outcome.deliveredCargo, {});
});

test('无轨和机场不足保持拒绝，装货前载具损毁会释放原仓里的货', (t) => {
    const { engine, state, sim } = createGame(t);
    isolateSupplyLedger(state, sim);
    const order = { originTerritory: ORIGIN, targetTerritory: DESTINATION };
    const before = { ...stock(state, ORIGIN) };
    buildVehicle(sim, state, 'road');
    assert.match(dispatchSettlementSupplyOrder(sim, state, FACTION, { ...order, transportMode: 'rail' }).error, /铁路/);
    assert.match(dispatchSettlementSupplyOrder(sim, state, FACTION, { ...order, transportMode: 'air' }).error, /机场/);
    assert.equal(dispatchSettlementSupplyOrder(sim, state, FACTION, { ...order, targetTileId: 'missing' }).ok, false);
    assert.deepEqual(stock(state, ORIGIN), before);
    assert.equal(sim.convoys.length, 0);
    const res = dispatchSettlementSupplyOrder(sim, state, FACTION, { ...order, transportMode: 'road' });
    assert.equal(res.ok, true, res.error);
    assert.equal(res.convoy.status, 'pickup');
    assert.equal(applyConvoyCombatDamage(sim, res.convoy, 10000, { emitImpact: false }).destroyed, true);
    const after = engine.advanceSimulation(state, 250);
    assert.deepEqual(stock(after, ORIGIN), before);
    assert.deepEqual(stock(after, DESTINATION), stock(state, DESTINATION));
    assert.equal(reportShipment(sim, res.convoy)?.status, 'returned');
    assert.deepEqual(reportShipment(sim, res.convoy)?.returnedCargo, res.convoy.shipment.cargo);
});

test('装货后载具损毁会记录货损，原仓和目的仓均无重复入库', (t) => {
    const { engine, state, sim } = createGame(t);
    isolateSupplyLedger(state, sim);
    buildVehicle(sim, state, 'road');
    const order = { originTerritory: ORIGIN, targetTerritory: DESTINATION, transportMode: 'road' };
    const dispatch = dispatchSettlementSupplyOrder(sim, state, FACTION, order);
    assert.equal(dispatch.ok, true, dispatch.error);
    const convoy = dispatch.convoy;
    let current = state;
    for (let i = 0; i < 170 && convoy.status !== 'enroute'; i += 1) {
        current = engine.advanceSimulation(current, 250);
    }
    assert.equal(convoy.status, 'enroute');
    assert.equal(applyConvoyCombatDamage(sim, convoy, 10000, { emitImpact: false }).destroyed, true);
    const after = engine.advanceSimulation(current, 250);
    const outcome = reportShipment(sim, convoy);
    assert.equal(outcome?.status, 'failed');
    assert.equal(outcome.reason, 'vehicle_destroyed');
    assert.deepEqual(outcome.lostCargo, convoy.shipment.cargo);
    assert.deepEqual(outcome.returnedCargo, {});
    assert.deepEqual(outcome.deliveredCargo, {});
    assertStockChange(current, after, ORIGIN, { food: 0, fuel: 0, ...NO_AMMUNITION_CHANGE });
    assertStockChange(current, after, DESTINATION, { food: 0, fuel: 0, ...NO_AMMUNITION_CHANGE });
});

for (const mode of ['rail', 'air']) {
    test(`${mode} 城际补给按实体车站或机场到货结算`, (t) => {
        const { engine, state, sim } = createGame(t);
        isolateSupplyLedger(state, sim);
        const origin = mode === 'rail' ? ORIGIN : 'sector_010';
        const source = state.worldSites.byId[`site:city:${origin}`];
        const destination = state.worldSites.byId[`site:city:${DESTINATION}`];
        let hubId = destination.id;
        if (mode === 'rail') {
            sim.railCorridors.push({
                id: 'rail:scenario-route',
                factionId: FACTION,
                fromSiteId: source.id,
                toSiteId: destination.id,
                waypoints: [[source.planeX, source.planeY], [destination.planeX, destination.planeY]],
                status: 'operational',
                routeLengthPlane: Math.hypot(destination.planeX - source.planeX, destination.planeY - source.planeY),
            });
        } else {
            const airport = Object.values(state.worldSites.byId).find((site) => site.regionId === origin && site.kind === 'airbase');
            hubId = 'site:airbase:scenario-destination';
            state.worldSites.byId[hubId] = {
                ...airport,
                id: hubId,
                regionId: DESTINATION,
                planeX: destination.planeX - 0.015,
                planeY: destination.planeY + 0.015,
            };
        }
        buildVehicle(sim, state, mode);
        const order = { originTerritory: origin, targetTerritory: DESTINATION, transportMode: mode };
        const dispatched = dispatchSettlementSupplyOrder(sim, state, FACTION, order);
        assert.equal(dispatched.ok, true, dispatched.error);
        const { convoy } = dispatched;
        assert.equal(convoy.mode, mode);
        assert.equal(convoy.hubDestinationSiteId, hubId);
        assert.equal(convoy.airMissionType, mode === 'air' ? 'hub_transfer' : null);
        let current = state;
        for (let i = 0; i < 300 && !convoy.payloadDelivered; i += 1) {
            const before = current;
            current = engine.advanceSimulation(current, 250);
            if (convoy.payloadDelivered) assertStockChange(before, current, DESTINATION, convoy.shipment.cargo);
        }
        assert.equal(convoy.payloadDelivered, true);
    });
}

test('MCP 回执先确认目标再展示本地执行的车队，同编号重试不重复派车', async (t) => {
    const { engine, state, sim } = createGame(t);
    state.factions[FACTION].isHuman = false;
    isolateSupplyLedger(state, sim);
    stock(state, ORIGIN).food = 100;
    stock(state, DESTINATION).food = 0;
    buildVehicle(sim, state, 'road');
    let current = state;
    const getState = () => ({ game: { game: current }, room: { isOnline: false } });
    const dispatch = (thunk) => thunk((action) => {
        if (action?.type !== 'game/_applySubmitAiDecision') return;
        const { factionId, decision, aiMeta } = action.payload;
        current = engine.submitAiDecision(current, factionId, decision, aiMeta);
    }, getState);
    const command = {
        commandId: 'cmd_city_resupply',
        toolName: 'submit_command_batch',
        payload: { actions: [{ type: 'AUTONOMY_GOAL', kind: 'stockpile_target',
            territoryId: DESTINATION, resourceType: 'food', stockTarget: 16 }] },
    };
    const submit = () => executeMcpBridgeCommand({ dispatch, getState, factionId: FACTION, command });
    const first = await submit();
    assert.equal(first.status, 'accepted', first.error);
    const { goalId } = first.accepted[0];
    assert.ok(goalId);
    assert.equal(sim.convoys.length, 0);
    for (let i = 0; i < 100 && !sim.convoys.length; i++) current = engine.advanceSimulation(current, 250);
    assert.equal(sim.convoys[0]?.shipment?.goalId, goalId);
    assert.deepEqual(await submit(), first);
    assert.equal(sim.convoys.length, 1);
    assert.equal(sim.autonomyGoals.size, 1);
    const { departureFuel, originTerritory } = sim.convoys[0].shipment;
    assert.ok(departureFuel > 0);
    assertStockChange(state, current, originTerritory, { food: -16, fuel: -departureFuel, ...NO_AMMUNITION_CHANGE });
    assert.ok(current.totalWarSandbox.render.settlementRevision > state.totalWarSandbox.render.settlementRevision);
    const snapshot = buildMcpFactionSnapshot(current, FACTION);
    const ownReport = snapshot.board.pixelSandbox;
    const rivalReport = buildMcpFactionSnapshot(current, 'faction_2').board.pixelSandbox;
    assert.equal(ownReport.ownConvoys[0].shipment.targetTerritory, DESTINATION);
    assert.equal(snapshot.rulesGuide.commandIntentFields.DISPATCH_RAIL_SUPPLY, undefined);
    assert.equal(snapshot.rulesGuide.commandIntentFields.DISPATCH_LOGISTICS, undefined);
    assert.equal(rivalReport.ownConvoys.length, 0);
    assert.equal(snapshot.commandStatuses[first.commandId].accepted[0].shipments[0].status, 'pickup');
    const mcpConvoy = sim.convoys[0];
    // Acknowledgement is due on delivery. The empty truck still has to turn
    // around and drive back to its parking site after the stock was credited.
    for (let i = 0; i < 480 && mcpConvoy.status !== 'returning' && sim.convoys.some((convoy) => convoy.id === mcpConvoy.id); i += 1) {
        current = engine.advanceSimulation(current, 250);
    }
    const [delivered] = buildMcpFactionSnapshot(current, FACTION).commandStatuses[first.commandId].accepted[0].shipments;
    assert.equal(delivered.status, 'delivered');
    assert.deepEqual(delivered.deliveredCargo, { food: 16 });
    for (let i = 0; i < 100 && sim.convoys.some((convoy) => convoy.id === mcpConvoy.id); i += 1) {
        assert.equal(mcpConvoy.status, 'returning');
        current = engine.advanceSimulation(current, 250);
    }
    assert.ok(!sim.convoys.some((convoy) => convoy.id === mcpConvoy.id));
    const query = buildMcpFactionSnapshot(current, FACTION).commandStatuses[first.commandId];
    assert.equal(query.accepted[0].shipments[0].status, 'delivered');
    assert.deepEqual(query.accepted[0].shipments[0].deliveredCargo, { food: 16 });
    assert.equal(buildMcpFactionSnapshot(current, 'faction_2').commandStatuses[first.commandId], undefined);
    const saved = JSON.parse(JSON.stringify(buildSavePayload({ state: { game: { game: current } } })));
    disposeBattlefieldSimulation(current.battlefieldSessionId);
    current = gameReducer(undefined, gameLoadedFromSave(saved)).game;
    t.after(() => disposeBattlefieldSimulation(current.battlefieldSessionId));
    assert.equal(buildMcpFactionSnapshot(current, FACTION).commandStatuses[first.commandId].accepted[0].shipments[0].status, 'delivered');
});
