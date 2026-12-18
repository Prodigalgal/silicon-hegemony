import { computeWaterfrontFacingYaw } from '../battlefield/continuousPathfinding.js';
import { FIELD_COVER_PROFILES } from '../battlefield/fieldCoverProfiles.js';
import { SANDTABLE_WORLD_H, SANDTABLE_WORLD_W, WORLD_SITE_KINDS } from './worldSiteCatalog.js';
import { metresToWorld } from '../physicalScale.js';
import { AIRBASE_MODEL_SCALE, getSiteExpansionSteps, INDUSTRY_SITE_MODEL_DIMENSIONS, SITE_MODEL_DIMENSIONS } from './siteDimensions.js';
import { apronPavingRectangle, getAirfieldApron } from './sites/airfieldApronGeometry.js';

// 自带站点模型 natural 槽的水平投影凸轮廓，按逆时针顺序记录。
// 资产回归测试直接对比原始顶点，避免素材更新时碰撞和占地尺寸漂移。
const MODEL_OUTLINES = {
    ...Object.fromEntries(Object.keys(INDUSTRY_SITE_MODEL_DIMENSIONS).map((kind) => [
        `site.${kind}`, [[-0.5, -0.36], [0.5, -0.36], [0.5, 0.36], [-0.5, 0.36]],
    ])),
    'site.capital.primitive': [[-1.04, 0], [-0.90067, -0.52], [-0.52, -0.90067], [0, -1.04], [0.52, -0.90067], [0.90067, -0.52], [1.04, 0], [0.90067, 0.52], [0.52, 0.90067], [0, 1.04], [-0.52, 0.90067], [-0.90067, 0.52]],
    'site.capital.classical': [[-0.77, -0.56], [-0.70849, -0.70849], [-0.56, -0.77], [0.56, -0.77], [0.70849, -0.70849], [0.77, -0.56], [0.77, 0.56], [0.70849, 0.70849], [0.56, 0.77], [-0.56, 0.77], [-0.70849, 0.70849], [-0.77, 0.56]],
    'site.capital.modern': [[-1.14, 0], [-0.8061, -0.8061], [0, -1.14], [0.8061, -0.8061], [1.14, 0], [0.8061, 0.8061], [0, 1.14], [-0.8061, 0.8061]],
    'site.capital.silicon': [[-0.98727, -0.57], [0, -1.14], [0.98727, -0.57], [0.98727, 0.57], [0, 1.14], [-0.98727, 0.57]],
    'site.town.ancient': [[-0.84, 0], [-0.59397, -0.59397], [0, -0.84], [0.59397, -0.59397], [0.84, 0], [0.59397, 0.59397], [0, 0.84], [-0.59397, 0.59397]],
    'site.town.modern': [[-0.9, 0], [-0.6364, -0.6364], [0, -0.9], [0.6364, -0.6364], [0.9, 0], [0.6364, 0.6364], [0, 0.9], [-0.6364, 0.6364]],
    'site.town.silicon': [[-0.7621, -0.44], [0, -0.88], [0.7621, -0.44], [0.7621, 0.44], [0, 0.88], [-0.7621, 0.44]],
    'site.farmstead.ancient': [[-0.51, -0.49], [0.51, -0.49], [0.51, 0.49], [-0.51, 0.49]],
    'site.farmstead.silicon': [[-0.48, -0.46], [0.48, -0.46], [0.48, 0.46], [-0.48, 0.46]],
    'site.granary.ancient': [[-0.40825, -0.09416], [-0.4, -0.28], [0.4, -0.28], [0.4, 0.28], [0.09, 0.285], [-0.05, 0.285], [-0.4, 0.28], [-0.40825, 0.05416]],
    'site.granary.modern': [[-0.43, -0.27], [0.43, -0.27], [0.43, 0.27], [-0.43, 0.27]],
    'site.warehouse.ancient': [[-0.43, -0.33], [0.43, -0.33], [0.43, 0.33], [-0.43, 0.33]],
    'site.warehouse.modern': [[-0.45, -0.34], [0.2778, -0.3978], [0.45, -0.34], [0.45, 0.34], [-0.45, 0.34]],
    'site.residential.ancient': [[-0.58966, -0.19159], [-0.36443, -0.50159], [0, -0.62], [0.36443, -0.50159], [0.58966, -0.19159], [0.58966, 0.19159], [0.36443, 0.50159], [0, 0.62], [-0.36443, 0.50159], [-0.58966, 0.19159]],
    'site.residential.modern': [[-0.44, -0.36], [0.44, -0.36], [0.44, 0.36], [-0.44, 0.36]],
    'site.residential.silicon': [[-0.46765, -0.27], [0, -0.54], [0.46765, -0.27], [0.46765, 0.27], [0, 0.54], [-0.46765, 0.27]],
    'site.fort.ancient': [[-0.56, 0], [-0.39598, -0.39598], [0, -0.56], [0.39598, -0.39598], [0.56, 0], [0.39598, 0.39598], [0, 0.56], [-0.39598, 0.39598]],
    'site.fort.modern': [[-0.64, 0], [-0.45255, -0.45255], [0, -0.64], [0.45255, -0.45255], [0.64, 0], [0.45255, 0.45255], [0, 0.64], [-0.45255, 0.45255]],
    'site.fort.silicon': [[-0.55426, -0.32], [0, -0.64], [0.55426, -0.32], [0.55426, 0.32], [0, 0.64], [-0.55426, 0.32]],
    ...Object.fromEntries(Object.entries(FIELD_COVER_PROFILES).map(([kind, { width, depth }]) => {
        const x = width / 2;
        const z = depth / 2;
        return [`site.${kind}`, [[-x, -z], [x, -z], [x, z], [-x, z]]];
    })),
    'site.barracks': [[-0.46, -0.39], [0.46, -0.39], [0.46, 0.39], [-0.46, 0.39]],
    'site.mil_factory': [[-0.47, -0.37], [0.47, -0.37], [0.47, 0.37], [-0.47, 0.37]],
    'site.civ_factory': [[-0.43, -0.35], [0.43, -0.35], [0.43, 0.35], [-0.43, 0.35]],
    'site.ammo_depot': [[-0.43, -0.34], [0.43, -0.34], [0.43, 0.34], [-0.43, 0.34]],
    'site.fuel_depot': [[-0.44, -0.33], [0.44, -0.33], [0.44, 0.33], [-0.44, 0.33]],
    'site.supply_depot': [[-0.42, -0.34], [0.42, -0.34], [0.42, 0.34], [-0.42, 0.34]],
    'site.airbase': [[-0.66, -0.09], [-0.46, -0.42], [-0.02, -0.42], [0.32, -0.37], [0.41192, -0.33192], [0.66, -0.09], [0.66, 0.25], [-0.66, 0.25]],
    'site.naval_base.ancient': [[-0.51, -0.35], [-0.01, -0.35], [0.68, -0.204], [0.76, -0.185], [0.76, 0.065], [0.54, 0.285], [-0.01, 0.35], [-0.51, 0.35]],
    'site.naval_base': [[-0.48, -0.34], [0, -0.34], [0.7, -0.24], [0.7, 0.25], [0, 0.34], [-0.48, 0.34]],
    'site.server_node': [[-0.44, 0], [-0.31113, -0.31113], [0, -0.44], [0.31113, -0.31113], [0.44, 0], [0.31113, 0.31113], [0, 0.44], [-0.31113, 0.31113]],
    'site.missile_silo': [[-0.54, 0], [-0.38184, -0.38184], [0, -0.54], [0.38184, -0.38184], [0.54, 0], [0.38184, 0.38184], [0, 0.54], [-0.38184, 0.38184]],
    'site.air_defense_sam': [[-0.47631, -0.275], [0, -0.55], [0.47631, -0.275], [0.47631, 0.275], [0, 0.55], [-0.47631, 0.275]],
    'site.aa_mg_turret': [[-0.5, 0], [-0.35355, -0.35355], [0, -0.5], [0.35355, -0.35355], [0.5, 0], [0.35355, 0.35355], [0, 0.5], [-0.35355, 0.35355]],
    'site.motor_pool': [[-0.48, -0.43], [0.48, -0.43], [0.48, 0.43], [-0.48, 0.43]],
    'site.hospital': [[-0.55, -0.45], [0.55, -0.45], [0.55, 0.45], [-0.55, 0.45]],
    'site.repair_workshop': [[-0.58, -0.45], [0.58, -0.45], [0.58, 0.45], [-0.58, 0.45]],
    'site.farmland': [[-0.47, -0.44], [0.47, -0.44], [0.47, 0.44], [-0.47, 0.44]],
    'site.landmine': [[-0.28, -0.28], [0.28, -0.28], [0.28, 0.28], [-0.28, 0.28]],
    'site.ruin_rubble': [[-0.39, -0.33], [0.39, -0.33], [0.39, 0.33], [-0.39, 0.33]],
};

