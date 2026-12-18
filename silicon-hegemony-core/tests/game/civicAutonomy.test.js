import test from 'node:test';
import assert from 'node:assert/strict';
import { buildProceduralCampaignGameState } from '../../src/game/campaignMap/campaignGameInitializer.js';
import { BattlefieldSimulation } from '../../src/game/battlefield/battlefieldSim.js';
import { captureBattlefieldSnapshot, hydrateBattlefieldSnapshot } from '../../src/game/battlefield/simulation/battlefieldSnapshot.js';
import { executeAutonomyGoal, stepStrategicWorldObjectives } from '../../src/game/battlefield/autonomy/autonomyGoals.js';
import { civicProjectPaused, civicWorkDirective } from '../../src/game/battlefield/autonomy/civicWorkPolicy.js';
import { describeUnitTask, factionUnitTaskStatus } from '../../src/game/battlefield/autonomy/unitTaskStatus.js';
import { BATTLEFIELD_ROLES as ROLE, CARRY_KINDS as CARRY, SOCIETY_TASK_STATES as TASK } from '../../src/game/battlefield/battlefieldCatalog.js';
import { getSettlementCargoEndpoint } from '../../src/game/battlefield/logistics/settlementCargo.js';
import { workDistanceMetres } from '../../src/game/battlefield/logistics/workSupplyArea.js';
import { constructionCommitments, getSiteWorkCargo } from '../../src/game/battlefield/logistics/constructionCommitments.js';
import { civicDecision, civicWorkRouteKey, currentCivicDecision, recentlyUnreachableWorksite } from '../../src/game/battlefield/society/civicDecisions.js';
import { canTrainWorkforceAt } from '../../src/game/battlefield/society/workforceTraining.js';
import { advanceEconomySimulation } from '../../src/game/economyResourceSystem.js';
import { stepWorkerMaterialPickup, stepInterruptedWorkerMaterials } from '../../src/game/battlefield/society/workerMaterialMovement.js';
import { ROLE_SPEC_BY_CODE } from '../../src/game/battlefield/battlefieldCatalog.js';
import { buildCivicOffers } from '../../src/game/battlefield/society/civicDispatch.js';
import { claimWorkFacePoint, releaseIdleWorkStands, WORK_STANDOFF } from '../../src/game/battlefield/society/workerSiteContact.js';
import { incomingGrain } from '../../src/game/battlefield/society/harvestCapacity.js';
import { flushPendingSocietyMutations } from '../../src/game/battlefield/society/societyMutations.js';
import { withSandboxTerrainEdits } from '../../src/game/sovereignty/sovereigntyRaster.js';
import { metresToWorld, SANDTABLE_WORLD_W as W, SANDTABLE_WORLD_H as H } from '../../src/game/physicalScale.js';
import { getSiteFootprint, getSiteFootprintWorkPoint, siteFootprintDistance } from '../../src/game/sovereignty/worldSiteGeometry.js';

const OWNER = 'faction_1', OTHER = 'faction_2', TOWN = 'sector_001', DT = 0.05;

