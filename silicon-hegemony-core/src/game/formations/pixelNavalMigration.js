import { getFactionEraIndex } from '../eras/eraIndex.js';
import { FORMATION_BRANCHES, getFormationProfile, isFormationUnlockedInEra } from './formationCatalog.js';
import { getPixelModeledUnitName } from './pixelFormationRules.js';

const patrol = () => getFormationProfile(FORMATION_BRANCHES.NAVAL_FLEET);

// Only campaignSandboxInitializer used this namespace. Editor placements,
// trained ships, custom scenarios and unrelated transport vessels are distinct.
export function isPrematureStarterId(state, id, factionId) {
    return Boolean(state.pixelSandboxEnabled && typeof id === 'string' && id.startsWith('formation:')
        && /:nav:\d+$/.test(id) && state.factions?.[factionId]
        && !isFormationUnlockedInEra(patrol(), getFactionEraIndex(state.factions[factionId])));
}

export function isPrematureStarter(state, entity) {
    return entity?.type === patrol().entityType && !entity.metadata?.source && !entity.metadata?.directAction
        && isPrematureStarterId(state, entity.id, entity.factionId);
}

export function migratePatrolOrder(state, order) {
    if (getFormationProfile(order?.branch || order?.entityType, { strict: true }) !== patrol()) return order;
    const unlocked = isFormationUnlockedInEra(patrol(), getFactionEraIndex(state.factions?.[order.factionId]));
    return { ...order, zhTitle: getPixelModeledUnitName(patrol(), 'zh'), enTitle: getPixelModeledUnitName(patrol(), 'en'),
        status: unlocked ? order.status : 'paused' };
}

export function migratePatrolContacts(state, intel) {
    const contacts = intel?.formationContactsByFaction;
    if (!state.pixelSandboxEnabled || !contacts) return intel;
    const entities = state.totalWarSandbox?.entities?.byId;
    const updated = Object.fromEntries(Object.entries(contacts).map(([observer, rows]) => [
        observer, rows.filter(row => entities?.[row.id] || !isPrematureStarterId(state, row.id, row.factionId))
            .map(row => row.branch === patrol().id ? { ...row, name: getPixelModeledUnitName(patrol(), 'zh') } : row),
    ]));
    return { ...intel, formationContactsByFaction: updated };
}
