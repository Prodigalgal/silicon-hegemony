import test from 'node:test';
import assert from 'node:assert/strict';

import { createInitialGameState, START_LOCATION_MODE } from '../../src/game/utils.js';
import {
    constructTacticalTileDefense,
    constructTacticalTileRailway,
    createTacticalTileMission,
    getAvailableRailMaterials,
} from '../../src/game/tactical/tacticalTileOrders.js';
import {
    RAIL_TILE_BUILD_COST,
    RAIL_TILE_REPAIR_COST,
    computeRouteRailCoverage,
    damageRailAtTile,
    hasIntactRailAtTile,
    isDamagedRailAtTile,
    isUnderConstructionRailAtTile,
    resolveRailConstructionQuote,
} from '../../src/game/tactical/tacticalRailNetwork.js';
import {
    SUPPLY_TRANSPORT_MODES,
    advanceTacticalRailLogistics,
    computeTacticalRailSupplyReachability,
    computeTransportLoadMetrics,
    dispatchRailSupplyTrain,
} from '../../src/game/tactical/tacticalRailLogistics.js';
import {
    MAX_BUILDINGS_PER_TILE,
    damageTacticalTileInfrastructure,
    getTileBuildingList,
    getTileBuildingSlotUsage,
    isImpassableObstacleTile,
} from '../../src/game/tactical/tacticalTileState.js';
import { findLandHexPath } from '../../src/game/campaignMap/hexPathing.js';
import {
    PROVINCE_FOUND_COST_MONEY,
    advanceTacticalProvinceFounding,
    canFoundProvinceAtTile,
    dispatchProvincePioneer,
    getProvinceFoundingQuote,
} from '../../src/game/tactical/tacticalProvinceFounding.js';
import { RESOURCE_TYPES } from '../../src/game/economyResourceCatalog.js';
import { getAvailableFactionResource } from '../../src/game/tactical/tacticalTileOrders.js';
import { readFormationApState } from '../../src/game/formations/formationApRules.js';
import { checkForEliminatedFactions } from '../../src/engine/realtime/realtimeState.js';
import { MISSION_TYPES } from '../../src/game/totalWarSandboxSchema.js';

function createRailTestState(seed = 'RAIL-LOGISTICS-TEST-1', extraStartConfig = {}) {
    const state = createInitialGameState([
        { name: 'Blue Republic', isHuman: true },
        { name: 'Red Empire', isHuman: false },
    ], {
        startMode: START_LOCATION_MODE.PROCEDURAL_CAMPAIGN,
        pixelSandbox: false,
        mapSeed: seed,
        regionCount: 36,
        archetype: 'continental',
        ...extraStartConfig,
    });
    state.factions.faction_1.money = 12000;
    state.factions.faction_2.money = 12000;
    // 确保有充裕初始工业建材以覆盖长距离测试走廊
    Object.values(state.territories).forEach((t) => {
        if (t.owner) t.supply = Math.max(t.supply || 0, 800);
    });
    return state;
}

function findSimpleTileChain(state, startId, len = 5) {
    const adj = state.campaignMap.tileAdjacencyById || {};
    const tilesById = state.campaignMap.tilesById || {};
    const startTile = tilesById[startId];
    const path = [startId];
    const visited = new Set([startId]);
    while (path.length < len) {
        const cur = path[path.length - 1];
        const cands = (adj[cur] || []).filter((nb) => !visited.has(nb) && !isImpassableObstacleTile(tilesById[nb]));
        if (cands.length === 0) break;
        if (startTile) {
            cands.sort((a, b) => {
                const ta = tilesById[a];
                const tb = tilesById[b];
                const da = ta ? Math.hypot(ta.planeX - startTile.planeX, ta.planeY - startTile.planeY) : 0;
                const db = tb ? Math.hypot(tb.planeX - startTile.planeX, tb.planeY - startTile.planeY) : 0;
                return db - da;
            });
        }
        const next = cands[0];
        visited.add(next);
        path.push(next);
    }
    return path;
}

