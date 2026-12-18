import test from 'node:test';
import assert from 'node:assert/strict';
import { Group, Matrix4, Vector3, Mesh, MeshBasicMaterial, Raycaster, DoubleSide } from 'three';
import { WORLD_SITE_KINDS } from '@silicon-hegemony/core/game/sovereignty/worldSiteCatalog.js';
import { getResidentialDoor, getResidentialEntrance } from '@silicon-hegemony/core/game/sovereignty/residentialEntrances.js';
import { WORLD_UNITS_PER_METRE as M } from '@silicon-hegemony/core/game/physicalScale.js';
import { BattlefieldSimulation } from '@silicon-hegemony/core/game/battlefield/battlefieldSim.js';
import { BATTLEFIELD_ROLES as R, BATTLEFIELD_STEP_DT } from '@silicon-hegemony/core/game/battlefield/battlefieldCatalog.js';
import { WebglVoxelUnitsLayer } from '../../src/map-webgl3d/webglVoxelUnitsLayer.js';
import { animateResidentialDoors, disposeResidentialStoops, syncResidentialDoors } from '../../src/map-webgl3d/sites/webglResidentialDoors.js';
import { sampleHandPositions } from '../../src/map-webgl3d/units/unitCarriedCargo.js';
import { createResidentialModernBundle } from '../../src/map-webgl3d/models/civicSiteModels.js';
import { residentialFloorHeight } from '../../src/map-webgl3d/units/unitMechanicalPose.js';
import { SANDTABLE_DEPTH as H, SANDTABLE_WIDTH as W } from '../../src/map-webgl3d/webglSandtableLayout.js';
import { armReachForSlot } from '../../src/map-webgl3d/units/handInteractions.js';

test('the hand contacts the visible moving latch and releases on push, also for rotated and expanded homes', t => {
    const units = new WebglVoxelUnitsLayer();
    const sites = { animGroup: new Group(), _siteElevCache: new Map([['home', { placeElev: 0.68 }]]) };
    t.after(() => {
        units.dispose();
        disposeResidentialStoops(sites);
        sites._doorMesh.geometry.dispose();
        sites._doorMesh.material.dispose();
        sites._doorMesh.dispose();
    });
    const campaignMap = { seed: 'door-fixture', regionsById: {} };
    const actual = new Vector3(), target = new Vector3(), door = new Matrix4();
    let largest = 0;
    for (const era of [0, 1, 2, 3, 4]) for (const steps of [0, 1, 3]) for (const modelYaw of [0, 1.73, -2.56]) {
        const site = { id: 'home', kind: WORLD_SITE_KINDS.RESIDENTIAL_BLOCK, level: 1 + steps, modelExpansion: steps,
            planeX: 0.533, planeY: 0.47, modelYaw, status: 'operational' };
        syncResidentialDoors(sites, [site], campaignMap, () => era);
        const sim = new BattlefieldSimulation({ capacity: 16 });
        const entrance = getResidentialEntrance(site, campaignMap, era);
        const [x, y] = entrance.handle;
        const i = sim.spawnUnit({ factionId: 'blue', role: R.CIVILIAN, eraIndex: era, x, y, exactPosition: true });
        sim.yaw[i] = sim.prevYaw[i] = entrance.yaw + Math.PI;
        const visit = { siteId: 'home', entrance, phase: 'open', unitUid: sim.unitUid[i] };
        sim.residentialVisits.set(i, visit);
        sim.accumulatorSec = BATTLEFIELD_STEP_DT * 0.5;
        for (const progress of [0, 0.04, 0.08, 0.12, 0.16, 0.68, 1]) {
            visit.prevDoorOpen = Math.max(0, progress - 0.014);
            visit.doorOpen = 2 * progress - visit.prevDoorOpen;
            animateResidentialDoors(sites, sim);
            units.sync({ battlefieldSim: sim, residentialDoors: sites.residentialDoors, detailScale: 3, sampleSurfaceElev: () => 0.68 });
            const bucket = units.getUnitBucket(R.CIVILIAN, era);
            if (progress > 0.5) {
                assert.equal(armReachForSlot(bucket, 0), null);
                continue;
            }
            sites._doorMesh.getMatrixAt(0, door);
            target.set(0.866, 0.501, 1.43).applyMatrix4(door);
            assert.ok(sampleHandPositions(bucket, 0, units._limbTimeUniform.value, actual, new Vector3()));
            const error = actual.distanceTo(target) / M;
            largest = Math.max(largest, error);
            assert.ok(error < 0.018, JSON.stringify({ error, era, steps, modelYaw, progress, actual, target }));
        }
    }
    t.diagnostic(`225 grip samples, largest error ${largest * 1000} mm`);
});



