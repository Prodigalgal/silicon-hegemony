import assert from 'node:assert/strict';
import test from 'node:test';
import { Matrix4, Vector3 } from 'three';
import { BATTLEFIELD_ROLES as ROLE } from '@silicon-hegemony/core/game/battlefield/battlefieldCatalog.js';
import { BattlefieldSimulation } from '@silicon-hegemony/core/game/battlefield/battlefieldSim.js';
import { LIMB_INJURY } from '@silicon-hegemony/core/game/battlefield/simulation/medicalWounds.js';
import { knockDownUnit } from '@silicon-hegemony/core/game/battlefield/simulation/ragdollEvents.js';
import { WebglVoxelUnitsLayer } from '../../src/map-webgl3d/webglVoxelUnitsLayer.js';
import { ANIM_ACTION_MODES as MODE, LIMB_IDS, evaluateVoxelLimbTransform } from '../../src/assets/rigAssetCatalog.js';
import { createRagdollState, createRagdollTexture, deriveRagdollSkeleton, stepRagdoll, writeRagdollPalette } from '../../src/map-webgl3d/units/ragdollPhysics.js';
import { CARRY_GEOMETRY } from '@silicon-hegemony/core/game/battlefield/simulation/medicalCarry.js';
import { offsetInPlane } from '@silicon-hegemony/core/game/battlefield/navigation/planarCourse.js';
import { metresToWorld } from '@silicon-hegemony/core/game/physicalScale.js';
import { SANDTABLE_DEPTH } from '../../src/map-webgl3d/webglSandtableLayout.js';
import { sampleHandPositions } from '../../src/map-webgl3d/units/unitCarriedCargo.js';
import { getMedicalPose, medicalVoiceOcclusion } from '../../src/map-webgl3d/units/renderMedicalActions.js';
import { collectRagdollEvents } from '../../src/map-webgl3d/units/renderRagdolls.js';

test('fatal ragdolls remain for five times as long while recoverable falls keep their original duration', () => {
    const layer = { _deathPool: [], ensureUnitEraBucket: () => ({ bodyScale: 1 }) };
    const falls = [[true, 0], [true, 4], [false, 0]];
    const ragdollEvents = falls.map(([fatal, liftMetres], i) => ({
        id: i + 1, uid: i + 1, role: ROLE.RIFLEMAN, era: 3, timeSec: 0, x: 0.5, y: 0.5, fatal, liftMetres,
    }));
    collectRagdollEvents(layer, { simTimeSec: 0, ragdollEvents }, null, 96);
    assert.deepEqual(layer._deathPool.map(item => item.duration), [17.5, 22.5, 1.42]);
});

