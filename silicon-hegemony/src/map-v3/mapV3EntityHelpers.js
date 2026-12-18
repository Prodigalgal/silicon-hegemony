import * as THREE from 'three';
import { strategicMapPositionFromLonLat } from '@silicon-hegemony/core/game/strategicCoverage.js';
import {
    ENTITY_ACTION_DEFINITIONS,
    ENTITY_FACING_OCTANTS,
    ENTITY_SQUAD_MOTION_STYLE,
    VISUAL_ENTITY_SAMPLE_CANDIDATE_LIMIT,
    VISUAL_ENTITY_SAMPLE_LIMIT,
    clamp,
    mapPositionFromLonLat,
    roundDebugNumber,
} from './mapV3Constants.js';

const MAP_V3_ID_COLLATOR = new Intl.Collator();
const MAP_V3_COLOR_RGB_CACHE = new Map();
const MAP_V3_COLOR_SCRATCH = new THREE.Color();

export function projectDescriptorVectorToPlane(vectorLike) {
    if (!Array.isArray(vectorLike) || vectorLike.length < 3) {
        return null;
    }
    const vector = new THREE.Vector3(
        Number(vectorLike[0]) || 0,
        Number(vectorLike[1]) || 0,
        Number(vectorLike[2]) || 0,
    );
    if (vector.lengthSq() <= 0.000001) {
        return null;
    }
    const normalized = vector.normalize();
    const latitude = THREE.MathUtils.radToDeg(Math.asin(clamp(normalized.y, -1, 1)));
    const longitude = THREE.MathUtils.radToDeg(Math.atan2(normalized.x, normalized.z));
    return strategicMapPositionFromLonLat(longitude, latitude);
}

export function createEmptyMapV3EntityGlyphSummary() {
    return {
        attacking: 0,
        buildings: 0,
        constructing: 0,
        damaged: 0,
        disabled: 0,
        lowHp: 0,
        moving: 0,
        total: 0,
        units: 0,
        unknown: 0,
        vehicles: 0,
        withMission: 0,
    };
}

export function createEmptyMapV3EntityAnimationSummary() {
    return {
        active: 0,
        attacking: 0,
        breathing: 0,
        moving: 0,
        shaderDriven: true,
        walking: 0,
    };
}

export function createEmptyMapV3EntityActionFrameSummary() {
    const actionCounts = {};
    ENTITY_ACTION_DEFINITIONS.forEach((definition) => {
        actionCounts[definition.key] = 0;
    });
    const directionCounts = {};
    ENTITY_FACING_OCTANTS.forEach((definition) => {
        directionCounts[definition.key] = 0;
    });
    return {
        actionCounts,
        actionDefinitions: ENTITY_ACTION_DEFINITIONS.map((definition) => ({ ...definition })),
        directionCounts,
        directionDefinitions: ENTITY_FACING_OCTANTS.map((definition) => ({ ...definition })),
        framesComputedInShader: true,
        total: 0,
    };
}

export function createEmptyMapV3EntitySquadMotionSummary() {
    return {
        active: 0,
        averageWalkIntensity: 0,
        maxWalkIntensity: 0,
        movingFormations: 0,
        shaderDriven: true,
        style: ENTITY_SQUAD_MOTION_STYLE,
    };
}

export function createEmptyMapV3VisualEntitySummary() {
    return {
        byActionKind: {},
        bySource: {},
        civilianJobs: 0,
        deathPulses: 0,
        rendered: 0,
        sampleIds: [],
        supplyLogisticsPulses: 0,
        style: 'visual-only-worldbox-agent-descriptors-v1',
    };
}

export function createEmptyMapV3EntityLayerComposition() {
    return createMapV3EntityLayerComposition(0, 0, 0);
}

export function createMapV3EntityLayerComposition(live = 0, visual = 0, drawPointCount = 0) {
    return { drawPointCount, live, visual };
}

export function createMapV3EntityDirectionSummary(actionFrameSummary = {}) {
    return {
        directionCounts: actionFrameSummary.directionCounts || {},
        directionDefinitions: actionFrameSummary.directionDefinitions
            || ENTITY_FACING_OCTANTS.map((definition) => ({ ...definition })),
        style: 'mission-target-octant-v1',
        total: actionFrameSummary.total || 0,
    };
}

export function createEmptyMapV3EntityPositionSourceCounts() {
    return {
        explicitPosition: 0,
        invalid: 0,
        territoryFallback: 0,
    };
}

