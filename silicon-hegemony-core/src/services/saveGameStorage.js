/**
 * @file saveGameStorage.js
 * @description 本地实时制存档槽位服务。
 */

import { AMMUNITION_RESOURCE_TYPES, divideAmmunitionBudget, RESOURCE_TYPES } from '../game/economyResourceCatalog.js';
import { getFactionEraIndex } from '../game/eras/eraIndex.js';
import { getTechnologyProfile } from '../game/technologyCatalog.js';
import { normalizeFactionTechnologyState } from '../game/technologySystem.js';
import { normalizeTotalWarSandboxState } from '../game/totalWarSandboxSchema.js';
import { retirePixelGroundFormations } from '../game/formations/retirePixelGroundFormations.js';
import { normalizeAiControlSwitches } from '../ai/policy/aiControlSwitches.js';
import { snapshotBattlefieldForState } from '../game/battlefield/battlefieldRegistry.js';
import { accessIndexedSaveSlots } from './indexedSaveSlots.js';
import { getLocalSimulationController } from './localSimulationBridge.js';

export const SAVE_STORAGE_KEY = 'SILICON_HEGEMONY_SAVE_SLOTS_V1';
export const SAVE_PAYLOAD_VERSION = 2;
export const SAVE_SLOT_COUNT = 5;

export const SAVE_SLOT_IDS = Array.from({ length: SAVE_SLOT_COUNT }, (_, index) => `slot_${index + 1}`);

function getDefaultStorage() {
    if (typeof window === 'undefined') {
        return null;
    }

    return window.localStorage ?? null;
}

