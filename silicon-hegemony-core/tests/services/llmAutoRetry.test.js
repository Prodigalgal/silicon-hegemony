import test from 'node:test';
import assert from 'node:assert/strict';
import { getAIActions, getAIActionsWithMeta, MAX_TOKENS_BY_EFFORT, resetLlmEndpointHints } from '../../src/services/llmService.js';
import { readOpenAICompatibleStream, requestOpenAICompatibleStreamText } from '../../src/services/openAIChatResponse.js';
import { cleanAndExtractJson } from '../../src/services/aiUtils.js';
import { createTransportError, isRetryableTransportError, LLM_ERROR_CODES } from '../../src/services/llmErrors.js';

const mockConfig = {
    baseUrl: 'https://mock.local/v1',
    model: 'mock-model',
    apiKey: 'test-key-not-real',
};

function replyWithDecision() {
    return Response.json({
        choices: [{ message: { content: '{"commandIntents":[]}' }, finish_reason: 'stop' }],
    });
}

test('getAIActions 默认由浏览器直连用户端点，并在遭遇短暂 429/503 错误时自动循环重试直到成功', async () => {
    resetLlmEndpointHints();
    const originalFetch = globalThis.fetch;
    let calls = 0;
    const seenUrls = [];
    const seenAuth = [];

    globalThis.fetch = async (url, init) => {
        calls += 1;
        seenUrls.push(url);
        seenAuth.push(init?.headers?.Authorization);
        if (calls <= 2) {
            return new Response(JSON.stringify({ error: { message: 'Temporary overload' } }), {
                status: calls === 1 ? 503 : 429,
                headers: { 'content-type': 'application/json' },
            });
        }
        return new Response(JSON.stringify({
            choices: [
                {
                    message: {
                        content: JSON.stringify({
                            diplomacy: '稳固防线',
                            actions: [],
                        }),
                    },
                    finish_reason: 'stop',
                },
            ],
        }), {
            status: 200,
            headers: { 'content-type': 'application/json' },
        });
    };

    try {
        const result = await getAIActions({
            providerId: 'openai_compatible',
            baseUrl: 'https://mock.local/v1',
            model: 'mock-flash',
            apiKey: 'test-key-not-real',
        }, 'RETURN JSON');
        assert.equal(calls, 3);
        assert.deepEqual(seenUrls, [
            'https://mock.local/v1/chat/completions',
            'https://mock.local/v1/chat/completions',
            'https://mock.local/v1/chat/completions',
        ]);
        assert.deepEqual(seenAuth, ['Bearer test-key-not-real', 'Bearer test-key-not-real', 'Bearer test-key-not-real']);
        assert.equal(result.diplomacy, '稳固防线');
        assert.deepEqual(result.actions, []);
    } finally {
        globalThis.fetch = originalFetch;
        resetLlmEndpointHints();
    }
});

test('浏览器直连遇 CORS 拦截(TypeError)时自动透明回退无状态透传代理，并缓存该源站避免重复预检失败', async (t) => {
    resetLlmEndpointHints();
    const seenUrls = [];
    t.mock.method(globalThis, 'fetch', async (url) => {
        seenUrls.push(url);
        if (url === 'https://cors-blocked.example/v1/chat/completions') {
            throw new TypeError('Failed to fetch');
        }
        assert.match(url, /\/api\/llm\/openai$/);
        return replyWithDecision();
    });

    try {
        const cfg = {
            baseUrl: 'https://cors-blocked.example/v1',
            model: 'cors-model',
            apiKey: 'sk-user-key',
        };
        assert.deepEqual(await getAIActions(cfg, 'RETURN JSON'), { commandIntents: [] });
        assert.deepEqual(await getAIActions(cfg, 'RETURN JSON'), { commandIntents: [] });
        // 首次直连失败 -> 回退代理成功；第二次直接走已缓存的代理不再撞 CORS
        assert.equal(seenUrls.length, 3);
        assert.equal(seenUrls[0], 'https://cors-blocked.example/v1/chat/completions');
        assert.match(seenUrls[1], /\/api\/llm\/openai$/);
        assert.match(seenUrls[2], /\/api\/llm\/openai$/);
    } finally {
        resetLlmEndpointHints();
    }
});

