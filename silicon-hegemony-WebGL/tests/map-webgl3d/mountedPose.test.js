import { test } from 'node:test';
import assert from 'node:assert/strict';
import { Matrix4, Vector3 } from 'three';
import { BattlefieldSimulation } from '@silicon-hegemony/core/game/battlefield/battlefieldSim.js';
import { BATTLEFIELD_ROLES as R } from '@silicon-hegemony/core/game/battlefield/battlefieldCatalog.js';
import { SANDTABLE_WORLD_W as W, SANDTABLE_WORLD_H as H, WORLD_UNITS_PER_METRE as m } from '@silicon-hegemony/core/game/physicalScale.js';
import { updateUnitStridePhases } from '@silicon-hegemony/core/game/battlefield/simulation/physicalMotion.js';
import { WebglVoxelUnitsLayer } from '../../src/map-webgl3d/webglVoxelUnitsLayer.js';
import { mountRow, mountedPoint, FIRST_REIN, REIN_LINKS } from '../../src/assets/rig/mountedRig.js';
import { ArtAssetRegistry } from '../../src/assets/index.js';
import { evaluateVoxelLimbTransform, LIMB_IDS as L } from '../../src/assets/rigAssetCatalog.js';
import { mountedBeat, mountedRhythm } from '../../src/assets/animation/mountedGait.js';
import { evaluateVehicleJoint } from '../../src/assets/rig/vehicleJoints.js';
import { staffStartingEquipment } from '@silicon-hegemony/core/game/battlefield/simulation/equipmentCrew.js';
import { sampleHandPositions } from '../../src/map-webgl3d/units/unitCarriedCargo.js';

const slope = (x, y) => (x - 0.5) * W * 0.073 + (y - 0.5) * H * 0.145;
const normal = (_x, _y, out) => { out[0] = -0.073; out[1] = 1; out[2] = -0.145; };
const groundAt = p => slope(p.x / W + 0.5, p.z / H + 0.5);

test('慢步四拍、小跑对角支撑和快跑腾空使用不同的落蹄节奏', () => {
    const samples = speed => Array.from({ length: 100 }, (_, k) => {
        const gait = mountedRhythm(k * Math.PI / 50, speed);
        return [0, 1, 2, 3].filter(index => mountedBeat(gait, index).swing === 0).join('');
    });
    assert.ok(samples(1.65).every(legs => legs.length >= 2));
    assert.deepEqual(new Set(samples(4)), new Set(['03', '12', '']));
    assert.ok(samples(9).includes(''));
    assert.ok(samples(9).some(legs => legs.length === 1));
});

function setup(t, role, era) {
    const registry = new ArtAssetRegistry();
    const layer = new WebglVoxelUnitsLayer({ assetRegistry: registry });
    t.after(() => { layer.dispose(); registry.dispose(); });
    const sim = new BattlefieldSimulation({ capacity: 16, seed: 128 });
    const i = sim.spawnUnit({ role, eraIndex: era, x: 0.5, y: 0.5, factionId: 'red', exactPosition: true });
    sim.yaw[i] = sim.prevYaw[i] = 0;
    sim._rebuildSpatialHash();
    const bucket = layer.ensureUnitEraBucket(role, era);
    assert.ok(bucket.mount.rig);
    const sync = () => layer.sync({ battlefieldSim: sim, detailScale: 3, elapsedSec: sim.simTimeSec,
        renderDt: 0.05, sampleSurfaceElev: slope, sampleSurfaceNormal: normal });
    function step(speed, turn) {
        for (const key of ['X', 'Y', 'Yaw', 'StridePhase', 'GroundTravel', 'GroundTurn']) sim['prev' + key][i] = sim[key[0].toLowerCase() + key.slice(1)][i];
        const yaw = sim.yaw[i] + turn * 0.05;
        sim.turretYaw[i] = sim.yaw[i] = Math.atan2(Math.sin(yaw), Math.cos(yaw));
        sim.x[i] += Math.sin(yaw) * speed * m / W * 0.05;
        sim.y[i] += Math.cos(yaw) * speed * m / H * 0.05;
        sim.vx[i] = Math.sin(yaw) * speed * m / W;
        sim.vy[i] = Math.cos(yaw) * speed * m / H;
        updateUnitStridePhases(sim);
        sim.stepCount++;
        sim.simTimeSec += 0.05;
        sim.accumulatorSec = 0.05;
        sync();
    }
    return { i, bucket, sim, step, sync, layer, registry };
}

