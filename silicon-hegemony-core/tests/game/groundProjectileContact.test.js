import assert from 'node:assert/strict';
import test from 'node:test';
import { BATTLEFIELD_ROLES } from '../../src/game/battlefield/battlefieldCatalog.js';
import { BattlefieldSimulation } from '../../src/game/battlefield/battlefieldSim.js';
import { IMPACT_MATERIALS, PROJECTILE_KINDS } from '../../src/game/battlefield/projectilePool.js';
import { ALTITUDE_WORLD_SCALE } from '../../src/game/battlefield/projectiles/shaftMotion.js';
import { getGroundUnitDimensions } from '../../src/game/battlefield/groundUnitDimensions.js';
import { SANDTABLE_WORLD_H, SANDTABLE_WORLD_W, WORLD_SITE_KINDS } from '../../src/game/sovereignty/worldSiteCatalog.js';

const STEP_SEC = 0.05;
const STARTING_HP = 120;

function createBattle() {
    const sim = new BattlefieldSimulation({ seed: 1771 });
    const attacker = sim.registerFaction('attacker');
    const defender = sim.registerFaction('defender');
    sim.warMask[attacker] = 1 << defender;
    return {
        sim,
        attacker,
        defender,
        state: { worldSites: { byId: {}, revision: 1 } },
    };
}

function spawnTracer(sim, attacker, fromX, fromY, toX, toY) {
    const projectile = sim.projectiles._spawnRaw({
        kind: PROJECTILE_KINDS.RIFLE_TRACER,
        factionIdx: attacker,
        x: fromX,
        y: fromY,
        z: 0.005,
        vx: (toX - fromX) / STEP_SEC,
        vy: (toY - fromY) / STEP_SEC,
        vz: 0,
        damage: 18,
        armorPiercing: 1,
        maxLifeSec: 1,
    });
    assert.ok(projectile >= 0);
    return projectile;
}

test('快速直射弹段扫过地面单位的实体尺度，擦过圆形占地外缘时继续飞行', () => {
    const units = [
        { role: BATTLEFIELD_ROLES.RIFLEMAN, eraIndex: 0, alongX: true },
        { role: BATTLEFIELD_ROLES.TANK, eraIndex: 3, alongX: false },
        { role: BATTLEFIELD_ROLES.ARTILLERY, eraIndex: 4, alongX: true },
    ];
    for (const { role, eraIndex, alongX } of units) {
        const { sim, attacker, state } = createBattle();
        const unit = sim.spawnUnit({ factionId: 'defender', role, x: 0.5, y: 0.5, eraIndex });
        assert.ok(unit >= 0);
        sim._rebuildSpatialHash();
        const originalHp = sim.hp[unit];
        const radius = getGroundUnitDimensions(role, eraIndex).radius;
        const rayAt = (distance) => {
            if (alongX) {
                const y = 0.5 + distance / SANDTABLE_WORLD_H;
                return spawnTracer(sim, attacker, 0.49, y, 0.51, y);
            }
            const x = 0.5 + distance / SANDTABLE_WORLD_W;
            return spawnTracer(sim, attacker, x, 0.49, x, 0.51);
        };

        const outside = rayAt(radius * 1.06);
        sim.projectiles.step(STEP_SEC, sim, state);
        assert.equal(sim.hp[unit], originalHp, `role=${role} 外侧擦过不应扣血`);
        assert.equal(sim.projectiles.alive[outside], 1);

        const inside = rayAt(radius * 0.94);
        sim.projectiles.step(STEP_SEC, sim, state);
        assert.ok(sim.hp[unit] < originalHp, `role=${role} 单拍穿过轮廓仍命中`);
        assert.equal(sim.projectiles.alive[inside], 0);
        assert.equal(sim.projectiles.impMaterial[0], role === BATTLEFIELD_ROLES.RIFLEMAN ? IMPACT_MATERIALS.FLESH : IMPACT_MATERIALS.METAL);
        assert.ok(sim.projectiles.impZ[0] * ALTITUDE_WORLD_SCALE <= getGroundUnitDimensions(role, eraIndex).height);
    }
});

test('同一步横跨步兵、卡车和建筑时，命中离弹段起点最近的实体', () => {
    for (const order of [['site', 'convoy', 'unit'], ['convoy', 'unit', 'site'], ['unit', 'site', 'convoy']]) {
        const { sim, attacker, defender, state } = createBattle();
        const xOf = (type) => 0.5 + (order.indexOf(type) - 1) / SANDTABLE_WORLD_W;
        const unit = sim.spawnUnit({ factionId: 'defender', x: xOf('unit'), y: 0.5, eraIndex: 3 });
        assert.ok(unit >= 0);
        const unitHp = sim.hp[unit];
        const convoy = {
            id: 'truck', factionId: 'defender', factionIdx: defender, mode: 'road', status: 'en_route',
            x: xOf('convoy'), y: 0.5, yaw: Math.PI / 2, cargoScale: 1, hp: STARTING_HP, maxHp: STARTING_HP,
        };
        const site = {
            id: 'fort', kind: WORLD_SITE_KINDS.FORTIFICATION, ownerFactionId: 'defender', status: 'operational',
            planeX: xOf('site'), planeY: 0.5, hp: STARTING_HP, maxHp: STARTING_HP,
        };
        sim.convoys.push(convoy);
        state.worldSites.byId.fort = site;
        sim._rebuildSpatialHash();
        sim._syncSiteSpatialCache(state);

        const projectile = spawnTracer(sim, attacker, 0.486, 0.5, 0.514, 0.5);
        sim.projectiles.step(STEP_SEC, sim, state);
        assert.equal(sim.projectiles.alive[projectile], 0);
        assert.deepEqual(
            { unit: sim.hp[unit] < unitHp, convoy: convoy.hp < STARTING_HP, site: site.hp < STARTING_HP },
            { unit: order[0] === 'unit', convoy: order[0] === 'convoy', site: order[0] === 'site' },
            order.join(' → '),
        );
        assert.ok(sim.projectiles.x[projectile] < xOf(order[0]));
        const material = { site: IMPACT_MATERIALS.STONE, convoy: IMPACT_MATERIALS.METAL, unit: IMPACT_MATERIALS.FLESH };
        assert.equal(sim.projectiles.impMaterial[0], material[order[0]]);
        assert.ok(Math.sin(sim.projectiles.impNormalYaw[0]) < 0, '波及碎屑所用的外法线应指向入射侧');
    }
});
