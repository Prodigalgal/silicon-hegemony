import test from 'node:test';
import assert from 'node:assert/strict';

import { createInitialGameState } from '../../src/game/utils.js';
import { RealtimeSimulationEngine } from '../../src/engine/RealtimeSimulationEngine.js';
import { BattlefieldSimulation } from '../../src/game/battlefield/battlefieldSim.js';
import {
    BATTLEFIELD_ROLES,
    UNIT_ORDER_MODES,
    ZOMBIE_BALANCE,
    ZOMBIE_FACTION_ID,
} from '../../src/game/battlefield/battlefieldCatalog.js';
import { ERA_IDS, getEraRoleSpec } from '../../src/game/eraCatalog.js';
import {
    applyWorkerProgressToSite,
    canSiteProjectTerritory,
    damageWorldSite,
    ensureWorldSites,
    syncSovereigntyFromWorldSites,
} from '../../src/game/sovereignty/worldSites.js';
import { IMPACT_KINDS, IMPACT_SURFACES, PROJECTILE_KINDS } from '../../src/game/battlefield/projectilePool.js';
import { WORLD_SITE_KINDS } from '../../src/game/sovereignty/worldSiteCatalog.js';
import { getBaseMapRaster } from '../../src/game/sovereignty/sovereigntyRaster.js';
import { decodeOwnerGrid, getSlotForFaction } from '../../src/game/sovereignty/sovereigntyCodec.js';
import {
    clampToPassablePlanePoint,
    findContinuousLandPath,
    isPassablePlanePoint,
    isSeaPlanePoint,
} from '../../src/game/battlefield/continuousPathfinding.js';
import {
    dispatchSandboxSupplyConvoy,
    stepSandboxLogistics,
} from '../../src/game/battlefield/sandboxLogistics.js';
import { ensureFactionTransportFleet } from '../../src/game/battlefield/transportFleet.js';
import { CRISIS_TYPES } from '../../src/game/crisisCatalog.js';
import { ACTION_TYPES } from '../../src/game/constants.js';
import { executeStrategicDirective } from '../../src/game/battlefield/tacticalDoctrineCoordinator.js';
import { escalateHostilitiesToWar } from '../../src/game/diplomacySystem.js';

function createPixelSandboxState(seed = 'batch_b_verify_seed', eraIndex = 3, archetype = 'continental') {
    const eraIdList = [ERA_IDS.PRIMITIVE, ERA_IDS.CLASSICAL, ERA_IDS.INDUSTRIAL, ERA_IDS.MODERN, ERA_IDS.SILICON];
    const engine = new RealtimeSimulationEngine();
    const raw = createInitialGameState(
        [
            { name: '蓝穹联邦', isHuman: true },
            { name: '赤铁帝国', isHuman: false },
            { name: '星盟共和', isHuman: false },
        ],
        {
            startMode: 'PROCEDURAL_CAMPAIGN',
            mapSeed: seed,
            archetype,
            regionCount: 44,
            frontierFounding: true,
            pixelSandbox: true,
            startingEra: eraIdList[eraIndex] || ERA_IDS.MODERN,
        },
    );
    const state = engine.initializeState(raw);
    ensureWorldSites(state);
    return state;
}

function setMutualWar(state, fidA, fidB) {
    escalateHostilitiesToWar(state, fidA, fidB, { reason: 'test_war' });
}

function countFactionSovereigntyCells(state, factionId) {
    const field = state.sovereigntyField;
    const grid = decodeOwnerGrid(field);
    const slot = getSlotForFaction(field, factionId);
    if (!grid || !slot) return 0;
    let count = 0;
    for (let i = 0; i < grid.length; i += 1) {
        if (grid[i] === slot) count += 1;
    }
    return count;
}

