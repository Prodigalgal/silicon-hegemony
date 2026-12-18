import {
    DEFAULT_AI_TIMEOUT_SEC,
    MAX_AI_TIMEOUT_SEC,
    SERVER_DEFAULT_CREDENTIAL_SENTINEL,
    allowsServerDefaultCredential,
    hasExplicitAiCredential,
    openAIEndpointUrl,
} from '../ai/endpoint/aiProviders.js';
import { sendModelList } from '../ai/endpoint/openAIModelList.js';
import { LLM_ERROR_CODES } from '../ai/endpoint/llmErrors.js';

export { SERVER_DEFAULT_CREDENTIAL_SENTINEL };

const DEFAULT_UPSTREAM_TIMEOUT_MS = DEFAULT_AI_TIMEOUT_SEC * 1000;
const UPSTREAM_CHUNK_IDLE_TIMEOUT_MS = 65 * 1000;

function getServerDefaultApiKey() {
    return `${globalThis.process?.env?.SILICON_HEGEMONY_DEFAULT_AI_API_KEY || ''}`.trim();
}

export function resolveServerApiKey(apiKey) {
    const normalizedApiKey = `${apiKey || ''}`.trim();
    if (normalizedApiKey && normalizedApiKey !== SERVER_DEFAULT_CREDENTIAL_SENTINEL) {
        return normalizedApiKey;
    }

    return getServerDefaultApiKey();
}

function looksLikeGatewayToken(token) {
    return `${token || ''}`.startsWith('sk-gw-') || `${token || ''}`.startsWith('ek-gw-');
}

export function resolveProxyAuthToken(apiKey, gatewayClientKey) {
    const normalizedGatewayClientKey = `${gatewayClientKey || ''}`.trim();
    if (normalizedGatewayClientKey) {
        return normalizedGatewayClientKey;
    }

    return resolveServerApiKey(apiKey);
}

export function buildHeaders(apiKey, gatewayClientKey, extraHeaders = {}) {
    const authToken = resolveProxyAuthToken(apiKey, gatewayClientKey);
    const headers = {
        'Content-Type': 'application/json',
        'Authorization': `Bearer ${authToken}`,
        'Accept-Encoding': 'identity',
        ...extraHeaders,
    };

    if (looksLikeGatewayToken(authToken)) {
        headers['x-api-key'] = authToken;
    }

    return headers;
}

function buildCompletionEnvelope(content, finishReason = 'stop') {
    return {
        choices: [
            {
                index: 0,
                message: {
                    role: 'assistant',
                    content,
                },
                finish_reason: finishReason,
            },
        ],
    };
}

function requestUpstream(url, authToken, payload, stream, redirect, signal) {
    return fetch(url, {
        redirect,
        method: 'POST',
        headers: buildHeaders(authToken, '', stream ? { Accept: 'text/event-stream' } : {}),
        body: JSON.stringify({ ...payload, stream: Boolean(stream) }),
        signal,
    });
}

async function requestUpstreamWithConnectRetry(url, authToken, payload, stream, redirect, signal) {
    try {
        return await requestUpstream(url, authToken, payload, stream, redirect, signal);
    } catch (error) {
        const causeCode = error?.cause?.code || '';
        const isTransientConnectError = causeCode === 'UND_ERR_CONNECT_TIMEOUT' || causeCode === 'ECONNRESET';
        if (!isTransientConnectError || signal?.aborted) {
            throw error;
        }
        await new Promise((resolve) => setTimeout(resolve, 350));
        if (signal?.aborted) {
            throw error;
        }
        return requestUpstream(url, authToken, payload, stream, redirect, signal);
    }
}

async function parseUpstreamJsonResponse(upstreamResponse) {
    const text = await upstreamResponse.text();

    try {
        return text ? JSON.parse(text) : {};
    } catch {
        return buildCompletionEnvelope(text.trim());
    }
}

