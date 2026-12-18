import { BOUNDARY_RADIUS, PICK_MAX_DEGREES } from './mapV2Atlas.js';
import { DEG_TO_RAD, lonLatToVector3 } from '../three/globeMath.js';
import { CENTER_POINT_RADIUS } from './mapV2Settings.js';

export function findNearestTerritoryId(lonLat, territoryCenters) {
    let best = null;
    let bestDistance = Infinity;
    territoryCenters.forEach((center) => {
        const distance = angularDistanceDegrees(lonLat, center);
        if (distance < bestDistance) {
            best = center.territoryId;
            bestDistance = distance;
        }
    });

    return bestDistance <= PICK_MAX_DEGREES ? best : null;
}

function angularDistanceDegrees(left, right) {
    const leftVector = lonLatToVector3(left.longitude, left.latitude, CENTER_POINT_RADIUS);
    const rightVector = lonLatToVector3(right.longitude, right.latitude, CENTER_POINT_RADIUS);
    const dot = clamp(leftVector.normalize().dot(rightVector.normalize()), -1, 1);
    return Math.acos(dot) / DEG_TO_RAD;
}

export function numberToCssColor(value) {
    return `#${Math.max(0, value || 0).toString(16).padStart(6, '0').slice(-6)}`;
}

export function clamp(value, min, max) {
    return Math.max(min, Math.min(max, value));
}

export function setGlobalMapInteractionActive(isActive) {
    if (typeof window !== 'undefined') {
        window.__siliconHegemonyMapInteractionActive = isActive;
    }
}

export function buildMapV2GeometrySnapshot(cache) {
    const boundaryLod = cache?.boundaryLods?.find((lod) => lod.key === 'low')
        || cache?.boundaryLods?.[cache.boundaryLods.length - 1]
        || null;
    return {
        boundaryLodKey: boundaryLod?.key || cache?.lodKey || null,
        boundaryPositions: boundaryLod?.positions || cache?.boundaryPositions || new Float32Array(),
        centerPositions: cache?.centerPositions || new Float32Array(),
        centerTerritoryIds: cache?.centerTerritoryIds || [],
        radius: BOUNDARY_RADIUS,
    };
}
