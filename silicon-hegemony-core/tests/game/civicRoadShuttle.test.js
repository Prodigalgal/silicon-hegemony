import test from 'node:test';
import assert from 'node:assert/strict';
import { BattlefieldSimulation } from '../../src/game/battlefield/battlefieldSim.js';
import { captureBattlefieldSnapshot,hydrateBattlefieldSnapshot } from '../../src/game/battlefield/simulation/battlefieldSnapshot.js';
import { requestCivicRoadShuttle, getCivicRoadShuttles, stepCivicRoadShuttles, civicShuttleReceipts } from '../../src/game/battlefield/logistics/civicRoadShuttle.js';
import { withSandboxTerrainEdits, SOVEREIGNTY_W, SOVEREIGNTY_H } from '../../src/game/sovereignty/sovereigntyRaster.js';
import { planeDistanceMetres } from '../../src/game/battlefield/navigation/planarCourse.js';

import { openCivicRoadShuttleFixture } from '../fixtures/civicRoadShuttleFixture.mjs';
const F='faction_1';
function openFixture(t,era,assisted) {
    const fixture=openCivicRoadShuttleFixture(era,assisted);
    t.after(fixture.dispose);
    return fixture;
}

for(const [startingEra,assisted] of [['classical',true],['industrial',false],['modern',false],['silicon',false]])test(startingEra+' civic rider service boards, cold resumes and unloads only at a safe stop',t=>{
    const {sim,state,rider,companion,origin,dest,cupboard,era}=openFixture(t,startingEra,assisted);
    const cmd={originId:origin.id,destinationId:dest.id,requestId:'passengers-only',withAssistant:assisted};
    const order=requestCivicRoadShuttle(sim,state,F,cmd);
    assert.equal(order.ok,true,JSON.stringify(order));
    assert.ok(requestCivicRoadShuttle(sim,state,F,cmd).deduplicated);
    assert.equal(requestCivicRoadShuttle(sim,state,F,{...cmd,withAssistant:!assisted}).ok,false);
    assert.equal(cupboard().fuel,12);
    assert.equal(sim.convoys.some(c=>c.id===order.id),false,'civil shuttle does not enter the ordinary convoy runtime');
    let runtime=sim, loaded=false;
    const seen=new Set();
    for(let tick=0;tick<5400;tick++){
        runtime.simTimeSec+=.05;
        stepCivicRoadShuttles(runtime,state,.05);
        const car=getCivicRoadShuttles(runtime)[0];
        if(!car)break;
        seen.add(car.shuttlePhase);
        if(car.shuttlePhase==='driving'&&!loaded){
            assert.equal(car.withAssistant,assisted);
            assert.equal(car.carriedUnitCount,2);
            if(assisted)assert.ok(car.people.some(p=>p.index===rider&&p.assisted));
            const store=new BattlefieldSimulation({capacity:runtime.capacity});
            hydrateBattlefieldSnapshot(store,JSON.parse(JSON.stringify(captureBattlefieldSnapshot(runtime))));
            runtime=store; loaded=true;
            assert.equal(getCivicRoadShuttles(runtime)[0].carriedUnitCount,2);
        }
    }
    const receipt=civicShuttleReceipts(runtime).find(c=>c.id===order.id);
    assert.ok(loaded&&seen.has('unloading'),JSON.stringify([...seen]));
    assert.equal('requestId' in receipt,false);
    assert.equal('withAssistant' in receipt,false);
    assert.deepEqual([receipt.phase,receipt.count,receipt.paid,receipt.arrivedAsPlanned],['completed',2,era>=2?1:0,true]);
    assert.equal(cupboard().fuel,era>=2?11:12);
    assert.equal(runtime.embarkedFerryId[rider],-1);
    assert.equal(runtime.embarkedFerryId[companion],-1);
});

