import test from 'node:test';
import assert from 'node:assert/strict';
import {
    SERVER_DEFAULT_CREDENTIAL_SENTINEL,
    normalizeAiConfig,
} from '../../src/services/aiProviders.js';

test('normalizeAiConfig 会把旧 clientKey 兼容归并到单一 apiKey 字段', () => {
    const normalizedConfig = normalizeAiConfig({
        model: 'gpt-4.1-mini',
        baseUrl: 'https://example.com/v1',
        clientKey: 'sk-gw-test.secret',
    });

    assert.equal(normalizedConfig.apiKey, 'sk-gw-test.secret');
    assert.equal(normalizedConfig.gatewayClientKey, 'sk-gw-test.secret');
});

test('normalizeAiConfig 默认使用本地服务端 AI 网关配置', () => {
    const normalizedConfig = normalizeAiConfig({});

    assert.equal(normalizedConfig.model, 'gemma-4-26b-a4b-it');
    assert.equal(normalizedConfig.baseUrl, 'https://ai.mnnu.eu.org/v1');
    assert.equal(normalizedConfig.apiKey, SERVER_DEFAULT_CREDENTIAL_SENTINEL);
});
