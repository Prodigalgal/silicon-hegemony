const IDENTITY_STORAGE_KEY = 'silicon_hegemony_mp_identity_v1';

const LOCAL_AI_KEYS_STORAGE_KEY = 'silicon_hegemony_mp_local_ai_v1';

export function readStoredIdentity() {
    if (typeof window === 'undefined' || !window.localStorage) {
        return { playerId: null, playerToken: null, playerName: null };
    }
    try {
        const raw = window.localStorage.getItem(IDENTITY_STORAGE_KEY);
        if (!raw) return { playerId: null, playerToken: null, playerName: null };
        const parsed = JSON.parse(raw);
        return {
            playerId: typeof parsed?.playerId === 'string' && parsed.playerId ? parsed.playerId : null,
            playerToken: typeof parsed?.playerToken === 'string' && parsed.playerToken ? parsed.playerToken : null,
            playerName: typeof parsed?.playerName === 'string' && parsed.playerName ? parsed.playerName : null,
        };
    } catch {
        return { playerId: null, playerToken: null, playerName: null };
    }
}

export function saveStoredIdentity({ playerId, playerToken, playerName }) {
    if (typeof window === 'undefined' || !window.localStorage) return;
    try {
        window.localStorage.setItem(IDENTITY_STORAGE_KEY, JSON.stringify({
            playerId: playerId || null,
            playerToken: playerToken || null,
            playerName: playerName || null,
        }));
    } catch {
        // ignore storage quota errors
    }
}

export function readLocalPlayerAiSecrets() {
    if (typeof window === 'undefined' || !window.localStorage) {
        return { byFactionId: {}, defaultConfig: {} };
    }
    try {
        const raw = window.localStorage.getItem(LOCAL_AI_KEYS_STORAGE_KEY);
        if (!raw) return { byFactionId: {}, defaultConfig: {} };
        const parsed = JSON.parse(raw);
        return {
            byFactionId: parsed?.byFactionId && typeof parsed.byFactionId === 'object' ? parsed.byFactionId : {},
            defaultConfig: parsed?.defaultConfig && typeof parsed.defaultConfig === 'object' ? parsed.defaultConfig : {},
        };
    } catch {
        return { byFactionId: {}, defaultConfig: {} };
    }
}

export function saveLocalPlayerAiSecret(factionId, secretPatch = {}) {
    if (typeof window === 'undefined' || !window.localStorage) return readLocalPlayerAiSecrets();
    const current = readLocalPlayerAiSecrets();
    const next = {
        defaultConfig: { ...current.defaultConfig },
        byFactionId: { ...current.byFactionId },
    };
    const sanitized = {};
    if (typeof secretPatch.apiKey === 'string') sanitized.apiKey = secretPatch.apiKey.trim();
    if (typeof secretPatch.baseUrl === 'string') sanitized.baseUrl = secretPatch.baseUrl.trim();
    if (typeof secretPatch.model === 'string') sanitized.model = secretPatch.model.trim();
    if (typeof secretPatch.providerId === 'string') sanitized.providerId = secretPatch.providerId.trim();
    if (typeof secretPatch.aiExecutionMode === 'string') sanitized.aiExecutionMode = secretPatch.aiExecutionMode.trim();
    if (typeof secretPatch.mcpToken === 'string') sanitized.mcpToken = secretPatch.mcpToken.trim();
    if (typeof secretPatch.mcpBridgeId === 'string') sanitized.mcpBridgeId = secretPatch.mcpBridgeId.trim();
    if (typeof secretPatch.mcpBridgeSecret === 'string') sanitized.mcpBridgeSecret = secretPatch.mcpBridgeSecret.trim();
    if (Number.isFinite(Number(secretPatch.mcpExpiresAtMs))) sanitized.mcpExpiresAtMs = Number(secretPatch.mcpExpiresAtMs);
    if (typeof secretPatch.reasoningEffort === 'string') sanitized.reasoningEffort = secretPatch.reasoningEffort;
    if (Number.isFinite(Number(secretPatch.timeoutSec))) sanitized.timeoutSec = Number(secretPatch.timeoutSec);

    if (factionId) {
        next.byFactionId[factionId] = { ...(next.byFactionId[factionId] || {}), ...sanitized };
    } else {
        next.defaultConfig = { ...next.defaultConfig, ...sanitized };
    }
    try {
        window.localStorage.setItem(LOCAL_AI_KEYS_STORAGE_KEY, JSON.stringify(next));
    } catch {
        // ignore storage quota errors
    }
    return next;
}
