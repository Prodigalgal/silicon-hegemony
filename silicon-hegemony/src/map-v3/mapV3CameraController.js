import {
    HOVER_INTERVAL_MS,
    LOCAL_DETAIL_PICK_RADIUS_SCREEN_PX,
    PICK_RADIUS_WORLD_BASE,
    WORLD_HEIGHT,
    WORLD_WIDTH,
    clamp,
} from './mapV3Constants.js';

export function bindMapV3Input(runtime) {
    const canvas = runtime.renderer.domElement;
    runtime.handlePointerDown = (event) => onPointerDown(runtime, event);
    runtime.handlePointerMove = (event) => onPointerMove(runtime, event);
    runtime.handlePointerUp = (event) => onPointerUp(runtime, event);
    runtime.handlePointerLeave = () => onPointerLeave(runtime);
    runtime.handleWheel = (event) => {
        event.preventDefault();
        runtime.zoomByPercent(event.deltaY < 0 ? 7 : -7);
    };
    canvas.addEventListener('pointerdown', runtime.handlePointerDown);
    canvas.addEventListener('pointermove', runtime.handlePointerMove);
    canvas.addEventListener('pointerup', runtime.handlePointerUp);
    canvas.addEventListener('pointercancel', runtime.handlePointerUp);
    canvas.addEventListener('pointerleave', runtime.handlePointerLeave);
    canvas.addEventListener('wheel', runtime.handleWheel, { passive: false });
}

export function unbindMapV3Input(runtime) {
    const canvas = runtime.renderer?.domElement;
    if (!canvas) return;
    canvas.removeEventListener('pointerdown', runtime.handlePointerDown);
    canvas.removeEventListener('pointermove', runtime.handlePointerMove);
    canvas.removeEventListener('pointerup', runtime.handlePointerUp);
    canvas.removeEventListener('pointercancel', runtime.handlePointerUp);
    canvas.removeEventListener('pointerleave', runtime.handlePointerLeave);
    canvas.removeEventListener('wheel', runtime.handleWheel);
}

function onPointerDown(runtime, event) {
    if (event.pointerType === 'mouse' && event.button !== 0) return;
    runtime.pointerState = {
        hasDragged: false,
        pointerId: event.pointerId,
        startX: event.clientX,
        startY: event.clientY,
        x: event.clientX,
        y: event.clientY,
    };
    runtime.renderer.domElement.setPointerCapture?.(event.pointerId);
    runtime.setInteractionLod('reduced');
}

function onPointerMove(runtime, event) {
    if (!runtime.pointerState) {
        updateHover(runtime, event);
        return;
    }
    const deltaX = event.clientX - runtime.pointerState.x;
    const deltaY = event.clientY - runtime.pointerState.y;
    runtime.pointerState.x = event.clientX;
    runtime.pointerState.y = event.clientY;
    if (Math.abs(event.clientX - runtime.pointerState.startX) + Math.abs(event.clientY - runtime.pointerState.startY) > 4) {
        runtime.pointerState.hasDragged = true;
    }
    const rect = resolveCanvasSize(runtime);
    const visible = resolveVisibleSize(runtime);
    const sensitivity = resolveDragSensitivity(runtime);
    runtime.cameraPosition.x -= (deltaX / Math.max(1, rect.width)) * visible.width * sensitivity * 1.35;
    runtime.cameraPosition.y += (deltaY / Math.max(1, rect.height)) * visible.height * sensitivity * 1.35;
    clampCameraPosition(runtime);
    applyMapV3Camera(runtime);
    runtime.updateLocalDetails(runtime.latestData, runtime.latestMapMode);
    runtime.scheduleRender();
}

function onPointerUp(runtime, event) {
    const pointerState = runtime.pointerState;
    runtime.pointerState = null;
    runtime.renderer.domElement.releasePointerCapture?.(event.pointerId);
    runtime.setInteractionLod('normal');
    runtime.updateLocalDetails(runtime.latestData, runtime.latestMapMode);
    if (pointerState && !pointerState.hasDragged) {
        const target = pickMapTargetFromEvent(runtime, event);
        runtime.lastClickedLocalDetail = target.localDetail;
        runtime.onTerritoryClick?.(target.territoryId, target.localDetail);
    }
}

function onPointerLeave(runtime) {
    runtime.pointerState = null;
    runtime.setInteractionLod('normal');
    runtime.updateLocalDetails(runtime.latestData, runtime.latestMapMode);
    if (runtime.hoveredTerritoryId) {
        runtime.hoveredTerritoryId = null;
        runtime.hoveredLocalDetail = null;
        runtime.onTerritoryOut?.();
    }
}

function updateHover(runtime, event) {
    const now = performance.now();
    if (now - runtime.lastHoverAt < HOVER_INTERVAL_MS) return;
    runtime.lastHoverAt = now;
    const target = pickMapTargetFromEvent(runtime, event);
    const territoryId = target.territoryId;
    const localDetail = target.localDetail;
    if (territoryId === runtime.hoveredTerritoryId && (localDetail?.id || null) === (runtime.hoveredLocalDetail?.id || null)) {
        return;
    }
    runtime.hoveredTerritoryId = territoryId;
    runtime.hoveredLocalDetail = localDetail;
    if (territoryId) {
        runtime.onTerritoryHover?.(event, territoryId, localDetail);
    } else {
        runtime.hoveredLocalDetail = null;
        runtime.onTerritoryOut?.();
    }
}

