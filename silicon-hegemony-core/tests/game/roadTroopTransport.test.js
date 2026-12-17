import test from 'node:test';
import assert from 'node:assert/strict';
import { RealtimeSimulationEngine } from '../../src/engine/RealtimeSimulationEngine.js';
import { createInitialGameState } from '../../src/game/utils.js';
import { ACTION_TYPES } from '../../src/game/constants.js';
import { ERA_IDS } from '../../src/game/eraCatalog.js';
import { WORLD_SITE_KINDS } from '../../src/game/sovereignty/worldSiteCatalog.js';
import { BATTLEFIELD_ROLES, UNIT_ORDER_MODES } from '../../src/game/battlefield/battlefieldCatalog.js';
import { ensureBattlefieldSimulation } from '../../src/game/battlefield/battlefieldRegistry.js';
import { isPassablePlanePoint } from '../../src/game/battlefield/continuousPathfinding.js';
import { applyConvoyCombatDamage } from '../../src/game/battlefield/logistics/convoyDamage.js';
import { dispatchRoadTroopTransport, stepRoadTroopTransport } from '../../src/game/battlefield/logistics/roadTroopTransport.js';
import { getRoadTroopProfile } from '../../src/game/battlefield/logistics/roadTroopProfiles.js';
import { routeDistance } from '../../src/game/battlefield/navigation/routeGeometry.js';
import { getFactionVehicleAvailability, getTransportVehicleProfile, stepTransportFleetProduction } from '../../src/game/battlefield/transportFleet.js';
import { INDUSTRY_SITE_PROFILES } from '../../src/game/industryCatalog.js';
import { BattlefieldSimulation } from '../../src/game/battlefield/battlefieldSim.js';
import { captureBattlefieldSnapshot, hydrateBattlefieldSnapshot } from '../../src/game/battlefield/simulation/battlefieldSnapshot.js';

const FACTION = 'faction_1';
const DT = 0.1;

function createTransportFixture(era, count) {
    const engine = new RealtimeSimulationEngine();
    const state = engine.initializeState(createInitialGameState([
        { name: '测试势力', isHuman: true }, { name: '邻国', isHuman: false },
    ], {
        startMode: 'PROCEDURAL_CAMPAIGN', mapSeed: 'MOTOR-POOL-LOOP-01', archetype: 'continental',
        regionCount: 44, frontierFounding: true, pixelSandbox: true, startingEra: era,
    }));
    state.aiControls = { worldAutonomyEnabled: false, localFactionPlannerEnabled: false, llmStrategyEnabled: false };
    const sim = ensureBattlefieldSimulation(state);
    const cap = Object.values(state.worldSites.byId).find((site) => site.kind === WORLD_SITE_KINDS.CITY && site.ownerFactionId === FACTION);
    const findLand = (near, far) => {
        for (let r = near; r <= far; r += 0.008) {
            for (let j = 0; j < 24; j += 1) {
                const a = j * Math.PI / 12;
                const x = cap.planeX + Math.cos(a) * r, y = cap.planeY + Math.sin(a) * r;
                if (x > 0.06 && x < 0.94 && y > 0.06 && y < 0.94 && isPassablePlanePoint(state.campaignMap, x, y)) return [x, y];
            }
        }
        throw new Error('Fixture has no dry land');
    };
    const origin = findLand(0.030, 0.055);
    const target = findLand(0.060, 0.095);
    const pool = { id: 'troop-pool', kind: WORLD_SITE_KINDS.MOTOR_POOL, ownerFactionId: FACTION, regionId: cap.regionId,
        planeX: origin[0], planeY: origin[1], status: 'operational', level: 1, hp: 280, maxHp: 280 };
    state.worldSites.byId[pool.id] = pool;
    assert.equal(sim.buildTransportVehicle(state, FACTION, 'road', { count: 1, immediate: true, chargeCost: false }).ok, true);
    // Isolate the roster from the soldiers already spawned at the capital.
    sim.orderMode.fill(UNIT_ORDER_MODES.GARRISON_LINE);
    const roster = Array.from({ length: count }, (_, i) => {
        const unit = sim.spawnUnit({ factionId: FACTION, role: BATTLEFIELD_ROLES.RIFLEMAN,
            x: origin[0], y: origin[1] + (i + 1) * 0.0002, campaignMap: state.campaignMap });
        sim.orderMode[unit] = UNIT_ORDER_MODES.LOOSE_PATROL;
        return unit;
    });
    const order = () => dispatchRoadTroopTransport(sim, state, FACTION, {
        originSiteId: pool.id, targetX: target[0], targetY: target[1],
    });
    return { engine, sim, state, origin, target, roster, order, pool };
}

