import test from 'node:test';
import assert from 'node:assert/strict';
import {
    BUILDING_ENTITY_TYPES,
    UNIT_ENTITY_TYPES,
    VEHICLE_ENTITY_TYPES,
    summarizeTerritoryEntities,
} from '../../src/game/totalWarSandboxSchema.js';
import {
    START_LOCATION_SCOPE,
    START_MAP_SCOPE,
    START_LOCATION_SELECTION_MODE,
    createInitialGameState,
    getStartMilitiaForPopulation,
    getStartRegularsForCapital,
    normalizeStartLocationConfig,
} from '../../src/game/utils.js';
import { createMockTerritoryCatalog, installMockTerritoryCatalog } from '../helpers/mockTerritoryCatalog.js';

function installCountryFourMockCatalog(overrides = {}) {
    const catalog = createMockTerritoryCatalog();
    const definitionsById = {
        ...catalog.definitionsById,
        Echo: {
            id: 'Echo',
            name: 'Echo',
            regionName: 'Echo',
            countryName: 'Country Four',
            latitude: 20,
            longitude: 50,
            terrain: 'PLAINS',
            serverNodeLevel: 1,
            basePopulation: 900000,
            moneyYield: 110,
        },
        Foxtrot: {
            id: 'Foxtrot',
            name: 'Foxtrot',
            regionName: 'Foxtrot',
            countryName: 'Country Four',
            latitude: 21,
            longitude: 51,
            terrain: 'URBAN',
            serverNodeLevel: 2,
            basePopulation: 1300000,
            moneyYield: 160,
        },
        Golf: {
            id: 'Golf',
            name: 'Golf',
            regionName: 'Golf',
            countryName: 'Country Four',
            latitude: 22,
            longitude: 52,
            terrain: 'PLAINS',
            serverNodeLevel: 1,
            basePopulation: 950000,
            moneyYield: 125,
        },
    };
    const adjacencyById = {
        ...catalog.adjacencyById,
        Echo: ['Foxtrot'],
        Foxtrot: ['Echo', 'Golf'],
        Golf: ['Foxtrot'],
    };

    installMockTerritoryCatalog({
        allTerritoryIds: [
            ...catalog.allTerritoryIds,
            'Echo',
            'Foxtrot',
            'Golf',
        ],
        connectedTerritoryIds: [
            ...catalog.connectedTerritoryIds,
            'Echo',
            'Foxtrot',
            'Golf',
        ],
        ...overrides,
        definitionsById: {
            ...definitionsById,
            ...(overrides.definitionsById || {}),
        },
        adjacencyById: {
            ...adjacencyById,
            ...(overrides.adjacencyById || {}),
        },
    });
}

function withMockedRandom(value, callback) {
    const originalRandom = Math.random;
    Math.random = () => value;
    try {
        return callback();
    } finally {
        Math.random = originalRandom;
    }
}

test('createInitialGameState 会基于领土目录创建完整初始状态并为每个势力分配首都', () => {
    installMockTerritoryCatalog();

    const state = createInitialGameState([
        { name: 'Faction One', isHuman: true },
        { name: 'Faction Two', isHuman: false },
    ]);

    assert.equal(Object.keys(state.territories).length, 4);
    assert.equal(Object.keys(state.factions).length, 2);

    const capitals = Object.values(state.territories).filter((territory) => territory.is_capital);
    assert.equal(capitals.length, 2);
    assert.ok(capitals.every((territory) => territory.owner));
    assert.ok(capitals.every((territory) => territory.army.regulars >= 28000));
    assert.ok(capitals.every((territory) => territory.supply === 1000));

    const factionOne = state.factions.faction_1;
    const factionTwo = state.factions.faction_2;
    assert.ok(factionOne.totalPopulation > 0);
    assert.ok(factionTwo.totalPopulation > 0);
});

