import test from 'node:test';
import assert from 'node:assert/strict';

import { generateCampaignMap, CAMPAIGN_REGION_COUNTS } from '../../src/game/campaignMap/campaignMapGenerator.js';
import { createInitialGameState, normalizeStartLocationConfig, START_LOCATION_MODE } from '../../src/game/utils.js';
import { PLANE_WIDTH_METRES, PLANE_HEIGHT_METRES, sampleCourseLeg, straightCourseLeg } from '../../src/game/battlefield/navigation/planarCourse.js';
import { RealtimeSimulationEngine } from '../../src/engine/RealtimeSimulationEngine.js';
import { createMissionFromCommandIntent } from '../../src/game/totalWarSandboxMissionSystem.js';
import { readFormationApState, resolveEdgeTraversalApCost } from '../../src/game/formations/formationApRules.js';
import { isFormationEntity } from '../../src/game/formations/formationCatalog.js';
import { getAdjacentTerritories } from '../../src/game/mapUtils.js';
import { indexWorldEntities } from '../../src/game/totalWarSandboxSchema.js';

test('默认战役生成 108 个战区，沙盘增加实际距离并保持旧航迹的归一化坐标', () => {
    const config = normalizeStartLocationConfig({ startMode: START_LOCATION_MODE.PROCEDURAL_CAMPAIGN });
    assert.equal(config.regionCount, 108);
    assert.equal(normalizeStartLocationConfig({ regionCount: 76 }).regionCount, 76);
    const map = generateCampaignMap({ seed: 'DEFAULT-SANDTABLE-EXTENT' });
    assert.equal(map.regionCount, 108);
    assert.deepEqual([PLANE_WIDTH_METRES, PLANE_HEIGHT_METRES], [3584, 2240]);
    const oldCourse = { x: 0.25, y: 0.5, yaw: Math.PI / 2, length: 672, curvature: 0 };
    assert.equal(sampleCourseLeg(oldCourse, oldCourse.length).planeX, 0.5);
    const course = straightCourseLeg([0.25, 0.5], [0.5, 0.5]);
    assert.equal(course.length, 896);
    assert.equal(sampleCourseLeg(course, course.length).planeX, 0.5);
});

test('generateCampaignMap 基于种子生成确定性的素板战区、水系与铁路拓扑', () => {
    const mapA = generateCampaignMap({
        seed: 'TEST-SEED-1948',
        regionCount: CAMPAIGN_REGION_COUNTS.COMPACT,
        archetype: 'continental',
    });
    const mapB = generateCampaignMap({
        seed: 'TEST-SEED-1948',
        regionCount: CAMPAIGN_REGION_COUNTS.COMPACT,
        archetype: 'continental',
    });
    const mapC = generateCampaignMap({
        seed: 'DIFFERENT-SEED-99',
        regionCount: CAMPAIGN_REGION_COUNTS.COMPACT,
        archetype: 'peninsula',
    });

    assert.equal(mapA.seed, 'TEST-SEED-1948');
    assert.ok(mapA.regionCount >= 24 && mapA.regionCount <= 55);
    assert.deepEqual(mapA.regionIds, mapB.regionIds);
    assert.deepEqual(mapA.borders, mapB.borders);
    assert.notDeepEqual(mapA.rivers, mapC.rivers);
    assert.ok(mapA.rails.length > 0);
    assert.ok(mapA.rivers.length >= 2);
});

test('战役模式开局生成师级编制与领地融合设施，且彻底消除零散房屋小人', () => {
    const state = createInitialGameState(
        [
            { name: 'Red Vanguard', isHuman: true },
            { name: 'Blue Pact', isHuman: false },
        ],
        {
            startMode: START_LOCATION_MODE.PROCEDURAL_CAMPAIGN,
            pixelSandbox: false,
            mapSeed: 'SH-FORMATION-CHECK',
            regionCount: 48,
            archetype: 'corridor',
        },
    );

    assert.ok(state.campaignMap);
    assert.equal(Object.keys(state.totalWarSandbox.agents.byId).length, 0);

    const entities = Object.values(state.totalWarSandbox.entities.byId);
    const houseEntities = entities.filter((e) => e.type === 'house');
    const formations = entities.filter((e) => isFormationEntity(e));

    assert.equal(houseEntities.length, 0);
    assert.ok(formations.length >= 40 && formations.length < 300);

    const capital = Object.values(state.territories).find((t) => t.owner === 'faction_1' && t.is_capital);
    assert.ok(capital);
    assert.ok(capital.facilities.commandCenter >= 1);
    assert.ok(capital.facilities.airDefense >= 1);
    assert.equal(capital.facilities.missileSilo, 0);
});

