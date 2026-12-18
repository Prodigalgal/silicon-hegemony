import * as THREE from 'three';
import { resolveStrategicEntityCoverage } from '@silicon-hegemony/core/game/strategicCoverage.js';
import { hashEntityRenderState } from '@silicon-hegemony/core/game/renderSignatureHash.js';
import {
    ACTIVE_MISSION_STATUSES,
    COMBAT_EFFECT_COLORS,
    COMBAT_EFFECT_LIMIT,
    COVERAGE_RING_COLORS,
    COVERAGE_RING_RENDER_LIMIT,
    COVERAGE_RING_SEGMENTS,
    MISSILE_EFFECT_KINDS,
    MISSION_ROUTE_COLORS,
    STRATEGIC_MISSION_TYPES,
    blendColor,
    clamp,
    mapPositionFromLonLat,
} from './mapV3Constants.js';
import { projectDescriptorVectorToPlane } from './mapV3EntityHelpers.js';

export function createEmptyMapV3CoverageCounts() {
    return {
        airDefense: 0,
        airDefenseSources: {},
        radar: 0,
        radarSources: {},
        strike: 0,
        strikeSources: {},
        total: 0,
    };
}

export function createEmptyMapV3ConstructionSiteSummary() {
    return {
        byType: {},
        maxProgress: 0,
        preparing: 0,
        running: 0,
        total: 0,
    };
}

export function summarizeMapV3ConstructionSites(constructionSiteDescriptors = []) {
    return (Array.isArray(constructionSiteDescriptors) ? constructionSiteDescriptors : []).reduce(
        (summary, descriptor) => {
            if (!descriptor) return summary;
            const buildingType = String(descriptor.buildingType || 'unknown');
            return {
                byType: {
                    ...summary.byType,
                    [buildingType]: (summary.byType[buildingType] || 0) + 1,
                },
                maxProgress: Math.max(
                    summary.maxProgress,
                    Number.isFinite(descriptor.progress) ? Math.max(0, Math.min(1, descriptor.progress)) : 0,
                ),
                preparing: summary.preparing + (descriptor.status === 'preparing' ? 1 : 0),
                running: summary.running + (descriptor.status === 'running' ? 1 : 0),
                total: summary.total + 1,
            };
        },
        createEmptyMapV3ConstructionSiteSummary(),
    );
}

function resolveCoverageRingColor(kind, mapMode = 'POLITICAL') {
    if (mapMode === 'CYBER' && kind !== 'strike') return '#38bdf8';
    return COVERAGE_RING_COLORS[kind] || '#cbd5e1';
}

function countMapV3Coverages(coverages = []) {
    const coverageCounts = createEmptyMapV3CoverageCounts();
    coverages.forEach((coverage) => {
        coverageCounts.total += 1;
        coverageCounts[coverage.kind] = (coverageCounts[coverage.kind] || 0) + 1;
        const sourceCounts = coverageCounts[`${coverage.kind}Sources`];
        if (sourceCounts) {
            sourceCounts[coverage.sourceType] = (sourceCounts[coverage.sourceType] || 0) + 1;
        }
    });
    return coverageCounts;
}

function selectMapV3RenderedCoverages(coverages = []) {
    if (coverages.length <= COVERAGE_RING_RENDER_LIMIT) return coverages;
    const priorityByKind = { strike: 0, radar: 1, airDefense: 2 };
    return [...coverages]
        .sort((left, right) => (
            (priorityByKind[left.kind] ?? 9) - (priorityByKind[right.kind] ?? 9)
            || left.sortIndex - right.sortIndex
            || left.id.localeCompare(right.id)
            || left.kind.localeCompare(right.kind)
        ))
        .slice(0, COVERAGE_RING_RENDER_LIMIT)
        .sort((left, right) => (
            left.id.localeCompare(right.id)
            || left.kind.localeCompare(right.kind)
            || left.sourceType.localeCompare(right.sourceType)
        ));
}

