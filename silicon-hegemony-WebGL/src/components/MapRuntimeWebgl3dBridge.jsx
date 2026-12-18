import React, { useCallback, useEffect, useMemo, useRef, useState } from 'react';
import { useDispatch, useSelector, useStore } from 'react-redux';
import { useI18n } from '../i18n/I18nContext.jsx';
import { selectMapMode } from '@silicon-hegemony/core/store/selectors.js';
import {
    armedBuildSiteKindSet,
    buildBarClosed,
    sandboxToolChanged,
    selectArmedBuildSiteKind,
    selectBuildBarOpen,
    selectFogOfWarEnabled,
    selectFrontlineOrderMode,
    selectMapThemeMode,
    selectPreferredAirMission,
    selectPreferredNavalMission,
    selectSandboxTool,
    selectShowAiBubbles,
    selectShowRailFlow,
    showSnackbar,
} from '@silicon-hegemony/core/store/uiSlice.js';
import { areBroadcastBubblesEqual, selectActiveBroadcastBubbles } from '@silicon-hegemony/core/store/hudSnapshotSelectors.js';
import { tacticalAudio } from '../services/tacticalAudio.js';
import {
    applySandboxInjection,
    formationSelected,
    formationSelectionToggled,
    formationsSelected,
    playerActionDraftSet,
    submitPlayerOperations,
    territorySelected,
} from '@silicon-hegemony/core/store/gameSlice.js';
import { ACTION_TYPES } from '@silicon-hegemony/core/game/constants.js';
import { canShareTerritoryAccess } from '@silicon-hegemony/core/game/diplomacySystem.js';
import { AIR_MISSION_MODES, NAVAL_MISSION_MODES, supportsAirMission, supportsNavalMission } from '@silicon-hegemony/core/game/missions/airNavalMission.js';
import { getBattlefieldSimulation } from '@silicon-hegemony/core/game/battlefield/battlefieldRegistry.js';
import { useSandtableCommandHandlers } from './map3d/useSandtableCommandHandlers.js';
import { WebglSandtableRuntime } from '../map-webgl3d/WebglSandtableRuntime.js';
import { getProvinceFoundingQuote } from '@silicon-hegemony/core/game/tactical/tacticalProvinceFounding.js';
import { getAvailableRailMaterials } from '@silicon-hegemony/core/game/tactical/orders/tacticalConstructionResources.js';
import { STRATEGIC_MAP_THEMES } from '@silicon-hegemony/core/strategic/strategicMapThemes.js';
import { CAMERA_PRESETS } from '../map-webgl3d/WebglSandtableCamera.js';
import { BattlefieldCommandBar } from './map3d/BattlefieldCommandBar.jsx';
import { SandtableCameraBar } from './map3d/SandtableCameraBar.jsx';
import CoordinateBuildBar from './hud/CoordinateBuildBar.jsx';
import { getFactionEraIndex } from '@silicon-hegemony/core/game/eraCatalog.js';
import TransportFleetBar from './hud/TransportFleetBar.jsx';
import { CivicEventStatus } from './hud/CivicEventStatus.jsx';
import { civicPreviewReason } from '../map-webgl3d/civicPreviewStore.js';
import { makeLocalCivicAudioSource } from '../map-webgl3d/civicAudioLiveSource.js';
import { CIVIC_ROAD_TOOL, CIVIC_SITE_TYPES, CIVIC_UNIT_PRICE } from '@silicon-hegemony/core/engine/realtime/civilSandboxPlacement.js';
import UnitDetailPanel from './hud/UnitDetailPanel.jsx';
import CorpsDetailPanel from './hud/CorpsDetailPanel.jsx';
import SiteDetailPanel from './hud/SiteDetailPanel.jsx';
import { pillBtnStyle } from './map3d/sandtableButtonStyles.js';
import { usesStrategicCommand } from '@silicon-hegemony/core/game/battlefield/autonomy/strategicCommandPolicy.js';

const EMPTY_FORMATION_IDS = [];

