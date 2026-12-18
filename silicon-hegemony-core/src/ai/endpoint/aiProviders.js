/* global process */
/**
 * @file aiProviders.js
 * @description 统一维护单一 OpenAI-Compatible 配置与旧配置兼容逻辑。
 */

export const SERVER_DEFAULT_CREDENTIAL_SENTINEL = '__SERVER_DEFAULT__';
const LEGACY_SERVER_DEFAULT_SENTINEL = '__LEGACY_SERVER_DEFAULT__';
const RETIRED_DEFAULT_LENGTH = 39;
const RETIRED_DEFAULT_FINGERPRINT = 0x58d0a13b8dc9f6fbn;

export const AI_EXECUTION_MODES = {
    LLM: 'llm',
    MCP_TOKEN: 'mcp_token',
    LOCAL_RULES: 'local_rules',
};

export function isMcpTokenMode(rawConfig = {}) {
    return rawConfig?.aiExecutionMode === AI_EXECUTION_MODES.MCP_TOKEN;
}

export const AI_REASONING_EFFORT_LEVELS = Object.freeze(['off', 'low', 'medium', 'high', 'xhigh', 'max']);
export const DEFAULT_AI_REASONING_EFFORT = 'xhigh';
export const DEFAULT_AI_TIMEOUT_SEC = 360;
export const MIN_AI_TIMEOUT_SEC = 15;
export const MAX_AI_TIMEOUT_SEC = 1800;

export function normalizeReasoningEffort(value) {
    const clean = `${value || ''}`.trim().toLowerCase();
    if (AI_REASONING_EFFORT_LEVELS.includes(clean)) {
        return clean;
    }
    if (clean === 'disabled' || clean === 'none') {
        return 'off';
    }
    return DEFAULT_AI_REASONING_EFFORT;
}

export function normalizeAiTimeoutSec(value) {
    const numeric = Number(value);
    if (!Number.isFinite(numeric) || numeric <= 0) {
        return DEFAULT_AI_TIMEOUT_SEC;
    }
    return Math.max(MIN_AI_TIMEOUT_SEC, Math.min(MAX_AI_TIMEOUT_SEC, Math.round(numeric)));
}

// 默认端点可在构建时通过 NEXT_PUBLIC_* 覆盖；浏览器端只持有 sentinel，真实 key 由 Next API proxy 从服务端环境变量解析。
const DEFAULT_AI_BASE_URL = `${process.env.NEXT_PUBLIC_SILICON_HEGEMONY_AI_BASE_URL || 'https://sub2api.mnnu.eu.org:60443/v1'}`.trim()
    || 'https://sub2api.mnnu.eu.org:60443/v1';
const DEFAULT_AI_MODEL = `${process.env.NEXT_PUBLIC_SILICON_HEGEMONY_AI_MODEL || 'deepseek-v4.1-flash'}`.trim()
    || 'deepseek-v4.1-flash';

