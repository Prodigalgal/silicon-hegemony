import test from 'node:test';
import assert from 'node:assert/strict';
import { RealtimeSimulationEngine } from '../../src/engine/RealtimeSimulationEngine.js';
import { createInitialGameState } from '../../src/game/utils.js';
import { ACTION_TYPES } from '../../src/game/constants.js';
import { BATTLEFIELD_ROLES as ROLE } from '../../src/game/battlefield/battlefieldCatalog.js';
import { BattlefieldSimulation } from '../../src/game/battlefield/battlefieldSim.js';
import { disposeBattlefieldSimulation, ensureBattlefieldSimulation } from '../../src/game/battlefield/battlefieldRegistry.js';
import { getGroundRepairJob, vehicleDamageDriveFactor } from '../../src/game/battlefield/simulation/repairDamage.js';
import { flushRepairStateWrites, orderGroundRepair, stepRepairService } from '../../src/game/battlefield/simulation/repairService.js';
import { stepRepairRecovery } from '../../src/game/battlefield/logistics/repairRecoveryConvoy.js';
import { getFactionVehicleAvailability } from '../../src/game/battlefield/transportFleet.js';
import { captureBattlefieldSnapshot, hydrateBattlefieldSnapshot } from '../../src/game/battlefield/simulation/battlefieldSnapshot.js';
import { isPassablePlanePoint } from '../../src/game/battlefield/continuousPathfinding.js';
import { routeDistance } from '../../src/game/battlefield/navigation/routeGeometry.js';
import { getSiteConstructionPlan } from '../../src/game/sovereignty/siteConstructionProfiles.js';
import { WORLD_SITE_KINDS as SITE } from '../../src/game/sovereignty/worldSiteCatalog.js';
import { getRepairStand, readyAtRepairStand } from '../../src/game/battlefield/simulation/repairWorkSite.js';
import { SANDTABLE_WORLD_W, SANDTABLE_WORLD_H, METRES_PER_WORLD_UNIT, metresToWorld } from '../../src/game/physicalScale.js';
import { planeDistanceMetres } from '../../src/game/battlefield/navigation/planarCourse.js';

const OWNER = 'faction_1';
const DT = 0.1;

function makeWorkshop(t, withFleet) {
    const engine = new RealtimeSimulationEngine();
    const state = engine.initializeState(createInitialGameState([{ name: 'Blue', isHuman: true }, { name: 'Red', isHuman: false }], {
        mapSeed: 'MOTOR-POOL-LOOP-01', startMode: 'PROCEDURAL_CAMPAIGN', archetype: 'continental',
        regionCount: 44, pixelSandbox: true, frontierFounding: true, startingEra: 'modern',
    }));
    const sim = ensureBattlefieldSimulation(state);
    t.after(() => disposeBattlefieldSimulation(state.battlefieldSessionId));
    state.aiControls = { worldAutonomyEnabled: false, localFactionPlannerEnabled: false, llmStrategyEnabled: false };
    const city = Object.values(state.worldSites.byId).find((site) => site.ownerFactionId === OWNER && site.kind === SITE.CITY);
    const x = city.planeX, y = city.planeY;
    const site = { id: 'repair-workshop', kind: SITE.REPAIR_WORKSHOP, ownerFactionId: OWNER,
        regionId: city.regionId, planeX: x + 0.03, planeY: y, level: 1, hp: 330, maxHp: 330, status: 'operational' };
    state.worldSites.byId[site.id] = site;
    if (withFleet) {
        state.worldSites.byId.pool = { ...site, id: 'pool', kind: SITE.MOTOR_POOL, planeX: x + 0.024, planeY: y + 0.025 };
        assert.ok(sim.buildTransportVehicle(state, OWNER, 'road', { count: 1, immediate: true, chargeCost: false }).ok);
    }
    const stock = () => state.totalWarSandbox.settlements.byId[`settlement:${city.regionId}`].storage;
    Object.assign(stock(), { food: 40, metal: 40, wood: 40, fuel: 40, machine_parts: 40 });
    const point = [x + 0.055, y];
    assert.ok(isPassablePlanePoint(state.campaignMap, ...point));
    const spawn = (role, offset = 0) => {
        const index = sim.spawnUnit({ factionId: OWNER, role, x: point[0], y: point[1] + offset,
            exactPosition: true, ignoreFactionLimit: true, campaignMap: state.campaignMap });
        assert.ok(index >= 0);
        sim.aliveIndices[sim.aliveListLen++] = index;
        return index;
    };
    return { engine, state, sim, site, stock, spawn, point };
}

