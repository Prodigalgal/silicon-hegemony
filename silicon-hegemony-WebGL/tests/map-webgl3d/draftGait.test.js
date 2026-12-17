import test from 'node:test';
import assert from 'node:assert/strict';
import { Matrix4, Vector3 } from 'three';
import { METRES_PER_WORLD_UNIT } from '@silicon-hegemony/core/game/physicalScale.js';
import { BATTLEFIELD_STEP_DT as DT } from '@silicon-hegemony/core/game/battlefield/battlefieldCatalog.js';
import { getSurfaceConvoyBodyScale } from '@silicon-hegemony/core/game/battlefield/battlefieldVehicleBounds.js';
import { updateRoadVehicleMotion } from '@silicon-hegemony/core/game/battlefield/simulation/physicalMotion.js';
import { SANDTABLE_DEPTH, SANDTABLE_WIDTH } from '../../src/map-webgl3d/webglSandtableLayout.js';
import { getRoadDriveProfile, groundSpeedToPlane, integrateGroundDrive } from '@silicon-hegemony/core/game/battlefield/simulation/groundVehicleMotion.js';
import { ArtAssetRegistry } from '../../src/assets/index.js';
import { CONVOY_ASSET_IDS } from '../../src/assets/artAssetContracts.js';
import { WebglSandboxConvoysLayer } from '../../src/map-webgl3d/webglSandboxConvoysLayer.js';
import { ANIM_ACTION_MODES, LIMB_IDS as L, evaluateVoxelLimbTransform } from '../../src/assets/rigAssetCatalog.js';
import { cartDriver, harnessDetails } from '../../src/assets/vehicles/draftHarness.js';
import { DRAFT_HORSE } from '../../src/assets/rig/draftHorse.js';
import { ROAD_WHEELS, ROAD_LOADING } from '@silicon-hegemony/core/game/battlefield/logistics/roadLoadingLayout.js';
import { roadLoadingSurface } from '../../src/map-webgl3d/convoys/roadSupport.js';

const tau = Math.PI * 2;
function read(mesh, key, index = 0) {
    const { itemSize, array } = mesh.geometry.getAttribute(key);
    return array.subarray(index * itemSize, (index + 1) * itemSize);
}

function trackedSole(mesh, limb, side, end) {
    const meta = mesh.geometry.getAttribute('aLimbMeta');
    let bottom = Infinity, id = -1;
    for (let i = 0; i < meta.count; i++) {
        const y = read(mesh, 'position', i)[1];
        if (meta.getX(i) === limb && y < bottom) {
            bottom = y;
            id = i;
        }
    }
    assert.ok(id >= 0);
    const joint = read(mesh, 'aLimbJoint', id), tag = read(mesh, 'aLimbMeta', id);
    const pivot = read(mesh, 'aLimbPivot', id);
    const p = side == null ? read(mesh, 'position', id)
        : [joint[0] + side * DRAFT_HORSE.soleWidth / 2, joint[1] - DRAFT_HORSE.hoof,
            joint[2] + DRAFT_HORSE.soleZ + end * DRAFT_HORSE.soleLength / 2];
    assert.equal(joint[3], 2);
    const world = new Matrix4();
    return () => {
        const local = evaluateVoxelLimbTransform(p, pivot, tag, read(mesh, 'aAnimState'), 0,
            { joint, rig: read(mesh, 'aRigState'), controls: read(mesh, 'aRigControls'),
                draftContact: read(mesh, 'aDraftContact'), draftSole: read(mesh, 'aDraftSole') });
        mesh.getMatrixAt(0, world);
        return new Vector3(...local).applyMatrix4(world);
    };
}

