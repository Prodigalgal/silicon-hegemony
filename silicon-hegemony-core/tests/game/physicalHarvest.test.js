import test from 'node:test';
import assert from 'node:assert/strict';
import { RealtimeSimulationEngine } from '../../src/engine/RealtimeSimulationEngine.js';
import { buildProceduralCampaignGameState } from '../../src/game/campaignMap/campaignGameInitializer.js';
import { disposeBattlefieldSimulation, getBattlefieldSimulation } from '../../src/game/battlefield/battlefieldRegistry.js';
import { BattlefieldSimulation } from '../../src/game/battlefield/battlefieldSim.js';
import { BATTLEFIELD_ROLES as R, CARRY_KINDS, SOCIETY_TASK_STATES as TASK } from '../../src/game/battlefield/battlefieldCatalog.js';
import { captureBattlefieldSnapshot, hydrateBattlefieldSnapshot } from '../../src/game/battlefield/simulation/battlefieldSnapshot.js';
import { claimCropRow, pruneCropRows, stepCropWork } from '../../src/game/battlefield/society/cropWork.js';
import { cropMaturity, sowNewField } from '../../src/game/battlefield/society/cropCycle.js';
import { currentHarvest, restoreHarvest, resumeHarvest } from '../../src/game/battlefield/society/harvestLoads.js';
import { getEraRoleSpec } from '../../src/game/eraCatalog.js';
import { metresToWorld } from '../../src/game/physicalScale.js';

const fid = 'faction_1';
const radius = metresToWorld(0.28);
function fixture() {
    const sim = new BattlefieldSimulation({ seed: 17, capacity: 16 });
    const site = { id: 'field', regionId: 'town', kind: 'farmland', planeX: 0.5, planeY: 0.5,
        modelYaw: 0.62, ownerFactionId: fid, status: 'operational', level: 1 };
    const frame = { sim, dt: 0.05, sitesById: { field: site }, state: { turn: { season: 1 } },
        isCellPassable: () => true, terrainCost: [1], RW: 1, RH: 1 };
    const spawn = () => {
        const i = sim.spawnUnit({ role: R.CIVILIAN, factionId: fid, x: 0.5, y: 0.5, exactPosition: true, eraIndex: 3 });
        return { i, fid, spec: getEraRoleSpec(R.CIVILIAN, 3), faction: { era: { index: 3 } },
            fMeta: { farms: [site] }, operationalSites: [] };
    };
    return { sim, site, frame, spawn };
}

test('三条田垄单独成熟，同一垄不重复派人，农田被占或拆除后不再产出', () => {
    const { sim, frame, site, spawn } = fixture();
    const people = Array.from({ length: 4 }, spawn);
    sowNewField(sim, site, 3);
    assert.equal(claimCropRow(frame, people[0]), false);
    sim.simTimeSec = 48;
    assert.equal(claimCropRow(frame, people[0]), false);
    assert.ok(cropMaturity(sim.cropRows.get(site.id).rows[0], sim.simTimeSec) < 1);
    sim.simTimeSec = 77;
    frame.isCellPassable = () => false;
    assert.equal(claimCropRow(frame, people[0]), false);
    frame.isCellPassable = () => true;
    assert.deepEqual(people.map(p => claimCropRow(frame, p)), [true, true, true, false]);
    assert.equal(new Set(people.slice(0, 3).map(p => sim.goalX[p.i])).size, 3);
    sim.taskState[people[0].i] = TASK.CIV_FLEE_REFUGE;
    assert.equal(claimCropRow(frame, people[3]), true);
    site.ownerFactionId = 'other';
    stepCropWork(frame, people[1], radius);
    assert.equal(sim.taskState[people[1].i], TASK.IDLE);
    pruneCropRows(sim, {});
    assert.equal(sim.cropRows.size, 0);
    assert.equal(sim.harvestLoads.size, 0);
    assert.equal(claimCropRow(frame, people[1]), false);
});

test('本地稻谷成熟比跨城步行更快时，开垦者不会立刻离开', () => {
    const { sim, frame, site, spawn } = fixture();
    const unit = spawn();
    unit.fMeta.farms.push({ ...site, id: 'remote', planeX: 0.6 });
    sowNewField(sim, site, 1);
    assert.equal(claimCropRow(frame, unit), false);
    sim.simTimeSec = 48;
    assert.ok(claimCropRow(frame, unit));
    assert.equal(sim.taskTargetSiteId[unit.i], site.id);
});

