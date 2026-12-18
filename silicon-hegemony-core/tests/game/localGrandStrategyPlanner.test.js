import test from 'node:test';
import assert from 'node:assert/strict';
import { RealtimeSimulationEngine } from '../../src/engine/RealtimeSimulationEngine.js';
import {
    createLocalRuleCommandDecision,
    evaluateLocalStrategicStrikeGate,
    selectLocalRuleCommandIntent,
    selectNextTechnologyForFaction,
    summarizeFactionShortageProfile,
} from '../../src/ai/strategy/localCommandPlanner.js';
import {
    WAR_GOAL_TYPES,
    createWarGoal,
    declareWar,
    proposeCeasefire,
    upsertWarGoal,
} from '../../src/game/diplomacySystem.js';
import { RESOURCE_TYPES } from '../../src/game/economyResourceCatalog.js';
import { TECHNOLOGY_IDS } from '../../src/game/technologyCatalog.js';
import {
    BUILDING_ENTITY_TYPES,
    COMMAND_INTENT_TYPES,
    UNIT_ENTITY_TYPES,
    VEHICLE_ENTITY_TYPES,
    createWorldEntity,
    indexWorldEntities,
} from '../../src/game/totalWarSandboxSchema.js';
import { createInitialGameState } from '../../src/game/utils.js';
import { installMockTerritoryCatalog } from '../helpers/mockTerritoryCatalog.js';

function createStrategyState() {
    installMockTerritoryCatalog();
    const engine = new RealtimeSimulationEngine();
    const state = engine.initializeState(createInitialGameState([
        { name: 'Blue Federation', isHuman: true },
        { name: 'Red Union', isHuman: false },
    ]));
    state.simulationTimeMs = 15000;
    return { engine, state };
}

function setSettlementShortages(state, territoryId, factionId, shortages = {}) {
    const settlementId = state.totalWarSandbox.settlements.byTerritoryId[territoryId];
    const settlement = state.totalWarSandbox.settlements.byId[settlementId];
    settlement.factionId = factionId;
    settlement.resourceShortages = shortages;
    state.totalWarSandbox.economy.bySettlementId[settlementId] = {
        settlementId,
        factionId,
        territoryId,
        shortages,
    };
    return settlement;
}

test('shortage-driven research selects matching civilian and military bottleneck technologies', () => {
    const { state } = createStrategyState();
    state.territories.Alpha.owner = 'faction_1';
    state.territories.Bravo.owner = 'faction_2';

    setSettlementShortages(state, 'Alpha', 'faction_1', {
        [RESOURCE_TYPES.POWER]: { severity: 0.9, amount: 12 },
    });
    assert.equal(selectNextTechnologyForFaction(state.factions.faction_1, state), TECHNOLOGY_IDS.SMART_GRID);

    setSettlementShortages(state, 'Alpha', 'faction_1', {
        [RESOURCE_TYPES.FOOD]: { severity: 0.92, amount: 14 },
    });
    assert.equal(selectNextTechnologyForFaction(state.factions.faction_1, state), TECHNOLOGY_IDS.MODULAR_CITY_SERVICES);

    setSettlementShortages(state, 'Alpha', 'faction_1', {
        [RESOURCE_TYPES.COMPUTE]: { severity: 0.88, amount: 10 },
    });
    assert.equal(selectNextTechnologyForFaction(state.factions.faction_1, state), TECHNOLOGY_IDS.AI_COMMAND_ASSIST);

    state.factions.faction_1.technology.completed = [TECHNOLOGY_IDS.AI_COMMAND_ASSIST];
    assert.equal(selectNextTechnologyForFaction(state.factions.faction_1, state), TECHNOLOGY_IDS.SEMICONDUCTOR_FABRICATION);

    state.factions.faction_1.technology.completed = [TECHNOLOGY_IDS.DRONE_COORDINATION];
    setSettlementShortages(state, 'Alpha', 'faction_1', {
        [RESOURCE_TYPES.BULLET_AMMUNITION]: { severity: 0.9, amount: 11 },
    });
    assert.equal(selectNextTechnologyForFaction(state.factions.faction_1, state), TECHNOLOGY_IDS.PRECISION_FIRES);
});

