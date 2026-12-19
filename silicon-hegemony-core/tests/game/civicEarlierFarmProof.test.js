import assert from 'node:assert/strict';
import test from 'node:test';
import { buildProceduralCampaignGameState } from '../../src/game/campaignMap/campaignGameInitializer.js';
import { disposeBattlefieldSimulation } from '../../src/game/battlefield/battlefieldRegistry.js';
import { BattlefieldSimulation } from '../../src/game/battlefield/battlefieldSim.js';
import { BATTLEFIELD_ROLES as ROLE, SOCIETY_TASK_STATES as TASK } from '../../src/game/battlefield/battlefieldCatalog.js';
import { getEraRoleSpec } from '../../src/game/eraCatalog.js';
import { metresToWorld, SANDTABLE_WORLD_W as W, SANDTABLE_WORLD_H as H } from '../../src/game/physicalScale.js';
import { getBaseMapRaster } from '../../src/game/sovereignty/sovereigntyRaster.js';
import { findNonOverlappingSiteSpot } from '../../src/game/sovereignty/worldSites.js';
import { getSiteFootprint, getSiteFootprintWorkPoint } from '../../src/game/sovereignty/worldSiteGeometry.js';
import { ownsRegionPoint } from '../../src/game/battlefield/autonomy/strategicWorksites.js';
import { isPassablePlanePoint } from '../../src/game/battlefield/continuousPathfinding.js';
import { canWalkToWorkSite } from '../../src/game/battlefield/logistics/workSupplyArea.js';
import { getOperationalSettlementWarehouse } from '../../src/game/battlefield/logistics/settlementCargo.js';
import { advanceEconomySimulation } from '../../src/game/economyResourceSystem.js';
import { synchronizeLivingPopulation } from '../../src/game/sandboxRations.js';
import { hasRoomForFieldRow } from '../../src/game/battlefield/society/harvestCapacity.js';
import { currentHarvest } from '../../src/game/battlefield/society/harvestLoads.js';
import { reserveReclamation } from '../../src/game/battlefield/society/cropWork.js';
import { stepSocietyCivilian } from '../../src/game/battlefield/society/societyCivilians.js';
import { flushPendingSocietyMutations } from '../../src/game/battlefield/society/societyMutations.js';
import { WORK_STANDOFF } from '../../src/game/battlefield/society/workerSiteContact.js';

const MAP_SEED = 'FRESH-TYPED-LEDGER-470CE01', REGION = 'sector_035', FID = 'faction_1';
const TURN_SEED = 159734009, SIM_SEED = 43, ERA = 3;
const STEP_MS = 50, ECONOMY_MS = 10_000, END_MS = 540_000;
const EARLY_RELEASE_MS = 330_000, LATE_RELEASE_MS = 420_000;
const WINDOW_START_MS = 450_000, WINDOW_END_MS = 530_000;

