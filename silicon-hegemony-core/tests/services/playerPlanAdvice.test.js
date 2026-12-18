import test from 'node:test';
import assert from 'node:assert/strict';
import { createPlayerPlanAdviceService } from '../../src/services/playerPlanAdvice.js';

const makeState = () => ({
    gameStatus: 'realtime_running', pixelSandboxEnabled: true, battlefieldSessionId: 'session-1',
    simulationTimeMs: 500, aiControls: { llmStrategyEnabled: true },
    factions: { blue: { id: 'blue', isHuman: true, money: 10 } },
});
const config = { apiKey: 'test-key', baseUrl: 'https://example.invalid/v1', model: 'test-model', timeoutMs: 1000 };

test('advice returns a candidate and does not mutate the game state or execute it', async () => {
    const state = makeState();
    const before = structuredClone(state);
    let observedPrompt;
    const service = createPlayerPlanAdviceService({ request: async (_config, prompt) => {
        observedPrompt = JSON.parse(prompt);
        return { decision: { optionId: 'continue', reasoningSummary: 'Hold position.' } };
    } });

    const result = await service({ state, factionId: 'blue', config, responseLanguage: 'en' });
    assert.equal(result.ok, true);
    assert.equal(result.option.id, 'continue');
    assert.equal(result.selection.optionId, 'continue');
    assert.equal(observedPrompt.PlanOptions[0].id, 'continue');
    assert.equal(observedPrompt.Rules.instruction, 'Choose one listed option. Return JSON only.');
    assert.deepEqual(state, before);
});

test('rejects disabled, non-human, and invalid model choices without execution', async () => {
    let calls = 0;
    const service = createPlayerPlanAdviceService({ request: async () => { calls += 1; return { decision: { optionId: 'not-an-option' } }; } });
    const state = makeState();
    assert.deepEqual(await service({ state: { ...state, aiControls: { llmStrategyEnabled: false } }, factionId: 'blue', config }), { ok: false, code: 'llm_disabled' });
    assert.deepEqual(await service({ state, factionId: 'missing', config }), { ok: false, code: 'unauthorized' });
    assert.deepEqual(await service({ state, factionId: 'blue', config }), { ok: false, code: 'invalid_option' });
    assert.equal(calls, 1);
});

test('maps timeout and caller abort to safe failures', async () => {
    const timeoutService = createPlayerPlanAdviceService({ request: async () => { const error = new Error('timeout'); error.code = 'UPSTREAM_TIMEOUT'; throw error; } });
    const timed = await timeoutService({ state: makeState(), factionId: 'blue', config });
    assert.deepEqual(timed, { ok: false, code: 'timeout' });

    const controller = new AbortController();
    const abortService = createPlayerPlanAdviceService({ request: async (_cfg, _prompt, { signal }) => new Promise((resolve, reject) => {
        signal.addEventListener('abort', () => reject(signal.reason), { once: true });
    }) });
    const pending = abortService({ state: makeState(), factionId: 'blue', config, signal: controller.signal });
    controller.abort(new Error('caller_cancelled'));
    assert.deepEqual(await pending, { ok: false, code: 'aborted' });
});
