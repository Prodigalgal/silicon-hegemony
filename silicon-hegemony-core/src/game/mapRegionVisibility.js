import { computeFactionIntelSuppression } from './cognitiveWarfare.js';
import { getAlliedFactionIds } from './diplomacySystem.js';
import { getVisibleTerritoryIds } from './mapUtils.js';

// Same generic fog-of-war region view for overlays and their UI cache.
export function projectVisibleMapRegions(state, viewer) {
    const { effectiveVisibilityHops } = computeFactionIntelSuppression(state, viewer.id);
    const visibleTerritoryIds = getVisibleTerritoryIds(viewer.id, state.territories, viewer.scouted_territories,
        { maxHops: effectiveVisibilityHops });
    const allies = getAlliedFactionIds(state, viewer.id);
    for (const allyId of allies) {
        const allyVis = getVisibleTerritoryIds(allyId, state.territories, [],
            { maxHops: Math.max(1, effectiveVisibilityHops - 1) });
        for (const id of allyVis) visibleTerritoryIds.add(id);
    }
    return { visibleTerritoryIds, allies, effectiveVisibilityHops };
}
