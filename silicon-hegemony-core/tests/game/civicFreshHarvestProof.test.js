import assert from 'node:assert/strict';
import test from 'node:test';
import { buildProceduralCampaignGameState } from '../../src/game/campaignMap/campaignGameInitializer.js';
import { disposeBattlefieldSimulation } from '../../src/game/battlefield/battlefieldRegistry.js';
import { BattlefieldSimulation } from '../../src/game/battlefield/battlefieldSim.js';
import { BATTLEFIELD_ROLES as ROLE, CARRY_KINDS, SOCIETY_TASK_STATES as TASK } from '../../src/game/battlefield/battlefieldCatalog.js';
import { getEraRoleSpec } from '../../src/game/eraCatalog.js';
import { findNonOverlappingSiteSpot } from '../../src/game/sovereignty/worldSites.js';
import { getSiteFootprint, getSiteFootprintWorkPoint, siteFootprintDistance } from '../../src/game/sovereignty/worldSiteGeometry.js';
import { getBaseMapRaster } from '../../src/game/sovereignty/sovereigntyRaster.js';
import { ownsRegionPoint } from '../../src/game/battlefield/autonomy/strategicWorksites.js';
import { isPassablePlanePoint } from '../../src/game/battlefield/continuousPathfinding.js';
import { canWalkToWorkSite } from '../../src/game/battlefield/logistics/workSupplyArea.js';
import { getOperationalSettlementWarehouse, getSettlementCargoEndpoint } from '../../src/game/battlefield/logistics/settlementCargo.js';
import { resolveUnreservedStorageCap } from '../../src/game/economyResourceCatalog.js';
import { advanceEconomySimulation } from '../../src/game/economyResourceSystem.js';
import { claimCropRow, stepCropWork } from '../../src/game/battlefield/society/cropWork.js';
import { cropMaturity } from '../../src/game/battlefield/society/cropCycle.js';
import { currentHarvest } from '../../src/game/battlefield/society/harvestLoads.js';
import { stepHarvestDelivery } from '../../src/game/battlefield/society/harvestDelivery.js';
import { stepSocietyCivilian } from '../../src/game/battlefield/society/societyCivilians.js';
import { flushPendingSocietyMutations, queueOrApplyMutation } from '../../src/game/battlefield/society/societyMutations.js';
import { workerAtFace, WORK_STANDOFF } from '../../src/game/battlefield/society/workerSiteContact.js';

