import test from 'node:test';
import assert from 'node:assert/strict';
import { ACTION_TYPES, RECRUITMENT_POLICIES } from '../../src/game/constants.js';
import { RealtimeSimulationEngine } from '../../src/engine/RealtimeSimulationEngine.js';
import { calculateFactionEconomyBreakdown, processEconomyTicks } from '../../src/engine/realtime/realtimeEconomy.js';
import { validateRealtimeAction } from '../../src/engine/AdmissionController.js';
import { submitAiCommandIntents } from '../../src/engine/realtime/realtimeCommandSubmission.js';
import { advanceEconomySimulation } from '../../src/game/economyResourceSystem.js';
import { handleRecruit } from '../../src/game/actionHandlers/politicalHandler.js';
import { createInitialGameState } from '../../src/game/utils.js';
import { buildCampaignTotalWarSandboxState } from '../../src/game/formations/campaignSandboxInitializer.js';
import { replenishFormationsApTick, replenishFormationsManpowerTick } from '../../src/game/formations/formationApRules.js';
import {
    FORMATION_STANCES,
    MAX_FORMATIONS_PER_FACTION_PER_TERRITORY,
    collectFormationStanceIntents,
    getFormationLiveStrength,
    getFormationStance,
    getFormationStanceModifiers,
    getFormationStrengthScale,
    mergeFormations,
    setFormationStance,
    splitFormation,
} from '../../src/game/formations/formationManagement.js';
import { getAttackerSpearheadWeight, resolveEnvironmentalModifiers, resolveTerritorySupplyCombatImpact } from '../../src/game/combat/frontlineSectors.js';
import { escalateHostilitiesToWar } from '../../src/game/diplomacySystem.js';
import { FORMATION_BRANCHES } from '../../src/game/formations/formationCatalog.js';
import {
    COMMAND_INTENT_TYPES,
    ENTITY_STATES,
    UNIT_ENTITY_TYPES,
    VEHICLE_ENTITY_TYPES,
    createWorldEntity,
    indexWorldEntities,
} from '../../src/game/totalWarSandboxSchema.js';
import { getTerritoryCatalog } from '../../src/game/territoryCatalog.js';
import { installMockTerritoryCatalog } from '../helpers/mockTerritoryCatalog.js';

function deepFreeze(obj) {
    if (!obj || typeof obj !== 'object') return obj;
    Object.freeze(obj);
    Object.values(obj).forEach((val) => {
        if (val && typeof val === 'object' && !Object.isFrozen(val)) {
            deepFreeze(val);
        }
    });
    return obj;
}

function createFormationTestState() {
    installMockTerritoryCatalog();
    const mockCatalog = getTerritoryCatalog();
    const state = createInitialGameState([
        { name: 'Player One', isHuman: true },
        { name: 'AI Two', isHuman: false },
    ]);
    state.campaignMap = {
        seed: mockCatalog.seed,
        riverEdgeKeys: [],
        railPairKeys: [],
    };
    state.territories.Alpha.owner = 'faction_1';
    state.territories.Bravo.owner = 'faction_2';
    state.totalWarSandbox = buildCampaignTotalWarSandboxState(state.territories, state.factions, {
        seed: mockCatalog.seed,
        campaignMap: state.campaignMap,
    });
    const engine = new RealtimeSimulationEngine();
    return { engine, state: engine.initializeState(state) };
}

