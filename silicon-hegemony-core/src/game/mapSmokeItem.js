import { getFactionEraIndex } from './eras/eraIndex.js';
import { TECHNOLOGY_IDS, TECHNOLOGY_PROFILES } from './technologyCatalog.js';

const TECH = TECHNOLOGY_IDS.SMOKE_PROJECTION;
// Board-game timers, counted only while the simulation runs.
export const MAP_SMOKE_DURATION_MS = 12_000;
export const MAP_SMOKE_RECHARGE_MS = 30_000;

export function activeMapSmoke(faction, nowMs) {
    const mark = faction?.mapSmokeItem;
    return mark && Number.isFinite(nowMs) && Number.isFinite(mark.usedAtMs)
        && nowMs >= mark.usedAtMs && nowMs < mark.usedAtMs + MAP_SMOKE_DURATION_MS
        && typeof mark.territoryId === 'string' ? mark : null;
}

const NO_MARKS = Object.freeze([]);

// Render-only projection: neither inventory revision nor research status belongs in this view.
export function projectMapSmokeMarks(factions, nowMs, regionsById, visibleTerritoryIds = null) {
    let marks = null;
    for (const faction of Object.values(factions ?? {})) {
        const mark = activeMapSmoke(faction, nowMs);
        if (!mark || (visibleTerritoryIds && !visibleTerritoryIds.has(mark.territoryId))) continue;
        const region = regionsById?.[mark.territoryId];
        if (!region || !Number.isFinite(region.planeX) || !Number.isFinite(region.planeY)) continue;
        (marks ??= []).push({ territoryId: mark.territoryId, usedAtMs: mark.usedAtMs });
    }
    return marks ?? NO_MARKS;
}

export function mapSmokeVisualKey(marks) {
    return marks.length ? JSON.stringify(marks.map(({ territoryId, usedAtMs }) => [territoryId, usedAtMs])) : '';
}

export function getMapSmokeItemView(state, factionId, territoryId) {
    const faction = state?.factions?.[factionId];
    const now = state?.simulationTimeMs;
    const slot = faction?.mapSmokeItem;
    const revision = Number.isSafeInteger(slot?.revision) ? slot.revision : 0;
    const remainingMs = Number.isFinite(slot?.usedAtMs) && Number.isFinite(now)
        ? Math.max(0, slot.usedAtMs + MAP_SMOKE_RECHARGE_MS - now) : 0;
    let reason = 'ready';
    if (!state?.pixelSandboxEnabled || !faction?.isHuman || faction.id !== factionId || !Number.isFinite(now)) reason = 'unavailable';
    else if (getFactionEraIndex(faction, -1) < TECHNOLOGY_PROFILES[TECH].minimumEraIndex) reason = 'era';
    else if (!faction.technology?.completed?.includes(TECH)) reason = faction.technology?.researching?.technologyId === TECH ? 'researching' : 'research';
    else if (remainingMs > 0) reason = 'recharging';
    else if (!territoryId || state.territories?.[territoryId]?.owner !== factionId
        || !Object.hasOwn(state.campaignMap?.regionsById ?? {}, territoryId)) reason = 'location';
    return { reason, ready: reason === 'ready', revision, remainingMs };
}

export function useMapSmokeItem(state, factionId, { territoryId, expectedRevision } = {}) {
    const status = getMapSmokeItemView(state, factionId, territoryId);
    if (!status.ready) return { ok: false, reason: 'map_smoke.' + status.reason };
    if (expectedRevision !== status.revision) return { ok: false, reason: 'map_smoke.stale' };
    const revision = status.revision + 1;
    state.factions[factionId].mapSmokeItem = { territoryId, revision, usedAtMs: state.simulationTimeMs };
    return { ok: true, revision, territoryId };
}
