import test from 'node:test';
import assert from 'node:assert/strict';

import { createInitialGameState } from '../../src/game/utils.js';
import { RealtimeSimulationEngine } from '../../src/engine/RealtimeSimulationEngine.js';
import {
    ERA_IDS,
    computeEraArmorDamageMultiplier,
    getAllowedConvoyModesForEra,
    getEraRoleSpec,
    getEraSiteLabel,
    getEraStrategicPlans,
    isRoleUnlockedForEra,
    isSiteKindUnlockedForEra,
} from '../../src/game/eraCatalog.js';
import {
    advanceFactionToEra,
    ensureFactionEraPlans,
    evaluateFactionEraMilestones,
    stepAutonomousEraProgression,
} from '../../src/game/eraProgressionSystem.js';
import { WORLD_SITE_KINDS } from '../../src/game/sovereignty/worldSiteCatalog.js';
import { constructWorldSiteAtPoint } from '../../src/game/sovereignty/worldSites.js';
import { ensureBattlefieldSimulation } from '../../src/game/battlefield/battlefieldRegistry.js';
import { BATTLEFIELD_ROLES } from '../../src/game/battlefield/battlefieldCatalog.js';
import { IMPACT_KINDS, PROJECTILE_KINDS } from '../../src/game/battlefield/projectilePool.js';
import { dispatchSandboxSupplyConvoy } from '../../src/game/battlefield/sandboxLogistics.js';
import { assessFactionStrategicSituation } from '../../src/game/battlefield/sandboxStrategicAi.js';
import { escalateHostilitiesToWar } from '../../src/game/diplomacySystem.js';
import { ERA_ADVANCE_PLAN_COUNT } from '../../src/game/eraResearchCatalog.js';

function createPrimitiveSandboxState(seed = 'ERA-PROG-01') {
    const engine = new RealtimeSimulationEngine();
    const raw = createInitialGameState(
        [
            { name: '炎黄部落', isHuman: true },
            { name: '黑铁部族', isHuman: false },
        ],
        {
            startMode: 'PROCEDURAL_CAMPAIGN',
            mapSeed: seed,
            archetype: 'continental',
            regionCount: 44,
            frontierFounding: true,
            pixelSandbox: true,
            startingEra: ERA_IDS.PRIMITIVE,
        },
    );
    const state = engine.initializeState(raw);
    const sim = ensureBattlefieldSimulation(state);
    return { engine, state, sim };
}