test('four palms stay on the grips on a slope and the patient lies face up, independent of instance order', (t) => {
    const layer = new WebglVoxelUnitsLayer();
    t.after(() => layer.dispose());
    const sim = new BattlefieldSimulation({ capacity: 16 });
    const yaw = 0.43, center = [0.5, 0.5];
    const offset = CARRY_GEOMETRY.stretcher.offset;
    const spawn = (role, dz) => {
        const [x, y] = offsetInPlane(center, yaw, dz);
        const i = sim.spawnUnit({ role, eraIndex: 3, x, y, factionId: 'blue', exactPosition: true });
        sim.yaw[i] = sim.prevYaw[i] = yaw;
        return i;
    };
    const patient = spawn(ROLE.CIVILIAN, 0);
    const rear = spawn(ROLE.MEDIC, -offset);
    const lead = spawn(ROLE.MEDIC, offset);
    const job = { phase: 'lift', method: 'stretcher', patient, patientUid: sim.unitUid[patient],
        partner: rear, partnerUid: sim.unitUid[rear], untilSec: CARRY_GEOMETRY.stretcher.liftSec };
    sim.medicalWoundsByUnit.set(patient, { uid: sim.unitUid[patient], transport: 'stretcher', carriedBy: lead });
    sim.medicalResponders.set(lead, { uid: sim.unitUid[lead], job });
    sim.medicalResponders.set(rear, { uid: sim.unitUid[rear], assist: lead });
    const slope = 0.11;
    const mat = new Matrix4(), a = new Vector3(), b = new Vector3(), axis = new Vector3(), middle = new Vector3();
    let previous = -1;
    for (let tick = 0; tick <= 16; tick++) {
        sim.simTimeSec = job.untilSec * tick / 16;
        sim.aliveIndices.set(tick % 2 ? [lead, patient, rear] : [patient, rear, lead]);
        sim.aliveListLen = 3;
        layer.sync({ battlefieldSim: sim, detailScale: 3, sampleSurfaceElev: (_, y) => (y - 0.5) * SANDTABLE_DEPTH * slope,
            renderDt: 1 / 60, enabled: true });
        const medics = layer.getUnitBucket(ROLE.MEDIC, 3);
        const injured = layer.getUnitBucket(ROLE.CIVILIAN, 3);
        const { rails, cloth } = layer._medicalVisuals;
        assert.equal(rails.count, 2);
        assert.equal(cloth.count, 1);
        for (let slot = 0; slot < 2; slot++) {
            assert.ok(sampleHandPositions(medics, slot, sim.simTimeSec, a, b));
            const sign = medics.unitIndices[slot] === lead ? 1 : -1;
            for (const [side, hand] of [a, b].entries()) {
                rails.getMatrixAt(side, mat);
                const gap = middle.set(0, 0, metresToWorld(sign * offset)).applyMatrix4(mat).distanceTo(hand);
                assert.ok(gap < metresToWorld(0.025), `grip drift ${gap * 16}m at frame ${tick}`);
            }
        }
        cloth.getMatrixAt(0, mat);
        middle.setFromMatrixPosition(mat);
        assert.ok(middle.y >= previous - 0.0001);
        previous = middle.y;
        axis.setFromMatrixColumn(mat, 2).normalize();
        assert.ok(axis.y > 0.06 && axis.y < 0.14);
        injured.hullMesh.getMatrixAt(0, mat);
        assert.ok(axis.setFromMatrixColumn(mat, 2).normalize().y > 0.98);
        const body = new Vector3(0, 0.4215, 0).applyMatrix4(mat);
        assert.ok(Math.abs(body.distanceTo(middle) - metresToWorld(0.208)) < metresToWorld(0.004));
        assert.equal(Math.floor(injured.animStateAttr.getW(0)), MODE.PATIENT_PRONE);
    }
});

test('field care, self aid, waiting to be carried and sitting up have independent body poses', () => {
    const sim = new BattlefieldSimulation({ capacity: 8 });
    const mk = (role) => sim.spawnUnit({ role, eraIndex: 3, x: 0.4, y: 0.5, factionId: 'blue' });
    const patient = mk(ROLE.WORKER), medic = mk(ROLE.MEDIC);
    const wound = { uid: sim.unitUid[patient], responder: medic, fieldAidUntil: 3 };
    const job = { phase: 'treat', patient };
    sim.medicalWoundsByUnit.set(patient, wound);
    sim.medicalResponders.set(medic, { uid: sim.unitUid[medic], job });
    assert.equal(getMedicalPose(sim, patient).mode, MODE.PATIENT_PRONE);
    assert.equal(getMedicalPose(sim, medic).mode, MODE.MEDIC_TREAT);
    Object.assign(job, { phase: 'assemble', method: 'back', graspAt: 0, graspSec: 1 });
    const seat = getMedicalPose(sim, patient, undefined, 1);
    Object.assign(job, { phase: 'lift', liftSec: 1.3, untilSec: 2.3 });
    Object.assign(wound, { transport: 'back', carriedBy: medic });
    const lift = getMedicalPose(sim, patient, undefined, 1);
    assert.equal(lift.mode, MODE.RIDING_BACK);
    assert.ok(Math.abs(seat.height - lift.height) < 1e-5);
    assert.ok(Math.abs(seat.pitch - lift.pitch) < 1e-5);
    assert.ok(getMedicalPose(sim, patient, undefined, 2.3).height > lift.height + 0.76);
    Object.assign(wound, { transport: null, carriedBy: null, treatmentUntil: 3 });
    assert.equal(getMedicalPose(sim, patient).mode, MODE.SELF_AID);
});

test('abstract care starts, peaks, and releases on the action clock, independent of absolute world time', () => {
    const sim = new BattlefieldSimulation({ capacity: 8 });
    const i = sim.spawnUnit({ role: ROLE.MEDIC, factionId: 'blue', x: 0.5, y: 0.5, exactPosition: true });
    const job = { phase: 'treat', untilSec: 12.4 };
    sim.medicalResponders.set(i, { uid: sim.unitUid[i], job });
    const start = getMedicalPose(sim, i, undefined, 10);
    const peak = getMedicalPose(sim, i, undefined, 10.9);
    const finish = getMedicalPose(sim, i, undefined, 12.4);
    assert.ok(Math.abs(start.height) < 1e-8 && Math.abs(finish.height) < 1e-8);
    assert.ok(peak.amount > 0.75 && peak.height < -0.30);
    job.untilSec += 45;
    const resumed = getMedicalPose(sim, i, undefined, 55.9);
    assert.ok(Math.abs(resumed.amount - peak.amount) < 1e-8 && Math.abs(resumed.height - peak.height) < 1e-8);
});

