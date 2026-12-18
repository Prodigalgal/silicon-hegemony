import assert from 'node:assert/strict';
import test from 'node:test';
import {
    applyGameStateDelta,
    applyGameStateDeltas,
    computeGameStateDelta,
    stripCampaignMapForCheckpoint,
} from '../src/services/client/gameStateDelta.js';
import { createInitialGameState } from '../src/game/utils.js';
import { RealtimeSimulationEngine } from '../src/engine/RealtimeSimulationEngine.js';

function stripCampaignMap(game) {
    return stripCampaignMapForCheckpoint(game);
}

test('computeGameStateDelta and applyGameStateDelta handle nested updates, deletions, and prepend/append lists', () => {
    const prev = {
        simulationTimeMs: 1000,
        isPaused: false,
        campaignMap: { seed: 'STATIC_MAP', hugePolygons: [1, 2, 3] },
        factions: {
            f1: { id: 'f1', money: 100, actionPoints: 5, untouched: { a: 1 } },
            f2: { id: 'f2', money: 200 },
        },
        entities: {
            e1: { id: 'e1', hp: 100 },
            e2: { id: 'e2', hp: 50 },
        },
        log: [
            { id: 'l2', msg: 'second' },
            { id: 'l1', msg: 'first' },
        ],
        broadcastBubbles: [
            { id: 'b1', text: 'hello' },
        ],
    };

    const next = {
        ...prev,
        simulationTimeMs: 2000,
        factions: {
            ...prev.factions,
            f1: { ...prev.factions.f1, money: 125 },
        },
        entities: {
            e1: { id: 'e1', hp: 85 },
            e3: { id: 'e3', hp: 100 },
        },
        log: [
            { id: 'l3', msg: 'third' },
            { id: 'l2', msg: 'second' },
        ],
        broadcastBubbles: [
            { id: 'b1', text: 'hello' },
            { id: 'b2', text: 'world' },
        ],
    };

    const delta = computeGameStateDelta(prev, next);
    assert.ok(delta);
    assert.equal(delta.campaignMap, undefined, 'campaignMap must never appear in delta');
    assert.equal(delta.factions.f2, undefined, 'untouched faction f2 must be omitted');
    assert.deepEqual(delta.entities.e2, { $del: true });
    assert.equal(delta.log.$arr, 'prepend');
    assert.equal(delta.log.items.length, 1);
    assert.equal(delta.broadcastBubbles.$arr, 'append');
    assert.equal(delta.broadcastBubbles.items.length, 1);

    const applied = applyGameStateDelta(prev, delta);
    assert.deepEqual(applied, next);
    assert.equal(applied.campaignMap, prev.campaignMap, 'campaignMap reference preserved');
    assert.equal(applied.factions.f2, prev.factions.f2, 'untouched subtree reference preserved');
    assert.equal(computeGameStateDelta(next, next), null, 'identical state emits null delta');
});

test('real RealtimeSimulationEngine ticks round-trip identically via incremental deltas with huge payload savings', () => {
    const engine = new RealtimeSimulationEngine();
    const factionsConfig = [
        { id: 'faction_1', name: 'Alpha', color: '#e11d48', isHuman: true, commanderName: 'Player' },
        { id: 'faction_2', name: 'Beta', color: '#2563eb', isHuman: false, commanderName: 'Aggressive Warlord' },
        { id: 'faction_3', name: 'Gamma', color: '#10b981', isHuman: false, commanderName: 'Defensive Strategist' },
        { id: 'faction_4', name: 'Delta', color: '#d97706', isHuman: false, commanderName: 'Economic Mastermind' },
    ];
    const startConfig = {
        startMode: 'PROCEDURAL_CAMPAIGN',
        useStrategicBoard: true,
        regionCount: 76,
        archetype: 'continental',
        mapSeed: 'DELTA-VERIFY-2026',
    };

    const initial = engine.initializeState(createInitialGameState(factionsConfig, startConfig));
    const fullSize = Buffer.byteLength(JSON.stringify(stripCampaignMap(initial)), 'utf8');

    let hostState = initial;
    let guestState = JSON.parse(JSON.stringify(initial));
    const deltaHistory = [];
    let totalDeltaBytes = 0;

    for (let tick = 0; tick < 8; tick += 1) {
        const nextHost = engine.advanceSimulation(hostState, 1000);
        const delta = computeGameStateDelta(hostState, nextHost);
        hostState = nextHost;
        if (delta) {
            const encoded = JSON.stringify(delta);
            totalDeltaBytes += Buffer.byteLength(encoded, 'utf8');
            deltaHistory.push({ baseVersion: tick + 1, stateVersion: tick + 2, delta: JSON.parse(encoded) });
        }
    }

    assert.ok(deltaHistory.length > 0, 'simulation ticks should produce deltas');
    guestState = applyGameStateDeltas(guestState, deltaHistory);

    assert.deepEqual(
        JSON.parse(JSON.stringify(stripCampaignMap(guestState))),
        JSON.parse(JSON.stringify(stripCampaignMap(hostState))),
        'guest state after applying sequential missing deltas must match host state identically',
    );

    const avgDeltaBytes = totalDeltaBytes / deltaHistory.length;
    assert.ok(
        avgDeltaBytes < fullSize * 0.35,
        `expected average delta (${Math.round(avgDeltaBytes)}B) to be much smaller than full state (${fullSize}B)`,
    );
});