test('师级编制消耗与恢复行动点（AP），且消耗受地形与补给线约束', () => {
    const engine = new RealtimeSimulationEngine();
    const initial = createInitialGameState(
        [
            { name: 'Alpha', isHuman: true },
            { name: 'Beta', isHuman: false },
        ],
        {
            startMode: START_LOCATION_MODE.PROCEDURAL_CAMPAIGN,
            pixelSandbox: false,
            mapSeed: 'SH-AP-TEST-01',
            regionCount: 48,
            archetype: 'continental',
        },
    );
    let state = engine.initializeState(initial);

    const ownedTerritories = Object.values(state.territories).filter((t) => t.owner === 'faction_1');
    const source = ownedTerritories.find((t) =>
        getAdjacentTerritories(t.id).some((nbId) => state.territories[nbId]?.owner !== 'faction_1'),
    ) || ownedTerritories[0];
    const targetId = getAdjacentTerritories(source.id).find((nbId) => state.territories[nbId]?.owner !== 'faction_1')
        || getAdjacentTerritories(source.id)[0];
    const target = state.territories[targetId];

    const formation = Object.values(state.totalWarSandbox.entities.byId).find(
        (e) => e.territoryId === source.id && isFormationEntity(e) && e.factionId === 'faction_1',
    );
    assert.ok(formation);
    const beforeAp = readFormationApState(formation).ap;

    const edgeCost = resolveEdgeTraversalApCost({
        fromTerritory: source,
        toTerritory: target,
        formation,
        campaignMap: state.campaignMap,
    });
    assert.ok(edgeCost.cost >= 1);

    const missionResult = createMissionFromCommandIntent(state, {
        type: target.owner === 'faction_1' ? 'MOVE' : 'ASSAULT',
        factionId: 'faction_1',
        sourceTerritories: [source.id],
        targetTerritory: target.id,
        entityPolicy: { count: 1, entityIds: [formation.id] },
    });

    assert.equal(missionResult.ok, true);
    const assignedFormation = state.totalWarSandbox.entities.byId[formation.id];
    assert.ok(readFormationApState(assignedFormation).ap < beforeAp);

    // 把行动点耗尽后，同一编组不能再次直接消耗 AP 行动
    assignedFormation.metadata.ap = 0;
    assignedFormation.state = 'idle';
    assignedFormation.missionId = null;
    const exhaustedAttempt = createMissionFromCommandIntent(state, {
        type: target.owner === 'faction_1' ? 'MOVE' : 'ASSAULT',
        factionId: 'faction_1',
        sourceTerritories: [source.id],
        targetTerritory: target.id,
        entityPolicy: { count: 1, entityIds: [formation.id] },
    });
    assert.equal(exhaustedAttempt.ok, false);
    assert.match(exhaustedAttempt.errors[0], /AP/i);

    // 模拟时间推进 12s，实时 AP tick 自动补充编制 AP
    state = engine.advanceSimulation(state, 12000);
    const refreshedFormation = state.totalWarSandbox.entities.byId[formation.id];
    assert.ok(readFormationApState(refreshedFormation).ap > 0);
});

