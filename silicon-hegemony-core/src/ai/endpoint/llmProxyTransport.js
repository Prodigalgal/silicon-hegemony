import {
    DEFAULT_AI_TIMEOUT_SEC,
    SERVER_DEFAULT_CREDENTIAL_SENTINEL,
    openAIEndpointUrl,
} from './aiProviders.js';
import {
    createTimeoutError,
    createTransportError,
    extractHttpErrorMessage,
    formatTransportError,
} from './llmErrors.js';

export const GENERATION_TIMEOUT_MS = DEFAULT_AI_TIMEOUT_SEC * 1000;

const LEGACY_SERVER_DEFAULT_SENTINEL = '__SERVER_DEFAULT__';
const PROXY_FALLBACK_TTL_MS = 60 * 60 * 1000;
const proxyFallbackUntilByOrigin = new Map();

export function resetLlmTransportHints() {
    proxyFallbackUntilByOrigin.clear();
}

export function getOpenAIProxyPath() {
    if (typeof window === 'undefined') {
        return '/silicon-hegemony/api/llm/openai';
    }

    const pathname = window.location.pathname || '';
    const basePath = pathname.startsWith('/silicon-hegemony') ? '/silicon-hegemony' : '';
    return `${basePath}/api/llm/openai`;
}

function resolveExplicitAuthToken(body = {}) {
    const candidates = [body?.gatewayClientKey, body?.apiKey];
    for (const candidate of candidates) {
        const clean = `${candidate || ''}`.trim();
        if (
            clean
            && clean !== SERVER_DEFAULT_CREDENTIAL_SENTINEL
            && clean !== LEGACY_SERVER_DEFAULT_SENTINEL
        ) {
            return clean;
        }
    }
    return '';
}

function looksLikeGatewayToken(token) {
    return token.startsWith('sk-gw-') || token.startsWith('ek-gw-');
}

function resolveDirectTarget(body = {}) {
    if (body?.forceProxy === true) {
        return null;
    }
    const token = resolveExplicitAuthToken(body);
    if (!token || !body?.baseUrl) {
        return null;
    }
    const operation = `${body?.operation || 'chat'}`.trim().toLowerCase();
    if (operation !== 'chat' && operation !== 'models') {
        return null;
    }
    try {
        const url = openAIEndpointUrl(body.baseUrl, operation === 'models' ? 'models' : 'chat/completions');
        const origin = new URL(url).origin;
        return { url, origin, token, operation };
    } catch {
        return null;
    }
}

function isProxyFallbackCached(origin) {
    if (!origin) return false;
    const until = proxyFallbackUntilByOrigin.get(origin) || 0;
    if (until > Date.now()) {
        return true;
    }
    if (until > 0) {
        proxyFallbackUntilByOrigin.delete(origin);
    }
    return false;
}

function isLikelyDirectNetworkOrCorsError(error) {
    if (!error) return false;
    if (error.name === 'AbortError' || error.name === 'TimeoutError') return false;
    if (error instanceof TypeError) return true;
    const msg = `${error?.message || ''}`;
    return /Failed to fetch|NetworkError|Load failed|CORS|Mixed Content|fetch failed/i.test(msg);
}

function normalizeModelsEnvelope(data) {
    if (Array.isArray(data?.models)) {
        return data;
    }
    if (!Array.isArray(data?.data)) {
        return data;
    }
    const unique = new Set();
    for (const item of data.data) {
        if (typeof item?.id === 'string') {
            const id = item.id.trim();
            if (id) unique.add(id);
        }
    }
    return {
        models: [...unique].sort((a, b) => a.localeCompare(b)),
    };
}

async function fetchDirectUpstream(target, body, effectiveSignal) {
    const headers = {
        Authorization: `Bearer ${target.token}`,
    };
    if (looksLikeGatewayToken(target.token)) {
        headers['x-api-key'] = target.token;
    }

    if (target.operation === 'models') {
        headers.Accept = 'application/json';
        return fetch(target.url, {
            method: 'GET',
            headers,
            signal: effectiveSignal,
        });
    }

    headers['Content-Type'] = 'application/json';
    if (body?.stream) {
        headers.Accept = 'text/event-stream';
    }
    const upstreamPayload = {
        ...(body?.payload || {}),
        stream: Boolean(body?.stream),
    };
    return fetch(target.url, {
        method: 'POST',
        headers,
        body: JSON.stringify(upstreamPayload),
        signal: effectiveSignal,
    });
}

