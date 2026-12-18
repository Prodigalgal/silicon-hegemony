import assert from 'node:assert/strict';
import test from 'node:test';
import { RealtimeSimulationEngine } from '../../src/engine/RealtimeSimulationEngine.js';
import { CAMPAIGN_PHASES, getFactionCampaignPlan } from '../../src/game/battlefield/campaignPlannerAi.js';
import { ensureBattlefieldSimulation } from '../../src/game/battlefield/battlefieldRegistry.js';
import { assessFactionStrategicSituation, SANDBOX_POSTURES } from '../../src/game/battlefield/sandboxStrategicAi.js';
import {
    buildPixelSandboxAiBriefing,
    stepTacticalDoctrineCoordinator,
} from '../../src/game/battlefield/tacticalDoctrineCoordinator.js';
import { ACTION_TYPES } from '../../src/game/constants.js';
import { DIPLOMACY_STATES, escalateHostilitiesToWar, getDiplomaticRelation } from '../../src/game/diplomacySystem.js';
import { ERA_IDS } from '../../src/game/eraCatalog.js';
import { createLocalRuleCommandDecision } from '../../src/game/localCommandPlanner.js';
import { COMMAND_INTENT_TYPES, createWorldEntity, indexWorldEntities, VEHICLE_ENTITY_TYPES } from '../../src/game/totalWarSandboxSchema.js';
import { createInitialGameState } from '../../src/game/utils.js';
import { installMockTerritoryCatalog } from '../helpers/mockTerritoryCatalog.js';

const OWN = 'faction_1';
const OPPONENT = 'faction_2';

function setupCampaign({ enemyHuman = true } = {}) {
    const engine = new RealtimeSimulationEngine();
    const state = engine.initializeState(createInitialGameState([
        { name: 'Campaign AI', isHuman: false },
        { name: 'Rival', isHuman: enemyHuman },
    ], {
        startMode: 'PROCEDURAL_CAMPAIGN',
        mapSeed: 'AUDIT-02',
        regionCount: 44,
        frontierFounding: true,
        pixelSandbox: true,
        startingEra: ERA_IDS.MODERN,
    }));
    const sim = ensureBattlefieldSimulation(state);
    state.factions[OWN].money = 0;
    state.factions[OPPONENT].money = 0;
    assert.equal(escalateHostilitiesToWar(state, OWN, OPPONENT, { nowMs: 1000 }).ok, true);

    // 用固定兵力和侦察摘要重现战略条件，部队征集与下令仍由沙盘模拟器执行。
    const snapshot = sim.buildSummarySnapshot.bind(sim);
    function setForceStrength(own, opponent) {
        sim.buildSummarySnapshot = () => {
            const base = snapshot();
            return {
                ...base,
                factionTotals: {
                    [OWN]: { total: own, regulars: own, loose: own, rifleman: own },
                    [OPPONENT]: { total: opponent, regulars: opponent, loose: opponent, rifleman: opponent },
                },
                factionIntel: {
                    ...base.factionIntel,
                    visibleLooseForcesByFaction: {
                        [OWN]: { [OPPONENT]: { units: opponent, countsByRole: { rifleman: opponent } } },
                        [OPPONENT]: { [OWN]: { units: own, countsByRole: { rifleman: own } } },
                    },
                },
            };
        };
        state.battlefieldSummary = sim.buildSummarySnapshot();
    }
    function stepAt(timeSec) {
        sim.simTimeSec = timeSec;
        state.simulationTimeMs = timeSec * 1000;
        stepTacticalDoctrineCoordinator(sim, state);
        state.battlefieldSummary = sim.buildSummarySnapshot();
    }
    return { engine, state, sim, setForceStrength, stepAt };
}

function moveEnemyCorpsToCapital(state, sim) {
    const [x, y] = sim._collectFactionCityAnchors(state, OWN)[0];
    let enemy = [...sim.corpsById.values()].find((corps) => corps.factionId === OPPONENT);
    if (!enemy) {
        const result = sim.issueAssaultOrder(state, OPPONENT, x, y);
        assert.equal(result.ok, true, result.error);
        enemy = sim.corpsById.get(result.corpsId);
    }
    sim.x[enemy.captainIdx] = x;
    sim.y[enemy.captainIdx] = y;
    sim.summaryRevision += 1;
    state.battlefieldSummary = sim.buildSummarySnapshot();
    return [x, y];
}

test('沙盘进入休整后战役计划保持准备，玩家坐标操作不能直接组建军团', () => {
    const { engine, state, sim, setForceStrength, stepAt } = setupCampaign();
    setForceStrength(40, 160);
    assert.equal(assessFactionStrategicSituation(state, OWN).posture, SANDBOX_POSTURES.RECOVERY);

    stepAt(3);
    assert.equal(getFactionCampaignPlan(sim, OWN).phase, CAMPAIGN_PHASES.PREPARE);
    assert.equal(sim.corpsById.size, 0);
    assert.equal(buildPixelSandboxAiBriefing(state, OWN).tacticalIntelligence.campaignPhaseHint, '战备集结');

    state.factions[OWN].isHuman = true;
    const [x, y] = sim._collectFactionCityAnchors(state, OWN)[0];
    const next = engine.submitPlayerOperations(state, OWN, [{
        type: ACTION_TYPES.SANDBOX_ASSAULT_SECTOR,
        target_plane_x: x + 0.05,
        target_plane_y: y + 0.03,
    }]);
    assert.equal(next.playerOperationFeedback.accepted, 0);
    assert.equal(sim.corpsById.size, 0);
    assert.ok(sim.issueAssaultOrder(state, OWN, x + 0.05, y + 0.03).ok);
    assert.equal(sim.corpsById.size, 1);
});

