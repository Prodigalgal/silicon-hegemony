import { createHash } from 'node:crypto';
import { mkdir, readFile, writeFile } from 'node:fs/promises';
import path from 'node:path';
import { buildTerritoryCatalog } from '@silicon-hegemony/core/game/territoryCatalog.js';
import { buildGpuGlobeGeometry } from '../src/three/globeGeometry.js';
import { buildStableGlobeFillGeometry } from '../src/three/globeFillPreprocess.js';
import {
    PICKING_INDEX_CACHE_SCHEMA_VERSION,
    buildGlobePickingIndex,
    serializeGlobePickingBucketCache,
} from '../src/three/globePickingIndex.js';

const CACHE_VERSION = 1;
const SOURCE_FILE = path.join(process.cwd(), 'public', 'data', 'ne_10m_admin_1_states_provinces.geojson');
const OUTPUT_DIR = path.join(process.cwd(), 'public', 'data', 'geometry');
const BOUNDARY_LOD_CONFIGS = [
    {
        key: 'high',
        label: 'High precision close zoom boundary geometry',
        targetMaxBoundaryVertices: 900000,
        maxCameraDistance: 2.2,
    },
    {
        key: 'medium',
        label: 'Medium precision mid zoom boundary geometry',
        targetMaxBoundaryVertices: 320000,
        minCameraDistance: 2.2,
        maxCameraDistance: 3.6,
    },
    {
        key: 'low',
        label: 'Low precision far zoom boundary geometry',
        targetMaxBoundaryVertices: 120000,
        minCameraDistance: 3.6,
    },
];