test('兵团解除 10K 上限：同地合并可形成 20K+ 兵团并按比例缩放战力与维护费', () => {
    const { engine, state } = createFormationTestState();
    const makeInf = (id, count = 10000) => createWorldEntity({
        id,
        type: UNIT_ENTITY_TYPES.INFANTRY,
        factionId: 'faction_1',
        territoryId: 'Alpha',
        hp: 1050,
        maxHp: 1050,
        state: ENTITY_STATES.IDLE,
        metadata: {
            isFormation: true,
            formationBranch: FORMATION_BRANCHES.INFANTRY_DIVISION,
            representedCount: count,
            ap: 3,
            maxAp: 3,
            stance: FORMATION_STANCES.DEFEND,
        },
    });

    state.totalWarSandbox.entities.byId = {
        corps_a: makeInf('corps_a', 10000),
        corps_b: makeInf('corps_b', 10000),
    };
    state.totalWarSandbox.entities = indexWorldEntities(Object.values(state.totalWarSandbox.entities.byId));

    const upkeepBefore = calculateFactionEconomyBreakdown(state, 'faction_1').militaryUpkeep;
    const singleSpearhead = getAttackerSpearheadWeight(state.totalWarSandbox.entities.byId.corps_a);

    const mergeResult = mergeFormations(state, 'faction_1', { formationIds: ['corps_a', 'corps_b'] });
    assert.equal(mergeResult.ok, true);
    assert.equal(mergeResult.totalRepresentedCount, 20000);
    assert.equal(mergeResult.removedIds.length, 1);

    const merged = mergeResult.mergedFormation;
    assert.equal(merged.metadata.representedCount, 20000);
    assert.ok(getFormationStrengthScale(merged) > 1.7);
    assert.ok(getAttackerSpearheadWeight(merged) > singleSpearhead * 1.7);

    const upkeepAfter = calculateFactionEconomyBreakdown(state, 'faction_1').militaryUpkeep;
    assert.equal(upkeepAfter, upkeepBefore);

    // 玩家通过 submitPlayerOperations 也能正常拆分与切换姿态
    const splitRes = engine.submitPlayerOperations(state, 'faction_1', [{
        type: ACTION_TYPES.SPLIT_FORMATION,
        formation_id: merged.id,
        territory_id: 'Alpha',
        ratio: 0.5,
    }]);
    assert.equal(splitRes.playerOperationFeedback.accepted, 1);
    const alphaUnits = splitRes.totalWarSandbox.entities.byTerritoryId.Alpha
        .map((id) => splitRes.totalWarSandbox.entities.byId[id])
        .filter((e) => e.factionId === 'faction_1');
    assert.equal(alphaUnits.length, 2);

    // 低于 2000 兵力不可继续无限细分
    const tiny = makeInf('corps_tiny', 1500);
    state.totalWarSandbox.entities.byId.corps_tiny = tiny;
    state.totalWarSandbox.entities = indexWorldEntities(Object.values(state.totalWarSandbox.entities.byId));
    const tinySplit = splitFormation(state, 'faction_1', { formationId: 'corps_tiny' });
    assert.equal(tinySplit.ok, false);
});

test('兵团默认姿态为 defend，切换为 attack/counterattack 后在战时且冻结状态下能自治出击，和平期绝不宣战', () => {
    const { engine, state } = createFormationTestState();
    const corps = createWorldEntity({
        id: 'corps_alpha',
        type: UNIT_ENTITY_TYPES.INFANTRY,
        factionId: 'faction_1',
        territoryId: 'Alpha',
        hp: 1050,
        maxHp: 1050,
        state: ENTITY_STATES.IDLE,
        metadata: {
            isFormation: true,
            formationBranch: FORMATION_BRANCHES.INFANTRY_DIVISION,
            representedCount: 10000,
            ap: 3,
            maxAp: 3,
        },
    });
    const weakEnemy = createWorldEntity({
        id: 'corps_bravo',
        type: UNIT_ENTITY_TYPES.INFANTRY,
        factionId: 'faction_2',
        territoryId: 'Bravo',
        hp: 200,
        maxHp: 1050,
        state: ENTITY_STATES.IDLE,
        metadata: {
            isFormation: true,
            formationBranch: FORMATION_BRANCHES.INFANTRY_DIVISION,
            representedCount: 3000,
            ap: 3,
            maxAp: 3,
        },
    });
    state.totalWarSandbox.entities.byId = {
        corps_alpha: corps,
        corps_bravo: weakEnemy,
    };
    state.totalWarSandbox.entities = indexWorldEntities(Object.values(state.totalWarSandbox.entities.byId));

    // 默认姿态为防守，加成偏防御
    assert.equal(getFormationStance(state.totalWarSandbox.entities.byId.corps_alpha), FORMATION_STANCES.DEFEND);
    assert.ok(getFormationStanceModifiers('defend').defenseMult > getFormationStanceModifiers('attack').defenseMult);
    assert.ok(getFormationStanceModifiers('attack').attackMult > getFormationStanceModifiers('defend').attackMult);

    // 切换为进攻姿态，但在和平状态下不得越权发起袭击
    const stanceRes = setFormationStance(state, 'faction_1', {
        formationId: 'corps_alpha',
        stance: FORMATION_STANCES.ATTACK,
    });
    assert.equal(stanceRes.ok, true);
    assert.equal(collectFormationStanceIntents(state, 'faction_1').length, 0);

    // 进入交战状态并深冻结 state，验证 advanceSimulation 10s Tick 时自动生成突击任务且不抛错
    escalateHostilitiesToWar(state, 'faction_1', 'faction_2', { reason: 'test_war' });
    state.factions.faction_1.actionPoints = 5;
    const frozen = deepFreeze(structuredClone(state));
    const nextState = engine.advanceSimulation(frozen, 10000);
    const activeMissions = Object.values(nextState.totalWarSandbox.missions.byId || {}).filter(
        (m) => m.factionId === 'faction_1' && m.type === 'ASSAULT_TERRITORY' && m.targetTerritoryId === 'Bravo',
    );
    assert.equal(activeMissions.length, 1);
});

