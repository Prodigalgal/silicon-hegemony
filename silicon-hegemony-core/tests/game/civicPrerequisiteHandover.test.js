import { selectFactionEraPlan, stepAutonomousEraProgression } from '../../src/game/eraProgressionSystem.js';
import { getEraStrategicPlanById } from '../../src/game/eraCatalog.js';
import { applyWorkerProgressToSite } from '../../src/game/sovereignty/worldSites.js';
import test from 'node:test';
import assert from 'node:assert/strict';
import { RealtimeSimulationEngine } from '../../src/engine/RealtimeSimulationEngine.js';
import { buildProceduralCampaignGameState } from '../../src/game/campaignMap/campaignGameInitializer.js';
import { disposeBattlefieldSimulation } from '../../src/game/battlefield/battlefieldRegistry.js';
import { selectResearchTechnology,advanceTechnologyResearch } from '../../src/game/technologySystem.js';
import { getCivicConstructionForFaction } from '../../src/game/civicPrerequisites.js';
import { buildOnlineGameState } from '../../src/services/client/online/onlineGameSync.js';
import { computeGameStateDelta } from '../../src/services/client/gameStateDelta.js';
import gameReducer,{remoteStateSynced,remoteDeltasApplied} from '../../src/store/gameSlice.js';

const wire=x=>JSON.parse(JSON.stringify(x)),FID='faction_1',TOPIC='civic_materials_standards';
test('guest delta and new authoritative host preserve the exact research wait; reopening the same quarry yields one completion', t=>{
    const engine=new RealtimeSimulationEngine();
    const initial=engine.initializeState(buildProceduralCampaignGameState([{name:'Town',isHuman:true},{name:'Other',isHuman:false}],{
        pixelSandbox:true,startingEra:'industrial',frontierFounding:false,regionCount:48,archetype:'coastal_rim',mapSeed:'LEGACY-ROTATION-AUDIT'}));
    const session=initial.battlefieldSessionId;
    t.after(()=>disposeBattlefieldSimulation(session));
    const town=Object.values(initial.worldSites.byId).find(s=>s.kind==='city'&&s.ownerFactionId===FID);
    for(const s of Object.values(initial.worldSites.byId))if(s.ownerFactionId===FID&&['quarry','masonry_kiln'].includes(s.kind))s.disabled=true;
    for(const kind of ['quarry','masonry_kiln']){
        const id='test-local-civic-'+kind;
        initial.worldSites.byId[id]={...town,id,kind,status:'operational',hp:80,maxHp:80,disabled:false};
    }
    initial.worldSites.structureRevision++;
    const f=initial.factions[FID];f.technology={completed:[],researching:null};
    assert.ok(selectResearchTechnology(f,TOPIC,{state:initial,nowMs:0}).ok);
    advanceTechnologyResearch(initial,{nowMs:10_000,tickMs:10_000});
    const progress=f.technology.researching.progress;
    assert.ok(progress>0);
    const checkpoint=wire(buildOnlineGameState(initial));
    initial.worldSites.byId['test-local-civic-quarry'].disabled=true;
    initial.worldSites.structureRevision++;
    initial.simulationTimeMs=20_000;
    advanceTechnologyResearch(initial,{nowMs:20_000,tickMs:10_000});
    assert.equal(f.technology.researching.phase,'waiting_prerequisites');
    const next=wire(buildOnlineGameState(initial)), delta=wire(computeGameStateDelta(checkpoint,next));
    disposeBattlefieldSimulation(session);
    const guest=gameReducer(undefined,remoteStateSynced({game:wire(checkpoint)}));
    const patched=gameReducer(guest,remoteDeltasApplied({delta:wire(delta)})).game;
    assert.equal(patched.factions[FID].technology.researching.phase,'waiting_prerequisites');
    assert.equal(patched.factions[FID].technology.researching.progress,progress);
    assert.ok(!getCivicConstructionForFaction(patched,FID,'smelter',town.regionId).ready);
    const live=structuredClone(gameReducer(undefined,remoteStateSynced({
        game:wire(checkpoint),trailingDeltas:[{delta:wire(delta)}],authoritative:true})).game);
    assert.ok(live.worldSites.byId['test-local-civic-quarry'].disabled);
    const priorCash=live.factions[FID].money;
    assert.deepEqual(advanceTechnologyResearch(live,{nowMs:20_000,tickMs:10_000}).events,[]);
    assert.equal(live.factions[FID].technology.researching.progress,progress);
    live.worldSites.byId['test-local-civic-quarry'].disabled=false;
    live.worldSites.structureRevision++;
    const completions=[];
    for(let n=3;n<=100;n++){
        completions.push(...advanceTechnologyResearch(live,{nowMs:n*10_000,tickMs:10_000}).events);
        completions.push(...advanceTechnologyResearch(live,{nowMs:n*10_000,tickMs:10_000}).events);
    }
    assert.equal(completions.filter(e=>e.technologyId===TOPIC).length,1);
    assert.equal(live.factions[FID].technology.completed.filter(t=>t===TOPIC).length,1);
    assert.equal(live.factions[FID].money,priorCash);
    assert.ok(getCivicConstructionForFaction(live,FID,'smelter',town.regionId).ready);
});