function writeCoverageRingSegments(positions, colors, cursor, center, radius, colorValue, z = 0.04) {
    const primaryColor = new THREE.Color(colorValue);
    const gapColor = new THREE.Color(blendColor(colorValue, '#06111e', 0.85));
    for (let index = 0; index < COVERAGE_RING_SEGMENTS; index += 1) {
        const fromAngle = (index / COVERAGE_RING_SEGMENTS) * Math.PI * 2;
        const toAngle = ((index + 1) / COVERAGE_RING_SEGMENTS) * Math.PI * 2;
        const segColor = index % 2 === 0 ? primaryColor : gapColor;
        positions[cursor] = center.x + Math.cos(fromAngle) * radius;
        positions[cursor + 1] = center.y + Math.sin(fromAngle) * radius;
        positions[cursor + 2] = z;
        segColor.toArray(colors, cursor);
        positions[cursor + 3] = center.x + Math.cos(toAngle) * radius;
        positions[cursor + 4] = center.y + Math.sin(toAngle) * radius;
        positions[cursor + 5] = z;
        segColor.toArray(colors, cursor + 3);
        cursor += 6;
    }
    return cursor;
}

export function buildMapV3CoverageRingBuffers(data = {}, mapMode = 'POLITICAL', options = {}) {
    const byId = data?.totalWarSandbox?.entities?.byId || {};
    const entities = options?.coverageEntityIds instanceof Set
        ? [...options.coverageEntityIds].map((id) => byId[id]).filter(Boolean)
        : Object.values(byId);

    const coverages = entities
        .filter((entity) => entity?.id && entity.state !== 'dead' && entity.state !== 'disabled')
        .flatMap((entity, index) => {
            const entityCoverages = resolveStrategicEntityCoverage(entity);
            if (entityCoverages.length === 0) return null;
            const territory = data?.territories?.[entity.territoryId];
            const position = mapPositionFromLonLat(territory?.longitude, territory?.latitude);
            if (!position) return null;
            return entityCoverages.map((coverage) => ({
                ...coverage,
                id: entity.id,
                position,
                sourceType: entity.type || 'unknown',
                sortIndex: index,
            }));
        })
        .filter(Boolean)
        .sort((left, right) => (
            left.id.localeCompare(right.id)
            || left.kind.localeCompare(right.kind)
            || left.sourceType.localeCompare(right.sourceType)
        ));

    const coverageCounts = countMapV3Coverages(coverages);
    const renderedCoverages = selectMapV3RenderedCoverages(coverages);
    const renderedCoverageCounts = countMapV3Coverages(renderedCoverages);
    const segmentCount = renderedCoverages.length * COVERAGE_RING_SEGMENTS;
    const positions = new Float32Array(segmentCount * 2 * 3);
    const colors = new Float32Array(segmentCount * 2 * 3);

    let cursor = 0;
    renderedCoverages.forEach((coverage) => {
        cursor = writeCoverageRingSegments(
            positions,
            colors,
            cursor,
            coverage.position,
            coverage.radius,
            resolveCoverageRingColor(coverage.kind, mapMode),
            coverage.kind === 'strike' ? 0.046 : 0.04,
        );
    });

    return {
        colors,
        coverageCounts,
        renderedCoverageCounts,
        positions,
        renderedRingCount: renderedCoverages.length,
        ringCount: coverageCounts.total,
        segmentCount,
    };
}

export function buildMapV3CoverageSignature(data = {}, mapMode = 'POLITICAL', options = {}) {
    if (Number.isFinite(options?.coverageVersion)) {
        return `ver:${options.coverageVersion}:${mapMode}`;
    }
    const byId = data?.totalWarSandbox?.entities?.byId || {};
    const entities = options?.coverageEntityIds instanceof Set
        ? [...options.coverageEntityIds].map((id) => byId[id]).filter(Boolean)
        : Object.values(byId);
    return entities
        .filter((entity) => entity?.id && resolveStrategicEntityCoverage(entity).length > 0)
        .sort((left, right) => left.id.localeCompare(right.id))
        .map((entity) => {
            const territory = data?.territories?.[entity.territoryId] || {};
            return [
                entity.id,
                entity.type,
                entity.category,
                entity.factionId,
                entity.territoryId,
                entity.state,
                entity.hp,
                entity.maxHp,
                territory.longitude ?? '',
                territory.latitude ?? '',
                mapMode,
            ].join(':');
        })
        .join('|');
}

function projectDescriptorPathToPlane(pathPositions) {
    if (!pathPositions?.length) return [];
    const points = [];
    for (let index = 0; index <= pathPositions.length - 3; index += 3) {
        const point = projectDescriptorVectorToPlane([
            pathPositions[index],
            pathPositions[index + 1],
            pathPositions[index + 2],
        ]);
        if (point) points.push(point);
    }
    return points;
}