function world() {
    const state = buildProceduralCampaignGameState([{ name: 'Workshop', isHuman: true }, { name: 'Orchard', isHuman: false }], {
        startingEra: 'primitive', frontierFounding: false, pixelSandbox: true,
        regionCount: 48, archetype: 'coastal_rim', mapSeed: 'LEGACY-ROTATION-AUDIT',
    });
    const sim = new BattlefieldSimulation({ capacity: 48, seed: 2026 });
    sim.seeded = true;
    sim._lastSocietyConvertSec = 600;
    state.factions[OWNER].money = 20_000;
    const city = state.worldSites.byId['site:city:' + TOWN];
    const stock = () => getSettlementCargoEndpoint(state, TOWN).settlement.storage;
    Object.assign(stock(), { industrial_materials: 100, wood: 100, stone: 100, logs: 100 });
    const player = (fields, runtime = sim, fid = OWNER) => executeAutonomyGoal(runtime, state, fid,
        { type: 'SANDBOX_AUTONOMY_GOAL', ...fields }, { actor: 'player' });
    function build(priority, key) {
        const result = player({ kind: 'build_structures', territoryId: TOWN, siteKind: key === 'next' ? 'material_warehouse' : key === 'first' ? 'farmstead' : 'granary', count: 1,
            priority, deadlineSeconds: 300, requestId: 'create-' + key });
        assert.ok(result.ok, result.error);
        stepStrategicWorldObjectives(sim, state);
        const goal = sim.autonomyGoals.get(result.goalId);
        const id = goal.siteIds[0];
        assert.ok(id, goal.reason);
        return { goal, id, site: () => state.worldSites.byId[id] };
    }
    function spawn(role = ROLE.WORKER, x = city.planeX - .003, y = city.planeY) {
        const index = sim.spawnUnit({ role, factionId: OWNER, x, y, campaignMap: state.campaignMap, exactPosition: true });
        assert.ok(index >= 0);
        return index;
    }
    const tick = (runtime = sim, deferred = false) => {
        runtime._fixedStep(DT, state, { deferStateWrites: deferred });
        if (deferred) flushPendingSocietyMutations(runtime, state);
    };
    function until(done, seconds = 80, runtime = sim, deferred = false) {
        for (let step = 0; step < seconds / DT && !done(); step++) tick(runtime, deferred);
        assert.ok(done(), JSON.stringify({ simTime: runtime.simTimeSec, orders: [...runtime.workMaterialOrdersByUnit.values()] }));
    }
    const load = () => {
        const runtime = new BattlefieldSimulation({ capacity: sim.capacity });
        hydrateBattlefieldSnapshot(runtime, JSON.parse(JSON.stringify(captureBattlefieldSnapshot(sim))));
        return runtime;
    };
    return { state, sim, player, build, spawn, tick, until, load, stock };
}

test('战略施工优先级落到具体工地；在途原箱改送、读档、复工不重付', () => {
    const { state, sim, player, build, spawn, tick, until, load, stock } = world();
    const first = build(3, 'first'), next = build(1, 'next');
    assert.ok(workDistanceMetres(first.site(), next.site().planeX, next.site().planeY) < 52);
    const worker = spawn(), cargo = getSiteWorkCargo(first.site());
    assert.deepEqual(getSiteWorkCargo(next.site()), cargo);
    const keys = Object.keys(cargo);
    const amount = keys.reduce((sum, key) => sum + cargo[key], 0);
    const budget = sim.autonomyGoals.get(first.goal.id).moneyUsed;
    const opening = { ...stock() }, initial = first.site().buildProgress;
    until(() => sim.workMaterialOrdersByUnit.get(worker)?.stage === 'loaded');
    const order = sim.workMaterialOrdersByUnit.get(worker);
    assert.equal(order.targetSiteId, first.id);
    assert.equal(describeUnitTask(sim, state, worker).targetId, first.id);
    assert.equal(describeUnitTask(sim, state, worker).goalId, first.goal.id);
    assert.equal(describeUnitTask(sim, state, worker).decision.next, 'deliver_work_batch');
    assert.ok(factionUnitTaskStatus(sim, state, OTHER).every(task => task.uid !== sim.unitUid[worker]));
    assert.equal(sim.carryKind[worker], CARRY.MATERIALS);
    for (const key of keys) assert.equal(stock()[key], opening[key] - cargo[key]);

    const cancelled = player({ operation: 'cancel', goalId: first.goal.id, expectedRevision: 1, requestId: 'cancel-first' });
    assert.ok(cancelled.ok, cancelled.error);
    assert.equal(civicProjectPaused(sim, first.site()), true);
    assert.equal(civicWorkDirective(sim, first.site()), null);
    const pauseAt = sim.simTimeSec;
    tick(sim, true);
    assert.equal(sim.workMaterialOrdersByUnit.get(worker), order);
    assert.equal(order.stage, 'loaded');
    assert.equal(order.targetSiteId, next.id);
    assert.equal(order.redirectedFromSiteId, first.id);
    assert.equal(describeUnitTask(sim, state, worker).decision.reason, 'civic_order_withdrawn');
    assert.equal(describeUnitTask(sim, state, worker).decision.next, 'deliver_existing_batch');
    assert.equal(civicWorkDirective(sim, next.site()).id, next.goal.id);
    assert.deepEqual(constructionCommitments(state, sim, [first.site()]), new Map());
    for (const key of keys) assert.equal(stock()[key], opening[key] - cargo[key]);

    const restored = load();
    assert.equal(restored.workMaterialOrdersByUnit.get(worker).id, order.id);
    assert.equal(describeUnitTask(restored, state, worker).decision.previousTargetId, first.id);
    until(() => next.site().materialsStockUsed === amount, 85, restored, true);
    assert.equal(first.site().buildProgress, initial);
    assert.equal(first.site().materialsDelivered, 0);
    assert.equal(next.site().materialsDelivered, 1);
    assert.equal(restored.constructionBoxes.get(order.id)?.siteId, next.id);
    assert.equal(restored.carryKind[worker], CARRY.NONE);
    for (const key of keys) assert.equal(stock()[key], opening[key] - cargo[key]);

    const action = { operation: 'resume', goalId: first.goal.id, expectedRevision: 2, requestId: 'resume-first' };
    assert.equal(player(action, restored, OTHER).ok, false);
    assert.equal(player({ ...action, expectedRevision: 1 }, restored).ok, false);
    assert.equal(executeAutonomyGoal(restored, state, OWNER, { ...action, type: 'AUTONOMY_GOAL' }, { actor: 'agent' }).ok, false);
    const resumed = player(action, restored);
    assert.ok(resumed.ok, resumed.error);
    assert.equal(resumed.goal.revision, 3);
    assert.equal(resumed.goal.moneyUsed, budget);
    assert.ok(Math.abs(resumed.goal.pausedDurationSec - (restored.simTimeSec - pauseAt)) < 1e-6);
    assert.equal(player(action, restored).goal.revision, 3);
    assert.equal(civicProjectPaused(restored, first.site()), false);
    stepStrategicWorldObjectives(restored, state);
    until(() => first.site().materialsStockUsed === amount, 100, restored, true);
    assert.equal(first.site().materialsDelivered, 1);
    assert.equal(restored.autonomyGoals.get(first.goal.id).moneyUsed, budget);
});

