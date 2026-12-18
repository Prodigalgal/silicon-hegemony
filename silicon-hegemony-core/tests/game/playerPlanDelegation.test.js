import assert from 'node:assert/strict';
import test from 'node:test';
import { RealtimeSimulationEngine } from '../../src/engine/RealtimeSimulationEngine.js';
import { disposeBattlefieldSimulation } from '../../src/game/battlefield/battlefieldRegistry.js';
import { buildProceduralCampaignGameState } from '../../src/game/campaignMap/campaignGameInitializer.js';
import { ACTION_TYPES } from '../../src/game/constants.js';
import { buildFactionPlanOptions, issueFactionPlanSelection } from '../../src/game/factionPlanOptions.js';
import { buildSavePayload } from '../../src/services/saveGameStorage.js';
import gameReducer, { gameLoadedFromSave } from '../../src/store/gameSlice.js';

test('玩家指令入口复核端点授权，撤销与重新授权会作废先前方案', (t) => {
    const engine = new RealtimeSimulationEngine();
    const factionId = 'faction_1';
    let state = engine.initializeState(buildProceduralCampaignGameState([
        { name: 'Blue', isHuman: true }, { name: 'Red', isHuman: false },
    ], {
        pixelSandbox: true, startingEra: 'modern', frontierFounding: false,
        regionCount: 48, mapSeed: 'PLAYER-STAFF-GRANT',
    }));
    const sessionId = state.battlefieldSessionId;
    t.after(() => disposeBattlefieldSimulation(sessionId));

    const selectResearch = () => {
        const options = buildFactionPlanOptions(state, factionId);
        const option = options.find(({ scope }) => scope === 'research');
        assert.ok(option);
        return issueFactionPlanSelection(state, factionId, options, { optionId: option.id });
    };
    const configureScopes = (endpointPlanScopes) => {
        state = engine.submitPlayerOperations(state, factionId, [{
            type: ACTION_TYPES.CONFIGURE_THEATER_STAFF, endpointPlanScopes,
        }]);
        assert.equal(state.playerOperationFeedback.accepted, 1);
    };
    const apply = (source, selection, endpoint = true) => engine.submitPlayerOperations(source, factionId, [{
        type: ACTION_TYPES.APPLY_FACTION_PLAN, selection, endpoint,
    }]);
    const staff = () => state.theaterStaffByFactionId[factionId];

    const ungranted = selectResearch();
    const declined = apply(state, ungranted);
    assert.equal(declined.playerOperationFeedback.accepted, 0);
    assert.match(declined.playerOperationFeedback.rejectedReasons[0], /授权/);
    assert.ok(!declined.factions[factionId].technology.researching);

    configureScopes(['research', 'research', 'unsupported']);
    assert.deepEqual(staff().endpointPlanScopes, ['research']);
    const previous = selectResearch();
    configureScopes(undefined);
    assert.deepEqual(staff().endpointPlanScopes, ['research']);
    assert.equal(staff().endpointGrantRevision, previous.endpointGrantRevision);
    configureScopes([]);
    configureScopes(['research']);
    assert.equal(staff().endpointGrantRevision, previous.endpointGrantRevision + 2);
    assert.match(apply(state, previous).playerOperationFeedback.rejectedReasons[0], /授权/);

    const latest = selectResearch();
    const expired = apply({ ...state, simulationTimeMs: latest.expiresAtMs + 1 }, latest);
    assert.match(expired.playerOperationFeedback.rejectedReasons[0], /过期/);
    const disabled = apply({ ...state, aiControls: { ...state.aiControls, llmStrategyEnabled: false } }, latest);
    assert.match(disabled.playerOperationFeedback.rejectedReasons[0], /已关闭/);
    assert.equal(apply(disabled, latest, false).playerOperationFeedback.accepted, 1);

    const accepted = apply(state, latest);
    assert.equal(accepted.playerOperationFeedback.accepted, 1);
    assert.ok(accepted.factions[factionId].technology.researching);
    const replayed = apply(accepted, latest);
    assert.equal(replayed.playerOperationFeedback.accepted, 0);
    const initialResearch = accepted.factions[factionId].technology.researching;
    const currentResearch = replayed.factions[factionId].technology.researching;
    assert.equal(currentResearch.technologyId, initialResearch.technologyId);
    assert.equal(currentResearch.startedAtMs, initialResearch.startedAtMs);
    assert.equal(currentResearch.progress, initialResearch.progress);

    const payload = JSON.parse(JSON.stringify(buildSavePayload({ state: { game: { game: state } } })));
    const loaded = gameReducer(undefined, gameLoadedFromSave(payload)).game;
    t.after(() => disposeBattlefieldSimulation(loaded.battlefieldSessionId));
    assert.notEqual(loaded.battlefieldSessionId, sessionId);
    assert.deepEqual(loaded.theaterStaffByFactionId[factionId].endpointPlanScopes, ['research']);
    assert.match(apply(loaded, latest).playerOperationFeedback.rejectedReasons[0], /过期/);
    state = loaded;
    assert.equal(apply(loaded, selectResearch()).playerOperationFeedback.accepted, 1);
});