test('walk and trot keep each loaded hoof planted on straight flat and inclined paths, including reverse', t => {
    const layer = new WebglSandboxConvoysLayer();
    t.after(() => layer.dispose());
    const c = { mode: 'road', id: 1, yaw: 0, eraIndex: 0, x: 0.5, prevX: 0.5, status: 'enroute' };
    const scale = getSurfaceConvoyBodyScale(c);
    const cfg = { battlefieldSim: { convoys: [c], accumulatorSec: DT }, enabled: true };
    const feet = [
        trackedSole(layer.cartHorseLegsAMesh, L.HORSE_FL), trackedSole(layer.cartHorseLegsAMesh, L.HORSE_BR),
        trackedSole(layer.cartHorseLegsBMesh, L.HORSE_FR), trackedSole(layer.cartHorseLegsBMesh, L.HORSE_BL),
    ];
    let contacts = 0, worst = 0;
    for (const grade of [0, 0.18, -0.18]) for (const speed of [0.32, 1, -0.32]) {
        cfg.sampleSurfaceElev = (_, y) => (y - 0.5) * SANDTABLE_DEPTH * grade;
        c.moveSpeedRatio = Math.abs(speed);
        c.wheelAngle = Math.sign(speed) * tau * 0.8;
        c.y = 0.5;
        const previous = [], lifts = [0, 0, 0, 0], stances = [0, 0, 0, 0];
        for (let frame = 0; frame <= 128; frame++) {
            c.prevY = c.y;
            c.y = 0.5 + Math.sign(speed) * frame * tau * 0.23 * scale / 128 / SANDTABLE_DEPTH;
            updateRoadVehicleMotion(c, DT);
            layer.sync(cfg);
            feet.forEach((readFoot, i) => {
                const p = readFoot();
                const gap = (p.y - p.z * grade) * METRES_PER_WORLD_UNIT;
                assert.ok(gap > -0.0001, `foot ${i} penetrated grade ${grade} by ${-gap}m`);
                if (gap > 0.05) lifts[i]++;
                if (gap < 0.000001 && previous[i]) {
                    worst = Math.max(worst, previous[i].distanceTo(p) * METRES_PER_WORLD_UNIT);
                    contacts++;
                    stances[i]++;
                }
                previous[i] = gap < 0.000001 ? p : null;
            });
        }
        assert.ok(lifts.every(n => n > 12) && stances.every(n => n > 48));
    }
    t.diagnostic(`${contacts} grounded steps, worst per-frame slip ${(worst * 1000).toFixed(4)} mm`);
    assert.ok(worst < 0.0001);
    c.moveSpeedRatio = 0;
    layer.sync(cfg);
    for (const a of layer._draftLegs) assert.deepEqual([...a.array.slice(0, 4)], [0, 0, 0, 0]);
});

test('curved stance holds each sole through left, right and reverse travel across a bank and yaw wrap', t => {
    const assetRegistry = new ArtAssetRegistry();
    const layer = new WebglSandboxConvoysLayer({ assetRegistry });
    t.after(() => { layer.dispose(); assetRegistry.dispose(); });
    const drive = getRoadDriveProfile(0);
    let contacts = 0, worst = 0, seam = false;
    for (const speed of [1.8, -0.8]) for (const steeringHint of [-0.21, 0.21]) {
        const c = { id: 10, mode: 'road', eraIndex: 0, x: 0.5, y: 0.5, yaw: Math.sign(steeringHint) * 3.1,
            moveSpeedRatio: speed > 0 ? 0.92 : 0.32, status: 'enroute' };
        const ground = (x, y) => 0.14 * (x - 0.5) * SANDTABLE_WIDTH + 0.09 * (y - 0.5) * SANDTABLE_DEPTH;
        const cfg = { battlefieldSim: { convoys: [c], accumulatorSec: DT }, enabled: true, sampleSurfaceElev: ground };
        const feet = [
            trackedSole(layer.cartHorseLegsAMesh, L.HORSE_FL), trackedSole(layer.cartHorseLegsAMesh, L.HORSE_BR),
            trackedSole(layer.cartHorseLegsBMesh, L.HORSE_FR), trackedSole(layer.cartHorseLegsBMesh, L.HORSE_BL),
        ];
        const previous = [], samples = [0, 0, 0, 0];
        for (let frame = 0; frame < 100; frame++) {
            c.prevYaw = c.yaw;
            c.prevX = c.x;
            c.prevY = c.y;
            const [vx, vy] = groundSpeedToPlane(speed, c.yaw);
            Object.assign(c, integrateGroundDrive({ x: c.x, y: c.y, yaw: c.yaw, speed, drive, vx, vy, dt: DT, steeringHint }));
            seam ||= Math.abs(c.prevYaw - c.yaw) > Math.PI;
            updateRoadVehicleMotion(c, DT);
            if (frame === 50) {
                const id = CONVOY_ASSET_IDS.WOODEN_CART;
                const bundle = assetRegistry.acquireGeometryBundle(id);
                assetRegistry.registerRuntimeBundleOverride(id, bundle);
                for (const geometry of Object.values(bundle)) geometry?.dispose?.();
            }
            layer.sync(cfg);
            feet.forEach((sample, i) => {
                const p = sample();
                const gap = (p.y - 0.14 * p.x - 0.09 * p.z) * METRES_PER_WORLD_UNIT;
                assert.ok(gap > -0.0001, `foot ${i} under road by ${-gap}m`);
                if (gap < 0.00001 && previous[i]) {
                    worst = Math.max(worst, p.distanceTo(previous[i]) * METRES_PER_WORLD_UNIT);
                    contacts++;
                    samples[i]++;
                }
                previous[i] = gap < 0.00001 ? p : null;
            });
        }
        assert.ok(samples.every(n => n >= 35));
    }
    t.diagnostic(`${contacts} planted turns, worst slip ${(worst * 1000).toFixed(4)} mm`);
    assert.ok(seam && worst < 0.0001);
});