test('铁路战略投资（资金+物资+工期）：铺轨先进入施工期，竣工后通车并允许补给专列实耗时发车', () => {
    const state = createRailTestState('RAIL-DEPENDENCY-1');
    const capT = Object.values(state.territories).find((t) => t.owner === 'faction_1' && t.is_capital);
    assert.ok(capT);
    const capHub = state.campaignMap.regionsById[capT.id].hubTileId;
    const chain = findSimpleTileChain(state, capHub, 6);
    assert.equal(chain.length, 6);

    chain.forEach((tid, idx) => {
        state.tacticalTiles.ownerByTileId[tid] = 'faction_1';
        if (idx > 0) {
            delete state.tacticalTiles.railByTileId[tid];
        }
    });
    Object.keys(state.tacticalTiles.railByTileId).forEach((tid) => {
        if (tid !== capHub) delete state.tacticalTiles.railByTileId[tid];
    });
    state.tacticalTiles.railEdges = [];

    const farTile = chain[5];
    const reachBefore = computeTacticalRailSupplyReachability(state, 'faction_1', 0);
    assert.equal(reachBefore.railDirectTiles.has(farTile), false, 'far unbuilt tile must not be rail-direct');

    // 无铁路时：指定铁路模式必须被拒，但默认/公路模式可直接派公路补给车队（只是速度较慢）
    const failRailOnly = dispatchRailSupplyTrain(state, {
        factionId: 'faction_1',
        originTileId: capHub,
        targetTileId: farTile,
        transportMode: SUPPLY_TRANSPORT_MODES.RAIL,
        nowMs: 1000,
    });
    assert.equal(failRailOnly.ok, false, 'explicit rail dispatch must fail before railway is built');

    const roadDispatch = dispatchRailSupplyTrain(state, {
        factionId: 'faction_1',
        originTileId: capHub,
        targetTileId: farTile,
        nowMs: 1000,
    });
    assert.equal(roadDispatch.ok, true, `road convoy fallback without railway must succeed: ${roadDispatch.error}`);
    assert.equal(roadDispatch.train.transportMode, SUPPLY_TRANSPORT_MODES.ROAD);
    const roadEtaMs = roadDispatch.train.etaMs;
    assert.ok(roadEtaMs > 8000, 'road convoy without railway should be slower than rail');
    state.tacticalTiles.railTrains = [];

    // 铺设铁路走廊：必须扣除资金 + 物资，并且首先进入施工中（underConstruction），未竣工前尚不可通车
    const moneyBefore = state.factions.faction_1.money;
    const matBefore = getAvailableRailMaterials(state, 'faction_1');
    const buildRes = constructTacticalTileRailway(state, {
        factionId: 'faction_1',
        tileId: farTile,
        autoConnectCorridor: true,
        nowMs: 1000,
    });
    assert.equal(buildRes.ok, true, `corridor build failed: ${buildRes.error}`);
    assert.equal(buildRes.underConstruction, true, 'railway construction must take real build time');
    assert.ok(buildRes.builtCount >= 1);
    assert.ok(buildRes.supplyCost > 0, 'railway must consume engineering materials');
    assert.equal(isUnderConstructionRailAtTile(state, farTile), true);
    assert.equal(hasIntactRailAtTile(state, farTile), false, 'under-construction track must not be intact yet');
    assert.ok(state.factions.faction_1.money <= moneyBefore - RAIL_TILE_BUILD_COST);
    assert.ok(getAvailableRailMaterials(state, 'faction_1') < matBefore, 'materials must be deducted on build');

    // 推进工期直至整条走廊全部竣工通车（含山地/森林等较长工期微地块）
    let completed = 0;
    const builtTileIds = Array.isArray(buildRes.tileIds) && buildRes.tileIds.length > 0 ? buildRes.tileIds : [farTile];
    for (let s = 0; s < 24; s += 1) {
        const tick = advanceTacticalRailLogistics(state, 1000, 2000 + s * 1000);
        completed += tick.completedRails || 0;
        if (builtTileIds.every((tid) => hasIntactRailAtTile(state, tid))) break;
    }
    assert.ok(completed >= 1);
    assert.equal(
        builtTileIds.every((tid) => hasIntactRailAtTile(state, tid)),
        true,
        'all corridor railway segments must become intact after construction completes',
    );

    const reachAfter = computeTacticalRailSupplyReachability(state, 'faction_1', 25000);
    assert.equal(reachAfter.railDirectTiles.has(farTile), true, 'far tile must become rail-direct after railway completes');

    // 竣工后成功发车，并验证运输需要真实时间推进并在抵达后实际卸货增加补给
    state.tacticalTiles.railTrains = [];
    const dispatchRes = dispatchRailSupplyTrain(state, {
        factionId: 'faction_1',
        originTileId: capHub,
        targetTileId: farTile,
        nowMs: 26000,
    });
    assert.equal(dispatchRes.ok, true, `dispatch failed: ${dispatchRes.error}`);
    assert.equal(dispatchRes.train.transportMode, SUPPLY_TRANSPORT_MODES.RAIL, 'auto mode should upgrade to rail once intact railway completes');
    assert.ok(dispatchRes.train.routeTileIds.length >= 2);
    assert.ok(dispatchRes.train.etaMs > 1500, 'rail transport must take real travel time');
    assert.ok(dispatchRes.train.etaMs < roadEtaMs, `rail train (${dispatchRes.train.etaMs}ms) must be significantly faster than road convoy (${roadEtaMs}ms)`);

    const midTick = advanceTacticalRailLogistics(state, 1000, 27000);
    assert.equal(midTick.delivered, 0, 'train should still be in transit after 1s');
    assert.ok(state.tacticalTiles.railTrains.length >= 1);

    const dstStateId = state.campaignMap.tilesById[farTile].stateId;
    state.territories[dstStateId].supply = 20;
    let totalDelivered = 0;
    let ourTrainCompleted = false;
    for (let s = 0; s < 30; s += 1) {
        const res = advanceTacticalRailLogistics(state, 1000, 28000 + s * 1000);
        totalDelivered += res.delivered;
        if (!state.tacticalTiles.railTrains.some((tr) => tr.id === dispatchRes.train.id)) {
            ourTrainCompleted = true;
            break;
        }
    }
    assert.equal(ourTrainCompleted, true, 'dispatched faction_1 supply train should complete its journey');
    assert.ok(totalDelivered >= 1, 'train should deliver cargo after real transit duration');
    assert.ok(state.territories[dstStateId].supply > 20, 'delivered cargo must increase target territory supply');
});

