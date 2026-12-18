// Prefer the faction's explicit configuration. A cached inheritance record
// also points back to its source so later endpoint changes refresh it.
export function findFactionEndpointConfiguration(configs, factions, factionId) {
    if (!factionId) return null;
    const direct = configs?.[factionId];
    if (direct && !direct._inheritedFrom) return direct;

    const start = factions?.[factionId];
    const queue = [start?.inheritedAiEndpointFrom, start?.parentFactionId, start?.rootOriginFactionId, direct?._inheritedFrom];
    const visited = new Set([factionId]);
    for (let index = 0; index < queue.length; index += 1) {
        const id = queue[index];
        if (!id || visited.has(id)) continue;
        visited.add(id);

        const candidate = configs?.[id];
        if (candidate && !candidate._inheritedFrom) return { ...candidate, _inheritedFrom: id };

        const ancestor = factions?.[id];
        if (ancestor) queue.push(ancestor.inheritedAiEndpointFrom, ancestor.parentFactionId, ancestor.rootOriginFactionId);
    }
    return direct ?? null;
}