function writeColoredSegment(positions, colors, cursor, from, to, colorValue, z = 0.052) {
    const color = new THREE.Color(colorValue);
    positions[cursor] = from.x;
    positions[cursor + 1] = from.y;
    positions[cursor + 2] = z;
    color.toArray(colors, cursor);
    positions[cursor + 3] = to.x;
    positions[cursor + 4] = to.y;
    positions[cursor + 5] = z;
    color.toArray(colors, cursor + 3);
}

function resolveMissionRouteColor(mission, mapMode = 'POLITICAL') {
    if (mapMode === 'CYBER') return '#38bdf8';
    return MISSION_ROUTE_COLORS[mission.type] || '#38bdf8';
}

function resolveCombatEffectColor(event, mapMode = 'POLITICAL') {
    if (mapMode === 'CYBER' && event.type !== 'strategic_impact') return '#38bdf8';
    return COMBAT_EFFECT_COLORS[event.type] || '#e2e8f0';
}

function shouldDrawCombatEffectLine(event) {
    return [
        'hit',
        'miss',
        'missile_intercepted',
        'missile_launched',
        'out_of_range',
        'shot_fired',
        'strategic_impact',
    ].includes(event.type);
}

function interpolatePoint(from, to, progress) {
    return {
        x: from.x + (to.x - from.x) * progress,
        y: from.y + (to.y - from.y) * progress,
        z: 0,
    };
}

function addArcLift(point, lift) {
    return { x: point.x, y: point.y + lift, z: point.z || 0 };
}

function buildStrategicArcPoints(from, to, pointCount) {
    const points = [];
    const dist = Math.hypot(to.x - from.x, to.y - from.y);
    const liftAmplitude = clamp(0.08 + dist * 0.12, 0.10, 0.24);
    for (let index = 0; index < pointCount; index += 1) {
        const progress = pointCount <= 1 ? 1 : index / (pointCount - 1);
        const point = interpolatePoint(from, to, progress);
        points.push(addArcLift(point, Math.sin(progress * Math.PI) * liftAmplitude));
    }
    return points;
}

export function buildMapV3MissionRouteBuffers(data = {}, mapMode = 'POLITICAL', descriptors = null, options = {}) {
    if (descriptors && (
        Array.isArray(descriptors.marchTrailDescriptors)
        || Array.isArray(descriptors.missionDescriptors)
    )) {
        return buildMapV3MissionRouteBuffersFromDescriptors(descriptors, mapMode, options);
    }

    const arcPointCount = Number(options?.missileArcPoints) || 5;
    const missions = Object.values(data?.totalWarSandbox?.missions?.byId || {})
        .filter((mission) => mission?.id && ACTIVE_MISSION_STATUSES.has(mission.status))
        .sort((left, right) => left.id.localeCompare(right.id));
    const routeSegments = [];
    let missileArcCount = 0;

    missions.forEach((mission) => {
        const sourceTerritory = data?.territories?.[mission.sourceTerritoryIds?.[0]];
        const targetTerritory = data?.territories?.[mission.targetTerritoryId];
        const source = mapPositionFromLonLat(sourceTerritory?.longitude, sourceTerritory?.latitude);
        const target = mapPositionFromLonLat(targetTerritory?.longitude, targetTerritory?.latitude);
        if (!source || !target) return;

        const color = resolveMissionRouteColor(mission, mapMode);
        if (STRATEGIC_MISSION_TYPES.has(mission.type)) {
            const arcPoints = buildStrategicArcPoints(source, target, arcPointCount);
            for (let index = 0; index < arcPoints.length - 1; index += 1) {
                routeSegments.push({ color, from: arcPoints[index], to: arcPoints[index + 1] });
            }
            missileArcCount += 1;
            return;
        }

        const progress = clamp(Number(mission.progress ?? 0), 0, 1);
        const current = interpolatePoint(source, target, progress);
        routeSegments.push({ color, from: source, to: current });
        routeSegments.push({
            color: blendColor(color, '#162536', 0.46),
            from: current,
            to: target,
        });
    });

    const positions = new Float32Array(routeSegments.length * 6);
    const colors = new Float32Array(routeSegments.length * 6);
    routeSegments.forEach((segment, index) => {
        writeColoredSegment(positions, colors, index * 6, segment.from, segment.to, segment.color, 0.052);
    });

    return {
        colors,
        missileArcCount,
        positions,
        routeCount: missions.length,
        segmentCount: routeSegments.length,
    };
}