test('1. 公路车辆绝不下水：海岸/跨岛场景下发车、追随渡海撤离军团与返场全程零海格', () => {
    const state = createPixelSandboxState('dry_roads_island_check', 1, 'archipelago');
    const sim = new BattlefieldSimulation({ seed: 101 });
    sim.seedInitialArmies(state);

    const fids = Object.keys(state.factions);
    const fid = fids[0];
    const fleet = ensureFactionTransportFleet(sim, fid);
    fleet.road.total = 4;

    const cities = Object.values(state.worldSites.byId).filter(
        (s) => s && s.ownerFactionId === fid && s.kind === WORLD_SITE_KINDS.CITY && s.status !== 'ruined',
    );
    assert.ok(cities.length >= 1, '应至少有 1 座己方主城');
    const cap = cities[0];

    // 建造一座已完工停车场
    const [poolX, poolY] = clampToPassablePlanePoint(state.campaignMap, cap.planeX + 0.015, cap.planeY + 0.010, 20, { minMountainDist: 1, minSeaDist: 1 });
    const poolSite = {
        id: 'site:test_motor_pool_dry',
        kind: WORLD_SITE_KINDS.MOTOR_POOL,
        name: '测试车马驿站',
        planeX: poolX,
        planeY: poolY,
        ownerFactionId: fid,
        status: 'operational',
        wasOperational: true,
        hp: 280,
        maxHp: 280,
        level: 1,
    };
    state.worldSites.byId[poolSite.id] = poolSite;
    state.worldSites.revision += 1;

    // 1a) 在另一海域点发起 mode:'road' 运输应被拒绝或绝不跨水
    let seaPoint = null;
    for (let gy = 10; gy < 140 && !seaPoint; gy += 4) {
        for (let gx = 10; gx < 230 && !seaPoint; gx += 4) {
            const px = (gx + 0.5) / 240;
            const py = (gy + 0.5) / 150;
            if (isSeaPlanePoint(state.campaignMap, px, py)) {
                // 找一个隔着海的远岸陆地点
                const oppX = Math.max(0.05, Math.min(0.95, cap.planeX + (px - cap.planeX) * 2.2));
                const oppY = Math.max(0.05, Math.min(0.95, cap.planeY + (py - cap.planeY) * 2.2));
                if (isPassablePlanePoint(state.campaignMap, oppX, oppY)) {
                    const landTry = findContinuousLandPath(state.campaignMap, cap.planeX, cap.planeY, oppX, oppY);
                    if (!landTry.ok) {
                        seaPoint = { sea: [px, py], remoteIsland: [oppX, oppY] };
                    }
                }
            }
        }
    }
    if (seaPoint) {
        const crossRes = dispatchSandboxSupplyConvoy(sim, state, fid, {
            originX: cap.planeX,
            originY: cap.planeY,
            targetX: seaPoint.remoteIsland[0],
            targetY: seaPoint.remoteIsland[1],
            mode: 'road',
            purpose: 'supply',
        });
        assert.equal(crossRes.ok, false, '跨海岛屿绝不能以 road 模式直发车辆！');
    }

    // 1b) 同岛合法发车后，即使追踪的军团长突然跳到海面或隔海岛屿，货车也绝不下水！
    let landTarget = null;
    for (let a = 0; a < 16 && !landTarget; a += 1) {
        const ang = (a * Math.PI * 2) / 16;
        const candX = Math.max(0.05, Math.min(0.95, cap.planeX + Math.cos(ang) * 0.05));
        const candY = Math.max(0.05, Math.min(0.95, cap.planeY + Math.sin(ang) * 0.05));
        if (isPassablePlanePoint(state.campaignMap, candX, candY)) {
            const p = findContinuousLandPath(state.campaignMap, cap.planeX, cap.planeY, candX, candY);
            if (p.ok && p.waypoints.length >= 2) landTarget = [candX, candY];
        }
    }
    assert.ok(landTarget, '应能找到同岛陆路可达目标');

    const capUnit = sim.spawnUnit({
        factionId: fid,
        role: BATTLEFIELD_ROLES.CAPTAIN,
        x: landTarget[0],
        y: landTarget[1],
        campaignMap: state.campaignMap,
    });
    sim.corpsById.set(999, {
        id: 999,
        factionId: fid,
        factionIdx: sim.registerFaction(fid),
        name: '测试跨海团',
        captainIdx: capUnit,
        orderType: 'assault',
        state: 'advancing',
        targetX: landTarget[0],
        targetY: landTarget[1],
        unitCount: 5,
        initialUnitCount: 5,
        countsByRole: { captain: 1 },
    });

    const roadRes = dispatchSandboxSupplyConvoy(sim, state, fid, {
        originX: cap.planeX,
        originY: cap.planeY,
        targetX: landTarget[0],
        targetY: landTarget[1],
        corpsId: 999,
        mode: 'road',
        purpose: 'supply',
    });
    assert.equal(roadRes.ok, true, `同岛公路发车应成功，实际: ${roadRes.error}`);

    // 模拟队长登船进入深海！
    if (seaPoint) {
        sim.embarkedFerryId[capUnit] = 888;
        sim.x[capUnit] = seaPoint.sea[0];
        sim.y[capUnit] = seaPoint.sea[1];
    }

    let waterViolations = 0;
    for (let step = 0; step < 300; step += 1) {
        stepSandboxLogistics(sim, state, 0.05);
        for (let ci = 0; ci < sim.convoys.length; ci += 1) {
            const cv = sim.convoys[ci];
            if (cv.mode === 'road') {
                if (isSeaPlanePoint(state.campaignMap, cv.x, cv.y)) {
                    waterViolations += 1;
                }
            }
        }
    }
    assert.equal(waterViolations, 0, '任何 road 模式车辆在全部行驶阶段都严禁落入任何海域像素！');
});

