import assert from 'node:assert/strict';
import test from 'node:test';
import { readFileSync } from 'node:fs';
import { Matrix4, Raycaster, Triangle, Vector3 } from 'three';
import { BattlefieldSimulation } from '@silicon-hegemony/core/game/battlefield/battlefieldSim.js';
import { BATTLEFIELD_ROLES as ROLE } from '@silicon-hegemony/core/game/battlefield/battlefieldCatalog.js';
import { HUMAN_ACTION_TIMING } from '@silicon-hegemony/core/game/battlefield/humanActionTiming.js';
import { CARRY_GEOMETRY } from '@silicon-hegemony/core/game/battlefield/simulation/medicalCarry.js';
import { LIMB_INJURY } from '@silicon-hegemony/core/game/battlefield/simulation/medicalWounds.js';
import { offsetInPlane } from '@silicon-hegemony/core/game/battlefield/navigation/planarCourse.js';
import { metresToWorld } from '@silicon-hegemony/core/game/physicalScale.js';
import { ANIM_ACTION_MODES as MODE, LIMB_IDS, evaluateVoxelLimbTransform } from '../../src/assets/rigAssetCatalog.js';
import { WebglVoxelUnitsLayer } from '../../src/map-webgl3d/webglVoxelUnitsLayer.js';
import { SANDTABLE_DEPTH, SANDTABLE_WIDTH, planeXToWorldX, planeYToWorldZ } from '../../src/map-webgl3d/webglSandtableLayout.js';
import { sampleHandPositions } from '../../src/map-webgl3d/units/unitCarriedCargo.js';
import { voxelPoseForSlot } from '../../src/map-webgl3d/units/posedUnitPicking.js';
import { playMedicalVoice, primeMedicalVoices } from '../../src/services/medicalVoiceAudio.js';
import { tacticalAudio } from '../../src/services/tacticalAudio.js';

const NOW = 20;
const sitePoint = (east, south) => [0.5 + metresToWorld(east) / SANDTABLE_WIDTH, 0.5 + metresToWorld(south) / SANDTABLE_DEPTH];
const ground = (x, y) => 0.5 + planeXToWorldX(x) * 0.06 + planeYToWorldZ(y) * 0.11;
const bounds = { minPx: sitePoint(-18, 0)[0], maxPx: sitePoint(18, 0)[0],
    minPy: sitePoint(0, -12)[1], maxPy: sitePoint(0, 17)[1] };

function plaza(t, capacity = 96) {
    const sim = new BattlefieldSimulation({ capacity, seed: 4343 });
    sim.simTimeSec = NOW;
    const layer = new WebglVoxelUnitsLayer();
    t.after(() => layer.dispose());
    function spawn(role, [x, y], yaw = 0, factionId = 'blue') {
        const id = sim.spawnUnit({ factionId, role, eraIndex: 3, x, y, exactPosition: true });
        assert.ok(id >= 0);
        sim.prevYaw[id] = sim.yaw[id] = yaw;
        return id;
    }
    function sync(options = {}) {
        return layer.sync({ battlefieldSim: sim, detailScale: 3, sampleSurfaceElev: ground,
            groundBounds: bounds, renderDt: 1/60, ...options });
    }
    const wound = (id, extra) => sim.medicalWoundsByUnit.set(id, { uid: sim.unitUid[id], ...extra });
    const responder = (id, extra) => sim.medicalResponders.set(id, { uid: sim.unitUid[id], ...extra });
    return { sim, layer, spawn, sync, wound, responder };
}

function slotOf(bucket, unit) {
    const slot = bucket.unitIndices.subarray(0, bucket.liveCount).indexOf(unit);
    assert.ok(slot >= 0, 'not an uploaded living instance: ' + unit);
    return slot;
}

function actionMode(bucket, unit) {
    return Math.floor(bucket.animStateAttr.getW(slotOf(bucket, unit)));
}

function readVertex(mesh, vertexIndex, poseState, time, out) {
    const attributes = mesh.geometry.attributes;
    const read = (p, array) => Array.from({ length: array.itemSize }, (_, k) => array.array[p * array.itemSize + k]);
    const position = read(vertexIndex, attributes.position);
    const pivot = read(vertexIndex, attributes.aLimbPivot);
    const meta = read(vertexIndex, attributes.aLimbMeta);
    const joint = attributes.aLimbJoint ? read(vertexIndex, attributes.aLimbJoint) : [0, 0, 0, 0];
    return out.fromArray(evaluateVoxelLimbTransform(position, pivot, meta, poseState.anim, time, { ...poseState, joint }));
}