export function buildMapV3MissionRouteBuffersFromDescriptors(descriptors = {}, mapMode = 'POLITICAL', options = {}) {
    const arcPointCount = Number(options?.missileArcPoints) || 5;
    const routeSegments = [];
    let missileArcCount = 0;
    const marchTrailDescriptors = Array.isArray(descriptors)
        ? descriptors
        : (descriptors?.marchTrailDescriptors || []);
    const missionDescriptors = Array.isArray(descriptors?.missionDescriptors)
        ? descriptors.missionDescriptors
        : [];
    const validTrails = marchTrailDescriptors
        .filter((descriptor) => descriptor?.id && descriptor.pathPositions?.length >= 6)
        .sort((left, right) => left.id.localeCompare(right.id));

    validTrails.forEach((descriptor) => {
        const points = projectDescriptorPathToPlane(descriptor.pathPositions);
        if (points.length < 2) return;
        const color = mapMode === 'CYBER' ? '#38bdf8' : (descriptor.color || '#38bdf8');
        const isMissileArc = STRATEGIC_MISSION_TYPES.has(descriptor.missionType);
        if (isMissileArc) missileArcCount += 1;
        for (let index = 0; index < points.length - 1; index += 1) {
            routeSegments.push({
                color: index === 0 ? color : blendColor(color, '#162536', isMissileArc ? 0.12 : 0.46),
                from: points[index],
                to: points[index + 1],
            });
        }
    });

    missionDescriptors
        .filter((descriptor) => STRATEGIC_MISSION_TYPES.has(descriptor?.type))
        .filter((descriptor) => descriptor?.targetPosition && descriptor.sourcePositions?.length > 0)
        .sort((left, right) => left.id.localeCompare(right.id))
        .forEach((descriptor) => {
            const source = projectDescriptorVectorToPlane(descriptor.sourcePositions[0]);
            const target = projectDescriptorVectorToPlane(descriptor.targetPosition);
            if (!source || !target) return;
            const color = mapMode === 'CYBER' ? '#38bdf8' : (descriptor.color || MISSION_ROUTE_COLORS.STRATEGIC_STRIKE);
            const arcPoints = buildStrategicArcPoints(source, target, arcPointCount);
            for (let index = 0; index < arcPoints.length - 1; index += 1) {
                routeSegments.push({
                    color: index === 0 ? color : blendColor(color, '#162536', 0.12),
                    from: arcPoints[index],
                    to: arcPoints[index + 1],
                });
            }
            missileArcCount += 1;
        });

    const positions = new Float32Array(routeSegments.length * 6);
    const colors = new Float32Array(routeSegments.length * 6);
    routeSegments.forEach((segment, index) => {
        writeColoredSegment(positions, colors, index * 6, segment.from, segment.to, segment.color, 0.052);
    });

    return {
        colors,
        missileArcCount,
        positions,
        routeCount: validTrails.length + missileArcCount,
        segmentCount: routeSegments.length,
    };
}

export function buildMapV3CombatEffectBuffers(data = {}, mapMode = 'POLITICAL', descriptors = null) {
    if (Array.isArray(descriptors?.combatEffectDescriptors) && descriptors.combatEffectDescriptors.length > 0) {
        return buildMapV3CombatEffectBuffersFromDescriptors(descriptors.combatEffectDescriptors, mapMode);
    }

    const events = Object.values(data?.totalWarSandbox?.combatEvents?.recent || [])
        .filter((event) => event?.id && event.type)
        .slice(-COMBAT_EFFECT_LIMIT)
        .sort((left, right) => String(left.id).localeCompare(String(right.id)));
    const lineSegments = [];
    const pointEntries = [];
    const effectTypeCounts = {};

    events.forEach((event) => {
        effectTypeCounts[event.type] = (effectTypeCounts[event.type] || 0) + 1;
        const targetTerritory = data?.territories?.[event.territoryId];
        const target = mapPositionFromLonLat(targetTerritory?.longitude, targetTerritory?.latitude);
        if (!target) return;
        const sourceTerritory = data?.territories?.[event.sourceTerritoryId || event.fromTerritoryId];
        const source = mapPositionFromLonLat(sourceTerritory?.longitude, sourceTerritory?.latitude);
        const color = resolveCombatEffectColor(event, mapMode);
        if (source && shouldDrawCombatEffectLine(event)) {
            lineSegments.push({
                color,
                from: source,
                to: MISSILE_EFFECT_KINDS.has(event.type) ? addArcLift(target, 0.08) : target,
            });
        }
        pointEntries.push({ color, point: target });
    });

    const linePositions = new Float32Array(lineSegments.length * 6);
    const lineColors = new Float32Array(lineSegments.length * 6);
    lineSegments.forEach((segment, index) => {
        writeColoredSegment(linePositions, lineColors, index * 6, segment.from, segment.to, segment.color, 0.072);
    });

    const pointPositions = new Float32Array(pointEntries.length * 3);
    const pointColors = new Float32Array(pointEntries.length * 3);
    const color = new THREE.Color();
    pointEntries.forEach((entry, index) => {
        pointPositions[index * 3] = entry.point.x;
        pointPositions[index * 3 + 1] = entry.point.y;
        pointPositions[index * 3 + 2] = 0.082;
        color.set(entry.color);
        color.toArray(pointColors, index * 3);
    });

    return {
        lineColors,
        lineCount: lineSegments.length,
        linePositions,
        effectTypeCounts,
        pointColors,
        pointCount: pointEntries.length,
        pointPositions,
    };
}

