import test from 'node:test';
import assert from 'node:assert/strict';
import { Matrix4, Raycaster, Vector3 } from 'three';
import { BattlefieldSimulation } from '@silicon-hegemony/core/game/battlefield/battlefieldSim.js';
import { BATTLEFIELD_ROLES as R, CARRY_KINDS, SOCIETY_TASK_STATES as TASK } from '@silicon-hegemony/core/game/battlefield/battlefieldCatalog.js';
import { makeRectangularFootprint } from '@silicon-hegemony/core/game/sovereignty/worldSiteGeometry.js';
import { WORLD_UNITS_PER_METRE as m, SANDTABLE_WORLD_W as W, SANDTABLE_WORLD_H as H } from '@silicon-hegemony/core/game/physicalScale.js';
import { getWorkCycleSec, MATERIAL_HANDOFF_SEC, workTimerRate, TOOL_PICKUP_SEC } from '@silicon-hegemony/core/game/battlefield/society/activityTiming.js';
import { CONSTRUCTION_PULSE_SEC } from '@silicon-hegemony/core/game/sovereignty/siteConstructionWork.js';
import { WebglVoxelUnitsLayer } from '../../src/map-webgl3d/webglVoxelUnitsLayer.js';
import { sampleWorkerAction } from '../../src/map-webgl3d/units/workerAction.js';
import { sampleHandPositions } from '../../src/map-webgl3d/units/unitCarriedCargo.js';
import { CARGO_GRIPS, LID_GRIPS, LID_HINGE } from '../../src/assets/people/cargoCrate.js';
import { SITE_DROP_SEC, constructionDropPose } from '@silicon-hegemony/core/game/battlefield/society/constructionDelivery.js';

function setup(t, role = R.WORKER, eraIndex = 3) {
    const layer = new WebglVoxelUnitsLayer();
    t.after(() => layer.dispose());
    const sim = new BattlefieldSimulation({ capacity: 8, seed: 17 });
    const i = sim.spawnUnit({ role, factionId: 'blue', x: 0.5, y: 0.5, eraIndex, exactPosition: true });
    const site = { id: 'wall', planeX: 0.5, planeY: 0.5 + 1.82 * m / H, status: 'constructing', buildProgress: 0.3 };
    const wall = makeRectangularFootprint(site.planeX, site.planeY, 8 * m, 2 * m, 0);
    sim._siteIndex.footprintsById.set(site.id, wall);
    sim._lastStateRef = { worldSites: { byId: { wall: site } } };
    sim.taskTargetSiteId[i] = site.id;
    sim.taskState[i] = TASK.WORKER_BUILD_OR_REPAIR;
    sim.yaw[i] = sim.prevYaw[i] = 0;
    const ground = (x, y) => (x - 0.5) * W * 0.12 + (y - 0.5) * H * 0.06;
    function draw(progress, detailScale = 3) {
        sim.taskTimer[i] = (1 - progress) * getWorkCycleSec(site, sim.workMaterialOrdersByUnit.has(i));
        sim.simTimeSec += 0.02;
        sim.stepCount++;
        layer.sync({ battlefieldSim: sim, renderDt: 0.02, sampleSurfaceElev: ground, detailScale });
    }
    const fixture = name => layer._hands.stations.get(name)?.mesh;
    const prop = name => layer._hands.props.get(name + '-' + eraIndex)?.mesh;
    return { sim, i, site, layer, draw, fixture, prop, ground };
}

const matrix = (mesh, n = 0) => {
    assert.ok(mesh && mesh.count > n, mesh?.name ?? 'missing mesh');
    const transform = new Matrix4();
    mesh.getMatrixAt(n, transform);
    return transform;
};
const near = (a, b, tolerance = 0.0001) => assert.ok(Math.abs(a - b) < tolerance, a + ' vs ' + b);

function touches(mesh, tip, direction) {
    const ray = new Raycaster(tip.clone().addScaledVector(direction, -m * 0.08), direction);
    const [hit] = ray.intersectObject(mesh);
    assert.ok(hit, mesh.name);
    near(hit.distance / m, 0.08);
}