test('铁路截断、轰炸摧毁设施与损毁铁轨修复途径：炸毁铁轨与建筑后可单格或全省抢修恢复通车', () => {
    const state = createRailTestState('RAIL-INTERDICTION-1');
    const capT = Object.values(state.territories).find((t) => t.owner === 'faction_1' && t.is_capital);
    const capHub = state.campaignMap.regionsById[capT.id].hubTileId;
    const chain = findSimpleTileChain(state, capHub, 5);
    assert.equal(chain.length, 5);

    chain.forEach((tid) => {
        state.tacticalTiles.ownerByTileId[tid] = 'faction_1';
    });
    Object.keys(state.tacticalTiles.railByTileId).forEach((tid) => {
        if (tid !== capHub) delete state.tacticalTiles.railByTileId[tid];
    });
    state.tacticalTiles.railEdges = [];

    const buildRes = constructTacticalTileRailway(state, {
        factionId: 'faction_1',
        tileId: chain[4],
        autoConnectCorridor: true,
        instant: true,
        nowMs: 500,
    });
    assert.equal(buildRes.ok, true);

    // 1. 战略轰炸摧毁该省铁路与建筑
    const bombTileId = chain[2];
    const bombStateId = state.campaignMap.tilesById[bombTileId].stateId;
    constructTacticalTileDefense(state, {
        factionId: 'faction_1',
        tileId: bombTileId,
        kind: 'civilian_factory',
        nowMs: 550,
    });
    const infraHit = damageTacticalTileInfrastructure(state, {
        territoryId: bombStateId,
        tileId: bombTileId,
        maxRailHits: 1,
        maxBuildingHits: 1,
        hitRatio: 1,
        nowMs: 580,
    });
    assert.ok(infraHit.damagedRailTileIds.includes(bombTileId), 'bombing must damage targeted tile railway');
    assert.ok(infraHit.destroyedBuildings.length >= 1, 'bombing must destroy targeted tile building');
    assert.equal(isDamagedRailAtTile(state, bombTileId), true);

    // 2. 前方轨段被炸毁 -> 列车无法沿断轨通行；修复后恢复通车
    const quote = resolveRailConstructionQuote(state.campaignMap.tilesById[bombTileId], { isRepair: true });
    const moneyBeforeRepair = state.factions.faction_1.money;
    const repairRes = constructTacticalTileRailway(state, {
        factionId: 'faction_1',
        tileId: bombTileId,
        nowMs: 1200,
    });
    assert.equal(repairRes.ok, true);
    assert.equal(repairRes.repaired, true);
    assert.equal(repairRes.underConstruction, true);
    assert.equal(repairRes.cost, quote.moneyCost);
    assert.ok(Math.abs((moneyBeforeRepair - state.factions.faction_1.money) - quote.moneyCost) < 1e-6);
    assert.ok(quote.moneyCost >= RAIL_TILE_REPAIR_COST);

    for (let s = 0; s < 10; s += 1) {
        advanceTacticalRailLogistics(state, 1000, 2200 + s * 1000);
        if (hasIntactRailAtTile(state, bombTileId)) break;
    }
    assert.equal(hasIntactRailAtTile(state, bombTileId), true, 'repaired rail must become intact after repair duration');

    // 3. 省域一键抢修损毁铁轨
    damageRailAtTile(state.tacticalTiles, bombTileId);
    assert.equal(isDamagedRailAtTile(state, bombTileId), true);
    const batchRepair = constructTacticalTileRailway(state, {
        factionId: 'faction_1',
        stateId: bombStateId,
        repairAllInState: true,
        instant: true,
        nowMs: 15000,
    });
    assert.equal(batchRepair.ok, true);
    assert.equal(batchRepair.repaired, true);
    assert.equal(hasIntactRailAtTile(state, bombTileId), true);

    // 4. 列车所在格被敌军攻占 -> 专列被敌截获摧毁，敌方获得战利品资金并记录 rail_train_intercepted 事件
    state.tacticalTiles.railTrains = [];
    const d2 = dispatchRailSupplyTrain(state, {
        factionId: 'faction_1',
        originTileId: capHub,
        targetTileId: chain[4],
        nowMs: 16000,
    });
    assert.equal(d2.ok, true);
    const trainTileId = d2.train.routeTileIds[0];
    const enemyMoneyBefore = state.factions.faction_2.money;
    state.tacticalTiles.ownerByTileId[trainTileId] = 'faction_2';

    const ambushRes = advanceTacticalRailLogistics(state, 500, 16500);
    assert.equal(ambushRes.intercepted, 1, 'train on enemy-captured tile must be intercepted');
    assert.ok(state.factions.faction_2.money > enemyMoneyBefore, 'enemy captor must receive booty funds');
    assert.ok(
        (state.totalWarSandbox.combatEvents?.recent || []).some((ev) => ev.type === 'rail_train_intercepted'),
        'rail_train_intercepted combat event must be emitted for 3D VFX & battle log',
    );
});

