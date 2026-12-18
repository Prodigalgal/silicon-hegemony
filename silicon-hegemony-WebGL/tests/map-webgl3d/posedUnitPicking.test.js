import test from 'node:test';
import assert from 'node:assert/strict';
import { Matrix4, Raycaster, Vector3 } from 'three';
import { BattlefieldSimulation } from '@silicon-hegemony/core/game/battlefield/battlefieldSim.js';
import { BATTLEFIELD_ROLES as R, SOCIETY_TASK_STATES as TASK } from '@silicon-hegemony/core/game/battlefield/battlefieldCatalog.js';
import { WebglVoxelUnitsLayer } from '../../src/map-webgl3d/webglVoxelUnitsLayer.js';
import { sampleHandPositions } from '../../src/map-webgl3d/units/unitCarriedCargo.js';

function fixture(t) {
    const layer = new WebglVoxelUnitsLayer();
    t.after(() => layer.dispose());
    const sim = new BattlefieldSimulation({ capacity: 8 });
    const worker = { role: R.WORKER, eraIndex: 3, x: 0.5, y: 0.5, factionId: 'blue', exactPosition: true };
    const i = sim.spawnUnit(worker);
    sim._lastStateRef = { worldSites: { byId: {
        site: { status: 'constructing', buildProgress: 0.33, planeX: 0.5, planeY: 0.501 },
    } } };
    sim.taskTargetSiteId[i] = 'site';
    sim.taskState[i] = TASK.WORKER_BUILD_OR_REPAIR;
    sim.taskTimer[i] = 0.85 * 0.45;
    sim.yaw[i] = sim.prevYaw[i] = 0;
    const sync = () => layer.sync({ battlefieldSim: sim, detailScale: 3 });
    sync();
    const beam = layer._hands.props.get('beam-3').mesh;
    const matrix = new Matrix4();
    beam.getMatrixAt(0, matrix);
    const tip = new Vector3(0.63, 0, 0).applyMatrix4(matrix);
    const pick = (p, far = Infinity) => layer.pickUnit(new Raycaster(p.clone().setY(p.y + 1), new Vector3(0, -1, 0), 0, far), sim);
    return { worker, i, sim, sync, layer, tip, beam, pick, expected: { unitIdx: i, unitUid: sim.unitUid[i] } };
}

test('pick follows the raised hand and the entire carried beam, then clears with the animation', (t) => {
    const { layer, sim, i, sync, beam, tip, expected, pick } = fixture(t);
    assert.deepEqual(pick(tip), expected);
    assert.equal(pick(tip, 0.5), null);
    beam.visible = false;
    assert.equal(pick(tip), null);
    const hand = new Vector3();
    sampleHandPositions(layer.getUnitBucket(R.WORKER, 3), 0, sim.simTimeSec, hand, new Vector3());
    assert.deepEqual(pick(hand), expected);
    beam.visible = true;
    sim.taskState[i] = TASK.IDLE;
    sync();
    assert.equal(pick(hand), null);
    assert.equal(pick(tip), null);
});

test('a stale tool cannot select a different actor reusing the slot before the next render', (t) => {
    const { sim, i, worker, expected, tip, pick } = fixture(t);
    assert.deepEqual(pick(tip), expected);
    sim.killUnit(i);
    assert.equal(pick(tip), null);
    const replacement = sim.spawnUnit({ ...worker, x: 0.7 });
    assert.equal(replacement, i);
    assert.notEqual(sim.unitUid[i], expected.unitUid);
    assert.equal(pick(tip), null);
});
