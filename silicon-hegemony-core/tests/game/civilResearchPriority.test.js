import test from 'node:test';
import assert from 'node:assert/strict';
import { RealtimeSimulationEngine } from '../../src/engine/RealtimeSimulationEngine.js';
import { ACTION_TYPES as A } from '../../src/game/constants.js';
import { createInitialGameState } from '../../src/game/utils.js';
import { ERA_IDS } from '../../src/game/eraCatalog.js';
import { disposeBattlefieldSimulation } from '../../src/game/battlefield/battlefieldRegistry.js';
import { TECHNOLOGY_IDS as T, getTechnologyProfile } from '../../src/game/technologyCatalog.js';
import { civilResearchPriority } from '../../src/ai/strategy/civilResearchPriority.js';
import { createLocalRuleCommandDecision, selectNextTechnologyForFaction } from '../../src/ai/strategy/localCommandPlanner.js';
import { buildSaveSummary } from '../../src/services/saveGameStorage.js';
import { createActiveCrisisState } from '../../src/game/crisisCatalog.js';

function game(shortages, completed=[]) {
    const f={id:'a',isHuman:true,technology:{completed,unlocked:[]}};
    const state={pixelSandboxEnabled:true, factions:{a:f},territories:{r:{id:'r',owner:'a'}},
        totalWarSandbox:{settlements:{byFactionId:{a:['s']},byId:{s:{territoryId:'r'}}},
            economy:{bySettlementId:{s:{shortages}}}}};
    return {state,f};
}

test('civil research tracks real shortages, respects prerequisites and does not preempt active work',()=>{
    const food=game({food:{severity:0.9},power:{severity:0.2}});
    assert.equal(civilResearchPriority(food.state,food.f)?.technologyId,T.MODULAR_CITY_SERVICES);
    assert.equal(selectNextTechnologyForFaction(food.f,food.state),T.MODULAR_CITY_SERVICES);
    const digital=game({compute:{severity:.9}});
    assert.equal(civilResearchPriority(digital.state,digital.f)?.technologyId,T.AI_COMMAND_ASSIST);
    digital.f.technology.completed=[T.AI_COMMAND_ASSIST];
    assert.equal(civilResearchPriority(digital.state,digital.f)?.technologyId,T.SEMICONDUCTOR_FABRICATION);
    const freight=game({fuel:{severity:.8}});
    assert.equal(civilResearchPriority(freight.state,freight.f)?.reason,'freight_research_prerequisite');
    freight.f.technology.completed=[T.SMART_GRID];
    assert.equal(civilResearchPriority(freight.state,freight.f)?.technologyId,T.AUTOMATED_LOGISTICS);
    freight.f.technology.researching={technologyId:T.AUTOMATED_LOGISTICS};
    assert.equal(selectNextTechnologyForFaction(freight.f,freight.state),null);
    food.state.territories.r.owner='b';
    assert.equal(civilResearchPriority(food.state,food.f),null);
});

test('private save research summary is optional and preserves the displayed current progress',()=>{
    const {state,f}=game({},[T.SMART_GRID]);
    const profile=getTechnologyProfile(T.AUTOMATED_LOGISTICS);
    f.technology.unlocked=['power_priority'];
    f.technology.researching={technologyId:profile.id,progress:profile.cost/4};
    assert.deepEqual(buildSaveSummary(state).technology,{completed:1,unlocked:1,current:{nameKey:profile.nameKey,percent:25}});
    f.isHuman=false;
    assert.equal(buildSaveSummary(state).technology,undefined);
});


test('civil technology starts through the real strategic player entry without accepting extra placement fields', t => {
    const engine=new RealtimeSimulationEngine();
    const starting=engine.initializeState(createInitialGameState([{name:'A',isHuman:true},{name:'B',isHuman:false}],{
        startMode:'PROCEDURAL_CAMPAIGN',mapSeed:'MOTOR-POOL-LOOP-01',archetype:'continental',regionCount:44,
        startingEra:ERA_IDS.MODERN,frontierFounding:true,pixelSandbox:true,
    }));
    t.after(()=>disposeBattlefieldSimulation(starting.battlefieldSessionId));
    const fid='faction_1';
    const action=(id)=>({type:A.SANDBOX_SELECT_CIVILIAN_TECH,technology_id:id});
    const locked=engine.submitPlayerOperations(starting,fid,[action(T.AUTOMATED_LOGISTICS)]);
    assert.match(locked.playerOperationFeedback.rejectedReasons[0],/前置/);
    const hostile=engine.submitPlayerOperations(starting,'faction_2',[action(T.SMART_GRID)]);
    assert.equal(hostile.playerOperationFeedback.accepted,0);
    const generic=engine.submitPlayerOperations(starting,fid,[{...action(T.SMART_GRID),territory_id:'invalid-placement-field'}]);
    assert.equal(generic.playerOperationFeedback.accepted,0);
    const accepted=engine.submitPlayerOperations(starting,fid,[action(T.SMART_GRID)]);
    assert.equal(accepted.playerOperationFeedback.accepted,1, JSON.stringify(accepted.playerOperationFeedback));
    assert.equal(accepted.factions[fid].technology.researching.technologyId,T.SMART_GRID);
    const duplicate=engine.submitPlayerOperations(accepted,fid,[action(T.MODULAR_CITY_SERVICES)]);
    assert.equal(duplicate.playerOperationFeedback.accepted,0);
    assert.equal(duplicate.factions[fid].technology.researching.technologyId,T.SMART_GRID);
});