export function summarizeMapV3TotalWarEntities(entitiesById = {}) {
    const summary = createEmptyMapV3EntityGlyphSummary();
    Object.values(entitiesById || {}).forEach((entity) => {
        if (!entity?.id || entity.state === 'dead') {
            return;
        }
        summary.total += 1;
        if (entity.category === 'unit') {
            summary.units += 1;
        } else if (entity.category === 'vehicle') {
            summary.vehicles += 1;
        } else if (entity.category === 'building') {
            summary.buildings += 1;
        } else {
            summary.unknown += 1;
        }
        if (entity.state === 'attacking') summary.attacking += 1;
        if (entity.state === 'building') summary.constructing += 1;
        if (entity.state === 'disabled') summary.disabled += 1;
        if (entity.state === 'moving') summary.moving += 1;
        if (entity.missionId) summary.withMission += 1;
        const hpRatio = Number(entity.maxHp) > 0 ? Number(entity.hp ?? 0) / Number(entity.maxHp) : 1;
        if (hpRatio < 1) summary.damaged += 1;
        if (hpRatio > 0 && hpRatio <= 0.35) summary.lowHp += 1;
    });
    return summary;
}

export function resolveVisualEntityLocalOffset(seed = '') {
    let hash = 23;
    const text = String(seed);
    for (let i = 0; i < text.length; i += 1) {
        hash = ((hash * 31) + text.charCodeAt(i)) >>> 0;
    }
    return {
        x: (((hash % 100) / 100) - 0.5) * 0.7,
        y: ((((hash >>> 8) % 100) / 100) - 0.5) * 0.7,
    };
}

export function addEntityLocalPlaneOffset(position, entityPosition = {}) {
    const localX = Number.isFinite(entityPosition?.localX) ? entityPosition.localX : 0.5;
    const localY = Number.isFinite(entityPosition?.localY) ? entityPosition.localY : 0.5;
    return {
        x: position.x + (localX - 0.5) * 0.038,
        y: position.y + (localY - 0.5) * 0.038,
        z: position.z || 0,
    };
}

export function resolveMapV3EntityPosition(entity = {}, territory = {}) {
    if (entity.isVisualOnly && entity.visualPlanePosition) {
        return {
            position: addEntityLocalPlaneOffset(entity.visualPlanePosition, entity.position),
            source: 'visualDescriptor',
        };
    }

    const explicitPosition = mapPositionFromLonLat(entity.position?.longitude, entity.position?.latitude);
    if (explicitPosition) {
        return {
            position: addEntityLocalPlaneOffset(explicitPosition, entity.position),
            source: 'explicitPosition',
        };
    }

    const territoryPosition = mapPositionFromLonLat(territory?.longitude, territory?.latitude);
    if (territoryPosition) {
        return {
            position: addEntityLocalPlaneOffset(territoryPosition, entity.position),
            source: 'territoryFallback',
        };
    }

    return {
        position: { x: 0, y: 0, z: 0 },
        source: 'invalid',
    };
}

export function buildMapV3VisualEntitySamples(visualDescriptors = [], simulationTimeMs = null) {
    const nowMs = Number.isFinite(simulationTimeMs) ? simulationTimeMs : null;
    if (!Array.isArray(visualDescriptors)) {
        return [];
    }

    return visualDescriptors
        .filter((descriptor) => descriptor?.id && descriptor.position?.length >= 3)
        .filter((descriptor) => !(
            nowMs !== null
            && Number.isFinite(descriptor.actionUntilMs)
            && descriptor.actionUntilMs < nowMs
        ))
        .map((descriptor) => {
            const planePosition = projectDescriptorVectorToPlane(descriptor.position);
            if (!planePosition) {
                return null;
            }
            const offset = resolveVisualEntityLocalOffset(descriptor.localOffsetSeed || descriptor.id);
            return {
                category: descriptor.category || 'unit',
                factionId: descriptor.factionId || null,
                hp: descriptor.actionKind === 'death' ? 0 : 1,
                id: descriptor.id,
                isVisualOnly: true,
                jobId: descriptor.jobId || null,
                maxHp: 1,
                position: {
                    localX: 0.5 + offset.x,
                    localY: 0.5 + offset.y,
                },
                state: descriptor.state || (descriptor.actionKind === 'death' ? 'dead' : 'idle'),
                territoryId: descriptor.territoryId || null,
                type: descriptor.type || 'infantry',
                visualActionDescriptor: descriptor,
                visualPlanePosition: planePosition,
                visualSource: descriptor.source || 'visual_descriptor',
            };
        })
        .filter(Boolean);
}

