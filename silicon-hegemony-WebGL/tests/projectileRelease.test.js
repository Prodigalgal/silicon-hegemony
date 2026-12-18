import test from 'node:test';
import assert from 'node:assert/strict';
import { BattlefieldSimulation } from '@silicon-hegemony/core/game/battlefield/battlefieldSim.js';
import { ATTACK_ANIM_KINDS as A, BATTLEFIELD_ROLES as R } from '@silicon-hegemony/core/game/battlefield/battlefieldCatalog.js';
import { ProjectilePool, PROJECTILE_KINDS as K } from '@silicon-hegemony/core/game/battlefield/projectilePool.js';
import { captureBattlefieldSnapshot, hydrateBattlefieldSnapshot } from '@silicon-hegemony/core/game/battlefield/simulation/battlefieldSnapshot.js';
import { WebglVoxelUnitsLayer } from '../src/map-webgl3d/webglVoxelUnitsLayer.js';
import { WebglProjectilesLayer } from '../src/map-webgl3d/webglProjectilesLayer.js';
import { WebglRibbonTrailsLayer } from '../src/map-webgl3d/webglRibbonTrailsLayer.js';
import { WebglVolumetricVfxLayer } from '../src/map-webgl3d/webglVolumetricVfxLayer.js';
import { resolveUnitSocket } from '../src/map-webgl3d/units/projectileSockets.js';
import { planeXToWorldX, planeYToWorldZ } from '../src/map-webgl3d/webglSandtableLayout.js';
import { WebglWorldSitesLayer } from '../src/map-webgl3d/webglWorldSitesLayer.js';
import { resolveLargeSocket } from '../src/map-webgl3d/units/largeProjectileSockets.js';
import { WORLD_SITE_KINDS as SITE } from '@silicon-hegemony/core/game/sovereignty/worldSiteCatalog.js';

const terrain = (x, y) => 0.4 + x * 0.12 + y * 0.23;
const check = (p, x, y, z) => assert.ok(Math.hypot(p.x - x, p.y - y, p.z - z) < 0.00001,
    JSON.stringify({ observed: [x, y, z], expected: p }));
const options = { factionIdx: 0, startX: 0.47, startY: 0.48, targetX: 0.51, targetY: 0.53, unitEra: 3 };
function setup(t) {
    const sim = new BattlefieldSimulation({ seed: 72, capacity: 64 });
    sim.registerFaction('gold');
    const layer = new WebglProjectilesLayer(), trails = new WebglRibbonTrailsLayer();
    const units = new WebglVoxelUnitsLayer(), effects = new WebglVolumetricVfxLayer();
    const runtime = { voxelUnitsLayer: units };
    const frame = () => {
        units.sync({ battlefieldSim: sim, sampleSurfaceElev: terrain });
        layer.sync({ battlefieldSim: sim, sampleSurfaceElev: terrain, runtime, volumetricVfx: effects });
        trails.syncAndStep({ battlefieldSim: sim, sampleSurfaceElev: terrain, projectilesLayer: layer, dt: 0.016 });
    };
    t.after(() => [units, layer, effects, trails, runtime.worldSitesLayer].forEach(x => x?.dispose()));
    return { sim, pool: sim.projectiles, layer, units, effects, runtime, frame, trails };
}

