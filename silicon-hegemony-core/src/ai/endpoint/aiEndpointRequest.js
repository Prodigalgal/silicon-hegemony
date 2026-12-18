import { createTimeoutError } from './llmErrors.js';

const MIN_REVIEW_INTERVAL_MS = 2_000;
const PERIODIC_REVIEW_INTERVAL_MS = 25_000;

export function buildEndpointReviewKey(state, factionId, options) {
    const recentIncident = state.worldEvents?.find((event) => event.factionIds?.includes(factionId)
        && ['combat', 'logistics', 'economy'].includes(event.category));
    const settlements = state.totalWarSandbox?.settlements;
    const shortages = (settlements?.byFactionId?.[factionId] ?? []).filter((id) => (
        (settlements.byId[id]?.storage?.food ?? 0) < 12
    ));
    const summary = state.battlefieldSummary;
    const operations = (summary?.corps ?? []).filter(corps => corps.factionId === factionId)
        .map(corps => [corps.id, corps.state, corps.phaseDecision?.reason ?? null]);
    const interrupted = (summary?.convoys ?? []).filter(convoy =>
        convoy.factionId === factionId && (convoy.shipment?.reason || convoy.shipment?.routeReplans > 0))
        .map(convoy => [convoy.id, convoy.shipment.reason ?? null, convoy.shipment.routeReplans ?? 0]);
    const goals = (summary?.autonomyGoals ?? []).filter(goal => goal.factionId === factionId)
        .map(goal => [goal.id, goal.status, goal.reason]);
    return JSON.stringify([recentIncident?.id ?? null, shortages, operations, interrupted, goals, options.map(({ id }) => id)]);
}

export function shouldReviewEndpoint(previous, config, reviewKey, nowMs) {
    if (!previous || !isSameAiEndpoint(previous.config, config)) return true;
    const elapsed = Math.max(0, nowMs - previous.requestedAtMs);
    return elapsed >= PERIODIC_REVIEW_INTERVAL_MS || (elapsed >= MIN_REVIEW_INTERVAL_MS && previous.reviewKey !== reviewKey);
}

export function isSameAiEndpoint(current, requested) {
    return Boolean(current && requested && current.aiExecutionMode === requested.aiExecutionMode
        && current.baseUrl === requested.baseUrl && current.model === requested.model
        && current.apiKey === requested.apiKey && current.gatewayClientKey === requested.gatewayClientKey);
}

export async function runAiEndpointRequest(runner, config, prompt, { abortController, timeoutMs, onProgress }) {
    const { signal } = abortController;
    let abort;
    const cancelled = new Promise((_, reject) => {
        abort = () => reject(signal.reason ?? createTimeoutError());
        if (signal.aborted) abort();
        else signal.addEventListener('abort', abort, { once: true });
    });
    const timer = setTimeout(() => abortController.abort(createTimeoutError()), timeoutMs);
    try {
        return await Promise.race([cancelled, Promise.resolve().then(() => {
            signal.throwIfAborted();
            return runner(config, prompt, { signal, onProgress });
        })]);
    } finally {
        clearTimeout(timer);
        signal.removeEventListener('abort', abort);
    }
}