test('a workshop recruits an equipped technician and a vehicle can request local field work', (t) => {
    const { engine, state, sim, spawn, stock, site } = makeWorkshop(t, false);
    assert.notDeepEqual(getSiteConstructionPlan(site.kind, 0), getSiteConstructionPlan(site.kind, 3));
    stepRepairService(sim, state, DT);
    sim.simTimeSec = 6;
    stepRepairService(sim, state, DT, true);
    flushRepairStateWrites(sim, state);
    assert.equal(sim.repairTechnicians.size, 1);
    assert.equal(stock().metal, 39);
    assert.equal(stock().fuel, 39);
    const vehicle = spawn(ROLE.TANK);
    const mechanic = spawn(ROLE.REPAIR_TECHNICIAN, 0.0031);
    sim.repairTechnicians.set(mechanic, { uid: sim.unitUid[mechanic], kits: 1, emergencyFuel: 1, target: null });
    sim.hp[vehicle] = sim.maxHp[vehicle] * 0.29;
    sim.unitFuel[vehicle] = 0;
    const request = engine.submitPlayerOperations(state, OWNER, [{ type: ACTION_TYPES.SANDBOX_REPAIR_VEHICLE, unit_uid: sim.unitUid[vehicle] }]);
    assert.equal(request.playerOperationFeedback.accepted, 0);
    assert.ok(orderGroundRepair(sim, OWNER, sim.unitUid[vehicle]).ok);
    assert.ok(getGroundRepairJob(sim, vehicle)?.requested);
    const phases = new Set();
    for (let i = 0; i < 160; i += 1) {
        sim.simTimeSec += DT;
        stepRepairService(sim, request, DT);
        const phase = getGroundRepairJob(sim, vehicle)?.phase;
        if (!phase) break;
        phases.add(phase);
    }
    assert.ok(phases.has('field'), JSON.stringify({ phases: [...phases], job: getGroundRepairJob(sim, vehicle),
        technicians: [...sim.repairTechnicians], units: sim.aliveListLen }));
    assert.ok(sim.hp[vehicle] > sim.maxHp[vehicle] * 0.4 && sim.hp[vehicle] < sim.maxHp[vehicle] * 0.83);
    assert.equal(sim.unitFuel[vehicle], 1);
    assert.equal(stock().fuel, 39);
    assert.equal(sim.repairTechnicians.get(mechanic).kits, 0);
});

test('a technician can restore a lightly damaged vehicle to full condition without lowering its HP', (t) => {
    const { engine, state, sim, spawn } = makeWorkshop(t, false);
    const vehicle = spawn(ROLE.TANK);
    const mechanic = spawn(ROLE.REPAIR_TECHNICIAN, 0.001);
    sim.hp[vehicle] = sim.maxHp[vehicle] * 0.94;
    const request = engine.submitPlayerOperations(state, OWNER, [{ type: ACTION_TYPES.SANDBOX_REPAIR_VEHICLE, unit_uid: sim.unitUid[vehicle] }]);
    assert.equal(request.playerOperationFeedback.accepted, 0);
    assert.ok(orderGroundRepair(sim, OWNER, sim.unitUid[vehicle]).ok);
    assert.ok(getGroundRepairJob(sim, vehicle)?.requested);
    for (let i = 0; i < 140 && getGroundRepairJob(sim, vehicle); i += 1) {
        sim.simTimeSec += DT;
        stepRepairService(sim, request, DT);
        assert.ok(sim.hp[vehicle] > sim.maxHp[vehicle] * 0.93);
    }
    assert.equal(sim.hp[vehicle], sim.maxHp[vehicle]);
    assert.equal(sim.repairTechnicians.get(mechanic).kits, 0);
});