test('Era Catalog: 5 时代建筑/兵种/物流解锁表与本地化名称严格分层', () => {
    // Era 0: 原始建筑、原始沿海独木舟渡口与冷兵器，严禁现代兵工厂/空军基地/导弹井
    assert.equal(isSiteKindUnlockedForEra(WORLD_SITE_KINDS.RESIDENTIAL_BLOCK, 0), true);
    assert.equal(isSiteKindUnlockedForEra(WORLD_SITE_KINDS.FARMSTEAD, 0), true);
    assert.equal(isSiteKindUnlockedForEra(WORLD_SITE_KINDS.FORTIFICATION, 0), true);
    assert.equal(isSiteKindUnlockedForEra(WORLD_SITE_KINDS.NAVAL_BASE, 0), true);
    assert.equal(getEraSiteLabel(WORLD_SITE_KINDS.NAVAL_BASE, 0, 'zh'), '独木舟渡口');
    assert.equal(isSiteKindUnlockedForEra(WORLD_SITE_KINDS.BARRACKS, 0), false);
    assert.equal(isSiteKindUnlockedForEra(WORLD_SITE_KINDS.MILITARY_FACTORY, 0), false);
    assert.equal(isSiteKindUnlockedForEra(WORLD_SITE_KINDS.AIRBASE, 0), false);
    assert.equal(isSiteKindUnlockedForEra(WORLD_SITE_KINDS.MISSILE_SILO, 0), false);

    // Era 1: 解锁兵营、码头升级、弓弩手、重装铁骑、投石机
    assert.equal(isSiteKindUnlockedForEra(WORLD_SITE_KINDS.BARRACKS, 1), true);
    assert.equal(isSiteKindUnlockedForEra(WORLD_SITE_KINDS.NAVAL_BASE, 1), true);
    assert.equal(isRoleUnlockedForEra(BATTLEFIELD_ROLES.MG_TROOPER, 0), false);
    assert.equal(isRoleUnlockedForEra(BATTLEFIELD_ROLES.MG_TROOPER, 1), true);
    assert.equal(isRoleUnlockedForEra(BATTLEFIELD_ROLES.TANK, 1), true);
    assert.equal(isRoleUnlockedForEra(BATTLEFIELD_ROLES.ARTILLERY, 1), true);
    // 防空机枪车于 Era 2 解锁，防空导弹车（SAM_VEHICLE）严格于 Era 3 解锁
    assert.equal(isRoleUnlockedForEra(BATTLEFIELD_ROLES.AA_VEHICLE, 1), false);
    assert.equal(isRoleUnlockedForEra(BATTLEFIELD_ROLES.AA_VEHICLE, 2), true);
    assert.equal(isRoleUnlockedForEra(BATTLEFIELD_ROLES.SAM_VEHICLE, 2), false);
    assert.equal(isRoleUnlockedForEra(BATTLEFIELD_ROLES.SAM_VEHICLE, 3), true);

    // Era 2 / 3 / 4 建筑与四栖物流解锁阶梯（sea 轮渡全时代可用，严格以已完工码头为前置）
    assert.equal(isSiteKindUnlockedForEra(WORLD_SITE_KINDS.MILITARY_FACTORY, 2), true);
    assert.equal(isSiteKindUnlockedForEra(WORLD_SITE_KINDS.AIRBASE, 2), false);
    assert.equal(isSiteKindUnlockedForEra(WORLD_SITE_KINDS.AIRBASE, 3), true);
    assert.equal(isSiteKindUnlockedForEra(WORLD_SITE_KINDS.SERVER_NODE, 3), false);
    assert.equal(isSiteKindUnlockedForEra(WORLD_SITE_KINDS.SERVER_NODE, 4), true);

    assert.deepEqual([...getAllowedConvoyModesForEra(0)], ['road', 'sea']);
    assert.deepEqual([...getAllowedConvoyModesForEra(2)], ['road', 'rail', 'sea']);
    assert.deepEqual([...getAllowedConvoyModesForEra(3)], ['road', 'rail', 'air', 'sea']);

    assert.equal(getEraSiteLabel(WORLD_SITE_KINDS.RESIDENTIAL_BLOCK, 0, 'zh'), '草棚聚落');
    assert.equal(getEraSiteLabel(WORLD_SITE_KINDS.FORTIFICATION, 0, 'zh'), '木栅哨塔');
    assert.equal(getEraSiteLabel(WORLD_SITE_KINDS.CITY, 4, 'zh'), '硅基光城');
});

