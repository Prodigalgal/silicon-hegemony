import { geoArea, geoCentroid } from 'd3-geo';

let territoryCatalog = null;

const EDGE_QUANTIZATION = 10000;
const REPRESENTATIVE_POINT_GRID_STEPS = 7;
const EPSILON = 1e-9;

const LEVEL_3_NODE_COUNTRIES = new Set([
    'United States of America',
    'China',
    'Japan',
    'Germany',
    'United Kingdom',
    'India',
    'France',
    'South Korea',
    'Singapore',
]);

const LEVEL_2_NODE_COUNTRIES = new Set([
    'Canada',
    'Brazil',
    'Italy',
    'Spain',
    'Australia',
    'Netherlands',
    'Russia',
    'Mexico',
    'Turkey',
    'Saudi Arabia',
    'Sweden',
    'Switzerland',
    'Poland',
    'Indonesia',
    'United Arab Emirates',
    'Israel',
]);

const URBAN_MICRO_STATES = new Set([
    'Singapore',
    'Macao',
    'Hong Kong',
    'Monaco',
    'Vatican',
    'San Marino',
    'Andorra',
    'Liechtenstein',
    'Luxembourg',
    'Malta',
    'Bahrain',
    'Qatar',
]);

export function buildTerritoryCatalog(adminRegionFeatureCollection) {
    const features = (adminRegionFeatureCollection?.features || []).filter((feature) => feature?.properties?.name);
    const definitionsById = {};
    const adjacencyById = {};
    const featuresById = {};
    const edgeOwners = new Map();

    features.forEach((feature) => {
        const territoryDefinition = buildTerritoryDefinition(feature);
        const territoryId = territoryDefinition.id;

        definitionsById[territoryId] = territoryDefinition;
        adjacencyById[territoryId] = [];
        featuresById[territoryId] = feature;

        extractOuterRings(feature).forEach((ring) => {
            for (let index = 0; index < ring.length - 1; index += 1) {
                const start = ring[index];
                const end = ring[index + 1];
                const edgeKey = createEdgeKey(start, end);

                if (!edgeOwners.has(edgeKey)) {
                    edgeOwners.set(edgeKey, new Set());
                }

                edgeOwners.get(edgeKey).add(territoryId);
            }
        });
    });

    edgeOwners.forEach((owners) => {
        if (owners.size < 2) {
            return;
        }

        const ownerIds = [...owners];
        ownerIds.forEach((ownerId, ownerIndex) => {
            for (let neighborIndex = ownerIndex + 1; neighborIndex < ownerIds.length; neighborIndex += 1) {
                const neighborId = ownerIds[neighborIndex];
                adjacencyById[ownerId].push(neighborId);
                adjacencyById[neighborId].push(ownerId);
            }
        });
    });

    Object.keys(adjacencyById).forEach((territoryId) => {
        adjacencyById[territoryId] = [...new Set(adjacencyById[territoryId])].sort((a, b) => a.localeCompare(b));
    });

    const allTerritoryIds = Object.keys(definitionsById).sort((a, b) => a.localeCompare(b));
    const connectedTerritoryIds = allTerritoryIds.filter((territoryId) => adjacencyById[territoryId]?.length > 0);

    return {
        allTerritoryIds,
        connectedTerritoryIds,
        definitionsById,
        adjacencyById,
        featuresById,
    };
}

export function buildTerritoryCatalogFromCache(adminRegionFeatureCollection, cachedCatalog) {
    const definitionsById = cachedCatalog?.definitionsById || {};
    const allTerritoryIds = Array.isArray(cachedCatalog?.allTerritoryIds)
        ? cachedCatalog.allTerritoryIds
        : Object.keys(definitionsById).sort((a, b) => a.localeCompare(b));
    const connectedTerritoryIds = Array.isArray(cachedCatalog?.connectedTerritoryIds)
        ? cachedCatalog.connectedTerritoryIds
        : [];
    const adjacencyById = cachedCatalog?.adjacencyById || {};
    const featuresById = {};

    (adminRegionFeatureCollection?.features || []).forEach((feature) => {
        const territoryId = getFeatureTerritoryId(feature);
        if (territoryId && definitionsById[territoryId]) {
            featuresById[territoryId] = feature;
        }
    });

    return {
        allTerritoryIds,
        connectedTerritoryIds,
        definitionsById,
        adjacencyById,
        featuresById,
    };
}

