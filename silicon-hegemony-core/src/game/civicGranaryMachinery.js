import { TECHNOLOGY_IDS } from './technologyCatalog.js';

const GRAIN_PER_LEVEL = 2.6;
const MAX_EMERGENCY_CITY_GRAIN = 1.4;
const PARTS_PER_GRAIN = .17;
const POWER_PER_GRAIN = .13;
const MAX_ASSEMBLY_YIELD = .9;

// Only a working civilian mill with the civic services
// research can use spare parts for an extra physical milling shift. The old
// shift stays independent of this optional capacity; an unfinished granary never provides slots.
export function civicGranaryShift(state,faction,levels,era,available,{baseFood,baseGrain,stockRoom,partReserves=0,localRationGap=0}) {
    const level=Number(levels.granary) || 0;
    if(!state?.pixelSandboxEnabled||era<2||!(baseGrain>0)
        ||!faction?.technology?.completed?.includes(TECHNOLOGY_IDS.MODULAR_CITY_SERVICES))return null;
    const rate=Math.max(.55,Math.min(MAX_ASSEMBLY_YIELD,baseFood/baseGrain));
    // During a measured shortfall the existing city mill can run a small
    // parts-funded reserve shift while its separate granary is not finished.
    const emergencyCity=level<=0 && (levels.city??0)>0 && localRationGap>.015;
    const capacity=level>0?level*GRAIN_PER_LEVEL:emergencyCity?Math.min(MAX_EMERGENCY_CITY_GRAIN,localRationGap/rate):0;
    const grainRoom=Math.max(0,Math.min(capacity,available.grain??0,
        (available.power??0)/POWER_PER_GRAIN,stockRoom/rate));
    if(grainRoom<.02)return null;
    const desiredParts=grainRoom*PARTS_PER_GRAIN;
    const usableParts=Math.max(0,(available.machine_parts??0)-partReserves);
    const grain=Math.min(grainRoom,usableParts/PARTS_PER_GRAIN);
    return {grain,power:grain*POWER_PER_GRAIN,parts:grain*PARTS_PER_GRAIN,
        food:grain*rate,wantedParts:desiredParts,cityReserve:emergencyCity?1:0,missingParts:Math.max(0,desiredParts-usableParts)};
}