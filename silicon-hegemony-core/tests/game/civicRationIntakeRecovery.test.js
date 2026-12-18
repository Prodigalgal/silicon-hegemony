import test from 'node:test';
import assert from 'node:assert/strict';
import { RealtimeSimulationEngine } from '../../src/engine/RealtimeSimulationEngine.js';
import { buildProceduralCampaignGameState } from '../../src/game/campaignMap/campaignGameInitializer.js';
import { getBattlefieldSimulation, disposeBattlefieldSimulation } from '../../src/game/battlefield/battlefieldRegistry.js';
import { findContinuousLandPath, isPassablePlanePoint } from '../../src/game/battlefield/continuousPathfinding.js';
import { BATTLEFIELD_ROLES } from '../../src/game/battlefield/battlefieldCatalog.js';
import { packHarvest, resumeHarvest } from '../../src/game/battlefield/society/harvestLoads.js';
import { beginHarvestDelivery } from '../../src/game/battlefield/society/harvestDelivery.js';
import { advanceEconomySimulation } from '../../src/game/economyResourceSystem.js';
import { recommendTownMilling } from '../../src/ai/strategy/planning/civilianMillingPlanning.js';
import { createLocalRuleCommandDecision } from '../../src/ai/strategy/localCommandPlanner.js';
import { ownsRegionPoint, stepConstructionObjective } from '../../src/game/battlefield/autonomy/strategicWorksites.js';
import { applyWorkerProgressToSite, findNonOverlappingSiteSpot } from '../../src/game/sovereignty/worldSites.js';
import { findNonOverlappingSiteSpot as chooseSpot } from '../../src/game/sovereignty/worldSites.js';
import { stepConstructionDispatch } from '../../src/game/battlefield/logistics/constructionDispatch.js';
import { getSiteWorkCargo } from '../../src/game/battlefield/logistics/constructionCommitments.js';
import { queueTransportVehicleBuild } from '../../src/game/battlefield/transportFleet.js';
import { dispatchSettlementSupplyOrder } from '../../src/game/battlefield/logistics/settlementSupplyOrders.js';

import { needsRationIntakeRecovery } from '../../src/game/civilianRationIntakePolicy.js';

const approx=(a,b)=>assert.ok(Math.abs(a-b)<.03,JSON.stringify({actual:a,expected:b}));