test('getAIActions 默认携带 reasoning_effort=xhigh 与高配 max_tokens，遇上游 400 不支持 xhigh 时自动平滑降级', async () => {
    resetLlmEndpointHints();
    const originalFetch = globalThis.fetch;
    const seenRequests = [];

    globalThis.fetch = async (url, init) => {
        assert.equal(url, 'https://mock.local/v1/chat/completions');
        const parsed = JSON.parse(init.body);
        seenRequests.push(parsed);
        if (seenRequests.length === 1) {
            return new Response(JSON.stringify({ error: { message: 'Unsupported reasoning_effort: xhigh' } }), {
                status: 400,
                headers: { 'content-type': 'application/json' },
            });
        }
        return new Response(JSON.stringify({
            choices: [
                {
                    message: { content: JSON.stringify({ reasoningSummary: 'ok', commandIntents: [] }) },
                    finish_reason: 'stop',
                },
            ],
        }), {
            status: 200,
            headers: { 'content-type': 'application/json' },
        });
    };

    try {
        const result = await getAIActions({
            providerId: 'openai_compatible',
            baseUrl: 'https://mock.local/v1',
            model: 'mock-reasoner',
            apiKey: 'test-key-not-real',
        }, 'RETURN JSON');
        assert.equal(seenRequests.length, 2);
        assert.equal(seenRequests[0].reasoning_effort, 'xhigh');
        assert.equal(seenRequests[0].max_tokens, MAX_TOKENS_BY_EFFORT.xhigh);
        assert.equal(seenRequests[1].reasoning_effort, 'high');
        assert.equal(result.reasoningSummary, 'ok');
    } finally {
        globalThis.fetch = originalFetch;
        resetLlmEndpointHints();
    }
});

test('上游拒绝过高 max_tokens(HTTP 400) 时自动平滑降档并按端点缓存上限', async (t) => {
    resetLlmEndpointHints();
    const seenMaxTokens = [];
    t.mock.method(globalThis, 'fetch', async (_url, init) => {
        const body = JSON.parse(init.body);
        seenMaxTokens.push(body.max_tokens);
        if (body.max_tokens > 16384) {
            return new Response(JSON.stringify({ error: { message: 'max_tokens exceeds model limit 16384' } }), {
                status: 400,
                headers: { 'content-type': 'application/json' },
            });
        }
        return replyWithDecision();
    });

    try {
        const cfg = { ...mockConfig, model: 'capped-16k-model' };
        await getAIActions(cfg, 'RETURN JSON');
        await getAIActions(cfg, 'RETURN JSON');
        assert.deepEqual(seenMaxTokens, [24576, 16384, 16384]);
    } finally {
        resetLlmEndpointHints();
    }
});

test('输出不完整(MISSING_FINAL_CONTENT)或网关 504 时保持流式并自动降级思考强度重试，不再盲目切非流式', async (t) => {
    resetLlmEndpointHints();
    const calls = [];
    t.mock.method(globalThis, 'fetch', async (_url, init) => {
        calls.push(JSON.parse(init.body));
        if (calls.length === 1) {
            return Response.json({ choices: [{ message: { reasoning_content: 'still thinking' }, finish_reason: 'length' }] });
        }
        if (calls.length === 2) {
            return Response.json({ error: { message: 'upstream request timeout' } }, { status: 504 });
        }
        return replyWithDecision();
    });
    assert.deepEqual(await getAIActions(mockConfig, 'RETURN JSON'), { commandIntents: [] });
    assert.deepEqual(calls.map((call) => Boolean(call.stream)), [true, true, true]);
    assert.deepEqual(calls.map((call) => call.reasoning_effort), ['xhigh', 'medium', 'low']);
});

test('已关闭思考时也会自动重试网关超时，连续失败不会触发 console.error', async (t) => {
    resetLlmEndpointHints();
    const logError = t.mock.method(console, 'error', () => {});
    const fetch = t.mock.method(globalThis, 'fetch', async (_url, init) => {
        const payload = JSON.parse(init.body);
        assert.equal(payload.stream, true);
        assert.deepEqual(payload.thinking, { type: 'disabled' });
        return Response.json({ error: { message: 'upstream request timeout' } }, { status: 504 });
    });
    await assert.rejects(getAIActions({ ...mockConfig, reasoningEffort: 'off' }, 'RETURN JSON'), {
        status: 504,
        code: 'UPSTREAM_TIMEOUT',
    });
    // 首次 + 最多 2 次延迟重试 = 3 次
    assert.equal(fetch.mock.callCount(), 3);
    assert.equal(logError.mock.callCount(), 0);
});

test('流式 [DONE] 到达后立即交付决策，即使连接尚未关闭', async (t) => {
    resetLlmEndpointHints();
    const encoder = new TextEncoder();
    let cancelled = false;
    t.mock.method(globalThis, 'fetch', async () => new Response(new ReadableStream({
        start(controller) {
            const delta = JSON.stringify({ choices: [{ delta: { content: '{"commandIntents":[]}' }, finish_reason: 'stop' }] });
            controller.enqueue(encoder.encode(`data: ${delta}\n\ndata: [DONE]\n\n`));
        },
        cancel() { cancelled = true; },
    }), { headers: { 'content-type': 'text/event-stream' } }));

    assert.deepEqual(await getAIActions(mockConfig, 'RETURN JSON'), { commandIntents: [] });
    assert.equal(cancelled, true);
});

