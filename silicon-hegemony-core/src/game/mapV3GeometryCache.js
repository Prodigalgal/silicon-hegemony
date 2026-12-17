import { APP_BASE_PATH } from './mapDataSources.js';

export const MAP_V3_GEOMETRY_CACHE_VERSION = 1;
export const MAP_V3_GEOMETRY_MANIFEST_PATH = '/data/geometry-v3/manifest.json';

export function getMapV3GeometryManifestUrl(basePath = APP_BASE_PATH) {
    return `${normalizeBasePath(basePath)}${MAP_V3_GEOMETRY_MANIFEST_PATH}`;
}

/**
 * 加载 V3 平面多边形几何缓存（等距圆柱平面 xy）。
 *
 * 与 `loadMapGeometryOutlineCacheFromCatalog` 的区别：那份是**单位球面 xyz**（供 V2 球面地图），
 * V3 是等距圆柱平面，坐标系不同，必须用这份。
 *
 * 边界是**多档 LOD**：低缩放用粗档（约 1 像素容差，避免亚像素噪点堆成"密密麻麻"），
 * 放大后切精细档。填充只需要精细档一套（形状不随缩放变）。
 */
export async function loadMapV3GeometryCache({
    basePath = APP_BASE_PATH,
    fetchImpl = globalThis.fetch,
} = {}) {
    if (typeof fetchImpl !== 'function') {
        throw new Error('Map V3 geometry cache loader requires fetch');
    }

    const manifestUrl = getMapV3GeometryManifestUrl(basePath);
    const manifest = await fetchJson(fetchImpl, manifestUrl);
    if (manifest.version !== MAP_V3_GEOMETRY_CACHE_VERSION) {
        throw new Error(`Unsupported map v3 geometry cache version: ${manifest.version}`);
    }

    if (manifest.projection !== 'equirectangular-plane') {
        throw new Error(`Map v3 geometry cache projection mismatch: ${manifest.projection}`);
    }

    const assetBaseUrl = manifestUrl.slice(0, manifestUrl.lastIndexOf('/') + 1);
    const assets = manifest.assets || {};
    const lodManifests = Array.isArray(manifest.boundaryLods) ? manifest.boundaryLods : [];
    if (lodManifests.length === 0) {
        throw new Error('Map v3 geometry cache does not define boundary LODs');
    }

    const [fillPositions, fillTerritoryIndexes, territoryIds, ...lodPayloads] = await Promise.all([
        fetchTypedArray(fetchImpl, joinAssetUrl(assetBaseUrl, assets.fillPositions?.file), Float32Array),
        fetchTypedArray(fetchImpl, joinAssetUrl(assetBaseUrl, assets.fillTerritoryIndexes?.file), Uint32Array),
        fetchJson(fetchImpl, joinAssetUrl(assetBaseUrl, assets.territoryIds?.file)),
        ...lodManifests.map(async (lod) => {
            const lodAssets = assets[`boundary:${lod.key}`];
            if (!lodAssets) {
                throw new Error(`Map v3 geometry cache missing boundary LOD assets: ${lod.key}`);
            }
            const [positions, indexes] = await Promise.all([
                fetchTypedArray(fetchImpl, joinAssetUrl(assetBaseUrl, lodAssets.boundaryPositions?.file), Float32Array),
                fetchTypedArray(fetchImpl, joinAssetUrl(assetBaseUrl, lodAssets.boundaryTerritoryIndexes?.file), Uint32Array),
            ]);
            assertSegmentCountsMatch(positions, indexes, `boundary:${lod.key}`);
            return {
                key: lod.key,
                minZoomPercent: Number(lod.minZoomPercent) || 0,
                // 语义层级（coast/nation/province）与几何容差：供诊断与调试观察
                tiers: Array.isArray(lod.tiers) ? lod.tiers : [],
                toleranceDegrees: Number(lod.toleranceDegrees) || 0,
                positions,
                indexes,
                segmentCount: indexes.length,
            };
        }),
    ]);

    assertTriangleCountsMatch(fillPositions, fillTerritoryIndexes, 'fill');

    // 按 minZoomPercent 升序，运行时按当前缩放从后往前取第一个满足的档
    const boundaryLods = lodPayloads.sort((left, right) => left.minZoomPercent - right.minZoomPercent);

    return {
        assetBaseUrl,
        boundaryLods,
        fillPositions,
        fillTerritoryIndexes,
        manifest,
        planeHeight: manifest.planeHeight,
        planeWidth: manifest.planeWidth,
        projection: manifest.projection,
        territoryIds,
        triangleCount: fillTerritoryIndexes.length,
        version: manifest.version,
    };
}

/**
 * 按当前缩放挑选边界 LOD 档。缩放越大用越精细的档。
 */
export function selectMapV3BoundaryLod(boundaryLods, zoomPercent = 0) {
    const lods = Array.isArray(boundaryLods) ? boundaryLods : [];
    if (lods.length === 0) {
        return null;
    }

    let selected = lods[0];
    for (const lod of lods) {
        if (zoomPercent >= lod.minZoomPercent) {
            selected = lod;
        }
    }
    return selected;
}

function assertTriangleCountsMatch(positions, indexes, label) {
    const expected = indexes.length * 3 * 2;
    if (positions.length !== expected) {
        throw new Error(
            `Map v3 ${label} geometry mismatch: ${positions.length} position floats for ${indexes.length} triangles`,
        );
    }
}

function assertSegmentCountsMatch(positions, indexes, label) {
    const expected = indexes.length * 4;
    if (positions.length !== expected) {
        throw new Error(
            `Map v3 ${label} geometry mismatch: ${positions.length} position floats for ${indexes.length} segments`,
        );
    }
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

function joinAssetUrl(baseUrl, file) {
    if (!file) {
        throw new Error('Map v3 geometry manifest is missing an asset file');
    }

    return `${baseUrl}${file}`;
}
