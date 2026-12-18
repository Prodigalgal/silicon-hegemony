import { parseJson, requestProxy, requestJson } from './llmProxyTransport.js';
import {
    LLM_ERROR_CODES,
    createLlmError,
    createTimeoutError,
    createTransportError,
} from './llmErrors.js';

function flattenOpenAIText(value) {
    if (Array.isArray(value)) {
        return value.map((part) => {
            if (typeof part === 'string') {
                return part;
            }

            if (typeof part?.text === 'string') {
                return part.text;
            }

            if (typeof part?.content === 'string') {
                return part.content;
            }

            return '';
        }).join('');
    }

    return typeof value === 'string' ? value : '';
}

function joinTruthySegments(segments = []) {
    return segments.filter(Boolean).join('');
}

function extractOpenAIChoiceParts(choice = {}) {
    const delta = choice?.delta || {};
    const message = choice?.message || {};

    return {
        content: joinTruthySegments([
            flattenOpenAIText(delta.content),
            flattenOpenAIText(message.content),
            flattenOpenAIText(choice.text),
        ]),
        reasoning: joinTruthySegments([
            flattenOpenAIText(delta.reasoning_content),
            flattenOpenAIText(delta.reasoning),
            flattenOpenAIText(message.reasoning_content),
            flattenOpenAIText(message.reasoning),
            flattenOpenAIText(choice.reasoning_content),
            flattenOpenAIText(choice.reasoning),
        ]),
        finishReason: choice?.finish_reason || null,
    };
}

export function extractOpenAIResponseParts(data) {
    return extractOpenAIChoiceParts(data?.choices?.[0]);
}

const STREAM_PROGRESS_THROTTLE_MS = 600;
const MAX_REASONING_HEAD_CHARS = 8192;
const MAX_PREVIEW_TAIL_CHARS = 320;
const DEFAULT_STREAM_IDLE_TIMEOUT_MS = 90_000;

function buildTailPreview(tail = '') {
    const trimmed = tail.trim();
    return trimmed.length > 140 ? trimmed.slice(-140).trim() : trimmed;
}

