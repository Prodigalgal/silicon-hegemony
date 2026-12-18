import test from 'node:test';
import assert from 'node:assert/strict';
import { RealtimeSimulationEngine } from '../../src/engine/RealtimeSimulationEngine.js';
import { ACTION_TYPES } from '../../src/game/constants.js';
import { buildProceduralCampaignGameState } from '../../src/game/campaignMap/campaignGameInitializer.js';
import { getBattlefieldSimulation, disposeBattlefieldSimulation } from '../../src/game/battlefield/battlefieldRegistry.js';
import { findContinuousLandPath } from '../../src/game/battlefield/continuousPathfinding.js';
import { queueTransportVehicleBuild } from '../../src/game/battlefield/transportFleet.js';
import { getEraStrategicPlanById } from '../../src/game/eraCatalog.js';
import { selectFactionEraPlan, stepAutonomousEraProgression } from '../../src/game/eraProgressionSystem.js';
import { selectResearchTechnology, advanceTechnologyResearch } from '../../src/game/technologySystem.js';
import { getCivicConstructionStatus } from '../../src/game/civicPrerequisites.js';
import { advanceEconomySimulation } from '../../src/game/economyResourceSystem.js';
import { dispatchSettlementSupplyOrder } from '../../src/game/battlefield/logistics/settlementSupplyOrders.js';
import { executeAutonomyGoal } from '../../src/game/battlefield/autonomy/autonomyGoals.js';
import { ownsRegionPoint, stepConstructionObjective } from '../../src/game/battlefield/autonomy/strategicWorksites.js';
import { applyWorkerProgressToSite, findNonOverlappingSiteSpot } from '../../src/game/sovereignty/worldSites.js';
import { civicGranaryShift } from '../../src/game/civicGranaryMachinery.js';
import { recommendCivicSparePartsWorkshop } from '../../src/ai/strategy/planning/civilianPartsPlanning.js';

const F='faction_1', tech='modular_city_services', permit='sil_civic_automation';
const approx=(a,b)=>assert.ok(Math.abs(a-b)<.03,JSON.stringify({actual:a,expected:b}));

test('industrial maintenance cannot create food without grain, power, granary or real spare parts',()=>{
    const s={pixelSandboxEnabled:true}, f={technology:{completed:[tech]}};
    const before={grain:10,power:12,machine_parts:4};
    const shiftWith=(over={})=>civicGranaryShift(s,over.f??f,over.levels??{granary:1},over.era??2,
        {...before,...over.stock},{baseFood:2.5,baseGrain:3,stockRoom:12,...over.options});
    const valid=shiftWith();
    assert.ok(valid.food>0&&valid.grain>=valid.food&&valid.power>0&&valid.parts>0);
    assert.equal(shiftWith({stock:{machine_parts:0}}).food,0);
    assert.equal(shiftWith({options:{partReserves:4}}).food,0);
    assert.equal(shiftWith({stock:{grain:0}}),null);
    assert.equal(shiftWith({stock:{power:0}}),null);
    assert.equal(shiftWith({levels:{granary:0}}),null);
    assert.equal(shiftWith({levels:{city:1,granary:0}}),null);
    const reserve=shiftWith({levels:{city:1,granary:0},options:{localRationGap:.73}});
    assert.equal(reserve.cityReserve,1);
    assert.ok(reserve.food>0&&reserve.food<=.73&&reserve.parts>0);
    assert.equal(shiftWith({levels:{city:1},options:{localRationGap:.73},stock:{machine_parts:0}}).food,0);
    assert.equal(shiftWith({f:{technology:{completed:[]}}}),null);
    assert.equal(shiftWith({era:1}),null);
    assert.ok(shiftWith({options:{stockRoom:.55}}).food<=.55);
});

