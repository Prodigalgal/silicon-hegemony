import test from 'node:test';
import assert from 'node:assert/strict';
import { nextFullMillCycles } from '../../src/game/civilianProvisionPolicy.js';
import { recommendTownMilling } from '../../src/ai/strategy/planning/civilianMillingPlanning.js';
import { RealtimeSimulationEngine } from '../../src/engine/RealtimeSimulationEngine.js';
import { buildProceduralCampaignGameState } from '../../src/game/campaignMap/campaignGameInitializer.js';
import { disposeBattlefieldSimulation, getBattlefieldSimulation } from '../../src/game/battlefield/battlefieldRegistry.js';
import { BATTLEFIELD_ROLES } from '../../src/game/battlefield/battlefieldCatalog.js';
import { advanceEconomySimulation } from '../../src/game/economyResourceSystem.js';
import { indexLivingPeopleBySettlement } from '../../src/game/sandboxRations.js';
import { createLocalRuleCommandDecision } from '../../src/ai/strategy/localCommandPlanner.js';
import { stepConstructionObjective } from '../../src/game/battlefield/autonomy/strategicWorksites.js';

test('count sustained saturated processing, not an empty town, ration cap, research limit or power interruption', () => {
    const line = {slots:.75,civilUtilizedSlots:.75,output:{food:3},inputConsumed:{grain:3}};
    const demand = {requested:5}, stock = {food:0,grain:10};
    assert.equal(nextFullMillCycles(undefined,demand,line,stock),1);
    assert.equal(nextFullMillCycles(1,demand,line,stock),2);
    assert.equal(nextFullMillCycles(9,demand,line,stock),9);
    assert.equal(nextFullMillCycles(2,demand,line,{food:10,grain:10}),0);
    assert.equal(nextFullMillCycles(2,demand,line,{food:0,grain:0}),0);
    assert.equal(nextFullMillCycles(2,demand,{...line,civilUtilizedSlots:.6},stock),0);
    for (const flags of [{research:true},{storage:true},{objective:true},{missingInputs:[{resource:'power'}]}])
        assert.equal(nextFullMillCycles(2,demand,{...line,schedulingLimits:flags},stock),0);
});