test('createInitialGameState 会为开局地块生成真实实体并建立统计索引', () => {
    installMockTerritoryCatalog();

    const state = createInitialGameState([
        { name: 'Faction One', isHuman: true },
        { name: 'Faction Two', isHuman: false },
    ], {
        startScope: START_LOCATION_SCOPE.COUNTRY,
        selectionMode: START_LOCATION_SELECTION_MODE.SPECIFIC,
        countryName: 'Country One',
    });

    const sandbox = state.totalWarSandbox;
    const alphaSummary = summarizeTerritoryEntities(sandbox, 'Alpha');
    const bravoSummary = summarizeTerritoryEntities(sandbox, 'Bravo');
    const playerCapitalId = Object.values(state.territories)
        .find((territory) => territory.owner === 'faction_1' && territory.is_capital)
        .id;
    const playerCapitalEntities = sandbox.entities.byTerritoryId[playerCapitalId]
        .map((entityId) => sandbox.entities.byId[entityId]);
    const neutralTerritoryId = Object.values(state.territories)
        .find((territory) => territory.owner === null)
        ?.id;

    assert.ok(alphaSummary.total > 0);
    assert.ok(bravoSummary.total > 0);
    assert.ok(playerCapitalEntities.some((entity) => entity.type === BUILDING_ENTITY_TYPES.COMMAND_CENTER));
    assert.ok(playerCapitalEntities.some((entity) => entity.type === UNIT_ENTITY_TYPES.INFANTRY));
    assert.ok(playerCapitalEntities.some((entity) => entity.type === UNIT_ENTITY_TYPES.ENGINEER));
    assert.ok(playerCapitalEntities.some((entity) => entity.type === VEHICLE_ENTITY_TYPES.SUPPLY_TRUCK));
    assert.equal(sandbox.occupation.byTerritoryId[playerCapitalId].controllerFactionId, 'faction_1');

    if (neutralTerritoryId) {
        const neutralSummary = summarizeTerritoryEntities(sandbox, neutralTerritoryId);
        assert.ok(neutralSummary.byType[BUILDING_ENTITY_TYPES.HOUSE] >= 1);
        assert.ok(neutralSummary.byType[UNIT_ENTITY_TYPES.MILITIA] >= 1);
        assert.equal(sandbox.occupation.byTerritoryId[neutralTerritoryId].controllerFactionId, null);
    }
});

test('createInitialGameState 支持指定国家开局并让玩家拥有该国家全部行政区块', () => {
    installMockTerritoryCatalog();

    const state = createInitialGameState([
        { name: 'Human Faction', isHuman: true },
        { name: 'AI Faction', isHuman: false },
    ], {
        startScope: START_LOCATION_SCOPE.COUNTRY,
        selectionMode: START_LOCATION_SELECTION_MODE.SPECIFIC,
        countryName: 'Country One',
    });

    const playerOwnedTerritories = Object.values(state.territories)
        .filter((territory) => territory.owner === 'faction_1')
        .map((territory) => territory.id)
        .sort();
    const playerCapitals = Object.values(state.territories)
        .filter((territory) => territory.owner === 'faction_1' && territory.is_capital);
    const aiCapitals = Object.values(state.territories)
        .filter((territory) => territory.owner === 'faction_2' && territory.is_capital);

    assert.deepEqual(playerOwnedTerritories, ['Alpha', 'Bravo']);
    assert.equal(playerCapitals.length, 1);
    assert.equal(playerCapitals[0].id, 'Bravo');
    assert.equal(aiCapitals.length, 1);
    assert.notEqual(aiCapitals[0].id, 'Alpha');
    assert.notEqual(aiCapitals[0].id, 'Bravo');
});

