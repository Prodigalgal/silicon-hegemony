import { Color } from 'three';
import { resolveMapViewColor } from '@silicon-hegemony/core/game/mapViewMetrics.js';
import {
    clampLatitude,
    ensureClosedRing,
    isCoordinate,
    lonLatToVector3,
    normalizeLongitude,
    unwrapLongitude,
} from './globeMath.js';

const DEFAULT_MAX_BOUNDARY_VERTICES = 900000;
const DEFAULT_BOUNDARY_RADIUS = 1.006;
const DEFAULT_CENTER_RADIUS = 1.018;
const DEFAULT_BOUNDARY_SEGMENT_KEY_PRECISION = 6;
const DEFAULT_HIGH_DETAIL_TOLERANCE_DEGREES = 0.0025;
const DEFAULT_MEDIUM_DETAIL_TOLERANCE_DEGREES = 0.018;
const DEFAULT_LOW_DETAIL_TOLERANCE_DEGREES = 0.07;
const DEFAULT_HIGH_DETAIL_MAX_SEGMENT_DEGREES = 0.35;
const DEFAULT_MEDIUM_DETAIL_MAX_SEGMENT_DEGREES = 0.55;
const DEFAULT_LOW_DETAIL_MAX_SEGMENT_DEGREES = 0.9;
const DEFAULT_TARGET_HIGH_DETAIL_VERTICES = 800000;
const DEFAULT_TARGET_MEDIUM_DETAIL_VERTICES = 260000;
const EPSILON = 1e-9;

export function buildGpuGlobeGeometry(territoryCatalog, options = {}) {
    const featuresById = territoryCatalog?.featuresById || {};
    const definitionsById = territoryCatalog?.definitionsById || {};
    const targetMaxBoundaryVertices = options.targetMaxBoundaryVertices || DEFAULT_MAX_BOUNDARY_VERTICES;
    const boundaryRadius = options.boundaryRadius || DEFAULT_BOUNDARY_RADIUS;
    const centerRadius = options.centerRadius || DEFAULT_CENTER_RADIUS;
    const dedupeSharedBoundarySegments = options.dedupeSharedBoundarySegments !== false;
    const boundarySegmentKeyPrecision = options.boundarySegmentKeyPrecision ?? DEFAULT_BOUNDARY_SEGMENT_KEY_PRECISION;
    const boundarySimplifyToleranceDegrees = options.boundarySimplifyToleranceDegrees
        ?? resolveBoundarySimplifyToleranceDegrees(targetMaxBoundaryVertices);
    const maxBoundarySegmentDegrees = options.maxBoundarySegmentDegrees
        ?? resolveMaxBoundarySegmentDegrees(targetMaxBoundaryVertices);
    const ringsByTerritory = [];
    let estimatedBoundaryVertices = 0;

    Object.entries(featuresById).forEach(([territoryId, feature]) => {
        const rings = extractOuterRings(feature);
        if (rings.length === 0) {
            return;
        }

        ringsByTerritory.push({ territoryId, rings });
        rings.forEach((ring) => {
            estimatedBoundaryVertices += Math.max(0, ring.length - 1) * 2;
        });
    });

    const boundaryLinework = dedupeSharedBoundarySegments
        ? buildUniqueBoundaryLineStrings(ringsByTerritory, boundarySegmentKeyPrecision)
        : buildRingBoundaryLineStrings(ringsByTerritory);
    const boundaryPositions = [];
    const centerPositions = [];
    const centerTerritoryIds = [];
    const boundaryBuildStats = {
        maxOutputSegmentDegrees: 0,
        outputSegmentCount: 0,
        simplifiedLineStringCount: 0,
        subdividedBoundarySegmentCount: 0,
    };

    boundaryLinework.lineStrings.forEach((lineString) => {
        const simplifiedLineString = simplifyBoundaryLineString(
            lineString.points,
            boundarySimplifyToleranceDegrees,
            lineString.closed,
        );

        if (simplifiedLineString.length < 2) {
            return;
        }

        boundaryBuildStats.simplifiedLineStringCount += 1;
        appendLineStringSegments(
            boundaryPositions,
            simplifiedLineString,
            boundaryRadius,
            maxBoundarySegmentDegrees,
            boundaryBuildStats,
        );
    });

    Object.entries(definitionsById).forEach(([territoryId, definition]) => {
        if (!Number.isFinite(definition.longitude) || !Number.isFinite(definition.latitude)) {
            return;
        }

        const vector = lonLatToVector3(definition.longitude, definition.latitude, centerRadius);
        centerPositions.push(vector.x, vector.y, vector.z);
        centerTerritoryIds.push(territoryId);
    });

    return {
        boundaryPositions: new Float32Array(boundaryPositions),
        centerPositions: new Float32Array(centerPositions),
        centerTerritoryIds,
        meta: {
            boundaryStrategy: dedupeSharedBoundarySegments ? 'unique-topology-linework' : 'ring-linework',
            boundarySimplifyToleranceDegrees,
            dedupeSharedBoundarySegments,
            duplicateBoundarySegmentCount: boundaryLinework.duplicateBoundarySegmentCount,
            estimatedBoundaryVertices,
            actualBoundaryVertices: boundaryPositions.length / 3,
            lineStringCount: boundaryLinework.lineStrings.length,
            maxBoundarySegmentDegrees,
            maxOutputSegmentDegrees: boundaryBuildStats.maxOutputSegmentDegrees,
            outputSegmentCount: boundaryBuildStats.outputSegmentCount,
            rawBoundarySegmentCount: boundaryLinework.rawBoundarySegmentCount,
            simplifiedLineStringCount: boundaryBuildStats.simplifiedLineStringCount,
            subdividedBoundarySegmentCount: boundaryBuildStats.subdividedBoundarySegmentCount,
            targetMaxBoundaryVertices,
            uniqueBoundarySegmentCount: boundaryLinework.uniqueBoundarySegmentCount,
        },
    };
}

