import test from 'node:test';
import assert from 'node:assert/strict';
import {
    ACTION_TYPES,
    BATTLE_CONSTANTS,
    CONQUERED_SATISFACTION_START,
    COSTS,
    REBELLION_THRESHOLD,
    getTerrainProfile,
} from '../../src/game/constants.js';
import { ACTION_POINT_TICK_MS, ECONOMY_TICK_MS } from '../../src/engine/realtime/realtimeConstants.js';
import { RealtimeSimulationEngine } from '../../src/engine/RealtimeSimulationEngine.js';
import {
    calculateFactionEconomyBreakdown,
    calculateTerritoryEconomyMetrics,
    processActionPointTicks,
    processEconomyTicks,
} from '../../src/engine/realtime/realtimeEconomy.js';
import { processDiplomacyTick } from '../../src/engine/realtime/realtimeDiplomacy.js';
import {
    resolveAttackResearchCost,
    resolveBuildingCost,
    resolveCombatModifiers,
} from '../../src/game/unifiedModifiers.js';
import { resolveEnvironmentalModifiers } from '../../src/game/combat/frontlineSectors.js';
import { commitCaptureBreakthrough } from '../../src/game/combat/frontlineTerritoryControl.js';
import {
    replenishFormationsManpowerTick,
    resolveEdgeTraversalApCost,
} from '../../src/game/formations/formationApRules.js';
import { FORMATION_BRANCHES } from '../../src/game/formations/formationCatalog.js';
import { buildCampaignTotalWarSandboxState } from '../../src/game/formations/campaignSandboxInitializer.js';
import {
    buildDefenderAmmunitionReadiness,
    buildDefenderFuelReadiness,
} from '../../src/game/missions/missionLogistics.js';
import { handleCyberAttack } from '../../src/game/actionHandlers/cyberHandler.js';
import { escalateHostilitiesToWar } from '../../src/game/diplomacySystem.js';
import { getTerritorySupplyDemand } from '../../src/game/mapViewMetrics.js';
import { buildAiBoardContext } from '../../src/game/aiBoardContext.js';
import {
    ENTITY_STATES,
    UNIT_ENTITY_TYPES,
    VEHICLE_ENTITY_TYPES,
    createWorldEntity,
    indexWorldEntities,
} from '../../src/game/totalWarSandboxSchema.js';
import { getTerritoryCatalog } from '../../src/game/territoryCatalog.js';
import { createInitialGameState } from '../../src/game/utils.js';
import { installMockTerritoryCatalog } from '../helpers/mockTerritoryCatalog.js';

function createFixture({ threeFactions = false, withCampaign = true } = {}) {
    installMockTerritoryCatalog();
    const catalog = getTerritoryCatalog();
    const factionDefs = threeFactions
        ? [
            { name: 'Steel Empire', isHuman: false },
            { name: 'Cyber Front', isHuman: false },
            { name: 'Trade League', isHuman: false },
        ]
        : [
            { name: 'Steel Empire', isHuman: false },
            { name: 'Cyber Front', isHuman: false },
        ];
    const state = createInitialGameState(factionDefs);
    state.territories.Alpha.owner = 'faction_1';
    state.territories.Alpha.is_capital = true;
    state.territories.Alpha.factories = 2;
    state.territories.Alpha.civilian_factories = 2;
    state.territories.Alpha.supply_depots = 1;
    state.territories.Alpha.server_node_level = 2;
    state.territories.Alpha.propaganda_towers = 1;
    state.territories.Alpha.fort_level = 2;

    state.territories.Bravo.owner = 'faction_2';
    state.territories.Bravo.is_capital = true;
    state.territories.Bravo.fort_level = 3;
    state.territories.Bravo.terrain = 'MOUNTAINS';

    if (threeFactions && state.territories.Charlie) {
        state.territories.Charlie.owner = 'faction_1';
        if (state.territories.Delta) {
            state.territories.Delta.owner = 'faction_3';
            state.territories.Delta.is_capital = true;
        }
    }

    if (withCampaign) {
        state.campaignMap = {
            seed: catalog.seed,
            riverEdgeKeys: [],
            railPairKeys: [],
        };
        state.totalWarSandbox = buildCampaignTotalWarSandboxState(state.territories, state.factions, {
            seed: catalog.seed,
            campaignMap: state.campaignMap,
        });
    }

    const engine = new RealtimeSimulationEngine();
    return engine.initializeState(state);
}

