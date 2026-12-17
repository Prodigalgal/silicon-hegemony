import test from 'node:test';
import assert from 'node:assert/strict';

import { createInitialGameState, START_LOCATION_MODE } from '../../src/game/utils.js';
import { RealtimeSimulationEngine } from '../../src/engine/RealtimeSimulationEngine.js';
import { createMissionFromCommandIntent } from '../../src/game/totalWarSandboxMissionSystem.js';
import { getAdjacentTerritories } from '../../src/game/mapUtils.js';
import { isFormationEntity } from '../../src/game/formations/formationCatalog.js';
import { consolidatePeacetimeOccupationTick } from '../../src/game/combat/frontlineResolutionSystem.js';

function createCampaignCombatState(seed = 'FRONTLINE-TEST-1') {
    const engine = new RealtimeSimulationEngine();
    const state = engine.initializeState(createInitialGameState([
        { name: 'Red Corps', isHuman: true },
        { name: 'Blue Corps', isHuman: false },
    ], {
        startMode: START_LOCATION_MODE.PROCEDURAL_CAMPAIGN,
        pixelSandbox: false,
        mapSeed: seed,
        regionCount: 48,
        archetype: 'continental',
    }));
    return { engine, state };
}

test('渐进战线侵蚀：重防地区在进攻中逐次推进突出部而非瞬间全占', () => {
    const { engine, state } = createCampaignCombatState('EROSION-SEED-48');
    const owned = Object.values(state.territories).find((t) => (
        t.owner === 'faction_1'
        && getAdjacentTerritories(t.id).some((id) => state.territories[id]?.owner !== 'faction_1')
        && (state.totalWarSandbox.entities.byTerritoryId[t.id] || [])
            .map((id) => state.totalWarSandbox.entities.byId[id])
            .filter((e) => e && isFormationEntity(e) && e.factionId === 'faction_1').length >= 2
    )) || Object.values(state.territories).find((t) => (
        t.owner === 'faction_1'
        && getAdjacentTerritories(t.id).some((id) => state.territories[id]?.owner !== 'faction_1')
    ));
    const targetId = getAdjacentTerritories(owned.id).find((id) => state.territories[id]?.owner !== 'faction_1');
    const target = state.territories[targetId];
    target.owner = 'faction_2';
    target.fort_level = 2;
    target.terrain = 'MOUNTAINS';

    // 给目标增厚防线韧性与耐久确保能够拉锯抵抗（避免随机生成敌方重装师反压单师步兵）
    const targetEntities = (state.totalWarSandbox.entities.byTerritoryId[targetId] || [])
        .map((id) => state.totalWarSandbox.entities.byId[id])
        .filter(Boolean);
    targetEntities.forEach((e) => {
        state.totalWarSandbox.entities.byId[e.id] = {
            ...e,
            factionId: 'faction_2',
            hp: 2200,
            maxHp: 2200,
            metadata: {
                ...(e.metadata || {}),
                formationBranch: 'infantry_division',
            },
        };
    });

    const attackerForm = Object.values(state.totalWarSandbox.entities.byId).find(
        (e) => e.territoryId === owned.id && isFormationEntity(e) && e.factionId === 'faction_1',
    );
    state.totalWarSandbox.entities.byId[attackerForm.id] = {
        ...attackerForm,
        metadata: {
            ...(attackerForm.metadata || {}),
            formationBranch: 'armored_division',
            representedCount: 10000,
        },
    };
    const intentRes = createMissionFromCommandIntent(state, {
        type: 'ASSAULT',
        factionId: 'faction_1',
        sourceTerritories: [owned.id],
        targetTerritory: targetId,
        entityPolicy: { count: 1, entityIds: [attackerForm.id] },
        durationMs: 12000,
    }, { nowMs: 0 });
    assert.equal(intentRes.ok, true);

    // 先走完 1s 集结准备期，再推进交火期（按 10x 拟真战争节奏多推数步），观察地区逐步被侵蚀且并未直接翻面
    let nextState = engine.advanceSimulation(state, 1200);
    for (let step = 0; step < 8; step += 1) {
        nextState = engine.advanceSimulation(nextState, 3500);
    }
    const occMid = nextState.totalWarSandbox.occupation.byTerritoryId[targetId];
    const progressMid = occMid.progressByFactionId.faction_1 ?? 0;

    assert.equal(nextState.territories[targetId].owner, 'faction_2');
    assert.equal(occMid.contested, true);
    assert.ok(progressMid > 0.03 && progressMid < 0.96, `expected partial erosion (0.03..0.96), got ${progressMid}`);
    assert.ok(occMid.cohesion < 1 && occMid.cohesion > 0.24, `expected cohesion erosion, got ${occMid.cohesion}`);
    assert.equal(occMid.frontSourceByFactionId.faction_1, owned.id);

    // 停火和平期守军在补给畅通时可逐步收复部分遗留侵蚀并恢复韧性
    Object.values(nextState.totalWarSandbox.missions.byId).forEach((m) => {
        m.status = 'completed';
    });
    nextState.territories[targetId].has_supply_shortage = false;
    consolidatePeacetimeOccupationTick(nextState, 12000);
    const occAfterPeace = nextState.totalWarSandbox.occupation.byTerritoryId[targetId];
    assert.ok((occAfterPeace.progressByFactionId.faction_1 ?? 0) < progressMid);
    assert.ok(occAfterPeace.cohesion > occMid.cohesion);
});

