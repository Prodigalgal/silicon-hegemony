import process from 'node:process';

import { evaluateVoxelLimbTransform, LIMB_IDS } from '../../src/assets/rigAssetCatalog.js';
import { boneRow, createMountPalette, DRAFT_HEAD, mountedPoint, writeDraftNeck } from '../../src/assets/rig/mountedRig.js';

import { writeFileSync } from 'node:fs';
import { COURSE } from './roleActionDetailsCourse.js';
import { metresToWorld } from '@silicon-hegemony/core/game/physicalScale.js';
import { SANDTABLE_WIDTH as W, SANDTABLE_DEPTH as D } from '../../src/map-webgl3d/webglSandtableLayout.js';
import { isRoleUnlockedForEra } from '@silicon-hegemony/core/game/eraCatalog.js';
import test from 'node:test';
import assert from 'node:assert/strict';
import { BattlefieldSimulation } from '@silicon-hegemony/core/game/battlefield/battlefieldSim.js';
import { BATTLEFIELD_ROLES as R } from '@silicon-hegemony/core/game/battlefield/battlefieldCatalog.js';
import { getGroundUnitDimensions } from '@silicon-hegemony/core/game/battlefield/groundUnitDimensions.js';
import { WebglVoxelUnitsLayer } from '../../src/map-webgl3d/webglVoxelUnitsLayer.js';
import { applyVehicleWaveToHull } from '../../src/map-webgl3d/units/renderLivingUnits.js';

const ground = () => 0;
const IDENTITY=[1,0,0,0,0,1,0,0,0,0,1,0,0,0,0,1];
test('draft neck palette is shared with the shader, starts neutral, and leaves older palettes unchanged',()=>{
    const mount=createMountPalette(3);
    try{
        assert.equal(mount.data,mount.texture.value.image.data);
        assert.equal(mount.texture.value.image.width,4*(DRAFT_HEAD+1));
        for(const slot of [0,1,2])assert.deepEqual(Array.from(boneRow(mount,slot).slice(DRAFT_HEAD*16)),IDENTITY);
        const row=boneRow(mount,1),pivot=[.18,.38,-.06],vertex=[.22,.51,.12],meta=[LIMB_IDS.HORSE_HEAD,.8,0,0],anim=[0,0,0,0];
        const old=evaluateVoxelLimbTransform(vertex,pivot,meta,anim,0);
        assert.deepEqual(evaluateVoxelLimbTransform(vertex,pivot,meta,anim,0,{mount:row.subarray(0,DRAFT_HEAD*16)}),old);
        writeDraftNeck(mount,1,pivot,.16,-.11);
        const cp=Math.cos(.16),sp=Math.sin(.16),cy=Math.cos(-.11),sy=Math.sin(-.11);
        const [dx,dy,dz]=vertex.map((v,i)=>v-pivot[i]),z=dy*sp+dz*cp;
        const analytic=[pivot[0]+dx*cy+z*sy,pivot[1]+dy*cp-dz*sp,pivot[2]-dx*sy+z*cy];
        const addressed=mountedPoint(vertex,row,DRAFT_HEAD);
        assert.ok(addressed.every((v,i)=>Math.abs(v-analytic[i])<1e-6));
        assert.ok(evaluateVoxelLimbTransform(vertex,pivot,meta,anim,0,{mount:row}).some((v,i)=>Math.abs(v-old[i])>.002));
        writeDraftNeck(mount,1,pivot);
        assert.deepEqual(Array.from(row.slice(DRAFT_HEAD*16)),IDENTITY);
    }finally{mount.texture.value.dispose();}
});
const headSamples = new WeakMap();
// Resolve a real rendered head vertex on this asset, not merely a nonzero instance attribute.
function sampledDraftHead(bucket, slot, time) {
    const { geometry } = bucket.darkMesh;
    let sample = headSamples.get(geometry);
    if (!sample) {
        const attrs = geometry.attributes;
        const row = (a,i) => Array.from(a.array.subarray(i*a.itemSize,(i+1)*a.itemSize));
        let dist = -1;
        for (let i=0;i<attrs.position.count;i++) if (attrs.aLimbMeta.getX(i) === LIMB_IDS.HORSE_HEAD) {
            const p=row(attrs.position,i), pivot=row(attrs.aLimbPivot,i);
            const d=p.reduce((sum,x,j)=>sum+(x-pivot[j])**2,0);
            if (d>dist) {dist=d;sample={p,pivot,meta:row(attrs.aLimbMeta,i),joint:row(attrs.aLimbJoint,i)};}
        }
        assert.ok(sample,'a real horse-head vertex must exist on this asset');
        headSamples.set(geometry,sample);
    }
    const row = a=>a.array.subarray(slot*4,slot*4+4);
    return evaluateVoxelLimbTransform(sample.p,sample.pivot,sample.meta,row(bucket.animStateAttr),time,
        {joint:sample.joint,controls:row(bucket.rigControlsAttr),rig:row(bucket.rigStateAttr),mount:boneRow(bucket.mount,slot)});
}
function fixture(t) {
    const sim=new BattlefieldSimulation({capacity:24,seed:2719});
    const layer=new WebglVoxelUnitsLayer();
    t.after(()=>layer.dispose());
    return {sim,layer,spawn(role,x){
        const i=sim.spawnUnit({role,eraIndex:3,factionId:'test',x,y:.5,exactPosition:true});
        assert.ok(i>=0);
        sim.prevYaw[i]=sim.yaw[i]=0; return i;
    },sync(time,paused=false) {
        sim.simTimeSec=time;
        if (!paused) ++sim.stepCount;
        layer.sync({battlefieldSim:sim,detailScale:2,elapsedSec:time,isPaused:paused,
            sampleSurfaceElev:ground});
    }};
}