test('aid gestures use an available arm, keep walking free and fade only after actual recovery', () => {
    const sim = new BattlefieldSimulation({ capacity: 8 });
    const i = sim.spawnUnit({ role: ROLE.CIVILIAN, factionId: 'blue', x: 0.4, y: 0.5, exactPosition: true });
    const wound = { uid: sim.unitUid[i], missingLimbs: LIMB_INJURY.LEFT_ARM, bleedPerSec: 1, aidRequest: { sinceSec: 3 } };
    sim.medicalWoundsByUnit.set(i, wound);
    assert.equal(getMedicalPose(sim, i, undefined, 2.99), null);
    assert.equal(getMedicalPose(sim, i, undefined, 3.41).mode, MODE.AID_SIGNAL_RIGHT);
    assert.equal(getMedicalPose(sim, i, undefined, 3.41).amount, 1);
    assert.equal(getMedicalPose(sim, i, undefined, 4.2), null);
    sim.vx[i] = 0.003;
    assert.equal(getMedicalPose(sim, i, undefined, 3.41), null);
    sim.vx[i] = 0;
    wound.missingLimbs |= LIMB_INJURY.RIGHT_ARM;
    assert.equal(getMedicalPose(sim, i, undefined, 3.41), null);
    wound.recoveredAt = 5;
    wound.stabilized = true;
    assert.equal(getMedicalPose(sim, i, undefined, 5.1).mode, MODE.CARE_RECOVERY);
    assert.ok(getMedicalPose(sim, i, undefined, 5.7).amount < getMedicalPose(sim, i, undefined, 5.1).amount);
    assert.equal(getMedicalPose(sim, i, undefined, 6.4), null);
});

test('ragdoll constraints preserve lengths, respond to opposite impacts and rest on a slope', () => {
    const layer = new WebglVoxelUnitsLayer();
    const texture = createRagdollTexture().value;
    try {
        const bucket = layer.ensureUnitEraBucket(ROLE.RIFLEMAN, 3);
        const rest = deriveRagdollSkeleton(bucket);
        const fit = new Vector3(bucket.widthScale, bucket.heightScale, bucket.lengthScale);
        const left = createRagdollState(rest, fit, { x: -0.21, up: 0.06, z: 0.04 });
        const right = createRagdollState(rest, fit, { x: 0.21, up: 0.06, z: 0.04 });
        const terrain = (x, z) => x * 0.11 + z * 0.03;
        for (let frame = 0; frame < 96; frame += 1) {
            stepRagdoll(left, 1 / 60, terrain);
            stepRagdoll(right, 1 / 60, terrain);
        }
        assert.ok(left.impact && right.impact);
        assert.ok(right.positions[0].x - left.positions[0].x > 0.09);
        for (const body of [left, right]) {
            assert.ok(body.positions.every((p) => p.y >= terrain(p.x, p.z) - 0.001));
            for (const [a, b, length] of body.edges) {
                assert.ok(Math.abs(body.positions[a].distanceTo(body.positions[b]) - length) < 0.009);
            }
        }
        writeRagdollPalette(left, texture, 0);
        writeRagdollPalette(right, texture, 1);
        assert.ok(texture.image.data.slice(0, 320).every(Number.isFinite));
        assert.notDeepEqual(texture.image.data.slice(0, 16), texture.image.data.slice(160, 176));
    } finally {
        texture.dispose();
        layer.dispose();
    }
});

