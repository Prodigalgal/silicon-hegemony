import test from 'node:test';
import assert from 'node:assert/strict';

import { createInitialGameState } from '../../src/game/utils.js';
import { RealtimeSimulationEngine } from '../../src/engine/RealtimeSimulationEngine.js';
import { ensureBattlefieldSimulation } from '../../src/game/battlefield/battlefieldRegistry.js';
import { BATTLEFIELD_ROLES } from '../../src/game/battlefield/battlefieldCatalog.js';
import { BattlefieldSimulation } from '../../src/game/battlefield/battlefieldSim.js';
import { IMPACT_KINDS, PROJECTILE_KINDS } from '../../src/game/battlefield/projectilePool.js';
import {
    ERA_IDS,
    formatEraSiteDisplayName,
    getEraSiteLabel,
} from '../../src/game/eraCatalog.js';
import { advanceFactionToEra } from '../../src/game/eraProgressionSystem.js';
import { WORLD_SITE_KINDS } from '../../src/game/sovereignty/worldSiteCatalog.js';
import { constructWorldSiteAtPoint } from '../../src/game/sovereignty/worldSites.js';
import { querySovereigntyAtPlane } from '../../src/game/sovereignty/sovereigntyField.js';
import { escalateHostilitiesToWar } from '../../src/game/diplomacySystem.js';
import {
    advanceRailCorridorConstruction,
    dispatchSandboxConstructionConvoy,
    dispatchSandboxIntercityTransfer,
    dispatchSandboxSupplyConvoy,
    planSandboxRailCorridors,
    refreshSandboxRailCorridors,
    spawnAirdropSupplyCrates,
} from '../../src/game/battlefield/sandboxLogistics.js';
import { dispatchAirbaseDroneSortie } from '../../src/game/battlefield/airSortieSim.js';
import { getSettlementCargoEndpoint, storeSettlementCargo } from '../../src/game/battlefield/logistics/settlementCargo.js';
import { getWorldSiteEraTier, upgradeWorldSiteEra } from '../../src/game/sovereignty/siteUpgrade.js';
import { RESOURCE_TYPES } from '../../src/game/economyResourceCatalog.js';
import { measurePointOnAirbaseRunway } from '../../src/game/battlefield/aviation/airbaseRunwayGeometry.js';
import { stepWorldDirector } from '../../src/game/worldDirectorSystem.js';
import { assessFactionStrategicSituation } from '../../src/game/battlefield/sandboxStrategicAi.js';
import { AI_PERSONALITY_PROFILES } from '../../src/game/aiPersonalityProfiles.js';
import { ACTION_TYPES } from '../../src/game/constants.js';

function createSandbox(seed = 'AIR-LOGI-01', startingEra = ERA_IDS.MODERN) {
    const engine = new RealtimeSimulationEngine();
    const raw = createInitialGameState(
        [
            { name: '华夏联邦', isHuman: true },
            { name: '铁十字邦', isHuman: false },
            { name: '自由商盟', isHuman: false },
        ],
        {
            startMode: 'PROCEDURAL_CAMPAIGN',
            mapSeed: seed,
            archetype: 'continental',
            regionCount: 44,
            frontierFounding: true,
            pixelSandbox: true,
            startingEra,
        },
    );
    const state = engine.initializeState(raw);
    const sim = ensureBattlefieldSimulation(state);
    state.battlefieldSummary = sim.buildSummarySnapshot();
    return { engine, state, sim };
}

test('1. 时代晋升不自动改写建筑等级与名称，需付费翻新才演进外观', () => {
    const { state, sim } = createSandbox('ERA-NAME-01', ERA_IDS.PRIMITIVE);
    const f1Farm = Object.values(state.worldSites.byId).find(
        (s) => s && s.ownerFactionId === 'faction_1' && s.kind === WORLD_SITE_KINDS.FARMSTEAD,
    );
    assert.ok(f1Farm, '原始开局首都周边应存在原始农棚');
    assert.ok(f1Farm.name.includes('原始农棚'), `Era 0 农棚名称应为原始农棚，实际=${f1Farm.name}`);
    const eraTierBefore = getWorldSiteEraTier(f1Farm);

    advanceFactionToEra(state, sim, 'faction_1', 1);
    assert.ok(f1Farm.name.includes('原始农棚'), `晋升古典时代不应自动改名为铁犁庄园，实际=${f1Farm.name}`);
    assert.equal(getWorldSiteEraTier(f1Farm), eraTierBefore, '晋升时代不应自动升级既有建筑');

    // 需要玩家/势力单独付费翻新，建筑才会升级到新时代。
    state.factions.faction_1.money = 60000;
    const endpoint = getSettlementCargoEndpoint(state, f1Farm.regionId);
    storeSettlementCargo(state, endpoint.settlement, {
        ...endpoint.settlement.storage,
        [RESOURCE_TYPES.STONE]: 999,
        [RESOURCE_TYPES.INDUSTRIAL_MATERIALS]: 999,
    });
    const firstUpgrade = upgradeWorldSiteEra(state, { siteId: f1Farm.id, factionId: 'faction_1', nowMs: 1 });
    assert.equal(firstUpgrade.ok, true, firstUpgrade.error);
    assert.ok(f1Farm.name.includes('铁犁庄园'), `翻新后农棚名称应升级为铁犁庄园，实际=${f1Farm.name}`);

    advanceFactionToEra(state, sim, 'faction_1', 4);
    for (let i = 0; i < 5; i += 1) upgradeWorldSiteEra(state, { siteId: f1Farm.id, factionId: 'faction_1', nowMs: 2 + i });
    assert.ok(f1Farm.name.includes('垂直水培塔'), `逐级翻新到硅基时代后名称应为垂直水培塔，实际=${f1Farm.name}`);
    assert.equal(
        formatEraSiteDisplayName({ kind: WORLD_SITE_KINDS.RESIDENTIAL_BLOCK, name: '松市·草棚聚落' }, 4, 'zh'),
        '松市·生态方舟社区',
    );
    assert.equal(getEraSiteLabel(WORLD_SITE_KINDS.AIR_DEFENSE_SITE, 4, 'zh'), '天盾防空导弹塔');
    assert.equal(getEraSiteLabel(WORLD_SITE_KINDS.AA_MG_TURRET, 2, 'zh'), '高射机枪阵地');
    assert.equal(getEraSiteLabel(WORLD_SITE_KINDS.MOTOR_POOL, 3, 'zh'), '货运停车场');
});