test('2 & 3. 士兵主动强攻邻近敌对建筑将其打爆，建筑毁灭后对应势力范围立即收缩回退', () => {
    const state = createPixelSandboxState('site_aggro_and_territory_shrink', 3);
    const sim = new BattlefieldSimulation({ seed: 202 });
    const fids = Object.keys(state.factions);
    const attFid = fids[0];
    const defFid = fids[1];
    setMutualWar(state, attFid, defFid);

    const defCities = Object.values(state.worldSites.byId).filter(
        (s) => s && s.ownerFactionId === defFid && s.kind === WORLD_SITE_KINDS.CITY,
    );
    const defCity = defCities[0];
    assert.ok(defCity, '防守方应有初始主城');

    // 隔离地面寻路和建筑受损测试，保留守军的自动出击给空战回归。
    for (const site of Object.values(state.worldSites.byId)) {
        if (site.ownerFactionId === defFid && site.kind === WORLD_SITE_KINDS.AIRBASE) delete state.worldSites.byId[site.id];
    }

    // 在防守方外围荒野处放置一座独立前哨要塞（距主城足够远，拥有独立外扩领土！）
    let outpostSpot = null;
    for (let a = 0; a < 24 && !outpostSpot; a += 1) {
        const ang = (a * Math.PI * 2) / 24;
        const px = Math.max(0.08, Math.min(0.92, defCity.planeX + Math.cos(ang) * 0.11));
        const py = Math.max(0.08, Math.min(0.92, defCity.planeY + Math.sin(ang) * 0.11));
        if (isPassablePlanePoint(state.campaignMap, px, py) && !isSeaPlanePoint(state.campaignMap, px, py)) {
            outpostSpot = [px, py];
        }
    }
    assert.ok(outpostSpot, '应能找到外围平地放置测试建筑');

    const outpostId = 'site:enemy_forward_barracks_test';
    state.worldSites.byId[outpostId] = {
        id: outpostId,
        kind: WORLD_SITE_KINDS.BARRACKS,
        name: '前沿测试兵营',
        planeX: outpostSpot[0],
        planeY: outpostSpot[1],
        ownerFactionId: defFid,
        status: 'operational',
        wasOperational: true,
        hp: 190,
        maxHp: 280,
        level: 1,
    };
    state.worldSites.revision += 1;
    syncSovereigntyFromWorldSites(state);

    const cellsWithOutpost = countFactionSovereigntyCells(state, defFid);
    const revBeforeDestroy = state.sovereigntyField.revision;

    // 在距该敌方建筑 0.048 处（超出普通 0.023 步枪射程，但在 0.076 主动强攻感知圈内！）生成进攻步兵小队
    let spawnSpot = null;
    for (let a = 0; a < 16 && !spawnSpot; a += 1) {
        const ang = (a * Math.PI * 2) / 16;
        const sx = outpostSpot[0] + Math.cos(ang) * 0.046;
        const sy = outpostSpot[1] + Math.sin(ang) * 0.046;
        if (isPassablePlanePoint(state.campaignMap, sx, sy)) {
            const p = findContinuousLandPath(state.campaignMap, sx, sy, outpostSpot[0], outpostSpot[1]);
            if (p.ok) spawnSpot = [sx, sy];
        }
    }
    assert.ok(spawnSpot, '应能在邻近 0.046 处放置进攻步兵');

    for (let k = 0; k < 8; k += 1) {
        sim.spawnUnit({
            factionId: attFid,
            role: k < 6 ? BATTLEFIELD_ROLES.RIFLEMAN : BATTLEFIELD_ROLES.ROCKET_TROOPER,
            x: spawnSpot[0] + (k % 3) * 0.002,
            y: spawnSpot[1] + Math.floor(k / 3) * 0.002,
            orderMode: UNIT_ORDER_MODES.LOOSE_PATROL,
            campaignMap: state.campaignMap,
            eraIndex: 3,
        });
    }
    sim.seeded = true;

    // 低准度下仍需在原 18 秒窗口内产生实际伤害，随后持续行动至设施被摧毁。
    const startHp = state.worldSites.byId[outpostId].hp;
    for (let step = 0; step < 900; step += 1) {
        sim.advance(0.05, state);
        if (step === 359) assert.ok(state.worldSites.byId[outpostId].hp < startHp);
        if (state.worldSites.byId[outpostId]?.status === 'ruined') break;
    }

    const ruinedSite = state.worldSites.byId[outpostId];
    assert.equal(ruinedSite.status, 'ruined', `邻近士兵应主动抵近集火并摧毁建筑，剩余耐久 ${ruinedSite.hp}/${startHp}`);
    assert.equal(ruinedSite.hp, 0, '被毁建筑 HP 应归零');
    assert.equal(ruinedSite.ownerFactionId, null, '被毁建筑应失去原势力归属');

    // 验证势力范围即刻缩小回去！
    const cellsAfterDestroy = countFactionSovereigntyCells(state, defFid);
    assert.ok(
        state.sovereigntyField.revision > revBeforeDestroy,
        `建筑被打爆后 sovereigntyField.revision 必须递增（前 ${revBeforeDestroy} / 后 ${state.sovereigntyField.revision}）`,
    );
    assert.ok(
        cellsAfterDestroy < cellsWithOutpost,
        `建筑被打爆后原势力领土格数必须明显收缩回去（前 ${cellsWithOutpost} 格 -> 后 ${cellsAfterDestroy} 格）`,
    );

    // 二次直接调用 damageWorldSite 销毁主城也必须立即收缩领土
    const revBeforeCity = state.sovereigntyField.revision;
    const cellsBeforeCity = countFactionSovereigntyCells(state, defFid);
    const dmgRes = damageWorldSite(state, defCity.id, 99999, { attackerFactionId: attFid });
    assert.equal(dmgRes.destroyed, true);
    assert.ok(state.sovereigntyField.revision > revBeforeCity, '主城被毁后主权 revision 应递增');
    assert.ok(countFactionSovereigntyCells(state, defFid) < cellsBeforeCity, '主城被毁后势力范围应显著回缩');
});