async function main() {
    const sourceText = await readFile(SOURCE_FILE, 'utf8');
    const sourceHash = createHash('sha256').update(sourceText).digest('hex');
    const featureCollection = JSON.parse(sourceText);
    const territoryCatalog = buildTerritoryCatalog(featureCollection);
    const highGlobeGeometry = buildGpuGlobeGeometry(territoryCatalog, {
        targetMaxBoundaryVertices: BOUNDARY_LOD_CONFIGS[0].targetMaxBoundaryVertices,
    });
    const fillGeometry = buildStableGlobeFillGeometry(territoryCatalog);
    const pickingStartedAt = Date.now();
    const pickingIndex = buildGlobePickingIndex(territoryCatalog);
    const serializedPickingBucketCache = serializeGlobePickingBucketCache(pickingIndex);
    const pickingBuildDurationMs = Date.now() - pickingStartedAt;
    const territoryIds = territoryCatalog.allTerritoryIds;
    const territoryIndexById = new Map(territoryIds.map((territoryId, index) => [territoryId, index]));
    const centerTerritoryIndexes = encodeTerritoryIndexes(highGlobeGeometry.centerTerritoryIds, territoryIndexById);
    const fillTerritoryIndexesByTriangle = encodeTerritoryIndexes(fillGeometry.territoryIdsByTriangle, territoryIndexById);

    await mkdir(OUTPUT_DIR, { recursive: true });
    await writeFloat32Array('center-positions.f32.bin', highGlobeGeometry.centerPositions);
    await writeFloat32Array('fill-positions.f32.bin', fillGeometry.positions);
    await writeUint32Array('center-territory-indexes.u32.bin', centerTerritoryIndexes);
    await writeUint32Array('fill-territory-indexes.u32.bin', fillTerritoryIndexesByTriangle);
    await writeFile(path.join(OUTPUT_DIR, 'territory-ids.json'), `${JSON.stringify(territoryIds)}\n`, 'utf8');
    await writeFile(path.join(OUTPUT_DIR, 'picking-buckets.json'), `${JSON.stringify(serializedPickingBucketCache)}\n`, 'utf8');
    await writeFile(path.join(OUTPUT_DIR, 'territory-catalog.json'), `${JSON.stringify({
        adjacencyById: territoryCatalog.adjacencyById,
        allTerritoryIds: territoryCatalog.allTerritoryIds,
        connectedTerritoryIds: territoryCatalog.connectedTerritoryIds,
        definitionsById: territoryCatalog.definitionsById,
    })}\n`, 'utf8');

    const boundaryLods = [];
    for (const lodConfig of BOUNDARY_LOD_CONFIGS) {
        const globeGeometry = lodConfig.key === 'high'
            ? highGlobeGeometry
            : buildGpuGlobeGeometry(territoryCatalog, {
                targetMaxBoundaryVertices: lodConfig.targetMaxBoundaryVertices,
            });
        const file = `boundary-positions-${lodConfig.key}.f32.bin`;

        await writeFloat32Array(file, globeGeometry.boundaryPositions);
        boundaryLods.push({
            key: lodConfig.key,
            label: lodConfig.label,
            maxCameraDistance: lodConfig.maxCameraDistance,
            minCameraDistance: lodConfig.minCameraDistance,
            boundaryPositions: createBinaryAsset(file, 'Float32Array', 3, globeGeometry.boundaryPositions),
            meta: {
                globe: globeGeometry.meta,
            },
        });
    }

    const manifest = {
        version: CACHE_VERSION,
        generatedAt: new Date().toISOString(),
        source: {
            file: '../ne_10m_admin_1_states_provinces.geojson',
            sha256: sourceHash,
            featureCount: featureCollection.features?.length || 0,
        },
        assets: {
            territoryCatalog: createJsonAsset('territory-catalog.json', territoryIds.length),
            territoryIds: createJsonAsset('territory-ids.json', territoryIds.length),
            centerPositions: createBinaryAsset('center-positions.f32.bin', 'Float32Array', 3, highGlobeGeometry.centerPositions),
            centerTerritoryIndexes: createBinaryAsset('center-territory-indexes.u32.bin', 'Uint32Array', 1, centerTerritoryIndexes),
            fillPositions: createBinaryAsset('fill-positions.f32.bin', 'Float32Array', 3, fillGeometry.positions),
            fillTerritoryIndexesByTriangle: createBinaryAsset('fill-territory-indexes.u32.bin', 'Uint32Array', 1, fillTerritoryIndexesByTriangle),
            pickingBuckets: createJsonAsset('picking-buckets.json', serializedPickingBucketCache.buckets.length, {
                bucketCount: serializedPickingBucketCache.buckets.length,
                bucketSizeDegrees: serializedPickingBucketCache.bucketSizeDegrees,
                polygonCount: serializedPickingBucketCache.polygonKeys.length,
                schemaVersion: PICKING_INDEX_CACHE_SCHEMA_VERSION,
            }),
        },
        lods: boundaryLods,
        meta: {
            fill: fillGeometry.meta,
            picking: {
                bucketCacheBytes: Buffer.byteLength(JSON.stringify(serializedPickingBucketCache)),
                bucketCount: serializedPickingBucketCache.buckets.length,
                bucketSizeDegrees: serializedPickingBucketCache.bucketSizeDegrees,
                buildDurationMs: pickingBuildDurationMs,
                polygonCount: serializedPickingBucketCache.polygonKeys.length,
                schemaVersion: PICKING_INDEX_CACHE_SCHEMA_VERSION,
            },
        },
    };

    await writeFile(path.join(OUTPUT_DIR, 'map-geometry-manifest.json'), `${JSON.stringify(manifest, null, 2)}\n`, 'utf8');

    console.log(`Built map geometry cache in ${OUTPUT_DIR}`);
    boundaryLods.forEach((lod) => {
        console.log(`${lod.key} boundary vertices: ${lod.boundaryPositions.count}`);
    });
    console.log(`Fill triangles: ${fillGeometry.territoryIdsByTriangle.length}`);
    console.log(`Picking polygons: ${serializedPickingBucketCache.polygonKeys.length}`);
    console.log(`Picking buckets: ${serializedPickingBucketCache.buckets.length}`);
}

function encodeTerritoryIndexes(territoryIds, territoryIndexById) {
    const indexes = new Uint32Array(territoryIds.length);

    territoryIds.forEach((territoryId, index) => {
        const territoryIndex = territoryIndexById.get(territoryId);
        if (!Number.isInteger(territoryIndex)) {
            throw new Error(`Unknown territory id in geometry cache: ${territoryId}`);
        }

        indexes[index] = territoryIndex;
    });

    return indexes;
}

async function writeFloat32Array(fileName, array) {
    await writeBinaryArray(fileName, array);
}

async function writeUint32Array(fileName, array) {
    await writeBinaryArray(fileName, array);
}

async function writeBinaryArray(fileName, array) {
    const buffer = Buffer.from(array.buffer, array.byteOffset, array.byteLength);
    await writeFile(path.join(OUTPUT_DIR, fileName), buffer);
}

function createBinaryAsset(file, type, itemSize, array) {
    return {
        byteLength: array.byteLength,
        count: array.length / itemSize,
        file,
        itemSize,
        type,
    };
}

function createJsonAsset(file, count, extra = {}) {
    return {
        count,
        file,
        type: 'json',
        ...extra,
    };
}

main().catch((error) => {
    console.error(error);
    process.exitCode = 1;
});
