import test from 'node:test';
import assert from 'node:assert/strict';
import { createInitialGameState } from '../../src/game/utils.js';
import { generateCampaignMap } from '../../src/game/campaignMap/campaignMapGenerator.js';
import { buildCampaignCatalogAdapter } from '../../src/game/campaignMap/campaignMapGenerator.js';
import { setTerritoryCatalog } from '../../src/game/territoryCatalog.js';
import { buildCampaignTotalWarSandboxState } from '../../src/game/formations/campaignSandboxInitializer.js';
import { FORMATION_BRANCHES, isNavalFormation } from '../../src/game/formations/formationCatalog.js';
import { mergeFormations } from '../../src/game/formations/formationManagement.js';
import { RealtimeSimulationEngine } from '../../src/engine/RealtimeSimulationEngine.js';
import { advanceTotalWarSandboxMissions, createMissionFromCommandIntent } from '../../src/game/totalWarSandboxMissionSystem.js';
import {
    AIR_MISSION_MODES,
    NAVAL_MISSION_MODES,
    computeTerritoryPlaneDistance,
    hasClearSeaRoute,
    isWithinAmphibiousRange,
    isWithinNavalRange,
    resolveTheaterAirNavalCombatModifiers,
} from '../../src/game/missions/airNavalMission.js';
import {
    resolveEnvironmentalModifiers,
    resolveTerritorySupplyCombatImpact,
} from '../../src/game/combat/frontlineSectors.js';
import { commitCaptureBreakthrough } from '../../src/game/combat/frontlineTerritoryControl.js';
import { replenishFormationsManpowerTick } from '../../src/game/formations/formationApRules.js';
import { calculateTerritoryEconomyMetrics, processEconomyTicks } from '../../src/engine/realtime/realtimeEconomy.js';
import {
    SANDBOX_INJECTION_KINDS,
    applySandboxGodModeInjection,
} from '../../src/engine/realtime/realtimeSandboxGodMode.js';
import { normalizeAiCommandIntents } from '../../src/game/aiCommandIntentAdapter.js';
import { buildAiBoardTerritories } from '../../src/game/aiBoardTerritories.js';
import { createLocalRuleCommandDecision } from '../../src/game/localCommandPlanner.js';
import {
    BUILDING_ENTITY_TYPES,
    COMMAND_INTENT_TYPES,
    COMBAT_EVENT_TYPES,
    ENTITY_STATES,
    MISSION_STATUSES,
    VEHICLE_ENTITY_TYPES,
    createWorldEntity,
    indexWorldEntities,
} from '../../src/game/totalWarSandboxSchema.js';

function createCampaignState(seed = 'AIR-NAVAL-SEED', archetype = 'coastal_rim', regionCount = 24) {
    const campaignMap = generateCampaignMap({ seed, archetype, regionCount });
    setTerritoryCatalog(buildCampaignCatalogAdapter(campaignMap));
    const state = createInitialGameState([
        { name: 'Blue Republic', isHuman: true, color: '#2563eb' },
        { name: 'Red Syndicate', isHuman: false, color: '#dc2626' },
    ], {
        campaignMap,
    });
    const territories = {};
    const ids = campaignMap.regionIds;
    ids.forEach((id) => {
        const reg = campaignMap.regionsById[id];
        territories[id] = {
            id,
            name: reg.name,
            owner: null,
            terrain: reg.terrain,
            isCoast: Boolean(reg.isCoast),
            is_capital: false,
            population: Math.round(reg.basePopulation || 800000),
            money_yield: 85,
            hubTier: reg.hubTier || 2,
            factories: 1,
            civilian_factories: 1,
            supply_depots: 1,
            fort_level: 0,
            satisfaction: 75,
            is_supplied: true,
            army: { regulars: 0, militia: 0 },
            longitude: reg.longitude ?? 0,
            latitude: reg.latitude ?? 0,
        };
    });

    const coastalIds = ids.filter((id) => territories[id].isCoast);
    const f1Home = coastalIds[0] || ids[0];
    const f2Home = coastalIds[coastalIds.length - 1] || ids[ids.length - 1];
    territories[f1Home].owner = 'faction_1';
    territories[f1Home].is_capital = true;
    territories[f2Home].owner = 'faction_2';
    territories[f2Home].is_capital = true;

    state.campaignMap = campaignMap;
    state.territories = territories;
    state.factions.faction_1.money = 5000;
    state.factions.faction_1.actionPoints = 12;
    state.factions.faction_2.money = 5000;
    state.factions.faction_2.actionPoints = 12;
    state.totalWarSandbox = buildCampaignTotalWarSandboxState(territories, state.factions, {
        adjacencyById: campaignMap.adjacencyById,
    });
    const engine = new RealtimeSimulationEngine();
    return { engine, state, campaignMap, f1Home, f2Home };
}

test('开局在首都自动配建空军基地与战斗机联队，在沿海配建军港与海军舰队且跨兵种禁合体', () => {
    const { state, f1Home } = createCampaignState('INIT-AIR-NAVAL-1', 'coastal_rim', 24);
    const home = state.totalWarSandbox;
    const f1Entities = (home.entities.byFactionId.faction_1 || []).map((id) => home.entities.byId[id]);

    assert.ok((state.territories[f1Home].facilities?.airbase || 0) >= 1, 'capital should start with an airbase');
    assert.ok((state.territories[f1Home].facilities?.navalBase || 0) >= 1, 'coastal capital should start with naval base');
    assert.ok(f1Entities.some((e) => e.metadata?.formationBranch === FORMATION_BRANCHES.FIGHTER_WING), 'faction_1 should start with a Fighter Wing');
    assert.ok(f1Entities.some((e) => e.metadata?.formationBranch === FORMATION_BRANCHES.NAVAL_FLEET), 'coastal faction_1 should start with a Naval Fleet');

    const inf = f1Entities.find((e) => e.metadata?.formationBranch === FORMATION_BRANCHES.INFANTRY_DIVISION && e.territoryId === f1Home);
    const ftr = f1Entities.find((e) => e.metadata?.formationBranch === FORMATION_BRANCHES.FIGHTER_WING && e.territoryId === f1Home);
    assert.ok(inf && ftr);
    const mergeAttempt = mergeFormations(state, 'faction_1', { formationIds: [inf.id, ftr.id] });
    assert.equal(mergeAttempt.ok, false);
    assert.match(mergeAttempt.error, /不同作战域/);
});

