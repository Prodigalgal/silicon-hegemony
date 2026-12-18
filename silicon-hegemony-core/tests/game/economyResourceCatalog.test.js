import test from 'node:test';
import assert from 'node:assert/strict';
import {
    AMMUNITION_RESOURCE_TYPES,
    FREIGHT_RESOURCE_TYPES,
    RESOURCE_TYPES,
    divideAmmunitionBudget,
    createResourceStockpile,
    getResourceProfile,
    listResourceProfiles,
    normalizeResourceStockpile,
} from '../../src/game/economyResourceCatalog.js';

test('economyResourceCatalog 暴露现代经济资源 profile', () => {
    const profiles = listResourceProfiles();

    assert.equal(profiles.length, 22);
    assert.equal(getResourceProfile(RESOURCE_TYPES.GRAIN).category, 'raw');
    assert.equal(getResourceProfile(RESOURCE_TYPES.ORE).category, 'raw');
    assert.equal(getResourceProfile(RESOURCE_TYPES.MACHINE_PARTS).category, 'industry');
    assert.equal(getResourceProfile(RESOURCE_TYPES.FOOD).labelKey, 'resources.food');
    assert.equal(getResourceProfile(RESOURCE_TYPES.POWER).category, 'infrastructure');
    assert.equal(getResourceProfile('ammunition'), null);
    for (const id of AMMUNITION_RESOURCE_TYPES) {
        assert.equal(getResourceProfile(id).category, 'military');
        assert.ok(FREIGHT_RESOURCE_TYPES.includes(id));
    }
    assert.ok(!FREIGHT_RESOURCE_TYPES.includes('ammunition'));
    assert.equal(getResourceProfile(RESOURCE_TYPES.COMPUTE).category, 'digital');
});

test('normalizeResourceStockpile 会补齐所有资源并迁移旧 materials 字段', () => {
    const stockpile = normalizeResourceStockpile({
        food: 12,
        materials: 34,
        ammunition: 75,
        bullet_ammunition: -5,
        shell_ammunition: 6,
    });

    assert.equal(stockpile[RESOURCE_TYPES.FOOD], 12);
    assert.equal(stockpile[RESOURCE_TYPES.INDUSTRIAL_MATERIALS], 34);
    assert.equal(stockpile.ammunition, undefined);
    assert.equal(stockpile.bullet_ammunition, 0);
    assert.equal(stockpile.shell_ammunition, 6);
    assert.equal(stockpile.missile_ammunition, 0);
    assert.equal(stockpile[RESOURCE_TYPES.POWER], 0);
    assert.deepEqual(createResourceStockpile({ chips: 3 }).chips, 3);
});

test('new-era ammunition balances conserve their budget rather than tripling it', () => {
    for (const era of [0,1,2,3,4]) {
        for (const amount of [0,1,10,63.01]) {
            const bins = divideAmmunitionBudget(amount, era);
            assert.equal(Object.values(bins).reduce((sum, n) => sum + Math.round(n * 100), 0), Math.round(amount * 100));
            if (era < 2) {
                assert.equal(bins.early_ammunition, amount);
                assert.equal(bins.bullet_ammunition, 0);
                assert.equal(bins.shell_ammunition, 0);
            } else assert.equal(bins.early_ammunition, 0);
            if (era < 3) assert.equal(bins.missile_ammunition, 0);
        }
    }
});
