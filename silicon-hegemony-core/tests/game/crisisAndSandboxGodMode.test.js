import test from 'node:test';
import assert from 'node:assert/strict';
import {
    CRISIS_TYPES,
    createActiveCrisisState,
    listCrisisProfiles,
    resolveGlobalCrisisModifiers,
} from '../../src/game/crisisCatalog.js';
import { ECONOMY_TICK_MS } from '../../src/engine/realtime/realtimeConstants.js';
import { RealtimeSimulationEngine } from '../../src/engine/RealtimeSimulationEngine.js';
import {
    calculateFactionEconomyBreakdown,
    processEconomyTicks,
} from '../../src/engine/realtime/realtimeEconomy.js';
import { processDiplomacyTick } from '../../src/engine/realtime/realtimeDiplomacy.js';
import {
    SANDBOX_INJECTION_KINDS,
    SANDBOX_RESOURCE_TYPES,
    SANDBOX_TARGET_MODES,
} from '../../src/engine/realtime/realtimeSandboxGodMode.js';
import { advanceEconomySimulation } from '../../src/game/economyResourceSystem.js';
import { RESOURCE_TYPE_VALUES, RESOURCE_TYPES } from '../../src/game/economyResourceCatalog.js';
import { calculateSettlementProductionLineSummary } from '../../src/game/productionLineSystem.js';
import { PRODUCTION_LINE_TYPES } from '../../src/game/productionLineCatalog.js';
import {
    resolveBuildingCost,
    resolveCombatModifiers,
    resolveEconomyModifiers,
    resolveLogisticsAndAirDefenseModifiers,
} from '../../src/game/unifiedModifiers.js';
import { buildMissionLogisticsModifiers } from '../../src/game/missions/missionLogistics.js';
import { buildCampaignTotalWarSandboxState } from '../../src/game/formations/campaignSandboxInitializer.js';
import { buildRelationKey } from '../../src/game/diplomacySystem.js';
import { selectGameShellViewModel, selectTopCommandTelemetry } from '../../src/store/hudSnapshotSelectors.js';
import {
    BUILDING_ENTITY_TYPES,
    MISSION_TYPES,
    UNIT_ENTITY_TYPES,
    VEHICLE_ENTITY_TYPES,
    createWorldEntity,
    indexWorldEntities,
} from '../../src/game/totalWarSandboxSchema.js';
import { getTerritoryCatalog } from '../../src/game/territoryCatalog.js';
import { createInitialGameState } from '../../src/game/utils.js';
import { installMockTerritoryCatalog } from '../helpers/mockTerritoryCatalog.js';

function deepFreeze(obj) {
    if (!obj || typeof obj !== 'object' || Object.isFrozen(obj)) {
        return obj;
    }
    Object.freeze(obj);
    Object.values(obj).forEach((val) => deepFreeze(val));
    return obj;
}

function createAiOnlySandboxFixture() {
    installMockTerritoryCatalog();
    const catalog = getTerritoryCatalog();
    const state = createInitialGameState([
        { name: 'Steel Empire', isHuman: false },
        { name: 'Cyber Front', isHuman: false },
    ]);
    state.territories.Alpha.owner = 'faction_1';
    state.territories.Alpha.is_capital = true;
    state.territories.Alpha.factories = 3;
    state.territories.Alpha.civilian_factories = 2;
    state.territories.Alpha.supply_depots = 1;
    state.territories.Alpha.server_node_level = 2;

    state.territories.Bravo.owner = 'faction_2';
    state.territories.Bravo.is_capital = true;
    state.territories.Bravo.factories = 2;

    if (state.territories.Charlie) {
        state.territories.Charlie.owner = null;
        state.territories.Charlie.is_capital = false;
    }

    state.campaignMap = {
        seed: catalog.seed,
        riverEdgeKeys: [],
        railPairKeys: [],
    };
    state.totalWarSandbox = buildCampaignTotalWarSandboxState(state.territories, state.factions, {
        seed: catalog.seed,
        campaignMap: state.campaignMap,
    });
    const engine = new RealtimeSimulationEngine();
    return { engine, state: engine.initializeState(state) };
}

