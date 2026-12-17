import test from 'node:test';
import assert from 'node:assert/strict';
import { Box3, Matrix4, Raycaster, Triangle, Vector3 } from 'three';
import { BattlefieldSimulation } from '@silicon-hegemony/core/game/battlefield/battlefieldSim.js';
import { BATTLEFIELD_ROLES as R, BATTLEFIELD_STEP_DT as dt } from '@silicon-hegemony/core/game/battlefield/battlefieldCatalog.js';
import { WORLD_UNITS_PER_METRE as m, SANDTABLE_WORLD_W as W, SANDTABLE_WORLD_H as H } from '@silicon-hegemony/core/game/physicalScale.js';
import { CHARIOT_DECKS } from '@silicon-hegemony/core/game/battlefield/logistics/chariotDeck.js';
import { updateUnitStridePhases } from '@silicon-hegemony/core/game/battlefield/simulation/physicalMotion.js';
import { attachGroundEquipmentCrew, detachEquipmentCrew, stepEquipmentCrews } from '@silicon-hegemony/core/game/battlefield/simulation/equipmentCrew.js';
import { orderChariotCrew } from '@silicon-hegemony/core/game/battlefield/simulation/chariotRelief.js';
import { WebglVoxelUnitsLayer } from '../../src/map-webgl3d/webglVoxelUnitsLayer.js';
import { sampleHandPositions } from '../../src/map-webgl3d/units/unitCarriedCargo.js';
import { ANIM_ACTION_MODES as MODE, evaluateVoxelLimbTransform } from '../../src/assets/rigAssetCatalog.js';
import { ACTION_EQUIPMENT } from '../../src/assets/rig/actionEquipment.js';
import { armReachForSlot } from '../../src/map-webgl3d/units/handInteractions.js';
import { evaluatePlantedLeg } from '../../src/assets/rig/bipedFootIK.js';
import { LEG_JOINT } from '../../src/assets/rig/bipedAnatomy.js';
import { FIRST_REIN, mountRow, mountedPoint } from '../../src/assets/rig/mountedRig.js';

function soleAt(b, j, side, matrix) {
    const leg = b.legs[side];
    const attr = side ? b.rightFootAttr : b.leftFootAttr;
    const point = evaluatePlantedLeg([leg.ankle[0], leg.sole, leg.ankle[2]], leg.hip, [...leg.ankle, LEG_JOINT.BOOT],
        leg.hip[1] - leg.knee, attr.array.subarray(j * 4, j * 4 + 4), b.rigStateAttr.array[4 * j + 2 + side],
        new Vector3().setFromMatrixScale(matrix).toArray());
    return new Vector3(...point).applyMatrix4(matrix);
}

const slope = (x, y) => (x - 0.5) * W * 0.06 + (y - 0.5) * H * 0.084;

// Use the same vertex transform that picking uses. Moving a
// hand away after fastening the item must neither drag nor collapse it.
function gearPoint(b, hand, pos) {
    const meta = [...hand.meta];
    meta[3] = ACTION_EQUIPMENT.PERSONAL;
    return new Vector3(...evaluateVoxelLimbTransform(pos, hand.pivot, meta,
        b.animStateAttr.array, 0, { rig: b.rigStateAttr.array, joint: hand.joint,
            controls: b.rigControlsAttr.array, armReach: armReachForSlot(b, 0) }));
}