test('an emergency shift or exhausted spare parts does not conceal a durable mill capacity gap', () => {
    const demand={requested:3.83}, stock={food:0,grain:38};
    const line={slots:.75,civilUtilizedSlots:.75,output:{food:3.83},inputConsumed:{grain:3.92},
        civicGranary:{cityReserve:1,food:.83,grain:.92}};
    assert.equal(nextFullMillCycles(2,demand,line,stock),3,
        'temporary output covers current rations but does not add permanent slots');
    const empty={...line,output:{food:3},inputConsumed:{grain:3},
        civicGranary:{cityReserve:1,food:0,grain:0},
        schedulingLimits:{missingInputs:[{resource:'machine_parts',needed:.16,available:0}]}};
    assert.equal(nextFullMillCycles(3,demand,empty,stock),4,
        'the optional spare-parts shortfall must not erase confirmed base-mill saturation');
    assert.equal(nextFullMillCycles(3,demand,{...empty,schedulingLimits:{missingInputs:[
        {resource:'machine_parts'},{resource:'power'}]}},stock),0);
    assert.equal(nextFullMillCycles(3,demand,line,{grain:0,food:0}),0);
    assert.equal(nextFullMillCycles(3,demand,line,{...stock,food:8}),0);
    assert.equal(nextFullMillCycles(3,demand,{...line,civicGranary:{...line.civicGranary,cityReserve:0}},stock),0);
});
test('two real settlement ticks let local AI fund one non-producing granary; duplicate, foreign and unfunded plans are withheld', t => {
    const engine = new RealtimeSimulationEngine(), fid='faction_3';
    const state = engine.initializeState(buildProceduralCampaignGameState(
        ['View','A','B','C'].map((name,i)=>({name,isHuman:i===0,aiExecutionMode:'local_rules'})),
        {pixelSandbox:true,startingEra:'silicon',frontierFounding:false,regionCount:48,archetype:'coastal_rim',mapSeed:'LEGACY-ROTATION-AUDIT'}));
    const sim = getBattlefieldSimulation(state.battlefieldSessionId);
    t.after(()=>disposeBattlefieldSimulation(state.battlefieldSessionId));
    const region='sector_015', site=state.worldSites.byId['site:city:'+region];
    const town=state.totalWarSandbox.settlements.byId['settlement:'+region], economy=()=>state.totalWarSandbox.economy.bySettlementId[town.id];
    assert.equal(town.factionId,fid);
    const byId=state.totalWarSandbox.settlements.byId;
    for(const id of state.totalWarSandbox.settlements.byFactionId[fid]) byId[id].storage.food=100;
    Object.assign(town.storage,{food:0,grain:80,power:60,industrial_materials:80,masonry:80,wood:80,stone:60,logs:60});
    for(let i=0;i<64;i++) sim.spawnUnit({factionId:fid,role:BATTLEFIELD_ROLES.CIVILIAN,x:site.planeX,y:site.planeY,campaignMap:state.campaignMap,ignoreFactionLimit:true});
    state.factions[fid].money=2000;
    const tick=n=>advanceEconomySimulation(state,{nowMs:n*10_000,battlefield:sim});
    tick(1);
    assert.equal(economy().civilianProvision.food.fullMillCycles,1,JSON.stringify(economy().civilianProvision));
    assert.ok(!recommendTownMilling(state,fid,[]));
    tick(2);
    const realStock=town.storage.grain;
    town.storage.grain=economy().civilianProvision.food.requested+1;
    assert.ok(!recommendTownMilling(state,fid,[]),'one small arrival is not a reason to fund a permanent plant');
    const tracked=economy().civilianProvision.food;
    tracked.fullMillCycles=5;
    assert.ok(!recommendTownMilling(state,fid,[]));
    tracked.fullMillCycles=6;
    assert.equal(recommendTownMilling(state,fid,[])?.territoryId,region,'sustained measured throughput can justify the site despite modest stock');
    tracked.fullMillCycles=2;
    town.storage.grain=realStock;
    const summary=economy(), base=summary.productionLines.lines.find(l=>l.type==='food_processing').output.food;
    assert.equal(summary.civilianProvision.food.fullMillCycles,2);
    assert.equal(recommendTownMilling(state,fid,[]).territoryId,region);
    for(const id of ['faction_1','faction_2']) assert.ok(!recommendTownMilling(state,id,[]));
    state.factions[fid].reservedMoney=1999;
    assert.ok(!recommendTownMilling(state,fid,[]));
    state.factions[fid].reservedMoney=0;
    state.battlefieldSummary=sim.buildSummarySnapshot();
    const decision=createLocalRuleCommandDecision(fid,state);
    assert.ok(decision.commandIntents.some(g=>g.siteKind==='granary'&&g.territoryId===region),JSON.stringify(decision.commandIntents));
    const live=engine.submitAiDecision(state,fid,{...decision,proposals:[]},{source:'local_rules'});
    const goal=[...sim.autonomyGoals.values()].find(g=>g.siteKind==='granary'&&g.territoryId===region);
    assert.ok(goal);
    assert.ok(!recommendTownMilling(live,fid,[goal]));
    assert.deepEqual(stepConstructionObjective(sim,live,goal),['active','building_underway']);
    assert.equal(goal.siteIds.length,1);
    assert.ok(!recommendTownMilling(live,fid,[]));
    const built=live.worldSites.byId[goal.siteIds[0]];
    assert.equal(built.status,'constructing');
    const advance=()=>advanceEconomySimulation(live,{battlefield:sim,nowMs:30_000});
    const readLine=()=>live.totalWarSandbox.economy.bySettlementId[town.id].productionLines.lines.find(l=>l.type==='food_processing');
    advance();
    assert.equal(readLine().output.food,base);
    t.diagnostic('After two measured cycles the AI funded one worksite; food output while under construction remained '+base);
});

