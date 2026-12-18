import { computeFactionIntelSuppression } from '../../../game/cognitiveWarfare.js';
import { getVisibleTerritoryIds } from '../../../game/mapUtils.js';
import { WORLD_SITE_KINDS } from '../../../game/sovereignty/worldSiteCatalog.js';
import { getBattlefieldSiteContacts } from '../../../game/battlefield/simulation/battlefieldFactionIntel.js';

export function getKnownRivalSites(state, summary, factionId) {
    const sites = getBattlefieldSiteContacts(summary, factionId)
        .filter((site) => site.observationStatus === 'observed' && site.ownerFactionId !== factionId);
    const observedIds = new Set(sites.map((site) => site.id));
    const faction = state.factions?.[factionId];
    const scoutedTerritories = Array.isArray(faction?.scouted_territories) ? faction.scouted_territories : [];
    const { effectiveVisibilityHops: maxHops } = computeFactionIntelSuppression(state, factionId);
    const knownTerritories = getVisibleTerritoryIds(factionId, state.territories ?? {}, scoutedTerritories, { maxHops });
    for (const [id, territory] of Object.entries(state.territories ?? {})) {
        if (territory?.is_capital) knownTerritories.add(id);
    }
    for (const territoryId of knownTerritories) {
        const territory = state.territories?.[territoryId];
        const region = state.campaignMap?.regionsById?.[territoryId];
        if (!territory?.owner || territory.owner === factionId || !region
            || !Number.isFinite(region.planeX) || !Number.isFinite(region.planeY)) continue;
        // 省域地图标记来自底图，可用于集结布防，但不包含具体设施的实时状态。
        const id = `site:city:${territoryId}`;
        if (observedIds.has(id)) continue;
        sites.push({
            id,
            regionId: territoryId,
            kind: WORLD_SITE_KINDS.CITY,
            name: territory.name ?? region.name,
            planeX: region.planeX,
            planeY: region.planeY,
            ownerFactionId: territory.owner,
            isCapital: Boolean(territory.is_capital),
            observationStatus: 'map',
        });
    }
    return sites;
}
