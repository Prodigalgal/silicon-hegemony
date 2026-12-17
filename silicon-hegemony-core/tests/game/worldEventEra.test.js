import test from 'node:test';
import assert from 'node:assert/strict';
import { RealtimeSimulationEngine } from '../../src/engine/RealtimeSimulationEngine.js';
import { ECONOMY_TICK_MS } from '../../src/engine/realtime/realtimeConstants.js';
import { calculateTerritoryEconomyMetrics, processEconomyTicks } from '../../src/engine/realtime/realtimeEconomy.js';
import { ACTION_TYPES } from '../../src/game/constants.js';
import { createActiveCrisisState, listCrisisProfilesForEra } from '../../src/game/crisisCatalog.js';
import { ERA_IDS, ERA_ORDER } from '../../src/game/eraCatalog.js';
import { createInitialFactionEraState } from '../../src/game/eraProgressionSystem.js';
import {
    THEATER_EVENT_CATALOG,
    THEATER_EVENT_INTERVAL_MS,
    processTheaterEventsTick,
    resolveTheaterEventChoice,
} from '../../src/game/theaterEventsSystem.js';
import { createInitialGameState } from '../../src/game/utils.js';
import { resolveWorldEventEra } from '../../src/game/worldEventEra.js';
import { sanitizeGameForLoad } from '../../src/services/saveGameStorage.js';
import { installMockTerritoryCatalog } from '../helpers/mockTerritoryCatalog.js';

function createEventGame(eraIds) {
    installMockTerritoryCatalog();
    const engine = new RealtimeSimulationEngine();
    const game = engine.initializeState(createInitialGameState(eraIds.map((_, index) => ({
        name: `Faction ${index + 1}`,
        isHuman: index === 0,
    }))));
    game.turnSeed = 'ERA-EVENTS-ROLL';
    Object.values(game.factions).forEach((faction, index) => {
        faction.era = createInitialFactionEraState(eraIds[index]);
    });
    return { engine, game };
}

test('每个世界时代都有不同的全球危机和分支事件，少数超前势力不改写世界时代', () => {
    const crisisIds = new Set();
    const eventIds = new Set();
    for (const eraId of ERA_ORDER) {
        const crises = listCrisisProfilesForEra(eraId);
        const episodes = THEATER_EVENT_CATALOG.filter((event) => event.eraId === eraId);
        assert.ok(crises.length >= 2);
        assert.ok(episodes.length >= 2);
        for (const crisis of crises) {
            assert.equal(crisisIds.has(crisis.id), false);
            crisisIds.add(crisis.id);
        }
        for (const event of episodes) {
            assert.equal(eventIds.has(event.id), false);
            assert.ok(event.titleZh && event.titleEn && event.summaryZh && event.summaryEn);
            assert.ok(event.options.length >= 2);
            eventIds.add(event.id);
        }
    }

    const { game } = createEventGame([ERA_IDS.PRIMITIVE, ERA_IDS.INDUSTRIAL, ERA_IDS.SILICON, ERA_IDS.CLASSICAL]);
    assert.equal(resolveWorldEventEra(game), ERA_IDS.CLASSICAL);
    game.factions.faction_1.isDefeated = true;
    assert.equal(resolveWorldEventEra(game), ERA_IDS.INDUSTRIAL);
    assert.equal(resolveWorldEventEra({ factions: { legacy: {} } }), ERA_IDS.MODERN);
});

test('实时入口触发对应时代分支事件，保存后升级也继续处理原事件', () => {
    const { engine, game } = createEventGame([ERA_IDS.PRIMITIVE, ERA_IDS.PRIMITIVE]);
    game.simulationTimeMs = THEATER_EVENT_INTERVAL_MS - 100;
    const triggered = engine.advanceSimulation(game, 100);
    const first = triggered.theaterEvents.activeEvent;
    assert.equal(first.worldEraId, ERA_IDS.PRIMITIVE);
    assert.equal(game.theaterEvents?.activeEvent, undefined);
    assert.ok(first.choicesByFactionId.faction_2);
    assert.equal(first.choicesByFactionId.faction_1, undefined);

    const restored = sanitizeGameForLoad(triggered);
    restored.isPaused = false;
    for (const faction of Object.values(restored.factions)) {
        faction.era = createInitialFactionEraState(ERA_IDS.INDUSTRIAL);
    }
    const stillActive = engine.advanceSimulation(restored, 100);
    assert.deepEqual(stillActive.theaterEvents.activeEvent, first);
    assert.ok(stillActive.worldEvents.some((event) => event.title.includes(first.titleZh)));

    const human = stillActive.factions.faction_1;
    human.money = 1000;
    human.reservedMoney = 0;
    const option = first.options.find((entry) => entry.effect.money < 0);
    const selected = engine.submitPlayerOperations(stillActive, human.id, [{
        type: ACTION_TYPES.RESOLVE_THEATER_EVENT,
        event_id: first.id,
        option_id: option.id,
    }]);
    assert.equal(selected.playerOperationFeedback.accepted, 1);
    assert.equal(selected.factions[human.id].money, 1000 + option.effect.money);
    assert.equal(selected.theaterEvents.activeEvent, null);
    assert.equal(selected.theaterEvents.history[0].worldEraId, ERA_IDS.PRIMITIVE);

    const beforeNext = selected.theaterEvents.nextEventAtMs;
    selected.simulationTimeMs = beforeNext;
    assert.equal(processTheaterEventsTick(selected).worldEraId, ERA_IDS.INDUSTRIAL);
});