test('撤回在待提交入账和实体交付之间发生时，只允许继续转送同一批货', () => {
    const { sim, state, player, build, spawn, tick, until, stock } = world();
    const first = build(3, 'first'), next = build(1, 'next');
    const worker = spawn(), opening = { ...stock() };
    const cargo = getSiteWorkCargo(first.site());
    let order;
    until(() => (order = sim.workMaterialOrdersByUnit.get(worker))?.stage === 'loaded');
    for (let n = 0; n < 100 / DT && order.stage !== 'committing'; n++) {
        sim._fixedStep(DT, state, { deferStateWrites: true });
        if (order.stage !== 'committing') flushPendingSocietyMutations(sim, state);
    }
    assert.equal(order.stage, 'committing');
    assert.equal(first.site().materialsDelivered, 0);
    const result = player({ operation: 'cancel', goalId: first.goal.id, expectedRevision: 1 });
    assert.ok(result.ok, result.error);
    flushPendingSocietyMutations(sim, state);
    assert.equal(order.stage, 'loaded');
    assert.equal(order.siteDrop, undefined);
    assert.equal(first.site().materialsDelivered, 0);
    tick(sim, true);
    assert.equal(order.targetSiteId, next.id);
    for (const [resource, quantity] of Object.entries(cargo)) assert.equal(stock()[resource], opening[resource] - quantity);
});