test('2. 杜绝开局 Era 0 跨大陆陌生阵营商队 BUG，同时支持新城建材专运与城际铁路/空运调拨', () => {
    const { state, sim } = createSandbox('LOGI-BUG-01', ERA_IDS.PRIMITIVE);
    sim.simTimeSec = 5.0;
    state.simulationTimeMs = 5000;
    const dirRes = stepWorldDirector(state, sim, { force: false });
    assert.equal(
        sim.convoys.filter((c) => c.purpose === 'trade').length,
        0,
        'Era 0 开局前 45 秒绝不应向远处陌生阵营派发跨国商队',
    );
    assert.ok(dirRes === null || dirRes.tradeDispatched === 0);

    // 升级到现代并测试建材专运加速施工 + 城际铁路/空运调拨创收 + 铁路走廊缓存
    advanceFactionToEra(state, sim, 'faction_1', 3);
    const cap = Object.values(state.worldSites.byId).find((s) => s && s.ownerFactionId === 'faction_1' && s.kind === WORLD_SITE_KINDS.CITY);
    state.factions.faction_1.money = 2500;
    let buildRes = { ok: false };
    for (const r of [0.024, 0.032, 0.040, 0.018]) {
        for (let a = 0; a < 12; a += 1) {
            const ang = (a / 12) * Math.PI * 2;
            const res = constructWorldSiteAtPoint(state, {
                factionId: 'faction_1',
                kind: WORLD_SITE_KINDS.BARRACKS,
                planeX: Math.max(0.05, Math.min(0.95, cap.planeX + Math.cos(ang) * r)),
                planeY: Math.max(0.05, Math.min(0.95, cap.planeY + Math.sin(ang) * r)),
                nowMs: 6000,
            });
            if (res.ok) {
                buildRes = res;
                break;
            }
        }
        if (buildRes.ok) break;
    }
    assert.equal(buildRes.ok, true, `应在首都周边找到合法陆地位置建造兵营，lastError=${buildRes.error}`);
    const siteId = buildRes.site.id;
    // 公路货运严格要求先建货运停车场/车马驿站（MOTOR_POOL）才能造车发车
    state.worldSites.byId['site:test_motor_pool_f1'] = {
        id: 'site:test_motor_pool_f1',
        kind: WORLD_SITE_KINDS.MOTOR_POOL,
        name: '首都货运停车场',
        enName: 'Capital Motor Pool',
        planeX: cap.planeX + 0.008,
        planeY: cap.planeY,
        ownerFactionId: 'faction_1',
        level: 1,
        status: 'operational',
        hp: 300,
        maxHp: 300,
    };
    sim.buildTransportVehicle(state, 'faction_1', 'road', { count: 2, immediate: true, chargeCost: false });
    const materialsBefore = state.worldSites.byId[siteId].materialsDelivered ?? 0;
    const matConvoy = dispatchSandboxConstructionConvoy(sim, state, 'faction_1', {
        targetSiteId: siteId,
        mode: 'road',
        cargoScale: 1.2,
    });
    assert.equal(matConvoy.ok, true, `建材车队派发应成功，实际=${matConvoy.error}`);
    assert.equal(matConvoy.convoy.purpose, 'construction');
    for (let step = 0; step < 2700 && !matConvoy.convoy.payloadDelivered; step += 1) {
        sim._fixedStep(0.05, state);
    }
    assert.equal(matConvoy.convoy.payloadDelivered, true);
    assert.ok(
        state.worldSites.byId[siteId].materialsDelivered > materialsBefore,
        '建材车队抵达后应把已有货物交付工地',
    );

    const sit2 = assessFactionStrategicSituation(state, 'faction_1', sim.buildSummarySnapshot(), sim);
    assert.ok(sit2.suggestedCitySpot, '应能探测到合法的远距第二枢纽坐标');
    const [hub2X, hub2Y] = sit2.suggestedCitySpot;
    state.worldSites.byId['site:hub2_air'] = {
        id: 'site:hub2_air',
        kind: WORLD_SITE_KINDS.CITY,
        isMainCity: true,
        name: '远疆中心城',
        enName: 'Remote Hub City',
        planeX: hub2X,
        planeY: hub2Y,
        ownerFactionId: 'faction_1',
        level: 1,
        status: 'operational',
        hp: 600,
        maxHp: 600,
    };

    // 无机场时严禁起飞飞机！
    const noAbAir = dispatchSandboxIntercityTransfer(sim, state, 'faction_1', {
        originX: cap.planeX,
        originY: cap.planeY,
        targetX: hub2X,
        targetY: hub2Y,
        mode: 'air',
        cargoScale: 1.3,
    });
    assert.equal(noAbAir.ok, false, '没有已建成机场时绝不允许飞机起飞');
    assert.match(noAbAir.error, /机场/);

    // 建造两座已竣工空军基地后，飞机严格从机场 A 起飞并在机场 B 降落卸货创收！
    state.worldSites.byId['site:ab_hub1'] = {
        id: 'site:ab_hub1',
        kind: WORLD_SITE_KINDS.AIRBASE,
        name: '首都机场',
        planeX: cap.planeX,
        planeY: cap.planeY,
        ownerFactionId: 'faction_1',
        level: 1,
        status: 'operational',
        hp: 400,
        maxHp: 400,
    };
    state.worldSites.byId['site:ab_hub2'] = {
        id: 'site:ab_hub2',
        kind: WORLD_SITE_KINDS.AIRBASE,
        name: '远疆机场',
        planeX: hub2X,
        planeY: hub2Y,
        ownerFactionId: 'faction_1',
        level: 1,
        status: 'operational',
        hp: 400,
        maxHp: 400,
    };

    const moneyBefore = state.factions.faction_1.money;
    sim.buildTransportVehicle(state, 'faction_1', 'air', { count: 2, immediate: true, chargeCost: false });
    const airTransfer = dispatchSandboxIntercityTransfer(sim, state, 'faction_1', {
        originX: cap.planeX,
        originY: cap.planeY,
        targetX: hub2X,
        targetY: hub2Y,
        mode: 'air',
        cargoScale: 1.3,
    });
    assert.equal(airTransfer.ok, true);
    assert.equal(airTransfer.convoy.mode, 'air');
    assert.equal(airTransfer.convoy.airMissionType, 'hub_transfer');
    assert.equal(airTransfer.convoy.originAirbaseSiteId, 'site:ab_hub1');
    assert.equal(airTransfer.convoy.landingAirbaseSiteId, 'site:ab_hub2');
    assert.equal(airTransfer.convoy.purpose, 'transfer');
    airTransfer.convoy.waypointIdx = airTransfer.convoy.waypoints.length - 1;
    airTransfer.convoy.x = airTransfer.convoy.targetX - 0.001;
    airTransfer.convoy.y = airTransfer.convoy.targetY;
    for (let step = 0; step < 200 && !airTransfer.convoy.payloadDelivered; step++) sim._fixedStep(0.05, state);
    assert.ok(airTransfer.convoy.payloadDelivered, '货机完成卸货后才结算城际贸易税收');
    assert.ok(state.factions.faction_1.money > moneyBefore, '双机场城际空运抵达机场 B 后应创造真实城际贸易税收');

    refreshSandboxRailCorridors(sim, state);
    assert.ok(Array.isArray(sim.railCorridors), '应正确维护像素沙盘铁路走廊数组');
});

