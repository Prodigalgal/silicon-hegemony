import * as THREE from 'three';
import { resolveMapViewColor } from '@silicon-hegemony/core/game/mapViewMetrics.js';
import { hashEntityRenderState, hashMissionRenderState } from '@silicon-hegemony/core/game/renderSignatureHash.js';
import {
    ENTITY_MOVEMENT_SAMPLE_LIMIT,
    ENTITY_POINT_LIMIT,
    mapPositionFromLonLat,
} from './mapV3Constants.js';
import {
    accumulateMapV3EntityActionFrameSummary,
    accumulateMapV3EntityAnimationSummary,
    accumulateMapV3EntitySquadMotionSummary,
    accumulateMapV3VisualEntitySummary,
    buildMapV3VisualEntitySamples,
    compareMapV3EntityRenderOrder,
    createEmptyMapV3EntityActionFrameSummary,
    createEmptyMapV3EntityAnimationSummary,
    createEmptyMapV3EntityPositionSourceCounts,
    createEmptyMapV3EntitySquadMotionSummary,
    createEmptyMapV3VisualEntitySummary,
    createMapV3EntityActionDescriptorIndex,
    createMapV3EntityLayerComposition,
    createMapV3MovingEntitySample,
    finalizeMapV3EntitySquadMotionSummary,
    mergeSortedMapV3EntityLists,
    pushMapV3VisualEntitySampleCandidate,
    resolveEntityColor,
    resolveEntitySpread,
    resolveMapV3EntityActionCode,
    resolveMapV3EntityAnimPhase,
    resolveMapV3EntityFacingOctant,
    resolveMapV3EntityGlyphIndex,
    resolveMapV3EntityHpRatio,
    resolveMapV3EntityPosition,
    resolveMapV3EntityRgb,
    resolveMapV3EntitySquadMotion,
    resolveMapV3EntityStateCode,
    resolveMapV3EntityWalkIntensity,
    selectMapV3VisualEntitySamples,
} from './mapV3EntityHelpers.js';

export function buildMapV3TerritoryPointBuffers(data = {}, mapMode = 'POLITICAL', selectedTerritoryId = null) {
    const territories = data?.territories || {};
    const entries = Object.entries(territories)
        .map(([territoryId, territory]) => {
            const position = mapPositionFromLonLat(territory?.longitude, territory?.latitude);
            if (!position) {
                return null;
            }
            return [territoryId, territory, position];
        })
        .filter(Boolean)
        .sort(([leftId], [rightId]) => leftId.localeCompare(rightId));

    const positions = new Float32Array(entries.length * 3);
    const colors = new Float32Array(entries.length * 3);
    const color = new THREE.Color();
    entries.forEach(([territoryId, territory, position], index) => {
        positions[index * 3] = position.x;
        positions[index * 3 + 1] = position.y;
        positions[index * 3 + 2] = position.z + 0.012;
        color.setHex(resolveMapViewColor(territory, data?.factions, mapMode, territoryId === selectedTerritoryId));
        color.toArray(colors, index * 3);
    });

    return {
        colors,
        pointCount: entries.length,
        positions,
    };
}

