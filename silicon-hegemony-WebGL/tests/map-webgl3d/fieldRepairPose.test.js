import assert from 'node:assert/strict';
import test from 'node:test';
import { Matrix4, Vector3 } from 'three';
import { BattlefieldSimulation } from '@silicon-hegemony/core/game/battlefield/battlefieldSim.js';
import { BATTLEFIELD_ROLES as R, BATTLEFIELD_STEP_DT } from '@silicon-hegemony/core/game/battlefield/battlefieldCatalog.js';
import { isRoleUnlockedForEra, getEraRoleSpec } from '@silicon-hegemony/core/game/eraCatalog.js';
import { WORLD_UNITS_PER_METRE as M } from '@silicon-hegemony/core/game/physicalScale.js';
import { getRepairStand } from '@silicon-hegemony/core/game/battlefield/simulation/repairWorkSite.js';
import { WebglVoxelUnitsLayer } from '../../src/map-webgl3d/webglVoxelUnitsLayer.js';
import { SANDTABLE_WIDTH as W, SANDTABLE_DEPTH as D } from '../../src/map-webgl3d/webglSandtableLayout.js';
import { fieldRepairPose, findChassisServiceSurface } from '../../src/map-webgl3d/units/fieldRepairPose.js';
import { sampleHandPositions } from '../../src/map-webgl3d/units/unitCarriedCargo.js';

function context(t) {
    const layer = new WebglVoxelUnitsLayer();
    t.after(() => layer.dispose());
    return layer;
}

test('each built-in non-mounted chassis has fixed side work areas for both approaches', t => {
    const layer = context(t);
    let resolved = 0;
    const missing = [];
    for (let era = 0; era < 5; era++) for (const role of Object.values(R)) {
        const spec = getEraRoleSpec(role, era);
        if (!isRoleUnlockedForEra(role, era) || !spec.isVehicle || spec.isMounted) continue;
        const bucket = layer.getUnitBucket(role, era);
        for (const side of [-1, 1]) {
            for (const forward of [-0.15, 0.16]) {
                const contact = findChassisServiceSurface(bucket, { side, forward });
                if (!contact) { missing.push([bucket.assetId, side, forward]); continue; }
                assert.ok(contact.outward.x * side > 0.52, bucket.assetId);
                assert.ok(contact.point.toArray().every(Number.isFinite));
                resolved++;
            }
        }
    }
    assert.deepEqual(missing, []);
    assert.equal(resolved, 84);
});

test('the physical prop rides the solved hand on a slope and stale jobs cannot animate a recycled slot', t => {
    const layer = context(t);
    const sim = new BattlefieldSimulation({ capacity: 12 });
    // Spawning the technician first covers the case where the vehicle instance
    // matrix isn't available until the end of the living-unit pass.
    const mechanic = sim.spawnUnit({ role: R.REPAIR_TECHNICIAN, eraIndex: 3, factionId: 'blue', x: 0.5, y: 0.5, exactPosition: true });
    const vehicle = sim.spawnUnit({ role: R.CHARIOT, eraIndex: 3, factionId: 'blue', x: 0.5, y: 0.5, exactPosition: true });
    sim.prevYaw[vehicle] = sim.yaw[vehicle] = 0.62;
    const uid = sim.unitUid[mechanic];
    const job = { uid: sim.unitUid[vehicle], mechanic, mechanicUid: uid, phase: 'field', workPort: { side: -1, forward: -0.15 } };
    const stand = getRepairStand(sim, vehicle, job.workPort);
    [sim.x[mechanic], sim.y[mechanic]] = stand.point;
    sim.prevX[mechanic] = sim.x[mechanic];
    sim.prevY[mechanic] = sim.y[mechanic];
    sim.prevYaw[mechanic] = sim.yaw[mechanic] = stand.yaw;
    sim.repairTechnicians.set(mechanic, { uid, target: vehicle });
    sim.groundRepairByVehicle.set(vehicle, job);
    sim.accumulatorSec = BATTLEFIELD_STEP_DT * 0.5;
    const matrices = new Matrix4(), left = new Vector3(), hand = new Vector3(), origin = new Vector3(), panel = new Vector3(), tip = new Vector3();
    const height = (x, y) => (x - 0.5) * W * 0.054 - (y - 0.5) * D * 0.11;
    let maxGrip = 0, closest = Infinity, contactFrames = 0;
    for (const elapsed of [0.81, 0.91, 0.97, 1.10, 1.2, 2.0, 2.55, 3.0]) {
        job.prevFieldElapsed = elapsed - 0.025;
        job.fieldElapsed = elapsed + 0.025;
        sim.simTimeSec = elapsed;
        layer.sync({ battlefieldSim: sim, isPaused: true, detailScale: 3, sampleSurfaceElev: height });
        const props = layer._hands.props.get('spanner-3');
        assert.equal(props.mesh.count, 1);
        props.mesh.getMatrixAt(0, matrices);
        tip.set(0, 0.267, 0).applyMatrix4(matrices);
        const bucket = layer.getUnitBucket(R.REPAIR_TECHNICIAN, 3);
        assert.ok(sampleHandPositions(bucket, 0, layer._limbTimeUniform.value, left, hand));
        maxGrip = Math.max(maxGrip, hand.distanceTo(origin.setFromMatrixPosition(matrices)) / M);
        const chassis = layer.getUnitBucket(R.CHARIOT, 3);
        chassis.hullMesh.getMatrixAt(0, matrices);
        panel.copy(findChassisServiceSurface(chassis, job.workPort).point).applyMatrix4(matrices);
        if (fieldRepairPose(sim, mechanic, 0.5).touch > 0.95) {
            const gap = tip.distanceTo(panel) / M;
            closest = Math.min(closest, gap);
            if (gap <= 0.017) contactFrames++;
        }
    }
    assert.ok(maxGrip < 0.00005);
    assert.ok(contactFrames >= 3, JSON.stringify({ closest, contactFrames }));
    sim.unitUid[mechanic] += 300;
    sim.summaryRevision++;
    assert.equal(fieldRepairPose(sim, mechanic, 0.5), null);
    layer.sync({ battlefieldSim: sim, isPaused: true, detailScale: 3, sampleSurfaceElev: height });
    assert.equal(layer._hands.props.get('spanner-3').mesh.count, 0);
    t.diagnostic(`grip gap ${(maxGrip * 1000).toFixed(3)} mm; nearest tool head ${(closest * 1000).toFixed(1)} mm from the hull plane`);
});