test('不相容的工地不会接手在途批次；撤回后原箱只能实体退仓一次', () => {
    const { sim, state, player, build, spawn, until, stock } = world();
    const first = build(3, 'return'), next = build(1, 'next');
    const worker = spawn(), opening = { ...stock() };
    const cargo = getSiteWorkCargo(first.site());
    assert.notDeepEqual(cargo, getSiteWorkCargo(next.site()));
    let order;
    until(() => (order = sim.workMaterialOrdersByUnit.get(worker))?.stage === 'loaded');
    const result = player({ operation: 'cancel', goalId: first.goal.id, expectedRevision: 1 });
    assert.ok(result.ok, result.error);
    until(() => order.stage === 'returning');
    assert.equal(order.targetSiteId, first.id);
    assert.equal(describeUnitTask(sim, state, worker).action, 'return_materials');
    until(() => !sim.workMaterialOrdersByUnit.has(worker), 75);
    assert.equal(first.site().materialsDelivered, 0);
    assert.equal(next.site().materialsDelivered, 0);
    for (const resource of Object.keys(cargo)) assert.equal(stock()[resource], opening[resource]);
    assert.equal(sim.carryKind[worker], CARRY.NONE);
});

test('新地形版本不沿用旧的不可达缓存，真实受阻后才改送其他有效工地', () => {
    const { state, sim, build, spawn, until, tick } = world();
    const first = build(3, 'first'), next = build(1, 'next');
    const worker = spawn();
    let order;
    until(() => (order = sim.workMaterialOrdersByUnit.get(worker))?.stage === 'loaded');
    const original = state.campaignMap.sandboxTerrainRevision ?? 0;
    sim._societyPathByUnit.set(worker, { unreachable: true, terrainRevision: original });
    state.campaignMap = withSandboxTerrainEdits(state.campaignMap, {});
    tick();
    assert.equal(order.targetSiteId, first.id);
    assert.equal(order.stage, 'loaded');
    assert.notEqual(sim._societyPathByUnit.get(worker)?.terrainRevision, original);
    sim._societyPathByUnit.set(worker, { unreachable: true, terrainRevision: state.campaignMap.sandboxTerrainRevision });
    tick();
    assert.equal(order.targetSiteId, next.id);
    assert.equal(describeUnitTask(sim, state, worker).decision.reason, 'work_route_cut');
});

test('同一工地的近邻优先、重复工单受限，反转遍历顺序和读档结果一致', () => {
    const { state, sim, build, spawn, load } = world();
    const job = build(2, 'deterministic');
    const { planeX: x, planeY: y } = job.site();
    const workers = [spawn(ROLE.WORKER, x + .016, y), spawn(ROLE.WORKER, x + .006, y),
        spawn(ROLE.WORKER, x + .009, y), spawn(ROLE.WORKER, x + .013, y)];
    const one = { ...job.site(), materialsRequired: 1 };
    const owners = new Map([[OWNER, { operationalSites: Object.values(state.worldSites.byId).filter(s => s.ownerFactionId === OWNER) }]]);
    const jobs = new Map([[OWNER, [{ site: one, mode: 'build', priority: 2 }]]]);
    const match = (runtime, order) => [...buildCivicOffers({ sim: runtime, state, jobAssignCount: new Map() },
        new Map([[OWNER, { freeWorkers: order }]]), owners, jobs)].map(([index, offer]) => [runtime.unitUid[index], offer.duty]);
    sim.stepCount = 1;
    const expected = match(sim, workers);
    assert.equal(expected.length, 1);
    assert.equal(expected[0][1], 'haul');
    assert.deepEqual(match(sim, [...workers].reverse()), expected);
    assert.deepEqual(match(load(), [...workers].reverse()), expected);
    const winner = workers.find(index => sim.unitUid[index] === expected[0][0]);
    civicDecision(sim, winner, { reason: 'work_route_cut', next: 'seek_available_work',
        targetId: job.id, routeRevision: civicWorkRouteKey(state) });
    assert.notEqual(match(sim, workers)[0][0], expected[0][0]);
    state.campaignMap = withSandboxTerrainEdits(state.campaignMap, {});
    assert.deepEqual(match(sim, workers), expected);
});