test('兵团拆分与合并严格保持活兵守恒、单地块驻军上限及 AI 批量重组限流', () => {
    const { state } = createFormationTestState();
    const damagedInf = createWorldEntity({
        id: 'corps_inf_dmg',
        type: UNIT_ENTITY_TYPES.INFANTRY,
        factionId: 'faction_1',
        territoryId: 'Alpha',
        hp: 350,
        maxHp: 1000,
        state: ENTITY_STATES.IDLE,
        metadata: {
            isFormation: true,
            formationBranch: FORMATION_BRANCHES.INFANTRY_DIVISION,
            representedCount: 10000,
            ap: 3,
            maxAp: 3,
        },
    });
    const fullArmor = createWorldEntity({
        id: 'corps_armor_full',
        type: VEHICLE_ENTITY_TYPES.TANK,
        factionId: 'faction_1',
        territoryId: 'Alpha',
        hp: 1800,
        maxHp: 1800,
        state: ENTITY_STATES.IDLE,
        metadata: {
            isFormation: true,
            formationBranch: FORMATION_BRANCHES.ARMORED_DIVISION,
            representedCount: 3200,
            ap: 3,
            maxAp: 3,
        },
    });
    const busyUnit = createWorldEntity({
        id: 'corps_busy',
        type: UNIT_ENTITY_TYPES.INFANTRY,
        factionId: 'faction_1',
        territoryId: 'Alpha',
        hp: 1000,
        maxHp: 1000,
        state: ENTITY_STATES.IDLE,
        missionId: 'mission_active_1',
        metadata: {
            isFormation: true,
            formationBranch: FORMATION_BRANCHES.INFANTRY_DIVISION,
            representedCount: 10000,
        },
    });
    state.totalWarSandbox.entities = indexWorldEntities([damagedInf, fullArmor, busyUnit]);

    // 1. 残损师按 0.35 比例拆分：母体与子团活兵之和严守守恒 (3500 ± 1)
    const beforeSplitLive = getFormationLiveStrength(damagedInf);
    const splitRes = splitFormation(state, 'faction_1', { formationId: 'corps_inf_dmg', ratio: 0.35 });
    assert.equal(splitRes.ok, true);
    const afterSplitLive = getFormationLiveStrength(splitRes.primaryFormation) + getFormationLiveStrength(splitRes.splitFormation);
    assert.ok(Math.abs(afterSplitLive - beforeSplitLive) <= 1, `expected live ${beforeSplitLive}, got ${afterSplitLive}`);
    assert.equal(splitRes.primaryFormation.hp + splitRes.splitFormation.hp, 350);
    assert.equal(
        splitRes.primaryFormation.metadata.representedCount + splitRes.splitFormation.metadata.representedCount,
        10000,
    );

    // 2. 混合残血步兵 + 满血装甲师合并：绝不虚增活兵，且禁止合并执行任务中的部队
    const busyMerge = mergeFormations(state, 'faction_1', { formationIds: ['corps_armor_full', 'corps_busy'] });
    assert.equal(busyMerge.ok, false);

    const mergeChildAndArmor = mergeFormations(state, 'faction_1', {
        formationIds: ['corps_armor_full', splitRes.splitFormation.id],
    });
    assert.equal(mergeChildAndArmor.ok, true);
    const expectedMergedLive = getFormationLiveStrength(fullArmor) + getFormationLiveStrength(splitRes.splitFormation);
    const actualMergedLive = getFormationLiveStrength(mergeChildAndArmor.mergedFormation);
    assert.ok(
        Math.abs(actualMergedLive - expectedMergedLive) <= 2,
        `heterogeneous merge drifted: expected ${expectedMergedLive}, got ${actualMergedLive}`,
    );

    // 3. 单地块编制数达到上限 MAX_FORMATIONS_PER_FACTION_PER_TERRITORY (8) 后阻止继续拆分
    const padded = [];
    for (let i = 0; i < MAX_FORMATIONS_PER_FACTION_PER_TERRITORY; i += 1) {
        padded.push(createWorldEntity({
            id: `pad_unit_${i}`,
            type: UNIT_ENTITY_TYPES.INFANTRY,
            factionId: 'faction_1',
            territoryId: 'Alpha',
            hp: 1000,
            maxHp: 1000,
            state: ENTITY_STATES.IDLE,
            metadata: {
                isFormation: true,
                formationBranch: FORMATION_BRANCHES.INFANTRY_DIVISION,
                representedCount: 10000,
            },
        }));
    }
    state.totalWarSandbox.entities = indexWorldEntities(padded);
    const blockedSplit = splitFormation(state, 'faction_1', { formationId: 'pad_unit_0', ratio: 0.5 });
    assert.equal(blockedSplit.ok, false);

    // 4. AI 单轮 submitAiCommandIntents 最多接受 3 次拆分/合并指令
    state.totalWarSandbox.entities = indexWorldEntities([
        createWorldEntity({
            id: 'ai_big_1',
            type: UNIT_ENTITY_TYPES.INFANTRY,
            factionId: 'faction_1',
            territoryId: 'Alpha',
            hp: 4000,
            maxHp: 4000,
            state: ENTITY_STATES.IDLE,
            metadata: { isFormation: true, formationBranch: FORMATION_BRANCHES.INFANTRY_DIVISION, representedCount: 40000 },
        }),
    ]);
    const aiBatch = submitAiCommandIntents(state, 'faction_1', [
        { type: COMMAND_INTENT_TYPES.SPLIT_FORMATION, formationId: 'ai_big_1', ratio: 0.5 },
        { type: COMMAND_INTENT_TYPES.SPLIT_FORMATION, formationId: 'ai_big_1', ratio: 0.5 },
        { type: COMMAND_INTENT_TYPES.SPLIT_FORMATION, formationId: 'ai_big_1', ratio: 0.5 },
        { type: COMMAND_INTENT_TYPES.SPLIT_FORMATION, formationId: 'ai_big_1', ratio: 0.5 },
    ]);
    assert.equal(aiBatch.accepted.length, 3);
    assert.equal(aiBatch.rejected.length, 1);
});

