import test from 'node:test';
import assert from 'node:assert/strict';
import { RealtimeSimulationEngine } from '../../src/engine/RealtimeSimulationEngine.js';
import { buildProceduralCampaignGameState } from '../../src/game/campaignMap/campaignGameInitializer.js';
import { getBattlefieldSimulation, disposeBattlefieldSimulation } from '../../src/game/battlefield/battlefieldRegistry.js';
import { findContinuousLandPath } from '../../src/game/battlefield/continuousPathfinding.js';
import { withSandboxTerrainEdits } from '../../src/game/sovereignty/sovereigntyRaster.js';
import { stepConstructionObjective } from '../../src/game/battlefield/autonomy/strategicWorksites.js';
import { getCivicConstructionStatus } from '../../src/game/civicPrerequisites.js';
import { advanceEconomySimulation } from '../../src/game/economyResourceSystem.js';
import { collectRoadCargoWarehouses } from '../../src/game/battlefield/logistics/roadCargoWarehouses.js';
import { dispatchSettlementSupplyOrder } from '../../src/game/battlefield/logistics/settlementSupplyOrders.js';
import { recommendCivicSparePartsWorkshop } from '../../src/ai/strategy/planning/civilianPartsPlanning.js';
import { createLocalRuleCommandDecision } from '../../src/ai/strategy/localCommandPlanner.js';

const factionId='faction_2', resource='machine_parts';

