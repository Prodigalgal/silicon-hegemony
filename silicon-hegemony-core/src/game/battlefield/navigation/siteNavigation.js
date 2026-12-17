import { getFactionEraIndex } from '../../eraCatalog.js';
import { metresToWorld } from '../../physicalScale.js';
import { getBaseMapRaster } from '../../sovereignty/sovereigntyRaster.js';
import { hasPhysicalWorldSiteBuilding, SANDTABLE_WORLD_H as DEPTH, SANDTABLE_WORLD_W as WIDTH, WORLD_SITE_KINDS } from '../../sovereignty/worldSiteCatalog.js';
import { getSiteFootprint, getSiteFootprintWorkPoint, getSiteRoadObstacles, resolveSiteFootprintContact, segmentSiteFootprintHit } from '../../sovereignty/worldSiteGeometry.js';
import { getGroundUnitDimensions } from '../groundUnitDimensions.js';
import { hasClearLineOnRaster } from './terrainPassability.js';

const COLS = 48;
const ROWS = 30;
const MAX_DETOUR_SITES = 6;
const CORNER_MARGIN = metresToWorld(0.45);
export const SITE_AVOIDANCE_LOOKAHEAD_WORLD = metresToWorld(52);
const cache = new WeakMap();
const roadCache = new WeakMap();
const escapeNormal = { x: 0, y: 0 };

function clampCell(fraction, count) {
    return Math.max(0, Math.min(count - 1, Math.floor(fraction * count)));
}

function visitBuckets(sx, sy, tx, ty, margin, visit) {
    const minX = clampCell(Math.min(sx, tx) - margin / WIDTH, COLS);
    const maxX = clampCell(Math.max(sx, tx) + margin / WIDTH, COLS);
    const minY = clampCell(Math.min(sy, ty) - margin / DEPTH, ROWS);
    const maxY = clampCell(Math.max(sy, ty) + margin / DEPTH, ROWS);
    for (let y = minY; y <= maxY; y += 1) {
        for (let x = minX; x <= maxX; x += 1) visit(y * COLS + x);
    }
}

export function getSiteNavigation(state, roadAccess = false) {
    const byId = state?.worldSites?.byId;
    const map = state?.campaignMap;
    if (!byId || !map) return null;
    const revision = state.worldSites.structureRevision ?? state.worldSites.revision ?? 0;
    const indexes = roadAccess ? roadCache : cache;
    const previous = indexes.get(byId);
    const eras = state.factions;
    const eraSignature = Object.keys(eras ?? {}).map((id) => `${id}:${getFactionEraIndex(eras[id], 3)}`).join('|');
    if (previous?.map === map && previous.revision === revision && previous.eraSignature === eraSignature) return previous;

    const index = { map, revision, eraSignature, roadAccess, buckets: new Array(COLS * ROWS), raster: getBaseMapRaster(map) };
    for (const site of Object.values(byId)) {
        if (!hasPhysicalWorldSiteBuilding(site) || site.kind === WORLD_SITE_KINDS.FARMLAND || site.kind === WORLD_SITE_KINDS.LANDMINE) continue;
        const options = { campaignMap: map, eraIndex: getFactionEraIndex(eras?.[site.ownerFactionId], 3) };
        const footprints = roadAccess ? getSiteRoadObstacles(site, options) : [getSiteFootprint(site, options)];
        for (const footprint of footprints) {
            if (!footprint) continue;
            const entry = { id: site.id, footprint };
            visitBuckets(footprint.x, footprint.y, footprint.x, footprint.y, footprint.radius, (key) => {
                (index.buckets[key] ??= []).push(entry);
            });
        }
    }
    indexes.set(byId, index);
    return index;
}

// A stopped vehicle blocks this one walk only. Copy the affected buckets so
// two simultaneous transfers never alter the shared building index.
export function withParkedVehicle(index, footprint, parkingYardSiteId) {
    const buckets = index.buckets.slice();
    const entry = { id: null, footprint };
    if (parkingYardSiteId) {
        for (let key = 0; key < buckets.length; key++) {
            if (buckets[key]?.some(item => item.id === parkingYardSiteId)) {
                buckets[key] = buckets[key].filter(item => item.id !== parkingYardSiteId);
            }
        }
    }
    visitBuckets(footprint.x, footprint.y, footprint.x, footprint.y, footprint.radius, key => {
        buckets[key] = [entry, ...(buckets[key] ?? [])];
    });
    return { ...index, buckets };
}