test('战役征兵受百分比与绝对上限、1万人保留底线约束，并支持满编就地整补与冻结状态队列完成', () => {
    const { engine, state } = createFormationTestState();
    state.territories.Alpha.is_capital = true;
    state.territories.Alpha.population = 3000000;
    state.territories.Alpha.satisfaction = 85;
    state.territories.Alpha.is_supplied = true;
    state.factions.faction_1.money = 5000;
    state.factions.faction_1.warExhaustion = 0;

    // 1. 300 万人口下 STANDARD 政策只应受上限约束征召 20,000（而非旧版 600,000），同步定居点人口与战争厌倦
    handleRecruit(state, 'faction_1', { territory_id: 'Alpha', policy: 'STANDARD' });
    const recruited = Object.values(state.totalWarSandbox.entities.byId).filter((e) => e.metadata?.source === 'recruit');
    assert.equal(recruited.length, 1);
    assert.equal(recruited[0].metadata.representedCount, 20000);
    assert.equal(recruited[0].metadata.ap, 2);
    assert.equal(state.territories.Alpha.population, 2980000);
    assert.equal(state.factions.faction_1.warExhaustion, 1.0);
    const sid = state.totalWarSandbox.settlements.byTerritoryId.Alpha;
    assert.equal(state.totalWarSandbox.settlements.byId[sid].population, 2980000);

    // 2. 人口仅剩 10,000 保底线时不能被抽空，且 AdmissionController 校验证书与民心门槛
    state.territories.Alpha.population = 10000;
    handleRecruit(state, 'faction_1', { territory_id: 'Alpha', policy: 'STANDARD' });
    assert.equal(state.territories.Alpha.population, 10000);

    state.territories.Alpha.satisfaction = 10;
    const lowSatAdmission = validateRealtimeAction(state, 'faction_1', {
        type: ACTION_TYPES.RECRUIT,
        territory_id: 'Alpha',
        policy: 'FORCED',
    });
    assert.equal(lowSatAdmission.ok, RECRUITMENT_POLICIES.FORCED.threshold <= 10);

    // 3. 当同地块已存在 8 个编组时，再征兵会并入规模最小的空闲步兵师而非无限加卡
    state.territories.Alpha.population = 2000000;
    state.territories.Alpha.satisfaction = 90;
    const fullGarrison = [];
    for (let i = 0; i < MAX_FORMATIONS_PER_FACTION_PER_TERRITORY; i += 1) {
        fullGarrison.push(createWorldEntity({
            id: `gar_${i}`,
            type: UNIT_ENTITY_TYPES.INFANTRY,
            factionId: 'faction_1',
            territoryId: 'Alpha',
            hp: 1000,
            maxHp: 1000,
            state: ENTITY_STATES.IDLE,
            metadata: {
                isFormation: true,
                formationBranch: FORMATION_BRANCHES.INFANTRY_DIVISION,
                representedCount: 10000 + i * 500,
            },
        }));
    }
    state.totalWarSandbox.entities = indexWorldEntities(fullGarrison);
    const liveBeforeReinforce = getFormationLiveStrength(state.totalWarSandbox.entities.byId.gar_0);
    handleRecruit(state, 'faction_1', { territory_id: 'Alpha', policy: 'PATRIOTIC' });
    const alphaUnitsAfter = (state.totalWarSandbox.entities.byTerritoryId.Alpha || [])
        .map((id) => state.totalWarSandbox.entities.byId[id])
        .filter((e) => e.factionId === 'faction_1');
    assert.equal(alphaUnitsAfter.length, MAX_FORMATIONS_PER_FACTION_PER_TERRITORY);
    assert.equal(getFormationLiveStrength(state.totalWarSandbox.entities.byId.gar_0), liveBeforeReinforce + 10000);

    // 4. 冻结态下的 RECRUIT Job 到期推进必须安全写入新兵团且不报冻结构造错
    state.factions.faction_1.actionPoints = 10;
    state.factions.faction_1.money = 5000;
    const queued = engine.submitPlayerOperations(state, 'faction_1', [{
        type: ACTION_TYPES.RECRUIT,
        territory_id: 'Alpha',
        policy: 'STANDARD',
    }]);
    const frozen = deepFreeze(queued);
    const completed = engine.advanceSimulation(frozen, 15000);
    const liveAfterJob = getFormationLiveStrength(completed.totalWarSandbox.entities.byId.gar_0);
    assert.ok(liveAfterJob >= liveBeforeReinforce + 10000);
});

