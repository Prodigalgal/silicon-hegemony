import test from 'node:test';
import assert from 'node:assert/strict';
import { buildProceduralCampaignGameState } from '../../src/game/campaignMap/campaignGameInitializer.js';
import { disposeBattlefieldSimulation } from '../../src/game/battlefield/battlefieldRegistry.js';
import { sanitizeGameForLoad } from '../../src/services/saveGameStorage.js';
import {
    processTheaterEventsTick, resolveTheaterEventChoice, THEATER_EVENT_CATALOG, THEATER_EVENT_INTERVAL_MS,
} from '../../src/game/theaterEventsSystem.js';

const buyer = 'faction_1';
const auction = THEATER_EVENT_CATALOG.find(event => event.id === 'arms_auction');
const eventEntities = state => Object.values(state.totalWarSandbox.entities.byId)
    .filter(entity => entity.metadata?.source === 'theater_event');

function campaign(t) {
    const state = buildProceduralCampaignGameState([{ name: 'A', isHuman: true }, { name: 'B', isHuman: false }], {
        mapSeed: 'VALLEY-207', startingEra: 'modern', pixelSandbox: true, frontierFounding: true,
    });
    t.after(() => disposeBattlefieldSimulation(state.battlefieldSessionId));
    for (const faction of Object.values(state.factions)) faction.money = 2000;
    return state;
}

test('实体沙盘的拍卖不会创建抽象编制，玩家和 AI 使用相同的有效选项', t => {
    const state = campaign(t);
    let event;
    for (let i = 1; i <= 20; i++) {
        event = processTheaterEventsTick(state, i * THEATER_EVENT_INTERVAL_MS);
        if (event?.templateId === auction.id) break;
    }
    assert.equal(event?.templateId, auction.id);
    assert.deepEqual(event.options.map(o => o.id), ['buy_intel', 'pass']);
    assert.equal(event.choicesByFactionId.faction_2.optionId, 'buy_intel');
    assert.equal(eventEntities(state).length, 0);
    const money = state.factions[buyer].money;
    event.options = structuredClone(auction.options);
    const choose = optionId => resolveTheaterEventChoice(state, buyer, { eventId: event.id, optionId, nowMs: event.startedAtMs });
    assert.equal(choose('buy_armor').ok, false);
    assert.equal(state.factions[buyer].money, money);
    assert.equal(choose('pass').ok, true);
    assert.equal(eventEntities(state).length, 0);
});

test('传统模式保留拍卖，旧实体沙盘移除残留编制并且仅退还一次购买资金', t => {
    const state = campaign(t);
    state.pixelSandboxEnabled = false;
    const pending = () => ({ activeEvent: { id: auction.id, options: structuredClone(auction.options), choicesByFactionId: {} } });
    state.theaterEvents = pending();
    assert.ok(resolveTheaterEventChoice(state, buyer, { optionId: 'buy_armor' }).ok);
    assert.equal(state.factions[buyer].money, 1520);
    const [legacy] = eventEntities(state);
    assert.ok(legacy.metadata.isFormation);
    const survive = Object.values(state.totalWarSandbox.entities.byId).filter(e => e.metadata?.physicalUnit);
    assert.ok(survive.length > 0);
    state.pixelSandboxEnabled = true;
    state.totalWarSandbox.pixelUnitSchemaVersion = 3;
    state.theaterEvents = pending();
    const restored = sanitizeGameForLoad(state);
    assert.equal(restored.factions[buyer].money, 2000);
    assert.equal(eventEntities(restored).length, 0);
    assert.ok(!restored.totalWarSandbox.entities.byFactionId[buyer].includes(legacy.id));
    assert.ok(survive.every(e => restored.totalWarSandbox.entities.byId[e.id]?.metadata?.physicalUnit));
    assert.equal(restored.theaterEvents.activeEvent.options.length, 2);
    assert.equal(sanitizeGameForLoad(restored).factions[buyer].money, 2000);
    assert.equal(state.factions[buyer].money, 1520);
    assert.equal(state.theaterEvents.activeEvent.options.length, 3);
});
