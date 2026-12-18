import { AUTONOMY_GOAL_KINDS as KIND } from '../autonomy/autonomyGoalPolicy.js';
import { getSiteWorkCargo } from './constructionCommitments.js';
import { forecastSettlementFood, roughSupplyEtaSec, shipmentEtaSec } from './settlementSupplyForecast.js';

export function freightGoalCoverage(goals, sites = {}) {
    const coverage = new Map();
    for (const goal of goals) {
        if (![KIND.STOCKPILE_TARGET,KIND.RESTORE_SETTLEMENT].includes(goal.kind)) continue;
        let held = coverage.get(goal.territoryId);
        if (!held) coverage.set(goal.territoryId, held = new Set());
        if (goal.kind === KIND.STOCKPILE_TARGET) {
            if (goal.resourceType) held.add(goal.resourceType);
        } else {
            held.add('food');
            const site = sites[goal.siteId];
            if (site?.status === 'constructing') for (const key of Object.keys(getSiteWorkCargo(site))) held.add(key);
        }
    }
    return coverage;
}

export function foodDispatchAdvice(settlement, summary, deliveries, requested) {
    const forecast = forecastSettlementFood(settlement, summary, deliveries);
    const stock = settlement.storage?.food ?? 0;
    if (!deliveries.length) return { unmet: Math.ceil(requested - stock), fast: false, forecast };
    const deficit = Math.ceil(requested - stock - forecast.timely);
    const urgent = forecast.depletionSec < forecast.nextEtaSec && Number.isFinite(forecast.depletionSec)
        && deliveries.length === 1 && deficit > 0;
    return { unmet: urgent ? deficit : 0, fast: urgent, forecast };
}

const CIVIC_RESOURCES = new Set(['food','grain','medicine','fuel','wood','logs','industrial_materials','masonry','stone','machine_parts']);

export function summarizeCivicFreight(sim, state, factionId, territoryId) {
    if (!sim || !factionId || !territoryId || state?.territories?.[territoryId]?.owner !== factionId
        || (sim.isRemoteReplica && !sim.isLocalWorkerReplica)) return [];
    const rows = [];
    for (const c of sim.convoys ?? []) {
        const active=c.shipment;
        const pending=active?.circuitNext?.targetTerritory===territoryId;
        const s=pending?active.circuitNext:active;
        if (c.factionId !== factionId || s?.targetTerritory !== territoryId || c.payloadDelivered || c.status === 'crashing') continue;
        const cargo = Object.entries(s.cargo ?? {}).filter(([key, amount]) => CIVIC_RESOURCES.has(key) && amount > 0);
        if (!cargo.length) continue;
        const source=state.worldSites?.byId?.[c.targetSiteId], next=state.worldSites?.byId?.[s.receivingSiteId];
        const etaSec = shipmentEtaSec(c)+(pending&&source&&next?roughSupplyEtaSec('road',c.eraIndex,source,next):0);
        rows.push({
            id: c.id, mode: c.mode, originSiteId: s.originSiteId, receivingSiteId: s.receivingSiteId,
            status: pending?'awaiting_second_stop':c.shipmentRecovery ? 'recovering' : c.shipmentCapacityWait ? 'waiting_warehouse_capacity'
                : ['loading','pickup','awaiting_payload'].includes(c.status) ? 'awaiting_pickup' : 'in_transit',
            etaSec: !c.shipmentRecovery && Number.isFinite(etaSec) ? Math.ceil(etaSec) : null,
            cargo,
        });
    }
    return rows.sort((a,b) => (a.etaSec ?? Infinity) - (b.etaSec ?? Infinity) || a.id - b.id).slice(0,12);
}