test('road troop carts and carriers reserve real seats, board, travel and return to the fleet', () => {
    for (const [era, eraIndex] of [[ERA_IDS.PRIMITIVE, 0], [ERA_IDS.CLASSICAL, 1], [ERA_IDS.INDUSTRIAL, 2], [ERA_IDS.MODERN, 3], [ERA_IDS.SILICON, 4]]) {
        const seats = getRoadTroopProfile(eraIndex).seats;
        const { sim, state, target, roster, order } = createTransportFixture(era, seats + 3);
        const result = order();
        assert.equal(result.ok, true, `${era} ${result.error}`);
        const { convoy, recruitedCount } = result;
        assert.equal(convoy.eraIndex, eraIndex);
        assert.equal(recruitedCount, seats);
        assert.equal(convoy.carriedUnitCount, 0);
        assert.equal(order().reason, 'all_vehicles_busy');
        const statuses = new Set();
        const landed = new Set();
        for (let i = 0; i < 4600 && sim.convoys.includes(convoy); i += 1) {
            sim._fixedStep(DT, state);
            if (convoy.status === 'disembarking') {
                for (const unit of convoy.carriedUnitIndices) {
                    if (sim.embarkedFerryId[unit] < 0 && routeDistance(sim.x[unit], sim.y[unit], ...target) < 0.95) landed.add(unit);
                }
            }
            statuses.add(convoy.status);
        }
        assert.deepEqual([...statuses], ['boarding', 'enroute', 'disembarking', 'returning'], era);
        assert.equal(sim.convoys.includes(convoy), false, `${era} did not return`);
        assert.equal(getFactionVehicleAvailability(sim, FACTION, 'road').available, 1);
        assert.equal(landed.size, seats, era);
        assert.ok(roster.every((unit) => sim.embarkedFerryId[unit] < 0 && !sim.passengerTransfersByUnit.has(unit)));
    }
});

function loadModernConvoy(passengers = 4) {
    const fixture = createTransportFixture(ERA_IDS.MODERN, passengers);
    const { sim, state, roster, order } = fixture;
    const { ok, convoy, error } = order();
    assert.equal(ok, true, error);
    for (let i = 0; i < 1000 && convoy.status === 'boarding'; i += 1) {
        sim.simTimeSec += DT;
        stepRoadTroopTransport(sim, state, convoy, sim.convoys.indexOf(convoy), DT);
    }
    assert.equal(convoy.status, 'enroute');
    assert.equal(convoy.carriedUnitCount, roster.length);
    return { ...fixture, convoy };
}

test('a catastrophic hit destroys the road vehicle and kills seated passengers at the wreck', () => {
    const { sim, roster, convoy } = loadModernConvoy();
    const hit = applyConvoyCombatDamage(sim, convoy, convoy.maxHp);
    assert.equal(hit.failure, 'catastrophic');
    assert.equal(sim.convoys.includes(convoy), false);
    assert.equal(getFactionVehicleAvailability(sim, FACTION, 'road').available, 0);
    assert.ok(roster.every((unit) => sim.embarkedFerryId[unit] < 0 && !sim.passengerTransfersByUnit.has(unit)));
    assert.ok(roster.every((unit) => !sim.alive[unit]));
    assert.equal(sim.ragdollEvents.filter((event) => event.fatal && event.launch > 0).length, roster.length);
});

test('a disabled troop vehicle evacuates everyone while a burning carrier injures or kills those near the blast', () => {
    for (const explosive of [false, true]) {
        const { sim, state, convoy, roster } = loadModernConvoy(explosive ? 10 : 4);
        convoy.hp = explosive ? convoy.maxHp * 0.17 : 3;
        const hit = applyConvoyCombatDamage(sim, convoy, explosive ? convoy.maxHp * 0.34 : 4, { explosive });
        assert.equal(hit.failure, explosive ? 'burning' : 'disabled');
        assert.equal(convoy.status, 'disembarking');
        assert.equal(getFactionVehicleAvailability(sim, FACTION, 'road').available, 0);
        assert.equal(sim.convoys.includes(convoy), true);
        const restored = new BattlefieldSimulation({ capacity: sim.capacity });
        hydrateBattlefieldSnapshot(restored, captureBattlefieldSnapshot(sim));
        for (let i = 0; i < 450 && restored.convoys.some((item) => item.id === convoy.id); i += 1) restored._fixedStep(DT, state);
        const survivors = roster.filter((index) => restored.alive[index]);
        assert.ok(roster.every((index) => restored.embarkedFerryId[index] < 0 && !restored.passengerTransfersByUnit.has(index)));
        if (explosive) {
            assert.ok(survivors.length > 0 && survivors.length < roster.length, `expected mixed outcomes, survivors ${survivors.length}`);
            assert.ok(survivors.some((index) => restored.hp[index] < restored.maxHp[index] * 0.92));
        } else assert.equal(survivors.length, roster.length);
    }
});

