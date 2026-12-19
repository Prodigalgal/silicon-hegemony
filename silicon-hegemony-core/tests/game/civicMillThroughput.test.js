import test from 'node:test';
import assert from 'node:assert/strict';
import { RealtimeSimulationEngine } from '../../src/engine/RealtimeSimulationEngine.js';
import { buildProceduralCampaignGameState } from '../../src/game/campaignMap/campaignGameInitializer.js';
import { disposeBattlefieldSimulation, getBattlefieldSimulation } from '../../src/game/battlefield/battlefieldRegistry.js';
import { BATTLEFIELD_ROLES } from '../../src/game/battlefield/battlefieldCatalog.js';
import { isPassablePlanePoint } from '../../src/game/battlefield/continuousPathfinding.js';
import { getSiteWorkCargo } from '../../src/game/battlefield/logistics/constructionCommitments.js';
import { workRouteMetres } from '../../src/game/battlefield/logistics/workSupplyArea.js';
import { stepConstructionObjective } from '../../src/game/battlefield/autonomy/strategicWorksites.js';
import { calculateSettlementProductionLineSummary } from '../../src/game/productionLineSystem.js';
import { BUILDABLE_SITE_COST_MAP } from '../../src/game/sovereignty/worldSiteCatalog.js';
import { selectReadyAiFactionIds } from '../../src/ai/runtime/aiScheduler.js';
import { createFallbackDecision } from '../../src/ai/runtime/aiFallbackDecision.js';
import { recommendTownMilling } from '../../src/ai/strategy/planning/civilianMillingPlanning.js';
import { indexLivingPeopleBySettlement } from '../../src/game/sandboxRations.js';

// A controlled inland, working-city case. It isolates the permanent capacity
// response without claiming that a fresh long game made the same decisions.
const SEED='LEGACY-ROTATION-AUDIT', FACTION='faction_3', REGION='sector_015';
const STEP_MS=250, DECISION_MS=20_000, END_MS=120_000;
const FOOD_LINE='food_processing';
const CONSTRUCTION_COST=BUILDABLE_SITE_COST_MAP.granary;