test('far, misaligned, idle and distant-zoom workers cannot leave phantom tools or construction equipment', t => {
    const { i, sim, draw, fixture, prop, ground } = setup(t);
    sim.y[i] = sim.prevY[i] = 0.5 - 1.35 * m / H;
    draw(0.3);
    assert.equal(prop('beam'), undefined);
    sim.y[i] = sim.prevY[i] = 0.5;
    sim.yaw[i] = sim.prevYaw[i] = Math.PI / 2;
    draw(0.3);
    assert.equal(fixture('beam'), undefined);
    sim.yaw[i] = sim.prevYaw[i] = 0;
    draw(0.57);
    near(matrix(fixture('beam')).elements[13], 0);
    for (let k = 0; k < 2; k++) {
        const post = matrix(fixture('post'), k).elements;
        near(post[13], ground(0.5 + post[12] / W, 0.5 + post[14] / H), m * 0.001);
    }
    draw(0.57, 0.77);
    assert.equal(fixture('post').count, 0);
    assert.equal(prop('beam').count, 1);
    sim.taskState[i] = TASK.IDLE;
    draw(0.57);
    assert.equal(fixture('beam').count + prop('beam').count, 0);
});

test('只有在田垄上才能起箱，抱起后保持货物尺寸并交给搬运姿态', t => {
    const { i, sim, draw, site, layer, prop } = setup(t, R.CIVILIAN);
    site.status = 'operational';
    sim.taskState[i] = TASK.CIV_FARMING;
    sim.cropRows.set(site.id, { rows: [{ worker: i, uid: sim.unitUid[i], readyAt: 0, yaw: 0 }] });
    sim.goalY[i] = sim.y[i];
    sim.goalX[i] = sim.x[i] + m / W;
    draw(0.5);
    assert.equal(prop('hoe')?.count ?? 0, 0);
    sim.goalX[i] = sim.x[i];
    draw(0.5);
    assert.equal(prop('hoe').count, 1);
    sim.taskState[i] = TASK.CIV_LIFT_HARVEST;
    draw(0);
    assert.equal(prop('hoe').count, 0);
    const low = matrix(layer.carryCrateMesh);
    draw(0.99);
    const high = matrix(layer.carryCrateMesh);
    assert.ok(high.elements[13] > low.elements[13] + 0.35 * m);
    sim.taskState[i] = TASK.CIV_HAUL_HARVEST;
    sim.carryKind[i] = CARRY_KINDS.GRAIN;
    draw(0);
    const held = matrix(layer.carryCrateMesh);
    const size = transform => new Vector3().setFromMatrixScale(transform);
    near(size(low).distanceTo(size(held)), 0, 1e-7);
    near(held.elements[13], high.elements[13], 0.04 * m);
});

test('平民交粮按实际卸货计时放低货物，完成前不提前消失', t => {
    const { i, sim, draw, site, layer } = setup(t, R.CIVILIAN);
    site.status = 'operational';
    sim.taskState[i] = TASK.CIV_HAUL_HARVEST;
    sim.carryKind[i] = CARRY_KINDS.GRAIN;
    draw(0);
    const held = matrix(layer.carryCrateMesh);
    const size = transform => new Vector3().setFromMatrixScale(transform);
    sim.taskState[i] = TASK.CIV_UNLOAD_HARVEST;
    draw(0);
    assert.equal(layer.carryCrateMesh.count, 1);
    near(size(matrix(layer.carryCrateMesh)).distanceTo(size(held)), 0, 1e-7);
    const initial = matrix(layer.carryCrateMesh).elements[13];
    near(held.elements[13], initial, 0.04 * m);
    draw(0.93);
    assert.equal(layer.carryCrateMesh.count, 1);
    near(size(matrix(layer.carryCrateMesh)).distanceTo(size(held)), 0, 1e-7);
    assert.ok(matrix(layer.carryCrateMesh).elements[13] < initial - 0.35 * m);
    sim.carryKind[i] = CARRY_KINDS.NONE;
    sim.taskState[i] = TASK.IDLE;
    draw(1);
    assert.equal(layer.carryCrateMesh.count, 0);
});

