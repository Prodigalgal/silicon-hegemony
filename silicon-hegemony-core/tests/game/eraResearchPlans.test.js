import assert from 'node:assert/strict';
import test from 'node:test';
import { RealtimeSimulationEngine } from '../../src/engine/RealtimeSimulationEngine.js';
import { ACTION_TYPES } from '../../src/game/constants.js';
import { getEraDefinition, getEraStrategicPlans, MAX_ERA_INDEX } from '../../src/game/eraCatalog.js';
import {
    ERA_ADVANCE_PLAN_COUNT,
    ERA_AHEAD_RESEARCH_EFFICIENCY,
    ERA_RESEARCH_BRANCHES,
} from '../../src/game/eraResearchCatalog.js';
import {
    createInitialFactionEraState,
    ensureFactionEraPlans,
    evaluateFactionEraMilestones,
    selectFactionEraPlan,
    stepAutonomousEraProgression,
} from '../../src/game/eraProgressionSystem.js';
import { createInitialGameState } from '../../src/game/utils.js';
import { installMockTerritoryCatalog } from '../helpers/mockTerritoryCatalog.js';

const FACTION = 'faction_1';

function createResearchState() {
    const faction = {
        id: FACTION,
        name: '科研联盟',
        era: createInitialFactionEraState(0),
        money: 120_000,
        totalPopulation: 3_000_000,
    };
    return {
        factions: { [FACTION]: faction },
        territories: {
            hub: {
                owner: FACTION,
                is_capital: true,
                factories: 12,
                civilian_factories: 12,
                airbases: 4,
                supply_depots: 10,
            },
        },
        realtime: { lastEraCheckAtMs: 0 },
        simulationTimeMs: 0,
        worldEvents: [],
    };
}

function tickResearch(state, seconds = 1) {
    state.simulationTimeMs += seconds * 1000;
    return stepAutonomousEraProgression(state, null, { force: true });
}

test('每个可晋升时代的三条独立路线都能从共通基础达到晋升门槛', () => {
    const allIds = new Set();
    for (let era = 0; era < MAX_ERA_INDEX; era += 1) {
        const plans = getEraStrategicPlans(era);
        assert.equal(getEraDefinition(era).nextRequirements.minCompletedPlans, ERA_ADVANCE_PLAN_COUNT);
        for (const plan of plans) {
            assert.ok(!allIds.has(plan.id) && plan.cost > 0 && Object.keys(plan.bonus).length > 0, plan.id);
            allIds.add(plan.id);
        }
        for (const branch of Object.keys(ERA_RESEARCH_BRANCHES).filter((id) => id !== 'foundation')) {
            const complete = new Set();
            for (const plan of plans.filter((entry) => entry.branch === 'foundation' || entry.branch === branch)) {
                assert.ok(plan.prerequisites.every((id) => complete.has(id)), plan.id);
                complete.add(plan.id);
            }
            assert.ok(complete.size >= ERA_ADVANCE_PLAN_COUNT, `时代 ${era} · ${branch} 可用计划 ${complete.size}`);
        }
    }
    assert.ok(ERA_ADVANCE_PLAN_COUNT >= 40, '科研树扩充后晋升门槛应显著提高');
});

test('超前研究同一秒只推进 55% 且拒绝跨两代和未满足前置的研究', () => {
    const state = createResearchState();
    const basic = getEraStrategicPlans(0)[0];
    const ahead = getEraStrategicPlans(1)[0];
    const locked = getEraStrategicPlans(1).find((plan) => plan.branch === 'defense');
    assert.equal(selectFactionEraPlan(state, FACTION, locked.id).ok, false);
    assert.equal(selectFactionEraPlan(state, FACTION, getEraStrategicPlans(2)[0].id).ok, false);
    tickResearch(state);
    const currentProgress = state.factions[FACTION].era.plans.progressById[basic.id];
    assert.ok(currentProgress > 0);
    assert.equal(selectFactionEraPlan(state, FACTION, ahead.id).efficiency, ERA_AHEAD_RESEARCH_EFFICIENCY);
    tickResearch(state);
    const faction = state.factions[FACTION];
    assert.ok(Math.abs(faction.era.plans.progressById[ahead.id] - currentProgress * ERA_AHEAD_RESEARCH_EFFICIENCY) < 1e-8);
    assert.equal(faction.era.plans.progressById[basic.id], currentProgress);
    assert.equal(evaluateFactionEraMilestones(state, null, FACTION).milestones.plans.cur, 0);
});

