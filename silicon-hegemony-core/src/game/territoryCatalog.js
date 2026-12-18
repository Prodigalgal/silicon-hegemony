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

const REGION_PROFILE_VERSION = 2;

const REMOTE_ISLAND_REGEX = /\b(paracel|spratly|atoll|reef|shoal|cay|islet|antarctica|svalbard|jan mayen|bouvet|pitcairn|heard|mcdonald|south georgia)\b/i;
const URBAN_ADMIN_TYPE_REGEX = /\b(municipality|metropolis|federal city|special administrative|capital|city|autonomous city|independent city|urban)\b/i;

/**
 * 重点战区真实人口/经济/算力/地形校准表（避免按多边形面积线性推算导致青藏/新疆强于上海/北京/广东）
 * 格式: [population, moneyYield, economicTier(0..3), serverNodeLevel(0..3), terrain]
 */
const CURATED_REGION_PROFILES = {
    // China
    'Guangdong, China': [126000000, 232, 3, 3, 'PLAINS'],
    'Jiangsu, China': [85000000, 222, 3, 3, 'PLAINS'],
    'Shandong, China': [101000000, 196, 3, 3, 'PLAINS'],
    'Zhejiang, China': [66000000, 206, 3, 3, 'MOUNTAIN'],
    'Shanghai, China': [25000000, 244, 3, 3, 'URBAN'],
    'Beijing, China': [22000000, 238, 3, 3, 'URBAN'],
    'Tianjin, China': [14000000, 166, 3, 3, 'URBAN'],
    'Hong Kong, China': [7500000, 210, 3, 3, 'URBAN'],
    'Macao, China': [700000, 148, 3, 2, 'URBAN'],
    'Taiwan, China': [23500000, 215, 3, 3, 'MOUNTAIN'],
    'Henan, China': [98000000, 148, 2, 2, 'PLAINS'],
    'Sichuan, China': [83000000, 158, 2, 2, 'MOUNTAIN'],
    'Hubei, China': [58000000, 154, 2, 2, 'PLAINS'],
    'Fujian, China': [42000000, 162, 2, 2, 'MOUNTAIN'],
    'Hunan, China': [66000000, 138, 2, 2, 'PLAINS'],
    'Anhui, China': [61000000, 136, 2, 2, 'PLAINS'],
    'Hebei, China': [74000000, 134, 2, 2, 'PLAINS'],
    'Chongqing, China': [32000000, 148, 2, 2, 'MOUNTAIN'],
    'Shaanxi, China': [39000000, 126, 2, 2, 'MOUNTAIN'],
    'Liaoning, China': [42000000, 122, 2, 2, 'PLAINS'],
    'Jiangxi, China': [45000000, 114, 2, 1, 'PLAINS'],
    'Guangxi, China': [50000000, 102, 1, 1, 'MOUNTAIN'],
    'Yunnan, China': [47000000, 100, 1, 1, 'MOUNTAIN'],
    'Shanxi, China': [35000000, 104, 1, 1, 'MOUNTAIN'],
    'Guizhou, China': [38000000, 92, 1, 2, 'MOUNTAIN'],
    'Heilongjiang, China': [31000000, 86, 1, 1, 'PLAINS'],
    'Jilin, China': [24000000, 84, 1, 1, 'PLAINS'],
    'Inner Mongol, China': [24000000, 88, 1, 1, 'DESERT'],
    'Xinjiang, China': [26000000, 74, 1, 1, 'DESERT'],
    'Gansu, China': [25000000, 62, 1, 1, 'MOUNTAIN'],
    'Hainan, China': [10000000, 72, 1, 1, 'PLAINS'],
    'Ningxia, China': [7200000, 48, 1, 1, 'DESERT'],
    'Qinghai, China': [5900000, 36, 0, 0, 'MOUNTAIN'],
    'Xizang, China': [3600000, 26, 0, 0, 'MOUNTAIN'],
    'Paracel Islands, China': [50000, 16, 0, 0, 'PLAINS'],
    // United States
    'California, United States of America': [39000000, 245, 3, 3, 'PLAINS'],
    'Texas, United States of America': [30500000, 224, 3, 3, 'PLAINS'],
    'New York, United States of America': [19600000, 236, 3, 3, 'URBAN'],
    'Florida, United States of America': [22600000, 194, 3, 2, 'SWAMP'],
    'Illinois, United States of America': [12600000, 182, 3, 3, 'PLAINS'],
    'Washington, United States of America': [7800000, 192, 3, 3, 'MOUNTAIN'],
    'Alaska, United States of America': [730000, 42, 0, 0, 'MOUNTAIN'],
    'Wyoming, United States of America': [580000, 38, 0, 0, 'MOUNTAIN'],
    'Montana, United States of America': [1130000, 44, 0, 0, 'MOUNTAIN'],
    'North Dakota, United States of America': [780000, 44, 0, 0, 'PLAINS'],
    // Key Global Hubs & Frontiers
    'Tokyo, Japan': [14000000, 242, 3, 3, 'URBAN'],
    'Osaka, Japan': [8800000, 196, 3, 3, 'URBAN'],
    'Hokkaido, Japan': [5100000, 96, 1, 1, 'MOUNTAIN'],
    'Moscow City, Russia': [13100000, 212, 3, 3, 'URBAN'],
    'Saint Petersburg, Russia': [5600000, 168, 3, 2, 'URBAN'],
    'Sakha (Yakutia), Russia': [1000000, 32, 0, 0, 'MOUNTAIN'],
    'Chukotka, Russia': [50000, 18, 0, 0, 'MOUNTAIN'],
    'Greater London, United Kingdom': [9000000, 232, 3, 3, 'URBAN'],
    'Île-de-France, France': [12300000, 230, 3, 3, 'URBAN'],
    'Bayern, Germany': [13400000, 214, 3, 3, 'MOUNTAIN'],
    'Nordrhein-Westfalen, Germany': [18100000, 218, 3, 3, 'URBAN'],
    'Berlin, Germany': [3800000, 178, 3, 3, 'URBAN'],
    'Seoul, South Korea': [9600000, 236, 3, 3, 'URBAN'],
    'Maharashtra, India': [125000000, 184, 3, 3, 'PLAINS'],
    'Karnataka, India': [68000000, 176, 3, 3, 'PLAINS'],
    'São Paulo, Brazil': [46000000, 186, 3, 2, 'PLAINS'],
    'Amazonas, Brazil': [4200000, 42, 0, 0, 'SWAMP'],
};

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
    const rawDefinitionsById = cachedCatalog?.definitionsById || {};
    const definitionsById = {};
    const allTerritoryIds = Array.isArray(cachedCatalog?.allTerritoryIds)
        ? cachedCatalog.allTerritoryIds
        : Object.keys(rawDefinitionsById).sort((a, b) => a.localeCompare(b));
    const connectedTerritoryIds = Array.isArray(cachedCatalog?.connectedTerritoryIds)
        ? cachedCatalog.connectedTerritoryIds
        : [];
    const adjacencyById = cachedCatalog?.adjacencyById || {};
    const featuresById = {};

    (adminRegionFeatureCollection?.features || []).forEach((feature) => {
        const territoryId = getFeatureTerritoryId(feature);
        if (territoryId && rawDefinitionsById[territoryId]) {
            featuresById[territoryId] = feature;
        }
    });

    Object.entries(rawDefinitionsById).forEach(([territoryId, cachedDef]) => {
        if (!cachedDef) return;
        const feature = featuresById[territoryId];
        if (cachedDef.profileVersion === REGION_PROFILE_VERSION || !feature || (cachedDef.basePopulation == null && cachedDef.moneyYield == null)) {
            definitionsById[territoryId] = cachedDef;
            return;
        }
        const profile = deriveRegionSocioEconProfile({
            displayName: territoryId,
            countryName: cachedDef.countryName || feature?.properties?.admin || 'Unknown',
            regionName: cachedDef.regionName || feature?.properties?.name || territoryId,
            latitude: cachedDef.latitude ?? 0,
            longitude: cachedDef.longitude ?? 0,
            area: cachedDef.area ?? geoArea(feature),
            properties: feature?.properties || {},
        });
        definitionsById[territoryId] = {
            ...cachedDef,
            ...profile,
            profileVersion: REGION_PROFILE_VERSION,
        };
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
    const displayName = countryName && countryName !== regionName
        ? `${regionName}, ${countryName}`
        : regionName;
    const profile = deriveRegionSocioEconProfile({
        displayName,
        countryName,
        regionName,
        latitude,
        longitude,
        area,
        properties,
    });

    return {
        id: displayName,
        name: displayName,
        regionName,
        countryName,
        code: properties.code_hasc || properties.iso_3166_2 || properties.adm1_code || displayName,
        latitude,
        longitude,
        area,
        ...profile,
        profileVersion: REGION_PROFILE_VERSION,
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

function deriveRegionSocioEconProfile({
    displayName,
    countryName,
    regionName,
    latitude,
    longitude,
    area,
    properties = {},
}) {
    const climateBand = deriveClimateBand(latitude);
    const curated = CURATED_REGION_PROFILES[displayName] || CURATED_REGION_PROFILES[regionName];
    if (curated) {
        const [basePopulation, moneyYield, economicTier, serverNodeLevel, terrain] = curated;
        return {
            terrain,
            climateBand,
            serverNodeLevel,
            economicTier,
            basePopulation,
            moneyYield,
        };
    }

    const typeEn = String(properties.type_en || properties.type || '');
    const isRemoteIsland = REMOTE_ISLAND_REGEX.test(regionName) || REMOTE_ISLAND_REGEX.test(displayName);
    const isUrbanAdmin = !isRemoteIsland && (
        URBAN_MICRO_STATES.has(countryName)
        || URBAN_MICRO_STATES.has(regionName)
        || URBAN_ADMIN_TYPE_REGEX.test(typeEn)
        || Number(properties.sameascity) > 0
    );

    const terrain = deriveTerrainType(countryName, latitude, longitude, area, { isUrbanAdmin, isRemoteIsland });
    const serverNodeLevel = deriveServerNodeLevel(countryName, area, latitude, { terrain, climateBand, isUrbanAdmin, isRemoteIsland });
    const economicTier = deriveEconomicTier(area, serverNodeLevel, climateBand, { terrain, isUrbanAdmin, isRemoteIsland });
    const basePopulation = estimatePopulation(area, serverNodeLevel, economicTier, { terrain, climateBand, isUrbanAdmin, isRemoteIsland });
    const moneyYield = estimateMoneyYield(basePopulation, serverNodeLevel, economicTier, { terrain, isUrbanAdmin, isRemoteIsland });

    return {
        terrain,
        climateBand,
        serverNodeLevel,
        economicTier,
        basePopulation,
        moneyYield,
    };
}

function deriveTerrainType(countryName, latitude, longitude, area, { isUrbanAdmin = false, isRemoteIsland = false } = {}) {
    const absLatitude = Math.abs(latitude);

    if (isRemoteIsland) {
        return 'PLAINS';
    }

    if (isUrbanAdmin || URBAN_MICRO_STATES.has(countryName) || (area > 0.000004 && area < 0.000035 && absLatitude < 55)) {
        return 'URBAN';
    }

    if (
        absLatitude <= 28
        && (
            (longitude >= -20 && longitude <= 60)
            || (latitude < 0 && longitude >= 110 && longitude <= 150)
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

function deriveServerNodeLevel(countryName, area, latitude, { terrain = 'PLAINS', climateBand = 'TEMPERATE', isUrbanAdmin = false, isRemoteIsland = false } = {}) {
    if (isRemoteIsland) return 0;

    let baseLevel = 0;
    if (LEVEL_3_NODE_COUNTRIES.has(countryName)) {
        baseLevel = 3;
    } else if (LEVEL_2_NODE_COUNTRIES.has(countryName)) {
        baseLevel = 2;
    } else if (isUrbanAdmin || URBAN_MICRO_STATES.has(countryName) || (area < 0.0008 && Math.abs(latitude) < 55)) {
        baseLevel = 1;
    }

    if (isUrbanAdmin) {
        return Math.min(3, Math.max(2, baseLevel));
    }
    // 高寒/荒漠/地广人稀边疆区不再一律给满级 3 级算力中心
    if (climateBand === 'POLAR') {
        return Math.max(0, baseLevel - 2);
    }
    if ((terrain === 'DESERT' || terrain === 'MOUNTAIN' || climateBand === 'COLD') && area >= 0.012) {
        return Math.max(0, baseLevel - 2);
    }
    if (terrain === 'DESERT' || terrain === 'SWAMP' || area >= 0.015) {
        return Math.max(0, baseLevel - 1);
    }
    return baseLevel;
}

function deriveClimateBand(latitude) {
    const absLatitude = Math.abs(latitude);

    if (absLatitude >= 60) return 'POLAR';
    if (absLatitude >= 45) return 'COLD';
    if (absLatitude >= 23) return 'TEMPERATE';
    return 'TROPICAL';
}

function deriveEconomicTier(area, serverNodeLevel, climateBand, { terrain = 'PLAINS', isUrbanAdmin = false, isRemoteIsland = false } = {}) {
    if (isRemoteIsland) return 0;
    if (isUrbanAdmin && serverNodeLevel >= 2) return 3;
    if (climateBand === 'POLAR' || ((terrain === 'DESERT' || terrain === 'MOUNTAIN') && area >= 0.016 && serverNodeLevel <= 1)) {
        return 0;
    }
    if (serverNodeLevel >= 3) return 3;
    if (serverNodeLevel >= 2) return 2;
    if (serverNodeLevel >= 1 || (climateBand === 'TEMPERATE' && terrain !== 'DESERT')) return 1;
    return 0;
}

function estimatePopulation(area, serverNodeLevel, economicTier, { terrain = 'PLAINS', climateBand = 'TEMPERATE', isUrbanAdmin = false, isRemoteIsland = false } = {}) {
    if (isRemoteIsland) return 50000;
    if (isUrbanAdmin) {
        const urbanBase = 3200000 + serverNodeLevel * 2800000 + economicTier * 1400000;
        const urbanAreaScale = 0.8 + Math.min(0.65, Math.pow(Math.max(0.00005, area), 0.25) * 2.2);
        return Math.round(urbanBase * urbanAreaScale);
    }

    // 使用面积次线性曲线 + 生态承载密度，避免大面积荒漠/高原/冻原推出数亿虚拟人口
    const effectiveArea = Math.max(0.00012, Math.min(0.014, Number(area) || 0.001));
    const areaFactor = Math.pow(effectiveArea / 0.0035, 0.42);
    let biomeDensity = 1.0;
    if (terrain === 'URBAN') biomeDensity = 2.1;
    else if (terrain === 'DESERT') biomeDensity = 0.24;
    else if (terrain === 'MOUNTAIN') biomeDensity = 0.45;
    else if (terrain === 'SWAMP') biomeDensity = 0.52;

    if (climateBand === 'POLAR') biomeDensity *= 0.14;
    else if (climateBand === 'COLD') biomeDensity *= 0.55;

    const devMultiplier = 0.72 + serverNodeLevel * 0.44 + economicTier * 0.30;
    return Math.max(120000, Math.round(4200000 * areaFactor * biomeDensity * devMultiplier));
}

function estimateMoneyYield(basePopulation, serverNodeLevel, economicTier, { terrain = 'PLAINS', isUrbanAdmin = false, isRemoteIsland = false } = {}) {
    if (isRemoteIsland) return 16;
    const popMillions = Math.max(0.1, (Number(basePopulation) || 500000) / 1000000);
    const popContribution = Math.min(82, Math.round(Math.pow(popMillions, 0.52) * 10.5));
    const urbanBonus = isUrbanAdmin || terrain === 'URBAN' ? 46 : 0;
    const harshPenalty = terrain === 'DESERT' ? -16 : (terrain === 'MOUNTAIN' ? -8 : 0);
    const raw = 18 + popContribution + serverNodeLevel * 24 + economicTier * 22 + urbanBonus + harshPenalty;
    return Math.max(16, Math.min(250, Math.round(raw)));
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
