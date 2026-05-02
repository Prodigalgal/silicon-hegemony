import test from 'node:test';
import assert from 'node:assert/strict';
import {
    START_LOCATION_SCOPE,
    START_LOCATION_SELECTION_MODE,
    createInitialGameState,
} from '../../src/game/utils.js';
import { installMockTerritoryCatalog } from '../helpers/mockTerritoryCatalog.js';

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
    assert.ok(capitals.every((territory) => territory.army.regulars === 25000));
    assert.ok(capitals.every((territory) => territory.supply === 1000));

    const factionOne = state.factions.faction_1;
    const factionTwo = state.factions.faction_2;
    assert.ok(factionOne.totalPopulation > 0);
    assert.ok(factionTwo.totalPopulation > 0);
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
    assert.equal(state.territories.Charlie.army.regulars, 25000);
});
