import assert from 'node:assert/strict';
import test from 'node:test';
import { RealtimeSimulationEngine } from '../../src/engine/RealtimeSimulationEngine.js';
import { ACTION_TYPES } from '../../src/game/constants.js';
import { resolveUnreservedStorageCap } from '../../src/game/economyResourceCatalog.js';
import { buildProceduralCampaignGameState } from '../../src/game/campaignMap/campaignGameInitializer.js';
import { BATTLEFIELD_ROLES } from '../../src/game/battlefield/battlefieldCatalog.js';
import { disposeBattlefieldSimulation, getBattlefieldSimulation } from '../../src/game/battlefield/battlefieldRegistry.js';
import { findContinuousLandPath } from '../../src/game/battlefield/continuousPathfinding.js';
import { dispatchSettlementSupplyOrder } from '../../src/game/battlefield/logistics/settlementSupplyOrders.js';
import { planSettlementFreight } from '../../src/game/battlefield/logistics/settlementFreightPlanner.js';
import { freightLegEtaSec } from '../../src/game/battlefield/logistics/settlementSupplyForecast.js';
import { getHeldSettlementCargo } from '../../src/game/battlefield/logistics/settlementCargo.js';
import { queueTransportVehicleBuild } from '../../src/game/battlefield/transportFleet.js';
import { assignTransportCrew } from '../../src/game/battlefield/logistics/transportCrew.js';
import { constructWorldSiteAtPoint, damageWorldSite, findNonOverlappingSiteSpot } from '../../src/game/sovereignty/worldSites.js';
import { querySovereigntyAtPlane } from '../../src/game/sovereignty/sovereigntyField.js';
import { buildMcpFactionSnapshot } from '../../src/services/mcpFactionBridge.js';
import { buildSavePayload } from '../../src/services/saveGameStorage.js';
import gameReducer, { gameLoadedFromSave, setPaused } from '../../src/store/gameSlice.js';
import { cutLandRoute } from '../helpers/sandboxRoadCut.js';

const OWNER = 'faction_1';
const START = 'sector_002';
const RELAY = 'sector_010';
const TARGET = 'sector_009';
const city = (state, region) => state.worldSites.byId[`site:city:${region}`];
const settlement = (state, region) => state.totalWarSandbox.settlements.byId[`settlement:${region}`];

