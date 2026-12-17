import { getFactionEraIndex } from '../../eraCatalog.js';
import { CONTINUOUS_BIOME } from '../../sovereignty/terrain/terrainGrid.js';
import { WORLD_SITE_KINDS } from '../../sovereignty/worldSiteCatalog.js';
import { getGroundImpactSurface, IMPACT_KINDS, IMPACT_MATERIALS as M, IMPACT_SURFACES } from './projectileCatalog.js';

export function getGroundImpactMaterial(raster, x, y) {
    if (!raster?.width || !raster.height) return M.SOIL;
    const col = Math.max(0, Math.min(raster.width - 1, Math.floor(x * raster.width)));
    const row = Math.max(0, Math.min(raster.height - 1, Math.floor(y * raster.height)));
    const cell = row * raster.width + col;
    const biome = raster.biomeGrid?.[cell];
    if (raster.mountainMask?.[cell] || biome === CONTINUOUS_BIOME.MOUNTAINS || biome === CONTINUOUS_BIOME.URBAN) return M.STONE;
    if (biome === CONTINUOUS_BIOME.DESERT) return M.SAND;
    if (biome === CONTINUOUS_BIOME.SWAMP) return M.MUD;
    return M.SOIL;
}

export function emitGroundProjectileImpact(pool, index, raster, { duration = 0.65, radius = 0.0028 } = {}) {
    const x = pool.x[index];
    const y = pool.y[index];
    pool._emitProjectileImpact(index, getGroundImpactSurface(raster, x, y), {
        z: 0, duration, radius, material: getGroundImpactMaterial(raster, x, y),
    });
}

const EARLY_WOODEN_SITES = new Set([
    WORLD_SITE_KINDS.CITY, WORLD_SITE_KINDS.GRANARY, WORLD_SITE_KINDS.MATERIAL_WAREHOUSE,
    WORLD_SITE_KINDS.RESIDENTIAL_BLOCK, WORLD_SITE_KINDS.FORTIFICATION, WORLD_SITE_KINDS.NAVAL_BASE,
]);

export function getSiteImpactMaterial(site, state) {
    const kind = site?.kind;
    if (kind === WORLD_SITE_KINDS.FARMSTEAD || kind === WORLD_SITE_KINDS.TIMBER_BARRICADE) return M.WOOD;
    if (kind === WORLD_SITE_KINDS.SANDBAG_WALL || kind === WORLD_SITE_KINDS.SANDBAG_EMPLACEMENT) return M.SAND;
    if (kind === WORLD_SITE_KINDS.AA_MG_TURRET) return M.METAL;
    const era = getFactionEraIndex(state?.factions?.[site?.ownerFactionId], 3);
    if (era < 2 && EARLY_WOODEN_SITES.has(kind) && !(site.isCapital && era === 1)) return M.WOOD;
    return M.STONE;
}

export function emitSiteCollapse(pool, site, material, factionIdx) {
    pool?.spawnImpact({
        kind: IMPACT_KINDS.STRUCTURE_COLLAPSE,
        surface: IMPACT_SURFACES.STRUCTURE,
        material,
        factionIdx, x: site.planeX, y: site.planeY, z: 0,
        duration: 0.95, radius: 0.016,
    });
}
