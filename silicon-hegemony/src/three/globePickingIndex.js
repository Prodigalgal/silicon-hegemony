import {
    ensureClosedRing,
    isCoordinate,
    normalizeLongitude,
    unwrapRingCoordinates,
} from './globeMath.js';

const DEFAULT_BUCKET_SIZE_DEGREES = 10;
const EPSILON = 1e-9;

export const PICKING_INDEX_CACHE_SCHEMA_VERSION = 1;

export function buildGlobePickingIndex(territoryCatalog, options = {}) {
    const bucketSizeDegrees = options.bucketSizeDegrees || DEFAULT_BUCKET_SIZE_DEGREES;
    const polygons = buildGlobePickingPolygons(territoryCatalog);
    const buckets = buildPickingBuckets(polygons, bucketSizeDegrees);

    return {
        bucketSizeDegrees,
        buckets,
        polygons,
    };
}

export function buildGlobePickingPolygons(territoryCatalog) {
    const polygons = [];
    const featuresById = territoryCatalog?.featuresById || {};

    Object.entries(featuresById).forEach(([territoryId, feature]) => {
        extractFeaturePolygons(feature).forEach((rawPolygon, polygonIndex) => {
            const polygon = buildIndexedPolygon(territoryId, rawPolygon, polygonIndex);
            if (polygon) {
                polygons.push(polygon);
            }
        });
    });

    return polygons;
}

export function serializeGlobePickingBucketCache(pickingIndex) {
    if (!pickingIndex || !Array.isArray(pickingIndex.polygons) || !(pickingIndex.buckets instanceof Map)) {
        throw new Error('Cannot serialize an invalid globe picking index bucket cache');
    }

    return {
        schemaVersion: PICKING_INDEX_CACHE_SCHEMA_VERSION,
        mode: 'bucket-cache',
        bucketSizeDegrees: pickingIndex.bucketSizeDegrees || DEFAULT_BUCKET_SIZE_DEGREES,
        polygonKeys: pickingIndex.polygons.map((polygon) => [polygon.territoryId, polygon.polygonIndex]),
        buckets: serializePickingBuckets(pickingIndex.buckets),
    };
}

export function hydrateGlobePickingIndexFromBucketCache(territoryCatalog, serializedBucketCache) {
    if (
        !serializedBucketCache
        || serializedBucketCache.schemaVersion !== PICKING_INDEX_CACHE_SCHEMA_VERSION
        || serializedBucketCache.mode !== 'bucket-cache'
    ) {
        throw new Error(`Unsupported globe picking bucket cache schema: ${serializedBucketCache?.schemaVersion}`);
    }

    const polygons = buildGlobePickingPolygons(territoryCatalog);
    assertPolygonKeysMatchCache(polygons, serializedBucketCache.polygonKeys || []);
    const buckets = hydratePickingBuckets(serializedBucketCache.buckets, polygons.length);

    return {
        bucketSizeDegrees: serializedBucketCache.bucketSizeDegrees || DEFAULT_BUCKET_SIZE_DEGREES,
        buckets,
        polygons,
    };
}

function buildPickingBuckets(polygons, bucketSizeDegrees) {
    const buckets = new Map();

    polygons.forEach((polygon, polygonIndex) => {
        getBucketKeysForPolygon(polygon, bucketSizeDegrees).forEach((bucketKey) => {
            if (!buckets.has(bucketKey)) {
                buckets.set(bucketKey, []);
            }

            buckets.get(bucketKey).push(polygonIndex);
        });
    });

    return buckets;
}

function serializePickingBuckets(buckets) {
    return Array.from(buckets.entries())
        .sort(([leftKey], [rightKey]) => leftKey.localeCompare(rightKey))
        .map(([bucketKey, polygonIndexes]) => [bucketKey, Array.from(polygonIndexes)]);
}

function hydratePickingBuckets(serializedBuckets, polygonCount) {
    const buckets = new Map();

    (serializedBuckets || []).forEach((entry) => {
        const [bucketKey, polygonIndexes] = entry || [];
        if (typeof bucketKey !== 'string' || !Array.isArray(polygonIndexes)) {
            return;
        }

        const validIndexes = polygonIndexes.map((polygonIndex) => {
            if (!Number.isInteger(polygonIndex) || polygonIndex < 0 || polygonIndex >= polygonCount) {
                throw new Error(`Globe picking cache contains invalid polygon index: ${polygonIndex}`);
            }

            return polygonIndex;
        });

        buckets.set(bucketKey, validIndexes);
    });

    return buckets;
}

