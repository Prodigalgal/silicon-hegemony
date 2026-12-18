import React, { useCallback, useEffect, useRef, useState } from 'react';
import { useDispatch, useSelector } from 'react-redux';
import { ACTION_TYPES } from '@silicon-hegemony/core/game/constants.js';
import { useI18n } from '../i18n/I18nContext.jsx';
import { StrategicCampaignMapRuntime } from '../map-strategic/StrategicCampaignMapRuntime.js';
import { STRATEGIC_MAP_THEMES } from '@silicon-hegemony/core/strategic/strategicMapThemes.js';
import { formationSelected, playerActionDraftSet, submitPlayerOperations, territorySelected } from '@silicon-hegemony/core/store/gameSlice.js';
import { selectMapMode } from '@silicon-hegemony/core/store/selectors.js';
import { selectMapThemeMode, showSnackbar } from '@silicon-hegemony/core/store/uiSlice.js';

const ZOOM_BUTTON_STEP = 10;

export default function MapRuntimeStrategicBridge({ data, onTerritoryHover, onTerritoryOut }) {
    const hostRef = useRef(null);
    const runtimeRef = useRef(null);
    const dataRef = useRef(data);
    dataRef.current = data;

    const dispatch = useDispatch();
    const { language } = useI18n();
    const mapMode = useSelector(selectMapMode);
    const themeKey = useSelector(selectMapThemeMode);
    const selectedTerritoryId = useSelector((state) => state.game.view.selectedTerritory);
    const selectedFormationId = useSelector((state) => state.game.view.selectedFormationId);
    const [debugState, setDebugState] = useState(null);

    const handleTerritoryClick = useCallback((territoryId) => {
        dispatch(territorySelected(territoryId ?? null));
    }, [dispatch]);

    const handleFormationSelect = useCallback((formationId) => {
        dispatch(formationSelected(formationId ?? null));
    }, [dispatch]);

    const handleQuickOrder = useCallback(async ({ missionType, formationId, fromTerritoryId, toTerritoryId }) => {
        const game = dataRef.current;
        const humanFaction = Object.values(game?.factions || {}).find((f) => f?.isHuman) || null;
        if (!humanFaction?.id) {
            dispatch(showSnackbar({ message: '当前为 AI 观战模式，无法手动指派编队行动。', severity: 'info' }));
            return;
        }
        const actionType = missionType === 'MOVE_TO_TERRITORY' ? ACTION_TYPES.MOVE : ACTION_TYPES.ATTACK;
        const fromName = game?.territories?.[fromTerritoryId]?.name || fromTerritoryId;
        const toName = game?.territories?.[toTerritoryId]?.name || toTerritoryId;

        const resultAction = await dispatch(submitPlayerOperations({
            factionId: humanFaction.id,
            actions: [{
                type: actionType,
                from_territory_id: fromTerritoryId,
                to_territory_id: toTerritoryId,
                entityPolicy: { count: 1, entityIds: [formationId] },
            }],
            metadata: {
                reason: `战略地图快捷指派：${fromName} -> ${toName}`,
            },
        }));

        if (resultAction?.meta?.requestStatus === 'rejected') {
            const rejectMsg = typeof resultAction.payload === 'string' && resultAction.payload
                ? resultAction.payload
                : (resultAction.error?.message || '指令提交失败');
            dispatch(showSnackbar({ message: rejectMsg, severity: 'error' }));
            return;
        }
        const feedback = resultAction?.payload?.playerOperationFeedback;
        if ((feedback?.rejected ?? 0) > 0 && (feedback?.accepted ?? 0) === 0) {
            const firstReason = feedback.rejectedReasons?.[0] || '指派未获批准（检查战略/编制行动点或外交状态）';
            dispatch(showSnackbar({ message: firstReason, severity: 'warning' }));
        } else {
            const label = actionType === ACTION_TYPES.ATTACK ? '进攻突击箭头已部署' : '机动调动箭头已部署';
            dispatch(showSnackbar({ message: `${label}：${fromName} → ${toName}`, severity: 'success' }));
        }
    }, [dispatch]);

    useEffect(() => {
        if (typeof window === 'undefined') return undefined;
        const sandboxTools = {
            prepareDeployEntity: (options = {}) => {
                const territoryId = options.territoryId || selectedTerritoryId;
                if (!territoryId) return { ok: false, error: 'NO_TERRITORY_SELECTED' };
                const draft = {
                    params: {
                        count: Math.max(1, Math.min(5, Math.floor(Number(options.count) || 1))),
                        entity_type: options.entityType || 'infantry',
                        territory_id: territoryId,
                    },
                    source: 'map_strategic_sandbox_tools',
                    territoryId,
                    type: ACTION_TYPES.DEPLOY_ENTITY,
                };
                dispatch(playerActionDraftSet(draft));
                return { ok: true, draft };
            },
            getRegionScreenPoint: (territoryId) => runtimeRef.current?.getRegionScreenPoint?.(territoryId) ?? null,
            getFlagHitBoxes: () => runtimeRef.current?.getFlagHitBoxes?.() ?? [],
            read: () => runtimeRef.current?.readDebug?.() ?? { mapRuntime: 'strategic' },
        };
        window.__siliconHegemonyMapSandboxTools = sandboxTools;
        return () => {
            if (window.__siliconHegemonyMapSandboxTools === sandboxTools) {
                delete window.__siliconHegemonyMapSandboxTools;
            }
        };
    }, [dispatch, selectedTerritoryId]);

    const callbacksRef = useRef({});
    callbacksRef.current = {
        onTerritoryClick: handleTerritoryClick,
        onTerritoryHover,
        onTerritoryOut,
        onFormationSelect: handleFormationSelect,
        onQuickOrder: handleQuickOrder,
    };

    useEffect(() => {
        if (!hostRef.current || runtimeRef.current) return undefined;
        const runtime = new StrategicCampaignMapRuntime({
            container: hostRef.current,
            onDebugChange: setDebugState,
            onTerritoryClick: (...args) => callbacksRef.current.onTerritoryClick?.(...args),
            onTerritoryHover: (...args) => callbacksRef.current.onTerritoryHover?.(...args),
            onTerritoryOut: (...args) => callbacksRef.current.onTerritoryOut?.(...args),
            onFormationSelect: (...args) => callbacksRef.current.onFormationSelect?.(...args),
            onQuickOrder: (...args) => callbacksRef.current.onQuickOrder?.(...args),
        });
        runtimeRef.current = runtime;
        return () => {
            runtime.dispose();
            runtimeRef.current = null;
        };
    }, []);

    useEffect(() => {
        runtimeRef.current?.update({
            data,
            mapMode,
            selectedTerritoryId,
            selectedFormationId,
            themeKey,
            language,
        });
    }, [data, mapMode, selectedTerritoryId, selectedFormationId, themeKey, language]);

    const isPaper = themeKey === STRATEGIC_MAP_THEMES.PAPER_STAFF;

    return (
        <div
            aria-label="Strategic Campaign Map"
            data-map-runtime="strategic"
            data-map-theme={themeKey}
            data-selected-territory-id={selectedTerritoryId || ''}
            data-selected-formation-id={selectedFormationId || ''}
            data-testid="map-runtime-strategic"
            role="application"
            style={{
                background: isPaper ? '#cad8e0' : '#060c15',
                height: '100%',
                overflow: 'hidden',
                position: 'relative',
                touchAction: 'none',
                width: '100%',
            }}
        >
            <div ref={hostRef} style={{ height: '100%', width: '100%' }} />
            <div
                className="game-map-zoom-controls"
                style={{
                    alignItems: 'center',
                    backdropFilter: 'blur(12px)',
                    WebkitBackdropFilter: 'blur(12px)',
                    background: isPaper ? 'rgba(255, 252, 244, 0.88)' : 'rgba(8, 13, 24, 0.82)',
                    border: isPaper ? '1px solid rgba(55, 65, 81, 0.28)' : '1px solid rgba(148, 163, 184, 0.22)',
                    borderRadius: 999,
                    boxShadow: '0 8px 24px rgba(0, 0, 0, 0.22)',
                    display: 'flex',
                    gap: 3,
                    left: '50%',
                    padding: '3px 6px',
                    pointerEvents: 'auto',
                    position: 'absolute',
                    top: 64,
                    transform: 'translateX(-50%)',
                    zIndex: 20,
                }}
            >
                <button
                    aria-label="Zoom out"
                    onClick={() => runtimeRef.current?.zoomByPercent(-ZOOM_BUTTON_STEP)}
                    style={zoomBtnStyle(isPaper)}
                    type="button"
                >
                    -
                </button>
                <span
                    className="sh-mono"
                    style={{
                        color: isPaper ? '#1e40af' : '#38bdf8',
                        display: 'inline-block',
                        fontSize: 11,
                        fontWeight: 700,
                        lineHeight: '24px',
                        minWidth: 42,
                        textAlign: 'center',
                    }}
                >
                    {debugState?.zoomPercent ?? 10}%
                </span>
                <button
                    aria-label="Zoom in"
                    onClick={() => runtimeRef.current?.zoomByPercent(ZOOM_BUTTON_STEP)}
                    style={zoomBtnStyle(isPaper)}
                    type="button"
                >
                    +
                </button>
                <button
                    aria-label="Reset map"
                    onClick={() => runtimeRef.current?.resetView()}
                    style={zoomBtnStyle(isPaper)}
                    type="button"
                >
                    R
                </button>
            </div>
        </div>
    );
}

function zoomBtnStyle(isPaper) {
    return {
        background: isPaper ? 'rgba(30, 41, 59, 0.08)' : 'rgba(148, 163, 184, 0.1)',
        border: isPaper ? '1px solid rgba(55, 65, 81, 0.2)' : '1px solid rgba(148, 163, 184, 0.18)',
        borderRadius: 999,
        color: isPaper ? '#1f2937' : '#e2e8f0',
        cursor: 'pointer',
        fontFamily: 'inherit',
        fontSize: 12,
        fontWeight: 700,
        height: 24,
        lineHeight: '22px',
        minWidth: 26,
        padding: '0 8px',
    };
}
