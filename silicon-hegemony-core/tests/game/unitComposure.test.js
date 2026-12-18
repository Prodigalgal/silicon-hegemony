import test from 'node:test';
import assert from 'node:assert/strict';
import { BattlefieldSimulation } from '../../src/game/battlefield/battlefieldSim.js';
import { BATTLEFIELD_ROLES as R, UNIT_ORDER_MODES as MODE } from '../../src/game/battlefield/battlefieldCatalog.js';
import { getEraRoleSpec } from '../../src/game/eraCatalog.js';
import { actionInterrupted, unitAccuracy, unitTension } from '../../src/game/battlefield/unitComposure.js';
import { stepRegularUnitAttack, stepUnitBlackboardDecay } from '../../src/game/battlefield/simulation/battlefieldTargeting.js';
import { captureBattlefieldSnapshot, hydrateBattlefieldSnapshot } from '../../src/game/battlefield/simulation/battlefieldSnapshot.js';

function world() {
    const sim = new BattlefieldSimulation({ capacity: 16, seed: 12 });
    for (const [role, eraIndex] of [[R.RIFLEMAN, 3], [R.ARCHER, 3], [R.ARCHER, 0], [R.MILITIA, 3], [R.CIVILIAN, 3],
        [R.WORKER, 3], [R.ZOMBIE, 3], [R.TANK, 3]]) {
        const i = sim.spawnUnit({ role, eraIndex, factionId: 'a', x: 0.5, y: 0.5, exactPosition: true });
        assert.ok(i >= 0);
        sim.traitFlags[i] = sim.veteranRank[i] = 0;
        sim.aliveIndices[sim.aliveListLen++] = i;
    }
    return sim;
}

test('远程准度随角色、时代、距离、状态和经验变化，满星精确射手也不必中', () => {
    const sim = world();
    const score = (i, distance) => unitAccuracy(sim, i, getEraRoleSpec(sim.role[i], sim.unitEra[i]), distance);
    assert.ok(score(0, 0.9) < score(0, 0.3));
    assert.ok(score(3) < score(0) && score(0) < score(2) && score(2) < score(1));
    for (const i of [0, 1, 2, 3]) {
        const ordinary = score(i);
        sim.veteranRank[i] = 3;
        const skilled = score(i);
        assert.ok(skilled > ordinary && score(i, 0) < 1);
        sim.tension[i] = 1;
        const nervous = score(i);
        assert.ok(nervous < skilled);
        sim.fatigue[i] = 1;
        assert.ok(score(i) < nervous);
        assert.equal(sim.getUnitDetailSnapshot(i).hitRatePct, Math.round(100 * score(i)));
    }
    assert.ok(score(1) > score(0));
});

test('同一组随机样本下，角色差异和紧张度实际传入远程判定', t => {
    const sim = world();
    const trials = 3000;
    function frequency(i, tension) {
        const spec = getEraRoleSpec(sim.role[i], 3);
        sim.tension[i] = tension;
        const hitRate = unitAccuracy(sim, i, spec);
        let accepted = 0;
        for (let k = 0; k < trials; k++) {
            const slot = sim.projectiles.fireForUnit({
                role: sim.role[i], unitEra: 3, factionIdx: 0, startX: 0.5, startY: 0.5,
                targetX: 0.5 + spec.range / 2, targetY: 0.5, hitRate, jitterSeed: k * 0.13,
            });
            assert.ok(slot >= 0);
            if (!sim.projectiles.isMissShot[slot]) accepted++;
            sim.projectiles._killProjectile(slot);
        }
        assert.ok(Math.abs(accepted / trials - hitRate) < 0.035);
        return accepted;
    }
    const calm = frequency(0, 0), anxious = frequency(0, 0.9);
    const specialist = frequency(1, 0), anxiousSpecialist = frequency(1, 0.9);
    assert.ok(anxious < calm && calm < specialist && anxiousSpecialist < specialist && anxiousSpecialist > anxious);
    t.diagnostic(JSON.stringify({ trials, calm, anxious, specialist, anxiousSpecialist }));
});

