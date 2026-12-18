import test from 'node:test';
import assert from 'node:assert/strict';
import { RealtimeSimulationEngine } from '../../src/engine/RealtimeSimulationEngine.js';
import { createInitialGameState } from '../../src/game/utils.js';
import { ERA_IDS } from '../../src/game/eraCatalog.js';
import { ACTION_TYPES as A } from '../../src/game/constants.js';
import { disposeBattlefieldSimulation } from '../../src/game/battlefield/battlefieldRegistry.js';
import { calculateSettlementProductionLineSummary } from '../../src/game/productionLineSystem.js';
import { indexOperationalProductionSites } from '../../src/game/industrialProducers.js';
import { buildSavePayload } from '../../src/services/saveGameStorage.js';

test('factory authority and actual cycle split: high priority gets scarce work first; pause, revision and save are per site',t=>{
    const engine=new RealtimeSimulationEngine();
    const state=engine.initializeState(createInitialGameState([{name:'A',isHuman:true},{name:'B',isHuman:false}],{
        startMode:'PROCEDURAL_CAMPAIGN',mapSeed:'MOTOR-POOL-LOOP-01',archetype:'continental',regionCount:44,
        startingEra:ERA_IDS.MODERN,frontierFounding:true,pixelSandbox:true,
    }));
    t.after(()=>disposeBattlefieldSimulation(state.battlefieldSessionId));
    const fid='faction_1';
    const city=Object.values(state.worldSites.byId).find(s=>s.kind==='city'&&s.ownerFactionId===fid);
    const r=city.regionId;
    for (const id of ['a','b']) state.worldSites.byId[id]={...city,id,kind:'sawmill',hp:100,level:1,eraTier:2,status:'operational'};
    const submit=(st,site,mode,rev)=>engine.submitPlayerOperations(st,fid,
        [{type:A.SANDBOX_SET_CIVIL_FACTORY_MODE,site_id:site,mode,expectedRevision:rev}]);
    const next=submit(state,'b','priority',0);
    assert.equal(next.playerOperationFeedback.accepted,1);
    assert.equal(state.worldSites.byId.b.civilDispatch,undefined);
    assert.equal(next.worldSites.byId.b.civilDispatch.mode,'priority');
    assert.equal(submit(next,'b','pass',1).playerOperationFeedback.accepted,0);
    assert.equal(submit(next,'b','paused',0).playerOperationFeedback.accepted,0);
    const calc=st=>{
        const s=st.totalWarSandbox.settlements.byId[st.totalWarSandbox.settlements.byTerritoryId[r]];
        const levels=indexOperationalProductionSites(st).get(r);
        return calculateSettlementProductionLineSummary(st,s,st.territories[r],{logs:1.5},levels);
    };
    const lines=calc(next), rows=lines.factoryAssignments;
    assert.ok(rows.b.output>rows.a.output,JSON.stringify(rows));
    assert.equal(Number((rows.a.output+rows.b.output).toFixed(3)),lines.lines.find(line=>line.type==='sawmill').output.wood);
    const shortage=lines.lines.find(line=>line.type==='sawmill').schedulingLimits;
    assert.deepEqual(shortage.missingInputs,[{resource:'logs',needed:6,available:1.5}]);
    assert.deepEqual(shortage.reservedInputs,[]);
    const paused=submit(next,'b','paused',1);
    assert.equal(paused.playerOperationFeedback.accepted,1);
    assert.equal(calc(paused).factoryAssignments.b.output,0);
    const save=buildSavePayload({state:{game:{game:paused}},language:'zh'});
    assert.deepEqual(save.game.worldSites.byId.b.civilDispatch,{mode:'paused',revision:2});
    const bad=submit(paused,city.id,'priority',0);
    assert.equal(bad.playerOperationFeedback.accepted,0);
});


test('civilian dispatch panel authority gate is shared with the engine for each site kind',async () => {
    const { CIVIC_FACTORY_LINES, applyCivilFactoryDispatch, civicFactoryDispatchRestriction } = await import('../../src/game/civilFactoryDispatch.js');
    const { getSiteUnlockEra } = await import('../../src/game/eraCatalog.js');
    const id='faction_1';
    const state={pixelSandboxEnabled:true,factions:{[id]:{isHuman:true,currentEraId:'silicon',eraId:'silicon'}},
        territories:{town:{owner:id}},worldSites:{byId:{}}};
    for(const kind of Object.keys(CIVIC_FACTORY_LINES)) {
        const site={id:kind,kind,ownerFactionId:id,regionId:'town',hp:100,eraTier:4,status:'operational'};
        state.worldSites.byId[kind]=site;
        assert.equal(civicFactoryDispatchRestriction(state,id,site),null,kind);
        assert.equal(applyCivilFactoryDispatch(state,id,{siteId:kind,mode:'priority',expectedRevision:0}).ok,true);
        for(const [attributes,reason] of [
            [{ownerFactionId:'faction_2'},'ownership'], [{status:'constructing'},'operational'],
            [{hp:0},'operational'], [{decommission:{}},'operational'],
            ...(['server_node','power_plant'].includes(kind)
                ? [[{eraTier:getSiteUnlockEra(kind)-1},kind==='server_node'?'serverEra':'powerEra']] : []),
        ]) {
            state.worldSites.byId[kind]={...site,...attributes};
            assert.equal(civicFactoryDispatchRestriction(state,id,state.worldSites.byId[kind]),reason);
            assert.equal(applyCivilFactoryDispatch(state,id,{siteId:kind,mode:'priority',expectedRevision:0}).ok,false);
        }
    }
});


test('strategic sandbox admits only the new scoped civilian production focus and owned settlement', t => {
    const engine = new RealtimeSimulationEngine();
    const state = engine.initializeState(createInitialGameState([{name:'A',isHuman:true},{name:'B',isHuman:false}],{
        startMode:'PROCEDURAL_CAMPAIGN',mapSeed:'MOTOR-POOL-LOOP-01',archetype:'continental',regionCount:44,
        startingEra:ERA_IDS.MODERN,frontierFounding:true,pixelSandbox:true,
    }));
    t.after(() => disposeBattlefieldSimulation(state.battlefieldSessionId));
    const sites = Object.values(state.worldSites.byId);
    const own = sites.find(site => site.kind === 'city' && site.ownerFactionId === 'faction_1');
    const foreign = sites.find(site => site.kind === 'city' && site.ownerFactionId === 'faction_2');
    assert.ok(own && foreign);
    const action = {type:A.SANDBOX_SET_CIVIC_PRODUCTION_FOCUS,territory_id:own.regionId,focus_preset:'civilian_relief'};
    const apply = (cmd, faction='faction_1') => engine.submitPlayerOperations(state,faction,[cmd]);
    const good = apply(action);
    assert.equal(good.playerOperationFeedback.accepted,1,JSON.stringify(good.playerOperationFeedback));
    const id=good.totalWarSandbox.settlements.byTerritoryId[own.regionId];
    assert.equal(good.totalWarSandbox.settlements.byId[id].productionLineFocus.preset,'civilian_relief');
    for (const bad of [
        {...action,type:A.ADJUST_PRODUCTION_FOCUS}, {...action,focus_preset:'war_supply'},
        {...action,faction_id:'faction_2'}, {...action,territory_id:foreign.regionId},
        {...action,territory_id:[]},
    ]) assert.equal(apply(bad).playerOperationFeedback.accepted,0,JSON.stringify(bad));
    assert.equal(apply({...action,territory_id:foreign.regionId},'faction_2').playerOperationFeedback.accepted,0);
});
