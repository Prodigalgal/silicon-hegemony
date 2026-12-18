import earcut from 'earcut';
import { Color } from 'three';
import {
    clampLatitude,
    ensureClosedRing,
    isCoordinate,
    lonLatToVector3,
    normalizeLongitude,
    unwrapRingCoordinates,
} from './globeMath.js';
import { resolveTerritoryColor } from './globeGeometry.js';

const DEFAULT_FILL_RADIUS = 1.0035;
const DEFAULT_MAX_TRIANGLE_EDGE_DEGREES = 9;
const DEFAULT_MAX_SUBDIVISION_DEPTH = 5;
const EPSILON = 1e-9;

export function buildStableGlobeFillGeometry(territoryCatalog, options = {}) {
    const fillRadius = options.fillRadius || DEFAULT_FILL_RADIUS;
    const maxTriangleEdgeDegrees = options.maxTriangleEdgeDegrees || DEFAULT_MAX_TRIANGLE_EDGE_DEGREES;
    const maxSubdivisionDepth = options.maxSubdivisionDepth ?? DEFAULT_MAX_SUBDIVISION_DEPTH;
    const featuresById = territoryCatalog?.featuresById || {};
    const positions = [];
    const territoryIdsByTriangle = [];
    const meta = {
        polygonCount: 0,
        skippedPolygonCount: 0,
        sourceTriangleCount: 0,
        outputTriangleCount: 0,
        maxTriangleEdgeDegrees,
        maxSubdivisionDepth,
    };

    Object.entries(featuresById).forEach(([territoryId, feature]) => {
        const polygons = buildTriangulatedFillPolygons(feature);
        polygons.forEach((polygon) => {
            meta.polygonCount += 1;
            meta.sourceTriangleCount += polygon.triangleIndexes.length / 3;

            if (polygon.triangleIndexes.length === 0) {
                meta.skippedPolygonCount += 1;
                return;
            }

            appendTriangulatedPolygon({
                fillRadius,
                maxSubdivisionDepth,
                maxTriangleEdgeDegrees,
                positions,
                polygon,
                territoryId,
                territoryIdsByTriangle,
            });
        });
    });

    meta.outputTriangleCount = territoryIdsByTriangle.length;

    return {
        meta,
        positions: new Float32Array(positions),
        territoryIdsByTriangle,
    };
}

export function buildTriangulatedFillPolygons(feature) {
    return extractFeaturePolygons(feature)
        .map(buildTriangulatedFillPolygon)
        .filter(Boolean);
}

export function buildStableFillColorBuffer(territoryIdsByTriangle, territories, factions, mapMode, selectedTerritoryId) {
    const colors = new Float32Array(territoryIdsByTriangle.length * 9);
    writeFillColorBuffer(colors, territoryIdsByTriangle, territories, factions, mapMode, selectedTerritoryId);
    return colors;
}

export function writeFillColorBuffer(target, territoryIdsByTriangle, territories, factions, mapMode, selectedTerritoryId) {
    const color = new Color();
    const colorsByTerritoryId = new Map();

    for (let triangleIndex = 0; triangleIndex < territoryIdsByTriangle.length; triangleIndex += 1) {
        const territoryId = territoryIdsByTriangle[triangleIndex];
        let territoryColor = colorsByTerritoryId.get(territoryId);
        if (!territoryColor) {
            const territory = territories?.[territoryId];
            const owner = territory?.owner ? factions?.[territory.owner] : null;
            const isSelected = selectedTerritoryId === territoryId;
            color.setHex(resolveTerritoryColor(territory, owner, mapMode, isSelected));
            territoryColor = [color.r, color.g, color.b];
            colorsByTerritoryId.set(territoryId, territoryColor);
        }

        const offset = triangleIndex * 9;
        target[offset] = territoryColor[0];
        target[offset + 1] = territoryColor[1];
        target[offset + 2] = territoryColor[2];
        target[offset + 3] = territoryColor[0];
        target[offset + 4] = territoryColor[1];
        target[offset + 5] = territoryColor[2];
        target[offset + 6] = territoryColor[0];
        target[offset + 7] = territoryColor[1];
        target[offset + 8] = territoryColor[2];
    }
}

function buildTriangulatedFillPolygon(rawPolygon) {
    const rings = (rawPolygon || [])
        .map(normalizeRingForTriangulation)
        .filter((ring) => ring.length >= 3);

    if (rings.length === 0) {
        return null;
    }

    const vertices = [];
    const holes = [];

    rings.forEach((ring, ringIndex) => {
        if (ringIndex > 0) {
            holes.push(vertices.length / 2);
        }

        ring.forEach(([longitude, latitude]) => {
            vertices.push(longitude, latitude);
        });
    });

    if (vertices.length < 6) {
        return null;
    }

    const triangleIndexes = earcut(vertices, holes, 2);

    return {
        holes,
        rings,
        triangleIndexes,
        vertices,
    };
}

function normalizeRingForTriangulation(rawRing) {
    const ring = ensureClosedRing(rawRing)
        .filter(isCoordinate)
        .map(([longitude, latitude]) => [normalizeLongitude(longitude), clampLatitude(latitude)]);
    const unwrappedRing = removeConsecutiveDuplicateCoordinates(unwrapRingCoordinates(ring));
    const openRing = removeClosingCoordinate(unwrappedRing);

    return openRing.length >= 3 ? openRing : [];
}