test('medical evacuation draws physical stretcher rails and keeps the injured limb absent in render and picking', () => {
    const layer = new WebglVoxelUnitsLayer();
    const sim = new BattlefieldSimulation({ capacity: 96 });
    try {
        const medic = sim.spawnUnit({ factionId: 'blue', role: ROLE.MEDIC, eraIndex: 3, x: 0.5, y: 0.5 });
        const patient = sim.spawnUnit({ factionId: 'blue', role: ROLE.RIFLEMAN, eraIndex: 3, x: 0.5, y: 0.4995 });
        sim.medicalWoundsByUnit.set(patient, { uid: sim.unitUid[patient], missingLimbs: LIMB_INJURY.LEFT_ARM, carriedBy: medic, transport: 'stretcher' });
        sim.medicalResponders.set(medic, { uid: sim.unitUid[medic], job: { phase: 'carry', method: 'stretcher', patient } });
        sim.aliveIndices.set([medic, patient]);
        sim.aliveListLen = 2;
        const draw = () => layer.sync({ battlefieldSim: sim, sampleSurfaceElev: () => 0.45,
            factions: { blue: { color: '#54a4cd' } }, renderDt: 1 / 60, enabled: true });
        draw();
        assert.equal(layer._medicalVisuals.cloth.count, 1);
        assert.equal(layer._medicalVisuals.rails.count, 2);
        const bucket = layer.ensureUnitEraBucket(ROLE.MEDIC, 3);
        assert.equal(Math.floor(bucket.animStateAttr.array[3]), MODE.STRETCHER_CARRY);
        const leftArm = [LIMB_IDS.LEFT_ARM, 1, 0, 0];
        const pivot = [-0.2, 0.55, 0];
        assert.deepEqual(evaluateVoxelLimbTransform([-0.2, 0.4, 0.04], pivot, leftArm, [0, 0, 0, 0], 0,
            { controls: [LIMB_INJURY.LEFT_ARM, 0] }), pivot);
        sim.medicalWoundsByUnit.delete(patient);
        sim.lastHitDirX[patient] = 1;
        sim.lastHitSeverity[patient] = 0.73;
        knockDownUnit(sim, patient, 3.2);
        draw();
        assert.equal(layer._medicalVisuals.cloth.count, 0);
        assert.ok(layer._deathPool.some((item) => item.recovering && item.ragdoll));
        assert.equal(sim.alive[patient], 1);
    } finally {
        layer.dispose();
    }
});

test('medical personal presentation picks a usable arm, leaves movement alone and supports a grounded patient', () => {
    const sim = new BattlefieldSimulation({ capacity:8 });
    const id=sim.spawnUnit({role:ROLE.CIVILIAN,x:.4,y:.5,factionId:'blue',exactPosition:true});
    const wound={uid:sim.unitUid[id],bleedPerSec:.91,lastTraumaAt:3,aidRequest:{sinceSec:3},missingLimbs:LIMB_INJURY.LEFT_ARM};
    sim.medicalWoundsByUnit.set(id,wound);
    assert.equal(getMedicalPose(sim,id,undefined,3.41).mode,MODE.AID_SIGNAL_RIGHT);
    const guarded = getMedicalPose(sim,id,undefined,4.2);
    assert.equal(guarded.mode,MODE.CARE_GUARD_RIGHT);
    assert.ok(guarded.pitch > .15 && guarded.height > -.1);
    wound.missingLimbs|=LIMB_INJURY.RIGHT_ARM;
    assert.equal(getMedicalPose(sim,id,undefined,4.2).mode,MODE.CARE_GUARD_BODY);
    sim.vx[id]=.003;
    assert.equal(getMedicalPose(sim,id,undefined,4.2),null);
    sim.vx[id]=0;
    wound.missingLimbs=LIMB_INJURY.LEFT_LEG|LIMB_INJURY.RIGHT_LEG;
    const low=getMedicalPose(sim,id,undefined,4.2);
    assert.equal(low.mode,MODE.PATIENT_PRONE);
    assert.equal(low.patient,'ground');
    assert.equal(low.pitch,-Math.PI/2);
    assert.ok(getMedicalPose(sim,id,undefined,4.45).height!==low.height);
    wound.inHospital=true;
    assert.equal(getMedicalPose(sim,id,undefined,4.2),null);
});
test('local medical cavities downmix terrain-obstructed voices without a physics mutation', () => {
    const camera={position:{x:0,y:.5,z:0}};
    const point={x:.56,y:.4};
    assert.equal(medicalVoiceOcclusion(camera,point,.15,()=>0),0);
    assert.equal(medicalVoiceOcclusion(camera,point,.15,()=>1),1);
    assert.equal(medicalVoiceOcclusion(camera,point,.15,()=>.31),1/3);
});