export function createMapV3MovingEntitySample(entity = {}, position = {}, source = 'invalid', animation = {}) {
    return {
        actionCode: Number.isFinite(animation.actionCode) ? animation.actionCode : null,
        actionEventId: animation.actionEventId || null,
        actionKind: animation.actionKind || null,
        actionSource: animation.actionSource || null,
        actionUntilMs: Number.isFinite(animation.actionUntilMs) ? animation.actionUntilMs : null,
        combatEventType: entity.visualActionDescriptor?.combatEventType || null,
        isVisualOnly: Boolean(entity.isVisualOnly),
        jobId: entity.jobId || null,
        jobType: entity.visualActionDescriptor?.jobType || null,
        logisticsEventType: entity.visualActionDescriptor?.logisticsEventType || null,
        settlementId: entity.visualActionDescriptor?.settlementId || null,
        facingOctant: Number.isFinite(animation.facingOctant) ? animation.facingOctant : null,
        id: entity.id,
        latitude: roundDebugNumber(entity.position?.latitude),
        longitude: roundDebugNumber(entity.position?.longitude),
        missionId: entity.missionId || null,
        planeX: roundDebugNumber(position.x),
        planeY: roundDebugNumber(position.y),
        positionSource: source,
        squadMotion: Number.isFinite(animation.squadMotion) ? roundDebugNumber(animation.squadMotion) : null,
        state: entity.state || 'unknown',
        targetEntityId: entity.visualActionDescriptor?.targetEntityId || null,
        territoryId: entity.territoryId || null,
        truckId: entity.visualActionDescriptor?.truckId || null,
        type: entity.type || 'unknown',
        visualSource: entity.visualSource || null,
    };
}

function isPriorityMapV3VisualEntitySample(sample = {}) {
    return sample.visualSource === 'tombstone_event'
        || sample.actionKind === 'death'
        || sample.visualSource === 'supply_logistics_event'
        || Boolean(sample.logisticsEventType);
}

function pushMapV3VisualEntitySample(selected, sample) {
    if (
        selected.length < VISUAL_ENTITY_SAMPLE_LIMIT
        && !selected.some((selectedSample) => selectedSample.id === sample.id)
    ) {
        selected.push(sample);
    }
}

export function pushMapV3VisualEntitySampleCandidate(candidates, sample) {
    if (candidates.length < VISUAL_ENTITY_SAMPLE_CANDIDATE_LIMIT) {
        candidates.push(sample);
        return;
    }
    if (!isPriorityMapV3VisualEntitySample(sample)) {
        return;
    }
    const replaceIndex = candidates.findIndex((candidate) => !isPriorityMapV3VisualEntitySample(candidate));
    if (replaceIndex >= 0) {
        candidates[replaceIndex] = sample;
    }
}

export function selectMapV3VisualEntitySamples(samples = []) {
    const visualSamples = samples.filter((sample) => sample.isVisualOnly);
    const selected = [];
    visualSamples
        .filter((sample) => sample.visualSource === 'tombstone_event' || sample.actionKind === 'death')
        .forEach((sample) => pushMapV3VisualEntitySample(selected, sample));
    visualSamples
        .filter((sample) => sample.visualSource === 'supply_logistics_event' || sample.logisticsEventType)
        .forEach((sample) => pushMapV3VisualEntitySample(selected, sample));
    visualSamples.forEach((sample) => pushMapV3VisualEntitySample(selected, sample));
    return selected;
}

function resolveMapV3ActionDescriptorPriority(descriptor = {}) {
    let priority = descriptor.source === 'combat_event' ? 20 : 10;
    if (descriptor.actionKind === 'attack') priority += 4;
    else if (descriptor.actionKind === 'work') priority += 2;
    return priority;
}

function compareMapV3ActionDescriptorPriority(left = {}, right = {}) {
    return resolveMapV3ActionDescriptorPriority(left) - resolveMapV3ActionDescriptorPriority(right)
        || ((left.occurredAtMs ?? -1) - (right.occurredAtMs ?? -1))
        || String(left.id || '').localeCompare(String(right.id || ''));
}

