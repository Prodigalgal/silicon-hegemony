import { ERA_IDS, ERA_INDEX_BY_ID } from './eras/eraIndex.js';
import { getStrategicProductionAmmunitionResource } from './formations/formationAmmunitionResource.js';

// Identity of an ordinary airfield warehouse budget in the game economy.
const AIRFIELD_STORES_PROFILE = 'strike_wing';

export function getAirfieldStoresResource(eraIndex = ERA_INDEX_BY_ID[ERA_IDS.MODERN]) {
    return getStrategicProductionAmmunitionResource(AIRFIELD_STORES_PROFILE, eraIndex);
}

export function readAirfieldStoresBalance(stockpile, eraIndex) {
    const resource = getAirfieldStoresResource(eraIndex);
    return resource ? Number(stockpile?.[resource]) || 0 : 0;
}