function appendTriangulatedPolygon({
    fillRadius,
    maxSubdivisionDepth,
    maxTriangleEdgeDegrees,
    positions,
    polygon,
    territoryId,
    territoryIdsByTriangle,
}) {
    const vertices = polygon.vertices;

    for (let index = 0; index < polygon.triangleIndexes.length; index += 3) {
        const first = getVertexByIndex(vertices, polygon.triangleIndexes[index]);
        const second = getVertexByIndex(vertices, polygon.triangleIndexes[index + 1]);
        const third = getVertexByIndex(vertices, polygon.triangleIndexes[index + 2]);

        appendSubdividedTriangle({
            depth: 0,
            fillRadius,
            first,
            maxSubdivisionDepth,
            maxTriangleEdgeDegrees,
            positions,
            second,
            territoryId,
            territoryIdsByTriangle,
            third,
        });
    }
}

function appendSubdividedTriangle({
    depth,
    fillRadius,
    first,
    maxSubdivisionDepth,
    maxTriangleEdgeDegrees,
    positions,
    second,
    territoryId,
    territoryIdsByTriangle,
    third,
}) {
    if (
        depth < maxSubdivisionDepth
        && getMaxTriangleEdgeDegrees(first, second, third) > maxTriangleEdgeDegrees
    ) {
        const [left, right] = getLongestEdge(first, second, third);
        const midpoint = interpolateLonLat(left, right);

        if (left === first && right === second) {
            appendSubdividedTriangle({ depth: depth + 1, fillRadius, first, maxSubdivisionDepth, maxTriangleEdgeDegrees, positions, second: midpoint, territoryId, territoryIdsByTriangle, third });
            appendSubdividedTriangle({ depth: depth + 1, fillRadius, first: midpoint, maxSubdivisionDepth, maxTriangleEdgeDegrees, positions, second, territoryId, territoryIdsByTriangle, third });
            return;
        }

        if (left === second && right === third) {
            appendSubdividedTriangle({ depth: depth + 1, fillRadius, first, maxSubdivisionDepth, maxTriangleEdgeDegrees, positions, second, territoryId, territoryIdsByTriangle, third: midpoint });
            appendSubdividedTriangle({ depth: depth + 1, fillRadius, first, maxSubdivisionDepth, maxTriangleEdgeDegrees, positions, second: midpoint, territoryId, territoryIdsByTriangle, third });
            return;
        }

        appendSubdividedTriangle({ depth: depth + 1, fillRadius, first, maxSubdivisionDepth, maxTriangleEdgeDegrees, positions, second, territoryId, territoryIdsByTriangle, third: midpoint });
        appendSubdividedTriangle({ depth: depth + 1, fillRadius, first: midpoint, maxSubdivisionDepth, maxTriangleEdgeDegrees, positions, second, territoryId, territoryIdsByTriangle, third });
        return;
    }

    appendTrianglePositions(positions, first, second, third, fillRadius);
    territoryIdsByTriangle.push(territoryId);
}

function appendTrianglePositions(positions, first, second, third, fillRadius) {
    [first, second, third].forEach(([longitude, latitude]) => {
        const vector = lonLatToVector3(longitude, latitude, fillRadius);
        positions.push(vector.x, vector.y, vector.z);
    });
}

function getVertexByIndex(vertices, index) {
    const offset = index * 2;
    return [vertices[offset], vertices[offset + 1]];
}

function getMaxTriangleEdgeDegrees(first, second, third) {
    return Math.max(
        getSquaredEdgeDegrees(first, second),
        getSquaredEdgeDegrees(second, third),
        getSquaredEdgeDegrees(third, first),
    ) ** 0.5;
}

function getLongestEdge(first, second, third) {
    const firstSecond = getSquaredEdgeDegrees(first, second);
    const secondThird = getSquaredEdgeDegrees(second, third);
    const thirdFirst = getSquaredEdgeDegrees(third, first);

    if (firstSecond >= secondThird && firstSecond >= thirdFirst) {
        return [first, second];
    }

    if (secondThird >= firstSecond && secondThird >= thirdFirst) {
        return [second, third];
    }

    return [third, first];
}

function getSquaredEdgeDegrees(first, second) {
    return (first[0] - second[0]) ** 2 + (first[1] - second[1]) ** 2;
}

function interpolateLonLat(first, second) {
    return [
        (first[0] + second[0]) / 2,
        (first[1] + second[1]) / 2,
    ];
}

function removeConsecutiveDuplicateCoordinates(ring) {
    const deduped = [];

    ring.forEach((coordinate) => {
        const previous = deduped[deduped.length - 1];
        if (!previous || !coordinatesEqual(previous, coordinate)) {
            deduped.push(coordinate);
        }
    });

    return deduped;
}

function removeClosingCoordinate(ring) {
    if (ring.length < 2) {
        return ring;
    }

    const first = ring[0];
    const last = ring[ring.length - 1];

    return coordinatesEqual(first, last) ? ring.slice(0, -1) : ring;
}

function coordinatesEqual(first, second) {
    return Math.abs(first[0] - second[0]) <= EPSILON
        && Math.abs(first[1] - second[1]) <= EPSILON;
}

function extractFeaturePolygons(feature) {
    const geometry = feature?.geometry || {};

    if (geometry.type === 'Polygon') {
        return Array.isArray(geometry.coordinates) ? [geometry.coordinates] : [];
    }

    if (geometry.type === 'MultiPolygon') {
        return Array.isArray(geometry.coordinates) ? geometry.coordinates : [];
    }

    return [];
}
