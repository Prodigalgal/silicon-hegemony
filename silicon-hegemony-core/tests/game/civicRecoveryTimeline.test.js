import assert from 'node:assert/strict';
import test from 'node:test';
import { RealtimeSimulationEngine } from '../../src/engine/RealtimeSimulationEngine.js';
import { ACTION_TYPES as ACTION } from '../../src/game/constants.js';
import { buildProceduralCampaignGameState } from '../../src/game/campaignMap/campaignGameInitializer.js';
import { BATTLEFIELD_ROLES as ROLE, SOCIETY_TASK_STATES as TASK } from '../../src/game/battlefield/battlefieldCatalog.js';
import { disposeBattlefieldSimulation, getBattlefieldSimulation } from '../../src/game/battlefield/battlefieldRegistry.js';
import { recordMedicalTrauma } from '../../src/game/battlefield/simulation/medicalWounds.js';
import { districtRecoveryNeeds, humanCareSnapshot, sampleRegionalRecovery } from '../../src/game/battlefield/simulation/humanCostLedger.js';
import { dispatchSettlementSupplyOrder } from '../../src/game/battlefield/logistics/settlementFreightDispatch.js';
import { queueTransportVehicleBuild } from '../../src/game/battlefield/transportFleet.js';
import { constructWorldSiteAtPoint, damageWorldSite, findNonOverlappingSiteSpot } from '../../src/game/sovereignty/worldSites.js';
import { querySovereigntyAtPlane } from '../../src/game/sovereignty/sovereigntyField.js';
import { getSiteFootprint, getSiteFootprintWorkPoint } from '../../src/game/sovereignty/worldSiteGeometry.js';
import { metresToWorld } from '../../src/game/physicalScale.js';
import { buildSavePayload } from '../../src/services/saveGameStorage.js';
import gameReducer, { gameLoadedFromSave, setPaused } from '../../src/store/gameSlice.js';

const OWNER = 'faction_1', SOURCE = 'sector_001', DISTRICT = 'sector_002';
const STEP_MS = 250, HORIZON_SEC = 240, DELAY_SEC = 132, LOAD_SEC = 60;
const stocks = (state, region) => state.totalWarSandbox.settlements.byId['settlement:' + region].storage;
const town = (state, region) => state.worldSites.byId['site:city:' + region];
const compact = (value) => Number(value.toFixed(3));