async function fetchViaStatelessProxy(body, timeoutMs, effectiveSignal) {
    return fetch(getOpenAIProxyPath(), {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ ...body, timeoutMs }),
        signal: effectiveSignal,
    });
}

async function throwHttpResponseError(response) {
    const rawText = await response.text();
    const data = parseJson(rawText);
    throw createTransportError(extractHttpErrorMessage(response, data, rawText), {
        status: response.status,
        code: data?.error?.code,
    });
}

/**
 * 玩家浏览器默认直连所填 OpenAI-compatible 端点（零经由游戏后台）；
 * 仅在浏览器直连被 CORS / 混合内容拦截，或使用本地开发默认密钥哨兵时，按需回退到无状态 CORS 透传 `/api/llm/openai`。
 */
export async function requestProxy(body, options, readResponse) {
    const { timeoutMs = GENERATION_TIMEOUT_MS, signal } = options || {};
    const controller = new AbortController();
    const timeoutId = setTimeout(() => controller.abort(), timeoutMs);
    const effectiveSignal = signal ? AbortSignal.any([signal, controller.signal]) : controller.signal;

    try {
        const directTarget = resolveDirectTarget(body);
        const shouldTryDirect = Boolean(directTarget && !isProxyFallbackCached(directTarget.origin));
        let response = null;
        let transportMode = 'proxy';

        if (shouldTryDirect) {
            try {
                response = await fetchDirectUpstream(directTarget, body, effectiveSignal);
                transportMode = 'direct';
            } catch (directError) {
                if (controller.signal.aborted) throw createTimeoutError();
                if (signal?.aborted) throw (signal.reason || createTimeoutError());
                if (!isLikelyDirectNetworkOrCorsError(directError)) {
                    throw directError;
                }
                console.warn(
                    `[llmTransport] 浏览器直连 ${directTarget.origin} 失败（可能受 CORS 或混合内容限制），自动回退无状态 CORS 透传代理。`,
                );
                try {
                    response = await fetchViaStatelessProxy(body, timeoutMs, effectiveSignal);
                    transportMode = 'proxy';
                    proxyFallbackUntilByOrigin.set(directTarget.origin, Date.now() + PROXY_FALLBACK_TTL_MS);
                } catch {
                    if (controller.signal.aborted) throw createTimeoutError();
                    if (signal?.aborted) throw (signal.reason || createTimeoutError());
                    throw directError;
                }
            }
        } else {
            response = await fetchViaStatelessProxy(body, timeoutMs, effectiveSignal);
            transportMode = 'proxy';
        }

        if (!response.ok) {
            await throwHttpResponseError(response);
        }

        const respContentType = `${response.headers?.get?.('content-type') || ''}`.toLowerCase();
        if (transportMode === 'proxy' && respContentType.includes('text/html')) {
            throw createTransportError(
                '当前为纯静态前端部署（未启用 /api/llm/openai 无状态 CORS 代理），且目标模型接口未开放浏览器跨域 (CORS) 访问；请为模型接口开启 CORS，或使用带本地轻量代理的前端启动方式。',
                { status: 502 },
            );
        }

        if (transportMode === 'direct' && directTarget?.operation === 'models') {
            const rawData = parseJson(await response.text());
            const normalized = normalizeModelsEnvelope(rawData);
            const syntheticResponse = new Response(JSON.stringify(normalized), {
                status: 200,
                headers: { 'content-type': 'application/json; charset=utf-8' },
            });
            return await readResponse(syntheticResponse, {
                signal: effectiveSignal,
                timeoutMs,
                transportMode,
            });
        }

        return await readResponse(response, {
            signal: effectiveSignal,
            timeoutMs,
            transportMode,
        });
    } catch (error) {
        if (controller.signal.aborted) throw createTimeoutError();
        if (signal?.aborted) throw (signal.reason || createTimeoutError());
        if (typeof error?.code === 'string') throw error;
        throw createTransportError(formatTransportError(error));
    } finally {
        clearTimeout(timeoutId);
    }
}

export function parseJson(rawText) {
    try {
        return JSON.parse(rawText);
    } catch {
        return null;
    }
}

export function requestJson(body, options = {}) {
    return requestProxy(body, options, async (response) => parseJson(await response.text()));
}
