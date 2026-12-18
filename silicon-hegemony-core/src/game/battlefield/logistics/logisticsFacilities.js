import { WORLD_SITE_KINDS } from '../../sovereignty/worldSiteCatalog.js';
import {
    clampToPassablePlanePoint,
    findContinuousLandPath,
    findNearestSeaPoint,
    hasClearLandLine,
    isPassablePlanePoint,
} from '../continuousPathfinding.js';

// 公路默认值用于机动货车。木轮车按 roadTroopProfiles 的米/秒上限换算。
export const CONVOY_SPEED = Object.freeze({
    road: 0.0098,
    rail: 0.0145,
    air: 0.0175,
    sea: 0.0115,
});

export function resolveEraSeaSpeed(eraIndex = 3) {
    if (eraIndex <= 0) return 0.0062; // Era 0 独木舟渡船
    if (eraIndex === 1) return 0.0078; // Era 1 木帆渡船
    if (eraIndex === 2) return 0.0096; // Era 2 蒸汽轮渡
    if (eraIndex === 3) return 0.0115; // Era 3 现代跨岛轮渡
    return 0.0138;                     // Era 4 硅基磁浮海船
}

export const FOUND_CITY_MONEY_COST = 360;

export const MIN_CITY_SEPARATION = 0.062;

export const VALID_CONVOY_PURPOSES = Object.freeze(new Set([
    'supply',
    'trade',
    'refugee',
    'construction',
    'transfer',
    'distribute',
    'ferry_troops',
    'ferry_pioneer',
    'paratroop_drop',
]));

/**
 * 收集某势力所有已完工且非废墟的货运停车场 / 车马驿站（WORLD_SITE_KINDS.MOTOR_POOL）。
 * 公路货运车辆必须先在停车场造车，并遵循「停车场发车 → 上货点 → 卸货点 → 就近停入停车场（否则返回原停车场）」完整闭环！
 */
export function collectOperationalMotorPools(state, factionId) {
    const out = [];
    const byId = state?.worldSites?.byId;
    if (!byId || !factionId) return out;
    for (const sid in byId) {
        if (!Object.hasOwn(byId, sid)) continue;
        const s = byId[sid];
        if (!s || s.ownerFactionId !== factionId || s.kind !== WORLD_SITE_KINDS.MOTOR_POOL) continue;
        if (s.status === 'constructing' || s.status === 'ruined') continue;
        out.push(s);
    }
    return out;
}

/**
 * 查找距离坐标 (x, y) 最近的已完工停车场（可选校验陆路 A* 连通性，返回 { site, path, dist }）。
 */
export function findNearestOperationalMotorPool(state, factionId, x, y, {
    campaignMap = null,
    requireLandPath = false,
    maxExpansions = 7500,
    preferSiteId = null,
} = {}) {
    const pools = collectOperationalMotorPools(state, factionId);
    if (pools.length === 0) return null;
    const ranked = pools.map((site) => ({
        site,
        dist: Math.hypot(site.planeX - x, site.planeY - y),
    })).sort((a, b) => a.dist - b.dist);

    if (!requireLandPath || !campaignMap) {
        return { site: ranked[0].site, path: null, dist: ranked[0].dist };
    }

    const [sx, sy] = clampToPassablePlanePoint(campaignMap, x, y);
    const maxChecks = Math.min(ranked.length, 4);
    for (let i = 0; i < maxChecks; i += 1) {
        const cand = ranked[i];
        const [px, py] = clampToPassablePlanePoint(campaignMap, cand.site.planeX, cand.site.planeY);
        const directD = Math.hypot(px - sx, py - sy);
        if (directD <= 0.014 && hasClearLandLine(campaignMap, sx, sy, px, py, 0.28)) {
            return { site: cand.site, path: { ok: true, waypoints: [[sx, sy], [px, py]], length: directD }, dist: cand.dist };
        }
        const path = findContinuousLandPath(campaignMap, sx, sy, px, py, { maxExpansions });
        if (path.ok && path.waypoints.length >= 2) {
            return { site: cand.site, path, dist: cand.dist };
        }
    }
    if (preferSiteId) {
        const pref = pools.find((s) => s.id === preferSiteId);
        if (pref) {
            const [px, py] = clampToPassablePlanePoint(campaignMap, pref.planeX, pref.planeY);
            const path = findContinuousLandPath(campaignMap, sx, sy, px, py, { maxExpansions });
            if (path.ok && path.waypoints.length >= 2) {
                return { site: pref, path, dist: Math.hypot(pref.planeX - x, pref.planeY - y) };
            }
        }
    }
    return null;
}