function makeFootprintShape(polygon) {
    const xs = polygon.map(([x]) => x);
    const zs = polygon.map(([, z]) => z);
    const offsetX = (Math.min(...xs) + Math.max(...xs)) * 0.5;
    const offsetZ = (Math.min(...zs) + Math.max(...zs)) * 0.5;
    const corners = polygon.map(([x, z]) => ({ x: x - offsetX, z: z - offsetZ }));
    const edges = corners.map((corner, index) => {
        const next = corners[(index + 1) % corners.length];
        const dx = next.x - corner.x;
        const dz = next.z - corner.z;
        const len = Math.hypot(dx, dz);
        const tx = dx / len;
        const tz = dz / len;
        return { ...corner, tx, tz, nx: tz, nz: -tx, len };
    });
    const radius = Math.max(...corners.map((corner) => Math.hypot(corner.x, corner.z)));
    const authoredSpan = Math.max(Math.max(...xs) - Math.min(...xs), Math.max(...zs) - Math.min(...zs));
    return { offsetX, offsetZ, corners, edges, radius, authoredSpan };
}

const FOOTPRINT_SHAPES = new Map(Object.entries(MODEL_OUTLINES).map(([id, polygon]) => {
    const shape = makeFootprintShape(polygon);
    const [span, height, authoredHeight] = SITE_MODEL_DIMENSIONS[id];
    return [id, {
        ...shape,
        scale: metresToWorld(span) / shape.authoredSpan,
        scaleY: metresToWorld(height) / authoredHeight,
        height: metresToWorld(height),
    }];
}));

