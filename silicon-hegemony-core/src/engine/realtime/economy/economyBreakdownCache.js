import { calculateFactionEconomyBreakdown } from './territoryEconomy.js';

/**
 * HUD 每帧都会读取势力经济摘要，而完整测算需要遍历全部领地与编制实体。
 * 以 250ms 为桶缓存，避免 60FPS 下重复做同一份全量经济扫描（约 10~15 倍开销削减）。
 */
const CACHE_TTL_MS = 250;
const cacheByFaction = new Map();

export function getCachedFactionEconomyBreakdown(state, factionId) {
    if (!state || !factionId) return null;
    const faction = state.factions?.[factionId];
    if (!faction) return null;
    const timeMs = Number(state.simulationTimeMs) || 0;
    const bucket = Math.floor(timeMs / CACHE_TTL_MS);
    const key = `${bucket}|${faction.money ?? 0}|${state.turn?.number ?? 0}|${state.chronicle?.length ?? 0}`;
    const cached = cacheByFaction.get(factionId);
    if (cached && cached.key === key) return cached.value;
    const value = calculateFactionEconomyBreakdown(state, factionId);
    cacheByFaction.set(factionId, { key, value });
    if (cacheByFaction.size > 24) {
        for (const id of cacheByFaction.keys()) {
            if (id !== factionId) cacheByFaction.delete(id);
        }
    }
    return value;
}