test('财政收支接入全设施维护与无编制回退，且默认 reputation_penalty 不误扣税并排除交战贸易', () => {
    const state = createFixture({ withCampaign: true });
    const f1 = state.factions.faction_1;

    // 确认初始 default { turns: 0, value: 0 } 不触发信誉惩罚
    assert.equal(f1.reputation_penalty.turns, 0);
    assert.equal(f1.reputation_penalty.value, 0);

    const alphaMetrics = calculateTerritoryEconomyMetrics(state, state.territories.Alpha, f1);
    assert.ok(alphaMetrics.facilityUpkeep > 0);
    assert.ok(alphaMetrics.taxIncome > 0);

    // 设置外交贸易协定；随后交战时应排除贸易红利
    state.diplomaticTies = {
        faction_1: { faction_2: { type: 'TRADE_AGREEMENT', turns_left: 5 } },
        faction_2: { faction_1: { type: 'TRADE_AGREEMENT', turns_left: 5 } },
    };
    const peaceBreakdown = calculateFactionEconomyBreakdown(state, 'faction_1');
    assert.ok(peaceBreakdown.militaryUpkeep > 0);
    assert.ok(peaceBreakdown.facilityUpkeep >= alphaMetrics.facilityUpkeep);
    assert.ok(peaceBreakdown.tradeBonus > 0);

    escalateHostilitiesToWar(state, 'faction_1', 'faction_2', { force: true, nowMs: 1000 });
    const warBreakdown = calculateFactionEconomyBreakdown(state, 'faction_1');
    assert.equal(warBreakdown.tradeBonus, 0);

    // 移除所有编制实体，验证非编制正规军/民兵军费回退
    state.campaignMap = null;
    state.totalWarSandbox = {
        ...state.totalWarSandbox,
        entities: indexWorldEntities([]),
    };
    state.territories.Alpha.army = { regulars: 6000, militia: 4000 };
    const fallbackBreakdown = calculateFactionEconomyBreakdown(state, 'faction_1');
    assert.ok(fallbackBreakdown.militaryUpkeep > 0);
});

