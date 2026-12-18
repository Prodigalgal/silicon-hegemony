import test from 'node:test';
import assert from 'node:assert/strict';
import { Matrix4, Vector3 } from 'three';
import { BattlefieldSimulation } from '@silicon-hegemony/core/game/battlefield/battlefieldSim.js';
import { BATTLEFIELD_ROLES as R, BATTLEFIELD_STEP_DT as dt } from '@silicon-hegemony/core/game/battlefield/battlefieldCatalog.js';
import { WORLD_UNITS_PER_METRE as m, SANDTABLE_WORLD_W as W } from '@silicon-hegemony/core/game/physicalScale.js';
import { WebglProjectilesLayer } from '../../src/map-webgl3d/webglProjectilesLayer.js';

function readPose(mesh) {
    assert.equal(mesh.count, 1, mesh.name);
    const mat = new Matrix4();
    mesh.getMatrixAt(0, mat);
    const { min, max } = mesh.geometry.boundingBox;
    const tip = new Vector3(0, 0, max.z).applyMatrix4(mat);
    const tail = new Vector3(0, 0, min.z).applyMatrix4(mat);
    return { tip, length: tip.distanceTo(tail) / m, up: tip.y - tail.y };
}

for (const [role, unitEra, mesh, name, expected] of [
    [R.ROCKET_TROOPER, 0, 'javelinMesh', 'javelin', 1.90],
    [R.ARCHER, 0, 'arrowMesh', 'arrow', 0.77],
    [R.MG_TROOPER, 1, 'crossbowBoltMesh', 'crossbow_bolt', 0.50],
]) {
    test(name + ' 飞行上升再下落，实际着地复用同一模型、尺寸与末段朝向', t => {
        const layer = new WebglProjectilesLayer();
        t.after(() => layer.dispose());
        const sim = new BattlefieldSimulation({ capacity: 8 });
        const pool = sim.projectiles;
        const index = pool.fireForUnit({ role, unitEra, factionIdx: 0, startX: 0.5, startY: 0.5,
            targetX: 0.5 + 20 * m / W, targetY: 0.5, jitterSeed: 11, hitRate: 1 });
        assert.ok(index >= 0);
        sim.accumulatorSec = dt;
        const draw = () => layer.sync({ battlefieldSim: sim, sampleSurfaceElev: () => 0.68, renderDt: dt });
        const poses = [];
        while (pool.alive[index] && poses.length < 75) {
            draw();
            const pose = readPose(layer[mesh]);
            assert.ok(Math.abs(pose.length - expected) < 0.0001, 'air length ' + pose.length);
            poses.push(pose);
            pool.step(dt, sim, {});
        }
        assert.ok(poses.length < 75 && poses.length * dt > (name === 'javelin' ? 0.85 : 0.45), poses.length * dt);
        assert.ok(poses[0].up > 0 && poses.at(-1).up < 0);
        const apex = Math.max(...poses.map(p => p.tip.y));
        assert.ok(apex - poses[0].tip.y > 0.2 * m, 'rise ' + (apex - poses[0].tip.y) / m);
        assert.ok(apex - poses.at(-1).tip.y > m);
        draw();
        assert.equal(layer[mesh].count, 0);
        const landed = layer.impactModels.buckets[name].mesh;
        assert.equal(landed.geometry, layer[mesh].geometry);
        for (let frame = 0; frame < 29; frame++) {
            const rest = readPose(landed);
            assert.ok(Math.abs(rest.length - expected) < 0.0001);
            assert.ok(Math.abs(rest.tip.y - 0.68) < 1e-5, rest.tip.y);
            assert.ok(rest.up < 0 && Math.abs(rest.up - poses.at(-1).up) < expected * m * 0.12);
            pool.step(dt, sim, {});
            draw();
        }
    });
}