export function buildCenterColorBuffer(centerTerritoryIds, territories, factions, mapMode, selectedTerritoryId) {
    const colors = new Float32Array(centerTerritoryIds.length * 3);
    writeCenterColorBuffer(colors, centerTerritoryIds, territories, factions, mapMode, selectedTerritoryId);
    return colors;
}

export function writeCenterColorBuffer(target, centerTerritoryIds, territories, factions, mapMode, selectedTerritoryId) {
    const color = new Color();

    centerTerritoryIds.forEach((territoryId, index) => {
        const territory = territories?.[territoryId];
        const owner = territory?.owner ? factions?.[territory.owner] : null;
        const isSelected = selectedTerritoryId === territoryId;
        color.setHex(resolveTerritoryColor(territory, owner, mapMode, isSelected));
        color.toArray(target, index * 3);
    });
}

function buildUniqueBoundaryLineStrings(ringsByTerritory, segmentKeyPrecision) {
    const nodesByKey = new Map();
    const adjacencyByKey = new Map();
    const edges = [];
    const seenSegmentKeys = new Set();
    let duplicateBoundarySegmentCount = 0;
    let rawBoundarySegmentCount = 0;

    ringsByTerritory.forEach(({ rings }) => {
        rings.forEach((ring) => {
            const normalizedRing = normalizeBoundaryLineString(ring);
            for (let index = 0; index < normalizedRing.length - 1; index += 1) {
                const start = normalizedRing[index];
                const end = normalizedRing[index + 1];
                if (isSameCoordinate(start, end)) {
                    continue;
                }

                rawBoundarySegmentCount += 1;
                const segmentKey = createBoundarySegmentKey(start, end, segmentKeyPrecision);
                if (seenSegmentKeys.has(segmentKey)) {
                    duplicateBoundarySegmentCount += 1;
                    continue;
                }
                seenSegmentKeys.add(segmentKey);

                const startKey = createBoundaryPointKey(start, segmentKeyPrecision);
                const endKey = createBoundaryPointKey(end, segmentKeyPrecision);
                ensureGraphNode(nodesByKey, adjacencyByKey, startKey, start);
                ensureGraphNode(nodesByKey, adjacencyByKey, endKey, end);

                const edgeIndex = edges.length;
                edges.push({ startKey, endKey });
                adjacencyByKey.get(startKey).push(edgeIndex);
                adjacencyByKey.get(endKey).push(edgeIndex);
            }
        });
    });

    return {
        duplicateBoundarySegmentCount,
        lineStrings: traceBoundaryLineStrings(nodesByKey, adjacencyByKey, edges),
        rawBoundarySegmentCount,
        uniqueBoundarySegmentCount: edges.length,
    };
}

function buildRingBoundaryLineStrings(ringsByTerritory) {
    const lineStrings = [];
    let rawBoundarySegmentCount = 0;

    ringsByTerritory.forEach(({ rings }) => {
        rings.forEach((ring) => {
            const normalizedRing = normalizeBoundaryLineString(ring);
            if (normalizedRing.length < 2) {
                return;
            }

            rawBoundarySegmentCount += Math.max(0, normalizedRing.length - 1);
            lineStrings.push({
                closed: isSameCoordinate(normalizedRing[0], normalizedRing[normalizedRing.length - 1]),
                points: normalizedRing,
            });
        });
    });

    return {
        duplicateBoundarySegmentCount: 0,
        lineStrings,
        rawBoundarySegmentCount,
        uniqueBoundarySegmentCount: rawBoundarySegmentCount,
    };
}