test('Redux 冻结实体引用下 submitPlayerOperations 消耗编制 AP 与 tick 恢复不会抛出只读异常', () => {
    const engine = new RealtimeSimulationEngine();
    const state = engine.initializeState(createInitialGameState([
        { name: 'Red Corps', isHuman: true },
        { name: 'Blue Corps', isHuman: false },
    ], {
        startMode: START_LOCATION_MODE.PROCEDURAL_CAMPAIGN,
        pixelSandbox: false,
        mapSeed: 'FROZEN-REDUX-TEST',
        regionCount: 48,
        archetype: 'continental',
    }));

    Object.values(state.totalWarSandbox.entities.byId).forEach((entity) => {
        if (entity.metadata) Object.freeze(entity.metadata);
        Object.freeze(entity);
    });

    const owned = Object.values(state.territories).find((t) => t.owner === 'faction_1');
    const neighborId = state.campaignMap.adjacencyById[owned.id][0];
    const form = Object.values(state.totalWarSandbox.entities.byId).find(
        (e) => e.territoryId === owned.id && isFormationEntity(e) && e.factionId === 'faction_1',
    );
    const actionType = state.territories[neighborId]?.owner === 'faction_1' ? 'MOVE' : 'ATTACK';

    const nextState = engine.submitPlayerOperations(state, 'faction_1', [{
        type: actionType,
        from_territory_id: owned.id,
        to_territory_id: neighborId,
        entityPolicy: { count: 1, entityIds: [form.id] },
    }]);

    assert.ok((nextState.playerOperationFeedback?.accepted ?? 0) >= 1);
    const updated = nextState.totalWarSandbox.entities.byId[form.id];
    assert.ok(readFormationApState(updated).ap < readFormationApState(form).ap);

    const ticked = engine.advanceSimulation(nextState, 12000);
    assert.ok(ticked.totalWarSandbox.entities.byId[form.id]);
});

test('战役模式 RECON / BUILD / SUPPLY 不强征前线步兵且 AI 遵循编制行动点不再卡死循环', async () => {
    const { selectLocalRuleCommandIntent } = await import('../../src/game/localCommandPlanner.js');
    const engine = new RealtimeSimulationEngine();
    const state = engine.initializeState(createInitialGameState([
        { name: 'Alpha', isHuman: false },
        { name: 'Beta', isHuman: false },
    ], {
        startMode: START_LOCATION_MODE.PROCEDURAL_CAMPAIGN,
        pixelSandbox: false,
        mapSeed: 'SH-CAMPAIGN-RECON-FIX',
        regionCount: 36,
        archetype: 'continental',
    }));

    const owned = Object.values(state.territories).find((t) => (
        t.owner === 'faction_1'
        && getAdjacentTerritories(t.id).some((nbId) => state.territories[nbId]?.owner && state.territories[nbId].owner !== 'faction_1')
    )) || Object.values(state.territories).find((t) => t.owner === 'faction_1');
    const enemyNbId = getAdjacentTerritories(owned.id).find((nbId) => state.territories[nbId]?.owner !== 'faction_1');
    state.territories[enemyNbId].owner = 'faction_2';

    const infantry = Object.values(state.totalWarSandbox.entities.byId).find(
        (e) => e.territoryId === owned.id && isFormationEntity(e) && e.factionId === 'faction_1',
    );
    assert.ok(infantry);
    infantry.metadata = { ...(infantry.metadata || {}), formationBranch: 'infantry_division', ap: 1, maxAp: 3 };
    const apBefore = readFormationApState(infantry).ap;

    // 1. 战役模式 RECON 走战区无人机/侦察网，不征用普通步兵师，也不扣除其 1 点残余移动 AP
    const reconRes = createMissionFromCommandIntent(state, {
        type: 'RECON',
        factionId: 'faction_1',
        sourceTerritories: [owned.id],
        targetTerritory: enemyNbId,
    });
    assert.equal(reconRes.ok, true);
    assert.equal(reconRes.mission.assignedEntityIds.includes(infantry.id), false);
    assert.equal(readFormationApState(state.totalWarSandbox.entities.byId[infantry.id]).ap, apBefore);

    // 2. 同一目标已有活跃 RECON 时禁止重复叠加侦察任务
    const dupRecon = createMissionFromCommandIntent(state, {
        type: 'RECON',
        factionId: 'faction_1',
        sourceTerritories: [owned.id],
        targetTerritory: enemyNbId,
    });
    assert.equal(dupRecon.ok, false);

    // 3. 即使所有地面编组都处于低 AP / 非工兵状态，战役模式设施建设依然可正常立项不报 not enough assignable entities
    state.factions.faction_1.money = 3000;
    const buildRes = createMissionFromCommandIntent(state, {
        type: 'BUILD',
        factionId: 'faction_1',
        territoryId: owned.id,
        buildingType: 'supply_depot',
    });
    assert.equal(buildRes.ok, true);

    // 4. 所有该省战斗编制 AP 设为 0 后，localCommandPlanner 不再盲目生成注定被拒的 ASSAULT，且不重复侦察已侦察目标
    Object.values(state.totalWarSandbox.entities.byId).forEach((e) => {
        if (e.factionId === 'faction_1' && isFormationEntity(e)) {
            e.metadata = { ...(e.metadata || {}), ap: 0 };
        }
    });
    state.factions.faction_1.scouted_territories = [enemyNbId];
    const planned = selectLocalRuleCommandIntent('faction_1', state, { responseLanguage: 'zh' });
    assert.notEqual(planned?.type, 'ASSAULT', 'planner should not propose ASSAULT when all formations have 0 AP');
    assert.notEqual(planned?.targetTerritory, enemyNbId, 'planner should not re-scout already scouted/active recon target');
});

