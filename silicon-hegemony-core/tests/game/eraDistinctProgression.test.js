import test from 'node:test';
import assert from 'node:assert/strict';

import { BATTLEFIELD_ROLES } from '../../src/game/battlefield/battlefieldCatalog.js';
import { BattlefieldSimulation } from '../../src/game/battlefield/battlefieldSim.js';
import { getEraRoleSpec } from '../../src/game/eraCatalog.js';
import {
    IMPACT_KINDS,
    PROJECTILE_KINDS,
    WEAPON_STYLE_CODES,
    getWeaponProjectileBinding,
    resolveWeaponStyleCode,
} from '../../src/game/battlefield/projectilePool.js';

test('时代升级四维能力演进：每个时代升级后单位血量/火力/穿甲/作业效率全面演进且保留权威契约', () => {
    // 1. 步兵线（RIFLEMAN）：Era 0 长矛 -> Era 1 铁矛 -> Era 2 工业火枪（迈入远程热兵器）-> Era 3 突击步枪 -> Era 4 硅基脉冲枪
    const rifleSpecs = [0, 1, 2, 3, 4].map((era) => getEraRoleSpec(BATTLEFIELD_ROLES.RIFLEMAN, era));
    for (let i = 1; i < rifleSpecs.length; i += 1) {
        assert.ok(rifleSpecs[i].hp > rifleSpecs[i - 1].hp, `RIFLEMAN Era ${i} hp must exceed Era ${i - 1}`);
        assert.ok(
            rifleSpecs[i].damage >= rifleSpecs[i - 1].damage || rifleSpecs[i].range > rifleSpecs[i - 1].range * 2,
            `RIFLEMAN Era ${i} must upgrade firepower or transition melee->ranged`,
        );
    }
    assert.ok(rifleSpecs[2].range > rifleSpecs[1].range * 3, 'Era 2 Industrial Musket must transition from melee to ranged');
    assert.ok(rifleSpecs[3].damage > rifleSpecs[2].damage, 'Era 3 Modern Rifle must exceed Era 2 Musket damage');
    assert.ok(rifleSpecs[4].damage > rifleSpecs[3].damage, 'Era 4 Silicon Exo-Rifle must exceed Era 3 Modern Rifle damage');
    assert.equal(rifleSpecs[2].weaponKind, 'musket');
    assert.equal(rifleSpecs[3].weaponKind, 'rifle');
    assert.equal(rifleSpecs[4].weaponKind, 'energy_rifle');

    // 2. 机枪/弩手线（MG_TROOPER）：Era 1 重弩(crossbow, 仍映射到 PROJECTILE_KINDS.ARROW) -> Era 2 马克沁 -> Era 3 班用机枪 -> Era 4 高斯机枪
    const mgEra1 = getEraRoleSpec(BATTLEFIELD_ROLES.MG_TROOPER, 1);
    const mgEra2 = getEraRoleSpec(BATTLEFIELD_ROLES.MG_TROOPER, 2);
    const mgEra3 = getEraRoleSpec(BATTLEFIELD_ROLES.MG_TROOPER, 3);
    const mgEra4 = getEraRoleSpec(BATTLEFIELD_ROLES.MG_TROOPER, 4);
    assert.equal(mgEra1.weaponKind, 'crossbow');
    assert.equal(getWeaponProjectileBinding(mgEra1.weaponKind).projectileKind, PROJECTILE_KINDS.ARROW);
    const mgStyles = new Set([
        resolveWeaponStyleCode(mgEra1.weaponKind, 1, BATTLEFIELD_ROLES.MG_TROOPER),
        resolveWeaponStyleCode(mgEra2.weaponKind, 2, BATTLEFIELD_ROLES.MG_TROOPER),
        resolveWeaponStyleCode(mgEra3.weaponKind, 3, BATTLEFIELD_ROLES.MG_TROOPER),
        resolveWeaponStyleCode(mgEra4.weaponKind, 4, BATTLEFIELD_ROLES.MG_TROOPER),
    ]);
    assert.equal(mgStyles.size, 4, 'MG_TROOPER across Eras 1..4 must produce 4 distinct weapon visual styles');

    // 3. 工人与平民跨越 5 时代也获得生命值与建造/采集效率提升
    const workerSpecs = [0, 1, 2, 3, 4].map((era) => getEraRoleSpec(BATTLEFIELD_ROLES.WORKER, era));
    const civSpecs = [0, 1, 2, 3, 4].map((era) => getEraRoleSpec(BATTLEFIELD_ROLES.CIVILIAN, era));
    for (let i = 1; i <= 4; i += 1) {
        assert.ok(workerSpecs[i].hp > workerSpecs[i - 1].hp, `WORKER Era ${i} hp must increase`);
        assert.ok(workerSpecs[i].workSpeedMult > workerSpecs[i - 1].workSpeedMult, `WORKER Era ${i} workSpeedMult must increase`);
        assert.ok(civSpecs[i].hp > civSpecs[i - 1].hp, `CIVILIAN Era ${i} hp must increase`);
        assert.ok(civSpecs[i].harvestMult > civSpecs[i - 1].harvestMult, `CIVILIAN Era ${i} harvestMult must increase`);
    }
});