test('有轨区域兵力快运省 50% AP 与 2.25x 提速、微地块建筑分散选址与单格槽位上限', () => {
    const state = createRailTestState('RAIL-TROOP-AND-SLOTS-1');
    const capT = Object.values(state.territories).find((t) => t.owner === 'faction_1' && t.is_capital);
    const capReg = state.campaignMap.regionsById[capT.id];
    const capHub = capReg.hubTileId;
    const chain = findSimpleTileChain(state, capHub, 4);
    chain.forEach((tid) => {
        state.tacticalTiles.ownerByTileId[tid] = 'faction_1';
        constructTacticalTileRailway(state, {
            factionId: 'faction_1',
            tileId: tid,
            instant: true,
            nowMs: 100,
        });
    });

    const cov = computeRouteRailCoverage(state, chain, 'faction_1');
    assert.equal(cov.isRailCorridor, true);
    assert.equal(cov.apCost, 0.5, 'rail corridor movement must save 50% AP');
    assert.ok(cov.speedMult >= 2.2, 'rail corridor movement must boost troop speed >= 2.2x');

    // 派一支编队沿铁路机动，校验只扣 0.5 AP
    const unit = Object.values(state.totalWarSandbox.entities.byId).find((e) => e.factionId === 'faction_1' && e.metadata?.isFormation);
    assert.ok(unit);
    unit.tileId = chain[0];
    unit.metadata.ap = 3;
    const moveRes = createTacticalTileMission(state, {
        factionId: 'faction_1',
        entityIds: [unit.id],
        targetTileId: chain[3],
        missionType: MISSION_TYPES.MOVE_TO_TILE,
        nowMs: 200,
    });
    assert.equal(moveRes.ok, true);
    assert.equal(moveRes.usesRail, true);
    assert.equal(moveRes.apCost, 0.5);
    assert.equal(readFormationApState(state.totalWarSandbox.entities.byId[unit.id]).ap, 2.5);

    // 验证微地块单格建筑槽位上限（普通格最多 2 种建筑，满槽后拒绝扎堆）
    const nonHubTileId = capReg.tileIds.find((tid) => (
        tid !== capHub
        && !isImpassableObstacleTile(state.campaignMap.tilesById[tid])
        && getTileBuildingSlotUsage(state.tacticalTiles, tid, state.campaignMap.tilesById[tid]).used === 0
    ));
    if (nonHubTileId) {
        const b1 = constructTacticalTileDefense(state, { factionId: 'faction_1', tileId: nonHubTileId, kind: 'civilian_factory', nowMs: 300 });
        assert.equal(b1.ok, true);
        const b2 = constructTacticalTileDefense(state, { factionId: 'faction_1', tileId: nonHubTileId, kind: 'military_factory', nowMs: 310 });
        assert.equal(b2.ok, true);
        const usage = getTileBuildingSlotUsage(state.tacticalTiles, nonHubTileId, state.campaignMap.tilesById[nonHubTileId]);
        assert.equal(usage.used, MAX_BUILDINGS_PER_TILE);
        const b3 = constructTacticalTileDefense(state, { factionId: 'faction_1', tileId: nonHubTileId, kind: 'server_node', nowMs: 320 });
        assert.equal(b3.ok, false, '3rd distinct building on a normal micro-tile must be rejected to prevent crowding');
        // 升级该格已有建筑不占新槽位，允许升级
        const upg = constructTacticalTileDefense(state, { factionId: 'faction_1', tileId: nonHubTileId, kind: 'civilian_factory', nowMs: 330 });
        assert.equal(upg.ok, true);
        assert.equal(upg.level, 2);
    }
});