function ensureGraphNode(nodesByKey, adjacencyByKey, key, coordinate) {
    if (!nodesByKey.has(key)) {
        nodesByKey.set(key, coordinate);
        adjacencyByKey.set(key, []);
    }
}

function traceBoundaryLineStrings(nodesByKey, adjacencyByKey, edges) {
    const lineStrings = [];
    const visitedEdgeIndexes = new Set();

    edges.forEach((edge, edgeIndex) => {
        if (visitedEdgeIndexes.has(edgeIndex)) {
            return;
        }

        const startDegree = adjacencyByKey.get(edge.startKey)?.length || 0;
        const endDegree = adjacencyByKey.get(edge.endKey)?.length || 0;
        if (startDegree === 2 && endDegree === 2) {
            return;
        }

        lineStrings.push(traceBoundaryLineString(
            edgeIndex,
            edge.startKey,
            edge.endKey,
            nodesByKey,
            adjacencyByKey,
            edges,
            visitedEdgeIndexes,
        ));
    });

    edges.forEach((edge, edgeIndex) => {
        if (visitedEdgeIndexes.has(edgeIndex)) {
            return;
        }

        lineStrings.push(traceBoundaryLineString(
            edgeIndex,
            edge.startKey,
            edge.endKey,
            nodesByKey,
            adjacencyByKey,
            edges,
            visitedEdgeIndexes,
        ));
    });

    return lineStrings;
}

function traceBoundaryLineString(
    firstEdgeIndex,
    startKey,
    endKey,
    nodesByKey,
    adjacencyByKey,
    edges,
    visitedEdgeIndexes,
) {
    const pointKeys = [startKey, endKey];
    visitedEdgeIndexes.add(firstEdgeIndex);

    let previousKey = startKey;
    let currentKey = endKey;

    while (true) {
        const nextEdgeIndex = findNextBoundaryEdgeIndex(currentKey, previousKey, adjacencyByKey, edges, visitedEdgeIndexes);
        if (!Number.isInteger(nextEdgeIndex)) {
            break;
        }

        visitedEdgeIndexes.add(nextEdgeIndex);
        const nextEdge = edges[nextEdgeIndex];
        const nextKey = nextEdge.startKey === currentKey ? nextEdge.endKey : nextEdge.startKey;
        pointKeys.push(nextKey);

        if (nextKey === startKey) {
            break;
        }

        previousKey = currentKey;
        currentKey = nextKey;
    }

    return {
        closed: pointKeys.length > 2 && pointKeys[0] === pointKeys[pointKeys.length - 1],
        points: pointKeys.map((pointKey) => nodesByKey.get(pointKey)).filter(Boolean),
    };
}

function findNextBoundaryEdgeIndex(currentKey, previousKey, adjacencyByKey, edges, visitedEdgeIndexes) {
    const incidentEdgeIndexes = adjacencyByKey.get(currentKey) || [];
    if (incidentEdgeIndexes.length !== 2) {
        return null;
    }

    return incidentEdgeIndexes.find((edgeIndex) => {
        if (visitedEdgeIndexes.has(edgeIndex)) {
            return false;
        }

        const edge = edges[edgeIndex];
        const nextKey = edge.startKey === currentKey ? edge.endKey : edge.startKey;
        return nextKey !== previousKey;
    }) ?? null;
}

function appendLineStringSegments(target, lineString, radius, maxSegmentDegrees, stats) {
    const normalizedLineString = normalizeBoundaryLineString(lineString);
    for (let index = 0; index < normalizedLineString.length - 1; index += 1) {
        const start = normalizedLineString[index];
        const end = normalizedLineString[index + 1];
        if (isSameCoordinate(start, end)) {
            continue;
        }

        appendDensifiedSegment(target, start, end, radius, maxSegmentDegrees, stats);
    }
}