function aftermathFixture(t, branch) {
    const engine = new RealtimeSimulationEngine();
    const initial = buildProceduralCampaignGameState([
        { name: 'Haven', isHuman: true }, { name: 'Orchard', isHuman: false },
    ], {
        pixelSandbox: true, startingEra: 'modern', frontierFounding: false,
        regionCount: 48, archetype: 'coastal_rim', mapSeed: 'LEGACY-ROTATION-AUDIT',
    });
    initial.battlefieldSessionId = 'bf_humanitarian_recovery_comparison_' + branch;
    let state = engine.initializeState(initial);
    let sim = getBattlefieldSimulation(state.battlefieldSessionId);
    t.after(() => disposeBattlefieldSimulation(state.battlefieldSessionId));
    state.aiControls = { llmStrategyEnabled: false, worldAutonomyEnabled: false, localFactionPlannerEnabled: false };
    sim._lastSocietyConvertSec = 1000;
    // Keep the authoritative settlement-supply pass active in both branches.
    // Freeze background civilization/formation conversion for the fixture.
    sim._lastAutoLogisticsSec = 1000;
    for (let i = 0; i < sim.capacity; i += 1) {
        if (sim.alive[i]) sim.killUnit(i, -1);
    }
    sim.aliveListLen = 0;
    sim.humanCostByFaction.clear();
    state.factions[OWNER].money = 20000;
    for (const id of state.totalWarSandbox.settlements.byFactionId[OWNER]) {
        const row = state.totalWarSandbox.settlements.byId[id];
        Object.assign(row.storage, {
            medicine: row.territoryId === SOURCE ? 60 : 0,
            food: row.territoryId === SOURCE ? 124 : row.territoryId === DISTRICT ? 56 : 44,
            // The disaster exhausted local medical inputs. Only the source can supply relief medicine.
            industrial_materials: row.territoryId === DISTRICT ? 0 : 100, wood: 100, stone: 100, fuel: 100,
        });
    }
    const city = town(state, DISTRICT);
    const place = (kind, dx, dy) => {
        const spot = findNonOverlappingSiteSpot(state, { factionId: OWNER, kind,
            desiredX: city.planeX + dx, desiredY: city.planeY + dy, existingSites: state.worldSites.byId,
            startRingWorld: 0.1, maxRingWorld: 6, ringStepWorld: .25,
            acceptSpot: (x, y) => querySovereigntyAtPlane(state, x, y).regionId === DISTRICT });
        assert.ok(spot, kind);
        const result = constructWorldSiteAtPoint(state, { factionId: OWNER, kind,
            planeX: spot[0], planeY: spot[1], chargeCost: false, immediateOperational: true });
        assert.ok(result.ok, kind + ': ' + result.error);
        assert.equal(result.site.regionId, DISTRICT);
        return result.site;
    };
    const clinic = place('hospital', .024, .008);
    const home = place('residential_block', -.024, .010);
    const farm = place('farmstead', -.025, -.018);
    assert.equal(damageWorldSite(state, home.id, 10000).destroyed, true);
    const workpoint = (site, metres) => getSiteFootprintWorkPoint(getSiteFootprint(site, {
        campaignMap: state.campaignMap, eraIndex: 3,
    }), .32, metresToWorld(metres));
    const spawn = (role, [x, y]) => {
        const i = sim.spawnUnit({ factionId: OWNER, role, x, y, campaignMap: state.campaignMap,
            exactPosition: true, ignoreFactionLimit: true });
        assert.ok(i >= 0);
        sim.aliveIndices[sim.aliveListLen++] = i;
        return i;
    };
    const patient = spawn(ROLE.WORKER, workpoint(clinic, 4));
    const patientUid = sim.unitUid[patient];
    sim.homeSiteId[patient] = home.id;
    sim.hp[patient] = sim.maxHp[patient] * .43;
    const wound = recordMedicalTrauma(sim, patient, sim.maxHp[patient] * .57);
    assert.ok(wound);
    wound.fieldKit = 0;
    wound.requested = true;
    spawn(ROLE.MEDIC, workpoint(clinic, 5));
    spawn(ROLE.MEDIC, workpoint(clinic, 7));
    for (let n = 0; n < 5; n++) spawn(ROLE.WORKER, workpoint(city, 8 + n));
    const resident = spawn(ROLE.CIVILIAN, workpoint(city, 3));
    const residentUid = sim.unitUid[resident];
    sim.homeSiteId[resident] = home.id;
    // Start after a noncombat site failure, with a survivor already at the
    // assembly point. The normal shelter release logic owns the return to work.
    sim.taskState[resident] = TASK.CIV_FLEE_REFUGE;
    const [farmX, farmY] = workpoint(farm, 2);
    sim.civilianRefuges.set(resident, {
        uid: residentUid, factionId: OWNER, siteId: city.id, slot: 0, room: false, phase: 'assembly',
        target: [sim.x[resident], sim.y[resident]], dangerAt: 0, sampleAt: 0, rescanAt: 0,
        suspended: { task: TASK.CIV_FARMING, siteId: farm.id, goalX: farmX, goalY: farmY },
    });
    assert.ok(queueTransportVehicleBuild(sim, state, OWNER, 'road', {
        count: 2, immediate: true, chargeCost: false,
    }).ok);
    // Record the real initial loss through the same sampler used by the UI.
    sim._lastStateRef = state;
    sampleRegionalRecovery(sim, state);
    const read = () => humanCareSnapshot(sim, state, OWNER, DISTRICT);
    assert.ok(read().needs.some(need => need.reason === 'recovery_rebuild_housing'));

    function orderRelief() {
        const housing = districtRecoveryNeeds(sim, state, OWNER, DISTRICT).find(need => need.siteKind === 'residential_block');
        assert.ok(housing, JSON.stringify(read().needs));
        state = engine.submitPlayerOperations(state, OWNER, [
            ...[['medicine', 12], ['food', 72]].map(([resourceType, stockTarget]) => ({
                type: ACTION.SANDBOX_AUTONOMY_GOAL, kind: 'stockpile_target', territoryId: DISTRICT,
                resourceType, stockTarget, priority: resourceType === 'medicine' ? 3 : 2, cargoBudget: 96,
            })),
            { type: ACTION.SANDBOX_AUTONOMY_GOAL, territoryId: DISTRICT, kind: housing.kind,
                siteKind: housing.siteKind, count: housing.count, priority: housing.priority, moneyBudget: 5000 },
        ]);
        assert.equal(state.playerOperationFeedback.accepted, 3, JSON.stringify(state.playerOperationFeedback));
    }

    function reload() {
        const before = read();
        const save = JSON.parse(JSON.stringify(buildSavePayload({ state: { game: { game: state } } })));
        disposeBattlefieldSimulation(state.battlefieldSessionId);
        state = gameReducer(gameReducer(undefined, gameLoadedFromSave(save)), setPaused(false)).game;
        sim = getBattlefieldSimulation(state.battlefieldSessionId);
        assert.ok(sim);
        sim._lastAutoLogisticsSec = sim._lastSocietyConvertSec = 1000;
        assert.equal(sim.unitUid[patient], patientUid);
        assert.equal(sim.unitUid[resident], residentUid);
        assert.deepEqual(read().recovery[DISTRICT], before.recovery[DISTRICT]);
    }

    function report() {
        const snapshot = read();
        const summary = snapshot.recovery[DISTRICT].at(-1);
        const receipts = (sim.settlementShipmentHistory[OWNER] ?? []).filter(entry => entry.targetTerritory === DISTRICT
            && entry.status === 'delivered');
        const residency = Object.values(state.worldSites.byId).filter(site => site.kind === 'residential_block'
            && site.status === 'operational' && site.ownerFactionId === OWNER && site.regionId === DISTRICT).length;
        const consume = snapshot.recent.find(event => event.kind === 'resources' && event.admissionMedicine > 0);
        const recovery = snapshot.recent.find(event => event.kind === 'recovered' && event.group === 'civilians');
        return { summary, receipts: receipts.map(({ settledAtSec, deliveredCargo }) => ({ atSec: compact(settledAtSec), ...deliveredCargo })),
            cases: snapshot.civilians, costs: [snapshot.admissionMedicine, snapshot.admissionFood], residency,
            food: compact(stocks(state, DISTRICT).food), medicine: compact(stocks(state, DISTRICT).medicine),
            firstAdmittedAt: consume?.atSec ?? null, recoveredAt: recovery?.atSec ?? null,
            histories: snapshot.recovery[DISTRICT], currentHorizonSec: state.simulationTimeMs / 1000,
            goals: [...sim.autonomyGoals.values()].map(goal => ({ kind:goal.kind, resource:goal.resourceType,
                status:goal.status, reason:goal.reason, sites: goal.siteIds?.map(id => ({id, progress:state.worldSites.byId[id]?.buildProgress, status:state.worldSites.byId[id]?.status})) })),
        };
    }

    return { orderRelief, reload, report, read, get sim() { return sim; }, get state() { return state; }, resident,
        tick() { state = engine.advanceSimulation(state, STEP_MS); },
    };
}