async function pipeUpstreamStream(req, res, upstreamResponse, signal) {
    if (!upstreamResponse.body) {
        throw new Error('上游流式响应没有返回 body。');
    }

    const reader = upstreamResponse.body.getReader();
    const upstreamContentType = upstreamResponse.headers.get('content-type') || 'text/event-stream; charset=utf-8';
    const upstreamCacheControl = upstreamResponse.headers.get('cache-control');

    req.socket?.setTimeout?.(0);
    res.socket?.setTimeout?.(0);
    res.socket?.setNoDelay?.(true);
    res.statusCode = upstreamResponse.status;
    res.setHeader('Content-Type', upstreamContentType);
    res.setHeader('Cache-Control', upstreamCacheControl || 'no-cache, no-transform');
    res.setHeader('Connection', 'keep-alive');
    res.setHeader('X-Accel-Buffering', 'no');
    res.setHeader('Content-Encoding', 'identity');
    res.setHeader('x-sh-proxy-mode', 'stream-forward');
    res.flushHeaders?.();

    const heartbeatId = setInterval(() => {
        if (!res.destroyed && !res.writableEnded) {
            res.write(': keep-alive\n\n');
            res.flush?.();
        }
    }, 8000);

    const onAbort = () => {
        void reader.cancel().catch(() => {});
    };
    signal?.addEventListener?.('abort', onAbort, { once: true });

    const readChunkWithIdleTimeout = () => {
        if (signal?.aborted) {
            const abortErr = signal.reason instanceof Error
                ? signal.reason
                : Object.assign(new Error('上游流式请求已中止。'), { name: 'TimeoutError' });
            return Promise.reject(abortErr);
        }
        let chunkTimeoutId = null;
        const idlePromise = new Promise((_, reject) => {
            chunkTimeoutId = setTimeout(() => {
                const err = new Error('上游流式输出长时间无响应（idle timeout）。');
                err.name = 'TimeoutError';
                void reader.cancel().catch(() => {});
                reject(err);
            }, UPSTREAM_CHUNK_IDLE_TIMEOUT_MS);
        });
        return Promise.race([reader.read(), idlePromise]).finally(() => {
            if (chunkTimeoutId) {
                clearTimeout(chunkTimeoutId);
            }
        });
    };

    try {
        while (true) {
            const { value, done } = await readChunkWithIdleTimeout();
            if (done) {
                break;
            }

            if (value?.length) {
                res.write(value);
                res.flush?.();
            }
        }
    } catch (error) {
        if (!res.destroyed && !res.writableEnded) {
            const timedOut = signal?.reason?.name === 'TimeoutError' || error?.name === 'TimeoutError';
            const errorPayload = JSON.stringify({
                error: {
                    code: timedOut ? LLM_ERROR_CODES.timeout : LLM_ERROR_CODES.streamInterrupted,
                    message: timedOut ? '上游流式响应超时。' : '上游流式连接中断。',
                },
            });
            res.write(`\n\ndata: ${errorPayload}\n\n`);
            console.warn('[next-openai-proxy] 流式转发中断:', error.cause?.code ?? error.message);
        }
    } finally {
        clearInterval(heartbeatId);
        signal?.removeEventListener?.('abort', onAbort);
        void reader.cancel().catch(() => {});
        reader.releaseLock?.();
        if (!res.destroyed && !res.writableEnded) {
            res.end();
        }
    }
}

