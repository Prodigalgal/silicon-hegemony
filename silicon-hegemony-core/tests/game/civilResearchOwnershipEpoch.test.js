import test from 'node:test';
import assert from 'node:assert/strict';
import { RealtimeSimulationEngine } from '../../src/engine/RealtimeSimulationEngine.js';
import { createInitialGameState } from '../../src/game/utils.js';
import { getBattlefieldSimulation, disposeBattlefieldSimulation } from '../../src/game/battlefield/battlefieldRegistry.js';
import { createActiveCrisisState } from '../../src/game/crisisCatalog.js';
import { RESOURCE_TYPES } from '../../src/game/economyResourceCatalog.js';
import { advanceEconomySimulation } from '../../src/game/economyResourceSystem.js';
import { advanceCivilianSimulation } from '../../src/game/totalWarSandboxCivilianSystem.js';
import { TECHNOLOGY_IDS as T } from '../../src/game/technologyCatalog.js';
import { civilResearchPriority } from '../../src/ai/strategy/civilResearchPriority.js';
import { createLocalRuleCommandDecision, selectNextTechnologyForFaction, summarizeFactionShortageProfile } from '../../src/ai/strategy/localCommandPlanner.js';

const OLD = 'faction_1';
const NEW = 'faction_2';

function fixture(t) {
    const engine = new RealtimeSimulationEngine();
    const state = engine.initializeState(createInitialGameState([
        { name: 'North', isHuman: true }, { name: 'South', isHuman: false },
    ], { startMode: 'PROCEDURAL_CAMPAIGN', mapSeed: 'MOTOR-POOL-LOOP-01', archetype: 'continental',
        regionCount: 44, startingEra: 'modern', frontierFounding: true, pixelSandbox: true }));
    const battlefield = getBattlefieldSimulation(state.battlefieldSessionId);
    t.after(() => disposeBattlefieldSimulation(state.battlefieldSessionId));
    const sb = state.totalWarSandbox;
    const id = sb.settlements.byFactionId[OLD][0];
    const region = sb.settlements.byId[id].territoryId;
    for (const town of Object.values(sb.settlements.byId)) {
        for (const resource of Object.values(RESOURCE_TYPES)) town.storage[resource] = 100;
    }
    Object.assign(sb.settlements.byId[id].storage, { food: 0, grain: 0 });
    for (const land of Object.values(state.territories)) land.satisfaction = 32;
    state.simulationTimeMs = 10_000;
    state.activeCrisis = createActiveCrisisState('MARKET_CRASH', 0);
    advanceEconomySimulation(state, { nowMs: state.simulationTimeMs, battlefield });
    assert.equal(sb.economy.bySettlementId[id].factionId, OLD);
    assert.equal(sb.economy.bySettlementId[id].shortages.food.severity, 1);
    assert.equal(civilResearchPriority(state, state.factions[OLD])?.technologyId, T.MODULAR_CITY_SERVICES);
    assert.equal(civilResearchPriority(state, state.factions[NEW])?.technologyId, T.CRISIS_DIPLOMACY);

    // The independent civilian and economic clocks produce a legal interval with mixed provenance.
    state.territories[region] = { ...state.territories[region], owner: NEW };
    state.simulationTimeMs += 50;
    advanceCivilianSimulation(state, 50, { nowMs: state.simulationTimeMs });
    const town = sb.settlements.byId[id];
    assert.equal(town.factionId, NEW);
    assert.ok(sb.settlements.byFactionId[NEW].includes(id));
    assert.equal(town.resourceShortages.food.severity, 1);
    assert.equal(sb.economy.bySettlementId[id].factionId, OLD);
    return { state, engine, sb, battlefield, id, town };
}

test('local AI admits current civil crisis research without importing the former owner\'s food shortage', t => {
    const { state, engine, sb, id } = fixture(t);
    const decision = createLocalRuleCommandDecision(NEW, { ...state, battlefieldSummary: null }, { responseLanguage: 'en' });
    assert.equal(decision.researchSelection, T.CRISIS_DIPLOMACY);
    const accepted = engine.submitAiDecision(state, NEW, { researchSelection: decision.researchSelection,
        reasoningSummary: decision.reasoningSummary, commandIntents: [], proposals: [] }, { source: 'local_rules' });
    assert.equal(accepted.factions[NEW].technology.researching.technologyId, T.CRISIS_DIPLOMACY);
    assert.equal(selectNextTechnologyForFaction(accepted.factions[NEW], accepted), null);
    assert.equal(sb.economy.bySettlementId[id].factionId, OLD, 'selection does not rewrite the ledger');
});