test('severe resource shortage prefers economy/supply recovery over blind assault', () => {
    const { state } = createStrategyState();
    state.territories.Alpha.owner = 'faction_1';
    state.territories.Bravo.owner = 'faction_2';
    state.territories.Alpha.civilian_factories = 2;
    state.territories.Alpha.supply_depots = 1;
    state.territories.Alpha.factories = 1;
    state.factions.faction_1.money = 1200;
    state.totalWarSandbox.entities = indexWorldEntities([
        createWorldEntity({
            id: 'tank_alpha',
            type: VEHICLE_ENTITY_TYPES.TANK,
            factionId: 'faction_1',
            territoryId: 'Alpha',
        }),
        createWorldEntity({
            id: 'engineer_alpha',
            type: UNIT_ENTITY_TYPES.ENGINEER,
            factionId: 'faction_1',
            territoryId: 'Alpha',
        }),
        createWorldEntity({
            id: 'defender_bravo_1',
            type: VEHICLE_ENTITY_TYPES.TANK,
            factionId: 'faction_2',
            territoryId: 'Bravo',
        }),
        createWorldEntity({
            id: 'defender_bravo_2',
            type: UNIT_ENTITY_TYPES.INFANTRY,
            factionId: 'faction_2',
            territoryId: 'Bravo',
        }),
    ]);

    // Severe power + ammunition shortage -> prefers shortage-relieving BUILD over blind attack.
    setSettlementShortages(state, 'Alpha', 'faction_1', {
        [RESOURCE_TYPES.BULLET_AMMUNITION]: { severity: 0.9, amount: 10 },
        [RESOURCE_TYPES.POWER]: { severity: 0.8, amount: 9 },
    });
    const profile = summarizeFactionShortageProfile(state, 'faction_1');
    assert.equal(profile.severeShortage, true);
    assert.equal(profile.dominantResource, RESOURCE_TYPES.BULLET_AMMUNITION);
    assert.equal(profile.recommendedBuildingType, 'military_factory');

    const recoveredIntent = selectLocalRuleCommandIntent('faction_1', state, { responseLanguage: 'zh' });
    assert.equal(recoveredIntent.type, COMMAND_INTENT_TYPES.BUILD);
    assert.equal(recoveredIntent.buildingType, 'military_factory');
    assert.ok(recoveredIntent.reason && recoveredIntent.reason.trim().length > 0);
});

test('active war goals guide target selection and ceasefire suppresses hostile assault', () => {
    installMockTerritoryCatalog({
        adjacencyById: {
            Alpha: ['Bravo', 'Charlie'],
            Bravo: ['Alpha'],
            Charlie: ['Alpha'],
            Delta: [],
        },
    });
    const engine = new RealtimeSimulationEngine();
    const state = engine.initializeState(createInitialGameState([
        { name: 'Blue', isHuman: true },
        { name: 'Red', isHuman: false },
    ]));
    state.territories.Alpha.owner = 'faction_1';
    state.territories.Bravo.owner = 'faction_2';
    state.territories.Charlie.owner = 'faction_2';
    const war = declareWar(state, 'faction_1', 'faction_2', { nowMs: 1000 });
    state.totalWarSandbox.diplomacy.relations[war.relationKey] = war.relation;
    state.totalWarSandbox.diplomacy = upsertWarGoal(state.totalWarSandbox.diplomacy, createWarGoal({
        id: 'goal_claim_charlie',
        type: WAR_GOAL_TYPES.RESOURCE_CLAIM,
        attackerFactionId: 'faction_1',
        defenderFactionId: 'faction_2',
        targetTerritoryIds: ['Charlie'],
        createdAtMs: 1000,
    }));
    state.totalWarSandbox.entities = indexWorldEntities([
        createWorldEntity({
            id: 'tank_alpha_1',
            type: VEHICLE_ENTITY_TYPES.TANK,
            factionId: 'faction_1',
            territoryId: 'Alpha',
        }),
        createWorldEntity({
            id: 'infantry_bravo',
            type: UNIT_ENTITY_TYPES.INFANTRY,
            factionId: 'faction_2',
            territoryId: 'Bravo',
        }),
        createWorldEntity({
            id: 'infantry_charlie',
            type: UNIT_ENTITY_TYPES.INFANTRY,
            factionId: 'faction_2',
            territoryId: 'Charlie',
        }),
    ]);

    const goalDrivenIntent = selectLocalRuleCommandIntent('faction_1', state, { responseLanguage: 'en' });
    assert.equal(goalDrivenIntent.type, COMMAND_INTENT_TYPES.ASSAULT);
    assert.equal(goalDrivenIntent.targetTerritory, 'Charlie');
    assert.match(goalDrivenIntent.reason, /resource_claim/i);

    // Once ceasefire is active, local planner refuses to assault faction_2.
    const ceasefire = proposeCeasefire(state, 'faction_1', 'faction_2', { nowMs: 5000 });
    state.totalWarSandbox.diplomacy.relations[ceasefire.relationKey] = ceasefire.relation;
    const ceasefireIntent = selectLocalRuleCommandIntent('faction_1', state, { responseLanguage: 'en' });
    assert.notEqual(ceasefireIntent?.type, COMMAND_INTENT_TYPES.ASSAULT);
});