test('local parts planning serves a connected civilian mill through its working material warehouse after its city fails',t=>{
    const engine=new RealtimeSimulationEngine();
    let state=engine.initializeState(buildProceduralCampaignGameState([{name:'Observer',isHuman:true},
        {name:'Mill District',aiExecutionMode:'local_rules'}],{pixelSandbox:true,startingEra:'silicon',
        frontierFounding:false,regionCount:48,archetype:'coastal_rim',mapSeed:'LEGACY-ROTATION-AUDIT'}));
    const sid=state.battlefieldSessionId, sim=getBattlefieldSimulation(sid);
    t.after(()=>disposeBattlefieldSimulation(sid));
    const {byId}=state.worldSites;
    const f=state.factions[factionId];
    f.money=20000;
    f.technology.completed.push('modular_city_services');
    f.industryResearchIds=['sil_civic_automation'];
    state.aiControls={worldAutonomyEnabled:false,localFactionPlannerEnabled:true,llmStrategyEnabled:false};
    const ownSites=Object.values(byId).filter(s=>s.ownerFactionId===factionId);
    const cities=ownSites.filter(s=>s.kind==='city');
    const mill=ownSites.find(s=>s.kind==='granary');
    const receiving=ownSites.find(s=>s.kind==='material_warehouse'&&s.regionId===mill.regionId);
    const city=cities.find(s=>s.regionId===mill.regionId);
    const hub=cities.find(s=>s!==city
        &&findContinuousLandPath(state.campaignMap,s.planeX,s.planeY,receiving.planeX,receiving.planeY).ok);
    assert.ok(hub&&city&&receiving);
    const town=region=>state.totalWarSandbox.settlements.byId[state.totalWarSandbox.settlements.byTerritoryId[region]];
    for(const s of cities)Object.assign(town(s.regionId).storage,{food:100,grain:0,power:45,metal:0,fuel:20,machine_parts:0});
    const forge={...hub,id:'fixture:working-smelter',kind:'smelter',hp:100,maxHp:100,isCapital:false};
    byId[forge.id]=forge;
    Object.assign(town(hub.regionId).storage,{metal:30,ore:100});
    Object.assign(town(city.regionId).storage,{grain:80,food:0});
    const alternativeDepots=ownSites.filter(s=>s.regionId===city.regionId&&s.kind==='supply_depot');
    for(const site of [city,...alternativeDepots])Object.assign(site,{status:'ruined',hp:0});
    state.worldSites.structureRevision++;
    assert.equal(getCivicConstructionStatus(state,factionId,'machine_works',4,hub.regionId).ready,true);
    advanceEconomySimulation(state,{nowMs:10000,battlefield:sim});
    const row=state.totalWarSandbox.economy.bySettlementId[town(city.regionId).id];
    const receipt=row.productionLines.lines.find(l=>l.type==='food_processing').civicGranary;
    assert.ok(receipt?.missingParts>.10 && town(city.regionId).storage.food<12);
    const targetEnd=()=>collectRoadCargoWarehouses(state,factionId,{resource,territoryId:city.regionId});
    assert.deepEqual(targetEnd().map(endpoint=>endpoint.site.id),[receiving.id]);
    const targetStock=town(city.regionId).storage.machine_parts, sourceStock=town(hub.regionId).storage.machine_parts;
    const vehicles=sim.convoys.length;
    const quote=dispatchSettlementSupplyOrder(sim,state,factionId,{originTerritory:hub.regionId,targetTerritory:city.regionId,
        receivingSiteId:receiving.id,transportMode:'road',resource,amount:2,routeQuote:true});
    assert.ok(quote.ok,JSON.stringify(quote));
    assert.equal(quote.receivingSiteId,receiving.id);
    assert.equal(quote.capacity,2);
    assert.equal(town(city.regionId).storage.machine_parts,targetStock);
    assert.equal(town(hub.regionId).storage.machine_parts,sourceStock);
    assert.equal(sim.convoys.length,vehicles);
    const recommend=()=>recommendCivicSparePartsWorkshop(state,factionId);
    assert.equal(recommend()?.territoryId,hub.regionId,'the rules planner must see the same legal road service area as real parts dispatch');
    assert.equal(recommend()?.siteKind,'machine_works');

    hub.kind='material_warehouse';
    assert.equal(recommend()?.territoryId,hub.regionId,'a material warehouse can also be the source counter');
    hub.kind='city';

    receiving.disabled=true;
    assert.equal(recommend(),null,'do not plan across an out-of-service counter');
    delete receiving.disabled;
    receiving.kind='granary';
    assert.equal(targetEnd().length,0);
    assert.equal(recommend(),null,'a food-only depot cannot accept parts');
    receiving.kind='supply_depot';
    assert.equal(recommend()?.siteKind,'machine_works','a working general depot also accepts parts');
    receiving.kind='material_warehouse';
    receiving.ownerFactionId='faction_1';
    assert.equal(recommend(),null,'a foreign warehouse is not a domestic road endpoint');
    receiving.ownerFactionId=factionId;
    // Remove only the connection, keeping both controlled counters on dry land.
    const landMap=state.campaignMap;
    const {width,height}=state.sovereigntyField;
    const vertical=Math.abs(hub.planeX-receiving.planeX)*width>Math.abs(hub.planeY-receiving.planeY)*height;
    const cut=vertical?Math.floor((hub.planeX+receiving.planeX)*width/2):Math.floor((hub.planeY+receiving.planeY)*height/2);
    const edits={};
    for(let n=0;n<(vertical?height:width);n++)for(let d=-2;d<=2;d++){
        const cell=vertical?n*width+cut+d:(cut+d)*width+n;
        edits[cell]={kind:'water'};
    }
    state.campaignMap=withSandboxTerrainEdits(landMap,edits);
    assert.equal(targetEnd().length,1);
    assert.ok(collectRoadCargoWarehouses(state,factionId,{resource,territoryId:hub.regionId}).length);
    assert.equal(findContinuousLandPath(state.campaignMap,hub.planeX,hub.planeY,receiving.planeX,receiving.planeY).ok,false);
    assert.equal(recommend(),null,'two working warehouses on disconnected land are not a parts corridor');
    state.campaignMap=landMap;
    const gap=receipt.missingParts;
    receipt.missingParts=0;
    assert.equal(recommend(),null,'no unmet demand, no project');
    receipt.missingParts=gap;
    town(hub.regionId).storage.machine_parts=5;
    assert.equal(recommend(),null,'use reachable existing stock before commissioning a second source');
    town(hub.regionId).storage.machine_parts=0;
    state.battlefieldSummary=sim.buildSummarySnapshot();
    // The planner may first start a higher-priority project or research.
    // Submit ordinary local decisions; do not elevate the parts goal or
    // directly manufacture a player build order in this fixture.
    let goal;
    for(let spin=0;spin<5&&!goal;spin++){
        const choice=createLocalRuleCommandDecision(factionId,state);
        state=engine.submitAiDecision(state,factionId,{...choice,proposals:[]},{source:'local_rules'});
        state.battlefieldSummary=sim.buildSummarySnapshot();
        goal=[...sim.autonomyGoals.values()].find(g=>g.siteKind==='machine_works'&&g.territoryId===hub.regionId);
    }
    assert.ok(goal,'the local AI submitted a workshop in the licensed supplying district');
    assert.deepEqual(stepConstructionObjective(sim,state,goal),['active','building_underway']);
    assert.equal(state.worldSites.byId[goal.siteIds[0]].status,'constructing');
    assert.equal(recommendCivicSparePartsWorkshop(state,factionId,[goal]),null,'do not issue a duplicate workshop');
});