function campaign(t) {
    const engine = new RealtimeSimulationEngine();
    const raw = buildProceduralCampaignGameState([{ name: 'Blue', isHuman: true }, { name: 'Red', isHuman: false }], {
        pixelSandbox: true, startingEra: 'modern', frontierFounding: false,
        regionCount: 48, archetype: 'coastal_rim', mapSeed: 'LEGACY-ROTATION-AUDIT',
    });
    raw.battlefieldSessionId = `bf_freight_checks:${t.name}`;
    let state = engine.initializeState(raw);
    let sim = getBattlefieldSimulation(state.battlefieldSessionId);
    t.after(() => disposeBattlefieldSimulation(state.battlefieldSessionId));
    state.aiControls = { worldAutonomyEnabled: false, localFactionPlannerEnabled: false, llmStrategyEnabled: false };
    state.realtime.lastEconomyTickMs = 600_000;
    sim._lastAutoLogisticsSec = sim._lastSocietyConvertSec = 600;
    for (let i = 0; i < sim.capacity; i++) {
        if (sim.alive[i] && [BATTLEFIELD_ROLES.CIVILIAN, BATTLEFIELD_ROLES.WORKER, BATTLEFIELD_ROLES.PIONEER].includes(sim.role[i])) {
            sim.killUnit(i, -1);
        }
    }
    for (const id of state.totalWarSandbox.settlements.byFactionId[OWNER]) {
        const row = state.totalWarSandbox.settlements.byId[id];
        row.storage.food = row.territoryId === START ? 88 : row.territoryId === TARGET ? 0 : 20;
        row.storage.industrial_materials = row.territoryId === START ? 100 : 0;
    }
    return {
        get state() { return state; },
        set state(value) { state = value; },
        get sim() { return sim; },
        get goal() { return sim.autonomyGoals.get('goal_1'); },
        build(mode, count = 1) {
            const result = queueTransportVehicleBuild(sim, state, OWNER, mode, { immediate: true, chargeCost: false, count });
            assert.ok(result.ok, result.error);
        },
        objective(fields = {}) {
            state = engine.submitPlayerOperations(state, OWNER, [{
                type: ACTION_TYPES.SANDBOX_AUTONOMY_GOAL,
                ...(fields.goalId ? { expectedRevision: 1 } : {
                    kind: 'restore_settlement', territoryId: TARGET, foodTarget: 16, cargoBudget: 96,
                }),
                ...fields,
            }]);
            assert.equal(state.playerOperationFeedback.accepted, 1, state.playerOperationFeedback.rejectedReasons.join(', '));
        },
        until(predicate, steps = 540) {
            for (let i = 0; i < steps && !predicate(); i++) state = engine.advanceSimulation(state, 250);
            assert.ok(predicate(), JSON.stringify({ time: state.simulationTimeMs, goal: this.goal,
                work: this.goal?.siteId && state.worldSites.byId[this.goal.siteId],
                workers: [...sim.workMaterialOrdersByUnit.values()].filter(order => order.targetSiteId === this.goal?.siteId),
                convoys: sim.convoys.map(c => {
                    const hand = sim.cargoHandlersBySite.get(c.cargoHandling?.siteId);
                    return { id: c.id, mode: c.mode, status: c.status, target: c.targetSiteId,
                        position: [c.x, c.y], yaw: c.yaw, velocity: [c.vx, c.vy], path: c.waypoints.slice(c.waypointIdx),
                        handling: c.cargoHandling, hand: hand && { ...hand,
                            pos: [sim.x[hand.index], sim.y[hand.index]], velocity: [sim.vx[hand.index], sim.vy[hand.index]],
                            suppression: sim.suppression[hand.index], yaw: sim.yaw[hand.index],
                        }, crew: sim.equipmentCrews.get(c.crewKey)?.members };
                }),
                receipts: sim.settlementShipmentHistory[OWNER]?.slice(0, 4) }));
        },
        reload() {
            const saved = JSON.parse(JSON.stringify(buildSavePayload({ state: { game: { game: state } } })));
            disposeBattlefieldSimulation(state.battlefieldSessionId);
            state = gameReducer(gameReducer(undefined, gameLoadedFromSave(saved)), setPaused(false)).game;
            sim = getBattlefieldSimulation(state.battlefieldSessionId);
            assert.ok(sim);
        },
        restoreFacility(site) {
            const worldSites = state.worldSites;
            state = { ...state, worldSites: { ...worldSites, structureRevision: worldSites.structureRevision + 1,
                byId: { ...worldSites.byId, [site.id]: { ...site } } } };
        },
        setStock(territoryId, resource, amount) {
            const settlements = state.totalWarSandbox.settlements;
            const row = settlement(state, territoryId);
            state = { ...state, totalWarSandbox: { ...state.totalWarSandbox, settlements: { ...settlements, byId: {
                ...settlements.byId, [row.id]: { ...row, storage: { ...row.storage, [resource]: amount } },
            } } } };
        },
    };
}

function mixedFreight(t, aircraft = 1) {
    const fixture = campaign(t);
    const { state } = fixture;
    const source = city(state, START);
    const airport = Object.values(state.worldSites.byId).find(site => site.kind === 'airbase' && site.regionId === RELAY);
    state.worldSites.byId['relay-test:source-airport'] = { ...airport, id: 'relay-test:source-airport',
        regionId: START, planeX: source.planeX - 0.015, planeY: source.planeY + 0.015 };
    fixture.build('air', aircraft);
    fixture.build('road', 2);
    fixture.state = cutLandRoute(state, 0.474);
    return fixture;
}

