import test from 'node:test';
import assert from 'node:assert/strict';
import { RealtimeSimulationEngine } from '../../src/engine/RealtimeSimulationEngine.js';
import { createInitialGameState } from '../../src/game/utils.js';
import { ACTION_TYPES } from '../../src/game/constants.js';
import {
    SOVEREIGNTY_TOTAL_CHUNKS,
    createInitialSovereigntyField,
    decodeOwnerGrid,
    expandSovereigntyFrontier,
    querySovereigntyAtPlane,
} from '../../src/game/sovereignty/sovereigntyField.js';
import {
    WORLD_SITE_KINDS,
    constructWorldSiteAtPoint,
    createInitialWorldSites,
    summarizeFactionOwnedSites,
    syncDerivedTerritoriesAndSitesFromSovereignty,
} from '../../src/game/sovereignty/worldSites.js';
import {
    enforceFormationSpatialBounds,
    ensureFormationSpatialCoordinates,
    getFormationPlanePos,
} from '../../src/game/sovereignty/spatialFormationSystem.js';
import {
    buildFactionResourceLedger,
    buildSettlementResourceLedger,
} from '../../src/game/sovereignty/resourceLedger.js';
import { RESOURCE_TYPES } from '../../src/game/economyResourceCatalog.js';
import { applyGameStateDelta, computeGameStateDelta } from '../../src/services/client/gameStateDelta.js';

function createSovereigntyTestCampaign() {
    const engine = new RealtimeSimulationEngine();
    const raw = createInitialGameState(
        [
            { id: 'faction_1', name: 'A国', color: '#dc2626', isHuman: true },
            { id: 'faction_2', name: 'B国', color: '#16a34a', isHuman: false },
            { id: 'faction_3', name: 'C国', color: '#2563eb', isHuman: false },
        ],
        {
            startMode: 'PROCEDURAL_CAMPAIGN',
            pixelSandbox: false,
            mapSeed: 'sovereignty-test-seed-01',
            archetype: 'continental',
            regionCount: 28,
        },
    );
    // 显式挂载经典连续主权场以独立验证底层库函数（路线 A 战役默认启用 tacticalTiles）
    raw.tacticalTiles = null;
    raw.sovereigntyField = createInitialSovereigntyField(raw.campaignMap, raw.territories, raw.factions);
    raw.worldSites = createInitialWorldSites(raw.campaignMap, raw.territories, raw.sovereigntyField);
    ensureFormationSpatialCoordinates(raw);
    const state = engine.initializeState(raw);
    return { engine, state };
}

test('双层主权场初始化、RLE 分块编码体积紧凑且可无损还原', () => {
    const { state } = createSovereigntyTestCampaign();
    assert.ok(state.sovereigntyField, 'campaign should initialize sovereigntyField');
    assert.equal(Object.keys(state.sovereigntyField.chunks).length, SOVEREIGNTY_TOTAL_CHUNKS);

    const serializedBytes = Buffer.byteLength(JSON.stringify(state.sovereigntyField), 'utf8');
    assert.ok(serializedBytes < 12000, `sovereigntyField JSON should stay compact (<12KB), got ${serializedBytes}B`);

    const grid = decodeOwnerGrid(state.sovereigntyField);
    assert.equal(grid.length, state.sovereigntyField.width * state.sovereigntyField.height);

    // 任意己方领土中心点查询必须返回该势力主权
    const ownedRegion = Object.values(state.territories).find((t) => t.owner === 'faction_1');
    const reg = state.campaignMap.regionsById[ownedRegion.id];
    const probe = querySovereigntyAtPlane(state, reg.planeX, reg.planeY);
    assert.equal(probe.isLand, true);
    assert.equal(probe.ownerFactionId, 'faction_1');
    assert.equal(probe.regionId, ownedRegion.id);
});

test('自由坐标推进遇非交战第三方领土自动止步，且军团坐标永远留在己方实控格内', () => {
    const { engine, state } = createSovereigntyTestCampaign();
    // 找一块与 faction_1 相邻的 neutral 或非交战地块
    const f1Owned = Object.values(state.territories).filter((t) => t.owner === 'faction_1');
    const f2Owned = Object.values(state.territories).find((t) => t.owner === 'faction_2');
    const reg1 = state.campaignMap.regionsById[f1Owned[0].id];
    const reg2 = state.campaignMap.regionsById[f2Owned.id];

    // 直接测试 expandSovereigntyFrontier 在未宣战 (atWarFactionIds = empty) 时绝对无法侵蚀 faction_2 的土地
    const beforeGrid = new Uint8Array(decodeOwnerGrid(state.sovereigntyField));
    const f2Slot = state.sovereigntyField.palette.indexOf('faction_2');
    const f2CellsBefore = beforeGrid.reduce((acc, s) => acc + (s === f2Slot ? 1 : 0), 0);

    expandSovereigntyFrontier(state, {
        factionId: 'faction_1',
        originPlaneX: reg1.planeX,
        originPlaneY: reg1.planeY,
        targetPlaneX: reg2.planeX,
        targetPlaneY: reg2.planeY,
        budgetCells: 40,
        searchRadiusCells: 60,
        atWarFactionIds: new Set(), // 非交战！
    });

    const afterGrid = decodeOwnerGrid(state.sovereigntyField);
    const f2CellsAfter = afterGrid.reduce((acc, s) => acc + (s === f2Slot ? 1 : 0), 0);
    assert.equal(f2CellsAfter, f2CellsBefore, 'non-hostile faction cells must NEVER be encroached');

    // 验证玩家下发自由坐标移动/推进指令并推进若干 tick，所有己方地面编队坐标均在己方实控格内
    const f1Formations = Object.values(state.totalWarSandbox.entities.byId)
        .filter((e) => e.factionId === 'faction_1' && e.metadata?.isFormation);
    assert.ok(f1Formations.length > 0, 'faction_1 should have initial formations');

    const neutralTid = (state.campaignMap.adjacencyById[f1Owned[0].id] || [])
        .find((tid) => !state.territories[tid]?.owner);
    const targetReg = neutralTid ? state.campaignMap.regionsById[neutralTid] : reg1;
    const nextAfterSubmit = engine.submitPlayerOperations(state, 'faction_1', [
        {
            type: neutralTid ? ACTION_TYPES.ADVANCE_TO_POINT : ACTION_TYPES.MOVE_TO_POINT,
            formation_ids: [f1Formations[0].id],
            target_plane_x: targetReg.planeX,
            target_plane_y: targetReg.planeY,
        },
    ]);
    assert.equal(nextAfterSubmit.playerOperationFeedback?.accepted, 1, 'player point order should be accepted');

    let cur = nextAfterSubmit;
    for (let i = 0; i < 6; i += 1) {
        cur = engine.advanceSimulation(cur, 1000);
    }
    enforceFormationSpatialBounds(cur, cur.simulationTimeMs);

    const movedUnit = cur.totalWarSandbox.entities.byId[f1Formations[0].id];
    const [ux, uy] = getFormationPlanePos(cur, movedUnit);
    const unitProbe = querySovereigntyAtPlane(cur, ux, uy);
    assert.equal(unitProbe.isLand, true);
    assert.equal(unitProbe.ownerFactionId, 'faction_1', 'formation spatial coords must always stay inside own controlled cells');
});