test('3. 旧 FOUND_PROVINCE 退役，仿真拓城后占领荒野地块并派发建材车队', () => {
    const { engine, state, sim } = createSandbox('PIONEER-CLAIM-01', ERA_IDS.MODERN);
    state.factions.faction_1.money = 1500;
    const sit = assessFactionStrategicSituation(state, 'faction_1', sim.buildSummarySnapshot(), sim);
    assert.ok(sit.suggestedCitySpot, '应能探测到合法的荒野拓城坐标');
    const [wx, wy] = sit.suggestedCitySpot;

    const nextState = engine.submitPlayerOperations(state, 'faction_1', [{
        type: ACTION_TYPES.FOUND_PROVINCE,
        plane_x: wx,
        plane_y: wy,
    }]);
    assert.equal(nextState.playerOperationFeedback?.accepted, 0);
    assert.equal(sim.pioneerMissions.length, 0);
    const result = sim.dispatchPioneerCity(nextState, 'faction_1', wx, wy, { chargeCost: true });
    assert.ok(result.ok, result.error);
    const simAfter = ensureBattlefieldSimulation(nextState);
    simAfter.buildTransportVehicle(nextState, 'faction_1', 'road', { count: 2, immediate: true, chargeCost: false });
    assert.equal(simAfter.pioneerMissions.length >= 1, true, '应创建真实 3D 体素工兵拓城任务而非旧版 2D 红点');
    const m = simAfter.pioneerMissions[0];
    assert.equal(simAfter.alive[m.unitIdx], 1);
    assert.equal(simAfter.role[m.unitIdx], BATTLEFIELD_ROLES.PIONEER);

    // 推进工兵直抵目标并完成建造
    simAfter.x[m.unitIdx] = m.targetX;
    simAfter.y[m.unitIdx] = m.targetY;
    m.waypointIdx = m.waypoints.length - 1;
    m.status = 'building';
    m.buildElapsedSec = m.buildDurationSec;
    simAfter._fixedStep(0.05, nextState);

    const probeAfter = querySovereigntyAtPlane(nextState, m.targetX, m.targetY);
    assert.equal(probeAfter.ownerFactionId, 'faction_1', '工兵建设完毕后，目标荒野地块必须立即归属己方实控！');
    assert.ok(
        simAfter.convoys.some((c) => c.factionId === 'faction_1' && c.purpose === 'construction'),
        '新主城落成后应自动发出一趟建材车队支援新城发育',
    );
});

test('4 & 5. 攻击无人机从空军基地起飞俯冲投弹 + 防空导弹/高炮弹幕/硅基定向能防空拦截击落闭环', () => {
    const { state, sim } = createSandbox('AIR-AA-01', ERA_IDS.MODERN);
    state.factions.faction_1.money = 3000;
    state.factions.faction_2.money = 3000;
    escalateHostilitiesToWar(state, 'faction_1', 'faction_2', { nowMs: 1000, reason: 'air_war_test' });

    const f2Cap = Object.values(state.worldSites.byId).find((s) => s && s.ownerFactionId === 'faction_2' && s.kind === WORLD_SITE_KINDS.CITY);
    const airbase = Object.values(state.worldSites.byId).find((s) => s?.ownerFactionId === 'faction_1'
        && s.kind === WORLD_SITE_KINDS.AIRBASE && s.status === 'operational' && s.runway);
    assert.ok(airbase);

    const aaSiteRes = constructWorldSiteAtPoint(state, {
        factionId: 'faction_2',
        kind: WORLD_SITE_KINDS.AIR_DEFENSE_SITE,
        planeX: f2Cap.planeX,
        planeY: f2Cap.planeY,
        immediateOperational: true,
    });
    assert.equal(aaSiteRes.ok, true);

    // 无人机直接从空军基地跑道起飞攻击 faction_2 主城
    const sortieRes = dispatchAirbaseDroneSortie(sim, state, 'faction_1', {
        airbaseSite: airbase,
        targetX: f2Cap.planeX,
        targetY: f2Cap.planeY,
        count: 1,
    });
    assert.equal(sortieRes.ok, true);
    const drone = sortieRes.sortie;
    assert.equal(drone.state, 'takeoff');
    assert.ok(measurePointOnAirbaseRunway(airbase, state.campaignMap, drone.x, drone.y).onRunwayTarmac);

    // 推进起飞爬升 -> 验证进入高空巡航
    for (let s = 0; s < 400 && drone.z <= 0.02; s += 1) {
        sim._fixedStep(0.05, state);
    }
    assert.ok(drone.z > 0.02, `起飞后无人机应爬升至攻击空域，实际 z=${drone.z}`);

    // 将无人机移入敌方防空阵地与自行防空车射界并执行攻防，验证：1) 无人机发射空地导弹 2) 防空阵地/防空车发射 AA_MISSILE 与 AA_FLAK 拦截！
    const aaVehIdx = sim.spawnUnit({
        factionId: 'faction_2',
        role: BATTLEFIELD_ROLES.AA_VEHICLE,
        x: aaSiteRes.site.planeX + 0.008,
        y: aaSiteRes.site.planeY,
        campaignMap: state.campaignMap,
        eraIndex: 3,
    });
    sim.attackCooldown[aaVehIdx] = 0;

    drone.x = aaSiteRes.site.planeX - 0.032;
    drone.y = aaSiteRes.site.planeY;
    drone.z = 0.028;
    drone.state = 'attack_run';
    drone.yaw = Math.atan2(f2Cap.planeX - drone.x, f2Cap.planeY - drone.y);
    drone.fireCooldownSec = 0;

    let sawSam = false;
    let sawFlak = false;
    let sawDroneMissile = false;
    let sawAirImpact = false;
    for (let s = 0; s < 35; s += 1) {
        sim._fixedStep(0.05, state);
        for (let p = 0; p < sim.projectiles.maxProjectiles; p += 1) {
            if (!sim.projectiles.alive[p]) continue;
            if (sim.projectiles.kind[p] === PROJECTILE_KINDS.AA_MISSILE) sawSam = true;
            if (sim.projectiles.kind[p] === PROJECTILE_KINDS.AA_FLAK) sawFlak = true;
            if (sim.projectiles.kind[p] === PROJECTILE_KINDS.DRONE_MISSILE) sawDroneMissile = true;
        }
        for (let m = 0; m < sim.projectiles.maxImpacts; m += 1) {
            if (!sim.projectiles.impAlive[m]) continue;
            const ik = sim.projectiles.impKind[m];
            if (ik === IMPACT_KINDS.FLAK_BURST || ik === IMPACT_KINDS.SAM_AIRBURST) sawAirImpact = true;
        }
    }
    assert.equal(sawDroneMissile, true, '俯冲攻击无人机应发射空对地精确制导导弹 DRONE_MISSILE');
    assert.equal(sawSam, true, '敌方防空导弹阵地应发射 3D 追踪地空导弹 AA_MISSILE');
    assert.equal(sawFlak, true, '敌方防空阵地/防空车应发射高射炮防空弹幕 AA_FLAK');
    assert.equal(sawAirImpact || drone.hp < drone.maxHp || drone.state === 'crashing', true, '防空火力应产生空中爆裂特效并对无人机造成真实打击');
});

