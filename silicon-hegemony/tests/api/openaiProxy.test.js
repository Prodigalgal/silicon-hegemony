import test from 'node:test';
import assert from 'node:assert/strict';
import {
    SERVER_DEFAULT_CREDENTIAL_SENTINEL,
    buildHeaders,
    resolveProxyAuthToken,
    resolveServerApiKey,
} from '../../pages/api/llm/openai.js';

test('resolveProxyAuthToken 在没有独立 gateway key 时会直接使用 apiKey', () => {
    assert.equal(resolveProxyAuthToken('sk-gw-test.secret', ''), 'sk-gw-test.secret');
});

test('buildHeaders 在 gateway token 下会同时附带 Authorization 和 x-api-key', () => {
    const headers = buildHeaders('sk-gw-test.secret', '', {});

    assert.equal(headers.Authorization, 'Bearer sk-gw-test.secret');
    assert.equal(headers['x-api-key'], 'sk-gw-test.secret');
});

test('resolveServerApiKey 会用服务端默认 key 替换 sentinel', () => {
    const previous = globalThis.process.env.SILICON_HEGEMONY_DEFAULT_AI_API_KEY;
    globalThis.process.env.SILICON_HEGEMONY_DEFAULT_AI_API_KEY = 'sk-gw-default.secret';

    try {
        assert.equal(resolveServerApiKey(SERVER_DEFAULT_CREDENTIAL_SENTINEL), 'sk-gw-default.secret');
        assert.equal(resolveProxyAuthToken(SERVER_DEFAULT_CREDENTIAL_SENTINEL, ''), 'sk-gw-default.secret');
    } finally {
        if (previous === undefined) {
            delete globalThis.process.env.SILICON_HEGEMONY_DEFAULT_AI_API_KEY;
        } else {
            globalThis.process.env.SILICON_HEGEMONY_DEFAULT_AI_API_KEY = previous;
        }
    }
});
