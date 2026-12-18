import assert from 'node:assert/strict';
import test from 'node:test';
import { RealtimeSimulationEngine } from '../../src/engine/RealtimeSimulationEngine.js';
import { createInitialGameState } from '../../src/game/utils.js';
import { ensureBattlefieldSimulation } from '../../src/game/battlefield/battlefieldRegistry.js';
import { BATTLEFIELD_ROLES, CARRY_KINDS, SOCIETY_TASK_STATES } from '../../src/game/battlefield/battlefieldCatalog.js';
import { ERA_IDS } from '../../src/game/eraCatalog.js';
import { escalateHostilitiesToWar } from '../../src/game/diplomacySystem.js';
import { WORLD_SITE_KINDS } from '../../src/game/sovereignty/worldSiteCatalog.js';
import { siteFootprintDistance } from '../../src/game/sovereignty/worldSiteGeometry.js';
import { METRES_PER_WORLD_UNIT } from '../../src/game/physicalScale.js';
import {
    dispatchAirbaseDroneSortie,
    launchMissileFromSilo,
    stepAirSortiesAndAntiAir,
} from '../../src/game/battlefield/airSortieSim.js';
import { measurePointOnAirbaseRunway } from '../../src/game/battlefield/aviation/airbaseRunwayGeometry.js';
import { dispatchSandboxIntercityTransfer } from '../../src/game/battlefield/logistics/supplyConvoyDispatch.js';
import { assessFactionStrategicSituation } from '../../src/game/battlefield/sandboxStrategicAi.js';
import { stepTacticalDoctrineCoordinator } from '../../src/game/battlefield/tacticalDoctrineCoordinator.js';
import { isPassablePlanePoint } from '../../src/game/battlefield/continuousPathfinding.js';

function createSandbox(seed, startingEra = ERA_IDS.MODERN, factionNames = [
    { name: '蓝星联邦', isHuman: true },
    { name: '红铁帝国', isHuman: false },
], { sessionId } = {}) {
    const engine = new RealtimeSimulationEngine();
    const raw = createInitialGameState(factionNames, {
        startMode: 'PROCEDURAL_CAMPAIGN',
        mapSeed: seed,
        archetype: 'continental',
        regionCount: 44,
        frontierFounding: true,
        pixelSandbox: true,
        startingEra,
    });
    if (sessionId) raw.battlefieldSessionId = sessionId;
    const state = engine.initializeState(raw);
    const sim = ensureBattlefieldSimulation(state);
    return { engine, state, sim };
}

function findOpenLandSpot(campaignMap, cx, cy, minRadius = 0.015) {
    for (let r = minRadius; r <= 0.18; r += 0.012) {
        for (let a = 0; a < 24; a += 1) {
            const ang = (a / 24) * Math.PI * 2;
            const px = Math.max(0.08, Math.min(0.92, cx + Math.cos(ang) * r));
            const py = Math.max(0.08, Math.min(0.92, cy + Math.sin(ang) * r));
            if (
                isPassablePlanePoint(campaignMap, px, py)
                && isPassablePlanePoint(campaignMap, px + 0.015, py)
                && isPassablePlanePoint(campaignMap, px - 0.015, py)
                && isPassablePlanePoint(campaignMap, px, py + 0.015)
                && isPassablePlanePoint(campaignMap, px, py - 0.015)
            ) {
                return [px, py];
            }
        }
    }
    return [cx, cy];
}