test('持续激烈抗战与重压消耗后，防线韧性跌破临界触发突然溃败垮台并突破占领', () => {
    const { engine, state } = createCampaignCombatState('COLLAPSE-SEED-76');
    const owned = Object.values(state.territories).find((t) => (
        t.owner === 'faction_1'
        && getAdjacentTerritories(t.id).some((id) => state.territories[id]?.owner !== 'faction_1')
        && (state.totalWarSandbox.entities.byTerritoryId[t.id] || [])
            .map((id) => state.totalWarSandbox.entities.byId[id])
            .filter((e) => e && isFormationEntity(e) && e.factionId === 'faction_1').length >= 2
    )) || Object.values(state.territories).find((t) => (
        t.owner === 'faction_1'
        && getAdjacentTerritories(t.id).some((id) => state.territories[id]?.owner !== 'faction_1')
    ));
    const targetId = getAdjacentTerritories(owned.id).find((id) => state.territories[id]?.owner !== 'faction_1');
    const target = state.territories[targetId];
    target.owner = 'faction_2';
    target.terrain = 'PLAINS';
    target.fort_level = 0;
    target.has_supply_shortage = true;
    const collapsePairKey = owned.id < targetId ? `${owned.id}|${targetId}` : `${targetId}|${owned.id}`;
    state.campaignMap.riverEdgeKeys = (state.campaignMap.riverEdgeKeys || []).filter((k) => k !== collapsePairKey);
    (state.totalWarSandbox.entities.byTerritoryId[targetId] || []).forEach((id) => {
        const e = state.totalWarSandbox.entities.byId[id];
        if (e) {
            state.totalWarSandbox.entities.byId[id] = { ...e, factionId: 'faction_2', hp: 1600, maxHp: 1600 };
        }
    });

    // 预先设定守军处于高渗透与高疲劳的持续苦战状态，但依然保有完整存活守军单位
    state.totalWarSandbox.occupation.byTerritoryId[targetId] = {
        ...state.totalWarSandbox.occupation.byTerritoryId[targetId],
        controllerFactionId: 'faction_2',
        status: 'contested',
        contested: true,
        progressByFactionId: { faction_1: 0.44 },
        cohesion: 0.30,
        frontSourceByFactionId: { faction_1: owned.id },
    };

    const form = Object.values(state.totalWarSandbox.entities.byId).find(
        (e) => e.territoryId === owned.id && isFormationEntity(e) && e.factionId === 'faction_1',
    );
    const res = createMissionFromCommandIntent(state, {
        type: 'ASSAULT',
        factionId: 'faction_1',
        sourceTerritories: [owned.id],
        targetTerritory: targetId,
        entityPolicy: { count: 1, entityIds: [form.id] },
        durationMs: 18000,
    }, { nowMs: 0 });
    assert.equal(res.ok, true);

    // 冻结所有地块与实体（模拟 Redux 不可变约束），推进至交战并触发防线崩塌
    Object.values(state.territories).forEach((t) => Object.freeze(t));
    Object.values(state.totalWarSandbox.entities.byId).forEach((e) => {
        if (e.metadata) Object.freeze(e.metadata);
        Object.freeze(e);
    });

    let cur = engine.advanceSimulation(state, 1200);
    cur = engine.advanceSimulation(cur, 5500);
    cur = engine.advanceSimulation(cur, 3500);

    const occFinal = cur.totalWarSandbox.occupation.byTerritoryId[targetId];
    assert.equal(cur.territories[targetId].owner, 'faction_1');
    assert.equal(occFinal.contested, false);
    assert.equal(occFinal.progressByFactionId.faction_1, 1);
    assert.ok(occFinal.collapsedAtMs > 0);
    assert.ok(cur.totalWarSandbox.combatEvents.recent.some((ev) => ev.territoryId === targetId && ev.collapsed === true));
});

