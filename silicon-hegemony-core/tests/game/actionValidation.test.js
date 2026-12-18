import test from 'node:test';
import assert from 'node:assert/strict';
import { ACTION_TYPES } from '../../src/game/constants.js';
import { actionValidationRules } from '../../src/game/actionValidation.js';
import { UNIT_ENTITY_TYPES } from '../../src/game/totalWarSandboxSchema.js';

test('ATTACK 玩家校验不再要求旧军队数量', () => {
    const error = actionValidationRules[ACTION_TYPES.ATTACK]({
        from_territory_id: 'Alpha',
        to_territory_id: 'Bravo',
    }, {
        territories: {
            Alpha: {
                id: 'Alpha',
                army: { regulars: 0, militia: 0 },
            },
            Bravo: { id: 'Bravo' },
        },
    });

    assert.equal(error, null);
});

test('MOVE 玩家校验不再要求旧军队数量', () => {
    const error = actionValidationRules[ACTION_TYPES.MOVE]({
        from_territory_id: 'Alpha',
        to_territory_id: 'Bravo',
    }, {
        territories: {
            Alpha: {
                id: 'Alpha',
                army: { regulars: 0, militia: 0 },
                is_blackout: false,
            },
            Bravo: { id: 'Bravo' },
        },
    });

    assert.equal(error, null);
});

test('MOVE_SUPPLY 玩家校验不再要求旧补给数量', () => {
    const error = actionValidationRules[ACTION_TYPES.MOVE_SUPPLY]({
        from_territory_id: 'Alpha',
        to_territory_id: 'Bravo',
    }, {
        territories: {
            Alpha: {
                id: 'Alpha',
                supply: 0,
            },
            Bravo: { id: 'Bravo' },
        },
    });

    assert.equal(error, null);
});

test('DEPLOY_ENTITY 玩家校验要求投放地和实体类型', () => {
    const error = actionValidationRules[ACTION_TYPES.DEPLOY_ENTITY]({
        territory_id: 'Alpha',
        entity_type: UNIT_ENTITY_TYPES.INFANTRY,
    }, {
        territories: {
            Alpha: { id: 'Alpha' },
        },
    });
    const unsupported = actionValidationRules[ACTION_TYPES.DEPLOY_ENTITY]({
        territory_id: 'Alpha',
        entity_type: 'unknown_entity',
    }, {
        territories: {
            Alpha: { id: 'Alpha' },
        },
    });

    assert.equal(error, null);
    assert.match(unsupported, /实体类型不支持/);
});

test('ADJUST_PRODUCTION_FOCUS 玩家校验要求领土和支持的取向 preset', () => {
    const valid = actionValidationRules[ACTION_TYPES.ADJUST_PRODUCTION_FOCUS]({
        territory_id: 'Alpha',
        focus_preset: 'war_supply',
    }, {
        territories: {
            Alpha: { id: 'Alpha' },
        },
    });
    const legacyAlias = actionValidationRules[ACTION_TYPES.ADJUST_PRODUCTION_FOCUS]({
        territory_id: 'Alpha',
        focus_preset: 'military',
    }, {
        territories: {
            Alpha: { id: 'Alpha' },
        },
    });
    const unsupported = actionValidationRules[ACTION_TYPES.ADJUST_PRODUCTION_FOCUS]({
        territory_id: 'Alpha',
        focus_preset: 'moon_base',
    }, {
        territories: {
            Alpha: { id: 'Alpha' },
        },
    });

    assert.equal(valid, null);
    assert.equal(legacyAlias, null);
    assert.match(unsupported, /生产线取向不支持/);
});

test('STRATEGIC_STRIKE 玩家校验要求发射地和目标', () => {
    const error = actionValidationRules[ACTION_TYPES.STRATEGIC_STRIKE]({
        from_territory_id: 'Alpha',
        to_territory_id: 'Charlie',
    }, {
        territories: {
            Alpha: { id: 'Alpha' },
            Charlie: { id: 'Charlie' },
        },
    });

    assert.equal(error, null);
});