test('BUG 1: 攻击无人机与运输机严格沿机场 3D 跑道中线起飞、五边下滑接地并完成地面滑跑（绝不偏离机坪或半空消失）', () => {
    const { state, sim } = createSandbox('BUG1-RUNWAY-01', ERA_IDS.MODERN);
    escalateHostilitiesToWar(state, 'faction_1', 'faction_2', { nowMs: 1000, reason: 'runway_test' });
    const f1Cap = Object.values(state.worldSites.byId).find((s) => s.ownerFactionId === 'faction_1' && s.kind === WORLD_SITE_KINDS.CITY);
    const f2Cap = Object.values(state.worldSites.byId).find((s) => s.ownerFactionId === 'faction_2' && s.kind === WORLD_SITE_KINDS.CITY);

    const ab1 = {
        id: 'site:ab_runway_test_1',
        kind: WORLD_SITE_KINDS.AIRBASE,
        name: '一号航空基地',
        planeX: f1Cap.planeX,
        planeY: f1Cap.planeY,
        ownerFactionId: 'faction_1',
        level: 1,
        status: 'operational',
        hp: 400,
        maxHp: 400,
    };
    const [ab2x, ab2y] = findOpenLandSpot(state.campaignMap, Math.min(0.86, f1Cap.planeX + 0.11), f1Cap.planeY, 0.02);
    const ab2 = {
        id: 'site:ab_runway_test_2',
        kind: WORLD_SITE_KINDS.AIRBASE,
        name: '二号航空基地',
        planeX: ab2x,
        planeY: ab2y,
        ownerFactionId: 'faction_1',
        level: 1,
        status: 'operational',
        hp: 400,
        maxHp: 400,
    };
    state.worldSites.byId[ab1.id] = ab1;
    state.worldSites.byId[ab2.id] = ab2;
    state.worldSites.revision = (state.worldSites.revision || 0) + 1;

    // 1. 验证攻击无人机从跑道起点中线起飞，返航时完整经过 landing -> rollout 并在沥青跑道上准确滑跑停稳
    const sortieRes = dispatchAirbaseDroneSortie(sim, state, 'faction_1', {
        airbaseSite: ab1,
        targetX: f2Cap.planeX,
        targetY: f2Cap.planeY,
        count: 1,
        ignoreRunwayCooldown: true,
    });
    assert.equal(sortieRes.ok, true, sortieRes.error);
    const drone = sortieRes.sorties[0];
    const startCheck = measurePointOnAirbaseRunway(ab1, state.campaignMap, drone.x, drone.y);
    assert.ok(startCheck && startCheck.onRunwayTarmac, `无人机起飞初始点应位于跑道沥青中线，actual=${JSON.stringify(startCheck)}`);
    assert.ok(startCheck.lateralWorld < 0.22, `无人机起飞横向偏移应 < 0.22，actual=${startCheck.lateralWorld}`);

    // 快进至返航进近阶段，完整推进 landing -> rollout -> 入库完成
    drone.state = 'egress';
    drone.ammoLeft = 0;
    drone.x = ab1.planeX + 0.06;
    drone.y = ab1.planeY + 0.02;
    drone.z = 0.036;
    drone.landingRunwayPlan = null;

    let sawLanding = false;
    let sawRollout = false;
    let touchdownMetrics = null;
    let rolloutStopMetrics = null;
    for (let step = 0; step < 320; step += 1) {
        const stillActive = sim.airSorties.includes(drone);
        if (!stillActive) break;
        if (drone.state === 'landing') sawLanding = true;
        if (drone.state === 'rollout') {
            if (!sawRollout) {
                sawRollout = true;
                touchdownMetrics = measurePointOnAirbaseRunway(ab1, state.campaignMap, drone.x, drone.y);
            }
            rolloutStopMetrics = measurePointOnAirbaseRunway(ab1, state.campaignMap, drone.x, drone.y);
        }
        stepAirSortiesAndAntiAir(sim, state, 0.05);
    }
    assert.equal(sawLanding, true, '无人机返航应进入五边下滑进近状态 (landing)');
    assert.equal(sawRollout, true, '无人机接地后必须进入跑道地面滑跑状态 (rollout)，绝不半空消失');
    assert.ok(touchdownMetrics && touchdownMetrics.onRunwayTarmac, `无人机接地位置应精准落在跑道机坪上，actual=${JSON.stringify(touchdownMetrics)}`);
    assert.ok(rolloutStopMetrics && rolloutStopMetrics.onRunwayTarmac, `无人机滑跑停稳点应落在跑道机坪上，actual=${JSON.stringify(rolloutStopMetrics)}`);
    assert.equal(sim.airSorties.includes(drone), false, '完成地面滑跑停机后无人机应干净入库');

    // 2. 验证空运运输机 hub_transfer 从 ab1 跑道起飞并在 ab2 跑道中线滑跑停机卸货
    sim.buildTransportVehicle(state, 'faction_1', 'air', { count: 2, immediate: true, chargeCost: false });
    const tr = dispatchSandboxIntercityTransfer(sim, state, 'faction_1', {
        originX: ab1.planeX,
        originY: ab1.planeY,
        targetX: ab2.planeX,
        targetY: ab2.planeY,
        mode: 'air',
        cargoKind: 'goods',
    });
    assert.equal(tr.ok, true, tr.error);
    const plane = tr.convoy;
    const planeStart = measurePointOnAirbaseRunway(ab1, state.campaignMap, plane.x, plane.y);
    assert.ok(planeStart && planeStart.onRunwayTarmac, '运输机起飞位置应位于机场 1 跑道中线');
    assert.ok(plane.landingRunwayPlan, '运输机应携带目标机场 2 的精确跑道进近方案');
    const planStop = measurePointOnAirbaseRunway(ab2, state.campaignMap, plane.landingRunwayPlan.rolloutStopPt[0], plane.landingRunwayPlan.rolloutStopPt[1]);
    assert.ok(planStop && planStop.onRunwayTarmac && planStop.lateralWorld < 0.22, '运输机降落滑跑停机点应精确对准机场 2 跑道中线');
});