test('实体工位不能双占，换图或转岗马上释放，读档保留工位身份', () => {
    const { state, sim, build, spawn, load } = world();
    const job = build(2, 'work-face'), site = job.site();
    const a = spawn(), b = spawn();
    const shape = getSiteFootprint(site, { campaignMap: state.campaignMap, eraIndex: 0 });
    const frame = { sim, state, sitesById: state.worldSites.byId, isCellPassable: () => true };
    for (const i of [a, b]) {
        sim.taskState[i] = TASK.WORKER_HAUL_TO_SITE;
        sim.taskTargetSiteId[i] = site.id;
        sim.workMaterialOrdersByUnit.set(i, { stage: 'loaded' });
    }
    const p = getSiteFootprintWorkPoint(shape, 0, WORK_STANDOFF);
    const q = [...Array(16)].map((_, slot) => getSiteFootprintWorkPoint(shape, (slot + 1) * Math.PI / 8, WORK_STANDOFF))
        .find(point => workDistanceMetres({ planeX: p[0], planeY: p[1] }, ...point) > 1.10
            && siteFootprintDistance(shape, ...point) >= metresToWorld(.72)
            && siteFootprintDistance(shape, ...point) <= metresToWorld(.92));
    assert.ok(q, JSON.stringify({ p, shapeRadius: shape.radius, standOff: WORK_STANDOFF }));
    assert.equal(claimWorkFacePoint(frame, a, site, shape, ...p), true);
    assert.equal(claimWorkFacePoint(frame, b, site, shape, ...p), false);
    assert.equal(claimWorkFacePoint(frame, b, site, shape, ...q), true);
    const restored = load();
    assert.deepEqual([...restored.civicWorkStands], [...sim.civicWorkStands]);
    sim.taskState[a] = TASK.IDLE;
    releaseIdleWorkStands(frame);
    assert.equal(sim.civicWorkStands.has(a), false);
    assert.equal(claimWorkFacePoint(frame, b, site, shape, ...p), true);
    state.campaignMap.sandboxTerrainRevision = (state.campaignMap.sandboxTerrainRevision ?? 0) + 1;
    releaseIdleWorkStands(frame);
    assert.equal(sim.civicWorkStands.size, 0);
});

test('收粮预测只记有效己方在途和未起箱预留，同一垄不计两次', () => {
    const { state, sim, spawn } = world();
    const a = spawn(ROLE.CIVILIAN), b = spawn(ROLE.CIVILIAN);
    const farm = 'plot:test', store = 'site:city:' + TOWN;
    sim.taskTargetSiteId[a] = store;
    sim.taskTargetSiteId[b] = farm;
    sim.taskState[a] = TASK.CIV_HAUL_HARVEST;
    sim.taskState[b] = TASK.CIV_FARMING;
    sim.harvestLoads.set(a, { uid: sim.unitUid[a], factionId: OWNER, resource: 'grain', amount: 4, regionId: TOWN, siteId: farm });
    sim.cropRows.set(farm, { fid: OWNER, rows: [
        { worker: a, uid: sim.unitUid[a], expectedYield: 4, intakeRegion: TOWN },
        { worker: b, uid: sim.unitUid[b], expectedYield: 6, intakeRegion: TOWN },
    ] });
    sim.convoys.push({ factionId: OTHER, shipment: { targetTerritory: TOWN, cargo: { grain: 99 } } },
        { factionId: OTHER, shipment: { targetTerritory: TOWN, targetFactionId: OWNER, cargo: { grain: 5 } } },
        { factionId: OWNER, shipment: { targetTerritory: TOWN, constructionSiteId: 'other', cargo: { grain: 12 } } });
    assert.equal(incomingGrain(sim, state.worldSites.byId, OWNER).get(TOWN), 15);
    assert.equal(incomingGrain(sim, state.worldSites.byId, OWNER, a).get(TOWN), 11);
    const courier = describeUnitTask(sim, state, a);
    assert.equal(courier.targetId, store);
    assert.equal(courier.sourceId, farm);
    assert.equal(courier.phase, 'in_transit');
    sim.taskTargetSiteId[a] = null;
    assert.equal(describeUnitTask(sim, state, a).blockedReason, 'waiting_reachable_storage');
});