function appendDensifiedSegment(target, start, end, radius, maxSegmentDegrees, stats) {
    const segmentDegrees = getApproximateSegmentDegrees(start, end);
    const subdivisionCount = maxSegmentDegrees > 0
        ? Math.max(1, Math.ceil(segmentDegrees / maxSegmentDegrees))
        : 1;
    let previous = start;

    if (subdivisionCount > 1) {
        stats.subdividedBoundarySegmentCount += 1;
    }

    for (let step = 1; step <= subdivisionCount; step += 1) {
        const current = step === subdivisionCount
            ? end
            : interpolateCoordinate(start, end, step / subdivisionCount);
        appendSegment(target, previous, current, radius);

        const outputSegmentDegrees = getApproximateSegmentDegrees(previous, current);
        stats.maxOutputSegmentDegrees = Math.max(stats.maxOutputSegmentDegrees, outputSegmentDegrees);
        stats.outputSegmentCount += 1;
        previous = current;
    }
}

function appendSegment(target, start, end, radius) {
    if (!isCoordinate(start) || !isCoordinate(end)) {
        return;
    }

    const startVector = lonLatToVector3(start[0], start[1], radius);
    const endVector = lonLatToVector3(end[0], end[1], radius);
    target.push(startVector.x, startVector.y, startVector.z, endVector.x, endVector.y, endVector.z);
}

function simplifyBoundaryLineString(points, toleranceDegrees, closed) {
    const normalizedPoints = normalizeBoundaryLineString(points);
    if (normalizedPoints.length <= 2 || toleranceDegrees <= 0) {
        return normalizedPoints;
    }

    const unwrappedPoints = unwrapLineStringCoordinates(normalizedPoints);
    const simplifiedPoints = closed
        ? simplifyClosedLineString(unwrappedPoints, toleranceDegrees)
        : simplifyOpenLineString(unwrappedPoints, toleranceDegrees);

    return normalizeBoundaryLineString(simplifiedPoints);
}

function simplifyOpenLineString(points, toleranceDegrees) {
    if (points.length <= 2) {
        return points;
    }

    return ramerDouglasPeucker(points, toleranceDegrees);
}

function simplifyClosedLineString(points, toleranceDegrees) {
    const openRing = removeClosingCoordinate(points);
    if (openRing.length <= 3) {
        return ensureClosedRing(openRing);
    }

    const splitIndex = Math.floor(openRing.length / 2);
    const firstHalf = ramerDouglasPeucker(openRing.slice(0, splitIndex + 1), toleranceDegrees);
    const secondHalf = ramerDouglasPeucker([...openRing.slice(splitIndex), openRing[0]], toleranceDegrees);
    const simplifiedOpenRing = [
        ...firstHalf.slice(0, -1),
        ...secondHalf.slice(0, -1),
    ];

    if (simplifiedOpenRing.length < 3) {
        return ensureClosedRing(openRing);
    }

    return ensureClosedRing(simplifiedOpenRing);
}

function ramerDouglasPeucker(points, toleranceDegrees) {
    if (points.length <= 2) {
        return points;
    }

    let maxDistance = -Infinity;
    let maxDistanceIndex = -1;
    const start = points[0];
    const end = points[points.length - 1];

    for (let index = 1; index < points.length - 1; index += 1) {
        const distance = getSquaredDistanceToSegment(points[index], start, end);
        if (distance > maxDistance) {
            maxDistance = distance;
            maxDistanceIndex = index;
        }
    }

    if (Math.sqrt(maxDistance) <= toleranceDegrees || maxDistanceIndex < 0) {
        return [start, end];
    }

    const firstHalf = ramerDouglasPeucker(points.slice(0, maxDistanceIndex + 1), toleranceDegrees);
    const secondHalf = ramerDouglasPeucker(points.slice(maxDistanceIndex), toleranceDegrees);

    return [...firstHalf.slice(0, -1), ...secondHalf];
}

function getSquaredDistanceToSegment(point, start, end) {
    const segmentX = end[0] - start[0];
    const segmentY = end[1] - start[1];
    const segmentLengthSquared = segmentX ** 2 + segmentY ** 2;

    if (segmentLengthSquared <= EPSILON) {
        return (point[0] - start[0]) ** 2 + (point[1] - start[1]) ** 2;
    }

    const projection = Math.max(0, Math.min(1, (
        ((point[0] - start[0]) * segmentX) + ((point[1] - start[1]) * segmentY)
    ) / segmentLengthSquared));
    const closestX = start[0] + segmentX * projection;
    const closestY = start[1] + segmentY * projection;

    return (point[0] - closestX) ** 2 + (point[1] - closestY) ** 2;
}

function normalizeBoundaryLineString(points = []) {
    return points
        .filter(isCoordinate)
        .map((point) => [normalizeLongitude(point[0]), clampLatitude(point[1])])
        .filter((point, index, normalizedPoints) => index === 0 || !isSameCoordinate(point, normalizedPoints[index - 1]));
}

