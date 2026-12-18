import assert from 'node:assert/strict';
import test from 'node:test';
import { RealtimeSimulationEngine } from '../../src/engine/RealtimeSimulationEngine.js';
import { createInitialGameState } from '../../src/game/utils.js';
import { ERA_IDS, getEraRoleSpec } from '../../src/game/eraCatalog.js';
import { WORLD_SITE_KINDS } from '../../src/game/sovereignty/worldSiteCatalog.js';
import { getSiteFootprint, getSiteFootprintWorkPoint } from '../../src/game/sovereignty/worldSiteGeometry.js';
import { metresToWorld } from '../../src/game/physicalScale.js';
import { ensureBattlefieldSimulation, disposeBattlefieldSimulation } from '../../src/game/battlefield/battlefieldRegistry.js';
import { BattlefieldSimulation } from '../../src/game/battlefield/battlefieldSim.js';
import { BATTLEFIELD_ROLES as ROLE } from '../../src/game/battlefield/battlefieldCatalog.js';
import { PROJECTILE_KINDS } from '../../src/game/battlefield/projectilePool.js';
import { captureBattlefieldSnapshot, hydrateBattlefieldSnapshot } from '../../src/game/battlefield/simulation/battlefieldSnapshot.js';
import {
    canUseFieldAidKit,
    getMedicalWound,
    LIMB_INJURY,
    medicalCarePhase,
    recordMedicalTrauma,
    resolveTraumaProfile,
    resolveTraumaSource,
    stepMedicalWounds,
    TRAUMA_HIT_ZONES,
    TRAUMA_SEVERITY,
    TRAUMA_SOURCES,
} from '../../src/game/battlefield/simulation/medicalWounds.js';
import { flushMedicalStateWrites } from '../../src/game/battlefield/simulation/medicalService.js';
import { resolveMeleeStrikeUnit } from '../../src/game/battlefield/simulation/battlefieldMeleeCombat.js';
import { applyHitDamage } from '../../src/game/battlefield/projectiles/projectileDamage.js';
import { applyWreckOccupantDamage } from '../../src/game/battlefield/simulation/vehicleOccupantSurvival.js';
import { VEHICLE_FAILURE } from '../../src/game/battlefield/simulation/vehicleDamageSeverity.js';
import { humanCareSnapshot } from '../../src/game/battlefield/simulation/humanCostLedger.js';

const STEP = 0.1;

function createTraumaSandbox(t, { seed = 202612, era = ERA_IDS.MODERN } = {}) {
    const engine = new RealtimeSimulationEngine();
    const state = engine.initializeState(createInitialGameState(
        [{ name: 'Blue', isHuman: true }, { name: 'Red', isHuman: false }],
        {
            startMode: 'PROCEDURAL_CAMPAIGN',
            mapSeed: 'TRAUMA-H1-SEED-01',
            archetype: 'continental',
            regionCount: 44,
            startingEra: era,
            frontierFounding: true,
            pixelSandbox: true,
        },
    ));
    const sim = ensureBattlefieldSimulation(state);
    sim.seed = seed;
    sim._lastStateRef = state;
    t.after(() => disposeBattlefieldSimulation(state.battlefieldSessionId));
    state.aiControls = { worldAutonomyEnabled: false, localFactionPlannerEnabled: false, llmStrategyEnabled: false };

    const city = Object.values(state.worldSites.byId).find(
        (site) => site.kind === WORLD_SITE_KINDS.CITY && site.ownerFactionId === 'faction_1',
    );
    const hospital = {
        id: 'h1-test-hospital',
        kind: WORLD_SITE_KINDS.HOSPITAL,
        ownerFactionId: 'faction_1',
        regionId: city.regionId,
        planeX: city.planeX + 0.032,
        planeY: city.planeY,
        level: 1,
        hp: 325,
        maxHp: 325,
        status: 'operational',
    };
    state.worldSites.byId[hospital.id] = hospital;
    const storage = state.totalWarSandbox.settlements.byId[`settlement:${city.regionId}`].storage;
    Object.assign(storage, { medicine: 30, food: 30, wood: 30 });
    const footprint = getSiteFootprint(hospital, { campaignMap: state.campaignMap, eraIndex: 3 });
    const point = getSiteFootprintWorkPoint(footprint, 0.28, metresToWorld(6));

    const f1 = sim.registerFaction('faction_1');
    const f2 = sim.registerFaction('faction_2');
    sim.warMask[f1] = 1 << f2;
    sim.warMask[f2] = 1 << f1;

    function spawn(role, { factionId = 'faction_1', eraIndex = 3, dx = 0, dy = 0 } = {}) {
        const idx = sim.spawnUnit({
            factionId,
            role,
            eraIndex,
            x: point[0] + dx,
            y: point[1] + dy,
            campaignMap: state.campaignMap,
            exactPosition: true,
            ignoreFactionLimit: true,
        });
        assert.ok(idx >= 0);
        sim.aliveIndices[sim.aliveListLen++] = idx;
        return idx;
    }

    return { engine, sim, state, point, hospital, storage, f1, f2, spawn };
}

