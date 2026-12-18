import test from 'node:test';
import assert from 'node:assert/strict';
import {
    CANONICAL_WAR_GOAL_TYPES,
    CEASEFIRE_DURATION_MS,
    DIPLOMACY_STATES,
    SANCTION_DEFAULT_DURATION_MS,
    WAR_GOAL_TYPES,
    canLaunchStrategicStrike,
    createEmptyDiplomacyRoot,
    createWarGoal,
    declareWar,
    evaluateSanctionsEffects,
    evaluateWarGoalProgress,
    evaluateWarGoalsAndCeasefire,
    getActiveSanctions,
    getDiplomaticRelation,
    imposeSanctions,
    liftSanctions,
    recordWarCasualties,
    summarizeDiplomacy,
    upsertWarGoal,
} from '../../src/game/diplomacySystem.js';
import {
    CIVIC_TRADE_PAUSE_MS,
    applyCivicTradePolicy,
    describeCivicTradePolicy,
    isCivicTradeIncomePaused,
} from '../../src/game/civicTradePolicy.js';
import { createMissionFromCommandIntent } from '../../src/game/totalWarSandboxMissionSystem.js';
import { generatePromptForFaction } from '../../src/game/promptGenerator.js';
import { serializeGameLoopDiagnostics } from '../../src/services/gameLoopDiagnostics.js';
import { STRATEGIC_WEAPON_TYPES } from '../../src/game/strategicWeaponCatalog.js';
import {
    BUILDING_ENTITY_TYPES,
    COMBAT_EVENT_TYPES,
    COMMAND_INTENT_TYPES,
    VEHICLE_ENTITY_TYPES,
    createWorldEntity,
    indexWorldEntities,
} from '../../src/game/totalWarSandboxSchema.js';
import { createInitialGameState } from '../../src/game/utils.js';
import { installMockTerritoryCatalog } from '../helpers/mockTerritoryCatalog.js';

function createDiplomacyTestState(overrides = {}) {
    installMockTerritoryCatalog();
    const state = createInitialGameState([
        { name: 'Alpha Republic', isHuman: true },
        { name: 'Bravo Directorate', isHuman: false },
    ]);
    state.simulationTimeMs = 10000;
    state.territories.Alpha.owner = 'faction_1';
    state.territories.Bravo.owner = 'faction_2';
    state.territories.Charlie.owner = 'faction_2';
    state.totalWarSandbox.diplomacy = createEmptyDiplomacyRoot();
    return Object.assign(state, overrides);
}