test('弱势试探会被强固守军反推拉锯，增派指定多支主力军团可扭转战线推进并夺城', async () => {
    const { RealtimeSimulationEngine } = await import('../../src/engine/RealtimeSimulationEngine.js');
    const { ACTION_TYPES } = await import('../../src/game/constants.js');
    const { createInitialGameState, START_LOCATION_MODE } = await import('../../src/game/utils.js');
    const { getAdjacentTerritories } = await import('../../src/game/mapUtils.js');
    const { isFormationEntity } = await import('../../src/game/formations/formationCatalog.js');
    const {
        UNIT_ENTITY_TYPES,
        VEHICLE_ENTITY_TYPES,
        BUILDING_ENTITY_TYPES,
        createOccupationState,
        createWorldEntity,
        indexWorldEntities,
    } = await import('../../src/game/totalWarSandboxSchema.js');

    const rawState = createInitialGameState(
        [
            { name: 'Faction One', isHuman: true },
            { name: 'Faction Two', isHuman: false },
        ],
        {
            startMode: START_LOCATION_MODE.PROCEDURAL_CAMPAIGN,
            pixelSandbox: false,
            mapSeed: 'SH-TUG-OF-WAR-01',
            regionCount: 36,
            archetype: 'continental',
        },
    );
    const engine = new RealtimeSimulationEngine();
    const state = engine.initializeState(rawState);

    const ownedTerritories = Object.values(state.territories).filter((t) => t.owner === 'faction_1');
    const source = ownedTerritories.find((t) =>
        getAdjacentTerritories(t.id).some((nbId) => state.territories[nbId]?.owner !== 'faction_1'),
    ) || ownedTerritories[0];
    const targetId = getAdjacentTerritories(source.id).find((nbId) => state.territories[nbId]?.owner !== 'faction_1')
        || getAdjacentTerritories(source.id)[0];

    state.territories[targetId].owner = 'faction_2';
    state.territories[targetId].terrain = 'PLAINS';
    state.territories[targetId].fort_level = 1;
    const tugPairKey = source.id < targetId ? `${source.id}|${targetId}` : `${targetId}|${source.id}`;
    state.campaignMap.riverEdgeKeys = (state.campaignMap.riverEdgeKeys || []).filter((k) => k !== tugPairKey);
    state.factions.faction_1.actionPoints = 12;
    state.factions.faction_1.operationSlots = 4;
    state.factions.faction_1.money = 5000;
    state.factions.faction_1.supplies = 500;

    const allFormations = Object.values(state.totalWarSandbox.entities.byId).filter(isFormationEntity);
    const templateFormation = allFormations.find((e) => e.factionId === 'faction_1') || allFormations[0];
    const remainingEntities = Object.values(state.totalWarSandbox.entities.byId)
        .filter((e) => e.territoryId !== source.id && e.territoryId !== targetId);

    const makeCorps = (overrides) => ({
        ...templateFormation,
        state: 'idle',
        missionId: null,
        stats: {
            ...(templateFormation?.stats || {}),
            ...(overrides.stats || {}),
        },
        metadata: {
            ...(templateFormation?.metadata || {}),
            actionPoints: 6,
            maxActionPoints: 6,
            ...(overrides.metadata || {}),
        },
        ...overrides,
    });

    state.totalWarSandbox.entities = indexWorldEntities([
        ...remainingEntities,
        makeCorps({
            id: 'weak_militia',
            type: UNIT_ENTITY_TYPES.MILITIA,
            factionId: 'faction_1',
            territoryId: source.id,
            position: { longitude: source.longitude, latitude: source.latitude },
            hp: 25,
            maxHp: 25,
            stats: { attack: 4, defense: 3, speed: 14, firepower: 4, breakthrough: 2 },
            metadata: { ...(templateFormation?.metadata || {}), formationKind: 'militia', actionPoints: 6, maxActionPoints: 6, manpower: 250 },
        }),
        makeCorps({
            id: 'heavy_tank_1',
            type: VEHICLE_ENTITY_TYPES.TANK,
            factionId: 'faction_1',
            territoryId: source.id,
            position: { longitude: source.longitude, latitude: source.latitude },
            hp: 650,
            maxHp: 650,
            stats: { attack: 160, defense: 75, speed: 14, firepower: 160, breakthrough: 120 },
            metadata: { ...(templateFormation?.metadata || {}), formationBranch: 'armored_division', formationKind: 'armor', actionPoints: 6, maxActionPoints: 6, manpower: 4800 },
        }),
        makeCorps({
            id: 'heavy_tank_2',
            type: VEHICLE_ENTITY_TYPES.TANK,
            factionId: 'faction_1',
            territoryId: source.id,
            position: { longitude: source.longitude, latitude: source.latitude },
            hp: 650,
            maxHp: 650,
            stats: { attack: 160, defense: 75, speed: 14, firepower: 160, breakthrough: 120 },
            metadata: { ...(templateFormation?.metadata || {}), formationBranch: 'armored_division', formationKind: 'armor', actionPoints: 6, maxActionPoints: 6, manpower: 4800 },
        }),
        makeCorps({
            id: 'heavy_inf_1',
            type: UNIT_ENTITY_TYPES.INFANTRY,
            factionId: 'faction_1',
            territoryId: source.id,
            position: { longitude: source.longitude, latitude: source.latitude },
            hp: 480,
            maxHp: 480,
            stats: { attack: 110, defense: 60, speed: 12, firepower: 110, breakthrough: 80 },
            metadata: { ...(templateFormation?.metadata || {}), formationBranch: 'infantry_division', formationKind: 'infantry', actionPoints: 6, maxActionPoints: 6, manpower: 4000 },
        }),
        makeCorps({
            id: 'bravo_def_1',
            type: UNIT_ENTITY_TYPES.INFANTRY,
            factionId: 'faction_2',
            territoryId: targetId,
            position: { longitude: state.territories[targetId].longitude, latitude: state.territories[targetId].latitude },
            hp: 180,
            maxHp: 180,
            stats: { attack: 42, defense: 35, speed: 10, firepower: 42 },
            metadata: { ...(templateFormation?.metadata || {}), formationBranch: 'infantry_division', formationKind: 'infantry', actionPoints: 6, maxActionPoints: 6, manpower: 2200 },
        }),
        makeCorps({
            id: 'bravo_def_2',
            type: UNIT_ENTITY_TYPES.INFANTRY,
            factionId: 'faction_2',
            territoryId: targetId,
            position: { longitude: state.territories[targetId].longitude, latitude: state.territories[targetId].latitude },
            hp: 180,
            maxHp: 180,
            stats: { attack: 42, defense: 35, speed: 10, firepower: 42 },
            metadata: { ...(templateFormation?.metadata || {}), formationBranch: 'infantry_division', formationKind: 'infantry', actionPoints: 6, maxActionPoints: 6, manpower: 2200 },
        }),
        createWorldEntity({
            id: 'bravo_fort',
            type: BUILDING_ENTITY_TYPES.FORTIFICATION,
            factionId: 'faction_2',
            territoryId: targetId,
            position: { longitude: state.territories[targetId].longitude, latitude: state.territories[targetId].latitude },
            hp: 240,
            maxHp: 240,
            stats: { defense: 35 },
        }),
    ]);

    state.totalWarSandbox.occupation.byTerritoryId[targetId] = createOccupationState({
        territoryId: targetId,
        ownerFactionId: 'faction_2',
        contested: true,
        cohesion: 0.78,
        progressByFactionId: { faction_1: 0.30 },
        frontSourceByFactionId: { faction_1: source.id },
    });

    const probeSubmitted = engine.submitPlayerOperations(state, 'faction_1', [{
        type: ACTION_TYPES.ATTACK,
        from_territory_id: source.id,
        to_territory_id: targetId,
        entityPolicy: { count: 1, entityIds: ['weak_militia'] },
    }]);
    let cur = engine.advanceSimulation(probeSubmitted, 1200);
    cur = engine.advanceSimulation(cur, 3200);

    const occMid = cur.totalWarSandbox.occupation.byTerritoryId[targetId];
    assert.equal(
        occMid.frontTrend,
        'pushed_back',
        `expected defender counter-push under weak assault, got ${occMid.frontTrend}`,
    );
    assert.ok((occMid.frontMomentum ?? 0) < 0, `expected negative momentum, got ${occMid.frontMomentum}`);
    assert.ok((occMid.progressByFactionId.faction_1 ?? 0) < 0.30);

    const reinforceSubmitted = engine.submitPlayerOperations(cur, 'faction_1', [{
        type: ACTION_TYPES.ATTACK,
        from_territory_id: source.id,
        to_territory_id: targetId,
        entityPolicy: { count: 3, entityIds: ['heavy_tank_1', 'heavy_tank_2', 'heavy_inf_1'] },
    }]);
    cur = engine.advanceSimulation(reinforceSubmitted, 1200);
    const reinforceMission = Object.values(cur.totalWarSandbox.missions.byId)
        .find((m) => m.assignedEntityIds?.includes('heavy_tank_1'));
    assert.ok(reinforceMission, 'reinforcement mission should be created with chosen corps');
    assert.deepEqual(
        [...reinforceMission.assignedEntityIds].sort(),
        ['heavy_inf_1', 'heavy_tank_1', 'heavy_tank_2'],
    );

    cur = engine.advanceSimulation(cur, 1500);
    const occReinforced = cur.totalWarSandbox.occupation.byTerritoryId[targetId];
    assert.equal(occReinforced.frontTrend, 'advancing');
    assert.ok((occReinforced.frontMomentum ?? 0) > 0, `expected positive momentum after reinforcement, got ${occReinforced.frontMomentum}`);
    assert.ok((occReinforced.progressByFactionId.faction_1 ?? 0) > (occMid.progressByFactionId.faction_1 ?? 0));

    for (let step = 0; step < 60 && cur.territories[targetId].owner !== 'faction_1'; step += 1) {
        cur = engine.advanceSimulation(cur, 3500);
    }
    assert.equal(cur.territories[targetId].owner, 'faction_1');
    assert.equal(cur.totalWarSandbox.occupation.byTerritoryId[targetId].progressByFactionId.faction_1, 1);
});

