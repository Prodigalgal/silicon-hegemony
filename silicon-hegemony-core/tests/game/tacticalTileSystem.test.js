import test from 'node:test';
import assert from 'node:assert/strict';
import { RealtimeSimulationEngine } from '../../src/engine/RealtimeSimulationEngine.js';
import { createInitialGameState } from '../../src/game/utils.js';
import { ACTION_TYPES } from '../../src/game/constants.js';
import { MISSION_TYPES } from '../../src/game/totalWarSandboxSchema.js';
import { escalateHostilitiesToWar } from '../../src/game/diplomacySystem.js';
import {
    cloneTacticalTilesForMutation,
    computeTacticalPocketEncirclements,
    getTileOwner,
    pickTileAtPlane,
    syncMacroStatesFromTacticalTiles,
} from '../../src/game/tactical/tacticalTileState.js';
import {
    allocateFormationsAcrossFrontline,
    computeTacticalBattleModifiers,
    extractFactionFrontlines,
} from '../../src/game/tactical/tacticalFrontlines.js';
import {
    constructTacticalTileDefense,
    createTacticalTileMission,
} from '../../src/game/tactical/tacticalTileOrders.js';
import {
    applyTacticalCeasefireLineOfControl,
} from '../../src/game/tactical/tacticalTileCombat.js';
import { enforceFormationTileBounds } from '../../src/game/tactical/tacticalTilePathfinding.js';
import { computeGameStateDelta } from '../../src/services/client/gameStateDelta.js';

function createRouteACampaign(regionCount = 36, seed = 'route-a-test-01') {
    const engine = new RealtimeSimulationEngine();
    const raw = createInitialGameState(
        [
            { id: 'faction_1', name: '赤星联邦', color: '#dc2626', isHuman: true },
            { id: 'faction_2', name: '青原共和', color: '#16a34a', isHuman: false },
            { id: 'faction_3', name: '蓝盾联盟', color: '#2563eb', isHuman: false },
        ],
        {
            startMode: 'PROCEDURAL_CAMPAIGN',
            pixelSandbox: false,
            mapSeed: seed,
            archetype: 'continental',
            regionCount,
        },
    );
    const state = engine.initializeState(raw);
    return { engine, state };
}

test('路线 A 双层地图生成：宏观行政大省由 4~9 块共边战术微地块无缝拼接且每格可 O(1) 定位', () => {
    const { state } = createRouteACampaign(48, 'route-a-map-48');
    const cm = state.campaignMap;
    assert.ok(cm.tileCount >= 220 && cm.tileCount <= 340, `expected ~288 tiles for 48 states, got ${cm.tileCount}`);
    assert.equal(cm.tileIds.length, cm.tileCount);
    assert.ok(cm.tileBorders.length > cm.tileCount, 'should have shared vector tile borders');
    assert.ok(state.tacticalTiles?.ownerByTileId, 'state.tacticalTiles should be initialized');

    // 每个行政省均拥有合法 hubTileId 与连续归属的微地块列表
    let totalCoveredTiles = 0;
    cm.regionIds.forEach((sid) => {
        const reg = cm.regionsById[sid];
        assert.ok(Array.isArray(reg.tileIds) && reg.tileIds.length >= 1, `state ${sid} should own tiles`);
        assert.ok(reg.hubTileId && cm.tilesById[reg.hubTileId], `state ${sid} should have valid hubTileId`);
        assert.equal(cm.tilesById[reg.hubTileId].stateId, sid);
        totalCoveredTiles += reg.tileIds.length;
    });
    assert.equal(totalCoveredTiles, cm.tileCount, 'every tile must belong to exactly one macro state');

    // 随机抽样所有省会枢纽中心，pickTileAtPlane 必须精准反查到该微地块
    for (let i = 0; i < Math.min(20, cm.regionIds.length); i += 1) {
        const hub = cm.tilesById[cm.regionsById[cm.regionIds[i]].hubTileId];
        const picked = pickTileAtPlane(cm, hub.planeX, hub.planeY);
        assert.equal(picked?.id, hub.id);
    }

    // 所有初始地面编队均精确锚定在己方实控微地块内
    const f1Ground = Object.values(state.totalWarSandbox.entities.byId)
        .filter((e) => e.factionId === 'faction_1' && e.metadata?.isFormation && e.tileId);
    assert.ok(f1Ground.length >= 2);
    f1Ground.forEach((u) => {
        assert.equal(getTileOwner(state, u.tileId), 'faction_1');
    });
});

