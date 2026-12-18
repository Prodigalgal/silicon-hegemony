import test from 'node:test';
import assert from 'node:assert/strict';
import { buildAiBoardContext } from '@silicon-hegemony/core/ai/context';
import { testAIConnection } from '@silicon-hegemony/core/ai/endpoint';
import { AIServiceController, createAiServiceController } from '@silicon-hegemony/core/ai/runtime';
import { createLocalRuleCommandDecision } from '@silicon-hegemony/core/ai/strategy';
import { evaluateInfantryCombatUtility } from '@silicon-hegemony/core/ai/tactics';
import * as oldRuntime from '../../src/services/AIServiceController.js';
import * as oldPlanner from '../../src/game/localCommandPlanner.js';
import * as oldMicro from '../../src/game/battlefield/unitMicroAi.js';
import * as oldContext from '../../src/game/aiBoardContext.js';
import * as oldEndpoint from '../../src/services/llmService.js';

test('AI entry points and previous import paths resolve to the same implementations', () => {
    assert.equal(AIServiceController, oldRuntime.AIServiceController);
    assert.equal(createLocalRuleCommandDecision, oldPlanner.createLocalRuleCommandDecision);
    assert.equal(evaluateInfantryCombatUtility, oldMicro.evaluateInfantryCombatUtility);
    assert.equal(buildAiBoardContext, oldContext.buildAiBoardContext);
    assert.equal(testAIConnection, oldEndpoint.testAIConnection);
});

test('AI controller instances keep configuration, endpoint runner and online authority independent', () => {
    const runner = () => {
        throw new Error('No network is needed to test controller configuration');
    };
    const first = createAiServiceController({ decisionRunner: runner, getActionBridge: () => ({
        isMyAiResponsibility: id => id === 'a',
    }) });
    const second = createAiServiceController({ getActionBridge: () => null });
    const storedConfig = { model: 'local-example' };
    first.setAiConfigurations({ a: storedConfig });
    const game = {
        gameStatus: 'realtime_running',
        factions: { a: { id: 'a' }, b: { id: 'b', parentFactionId: 'a' } },
    };
    const root = { game: { game }, room: { isOnline: true, isHost: false } };

    assert.equal(first.canApplyFactionDecision(root, 'a'), true);
    assert.equal(first.canApplyFactionDecision(root, 'b'), false);
    assert.equal(second.canApplyFactionDecision(root, 'a'), false);
    assert.deepEqual(first.resolveFactionAiConfig('b', game), { ...storedConfig, _inheritedFrom: 'a' });
    assert.equal(second.resolveFactionAiConfig('b', game), null);
    first.setDecisionRunner(() => null);
    first.setDecisionRunner();
    assert.equal(first.decisionRunner, runner);
    first.resetSession();
    assert.notEqual(first.sessionEpoch, second.sessionEpoch);
});