export function buildMapV3CombatEffectBuffersFromDescriptors(combatEffectDescriptors = [], mapMode = 'POLITICAL') {
    const lineSegments = [];
    const pointEntries = [];
    const effectTypeCounts = {};
    const validEffects = combatEffectDescriptors
        .filter((descriptor) => descriptor?.id)
        .slice(-COMBAT_EFFECT_LIMIT)
        .sort((left, right) => left.id.localeCompare(right.id));

    validEffects.forEach((descriptor) => {
        const effectType = descriptor.effectKind || descriptor.combatEventType || 'unknown';
        effectTypeCounts[effectType] = (effectTypeCounts[effectType] || 0) + 1;
        const color = mapMode === 'CYBER' && descriptor.effectKind !== 'strategic_impact'
            ? '#38bdf8'
            : (descriptor.color || '#e2e8f0');
        const pathPoints = projectDescriptorPathToPlane(descriptor.pathPositions);
        if (pathPoints.length >= 2 && descriptor.pathStyle !== 'none') {
            for (let index = 0; index < pathPoints.length - 1; index += 1) {
                lineSegments.push({ color, from: pathPoints[index], to: pathPoints[index + 1] });
            }
        }
        const targetPoint = projectDescriptorVectorToPlane(descriptor.targetPosition);
        if (targetPoint) pointEntries.push({ color, point: targetPoint });
    });

    const linePositions = new Float32Array(lineSegments.length * 6);
    const lineColors = new Float32Array(lineSegments.length * 6);
    lineSegments.forEach((segment, index) => {
        writeColoredSegment(linePositions, lineColors, index * 6, segment.from, segment.to, segment.color, 0.072);
    });

    const pointPositions = new Float32Array(pointEntries.length * 3);
    const pointColors = new Float32Array(pointEntries.length * 3);
    const color = new THREE.Color();
    pointEntries.forEach((entry, index) => {
        pointPositions[index * 3] = entry.point.x;
        pointPositions[index * 3 + 1] = entry.point.y;
        pointPositions[index * 3 + 2] = 0.082;
        color.set(entry.color);
        color.toArray(pointColors, index * 3);
    });

    return {
        lineColors,
        lineCount: lineSegments.length,
        linePositions,
        effectTypeCounts,
        pointColors,
        pointCount: pointEntries.length,
        pointPositions,
    };
}

function hashFloat32Array(values) {
    if (!values?.length) return '';
    let hash = 0;
    const stride = Math.max(1, Math.floor(values.length / 24));
    for (let index = 0; index < values.length; index += stride) {
        hash = ((hash << 5) - hash + Math.round(Number(values[index]) * 10000)) | 0;
    }
    return `${values.length}:${hash}`;
}