test('an empty mechanic reaches the workshop before consuming a spare part', (t) => {
    const { engine, state, sim, site, spawn } = makeWorkshop(t, false);
    const vehicle = spawn(ROLE.TANK);
    const mechanic = spawn(ROLE.REPAIR_TECHNICIAN, 0.0007);
    sim.repairTechnicians.set(mechanic, { uid: sim.unitUid[mechanic], siteId: site.id, kits: 0, target: null });
    sim.hp[vehicle] = sim.maxHp[vehicle] * 0.65;
    const current = engine.submitPlayerOperations(state, OWNER, [{ type: ACTION_TYPES.SANDBOX_REPAIR_VEHICLE, unit_uid: sim.unitUid[vehicle] }]);
    assert.equal(current.playerOperationFeedback.accepted, 0);
    assert.ok(orderGroundRepair(sim, OWNER, sim.unitUid[vehicle]).ok);
    const stock = () => current.totalWarSandbox.settlements.byId[`settlement:${site.regionId}`].storage;
    let gate;
    for (let i = 0; i < 450; i++) {
        sim.simTimeSec += DT;
        stepRepairService(sim, current, DT);
        const job = getGroundRepairJob(sim, vehicle);
        if (job?.phase === 'resupply') gate = job.resupplyGate;
        if (stock().machine_parts < 40) break;
    }
    assert.ok(gate);
    assert.ok(Math.abs(stock().machine_parts - 39.6) < 1e-9);
    assert.equal(stock().metal, 38);
    assert.ok(planeDistanceMetres([sim.x[mechanic], sim.y[mechanic]], gate) <= 1.4);
    assert.equal(sim.repairTechnicians.get(mechanic).kits, 1);
    assert.equal(getGroundRepairJob(sim, vehicle).phase, 'approach');
});

test('a recovery truck occupies a road vehicle, tows a disabled tank and completes the workshop job after reload', (t) => {
    const { state, sim, stock, spawn, point } = makeWorkshop(t, true);
    const vehicle = spawn(ROLE.TANK);
    spawn(ROLE.REPAIR_TECHNICIAN, 0.0031);
    sim.hp[vehicle] = sim.maxHp[vehicle] * 0.17;
    assert.equal(vehicleDamageDriveFactor(sim, vehicle), 0);
    const phases = new Set();
    let current = sim;
    let saved = false;
    for (let tick = 0; tick < 2200; tick += 1) {
        current.simTimeSec += DT;
        stepRepairService(current, state, DT, true);
        const job = getGroundRepairJob(current, vehicle);
        if (job) phases.add(job.phase);
        const convoy = current.convoys.find((item) => item.purpose === 'repair_recovery');
        if (convoy) {
            assert.equal(getFactionVehicleAvailability(current, OWNER, 'road').available, 0);
            convoy.prevX = convoy.x; convoy.prevY = convoy.y; convoy.prevYaw = convoy.yaw;
            stepRepairRecovery(current, state, convoy, current.convoys.indexOf(convoy), DT);
        }
        if (job?.phase === 'tow' && !saved) {
            const restored = new BattlefieldSimulation({ capacity: sim.capacity });
            hydrateBattlefieldSnapshot(restored, captureBattlefieldSnapshot(current));
            current = restored;
            saved = true;
        }
        // Preserve the same authoritative flush as the local WebGL path.
        if (job?.phase === 'workshop' || job?.phase === 'overhaul' || job?.phase === 'evaluate') flushRepairStateWrites(current, state);
        if (current.hp[vehicle] >= current.maxHp[vehicle]) break;
    }
    assert.ok(saved, `expected a coupled truck, phases ${[...phases]}`);
    assert.ok(phases.has('workshop'), `${[...phases]}`);
    assert.equal(current.hp[vehicle], current.maxHp[vehicle]);
    assert.ok(routeDistance(...point, current.x[vehicle], current.y[vehicle]) > 0.65);
    assert.equal(current.convoys.some((item) => item.purpose === 'repair_recovery'), false);
    assert.equal(getFactionVehicleAvailability(current, OWNER, 'road').available, 1);
    assert.equal(stock().machine_parts, 38.8);
});