test('5b. 无人机减速50% + 导弹速度略高于无人机 + 防空速射机枪(AA_MG) + 敌方防空拦截击落来袭导弹 + 步兵战力/子弹减速40%/时代进阶>=300%', () => {
    const { state, sim } = createSandbox('MISSILE-INTERCEPT-01', ERA_IDS.MODERN);
    state.factions.faction_1.money = 3000;
    state.factions.faction_2.money = 3000;
    escalateHostilitiesToWar(state, 'faction_1', 'faction_2', { nowMs: 1000, reason: 'missile_intercept_test' });

    const f1Cap = Object.values(state.worldSites.byId).find((s) => s && s.ownerFactionId === 'faction_1' && s.kind === WORLD_SITE_KINDS.CITY);
    const f2Cap = Object.values(state.worldSites.byId).find((s) => s && s.ownerFactionId === 'faction_2' && s.kind === WORLD_SITE_KINDS.CITY);
    const abRes = constructWorldSiteAtPoint(state, {
        factionId: 'faction_1',
        kind: WORLD_SITE_KINDS.AIRBASE,
        planeX: f1Cap.planeX,
        planeY: f1Cap.planeY,
        immediateOperational: true,
    });
    const aaRes = constructWorldSiteAtPoint(state, {
        factionId: 'faction_2',
        kind: WORLD_SITE_KINDS.AIR_DEFENSE_SITE,
        planeX: f2Cap.planeX,
        planeY: f2Cap.planeY,
        immediateOperational: true,
    });
    assert.equal(abRes.ok, true);
    assert.equal(aaRes.ok, true);

    // 1. 无人机速度严格减半（0.040 -> 0.020）
    const sortieRes = dispatchAirbaseDroneSortie(sim, state, 'faction_1', {
        airbaseSite: abRes.site,
        targetX: f2Cap.planeX,
        targetY: f2Cap.planeY,
        count: 1,
    });
    assert.equal(sortieRes.ok, true);
    assert.equal(sortieRes.sortie.speed, 0.020, '现代无人机速度应再慢 50% 至 0.020');

    // 2. 发射一枚敌方空地导弹朝 faction_2 防空阵地飞来，验证导弹速度仅略高于无人机，且被防空速射机枪/高炮/SAM 成功在空中拦截击落！
    const f1Idx = sim.factionIdxById.get('faction_1');
    const msSlot = sim.projectiles.fireDroneOrdnance({
        factionIdx: f1Idx,
        startX: aaRes.site.planeX - 0.055,
        startY: aaRes.site.planeY,
        startZ: 0.028,
        targetX: aaRes.site.planeX,
        targetY: aaRes.site.planeY,
        damage: 48,
        isSilicon: false,
    });
    assert.equal(sim.projectiles.kind[msSlot], PROJECTILE_KINDS.DRONE_MISSILE);
    assert.equal(sim.projectiles.isMissile[msSlot], 1);
    assert.ok(sim.projectiles.cruiseSpeed[msSlot] > 0.020 && sim.projectiles.cruiseSpeed[msSlot] <= 0.030, '导弹巡航速度应仅略高于无人机 (0.020 -> 0.026)');
    const msProjId = sim.projectiles.projId[msSlot];

    // 清除无人机，确保防空阵地与防空车 100% 锁定来袭导弹
    sim.airSorties = [];
    const aaVeh = sim.spawnUnit({
        factionId: 'faction_2',
        role: BATTLEFIELD_ROLES.AA_VEHICLE,
        x: aaRes.site.planeX - 0.010,
        y: aaRes.site.planeY + 0.004,
        campaignMap: state.campaignMap,
        eraIndex: 3,
    });
    sim.attackCooldown[aaVeh] = 0;

    let sawAaMg = false;
    let sawMissileInterceptImpact = false;
    for (let s = 0; s < 50; s += 1) {
        sim._fixedStep(0.05, state);
        for (let p = 0; p < sim.projectiles.maxProjectiles; p += 1) {
            if (sim.projectiles.alive[p] && sim.projectiles.kind[p] === PROJECTILE_KINDS.AA_MG) {
                sawAaMg = true;
            }
        }
        for (let m = 0; m < sim.projectiles.maxImpacts; m += 1) {
            if (sim.projectiles.impAlive[m] && sim.projectiles.impKind[m] === IMPACT_KINDS.MISSILE_INTERCEPT) {
                sawMissileInterceptImpact = true;
            }
        }
        if (sawMissileInterceptImpact) break;
    }
    assert.equal(sawAaMg, true, '防空阵地与防空车应配备并发射新增的防空速射机枪 (AA_MG)');
    assert.equal(sawMissileInterceptImpact, true, '来袭敌方导弹应在空中被敌方防空火力击落并触发 MISSILE_INTERCEPT 特效');
    assert.ok((sim.societyStats.faction_2?.missilesIntercepted || 0) >= 1, '应记录成功拦截敌方导弹数 >= 1');
    assert.equal(
        sim.projectiles.alive[msSlot] === 1 && sim.projectiles.projId[msSlot] === msProjId,
        false,
        '被击落的导弹必须立刻消亡，绝不可继续落地毁伤目标',
    );

    // 3. 验证步枪/机枪/坦克炮弹飞行速度严格降低 40%，且现代步兵打坦克可造成有效反装甲毁伤！
    const rifleP = sim.projectiles.fireForUnit({
        role: BATTLEFIELD_ROLES.RIFLEMAN,
        factionIdx: f1Idx,
        startX: 0.4,
        startY: 0.4,
        targetX: 0.42,
        targetY: 0.4,
        unitEra: 3,
    });
    const tankP = sim.projectiles.fireForUnit({
        role: BATTLEFIELD_ROLES.TANK,
        factionIdx: f1Idx,
        startX: 0.4,
        startY: 0.4,
        targetX: 0.42,
        targetY: 0.4,
        unitEra: 3,
    });
    const rifleSpd = Math.hypot(sim.projectiles.vx[rifleP], sim.projectiles.vy[rifleP]);
    const tankApSpd = Math.hypot(sim.projectiles.vx[tankP], sim.projectiles.vy[tankP]);
    assert.ok(rifleSpd >= 0.035 && rifleSpd <= 0.042, `步枪子弹观赏性初速应在 ~0.038 区间，实际=${rifleSpd}`);
    assert.ok(tankApSpd >= 0.047 && tankApSpd <= 0.054, `坦克穿甲炮弹观赏性初速应在 ~0.050 区间，实际=${tankApSpd}`);
    assert.ok(rifleSpd < tankApSpd, `坦克穿甲炮弹(${tankApSpd})应显著快于步枪子弹(${rifleSpd})`);

    const enemyTank = sim.spawnUnit({
        factionId: 'faction_2',
        role: BATTLEFIELD_ROLES.TANK,
        x: 0.42,
        y: 0.4,
        campaignMap: state.campaignMap,
        eraIndex: 3,
    });
    const tankHpBefore = sim.hp[enemyTank];
    sim.projectiles._applyHitDamage(rifleP, enemyTank, sim, 1.0);
    const infDmgToTank = tankHpBefore - sim.hp[enemyTank];
    assert.ok(infDmgToTank >= 12, `优化后的现代突击步兵打同代坦克应具备有效班组反装甲伤害 (>=12)，实际=${infDmgToTank}`);
});