test('H1: 统一伤源配置覆盖刀剑/穿刺/钝击/枪弹/弓矛/投石/炮弹爆炸/导弹/载具冲击，并区分轻伤与重伤缺肢', (t) => {
    const { sim, spawn } = createTraumaSandbox(t);
    const matrix = [
        { input: { weaponKind: 'melee_blade' }, expected: TRAUMA_SOURCES.MELEE_BLADE },
        { input: { weaponKind: 'melee_spear' }, expected: TRAUMA_SOURCES.MELEE_PIERCE },
        { input: { weaponKind: 'melee_club' }, expected: TRAUMA_SOURCES.MELEE_BLUNT },
        { input: { projectileKind: PROJECTILE_KINDS.RIFLE_TRACER }, expected: TRAUMA_SOURCES.BULLET },
        { input: { projectileKind: PROJECTILE_KINDS.ARROW }, expected: TRAUMA_SOURCES.ARROW_JAVELIN },
        { input: { weaponKind: 'sling' }, expected: TRAUMA_SOURCES.ARROW_JAVELIN },
        { input: { projectileKind: PROJECTILE_KINDS.JAVELIN }, expected: TRAUMA_SOURCES.ARROW_JAVELIN },
        { input: { projectileKind: PROJECTILE_KINDS.BOULDER }, expected: TRAUMA_SOURCES.BOULDER },
        { input: { projectileKind: PROJECTILE_KINDS.ARTILLERY_SHELL, explosive: true }, expected: TRAUMA_SOURCES.SHELL_EXPLOSION },
        { input: { projectileKind: PROJECTILE_KINDS.DRONE_MISSILE, isMissile: true, explosive: true }, expected: TRAUMA_SOURCES.MISSILE },
        { input: { source: TRAUMA_SOURCES.VEHICLE_SHOCK, cookOff: true }, expected: TRAUMA_SOURCES.VEHICLE_SHOCK },
    ];

    const bleedBySource = new Map();
    for (let i = 0; i < matrix.length; i += 1) {
        const { input, expected } = matrix[i];
        assert.equal(resolveTraumaSource(input), expected);
        const profile = resolveTraumaProfile(input);
        assert.equal(profile.source, expected);

        // 1. 轻伤对照：受伤流血但不触发缺肢
        const mildUnit = spawn(ROLE.RIFLEMAN, { dx: i * 0.0004 });
        const maxHp = sim.maxHp[mildUnit];
        const mildDmg = maxHp * 0.28;
        sim.hp[mildUnit] = maxHp - mildDmg;
        const mildWound = recordMedicalTrauma(sim, mildUnit, mildDmg, { ...input, hitZone: TRAUMA_HIT_ZONES.TORSO });
        assert.ok(mildWound, `${expected} 轻伤应生成伤情记录`);
        assert.equal(mildWound.source, expected);
        assert.equal(mildWound.severity, TRAUMA_SEVERITY.MINOR);
        assert.equal(mildWound.missingLimbs, 0);
        assert.ok(mildWound.bleedPerSec > 0);
        bleedBySource.set(expected, mildWound.bleedPerSec);

        // 2. 严重创伤/缺肢对照：高额伤势保留部位缺肢与更强失血
        const severeUnit = spawn(ROLE.RIFLEMAN, { dx: i * 0.0004, dy: 0.0008 });
        const severeDmg = maxHp * 0.82;
        sim.hp[severeUnit] = maxHp - severeDmg;
        const severeWound = recordMedicalTrauma(sim, severeUnit, severeDmg, { ...input, hitZone: TRAUMA_HIT_ZONES.LEFT_LEG });
        assert.ok(severeWound, `${expected} 重伤应生成伤情记录`);
        assert.equal(severeWound.source, expected);
        assert.equal(severeWound.severity, TRAUMA_SEVERITY.AMPUTATION);
        assert.equal(severeWound.missingLimbs & LIMB_INJURY.LEFT_LEG, LIMB_INJURY.LEFT_LEG);
        assert.ok(severeWound.bleedPerSec > mildWound.bleedPerSec);
    }

    // 不同伤源应具差异化失血曲线：刀剑高于钝器，炮弹/导弹高于普通枪弹
    assert.ok(bleedBySource.get(TRAUMA_SOURCES.MELEE_BLADE) > bleedBySource.get(TRAUMA_SOURCES.MELEE_BLUNT));
    assert.ok(bleedBySource.get(TRAUMA_SOURCES.SHELL_EXPLOSION) > bleedBySource.get(TRAUMA_SOURCES.BULLET));
    assert.ok(bleedBySource.get(TRAUMA_SOURCES.MISSILE) > bleedBySource.get(TRAUMA_SOURCES.SHELL_EXPLOSION));
});

