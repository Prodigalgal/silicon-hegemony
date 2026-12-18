import { AMMUNITION_RESOURCE_TYPES, divideAmmunitionBudget } from './economyResourceCatalog.js';
import { getFactionEraIndex } from './eras/eraIndex.js';
import { getFormationProfile } from './formations/formationCatalog.js';
import { getStrategicProductionAmmunitionResource } from './formations/formationAmmunitionResource.js';

// Administrative upkeep is a game ledger entry. Physical units pay their actual
// resupply transactions instead; idle vehicles do not silently spend another round.
export function settlementAmmunitionDemand(state, settlement, entities, missions, surge = 1) {
    const era = getFactionEraIndex(state.factions?.[settlement.factionId], 3);
    const zero = () => Object.fromEntries(AMMUNITION_RESOURCE_TYPES.map(id => [id, 0]));
    const forces = zero(), operations = zero();
    const sku = entity => {
        if (!entity || entity.factionId !== settlement.factionId || entity.state === 'dead'
            || !['unit', 'vehicle'].includes(entity.category)
            || (state.pixelSandboxEnabled && entity.metadata?.physicalUnit)) return null;
        const profile = getFormationProfile(entity.metadata?.formationBranch ?? entity.type, { strict: true });
        return profile ? getStrategicProductionAmmunitionResource(profile.id, era) : null;
    };
    for (const entity of entities) {
        const resource = sku(entity);
        if (!resource) continue;
        const vehicle = entity.category === 'vehicle';
        let cost = vehicle ? 0.26 : 0.22;
        if (entity.metadata?.isFormation) {
            const maxHp = Math.max(1, Number(entity.maxHp) || 1);
            const strength = Math.max(100, Number(entity.metadata.representedCount) || (vehicle ? 3200 : 10000));
            cost = strength * Math.max(0, Math.min(1, Number(entity.hp ?? maxHp) / maxHp)) / 10000 * (vehicle ? 0.90 : 0.55);
        }
        forces[resource] += cost * surge;
    }
    for (const mission of missions) {
        if (mission.factionId && mission.factionId !== settlement.factionId) continue;
        const issued = (mission.assignedEntityIds ?? []).map(id => sku(state.totalWarSandbox?.entities?.byId?.[id])).filter(Boolean);
        for (const resource of issued) operations[resource] += 0.95 * surge / issued.length;
    }
    const industry = divideAmmunitionBudget((settlement.industry?.military ?? 0) * 0.30 * surge, era);
    const totals = Object.fromEntries(AMMUNITION_RESOURCE_TYPES.map(id => [id, forces[id] + operations[id] + industry[id]]));
    return { forces, operations, industry, totals };
}