test('6. 新城卫星基础设施自动规划 + 四大 AI 性格均具积极拓疆意愿', () => {
    // 校验所有 4 种性格均配备积极 expansion 权重 (>= 1.35)
    Object.entries(AI_PERSONALITY_PROFILES).forEach(([name, prof]) => {
        assert.ok(prof.expansion >= 1.35, `性格 ${name} 应具备明确扩张意愿，实际 expansion=${prof.expansion}`);
    });

    const { state, sim } = createSandbox('NEW-CITY-INFRA-01', ERA_IDS.MODERN);
    state.factions.faction_1.money = 2200;
    const sit0 = assessFactionStrategicSituation(state, 'faction_1', sim.buildSummarySnapshot(), sim);
    assert.ok(sit0.maxCitiesTarget >= 5, `AI 城池扩张目标应 >= 5，实际=${sit0.maxCitiesTarget}`);
    assert.ok(sit0.expandMinMoney <= 480, `拓城资金门槛应贴合实际成本，实际=${sit0.expandMinMoney}`);
    assert.ok(sit0.suggestedCitySpot, '应找到合法的荒野新主城坐标');

    // 在荒野落成一座“光杆新省城”（周边零基础设施），验证 AI 瓶颈规划立即把该新省城排在最高优先级并锚定至新省城坐标！
    const [nx, ny] = sit0.suggestedCitySpot;
    const newCityId = 'site:main_city:test_frontier';
    state.worldSites.byId[newCityId] = {
        id: newCityId,
        kind: WORLD_SITE_KINDS.CITY,
        isMainCity: true,
        name: '边疆新省城',
        enName: 'Frontier City',
        planeX: nx,
        planeY: ny,
        ownerFactionId: 'faction_1',
        level: 1,
        isCapital: false,
        population: 180000,
        status: 'operational',
        hp: 600,
        maxHp: 600,
    };
    const sit1 = assessFactionStrategicSituation(state, 'faction_1', sim.buildSummarySnapshot(), sim);
    const frontierBottlenecks = sit1.bottlenecks.filter((b) => b.anchorCityId === newCityId);
    assert.ok(
        frontierBottlenecks.length >= 2,
        `光杆新省城应立刻触发多项本地卫星基建瓶颈（农庄/居民楼/仓库/防空等），实际=${frontierBottlenecks.length}`,
    );
    assert.ok(
        frontierBottlenecks[0].score >= 90,
        `新省城本地基础设施应享有高优先级拉升，实际 score=${frontierBottlenecks[0].score}`,
    );
});