test('到田垄后才收割，举箱中断不凭空出货，存读档和避难不重算收成，人员损失只计一次', () => {
    const { sim, frame, site, spawn } = fixture();
    const person = spawn();
    const { i } = person;
    assert.ok(claimCropRow(frame, person));
    const remaining = sim.taskTimer[i];
    const advance = () => {
        frame.sim.simTimeSec += frame.dt;
        stepCropWork(frame, person, radius);
    };
    advance();
    assert.equal(sim.taskTimer[i], remaining);
    sim.x[i] = sim.goalX[i];
    sim.y[i] = sim.goalY[i];
    for (let tick = 0; tick < 120 && sim.taskState[i] === TASK.CIV_FARMING; tick++) advance();
    assert.equal(sim.taskState[i], TASK.CIV_LIFT_HARVEST);
    assert.equal(currentHarvest(sim, i), null);
    sim.x[i] += 0.002;
    advance();
    assert.equal(sim.taskState[i], TASK.CIV_FARMING);
    assert.equal(sim.carryKind[i], CARRY_KINDS.NONE);
    sim.x[i] = sim.goalX[i];
    for (let tick = 0; tick < 30 && sim.taskState[i] !== TASK.CIV_LIFT_HARVEST; tick++) advance();
    for (let k = 0; k < 10; k++) advance();
    const restored = new BattlefieldSimulation({ capacity: 16 });
    hydrateBattlefieldSnapshot(restored, captureBattlefieldSnapshot(sim));
    frame.sim = restored;
    for (let tick = 0; tick < 11; tick++) advance();
    const load = currentHarvest(restored, i);
    assert.equal(load.siteId, site.id);
    assert.equal(load.resource, 'grain');
    assert.equal(restored.taskState[i], TASK.CIV_HAUL_HARVEST);
    assert.equal(restored.taskTargetSiteId[i], null);
    assert.equal(restored.cropRows.get(site.id).rows.filter(r => r.readyAt > restored.simTimeSec).length, 1);
    site.level++;
    restored.taskState[i] = TASK.CIV_FLEE_REFUGE;
    hydrateBattlefieldSnapshot(sim, captureBattlefieldSnapshot(restored));
    resumeHarvest(sim, i);
    assert.deepEqual(restoreHarvest(sim, { ...person, spec: { harvestMult: 5 } }), load);
    sim.killUnit(i);
    assert.equal(sim.societyStats[fid].grainLost, load.amount);
    assert.equal(sim.societyStats[fid].grainHarvested, load.amount);
    assert.equal(sim.harvestLoads.size, 0);
    assert.equal(currentHarvest(sim, spawn().i), null);
});

test('旧存档的在途粮袋沿用成品粮，避难道具不能换成收成', () => {
    const { sim, spawn } = fixture();
    const unit = spawn();
    const old = captureBattlefieldSnapshot(sim);
    delete old.state.maps.cropRows;
    delete old.state.maps.harvestLoads;
    delete old.state.nextHarvestId;
    hydrateBattlefieldSnapshot(sim, old);
    sim.carryKind[unit.i] = CARRY_KINDS.GRAIN;
    sim.taskState[unit.i] = TASK.CIV_FLEE_REFUGE;
    assert.equal(restoreHarvest(sim, unit), null);
    sim.taskState[unit.i] = TASK.CIV_HAUL_HARVEST;
    const legacy = restoreHarvest(sim, unit);
    assert.equal(legacy.resource, 'food');
    assert.ok(Number.isInteger(legacy.id));
    assert.equal(restoreHarvest(sim, unit), legacy);
});

const auditMinutes = process.env.LONG_HARVEST_AUDIT === '1' ? 20 : 4;
test(auditMinutes + ' 分钟逐步核对实际收成、在途、入库、加工和损耗', t => {
    const engine = new RealtimeSimulationEngine();
    const raw = buildProceduralCampaignGameState([{ name: 'Blue', isHuman: true }, { name: 'Red', isHuman: false }], {
        pixelSandbox: true, startingEra: 'modern', frontierFounding: false, regionCount: 48,
        archetype: 'coastal_rim', mapSeed: 'LEGACY-ROTATION-AUDIT',
    });
    raw.battlefieldSessionId = 'bf_farm_audit';
    let state = engine.initializeState(raw);
    const sim = getBattlefieldSimulation(state.battlefieldSessionId);
    t.after(() => disposeBattlefieldSimulation(raw.battlefieldSessionId));
    const openingGrain = Object.values(state.totalWarSandbox.settlements.byId)
        .reduce((sum, town) => sum + (town.factionId === fid ? town.storage.grain : 0), 0);
    assert.equal(openingGrain, 144);
    let milled = 0, rations = 0, consumed = 0, decay = 0, overflow = 0, receipts = 0, stock = 0;
    for (let n = 1; n <= auditMinutes * 240; n++) {
        state = engine.advanceSimulation(state, 250);
        const stats = sim.societyStats[fid] ?? {};
        let carried = 0;
        for (const [i, load] of sim.harvestLoads) {
            assert.ok(sim.alive[i]);
            assert.equal(sim.unitUid[i], load.uid);
            if (load.factionId === fid) carried += load.amount;
        }
        assert.equal(stats.grainHarvested ?? 0, carried + (stats.grainStored ?? 0) + (stats.grainLost ?? 0));
        if (n % 40 !== 0) continue;
        stock = 0;
        let pending = 0;
        for (const town of Object.values(state.totalWarSandbox.settlements.byId)) {
            if (town.factionId !== fid) continue;
            const economy = state.totalWarSandbox.economy.bySettlementId[town.id];
            const lines = economy.productionLines;
            assert.equal(lines.primaryProduction.food, 0);
            assert.ok(lines.production.food <= lines.inputConsumed.grain);
            milled += lines.inputConsumed.grain;
            rations += lines.production.food;
            consumed += economy.consumed.food;
            stock += town.storage.grain;
            receipts += economy.harvestReceipts?.grain ?? 0;
            pending += town.harvestReceipts?.grain ?? 0;
            decay += economy.storageLosses?.grain?.decay ?? 0;
            overflow += economy.storageLosses?.grain?.overflow ?? 0;
        }
        assert.equal(receipts + pending, stats.grainStored ?? 0, 'receipt mismatch at ' + n / 4);
        const accounted = stock + milled + decay + overflow;
        assert.ok(Math.abs(accounted - openingGrain - (stats.grainStored ?? 0)) < 0.01, 'stock mismatch at ' + n / 4);
    }
    const { grainHarvested, grainInTransit, grainStored, grainLost } = sim.buildSummarySnapshot().factionTotals[fid];
    assert.ok(grainStored > 0 && milled > 0 && rations > 0 && consumed > 0);
    assert.equal(grainHarvested, grainInTransit + grainStored + grainLost);
    t.diagnostic(JSON.stringify({ openingGrain, grainHarvested, grainInTransit, grainStored, grainLost, stock, milled, decay, overflow, rations, consumed }));
});
