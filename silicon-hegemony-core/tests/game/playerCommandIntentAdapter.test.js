import test from 'node:test';
import assert from 'node:assert/strict';
import { ACTION_TYPES } from '../../src/game/constants.js';
import { PRODUCTION_FOCUS_PRESETS } from '../../src/game/productionFocusSystem.js';
import {
    buildCommandIntentFromPlayerAction,
    splitPlayerActionsByCommandIntent,
} from '../../src/game/playerCommandIntentAdapter.js';
import { COMMAND_INTENT_TYPES, UNIT_ENTITY_TYPES } from '../../src/game/totalWarSandboxSchema.js';

test('buildCommandIntentFromPlayerAction 会把建造动作转为 BUILD command intent', () => {
    const intent = buildCommandIntentFromPlayerAction({
        type: ACTION_TYPES.BUILD_CIVILIAN_FACTORY,
        territory_id: 'Alpha',
    }, 'faction_1', {
        reason: '玩家补强经济。',
    });

    assert.equal(intent.type, COMMAND_INTENT_TYPES.BUILD);
    assert.equal(intent.factionId, 'faction_1');
    assert.equal(intent.territoryId, 'Alpha');
    assert.equal(intent.buildingType, 'civilian_factory');
    assert.equal(intent.originalActionType, ACTION_TYPES.BUILD_CIVILIAN_FACTORY);
});

test('splitPlayerActionsByCommandIntent 会把已迁移动作和旧动作分流', () => {
    const result = splitPlayerActionsByCommandIntent([
        {
            type: ACTION_TYPES.MOVE,
            from_territory_id: 'Alpha',
            to_territory_id: 'Bravo',
        },
        {
            type: ACTION_TYPES.RESEARCH_ATTACK,
        },
    ], 'faction_1');

    assert.equal(result.missionActions.length, 1);
    assert.equal(result.missionActions[0].intent.type, COMMAND_INTENT_TYPES.MOVE);
    assert.deepEqual(result.missionActions[0].intent.sourceTerritories, ['Alpha']);
    assert.equal(result.missionActions[0].intent.targetTerritory, 'Bravo');
    assert.deepEqual(result.missionActions[0].intent.entityPolicy, { count: 1, assignment: 'auto' });
    assert.equal(result.legacyActions.length, 1);
    assert.equal(result.legacyActions[0].type, ACTION_TYPES.RESEARCH_ATTACK);
    assert.deepEqual(result.directActions, []);
});

test('buildCommandIntentFromPlayerAction 会把进攻转为自动分配实体的 ASSAULT intent', () => {
    const intent = buildCommandIntentFromPlayerAction({
        type: ACTION_TYPES.ATTACK,
        from_territory_id: 'Alpha',
        to_territory_id: 'Bravo',
    }, 'faction_1');

    assert.equal(intent.type, COMMAND_INTENT_TYPES.ASSAULT);
    assert.deepEqual(intent.sourceTerritories, ['Alpha']);
    assert.equal(intent.targetTerritory, 'Bravo');
    assert.deepEqual(intent.entityPolicy, { count: 1, assignment: 'auto' });
    assert.equal('army_to_send' in intent, false);
});

test('buildCommandIntentFromPlayerAction 会把战略打击转为 STRIKE intent', () => {
    const intent = buildCommandIntentFromPlayerAction({
        type: ACTION_TYPES.STRATEGIC_STRIKE,
        from_territory_id: 'Alpha',
        to_territory_id: 'Charlie',
        interception_policy: 'force_intercept',
        salvo_size: 3,
        target_entity_id: 'air_defense_charlie',
        weapon_type: 'cruise_missile',
    }, 'faction_1');

    assert.equal(intent.type, COMMAND_INTENT_TYPES.STRIKE);
    assert.deepEqual(intent.sourceTerritories, ['Alpha']);
    assert.equal(intent.targetTerritory, 'Charlie');
    assert.equal(intent.interceptionPolicy, 'force_intercept');
    assert.equal(intent.salvoSize, 3);
    assert.equal(intent.targetEntityId, 'air_defense_charlie');
    assert.equal(intent.weaponType, 'cruise_missile');
    assert.deepEqual(intent.entityPolicy, { count: 1, assignment: 'auto' });
});