test('fresh civilian reclamation grows a real sack and credits only its legal destination once', t => {
    const fid = 'faction_1', era = 3, dt = 0.05;
    const state = buildProceduralCampaignGameState([{ name: 'Human', isHuman: true }, { name: 'Rules', isHuman: false }], {
        pixelSandbox: true, startingEra: 'modern', frontierFounding: false, regionCount: 48,
        archetype: 'continental', mapSeed: 'FRESH-TYPED-LEDGER-470CE01',
    });
    t.after(() => disposeBattlefieldSimulation(state.battlefieldSessionId));
    state.aiControls = { worldAutonomyEnabled: true, localFactionPlannerEnabled: false, llmStrategyEnabled: false };
    // Controlled deterministic roster: the already-ordered actor is placed
    // at legal contact points. This tests authority and custody, not journey time.
    const sim = new BattlefieldSimulation({ seed: 17, capacity: 64 });
    const sitesById = state.worldSites.byId;
    const origin = sitesById['site:city:sector_035'];
    const target = sitesById['site:city:sector_036'];
    const endpoint = site => getSettlementCargoEndpoint(state, site.regionId);
    const getStock = site => endpoint(site).settlement.storage;
    const getGrain = site => getStock(site).grain;
    const cap = site => {
        const { territory, settlement } = endpoint(site);
        return resolveUnreservedStorageCap('grain', settlement, territory);
    };
    for (const city of [origin, target]) assert.ok(getOperationalSettlementWarehouse(state, city.id, fid));
    const spot = findNonOverlappingSiteSpot(state, {
        factionId: fid, kind: 'farmland', existingSites: sitesById,
        desiredX: origin.planeX, desiredY: origin.planeY, requireOwnership: true,
        allowExactDesired: false, allowOccupyFarmland: false, maxRingWorld: 9,
        acceptSpot: (x, y) => ownsRegionPoint(state, fid, origin.regionId, x, y),
    });
    assert.ok(spot);
    assert.ok(canWalkToWorkSite(state.campaignMap, target, ...spot));
    const i = sim.spawnUnit({ role: ROLE.CIVILIAN, factionId: fid, x: spot[0], y: spot[1], exactPosition: true, eraIndex: era });
    assert.ok(i >= 0);
    const uid = sim.unitUid[i], spec = getEraRoleSpec(ROLE.CIVILIAN, era);
    const raster = getBaseMapRaster(state.campaignMap);
    const frame = {
        sim, state, sitesById, raster, dt, terrainCost: raster.terrainCost, RW: raster.width, RH: raster.height,
        isCellPassable: (x, y) => isPassablePlanePoint(state.campaignMap, x, y),
        deferStateWrites: true, canCheckConversion: false, trainedWorkerThisTick: new Map(), enlistedCountThisTick: new Map(),
    };
    const unit = {
        i, fid, spec, fMeta: { farmlandCount: 0, farms: [] }, faction: state.factions[fid],
        counts: { civilian: 1, trainingWorkers: 0, enlisting: 0 }, operationalSites: [origin, target], ownJobs: [],
        fIdx: sim.factionIdx[i], ux: sim.x[i], uy: sim.y[i],
    };
    const at = seconds => { sim.simTimeSec = seconds; state.simulationTimeMs = Math.round(seconds * 1000); sim.stepCount++; };
    const next = () => at(sim.simTimeSec + dt);
    const advance = fn => { next(); return fn(frame, unit, spec.worldRadius); };
    getStock(origin).grain = cap(origin); // Deliberately full: this town is not the receiver.
    const seededOriginGrain = getGrain(origin);
    getStock(target).grain = 0;
    const targetFoodBefore = getStock(target).food;

    at(10);
    [sim.goalX[i], sim.goalY[i]] = spot;
    sim.taskTargetSiteId[i] = origin.id;
    sim.taskState[i] = TASK.CIV_RECLAIM_FARM;
    sim.taskTimer[i] = dt / 2;
    const priorRev = state.worldSites.structureRevision;
    stepSocietyCivilian(frame, unit); // Normal arrival emits the authority mutation.
    const [reclaim] = sim.pendingSocietyMutations;
    assert.equal(reclaim?.type, 'reclaim_farmland');
    assert.equal(reclaim.unitUid, uid);
    assert.equal(sim.cropRows.size, 0, 'uncommitted work is not planted acreage');
    assert.equal(state.worldSites.structureRevision, priorRev);
    assert.equal(flushPendingSocietyMutations(sim, state), 1);
    assert.ok(state.worldSites.structureRevision > priorRev);
    const [fieldId] = [...sim.cropRows.keys()];
    const farm = sitesById[fieldId], planted = sim.cropRows.get(fieldId);
    assert.ok(farm?.isReclaimedFarmland);
    assert.equal(farm.ownerFactionId, fid);
    assert.equal(farm.regionId, origin.regionId);
    assert.equal(farm.builtAtMs, state.simulationTimeMs);
    assert.equal(planted.fid, fid);
    const readyAt = planted.rows[0].readyAt;
    assert.equal(planted.rows.length, 3);
    assert.equal(readyAt - 10, 48);
    assert.ok(planted.rows.every(row => row.worker === -1 && row.sownAt === 10 && row.readyAt === readyAt && readyAt > 10));
    unit.fMeta.farms = [farm]; // Isolate this reclaimed plot from the opening farmstead.
    unit.fMeta.farmlandCount = 1;

    at(readyAt - dt);
    assert.ok(cropMaturity(planted.rows[0], sim.simTimeSec) < 1);
    assert.equal(claimCropRow(frame, unit), false, 'available warehousing does not make an immature crop ready');
    getStock(target).grain = cap(target);
    at(readyAt);
    assert.equal(claimCropRow(frame, unit), false, 'mature grain is not harvested with both tested endpoints full');
    assert.equal(currentHarvest(sim, i), null);
    getStock(target).grain = 0;
    next();
    assert.equal(claimCropRow(frame, unit), true);
    const row = sim.cropRows.get(fieldId).rows.find(r => r.worker === i);
    assert.equal(row?.uid, uid);
    assert.equal(row.intakeRegion, target.regionId);
    assert.equal(getGrain(target), 0, 'a reservation is not stock');
    [sim.x[i], sim.y[i], sim.yaw[i]] = [row.x, row.y, row.yaw];
    for (let n = 0; n < 160 && !currentHarvest(sim, i); n++) advance(stepCropWork);
    const load = currentHarvest(sim, i);
    assert.ok(load?.amount > 0);
    assert.equal(load.uid, uid);
    assert.equal(load.siteId, fieldId);
    assert.equal(load.regionId, origin.regionId);
    assert.equal(load.intakeRegion, target.regionId);
    assert.notEqual(load.regionId, load.intakeRegion);
    assert.equal(sim.taskTargetSiteId[i], target.id);
    assert.equal(sim.societyStats[fid].grainHarvested, load.amount);
    assert.equal(row.sownAt, load.harvestedAt, 'lift starts a new growth cycle, not an instant second sack');
    assert.equal(advance(stepHarvestDelivery), undefined, 'at the field the carrier cannot settle the load');
    assert.equal(getGrain(target), 0);
    assert.equal(endpoint(target).settlement.harvestReceipts, undefined);

    const shape = getSiteFootprint(target, { campaignMap: state.campaignMap, eraIndex: era });
    const stand = getSiteFootprintWorkPoint(shape, 0, WORK_STANDOFF);
    const normal = {};
    siteFootprintDistance(shape, ...stand, normal);
    [sim.x[i], sim.y[i]] = stand;
    sim.yaw[i] = Math.atan2(-normal.x, -normal.y);
    sim.vx[i] = sim.vy[i] = 0;
    assert.ok(frame.isCellPassable(...stand));
    assert.ok(workerAtFace(shape, sim.x[i], sim.y[i], sim.yaw[i]));
    let delivery;
    for (let n = 0; n < 40 && !delivery; n++) delivery = advance(stepHarvestDelivery);
    assert.equal(delivery?.type, 'harvest_delivery');
    assert.equal(delivery.harvestId, load.id);
    assert.equal(delivery.unitUid, uid);
    assert.equal(delivery.siteId, target.id);
    assert.equal(sim.carryKind[i], CARRY_KINDS.GRAIN);
    assert.equal(getGrain(target), 0, 'even completed handling waits for authority commit');

    queueOrApplyMutation(sim, state, { ...delivery, harvestId: load.id + 1 }, true);
    assert.equal(flushPendingSocietyMutations(sim, state), 1);
    assert.equal(getGrain(target), 0, 'a receipt for a different sack must not pay');
    assert.equal(currentHarvest(sim, i)?.id, load.id);
    queueOrApplyMutation(sim, state, delivery, true);
    queueOrApplyMutation(sim, state, delivery, true);
    assert.equal(flushPendingSocietyMutations(sim, state), 2);
    assert.equal(getGrain(origin), seededOriginGrain);
    assert.equal(getGrain(target), load.amount);
    assert.equal(getStock(target).food, targetFoodBefore);
    assert.equal(sim.societyStats[fid].grainStored, load.amount);
    assert.equal(sim.societyStats[fid].harvestsDelivered, 1);
    assert.equal(currentHarvest(sim, i), null);
    assert.deepEqual(endpoint(target).settlement.harvestReceipts, { factionId: fid, grain: load.amount });

    const receivedSec = sim.simTimeSec;
    at(70);
    advanceEconomySimulation(state, { nowMs: state.simulationTimeMs, battlefield: sim });
    const account = () => state.totalWarSandbox.economy.bySettlementId[endpoint(target).settlement.id];
    assert.equal(account().stockpileBefore.grain, load.amount);
    assert.deepEqual(account().harvestReceipts, { grain: load.amount, food: 0 });
    assert.equal(account().production.grain, 0);
    assert.equal(endpoint(target).settlement.harvestReceipts, undefined);
    at(80);
    advanceEconomySimulation(state, { nowMs: state.simulationTimeMs, battlefield: sim });
    assert.equal(account().harvestReceipts, null, 'next economy period does not report the same receipt again');
    t.diagnostic(JSON.stringify({ firstReadySec: readyAt, carriedSec: load.harvestedAt, receivedSec,
        from: load.regionId, into: target.regionId, stampedGrain: load.amount }));
});