test('rail research and a paid works transfer their waiting state before the new authority finishes them', t => {
    const engine = new RealtimeSimulationEngine();
    const state = engine.initializeState(buildProceduralCampaignGameState([{ name: 'Rail town', isHuman: true }, { name: 'Other' }],{
        pixelSandbox:true, startingEra:'industrial', frontierFounding:true, regionCount:44,
        archetype:'continental', mapSeed:'MOTOR-POOL-LOOP-01',
    }));
    t.after(()=>disposeBattlefieldSimulation(state.battlefieldSessionId));
    const own = Object.values(state.worldSites.byId).find(s=>s.kind==='city' && s.ownerFactionId===FID);
    const rail='ind_high_pressure_rail';
    const smelter='rail-handover-smelter', machine='rail-handover-machine', works='rail-handover-works';
    const sites=state.worldSites.byId;
    for (const [id, kind] of [[smelter,'smelter'],[machine,'machine_works'],[works,'rail_works']]) {
        sites[id]={...own,id,kind,level:1,buildProgress:1,hp:100,maxHp:100,status:'operational'};
    }
    Object.assign(sites[works],{status:'constructing',materialsDelivered:2,materialsRequired:8,buildProgress:.16});
    state.worldSites.structureRevision++;
    assert.ok(selectFactionEraPlan(state,FID,rail).ok);
    state.realtime.lastEraCheckAtMs=0;
    state.simulationTimeMs=5_000;
    stepAutonomousEraProgression(state,null,{force:true});
    const research=state.factions[FID].era.plans.progressById[rail];
    assert.ok(research>0);
    const checkpoint=wire(buildOnlineGameState(state));
    sites[machine].civilDispatch={mode:'paused',revision:1};
    state.worldSites.structureRevision++;
    state.simulationTimeMs=8_000;
    stepAutonomousEraProgression(state,null,{force:true});
    assert.equal(state.factions[FID].era.plans.activePlanPhase,'waiting_prerequisites');
    const delta=wire(computeGameStateDelta(checkpoint,wire(buildOnlineGameState(state))));
    const guest=gameReducer(undefined,remoteStateSynced({game:wire(checkpoint)}));
    const patched=gameReducer(guest,remoteDeltasApplied({delta:wire(delta)})).game;
    assert.equal(patched.factions[FID].era.plans.progressById[rail],research);
    assert.equal(patched.worldSites.byId[works].materialsDelivered,2);
    assert.equal(patched.worldSites.byId[machine].civilDispatch.mode,'paused');
    assert.equal(getCivicConstructionForFaction(patched,FID,'rail_works',own.regionId).ready,false);
    const next=structuredClone(gameReducer(undefined,remoteStateSynced({
        game:wire(checkpoint),trailingDeltas:[{delta:wire(delta)}],authoritative:true,
    })).game);
    const account=next.factions[FID];
    const money=account.money;
    const before=applyWorkerProgressToSite(next,works,{mode:'build',power:1,workerFactionId:FID});
    assert.equal(before.code,'waiting_building_prerequisites');
    delete next.worldSites.byId[machine].civilDispatch;
    account.era.plans.progressById[rail]=getEraStrategicPlanById(rail).cost-.01;
    next.simulationTimeMs=10_000;
    stepAutonomousEraProgression(next,null,{force:true});
    stepAutonomousEraProgression(next,null,{force:true});
    assert.equal(account.era.plans.completedIds.filter(id=>id===rail).length,1);
    assert.ok(getCivicConstructionForFaction(next,FID,'rail_works',own.regionId).ready);
    const after=applyWorkerProgressToSite(next,works,{mode:'build',power:1,workerFactionId:FID});
    assert.equal(after.ok,true,JSON.stringify(after));
    assert.equal(next.worldSites.byId[works].materialsDelivered,3);
    assert.equal(account.money,money);
});