test('a physically stationary reserved pickup returns the exact unopened batch only once and backs off that site', () => {
    const { sim, state, build, spawn, until, stock } = world();
    const work = build(3, 'first'), i = spawn();
    const initial = { ...stock() }, cargo = getSiteWorkCargo(work.site());
    until(() => sim.workMaterialOrdersByUnit.get(i)?.stage === 'reserved');
    const order = sim.workMaterialOrdersByUnit.get(i);
    assert.ok(order.reservationKey);
    assert.equal(sim.carryKind[i], CARRY.NONE);
    const before = [sim.x[i], sim.y[i]];
    const warehouse = state.worldSites.byId[order.warehouseId];
    const shape = getSiteFootprint(warehouse, { campaignMap:state.campaignMap });
    const frame = { sim,state,dt:DT,deferStateWrites:true, isCellPassable:()=>false,
        terrainCost:[1],RW:1,RH:1,_footprints:new Map([[warehouse.id,shape]]), jobAssignCount:new Map([[work.id,1]]) };
    for(let n=0;n<900 && sim.workMaterialOrdersByUnit.has(i);n++){
        sim.simTimeSec+=DT; sim.stepCount++;
        stepWorkerMaterialPickup(frame,{i,spec:ROLE_SPEC_BY_CODE[ROLE.WORKER],fid:OWNER,ux:sim.x[i],uy:sim.y[i]},work.site(),ROLE_SPEC_BY_CODE[ROLE.WORKER].worldRadius);
        flushPendingSocietyMutations(sim,state);
    }
    assert.equal(sim.workMaterialOrdersByUnit.has(i),false);
    assert.equal(sim.taskState[i],TASK.IDLE);
    assert.equal(sim.carryKind[i],CARRY.NONE);
    assert.deepEqual([sim.x[i],sim.y[i]],before);
    assert.equal(currentCivicDecision(sim,i)?.reason,'work_approach_stalled');
    assert.ok(recentlyUnreachableWorksite(sim,state,i,work.id));
    assert.equal(work.site().materialsDelivered,0);
    for(const key of Object.keys(cargo)) assert.equal(stock()[key],initial[key]);
});


test('a civilian physically approaches a funded town to take a worker role and pays exactly once',()=>{
    const { sim,state,spawn,tick,stock }=world();
    const city=state.worldSites.byId['site:city:'+TOWN];
    tick(sim,true);
    const shape=sim._siteIndex.footprintsById.get(city.id);
    assert.ok(shape,'fixture must have actual town colliders');
    const attempt=getSiteFootprintWorkPoint(shape,Math.PI,metresToWorld(10.4));
    const near=getSiteFootprintWorkPoint(shape,Math.PI,metresToWorld(2.5));
    const i=spawn(ROLE.CIVILIAN,attempt[0],attempt[1]);
    const initialPosition=[sim.x[i],sim.y[i]];
    const money=state.factions[OWNER].money, wood=stock().wood;
    assert.ok(canTrainWorkforceAt(state,OWNER,city,TASK.CIV_TRAIN_WORKER));
    sim.taskState[i]=TASK.CIV_TRAIN_WORKER;
    sim.taskTargetSiteId[i]=city.id;
    sim.goalX[i]=near[0];sim.goalY[i]=near[1];
    tick(sim,true);
    assert.equal(sim.role[i],ROLE.CIVILIAN);
    assert.equal(state.factions[OWNER].money,money);
    for(let n=0;n<840&&sim.role[i]===ROLE.CIVILIAN;n++) tick(sim,true);
    assert.equal(sim.role[i],ROLE.WORKER,JSON.stringify({
        initialPosition,current:[sim.x[i],sim.y[i]],near,task:sim.taskState[i],cityStatus:city.status,
        distance:siteFootprintDistance(shape,sim.x[i],sim.y[i]),decision:currentCivicDecision(sim,i),
        route:sim._societyPathByUnit.get(i),
    }));
    assert.ok(Math.hypot((sim.x[i]-initialPosition[0])*W,(sim.y[i]-initialPosition[1])*H)>metresToWorld(.5));
    assert.equal(state.factions[OWNER].money,money-15);
    assert.equal(stock().wood,wood-1);
    assert.equal(sim.societyStats[OWNER].workersTrained,1);
});