test('建造军港强制校验沿海限制，且经济与补给引擎接入空海基地维护费与海上封锁 -35% 打击', () => {
    const { state, f1Home, f2Home } = createCampaignState('COASTAL-BUILD-BLOCKADE', 'continental', 28);
    const inland = Object.values(state.territories).find((t) => !t.isCoast);
    if (inland) {
        inland.owner = 'faction_1';
        const badBuild = createMissionFromCommandIntent(state, {
            type: COMMAND_INTENT_TYPES.BUILD,
            factionId: 'faction_1',
            territoryId: inland.id,
            buildingType: 'naval_base',
        }, { nowMs: 100 });
        assert.equal(badBuild.ok, false);
        assert.ok(badBuild.errors.includes('naval base can only be built on coastal territory'));
    }

    const goodAirbaseBuild = createMissionFromCommandIntent(state, {
        type: COMMAND_INTENT_TYPES.BUILD,
        factionId: 'faction_1',
        territoryId: f1Home,
        buildingType: 'airbase',
    }, { nowMs: 100 });
    assert.equal(goodAirbaseBuild.ok, true);

    const targetCoast = Object.values(state.territories).find((t) => t.isCoast && t.id !== f1Home) || state.territories[f2Home];
    targetCoast.owner = 'faction_2';
    const baseMetrics = calculateTerritoryEconomyMetrics(state, targetCoast, state.factions.faction_2);
    state.totalWarSandbox.theaterControl.seaByTerritoryId[targetCoast.id] = {
        factionId: 'faction_1',
        mission: NAVAL_MISSION_MODES.BLOCKADE,
        startedAtMs: 0,
        expiresAtMs: 90000,
    };
    const blockadedMetrics = calculateTerritoryEconomyMetrics(state, targetCoast, state.factions.faction_2);
    assert.ok(
        blockadedMetrics.rawTaxYield < baseMetrics.rawTaxYield * 0.70,
        `expected blockade to cut rawTaxYield by ~35% (before=${baseMetrics.rawTaxYield}, after=${blockadedMetrics.rawTaxYield})`,
    );
});