export function setTerritoryCatalog(catalog) {
    territoryCatalog = catalog;
}

export function getTerritoryCatalog() {
    return territoryCatalog;
}

export function requireTerritoryCatalog() {
    if (!territoryCatalog) {
        throw new Error('行政区目录尚未初始化。');
    }

    return territoryCatalog;
}

function buildTerritoryDefinition(feature) {
    const properties = feature.properties || {};
    const countryName = properties.admin || properties.adm0_name || properties.geonunit || 'Unknown';
    const regionName = properties.name || properties.name_en || 'Unknown';
    const representativePoint = resolveRepresentativePoint(feature, geoCentroid(feature));
    const longitude = normalizeLongitude(representativePoint[0]);
    const latitude = representativePoint[1];
    const area = geoArea(feature);
    const terrain = deriveTerrainType(countryName, latitude, longitude, area);
    const serverNodeLevel = deriveServerNodeLevel(countryName, area, latitude);
    const climateBand = deriveClimateBand(latitude);
    const economicTier = deriveEconomicTier(area, serverNodeLevel, climateBand);
    const basePopulation = estimatePopulation(area, serverNodeLevel, economicTier);
    const moneyYield = estimateMoneyYield(area, serverNodeLevel, economicTier);
    const displayName = countryName && countryName !== regionName
        ? `${regionName}, ${countryName}`
        : regionName;

    return {
        id: displayName,
        name: displayName,
        regionName,
        countryName,
        code: properties.code_hasc || properties.iso_3166_2 || properties.adm1_code || displayName,
        latitude,
        longitude,
        area,
        terrain,
        climateBand,
        serverNodeLevel,
        economicTier,
        basePopulation,
        moneyYield,
    };
}

function getFeatureTerritoryId(feature) {
    const properties = feature?.properties || {};
    const countryName = properties.admin || properties.adm0_name || properties.geonunit || 'Unknown';
    const regionName = properties.name || properties.name_en || 'Unknown';

    return countryName && countryName !== regionName
        ? `${regionName}, ${countryName}`
        : regionName;
}

function extractOuterRings(feature) {
    const geometry = feature.geometry || {};

    if (geometry.type === 'Polygon') {
        return geometry.coordinates ? [ensureClosedRing(geometry.coordinates[0])] : [];
    }

    if (geometry.type === 'MultiPolygon') {
        return (geometry.coordinates || []).map((polygon) => ensureClosedRing(polygon[0]));
    }

    return [];
}

function ensureClosedRing(ring = []) {
    if (ring.length === 0) {
        return [];
    }

    const first = ring[0];
    const last = ring[ring.length - 1];
    if (first[0] === last[0] && first[1] === last[1]) {
        return ring;
    }

    return [...ring, first];
}

function resolveRepresentativePoint(feature, preferredPoint) {
    const normalizedPreferredPoint = normalizeLonLatPoint(preferredPoint);

    if (normalizedPreferredPoint && isPointInsideFeature(feature, normalizedPreferredPoint)) {
        return normalizedPreferredPoint;
    }

    const quickCandidate = selectBestRepresentativeCandidate(
        feature,
        buildRepresentativePointCandidates(feature, { includeGrid: false }),
    );
    if (quickCandidate) {
        return quickCandidate;
    }

    const bestCandidate = selectBestRepresentativeCandidate(
        feature,
        buildRepresentativePointCandidates(feature, { includeGrid: true }),
    );

    return bestCandidate
        || normalizeLonLatPoint(findFirstFeatureCoordinate(feature))
        || normalizedPreferredPoint
        || [0, 0];
}

