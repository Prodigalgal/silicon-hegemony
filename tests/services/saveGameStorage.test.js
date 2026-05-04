import test from 'node:test';
import assert from 'node:assert/strict';
import {
    SAVE_SLOT_IDS,
    buildSavePayload,
    deleteSaveSlot,
    readSaveSlots,
    sanitizeGameForLoad,
    writeSaveSlot,
} from '../../src/services/saveGameStorage.js';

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
});