test('超时分支只结算一次且固定种子的原始事件不会连续抽中同一剧本', () => {
    const { game } = createEventGame([ERA_IDS.PRIMITIVE, ERA_IDS.PRIMITIVE]);
    const first = processTheaterEventsTick(game, THEATER_EVENT_INTERVAL_MS);
    game.simulationTimeMs = first.expiresAtMs;
    assert.equal(resolveTheaterEventChoice(game, 'faction_1', { eventId: first.id, optionId: first.options[0].id }).ok, false);
    processTheaterEventsTick(game);
    assert.equal(game.theaterEvents.history[0].choicesByFactionId.faction_1.autoTimedOut, true);
    processTheaterEventsTick(game);
    assert.equal(game.theaterEvents.history.length, 1);

    const restored = sanitizeGameForLoad(game);
    assert.deepEqual(
        processTheaterEventsTick(game, game.theaterEvents.nextEventAtMs),
        processTheaterEventsTick(restored, restored.theaterEvents.nextEventAtMs),
    );
    assert.notEqual(game.theaterEvents.activeEvent.templateId, first.templateId);
});

test('混合时代中，世界事件发放现代军事编队也检查领取势力的时代', () => {
    const { game } = createEventGame([ERA_IDS.PRIMITIVE, ERA_IDS.MODERN, ERA_IDS.MODERN]);
    const auction = THEATER_EVENT_CATALOG.find((event) => event.id === 'arms_auction');
    game.factions.faction_1.money = 2000;
    game.theaterEvents = {
        activeEvent: {
            id: auction.id,
            expiresAtMs: 100,
            options: structuredClone(auction.options),
            choicesByFactionId: {},
        },
    };
    const result = resolveTheaterEventChoice(game, 'faction_1', { eventId: auction.id, optionId: 'buy_armor' });
    assert.equal(result.ok, false);
    assert.match(result.error, /时代/);
    assert.equal(game.factions.faction_1.money, 2000);
    assert.equal(resolveTheaterEventChoice(game, 'faction_1', { eventId: auction.id, optionId: 'pass' }).ok, true);
});

test('全球危机在实时经济周期按时代抽取并参与计算，既有危机按原时限运行', () => {
    const { game } = createEventGame([ERA_IDS.PRIMITIVE, ERA_IDS.PRIMITIVE]);
    const opponent = game.factions.faction_2;
    opponent.era = createInitialFactionEraState(ERA_IDS.SILICON);
    game.simulationTimeMs = 240_000;
    game.realtime.lastEconomyTickMs = game.simulationTimeMs - ECONOMY_TICK_MS;
    game.lastNaturalCrisisId = 'ABUNDANT_MIGRATION';
    for (let count = 0; count < 160 && !game.activeCrisis; count += 1) {
        game.simulationTimeMs += ECONOMY_TICK_MS;
        processEconomyTicks(game);
    }
    assert.equal(game.activeCrisis?.id, 'FORAGE_DROUGHT');
    assert.equal(game.activeCrisis.worldEraId, ERA_IDS.PRIMITIVE);
    const territory = Object.values(game.territories).find((candidate) => candidate.owner === 'faction_1');
    assert.ok(territory);
    const beforeFunding = calculateTerritoryEconomyMetrics(game, territory);
    const withoutCrisis = calculateTerritoryEconomyMetrics({ ...game, activeCrisis: null }, territory);
    assert.ok(beforeFunding.taxIncome < withoutCrisis.taxIncome);

    game.activeCrisis = createActiveCrisisState('QUANTUM_BREAKTHROUGH');
    game.simulationTimeMs += ECONOMY_TICK_MS;
    processEconomyTicks(game);
    assert.equal(game.activeCrisis.id, 'QUANTUM_BREAKTHROUGH');
    assert.equal(game.activeCrisis.tickProgress, 1);
});
