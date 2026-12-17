import { metresToWorld, SANDTABLE_WORLD_W as W, SANDTABLE_WORLD_H as H } from '../physicalScale.js';
import { WORLD_SITE_KINDS as SITE } from './worldSiteCatalog.js';
import { getSiteModelMetrics, getSiteModelYaw } from './worldSiteGeometry.js';
import { MATERIAL_HANDOFF_SEC } from '../battlefield/society/activityTiming.js';

export const RECEIVING_TRAY_TRAVEL = metresToWorld(0.60);
export const RECEIVING_CRATE_OFFSET = metresToWorld(0.34);
export const RECEIVING_CRATE_TRAVEL = metresToWorld(0.96);
export const RECEIVING_STANDOFF = metresToWorld(0.82);
export const RECEIVING_WIDTH = metresToWorld(1.04);
export const RECEIVING_HEIGHT = metresToWorld(0.83);
export const RECEIVING_DEPTH = metresToWorld(0.98);
export const OPENING_SEC = 0.70;
export const PLACED_SEC = OPENING_SEC + MATERIAL_HANDOFF_SEC;
export const RECEIVED_SEC = PLACED_SEC + 0.95;
export const CLOSED_SEC = RECEIVED_SEC + 0.45;
const cachedLayouts = new WeakMap();

export function hasReceivingBays(site) {
    return site?.kind === SITE.GRANARY || site?.kind === SITE.MATERIAL_WAREHOUSE;
}

export function getReceivingBayLayout(kind, eraIndex) {
    const ancient = eraIndex < 2;
    if (kind === SITE.GRANARY) {
        const floorY = ancient ? 0.105 : 0.08;
        return [1, -1].flatMap(side => [-0.235, 0, 0.235].map(x => {
            const face = ancient ? (side === 1 && x === 0 ? 0.285 : 0.28) : 0.27;
            return { x, z: side * face, floorY };
        }));
    }
    return kind === SITE.MATERIAL_WAREHOUSE
        ? [-0.17, 0.03].map(x => ({ x, z: ancient ? 0.33 : 0.34, floorY: ancient ? 0.06 : 0.07 })) : [];
}

// Coordinates are authored relative to the model pivot. Gate openings stay
// human-sized on expansion, while the berth and platform move with the model.
export function getReceivingBays(site, campaignMap, eraIndex = 3) {
    if (!hasReceivingBays(site) || site.status === 'ruined') return [];
    const yaw = getSiteModelYaw(site, campaignMap);
    const { scale, scaleY } = getSiteModelMetrics(site, eraIndex);
    const { id, planeX: x, planeY: y, kind } = site;
    const cached = cachedLayouts.get(site);
    const ancient = eraIndex < 2;
    if (cached && cached.id === id && cached.kind === kind && cached.ancient === ancient && cached.scale === scale && cached.scaleY === scaleY
        && cached.x === x && cached.y === y && cached.yaw === yaw) return cached.bays;
    const sin = Math.sin(yaw), cos = Math.cos(yaw);
    const bays = getReceivingBayLayout(kind, eraIndex).map((local, index) => {
        const side = Math.sign(local.z);
        const dx = local.x * scale, dz = local.z * scale;
        const threshold = [x + (cos * dx + sin * dz) / W, y + (-sin * dx + cos * dz) / H];
        const stand = [threshold[0] + side * sin * RECEIVING_STANDOFF / W,
            threshold[1] + side * cos * RECEIVING_STANDOFF / H];
        return { index, key: id + '#' + index, siteId: id, ancient, stand, threshold, floorY: local.floorY * scaleY,
            yaw: side === 1 ? yaw : yaw + Math.PI, width: RECEIVING_WIDTH, height: RECEIVING_HEIGHT, depth: RECEIVING_DEPTH };
    });
    cachedLayouts.set(site, { id, kind, ancient, scale, scaleY, x, y, yaw, bays });
    return bays;
}

export function sameBay(a, b) {
    return a && b && a.key === b.key && a.yaw === b.yaw && a.floorY === b.floorY
        && a.stand[0] === b.stand[0] && a.stand[1] === b.stand[1];
}

function ease(value) {
    const t = Math.max(0, Math.min(1, value));
    return t * t * (3 - 2 * t);
}

// Both the hands and the moving shelf sample this same continuous clock.
// Keep the door raised until the back edge of the box has cleared it.
export function getReceivingPose(bay, record, elapsed = record?.elapsed ?? 0) {
    if (!sameBay(record?.bay, bay)) return { open: 0, extension: 0, place: 0, intake: 0 };
    if (record.interrupted) {
        const t = (elapsed - RECEIVED_SEC) / (CLOSED_SEC - RECEIVED_SEC);
        return { open: record.interrupted.open * (1 - ease((t - 0.4) / 0.6)),
            extension: record.interrupted.extension * (1 - ease(t / 0.4)), place: 0, intake: 0 };
    }
    // Dispatch uses the same mechanism in reverse. The box starts on the
    // inner bench and the hatch must close again before the carrier leaves.
    if (record.direction === 'pickup') elapsed = CLOSED_SEC - elapsed;
    const place = Math.max(0, Math.min(1, (elapsed - OPENING_SEC) / MATERIAL_HANDOFF_SEC));
    const intake = ease((elapsed - PLACED_SEC) / (RECEIVED_SEC - PLACED_SEC));
    const closing = ease((elapsed - RECEIVED_SEC) / (CLOSED_SEC - RECEIVED_SEC));
    const open = ease(elapsed / 0.42) * (1 - closing);
    const extension = ease((elapsed - 0.38) / (OPENING_SEC - 0.38))
        * Math.max(0, 1 - intake * RECEIVING_CRATE_TRAVEL / RECEIVING_TRAY_TRAVEL);
    return { open, extension, place, intake };
}
