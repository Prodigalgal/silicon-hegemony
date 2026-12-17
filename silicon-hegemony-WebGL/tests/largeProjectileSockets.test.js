import test from 'node:test';
import assert from 'node:assert/strict';
import { BoxGeometry, Matrix4, Vector3 } from 'three';
import { WORLD_SITE_KINDS as SITE } from '@silicon-hegemony/core/game/sovereignty/worldSiteCatalog.js';
import { ProjectilePool } from '@silicon-hegemony/core/game/battlefield/projectilePool.js';
import { toPixelModeledUnit } from '@silicon-hegemony/core/game/formations/pixelFormationRules.js';
import { createWorldEntity, indexWorldEntities } from '@silicon-hegemony/core/game/totalWarSandboxSchema.js';
import { SITE_ASSET_IDS, SITE_TURRET_ASSET_IDS } from '../src/assets/artAssetContracts.js';
import { ArtAssetRegistry } from '../src/assets/index.js';
import { WebglWorldSitesLayer } from '../src/map-webgl3d/webglWorldSitesLayer.js';
import { WebglSandboxConvoysLayer } from '../src/map-webgl3d/webglSandboxConvoysLayer.js';
import { WebglProjectilesLayer } from '../src/map-webgl3d/webglProjectilesLayer.js';
import { WebglUnitsLayer } from '../src/map-webgl3d/webglUnitsLayer.js';
import { resolveLargeSocket } from '../src/map-webgl3d/units/largeProjectileSockets.js';

function assertLocal(result, mesh, index, local) {
    assert.ok(result);
    const frame = new Matrix4();
    mesh.getMatrixAt(index, frame);
    mesh.updateWorldMatrix(true, false);
    frame.premultiply(mesh.matrixWorld);
    const p = new Vector3().copy(result).applyMatrix4(frame.invert());
    assert.ok(p.distanceTo(new Vector3(...local)) < 1e-6, `${p.toArray()} expected ${local}`);
}

test('sites use the current articulated instance and fixed silo opening under a transformed parent', t => {
    const layer = new WebglWorldSitesLayer();
    t.after(() => layer.dispose());
    const runtime = { worldSitesLayer: layer };
    const byId = {};
    for (const [i, kind] of [SITE.AA_MG_TURRET, SITE.AA_MG_TURRET, SITE.AIR_DEFENSE_SITE, SITE.MISSILE_SILO].entries()) {
        const id = 's' + i;
        byId[id] = { id, kind, planeX: 0.4 + 0.05 * i, planeY: 0.6, status: 'operational', hp: 100 };
    }
    layer.sync({ campaignMap: { regionsById: {} }, worldSites: { byId, revision: 1 }, sampleSurfaceElev: () => 0.5 });
    layer.group.position.set(7, -2, 1);
    layer.group.rotation.y = 0.36;
    const aim = { yaw: -1.21, pitch: 0.8, lastFireSec: 1 };
    const battlefieldSim = { simTimeSec: 1.04, _siteTurretAimById: new Map([['s1', aim], ['s3', { ...aim, targetKind: 'ballistic' }]]) };
    layer.animate({ battlefieldSim });
    const socket = (siteId, shot) => resolveLargeSocket(runtime, { siteId }, shot);
    const first = socket('s1', 2);
    assertLocal(first, layer._aaMgBarrelMesh, 1, [-0.09, -0.02, 0.52]);
    assertLocal(socket('s1', 3), layer._aaMgBarrelMesh, 1, [0.09, -0.02, 0.52]);
    assertLocal(socket('s2', 0), layer._samPodMesh, 0, [-0.075, 0.065, 0.415]);
    const opening = socket('s3', 0);
    assertLocal(opening, layer._assetBuckets.get(SITE_ASSET_IDS.MISSILE_SILO).naturalMesh, 0, [-0.06, 0.21, 0]);
    aim.yaw = 0.9;
    battlefieldSim.simTimeSec += 0.3;
    layer.animate({ battlefieldSim, dt: 0.05 });
    const moved = socket('s1', 2);
    assert.notDeepEqual(first, moved);
    assertLocal(moved, layer._aaMgBarrelMesh, 1, [-0.09, -0.02, 0.52]);
    assert.deepEqual(socket('s3', 1), opening);
    layer.animGroup.visible = false;
    assert.equal(socket('s1', 0), null);
    assert.equal(socket('missing', 0), null);
    layer.clear();
    assert.equal(socket('s3', 0), null);
});