test('BUG 2 & BUG 5A: 超过 600 座建筑（含大量耕地/地雷与后期叛军政务中枢/防空阵地）全部进入空间缓存，政务中枢与防空阵地均可被真实攻击掉血摧毁', () => {
    const { state, sim } = createSandbox('BUG2-5A-OVERFLOW', ERA_IDS.MODERN);
    escalateHostilitiesToWar(state, 'faction_1', 'faction_2', { nowMs: 1000, reason: 'overflow_hub_aa_test' });
    for (let u = 0; u < sim.capacity; u += 1) {
        if (sim.alive[u]) sim.killUnit(u, -1);
    }

    const f1Cap = Object.values(state.worldSites.byId).find((s) => s.ownerFactionId === 'faction_1' && s.kind === WORLD_SITE_KINDS.CITY);
    const [arenaX, arenaY] = findOpenLandSpot(state.campaignMap, f1Cap.planeX, f1Cap.planeY, 0.025);

    // 注入 560 块耕地 + 40 颗地雷 + 80 座普通仓库，故意超过旧版 512 硬上限！
    for (let k = 0; k < 560; k += 1) {
        state.worldSites.byId[`site:filler_farm_${k}`] = {
            id: `site:filler_farm_${k}`,
            kind: WORLD_SITE_KINDS.FARMLAND,
            name: `农田${k}`,
            planeX: 0.12 + (k % 28) * 0.006,
            planeY: 0.12 + Math.floor(k / 28) * 0.006,
            ownerFactionId: 'faction_2',
            level: 1,
            status: 'operational',
            hp: 100,
            maxHp: 100,
        };
    }
    for (let k = 0; k < 80; k += 1) {
        state.worldSites.byId[`site:filler_wh_${k}`] = {
            id: `site:filler_wh_${k}`,
            kind: WORLD_SITE_KINDS.MATERIAL_WAREHOUSE,
            name: `仓库${k}`,
            planeX: 0.72 + (k % 10) * 0.012,
            planeY: 0.72 + Math.floor(k / 10) * 0.012,
            ownerFactionId: 'faction_2',
            level: 1,
            status: 'operational',
            hp: 250,
            maxHp: 250,
        };
    }

    // 在第 640+ 位之后追加「叛军政务中枢 (600 HP)」与「防空阵地 (320 HP)」，验证旧版 512 截断无敌 BUG 已彻底根除！
    const rebelHub = {
        id: 'site:late_rebel_city_hub',
        kind: WORLD_SITE_KINDS.CITY,
        name: '救国军政府司令部',
        isCapital: true,
        planeX: arenaX,
        planeY: arenaY,
        ownerFactionId: 'faction_2',
        level: 1,
        status: 'operational',
        hp: 600,
        maxHp: 600,
    };
    const lateAaSite = {
        id: 'site:late_aa_battery',
        kind: WORLD_SITE_KINDS.AIR_DEFENSE_SITE,
        name: '末位防空导弹阵地',
        planeX: Math.min(0.92, arenaX + 0.028),
        planeY: arenaY,
        ownerFactionId: 'faction_2',
        level: 1,
        status: 'operational',
        hp: 320,
        maxHp: 320,
    };
    state.worldSites.byId[rebelHub.id] = rebelHub;
    state.worldSites.byId[lateAaSite.id] = lateAaSite;
    state.worldSites.revision = (state.worldSites.revision || 0) + 1;

    // 1. 步进触发空间索引刷新，校验两座末位关键建筑都在 _siteIds 中，且农田不占用实心槽位
    sim._fixedStep(0.05, state);
    assert.ok(sim._siteCount < 200, `560 块农田不应占用实心建筑槽位，actual _siteCount=${sim._siteCount}`);
    const indexedIds = new Set(sim._siteIds.slice(0, sim._siteCount));
    assert.equal(indexedIds.has(rebelHub.id), true, '超过 640 位之后新增的政务中枢必须进入空间攻击索引');
    assert.equal(indexedIds.has(lateAaSite.id), true, '超过 640 位之后新增的防空阵地必须进入空间攻击索引');

    // 2. 在末位防空阵地旁部署蓝军步兵与坦克，校验会主动锁敌防空阵地并真实扣血
    for (let k = 0; k < 4; k += 1) {
        const u = sim.spawnUnit({
            factionId: 'faction_1',
            role: k < 2 ? BATTLEFIELD_ROLES.TANK : BATTLEFIELD_ROLES.RIFLEMAN,
            x: lateAaSite.planeX + 0.012,
            y: lateAaSite.planeY + (k - 1.5) * 0.004,
            eraIndex: 3,
            campaignMap: state.campaignMap,
        });
        sim.veteranRank[u] = 3;
    }

    // 3. 在末位政务中枢旁部署蓝军主战坦克并直接发射高爆空地导弹轰击，校验政务中枢真实掉血直至摧毁！
    for (let k = 0; k < 3; k += 1) {
        const t = sim.spawnUnit({
            factionId: 'faction_1',
            role: BATTLEFIELD_ROLES.TANK,
            x: rebelHub.planeX - 0.015,
            y: rebelHub.planeY + (k - 1) * 0.005,
            eraIndex: 3,
            campaignMap: state.campaignMap,
        });
        sim.veteranRank[t] = 3;
    }
    const f1Idx = sim.registerFaction('faction_1');
    for (let m = 0; m < 6; m += 1) {
        sim.projectiles.fireDroneOrdnance({
            factionIdx: f1Idx,
            startX: rebelHub.planeX - 0.012,
            startY: rebelHub.planeY,
            startZ: 0.025,
            targetX: rebelHub.planeX,
            targetY: rebelHub.planeY,
            damage: 110,
            isSilicon: false,
        });
    }

    for (let step = 0; step < 140; step += 1) {
        sim._fixedStep(0.05, state);
    }

    assert.ok(lateAaSite.hp < 320, `防空阵地必须被敌方地面部队主动攻击并真实扣血，actual hp=${lateAaSite.hp}`);
    assert.ok(rebelHub.hp < 600, `政务中枢在导弹轰炸与坦克炮击下绝不可无敌，actual hp=${rebelHub.hp}`);
    assert.equal(rebelHub.status, 'ruined', `承受 6 枚重型空地导弹及多辆坦克轰击后政务中枢应被摧毁，actual hp=${rebelHub.hp}, status=${rebelHub.status}`);
});