function runTimeline(t, branch, operationSec, reload = false) {
    const scene = aftermathFixture(t, branch);
    const opening = scene.read().recovery[DISTRICT][0];
    let leftRefugeSec = null;
    let resumedWorkSec = null;
    const harvestTasks = new Set([TASK.CIV_FARMING, TASK.CIV_LIFT_HARVEST, TASK.CIV_HAUL_HARVEST, TASK.CIV_UNLOAD_HARVEST]);
    for (let elapsedMs = 0; elapsedMs < HORIZON_SEC * 1000; elapsedMs += STEP_MS) {
        if (elapsedMs === operationSec * 1000) scene.orderRelief();
        if (reload && elapsedMs === LOAD_SEC * 1000) scene.reload();
        scene.tick();
        if (!scene.sim.civilianRefuges.has(scene.resident)) {
            leftRefugeSec ??= compact(scene.sim.simTimeSec);
            if (resumedWorkSec == null && harvestTasks.has(scene.sim.taskState[scene.resident])) {
                resumedWorkSec = compact(scene.sim.simTimeSec);
            }
        }
    }
    return { ...scene.report(), opening, leftRefugeSec, resumedWorkSec };
}

test('240 second post-disaster recovery: early relief and delayed relief start from the same town; cold load preserves the timeline', (t) => {
    const supported = runTimeline(t, 'early', 0, true);
    const delayed = runTimeline(t, 'delayed', DELAY_SEC, true);
    t.diagnostic(JSON.stringify({ supported, delayed }, (key, value) => key === 'histories' ? undefined : value));
    assert.deepEqual(supported.opening, delayed.opening);
    assert.equal(supported.currentHorizonSec, HORIZON_SEC);
    assert.equal(delayed.currentHorizonSec, HORIZON_SEC);
    assert.deepEqual({ injured: supported.cases.injured, unavailable: supported.opening.unavailable,
        housing: supported.opening.housingLevels, medicine: supported.opening.medicine },
    { injured: 1, unavailable: 2, housing: 0, medicine: 0 });
    for (const branch of [supported, delayed]) {
        const stamps = branch.histories.map(row => row.atSec);
        assert.deepEqual(stamps, Array.from({ length: 20 }, (_, index) => (index + 1) * 12));
        assert.ok(branch.leftRefugeSec >= 6 && branch.leftRefugeSec <= 30);
        assert.equal(branch.cases.deceased, 0);
    }

    const medicine = supported.receipts.find(row => row.medicine > 0);
    assert.equal(medicine?.medicine, 12);
    assert.ok(medicine.atSec > LOAD_SEC && medicine.atSec < DELAY_SEC);
    assert.ok(supported.histories.filter(row => row.atSec < medicine.atSec).every(row => row.medicine === 0));
    assert.ok(supported.histories.some(row => row.atSec >= medicine.atSec && row.medicine > 0));
    assert.ok(supported.receipts.some(row => row.food > 0 && row.atSec > LOAD_SEC));
    assert.ok(!delayed.receipts.some(row => row.medicine > 0));
    assert.equal(supported.cases.evacuated, 1);
    assert.equal(supported.cases.admitted, 1);
    assert.equal(supported.cases.recovered, 1);
    assert.ok(supported.firstAdmittedAt >= medicine.atSec && supported.recoveredAt <= HORIZON_SEC);
    assert.deepEqual(supported.costs, [2, 2]);
    assert.equal(delayed.cases.admitted, 0);
    assert.equal(delayed.cases.recovered, 0);
    assert.deepEqual(delayed.costs, [0, 0]);

    assert.equal(supported.residency, 1);
    assert.equal(delayed.residency, 0);
    assert.ok(supported.medicine > delayed.medicine);
    const receivedFood = branch => branch.receipts.reduce((total, receipt) => total + (receipt.food ?? 0), 0);
    assert.ok(receivedFood(supported) > receivedFood(delayed));
    assert.ok(supported.summary.working > delayed.summary.working);
    assert.ok(supported.resumedWorkSec >= supported.leftRefugeSec && supported.resumedWorkSec < DELAY_SEC);
    assert.equal(supported.summary.unavailable, 0);
    assert.equal(delayed.summary.unavailable, 1);
});