test('all 88 real ground meshes consume measured starts, turns, grade, camber and stop; stationary controls do not generate those events',t=>{
    const sim=new BattlefieldSimulation({capacity:160,seed:431});
    const layer=new WebglVoxelUnitsLayer(),quiet=new WebglVoxelUnitsLayer();
    t.after(()=>{layer.dispose();quiet.dispose();});
    const descriptor=Object.getOwnPropertyDescriptor(globalThis,'document');
    const env={documentElement:{dataset:{civicFxQuality:'high'}}};
    Object.defineProperty(globalThis,'document',{value:env,configurable:true});
    t.after(()=>{if(descriptor)Object.defineProperty(globalThis,'document',descriptor);else delete globalThis.document;});
    const actors=[];
    for(let era=0;era<5;era++)for(const role of Object.values(R)){
        if(!isRoleUnlockedForEra(role,era))continue;
        const i=sim.spawnUnit({role,eraIndex:era,factionId:'test',x:.45+.001*role,y:.43+.004*era,exactPosition:true});
        assert.ok(i>=0);sim.yaw[i]=sim.prevYaw[i]=0;
        actors.push({i,era,role,seen:new Set(),events:new Set(),evidence:{}});
    }
    let time=0,yaw=0,grade=0,bank=0;
    const norm=(_x,_y,out)=>{
        out[0]=-grade*Math.sin(yaw)-bank*Math.cos(yaw);out[1]=1;out[2]=-grade*Math.cos(yaw)+bank*Math.sin(yaw);return out;
    };
    const groundAt=(x,y)=>grade*((x-.5)*W*Math.sin(yaw)+(y-.5)*D*Math.cos(yaw))
        +bank*((x-.5)*W*Math.cos(yaw)-(y-.5)*D*Math.sin(yaw));
    for(const [speed,turn,g,b,long] of COURSE){
        grade=g;bank=b;
        for(let f=0;f<(long?long*10:11);f++){
            yaw+=turn*.1;
            for(const a of actors){
                const i=a.i;
                sim.prevYaw[i]=sim.yaw[i];sim.yaw[i]=yaw;
                sim.vx[i]=Math.sin(yaw)*metresToWorld(speed)/W;sim.vy[i]=Math.cos(yaw)*metresToWorld(speed)/D;
                sim.prevX[i]=sim.x[i];sim.prevY[i]=sim.y[i];sim.x[i]+=sim.vx[i]*.1;sim.y[i]+=sim.vy[i]*.1;
            }
            time+=.1;sim.stepCount++;sim.simTimeSec=time;
            const args={battlefieldSim:sim,detailScale:2,elapsedSec:time,isPaused:false,sampleSurfaceElev:groundAt,sampleSurfaceNormal:norm};
            env.documentElement.dataset.civicFxQuality='high';layer.sync(args);
            env.documentElement.dataset.civicFxQuality='low';quiet.sync(args);
            for(const a of actors){
                const c=layer._detailCursors[a.i],b=layer._unitBuckets[a.i];
                if(c?.id && Math.abs(c.pose.pitch)+Math.abs(c.pose.roll)>.001 && b?.liveCount>0){
                    const q=quiet._unitBuckets[a.i],slot=layer._unitSlots[a.i],other=quiet._unitSlots[a.i];
                    const diffs=(attr,ref,n)=>attr&&ref&&Array.from(attr.array.subarray(slot*n,slot*n+n)).some((x,k)=>Math.abs(x-ref.array[other*n+k])>2e-6);
                    const channels=[];
                    if(diffs(b.hullMesh.instanceMatrix,q.hullMesh.instanceMatrix,16))channels.push('root matrix');
                    if(diffs(b.animStateAttr,q.animStateAttr,4))channels.push('limb mode/blend');
                    if(b.mount?.rig?.axle) {
                        const high=sampledDraftHead(b,slot,time),low=sampledDraftHead(q,other,time);
                        if(high.some((x,j)=>Math.abs(x-low[j])>2e-6)){
                            const p=boneRow(b.mount,slot),r=boneRow(q.mount,other);
                            // Same sampled terrain and movement: all four real three-link hoof chains and the
                            // terrain-fitted axle/hitch chassis remain exactly where the low-motion render put them.
                            assert.ok(!diffs(b.hullMesh.instanceMatrix,q.hullMesh.instanceMatrix,16),'neck must not disturb axle/hitch');
                            for(let j=0;j<12*16;j++)assert.ok(Math.abs(p[j]-r[j])<2e-6,'hoof contact');
                            assert.deepEqual(Array.from(r.slice(DRAFT_HEAD*16,DRAFT_HEAD*16+16)),IDENTITY,'quiet neck stays at bind');
                            channels.push('real dark-mesh horse-head vertex; unshifted axle and four hoof chains');
                        }
                    } else if(diffs(b.rigControlsAttr,q.rigControlsAttr,4))channels.push('rig controls');
                    if(diffs(b.leftFootAttr,q.leftFootAttr,4)||diffs(b.rightFootAttr,q.rightFootAttr,4))channels.push('foot/suspension contacts');
                    if(!channels.length)continue;
                    a.seen.add(c.id);a.events.add(c.cue);
                    const e=a.evidence[c.id]??={events:new Set(),channels:new Set()};
                    e.events.add(c.cue);for(const ch of channels)e.channels.add(ch);
                }
            }
        }
    }
    t.diagnostic('Below requirement: '+JSON.stringify(actors.filter(a=>a.seen.size<20).map(a=>[a.role,a.era,a.seen.size])));
    if(process.env.ACTION_DETAIL_EVIDENCE_PATH){
        const rows=actors.map(a=>({role:Object.keys(R).find(k=>R[k]===a.role),era:a.era,count:a.seen.size,
            actions:Object.fromEntries(Object.entries(a.evidence).map(([id,x])=>[id,{events:[...x.events],channels:[...x.channels]}]))}));
        writeFileSync(process.env.ACTION_DETAIL_EVIDENCE_PATH,JSON.stringify({scope:'controlled motion-state fixture, Three instance and rig buffer changes vs same input at effective low; not a natural playthrough, GPU screenshot or player judgement',rows},null,2));
    }
    for(const a of actors){
        assert.ok(a.seen.size>=20,a.role+'@'+a.era+' '+[...a.seen]);
        assert.ok(a.events.has('turnRight')||a.events.has('tightTurn'),a.role+' turning');
        assert.ok(a.events.has('crest')||a.events.has('dip'),a.role+' terrain');
    }
    const groups=Object.fromEntries(actors.filter(a=>a.era===3).map(a=>[Object.keys(R).find(k=>R[k]===a.role),a.seen.size]));
    t.diagnostic(JSON.stringify({actualGround:actors.length,minimum:Math.min(...actors.map(a=>a.seen.size)),modern:groups}));
});