test('破产闭环：连续赤字触发 bankrupt 标记、战力 0.88 惩罚、AP 隔周期恢复与编队减员', () => {
    const state = createFixture({ withCampaign: true });
    const f1 = state.factions.faction_1;
    f1.money = 0;
    state.territories.Alpha.population = 50000;
    state.territories.Alpha.factories = 0;
    state.territories.Alpha.civilian_factories = 0;
    state.territories.Alpha.supply_depots = 0;
    state.territories.Alpha.fort_level = 8;
    state.territories.Alpha.propaganda_towers = 6;
    // 部署多支重装编队保证总维护大于税收，触发连续赤字
    const heavyCorps = Array.from({ length: 8 }, (_, idx) => createWorldEntity({
        id: `f1_bankrupt_corps_${idx}`,
        type: VEHICLE_ENTITY_TYPES.TANK,
        factionId: 'faction_1',
        territoryId: 'Alpha',
        hp: 10000,
        maxHp: 10000,
        metadata: {
            formationBranch: FORMATION_BRANCHES.ARMORED_DIVISION,
            representedCount: 25000,
        },
    }));
    state.totalWarSandbox.entities = indexWorldEntities(heavyCorps);

    for (let i = 1; i <= 6; i += 1) {
        state.simulationTimeMs = i * ECONOMY_TICK_MS;
        processEconomyTicks(state);
    }

    const breakdown = calculateFactionEconomyBreakdown(state, 'faction_1');
    assert.equal(breakdown.bankrupt, true);
    assert.ok((f1.consecutiveDeficitTicks || 0) >= 3);
    assert.ok((f1.lastUpkeepDeficit || 0) > 0);

    const corpsAfterBankruptcy = state.totalWarSandbox.entities.byId.f1_bankrupt_corps_0;
    assert.ok(corpsAfterBankruptcy.hp < 10000);
    assert.ok(corpsAfterBankruptcy.hp >= 2500);

    const combatMods = resolveCombatModifiers(state, {
        attackerFactionId: 'faction_1',
        defenderFactionId: 'faction_2',
        sourceTerritoryId: 'Alpha',
        targetTerritoryId: 'Bravo',
    });
    assert.equal(combatMods.attackerBankrupt, true);
    assert.equal(combatMods.defenderBankrupt, false);
    assert.equal(combatMods.attackerMult, 0.88);

    f1.actionPoints = 1;
    f1.bankruptApSkip = false;
    state.realtime.lastActionPointTickMs = 0;
    state.simulationTimeMs = ACTION_POINT_TICK_MS;
    processActionPointTicks(state);
    assert.equal(f1.actionPoints, 1);
    assert.equal(f1.bankruptApSkip, true);

    state.simulationTimeMs = ACTION_POINT_TICK_MS * 2;
    processActionPointTicks(state);
    assert.ok(f1.actionPoints > 1);
    assert.equal(f1.bankruptApSkip, false);
});

test('地形配置(MOUNTAINS/FOREST)、将领特质(MOUNTAIN_KING/DESERT_FOX)与教义民兵修正生效', () => {
    const mountains = getTerrainProfile('MOUNTAINS');
    const forest = getTerrainProfile('FOREST');
    assert.equal(mountains.attack_mod, 0.7);
    assert.equal(mountains.attrition_mod, 1.5);
    assert.equal(forest.attack_mod, 0.9);
    assert.equal(forest.attrition_mod, 1.1);

    const state = createFixture({ withCampaign: true });
    const f1 = state.factions.faction_1;
    const f2 = state.factions.faction_2;
    f1.doctrine = 'INDUSTRIAL_WARFARE';
    f1.doctrineLevel = 4;
    f2.doctrine = 'CYBER_INSURGENCY';
    f2.doctrineLevel = 2;
    f1.generals = [{ id: 'g_siege', name: 'Siege', trait: 'SIEGE_ENGINEER', location: 'Alpha', status: 'ACTIVE' }];
    state.territories.Alpha.generalId = 'g_siege';

    const mods = resolveCombatModifiers(state, {
        attackerFactionId: 'faction_1',
        defenderFactionId: 'faction_2',
        sourceTerritoryId: 'Alpha',
        targetTerritoryId: 'Bravo',
        terrain: 'MOUNTAINS',
        attackerMilitiaShare: 1.0,
        defenderMilitiaShare: 1.0,
    });
    assert.equal(mods.fortBypassRatio, 0.85);
    assert.ok(mods.attackerMult < 1.0);
    assert.ok(mods.defenderMult > 1.0);

    const baseMoveCost = resolveEdgeTraversalApCost({
        fromTerritory: state.territories.Alpha,
        toTerritory: state.territories.Bravo,
        formation: { type: UNIT_ENTITY_TYPES.INFANTRY, metadata: {} },
        campaignMap: state.campaignMap,
        hasMountainKing: false,
    });
    const mountainKingCost = resolveEdgeTraversalApCost({
        fromTerritory: state.territories.Alpha,
        toTerritory: state.territories.Bravo,
        formation: { type: UNIT_ENTITY_TYPES.INFANTRY, metadata: {} },
        campaignMap: state.campaignMap,
        hasMountainKing: true,
    });
    assert.ok(mountainKingCost.durationMultiplier < baseMoveCost.durationMultiplier);

    // 验证沙漠之狐减少荒漠非战斗损耗
    state.territories.Alpha.generalId = null;
    state.territories.Alpha.terrain = 'DESERT';
    state.territories.Alpha.has_supply_shortage = true;
    state.territories.Alpha.is_supplied = true;
    state.territories.Alpha.supply_shortage_severity = 0.6;
    const unitPlain = createWorldEntity({
        id: 'u_desert_plain',
        type: UNIT_ENTITY_TYPES.INFANTRY,
        factionId: 'faction_1',
        territoryId: 'Alpha',
        hp: 10000,
        maxHp: 10000,
    });
    state.territories.Bravo.owner = 'faction_1';
    state.territories.Bravo.terrain = 'DESERT';
    state.territories.Bravo.has_supply_shortage = true;
    state.territories.Bravo.is_supplied = true;
    state.territories.Bravo.supply_shortage_severity = 0.6;
    state.territories.Bravo.generalId = 'g_fox';
    const unitFox = createWorldEntity({
        id: 'u_desert_fox',
        type: UNIT_ENTITY_TYPES.INFANTRY,
        factionId: 'faction_1',
        territoryId: 'Bravo',
        hp: 10000,
        maxHp: 10000,
    });
    state.factions.faction_1.generals = [
        { id: 'g_fox', name: 'Fox', trait: 'DESERT_FOX', location: 'Bravo', status: 'ACTIVE' },
    ];
    state.totalWarSandbox.entities = indexWorldEntities([unitPlain, unitFox]);
    replenishFormationsManpowerTick(state);
    assert.ok(state.totalWarSandbox.entities.byId.u_desert_fox.hp > state.totalWarSandbox.entities.byId.u_desert_plain.hp);
});