test('an owned inhabited district with a closed civic intake commissions a real replacement before it can receive a road delivery',t=>{
    const engine=new RealtimeSimulationEngine();
    let state=engine.initializeState(buildProceduralCampaignGameState(['Observer','Harbor','Valley','Heights']
        .map((name,i)=>({name,isHuman:i===0,aiExecutionMode:'local_rules'})),
        {pixelSandbox:true,startingEra:'silicon',frontierFounding:false,regionCount:48,
            archetype:'coastal_rim',mapSeed:'CIVIC-INTAKE-AUDIT-02'}));
    const sim=getBattlefieldSimulation(state.battlefieldSessionId);
    assert.ok(sim);
    t.after(()=>disposeBattlefieldSimulation(state.battlefieldSessionId));
    state.aiControls={worldAutonomyEnabled:false,localFactionPlannerEnabled:true,llmStrategyEnabled:false};
    const F='faction_3',region='sector_023';
    const sites=state.worldSites.byId,city=sites['site:city:'+region];
    const originalFaction=state.territories[region].owner;
    assert.equal(originalFaction,F);
    const donor=sites['site:city:sector_022'];
    assert.ok(donor?.ownerFactionId===F&&findContinuousLandPath(state.campaignMap,donor.planeX,donor.planeY,city.planeX,city.planeY).ok);
    const town=(regionId)=>state.totalWarSandbox.settlements.byId['settlement:'+regionId];
    Object.assign(city,{status:'ruined',ownerFactionId:null,hp:0});
    const pos=findNonOverlappingSiteSpot(state,{kind:'residential_block',factionId:F,existingSites:Object.values(sites),
        desiredX:city.planeX,desiredY:city.planeY,maxRingWorld:13,acceptSpot:(x,y)=>ownsRegionPoint(state,F,region,x,y)});
    assert.ok(pos);
    sites['fixture-housing']={...city,id:'fixture-housing',kind:'residential_block',ownerFactionId:F,
        planeX:pos[0],planeY:pos[1],status:'operational',hp:100,maxHp:100,buildProgress:1,level:1,isCapital:false};
    state.worldSites.structureRevision++;
    state.factions[F].money=15_000;
    for(const id of state.totalWarSandbox.settlements.byFactionId[F]) state.totalWarSandbox.settlements.byId[id].storage.food=95;
    Object.assign(town(region).storage,{food:0,grain:0,power:40,industrial_materials:40,wood:0,masonry:0});
    Object.assign(town(donor.regionId).storage,{food:100,grain:90,fuel:60,wood:50,stone:50,masonry:50,industrial_materials:50});
    const hardNoIntake=()=>dispatchSettlementSupplyOrder(sim,state,F,{originTerritory:donor.regionId,targetTerritory:region,
        transportMode:'road',resource:'grain',amount:8});
    assert.equal(hardNoIntake().reason,'no_receiving_site');
    advanceEconomySimulation(state,{nowMs:10000,battlefield:sim});
    const row=state.totalWarSandbox.economy.bySettlementId[town(region).id];
    assert.ok(row.civilianProvision.food.unmet>0);
    assert.equal(row.civilianProvision.food.fullMillCycles,0);
    assert.equal(town(region).storage.grain,0);
    const recommendation=recommendTownMilling(state,F,[]);
    assert.equal(recommendation?.siteKind,'granary','a ruined intake cannot ever satisfy a milling-saturation precondition');
    assert.equal(recommendation?.territoryId,region);
    assert.ok(!recommendTownMilling(state,F,[{kind:'build_structures',siteKind:'granary',territoryId:region}]));
    state.battlefieldSummary=sim.buildSummarySnapshot();
    const choice=createLocalRuleCommandDecision(F,state);
    assert.ok(choice.commandIntents.some(g=>g.siteKind==='granary'&&g.territoryId===region),JSON.stringify(choice.commandIntents));
    state=engine.submitAiDecision(state,F,{...choice,proposals:[]},{source:'local_rules'});
    const goal=[...sim.autonomyGoals.values()].find(g=>g.siteKind==='granary'&&g.territoryId===region);
    assert.ok(goal,JSON.stringify({civicChoice:choice.commandIntents.filter(g=>g.siteKind==='granary'),decision:Object.values(state.aiDecisionRecords??{}).filter(r=>r.factionId===F).map(r=>({rejected:r.rejected?.map(g=>g.reason??g.error??g.code)}))}));
    assert.deepEqual(stepConstructionObjective(sim,state,goal),['active','building_underway']);
    const warehouse=state.worldSites.byId[goal.siteIds[0]];
    assert.ok(warehouse&&warehouse.status==='constructing');
    assert.equal(hardNoIntake().reason,'no_receiving_site');
    assert.equal(state.territories[region].owner,F);
    assert.equal(town(region).storage.grain,0);
    // The decision was submitted through the normal AI entry above. Keep other
    // factions from starting a war during this construction-and-delivery scene.
    state.aiControls={...state.aiControls,localFactionPlannerEnabled:false};
    // Real project batches travel from the still-open donor, because the
    // target district has no operational construction depot at all.
    const poolPoint=chooseSpot(state,{kind:'motor_pool',factionId:F,existingSites:Object.values(state.worldSites.byId),
        desiredX:donor.planeX,desiredY:donor.planeY,maxRingWorld:13,
        acceptSpot:(x,y)=>ownsRegionPoint(state,F,donor.regionId,x,y)});
    assert.ok(poolPoint);
    const pool=state.worldSites.byId['fixture-supply-pool']={...donor,id:'fixture-supply-pool',kind:'motor_pool',isCapital:false,
        planeX:poolPoint[0],planeY:poolPoint[1],ownerFactionId:F,status:'operational',hp:100,maxHp:100};
    state.worldSites.structureRevision++;
    assert.ok(queueTransportVehicleBuild(sim,state,F,'road',{immediate:true,chargeCost:false,count:3,siteId:pool.id}).ok);
    const recipe=getSiteWorkCargo(warehouse);
    const stockBeforeDispatch=new Map(state.totalWarSandbox.settlements.byFactionId[F].map(id=>{
        const row=state.totalWarSandbox.settlements.byId[id];
        return [row.territoryId,{...row.storage}];
    }));
    assert.equal(warehouse.materialsDelivered,0);
    stepConstructionDispatch(sim,state);
    const construction=sim.convoys.find(v=>v.shipment?.constructionSiteId===warehouse.id);
    assert.ok(construction,'there must be a physical worksite shipment, not a delivery to the closed town counter');
    const {originTerritory}=construction.shipment;
    const beforeConstruction=stockBeforeDispatch.get(originTerritory);
    assert.ok(beforeConstruction);
    for(const [r,n] of Object.entries(construction.shipment.cargo))assert.equal(n,recipe[r]*construction.shipment.batches);
    for(const r of Object.keys(construction.shipment.cargo))assert.equal(town(originTerritory).storage[r],beforeConstruction[r]);
    state.realtime.lastEconomyTickMs=6_000_000;
    sim._lastAutoLogisticsSec=sim._lastSocietyConvertSec=sim._lastSettlementSupplyAtSec=6000;
    let buildReceipt;
    for(let tick=0;tick<6100&&!buildReceipt;tick++){
        state=engine.advanceSimulation(state,50);
        buildReceipt=(sim.settlementShipmentHistory[F]??[]).find(r=>r.convoyId===construction.id);
    }
    assert.deepEqual(buildReceipt?.deliveredCargo,construction.shipment.cargo,JSON.stringify({
        buildReceipt,status:construction.status,site:state.worldSites.byId[warehouse.id],
    }));
    const live=()=>state.worldSites.byId[warehouse.id];
    assert.equal(live().materialsDelivered,construction.shipment.batches);
    for(const [r,n] of Object.entries(construction.shipment.cargo))approx(town(originTerritory).storage[r],beforeConstruction[r]-n);
    for(let i=0;i<340&&live().status!=='operational';i++)assert.ok(applyWorkerProgressToSite(state,warehouse.id,
        {mode:'build_labor',power:2,nowSec:sim.simTimeSec+1+i,workerFactionId:F}).ok);
    assert.equal(live().status,'operational');
    assert.ok(!recommendTownMilling(state,F,[]));
    const dispatched=hardNoIntake();
    assert.ok(dispatched.ok,JSON.stringify(dispatched));
    assert.equal(dispatched.convoy.targetSiteId,warehouse.id);
    assert.equal(town(region).storage.grain,0);
    state.realtime.lastEconomyTickMs=6_000_000;
    sim._lastAutoLogisticsSec=sim._lastSocietyConvertSec=sim._lastSettlementSupplyAtSec=6000;
    const grainAtDispatch=town(region).storage.grain;
    const harvestAtDispatch=town(region).harvestReceipts?.grain ?? 0;
    let receipt;
    for(let tick=0;tick<5100&&!receipt;tick++){
        state=engine.advanceSimulation(state,50);
        receipt=(sim.settlementShipmentHistory[F]??[]).find(r=>r.convoyId===dispatched.convoy.id);
    }
    assert.deepEqual(receipt?.deliveredCargo,{grain:8},JSON.stringify({receipt,status:dispatched.convoy.status}));
    const fieldReceipts=(town(region).harvestReceipts?.grain ?? 0)-harvestAtDispatch;
    t.diagnostic(JSON.stringify({road:receipt.deliveredCargo.grain,fieldReceipts,grainAtDispatch,closing:town(region).storage.grain}));
    approx(town(region).storage.grain-grainAtDispatch,8+fieldReceipts);
    state.realtime.lastEconomyTickMs=0;
    advanceEconomySimulation(state,{nowMs:30000,battlefield:sim});
    const next=state.totalWarSandbox.economy.bySettlementId[town(region).id];
    assert.ok(next.production.food>0&&next.consumed.food>0);
    assert.ok(next.productionLines.lines.find(l=>l.type==='food_processing').inputConsumed.grain>0);
    t.diagnostic(JSON.stringify({constructionReceipts:buildReceipt.deliveredCargo,physicallyUnloaded:receipt.deliveredCargo.grain,foodProduced:next.production.food,foodConsumed:next.consumed.food}));
});
test('a carried grain sack may choose its recovering origin district on a route retry, then credits the new granary once',t=>{
    const engine=new RealtimeSimulationEngine();
    let state=engine.initializeState(buildProceduralCampaignGameState(['Observer','Harbor','Valley','Heights']
        .map((name,i)=>({name,isHuman:i===0,aiExecutionMode:'local_rules'})),{
        pixelSandbox:true,startingEra:'silicon',frontierFounding:false,regionCount:48,
        archetype:'coastal_rim',mapSeed:'CIVIC-INTAKE-AUDIT-02',
    }));
    const sim=getBattlefieldSimulation(state.battlefieldSessionId);
    assert.ok(sim);
    t.after(()=>disposeBattlefieldSimulation(state.battlefieldSessionId));
    state.aiControls={worldAutonomyEnabled:false,localFactionPlannerEnabled:false,llmStrategyEnabled:false};
    const F='faction_3',region='sector_023',other='sector_022';
    const sites=state.worldSites.byId,city=sites['site:city:'+region],distant=sites['site:city:'+other];
    assert.equal(state.territories[region].owner,F);
    assert.equal(distant.ownerFactionId,F);
    const town=id=>state.totalWarSandbox.settlements.byId['settlement:'+id];
    Object.assign(town(region).storage,{grain:0,food:0,power:40});
    Object.assign(town(other).storage,{grain:20,food:90});
    Object.assign(city,{status:'ruined',ownerFactionId:null,hp:0});
    function site(kind,anchor,key){
        const xy=findNonOverlappingSiteSpot(state,{kind,factionId:F,existingSites:Object.values(sites),
            desiredX:anchor.planeX,desiredY:anchor.planeY,maxRingWorld:12,
            acceptSpot:(x,y)=>ownsRegionPoint(state,F,region,x,y)});
        assert.ok(xy,key);
        const s={...city,id:key,kind,ownerFactionId:F,status:'operational',hp:100,maxHp:100,buildProgress:1,
            planeX:xy[0],planeY:xy[1],level:1,isCapital:false};
        sites[key]=s;
        state.worldSites.structureRevision++;
        return s;
    }
    const field=site('farmland',city,'fixture-023-harvest-plot');
    const farmer=sim.spawnUnit({factionId:F,role:BATTLEFIELD_ROLES.CIVILIAN,x:field.planeX,y:field.planeY,
        campaignMap:state.campaignMap,ignoreFactionLimit:true});
    assert.ok(farmer>=0);
    const unit={i:farmer,fid:F,spec:{harvestMult:1}};
    const load=packHarvest(sim,unit,field,{yield:9,intakeRegion:other});
    assert.ok(load);
    const frame={sim,state,sitesById:sites,isCellPassable:(x,y)=>isPassablePlanePoint(state.campaignMap,x,y)};
    unit.operationalSites=[distant];
    beginHarvestDelivery(frame,unit,.075,load);
    assert.equal(sim.taskTargetSiteId[farmer],distant.id);
    assert.equal(town(region).storage.grain,0);
    advanceEconomySimulation(state,{nowMs:10000,battlefield:sim});
    assert.ok(state.totalWarSandbox.economy.bySettlementId[town(region).id].civilianProvision.food.unmet>0);
    const remoteGrainBefore=town(other).storage.grain;
    const granary=site('granary',field,'fixture-023-reopened-intake');
    // Retry the same live sack, as after a deferral or reload. Do not
    // hijack a still-valid active unload just because another door opened.
    resumeHarvest(sim,farmer);
    unit.operationalSites=[distant,granary];
    beginHarvestDelivery(frame,unit,.075,load);
    assert.equal(sim.taskTargetSiteId[farmer],granary.id);
    assert.equal(load.intakeRegion,region);
    assert.equal(town(region).storage.grain,0);
    state.realtime.lastEconomyTickMs=6_000_000;
    sim._lastAutoLogisticsSec=sim._lastSocietyConvertSec=sim._lastSettlementSupplyAtSec=6000;
    for(let i=0;i<4200 && sim.harvestLoads.has(farmer);i++)state=engine.advanceSimulation(state,50);
    assert.ok(!sim.harvestLoads.has(farmer),JSON.stringify({target:sim.taskTargetSiteId[farmer],live:sim.harvestLoads.get(farmer)}));
    approx(town(region).storage.grain,9);
    approx(town(other).storage.grain,remoteGrainBefore);
    for(let i=0;i<60;i++)state=engine.advanceSimulation(state,50);
    approx(town(region).storage.grain,9);
    t.diagnostic(JSON.stringify({sameSackId:load.id,harvestReceivedLocally:town(region).storage.grain,lost:0}));
});

