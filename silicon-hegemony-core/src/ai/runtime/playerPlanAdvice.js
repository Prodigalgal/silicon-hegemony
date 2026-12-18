import { isLlmStrategyEnabled } from '../policy/aiControlSwitches.js';
import { buildFactionPlanOptions, issueFactionPlanSelection } from '../strategy/factionPlanOptions.js';
import { generatePromptForFaction } from '../context/promptGenerator.js';
import { getAIActionsWithMeta } from '../endpoint/llmService.js';
import { normalizeAiConfig } from '../endpoint/aiProviders.js';
import { runAiEndpointRequest } from '../endpoint/aiEndpointRequest.js';

const fail = (code) => ({ ok: false, code });

/** Dependency-injected implementation for deterministic tests; requests never submit game actions. */
export function createPlayerPlanAdviceService({ request = getAIActionsWithMeta } = {}) {
    return async function requestPlayerPlanAdvice({ state, factionId, config, responseLanguage, signal } = {}) {
        if (!state?.pixelSandboxEnabled || state.gameStatus !== 'realtime_running') return fail('unavailable');
        const faction = state.factions?.[factionId];
        if (!faction?.isHuman || faction.isDefeated || faction.eliminated) return fail('unauthorized');
        if (!isLlmStrategyEnabled(state)) return fail('llm_disabled');
        const normalized = normalizeAiConfig(config ?? {});
        if (!normalized.llmEnabled || normalized.aiExecutionMode !== 'llm') return fail('llm_disabled');
        if (!normalized.apiKey?.trim() || !normalized.baseUrl?.trim() || !normalized.model?.trim()) return fail('endpoint_missing');
        if (signal?.aborted) return fail('aborted');

        const options = buildFactionPlanOptions(state, factionId);
        if (!options.length) return fail('unavailable');
        const prompt = generatePromptForFaction(faction, normalized, state, {
            responseLanguage: responseLanguage === 'en' ? 'en' : 'zh', planOptions: options,
        });
        const controller = new AbortController();
        const forwardAbort = () => controller.abort(signal.reason);
        signal?.addEventListener('abort', forwardAbort, { once: true });
        try {
            const result = await runAiEndpointRequest(request, normalized, prompt, {
                abortController: controller,
                timeoutMs: normalized.timeoutMs,
            });
            const selection = issueFactionPlanSelection(state, factionId, options, result?.decision);
            if (!selection) return fail('invalid_option');
            const option = options.find(({ id }) => id === selection.optionId);
            return { ok: true, selection, option };
        } catch (error) {
            if (signal?.aborted || error?.name === 'AbortError' || error?.code === 'aborted') return fail('aborted');
            if (['timeout', 'deadline_exceeded', 'UPSTREAM_TIMEOUT'].includes(error?.code)) return fail('timeout');
            return fail('request_failed');
        } finally {
            signal?.removeEventListener('abort', forwardAbort);
            if (!controller.signal.aborted) controller.abort();
        }
    };
}

export const requestPlayerPlanAdvice = createPlayerPlanAdviceService();