test('a staffed granary gains milling capacity only after actual crate deliveries and completed labor',t=>{
    const {sim,state,build,spawn,tick,stock,until}=world();
    const b=build(3,'commission'), site=b.site(), before={...stock()}, cargo=getSiteWorkCargo(site);
    const needed=site.materialsRequired;
    const plan=sim.autonomyGoals.get(b.goal.id), cost=plan.moneyUsed;
    const pairedOutput=()=>{
        // Identical inputs for the before/after economic comparison; the clone
        // does not introduce goods into the real worksite or bypass a delivery.
        const testState=structuredClone(state), town=testState.totalWarSandbox.settlements.byId['settlement:'+TOWN];
        Object.assign(town.storage,{food:0,grain:40,power:60});
        advanceEconomySimulation(testState,{battlefield:sim,nowMs:10_000});
        const line=testState.totalWarSandbox.economy.bySettlementId[town.id].productionLines.lines.find(l=>l.type==='food_processing');
        return {slots:line.slots,in:line.inputConsumed.grain,out:line.output.food};
    };
    const during=pairedOutput();
    assert.equal(site.status,'constructing');
    for(let i=0;i<3;i++) spawn();
    until(()=>b.site().status==='operational',600,sim,true);
    const after=pairedOutput();
    assert.equal(b.site().materialsDelivered,needed);
    for(const [k,n] of Object.entries(cargo))assert.equal(stock()[k],before[k]-n*needed);
    assert.equal(sim.autonomyGoals.get(b.goal.id).moneyUsed,cost);
    assert.ok(after.slots>during.slots&&after.out>during.out&&after.in>during.in);
    assert.ok(after.out<=after.in);
    t.diagnostic(JSON.stringify({simSec:sim.simTimeSec,batches:needed,price:cost,during,after}));
});

test('stationary loaded civic freight retries its route then gives the original crate to another worksite, without a paper credit',()=>{
    const {sim,state,spawn,build,until,stock,load}=world();
    const first=build(3,'first'), next=build(1,'next'), i=spawn(), opening={...stock()};
    until(()=>sim.workMaterialOrdersByUnit.get(i)?.stage==='loaded');
    const order=sim.workMaterialOrdersByUnit.get(i), cargo=getSiteWorkCargo(first.site());
    const begin=sim.simTimeSec, before=[sim.x[i],sim.y[i]];
    const frame={sim,state,computeWorkPointForTarget:site=>[site.planeX,site.planeY]};
    const u={i,fid:OWNER,ux:before[0],uy:before[1],ownJobs:[{mode:'build',site:next.site()}]};
    const radius=ROLE_SPEC_BY_CODE[ROLE.WORKER].worldRadius;
    // A locked physical position with a reachable strategic route. Leave the real
    // pickup intact, and isolate arrival/settlement from this synthetic obstruction.
    sim._societyPathByUnit.set(i,{unreachable:false});
    let retryAt=null;
    for(let n=0;n<45 && order.targetSiteId===first.id;n++){
        sim.simTimeSec=begin+n;
        stepInterruptedWorkerMaterials(frame,u,first.site(),radius);
        if(!sim._societyPathByUnit.has(i) && retryAt===null)retryAt=n;
    }
    assert.equal(retryAt,16);
    assert.ok(sim.simTimeSec-begin>=34);
    assert.deepEqual([sim.x[i],sim.y[i]],before);
    assert.equal(order.targetSiteId,next.id);
    assert.equal(order.stage,'loaded');
    assert.equal(currentCivicDecision(sim,i).reason,'loaded_work_approach_stalled');
    assert.equal(sim.carryKind[i],CARRY.MATERIALS);
    assert.equal(next.site().materialsDelivered,0);
    for(const [k,n] of Object.entries(cargo))assert.equal(stock()[k],opening[k]-n);
    const restored=load();
    until(()=>next.site().materialsDelivered===1,90,restored,true);
    assert.equal(first.site().materialsDelivered,0);
    assert.equal(restored.constructionBoxes.get(order.id)?.siteId,next.id);
    for(const [k,n] of Object.entries(cargo))assert.equal(stock()[k],opening[k]-n);
});

