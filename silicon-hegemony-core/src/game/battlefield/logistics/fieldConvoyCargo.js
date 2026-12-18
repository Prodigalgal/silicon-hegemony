import { isAmmunitionResource, RESOURCE_TYPES } from '../../economyResourceCatalog.js';
import { applyWorkerProgressToSite } from '../../sovereignty/worldSites.js';
import { getConstructionCargoTotal } from '../../sovereignty/siteConstructionProfiles.js';
import { advanceRailCorridorConstruction } from '../society/societySiteJobs.js';
import { getSiteWorkCargo, unassignedConstructionBatches, WORK_MATERIAL_UNITS } from '../society/workMaterialLedger.js';
import { creditSettlementCargo, getSettlementCargoEndpoint, spendSettlementCargo } from './settlementCargo.js';
import { ammunitionIn, ammunitionTotal, currentFieldPayload, FIELD_UNITS_PER_CRATE,
    packAmmunition, setFieldPayload } from './fieldAmmunition.js';

export function planFieldConvoyCargo(state, factionId, territoryId, purpose, scale, workSite = null, sim = null, limit = Infinity, ammoResource = null) {
    const endpoint = getSettlementCargoEndpoint(state, territoryId);
    if (endpoint?.territory.owner !== factionId) return null;
    const storage = endpoint.settlement.storage;
    if (purpose === 'construction' && workSite?.status === 'constructing') {
        const recipe = getSiteWorkCargo(workSite);
        const loadSize = Object.values(recipe).reduce((sum, units) => sum + units, 0);
        const available = Object.entries(recipe).map(([kind, units]) => (storage[kind] ?? 0) / units);
        const needed = unassignedConstructionBatches(sim, workSite, factionId);
        const batches = Math.floor(Math.min(12 * scale / loadSize, ...available, needed, limit / loadSize));
        if (batches < 1) return null;
        return { territoryId, settlementId: endpoint.settlement.id, cargo: getConstructionCargoTotal(recipe, batches), amount: batches * loadSize };
    }
    if (purpose === 'supply') {
        const cargo = packAmmunition(storage, Math.min(18 * scale, limit), ammoResource);
        const amount = ammunitionTotal(cargo);
        return amount > 0 ? { territoryId, settlementId: endpoint.settlement.id, kind: 'field_ammo', cargo, amount } : null;
    }
    if (purpose !== 'construction') return null;
    const resource = RESOURCE_TYPES.INDUSTRIAL_MATERIALS;
    const amount = Math.floor(Math.min(storage[resource] ?? 0, 12 * scale, limit));
    if (amount < WORK_MATERIAL_UNITS) return null;
    return { territoryId, settlementId: endpoint.settlement.id, resource, amount };
}

export function reserveFieldConvoyCargo(state, convoy) {
    const planned = convoy.fieldCargo;
    if (!planned || planned.reserved) return Boolean(planned?.reserved);
    const fieldAmmo = planned.kind === 'field_ammo';
    if (convoy.purpose === 'supply' && !fieldAmmo) return false;
    if (fieldAmmo && (!planned.cargo || !Object.keys(planned.cargo).length || planned.amount !== ammunitionTotal(planned.cargo)
        || !Object.entries(planned.cargo).every(([key, n]) => isAmmunitionResource(key) && Number.isSafeInteger(n) && n > 0))) return false;
    const endpoint = getSettlementCargoEndpoint(state, planned.territoryId);
    if (endpoint?.territory.owner !== convoy.factionId || endpoint.settlement.id !== planned.settlementId
        || !spendSettlementCargo(state, endpoint, planned.cargo ?? { [planned.resource]: planned.amount })) return false;
    planned.reserved = true;
    if (fieldAmmo) setFieldPayload(convoy, Object.fromEntries(Object.entries(planned.cargo)
        .map(([kind, units]) => [kind, units * FIELD_UNITS_PER_CRATE])));
    return true;
}

export function returnFieldCargo(sim, state, convoyId) {
    const i = sim.convoys.findIndex(c => c.id === convoyId && c.returnCargoPending);
    if (i < 0) return;
    const c = sim.convoys[i];
    c.returnCargoPending = false;
    const terminalId = c.mode === 'road' ? c.returnParkingSiteId : c.supplyReturnSiteId;
    const terminal = state.worldSites?.byId?.[terminalId];
    if (!c.fieldCargo?.reserved || c.fieldCargo.kind !== 'field_ammo' || c.status !== 'returning') return;
    if ((terminalId || c.mode === 'road') && (terminal?.status !== 'operational' || terminal.decommission
        || (terminal.hp ?? 1) <= 0 || terminal.ownerFactionId !== c.factionId)) {
        c.parkingRetrySec = sim.simTimeSec + 5;
        return;
    }
    const endpoint = getSettlementCargoEndpoint(state, terminal ? terminal.regionId : c.fieldCargo.territoryId);
    if (endpoint?.territory.owner === c.factionId) {
        const bins = currentFieldPayload(c);
        const cargo = Object.fromEntries(Object.keys(c.fieldCargo.cargo).filter(isAmmunitionResource).map(resource =>
            [resource, Math.min(ammunitionIn(c.fieldCargo.cargo, resource), ammunitionIn(bins, resource) / FIELD_UNITS_PER_CRATE)]));
        const { remainder } = creditSettlementCargo(state, endpoint, cargo);
        setFieldPayload(c, Object.fromEntries(Object.entries(remainder).map(([kind, amount]) => [kind, amount * FIELD_UNITS_PER_CRATE])));
    }
    if (c.ammoPayload > 1e-8) c.parkingRetrySec = sim.simTimeSec + 5;
    else sim.convoys.splice(i, 1);
    sim.summaryRevision += 1;
}

export function deliverConstructionCargo(sim, state, { targetSiteId, terminalSiteId, factionId, amount, cargo }) {
    const target = state.worldSites?.byId?.[targetSiteId];
    const terminal = state.worldSites?.byId?.[terminalSiteId] ?? target;
    const rail = !terminalSiteId && sim.railCorridors.find((entry) => entry.id === targetSiteId);
    const resource = RESOURCE_TYPES.INDUSTRIAL_MATERIALS;
    if (rail?.status === 'constructing' && rail.factionId === factionId) {
        advanceRailCorridorConstruction(sim, rail, amount / WORK_MATERIAL_UNITS, factionId);
        return;
    }
    if (terminal?.ownerFactionId !== factionId || terminal.status === 'ruined') return;
    const remainder = { ...(cargo ?? { [resource]: amount }) };
    const recipe = target?.status === 'constructing' ? getSiteWorkCargo(target) : {};
    if (terminal.id === target?.id && Object.keys(recipe).length) {
        const available = Object.entries(recipe).map(([kind, units]) => (remainder[kind] ?? 0) / units);
        const batches = Math.min(...available, Math.max(0, target.materialsRequired - (target.materialsDelivered ?? 0)));
        if (batches > 0) {
            const result = applyWorkerProgressToSite(state, target.id, { mode: 'build', power: batches, workerFactionId: factionId });
            if (result.ok) {
                for (const [kind, units] of Object.entries(getConstructionCargoTotal(recipe, batches))) {
                    remainder[kind] -= units;
                    result.site.materialsStockUsed = (result.site.materialsStockUsed ?? 0) + units;
                }
            }
        }
    }
    const endpoint = getSettlementCargoEndpoint(state, terminal.regionId);
    if (endpoint?.territory.owner === factionId) creditSettlementCargo(state, endpoint, remainder);
    sim.summaryRevision += 1;
}