test('流式读取阶段卡住时，仍会按客户端请求超时取消', async (t) => {
    resetLlmEndpointHints();
    t.mock.method(globalThis, 'fetch', async (_url, { signal }) => new Response(new ReadableStream({
        start(controller) {
            signal.addEventListener('abort', () => controller.error(signal.reason), { once: true });
        },
    }), { headers: { 'content-type': 'text/event-stream' } }));

    await assert.rejects(requestOpenAICompatibleStreamText({ baseUrl: mockConfig.baseUrl, apiKey: mockConfig.apiKey, payload: {} }, { timeoutMs: 25 }), { code: 'UPSTREAM_TIMEOUT' });
});

test('getAIActionsWithMeta 会保留模型名称、思考深度、耗时与思维链文本，同时不污染决策 JSON', async (t) => {
    resetLlmEndpointHints();
    t.mock.method(globalThis, 'fetch', async () => Response.json({
        choices: [
            {
                message: {
                    reasoning_content: 'Step 1: assess southern supply lines. Step 2: hold perimeter.',
                    content: JSON.stringify({
                        reasoningSummary: 'Stabilize perimeter before pushing.',
                        commandIntents: [],
                    }),
                },
                finish_reason: 'stop',
            },
        ],
    }));

    const { decision, meta } = await getAIActionsWithMeta({
        ...mockConfig,
        reasoningEffort: 'high',
    }, 'RETURN JSON');

    assert.deepEqual(decision, {
        reasoningSummary: 'Stabilize perimeter before pushing.',
        commandIntents: [],
    });
    assert.equal(meta.source, 'llm');
    assert.equal(meta.model, 'mock-model');
    assert.equal(meta.reasoningEffort, 'high');
    assert.equal(meta.thinkingTrace, 'Step 1: assess southern supply lines. Step 2: hold perimeter.');
    assert.equal(meta.finishReason, 'stop');
    assert.equal(typeof meta.latencyMs, 'number');
    assert.ok(meta.latencyMs >= 0);
});

test('readOpenAICompatibleStream 对长思考流进行节流与尾部 O(1) 截断预览，且限制思考链缓存上限', async () => {
    const encoder = new TextEncoder();
    const totalTokens = 3000;
    let index = 0;
    const stream = new ReadableStream({
        pull(controller) {
            if (index < totalTokens) {
                controller.enqueue(
                    encoder.encode(
                        `data: ${JSON.stringify({ choices: [{ delta: { reasoning_content: `segment-${index}: evaluate corridor; ` } }] })}\n\n`,
                    ),
                );
                index += 1;
            } else {
                controller.enqueue(
                    encoder.encode(
                        `data: ${JSON.stringify({ choices: [{ delta: { content: '{"commandIntents":[]}' }, finish_reason: 'stop' }] })}\n\n`,
                    ),
                );
                controller.enqueue(encoder.encode('data: [DONE]\n\n'));
                controller.close();
            }
        },
    });

    const response = new Response(stream, { headers: { 'content-type': 'text/event-stream' } });
    const progressEvents = [];
    const result = await readOpenAICompatibleStream(
        response,
        (progress) => progressEvents.push(progress),
        { progressThrottleMs: 5000 },
    );

    assert.ok(progressEvents.length >= 1 && progressEvents.length <= 5, `unexpected callback count: ${progressEvents.length}`);
    assert.ok(result.reasoning.length <= 8192);
    assert.ok(progressEvents[0].livePreview.length <= 140);
    assert.equal(result.content, '{"commandIntents":[]}');
    assert.equal(result.finishReason, 'stop');
});

test('流式 SSE 中断(含小写 stream_interrupted 兼容)时立即无错切换非流式完成决策，并缓存端点直连非流式', async (t) => {
    resetLlmEndpointHints();
    const calls = [];
    const encoder = new TextEncoder();
    t.mock.method(globalThis, 'fetch', async (_url, init) => {
        const body = JSON.parse(init.body);
        calls.push(Boolean(body.stream));
        if (body.stream) {
            return new Response(new ReadableStream({
                start(controller) {
                    controller.enqueue(encoder.encode(
                        `data: ${JSON.stringify({ error: { code: 'stream_interrupted', message: '上游流式连接中断。' } })}\n\n`,
                    ));
                    controller.close();
                },
            }), { headers: { 'content-type': 'text/event-stream' } });
        }
        return replyWithDecision();
    });

    try {
        const streamDropCfg = { ...mockConfig, model: 'stream-drop-model' };
        const first = await getAIActions(streamDropCfg, 'RETURN JSON');
        assert.deepEqual(first, { commandIntents: [] });
        assert.deepEqual(calls, [true, false]);

        const second = await getAIActions(streamDropCfg, 'RETURN JSON');
        assert.deepEqual(second, { commandIntents: [] });
        assert.deepEqual(calls, [true, false, false]);
    } finally {
        resetLlmEndpointHints();
    }
});

