import assert from 'node:assert/strict';
import test from 'node:test';
import { RealtimeSimulationEngine } from '../../src/engine/RealtimeSimulationEngine.js';
import { ACTION_TYPES } from '../../src/game/constants.js';
import { escalateHostilitiesToWar } from '../../src/game/diplomacySystem.js';
import { RESOURCE_TYPES } from '../../src/game/economyResourceCatalog.js';
import { createLocalRuleCommandDecision } from '../../src/game/localCommandPlanner.js';
import {
    COMMAND_INTENT_TYPES,
    MISSION_TYPES,
    VEHICLE_ENTITY_TYPES,
    createWorldEntity,
    indexWorldEntities,
} from '../../src/game/totalWarSandboxSchema.js';
import { createInitialGameState } from '../../src/game/utils.js';
import { createFallbackDecision } from '../../src/services/aiFallbackDecision.js';
import { installMockTerritoryCatalog } from '../helpers/mockTerritoryCatalog.js';

const FACTION_ID = 'faction_2';
const ENEMY_ID = 'faction_1';

function createDecisionState(options) {
    const engine = new RealtimeSimulationEngine();
    const state = engine.initializeState(createInitialGameState([
        { name: 'One', isHuman: true },
        { name: 'Two', isHuman: false },
    ], options));
    return { engine, state };
}

function getDecisionRecord(state) {
    return state.aiDecisionRecords[state.aiStates[FACTION_ID].lastDecisionRecordId];
}

test('本地补给被拒后保留普通记忆，重试获准后才写入规划承诺', () => {
    installMockTerritoryCatalog();
    const { engine, state } = createDecisionState();
    const sandbox = state.totalWarSandbox;
    const settlement = (id) => sandbox.settlements.byId[sandbox.settlements.byTerritoryId[id]];
    for (const id of ['Alpha', 'Bravo']) {
        state.territories[id].owner = FACTION_ID;
        settlement(id).factionId = FACTION_ID;
        settlement(id).storage[RESOURCE_TYPES.FUEL] = 0;
    }
    settlement('Alpha').storage[RESOURCE_TYPES.FUEL] = 20;
    settlement('Bravo').resourceShortages = { [RESOURCE_TYPES.FUEL]: { severity: 0.75 } };
    sandbox.entities = indexWorldEntities([createWorldEntity({
        id: 'alpha_truck', type: VEHICLE_ENTITY_TYPES.SUPPLY_TRUCK, factionId: FACTION_ID, territoryId: 'Alpha',
    })]);
    state.aiMemories[FACTION_ID].notes = ['记住当前前线缺燃料。'];

    const decision = createFallbackDecision(FACTION_ID, state, '本地规则补给回归。');
    assert.equal(decision.commandIntents[0].type, COMMAND_INTENT_TYPES.SUPPLY);
    const meta = { source: 'fallback' };
    state.factions[FACTION_ID].actionPoints = 0;
    const rejected = engine.submitAiDecision(state, FACTION_ID, decision, meta);
    const rejectedMemory = rejected.aiMemories[FACTION_ID];
    assert.equal(rejectedMemory.localPlannerCommitment, undefined);
    assert.equal(rejectedMemory.localPlannerUtilityScore, undefined);
    assert.equal(rejectedMemory.shortTermObjective, decision.memoryPatch.shortTermObjective);
    assert.deepEqual(rejectedMemory.notes, ['记住当前前线缺燃料。']);
    assert.match(getDecisionRecord(rejected).rejected[0].reason, /行动点不足/);

    rejected.factions[FACTION_ID].actionPoints = 1;
    const accepted = engine.submitAiDecision(rejected, FACTION_ID, decision, meta);
    assert.equal(getDecisionRecord(accepted).commandIntents[0].status, 'accepted');
    assert.equal(accepted.aiMemories[FACTION_ID].localPlannerCommitment, 'supply');
    assert.equal(accepted.aiMemories[FACTION_ID].localPlannerUtilityScore, decision.commandIntents[0].utilityScore);
});