test('原始时代开局：零现代工厂与坦克，建筑建造与空运物流严格受时代锁定', () => {
    const { state, sim } = createPrimitiveSandboxState('ERA-PRIM-START');
    assert.equal(state.factions.faction_1.era.index, 0);
    assert.equal(state.factions.faction_1.era.id, ERA_IDS.PRIMITIVE);
    assert.equal(state.factions.faction_2.era.index, 0);

    // 开局初始编制：仅有长矛武士、斥候、工人、族人、乡勇，绝无坦克/火炮/防空/弓弩
    const snap = sim.buildSummarySnapshot();
    const f1 = snap.factionTotals.faction_1;
    assert.ok(f1.rifleman > 0);
    assert.equal(f1.tank, 0);
    assert.equal(f1.artillery, 0);
    assert.equal(f1.aa_vehicle, 0);
    assert.equal(f1.mg_trooper, 0);

    // 开局建筑：绝不含现代兵工厂/补给仓/空军基地
    const f1Sites = Object.values(state.worldSites.byId).filter((s) => s.ownerFactionId === 'faction_1');
    assert.equal(f1Sites.some((s) => s.kind === WORLD_SITE_KINDS.MILITARY_FACTORY), false);
    assert.equal(f1Sites.some((s) => s.kind === WORLD_SITE_KINDS.SUPPLY_DEPOT), false);
    assert.equal(f1Sites.some((s) => s.kind === WORLD_SITE_KINDS.AIRBASE), false);

    // 尝试在 Era 0 建造军工厂被拦截并给出明确时代解锁提示
    const cap = f1Sites.find((s) => s.kind === WORLD_SITE_KINDS.CITY);
    state.factions.faction_1.money = 2000;
    const lockedBuild = constructWorldSiteAtPoint(state, {
        factionId: 'faction_1',
        kind: WORLD_SITE_KINDS.MILITARY_FACTORY,
        planeX: cap.planeX + 0.015,
        planeY: cap.planeY,
    });
    assert.equal(lockedBuild.ok, false);
    assert.match(lockedBuild.error, /蒸汽工业/);

    // 尝试在 Era 0 派遣空运运输机被拦截；先建造 1 辆木车后陆路木车允许通行并记录 eraIndex = 0
    const airRes = dispatchSandboxSupplyConvoy(sim, state, 'faction_1', {
        targetX: cap.planeX + 0.01,
        targetY: cap.planeY + 0.01,
        mode: 'air',
    });
    assert.equal(airRes.ok, false);
    assert.match(airRes.error, /现代机械化/);

    // 未建车马驿站（MOTOR_POOL）时严禁造车；先建造原始车马驿站再造 1 辆木车，陆路木车允许通行并记录 eraIndex = 0
    assert.equal(
        sim.buildTransportVehicle(state, 'faction_1', 'road', { count: 1, immediate: true, chargeCost: false }).ok,
        false,
        '未建停车场/车马驿站时绝不应允许造陆路货车',
    );
    state.worldSites.byId['site:era0_motor_pool'] = {
        id: 'site:era0_motor_pool',
        kind: WORLD_SITE_KINDS.MOTOR_POOL,
        name: '部落车马驿站',
        enName: 'Tribal Cart Yard',
        planeX: cap.planeX + 0.008,
        planeY: cap.planeY,
        ownerFactionId: 'faction_1',
        level: 1,
        status: 'operational',
        hp: 260,
        maxHp: 260,
    };
    const buildCartRes = sim.buildTransportVehicle(state, 'faction_1', 'road', { count: 1, immediate: true, chargeCost: false });
    assert.equal(buildCartRes.ok, true);
    const roadRes = dispatchSandboxSupplyConvoy(sim, state, 'faction_1', {
        targetX: cap.planeX + 0.01,
        targetY: cap.planeY + 0.01,
        mode: 'road',
    });
    assert.equal(roadRes.ok, true, `有车马驿站与木车时应允许陆路发车，实际=${roadRes.error}`);
    assert.equal(roadRes.convoy.eraIndex, 0);
    assert.equal(roadRes.convoy.mode, 'road');

    // AI 战略瓶颈在 Era 0 只推荐原始时代已解锁建筑
    const sit = assessFactionStrategicSituation(state, 'faction_2', snap, sim);
    assert.ok(sit.bottlenecks.length > 0);
    for (const b of sit.bottlenecks) {
        assert.equal(isSiteKindUnlockedForEra(b.kind, 0), true, `Era 0 AI should not plan locked site ${b.kind}`);
    }
});

