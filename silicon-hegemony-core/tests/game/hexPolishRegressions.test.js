import test from 'node:test';
import assert from 'node:assert/strict';

import { createInitialGameState, START_LOCATION_MODE } from '../../src/game/utils.js';
import { getTerritoryControlShare, canShareTerritoryAccess, DIPLOMACY_STATES, buildRelationKey } from '../../src/game/diplomacySystem.js';
import { computeTerritoryAirDefensePower } from '../../src/game/missions/airNavalMission.js';
import { replenishFormationsApTick, replenishFormationsManpowerTick } from '../../src/game/formations/formationApRules.js';
import { createTacticalTileMission, constructTacticalTileDefense } from '../../src/game/tactical/tacticalTileOrders.js';
import { advanceTacticalTileMissions } from '../../src/game/tactical/tacticalTileCombat.js';
import { isLiveGroundFormationEntity } from '../../src/game/tactical/tacticalTilePathfinding.js';
import { computeTacticalPocketEncirclements, syncMacroStatesFromTacticalTiles } from '../../src/game/tactical/tacticalTileState.js';
import { MISSION_TYPES } from '../../src/game/totalWarSandboxSchema.js';
import { isNoisyMicroCombatEvent, formatEntityDisplayName, formatMissionTypeLabel } from '../../src/game/formatters/combatTextFormatter.js';
import { formatEarthRegionShortName, localizeCountryName } from '../../src/game/campaignMap/earthLocaleNames.js';

function createHexSandboxState(seed = 'HEX-POLISH-REG-1') {
    const state = createInitialGameState([
        { name: 'Blue Republic', isHuman: true },
        { name: 'Red Empire', isHuman: false },
        { name: 'Gold Union', isHuman: false },
    ], {
        startMode: START_LOCATION_MODE.PROCEDURAL_CAMPAIGN,
        pixelSandbox: false,
        mapSeed: seed,
        regionCount: 36,
        archetype: 'continental',
    });
    state.factions.faction_1.money = 5000;
    state.factions.faction_2.money = 5000;
    state.factions.faction_3.money = 5000;
    return state;
}

test('单势力部分占领中立省（owner === null 但 partitionByFactionId > 0）正确享有控制权与通行权', () => {
    const state = createHexSandboxState('HEX-PARTIAL-NEUTRAL');
    const neutralT = Object.values(state.territories).find((t) => !t.owner);
    assert.ok(neutralT);
    neutralT.partitionByFactionId = { faction_1: 0.35 };

    assert.ok(Math.abs(getTerritoryControlShare(neutralT, 'faction_1') - 0.35) < 1e-6);
    assert.equal(getTerritoryControlShare(neutralT, 'faction_2'), 0);
    assert.equal(canShareTerritoryAccess(state, 'faction_1', neutralT), true);
    assert.equal(canShareTerritoryAccess(state, 'faction_2', neutralT), false);
});