// Include the rear post cap and the upper rail. Test actual triangles, since a
// tilted shield can clear an edge even when their bounding boxes overlap.
function checkClearance(b, matrix, local, deck, side, progress) {
    const { aLimbMeta: meta, position } = b.darkMesh.geometry.attributes;
    const x = (side ? 1 : -1) * (deck.stance + 0.287);
    const z = deck.rear + 0.26;
    const bar = new Box3(new Vector3(x - 0.025, deck.floor + 0.833, z),
        new Vector3(x + 0.025, deck.floor + 0.887, deck.rail));
    const post = new Box3(new Vector3(x - 0.039, deck.floor, z - 0.039),
        new Vector3(x + 0.039, deck.floor + 1.083, z + 0.039));
    const tri = new Triangle();
    let count = 0;
    for (let i = 0; i < position.count; i += 3) {
        if (meta.getW(i) !== ACTION_EQUIPMENT.PERSONAL) continue;
        const hand = b.hands.anchors.find(h => h.meta[0] === meta.getX(i));
        for (const [j, v] of [tri.a, tri.b, tri.c].entries()) {
            const pos = v.fromBufferAttribute(position, i + j).toArray();
            local(v.copy(gearPoint(b, hand, pos)).applyMatrix4(matrix));
        }
        assert.ok(!bar.intersectsTriangle(tri) && !post.intersectsTriangle(tri),
            'equipment touches side rail or rear post at ' + progress + ' ' + JSON.stringify(tri));
        count++;
    }
    assert.ok(count > 0);
}
const state = { campaignMap: { regionsById: { home: { id: 'home', planeX: 0.5, planeY: 0.5,
    polygon: [[0.4, 0.4], [0.6, 0.4], [0.6, 0.6], [0.4, 0.6]] } }, adjacencyById: {} },
worldSites: { byId: {} }, factions: { blue: { id: 'blue' } } };