test('多方竞争中立行政省：非交战第三方微地块边界严格止步并自然瓜分行政大省', () => {
    const { engine, state } = createRouteACampaign(36, 'route-a-partition-01');
    const cm = state.campaignMap;

    // 找一块与 faction_1 相邻的中立行政省，把其中一半微地块划给非交战的 faction_2，剩下一半留为中立
    const f1Frontlines = extractFactionFrontlines(state, 'faction_1', { includeNeutral: true });
    assert.ok(f1Frontlines.length > 0, 'faction_1 should have neutral frontier');
    const sampleSeg = f1Frontlines[0].segments[0];
    const targetStateId = cm.tilesById[sampleSeg.enemyTileId].stateId;
    const targetStateTiles = cm.regionsById[targetStateId].tileIds;
    assert.ok(targetStateTiles.length >= 3, 'target state should have multiple tactical tiles');

    // 把不直接与 sampleSeg.ownTileId 相邻的一块微地块设为 faction_2 实控（模拟和平第三方已抢占该省另一侧）
    const f2ClaimedTileId = targetStateTiles.find((tid) => tid !== sampleSeg.enemyTileId) || targetStateTiles[targetStateTiles.length - 1];
    const mutTt = cloneTacticalTilesForMutation(state.tacticalTiles);
    mutTt.ownerByTileId[f2ClaimedTileId] = 'faction_2';
    mutTt.revision += 1;
    state.tacticalTiles = mutTt;
    syncMacroStatesFromTacticalTiles(state, 0);

    // 清空该中立微地块守军以测试快速推进至非交战边界自动止步
    Object.entries(state.totalWarSandbox.entities.byId).forEach(([eid, e]) => {
        if (!e.factionId && e.territoryId === targetStateId) {
            state.totalWarSandbox.entities.byId[eid] = { ...e, hp: 0, state: 'dead' };
        }
    });

    const f1Unit = Object.values(state.totalWarSandbox.entities.byId)
        .find((e) => e.factionId === 'faction_1' && e.metadata?.isFormation && e.tileId && e.metadata?.role !== 'air' && e.metadata?.role !== 'naval');
    assert.ok(f1Unit);
    // 将先锋师部署到接敌出发格，测试直推中立省并严格止步于非交战方微地块边界
    const startTile = cm.tilesById[sampleSeg.ownTileId];
    state.totalWarSandbox.entities.byId[f1Unit.id] = {
        ...f1Unit,
        tileId: startTile.id,
        territoryId: startTile.stateId,
        spatial: { planeX: startTile.planeX, planeY: startTile.planeY, headingX: 1, headingY: 0 },
    };

    let cur = engine.submitPlayerOperations(state, 'faction_1', [{
        type: ACTION_TYPES.FRONTLINE_ADVANCE,
        formation_ids: [f1Unit.id],
        target_state_id: targetStateId,
        target_tile_id: sampleSeg.enemyTileId,
    }]);
    assert.equal(cur.playerOperationFeedback?.accepted, 1);

    for (let step = 0; step < 30; step += 1) {
        cur = engine.advanceSimulation(cur, 1000);
    }

    // 1. faction_2 的和平微地块绝对不可被未宣战的 faction_1 侵蚀！
    assert.equal(getTileOwner(cur, f2ClaimedTileId), 'faction_2', 'non-hostile faction_2 tile must NEVER be encroached');
    // 2. faction_1 已占领该省原中立侧微地块，该省自动进入和平多方瓜分态 (partitionByFactionId 含双方)
    assert.equal(getTileOwner(cur, sampleSeg.enemyTileId), 'faction_1', 'faction_1 should capture neutral tile');
    const part = cur.territories[targetStateId]?.partitionByFactionId;
    assert.ok(part && part.faction_1 > 0 && part.faction_2 > 0, `state should be cleanly partitioned between faction_1 and faction_2, got ${JSON.stringify(part)}`);
    // 3. 部队严格位于己方实控微地块中，绝不越界
    const moved = cur.totalWarSandbox.entities.byId[f1Unit.id];
    assert.equal(getTileOwner(cur, moved.tileId), 'faction_1');
});

