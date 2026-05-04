/**
 * @file saveGameStorage.js
 * @description 本地实时制存档槽位服务。
 */

export const SAVE_STORAGE_KEY = 'SILICON_HEGEMONY_SAVE_SLOTS_V1';
export const SAVE_PAYLOAD_VERSION = 1;
export const SAVE_SLOT_COUNT = 5;

export const SAVE_SLOT_IDS = Array.from({ length: SAVE_SLOT_COUNT }, (_, index) => `slot_${index + 1}`);

function getDefaultStorage() {
    if (typeof window === 'undefined') {
        return null;
    }

    return window.localStorage ?? null;
}

function cloneJson(value) {
    if (value === undefined) {
        return undefined;
    }

    return JSON.parse(JSON.stringify(value));
}

function normalizeStorageShape(rawValue) {
    const rawSlots = rawValue && typeof rawValue === 'object' ? rawValue.slots : null;
    const slots = {};

    SAVE_SLOT_IDS.forEach((slotId) => {
        const slot = rawSlots?.[slotId] ?? null;
        slots[slotId] = slot && typeof slot === 'object'
            ? {
                id: slotId,
                name: slot.name || `Slot ${slotId.replace('slot_', '')}`,
                savedAt: slot.savedAt || null,
                summary: slot.summary || null,
                payloadVersion: slot.payloadVersion || SAVE_PAYLOAD_VERSION,
                payload: slot.payload || null,
            }
            : {
                id: slotId,
                name: `Slot ${slotId.replace('slot_', '')}`,
                savedAt: null,
                summary: null,
                payloadVersion: SAVE_PAYLOAD_VERSION,
                payload: null,
            };
    });

    return {
        version: SAVE_PAYLOAD_VERSION,
        slots,
    };
}

export function readSaveSlots(storage = getDefaultStorage()) {
    if (!storage) {
        return normalizeStorageShape(null).slots;
    }

    try {
        const raw = storage.getItem(SAVE_STORAGE_KEY);
        if (!raw) {
            return normalizeStorageShape(null).slots;
        }

        return normalizeStorageShape(JSON.parse(raw)).slots;
    } catch (error) {
        console.warn('[警告][SaveGameStorage] 存档读取失败，已返回空槽位。', error);
        return normalizeStorageShape(null).slots;
    }
}

function persistSlots(slots, storage = getDefaultStorage()) {
    if (!storage) {
        return;
    }

    storage.setItem(SAVE_STORAGE_KEY, JSON.stringify({
        version: SAVE_PAYLOAD_VERSION,
        slots,
    }));
}

export function getSaveSlot(slotId, storage = getDefaultStorage()) {
    const slots = readSaveSlots(storage);
    return slots[slotId] ?? null;
}

export function sanitizeGameForSave(game) {
    if (!game) {
        return null;
    }

    const cloned = cloneJson(game);
    cloned.animationQueue = [];
    cloned.isPaused = true;
    return cloned;
}

export function sanitizeGameForLoad(game) {
    const cloned = sanitizeGameForSave(game);
    if (!cloned) {
        return null;
    }

    const simulationTimeMs = cloned.simulationTimeMs ?? 0;
    Object.values(cloned.aiStates ?? {}).forEach((aiState) => {
        if (aiState.status === 'thinking' || aiState.status === 'ready') {
            aiState.status = 'cooldown';
            aiState.cooldownUntilMs = Math.max(aiState.cooldownUntilMs ?? 0, simulationTimeMs + 1000);
            aiState.startedThinkingAtMs = null;
        }
    });

    return cloned;
}

export function buildSaveSummary(game) {
    const factions = Object.values(game?.factions ?? {});
    const territories = Object.values(game?.territories ?? {});
    const humanFaction = factions.find((faction) => faction.isHuman) ?? factions[0] ?? null;
    const controlledCount = humanFaction
        ? territories.filter((territory) => territory.owner === humanFaction.id).length
        : 0;
    const activeOps = Object.values(game?.operations ?? {})
        .filter((operation) => operation.status === 'running' || operation.status === 'queued')
        .length;

    return {
        day: game?.turn?.number ?? 1,
        factionName: humanFaction?.name ?? '',
        factionCount: factions.length,
        controlledCount,
        activeOps,
        gameStatus: game?.gameStatus ?? 'unknown',
    };
}

export function buildSavePayload({ state, language = 'zh', aiConfigurations = {} }) {
    const gameSlice = state?.game ?? {};
    const game = sanitizeGameForSave(gameSlice.game);

    if (!game) {
        throw new Error('当前没有可保存的游戏。');
    }

    return {
        payloadVersion: SAVE_PAYLOAD_VERSION,
        savedAt: new Date().toISOString(),
        language,
        game,
        ui: {
            isPaused: true,
            mapMode: gameSlice.mapMode ?? 'POLITICAL',
            selectedTerritory: gameSlice.view?.selectedTerritory ?? null,
        },
        aiConfigurations: cloneJson(aiConfigurations ?? {}),
    };
}

export function writeSaveSlot({ slotId, name, state, language, aiConfigurations }, storage = getDefaultStorage()) {
    if (!SAVE_SLOT_IDS.includes(slotId)) {
        throw new Error(`无效存档槽位: ${slotId}`);
    }

    const payload = buildSavePayload({ state, language, aiConfigurations });
    const slots = readSaveSlots(storage);
    const slot = {
        id: slotId,
        name: name?.trim() || slots[slotId]?.name || `Slot ${slotId.replace('slot_', '')}`,
        savedAt: payload.savedAt,
        summary: buildSaveSummary(payload.game),
        payloadVersion: SAVE_PAYLOAD_VERSION,
        payload,
    };

    slots[slotId] = slot;
    persistSlots(slots, storage);
    return slot;
}

export function deleteSaveSlot(slotId, storage = getDefaultStorage()) {
    if (!SAVE_SLOT_IDS.includes(slotId)) {
        throw new Error(`无效存档槽位: ${slotId}`);
    }

    const slots = readSaveSlots(storage);
    slots[slotId] = {
        id: slotId,
        name: `Slot ${slotId.replace('slot_', '')}`,
        savedAt: null,
        summary: null,
        payloadVersion: SAVE_PAYLOAD_VERSION,
        payload: null,
    };
    persistSlots(slots, storage);
    return slots[slotId];
}