test('sanctions apply economic/trade/diplomacy pressure while respecting civilian trade-suspension records', () => {
    const state = createDiplomacyTestState({ pixelSandboxEnabled: true });
    state.diplomaticTies = {
        faction_1: { faction_2: { type: 'TRADE_AGREEMENT' } },
        faction_2: { faction_1: { type: 'TRADE_AGREEMENT' } },
    };

    const civicPause = applyCivicTradePolicy(state, 'faction_1', {
        targetFactionId: 'faction_2',
        mode: 'pause',
        expectedRevision: 0,
    });
    assert.equal(civicPause.ok, true);
    const civicBefore = structuredClone(state.totalWarSandbox.diplomacy.civicTradePauses);
    assert.equal(isCivicTradeIncomePaused(state, 'faction_1', 'faction_2'), true);

    const imposed = imposeSanctions(state, 'faction_1', 'faction_2', {
        nowMs: 12000,
        reason: 'border_provocation',
    });
    assert.equal(imposed.ok, true);
    assert.equal(imposed.relation.state, DIPLOMACY_STATES.SANCTIONS);
    assert.ok(imposed.relation.tension >= 18);
    assert.equal(imposed.sanction.preservesCivicTradePause, true);
    assert.equal(imposed.sanction.civicTradeAlreadyPaused, true);
    assert.deepEqual(state.totalWarSandbox.diplomacy.civicTradePauses, civicBefore);
    assert.equal(describeCivicTradePolicy(state, 'faction_1', 'faction_2').paused, true);
    assert.equal(describeCivicTradePolicy(state, 'faction_1', 'faction_2').expiresAtMs, 10000 + CIVIC_TRADE_PAUSE_MS);

    const effects = evaluateSanctionsEffects(state, 'faction_2', { nowMs: 12000 });
    assert.equal(effects.active, true);
    assert.deepEqual(effects.sanctionerIds, ['faction_1']);
    assert.deepEqual(effects.civicTradePausedPartnerIds, ['faction_1']);
    assert.ok(effects.tradeIncomeMultiplier < 1);
    assert.ok(effects.economyOutputMultiplier < 1);
    assert.ok(effects.diplomacyTensionPerTick > 0);
    assert.ok(effects.reputationDrag < 0);

    // Lifting sanctions restores peace/tension cleanly without mutating civicTradePauses.
    const lifted = liftSanctions(state, 'faction_1', 'faction_2', { nowMs: 20000 });
    assert.equal(lifted.ok, true);
    assert.equal(getDiplomaticRelation(state, 'faction_1', 'faction_2').state, DIPLOMACY_STATES.PEACE);
    assert.equal(getActiveSanctions(state, 'faction_2', { nowMs: 20000 }).imposedOnSelf.length, 0);
    assert.deepEqual(state.totalWarSandbox.diplomacy.civicTradePauses, civicBefore);

    // Sanctions expire deterministically once simulation time passes expiresAtMs.
    const timed = imposeSanctions(state, 'faction_1', 'faction_2', {
        nowMs: 30000,
        durationMs: SANCTION_DEFAULT_DURATION_MS,
    });
    assert.equal(timed.ok, true);
    const evaluated = evaluateWarGoalsAndCeasefire(state, { nowMs: 30000 + SANCTION_DEFAULT_DURATION_MS + 1 });
    assert.equal(evaluated.expiredSanctions.length, 1);
    assert.equal(getDiplomaticRelation(state, 'faction_1', 'faction_2').state, DIPLOMACY_STATES.PEACE);
});