export function buildMapV3MissionRouteSignature(data = {}, mapMode = 'POLITICAL', descriptors = null) {
    if (Array.isArray(descriptors?.marchTrailDescriptors)) {
        const trailSignature = descriptors.marchTrailDescriptors.map((descriptor) => [
            descriptor.id,
            descriptor.missionId,
            descriptor.missionType,
            descriptor.progress ?? 0,
            descriptor.status || '',
            descriptor.pathPositions?.length || 0,
            hashFloat32Array(descriptor.pathPositions),
            mapMode,
        ].join(':')).join('|');
        const strategicSignature = (descriptors.missionDescriptors || [])
            .filter((descriptor) => STRATEGIC_MISSION_TYPES.has(descriptor?.type))
            .map((descriptor) => [
                descriptor.id,
                descriptor.type,
                descriptor.status || '',
                descriptor.progress ?? 0,
                descriptor.sourcePositions?.map((position) => position?.join?.(',') || '').join(';') || '',
                descriptor.targetPosition?.join?.(',') || '',
                mapMode,
            ].join(':'))
            .join('|');
        return `${trailSignature}::${strategicSignature}`;
    }

    return Object.values(data?.totalWarSandbox?.missions?.byId || {}).sort((left, right) => left.id.localeCompare(right.id)).map((mission) => [
        mission.id,
        mission.type,
        mission.status,
        mission.progress ?? 0,
        mission.sourceTerritoryIds?.join(',') || '',
        mission.targetTerritoryId || '',
        mission.assignedEntityIds?.join(',') || '',
        mapMode,
    ].join(':')).join('|');
}

export function buildMapV3CombatEffectSignature(data = {}, mapMode = 'POLITICAL', descriptors = null) {
    if (Array.isArray(descriptors?.combatEffectDescriptors)) {
        return descriptors.combatEffectDescriptors.map((descriptor) => [
            descriptor.id,
            descriptor.combatEventType || '',
            descriptor.effectKind || '',
            descriptor.pathStyle || '',
            descriptor.color || '',
            descriptor.targetEntityId || '',
            descriptor.territoryId || '',
            descriptor.occurredAtMs || '',
            descriptor.pathPositions?.length || 0,
            hashFloat32Array(descriptor.pathPositions),
            descriptor.targetPosition?.join?.(',') || '',
            mapMode,
        ].join(':')).join('|');
    }

    return Object.values(data?.totalWarSandbox?.combatEvents?.recent || {}).slice(-COMBAT_EFFECT_LIMIT).map((event) => [
        event.id,
        event.type,
        event.territoryId,
        event.sourceTerritoryId || '',
        event.fromTerritoryId || '',
        event.createdAtMs || '',
        event.damage || '',
        mapMode,
    ].join(':')).join('|');
}

export function buildTotalWarDescriptorSignature(data = {}, mapMode = 'POLITICAL') {
    const sandbox = data?.totalWarSandbox || {};
    const missionSignature = Object.values(sandbox.missions?.byId || {}).sort((left, right) => left.id.localeCompare(right.id)).map((mission) => [
        mission.id,
        mission.type,
        mission.status,
        mission.progress ?? 0,
        mission.sourceTerritoryIds?.join(',') || '',
        mission.targetTerritoryId || '',
        mission.assignedEntityIds?.join(',') || '',
    ].join(':')).join('|');
    const eventSignature = Object.values(sandbox.combatEvents?.recent || {}).slice(-COMBAT_EFFECT_LIMIT).map((event) => [
        event.id,
        event.type,
        event.territoryId || '',
        event.targetEntityId || '',
        event.sourceEntityIds?.join(',') || '',
        event.occurredAtMs || event.createdAtMs || '',
    ].join(':')).join('|');
    const entityRevision = Number(sandbox.render?.entityRevision);
    const entitySignature = Number.isFinite(entityRevision)
        ? `rev:${entityRevision}`
        : hashEntityRenderState(sandbox.entities?.byId);
    const civilianJobSignature = Object.values(sandbox.civilianJobs?.byId || {})
        .filter((job) => job?.id && job.status === 'running')
        .sort((left, right) => String(left.id).localeCompare(String(right.id)))
        .map((job) => [
            job.id,
            job.type || '',
            job.status || '',
            job.factionId || '',
            job.territoryId || '',
            job.settlementId || '',
            (job.assignedAgentIds || []).join(','),
            job.startedAtMs ?? '',
            job.createdAtMs ?? '',
        ].join(':'))
        .join('|');
    const supplyLogisticsSignature = Object.values(sandbox.supplyLogistics?.recent || {})
        .slice(0, 24)
        .map((event) => [
            event.id,
            event.type,
            event.truckId || '',
            event.settlementId || '',
            event.territoryId || '',
            event.factionId || '',
            event.ammunitionAmount ?? '',
            event.occurredAtMs ?? '',
        ].join(':'))
        .join('|');

    return `${mapMode}::${missionSignature}::${eventSignature}::${entitySignature}::civilianJobs:${civilianJobSignature}::supplyLogistics:${supplyLogisticsSignature}`;
}
