import React, { useCallback, useEffect, useRef, useState } from 'react';
import { useDispatch, useSelector } from 'react-redux';
import { ACTION_TYPES } from '@silicon-hegemony/core/game/constants.js';
import { UNIT_ENTITY_TYPES } from '@silicon-hegemony/core/game/totalWarSandboxSchema.js';
import { playerActionDraftSet, territorySelected } from '@silicon-hegemony/core/store/gameSlice.js';
import { selectMapMode } from '@silicon-hegemony/core/store/selectors.js';
import { WorldMapV3Runtime } from '../map-v3/WorldMapV3Runtime.js';
import { loadMapV3GeometryCache } from '@silicon-hegemony/core/game/mapV3GeometryCache.js';

const ZOOM_BUTTON_STEP = 8;
const SANDBOX_DEPLOY_COUNT_MIN = 1;
const SANDBOX_DEPLOY_COUNT_MAX = 5;

function normalizeSandboxDeployCount(value) {
    const numericValue = Number(value);
    if (!Number.isFinite(numericValue)) {
        return SANDBOX_DEPLOY_COUNT_MIN;
    }

    return Math.max(
        SANDBOX_DEPLOY_COUNT_MIN,
        Math.min(SANDBOX_DEPLOY_COUNT_MAX, Math.floor(numericValue)),
    );
}