function selectBestRepresentativeCandidate(feature, candidates) {
    let bestCandidate = null;
    let bestScore = -Infinity;

    candidates.forEach((candidate) => {
        const normalizedCandidate = normalizeLonLatPoint(candidate);
        if (!normalizedCandidate || !isPointInsideFeature(feature, normalizedCandidate)) {
            return;
        }

        const score = scoreRepresentativePoint(feature, normalizedCandidate);
        if (score > bestScore) {
            bestCandidate = normalizedCandidate;
            bestScore = score;
        }
    });

    return bestCandidate;
}

function buildRepresentativePointCandidates(feature, { includeGrid } = {}) {
    const candidates = [];

    extractOuterRings(feature).forEach((ring) => {
        const unwrappedRing = unwrapRingForSampling(ring);
        if (unwrappedRing.length < 3) {
            return;
        }

        candidates.push(getPlanarRingCentroid(unwrappedRing));

        if (!includeGrid) {
            return;
        }

        const bounds = getRingBounds(unwrappedRing);
        const longitudeStep = (bounds.maxLongitude - bounds.minLongitude) / (REPRESENTATIVE_POINT_GRID_STEPS + 1);
        const latitudeStep = (bounds.maxLatitude - bounds.minLatitude) / (REPRESENTATIVE_POINT_GRID_STEPS + 1);

        for (let longitudeIndex = 1; longitudeIndex <= REPRESENTATIVE_POINT_GRID_STEPS; longitudeIndex += 1) {
            for (let latitudeIndex = 1; latitudeIndex <= REPRESENTATIVE_POINT_GRID_STEPS; latitudeIndex += 1) {
                candidates.push([
                    bounds.minLongitude + longitudeStep * longitudeIndex,
                    bounds.minLatitude + latitudeStep * latitudeIndex,
                ]);
            }
        }
    });

    return candidates;
}

function scoreRepresentativePoint(feature, point) {
    const scores = extractOuterRings(feature)
        .map((ring) => getMinSquaredDistanceToRing(point, unwrapRingForSampling(ring)))
        .filter(Number.isFinite);

    if (scores.length === 0) {
        return 0;
    }

    return Math.min(...scores);
}

