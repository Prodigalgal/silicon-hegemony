import { DynamicDrawUsage, Euler, InstancedMesh, Matrix4, MeshStandardMaterial } from 'three';
import { box, mergeColoredBufferGeometries, paintVertexColor } from '../models/detailedGeometryParts.js';
import { commitInstancedRange } from '../webglSandtableLayout.js';

const KINDS = ['link','buffer','visor','shade'];
const covered = (w,h,d,t,color) => paintVertexColor(box(w,h,d,t),color);
const buildGroup = (...parts)=>mergeColoredBufferGeometries(parts);
function detailGeometry(kind) {
    switch(kind) {
    case 'link': return buildGroup(...[-1,1].flatMap(side=>[
        covered(.013,.037,.186,{x:side*.158,y:.064,z:.033},0x665344),
        covered(.005,.018,.144,{x:side*.167,y:.068,z:.036},0xc6995b),
        covered(.008,.045,.038,{x:side*.164,y:.063,z:.101},0xb7a389),
    ]));
    case 'buffer': return buildGroup(...[-1,1].flatMap(side=>[
        covered(.056,.051,.033,{x:side*.074,y:.106,z:-.336},0x635d58),
        covered(.047,.035,.008,{x:side*.074,y:.106,z:-.355},0xa99167),
    ]));
    case 'visor': return buildGroup(
        covered(.134,.018,.082,{y:.369,z:.310},0x665247),
        covered(.139,.026,.012,{y:.358,z:.349},0xdcb374),
        covered(.118,.010,.049,{y:.381,z:.300},0x87715c),
    );
    case 'shade': return buildGroup(...[-1,1].flatMap(side=>[
        covered(.012,.046,.129,{x:side*.162,y:.323,z:-.191},0x655244),
        covered(.014,.013,.132,{x:side*.162,y:.306,z:-.19},0xc3a77a),
        covered(.016,.018,.045,{x:side*.162,y:.326,z:-.151},0x816951),
    ]));
    default: throw new RangeError('Unexpected civic rail detail part');
    }
}

const angle = new Euler(0,0,0,'YXZ'), offset = new Matrix4(), absolute = new Matrix4(), local = new Matrix4();
const visorPivot = [0,.367,.278], shadePivot = [0,.347,-.224];
const amount = value => Math.max(-1,Math.min(1,value));
function hinge(dest,pivot,pitch,yaw) {
    return dest.makeRotationFromEuler(angle.set(pitch,yaw,0,'YXZ')).setPosition(...pivot)
        .multiply(offset.makeTranslation(-pivot[0],-pivot[1],-pivot[2]));
}

export function civicRailDetailLocal(dest, part, pose, wheelAngle, gain=1) {
    // The short decorative shoe has a wheel-synchronous base cycle; this is not a counted accent.
    if(part==='link')return dest.makeTranslation(0,.008*Math.sin(wheelAngle),.011*Math.cos(wheelAngle)+amount(pose[0]*gain)*.027);
    if(part==='buffer')return dest.makeTranslation(0,0,.015-amount(pose[1]*gain)*.022);
    if(part==='visor')return hinge(dest,visorPivot,amount(pose[2]*gain)*.43,amount(pose[3]*gain)*.32);
    return hinge(dest,shadePivot,amount(pose[4]*gain)*.52,0);
}

function allocate(layer,capacity) {
    const material=new MeshStandardMaterial({vertexColors:true,roughness:.58,metalness:.18});
    const meshes = {}, counts={};
    for(const kind of KINDS) {
        const mesh=new InstancedMesh(detailGeometry(kind),material,capacity);
        mesh.name='civic-locomotive-detail:'+kind;
        mesh.instanceMatrix.setUsage(DynamicDrawUsage);
        mesh.count=0;mesh.visible=false;mesh.frustumCulled=false;mesh.renderOrder=6;
        // Old body bounds and convoy selection do not include the cosmetic articulation.
        mesh.raycast=()=>{};
        meshes[kind]=mesh;counts[kind]=0;layer.group.add(mesh);
    }
    return {meshes, counts,material};
}

export function resetCivicRailRig(layer) {
    const rig=layer._civicRailRig;
    if(rig)for(const kind of KINDS)rig.counts[kind]=0;
}

export function writeCivicRailRig(layer,capacity,root,pose,wheelAngle,animation) {
    const gesture=animation?.gesture??1,gaze=animation?.gaze??1;
    if(!gesture&&!gaze)return;
    const rig=layer._civicRailRig??=allocate(layer,capacity);
    for(const kind of KINDS) {
        const gain=kind==='link'||kind==='buffer'?gesture:gaze;
        if(!gain)continue;
        civicRailDetailLocal(local,kind,pose,wheelAngle,gain);
        rig.meshes[kind].setMatrixAt(rig.counts[kind]++,absolute.multiplyMatrices(root,local));
    }
}

export function commitCivicRailRig(layer) {
    const rig=layer._civicRailRig;
    if(rig)for(const kind of KINDS)commitInstancedRange(rig.meshes[kind],rig.counts[kind],false);
}

export function disposeCivicRailRig(layer) {
    const rig=layer._civicRailRig;
    if(!rig)return;
    for(const mesh of Object.values(rig.meshes)){
        layer.group.remove(mesh);mesh.geometry.dispose();mesh.dispose();
    }
    rig.material.dispose();layer._civicRailRig=null;
}
