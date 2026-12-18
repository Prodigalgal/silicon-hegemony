import { metresToWorld } from '../physicalScale.js';
import { SANDTABLE_WORLD_H, SANDTABLE_WORLD_W, WORLD_SITE_KINDS } from './worldSiteCatalog.js';
import { getSiteFootprint } from './worldSiteGeometry.js';

const HUT = Object.freeze({ x: 0, z: 0.21, floorY: 0.04, apronZ: 0.59, width: 0.90, height: 1.95,
    localWidth: 0.90 * 1.24 / 9, localHeight: 1.95 * 0.52 / 4.4, color: 0x674522 });
const APARTMENT = Object.freeze({ x: 0.22, z: 0.26, floorY: 0.05, apronZ: 0.36, width: 1.12, height: 2.12,
    localWidth: 1.12 * 0.88 / 16, localHeight: 2.12 * 0.745 / 13.2, color: 0x475569 });
const ARK = Object.freeze({ x: 0, z: 0.19, floorY: 0.08, apronZ: 0.51, width: 1.25, height: 2.22,
    localWidth: 1.25 * 1.08 / 17, localHeight: 2.22 * 0.8725 / 18, color: 0x446878 });

export function getResidentialDoor(eraIndex) {
    return eraIndex < 2 ? HUT : (eraIndex >= 4 ? ARK : APARTMENT);
}

// Physical approach, relative to the walking line through the doorway. The
// display uses the same run when it builds the stoop, rather than moving feet
// across raw terrain through a raised building foundation.
export function getResidentialWalkway(door, scale, scaleY) {
    const floorY = door.floorY * scaleY;
    const steps = Math.ceil(floorY / metresToWorld(0.165));
    const tread = metresToWorld(0.32);
    const apron = (door.apronZ - door.z) * scale;
    return { floorY, apron, steps, tread, end: apron + steps * tread,
        halfWidth: Math.max(metresToWorld(0.80), door.localWidth * scale * 0.5 + metresToWorld(0.20)) };
}

export function getResidentialEntrance(site, campaignMap, eraIndex) {
    if (site?.kind !== WORLD_SITE_KINDS.RESIDENTIAL_BLOCK) return null;
    const door = getResidentialDoor(eraIndex);
    const footprint = getSiteFootprint(site, { campaignMap, eraIndex });
    const { cos, sin, scale, scaleY, shape } = footprint;
    const toPlane = (x, z) => [
        site.planeX + (cos * x + sin * z) / SANDTABLE_WORLD_W,
        site.planeY + (-sin * x + cos * z) / SANDTABLE_WORLD_H,
    ];
    const x = door.x * scale;
    const threshold = door.z * scale;
    const walkway = getResidentialWalkway(door, scale, scaleY);
    const halfWidth = door.localWidth * scale * 0.5;
    const depth = 2 * halfWidth + metresToWorld(0.45);
    const latchSide = x + halfWidth + metresToWorld(0.28);
    const approach = Math.max(Math.max(...shape.corners.map((corner) => corner.z + shape.offsetZ)) * scale,
        threshold + walkway.end) + metresToWorld(0.80);
    return {
        exterior: toPlane(x, approach),
        threshold: toPlane(x, threshold),
        halfWidth,
        handle: toPlane(x, threshold + metresToWorld(0.45)),
        innerLanding: toPlane(x, threshold - depth),
        innerLatch: toPlane(latchSide, threshold - metresToWorld(0.37)),
        interior: toPlane(latchSide, threshold - depth),
        yaw: Math.atan2(sin, cos),
        floorY: walkway.floorY,
    };
}
