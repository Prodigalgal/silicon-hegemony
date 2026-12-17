import test from 'node:test';
import assert from 'node:assert/strict';
import {
    selectHasHumanPlayer,
    selectHumanFactions,
    selectPrimaryHumanFaction,
    selectTerritoryEntitySummary,
    selectTerritoryVisuals,
} from '../../src/store/selectors.js';
import {
    BUILDING_ENTITY_TYPES,
    UNIT_ENTITY_TYPES,
    createWorldEntity,
    indexWorldEntities,
} from '../../src/game/totalWarSandboxSchema.js';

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

test('selectTerritoryVisuals 在军事视图会容忍旧存档缺失 army 字段', () => {
    const state = {
        game: {
            game: {
                factions: {
                    faction_1: { id: 'faction_1', color: '#123456' },
                },
                territories: {
                    Alpha: {
                        id: 'Alpha',
                        owner: 'faction_1',
                    },
                },
            },
            mapMode: 'MILITARY',
        },
    };

    const visuals = selectTerritoryVisuals(state);
    assert.equal(visuals.Alpha.fill, 0x333333);
    assert.equal(visuals.Alpha.alpha, 0.3);
    assert.equal(visuals.Alpha.stroke, 0x123456);
});

test('selectTerritoryEntitySummary 会从 totalWarSandbox 派生地块实体统计', () => {
    const state = {
        game: {
            game: {
                totalWarSandbox: {
                    entities: indexWorldEntities([
                        createWorldEntity({
                            id: 'unit_1',
                            type: UNIT_ENTITY_TYPES.INFANTRY,
                            factionId: 'faction_1',
                            territoryId: 'Alpha',
                        }),
                        createWorldEntity({
                            id: 'house_1',
                            type: BUILDING_ENTITY_TYPES.HOUSE,
                            factionId: null,
                            territoryId: 'Alpha',
                        }),
                    ]),
                    missions: {
                        byId: {},
                        byFactionId: {},
                        byTerritoryId: {},
                    },
                },
            },
        },
    };

    const summary = selectTerritoryEntitySummary(state, 'Alpha');

    assert.equal(summary.total, 2);
    assert.equal(summary.units, 1);
    assert.equal(summary.buildings, 1);
    assert.equal(summary.byType[UNIT_ENTITY_TYPES.INFANTRY], 1);
    assert.equal(summary.byType[BUILDING_ENTITY_TYPES.HOUSE], 1);
});