function connectRail(fixture, origin, destination, number) {
    const { state, sim } = fixture;
    const a = city(state, origin);
    const b = city(state, destination);
    const path = findContinuousLandPath(state.campaignMap, a.planeX, a.planeY, b.planeX, b.planeY);
    assert.ok(path.ok, JSON.stringify([origin, destination]));
    sim.railCorridors.push({ id: `rail:relay-fixture:${number}`, factionId: OWNER, fromSiteId: a.id, toSiteId: b.id,
        status: 'operational', waypoints: path.waypoints, routeLengthPlane: path.length });
    sim.railCorridorVersion++;
}

function unhandledDirectRoute(fixture) {
    const response = dispatchSettlementSupplyOrder(fixture.sim, fixture.state, OWNER, {
        targetTerritory: TARGET, resource: 'food', amount: 16, keepReserve: true,
    });
    assert.equal(response.ok, false);
    assert.equal(fixture.sim.convoys.length, 0);
    assert.equal(settlement(fixture.state, START).storage.food, 88);
}

test('空运转公路，断路、仓库被毁与读档叠加后物资仍只交付一次', (t) => {
    const fixture = mixedFreight(t);
    unhandledDirectRoute(fixture);
    const { state } = fixture;
    const target = city(state, TARGET);
    const depot = constructWorldSiteAtPoint(state, { factionId: OWNER, kind: 'supply_depot',
        planeX: target.planeX + 0.005, planeY: target.planeY + 0.011, chargeCost: false, immediateOperational: true });
    assert.ok(depot.ok && depot.site.regionId === TARGET, depot.error);
    const pool = Object.values(state.worldSites.byId).find(site => site.kind === 'motor_pool' && site.regionId === RELAY);
    fixture.objective();
    fixture.until(() => Boolean(fixture.goal.freightPlan), 80);
    assert.deepEqual(fixture.goal.freightPlan.legs.map(leg => leg.transportMode), ['air', 'road']);
    assert.equal(fixture.goal.freightPlan.legs[0].targetTerritory, RELAY);
    assert.equal(damageWorldSite(fixture.state, pool.id, 100_000).destroyed, true);
    assert.equal(damageWorldSite(fixture.state, target.id, 100_000).destroyed, true);
    fixture.until(() => Boolean(fixture.goal.freightPlan?.hold));
    const hold = fixture.goal.freightPlan.hold;
    assert.deepEqual(getHeldSettlementCargo(fixture.state, hold), { food: 16 });
    assert.equal(settlement(fixture.state, RELAY).storage.food, 20);
    assert.equal(settlement(fixture.state, TARGET).storage.food, 0);
    const beforeSave = buildMcpFactionSnapshot(fixture.state, OWNER).board.pixelSandbox.goals.find(row => row.id === fixture.goal.id);
    assert.equal(beforeSave.freight.stage, 'at_relay');
    assert.equal(beforeSave.freight.completedLegs, 1);

    fixture.reload();
    assert.deepEqual(getHeldSettlementCargo(fixture.state, hold), { food: 16 });
    fixture.restoreFacility(pool);
    fixture.until(() => fixture.goal.status === 'completed');
    assert.equal(getHeldSettlementCargo(fixture.state, hold), null);
    assert.equal(settlement(fixture.state, START).storage.food, 72);
    assert.equal(settlement(fixture.state, RELAY).storage.food, 20);
    assert.equal(settlement(fixture.state, TARGET).storage.food, 16);
    assert.equal(fixture.goal.cargoUsed, 32);
    const legs = fixture.sim.settlementShipmentHistory[OWNER].filter(row => row.goalId === fixture.goal.id && row.status === 'delivered').reverse();
    assert.deepEqual(legs.map(row => [row.mode, row.deliveredCargo.food]), [['air', 16], ['road', 16]]);
    assert.ok(legs.every(row => Number.isFinite(row.travelSec) && row.travelSec > 0));
    assert.equal(legs[1].arrivalSiteId, depot.site.id);
    assert.equal(new Set(legs.map(row => row.convoyId)).size, legs.length);
    t.diagnostic(`同局直接调拨无法发运，接驳在 ${fixture.state.simulationTimeMs / 1000} 秒完成，额外补令 0 次`);
});