export function createMapV3EntityActionDescriptorIndex(actionDescriptors = [], simulationTimeMs = null) {
    const nowMs = Number.isFinite(simulationTimeMs) ? simulationTimeMs : null;
    const byEntityId = new Map();
    if (!Array.isArray(actionDescriptors)) {
        return byEntityId;
    }

    actionDescriptors.forEach((descriptor) => {
        if (!descriptor?.actorEntityId) {
            return;
        }
        if (
            nowMs !== null
            && Number.isFinite(descriptor.actionUntilMs)
            && descriptor.actionUntilMs < nowMs
        ) {
            return;
        }
        const previous = byEntityId.get(descriptor.actorEntityId);
        if (!previous || compareMapV3ActionDescriptorPriority(descriptor, previous) >= 0) {
            byEntityId.set(descriptor.actorEntityId, descriptor);
        }
    });

    return byEntityId;
}

export function resolveMapV3EntitySamplePriority(entity = {}) {
    let priority = 0;
    if (entity.missionId) priority += 8;
    if (entity.state === 'moving') priority += 6;
    else if (entity.state === 'attacking') priority += 5;
    else if (entity.state === 'building') priority += 2;
    if (entity.category === 'unit' || entity.category === 'vehicle') priority += 1;
    return priority;
}

export function compareMapV3EntityRenderOrder(left = {}, right = {}) {
    return resolveMapV3EntitySamplePriority(right) - resolveMapV3EntitySamplePriority(left)
        || MAP_V3_ID_COLLATOR.compare(String(left.id || ''), String(right.id || ''));
}

export function mergeSortedMapV3EntityLists(left = [], right = []) {
    const leftLength = left.length;
    const rightLength = right.length;
    if (rightLength === 0) return left;
    if (leftLength === 0) return right;

    const merged = new Array(leftLength + rightLength);
    let leftIndex = 0;
    let rightIndex = 0;
    let cursor = 0;
    while (leftIndex < leftLength && rightIndex < rightLength) {
        if (compareMapV3EntityRenderOrder(left[leftIndex], right[rightIndex]) <= 0) {
            merged[cursor++] = left[leftIndex++];
        } else {
            merged[cursor++] = right[rightIndex++];
        }
    }
    while (leftIndex < leftLength) merged[cursor++] = left[leftIndex++];
    while (rightIndex < rightLength) merged[cursor++] = right[rightIndex++];
    return merged;
}

export function accumulateMapV3EntityAnimationSummary(summary, entity = {}, stateCode = 0, walkIntensity = 0) {
    if (!summary || !entity?.id || entity.state === 'dead') return;
    if (entity.category !== 'unit' && entity.category !== 'vehicle') return;
    summary.active += 1;
    if (stateCode === 3) summary.attacking += 1;
    if (stateCode === 2) summary.moving += 1;
    if (walkIntensity > 0.2) summary.walking += 1;
    else summary.breathing += 1;
}

export function accumulateMapV3EntityActionFrameSummary(summary, entity = {}, actionCode = 0, facingOctant = 0) {
    if (!summary || !entity?.id || entity.state === 'dead') return;
    summary.total += 1;
    const actionKey = ENTITY_ACTION_DEFINITIONS[actionCode]?.key || ENTITY_ACTION_DEFINITIONS[0].key;
    summary.actionCounts[actionKey] = (summary.actionCounts[actionKey] || 0) + 1;
    const dirKey = ENTITY_FACING_OCTANTS[facingOctant]?.key || ENTITY_FACING_OCTANTS[0].key;
    summary.directionCounts[dirKey] = (summary.directionCounts[dirKey] || 0) + 1;
}

export function accumulateMapV3EntitySquadMotionSummary(summary, entity = {}, squadOffset = 0, walkIntensity = 0) {
    if (!summary || !entity?.id || entity.state === 'dead') return;
    if (entity.category !== 'unit' && entity.category !== 'vehicle') return;
    const clampedWalk = clamp(Number(walkIntensity) || 0, 0, 1);
    summary.active += 1;
    summary.averageWalkIntensity += clampedWalk;
    summary.maxWalkIntensity = Math.max(summary.maxWalkIntensity, clampedWalk);
    if (clampedWalk > 0.5 || entity.missionId || entity.state === 'moving') {
        summary.movingFormations += 1;
    }
    summary.lastSquadOffset = roundDebugNumber(squadOffset);
}

export function accumulateMapV3VisualEntitySummary(summary, entity = {}) {
    if (!summary || !entity?.isVisualOnly) return;
    const source = entity.visualSource || 'visual_descriptor';
    const actionKind = entity.visualActionDescriptor?.actionKind || 'idle';
    summary.rendered += 1;
    summary.bySource[source] = (summary.bySource[source] || 0) + 1;
    summary.byActionKind[actionKind] = (summary.byActionKind[actionKind] || 0) + 1;
    if (source === 'civilian_job') summary.civilianJobs += 1;
    if (source === 'supply_logistics_event') summary.supplyLogisticsPulses += 1;
    if (source === 'tombstone_event' || actionKind === 'death') summary.deathPulses += 1;
    if (summary.sampleIds.length < 8) summary.sampleIds.push(entity.id);
}