test('llmErrors 兼容大小写错误码并识别上游流式连接中断为可重试错误', () => {
    const lowerDrop = createTransportError('上游流式连接中断。', { code: 'stream_interrupted' });
    assert.equal(lowerDrop.code, LLM_ERROR_CODES.streamInterrupted);
    assert.equal(isRetryableTransportError(lowerDrop), true);

    const lowerTimeout = createTransportError('上游流式响应超时。', { code: 'timeout' });
    assert.equal(lowerTimeout.code, LLM_ERROR_CODES.timeout);
    assert.equal(isRetryableTransportError(lowerTimeout), true);
});

test('cleanAndExtractJson 支持剥离 think 标签、前后说明文案与字符串内花括号提取合法 JSON 对象', () => {
    const raw = '<think>分析局势 {不要误提取这里}</think>\n以下是本回合指令：\n{"reasoningSummary":"攻占 {北方} 要塞","commandIntents":[{"type":"ASSAULT"}]}\n请确认执行。';
    const cleaned = cleanAndExtractJson(raw);
    const parsed = JSON.parse(cleaned);
    assert.equal(parsed.reasoningSummary, '攻占 {北方} 要塞');
    assert.equal(parsed.commandIntents[0].type, 'ASSAULT');
});

test('同一端点首次 xhigh 被拒降级为 high 后，后续请求直接复用 high 不再重复报 400', async (t) => {
    resetLlmEndpointHints();
    const efforts = [];
    t.mock.method(globalThis, 'fetch', async (_url, init) => {
        const body = JSON.parse(init.body);
        efforts.push(body.reasoning_effort);
        if (efforts.length === 1) {
            return new Response(JSON.stringify({ error: { message: 'Unsupported reasoning_effort: xhigh' } }), {
                status: 400,
                headers: { 'content-type': 'application/json' },
            });
        }
        return replyWithDecision();
    });

    try {
        const cfg = { ...mockConfig, model: 'hint-cache-model' };
        await getAIActions(cfg, 'RETURN JSON');
        await getAIActions(cfg, 'RETURN JSON');
        assert.deepEqual(efforts, ['xhigh', 'high', 'high']);
    } finally {
        resetLlmEndpointHints();
    }
});

test('readOpenAICompatibleStream 在仅收到代理 : keep-alive 心跳且长时间无真实 data token 时按 streamIdleTimeoutMs 超时中断', async () => {
    const encoder = new TextEncoder();
    let timer = null;
    const stream = new ReadableStream({
        start(controller) {
            timer = setInterval(() => {
                try {
                    controller.enqueue(encoder.encode(': keep-alive\n\n'));
                } catch {
                    clearInterval(timer);
                }
            }, 10);
        },
        cancel() {
            if (timer) clearInterval(timer);
        },
    });
    const response = new Response(stream, { headers: { 'content-type': 'text/event-stream' } });
    await assert.rejects(
        readOpenAICompatibleStream(response, null, { streamIdleTimeoutMs: 45 }),
        { code: 'UPSTREAM_TIMEOUT' },
    );
    if (timer) clearInterval(timer);
});

test('HTTP 200 SSE 流内出现厂商临时错误事件（如 server_error / 服务繁忙）时自动保持流式重试并成功', async (t) => {
    resetLlmEndpointHints();
    const encoder = new TextEncoder();
    let calls = 0;
    t.mock.method(globalThis, 'fetch', async () => {
        calls += 1;
        if (calls === 1) {
            return new Response(new ReadableStream({
                start(controller) {
                    controller.enqueue(encoder.encode(
                        `data: ${JSON.stringify({ error: { code: 'server_error', message: '上游服务繁忙，请稍后重试' } })}\n\n`,
                    ));
                    controller.close();
                },
            }), { status: 200, headers: { 'content-type': 'text/event-stream' } });
        }
        return replyWithDecision();
    });

    try {
        const result = await getAIActions({ ...mockConfig, model: 'in-stream-vendor-err-model' }, 'RETURN JSON');
        assert.deepEqual(result, { commandIntents: [] });
        assert.equal(calls, 2);
    } finally {
        resetLlmEndpointHints();
    }
});

test('流内永久鉴权错误（如 invalid_api_key / 401）不会被误判为可重试错误', () => {
    const authErr = createTransportError('Invalid API key provided', {
        code: 'invalid_api_key',
        upstreamCode: 'invalid_api_key',
        status: 401,
        inStreamError: true,
    });
    assert.equal(isRetryableTransportError(authErr), false);

    const vendorBusy = createTransportError('服务繁忙，请稍后重试', {
        code: '50001',
        upstreamCode: '50001',
        inStreamError: true,
    });
    assert.equal(isRetryableTransportError(vendorBusy), true);
});