test('municipal road closure keeps both civic riders aboard until the access actually opens',t=>{
    const {sim,state,rider,companion,origin,dest,cupboard}=openFixture(t,'modern',false);
    const denied=requestCivicRoadShuttle(sim,state,F,{originId:origin.id,destinationId:origin.id,requestId:'invalid'});
    assert.equal(denied.ok,false);
    const action={originId:origin.id,destinationId:dest.id,requestId:'closed-road'};
    assert.ok(requestCivicRoadShuttle(sim,state,F,action).ok);
    let runtime=sim,before,oldMap,closedAt,restored=false,halted=false;
    for(let j=0;j<2000;j++){
        runtime.simTimeSec+=.05;
        stepCivicRoadShuttles(runtime,state,.05);
        const c=getCivicRoadShuttles(runtime)[0];
        if(!c)break;
        if(c.shuttlePhase==='driving'&&!before){
            const gx=Math.floor(c.x*SOVEREIGNTY_W),gy=Math.floor(c.y*SOVEREIGNTY_H);
            const around={};
            for(let dx=-5;dx<=5;dx++)for(let dy=-5;dy<=5;dy++) if(dx||dy)around[(gy+dy)*SOVEREIGNTY_W+gx+dx]={kind:'water',regionId:origin.regionId};
            oldMap=state.campaignMap;
            state.campaignMap=withSandboxTerrainEdits(oldMap,around);
            dest.disabled=true;state.worldSites.structureRevision++;
            before=[c.x,c.y];closedAt=runtime.simTimeSec;
        }
        if(before&&!restored&&runtime.simTimeSec-closedAt>2){
            assert.equal(c.shuttlePhase,'hold_exit');
            assert.equal(runtime.embarkedFerryId[rider],c.id);
            assert.equal(runtime.embarkedFerryId[companion],c.id);
            assert.ok(planeDistanceMetres(before,[c.x,c.y])<.01);
            const saved=new BattlefieldSimulation({capacity:runtime.capacity});
            hydrateBattlefieldSnapshot(saved,JSON.parse(JSON.stringify(captureBattlefieldSnapshot(runtime))));
            runtime=saved;halted=true;
            assert.equal(getCivicRoadShuttles(runtime)[0].shuttlePhase,'hold_exit');
            // A real map revision clears the road, while the original
            // destination remains closed; disembark only onto the safe curb.
            state.campaignMap=oldMap; restored=true;
        }
    }
    const final=civicShuttleReceipts(runtime)[0];
    assert.ok(halted&&restored,JSON.stringify(final));
    assert.deepEqual([final.phase,final.count,final.paid,final.arrivedAsPlanned],['completed',2,1,false]);
    assert.equal(cupboard().fuel,11);
    assert.equal(runtime.embarkedFerryId[rider],-1);
    assert.equal(runtime.embarkedFerryId[companion],-1);
});


test('a powerless road shuttle boards then unloads without creating fuel debt or a success receipt',t=>{
    const {sim,state,rider,companion,origin,dest,cupboard}=openFixture(t,'modern',false);
    cupboard().fuel=0;
    const {ok,id}=requestCivicRoadShuttle(sim,state,F,{originId:origin.id,destinationId:dest.id,requestId:'no-fuel'});
    assert.ok(ok);
    const seen=new Set();
    for(let j=0;j<1800;j++){
        sim.simTimeSec+=.05;stepCivicRoadShuttles(sim,state,.05);
        const c=getCivicRoadShuttles(sim)[0];
        if(!c)break;
        assert.notEqual(c.shuttlePhase,'driving');
        seen.add(c.shuttlePhase);
    }
    const receipt=civicShuttleReceipts(sim).find(c=>c.id===id);
    assert.ok(seen.has('boarding')&&seen.has('unloading'));
    assert.equal(receipt.phase,'service_cancelled');assert.equal(receipt.paid,0);
    assert.equal(cupboard().fuel,0);
    assert.equal(sim.embarkedFerryId[rider],-1);assert.equal(sim.embarkedFerryId[companion],-1);
});