// Aprons, the runway and cultivated ground are part of the lot. The solid
// pieces use authored dimensions so a street can pass through the open area.
const ROAD_OBSTACLE_PARTS = Object.fromEntries(Object.entries({
    'site.airbase': [[-0.46, -0.42, -0.02, -0.06], [0.22, -0.34, 0.42, -0.14]],
    'site.motor_pool': [[0.27, -0.30, 0.45, -0.10], [-0.43, -0.37, 0.23, -0.33],
        [-0.43, -0.14, -0.39, -0.10], [0.19, -0.14, 0.23, -0.10]],
    'site.farmstead.ancient': [[0.11, -0.35, 0.45, -0.045], [0.09, -0.01, 0.39, 0.29],
        [-0.475, -0.45, -0.445, 0.45], [-0.47, 0.445, 0.47, 0.475]],
    'site.farmstead.silicon': [[-0.41, -0.36, 0.13, 0.36], [0.17, -0.29, 0.43, -0.03], [0.17, 0.05, 0.43, 0.31]],
}).map(([id, rects]) => [id, rects.map(([x0, z0, x1, z1]) => makeFootprintShape([
    [x0, z0], [x1, z0], [x1, z1], [x0, z1],
]))]));

const MODEL_BY_KIND = {
    military_factory: 'site.mil_factory',
    civilian_factory: 'site.civ_factory',
    propaganda_tower: 'site.server_node',
    air_defense_site: 'site.air_defense_sam',
};

