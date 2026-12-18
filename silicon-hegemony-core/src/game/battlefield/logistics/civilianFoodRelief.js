import { REALTIME_RESOURCE_TUNING } from '../../constants.js';
import { getProductionLineProfile, PRODUCTION_LINE_TYPES as LINE } from '../../productionLineCatalog.js';
import { getFactionEraIndex } from '../../eraCatalog.js';
import { RESOURCE_TYPES as R } from '../../economyResourceCatalog.js';

const MILL = getProductionLineProfile(LINE.FOOD_PROCESSING);

function millingThisCycle(state, settlement, summary, operationalLevels) {
    const line = summary?.productionLines?.lines?.find(candidate => candidate.type === LINE.FOOD_PROCESSING);
    if (!(line?.slots > 0)) return { grain: 0, yieldPerGrain: 0 };
    const era = getFactionEraIndex(state.factions?.[settlement.factionId], 3);
    const recipe = era < 2 ? MILL.manualHarvestInputPerSlot : MILL.harvestInputPerSlot;
    const poweredSlots = recipe[R.POWER] > 0
        ? Math.max(0, settlement.storage?.[R.POWER] ?? 0) / recipe[R.POWER] : Infinity;
    const currentSlots = operationalLevels ? (operationalLevels.city ?? 0) * 0.75
        + (operationalLevels.granary ?? 0) * 1.25 + (operationalLevels.farmstead ?? 0) * 0.6
        + (operationalLevels.material_warehouse ?? 0) * 0.35 : line.slots;
    const grain = Math.min(line.slots, currentSlots, poweredSlots) * recipe[R.GRAIN];
    const yieldPerGrain = Math.min(1, MILL.outputPerSlot[R.FOOD] / recipe[R.GRAIN]);
    return { grain, yieldPerGrain };
}

/** Keep credible inbound cargo reserved, but never count unusable grain as rations. */
export function observedCivilianFoodLeadSec(history, territoryId) {
    const times = (history ?? []).filter(row => row.targetTerritory === territoryId && row.status === 'delivered'
        && ((row.deliveredCargo?.[R.FOOD] ?? 0) > 0 || (row.deliveredCargo?.[R.GRAIN] ?? 0) > 0)
        && Number.isFinite(row.travelSec) && row.travelSec > 0).slice(0, 4).map(row => row.travelSec).sort((a,b) => a-b);
    return times.length ? times[Math.floor(times.length / 2)] : null;
}

export function assessCivilianFoodRelief(state, settlement, summary, arrivals = [], operationalLevels = null, leadSec = null) {
    const stock = settlement.storage ?? {};
    const food = Math.max(0, stock[R.FOOD] ?? 0);
    const grain = Math.max(0, stock[R.GRAIN] ?? 0);
    const demand = Math.max(0, summary?.demand?.[R.FOOD] ?? 0);
    const mill = millingThisCycle(state, settlement, summary, operationalLevels);
    const localMilled = Math.min(grain, mill.grain) * mill.yieldPerGrain;
    const incomingFood = arrivals.reduce((sum, arrival) => sum + (arrival.cargo[R.FOOD] ?? 0), 0);
    const incomingGrain = arrivals.reduce((sum, arrival) => sum + (arrival.cargo[R.GRAIN] ?? 0), 0);
    const promisingGrain = Math.max(0, Math.min(mill.grain - grain, incomingGrain)) * mill.yieldPerGrain;
    const emergency = demand > 0 && food + localMilled < demand;
    const periodSec = REALTIME_RESOURCE_TUNING.economyTickMs / 1000;
    const leadCycles = Number.isFinite(leadSec) ? Math.max(2, Math.min(8, Math.ceil(leadSec / periodSec))) : 2;
    // Start ahead of a measured trip, but do not use an arbitrarily long ETA
    // to monopolize the fleet or start stockpiling for healthy towns.
    const prefund = !emergency && leadCycles > 2 && demand > 0
        && food + localMilled < demand * leadCycles;
    const target = Math.max(12, demand * (prefund || Number.isFinite(leadSec) && emergency ? leadCycles : 2));
    const unmet = Math.max(0, target - food - localMilled - incomingFood - promisingGrain);
    const foodOrder = Math.ceil(unmet);
    const grainOrder = mill.yieldPerGrain > 0
        ? Math.max(0, Math.floor(Math.min(mill.grain - grain - incomingGrain, unmet / mill.yieldPerGrain))) : 0;
    return {
        emergency, prefund,
        foodOrder, grainOrder, foodStock: food,
        shortfall: Math.max(0, demand - food - localMilled),
    };
}

/** A second dock in the same city does not necessarily bypass a stuck crew.
 *  Rank usable alternatives first, without forbidding the only valid source.
 */
export function civicRationPickupPenalty(history, { sourceTerritory, siteId, targetTerritory, nowSec }) {
    const recent = (history ?? []).filter(row=>row.mode==='road'&&row.targetTerritory===targetTerritory
        &&row.originTerritory===sourceTerritory&&Number.isFinite(row.settledAtSec)
        &&row.settledAtSec<=nowSec&&nowSec-row.settledAtSec<480);
    const recoveredAt=recent.reduce((latest,row)=>row.status==='delivered'&&row.originSiteId===siteId
        &&((row.deliveredCargo?.[R.FOOD]??0)>0||(row.deliveredCargo?.[R.GRAIN]??0)>0)
        ?Math.max(latest,row.settledAtSec):latest,-Infinity);
    let penalty=0;
    for(const row of recent){
        if(row.reason!=='pickup_handler_stalled'||row.status!=='returned'||row.settledAtSec<=recoveredAt
            || !((row.returnedCargo?.[R.FOOD]??0)>0||(row.returnedCargo?.[R.GRAIN]??0)>0))continue;
        const freshness=1-(nowSec-row.settledAtSec)/480;
        penalty+=(row.originSiteId===siteId?68:45)*freshness;
    }
    return Math.min(180,penalty);
}