test('货运目标撤回时，中转预留变成当地实际库存，不会再派后续车队', (t) => {
    const fixture = mixedFreight(t);
    const pool = Object.values(fixture.state.worldSites.byId).find(site => site.kind === 'motor_pool' && site.regionId === RELAY);
    fixture.objective();
    fixture.until(() => Boolean(fixture.goal.freightPlan), 80);
    damageWorldSite(fixture.state, pool.id, 100_000);
    fixture.until(() => Boolean(fixture.goal.freightPlan?.hold));
    const hold = fixture.goal.freightPlan.hold;
    assert.deepEqual(getHeldSettlementCargo(fixture.state, hold), { food: 16 });
    const id = fixture.goal.id;
    fixture.objective({ goalId: id, operation: 'cancel', kind: undefined, territoryId: undefined });
    assert.equal(fixture.goal.status, 'cancelled');
    assert.equal(getHeldSettlementCargo(fixture.state, hold), null);
    assert.equal(settlement(fixture.state, RELAY).storage.food, 36);
    fixture.restoreFacility(pool);
    const start = fixture.state.simulationTimeMs;
    fixture.until(() => fixture.state.simulationTimeMs >= start + 15_000);
    assert.equal(fixture.sim.settlementShipmentHistory[OWNER].filter(row => row.goalId === id).length, 1);
    assert.equal(settlement(fixture.state, TARGET).storage.food, 0);
});

test('渲染驱动的目标到期时，等主循环结算才释放中转库存', (t) => {
    const fixture = mixedFreight(t);
    const pool = Object.values(fixture.state.worldSites.byId).find(site => site.kind === 'motor_pool' && site.regionId === RELAY);
    fixture.objective();
    fixture.until(() => Boolean(fixture.goal.freightPlan), 80);
    damageWorldSite(fixture.state, pool.id, 100_000);
    fixture.until(() => Boolean(fixture.goal.freightPlan?.hold));
    const hold = fixture.goal.freightPlan.hold;
    fixture.objective({ goalId: fixture.goal.id, kind: undefined, territoryId: undefined,
        deadlineSeconds: Math.ceil(fixture.sim.simTimeSec + 0.5) });
    const renderState = Object.freeze({ ...fixture.state, totalWarSandbox: Object.freeze({ ...fixture.state.totalWarSandbox }) });
    for (let i = 0; i < 8 && fixture.goal.status !== 'failed'; i++) fixture.sim.advanceRenderFrame(0.25, renderState);
    assert.equal(fixture.goal.reason, 'deadline_reached');
    assert.deepEqual(getHeldSettlementCargo(renderState, hold), { food: 16 });
    fixture.sim.flushDeferredStateWrites(fixture.state);
    fixture.sim.flushDeferredStateWrites(fixture.state);
    assert.equal(getHeldSettlementCargo(fixture.state, hold), null);
    assert.equal(settlement(fixture.state, RELAY).storage.food, 36);
});