test('多角度战线自动分兵、侧翼钳击加成、微地块工事、包围合围与停火实控线冻结', () => {
    const { engine, state } = createRouteACampaign(36, 'route-a-flank-01');
    const cm = state.campaignMap;

    // 找一块有两个相邻微地块均归 faction_1 的敌方微地块来测试双方向钳击与停火
    const f1Tiles = cm.tileIds.filter((tid) => getTileOwner(state, tid) === 'faction_1');
    const f1TileSet = new Set(f1Tiles);
    let pincerTargetId = null;
    let flankingSources = [];
    for (let i = 0; i < cm.tileIds.length; i += 1) {
        const tid = cm.tileIds[i];
        if (f1TileSet.has(tid)) continue;
        const adjOwn = (cm.tileAdjacencyById[tid] || []).filter((nb) => f1TileSet.has(nb));
        if (adjOwn.length >= 2) {
            pincerTargetId = tid;
            flankingSources = adjOwn.slice(0, 2);
            break;
        }
    }
    assert.ok(pincerTargetId && flankingSources.length >= 2, 'should find a tile bordered by >=2 faction_1 tiles');

    // 将目标格设为交战敌国 faction_2 实控，并测试多角度钳击加成 + 微地块工事防御加成
    const mutTt = cloneTacticalTilesForMutation(state.tacticalTiles);
    mutTt.ownerByTileId[pincerTargetId] = 'faction_2';
    mutTt.fortByTileId[pincerTargetId] = 2;
    mutTt.revision += 1;
    state.tacticalTiles = mutTt;
    escalateHostilitiesToWar(state, 'faction_1', 'faction_2', { nowMs: 0, reason: 'test_war' });

    const singleMods = computeTacticalBattleModifiers(state, pincerTargetId, 'faction_1', [flankingSources[0]]);
    const multiMods = computeTacticalBattleModifiers(state, pincerTargetId, 'faction_1', flankingSources);
    assert.ok(multiMods.flankingMult > singleMods.flankingMult, '2-direction pincer must grant flanking bonus');
    assert.equal(multiMods.fortLevel, 2);
    assert.ok(multiMods.fortDefMult >= 1.4);

    // 集团军自动分兵应把多支部队分配到不同接敌进攻口
    const f1Units = Object.values(state.totalWarSandbox.entities.byId)
        .filter((e) => e.factionId === 'faction_1' && e.metadata?.isFormation && e.metadata?.role !== 'air' && e.metadata?.role !== 'naval')
        .slice(0, 3);
    const allocs = allocateFormationsAcrossFrontline(state, 'faction_1', f1Units.map((u) => u.id), {
        targetTileId: pincerTargetId,
        targetStateId: cm.tilesById[pincerTargetId].stateId,
    });
    assert.ok(allocs.length >= 2);
    const uniqueStaging = new Set(allocs.map((a) => a.stagingTileId));
    assert.ok(uniqueStaging.size >= 2, 'frontline allocation should spread divisions across multiple staging tiles');

    // 建造微地块前线工事（无需像素微操，一键落格）
    state.factions.faction_1.money = 3000;
    const defRes = constructTacticalTileDefense(state, {
        factionId: 'faction_1',
        tileId: flankingSources[0],
        kind: 'fortification',
        nowMs: 100,
    });
    assert.equal(defRes.ok, true);
    assert.equal(state.tacticalTiles.fortByTileId[flankingSources[0]], 1);

    // 孤岛包围检测：把一块四周全是 faction_1 的非补给内陆格改为 faction_2，应立即判定为被包围孤岛
    const enclosedTile = f1Tiles.find((tid) => (cm.tileAdjacencyById[tid] || []).length >= 5
        && !cm.tilesById[tid]?.isCoast
        && !state.tacticalTiles.depotByTileId?.[tid]
        && !state.territories[cm.tilesById[tid]?.stateId]?.is_capital
        && (cm.tileAdjacencyById[tid] || []).every((nb) => f1TileSet.has(nb)));
    if (enclosedTile) {
        const pocketTt = cloneTacticalTilesForMutation(state.tacticalTiles);
        pocketTt.ownerByTileId[enclosedTile] = 'faction_2';
        pocketTt.revision += 1;
        state.tacticalTiles = pocketTt;
        const encircled = computeTacticalPocketEncirclements(state);
        assert.ok(encircled.includes(enclosedTile), 'surrounded enemy tile must be detected as encircled pocket');

        // 模拟格被夺占时，被完全合围无退路的敌军直接全歼
        const trapUnit = Object.values(state.totalWarSandbox.entities.byId)
            .find((e) => e.factionId === 'faction_2' && e.metadata?.isFormation && e.metadata?.role !== 'air' && e.metadata?.role !== 'naval');
        if (trapUnit) {
            state.totalWarSandbox.entities.byId[trapUnit.id] = { ...trapUnit, tileId: enclosedTile };
            const flipTt = cloneTacticalTilesForMutation(state.tacticalTiles);
            flipTt.ownerByTileId[enclosedTile] = 'faction_1';
            flipTt.revision += 1;
            state.tacticalTiles = flipTt;
            const boundRes = enforceFormationTileBounds(state, 500);
            assert.ok(boundRes.annihilatedIds.includes(trapUnit.id), 'trapped formation with 0 friendly escape tiles must be annihilated');
        }
    }

    // 发起进攻后签署停火：应冻结当前实控线并彻底清空活跃交火状态，且增量极小
    const orderRes = createTacticalTileMission(state, {
        factionId: 'faction_1',
        entityIds: [f1Units[0].id],
        targetTileId: pincerTargetId,
        missionType: MISSION_TYPES.ASSAULT_TILE,
        nowMs: 1000,
    });
    assert.equal(orderRes.ok, true);
    const duringWar = engine.advanceSimulation(state, 1000);
    const frozen = cloneTacticalTilesForMutation(duringWar.tacticalTiles);
    duringWar.tacticalTiles = frozen;
    applyTacticalCeasefireLineOfControl(duringWar, 'faction_1', 'faction_2', 2000);
    assert.equal(Object.keys(duringWar.tacticalTiles.combatByTileId).length, 0, 'ceasefire must clear all active tile combat');

    // 验证增量序列化保持极小体积
    const afterFlip = {
        tacticalTiles: {
            ...duringWar.tacticalTiles,
            revision: duringWar.tacticalTiles.revision + 1,
            ownerByTileId: { ...duringWar.tacticalTiles.ownerByTileId, [pincerTargetId]: 'faction_1' },
        },
    };
    const delta = computeGameStateDelta({ tacticalTiles: duringWar.tacticalTiles }, afterFlip);
    const deltaBytes = Buffer.byteLength(JSON.stringify(delta), 'utf8');
    assert.ok(deltaBytes < 160, `single tile flip delta should be tiny (<160B), got ${deltaBytes}B`);
});