test('空军出击完整闭环：制空权增幅地面战力、CAS直伤与韧性削弱、战略轰炸毁厂停电及防空截击对抗', () => {
    const { state, f1Home, f2Home } = createCampaignState('AIR-SORTIE-E2E', 'continental', 24);
    const targetId = state.campaignMap.adjacencyById[f1Home]?.[0] || f2Home;
    const targetT = state.territories[targetId];
    targetT.owner = 'faction_2';
    targetT.factories = 2;
    targetT.facilities = { ...targetT.facilities, militaryFactory: 2, airDefense: 0 };

    // 清空自动防空锚点，先测试制空与 CAS / 战略轰炸净效应
    state.totalWarSandbox.entities = indexWorldEntities([
        ...Object.values(state.totalWarSandbox.entities.byId).filter(
            (e) => !(e.territoryId === targetId && e.type === BUILDING_ENTITY_TYPES.AIR_DEFENSE_SITE),
        ),
        createWorldEntity({
            id: 'f1_bomber_wing_test',
            type: VEHICLE_ENTITY_TYPES.BOMBER_AIRCRAFT,
            factionId: 'faction_1',
            territoryId: f1Home,
            hp: 840,
            maxHp: 840,
            metadata: {
                isFormation: true,
                formationBranch: FORMATION_BRANCHES.STRIKE_WING,
                formationName: '第1轰炸联队',
                ap: 4,
                maxAp: 4,
                representedCount: 2200,
            },
        }),
        createWorldEntity({
            id: 'f2_target_inf',
            type: 'infantry',
            factionId: 'faction_2',
            territoryId: targetId,
            hp: 900,
            maxHp: 900,
            metadata: {
                isFormation: true,
                formationBranch: FORMATION_BRANCHES.INFANTRY_DIVISION,
                ap: 3,
                maxAp: 3,
                representedCount: 10000,
            },
        }),
    ]);

    const envBefore = resolveEnvironmentalModifiers(state, { factionId: 'faction_1', type: 'ASSAULT_TERRITORY', sourceTerritoryIds: [f1Home] }, targetT);

    // 1. 制空权出击 (+15%)
    const airSup = createMissionFromCommandIntent(state, {
        type: COMMAND_INTENT_TYPES.AIR_SORTIE,
        factionId: 'faction_1',
        sourceTerritories: [f1Home],
        targetTerritory: targetId,
        airMission: AIR_MISSION_MODES.AIR_SUPERIORITY,
    }, { nowMs: 0 });
    assert.equal(airSup.ok, true);
    advanceTotalWarSandboxMissions(state, 1500, { nowMs: 1500 });
    advanceTotalWarSandboxMissions(state, 10000, { nowMs: 11500 });
    assert.equal(state.totalWarSandbox.theaterControl.airByTerritoryId[targetId]?.factionId, 'faction_1');

    const envAirSup = resolveEnvironmentalModifiers(state, { factionId: 'faction_1', type: 'ASSAULT_TERRITORY', sourceTerritoryIds: [f1Home] }, targetT);
    assert.ok(envAirSup.attackerEnvMult > envBefore.attackerEnvMult * 1.12);
    assert.ok(envAirSup.activeModifierTags.includes('air_superiority_attacker'));

    // 2. CAS 近距支援：直伤守军并获得 +22% 协同加成
    const defHpBeforeCas = state.totalWarSandbox.entities.byId.f2_target_inf.hp;
    const cas = createMissionFromCommandIntent(state, {
        type: COMMAND_INTENT_TYPES.AIR_SORTIE,
        factionId: 'faction_1',
        sourceTerritories: [f1Home],
        targetTerritory: targetId,
        airMission: AIR_MISSION_MODES.CAS,
        entityPolicy: { count: 1, entityIds: ['f1_bomber_wing_test'] },
    }, { nowMs: 12000 });
    assert.equal(cas.ok, true);
    advanceTotalWarSandboxMissions(state, 1500, { nowMs: 13500 });
    advanceTotalWarSandboxMissions(state, 10000, { nowMs: 23500 });
    assert.ok(state.totalWarSandbox.entities.byId.f2_target_inf.hp < defHpBeforeCas, 'CAS should directly damage defending ground formation');

    // 3. 战略轰炸：降级敌方兵工厂并触发停电
    const bomb = createMissionFromCommandIntent(state, {
        type: COMMAND_INTENT_TYPES.AIR_SORTIE,
        factionId: 'faction_1',
        sourceTerritories: [f1Home],
        targetTerritory: targetId,
        airMission: AIR_MISSION_MODES.STRATEGIC_BOMBING,
        entityPolicy: { count: 1, entityIds: ['f1_bomber_wing_test'] },
    }, { nowMs: 24000 });
    assert.equal(bomb.ok, true);
    advanceTotalWarSandboxMissions(state, 1500, { nowMs: 25500 });
    advanceTotalWarSandboxMissions(state, 10000, { nowMs: 35500 });
    assert.equal(targetT.factories, 1, 'strategic bombing should destroy 1 military factory');
    assert.equal(targetT.is_blackout, true, 'strategic bombing should induce power blackout');

    // 4. 防空阵地 + 敌方战斗机联合截击：机群遭受真实战损并触发拦截事件
    targetT.facilities.airDefense = 4;
    const enemyCap = createWorldEntity({
        id: 'f2_cap_wing',
        type: VEHICLE_ENTITY_TYPES.FIGHTER_AIRCRAFT,
        factionId: 'faction_2',
        territoryId: targetId,
        hp: 760,
        maxHp: 760,
        metadata: { isFormation: true, formationBranch: FORMATION_BRANCHES.FIGHTER_WING, ap: 4, maxAp: 4, representedCount: 1800 },
    });
    const f1Ftr = createWorldEntity({
        id: 'f1_ftr_escort_solo',
        type: VEHICLE_ENTITY_TYPES.FIGHTER_AIRCRAFT,
        factionId: 'faction_1',
        territoryId: f1Home,
        hp: 760,
        maxHp: 760,
        metadata: { isFormation: true, formationBranch: FORMATION_BRANCHES.FIGHTER_WING, ap: 4, maxAp: 4, representedCount: 1800 },
    });
    state.totalWarSandbox.entities = indexWorldEntities([
        ...Object.values(state.totalWarSandbox.entities.byId),
        enemyCap,
        f1Ftr,
    ]);
    const interceptedSortie = createMissionFromCommandIntent(state, {
        type: COMMAND_INTENT_TYPES.AIR_SORTIE,
        factionId: 'faction_1',
        sourceTerritories: [f1Home],
        targetTerritory: targetId,
        airMission: AIR_MISSION_MODES.AIR_SUPERIORITY,
        entityPolicy: { count: 1, entityIds: ['f1_ftr_escort_solo'] },
    }, { nowMs: 36000 });
    assert.equal(interceptedSortie.ok, true);
    advanceTotalWarSandboxMissions(state, 1500, { nowMs: 37500 });
    advanceTotalWarSandboxMissions(state, 10000, { nowMs: 47500 });
    assert.ok(state.totalWarSandbox.entities.byId.f1_ftr_escort_solo.hp < 760, 'interceptor + SAM flak must damage sortieing wing');
    assert.ok(state.totalWarSandbox.entities.byId.f2_cap_wing.hp < 760, 'sortieing fighter should also attrit enemy CAP');
});