function rigTriangleProbes(bucket, slot, limb, time) {
    const { hullMesh: mesh } = bucket;
    const { geometry } = mesh;
    const { position, aLimbMeta } = geometry.attributes;
    const first = geometry.drawRange.start;
    const end = Math.min(geometry.drawRange.count + first, geometry.index?.count ?? position.count);
    const rows = [];
    const matrix = new Matrix4();
    mesh.getMatrixAt(slot, matrix);
    const state = voxelPoseForSlot(bucket, slot);
    for (let cursor = first; cursor + 2 < end; cursor += 3) {
        const corners = [0, 1, 2].map(k => geometry.index ? geometry.index.getX(cursor + k) : cursor + k);
        if (corners.some(i => aLimbMeta.getX(i) !== limb)) continue;
        const [a, b, c] = corners.map(i => readVertex(mesh, i, state, time, new Vector3()).applyMatrix4(matrix));
        const tri = new Triangle(a, b, c);
        if (tri.getArea() > 1e-9) rows.push(tri);
    }
    return rows;
}

function triangleRay(triangle) {
    const normal = triangle.getNormal(new Vector3());
    return new Raycaster(triangle.getMidpoint(new Vector3()).addScaledVector(normal, .014),
        normal.negate(), .0135, .0145);
}

function nearestCloth(mesh, center, matrix) {
    const candidate = new Vector3();
    let best = Infinity, index = -1;
    for (let k = 0; k < mesh.count; k++) {
        mesh.getMatrixAt(k, matrix);
        const distance = candidate.setFromMatrixPosition(matrix).distanceToSquared(center);
        if (best > distance) { best = distance; index = k; }
    }
    return index;
}

