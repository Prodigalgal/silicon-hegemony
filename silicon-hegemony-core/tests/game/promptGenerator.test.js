import test from 'node:test';
import assert from 'node:assert/strict';
import { generatePromptForFaction } from '../../src/game/promptGenerator.js';
import { escalateHostilitiesToWar } from '../../src/game/diplomacySystem.js';
import { createWorldEntity, indexWorldEntities, UNIT_ENTITY_TYPES } from '../../src/game/totalWarSandboxSchema.js';
import {
    START_LOCATION_SCOPE,
    START_MAP_SCOPE,
    START_LOCATION_SELECTION_MODE,
    createInitialGameState,
} from '../../src/game/utils.js';
import { installMockTerritoryCatalog } from '../helpers/mockTerritoryCatalog.js';

function parsePromptPayload(prompt) {
    return JSON.parse(prompt);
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
        { commanderName: 'Aggressive Warlord', supplementalStrategy: ' Prioritize regional defense. ' },
        state,
    );
    const payload = parsePromptPayload(prompt);

    assert.equal(payload.Board.map.scope, 'COUNTRY');
    assert.equal(payload.Board.map.country, 'Country One');
    assert.deepEqual(payload.Board.ownTerritories.map((territory) => territory.id), ['Alpha']);
    assert.deepEqual(payload.Board.ownTerritories[0].adjacentNonOwned, ['Bravo']);
    assert.deepEqual(payload.Board.knownNonOwnedTerritories.map((territory) => territory.id), ['Bravo']);
});

test('Prompt 默认要求 AI 自然语言字段使用简体中文且不翻译机器字段', () => {
    installMockTerritoryCatalog();
    const state = createInitialGameState([
        { name: 'Faction One', isHuman: true },
        { name: 'Faction Two', isHuman: false },
    ]);

    const prompt = generatePromptForFaction(
        state.factions.faction_1,
        { commanderName: 'Aggressive Warlord', supplementalStrategy: ' Prioritize regional defense. ' },
        state,
    );
    const payload = parsePromptPayload(prompt);

    assert.deepEqual(Object.keys(payload), ['Rules', 'Board', 'CustomStrategy']);
    assert.ok(payload.Rules.instructions.some((rule) => rule.includes('简体中文')));
    assert.equal(payload.Rules.factionActionPointsPerIntent, 1);
    assert.equal(payload.Rules.formationActionPointCosts.ASSAULT, 2);
    assert.equal(payload.Rules.output.diplomaticResponses[0].response, 'ACCEPT | REJECT');
});

test('EN 界面 prompt 要求 AI 自然语言字段使用 English 且保留机器字段', () => {
    installMockTerritoryCatalog();
    const state = createInitialGameState([
        { name: 'Faction One', isHuman: true },
        { name: 'Faction Two', isHuman: false },
    ]);

    const prompt = generatePromptForFaction(
        state.factions.faction_1,
        { commanderName: 'Aggressive Warlord', supplementalStrategy: ' Prioritize regional defense. ' },
        state,
        { responseLanguage: 'en' },
    );
    const payload = parsePromptPayload(prompt);

    assert.ok(payload.Rules.instructions.some((rule) => rule.includes('Write natural-language fields in English')));
    assert.match(payload.Rules.commandIntentFields.ASSAULT, /sourceTerritories/);
    assert.match(payload.Rules.output.researchSelection, /technology ID/);
});

test('Prompt 给 AI 提供实体 summary 和 Mission 队列，而不是主展示旧军队数值', () => {
    installMockTerritoryCatalog();
    const state = createInitialGameState([
        { name: 'Faction One', isHuman: true },
        { name: 'Faction Two', isHuman: false },
    ]);
    Object.values(state.territories).forEach((territory) => { territory.owner = null; });
    state.territories.Alpha.owner = 'faction_1';
    state.territories.Delta.owner = 'faction_2';
    state.factions.faction_1.scouted_territories = [];
    state.factions.faction_2.totalArmy = { regulars: 987654, militia: 123456 };
    state.worldEvents = [{ territoryIds: ['Delta'], summary: 'hidden reinforcement' }];
    state.totalWarSandbox.entities = indexWorldEntities([
        createWorldEntity({
            id: 'engineer_alpha',
            type: UNIT_ENTITY_TYPES.ENGINEER,
            factionId: 'faction_1',
            territoryId: 'Alpha',
        }),
    ]);

    const prompt = generatePromptForFaction(
        state.factions.faction_1,
        { commanderName: 'Aggressive Warlord', supplementalStrategy: ' Prioritize regional defense. ' },
        state,
    );
    const payload = parsePromptPayload(prompt);
    const alpha = payload.Board.ownTerritories.find((territory) => territory.id === 'Alpha');

    assert.equal(alpha.forces.idleUnits, 1);
    assert.equal(alpha.forces.assaultReadyUnits, 1);
    assert.equal(Object.hasOwn(alpha, 'army'), false);
    assert.deepEqual(payload.Board.activeMissions, []);
    assert.equal(payload.CustomStrategy.playerInstructions, 'Prioritize regional defense.');
    assert.ok(payload.CustomStrategy.archetype.length > 0);
    assert.equal(prompt.includes('987654'), false);
    assert.equal(prompt.includes('hidden reinforcement'), false);
    assert.deepEqual(
        payload.Board.knownNonOwnedTerritories.map(({ id, intel, hopDistance }) => [id, intel, hopDistance]),
        [['Bravo', 'border', 1], ['Charlie', 'nearby', 2]],
    );
});