function runTrial(releaseMs) {
    const state = buildProceduralCampaignGameState([{ name: 'Observer', isHuman: true }, { name: 'Rules', isHuman: false }], {
        pixelSandbox: true, startingEra: 'modern', frontierFounding: false, regionCount: 48,
        archetype: 'continental', mapSeed: MAP_SEED,
    });
    disposeBattlefieldSimulation(state.battlefieldSessionId);
    state.turnSeed = TURN_SEED;
    // Simulate a single local duty assignment, not the full world's roster or
    // planner. Start with an exhausted pantry so the harvest is the only food source.
    const sim = new BattlefieldSimulation({ seed: SIM_SEED, capacity: 64 });
    sim._stepReclaimBudget = 0; // No spontaneous additional orders in either arm.
    const sitesById = state.worldSites.byId, map = state.campaignMap;
    const city = sitesById['site:city:' + REGION];
    const ownSites = Object.values(sitesById).filter(s => s.ownerFactionId === FID && s.status === 'operational');
    const localSites = ownSites.filter(s => s.regionId === REGION);
    assert.ok(!localSites.some(s => s.kind === 'farmland' || s.kind === 'farmstead'));
    const warehouse = () => getOperationalSettlementWarehouse(state, city.id, FID);
    assert.ok(warehouse());
    assert.equal(warehouse().settlement.factionId, FID);
    warehouse().settlement.storage.food = 0;
    const grain = () => warehouse().settlement.storage.grain;
    const money = () => state.factions[FID].money;
    const farmlandCount = ownSites.filter(s => s.kind === 'farmland').length;
    assert.ok(farmlandCount < 2, 'ordinary faction reclamation quota has room');
    const target = findNonOverlappingSiteSpot(state, {
        factionId: FID, kind: 'farmland', existingSites: sitesById,
        desiredX: city.planeX, desiredY: city.planeY, requireOwnership: true,
        allowExactDesired: false, allowOccupyFarmland: false, maxRingWorld: 9,
        acceptSpot: (x, y) => ownsRegionPoint(state, FID, REGION, x, y),
    });
    assert.ok(target && canWalkToWorkSite(map, city, ...target));
    const shape = getSiteFootprint(city, { campaignMap: map, eraIndex: ERA });
    const angle = Math.atan2((target[1] - city.planeY) * H, (target[0] - city.planeX) * W);
    const start = getSiteFootprintWorkPoint(shape, angle, WORK_STANDOFF + metresToWorld(2));
    assert.ok(isPassablePlanePoint(map, ...start));
    const i = sim.spawnUnit({ role: ROLE.CIVILIAN, factionId: FID, x: start[0], y: start[1], exactPosition: true, eraIndex: ERA });
    assert.ok(i >= 0);
    const uid = sim.unitUid[i], spec = getEraRoleSpec(ROLE.CIVILIAN, ERA);
    const raster = getBaseMapRaster(map);
    const frame = {
        sim, state, sitesById, raster, dt: STEP_MS / 1000, terrainCost: raster.terrainCost, RW: raster.width, RH: raster.height,
        isCellPassable: (x, y) => isPassablePlanePoint(map, x, y),
        deferStateWrites: true, canCheckConversion: false, trainedWorkerThisTick: new Map(), enlistedCountThisTick: new Map(),
    };
    const unit = {
        i, fid: FID, spec, fMeta: { farmlandCount, farms: [] }, faction: state.factions[FID],
        counts: { civilian: 1, reclaiming: 0, trainingWorkers: 0, enlisting: 0 }, operationalSites: localSites, ownJobs: [],
        fIdx: sim.factionIdx[i],
    };
    state.battlefieldSummary = sim.buildSummarySnapshot();
    synchronizeLivingPopulation(state, sim);
    const ownership = () => Object.values(state.territories).map(item => [item.id, item.owner]);
    const opening = {
        map: map.seed, turn: state.turnSeed, season: state.turn.season, rng: sim.seed, cursor: sim._rngCursor,
        owner: ownership(),
        account: Object.values(state.totalWarSandbox.settlements.byId).map(town => [town.id, town.population, { ...town.storage }]),
        actor: [uid, sim.x[i], sim.y[i], sim.yaw[i]], order: { territory: REGION, city: city.id, plot: target, labourSec: 2.5 },
        cash: money(),
    };
    assert.equal(grain(), 0);
    let farm, firstBag;
    const trace = { releaseMs };
    const ledger = [];
    for (let ms = STEP_MS; ms <= END_MS; ms += STEP_MS) {
        state.simulationTimeMs = ms;
        sim.simTimeSec = ms / 1000;
        sim.stepCount++;
        sim._syncSiteSpatialCache(state);
        unit.ux = sim.x[i];
        unit.uy = sim.y[i];

        if (ms === releaseMs) {
            assert.equal(sim.taskState[i], TASK.IDLE);
            assert.equal(sim.cropRows.size, 0);
            assert.deepEqual([sim.x[i], sim.y[i], sim.yaw[i]], opening.actor.slice(1));
            assert.equal(sim._rngCursor, opening.cursor);
            assert.equal(money(), opening.cash);
            assert.ok(!farm && hasRoomForFieldRow(frame, unit));
            reserveReclamation(unit.counts, city);
            [sim.goalX[i], sim.goalY[i]] = target;
            sim.taskTargetSiteId[i] = city.id;
            sim.taskTimer[i] = opening.order.labourSec;
            sim.taskState[i] = TASK.CIV_RECLAIM_FARM;
        }
        stepSocietyCivilian(frame, unit);
        if (farm && !trace.claimMs && sim.taskState[i] === TASK.CIV_FARMING) {
            const row = sim.cropRows.get(farm.id).rows.find(row => row.uid === uid && row.worker === i);
            assert.ok(row && row.readyAt <= sim.simTimeSec && sim.taskTargetSiteId[i] === farm.id);
            assert.equal(row.intakeRegion, REGION);
            trace.claimMs = ms;
        }
        const carried = currentHarvest(sim, i);
        if (!firstBag && carried) {
            assert.equal(grain(), 0, 'packing is not stock or a receipt');
            assert.equal(warehouse().settlement.harvestReceipts, undefined);
            assert.equal(carried.siteId, farm.id);
            assert.equal(carried.regionId, REGION);
            assert.equal(carried.intakeRegion, REGION);
            firstBag = { id: carried.id, uid: carried.uid, amount: carried.amount };
            trace.bagMs = ms;
        }
        if (firstBag && !trace.contactMs && sim.taskState[i] === TASK.CIV_UNLOAD_HARVEST) trace.contactMs = ms;
        const reclaim = sim.pendingSocietyMutations.find(m => m.type === 'reclaim_farmland');
        const delivery = sim.pendingSocietyMutations.find(m => m.type === 'harvest_delivery');
        const stockBefore = (reclaim || delivery) && { ...warehouse().settlement.storage };
        const cashBefore = reclaim && money();
        flushPendingSocietyMutations(sim, state);
        if (reclaim) {
            assert.equal(farm, undefined, 'only the assigned field may be registered');
            assert.equal(reclaim.unitUid, uid);
            const [farmId] = sim.cropRows.keys();
            farm = sitesById[farmId];
            assert.ok(farm?.isReclaimedFarmland && farm.ownerFactionId === FID && farm.regionId === REGION,
                'land-use authority must accept the same exact target');
            assert.deepEqual([farm.planeX, farm.planeY], target);
            assert.equal(farm.builtAtMs, ms);
            assert.equal(money() - cashBefore, 0, 'ordinary civilian reclamation does not buy a strategic project');
            assert.deepEqual(warehouse().settlement.storage, stockBefore, 'no expense or stock credit for registration');
            unit.fMeta.farmlandCount++;
            unit.fMeta.farms.push(farm);
            const [row] = sim.cropRows.get(farmId).rows;
            assert.equal(row.sownAt, sim.simTimeSec);
            trace.farmId = farmId;
            trace.sowMs = ms;
            trace.readyMs = Math.round(row.readyAt * 1000);
        }
        if (delivery && !trace.creditMs) {
            assert.equal(delivery.harvestId, firstBag?.id);
            assert.equal(delivery.unitUid, firstBag?.uid);
            assert.equal(delivery.siteId, city.id);
            assert.equal(grain() - stockBefore.grain, firstBag.amount);
            assert.equal(currentHarvest(sim, i), null);
            assert.equal(warehouse().settlement.harvestReceipts.grain, firstBag.amount);
            trace.creditMs = ms;
            trace.receivedBy = delivery.siteId;
            trace.creditedGrain = firstBag.amount;
        }
        if (ms % ECONOMY_MS === 0) {
            state.battlefieldSummary = sim.buildSummarySnapshot();
            advanceEconomySimulation(state, { nowMs: ms, battlefield: sim });
            const town = warehouse().settlement;
            const row = state.totalWarSandbox.economy.bySettlementId[town.id];
            const { requested, used, unmet } = row.civilianProvision.food;
            assert.equal(row.production.grain, 0, 'grain is not strategic output made without a harvest');
            const receipts = row.harvestReceipts?.grain ?? 0;
            const milled = row.productionLines.inputConsumed.grain;
            if (receipts && !trace.firstLedgerMs) {
                assert.equal(receipts, firstBag?.amount, 'account first reports the one physical receipt');
                assert.equal(row.stockpileBefore.grain, receipts);
                assert.ok(milled > 0 && row.production.food > 0);
                assert.equal(used, requested, 'the first accounted load must become rations, not merely stock');
                trace.firstLedgerMs = ms;
                trace.firstLedger = { grainMilled: milled, foodMade: row.production.food, requested, used, unmet };
            }
            ledger.push({ ms, requested, used, unmet, receipts, milled });
        }
    }
    assert.ok(trace.creditMs && trace.firstLedgerMs, JSON.stringify({
        trace, task: sim.taskState[i], target: sim.taskTargetSiteId[i], taskTimer: sim.taskTimer[i], stock: grain(),
    }));
    assert.deepEqual(ownership(), opening.owner);
    return { opening, trace, ledger };
}