test('a current civilian crisis selects governance only for affected owned towns without overriding acute shortages', () => {
    const {state,f}=game({});
    state.simulationTimeMs=180000;
    state.activeCrisis=createActiveCrisisState('CLIMATE_EXTREME',179000);
    state.territories.r.satisfaction=72;
    assert.equal(civilResearchPriority(state,f),null);
    state.territories.r.satisfaction=36;
    const vote=civilResearchPriority(state,f);
    assert.equal(vote?.technologyId,T.CRISIS_DIPLOMACY);
    assert.equal(vote?.reason,'civil_crisis_stability');
    assert.ok(vote.score>.5 && vote.score<1);
    state.totalWarSandbox.economy.bySettlementId.s.shortages.food={severity:.97};
    assert.equal(civilResearchPriority(state,f)?.technologyId,T.MODULAR_CITY_SERVICES);
    delete state.totalWarSandbox.economy.bySettlementId.s.shortages.food;
    state.territories.r.owner='b';
    assert.equal(civilResearchPriority(state,f),null);
    state.territories.r.owner='a';
    state.activeCrisis.turns_left=0;
    assert.equal(civilResearchPriority(state,f),null);
    state.activeCrisis=createActiveCrisisState('CLIMATE_EXTREME',181000);
    assert.equal(civilResearchPriority(state,f),null);
    state.activeCrisis=createActiveCrisisState('GLOBAL_PEACE_SUMMIT',179000);
    assert.equal(civilResearchPriority(state,f),null);
});

test('actual local AI admission records civilian crisis rationale and begins the safe technology once', t => {
    const engine=new RealtimeSimulationEngine();
    const state=engine.initializeState(createInitialGameState([{name:'North',isHuman:true},{name:'South',isHuman:false}],{
        startMode:'PROCEDURAL_CAMPAIGN',mapSeed:'MOTOR-POOL-LOOP-01',archetype:'continental',regionCount:44,
        startingEra:ERA_IDS.MODERN,frontierFounding:true,pixelSandbox:true,
    }));
    const fid='faction_2';
    t.after(()=>disposeBattlefieldSimulation(state.battlefieldSessionId));
    const settlements=state.totalWarSandbox.settlements;
    const own=settlements.byFactionId[fid];
    assert.ok(own.length>0);
    for (const id of own) {
        const district=settlements.byId[id].territoryId;
        state.territories[district]={...state.territories[district],satisfaction:33};
        state.totalWarSandbox.economy.bySettlementId[id]={...state.totalWarSandbox.economy.bySettlementId[id],shortages:{}};
    }
    state.activeCrisis=createActiveCrisisState('MARKET_CRASH',state.simulationTimeMs);
    const options={responseLanguage:'zh'};
    const decision=createLocalRuleCommandDecision(fid,{...state,battlefieldSummary:null},options);
    assert.equal(decision.researchSelection,T.CRISIS_DIPLOMACY);
    assert.match(decision.reasoningSummary,/优先研究危机治理/);
    const en=createLocalRuleCommandDecision(fid,{...state,battlefieldSummary:null},{responseLanguage:'en'});
    assert.match(en.reasoningSummary,/Prioritize Crisis Diplomacy/);
    const accepted=engine.submitAiDecision(state,fid,{researchSelection:decision.researchSelection,
        reasoningSummary:decision.reasoningSummary,commandIntents:[],proposals:[]},{source:'local_rules'});
    assert.equal(accepted.factions[fid].technology.researching.technologyId,T.CRISIS_DIPLOMACY);
    const row=Object.values(accepted.aiDecisionRecords).at(-1);
    assert.equal(row.researchSelection,T.CRISIS_DIPLOMACY);
    assert.match(row.reasoningSummary,/本方城镇民生正在承受危机压力/);
    assert.equal(selectNextTechnologyForFaction(accepted.factions[fid],accepted),null);
});
