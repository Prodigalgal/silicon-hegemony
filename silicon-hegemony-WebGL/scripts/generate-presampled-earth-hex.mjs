/**
 * @file generate-presampled-earth-hex.mjs
 * @description 离线预采样真实地球 GeoJSON -> 纯正六角格静态图集：
 *              1. public/data/earth-hex/world-catalog.json        (紧凑行政目录与邻接表)
 *              2. public/data/earth-hex/world-hex-map.json        (全球预采样 2,100+ 纯正六角格)
 *              3. public/data/earth-hex/countries-hex-atlas.json  (全部国家单国战区预采样六角格)
 *              4. public/data/earth-hex/manifest.json             (版本与统计清单)
 *
 * 运行方式：
 *   npm --prefix silicon-hegemony-WebGL run build:earth-hex
 */

import { mkdirSync, readFileSync, writeFileSync } from 'node:fs';
import { resolve } from 'node:path';
import { performance } from 'node:perf_hooks';
import { buildTerritoryCatalog } from '../../silicon-hegemony-core/src/game/territoryCatalog.js';
import { buildGeoCampaignMap } from '../../silicon-hegemony-core/src/game/campaignMap/campaignMapGeoAdapter.js';
import {
    EARTH_HEX_ATLAS_VERSION,
    clearPreSampledEarthHexAtlas,
    packEarthCatalog,
    packPreSampledEarthHexMap,
} from '../../silicon-hegemony-core/src/game/campaignMap/earthHexAtlas.js';

const ROOT_DIR = resolve(process.cwd());
const GEOJSON_PATH = resolve(ROOT_DIR, 'public/data/ne_10m_admin_1_states_provinces.geojson');
const OUT_DIR = resolve(ROOT_DIR, 'public/data/earth-hex');

const t0 = performance.now();
console.log(`[earth-hex] Reading source GeoJSON: ${GEOJSON_PATH}`);
const rawGeo = JSON.parse(readFileSync(GEOJSON_PATH, 'utf8'));

clearPreSampledEarthHexAtlas();
const catalog = buildTerritoryCatalog(rawGeo);
console.log(`[earth-hex] Built territory catalog: ${catalog.allTerritoryIds.length} admin-1 regions (${(performance.now() - t0).toFixed(0)} ms)`);

mkdirSync(OUT_DIR, { recursive: true });

// 1. 导出紧凑全球行政目录 (world-catalog.json)
const packedCatalog = packEarthCatalog(catalog);
const catalogJsonStr = JSON.stringify(packedCatalog);
writeFileSync(resolve(OUT_DIR, 'world-catalog.json'), catalogJsonStr, 'utf8');

// 2. 预采样全球世界地图 (world-hex-map.json)
const tWorld0 = performance.now();
const worldCampaignMap = buildGeoCampaignMap(catalog, { mapScope: 'WORLD' });
if (!worldCampaignMap || worldCampaignMap.tileShape !== 'hex') {
    throw new Error('Failed to sample global World Earth hex map');
}
const packedWorldMap = packPreSampledEarthHexMap(worldCampaignMap, {
    scope: 'WORLD',
    catalogRegionIds: catalog.allTerritoryIds,
});
const worldMapJsonStr = JSON.stringify(packedWorldMap);
writeFileSync(resolve(OUT_DIR, 'world-hex-map.json'), worldMapJsonStr, 'utf8');
console.log(
    `[earth-hex] Sampled WORLD: ${worldCampaignMap.tileCount} hexes covering ${worldCampaignMap.regionCount} regions `
    + `in ${(performance.now() - tWorld0).toFixed(0)} ms (${(worldMapJsonStr.length / 1024).toFixed(1)} KB)`,
);

// 3. 预采样所有拥有 >= 2 个行政区的国家战区 (countries-hex-atlas.json)
const tCountries0 = performance.now();
const idsByCountry = new Map();
catalog.allTerritoryIds.forEach((id) => {
    const cname = catalog.definitionsById[id]?.countryName;
    if (!cname) return;
    if (!idsByCountry.has(cname)) idsByCountry.set(cname, []);
    idsByCountry.get(cname).push(id);
});

const countryNames = [...idsByCountry.keys()].sort((a, b) => a.localeCompare(b));
const countriesByName = {};
let totalCountryHexes = 0;

for (const cname of countryNames) {
    const ids = idsByCountry.get(cname);
    if (!ids || ids.length === 0) continue;
    const countryMap = buildGeoCampaignMap(catalog, {
        mapScope: 'COUNTRY',
        countryName: cname,
        territoryIds: ids,
    });
    if (!countryMap || countryMap.tileShape !== 'hex' || countryMap.tileCount <= 0) continue;
    const packedCountry = packPreSampledEarthHexMap(countryMap, {
        scope: 'COUNTRY',
        countryName: cname,
    });
    if (packedCountry) {
        countriesByName[cname] = packedCountry;
        totalCountryHexes += packedCountry.tiles.length;
    }
}

const countriesAtlasPayload = {
    version: EARTH_HEX_ATLAS_VERSION,
    generatedAt: new Date().toISOString(),
    countryCount: Object.keys(countriesByName).length,
    countriesByName,
};
const countriesAtlasJsonStr = JSON.stringify(countriesAtlasPayload);
writeFileSync(resolve(OUT_DIR, 'countries-hex-atlas.json'), countriesAtlasJsonStr, 'utf8');
console.log(
    `[earth-hex] Sampled ${countriesAtlasPayload.countryCount} countries (${totalCountryHexes} total hexes) `
    + `in ${(performance.now() - tCountries0).toFixed(0)} ms (${(countriesAtlasJsonStr.length / 1024).toFixed(1)} KB)`,
);

// 4. 写出清单文件 (manifest.json)
const manifest = {
    version: EARTH_HEX_ATLAS_VERSION,
    generatedAt: new Date().toISOString(),
    sourceFile: 'ne_10m_admin_1_states_provinces.geojson',
    regionCount: catalog.allTerritoryIds.length,
    worldHexCount: worldCampaignMap.tileCount,
    countryCount: countriesAtlasPayload.countryCount,
    files: {
        catalog: { file: 'world-catalog.json', bytes: Buffer.byteLength(catalogJsonStr, 'utf8') },
        worldMap: { file: 'world-hex-map.json', bytes: Buffer.byteLength(worldMapJsonStr, 'utf8') },
        countriesAtlas: { file: 'countries-hex-atlas.json', bytes: Buffer.byteLength(countriesAtlasJsonStr, 'utf8') },
    },
};
writeFileSync(resolve(OUT_DIR, 'manifest.json'), JSON.stringify(manifest, null, 2), 'utf8');

console.log(
    `[earth-hex] Done in ${(performance.now() - t0).toFixed(0)} ms! `
    + `Total pre-sampled size: ${((manifest.files.catalog.bytes + manifest.files.worldMap.bytes + manifest.files.countriesAtlas.bytes) / 1024).toFixed(1)} KB `
    + `(vs 40,726.9 KB raw GeoJSON)`,
);
