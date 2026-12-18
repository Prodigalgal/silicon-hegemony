import { TECHNOLOGY_IDS as T, TECHNOLOGY_PROFILES as P } from './technologyCatalog.js';

const effect=(key,value=null)=>Object.freeze({key,value});
const list=(...effects)=>Object.freeze(effects);

// Presentation lists only effects applied to the civic simulation. Internal
// legacy tags remain in the technology catalog for backwards compatibility.
export const CIVILIAN_TECH_EFFECTS=Object.freeze({
    [T.MODULAR_CITY_SERVICES]:list(effect('food_production',P[T.MODULAR_CITY_SERVICES].modifiers.foodProduction),
        effect('medicine_production',P[T.MODULAR_CITY_SERVICES].modifiers.medicineProduction),
        effect('medicine_demand',P[T.MODULAR_CITY_SERVICES].modifiers.medicineDemand),
        effect('civilian_stability',P[T.MODULAR_CITY_SERVICES].modifiers.civilianStability)),
    [T.SMART_GRID]:list(effect('regional_power_exchange'),effect('power_production',P[T.SMART_GRID].modifiers.powerProduction),
        effect('materials_production',P[T.SMART_GRID].modifiers.materialsProduction)),
    [T.CIVIC_MATERIALS_STANDARDS]:list(effect('materials_production', P[T.CIVIC_MATERIALS_STANDARDS].modifiers.materialsProduction)),
    [T.AUTOMATED_LOGISTICS]:list(effect('fuel_production',P[T.AUTOMATED_LOGISTICS].modifiers.fuelProduction),
        effect('civilian_freight_travel_fuel',P[T.AUTOMATED_LOGISTICS].modifiers.fuelDemand)),
    [T.AI_COMMAND_ASSIST]:list(effect('research_output',P[T.AI_COMMAND_ASSIST].modifiers.researchOutput)),
    [T.SEMICONDUCTOR_FABRICATION]:list(effect('chip_production',P[T.SEMICONDUCTOR_FABRICATION].modifiers.chipProduction),
        effect('compute_production',P[T.SEMICONDUCTOR_FABRICATION].modifiers.computeProduction)),
    [T.CRISIS_DIPLOMACY]:list(effect('civilian_food_medicine_crisis_penalty',-P[T.CRISIS_DIPLOMACY].modifiers.diplomacyBuffer),
        effect('civilian_stability',P[T.CRISIS_DIPLOMACY].modifiers.civilianStability)),
});
const AUTONOMOUS_FREIGHT_FUEL=P[T.AUTOMATED_LOGISTICS].modifiers.fuelDemand;
const CIVIC_CRISIS_BUFFER=P[T.CRISIS_DIPLOMACY].modifiers.diplomacyBuffer;
const FOOD_AND_MEDICINE_SHOCKS=new Set(['FORAGE_DROUGHT','HARVEST_RUST','MARKET_CRASH','CLIMATE_EXTREME']);

const completed=(state,factionId,id)=>state.factions?.[factionId]?.technology?.completed?.includes(id);
export function civilianFreightTravelFuelMultiplier(state,convoy) {
    const shipment=convoy.shipment;
    return state.pixelSandboxEnabled && convoy.mode==='road' && convoy.eraIndex>=2
        && convoy.purpose==='transfer' && !convoy.shipmentRecovery && shipment?.departureFuel>0
        && shipment.targetFactionId===convoy.factionId
        && state.territories?.[shipment.targetTerritory]?.owner===convoy.factionId
        && completed(state,convoy.factionId,T.AUTOMATED_LOGISTICS) ? 1+AUTONOMOUS_FREIGHT_FUEL : 1;
}

export function civilianFoodMedicineCrisisBuffer(state,factionId,territoryId) {
    const crisis=state?.activeCrisis;
    return state?.pixelSandboxEnabled && state.territories?.[territoryId]?.owner===factionId
        && FOOD_AND_MEDICINE_SHOCKS.has(crisis?.type??crisis?.id)
        && Number(crisis.turns_left??crisis.duration)>0 && !(Number(crisis.startedAtMs)>(state.simulationTimeMs??0))
        && completed(state,factionId,T.CRISIS_DIPLOMACY) ? CIVIC_CRISIS_BUFFER : 0;
}