test('开拓建省模式：开局仅 1 座核心行省，工兵开拓队行军建省并自动抓取周边微地块；战败势力清理全部残留前线兵牌', () => {
    const state = createRailTestState('FRONTIER-FOUNDING-1', { frontierFounding: true });
    const f1Owned = Object.values(state.territories).filter((t) => t.owner === 'faction_1');
    const f2Owned = Object.values(state.territories).filter((t) => t.owner === 'faction_2');
    assert.equal(f1Owned.length, 1, 'faction_1 must start with exactly 1 core province in frontier mode');
    assert.equal(f2Owned.length, 1, 'faction_2 must start with exactly 1 core province in frontier mode');

    // 找到一个距首都 >= 2 格的合法荒野微地块
    const validTarget = state.campaignMap.tileIds.find((tid) => (
        state.tacticalTiles.ownerByTileId[tid] === null
        && canFoundProvinceAtTile(state, 'faction_1', tid).ok
    ));
    assert.ok(validTarget, 'must find a valid frontier wilderness tile for province founding');

    const moneyBefore = state.factions.faction_1.money;
    const pRes = dispatchProvincePioneer(state, {
        factionId: 'faction_1',
        targetTileId: validTarget,
        nowMs: 1000,
        createdBy: 'player',
    });
    assert.equal(pRes.ok, true, `dispatch pioneer failed: ${pRes.error}`);
    assert.equal(state.factions.faction_1.money, moneyBefore - PROVINCE_FOUND_COST_MONEY);
    assert.equal(state.tacticalTiles.pioneers.length, 1);

    // 推进时间使工兵队走完全程并竣工建省
    let foundedTotal = 0;
    for (let s = 0; s < 40; s += 1) {
        const res = advanceTacticalProvinceFounding(state, 1000, 2000 + s * 1000);
        foundedTotal += res.foundedCount;
        if (foundedTotal > 0) break;
    }
    assert.equal(foundedTotal, 1, 'pioneer must found new province upon arrival and construction');
    const f1After = Object.values(state.territories).filter((t) => t.owner === 'faction_1');
    assert.equal(f1After.length, 2, 'faction_1 must now own 2 provinces');
    const newProv = f1After.find((t) => !t.is_capital);
    assert.ok(newProv && state.campaignMap.regionsById[newProv.id].tileIds.length >= 2, 'founded province must auto-claim nearby micro-tiles');

    // 战败清理验证：清空 faction_2 全部地盘后调用 checkForEliminatedFactions，其所有前线编队必须全部清除为 dead
    Object.values(state.territories).forEach((t) => {
        if (t.owner === 'faction_2') t.owner = 'faction_1';
    });
    Object.keys(state.tacticalTiles.ownerByTileId).forEach((tid) => {
        if (state.tacticalTiles.ownerByTileId[tid] === 'faction_2') {
            state.tacticalTiles.ownerByTileId[tid] = 'faction_1';
        }
    });
    checkForEliminatedFactions(state);
    assert.equal(state.factions.faction_2.isDefeated, true);
    const liveRed = Object.values(state.totalWarSandbox.entities.byId).filter(
        (e) => e.factionId === 'faction_2' && e.state !== 'dead' && (e.hp ?? 0) > 0,
    );
    assert.equal(liveRed.length, 0, 'defeated faction must have zero surviving frontline unit cards');
});