test('H1: 近战、远程直击、爆炸溅射与载具冲击均经由同一伤情入口结算', (t) => {
    const { sim, f2, spawn } = createTraumaSandbox(t);

    // 1. 近战刀剑命中（古典百夫长 melee_blade -> 突击步兵）
    const bladeAttacker = spawn(ROLE.CAPTAIN, { factionId: 'faction_2', eraIndex: 1, dx: -0.0005 });
    const meleeVictim = spawn(ROLE.RIFLEMAN, { factionId: 'faction_1', eraIndex: 1, dx: 0 });
    sim.hp[meleeVictim] = sim.maxHp[meleeVictim] * 0.65;
    const bladeSpec = getEraRoleSpec(ROLE.CAPTAIN, 1);
    assert.equal(resolveMeleeStrikeUnit(sim, bladeAttacker, meleeVictim, bladeSpec, { forceHit: true }), true);
    const meleeWound = getMedicalWound(sim, meleeVictim);
    assert.ok(meleeWound, '近战刀剑命中后必须写入统一伤情');
    assert.equal(meleeWound.source, TRAUMA_SOURCES.MELEE_BLADE);
    assert.ok(meleeWound.bleedPerSec > 0);

    // 2. 远程直击（步枪弹 / 弓箭 / 导弹）经 applyHitDamage
    const rangedCases = [
        { kind: PROJECTILE_KINDS.RIFLE_TRACER, splash: 0, isMissile: 0, expected: TRAUMA_SOURCES.BULLET },
        { kind: PROJECTILE_KINDS.ARROW, splash: 0, isMissile: 0, expected: TRAUMA_SOURCES.ARROW_JAVELIN },
        { kind: PROJECTILE_KINDS.BOULDER, splash: 0.0064, isMissile: 0, expected: TRAUMA_SOURCES.BOULDER },
        { kind: PROJECTILE_KINDS.ARTILLERY_SHELL, splash: 0.0074, isMissile: 0, expected: TRAUMA_SOURCES.SHELL_EXPLOSION },
        { kind: PROJECTILE_KINDS.AT_ROCKET, splash: 0.0034, isMissile: 1, expected: TRAUMA_SOURCES.MISSILE },
    ];
    for (let i = 0; i < rangedCases.length; i += 1) {
        const tc = rangedCases[i];
        const target = spawn(ROLE.RIFLEMAN, { factionId: 'faction_1', eraIndex: 3, dx: 0.002 + i * 0.0005 });
        const maxHp = sim.maxHp[target];
        sim.hp[target] = maxHp * 0.72;
        const pSlot = sim.projectiles._spawnRaw({
            kind: tc.kind,
            factionIdx: f2,
            x: sim.x[target],
            y: sim.y[target],
            z: 0.001,
            vx: 0.02,
            vy: 0,
            vz: 0,
            damage: maxHp * 0.34,
            armorPiercing: 1.0,
            penetrationTier: 3,
            splashRadius: tc.splash,
            isMissile: tc.isMissile,
            maxLifeSec: 1.0,
        });
        applyHitDamage(sim.projectiles, pSlot, target, sim, 1.0, true);
        const wound = getMedicalWound(sim, target);
        assert.ok(wound, `projectile kind ${tc.kind} 应记录创伤`);
        assert.equal(wound.source, tc.expected);
        assert.ok(wound.bleedPerSec > 0);
    }

    // 3. 载具火情/殉爆冲击经 applyWreckOccupantDamage
    const crewUnit = spawn(ROLE.RIFLEMAN, { factionId: 'faction_1', eraIndex: 3, dx: 0.006 });
    const outcome = applyWreckOccupantDamage(
        sim,
        { index: crewUnit, uid: sim.unitUid[crewUnit], exposure: 1 },
        { x: sim.x[crewUnit], y: sim.y[crewUnit], yaw: 0, failure: VEHICLE_FAILURE.BURNING, canCookOff: true },
        0.34,
        { eject: true, cookOff: true },
    );
    assert.equal(outcome, 'wounded');
    const shockWound = getMedicalWound(sim, crewUnit);
    assert.ok(shockWound);
    assert.equal(shockWound.source, TRAUMA_SOURCES.VEHICLE_SHOCK);
    assert.ok(shockWound.bleedPerSec > 0);
});

