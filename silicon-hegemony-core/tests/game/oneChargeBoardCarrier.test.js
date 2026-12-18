import test from 'node:test';
import assert from 'node:assert/strict';
import { RealtimeSimulationEngine } from '../../src/engine/RealtimeSimulationEngine.js';
import { buildProceduralCampaignGameState } from '../../src/game/campaignMap/campaignGameInitializer.js';
import { ACTION_TYPES as A } from '../../src/game/constants.js';
import { ERA_IDS } from '../../src/game/eraCatalog.js';
import { RESOURCE_TYPES as R } from '../../src/game/economyResourceCatalog.js';
import { getBattlefieldSimulation } from '../../src/game/battlefield/battlefieldRegistry.js';
import { recordEquipmentObjectiveResult } from '../../src/game/battlefield/autonomy/autonomyGoalPolicy.js';
import { stepStrategicWorldObjectives } from '../../src/game/battlefield/autonomy/autonomyGoals.js';
import { normalizeTotalWarSandboxState } from '../../src/game/totalWarSandboxSchema.js';
import { getFormationProductionQuote, advanceArmyProductionQueues } from '../../src/game/formations/armyProductionSystem.js';
import { boardPieceCharge } from '../../src/game/formations/boardPieceCharge.js';
import { getTransportVehicleProfile } from '../../src/game/battlefield/transportFleet.js';
import { defaultObjectiveBudget, MODELED_EQUIPMENT_PROFILES } from '../../src/game/battlefield/autonomy/regionalObjectives.js';

const player = 'faction_1', branch = 'heavy_event_carrier';
let session = 0;
function open() {
    const raw = buildProceduralCampaignGameState([{ name: 'Blue', isHuman: true }, { name: 'Orange', isHuman: false }],
        { archetype: 'coastal_rim', startingEra: ERA_IDS.MODERN, pixelSandbox: true, mapSeed: 'one-charge-factory', regionCount: 24 });
    raw.battlefieldSessionId = 'one-charge-factory-' + ++session;
    const engine = new RealtimeSimulationEngine();
    const state = engine.initializeState(raw);
    const faction = state.factions[player];
    faction.money = 50_000;
    const site = Object.values(state.worldSites.byId).find(row => row.isCapital && row.ownerFactionId === player);
    // An already-operating vehicle factory and completed research are the start fixture, not fabricated deliveries.
    const factory = { ...site, id: 'fixture:vehicle-factory', kind: 'vehicle_factory', status: 'operational', hp: 100, level: 1 };
    state.worldSites.byId[factory.id] = factory;
    for (const id of ['mod_combined_mechanized', 'mod_unit_heavy_event_carrier']) {
        faction.era.plans.completedIds.push(id);
    }
    const settlementId = state.totalWarSandbox.settlements.byTerritoryId[site.regionId];
    for (const key of [R.INDUSTRIAL_MATERIALS, R.FUEL, R.METAL, R.MACHINE_PARTS]) {
        state.totalWarSandbox.settlements.byId[settlementId].storage[key] = 5_000;
    }
    return { engine, state, regionId: site.regionId, factory, faction };
}

test('the modern carrier is a distinct selectable factory order; era and an operating factory precede queueing', () => {
    const { state, regionId, factory, faction } = open();
    assert.ok(MODELED_EQUIPMENT_PROFILES.some(row => row.id === branch && row.minEraIndex === 3));
    const quote = () => getFormationProductionQuote(state, player, regionId, branch);
    const startingMoney = faction.money;
    faction.era.index = 2;
    assert.equal(quote().ok, false);
    faction.era.index = 3;
    factory.status = 'ruined';
    assert.equal(quote().ok, false);
    assert.equal(state.factions[player].money, startingMoney);
    factory.status = 'operational';
    assert.equal(quote().ok, true, quote().error);
});