test('跨海两栖登陆严格受军港/舰队与制海权约束，并在群岛地图打通跨海抢滩占领全流程', () => {
    const { engine, state, campaignMap } = createCampaignState('AMPHIBIOUS-ISLANDS', 'archipelago', 32);
    const regions = Object.values(campaignMap.regionsById);

    // 找出一对没有陆地接壤但都在两栖/海军航程内的沿海岛屿
    let srcIsland = null;
    let dstIsland = null;
    for (const rA of regions) {
        if (!state.territories[rA.id].isCoast) continue;
        const adj = new Set(campaignMap.adjacencyById[rA.id] || []);
        for (const rB of regions) {
            if (rA.id === rB.id || !state.territories[rB.id].isCoast || adj.has(rB.id)) continue;
            if (isWithinAmphibiousRange(state, rA.id, rB.id) && isWithinNavalRange(state, rA.id, rB.id)) {
                srcIsland = rA.id;
                dstIsland = rB.id;
                break;
            }
        }
        if (srcIsland && dstIsland) break;
    }
    assert.ok(srcIsland && dstIsland, 'archipelago map should yield an across-sea coastal pair within amphibious range');

    // 设置归属：srcIsland 为 faction_1 无军港也无舰队 -> 必须被拒；dstIsland 为 faction_2 沿海岛屿
    state.territories[srcIsland].owner = 'faction_1';
    state.territories[srcIsland].facilities = { ...state.territories[srcIsland].facilities, navalBase: 0 };
    state.territories[srcIsland].naval_bases = 0;
    state.territories[dstIsland].owner = 'faction_2';
    state.territories[dstIsland].fort_level = 1;

    // 移走可能随机落在该岛上的海军锚点/舰队并放置纯陆军主力师
    const filteredEntities = Object.values(state.totalWarSandbox.entities.byId).filter(
        (e) => !((e.territoryId === srcIsland && isNavalFormation(e)) || e.territoryId === dstIsland),
    );
    const marines = createWorldEntity({
        id: 'f1_marine_div',
        type: 'infantry',
        factionId: 'faction_1',
        territoryId: srcIsland,
        hp: 1050,
        maxHp: 1050,
        metadata: { isFormation: true, formationBranch: FORMATION_BRANCHES.INFANTRY_DIVISION, ap: 3, maxAp: 3, representedCount: 10000 },
    });
    const landingTank = createWorldEntity({
        id: 'f1_marine_armor',
        type: 'tank',
        factionId: 'faction_1',
        territoryId: srcIsland,
        hp: 1450,
        maxHp: 1450,
        metadata: { isFormation: true, formationBranch: FORMATION_BRANCHES.ARMORED_DIVISION, ap: 4, maxAp: 4, representedCount: 6000 },
    });
    const enemyGarrison = createWorldEntity({
        id: 'f2_island_guard',
        type: 'militia',
        factionId: 'faction_2',
        territoryId: dstIsland,
        hp: 500,
        maxHp: 500,
        metadata: { isFormation: true, formationBranch: FORMATION_BRANCHES.GARRISON_BRIGADE, ap: 3, maxAp: 3, representedCount: 3500 },
    });
    state.totalWarSandbox.entities = indexWorldEntities([...filteredEntities, marines, landingTank, enemyGarrison]);

    // 1. 普通 ASSAULT_TERRITORY 跨海必须继续被严格拒绝
    const badLandAssault = createMissionFromCommandIntent(state, {
        type: COMMAND_INTENT_TYPES.ASSAULT,
        factionId: 'faction_1',
        sourceTerritories: [srcIsland],
        targetTerritory: dstIsland,
    }, { nowMs: 100 });
    assert.equal(badLandAssault.ok, false);
    assert.ok(badLandAssault.errors.includes('assault target must be adjacent to at least one source territory'));

    // 2. 无军港无舰队发起 AMPHIBIOUS_ASSAULT 被拒
    const badNoPort = createMissionFromCommandIntent(state, {
        type: COMMAND_INTENT_TYPES.AMPHIBIOUS_ASSAULT,
        factionId: 'faction_1',
        sourceTerritories: [srcIsland],
        targetTerritory: dstIsland,
    }, { nowMs: 100 });
    assert.equal(badNoPort.ok, false);
    assert.ok(badNoPort.errors.includes('amphibious assault requires a coastal naval base or stationed naval fleet at source'));

    // 3. 验证无制海权半渡罚值与两栖登陆天然劣势 vs 岸炮支援护航缓解
    const uncontestedMod = resolveTheaterAirNavalCombatModifiers(state, {
        attackerFactionId: 'faction_1',
        defenderFactionId: 'faction_2',
        targetTerritoryId: dstIsland,
        sourceTerritoryIds: [srcIsland],
        isAmphibious: true,
        now: 1000,
    });
    assert.ok(uncontestedMod.attackerMult < 0.55);
    assert.ok(uncontestedMod.attritionToAttackerMult >= 1.70);
    assert.ok(uncontestedMod.activeTags.includes('amphibious_uncontested_hazard'));

    // 4. 在源港口配备海军基地与特混舰队，先发 NAVAL_OP (shore_bombardment) 建立制海护航并炸弱岸防工事
    state.territories[srcIsland].naval_bases = 1;
    state.territories[srcIsland].facilities = { ...state.territories[srcIsland].facilities, navalBase: 1 };
    const f1Fleet = createWorldEntity({
        id: 'f1_task_force_landing',
        type: VEHICLE_ENTITY_TYPES.WARSHIP,
        factionId: 'faction_1',
        territoryId: srcIsland,
        hp: 1280,
        maxHp: 1280,
        metadata: { isFormation: true, formationBranch: FORMATION_BRANCHES.NAVAL_FLEET, ap: 4, maxAp: 4, representedCount: 4500 },
    });
    state.totalWarSandbox.entities = indexWorldEntities([...Object.values(state.totalWarSandbox.entities.byId), f1Fleet]);

    const navalOp = createMissionFromCommandIntent(state, {
        type: COMMAND_INTENT_TYPES.NAVAL_OP,
        factionId: 'faction_1',
        sourceTerritories: [srcIsland],
        targetTerritory: dstIsland,
        navalMission: NAVAL_MISSION_MODES.SHORE_BOMBARDMENT,
        entityPolicy: { count: 1, entityIds: ['f1_task_force_landing'] },
    }, { nowMs: 1000 });
    assert.equal(navalOp.ok, true);
    advanceTotalWarSandboxMissions(state, 1500, { nowMs: 2500 });
    advanceTotalWarSandboxMissions(state, 12000, { nowMs: 14500 });
    assert.equal(state.totalWarSandbox.theaterControl.seaByTerritoryId[dstIsland]?.factionId, 'faction_1');
    assert.equal(state.territories[dstIsland].fort_level, 0, 'shore bombardment should weaken coastal fortification');

    const escortedMod = resolveTheaterAirNavalCombatModifiers(state, {
        attackerFactionId: 'faction_1',
        defenderFactionId: 'faction_2',
        targetTerritoryId: dstIsland,
        sourceTerritoryIds: [srcIsland],
        isAmphibious: true,
        now: 15000,
    });
    assert.ok(escortedMod.attackerMult > uncontestedMod.attackerMult + 0.30, 'escort/bombardment should substantially mitigate landing penalty');
    assert.ok(escortedMod.attackerMult < 1.0, 'even escorted amphibious landing should remain harder than flat overland combat');
    assert.ok(escortedMod.activeTags.includes('amphibious_escorted'));

    // 5. 发起跨海两栖登陆：验证前 14 秒装船渡海期间绝不瞬间“biu”占领，随后持续抢滩激战直至攻占海外海岛！
    state.simulationTimeMs = 15000;
    const landing = createMissionFromCommandIntent(state, {
        type: COMMAND_INTENT_TYPES.AMPHIBIOUS_ASSAULT,
        factionId: 'faction_1',
        sourceTerritories: [srcIsland],
        targetTerritory: dstIsland,
        entityPolicy: { count: 2, entityIds: ['f1_marine_div', 'f1_marine_armor'] },
    }, { nowMs: 15000 });
    assert.equal(landing.ok, true);

    let cur = state;
    for (let step = 0; step < 7; step += 1) {
        cur = engine.advanceSimulation(cur, 2000);
        assert.equal(cur.territories[dstIsland].owner, 'faction_2', `landing must still be embarking/crossing at step ${step + 1} (no instant capture)`);
    }
    for (let step = 7; step < 48; step += 1) {
        cur = engine.advanceSimulation(cur, 2000);
        if (cur.territories[dstIsland].owner === 'faction_1') {
            break;
        }
    }
    assert.equal(cur.territories[dstIsland].owner, 'faction_1', 'amphibious assault should capture overseas coastal island after embarkation and beachhead battle');
});