test('H1: 同源重伤三对照——无人救助失血死亡、有敷料安全自救稳定、缺敷料/断双臂主动求援并获医护处置', (t) => {
    const { sim, state, spawn } = createTraumaSandbox(t);
    const bleedOutUnit = spawn(ROLE.RIFLEMAN, { dx: 0 });
    const selfAidUnit = spawn(ROLE.RIFLEMAN, { dx: 0.0012 });
    const helpUnit = spawn(ROLE.RIFLEMAN, { dx: 0.0024 });

    for (const u of [bleedOutUnit, selfAidUnit, helpUnit]) {
        const maxHp = sim.maxHp[u];
        sim.hp[u] = maxHp * 0.30;
        const wound = recordMedicalTrauma(sim, u, maxHp * 0.45, {
            projectileKind: PROJECTILE_KINDS.ARTILLERY_SHELL,
            explosive: true,
            hitZone: TRAUMA_HIT_ZONES.TORSO,
        });
        assert.ok(wound?.bleedPerSec > 0);
        wound.missingLimbs = 0;
    }

    // 对照 1：持续受压且无敷料、无医护 -> 失血致死
    const bleedWound = getMedicalWound(sim, bleedOutUnit);
    bleedWound.fieldKit = 0;
    sim.suppression[bleedOutUnit] = 0.85;
    sim.lastThreatAge[bleedOutUnit] = 0;
    const untreatedHp = sim.hp[bleedOutUnit];
    const untreatedSteps = Math.ceil(untreatedHp / bleedWound.bleedPerSec / STEP) + 2;

    // 对照 2：有敷料、脱离威胁 -> 自主包扎稳定
    sim.suppression[selfAidUnit] = 0;
    sim.lastThreatAge[selfAidUnit] = 10;

    // 对照 3：无敷料 -> 无法自救并主动发出求援
    const helpWound = getMedicalWound(sim, helpUnit);
    helpWound.fieldKit = 0;
    sim.suppression[helpUnit] = 0;
    sim.lastThreatAge[helpUnit] = 10;

    // 额外校验双臂缺失同样丧失自救能力
    assert.equal(canUseFieldAidKit({ fieldKit: 1, missingLimbs: LIMB_INJURY.LEFT_ARM | LIMB_INJURY.RIGHT_ARM }), false);

    let sawSelfAidPhase = false;
    let sawHelpRequest = false;
    for (let step = 0; step < untreatedSteps; step += 1) {
        sim.simTimeSec += STEP;
        stepMedicalWounds(sim, STEP);
        if (step === 0) {
            assert.equal(sim.alive[bleedOutUnit], 1);
            assert.ok(sim.hp[bleedOutUnit] < untreatedHp, '未处置时逐步失血');
        }
        if (medicalCarePhase(sim, selfAidUnit, getMedicalWound(sim, selfAidUnit)) === 'self_aid') {
            sawSelfAidPhase = true;
        }
        if (getMedicalWound(sim, helpUnit)?.aidRequest?.reason === 'bleeding') {
            sawHelpRequest = true;
        }
        // 在求援出现后提前为对照 3 保留生命以验证医护接手
        if (sawHelpRequest && sim.hp[helpUnit] < 25) sim.hp[helpUnit] = 45;
        if (!sim.alive[bleedOutUnit] && getMedicalWound(sim, selfAidUnit)?.stabilized && sawHelpRequest) break;
    }

    assert.equal(sim.alive[bleedOutUnit], 0, '对照 1 无救助时必须持续扣血直至死亡');
    assert.equal(getMedicalWound(sim, bleedOutUnit), null, '死亡后伤情记录必须清除');
    assert.equal(sawSelfAidPhase, true, '对照 2 应经历自主包扎阶段');
    assert.equal(sim.alive[selfAidUnit], 1);
    assert.equal(getMedicalWound(sim, selfAidUnit)?.stabilized, true);
    assert.equal(getMedicalWound(sim, selfAidUnit)?.bleedPerSec, 0);
    assert.equal(getMedicalWound(sim, selfAidUnit)?.fieldKit, 0);
    assert.equal(sawHelpRequest, true, '对照 3 缺敷料时必须主动求援');
    assert.equal(medicalCarePhase(sim, helpUnit, getMedicalWound(sim, helpUnit)), 'wait_for_aid');

    // 投入己方医护 -> 自动响应对照 3 的求援并止血收治
    const medic = spawn(ROLE.MEDIC, { dx: 0.0026, dy: 0.0002 });
    let medicAssigned = false;
    for (let step = 0; step < 260; step += 1) {
        sim._fixedStep(STEP, state);
        flushMedicalStateWrites(sim, state);
        if (sim.medicalResponders.get(medic)?.job?.patient === helpUnit) medicAssigned = true;
        if (getMedicalWound(sim, helpUnit)?.stabilized) break;
    }
    assert.equal(medicAssigned, true);
    assert.equal(getMedicalWound(sim, helpUnit)?.stabilized, true);
});

