import React, { useCallback, useEffect, useMemo, useRef, useState } from 'react';
import { useDispatch, useSelector } from 'react-redux';
import { useTerritoryGeometryContext } from '../context/TerritoryGeometryContext.jsx';
import { ACTION_TYPES } from '@silicon-hegemony/core/game/constants.js';
import { UNIT_ENTITY_TYPES } from '@silicon-hegemony/core/game/totalWarSandboxSchema.js';
import { playerActionDraftSet, territorySelected } from '@silicon-hegemony/core/store/gameSlice.js';
import { selectMapMode } from '@silicon-hegemony/core/store/selectors.js';
import { buildMapV2GeometrySnapshot, WorldMapRuntime } from '../map-v2/WorldMapRuntime.js';
import { lonLatToVector3 } from '../three/globeMath.js';

const ZOOM_BUTTON_STEP = 8;
const PICK_TARGET_LIMIT = 12;

function MapRuntimeBridge({ data, onTerritoryHover, onTerritoryOut }) {
    const hostRef = useRef(null);
    const runtimeRef = useRef(null);
    const hoveredTerritoryIdRef = useRef(null);
    const selectedTerritoryIdRef = useRef(null);
    const lastClickedTerritoryIdRef = useRef(null);
    const lastPreparedDeployDraftRef = useRef(null);
    const dispatch = useDispatch();
    const mapMode = useSelector(selectMapMode);
    const selectedTerritoryId = useSelector((state) => state.game.view.selectedTerritory);
    const {
        geometryCache,
        geometryOutlineCache,
        loading,
        requestGeometryOutlineCache,
        territoryCatalog,
    } = useTerritoryGeometryContext();
    const [debugState, setDebugState] = useState(null);
    const [hoveredTerritoryId, setHoveredTerritoryId] = useState(null);
    const [lastClickedTerritoryId, setLastClickedTerritoryId] = useState(null);

    useEffect(() => {
        requestGeometryOutlineCache?.();
    }, [requestGeometryOutlineCache]);

    useEffect(() => {
        selectedTerritoryIdRef.current = selectedTerritoryId ?? null;
    }, [selectedTerritoryId]);

    const geometrySnapshot = useMemo(
        () => buildMapV2GeometrySnapshot(geometryOutlineCache || geometryCache),
        [geometryCache, geometryOutlineCache],
    );

    const buildPickTargets = useCallback(() => {
        const runtime = runtimeRef.current;
        const rect = runtime?.renderer?.domElement?.getBoundingClientRect?.();
        if (!runtime || !rect?.width || !rect?.height || !Array.isArray(runtime.territoryCenters)) {
            return [];
        }

        const centerX = rect.left + rect.width / 2;
        const centerY = rect.top + rect.height / 2;
        return runtime.territoryCenters
            .map((center) => {
                if (!Number.isFinite(center?.longitude) || !Number.isFinite(center?.latitude) || !center.territoryId) {
                    return null;
                }

                const worldPosition = runtime.globeGroup.localToWorld(
                    lonLatToVector3(center.longitude, center.latitude, 1).clone(),
                );
                if (worldPosition.z <= 0) {
                    return null;
                }

                const projected = worldPosition.clone().project(runtime.camera);
                if (
                    !Number.isFinite(projected.x)
                    || !Number.isFinite(projected.y)
                    || projected.z < -1
                    || projected.z > 1
                ) {
                    return null;
                }

                const clientX = rect.left + ((projected.x + 1) / 2) * rect.width;
                const clientY = rect.top + ((1 - projected.y) / 2) * rect.height;
                const margin = 12;
                if (
                    clientX < rect.left + margin
                    || clientX > rect.right - margin
                    || clientY < rect.top + margin
                    || clientY > rect.bottom - margin
                ) {
                    return null;
                }

                return {
                    clientX: Math.round(clientX),
                    clientY: Math.round(clientY),
                    distanceFromCenter: Math.round(Math.hypot(clientX - centerX, clientY - centerY)),
                    latitude: Number(center.latitude.toFixed(4)),
                    longitude: Number(center.longitude.toFixed(4)),
                    territoryId: center.territoryId,
                };
            })
            .filter(Boolean)
            .sort((left, right) => left.distanceFromCenter - right.distanceFromCenter)
            .slice(0, PICK_TARGET_LIMIT);
    }, []);

    const readSandboxToolState = useCallback(() => ({
        hoveredTerritoryId: hoveredTerritoryIdRef.current ?? null,
        lastClickedTerritoryId: lastClickedTerritoryIdRef.current ?? null,
        lastPreparedDeployDraft: lastPreparedDeployDraftRef.current,
        mapRuntime: 'v2',
        pickTargets: buildPickTargets(),
        selectedTerritoryId: selectedTerritoryIdRef.current ?? null,
    }), [buildPickTargets]);

    const prepareDeployEntityDraft = useCallback((options = {}) => {
        const territoryId = options.territoryId
            || selectedTerritoryIdRef.current
            || hoveredTerritoryIdRef.current
            || lastClickedTerritoryIdRef.current;
        if (!territoryId) {
            return {
                error: 'NO_TERRITORY_SELECTED',
                ok: false,
                state: readSandboxToolState(),
            };
        }

        const entityType = typeof options.entityType === 'string' && options.entityType
            ? options.entityType
            : UNIT_ENTITY_TYPES.INFANTRY;
        const draft = {
            params: {
                entity_type: entityType,
                territory_id: territoryId,
            },
            source: 'map_sandbox_tools',
            territoryId,
            type: ACTION_TYPES.DEPLOY_ENTITY,
        };
        lastPreparedDeployDraftRef.current = draft;
        dispatch(playerActionDraftSet(draft));

        return {
            draft,
            ok: true,
            state: readSandboxToolState(),
        };
    }, [dispatch, readSandboxToolState]);

    const handleTerritoryClick = useCallback((territoryId) => {
        const nextTerritoryId = territoryId ?? null;
        lastClickedTerritoryIdRef.current = nextTerritoryId;
        setLastClickedTerritoryId(nextTerritoryId);
        dispatch(territorySelected(nextTerritoryId));
    }, [dispatch]);

    const handleTerritoryHover = useCallback((event, territoryId) => {
        const nextTerritoryId = territoryId ?? null;
        hoveredTerritoryIdRef.current = nextTerritoryId;
        setHoveredTerritoryId(nextTerritoryId);
        onTerritoryHover?.(event, nextTerritoryId);
    }, [onTerritoryHover]);

    const handleTerritoryOut = useCallback(() => {
        hoveredTerritoryIdRef.current = null;
        setHoveredTerritoryId(null);
        onTerritoryOut?.();
    }, [onTerritoryOut]);

    useEffect(() => {
        if (typeof window === 'undefined') {
            return undefined;
        }

        const sandboxTools = {
            prepareDeployEntity: prepareDeployEntityDraft,
            read: readSandboxToolState,
        };
        const renderSandboxTools = () => JSON.stringify(readSandboxToolState(), null, 2);

        window.__siliconHegemonyMapSandboxTools = sandboxTools;
        window.render_map_sandbox_tools_to_text = renderSandboxTools;

        return () => {
            if (window.__siliconHegemonyMapSandboxTools === sandboxTools) {
                delete window.__siliconHegemonyMapSandboxTools;
            }
            if (window.render_map_sandbox_tools_to_text === renderSandboxTools) {
                delete window.render_map_sandbox_tools_to_text;
            }
        };
    }, [prepareDeployEntityDraft, readSandboxToolState]);

    useEffect(() => {
        if (!hostRef.current || runtimeRef.current) {
            return undefined;
        }

        const runtime = new WorldMapRuntime({
            container: hostRef.current,
            onDebugChange: setDebugState,
            onTerritoryClick: handleTerritoryClick,
            onTerritoryHover: handleTerritoryHover,
            onTerritoryOut: handleTerritoryOut,
        });
        runtimeRef.current = runtime;

        return () => {
            runtime.dispose();
            runtimeRef.current = null;
        };
    }, [handleTerritoryClick, handleTerritoryHover, handleTerritoryOut]);

    useEffect(() => {
        runtimeRef.current?.update({
            data,
            geometry: geometrySnapshot,
            mapMode,
            selectedTerritoryId,
            territoryCatalog,
        });
    }, [data, geometrySnapshot, mapMode, selectedTerritoryId, territoryCatalog]);

    return (
        <div
            aria-label="Map Runtime V2"
            data-hovered-territory-id={hoveredTerritoryId || ''}
            data-last-clicked-territory-id={lastClickedTerritoryId || ''}
            data-selected-territory-id={selectedTerritoryId || ''}
            data-testid="map-runtime-v2"
            role="application"
            style={{
                background: '#02060b',
                height: '100%',
                overflow: 'hidden',
                position: 'relative',
                touchAction: 'none',
                width: '100%',
            }}
        >
            <div ref={hostRef} style={{ height: '100%', width: '100%' }} />
            {loading || !territoryCatalog ? (
                <div style={loadingOverlayStyle}>
                    MAP V2 INIT
                </div>
            ) : null}
            <div className="game-map-zoom-controls" style={zoomControlsStyle}>
                <button
                    aria-label="Zoom out"
                    onClick={() => runtimeRef.current?.zoomByPercent(-ZOOM_BUTTON_STEP)}
                    style={zoomButtonStyle}
                    type="button"
                >
                    -
                </button>
                <span style={zoomLabelStyle}>{debugState?.zoomPercent ?? '--'}%</span>
                <button
                    aria-label="Zoom in"
                    onClick={() => runtimeRef.current?.zoomByPercent(ZOOM_BUTTON_STEP)}
                    style={zoomButtonStyle}
                    type="button"
                >
                    +
                </button>
                <button
                    aria-label="Reset map view"
                    onClick={() => runtimeRef.current?.resetView()}
                    style={zoomButtonStyle}
                    type="button"
                >
                    R
                </button>
                <span style={runtimeBadgeStyle}>V2</span>
            </div>
        </div>
    );
}