test('AI 规范化、群岛情报、本地规划器与上帝模式全面支持空海及两栖作战', () => {
    const intents = normalizeAiCommandIntents({
        commandIntents: [
            { type: 'AIR_SORTIE', sourceTerritories: ['Alpha'], targetTerritory: 'Bravo', air_mission: 'cas', priority: 90 },
            { type: 'NAVAL_OPERATION', sourceTerritories: ['Alpha'], targetTerritory: 'Charlie', naval_mission: 'blockade', priority: 85 },
            { type: 'AMPHIBIOUS_ASSAULT', sourceTerritories: ['Alpha'], targetTerritory: 'Charlie', priority: 80 },
        ],
    }, 'faction_1');
    assert.equal(intents.length, 3);
    assert.equal(intents[0].type, COMMAND_INTENT_TYPES.AIR_SORTIE);
    assert.equal(intents[0].airMission, 'cas');
    assert.equal(intents[1].type, COMMAND_INTENT_TYPES.NAVAL_OP);
    assert.equal(intents[1].navalMission, 'blockade');
    assert.equal(intents[2].type, COMMAND_INTENT_TYPES.AMPHIBIOUS_ASSAULT);

    const { state, f1Home, f2Home } = createCampaignState('AI-PLANNER-MARITIME', 'archipelago', 28);
    // 让 faction_1 只拥有军港海岛且与外敌处于交战中但无陆地接壤
    const coastalPairs = Object.values(state.campaignMap.regionsById).filter((r) => state.territories[r.id].isCoast);
    const otherIsland = coastalPairs.find((r) => (
        r.id !== f1Home
        && !(state.campaignMap.adjacencyById[f1Home] || []).includes(r.id)
        && isWithinNavalRange(state, f1Home, r.id)
    ))?.id || f2Home;
    state.territories[otherIsland].owner = 'faction_2';
    state.factions.faction_1.atWarWith = ['faction_2'];
    state.factions.faction_2.atWarWith = ['faction_1'];
    if (state.totalWarSandbox.diplomacy?.relations) {
        state.totalWarSandbox.diplomacy.relations['faction_1|faction_2'] = { state: 'war', tension: 100 };
    }

    const board = buildAiBoardTerritories(state, state.factions.faction_1, null);
    const maritimeTarget = board.knownNonOwnedTerritories.find((t) => t.id === otherIsland);
    assert.ok(maritimeTarget && maritimeTarget.isCoast === true, 'archipelago AI board should expose reachable overseas coastal island');

    // 上帝模式投放战机/轰炸机/军舰/基地
    let injected = applySandboxGodModeInjection(state, {
        kind: SANDBOX_INJECTION_KINDS.FORMATION,
        territoryId: f1Home,
        entityType: VEHICLE_ENTITY_TYPES.BOMBER_AIRCRAFT,
        count: 1,
    });
    assert.equal(injected.lastSandboxFeedback.ok, true);
    injected = applySandboxGodModeInjection(injected, {
        kind: SANDBOX_INJECTION_KINDS.BUILDING,
        territoryId: f1Home,
        buildingType: BUILDING_ENTITY_TYPES.AIRBASE,
        count: 1,
    });
    assert.equal(injected.lastSandboxFeedback.ok, true);

    const decision = createLocalRuleCommandDecision('faction_1', injected, { responseLanguage: 'zh' });
    assert.ok(decision.commandIntents.length >= 1);
    const hasAirOrNavalOrAmph = decision.commandIntents.some((ci) => (
        ci.type === COMMAND_INTENT_TYPES.AIR_SORTIE
        || ci.type === COMMAND_INTENT_TYPES.NAVAL_OP
        || ci.type === COMMAND_INTENT_TYPES.AMPHIBIOUS_ASSAULT
        || ci.type === COMMAND_INTENT_TYPES.ASSAULT
    ));
    assert.equal(hasAirOrNavalOrAmph, true);
});