function assertPolygonKeysMatchCache(polygons, polygonKeys) {
    if (polygons.length !== polygonKeys.length) {
        throw new Error(`Globe picking bucket cache polygon count mismatch: ${polygonKeys.length} !== ${polygons.length}`);
    }

    polygons.forEach((polygon, index) => {
        const [territoryId, polygonIndex] = polygonKeys[index] || [];
        if (polygon.territoryId !== territoryId || polygon.polygonIndex !== polygonIndex) {
            throw new Error(`Globe picking bucket cache polygon order mismatch at ${index}`);
        }
    });
}

export function pickTerritoryIdByLonLat(longitude, latitude, pickingIndex) {
    if (!pickingIndex || !Number.isFinite(longitude) || !Number.isFinite(latitude)) {
        return null;
    }

    const normalizedLongitude = normalizeLongitude(longitude);
    const candidateIndexes = getCandidatePolygonIndexes(normalizedLongitude, latitude, pickingIndex);
    const hits = [];

    candidateIndexes.forEach((polygonIndex) => {
        const polygon = pickingIndex.polygons[polygonIndex];
        if (!polygonContainsLonLat(polygon, normalizedLongitude, latitude)) {
            return;
        }

        hits.push(polygon);
    });

    if (hits.length === 0) {
        return null;
    }

    hits.sort((left, right) => {
        if (left.bboxArea !== right.bboxArea) {
            return left.bboxArea - right.bboxArea;
        }

        return left.territoryId.localeCompare(right.territoryId);
    });

    return hits[0].territoryId;
}

export function pointInRing(point, ring) {
    if (!isCoordinate(point) || !Array.isArray(ring) || ring.length < 4) {
        return 'outside';
    }

    let inside = false;
    const [pointX, pointY] = point;

    for (let index = 0, previousIndex = ring.length - 1; index < ring.length; previousIndex = index, index += 1) {
        const [currentX, currentY] = ring[index];
        const [previousX, previousY] = ring[previousIndex];

        if (pointOnSegment(pointX, pointY, previousX, previousY, currentX, currentY)) {
            return 'boundary';
        }

        const intersects = ((currentY > pointY) !== (previousY > pointY))
            && (pointX < ((previousX - currentX) * (pointY - currentY)) / (previousY - currentY) + currentX);

        if (intersects) {
            inside = !inside;
        }
    }

    return inside ? 'inside' : 'outside';
}

function buildIndexedPolygon(territoryId, rawPolygon, polygonIndex) {
    const rings = rawPolygon
        .map((ring) => ensureClosedRing(ring).filter(isCoordinate))
        .filter((ring) => ring.length >= 4)
        .map(unwrapRingCoordinates)
        .filter((ring) => ring.length >= 4);

    if (rings.length === 0) {
        return null;
    }

    const outerRing = rings[0];
    const holes = rings.slice(1);
    const bbox = calculateRingBounds(outerRing);
    const bboxArea = Math.max(EPSILON, (bbox.maxLongitude - bbox.minLongitude) * (bbox.maxLatitude - bbox.minLatitude));

    return {
        bbox,
        bboxArea,
        holes,
        outerRing,
        polygonIndex,
        territoryId,
    };
}

function polygonContainsLonLat(polygon, longitude, latitude) {
    if (!isLatitudeInsideBbox(latitude, polygon.bbox)) {
        return false;
    }

    const longitudeVariants = getLongitudeVariantsForBbox(longitude, polygon.bbox);
    for (const candidateLongitude of longitudeVariants) {
        if (!isLongitudeInsideBbox(candidateLongitude, polygon.bbox)) {
            continue;
        }

        const outerState = pointInRing([candidateLongitude, latitude], polygon.outerRing);
        if (outerState === 'outside') {
            continue;
        }

        const holeState = polygon.holes
            .map((hole) => pointInRing([candidateLongitude, latitude], hole))
            .find((state) => state !== 'outside');

        if (holeState === 'inside') {
            continue;
        }

        return true;
    }

    return false;
}

function getCandidatePolygonIndexes(longitude, latitude, pickingIndex) {
    const candidateIndexes = new Set();
    const { bucketSizeDegrees, buckets } = pickingIndex;
    const centerLonBucket = toLongitudeBucket(longitude, bucketSizeDegrees);
    const centerLatBucket = toLatitudeBucket(latitude, bucketSizeDegrees);

    for (let lonOffset = -1; lonOffset <= 1; lonOffset += 1) {
        for (let latOffset = -1; latOffset <= 1; latOffset += 1) {
            const bucketKey = createBucketKey(centerLonBucket + lonOffset, centerLatBucket + latOffset);
            (buckets.get(bucketKey) || []).forEach((polygonIndex) => candidateIndexes.add(polygonIndex));
        }
    }

    return candidateIndexes;
}