test('H1: 重复命中保留既有缺肢与最高严重度，已死亡单位幂等零重复创伤与零重复死亡记账', (t) => {
    const { sim, state, f2, spawn } = createTraumaSandbox(t);
    const soldier = spawn(ROLE.RIFLEMAN, { dx: 0.001 });
    const uid = sim.unitUid[soldier];
    const maxHp = sim.maxHp[soldier];

    // 第一次重击：左腿缺肢
    sim.hp[soldier] = maxHp * 0.30;
    const first = recordMedicalTrauma(sim, soldier, maxHp * 0.72, {
        weaponKind: 'melee_blade',
        hitZone: TRAUMA_HIT_ZONES.LEFT_LEG,
    });
    assert.ok(first);
    assert.equal(first.missingLimbs, LIMB_INJURY.LEFT_LEG);
    assert.equal(first.severity, TRAUMA_SEVERITY.AMPUTATION);
    const bleedAfterFirst = first.bleedPerSec;
    const injuredAfterFirst = humanCareSnapshot(sim, state, 'faction_1').soldiers.injured;
    assert.equal(injuredAfterFirst, 1);

    // 第二次较轻命中：不得清除旧缺肢、不得降低严重度、不得重复记 injured
    const second = recordMedicalTrauma(sim, soldier, maxHp * 0.22, {
        projectileKind: PROJECTILE_KINDS.RIFLE_TRACER,
        hitZone: TRAUMA_HIT_ZONES.TORSO,
    });
    assert.equal(second.uid, uid);
    assert.equal(second.missingLimbs & LIMB_INJURY.LEFT_LEG, LIMB_INJURY.LEFT_LEG);
    assert.equal(second.severity, TRAUMA_SEVERITY.AMPUTATION);
    assert.ok(second.bleedPerSec >= bleedAfterFirst);
    assert.equal(humanCareSnapshot(sim, state, 'faction_1').soldiers.injured, 1);

    // 第三次重击右臂：累加缺肢并经冷读档保留
    const third = recordMedicalTrauma(sim, soldier, maxHp * 0.72, {
        projectileKind: PROJECTILE_KINDS.ARTILLERY_SHELL,
        explosive: true,
        hitZone: TRAUMA_HIT_ZONES.RIGHT_ARM,
    });
    assert.equal(third.missingLimbs, LIMB_INJURY.LEFT_LEG | LIMB_INJURY.RIGHT_ARM);
    const restored = new BattlefieldSimulation({ capacity: sim.capacity });
    hydrateBattlefieldSnapshot(restored, JSON.parse(JSON.stringify(captureBattlefieldSnapshot(sim))));
    const restoredWound = getMedicalWound(restored, soldier);
    assert.equal(restoredWound.missingLimbs, LIMB_INJURY.LEFT_LEG | LIMB_INJURY.RIGHT_ARM);
    assert.equal(restoredWound.severity, TRAUMA_SEVERITY.AMPUTATION);

    // 分配攻击者后再释放伤员槽位，使下列调用一直指向同一名已死亡伤员。
    const attacker = spawn(ROLE.CAPTAIN, { factionId: 'faction_2', eraIndex: 1, dx: 0.0006 });
    assert.notEqual(attacker, soldier);
    sim.hp[soldier] = 0;
    sim.killUnit(soldier);
    assert.equal(sim.alive[soldier], 0);
    const deceasedAfterKill = humanCareSnapshot(sim, state, 'faction_1').soldiers.deceased;
    assert.equal(deceasedAfterKill, 1);
    const ragdollBefore = sim.ragdollEvents.at(-1);
    assert.equal(ragdollBefore?.missingLimbs, LIMB_INJURY.LEFT_LEG | LIMB_INJURY.RIGHT_ARM);

    sim.killUnit(soldier);
    assert.equal(recordMedicalTrauma(sim, soldier, maxHp * 0.60, true), null);
    assert.equal(resolveMeleeStrikeUnit(sim, attacker, soldier, getEraRoleSpec(ROLE.CAPTAIN, 1), { forceHit: true }), false);
    const pSlot = sim.projectiles._spawnRaw({
        kind: PROJECTILE_KINDS.RIFLE_TRACER,
        factionIdx: f2,
        x: sim.x[soldier],
        y: sim.y[soldier],
        z: 0.001,
        vx: 0.02,
        vy: 0,
        vz: 0,
        damage: 50,
        armorPiercing: 1,
        penetrationTier: 3,
        maxLifeSec: 1,
    });
    assert.equal(applyHitDamage(sim.projectiles, pSlot, soldier, sim, 1.0, true), false);
    sim.simTimeSec += STEP;
    stepMedicalWounds(sim, STEP);

    assert.equal(getMedicalWound(sim, soldier), null);
    assert.equal(humanCareSnapshot(sim, state, 'faction_1').soldiers.deceased, 1);
    assert.equal(humanCareSnapshot(sim, state, 'faction_1').soldiers.injured, 1);
});
