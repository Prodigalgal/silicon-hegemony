import test from 'node:test';
import assert from 'node:assert/strict';
import {
    AI_EXECUTION_MODES,
    OPENAI_COMPATIBLE_PROVIDER,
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

test('normalizeAiConfig 默认使用代码内置的 AI 端点配置', () => {
    const normalizedConfig = normalizeAiConfig({});

    assert.equal(normalizedConfig.model, OPENAI_COMPATIBLE_PROVIDER.defaultModel);
    assert.equal(normalizedConfig.baseUrl, OPENAI_COMPATIBLE_PROVIDER.baseUrl);
    assert.equal(normalizedConfig.apiKey, SERVER_DEFAULT_CREDENTIAL_SENTINEL);
    assert.equal(normalizedConfig.llmEnabled, true);
    assert.equal(normalizedConfig.aiExecutionMode, AI_EXECUTION_MODES.LLM);
    assert.equal(normalizedConfig.reasoningEffort, 'xhigh');
    assert.equal(normalizedConfig.timeoutSec, 360);
    assert.equal(normalizedConfig.timeoutMs, 360000);
});

test('normalizeAiConfig 支持自定义思考强度(max/off等)与超时秒数钳制', () => {
    const maxCfg = normalizeAiConfig({ reasoningEffort: 'max', timeoutSec: 480 });
    assert.equal(maxCfg.reasoningEffort, 'max');
    assert.equal(maxCfg.timeoutSec, 480);
    assert.equal(maxCfg.timeoutMs, 480000);

    const offCfg = normalizeAiConfig({ reasoningEffort: 'off', timeoutSec: 5 });
    assert.equal(offCfg.reasoningEffort, 'off');
    assert.equal(offCfg.timeoutSec, 15);
});

test('normalizeAiConfig 支持关闭 LLM 并切换到本地规则模式', () => {
    const normalizedConfig = normalizeAiConfig({
        llmEnabled: false,
        model: '',
        apiKey: '',
    });

    assert.equal(normalizedConfig.llmEnabled, false);
    assert.equal(normalizedConfig.aiExecutionMode, AI_EXECUTION_MODES.LOCAL_RULES);
});

test('normalizeAiConfig 会从旧 aiExecutionMode 恢复本地规则模式', () => {
    const normalizedConfig = normalizeAiConfig({
        aiExecutionMode: AI_EXECUTION_MODES.LOCAL_RULES,
    });

    assert.equal(normalizedConfig.llmEnabled, false);
    assert.equal(normalizedConfig.aiExecutionMode, AI_EXECUTION_MODES.LOCAL_RULES);
});