test('a live zero-gaze binding suppresses the accent without erasing its other authored tracks',async t=>{
    const f=fixture(t),w=f.spawn(R.WORKER,.49);
    f.sync(0);
    const b=f.layer._unitBuckets[w];
    await f.layer.assetRegistry.applyManifestPatch({unitPresentation:{[b.assetId]:{animation:{gaze:0}}}},{loadExternalModels:false});
    let independent=false;
    for(let k=1;k<=12;k++){
        f.sync(k*.08);
        assert.equal(b.animation.gaze,0);
        assert.ok(Math.abs(b.rigControlsAttr.getZ(0)-f.layer._attention.yaw[w])<1e-7,
            'an accent must not add to the historic gaze still easing towards the live zero setting');
        const p=f.layer._detailCursors[w]?.pose;
        if(p && Math.abs(p.gazeYaw)>1e-4 && Math.abs(p.pitch)+Math.abs(p.roll)>1e-3)independent=true;
    }
    assert.ok(independent,'the timed head look existed in the score; its independent torso track was not disabled');
});

test('a vehicle wave stays visible and drives all hull layers while the shadow remains on the ground',t=>{
    const f=fixture(t), v=f.spawn(R.TANK,.50), sim=f.sim;
    f.sync(3);
    const b=f.layer._unitBuckets[v], start=sim.x[v], y=sim.y[v];
    const rec={kind:'vehicle-wave',uid:sim.unitUid[v],startedSec:3,untilSec:4,tier:'flip',side:1,landing:[start+.001,y]};
    sim.impactRecoveryByUnit.set(v,rec);
    f.sync(3.50);
    assert.equal(b.liveCount,1);
    const matrix=(mesh)=>Array.from(mesh.instanceMatrix.array.slice(0,16));
    const h=matrix(b.hullMesh),height=getGroundUnitDimensions(R.TANK,3).height;
    assert.deepEqual(matrix(b.darkMesh),h);
    assert.deepEqual(matrix(b.accentMesh),h);
    assert.ok(h[5]<0,'hull inverts at half phase');
    const shadow=f.layer.contactShadowMesh.instanceMatrix.array;
    assert.ok(h[13]>shadow[13]+height*.75,'shadow never travels upwards with the vehicle');
    assert.equal(sim.x[v],start,'display must not move the Worker');
    assert.equal(f.layer._detailCursors[v].id,null,'impact preempts role details');
    sim.impactRecoveryByUnit.delete(v); f.sync(4);
    assert.ok(b.hullMesh.instanceMatrix.array[5]>0,'normal pose restored');
    sim.impactRecoveryByUnit.set(v,{uid:sim.unitUid[v],untilSec:4.5});f.sync(4.1);
    assert.equal(b.liveCount,0,'old body recovery keeps its existing ragdoll path');
});

test('wave composition preserves nonuniform scales and pivots at local body centre',()=>{
    const b={widthScale:2,heightScale:3,lengthScale:5,bodyCenterX:.4,bodyCenterZ:-.6,groundOffset:.75};
    const h=4, m=new Float64Array([2,0,0,0,0,3,0,0,0,0,5,0,1,2,3,1]);
    const local=[b.bodyCenterX,(h/2-b.groundOffset)/b.heightScale,b.bodyCenterZ];
    const centre=()=>[0,1,2].map(i=>m[12+i]+m[i]*local[0]+m[4+i]*local[1]+m[8+i]*local[2]);
    const before=centre();
    applyVehicleWaveToHull(m,0,b,h,{roll:1.38,pitch:-.17,lift:.7});
    [2,3,5].forEach((s,i)=>assert.ok(Math.abs(Math.hypot(...m.slice(i*4,i*4+3))-s)<1e-12));
    centre().forEach((n,i)=>assert.ok(Math.abs(n-before[i]-(i===1?.7*h:0))<1e-12));
});