test('strict STRIKE restraint blocks auto-STRIKE without diplomacy, recon, high-value target, and SEAD clearance', () => {
    const { state } = createStrategyState();
    state.territories.Alpha.owner = 'faction_1';
    state.territories.Bravo.owner = 'faction_1';
    state.territories.Charlie.owner = 'faction_2';
    state.factions.faction_1.scouted_territories = [];
    state.totalWarSandbox.entities = indexWorldEntities([
        createWorldEntity({
            id: 'silo_alpha',
            type: BUILDING_ENTITY_TYPES.MISSILE_SILO,
            factionId: 'faction_1',
            territoryId: 'Alpha',
            metadata: { missileStockpile: 3 },
        }),
        createWorldEntity({
            id: 'command_charlie',
            type: BUILDING_ENTITY_TYPES.COMMAND_CENTER,
            factionId: 'faction_2',
            territoryId: 'Charlie',
            hp: 1000,
        }),
        createWorldEntity({
            id: 'aa_charlie_1',
            type: BUILDING_ENTITY_TYPES.AIR_DEFENSE_SITE,
            factionId: 'faction_2',
            territoryId: 'Charlie',
            hp: 600,
        }),
        createWorldEntity({
            id: 'aa_charlie_2',
            type: BUILDING_ENTITY_TYPES.AIR_DEFENSE_SITE,
            factionId: 'faction_2',
            territoryId: 'Charlie',
            hp: 600,
        }),
    ]);

    // 1. Peace + unscouted + dense AA -> blocked on diplomacy, recon, and air defense.
    let gate = evaluateLocalStrategicStrikeGate('faction_1', state, { responseLanguage: 'en' });
    assert.equal(gate.allowed, false);
    assert.ok(gate.blockedReasons.includes('strike_requires_war_retaliation_or_deterrence'));
    assert.ok(gate.blockedReasons.includes('missing_recon_confidence'));
    assert.ok(gate.blockedReasons.includes('air_defense_not_suppressed'));
    assert.equal(gate.seadRequired, true);

    // 2. Declare war + facility_strike goal, still unscouted -> still blocked on recon & AA.
    const war = declareWar(state, 'faction_1', 'faction_2', { nowMs: 1000 });
    state.totalWarSandbox.diplomacy.relations[war.relationKey] = war.relation;
    state.totalWarSandbox.diplomacy = upsertWarGoal(state.totalWarSandbox.diplomacy, createWarGoal({
        id: 'goal_strike_charlie',
        type: WAR_GOAL_TYPES.FACILITY_STRIKE,
        attackerFactionId: 'faction_1',
        defenderFactionId: 'faction_2',
        targetTerritoryIds: ['Charlie'],
        createdAtMs: 1000,
    }));
    gate = evaluateLocalStrategicStrikeGate('faction_1', state, { responseLanguage: 'en' });
    assert.equal(gate.allowed, false);
    assert.ok(gate.blockedReasons.includes('missing_recon_confidence'));
    assert.ok(gate.blockedReasons.includes('air_defense_not_suppressed'));

    // 3. Scout Charlie -> still blocked because 2 intact AA sites give > 55% intercept chance.
    state.factions.faction_1.scouted_territories = ['Charlie'];
    gate = evaluateLocalStrategicStrikeGate('faction_1', state, { responseLanguage: 'en' });
    assert.equal(gate.allowed, false);
    assert.equal(gate.reconConfirmed, true);
    assert.ok(gate.blockedReasons.includes('air_defense_not_suppressed'));

    // 4. Remove high-value targets (leave only militia) & remove AA -> blocked on no_high_value_target.
    state.totalWarSandbox.entities = indexWorldEntities([
        createWorldEntity({
            id: 'silo_alpha',
            type: BUILDING_ENTITY_TYPES.MISSILE_SILO,
            factionId: 'faction_1',
            territoryId: 'Alpha',
            metadata: { missileStockpile: 3 },
        }),
        createWorldEntity({
            id: 'militia_charlie',
            type: UNIT_ENTITY_TYPES.MILITIA,
            factionId: 'faction_2',
            territoryId: 'Charlie',
            hp: 80,
        }),
    ]);
    gate = evaluateLocalStrategicStrikeGate('faction_1', state, { responseLanguage: 'en' });
    assert.equal(gate.allowed, false);
    assert.ok(gate.blockedReasons.includes('no_high_value_target'));

    // 5. All gates satisfied: war + facility_strike goal + scouted + high-value command center + suppressed AA -> allowed!
    state.totalWarSandbox.entities = indexWorldEntities([
        createWorldEntity({
            id: 'silo_alpha',
            type: BUILDING_ENTITY_TYPES.MISSILE_SILO,
            factionId: 'faction_1',
            territoryId: 'Alpha',
            metadata: { missileStockpile: 3 },
        }),
        createWorldEntity({
            id: 'command_charlie',
            type: BUILDING_ENTITY_TYPES.COMMAND_CENTER,
            factionId: 'faction_2',
            territoryId: 'Charlie',
            hp: 1000,
        }),
    ]);
    gate = evaluateLocalStrategicStrikeGate('faction_1', state, { responseLanguage: 'en' });
    assert.equal(gate.allowed, true);
    assert.equal(gate.candidateIntent.type, COMMAND_INTENT_TYPES.STRIKE);
    assert.equal(gate.candidateIntent.targetTerritory, 'Charlie');
    assert.equal(gate.candidateIntent.targetEntityId, 'command_charlie');
    assert.ok(gate.candidateIntent.reason.trim().length > 0);

    const decision = createLocalRuleCommandDecision('faction_1', state, { responseLanguage: 'en' });
    assert.equal(decision.strikeAssessment.allowed, true);
    assert.ok(decision.commandIntents.length >= 1);
    assert.equal(decision.commandIntents[0].type, COMMAND_INTENT_TYPES.STRIKE);
    decision.commandIntents.forEach((intent) => {
        assert.equal(typeof intent.reason, 'string');
        assert.ok(intent.reason.trim().length > 0, `Intent ${intent.type} missing reason`);
    });
});

test('every local CommandIntent produced across mission types includes a non-empty reason', () => {
    const { state } = createStrategyState();
    state.territories.Alpha.owner = 'faction_1';
    state.territories.Bravo.owner = 'faction_2';
    state.factions.faction_1.money = 1000;
    state.totalWarSandbox.entities = indexWorldEntities([
        createWorldEntity({
            id: 'infantry_alpha',
            type: UNIT_ENTITY_TYPES.INFANTRY,
            factionId: 'faction_1',
            territoryId: 'Alpha',
        }),
        createWorldEntity({
            id: 'engineer_alpha',
            type: UNIT_ENTITY_TYPES.ENGINEER,
            factionId: 'faction_1',
            territoryId: 'Alpha',
        }),
    ]);

    for (const responseLanguage of ['zh', 'en']) {
        const decision = createLocalRuleCommandDecision('faction_1', state, { responseLanguage });
        assert.ok(decision.commandIntents.length > 0);
        decision.commandIntents.forEach((intent) => {
            assert.equal(typeof intent.reason, 'string');
            assert.ok(intent.reason.trim().length > 0);
        });
    }
});