test('independent hoof contacts and axle stay planted across a single-wheel hump and a diagonal rut', t => {
    const layer = new WebglSandboxConvoysLayer();
    t.after(() => layer.dispose());
    const c = { mode: 'road', id: 1, yaw: 0, eraIndex: 1, x: 0.5, prevX: 0.5, status: 'enroute',
        moveSpeedRatio: 0.32, cargoKind: 'grain' };
    const scale = getSurfaceConvoyBodyScale(c);
    const bump = (x, z) => 0.05 * z + 0.075 * Math.exp(-(((x - 0.37) / 0.21) ** 2 + (z / 0.28) ** 2))
        - 0.037 * Math.exp(-(((z - x * 0.8 - 0.95) / 0.20) ** 2));
    const ground = (x, z) => scale * bump(x / scale, z / scale);
    const sampleSurfaceElev = (x, y) => ground((x - 0.5) * SANDTABLE_WIDTH, (y - 0.5) * SANDTABLE_DEPTH);
    const config = { battlefieldSim: { convoys: [c], accumulatorSec: DT }, enabled: true, sampleSurfaceElev };
    const legs = [L.HORSE_FL, L.HORSE_BR, L.HORSE_FR, L.HORSE_BL].map((id, k) => {
        const mesh = k < 2 ? layer.cartHorseLegsAMesh : layer.cartHorseLegsBMesh;
        return [[0, 0], [-1, -1], [1, -1], [1, 1], [-1, 1]].map(([x, z]) => trackedSole(mesh, id, x, z));
    });
    const { halfTrack, axleZ } = ROAD_WHEELS.cart;
    const chassis = new Matrix4();
    const previous = [], grounded = [0, 0, 0, 0];
    let slip = 0, wheelGap = 0, penetration = 0, twist = 0;
    c.y = 0.5 - 0.8 * scale / SANDTABLE_DEPTH;
    for (let frame = 0; frame <= 240; frame++) {
        c.prevY = c.y;
        c.y = 0.5 + (-0.8 + frame * 0.006) * scale / SANDTABLE_DEPTH;
        updateRoadVehicleMotion(c, DT);
        layer.sync(config);
        layer.cartMesh.getMatrixAt(0, chassis);
        for (const side of [-1, 1]) {
            const p = new Vector3(side * halfTrack, 0, axleZ).applyMatrix4(chassis);
            wheelGap = Math.max(wheelGap, Math.abs(p.y - ground(p.x, p.z)) * METRES_PER_WORLD_UNIT);
        }
        for (const sole of layer._draftSoles) twist = Math.max(twist, ...sole.array.slice(0, 4).map(Math.abs));
        legs.forEach((samples, i) => {
            const points = samples.map(sample => sample());
            const gap = Math.min(...points.map(p => (p.y - ground(p.x, p.z)) * METRES_PER_WORLD_UNIT));
            penetration = Math.max(penetration, -gap);
            if (gap < 1e-6 && previous[i]) {
                grounded[i]++;
                slip = Math.max(slip, ...points.map((p, j) => p.distanceTo(previous[i][j]) * METRES_PER_WORLD_UNIT));
            }
            previous[i] = gap < 1e-6 ? points : null;
        });
    }
    t.diagnostic(JSON.stringify({ grounded, wheelGap, slip, penetration, twist }));
    assert.ok(grounded.every(n => n > 90) && twist > 0.1);
    assert.ok(wheelGap < 0.0001 && penetration < 0.0001 && slip < 0.0001);
    c.status = 'unloading';
    c.y = c.prevY = 0.5 - axleZ * scale / SANDTABLE_DEPTH;
    c.gateProgress = 1;
    layer.sync(config);
    layer.cartMesh.getMatrixAt(0, chassis);
    for (const leg of legs) {
        const gaps = leg.map(sample => { const p = sample(); return p.y - ground(p.x, p.z); });
        assert.ok(Math.abs(Math.min(...gaps)) < 1e-6);
    }
    const deck = roadLoadingSurface({ vehicle: [c.x, c.y], scale, accessYaw: 0, support: 'cart' }, sampleSurfaceElev, 0);
    const edge = new Vector3(0, ROAD_LOADING.cart.topY, -ROAD_LOADING.cart.rear).applyMatrix4(chassis);
    assert.ok(Math.abs(deck.y - edge.y) < 1e-6 && Math.abs(deck.x - edge.x) < 1e-6);
});