test('骑乘和两个时代的马车在斜坡上加减速、转向及停步时，支撑蹄固定，膝和踝关节连续', t => {
    let planted = 0, swing = 0, slip = 0, gap = 0, separation = 0, shoulder = 0;
    for (const [role, era] of [[R.TANK, 1], [R.CHARIOT, 0], [R.CHARIOT, 1]]) {
        const { i, bucket, step } = setup(t, role, era);
        const previous = [];
        for (let n = 0; n < 290; n++) {
            const speed = Math.min(9, Math.max(0, Math.min(n - 4, 195 - n)) * 0.16);
            step(speed, n > 210 && n < 270 ? 1.7 : speed > 0 ? 0.38 : 0);
            const root = new Matrix4().fromArray(bucket.hullMesh.instanceMatrix.array);
            const row = mountRow(bucket, 0);
            assert.equal(bucket.mount.count.value, 1);
            const world = (point, bone) => new Vector3().fromArray(mountedPoint(point.toArray(), row, bone)).applyMatrix4(root);
            const track = bucket.mount.tracks.get(i);
            for (const [j, leg] of bucket.mount.rig.legs.entries()) {
                const first = j * 3;
                const foot = track.feet[j];
                const center = world(leg.sole, first + 2);
                const cpu = evaluateVoxelLimbTransform(leg.sole.toArray(), leg.hip.toArray(), [L.HORSE_FL + j, 1, 0, 1],
                    [0, 0, 0, 0], 0, { mount: row, joint: [...leg.ankle.toArray(), 2] });
                assert.ok(new Vector3(...cpu).applyMatrix4(root).distanceTo(center) < 1e-7);
                separation = Math.max(separation, world(leg.knee, first).distanceTo(world(leg.knee, first + 1)) / m,
                    world(leg.ankle, first + 1).distanceTo(world(leg.ankle, first + 2)) / m);
                shoulder = Math.max(shoulder, world(leg.hip, first).distanceTo(leg.hip.clone().applyMatrix4(root)) / m);
                if (foot.planted) {
                    planted++;
                    for (const x of [leg.min.x, leg.max.x]) for (const z of [leg.min.z, leg.max.z]) {
                        const p = world(new Vector3(x, leg.sole.y, z), first + 2);
                        gap = Math.max(gap, Math.abs(p.y - groundAt(p)) / m);
                    }
                    if (previous[j]) slip = Math.max(slip, previous[j].distanceTo(center) / m);
                    previous[j] = center;
                } else {
                    previous[j] = null;
                    if (center.y - groundAt(center) > 0.075 * m) swing++;
                }
                if (n === 289) assert.ok(foot.planted);
            }
        }
    }
    t.diagnostic(JSON.stringify({ planted, swing, slip, gap, separation, shoulder }));
    assert.ok(planted > 1000 && swing > 300);
    assert.ok(slip < 0.0001 && gap < 0.0001 && separation < 0.0001);
    assert.ok(shoulder < 0.21);
});

test('两代战车在坡上转向时车轴两侧贴地，左右轮按各自的弧长滚动', t => {
    let gap = 0, samples = 0;
    for (const era of [0, 1]) {
        const { i, bucket, sim, step } = setup(t, R.CHARIOT, era);
        const { axle, scale } = bucket.mount.rig;
        for (let k = 0; k < 180; k++) {
            step(k < 80 ? 3.6 : 0, k < 125 ? 1.2 : -1.5);
            const root = new Matrix4().fromArray(bucket.hullMesh.instanceMatrix.array);
            const angles = [];
            for (const { pivot, amp, kneeDrop } of axle) {
                const [x, y, z] = pivot;
                const p = new Vector3(x, y - amp, z).applyMatrix4(root);
                gap = Math.max(gap, Math.abs(groundAt(p) - p.y) / m);
                const sample = evaluateVehicleJoint([x, y, z + amp], pivot, [L.ROAD_WHEEL, amp, 0, kneeDrop],
                    [0, 0, 0, 0], bucket.rigStateAttr.array, bucket.rigControlsAttr.array, 0, scale.toArray());
                const angle = (sim.groundTravel[i] - x * scale.x * sim.groundTurn[i]) / (amp * scale.y);
                assert.ok(Math.abs(sample[1] - y + amp * Math.sin(angle)) < 1e-5);
                angles.push(angle);
                samples++;
            }
            assert.notEqual(angles[0], angles[1]);
        }
    }
    t.diagnostic(JSON.stringify({ samples, gap }));
    assert.ok(gap < 0.0001);
});

for (const [label, role, era] of [['重骑兵', R.TANK, 1], ['原始战车', R.CHARIOT, 0], ['古典战车', R.CHARIOT, 1]]) {
    test(label + '在加减速、换姿及马颈轴心热更新后缰绳仍紧贴手套和两侧笼头环', async t => {
        await checkReins(t, role, era);
    });
}