test('loaded building order reaches the sloped ground once, hands release before tools appear', t => {
    const { i, sim, draw, fixture, layer, ground } = setup(t);
    sim.workMaterialOrdersByUnit.set(i, { stage: 'loaded', targetSiteId: 'wall' });
    sim.taskState[i] = TASK.WORKER_HAUL_TO_SITE;
    sim.carryKind[i] = CARRY_KINDS.MATERIALS;
    draw(0);
    const loadedScale = new Vector3().setFromMatrixScale(matrix(layer.carryCrateMesh));
    sim.taskState[i] = TASK.WORKER_BUILD_OR_REPAIR;
    sim.carryKind[i] = CARRY_KINDS.NONE;
    sim.yaw[i] = sim.prevYaw[i] = Math.PI;
    draw(0);
    assert.equal(layer.carryCrateMesh.count, 1);
    sim.yaw[i] = sim.prevYaw[i] = 0;
    const fingers = [new Vector3(), new Vector3()];
    for (let k = 0; k < 50; k++) {
        const progress = k / 50;
        draw(progress);
        assert.equal(layer.carryCrateMesh.count, 1);
        const box = matrix(layer.carryCrateMesh);
        near(new Vector3().setFromMatrixScale(box).distanceTo(loadedScale), 0, 1e-7);
        assert.equal(fixture('beam'), undefined);
        near(sim.taskTimer[i], MATERIAL_HANDOFF_SEC * (1 - progress));
        if (progress <= 0.64) {
            assert.ok(sampleHandPositions(layer.getUnitBucket(R.WORKER, 3), 0, sim.simTimeSec, ...fingers));
            fingers.forEach((hand, side) => near(hand.distanceTo(new Vector3().fromArray(CARGO_GRIPS[side]).applyMatrix4(box)), 0, m * 0.015));
        } else {
            for (const x of [-0.14, 0.14]) for (const z of [-0.14, 0.14]) {
                const p = new Vector3(x, -0.112, z).applyMatrix4(box);
                near(p.y, ground(p.x / W + 0.5, p.z / H + 0.5), m * 0.002);
            }
        }
    }
    sim.workMaterialOrdersByUnit.delete(i);
    draw(0.1);
    assert.equal(layer.carryCrateMesh.count, 0);
    assert.equal(fixture('beam').count, 1);
});

test('五代工人斜坡开箱，双手追踪翻盖握点，松手后原箱留在原地，余料随施工减少', t => {
    let worst = 0, samples = 0;
    for (let era = 0; era < 5; era++) {
        const { sim, i, draw, layer, site, fixture, ground } = setup(t, R.WORKER, era);
        const yaw = Math.PI / 2 * (era % 2 ? -1 : 1);
        const drop = { px: 0.5, py: 0.5, face: 0, yaw, x: 0.5 + Math.sin(yaw) * 0.48 * m / W, y: 0.5 };
        const cargo = { wood: 2, stone: 1 };
        Object.assign(site, { ownerFactionId: 'blue', buildProgress: 0.08, materialsDelivered: 0, materialsRequired: 1 });
        sim.workMaterialOrdersByUnit.set(i, { stage: 'loaded', targetSiteId: site.id, unitUid: sim.unitUid[i], siteDrop: drop, cargo });
        sim.carryKind[i] = CARRY_KINDS.MATERIALS;
        sim.prevYaw[i] = sim.yaw[i] = yaw;
        const hands = [new Vector3(), new Vector3()];
        let previous, body;
        for (let k = 0; k <= 132; k++) {
            drop.prevElapsed = drop.elapsed = SITE_DROP_SEC * k / 132;
            draw(0);
            const action = constructionDropPose(drop);
            assert.equal(layer.carryCrateMesh.count + (fixture('material-case')?.count || 0), 1);
            assert.equal(fixture('beam')?.count || 0, 0);
            body = matrix(action.unpack > 0 ? fixture('material-case') : layer.carryCrateMesh);
            if (previous && action.unpack > 0) {
                body.elements.forEach((v, j) => near(v, previous.elements[j], 1e-6));
                const lid = matrix(fixture('material-lid'));
                const hinge = new Vector3().fromArray(LID_HINGE);
                near(hinge.clone().applyMatrix4(lid).distanceTo(hinge.applyMatrix4(body)), 0, 1e-6);
                if (action.open > 0 && action.open < 1) {
                    assert.ok(sampleHandPositions(layer.getUnitBucket(R.WORKER, era), 0, sim.simTimeSec, ...hands));
                    hands.forEach((hand, side) => {
                        const grip = new Vector3().fromArray(LID_GRIPS[side]).applyMatrix4(lid);
                        worst = Math.max(worst, grip.distanceTo(hand) / m);
                        samples++;
                    });
                }
            }
            previous = body;
        }
        sim.workMaterialOrdersByUnit.clear();
        sim.carryKind[i] = CARRY_KINDS.NONE;
        sim.taskState[i] = TASK.IDLE;
        sim.x[i] += 3 * m / W;
        site.materialsDelivered = 1;
        sim.constructionBoxes.set(1, { ...drop, cargo, siteId: site.id, siteX: site.planeX, siteY: site.planeY,
            factionId: 'blue', batch: 1 });
        draw(0);
        matrix(fixture('material-case')).elements.forEach((v, j) => near(v, body.elements[j], 1e-6));
        for (const x of [-0.14, 0.14]) for (const z of [-0.14, 0.14]) {
            const p = new Vector3(x, -0.112, z).applyMatrix4(body);
            near(p.y, ground(p.x / W + 0.5, p.z / H + 0.5), m * 0.002);
        }
        assert.equal(fixture('boards').count, 2);
        assert.equal(fixture('stone').count, 1);
        site.buildProgress = 0.51;
        draw(0);
        assert.equal(fixture('stone').count, 0);
        assert.equal(fixture('boards').count, 2);
        site.buildProgress = 0.92;
        draw(0);
        assert.equal(fixture('boards').count, 1);
        site.status = 'operational';
        draw(0);
        assert.equal(fixture('boards').count + fixture('material-case').count + fixture('material-lid').count, 0);
    }
    t.diagnostic(samples + ' lid grips, maximum error ' + (worst * 1000).toFixed(3) + ' mm');
    assert.ok(samples >= 400 && worst < 0.015);
});

