import { BROADCAST_CATEGORIES, recordBroadcastBubble } from '../../broadcastBubbles.js';

export function emitThrottledStrategicBubble(sim, state, factionId, {
    title = '战局推演',
    text = '',
    category = BROADCAST_CATEGORIES.STRATEGY,
    priority = 66,
    minIntervalSec = 18,
} = {}) {
    if (!text || !state || Object.isFrozen(state)) return;
    if (!sim._lastAiBubbleSecByFaction) {
        sim._lastAiBubbleSecByFaction = {};
    }
    const lastSec = sim._lastAiBubbleSecByFaction[factionId] ?? -999;
    if (sim.simTimeSec - lastSec < minIntervalSec) return;
    sim._lastAiBubbleSecByFaction[factionId] = sim.simTimeSec;
    recordBroadcastBubble(state, {
        factionId,
        category,
        priority,
        modelBadge: 'SANDBOX AI',
        title,
        text,
    });
}