function siteModelId(site, eraIndex) {
    if (site.status === 'ruined') return 'site.ruin_rubble';
    const ancient = eraIndex < 2;
    const silicon = eraIndex >= 4;
    switch (site.kind) {
        case WORLD_SITE_KINDS.CITY:
            if (site.isCapital) {
                if (eraIndex === 0) return 'site.capital.primitive';
                if (eraIndex === 1) return 'site.capital.classical';
                return silicon ? 'site.capital.silicon' : 'site.capital.modern';
            }
            return ancient ? 'site.town.ancient' : (silicon ? 'site.town.silicon' : 'site.town.modern');
        case WORLD_SITE_KINDS.FARMSTEAD:
            return silicon ? 'site.farmstead.silicon' : 'site.farmstead.ancient';
        case WORLD_SITE_KINDS.GRANARY:
            return ancient ? 'site.granary.ancient' : 'site.granary.modern';
        case WORLD_SITE_KINDS.MATERIAL_WAREHOUSE:
            return ancient ? 'site.warehouse.ancient' : 'site.warehouse.modern';
        case WORLD_SITE_KINDS.RESIDENTIAL_BLOCK:
            return ancient ? 'site.residential.ancient' : (silicon ? 'site.residential.silicon' : 'site.residential.modern');
        case WORLD_SITE_KINDS.FORTIFICATION:
            return ancient ? 'site.fort.ancient' : (silicon ? 'site.fort.silicon' : 'site.fort.modern');
        case WORLD_SITE_KINDS.NAVAL_BASE:
            return ancient ? 'site.naval_base.ancient' : 'site.naval_base';
        default:
            return MODEL_BY_KIND[site.kind] ?? `site.${site.kind}`;
    }
}

export function isDenseSiteWorld(campaignMap) {
    const count = campaignMap?.regionCount ?? campaignMap?.regionIds?.length;
    return (count ?? Object.keys(campaignMap?.regionsById ?? {}).length) > 260;
}

export function hashSiteModelId(site) {
    const text = String(site?.id || `${Math.round((site?.planeX || 0) * 10000)}:${Math.round((site?.planeY || 0) * 10000)}`);
    let hash = 2166136261;
    for (let index = 0; index < text.length; index += 1) {
        hash ^= text.charCodeAt(index);
        hash = Math.imul(hash, 16777619);
    }
    return hash >>> 0;
}

export function getSiteModelYaw(site, campaignMap) {
    if (site?.kind === WORLD_SITE_KINDS.NAVAL_BASE) {
        if (Number.isFinite(site.waterYaw)) return site.waterYaw;
        return computeWaterfrontFacingYaw(campaignMap, site.planeX, site.planeY);
    }
    if (Number.isFinite(site?.modelYaw)) return site.modelYaw;
    return ((hashSiteModelId(site) % 3600) / 3600) * Math.PI * 2;
}

export function getSiteModelMetrics(site, eraIndex = 3) {
    if (!site) return null;
    const shape = FOOTPRINT_SHAPES.get(siteModelId(site, eraIndex));
    const steps = getSiteExpansionSteps(site);
    if (!shape || steps === 0) return shape;
    const groundGrowth = 1 + steps * 0.10;
    const heightGrowth = 1 + steps * 0.075;
    return { ...shape, scale: shape.scale * groundGrowth,
        scaleY: shape.scaleY * heightGrowth, height: shape.height * heightGrowth };
}