test('replacing geometry never reuses the old model sockets', t => {
    const assetRegistry = new ArtAssetRegistry();
    const layer = new WebglWorldSitesLayer({ assetRegistry });
    const runtime = { worldSitesLayer: layer };
    const custom = { turret: new BoxGeometry(), barrel: new BoxGeometry() };
    t.after(() => {
        layer.dispose();
        assetRegistry.dispose();
        custom.turret.dispose();
        custom.barrel.dispose();
    });
    const site = { id: 'tower', kind: SITE.AA_MG_TURRET, planeX: 0.5, planeY: 0.4, status: 'operational', hp: 100 };
    layer.sync({ campaignMap: { regionsById: {} }, worldSites: { byId: { tower: site }, revision: 1 } });
    layer.animate();
    const socket = () => resolveLargeSocket(runtime, { siteId: 'tower' }, 0);
    assert.ok(socket());
    assetRegistry.registerRuntimeBundleOverride(SITE_TURRET_ASSET_IDS.AA_MG, custom);
    assert.equal(socket(), null);
    custom.barrel.userData.projectileSockets = [{ point: [0, 0, 0.5] }];
    assetRegistry.registerRuntimeBundleOverride(SITE_TURRET_ASSET_IDS.AA_MG, custom);
    assertLocal(socket(), layer._aaMgBarrelMesh, 0, [0, 0, 0.5]);
});

test('sortie sockets follow banking and compacted instance indices, including ID zero', t => {
    const layer = new WebglSandboxConvoysLayer();
    t.after(() => layer.dispose());
    const runtime = { sandboxConvoysLayer: layer };
    const a = { id: 0, x: 0.4, y: 0.64, z: 0.032, yaw: 0.8, roll: 0.43, pitch: -0.17, hp: 100 };
    const b = { ...a, id: 9, x: 0.3 };
    const sync = airSorties => layer.sync({ battlefieldSim: { airSorties }, sampleSurfaceElev: () => 1.2 });
    const socket = (sortieId, shot) => resolveLargeSocket(runtime, { sortieId }, shot);
    sync([b, a]);
    assertLocal(socket(0, 0), layer.droneTrimMesh, 1, [-0.26, -0.032, 0.09]);
    a.roll = -0.5;
    sync([a]);
    assertLocal(socket(0, 3), layer.droneTrimMesh, 0, [0.44, -0.03, 0.01]);
    assert.equal(socket(9, 0), null);
    sync([]);
    assert.equal(socket(0, 0), null);
});

test('a spawned model starts at the visible wing socket and does not follow a later turn', t => {
    const sandboxConvoysLayer = new WebglSandboxConvoysLayer();
    const projectilesLayer = new WebglProjectilesLayer();
    t.after(() => {
        sandboxConvoysLayer.dispose();
        projectilesLayer.dispose();
    });
    const runtime = { sandboxConvoysLayer, projectilesLayer };
    const sortie = { id: 0, x: 0.4, y: 0.46, z: 0.025, yaw: 1.1, pitch: 0.12, roll: 0.5, hp: 100 };
    const projectiles = new ProjectilePool({ maxProjectiles: 8, maxImpacts: 8 });
    const slot = projectiles.fireDroneOrdnance({
        sortieId: sortie.id, startX: sortie.x, startY: sortie.y, startZ: sortie.z, targetX: 0.5, targetY: 0.4,
    });
    const event = projectiles.launches[slot];
    const battlefieldSim = { airSorties: [sortie], projectiles };
    function render() {
        const options = { runtime, battlefieldSim, sampleSurfaceElev: () => 0.8 };
        sandboxConvoysLayer.sync(options);
        projectilesLayer.sync(options);
        const matrix = new Matrix4();
        projectilesLayer.tacticalBodyMesh.getMatrixAt(0, matrix);
        return new Vector3().setFromMatrixPosition(matrix);
    }
    const start = render();
    assert.ok(start.distanceTo(resolveLargeSocket(runtime, event, event.shotId)) < 1e-5);
    sortie.yaw += Math.PI;
    // Freeze the simulation at launch while the source changes pose.
    assert.deepEqual(render(), start);
    assert.ok(start.distanceTo(resolveLargeSocket(runtime, event, event.shotId)) > 0.01);
});

test('formation lookup uses the current rendered ship or aircraft, and skips hidden sources', t => {
    const layer = new WebglUnitsLayer();
    t.after(() => layer.dispose());
    const runtime = { unitsLayer: layer };
    const entities = ['destroyer', 'fighter_aircraft'].map(type => {
        const unit = toPixelModeledUnit(createWorldEntity({ id: type, type, territoryId: 'home', factionId: 'blue' }));
        unit.spatial = { planeX: 0.41, planeY: 0.51, yaw: 0.4 };
        return unit;
    });
    const sandbox = { entities: indexWorldEntities(entities), missions: { byId: {} } };
    const campaignMap = { regionsById: { home: { id: 'home', planeX: 0.22, planeY: 0.45 } } };
    layer.sync({ campaignMap, sandbox, onlySpecialized: true, humanFactionId: 'blue', sampleSurfaceElev: () => 0.6 });
    const socket = formationId => resolveLargeSocket(runtime, { formationId }, 1);
    assertLocal(socket('destroyer'), layer.buckets.destroyer.control, 0, [0, 0.225, 0.42 + 0.065 * 2.76]);
    assertLocal(socket('fighter_aircraft'), layer.buckets.fighter_aircraft.secondary, 0, [0.34, -0.04, 0.02]);
    layer.sync({ campaignMap, sandbox, enabled: false });
    assert.equal(socket('destroyer'), null);
    assert.equal(resolveLargeSocket(runtime, { unitIndex: 0 }, 1), null);
});