test('crowded civilian emergency: 60 visible actors, 12 independently oriented stretchers, six care pairs and safe rendered picking', t => {
    const { sim, layer, spawn, sync, wound, responder } = plaza(t);
    const teams = [];
    const medics = [], bystanders = [], excluded = [];
    const armMask = LIMB_INJURY.LEFT_ARM;
    const offset = CARRY_GEOMETRY.stretcher.offset;
    for (let n = 0; n < 12; n++) {
        const center = sitePoint(-13 + (n % 6) * 5.2, n < 6 ? -8.1 : -2.9);
        const yaw = 0.37 + n * 0.51;
        const patient = spawn(ROLE.CIVILIAN, center, yaw);
        const rear = spawn(ROLE.MEDIC, offsetInPlane(center, yaw, -offset), yaw);
        const lead = spawn(ROLE.MEDIC, offsetInPlane(center, yaw, offset), yaw);
        const phase = n % 3 === 0 ? 'lift' : n % 3 === 1 ? 'carry' : 'lower';
        const duration = phase === 'lower' ? CARRY_GEOMETRY.stretcher.lowerSec : CARRY_GEOMETRY.stretcher.liftSec;
        const job = { phase, method: 'stretcher', patient, patientUid: sim.unitUid[patient],
            partner: rear, partnerUid: sim.unitUid[rear], untilSec: NOW + duration * .5 };
        wound(patient, { transport: 'stretcher', carriedBy: lead, missingLimbs: n % 2 === 0 ? armMask : 0 });
        responder(lead, { job });
        responder(rear, { assist: lead });
        teams.push({ center, patient, rear, lead, phase });
    }
    for (let n = 0; n < 6; n++) {
        const position = sitePoint(-13 + n * 5.2, 3.2);
        const patient = spawn(ROLE.CIVILIAN, position, n * .3);
        const lead = spawn(ROLE.MEDIC, offsetInPlane(position, n * .3, .75), n * .3);
        const untilSec = NOW + HUMAN_ACTION_TIMING.fieldAid * .64;
        wound(patient, { responder: lead, fieldAidUntil: untilSec, missingLimbs: n % 2 ? LIMB_INJURY.RIGHT_LEG : 0 });
        responder(lead, { job: { phase:'treat', patient, patientUid: sim.unitUid[patient], untilSec } });
        medics.push({ lead, patient });
    }
    for (let n = 0; n < 12; n++) {
        const patient = spawn(ROLE.CIVILIAN, sitePoint(-13.2 + (n % 6) * 5.2, n < 6 ? 8.2 : 13.5));
        if (n < 3) wound(patient, { treatmentUntil: NOW + .7 * HUMAN_ACTION_TIMING.selfAid });
        else if (n < 6) wound(patient, { lastTraumaAt: NOW - .35, bleedPerSec: 1, aidRequest: { sinceSec: NOW - .35 }, missingLimbs: armMask });
        else if (n < 9) wound(patient, { lastTraumaAt: NOW - 1.4, bleedPerSec: 1, aidRequest: { sinceSec: NOW - 1.4 }, missingLimbs: armMask });
        else if (n < 11) wound(patient, { lastTraumaAt: NOW - 1.4, aidRequest: { sinceSec: NOW - 1.4 },
            missingLimbs: LIMB_INJURY.LEFT_LEG | LIMB_INJURY.RIGHT_LEG });
        bystanders.push(patient);
    }
    for (let n = 0; n < 4; n++) {
        const inpatient = spawn(ROLE.CIVILIAN, sitePoint(-13 + n * 5.2, 16));
        wound(inpatient, { inHospital: 'local-clinic' });
        sim.embarkedFerryId[inpatient] = 4_000_000 + inpatient;
        excluded.push(inpatient);
        excluded.push(spawn(ROLE.CIVILIAN, sitePoint(25, -8 + n * 5.2)));
    }
    assert.equal(sim.activeCount, 68);
    assert.equal(sync(), 60);
    const patientBucket = layer.getUnitBucket(ROLE.CIVILIAN, 3);
    const medicBucket = layer.getUnitBucket(ROLE.MEDIC, 3);
    const { cloth, rails } = layer._medicalVisuals;
    assert.equal(patientBucket.hullMesh.count, 30);
    assert.equal(medicBucket.hullMesh.count, 30);
    assert.deepEqual([cloth.count, rails.count], [12, 24]);
    for (const id of excluded) assert.ok(!patientBucket.unitIndices.subarray(0, patientBucket.liveCount).includes(id));
    const patientMatrix = new Matrix4(), railMatrix = new Matrix4(), clothMatrix = new Matrix4();
    const root = new Vector3(), armL = new Vector3(), armR = new Vector3(), handle = new Vector3();
    const centers = [];
    let maxGap = 0;
    for (const team of teams) {
        const ps = slotOf(patientBucket, team.patient);
        assert.equal(actionMode(patientBucket, team.patient), MODE.PATIENT_PRONE);
        assert.equal(actionMode(medicBucket, team.lead), MODE.STRETCHER_CARRY);
        assert.equal(actionMode(medicBucket, team.rear), MODE.STRETCHER_CARRY);
        patientBucket.hullMesh.getMatrixAt(ps, patientMatrix);
        root.setFromMatrixPosition(patientMatrix);
        const id = nearestCloth(cloth, root, clothMatrix);
        assert.ok(id >= 0);
        cloth.getMatrixAt(id, clothMatrix);
        const center = new Vector3().setFromMatrixPosition(clothMatrix);
        centers.push(center);
        assert.ok(new Vector3().setFromMatrixColumn(patientMatrix, 2).normalize().y > .97);
        assert.ok(new Vector3().setFromMatrixColumn(clothMatrix, 1).normalize().y > .96);
        for (const [index, sign] of [[team.lead, 1], [team.rear, -1]]) {
            assert.ok(sampleHandPositions(medicBucket, slotOf(medicBucket, index), NOW, armL, armR));
            for (const [side, hand] of [armL, armR].entries()) {
                rails.getMatrixAt(id * 2 + side, railMatrix);
                const distance = handle.set(0, 0, sign * metresToWorld(offset)).applyMatrix4(railMatrix).distanceTo(hand);
                maxGap = Math.max(maxGap, distance / metresToWorld(1));
            }
        }
    }
    assert.equal(new Set(centers.map(({ x, z }) => [x.toFixed(3), z.toFixed(3)].join(':'))).size, 12);
    assert.ok(maxGap < .025, 'worst stretcher handle drift: ' + maxGap.toFixed(4) + 'm');
    for (const { lead, patient } of medics) {
        assert.equal(actionMode(medicBucket, lead), MODE.MEDIC_TREAT);
        assert.equal(actionMode(patientBucket, patient), MODE.PATIENT_PRONE);
    }
    assert.deepEqual(bystanders.slice(0, 11).map(id => actionMode(patientBucket, id)), [
        MODE.SELF_AID, MODE.SELF_AID, MODE.SELF_AID,
        MODE.AID_SIGNAL_RIGHT, MODE.AID_SIGNAL_RIGHT, MODE.AID_SIGNAL_RIGHT,
        MODE.CARE_GUARD_RIGHT, MODE.CARE_GUARD_RIGHT, MODE.CARE_GUARD_RIGHT,
        MODE.PATIENT_PRONE, MODE.PATIENT_PRONE,
    ]);

    const old = bystanders[11], oldUid = sim.unitUid[old];
    const target = { unitIdx: old, unitUid: oldUid };
    const pick = ray => layer.pickUnit(ray, sim);
    const intact = rigTriangleProbes(patientBucket, slotOf(patientBucket, old), LIMB_IDS.LEFT_ARM, NOW);
    const armProbe = intact.map(triangleRay).find(ray => pick(ray)?.unitUid === oldUid);
    assert.ok(armProbe, 'visible intact arm must have a model-triangle hit');
    assert.deepEqual(pick(armProbe), target);
    wound(old, { missingLimbs: armMask });
    assert.equal(sync(), 60);
    assert.equal(patientBucket.rigControlsAttr.getX(slotOf(patientBucket, old)), armMask);
    assert.equal(rigTriangleProbes(patientBucket, slotOf(patientBucket, old), LIMB_IDS.LEFT_ARM, NOW).length, 0);
    assert.equal(pick(armProbe), null);
    patientBucket.hullMesh.getMatrixAt(slotOf(patientBucket, old), patientMatrix);
    const bodyProbe = new Raycaster(root.setFromMatrixPosition(patientMatrix).add(new Vector3(0, 1, 0)),
        new Vector3(0, -1, 0), 0, 1.02);
    assert.deepEqual(pick(bodyProbe), target, 'the same patient remains pickable after the injury');

    // Rebuild from opposite traversal order with the same UID-to-role assignments.
    const active = Array.from({length:sim.capacity}, (_, i)=>i).filter(i=>sim.alive[i]).reverse();
    sim.aliveIndices.set(active);
    sim.aliveListLen = active.length;
    assert.equal(sync(), 60);
    assert.deepEqual([cloth.count, rails.count], [12, 24]);
    for (const center of centers) {
        const slot = nearestCloth(cloth, center, clothMatrix);
        cloth.getMatrixAt(slot, clothMatrix);
        assert.ok(new Vector3().setFromMatrixPosition(clothMatrix).distanceTo(center) < metresToWorld(.008));
    }
    const [first] = teams;
    sim.embarkedFerryId[first.patient] = 4_000_000 + first.patient;
    sim.killUnit(old, -1);
    sim.ragdollEvents.length = 0;
    assert.equal(pick(bodyProbe), null);
    const replacement = spawn(ROLE.CIVILIAN, sitePoint(33, 16));
    assert.equal(replacement, old);
    assert.notEqual(sim.unitUid[replacement], oldUid);
    assert.equal(pick(bodyProbe), null);
    assert.equal(sync(), 58);
    assert.deepEqual([cloth.count, rails.count], [11, 22]);
    assert.ok(!patientBucket.unitIndices.subarray(0, patientBucket.liveCount).includes(replacement));
    assert.equal(pick(bodyProbe), null);
    t.diagnostic('68 alive: 60 instanced, then 58; 12/11 stretchers, 24/22 rails; 48 initial handle joins, max ' + maxGap.toFixed(4) + ' m');
});

