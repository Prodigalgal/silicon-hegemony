import { APP_BASE_PATH } from './mapDataSources.js';

export const MAP_GEOMETRY_CACHE_VERSION = 1;
export const MAP_GEOMETRY_CACHE_MANIFEST_PATH = '/data/geometry/map-geometry-manifest.json';

export function getMapGeometryCacheManifestUrl(basePath = APP_BASE_PATH) {
    return `${normalizeBasePath(basePath)}${MAP_GEOMETRY_CACHE_MANIFEST_PATH}`;
}

export async function loadMapGeometryCatalogCache({
    basePath = APP_BASE_PATH,
    fetchImpl = globalThis.fetch,
} = {}) {
    const { assetBaseUrl, assets, manifest } = await loadMapGeometryManifest({ basePath, fetchImpl });
    const [catalog, territoryIds] = await Promise.all([
        fetchJson(fetchImpl, joinAssetUrl(assetBaseUrl, assets.territoryCatalog?.file)),
        fetchJson(fetchImpl, joinAssetUrl(assetBaseUrl, assets.territoryIds?.file)),
    ]);

    return {
        assetBaseUrl,
        catalog,
        loadStage: 'catalog',
        manifest,
        territoryIds,
    };
}

export async function loadMapGeometryCache({
    basePath = APP_BASE_PATH,
    fetchImpl = globalThis.fetch,
    legacyHeavyRenderCache = false,
} = {}) {
    return loadMapGeometryRenderCache({ basePath, fetchImpl, legacyHeavyRenderCache });
}

export async function loadMapGeometryOutlineCacheFromCatalog(catalogCache, {
    fetchImpl = globalThis.fetch,
    boundaryKeys = ['medium', 'low'],
} = {}) {
    if (typeof fetchImpl !== 'function') {
        throw new Error('Map geometry cache loader requires fetch');
    }

    const manifest = catalogCache?.manifest;
    if (!manifest) {
        throw new Error('Map geometry outline cache requires a loaded manifest');
    }

    const assetBaseUrl = catalogCache?.assetBaseUrl;
    if (!assetBaseUrl) {
        throw new Error('Map geometry outline cache requires an asset base URL');
    }

    const assets = manifest.assets || {};
    const boundaryLodManifests = selectBoundaryLodManifests(manifest.lods || [], boundaryKeys);
    if (boundaryLodManifests.length === 0) {
        throw new Error('Map geometry cache does not define outline boundary LODs');
    }

    const [
        centerPositions,
        centerTerritoryIndexes,
        boundaryLods,
        pickingBucketCache,
    ] = await Promise.all([
        fetchTypedArray(fetchImpl, joinAssetUrl(assetBaseUrl, assets.centerPositions?.file), Float32Array),
        fetchTypedArray(fetchImpl, joinAssetUrl(assetBaseUrl, assets.centerTerritoryIndexes?.file), Uint32Array),
        Promise.all(boundaryLodManifests.map((lod) => loadBoundaryLod(fetchImpl, assetBaseUrl, lod))),
        loadOptionalPickingBucketCache(fetchImpl, assetBaseUrl, assets.pickingBuckets),
    ]);
    const selectedBoundaryLod = selectMapGeometryBoundaryLod(boundaryLods);

    return {
        boundaryLods,
        boundaryPositions: selectedBoundaryLod.positions,
        catalog: catalogCache.catalog,
        centerPositions,
        centerTerritoryIds: decodeTerritoryIdsFromIndexes(centerTerritoryIndexes, catalogCache.territoryIds),
        loadStage: 'outline',
        lodKey: selectedBoundaryLod.key,
        manifest,
        meta: {
            globe: selectedBoundaryLod.meta?.globe || {},
            picking: manifest.meta?.picking || {},
        },
        pickingBucketCache,
    };
}

export async function loadMapGeometryRenderCache({
    basePath = APP_BASE_PATH,
    fetchImpl = globalThis.fetch,
    legacyHeavyRenderCache = false,
} = {}) {
    assertLegacyHeavyRenderCacheOptIn(legacyHeavyRenderCache);
    const catalogCache = await loadMapGeometryCatalogCache({ basePath, fetchImpl });
    return loadMapGeometryRenderCacheFromCatalog(catalogCache, { fetchImpl, legacyHeavyRenderCache });
}