test('real road transport keeps its transport budget and queue instead of becoming a board entity', () => {
    const { engine, state: start, regionId } = open();
    const goal = { type: A.SANDBOX_AUTONOMY_GOAL, kind: 'equipment_target', regionIds: [regionId], count: 1 };
    assert.equal(defaultObjectiveBudget(start, player, goal, { equipmentKind: 'road', count: 1 }),
        getTransportVehicleProfile('road', 3).cost);
    assert.equal(defaultObjectiveBudget(start, player, goal, { equipmentKind: branch, count: 1 }),
        MODELED_EQUIPMENT_PROFILES.find(p => p.id === branch).deployCostMoney);
    const state = engine.submitPlayerOperations(start, player, [{ ...goal, equipmentKind: 'road',
        moneyBudget: 5000, cargoBudget: 1000, requestId: 'real-road-order' }]);
    assert.equal(state.playerOperationFeedback.accepted, 1);
    const sim = getBattlefieldSimulation(state.battlefieldSessionId);
    sim.simTimeSec = 23;
    stepStrategicWorldObjectives(sim, state);
    assert.ok(sim.transportFleetByFaction.get(player)?.buildQueue.some(o => o.mode === 'road' && o.goalId));
    assert.equal(state.totalWarSandbox.productionQueue.some(o => o.branch === 'road'), false);
});

test('normal equipment objective manufactures two independent pieces; one use is durable through a cold sandbox reload', () => {
    const fixture = open();
    const { engine, regionId } = fixture;
    let state = fixture.state;
    const submit = (actions) => { state = engine.submitPlayerOperations(state, player, actions); return state.playerOperationFeedback; };
    assert.equal(submit([{ type: A.SANDBOX_AUTONOMY_GOAL, kind: 'equipment_target', regionIds: [regionId],
        equipmentKind: branch, count: 2, moneyBudget: 5000, cargoBudget: 1000, requestId: 'two-board-pieces' }]).accepted, 1);
    const sim = getBattlefieldSimulation(state.battlefieldSessionId);
    const completeOne = (tick) => {
        sim.simTimeSec = tick;
        stepStrategicWorldObjectives(sim, state);
        const order = state.totalWarSandbox.productionQueue.find(job => job.branch === branch);
        assert.ok(order, 'objective must actually pay for and queue a vehicle');
        // Complete the normal factory queue (not an editor spawn); report its receipt to the objective.
        const { completed } = advanceArmyProductionQueues(state, order.durationMs + 1, tick * 1000 + 0.125,
            (id, ok) => recordEquipmentObjectiveResult(sim, id, ok));
        assert.equal(completed.length, 1);
        return completed[0].id;
    };
    const first = completeOne(21);
    const second = completeOne(42);
    const get = (id) => state.totalWarSandbox.entities.byId[id];
    const cmd = { type: A.USE_BOARD_PIECE_CHARGE, unit_id: first, territory_id: regionId, produced_at_ms: get(first).metadata.producedAtMs };
    assert.equal(boardPieceCharge(get(first)), 1);
    assert.equal(boardPieceCharge(get(second)), 1);
    assert.equal(submit([{ ...cmd, territory_id: 'wrong' }]).accepted, 0);
    assert.equal(submit([{ ...cmd, produced_at_ms: cmd.produced_at_ms + 1 }]).accepted, 0);
    assert.equal(submit([{ ...cmd, target: regionId }]).accepted, 0);
    const stranger = engine.submitPlayerOperations(state, 'faction_2', [cmd]);
    assert.equal(stranger.playerOperationFeedback.accepted, 0);
    assert.equal(boardPieceCharge(get(first)), 1);
    const [oldHp, oldRegion] = [get(first).hp, get(first).territoryId];
    assert.equal(submit([cmd]).accepted, 1);
    assert.equal(boardPieceCharge(get(first)), 0);
    assert.equal(boardPieceCharge(get(second)), 1);
    assert.equal(get(first).hp, oldHp);
    assert.equal(get(first).territoryId, oldRegion);
    assert.equal(submit([cmd]).accepted, 0);
    const read = JSON.parse(JSON.stringify(state.totalWarSandbox));
    state.totalWarSandbox = normalizeTotalWarSandboxState(read);
    assert.equal(boardPieceCharge(get(first)), 0);
    assert.equal(submit([cmd]).accepted, 0);
    assert.equal(state.worldEvents.filter(e => e.sourceSystem === 'board_piece_activation').length, 1);
    assert.equal(boardPieceCharge(get(second)), 1);
    assert.equal(boardPieceCharge({ type: branch, metadata: {} }), 0);
    const freshEngine = new RealtimeSimulationEngine();
    const restored = freshEngine.initializeState(JSON.parse(JSON.stringify(state)));
    assert.equal(boardPieceCharge(restored.totalWarSandbox.entities.byId[first]), 0);
    assert.equal(boardPieceCharge(restored.totalWarSandbox.entities.byId[second]), 1);
    assert.equal(freshEngine.submitPlayerOperations(restored, player, [cmd]).playerOperationFeedback.accepted, 0);
});