test('战争迷雾开放己方领土向外 3 格情报并标注 hopDistance，4 格以外仍隐藏', () => {
    const chainIds = ['H0', 'H1', 'H2', 'H3', 'H4'];
    installMockTerritoryCatalog({
        allTerritoryIds: chainIds,
        connectedTerritoryIds: chainIds,
        definitionsById: Object.fromEntries(chainIds.map((id, idx) => [id, {
            id,
            name: id,
            regionName: id,
            countryName: 'Depthland',
            latitude: 20,
            longitude: 10 + idx * 5,
            terrain: 'PLAINS',
            serverNodeLevel: 1,
            basePopulation: 1000000,
            moneyYield: 120,
        }])),
        adjacencyById: {
            H0: ['H1'],
            H1: ['H0', 'H2'],
            H2: ['H1', 'H3'],
            H3: ['H2', 'H4'],
            H4: ['H3'],
        },
    });
    const state = createInitialGameState([
        { name: 'Faction One', isHuman: false },
        { name: 'Faction Two', isHuman: false },
    ]);
    Object.values(state.territories).forEach((t) => { t.owner = null; });
    state.territories.H0.owner = 'faction_1';
    state.territories.H3.owner = 'faction_2';
    state.territories.H3.is_capital = true;
    state.territories.H4.owner = 'faction_2';
    state.factions.faction_1.scouted_territories = [];

    const payload = parsePromptPayload(generatePromptForFaction(state.factions.faction_1, {}, state, { responseLanguage: 'zh' }));
    assert.deepEqual(
        payload.Board.knownNonOwnedTerritories.map(({ id, hopDistance, intel, capital }) => [id, hopDistance, intel, Boolean(capital)]),
        [
            ['H1', 1, 'border', false],
            ['H2', 2, 'nearby', false],
            ['H3', 3, 'nearby', true],
        ],
    );
    assert.equal(payload.Board.knownNonOwnedTerritories.some((t) => t.id === 'H4'), false);
    assert.ok(payload.Rules.instructions.some((line) => line.includes('向外 3 格')));
});

test('战争迷雾下相邻无守军敌对地块明确标出 [0,0]、undefended 与 atWar，并引导果断闪击', () => {
    installMockTerritoryCatalog();
    const state = createInitialGameState([
        { name: 'Shallow Blue', isHuman: false },
        { name: 'Deep Blue', isHuman: false },
    ]);
    Object.values(state.territories).forEach((territory) => { territory.owner = null; });
    state.territories.Alpha.owner = 'faction_1';
    state.territories.Bravo.owner = 'faction_2';
    state.factions.faction_1.scouted_territories = [];
    escalateHostilitiesToWar(state, 'faction_1', 'faction_2', { targetTerritoryId: 'Bravo' });
    state.totalWarSandbox.entities = indexWorldEntities([]);

    const payloadZh = parsePromptPayload(generatePromptForFaction(state.factions.faction_1, {}, state, { responseLanguage: 'zh' }));
    const bravo = payloadZh.Board.knownNonOwnedTerritories.find((t) => t.id === 'Bravo');
    assert.deepEqual(bravo.estimatedDefenders, [0, 0]);
    assert.equal(bravo.undefended, true);
    assert.equal(bravo.atWar, true);
    assert.ok(payloadZh.Rules.instructions.some((line) => line.includes('无人把守') && line.includes('长驱直入')));

    const payloadEn = parsePromptPayload(generatePromptForFaction(state.factions.faction_1, {}, state, { responseLanguage: 'en' }));
    assert.ok(payloadEn.Rules.instructions.some((line) => line.includes('undefended') && line.includes('ASSAULT')));
});

test('AI 提示词与 Board.logistics 完整暴露三栖物流（公路/铁路/空运）、动态运量、工兵建省与兵团整训指令', () => {
    const state = createInitialGameState([
        { name: 'Blue Republic', isHuman: true },
        { name: 'Red Empire', isHuman: false },
    ], {
        startMode: 'PROCEDURAL_CAMPAIGN',
        mapSeed: 'PROMPT-TRIMODAL-1',
        pixelSandbox: false,
        regionCount: 30,
        archetype: 'continental',
        frontierFounding: true,
    });

    const zh = parsePromptPayload(generatePromptForFaction(state.factions.faction_2, {}, state, { responseLanguage: 'zh' }));
    assert.ok(zh.Rules.commandIntentFields.DISPATCH_RAIL_SUPPLY.includes('transportMode'));
    assert.ok(zh.Rules.commandIntentFields.DISPATCH_RAIL_SUPPLY.includes('cargoScale'));
    assert.ok(zh.Rules.commandIntentFields.FOUND_PROVINCE);
    assert.ok(zh.Rules.commandIntentFields.BUILD_RAILWAY);
    assert.ok(zh.Rules.commandIntentFields.PRODUCE_FORMATION);
    assert.ok(zh.Rules.instructions.some((line) => line.includes('三栖物流') && line.includes('road') && line.includes('air')));
    assert.ok(zh.Rules.instructions.some((line) => line.includes('FOUND_PROVINCE') && line.includes('移民人口')));
    assert.ok(zh.Board.logistics && typeof zh.Board.logistics.canAirlift === 'boolean');
    assert.ok(zh.Board.logistics.nextProvinceFoundCost && zh.Board.logistics.nextProvinceFoundCost.materials > 0);
    assert.ok(Array.isArray(zh.Board.logistics.wildernessFoundTargets) && zh.Board.logistics.wildernessFoundTargets.length > 0);

    const en = parsePromptPayload(generatePromptForFaction(state.factions.faction_2, {}, state, { responseLanguage: 'en' }));
    assert.ok(en.Rules.instructions.some((line) => line.includes('Tri-Modal Logistics') && line.includes('airbases')));
    assert.ok(en.Rules.instructions.some((line) => line.includes('Frontier Province Founding')));
});