test('field service credits one repair only while the assigned technician is braced at the hull, including after reload', (t) => {
    const { state, sim, spawn, site } = makeWorkshop(t, false);
    delete state.worldSites.byId[site.id];
    const vehicle = spawn(ROLE.CHARIOT);
    const mechanic = spawn(ROLE.REPAIR_TECHNICIAN, 0.0027);
    sim.hp[vehicle] = sim.maxHp[vehicle] * 0.60;
    const hp = sim.hp[vehicle];
    assert.ok(orderGroundRepair(sim, OWNER, sim.unitUid[vehicle]).ok);
    const step = (runtime) => { runtime.simTimeSec += DT; stepRepairService(runtime, state, DT); };
    const get = (runtime) => getGroundRepairJob(runtime, vehicle);
    for (let i = 0; i < 160 && !(get(sim)?.fieldElapsed > 1); i++) step(sim);
    const job = get(sim);
    assert.ok(job?.fieldElapsed > 1, JSON.stringify({ job }));
    const stand = getRepairStand(sim, vehicle, job.workPort);
    assert.ok(readyAtRepairStand(sim, vehicle, mechanic, stand));
    assert.ok(Math.abs(planeDistanceMetres(stand.point, stand.contact) - 0.52) < 0.00001);
    assert.equal(sim.repairTechnicians.get(mechanic).kits, 0);
    const restored = new BattlefieldSimulation({ capacity: sim.capacity });
    hydrateBattlefieldSnapshot(restored, JSON.parse(JSON.stringify(captureBattlefieldSnapshot(sim))));
    assert.equal(get(restored).fieldElapsed, job.fieldElapsed);
    // Moving the target or making it roll breaks the contact, even with a
    // partially elapsed job still in the saved state.
    restored.x[vehicle] += metresToWorld(1.5) / SANDTABLE_WORLD_W;
    step(restored);
    assert.equal(get(restored).phase, 'approach');
    assert.equal(restored.hp[vehicle], hp);
    assert.equal(restored.repairTechnicians.get(mechanic).kits, 1);
    let credits = 0, previous = hp;
    for (let i = 0; i < 240 && get(restored); i++) {
        step(restored);
        if (restored.hp[vehicle] > previous) credits++;
        previous = restored.hp[vehicle];
    }
    assert.equal(credits, 1);
    assert.ok(previous > hp);
    assert.equal(restored.repairTechnicians.get(mechanic).kits, 0);
});



test('fixed-step chassis collision allows approach and retreat without jumping when a repair finishes', (t) => {
    const { state, sim, spawn, site } = makeWorkshop(t, false);
    delete state.worldSites.byId[site.id];
    const vehicle = spawn(ROLE.CHARIOT);
    const mechanic = spawn(ROLE.REPAIR_TECHNICIAN, -0.0027);
    // Offset sideways so both actors enter the ordinary broad contact bins.
    sim.x[mechanic] += metresToWorld(4.4) / SANDTABLE_WORLD_W;
    sim.yaw[vehicle] = sim.prevYaw[vehicle] = 0.21;
    sim.hp[vehicle] = sim.maxHp[vehicle] * 0.19;
    const start = [sim.x[vehicle], sim.y[vehicle]];
    assert.ok(orderGroundRepair(sim, OWNER, sim.unitUid[vehicle]).ok);
    const phases = new Set();
    for (let i = 0; i < 260; i++) {
        sim._fixedStep(0.05, state);
        const job = getGroundRepairJob(sim, vehicle);
        assert.ok(routeDistance(...start, sim.x[vehicle], sim.y[vehicle]) * METRES_PER_WORLD_UNIT < 0.015);
        if (job?.phase === 'field') {
            const stand = getRepairStand(sim, vehicle, job.workPort);
            assert.ok(readyAtRepairStand(sim, vehicle, mechanic, stand));
        }
        if (!job) break;
        phases.add(job.phase);
    }
    assert.deepEqual([...phases], ['approach', 'evaluate', 'field', 'clear']);
    assert.equal(getGroundRepairJob(sim, vehicle), null);
    const retreat = (sim.y[mechanic] - sim.y[vehicle]) * SANDTABLE_WORLD_H;
    assert.ok(Math.hypot((sim.x[mechanic] - sim.x[vehicle]) * SANDTABLE_WORLD_W, retreat) * METRES_PER_WORLD_UNIT > 3.8);
    assert.ok(Math.abs(sim.hp[vehicle] / sim.maxHp[vehicle] - 0.40) < 1e-6);
});