test('休整的沙盘 AI 仍会在敌军逼近主城时调兵截击', () => {
    const { state, sim, setForceStrength, stepAt } = setupCampaign();
    setForceStrength(40, 160);
    stepAt(3);
    assert.equal(getFactionCampaignPlan(sim, OWN).phase, CAMPAIGN_PHASES.PREPARE);
    const [x, y] = moveEnemyCorpsToCapital(state, sim);
    assert.equal(assessFactionStrategicSituation(state, OWN).posture, SANDBOX_POSTURES.HOMELAND_DEFENSE);

    stepAt(4.5);
    const counter = [...sim.corpsById.values()].find((corps) => corps.factionId === OWN);
    assert.equal(counter?.orderType, 'assault');
    assert.ok(Math.hypot(counter.targetX - x, counter.targetY - y) < 0.025);
    assert.equal(getFactionCampaignPlan(sim, OWN).phase, CAMPAIGN_PHASES.PREPARE);
});

test('本地回退不自行远征，实际战役阶段授权后才组织进攻', () => {
    const { state, sim, setForceStrength, stepAt } = setupCampaign();
    setForceStrength(120, 20);
    const sit = assessFactionStrategicSituation(state, OWN);
    assert.equal(sit.posture, SANDBOX_POSTURES.WAR_OFFENSE);
    assert.ok(sit.recommendedDirectives.some(d => d.type === 'AUTONOMY_GOAL' && d.kind === 'assault_region'));
    const fallback = createLocalRuleCommandDecision(OWN, state);
    assert.ok(!fallback.commandIntents.some(intent => intent.kind === 'assault_region'));

    stepAt(3);
    const plan = getFactionCampaignPlan(sim, OWN);
    assert.ok([CAMPAIGN_PHASES.FEINT_AND_PIN, CAMPAIGN_PHASES.MAIN_STRIKE].includes(plan.phase));
    const chosen = plan.phase === CAMPAIGN_PHASES.FEINT_AND_PIN ? plan.feintTarget : plan.primaryTarget;
    const corps = [...sim.corpsById.values()].find((entry) => entry.factionId === OWN);
    assert.equal(corps?.orderType, 'assault');
    assert.ok(Math.hypot(corps.targetX - chosen.pos[0], corps.targetY - chosen.pos[1]) < 0.025);

    stepAt(4.5);
    const assaults = [...sim.corpsById.values()].filter((entry) => entry.factionId === OWN && entry.orderType === 'assault');
    assert.equal(assaults.length, 1, '同一阶段不可重复派兵或提前启动主攻');
});

test('自主停火改变外交状态后，同一轮停止战役计划', () => {
    const { state, sim, setForceStrength, stepAt } = setupCampaign({ enemyHuman: false });
    setForceStrength(10, 160);
    stepAt(3);
    assert.equal(getFactionCampaignPlan(sim, OWN).phase, CAMPAIGN_PHASES.PREPARE);
    moveEnemyCorpsToCapital(state, sim);

    stepAt(40);
    assert.equal(getDiplomaticRelation(state, OWN, OPPONENT).state, DIPLOMACY_STATES.CEASEFIRE);
    assert.equal(getFactionCampaignPlan(sim, OWN).phase, CAMPAIGN_PHASES.IDLE);
    assert.ok(![...sim.corpsById.values()].some((corps) => corps.factionId === OWN && corps.orderType === 'assault'));
});

test('沙盘摘要尚未生成时，本地回退等待沙盘态势', () => {
    installMockTerritoryCatalog();
    const engine = new RealtimeSimulationEngine();
    const state = engine.initializeState(createInitialGameState([
        { name: 'Campaign AI', isHuman: false },
        { name: 'Rival', isHuman: true },
    ]));
    state.territories.Alpha.owner = OWN;
    state.territories.Bravo.owner = OPPONENT;
    state.totalWarSandbox.entities = indexWorldEntities([createWorldEntity({
        id: 'tank_alpha',
        type: VEHICLE_ENTITY_TYPES.TANK,
        factionId: OWN,
        territoryId: 'Alpha',
    })]);
    assert.equal(createLocalRuleCommandDecision(OWN, state).commandIntents[0]?.type, COMMAND_INTENT_TYPES.ASSAULT);

    state.pixelSandboxEnabled = true;
    state.battlefieldSummary = null;
    assert.deepEqual(createLocalRuleCommandDecision(OWN, state).commandIntents, []);
});
