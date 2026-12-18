import test from 'node:test';
import assert from 'node:assert/strict';
import { Vector3 } from 'three';
import { BattlefieldSimulation } from '@silicon-hegemony/core/game/battlefield/battlefieldSim.js';
import { BATTLEFIELD_ROLES as R } from '@silicon-hegemony/core/game/battlefield/battlefieldCatalog.js';
import { WORLD_UNITS_PER_METRE as M } from '@silicon-hegemony/core/game/physicalScale.js';
import { stepUnitSupplySharing } from '@silicon-hegemony/core/game/battlefield/logistics/unitSupplySharing.js';
import { WebglVoxelUnitsLayer } from '../src/map-webgl3d/webglVoxelUnitsLayer.js';
import { sampleHandPositions } from '../src/map-webgl3d/units/unitCarriedCargo.js';

function setup(t, eraIndex) {
    const sim = new BattlefieldSimulation({ capacity: 128, seed: 23 });
    const layer = new WebglVoxelUnitsLayer();
    t.after(() => layer.dispose());
    const spawn = x => sim.spawnUnit({ role: eraIndex < 2 ? R.ARCHER : R.RIFLEMAN,
        factionId: 'blue', eraIndex, x, y: 0.5, exactPosition: true });
    const from = spawn(0.5), to = spawn(0.501);
    sim.prevYaw[from] = sim.yaw[from] = Math.PI * 0.5;
    sim.prevYaw[to] = sim.yaw[to] = -Math.PI * 0.5;
    sim.supplyShares = [{ from, to, fromUid: sim.unitUid[from], toUid: sim.unitUid[to],
        x0: sim.x[from], y0: sim.y[from], x1: sim.x[to], y1: sim.y[to], startedAt: 1, duration: 0.5, amount: 3 }];
    const sync = (progress, groundBounds) => {
        sim.simTimeSec = 1 + 0.5 * progress;
        layer.sync({ battlefieldSim: sim, groundBounds, sampleSurfaceElev: x => 0.23 + (x - 0.5) * 17 });
        return layer._parcels.mesh;
    };
    return { sim, layer, sync, from, to };
}

function center(mesh) {
    assert.equal(mesh.count, 1);
    return new Vector3().fromArray(mesh.instanceMatrix.array, 12);
}

function touchesHand(layer, index, point) {
    const bucket = layer._unitBuckets[index], slot = layer._unitSlots[index];
    const a = new Vector3(), b = new Vector3();
    assert.ok(Math.abs(bucket.rigControlsAttr.getY(slot)) >= 2);
    assert.ok(sampleHandPositions(bucket, slot, layer._limbTimeUniform.value, a, b));
    assert.ok(Math.min(point.distanceTo(a), point.distanceTo(b)) < 0.08 * M);
}

test('small parcel leaves the posed hand, clears the chord and is caught across five eras', t => {
    for (let era = 0; era <= 4; era++) {
        const { layer, sync, from, to } = setup(t, era);
        const low = center(sync(0.02));
        const a = center(sync(0.23));
        touchesHand(layer, from, a);
        assert.ok(a.y > low.y);
        const mid = center(sync(0.535));
        const b = center(sync(0.84));
        touchesHand(layer, to, b);
        assert.ok(mid.x > a.x && mid.x < b.x && mid.y > (a.y + b.y) / 2 + 0.1 * M);
        const lowered = center(sync(0.98));
        touchesHand(layer, to, lowered);
        assert.ok(lowered.y < b.y);
        assert.equal(sync(1).count, 0);
    }
});

test('a hidden endpoint, stale slot or cancelled delivery does not expose a parcel or a ghost pose', t => {
    const { layer, sim, sync, to, from } = setup(t, 1);
    assert.equal(sync(0.1).count, 1);
    assert.equal(sync(0.2, { minPx: 0.499, maxPx: 0.5005, minPy: 0.49, maxPy: 0.51 }).count, 0);
    const controls = layer._unitBuckets[from].rigControlsAttr;
    assert.ok(Math.abs(controls.getY(layer._unitSlots[from])) < 2);
    assert.equal(sync(0.3).count, 1);
    sim.embarkedFerryId[to] = 1;
    assert.equal(sync(0.4).count, 0);
    sim.embarkedFerryId[to] = -1;
    assert.equal(sync(0.5).count, 1);
    sim.unitUid[from]++;
    assert.equal(sync(0.6).count, 0);
    sim.supplyShares = [];
    assert.equal(sync(0.7).visible, false);
});

test('the simulated exchange drives the parcel until the inventory changes', t => {
    const { layer, sim, to, from } = setup(t, 1);
    sim.supplyShares = [];
    sim.ammo[to] = 0;
    const total = sim.ammo[from];
    const frame = () => {
        sim.stepCount++;
        sim.simTimeSec += 0.05;
        sim._rebuildSpatialHash();
        stepUnitSupplySharing(sim, {});
        layer.sync({ battlefieldSim: sim, sampleSurfaceElev: () => 0.2 });
        return layer._parcels.mesh;
    };
    assert.equal(frame().count, 1);
    const { amount } = sim.supplyShares[0];
    let seen = 1;
    for (let i = 0; i < 20 && sim.ammo[to] === 0; i++) {
        const mesh = frame();
        if (!sim.ammo[to]) {
            assert.equal(mesh.count, 1);
            seen++;
        } else assert.equal(mesh.count, 0);
    }
    assert.ok(seen >= 6);
    assert.equal(sim.ammo[to], amount);
    assert.equal(sim.ammo[from], total - amount);
});