test('an unset recovery clock is not recovery; scarce-supply waiting remains distinct with reduced motion',()=>{
    const sim=new BattlefieldSimulation({capacity:8});
    const i=sim.spawnUnit({role:ROLE.WORKER,factionId:'blue',x:.5,y:.5,exactPosition:true});
    const wound={uid:sim.unitUid[i],requested:true,lastTraumaAt:0,recoveredAt:null,bleedPerSec:1,aidRequest:{sinceSec:0}};
    sim.medicalWoundsByUnit.set(i,wound);
    assert.equal(getMedicalPose(sim,i,undefined,.40).mode,MODE.AID_SIGNAL_LEFT);
    Object.assign(wound,{stabilized:true,bleedPerSec:0,careBlock:'hospital_no_bed_or_supplies'});
    assert.equal(getMedicalPose(sim,i,undefined,1.1).mode,MODE.CARE_GUARD_BODY);
    wound.missingLimbs=LIMB_INJURY.LEFT_LEG|LIMB_INJURY.RIGHT_LEG;
    const staticPose=getMedicalPose(sim,i,undefined,1.1,true);
    assert.equal(staticPose.patient,'ground');
    assert.deepEqual(staticPose,getMedicalPose(sim,i,undefined,1.3,true));
    assert.notEqual(getMedicalPose(sim,i,undefined,1.1).amount,getMedicalPose(sim,i,undefined,1.3).amount);
    Object.assign(wound,{recoveredAt:2,rehabilitated:true});
    const assistedPose=getMedicalPose(sim,i,undefined,2.1,true);
    assert.equal(assistedPose.mode,MODE.PATIENT_PRONE);
    assert.equal(assistedPose.patient,'ground');
    wound.missingLimbs=0;
    assert.equal(getMedicalPose(sim,i,undefined,2.1,true).mode,MODE.CARE_RECOVERY);
});

test('stale medical player slots cannot acquire false hands, ramp contact or a floating patient',()=>{
    const sim=new BattlefieldSimulation({capacity:8});
    const spawn=role=>sim.spawnUnit({role,factionId:'blue',x:.5,y:.5,exactPosition:true});
    const patient=spawn(ROLE.REPAIR_TECHNICIAN), front=spawn(ROLE.MEDIC), rear=spawn(ROLE.MEDIC);
    const patientUid=sim.unitUid[patient];
    const frontState={uid:sim.unitUid[front],job:{patient,patientUid,partner:rear,partnerUid:sim.unitUid[rear],
        roadCarry:{phase:'carry',method:'stretcher',patient,ramp:{}}}};
    sim.medicalResponders.set(front,frontState);
    sim.medicalResponders.set(rear,{uid:sim.unitUid[rear],assist:front});
    sim.medicalWoundsByUnit.set(patient,{uid:patientUid,carriedBy:front,transport:'stretcher'});
    assert.equal(getMedicalPose(sim,rear).mode,MODE.STRETCHER_CARRY);
    assert.equal(getMedicalPose(sim,patient).patient,'stretcher');
    sim.unitUid[rear]+=100;
    assert.equal(getMedicalPose(sim,rear),null);
    sim.unitUid[front]+=100;
    assert.equal(getMedicalPose(sim,front),null);
    assert.equal(getMedicalPose(sim,patient).patient,'ground');
});

test('nonfatal accident falls keep existing limb masks and separate model rigs in both rendering detail tiers',(t)=>{
    const layer=new WebglVoxelUnitsLayer();
    t.after(()=>layer.dispose());
    const sim=new BattlefieldSimulation({capacity:16,seed:997});
    const rows=[[ROLE.CIVILIAN,1,LIMB_INJURY.LEFT_ARM],[ROLE.WORKER,2,LIMB_INJURY.RIGHT_LEG],
        [ROLE.REPAIR_TECHNICIAN,3,LIMB_INJURY.LEFT_ARM|LIMB_INJURY.LEFT_LEG]];
    for(const [n,[role,era,missingLimbs]] of rows.entries()){
        const uid=sim.spawnUnit({role,eraIndex:era,factionId:'blue',x:.48+n*.015,y:.5,exactPosition:true});
        sim.medicalWoundsByUnit.set(uid,{uid:sim.unitUid[uid],missingLimbs});
        knockDownUnit(sim,uid,0,0);
    }
    for(const detailScale of [.51,2.9]){
        layer.sync({battlefieldSim:sim,detailScale,sampleSurfaceElev:()=>.55});
        assert.equal(layer._deathPool.length,3);
        for(const [role,era,mask] of rows){
            const bucket=layer.getUnitBucket(role,era);
            assert.equal(bucket.hullMesh.count,1);
            assert.equal(bucket.animStateAttr.getW(0),MODE.RAGDOLL);
            assert.equal(bucket.rigControlsAttr.getX(0),mask);
        }
    }
    assert.equal(sim.activeCount,3);
});
