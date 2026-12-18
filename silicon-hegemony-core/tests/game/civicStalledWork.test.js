import test from 'node:test';
import assert from 'node:assert/strict';
import { BattlefieldSimulation } from '../../src/game/battlefield/battlefieldSim.js';
import { BATTLEFIELD_ROLES as R, SOCIETY_TASK_STATES as TASK, ROLE_SPEC_BY_CODE, CARRY_KINDS } from '../../src/game/battlefield/battlefieldCatalog.js';
import { SANDTABLE_WORLD_W as W, SANDTABLE_WORLD_H as H, metresToWorld } from '../../src/game/physicalScale.js';
import { observeCivicTravel, deferUnloadedCivicTarget } from '../../src/game/battlefield/society/civicTaskProgress.js';
import { currentCivicDecision, recentlyUnreachableWorksite } from '../../src/game/battlefield/society/civicDecisions.js';
import { railCivicWorkPoint } from '../../src/game/battlefield/society/civicWorkApproach.js';
import { stepSocietyWorker } from '../../src/game/battlefield/society/societyWorkers.js';

const spec=ROLE_SPEC_BY_CODE[R.WORKER], DT=.05;
function railFixture({ passable=()=>true }={}) {
    const sim=new BattlefieldSimulation({capacity:8});
    const head={id:'rail:blue',headX:.5,headY:.5,headYaw:0,factionId:'blue',status:'constructing',
        waypoints:[[.5,.5],[.58,.5]],materialsRequired:12,materialsDelivered:0};
    const site={id:head.id,planeX:head.headX,planeY:head.headY,isRailCorridor:true,corridor:head,status:'constructing',ownerFactionId:'blue'};
    const i=sim.spawnUnit({role:R.WORKER,x:.5024,y:.5,exactPosition:true,factionId:'blue'});
    assert.ok(i>=0);
    sim.goalX[i]=sim.x[i]; sim.goalY[i]=sim.y[i];
    sim.taskState[i]=TASK.WORKER_BUILD_OR_REPAIR;
    sim.taskTargetSiteId[i]=site.id;
    sim.taskTimer[i]=.6;
    sim.railCorridors.push(head);
    const state={worldSites:{byId:{}},factions:{},};
    const frame={sim,state,dt:DT,deferStateWrites:true,isCellPassable:passable,terrainCost:[1],RW:1,RH:1,
        _footprints:new Map(), jobAssignCount:new Map([[site.id,1]]), resolveWorkerTarget:id=>id===head.id?site:null,
        computeWorkPointForTarget:(_site,index,radius)=>railCivicWorkPoint(head,index,radius,passable),
        distanceToSiteEdge:(_,x,y)=>Math.max(0,Math.hypot((x-head.headX)*W,(y-head.headY)*H)-.14)};
    const tick=()=>{sim.simTimeSec+=DT;sim.stepCount++;
        stepSocietyWorker(frame,{i,fid:'blue',fIdx:0,spec,ux:sim.x[i],uy:sim.y[i],ownJobs:[],operationalSites:[]});};
    return {sim,state,frame,site,i,tick};
}

test('old normalized rail stance is outside work reach; actual walking enters reach and emits one rail labor pulse',()=>{
    const {sim,site,frame,i,tick}=railFixture();
    assert.ok(frame.distanceToSiteEdge(site,sim.x[i],sim.y[i])>spec.worldRadius+.24);
    const position=[sim.x[i],sim.y[i]];
    const initialTimer=sim.taskTimer[i];
    for(let n=0;n<320&&!sim.pendingSocietyMutations.length;n++) tick();
    assert.equal(sim.pendingSocietyMutations.length,1);
    const pulse=sim.pendingSocietyMutations[0];
    assert.equal(pulse.type,'worker_site_progress');
    assert.equal(pulse.mode,'build_rail');
    assert.equal(pulse.siteId,site.id);
    assert.ok(sim.taskTimer[i]<initialTimer && sim.simTimeSec>1);
    assert.notDeepEqual([sim.x[i],sim.y[i]],position);
    assert.notEqual(currentCivicDecision(sim,i)?.reason,'work_approach_stalled');
});

test('unloaded stationary rail task replans once, then frees its slot and avoids immediate reacquisition',()=>{
    const {sim,state,frame,site,i,tick}=railFixture({passable:()=>false});
    const position=[sim.x[i],sim.y[i]], initialTimer=sim.taskTimer[i];
    for(let n=0;n<1300&&sim.taskState[i]!==TASK.IDLE;n++) tick();
    assert.equal(sim.taskState[i],TASK.IDLE);
    assert.equal(sim.taskTargetSiteId[i],null);
    assert.equal(sim.simTimeSec.toFixed(2),'34.05');
    assert.deepEqual([sim.x[i],sim.y[i]],position);
    assert.ok(initialTimer>0);
    assert.equal(sim.pendingSocietyMutations.length,0);
    assert.equal(frame.jobAssignCount.get(site.id),0);
    assert.equal(currentCivicDecision(sim,i)?.reason,'work_approach_stalled');
    assert.equal(recentlyUnreachableWorksite(sim,state,i,site.id),true);
    sim.simTimeSec+=28;
    assert.equal(recentlyUnreachableWorksite(sim,state,i,site.id),false);
});

test('slow real approach, handoff progress and genuine queueing are not dropped; carried boxes are never released',()=>{
    const {sim,frame,site,i}=railFixture();
    const metre=metresToWorld(1)/W;
    sim.goalX[i]=sim.x[i]+48*metre;
    for(let seconds=0;seconds<130;seconds++){
        sim.simTimeSec=seconds;
        sim.x[i]+=metre*.12;
        assert.equal(observeCivicTravel(sim,i,'slow-civilian-training'),'moving');
    }
    for(let seconds=130;seconds<260;seconds++){
        sim.simTimeSec=seconds;
        assert.equal(observeCivicTravel(sim,i,'queued-civic-pickup',{waiting:true}),'held');
    }
    for(let seconds=260;seconds<314;seconds++){
        sim.simTimeSec=seconds;
        assert.equal(observeCivicTravel(sim,i,'current-handoff',{phaseProgress:(seconds-260)*.06}),'moving');
    }
    sim.carryKind[i]=CARRY_KINDS.MATERIALS;
    assert.equal(deferUnloadedCivicTarget(frame,i,site.id),false);
    assert.equal(sim.taskTargetSiteId[i],site.id);
    assert.equal(sim.carryKind[i],CARRY_KINDS.MATERIALS);
});
