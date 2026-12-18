import test from 'node:test';
import assert from 'node:assert/strict';
import {
    selectHasHumanPlayer,
    selectHumanFactions,
    selectPrimaryHumanFaction,
} from '../../src/store/selectors.js';

test('human faction selectors 只返回玩家控制势力，不 fallback 到 AI', () => {
    const state = {
        game: {
            game: {
                factions: {
                    faction_1: { id: 'faction_1', name: 'AI One', isHuman: false },
                    faction_2: { id: 'faction_2', name: 'Human Two', isHuman: true },
                },
            },
        },
    };

    assert.deepEqual(selectHumanFactions(state).map((faction) => faction.id), ['faction_2']);
    assert.equal(selectPrimaryHumanFaction(state).id, 'faction_2');
    assert.equal(selectHasHumanPlayer(state), true);
});

test('human faction selectors 在纯 AI 局返回空值', () => {
    const state = {
        game: {
            game: {
                factions: {
                    faction_1: { id: 'faction_1', name: 'AI One', isHuman: false },
                    faction_2: { id: 'faction_2', name: 'AI Two', isHuman: false },
                },
            },
        },
    };

    assert.deepEqual(selectHumanFactions(state), []);
    assert.equal(selectPrimaryHumanFaction(state), null);
    assert.equal(selectHasHumanPlayer(state), false);
});
