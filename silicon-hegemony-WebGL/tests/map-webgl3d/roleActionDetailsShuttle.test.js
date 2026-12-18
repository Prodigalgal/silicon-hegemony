import test from 'node:test';
import assert from 'node:assert/strict';
import { Scene } from 'three';
import { syncCivicShuttleDisplay, disposeCivicShuttleDisplay } from '../../src/map-webgl3d/units/webglCivicShuttles.js';
import { applyCivicShuttleFrame, makeCivicShuttleFrame } from '../../src/services/civicShuttleReplica.js';
import { metresToWorld } from '@silicon-hegemony/core/game/physicalScale.js';
import { SANDTABLE_WIDTH as W, SANDTABLE_DEPTH as D } from '../../src/map-webgl3d/webglSandtableLayout.js';
import { COURSE } from './roleActionDetailsCourse.js';

test('four real municipal skins consume fixed Worker rows; wheels steer, spin and stay on terrain without moving the boarding ramp',t=>{
    const active=[1,2,3,4].map((eraIndex,i)=>({ id:61+i,eraIndex,mode:'road',factionId:'city',x:.48+i*.003,y:.43,yaw:0,shuttlePhase:'driving',carriedUnitCount:2 }));
    const sim={societyStats:{_civicShuttleService:{active,history:[]}}},replica={isLocalWorkerReplica:true,simTimeSec:0};
    let yaw=0,grade=0,bank=0;
    const surface=(x,z)=>.65+grade*((x-.5)*W*Math.sin(yaw)+(z-.5)*D*Math.cos(yaw))
        +bank*((x-.5)*W*Math.cos(yaw)-(z-.5)*D*Math.sin(yaw));
    const high={scene:new Scene(),sampleSurfaceElev:surface},low={scene:new Scene(),sampleSurfaceElev:surface};
    const old=Object.getOwnPropertyDescriptor(globalThis,'document'),doc={documentElement:{dataset:{civicFxQuality:'high'}}};
    Object.defineProperty(globalThis,'document',{value:doc,configurable:true});
    t.after(()=>{disposeCivicShuttleDisplay(high);disposeCivicShuttleDisplay(low);if(old)Object.defineProperty(globalThis,'document',old);else delete globalThis.document;});
    const sync=()=>{
        applyCivicShuttleFrame(replica,makeCivicShuttleFrame(sim),performance.now()-150,false);
        doc.documentElement.dataset.civicFxQuality='high';syncCivicShuttleDisplay(high,replica,'city');
        doc.documentElement.dataset.civicFxQuality='low';syncCivicShuttleDisplay(low,replica,'city');
    };
    const seen=active.map(()=>new Map());let wheelFrames=0,steering=0;
    for(const [velocity,turn,g,b,hold] of COURSE){
        grade=g;bank=b;
        for(let j=0;j<(hold?hold*10:11);j++){
            const speed=velocity*4;
            yaw+=turn*.1;
            for(const c of active){c.yaw=yaw;c.x+=Math.sin(yaw)*metresToWorld(speed)*.1/W;c.y+=Math.cos(yaw)*metresToWorld(speed)*.1/D;}
            replica.simTimeSec+=.1;sync();
            const h=high._civicShuttleDisplay,q=low._civicShuttleDisplay;
            active.forEach((c,i)=>{
                const cursor=h.details[i],st=h.roads.get(c.id);
                const body=h.bodies[i].instanceMatrix.array,ref=q.bodies[i].instanceMatrix.array;
                if(cursor.id && Array.from(body.slice(0,16)).some((x,k)=>Math.abs(ref[k]-x)>2e-6)) {
                    if(!seen[i].has(cursor.id))seen[i].set(cursor.id,new Set());seen[i].get(cursor.id).add(cursor.cue);
                }
                const wheels=h.tyres.instanceMatrix.array,calm=q.tyres.instanceMatrix.array;
                for(let n=0;n<4;n++){
                    const k=(i*4+n)*16;
                    assert.equal(wheels[k+13],calm[k+13],'wheel centre keeps its ground height independent of the chassis accent');
                    if(Array.from(wheels.slice(k,k+12)).some((x,j)=>Math.abs(x-calm[k+j])>1e-5))wheelFrames++;
                }
                if(Math.abs(st.steer)>.01)steering++;
            });
        }
    }
    t.diagnostic(JSON.stringify({shuttle:seen.map(x=>x.size),wheelFrames,steering}));
    for(const m of seen){assert.ok(m.size>=20,[...m.keys()].join(', '));}
    assert.ok(wheelFrames>0&&steering>0);
    // A replayed frame and a wall-clock interpolation do not advance wheel travel.
    const h=high._civicShuttleDisplay,spin=h.roads.get(61).spin;
    const retained=replica.civicShuttleFrame;retained.receivedAt=performance.now();
    doc.documentElement.dataset.civicFxQuality='high';syncCivicShuttleDisplay(high,replica,'city');assert.equal(h.roads.get(61).spin,spin);
    active[0].shuttlePhase='boarding';active[0].passengerTransfer={ramp:{deployment:.6,deck:[.48,.43],shore:[.479,.43],deckHeight:.08,width:.08}};
    replica.simTimeSec+=.1;sync();
    assert.equal(h.details[0].id,null);assert.equal(h.ramp.count,1);
    assert.equal(h.bodies[0].instanceMatrix.array[1],0);
    assert.equal(h.tyres.count,16);assert.equal(h.spokes.count,16);
});
