/**
 * @file aiProviders.js
 * @description 统一维护单一 OpenAI-Compatible 配置与旧配置兼容逻辑。
 */

export const SERVER_DEFAULT_CREDENTIAL_SENTINEL = '__LEGACY_SERVER_DEFAULT__';

export const OPENAI_COMPATIBLE_PROVIDER = {
    id: 'openai_compatible',
    label: 'OpenAI-Compatible',
    protocol: 'openai',
    apiKeyLabel: 'API Key / Gateway Client Token',
    defaultModel: 'gemma-4-26b-a4b-it',
    defaultApiKey: SERVER_DEFAULT_CREDENTIAL_SENTINEL,
    models: ['gemma-4-26b-a4b-it', 'gpt-4.1-mini', 'gpt-4o-mini', 'gpt-4.1'],
    baseUrl: 'https://ai.mnnu.eu.org/v1',
    supportsCustomBaseUrl: true,
    supportsJsonResponseFormat: false,
    placeholder: '默认使用 gemma-4-26b-a4b-it，也可填写兼容 OpenAI Chat Completions 的模型名称。',
    baseUrlPlaceholder: 'https://ai.mnnu.eu.org/v1',
    baseUrlHelperText: '默认使用本地配置的 OpenAI-compatible 网关，也支持替换为其他兼容服务。',
};

const LEGACY_PROVIDER_IDS = new Set(['openai', 'custom_openai', OPENAI_COMPATIBLE_PROVIDER.id]);

const LEGACY_SERVICE_TYPES = new Set([
    'OpenAI',
    'OpenAI-Compatible',
    'OpenAI-Compatible Proxy',
    'Google Gemini',
    'Anthropic Claude',
]);

export function getProviderById() {
    return OPENAI_COMPATIBLE_PROVIDER;
}

export function getProviderLabel() {
    return OPENAI_COMPATIBLE_PROVIDER.label;
}

export function getModelIdentifier(config) {
    return normalizeAiConfig(config).model;
}

export function normalizeAiConfig(rawConfig = {}) {
    const incomingProviderId = rawConfig.providerId;
    const providerId = LEGACY_PROVIDER_IDS.has(incomingProviderId)
        || LEGACY_SERVICE_TYPES.has(rawConfig.serviceType)
        ? OPENAI_COMPATIBLE_PROVIDER.id
        : OPENAI_COMPATIBLE_PROVIDER.id;

    const normalizedModel = `${rawConfig.model || rawConfig.customModelName || OPENAI_COMPATIBLE_PROVIDER.defaultModel}`.trim()
        || OPENAI_COMPATIBLE_PROVIDER.defaultModel;

    const normalizedBaseUrl = `${rawConfig.baseUrl || OPENAI_COMPATIBLE_PROVIDER.baseUrl}`.trim()
        || OPENAI_COMPATIBLE_PROVIDER.baseUrl;
    const normalizedCredential = `${rawConfig.apiKey || rawConfig.gatewayClientKey || rawConfig.clientKey || OPENAI_COMPATIBLE_PROVIDER.defaultApiKey || ''}`.trim();

    return {
        ...rawConfig,
        providerId,
        model: normalizedModel,
        baseUrl: normalizedBaseUrl,
        apiKey: normalizedCredential,
        gatewayClientKey: rawConfig.gatewayClientKey || rawConfig.clientKey || '',
        serviceType: OPENAI_COMPATIBLE_PROVIDER.label,
        customModelName: normalizedModel,
    };
}
