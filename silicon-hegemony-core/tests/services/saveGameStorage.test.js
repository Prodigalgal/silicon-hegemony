import test from 'node:test';
import assert from 'node:assert/strict';
import {
    TOTAL_WAR_SANDBOX_SCHEMA_VERSION,
    UNIT_ENTITY_TYPES,
} from '../../src/game/totalWarSandboxSchema.js';
import {
    SAVE_SLOT_IDS,
    buildSavePayload,
    deleteSaveSlot,
    readSaveSlots,
    sanitizeGameForLoad,
    writeSaveSlot,
} from '../../src/services/saveGameStorage.js';

import { AMMUNITION_RESOURCE_TYPES, RESOURCE_TYPES } from '../../src/game/economyResourceCatalog.js';

class MemoryStorage {
    items = new Map();

    getItem(key) {
        return this.items.get(key) ?? null;
    }

    setItem(key, value) {
        this.items.set(key, String(value));
    }
}

function createRootState() {
    return {
        game: {
            isPaused: false,
            mapMode: 'MILITARY',
            view: {
                selectedTerritory: 'territory_a',
            },
            game: {
                gameStatus: 'realtime_running',
                simulationTimeMs: 120000,
                isPaused: false,
                turn: { number: 3 },
                factions: {
                    faction_1: { id: 'faction_1', name: 'Player', isHuman: true },
                    faction_2: { id: 'faction_2', name: 'AI' },
                },
                territories: {
                    territory_a: { id: 'territory_a', owner: 'faction_1' },
                    territory_b: { id: 'territory_b', owner: 'faction_2' },
                },
                operations: {
                    op_1: { id: 'op_1', status: 'running' },
                },
                aiStates: {
                    faction_2: { factionId: 'faction_2', status: 'thinking', cooldownUntilMs: 0, startedThinkingAtMs: 1000 },
                },
                animationQueue: [{ key: 'transient' }],
            },
        },
    };
}

test('readSaveSlots 会返回固定 5 个本地槽位', () => {
    const storage = new MemoryStorage();
    const slots = readSaveSlots(storage);

    assert.deepEqual(Object.keys(slots), SAVE_SLOT_IDS);
    assert.equal(slots.slot_1.payload, null);
});

test('writeSaveSlot 会写入摘要、payload，并且 deleteSaveSlot 可清空槽位', () => {
    const storage = new MemoryStorage();
    const slot = writeSaveSlot({
        slotId: 'slot_2',
        name: '测试存档',
        state: createRootState(),
        language: 'zh',
        aiConfigurations: { faction_2: { model: 'gemma' } },
    }, storage);

    assert.equal(slot.name, '测试存档');
    assert.equal(slot.summary.day, 3);
    assert.equal(slot.summary.controlledCount, 1);
    assert.equal(slot.payload.game.animationQueue.length, 0);
    assert.equal(slot.payload.game.totalWarSandbox.schemaVersion, TOTAL_WAR_SANDBOX_SCHEMA_VERSION);
    assert.equal(slot.payload.ui.mapMode, 'MILITARY');
    assert.equal(slot.payload.aiConfigurations.faction_2.model, 'gemma');

    const reread = readSaveSlots(storage);
    assert.equal(reread.slot_2.name, '测试存档');

    const deleted = deleteSaveSlot('slot_2', storage);
    assert.equal(deleted.payload, null);
});

test('buildSavePayload 会保存暂停态 UI，并拒绝空游戏', () => {
    const payload = buildSavePayload({ state: createRootState(), language: 'en' });

    assert.equal(payload.language, 'en');
    assert.equal(payload.ui.isPaused, true);
    assert.equal(payload.ui.selectedTerritory, 'territory_a');

    assert.throws(() => buildSavePayload({ state: { game: { game: null } } }), /没有可保存/);
});

test('sanitizeGameForLoad 会清理动画队列并避免 thinking AI 残留', () => {
    const game = createRootState().game.game;
    const loaded = sanitizeGameForLoad(game);

    assert.equal(loaded.isPaused, true);
    assert.deepEqual(loaded.animationQueue, []);
    assert.equal(loaded.aiStates.faction_2.status, 'cooldown');
    assert.equal(loaded.aiStates.faction_2.startedThinkingAtMs, null);
    assert.ok(loaded.aiStates.faction_2.cooldownUntilMs >= loaded.simulationTimeMs + 1000);
    assert.equal(loaded.totalWarSandbox.schemaVersion, TOTAL_WAR_SANDBOX_SCHEMA_VERSION);
});

test('sanitizeGameForLoad 会迁移旧存档中的 totalWarSandbox 索引', () => {
    const game = createRootState().game.game;
    game.totalWarSandbox = {
        entities: {
            byId: {
                unit_1: {
                    id: 'unit_1',
                    type: UNIT_ENTITY_TYPES.MILITIA,
                    factionId: 'faction_1',
                    territoryId: 'territory_a',
                },
                broken: {
                    id: 'broken',
                    type: 'bad_type',
                    factionId: 'faction_1',
                    territoryId: 'territory_a',
                },
            },
            byTerritoryId: {
                territory_a: ['stale'],
            },
        },
    };

    const loaded = sanitizeGameForLoad(game);

    assert.equal(loaded.totalWarSandbox.schemaVersion, TOTAL_WAR_SANDBOX_SCHEMA_VERSION);
    assert.deepEqual(Object.keys(loaded.totalWarSandbox.entities.byId), ['unit_1']);
    assert.deepEqual(loaded.totalWarSandbox.entities.byTerritoryId.territory_a, ['unit_1']);
    assert.deepEqual(loaded.totalWarSandbox.entities.byFactionId.faction_1, ['unit_1']);
});

test('loading a pooled-ammunition save preserves its balance in era-appropriate bins once', () => {
    const game = createRootState().game.game;
    game.factions.faction_1.era = { index: 0 };
    game.factions.faction_2.era = { index: 3 };
    game.totalWarSandbox = {
        settlements: { byId: {
            early: { id: 'early', territoryId: 'territory_a', factionId: 'faction_1', storage: { ammunition: 10, food: 12 } },
            modern: { id: 'modern', territoryId: 'territory_b', factionId: 'faction_2', storage: { ammunition: 25.5 } },
        } },
    };
    const loaded = sanitizeGameForLoad(game);
    const { early, modern } = loaded.totalWarSandbox.settlements.byId;
    assert.equal(early.storage[RESOURCE_TYPES.ARROW_AMMUNITION], 6);
    assert.equal(early.storage[RESOURCE_TYPES.JAVELIN_AMMUNITION], 4);
    assert.equal(early.storage[RESOURCE_TYPES.BULLET_AMMUNITION], 0);
    assert.equal(early.storage.food, 12);
    assert.equal(modern.storage.ammunition, undefined);
    assert.ok(modern.storage[RESOURCE_TYPES.MISSILE_AMMUNITION] > 0);
    assert.equal(AMMUNITION_RESOURCE_TYPES.reduce((total, resource) => total + Math.round(modern.storage[resource] * 100), 0), 2550);
    assert.equal(game.totalWarSandbox.settlements.byId.modern.storage.ammunition, 25.5);
    assert.deepEqual(sanitizeGameForLoad(loaded).totalWarSandbox.settlements.byId.modern.storage, modern.storage);
});