export function getSiteModelScale(site) {
    return getSiteModelMetrics(site)?.scale ?? 0.66;
}

export function getSiteModelOffsetX(site, scale) {
    return site?.kind === WORLD_SITE_KINDS.NAVAL_BASE ? 0.56 * scale : 0;
}

export function getSiteFootprint(site, {
    campaignMap = null,
    eraIndex = 3,
    reserveAirfieldLand = false,
} = {}) {
    if (!site) return null;
    const shape = getSiteModelMetrics(site, eraIndex);
    if (!shape) return null;
    const { scaleY, height } = shape;
    // Keep the airport's existing planning clearance around the smaller buildings.
    const scale = reserveAirfieldLand && site.kind === WORLD_SITE_KINDS.AIRBASE && site.status !== 'ruined'
        ? shape.scale / AIRBASE_MODEL_SCALE : shape.scale;
    const yaw = getSiteModelYaw(site, campaignMap);
    const offsetX = shape.offsetX * scale + getSiteModelOffsetX(site, scale);
    const offsetZ = shape.offsetZ * scale;
    const cos = Math.cos(yaw);
    const sin = Math.sin(yaw);
    return {
        x: site.planeX + (cos * offsetX + sin * offsetZ) / SANDTABLE_WORLD_W,
        y: site.planeY + (-sin * offsetX + cos * offsetZ) / SANDTABLE_WORLD_H,
        cos,
        sin,
        scale,
        scaleY,
        height,
        radius: shape.radius * scale,
        shape,
    };
}

export function makeRectangularFootprint(x, y, length, width, yaw) {
    const a = length * 0.5;
    const b = width * 0.5;
    const shape = makeFootprintShape([[-a, -b], [a, -b], [a, b], [-a, b]]);
    return { x, y, cos: Math.cos(yaw), sin: Math.sin(yaw), scale: 1, radius: shape.radius, shape };
}

export function getAirfieldRunwayFootprint(site) {
    const runway = site?.runway;
    if (site?.kind !== WORLD_SITE_KINDS.AIRBASE || site.status === 'ruined' || !runway
        || !Number.isFinite(runway.x + runway.y + runway.yaw) || !(runway.length > 0 && runway.width > 0)) return null;
    return makeRectangularFootprint(runway.x, runway.y, runway.length, runway.width, runway.yaw);
}

export function getAirfieldApronFootprint(site, extraMetres = 0) {
    if (site?.kind !== WORLD_SITE_KINDS.AIRBASE || site.status === 'ruined') return null;
    const apron = getAirfieldApron(site.runway);
    return apron ? makeRectangularFootprint(...apronPavingRectangle(apron, extraMetres)) : null;
}

export function getSitePlacementFootprints(site, options) {
    const base = getSiteFootprint(site, { ...options, reserveAirfieldLand: true });
    const runway = getAirfieldRunwayFootprint(site);
    if (!base) return [];
    const apron = getAirfieldApronFootprint(site);
    return [base, runway, apron].filter(Boolean);
}

export function getSiteRoadObstacles(site, options) {
    const footprint = getSiteFootprint(site, options);
    if (!footprint) return [];
    const parts = ROAD_OBSTACLE_PARTS[siteModelId(site, options?.eraIndex ?? 3)];
    if (!parts) return [footprint];
    return parts.map((shape) => ({
        ...footprint,
        x: site.planeX + (footprint.cos * shape.offsetX + footprint.sin * shape.offsetZ) * footprint.scale / SANDTABLE_WORLD_W,
        y: site.planeY + (-footprint.sin * shape.offsetX + footprint.cos * shape.offsetZ) * footprint.scale / SANDTABLE_WORLD_H,
        radius: shape.radius * footprint.scale,
        shape,
    }));
}