test('紧张在受压时积累，安全后逐步消退，平民、工人和有效乘员参与，感染体除外', () => {
    const sim = world();
    for (let tick = 0; tick < 32; tick++) {
        for (let i = 0; i <= 6; i++) sim.suppression[i] = 1;
        stepUnitBlackboardDecay(sim, 0.05);
    }
    for (let i = 0; i <= 5; i++) assert.ok(sim.tension[i] > 0.65 && sim.tension[i] <= 1);
    assert.equal(sim.tension[6], 0);
    const seat = { phase: 'seated', index: 1, uid: sim.unitUid[1] };
    sim.equipmentCrews.set(7, { members: [seat] });
    assert.equal(unitTension(sim, 7), sim.tension[1]);
    seat.uid++;
    assert.equal(unitTension(sim, 7), 0);
    sim.suppression.fill(0);
    stepUnitBlackboardDecay(sim, 0.05);
    assert.ok(sim.tension[4] > 0.5);
    for (let tick = 0; tick < 800; tick++) stepUnitBlackboardDecay(sim, 0.05);
    assert.equal(sim.tension[4], 0);
    assert.equal(sim.tension[0], 0);
});

test('高紧张操作失误只中断一次，不耗弹也不产生投射物，重试后显示实际判定值', () => {
    const sim = world();
    const spec = getEraRoleSpec(R.RIFLEMAN, 3);
    sim.x[1] += spec.range * 0.75;
    sim.yaw[0] = Math.PI / 2;
    const attempt = () => stepRegularUnitAttack(sim, 0, R.RIFLEMAN, 3, spec, 0, 0.5, 0.5, 0.05,
        MODE.HOLD, {}, false, { nearestHostile: 1, effRange: spec.range }, false);
    sim.ammo[0] = 10;
    sim.attackCooldown[0] = 0;
    let rolls = 0, launches = 0;
    sim._nextRand = () => { rolls++; return 0; };
    sim.projectiles.fireForUnit = options => {
        launches++;
        assert.equal(sim.getUnitDetailSnapshot(0).lastRangedChancePct, Math.round(options.hitRate * 100));
        assert.ok(options.hitRate < 0.2);
        return -1;
    };
    assert.equal(actionInterrupted(sim, 4), false);
    sim.tension[0] = 1;
    attempt();
    assert.equal(sim.getUnitDetailSnapshot(0).hesitating, true);
    for (let tick = 0; tick < 14; tick++) {
        stepUnitBlackboardDecay(sim, 0.05);
        attempt();
    }
    assert.equal(rolls, 1);
    assert.equal(launches, 0);
    assert.equal(sim.ammo[0], 10);
    stepUnitBlackboardDecay(sim, 0.15);
    attempt();
    assert.equal(rolls, 1);
    assert.equal(launches, 1);
    assert.equal(sim.ammo[0], 9);
    assert.equal(sim.getUnitDetailSnapshot(0).hesitating, false);
});

test('步兵面对后方目标时先转身，进正面角度才消耗弹药开火', () => {
    const sim = world();
    const spec = getEraRoleSpec(R.RIFLEMAN, 3);
    sim.yaw[0] = 0;
    sim.y[1] -= spec.range / 2;
    sim.ammo[0] = 10;
    const scan = { nearestHostile: 1, effRange: spec.range };
    const attack = () => stepRegularUnitAttack(sim, 0, R.RIFLEMAN, 3, spec, 0, 0.5, 0.5, 0.05,
        MODE.RETREAT, {}, false, scan, false);
    let launches = 0;
    sim.projectiles.fireForUnit = () => launches++;
    attack();
    assert.equal(scan.holdInfantryFacing, true);
    assert.equal(launches, 0);
    assert.equal(sim.ammo[0], 10);
    for (let tick = 0; tick < 8 && !launches; tick++) attack();
    assert.equal(launches, 1);
    assert.equal(sim.ammo[0], 9);
    assert.ok(Math.PI - Math.abs(sim.yaw[0]) <= Math.PI / 8);
});

test('读档保留紧张与重试，旧档缺少新增字段时从平静状态开始', () => {
    const sim = world();
    sim.tension[0] = 0.93;
    sim.actionRetry[0] = 3.52;
    sim.lastRangedChance[0] = 0.16;
    const saved = captureBattlefieldSnapshot(sim);
    const other = world();
    hydrateBattlefieldSnapshot(other, saved);
    for (const key of ['tension', 'actionRetry', 'lastRangedChance']) {
        assert.equal(other[key][0], sim[key][0]);
        delete saved.units[key];
    }
    delete saved.projectiles.buffers.impPitch;
    hydrateBattlefieldSnapshot(other, saved);
    assert.equal(other.tension[0], 0);
    assert.equal(other.actionRetry[0], 0);
    assert.equal(other.lastRangedChance[0], 0);
});
