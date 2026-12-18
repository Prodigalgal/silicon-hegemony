import { useCallback } from 'react';
import { armedBuildSiteKindSet, showSnackbar } from '@silicon-hegemony/core/store/uiSlice.js';
import { ACTION_TYPES } from '@silicon-hegemony/core/game/constants.js';
import { submitPlayerOperations } from '@silicon-hegemony/core/store/gameSlice.js';
import { tacticalAudio } from '../../services/tacticalAudio.js';
import { SITE_KIND_LABELS } from '@silicon-hegemony/core/game/sovereignty/worldSiteCatalog.js';
import { isRailEntryBuilt, isRailEntryIntact } from '@silicon-hegemony/core/game/tactical/tacticalRailNetwork.js';
import { TACTICAL_DEFENSE_CATALOG } from '@silicon-hegemony/core/game/tactical/tacticalTileOrders.js';
import { getFactionEraIndex } from '@silicon-hegemony/core/game/eraCatalog.js';
import { getTransportVehicleProfile } from '@silicon-hegemony/core/game/battlefield/transportFleet.js';
import { GROUND_EQUIPMENT_PROFILES } from '@silicon-hegemony/core/game/battlefield/logistics/groundEquipmentProduction.js';

export function useSandtableCommandHandlers({
    dataRef,
    onlineIsOnline,
    onlineMyFactionId,
    dispatch,
    t,
    language,
    setSandboxOrderTool,
    setSelectedCorpsId,
}) {
    const handlePointOrder = useCallback(async ({
        missionType,
        formationIds,
        targetPlaneX,
        targetPlaneY,
    }) => {
        const game = dataRef.current;
        const humanFaction = onlineIsOnline
            ? (onlineMyFactionId && game?.factions?.[onlineMyFactionId]?.isHuman ? game.factions[onlineMyFactionId] : null)
            : (Object.values(game?.factions || {}).find((f) => f?.isHuman) || null);
        if (!humanFaction?.id) {
            dispatch(showSnackbar({ message: t('map3d.observerCannotOrder'), severity: 'info' }));
            return;
        }
        const actionType = missionType === 'MOVE_TO_POINT' ? ACTION_TYPES.MOVE_TO_POINT : ACTION_TYPES.ADVANCE_TO_POINT;
        const coordText = `(${Math.round(targetPlaneX * 1000)}, ${Math.round(targetPlaneY * 1000)})`;
        const resultAction = await dispatch(submitPlayerOperations({
            factionId: humanFaction.id,
            actions: [{
                type: actionType,
                formation_ids: formationIds,
                target_plane_x: targetPlaneX,
                target_plane_y: targetPlaneY,
            }],
            metadata: {
                reason: t(actionType === ACTION_TYPES.MOVE_TO_POINT ? 'map3d.pointMoveDeployed' : 'map3d.pointAdvanceDeployed', {
                    count: formationIds?.length || 1,
                    coord: coordText,
                }),
            },
        }));
        const feedback = resultAction?.payload?.playerOperationFeedback;
        if ((feedback?.rejected ?? 0) > 0 && (feedback?.accepted ?? 0) === 0) {
            dispatch(showSnackbar({
                message: feedback.rejectedReasons?.[0] || t('map3d.orderNotApproved'),
                severity: 'warning',
            }));
        } else {
            tacticalAudio.playOrder();
            dispatch(showSnackbar({
                message: t(actionType === ACTION_TYPES.MOVE_TO_POINT ? 'map3d.pointMoveDeployed' : 'map3d.pointAdvanceDeployed', {
                    count: formationIds?.length || 1,
                    coord: coordText,
                }),
                severity: 'success',
            }));
        }
    }, [dataRef, dispatch, onlineIsOnline, onlineMyFactionId, t]);

    const handleBuildAtPoint = useCallback(async ({ kind, planeX, planeY }) => {
        const game = dataRef.current;
        const humanFaction = onlineIsOnline
            ? (onlineMyFactionId && game?.factions?.[onlineMyFactionId]?.isHuman ? game.factions[onlineMyFactionId] : null)
            : (Object.values(game?.factions || {}).find((f) => f?.isHuman) || null);
        if (!humanFaction?.id) {
            dispatch(showSnackbar({ message: t('map3d.observerCannotOrder'), severity: 'info' }));
            return;
        }
        if (kind === 'found_province' && game?.pixelSandboxEnabled) {
            const resultAction = await dispatch(submitPlayerOperations({
                factionId: humanFaction.id,
                actions: [{
                    type: ACTION_TYPES.SANDBOX_FOUND_CITY,
                    target_plane_x: planeX,
                    target_plane_y: planeY,
                }],
                metadata: { reason: '派工兵在荒野坐标建立主城' },
            }));
            const feedback = resultAction?.payload?.playerOperationFeedback;
            if ((feedback?.rejected ?? 0) > 0 && (feedback?.accepted ?? 0) === 0) {
                dispatch(showSnackbar({ message: feedback.rejectedReasons?.[0] || t('map3d.orderNotApproved'), severity: 'warning' }));
            } else {
                tacticalAudio.playOrder();
                dispatch(armedBuildSiteKindSet(null));
                dispatch(showSnackbar({
                    message: language === 'en' ? 'Pioneers dispatched to found a new Main City' : '工兵已出发绕山前往目标荒野建造 ★ 主城',
                    severity: 'success',
                }));
            }
            return;
        }
        const coordText = `(${Math.round(planeX * 1000)}, ${Math.round(planeY * 1000)})`;
        const kindLabel = language === 'en' ? (SITE_KIND_LABELS[kind]?.en || kind) : (SITE_KIND_LABELS[kind]?.zh || kind);
        const resultAction = await dispatch(submitPlayerOperations({
            factionId: humanFaction.id,
            actions: [{
                type: ACTION_TYPES.BUILD_AT_POINT,
                kind,
                site_kind: kind,
                plane_x: planeX,
                plane_y: planeY,
            }],
            metadata: {
                reason: t('map3d.pointBuildDone', { coord: coordText, kind: kindLabel }),
            },
        }));
        const feedback = resultAction?.payload?.playerOperationFeedback;
        if ((feedback?.rejected ?? 0) > 0 && (feedback?.accepted ?? 0) === 0) {
            dispatch(showSnackbar({
                message: feedback.rejectedReasons?.[0] || t('map3d.orderNotApproved'),
                severity: 'warning',
            }));
        } else {
            tacticalAudio.playOrder();
            const isPixelMode = Boolean(dataRef.current?.pixelSandboxEnabled);
            const isDock = kind === 'naval_base';
            dispatch(showSnackbar({
                message: isPixelMode
                    ? (isDock
                        ? (language === 'en'
                            ? `Planned coastal Dock at ${coordText} — once workers finish it, cross-island troop & supply ferries unlock!`
                            : `已在沿海 ${coordText} 规划码头工地，工人完工后即开通士兵、工兵与物资跨岛轮渡运输！`)
                        : (language === 'en'
                            ? `Planned ${kindLabel} site at ${coordText} — workers will haul materials from warehouses to build`
                            : `已在 ${coordText} 规划${kindLabel}工地，工人将自动前往仓库搬运建材修建`))
                    : t('map3d.pointBuildDone', { coord: coordText, kind: kindLabel }),
                severity: 'success',
            }));
        }
    }, [dataRef, dispatch, language, onlineIsOnline, onlineMyFactionId, t]);

    const handleTileOrder = useCallback(async ({
        missionType,
        formationIds,
        targetTileId,
        targetStateId,
    }) => {
        const game = dataRef.current;
        const humanFaction = onlineIsOnline
            ? (onlineMyFactionId && game?.factions?.[onlineMyFactionId]?.isHuman ? game.factions[onlineMyFactionId] : null)
            : (Object.values(game?.factions || {}).find((f) => f?.isHuman) || null);
        if (!humanFaction?.id) {
            dispatch(showSnackbar({ message: t('map3d.observerCannotOrder'), severity: 'info' }));
            return;
        }
        const actionType = missionType === 'MOVE_TO_TILE'
            ? ACTION_TYPES.MOVE_TO_TILE
            : (missionType === 'FRONTLINE_ADVANCE' ? ACTION_TYPES.FRONTLINE_ADVANCE : ACTION_TYPES.ASSAULT_TILE);
        const tileName = game?.campaignMap?.tilesById?.[targetTileId]?.name
            || game?.territories?.[targetStateId]?.name
            || targetTileId;
        const count = formationIds?.length || 1;
        const resultAction = await dispatch(submitPlayerOperations({
            factionId: humanFaction.id,
            actions: [{
                type: actionType,
                formation_ids: formationIds,
                target_tile_id: targetTileId,
                target_state_id: targetStateId,
            }],
            metadata: {
                reason: `${count} 支编队 -> ${tileName}`,
            },
        }));
        const feedback = resultAction?.payload?.playerOperationFeedback;
        if ((feedback?.rejected ?? 0) > 0 && (feedback?.accepted ?? 0) === 0) {
            dispatch(showSnackbar({
                message: feedback.rejectedReasons?.[0] || t('map3d.orderNotApproved'),
                severity: 'warning',
            }));
        } else {
            tacticalAudio.playOrder();
            const isEn = language === 'en';
            const msg = actionType === ACTION_TYPES.MOVE_TO_TILE
                ? (isEn ? `${count} corps marching to ${tileName}` : `已派 ${count} 支编队机动至 ${tileName}`)
                : (actionType === ACTION_TYPES.FRONTLINE_ADVANCE
                    ? (isEn ? `${count} corps advancing multi-angle frontline -> ${tileName}` : `已展开 ${count} 支编队多角度战线推进 -> ${tileName}`)
                    : (isEn ? `${count} corps assaulting tile ${tileName}` : `已派 ${count} 支编队突击微地块 ${tileName}`));
            dispatch(showSnackbar({ message: msg, severity: 'success' }));
        }
    }, [dataRef, dispatch, language, onlineIsOnline, onlineMyFactionId, t]);

    const handleBuildTileDefense = useCallback(async ({ kind, tileId }) => {
        const game = dataRef.current;
        const humanFaction = onlineIsOnline
            ? (onlineMyFactionId && game?.factions?.[onlineMyFactionId]?.isHuman ? game.factions[onlineMyFactionId] : null)
            : (Object.values(game?.factions || {}).find((f) => f?.isHuman) || null);
        if (!humanFaction?.id) {
            dispatch(showSnackbar({ message: t('map3d.observerCannotOrder'), severity: 'info' }));
            return;
        }
        const tileName = game?.campaignMap?.tilesById?.[tileId]?.name || tileId;

        if (kind === 'found_province') {
            if (game?.pixelSandboxEnabled) {
                const tileObj = game?.campaignMap?.tilesById?.[tileId];
                if (tileObj && Number.isFinite(tileObj.planeX) && Number.isFinite(tileObj.planeY)) {
                    const pResAction = await dispatch(submitPlayerOperations({
                        factionId: humanFaction.id,
                        actions: [{
                            type: ACTION_TYPES.SANDBOX_FOUND_CITY,
                            target_plane_x: tileObj.planeX,
                            target_plane_y: tileObj.planeY,
                        }],
                        metadata: { reason: `派工兵在 ${tileName} 荒野建立主城` },
                    }));
                    const fb = pResAction?.payload?.playerOperationFeedback;
                    if ((fb?.rejected ?? 0) > 0 && (fb?.accepted ?? 0) === 0) {
                        dispatch(showSnackbar({ message: fb.rejectedReasons?.[0] || t('map3d.orderNotApproved'), severity: 'warning' }));
                    } else {
                        tacticalAudio.playOrder();
                        dispatch(armedBuildSiteKindSet(null));
                        dispatch(showSnackbar({
                            message: language === 'en' ? 'Pioneers dispatched to found a new Main City' : '工兵已出发绕山前往目标荒野建造 ★ 主城',
                            severity: 'success',
                        }));
                    }
                    return;
                }
            }
            const resultAction = await dispatch(submitPlayerOperations({
                factionId: humanFaction.id,
                actions: [{
                    type: ACTION_TYPES.FOUND_PROVINCE,
                    target_tile_id: tileId,
                }],
                metadata: {
                    reason: `派遣工兵开拓队前往 ${tileName} 建省`,
                },
            }));
            const feedback = resultAction?.payload?.playerOperationFeedback;
            if ((feedback?.rejected ?? 0) > 0 && (feedback?.accepted ?? 0) === 0) {
                dispatch(showSnackbar({
                    message: feedback.rejectedReasons?.[0] || t('map3d.orderNotApproved'),
                    severity: 'warning',
                }));
            } else {
                tacticalAudio.playOrder();
                dispatch(showSnackbar({
                    message: language === 'en'
                        ? `Dispatched Engineer Pioneer Corps to found a new province near ${tileName}`
                        : `已派出工兵开拓队前往 ${tileName} 建省（抵达后自动纳管周边微地块）`,
                    severity: 'success',
                }));
            }
            return;
        }

        const existingRail = kind === 'railway' ? game?.tacticalTiles?.railByTileId?.[tileId] : null;
        const isRepairRail = Boolean(kind === 'railway' && isRailEntryBuilt(existingRail) && !isRailEntryIntact(existingRail));
        const profile = TACTICAL_DEFENSE_CATALOG[kind];
        const kindLabel = language === 'en' ? (profile?.en || kind) : (profile?.zh || kind);
        const railTileObj = kind === 'railway' ? game?.campaignMap?.tilesById?.[tileId] : null;
        const actionObj = kind === 'railway'
            ? {
                type: ACTION_TYPES.BUILD_RAILWAY,
                tile_id: tileId,
                ...(railTileObj && Number.isFinite(railTileObj.planeX) && Number.isFinite(railTileObj.planeY)
                    ? { plane_x: railTileObj.planeX, plane_y: railTileObj.planeY }
                    : {}),
                auto_connect_corridor: !isRepairRail,
            }
            : {
                type: ACTION_TYPES.BUILD_TILE_DEFENSE,
                kind,
                tile_id: tileId,
            };
        const resultAction = await dispatch(submitPlayerOperations({
            factionId: humanFaction.id,
            actions: [actionObj],
            metadata: {
                reason: `${tileName} ${isRepairRail ? '抢修铁轨' : `修筑 ${kindLabel}`}`,
            },
        }));
        const feedback = resultAction?.payload?.playerOperationFeedback;
        if ((feedback?.rejected ?? 0) > 0 && (feedback?.accepted ?? 0) === 0) {
            dispatch(showSnackbar({
                message: feedback.rejectedReasons?.[0] || t('map3d.orderNotApproved'),
                severity: 'warning',
            }));
        } else {
            tacticalAudio.playOrder();
            const msg = kind === 'railway'
                ? (isRepairRail
                    ? (language === 'en' ? `Started rail repair at ${tileName}` : `已启动 ${tileName} 损毁铁轨抢修工程`)
                    : (language === 'en' ? `Started railway construction to ${tileName}` : `已动工铺设 ${tileName} 铁路（竣工后即可通车提速）`))
                : (language === 'en' ? `Built ${kindLabel} on ${tileName}` : `已在 ${tileName} 落成${kindLabel}`);
            dispatch(showSnackbar({ message: msg, severity: 'success' }));
        }
    }, [dataRef, dispatch, language, onlineIsOnline, onlineMyFactionId, t]);

    const handleSandboxAssault = useCallback(async ({ targetPlaneX, targetPlaneY, corpsId = null, forceRatio = 0.65 }) => {
        const game = dataRef.current;
        const humanFaction = onlineIsOnline
            ? (onlineMyFactionId && game?.factions?.[onlineMyFactionId]?.isHuman ? game.factions[onlineMyFactionId] : null)
            : (Object.values(game?.factions || {}).find((f) => f?.isHuman) || null);
        if (!humanFaction?.id) {
            dispatch(showSnackbar({ message: t('map3d.observerCannotOrder'), severity: 'info' }));
            return { ok: false };
        }
        const coordText = `(${Math.round(targetPlaneX * 1000)}, ${Math.round(targetPlaneY * 1000)})`;
        const resultAction = await dispatch(submitPlayerOperations({
            factionId: humanFaction.id,
            actions: [{
                type: ACTION_TYPES.SANDBOX_ASSAULT_SECTOR,
                target_plane_x: targetPlaneX,
                target_plane_y: targetPlaneY,
                force_ratio: forceRatio,
                ...(corpsId !== null ? { corps_id: corpsId } : {}),
            }],
            metadata: {
                reason: `混编军团集结突击坐标 ${coordText}`,
            },
        }));
        const feedback = resultAction?.payload?.playerOperationFeedback;
        if ((feedback?.rejected ?? 0) > 0 && (feedback?.accepted ?? 0) === 0) {
            dispatch(showSnackbar({
                message: feedback.rejectedReasons?.[0] || t('map3d.orderNotApproved'),
                severity: 'warning',
            }));
            return { ok: false, reason: feedback.rejectedReasons?.[0] };
        }
        tacticalAudio.playOrder();
        setSandboxOrderTool(null);
        dispatch(showSnackbar({
            message: language === 'en'
                ? `Captain rallying combined-arms corps to assault ${coordText}`
                : `军团长已吹号举旗集结混编部队，准备绕山突击 ${coordText}`,
            severity: 'success',
        }));
        return { ok: true };
    }, [dataRef, dispatch, language, onlineIsOnline, onlineMyFactionId, setSandboxOrderTool, t]);

    const handleSandboxGarrisonLine = useCallback(async ({ fromPlaneX, fromPlaneY, toPlaneX, toPlaneY, forceRatio = 0.5, autonomous = false }) => {
        const game = dataRef.current;
        const humanFaction = onlineIsOnline
            ? (onlineMyFactionId && game?.factions?.[onlineMyFactionId]?.isHuman ? game.factions[onlineMyFactionId] : null)
            : (Object.values(game?.factions || {}).find((f) => f?.isHuman) || null);
        if (!humanFaction?.id) {
            dispatch(showSnackbar({ message: t('map3d.observerCannotOrder'), severity: 'info' }));
            return { ok: false };
        }
        const resultAction = await dispatch(submitPlayerOperations({
            factionId: humanFaction.id,
            actions: [autonomous ? {
                type: ACTION_TYPES.SANDBOX_AUTONOMY_GOAL,
                kind: 'hold_line', from: [fromPlaneX, fromPlaneY], to: [toPlaneX, toPlaneY], forceRatio,
            } : {
                type: ACTION_TYPES.SANDBOX_GARRISON_LINE,
                from_plane_x: fromPlaneX,
                from_plane_y: fromPlaneY,
                to_plane_x: toPlaneX,
                to_plane_y: toPlaneY,
                force_ratio: forceRatio,
            }],
            metadata: {
                reason: '沿指定连续防线段部署散兵与混编守备队',
            },
        }));
        const feedback = resultAction?.payload?.playerOperationFeedback;
        if (submitPlayerOperations.rejected.match(resultAction) || ((feedback?.rejected ?? 0) > 0 && (feedback?.accepted ?? 0) === 0)) {
            dispatch(showSnackbar({
                message: feedback.rejectedReasons?.[0] || t('map3d.orderNotApproved'),
                severity: 'warning',
            }));
            return { ok: false };
        }
        tacticalAudio.playOrder();
        setSandboxOrderTool(null);
        dispatch(showSnackbar({
            message: autonomous ? (language === 'en' ? 'Defensive objective assigned' : '已下达守住防线目标') : language === 'en'
                ? 'Deployed loose garrison along the drawn frontline'
                : '已沿画定防线段展开松散守备队与防线巡逻',
            severity: 'success',
        }));
        return { ok: true };
    }, [dataRef, dispatch, language, onlineIsOnline, onlineMyFactionId, setSandboxOrderTool, t]);

    const handleSandboxRetreat = useCallback(async (corpsId) => {
        const game = dataRef.current;
        const humanFaction = onlineIsOnline
            ? (onlineMyFactionId && game?.factions?.[onlineMyFactionId]?.isHuman ? game.factions[onlineMyFactionId] : null)
            : (Object.values(game?.factions || {}).find((f) => f?.isHuman) || null);
        if (!humanFaction?.id || corpsId === null || corpsId === undefined) return;
        await dispatch(submitPlayerOperations({
            factionId: humanFaction.id,
            actions: [{
                type: ACTION_TYPES.SANDBOX_RETREAT_CORPS,
                corps_id: corpsId,
            }],
            metadata: { reason: `命令第${corpsId}混编团回撤重整` },
        }));
        tacticalAudio.playOrder();
        setSelectedCorpsId(null);
        dispatch(showSnackbar({
            message: language === 'en' ? `Corps #${corpsId} retreating to regroup` : `第${corpsId}混编团正在回撤主城重整`,
            severity: 'info',
        }));
    }, [dataRef, dispatch, language, onlineIsOnline, onlineMyFactionId, setSelectedCorpsId]);

    const handleSandboxPatrol = useCallback(async ({ centerPlaneX, centerPlaneY, radius = 0.045, forceRatio = 0.35 }) => {
        const game = dataRef.current;
        const humanFaction = onlineIsOnline
            ? (onlineMyFactionId && game?.factions?.[onlineMyFactionId]?.isHuman ? game.factions[onlineMyFactionId] : null)
            : (Object.values(game?.factions || {}).find((f) => f?.isHuman) || null);
        if (!humanFaction?.id) return { ok: false };
        const resultAction = await dispatch(submitPlayerOperations({
            factionId: humanFaction.id,
            actions: [{
                type: ACTION_TYPES.SANDBOX_PATROL_AREA,
                center_plane_x: centerPlaneX,
                center_plane_y: centerPlaneY,
                radius,
                force_ratio: forceRatio,
            }],
            metadata: { reason: '部署区域巡逻团' },
        }));
        const feedback = resultAction?.payload?.playerOperationFeedback;
        if ((feedback?.rejected ?? 0) > 0 && (feedback?.accepted ?? 0) === 0) {
            dispatch(showSnackbar({ message: feedback.rejectedReasons?.[0] || t('map3d.orderNotApproved'), severity: 'warning' }));
            return { ok: false };
        }
        tacticalAudio.playOrder();
        setSandboxOrderTool(null);
        dispatch(showSnackbar({
            message: language === 'en' ? 'Patrol corps assigned to sector' : '已派遣巡逻团前往目标区域/山口警戒',
            severity: 'success',
        }));
        return { ok: true };
    }, [dataRef, dispatch, language, onlineIsOnline, onlineMyFactionId, setSandboxOrderTool, t]);

    const handleSandboxFoundCity = useCallback(async ({ targetPlaneX, targetPlaneY }) => {
        const game = dataRef.current;
        const humanFaction = onlineIsOnline
            ? (onlineMyFactionId && game?.factions?.[onlineMyFactionId]?.isHuman ? game.factions[onlineMyFactionId] : null)
            : (Object.values(game?.factions || {}).find((f) => f?.isHuman) || null);
        if (!humanFaction?.id) return { ok: false };
        const resultAction = await dispatch(submitPlayerOperations({
            factionId: humanFaction.id,
            actions: [{
                type: ACTION_TYPES.SANDBOX_FOUND_CITY,
                target_plane_x: targetPlaneX,
                target_plane_y: targetPlaneY,
            }],
            metadata: { reason: '派工兵在荒野坐标建立主城' },
        }));
        const feedback = resultAction?.payload?.playerOperationFeedback;
        if ((feedback?.rejected ?? 0) > 0 && (feedback?.accepted ?? 0) === 0) {
            dispatch(showSnackbar({ message: feedback.rejectedReasons?.[0] || t('map3d.orderNotApproved'), severity: 'warning' }));
            return { ok: false, reason: feedback.rejectedReasons?.[0] };
        }
        tacticalAudio.playOrder();
        setSandboxOrderTool(null);
        dispatch(showSnackbar({
            message: language === 'en' ? 'Pioneers dispatched to found a new Main City' : '工兵已出发绕山前往目标荒野建造 ★ 主城',
            severity: 'success',
        }));
        return { ok: true };
    }, [dataRef, dispatch, language, onlineIsOnline, onlineMyFactionId, setSandboxOrderTool, t]);

    const handleSandboxLogistics = useCallback(async ({ targetPlaneX = null, targetPlaneY = null, corpsId = null, mode = 'auto', cargoScale = 1.25 } = {}) => {
        const game = dataRef.current;
        const humanFaction = onlineIsOnline
            ? (onlineMyFactionId && game?.factions?.[onlineMyFactionId]?.isHuman ? game.factions[onlineMyFactionId] : null)
            : (Object.values(game?.factions || {}).find((f) => f?.isHuman) || null);
        if (!humanFaction?.id) return { ok: false };
        const resultAction = await dispatch(submitPlayerOperations({
            factionId: humanFaction.id,
            actions: [{
                type: ACTION_TYPES.SANDBOX_DISPATCH_LOGISTICS,
                ...(Number.isFinite(targetPlaneX) ? { target_plane_x: targetPlaneX } : {}),
                ...(Number.isFinite(targetPlaneY) ? { target_plane_y: targetPlaneY } : {}),
                ...(corpsId !== null && corpsId !== undefined ? { corps_id: corpsId } : {}),
                mode,
                cargo_scale: cargoScale,
            }],
            metadata: { reason: '发运前线三栖弹药补给' },
        }));
        const feedback = resultAction?.payload?.playerOperationFeedback;
        if ((feedback?.rejected ?? 0) > 0 && (feedback?.accepted ?? 0) === 0) {
            dispatch(showSnackbar({ message: feedback.rejectedReasons?.[0] || t('map3d.orderNotApproved'), severity: 'warning' }));
            return { ok: false, reason: feedback.rejectedReasons?.[0] };
        }
        tacticalAudio.playOrder();
        setSandboxOrderTool(null);
        dispatch(showSnackbar({
            message: language === 'en' ? 'Dispatched tri-modal ammo supply convoy to the front' : '已签发前线三栖弹药补给车队/空运支援',
            severity: 'success',
        }));
        return { ok: true };
    }, [dataRef, dispatch, language, onlineIsOnline, onlineMyFactionId, setSandboxOrderTool, t]);

    const handleBuildTransportVehicle = useCallback(async (mode, count = 1, opts = {}) => {
        const game = dataRef.current;
        const humanFaction = onlineIsOnline
            ? (onlineMyFactionId && game?.factions?.[onlineMyFactionId]?.isHuman ? game.factions[onlineMyFactionId] : null)
            : (Object.values(game?.factions || {}).find((f) => f?.isHuman) || null);
        if (!humanFaction?.id) return { ok: false };
        const resultAction = await dispatch(submitPlayerOperations({
            factionId: humanFaction.id,
            actions: [{
                type: ACTION_TYPES.SANDBOX_BUILD_VEHICLE,
                mode,
                count,
                ...(opts.siteId ? { site_id: opts.siteId } : {}),
            }],
            metadata: { reason: `建造交通工具 (${mode})` },
        }));
        const feedback = resultAction?.payload?.playerOperationFeedback;
        if (submitPlayerOperations.rejected.match(resultAction) || ((feedback?.rejected ?? 0) > 0 && (feedback?.accepted ?? 0) === 0)) {
            const reason = feedback?.rejectedReasons?.[0] || resultAction.error?.message || t('map3d.orderNotApproved');
            dispatch(showSnackbar({ message: reason, severity: 'warning' }));
            return { ok: false, reason };
        }
        tacticalAudio.playOrder();
        const eraIdx = getFactionEraIndex(humanFaction, 0);
        const ground = GROUND_EQUIPMENT_PROFILES[mode];
        const prof = ground ? { labelZh: ground.zh, labelEn: ground.en, unitZh: '台' } : getTransportVehicleProfile(mode, eraIdx);
        dispatch(showSnackbar({
            message: language === 'en'
                ? `Queued ${count}x ${prof.labelEn} build`
                : `已下单制造 ${count} ${prof.unitZh}${prof.labelZh}。`,
            severity: 'success',
        }));
        return { ok: true, mode, labelZh: prof.labelZh };
    }, [dataRef, dispatch, language, onlineIsOnline, onlineMyFactionId, t]);

    const handleSandboxAirdrop = useCallback(async ({ targetPlaneX, targetPlaneY, maxTroops, road = false } = {}) => {
        const game = dataRef.current;
        const humanFaction = onlineIsOnline
            ? (onlineMyFactionId && game?.factions?.[onlineMyFactionId]?.isHuman ? game.factions[onlineMyFactionId] : null)
            : (Object.values(game?.factions || {}).find((f) => f?.isHuman) || null);
        if (!humanFaction?.id) return { ok: false };
        const resultAction = await dispatch(submitPlayerOperations({
            factionId: humanFaction.id,
            actions: [{
                type: road ? ACTION_TYPES.SANDBOX_ROAD_TROOP_TRANSFER : ACTION_TYPES.SANDBOX_AIRDROP_TROOPS,
                target_plane_x: targetPlaneX,
                target_plane_y: targetPlaneY,
                ...(maxTroops !== undefined ? { max_troops: maxTroops } : {}),
            }],
            metadata: { reason: road ? '在停车场集结步兵并陆路调运' : '集结士兵机场登机并空投突击目标区' },
        }));
        const feedback = resultAction?.payload?.playerOperationFeedback;
        if (submitPlayerOperations.rejected.match(resultAction) || ((feedback?.rejected ?? 0) > 0 && (feedback?.accepted ?? 0) === 0)) {
            const reason = feedback?.rejectedReasons?.[0] || resultAction.error?.message || t('map3d.orderNotApproved');
            dispatch(showSnackbar({ message: reason, severity: 'warning' }));
            return { ok: false, reason };
        }
        tacticalAudio.playOrder();
        setSandboxOrderTool(null);
        dispatch(showSnackbar({
            message: road
                ? (language === 'en' ? 'Infantry are gathering to board their carrier.' : '运兵令已下达，步兵正在停车场集合登车。')
                : (language === 'en'
                ? 'Paratroopers marching to airbase to board — will drop & orbit until all deployed!'
                : '空降突击令已下达：士兵正奔赴机场集合登机，起飞后抵近投放并盘旋投完！'),
            severity: 'success',
        }));
        return { ok: true };
    }, [dataRef, dispatch, language, onlineIsOnline, onlineMyFactionId, setSandboxOrderTool, t]);
    return { handlePointOrder, handleBuildAtPoint, handleTileOrder, handleBuildTileDefense, handleSandboxAssault, handleSandboxGarrisonLine, handleSandboxRetreat, handleSandboxPatrol, handleSandboxFoundCity, handleSandboxLogistics, handleBuildTransportVehicle, handleSandboxAirdrop };
}