export function buildMapV3EntityPointBuffers(data = {}, mapMode = 'POLITICAL', descriptors = null) {
    const liveEntities = Object.values(data?.totalWarSandbox?.entities?.byId || {})
        .filter((entity) => entity?.id && entity.state !== 'dead')
        .slice(0, ENTITY_POINT_LIMIT)
        .sort(compareMapV3EntityRenderOrder);
    const visualEntities = buildMapV3VisualEntitySamples(descriptors?.visualEntityDescriptors, data?.simulationTimeMs)
        .slice(0, Math.max(0, ENTITY_POINT_LIMIT - liveEntities.length))
        .sort(compareMapV3EntityRenderOrder);
    const entities = mergeSortedMapV3EntityLists(liveEntities, visualEntities);
    const positions = new Float32Array(entities.length * 3);
    const colors = new Float32Array(entities.length * 3);
    const actionCodes = new Float32Array(entities.length);
    const animPhases = new Float32Array(entities.length);
    const facingOctants = new Float32Array(entities.length);
    const glyphIndexes = new Float32Array(entities.length);
    const hpRatios = new Float32Array(entities.length);
    const squadOffsets = new Float32Array(entities.length);
    const stateCodes = new Float32Array(entities.length);
    const walkIntensities = new Float32Array(entities.length);
    const actionFrameSummary = createEmptyMapV3EntityActionFrameSummary();
    const animationSummary = createEmptyMapV3EntityAnimationSummary();
    const squadMotionSummary = createEmptyMapV3EntitySquadMotionSummary();
    const visualEntitySummary = createEmptyMapV3VisualEntitySummary();
    const missionById = data?.totalWarSandbox?.missions?.byId || {};
    const entityActionById = createMapV3EntityActionDescriptorIndex(
        descriptors?.entityActionDescriptors,
        data?.simulationTimeMs,
    );
    const movingEntitySamples = [];
    const visualEntitySampleCandidates = [];
    const positionSourceCounts = createEmptyMapV3EntityPositionSourceCounts();

    entities.forEach((entity, index) => {
        const territory = data?.territories?.[entity.territoryId];
        const { position, source } = resolveMapV3EntityPosition(entity, territory);
        positionSourceCounts[source] = (positionSourceCounts[source] || 0) + 1;
        const spread = resolveEntitySpread(index, entity.id);
        positions[index * 3] = position.x + spread.x;
        positions[index * 3 + 1] = position.y + spread.y;
        positions[index * 3 + 2] = 0.032;
        resolveMapV3EntityRgb(resolveEntityColor(entity, data?.factions, mapMode), colors, index * 3);
        animPhases[index] = resolveMapV3EntityAnimPhase(entity.id, index);
        const mission = entity.missionId ? missionById[entity.missionId] : null;
        const actionDescriptor = entity.visualActionDescriptor || entityActionById.get(entity.id) || null;
        const actionCode = resolveMapV3EntityActionCode(entity, mission, actionDescriptor);
        actionCodes[index] = actionCode;
        facingOctants[index] = resolveMapV3EntityFacingOctant(entity, position, data?.territories, mission, actionDescriptor);
        glyphIndexes[index] = resolveMapV3EntityGlyphIndex(entity);
        hpRatios[index] = resolveMapV3EntityHpRatio(entity);
        squadOffsets[index] = resolveMapV3EntitySquadMotion(entity, index);
        const stateCode = resolveMapV3EntityStateCode(entity);
        stateCodes[index] = stateCode;
        walkIntensities[index] = resolveMapV3EntityWalkIntensity(entity, actionDescriptor);
        accumulateMapV3EntityActionFrameSummary(actionFrameSummary, entity, actionCode, facingOctants[index]);
        accumulateMapV3EntityAnimationSummary(animationSummary, entity, stateCode, walkIntensities[index]);
        accumulateMapV3EntitySquadMotionSummary(squadMotionSummary, entity, squadOffsets[index], walkIntensities[index]);
        accumulateMapV3VisualEntitySummary(visualEntitySummary, entity);
        const sampleEligible = actionDescriptor
            || entity.isVisualOnly
            || entity.missionId
            || entity.state === 'moving'
            || entity.state === 'attacking';
        const sample = sampleEligible
            ? createMapV3MovingEntitySample(entity, position, source, {
                actionCode,
                actionEventId: actionDescriptor?.eventId || null,
                actionKind: actionDescriptor?.actionKind || null,
                actionSource: actionDescriptor?.source || null,
                actionUntilMs: actionDescriptor?.actionUntilMs ?? null,
                facingOctant: facingOctants[index],
                squadMotion: squadOffsets[index],
            })
            : null;
        if (movingEntitySamples.length < ENTITY_MOVEMENT_SAMPLE_LIMIT && sample) {
            movingEntitySamples.push(sample);
        }
        if (entity.isVisualOnly && sample) {
            pushMapV3VisualEntitySampleCandidate(visualEntitySampleCandidates, sample);
        }
    });
    finalizeMapV3EntitySquadMotionSummary(squadMotionSummary);

    return {
        actionCodes,
        actionFrameSummary,
        animPhases,
        animationSummary,
        colors,
        facingOctants,
        glyphIndexes,
        hpRatios,
        movingEntitySamples,
        layerComposition: createMapV3EntityLayerComposition(liveEntities.length, visualEntities.length, entities.length),
        livePointCount: liveEntities.length,
        pointCount: entities.length,
        positionSourceCounts,
        positions,
        squadMotionSummary,
        squadOffsets,
        stateCodes,
        visualEntitySamples: selectMapV3VisualEntitySamples(visualEntitySampleCandidates),
        visualEntitySummary,
        visualPointCount: visualEntities.length,
        walkIntensities,
    };
}

