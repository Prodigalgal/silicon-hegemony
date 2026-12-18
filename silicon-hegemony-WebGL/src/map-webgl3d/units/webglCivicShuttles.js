import { createDetailCursor, resolveDetailActions, sampleActorDetail, readDetailProfile } from './roleActionDetails.js';
import { BoxGeometry, CylinderGeometry, DynamicDrawUsage, InstancedMesh, MeshStandardMaterial, Object3D, Vector3 } from 'three';
import { metresToWorld } from '@silicon-hegemony/core/game/physicalScale.js';
import { getSurfaceConvoyBodyScale } from '@silicon-hegemony/core/game/battlefield/battlefieldVehicleBounds.js';
import { getDisplayedCivicShuttles } from '../../services/civicShuttleReplica.js';
import { mergeBoxSpecs } from '../../assets/voxelPrimitiveBuilder.js';
import { commitInstancedRange, planeToWorld, planeXToWorldX, planeYToWorldZ, SANDTABLE_WIDTH, SANDTABLE_DEPTH } from '../webglSandtableLayout.js';

const LIMIT=14;
const SKINS=['cart','steam','road','silicon'];
const color=[0xa77948,0x8d694b,0x307caa,0x387e8d];
const box=(x,y,z,w,h,d,color)=>({x,y,z,w,h,d,color});

export function createCivicShuttleBody(variant, bindWheels = true) {
    const cart=variant===0,steam=variant===1, low=cart?.17:.22;
    const width=cart?.34:.34,shell=color[variant], seat=cart?0xe3c398:0xb0d5e0;
    const wheel=cart?0x504039:0x303840;
    const front=cart?.36:.55, rear=cart?-.35:-.39;
    return mergeBoxSpecs([
        box(0,low,0,width,.074,front-rear,shell),
        ...[-1,1].flatMap(side=>[
            box(side*.182,low+.06,-.115,.025,.082,.45,shell),
            box(side*.108,low+.064,-.125,.083,.038,.216,seat),
            ...(cart?[]:[
                box(side*.164,low+.217,-.13,.028,.077,.443,0x829fac),
                ...[-.32,-.1,.08].map(z=>box(side*.164,low+.183,z,.036,.17,.035,shell)),
                box(side*.144,low+.19,.25,.020,.094,.142,0x8eb6c8),
            ]),
            ...(bindWheels?[rear+.093,front-.093].map(z=>box(side*.181,.088,z,.052,.119,.132,wheel)):[]),
        ]),
        box(0,low+.098,.19,width*.88,.15,.13,shell),
        ...(cart?[box(0,low+.067,.395,.08,.045,.23,0x8b653e)]
            :[
                box(0,low+.279,-.131,.369,.029,.492,0xe7dcc4),
                box(0,low+.212,.248,.26,.096,.022,0x84aab9),
                box(0,low+.069,front-.074,.287,.066,.113,shell),
                ...[-.102,.102].map(x=>box(x,low+.056,front-.004,.058,.032,.012,0xe6d7b0)),
                ...(steam?[box(0,low+.184,.404,.043,.123,.049,0x514942)]
                    : variant===3?[box(0,low+.307,-.12,.255,.033,.196,0xa3c4ca)]:[]),
            ]),
    ],true);
}