test('不同经济与人口规模的中立地区生成差异化守军，残编(<20%)仍可强攻但强攻守军防线会真实覆灭全歼，和平期可补员恢复', async () => {
    const {
        buildCampaignTotalWarSandboxState,
    } = await import('../../src/game/formations/campaignSandboxInitializer.js');
    const {
        evaluateFormationCombatReadiness,
        replenishFormationsManpowerTick,
        resolveFormationMissionApCost,
    } = await import('../../src/game/formations/formationApRules.js');
    const { selectLocalRuleCommandIntent } = await import('../../src/game/localCommandPlanner.js');

    // 1. 差异化中立守军：边疆低人口省 vs 超一线核心大省
    const mockTerritories = {
        frontier_west: {
            id: 'frontier_west',
            name: '边疆山区',
            owner: null,
            population: 280000,
            money_yield: 24,
            hubTier: 1,
            economicTier: 0,
            factories: 0,
            civilian_factories: 0,
            server_node_level: 0,
            fort_level: 0,
            terrain: 'MOUNTAINS',
            longitude: 90,
            latitude: 35,
        },
        rich_coast: {
            id: 'rich_coast',
            name: '富裕大省',
            owner: null,
            population: 95000000,
            money_yield: 180,
            hubTier: 3,
            economicTier: 3,
            factories: 3,
            civilian_factories: 3,
            server_node_level: 3,
            fort_level: 2,
            terrain: 'PLAINS',
            longitude: 113,
            latitude: 23,
        },
    };
    const neutralSandbox = buildCampaignTotalWarSandboxState(mockTerritories, {});
    const sumStrength = (tid) => (neutralSandbox.entities.byTerritoryId[tid] || [])
        .map((id) => neutralSandbox.entities.byId[id])
        .filter((e) => isFormationEntity(e))
        .reduce((sum, e) => sum + (e.metadata?.representedCount || 0), 0);
    const frontierStr = sumStrength('frontier_west');
    const richStr = sumStrength('rich_coast');
    assert.ok(frontierStr >= 1500 && frontierStr <= 4500, `frontier garrison should be light, got ${frontierStr}`);
    assert.ok(richStr >= 14000, `rich megacity garrison should be heavy multi-unit force, got ${richStr}`);
    assert.ok(richStr > frontierStr * 3.5, `rich garrison (${richStr}) should vastly exceed frontier (${frontierStr})`);

    // 2. 统一行动点：山地突击固定 2 AP，山地友境移动固定 1 AP，且反映在 durationMultiplier 上
    const moveMount = resolveFormationMissionApCost({
        missionType: 'MOVE_TO_TERRITORY',
        fromTerritory: mockTerritories.rich_coast,
        toTerritory: mockTerritories.frontier_west,
    });
    const assaultMount = resolveFormationMissionApCost({
        missionType: 'ASSAULT_TERRITORY',
        fromTerritory: mockTerritories.rich_coast,
        toTerritory: mockTerritories.frontier_west,
    });
    assert.equal(moveMount.apCost, 1);
    assert.equal(assaultMount.apCost, 2);
    assert.ok(assaultMount.durationMultiplier > 1.2);

    // 3. 残编(<20% 血量)仍允许发起进攻（不硬禁止），但强攻有守军的阵地时不再战前无伤撤回，而是真实接敌并覆灭全歼
    const engine = new RealtimeSimulationEngine();
    const state = engine.initializeState(createInitialGameState([
        { name: 'Alpha', isHuman: false },
        { name: 'Beta', isHuman: false },
    ], {
        startMode: START_LOCATION_MODE.PROCEDURAL_CAMPAIGN,
        pixelSandbox: false,
        mapSeed: 'SH-SHATTERED-GUARD',
        regionCount: 36,
        archetype: 'continental',
    }));
    const owned = Object.values(state.territories).find((t) => (
        t.owner === 'faction_1'
        && getAdjacentTerritories(t.id).some((nbId) => state.territories[nbId]?.owner !== 'faction_1')
    ));
    const enemyNbId = getAdjacentTerritories(owned.id).find((nbId) => state.territories[nbId]?.owner !== 'faction_1');
    // 将 faction_1 全部作战编制打残至 12% HP（类似 365 人残军），满 AP
    const f1Formations = Object.values(state.totalWarSandbox.entities.byId)
        .filter((e) => e.factionId === 'faction_1' && isFormationEntity(e));
    f1Formations.forEach((f) => {
        f.hp = Math.round(f.maxHp * 0.12);
        f.metadata = { ...(f.metadata || {}), ap: 3, maxAp: 3 };
    });
    const crippled = f1Formations.find((f) => f.territoryId === owned.id);
    const reserveCrippled = f1Formations.find((f) => f.id !== crippled.id);
    assert.ok(crippled && reserveCrippled);
    const readiness = evaluateFormationCombatReadiness(crippled);
    assert.equal(readiness.isShattered, true);
    assert.equal(readiness.canAssault, true, 'battered formation should still be allowed to attack');
    assert.equal(readiness.canMove, true);

    // AI 默认不拿残编白白去送死打有守军的地区
    const planned = selectLocalRuleCommandIntent('faction_1', state, { responseLanguage: 'zh' });
    assert.notEqual(planned?.type, 'ASSAULT', 'AI planner should avoid suiciding battered divisions into defended provinces');

    // 手动或强制用残编强攻有守军地区 -> 允许出击，但在真实交火后被守军反杀覆灭全歼（不再无伤撤回循环）
    const assaultRes = createMissionFromCommandIntent(state, {
        type: 'ASSAULT',
        factionId: 'faction_1',
        sourceTerritories: [owned.id],
        targetTerritory: enemyNbId,
        entityPolicy: { count: 1, entityIds: [crippled.id] },
    }, { nowMs: 0 });
    assert.equal(assaultRes.ok, true);

    let afterBattle = engine.advanceSimulation(state, 1200);
    afterBattle = engine.advanceSimulation(afterBattle, 3500);
    const wipedUnit = afterBattle.totalWarSandbox.entities.byId[crippled.id];
    assert.equal(wipedUnit.state, 'dead', 'battered unit suiciding into defenders must be annihilated instead of retreating safely');
    assert.equal(wipedUnit.hp, 0);
    assert.ok(
        afterBattle.totalWarSandbox.combatEvents.recent.some((ev) => ev.type === 'formation_annihilated' && ev.targetEntityId === crippled.id),
        'annihilated battered attacker should emit formation_annihilated event',
    );

    // 留在己方补给区休整的残编在和平期可正常补员恢复解除高危态
    for (let i = 0; i < 4; i += 1) {
        replenishFormationsManpowerTick(afterBattle);
    }
    const recovered = afterBattle.totalWarSandbox.entities.byId[reserveCrippled.id];
    assert.ok(recovered.hp / recovered.maxHp >= 0.25, `expected replenishment >= 25%, got ${recovered.hp}/${recovered.maxHp}`);
    assert.equal(evaluateFormationCombatReadiness(recovered).isShattered, false);
});

