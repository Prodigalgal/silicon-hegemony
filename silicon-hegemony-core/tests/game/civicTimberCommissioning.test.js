import test from 'node:test';
import assert from 'node:assert/strict';
import { RealtimeSimulationEngine } from '../../src/engine/RealtimeSimulationEngine.js';
import { ACTION_TYPES } from '../../src/game/constants.js';
import { buildProceduralCampaignGameState } from '../../src/game/campaignMap/campaignGameInitializer.js';
import { getBattlefieldSimulation, disposeBattlefieldSimulation } from '../../src/game/battlefield/battlefieldRegistry.js';
import { BATTLEFIELD_ROLES } from '../../src/game/battlefield/battlefieldCatalog.js';
import { findContinuousLandPath } from '../../src/game/battlefield/continuousPathfinding.js';
import { queueTransportVehicleBuild } from '../../src/game/battlefield/transportFleet.js';
import { selectFactionEraPlan, stepAutonomousEraProgression } from '../../src/game/eraProgressionSystem.js';
import { getEraStrategicPlanById } from '../../src/game/eraCatalog.js';
import { getCivicConstructionStatus } from '../../src/game/civicPrerequisites.js';
import { advanceEconomySimulation } from '../../src/game/economyResourceSystem.js';
import { executeAutonomyGoal } from '../../src/game/battlefield/autonomy/autonomyGoals.js';
import { stepConstructionObjective } from '../../src/game/battlefield/autonomy/strategicWorksites.js';
import { getSiteWorkCargo } from '../../src/game/battlefield/logistics/constructionCommitments.js';
import { dispatchSettlementSupplyOrder } from '../../src/game/battlefield/logistics/settlementSupplyOrders.js';
import { applyWorkerProgressToSite } from '../../src/game/sovereignty/worldSites.js';

const F='faction_1';
const approx=(a,b)=>assert.ok(Math.abs(a-b)<.03,JSON.stringify({actual:a,expected:b}));

