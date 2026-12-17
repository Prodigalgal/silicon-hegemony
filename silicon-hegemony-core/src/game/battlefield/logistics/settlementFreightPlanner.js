import { getAllowedConvoyModesForEra, getFactionEraIndex } from '../../eraCatalog.js';
import { RESOURCE_TYPES, resolveUnreservedStorageCap } from '../../economyResourceCatalog.js';
import { getFactionVehicleAvailability } from '../transportFleet.js';
import { collectFactionAirbaseAnchors, collectFactionCities, collectOperationalDocks } from './logisticsFacilities.js';
import { collectRoadCargoWarehouses } from './roadCargoWarehouses.js';
import { getOperationalSettlementWarehouse, getSettlementCargoEndpoint } from './settlementCargo.js';
import { indexAdmissionHold } from '../simulation/medicalAdmissionCommitments.js';
import { availableSettlementFreight, civicRoadDepartureFuel, dispatchSettlementSupplyOrder, settlementFreightCapacity } from './settlementFreightDispatch.js';
import { freightLegEtaSec, roughSupplyEtaSec } from './settlementSupplyForecast.js';

export const MAX_FREIGHT_LEGS = 3;
const MAX_NODES = 14;
const PROBES_PER_DEPTH = 9;
const LABELS_PER_DEPTH = 5;
const HANDOFF_DELAY_SEC = 6;

function enumerateFreightNodes(sim, state, factionId, destinationId, resource, heldStock) {
    const era = getFactionEraIndex(state.factions?.[factionId], 3);
    const fleet = getAllowedConvoyModesForEra(era).map(mode => [mode, getFactionVehicleAvailability(sim, factionId, mode)]);
    const modes = fleet.filter(([, availability]) => availability.total > 0).map(([mode]) => mode);
    const idleModes = new Set(fleet.filter(([, availability]) => availability.available > 0).map(([mode]) => mode));
    const nodes = new Map();
    const admissionHolds = resource === RESOURCE_TYPES.FOOD || resource === RESOURCE_TYPES.MEDICINE
        ? indexAdmissionHold(sim,state) : new Map();
    const roadFuel = civicRoadDepartureFuel(state,era,resource);
    const addFacility = (site, mode) => {
        const id = site.regionId;
        const endpoint = getOperationalSettlementWarehouse(state, site.id, factionId, { territoryId: id });
        if (!endpoint || !id) return;
        let node = nodes.get(id);
        if (!node) {
            const { territory, settlement } = endpoint;
            node = { id, anchor: site, facilities: {}, depotFuel: settlement.storage[RESOURCE_TYPES.FUEL] ?? 0,
                headroom: Math.max(0, resolveUnreservedStorageCap(resource, settlement, territory)
                - (settlement.storage[resource] ?? 0)), supply: heldStock
                ? (id === heldStock.territoryId ? heldStock.amount : 0) : availableSettlementFreight(state, settlement, resource, true, false, admissionHolds.get(id)) };
            nodes.set(id, node);
        }
        node.facilities[mode] ??= site;
    };
    if (modes.includes('road')) {
        for (const { site } of collectRoadCargoWarehouses(state, factionId, { resource })) addFacility(site, 'road');
    }
    if (modes.includes('sea')) {
        for (const site of collectOperationalDocks(state, factionId)) addFacility(site, 'sea');
    }
    const airports = modes.includes('air') ? new Set(collectFactionAirbaseAnchors(state, factionId).map(row => row[3].regionId)) : null;
    const railLinks = new Set();
    if (modes.includes('rail')) {
        for (const track of sim.railCorridors ?? []) {
            if (track.status !== 'operational') continue;
            railLinks.add(`${track.fromSiteId}:${track.toSiteId}`);
            railLinks.add(`${track.toSiteId}:${track.fromSiteId}`);
        }
    }
    if (airports || railLinks.size) {
        for (const site of collectFactionCities(state, factionId)) {
            if (airports?.has(site.regionId)) addFacility(site, 'air');
            if (railLinks.size) addFacility(site, 'rail');
        }
    }
    const destination = nodes.get(destinationId);
    if (!destination) return null;
    const rank = (node) => Math.hypot(node.anchor.planeX - destination.anchor.planeX, node.anchor.planeY - destination.anchor.planeY);
    const nearby = [...nodes.values()].filter(node => node.id !== destinationId)
        .sort((a, b) => rank(a) - rank(b) || a.id.localeCompare(b.id));
    // Include donors and terminals even when several ordinary towns cluster beside the destination.
    const candidates = new Set(nearby.filter(node => node.supply >= 1).slice(0, 5));
    const terminals = ['sea', 'rail', 'air'].map(mode => nearby.filter(row => row.facilities[mode]));
    for (let rank = 0; rank < 4 && candidates.size < MAX_NODES; rank++) {
        for (const list of terminals) {
            if (list[rank] && candidates.size < MAX_NODES) candidates.add(list[rank]);
        }
    }
    for (const node of nearby) {
        if (candidates.size >= MAX_NODES) break;
        candidates.add(node);
    }
    return { destination, nodes: [...candidates].slice(0, MAX_NODES), era, idleModes, railLinks, roadFuel };
}