test('4 & 5. 彻底移除补给线断补概念 + 全单位随机独特名字 + 点击查详快照', () => {
    const state = createPixelSandboxState('names_and_no_supply_lines', 3);
    const sim = new BattlefieldSimulation({ seed: 303 });
    sim.seedInitialArmies(state);

    // 验证所有存活个体都拥有非空且 100% 唯一的随机名字！
    const names = [];
    const uids = new Set();
    let sampleIdx = -1;
    for (let i = 0; i < sim.capacity; i += 1) {
        if (!sim.alive[i]) continue;
        if (sampleIdx < 0 && sim.role[i] === BATTLEFIELD_ROLES.RIFLEMAN) sampleIdx = i;
        assert.ok(typeof sim.unitName[i] === 'string' && sim.unitName[i].length >= 2, `单位 #${i} 必须拥有随机名字`);
        names.push(sim.unitName[i]);
        uids.add(sim.unitUid[i]);
    }
    assert.ok(names.length >= 60, '初始应有大量活体单位');
    assert.equal(new Set(names).size, names.length, '所有个体名字必须 100% 唯一不重名！');
    assert.equal(uids.size, names.length, '所有个体 UID 必须 100% 唯一！');

    // 验证点击拾取与详细属性状态快照
    assert.ok(sampleIdx >= 0);
    const picked = sim.pickUnitAtPlane(sim.x[sampleIdx], sim.y[sampleIdx], 0.015);
    assert.ok(picked && picked.unitIdx === sampleIdx && picked.unitUid === sim.unitUid[sampleIdx]);
    assert.equal(sim.findUnitIdxByUid(picked.unitUid), sampleIdx);

    const detail = sim.getUnitDetailSnapshot(sampleIdx, state);
    assert.equal(detail.name, sim.unitName[sampleIdx]);
    assert.ok(detail.maxHp > 0 && detail.hp > 0);
    assert.ok(detail.hitRatePct > 0 && detail.hitRatePct < 50);
    assert.equal(detail.tensionPct, 0);
    assert.equal(detail.hesitating, false);
    assert.ok(typeof detail.weaponKind === 'string' && detail.weaponKind.length > 0);

    // 把一名士兵放到敌国/荒野最远处跑 3 秒，验证绝不触发抽象合围断补！
    const remoteFid = Object.keys(state.factions)[0];
    const farSoldier = sim.spawnUnit({
        factionId: remoteFid,
        role: BATTLEFIELD_ROLES.RIFLEMAN,
        x: 0.92,
        y: 0.92,
        campaignMap: state.campaignMap,
    });
    sim.morale[farSoldier] = 0.85;
    for (let step = 0; step < 60; step += 1) {
        sim.advance(0.05, state);
    }
    assert.equal(sim.encircled[farSoldier], 0, '移除补给线后，偏远野外单位 encircled 必须始终为 0');
    assert.ok(sim.morale[farSoldier] >= 0.85, '移除补给线后，非交火野外单位不得因断补扣士气');
    const summary = sim.buildSummarySnapshot();
    assert.equal(summary.encircledTotal, 0, '全局 encircledTotal 必须为 0');
});