test('陆地与海洋严格隔离：生成地图零跨洋通道且禁止跨海 ASSAULT / MOVE / SUPPLY', () => {
    ['continental', 'corridor', 'peninsula', 'archipelago'].forEach((archetype) => {
        const map = generateCampaignMap({
            seed: `NO-OCEAN-BRIDGE-${archetype}`,
            regionCount: 56,
            archetype,
        });
        assert.equal(map.seaLanes.length, 0, `${archetype} must not emit seaLanes`);
        const borderKeys = new Set(map.borders.map((b) => b.pairKey));
        Object.entries(map.adjacencyById).forEach(([id, nbs]) => {
            nbs.forEach((nbId) => {
                const key = id < nbId ? `${id}|${nbId}` : `${nbId}|${id}`;
                assert.equal(borderKeys.has(key), true, `${archetype} adjacency ${key} must share a real land border`);
            });
        });

        if (archetype !== 'archipelago') {
            const visited = new Set([map.regionIds[0]]);
            const queue = [map.regionIds[0]];
            while (queue.length > 0) {
                const cur = queue.shift();
                (map.adjacencyById[cur] || []).forEach((nbId) => {
                    if (!visited.has(nbId)) {
                        visited.add(nbId);
                        queue.push(nbId);
                    }
                });
            }
            assert.equal(visited.size, map.regionIds.length, `${archetype} must be one contiguous land continent`);
        }
    });

    // 验证被海洋/敌区阻隔的非陆路连通地块禁止直接 MOVE / SUPPLY / ASSAULT
    const engine = new RealtimeSimulationEngine();
    const state = engine.initializeState(createInitialGameState([
        { name: 'Island North', isHuman: true },
        { name: 'Island South', isHuman: false },
    ], {
        startMode: START_LOCATION_MODE.PROCEDURAL_CAMPAIGN,
        pixelSandbox: false,
        mapSeed: 'OCEAN-BLOCK-VALIDATION',
        regionCount: 40,
        archetype: 'continental',
    }));

    const regionIds = state.campaignMap.regionIds;
    const adj = state.campaignMap.adjacencyById;
    const srcId = regionIds[0];
    const adjSet = new Set([srcId, ...(adj[srcId] || [])]);
    const farId = regionIds.find((id) => !adjSet.has(id));
    assert.ok(farId);

    // 1. 被隔离的非接壤目标禁止 ASSAULT
    state.territories[srcId].owner = 'faction_1';
    state.territories[farId].owner = 'faction_2';
    const crossSeaAssault = createMissionFromCommandIntent(state, {
        type: 'ASSAULT',
        factionId: 'faction_1',
        sourceTerritories: [srcId],
        targetTerritory: farId,
        entityPolicy: { count: 1 },
    });
    assert.equal(crossSeaAssault.ok, false);
    assert.ok(crossSeaAssault.errors.some((e) => e.includes('adjacent')));

    // 2. 无陆路连通的两块孤立己方领土禁止直接 MOVE 或 SUPPLY（模拟隔海孤岛飞地）
    const isolatedOwnId = regionIds.find((id) => (
        id !== srcId
        && !adjSet.has(id)
        && (adj[id] || []).every((nb) => state.territories[nb]?.owner !== 'faction_1')
    ));
    if (isolatedOwnId) {
        state.territories[isolatedOwnId].owner = 'faction_1';
        const f1Units = Object.values(state.totalWarSandbox.entities.byId)
            .filter((e) => e.factionId === 'faction_1' && isFormationEntity(e));
        if (f1Units[0]) {
            f1Units[0].territoryId = srcId;
            f1Units[0].metadata = { ...(f1Units[0].metadata || {}), ap: 3, maxAp: 3 };
            state.totalWarSandbox.entities = indexWorldEntities(
                Object.values(state.totalWarSandbox.entities.byId),
            );
        }
        const crossSeaMove = createMissionFromCommandIntent(state, {
            type: 'MOVE',
            factionId: 'faction_1',
            sourceTerritories: [srcId],
            targetTerritory: isolatedOwnId,
            entityPolicy: { count: 1 },
        });
        assert.equal(crossSeaMove.ok, false);
        assert.ok(crossSeaMove.errors.some((e) => e.includes('contiguous land route')));

        const crossSeaSupply = createMissionFromCommandIntent(state, {
            type: 'SUPPLY',
            factionId: 'faction_1',
            sourceTerritories: [srcId],
            targetTerritory: isolatedOwnId,
            resourceType: 'ammunition',
            amount: 5,
        });
        assert.equal(crossSeaSupply.ok, false);
        assert.ok(crossSeaSupply.errors.some((e) => e.includes('contiguous land route')));
    }
});