test('buildCommandIntentFromPlayerAction 会把补给运输转为自动分配实体的 SUPPLY intent', () => {
    const intent = buildCommandIntentFromPlayerAction({
        type: ACTION_TYPES.MOVE_SUPPLY,
        from_territory_id: 'Alpha',
        to_territory_id: 'Bravo',
        cargo_amount: 6,
        resource_type: 'ammunition',
    }, 'faction_1');

    assert.equal(intent.type, COMMAND_INTENT_TYPES.SUPPLY);
    assert.deepEqual(intent.sourceTerritories, ['Alpha']);
    assert.equal(intent.targetTerritory, 'Bravo');
    assert.deepEqual(intent.entityPolicy, { count: 1, assignment: 'auto' });
    assert.equal(intent.amount, 6);
    assert.equal(intent.resourceType, 'ammunition');
});

test('splitPlayerActionsByCommandIntent 会把 DEPLOY_ENTITY 分流为 direct action', () => {
    const result = splitPlayerActionsByCommandIntent([{
        type: ACTION_TYPES.DEPLOY_ENTITY,
        territory_id: 'Alpha',
        entity_type: UNIT_ENTITY_TYPES.INFANTRY,
    }], 'faction_1');

    assert.equal(result.directActions.length, 1);
    assert.equal(result.directActions[0].directAction.type, ACTION_TYPES.DEPLOY_ENTITY);
    assert.equal(result.directActions[0].directAction.territoryId, 'Alpha');
    assert.equal(result.directActions[0].directAction.entityType, UNIT_ENTITY_TYPES.INFANTRY);
    assert.deepEqual(result.missionActions, []);
    assert.deepEqual(result.legacyActions, []);
});

test('splitPlayerActionsByCommandIntent 会把生产线取向分流为 direct action', () => {
    const result = splitPlayerActionsByCommandIntent([{
        type: ACTION_TYPES.ADJUST_PRODUCTION_FOCUS,
        territory_id: 'Alpha',
        focus_preset: PRODUCTION_FOCUS_PRESETS.WAR_SUPPLY,
    }], 'faction_1');

    assert.equal(result.directActions.length, 1);
    assert.equal(result.directActions[0].directAction.type, ACTION_TYPES.ADJUST_PRODUCTION_FOCUS);
    assert.equal(result.directActions[0].directAction.territoryId, 'Alpha');
    assert.equal(result.directActions[0].directAction.focusPreset, PRODUCTION_FOCUS_PRESETS.WAR_SUPPLY);
    assert.deepEqual(result.missionActions, []);
    assert.deepEqual(result.legacyActions, []);
});

test('buildCommandIntentFromPlayerAction 会转发显式军团列表并支持 SCOUT 指定出发战区', () => {
    const assaultIntent = buildCommandIntentFromPlayerAction({
        type: ACTION_TYPES.ATTACK,
        from_territory_id: 'Alpha',
        to_territory_id: 'Bravo',
        entityPolicy: { count: 2, entityIds: ['corps_1', 'corps_2'] },
    }, 'faction_1');

    assert.deepEqual(assaultIntent.entityPolicy, {
        count: 2,
        assignment: 'explicit',
        entityIds: ['corps_1', 'corps_2'],
    });

    const scoutIntent = buildCommandIntentFromPlayerAction({
        type: ACTION_TYPES.SCOUT,
        territory_id: 'Bravo',
        from_territory_id: 'Alpha',
        entityPolicy: { count: 1, entityIds: ['recon_1'] },
    }, 'faction_1');

    assert.equal(scoutIntent.type, COMMAND_INTENT_TYPES.RECON);
    assert.deepEqual(scoutIntent.sourceTerritories, ['Alpha']);
    assert.equal(scoutIntent.targetTerritory, 'Bravo');
    assert.deepEqual(scoutIntent.entityPolicy, {
        count: 1,
        assignment: 'explicit',
        entityIds: ['recon_1'],
    });
});