test('real licence, construction, smelter receipts, road delivery and actual extra milling close a civilian parts chain',t=>{
    const engine=new RealtimeSimulationEngine();
    let state=engine.initializeState(buildProceduralCampaignGameState([{name:'Mill District',isHuman:true},{name:'River'}],{
        pixelSandbox:true,startingEra:'silicon',frontierFounding:false,regionCount:48,
        archetype:'coastal_rim',mapSeed:'LEGACY-ROTATION-AUDIT',
    }));
    const session=state.battlefieldSessionId,sim=getBattlefieldSimulation(session);
    assert.ok(sim);
    t.after(()=>disposeBattlefieldSimulation(session));
    state.aiControls={worldAutonomyEnabled:false,localFactionPlannerEnabled:false,llmStrategyEnabled:false};
    const cities=Object.values(state.worldSites.byId).filter(s=>s.ownerFactionId===F&&s.kind==='city');
    const from=cities.find(site=>site.regionId==='sector_001')??cities[0];
    const to=cities.find(site=>site!==from&&findContinuousLandPath(state.campaignMap,from.planeX,from.planeY,site.planeX,site.planeY).ok);
    assert.ok(from&&to);
    const town=s=>state.totalWarSandbox.settlements.byId['settlement:'+s.regionId];
    const f=state.factions[F];
    f.money=20_000;
    f.industryResearchIds=[];
    assert.equal(getCivicConstructionStatus(state,F,'machine_works',4,from.regionId).ready,false);
    state.realtime.lastEraCheckAtMs=0;
    for(const [i,id] of ['sil_energy_audit',permit].entries()){
        const chosen=selectFactionEraPlan(state,F,id);
        assert.ok(chosen.ok,JSON.stringify(chosen));
        f.era.plans.progressById[id]=getEraStrategicPlanById(id).cost-.01;
        state.simulationTimeMs=2000*(1+i);
        stepAutonomousEraProgression(state,sim,{force:true});
        assert.ok(f.era.plans.completedIds.includes(id));
    }
    assert.equal(f.era.plans.completedIds.filter(id=>id===permit).length,1);
    assert.ok(selectResearchTechnology(f,tech,{state,nowMs:2000}).ok);
    advanceTechnologyResearch(state,{nowMs:8000,tickMs:1_000_000});
    assert.ok(f.technology.completed.includes(tech));
    assert.ok(getCivicConstructionStatus(state,F,'machine_works',4,from.regionId).ready);

    const build=(city,kind)=>{
        const request={type:ACTION_TYPES.SANDBOX_AUTONOMY_GOAL,kind:'build_structures',siteKind:kind,
            count:1,regionIds:[city.regionId],cargoBudget:300};
        const issued=executeAutonomyGoal(sim,state,F,request,{actor:'player'});
        assert.ok(issued.ok,JSON.stringify(issued));
        const goal=sim.autonomyGoals.get(issued.goalId);
        assert.deepEqual(stepConstructionObjective(sim,state,goal),['active','building_underway']);
        const site=state.worldSites.byId[goal.siteIds[0]];
        assert.equal(site.status,'constructing');
        assert.ok(applyWorkerProgressToSite(state,site.id,{mode:'build',power:site.materialsRequired,workerFactionId:F}).ok);
        for(let i=0;i<320&&site.status!=='operational';i++){
            assert.ok(applyWorkerProgressToSite(state,site.id,{mode:'build_labor',power:2,nowSec:50+i,workerFactionId:F}).ok);
        }
        assert.equal(site.status,'operational');
        return site.id;
    };
    build(from,'quarry');
    build(from,'masonry_kiln');
    assert.ok(selectResearchTechnology(f,'civic_materials_standards',{state,nowMs:8000}).ok);
    advanceTechnologyResearch(state,{nowMs:14000,tickMs:1_000_000});
    assert.ok(f.technology.completed.includes('civic_materials_standards'));
    const smelter=build(from,'smelter');
    const plant=build(from,'machine_works');
    const mill=build(to,'granary');
    for(const city of cities)Object.assign(town(city).storage,{machine_parts:0});
    Object.assign(town(from).storage,{power:45,fuel:40,metal:0,ore:150,food:40,industrial_materials:70});
    Object.assign(town(to).storage,{grain:80,power:45,food:0,industrial_materials:70});
    for(const nowMs of [20000,30000,40000,50000]) advanceEconomySimulation(state,{nowMs});
    const plantRow=state.totalWarSandbox.economy.bySettlementId[town(from).id];
    assert.ok(plantRow.productionLines.factoryAssignments[smelter].output>0);
    assert.ok(plantRow.productionLines.lines.find(l=>l.type==='metal_smelting').inputConsumed.ore>0);
    assert.ok(plantRow.productionLines.factoryAssignments[plant].output>0);
    assert.ok(plantRow.productionLines.lines.find(l=>l.type==='machine_parts').inputConsumed.metal>0);
    const baseline=state.totalWarSandbox.economy.bySettlementId[town(to).id].productionLines.lines.find(l=>l.type==='food_processing');
    assert.ok(baseline.civicGranary.missingParts>0&&baseline.civicGranary.food===0);
    assert.equal(town(to).storage.machine_parts,0);
    assert.ok(town(from).storage.machine_parts>=2);
    const sourceStock=town(from).storage.machine_parts;
    const roster=queueTransportVehicleBuild(sim,state,F,'road',{immediate:true,chargeCost:false,count:2});
    assert.ok(roster.ok,roster.error);
    const issued=dispatchSettlementSupplyOrder(sim,state,F,{
        originTerritory:from.regionId,targetTerritory:to.regionId,transportMode:'road',resource:'machine_parts',amount:2,
    });
    assert.ok(issued.ok,issued.error);
    approx(town(from).storage.machine_parts,sourceStock-2);
    assert.equal(town(to).storage.machine_parts,0);
    state.realtime.lastEconomyTickMs=6_000_000;
    sim._lastAutoLogisticsSec=sim._lastSocietyConvertSec=sim._lastSettlementSupplyAtSec=6000;
    let rec;
    for(let step=0;step<5200&&!rec;step++){
        state=engine.advanceSimulation(state,50);
        rec=(sim.settlementShipmentHistory[F]??[]).find(r=>r.convoyId===issued.convoy.id);
    }
    assert.deepEqual(rec?.deliveredCargo,{machine_parts:2},JSON.stringify(rec));
    approx(town(to).storage.machine_parts,2);
    state.realtime.lastEconomyTickMs=0;
    advanceEconomySimulation(state,{nowMs:60000});
    const used=state.totalWarSandbox.economy.bySettlementId[town(to).id].productionLines.lines.find(l=>l.type==='food_processing');
    assert.ok(used.civicGranary.parts>0&&used.civicGranary.food>0&&used.inputConsumed.grain>=used.output.food);
    approx(town(to).storage.machine_parts,2-used.civicGranary.parts);
    assert.equal(state.worldSites.byId[mill].status,'operational');
    t.diagnostic('actual delivery 2 parts; bonus food '+used.civicGranary.food+'; consumed '+used.civicGranary.parts+' spare parts');
});