test('首段起运后中转仓满载，货物停留在载具上，腾出仓容才继续接驳', (t) => {
    const fixture = mixedFreight(t);
    fixture.objective();
    fixture.until(() => Boolean(fixture.goal.freightPlan), 80);
    const firstId = fixture.goal.freightPlan.convoyId;
    const cap = resolveUnreservedStorageCap('food', settlement(fixture.state, RELAY), fixture.state.territories[RELAY]);
    fixture.setStock(RELAY, 'food', cap);
    const flight = () => fixture.sim.convoys.find(row => row.id === firstId);
    fixture.until(() => Boolean(flight()?.shipmentCapacityWait));
    assert.ok(!flight().payloadDelivered);
    assert.equal(fixture.goal.freightPlan.hold, null);
    assert.equal(fixture.sim.settlementShipmentHistory[OWNER]?.some(row => row.convoyId === firstId) ?? false, false);
    const waitingSince = fixture.state.simulationTimeMs;
    fixture.until(() => fixture.state.simulationTimeMs >= waitingSince + 4500);
    assert.equal(fixture.sim.convoys.filter(row => row.shipment?.goalId === fixture.goal.id).length, 1);
    assert.equal(settlement(fixture.state, RELAY).storage.food, cap);
    fixture.setStock(RELAY, 'food', cap - 16);
    fixture.until(() => fixture.goal.status === 'completed', 860);
    const receipts = fixture.sim.settlementShipmentHistory[OWNER].filter(row => row.status === 'delivered' && row.goalId === fixture.goal.id);
    assert.equal(receipts.length, 2);
    assert.equal(settlement(fixture.state, RELAY).storage.food, cap - 16);
    assert.equal(settlement(fixture.state, TARGET).storage.food, 16);
});

test('原定公路接驳失效后，使用中转仓原货改派铁路', (t) => {
    const fixture = mixedFreight(t);
    const pool = Object.values(fixture.state.worldSites.byId).find(site => site.kind === 'motor_pool' && site.regionId === RELAY);
    fixture.objective();
    fixture.until(() => Boolean(fixture.goal.freightPlan), 80);
    assert.equal(fixture.goal.freightPlan.legs[1].transportMode, 'road');
    damageWorldSite(fixture.state, pool.id, 100_000);
    fixture.until(() => Boolean(fixture.goal.freightPlan?.hold));
    const hold = fixture.goal.freightPlan.hold;
    connectRail(fixture, RELAY, TARGET, 1);
    fixture.build('rail');
    fixture.until(() => fixture.goal.status === 'completed', 820);
    const shipments = fixture.sim.settlementShipmentHistory[OWNER].filter(row => row.goalId === fixture.goal.id).reverse();
    assert.deepEqual(shipments.map(row => [row.mode, row.deliveredCargo.food]), [['air', 16], ['rail', 16]]);
    assert.equal(fixture.goal.cargoUsed, 32);
    assert.equal(getHeldSettlementCargo(fixture.state, hold), null);
    assert.equal(settlement(fixture.state, START).storage.food, 72);
    assert.equal(settlement(fixture.state, RELAY).storage.food, 20);
});

test('两个城镇同时缺粮时，每个目标都能进入规划轮次并得到独立运单', (t) => {
    const fixture = mixedFreight(t, 2);
    const second = 'sector_001';
    fixture.setStock(second, 'food', 0);
    fixture.objective({ priority: 3 });
    fixture.objective({ territoryId: second, priority: 1 });
    fixture.until(() => [...fixture.sim.autonomyGoals.values()].every(goal => goal.freightPlan), 80);
    const plans = [...fixture.sim.autonomyGoals.values()].map(goal => goal.freightPlan);
    assert.deepEqual(plans.map(plan => plan.destinationId), [TARGET, second]);
    assert.equal(new Set(plans.map(plan => plan.convoyId)).size, 2);
    assert.equal(settlement(fixture.state, START).storage.food, 56);
    assert.equal(settlement(fixture.state, RELAY).storage.food, 20);
});