test('庞大军团显著推高粮弹油消耗与超载军费赤字，引发 AP 停滞、满血饥饿减员与攻防战力暴跌', () => {
    const { state } = createFormationTestState();
    state.factions.faction_1.money = 400;

    // 1. 比较 1 万精锐师 vs 25 万超编集团军的现代资源消耗
    const smallUnit = createWorldEntity({
        id: 'army_small',
        type: UNIT_ENTITY_TYPES.INFANTRY,
        factionId: 'faction_1',
        territoryId: 'Alpha',
        hp: 1000,
        maxHp: 1000,
        state: ENTITY_STATES.IDLE,
        metadata: { isFormation: true, formationBranch: FORMATION_BRANCHES.INFANTRY_DIVISION, representedCount: 10000 },
    });
    state.totalWarSandbox.entities = indexWorldEntities([smallUnit]);
    const smallEcon = advanceEconomySimulation(state, { nowMs: 1000 });
    const alphaSid = state.totalWarSandbox.settlements.byTerritoryId.Alpha;
    const smallDemand = state.totalWarSandbox.economy.bySettlementId[alphaSid].demand;
    assert.ok(smallEcon);

    const monsterUnit = createWorldEntity({
        id: 'army_monster',
        type: UNIT_ENTITY_TYPES.INFANTRY,
        factionId: 'faction_1',
        territoryId: 'Alpha',
        hp: 25000,
        maxHp: 25000,
        state: ENTITY_STATES.IDLE,
        metadata: {
            isFormation: true,
            formationBranch: FORMATION_BRANCHES.INFANTRY_DIVISION,
            representedCount: 250000,
            ap: 0,
            maxAp: 3,
        },
    });
    state.totalWarSandbox.entities = indexWorldEntities([monsterUnit]);
    advanceEconomySimulation(state, { nowMs: 2000 });
    const monsterDemand = state.totalWarSandbox.economy.bySettlementId[alphaSid].demand;
    assert.ok(monsterDemand.food > smallDemand.food + 15);
    assert.ok(monsterDemand.bullet_ammunition > smallDemand.bullet_ammunition + 10);

    // 2. 经过一次经济结算 Tick：Alpha 严重超载并触发超载军费附加与国库赤字扣除
    state.simulationTimeMs = 12000;
    state.realtime.lastEconomyTickMs = 0;
    const moneyBefore = state.factions.faction_1.money;
    processEconomyTicks(state);

    assert.ok(state.territories.Alpha.supply_load_ratio > 1.2);
    assert.equal(state.territories.Alpha.has_supply_shortage, true);
    assert.ok(state.territories.Alpha.supply_shortage_severity > 0.3);

    const breakdown = calculateFactionEconomyBreakdown(state, 'faction_1');
    assert.ok(breakdown.supplyOverloadUpkeep > 0);
    assert.ok(breakdown.upkeepDeficit > 0);
    assert.equal(breakdown.netIncome, 0);
    assert.ok(state.factions.faction_1.money < moneyBefore, 'overload upkeep deficit must drain treasury');

    // 3. 满血滞留超载大军遭到 AP 恢复停滞与非战斗饥饿减员（不降至 5% 以下），后勤特质/科技可部分缓和
    const starvedApCount = replenishFormationsApTick(state);
    assert.ok(starvedApCount >= 1);
    assert.ok(state.totalWarSandbox.entities.byId.army_monster.metadata.ap < 0.8);

    const hpBeforeStarve = state.totalWarSandbox.entities.byId.army_monster.hp;
    replenishFormationsManpowerTick(state);
    const hpAfterStarve = state.totalWarSandbox.entities.byId.army_monster.hp;
    assert.ok(hpAfterStarve < hpBeforeStarve, 'even full-HP army must suffer non-combat starvation under supply shortage');
    assert.ok(hpAfterStarve >= Math.round(25000 * 0.05));

    // 4. 进攻方或防守方位于断补/超载地块时，resolveEnvironmentalModifiers 双向狠罚战力
    const impact = resolveTerritorySupplyCombatImpact(state.territories.Alpha);
    assert.ok(impact.combatMult < 0.7);
    assert.ok(impact.cohesionStressMult > 1.3);

    const envFromOverloadedSource = resolveEnvironmentalModifiers(
        state,
        { factionId: 'faction_1', sourceTerritoryIds: ['Alpha'] },
        state.territories.Bravo,
        [state.totalWarSandbox.entities.byId.army_monster],
    );
    assert.ok(envFromOverloadedSource.attackerSupplyMult < 0.7);
    assert.equal(envFromOverloadedSource.defenderSupplyMult, 1.0);
});