function init(runtime) {
    const mount=(geometry,material,name,count=LIMIT)=>{
        const mesh=new InstancedMesh(geometry,material,count);
        mesh.name=name;mesh.frustumCulled=false;mesh.instanceMatrix.setUsage(DynamicDrawUsage);
        runtime.scene.add(mesh);return mesh;
    };
    return runtime._civicShuttleDisplay={
        bodies:SKINS.map((kind,i)=>mount(createCivicShuttleBody(i,false),
            new MeshStandardMaterial({vertexColors:true,flatShading:true,roughness:.87}),'resident-shuttle-'+kind)),
        // Original bind wheels were six static faces in a merged body. Replace them in this layer
        // only; tyre and asymmetrical hub/spoke share the exact same measured road transform.
        tyres:mount(new CylinderGeometry(.066,.066,.050,10,1).rotateZ(Math.PI/2),
            new MeshStandardMaterial({color:0x30383a,flatShading:true,roughness:.88}),'resident-shuttle-tyres',4*LIMIT),
        spokes:mount(mergeBoxSpecs([box(0,0,0,.053,.016,.104,0xadb2a9),
            box(0,.013,.004,.055,.079,.014,0x939e99),box(0,0,0,.060,.028,.028,0xbac7bc)],true),
            new MeshStandardMaterial({vertexColors:true,flatShading:true,roughness:.73}),'resident-shuttle-wheel-hubs',4*LIMIT),
        wheelPose:new Object3D(), roads:new Map(),
        ramp:mount(new BoxGeometry(1,1,1),new MeshStandardMaterial({color:0xc49865,roughness:.9}),'resident-shuttle-ramp'),
        badge:mount(new BoxGeometry(1,1,1),new MeshStandardMaterial({color:0xffb74c,roughness:.8}),'resident-shuttle-hold'),
        pose:new Object3D(), deck:new Vector3(),curb:new Vector3(),vector:new Vector3(),
    };
}
const empty=()=>({cart:0,steam:0,road:0,silicon:0,ramps:0,holds:0});
const sample=(runtime,x,y)=>runtime.sampleSurfaceElev?.(x,y)??.65;
// Do not read camera/interpolated positions into skeleton history. A row can be drawn many times
// between Worker snapshots. No motion is inferred at spawn, on time reversal, or beyond a plausible step.
function readRoadObservation(pool,runtime,row,t,scale,frame){
    let h=pool.roads.get(row.id);
    if(!h || t<h.t || t-h.t>1.5){h={t:NaN,spin:0,steer:0,speed:0,moving:false};pool.roads.set(row.id,h);}
    if(h.t===t || (frame && frame===h.frame))return h;
    const x=planeXToWorldX(row.x),z=planeYToWorldZ(row.y),yaw=row.yaw??0, dt=t-h.t;
    const dx=x-(h.x??x),dz=z-(h.z??z),d=Math.hypot(dx,dz),travel=dx*Math.sin(yaw)+dz*Math.cos(yaw);
    const limit=metresToWorld(45)*Math.max(0,dt);
    const onRoute=row.shuttlePhase==='driving'||row.shuttlePhase==='seeking_exit';
    const ok=dt>0 && d<=limit && onRoute;
    h.speed=ok?Math.min(3,d/dt/metresToWorld(6)):0;
    h.moving=ok && d>metresToWorld(.006);
    h.turnRate=h.moving?Math.atan2(Math.sin(yaw-h.yaw),Math.cos(yaw-h.yaw))/dt:0;
    h.steer=h.moving?Math.max(-.48,Math.min(.48,Math.atan2(h.turnRate*scale*.63,Math.max(.001,d/dt)))):0;
    if(h.moving)h.spin=(h.spin + (travel<0?-d:d)/(.066*scale))%(2*Math.PI);
    // Directional height samples come from the same map surface on which that authoritative row sits.
    const base=sample(runtime,row.x,row.y),r=Math.max(metresToWorld(.24),scale*.24);
    const sy=Math.sin(yaw),cy=Math.cos(yaw);
    h.grade=(sample(runtime,row.x+r*sy/SANDTABLE_WIDTH,row.y+r*cy/SANDTABLE_DEPTH)-base)/r;
    h.bank=(sample(runtime,row.x+r*cy/SANDTABLE_WIDTH,row.y-r*sy/SANDTABLE_DEPTH)-base)/r;
    h.x=x;h.z=z;h.yaw=yaw;h.t=t;h.frame=frame;return h;
}
function drawRoadWheels(pool,runtime,c,h,variant,scale,offset,limitMotion){
    const o=pool.wheelPose, sy=Math.sin(c.yaw??0),cy=Math.cos(c.yaw??0);
    const cart=variant===0,axles=[(cart?-.35:-.39)+.093,(cart?.36:.55)-.093];
    for(let iz=0;iz<2;iz++) for(let ix=0;ix<2;ix++){
        const lx=(ix?1:-1)*.181*scale,lz=axles[iz]*scale;
        const wx=lx*cy+lz*sy,wz=-lx*sy+lz*cy;
        const tx=c.x+wx/SANDTABLE_WIDTH,tz=c.y+wz/SANDTABLE_DEPTH;
        o.position.set(planeXToWorldX(c.x)+wx,sample(runtime,tx,tz)+.008+.066*scale,planeYToWorldZ(c.y)+wz);
        o.rotation.order='YXZ';o.rotation.set(limitMotion?0:h.spin,(c.yaw??0)+(iz&&!limitMotion?h.steer:0),0);
        o.scale.setScalar(scale);o.updateMatrix();
        pool.tyres.setMatrixAt(offset,o.matrix);pool.spokes.setMatrixAt(offset++,o.matrix);
    }
    return offset;
}
export function syncCivicShuttleDisplay(runtime,sim,viewerId) {
    const stats=empty();
    const cars=getDisplayedCivicShuttles(sim).filter(c=>!viewerId||c.factionId===viewerId).slice(0,LIMIT);
    const pool=runtime._civicShuttleDisplay??(cars.length?init(runtime):null);
    if(!pool)return stats;
    const {bodies,ramp,badge,pose,deck,curb,vector}=pool;
    const details=pool.details??=[];
    const snap=pool.detailSettings??={palette:resolveDetailActions({entityKind:'shuttle'})};
    snap.reducedMotion=!readDetailProfile().motion;
    // On replicas only authoritative rows drive events; display poses above
    // still interpolate for smooth rendering between those fixed observations.
    const rows=sim?.isLocalWorkerReplica?sim?.civicShuttleFrame?.rows:null;
    let index=0,wheels=0;
    const live=new Set();
    for(const c of cars){
        const variant=c.eraIndex<2?0:Math.min(SKINS.length-1,c.eraIndex-1);
        const label=SKINS[variant];
        const scale=getSurfaceConvoyBodyScale(c);
        const ground=sample(runtime,c.x,c.y);
        pose.position.set(...planeToWorld(c.x,c.y,ground+.008));
        const cursor=details[index]??=createDetailCursor(); index++;
        const source=rows?rows.find(row=>row.id===c.id):c;
        if(!source)continue;
        live.add(c.id);
        const road=readRoadObservation(pool,runtime,source,sim.simTimeSec,scale,rows?sim.civicShuttleFrame:null);
        snap.moving=road.moving;snap.speed=road.speed;snap.turnRate=road.turnRate;
        snap.grounded=true;snap.grade=road.grade;snap.bank=road.bank;
        snap.yaw=source?.yaw; snap.phase=source?.shuttlePhase; snap.load=source?.carriedUnitCount;
        snap.worldX=road.x; snap.worldZ=road.z; snap.guard='dock';
        snap.protectedPose=!!source.passengerTransfer||source.shuttlePhase==='boarding'||source.shuttlePhase==='unloading'||source.shuttlePhase==='hold_exit';
        const gesture=sampleActorDetail(snap,c.id,sim.simTimeSec,cursor);
        pose.rotation.order='YXZ';
        pose.rotation.set(gesture?.pitch??0,c.yaw??0,gesture?.roll??0);pose.scale.setScalar(scale);pose.updateMatrix();
        bodies[variant].setMatrixAt(stats[label]++,pose.matrix);
        wheels=drawRoadWheels(pool,runtime,c,road,variant,scale,wheels,snap.reducedMotion);
        const bridge=c.passengerTransfer?.ramp;
        if(bridge?.deployment>.015){
            deck.set(...planeToWorld(...bridge.deck,ground+bridge.deckHeight));
            curb.set(...planeToWorld(...bridge.shore,sample(runtime,...bridge.shore)+.012));
            curb.lerpVectors(deck,curb,bridge.deployment);
            pose.position.lerpVectors(deck,curb,.5);
            vector.subVectors(curb,deck);
            pose.lookAt(curb);
            pose.scale.set(bridge.width,.023,Math.max(.015,vector.length()));pose.updateMatrix();
            ramp.setMatrixAt(stats.ramps++,pose.matrix);
        }
        if(c.shuttlePhase==='hold_exit'){
            pose.position.set(...planeToWorld(c.x,c.y,ground+scale*.71));
            pose.rotation.set(0,c.yaw??0,Math.PI/4);pose.scale.set(.089,.089,.028);pose.updateMatrix();
            badge.setMatrixAt(stats.holds++,pose.matrix);
        }
    }
    for(const id of pool.roads.keys()) if(!live.has(id)) pool.roads.delete(id);
    commitInstancedRange(pool.tyres,wheels);commitInstancedRange(pool.spokes,wheels);
    bodies.forEach((mesh,i)=>commitInstancedRange(mesh,stats[SKINS[i]]));
    commitInstancedRange(ramp,stats.ramps);
    commitInstancedRange(badge,stats.holds);
    return stats;
}
export function disposeCivicShuttleDisplay(runtime) {
    const pool=runtime._civicShuttleDisplay;
    if(!pool)return;
    for(const mesh of [...pool.bodies,pool.tyres,pool.spokes,pool.ramp,pool.badge]){
        mesh.removeFromParent();mesh.geometry.dispose();mesh.material.dispose();mesh.dispose();
    }
    runtime._civicShuttleDisplay=null;
}