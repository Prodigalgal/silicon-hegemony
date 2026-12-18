import { useCallback, useRef } from 'react';
import { Vector3 } from 'three';
import { vector3ToLonLat } from '../../../three/globeMath.js';
import { pickTerritoryIdByLonLat } from '../../../three/globePickingIndex.js';

export function useGlobeTerritoryPicking({
    groupRef,
    pickingIndex,
    interactionActiveRef,
    isInteracting,
    territoryIdsByTriangle,
    onTerritoryClick,
    onTerritoryHover,
    onTerritoryOut,
}) {
    const hoveredTerritoryRef = useRef(null);
    const lastHoverPickAtMsRef = useRef(0);
    const pickingLocalPointRef = useRef(new Vector3());

    const pickTerritory = useCallback((event) => {
        if (!groupRef.current || !event.point) {
            return null;
        }

        const localPoint = groupRef.current.worldToLocal(pickingLocalPointRef.current.copy(event.point));
        const lonLat = vector3ToLonLat(localPoint);
        if (!lonLat) {
            return null;
        }

        return pickTerritoryIdByLonLat(lonLat.longitude, lonLat.latitude, pickingIndex);
    }, [groupRef, pickingIndex]);

    const handlePointerMove = useCallback((event) => {
        event.stopPropagation();

        if (isInteracting || interactionActiveRef?.current) {
            if (hoveredTerritoryRef.current) {
                hoveredTerritoryRef.current = null;
                onTerritoryOut?.();
            }
            return;
        }

        const now = performance.now();
        if (now - lastHoverPickAtMsRef.current < 33) {
            return;
        }
        lastHoverPickAtMsRef.current = now;

        const territoryId = pickTerritory(event);
        if (territoryId === hoveredTerritoryRef.current) {
            return;
        }

        hoveredTerritoryRef.current = territoryId;
        if (!territoryId) {
            onTerritoryOut?.();
            return;
        }

        const sourceEvent = event.nativeEvent || event.sourceEvent || {};
        onTerritoryHover?.({
            clientX: sourceEvent.clientX,
            clientY: sourceEvent.clientY,
        }, territoryId);
    }, [interactionActiveRef, isInteracting, onTerritoryHover, onTerritoryOut, pickTerritory]);

    const handlePointerOut = useCallback(() => {
        hoveredTerritoryRef.current = null;
        onTerritoryOut?.();
    }, [onTerritoryOut]);

    const handleEmptySurfaceClick = useCallback((event) => {
        event.stopPropagation();
        onTerritoryClick?.(null);
    }, [onTerritoryClick]);

    const handleFillClick = useCallback((event) => {
        event.stopPropagation();
        const territoryId = territoryIdsByTriangle[event.faceIndex];
        onTerritoryClick?.(territoryId ?? null);
    }, [territoryIdsByTriangle, onTerritoryClick]);

    return { handlePointerMove, handlePointerOut, handleEmptySurfaceClick, handleFillClick };
}