test('6. 丧尸强化：活体单位被攻击一次即刻感染转化，旁观者不受波及，封闭装甲载具免疫感染', () => {
    assert.ok(CRISIS_TYPES.ZOMBIE_OUTBREAK, 'CRISIS_TYPES 必须注册 ZOMBIE_OUTBREAK 全球危机');
    assert.equal(ZOMBIE_BALANCE.bitesToTurn, 1, '强化后的丧尸必须满足被攻击 1 次即感染转化');
    const zSpec = getEraRoleSpec(BATTLEFIELD_ROLES.ZOMBIE, 3);
    const rSpec = getEraRoleSpec(BATTLEFIELD_ROLES.RIFLEMAN, 3);
    assert.ok(zSpec.speed > rSpec.speed, `强化后的丧尸移速(${zSpec.speed})应快于普通步兵(${rSpec.speed})`);
    assert.ok(zSpec.hp >= 130, `强化后的丧尸血量(${zSpec.hp})应明显增强 (>=130)`);

    const state = createPixelSandboxState('zombie_global_crisis_test', 3);
    const sim = new BattlefieldSimulation({ seed: 404 });
    sim.seedInitialArmies(state);

    const fid0 = Object.keys(state.factions)[0];
    const rejected = executeStrategicDirective(sim, state, fid0, {
        type: ACTION_TYPES.SANDBOX_TRIGGER_ZOMBIE_OUTBREAK,
    });
    assert.equal(rejected.ok, false);
    const res = sim.triggerZombieOutbreak(state, { createCrisisState: true });
    assert.equal(res.ok, true, '触发全球丧尸事件应成功');
    assert.ok(res.mutatedCount > 0 && res.mutatedCount <= ZOMBIE_BALANCE.outbreakMax);
    assert.equal(state.activeCrisis?.id, 'ZOMBIE_OUTBREAK', '应激活 ZOMBIE_OUTBREAK 全球危机状态');

    const arena = { ...state, worldSites: { ...state.worldSites, byId: {} } };
    const cleanSim = new BattlefieldSimulation({ seed: 405 });
    cleanSim.seeded = true;
    const anchor = Object.values(state.worldSites.byId).find((s) => s && s.kind === WORLD_SITE_KINDS.CITY && s.ownerFactionId === fid0);
    const [bx, by] = clampToPassablePlanePoint(state.campaignMap, anchor.planeX, anchor.planeY, 20, { minMountainDist: 2, minSeaDist: 2 });

    const zIdx = cleanSim.spawnUnit({
        factionId: ZOMBIE_FACTION_ID,
        role: BATTLEFIELD_ROLES.ZOMBIE,
        x: bx,
        y: by,
        campaignMap: state.campaignMap,
    });
    const victimSoldier = cleanSim.spawnUnit({
        factionId: fid0,
        role: BATTLEFIELD_ROLES.RIFLEMAN,
        x: bx + 0.0003,
        y: by,
        campaignMap: state.campaignMap,
    });
    const victimOrigName = cleanSim.unitName[victimSoldier];
    const bystander = cleanSim.spawnUnit({ factionId: fid0, role: BATTLEFIELD_ROLES.RIFLEMAN, x: bx - 0.006, y: by, campaignMap: state.campaignMap });
    cleanSim.attackCooldown[zIdx] = 0;
    cleanSim.attackCooldown[victimSoldier] = 60;
    cleanSim.attackCooldown[bystander] = 60;

    // 仅 1 次攻击，被咬士兵必须当场感染转化为丧尸，远端旁观者不受影响！
    cleanSim.advance(0.05, arena);
    assert.equal(cleanSim.role[victimSoldier], BATTLEFIELD_ROLES.ZOMBIE, '活体士兵被丧尸攻击一次应立即感染转化');
    assert.equal(cleanSim.factionIds[cleanSim.factionIdx[victimSoldier]], ZOMBIE_FACTION_ID);
    assert.equal(cleanSim.unitName[victimSoldier], `${victimOrigName}（丧尸）`, '被感染士兵应保留原独特名并附带（丧尸）标识');
    assert.equal(cleanSim.infectedCount[zIdx], 1);
    assert.equal(cleanSim.attackCooldown[victimSoldier], Math.fround(ZOMBIE_BALANCE.newlyTurnedCooldownSec));
    assert.equal(cleanSim.role[bystander], BATTLEFIELD_ROLES.RIFLEMAN, '未被咬到的旁观者不得误感染');

    // 古典重骑兵（非封闭钢铁载具）被咬一次同样立即感染转化
    const cavSim = new BattlefieldSimulation({ seed: 4051 });
    cavSim.seeded = true;
    const zCav = cavSim.spawnUnit({ factionId: ZOMBIE_FACTION_ID, role: BATTLEFIELD_ROLES.ZOMBIE, x: bx, y: by, campaignMap: state.campaignMap });
    const victimCav = cavSim.spawnUnit({ factionId: fid0, role: BATTLEFIELD_ROLES.TANK, eraIndex: 1, x: bx + 0.0006, y: by, campaignMap: state.campaignMap });
    cavSim.attackCooldown[zCav] = 0;
    cavSim.attackCooldown[victimCav] = 60;
    cavSim.advance(0.05, arena);
    assert.equal(cavSim.role[victimCav], BATTLEFIELD_ROLES.ZOMBIE, '古典骑兵非封闭装甲载具，被丧尸咬一次也应立即感染转化');

    // 现代封闭主战坦克免疫瞬时感染，仅承受减免后的扑咬伤害
    const tankSim = new BattlefieldSimulation({ seed: 406 });
    tankSim.seeded = true;
    const zTankHunter = tankSim.spawnUnit({
        factionId: ZOMBIE_FACTION_ID,
        role: BATTLEFIELD_ROLES.ZOMBIE,
        x: bx,
        y: by,
        campaignMap: state.campaignMap,
    });
    const victimTank = tankSim.spawnUnit({
        factionId: fid0,
        role: BATTLEFIELD_ROLES.TANK,
        x: bx + 0.0013,
        y: by,
        campaignMap: state.campaignMap,
    });
    tankSim.attackCooldown[zTankHunter] = 0;
    tankSim.attackCooldown[victimTank] = 60;
    const tankHp = tankSim.hp[victimTank];
    tankSim.advance(0.05, arena);
    assert.equal(tankSim.alive[victimTank], 1);
    assert.ok(
        Math.abs((tankHp - tankSim.hp[victimTank]) - zSpec.damage * ZOMBIE_BALANCE.vehicleDamageMultiplier) < 0.01,
        `坦克受丧尸扑咬掉血应匹配 vehicleDamageMultiplier，实际=${tankHp - tankSim.hp[victimTank]}`,
    );
    assert.equal(tankSim.getUnitDetailSnapshot(victimTank, arena).infectionBites, 0);
    assert.equal(tankSim.countFactionUnits(ZOMBIE_FACTION_ID), 1);

    // 验证丧尸被子弹击中产生轻微物理击退！
    const kbSim = new BattlefieldSimulation({ seed: 407 });
    kbSim.seeded = true;
    const zTarget = kbSim.spawnUnit({
        factionId: ZOMBIE_FACTION_ID,
        role: BATTLEFIELD_ROLES.ZOMBIE,
        x: bx,
        y: by,
        campaignMap: state.campaignMap,
    });
    const xBeforeHit = kbSim.x[zTarget];
    kbSim.applyUnitKnockback(zTarget, 1, 0, 0.012);
    assert.ok(kbSim.knockbackX[zTarget] > 0.005, '施加击退冲量后 knockbackX 应生效');
    kbSim.advance(0.05, state);
    assert.ok(kbSim.x[zTarget] > xBeforeHit, '丧尸受击后应沿击退方向略微后移！');
    assert.equal(isSeaPlanePoint(state.campaignMap, kbSim.x[zTarget], kbSim.y[zTarget]), false, '击退严禁将丧尸推入水域');
});