test('接驳车无人驾驶时让出运力，原货只在产生实际装运后出库', (t) => {
    const fixture = mixedFreight(t);
    fixture.objective();
    fixture.until(() => fixture.goal.freightPlan?.legIndex === 1);
    const delayedId = fixture.goal.freightPlan.convoyId;
    const delayed = fixture.sim.convoys.find(row => row.id === delayedId);
    assert.equal(delayed.status, 'pickup');
    const reservation = delayed.shipment.relayReservation;
    assert.deepEqual(getHeldSettlementCargo(fixture.state, reservation), { food: 16 });
    assignTransportCrew(fixture.sim, delayed, true);
    fixture.sim.equipmentCrews.get(delayed.crewKey).nextMusterAt = fixture.sim.simTimeSec + 200;
    const outcome = () => fixture.sim.settlementShipmentHistory[OWNER]?.find(row => row.convoyId === delayedId);
    fixture.until(() => Boolean(outcome()));
    assert.equal(outcome().reason, 'crew_unavailable');
    assert.deepEqual(outcome().lostCargo, {});
    assert.deepEqual(getHeldSettlementCargo(fixture.state, reservation), { food: 16 });
    assert.equal(fixture.goal.cargoUsed, 16);
    assert.equal(settlement(fixture.state, TARGET).storage.food, 0);
    fixture.until(() => fixture.goal.status === 'completed', 880);
    assert.equal(settlement(fixture.state, TARGET).storage.food, 16);
    assert.equal(getHeldSettlementCargo(fixture.state, reservation), null);
    assert.equal(fixture.goal.cargoUsed, 32);
});

test('铁路跨三个仓段补料后，实体工人领到材料并独立完成指定工程', (t) => {
    const fixture = campaign(t);
    const { sim, state } = fixture;
    const route = [START, RELAY, 'sector_001', TARGET];
    for (let i = 1; i < route.length; i++) {
        connectRail(fixture, route[i - 1], route[i], i);
    }
    const target = city(state, TARGET);
    const construction = constructWorldSiteAtPoint(state, { factionId: OWNER, kind: 'barracks',
        planeX: target.planeX + 0.022, planeY: target.planeY, chargeCost: false });
    assert.ok(construction.ok && construction.site.regionId === TARGET, construction.error);
    const spot = findNonOverlappingSiteSpot(state, { factionId: OWNER, kind: 'material_warehouse',
        desiredX: construction.site.planeX, desiredY: construction.site.planeY, existingSites: state.worldSites.byId,
        startRingWorld: 0.7, maxRingWorld: 3.2, ringStepWorld: 0.35,
        acceptSpot: (x, y) => querySovereigntyAtPlane(state, x, y).regionId === TARGET });
    assert.ok(spot, '需要一座与工地同区且有合法占地的仓库');
    const supply = constructWorldSiteAtPoint(state, { factionId: OWNER, kind: 'material_warehouse',
        planeX: spot[0], planeY: spot[1], chargeCost: false, immediateOperational: true });
    assert.ok(supply.ok && supply.site.regionId === TARGET, supply.error);
    const siteId = construction.site.id;
    const worker = sim.spawnUnit({ factionId: OWNER, role: BATTLEFIELD_ROLES.WORKER,
        x: supply.site.planeX + 0.004, y: supply.site.planeY, campaignMap: state.campaignMap });
    assert.ok(worker >= 0);
    settlement(state, TARGET).storage.food = 16;
    fixture.build('rail', 2);
    fixture.objective();
    fixture.until(() => Boolean(fixture.goal.freightPlan), 80);
    assert.deepEqual(fixture.goal.freightPlan.legs.map(leg => leg.targetTerritory), route.slice(1));
    assert.equal(fixture.goal.freightPlan.resource, 'industrial_materials');
    const progress = fixture.state.worldSites.byId[siteId].buildProgress;
    fixture.until(() => fixture.sim.settlementShipmentHistory[OWNER]?.some(row => row.relayFinal), 1000);
    assert.equal(fixture.state.worldSites.byId[siteId].buildProgress, progress);
    fixture.until(() => fixture.goal.status === 'completed', 1400);
    const arrivals = fixture.sim.settlementShipmentHistory[OWNER].filter(row => row.goalId === fixture.goal.id).reverse();
    const material = fixture.state.worldSites.byId[siteId].materialsStockUsed;
    assert.deepEqual(arrivals.map(row => [row.targetTerritory, row.deliveredCargo.industrial_materials]),
        route.slice(1).map(id => [id, material]));
    assert.equal(fixture.goal.cargoUsed, material * 3);
    assert.equal(fixture.state.worldSites.byId[siteId].status, 'operational');
    t.diagnostic(`三段运输与实际施工共 ${fixture.state.simulationTimeMs / 1000} 秒，消耗建材 ${material} 单位，补令 0 次`);
});