function MapRuntimeV3Bridge({ data, onTerritoryHover, onTerritoryOut }) {
    const hostRef = useRef(null);
    const runtimeRef = useRef(null);
    const geometryCacheRef = useRef(null);
    const hoveredLocalDetailRef = useRef(null);
    const hoveredTerritoryIdRef = useRef(null);
    const lastClickedLocalDetailRef = useRef(null);
    const selectedTerritoryIdRef = useRef(null);
    const lastClickedTerritoryIdRef = useRef(null);
    const lastPreparedDeployDraftRef = useRef(null);
    const dispatch = useDispatch();
    const mapMode = useSelector(selectMapMode);
    const selectedTerritoryId = useSelector((state) => state.game.view.selectedTerritory);
    const [debugState, setDebugState] = useState(null);
    const [hoveredLocalDetail, setHoveredLocalDetail] = useState(null);
    const [hoveredTerritoryId, setHoveredTerritoryId] = useState(null);
    const [lastClickedLocalDetail, setLastClickedLocalDetail] = useState(null);
    const [lastClickedTerritoryId, setLastClickedTerritoryId] = useState(null);

    useEffect(() => {
        selectedTerritoryIdRef.current = selectedTerritoryId ?? null;
    }, [selectedTerritoryId]);

    const readSandboxToolState = useCallback(() => ({
        hoveredLocalDetail: hoveredLocalDetailRef.current,
        hoveredTerritoryId: hoveredTerritoryIdRef.current ?? null,
        lastClickedLocalDetail: lastClickedLocalDetailRef.current,
        lastClickedTerritoryId: lastClickedTerritoryIdRef.current ?? null,
        lastPreparedDeployDraft: lastPreparedDeployDraftRef.current,
        localDetailPickTargets: runtimeRef.current?.readLocalDetailPickTargets?.() ?? [],
        mapRuntime: 'v3',
        pickTargets: runtimeRef.current?.readPickTargets?.() ?? [],
        selectedTerritoryId: selectedTerritoryIdRef.current ?? null,
    }), []);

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
        const count = normalizeSandboxDeployCount(options.count);
        const draft = {
            params: {
                count,
                entity_type: entityType,
                territory_id: territoryId,
            },
            source: 'map_v3_sandbox_tools',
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

    const handleTerritoryClick = useCallback((territoryId, localDetail = null) => {
        const nextTerritoryId = territoryId ?? null;
        lastClickedLocalDetailRef.current = localDetail;
        lastClickedTerritoryIdRef.current = nextTerritoryId;
        setLastClickedLocalDetail(localDetail);
        setLastClickedTerritoryId(nextTerritoryId);
        dispatch(territorySelected(nextTerritoryId));
    }, [dispatch]);

    const handleTerritoryHover = useCallback((event, territoryId, localDetail = null) => {
        const nextTerritoryId = territoryId ?? null;
        hoveredLocalDetailRef.current = localDetail;
        hoveredTerritoryIdRef.current = nextTerritoryId;
        setHoveredLocalDetail(localDetail);
        setHoveredTerritoryId(nextTerritoryId);
        onTerritoryHover?.(event, nextTerritoryId, localDetail);
    }, [onTerritoryHover]);

    const handleTerritoryOut = useCallback(() => {
        hoveredLocalDetailRef.current = null;
        hoveredTerritoryIdRef.current = null;
        setHoveredLocalDetail(null);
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

        const runtime = new WorldMapV3Runtime({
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
            mapMode,
            selectedTerritoryId,
        });
    }, [data, mapMode, selectedTerritoryId]);

    // 加载真实多边形几何（替代中心方块马赛克）。失败不阻塞地图：
    // 未注入几何时运行时保持中心方块兜底显示。
    useEffect(() => {
        let cancelled = false;
        loadMapV3GeometryCache()
            .then((geometryCache) => {
                if (cancelled) {
                    return;
                }
                geometryCacheRef.current = geometryCache;
                runtimeRef.current?.setTerritoryGeometry?.(geometryCache);
            })
            .catch((error) => {
                if (!cancelled) {
                    console.warn(`Map V3 polygon geometry unavailable, keeping center-block fallback: ${error.message}`);
                }
            });

        return () => {
            cancelled = true;
        };
    }, []);

    // 运行时可能在几何加载完成前就绪（或反之），此处补注入。
    useEffect(() => {
        const runtime = runtimeRef.current;
        const geometryCache = geometryCacheRef.current;
        if (runtime && geometryCache) {
            runtime.setTerritoryGeometry?.(geometryCache);
        }
    });

    return (
        <div
            aria-label="Map Runtime V3"
            data-hovered-local-detail-id={hoveredLocalDetail?.id || ''}
            data-hovered-territory-id={hoveredTerritoryId || ''}
            data-last-clicked-local-detail-id={lastClickedLocalDetail?.id || ''}
            data-last-clicked-territory-id={lastClickedTerritoryId || ''}
            data-selected-territory-id={selectedTerritoryId || ''}
            data-testid="map-runtime-v3"
            role="application"
            style={{
                background: '#050b14',
                height: '100%',
                overflow: 'hidden',
                position: 'relative',
                touchAction: 'none',
                width: '100%',
            }}
        >
            <div ref={hostRef} style={{ height: '100%', width: '100%' }} />
            <div className="game-map-zoom-controls" style={zoomControlsStyle}>
                <button
                    aria-label="Zoom out"
                    onClick={() => runtimeRef.current?.zoomByPercent(-ZOOM_BUTTON_STEP)}
                    style={zoomButtonStyle}
                    type="button"
                >
                    -
                </button>
                <span className="sh-mono" style={zoomLabelStyle}>{debugState?.zoomPercent ?? '--'}%</span>
                <button
                    aria-label="Zoom in"
                    onClick={() => runtimeRef.current?.zoomByPercent(ZOOM_BUTTON_STEP)}
                    style={zoomButtonStyle}
                    type="button"
                >
                    +
                </button>
                <button
                    aria-label="Reset map"
                    onClick={() => runtimeRef.current?.resetView()}
                    style={zoomButtonStyle}
                    type="button"
                >
                    R
                </button>
            </div>
        </div>
    );
}

const zoomControlsStyle = {
    alignItems: 'center',
    backdropFilter: 'blur(12px)',
    WebkitBackdropFilter: 'blur(12px)',
    background: 'rgba(8, 13, 24, 0.78)',
    border: '1px solid rgba(148, 163, 184, 0.2)',
    borderRadius: 999,
    boxShadow: '0 8px 24px rgba(0, 0, 0, 0.45)',
    display: 'flex',
    gap: 2,
    left: '50%',
    padding: '3px 6px',
    pointerEvents: 'auto',
    position: 'absolute',
    top: 64,
    transform: 'translateX(-50%)',
    zIndex: 20,
};

const zoomButtonStyle = {
    background: 'rgba(148, 163, 184, 0.08)',
    border: '1px solid rgba(148, 163, 184, 0.16)',
    borderRadius: 999,
    color: '#e2e8f0',
    cursor: 'pointer',
    fontFamily: 'inherit',
    fontSize: 12,
    fontWeight: 700,
    height: 24,
    lineHeight: '22px',
    minWidth: 26,
    padding: '0 8px',
};

const zoomLabelStyle = {
    color: '#38bdf8',
    display: 'inline-block',
    fontSize: 11,
    fontWeight: 700,
    lineHeight: '24px',
    minWidth: 42,
    textAlign: 'center',
};

export default MapRuntimeV3Bridge;