function signedSiteFootprintDistance(footprint, x, y, out = null) {
    const dx = (x - footprint.x) * SANDTABLE_WORLD_W;
    const dz = (y - footprint.y) * SANDTABLE_WORLD_H;
    const localX = footprint.cos * dx - footprint.sin * dz;
    const localZ = footprint.sin * dx + footprint.cos * dz;
    let nearestEdge = null;
    let edgeDistance = -Infinity;
    let outsideDx = 0;
    let outsideDz = 0;
    let outsideDistanceSq = Infinity;
    for (const edge of footprint.shape.edges) {
        const px = localX - edge.x * footprint.scale;
        const pz = localZ - edge.z * footprint.scale;
        const separation = px * edge.nx + pz * edge.nz;
        if (separation > edgeDistance) {
            edgeDistance = separation;
            nearestEdge = edge;
        }
        if (separation > 0) {
            const t = Math.max(0, Math.min(edge.len * footprint.scale, px * edge.tx + pz * edge.tz));
            const dxToEdge = px - t * edge.tx;
            const dzToEdge = pz - t * edge.tz;
            const distanceSq = dxToEdge * dxToEdge + dzToEdge * dzToEdge;
            if (distanceSq < outsideDistanceSq) {
                outsideDistanceSq = distanceSq;
                outsideDx = dxToEdge;
                outsideDz = dzToEdge;
            }
        }
    }
    const outside = edgeDistance > 0;
    const distance = outside ? Math.sqrt(outsideDistanceSq) : edgeDistance;
    if (out) {
        const nx = outside ? outsideDx / distance : nearestEdge.nx;
        const nz = outside ? outsideDz / distance : nearestEdge.nz;
        out.x = footprint.cos * nx + footprint.sin * nz;
        out.y = -footprint.sin * nx + footprint.cos * nz;
    }
    return distance;
}

export function siteFootprintDistance(footprint, x, y, normal = null) {
    return Math.max(0, signedSiteFootprintDistance(footprint, x, y, normal));
}

export function getSiteFootprintWorkPoint(footprint, angle, clearance) {
    const worldX = Math.cos(angle);
    const worldZ = Math.sin(angle);
    const localX = footprint.cos * worldX - footprint.sin * worldZ;
    const localZ = footprint.sin * worldX + footprint.cos * worldZ;
    let exitDistance = Infinity;
    let exitEdge = footprint.shape.edges[0];
    for (const edge of footprint.shape.edges) {
        const direction = localX * edge.nx + localZ * edge.nz;
        if (direction <= 0) continue;
        const distance = (edge.x * edge.nx + edge.z * edge.nz) * footprint.scale / direction;
        if (distance < exitDistance) {
            exitDistance = distance;
            exitEdge = edge;
        }
    }
    const normalX = footprint.cos * exitEdge.nx + footprint.sin * exitEdge.nz;
    const normalZ = -footprint.sin * exitEdge.nx + footprint.cos * exitEdge.nz;
    return [
        footprint.x + (exitDistance * worldX + clearance * normalX) / SANDTABLE_WORLD_W,
        footprint.y + (exitDistance * worldZ + clearance * normalZ) / SANDTABLE_WORLD_H,
    ];
}

export function resolveSiteFootprintContact(footprint, x, y, radius, out) {
    const dx = (x - footprint.x) * SANDTABLE_WORLD_W;
    const dz = (y - footprint.y) * SANDTABLE_WORLD_H;
    if (dx * dx + dz * dz >= (footprint.radius + radius) ** 2) return false;
    out.depth = radius - signedSiteFootprintDistance(footprint, x, y, out);
    return out.depth > 0;
}