test('国家开局会让未指定 AI 按国家分配完整行政区块', () => {
    installCountryFourMockCatalog({
        connectedTerritoryIds: ['Alpha', 'Bravo', 'Echo', 'Foxtrot', 'Golf'],
    });

    const state = createInitialGameState([
        { name: 'Human Faction', isHuman: true },
        { name: 'AI Faction', isHuman: false },
    ], {
        startScope: START_LOCATION_SCOPE.COUNTRY,
        selectionMode: START_LOCATION_SELECTION_MODE.SPECIFIC,
        countryName: 'Country One',
    });

    const countryFourTerritoryIds = ['Echo', 'Foxtrot', 'Golf'];
    const aiOwnedCountryFourTerritoryIds = countryFourTerritoryIds
        .filter((territoryId) => state.territories[territoryId].owner === 'faction_2')
        .sort();
    const aiCapitals = countryFourTerritoryIds
        .filter((territoryId) => state.territories[territoryId].owner === 'faction_2' && state.territories[territoryId].is_capital);

    assert.equal(state.startView.scope, START_MAP_SCOPE.WORLD);
    assert.deepEqual(state.mapDisplayTerritoryIds, ['Alpha', 'Bravo', 'Charlie', 'Delta', 'Echo', 'Foxtrot', 'Golf']);
    assert.deepEqual(aiOwnedCountryFourTerritoryIds, countryFourTerritoryIds);
    assert.equal(aiCapitals.length, 1);
    assert.equal(aiCapitals[0], 'Foxtrot');
});

test('国家开局不会让多个 AI 拆分同一个国家', () => {
    installCountryFourMockCatalog({
        connectedTerritoryIds: ['Alpha', 'Bravo', 'Echo', 'Foxtrot', 'Golf'],
    });

    const state = createInitialGameState([
        { name: 'Human Faction', isHuman: true },
        { name: 'AI Faction A', isHuman: false },
        { name: 'AI Faction B', isHuman: false },
    ], {
        startScope: START_LOCATION_SCOPE.COUNTRY,
        selectionMode: START_LOCATION_SELECTION_MODE.SPECIFIC,
        countryName: 'Country One',
    });

    const countryFourTerritoryIds = ['Echo', 'Foxtrot', 'Golf'];
    const countryFourOwners = [...new Set(countryFourTerritoryIds.map((territoryId) => state.territories[territoryId].owner))];
    const aiBOwnedCountryFourTerritoryIds = countryFourTerritoryIds
        .filter((territoryId) => state.territories[territoryId].owner === 'faction_3');
    const aiBCapital = Object.values(state.territories)
        .find((territory) => territory.owner === 'faction_3' && territory.is_capital);

    assert.deepEqual(countryFourOwners, ['faction_2']);
    assert.deepEqual(aiBOwnedCountryFourTerritoryIds, []);
    assert.equal(state.territories.Foxtrot.owner, 'faction_2');
    assert.equal(state.territories.Foxtrot.is_capital, true);
    assert.ok(aiBCapital);
    assert.notEqual(aiBCapital.id, 'Echo');
    assert.notEqual(aiBCapital.id, 'Foxtrot');
    assert.notEqual(aiBCapital.id, 'Golf');
});

test('createInitialGameState 支持指定行政区块开局', () => {
    installMockTerritoryCatalog();

    const state = createInitialGameState([
        { name: 'Human Faction', isHuman: true },
        { name: 'AI Faction', isHuman: false },
    ], {
        startScope: START_LOCATION_SCOPE.TERRITORY,
        selectionMode: START_LOCATION_SELECTION_MODE.SPECIFIC,
        territoryId: 'Charlie',
    });

    const playerOwnedTerritories = Object.values(state.territories)
        .filter((territory) => territory.owner === 'faction_1')
        .map((territory) => territory.id);

    assert.deepEqual(playerOwnedTerritories, ['Charlie']);
    assert.equal(state.territories.Charlie.is_capital, true);
    assert.equal(
        state.territories.Charlie.army.regulars,
        getStartRegularsForCapital(state.territories.Charlie.population),
    );
});