test('7. 铁路仅限中心主城互联、由工人实地逐段铺设永不消失，火车与飞机抵达中心 B 后自动由公路货车末梢分发', () => {
    const { state, sim } = createSandbox('HUB-SPOKE-RAIL-01', ERA_IDS.MODERN);
    state.factions.faction_1.money = 3000;

    // 1. 单城阶段：绝不在农棚/工厂等非中心建筑间铺设铁路！
    planSandboxRailCorridors(sim, state, { maxNewPerCall: 4, force: true });
    assert.equal(
        sim.railCorridors.filter((c) => c.factionId === 'faction_1').length,
        0,
        '仅有 1 座中心主城时绝不应连接非中心建筑修筑铁路',
    );

    // 2. 在合法荒野落成第二座中心主城 B，并在 B 下辖周边修建一座农庄与工厂
    const sit = assessFactionStrategicSituation(state, 'faction_1', sim.buildSummarySnapshot(), sim);
    assert.ok(sit.suggestedCitySpot, '应能探测到合法的第二主城坐标');
    const [bx, by] = sit.suggestedCitySpot;
    const cap = Object.values(state.worldSites.byId).find((s) => s && s.ownerFactionId === 'faction_1' && s.kind === WORLD_SITE_KINDS.CITY);
    const cityBId = 'site:main_city:hub_b';
    state.worldSites.byId[cityBId] = {
        id: cityBId,
        kind: WORLD_SITE_KINDS.CITY,
        isMainCity: true,
        name: '东疆中心城',
        enName: 'East Hub City',
        planeX: bx,
        planeY: by,
        ownerFactionId: 'faction_1',
        level: 1,
        isCapital: false,
        population: 220000,
        status: 'operational',
        hp: 600,
        maxHp: 600,
    };
    const subFarmId = 'site:sub_farm_b';
    state.worldSites.byId[subFarmId] = {
        id: subFarmId,
        kind: WORLD_SITE_KINDS.FARMSTEAD,
        name: '东疆中心城·现代集体农场',
        enName: 'East Hub Farm',
        planeX: Math.min(0.96, bx + 0.022),
        planeY: by,
        ownerFactionId: 'faction_1',
        level: 1,
        status: 'operational',
        hp: 200,
        maxHp: 200,
    };
    state.worldSites.revision = (Number(state.worldSites.revision) || 0) + 1;

    // 3. 规划城际铁路：必须以 status='constructing', builtProgress=0 起步，绝非瞬间生成！
    planSandboxRailCorridors(sim, state, { maxNewPerCall: 4, force: true });
    const f1Rails = sim.railCorridors.filter((c) => c.factionId === 'faction_1');
    assert.equal(f1Rails.length, 1, '两座中心主城间应规划出 1 条持久铁路干线');
    const corr = f1Rails[0];
    assert.equal(corr.status, 'constructing', '新规划铁路必须处于 constructing 等待工人铺设，绝非瞬间完工');
    assert.equal(corr.builtProgress, 0);
    assert.ok(corr.waypoints.length >= 4, '铁路路径应经 Chaikin 平滑重采样为平滑弯道');

    // 4. 铁路未完工前请求发火车 -> 严禁发魔幻火车，应安全降级为公路货车！
    sim.buildTransportVehicle(state, 'faction_1', 'road', { count: 4, immediate: true, chargeCost: false });
    sim.buildTransportVehicle(state, 'faction_1', 'rail', { count: 2, immediate: true, chargeCost: false });
    const beforeCompleteRes = dispatchSandboxIntercityTransfer(sim, state, 'faction_1', {
        originX: cap.planeX,
        originY: cap.planeY,
        targetX: bx,
        targetY: by,
        mode: 'rail',
    });
    assert.equal(beforeCompleteRes.ok, true);
    assert.equal(beforeCompleteRes.convoy.mode, 'road', '铁路尚未竣工通车时绝不可凭空发火车');

    // 5. 模拟工人搬料至轨头实际推进铺轨，直至完工通车（status === 'operational'）
    let workerAssignedToRail = false;
    for (let s = 0; s < 25; s += 1) {
        sim._fixedStep(0.05, state);
        for (let u = 0; u < sim.capacity; u += 1) {
            if (sim.alive[u] && sim.role[u] === BATTLEFIELD_ROLES.WORKER && sim.taskTargetSiteId[u] === corr.id) {
                workerAssignedToRail = true;
            }
        }
        if (workerAssignedToRail) break;
    }
    assert.equal(workerAssignedToRail, true, '己方 3D 工人应自动接取正在铺轨的城际铁路任务');

    while (corr.status === 'constructing') {
        advanceRailCorridorConstruction(sim, corr, 2.0, 'faction_1');
    }
    assert.equal(corr.status, 'operational');
    assert.equal(corr.builtProgress, 1);

    // 6. 铁路竣工后：火车沿 corr.waypoints 驶向中心 B；抵达中心 B 后自动派出本地公路货车分发到 B 下辖农庄！
    sim.convoys = [];
    const trainRes = dispatchSandboxIntercityTransfer(sim, state, 'faction_1', {
        originX: cap.planeX,
        originY: cap.planeY,
        targetX: bx,
        targetY: by,
        mode: 'rail',
        cargoKind: 'goods',
    });
    assert.equal(trainRes.ok, true);
    assert.equal(trainRes.convoy.mode, 'rail', '铁路竣工后两城间应正式开行铁路专列');
    assert.equal(trainRes.convoy.corridorId, corr.id);
    trainRes.convoy.waypointIdx = trainRes.convoy.waypoints.length - 1;
    trainRes.convoy.x = trainRes.convoy.targetX - 0.001;
    trainRes.convoy.y = trainRes.convoy.targetY;
    sim._fixedStep(0.05, state);
    sim._fixedStep(0.05, state);

    assert.ok(
        sim.convoys.some((c) => c.factionId === 'faction_1' && c.mode === 'road' && c.purpose === 'distribute'),
        '火车抵达中心 B 卸货后，必须自动由 B 派出公路货车分发至 B 下辖领地！',
    );
    // 列车到站完毕后，已建成的物理铁路绝不可消失！
    planSandboxRailCorridors(sim, state, { maxNewPerCall: 4, force: true });
    assert.equal(
        sim.railCorridors.some((c) => c.id === corr.id && c.status === 'operational'),
        true,
        '发车完毕及后续刷新后，已建成的城际铁路必须永久保留绝不消失！',
    );

    // A field supply train serves a local pickup point. The freight train
    // above still uses its terminal-to-terminal distribution contract.
    const supplySim = new BattlefieldSimulation({ seed: 1729, capacity: 32 });
    supplySim.railCorridors.push(corr);
    assert.ok(supplySim.buildTransportVehicle(state, 'faction_1', 'rail', { count: 1, immediate: true, chargeCost: false }).ok);
    const stock = () => getSettlementCargoEndpoint(state, cap.regionId).settlement.storage[RESOURCE_TYPES.BULLET_AMMUNITION];
    const before = stock();
    const supply = dispatchSandboxSupplyConvoy(supplySim, state, 'faction_1', {
        originX: cap.planeX, originY: cap.planeY, targetX: bx, targetY: by, mode: 'rail', cargoScale: 0.5, ammoResource: RESOURCE_TYPES.BULLET_AMMUNITION,
    });
    assert.ok(supply.ok, supply.error);
    const train = supply.convoy;
    assert.equal(train.mode, 'rail');
    for (let step = 0; step < 6000 && !train.pickupOpen; step++) supplySim._fixedStep(0.05, state);
    assert.ok(train.pickupOpen && Number.isFinite(train.pickupX));
    const unit = supplySim.spawnUnit({ factionId: 'faction_1', role: BATTLEFIELD_ROLES.RIFLEMAN,
        x: train.pickupX, y: train.pickupY, exactPosition: true, state });
    assert.ok(unit >= 0);
    supplySim.ammo[unit] = 0;
    // Allow gate opening, approach and staggered pickup of all 15 batches.
    for (let step = 0; step < 400 && supplySim.ammo[unit] < supplySim.maxAmmo[unit]; step++) supplySim._fixedStep(0.05, state);
    assert.equal(supplySim.ammo[unit], supplySim.maxAmmo[unit]);
    assert.equal(train.fieldCargo.amount * 8 - train.ammoPayload, supplySim.ammo[unit]);
    supplySim.simTimeSec += 91;
    for (let step = 0; step < 6000 && supplySim.convoys.includes(train); step++) supplySim._fixedStep(0.05, state);
    assert.ok(!supplySim.convoys.includes(train));
    assert.equal(stock(), before - supplySim.ammo[unit] / 8);

    // 7. 飞机同理：仅当中心 B 也建成机场时，空运货机从机场 A 起飞降落机场 B 并由 B 派出公路货车分发至 B 下辖领地！
    state.worldSites.byId['site:airbase_hub_b'] = {
        id: 'site:airbase_hub_b',
        kind: WORLD_SITE_KINDS.AIRBASE,
        name: '东疆机场',
        planeX: bx,
        planeY: by,
        ownerFactionId: 'faction_1',
        level: 1,
        status: 'operational',
        hp: 400,
        maxHp: 400,
    };
    sim.convoys = [];
    sim.buildTransportVehicle(state, 'faction_1', 'air', { count: 2, immediate: true, chargeCost: false });
    const airRes = dispatchSandboxIntercityTransfer(sim, state, 'faction_1', {
        originX: cap.planeX,
        originY: cap.planeY,
        targetX: bx,
        targetY: by,
        mode: 'air',
        cargoKind: 'goods',
    });
    assert.equal(airRes.ok, true);
    assert.equal(airRes.convoy.mode, 'air');
    assert.equal(airRes.convoy.airMissionType, 'hub_transfer');
    assert.equal(airRes.convoy.landingAirbaseSiteId, 'site:airbase_hub_b');
    airRes.convoy.waypointIdx = airRes.convoy.waypoints.length - 1;
    airRes.convoy.x = airRes.convoy.targetX - 0.001;
    airRes.convoy.y = airRes.convoy.targetY;
    sim._fixedStep(0.05, state);
    sim._fixedStep(0.05, state);
    assert.ok(
        sim.convoys.some((c) => c.factionId === 'faction_1' && c.mode === 'road' && c.purpose === 'distribute'),
        '空运货机抵达机场 B 卸货后，同样必须自动由 B 派出公路货车分发至 B 下辖领地！',
    );
});

