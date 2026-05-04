import { APP_BASE_PATH } from './mapDataSources.js';

export const MAP_GEOMETRY_CACHE_VERSION = 1;
export const MAP_GEOMETRY_CACHE_MANIFEST_PATH = '/data/geometry/map-geometry-manifest.json';

export function getMapGeometryCacheManifestUrl(basePath = APP_BASE_PATH) {
    return `${normalizeBasePath(basePath)}${MAP_GEOMETRY_CACHE_MANIFEST_PATH}`;
}

export async function loadMapGeometryCache({
    basePath = APP_BASE_PATH,
    fetchImpl = globalThis.fetch,
} = {}) {
    if (typeof fetchImpl !== 'function') {
        throw new Error('Map geometry cache loader requires fetch');
    }

    const manifestUrl = getMapGeometryCacheManifestUrl(basePath);
    const manifest = await fetchJson(fetchImpl, manifestUrl);
    if (manifest.version !== MAP_GEOMETRY_CACHE_VERSION) {
        throw new Error(`Unsupported map geometry cache version: ${manifest.version}`);
    }

    const boundaryLodManifests = manifest.lods || [];
    if (boundaryLodManifests.length === 0) {
        throw new Error('Map geometry cache does not define boundary LODs');
    }

    const assetBaseUrl = manifestUrl.slice(0, manifestUrl.lastIndexOf('/') + 1);
    const assets = manifest.assets || {};
    const [
        catalog,
        territoryIds,
        centerPositions,
        centerTerritoryIndexes,
        fillPositions,
        fillTerritoryIndexesByTriangle,
        boundaryLods,
        pickingBucketCache,
    ] = await Promise.all([
        fetchJson(fetchImpl, joinAssetUrl(assetBaseUrl, assets.territoryCatalog?.file)),
        fetchJson(fetchImpl, joinAssetUrl(assetBaseUrl, assets.territoryIds?.file)),
        fetchTypedArray(fetchImpl, joinAssetUrl(assetBaseUrl, assets.centerPositions?.file), Float32Array),
        fetchTypedArray(fetchImpl, joinAssetUrl(assetBaseUrl, assets.centerTerritoryIndexes?.file), Uint32Array),
        fetchTypedArray(fetchImpl, joinAssetUrl(assetBaseUrl, assets.fillPositions?.file), Float32Array),
        fetchTypedArray(fetchImpl, joinAssetUrl(assetBaseUrl, assets.fillTerritoryIndexesByTriangle?.file), Uint32Array),
        Promise.all(boundaryLodManifests.map(async (lod) => ({
            key: lod.key,
            label: lod.label,
            maxCameraDistance: lod.maxCameraDistance,
            minCameraDistance: lod.minCameraDistance,
            meta: lod.meta || {},
            positions: await fetchTypedArray(fetchImpl, joinAssetUrl(assetBaseUrl, lod.boundaryPositions?.file), Float32Array),
        }))),
        loadOptionalPickingBucketCache(fetchImpl, assetBaseUrl, assets.pickingBuckets),
    ]);
    const selectedBoundaryLod = selectMapGeometryBoundaryLod(boundaryLods);

    return {
        boundaryLods,
        boundaryPositions: selectedBoundaryLod.positions,
        catalog,
        centerPositions,
        centerTerritoryIds: decodeTerritoryIdsFromIndexes(centerTerritoryIndexes, territoryIds),
        fillPositions,
        fillTerritoryIdsByTriangle: decodeTerritoryIdsFromIndexes(fillTerritoryIndexesByTriangle, territoryIds),
        lodKey: selectedBoundaryLod.key,
        manifest,
        meta: {
            fill: manifest.meta?.fill || {},
            globe: selectedBoundaryLod.meta?.globe || {},
            picking: manifest.meta?.picking || {},
        },
        pickingBucketCache,
    };
}

export function selectMapGeometryBoundaryLod(boundaryLods, cameraDistance = 0) {
    const lods = Array.isArray(boundaryLods) ? boundaryLods : [];
    if (lods.length === 0) {
        return null;
    }

    return lods.find((lod) => (
        (lod.minCameraDistance === undefined || cameraDistance >= lod.minCameraDistance)
        && (lod.maxCameraDistance === undefined || cameraDistance < lod.maxCameraDistance)
    )) || lods[0];
}

export function decodeTerritoryIdsFromIndexes(indexes, territoryIds) {
    return Array.from(indexes, (territoryIndex) => {
        const territoryId = territoryIds[territoryIndex];
        if (!territoryId) {
            throw new Error(`Map geometry cache contains invalid territory index: ${territoryIndex}`);
        }

        return territoryId;
    });
}

function normalizeBasePath(basePath) {
    if (!basePath || basePath === '/') {
        return '';
    }

    return basePath.endsWith('/') ? basePath.slice(0, -1) : basePath;
}

async function fetchJson(fetchImpl, url) {
    const response = await fetchImpl(url, { cache: 'no-store' });
    if (!response.ok) {
        throw new Error(`${url} returned ${response.status} ${response.statusText}`);
    }

    return response.json();
}

async function fetchTypedArray(fetchImpl, url, TypedArrayConstructor) {
    const response = await fetchImpl(url, { cache: 'no-store' });
    if (!response.ok) {
        throw new Error(`${url} returned ${response.status} ${response.statusText}`);
    }

    return new TypedArrayConstructor(await response.arrayBuffer());
}

async function loadOptionalPickingBucketCache(fetchImpl, assetBaseUrl, pickingAsset) {
    if (!pickingAsset?.file) {
        return null;
    }

    try {
        return await fetchJson(fetchImpl, joinAssetUrl(assetBaseUrl, pickingAsset.file));
    } catch (error) {
        console.warn(`Map picking cache unavailable, falling back to runtime build: ${error.message}`);
        return null;
    }
}

function joinAssetUrl(baseUrl, file) {
    if (!file) {
        throw new Error('Map geometry cache manifest is missing an asset file');
    }

    return `${baseUrl}${file}`;
}