test('023 civil reserve covers the current period and the normal planner still starts its permanent granary',t=>{
    const engine=new RealtimeSimulationEngine(),fid='faction_3',region='sector_023';
    const state=engine.initializeState(buildProceduralCampaignGameState(
        ['Observer','Harbor','Valley','Heights'].map((name,i)=>({name,isHuman:i===0,aiExecutionMode:'local_rules'})),
        {pixelSandbox:true,startingEra:'silicon',frontierFounding:false,regionCount:48,
            archetype:'coastal_rim',mapSeed:'CIVIC-INTAKE-AUDIT-02'}));
    const sim=getBattlefieldSimulation(state.battlefieldSessionId);
    t.after(()=>disposeBattlefieldSimulation(state.battlefieldSessionId));
    state.aiControls={worldAutonomyEnabled:false,localFactionPlannerEnabled:true,llmStrategyEnabled:false};
    const towns=state.totalWarSandbox.settlements;
    const town=towns.byId['settlement:'+region];
    assert.equal(town.factionId,fid);
    assert.equal(state.territories[region].owner,fid);
    for(const id of towns.byFactionId[fid])towns.byId[id].storage.food=100;
    const city = state.worldSites.byId['site:city:' + region];
    const residents = indexLivingPeopleBySettlement(state, sim).get(town.id);
    for (let i = residents; i < 39; i++) {
        const resident = sim.spawnUnit({ factionId: fid, role: BATTLEFIELD_ROLES.CIVILIAN,
            x: city.planeX, y: city.planeY, ignoreFactionLimit: true, exactPosition: true });
        assert.ok(resident >= 0);
        sim.homeSiteId[resident] = city.id;
    }
    Object.assign(town.storage,{food:0,grain:100,power:60,machine_parts:4,industrial_materials:80,masonry:80,wood:80});
    state.factions[fid].money=2000;
    state.factions[fid].technology.completed=['modular_city_services'];
    const summary=()=>state.totalWarSandbox.economy.bySettlementId[town.id];
    advanceEconomySimulation(state,{nowMs:10_000,battlefield:sim});
    assert.equal(summary().civilianProvision.food.fullMillCycles,1,JSON.stringify(summary().civilianProvision.food));
    const before=town.storage.machine_parts;
    advanceEconomySimulation(state,{nowMs:20_000,battlefield:sim});
    const row=summary(),line=row.productionLines.lines.find(item=>item.type==='food_processing'), ration=row.civilianProvision.food;
    assert.equal(line.civicGranary?.cityReserve,1);
    assert.ok(line.civicGranary.food>0&&line.civicGranary.parts>0&&town.storage.machine_parts<before);
    assert.ok(ration.unmet<=.02,JSON.stringify({ration,shift:line.civicGranary}));
    assert.equal(ration.fullMillCycles,2);
    assert.equal(recommendTownMilling(state,fid,[])?.territoryId,region);
    state.battlefieldSummary=sim.buildSummarySnapshot();
    const decision=createLocalRuleCommandDecision(fid,state);
    assert.ok(decision.commandIntents.some(g=>g.siteKind==='granary'&&g.territoryId===region),JSON.stringify(decision.commandIntents));
    const live=engine.submitAiDecision(state,fid,{...decision,proposals:[]},{source:'local_rules'});
    const goal=[...sim.autonomyGoals.values()].find(g=>g.siteKind==='granary'&&g.territoryId===region);
    assert.ok(goal);
    assert.deepEqual(stepConstructionObjective(sim,live,goal),['active','building_underway']);
    assert.equal(goal.siteIds.length,1);
    assert.equal(live.worldSites.byId[goal.siteIds[0]].status,'constructing');
    t.diagnostic('Actual local ration accounting and research/site admission: '+JSON.stringify({ration,shift:line.civicGranary}));
});