test('全球剧本目录配置完整且持续时间始终与 turns_left 同步', () => {
    const profiles = listCrisisProfiles();
    assert.equal(profiles.length, 17);
    profiles.forEach((profile) => {
        assert.ok(profile.id && CRISIS_TYPES[profile.id]);
        assert.ok(profile.name && profile.enName);
        assert.ok(profile.description && profile.enDescription);
        assert.ok(Number.isFinite(profile.duration) && profile.duration > 0);
        assert.ok(profile.effectsZh.length >= 3);
        assert.ok(profile.effectsEn.length >= 3);

        const active = createActiveCrisisState(profile.id, 12000);
        assert.equal(active.turns_left, profile.duration);
        assert.equal(active.duration, profile.duration);
        assert.equal(active.total_turns, profile.duration);
    });

    // 验证选择器对仅带 turns_left 或缺失 duration 的危机对象均能补全有效非 undefined 数值
    const { state } = createAiOnlySandboxFixture();
    state.activeCrisis = { type: 'BIO_PLAGUE', name: '生化瘟疫', description: '致命病毒爆发。', turns_left: 4 };
    const shell = selectGameShellViewModel({ game: { game: state }, history: { snapshots: [], viewingTurn: -1 } });
    const telemetry = selectTopCommandTelemetry({ game: { game: state }, history: { snapshots: [], viewingTurn: -1 } });
    assert.equal(shell.activeCrisis.duration, 4);
    assert.equal(shell.activeCrisis.turnsLeft, 4);
    assert.equal(telemetry.activeCrisis.turnsLeft, 4);

    // 验证旧式无 duration 危机对象兜底回退目录默认持续回合
    const legacyState = { ...state, activeCrisis: { type: 'BIO_PLAGUE', name: '生化瘟疫' } };
    const fallbackShell = selectGameShellViewModel({ game: { game: legacyState }, history: { snapshots: [], viewingTurn: -1 } });
    assert.equal(fallbackShell.activeCrisis.duration, CRISIS_TYPES.BIO_PLAGUE.duration);
    assert.equal(fallbackShell.activeCrisis.turnsLeft, CRISIS_TYPES.BIO_PLAGUE.duration);

    // 验证生命周期推进同步递减并在归零后自动解除
    state.activeCrisis = createActiveCrisisState('BIO_PLAGUE', 0, { duration: 1, turns_left: 1 });
    for (let i = 1; i <= 3; i += 1) {
        state.simulationTimeMs = i * ECONOMY_TICK_MS;
        processEconomyTicks(state);
        if (i < 3 && state.activeCrisis) {
            assert.equal(state.activeCrisis.turns_left, state.activeCrisis.duration);
        }
    }
    assert.equal(state.activeCrisis, null);
});