export const OPENAI_COMPATIBLE_PROVIDER = {
    id: 'openai_compatible',
    label: 'OpenAI-Compatible',
    protocol: 'openai',
    apiKeyLabel: 'API Key / Gateway Client Token',
    defaultModel: DEFAULT_AI_MODEL,
    defaultApiKey: SERVER_DEFAULT_CREDENTIAL_SENTINEL,
    models: [DEFAULT_AI_MODEL, 'gemma-4-26b-a4b-it', 'gpt-4.1-mini', 'gpt-4o-mini', 'gpt-4.1'],
    baseUrl: DEFAULT_AI_BASE_URL,
    supportsCustomBaseUrl: true,
    supportsJsonResponseFormat: false,
    // 部分推理型模型（如 deepseek-v4.1-flash）默认先输出 reasoning_content，会显著拖长决策延迟并挤占 max_tokens。
    // 战略决策只需要最终 JSON，因此默认请求关闭思考；不支持该字段的服务端会忽略它。
    supportsReasoningControl: true,
    placeholder: `默认使用 ${DEFAULT_AI_MODEL}，也可填写兼容 OpenAI Chat Completions 的模型名称。`,
    baseUrlPlaceholder: DEFAULT_AI_BASE_URL,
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

export function openAIEndpointUrl(baseUrl, resource) {
    const url = new URL(baseUrl);
    if (!['http:', 'https:'].includes(url.protocol) || url.username || url.password || url.hash) {
        throw new Error('Base URL 必须是有效的 HTTP(S) 接口地址。');
    }
    const root = url.pathname.replace(/\/+$/, '').replace(/\/(?:chat\/completions|models)$/, '');
    url.pathname = `${root}/${resource}`;
    return url.href;
}

export function allowsServerDefaultCredential(baseUrl) {
    try {
        return openAIEndpointUrl(baseUrl, 'models') === openAIEndpointUrl(DEFAULT_AI_BASE_URL, 'models');
    } catch {
        return false;
    }
}

function matchesRetiredDefault(key) {
    if (key.length !== RETIRED_DEFAULT_LENGTH) return false;
    // Identify the retired default in older saves without embedding its value.
    let hash = 0xcbf29ce484222325n;
    for (let i = 0; i < key.length; i += 1) {
        hash = BigInt.asUintN(64, (hash ^ BigInt(key.charCodeAt(i))) * 0x100000001b3n);
    }
    return hash === RETIRED_DEFAULT_FINGERPRINT;
}

export function hasExplicitAiCredential(apiKey) {
    const key = String(apiKey ?? '').trim();
    return Boolean(key && key !== SERVER_DEFAULT_CREDENTIAL_SENTINEL
        && key !== LEGACY_SERVER_DEFAULT_SENTINEL && !matchesRetiredDefault(key));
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
    const requestedMode = `${rawConfig.aiExecutionMode || ''}`.trim().toLowerCase();
    let aiExecutionMode;
    if (requestedMode === AI_EXECUTION_MODES.MCP_TOKEN) {
        aiExecutionMode = AI_EXECUTION_MODES.MCP_TOKEN;
    } else if (rawConfig.llmEnabled === false || requestedMode === AI_EXECUTION_MODES.LOCAL_RULES) {
        aiExecutionMode = AI_EXECUTION_MODES.LOCAL_RULES;
    } else {
        aiExecutionMode = AI_EXECUTION_MODES.LLM;
    }
    const llmEnabled = aiExecutionMode === AI_EXECUTION_MODES.LLM;
    const reasoningEffort = normalizeReasoningEffort(rawConfig.reasoningEffort ?? rawConfig.thinkingIntensity);
    const timeoutSec = normalizeAiTimeoutSec(
        rawConfig.timeoutSec ?? (Number.isFinite(Number(rawConfig.timeoutMs)) ? Number(rawConfig.timeoutMs) / 1000 : undefined),
    );

    return {
        ...rawConfig,
        providerId,
        llmEnabled,
        aiExecutionMode,
        model: normalizedModel,
        baseUrl: normalizedBaseUrl,
        apiKey: normalizedCredential && !hasExplicitAiCredential(normalizedCredential)
            ? SERVER_DEFAULT_CREDENTIAL_SENTINEL : normalizedCredential,
        gatewayClientKey: rawConfig.gatewayClientKey || rawConfig.clientKey || '',
        mcpToken: typeof rawConfig.mcpToken === 'string' ? rawConfig.mcpToken.trim() : '',
        mcpBridgeId: typeof rawConfig.mcpBridgeId === 'string' ? rawConfig.mcpBridgeId.trim() : '',
        mcpBridgeSecret: typeof rawConfig.mcpBridgeSecret === 'string' ? rawConfig.mcpBridgeSecret.trim() : '',
        mcpExpiresAtMs: Number.isFinite(Number(rawConfig.mcpExpiresAtMs)) ? Number(rawConfig.mcpExpiresAtMs) : 0,
        serviceType: aiExecutionMode === AI_EXECUTION_MODES.MCP_TOKEN
            ? 'MCP Token'
            : OPENAI_COMPATIBLE_PROVIDER.label,
        customModelName: normalizedModel,
        reasoningEffort,
        timeoutSec,
        timeoutMs: timeoutSec * 1000,
    };
}