test('AI 主动规划导弹发射井与沿海码头，发射战略导弹并发起空降突击', () => {
    const { state, sim } = createSandbox('BUG3-4-AI-ENHANCE', ERA_IDS.SILICON);
    state.factions.faction_1.money = 5000;
    state.factions.faction_2.money = 5000;
    escalateHostilitiesToWar(state, 'faction_1', 'faction_2', { nowMs: 1000, reason: 'ai_missile_ship_para_test' });

    const f1Cap = Object.values(state.worldSites.byId).find((s) => s.ownerFactionId === 'faction_1' && s.kind === WORLD_SITE_KINDS.CITY);
    const f2Cap = Object.values(state.worldSites.byId).find((s) => s.ownerFactionId === 'faction_2' && s.kind === WORLD_SITE_KINDS.CITY);

    // 移除初始自带发射井以模拟刚跃迁至硅基时代，校验战略态势评估主动将 MISSILE_SILO 列入高优基建瓶颈
    for (const sid of Object.keys(state.worldSites.byId)) {
        const s = state.worldSites.byId[sid];
        if (s && s.ownerFactionId === 'faction_2' && s.kind === WORLD_SITE_KINDS.MISSILE_SILO) {
            delete state.worldSites.byId[sid];
        }
    }
    state.worldSites.revision = (state.worldSites.revision || 0) + 1;
    const sitBeforeSilo = assessFactionStrategicSituation(state, 'faction_2', sim.buildSummarySnapshot(), sim);
    assert.ok(
        sitBeforeSilo.bottlenecks.some((b) => b.kind === WORLD_SITE_KINDS.MISSILE_SILO),
        '硅基时代势力应将导弹发射井（MISSILE_SILO）纳入自主基建规划',
    );

    // 2. 为 AI (faction_2) 部署已完工导弹发射井 + 空军基地 + 运输机 + 步兵，驱动协调器执行导弹齐射与敌后空降突击！
    const [siloX, siloY] = findOpenLandSpot(state.campaignMap, f2Cap.planeX, f2Cap.planeY, 0.02);
    const [abX, abY] = findOpenLandSpot(state.campaignMap, f2Cap.planeX, f2Cap.planeY, 0.045);
    const aiSilo = {
        id: 'site:ai_silo_test',
        kind: WORLD_SITE_KINDS.MISSILE_SILO,
        name: '红铁战略导弹井',
        planeX: siloX,
        planeY: siloY,
        ownerFactionId: 'faction_2',
        level: 1,
        status: 'operational',
        hp: 420,
        maxHp: 420,
    };
    const aiAirbase = {
        id: 'site:ai_ab_test',
        kind: WORLD_SITE_KINDS.AIRBASE,
        name: '红铁空降机场',
        planeX: abX,
        planeY: abY,
        ownerFactionId: 'faction_2',
        level: 1,
        status: 'operational',
        hp: 400,
        maxHp: 400,
    };
    state.worldSites.byId[aiSilo.id] = aiSilo;
    state.worldSites.byId[aiAirbase.id] = aiAirbase;
    state.worldSites.revision = (state.worldSites.revision || 0) + 1;

    // 前出的斥候先确认目标，纵深设施随后进入本地参谋的候选清单。
    sim.spawnUnit({
        factionId: 'faction_2', role: BATTLEFIELD_ROLES.RIFLEMAN,
        x: f1Cap.planeX, y: f1Cap.planeY, campaignMap: state.campaignMap,
    });
    sim.buildTransportVehicle(state, 'faction_2', 'air', { count: 2, immediate: true, chargeCost: false });
    for (let k = 0; k < 14; k += 1) {
        sim.spawnUnit({
            factionId: 'faction_2',
            role: BATTLEFIELD_ROLES.RIFLEMAN,
            x: abX + ((k % 4) - 1.5) * 0.004,
            y: abY + (Math.floor(k / 4) - 1.5) * 0.004,
            eraIndex: 3,
            campaignMap: state.campaignMap,
        });
    }

    sim.simTimeSec = 20.0;
    sim._lastDoctrineTickSec = 0;
    sim._fixedStep(0.05, state);
    stepTacticalDoctrineCoordinator(sim, state);

    // 校验 2a: AI 导弹发射井发射了高抛弹道导弹，并记录了发射架 3D 仰角瞄准遥测
    let activeBallisticMissiles = 0;
    const pool = sim.projectiles;
    for (let p = 0; p < pool.maxProjectiles; p += 1) {
        if (pool.alive[p] && pool.isMissile[p] && pool.burstAlt[p] > 0.03) {
            activeBallisticMissiles += 1;
        }
    }
    assert.ok(activeBallisticMissiles >= 1, `AI 导弹发射井应在战时发射真实高抛弹道导弹，actual=${activeBallisticMissiles}`);
    const siloAim = sim._siteTurretAimById.get(aiSilo.id);
    assert.ok(siloAim && siloAim.pitch > 0.45, `导弹发射井发射后应记录高仰角发射架遥测，actual=${JSON.stringify(siloAim)}`);

    // 校验 2b: AI 在拥有机场、运输机与步兵时自主发起空降兵敌后突袭（paratroop_drop）！
    const aiParatroopMission = sim.convoys.find((cv) => cv.factionId === 'faction_2' && cv.purpose === 'paratroop_drop');
    assert.ok(aiParatroopMission, 'Era 3+ 战时 AI 拥有机场与空闲运输机时应自主发起敌后空降兵突击任务');

});