test('步兵小队能用普通战斗 AI 击退正在逼近的丧尸', () => {
    const state = createPixelSandboxState('zombie_ranged_defense', 3);
    state.worldSites = { ...state.worldSites, byId: {} };
    const sim = new BattlefieldSimulation({ seed: 408 });
    sim.seeded = true;
    const raster = getBaseMapRaster(state.campaignMap);
    const stand = raster.regionGrid.findIndex((region, i) => region >= 0 && raster.mountainDist[i] > 4 && raster.seaDist[i] > 4);
    assert.ok(stand >= 0);
    const x = (stand % raster.width + 0.5) / raster.width;
    const y = (Math.floor(stand / raster.width) + 0.5) / raster.height;
    for (let i = 0; i < 5; i += 1) {
        sim.spawnUnit({
            factionId: 'faction_1', role: BATTLEFIELD_ROLES.RIFLEMAN, eraIndex: 3, exactPosition: true,
            x: x + 0.0015 * (i % 2), y: y + (i - 2) * 0.0015,
        });
    }
    for (let i = 0; i < 2; i += 1) {
        sim.spawnUnit({
            factionId: ZOMBIE_FACTION_ID, role: BATTLEFIELD_ROLES.ZOMBIE, eraIndex: 3, exactPosition: true,
            x: x + 0.014, y: y + i * 0.003,
        });
    }
    for (let i = 0; i < 200 && sim.countFactionUnits(ZOMBIE_FACTION_ID) > 0; i += 1) sim.advance(0.05, state);
    assert.equal(sim.countFactionUnits(ZOMBIE_FACTION_ID), 0);
    assert.ok(sim.countFactionUnits('faction_1') >= 4);
});