test('all 5 war goal types evaluate progress and war goal achievement triggers authoritative ceasefire', () => {
    const state = createDiplomacyTestState();
    const war = declareWar(state, 'faction_1', 'faction_2', { nowMs: 10000, reason: 'border_dispute' });
    state.totalWarSandbox.diplomacy.relations[war.relationKey] = war.relation;

    // Verify canonical war goal normalization across all 5 P7 war goals.
    assert.deepEqual(CANONICAL_WAR_GOAL_TYPES, [
        'border_pressure',
        'resource_claim',
        'facility_strike',
        'deterrence',
        'defensive_buffer',
    ]);
    const borderGoal = createWarGoal({
        id: 'goal_border',
        type: WAR_GOAL_TYPES.BORDER_PRESSURE,
        attackerFactionId: 'faction_1',
        defenderFactionId: 'faction_2',
        targetTerritoryIds: ['Bravo'],
        createdAtMs: 10000,
    });
    const resourceGoal = createWarGoal({
        id: 'goal_resource',
        type: WAR_GOAL_TYPES.RESOURCE_CLAIM,
        attackerFactionId: 'faction_1',
        defenderFactionId: 'faction_2',
        targetTerritoryIds: ['Charlie'],
        targetResourceType: 'fuel',
        createdAtMs: 10000,
    });
    const strikeGoal = createWarGoal({
        id: 'goal_facility',
        type: WAR_GOAL_TYPES.FACILITY_STRIKE,
        attackerFactionId: 'faction_1',
        defenderFactionId: 'faction_2',
        targetTerritoryIds: ['Charlie'],
        targetEntityIds: ['silo_charlie'],
        createdAtMs: 10000,
    });
    const deterrenceGoal = createWarGoal({
        id: 'goal_deterrence',
        type: WAR_GOAL_TYPES.DETERRENCE,
        attackerFactionId: 'faction_1',
        defenderFactionId: 'faction_2',
        deterrenceExhaustionThreshold: 50,
        createdAtMs: 10000,
    });
    const bufferGoal = createWarGoal({
        id: 'goal_buffer',
        type: WAR_GOAL_TYPES.DEFENSIVE_BUFFER,
        attackerFactionId: 'faction_1',
        defenderFactionId: 'faction_2',
        targetTerritoryIds: ['Bravo'],
        createdAtMs: 10000,
    });

    assert.equal(borderGoal.type, 'border_pressure');
    assert.equal(resourceGoal.type, 'resource_claim');
    assert.equal(strikeGoal.type, 'facility_strike');
    assert.equal(deterrenceGoal.type, 'deterrence');
    assert.equal(bufferGoal.type, 'defensive_buffer');

    state.totalWarSandbox.entities = indexWorldEntities([
        createWorldEntity({
            id: 'silo_charlie',
            type: BUILDING_ENTITY_TYPES.MISSILE_SILO,
            factionId: 'faction_2',
            territoryId: 'Charlie',
            hp: 400,
        }),
    ]);
    assert.equal(evaluateWarGoalProgress(state, strikeGoal).satisfied, false);
    state.totalWarSandbox.entities.byId.silo_charlie.state = 'dead';
    state.totalWarSandbox.entities.byId.silo_charlie.hp = 0;
    assert.equal(evaluateWarGoalProgress(state, strikeGoal).satisfied, true);

    state.factions.faction_2.warExhaustion = 55;
    assert.equal(evaluateWarGoalProgress(state, deterrenceGoal).satisfied, true);

    // Achieve border_pressure war goal -> triggers ceasefire with authoritative reason.
    state.totalWarSandbox.diplomacy = upsertWarGoal(state.totalWarSandbox.diplomacy, borderGoal);
    state.territories.Bravo.owner = 'faction_1';
    const resolution = evaluateWarGoalsAndCeasefire(state, { nowMs: 25000 });

    assert.equal(resolution.achievedGoals.length, 1);
    assert.equal(resolution.achievedGoals[0].id, 'goal_border');
    assert.equal(resolution.achievedGoals[0].status, 'achieved');
    assert.equal(resolution.ceasefires.length, 1);
    assert.equal(resolution.ceasefires[0].reason, 'war_goal_achieved');
    assert.equal(resolution.ceasefires[0].event.authoritativeReason, 'war_goal_achieved');
    assert.equal(getDiplomaticRelation(state, 'faction_1', 'faction_2').state, DIPLOMACY_STATES.CEASEFIRE);
    assert.equal(getDiplomaticRelation(state, 'faction_1', 'faction_2').ceasefireUntilMs, 25000 + CEASEFIRE_DURATION_MS);
    assert.ok(state.totalWarSandbox.diplomacy.recentEvents.some((e) => e.type === 'war_goal_achieved'));
    assert.ok(state.totalWarSandbox.diplomacy.recentEvents.some((e) => e.type === 'ceasefire_agreed' && e.reason === 'war_goal_achieved'));
});

test('excessive war casualties fail unresolved war goals and trigger ceasefire/de-escalation event', () => {
    const state = createDiplomacyTestState();
    const war = declareWar(state, 'faction_1', 'faction_2', { nowMs: 5000 });
    state.totalWarSandbox.diplomacy.relations[war.relationKey] = war.relation;
    state.totalWarSandbox.diplomacy = upsertWarGoal(
        state.totalWarSandbox.diplomacy,
        createWarGoal({
            id: 'goal_resource_claim',
            type: WAR_GOAL_TYPES.RESOURCE_CLAIM,
            attackerFactionId: 'faction_1',
            defenderFactionId: 'faction_2',
            targetTerritoryIds: ['Bravo', 'Charlie'],
            createdAtMs: 5000,
        }),
    );

    recordWarCasualties(state, 'faction_1', 'faction_2', { faction_1: 6, faction_2: 2 }, { nowMs: 40000 });
    const resolution = evaluateWarGoalsAndCeasefire(state, { nowMs: 45000 });

    assert.equal(resolution.ceasefires.length, 1);
    assert.equal(resolution.ceasefires[0].reason, 'excessive_casualties');
    assert.equal(resolution.ceasefires[0].event.lossRatio, 3);
    assert.equal(resolution.failedGoals.length, 1);
    assert.equal(resolution.failedGoals[0].id, 'goal_resource_claim');
    assert.equal(resolution.failedGoals[0].status, 'failed');
    assert.equal(resolution.failedGoals[0].resolutionReason, 'excessive_casualties');
    assert.equal(getDiplomaticRelation(state, 'faction_1', 'faction_2').state, DIPLOMACY_STATES.CEASEFIRE);
    assert.ok(state.totalWarSandbox.diplomacy.recentEvents.some((e) => e.type === 'war_goal_failed' && e.reason === 'excessive_casualties'));
});