test('door contact follows both handles and each stair sample matches the visible tread after rotation', t => {
    const units = new WebglVoxelUnitsLayer();
    const group = new Group();
    const sites = { animGroup: group, _siteElevCache: new Map([['home', { placeElev: 0.68 }]]) };
    t.after(() => {
        units.dispose();
        disposeResidentialStoops(sites);
        sites._doorMesh.geometry.dispose();
        sites._doorMesh.material.dispose();
        sites._doorMesh.dispose();
    });
    let largest = 0;
    for (const era of [0, 1, 2, 3, 4]) for (const modelYaw of [0, 1.73, -2.56]) {
        const site = { id: 'home', kind: WORLD_SITE_KINDS.RESIDENTIAL_BLOCK, level: 2, modelExpansion: 1,
            planeX: 0.53, planeY: 0.472, modelYaw, status: 'operational' };
        const slope = (px, py) => 0.68 + (px - site.planeX) * W * 0.06 - (py - site.planeY) * H * 0.036;
        syncResidentialDoors(sites, [site], {}, () => era, slope);
        const anchor = sites.residentialDoors.get('home');
        const entrance = getResidentialEntrance(site, {}, era);
        const step = new Matrix4(), top = new Vector3(), actual = new Vector3(), target = new Vector3();
        const visit = { siteId: 'home', entrance, phase: 'walkToDoor' };
        for (let j = 1; j < sites._residentialStoops.count; j++) {
            sites._residentialStoops.getMatrixAt(j, step);
            top.set(0, 0.5, 0).applyMatrix4(step);
            const px = top.x / W + 0.5, py = top.z / H + 0.5;
            const support = residentialFloorHeight(visit, px, py, slope(px, py), anchor, true);
            assert.ok(Math.abs(Math.max(top.y, slope(px, py)) - support) < 0.000002);
        }
        for (const inside of [false, true]) {
            const sim = new BattlefieldSimulation({ capacity: 12 });
            const [x, y] = inside ? entrance.innerLatch : entrance.handle;
            const i = sim.spawnUnit({ factionId: 'blue', role: R.CIVILIAN, eraIndex: era, x, y, exactPosition: true });
            sim.yaw[i] = sim.prevYaw[i] = entrance.yaw + (inside ? 0 : Math.PI);
            const visit = { siteId: 'home', entrance, phase: inside ? 'openToExit' : 'close', unitUid: sim.unitUid[i] };
            sim.residentialVisits.set(i, visit);
            for (const progress of [0.035, 0.085]) {
                visit.prevDoorOpen = visit.doorOpen = progress;
                animateResidentialDoors(sites, sim);
                units.sync({ battlefieldSim: sim, residentialDoors: sites.residentialDoors, detailScale: 3, sampleSurfaceElev: slope });
                const bucket = units.getUnitBucket(R.CIVILIAN, era);
                sites._doorMesh.getMatrixAt(0, step);
                target.set(0.866, 0.501, (inside ? -1 : 1) * 1.43).applyMatrix4(step);
                assert.ok(sampleHandPositions(bucket, 0, units._limbTimeUniform.value, actual, new Vector3()));
                const error = target.distanceTo(actual) / M;
                largest = Math.max(largest, error);
                assert.ok(error < 0.022, JSON.stringify({ era, modelYaw, inside, progress, error }));
            }
        }
    }
    t.diagnostic(`60 inner and return latch samples, largest error ${(largest * 100).toFixed(2)} cm`);
});



test('the modern canopy stays above the doorway, leaving real head clearance through the mesh', () => {
    const { natural, accent } = createResidentialModernBundle();
    const material = new MeshBasicMaterial({ side: DoubleSide });
    const models = [new Mesh(natural, material), new Mesh(accent, material)];
    const door = getResidentialDoor(3);
    const ray = new Raycaster(undefined, new Vector3(0, 0, -1), 0, 0.22);
    for (const x of [-0.30, 0, 0.30]) for (const y of [0.20, 0.52, 0.88, 0.98]) {
        ray.ray.origin.set(door.x + x * door.localWidth, door.floorY + y * door.localHeight, door.z + 0.14);
        assert.equal(ray.intersectObjects(models).length, 0, JSON.stringify({ x, y }));
    }
    material.dispose();
    natural.dispose();
    accent.dispose();
});