test('legal civilian sawmill takes new logs, road wood arrives once, and a real building worker spends it',t=>{
    const engine=new RealtimeSimulationEngine();
    let state=engine.initializeState(buildProceduralCampaignGameState([{name:'Harbor',isHuman:true},{name:'Valley'}],{
        pixelSandbox:true,startingEra:'silicon',frontierFounding:false,regionCount:48,
        archetype:'coastal_rim',mapSeed:'LEGACY-ROTATION-AUDIT',
    }));
    const session=state.battlefieldSessionId,sim=getBattlefieldSimulation(session);
    assert.ok(sim);
    t.after(()=>disposeBattlefieldSimulation(session));
    state.aiControls={worldAutonomyEnabled:false,localFactionPlannerEnabled:false,llmStrategyEnabled:false};
    const cities=Object.values(state.worldSites.byId).filter(s=>s.ownerFactionId===F&&s.kind==='city');
    const from=cities.find(s=>s.regionId==='sector_001')??cities[0];
    const to=cities.find(s=>s!==from&&findContinuousLandPath(state.campaignMap,from.planeX,from.planeY,s.planeX,s.planeY).ok);
    assert.ok(from&&to);
    const town=s=>state.totalWarSandbox.settlements.byId['settlement:'+s.regionId];
    const faction=state.factions[F];
    faction.money=20_000;
    faction.industryResearchIds=[];
    assert.equal(getCivicConstructionStatus(state,F,'sawmill',4,from.regionId).ready,false);
    state.realtime.lastEraCheckAtMs=0;
    for(const [i,id] of ['sil_energy_audit','sil_civic_automation'].entries()){
        assert.ok(selectFactionEraPlan(state,F,id).ok,id);
        faction.era.plans.progressById[id]=getEraStrategicPlanById(id).cost-.01;
        state.simulationTimeMs=2000*(1+i);
        stepAutonomousEraProgression(state,sim,{force:true});
        assert.ok(faction.era.plans.completedIds.includes(id));
    }
    assert.equal(getCivicConstructionStatus(state,F,'sawmill',4,from.regionId).ready,true);
    function place(city,kind){
        const order=executeAutonomyGoal(sim,state,F,{type:ACTION_TYPES.SANDBOX_AUTONOMY_GOAL,kind:'build_structures',
            siteKind:kind,count:1,regionIds:[city.regionId],cargoBudget:300},{actor:'player'});
        assert.ok(order.ok,order.error);
        const goal=sim.autonomyGoals.get(order.goalId);
        assert.deepEqual(stepConstructionObjective(sim,state,goal),['active','building_underway']);
        return state.worldSites.byId[goal.siteIds[0]];
    }
    function supplyFixtureProject(site){
        assert.equal(site.status,'constructing');
        assert.ok(applyWorkerProgressToSite(state,site.id,{mode:'build',power:site.materialsRequired,workerFactionId:F}).ok);
        for(let i=0;i<340&&site.status!=='operational';i++)assert.ok(applyWorkerProgressToSite(state,site.id,
            {mode:'build_labor',power:2,nowSec:50+i,workerFactionId:F}).ok);
        assert.equal(site.status,'operational');
    }
    const forest=place(from,'forestry_camp');
    supplyFixtureProject(forest);
    const saw=place(from,'sawmill');
    Object.assign(town(from).storage,{logs:0,wood:0,power:48,fuel:35,food:90});
    const economyAt=(s)=>state.totalWarSandbox.economy.bySettlementId[town(s).id];
    advanceEconomySimulation(state,{nowMs:20000});
    assert.ok(economyAt(from).production.logs>0,'the operational forest produces actual raw timber');
    assert.equal(economyAt(from).production.wood,0,'a sawmill construction plan does not create processed wood');
    assert.equal(town(from).storage.wood,0);
    supplyFixtureProject(saw);
    for(const nowMs of [30000,40000,50000,60000])advanceEconomySimulation(state,{nowMs});
    const line=economyAt(from).productionLines.lines.find(l=>l.type==='sawmill');
    assert.ok(line.inputConsumed.logs>0&&line.output.wood>0);
    assert.ok(town(from).storage.wood>=4,JSON.stringify({line,wood:town(from).storage.wood}));
    Object.assign(town(to).storage,{wood:0,logs:0,stone:40,food:90});
    const site=place(to,'quarry');
    const fee=getSiteWorkCargo(site);
    assert.ok(fee.wood>0&&fee.wood<=4,JSON.stringify(fee));
    for(const [resource,amount] of Object.entries(fee))if(resource!=='wood')town(to).storage[resource]=40+amount;
    const before=town(from).storage.wood;
    const fleet=queueTransportVehicleBuild(sim,state,F,'road',{immediate:true,chargeCost:false,count:2});
    assert.ok(fleet.ok,fleet.error);
    const issued=dispatchSettlementSupplyOrder(sim,state,F,{originTerritory:from.regionId,targetTerritory:to.regionId,
        transportMode:'road',resource:'wood',amount:4});
    assert.ok(issued.ok,issued.error);
    approx(town(from).storage.wood,before-4);
    assert.equal(town(to).storage.wood,0);
    state.realtime.lastEconomyTickMs=6_000_000;
    sim._lastAutoLogisticsSec=sim._lastSocietyConvertSec=sim._lastSettlementSupplyAtSec=6000;
    let receipt;
    for(let i=0;i<5200&&!receipt;i++){
        state=engine.advanceSimulation(state,50);
        receipt=(sim.settlementShipmentHistory[F]??[]).find(r=>r.convoyId===issued.convoy.id);
    }
    assert.deepEqual(receipt?.deliveredCargo,{wood:4},JSON.stringify(receipt));
    approx(town(to).storage.wood,4);
    const target=()=>state.worldSites.byId[site.id];
    assert.equal(target().materialsDelivered,0);
    const workers=[0,.9,1.8,2.7].map(a=>sim.spawnUnit({factionId:F,role:BATTLEFIELD_ROLES.WORKER,
        x:site.planeX+.003*Math.cos(a),y:site.planeY+.003*Math.sin(a),campaignMap:state.campaignMap,ignoreFactionLimit:true}));
    assert.ok(workers.some(i=>i>=0));
    for(let i=0;i<4600&&!(target().materialsDelivered>0);i++)state=engine.advanceSimulation(state,50);
    assert.ok(target().materialsDelivered>0,JSON.stringify({site:target().status,wood:town(to).storage.wood,
        orders:[...sim.workMaterialOrdersByUnit.values()].map(o=>({target:o.targetSiteId,stage:o.stage}))}));
    assert.ok(town(to).storage.wood<=4-fee.wood+.02);
    assert.ok(town(to).storage.wood>=0);
    t.diagnostic(JSON.stringify({rawLogsSawn:line.inputConsumed.logs,woodProduced:line.output.wood,
        physicallyDelivered:receipt.deliveredCargo.wood,constructionBatches:target().materialsDelivered,
        constructionWoodSpent:4-town(to).storage.wood}));
});