test('铁路/后勤兵团/后勤天才/冬季影响补给容量，断补削弱要塞，mapViewMetrics 读取真实补给需求', () => {
    const state = createFixture({ withCampaign: true });
    state.turn = { number: 1, season: 0 };
    state.simulationTimeMs = ECONOMY_TICK_MS;
    processEconomyTicks(state);
    const springCap = state.territories.Alpha.supply_capacity;
    const baseDemand = state.territories.Alpha.supply_demand;

    state.territories.Alpha.hasRail = true;
    state.territories.Alpha.rail_level = 1;
    state.factions.faction_1.generals = [
        { id: 'g_logi', name: 'Logi', trait: 'LOGISTICS_GENIUS', location: 'Alpha', status: 'ACTIVE' },
    ];
    state.territories.Alpha.generalId = 'g_logi';
    state.totalWarSandbox.entities = indexWorldEntities([
        createWorldEntity({
            id: 'f1_logi_corps',
            type: UNIT_ENTITY_TYPES.INFANTRY,
            factionId: 'faction_1',
            territoryId: 'Alpha',
            hp: 10000,
            maxHp: 10000,
            metadata: { formationBranch: FORMATION_BRANCHES.LOGISTICS_CORPS },
        }),
    ]);
    state.simulationTimeMs = ECONOMY_TICK_MS * 2;
    processEconomyTicks(state);
    assert.ok(state.territories.Alpha.supply_capacity > springCap);
    assert.ok(state.territories.Alpha.supply_demand <= baseDemand);
    assert.equal(getTerritorySupplyDemand(state.territories.Alpha).demand, state.territories.Alpha.supply_demand);

    // 冬季 (day 31 -> season 3) 下北纬领土补给承载下降
    const boostedSpringCap = state.territories.Alpha.supply_capacity;
    state.turn = { number: 31, season: 3 };
    state.simulationTimeMs = ECONOMY_TICK_MS * 3;
    processEconomyTicks(state);
    assert.ok(state.territories.Alpha.supply_capacity < boostedSpringCap);

    // 断补领土要塞效率减半 (BATTLE_CONSTANTS.UNSUPPLIED_FORT_EFFICIENCY_DEBUFF)
    state.territories.Bravo.is_supplied = true;
    state.territories.Bravo.fort_level = 0;
    const suppliedNoFort = resolveEnvironmentalModifiers(
        state,
        { factionId: 'faction_1', sourceTerritoryIds: ['Alpha'], targetTerritoryId: 'Bravo' },
        state.territories.Bravo,
        [],
        [],
    );
    state.territories.Bravo.fort_level = 4;
    const suppliedFort4 = resolveEnvironmentalModifiers(
        state,
        { factionId: 'faction_1', sourceTerritoryIds: ['Alpha'], targetTerritoryId: 'Bravo' },
        state.territories.Bravo,
        [],
        [],
    );
    state.territories.Bravo.is_supplied = false;
    state.territories.Bravo.fort_level = 0;
    const unsuppliedNoFort = resolveEnvironmentalModifiers(
        state,
        { factionId: 'faction_1', sourceTerritoryIds: ['Alpha'], targetTerritoryId: 'Bravo' },
        state.territories.Bravo,
        [],
        [],
    );
    state.territories.Bravo.fort_level = 4;
    const unsuppliedFort4 = resolveEnvironmentalModifiers(
        state,
        { factionId: 'faction_1', sourceTerritoryIds: ['Alpha'], targetTerritoryId: 'Bravo' },
        state.territories.Bravo,
        [],
        [],
    );
    const suppliedFortGain = suppliedFort4.defenderEnvMult / suppliedNoFort.defenderEnvMult;
    const unsuppliedFortGain = unsuppliedFort4.defenderEnvMult / unsuppliedNoFort.defenderEnvMult;
    assert.ok(unsuppliedFortGain < suppliedFortGain);
    assert.ok(unsuppliedFort4.defenderSupplyMult < suppliedFort4.defenderSupplyMult);
    assert.equal(BATTLE_CONSTANTS.UNSUPPLIED_FORT_EFFICIENCY_DEBUFF, 0.5);
});