test('多战段非均衡推进：装甲师与步兵在不同战段拉出真实突出部差距，不会齐头并进', () => {
    const { engine, state } = createCampaignCombatState('MULTI-SECTOR-SALIENT-1');
    const owned = Object.values(state.territories).find((t) => (
        t.owner === 'faction_1'
        && getAdjacentTerritories(t.id).some((id) => state.territories[id]?.owner !== 'faction_1')
    ));
    const targetId = getAdjacentTerritories(owned.id).find((id) => state.territories[id]?.owner !== 'faction_1');
    const target = state.territories[targetId];
    target.owner = 'faction_2';
    target.terrain = 'PLAINS';
    target.fort_level = 1;

    // 强化守军耐久以观察持续的多战段非均衡推进
    (state.totalWarSandbox.entities.byTerritoryId[targetId] || []).forEach((id) => {
        const e = state.totalWarSandbox.entities.byId[id];
        if (e) {
            state.totalWarSandbox.entities.byId[id] = { ...e, factionId: 'faction_2', hp: 2400, maxHp: 2400 };
        }
    });

    const sourceFormations = (state.totalWarSandbox.entities.byTerritoryId[owned.id] || [])
        .map((id) => state.totalWarSandbox.entities.byId[id])
        .filter((e) => e && isFormationEntity(e) && e.factionId === 'faction_1');
    assert.ok(sourceFormations.length >= 1);
    // 将第一支部队设为装甲师以撕开尖刀突出部
    sourceFormations[0].metadata = { ...(sourceFormations[0].metadata || {}), formationBranch: 'armored_division', ap: 4, maxAp: 4 };

    const res = createMissionFromCommandIntent(state, {
        type: 'ASSAULT',
        factionId: 'faction_1',
        sourceTerritories: [owned.id],
        targetTerritory: targetId,
        entityPolicy: { count: Math.min(3, sourceFormations.length), entityIds: sourceFormations.slice(0, 3).map((e) => e.id) },
    }, { nowMs: 0 });
    assert.equal(res.ok, true);

    let cur = engine.advanceSimulation(state, 1200);
    for (let step = 0; step < 5; step += 1) {
        cur = engine.advanceSimulation(cur, 3500);
    }

    const occ = cur.totalWarSandbox.occupation.byTerritoryId[targetId];
    const sectors = occ?.frontSectorsByFactionId?.faction_1;
    assert.ok(Array.isArray(sectors) && sectors.length === 5, `expected 5 frontline sectors, got ${JSON.stringify(sectors)}`);
    const spread = Math.max(...sectors) - Math.min(...sectors);
    assert.ok(spread > 0.04, `expected non-uniform sector breakthrough salient (spread > 0.04), got spread=${spread} sectors=${JSON.stringify(sectors)}`);
    const assign = occ?.frontSectorAssignmentsByFactionId?.faction_1;
    assert.ok(assign && Number.isInteger(assign.attackerSectorByEntityId[sourceFormations[0].id]), 'armored spearhead should be assigned a frontline sector');
});

