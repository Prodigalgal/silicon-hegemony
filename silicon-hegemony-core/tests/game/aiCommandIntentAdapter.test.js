import test from 'node:test';
import assert from 'node:assert/strict';
import {
    normalizeAiCommandIntent,
    normalizeAiCommandIntents,
} from '../../src/game/aiCommandIntentAdapter.js';
import { COMMAND_INTENT_TYPES } from '../../src/game/totalWarSandboxSchema.js';

test('normalizeAiCommandIntent 会规范化 BUILD command intent', () => {
    const intent = normalizeAiCommandIntent({
        intentId: 'build_1',
        type: 'build',
        territory_id: 'Alpha',
        building_type: 'civilian_factory',
        priority: 80,
        reason: '补强经济。',
    }, 'faction_1');

    assert.equal(intent.type, COMMAND_INTENT_TYPES.BUILD);
    assert.equal(intent.factionId, 'faction_1');
    assert.equal(intent.territoryId, 'Alpha');
    assert.equal(intent.buildingType, 'civilian_factory');
    assert.equal(intent.originalActionType, 'BUILD_CIVILIAN_FACTORY');
    assert.equal(intent.priority, 80);
});

test('normalizeAiCommandIntents 会兼容 MOVE/SUPPLY 字段别名并按优先级排序', () => {
    const intents = normalizeAiCommandIntents({
        command_intents: [
            {
                id: 'move_1',
                type: 'MOVE',
                from_territory_id: 'Alpha',
                to_territory_id: 'Bravo',
                entity_policy: { count: 2 },
                priority: 20,
            },
            {
                id: 'supply_1',
                type: 'SUPPLY',
                sourceTerritories: ['Bravo'],
                targetTerritory: 'Charlie',
                cargo_amount: 7,
                resource_type: 'ammunition',
                priority: 90,
            },
        ],
    }, 'faction_1');

    assert.equal(intents[0].type, COMMAND_INTENT_TYPES.SUPPLY);
    assert.deepEqual(intents[0].sourceTerritories, ['Bravo']);
    assert.equal(intents[0].targetTerritory, 'Charlie');
    assert.deepEqual(intents[0].entityPolicy, { count: 1, assignment: 'auto' });
    assert.equal(intents[0].amount, 7);
    assert.equal(intents[0].resourceType, 'ammunition');
    assert.equal(intents[1].type, COMMAND_INTENT_TYPES.MOVE);
    assert.deepEqual(intents[1].sourceTerritories, ['Alpha']);
    assert.equal(intents[1].targetTerritory, 'Bravo');
    assert.deepEqual(intents[1].entityPolicy, { count: 2, assignment: 'auto' });
});

test('normalizeAiCommandIntent 会规范化 ASSAULT 字段别名和实体分配策略', () => {
    const intent = normalizeAiCommandIntent({
        id: 'assault_1',
        type: 'assault',
        from_territory_id: 'Alpha',
        to_territory_id: 'Bravo',
        entity_policy: { count: 3 },
        priority: 95,
        reason: '夺取边境节点。',
    }, 'faction_1');

    assert.equal(intent.type, COMMAND_INTENT_TYPES.ASSAULT);
    assert.deepEqual(intent.sourceTerritories, ['Alpha']);
    assert.equal(intent.targetTerritory, 'Bravo');
    assert.deepEqual(intent.entityPolicy, { count: 3, assignment: 'auto' });
    assert.equal(intent.priority, 95);
});

test('normalizeAiCommandIntent 会规范化 STRIKE 字段别名和武器类型', () => {
    const intent = normalizeAiCommandIntent({
        id: 'strike_1',
        type: 'strike',
        from_territory_id: 'Alpha',
        to_territory_id: 'Charlie',
        weapon_type: 'cruise_missile',
        launcher_policy: { count: 1 },
        priority: 88,
    }, 'faction_1');

    assert.equal(intent.type, COMMAND_INTENT_TYPES.STRIKE);
    assert.deepEqual(intent.sourceTerritories, ['Alpha']);
    assert.equal(intent.targetTerritory, 'Charlie');
    assert.equal(intent.weaponType, 'cruise_missile');
    assert.deepEqual(intent.entityPolicy, { count: 1, assignment: 'auto' });
});
