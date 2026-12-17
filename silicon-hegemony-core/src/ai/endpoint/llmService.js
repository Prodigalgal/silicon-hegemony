/**
 * @file llmService.js
 * @description 负责与 OpenAI API 及其兼容格式接口交互，并提供真实连通性测试能力。
 */
import { packPromptForOpenAI, cleanAndExtractJson } from './aiUtils.js';
import {
    DEFAULT_AI_REASONING_EFFORT,
    getProviderById,
    getProviderLabel,
    normalizeAiConfig,
    normalizeAiTimeoutSec,
    normalizeReasoningEffort,
} from './aiProviders.js';

import { requestJson, resetLlmTransportHints } from './llmProxyTransport.js';
import {
    LLM_ERROR_CODES,
    createLlmError,
    createTimeoutError,
    formatProviderError,
    isDecisionOutputError,
    isUpstreamLatencyError,
    limitPreview,
    normalizeLlmErrorCode,
    shouldRetryGenerationError,
} from './llmErrors.js';
import {
    extractOpenAIResponseParts,
    requestOpenAICompatibleNonStreamText,
    requestOpenAICompatibleStreamText,
} from './openAIChatResponse.js';

const TEST_SYSTEM_PROMPT = 'You are a connectivity probe. Output exactly OK. No reasoning. No explanation. No markdown.';
const TEST_PROMPT = 'OK';
const CONNECTIVITY_TIMEOUT_MS = 60 * 1000;
const GENERATION_MAX_ATTEMPTS = 5;
const GENERATION_RETRY_DELAY_MS = 700;
const STREAM_UNSTABLE_HINT_TTL_MS = 5 * 60 * 1000;
const MAX_STREAM_INTERRUPTION_RETRIES = 2;
const MAX_LATENCY_RETRIES = 2;

// 推理模型（如 deepseek-v4.1-flash）在 xhigh/max 模式下思维链常消耗 6k-16k tokens，
// 提高中高档位上限以避免挤占最终决策 JSON；若严格上游拒绝过高 max_tokens 会自动平滑降档并缓存。
export const MAX_TOKENS_BY_EFFORT = Object.freeze({
    off: 4096,
    low: 8192,
    medium: 12288,
    high: 16384,
    xhigh: 24576,
    max: 32768,
});

const MAX_TOKENS_FALLBACK_LADDER = Object.freeze([16384, 12288, 8192, 4096]);

const REASONING_EFFORT_STEP_DOWN = Object.freeze({
    max: 'high',
    xhigh: 'medium',
    high: 'low',
    medium: 'low',
    low: 'off',
    off: 'off',
});

// 运行时自愈提示缓存：记住某个 (baseUrl, model) 是否已降级思考参数、max_tokens 上限或暂时屏蔽易断流的 SSE。
const reasoningDowngradeCache = new Map();
const maxTokensCapCache = new Map();
const streamUnstableUntilByEndpoint = new Map();

export function resetLlmEndpointHints() {
    reasoningDowngradeCache.clear();
    maxTokensCapCache.clear();
    streamUnstableUntilByEndpoint.clear();
    resetLlmTransportHints();
}

function wait(ms) {
    return new Promise((resolve) => {
        setTimeout(resolve, ms);
    });
}

function ensureConfig(config) {
    if (!config.apiKey?.trim()) {
        throw new Error('API Key / Gateway Client Token 不能为空。');
    }

    if (!config.model?.trim()) {
        throw new Error('模型名称不能为空。');
    }

    if (!config.baseUrl?.trim()) {
        throw new Error('接口地址不能为空。');
    }
}

export function stepDownReasoningEffort(currentEffort) {
    const normalized = normalizeReasoningEffort(currentEffort);
    return REASONING_EFFORT_STEP_DOWN[normalized] ?? 'off';
}

