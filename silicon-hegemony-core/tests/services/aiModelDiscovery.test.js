import assert from 'node:assert/strict';
import test from 'node:test';
import { discoverAiModels, getAiSetupIssue } from '../../src/services/aiModelDiscovery.js';
import {
    OPENAI_COMPATIBLE_PROVIDER,
    SERVER_DEFAULT_CREDENTIAL_SENTINEL,
    openAIEndpointUrl,
} from '../../src/services/aiProviders.js';
import { resetLlmTransportHints } from '../../src/services/llmProxyTransport.js';
import handler from '../../src/services/openAIProxyHandler.js';

function createResponse() {
    return {
        statusCode: null,
        body: null,
        status(code) {
            this.statusCode = code;
            return this;
        },
        json(value) {
            this.body = value;
        },
    };
}

test('同一个 Base URL 可用于探测与 Chat Completions', () => {
    const baseUrl = 'https://gateway.example/team/v1/chat/completions/?api-version=example';
    assert.equal(openAIEndpointUrl(baseUrl, 'models'), 'https://gateway.example/team/v1/models?api-version=example');
    assert.equal(openAIEndpointUrl(baseUrl, 'chat/completions'), 'https://gateway.example/team/v1/chat/completions?api-version=example');
    assert.throws(() => openAIEndpointUrl('file:///v1', 'models'));
});

test('模型探测默认由浏览器直连用户端点 GET /models，无需提前填写模型', async (t) => {
    resetLlmTransportHints();
    const fetch = t.mock.method(globalThis, 'fetch', async (url, init) => {
        assert.equal(url, 'https://gateway.example/v1/models');
        assert.equal(init.method, 'GET');
        assert.equal(init.headers.Authorization, 'Bearer test-key');
        return Response.json({
            data: [{ id: 'private:model-b' }, { id: ' org/model-a ' }, { id: 'org/model-a' }, {}],
        });
    });
    try {
        assert.deepEqual(await discoverAiModels({ baseUrl: 'https://gateway.example/v1', apiKey: 'test-key', model: '' }), [
            'org/model-a',
            'private:model-b',
        ]);
        assert.equal(fetch.mock.callCount(), 1);
    } finally {
        resetLlmTransportHints();
    }
});

test('模型探测在直连遇 CORS 拦截时自动回退无状态代理 POST /api/llm/openai', async (t) => {
    resetLlmTransportHints();
    const fetch = t.mock.method(globalThis, 'fetch', async (url, init) => {
        if (url === 'https://cors-models.example/v1/models') {
            throw new TypeError('Failed to fetch');
        }
        assert.match(url, /\/api\/llm\/openai$/);
        assert.equal(init.method, 'POST');
        const { operation, baseUrl, apiKey, payload } = JSON.parse(init.body);
        assert.equal(operation, 'models');
        assert.equal(baseUrl, 'https://cors-models.example/v1');
        assert.equal(apiKey, 'test-key');
        assert.equal(payload, undefined);
        return Response.json({ models: ['org/model-a', 'private:model-b'] });
    });
    try {
        assert.deepEqual(await discoverAiModels({ baseUrl: 'https://cors-models.example/v1', apiKey: 'test-key', model: '' }), [
            'org/model-a',
            'private:model-b',
        ]);
        assert.equal(fetch.mock.callCount(), 2);
    } finally {
        resetLlmTransportHints();
    }
});

test('模型代理使用 GET 和网关认证，并清理无效及重复的模型 ID', async (t) => {
    t.mock.method(globalThis, 'fetch', async (url, init) => {
        assert.equal(url, 'https://gateway.example/team/v1/models');
        assert.equal(init.method, 'GET');
        assert.equal(init.headers.Authorization, 'Bearer sk-gw-test');
        assert.equal(init.headers['x-api-key'], 'sk-gw-test');
        return Response.json({ data: [{ id: 'zeta' }, { id: ' alpha ' }, { id: 'alpha' }, {}, { id: 42 }] });
    });
    const res = createResponse();
    await handler({
        method: 'POST',
        body: { operation: 'models', baseUrl: 'https://gateway.example/team/v1', apiKey: 'sk-gw-test' },
    }, res);
    assert.equal(res.statusCode, 200);
    assert.deepEqual(res.body, { models: ['alpha', 'zeta'] });
});

test('服务端默认密钥只用于默认端点，非默认端点在请求前拒绝', async (t) => {
    const baseUrl = 'https://gateway.example/v1';
    const apiKey = SERVER_DEFAULT_CREDENTIAL_SENTINEL;
    const fetch = t.mock.method(globalThis, 'fetch');
    for (const operation of ['models', 'chat']) {
        const res = createResponse();
        await handler({ method: 'POST', body: { operation, baseUrl, apiKey, payload: {} } }, res);
        assert.equal(res.statusCode, 400);
    }
    assert.equal(fetch.mock.callCount(), 0);
    assert.equal(getAiSetupIssue({ baseUrl, apiKey, model: 'model' }, true), 'setup.needAiApiKey');
    assert.equal(getAiSetupIssue({ baseUrl, apiKey: 'test-key', model: '' }, true), 'setup.needAiModel');
    assert.equal(getAiSetupIssue({ baseUrl: OPENAI_COMPATIBLE_PROVIDER.baseUrl, apiKey, model: 'model' }, true), null);
});