function unwrapLineStringCoordinates(points = []) {
    if (points.length === 0) {
        return [];
    }

    const unwrapped = [];
    let previousLongitude = normalizeLongitude(points[0][0]);

    points.forEach((point, index) => {
        const normalizedLongitude = normalizeLongitude(point[0]);
        const longitude = index === 0
            ? normalizedLongitude
            : unwrapLongitude(previousLongitude, normalizedLongitude);

        previousLongitude = longitude;
        unwrapped.push([longitude, clampLatitude(point[1])]);
    });

    return unwrapped;
}

function interpolateCoordinate(start, end, amount) {
    const startLongitude = normalizeLongitude(start[0]);
    const endLongitude = unwrapLongitude(startLongitude, normalizeLongitude(end[0]));
    const longitude = startLongitude + (endLongitude - startLongitude) * amount;
    const latitude = start[1] + (end[1] - start[1]) * amount;

    return [normalizeLongitude(longitude), clampLatitude(latitude)];
}

function getApproximateSegmentDegrees(start, end) {
    const startLongitude = normalizeLongitude(start[0]);
    const endLongitude = unwrapLongitude(startLongitude, normalizeLongitude(end[0]));
    const latitudeScale = Math.cos((((start[1] + end[1]) / 2) * Math.PI) / 180);
    const deltaLongitude = (endLongitude - startLongitude) * Math.max(0.1, Math.abs(latitudeScale));
    const deltaLatitude = end[1] - start[1];

    return Math.hypot(deltaLongitude, deltaLatitude);
}

function resolveBoundarySimplifyToleranceDegrees(targetMaxBoundaryVertices) {
    if (targetMaxBoundaryVertices >= DEFAULT_TARGET_HIGH_DETAIL_VERTICES) {
        return DEFAULT_HIGH_DETAIL_TOLERANCE_DEGREES;
    }

    if (targetMaxBoundaryVertices >= DEFAULT_TARGET_MEDIUM_DETAIL_VERTICES) {
        return DEFAULT_MEDIUM_DETAIL_TOLERANCE_DEGREES;
    }

    return DEFAULT_LOW_DETAIL_TOLERANCE_DEGREES;
}

function resolveMaxBoundarySegmentDegrees(targetMaxBoundaryVertices) {
    if (targetMaxBoundaryVertices >= DEFAULT_TARGET_HIGH_DETAIL_VERTICES) {
        return DEFAULT_HIGH_DETAIL_MAX_SEGMENT_DEGREES;
    }

    if (targetMaxBoundaryVertices >= DEFAULT_TARGET_MEDIUM_DETAIL_VERTICES) {
        return DEFAULT_MEDIUM_DETAIL_MAX_SEGMENT_DEGREES;
    }

    return DEFAULT_LOW_DETAIL_MAX_SEGMENT_DEGREES;
}

function removeClosingCoordinate(points) {
    if (points.length < 2) {
        return points;
    }

    const first = points[0];
    const last = points[points.length - 1];
    return isSameCoordinate(first, last) ? points.slice(0, -1) : points;
}

function isSameCoordinate(left, right) {
    return Math.abs(normalizeLongitude(left?.[0] ?? 0) - normalizeLongitude(right?.[0] ?? 0)) <= EPSILON
        && Math.abs((left?.[1] ?? 0) - (right?.[1] ?? 0)) <= EPSILON;
}

function extractOuterRings(feature) {
    const geometry = feature?.geometry || {};

    if (geometry.type === 'Polygon') {
        return geometry.coordinates?.[0] ? [ensureClosedRing(geometry.coordinates[0])] : [];
    }

    if (geometry.type === 'MultiPolygon') {
        return (geometry.coordinates || [])
            .map((polygon) => polygon?.[0] ? ensureClosedRing(polygon[0]) : [])
            .filter((ring) => ring.length > 0);
    }

    return [];
}

export function resolveTerritoryColor(territory, owner, mapMode, isSelected) {
    const factions = owner ? { [owner.id || territory?.owner || 'owner']: owner } : {};
    return resolveMapViewColor(territory, factions, mapMode, isSelected);
}

function createBoundarySegmentKey(start, end, precision) {
    const startKey = createBoundaryPointKey(start, precision);
    const endKey = createBoundaryPointKey(end, precision);
    return startKey < endKey ? `${startKey}|${endKey}` : `${endKey}|${startKey}`;
}

function createBoundaryPointKey(point, precision) {
    return `${Number(point[0]).toFixed(precision)},${Number(point[1]).toFixed(precision)}`;
}