export async function readOpenAICompatibleStream(response, onProgress = null, options = {}) {
    if (!response.body) {
        throw createLlmError('代理未返回可读取的流式响应。', LLM_ERROR_CODES.emptyResponse);
    }

    const progressThrottleMs = Number.isFinite(options?.progressThrottleMs)
        ? Math.max(0, options.progressThrottleMs)
        : STREAM_PROGRESS_THROTTLE_MS;
    const streamIdleTimeoutMs = Number.isFinite(options?.streamIdleTimeoutMs) && options.streamIdleTimeoutMs > 0
        ? options.streamIdleTimeoutMs
        : DEFAULT_STREAM_IDLE_TIMEOUT_MS;
    const totalTimeoutMs = Number.isFinite(options?.timeoutMs) && options.timeoutMs > 0
        ? options.timeoutMs
        : 0;
    const signal = options?.signal ?? null;
    const decoder = new TextDecoder();
    const reader = response.body.getReader();
    const streamStartedAtMs = Date.now();
    let lastTokenActivityAtMs = streamStartedAtMs;
    let buffer = '';
    const contentChunks = [];
    let contentChars = 0;
    let contentTail = '';
    let reasoningHead = '';
    let reasoningChars = 0;
    let reasoningTail = '';
    let lastFinishReason = null;
    let lastEmittedStage = null;
    let lastEmitAtMs = 0;
    let streamDone = false;

    const onAbort = () => {
        void reader.cancel().catch(() => {});
    };
    signal?.addEventListener?.('abort', onAbort, { once: true });

    const flushBuffer = (flushTail = false) => {
        const events = buffer.split(/\r?\n\r?\n/);
        buffer = flushTail ? '' : (events.pop() || '');
        let chunkHasDelta = false;

        for (const eventText of events) {
            const dataLines = eventText
                .split(/\r?\n/)
                .filter(line => line.startsWith('data:'))
                .map(line => line.slice(5).trimStart());

            if (dataLines.length === 0) {
                continue;
            }
            lastTokenActivityAtMs = Date.now();

            const payload = dataLines.join('\n').trim();
            if (payload === '[DONE]') {
                streamDone = true;
                break;
            }

            const parsed = parseJson(payload);
            if (parsed?.error) {
                const errMessage = typeof parsed.error === 'string'
                    ? parsed.error
                    : (parsed.error.message || parsed.error.type || '上游流式返回错误事件。');
                const rawErrCode = typeof parsed.error === 'object'
                    ? (parsed.error.code ?? parsed.error.type ?? LLM_ERROR_CODES.streamInterrupted)
                    : LLM_ERROR_CODES.streamInterrupted;
                const errStatus = typeof parsed.error === 'object'
                    ? (Number(parsed.error.status ?? parsed.error.status_code ?? parsed.error.http_status) || undefined)
                    : undefined;
                throw createTransportError(errMessage, {
                    code: typeof rawErrCode === 'string' ? rawErrCode : String(rawErrCode ?? LLM_ERROR_CODES.streamInterrupted),
                    upstreamCode: rawErrCode != null ? String(rawErrCode) : null,
                    status: errStatus,
                    inStreamError: true,
                    partialContent: (contentChunks.join('') || reasoningHead).trim(),
                });
            }

            const { content, reasoning, finishReason } = extractOpenAIResponseParts(parsed);
            if (content) {
                contentChunks.push(content);
                contentChars += content.length;
                contentTail = (contentTail + content).slice(-MAX_PREVIEW_TAIL_CHARS);
                chunkHasDelta = true;
            }
            if (reasoning) {
                reasoningChars += reasoning.length;
                if (reasoningHead.length < MAX_REASONING_HEAD_CHARS) {
                    reasoningHead += reasoning.slice(0, MAX_REASONING_HEAD_CHARS - reasoningHead.length);
                }
                reasoningTail = (reasoningTail + reasoning).slice(-MAX_PREVIEW_TAIL_CHARS);
                chunkHasDelta = true;
            }
            if (finishReason) {
                lastFinishReason = finishReason;
            }
        }

        if (chunkHasDelta && typeof onProgress === 'function') {
            const stage = contentChars > 0 ? 'streaming_output' : 'reasoning';
            const nowMs = Date.now();
            if (stage !== lastEmittedStage || nowMs - lastEmitAtMs >= progressThrottleMs) {
                lastEmittedStage = stage;
                lastEmitAtMs = nowMs;
                onProgress({
                    stage,
                    reasoningChars,
                    contentChars,
                    livePreview: buildTailPreview(contentChars > 0 ? contentTail : reasoningTail),
                });
            }
        }
    };

    const readChunkWithWatchdog = () => {
        if (signal?.aborted) {
            throw createTimeoutError();
        }
        const nowMs = Date.now();
        const idleRemainingMs = streamIdleTimeoutMs - (nowMs - lastTokenActivityAtMs);
        const totalRemainingMs = totalTimeoutMs > 0
            ? (totalTimeoutMs - (nowMs - streamStartedAtMs))
            : Number.POSITIVE_INFINITY;
        const waitBudgetMs = Math.min(idleRemainingMs, totalRemainingMs);
        if (waitBudgetMs <= 0) {
            void reader.cancel().catch(() => {});
            throw createTimeoutError();
        }
        let watchdogId = null;
        const timeoutPromise = new Promise((_, reject) => {
            watchdogId = setTimeout(() => {
                void reader.cancel().catch(() => {});
                reject(createTimeoutError());
            }, Math.max(50, waitBudgetMs));
        });
        return Promise.race([reader.read(), timeoutPromise]).finally(() => {
            if (watchdogId) {
                clearTimeout(watchdogId);
            }
        });
    };

    try {
        while (!streamDone) {
            const { value, done } = await readChunkWithWatchdog();
            if (done) {
                break;
            }

            buffer += decoder.decode(value, { stream: true });
            flushBuffer(false);
            if (!streamDone && (Date.now() - lastTokenActivityAtMs >= streamIdleTimeoutMs)) {
                throw createTimeoutError();
            }
        }

        if (!streamDone) {
            buffer += decoder.decode();
            flushBuffer(true);
        }
    } catch (error) {
        if (typeof error?.code === 'string') throw error;
        throw createTransportError(error.message || '流式连接中断。', {
            code: LLM_ERROR_CODES.streamInterrupted,
            partialContent: (contentChunks.join('') || reasoningHead).trim(),
        });
    } finally {
        signal?.removeEventListener?.('abort', onAbort);
        // [DONE] 后无需等待上游关闭长连接。出错时也释放剩余响应。
        void reader.cancel().catch(() => {});
        reader.releaseLock?.();
    }

    const content = contentChunks.join('').trim();
    const reasoning = reasoningHead.trim();

    if (!content && !reasoning) {
        throw createLlmError('OpenAI-compatible 流式响应聚合后为空。', LLM_ERROR_CODES.emptyResponse);
    }

    return {
        content,
        reasoning,
        finishReason: lastFinishReason,
    };
}

export function requestOpenAICompatibleStreamText(init = {}, options = {}) {
    return requestProxy({ ...init, stream: true }, options, async (response, transportContext = {}) => {
        const contentType = response.headers.get('content-type') || '';
        if (contentType.includes('application/json')) {
            return readCompletionEnvelope(parseJson(await response.text()));
        }
        return readOpenAICompatibleStream(response, options?.onProgress ?? null, {
            ...options,
            signal: transportContext.signal ?? options?.signal ?? null,
            timeoutMs: transportContext.timeoutMs ?? options?.timeoutMs,
        });
    });
}

function readCompletionEnvelope(data) {
    const { content, reasoning, finishReason } = extractOpenAIResponseParts(data);
    if (!content && !reasoning) {
        throw createLlmError('OpenAI-compatible 接口返回了空响应。', LLM_ERROR_CODES.emptyResponse);
    }

    return {
        content: content.trim(),
        reasoning: reasoning.trim(),
        finishReason,
    };
}

export async function requestOpenAICompatibleNonStreamText(init = {}, options = {}) {
    return readCompletionEnvelope(await requestJson(init, options));
}