/**
 * 按用户配置的思考强度构造 OpenAI-compatible 推理控制参数：
 * - off: 请求关闭思考，加快响应速度；
 * - low / medium / high / xhigh / max: 透传 reasoning_effort，并为深思考留足 max_tokens 预算。
 * 若个别严格上游不接受 xhigh/max 或该字段返回 400，会在调用层自动平滑降级重试。
 */
export function buildReasoningControlPayload(provider, reasoningEffort = DEFAULT_AI_REASONING_EFFORT, { downgradeStep = 0 } = {}) {
    if (!provider?.supportsReasoningControl) {
        return {};
    }

    const effort = normalizeReasoningEffort(reasoningEffort);
    if (downgradeStep >= 2) {
        return {};
    }
    if (effort === 'off') {
        return { thinking: { type: 'disabled' } };
    }
    if (downgradeStep === 1 && (effort === 'xhigh' || effort === 'max')) {
        return { reasoning_effort: 'high' };
    }
    return { reasoning_effort: effort };
}

function resolveGenerationMaxTokens(reasoningEffort, maxTokensCap = null) {
    const effort = normalizeReasoningEffort(reasoningEffort);
    const desired = MAX_TOKENS_BY_EFFORT[effort] ?? 24576;
    if (Number.isFinite(maxTokensCap) && maxTokensCap > 0) {
        return Math.min(desired, maxTokensCap);
    }
    return desired;
}

function resolveGenerationTimeoutMs(config) {
    const timeoutSec = normalizeAiTimeoutSec(config?.timeoutSec);
    return timeoutSec * 1000;
}

function isUnsupportedReasoningParamError(error) {
    const status = Number(error?.status);
    if (status !== 400 && status !== 422) return false;
    const msg = `${error?.message || ''}`.toLowerCase();
    return msg.includes('reasoning') || msg.includes('thinking') || msg.includes('effort') || msg.includes('xhigh') || msg.includes('max_reasoning');
}

function isUnsupportedMaxTokensError(error) {
    const status = Number(error?.status);
    if (status !== 400 && status !== 422) return false;
    const msg = `${error?.message || ''}`.toLowerCase();
    return msg.includes('max_tokens') || msg.includes('max_completion_tokens') || msg.includes('maximum output tokens');
}

function computeNextLowerMaxTokens(currentMaxTokens) {
    for (const candidate of MAX_TOKENS_FALLBACK_LADDER) {
        if (candidate < currentMaxTokens) {
            return candidate;
        }
    }
    return null;
}

function parseDecisionResult({ content, reasoning, finishReason }) {
    if (!content) {
        const reason = finishReason === 'length' ? '模型达到输出长度上限，未返回最终答案。' : '模型未返回最终答案。';
        throw createLlmError(
            reason,
            reasoning ? LLM_ERROR_CODES.missingFinalContent : LLM_ERROR_CODES.emptyResponse,
            { partialContentPreview: limitPreview(reasoning), finishReason: finishReason || null },
        );
    }

    const cleaned = cleanAndExtractJson(content);
    try {
        const decision = JSON.parse(cleaned);
        if (decision && typeof decision === 'object' && !Array.isArray(decision)) {
            return {
                decision,
                reasoning: typeof reasoning === 'string' ? reasoning.trim() : '',
                finishReason: finishReason || null,
            };
        }
    } catch {
        // 下面统一处理不可用的决策。
    }
    throw createLlmError('模型未返回可用的 JSON 决策对象。', LLM_ERROR_CODES.invalidOutput, {
        partialContentPreview: limitPreview(content),
        finishReason: finishReason || null,
    });
}

function isUnsupportedStreamError(error) {
    return [400, 422, 501].includes(error?.status) && /stream/i.test(error.message)
        && /not support|unsupported|not available|不支持/i.test(error.message);
}

