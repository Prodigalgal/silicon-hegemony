import { Vector3 } from 'three';

export const GLOBE_RADIUS = 1;
export const DEG_TO_RAD = Math.PI / 180;
export const RAD_TO_DEG = 180 / Math.PI;

export function normalizeLongitude(value) {
    let normalized = value % 360;

    if (normalized > 180) {
        normalized -= 360;
    }

    if (normalized <= -180) {
        normalized += 360;
    }

    return normalized;
}

export function clampLatitude(value) {
    return Math.max(-90, Math.min(90, value));
}

export function lonLatToVector3(longitude, latitude, radius = GLOBE_RADIUS) {
    const lambda = normalizeLongitude(longitude) * DEG_TO_RAD;
    const phi = clampLatitude(latitude) * DEG_TO_RAD;
    const cosPhi = Math.cos(phi);

    return new Vector3(
        radius * cosPhi * Math.sin(lambda),
        radius * Math.sin(phi),
        radius * cosPhi * Math.cos(lambda),
    );
}

export function vector3ToLonLat(vector) {
    const radius = vector?.length?.() || 0;
    if (!Number.isFinite(radius) || radius <= 0) {
        return null;
    }

    const latitude = Math.asin(Math.max(-1, Math.min(1, vector.y / radius))) * RAD_TO_DEG;
    const longitude = Math.atan2(vector.x, vector.z) * RAD_TO_DEG;

    return {
        longitude: normalizeLongitude(longitude),
        latitude: clampLatitude(latitude),
    };
}

export function unwrapLongitude(previousLongitude, longitude) {
    let unwrapped = longitude;

    while (unwrapped - previousLongitude > 180) {
        unwrapped -= 360;
    }

    while (unwrapped - previousLongitude < -180) {
        unwrapped += 360;
    }

    return unwrapped;
}

export function unwrapRingCoordinates(ring = []) {
    if (ring.length === 0) {
        return [];
    }

    const unwrappedRing = [];
    let previousLongitude = normalizeLongitude(ring[0][0]);

    ring.forEach((coordinate, index) => {
        if (!isCoordinate(coordinate)) {
            return;
        }

        const latitude = clampLatitude(coordinate[1]);
        const normalizedLongitude = normalizeLongitude(coordinate[0]);
        const longitude = index === 0
            ? normalizedLongitude
            : unwrapLongitude(previousLongitude, normalizedLongitude);

        previousLongitude = longitude;
        unwrappedRing.push([longitude, latitude]);
    });

    return ensureClosedRing(unwrappedRing);
}

export function ensureClosedRing(ring = []) {
    if (ring.length === 0) {
        return [];
    }

    const first = ring[0];
    const last = ring[ring.length - 1];

    if (first?.[0] === last?.[0] && first?.[1] === last?.[1]) {
        return ring;
    }

    return [...ring, [first[0], first[1]]];
}

export function isCoordinate(point) {
    return Array.isArray(point)
        && Number.isFinite(point[0])
        && Number.isFinite(point[1]);
}
