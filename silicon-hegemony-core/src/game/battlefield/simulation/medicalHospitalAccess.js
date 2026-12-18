import { metresToWorld } from '../../physicalScale.js';
import { RESOURCE_TYPES as R } from '../../economyResourceCatalog.js';
import { getSiteFootprint, getSiteFootprintWorkPoint } from '../../sovereignty/worldSiteGeometry.js';
import { getFactionEraIndex } from '../../eraCatalog.js';
import { isPassablePlanePoint } from '../continuousPathfinding.js';
import { canSpendSettlementCargo, getSettlementCargoEndpoint, spendSettlementCargo } from '../logistics/settlementCargo.js';
import { routeHeading } from '../navigation/routeGeometry.js';
import { activeAdmissionDestinations, operationalHospital, PATIENT_COST } from './medicalAdmissionCommitments.js';

export function hospitalCargoEndpoint(state, hospital) {
    const endpoint = getSettlementCargoEndpoint(state, hospital.regionId);
    return endpoint?.territory?.owner === hospital.ownerFactionId ? endpoint : null;
}

export function hospitalEntries(sim, state, hospital, unit) {
    const era = getFactionEraIndex(state.factions[hospital.ownerFactionId], 3);
    const footprint = getSiteFootprint(hospital, { eraIndex: era, campaignMap: state.campaignMap });
    if (!footprint) return [];
    const angle = Math.PI / 2 - routeHeading(hospital.planeX, hospital.planeY, sim.x[unit], sim.y[unit]);
    const radius = metresToWorld(2.4);
    return [0, -0.6, 0.6, Math.PI].map(offset => getSiteFootprintWorkPoint(footprint, angle + offset, radius))
        .filter(point => isPassablePlanePoint(state.campaignMap, ...point));
}

export function hospitalStamp(site) {
    return [site.id, site.ownerFactionId, site.planeX, site.planeY, site.modelYaw, site.modelExpansion, site.level].join('|');
}

function activeHospitalAdmissions(sim, state, hospital, except = null) {
    let beds = 0, supplies = 0;
    for (const destination of activeAdmissionDestinations(sim, state, except)) {
        if (destination.ownerFactionId !== hospital.ownerFactionId) continue;
        if (destination.id === hospital.id) beds += 1;
        if (destination.regionId === hospital.regionId) supplies += 1;
    }
    return { beds, supplies };
}

function countOccupiedBeds(sim, hospital) {
    let occupied = 0;
    for (const [unit, wound] of sim.medicalWoundsByUnit) {
        if (sim.alive[unit] && wound.uid === sim.unitUid[unit] && wound.inHospital === hospital.id) occupied += 1;
    }
    return occupied;
}

function hospitalProvision(cost, pendingAdmissions) {
    return {
        ...cost,
        [R.FOOD]: (cost[R.FOOD] ?? 0) + PATIENT_COST[R.FOOD] * pendingAdmissions,
        [R.MEDICINE]: (cost[R.MEDICINE] ?? 0) + PATIENT_COST[R.MEDICINE] * pendingAdmissions,
    };
}

export function spendHospitalSupplies(sim, state, hospital, cost) {
    const endpoint = hospitalCargoEndpoint(state, hospital);
    const { supplies } = activeHospitalAdmissions(sim, state, hospital);
    return canSpendSettlementCargo(endpoint, hospitalProvision(cost, supplies)) && spendSettlementCargo(state, endpoint, cost);
}

export function hospitalHasRoom(sim, state, hospital, patient, includeReservations) {
    if (!operationalHospital(hospital)) return false;
    const { beds, supplies } = includeReservations ? activeHospitalAdmissions(sim, state, hospital, patient) : { beds: 0, supplies: 0 };
    return countOccupiedBeds(sim, hospital) + beds < (hospital.level ?? 1) * 3
        && canSpendSettlementCargo(hospitalCargoEndpoint(state, hospital), hospitalProvision(PATIENT_COST, supplies));
}