test('弹体、首段尾迹、闪光共用当前实例坐标，转向后已离手的弹体不随动', t => {
    const { sim, pool, layer, units, effects, frame, trails } = setup(t);
    const shots = [];
    for (const [role, eraIndex, action] of [
        [R.RIFLEMAN, 3, A.GUN_FIRE], [R.ARCHER, 0, A.BOW_DRAW], [R.MG_TROOPER, 1, A.CROSSBOW_RELEASE],
        [R.ROCKET_TROOPER, 0, A.JAVELIN_THROW], [R.ROCKET_TROOPER, 3, A.SHOULDER_LAUNCH],
        [R.ARTILLERY, 1, A.CATAPULT_THROW], [R.TANK, 3, A.GUN_FIRE], [R.SAM_VEHICLE, 3, A.GUN_FIRE],
    ]) {
        const u = sim.spawnUnit({ factionId: 'gold', role, eraIndex, x: options.startX, y: options.startY, exactPosition: true });
        sim.yaw[u] = sim.prevYaw[u] = 0.72;
        sim.turretYaw[u] = sim.prevTurretYaw[u] = 1.4;
        sim.aimElevation[u] = sim.prevAimElevation[u] = 0.35;
        sim.attackAnimKind[u] = action;
        sim.attackAnimPhase[u] = 0.75;
        const p = pool.fireForUnit({ ...options, role, unitEra: eraIndex, attackerIdx: u, attackerUid: sim.unitUid[u] });
        assert.ok(p >= 0, 'missing shot for ' + role);
        shots.push({ u, p });
    }
    frame();
    for (const shot of shots) {
        const { u, p } = shot;
        const origin = resolveUnitSocket(units, u, sim.unitUid[u], pool.projId[p]);
        assert.ok(origin, 'no model socket for ' + sim.role[u]);
        check(origin, layer._projWorldX[p], layer._projWorldY[p], layer._projWorldZ[p]);
        assert.equal(trails._histCount[p], 1);
        if (pool.kind[p] === K.TANK_AP) {
            assert.ok(effects.muzzleCones.some(c => Math.hypot(c.x - origin.x, c.y - origin.y, c.z - origin.z) < 1e-6));
        }
        shot.origin = origin;
        sim.x[u] = sim.prevX[u] = 0.44;
        sim.yaw[u] = sim.prevYaw[u] = -0.72;
    }
    assert.equal(effects.fireballs.length > 0, true);
    frame();
    for (const { p, origin } of shots) {
        check(origin, layer._projWorldX[p], layer._projWorldY[p], layer._projWorldZ[p]);
        pool.prevX[p] = pool.x[p] = pool.launches[p].endX;
        pool.prevY[p] = pool.y[p] = pool.launches[p].endY;
        pool.ageSec[p] = 1;
    }
    frame();
    for (const { p } of shots) {
        assert.ok(Math.abs(layer._projWorldX[p] - planeXToWorldX(pool.x[p])) < 1e-5);
        assert.ok(Math.abs(layer._projWorldZ[p] - planeYToWorldZ(pool.y[p])) < 1e-5);
    }
});

test('当帧建筑导弹和发射火核在同一开口，地面接触不混入发射特效', t => {
    const { pool, layer, runtime, frame, effects } = setup(t);
    const building = runtime.worldSitesLayer = new WebglWorldSitesLayer();
    const s = { id: 's', kind: SITE.MISSILE_SILO, planeX: options.startX, planeY: options.startY, status: 'operational', hp: 100 };
    building.sync({ campaignMap: { regionsById: {} }, worldSites: { byId: { s }, revision: 1 }, sampleSurfaceElev: terrain });
    const p = pool.fireSiloBallisticMissile({ ...options, siteId: 's', damage: 30 });
    frame();
    const origin = resolveLargeSocket(runtime, { siteId: 's' }, pool.projId[p]);
    check(origin, layer._projWorldX[p], layer._projWorldY[p], layer._projWorldZ[p]);
    const fire = effects.fireballs[0];
    check(origin, fire.x, fire.y, fire.z);
    assert.equal(layer.impactModels.activeCount, 0);
});

test('发射事件跟随单发编号，池槽复用、序列化恢复和旧快照不串位', () => {
    const sim = new BattlefieldSimulation({ seed: 7, capacity: 64 });
    const pool = sim.projectiles = new ProjectilePool({ maxProjectiles: 1, maxImpacts: 4 });
    pool.fireAntiAir({ ...options, siteId: 'first', kind: K.AA_MISSILE, targetZ: 0.03 });
    const first = pool.launches[0];
    pool.fireDroneOrdnance({ ...options, sortieId: 0, startZ: 0.02 });
    assert.notEqual(pool.launches[0], first);
    assert.equal(pool.impactLaunches[0], first);
    assert.equal(pool.impactLaunches[1], pool.launches[0]);
    const snap = JSON.parse(JSON.stringify(captureBattlefieldSnapshot(sim)));
    hydrateBattlefieldSnapshot(sim, snap);
    assert.equal(pool.launches[0].sortieId, 0);
    assert.equal(pool.impactLaunches[0].siteId, 'first');
    assert.equal(pool.launches[0], pool.impactLaunches[1]);
    delete snap.projectiles.launches;
    delete snap.projectiles.effects;
    hydrateBattlefieldSnapshot(sim, snap);
    assert.equal(pool.launches[0], null);
    assert.equal(pool.impactLaunches[0], null);
});