test('六角格野战防空阵地 (airDefByTileId) 纳入战区防空拦截战力，且孤立无补给源六角格正确触发合围与 AP/消耗惩罚', () => {
    const state = createHexSandboxState('HEX-AA-ENCIRCLE');
    const f1Tiles = state.campaignMap.tileIds.filter((tid) => state.tacticalTiles.ownerByTileId[tid] === 'faction_1');
    assert.ok(f1Tiles.length >= 2);
    const targetTileId = f1Tiles[0];
    const stateId = state.campaignMap.tilesById[targetTileId].stateId;

    const powerBefore = computeTerritoryAirDefensePower(state, 'faction_2', stateId).samPower;
    const buildRes = constructTacticalTileDefense(state, {
        factionId: 'faction_1',
        tileId: targetTileId,
        kind: 'air_defense_site',
    });
    assert.equal(buildRes.ok, true);
    const powerAfter = computeTerritoryAirDefensePower(state, 'faction_2', stateId).samPower;
    assert.ok(powerAfter > powerBefore, `expected tile air_defense_site to increase AA power (${powerBefore} -> ${powerAfter})`);

    // 构造完全被敌格包围且无首都/港口连通的孤立微地块（即使上面修筑了补给站也不能凭空产补给）
    const isolatedTid = state.campaignMap.tileIds.find((tid) => {
        const t = state.campaignMap.tilesById[tid];
        return t && !t.isCoast && (state.campaignMap.tileAdjacencyById[tid] || []).length >= 4;
    });
    assert.ok(isolatedTid);
    state.tacticalTiles.ownerByTileId[isolatedTid] = 'faction_1';
    state.tacticalTiles.depotByTileId[isolatedTid] = 2;
    (state.campaignMap.tileAdjacencyById[isolatedTid] || []).forEach((nb) => {
        state.tacticalTiles.ownerByTileId[nb] = 'faction_2';
    });
    state.tacticalTiles.ownerRevision = (state.tacticalTiles.ownerRevision || 0) + 1;

    const encircled = computeTacticalPocketEncirclements(state);
    assert.ok(encircled.includes(isolatedTid), 'isolated inland tile with depot must still be detected as encircled');

    // 将一支编队置于被合围六角格，验证 AP 恢复受 0.15x 惩罚且触发缺粮损耗
    const sampleUnit = Object.values(state.totalWarSandbox.entities.byId).find((e) => isLiveGroundFormationEntity(e) && e.factionId === 'faction_1' && e.tileId);
    assert.ok(sampleUnit);
    sampleUnit.tileId = isolatedTid;
    sampleUnit.territoryId = state.campaignMap.tilesById[isolatedTid].stateId;
    sampleUnit.metadata.ap = 1.0;
    sampleUnit.metadata.maxAp = 4;
    const hpBefore = sampleUnit.hp;
    replenishFormationsApTick(state);
    replenishFormationsManpowerTick(state);
    const updatedUnit = state.totalWarSandbox.entities.byId[sampleUnit.id];
    assert.ok(updatedUnit.metadata.ap < 1.35, `encircled hex unit AP regen should be throttled, got ${updatedUnit.metadata.ap}`);
    assert.ok(updatedUnit.hp < hpBefore, `encircled hex unit should suffer starvation attrition (${hpBefore} -> ${updatedUnit.hp})`);
});

test('三方争夺同一六角格保留独立进攻进度互不覆写，且后方接敌增援步进不卡死', () => {
    const state = createHexSandboxState('HEX-THREEWAY-MARCH');
    const map = state.campaignMap;
    // 找一块至少有 4 个相邻六角格的中间格作为争夺点
    const centerTid = map.tileIds.find((tid) => (map.tileAdjacencyById[tid] || []).length >= 4);
    assert.ok(centerTid);
    const nbs = map.tileAdjacencyById[centerTid];
    const f1Src = nbs[0];
    const f2Src = nbs[1];
    const f1Rear = (map.tileAdjacencyById[f1Src] || []).find((nb) => nb !== centerTid && nb !== f2Src);
    assert.ok(f1Rear);

    state.tacticalTiles.ownerByTileId[centerTid] = 'faction_3';
    state.tacticalTiles.ownerByTileId[f1Src] = 'faction_1';
    state.tacticalTiles.ownerByTileId[f1Rear] = 'faction_1';
    state.tacticalTiles.ownerByTileId[f2Src] = 'faction_2';
    state.totalWarSandbox.diplomacy.relations = {
        ...(state.totalWarSandbox.diplomacy?.relations || {}),
        [buildRelationKey('faction_1', 'faction_3')]: { state: DIPLOMACY_STATES.WAR, tension: 100 },
        [buildRelationKey('faction_2', 'faction_3')]: { state: DIPLOMACY_STATES.WAR, tension: 100 },
        [buildRelationKey('faction_1', 'faction_2')]: { state: DIPLOMACY_STATES.WAR, tension: 100 },
    };

    const f1Units = Object.values(state.totalWarSandbox.entities.byId).filter((e) => isLiveGroundFormationEntity(e) && e.factionId === 'faction_1');
    const f2Units = Object.values(state.totalWarSandbox.entities.byId).filter((e) => isLiveGroundFormationEntity(e) && e.factionId === 'faction_2');
    assert.ok(f1Units.length >= 2 && f2Units.length >= 1);

    // f1 两支部队：1 支在接敌格、1 支在后方 1 格处共同进攻 centerTid
    f1Units[0].tileId = f1Src;
    f1Units[0].territoryId = map.tilesById[f1Src].stateId;
    f1Units[0].metadata.ap = 4;
    f1Units[1].tileId = f1Rear;
    f1Units[1].territoryId = map.tilesById[f1Rear].stateId;
    f1Units[1].metadata.ap = 4;
    f2Units[0].tileId = f2Src;
    f2Units[0].territoryId = map.tilesById[f2Src].stateId;
    f2Units[0].metadata.ap = 4;

    const m1 = createTacticalTileMission(state, {
        factionId: 'faction_1',
        formationIds: [f1Units[0].id, f1Units[1].id],
        targetTileId: centerTid,
        missionType: MISSION_TYPES.ASSAULT_TILE,
    });
    const m2 = createTacticalTileMission(state, {
        factionId: 'faction_2',
        formationIds: [f2Units[0].id],
        targetTileId: centerTid,
        missionType: MISSION_TYPES.ASSAULT_TILE,
    });
    assert.equal(m1.ok, true, `m1 failed: ${m1.errors?.join(',')}`);
    assert.equal(m2.ok, true, `m2 failed: ${m2.errors?.join(',')}`);

    // 推进多帧，验证两方在 contendersByFactionId 中均保有独立进度，且后方增援部队成功前进至接敌格
    for (let step = 0; step < 6; step += 1) {
        advanceTacticalTileMissions(state, 1200, (step + 1) * 1200);
    }
    const combat = state.tacticalTiles.combatByTileId[centerTid];
    if (combat) {
        assert.ok(combat.contendersByFactionId?.faction_1, 'faction_1 progress should be tracked independently');
        assert.ok(combat.contendersByFactionId?.faction_2, 'faction_2 progress should be tracked independently');
    }
    assert.notEqual(state.totalWarSandbox.entities.byId[f1Units[1].id]?.tileId, f1Rear, 'rear reinforcement unit must advance instead of freezing at stepProgress=0');
});

