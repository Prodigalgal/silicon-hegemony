import assert from 'node:assert/strict';
import test from 'node:test';
import { RealtimeSimulationEngine } from '../../src/engine/RealtimeSimulationEngine.js';
import { createInitialGameState } from '../../src/game/utils.js';
import { ERA_IDS, getEraRoleSpec } from '../../src/game/eraCatalog.js';
import { WORLD_SITE_KINDS as SITE } from '../../src/game/sovereignty/worldSiteCatalog.js';
import { getBaseMapRaster, withSandboxTerrainEdits } from '../../src/game/sovereignty/sovereigntyRaster.js';
import { getResidentialEntrance } from '../../src/game/sovereignty/residentialEntrances.js';
import { ensureBattlefieldSimulation, disposeBattlefieldSimulation } from '../../src/game/battlefield/battlefieldRegistry.js';
import { BattlefieldSimulation } from '../../src/game/battlefield/battlefieldSim.js';
import { BATTLEFIELD_ROLES as ROLE, CARRY_KINDS, SOCIETY_TASK_STATES as TASK } from '../../src/game/battlefield/battlefieldCatalog.js';
import { offsetInPlane, planeDistanceMetres } from '../../src/game/battlefield/navigation/planarCourse.js';
import { isPassablePlanePoint } from '../../src/game/battlefield/continuousPathfinding.js';
import { captureBattlefieldSnapshot, hydrateBattlefieldSnapshot } from '../../src/game/battlefield/simulation/battlefieldSnapshot.js';
import { activeCivilianRefuge, stepCivilianShelter } from '../../src/game/battlefield/society/civilianShelters.js';
import { describeUnitTask } from '../../src/game/battlefield/autonomy/unitTaskStatus.js';

const fid = 'faction_1';
function fixture(t) {
    const e = new RealtimeSimulationEngine();
    const state = e.initializeState(createInitialGameState([{ name: '蓝穹', isHuman: true }, { name: '赤铁', isHuman: false }], {
        startMode: 'PROCEDURAL_CAMPAIGN', mapSeed: 'MOTOR-POOL-LOOP-01', archetype: 'continental', regionCount: 44,
        startingEra: ERA_IDS.MODERN, frontierFounding: true, pixelSandbox: true,
    }));
    let sim = ensureBattlefieldSimulation(state);
    t.after(() => disposeBattlefieldSimulation(state.battlefieldSessionId));
    const city = Object.values(state.worldSites.byId).find(s => s.kind === SITE.CITY && s.ownerFactionId === fid);
    const origin = [city.planeX + 0.035, city.planeY + 0.028];
    const raster = getBaseMapRaster(state.campaignMap), terrain = {};
    const gx = Math.floor(origin[0] * raster.width), gy = Math.floor(origin[1] * raster.height);
    for (let y = -12; y <= 12; y++) for (let x = -16; x <= 22; x++) {
        terrain[(gy + y) * raster.width + gx + x] = { kind: 'land', regionId: city.regionId };
    }
    state.campaignMap = withSandboxTerrainEdits(state.campaignMap, terrain);
    const site = (id, kind, eastMetres, northMetres = 0) => {
        const [planeX, planeY] = offsetInPlane(offsetInPlane(origin, Math.PI / 2, eastMetres), Math.PI, northMetres);
        const site = { id, kind, ownerFactionId: fid, regionId: city.regionId,
            planeX, planeY, hp: 200, maxHp: 200, level: 1, status: 'operational' };
        state.worldSites.byId[id] = site;
        state.worldSites.structureRevision = (state.worldSites.structureRevision ?? 0) + 1;
        return site;
    };
    const house = site('shelter', SITE.RESIDENTIAL_BLOCK, 33);
    const assembly = site('assembly', SITE.CITY, 78);
    const work = site('shift', SITE.CIVILIAN_FACTORY, -8, 9);
    const spawn = (role, x, y, factionId = fid) => {
        const position = offsetInPlane(offsetInPlane(origin, Math.PI / 2, x), Math.PI, y);
        const i = sim.spawnUnit({ role, factionId, x: position[0], y: position[1], campaignMap: state.campaignMap, exactPosition: true });
        assert.ok(i >= 0);
        sim.aliveIndices[sim.aliveListLen++] = i;
        return i;
    };
    const worker = spawn(ROLE.WORKER, 0, 0);
    const civilian = spawn(ROLE.CIVILIAN, 2, 0);
    // A harmless other-faction game entity, sampled only by the existing local-awareness query.
    const disturbance = spawn(ROLE.MEDIC, -49, 0, 'faction_2');
    const workBatch = { unitIndex: worker, unitUid: sim.unitUid[worker], id: 73, stage: 'carrying', targetSiteId: work.id };
    const harvest = { uid: sim.unitUid[civilian], id: 17, factionId: fid, amount: 12, siteId: 'field', resource: 'grain' };
    sim.carryKind[worker] = CARRY_KINDS.MATERIALS;
    sim.carryKind[civilian] = CARRY_KINDS.GRAIN;
    sim.taskState[worker] = TASK.WORKER_HAUL_TO_SITE;
    sim.taskTargetSiteId[worker] = work.id;
    sim.workMaterialOrdersByUnit.set(worker, workBatch);
    sim.taskState[civilian] = TASK.CIV_HAUL_HARVEST;
    sim.harvestLoads.set(civilian, harvest);
    let warBits = 1 << sim.factionIdx[disturbance];
    function tick() {
        const terrain = getBaseMapRaster(state.campaignMap);
        const dt = 0.05;
        sim.simTimeSec += dt;
        sim._rebuildSpatialHash();
        const frame = { sim, state, dt, RW: terrain.width, RH: terrain.height, terrainCost: terrain.terrainCost,
            isCellPassable: (x, y) => isPassablePlanePoint(state.campaignMap, x, y),
            cellHead: sim.cellHead, nextUnit: sim.nextUnit, hashW: sim.hashW, hashH: sim.hashH };
        return [worker, civilian].map(i => stepCivilianShelter(frame, { i, fid,
            spec: getEraRoleSpec(sim.role[i], 3), fMeta: { warBits }, operationalSites: [house, assembly] }));
    }
    function restore() {
        const copy = new BattlefieldSimulation({ capacity: sim.capacity });
        hydrateBattlefieldSnapshot(copy, JSON.parse(JSON.stringify(captureBattlefieldSnapshot(sim))));
        sim = copy;
        return copy;
    }
    return { state, house, assembly, work, worker, civilian, tick, restore, get sim() { return sim; }, quiet() { warBits = 0; } };
}