function legacyStorage(storage) {
    return storage === undefined ? getDefaultStorage() : storage;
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
                summary: readStoredSlotSummary(slot),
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

function readLegacySaveSlots(storage) {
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

function accessBrowserSlots(mode, run) {
    return accessIndexedSaveSlots(() => readLegacySaveSlots(getDefaultStorage()), mode, run);
}

function usesIndexedDB(storage) {
    return storage === undefined && typeof window !== 'undefined' && Boolean(window.indexedDB);
}

export function readSaveSlots(storage) {
    if (!usesIndexedDB(storage)) return readLegacySaveSlots(legacyStorage(storage));
    return accessBrowserSlots('readonly', (store, done) => {
        const request = store.getAll();
        request.onsuccess = () => {
            const slots = Object.fromEntries(request.result.map((slot) => [slot.id, slot]));
            done(normalizeStorageShape({ slots }).slots);
        };
    });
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

export function getSaveSlot(slotId, storage) {
    if (!SAVE_SLOT_IDS.includes(slotId)) return null;
    if (!usesIndexedDB(storage)) return readLegacySaveSlots(legacyStorage(storage))[slotId];
    return accessBrowserSlots('readonly', (store, done) => {
        const request = store.get(slotId);
        request.onsuccess = () => {
            const slot = request.result;
            done(normalizeStorageShape(slot ? { slots: { [slotId]: slot } } : null).slots[slotId]);
        };
    });
}

function migrateLegacySettlementAmmunition(game) {
    const settlements = game.totalWarSandbox?.settlements;
    for (const town of Object.values(settlements?.byId ?? settlements ?? {})) {
        const stock = town?.storage;
        const pooled = stock?.[RESOURCE_TYPES.AMMUNITION];
        if (!Number.isFinite(pooled) || pooled <= 0) continue;
        // A save with typed stock already records its authoritative balances.
        if (AMMUNITION_RESOURCE_TYPES.some(resource => stock[resource] > 0)) continue;
        const owner = town.factionId ?? game.territories?.[town.territoryId]?.owner;
        Object.assign(stock, divideAmmunitionBudget(pooled, getFactionEraIndex(game.factions?.[owner])));
    }
}

export function sanitizeGameForSave(game) {
    if (!game) {
        return null;
    }

    const cloned = cloneJson(game);
    delete cloned.battlefieldSnapshot;
    cloned.animationQueue = [];
    cloned.isPaused = true;
    migrateLegacySettlementAmmunition(cloned);
    cloned.totalWarSandbox = normalizeTotalWarSandboxState(cloned.totalWarSandbox);
    // 旧存档没有 aiControls 字段，显式补齐为默认全开，避免读档后门控行为漂移。
    cloned.aiControls = normalizeAiControlSwitches(cloned.aiControls);
    Object.values(cloned.aiStates ?? {}).forEach((aiState) => {
        delete aiState.aiComputeReadiness;
    });
    return cloned;
}

export function sanitizeGameForLoad(game) {
    const cloned = sanitizeGameForSave(game);
    if (!cloned) {
        return null;
    }
    retirePixelGroundFormations(cloned);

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

function buildSavedResearchSummary(faction) {
    if (!faction?.isHuman || !faction.technology) return null;
    const research = normalizeFactionTechnologyState(faction.technology);
    const current = research.researching;
    const profile = getTechnologyProfile(current?.technologyId);
    return {
        completed: research.completed.length,
        unlocked: research.unlocked.length,
        current: profile ? { nameKey:profile.nameKey,
            percent: Math.min(100,Math.max(0,Math.round(current.progress * 100 / Math.max(1,profile.cost)))) } : null,
    };
}

function readStoredSlotSummary(slot) {
    const game = slot.payload?.game;
    if (!game) return slot.summary || null;
    if (!slot.summary) return buildSaveSummary(game);
    // Keep other saved metadata; upgrade a legacy, cached technology badge
    // on read without writing the slot or hydrating the battlefield.
    const summary = { ...slot.summary };
    const research = buildSavedResearchSummary(Object.values(game.factions ?? {}).find(faction => faction.isHuman));
    if (research) summary.technology = research;
    else delete summary.technology;
    return summary;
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

    const technology = buildSavedResearchSummary(humanFaction);
    return {
        ...(technology ? { technology } : {}),
        day: game?.turn?.number ?? 1,
        factionName: humanFaction?.name ?? '',
        factionCount: factions.length,
        controlledCount,
        activeOps,
        gameStatus: game?.gameStatus ?? 'unknown',
    };
}

export function buildSavePayload({ state, language = 'zh', aiConfigurations = {}, battlefieldCheckpoint }) {
    const gameSlice = state?.game ?? {};
    const game = sanitizeGameForSave(gameSlice.game);

    if (!game) {
        throw new Error('当前没有可保存的游戏。');
    }
    const battlefield = battlefieldCheckpoint !== undefined ? battlefieldCheckpoint : snapshotBattlefieldForState(gameSlice.game);
    if (game.pixelSandboxEnabled && game.campaignMap && !battlefield) {
        throw new Error('战场尚未就绪，请重试保存。');
    }

    return {
        payloadVersion: SAVE_PAYLOAD_VERSION,
        savedAt: new Date().toISOString(),
        language,
        game,
        battlefield,
        ui: {
            isPaused: true,
            mapMode: gameSlice.mapMode ?? 'POLITICAL',
            selectedTerritory: gameSlice.view?.selectedTerritory ?? null,
        },
        aiConfigurations: cloneJson(aiConfigurations ?? {}),
    };
}

export function writeSaveSlot(options, storage) {
    const { state } = options;
    const owner = !state?.room?.isOnline && getLocalSimulationController(state?.game?.game?.battlefieldSessionId);
    if (!owner) return writePreparedSaveSlot(options, storage);
    // The renderer interpolates a disposable copy, never serialize that copy into the player's save.
    return owner.save().then(({ game, battlefield }) => writePreparedSaveSlot({
        ...options, state: { ...state, game: { ...state.game, game } }, battlefieldCheckpoint: battlefield,
    }, storage));
}

function writePreparedSaveSlot({ slotId, name, state, language, aiConfigurations, battlefieldCheckpoint }, storage) {
    if (!SAVE_SLOT_IDS.includes(slotId)) {
        throw new Error(`无效存档槽位: ${slotId}`);
    }

    const payload = buildSavePayload({ state, language, aiConfigurations, battlefieldCheckpoint });
    const makeSlot = (previousSlot) => ({
        id: slotId,
        name: name?.trim() || previousSlot?.name || 'Slot ' + slotId.replace('slot_', ''),
        savedAt: payload.savedAt,
        summary: buildSaveSummary(payload.game),
        payloadVersion: SAVE_PAYLOAD_VERSION,
        payload,
    });
    if (usesIndexedDB(storage)) {
        return accessBrowserSlots('readwrite', (store, done) => {
            const request = store.get(slotId);
            request.onsuccess = () => {
                const slot = makeSlot(request.result);
                store.put(slot);
                done(slot);
            };
        });
    }

    const storageAdapter = legacyStorage(storage);
    const slots = readLegacySaveSlots(storageAdapter);
    const slot = makeSlot(slots[slotId]);
    slots[slotId] = slot;
    persistSlots(slots, storageAdapter);
    return slot;
}

export function deleteSaveSlot(slotId, storage) {
    if (!SAVE_SLOT_IDS.includes(slotId)) {
        throw new Error(`无效存档槽位: ${slotId}`);
    }

    const emptySlot = normalizeStorageShape(null).slots[slotId];
    if (usesIndexedDB(storage)) {
        return accessBrowserSlots('readwrite', (store, done) => {
            store.delete(slotId);
            done(emptySlot);
        });
    }
    const storageAdapter = legacyStorage(storage);
    const slots = readLegacySaveSlots(storageAdapter);
    slots[slotId] = emptySlot;
    persistSlots(slots, storageAdapter);
    return emptySlot;
}
