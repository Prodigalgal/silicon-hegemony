import test from 'node:test';
import assert from 'node:assert/strict';
import {
    DEFAULT_VISIBILITY_HOPS,
    findFriendlyLandPath,
    getCountryNames,
    getCountrySelectionOptions,
    getCountryViewCenter,
    getTerritoriesByCountry,
    getTerritorySelectionOptions,
    getTerritoryVisibilityDistances,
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

test('getVisibleTerritoryIds 默认返回己方、相邻 3 格内和侦察到的领土，4 格以外仍受战争迷雾遮蔽', () => {
    assert.equal(DEFAULT_VISIBILITY_HOPS, 3);
    installMockTerritoryCatalog();

    const territories = {
        Alpha: { id: 'Alpha', owner: 'faction_1' },
        Bravo: { id: 'Bravo', owner: null },
        Charlie: { id: 'Charlie', owner: 'faction_2' },
        Delta: { id: 'Delta', owner: null },
    };

    const visibleIds = getVisibleTerritoryIds('faction_1', territories, ['Delta']);

    // Alpha(0) -> Bravo(1) -> Charlie(2)，Delta 孤立但已侦察
    assert.deepEqual([...visibleIds].sort(), ['Alpha', 'Bravo', 'Charlie', 'Delta']);

    // 构造 6 节点直线链 N0 - N1 - N2 - N3 - N4 - N5 验证严格 3 格视野边界
    const chainIds = ['N0', 'N1', 'N2', 'N3', 'N4', 'N5'];
    installMockTerritoryCatalog({
        allTerritoryIds: chainIds,
        connectedTerritoryIds: chainIds,
        definitionsById: Object.fromEntries(chainIds.map((id, idx) => [id, {
            id,
            name: id,
            regionName: id,
            countryName: 'Chainland',
            latitude: 20,
            longitude: 10 + idx * 5,
            terrain: 'PLAINS',
        }])),
        adjacencyById: {
            N0: ['N1'],
            N1: ['N0', 'N2'],
            N2: ['N1', 'N3'],
            N3: ['N2', 'N4'],
            N4: ['N3', 'N5'],
            N5: ['N4'],
        },
    });
    const chainTerritories = Object.fromEntries(chainIds.map((id) => [
        id,
        { id, owner: id === 'N0' ? 'faction_1' : 'faction_2' },
    ]));

    const dists = getTerritoryVisibilityDistances('faction_1', chainTerritories);
    assert.equal(dists.get('N0'), 0);
    assert.equal(dists.get('N1'), 1);
    assert.equal(dists.get('N2'), 2);
    assert.equal(dists.get('N3'), 3);
    assert.equal(dists.has('N4'), false);
    assert.equal(dists.has('N5'), false);

    assert.deepEqual([...getVisibleTerritoryIds('faction_1', chainTerritories, [])].sort(), ['N0', 'N1', 'N2', 'N3']);
    assert.deepEqual([...getVisibleTerritoryIds('faction_1', chainTerritories, ['N5'])].sort(), ['N0', 'N1', 'N2', 'N3', 'N5']);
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

test('findFriendlyLandPath 在中间地块为敌占区时严格绕行己方领土，被完全阻断时返回 null', () => {
    // 拓扑：A-B-C 直线被敌占区 B 阻断，己方绕行通道为 A-D-E-C
    const adj = {
        A: ['B', 'D'],
        B: ['A', 'C'],
        C: ['B', 'E'],
        D: ['A', 'E'],
        E: ['D', 'C'],
    };
    const territories = {
        A: { id: 'A', owner: 'faction_1' },
        B: { id: 'B', owner: 'faction_2' },
        C: { id: 'C', owner: 'faction_1' },
        D: { id: 'D', owner: 'faction_1' },
        E: { id: 'E', owner: 'faction_1' },
    };

    const detour = findFriendlyLandPath('A', 'C', 'faction_1', territories, adj);
    assert.deepEqual(detour, ['A', 'D', 'E', 'C']);
    assert.equal(detour.includes('B'), false, 'detour path must never pass through enemy territory B');

    // 当绕行走廊中的 D 也被敌军占领后，完全无路可通，必须返回 null
    territories.D.owner = 'faction_2';
    assert.equal(findFriendlyLandPath('A', 'C', 'faction_1', territories, adj), null);
});