/**
 * 收集某势力所有已完工且非废墟的沿海码头（WORLD_SITE_KINDS.NAVAL_BASE）。
 * 严禁未完工工地或废墟发船，彻底遵守「修建并完工码头后才可轮渡」铁律！
 */
export function collectOperationalDocks(state, factionId) {
    const out = [];
    const byId = state?.worldSites?.byId;
    if (!byId || !factionId) return out;
    for (const sid in byId) {
        if (!Object.hasOwn(byId, sid)) continue;
        const s = byId[sid];
        if (!s || s.ownerFactionId !== factionId || s.kind !== WORLD_SITE_KINDS.NAVAL_BASE) continue;
        if (s.status === 'constructing' || s.status === 'ruined') continue;
        out.push(s);
    }
    return out;
}

export function resolveDockBerthPoint(campaignMap, dockSite) {
    if (!dockSite) return null;
    if (Number.isFinite(dockSite.waterX) && Number.isFinite(dockSite.waterY)) {
        return [dockSite.waterX, dockSite.waterY];
    }
    return findNearestSeaPoint(campaignMap, dockSite.planeX, dockSite.planeY, 20);
}

export function collectFactionAirbaseAnchors(state, factionId) {
    const out = [];
    const byId = state?.worldSites?.byId;
    if (!byId) return out;
    for (const sid in byId) {
        if (!Object.hasOwn(byId, sid)) continue;
        const s = byId[sid];
        if (!s || s.ownerFactionId !== factionId || s.kind !== WORLD_SITE_KINDS.AIRBASE) continue;
        if (s.status === 'constructing' || s.status === 'ruined') continue;
        out.push([s.planeX, s.planeY, s.id, s]);
    }
    return out;
}

/**
 * 查找距离指定坐标最近的己方已建成且可用空军基地/机场（飞机严格只能从机场起飞、向机场降落！）。
 */
export function findNearestOperationalAirbase(state, factionId, x, y, {
    excludeSiteId = null,
    maxDist = Infinity,
    minDist = 0,
    regionId = null,
} = {}) {
    const byId = state?.worldSites?.byId;
    if (!byId || !factionId) return null;
    let best = null;
    let bestD = maxDist;
    for (const sid in byId) {
        if (!Object.hasOwn(byId, sid)) continue;
        if (excludeSiteId && sid === excludeSiteId) continue;
        const s = byId[sid];
        if (!s || s.ownerFactionId !== factionId || s.kind !== WORLD_SITE_KINDS.AIRBASE) continue;
        if (s.status === 'constructing' || s.status === 'ruined') continue;
        if (regionId && s.regionId !== regionId) continue;
        const d = Math.hypot(s.planeX - x, s.planeY - y);
        if (d >= minDist && d < bestD) {
            bestD = d;
            best = s;
        }
    }
    return best;
}

export function collectFactionCities(state, factionId) {
    const out = [];
    const byId = state?.worldSites?.byId;
    if (!byId) return out;
    for (const sid in byId) {
        if (!Object.hasOwn(byId, sid)) continue;
        const s = byId[sid];
        if (!s || s.ownerFactionId !== factionId || s.kind !== WORLD_SITE_KINDS.CITY) continue;
        if (s.status === 'ruined') continue;
        out.push(s);
    }
    return out;
}

export function collectFactionCentralAirHubs(state, factionId) {
    // 飞机严格只认已建成空军基地/机场（WORLD_SITE_KINDS.AIRBASE），绝不降落在无跑道城市或野地！
    return collectFactionAirbaseAnchors(state, factionId).map((row) => row[3]);
}

export function canConnectPassableStraight(campaignMap, ax, ay, bx, by) {
    const dist = Math.hypot(bx - ax, by - ay);
    const steps = Math.max(2, Math.ceil(dist / 0.0028));
    for (let s = 1; s < steps; s += 1) {
        const t = s / steps;
        if (!isPassablePlanePoint(campaignMap, ax + (bx - ax) * t, ay + (by - ay) * t)) {
            return false;
        }
    }
    return true;
}