test('全部新增全球事件属性修正均真实介入经济/产线/战斗/科技/补给/后勤/外交内核', () => {
    const { state } = createAiOnlySandboxFixture();
    state.diplomaticTies = {
        faction_1: { faction_2: { type: 'TRADE_AGREEMENT', turns_left: 5 } },
        faction_2: { faction_1: { type: 'TRADE_AGREEMENT', turns_left: 5 } },
    };
    const alphaSettlementId = state.totalWarSandbox.settlements.byTerritoryId.Alpha;
    const alphaSettlement = state.totalWarSandbox.settlements.byId[alphaSettlementId];
    const baseTank = createWorldEntity({
        id: 't_hightech',
        type: VEHICLE_ENTITY_TYPES.TANK,
        factionId: 'faction_1',
        territoryId: 'Alpha',
        hp: 1450,
        maxHp: 1450,
    });
    state.totalWarSandbox.entities = indexWorldEntities([baseTank]);

    const fullStock = Object.fromEntries(RESOURCE_TYPE_VALUES.map((k) => [k, 200]));
    const baseEcon = calculateFactionEconomyBreakdown(state, 'faction_1');
    const baseLines = calculateSettlementProductionLineSummary(state, alphaSettlement, state.territories.Alpha, fullStock);
    const baseLineById = Object.fromEntries(baseLines.lines.map((l) => [l.type, l]));
    advanceEconomySimulation(state, { nowMs: 100 });
    const baseDemand = { ...(state.totalWarSandbox.economy.bySettlementId[alphaSettlementId].demand || {}) };
    const baseBuildCost = resolveBuildingCost(state.factions.faction_1, 400, state);

    // 1. MARKET_CRASH：税收与贸易暴跌、建造费用上升
    state.activeCrisis = createActiveCrisisState('MARKET_CRASH');
    const crashEcon = calculateFactionEconomyBreakdown(state, 'faction_1');
    assert.ok(crashEcon.taxIncome < baseEcon.taxIncome);
    assert.ok(crashEcon.tradeBonus < baseEcon.tradeBonus);
    assert.ok(resolveBuildingCost(state.factions.faction_1, 400, state) > baseBuildCost);

    // 2. SOLAR_STORM：电网/数据中心降效、侦察耗时增加、防空倍率下降
    state.activeCrisis = createActiveCrisisState('SOLAR_STORM');
    const solarLines = Object.fromEntries(
        calculateSettlementProductionLineSummary(state, alphaSettlement, state.territories.Alpha, fullStock).lines.map((l) => [l.type, l]),
    );
    assert.ok(solarLines[PRODUCTION_LINE_TYPES.POWER_GRID].efficiency < baseLineById[PRODUCTION_LINE_TYPES.POWER_GRID].efficiency);
    assert.ok(solarLines[PRODUCTION_LINE_TYPES.DATA_CENTER].efficiency < baseLineById[PRODUCTION_LINE_TYPES.DATA_CENTER].efficiency);
    const solarReconMods = buildMissionLogisticsModifiers(state, MISSION_TYPES.RECON, ['Alpha'], []);
    assert.equal(solarReconMods.doctrineTech.durationMultiplier, 1.3);
    assert.ok(resolveLogisticsAndAirDefenseModifiers(state, 'faction_1', 'Alpha').airDefenseMult < 1);

    // 3. SILICON_EMBARGO：晶圆减产、科研减速、高科技坦克维护上升
    state.activeCrisis = createActiveCrisisState('SILICON_EMBARGO');
    const embargoLines = Object.fromEntries(
        calculateSettlementProductionLineSummary(state, alphaSettlement, state.territories.Alpha, fullStock).lines.map((l) => [l.type, l]),
    );
    assert.ok(embargoLines[PRODUCTION_LINE_TYPES.CHIP_FAB].efficiency < baseLineById[PRODUCTION_LINE_TYPES.CHIP_FAB].efficiency);
    assert.ok(resolveEconomyModifiers(state, 'faction_1').researchSpeedMult < 1);
    assert.ok(calculateFactionEconomyBreakdown(state, 'faction_1').militaryUpkeep > baseEcon.militaryUpkeep);

    // 4. ENERGY_SHOCK：燃料需求飙升、炼油降效、机械化移动耗时增大、补给承载下滑
    state.activeCrisis = createActiveCrisisState('ENERGY_SHOCK');
    advanceEconomySimulation(state, { nowMs: 200 });
    const energyDemand = state.totalWarSandbox.economy.bySettlementId[alphaSettlementId].demand;
    assert.ok(energyDemand[RESOURCE_TYPES.FUEL] > baseDemand[RESOURCE_TYPES.FUEL]);
    const energyMoveMods = buildMissionLogisticsModifiers(state, MISSION_TYPES.MOVE_TO_TERRITORY, ['Alpha'], ['t_hightech']);
    assert.equal(energyMoveMods.doctrineTech.durationMultiplier, 1.22);
    state.simulationTimeMs = ECONOMY_TICK_MS;
    processEconomyTicks(state);
    const shockCap = state.territories.Alpha.supply_capacity;

    // 5. QUANTUM_BREAKTHROUGH：科研/芯片/数据中心提速、建造费用下降
    state.activeCrisis = createActiveCrisisState('QUANTUM_BREAKTHROUGH');
    assert.ok(resolveEconomyModifiers(state, 'faction_1').researchSpeedMult > 1);
    assert.ok(resolveBuildingCost(state.factions.faction_1, 400, state) < baseBuildCost);
    state.simulationTimeMs = ECONOMY_TICK_MS * 2;
    processEconomyTicks(state);
    assert.ok(state.territories.Alpha.supply_capacity > shockCap);

    // 6. ARMS_RACE_BOOM vs GLOBAL_PEACE_SUMMIT：攻方战力、弹药产线与外交紧张度
    state.activeCrisis = createActiveCrisisState('ARMS_RACE_BOOM');
    const armsCombat = resolveCombatModifiers(state, {
        attackerFactionId: 'faction_1',
        defenderFactionId: 'faction_2',
        sourceTerritoryId: 'Alpha',
        targetTerritoryId: 'Bravo',
    });
    assert.ok(armsCombat.attackerMult > 1.0);
    assert.equal(resolveGlobalCrisisModifiers(state).tensionDeltaPerTick, 3);
    const relKey = buildRelationKey('faction_1', 'faction_2');
    state.totalWarSandbox.diplomacy.relations[relKey] = {
        ...(state.totalWarSandbox.diplomacy.relations[relKey] || {}),
        state: 'peace',
        tension: 25,
    };
    state.simulationTimeMs = 40000;
    processDiplomacyTick(state, 1000);
    const tensionDuringArms = state.totalWarSandbox.diplomacy.relations[relKey]?.tension ?? 0;
    assert.ok(tensionDuringArms > 25);

    state.activeCrisis = createActiveCrisisState('GLOBAL_PEACE_SUMMIT');
    const peaceCombat = resolveCombatModifiers(state, {
        attackerFactionId: 'faction_1',
        defenderFactionId: 'faction_2',
        sourceTerritoryId: 'Alpha',
        targetTerritoryId: 'Bravo',
    });
    assert.ok(peaceCombat.attackerMult < armsCombat.attackerMult);
    state.simulationTimeMs = 80000;
    processDiplomacyTick(state, 1000);
    const tensionDuringPeace = state.totalWarSandbox.diplomacy.relations[relKey]?.tension ?? 0;
    assert.ok(tensionDuringPeace < tensionDuringArms);
});

