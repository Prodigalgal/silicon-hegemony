export function buildTotalWarDescriptorSignature(data = {}, territoryCatalog, mapMode) {
    const entitiesById = data?.totalWarSandbox?.entities?.byId || {};
    const missionsById = data?.totalWarSandbox?.missions?.byId || {};
    const combatEvents = Array.isArray(data?.totalWarSandbox?.combatEvents?.recent)
        ? data.totalWarSandbox.combatEvents.recent
        : [];
    const entitySignature = Object.values(entitiesById)
        .filter((entity) => entity?.id)
        .sort((left, right) => left.id.localeCompare(right.id))
        .map((entity) => [
            entity.id,
            entity.type || '',
            entity.category || '',
            entity.factionId || '',
            entity.territoryId || '',
            entity.missionId || '',
            entity.state || '',
            roundedSignatureNumber(entity.hp),
            roundedSignatureNumber(entity.maxHp),
            roundedSignatureNumber(entity.position?.longitude),
            roundedSignatureNumber(entity.position?.latitude),
            roundedSignatureNumber(entity.position?.localX),
            roundedSignatureNumber(entity.position?.localY),
        ].join(':'))
        .join('|');
    const missionSignature = Object.values(missionsById)
        .filter((mission) => mission?.id)
        .sort((left, right) => left.id.localeCompare(right.id))
        .map((mission) => [
            mission.id,
            mission.type || '',
            mission.status || '',
            mission.factionId || '',
            mission.targetTerritoryId || '',
            roundedSignatureNumber(mission.progress),
            (mission.assignedEntityIds || []).join(','),
        ].join(':'))
        .join('|');
    const factionSignature = Object.keys(data?.factions || {}).sort().map((factionId) => {
        const faction = data.factions[factionId] || {};
        return `${factionId}:${faction.color || ''}`;
    }).join('|');
    const combatEventSignature = combatEvents
        .filter((event) => event?.id)
        .map((event) => [
            event.id,
            event.type || '',
            event.factionId || '',
            event.territoryId || '',
            event.targetEntityId || '',
            Array.isArray(event.sourceEntityIds) ? event.sourceEntityIds.join(',') : '',
            roundedSignatureNumber(event.damage),
            roundedSignatureNumber(event.occurredAtMs),
        ].join(':'))
        .join('|');

    return [
        mapMode,
        territoryCatalog?.allTerritoryIds?.length || 0,
        factionSignature,
        entitySignature,
        missionSignature,
        combatEventSignature,
    ].join('##');
}

export function buildTotalWarEntityLayerSignature(entities = [], mapMode) {
    return [
        mapMode,
        ...entities.map((entity) => [
            entity.id,
            entity.category || '',
            entity.state || '',
            entity.color || '',
            roundedSignatureNumber(entity.hpRatio),
            Array.isArray(entity.position) ? entity.position.map(roundedSignatureNumber).join(',') : '',
        ].join(':')),
    ].join('|');
}

export function buildTotalWarMarchTrailLayerSignature(trails = [], mapMode) {
    return [
        mapMode,
        ...trails.map((trail) => [
            trail.id,
            trail.color || '',
            trail.status || '',
            roundedSignatureNumber(trail.progress),
            trail.pathPositions ? Array.from(trail.pathPositions, roundedSignatureNumber).join(',') : '',
        ].join(':')),
    ].join('|');
}

export function buildTotalWarCombatEffectLayerSignature(effects = [], mapMode) {
    return [
        mapMode,
        ...effects.map((effect) => [
            effect.id,
            effect.color || '',
            effect.combatEventType || '',
            effect.effectKind || '',
            effect.pathStyle || '',
            roundedSignatureNumber(effect.damage),
            roundedSignatureNumber(effect.occurredAtMs),
            effect.pathPositions ? Array.from(effect.pathPositions, roundedSignatureNumber).join(',') : '',
            Array.isArray(effect.targetPosition) ? effect.targetPosition.map(roundedSignatureNumber).join(',') : '',
        ].join(':')),
    ].join('|');
}

function roundedSignatureNumber(value) {
    return Number.isFinite(value) ? value.toFixed(4) : '';
}
