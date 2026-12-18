import test from 'node:test';
import assert from 'node:assert/strict';
import {
    BROADCAST_BUBBLE_LIMIT,
    BROADCAST_BUBBLE_TTL_MS,
    BROADCAST_CATEGORIES,
    formatShortModelBadge,
    recordBroadcastBubble,
    resolveBubbleAnchorTerritoryId,
    selectMapBroadcastBubbles,
} from '../../src/game/broadcastBubbles.js';
import { RealtimeSimulationEngine } from '../../src/engine/RealtimeSimulationEngine.js';
import { areBroadcastBubblesEqual, selectActiveBroadcastBubbles } from '../../src/store/hudSnapshotSelectors.js';
import { commitCaptureBreakthrough } from '../../src/game/combat/frontlineTerritoryControl.js';
import { createInitialGameState } from '../../src/game/utils.js';
import { installMockTerritoryCatalog } from '../helpers/mockTerritoryCatalog.js';

function deepFreeze(obj) {
    if (!obj || typeof obj !== 'object' || Object.isFrozen(obj)) {
        return obj;
    }
    Object.freeze(obj);
    Object.values(obj).forEach((val) => deepFreeze(val));
    return obj;
}

test('formatShortModelBadge compacts provider prefixes, human flags, and fallbacks', () => {
    assert.equal(formatShortModelBadge({ isHuman: true, model: 'gpt-4o' }), 'HUMAN');
    assert.equal(formatShortModelBadge({ source: 'player' }), 'HUMAN');
    assert.equal(formatShortModelBadge({ model: 'deepseek/deepseek-reasoner' }), 'deepseek-reasoner');
    assert.equal(formatShortModelBadge({ model: 'deepseek/deepseek-v4.1-flash' }), 'deepseek-v4.1-flash');
    assert.equal(formatShortModelBadge({ model: 'anthropic/claude-3-7-sonnet-20250219' }), 'claude-3.7-sonnet');
    assert.equal(formatShortModelBadge({ providerLabel: 'Qwen Cloud' }), 'Qwen Cloud');
    assert.equal(formatShortModelBadge({ source: 'local_rule' }), 'LOCAL AI');
});

test('recordBroadcastBubble deduplicates per faction, preserves frozen input, and caps list length', () => {
    const state = {
        simulationTimeMs: 10000,
        factions: {
            f1: { id: 'f1', name: 'Alpha', color: '#ef4444' },
            f2: { id: 'f2', name: 'Beta', color: '#3b82f6' },
        },
        territories: {
            cap_1: { id: 'cap_1', owner: 'f1', is_capital: true },
            cap_2: { id: 'cap_2', owner: 'f2', is_capital: true },
        },
        realtime: { nextBubbleId: 1 },
        broadcastBubbles: [],
    };

    const frozenState = deepFreeze(structuredClone(state));
    assert.equal(recordBroadcastBubble(frozenState, { factionId: 'f1', text: 'Should noop' }), null);

    // Low priority followed by higher priority replaces same-faction bubble
    recordBroadcastBubble(state, {
        factionId: 'f1',
        category: BROADCAST_CATEGORIES.STRATEGY,
        priority: 60,
        text: 'Reinforcing frontier.',
        modelBadge: 'qwen-max',
    });
    assert.equal(state.broadcastBubbles.length, 1);

    recordBroadcastBubble(state, {
        factionId: 'f1',
        category: BROADCAST_CATEGORIES.BETRAYAL,
        priority: 95,
        text: 'Tearing up the non-aggression treaty!',
    });
    assert.equal(state.broadcastBubbles.length, 1);
    assert.equal(state.broadcastBubbles[0].category, BROADCAST_CATEGORIES.BETRAYAL);

    // Recent higher-priority bubble isn't overwritten by immediate lower-priority same-faction noise
    state.simulationTimeMs = 12000;
    recordBroadcastBubble(state, {
        factionId: 'f1',
        category: BROADCAST_CATEGORIES.STRATEGY,
        priority: 64,
        text: 'Routine check.',
    });
    assert.equal(state.broadcastBubbles[0].category, BROADCAST_CATEGORIES.BETRAYAL);

    // Distinct dummy factions cap at BROADCAST_BUBBLE_LIMIT
    for (let i = 0; i < BROADCAST_BUBBLE_LIMIT + 5; i += 1) {
        const fid = `fx_${i}`;
        state.factions[fid] = { id: fid, name: fid, color: '#22c55e' };
        state.territories[`t_${i}`] = { id: `t_${i}`, owner: fid, is_capital: true };
        recordBroadcastBubble(state, {
            factionId: fid,
            text: `Declaration ${i}`,
            createdAtMs: 20000 + i * 100,
        });
    }
    assert.equal(state.broadcastBubbles.length, BROADCAST_BUBBLE_LIMIT);
});