test('孤立合围无友方退路时守军在防线崩盘后被彻底全歼，并写入全歼战报事件', () => {
    const { engine, state } = createCampaignCombatState('ENCIRCLEMENT-WIPE-1');
    const owned = Object.values(state.territories).find((t) => (
        t.owner === 'faction_1'
        && getAdjacentTerritories(t.id).some((id) => state.territories[id]?.owner !== 'faction_1')
        && (state.totalWarSandbox.entities.byTerritoryId[t.id] || [])
            .map((id) => state.totalWarSandbox.entities.byId[id])
            .filter((e) => e && isFormationEntity(e) && e.factionId === 'faction_1').length >= 2
    )) || Object.values(state.territories).find((t) => (
        t.owner === 'faction_1'
        && getAdjacentTerritories(t.id).some((id) => state.territories[id]?.owner !== 'faction_1')
    ));
    const targetId = getAdjacentTerritories(owned.id).find((id) => state.territories[id]?.owner !== 'faction_1');
    const target = state.territories[targetId];
    target.owner = 'faction_2';
    target.terrain = 'PLAINS';
    target.fort_level = 0;
    target.has_supply_shortage = true;
    const collapsePairKey = owned.id < targetId ? `${owned.id}|${targetId}` : `${targetId}|${owned.id}`;
    state.campaignMap.riverEdgeKeys = (state.campaignMap.riverEdgeKeys || []).filter((k) => k !== collapsePairKey);

    // 将目标四周所有相邻地块设为 faction_1 控制，制造彻底合围无退路口袋
    getAdjacentTerritories(targetId).forEach((nbId) => {
        if (state.territories[nbId]) state.territories[nbId].owner = 'faction_1';
    });

    const targetDefenders = (state.totalWarSandbox.entities.byTerritoryId[targetId] || [])
        .map((id) => state.totalWarSandbox.entities.byId[id])
        .filter((e) => e && isFormationEntity(e));
    assert.ok(targetDefenders.length >= 1);
    targetDefenders.forEach((d) => {
        state.totalWarSandbox.entities.byId[d.id] = { ...d, factionId: 'faction_2', hp: 500, maxHp: 900 };
    });

    // 设置高侵蚀+低韧性确保本次交火触发防线崩塌
    state.totalWarSandbox.occupation.byTerritoryId[targetId] = {
        ...state.totalWarSandbox.occupation.byTerritoryId[targetId],
        controllerFactionId: 'faction_2',
        status: 'contested',
        contested: true,
        progressByFactionId: { faction_1: 0.62 },
        cohesion: 0.22,
        frontSourceByFactionId: { faction_1: owned.id },
    };

    const form = Object.values(state.totalWarSandbox.entities.byId).find(
        (e) => e.territoryId === owned.id && isFormationEntity(e) && e.factionId === 'faction_1',
    );
    const res = createMissionFromCommandIntent(state, {
        type: 'ASSAULT',
        factionId: 'faction_1',
        sourceTerritories: [owned.id],
        targetTerritory: targetId,
        entityPolicy: { count: 1, entityIds: [form.id] },
    }, { nowMs: 0 });
    assert.equal(res.ok, true);

    let cur = engine.advanceSimulation(state, 1200);
    cur = engine.advanceSimulation(cur, 4000);
    assert.equal(cur.territories[targetId].owner, 'faction_1');

    // 合围袋内所有守军必须全部被全歼（DEAD，hp === 0），绝不能凭空逃走
    targetDefenders.forEach((d) => {
        const finalDef = cur.totalWarSandbox.entities.byId[d.id];
        assert.equal(finalDef.state, 'dead');
        assert.equal(finalDef.hp, 0);
    });
    assert.ok(
        cur.totalWarSandbox.combatEvents.recent.some((ev) => ev.type === 'formation_annihilated' && ev.territoryId === targetId),
        'encirclement wipeout should emit formation_annihilated event',
    );
});