test('AI 沙盒上帝模式可在纯 AI 局自由投放军队/设施(含铁路与宣传塔)/物资/归属与全球剧本且不污染冻结输入', () => {
    const { engine, state: rawInitial } = createAiOnlySandboxFixture();
    // 确认纯 AI 局（无人类玩家）
    assert.equal(Object.values(rawInitial.factions).some((f) => f.isHuman), false);
    const frozenInput = deepFreeze(rawInitial);

    // 1. 向 AI-1 投放 3 支无人机集群（免扣钱，数量不受旧 <=5 限制，测试 6 支装甲师）
    let next = engine.applySandboxInjection(frozenInput, {
        kind: SANDBOX_INJECTION_KINDS.FORMATION,
        entityType: VEHICLE_ENTITY_TYPES.TANK,
        territoryId: 'Alpha',
        count: 6,
    });
    assert.equal(next.lastSandboxFeedback.ok, true);
    assert.equal(next.factions.faction_1.money, frozenInput.factions.faction_1.money);
    const alphaEntities = next.totalWarSandbox.entities.byTerritoryId.Alpha.map((id) => next.totalWarSandbox.entities.byId[id]);
    assert.ok(alphaEntities.filter((e) => e.type === VEHICLE_ENTITY_TYPES.TANK).length >= 6);

    // 2. 向中立区 Charlie 显式指定 faction_2 投放 2 支步兵师 -> 自动同步接管主权并部署军队
    next = engine.applySandboxInjection(deepFreeze(next), {
        kind: SANDBOX_INJECTION_KINDS.FORMATION,
        entityType: UNIT_ENTITY_TYPES.INFANTRY,
        territoryId: 'Charlie',
        targetFactionId: 'faction_2',
        count: 2,
    });
    assert.equal(next.lastSandboxFeedback.ok, true);
    assert.equal(next.territories.Charlie.owner, 'faction_2');

    // 3. 建造设施：宣传塔、铁路与导弹井
    next = engine.applySandboxInjection(deepFreeze(next), {
        kind: SANDBOX_INJECTION_KINDS.BUILDING,
        buildingType: BUILDING_ENTITY_TYPES.PROPAGANDA_TOWER,
        territoryId: 'Alpha',
        count: 2,
    });
    assert.equal(next.territories.Alpha.propaganda_towers, 2);

    next = engine.applySandboxInjection(deepFreeze(next), {
        kind: SANDBOX_INJECTION_KINDS.BUILDING,
        buildingType: 'rail',
        territoryId: 'Alpha',
        count: 2,
    });
    assert.equal(next.territories.Alpha.hasRail, true);
    assert.equal(next.territories.Alpha.rail_level, 2);

    next = engine.applySandboxInjection(deepFreeze(next), {
        kind: SANDBOX_INJECTION_KINDS.BUILDING,
        buildingType: BUILDING_ENTITY_TYPES.MISSILE_SILO,
        territoryId: 'Bravo',
        count: 1,
    });
    const siloAnchor = next.totalWarSandbox.entities.byId[`facility_anchor:Bravo:${BUILDING_ENTITY_TYPES.MISSILE_SILO}`];
    assert.ok(siloAnchor && (siloAnchor.metadata?.missileStockpile ?? 0) > 0);

    // 4. 全物资补给包 + 资金 + 算力 + 民心 + 人口
    const alphaSettlementId = next.totalWarSandbox.settlements.byTerritoryId.Alpha;
    const prevFood = next.totalWarSandbox.settlements.byId[alphaSettlementId].storage.food;
    next = engine.applySandboxInjection(deepFreeze(next), {
        kind: SANDBOX_INJECTION_KINDS.RESOURCE,
        resourceType: SANDBOX_RESOURCE_TYPES.ALL_SUPPLIES,
        territoryId: 'Alpha',
        count: 2,
    });
    assert.equal(next.totalWarSandbox.settlements.byId[alphaSettlementId].storage.food, prevFood + 360);
    assert.equal(next.territories.Alpha.has_supply_shortage, false);

    const prevMoney = next.factions.faction_1.money;
    next = engine.applySandboxInjection(deepFreeze(next), {
        kind: SANDBOX_INJECTION_KINDS.RESOURCE,
        resourceType: SANDBOX_RESOURCE_TYPES.MONEY,
        territoryId: 'Alpha',
        count: 3,
    });
    assert.equal(next.factions.faction_1.money, prevMoney + 3000);

    // 5. 切换地块归属与解除/触发全球危机
    next = engine.applySandboxInjection(deepFreeze(next), {
        kind: SANDBOX_INJECTION_KINDS.TERRITORY_OWNER,
        territoryId: 'Bravo',
        targetFactionId: SANDBOX_TARGET_MODES.NEUTRAL,
    });
    assert.equal(next.territories.Bravo.owner, null);

    next = engine.applySandboxInjection(deepFreeze(next), {
        kind: SANDBOX_INJECTION_KINDS.CRISIS,
        crisisType: 'QUANTUM_BREAKTHROUGH',
    });
    assert.equal(next.activeCrisis.id, 'QUANTUM_BREAKTHROUGH');
    assert.equal(next.activeCrisis.duration, 4);
    assert.equal(next.activeCrisis.turns_left, 4);

    next = engine.applySandboxInjection(deepFreeze(next), {
        kind: SANDBOX_INJECTION_KINDS.CRISIS,
        crisisType: 'CLEAR',
    });
    assert.equal(next.activeCrisis, null);
});