async function checkReins(t, role, era) {
    const { step, bucket, layer, registry, sim, i } = setup(t, role, era);
    if (role === R.CHARIOT) {
        assert.equal(staffStartingEquipment(sim, {}, i), 2);
        sim._rebuildSpatialHash();
    }
    let peak = 0, samples = 0;
    const gap = (left, right) => {
        peak = Math.max(peak, new Vector3(...left).sub(new Vector3(...right)).multiply(bucket.mount.rig.scale).length() / m);
        samples++;
    };
    const original = bucket.mount.rig;
    for (let n = 0; n < 180; n++) {
        if (n === 90) {
            const pivot = original.reins.head.pivot.map((v, i) => v + [0, 0.02, 0.035][i]);
            await registry.applyManifestPatch({ unitPresentation: { [bucket.assetId]: { mounts: { horseHead: { pivot } } } } });
            assert.notEqual(bucket.mount.rig, original);
            assert.deepEqual(bucket.mount.rig.reins.head.pivot, pivot);
            assert.equal(bucket.mount.tracks.size, 0);
        }
        step(Math.max(0, Math.min(n, 164 - n, 65)) * 0.14, 0.32);
        const row = mountRow(bucket, 0);
        const anim = bucket.animStateAttr.array.subarray(0, 4);
        const { hand, head, straps } = bucket.mount.rig.reins;
        const time = layer._limbTimeUniform.value;
        const palms = [new Vector3(), new Vector3()];
        if (hand) {
            const point = evaluateVoxelLimbTransform(hand.point, hand.pivot, hand.meta, anim, time, {
                mount: row, joint: hand.joint, rig: bucket.rigStateAttr.array.subarray(0, 4),
            });
            for (const palm of palms) palm.fromArray(point);
        } else {
            const crew = layer.getUnitBucket(R.RIFLEMAN, era);
            assert.equal(crew.liveCount, 2);
            assert.ok(sampleHandPositions(crew, 0, time, ...palms));
            const inverse = new Matrix4().fromArray(bucket.hullMesh.instanceMatrix.array).invert();
            for (const palm of palms) palm.applyMatrix4(inverse);
        }
        for (let side = 0; side < 2; side++) {
            const start = FIRST_REIN + side * REIN_LINKS;
            let previous = palms[side].toArray();
            for (let link = 0; link < REIN_LINKS; link++) {
                gap(previous, mountedPoint([0, 0.45, -0.05], row, start + link));
                previous = mountedPoint([0, 0.45, 0.05], row, start + link);
            }
            const ring = evaluateVoxelLimbTransform(straps[side], head.pivot, [L.HORSE_HEAD, head.amp, 0, 0], anim, time, { mount: row });
            gap(previous, ring);
        }
    }
    assert.ok(peak < 0.0001);
    t.diagnostic(`${samples} rein contacts, largest deviation ${(peak * 1000).toFixed(4)} mm`);
}

test('马头与马尾在相位跨越一周时保持连续', () => {
    for (const id of [L.HORSE_HEAD, L.HORSE_TAIL]) {
        const sample = phase => new Vector3(...evaluateVoxelLimbTransform([0, 0.5, 0.3], [0, 0, 0],
            [id, 1, 0, 0], [phase, 1, 0, 0], 1.4));
        assert.ok(sample(Math.PI * 2 - 1e-6).distanceTo(sample(1e-6)) < 1e-5);
    }
});

test('保持匀速后四蹄实际支撑时序与慢步、小跑和快跑一致', t => {
    for (const speed of [1.65, 3.8, 8.8]) {
        const { i, step, bucket } = setup(t, R.TANK, 1);
        const contact = new Set();
        const counts = [0, 0, 0, 0];
        for (let n = 0; n < 185; n++) {
            step(speed, 0);
            if (n < 30) continue;
            const feet = bucket.mount.tracks.get(i).feet;
            contact.add(feet.map((foot, j) => {
                if (!foot.planted) return '';
                counts[j]++;
                return j;
            }).join(''));
        }
        assert.ok(counts.every(n => n > 15 && n < 100));
        if (speed < 2) assert.ok([...contact].every(legs => legs.length >= 2));
        else if (speed < 4) assert.deepEqual(contact, new Set(['12', '03', '']));
        else assert.ok(['0', '1', '2', '3', ''].every(state => contact.has(state)));
    }
});

test('骑手姿态随鞍座变化，瞬移、换人或离开视野后重新采样支撑点', t => {
    const { step, sync, i, bucket, sim } = setup(t, R.TANK, 1);
    assert.ok(Math.abs(bucket.bodyCenterX) < 0.001 && bucket.bodyCenterZ < 0.2);
    step(8, 0);
    const torso = mountedPoint([0, 0.92, -0.04], mountRow(bucket, 0), 12);
    assert.ok(torso[2] > 0.005);
    sim.x[i] += 0.1;
    step(0, 0);
    const prior = bucket.mount.tracks.get(i);
    assert.ok(prior.feet.every(foot => Math.abs(foot.x - 0.1 * W) < m));
    sim.unitUid[i]++;
    step(0, 0);
    assert.notEqual(bucket.mount.tracks.get(i), prior);
    sim.embarkedFerryId[i] = 1;
    sync();
    assert.equal(bucket.mount.tracks.size, 0);
});
