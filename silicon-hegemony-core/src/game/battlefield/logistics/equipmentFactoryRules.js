import { RESOURCE_TYPES as R } from '../../economyResourceCatalog.js';
import { getStrategicProductionAmmunitionResource, isStrategicProductionAmmunitionProfile } from '../../formations/formationAmmunitionResource.js';
import { getStrategicCrewStations } from '../equipmentCrewCatalog.js';
import { getFactionEraIndex } from '../../eraCatalog.js';
import { INDUSTRY_SITE_KINDS as K, INDUSTRY_SITE_PROFILES, getIndustryResearchStatus } from '../../industryCatalog.js';

export const TRANSPORT_FACTORY_KINDS = Object.freeze({ road: K.VEHICLE_FACTORY, rail: K.RAIL_WORKS, sea: K.SHIPYARD, air: K.AIRCRAFT_FACTORY });

export function isOperationalFactory(state, site, factionId, kind, allowDraining = false) {
    return Boolean(site?.kind === kind && site.ownerFactionId === factionId && site.status === 'operational'
        && (!site.decommission || (allowDraining && site.decommission.draining)) && (site.hp ?? 1) > 0
        && state.territories?.[site.regionId]?.owner === factionId);
}

export function findOperationalFactory(state, factionId, kind, { siteId = null, territoryId = null, allowDraining = false } = {}) {
    const faction = state.factions?.[factionId];
    const era = getFactionEraIndex(faction, 3);
    if (!kind || !faction || era < INDUSTRY_SITE_PROFILES[kind].minEra
        || !getIndustryResearchStatus(faction, kind, era).unlocked) return null;
    const isEligible = (site) => isOperationalFactory(state, site, factionId, kind, allowDraining)
        && (!territoryId || site.regionId === territoryId);
    const sites = state.worldSites?.byId ?? {};
    return siteId ? (isEligible(sites[siteId]) ? sites[siteId] : null) : Object.values(sites).find(isEligible) ?? null;
}

export function getTransportMaterialCost(mode, era) {
    if (era <= 1) return mode === 'sea' ? { [R.WOOD]: 10, [R.METAL]: 2 } : { [R.WOOD]: 6, [R.METAL]: 1 };
    const amount = { road: 1, rail: 2, sea: 2, air: 3 }[mode];
    return { [R.METAL]: amount * 4, [R.INDUSTRIAL_MATERIALS]: amount * 2, [R.MACHINE_PARTS]: amount - 0.5, [R.FUEL]: amount * 2 };
}

export function getStrategicFactoryKind(profile) {
    if (profile.factoryKind) return profile.factoryKind;
    if (profile.domain === 'air') return K.AIRCRAFT_FACTORY;
    if (profile.domain === 'naval') return K.SHIPYARD;
    return K.MISSILE_FACTORY;
}

export function getStrategicCrewRequirement(profile) {
    return getStrategicCrewStations(profile.entityType).length || (profile.domain === 'air' ? 2 : 3);
}

export function getStrategicMaterialCost(profile, era, { materials, fuel, ammunition }) {
    const ammoResource = ammunition > 0 ? getStrategicProductionAmmunitionResource(profile, era) : null;
    if (ammunition > 0 && !ammoResource && !isStrategicProductionAmmunitionProfile(profile)) return null;
    return Object.fromEntries(Object.entries({
        [R.INDUSTRIAL_MATERIALS]: materials,
        [R.FUEL]: fuel,
        ...(ammoResource ? { [ammoResource]: ammunition } : {}),
        [R.METAL]: Math.ceil(materials * (era <= 1 ? 0.12 : 0.45)),
        ...(era <= 1 ? { [R.WOOD]: Math.ceil(materials * 0.45) } : { [R.MACHINE_PARTS]: Math.ceil(materials * 0.14) }),
    }).filter(([, amount]) => amount > 0));
}