test('selectMapBroadcastBubbles filters expired bubbles, orders by priority, and derives fallback', () => {
    const baseGame = {
        simulationTimeMs: 50000,
        factions: {
            f1: { id: 'f1', name: 'Red', color: '#ef4444' },
            f2: { id: 'f2', name: 'Blue', color: '#3b82f6' },
            f3: { id: 'f3', name: 'Gold', color: '#eab308' },
            f4: { id: 'f4', name: 'Green', color: '#22c55e' },
        },
        territories: {
            t1: { id: 't1', owner: 'f1', is_capital: true },
            t2: { id: 't2', owner: 'f2', is_capital: true },
            t3: { id: 't3', owner: 'f3', is_capital: true },
            t4: { id: 't4', owner: 'f4', is_capital: true },
        },
        broadcastBubbles: [
            { id: 'b1', factionId: 'f1', territoryId: 't1', category: 'strategy', priority: 64, text: 'Hold the line', createdAtMs: 45000 },
            { id: 'b_exp', factionId: 'f2', territoryId: 't2', category: 'strategy', priority: 99, text: 'Expired', createdAtMs: 50000 - BROADCAST_BUBBLE_TTL_MS - 100 },
            { id: 'b3', factionId: 'f3', territoryId: 't3', category: 'betrayal', priority: 95, text: 'Surprise offensive!', createdAtMs: 49000 },
            { id: 'b4', factionId: 'f4', territoryId: 't4', category: 'combat', priority: 82, text: 'Breaking through', createdAtMs: 48000 },
        ],
    };

    const visible = selectMapBroadcastBubbles(baseGame, { maxVisible: 2 });
    assert.deepEqual(visible.map((b) => b.id), ['b3', 'b4']);

    // Selector + comparator stability check
    const reduxState = { game: { game: baseGame }, history: { viewingTurn: -1 } };
    const sel1 = selectActiveBroadcastBubbles(reduxState);
    const sel2 = selectActiveBroadcastBubbles({ ...reduxState, game: { game: { ...baseGame } } });
    assert.equal(areBroadcastBubblesEqual(sel1, sel2), true);
    assert.equal(resolveBubbleAnchorTerritoryId(baseGame, { factionId: 'f2' }), 't2');

    // Fallback when broadcastBubbles is absent
    const fallbackGame = {
        simulationTimeMs: 10000,
        factions: baseGame.factions,
        territories: baseGame.territories,
        aiStates: { f1: { lastModel: 'gpt-4o-mini', lastThinkAtMs: 9000 } },
        thoughtBubble: { factionId: 'f1', text: 'Expanding north front.', intent: 'aggressive', decisionRecordId: 'd1' },
    };
    const fbVisible = selectMapBroadcastBubbles(fallbackGame, { maxVisible: 3 });
    assert.equal(fbVisible.length, 1);
    assert.equal(fbVisible[0].modelBadge, 'gpt-4o-mini');
    assert.equal(fbVisible[0].territoryId, 't1');
});

test('RealtimeSimulationEngine.submitAiDecision emits map broadcastBubble safely with frozen input', () => {
    installMockTerritoryCatalog();
    const initial = createInitialGameState([
        { name: 'Steel Pact', isHuman: false },
        { name: 'Blue Union', isHuman: false },
    ]);
    const engine = new RealtimeSimulationEngine();
    const state0 = engine.initializeState(initial);
    const aiFactionId = Object.keys(state0.factions)[0];
    const frozenBefore = deepFreeze(structuredClone(state0));

    const state1 = engine.submitAiDecision(frozenBefore, aiFactionId, {
        proposals: [],
        reasoningSummary: '集中重装甲集群威慑东翼防线。',
    }, {
        source: 'llm',
        model: 'deepseek/deepseek-chat',
        providerLabel: 'DeepSeek',
        latencyMs: 950,
    });

    assert.ok(Array.isArray(state1.broadcastBubbles));
    assert.equal(state1.broadcastBubbles.length, 1);
    assert.equal(state1.broadcastBubbles[0].factionId, aiFactionId);
    assert.equal(state1.broadcastBubbles[0].modelBadge, 'deepseek-chat');
    assert.match(state1.broadcastBubbles[0].text, /集中重装甲/);
});

test('commitCaptureBreakthrough immediately refreshes supply connectivity and uses display name', () => {
    installMockTerritoryCatalog();
    const initial = createInitialGameState([
        { name: 'Faction 6', isHuman: false },
        { name: 'Steel Union', isHuman: false },
    ]);
    const engine = new RealtimeSimulationEngine();
    const state = engine.initializeState(initial);
    const [atkId, defId] = Object.keys(state.factions);

    state.territories.Alpha.owner = atkId;
    state.territories.Alpha.is_capital = true;
    state.territories.Bravo.owner = atkId;
    state.territories.Bravo.is_capital = false;

    // 占领前靶地块处于孤立断补状态
    state.territories.Charlie.owner = defId;
    state.territories.Charlie.is_capital = false;
    state.territories.Charlie.is_supplied = false;
    state.territories.Charlie.supply_load_ratio = 2.0;
    state.territories.Charlie.has_supply_shortage = true;
    state.territories.Charlie.supply = 0;

    state.territories.Delta.owner = defId;
    state.territories.Delta.is_capital = true;

    const mission = {
        id: 'm_capture_test',
        type: 'ASSAULT_TERRITORY',
        factionId: atkId,
        targetTerritoryId: 'Charlie',
        sourceTerritoryIds: ['Bravo'],
        assignedEntityIds: [],
    };
    const res = commitCaptureBreakthrough(state, state.territories.Charlie, mission, {}, {
        env: { sourceId: 'Bravo' },
        collapsed: true,
        captureMode: 'COLLAPSE',
        collapseReason: '经持续激烈抗战后守军防线韧性崩溃',
        defenders: [],
        powerRatio: 2.2,
        now: 12000,
    });

    assert.equal(res.captured, true);
    assert.equal(state.territories.Charlie.owner, atkId);
    assert.equal(state.territories.Charlie.is_supplied, true);
    assert.equal(state.territories.Charlie.has_supply_shortage, false);
    assert.ok(state.territories.Charlie.supply > 0);
    const latestEvent = state.totalWarSandbox.combatEvents.recent[0];
    assert.ok(latestEvent?.message?.includes('Faction 6'));
    assert.equal(latestEvent.message.includes(atkId), false);
});