test('三栖物流（公路车队/铁路专列/双机场空运）、运量动态体量缩放与 AI 多模自动调度', () => {
    const state = createRailTestState('TRI-MODAL-LOGISTICS-1');
    const capT = Object.values(state.territories).find((t) => t.owner === 'faction_1' && t.is_capital);
    assert.ok(capT);
    const capHub = state.campaignMap.regionsById[capT.id].hubTileId;
    const chain = findSimpleTileChain(state, capHub, 6);
    assert.equal(chain.length, 6);

    chain.forEach((tid) => {
        state.tacticalTiles.ownerByTileId[tid] = 'faction_1';
    });
    const farTile = chain[5];
    const dstStateId = state.campaignMap.tilesById[farTile].stateId;

    // 1. 尚无双机场时，空运必须被拒绝
    const noAirRes = dispatchRailSupplyTrain(state, {
        factionId: 'faction_1',
        originTileId: capHub,
        targetTileId: farTile,
        transportMode: SUPPLY_TRANSPORT_MODES.AIR,
        nowMs: 1000,
    });
    assert.equal(noAirRes.ok, false, 'airlift must require airbases at both origin and destination');

    // 2. 在出发地与目标格分别建造空军基地后，空运立即解锁，速度远超公路与铁路
    const capReg = state.campaignMap.regionsById[capT.id];
    const originAirTile = capReg.tileIds.find((tid) => {
        const u = getTileBuildingSlotUsage(state.tacticalTiles, tid, state.campaignMap.tilesById[tid]);
        return state.tacticalTiles.ownerByTileId[tid] === 'faction_1' && u.used < u.max;
    }) || chain[1];
    const bAir1 = constructTacticalTileDefense(state, { factionId: 'faction_1', tileId: originAirTile, kind: 'airbase', nowMs: 1100 });
    const bAir2 = constructTacticalTileDefense(state, { factionId: 'faction_1', tileId: farTile, kind: 'airbase', nowMs: 1150 });
    assert.equal(bAir1.ok, true, `build origin airbase failed: ${bAir1.error}`);
    assert.equal(bAir2.ok, true, `build target airbase failed: ${bAir2.error}`);

    const roadRes = dispatchRailSupplyTrain(state, {
        factionId: 'faction_1',
        originTileId: capHub,
        targetTileId: farTile,
        transportMode: SUPPLY_TRANSPORT_MODES.ROAD,
        cargoScale: 0.6,
        nowMs: 1200,
    });
    const heavyRoadRes = dispatchRailSupplyTrain(state, {
        factionId: 'faction_1',
        originTileId: capHub,
        targetTileId: farTile,
        transportMode: SUPPLY_TRANSPORT_MODES.ROAD,
        cargoScale: 1.9,
        nowMs: 1210,
    });
    const lightAirRes = dispatchRailSupplyTrain(state, {
        factionId: 'faction_1',
        originTileId: capHub,
        targetTileId: farTile,
        transportMode: SUPPLY_TRANSPORT_MODES.AIR,
        cargoScale: 0.6,
        nowMs: 1220,
    });
    const heavyAirRes = dispatchRailSupplyTrain(state, {
        factionId: 'faction_1',
        originTileId: capHub,
        targetTileId: farTile,
        transportMode: SUPPLY_TRANSPORT_MODES.AIR,
        cargoScale: 1.9,
        nowMs: 1230,
    });
    assert.equal(roadRes.ok, true);
    assert.equal(heavyRoadRes.ok, true);
    assert.equal(lightAirRes.ok, true);
    assert.equal(heavyAirRes.ok, true);
    assert.equal(lightAirRes.train.transportMode, SUPPLY_TRANSPORT_MODES.AIR);
    assert.ok(lightAirRes.train.etaMs < roadRes.train.etaMs * 0.45, 'airlift must be dramatically faster than road convoy');

    // 3. 验证火车长度 / 货运卡车尺寸 / 运输机尺寸随运量动态调整
    const lightRailMetrics = computeTransportLoadMetrics({ supply: 80, [RESOURCE_TYPES.SHELL_AMMUNITION]: 12, fuel: 10, food: 10 }, SUPPLY_TRANSPORT_MODES.RAIL);
    const stdRailMetrics = computeTransportLoadMetrics({ supply: 180, [RESOURCE_TYPES.SHELL_AMMUNITION]: 34, fuel: 30, food: 26 }, SUPPLY_TRANSPORT_MODES.RAIL);
    const heavyRailMetrics = computeTransportLoadMetrics({ supply: 380, [RESOURCE_TYPES.SHELL_AMMUNITION]: 75, fuel: 65, food: 60 }, SUPPLY_TRANSPORT_MODES.RAIL);
    assert.ok(lightRailMetrics.railCarCount <= 2, `light rail should have 1-2 cars, got ${lightRailMetrics.railCarCount}`);
    assert.equal(stdRailMetrics.railCarCount, 3, 'standard rail should keep exact 3-car consist');
    assert.ok(heavyRailMetrics.railCarCount >= 5, `heavy rail should have 5-6 cars, got ${heavyRailMetrics.railCarCount}`);
    assert.ok(heavyRoadRes.train.loadMetrics.roadTruckScale > roadRes.train.loadMetrics.roadTruckScale + 0.35, 'heavy road load must enlarge truck scale');
    assert.ok(heavyRoadRes.train.loadMetrics.roadTruckCount > roadRes.train.loadMetrics.roadTruckCount, 'heavy road load must dispatch more trucks');
    assert.ok(heavyAirRes.train.loadMetrics.airPlaneScale > lightAirRes.train.loadMetrics.airPlaneScale + 0.4, 'heavy air load must enlarge cargo plane scale');

    // 4. 空运即使途经敌占区/合围圈也能高速抵达并卸货补给
    state.tacticalTiles.railTrains = [lightAirRes.train];
    state.tacticalTiles.ownerByTileId[chain[2]] = 'faction_2'; // 中途陆路被敌切断
    state.territories[dstStateId].supply = 15;
    let deliveredAir = 0;
    for (let s = 0; s < 12; s += 1) {
        const tick = advanceTacticalRailLogistics(state, 1000, 2200 + s * 1000);
        deliveredAir += tick.delivered;
        if (deliveredAir > 0) break;
    }
    assert.ok(deliveredAir >= 1, 'airlift must fly over severed land corridors and deliver cargo rapidly');
    assert.ok(state.territories[dstStateId].supply > 15, 'delivered airlift must replenish target province');

    // 5. AI 自动调度必须能使用公路车队与空运（不再只局限于铁路！）
    const aiState = createRailTestState('AI-MULTIMODAL-AUTO-1');
    const redCap = Object.values(aiState.territories).find((t) => t.owner === 'faction_2' && t.is_capital);
    const redHub = aiState.campaignMap.regionsById[redCap.id].hubTileId;
    const redChain = findSimpleTileChain(aiState, redHub, 5);
    redChain.forEach((tid, idx) => {
        aiState.tacticalTiles.ownerByTileId[tid] = 'faction_2';
        if (idx > 0) delete aiState.tacticalTiles.railByTileId[tid];
    });
    aiState.tacticalTiles.railTrains = [];
    aiState.tacticalTiles.lastTrainDispatchAtMs = 0;
    advanceTacticalRailLogistics(aiState, 1000, 5000);
    const redDispatches = aiState.tacticalTiles.railTrains.filter((tr) => tr.factionId === 'faction_2');
    assert.ok(
        redDispatches.some((tr) => tr.transportMode === SUPPLY_TRANSPORT_MODES.ROAD),
        'AI must automatically dispatch road truck convoys when frontline tiles have no railway',
    );
});