test('海路拓扑严禁两栖与海军横穿中间陆地或替代邻接陆攻，且冻结Redux态下空海与两栖可正常推进占领', () => {
    const { state, campaignMap } = createCampaignState('CONTINENTAL-BLOCK-LANDSEA', 'continental', 36);
    const regions = Object.values(campaignMap.regionsById);

    // 1. 寻找一对“同块大陆上欧氏距离在航程内，但被中间陆地阻隔的非邻接沿海领地”
    let blockedA = null;
    let blockedB = null;
    let adjCoast = null;
    for (const rA of regions) {
        if (!state.territories[rA.id].isCoast) continue;
        const adjSet = new Set(campaignMap.adjacencyById[rA.id] || []);
        const nearAdjCoast = [...adjSet].find((id) => state.territories[id]?.isCoast);
        for (const rB of regions) {
            if (rA.id === rB.id || !state.territories[rB.id].isCoast || adjSet.has(rB.id)) continue;
            if (computeTerritoryPlaneDistance(state, rA.id, rB.id) <= 0.40 && !hasClearSeaRoute(state, rA.id, rB.id, { requireWaterCrossing: true })) {
                blockedA = rA.id;
                blockedB = rB.id;
                adjCoast = nearAdjCoast || adjCoast;
                break;
            }
        }
        if (blockedA && blockedB) break;
    }
    assert.ok(blockedA && blockedB, 'continental map should provide an overland-blocked coastal pair');

    state.territories[blockedA].owner = 'faction_1';
    state.territories[blockedA].naval_bases = 1;
    state.territories[blockedA].facilities = { ...state.territories[blockedA].facilities, navalBase: 1, airbase: 1 };
    state.territories[blockedB].owner = 'faction_2';
    if (adjCoast) {
        state.territories[adjCoast].owner = 'faction_2';
    }

    const warship = createWorldEntity({
        id: 'f1_block_test_ship',
        type: VEHICLE_ENTITY_TYPES.WARSHIP,
        factionId: 'faction_1',
        territoryId: blockedA,
        hp: 1280,
        maxHp: 1280,
        metadata: { isFormation: true, formationBranch: FORMATION_BRANCHES.NAVAL_FLEET, ap: 4, maxAp: 4, representedCount: 4500 },
    });
    const marine = createWorldEntity({
        id: 'f1_block_test_inf',
        type: 'infantry',
        factionId: 'faction_1',
        territoryId: blockedA,
        hp: 1050,
        maxHp: 1050,
        metadata: { isFormation: true, formationBranch: FORMATION_BRANCHES.INFANTRY_DIVISION, ap: 3, maxAp: 3, representedCount: 10000 },
    });
    state.totalWarSandbox.entities = indexWorldEntities([
        ...Object.values(state.totalWarSandbox.entities.byId),
        warship,
        marine,
    ]);

    assert.equal(isWithinAmphibiousRange(state, blockedA, blockedB), false);
    assert.equal(isWithinNavalRange(state, blockedA, blockedB), false);

    const badAmph = createMissionFromCommandIntent(state, {
        type: COMMAND_INTENT_TYPES.AMPHIBIOUS_ASSAULT,
        factionId: 'faction_1',
        sourceTerritories: [blockedA],
        targetTerritory: blockedB,
        entityPolicy: { count: 1, entityIds: ['f1_block_test_inf'] },
    }, { nowMs: 100 });
    assert.equal(badAmph.ok, false);
    assert.ok(badAmph.errors.includes('amphibious assault route cannot cross intervening land'));

    const badNaval = createMissionFromCommandIntent(state, {
        type: COMMAND_INTENT_TYPES.NAVAL_OP,
        factionId: 'faction_1',
        sourceTerritories: [blockedA],
        targetTerritory: blockedB,
        navalMission: NAVAL_MISSION_MODES.BLOCKADE,
        entityPolicy: { count: 1, entityIds: ['f1_block_test_ship'] },
    }, { nowMs: 100 });
    assert.equal(badNaval.ok, false);
    assert.ok(badNaval.errors.includes('naval operation route cannot cross intervening land'));

    if (adjCoast) {
        const badAdjAmph = createMissionFromCommandIntent(state, {
            type: COMMAND_INTENT_TYPES.AMPHIBIOUS_ASSAULT,
            factionId: 'faction_1',
            sourceTerritories: [blockedA],
            targetTerritory: adjCoast,
            entityPolicy: { count: 1, entityIds: ['f1_block_test_inf'] },
        }, { nowMs: 100 });
        assert.equal(badAdjAmph.ok, false);
        assert.ok(badAdjAmph.errors.includes('amphibious assault target is land-adjacent; use land assault'));
    }

    const board = buildAiBoardTerritories(state, state.factions.faction_1, null);
    assert.equal(
        board.knownNonOwnedTerritories.some((t) => t.id === blockedB && t.intel === 'maritime_patrol'),
        false,
        'maritime_patrol must never expose overland-blocked territories to AI',
    );

    // 2. 验证 Redux Object.freeze 不可变约束下，空海行动与跨海两栖可正常完成并占领群岛海岛
    const islCtx = createCampaignState('FROZEN-AMPHIBIOUS-E2E', 'archipelago', 32);
    const islRegions = Object.values(islCtx.campaignMap.regionsById);
    let srcI = null;
    let dstI = null;
    for (const rA of islRegions) {
        if (!islCtx.state.territories[rA.id].isCoast) continue;
        const adj = new Set(islCtx.campaignMap.adjacencyById[rA.id] || []);
        for (const rB of islRegions) {
            if (rA.id === rB.id || !islCtx.state.territories[rB.id].isCoast || adj.has(rB.id)) continue;
            if (isWithinAmphibiousRange(islCtx.state, rA.id, rB.id) && isWithinNavalRange(islCtx.state, rA.id, rB.id)) {
                srcI = rA.id;
                dstI = rB.id;
                break;
            }
        }
        if (srcI && dstI) break;
    }
    assert.ok(srcI && dstI, 'archipelago frozen test needs open-water island pair');
    const st = islCtx.state;
    st.territories[srcI].owner = 'faction_1';
    st.territories[srcI].naval_bases = 1;
    st.territories[srcI].facilities = { ...st.territories[srcI].facilities, navalBase: 1, airbase: 1 };
    st.territories[dstI].owner = 'faction_2';
    st.territories[dstI].fort_level = 0;

    const cleanEnts = Object.values(st.totalWarSandbox.entities.byId).filter((e) => e.territoryId !== dstI);
    const f1Marine = createWorldEntity({
        id: 'frz_f1_marine',
        type: 'infantry',
        factionId: 'faction_1',
        territoryId: srcI,
        hp: 1200,
        maxHp: 1200,
        metadata: { isFormation: true, formationBranch: FORMATION_BRANCHES.INFANTRY_DIVISION, ap: 4, maxAp: 4, representedCount: 10000 },
    });
    const f1Fleet = createWorldEntity({
        id: 'frz_f1_fleet',
        type: VEHICLE_ENTITY_TYPES.WARSHIP,
        factionId: 'faction_1',
        territoryId: srcI,
        hp: 1280,
        maxHp: 1280,
        metadata: { isFormation: true, formationBranch: FORMATION_BRANCHES.NAVAL_FLEET, ap: 4, maxAp: 4, representedCount: 4500 },
    });
    const f2Def = createWorldEntity({
        id: 'frz_f2_def',
        type: 'militia',
        factionId: 'faction_2',
        territoryId: dstI,
        hp: 400,
        maxHp: 400,
        metadata: { isFormation: true, formationBranch: FORMATION_BRANCHES.GARRISON_BRIGADE, ap: 3, maxAp: 3, representedCount: 2500 },
    });
    st.totalWarSandbox.entities = indexWorldEntities([...cleanEnts, f1Marine, f1Fleet, f2Def]);

    const resNav = createMissionFromCommandIntent(st, {
        type: COMMAND_INTENT_TYPES.NAVAL_OP,
        factionId: 'faction_1',
        sourceTerritories: [srcI],
        targetTerritory: dstI,
        navalMission: NAVAL_MISSION_MODES.SHORE_BOMBARDMENT,
        entityPolicy: { count: 1, entityIds: ['frz_f1_fleet'] },
    }, { nowMs: 100 });
    const resAmph = createMissionFromCommandIntent(st, {
        type: COMMAND_INTENT_TYPES.AMPHIBIOUS_ASSAULT,
        factionId: 'faction_1',
        sourceTerritories: [srcI],
        targetTerritory: dstI,
        entityPolicy: { count: 1, entityIds: ['frz_f1_marine'] },
    }, { nowMs: 100 });
    assert.equal(resNav.ok, true);
    assert.equal(resAmph.ok, true);

    Object.values(st.territories).forEach((t) => Object.freeze(t));
    Object.freeze(st.totalWarSandbox.theaterControl.airByTerritoryId);
    Object.freeze(st.totalWarSandbox.theaterControl.seaByTerritoryId);
    Object.freeze(st.totalWarSandbox.theaterControl);

    let frozenCur = st;
    for (let step = 0; step < 48; step += 1) {
        frozenCur = islCtx.engine.advanceSimulation(frozenCur, 2000);
        if (frozenCur.territories[dstI].owner === 'faction_1') {
            break;
        }
    }
    assert.equal(frozenCur.totalWarSandbox.theaterControl.seaByTerritoryId[dstI]?.factionId, 'faction_1');
    assert.equal(frozenCur.territories[dstI].owner, 'faction_1');
});