test('开局兵力使用人口压缩公式，避免大人口行政区民兵爆表', () => {
    assert.equal(getStartMilitiaForPopulation(221886958, 'neutral'), 65000);
    assert.equal(getStartMilitiaForPopulation(221886958, 'occupied'), 35000);
    const capitalRegulars = getStartRegularsForCapital(82014443);
    assert.ok(capitalRegulars >= 28000);
    assert.ok(capitalRegulars <= 85000);
    assert.equal(getStartRegularsForCapital(82014443, 65000), capitalRegulars);
    assert.equal(getStartRegularsForCapital(82014443, 110000), 90000);
});

test('normalizeStartLocationConfig 支持地图开局范围配置', () => {
    const config = normalizeStartLocationConfig({
        mapScope: START_MAP_SCOPE.COUNTRY,
        mapCountryName: 'Country Two',
        startScope: START_LOCATION_SCOPE.TERRITORY,
    });

    assert.equal(config.mapScope, START_MAP_SCOPE.COUNTRY);
    assert.equal(config.mapCountryName, 'Country Two');
    assert.equal(config.startScope, START_LOCATION_SCOPE.TERRITORY);
});

test('normalizeStartLocationConfig 会强制国家级开局使用全球地图', () => {
    const config = normalizeStartLocationConfig({
        mapScope: START_MAP_SCOPE.COUNTRY,
        mapCountryName: 'Country Two',
        startScope: START_LOCATION_SCOPE.COUNTRY,
    });

    assert.equal(config.startScope, START_LOCATION_SCOPE.COUNTRY);
    assert.equal(config.mapScope, START_MAP_SCOPE.WORLD);
    assert.equal(config.mapCountryName, '');
});

test('行政区块级全球视角随机不会被旧国家地图目标限制', () => {
    installCountryFourMockCatalog();

    const state = withMockedRandom(0, () => createInitialGameState([
        { name: 'Human Faction', isHuman: true },
        { name: 'AI Faction', isHuman: false },
    ], {
        mapScope: START_MAP_SCOPE.WORLD,
        mapCountryName: 'Country Four',
        selectionMode: START_LOCATION_SELECTION_MODE.RANDOM,
        startScope: START_LOCATION_SCOPE.TERRITORY,
    }));

    assert.equal(state.startView.scope, START_MAP_SCOPE.WORLD);
    assert.equal(state.startLocationConfig.mapCountryName, '');
    assert.deepEqual(state.mapDisplayTerritoryIds, ['Alpha', 'Bravo', 'Charlie', 'Delta', 'Echo', 'Foxtrot', 'Golf']);
    assert.deepEqual(
        Object.values(state.territories)
            .filter((territory) => territory.owner === 'faction_1')
            .map((territory) => territory.id),
        ['Alpha'],
    );
});

test('行政区块级开局会为国家地图开局解析 startView', () => {
    installMockTerritoryCatalog();

    const state = createInitialGameState([
        { name: 'Human Faction', isHuman: true },
        { name: 'AI Faction', isHuman: false },
    ], {
        mapScope: START_MAP_SCOPE.COUNTRY,
        selectionMode: START_LOCATION_SELECTION_MODE.SPECIFIC,
        startScope: START_LOCATION_SCOPE.TERRITORY,
        territoryId: 'Alpha',
    });

    assert.equal(state.startView.scope, START_MAP_SCOPE.COUNTRY);
    assert.equal(state.startView.countryName, 'Country One');
    assert.deepEqual(state.startView.territoryIds, ['Alpha', 'Bravo']);
    assert.ok(Number.isFinite(state.startView.longitude));
    assert.ok(Number.isFinite(state.startView.latitude));
});

