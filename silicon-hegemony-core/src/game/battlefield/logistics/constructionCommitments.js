import { RESOURCE_TYPES } from '../../economyResourceCatalog.js';
import { INDUSTRY_SITE_PROFILES } from '../../industryCatalog.js';
import { civicConstructionPaused } from '../../civicPrerequisites.js';
import { SITE_BUILD_DELIVERIES_MAP, WORLD_SITE_KINDS } from '../../sovereignty/worldSiteCatalog.js';
import { resolveWorkTerritory } from './workSupplyArea.js';
import { civicProjectPaused } from '../autonomy/civicWorkPolicy.js';

export const MATERIALS = RESOURCE_TYPES.INDUSTRIAL_MATERIALS;
export const WORK_MATERIAL_UNITS = 3;
export const DEFAULT_WORK_CARGO = Object.freeze({ [MATERIALS]: WORK_MATERIAL_UNITS });
const EARLY_WORK_CARGO = Object.freeze({ [RESOURCE_TYPES.WOOD]: 2, [RESOURCE_TYPES.STONE]: 1 });
const INDUSTRIAL_WORK_CARGO = Object.freeze({ [MATERIALS]: 2, [RESOURCE_TYPES.MASONRY]: 1, [RESOURCE_TYPES.METAL]: 1 });

export function requiresWorkMaterials(site) {
    // 地雷的材料费已经由坐标建造指令支付。
    return site.kind !== WORLD_SITE_KINDS.LANDMINE || site.status !== 'constructing';
}

export function getSiteWorkCargo(site) {
    if (site?.constructionRecipe && Object.keys(site.constructionRecipe).length) return site.constructionRecipe;
    const profile = INDUSTRY_SITE_PROFILES[site?.kind];
    return profile ? (profile.minEra <= 1 ? EARLY_WORK_CARGO : INDUSTRIAL_WORK_CARGO) : DEFAULT_WORK_CARGO;
}

// All carriers compete for the same batches. Include queued reservations in
// the current frame, but free the slot as soon as a load is turned back.
export function unassignedConstructionBatches(sim, site, factionId, { paidOnly = false, reportedOrders = [] } = {}) {
    if (site?.status !== 'constructing' || !(site.materialsRequired > 0) || site.isRailCorridor) return Infinity;
    let remaining = site.materialsRequired - (site.materialsDelivered ?? 0);
    for (const order of sim?.workMaterialOrdersByUnit?.values() ?? reportedOrders) {
        if ((order.targetSiteId ?? order.siteId) !== site.id || (order.factionId && order.factionId !== factionId)) continue;
        const stage = order.stage ?? order.status;
        if ((!paidOnly && stage === 'reserving') || stage === 'reserved' || stage === 'loaded' || stage === 'committing') {
            remaining--;
        }
    }
    for (const convoy of sim?.convoys ?? []) {
        const manifest = convoy.shipment?.constructionSiteId === site.id ? convoy.shipment : convoy.fieldCargo;
        if (convoy.factionId !== factionId || convoy.targetSiteId !== site.id || convoy.purpose !== 'construction'
            || convoy.payloadDelivered || convoy.shipmentRecovery || convoy.status === 'crashing' || !manifest?.cargo || (paidOnly && !manifest.reserved)
            || (convoy.hubDestinationSiteId && convoy.hubDestinationSiteId !== site.id)) continue;
        const cargo = manifest.cargo;
        const amounts = Object.entries(getSiteWorkCargo(site)).map(([kind, count]) => (cargo[kind] ?? 0) / count);
        remaining -= Math.floor(Math.min(...amounts));
    }
    return Math.max(0, Math.ceil(remaining));
}

// Only the unpaid portion competes with the town's production lines. The stock
// itself remains in the warehouse until a worker or a convoy picks it up.
export function constructionCommitments(state, sim, sites, summary = state.battlefieldSummary, warehouses) {
    const byTown = new Map();
    for (const site of sites) {
        if (!site?.ownerFactionId || site.status !== 'constructing' || site.isRailCorridor || !requiresWorkMaterials(site)
            || civicProjectPaused(sim, site) || civicConstructionPaused(state, site)) continue;
        const fid = site.ownerFactionId;
        const work = site.materialsRequired > 0 ? site : { ...site, materialsRequired: SITE_BUILD_DELIVERIES_MAP[site.kind] || 3 };
        const reportedOrders = summary?.workMaterialsByFactionId?.[fid]?.orders;
        const pending = unassignedConstructionBatches(sim, work, fid, { paidOnly: true, reportedOrders });
        if (pending <= 0) continue;
        const region = resolveWorkTerritory(state, site, fid, warehouses);
        if (!region) continue;
        const required = byTown.get(region) ?? {};
        for (const [resource, amount] of Object.entries(getSiteWorkCargo(site))) {
            required[resource] = (required[resource] ?? 0) + pending * amount;
        }
        byTown.set(region, required);
    }
    return byTown;
}