test('an owned hungry district losing its last commissioned home can still request a real ration intake', t => {
    const engine = new RealtimeSimulationEngine();
    const state = engine.initializeState(buildProceduralCampaignGameState(
        ['Observer','Harbor','Valley','Heights'].map((name,i) => ({name,isHuman:i===0,aiExecutionMode:'local_rules'})),
        {pixelSandbox:true,startingEra:'silicon',frontierFounding:false,regionCount:48,
            archetype:'coastal_rim',mapSeed:'CIVIC-INTAKE-AUDIT-02'}));
    const sim = getBattlefieldSimulation(state.battlefieldSessionId);
    t.after(() => disposeBattlefieldSimulation(state.battlefieldSessionId));
    const faction = 'faction_3', region = 'sector_023';
    const sites = state.worldSites.byId;
    const city = sites['site:city:'+region];
    const settlements = state.totalWarSandbox.settlements;
    const town = settlements.byId[settlements.byTerritoryId[region]];
    assert.equal(state.territories[region].owner, faction);
    for (const id of settlements.byFactionId[faction]) settlements.byId[id].storage.food = 95;
    Object.assign(town.storage,{food:0,grain:0});
    Object.assign(city,{status:'ruined',ownerFactionId:null,hp:0});
    // The actual loss path clears ownerFactionId; both the milling planner
    // and priority coordinator pass lists filtered by the *current* owner.
    const home = sites['test-lost-home'] = {
        id:'test-lost-home',kind:'residential_block',regionId:region,status:'ruined',hp:0,
        ownerFactionId:null,formerOwnerFactionId:faction,housingOpenedAtMs:10000,housingLostAtMs:31000,
    };
    state.worldSites.structureRevision++;
    state.factions[faction].money = 15000;
    for (const nowMs of [40000,50000]) {
        state.simulationTimeMs = nowMs;
        advanceEconomySimulation(state,{nowMs,battlefield:sim});
        assert.ok(state.totalWarSandbox.economy.bySettlementId[town.id].civilianProvision.food.unmet > 0);
    }
    const recommend = (active=[]) => recommendTownMilling(state,faction,active);
    const request = recommend();
    assert.equal(request?.siteKind,'granary','a lost, commissioned home must not disappear from the intake recovery decision');
    assert.equal(request.territoryId,region);
    assert.ok(!recommend([{kind:'build_structures',siteKind:'granary',territoryId:region}]));
    const budget = state.factions[faction].money;
    state.factions[faction].money = 0;
    assert.ok(!recommend(),'never bypass construction funding');
    state.factions[faction].money = budget;

    const row = state.totalWarSandbox.economy.bySettlementId[town.id];
    const need = () => needsRationIntakeRecovery(state,faction,region,town,row,
        Object.values(sites).filter(s=>s.ownerFactionId===faction&&!s.decommission));
    for (const change of [
        {housingOpenedAtMs:null},{housingOpenedAtMs:32000},{housingLostAtMs:51000},
        {formerOwnerFactionId:'other'},{regionId:'elsewhere'},{decommission:true},
    ]) {
        const saved = {...home};
        Object.assign(home,change);
        assert.equal(need(),false,JSON.stringify(change));
        Object.assign(home,saved);
        if (!Object.hasOwn(saved,'decommission')) delete home.decommission;
    }
    assert.equal(need(),true);
    const stock = town.storage.food;
    town.storage.food = row.civilianProvision.food.requested;
    assert.equal(need(),false,'sufficient stocks shut off emergency intake');
    town.storage.food = stock;
    const unmet = row.civilianProvision.food.unmet;
    row.civilianProvision.food.unmet = 0;
    assert.equal(need(),false,'old housing history alone is not a food request');
    row.civilianProvision.food.unmet = unmet;
    state.territories[region].owner = 'other';
    assert.equal(need(),false,'new ownership cancels the old district recovery');
    state.territories[region].owner = faction;
    const now = state.simulationTimeMs;
    state.simulationTimeMs = 160000;
    assert.equal(need(),false,'a long abandoned ruin alone is not a claim on new food infrastructure');
    const plan = sites['test-timely-intake'] = {
        id:'test-timely-intake',regionId:region,ownerFactionId:faction,kind:'granary',status:'constructing',hp:40,
        builtAtMs:60000,civilPlan:{factionId:faction,goalId:'local-intake',builtAtMs:60000},
    };
    assert.equal(need(),true,'a qualifying, already commissioned granary may still receive work materials after the window');
    plan.civilPlan.factionId = 'other';
    assert.equal(need(),false,'do not inherit an unrelated construction order');
    plan.civilPlan.factionId = faction;
    plan.builtAtMs = plan.civilPlan.builtAtMs = 100000;
    assert.equal(need(),false,'an unrelated late plan cannot revive a stale ruin');
    delete sites[plan.id];
    state.simulationTimeMs = now;
    // A restored, locally controlled intake wins over the historical loss.
    Object.assign(city,{status:'operational',ownerFactionId:faction,hp:100});
    assert.equal(need(),false);
});