function getBucketKeysForPolygon(polygon, bucketSizeDegrees) {
    const keys = new Set();
    const lonIntervals = getNormalizedLongitudeIntervals(polygon.bbox.minLongitude, polygon.bbox.maxLongitude);
    const minLatBucket = toLatitudeBucket(polygon.bbox.minLatitude, bucketSizeDegrees);
    const maxLatBucket = toLatitudeBucket(polygon.bbox.maxLatitude, bucketSizeDegrees);

    lonIntervals.forEach(([minLongitude, maxLongitude]) => {
        const minLonBucket = toLongitudeBucket(minLongitude, bucketSizeDegrees);
        const maxLonBucket = toLongitudeBucket(maxLongitude, bucketSizeDegrees);

        for (let lonBucket = minLonBucket; lonBucket <= maxLonBucket; lonBucket += 1) {
            for (let latBucket = minLatBucket; latBucket <= maxLatBucket; latBucket += 1) {
                keys.add(createBucketKey(lonBucket, latBucket));
            }
        }
    });

    return keys;
}

function getNormalizedLongitudeIntervals(minLongitude, maxLongitude) {
    const intervals = [];

    for (let shift = -360; shift <= 360; shift += 360) {
        const min = minLongitude - shift;
        const max = maxLongitude - shift;
        const clippedMin = Math.max(-180, min);
        const clippedMax = Math.min(180, max);

        if (clippedMin <= clippedMax) {
            intervals.push([clippedMin, clippedMax]);
        }
    }

    return intervals;
}

function getLongitudeVariantsForBbox(longitude, bbox) {
    const normalizedLongitude = normalizeLongitude(longitude);
    return [normalizedLongitude - 360, normalizedLongitude, normalizedLongitude + 360]
        .filter((candidateLongitude) => isLongitudeInsideBbox(candidateLongitude, bbox));
}

function calculateRingBounds(ring) {
    let minLongitude = Infinity;
    let maxLongitude = -Infinity;
    let minLatitude = Infinity;
    let maxLatitude = -Infinity;

    ring.forEach(([longitude, latitude]) => {
        minLongitude = Math.min(minLongitude, longitude);
        maxLongitude = Math.max(maxLongitude, longitude);
        minLatitude = Math.min(minLatitude, latitude);
        maxLatitude = Math.max(maxLatitude, latitude);
    });

    return {
        maxLatitude,
        maxLongitude,
        minLatitude,
        minLongitude,
    };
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

function isLongitudeInsideBbox(longitude, bbox) {
    return longitude >= bbox.minLongitude - EPSILON && longitude <= bbox.maxLongitude + EPSILON;
}

function isLatitudeInsideBbox(latitude, bbox) {
    return latitude >= bbox.minLatitude - EPSILON && latitude <= bbox.maxLatitude + EPSILON;
}

function pointOnSegment(pointX, pointY, startX, startY, endX, endY) {
    const squaredLength = (endX - startX) ** 2 + (endY - startY) ** 2;
    if (squaredLength <= EPSILON) {
        return (pointX - startX) ** 2 + (pointY - startY) ** 2 <= EPSILON;
    }

    const cross = (pointY - startY) * (endX - startX) - (pointX - startX) * (endY - startY);
    if (Math.abs(cross) > EPSILON) {
        return false;
    }

    const dot = (pointX - startX) * (endX - startX) + (pointY - startY) * (endY - startY);
    if (dot < -EPSILON) {
        return false;
    }

    return dot <= squaredLength + EPSILON;
}

function toLongitudeBucket(longitude, bucketSizeDegrees) {
    const normalizedLongitude = longitude >= -180 && longitude <= 180
        ? longitude
        : normalizeLongitude(longitude);
    return Math.floor((normalizedLongitude + 180) / bucketSizeDegrees);
}

function toLatitudeBucket(latitude, bucketSizeDegrees) {
    return Math.floor((Math.max(-90, Math.min(90, latitude)) + 90) / bucketSizeDegrees);
}

function createBucketKey(longitudeBucket, latitudeBucket) {
    return `${longitudeBucket}:${latitudeBucket}`;
}