export function finalizeMapV3EntitySquadMotionSummary(summary) {
    if (!summary || summary.active <= 0) return;
    summary.averageWalkIntensity = roundDebugNumber(summary.averageWalkIntensity / summary.active, 3);
    summary.maxWalkIntensity = roundDebugNumber(summary.maxWalkIntensity, 3);
}

export function resolveMapV3EntityActionCode(entity = {}, mission = null, actionDescriptor = null) {
    if (entity.state === 'dead') return 5;
    if (entity.state === 'disabled') return 4;
    if (Number.isFinite(actionDescriptor?.actionCode)) return clamp(actionDescriptor.actionCode, 0, 5);
    if (entity.state === 'building') return 3;
    if (entity.state === 'attacking') return 2;
    if (entity.state === 'moving') return 1;
    if (mission?.type === 'CONSTRUCT_BUILDING') return 3;
    if (mission?.type === 'ASSAULT_TERRITORY' || mission?.type === 'STRATEGIC_STRIKE') return 2;
    if (entity.missionId) return 1;
    return 0;
}

function angleToMapV3FacingOctant(radians) {
    if (!Number.isFinite(radians)) return 0;
    const normalized = ((radians % (Math.PI * 2)) + Math.PI * 2) % (Math.PI * 2);
    return Math.round(normalized / (Math.PI / 4)) % 8;
}

function vectorToMapV3FacingOctant(dx, dy) {
    if (!Number.isFinite(dx) || !Number.isFinite(dy) || Math.hypot(dx, dy) < 0.000001) return null;
    return angleToMapV3FacingOctant(Math.atan2(dy, dx));
}

function hashStringToOctant(value = '') {
    const text = String(value);
    let hash = 17;
    for (let i = 0; i < text.length; i += 1) {
        hash = ((hash * 33) + text.charCodeAt(i)) >>> 0;
    }
    return hash % 8;
}

export function resolveMapV3EntityFacingOctant(entity = {}, position = {}, territories = {}, mission = null, actionDescriptor = null) {
    if (Number.isInteger(entity.position?.facingOctant)) return clamp(entity.position.facingOctant, 0, 7);
    if (Number.isFinite(entity.position?.facingRadians)) return angleToMapV3FacingOctant(entity.position.facingRadians);

    const actionTargetPosition = projectDescriptorVectorToPlane(actionDescriptor?.targetPosition);
    if (actionTargetPosition) {
        const octant = vectorToMapV3FacingOctant(actionTargetPosition.x - position.x, actionTargetPosition.y - position.y);
        if (octant !== null) return octant;
    }

    const missionTargetPosition = mission?.targetTerritoryId
        ? mapPositionFromLonLat(
            territories?.[mission.targetTerritoryId]?.longitude,
            territories?.[mission.targetTerritoryId]?.latitude,
        )
        : null;
    const missionOrigin = mission?.metadata?.entityOriginsById?.[entity.id]?.position;
    const missionOriginPosition = mapPositionFromLonLat(missionOrigin?.longitude, missionOrigin?.latitude);
    if (missionTargetPosition) {
        const currentOctant = vectorToMapV3FacingOctant(
            missionTargetPosition.x - position.x,
            missionTargetPosition.y - position.y,
        );
        if (currentOctant !== null) return currentOctant;

        const originOctant = vectorToMapV3FacingOctant(
            missionTargetPosition.x - (missionOriginPosition?.x ?? position.x),
            missionTargetPosition.y - (missionOriginPosition?.y ?? position.y),
        );
        if (originOctant !== null) return originOctant;
    }

    if (Number.isFinite(entity.heading)) return angleToMapV3FacingOctant(entity.heading);
    return hashStringToOctant(entity.id);
}

/**
 * 使用统一阵营色给兵种涂装/徽章着色，不再让所有载具和建筑千篇一律糊成黄/青块。
 */
export function resolveEntityColor(entity, factions = {}, mapMode = 'POLITICAL') {
    if (entity.state === 'disabled') {
        return '#64748b';
    }
    if (mapMode === 'MILITARY') {
        return entity.category === 'building' ? '#38bdf8' : '#fb7185';
    }
    return factions?.[entity.factionId]?.color || '#cbd5e1';
}