test('crowded care audio routes only current visible allies and honors both scene and voice-mixer budgets', async t => {
    const { sim, spawn, layer, sync, wound, responder } = plaza(t);
    const teams = [];
    for (let n = 0; n < 8; n++) {
        const i = spawn(ROLE.CIVILIAN, sitePoint(-9 + 2*n, 2));
        wound(i, { lastTraumaAt: NOW - .1, bleedPerSec: .9, aidRequest: { sinceSec: NOW - .1 } });
        const medic = spawn(ROLE.MEDIC, sitePoint(-9 + 2*n, 3));
        responder(medic, { job:{ phase:'treat', patient:i, patientUid:sim.unitUid[i],
            untilSec:NOW - .1 + HUMAN_ACTION_TIMING.fieldAid } });
        teams.push([sim.unitUid[i], sim.unitUid[medic]]);
    }
    const excluded = new Set();
    for (let n = 0; n < 5; n++) {
        for (const type of ['foreign','offscreen','indoors','expired','stale']) {
            const i = spawn(ROLE.CIVILIAN, sitePoint(type === 'offscreen' ? 22 : n*2, -8 + n),
                0, type === 'foreign' ? 'gray' : 'blue');
            const at = type === 'expired' ? NOW - .9 : NOW - .1;
            wound(i, { uid:sim.unitUid[i] + (type === 'stale' ? 2000 : 0),
                inHospital:type === 'indoors', lastTraumaAt:at, bleedPerSec:1, aidRequest:{sinceSec:at} });
            if (type === 'indoors') sim.embarkedFerryId[i] = 4_000_000 + i;
            excluded.add(sim.unitUid[i]);
        }
    }
    const nodes = [], attempted = [], playing = new Set(), liveMax = [];
    const makeNode = kind => {
        const node={kind, connect(){}, disconnect(){}, gain:{}, frequency:{}, pan:{}, playbackRate:{},
            start(){ playing.add(node); liveMax.push(playing.size); } };
        nodes.push(node);
        return node;
    };
    const context = { destination:{}, async decodeAudioData(bytes){ assert.equal(new TextDecoder().decode(bytes.slice(0,4)), 'RIFF');return {duration:.43}; },
        createBufferSource:()=>makeNode('source'), createBiquadFilter:()=>makeNode('filter'),
        createGain:()=>makeNode('gain'), createStereoPanner:()=>makeNode('pan') };
    const fetched = await primeMedicalVoices(context, async url => ({
        ok:true,
        arrayBuffer:async()=>Uint8Array.from(readFileSync(new URL('../../public/audio/medical/' + url.split('/').at(-1),import.meta.url))).buffer,
    }));
    assert.ok(fetched.every(row => row.status === 'fulfilled'));
    t.mock.method(tacticalAudio,'playMedicalVoice',(event, camera) => {
        const accepted = playMedicalVoice(context, .4, event, camera);
        attempted.push({ ...event, accepted });
        return accepted;
    });
    const camera={position:{x:0,y:1,z:-.7},matrixWorld:new Matrix4()};
    const opts={medicalAudio:{camera, factionId:'blue',bounds},sampleSurfaceElev:(x,y) => {
        // Build a low ridge halfway between speakers and observer, not beneath either group.
        const z=planeYToWorldZ(y);
        return z>-.32 && z<-.12 ? 2 : ground(x,y);
    }};
    const drain=()=>{const done=[...playing];playing.clear();for(const node of done) node.onended();};
    assert.equal(sync({...opts,isPaused:true}),31);
    assert.equal(attempted.length,0);
    const frameCounts=[];
    for(let k=0; k<10; k++) {
        const previous = attempted.length;
        sync(opts);
        const frame = attempted.slice(previous);
        frameCounts.push(frame.length);
        assert.equal(new Set(frame.map(cue => cue.seed)).size, frame.length);
        drain();
    }
    assert.deepEqual(frameCounts,[3,3,3,3,3,3,3,3,0,0]);
    assert.equal(attempted.length,24);
    assert.equal(attempted.filter(cue=>cue.accepted).length,16);
    assert.equal(Math.max(...liveMax),2);
    assert.deepEqual(attempted.slice(0,8).map(({seed,kind})=>[seed,kind]), teams.map(([,medic])=>[medic,'careReply']));
    assert.deepEqual(attempted.slice(8,16).map(({seed,kind})=>[seed,kind]), teams.map(([patient])=>[patient,'careCall']));
    assert.deepEqual(attempted.slice(16).map(({seed,kind})=>[seed,kind]), teams.map(([patient])=>[patient,'carePain']));
    assert.equal(new Set(attempted.map(cue=>cue.kind+':'+cue.seed)).size,24);
    assert.ok(attempted.every(cue=>!excluded.has(cue.seed) && cue.occlusion>0));
    assert.ok(nodes.filter(n=>n.kind==='filter').every(n=>n.frequency.value<3500));
    sim.simTimeSec = NOW + 1;
    sync(opts);
    assert.equal(attempted.length,24);
    assert.equal(layer._medicalVisuals.heard.size,0);
    t.diagnostic('41 contenders; 25 excluded, 24 distinct scene cues from 16 visible sources, at most 3 per frame, 16 played with at most 2 concurrent');
});