test('单位×时代专属武器样式（WEAPON_STYLE_CODES）在 ProjectilePool 全链路（陆战/防空/无人机/发射井）准确传递', () => {
    const sim = new BattlefieldSimulation({ capacity: 32, seed: 901 });
    const fIdx = sim.registerFaction('faction_1');

    const pCrossbow = sim.projectiles.fireForUnit({
        role: BATTLEFIELD_ROLES.MG_TROOPER,
        factionIdx: fIdx,
        startX: 0.4,
        startY: 0.4,
        targetX: 0.48,
        targetY: 0.4,
        unitEra: 1,
    });
    const pMusket = sim.projectiles.fireForUnit({
        role: BATTLEFIELD_ROLES.RIFLEMAN,
        factionIdx: fIdx,
        startX: 0.4,
        startY: 0.42,
        targetX: 0.48,
        targetY: 0.42,
        unitEra: 2,
    });
    const pRailgun = sim.projectiles.fireForUnit({
        role: BATTLEFIELD_ROLES.TANK,
        factionIdx: fIdx,
        startX: 0.4,
        startY: 0.44,
        targetX: 0.48,
        targetY: 0.44,
        unitEra: 4,
    });
    const pAaPulse = sim.projectiles.fireAntiAir({
        kind: PROJECTILE_KINDS.AA_MG,
        factionIdx: fIdx,
        startX: 0.4,
        startY: 0.46,
        targetX: 0.48,
        targetY: 0.46,
        isSilicon: true,
        sourceEra: 4,
        sourceRole: BATTLEFIELD_ROLES.AA_VEHICLE,
    });
    const pSilo = sim.projectiles.fireSiloBallisticMissile({
        factionIdx: fIdx,
        startX: 0.3,
        startY: 0.3,
        targetX: 0.6,
        targetY: 0.6,
        isSilicon: false,
    });

    assert.equal(sim.projectiles.weaponStyle[pCrossbow], WEAPON_STYLE_CODES.CROSSBOW_BOLT);
    assert.equal(sim.projectiles.sourceEra[pCrossbow], 1);
    assert.equal(sim.projectiles.weaponStyle[pMusket], WEAPON_STYLE_CODES.MUSKET_INDUSTRIAL);
    assert.equal(sim.projectiles.sourceEra[pMusket], 2);
    assert.equal(sim.projectiles.weaponStyle[pRailgun], WEAPON_STYLE_CODES.RAILGUN_HYPER_SLUG);
    assert.equal(sim.projectiles.sourceEra[pRailgun], 4);
    assert.equal(sim.projectiles.weaponStyle[pAaPulse], WEAPON_STYLE_CODES.PULSE_AA_BOLT);
    assert.equal(sim.projectiles.weaponStyle[pSilo], WEAPON_STYLE_CODES.SILO_BALLISTIC_MISSILE);

    // 验证枪口/发射冲击池同样携带对应的 impWeaponStyle，供渲染层播放时代专属黑火药硝烟/电磁电弧！
    const muzzleStyles = new Set();
    for (let m = 0; m < sim.projectiles.maxImpacts; m += 1) {
        if (!sim.projectiles.impAlive[m]) continue;
        if (sim.projectiles.impKind[m] === IMPACT_KINDS.MUZZLE || sim.projectiles.impKind[m] === IMPACT_KINDS.MISSILE_LAUNCH) {
            muzzleStyles.add(sim.projectiles.impWeaponStyle[m]);
        }
    }
    assert.ok(muzzleStyles.has(WEAPON_STYLE_CODES.MUSKET_INDUSTRIAL), 'Musket fire must emit MUSKET_INDUSTRIAL muzzle style');
    assert.ok(muzzleStyles.has(WEAPON_STYLE_CODES.RAILGUN_HYPER_SLUG), 'Railgun fire must emit RAILGUN_HYPER_SLUG muzzle style');
    assert.ok(muzzleStyles.has(WEAPON_STYLE_CODES.PULSE_AA_BOLT), 'Silicon AA fire must emit PULSE_AA_BOLT muzzle style');
    assert.ok(muzzleStyles.has(WEAPON_STYLE_CODES.SILO_BALLISTIC_MISSILE), 'Silo fire must emit SILO_BALLISTIC_MISSILE launch style');
});