export function buildMapV3VisualEntityDescriptorSignature(visualDescriptors = [], simulationTimeMs = null) {
    const nowMs = Number.isFinite(simulationTimeMs) ? simulationTimeMs : null;
    if (!Array.isArray(visualDescriptors) || visualDescriptors.length === 0) {
        return '';
    }
    return visualDescriptors
        .map((descriptor) => {
            const pulseBucket = nowMs !== null && Number.isFinite(descriptor?.actionUntilMs)
                ? (descriptor.actionUntilMs >= nowMs ? 'active' : 'expired')
                : 'steady';
            return [
                descriptor?.id || '',
                descriptor?.source || '',
                descriptor?.type || '',
                descriptor?.category || '',
                descriptor?.factionId || '',
                descriptor?.territoryId || '',
                descriptor?.state || '',
                descriptor?.actionCode ?? '',
                descriptor?.actionKind || '',
                descriptor?.actionUntilMs ?? '',
                descriptor?.jobId || '',
                descriptor?.jobType || '',
                descriptor?.eventId || '',
                descriptor?.combatEventType || '',
                descriptor?.targetEntityId || '',
                descriptor?.position?.join?.(',') || '',
                descriptor?.localOffsetSeed || '',
                pulseBucket,
            ].join(':');
        })
        .join('|');
}

export function buildMapV3EntitySignature(data = {}, mapMode = 'POLITICAL', descriptors = null) {
    const sandbox = data?.totalWarSandbox;
    const renderRevision = Number(sandbox?.render?.entityRevision);
    const missionRevision = Number(sandbox?.render?.missionRevision);
    const hasRevision = Number.isFinite(renderRevision) && Number.isFinite(missionRevision);
    const entityHash = hasRevision
        ? `rev:${renderRevision}:${missionRevision}`
        : hashEntityRenderState(sandbox?.entities?.byId);
    const missionHash = hasRevision ? '' : hashMissionRenderState(sandbox?.missions?.byId);
    const actionSignature = Array.isArray(descriptors?.entityActionDescriptors) && descriptors.entityActionDescriptors.length > 0
        ? descriptors.entityActionDescriptors.map((descriptor) => [
            descriptor.id,
            descriptor.actorEntityId || '',
            descriptor.actionCode ?? '',
            descriptor.actionKind || '',
            descriptor.source || '',
            descriptor.eventId || '',
            descriptor.missionId || '',
            descriptor.occurredAtMs ?? '',
            descriptor.actionUntilMs ?? '',
            descriptor.targetPosition?.join?.(',') || '',
        ].join(':')).join('|')
        : '';
    const visualSignature = buildMapV3VisualEntityDescriptorSignature(
        descriptors?.visualEntityDescriptors,
        data?.simulationTimeMs,
    );
    return [entityHash, missionHash, mapMode, actionSignature, visualSignature].join('||');
}
