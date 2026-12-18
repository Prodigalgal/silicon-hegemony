import { shipmentEtaSec } from '@silicon-hegemony/core/game/battlefield/logistics/settlementSupplyForecast.js';

const GOODS = new Set(['food','grain','medicine','fuel','wood','logs','metal','industrial_materials','masonry','stone','machine_parts','coal','chips']);
const MODES = new Set(['road','rail','sea','air']);

export const civicCargo = cargo => Object.fromEntries(Object.entries(cargo??{}).filter(([key,qty])=>GOODS.has(key)&&Number.isFinite(qty)&&qty>0));
const hasCargo = cargo => Object.keys(cargo).length>0;
const legNumber = leg => Number.isInteger(leg) && leg >= 0 ? leg : 0;

function activeStatus(convoy, next) {
    if (next) return 'awaiting_second_stop';
    if (convoy.shipmentRecovery) return convoy.shipmentRecovery.siteId
        ? (convoy.status==='unloading' ? 'unloading_return_cargo' : 'returning_cargo') : 'waiting_for_recovery';
    if (convoy.shipmentCapacityWait) return 'waiting_warehouse_capacity';
    if (convoy.fuelStarved) return 'awaiting_transport_fuel';
    if (convoy.shipmentSettlementPending) return 'settling';
    if (convoy.status === 'loading') return 'loading';
    if (['pickup','awaiting_payload'].includes(convoy.status)) return 'awaiting_pickup';
    if (convoy.status === 'waiting') return 'waiting';
    if (convoy.status === 'unloading' || convoy.cargoHandling?.phase==='unloading') return 'unloading';
    return 'in_transit';
}