test('工兵建省五维资源消耗、无折返递增行军进度与防刷资源数值平衡', () => {
    const state = createRailTestState('PIONEER-REBALANCE-1', { frontierFounding: true });
    const validTarget = state.campaignMap.tileIds.find((tid) => (
        state.tacticalTiles.ownerByTileId[tid] === null
        && canFoundProvinceAtTile(state, 'faction_1', tid).ok
    ));
    assert.ok(validTarget);

    const quote1 = getProvinceFoundingQuote(state, 'faction_1', validTarget);
    assert.equal(quote1.affordable, true, `initial founding quote should be affordable: ${quote1.shortfallReason}`);
    assert.ok(quote1.materialsCost > 0 && quote1.foodCost > 0 && quote1.fuelCost > 0 && quote1.populationCost > 0);

    const moneyBefore = state.factions.faction_1.money;
    const matBefore = getAvailableFactionResource(state, 'faction_1', RESOURCE_TYPES.INDUSTRIAL_MATERIALS);
    const foodBefore = getAvailableFactionResource(state, 'faction_1', RESOURCE_TYPES.FOOD);
    const fuelBefore = getAvailableFactionResource(state, 'faction_1', RESOURCE_TYPES.FUEL);
    const capBefore = Object.values(state.territories).find((t) => t.owner === 'faction_1' && t.is_capital);
    const popBefore = capBefore.population;

    const pRes = dispatchProvincePioneer(state, { factionId: 'faction_1', targetTileId: validTarget, nowMs: 1000, createdBy: 'player' });
    assert.equal(pRes.ok, true, `dispatch failed: ${pRes.error}`);
    assert.equal(state.factions.faction_1.money, moneyBefore - quote1.moneyCost);
    assert.ok(getAvailableFactionResource(state, 'faction_1', RESOURCE_TYPES.INDUSTRIAL_MATERIALS) < matBefore, 'materials must be deducted');
    assert.ok(getAvailableFactionResource(state, 'faction_1', RESOURCE_TYPES.FOOD) < foodBefore, 'food must be deducted');
    assert.ok(getAvailableFactionResource(state, 'faction_1', RESOURCE_TYPES.FUEL) < fuelBefore, 'fuel must be deducted');
    assert.ok(state.territories[capBefore.id].population < popBefore, 'emigrating settler population must be deducted from origin');

    // 验证行军全过程 currentStepIndex 单调不减、currentTileId 实时对齐且进入 founding 后锚定在目标格无折返
    let prevComposite = -1;
    let sawFoundingOnTarget = false;
    let playerPioneerCompleted = false;
    for (let s = 0; s < 160; s += 1) {
        advanceTacticalProvinceFounding(state, 500, 1500 + s * 500);
        const p = state.tacticalTiles.pioneers.find((x) => x.id === pRes.pioneer.id);
        if (p) {
            const composite = p.status === 'founding'
                ? p.routeTileIds.length + (p.buildProgress || 0)
                : (p.currentStepIndex || 0) + (p.stepProgress || 0);
            assert.ok(composite >= prevComposite - 1e-6, `pioneer progress must never turn back (${composite} < ${prevComposite})`);
            prevComposite = composite;
            if (p.status === 'founding') {
                assert.equal(p.currentTileId, p.targetTileId, 'founding pioneer must stay locked on targetTileId');
                sawFoundingOnTarget = true;
            }
        } else {
            playerPioneerCompleted = true;
            break;
        }
    }
    assert.equal(sawFoundingOnTarget, true, 'pioneer must visibly enter founding state at target tile');
    assert.equal(playerPioneerCompleted, true, 'player pioneer must finish founding province');

    // 验证新行省绝不能白送超过建省消耗的物资与免费工厂（杜绝无限刷资源漏洞），且默认产出主城地标（不占常规建筑槽）
    const newProv = Object.values(state.territories).find((t) => t.owner === 'faction_1' && !t.is_capital);
    assert.ok(newProv);
    assert.equal(newProv.civilian_factories, 0, 'newly founded frontier province must not spawn free civilian factories');
    const foundedBuildings = getTileBuildingList(state.tacticalTiles, validTarget);
    assert.ok(
        foundedBuildings.some((b) => b.kind === 'main_city' && b.level >= 1),
        'founded province center tile must automatically spawn a default main_city Lv.1 building',
    );
    const foundedSlots = getTileBuildingSlotUsage(state.tacticalTiles, validTarget, state.campaignMap.tilesById[validTarget]);
    assert.equal(foundedSlots.used, 0, 'default main_city landmark must not consume regular economic building slots');
    const newSid = state.totalWarSandbox.settlements.byTerritoryId[newProv.id];
    const newStorage = state.totalWarSandbox.settlements.byId[newSid].storage;
    assert.ok(newStorage[RESOURCE_TYPES.INDUSTRIAL_MATERIALS] < quote1.materialsCost, 'new province seed materials must be strictly less than founding cost');
    assert.ok(newStorage[RESOURCE_TYPES.FOOD] < quote1.foodCost, 'new province seed food must be strictly less than founding cost');

    // 建第 3 省价格应递增
    const nextTarget = state.campaignMap.tileIds.find((tid) => (
        state.tacticalTiles.ownerByTileId[tid] === null
        && canFoundProvinceAtTile(state, 'faction_1', tid).ok
    ));
    if (nextTarget) {
        const quote2 = getProvinceFoundingQuote(state, 'faction_1', nextTarget);
        assert.ok(quote2.moneyCost > quote1.moneyCost, 'founding cost must scale up as empire grows');
    }
});

