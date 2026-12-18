import test from 'node:test';
import assert from 'node:assert/strict';
import {
    RESOURCE_TYPES,
    createResourceStockpile,
    getResourceProfile,
    listResourceProfiles,
    normalizeResourceStockpile,
} from '../../src/game/economyResourceCatalog.js';

test('economyResourceCatalog 暴露现代经济资源 profile', () => {
    const profiles = listResourceProfiles();

    assert.equal(profiles.length, 19);
    assert.equal(getResourceProfile(RESOURCE_TYPES.GRAIN).category, 'raw');
    assert.equal(getResourceProfile(RESOURCE_TYPES.ORE).category, 'raw');
    assert.equal(getResourceProfile(RESOURCE_TYPES.MACHINE_PARTS).category, 'industry');
    assert.equal(getResourceProfile(RESOURCE_TYPES.FOOD).labelKey, 'resources.food');
    assert.equal(getResourceProfile(RESOURCE_TYPES.POWER).category, 'infrastructure');
    assert.equal(getResourceProfile(RESOURCE_TYPES.AMMUNITION).category, 'military');
    assert.equal(getResourceProfile(RESOURCE_TYPES.COMPUTE).category, 'digital');
});

test('normalizeResourceStockpile 会补齐所有资源并迁移旧 materials 字段', () => {
    const stockpile = normalizeResourceStockpile({
        food: 12,
        materials: 34,
        ammunition: -5,
    });

    assert.equal(stockpile[RESOURCE_TYPES.FOOD], 12);
    assert.equal(stockpile[RESOURCE_TYPES.INDUSTRIAL_MATERIALS], 34);
    assert.equal(stockpile[RESOURCE_TYPES.AMMUNITION], 0);
    assert.equal(stockpile[RESOURCE_TYPES.POWER], 0);
    assert.deepEqual(createResourceStockpile({ chips: 3 }).chips, 3);
});