export function resolveMapV3EntityRgb(colorKey, target, offset) {
    let rgb = MAP_V3_COLOR_RGB_CACHE.get(colorKey);
    if (rgb === undefined) {
        MAP_V3_COLOR_SCRATCH.set(colorKey);
        rgb = [MAP_V3_COLOR_SCRATCH.r, MAP_V3_COLOR_SCRATCH.g, MAP_V3_COLOR_SCRATCH.b];
        MAP_V3_COLOR_RGB_CACHE.set(colorKey, rgb);
    }
    target[offset] = rgb[0];
    target[offset + 1] = rgb[1];
    target[offset + 2] = rgb[2];
}

export function resolveMapV3EntityGlyphIndex(entity = {}) {
    if (entity.type === 'engineer' || entity.type === 'recon') return 1;
    if (entity.type === 'tank' || entity.type === 'armored_car') return 2;
    if (entity.type === 'supply_truck') return 3;
    if (entity.type === 'drone') return 4;
    if (entity.type === 'mobile_missile_launcher' || entity.type === 'missile_silo') return 5;
    if (entity.type === 'air_defense_site' || entity.type === 'server_node') return 7;
    if (entity.category === 'building') return 6;
    return 0;
}

export function resolveMapV3EntityHpRatio(entity = {}) {
    const maxHp = Number(entity.maxHp);
    if (!Number.isFinite(maxHp) || maxHp <= 0) return 1;
    return clamp(Number(entity.hp ?? maxHp) / maxHp, 0, 1);
}

export function resolveMapV3EntityStateCode(entity = {}) {
    if (entity.state === 'dead') return 6;
    if (entity.state === 'moving') return 2;
    if (entity.state === 'attacking') return 3;
    if (entity.state === 'building') return 4;
    if (entity.state === 'disabled') return 5;
    if (entity.missionId) return 1;
    return 0;
}

export function resolveMapV3EntityWalkIntensity(entity = {}, actionDescriptor = null) {
    if (entity.category !== 'unit' && entity.category !== 'vehicle') return 0;
    if (actionDescriptor?.actionKind === 'attack') return 0.88;
    if (actionDescriptor?.actionKind === 'work') return 0.4;
    if (entity.state === 'attacking') return 0.88;
    if (entity.state === 'moving') return 1;
    if (entity.missionId) return 0.72;
    if (entity.category === 'unit') return 0.22;
    if (entity.category === 'vehicle') return 0.12;
    return 0;
}

export function resolveMapV3EntityAnimPhase(entityId = '', index = 0) {
    const id = `${entityId}`;
    let hash = (((index + 1) * 97) >>> 0);
    for (let i = 0; i < id.length; i += 1) {
        hash = ((hash * 31) + id.charCodeAt(i)) >>> 0;
    }
    return (hash % 997) / 997;
}

export function resolveMapV3EntitySquadMotion(entity = {}, index = 0) {
    const segment = entity.factionId || 'neutral';
    const category = entity.category || 'entity';
    const type = entity.type || 'entity';
    const id = entity.id ? `${entity.id}` : `${index}`;
    let hash = 131 >>> 0;
    for (let i = 0; i < segment.length; i += 1) hash = ((hash * 37) + segment.charCodeAt(i)) >>> 0;
    hash = ((hash * 37) + 58) >>> 0;
    for (let i = 0; i < category.length; i += 1) hash = ((hash * 37) + category.charCodeAt(i)) >>> 0;
    hash = ((hash * 37) + 58) >>> 0;
    for (let i = 0; i < type.length; i += 1) hash = ((hash * 37) + type.charCodeAt(i)) >>> 0;
    hash = ((hash * 37) + 58) >>> 0;
    for (let i = 0; i < id.length; i += 1) hash = ((hash * 37) + id.charCodeAt(i)) >>> 0;
    return ((hash + (entity.id ? 0 : index * 17)) % 1021) / 1021;
}

export function resolveEntitySpread(index, entityId = '') {
    const id = `${entityId}`;
    let hash = index * 13;
    for (let i = 0; i < id.length; i += 1) {
        hash += id.charCodeAt(i);
    }
    const angle = (hash % 360) * Math.PI / 180;
    const ring = 0.01 + ((hash % 7) / 7) * 0.026;
    return {
        x: Math.cos(angle) * ring,
        y: Math.sin(angle) * ring,
    };
}