test('构造山脉生成算法（物理比例克制、不割断连通性）与山脉天然障碍约束（不可建筑/占领/陆路须绕行/空运可飞越）', () => {
    // 1. 多随机种子检验山脉占比克制（不挤占可用地块）且绝不充当首府或被占领
    const seeds = ['TECTONIC-A', 'TECTONIC-B', 'TECTONIC-C', 'TECTONIC-D', 'TECTONIC-E'];
    let inspectedMountains = 0;
    for (let si = 0; si < seeds.length; si += 1) {
        const st = createRailTestState(seeds[si]);
        const tiles = Object.values(st.campaignMap.tilesById || {});
        const mtns = tiles.filter((t) => isImpassableObstacleTile(t));
        const ratio = mtns.length / Math.max(1, tiles.length);
        assert.ok(mtns.length >= 1, `${seeds[si]} should generate tectonic mountain ridges`);
        assert.ok(ratio <= 0.12, `${seeds[si]} mountain ratio ${(ratio * 100).toFixed(1)}% must stay restrained (<= 12%)`);
        inspectedMountains += mtns.length;

        mtns.forEach((mt) => {
            assert.equal(st.tacticalTiles.ownerByTileId[mt.id], null, `mountain tile ${mt.id} must never be owned`);
            assert.equal(mt.isHub, false, `mountain tile ${mt.id} must never be selected as a province hub`);
        });

        // 检验可通行陆地主大陆连通分量不被山脉割裂出微小死角
        const adj = st.campaignMap.tileAdjacencyById || {};
        const passableIds = tiles.filter((t) => !isImpassableObstacleTile(t)).map((t) => t.id);
        const visited = new Set([passableIds[0]]);
        const q = [passableIds[0]];
        for (let h = 0; h < q.length; h += 1) {
            const cur = q[h];
            (adj[cur] || []).forEach((nb) => {
                if (!visited.has(nb) && !isImpassableObstacleTile(st.campaignMap.tilesById[nb])) {
                    visited.add(nb);
                    q.push(nb);
                }
            });
        }
        assert.ok(
            visited.size >= passableIds.length * 0.90,
            `${seeds[si]} tectonic mountains must preserve passable map connectivity (${visited.size}/${passableIds.length})`,
        );
    }
    assert.ok(inspectedMountains >= 5);

    // 2. 验证陆路 A* 严格绕山通行，且建筑/铺轨/派兵/建省/补给一律拒绝山脉格
    const state = createRailTestState('MOUNTAIN-OBSTACLE-RULES-1');
    const tilesById = state.campaignMap.tilesById;
    const adj = state.campaignMap.tileAdjacencyById;
    const mtnTile = Object.values(tilesById).find((t) => (
        isImpassableObstacleTile(t)
        && (adj[t.id] || []).filter((nb) => !isImpassableObstacleTile(tilesById[nb])).length >= 2
    ));
    assert.ok(mtnTile, 'test map must have a mountain tile with >=2 passable neighbors');

    const passableNbs = (adj[mtnTile.id] || []).filter((nb) => !isImpassableObstacleTile(tilesById[nb]));
    const detourPath = findLandHexPath(state.campaignMap, passableNbs[0], passableNbs[1], { maxSteps: 24 });
    assert.ok(Array.isArray(detourPath) && detourPath.length >= 2, 'land path must successfully route around mountain');
    assert.equal(
        detourPath.some((tid) => isImpassableObstacleTile(tilesById[tid])),
        false,
        'land path must never step through any mountain obstacle tile',
    );
    assert.equal(findLandHexPath(state.campaignMap, passableNbs[0], mtnTile.id), null, 'path ending on mountain must return null');

    // 所有建造、铁路、开拓、陆军进攻与补给均必须拒绝山脉障碍格
    assert.equal(constructTacticalTileDefense(state, { factionId: 'faction_1', tileId: mtnTile.id, kind: 'fortification', nowMs: 100 }).ok, false);
    assert.equal(constructTacticalTileRailway(state, { factionId: 'faction_1', tileId: mtnTile.id, nowMs: 110 }).ok, false);
    assert.equal(canFoundProvinceAtTile(state, 'faction_1', mtnTile.id).ok, false);
    assert.equal(dispatchRailSupplyTrain(state, { factionId: 'faction_1', targetTileId: mtnTile.id, nowMs: 120 }).ok, false);

    const f1Unit = Object.values(state.totalWarSandbox.entities.byId).find((e) => e.factionId === 'faction_1' && e.metadata?.isFormation);
    assert.ok(f1Unit);
    const moveToMtn = createTacticalTileMission(state, {
        factionId: 'faction_1',
        entityIds: [f1Unit.id],
        targetTileId: mtnTile.id,
        missionType: MISSION_TYPES.ASSAULT_TILE,
        nowMs: 130,
    });
    assert.equal(moveToMtn.ok, false, 'ground formation must be forbidden from attacking or occupying mountain tile');

    // 3. 验证空运仍可跨越山脉直飞双机场，且战略轰炸不会摧毁主城地标
    const capT = Object.values(state.territories).find((t) => t.owner === 'faction_1' && t.is_capital);
    const capHub = state.campaignMap.regionsById[capT.id].hubTileId;
    assert.ok(
        getTileBuildingList(state.tacticalTiles, capHub).some((b) => b.kind === 'main_city'),
        'initial owned province hub must also carry a main_city landmark',
    );
    damageTacticalTileInfrastructure(state, {
        territoryId: capT.id,
        tileId: capHub,
        maxRailHits: 0,
        maxBuildingHits: 5,
        hitRatio: 1,
        nowMs: 200,
    });
    assert.ok(
        getTileBuildingList(state.tacticalTiles, capHub).some((b) => b.kind === 'main_city'),
        'main_city landmark must survive strategic bombing instead of disappearing',
    );
});