test('7. 已经损坏（HP<50%）或化为废墟的建筑绝不产生领土范围，修复后重新恢复领土', () => {
    const state = createPixelSandboxState('damaged_ruined_no_territory_01', 3);
    const fid = Object.keys(state.factions)[0];
    const cap = Object.values(state.worldSites.byId).find((s) => s && s.ownerFactionId === fid && s.kind === WORLD_SITE_KINDS.CITY);
    assert.ok(cap);

    // 1. 在远离主城的独立空地放置一座前哨兵营
    let isolatedSpot = null;
    for (let a = 0; a < 24 && !isolatedSpot; a += 1) {
        const ang = (a * Math.PI * 2) / 24;
        const px = Math.max(0.08, Math.min(0.92, cap.planeX + Math.cos(ang) * 0.14));
        const py = Math.max(0.08, Math.min(0.92, cap.planeY + Math.sin(ang) * 0.14));
        if (isPassablePlanePoint(state.campaignMap, px, py) && !isSeaPlanePoint(state.campaignMap, px, py)) {
            isolatedSpot = [px, py];
        }
    }
    assert.ok(isolatedSpot);
    const baseCellsWithoutOutpost = countFactionSovereigntyCells(state, fid);

    const siteId = 'site:damaged_territory_guard_test';
    state.worldSites.byId[siteId] = {
        id: siteId,
        kind: WORLD_SITE_KINDS.BARRACKS,
        name: '损坏领土测试兵营',
        planeX: isolatedSpot[0],
        planeY: isolatedSpot[1],
        ownerFactionId: fid,
        status: 'operational',
        wasOperational: true,
        hp: 300,
        maxHp: 300,
        level: 1,
    };
    state.worldSites.revision += 1;
    syncSovereigntyFromWorldSites(state);
    const cellsWhenHealthy = countFactionSovereigntyCells(state, fid);
    assert.ok(cellsWhenHealthy > baseCellsWithoutOutpost + 15, '完好建筑应正常产生独立领土范围');
    assert.equal(canSiteProjectTerritory(state.worldSites.byId[siteId]), true);

    // 2. 将建筑打伤至低于 50% 血量（HP 300 -> 110）：已经损坏的建筑必须立即失去领土范围！
    const dmgHeavy = damageWorldSite(state, siteId, 190, { attackerFactionId: Object.keys(state.factions)[1] });
    assert.equal(dmgHeavy.ok, true);
    assert.equal(dmgHeavy.destroyed, false);
    assert.equal(canSiteProjectTerritory(state.worldSites.byId[siteId]), false);
    const cellsWhenDamaged = countFactionSovereigntyCells(state, fid);
    assert.equal(
        cellsWhenDamaged,
        baseCellsWithoutOutpost,
        `已经损坏（HP<50%）的建筑绝不能再产生任何领土范围（期望 ${baseCellsWithoutOutpost} 格，实际 ${cellsWhenDamaged} 格）`,
    );

    // 3. 工人抢修恢复至 >= 50% 后重新恢复领土范围
    applyWorkerProgressToSite(state, siteId, { mode: 'repair', power: 1.2, workerFactionId: fid });
    assert.equal(canSiteProjectTerritory(state.worldSites.byId[siteId]), true);
    assert.equal(countFactionSovereigntyCells(state, fid), cellsWhenHealthy, '建筑修复后应准确恢复原有领土范围');

    // 4. 彻底摧毁为废墟后同样 0 领土，且与纯净全量重算 100% 逐格一致
    damageWorldSite(state, siteId, 9999, { attackerFactionId: Object.keys(state.factions)[1] });
    assert.equal(state.worldSites.byId[siteId].status, 'ruined');
    assert.equal(canSiteProjectTerritory(state.worldSites.byId[siteId]), false);
    assert.equal(countFactionSovereigntyCells(state, fid), baseCellsWithoutOutpost, '废墟建筑绝不能产生任何领土范围');
});