async function getActionsFromOpenAICompatibleOnce(prompt, config, {
    reasoningEffort,
    downgradeStep,
    maxTokensCap = null,
    remainingTime,
    attempt = 1,
    preferNonStream = false,
    onProgress = null,
    signal = null,
}) {
    const provider = getProviderById(config.providerId);
    const maxTokens = resolveGenerationMaxTokens(reasoningEffort, maxTokensCap);
    const sharedPayload = {
        model: config.model,
        messages: packPromptForOpenAI(prompt),
        temperature: 0.7,
        max_tokens: maxTokens,
        ...buildReasoningControlPayload(provider, reasoningEffort, { downgradeStep }),
    };

    if (provider.supportsJsonResponseFormat) {
        sharedPayload.response_format = { type: 'json_object' };
    }
    const requestInit = {
        baseUrl: config.baseUrl,
        apiKey: config.apiKey,
        gatewayClientKey: config.gatewayClientKey,
        payload: {
            ...sharedPayload,
        },
    };

    onProgress?.({
        stage: 'connecting',
        attempt,
        maxAttempts: GENERATION_MAX_ATTEMPTS,
        reasoningEffort,
        retryReason: null,
    });

    if (preferNonStream) {
        const parsed = parseDecisionResult(await requestOpenAICompatibleNonStreamText(requestInit, {
            timeoutMs: remainingTime(),
            signal,
        }));
        onProgress?.({ stage: 'parsing_admitting' });
        return { ...parsed, usedStream: false, maxTokens };
    }

    try {
        const parsed = parseDecisionResult(
            await requestOpenAICompatibleStreamText(requestInit, {
                timeoutMs: remainingTime(),
                onProgress,
                signal,
            }),
        );
        onProgress?.({ stage: 'parsing_admitting' });
        return { ...parsed, usedStream: true, maxTokens };
    } catch (error) {
        const normalizedCode = normalizeLlmErrorCode(error?.code);
        const isStreamDropped = normalizedCode === LLM_ERROR_CODES.streamInterrupted;
        // 仅在端点不支持流式或真实发生 SSE 流传输中断时才即时回退非流式；
        // 输出不完整 / JSON 解析失败交由外层循环保持流式并自动降级思考强度重试，避免非流式长等待超时。
        if (!isUnsupportedStreamError(error) && !isStreamDropped) {
            throw error;
        }
        onProgress?.({
            stage: 'retrying',
            attempt,
            maxAttempts: GENERATION_MAX_ATTEMPTS,
            reasoningEffort,
            retryReason: error.message,
        });
        console.warn(`[llmService] 流式传输不可用，尝试非流式回退。原因：${error.message}`);
        const parsed = parseDecisionResult(await requestOpenAICompatibleNonStreamText(requestInit, {
            timeoutMs: remainingTime(),
            signal,
        }));
        if (isStreamDropped && config?.baseUrl && config?.model) {
            streamUnstableUntilByEndpoint.set(`${config.baseUrl}|${config.model}`, Date.now() + STREAM_UNSTABLE_HINT_TTL_MS);
        }
        onProgress?.({ stage: 'parsing_admitting' });
        return { ...parsed, usedStream: false, maxTokens };
    }
}

