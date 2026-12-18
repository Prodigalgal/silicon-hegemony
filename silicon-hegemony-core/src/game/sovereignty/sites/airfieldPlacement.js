import { getFactionEraIndex } from '../../eraCatalog.js';
import { METRES_PER_WORLD_UNIT, metresToWorld } from '../../physicalScale.js';
import { getBaseMapRaster } from '../sovereigntyRaster.js';
import { hasPhysicalWorldSiteBuilding, SANDTABLE_WORLD_H as H, SANDTABLE_WORLD_W as W, WORLD_SITE_KINDS as K } from '../worldSiteCatalog.js';
import {
    getAirfieldApronFootprint, getSiteFootprint, getSiteModelYaw, getSitePlacementFootprints, makeRectangularFootprint,
    siteFootprintOverlapsCell, siteFootprintsOverlap,
} from '../worldSiteGeometry.js';
import { getPreferredRunwayHeading, runwayForwardRoom } from './airfieldApronGeometry.js';
import { isMountainBuildingCell } from './sitePlacement.js';

const RUNWAY_LENGTHS = [240, 192, 152, 128];
const LONG_RUNWAY_LENGTHS = [420, 360, 300, ...RUNWAY_LENGTHS];
const HEAVY_RUNWAY_METRES = 329;
const RUNWAY_WIDTH = metresToWorld(28);
const SAFETY_MARGIN = metresToWorld(3.3);
const ANGLES = [0, 1, -1, 2, -2, 3, -3, 4, -4, 5, -5, 6].map((step) => step * Math.PI / 12);

function gradeSpreadOnDryLand(raster, footprint) {
    const { x, y, cos, sin, shape } = footprint;
    let rx = 0;
    let ry = 0;
    for (const corner of shape.corners) {
        rx = Math.max(rx, Math.abs(cos * corner.x + sin * corner.z) / W);
        ry = Math.max(ry, Math.abs(-sin * corner.x + cos * corner.z) / H);
    }
    if (x - rx < 0.018 || x + rx > 0.982 || y - ry < 0.018 || y + ry > 0.982) return Infinity;
    const { width, height, regionGrid, elevationGrid } = raster;
    const left = Math.floor((x - rx) * width);
    const right = Math.floor((x + rx) * width);
    const north = Math.floor((y - ry) * height);
    const south = Math.floor((y + ry) * height);
    const halfWidth = W / width * 0.5;
    const halfDepth = H / height * 0.5;
    let low = Infinity;
    let high = -Infinity;
    for (let row = north; row <= south; row += 1) {
        for (let col = left; col <= right; col += 1) {
            if (!siteFootprintOverlapsCell(footprint, (col + 0.5) / width, (row + 0.5) / height, halfWidth, halfDepth)) continue;
            const index = row * width + col;
            if (regionGrid[index] < 0 || isMountainBuildingCell(raster, index)) return Infinity;
            const elevation = elevationGrid?.[index] ?? 0;
            low = Math.min(low, elevation);
            high = Math.max(high, elevation);
        }
    }
    return high - low;
}

export function findAirfieldRunway(site, campaignMap, sitesById, factions, { initialLayout = false } = {}) {
    const raster = getBaseMapRaster(campaignMap);
    if (!raster) return null;
    const eraIndex = getFactionEraIndex(factions?.[site.ownerFactionId], 3);
    const nearby = getSitePlacementFootprints(site, { campaignMap, eraIndex });
    const lengths = eraIndex >= 3 && !initialLayout ? LONG_RUNWAY_LENGTHS : RUNWAY_LENGTHS;
    const reach = metresToWorld(130 + lengths[0] * 0.74);
    for (const other of Object.values(sitesById)) {
        if (!hasPhysicalWorldSiteBuilding(other) || other.id === site.id || other.kind === K.LANDMINE || other.kind === K.FARMLAND) continue;
        const dx = (other.planeX - site.planeX) * W;
        const dz = (other.planeY - site.planeY) * H;
        if (dx * dx + dz * dz > reach * reach && !other.runway) continue;
        const eraIndex = getFactionEraIndex(factions?.[other.ownerFactionId], 3);
        nearby.push(...getSitePlacementFootprints(other, { campaignMap, eraIndex }));
    }
    const baseYaw = getSiteModelYaw(site, campaignMap);
    let usableRunway = null;
    for (const lengthMetres of lengths) {
        const length = metresToWorld(lengthMetres);
        let best = null;
        let cost = Infinity;
        const candidates = [];
        for (const sideDistanceMetres of [38, 53, 71, 89, 108, 128]) {
            const sideDistance = metresToWorld(sideDistanceMetres);
            for (const angle of ANGLES) {
                const yaw = baseYaw + angle;
                const sin = Math.sin(yaw);
                const cos = Math.cos(yaw);
                for (const side of [-sideDistance, sideDistance]) {
                    for (const along of [0, length * 0.22, -length * 0.22]) {
                        const x = site.planeX + (cos * along + sin * side) / W;
                        const y = site.planeY + (-sin * along + cos * side) / H;
                        const footprint = makeRectangularFootprint(x, y, length + 2 * SAFETY_MARGIN, RUNWAY_WIDTH + 2 * SAFETY_MARGIN, yaw);
                        if (nearby.some((other) => siteFootprintsOverlap(other, footprint, SAFETY_MARGIN))) continue;
                        const spread = gradeSpreadOnDryLand(raster, footprint);
                        const score = spread * 170 + sideDistanceMetres + Math.abs(along) * 9 + Math.abs(angle) * 2;
                        if (score < cost) {
                            cost = score;
                            best = { x, y, yaw, length, width: RUNWAY_WIDTH };
                        }
                        if (!initialLayout && Number.isFinite(score)) candidates.push({ x, y, yaw, score });
                    }
                }
            }
            if (initialLayout && best && cost <= sideDistanceMetres + 16) break;
        }
        if (!best) continue;
        if (initialLayout) return best;
        const layout = selectRunwayApron(site, campaignMap, sitesById, factions, length, candidates);
        if (layout?.apron.bays >= 2 && (lengthMetres < HEAVY_RUNWAY_METRES || layout.apron.size === 'heavy')) return layout;
        usableRunway ??= layout ?? { ...best, apron: null };
        if (lengthMetres >= HEAVY_RUNWAY_METRES && usableRunway.length >= metresToWorld(HEAVY_RUNWAY_METRES)) continue;
        return usableRunway;
    }
    return usableRunway;
}

