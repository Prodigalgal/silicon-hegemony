// Civic facilities use one physical availability rule for jobs, education
// prerequisites, and production receipts. Do not apply this to other sites.
export const CIVIC_PRODUCTION_SITE_KINDS = Object.freeze([
    'forestry_camp','ore_mine','quarry','coal_mine','oil_well','sawmill','masonry_kiln','smelter',
    'machine_works','power_plant','refinery','civilian_factory','server_node','farmstead','farmland','granary',
]);
const PRODUCERS = new Set(CIVIC_PRODUCTION_SITE_KINDS);
const SENSITIVE_SUPPORTS = new Set(['quarry','masonry_kiln','smelter','machine_works']);
export const isCivicProductionSite = site => PRODUCERS.has(site?.kind);

export function civicFacilityAvailability(site, { requireHp = false, dispatchControlsOperation = false } = {}) {
    if (site?.status !== 'operational') return site?.status ?? 'inactive';
    if (site.decommission || site.disabled === true || site.operational === false
        || (dispatchControlsOperation && site.civilDispatch?.mode === 'paused')) return 'disabled';
    const hp = site.hp ?? (requireHp ? 0 : site.maxHp ?? 1);
    if (!(hp > 0) || (SENSITIVE_SUPPORTS.has(site.kind) && site.maxHp > 0 && hp < site.maxHp * .5)) return 'damaged';
    if ((site.buildProgress ?? 1) < 1 || site.blueprint === true) return 'constructing';
    return 'operational';
}

