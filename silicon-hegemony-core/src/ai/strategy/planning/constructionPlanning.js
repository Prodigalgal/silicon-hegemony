import { getSiteConstructionPlan } from '../../../game/sovereignty/siteConstructionProfiles.js';
import { resolveUnreservedStorageCap } from '../../../game/economyResourceCatalog.js';
import { WORLD_SITE_KINDS as K } from '../../../game/sovereignty/worldSiteCatalog.js';
import { querySovereigntyAtPlane } from '../../../game/sovereignty/sovereigntyField.js';
import { findNonOverlappingSiteSpot, makeSiteId } from '../../../game/sovereignty/sites/sitePlacement.js';
import { findAirfieldRunway } from '../../../game/sovereignty/sites/airfieldPlacement.js';
import { getOperationalSettlementWarehouse } from '../../../game/battlefield/logistics/settlementCargo.js';
import { constructionCommitments } from '../../../game/battlefield/logistics/constructionCommitments.js';
import { incomingGrain } from '../../../game/battlefield/society/harvestCapacity.js';
import {
    workRouteMetres, resolveWorkTerritory, workDistanceMetres, WORK_HAUL_RADIUS_METRES, WORK_WAREHOUSE_KINDS,
} from '../../../game/battlefield/logistics/workSupplyArea.js';
import { findDirectionalOwnedBuildSpot } from './expansionSiteSearch.js';
import { hasIndustryBudget, SUPPLY_SITES } from './industryPlanning.js';

// 同一聚落的主城、建材仓库和补给站使用同一份库存。预算只读，不代替工人实际领料。
export function constructionStocks(state, factionId, ownSites, constructingSites, summary, sim) {
    if (!state.pixelSandboxEnabled) return null;
    const stocks = new Map();
    const deliveries = incomingGrain(sim, state.worldSites?.byId, factionId);
    for (const site of ownSites) {
        if (!WORK_WAREHOUSE_KINDS.has(site.kind)) continue;
        const endpoint = getOperationalSettlementWarehouse(state, site.id, factionId);
        if (!endpoint) continue;
        const id = endpoint.territory.id;
        const stock = stocks.get(id) ?? { regionId: id, available: { ...endpoint.settlement.storage }, warehouses: [] };
        if (!stocks.has(id)) {
            stock.foodCapacity = resolveUnreservedStorageCap('food', endpoint.settlement, endpoint.territory);
            stock.grainCapacity = resolveUnreservedStorageCap('grain', endpoint.settlement, endpoint.territory);
            stock.grainDue = deliveries.get(id) ?? 0;
            stock.farmCount = 0;
            stock.portCount = 0;
            stock.producers = new Set();
            stock.planned = new Set();
        }
        if (site.kind === K.MATERIAL_WAREHOUSE) stock.warehouses.unshift(site);
        else stock.warehouses.push(site);
        stocks.set(id, stock);
    }
    if (!stocks.size) return stocks;
    for (const site of ownSites) {
        if (site.kind !== K.FARMSTEAD && site.kind !== K.NAVAL_BASE && !SUPPLY_SITES.has(site.kind)) continue;
        if (site.status !== 'constructing' && (site.status !== 'operational' || site.hp <= 0)) continue;
        const stock = stocks.get(site.regionId) ?? stocks.get(resolveWorkTerritory(state, site, factionId, ownSites));
        if (!stock) continue;
        if (site.kind === K.FARMSTEAD) stock.farmCount++;
        else if (site.kind === K.NAVAL_BASE) stock.portCount++;
        else (site.status === 'constructing' ? stock.planned : stock.producers).add(site.kind);
    }

    // 已预留、已装载或正交付的批次均已从实存扣除。等待和正在申请的工单仍要占用预算。
    for (const [region, required] of constructionCommitments(state, sim, constructingSites, summary, ownSites)) {
        const stock = stocks.get(region);
        if (!stock) continue;
        for (const [resource, amount] of Object.entries(required)) {
            stock.available[resource] = (stock.available[resource] ?? 0) - amount;
        }
    }
    return stocks;
}

function needsFarmExpansion(town) {
    return town.farmCount < 2
        && (town.available.food ?? 0) < town.foodCapacity * 0.6
        && (town.available.grain ?? 0) + town.grainDue < town.grainCapacity * 0.65;
}

function covers(stock, plan) {
    return Object.entries(plan.constructionRecipe).every(([resource, amount]) =>
        (stock.available[resource] ?? 0) >= amount * plan.materialsRequired);
}