function MapRuntimeWebgl3dBridge({ data, onTerritoryHover, onTerritoryOut, commandDrawerOpen, onOpenMapInspection, civicInspectionRequest }) {
    const rootDivRef = useRef(null);
    const gameStore = useStore();
    const hostRef = useRef(null);
    const runtimeRef = useRef(null);
    const camTelemetryRef = useRef(null);
    const dataRef = useRef(data);
    dataRef.current = data;

    const dispatch = useDispatch();
    const { t, language } = useI18n();
    const mapMode = useSelector(selectMapMode);
    const themeKey = useSelector(selectMapThemeMode);
    const selectedTerritoryId = useSelector((state) => state.game.view.selectedTerritory);
    const selectedTileId = useSelector((state) => state.game.view.selectedTileId);
    const selectedFormationId = useSelector((state) => state.game.view.selectedFormationId);
    const selectedFormationIds = useSelector((state) => state.game.view.selectedFormationIds) || EMPTY_FORMATION_IDS;
    const broadcastBubbles = useSelector(selectActiveBroadcastBubbles, areBroadcastBubblesEqual);
    const showAiBubbles = useSelector(selectShowAiBubbles);
    const showRailFlow = useSelector(selectShowRailFlow);
    const [showTerritoryOverlay, setShowTerritoryOverlay] = useState(true);
    const fogOfWarEnabled = useSelector(selectFogOfWarEnabled);
    const preferredAirMission = useSelector(selectPreferredAirMission);
    const preferredNavalMission = useSelector(selectPreferredNavalMission);
    const sandboxTool = useSelector(selectSandboxTool);
    const sandboxToolRef = useRef(sandboxTool);
    sandboxToolRef.current = sandboxTool;
    const isPaused = useSelector((state) => Boolean(state.game.isPaused || state.game.game?.gameStatus === 'paused'));
    const simulationSpeed = useSelector((state) => Number(state.game.game?.simulationSpeed) || 1);
    const [sandboxOrderTool, setSandboxOrderTool] = useState(null);
    const [selectedCorpsId, setSelectedCorpsId] = useState(null);
    const [selectedUnit, setSelectedUnit] = useState(null);
    const [selectedSiteId, setSelectedSiteId] = useState(null);
    const [freightRoute, setFreightRoute] = useState(null);
    useEffect(() => { setFreightRoute(null); }, [selectedSiteId, commandDrawerOpen]);
    const [followSelectedUnit, setFollowSelectedUnit] = useState(false);
    const [civicNotice, setCivicNotice] = useState(null);
    const [fleetBarOpen, setFleetBarOpen] = useState(false);
    const buildBarOpen = useSelector(selectBuildBarOpen);
    const strategicCommand = useSelector(state => usesStrategicCommand(state.game?.game));
    const armedBuildSiteKind = useSelector(state => strategicCommand ? null : selectArmedBuildSiteKind(state));
    const frontlineOrderMode = useSelector(state => strategicCommand ? false : selectFrontlineOrderMode(state));

    const handleTerritoryClick = useCallback(async (territoryId, tileId = null) => {
        if (territoryId) {
            tacticalAudio.playSelect();
            setSelectedUnit(null);
            setFollowSelectedUnit(false);
            setSelectedCorpsId(null);
            setSelectedSiteId(null);
        }
        dispatch(territorySelected(territoryId ? { territoryId, tileId: tileId ?? null } : null));

        const armedTool = sandboxToolRef.current;
        if (!territoryId || !armedTool || (!armedTool.kind && !armedTool.entityType) || dataRef.current?.pixelSandboxEnabled) {
            return;
        }

        const resultAction = await dispatch(applySandboxInjection({
            ...armedTool,
            territoryId,
            ...(tileId ? { tileId } : {}),
        }));
        const feedback = resultAction?.payload?.lastSandboxFeedback;
        if (feedback?.ok === false) {
            dispatch(showSnackbar({
                message: feedback.summary || feedback.error || t('map3d.orderNotApproved'),
                severity: 'warning',
            }));
        } else {
            tacticalAudio.playOrder();
            dispatch(showSnackbar({
                message: feedback?.summary || t('sandbox.deployed', {
                    count: armedTool.count ?? 1,
                    type: armedTool.label || armedTool.entityType || armedTool.buildingType || armedTool.resourceType || '',
                }),
                severity: 'success',
            }));
        }
        if (!armedTool.continuous) {
            dispatch(sandboxToolChanged(null));
        }
    }, [dispatch, t]);

    const handleSandboxEdit = useCallback(async (target) => {
        const tool = sandboxToolRef.current;
        if (!tool) return;
        const isEn = language === 'en';
        if (tool.target === 'unit_then_point' && !tool.unitUid) {
            if (!target.unitUid) {
                dispatch(showSnackbar({ message: isEn ? 'Pick a unit to move.' : '请先点选要移动的单位。', severity: 'info' }));
                return;
            }
            const next = { ...tool, unitUid: target.unitUid };
            sandboxToolRef.current = next;
            dispatch(sandboxToolChanged(next));
            tacticalAudio.playSelect();
            return;
        }
        const result = await dispatch(applySandboxInjection({ ...tool, ...target, unitUid: tool.unitUid ?? target.unitUid }));
        const feedback = result.payload?.lastSandboxFeedback;
        if (!feedback?.ok) {
            const isPaidCivic = tool.placementMode==='challenge' && feedback?.placementMode==='challenge' && (
                (feedback.action==='place_unit' && Object.hasOwn(CIVIC_UNIT_PRICE,tool.unitRole))
                || (feedback.action==='place_site' && CIVIC_SITE_TYPES.includes(tool.buildingType))
                || (feedback.action===CIVIC_ROAD_TOOL && tool.action===CIVIC_ROAD_TOOL));
            // The authoritative receipt has the normalized action; the toolbar may only carry a role or site type.
            if (isPaidCivic && feedback.ok===false && sandboxToolRef.current===tool) tacticalAudio.playCivicDenial();
            const civicMessage = tool.placementMode==='challenge' ? civicPreviewReason(feedback?.reason,isEn) : null;
            const message = civicMessage ?? (feedback?.summary || feedback?.error || (typeof result.payload === 'string' ? result.payload : t('map3d.orderNotApproved')));
            dispatch(showSnackbar({ message, severity: 'warning' }));
            return;
        }
        tacticalAudio.playOrder();
        const localized = isEn && feedback.placementMode==='challenge'
            ? (feedback.action==='place_unit' ? 'Placed '+feedback.count+' · Treasury charged '+feedback.cost
                : feedback.action==='place_site' ? 'Construction scheduled · Treasury charged '+feedback.cost : null)
            : null;
        dispatch(showSnackbar({ message: localized??feedback.summary, severity: 'success' }));
        if (sandboxToolRef.current !== tool) return;
        const next = tool.continuous ? { ...tool, unitUid: undefined } : null;
        sandboxToolRef.current = next;
        dispatch(sandboxToolChanged(next));
    }, [dispatch, language, t]);

    const handleCancelSandboxEdit = useCallback((tool) => {
        if (!tool || sandboxToolRef.current !== tool) return;
        sandboxToolRef.current = null;
        tacticalAudio.playClick();
        dispatch(sandboxToolChanged(null));
    }, [dispatch]);

    const handleFormationSelect = useCallback((formationId) => {
        if (formationId) {
            tacticalAudio.playSelect();
        }
        dispatch(formationSelected(formationId ?? null));
    }, [dispatch]);

    const handleFormationsSelect = useCallback((ids) => {
        if (Array.isArray(ids) && ids.length > 0) {
            tacticalAudio.playSelect();
        }
        dispatch(formationsSelected(ids));
    }, [dispatch]);

    const handleFormationToggle = useCallback((formationId) => {
        tacticalAudio.playSelect();
        dispatch(formationSelectionToggled(formationId));
    }, [dispatch]);

    const onlineIsOnline = useSelector((state) => Boolean(state.room?.isOnline));
    const onlineMyFactionId = useSelector((state) => state.room?.myFactionId ?? null);

    const handleQuickOrder = useCallback(async ({
        missionType,
        formationId,
        formationIds,
        ordersByAxis,
        fromTerritoryId,
        toTerritoryId,
    }) => {
        const game = dataRef.current;
        const humanFaction = onlineIsOnline
            ? (onlineMyFactionId && game?.factions?.[onlineMyFactionId]?.isHuman ? game.factions[onlineMyFactionId] : null)
            : (Object.values(game?.factions || {}).find((f) => f?.isHuman) || null);
        if (!humanFaction?.id) {
            dispatch(showSnackbar({ message: t('map3d.observerCannotOrder'), severity: 'info' }));
            return;
        }
        const fromName = game?.territories?.[fromTerritoryId]?.name || fromTerritoryId;
        const toName = game?.territories?.[toTerritoryId]?.name || toTerritoryId;
        const isMove = missionType === 'MOVE_TO_TERRITORY';
        const isAirSortie = missionType === 'AIR_SORTIE';
        const isNavalOp = missionType === 'NAVAL_OPERATION';
        const isAmphibious = missionType === 'AMPHIBIOUS_ASSAULT';
        const actionType = isMove
            ? ACTION_TYPES.MOVE
            : (isAirSortie
                ? ACTION_TYPES.AIR_SORTIE
                : (isNavalOp
                    ? ACTION_TYPES.NAVAL_OPERATION
                    : (isAmphibious ? ACTION_TYPES.AMPHIBIOUS_ASSAULT : ACTION_TYPES.ATTACK)));

        const axisOrders = Array.isArray(ordersByAxis) && ordersByAxis.length > 0
            ? ordersByAxis
            : [{
                fromTerritoryId,
                toTerritoryId,
                entityIds: Array.isArray(formationIds) && formationIds.length > 0
                    ? formationIds
                    : (formationId ? [formationId] : []),
            }];

        const actions = axisOrders.map((axis) => {
            const targetT = game?.territories?.[axis.toTerritoryId];
            const targetIsFriendly = targetT?.owner === humanFaction.id
                || canShareTerritoryAccess(game, humanFaction.id, targetT?.owner);
            const resolvedType = missionType
                ? actionType
                : (targetIsFriendly ? ACTION_TYPES.MOVE : ACTION_TYPES.ATTACK);
            const entitiesById = game?.totalWarSandbox?.entities?.byId;
            const assigned = axis.entityIds.map((id) => entitiesById?.[id]).filter(Boolean);
            const strikeWing = assigned[0]?.metadata?.formationBranch === 'strike_wing';
            const requestedAirMode = targetIsFriendly
                ? AIR_MISSION_MODES.AIR_SUPERIORITY
                : (preferredAirMission || (strikeWing ? AIR_MISSION_MODES.CAS : AIR_MISSION_MODES.AIR_SUPERIORITY));
            const requestedNavalMode = targetIsFriendly
                ? NAVAL_MISSION_MODES.SEA_CONTROL
                : (preferredNavalMission || NAVAL_MISSION_MODES.SHORE_BOMBARDMENT);
            return {
                type: resolvedType,
                from_territory_id: axis.fromTerritoryId,
                to_territory_id: axis.toTerritoryId,
                ...(resolvedType === ACTION_TYPES.AIR_SORTIE ? {
                    air_mission: assigned.every((entity) => supportsAirMission(entity, requestedAirMode))
                        ? requestedAirMode
                        : AIR_MISSION_MODES.CAS,
                } : {}),
                ...(resolvedType === ACTION_TYPES.NAVAL_OPERATION ? {
                    naval_mission: assigned.every((entity) => supportsNavalMission(entity, requestedNavalMode))
                        ? requestedNavalMode
                        : NAVAL_MISSION_MODES.SEA_CONTROL,
                } : {}),
                entityPolicy: {
                    count: Math.max(1, axis.entityIds.length),
                    entityIds: axis.entityIds,
                },
            };
        });

        const totalUnits = actions.reduce((sum, a) => sum + (a.entityPolicy?.entityIds?.length || 1), 0);
        const resultAction = await dispatch(submitPlayerOperations({
            factionId: humanFaction.id,
            actions,
            metadata: {
                reason: t('formations.reasonFrontAssign', { count: totalUnits, target: `${fromName} -> ${toName}` }),
            },
        }));

        if (resultAction?.meta?.requestStatus === 'rejected') {
            const rejectMsg = typeof resultAction.payload === 'string' && resultAction.payload
                ? resultAction.payload
                : (resultAction.error?.message || t('map3d.orderSubmitFailed'));
            dispatch(showSnackbar({ message: rejectMsg, severity: 'error' }));
            return;
        }
        const feedback = resultAction?.payload?.playerOperationFeedback;
        if ((feedback?.rejected ?? 0) > 0 && (feedback?.accepted ?? 0) === 0) {
            const firstReason = feedback.rejectedReasons?.[0] || t('map3d.orderNotApproved');
            dispatch(showSnackbar({ message: firstReason, severity: 'warning' }));
        } else {
            tacticalAudio.playOrder();
            const snackKey = isMove
                ? 'map3d.moveDeployed'
                : (isAirSortie
                    ? 'map3d.airSortieDeployed'
                    : (isNavalOp
                        ? 'map3d.navalDeployed'
                        : (isAmphibious ? 'map3d.amphibiousDeployed' : 'map3d.attackDeployed')));
            dispatch(showSnackbar({
                message: t(snackKey, {
                    count: totalUnits,
                    from: fromName,
                    to: toName,
                }),
                severity: 'success',
            }));
        }
    }, [dispatch, onlineIsOnline, onlineMyFactionId, preferredAirMission, preferredNavalMission, t]);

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
                    source: 'map_webgl3d_sandbox_tools',
                    territoryId,
                    type: ACTION_TYPES.DEPLOY_ENTITY,
                };
                dispatch(playerActionDraftSet(draft));
                return { ok: true, draft };
            },
            injectSandbox: (payload = {}) => dispatch(applySandboxInjection({
                territoryId: selectedTerritoryId,
                ...payload,
            })),
            getRegionScreenPoint: (territoryId) => runtimeRef.current?.getRegionScreenPoint?.(territoryId) ?? null,
            focusTerritory: (territoryId, tileId = null) => runtimeRef.current?.focusTerritory?.(territoryId, tileId) ?? false,
            focusPlane: (px, py) => runtimeRef.current?.focusPlane?.(px, py) ?? false,
            zoomByPercent: (deltaPct) => runtimeRef.current?.zoomByPercent?.(deltaPct),
            focusTile: (tileId) => runtimeRef.current?.focusTile?.(tileId) ?? false,
            getFlagHitBoxes: () => runtimeRef.current?.getFlagHitBoxes?.() ?? [],
            setCameraPreset: (preset) => runtimeRef.current?.setCameraPreset?.(preset),
            toggleCameraPreset: () => runtimeRef.current?.toggleCameraPreset?.(),
            resetView: () => runtimeRef.current?.resetView?.(),
            tiltByDeg: (deg) => runtimeRef.current?.tiltByDeg?.(deg),
            rotateByDeg: (deg) => runtimeRef.current?.rotateByDeg?.(deg),
            issueSandboxAssault: (px, py, opts = {}) => callbacksRef.current.onSandboxAssault?.({
                targetPlaneX: px,
                targetPlaneY: py,
                ...opts,
            }),
            issueSandboxGarrisonLine: (x1, y1, x2, y2, opts = {}) => callbacksRef.current.onSandboxGarrisonLine?.({
                fromPlaneX: x1,
                fromPlaneY: y1,
                toPlaneX: x2,
                toPlaneY: y2,
                ...opts,
            }),
            issueSandboxPatrol: (px, py, opts = {}) => callbacksRef.current.onSandboxPatrol?.({
                centerPlaneX: px,
                centerPlaneY: py,
                ...opts,
            }),
            issueSandboxFoundCity: (px, py) => callbacksRef.current.onSandboxFoundCity?.({
                targetPlaneX: px,
                targetPlaneY: py,
            }),
            issueSandboxLogistics: (opts = {}) => callbacksRef.current.onSandboxLogistics?.(opts),
            buildTransportVehicle: (mode, count = 1, opts = {}) => callbacksRef.current.onBuildTransportVehicle?.(mode, count, opts),
            selectCorps: (corpsId) => {
                setSelectedUnit(null);
                setFollowSelectedUnit(false);
                if (corpsId !== null && corpsId !== undefined) {
                    dispatch(territorySelected(null));
                }
                setSelectedCorpsId(corpsId ?? null);
            },
            selectUnit: (unitIdxOrRef) => {
                if (unitIdxOrRef === null || unitIdxOrRef === undefined) {
                    setSelectedUnit(null);
                    setFollowSelectedUnit(false);
                    return null;
                }
                const liveSim = getBattlefieldSimulation(dataRef.current?.battlefieldSessionId);
                let unitIdx = typeof unitIdxOrRef === 'number' ? unitIdxOrRef : unitIdxOrRef?.unitIdx;
                let unitUid = typeof unitIdxOrRef === 'object' ? unitIdxOrRef?.unitUid : 0;
                if (!Number.isInteger(unitIdx) && unitUid && liveSim?.findUnitIdxByUid) {
                    unitIdx = liveSim.findUnitIdxByUid(unitUid);
                }
                if (Number.isInteger(unitIdx) && liveSim?.alive?.[unitIdx]) {
                    unitUid = liveSim.unitUid?.[unitIdx] ?? unitUid ?? 0;
                    dispatch(territorySelected(null));
                    setSelectedCorpsId(null);
                    setSelectedUnit({ unitIdx, unitUid });
                    return liveSim.getUnitDetailSnapshot?.(unitIdx, dataRef.current) || { unitIdx, unitUid };
                }
                return null;
            },
            buildSiteAtPoint: (kind, planeX, planeY) => callbacksRef.current.onBuildAtPoint?.({
                kind,
                planeX,
                planeY,
            }),
            triggerRebellion: async (targetFactionId, rebellionType = null, cause = null) => {
                const game = dataRef.current;
                const actor = Object.values(game?.factions || {}).find((f) => f?.isHuman)
                    || Object.values(game?.factions || {})[0];
                if (!actor?.id) return { ok: false, error: 'NO_ACTOR_FACTION' };
                const res = await dispatch(submitPlayerOperations({
                    factionId: actor.id,
                    actions: [{
                        type: ACTION_TYPES.SANDBOX_TRIGGER_REBELLION,
                        target_faction_id: targetFactionId || actor.id,
                        ...(rebellionType ? { rebellion_type: rebellionType } : {}),
                        ...(cause ? { cause } : {}),
                    }],
                }));
                if (res?.meta?.requestStatus === 'rejected') {
                    return { ok: false, error: res?.payload || res?.error?.message || 'REJECTED' };
                }
                return res?.payload?.playerOperationFeedback ?? { ok: true };
            },
            triggerZombieOutbreak: async (opts = {}) => {
                const game = dataRef.current;
                const actor = Object.values(game?.factions || {}).find((f) => f?.isHuman)
                    || Object.values(game?.factions || {})[0];
                if (!actor?.id) return { ok: false, error: 'NO_ACTOR_FACTION' };
                const res = await dispatch(submitPlayerOperations({
                    factionId: actor.id,
                    actions: [{
                        type: ACTION_TYPES.SANDBOX_TRIGGER_ZOMBIE_OUTBREAK,
                        ...(Number.isFinite(Number(opts?.ratio)) ? { ratio: Number(opts.ratio) } : {}),
                        ...(Number.isFinite(Number(opts?.minCount)) ? { min_count: Number(opts.minCount) } : {}),
                        ...(Number.isFinite(Number(opts?.maxCount)) ? { max_count: Number(opts.maxCount) } : {}),
                    }],
                }));
                if (res?.meta?.requestStatus === 'rejected') {
                    return { ok: false, error: res?.payload || res?.error?.message || 'REJECTED' };
                }
                return res?.payload?.playerOperationFeedback ?? { ok: true };
            },
            getFactionsSnapshot: () => dataRef.current?.factions ?? {},
            getWorldSitesSnapshot: () => dataRef.current?.worldSites?.byId ?? {},
            dispatchPlayerAction: async (action) => {
                const game = dataRef.current;
                const human = Object.values(game?.factions || {}).find((f) => f?.isHuman);
                if (!human?.id) return { ok: false };
                const res = await dispatch(submitPlayerOperations({ factionId: human.id, actions: [action] }));
                return res?.payload?.playerOperationFeedback ?? { ok: true };
            },
            getBattlefieldSummary: () => dataRef.current?.battlefieldSummary ?? null,
            read: () => runtimeRef.current?.readDebug?.() ?? { mapRuntime: 'webgl3d' },
        };
        window.__siliconHegemonyMapSandboxTools = sandboxTools;
        return () => {
            if (window.__siliconHegemonyMapSandboxTools === sandboxTools) {
                delete window.__siliconHegemonyMapSandboxTools;
            }
        };
    }, [dispatch, selectedTerritoryId]);

    const { handlePointOrder, handleBuildAtPoint, handleTileOrder, handleBuildTileDefense, handleSandboxAssault, handleSandboxGarrisonLine, handleSandboxRetreat, handleSandboxPatrol, handleSandboxFoundCity, handleSandboxLogistics, handleBuildTransportVehicle, handleSandboxAirdrop } = useSandtableCommandHandlers({ dataRef, onlineIsOnline, onlineMyFactionId, dispatch, t, language, setSandboxOrderTool, setSelectedCorpsId });

    const handleMedicalAid = useCallback(async (unitUid, self) => {
        const game = dataRef.current;
        const factionId = onlineIsOnline ? onlineMyFactionId : Object.values(game?.factions ?? {}).find((f) => f.isHuman)?.id;
        if (!factionId) return;
        const result = await dispatch(submitPlayerOperations({ factionId, actions: [{ type: ACTION_TYPES.SANDBOX_MEDICAL_AID, unit_uid: unitUid, self }] }));
        const feedback = result.payload?.playerOperationFeedback;
        const accepted = (feedback?.accepted ?? 0) > 0;
        const isEn = language === 'en';
        dispatch(showSnackbar({ severity: accepted ? 'success' : 'warning', message: accepted
            ? (self ? (isEn ? 'Applying field dressing' : '正在进行紧急包扎') : (isEn ? 'Medical aid requested' : '已呼叫救护'))
            : (feedback?.rejectedReasons?.[0] || (isEn ? 'Aid order unavailable' : '救护命令未生效')) }));
    }, [dispatch, language, onlineIsOnline, onlineMyFactionId]);

    const handleChariotCrew = useCallback(async (unitUid, mode, memberUid) => {
        const factionId = onlineIsOnline ? onlineMyFactionId : Object.values(dataRef.current?.factions ?? {}).find(f => f.isHuman)?.id;
        if (!factionId) return;
        const action = { type: ACTION_TYPES.SANDBOX_CHARIOT_CREW, unit_uid: unitUid, mode, member_uid: memberUid };
        const result = await dispatch(submitPlayerOperations({ factionId, actions: [action] }));
        const feedback = result.payload?.playerOperationFeedback;
        if (!(feedback?.accepted > 0)) dispatch(showSnackbar({ severity: 'warning', message: feedback?.rejectedReasons?.[0]
            || (language === 'en' ? 'Crew order unavailable' : '乘员指令未生效') }));
    }, [dispatch, language, onlineIsOnline, onlineMyFactionId]);

    const handleVehicleRepair = useCallback(async (unitUid) => {
        const game = dataRef.current;
        const factionId = onlineIsOnline ? onlineMyFactionId : Object.values(game?.factions ?? {}).find((f) => f.isHuman)?.id;
        if (!factionId) return;
        const result = await dispatch(submitPlayerOperations({ factionId, actions: [{ type: ACTION_TYPES.SANDBOX_REPAIR_VEHICLE, unit_uid: unitUid }] }));
        const feedback = result.payload?.playerOperationFeedback;
        const accepted = (feedback?.accepted ?? 0) > 0;
        dispatch(showSnackbar({ severity: accepted ? 'success' : 'warning', message: accepted
            ? (language === 'en' ? 'Repair requested' : '已呼叫维修')
            : (feedback?.rejectedReasons?.[0] || (language === 'en' ? 'Repair order unavailable' : '维修命令未生效')) }));
    }, [dispatch, language, onlineIsOnline, onlineMyFactionId]);

    const handleCorpsSelect = useCallback((corpsId) => {
        if (corpsId !== null && corpsId !== undefined) {
            tacticalAudio.playSelect();
            dispatch(territorySelected(null));
            setSelectedUnit(null);
            setSelectedSiteId(null);
            setFollowSelectedUnit(false);
        }
        setSelectedCorpsId(corpsId ?? null);
    }, [dispatch]);

    const handleSiteSelect = useCallback((siteId) => {
        if (siteId) {
            tacticalAudio.playSelect();
            dispatch(territorySelected(null));
            setSelectedUnit(null);
            setSelectedCorpsId(null);
            setFollowSelectedUnit(false);
            onOpenMapInspection?.();
        }
        setSelectedSiteId(siteId || null);
    }, [dispatch, onOpenMapInspection]);

    const handleUnitSelect = useCallback((unitRef) => {
        if (unitRef && Number.isInteger(unitRef.unitIdx)) {
            tacticalAudio.playSelect();
            dispatch(territorySelected(null));
            setSelectedCorpsId(null);
            setSelectedUnit(unitRef);
            setSelectedSiteId(null);
            setFollowSelectedUnit(false);
        } else {
            setSelectedUnit(null);
            setFollowSelectedUnit(false);
        }
    }, [dispatch]);

    const callbacksRef = useRef({});
    callbacksRef.current = {
        onTerritoryClick: handleTerritoryClick,
        onTerritoryHover,
        onTerritoryOut,
        onFormationSelect: handleFormationSelect,
        onFormationsSelect: handleFormationsSelect,
        onFormationToggle: handleFormationToggle,
        onQuickOrder: strategicCommand ? null : handleQuickOrder,
        onPointOrder: strategicCommand ? null : handlePointOrder,
        onBuildAtPoint: strategicCommand ? null : handleBuildAtPoint,
        onTileOrder: strategicCommand ? null : handleTileOrder,
        onBuildTileDefense: strategicCommand ? null : handleBuildTileDefense,
        onSandboxEdit: handleSandboxEdit,
        onCancelSandboxEdit: handleCancelSandboxEdit,
        onSandboxAssault: strategicCommand ? null : handleSandboxAssault,
        onSandboxGarrisonLine: strategicCommand ? null : handleSandboxGarrisonLine,
        onSandboxPatrol: strategicCommand ? null : handleSandboxPatrol,
        onSandboxFoundCity: strategicCommand ? null : handleSandboxFoundCity,
        onSandboxLogistics: strategicCommand ? null : handleSandboxLogistics,
        onSandboxAirdrop: strategicCommand ? null : handleSandboxAirdrop,
        onBuildTransportVehicle: strategicCommand ? null : handleBuildTransportVehicle,
        onCorpsSelect: handleCorpsSelect,
        onUnitSelect: handleUnitSelect,
        onSiteSelect: handleSiteSelect,
    };

    useEffect(() => {
        if (!hostRef.current || runtimeRef.current) return undefined;
        const runtime = new WebglSandtableRuntime({
            container: hostRef.current,
            onDebugChange: (next) => {
                camTelemetryRef.current?.updateTelemetry(next);
                if (rootDivRef.current && next?.viewPreset) {
                    rootDivRef.current.setAttribute('data-camera-preset', next.viewPreset);
                }
            },
            onTerritoryClick: (...args) => callbacksRef.current.onTerritoryClick?.(...args),
            onTerritoryHover: (...args) => callbacksRef.current.onTerritoryHover?.(...args),
            onTerritoryOut: (...args) => callbacksRef.current.onTerritoryOut?.(...args),
            onFormationSelect: (...args) => callbacksRef.current.onFormationSelect?.(...args),
            onFormationsSelect: (...args) => callbacksRef.current.onFormationsSelect?.(...args),
            onFormationToggle: (...args) => callbacksRef.current.onFormationToggle?.(...args),
            onQuickOrder: (...args) => callbacksRef.current.onQuickOrder?.(...args),
            onPointOrder: (...args) => callbacksRef.current.onPointOrder?.(...args),
            onBuildAtPoint: (...args) => callbacksRef.current.onBuildAtPoint?.(...args),
            onTileOrder: (...args) => callbacksRef.current.onTileOrder?.(...args),
            onBuildTileDefense: (...args) => callbacksRef.current.onBuildTileDefense?.(...args),
            onSandboxEdit: (...args) => callbacksRef.current.onSandboxEdit?.(...args),
            onCancelSandboxEdit: (...args) => callbacksRef.current.onCancelSandboxEdit?.(...args),
            onSandboxAssault: (...args) => callbacksRef.current.onSandboxAssault?.(...args),
            onSandboxGarrisonLine: (...args) => callbacksRef.current.onSandboxGarrisonLine?.(...args),
            onSandboxPatrol: (...args) => callbacksRef.current.onSandboxPatrol?.(...args),
            onSandboxFoundCity: (...args) => callbacksRef.current.onSandboxFoundCity?.(...args),
            onSandboxLogistics: (...args) => callbacksRef.current.onSandboxLogistics?.(...args),
            onSandboxAirdrop: (...args) => callbacksRef.current.onSandboxAirdrop?.(...args),
            onCorpsSelect: (...args) => callbacksRef.current.onCorpsSelect?.(...args),
            onUnitSelect: (...args) => callbacksRef.current.onUnitSelect?.(...args),
            onSiteSelect: (...args) => callbacksRef.current.onSiteSelect?.(...args),
        });
        runtime.onCivicEventStatus = setCivicNotice;
        // Civic presentations consume live committed game events, not the visual map selector's
        // deliberately coalesced snapshots. Do not replay old history or remote room events.
        runtime.readCivicAudioSnapshot = makeLocalCivicAudioSource(gameStore.getState);
        runtimeRef.current = runtime;
        return () => {
            runtime.onCivicEventStatus = null;
            runtime.dispose();
            runtimeRef.current = null;
        };
    }, [gameStore]);

    const humanFactionForBuild = useMemo(() => {
        if (onlineIsOnline) {
            return onlineMyFactionId && data?.factions?.[onlineMyFactionId]?.isHuman ? data.factions[onlineMyFactionId] : null;
        }
        const facs = data?.factions;
        if (!facs) return null;
        for (const id in facs) {
            if (Object.hasOwn(facs, id) && facs[id]?.isHuman) return facs[id];
        }
        return null;
    }, [onlineIsOnline, onlineMyFactionId, data?.factions]);

    const previousCivicRequest = useRef(null);
    useEffect(() => {
        if (!civicInspectionRequest || civicInspectionRequest === previousCivicRequest.current) return;
        previousCivicRequest.current = civicInspectionRequest;
        const site = data?.worldSites?.byId?.[civicInspectionRequest.siteId];
        const owner = humanFactionForBuild?.id;
        if (!owner || site?.kind !== 'city' || site.ownerFactionId !== owner
            || data.territories?.[site.regionId]?.owner !== owner || site.status === 'ruined'
            || site.hp === 0 || site.decommission) return;
        handleSiteSelect(site.id);
        if (Number.isFinite(site.planeX) && Number.isFinite(site.planeY)) {
            runtimeRef.current?.focusPlane?.(site.planeX, site.planeY);
        }
    }, [civicInspectionRequest, data, humanFactionForBuild?.id, handleSiteSelect]);

    const liveFoundingQuote = (buildBarOpen && humanFactionForBuild && data?.tacticalTiles)
        ? getProvinceFoundingQuote(data, humanFactionForBuild.id, selectedTileId || null)
        : null;

    useEffect(() => {
        runtimeRef.current?.update({
            data,
            mapMode,
            selectedTerritoryId,
            selectedTileId,
            selectedFormationId,
            selectedFormationIds,
            humanFactionId: humanFactionForBuild?.id ?? null,
            themeKey,
            language,
            broadcastBubbles,
            showAiBubbles,
            showRailFlow,
            showTerritoryOverlay,
            fogOfWarEnabled,
            armedBuildSiteKind,
            frontlineOrderMode,
            sandboxOrderTool,
            sandboxEditTool: sandboxTool,
            selectedCorpsId,
            selectedUnit,
            selectedSiteId,
            civicFreightRoute: !onlineIsOnline && !commandDrawerOpen ? freightRoute : null,
            followSelectedUnit,
            isPaused,
            simulationSpeed,
        });
    }, [data, mapMode, selectedTerritoryId, selectedTileId, selectedFormationId, selectedFormationIds, humanFactionForBuild?.id, themeKey, language, broadcastBubbles, showAiBubbles, showRailFlow, showTerritoryOverlay, fogOfWarEnabled, armedBuildSiteKind, frontlineOrderMode, sandboxOrderTool, sandboxTool, selectedCorpsId, selectedUnit, selectedSiteId, onlineIsOnline, commandDrawerOpen, freightRoute, followSelectedUnit, isPaused, simulationSpeed]);

    const handleFocusPlane = useCallback((px, py) => runtimeRef.current?.focusPlane?.(px, py), []);
    const handleToggleFollowUnit = useCallback(() => setFollowSelectedUnit((prev) => !prev), []);
    const handleSelectCorpsFromUnit = useCallback((cId) => {
        setSelectedUnit(null);
        setFollowSelectedUnit(false);
        setSelectedCorpsId(cId);
    }, []);
    const handleCloseUnitPanel = useCallback(() => {
        setSelectedUnit(null);
        setFollowSelectedUnit(false);
    }, []);
    const handleCloseSitePanel = useCallback(() => {
        setSelectedSiteId(null);
        rootDivRef.current?.focus({ preventScroll: true });
    }, []);
    const handleCloseFleetBar = useCallback(() => setFleetBarOpen(false), []);
    const handleCloseCorpsPanel = useCallback(() => setSelectedCorpsId(null), []);
    const handleDispatchCorpsSupply = useCallback((cId) => handleSandboxLogistics({ corpsId: cId, mode: 'auto', cargoScale: 1.25 }), [handleSandboxLogistics]);
    const handleSelectBuildKind = useCallback((kind) => {
        if (kind) setSandboxOrderTool(null);
        dispatch(armedBuildSiteKindSet(kind));
    }, [dispatch]);
    const handleCloseBuildBar = useCallback(() => dispatch(buildBarClosed()), [dispatch]);

    const isPaper = themeKey === STRATEGIC_MAP_THEMES.PAPER_STAFF;

    return (
        <div
            ref={rootDivRef}
            aria-label={t('map3d.ariaLabel')}
            data-camera-preset={CAMERA_PRESETS.SANDTABLE}
            data-map-runtime="webgl3d"
            data-map-theme={themeKey}
            data-selected-formation-id={selectedFormationId || ''}
            data-selected-territory-id={selectedTerritoryId || ''}
            data-testid="map-runtime-webgl3d"
            role="application"
            tabIndex={-1}
            style={{
                background: isPaper ? '#cad8e0' : '#060c15',
                height: '100%',
                overflow: 'hidden',
                position: 'relative',
                touchAction: 'none',
                width: '100%',
            }}
        >
            <div ref={hostRef} style={{ height: '100%', position: 'relative', width: '100%' }} />
            <CivicEventStatus notice={civicNotice} language={language} t={t} />
            {Boolean(data?.pixelSandboxEnabled) && (
                <BattlefieldCommandBar
                    isPaused={isPaused}
                    humanFactionForBuild={humanFactionForBuild}
                    data={data}
                    language={language}
                    setSandboxOrderTool={setSandboxOrderTool}
                    isPaper={isPaper}
                    sandboxOrderTool={sandboxOrderTool}
                    selectedCorpsId={selectedCorpsId}
                    handleSandboxLogistics={handleSandboxLogistics}
                    setFleetBarOpen={setFleetBarOpen}
                    dispatch={dispatch}
                    buildBarOpen={buildBarOpen}
                    fleetBarOpen={fleetBarOpen}
                    handleSandboxRetreat={handleSandboxRetreat}
                    strategicCommand={strategicCommand}
                />
            )}
            <SandtableCameraBar
                camTelemetryRef={camTelemetryRef}
                runtimeRef={runtimeRef}
                t={t}
                isPaper={isPaper}
                language={language}
                showTerritoryOverlay={showTerritoryOverlay}
                setShowTerritoryOverlay={setShowTerritoryOverlay}
                showAiBubbles={showAiBubbles}
                dispatch={dispatch}
                showRailFlow={showRailFlow}
                humanFactionForBuild={humanFactionForBuild}
                data={data}
                buildBarOpen={buildBarOpen}
                armedBuildSiteKind={armedBuildSiteKind}
                strategicCommand={strategicCommand}
            />
            <CoordinateBuildBar
                open={!strategicCommand && buildBarOpen && Boolean(humanFactionForBuild)}
                isTacticalTileMode={Boolean(data?.tacticalTiles && !data?.pixelSandboxEnabled)}
                isPixelSandboxMode={Boolean(data?.pixelSandboxEnabled)}
                armedKind={armedBuildSiteKind}
                humanMoney={Number(humanFactionForBuild?.money) || 0}
                humanMaterials={humanFactionForBuild?.id ? getAvailableRailMaterials(data, humanFactionForBuild.id) : 0}
                humanEraIndex={getFactionEraIndex(humanFactionForBuild, 3)}
                humanFaction={humanFactionForBuild}
                foundingQuote={liveFoundingQuote}
                onSelectKind={handleSelectBuildKind}
                onClose={handleCloseBuildBar}
            />
            <TransportFleetBar
                open={!strategicCommand && fleetBarOpen && Boolean(data?.pixelSandboxEnabled) && Boolean(humanFactionForBuild)}
                fleetSnapshot={humanFactionForBuild?.id ? data?.battlefieldSummary?.transportFleet?.[humanFactionForBuild.id] : null}
                humanMoney={Number(humanFactionForBuild?.money) || 0}
                humanEraIndex={getFactionEraIndex(humanFactionForBuild, 0)}
                gameState={data}
                factionId={humanFactionForBuild?.id}
                onBuildVehicle={handleBuildTransportVehicle}
                onClose={handleCloseFleetBar}
            />
            {selectedSiteId && !commandDrawerOpen && (
                <SiteDetailPanel
                    siteId={selectedSiteId}
                    gameStateData={data}
                    language={language}
                    playerFactionId={humanFactionForBuild?.id}
                    onInspectSite={handleSiteSelect}
                    onClose={handleCloseSitePanel}
                    freightRoute={freightRoute}
                    onFreightRoute={setFreightRoute}
                />
            )}
            {Boolean(data?.pixelSandboxEnabled) && selectedUnit !== null && (
                <UnitDetailPanel
                    selectedUnit={selectedUnit}
                    battlefieldSessionId={data?.battlefieldSessionId}
                    gameStateData={data}
                    following={followSelectedUnit}
                    onToggleFollow={handleToggleFollowUnit}
                    onFocusUnit={handleFocusPlane}
                    onSelectCorps={handleSelectCorpsFromUnit}
                    onMedicalAid={handleMedicalAid}
                    onVehicleRepair={handleVehicleRepair}
                    onChariotCrew={handleChariotCrew}
                    viewFactionId={humanFactionForBuild?.id}
                    commandFactionId={strategicCommand ? null : humanFactionForBuild?.id}
                    onClose={handleCloseUnitPanel}
                />
            )}
            {Boolean(data?.pixelSandboxEnabled) && selectedUnit === null && selectedCorpsId !== null && (() => {
                let activeCorps = (data?.battlefieldSummary?.corps || []).find((c) => c.id === selectedCorpsId) || null;
                if (!activeCorps) {
                    const liveSim = getBattlefieldSimulation(data?.battlefieldSessionId);
                    const liveRaw = liveSim?.corpsById?.get?.(selectedCorpsId) || null;
                    if (liveRaw && liveRaw.captainIdx >= 0 && liveSim.alive?.[liveRaw.captainIdx]) {
                        activeCorps = {
                            id: liveRaw.id,
                            factionId: liveRaw.factionId,
                            name: liveRaw.name,
                            orderType: liveRaw.orderType,
                            state: liveRaw.state,
                            eraIndex: liveSim.unitEra?.[liveRaw.captainIdx] ?? 3,
                            captainX: liveSim.x[liveRaw.captainIdx],
                            captainY: liveSim.y[liveRaw.captainIdx],
                            unitCount: liveRaw.unitCount,
                            initialUnitCount: liveRaw.initialUnitCount ?? liveRaw.unitCount,
                            countsByRole: { ...(liveRaw.countsByRole || {}) },
                            ammoRatio: liveRaw.ammoRatio ?? 1,
                            moraleRatio: liveRaw.moraleRatio ?? 1,
                            encircledRatio: liveRaw.encircledRatio ?? 0,
                            avgVeteranRank: liveRaw.avgVeteranRank ?? 0,
                            veteranCount: liveRaw.veteranCount ?? 0,
                            avgAccuracyPct: liveRaw.avgAccuracyPct ?? 50,
                            captainHpPct: liveSim.maxHp?.[liveRaw.captainIdx] > 0
                                ? Math.round((liveSim.hp[liveRaw.captainIdx] / liveSim.maxHp[liveRaw.captainIdx]) * 100)
                                : 100,
                        };
                    }
                }
                if (!activeCorps) return null;
                const corpsFaction = data?.factions?.[activeCorps.factionId] || null;
                const ownedByHuman = Boolean(humanFactionForBuild?.id && activeCorps.factionId === humanFactionForBuild.id);
                return (
                    <CorpsDetailPanel
                        corps={activeCorps}
                        faction={corpsFaction}
                        isHumanOwned={ownedByHuman && !strategicCommand}
                        onFocusCaptain={handleFocusPlane}
                        onDispatchSupply={handleDispatchCorpsSupply}
                        onRetreat={handleSandboxRetreat}
                        onClose={handleCloseCorpsPanel}
                    />
                );
            })()}
            {(selectedFormationIds.length > 0 || selectedFormationId) && (
                <div
                    data-testid="selected-formations-banner"
                    className="sh-mono"
                    style={{
                        alignItems: 'center',
                        background: 'rgba(11, 22, 39, 0.96)',
                        border: '1px solid rgba(212, 169, 79, 0.65)',
                        borderRadius: 6,
                        boxShadow: '0 8px 22px rgba(3, 10, 22, 0.52)',
                        color: '#f0d38a',
                        display: 'flex',
                        fontSize: 11,
                        fontWeight: 700,
                        gap: 8,
                        left: '50%',
                        padding: '4px 12px',
                        pointerEvents: 'auto',
                        position: 'absolute',
                        top: isPaused ? 96 : 58,
                        transform: 'translateX(-50%)',
                        whiteSpace: 'nowrap',
                        zIndex: 22,
                    }}
                >
                    <span>
                        {t('map3d.selectedCorpsBanner', { count: Math.max(1, selectedFormationIds.length) })}
                    </span>
                    <button
                        onClick={() => dispatch(formationSelected(null))}
                        style={{
                            ...pillBtnStyle(isPaper),
                            height: 20,
                            lineHeight: '18px',
                            padding: '0 7px',
                        }}
                        type="button"
                    >
                        {t('map3d.clearSelection')}
                    </button>
                </div>
            )}
        </div>
    );
}

export default React.memo(MapRuntimeWebgl3dBridge);