test('8. 投石器巨石落地传出弹种、着地表面和来向，并触发专属碎石扬尘', () => {
    const state = createPixelSandboxState('boulder_impact_vfx_fix_01', 1);
    const sim = new BattlefieldSimulation({ seed: 808 });
    sim.seeded = true;
    const f0 = sim.registerFaction('faction_1');
    const pIdx = sim.projectiles.fireForUnit({
        role: BATTLEFIELD_ROLES.ARTILLERY,
        unitEra: 1, // 古典投石车 -> weaponKind: 'boulder' -> PROJECTILE_KINDS.BOULDER
        factionIdx: f0,
        startX: 0.45,
        startY: 0.45,
        targetX: 0.48,
        targetY: 0.45,
    });
    assert.ok(pIdx >= 0);
    assert.equal(sim.projectiles.kind[pIdx], PROJECTILE_KINDS.BOULDER, '古典时代炮兵应发射巨石 BOULDER');
    const flightYaw = Math.atan2(sim.projectiles.vx[pIdx], sim.projectiles.vy[pIdx]);

    // 推进弹道直至巨石落地引爆溅射
    for (let step = 0; step < 80 && sim.projectiles.alive[pIdx]; step += 1) {
        sim.projectiles.step(0.05, sim, state);
    }
    assert.equal(sim.projectiles.alive[pIdx], 0, '巨石应已落地结算');

    const spawnedKinds = [];
    let contact = -1;
    for (let m = 0; m < sim.projectiles.maxImpacts; m += 1) {
        if (!sim.projectiles.impAlive[m]) continue;
        spawnedKinds.push(sim.projectiles.impKind[m]);
        if (sim.projectiles.impKind[m] === IMPACT_KINDS.BOULDER_IMPACT) contact = m;
    }
    assert.ok(
        spawnedKinds.includes(IMPACT_KINDS.BOULDER_IMPACT),
        `投石器巨石落地必须生成 IMPACT_KINDS.BOULDER_IMPACT，实际生成: ${JSON.stringify(spawnedKinds)}`,
    );
    assert.equal(
        spawnedKinds.includes(IMPACT_KINDS.MELEE_CLASH),
        false,
        '投石器巨石落地严禁触发近战刀光 IMPACT_KINDS.MELEE_CLASH！',
    );
    assert.equal(
        spawnedKinds.includes(IMPACT_KINDS.ARTILLERY_BLAST),
        false,
        '投石器巨石落地不应触发火药炮弹爆燃 IMPACT_KINDS.ARTILLERY_BLAST！',
    );
    assert.equal(sim.projectiles.impProjectileKind[contact], PROJECTILE_KINDS.BOULDER);
    assert.ok([IMPACT_SURFACES.TERRAIN, IMPACT_SURFACES.WATER].includes(sim.projectiles.impSurface[contact]));
    assert.ok(Math.abs(sim.projectiles.impYaw[contact] - flightYaw) < 0.0001);
});

test('9. 一体化构造山脉与连续高度场：生成具明确走向的主脊、支脉、气候寒冷场与无二值断层高程过渡', () => {
    const state = createPixelSandboxState('tectonic_unified_terrain_01', 0);
    const raster = getBaseMapRaster(state.campaignMap);
    assert.ok(raster.mountainCellCount > 20, '应生成有效构造山脉核心');
    assert.ok(raster.mountainRatio <= 0.105, `山脉占比应保持合理上限以内，实际 ${raster.mountainRatio}`);
    assert.ok(Array.isArray(raster.mountainRanges) && raster.mountainRanges.length >= 2, '应输出主山脉构造走向元数据');
    const totalSpurs = raster.mountainRanges.reduce((acc, rg) => acc + (rg.spurCount || 0), 0);
    assert.ok(totalSpurs >= 2, `主山脉应衍生多条斜向支脉，实际支脉数=${totalSpurs}`);
    assert.equal(raster.climateColdGrid?.length, raster.width * raster.height, '应输出气候寒冷度场控制雪线');
    assert.equal(raster.foothillField?.length, raster.width * raster.height, '应输出连续山麓影响场');

    let minPlain = Infinity;
    let maxPeak = 0;
    let maxCold = 0;
    let minCold = 1;
    let foothillCells = 0;
    for (let i = 0; i < raster.elevationGrid.length; i += 1) {
        if (raster.regionGrid[i] < 0) continue;
        const e = raster.elevationGrid[i];
        assert.ok(Number.isFinite(e) && e > 0, `陆地高程必须为正有限值，发现 ${e}`);
        const c = raster.climateColdGrid[i];
        assert.ok(Number.isFinite(c) && c >= 0 && c <= 1, `气候寒冷度必须在 [0,1]，发现 ${c}`);
        if (c > maxCold) maxCold = c;
        if (c < minCold) minCold = c;
        if (e > maxPeak) maxPeak = e;
        if (!raster.mountainMask[i]) {
            if (e < minPlain) minPlain = e;
            if (raster.foothillField[i] > 0.25 && e > 0.72) foothillCells += 1;
        }
    }
    assert.ok(maxPeak > 2.4, `主山峰高程应有明显起伏层次，实际 maxPeak=${maxPeak}`);
    assert.ok(foothillCells > 100, `山麓过渡带应平滑延伸至可通行陆地，实际 foothillCells=${foothillCells}`);
    assert.ok(maxCold - minCold > 0.2, '气候寒冷度场应具有纬度/区域差异，避免全图无差别积雪');
});
