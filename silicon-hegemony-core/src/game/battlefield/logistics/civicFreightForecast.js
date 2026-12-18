import { areFactionsAllied } from '../../diplomacySystem.js';
import { isPassablePlanePoint } from '../continuousPathfinding.js';
import { circuitRoadPath } from './civilianRoadCircuit.js';
import { isRationCargo } from './settlementCargo.js';
import { roughSupplyEtaSec, shipmentEtaSec } from './settlementSupplyForecast.js';

const roadEtas = new WeakMap();

function arrivalSite(state, leg, fallbackId = null, road = false) {
    if (!leg || leg.constructionSiteId) return null;
    const territory = state.territories?.[leg.targetTerritory];
    const site = state.worldSites?.byId?.[leg.receivingSiteId ?? fallbackId];
    if (!territory?.owner || (leg.targetFactionId && territory.owner !== leg.targetFactionId)
        || !site || site.ownerFactionId !== territory.owner || site.regionId !== leg.targetTerritory
        || site.status !== 'operational' || !(site.hp > 0) || site.decommission
        || (road && site.disabled && isRationCargo(leg.cargo))
        || state.totalWarSandbox?.settlements?.byTerritoryId?.[territory.id ?? leg.targetTerritory] !== leg.targetSettlementId) return null;
    return site;
}

function roadFollowUpSeconds(state, era, first, second) {
    const map = state.campaignMap;
    if (!map || !isPassablePlanePoint(map,first.planeX,first.planeY)
        || !isPassablePlanePoint(map,second.planeX,second.planeY)) return Infinity;
    const revision = map.sandboxTerrainRevision ?? 0;
    let cache = roadEtas.get(map);
    if (cache?.revision !== revision) {
        cache = { revision, entries: new Map() };
        roadEtas.set(map, cache);
    }
    const key = [era,first.id,first.planeX,first.planeY,second.id,second.planeX,second.planeY].join(':');
    if (cache.entries.has(key)) return cache.entries.get(key);
    const path = circuitRoadPath(state,first.planeX,first.planeY,second);
    const dwell = roughSupplyEtaSec('road',era,first,first);
    let eta = path ? dwell : Infinity;
    let previous = first;
    for(const [planeX,planeY] of path ?? []) {
        const next = { planeX, planeY };
        eta += roughSupplyEtaSec('road',era,previous,next)-dwell;
        previous = next;
    }
    if (cache.entries.size >= 256) cache.entries.delete(cache.entries.keys().next().value);
    cache.entries.set(key,eta);
    return eta;
}

export function liveFreightArrivals(state, convoy) {
    const first = convoy?.shipment;
    if (!first || convoy.shipmentRecovery || convoy.payloadDelivered || convoy.status === 'crashing') return [];
    const firstSite = arrivalSite(state,first,convoy.targetSiteId,convoy.mode==='road');
    if (!firstSite || (firstSite.ownerFactionId !== convoy.factionId
        && !areFactionsAllied(state,convoy.factionId,firstSite.ownerFactionId))) return [];
    const etaSec = shipmentEtaSec(convoy);
    const result = [{ leg:first, site:firstSite, etaSec }];
    const second = first.circuitNext;
    const secondSite = convoy.mode === 'road' && arrivalSite(state,second,null,true);
    if (secondSite && secondSite.ownerFactionId === convoy.factionId && firstSite.ownerFactionId === convoy.factionId) {
        const travel = roadFollowUpSeconds(state,convoy.eraIndex,firstSite,secondSite);
        if (Number.isFinite(travel)) result.push({ leg:second, site:secondSite, etaSec:etaSec+travel });
    }
    return result;
}