test('a crewed cart has no duplicate driver, moving hooves or reins before boarding', t => {
    const layer = new WebglSandboxConvoysLayer();
    t.after(() => layer.dispose());
    const c = { id: 15, mode: 'road', eraIndex: 0, status: 'enroute', x: 0.5, y: 0.5, yaw: 0, crewKey: 'transport:15' };
    const crew = { members: [{ phase: 'approach' }] };
    const sim = { convoys: [c], equipmentCrews: new Map([[c.crewKey, crew]]) };
    layer.sync({ battlefieldSim: sim, enabled: true });
    const state = read(layer.cartTrimMesh, 'aAnimState');
    assert.equal(state[1], 0);
    assert.equal(state[2], 1);
    for (const part of cartDriver()) {
        assert.deepEqual(evaluateVoxelLimbTransform([part.x, part.y, part.z], part.pivot ?? [0, 0, 0],
            [part.limb ?? 0, 1, 0, 0], state, 0, { joint: part.joint }), [0, 0, 0]);
    }
    crew.members[0].phase = 'seated';
    layer.sync({ battlefieldSim: sim, enabled: true });
    assert.equal(state[2], 0);
    assert.ok(state[1] > 0);
});

test('both reins stay connected to each hand and cheek strap while the head nods', () => {
    const driver = cartDriver(), tack = harnessDetails();
    for (const side of [-1, 1]) {
        const hand = driver.find(p => p.z === DRAFT_HORSE.reinStart && Math.sign(p.x) === side);
        const cheek = tack.find(p => p.z === DRAFT_HORSE.reinEnd && Math.sign(p.x) === side);
        const segments = driver.filter(p => p.limb === hand.limb && p.joint?.[3] === -2);
        assert.ok(segments.length >= 2);
        for (const [target, strap] of [[hand, segments[0]], [cheek, segments.at(-1)]]) {
            assert.ok(Math.abs(target.z - strap.z) <= strap.d / 2);
            const point = [target.x, target.y, target.z];
            for (let step = 0; step <= 48; step++) for (const speed of [0, 0.32, 1]) {
                const anim = [step * tau / 48, speed, 0, ANIM_ACTION_MODES.DRAW_CART];
                const position = p => evaluateVoxelLimbTransform(point, p.pivot, [p.limb, 1, 0, 0],
                    anim, step / 12, { joint: p.joint });
                assert.ok(new Vector3(...position(target)).distanceTo(new Vector3(...position(strap))) < 1e-6);
            }
        }
    }
});

test('resampling a road pose at a different render rate leaves hooves and both chassis fixed', t => {
    const layer = new WebglSandboxConvoysLayer();
    t.after(() => layer.dispose());
    const convoys = [0, 3].map(eraIndex => ({ eraIndex, id: eraIndex + 1, x: 0.5, y: 0.5,
        mode: 'road', status: 'enroute', yaw: 1.2, moveSpeedRatio: 1, wheelAngle: 1.4 }));
    const render = (renderDt, simulationSpeed) => {
        layer.sync({ battlefieldSim: { convoys }, sampleSurfaceElev: () => 0, renderDt, simulationSpeed });
        return [layer.cartMesh, layer.cartHorseLegsAMesh, layer.truckMesh].map(m =>
            [...m.instanceMatrix.array.slice(0, 16)]).concat(layer._draftLegs.map(a => [...a.array.slice(0, 4)]));
    };
    const before = render(1 / 30, 4);
    assert.deepEqual(render(1 / 120, 0.25), before);
    assert.equal(before[0][13], 0);
    assert.equal(before[2][13], 0);
});