test('BUG 5B (Core): 防空机枪阵地与防空导弹阵地对空高仰角、对地低俯仰，实时写入炮塔旋转与仰角遥测', () => {
    const { state, sim } = createSandbox('BUG5B-TURRET-AIM', ERA_IDS.MODERN);
    escalateHostilitiesToWar(state, 'faction_1', 'faction_2', { nowMs: 1000, reason: 'turret_aim_test' });
    for (let u = 0; u < sim.capacity; u += 1) {
        if (sim.alive[u]) sim.killUnit(u, -1);
    }

    const f1Cap = Object.values(state.worldSites.byId).find((s) => s.ownerFactionId === 'faction_1' && s.kind === WORLD_SITE_KINDS.CITY);
    const [bx, by] = findOpenLandSpot(state.campaignMap, f1Cap.planeX, f1Cap.planeY, 0.02);

    const aaMg = {
        id: 'site:turret_aa_mg',
        kind: WORLD_SITE_KINDS.AA_MG_TURRET,
        name: '测向高射机枪塔',
        planeX: bx,
        planeY: by,
        ownerFactionId: 'faction_1',
        level: 1,
        status: 'operational',
        hp: 260,
        maxHp: 260,
    };
    const samSite = {
        id: 'site:turret_sam_site',
        kind: WORLD_SITE_KINDS.AIR_DEFENSE_SITE,
        name: '测向防空导弹阵地',
        planeX: Math.min(0.92, bx + 0.014),
        planeY: by,
        ownerFactionId: 'faction_1',
        level: 1,
        status: 'operational',
        hp: 320,
        maxHp: 320,
    };
    const siloSite = {
        id: 'site:turret_silo_site',
        kind: WORLD_SITE_KINDS.MISSILE_SILO,
        name: '测向导弹发射井',
        planeX: Math.max(0.08, bx - 0.014),
        planeY: by,
        ownerFactionId: 'faction_1',
        level: 1,
        status: 'operational',
        hp: 400,
        maxHp: 400,
    };
    state.worldSites.byId[aaMg.id] = aaMg;
    state.worldSites.byId[samSite.id] = samSite;
    state.worldSites.byId[siloSite.id] = siloSite;
    state.worldSites.revision = (state.worldSites.revision || 0) + 1;

    // 1. 从敌方真实机场起飞一架攻击无人机并置于防空阵地上空 -> 防空炮塔与防空导弹阵地抬头仰射（pitch > 0.25）
    const enemyAb = {
        id: 'site:turret_test_enemy_ab',
        kind: WORLD_SITE_KINDS.AIRBASE,
        name: '敌方试飞机场',
        planeX: Math.min(0.92, bx + 0.14),
        planeY: by,
        ownerFactionId: 'faction_2',
        level: 1,
        status: 'operational',
        hp: 400,
        maxHp: 400,
    };
    state.worldSites.byId[enemyAb.id] = enemyAb;
    state.worldSites.revision = (state.worldSites.revision || 0) + 1;
    const dRes = dispatchAirbaseDroneSortie(sim, state, 'faction_2', {
        airbaseSite: enemyAb,
        targetX: bx,
        targetY: by,
        count: 1,
        ignoreRunwayCooldown: true,
    });
    assert.equal(dRes.ok, true);
    const enemyDrone = dRes.sorties[0];
    enemyDrone.state = 'ingress';
    enemyDrone.x = bx + 0.018;
    enemyDrone.y = by + 0.004;
    enemyDrone.z = 0.042;
    sim._fixedStep(0.05, state);
    stepAirSortiesAndAntiAir(sim, state, 0.05);

    const aaMgAirAim = sim._siteTurretAimById.get(aaMg.id);
    const samAirAim = sim._siteTurretAimById.get(samSite.id);
    assert.ok(aaMgAirAim, '防空机枪塔对空射击时应记录实时 3D 炮塔方位与仰角');
    assert.ok(samAirAim, '防空导弹阵地对空射击时应记录实时 3D 发射箱方位与仰角');
    assert.ok(aaMgAirAim.pitch > 0.25, `防空机枪塔对高空敌机应大仰角抬头射击，actual pitch=${aaMgAirAim.pitch}`);
    assert.ok(samAirAim.pitch > 0.25, `防空导弹阵地对高空敌机应大仰角抬头发射，actual pitch=${samAirAim.pitch}`);

    // 2. 清空空情并注入地面敌兵 -> 防空阵地切为对地平/俯射（pitch < 0.08，显著低于对空仰角！）
    sim.airSorties.length = 0;
    sim._aaSiteCooldownBySiteId.clear();
    sim.spawnUnit({
        factionId: 'faction_2',
        role: BATTLEFIELD_ROLES.RIFLEMAN,
        x: bx - 0.016,
        y: by + 0.012,
        eraIndex: 3,
        campaignMap: state.campaignMap,
    });
    sim.simTimeSec += 2.0;
    sim._fixedStep(0.05, state);
    stepAirSortiesAndAntiAir(sim, state, 0.05);

    const aaMgGroundAim = sim._siteTurretAimById.get(aaMg.id);
    assert.equal(aaMgGroundAim.targetKind, 'ground', '无空情时防空机枪塔应自动压低炮管对地打击');
    assert.ok(aaMgGroundAim.pitch < 0.08, `对地打击仰角应明显压低至水平/俯射，actual pitch=${aaMgGroundAim.pitch}`);

    // 3. 导弹发射井发射远程弹道导弹 -> 记录高仰角起竖发射架遥测
    const launchRes = launchMissileFromSilo(sim, state, siloSite, bx + 0.25, by - 0.12, { force: true });
    assert.equal(launchRes.ok, true);
    const siloAim = sim._siteTurretAimById.get(siloSite.id);
    assert.ok(siloAim && siloAim.pitch > 0.45, `导弹井发射时发射架应旋转对准目标并高仰起竖，actual=${JSON.stringify(siloAim)}`);
});