function getMinSquaredDistanceToRing(point, ring) {
    if (ring.length < 2) {
        return Number.POSITIVE_INFINITY;
    }

    const candidate = [unwrapLongitude(ring[0][0], point[0]), point[1]];
    let minDistance = Number.POSITIVE_INFINITY;

    for (let index = 0; index < ring.length - 1; index += 1) {
        minDistance = Math.min(
            minDistance,
            getSquaredDistanceToSegment(candidate, ring[index], ring[index + 1]),
        );
    }

    return minDistance;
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

function getPlanarRingCentroid(ring) {
    let twiceArea = 0;
    let centroidX = 0;
    let centroidY = 0;

    for (let index = 0; index < ring.length - 1; index += 1) {
        const current = ring[index];
        const next = ring[index + 1];
        const cross = current[0] * next[1] - next[0] * current[1];

        twiceArea += cross;
        centroidX += (current[0] + next[0]) * cross;
        centroidY += (current[1] + next[1]) * cross;
    }

    if (Math.abs(twiceArea) <= EPSILON) {
        return getAveragePoint(ring);
    }

    return [
        centroidX / (3 * twiceArea),
        centroidY / (3 * twiceArea),
    ];
}

function getAveragePoint(ring) {
    const openRing = removeClosingCoordinate(ring);
    const totals = openRing.reduce((accumulator, coordinate) => ({
        longitude: accumulator.longitude + coordinate[0],
        latitude: accumulator.latitude + coordinate[1],
    }), { longitude: 0, latitude: 0 });

    return [
        totals.longitude / openRing.length,
        totals.latitude / openRing.length,
    ];
}

function getRingBounds(ring) {
    return ring.reduce((bounds, [longitude, latitude]) => ({
        maxLatitude: Math.max(bounds.maxLatitude, latitude),
        maxLongitude: Math.max(bounds.maxLongitude, longitude),
        minLatitude: Math.min(bounds.minLatitude, latitude),
        minLongitude: Math.min(bounds.minLongitude, longitude),
    }), {
        maxLatitude: -90,
        maxLongitude: Number.NEGATIVE_INFINITY,
        minLatitude: 90,
        minLongitude: Number.POSITIVE_INFINITY,
    });
}

function unwrapRingForSampling(ring) {
    const coordinates = ensureClosedRing(ring).filter(isFiniteCoordinate);
    if (coordinates.length === 0) {
        return [];
    }

    const unwrapped = [];
    let previousLongitude = normalizeLongitude(coordinates[0][0]);

    coordinates.forEach((coordinate, index) => {
        const longitude = index === 0
            ? previousLongitude
            : unwrapLongitude(previousLongitude, normalizeLongitude(coordinate[0]));

        previousLongitude = longitude;
        unwrapped.push([longitude, clampLatitude(coordinate[1])]);
    });

    return ensureClosedRing(unwrapped);
}

function findFirstFeatureCoordinate(feature) {
    const ring = extractOuterRings(feature).find((candidateRing) => candidateRing.length > 0);
    return ring?.find(isFiniteCoordinate) || null;
}

function normalizeLonLatPoint(point) {
    if (!isFiniteCoordinate(point)) {
        return null;
    }

    return [normalizeLongitude(point[0]), clampLatitude(point[1])];
}

function isPointInsideFeature(feature, point) {
    const geometry = feature?.geometry || {};

    if (geometry.type === 'Polygon') {
        return isPointInsidePolygon(point, geometry.coordinates);
    }

    if (geometry.type === 'MultiPolygon') {
        return (geometry.coordinates || []).some((polygon) => isPointInsidePolygon(point, polygon));
    }

    return false;
}

function isPointInsidePolygon(point, polygon) {
    const rings = (polygon || [])
        .map(unwrapRingForSampling)
        .filter((ring) => ring.length >= 4);

    if (rings.length === 0) {
        return false;
    }

    const outerRing = rings[0];
    const outerPoint = [unwrapLongitude(outerRing[0][0], point[0]), point[1]];
    if (!isPointInRing(outerPoint, outerRing)) {
        return false;
    }

    return !rings.slice(1).some((holeRing) => (
        isPointInRing([unwrapLongitude(holeRing[0][0], point[0]), point[1]], holeRing)
    ));
}

function isPointInRing(point, ring) {
    let inside = false;

    for (let index = 0, previousIndex = ring.length - 1; index < ring.length; previousIndex = index, index += 1) {
        const current = ring[index];
        const previous = ring[previousIndex];

        if (isPointOnSegment(point, previous, current)) {
            return true;
        }

        const intersects = ((current[1] > point[1]) !== (previous[1] > point[1]))
            && point[0] < ((previous[0] - current[0]) * (point[1] - current[1])) / (previous[1] - current[1]) + current[0];

        if (intersects) {
            inside = !inside;
        }
    }

    return inside;
}

function isPointOnSegment(point, start, end) {
    const squaredLength = (end[0] - start[0]) ** 2 + (end[1] - start[1]) ** 2;
    if (squaredLength <= EPSILON) {
        return (point[0] - start[0]) ** 2 + (point[1] - start[1]) ** 2 <= EPSILON;
    }

    const cross = (point[1] - start[1]) * (end[0] - start[0]) - (point[0] - start[0]) * (end[1] - start[1]);
    if (Math.abs(cross) > EPSILON) {
        return false;
    }

    const dot = (point[0] - start[0]) * (end[0] - start[0]) + (point[1] - start[1]) * (end[1] - start[1]);
    if (dot < -EPSILON) {
        return false;
    }

    return dot <= squaredLength + EPSILON;
}

function unwrapLongitude(previousLongitude, longitude) {
    let unwrapped = longitude;

    while (unwrapped - previousLongitude > 180) {
        unwrapped -= 360;
    }

    while (unwrapped - previousLongitude < -180) {
        unwrapped += 360;
    }

    return unwrapped;
}

function clampLatitude(value) {
    return Math.max(-90, Math.min(90, value));
}

function isFiniteCoordinate(point) {
    return Array.isArray(point)
        && Number.isFinite(point[0])
        && Number.isFinite(point[1]);
}

function removeClosingCoordinate(ring) {
    if (ring.length < 2) {
        return ring;
    }

    const first = ring[0];
    const last = ring[ring.length - 1];

    return Math.abs(first[0] - last[0]) <= EPSILON && Math.abs(first[1] - last[1]) <= EPSILON
        ? ring.slice(0, -1)
        : ring;
}

function createEdgeKey(start, end) {
    const left = pointKey(start);
    const right = pointKey(end);
    return left < right ? `${left}|${right}` : `${right}|${left}`;
}

function pointKey(point) {
    return `${Math.round(point[0] * EDGE_QUANTIZATION)},${Math.round(point[1] * EDGE_QUANTIZATION)}`;
}

function deriveTerrainType(countryName, latitude, longitude, area) {
    const absLatitude = Math.abs(latitude);

    if (URBAN_MICRO_STATES.has(countryName) || area < 0.00004) {
        return 'URBAN';
    }

    if (
        absLatitude <= 28
        && (
            (longitude >= -20 && longitude <= 60)
            || (longitude >= 110 && longitude <= 150)
            || (longitude >= -120 && longitude <= -68)
        )
    ) {
        return 'DESERT';
    }

    if (
        absLatitude <= 18
        && (
            (longitude >= -82 && longitude <= -45)
            || (longitude >= 8 && longitude <= 35)
            || (longitude >= 90 && longitude <= 155)
        )
    ) {
        return 'SWAMP';
    }

    if (absLatitude >= 52 || area >= 0.02) {
        return 'MOUNTAIN';
    }

    return 'PLAINS';
}

function deriveServerNodeLevel(countryName, area, latitude) {
    if (LEVEL_3_NODE_COUNTRIES.has(countryName)) {
        return 3;
    }

    if (LEVEL_2_NODE_COUNTRIES.has(countryName)) {
        return 2;
    }

    if (URBAN_MICRO_STATES.has(countryName) || (area < 0.0008 && Math.abs(latitude) < 55)) {
        return 1;
    }

    return 0;
}

function deriveClimateBand(latitude) {
    const absLatitude = Math.abs(latitude);

    if (absLatitude >= 60) return 'POLAR';
    if (absLatitude >= 45) return 'COLD';
    if (absLatitude >= 23) return 'TEMPERATE';
    return 'TROPICAL';
}

function deriveEconomicTier(area, serverNodeLevel, climateBand) {
    if (serverNodeLevel >= 3) return 3;
    if (serverNodeLevel >= 2 || area >= 0.01) return 2;
    if (serverNodeLevel >= 1 || climateBand === 'TEMPERATE') return 1;
    return 0;
}

function estimatePopulation(area, serverNodeLevel, economicTier) {
    const base = Math.max(160000, Math.round(area * 1800000000));
    const nodeMultiplier = 1 + serverNodeLevel * 0.42;
    const economyMultiplier = 1 + economicTier * 0.16;
    return Math.round(base * nodeMultiplier * economyMultiplier);
}

function estimateMoneyYield(area, serverNodeLevel, economicTier) {
    const base = Math.max(24, Math.round(area * 520));
    return base + serverNodeLevel * 32 + economicTier * 18;
}

function normalizeLongitude(value) {
    let normalized = value % 360;

    if (normalized > 180) {
        normalized -= 360;
    }

    if (normalized < -180) {
        normalized += 360;
    }

    return normalized;
}