test('四道工序先握稳再提起，测试各时代双手和工具握点', t => {
    const results = {};
    for (let era = 0; era < 5; era++) {
        const { sim, layer, i, site, prop, ground } = setup(t, R.WORKER, era);
        const hands = [new Vector3(), new Vector3()];
        for (const [name, progress] of [['spade', 0.1], ['beam', 0.31], ['mallet', 0.62], ['float', 0.86]]) {
            const entry = results[name] ??= { samples: 0, worst: 0 };
            site.buildProgress = progress;
            let resting;
            for (let n = 0; n <= 80; n++) {
                const done = n / 80;
                sim.taskTimer[i] = CONSTRUCTION_PULSE_SEC + (1 - done) * TOOL_PICKUP_SEC;
                sim.simTimeSec += 0.015;
                sim.stepCount++;
                layer.sync({ battlefieldSim: sim, renderDt: 0.015, sampleSurfaceElev: ground, detailScale: 3 });
                const tool = matrix(prop(name));
                const grips = prop(name).geometry.userData.workGrips;
                resting ??= tool;
                if (done < 0.47) {
                    tool.elements.forEach((v, j) => near(v, resting.elements[j], 1e-6));
                    continue;
                }
                assert.ok(sampleHandPositions(layer.getUnitBucket(R.WORKER, era), 0, sim.simTimeSec, ...hands));
                [grips.left, grips.right].forEach((grip, side) => {
                    if (!grip) return;
                    entry.samples++;
                    const error = hands[side].distanceTo(new Vector3().fromArray(grip).applyMatrix4(tool));
                    entry.worst = Math.max(entry.worst, error * 1000 / m);
                });
            }
        }
    }
    t.diagnostic(JSON.stringify(results));
    for (const result of Object.values(results)) assert.ok(result.samples >= 200 && result.worst < 15);
});

test('tool faces meet the actual workpiece, hoist ropes track the lift and earth follows blade release', t => {
    const { draw, fixture, prop, site, sim, i } = setup(t);
    sim.fatigue[i] = 1;
    sim.accumulatorSec = 0.025;
    draw(0.31);
    const pose = sampleWorkerAction(sim, i, 0.5, 0.5, 0, 0);
    near(pose.progress, 0.31 + 0.025 * workTimerRate(site, false, 1) / getWorkCycleSec(site, false));
    sim.accumulatorSec = 0;
    for (const p of [0, 0.2, 0.39, 0.57, 0.71, 0.86]) {
        draw(p);
        const rope = matrix(fixture('cord')).elements;
        near(rope[13] + rope[5], 1.894 * m);
        near(rope[13], matrix(prop('beam')).elements[13] + m * 0.069);
    }
    site.buildProgress = 0.7;
    for (const p of [0.345, 0.625]) {
        draw(p);
        const head = new Vector3(0, 0.272, 0.1295).applyMatrix4(matrix(prop('mallet')));
        touches(fixture('mallet'), head, new Vector3(0, -1, 0));
        assert.ok(head.z / m > 0.624 && head.z / m < 0.772);
    }
    assert.equal(fixture('cord').count, 0);
    site.buildProgress = 0.9;
    for (let k = 0; k < 50; k++) {
        draw(k / 50);
        const pad = new Vector3(0, 0.042, 0.1005).applyMatrix4(matrix(prop('float')));
        touches(fixture('float'), pad, new Vector3(0, 0, 1));
        assert.ok(pad.x / m < 0.51 && pad.y / m > 0.9);
    }
    site.buildProgress = 0.10;
    draw(0.74);
    assert.equal(fixture('earth')?.count ?? 0, 0);
    draw(0.9);
    assert.equal(fixture('earth').count, 4);
    draw(0.49);
    assert.equal(fixture('earth').count, 0);
});