export default async function handler(req, res) {
    if (req.method === 'GET') {
        res.status(200).json({
            ok: true,
            hasServerDefaultKey: Boolean(getServerDefaultApiKey()),
        });
        return;
    }

    if (req.method !== 'POST') {
        res.status(405).json({ error: { message: '仅支持 GET/POST 请求。' } });
        return;
    }

    const {
        baseUrl,
        operation = 'chat',
        apiKey,
        gatewayClientKey,
        payload,
        stream = false,
        timeoutMs = DEFAULT_UPSTREAM_TIMEOUT_MS,
    } = req.body || {};

    if (!baseUrl || !['chat', 'models'].includes(operation) || (operation === 'chat' && !payload)) {
        res.status(400).json({ error: { message: '缺少有效的 Base URL 或请求参数。' } });
        return;
    }

    let url;
    try {
        url = openAIEndpointUrl(baseUrl, operation === 'models' ? 'models' : 'chat/completions');
    } catch {
        res.status(400).json({ error: { message: 'Base URL 必须是有效的 HTTP(S) 接口地址。' } });
        return;
    }

    const credential = [gatewayClientKey, apiKey].find(hasExplicitAiCredential);
    const explicitToken = String(credential ?? '').trim();
    if (!explicitToken && !allowsServerDefaultCredential(baseUrl)) {
        res.status(400).json({ error: { message: '自定义端点需要单独填写 API Key。' } });
        return;
    }

    const authToken = explicitToken || getServerDefaultApiKey();
    if (!authToken) {
        res.status(400).json({ error: { message: '请填写 API Key，或在服务端配置默认端点的凭据。' } });
        return;
    }

    const controller = new AbortController();
    const onClientClose = () => {
        if (!res.writableEnded) controller.abort();
    };
    let timeoutId;
    try {
        if (operation === 'models') {
            await sendModelList(res, url, buildHeaders(authToken, '', { Accept: 'application/json' }));
            return;
        }

        const timeout = Number.isFinite(timeoutMs) && timeoutMs > 0
            ? Math.min(timeoutMs, MAX_AI_TIMEOUT_SEC * 1000)
            : DEFAULT_UPSTREAM_TIMEOUT_MS;
        timeoutId = setTimeout(() => controller.abort(new DOMException('上游请求超时。', 'TimeoutError')), timeout);
        res.once?.('close', onClientClose);
        const redirect = explicitToken ? 'follow' : 'error';
        const upstreamResponse = await requestUpstreamWithConnectRetry(url, authToken, payload, stream, redirect, controller.signal);

        const contentType = upstreamResponse.headers.get('content-type') || '';

        if (!upstreamResponse.ok) {
            const errorText = await upstreamResponse.text();
            res.status(upstreamResponse.status).send(errorText);
            return;
        }

        if (stream) {
            if (contentType.includes('application/json')) {
                const data = await parseUpstreamJsonResponse(upstreamResponse);
                res.setHeader('x-sh-proxy-mode', 'stream-json-direct');
                res.status(200).json(data);
                return;
            }

            await pipeUpstreamStream(req, res, upstreamResponse, controller.signal);
            return;
        }

        if (contentType.includes('application/json')) {
            const data = await parseUpstreamJsonResponse(upstreamResponse);
            res.setHeader('x-sh-proxy-mode', 'json-direct');
            res.status(200).json(data);
            return;
        }

        const text = await upstreamResponse.text();
        try {
            const data = JSON.parse(text);
            if (!res.headersSent) {
                res.status(200).json(data);
                return;
            }
        } catch {
            res.status(200).send(text);
            return;
        }

    } catch (error) {
        if (res.destroyed) return;
        const timedOut = controller.signal.reason?.name === 'TimeoutError' || error.name === 'TimeoutError';
        console.warn('[next-openai-proxy] 请求失败:', error.cause?.code ?? error.message);
        if (!res.headersSent) {
            res.status(timedOut ? 504 : 502).json({
                error: {
                    code: timedOut ? LLM_ERROR_CODES.timeout : LLM_ERROR_CODES.transport,
                    message: timedOut ? '上游请求超时。' : `代理请求失败: ${error.message}`,
                },
            });
            return;
        }

        if (!res.writableEnded) {
            res.end();
        }
    } finally {
        clearTimeout(timeoutId);
        res.off?.('close', onClientClose);
    }
}
