import { BoxGeometry, DynamicDrawUsage, InstancedMesh, MeshStandardMaterial, Object3D, Vector3 } from 'three';
import { getSurfaceConvoyBodyScale } from '@silicon-hegemony/core/game/battlefield/battlefieldVehicleBounds.js';
import { getDisplayedCivicShuttles } from '../../services/civicShuttleReplica.js';
import { mergeBoxSpecs } from '../../assets/voxelPrimitiveBuilder.js';
import { commitInstancedRange, planeToWorld } from '../webglSandtableLayout.js';

const LIMIT=14;
const SKINS=['cart','steam','road','silicon'];
const color=[0xa77948,0x8d694b,0x307caa,0x387e8d];
const box=(x,y,z,w,h,d,color)=>({x,y,z,w,h,d,color});

export function createCivicShuttleBody(variant) {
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
            ...[rear+.093,front-.093].map(z=>box(side*.181,.088,z,.052,.119,.132,wheel)),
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
    const mount=(geometry,material,name)=>{
        const mesh=new InstancedMesh(geometry,material,LIMIT);
        mesh.name=name;mesh.frustumCulled=false;mesh.instanceMatrix.setUsage(DynamicDrawUsage);
        runtime.scene.add(mesh);return mesh;
    };
    return runtime._civicShuttleDisplay={
        bodies:SKINS.map((kind,i)=>mount(createCivicShuttleBody(i),
            new MeshStandardMaterial({vertexColors:true,flatShading:true,roughness:.87}),'resident-shuttle-'+kind)),
        ramp:mount(new BoxGeometry(1,1,1),new MeshStandardMaterial({color:0xc49865,roughness:.9}),'resident-shuttle-ramp'),
        badge:mount(new BoxGeometry(1,1,1),new MeshStandardMaterial({color:0xffb74c,roughness:.8}),'resident-shuttle-hold'),
        pose:new Object3D(), deck:new Vector3(),curb:new Vector3(),vector:new Vector3(),
    };
}
const empty=()=>({cart:0,steam:0,road:0,silicon:0,ramps:0,holds:0});
const sample=(runtime,x,y)=>runtime.sampleSurfaceElev?.(x,y)??.65;
export function syncCivicShuttleDisplay(runtime,sim,viewerId) {
    const stats=empty();
    const cars=getDisplayedCivicShuttles(sim).filter(c=>!viewerId||c.factionId===viewerId).slice(0,LIMIT);
    const pool=runtime._civicShuttleDisplay??(cars.length?init(runtime):null);
    if(!pool)return stats;
    const {bodies,ramp,badge,pose,deck,curb,vector}=pool;
    for(const c of cars){
        const variant=c.eraIndex<2?0:Math.min(SKINS.length-1,c.eraIndex-1);
        const label=SKINS[variant];
        const scale=getSurfaceConvoyBodyScale(c);
        const ground=sample(runtime,c.x,c.y);
        pose.position.set(...planeToWorld(c.x,c.y,ground+.008));
        pose.rotation.set(0,c.yaw??0,0);pose.scale.setScalar(scale);pose.updateMatrix();
        bodies[variant].setMatrixAt(stats[label]++,pose.matrix);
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
    bodies.forEach((mesh,i)=>commitInstancedRange(mesh,stats[SKINS[i]]));
    commitInstancedRange(ramp,stats.ramps);
    commitInstancedRange(badge,stats.holds);
    return stats;
}
export function disposeCivicShuttleDisplay(runtime) {
    const pool=runtime._civicShuttleDisplay;
    if(!pool)return;
    for(const mesh of [...pool.bodies,pool.ramp,pool.badge]){
        mesh.removeFromParent();mesh.geometry.dispose();mesh.material.dispose();mesh.dispose();
    }
    runtime._civicShuttleDisplay=null;
}