import test from 'node:test';
import assert from 'node:assert/strict';
import process from 'node:process';
import fs from 'node:fs';
import { WebglSandboxConvoysLayer } from '../../src/map-webgl3d/webglSandboxConvoysLayer.js';
import { metresToWorld } from '@silicon-hegemony/core/game/physicalScale.js';
import { ROAD_WHEELS } from '@silicon-hegemony/core/game/battlefield/logistics/roadLoadingLayout.js';
import { Matrix4, Vector3 } from 'three';
import { SANDTABLE_WIDTH as W,SANDTABLE_DEPTH as D,worldToPlane } from '../../src/map-webgl3d/webglSandtableLayout.js';
import { COURSE } from './roleActionDetailsCourse.js';

test('six-wheel cargo truck accents preserve all wheel contacts, yielding to handling; other freight roots remain unchanged',t=>{
const high=new WebglSandboxConvoysLayer(),low=new WebglSandboxConvoysLayer();
const cfg=[['cartMesh','road',1],['truckMesh','road',3],['trainMesh','rail',3],['woodenFerryMesh','sea',1],['modernFerryMesh','sea',3],['planeMesh','air',3]];
const convoys=cfg.map(([,mode,eraIndex],i)=>({id:i+71,mode,eraIndex,factionId:'blue',purpose:'trade',x:.48,y:.5+.003*i,yaw:0,status:'enroute',carriedUnitCount:0,hp:100,prevWheelAngle:0,wheelAngle:0}));
const courier={id:81,x:.49,y:.49,z:.015,yaw:0,pitch:0,roll:0,status:'cruise',factionId:'blue'};
const sim={convoys,airSorties:[courier],simTimeSec:0,stepCount:0,accumulatorSec:.025};
let yaw=0,grade=0,bank=0,worst=0;
const ground=(x,z)=>.65+grade*((x-.5)*W*Math.sin(yaw)+(z-.5)*D*Math.cos(yaw))+bank*((x-.5)*W*Math.cos(yaw)-(z-.5)*D*Math.sin(yaw));
const old=Object.getOwnPropertyDescriptor(globalThis,'document'),doc={documentElement:{dataset:{civicFxQuality:'high'}}};Object.defineProperty(globalThis,'document',{value:doc,configurable:true});t.after(()=>{if(old)Object.defineProperty(globalThis,'document',old);else delete globalThis.document;});
const sets=cfg.map(()=>new Map());sets.push(new Map());
function tally(i,key,c){if(!c?.id)return;const a=high[key].instanceMatrix.array,b=low[key].instanceMatrix.array;if(!Array.from(a.subarray(0,16)).some((v,k)=>Math.abs(v-b[k])>2e-6))return;if(!sets[i].has(c.id))sets[i].set(c.id,new Set());sets[i].get(c.id).add(c.cue);}
try{
    for(const [speed,turn,g,b,hold]of COURSE){grade=g;bank=b;
        for(let f=0;f<(hold?hold*10:11);f++){
            yaw+=turn*.1;const move=Math.abs(speed);
            for(const c of [...convoys,courier]){
                c.prevX=c.x;c.prevY=c.y;c.prevYaw=c.yaw;c.yaw=yaw;
                c.x+=Math.sin(yaw)*metresToWorld(speed)*.1/W;c.y+=Math.cos(yaw)*metresToWorld(speed)*.1/D;
                c.vx=(c.x-c.prevX)/.1;c.vy=(c.y-c.prevY)/.1;c.prevWheelAngle=c.wheelAngle??0;c.wheelAngle=c.prevWheelAngle+speed*.22;
                c.moveSpeedRatio=Math.min(1,move/3);
                if(c.mode==='air'||c===courier){c.prevZ=c.z??.018;c.z=c.prevZ+g*.00002;c.pitch=g;c.roll=b;}
                if(c.mode==='sea'){c.roll=b*.3;c.gateProgress=0;}
            }
            sim.simTimeSec+=.1;++sim.stepCount;
            const input={battlefieldSim:sim,sampleSurfaceElev:ground,enabled:true,elapsedSec:sim.simTimeSec,isPaused:false,dt:.1};
            doc.documentElement.dataset.civicFxQuality='high';high.sync(input);doc.documentElement.dataset.civicFxQuality='low';low.sync(input);
            tally(1,'truckMesh',high._truckDetailCursors[0]);
            for(const [key]of [cfg[0],cfg[2],cfg[3],cfg[5]]){
                assert.deepEqual(high[key].instanceMatrix.array.subarray(0,16),low[key].instanceMatrix.array.subarray(0,16),key+' remains on its original root');
            }
            const m=new Matrix4();high.truckMesh.getMatrixAt(0,m);
            const attr=high.truckTrimMesh.geometry.attributes;
            const travel=[...attr.aFrontMiddleTravel.array.slice(0,4),...attr.aRearTravel.array.slice(0,2)],{halfTrack,axleZ}=ROAD_WHEELS.truck;
            for(let n=0;n<6;n++){const v=new Vector3(n%2?halfTrack:-halfTrack,travel[n],axleZ[n>>1]).applyMatrix4(m);
                worst=Math.max(worst,Math.abs(v.y-ground(...worldToPlane(v.x,v.z)))/metresToWorld(1));}
        }
    }
    const metrics=Object.fromEntries([...cfg.map(x=>x[0]),'sortie visual'].map((k,i)=>[k,{count:sets[i].size,events:Object.fromEntries([...sets[i]].map(([id,v])=>[id,[...v]]))}]));
    assert.ok(sets[1].size>=20);assert.ok(worst<.0006,'existing 0.6 mm six-wheel contact contract: '+worst);
    const truck=convoys[1];truck.cargoHandling={operation:'load',phase:'transfer'};sim.simTimeSec+=.1;sim.stepCount++;
    doc.documentElement.dataset.civicFxQuality='high';high.sync({battlefieldSim:sim,sampleSurfaceElev:ground,enabled:true,elapsedSec:sim.simTimeSec,dt:.1});
    assert.equal(high._truckDetailCursors[0].id,null,'cargo contact preempts body details');
    if(process.env.ACTION_FREIGHT_EVIDENCE)fs.writeFileSync(process.env.ACTION_FREIGHT_EVIDENCE,JSON.stringify({metrics,worstTruckContactMetres:worst},null,2));
    t.diagnostic(JSON.stringify({truck:sets[1].size,worstTruckContactMetres:worst}));
}finally{high.dispose();low.dispose();}

});