test('工人和平民认领不同的避险位，经过真实门口，冷读档后等风险消退才带原货返工', t => {
    const f = fixture(t);
    assert.deepEqual(f.tick(), [true, true]);
    assert.equal(activeCivilianRefuge(f.sim, f.worker).siteId, f.house.id);
    assert.equal(activeCivilianRefuge(f.sim, f.civilian).siteId, f.assembly.id);
    const entry = getResidentialEntrance(f.house, f.state.campaignMap, 3);
    const seen = [];
    for (let i = 0; i < 600; i++) {
        f.tick();
        const visit = f.sim.residentialVisits.get(f.worker);
        if (visit && seen.at(-1) !== visit.phase) seen.push(visit.phase);
        if (visit?.phase === 'inside') break;
    }
    assert.ok(seen.includes('open') && seen.includes('enter') && seen.includes('inside'), JSON.stringify(seen));
    const where = i => [f.sim.x[i], f.sim.y[i]];
    assert.ok(planeDistanceMetres(where(f.worker), entry.interior) < 0.05);
    assert.equal(describeUnitTask(f.sim, f.state, f.worker).action, 'wait_in_refuge');
    assert.equal(f.sim.workMaterialOrdersByUnit.get(f.worker).id, 73);
    assert.equal(f.sim.harvestLoads.get(f.civilian).id, 17);
    f.restore();
    for (let i = 0; i < 160; i++) f.tick();
    assert.equal(f.sim.residentialVisits.get(f.worker)?.phase, 'inside');
    f.quiet();
    for (let i = 0; i < 80; i++) f.tick();
    assert.equal(f.sim.residentialVisits.get(f.worker)?.phase, 'inside');
    for (let i = 0; i < 500 && activeCivilianRefuge(f.sim, f.worker); i++) f.tick();
    assert.equal(activeCivilianRefuge(f.sim, f.worker), null);
    assert.ok(planeDistanceMetres(where(f.worker), entry.exterior) < 0.06);
    assert.equal(f.sim.taskState[f.worker], TASK.WORKER_HAUL_TO_SITE);
    assert.equal(f.sim.taskTargetSiteId[f.worker], f.work.id);
    assert.equal(f.sim.workMaterialOrdersByUnit.get(f.worker).id, 73);
    assert.equal(f.sim.harvestLoads.get(f.civilian).amount, 12);
});

test('已认领的设施停用后不占旧入口，重新选择不同的可用集合位', t => {
    const f = fixture(t);
    f.tick();
    assert.equal(activeCivilianRefuge(f.sim, f.worker).siteId, f.house.id);
    f.house.decommission = { startedAt: 0 };
    f.tick();
    const worker = activeCivilianRefuge(f.sim, f.worker), civilian = activeCivilianRefuge(f.sim, f.civilian);
    assert.equal(worker.siteId, f.assembly.id);
    assert.equal(civilian.siteId, f.assembly.id);
    assert.notEqual(worker.slot, civilian.slot);
    assert.equal(f.sim.residentialVisits.has(f.worker), false);
    assert.equal(f.sim.workMaterialOrdersByUnit.get(f.worker).id, 73);
});