test('one civilian road circuit makes two physical deliveries with one debit and continues after cold load',t=>{
    const fixture=campaign(t), {state,sim}=fixture;
    const owned=Object.values(state.worldSites.byId).filter(site=>site.kind==='city'&&site.ownerFactionId===OWNER
        &&state.territories?.[site.regionId]?.owner===OWNER);
    const connected=(a,b)=>findContinuousLandPath(state.campaignMap,a.planeX,a.planeY,b.planeX,b.planeY,{maxExpansions:5000}).ok;
    let trip=null;
    for(const a of owned)for(const b of owned)for(const c of owned)if(!trip&&a!==b&&b!==c&&a!==c&&connected(a,b)&&connected(b,c))trip=[a,b,c];
    assert.ok(trip);
    const [from,first,second]=trip.map(site=>site.regionId);
    for(const site of owned) fixture.setStock(site.regionId,'food',site.regionId===from?100:0);
    sim._lastSettlementSupplyAtSec=600;
    fixture.build('road',1);
    const result=dispatchSettlementSupplyOrder(fixture.sim,fixture.state,OWNER,{
        originTerritory:from,targetTerritory:first,resource:'food',amount:9,transportMode:'road',keepReserve:true,
        civicFollowUp:{territoryId:second,amount:6},
    });
    assert.ok(result.ok,result.error);
    assert.equal(result.convoy.shipment.circuitNext?.targetTerritory,second,JSON.stringify(trip.map(s=>s.regionId)));
    const id=result.convoy.id;
    assert.equal(settlement(fixture.state,from).storage.food,85);
    assert.equal(settlement(fixture.state,first).storage.food,0);
    assert.equal(settlement(fixture.state,second).storage.food,0);
    const receipts=()=>fixture.sim.settlementShipmentHistory[OWNER]?.filter(r=>r.convoyId===id)??[];
    fixture.until(()=>receipts().some(row=>row.circuitLeg===0));
    assert.equal(receipts()[0].deliveredCargo.food,9);
    assert.equal(settlement(fixture.state,second).storage.food,0);
    const moving=fixture.sim.convoys.find(c=>c.id===id);
    assert.equal(moving.shipment.circuitLeg,1);
    assert.equal(moving.shipment.targetTerritory,second);
    fixture.reload();
    fixture.until(()=>receipts().some(row=>row.circuitLeg===1));
    assert.deepEqual(receipts().map(row=>[row.circuitLeg,row.deliveredCargo.food]),[[1,6],[0,9]]);
    assert.equal(settlement(fixture.state,from).storage.food,85);
    assert.equal(settlement(fixture.state,first).storage.food,9);
    assert.equal(settlement(fixture.state,second).storage.food,6);

    // Cargo ownership stays with the original warehouse, but the stop timer restarts at first.
    const [later, initial] = receipts();
    assert.equal(later.originSiteId, trip[0].id);
    assert.equal(initial.originSiteId, trip[0].id);
    assert.ok(later.travelSec > 0 && initial.travelSec > 0);
    fixture.build('road', 1); // An idle truck for quoting after the delivered circuit.
    fixture.setStock(from, 'fuel', 6);
    const quote = (originTerritory, targetTerritory) => {
        const leg = dispatchSettlementSupplyOrder(fixture.sim, fixture.state, OWNER, {
            originTerritory, targetTerritory, resource: 'food', amount: 1, transportMode: 'road', routeQuote: true,
        });
        assert.ok(leg.ok, leg.error);
        return leg;
    };
    const direct = quote(from, second);
    const toFirst = quote(from, first);
    const plan = planSettlementFreight(fixture.sim, fixture.state, OWNER, {
        destinationId: second, resource: 'food', amount: 1, budget: 1, minimumLegs: 1, maximumLegs: 1,
        excluded: owned.map(site => site.regionId).filter(id => id !== from),
    });
    assert.equal(plan?.legs[0].originSiteId, direct.originSiteId);
    assert.equal(plan.etaSec, direct.etaSec, 'a stop-to-stop duration is not a direct-route sample');

    const withFirstSample = (toFirst.etaSec * 2
        + Math.max(toFirst.etaSec * 0.75, Math.min(toFirst.etaSec * 6, initial.travelSec))) / 3;
    assert.equal(freightLegEtaSec(toFirst, receipts()), withFirstSample);
    const { circuitLeg, ...legacyDirect } = initial;
    assert.equal(circuitLeg, 0);
    assert.equal(freightLegEtaSec(toFirst, [legacyDirect]), withFirstSample);
    assert.equal(freightLegEtaSec(toFirst, [{ ...legacyDirect, relayFinal: true }]), withFirstSample);
    assert.equal(freightLegEtaSec(direct, [{ ...later, circuitLeg: 2 }]), direct.etaSec);
    assert.equal(freightLegEtaSec(direct, []), direct.etaSec);
});