export function constructionSources(stocks, kind, eraIndex, anchorCity) {
    if (!stocks) return null;
    const plan = getSiteConstructionPlan(kind, eraIndex);
    const sources = [];
    for (const stock of stocks.values()) {
        if (anchorCity && !stock.warehouses.includes(anchorCity)) continue;
        if (kind === K.FARMSTEAD && !needsFarmExpansion(stock)) continue;
        if (kind === K.NAVAL_BASE && stock.portCount >= 1) continue;
        if (covers(stock, plan) && hasIndustryBudget(stock, kind, plan, eraIndex)) sources.push(stock);
    }
    return sources;
}

function canHaul(state, warehouse, x, y) {
    return workDistanceMetres(warehouse, x, y) <= WORK_HAUL_RADIUS_METRES
        && workRouteMetres(state.campaignMap, warehouse, x, y) <= WORK_HAUL_RADIUS_METRES;
}

function findSuppliedSpot(state, factionId, eraIndex, need, sources, facing, sim) {
    const { kind, anchorPos, isFrontlineFacing, isChokepointPreferred } = need;
    if (!sources || isFrontlineFacing || kind === K.NAVAL_BASE) {
        const spot = findDirectionalOwnedBuildSpot(state, factionId, ...anchorPos, kind, {
            towardX: facing?.[0], towardY: facing?.[1], isFrontlineFacing, isChokepointPreferred, sim,
        });
        if (!spot || !sources) return spot;
        const regionId = resolveWorkTerritory(state, { planeX: spot[0], planeY: spot[1] }, factionId);
        const stock = sources.find(source => source.regionId === regionId);
        return stock?.warehouses.some(site => canHaul(state, site, ...spot)) ? spot : null;
    }
    return findTownSpot(state, factionId, eraIndex, kind, sources, false)
        ?? (SUPPLY_SITES.has(kind) || kind === K.VEHICLE_FACTORY
            ? findTownSpot(state, factionId, eraIndex, kind, sources, true) : null);
}

// Prefer a local plot at any warehouse. If an airport or a narrow coast
// leaves no room, use the same catchment as construction and production.
function findTownSpot(state, factionId, eraIndex, kind, sources, extended) {
    const existingSites = state.worldSites.byId;
    for (const stock of sources) {
        for (const warehouse of stock.warehouses) {
            const spot = findNonOverlappingSiteSpot(state, {
                factionId, kind, desiredX: warehouse.planeX, desiredY: warehouse.planeY, existingSites,
                allowExactDesired: false, startRingWorld: 1.6, maxRingWorld: extended ? 15 : 8,
                angleSeed: state.worldSites.nextSiteSeq ?? 1,
                acceptSpot: (x, y) => {
                    // Assembly itself draws directly from site.regionId. Widen
                    // the search for a plot, never the factory's supply region.
                    const region = extended && SUPPLY_SITES.has(kind) ? resolveWorkTerritory(state, { planeX: x, planeY: y }, factionId)
                        : querySovereigntyAtPlane(state, x, y).regionId;
                    return region === stock.regionId && canHaul(state, warehouse, x, y);
                },
            });
            if (!spot) continue;
            if (kind === K.AIRBASE) {
                const candidate = {
                    kind, ownerFactionId: factionId, planeX: spot[0], planeY: spot[1],
                    id: makeSiteId(kind, state.worldSites.nextSiteSeq ?? 1),
                };
                const runway = findAirfieldRunway(candidate, state.campaignMap, existingSites, state.factions);
                if (!runway || !covers(stock, getSiteConstructionPlan(kind, eraIndex, { runway }))) continue;
            }
            return spot;
        }
    }
    return null;
}

// 选址失败时继续检查后续需求，不让无地可建的高分项目阻塞整轮规划。
export function chooseConstruction(state, factionId, eraIndex, bottlenecks, sourcesByNeed, facing, sim, preferredKinds) {
    const candidates = bottlenecks.filter(need => need.affordable);
    if (preferredKinds) candidates.sort((a, b) => Number(preferredKinds.includes(b.kind)) - Number(preferredKinds.includes(a.kind)));
    for (const need of candidates) {
        const spot = findSuppliedSpot(state, factionId, eraIndex, need, sourcesByNeed.get(need), facing, sim);
        if (spot) return { need, spot };
    }
    return null;
}