function candidateLegs(layout, layer, resource, excluded, lastDepth) {
    const candidates = [];
    for (const label of layer) {
        for (const origin of layout.nodes) {
            if (label.visited.includes(origin.id) || excluded.has(origin.id)) continue;
            if (origin.supply < 1 && (origin.headroom < 1 || lastDepth)) continue;
            for (const [mode, receiver] of Object.entries(label.node.facilities)) {
                const departure = origin.facilities[mode];
                if (!departure || (lastDepth && !layout.idleModes.has(mode))
                    || (mode === 'road' && origin.depotFuel < layout.roadFuel)
                    || (mode === 'rail' && !layout.railLinks.has(`${departure.id}:${receiver.id}`))) continue;
                const amount = Math.min(label.amount, settlementFreightCapacity(mode, resource), label.node.headroom);
                if (amount < 1) continue;
                const eta = roughSupplyEtaSec(mode, layout.era, departure, receiver);
                candidates.push({ label, origin, mode, amount, estimate: label.etaSec + eta });
            }
        }
    }
    return candidates.sort((a, b) => a.estimate - b.estimate || b.amount - a.amount || a.origin.id.localeCompare(b.origin.id));
}

export function planSettlementFreight(sim, state, factionId, {
    destinationId, resource, amount, budget, heldStock = null, excluded = [], minimumLegs = 2, maximumLegs = MAX_FREIGHT_LEGS,
}) {
    const finalEndpoint = getSettlementCargoEndpoint(state, destinationId);
    if (finalEndpoint?.territory.owner !== factionId || budget < minimumLegs || maximumLegs < minimumLegs) return null;
    const layout = enumerateFreightNodes(sim, state, factionId, destinationId, resource, heldStock);
    if (!layout?.nodes.some(node => node.supply >= 1)) return null;
    const destination = layout.destination;
    const avoid = new Set(excluded);
    let layer = [{ node: destination, legs: [], visited: [destination.id], etaSec: 0, amount }];
    let best = null;
    const quotes = new Map();
    const history = sim.settlementShipmentHistory[factionId] ?? [];
    for (let depth = 1; depth <= maximumLegs && layer.length; depth++) {
        let probes = 0;
        const next = [];
        for (const candidate of candidateLegs(layout, layer, resource, avoid, depth === maximumLegs)) {
            const { label, origin, mode } = candidate;
            const quoteKey = `${origin.id}:${label.node.id}:${mode}`;
            if (!quotes.has(quoteKey)) {
                if (probes >= PROBES_PER_DEPTH) continue;
                probes++;
                const quote = dispatchSettlementSupplyOrder(sim, state, factionId, {
                    originTerritory: origin.id, targetTerritory: label.node.id, transportMode: mode,
                    amount: settlementFreightCapacity(mode, resource), resource, routeQuote: true,
                });
                if (quote.ok) quote.etaSec = freightLegEtaSec(quote, history);
                quotes.set(quoteKey, quote);
            }
            const leg = quotes.get(quoteKey);
            if (!leg.ok) continue;
            const possible = Math.floor(Math.min(candidate.amount, leg.capacity));
            if (possible < 1) continue;
            const etaSec = label.etaSec + leg.etaSec + (depth > 1 ? HANDOFF_DELAY_SEC : 0);
            const legs = [leg, ...label.legs];
            const originFuelLoad = mode === 'road' && resource === RESOURCE_TYPES.FUEL && !heldStock ? layout.roadFuel : 0;
            const load = Math.floor(Math.min(possible, origin.supply-originFuelLoad, budget / depth));
            if (depth >= minimumLegs && load > 0 && layout.idleModes.has(mode)) {
                const score = etaSec * (1 + (amount - load) / amount);
                if (!best || score < best.score || (score === best.score && load > best.amount)) best = { legs, amount: load, etaSec, score };
            }
            next.push({ node: origin, visited: [origin.id, ...label.visited], legs, amount: possible, etaSec });
        }
        // Keep several destinations in play so a cheap dead end cannot use the whole next frontier.
        const byNode = new Set();
        layer = next.sort((a, b) => a.etaSec - b.etaSec || b.amount - a.amount)
            .filter(label => !byNode.has(label.node.id) && byNode.add(label.node.id)).slice(0, LABELS_PER_DEPTH);
    }
    return best;
}