/** Read only the same-owner civilian legs and actual engine journal. Never infer delivery from motion or ETA. */
export function civicFreightLedger(sim,state,factionId,territoryId) {
    const own = id => Boolean(id) && state?.territories?.[id]?.owner===factionId;
    const site = id => {
        const item=state?.worldSites?.byId?.[id];
        return item?.ownerFactionId===factionId && own(item.regionId) ? item.id : null;
    };
    if (!state?.pixelSandboxEnabled || !state.factions?.[factionId]?.isHuman || !own(territoryId) || !sim
        || (sim.isRemoteReplica && !sim.isLocalWorkerReplica)) return [];
    const history=sim.settlementShipmentHistory?.[factionId]??[];
    const priorArrival=new Map(history.filter(receipt=>Object.values(receipt.deliveredCargo??{}).some(amount=>amount>0))
        .map(receipt=>[receipt.convoyId+':'+legNumber(receipt.circuitLeg),receipt.arrivalSiteId]));
    const rows=[];
    for (const convoy of sim.convoys??[]) {
        const recovery=convoy.shipmentRecovery;
        if (convoy.factionId!==factionId || !MODES.has(convoy.mode) || convoy.status==='crashing'
            || (!recovery && convoy.payloadDelivered && !convoy.shipmentSettlementPending)
            || (!recovery && convoy.purpose!=='transfer')) continue;
        const shipment=convoy.shipment;
        if (!shipment || !own(shipment.originTerritory)
            || (shipment.targetFactionId ? shipment.targetFactionId!==factionId : !recovery || !own(shipment.targetTerritory))) continue;
        for (const [leg,pending] of [[shipment,false],[shipment.circuitNext,true]]) {
            if (!leg || ((!recovery || pending) && !own(leg.targetTerritory))) continue;
            const returnSiteId=pending?null:site(recovery?.siteId);
            const returnTerritory=returnSiteId ? state.worldSites.byId[returnSiteId].regionId : null;
            if (![shipment.originTerritory,leg.targetTerritory,returnTerritory].includes(territoryId)) continue;
            const cargo=civicCargo(leg.cargo);
            // Exclude mixed payloads so no civilian row becomes a proxy for another domain.
            if (!hasCargo(cargo) || Object.keys(leg.cargo).some(kind=>!GOODS.has(kind)&&leg.cargo[kind]>0)) continue;
            const n=legNumber(shipment.circuitLeg)+Number(pending);
            const currentTarget = shipment.receivingSiteId ?? (!recovery ? convoy.targetSiteId : null);
            const approach=site(pending ? currentTarget : (shipment.previousStopSiteId
                ?? (n>0 ? priorArrival.get(convoy.id+':'+(n-1)) : null) ?? shipment.originSiteId));
            const eta=pending||recovery ? null : shipmentEtaSec(convoy);
            rows.push({
                id:convoy.id+':'+n, convoyId:convoy.id, leg:n, mode:convoy.mode, status:activeStatus(convoy,pending),
                originSiteId:site(shipment.originSiteId), approachSiteId:approach, originTerritory:shipment.originTerritory,
                targetSiteId:own(leg.targetTerritory)?site(pending ? leg.receivingSiteId : currentTarget):null,
                targetTerritory:own(leg.targetTerritory)?leg.targetTerritory:null, returnSiteId, returnTerritory,
                cargo, etaSec:Number.isFinite(eta) ? Math.ceil(eta) : null,
                reason:pending ? null : recovery?.reason ?? (convoy.shipmentCapacityWait?'destination_full'
                    : convoy.fuelStarved?'waiting_civic_transport_fuel':null),
                replans:pending ? 0 : Number(convoy.shipmentReplans)||0,
            });
        }
    }
    const actualLegs = new Set();
    const receipts=history.flatMap(receipt=>{
        if (!MODES.has(receipt.mode) || !own(receipt.originTerritory)
            || ![receipt.originTerritory,own(receipt.targetTerritory)?receipt.targetTerritory:null,
                own(receipt.returnTerritory)?receipt.returnTerritory:null].includes(territoryId)) return [];
        const vectors=[receipt.deliveredCargo,receipt.returnedCargo,receipt.lostCargo];
        if (vectors.some(vector=>Object.keys(vector??{}).some(kind=>!GOODS.has(kind)&&vector[kind]>0))) return [];
        const [delivered,returned,lost]=vectors.map(civicCargo);
        // Origin settlement owns its receipt, but current foreign endpoints earn no marker or warehouse name.
        if (![delivered,returned,lost].some(hasCargo)) return [];
        const id=receipt.convoyId+':'+legNumber(receipt.circuitLeg);
        if (actualLegs.has(id)) return [];
        actualLegs.add(id);
        const ownArrival=site(receipt.arrivalSiteId);
        return [{
            id,convoyId:receipt.convoyId,leg:legNumber(receipt.circuitLeg),mode:receipt.mode,terminal:true,
            status:receipt.status,reason:receipt.reason,originSiteId:site(receipt.originSiteId),
            originTerritory:receipt.originTerritory,
            approachSiteId:site(receipt.previousStopSiteId
                ?? (legNumber(receipt.circuitLeg)>0 ? priorArrival.get(receipt.convoyId+':'+(legNumber(receipt.circuitLeg)-1)) : null)
                ?? receipt.originSiteId),
            targetSiteId:own(receipt.targetTerritory) ? site(receipt.receivingSiteId) ?? (hasCargo(delivered)?ownArrival:null) : null,
            targetTerritory:own(receipt.targetTerritory)?receipt.targetTerritory:null,
            returnSiteId:hasCargo(returned)&&!hasCargo(delivered)?ownArrival:null,
            returnTerritory:own(receipt.returnTerritory)?receipt.returnTerritory:null,
            delivered,returned,lost,settledAtMs:receipt.settledAtMs,
        }];
    });
    return [...rows.filter(row=>!actualLegs.has(row.id)).slice(0,12),...receipts.slice(0,12)];
}

export function civicFreightSchematic(row,state,factionId) {
    // A scheduled leg uses its intended stop; an actual return never points at the originally requested warehouse.
    const recovering = ['waiting_for_recovery','returning_cargo','unloading_return_cargo'].includes(row.status);
    const returnOnly = row.status==='returned' || recovering;
    if (row.status==='failed' || (recovering&&!row.returnSiteId)) return null;
    const from=state?.worldSites?.byId?.[row.approachSiteId??row.originSiteId];
    const to=state?.worldSites?.byId?.[returnOnly?row.returnSiteId:row.targetSiteId];
    if (!from || !to || from.id===to.id || [from,to].some(site=>site.ownerFactionId!==factionId
        || state.territories?.[site.regionId]?.owner!==factionId)) return null;
    return {id:row.id,factionId,from:from.id,to:to.id,waiting:row.status==='awaiting_second_stop',returned:returnOnly};
}