test('a no-extra-relief control still leaves refuge but does not fabricate housing, admissions or medicines', t => {
    const control = runTimeline(t, 'no-extra-relief', Infinity, true);
    t.diagnostic(JSON.stringify({seconds:control.currentHorizonSec,leftRefugeAt:control.leftRefugeSec,
        housing:control.residency,working:control.summary.working,cases:control.cases,
        unavailable:control.summary.unavailable,medicine:control.medicine,food:control.food,goals:control.goals}));
    assert.equal(control.currentHorizonSec,HORIZON_SEC);
    assert.ok(control.leftRefugeSec>=6 && control.leftRefugeSec<=30);
    assert.equal(control.residency,0);
    assert.equal(control.medicine,0);
    assert.equal(control.cases.admitted,0);
    assert.equal(control.cases.recovered,0);
    // Stabilization is not admission or recorded recovery. A stabilized
    // resident can stop being classed as unavailable without an inpatient stay.
    assert.equal(control.cases.injured,1);
    assert.equal(control.cases.stabilized,1);
    assert.equal(control.cases.deceased,0);
    assert.equal(control.summary.unavailable,0);
    assert.deepEqual(control.costs,[0,0]);
    assert.deepEqual(control.goals,[]);
    assert.ok(!control.receipts.some(row=>row.medicine>0));
});

