import {
    allowsServerDefaultCredential,
    hasExplicitAiCredential,
    isMcpTokenMode,
    normalizeAiConfig,
    openAIEndpointUrl,
} from './aiProviders.js';
import { getOpenAIProxyPath, requestJson } from './llmProxyTransport.js';

export function canUseAiEndpoint(rawConfig, hasServerDefaultKey) {
    if (isMcpTokenMode(rawConfig)) {
        return true;
    }
    const { apiKey, baseUrl, gatewayClientKey } = normalizeAiConfig(rawConfig);
    try {
        openAIEndpointUrl(rawConfig.baseUrl, 'models');
    } catch {
        return false;
    }
    return hasExplicitAiCredential(apiKey) || hasExplicitAiCredential(gatewayClientKey)
        || (hasServerDefaultKey && allowsServerDefaultCredential(baseUrl));
}

export function getAiSetupIssue(config, hasServerDefaultKey) {
    if (isMcpTokenMode(config)) return null;
    if (!String(config.baseUrl ?? '').trim()) return 'setup.needAiBaseUrl';
    try {
        openAIEndpointUrl(config.baseUrl, 'models');
    } catch {
        return 'setup.invalidAiBaseUrl';
    }
    if (!canUseAiEndpoint(config, hasServerDefaultKey)) return 'setup.needAiApiKey';
    if (!String(config.model ?? '').trim()) return 'setup.needAiModel';
    return null;
}

export async function hasDefaultAiCredential(signal) {
    const response = await fetch(getOpenAIProxyPath(), { signal, cache: 'no-store' });
    return response.ok && (await response.json()).hasServerDefaultKey === true;
}

export async function discoverAiModels(rawConfig, { signal } = {}) {
    const { baseUrl, apiKey, gatewayClientKey } = normalizeAiConfig(rawConfig);
    const response = await requestJson(
        { operation: 'models', baseUrl, apiKey, gatewayClientKey },
        { timeoutMs: 15_000, signal },
    );
    if (!Array.isArray(response?.models)) {
        throw new Error('Invalid model list response.');
    }

    return response.models;
}