test('旧存档保留已完成和部分进度，预研在所属时代计数并仅结算一次', () => {
    const state = createResearchState();
    const faction = state.factions[FACTION];
    const current = getEraStrategicPlans(0);
    const future = getEraStrategicPlans(1);
    const ahead = future.find((plan) => plan.bonus.treasuryBonus);
    faction.era.plans = {
        eraIndex: 0,
        completedIds: [current[0].id, current[0].id, 'invalid-plan'],
        progressById: { [current[1].id]: 52 },
        activePlanId: current[1].id,
    };
    const migrated = ensureFactionEraPlans(faction);
    assert.deepEqual(migrated.completedIds, [current[0].id]);
    assert.equal(migrated.progressById[current[0].id], current[0].cost);
    assert.equal(migrated.progressById[current[1].id], 52);
    assert.equal(selectFactionEraPlan(state, FACTION, ahead.id).ok, true);
    faction.era.plans.progressById[ahead.id] = ahead.cost - 1;
    const money = faction.money;
    tickResearch(state);
    assert.equal(faction.money, money);
    assert.ok(faction.era.plans.completedIds.includes(ahead.id));

    for (const plan of current.slice(0, ERA_ADVANCE_PLAN_COUNT - 1)) {
        faction.era.plans.progressById[plan.id] = plan.cost;
        faction.era.plans.completedIds.push(plan.id);
    }
    state.simulationTimeMs = 730_000;
    assert.equal(evaluateFactionEraMilestones(state, null, FACTION).milestones.plans.cur, ERA_ADVANCE_PLAN_COUNT - 1);
    assert.equal(evaluateFactionEraMilestones(state, null, FACTION).readyToAdvance, false);
    assert.equal(selectFactionEraPlan(state, FACTION, current[ERA_ADVANCE_PLAN_COUNT - 1].id).ok, true);
    faction.era.plans.progressById[current[ERA_ADVANCE_PLAN_COUNT - 1].id] = current[ERA_ADVANCE_PLAN_COUNT - 1].cost - 1;
    const saved = JSON.parse(JSON.stringify(state));
    assert.equal(tickResearch(saved)[0]?.nextIndex, 1);
    const advanced = saved.factions[FACTION];
    assert.ok(advanced.era.plans.completedIds.includes(ahead.id));
    assert.equal(advanced.money, money + ahead.bonus.treasuryBonus + (current[ERA_ADVANCE_PLAN_COUNT - 1].bonus.treasuryBonus ?? 0));
    assert.equal(evaluateFactionEraMilestones(saved, null, FACTION).milestones.plans.cur, 1);
    assert.equal(selectFactionEraPlan(saved, FACTION, ahead.id).ok, false);
    tickResearch(saved);
    assert.equal(advanced.money, money + ahead.bonus.treasuryBonus + (current[ERA_ADVANCE_PLAN_COUNT - 1].bonus.treasuryBonus ?? 0));
});

test('真实研究推进贯穿四次时代晋升，硅基可以继续研究终局策略', () => {
    const state = createResearchState();
    const advanced = [];
    for (let steps = 0; steps < 2600 && state.factions[FACTION].era.index < MAX_ERA_INDEX; steps += 1) {
        const previousEra = state.factions[FACTION].era.index;
        const result = tickResearch(state, 20);
        for (const advancement of result) {
            assert.equal(advancement.nextIndex, previousEra + 1);
            advanced.push(advancement.nextIndex);
        }
    }
    assert.deepEqual(advanced, [1, 2, 3, 4]);
    assert.ok(state.simulationTimeMs <= 40_000_000);
    const last = state.factions[FACTION];
    const firstSilicon = getEraStrategicPlans(4)[0];
    assert.equal(last.era.plans.activePlanId, firstSilicon.id);
    tickResearch(state, 30);
    tickResearch(state, 30);
    assert.ok(last.era.plans.completedIds.includes(firstSilicon.id));
    assert.equal(evaluateFactionEraMilestones(state, null, FACTION).readyToAdvance, false);
});

test('现代可以预研硅基项目，进入终局才享受奖励', () => {
    const state = createResearchState();
    const faction = state.factions[FACTION];
    faction.era = createInitialFactionEraState(3);
    const silicon = getEraStrategicPlans(4)[0];
    assert.equal(selectFactionEraPlan(state, FACTION, silicon.id).efficiency, ERA_AHEAD_RESEARCH_EFFICIENCY);
    faction.era.plans.progressById[silicon.id] = silicon.cost - 1;
    tickResearch(state);
    assert.ok(faction.era.plans.completedIds.includes(silicon.id));
    assert.equal(faction.eraPlanSpeedBonus, undefined);
    for (const plan of getEraStrategicPlans(3).slice(0, ERA_ADVANCE_PLAN_COUNT)) {
        faction.era.plans.progressById[plan.id] = plan.cost;
        faction.era.plans.completedIds.push(plan.id);
    }
    state.simulationTimeMs = 1500_000;
    assert.equal(tickResearch(state)[0]?.nextIndex, 4);
    assert.ok(faction.era.plans.completedIds.includes(silicon.id));
    assert.equal(faction.eraPlanSpeedBonus, silicon.bonus.researchSpeed);
});

test('无动态战场也可通过玩家命令选择下一时代策略', () => {
    installMockTerritoryCatalog();
    const engine = new RealtimeSimulationEngine();
    const state = engine.initializeState(createInitialGameState([
        { name: '玩家', isHuman: true },
        { name: '对手', isHuman: false },
    ], { startingEra: 'primitive' }));
    state.factions[FACTION].era = createInitialFactionEraState(0);
    const next = getEraStrategicPlans(1)[0];
    const updated = engine.submitPlayerOperations(state, FACTION, [{
        type: ACTION_TYPES.SANDBOX_SELECT_ERA_PLAN,
        planId: next.id,
    }]);
    assert.equal(updated.playerOperationFeedback.accepted, 1);
    assert.equal(updated.factions[FACTION].era.plans.activePlanId, next.id);
});