test('首都大省微地块全部失守后自动触发迁都，且战报格式化过滤噪音并本地化地名/国家名', () => {
    const state = createHexSandboxState('HEX-CAPITAL-REASSIGN');
    const f1Territories = Object.values(state.territories).filter((t) => t.owner === 'faction_1');
    const capT = f1Territories.find((t) => t.is_capital);
    const otherT = f1Territories.find((t) => !t.is_capital);
    assert.ok(capT && otherT);

    (state.campaignMap.regionsById[capT.id]?.tileIds || []).forEach((tid) => {
        state.tacticalTiles.ownerByTileId[tid] = 'faction_2';
    });
    state.tacticalTiles.ownerRevision = (state.tacticalTiles.ownerRevision || 0) + 1;
    syncMacroStatesFromTacticalTiles(state);

    assert.equal(state.territories[capT.id].owner, 'faction_2');
    assert.equal(state.territories[capT.id].is_capital, false);
    const newCap = Object.values(state.territories).find((t) => t.owner === 'faction_1' && t.is_capital);
    assert.ok(newCap, 'faction_1 should reassign a new capital when original capital state flips via hex capture');

    // 验证战斗事件噪音过滤、实体展示名与地球地名中文化
    assert.equal(isNoisyMicroCombatEvent('shot_fired'), true);
    assert.equal(isNoisyMicroCombatEvent('miss'), true);
    assert.equal(isNoisyMicroCombatEvent('occupation_changed'), false);
    assert.equal(formatMissionTypeLabel('MOVE_TO_TILE', 'zh'), '六角格机动');
    assert.equal(formatMissionTypeLabel('FRONTLINE_ADVANCE', 'zh'), '战线多路推进');
    assert.equal(formatEntityDisplayName({ id: 'formation:neutral:Anhui, China:gar:02', type: 'infantry', factionId: null }, 'zh'), '中立守军');
    assert.equal(formatEarthRegionShortName('Qinghai', 'China', 'Qinghai, China', 'zh'), '青海');
    assert.equal(formatEarthRegionShortName('Qinghai', 'China', 'Qinghai, China', 'en'), 'Qinghai');
    assert.equal(localizeCountryName('United States of America'), '美国');
    assert.equal(localizeCountryName('China'), '中国');
});
