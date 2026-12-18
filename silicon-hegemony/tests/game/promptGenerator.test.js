import test from 'node:test';
import assert from 'node:assert/strict';
import { generatePromptForFaction } from '../../src/game/promptGenerator.js';
import {
    START_LOCATION_SCOPE,
    START_MAP_SCOPE,
    START_LOCATION_SELECTION_MODE,
    createInitialGameState,
} from '../../src/game/utils.js';
import { installMockTerritoryCatalog } from '../helpers/mockTerritoryCatalog.js';

function parsePromptPayload(prompt) {
    return JSON.parse(prompt.slice(prompt.indexOf('{')));
}

test('国家聚焦地图 prompt 会包含战区限制并过滤战区外领土', () => {
    installMockTerritoryCatalog();
    const state = createInitialGameState([
        { name: 'Faction One', isHuman: true },
        { name: 'Faction Two', isHuman: false },
    ], {
        mapScope: START_MAP_SCOPE.COUNTRY,
        mapCountryName: 'Country One',
        selectionMode: START_LOCATION_SELECTION_MODE.SPECIFIC,
        startScope: START_LOCATION_SCOPE.TERRITORY,
        territoryId: 'Alpha',
    });
    const prompt = generatePromptForFaction(
        state.factions.faction_1,
        { commanderName: 'Aggressive Warlord' },
        state,
    );
    const payload = parsePromptPayload(prompt);

    assert.equal(payload.TheaterContext.mapScope, 'COUNTRY');
    assert.equal(payload.TheaterContext.countryName, 'Country One');
    assert.equal(payload.TheaterContext.isOperationRestrictedToTheater, true);
    assert.deepEqual(payload.TheaterContext.allowedTerritoryIds, ['Alpha', 'Bravo']);
    assert.match(payload.TheaterContext.policy, /国家聚焦战区/);
    assert.deepEqual(
        payload.OperationalContext.ownTerritories.map((territory) => territory.id),
        ['Alpha'],
    );
    assert.ok(payload.IntelContext.knownTerritories.every((territory) =>
        payload.TheaterContext.allowedTerritoryIds.includes(territory.territory_id),
    ));
});

test('Prompt 默认要求 AI 自然语言字段使用简体中文且不翻译机器字段', () => {
    installMockTerritoryCatalog();
    const state = createInitialGameState([
        { name: 'Faction One', isHuman: true },
        { name: 'Faction Two', isHuman: false },
    ]);

    const prompt = generatePromptForFaction(
        state.factions.faction_1,
        { commanderName: 'Aggressive Warlord' },
        state,
    );
    const payload = parsePromptPayload(prompt);

    assert.equal(payload.ResponseLanguage.uiLanguage, 'zh');
    assert.equal(payload.ResponseLanguage.naturalLanguage, '简体中文');
    assert.match(payload.ResponseLanguage.policy, /简体中文/);
    assert.match(payload.ResponseLanguage.machineReadablePolicy, /不要翻译 JSON key/);
    assert.match(prompt, /自然语言字段必须使用简体中文/);
    assert.match(prompt, /ACTION_TYPES/);
    assert.equal(payload.OutputContract.schema.proposals[0].operationType, 'ACTION_TYPES 中的一个');
});

test('EN 界面 prompt 要求 AI 自然语言字段使用 English 且保留机器字段', () => {
    installMockTerritoryCatalog();
    const state = createInitialGameState([
        { name: 'Faction One', isHuman: true },
        { name: 'Faction Two', isHuman: false },
    ]);

    const prompt = generatePromptForFaction(
        state.factions.faction_1,
        { commanderName: 'Aggressive Warlord' },
        state,
        { responseLanguage: 'en' },
    );
    const payload = parsePromptPayload(prompt);

    assert.equal(payload.ResponseLanguage.uiLanguage, 'en');
    assert.equal(payload.ResponseLanguage.naturalLanguage, 'English');
    assert.match(payload.ResponseLanguage.policy, /English/);
    assert.match(payload.ResponseLanguage.machineReadablePolicy, /Do not translate JSON keys/);
    assert.match(prompt, /natural-language fields.*English/);
    assert.match(prompt, /Do not translate JSON keys, ACTION_TYPES/);
    assert.equal(payload.OutputContract.schema.proposals[0].operationType, 'One ACTION_TYPES value');
});