test('fallback ignores both stale shortage copies until a real settlement cycle reports an owned deficit', t => {
    const { state, sb, id, town, battlefield } = fixture(t);
    state.activeCrisis = null;
    const faction = state.factions[NEW];
    const unafflicted = { ...state, totalWarSandbox: { ...sb, settlements: { ...sb.settlements,
        byId: { ...sb.settlements.byId, [id]: { ...town, resourceShortages: {}, productionLineSummary: null } } },
    economy: { ...sb.economy, bySettlementId: { ...sb.economy.bySettlementId, [id]: {} } } } };
    const baseline = selectNextTechnologyForFaction(faction, unafflicted);
    assert.notEqual(baseline, T.MODULAR_CITY_SERVICES);
    // Force the ordinary fallback entry independently of civilResearchPriority's primary selector.
    const fallback = { ...state, totalWarSandbox: { ...sb, settlements: { ...sb.settlements, byFactionId: {} } } };
    assert.equal(selectNextTechnologyForFaction(faction, fallback), baseline);
    assert.equal(selectNextTechnologyForFaction(faction, state), baseline);
    assert.equal(civilResearchPriority(state, faction), null);
    state.simulationTimeMs = 20_000;
    advanceEconomySimulation(state, { nowMs: state.simulationTimeMs, battlefield });
    assert.equal(sb.economy.bySettlementId[id].factionId, NEW);
    assert.equal(sb.economy.bySettlementId[id].shortages.food.severity, 1);
    assert.equal(civilResearchPriority(state, faction)?.technologyId, T.MODULAR_CITY_SERVICES);
    assert.notEqual(civilResearchPriority(state, state.factions[OLD])?.technologyId, T.MODULAR_CITY_SERVICES);
});

test('mismatched settlement or territory records suppress the copied pressure; unsigned legacy evidence still works', t => {
    const { state, sb, id, town } = fixture(t);
    const faction = state.factions[NEW];
    const shortages = town.resourceShortages;
    // Only the newly owned district is affected by the current crisis. A stale
    // ledger must not suppress real satisfaction alongside old shortage data.
    for (const land of Object.values(state.territories)) land.satisfaction = 90;
    state.territories[town.territoryId].satisfaction = 32;
    for (const fields of [{ settlementId: 'another-town', territoryId: town.territoryId },
        { settlementId: id, territoryId: 'another-region' }]) {
        sb.economy.bySettlementId[id] = { ...fields, factionId: NEW, shortages };
        assert.equal(civilResearchPriority(state, faction)?.technologyId, T.CRISIS_DIPLOMACY);
    }
    sb.economy.bySettlementId[id] = { shortages };
    assert.equal(civilResearchPriority(state, faction)?.technologyId, T.MODULAR_CITY_SERVICES);
    delete sb.economy.bySettlementId[id];
    assert.equal(civilResearchPriority(state, faction)?.technologyId, T.MODULAR_CITY_SERVICES);
});

function sparseSettlement() {
    // Older summaries may omit the settlement's own id, though its index keys
    // (and the authoritative settlement id on the economy row) are preserved.
    const faction = { id: 'a', technology: { completed: [], unlocked: [] } };
    const town = { territoryId: 'r' };
    const economy = {};
    const state = {
        pixelSandboxEnabled: true,
        factions: { a: faction },
        territories: { r: { id: 'r', owner: 'a' } },
        totalWarSandbox: {
            settlements: { byId: { s: town }, byFactionId: { a: ['s'] } },
            economy: { bySettlementId: economy },
        },
    };
    return { state, faction, town, economy };
}

test('sparse saves discard explicitly foreign shortages in research, without changing ordinary summaries', () => {
    const { state, faction, town, economy } = sparseSettlement();
    const neutralChoice = selectNextTechnologyForFaction(faction, state);
    assert.notEqual(neutralChoice, T.MODULAR_CITY_SERVICES);
    const shortages = { food: { severity: 1 } };
    economy.s = { settlementId: 's', territoryId: 'r', factionId: 'b', shortages };
    town.resourceShortages = shortages;
    assert.equal(civilResearchPriority(state, faction), null);
    assert.equal(selectNextTechnologyForFaction(faction, state), neutralChoice);
    assert.equal(summarizeFactionShortageProfile(state, faction.id).shortagesByResource.food, 1);
    assert.equal(economy.s.factionId, 'b');
    assert.equal(town.resourceShortages.food.severity, 1);
});

test('sparse saves retain current and unsigned shortages but do not count an unowned region', () => {
    const { state, faction, economy } = sparseSettlement();
    const neutralChoice = selectNextTechnologyForFaction(faction, state);
    const shortages = { food: { severity: 1 } };
    const row = { settlementId: 's', territoryId: 'r', shortages };
    for (const owner of [{ factionId: 'a' }, {}, { factionId: null }]) {
        economy.s = { ...row, ...owner };
        assert.equal(civilResearchPriority(state, faction)?.technologyId, T.MODULAR_CITY_SERVICES);
        // No faction index forces the normal research summary, independently of the primary selector.
        state.totalWarSandbox.settlements.byFactionId = {};
        assert.equal(selectNextTechnologyForFaction(faction, state), T.MODULAR_CITY_SERVICES);
        state.totalWarSandbox.settlements.byFactionId = { a: ['s'] };
    }
    state.territories.r.owner = null;
    assert.equal(civilResearchPriority(state, faction), null);
    assert.equal(selectNextTechnologyForFaction(faction, state), neutralChoice);
});