test('第二路出击、学说提案和研发获准时，主进攻被拒仍保留原承诺', () => {
    installMockTerritoryCatalog({ adjacencyById: { Alpha: ['Bravo'], Bravo: ['Alpha'], Charlie: ['Delta'], Delta: ['Charlie'] } });
    const { engine, state } = createDecisionState();
    state.factions[FACTION_ID].actionPoints = 4;
    state.factions[FACTION_ID].doctrine = null;
    for (const id of ['Alpha', 'Charlie']) state.territories[id].owner = FACTION_ID;
    for (const id of ['Bravo', 'Delta']) state.territories[id].owner = ENEMY_ID;
    const tanks = ['Alpha', 'Charlie'].map((territoryId) => createWorldEntity({
        id: `tank_${territoryId}`, type: VEHICLE_ENTITY_TYPES.TANK, factionId: FACTION_ID, territoryId,
    }));
    state.totalWarSandbox.entities = indexWorldEntities(tanks);
    const previousCommitment = { localPlannerCommitment: 'build', localPlannerUtilityScore: 0.31 };
    Object.assign(state.aiMemories[FACTION_ID], previousCommitment);
    escalateHostilitiesToWar(state, FACTION_ID, ENEMY_ID, { nowMs: 0 });

    const decision = createLocalRuleCommandDecision(FACTION_ID, state, { enableStrategicProposals: true });
    assert.equal(decision.commandIntents.length, 2);
    const [primary, secondary] = decision.commandIntents;
    assert.equal(primary.type, COMMAND_INTENT_TYPES.ASSAULT);
    assert.equal(secondary.type, COMMAND_INTENT_TYPES.ASSAULT);
    state.totalWarSandbox.entities = indexWorldEntities(tanks.filter((tank) => tank.territoryId === secondary.sourceTerritories[0]));

    const submitted = engine.submitAiDecision(state, FACTION_ID, decision);
    const record = getDecisionRecord(submitted);
    assert.ok(record.commandIntents.some((intent) => intent.status === 'accepted' && intent.intentId === secondary.intentId));
    assert.ok(record.rejected.some((item) => item.proposalId === primary.intentId && item.reason.includes('assignable entities')));
    assert.ok(record.accepted.some((item) => item.operationType === ACTION_TYPES.CHOOSE_DOCTRINE));
    assert.equal(submitted.factions[FACTION_ID].technology.researching?.technologyId, decision.researchSelection);
    assert.equal(submitted.aiMemories[FACTION_ID].localPlannerCommitment, previousCommitment.localPlannerCommitment);
    assert.equal(submitted.aiMemories[FACTION_ID].localPlannerUtilityScore, previousCommitment.localPlannerUtilityScore);
});

test('首选进攻转换为微地块指令后仍由同一意图的受理结果写入承诺', () => {
    const { engine, state } = createDecisionState({
        startMode: 'PROCEDURAL_CAMPAIGN',
        mapSeed: 'route-a-partition-01',
        archetype: 'continental',
        regionCount: 36,
        pixelSandbox: false,
    });
    const decision = createLocalRuleCommandDecision(FACTION_ID, state);
    const primary = decision.commandIntents[0];
    assert.equal(primary.type, COMMAND_INTENT_TYPES.FRONTLINE_ADVANCE);

    const submitted = engine.submitAiDecision(state, FACTION_ID, decision);
    assert.ok(getDecisionRecord(submitted).commandIntents.some((intent) => intent.status === 'accepted' && intent.intentId === primary.intentId));
    assert.ok(Object.values(submitted.totalWarSandbox.missions.byId).some((mission) => mission.type === MISSION_TYPES.FRONTLINE_ADVANCE));
    assert.equal(submitted.aiMemories[FACTION_ID].localPlannerCommitment, 'assault');
    assert.equal(submitted.aiMemories[FACTION_ID].localPlannerUtilityScore, primary.utilityScore);
});

test('非本地决策的对象和文本记忆补丁兼容已有本地承诺', () => {
    installMockTerritoryCatalog();
    const { engine, state } = createDecisionState();
    state.aiMemories[FACTION_ID].localPlannerCommitment = 'build';
    const meta = { source: 'llm' };
    const patched = engine.submitAiDecision(state, FACTION_ID, {
        memory_patch: { shortTermObjective: '守好边境。', longTermGoal: '维持和平。', notes: ['观察前线。'] },
    }, meta);
    const submitted = engine.submitAiDecision(patched, FACTION_ID, { memoryPatch: '等待谈判结果。' }, meta);
    const memory = submitted.aiMemories[FACTION_ID];
    assert.equal(memory.localPlannerCommitment, 'build');
    assert.equal(memory.shortTermObjective, '守好边境。');
    assert.equal(memory.longTermGoal, '维持和平。');
    assert.ok(memory.notes.includes('观察前线。'));
    assert.ok(memory.notes.includes('等待谈判结果。'));
});