test('illegal STRIKE without war, retaliation, or deterrence is rejected with structured reason; legal paths pass', () => {
    const state = createDiplomacyTestState();
    state.totalWarSandbox.entities = indexWorldEntities([
        createWorldEntity({
            id: 'launcher_bravo',
            type: VEHICLE_ENTITY_TYPES.MOBILE_MISSILE_LAUNCHER,
            factionId: 'faction_2',
            territoryId: 'Bravo',
        }),
        createWorldEntity({
            id: 'command_alpha',
            type: BUILDING_ENTITY_TYPES.COMMAND_CENTER,
            factionId: 'faction_1',
            territoryId: 'Alpha',
            hp: 1000,
        }),
    ]);

    // 1. Peace without war/retaliation/deterrence -> rejected for AI faction & enforceDiplomacy calls.
    const peaceCheck = canLaunchStrategicStrike(state, 'faction_2', 'faction_1', { nowMs: 10000 });
    assert.equal(peaceCheck.ok, false);
    assert.equal(peaceCheck.reason, 'strike_requires_war_retaliation_or_deterrence');
    assert.deepEqual(peaceCheck.missingConditions, ['war', 'retaliation', 'deterrence']);

    const rejectedPeace = createMissionFromCommandIntent(state, {
        type: COMMAND_INTENT_TYPES.STRIKE,
        factionId: 'faction_2',
        sourceTerritories: ['Bravo'],
        targetTerritory: 'Alpha',
        weaponType: STRATEGIC_WEAPON_TYPES.CRUISE_MISSILE,
    }, { nowMs: 10000, createdBy: 'ai' });
    assert.equal(rejectedPeace.ok, false);
    assert.equal(rejectedPeace.diplomacyRejection.reason, 'strike_requires_war_retaliation_or_deterrence');
    assert.equal(Object.keys(state.totalWarSandbox.missions.byId).length, 0);

    // 2. Retaliation window from enemy missile strike authorizes STRIKE cleanly.
    state.totalWarSandbox.combatEvents.recent = [{
        id: 'evt_enemy_strike_1',
        type: COMBAT_EVENT_TYPES.STRATEGIC_IMPACT,
        factionId: 'faction_1',
        territoryId: 'Bravo',
        damage: 120,
        occurredAtMs: 9500,
    }];
    const retaliationCheck = canLaunchStrategicStrike(state, 'faction_2', 'faction_1', { nowMs: 10000 });
    assert.equal(retaliationCheck.ok, true);
    assert.equal(retaliationCheck.authorization, 'retaliation');

    // 3. Deterrence war goal authorizes STRIKE even without retaliation event.
    state.totalWarSandbox.combatEvents.recent = [];
    state.totalWarSandbox.diplomacy = upsertWarGoal(state.totalWarSandbox.diplomacy, createWarGoal({
        id: 'goal_det',
        type: WAR_GOAL_TYPES.DETERRENCE,
        attackerFactionId: 'faction_2',
        defenderFactionId: 'faction_1',
        targetTerritoryIds: ['Alpha'],
        createdAtMs: 10000,
    }));
    const deterrenceCheck = canLaunchStrategicStrike(state, 'faction_2', 'faction_1', { nowMs: 10000 });
    assert.equal(deterrenceCheck.ok, true);
    assert.equal(deterrenceCheck.authorization, 'deterrence');

    // 4. Active ceasefire hard-blocks STRIKE even if war goal existed.
    const war = declareWar(state, 'faction_2', 'faction_1', { nowMs: 10000 });
    state.totalWarSandbox.diplomacy.relations[war.relationKey] = {
        ...war.relation,
        state: DIPLOMACY_STATES.CEASEFIRE,
        ceasefireUntilMs: 100000,
    };
    const rejectedCeasefire = createMissionFromCommandIntent(state, {
        type: COMMAND_INTENT_TYPES.STRIKE,
        factionId: 'faction_2',
        sourceTerritories: ['Bravo'],
        targetTerritory: 'Alpha',
        weaponType: STRATEGIC_WEAPON_TYPES.CRUISE_MISSILE,
    }, { nowMs: 12000 });
    assert.equal(rejectedCeasefire.ok, false);
    assert.equal(rejectedCeasefire.diplomacyRejection.reason, 'ceasefire_active');

    // 5. Formal war authorizes STRIKE and records strikeAuthorization on mission metadata.
    state.totalWarSandbox.diplomacy.relations[war.relationKey] = war.relation;
    const acceptedWar = createMissionFromCommandIntent(state, {
        type: COMMAND_INTENT_TYPES.STRIKE,
        factionId: 'faction_2',
        sourceTerritories: ['Bravo'],
        targetTerritory: 'Alpha',
        weaponType: STRATEGIC_WEAPON_TYPES.CRUISE_MISSILE,
    }, { nowMs: 12000, createdBy: 'ai' });
    assert.equal(acceptedWar.ok, true);
    assert.equal(acceptedWar.mission.metadata.strikeAuthorization, 'active_war');
});