function selectRunwayApron(site, campaignMap, sites, factions, length, candidates) {
    let fallback = null;
    candidates.sort((a, b) => a.score - b.score);
    for (const { x, y, yaw } of candidates.slice(0, 32)) {
        const runway = { x, y, yaw, length, width: RUNWAY_WIDTH };
        const apron = findAirfieldApron({ ...site, runway }, campaignMap, sites, factions);
        if (!apron) continue;
        const layout = { ...runway, apron };
        if (apron.bays >= 2 && (length < metresToWorld(HEAVY_RUNWAY_METRES) || apron.size === 'heavy')) return layout;
        fallback ??= layout;
    }
    return fallback;
}

export function findAirfieldApron(site, campaignMap, sitesById, factions) {
    const raster = getBaseMapRaster(campaignMap);
    if (!raster || !site.runway) return null;
    const obstacles = [];
    for (const other of Object.values(sitesById)) {
        if (other.id === site.id || !hasPhysicalWorldSiteBuilding(other) || other.kind === K.LANDMINE || other.kind === K.FARMLAND) continue;
        const eraIndex = getFactionEraIndex(factions?.[other.ownerFactionId], 3);
        obstacles.push(...getSitePlacementFootprints(other, { campaignMap, eraIndex }));
    }
    const own = getSiteFootprint(site, {
        campaignMap,
        eraIndex: getFactionEraIndex(factions?.[site.ownerFactionId], 3),
        reserveAirfieldLand: true,
    });
    if (own) obstacles.push(own);
    const { runway } = site;
    const length = runway.length * METRES_PER_WORLD_UNIT;
    const sizes = length >= HEAVY_RUNWAY_METRES ? ['heavy', 'light'] : ['light'];
    const reverse = Math.abs(getPreferredRunwayHeading(runway) - runway.yaw - Math.PI / 2) > 1;
    for (const size of sizes) {
        const capacity = size === 'heavy' ? 4 : length >= 190 ? 4 : 2;
        for (let bays = capacity; bays >= 1; bays -= 1) {
            let best = null;
            let cost = Infinity;
            for (const reversed of [reverse, !reverse]) {
                const heading = runway.yaw + Math.PI / 2 + (reversed ? Math.PI : 0);
                const required = length / 2 + (size === 'heavy' ? 510 : 314);
                if (runwayForwardRoom(runway, heading) < required) continue;
                for (const side of [1, -1]) {
                    const apron = { bays, side, reverse: reversed, size };
                    const footprint = getAirfieldApronFootprint({ ...site, runway: { ...runway, apron } }, 1.5);
                    if (obstacles.some((other) => siteFootprintsOverlap(other, footprint, SAFETY_MARGIN))) continue;
                    const spread = gradeSpreadOnDryLand(raster, footprint);
                    const score = spread + (reversed === reverse ? 0 : 0.16);
                    if (score < cost) { best = apron; cost = score; }
                }
            }
            if (best) return best;
        }
    }
    return null;
}

export const AIRFIELD_LAYOUT_VERSION = 2;

export function planWorldSiteRunways(worldSites, campaignMap, factions, { withAprons = false } = {}) {
    for (const site of Object.values(worldSites.byId)) {
        if (site?.kind === K.AIRBASE && site.status !== 'ruined' && site.runway === undefined) {
            site.runway = findAirfieldRunway(site, campaignMap, worldSites.byId, factions, { initialLayout: true });
        }
    }
    if (withAprons) {
        for (const site of Object.values(worldSites.byId)) {
            if (site.kind !== K.AIRBASE || !site.runway || site.runway.apron !== undefined || site.status === 'ruined') continue;
            const apron = findAirfieldApron(site, campaignMap, worldSites.byId, factions);
            site.runway = { ...site.runway, apron };
        }
    }
    worldSites.airfieldLayoutVersion = withAprons ? AIRFIELD_LAYOUT_VERSION : 1;
    return worldSites;
}