test('占领交接同步定居点归属、防御方弹药燃料就绪、叛乱镇压、无效赛博不扣算力与霸权联盟', () => {
    const state = createFixture({ threeFactions: true, withCampaign: true });

    // 1. RESEARCH_ATTACK_BASE 折扣与建筑成本辅助函数
    state.factions.faction_1.doctrine = 'TECHNOCRACY';
    state.factions.faction_1.doctrineLevel = 1;
    assert.equal(resolveAttackResearchCost(state.factions.faction_1), Math.floor(COSTS.RESEARCH_ATTACK_BASE * 0.85));
    assert.equal(resolveBuildingCost(state.factions.faction_1, 400), 400);

    // 2. 无效赛博攻击目标不扣算力
    const beforeCp = 100;
    state.factions.faction_1.computing_power = beforeCp;
    handleCyberAttack(state, 'faction_1', {
        type: ACTION_TYPES.CYBER_ATTACK_BLACKOUT,
        target_territory_id: 'NonExistentTerritory',
    });
    assert.equal(state.factions.faction_1.computing_power, beforeCp);

    // 3. 防御方弹药/燃料库存耗尽触发就绪度惩罚
    const bravoSettlementId = state.totalWarSandbox.settlements.byTerritoryId.Bravo;
    assert.ok(bravoSettlementId, 'Bravo should have a settlement');
    state.totalWarSandbox.settlements.byId[bravoSettlementId].storage.shell_ammunition = 0;
    state.totalWarSandbox.settlements.byId[bravoSettlementId].storage.fuel = 0;
    state.totalWarSandbox.settlements.byId[bravoSettlementId].resourceShortages = {
        shell_ammunition: { severity: 0.9 },
        fuel: { severity: 0.9 },
    };
    const defUnits = [
        createWorldEntity({
            id: 'b_def_inf',
            type: UNIT_ENTITY_TYPES.INFANTRY,
            factionId: 'faction_2',
            territoryId: 'Bravo',
            state: ENTITY_STATES.IDLE,
        }),
        createWorldEntity({
            id: 'b_def_tank',
            type: VEHICLE_ENTITY_TYPES.TANK,
            factionId: 'faction_2',
            territoryId: 'Bravo',
            state: ENTITY_STATES.IDLE,
        }),
    ];
    const ammoReady = buildDefenderAmmunitionReadiness(state, { targetTerritoryId: 'Bravo' }, defUnits);
    const fuelReady = buildDefenderFuelReadiness(state, { targetTerritoryId: 'Bravo' }, defUnits);
    assert.equal(ammoReady.applies, true);
    assert.ok(ammoReady.damageModifier < 1);
    assert.equal(fuelReady.applies, true);
    assert.ok(fuelReady.damageModifier < 1);

    // 4. 攻占突破后定居点 factionId 与占领满意度同步
    const env = resolveEnvironmentalModifiers(
        state,
        { factionId: 'faction_1', sourceTerritoryIds: ['Alpha'], targetTerritoryId: 'Bravo' },
        state.territories.Bravo,
        [],
        [],
    );
    commitCaptureBreakthrough(
        state,
        state.territories.Bravo,
        { id: 'm_cap', factionId: 'faction_1', sourceTerritoryIds: ['Alpha'], targetTerritoryId: 'Bravo' },
        null,
        { env, collapsed: true, defenders: [], powerRatio: 2, now: 5000 },
    );
    assert.equal(state.territories.Bravo.owner, 'faction_1');
    assert.ok(state.territories.Bravo.satisfaction >= CONQUERED_SATISFACTION_START);
    assert.equal(state.totalWarSandbox.settlements.byId[bravoSettlementId].factionId, 'faction_1');

    // 5. 低满意度触发戒严镇压状态
    state.territories.Alpha.satisfaction = REBELLION_THRESHOLD - 10;
    state.territories.Alpha.population = 50000;
    state.totalWarSandbox.entities = indexWorldEntities([
        createWorldEntity({
            id: 'f1_garrison',
            type: UNIT_ENTITY_TYPES.INFANTRY,
            factionId: 'faction_1',
            territoryId: 'Alpha',
            hp: 6000,
            maxHp: 6000,
        }),
    ]);
    state.simulationTimeMs = ECONOMY_TICK_MS;
    processEconomyTicks(state);
    assert.equal(state.territories.Alpha.is_suppressed, true);

    // 6. 撕毁互不侵犯条约触发信誉惩罚
    state.diplomaticTies = {
        faction_1: { faction_2: { type: 'NON_AGGRESSION', turns_left: 5 } },
        faction_2: { faction_1: { type: 'NON_AGGRESSION', turns_left: 5 } },
    };
    state.factions.faction_1.reputation_penalty = { turns: 0, value: 0 };
    escalateHostilitiesToWar(state, 'faction_1', 'faction_2', { force: true, nowMs: 9000, reason: 'breach_test' });
    assert.ok(state.factions.faction_1.reputation_penalty.turns > 0);
    assert.ok(state.factions.faction_1.reputation_penalty.value < 0);

    // 7. 领土占比达到 COALITION_POWER_THRESHOLD 触发霸权目标并反映在 AI 面板上下文中
    state.territories.Echo = {
        id: 'Echo',
        name: 'Echo',
        owner: 'faction_1',
        population: 500000,
        satisfaction: 75,
        army: { regulars: 0, militia: 0 },
    };
    state.territories.Alpha.owner = 'faction_1';
    state.territories.Bravo.owner = 'faction_1';
    state.territories.Charlie.owner = 'faction_2';
    state.territories.Delta.owner = 'faction_3';
    state.simulationTimeMs = 150000;
    processDiplomacyTick(state, 1000);
    assert.equal(state.coalitionTarget, 'faction_1');

    const aiBoard = buildAiBoardContext(state, state.factions.faction_1);
    assert.equal(aiBoard.strategy.coalitionTarget, 'faction_1');
    assert.ok(aiBoard.strategy.reputationPenalty?.turns > 0);
});