function runTrial(localFactionPlannerEnabled) {
    const engine=new RealtimeSimulationEngine();
    const scenario=buildProceduralCampaignGameState(
        ['Observer','Harbor','Valley','Heights'].map((name,i)=>({name,isHuman:i===0,aiExecutionMode:'local_rules'})),
        {pixelSandbox:true,startingEra:'modern',frontierFounding:false,regionCount:48,
            archetype:'coastal_rim',mapSeed:SEED});
    // The map seed alone leaves the battle seed dependent on a random
    // session suffix. Each trial owns and disposes the same isolated ID.
    scenario.battlefieldSessionId='bf_civic_mill_rate_ab_015';
    let state=engine.initializeState(scenario);
    const session=state.battlefieldSessionId, sim=getBattlefieldSimulation(session);
    assert.ok(sim);
    try {
        state.aiControls={worldAutonomyEnabled:false,localFactionPlannerEnabled:false,llmStrategyEnabled:false};
        const cityId='site:city:'+REGION;
        const city=state.worldSites.byId[cityId];
        const settlements=()=>state.totalWarSandbox.settlements;
        const town=()=>settlements().byId[settlements().byTerritoryId[REGION]];
        const ration=()=>state.totalWarSandbox.economy.bySettlementId[town().id].civilianProvision.food;
        const mill=()=>state.totalWarSandbox.economy.bySettlementId[town().id].productionLines.lines.find(l=>l.type===FOOD_LINE);
        const project=()=>goal && state.worldSites.byId[goal.siteIds[0]];
        const tick=()=>{state=engine.advanceSimulation(state,STEP_MS);};
        const money=()=>state.factions[FACTION].money;
        assert.equal(city.status,'operational');
        assert.equal(city.ownerFactionId,FACTION);
        assert.equal(town().factionId,FACTION);
        for(const id of settlements().byFactionId[FACTION])settlements().byId[id].storage.food=100;
        Object.assign(town().storage,{food:0,grain:300,power:60,industrial_materials:80,masonry:80,wood:80,stone:60,logs:60});
        const crew=[];
        for(let i=0;i<8;i++){
            const angle=i*Math.PI/4,x=city.planeX+.004*Math.cos(angle),y=city.planeY+.004*Math.sin(angle);
            if(!isPassablePlanePoint(state.campaignMap,x,y))continue;
            const unitIndex=sim.spawnUnit({factionId:FACTION,role:BATTLEFIELD_ROLES.WORKER,x,y,
                campaignMap:state.campaignMap,ignoreFactionLimit:true});
            if(unitIndex>=0)crew.push([sim.unitUid[unitIndex],sim.x[unitIndex],sim.y[unitIndex]]);
        }
        assert.ok(crew.length>=3);
        // Supply the mill's customer base without adding extra construction crews.
        const residents = indexLivingPeopleBySettlement(state, sim).get(town().id);
        for (let i = residents; i < 56; i++) {
            const resident = sim.spawnUnit({ factionId: FACTION, role: BATTLEFIELD_ROLES.RIFLEMAN,
                x: city.planeX, y: city.planeY, campaignMap: state.campaignMap, ignoreFactionLimit: true, exactPosition: true });
            assert.ok(resident >= 0);
            sim.homeSiteId[resident] = cityId;
        }
        state.factions[FACTION].money=2000;
        const opening={map:state.campaignMap.seed,seed:sim.seed,rngCursor:sim._rngCursor,crew,stocks:{...town().storage},
            population:indexLivingPeopleBySettlement(state, sim).get(town().id),
            owner:state.territories[REGION].owner,city:[city.planeX,city.planeY],cash:money()};
        let goal=null, charge=0, materials=null, routeMetres=null;

        while(state.simulationTimeMs<DECISION_MS)tick();
        const before={slots:mill().slots,output:mill().output.food,grainUsed:mill().inputConsumed.grain,
            stock:town().storage.grain,requested:ration().requested,used:ration().used,unmet:ration().unmet,
            cycles:ration().fullMillCycles,cash:money()};
        assert.equal(before.slots,.75);
        assert.equal(before.output,3);
        assert.equal(before.cycles,2);
        assert.ok(before.unmet>0 && before.stock>4*before.requested);
        // Isolate the throughput ceiling at the same tick with no extra inputs
        // changed. The projection reads stock without moving any cargo.
        const twiceGrain={...town().storage,grain:2*before.stock};
        const stockpileProbe=calculateSettlementProductionLineSummary(state,town(),state.territories[REGION],
            twiceGrain,null,null,0,null,[FOOD_LINE]).lines.find(l=>l.type===FOOD_LINE);
        assert.equal(stockpileProbe.output.food,before.output);
        assert.equal(town().storage.grain,before.stock);
        assert.equal(recommendTownMilling(state,FACTION,[])?.territoryId,REGION);

        // Give both arms the same opening and the same economy ticks before
        // varying this scheduling opportunity. Otherwise the planner also
        // changes early era-research spending before the comparison point.
        state.aiControls={...state.aiControls,localFactionPlannerEnabled};
        const allowed=selectReadyAiFactionIds(state).includes(FACTION);
        assert.equal(allowed,localFactionPlannerEnabled);
        if(allowed){
            state.battlefieldSummary=sim.buildSummarySnapshot();
            const decision=createFallbackDecision(FACTION,state,'civilian mill capacity acceptance');
            assert.ok(decision.commandIntents.some(g=>g.siteKind==='granary' && g.territoryId===REGION));
            state=engine.submitAiDecision(state,FACTION,decision,{source:'local_rule'});
            goal=[...sim.autonomyGoals.values()].find(g=>g.factionId===FACTION && g.siteKind==='granary' && g.territoryId===REGION);
            assert.ok(goal);
            const cash=money(), warehouseStock={...town().storage};
            assert.deepEqual(stepConstructionObjective(sim,state,goal),['active','building_underway']);
            const site=project();
            assert.equal(site.status,'constructing');
            assert.equal(site.civilPlan.goalId,goal.id);
            assert.equal(site.materialsDelivered,0);
            assert.equal(site.materialsStockUsed??0,0);
            charge=cash-money();
            assert.equal(charge,CONSTRUCTION_COST);
            assert.equal(goal.moneyUsed,CONSTRUCTION_COST);
            assert.deepEqual(town().storage,warehouseStock,'paying the project fee must not invent a material delivery');
            materials={batches:site.materialsRequired,recipe:getSiteWorkCargo(site),stock:warehouseStock};
            routeMetres=workRouteMetres(state.campaignMap,city,site.planeX,site.planeY);
            assert.ok(Number.isFinite(routeMetres) && routeMetres>0);
        }
        // One decision, not a different series of research/strategic choices.
        // A paid directed project advances through the real worker loop.
        state.aiControls={...state.aiControls,localFactionPlannerEnabled:false};

        let openedAtMs=null;
        const handoffs=new Map(), arrivals=[];
        let delivered=0;
        while(state.simulationTimeMs<END_MS){
            tick();
            const site=project();
            if(!site)continue;
            if(site.status==='constructing')assert.equal(mill().slots,.75,'reserved or delivered input alone does not add milling slots');
            if(site.status==='operational')openedAtMs??=state.simulationTimeMs;
            if(site.materialsDelivered!==delivered){
                assert.ok(site.materialsDelivered>delivered);
                delivered=site.materialsDelivered;
                arrivals.push([state.simulationTimeMs,delivered]);
            }
            for(const order of sim.workMaterialOrdersByUnit.values()){
                if(order.targetSiteId!==site.id || !['reserved','loaded'].includes(order.stage))continue;
                const manifest=handoffs.get(order.id)??{unit:order.unitUid,warehouse:order.warehouseId,cargo:order.cargo,stages:[]};
                if(!manifest.stages.includes(order.stage))manifest.stages.push(order.stage);
                handoffs.set(order.id,manifest);
            }
        }

        const sites=Object.values(state.worldSites.byId).filter(s=>s.kind==='granary' && s.regionId===REGION);
        assert.equal(sites.length,allowed?1:0);
        assert.equal(state.territories[REGION].owner,FACTION);
        const after={at:state.simulationTimeMs,slots:mill().slots,output:mill().output.food,
            usedGrain:mill().inputConsumed.grain,usedPower:mill().inputConsumed.power,grainLeft:town().storage.grain,
            requested:ration().requested,used:ration().used,unmet:ration().unmet,stock:ration().stock};
        if(allowed){
            const site=project(), work=Array.from(handoffs.values());
            assert.equal(site.status,'operational');
            assert.ok(openedAtMs<END_MS && openedAtMs>arrivals.at(-1)[0],'actual labour follows the last material arrival');
            assert.equal(site.materialsDelivered,materials.batches);
            assert.equal(work.length,materials.batches);
            for(const box of work){
                assert.equal(box.warehouse,cityId);
                assert.deepEqual(box.stages,['reserved','loaded']);
                assert.deepEqual(box.cargo,materials.recipe);
            }
            const expectedMaterials=Object.fromEntries(Object.entries(materials.recipe).map(([key,units])=>[key,materials.batches*units]));
            assert.equal(site.materialsStockUsed,Object.values(expectedMaterials).reduce((a,b)=>a+b,0));
            for(const [key,units] of Object.entries(expectedMaterials))assert.equal(town().storage[key],materials.stock[key]-units);
            assert.equal(goal.moneyUsed,charge,'normal objective ticks must not charge twice');
            assert.equal(after.slots,2);
            assert.ok(after.output>before.output && after.output<=after.usedGrain && after.usedPower>0);
            assert.equal(after.unmet,0);
            return {opening,before,after,allowed,commission:{charge,routeMetres,openedAtMs,arrivals,
                warehouse:cityId,cargo:expectedMaterials,loads:work.length}};
        }
        assert.equal(after.slots,.75);
        assert.equal(after.output,3);
        assert.ok(after.unmet>0);
        return {opening,before,after,allowed};
    } finally {
        disposeBattlefieldSimulation(session);
    }
}

test('an otherwise identical town needs the local planner, material deliveries and a working granary to close a full-mill ration gap',
    {timeout:90_000},t=>{
        const off=runTrial(false), on=runTrial(true);
        assert.deepEqual(off.opening,on.opening,'both arms use the same fresh opening, actual simulation seed and RNG cursor');
        assert.deepEqual(off.before,on.before,'eligibility before scheduling does not depend on the planner switch');
        assert.equal(off.after.at,on.after.at);
        assert.ok(off.after.grainLeft>4*off.after.requested,'control remains throughput-bound, not grain-starved');
        assert.equal(on.after.used,on.after.requested);
        t.diagnostic(JSON.stringify({id:'P0-MILL-RATE-AB-015',openingSeed:on.opening.seed,openingCursor:on.opening.rngCursor,
            atDecision:on.before,plannerOff:off.after,plannerOn:on.after,commissioned:on.commission}));
    });