const zoomControlsStyle = {
    alignItems: 'center',
    background: 'rgba(2, 8, 14, 0.78)',
    border: '1px solid rgba(125, 248, 255, 0.22)',
    bottom: 68,
    display: 'flex',
    gap: 6,
    left: 'calc(50% - 220px)',
    padding: '6px 8px',
    position: 'absolute',
    zIndex: 14,
};

const zoomButtonStyle = {
    alignItems: 'center',
    background: 'rgba(5, 14, 24, 0.92)',
    border: '1px solid rgba(125, 248, 255, 0.28)',
    color: '#e7fbff',
    cursor: 'pointer',
    display: 'inline-flex',
    fontFamily: 'inherit',
    fontSize: 14,
    fontWeight: 900,
    height: 30,
    justifyContent: 'center',
    lineHeight: 1,
    minWidth: 30,
    padding: 0,
};

const zoomLabelStyle = {
    color: '#e7fbff',
    fontSize: 12,
    fontWeight: 800,
    minWidth: 38,
    textAlign: 'center',
};

const runtimeBadgeStyle = {
    borderLeft: '1px solid rgba(125, 248, 255, 0.22)',
    color: '#7df8ff',
    fontSize: 11,
    fontWeight: 900,
    letterSpacing: '0.08em',
    paddingLeft: 8,
};

const loadingOverlayStyle = {
    background: 'rgba(2, 8, 14, 0.72)',
    border: '1px solid rgba(125, 248, 255, 0.24)',
    color: '#7df8ff',
    fontSize: 12,
    fontWeight: 900,
    left: 28,
    letterSpacing: '0.08em',
    padding: '6px 9px',
    position: 'absolute',
    top: 28,
    zIndex: 6,
};

export default React.memo(MapRuntimeBridge);
