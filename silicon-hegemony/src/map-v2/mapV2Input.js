import { normalizeLongitude, vector3ToLonLat } from '../three/globeMath.js';
import { clamp, findNearestTerritoryId } from './mapV2Math.js';
import { HOVER_INTERVAL_MS } from './mapV2Atlas.js';
import { CAMERA_DISTANCE_MAX, CAMERA_DISTANCE_MIN } from './mapV2Settings.js';

export function bindInput(runtime) {
    const canvas = runtime.renderer.domElement;
    runtime.handlePointerDown = (event) => runtime.onPointerDown(event);
    runtime.handlePointerMove = (event) => runtime.onPointerMove(event);
    runtime.handlePointerUp = (event) => runtime.onPointerUp(event);
    runtime.handlePointerLeave = () => runtime.clearHover();
    runtime.handleWheel = (event) => runtime.onWheel(event);
    canvas.addEventListener('pointerdown', runtime.handlePointerDown);
    canvas.addEventListener('pointermove', runtime.handlePointerMove);
    canvas.addEventListener('pointerup', runtime.handlePointerUp);
    canvas.addEventListener('pointercancel', runtime.handlePointerUp);
    canvas.addEventListener('pointerleave', runtime.handlePointerLeave);
    canvas.addEventListener('wheel', runtime.handleWheel, { passive: false });
}

export function unbindInput(runtime) {
    const canvas = runtime.renderer?.domElement;
    if (!canvas) return;
    canvas.removeEventListener('pointerdown', runtime.handlePointerDown);
    canvas.removeEventListener('pointermove', runtime.handlePointerMove);
    canvas.removeEventListener('pointerup', runtime.handlePointerUp);
    canvas.removeEventListener('pointercancel', runtime.handlePointerUp);
    canvas.removeEventListener('pointerleave', runtime.handlePointerLeave);
    canvas.removeEventListener('wheel', runtime.handleWheel);
}

export function onPointerDown(runtime, event) {
    runtime.pointerState = {
        hasDragged: false,
        pointerId: event.pointerId,
        startX: event.clientX,
        startY: event.clientY,
        x: event.clientX,
        y: event.clientY,
    };
    runtime.interactionLod = 'reduced';
    runtime.applyInteractionLod();
    runtime.renderer.domElement.setPointerCapture?.(event.pointerId);
    runtime.scheduleRender();
}

export function onPointerMove(runtime, event) {
    if (!runtime.pointerState) {
        runtime.handleHover(event);
        return;
    }

    const deltaX = event.clientX - runtime.pointerState.x;
    const deltaY = event.clientY - runtime.pointerState.y;
    runtime.pointerState.x = event.clientX;
    runtime.pointerState.y = event.clientY;
    if (Math.abs(event.clientX - runtime.pointerState.startX) + Math.abs(event.clientY - runtime.pointerState.startY) > 4) {
        runtime.pointerState.hasDragged = true;
    }

    const sensitivity = runtime.resolveDragSensitivity();
    runtime.rotation[0] = normalizeLongitude(runtime.rotation[0] + deltaX * 0.25 * sensitivity);
    runtime.rotation[1] = clamp(runtime.rotation[1] - deltaY * 0.16 * sensitivity, -75, 75);
    runtime.applyRotation();
    runtime.scheduleRender();
}

export function onPointerUp(runtime, event) {
    const pointerState = runtime.pointerState;
    runtime.pointerState = null;
    runtime.interactionLod = 'normal';
    runtime.applyInteractionLod();
    runtime.renderer.domElement.releasePointerCapture?.(event.pointerId);
    if (pointerState && !pointerState.hasDragged) {
        const territoryId = runtime.pickTerritoryFromEvent(event);
        runtime.onTerritoryClick?.(territoryId ?? null);
    }
    runtime.scheduleRender();
}

export function onWheel(runtime, event) {
    event.preventDefault();
    runtime.zoomByPercent(event.deltaY < 0 ? 7 : -7);
}

export function handleHover(runtime, event) {
    const now = performance.now();
    if (now - runtime.lastHoverAt < HOVER_INTERVAL_MS) {
        return;
    }
    runtime.lastHoverAt = now;
    const territoryId = runtime.pickTerritoryFromEvent(event);
    if (territoryId === runtime.hoveredTerritoryId) {
        return;
    }

    runtime.hoveredTerritoryId = territoryId;
    if (territoryId) {
        runtime.onTerritoryHover?.({ clientX: event.clientX, clientY: event.clientY }, territoryId);
    } else {
        runtime.onTerritoryOut?.();
    }
}

export function clearHover(runtime) {
    if (runtime.hoveredTerritoryId) {
        runtime.hoveredTerritoryId = null;
        runtime.onTerritoryOut?.();
    }
}

export function pickTerritoryFromEvent(runtime, event) {
    const rect = runtime.renderer.domElement.getBoundingClientRect();
    if (!rect.width || !rect.height) {
        return null;
    }

    runtime.pointerNdc.set(
        ((event.clientX - rect.left) / rect.width) * 2 - 1,
        -(((event.clientY - rect.top) / rect.height) * 2 - 1),
    );
    runtime.raycaster.setFromCamera(runtime.pointerNdc, runtime.camera);
    const [hit] = runtime.raycaster.intersectObject(runtime.globeMesh, false);
    if (!hit) {
        return null;
    }

    const localPoint = runtime.globeGroup.worldToLocal(hit.point.clone()).normalize();
    const lonLat = vector3ToLonLat(localPoint);
    if (!lonLat) {
        return null;
    }

    return findNearestTerritoryId(lonLat, runtime.territoryCenters);
}

export function setZoomPercent(runtime, zoomPercent) {
    const clampedZoom = clamp(zoomPercent, 0, 100);
    runtime.cameraDistance = CAMERA_DISTANCE_MAX
        - (clampedZoom / 100) * (CAMERA_DISTANCE_MAX - CAMERA_DISTANCE_MIN);
    runtime.applyCamera();
    runtime.scheduleRender();
}

export function getZoomPercent(runtime) {
    return Math.round(
        ((CAMERA_DISTANCE_MAX - runtime.cameraDistance) / (CAMERA_DISTANCE_MAX - CAMERA_DISTANCE_MIN)) * 100,
    );
}

export function resolveDragSensitivity(runtime) {
    const normalizedZoom = clamp(runtime.getZoomPercent() / 150, 0, 1);
    return Math.max(0.22, 1 - normalizedZoom * 0.78);
}