test('local road order waits for a civilian driver and can resume after a save during boarding', () => {
    const { engine, sim, state, origin, target, order } = createTransportFixture(ERA_IDS.MODERN, 4);
    sim.transportFleetByFaction.get(FACTION).road.crewManaged = 1;
    const nextState = engine.submitPlayerOperations(state, FACTION, [{
        type: ACTION_TYPES.SANDBOX_ROAD_TROOP_TRANSFER, target_plane_x: target[0], target_plane_y: target[1],
    }]);
    assert.equal(nextState.playerOperationFeedback.accepted, 0);
    assert.equal(sim.convoys.length, 0);
    assert.ok(order().ok);
    const convoy = sim.convoys.find((vehicle) => vehicle.purpose === 'road_troops');
    assert.ok(convoy?.crewKey);
    const driver = sim.spawnUnit({ factionId: FACTION, role: BATTLEFIELD_ROLES.CIVILIAN,
        x: origin[0] + 0.001, y: origin[1], campaignMap: nextState.campaignMap });
    const saved = captureBattlefieldSnapshot(sim);
    const restored = new BattlefieldSimulation({ capacity: sim.capacity });
    hydrateBattlefieldSnapshot(restored, saved);
    const restoredConvoy = restored.convoys.find(({ id }) => id === convoy.id);
    assert.equal(restoredConvoy.status, 'boarding');
    assert.equal(restored.passengerTransfersByUnit.size, 4);
    for (let i = 0; i < 12; i += 1) restored._fixedStep(DT, nextState);
    assert.equal(restoredConvoy.status, 'boarding');
    assert.equal(restoredConvoy.x, convoy.x);
    assert.equal(restoredConvoy.y, convoy.y);
    for (let i = 0; i < 600 && restoredConvoy.status === 'boarding'; i += 1) restored._fixedStep(DT, nextState);
    const crew = restored.equipmentCrews.get(restoredConvoy.crewKey);
    assert.equal(restoredConvoy.status, 'enroute', JSON.stringify({
        driver, crew, alive: restored.alive[driver], role: restored.role[driver], task: restored.taskState[driver],
        order: restored.orderMode[driver], job: restored.equipmentCrewByUnit.get(driver),
    }));
    assert.equal(restoredConvoy.carriedUnitCount, 4);
    assert.equal(crew.members[0].index, driver);
});

test('all five eras can build road vehicles at their researched factory with the era-specific recipe', () => {
    const eras = [ERA_IDS.PRIMITIVE, ERA_IDS.CLASSICAL, ERA_IDS.INDUSTRIAL, ERA_IDS.MODERN, ERA_IDS.SILICON];
    for (const [index, era] of eras.entries()) {
        const { sim, state, pool } = createTransportFixture(era, 0);
        const kind = WORLD_SITE_KINDS.VEHICLE_FACTORY;
        const factory = { ...pool, id: 'test-troop-factory', kind };
        state.worldSites.byId[factory.id] = factory;
        const recipe = getTransportVehicleProfile('road', index).materials;
        const storage = state.totalWarSandbox.settlements.byId[`settlement:${pool.regionId}`].storage;
        for (const resource of Object.keys(recipe)) storage[resource] = 45;
        state.factions[FACTION].money = 500;
        const denied = sim.buildTransportVehicle(state, FACTION, 'road', { siteId: factory.id });
        assert.equal(denied.ok, false, era);
        state.factions[FACTION].industryResearchIds = [INDUSTRY_SITE_PROFILES[kind].research[index]];
        const result = sim.buildTransportVehicle(state, FACTION, 'road', { siteId: factory.id });
        assert.equal(result.ok, true, `${era}: ${result.error}`);
        const after = state.totalWarSandbox.settlements.byId[`settlement:${pool.regionId}`].storage;
        for (const [resource, cost] of Object.entries(recipe)) assert.equal(after[resource], 45 - cost, `${era} ${resource}`);
        stepTransportFleetProduction(sim, state, result.buildSec + 0.1);
        assert.equal(sim.transportFleetByFaction.get(FACTION).road.crewManaged, 1, era);
    }
});