async function getActionsFromOpenAICompatible(prompt, config, options = {}) {
    const { onProgress = null, signal = null } = options;
    const startedAt = performance.now();
    const deadline = startedAt + resolveGenerationTimeoutMs(config);
    const remainingTime = () => {
        if (signal?.aborted) throw createTimeoutError();
        const remaining = Math.ceil(deadline - performance.now());
        if (remaining <= 0) throw createTimeoutError();
        return remaining;
    };
    let reasoningEffort = normalizeReasoningEffort(config.reasoningEffort);
    const reasoningCacheKey = `${config.baseUrl}|${config.model}|${reasoningEffort}`;
    const endpointKey = `${config.baseUrl}|${config.model}`;
    let downgradeStep = reasoningDowngradeCache.get(reasoningCacheKey) || 0;
    let maxTokensCap = maxTokensCapCache.get(endpointKey) || null;
    let preferNonStream = (streamUnstableUntilByEndpoint.get(endpointKey) || 0) > Date.now();
    let latencyRetryCount = 0;
    let streamRetryCount = 0;

    for (let attempt = 1; attempt <= GENERATION_MAX_ATTEMPTS; attempt += 1) {
        const currentMaxTokens = resolveGenerationMaxTokens(reasoningEffort, maxTokensCap);
        try {
            const result = await getActionsFromOpenAICompatibleOnce(prompt, config, {
                reasoningEffort,
                downgradeStep,
                maxTokensCap,
                remainingTime,
                attempt,
                preferNonStream,
                onProgress,
                signal,
            });
            return {
                decision: result.decision,
                meta: {
                    source: 'llm',
                    model: config.model,
                    providerId: config.providerId,
                    providerLabel: getProviderLabel(config),
                    reasoningEffort,
                    thinkingTrace: result.reasoning ? result.reasoning.slice(0, 4000) : '',
                    finishReason: result.finishReason || null,
                    latencyMs: Math.max(0, Math.round(performance.now() - startedAt)),
                    attempts: attempt,
                    usedStream: result.usedStream,
                },
            };
        } catch (error) {
            if (attempt === GENERATION_MAX_ATTEMPTS) throw error;

            if (isUnsupportedMaxTokensError(error)) {
                const nextCap = computeNextLowerMaxTokens(currentMaxTokens);
                if (nextCap) {
                    maxTokensCap = nextCap;
                    maxTokensCapCache.set(endpointKey, nextCap);
                    onProgress?.({
                        stage: 'retrying',
                        attempt: attempt + 1,
                        maxAttempts: GENERATION_MAX_ATTEMPTS,
                        reasoningEffort,
                        retryReason: `上游限制 max_tokens，已自动下调至 ${nextCap}`,
                    });
                    continue;
                }
            }

            if (isUnsupportedReasoningParamError(error) && downgradeStep < 2) {
                downgradeStep = ['xhigh', 'max'].includes(reasoningEffort) ? downgradeStep + 1 : 2;
                reasoningDowngradeCache.set(reasoningCacheKey, downgradeStep);
                onProgress?.({
                    stage: 'retrying',
                    attempt: attempt + 1,
                    maxAttempts: GENERATION_MAX_ATTEMPTS,
                    reasoningEffort,
                    retryReason: error.message,
                });
                continue;
            }

            const normalizedCode = normalizeLlmErrorCode(error?.code);
            if (normalizedCode === LLM_ERROR_CODES.streamInterrupted) {
                if (streamRetryCount >= MAX_STREAM_INTERRUPTION_RETRIES) throw error;
                remainingTime();
                streamRetryCount += 1;
                preferNonStream = true;
                reasoningEffort = stepDownReasoningEffort(reasoningEffort);
                onProgress?.({
                    stage: 'retrying',
                    attempt: attempt + 1,
                    maxAttempts: GENERATION_MAX_ATTEMPTS,
                    reasoningEffort,
                    retryReason: error.message,
                });
                console.warn(`[llmService] 流式连接中断 (${streamRetryCount}/${MAX_STREAM_INTERRUPTION_RETRIES})，降级为 ${reasoningEffort} 并切换非流式继续请求。`);
                await wait(Math.min(remainingTime(), 600 * streamRetryCount));
                continue;
            }

            if (isUpstreamLatencyError(error)) {
                if (latencyRetryCount >= MAX_LATENCY_RETRIES) throw error;
                remainingTime();
                latencyRetryCount += 1;
                // 若非流式请求超时，切回流式并降低思考强度
                preferNonStream = false;
                if (reasoningEffort !== 'off') {
                    reasoningEffort = stepDownReasoningEffort(reasoningEffort);
                }
                onProgress?.({
                    stage: 'retrying',
                    attempt: attempt + 1,
                    maxAttempts: GENERATION_MAX_ATTEMPTS,
                    reasoningEffort,
                    retryReason: error.message,
                });
                console.warn(`[llmService] 上游超时 (${latencyRetryCount}/${MAX_LATENCY_RETRIES})，降级思考强度为 ${reasoningEffort} 并保持流式重试。`);
                continue;
            }

            if (isDecisionOutputError(error)) {
                remainingTime();
                const nextEffort = stepDownReasoningEffort(reasoningEffort);
                if (nextEffort !== reasoningEffort) {
                    reasoningEffort = nextEffort;
                }
                // 保持流式输出，避免盲目切非流式撞网关/看门狗超时
                preferNonStream = false;
                onProgress?.({
                    stage: 'retrying',
                    attempt: attempt + 1,
                    maxAttempts: GENERATION_MAX_ATTEMPTS,
                    reasoningEffort,
                    retryReason: error.message,
                });
                console.warn(
                    `[llmService] 第 ${attempt}/${GENERATION_MAX_ATTEMPTS} 次输出不可用（${error.message}），保持流式并调整思考强度为 ${reasoningEffort} 重试。`,
                );
                await wait(Math.min(remainingTime(), GENERATION_RETRY_DELAY_MS * attempt));
                continue;
            }

            if (!shouldRetryGenerationError(error)) throw error;
            onProgress?.({
                stage: 'retrying',
                attempt: attempt + 1,
                maxAttempts: GENERATION_MAX_ATTEMPTS,
                reasoningEffort,
                retryReason: error.message,
            });
            console.warn(
                `[llmService] 第 ${attempt}/${GENERATION_MAX_ATTEMPTS} 次生成失败，将自动重试。原因：${error.message}`,
            );
            await wait(Math.min(remainingTime(), GENERATION_RETRY_DELAY_MS * attempt));
        }
    }

    throw createLlmError('请求失败。', LLM_ERROR_CODES.transport);
}

