import test from 'node:test';
import assert from 'node:assert/strict';
import {
    getCountryNames,
    getCountrySelectionOptions,
    getCountryViewCenter,
    getTerritoriesByCountry,
    getTerritorySelectionOptions,
    getVisibleTerritoryIds,
    hasSupplyLine,
} from '../../src/game/mapUtils.js';
import { installMockTerritoryCatalog } from '../helpers/mockTerritoryCatalog.js';

test('hasSupplyLine 会沿着己方连通领土找到补给线', () => {
    installMockTerritoryCatalog();

    const territories = {
        Alpha: { id: 'Alpha', owner: 'faction_1' },
        Bravo: { id: 'Bravo', owner: 'faction_1' },
        Charlie: { id: 'Charlie', owner: 'faction_1' },
        Delta: { id: 'Delta', owner: null },
    };

    assert.equal(hasSupplyLine('Charlie', 'Alpha', 'faction_1', territories), true);
});

test('hasSupplyLine 会把己方首都自身视为已连通补给线', () => {
    installMockTerritoryCatalog();

    const territories = {
        Alpha: { id: 'Alpha', owner: 'faction_1' },
        Bravo: { id: 'Bravo', owner: null },
    };

    assert.equal(hasSupplyLine('Alpha', 'Alpha', 'faction_1', territories), true);
});

test('hasSupplyLine 会在中途被非己方领土阻断时返回 false', () => {
    installMockTerritoryCatalog();

    const territories = {
        Alpha: { id: 'Alpha', owner: 'faction_1' },
        Bravo: { id: 'Bravo', owner: 'faction_2' },
        Charlie: { id: 'Charlie', owner: 'faction_1' },
        Delta: { id: 'Delta', owner: null },
    };

    assert.equal(hasSupplyLine('Charlie', 'Alpha', 'faction_1', territories), false);
});

test('hasSupplyLine 不会把非己方终点误判为补给线', () => {
    installMockTerritoryCatalog();

    const territories = {
        Alpha: { id: 'Alpha', owner: 'faction_2' },
        Bravo: { id: 'Bravo', owner: 'faction_1' },
        Charlie: { id: 'Charlie', owner: 'faction_1' },
        Delta: { id: 'Delta', owner: null },
    };

    assert.equal(hasSupplyLine('Charlie', 'Alpha', 'faction_1', territories), false);
});

test('getVisibleTerritoryIds 会返回己方、邻接和侦察到的领土', () => {
    installMockTerritoryCatalog();

    const territories = {
        Alpha: { id: 'Alpha', owner: 'faction_1' },
        Bravo: { id: 'Bravo', owner: null },
        Charlie: { id: 'Charlie', owner: 'faction_2' },
        Delta: { id: 'Delta', owner: null },
    };

    const visibleIds = getVisibleTerritoryIds('faction_1', territories, ['Delta']);

    assert.deepEqual([...visibleIds].sort(), ['Alpha', 'Bravo', 'Delta']);
});

test('mapUtils 提供国家和行政区块选择选项', () => {
    installMockTerritoryCatalog();

    assert.deepEqual(getCountryNames(), ['Country One', 'Country Three', 'Country Two']);
    assert.deepEqual(getTerritoriesByCountry('Country One'), ['Alpha', 'Bravo']);

    const countryOptions = getCountrySelectionOptions();
    const territoryOptions = getTerritorySelectionOptions();

    assert.deepEqual(countryOptions.find((option) => option.countryName === 'Country One'), {
        countryName: 'Country One',
        label: 'Country One',
        territoryCount: 2,
    });
    assert.deepEqual(territoryOptions.find((option) => option.territoryId === 'Bravo'), {
        territoryId: 'Bravo',
        countryName: 'Country One',
        regionName: 'Bravo',
        label: 'Bravo, Country One',
    });
});

test('getCountryViewCenter 会为国家地图开局提供中心点', () => {
    installMockTerritoryCatalog();

    const center = getCountryViewCenter('Country One');

    assert.equal(center.countryName, 'Country One');
    assert.deepEqual(center.territoryIds, ['Alpha', 'Bravo']);
    assert.ok(Number.isFinite(center.longitude));
    assert.ok(Number.isFinite(center.latitude));
    assert.ok(center.longitude > 10 && center.longitude < 20);
    assert.ok(center.latitude > 15 && center.latitude < 40);
});