test('攻势取消或撤回后无其他交战任务时，战线动量与视觉活跃交火标志立刻归零停止拉扯', async () => {
    const { cancelMission } = await import('../../src/game/totalWarSandboxMissionSystem.js');
    const { StrategicMotionTracker } = await import('../../src/strategic/strategicMapMotion.js');
    const { engine, state } = createCampaignCombatState('SETTLE-HOLDING-1');
    const owned = Object.values(state.territories).find((t) => (
        t.owner === 'faction_1'
        && getAdjacentTerritories(t.id).some((id) => state.territories[id]?.owner !== 'faction_1')
        && (state.totalWarSandbox.entities.byTerritoryId[t.id] || [])
            .map((id) => state.totalWarSandbox.entities.byId[id])
            .filter((e) => e && isFormationEntity(e) && e.factionId === 'faction_1').length >= 2
    )) || Object.values(state.territories).find((t) => (
        t.owner === 'faction_1'
        && getAdjacentTerritories(t.id).some((id) => state.territories[id]?.owner !== 'faction_1')
    ));
    const targetId = getAdjacentTerritories(owned.id).find((id) => state.territories[id]?.owner !== 'faction_1');
    const target = state.territories[targetId];
    target.owner = 'faction_2';
    target.fort_level = 2;
    (state.totalWarSandbox.entities.byTerritoryId[targetId] || []).forEach((id) => {
        const e = state.totalWarSandbox.entities.byId[id];
        if (e) state.totalWarSandbox.entities.byId[id] = { ...e, factionId: 'faction_2', hp: 2200, maxHp: 2200 };
    });

    const attackerForm = Object.values(state.totalWarSandbox.entities.byId).find(
        (e) => e.territoryId === owned.id && isFormationEntity(e) && e.factionId === 'faction_1',
    );
    const res = createMissionFromCommandIntent(state, {
        type: 'ASSAULT',
        factionId: 'faction_1',
        sourceTerritories: [owned.id],
        targetTerritory: targetId,
        entityPolicy: { count: 1, entityIds: [attackerForm.id] },
    }, { nowMs: 0 });
    assert.equal(res.ok, true);

    let cur = engine.advanceSimulation(state, 1200);
    cur = engine.advanceSimulation(cur, 3200);

    const tracker = new StrategicMotionTracker();
    const activeMotion = tracker.step(1.0, cur);
    const frontWhileFighting = activeMotion.fronts.get(targetId);
    assert.ok(frontWhileFighting && frontWhileFighting.hasActiveCombat === true, 'active assault should mark hasActiveCombat=true');

    const cancelled = cancelMission(cur, res.mission.id, 'tactical halt');
    assert.equal(cancelled.ok, true);
    const occAfterStop = cur.totalWarSandbox.occupation.byTerritoryId[targetId];
    assert.equal(occAfterStop.frontTrend, 'holding');
    assert.equal(occAfterStop.frontMomentum, 0);
    assert.equal(occAfterStop.resistanceIntensity, 0);

    const quietMotion = tracker.step(1.05, cur);
    const frontAfterStop = quietMotion.fronts.get(targetId);
    assert.ok(frontAfterStop, 'partial salient should remain visible after cease-fire');
    assert.equal(frontAfterStop.hasActiveCombat, false);
    assert.equal(frontAfterStop.trend, 'holding');
    assert.equal(frontAfterStop.ratioVel, 0);
});