function canMoveOut(footprint, sx, sy, ex, ey, clearance) {
    if (sx === ex && sy === ey) return false;
    // Existing saves and dispatched equipment can start inside a site's origin.
    if (resolveSiteFootprintContact(footprint, sx, sy, 0, escapeNormal)) return true;
    if (!resolveSiteFootprintContact(footprint, sx, sy, clearance * 1.45 + 1e-7, escapeNormal)) return false;
    return (ex - sx) * WIDTH * escapeNormal.x + (ey - sy) * DEPTH * escapeNormal.y > 1e-7;
}

export function firstSiteAlongRoute(index, sx, sy, ex, ey, clearance) {
    if (!index) return null;
    let closest = null;
    let fraction = Infinity;
    visitBuckets(sx, sy, ex, ey, clearance, (key) => {
        const bucket = index.buckets[key];
        if (!bucket) return;
        for (const entry of bucket) {
            if (entry === closest) continue;
            const f = entry.footprint;
            const rx = (f.radius + clearance) / WIDTH;
            const ry = (f.radius + clearance) / DEPTH;
            if ((sx < f.x - rx && ex < f.x - rx) || (sx > f.x + rx && ex > f.x + rx)
                || (sy < f.y - ry && ey < f.y - ry) || (sy > f.y + ry && ey > f.y + ry)) continue;
            const hit = segmentSiteFootprintHit(f, sx, sy, ex, ey, clearance);
            if (hit < fraction && !(hit === 0 && canMoveOut(f, sx, sy, ex, ey, clearance))) {
                fraction = hit;
                closest = entry;
            }
        }
    });
    return closest;
}

function addCorners(points, footprint, clearance) {
    const edges = footprint.shape.edges;
    for (let i = 0; i < edges.length; i += 1) {
        const edge = edges[i];
        const previous = edges[(i + edges.length - 1) % edges.length];
        const offset = (clearance + CORNER_MARGIN) / (1 + edge.nx * previous.nx + edge.nz * previous.nz);
        const x = edge.x * footprint.scale + (edge.nx + previous.nx) * offset;
        const z = edge.z * footprint.scale + (edge.nz + previous.nz) * offset;
        points.push([footprint.x + (footprint.cos * x + footprint.sin * z) / WIDTH,
            footprint.y + (-footprint.sin * x + footprint.cos * z) / DEPTH]);
    }
}

export function routeAroundSites(index, startX, startY, targetX, targetY, clearance, obstacle) {
    if (!obstacle) return [[startX, startY], [targetX, targetY]];
    const blocking = obstacle.footprint;
    if (resolveSiteFootprintContact(blocking, targetX, targetY, clearance, escapeNormal)) {
        const heading = Math.atan2((startY - blocking.y) * DEPTH, (startX - blocking.x) * WIDTH);
        [targetX, targetY] = getSiteFootprintWorkPoint(blocking, heading, clearance + CORNER_MARGIN);
    }
    const points = [[startX, startY], [targetX, targetY]];
    const nearby = new Set([obstacle]);
    // In a dense town the first six entries in a bucket may all be on the
    // wrong side of the road. Give the intervening walls and destination
    // priority so the graph contains corners for the last approach, too.
    visitBuckets(startX, startY, targetX, targetY, clearance, key => {
        for (const entry of index.buckets[key] ?? []) {
            if (nearby.size >= MAX_DETOUR_SITES) break;
            if (!nearby.has(entry)
                && segmentSiteFootprintHit(entry.footprint, startX, startY, targetX, targetY, clearance) < Infinity) {
                nearby.add(entry);
            }
        }
    });
    visitBuckets(blocking.x, blocking.y, blocking.x, blocking.y, blocking.radius + clearance * 2 + 0.65, (key) => {
        for (const entry of index.buckets[key] ?? []) {
            if (nearby.size >= MAX_DETOUR_SITES) break;
            nearby.add(entry);
        }
    });
    for (const entry of nearby) addCorners(points, entry.footprint, clearance);

    const cost = new Float64Array(points.length).fill(Infinity);
    const predecessor = new Int16Array(points.length).fill(-1);
    const visited = new Uint8Array(points.length);
    cost[0] = 0;
    for (;;) {
        let best = -1;
        let distance = Infinity;
        for (let i = 0; i < points.length; i += 1) {
            if (!visited[i] && cost[i] < distance) {
                best = i;
                distance = cost[i];
            }
        }
        if (best < 0) return null;
        if (best === 1) break;
        visited[best] = 1;
        const [x, y] = points[best];
        for (let i = 1; i < points.length; i += 1) {
            if (visited[i]) continue;
            const [nx, ny] = points[i];
            const travel = distance + Math.hypot((nx - x) * WIDTH, (ny - y) * DEPTH);
            if (travel >= cost[i] || firstSiteAlongRoute(index, x, y, nx, ny, clearance)
                || (index.raster && !hasClearLineOnRaster(index.raster, x, y, nx, ny, 0))) continue;
            cost[i] = travel;
            predecessor[i] = best;
        }
    }
    const route = [];
    for (let i = 1; i >= 0; i = predecessor[i]) route.push(points[i]);
    return route.reverse();
}