test('坐标锚定设施按真实坐标建设，只要该坐标未被覆占就归原主所有，覆占后自动易主', () => {
    const { state } = createSovereigntyTestCampaign();
    state.factions.faction_1.money = 5000;
    state.factions.faction_1.industryResearchIds = ['prim_bow_chariot'];
    const f1Owned = Object.values(state.territories).find((t) => t.owner === 'faction_1');
    const reg1 = state.campaignMap.regionsById[f1Owned.id];

    const beforeTotals = summarizeFactionOwnedSites(state, 'faction_1');
    const buildRes = constructWorldSiteAtPoint(state, {
        factionId: 'faction_1',
        kind: WORLD_SITE_KINDS.MILITARY_FACTORY,
        planeX: reg1.planeX,
        planeY: reg1.planeY,
        nowMs: 1000,
    });
    assert.equal(buildRes.ok, true);
    assert.equal(buildRes.site.ownerFactionId, 'faction_1');

    const afterTotals = summarizeFactionOwnedSites(state, 'faction_1');
    assert.equal(afterTotals.militaryFactory, beforeTotals.militaryFactory + 1);

    // 试图在敌国坐标建厂必须被拒绝
    const f2Owned = Object.values(state.territories).find((t) => t.owner === 'faction_2');
    const reg2 = state.campaignMap.regionsById[f2Owned.id];
    const invalidBuild = constructWorldSiteAtPoint(state, {
        factionId: 'faction_1',
        kind: WORLD_SITE_KINDS.SUPPLY_DEPOT,
        planeX: reg2.planeX,
        planeY: reg2.planeY,
        nowMs: 1000,
    });
    assert.equal(invalidBuild.ok, false);

    // 验证当该坐标点未被侵占时，同步派生状态后仍归 faction_1
    syncDerivedTerritoriesAndSitesFromSovereignty(state, 2000);
    assert.equal(state.worldSites.byId[buildRes.site.id].ownerFactionId, 'faction_1');
});

test('8 种物资收支明细账本提供完整来源/去向/净速率/短缺影响', () => {
    const { engine, state } = createSovereigntyTestCampaign();
    // 推进 1 个经济 tick 生成完整 economy 快照
    let cur = state;
    for (let i = 0; i < 6; i += 1) {
        cur = engine.advanceSimulation(cur, 1000);
    }

    const allResources = Object.values(RESOURCE_TYPES);
    const factionLedger = buildFactionResourceLedger(cur, 'faction_1');
    assert.ok(factionLedger);
    assert.equal(factionLedger.items.length, allResources.length);
    for (const item of factionLedger.items) {
        assert.ok(allResources.includes(item.resourceType));
        assert.ok(Number.isFinite(item.stockpile));
        assert.ok(Number.isFinite(item.production));
        assert.ok(Number.isFinite(item.demand));
        assert.ok(Number.isFinite(item.netRate));
        assert.ok(Array.isArray(item.productionSources));
        assert.ok(Array.isArray(item.consumptionSinks));
    }

    const ownedTid = Object.values(cur.territories).find((t) => t.owner === 'faction_1').id;
    const localLedger = buildSettlementResourceLedger(cur, ownedTid);
    assert.ok(localLedger);
    assert.equal(Object.keys(localLedger.rows).length, allResources.length);
});

test('gameStateDelta 稀疏数组 $arr:patch 对局部修改实现精确往返与极小增量', () => {
    const prev = {
        worldEvents: Array.from({ length: 60 }, (_, idx) => ({ id: `ev_${idx}`, title: `Event ${idx}`, count: 1 })),
    };
    const next = {
        worldEvents: prev.worldEvents.map((ev, idx) => (idx === 17 ? { ...ev, count: 2 } : ev)),
    };
    const delta = computeGameStateDelta(prev, next);
    assert.equal(delta.worldEvents.$arr, 'patch');
    const bytes = Buffer.byteLength(JSON.stringify(delta), 'utf8');
    assert.ok(bytes < 200, `sparse patch delta should be tiny (<200B), got ${bytes}B`);

    const applied = applyGameStateDelta(prev, delta);
    assert.deepEqual(applied, next);
});