export async function loadMapGeometryRenderCacheFromCatalog(catalogCache, {
    fetchImpl = globalThis.fetch,
    legacyHeavyRenderCache = false,
} = {}) {
    assertLegacyHeavyRenderCacheOptIn(legacyHeavyRenderCache);
    if (typeof fetchImpl !== 'function') {
        throw new Error('Map geometry cache loader requires fetch');
    }

    const manifest = catalogCache?.manifest;
    if (!manifest) {
        throw new Error('Map geometry render cache requires a loaded manifest');
    }

    const assetBaseUrl = catalogCache?.assetBaseUrl;
    if (!assetBaseUrl) {
        throw new Error('Map geometry render cache requires an asset base URL');
    }
    const boundaryLodManifests = manifest.lods || [];
    if (boundaryLodManifests.length === 0) {
        throw new Error('Map geometry cache does not define boundary LODs');
    }

    const assets = manifest.assets || {};
    const [
        centerPositions,
        centerTerritoryIndexes,
        fillPositions,
        fillTerritoryIndexesByTriangle,
        boundaryLods,
        pickingBucketCache,
    ] = await Promise.all([
        fetchTypedArray(fetchImpl, joinAssetUrl(assetBaseUrl, assets.centerPositions?.file), Float32Array),
        fetchTypedArray(fetchImpl, joinAssetUrl(assetBaseUrl, assets.centerTerritoryIndexes?.file), Uint32Array),
        fetchTypedArray(fetchImpl, joinAssetUrl(assetBaseUrl, assets.fillPositions?.file), Float32Array),
        fetchTypedArray(fetchImpl, joinAssetUrl(assetBaseUrl, assets.fillTerritoryIndexesByTriangle?.file), Uint32Array),
        Promise.all(boundaryLodManifests.map((lod) => loadBoundaryLod(fetchImpl, assetBaseUrl, lod))),
        loadOptionalPickingBucketCache(fetchImpl, assetBaseUrl, assets.pickingBuckets),
    ]);
    const selectedBoundaryLod = selectMapGeometryBoundaryLod(boundaryLods);

    return {
        boundaryLods,
        boundaryPositions: selectedBoundaryLod.positions,
        catalog: catalogCache.catalog,
        centerPositions,
        centerTerritoryIds: decodeTerritoryIdsFromIndexes(centerTerritoryIndexes, catalogCache.territoryIds),
        fillPositions,
        fillTerritoryIdsByTriangle: decodeTerritoryIdsFromIndexes(fillTerritoryIndexesByTriangle, catalogCache.territoryIds),
        loadStage: 'render',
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

function assertLegacyHeavyRenderCacheOptIn(legacyHeavyRenderCache) {
    if (legacyHeavyRenderCache === true) {
        return;
    }

    throw new Error(
        'Map geometry full render cache is legacy-only because it loads dense fill and high-boundary assets; '
            + 'pass legacyHeavyRenderCache: true from the legacy globe path.',
    );
}

async function loadMapGeometryManifest({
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

    return {
        assetBaseUrl: manifestUrl.slice(0, manifestUrl.lastIndexOf('/') + 1),
        assets: manifest.assets || {},
        manifest,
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

function selectBoundaryLodManifests(lods, boundaryKeys) {
    const keySet = new Set(boundaryKeys || []);
    return lods.filter((lod) => keySet.has(lod.key));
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

async function loadBoundaryLod(fetchImpl, assetBaseUrl, lod) {
    return {
        key: lod.key,
        label: lod.label,
        maxCameraDistance: lod.maxCameraDistance,
        minCameraDistance: lod.minCameraDistance,
        meta: lod.meta || {},
        positions: await fetchTypedArray(fetchImpl, joinAssetUrl(assetBaseUrl, lod.boundaryPositions?.file), Float32Array),
    };
}

function joinAssetUrl(baseUrl, file) {
    if (!file) {
        throw new Error('Map geometry cache manifest is missing an asset file');
    }

    return `${baseUrl}${file}`;
}