test('shared diplomacy summary exposes war goals and sanctions consistently across promptGenerator and render_game_to_text', () => {
    const state = createDiplomacyTestState();
    const war = declareWar(state, 'faction_1', 'faction_2', { nowMs: 10000 });
    state.totalWarSandbox.diplomacy.relations[war.relationKey] = war.relation;
    imposeSanctions(state, 'faction_1', 'faction_2', { nowMs: 10500, reason: 'wartime_embargo' });
    state.totalWarSandbox.diplomacy = upsertWarGoal(state.totalWarSandbox.diplomacy, createWarGoal({
        id: 'goal_shared_1',
        type: WAR_GOAL_TYPES.FACILITY_STRIKE,
        attackerFactionId: 'faction_1',
        defenderFactionId: 'faction_2',
        targetTerritoryIds: ['Charlie'],
        createdAtMs: 10000,
    }));

    const summary = summarizeDiplomacy(state, 'faction_1', { verbose: true });
    const promptPayload = JSON.parse(generatePromptForFaction(state.factions.faction_1, {}, state, { responseLanguage: 'zh' }));
    const diagnosticsPayload = JSON.parse(serializeGameLoopDiagnostics(state, { history: { snapshots: [] } }));

    assert.deepEqual(promptPayload.Board.diplomacy.warGoalTypes, CANONICAL_WAR_GOAL_TYPES);
    assert.deepEqual(diagnosticsPayload.diplomacySummary.warGoalTypes, CANONICAL_WAR_GOAL_TYPES);
    assert.equal(summary.activeWarGoals[0].type, 'facility_strike');
    assert.equal(promptPayload.Board.diplomacy.activeWarGoals[0].id, 'goal_shared_1');
    assert.equal(promptPayload.Board.diplomacy.activeWarGoals[0].type, 'facility_strike');
    assert.equal(diagnosticsPayload.diplomacySummary.activeWarGoals[0].id, 'goal_shared_1');
    assert.equal(diagnosticsPayload.diplomacySummary.activeWarGoals[0].type, 'facility_strike');
    assert.deepEqual(promptPayload.Board.diplomacy.sanctionedTargets, ['faction_2']);
    assert.deepEqual(diagnosticsPayload.diplomacySummary.sanctionedTargets, ['faction_2']);
    assert.equal(diagnosticsPayload.diplomacySummary.globalWars.length, 1);
    assert.equal(diagnosticsPayload.diplomacySummary.globalWars[0].goals[0].type, 'facility_strike');
});