test('两栖登陆与飞地驻军携带随军补给缓冲，不会瞬间触发断补减益；海港与制海权可建立海上补给线，且无守军两栖也需抢滩卸载时间', () => {
    const { engine, state, campaignMap } = createCampaignState('FIELD-SUPPLY-SEA-LINE', 'archipelago', 32);
    const regions = Object.values(campaignMap.regionsById);

    // 找一个己方沿海基地 f1Home 和一个非陆邻的海外敌对沿海岛屿 dstIsland（确保两者不陆地连通）
    const f1Cap = Object.values(state.territories).find((t) => t.owner === 'faction_1' && t.is_capital);
    assert.ok(f1Cap && f1Cap.isCoast, 'archipelago capital should be coastal');
    const adjCap = new Set(campaignMap.adjacencyById[f1Cap.id] || []);
    const dstRegion = regions.find((r) => (
        r.id !== f1Cap.id
        && state.territories[r.id].isCoast
        && !adjCap.has(r.id)
        && isWithinAmphibiousRange(state, f1Cap.id, r.id)
        && isWithinNavalRange(state, f1Cap.id, r.id)
    ));
    assert.ok(dstRegion, 'archipelago map should provide an overseas island from capital');
    const dstId = dstRegion.id;

    state.territories[f1Cap.id].naval_bases = 1;
    state.territories[f1Cap.id].facilities = { ...state.territories[f1Cap.id].facilities, navalBase: 1 };
    state.territories[dstId].owner = 'faction_2';
    state.territories[dstId].naval_bases = 0;
    state.territories[dstId].facilities = { ...state.territories[dstId].facilities, navalBase: 0 };

    // 清空 dstId 守军，验证即使是无守军两栖登陆，也绝不会瞬间“biu”成功，必须经过装船渡海+抢滩卸载阶段
    const keptEnts = Object.values(state.totalWarSandbox.entities.byId).filter((e) => e.territoryId !== dstId);
    const marine = createWorldEntity({
        id: 'fs_f1_marine',
        type: 'infantry',
        factionId: 'faction_1',
        territoryId: f1Cap.id,
        hp: 1050,
        maxHp: 1050,
        metadata: { isFormation: true, formationBranch: FORMATION_BRANCHES.INFANTRY_DIVISION, ap: 4, maxAp: 4, representedCount: 10000 },
    });
    state.totalWarSandbox.entities = indexWorldEntities([...keptEnts, marine]);

    // 先给予我方 shore_bombardment 制海权，以验证“有制海权护航的滩头会直接打通海上补给线”
    state.totalWarSandbox.theaterControl.seaByTerritoryId[dstId] = {
        factionId: 'faction_1',
        mission: NAVAL_MISSION_MODES.SHORE_BOMBARDMENT,
        startedAtMs: 0,
        expiresAtMs: 120000,
        strength: 100,
    };

    const unopposedAmph = createMissionFromCommandIntent(state, {
        type: COMMAND_INTENT_TYPES.AMPHIBIOUS_ASSAULT,
        factionId: 'faction_1',
        sourceTerritories: [f1Cap.id],
        targetTerritory: dstId,
        entityPolicy: { count: 1, entityIds: ['fs_f1_marine'] },
    }, { nowMs: 0 });
    assert.equal(unopposedAmph.ok, true);

    let cur = state;
    for (let s = 0; s < 8; s += 1) {
        cur = engine.advanceSimulation(cur, 2000);
        assert.equal(cur.territories[dstId].owner, 'faction_2', `unopposed landing must not snap-capture during transit (${(s + 1) * 2}s)`);
    }
    for (let s = 8; s < 25; s += 1) {
        cur = engine.advanceSimulation(cur, 2000);
        if (cur.territories[dstId].owner === 'faction_1') break;
    }
    assert.equal(cur.territories[dstId].owner, 'faction_1', 'unopposed landing should capture after disembarking beachhead');
    assert.equal(cur.territories[dstId].supply_line_connected, true);
    assert.equal(cur.territories[dstId].supply_source, 'sea');
    assert.equal(cur.territories[dstId].is_supplied, true);

    // 撤销海区制海权（且岛上无军港）后推进 1 个经济周期 -> 转入随军补给缓冲，不会立刻触发断补惩罚与饿兵减员
    cur.totalWarSandbox.theaterControl.seaByTerritoryId[dstId].expiresAtMs = 1;
    cur.territories[dstId].naval_bases = 0;
    cur.territories[dstId].facilities = { ...cur.territories[dstId].facilities, navalBase: 0 };
    const hpBeforeGrace = cur.totalWarSandbox.entities.byId.fs_f1_marine.hp;
    cur.simulationTimeMs += 10000;
    processEconomyTicks(cur);

    const beachTile = cur.territories[dstId];
    assert.equal(beachTile.supply_line_connected, false);
    assert.equal(beachTile.supply_source, 'field');
    assert.ok(beachTile.field_supply > 50, `expected >50 field supply remaining after 1 tick, got ${beachTile.field_supply}`);
    assert.equal(beachTile.is_supplied, true);
    assert.equal(beachTile.has_supply_shortage, false);
    assert.equal(resolveTerritorySupplyCombatImpact(beachTile).combatMult, 1.0);
    replenishFormationsManpowerTick(cur);
    assert.equal(cur.totalWarSandbox.entities.byId.fs_f1_marine.hp, hpBeforeGrace, 'field supply buffer must prevent immediate starvation attrition');

    // 继续耗尽随军补给至 0 -> 此后才正式进入彻底断补状态
    for (let tick = 0; tick < 8; tick += 1) {
        cur.simulationTimeMs += 10000;
        processEconomyTicks(cur);
        if (cur.territories[dstId].field_supply === 0) break;
    }
    assert.equal(cur.territories[dstId].field_supply, 0);
    assert.equal(cur.territories[dstId].is_supplied, false);
    assert.equal(cur.territories[dstId].has_supply_shortage, true);
    assert.ok(resolveTerritorySupplyCombatImpact(cur.territories[dstId]).combatMult < 0.60);

    // 在岛上建成军港后，立即与首都出海口打通海上补给线并恢复随军储备
    cur.territories[dstId].naval_bases = 1;
    cur.territories[dstId].facilities = { ...cur.territories[dstId].facilities, navalBase: 1 };
    cur.simulationTimeMs += 10000;
    processEconomyTicks(cur);
    assert.equal(cur.territories[dstId].supply_line_connected, true);
    assert.equal(cur.territories[dstId].supply_source, 'sea');
    assert.equal(cur.territories[dstId].is_supplied, true);
    assert.ok(cur.territories[dstId].field_supply > 0);

    // 敌军施加海上封锁后海上补给线中断，重新平滑回退为消耗随军补给而非瞬间跌入彻底断补
    cur.totalWarSandbox.theaterControl.seaByTerritoryId[dstId] = {
        factionId: 'faction_2',
        mission: NAVAL_MISSION_MODES.BLOCKADE,
        startedAtMs: cur.simulationTimeMs,
        expiresAtMs: cur.simulationTimeMs + 60000,
        strength: 100,
    };
    cur.territories[dstId].field_supply = 100;
    cur.simulationTimeMs += 10000;
    processEconomyTicks(cur);
    assert.equal(cur.territories[dstId].supply_line_connected, false);
    assert.equal(cur.territories[dstId].supply_source, 'field');
    assert.equal(cur.territories[dstId].is_supplied, true);

    // 验证陆上内陆飞地同样拥有随军补给缓冲（从未陆路接壤但由补给充足出发地攻占的飞地）
    const inland = regions.find((r) => (
        !cur.territories[r.id].isCoast
        && !adjCap.has(r.id)
        && !(campaignMap.adjacencyById[dstId] || []).includes(r.id)
        && r.id !== dstId
        && r.id !== f1Cap.id
    )) || regions.find((r) => (
        !adjCap.has(r.id)
        && !(campaignMap.adjacencyById[dstId] || []).includes(r.id)
        && r.id !== dstId
        && r.id !== f1Cap.id
    ));
    if (inland) {
        const enclaveT = cur.territories[inland.id];
        enclaveT.owner = 'faction_2';
        enclaveT.isCoast = false;
        enclaveT.is_supplied = false;
        enclaveT.supply_load_ratio = 2.0;
        enclaveT.has_supply_shortage = true;
        const capForce = createWorldEntity({
            id: 'fs_f1_enclave_spearhead',
            type: 'infantry',
            factionId: 'faction_1',
            territoryId: f1Cap.id,
            hp: 1050,
            maxHp: 1050,
            metadata: { isFormation: true, formationBranch: FORMATION_BRANCHES.INFANTRY_DIVISION, ap: 4, maxAp: 4, representedCount: 10000, fieldSupply: 100 },
        });
        cur.totalWarSandbox.entities = indexWorldEntities([...Object.values(cur.totalWarSandbox.entities.byId), capForce]);
        commitCaptureBreakthrough(cur, enclaveT, {
            id: 'm_enclave_cap',
            type: 'ASSAULT_TERRITORY',
            factionId: 'faction_1',
            sourceTerritoryIds: [f1Cap.id],
            targetTerritoryId: enclaveT.id,
            assignedEntityIds: ['fs_f1_enclave_spearhead'],
        }, {}, { env: { sourceId: f1Cap.id }, defenders: [], now: cur.simulationTimeMs });
        assert.equal(enclaveT.supply_line_connected, false);
        assert.equal(enclaveT.field_supply, 100);
        assert.equal(enclaveT.is_supplied, true);
        assert.equal(enclaveT.has_supply_shortage, false);
    }
});