test('civilian second-stop truck finds another driveable curb when an operating workshop blocks its normal berth', t => {
    const fixture = campaign(t), { state, sim } = fixture;
    const [from, first, second] = ['sector_001', 'sector_002', 'sector_009'];
    for (const site of [city(state, from), city(state, first), city(state, second)]) {
        assert.equal(site.ownerFactionId, OWNER);
        fixture.setStock(site.regionId, 'food', site.regionId === from ? 100 : 0);
    }
    fixture.setStock(from, 'fuel', 6);
    sim._lastSettlementSupplyAtSec = 600;
    fixture.build('road', 1);
    const result = dispatchSettlementSupplyOrder(sim, fixture.state, OWNER, {
        originTerritory: from, targetTerritory: first, resource: 'food', amount: 9,
        transportMode: 'road', keepReserve: true, civicFollowUp: { territoryId: second, amount: 6 },
    });
    assert.ok(result.ok, result.error);
    const { id } = result.convoy;
    const truck = () => fixture.sim.convoys.find(c => c.id === id);
    const receipts = () => fixture.sim.settlementShipmentHistory[OWNER]?.filter(r => r.convoyId === id) ?? [];
    fixture.until(() => truck()?.shipment?.circuitLeg === 1 && truck().status === 'enroute'
        && truck()._civilCircuitCurb?.point?.length === 2, 600);
    assert.deepEqual(receipts().map(row => row.deliveredCargo.food), [9]);
    const oldCurb = truck()._civilCircuitCurb.point;
    fixture.restoreFacility({
        id: 'civic-freight-curb-blocker', kind: 'server_node',
        regionId: second, ownerFactionId: OWNER, eraTier: 4, level: 1,
        planeX: oldCurb[0], planeY: oldCurb[1], status: 'operational', hp: 180, maxHp: 180,
    });
    fixture.until(() => {
        const curb = truck()?._civilCircuitCurb?.point;
        return curb && (curb[0] !== oldCurb[0] || curb[1] !== oldCurb[1]);
    }, 20);
    const replacement = truck()._civilCircuitCurb.point;
    assert.equal(truck().shipment.cargo.food, 6);
    fixture.reload();
    assert.deepEqual(truck()._civilCircuitCurb.point, replacement);
    fixture.until(() => receipts().some(row => row.circuitLeg === 1), 1500);
    assert.deepEqual(receipts().map(row => [row.circuitLeg, row.status, row.deliveredCargo.food,
        row.returnedCargo.food ?? 0, row.lostCargo.food ?? 0]), [[1, 'delivered', 6, 0, 0], [0, 'delivered', 9, 0, 0]]);
    assert.deepEqual([from, first, second].map(territory => settlement(fixture.state, territory).storage.food), [85, 9, 6]);
});