test('stalled loaded worker holds the original box when no warehouse is reachable and credits only an actual later return',()=>{
    const {sim,state,spawn,build,until,stock,load}=world();
    const b=build(3,'return'), i=spawn(), opening={...stock()};
    until(()=>sim.workMaterialOrdersByUnit.get(i)?.stage==='loaded');
    const order=sim.workMaterialOrdersByUnit.get(i), cargo=getSiteWorkCargo(b.site()), start=sim.simTimeSec;
    const frame={sim,state}, u={i,fid:OWNER,ux:sim.x[i],uy:sim.y[i],ownJobs:[],operationalSites:[]};
    const radius=ROLE_SPEC_BY_CODE[ROLE.WORKER].worldRadius;
    for(let n=0;n<45;n++){
        sim.simTimeSec=start+n;
        stepInterruptedWorkerMaterials(frame,u,b.site(),radius);
    }
    assert.equal(order.stage,'returning');
    assert.equal(order.returnSiteId,null);
    assert.equal(sim.carryKind[i],CARRY.MATERIALS);
    assert.equal(b.site().materialsDelivered,0);
    for(const [k,n] of Object.entries(cargo))assert.equal(stock()[k],opening[k]-n);
    const restored=load();
    until(()=>!restored.workMaterialOrdersByUnit.has(i),100,restored,true);
    assert.equal(b.site().materialsDelivered,0);
    assert.equal(restored.carryKind[i],CARRY.NONE);
    for(const k of Object.keys(cargo))assert.equal(stock()[k],opening[k]);
});

test('a stalled reclamation replans onto a legal reachable plot and opens it only after physical arrival',()=>{
    const {sim,state,spawn,tick}=world();
    const city=state.worldSites.byId['site:city:'+TOWN];
    tick(sim,true);
    const shape=sim._siteIndex.footprintsById.get(city.id);
    assert.ok(shape);
    const origin=getSiteFootprintWorkPoint(shape,Math.PI,metresToWorld(10));
    const i=spawn(ROLE.CIVILIAN,origin[0],origin[1]);
    const initial=Object.keys(state.worldSites.byId).length;
    sim.taskState[i]=TASK.CIV_RECLAIM_FARM;
    sim.taskTargetSiteId[i]=city.id;
    [sim.goalX[i],sim.goalY[i]]=[city.planeX,city.planeY]; // Enclosed by the real city footprint.
    sim.taskTimer[i]=2.4;
    let reselected;
    for(let n=0;n<3000 && !sim.societyStats[OWNER]?.farmlandsReclaimed;n++){
        tick(sim,true);
        if(currentCivicDecision(sim,i)?.reason==='reclamation_plot_reselected'&&!reselected){
            reselected={x:sim.goalX[i],y:sim.goalY[i],at:sim.simTimeSec};
            assert.equal(Object.keys(state.worldSites.byId).length,initial);
            assert.ok(Math.hypot((sim.x[i]-reselected.x)*W,(sim.y[i]-reselected.y)*H)>metresToWorld(.2));
        }
    }
    assert.ok(reselected,JSON.stringify({decision:currentCivicDecision(sim,i),at:sim.simTimeSec,task:sim.taskState[i],
        goal:[sim.goalX[i],sim.goalY[i]],timer:sim.taskTimer[i],worker:[sim.x[i],sim.y[i]]}));
    const field=Object.values(state.worldSites.byId).find(site=>site.kind==='farmland'
        && site.ownerFactionId===OWNER && Math.hypot((site.planeX-reselected.x)*W,(site.planeY-reselected.y)*H)<metresToWorld(.5));
    assert.ok(field,JSON.stringify({reselected,decision:currentCivicDecision(sim,i),at:sim.simTimeSec,task:sim.taskState[i],
        goal:[sim.goalX[i],sim.goalY[i]],timer:sim.taskTimer[i],worker:[sim.x[i],sim.y[i]]}));
    assert.equal(sim.societyStats[OWNER].farmlandsReclaimed,1);
    assert.ok(sim.simTimeSec>reselected.at+2);
});