test('敌对双方同时对攻同一对邻省时绝不产生双突出部，且 StrategicMotionTracker 不会合成反向 isPrePush 平行战线', async () => {
    const { StrategicMotionTracker } = await import('../../src/strategic/strategicMapMotion.js');
    const { engine, state } = createCampaignCombatState('MUTUAL-HEADON-SINGLE-FRONT-1');
    const owned = Object.values(state.territories).find((t) => (
        t.owner === 'faction_1'
        && getAdjacentTerritories(t.id).some((id) => state.territories[id]?.owner !== 'faction_1')
        && (state.totalWarSandbox.entities.byTerritoryId[t.id] || [])
            .map((id) => state.totalWarSandbox.entities.byId[id])
            .filter((e) => e && isFormationEntity(e) && e.factionId === 'faction_1').length >= 2
    )) || Object.values(state.territories).find((t) => (
        t.owner === 'faction_1'
        && getAdjacentTerritories(t.id).some((id) => state.territories[id]?.owner !== 'faction_1')
    ));
    const targetId = getAdjacentTerritories(owned.id).find((id) => state.territories[id]?.owner !== 'faction_1');
    const target = state.territories[targetId];
    target.owner = 'faction_2';
    target.fort_level = 1;
    owned.fort_level = 1;

    // 双方均备齐充足健康编组
    const f1Forms = (state.totalWarSandbox.entities.byTerritoryId[owned.id] || [])
        .map((id) => state.totalWarSandbox.entities.byId[id])
        .filter((e) => e && isFormationEntity(e) && e.factionId === 'faction_1');
    const f2Forms = (state.totalWarSandbox.entities.byTerritoryId[targetId] || [])
        .map((id) => state.totalWarSandbox.entities.byId[id])
        .filter((e) => e && isFormationEntity(e));
    assert.ok(f1Forms.length >= 1 && f2Forms.length >= 1);
    f2Forms.forEach((d) => {
        state.totalWarSandbox.entities.byId[d.id] = {
            ...d,
            factionId: 'faction_2',
            hp: 1800,
            maxHp: 1800,
            ap: 4,
            maxAp: 4,
        };
    });
    f1Forms.forEach((a) => {
        state.totalWarSandbox.entities.byId[a.id] = {
            ...a,
            hp: 1800,
            maxHp: 1800,
            ap: 4,
            maxAp: 4,
        };
    });

    const m1 = createMissionFromCommandIntent(state, {
        type: 'ASSAULT',
        factionId: 'faction_1',
        sourceTerritories: [owned.id],
        targetTerritory: targetId,
        entityPolicy: { count: 1, entityIds: [f1Forms[0].id] },
    }, { nowMs: 0 });
    const m2 = createMissionFromCommandIntent(state, {
        type: 'ASSAULT',
        factionId: 'faction_2',
        sourceTerritories: [targetId],
        targetTerritory: owned.id,
        entityPolicy: { count: 1, entityIds: [f2Forms[0].id] },
    }, { nowMs: 0 });
    assert.equal(m1.ok, true);
    assert.equal(m2.ok, true);

    const tracker = new StrategicMotionTracker();
    // 1. 刚开始同时集结推进（双方尚无真实占领进度）：绝不合成两条反向 isPrePush 平行条带
    const prepMotion = tracker.step(0.2, state);
    assert.equal(
        Boolean(prepMotion.frontsByKey.get(`${targetId}|faction_1`) && prepMotion.frontsByKey.get(`${owned.id}|faction_2`)),
        false,
        'simultaneous head-on prePush must never render dual opposing strips',
    );

    // 2. 连续推演多个战报周期：两省绝不能同时存在指向对方的 >= 0.02 突出部，视觉追踪器也最多只展示单侧战线
    let cur = state;
    for (let stepIdx = 1; stepIdx <= 5; stepIdx += 1) {
        cur = engine.advanceSimulation(cur, 1500);
        const occTarget = cur.totalWarSandbox.occupation.byTerritoryId[targetId];
        const occOwned = cur.totalWarSandbox.occupation.byTerritoryId[owned.id];
        const f1InTarget = Number(occTarget?.progressByFactionId?.faction_1) || 0;
        const f2InOwned = Number(occOwned?.progressByFactionId?.faction_2) || 0;
        assert.equal(
            f1InTarget >= 0.02 && f2InOwned >= 0.02,
            false,
            `step ${stepIdx}: opposing salients must never coexist across ${owned.id}<->${targetId} (f1InTarget=${f1InTarget}, f2InOwned=${f2InOwned})`,
        );

        const motion = tracker.step(0.2 + stepIdx * 0.5, cur);
        const hasFrontA = (motion.frontsByKey.get(`${targetId}|faction_1`)?.ratio ?? 0) >= 0.015;
        const hasFrontB = (motion.frontsByKey.get(`${owned.id}|faction_2`)?.ratio ?? 0) >= 0.015;
        assert.equal(
            hasFrontA && hasFrontB,
            false,
            `step ${stepIdx}: StrategicMotionTracker must never expose dual opposing fronts on ${owned.id}<->${targetId}`,
        );
    }
});
