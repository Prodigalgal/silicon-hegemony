import test from 'node:test';
import assert from 'node:assert/strict';
import { RealtimeSimulationEngine } from '../../src/engine/RealtimeSimulationEngine.js';
import { createInitialGameState } from '../../src/game/utils.js';
import { ERA_IDS } from '../../src/game/eraCatalog.js';
import { ACTION_TYPES as A } from '../../src/game/constants.js';
import { TECHNOLOGY_IDS as T } from '../../src/game/technologyCatalog.js';
import { disposeBattlefieldSimulation } from '../../src/game/battlefield/battlefieldRegistry.js';
import { advanceEconomySimulation } from '../../src/game/economyResourceSystem.js';
import { advanceTechnologyResearch, calculateResearchOutput } from '../../src/game/technologySystem.js';

function setup(t) {
    const engine = new RealtimeSimulationEngine();
    const state = engine.initializeState(createInitialGameState([{name:'A',isHuman:true},{name:'B',isHuman:false}], {
        startMode:'PROCEDURAL_CAMPAIGN', mapSeed:'MOTOR-POOL-LOOP-01', archetype:'continental',
        regionCount:44, startingEra:ERA_IDS.SILICON, frontierFounding:true, pixelSandbox:true,
    }));
    t.after(() => disposeBattlefieldSimulation(state.battlefieldSessionId));
    const fid = 'faction_1';
    const city = Object.values(state.worldSites.byId).find(s=>s.kind==='city'&&s.ownerFactionId===fid);
    assert.ok(city);
    const region = city.regionId;
    const site = {...city,id:'case-data-center',kind:'server_node',hp:100,level:2,eraTier:4,status:'operational'};
    // Isolate one real data center; old projection remains deliberately overstated.
    for (const existing of Object.values(state.worldSites.byId)) {
        if (existing.kind==='server_node' && existing.ownerFactionId===fid) existing.status='ruined';
    }
    state.worldSites.byId[site.id] = site;
    state.territories[region].server_node_level = 6;
    state.factions[fid].industryResearchIds = ['mod_distributed_dispatch'];
    return {engine,state,site,fid,region};
}

function runCycle(state,region,power,nowMs) {
    const world = state.totalWarSandbox;
    const town = world.settlements.byId[world.settlements.byTerritoryId[region]];
    assert.ok(town);
    town.storage = {power, industrial_materials: 200, metal: 100, chips: 28, food: 40, compute: 0};
    town.population = 0;
    town.industry = {civilian:0,military:0,power:0,data:5,chip:2,logistics:0};
    advanceEconomySimulation(state,{nowMs});
    return world.economy.bySettlementId[town.id];
}

test('powered civic data center curtails real compute in the economy and removes phantom rates after ruin or transfer',t=>{
    const {state,site,fid,region}=setup(t);
    const low=runCycle(state,region,0,10_000);
    const curtailment=low.productionLines.lines.find(x=>x.type==='data_center');
    assert.ok(curtailment?.bottlenecks.some(x=>x.resourceType==='power'&&x.severity>0),JSON.stringify(curtailment));
    const lowResearch=calculateResearchOutput(state,fid);
    assert.ok(low.consumed.power <= low.stockpileBefore.power + low.production.power + 0.011);
    const live=runCycle(state,region,60,20_000);
    assert.ok(live.production.compute>low.production.compute,JSON.stringify({low:low.production,live:live.production}));
    assert.ok(calculateResearchOutput(state,fid)>lowResearch);
    assert.ok(live.stockpileAfter.compute>low.stockpileAfter.compute);
    t.diagnostic('compute low/restored: '+low.production.compute+'/'+live.production.compute);
    site.status='ruined'; site.hp=0;
    const ruined=runCycle(state,region,60,30_000);
    assert.equal(ruined.production.compute,0);
    assert.equal(ruined.production.chips,0);
    assert.equal(ruined.productionLines.lines.some(x=>x.type==='data_center'),false);
    site.status='operational'; site.hp=100; site.ownerFactionId='faction_2';
    const transferred=runCycle(state,region,60,40_000);
    assert.equal(transferred.production.compute,0);
    site.ownerFactionId=fid;site.eraTier=3;
    assert.equal(runCycle(state,region,60,50_000).production.compute,0);
    site.eraTier=4;
    assert.equal(runCycle(state,region,60,60_000).production.compute,live.production.compute);
});

test('civic data center honors the existing per-site player pause and resume policy',t=>{
    const {state,engine,site,fid,region}=setup(t);
    const apply=(s,mode,revision)=>engine.submitPlayerOperations(s,fid,[
        {type:A.SANDBOX_SET_CIVIL_FACTORY_MODE,site_id:site.id,mode,expectedRevision:revision},
    ]);
    const initial=runCycle(state,region,60,10_000);
    const paused=apply(state,'paused',0);
    assert.equal(paused.playerOperationFeedback.accepted,1);
    assert.equal(state.worldSites.byId[site.id].civilDispatch,undefined);
    assert.equal(apply(paused,'normal',0).playerOperationFeedback.accepted,0);
    const idle=runCycle(paused,region,60,20_000);
    assert.equal(idle.production.compute,0);
    assert.equal(idle.production.chips,0);
    assert.equal(idle.productionLines.factoryAssignments[site.id].output,0);
    const resumed=apply(paused,'normal',1);
    assert.equal(resumed.playerOperationFeedback.accepted,1);
    assert.equal(runCycle(resumed,region,60,30_000).production.compute,initial.production.compute);
});

test('completing authorized semiconductor research increases actual output without increasing electrical consumption',t=>{
    const start=setup(t);
    const {engine,fid,region}=start;
    const choose=(s,id)=>engine.submitPlayerOperations(s,fid,[{type:A.SANDBOX_SELECT_CIVILIAN_TECH,technology_id:id}]);
    const complete=(s,id)=>{
        const selected=choose(s,id);
        assert.equal(selected.playerOperationFeedback.accepted,1);
        for(let i=1;i<=60 && selected.factions[fid].technology.researching;i++){
            advanceTechnologyResearch(selected,{tickMs:10_000,nowMs:i*10_000});
        }
        assert.ok(selected.factions[fid].technology.completed.includes(id));
        return selected;
    };
    assert.equal(choose(start.state,T.SEMICONDUCTOR_FABRICATION).playerOperationFeedback.accepted,0);
    const baseline=runCycle(start.state,region,60,10_000);
    const withPrerequisite=complete(start.state,T.AI_COMMAND_ASSIST);
    const prerequisiteOnly=runCycle(withPrerequisite,region,60,20_000);
    assert.equal(prerequisiteOnly.production.compute,baseline.production.compute);
    const researched=complete(withPrerequisite,T.SEMICONDUCTOR_FABRICATION);
    const outcome=runCycle(researched,region,60,30_000);
    const powerUse=x=>x.productionLines.lines.find(l=>l.type==='data_center').inputConsumed.power;
    assert.ok(outcome.production.compute>baseline.production.compute);
    assert.ok(outcome.production.chips>baseline.production.chips);
    assert.equal(powerUse(outcome),powerUse(baseline));
    t.diagnostic('compute before/after completed research: '+baseline.production.compute+'/'+outcome.production.compute);
});
