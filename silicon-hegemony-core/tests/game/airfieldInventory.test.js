import test from 'node:test';
import assert from 'node:assert/strict';

import { ERA_IDS, ERA_INDEX_BY_ID } from '../../src/game/eras/eraIndex.js';
import { AMMUNITION_RESOURCE_TYPES, RESOURCE_TYPES } from '../../src/game/economyResourceCatalog.js';
import { getAirfieldStoresResource, readAirfieldStoresBalance } from '../../src/game/airfieldInventory.js';
import { canSpendSettlementCargo } from '../../src/game/battlefield/logistics/settlementCargo.js';

for (const era of [ERA_IDS.MODERN, ERA_IDS.SILICON]) {
    test('airfield warehouse reads and validates only one typed bin in ' + era, () => {
        const eraIndex = ERA_INDEX_BY_ID[era];
        const resource = getAirfieldStoresResource(eraIndex);
        assert.equal(resource, RESOURCE_TYPES.SHELL_AMMUNITION);

        // Different stock bins, including retired keys, cannot substitute.
        const storage = {
            ...Object.fromEntries(AMMUNITION_RESOURCE_TYPES.map((id) => [id, id === resource ? 0 : 90])),
            [RESOURCE_TYPES.FUEL]: 20,
            ammunition: 100,
            early_ammunition: 80,
        };
        const endpoint = { settlement: { storage } };
        const request = { [resource]: 2, [RESOURCE_TYPES.FUEL]: 1 };
        assert.equal(readAirfieldStoresBalance(storage, eraIndex), 0);
        assert.equal(canSpendSettlementCargo(endpoint, request), false);

        storage[resource] = 2;
        assert.equal(readAirfieldStoresBalance(storage, eraIndex), 2);
        assert.equal(canSpendSettlementCargo(endpoint, request), true);
        assert.equal(storage[RESOURCE_TYPES.BULLET_AMMUNITION], 90);
        assert.equal(storage[RESOURCE_TYPES.MISSILE_AMMUNITION], 90);
    });
}

test('a missing profile resource cannot fall back to any stock key', () => {
    const eraIndex = ERA_INDEX_BY_ID[ERA_IDS.PRIMITIVE];
    assert.equal(getAirfieldStoresResource(eraIndex), null);
    assert.equal(readAirfieldStoresBalance({ ammunition: 20, [RESOURCE_TYPES.SHELL_AMMUNITION]: 20, null: 20 }, eraIndex), 0);
});