for (const era of [0, 1]) test('战车乘员按身份登车，双脚落在踏板、车厢地板且手握前栏，时代 ' + era, t => {
    const layer = new WebglVoxelUnitsLayer();
    t.after(() => layer.dispose());
    const sim = new BattlefieldSimulation({ seed: 42, capacity: 16 });
    const spawn = (role, x, z) => sim.spawnUnit({ role, eraIndex: era, x: 0.5 + x * m / W,
        y: 0.5 + z * m / H, factionId: 'blue', exactPosition: true });
    const driver = spawn(R.RIFLEMAN, -0.4, -4.7);
    const car = spawn(R.CHARIOT, 0, 0);
    const aide = spawn(R.ARCHER, 0.38, -6.4);
    sim.yaw[car] = sim.prevYaw[car] = 0;
    sim._rebuildSpatialHash();
    sim._syncSiteSpatialCache(state);
    const crew = attachGroundEquipmentCrew(sim, car, null);
    const cart = layer.ensureUnitEraBucket(R.CHARIOT, era);
    assert.ok(!cart.hullMesh.geometry.userData.vehicleSkeleton.bones.riderHead);
    const deck = CHARIOT_DECKS[era];
    const sync = () => layer.sync({ battlefieldSim: sim, detailScale: 3, renderDt: dt, sampleSurfaceElev: slope });
    let step = 0, floor = 0, grip = 0, high = 0, vertical = 0, hands = 0, single = 0, samples = 0;
    const seen = new Set();
    const prior = new Map();
    const strapped = new Map();
    let contact = 0, held = 0;
    for (let k = 0; k < 150; k++) {
        sim.prevX.set(sim.x);
        sim.prevY.set(sim.y);
        sim.prevYaw.set(sim.yaw);
        sim.prevStridePhase.set(sim.stridePhase);
        if (k > 110) sim.yaw[car] += 0.037;
        sim.simTimeSec += dt;
        stepEquipmentCrews(sim, state, dt);
        updateUnitStridePhases(sim);
        sim.accumulatorSec = dt;
        sync();
        const undo = new Matrix4().fromArray(cart.hullMesh.instanceMatrix.array).invert();
        function local(p) {
            p.applyMatrix4(undo);
            p.z -= cart.bodyCenterZ;
            return p.multiply(cart.mount.rig.scale).divideScalar(m);
        }
        if (crew.members[0].phase === 'seated' && crew.members[1].phase !== 'seated') single++;
        for (const member of crew.members) {
            const { seat, index, phase, progress } = member;
            const b = layer.getUnitBucket(sim.role[index], era);
            assert.equal(b.liveCount, 1);
            assert.equal(b.unitIndices[0], index);
            assert.equal(b.unitUids[0], sim.unitUid[index]);
            const matrix = new Matrix4().fromArray(b.hullMesh.instanceMatrix.array);
            const root = local(new Vector3().setFromMatrixPosition(matrix));
            if (prior.has(index)) {
                const jump = prior.get(index).distanceTo(root);
                vertical = Math.max(vertical, Math.abs(prior.get(index).y - root.y));
                high = Math.max(high, jump);
            }
            prior.set(index, root);
            if (phase === 'approach') continue;
            seen.add(index);
            assert.equal(b.animStateAttr.getW(0), MODE.STOW_GEAR);
            assert.deepEqual(b.hullMesh.geometry.userData.stowHands, [true, !seat]);
            if (progress > 0.35) checkClearance(b, matrix, local, deck, seat, progress);
            const palms = [new Vector3(), new Vector3()];
            assert.ok(sampleHandPositions(b, 0, sim.simTimeSec, ...palms));
            for (const [side, hand] of b.hands.anchors.entries()) {
                if (seat && side) continue;
                if (progress < 0.15) {
                    const wrist = palms[side].clone().applyMatrix4(matrix.clone().invert());
                    assert.ok(Math.abs(wrist.x) > 0.10 || Math.abs(wrist.z) > 0.075,
                        'palm crosses the chest ' + JSON.stringify({ wrist, side, seat, progress, prep: member.stowProgress }));
                }
                const anchor = gearPoint(b, hand, hand.point);
                const edge = gearPoint(b, hand, [hand.point[0] + 0.1, hand.point[1] + 0.2, hand.point[2]]);
                assert.ok(Math.abs(anchor.distanceTo(edge) - Math.hypot(0.1, 0.2)) < 1e-6);
                if (b.animStateAttr.getZ(0) < 1) {
                    held++;
                    contact = Math.max(contact, anchor.clone().applyMatrix4(matrix).distanceTo(palms[side]) / m);
                } else {
                    const key = 2 * seat + side;
                    if (!strapped.has(key)) strapped.set(key, anchor);
                    assert.ok(anchor.z < -0.09 && anchor.distanceTo(strapped.get(key)) < 1e-5);
                    if (seat === 0 && side === 0 && era === 0) {
                        assert.ok(anchor.z > -0.105, 'small shield must sit close to the back');
                    }
                    if (phase === 'seated') assert.ok(anchor.applyMatrix4(matrix).distanceTo(palms[side]) > m * 0.37);
                }
            }
            if (progress >= 0.42 && progress <= 0.65) {
                const sole = local(soleAt(b, 0, seat ? 0 : 1, matrix));
                step = Math.max(step, Math.abs(sole.y - deck.stepHeight));
                assert.ok(Math.abs(sole.z - deck.step) < 0.13);
                samples++;
            }
            if (phase !== 'seated') continue;
            for (const side of [0, 1]) {
                const sole = local(soleAt(b, 0, side, matrix));
                floor = Math.max(floor, Math.abs(sole.y - deck.floor));
                assert.ok(sole.z > deck.rear + 0.26 && sole.z < deck.rail);
            }
            if (seat === 1) {
                for (const p of palms) {
                    local(p);
                    grip = Math.max(grip, Math.hypot(p.y - deck.floor - 1.025, p.z - deck.rail));
                    hands++;
                }
            }
        }
    }
    t.diagnostic(JSON.stringify({ step, floor, grip, high, vertical, hands, samples, single, contact, held }));
    assert.ok(held >= 30 && strapped.size === 3 && contact < 0.014);
    assert.deepEqual(seen, new Set([driver, aide]));
    assert.ok(step < 0.015 && floor < 0.012 && grip < 0.015 && single > 1 && samples > 15 && hands > 50);
    assert.ok(high < 0.18 && vertical < 0.095);
    // A horizontal ray through the torso, above the rail and below the flag,
    // must still select the vehicle when its real crew occupy both slots.
    const body = layer.getUnitBucket(R.RIFLEMAN, era);
    const actor = new Matrix4().fromArray(body.hullMesh.instanceMatrix.array);
    const direction = new Vector3().setFromMatrixColumn(actor, 0).normalize();
    const origin = new Vector3(0, 0.59, 0).applyMatrix4(actor).addScaledVector(direction, -0.55 * m);
    assert.deepEqual(layer.pickUnit(new Raycaster(origin, direction, 0, 0.7 * m), sim),
        { unitIdx: car, unitUid: sim.unitUid[car] });
    assert.ok(orderChariotCrew(sim, state, 'blue', sim.unitUid[car], 'park').ok);
    let descending = 0, looking = 0, drawing = 0, onFoot = 0, drop = 0;
    const lastHeights = new Map();
    for (let k = 0; k < 135 && !crew.parked; k++) {
        sim.prevX.set(sim.x);
        sim.prevY.set(sim.y);
        sim.prevYaw.set(sim.yaw);
        sim.prevStridePhase.set(sim.stridePhase);
        sim.simTimeSec += dt;
        stepEquipmentCrews(sim, state, dt);
        sim._resolveSolidCollisions(state);
        updateUnitStridePhases(sim);
        sync();
        const undo = new Matrix4().fromArray(cart.hullMesh.instanceMatrix.array).invert();
        function toLocal(p) {
            p.applyMatrix4(undo);
            p.z -= cart.bodyCenterZ;
            return p.multiply(cart.mount.rig.scale).divideScalar(m);
        }
        for (const id of [driver, aide]) {
            const b = layer.getUnitBucket(sim.role[id], era);
            assert.equal(b.liveCount, 1);
            assert.equal(b.unitIndices[0], id);
            const matrix = new Matrix4().fromArray(b.hullMesh.instanceMatrix.array);
            const root = toLocal(new Vector3().setFromMatrixPosition(matrix));
            if (lastHeights.has(id)) drop = Math.max(drop, Math.abs(lastHeights.get(id) - root.y));
            lastHeights.set(id, root.y);
            const person = sim.equipmentCrewByUnit.get(id);
            if (person?.phase === 'dismounting') {
                assert.equal(b.animStateAttr.getW(0), MODE.STOW_GEAR);
                if (person.progress > 0.35) checkClearance(b, matrix, toLocal, deck, person.seat, person.progress);
                if (person.progress > 0.42 && person.progress < 0.65) {
                    const sole = toLocal(soleAt(b, 0, 1 - person.seat, matrix));
                    assert.ok(Math.abs(sole.y - deck.stepHeight) < 0.015);
                    descending++;
                }
                if (Math.abs(b.rigControlsAttr.getZ(0)) > 0.55) looking++;
                if (person.progress === 0 && b.animStateAttr.getZ(0) < 0.6) drawing++;
            } else if (person?.phase === 'clearing') {
                assert.equal(sim.embarkedFerryId[id], -1);
                assert.equal(layer._spawnAge[id], 1);
                assert.notEqual(b.animStateAttr.getW(0), MODE.STOW_GEAR);
                onFoot++;
            }
        }
    }
    t.diagnostic(JSON.stringify({ descending, looking, drawing, onFoot, drop }));
    assert.ok(crew.parked && descending > 19 && looking > 12 && drawing > 8 && onFoot > 10 && drop < 0.105);
    detachEquipmentCrew(sim, state, car);
    sync();
    const ring = mountedPoint([0, 0.45, -0.05], mountRow(cart, 0), FIRST_REIN);
    assert.ok(Math.abs(ring[1] * cart.heightScale / m - deck.floor - 1.025) < 0.001);
    for (const id of [driver, aide]) {
        const b = layer.getUnitBucket(sim.role[id], era);
        assert.equal(b.liveCount, 1);
        assert.equal(b.unitIndices[0], id);
    }
});
