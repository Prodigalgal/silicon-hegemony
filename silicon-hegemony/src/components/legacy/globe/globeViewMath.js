import { useThree } from '@react-three/fiber';
import { useEffect } from 'react';
import {
    CAMERA_DISTANCE_LEGACY_MIN,
    CAMERA_DISTANCE_MAX,
    CAMERA_DISTANCE_MIN,
    CAMERA_FOV_DEFAULT,
    CAMERA_FOV_MAX_ZOOM,
    COUNTRY_PAN_LIMIT_MIN_X,
    COUNTRY_PAN_LIMIT_MIN_Y,
    DEG_TO_RAD,
    INTERACTION_BOUNDARY_LOD_DISTANCE_BOOST,
    WORLD_BOUNDARY_LOD_CAMERA_DISTANCE_FLOOR,
} from './globeSettings.js';

export const CameraDistanceController = ({ cameraDistance }) => {
    const { camera, invalidate } = useThree();

    useEffect(() => {
        camera.position.set(0, 0, cameraDistance);
        camera.fov = resolveCameraFov(cameraDistance);
        camera.lookAt(0, 0, 0);
        camera.updateProjectionMatrix();
        invalidate();
    }, [camera, cameraDistance, invalidate]);

    return null;
};

export function applyRotationToGroup(group, rotation) {
    if (!group || !Array.isArray(rotation)) {
        return;
    }

    group.rotation.set(
        -(rotation[1] ?? 0) * DEG_TO_RAD,
        (rotation[0] ?? 0) * DEG_TO_RAD,
        (rotation[2] ?? 0) * DEG_TO_RAD,
    );
}

function clampCameraDistance(value) {
    return Math.max(CAMERA_DISTANCE_MIN, Math.min(CAMERA_DISTANCE_MAX, value));
}

export function shouldRenderDenseGlobeFillMesh({
    geometryCache,
    hasRuntimeFillMesh = false,
    isCountryFocus,
}) {
    const hasCachedFillMesh = Boolean(geometryCache?.fillPositions && geometryCache?.fillTerritoryIdsByTriangle);
    if (!hasCachedFillMesh && !hasRuntimeFillMesh) {
        return false;
    }

    return isCountryFocus;
}

export function resolveBoundaryLodCameraDistance({ cameraDistance, interactionLod, isCountryFocus }) {
    const interactionDistance = interactionLod === 'reduced'
        ? Math.min(CAMERA_DISTANCE_MAX, cameraDistance + INTERACTION_BOUNDARY_LOD_DISTANCE_BOOST)
        : cameraDistance;

    if (isCountryFocus) {
        return interactionDistance;
    }

    return Math.max(interactionDistance, WORLD_BOUNDARY_LOD_CAMERA_DISTANCE_FLOOR);
}

export function resolveDragSensitivity(cameraDistance) {
    const zoomPercent = getZoomPercent(cameraDistance);
    const normalizedZoom = Math.max(0, Math.min(1, zoomPercent / 150));
    return Math.max(0.22, 1 - normalizedZoom * 0.78);
}

export function clampCountryPanOffset(value, axis, zoomPercent, viewportWidth, viewportHeight) {
    const baseLimit = axis === 'x'
        ? Math.max(COUNTRY_PAN_LIMIT_MIN_X, viewportWidth * 0.85)
        : Math.max(COUNTRY_PAN_LIMIT_MIN_Y, viewportHeight * 0.65);
    const zoomBoost = 1 + Math.max(0, zoomPercent - 100) / 100;
    const limit = baseLimit * zoomBoost;
    return Math.max(-limit, Math.min(limit, value));
}

export function getZoomPercent(cameraDistance) {
    const clampedDistance = clampCameraDistance(cameraDistance);
    if (clampedDistance >= CAMERA_DISTANCE_LEGACY_MIN) {
        const range = CAMERA_DISTANCE_MAX - CAMERA_DISTANCE_LEGACY_MIN;
        const normalized = (CAMERA_DISTANCE_MAX - clampedDistance) / range;
        return Math.round(normalized * 100);
    }

    const extraRange = CAMERA_DISTANCE_LEGACY_MIN - CAMERA_DISTANCE_MIN;
    const extraZoom = extraRange > 0
        ? ((CAMERA_DISTANCE_LEGACY_MIN - clampedDistance) / extraRange) * 50
        : 0;
    return Math.round(100 + extraZoom);
}

export function getCameraDistanceForZoomPercent(zoomPercent) {
    const clampedZoom = Math.max(0, Math.min(150, Number(zoomPercent) || 0));
    if (clampedZoom <= 100) {
        const normalized = clampedZoom / 100;
        return clampCameraDistance(CAMERA_DISTANCE_MAX - normalized * (CAMERA_DISTANCE_MAX - CAMERA_DISTANCE_LEGACY_MIN));
    }

    const extraZoom = (clampedZoom - 100) / 50;
    return clampCameraDistance(CAMERA_DISTANCE_LEGACY_MIN - extraZoom * (CAMERA_DISTANCE_LEGACY_MIN - CAMERA_DISTANCE_MIN));
}

export function resolveCameraFov(cameraDistance) {
    const clampedDistance = clampCameraDistance(cameraDistance);
    if (clampedDistance >= CAMERA_DISTANCE_LEGACY_MIN) {
        return CAMERA_FOV_DEFAULT;
    }

    const extraRange = CAMERA_DISTANCE_LEGACY_MIN - CAMERA_DISTANCE_MIN;
    const progress = extraRange > 0
        ? Math.min(1, Math.max(0, (CAMERA_DISTANCE_LEGACY_MIN - clampedDistance) / extraRange))
        : 0;
    return CAMERA_FOV_DEFAULT - (CAMERA_FOV_DEFAULT - CAMERA_FOV_MAX_ZOOM) * progress;
}

export function getActivePointerDistance(activePointers) {
    if (activePointers.size < 2) {
        return null;
    }

    const [first, second] = Array.from(activePointers.values()).slice(0, 2);
    const deltaX = second.x - first.x;
    const deltaY = second.y - first.y;
    return Math.hypot(deltaX, deltaY);
}

export function resolveCenterPointOpacity(mapMode, isInteracting, cameraDistance) {
    if (isInteracting) {
        return 0.16;
    }

    if (cameraDistance < 1.55 && mapMode === 'POLITICAL') {
        return 0.2;
    }

    if (mapMode === 'CYBER') {
        return 0.68;
    }

    return 0.34;
}