test('planner demands real civilian use, not a duplicate plant or a parts surplus',()=>{
    const body={id:'b',factionId:F,territoryId:'b',storage:{fuel:12,power:40,metal:30,machine_parts:0,food:0}};
    const economy={b:{factionId:F,productionLines:{lines:[{type:'food_processing',civicGranary:{missingParts:.4}}]}}};
    const state={pixelSandboxEnabled:true,factions:{[F]:{era:{index:4},money:4000,industryResearchIds:[permit]}},
        territories:{b:{owner:F}},worldSites:{byId:{forge:{kind:'smelter',ownerFactionId:F,regionId:'b',
            status:'operational',buildProgress:1,hp:100,maxHp:100}}},
        totalWarSandbox:{economy:{bySettlementId:economy},settlements:{byId:{b:body},byFactionId:{[F]:['b']}}}};
    assert.equal(recommendCivicSparePartsWorkshop(state,F)?.siteKind,'machine_works');
    body.storage.machine_parts=5;
    assert.equal(recommendCivicSparePartsWorkshop(state,F),null);
    body.storage.machine_parts=0;
    assert.equal(recommendCivicSparePartsWorkshop(state,F,[{kind:'build_structures',siteKind:'machine_works'}]),null);
    state.worldSites.byId.forge.disabled=true;
    assert.equal(recommendCivicSparePartsWorkshop(state,F),null);
});
test('civilian oil and refining feed an actual road load; fuel in cargo never pays the departure charge twice',t=>{
    const engine=new RealtimeSimulationEngine();
    let state=engine.initializeState(buildProceduralCampaignGameState([{name:'Harbor',isHuman:true},{name:'Valley'}],{
        pixelSandbox:true,startingEra:'silicon',frontierFounding:false,regionCount:48,
        archetype:'coastal_rim',mapSeed:'LEGACY-ROTATION-AUDIT',
    }));
    const sid=state.battlefieldSessionId,sim=getBattlefieldSimulation(sid);
    assert.ok(sim);
    t.after(()=>disposeBattlefieldSimulation(sid));
    state.aiControls={worldAutonomyEnabled:false,localFactionPlannerEnabled:false,llmStrategyEnabled:false};
    const cities=Object.values(state.worldSites.byId).filter(s=>s.kind==='city'&&s.ownerFactionId===F);
    const from=cities.find(site=>site.regionId==='sector_001')??cities[0];
    const to=cities.find(site=>site!==from&&findContinuousLandPath(state.campaignMap,from.planeX,from.planeY,site.planeX,site.planeY).ok);
    assert.ok(from&&to);
    state.factions[F].industryResearchIds=['mod_industrial_inventory'];
    for(const kind of ['oil_well','refinery']){
        assert.equal(getCivicConstructionStatus(state,F,kind,4,from.regionId).ready,true);
        const id='civic-fuel-stage:'+kind;
        const pos=findNonOverlappingSiteSpot(state,{kind,factionId:F,existingSites:Object.values(state.worldSites.byId),
            desiredX:from.planeX,desiredY:from.planeY,maxRingWorld:16,
            acceptSpot:(x,y)=>ownsRegionPoint(state,F,from.regionId,x,y)});
        assert.ok(pos);
        state.worldSites.byId[id]={...from,kind,id,planeX:pos[0],planeY:pos[1],
            status:'operational',level:1,buildProgress:1,hp:100,maxHp:100};
        state.worldSites.structureRevision++;
    }
    const town=site=>state.totalWarSandbox.settlements.byId['settlement:'+site.regionId];
    Object.assign(town(from).storage,{power:45,industrial_materials:40,fuel:0,crude_oil:0});
    town(to).storage.fuel=0;
    for(const nowMs of [10000,20000,30000])advanceEconomySimulation(state,{nowMs});
    const row=state.totalWarSandbox.economy.bySettlementId[town(from).id];
    assert.ok(row.production.crude_oil>0);
    const refiner=row.productionLines.lines.find(l=>l.type==='fuel_refining');
    assert.ok(refiner?.output.fuel>0&&refiner.inputConsumed.crude_oil>0);
    assert.ok(queueTransportVehicleBuild(sim,state,F,'road',{immediate:true,chargeCost:false,count:2}).ok);
    const sender=town(from).storage.fuel;
    const receivedBefore=town(to).storage.fuel;
    const job=dispatchSettlementSupplyOrder(sim,state,F,{resource:'fuel',amount:3,transportMode:'road',
        originTerritory:from.regionId,targetTerritory:to.regionId});
    assert.ok(job.ok,job.error);
    approx(sender-town(from).storage.fuel,4);
    approx(town(to).storage.fuel,receivedBefore);
    state.realtime.lastEconomyTickMs=6_000_000;
    sim._lastAutoLogisticsSec=sim._lastSocietyConvertSec=sim._lastSettlementSupplyAtSec=6000;
    let rec;
    for(let step=0;step<4800&&!rec;step++){
        state=engine.advanceSimulation(state,50);
        rec=(sim.settlementShipmentHistory[F]??[]).find(r=>r.convoyId===job.convoy.id);
    }
    assert.deepEqual(rec?.deliveredCargo,{fuel:3},JSON.stringify({rec,status:job.convoy.status,stage:job.convoy.cargoHandling?.phase,
        blocked:job.convoy.cargoHandling?.civicApronBlocked,settledAt:sim.simTimeSec}));
    approx(town(to).storage.fuel-receivedBefore,3);
});