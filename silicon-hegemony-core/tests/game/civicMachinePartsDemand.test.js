import assert from 'node:assert/strict';
import test from 'node:test';
import { RealtimeSimulationEngine } from '../../src/engine/RealtimeSimulationEngine.js';
import { buildProceduralCampaignGameState } from '../../src/game/campaignMap/campaignGameInitializer.js';
import { advanceEconomySimulation } from '../../src/game/economyResourceSystem.js';
import { BATTLEFIELD_ROLES as ROLE, SOCIETY_TASK_STATES as TASK } from '../../src/game/battlefield/battlefieldCatalog.js';
import { disposeBattlefieldSimulation, getBattlefieldSimulation } from '../../src/game/battlefield/battlefieldRegistry.js';
import { queueOrApplyMutation, flushPendingSocietyMutations } from '../../src/game/battlefield/society/societyMutations.js';
import { getSiteWorkCargo } from '../../src/game/battlefield/logistics/constructionCommitments.js';
import { constructWorldSiteAtPoint } from '../../src/game/sovereignty/worldSites.js';
import { getSiteFootprint,getSiteFootprintWorkPoint } from '../../src/game/sovereignty/worldSiteGeometry.js';
import { metresToWorld } from '../../src/game/physicalScale.js';

const factionId='faction_1';
function makeTown(t) {
    const engine=new RealtimeSimulationEngine();
    const state=engine.initializeState(buildProceduralCampaignGameState(
        [{name:'Harbor',isHuman:true},{name:'Oak',isHuman:true}],
        {pixelSandbox:true,startingEra:'silicon',frontierFounding:false,regionCount:48,
            archetype:'coastal_rim',mapSeed:'LEGACY-ROTATION-AUDIT'}));
    t.after(()=>disposeBattlefieldSimulation(state.battlefieldSessionId));
    const city=state.worldSites.byId['site:city:sector_002'];
    assert.equal(city.ownerFactionId,factionId);
    const id=state.totalWarSandbox.settlements.byTerritoryId[city.regionId];
    const stock=()=>state.totalWarSandbox.settlements.byId[id].storage;
    const economy=()=>state.totalWarSandbox.economy.bySettlementId[id];
    Object.assign(stock(),{machine_parts:6,metal:75,power:72,fuel:31,
        wood:45,logs:42,stone:45,masonry:48,industrial_materials:100});
    return {state,city,stock,economy};
}

test('without a parts consumer a real civic economy cycle preserves the reserve; a powered parts workshop can still produce',t=>{
    const {state,city,stock,economy}=makeTown(t);
    advanceEconomySimulation(state,{nowMs:10_000});
    assert.equal(economy().consumed.machine_parts,0);
    assert.equal(economy().production.machine_parts,0);
    assert.equal(stock().machine_parts,6);
    state.worldSites.byId['parts-plant']={...city,id:'parts-plant',kind:'machine_works',
        isCapital:false,status:'operational',eraTier:4,level:2,hp:130,maxHp:130};
    const before=stock().machine_parts;
    advanceEconomySimulation(state,{nowMs:20_000});
    assert.ok(economy().production.machine_parts>0);
    assert.equal(economy().consumed.machine_parts,0);
    assert.ok(stock().machine_parts>before);
});

test('a genuine civic workshop order consumes a part for its first material receipt, not during a quiet economy tick',t=>{
    const {state,city,stock}=makeTown(t);
    const build=constructWorldSiteAtPoint(state,{
        factionId,kind:'repair_workshop',planeX:city.planeX+.022,planeY:city.planeY,
    });
    assert.ok(build.ok,build.error);
    const site=state.worldSites.byId[build.site.id];
    assert.equal(site.status,'constructing');
    assert.equal(getSiteWorkCargo(site).machine_parts,1);
    const sim=getBattlefieldSimulation(state.battlefieldSessionId);
    const xy=getSiteFootprintWorkPoint(getSiteFootprint(site),0,metresToWorld(.25));
    const unitIndex=sim.spawnUnit({factionId,role:ROLE.WORKER,x:xy[0],y:xy[1],
        campaignMap:state.campaignMap,exactPosition:true,ignoreFactionLimit:true});
    assert.ok(unitIndex>=0);
    sim.taskState[unitIndex]=TASK.WORKER_BUILD_OR_REPAIR;
    sim.taskTargetSiteId[unitIndex]=site.id;
    const before=stock().machine_parts;
    const initialDeliveries=site.materialsDelivered??0;
    queueOrApplyMutation(sim,state,{type:'worker_site_progress',mode:'build',power:1,
        factionId,siteId:site.id,unitIndex,unitUid:sim.unitUid[unitIndex]},true);
    assert.equal(stock().machine_parts,before);
    flushPendingSocietyMutations(sim,state);
    assert.equal(state.worldSites.byId[site.id].materialsDelivered,initialDeliveries+1);
    assert.equal(stock().machine_parts,before-1);
    flushPendingSocietyMutations(sim,state);
    advanceEconomySimulation(state,{nowMs:10_000});
    assert.equal(stock().machine_parts,before-1);
});