test('real settlement freight keeps a clinic commitment, then ships on release', t=>{
    const engine=new RealtimeSimulationEngine();
    const state=engine.initializeState(buildProceduralCampaignGameState([
        {name:'Haven',isHuman:true},{name:'Orchard',isHuman:false},
    ],{pixelSandbox:true,startingEra:'modern',frontierFounding:false,
        regionCount:48,archetype:'coastal_rim',mapSeed:'LEGACY-ROTATION-AUDIT'}));
    const sim=getBattlefieldSimulation(state.battlefieldSessionId);
    t.after(()=>disposeBattlefieldSimulation(state.battlefieldSessionId));
    const city=town(state,SOURCE);
    const clinic={...city,id:'source-ward',kind:'hospital',level:1};
    state.worldSites.byId[clinic.id]=clinic;
    const spawn=role=>sim.spawnUnit({role, factionId:OWNER, x:city.planeX, y:city.planeY,
        campaignMap:state.campaignMap,exactPosition:true,ignoreFactionLimit:true});
    const medic=spawn(ROLE.MEDIC),patient=spawn(ROLE.CIVILIAN);
    assert.ok(medic>=0 && patient>=0);
    const job={phase:'carry',hospitalId:clinic.id,patient,patientUid:sim.unitUid[patient]};
    sim.medicalResponders.set(medic,{uid:sim.unitUid[medic],job});
    Object.assign(stocks(state,SOURCE),{medicine:2,fuel:100});
    stocks(state,DISTRICT).medicine=0;
    assert.ok(queueTransportVehicleBuild(sim,state,OWNER,'road',{count:1,immediate:true,chargeCost:false}).ok);
    const initialConvoys=sim.convoys.length;
    const send=()=>dispatchSettlementSupplyOrder(sim,state,OWNER,{
        originTerritory:SOURCE,targetTerritory:DISTRICT,resource:'medicine',amount:2,transportMode:'road',keepReserve:false});
    const blocked=send();
    assert.equal(blocked.reason,'no_available_stock_or_capacity',JSON.stringify(blocked));
    assert.equal(stocks(state,SOURCE).medicine,2);
    assert.equal(sim.convoys.length,initialConvoys);
    job.abandon=true;
    const accepted=send();
    assert.ok(accepted.ok,JSON.stringify(accepted));
    assert.equal(accepted.convoy.shipment.cargo.medicine,2);
    assert.equal(stocks(state,SOURCE).medicine,0);
    assert.equal(stocks(state,DISTRICT).medicine,0,'in-transit relief is not settlement stock');
});

test('motorized civilian freight pays real depot fuel as well as the shipped fuel',t=>{
    const engine=new RealtimeSimulationEngine();
    const state=engine.initializeState(buildProceduralCampaignGameState([
        {name:'Haven',isHuman:true},{name:'Orchard',isHuman:false},
    ],{pixelSandbox:true,startingEra:'modern',frontierFounding:false,
        regionCount:48,archetype:'coastal_rim',mapSeed:'LEGACY-ROTATION-AUDIT'}));
    const sim=getBattlefieldSimulation(state.battlefieldSessionId);
    t.after(()=>disposeBattlefieldSimulation(state.battlefieldSessionId));
    const initiator=stocks(state,SOURCE), receiver=stocks(state,DISTRICT);
    initiator.fuel=0;
    initiator.medicine=10;
    receiver.fuel=0;
    receiver.medicine=0;
    assert.ok(queueTransportVehicleBuild(sim,state,OWNER,'road',{count:1,immediate:true,chargeCost:false}).ok);
    const initial=sim.convoys.length;
    const options={originTerritory:SOURCE,targetTerritory:DISTRICT,amount:2,transportMode:'road',keepReserve:false};
    const run=(resource,other={})=>dispatchSettlementSupplyOrder(sim,state,OWNER,{...options,resource,...other});
    assert.ok(run('medicine',{routeQuote:true}).ok);
    assert.equal(sim.convoys.length,initial,'a route quote creates no truck or fuel');
    assert.equal(run('medicine').reason,'waiting_civic_transport_fuel');
    assert.equal(initiator.medicine,10);
    assert.equal(sim.convoys.length,initial);
    initiator.fuel=2;
    const loaded=run('fuel');
    assert.ok(loaded.ok,JSON.stringify(loaded));
    assert.equal(loaded.convoy.shipment.cargo.fuel,1);
    assert.equal(loaded.convoy.shipment.departureFuel,1);
    assert.equal(stocks(state,SOURCE).fuel,0);
    assert.equal(stocks(state,DISTRICT).fuel,0);
});