export function getSiteRouteGuide(index, holder, sx, sy, tx, ty, clearance, now, cornerReach = metresToWorld(0.24)) {
    if (!index) return null;
    const deltaX = (tx - sx) * WIDTH;
    const deltaY = (ty - sy) * DEPTH;
    const remain = Math.hypot(deltaX, deltaY);
    const travel = Math.min(1, SITE_AVOIDANCE_LOOKAHEAD_WORLD / Math.max(1e-8, remain));
    const ex = sx + (tx - sx) * travel;
    const ey = sy + (ty - sy) * travel;
    const cached = holder.siteRoute;
    if (cached?.index === index && cached.clearance === clearance
        && Math.hypot((cached.tx - tx) * WIDTH, (cached.ty - ty) * DEPTH) < 0.13) {
        if (!cached.route && now < cached.retryAt) return cached.point;
        if (cached.route) {
            let point = cached.route[cached.step];
            let next = cached.route[cached.step + 1];
            while (next && Math.hypot((point[0] - sx) * WIDTH, (point[1] - sy) * DEPTH) <= cornerReach
                && !firstSiteAlongRoute(index, sx, sy, next[0], next[1], clearance)
                && (!index.raster || hasClearLineOnRaster(index.raster, sx, sy, ...next, 0))) {
                cached.step += 1;
                point = next;
                next = cached.route[cached.step + 1];
            }
            if (Math.hypot((point[0] - sx) * WIDTH, (point[1] - sy) * DEPTH) > Math.min(cornerReach * 0.72, metresToWorld(0.40))
                && !firstSiteAlongRoute(index, sx, sy, point[0], point[1], clearance)) return point;
        }
    }
    const obstacle = firstSiteAlongRoute(index, sx, sy, ex, ey, clearance);
    if (!obstacle) {
        holder.siteRoute = null;
        return null;
    }
    // A row of buildings can cover several consecutive preview points.
    // Avoid building a visibility graph to an interior point. Keep the real
    // destination unchanged so a detour cannot count as a delivery.
    let route = null;
    for (let preview = 1; preview <= 3 && !route; preview++) {
        const stretch = Math.min(1, travel * preview);
        const px = stretch === 1 ? tx : sx + (tx - sx) * stretch;
        const py = stretch === 1 ? ty : sy + (ty - sy) * stretch;
        if (stretch < 1 && firstSiteAlongRoute(index, px, py, px, py, clearance)) continue;
        route = routeAroundSites(index, sx, sy, px, py, clearance, obstacle);
        if (stretch === 1) break;
    }
    if (!route && travel < 1) {
        // Find a clear intermediate point between walls on longer routes.
        for (let part = 1.25; part < 3 && travel * part < 1; part += 0.25) {
            const px = sx + (tx - sx) * travel * part;
            const py = sy + (ty - sy) * travel * part;
            if (firstSiteAlongRoute(index, px, py, px, py, clearance)) continue;
            route = routeAroundSites(index, sx, sy, px, py, clearance, obstacle);
            break;
        }
    }
    holder.siteRoute = { index, tx, ty, clearance, route, step: 1, retryAt: now + 0.45, point: [sx, sy] };
    return route?.[1] ?? holder.siteRoute.point;
}

export function steerAroundUnitSites(sim, unit, sx, sy, tx, ty) {
    const index = sim._siteNavigation;
    if (!index) return null;
    if (sim._sitePathRevision !== index) {
        sim._sitePathByUnit = new Map();
        sim._sitePathRevision = index;
    }
    const uid = sim.unitUid[unit];
    let holder = sim._sitePathByUnit.get(unit);
    if (!holder || holder.uid !== uid) {
        holder = { uid, siteRoute: null };
        sim._sitePathByUnit.set(unit, holder);
    }
    const radius = getGroundUnitDimensions(sim.role[unit], sim.unitEra[unit]).radius;
    return getSiteRouteGuide(index, holder, sx, sy, tx, ty, radius, sim.simTimeSec);
}