test('earlier start of the same eligible civilian reclamation lowers cumulative unmet rations before the delayed receipt', t => {
    const early = runTrial(EARLY_RELEASE_MS), late = runTrial(LATE_RELEASE_MS);
    t.diagnostic(JSON.stringify({ early: early.trace, late: late.trace }));
    assert.deepEqual(early.opening, late.opening);
    const measured = [early, late].map(({ trace, ledger }) => {
        assert.ok(trace.sowMs > trace.releaseMs);
        assert.equal(trace.readyMs - trace.sowMs, 48_000);
        assert.ok(trace.readyMs <= trace.claimMs && trace.claimMs < trace.bagMs && trace.bagMs < trace.contactMs
            && trace.contactMs < trace.creditMs && trace.creditMs <= trace.firstLedgerMs);
        // Fix the measurement window before looking at the outcome.
        const rows = ledger.filter(row => row.ms >= WINDOW_START_MS && row.ms <= WINDOW_END_MS);
        const sum = field => Number(rows.reduce((total, row) => total + row[field], 0).toFixed(2));
        return { rounds: rows.length, unmetRounds: rows.filter(row => row.unmet > 0).length, requested: sum('requested'),
            fed: sum('used'), unmet: sum('unmet'), receivedGrain: sum('receipts'), milledGrain: sum('milled') };
    });
    const [sooner, delayed] = measured;
    assert.deepEqual(early.ledger.filter(row => row.ms < early.trace.firstLedgerMs),
        late.ledger.filter(row => row.ms < early.trace.firstLedgerMs), 'no meal difference before real intake reaches the economy');
    assert.deepEqual([early.trace.farmId, early.trace.receivedBy, early.trace.creditedGrain],
        [late.trace.farmId, late.trace.receivedBy, late.trace.creditedGrain]);
    for (const stage of ['sowMs', 'readyMs', 'claimMs', 'bagMs', 'contactMs', 'creditMs', 'firstLedgerMs']) {
        assert.equal(late.trace[stage] - early.trace[stage], LATE_RELEASE_MS - EARLY_RELEASE_MS, stage);
    }
    assert.equal(sooner.rounds, 9);
    assert.equal(delayed.rounds, sooner.rounds);
    assert.equal(sooner.requested, delayed.requested);
    assert.equal(delayed.receivedGrain, 0, 'the late carrier cannot stock an earlier economy period');
    assert.ok(sooner.receivedGrain > 0 && sooner.milledGrain > 0);
    assert.equal(sooner.unmetRounds, 0);
    assert.equal(delayed.unmetRounds, delayed.rounds);
    assert.ok(delayed.unmet > sooner.unmet && sooner.fed > delayed.fed);
    t.diagnostic(JSON.stringify({ windowMs: [WINDOW_START_MS, WINDOW_END_MS], sooner, delayed }));
});