for (const era of [ERA_IDS.MODERN, ERA_IDS.CLASSICAL]) test('BUG 6: 25 名运粮平民绕过建筑并在收货点近身交粮 ' + era, (t) => {
    const { state, sim } = createSandbox('BUG6-GRANARY-STUCK', era, undefined, {
        sessionId: era === ERA_IDS.MODERN ? 'bf_regression_granary' : 'bf_regression_granary_classical',
    });
    for (let u = 0; u < sim.capacity; u += 1) {
        if (sim.alive[u]) sim.killUnit(u, -1);
    }

    const f1Cap = Object.values(state.worldSites.byId).find((s) => s.ownerFactionId === 'faction_1' && s.kind === WORLD_SITE_KINDS.CITY);
    const [gx, gy] = findOpenLandSpot(state.campaignMap, f1Cap.planeX, f1Cap.planeY, 0.022);
    const granary = {
        id: 'site:test_ancient_granary',
        kind: WORLD_SITE_KINDS.GRANARY,
        name: '测试古典粮仓',
        planeX: gx,
        planeY: gy,
        ownerFactionId: 'faction_1',
        level: 1,
        status: 'operational',
        hp: 260,
        maxHp: 260,
    };
    state.worldSites.byId[granary.id] = granary;
    state.worldSites.revision = (state.worldSites.revision || 0) + 1;
    state.worldSites.structureRevision++;
    // Supply enough room for all 25 loads. A full store must not grant credit.
    for (const stock of Object.values(state.totalWarSandbox.settlements.byId)) {
        if (stock.factionId !== 'faction_1') continue;
        stock.storage.food = 0;
        stock.industry = { ...stock.industry, logistics: 3 };
    }

    // 模拟截图场景：25 名扛着黄色粮袋的平民从粮仓左侧农田挤在一起前来交粮！
    const civIndices = [];
    for (let k = 0; k < 25; k += 1) {
        const u = sim.spawnUnit({
            factionId: 'faction_1',
            role: BATTLEFIELD_ROLES.CIVILIAN,
            x: gx - 0.011 - (k % 5) * 0.0014,
            y: gy + (Math.floor(k / 5) - 2) * 0.0018,
            homeX: gx,
            homeY: gy,
            eraIndex: 1,
            campaignMap: state.campaignMap,
            exactPosition: true,
        });
        assert.ok(u >= 0);
        sim.carryKind[u] = CARRY_KINDS.GRAIN;
        sim.taskState[u] = SOCIETY_TASK_STATES.CIV_HAUL_HARVEST;
        sim.taskTargetSiteId[u] = granary.id;
        sim.goalX[u] = gx - 0.0055;
        sim.goalY[u] = gy;
        sim.taskTimer[u] = 0;
        civIndices.push(u);
    }

    const statsBefore = sim.societyStats.faction_1?.harvestsDelivered || 0;
    const deposits = new Map();
    const deliveryDeadlineSec = 110;
    for (let step = 0; step < deliveryDeadlineSec / 0.05 && deposits.size < civIndices.length; step += 1) {
        const unloading = new Map();
        for (const u of civIndices) {
            if (sim.taskState[u] !== SOCIETY_TASK_STATES.CIV_UNLOAD_HARVEST) continue;
            const footprint = sim._siteIndex.footprintsById.get(sim.taskTargetSiteId[u]);
            unloading.set(u, siteFootprintDistance(footprint, sim.x[u], sim.y[u]) * METRES_PER_WORLD_UNIT);
        }
        sim._fixedStep(0.05, state);
        for (const u of civIndices) {
            if (deposits.has(u) || sim.carryKind[u] === CARRY_KINDS.GRAIN) continue;
            const gap = unloading.get(u);
            assert.ok(gap >= 0.72 && gap <= 0.92, 'unit ' + u + ' detached load at ' + gap + ' m');
            deposits.set(u, gap);
        }
    }
    const statsAfter = sim.societyStats.faction_1?.harvestsDelivered || 0;
    const delivered = statsAfter - statsBefore;

    assert.ok(delivered >= 25, `25 名扛粮平民应在 ${deliveryDeadlineSec} 秒内沿可通行路线交粮入库，实际交付=${delivered}`);
    assert.equal(deposits.size, 25);
    t.diagnostic(era + ' max delivery gap ' + Math.max(...deposits.values()).toFixed(4) + ' m');
});