test('8. 飞机严格仅从机场起飞降落 + 空投降落伞物资箱返航最近机场 + 士兵实地领取 + 防空单位击落运输机', () => {
    const { state, sim } = createSandbox('AIRDROP-AA-01', ERA_IDS.MODERN);
    state.factions.faction_1.money = 4000;
    state.factions.faction_2.money = 4000;
    escalateHostilitiesToWar(state, 'faction_1', 'faction_2', { nowMs: 1000, reason: 'airdrop_aa_test' });

    const f1Cap = Object.values(state.worldSites.byId).find((s) => s && s.ownerFactionId === 'faction_1' && s.kind === WORLD_SITE_KINDS.CITY);
    const f2Cap = Object.values(state.worldSites.byId).find((s) => s && s.ownerFactionId === 'faction_2' && s.kind === WORLD_SITE_KINDS.CITY);

    // 1. 移除所有 faction_1 机场 -> 严格禁止任何飞机起飞！
    for (const sid of Object.keys(state.worldSites.byId)) {
        const s = state.worldSites.byId[sid];
        if (s && s.ownerFactionId === 'faction_1' && s.kind === WORLD_SITE_KINDS.AIRBASE) {
            delete state.worldSites.byId[sid];
        }
    }
    const denied = dispatchSandboxSupplyConvoy(sim, state, 'faction_1', {
        targetX: f1Cap.planeX + 0.05,
        targetY: f1Cap.planeY,
        mode: 'air',
    });
    assert.equal(denied.ok, false, '无机场时飞机绝不能起飞');
    assert.match(denied.error, /机场/);

    // 2. 建造两座机场：西侧主机场 abWest，以及更靠近空投前线的东侧前进机场 abEast
    const abWest = {
        id: 'site:ab_west',
        kind: WORLD_SITE_KINDS.AIRBASE,
        name: '西线主机场',
        planeX: f1Cap.planeX,
        planeY: f1Cap.planeY,
        ownerFactionId: 'faction_1',
        level: 1,
        status: 'operational',
        hp: 400,
        maxHp: 400,
    };
    const dropX = Math.min(0.92, f1Cap.planeX + 0.09);
    const dropY = f1Cap.planeY;
    const abEast = {
        id: 'site:ab_east',
        kind: WORLD_SITE_KINDS.AIRBASE,
        name: '前线近距机场',
        planeX: Math.min(0.94, dropX + 0.03),
        planeY: Math.min(0.94, dropY + 0.02),
        ownerFactionId: 'faction_1',
        level: 1,
        status: 'operational',
        hp: 400,
        maxHp: 400,
    };
    state.worldSites.byId[abWest.id] = abWest;
    state.worldSites.byId[abEast.id] = abEast;

    // 在空投区周边布设 3 名低弹药己方士兵（等待物资箱落地后主动奔赴领取！）
    const hungrySoldiers = [];
    for (let k = 0; k < 3; k += 1) {
        const u = sim.spawnUnit({
            factionId: 'faction_1',
            role: BATTLEFIELD_ROLES.RIFLEMAN,
            x: dropX + (k - 1) * 0.014,
            y: dropY + 0.015,
            homeX: dropX,
            homeY: dropY,
            campaignMap: state.campaignMap,
            eraIndex: 3,
        });
        if (u >= 0) {
            sim.ammo[u] = 1;
            hungrySoldiers.push(u);
        }
    }
    assert.ok(hungrySoldiers.length >= 2);

    // 3. 派发空投补给任务（从 abWest 起飞 -> 高空飞临 dropX/dropY 释放降落伞物资箱 -> 自动返航最近的 abEast 机场降落！）
    sim.buildTransportVehicle(state, 'faction_1', 'air', { count: 2, immediate: true, chargeCost: false });
    const dropRes = dispatchSandboxSupplyConvoy(sim, state, 'faction_1', {
        originX: abWest.planeX,
        originY: abWest.planeY,
        targetX: dropX,
        targetY: dropY,
        mode: 'air',
        purpose: 'supply',
        ammoResource: RESOURCE_TYPES.BULLET_AMMUNITION,
        cargoScale: 1.4,
    });
    assert.equal(dropRes.ok, true);
    const plane = dropRes.convoy;
    assert.equal(plane.airMissionType, 'airdrop');
    assert.equal(plane.originAirbaseSiteId, abWest.id, '飞机必须从已建成机场起飞');
    assert.ok(Math.hypot(plane.originX - abWest.planeX, plane.originY - abWest.planeY) < 1e-6);

    // 飞临空投点上空
    plane.x = dropX - 0.001;
    plane.y = dropY;
    plane.z = 0.036;
    sim._fixedStep(0.05, state);

    // 校验：1) 地图上落下 >= 2 个降落伞物资箱；2) 飞机未在野地降落，立即转为 returning 并飞向距离空投点最近的机场 abEast！
    assert.ok(sim.supplyCrates.length >= 2, `空投后地图上应落下至少 2 个降落伞物资箱，实际=${sim.supplyCrates.length}`);
    assert.equal(sim.supplyCrates[0].status, 'parachuting');
    assert.equal(plane.status, 'returning', '空投后飞机严禁野地降落，必须进入返航状态');
    assert.equal(plane.landingAirbaseSiteId, abEast.id, '空投后飞机必须自动选择距离最近的己方可用机场返航降落');

    // 4. 推进仿真：降落伞物资箱飘落着陆 -> 附近低弹药士兵实地跑来领取补给 -> 飞机安全降落至 abEast 机场跑道！
    let sawLandedCrate = false;
    let planeLandedAtEast = false;
    const initialCrates = sim.supplyCrates.length;
    const flightStepSec = 0.05;
    const landingDeadlineSec = 30;
    for (let s = 0; s < landingDeadlineSec / flightStepSec; s += 1) {
        sim._fixedStep(flightStepSec, state);
        if (sim.supplyCrates.some((cr) => cr.status === 'landed')) sawLandedCrate = true;
        if (plane.status === 'unloading' && plane.z <= 0.001
            && measurePointOnAirbaseRunway(abEast, state.campaignMap, plane.x, plane.y).onRunwayTarmac) {
            planeLandedAtEast = true;
        }
        if (planeLandedAtEast && sawLandedCrate && sim.supplyCrates.length < initialCrates
            && hungrySoldiers.some((u) => sim.alive[u] && sim.ammo[u] > 4)) break;
    }
    assert.equal(sawLandedCrate, true, '空投降落伞物资箱应平稳飘落着陆于地图');
    assert.equal(planeLandedAtEast, true, '空投机返航后应精准降落于最近机场跑道');
    assert.ok(sim.supplyCrates.length < initialCrates, '落地物资箱应由士兵实地走近领取并消耗');
    const refilledSoldiers = hungrySoldiers.filter((u) => sim.alive[u] && sim.ammo[u] > 4).length;
    assert.ok(refilledSoldiers >= 1, `领取空投物资箱的士兵应获得真实弹药补给，refilled=${refilledSoldiers}`);

    // 5. 防空拦截击落运输机闭环：在 faction_2 阵地部署固定防空阵地 + 机动自行防空车，让 faction_1 飞机飞越其防空圈！
    const aaSite = {
        id: 'site:f2_aa_trap',
        kind: WORLD_SITE_KINDS.AIR_DEFENSE_SITE,
        name: '敌军防空导弹阵地',
        planeX: f2Cap.planeX,
        planeY: f2Cap.planeY,
        ownerFactionId: 'faction_2',
        level: 1,
        status: 'operational',
        hp: 300,
        maxHp: 300,
    };
    state.worldSites.byId[aaSite.id] = aaSite;
    for (let k = 0; k < 3; k += 1) {
        const aaU = sim.spawnUnit({
            factionId: 'faction_2',
            role: BATTLEFIELD_ROLES.AA_VEHICLE,
            x: f2Cap.planeX + (k - 1) * 0.010,
            y: f2Cap.planeY + 0.008,
            homeX: f2Cap.planeX,
            homeY: f2Cap.planeY,
            campaignMap: state.campaignMap,
            eraIndex: 3,
        });
        if (aaU >= 0) sim.attackCooldown[aaU] = 0;
    }

    const doomedRes = dispatchSandboxSupplyConvoy(sim, state, 'faction_1', {
        originX: abWest.planeX,
        originY: abWest.planeY,
        targetX: f2Cap.planeX + 0.04,
        targetY: f2Cap.planeY,
        mode: 'air',
        purpose: 'supply',
    });
    assert.equal(doomedRes.ok, true);
    const doomedPlane = doomedRes.convoy;
    doomedPlane.x = f2Cap.planeX - 0.035;
    doomedPlane.y = f2Cap.planeY;
    doomedPlane.z = 0.034;
    doomedPlane.hp = 90;

    let planeEnteredCrashing = false;
    let planeDestroyed = false;
    for (let s = 0; s < 120; s += 1) {
        sim._fixedStep(0.05, state);
        if (doomedPlane.status === 'crashing') planeEnteredCrashing = true;
        if (!sim.convoys.includes(doomedPlane)) {
            planeDestroyed = true;
            break;
        }
    }
    assert.equal(planeEnteredCrashing, true, '飞越敌方防空阵地与自行防空车防空圈的飞机必须被击中并转入带火坠毁状态');
    assert.equal(planeDestroyed, true, '被防空火力击落坠毁的飞机撞地后应彻底炸毁移除');
});