test('各势力独立全自动自然演进：A 势力达标自动晋升古典时代且爆发金环，B 势力仍停留在原始时代', () => {
    const { state, sim } = createPrimitiveSandboxState('ERA-AUTO-IND');
    const f1Cap = Object.values(state.worldSites.byId).find((s) => s.ownerFactionId === 'faction_1' && s.kind === WORLD_SITE_KINDS.CITY);
    assert.ok(f1Cap);

    // 1. 验证文明进阶节奏已拉长 >= 300%：旧门槛 80 秒 / GDP 520 绝不足以提前晋升！
    state.simulationTimeMs = 80_000;
    state.factions.faction_1.money = 2400;
    sim.societyStats.faction_1 = {
        ...(sim.societyStats.faction_1 || {}),
        gdpGenerated: 520,
        workerDeliveries: 10,
        sitesBuilt: 3,
        farmlandsReclaimed: 3,
    };
    for (let u = 0; u < 14; u += 1) {
        sim.spawnUnit({
            factionId: 'faction_1',
            role: BATTLEFIELD_ROLES.CIVILIAN,
            x: f1Cap.planeX + 0.01 * Math.cos(u),
            y: f1Cap.planeY + 0.01 * Math.sin(u),
            eraIndex: 0,
            campaignMap: state.campaignMap,
        });
    }
    const extraKinds = [
        WORLD_SITE_KINDS.FARMSTEAD,
        WORLD_SITE_KINDS.RESIDENTIAL_BLOCK,
        WORLD_SITE_KINDS.GRANARY,
        WORLD_SITE_KINDS.MATERIAL_WAREHOUSE,
        WORLD_SITE_KINDS.FARMSTEAD,
        WORLD_SITE_KINDS.RESIDENTIAL_BLOCK,
    ];
    for (let b = 0; b < extraKinds.length; b += 1) {
        const res = constructWorldSiteAtPoint(state, {
            factionId: 'faction_1',
            kind: extraKinds[b],
            planeX: f1Cap.planeX + 0.025 * Math.cos(b * 1.05),
            planeY: f1Cap.planeY + 0.025 * Math.sin(b * 1.05),
            immediateOperational: true,
        });
        assert.equal(res.ok, true, `extra build ${extraKinds[b]} failed: ${res.error}`);
    }

    const evalTooEarly = evaluateFactionEraMilestones(state, sim, 'faction_1');
    assert.equal(evalTooEarly.readyToAdvance, false, '文明进阶已大幅拉长并加入科研策略计划，80秒/520产值不应过早晋升古典时代');

    // 2. 推进至旧产值和时间仍不能跳过研究。
    state.simulationTimeMs = 250_000;
    sim.societyStats.faction_1.gdpGenerated = 1650;
    const evalStillLocked = evaluateFactionEraMilestones(state, sim, 'faction_1');
    assert.equal(evalStillLocked.readyToAdvance, false, '250秒与未完成时代科研策略计划时不应晋升');

    // 3. 在其余条件均达标时，19 项保持锁定，第 20 项完成后独立晋升。
    const era0PlansCatalog = getEraStrategicPlans(0);
    const f1Plans = ensureFactionEraPlans(state.factions.faction_1, 725_000);
    for (let p = 0; p < ERA_ADVANCE_PLAN_COUNT - 1; p += 1) {
        const plan = era0PlansCatalog[p];
        f1Plans.progressById[plan.id] = plan.cost;
        if (!f1Plans.completedIds.includes(plan.id)) f1Plans.completedIds.push(plan.id);
    }
    state.simulationTimeMs = 725_000;
    sim.societyStats.faction_1.gdpGenerated = 3250;
    assert.equal(evaluateFactionEraMilestones(state, sim, 'faction_1').readyToAdvance, false);
    const twentieth = era0PlansCatalog[ERA_ADVANCE_PLAN_COUNT - 1];
    f1Plans.progressById[twentieth.id] = twentieth.cost;
    f1Plans.completedIds.push(twentieth.id);
    const revBefore = state.worldSites.revision;
    const evalBefore = evaluateFactionEraMilestones(state, sim, 'faction_1');
    assert.equal(evalBefore.readyToAdvance, true, `达标 5 项里程碑后应可晋升，milestones=${JSON.stringify(evalBefore.milestones)}`);

    const advances = stepAutonomousEraProgression(state, sim, { force: true });
    assert.equal(advances.length, 1);
    assert.equal(advances[0].factionId, 'faction_1');
    assert.equal(advances[0].nextIndex, 1);

    // 仅 faction_1 独立晋升古典时代，faction_2 仍保持原始部落！
    assert.equal(state.factions.faction_1.era.index, 1);
    assert.equal(state.factions.faction_1.era.id, ERA_IDS.CLASSICAL);
    assert.equal(state.factions.faction_2.era.index, 0);
    assert.equal(state.factions.faction_2.era.id, ERA_IDS.PRIMITIVE);

    // 晋升触发 worldSites.revision 递增（驱动 3D 建筑换装）+ 首都金色跃迁光环 + 世界事件
    assert.ok(state.worldSites.revision > revBefore);
    let hasAscendRing = false;
    for (let m = 0; m < sim.projectiles.maxImpacts; m += 1) {
        if (sim.projectiles.impAlive[m] && sim.projectiles.impKind[m] === IMPACT_KINDS.ERA_ASCEND) {
            hasAscendRing = true;
            break;
        }
    }
    assert.equal(hasAscendRing, true, 'capital must emit ERA_ASCEND golden shockwave ring');
    assert.ok(state.worldEvents.some((ev) => String(ev.title || '').includes('古典铁器')));
});