function pickMapTargetFromEvent(runtime, event) {
    const localDetail = pickLocalDetailFromEvent(runtime, event);
    if (localDetail) return { localDetail, territoryId: localDetail.territoryId || null };
    return { localDetail: null, territoryId: pickTerritoryFromEvent(runtime, event) };
}

function pickLocalDetailFromEvent(runtime, event) {
    if (!runtime.shouldRenderLocalDetails() || runtime.localDetailPickTargets.length === 0) return null;
    const coordinate = screenToMapCoordinate(runtime, event);
    const rect = runtime.renderer.domElement.getBoundingClientRect();
    if (!rect.width || !rect.height || !event || !coordinate) return null;
    const visible = resolveVisibleSize(runtime);
    const pickRadius = Math.max(
        (LOCAL_DETAIL_PICK_RADIUS_SCREEN_PX / rect.width) * visible.width,
        (LOCAL_DETAIL_PICK_RADIUS_SCREEN_PX / rect.height) * visible.height,
    );
    let best = null;
    let bestDistance = Infinity;
    for (let i = 0; i < runtime.localDetailPickTargets.length; i += 1) {
        const target = runtime.localDetailPickTargets[i];
        const distance = Math.hypot(target.x - coordinate.x, target.y - coordinate.y);
        if (distance < bestDistance) {
            best = target;
            bestDistance = distance;
        }
    }
    return best && bestDistance <= pickRadius ? best : null;
}

function pickTerritoryFromEvent(runtime, event) {
    const coordinate = screenToMapCoordinate(runtime, event);
    if (!coordinate) return null;
    const pickRadius = PICK_RADIUS_WORLD_BASE / Math.max(0.8, Math.sqrt(runtime.cameraZoom));
    let best = null;
    let bestDistance = Infinity;
    for (let i = 0; i < runtime.territoryCenters.length; i += 1) {
        const center = runtime.territoryCenters[i];
        const distance = Math.hypot(center.x - coordinate.x, center.y - coordinate.y);
        if (distance < bestDistance) {
            best = center;
            bestDistance = distance;
        }
    }
    return best && bestDistance <= pickRadius ? best.territoryId : null;
}

function screenToMapCoordinate(runtime, event) {
    const rect = runtime.renderer.domElement.getBoundingClientRect();
    if (!rect.width || !rect.height) return null;
    const ndcX = ((event.clientX - rect.left) / rect.width) * 2 - 1;
    const ndcY = 1 - ((event.clientY - rect.top) / rect.height) * 2;
    const visible = resolveVisibleSize(runtime);
    return {
        x: runtime.cameraPosition.x + ndcX * visible.width / 2,
        y: runtime.cameraPosition.y + ndcY * visible.height / 2,
    };
}

export function resolveCanvasSize(runtime) {
    if (!runtime.canvasSizeCache) {
        const rect = runtime.renderer.domElement.getBoundingClientRect();
        runtime.canvasSizeCache = { width: rect.width, height: rect.height };
    }
    return runtime.canvasSizeCache;
}

export function updateBaseVisibleSize(runtime, aspect) {
    const worldAspect = WORLD_WIDTH / WORLD_HEIGHT;
    if (aspect >= worldAspect) {
        runtime.baseVisibleHeight = WORLD_HEIGHT * 1.08;
        runtime.baseVisibleWidth = runtime.baseVisibleHeight * aspect;
    } else {
        runtime.baseVisibleWidth = WORLD_WIDTH * 1.08;
        runtime.baseVisibleHeight = runtime.baseVisibleWidth / aspect;
    }
}

export function resolveVisibleSize(runtime) {
    return {
        height: runtime.baseVisibleHeight / runtime.cameraZoom,
        width: runtime.baseVisibleWidth / runtime.cameraZoom,
    };
}

export function clampCameraPosition(runtime) {
    const visible = resolveVisibleSize(runtime);
    const limitX = Math.max(0, WORLD_WIDTH / 2 - visible.width / 2);
    const limitY = Math.max(0, WORLD_HEIGHT / 2 - visible.height / 2);
    runtime.cameraPosition.x = clamp(runtime.cameraPosition.x, -limitX, limitX);
    runtime.cameraPosition.y = clamp(runtime.cameraPosition.y, -limitY, limitY);
}

export function applyMapV3Camera(runtime) {
    clampCameraPosition(runtime);
    runtime.camera.left = -runtime.baseVisibleWidth / 2;
    runtime.camera.right = runtime.baseVisibleWidth / 2;
    runtime.camera.top = runtime.baseVisibleHeight / 2;
    runtime.camera.bottom = -runtime.baseVisibleHeight / 2;
    runtime.camera.zoom = runtime.cameraZoom;
    runtime.camera.position.x = runtime.cameraPosition.x;
    runtime.camera.position.y = runtime.cameraPosition.y;
    runtime.camera.updateProjectionMatrix();
}

export function resolveDragSensitivity(runtime) {
    const normalizedZoom = clamp(runtime.getZoomPercent() / 100, 0, 1);
    return Math.max(0.16, 1 - normalizedZoom * 0.84);
}