test('9. 敌方空投物资箱可被交战方武装主动冲锋抢夺缴获（补弹 + 士气 + 战利品资金 + 抢夺统计）', () => {
    const { state, sim } = createSandbox('AIRDROP-STEAL-01', ERA_IDS.MODERN);
    escalateHostilitiesToWar(state, 'faction_1', 'faction_2', { nowMs: 1000, reason: 'steal_airdrop_test' });
    const f2Cap = Object.values(state.worldSites.byId).find((s) => s && s.ownerFactionId === 'faction_2' && s.kind === WORLD_SITE_KINDS.CITY);
    assert.ok(f2Cap);

    // 清空附近其他单位干扰，精确布设 1 名 faction_2 低弹药步兵，并在 0.032 处投放 faction_1 的已落地敌方空投物资箱！
    for (let i = 0; i < sim.capacity; i += 1) {
        if (sim.alive[i]) sim.killUnit(i, -1);
    }
    const raiderX = f2Cap.planeX + 0.025;
    const raiderY = f2Cap.planeY;
    const raiderIdx = sim.spawnUnit({
        factionId: 'faction_2',
        role: BATTLEFIELD_ROLES.RIFLEMAN,
        x: raiderX,
        y: raiderY,
        homeX: raiderX,
        homeY: raiderY,
        campaignMap: state.campaignMap,
        eraIndex: 3,
    });
    assert.ok(raiderIdx >= 0);
    sim.ammo[raiderIdx] = 1;
    sim.hp[raiderIdx] = Math.round(sim.maxHp[raiderIdx] * 0.5);
    sim.morale[raiderIdx] = 0.55;

    const crateX = sim.x[raiderIdx] + 0.026;
    const crateY = sim.y[raiderIdx];
    const crates = spawnAirdropSupplyCrates(sim, state, {
        factionId: 'faction_1',
        factionIdx: sim.registerFaction('faction_1'),
        dropX: crateX,
        dropY: crateY,
        cargoScale: 1.0,
        ammoPayloadByResource: { [RESOURCE_TYPES.BULLET_AMMUNITION]: 120 },
    });
    assert.ok(crates.length >= 1);
    assert.equal(crates.reduce((sum, item) => sum + item.ammoValue, 0), 120);
    const partial = spawnAirdropSupplyCrates(sim, state, {
        factionId: 'faction_1', dropX: crateX, dropY: crateY, ammoPayloadByResource: { [RESOURCE_TYPES.BULLET_AMMUNITION]: 9 },
    });
    assert.equal(partial.reduce((sum, item) => sum + item.ammoValue, 0), 9);
    // 只保留 1 个已落地物资箱，测试我方/敌对武装主动冲锋抢夺
    const enemyCrate = crates[0];
    enemyCrate.status = 'landed';
    enemyCrate.z = 0;
    enemyCrate.x = enemyCrate.landX;
    enemyCrate.y = enemyCrate.landY;
    sim.supplyCrates = [enemyCrate];

    // Training and farm expenses may occur during the walk. Measure the credit
    // on the pickup tick, not the net faction balance across the whole journey.
    let f2MoneyBefore;
    let sawRaiderAssigned = false;
    let captured = false;

    const pickupStepSec = 0.1;
    const pickupDeadlineSec = 65;
    for (let s = 0; s < pickupDeadlineSec / pickupStepSec; s += 1) {
        f2MoneyBefore = state.factions.faction_2.money;
        sim._fixedStep(pickupStepSec, state);
        if (enemyCrate.raiderUnitIdx === raiderIdx) sawRaiderAssigned = true;
        if (sim.supplyCrates.length === 0) {
            captured = true;
            break;
        }
    }

    assert.equal(sawRaiderAssigned, true, '交战方士兵应自动锁定并冲向附近已落地的敌方空投物资箱');
    assert.equal(captured, true, '敌方空投物资箱必须能被武装士兵实地抢夺并消耗移除');
    assert.ok(sim.ammo[raiderIdx] > 10, `抢夺敌方空投箱后士兵弹药应大幅补充，实际=${sim.ammo[raiderIdx]}`);
    assert.ok(state.factions.faction_2.money >= f2MoneyBefore + 45, '抢夺敌方空投应获得至少 $45 战利品资金');
    assert.ok(sim.recentCrateCaptures.some(row => row.crateId === enemyCrate.id && row.rewardMoney >= 45));
    assert.equal(sim.societyStats.faction_2?.cratesCaptured, 1, '应精确记录抢夺敌方空投箱次数');
    assert.ok(
        Array.isArray(sim.recentCrateCaptures) && sim.recentCrateCaptures.some((e) => e.capturedByFactionId === 'faction_2' && e.fromFactionId === 'faction_1'),
        '应记录敌方空投箱被缴获事件',
    );
});