test('国家级开局传入国家地图会被归一到全球地图', () => {
    installMockTerritoryCatalog();

    const state = createInitialGameState([
        { name: 'Human Faction', isHuman: true },
        { name: 'AI Faction', isHuman: false },
    ], {
        mapScope: START_MAP_SCOPE.COUNTRY,
        selectionMode: START_LOCATION_SELECTION_MODE.SPECIFIC,
        startScope: START_LOCATION_SCOPE.COUNTRY,
        countryName: 'Country One',
    });

    assert.deepEqual(Object.keys(state.territories).sort(), ['Alpha', 'Bravo', 'Charlie', 'Delta']);
    assert.deepEqual(state.playableTerritoryIds, ['Alpha', 'Bravo', 'Charlie', 'Delta']);
    assert.deepEqual(state.mapDisplayTerritoryIds, ['Alpha', 'Bravo', 'Charlie', 'Delta']);
    assert.equal(state.startView.scope, START_MAP_SCOPE.WORLD);
    assert.equal(state.startLocationConfig.mapScope, START_MAP_SCOPE.WORLD);
    assert.equal(state.startLocationConfig.mapCountryName, '');
    assert.deepEqual(
        Object.values(state.territories)
            .filter((territory) => territory.owner === 'faction_1')
            .map((territory) => territory.id)
            .sort(),
        ['Alpha', 'Bravo'],
    );
    assert.equal(state.winner, null);
    assert.ok(
        Object.values(state.territories).some((territory) => territory.owner === 'faction_2'),
        'AI faction should still start somewhere outside the player country',
    );
});

test('行政区块开局加国家地图只限制显示范围，不会让玩家开局胜利', () => {
    installMockTerritoryCatalog();

    const state = createInitialGameState([
        { name: 'Human Faction', isHuman: true },
        { name: 'AI Faction', isHuman: false },
    ], {
        mapScope: START_MAP_SCOPE.COUNTRY,
        selectionMode: START_LOCATION_SELECTION_MODE.SPECIFIC,
        startScope: START_LOCATION_SCOPE.TERRITORY,
        territoryId: 'Charlie',
    });

    assert.deepEqual(Object.keys(state.territories).sort(), ['Alpha', 'Bravo', 'Charlie', 'Delta']);
    assert.deepEqual(state.playableTerritoryIds, ['Alpha', 'Bravo', 'Charlie', 'Delta']);
    assert.deepEqual(state.mapDisplayTerritoryIds, ['Charlie']);
    assert.equal(state.startView.countryName, 'Country Two');
    assert.equal(state.territories.Charlie.owner, 'faction_1');
    assert.equal(state.territories.Charlie.is_capital, true);
    assert.equal(state.winner, null);
    assert.ok(
        Object.values(state.territories).some((territory) => territory.owner === 'faction_2'),
        'AI faction should still start somewhere outside the country map display scope',
    );
    assert.notEqual(state.territories.Charlie.owner, 'faction_2');
});

test('指定国家地图目标不会改写玩家实际开局范围', () => {
    installMockTerritoryCatalog();

    const state = createInitialGameState([
        { name: 'Human Faction', isHuman: true },
        { name: 'AI Faction', isHuman: false },
    ], {
        mapScope: START_MAP_SCOPE.COUNTRY,
        mapCountryName: 'Country One',
        selectionMode: START_LOCATION_SELECTION_MODE.SPECIFIC,
        startScope: START_LOCATION_SCOPE.TERRITORY,
        territoryId: 'Charlie',
    });

    assert.deepEqual(Object.keys(state.territories).sort(), ['Alpha', 'Bravo', 'Charlie', 'Delta']);
    assert.deepEqual(state.mapDisplayTerritoryIds, ['Alpha', 'Bravo']);
    assert.equal(state.startView.countryName, 'Country One');
    assert.deepEqual(
        Object.values(state.territories)
            .filter((territory) => territory.owner === 'faction_1')
            .map((territory) => territory.id),
        ['Charlie'],
    );
    assert.equal(state.territories.Charlie.is_capital, true);
    assert.ok(
        ['Alpha', 'Bravo'].some((territoryId) => state.territories[territoryId].owner === 'faction_2'),
        'AI faction should prefer the explicitly selected country map as its random start pool',
    );
    assert.equal(state.winner, null);
});

