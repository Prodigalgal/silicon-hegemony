import { CIVILIAN_TECH_IDS } from '@silicon-hegemony/core/game/technologyCatalog.js';

const civicIds = new Set(CIVILIAN_TECH_IDS);

export function describeCivicResearchGraph(catalog = [], permittedIds = civicIds) {
    const nodes = (catalog ?? []).filter(node => permittedIds.has(node.id))
        .sort((a,b) => a.tier - b.tier || a.id.localeCompare(b.id));
    const byId = new Map(nodes.map(node => [node.id, node]));
    const nextById = new Map(nodes.map(node => [node.id, []]));
    for (const node of nodes) {
        for (const before of node.prerequisites ?? []) nextById.get(before)?.push(node.id);
    }
    return { nodes, byId, nextById };
}

export function civicResearchStatus(node, currentResearchId) {
    if (node.completed) return 'completed';
    if (node.researching) return node.missingFacilities?.length ? 'paused' : 'researching';
    if (!node.available || node.missingPrerequisites?.length || node.missingFacilities?.length) return 'locked';
    return currentResearchId ? 'waiting' : 'available';
}