async function testOpenAICompatibleConnection(config, { withoutReasoningControl = false } = {}) {
    const provider = getProviderById(config.providerId);
    const data = await requestJson({
        baseUrl: config.baseUrl,
        apiKey: config.apiKey,
        gatewayClientKey: config.gatewayClientKey,
        payload: {
            model: config.model,
            messages: [
                { role: 'system', content: TEST_SYSTEM_PROMPT },
                { role: 'user', content: TEST_PROMPT },
            ],
            temperature: 0,
            // 连通性测试只验证链路可用，关闭深思考以秒级返回 OK
            max_tokens: 256,
            ...(!withoutReasoningControl ? buildReasoningControlPayload(provider, 'off') : {}),
        },
    }, { timeoutMs: Math.min(CONNECTIVITY_TIMEOUT_MS, resolveGenerationTimeoutMs(config)) });

    const { content, reasoning } = extractOpenAIResponseParts(data);
    const text = content.trim() || reasoning.trim();
    if (!text) {
        throw createLlmError('测试请求成功，但模型未返回内容。', LLM_ERROR_CODES.emptyResponse);
    }

    return text;
}

export async function testAIConnection(rawConfig) {
    const config = normalizeAiConfig(rawConfig);
    ensureConfig(config);

    try {
        const preview = await testOpenAICompatibleConnection(config).catch((error) => {
            if (!isUnsupportedReasoningParamError(error)) throw error;
            return testOpenAICompatibleConnection(config, { withoutReasoningControl: true });
        });
        return {
            providerId: config.providerId,
            providerLabel: getProviderLabel(config),
            model: config.model,
            preview,
        };
    } catch (error) {
        throw new Error(`测试 ${getProviderLabel(config)} 失败: ${error.message}`);
    }
}

export async function getAIActionsWithMeta(factionConfig, prompt, options = {}) {
    const config = normalizeAiConfig(factionConfig);
    ensureConfig(config);

    try {
        console.log(`[日志][llmService] 正在通过 ${getProviderLabel(config)} 发起请求...`);
        return await getActionsFromOpenAICompatible(prompt, config, options);
    } catch (error) {
        throw createLlmError(formatProviderError(getProviderLabel(config), error), error.code, {
            cause: error,
            status: error.status,
        });
    }
}

export async function getAIActions(factionConfig, prompt) {
    const { decision } = await getAIActionsWithMeta(factionConfig, prompt);
    return decision;
}