test('行政区块开局加国家聚焦地图时，未指定 AI 会优先从同一国家剩余行政区块抽取', () => {
    installCountryFourMockCatalog();

    const state = createInitialGameState([
        { name: 'Human Faction', isHuman: true },
        { name: 'AI Faction A', isHuman: false },
        { name: 'AI Faction B', isHuman: false },
    ], {
        mapScope: START_MAP_SCOPE.COUNTRY,
        selectionMode: START_LOCATION_SELECTION_MODE.SPECIFIC,
        startScope: START_LOCATION_SCOPE.TERRITORY,
        territoryId: 'Echo',
    });

    assert.deepEqual(state.mapDisplayTerritoryIds, ['Echo', 'Foxtrot', 'Golf']);
    assert.equal(state.startView.countryName, 'Country Four');
    assert.equal(state.territories.Echo.owner, 'faction_1');
    assert.deepEqual(
        ['Foxtrot', 'Golf']
            .map((territoryId) => state.territories[territoryId].owner)
            .sort(),
        ['faction_2', 'faction_3'],
    );
    assert.equal(state.winner, null);
});

test('随机行政区块开局加指定国家聚焦地图时，玩家和未指定 AI 都会优先从显示国家抽取', () => {
    installCountryFourMockCatalog();

    const state = createInitialGameState([
        { name: 'Human Faction', isHuman: true },
        { name: 'AI Faction', isHuman: false },
    ], {
        mapScope: START_MAP_SCOPE.COUNTRY,
        mapCountryName: 'Country Four',
        selectionMode: START_LOCATION_SELECTION_MODE.RANDOM,
        startScope: START_LOCATION_SCOPE.TERRITORY,
    });

    const countryFourTerritoryIds = ['Echo', 'Foxtrot', 'Golf'];
    const occupiedCountryFourTerritories = countryFourTerritoryIds
        .filter((territoryId) => state.territories[territoryId].owner)
        .sort();

    assert.deepEqual(state.mapDisplayTerritoryIds, ['Echo', 'Foxtrot', 'Golf']);
    assert.equal(state.startView.countryName, 'Country Four');
    assert.equal(occupiedCountryFourTerritories.length, 2);
    assert.ok(countryFourTerritoryIds.includes(
        Object.values(state.territories).find((territory) => territory.owner === 'faction_1' && territory.is_capital)?.id,
    ));
    assert.ok(countryFourTerritoryIds.includes(
        Object.values(state.territories).find((territory) => territory.owner === 'faction_2' && territory.is_capital)?.id,
    ));
    assert.equal(state.winner, null);
});

test('国家聚焦地图容量不足时，剩余 AI 会 fallback 到全局未占领领土', () => {
    installMockTerritoryCatalog();

    const state = createInitialGameState([
        { name: 'Human Faction', isHuman: true },
        { name: 'AI Faction A', isHuman: false },
        { name: 'AI Faction B', isHuman: false },
    ], {
        mapScope: START_MAP_SCOPE.COUNTRY,
        selectionMode: START_LOCATION_SELECTION_MODE.SPECIFIC,
        startScope: START_LOCATION_SCOPE.TERRITORY,
        territoryId: 'Charlie',
    });

    const aiCapitalIds = Object.values(state.territories)
        .filter((territory) => territory.is_capital && territory.owner !== 'faction_1')
        .map((territory) => territory.id)
        .sort();

    assert.deepEqual(state.mapDisplayTerritoryIds, ['Charlie']);
    assert.deepEqual(Object.keys(state.territories).sort(), ['Alpha', 'Bravo', 'Charlie', 'Delta']);
    assert.equal(state.territories.Charlie.owner, 'faction_1');
    assert.equal(aiCapitalIds.length, 2);
    assert.ok(aiCapitalIds.every((territoryId) => territoryId !== 'Charlie'));
    assert.equal(state.winner, null);
});