test('跨时代护甲、升代换装和回营换装尊重装备谱系', () => {
    const { state, sim } = createPrimitiveSandboxState('ERA-MELEE-ASYM');
    escalateHostilitiesToWar(state, 'faction_1', 'faction_2', { reason: '跨时代近战测试' });

    const f1Cap = Object.values(state.worldSites.byId).find((s) => s.ownerFactionId === 'faction_1' && s.kind === WORLD_SITE_KINDS.CITY);
    assert.ok(f1Cap);

    // 1. 验证护甲穿甲压制曲线：Era 0 长矛 (pen=0) vs Era 3 主战坦克 (armor=3) = 0.10x 刮痧！
    const spearSpec = getEraRoleSpec(BATTLEFIELD_ROLES.RIFLEMAN, 0);
    const tankSpec = getEraRoleSpec(BATTLEFIELD_ROLES.TANK, 3);
    assert.equal(spearSpec.isMelee, true);
    assert.equal(spearSpec.maxAmmo, 0);
    assert.equal(computeEraArmorDamageMultiplier(spearSpec.penetrationTier, tankSpec.armorTier), 0.10);
    assert.equal(computeEraArmorDamageMultiplier(tankSpec.penetrationTier, spearSpec.armorTier), 1.22);

    // 2. 在相邻位置部署 1 名 Era 0 长矛武士与 1 辆 Era 3 主战坦克，触发真实近战搏杀结算
    const spearIdx = sim.spawnUnit({
        factionId: 'faction_1',
        role: BATTLEFIELD_ROLES.RIFLEMAN,
        x: f1Cap.planeX + 0.012,
        y: f1Cap.planeY,
        eraIndex: 0,
        campaignMap: state.campaignMap,
    });
    const enemySpearIdx = sim.spawnUnit({
        factionId: 'faction_2',
        role: BATTLEFIELD_ROLES.RIFLEMAN,
        x: f1Cap.planeX + 0.015,
        y: f1Cap.planeY,
        eraIndex: 0,
        campaignMap: state.campaignMap,
    });
    const enemyTankIdx = sim.spawnUnit({
        factionId: 'faction_2',
        role: BATTLEFIELD_ROLES.TANK,
        x: f1Cap.planeX + 0.015,
        y: f1Cap.planeY + 0.002,
        eraIndex: 3,
        campaignMap: state.campaignMap,
    });
    assert.ok(spearIdx >= 0 && enemySpearIdx >= 0 && enemyTankIdx >= 0);

    const enemySpearHpBefore = sim.hp[enemySpearIdx];
    const enemyTankHpBefore = sim.hp[enemyTankIdx];

    // 提升至 3★ 满星老兵（100% 命中率）做确定性护甲减伤验证（基础 0★ 命中率 50% 在独立物理单测中专门验证）
    sim.veteranRank[spearIdx] = 3;

    // 同代长矛近战搏杀：造成全额伤害、0 弹药消耗、产生 MELEE_CLASH 火花与前刺 fireRecoil
    sim._resolveMeleeStrikeUnit(spearIdx, enemySpearIdx, spearSpec);
    const dmgVsSpear = enemySpearHpBefore - sim.hp[enemySpearIdx];
    assert.ok(dmgVsSpear >= 10, `expected strong melee damage vs Era 0 spearman, got ${dmgVsSpear}`);
    assert.equal(sim.ammo[spearIdx], 0);
    assert.equal(sim.fireRecoil[spearIdx], 1.0);

    // 跨代长矛刺击 Era 3 主战坦克：仅 10% 刮痧！（含 3★ 老兵伤害倍率后仍 <= 3.2）
    sim._resolveMeleeStrikeUnit(spearIdx, enemyTankIdx, spearSpec);
    const dmgVsTank = enemyTankHpBefore - sim.hp[enemyTankIdx];
    assert.ok(dmgVsTank > 0 && dmgVsTank <= 3.2, `expected heavy armor mitigation vs Era 3 MBT, got ${dmgVsTank}`);

    let hasSpearThrustImpact = false;
    for (let m = 0; m < sim.projectiles.maxImpacts; m += 1) {
        if (sim.projectiles.impAlive[m] && sim.projectiles.impKind[m] === IMPACT_KINDS.MELEE_SPEAR_THRUST) {
            hasSpearThrustImpact = true;
            break;
        }
    }
    assert.equal(hasSpearThrustImpact, true, 'spearman melee strike must spawn dedicated MELEE_SPEAR_THRUST impact');

    // 3. 验证古典弓弩发射 ARROW、投石机发射 BOULDER、硅基磁轨发射 ENERGY_BEAM
    const arrowP = sim.projectiles.fireForUnit({
        role: BATTLEFIELD_ROLES.MG_TROOPER,
        factionIdx: 0,
        startX: 0.3,
        startY: 0.3,
        targetX: 0.32,
        targetY: 0.3,
        unitEra: 1,
    });
    const boulderP = sim.projectiles.fireForUnit({
        role: BATTLEFIELD_ROLES.ARTILLERY,
        factionIdx: 0,
        startX: 0.3,
        startY: 0.3,
        targetX: 0.34,
        targetY: 0.3,
        unitEra: 1,
    });
    const railP = sim.projectiles.fireForUnit({
        role: BATTLEFIELD_ROLES.TANK,
        factionIdx: 0,
        startX: 0.3,
        startY: 0.3,
        targetX: 0.33,
        targetY: 0.3,
        unitEra: 4,
    });
    assert.equal(sim.projectiles.kind[arrowP], PROJECTILE_KINDS.ARROW);
    assert.equal(sim.projectiles.kind[boulderP], PROJECTILE_KINDS.BOULDER);
    assert.equal(sim.projectiles.kind[railP], PROJECTILE_KINDS.ENERGY_BEAM);

    // 4. 跨时代直接晋升也只能沿连续装备谱系换装。
    const adv = advanceFactionToEra(state, sim, 'faction_1', 3);
    assert.equal(adv.ok, true);
    assert.equal(sim.unitEra[spearIdx], 1, '现役古典矛兵保留古典武器');
    assert.equal(sim.veteranRank[spearIdx], 3, '同步换装必须完整保留 3★ 老兵星级');
    assert.equal(sim.maxAmmo[spearIdx], 0);

    const lateStraggler = sim.spawnUnit({
        factionId: 'faction_1',
        role: BATTLEFIELD_ROLES.RIFLEMAN,
        x: f1Cap.planeX + 0.01,
        y: f1Cap.planeY,
        eraIndex: 0,
        campaignMap: state.campaignMap,
    });
    sim._syncFactionEras(state);
    sim._syncSiteSpatialCache(state);
    const tryReequip = (unitIdx) => sim._tryVeteranReequip(unitIdx, sim.factionIdx[unitIdx], sim.x[unitIdx], sim.y[unitIdx], state);
    assert.equal(tryReequip(lateStraggler), true);
    assert.equal(sim.unitEra[lateStraggler], 1);
    assert.equal(tryReequip(lateStraggler), false);

    const spawnArmor = (eraIndex) => sim.spawnUnit({
        factionId: 'faction_1',
        role: BATTLEFIELD_ROLES.TANK,
        x: f1Cap.planeX + 0.011,
        y: f1Cap.planeY,
        eraIndex,
        campaignMap: state.campaignMap,
    });
    const cavalry = spawnArmor(1);
    const landship = spawnArmor(2);
    const modernTank = spawnArmor();
    assert.ok(cavalry >= 0 && landship >= 0 && modernTank >= 0);
    assert.equal(tryReequip(cavalry), false);
    assert.equal(sim.unitEra[cavalry], 1);
    assert.equal(sim.unitEra[modernTank], 3);

    sim.veteranRank[landship] = 2;
    sim.hp[landship] = sim.maxHp[landship] * 0.5;
    sim.ammo[landship] = 0;
    assert.equal(tryReequip(landship), true);
    assert.equal(sim.unitEra[landship], 3);
    assert.equal(sim.veteranRank[landship], 2);
    assert.equal(sim.maxHp[landship], Math.round(tankSpec.hp * 1.14 ** 2));
    assert.equal(sim.hp[landship], Math.round(sim.maxHp[landship] * 0.5));
    assert.equal(sim.ammo[landship], 0);
});