export function segmentSiteFootprintHit(footprint, x0, y0, x1, y1, clearance = 0) {
    const dx = (x0 - footprint.x) * SANDTABLE_WORLD_W;
    const dz = (y0 - footprint.y) * SANDTABLE_WORLD_H;
    const vx = (x1 - x0) * SANDTABLE_WORLD_W;
    const vz = (y1 - y0) * SANDTABLE_WORLD_H;
    const startX = footprint.cos * dx - footprint.sin * dz;
    const startZ = footprint.sin * dx + footprint.cos * dz;
    const moveX = footprint.cos * vx - footprint.sin * vz;
    const moveZ = footprint.sin * vx + footprint.cos * vz;
    let near = 0;
    let far = 1;
    for (const edge of footprint.shape.edges) {
        const start = (startX - edge.x * footprint.scale) * edge.nx + (startZ - edge.z * footprint.scale) * edge.nz - clearance;
        const move = moveX * edge.nx + moveZ * edge.nz;
        if (Math.abs(move) < 1e-8) {
            if (start > 0) return Infinity;
            continue;
        }
        const t = -start / move;
        if (move < 0) near = Math.max(near, t);
        else far = Math.min(far, t);
        if (near > far) return Infinity;
    }
    return near;
}

function separatedFromSiteEdges(a, b, dx, dz, gap) {
    const cx = a.cos * dx - a.sin * dz;
    const cz = a.sin * dx + a.cos * dz;
    const cos = a.cos * b.cos + a.sin * b.sin;
    const sin = a.cos * b.sin - a.sin * b.cos;
    for (const edge of a.shape.edges) {
        const nx = edge.nx;
        const nz = edge.nz;
        const originSeparation = (cx - edge.x * a.scale) * nx + (cz - edge.z * a.scale) * nz;
        const bx = b.scale * (cos * nx - sin * nz);
        const bz = b.scale * (sin * nx + cos * nz);
        if (b.shape.corners.every((point) => originSeparation + point.x * bx + point.z * bz >= gap)) return true;
    }
    return false;
}

export function siteFootprintsOverlap(a, b, gap = 0) {
    const dx = (b.x - a.x) * SANDTABLE_WORLD_W;
    const dz = (b.y - a.y) * SANDTABLE_WORLD_H;
    if (dx * dx + dz * dz >= (a.radius + b.radius + gap) ** 2) return false;
    return !separatedFromSiteEdges(a, b, dx, dz, gap) && !separatedFromSiteEdges(b, a, -dx, -dz, gap);
}

/** 水平足迹与地形栅格的轴对齐矩形求交。 */
export function siteFootprintOverlapsCell(footprint, x, y, halfWidth, halfDepth) {
    const dx = (x - footprint.x) * SANDTABLE_WORLD_W;
    const dz = (y - footprint.y) * SANDTABLE_WORLD_H;
    if (Math.abs(dx) > footprint.radius + halfWidth || Math.abs(dz) > footprint.radius + halfDepth) return false;
    const scale = footprint.scale;
    const cos = footprint.cos;
    const sin = footprint.sin;
    let left = Infinity;
    let right = -Infinity;
    let top = Infinity;
    let bottom = -Infinity;
    for (const point of footprint.shape.corners) {
        const sx = (cos * point.x + sin * point.z) * scale;
        const sz = (-sin * point.x + cos * point.z) * scale;
        left = Math.min(left, sx);
        right = Math.max(right, sx);
        top = Math.min(top, sz);
        bottom = Math.max(bottom, sz);
    }
    if (dx - halfWidth >= right || dx + halfWidth <= left
        || dz - halfDepth >= bottom || dz + halfDepth <= top) return false;
    const localX = cos * dx - sin * dz;
    const localZ = sin * dx + cos * dz;
    for (const edge of footprint.shape.edges) {
        const worldNormalX = cos * edge.nx + sin * edge.nz;
        const worldNormalZ = -sin * edge.nx + cos * edge.nz;
        const extent = Math.abs(worldNormalX) * halfWidth + Math.abs(worldNormalZ) * halfDepth;
        const distance = (localX - edge.x * scale) * edge.nx + (localZ - edge.z * scale) * edge.nz;
        if (distance >= extent) return false;
    }
    return true;
}
