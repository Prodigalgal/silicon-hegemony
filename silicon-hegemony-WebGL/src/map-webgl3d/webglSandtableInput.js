import { civicClickPlacement } from './civilPlacementPreview.js';
import {
    pickBubbleAtScreen,
    pickCaptainCorpsAtScreen,
    pickFormationAtScreen,
    pickSiteAtScreen,
    pickUnitAtScreen,
    resolveLiveBattlefieldSim,
} from './input/webglMapHitTesting.js';
import { isAirFormation, isFormationEntity, isNavalFormation } from '@silicon-hegemony/core/game/formations/formationCatalog.js';
import { querySovereigntyAtPlane } from '@silicon-hegemony/core/game/sovereignty/sovereigntyField.js';
import { canShareTerritoryAccess, getAlliedFactionIds } from '@silicon-hegemony/core/game/diplomacySystem.js';
import { getTileOwner, isTileControlledByFactionOrAlly } from '@silicon-hegemony/core/game/tactical/tacticalTileState.js';
import {
    isTerritoryCoastal,
    isWithinAirRange,
    isWithinAmphibiousRange,
    isWithinNavalRange,
    territoryHasNavalBaseOrFleet,
} from '@silicon-hegemony/core/game/missions/airNavalMission.js';
import { findFriendlyTilePath } from '@silicon-hegemony/core/game/tactical/tacticalTilePathfinding.js';
import { findFriendlyLandPath } from '@silicon-hegemony/core/game/mapUtils.js';

export { pickPlaneAtScreen, pickTileAtScreen, pickRegionAtScreen, pickFlagAtScreen, pickBubbleAtScreen } from './input/webglMapHitTesting.js';
export { buildHoverOrderPreview } from './input/webglOrderPreview.js';

export function bindEvents(runtime) {
    const inputEl = runtime.renderer.domElement;
    let cachedRect = null;
    let cachedRectAtMs = 0;
    const readCanvasRect = (forceRefresh = false) => {
        const now = typeof performance !== 'undefined' ? performance.now() : Date.now();
        if (forceRefresh || !cachedRect || (now - cachedRectAtMs) > 250) {
            cachedRect = inputEl.getBoundingClientRect();
            cachedRectAtMs = now;
        }
        return cachedRect;
    };

    runtime.handleResize = () => {
        cachedRect = null;
        runtime.resize();
    };
    window.addEventListener('resize', runtime.handleResize);
    runtime.resizeObserver = typeof ResizeObserver !== 'undefined'
        ? new ResizeObserver(() => {
            cachedRect = null;
            runtime.resize();
        })
        : null;
    runtime.resizeObserver?.observe(runtime.container);

    const clampCameraWheelAccum = (v) => Math.max(-6, Math.min(6, v));

    // 每帧开始（渲染循环）统一结算拖拽平移，避免 pointermove 高频事件逐次改写相机目标。
    runtime.flushPanAccum = () => {
        const acc = runtime._panAccum;
        if (!acc || (!acc.x && !acc.y)) return;
        runtime.cameraCtrl.panScreenDelta(acc.x, acc.y, runtime.height);
        acc.x = 0;
        acc.y = 0;
    };

    runtime.handleWheel = (event) => {
        event.preventDefault();
        const rect = readCanvasRect();
        const sx = event.clientX - rect.left;
        const sy = event.clientY - rect.top;
        runtime._wheelNdc = {
            x: (sx / Math.max(1, rect.width)) * 2 - 1,
            y: -(sy / Math.max(1, rect.height)) * 2 + 1,
        };
        // 合并同一帧内的高频滚轮事件：触控板/高速滚轮不再逐事件做射线与目标跳变。
        runtime._wheelAccum = clampCameraWheelAccum((runtime._wheelAccum || 0) + (event.deltaY < 0 ? 1 : -1));
        const now = typeof performance !== 'undefined' ? performance.now() : Date.now();
        if (now - (runtime._wheelAt || 0) < 16) return;
        runtime._wheelAt = now;
        const steps = Math.max(-3, Math.min(3, runtime._wheelAccum));
        runtime._wheelAccum = 0;
        if (!steps) return;
        const factor = Math.pow(1.06, steps);
        runtime.cameraCtrl.zoomAtNdc(factor, runtime._wheelNdc.x, runtime._wheelNdc.y);
    };

    runtime.handlePointerDown = (event) => {
        if (event.target !== inputEl || runtime.dragState) return;
        const rect = readCanvasRect(true);
        const holdLine = event.button === 0 && runtime.state.sandboxOrderTool === 'hold_line';
        if (holdLine) {
            const fromPlane = runtime.pickPlaneAtScreen(event.clientX - rect.left, event.clientY - rect.top);
            if (!fromPlane) return;
            runtime.frontlineDraft = { fromPlane, toPlane: fromPlane };
        }
        const isMarquee = event.button === 0 && event.shiftKey;
        const isOrbit = event.button === 2 || event.button === 1;
        if (!isOrbit && !isMarquee && event.button !== 0) return;
        runtime.dragState = {
            button: event.button,
            pointerId: event.pointerId,
            armedEditTool: runtime.isPixelSandboxMesh ? runtime.state.sandboxEditTool : null,
            mode: holdLine ? 'frontline' : isMarquee ? 'marquee' : (isOrbit ? 'orbit' : 'pan'),
            startX: event.clientX,
            startY: event.clientY,
            lastX: event.clientX,
            lastY: event.clientY,
            startLocalX: event.clientX - rect.left,
            startLocalY: event.clientY - rect.top,
            moved: false,
        };
        if (holdLine) inputEl.style.cursor = 'crosshair';
        else if (isMarquee) {
            runtime.marqueeBox = {
                x0: runtime.dragState.startLocalX,
                y0: runtime.dragState.startLocalY,
                x1: runtime.dragState.startLocalX,
                y1: runtime.dragState.startLocalY,
            };
            inputEl.style.cursor = 'crosshair';
        } else {
            inputEl.style.cursor = 'grabbing';
        }
    };

    let lastHoverCheckMs = 0;
    let lastHoverEmitX = -9999;
    let lastHoverEmitY = -9999;
    let lastHoverEmitId = null;

    runtime.handlePointerMove = (event) => {
        if (runtime.dragState) {
            if (event.pointerId !== runtime.dragState.pointerId) return;
            const dx = event.clientX - runtime.dragState.lastX;
            const dy = event.clientY - runtime.dragState.lastY;
            if (Math.hypot(event.clientX - runtime.dragState.startX, event.clientY - runtime.dragState.startY) > 4) {
                runtime.dragState.moved = true;
            }
            if (runtime.dragState.mode === 'frontline') {
                const rect = readCanvasRect();
                const pNow = runtime.pickPlaneAtScreen(event.clientX - rect.left, event.clientY - rect.top);
                if (pNow && runtime.frontlineDraft?.fromPlane) {
                    runtime.frontlineDraft = {
                        fromPlane: runtime.frontlineDraft.fromPlane,
                        toPlane: pNow,
                    };
                }
            } else if (runtime.dragState.mode === 'marquee') {
                const rect = readCanvasRect();
                runtime.marqueeBox = {
                    x0: runtime.dragState.startLocalX,
                    y0: runtime.dragState.startLocalY,
                    x1: event.clientX - rect.left,
                    y1: event.clientY - rect.top,
                };
            } else if (runtime.dragState.mode === 'orbit') {
                runtime.cameraCtrl.orbitDelta(dx, dy);
            } else {
                // 累积本帧拖拽位移，统一在渲染帧起始应用一次，避免高频 pointermove 反复改写相机目标造成抖动。
                runtime._panAccum = runtime._panAccum || { x: 0, y: 0 };
                runtime._panAccum.x += dx;
                runtime._panAccum.y += dy;
            }
            runtime.dragState.lastX = event.clientX;
            runtime.dragState.lastY = event.clientY;
            return;
        }

        if (event.target !== inputEl) {
            if (runtime.state.hoveredTerritoryId || runtime.state.hoveredSiteId || lastHoverEmitId) {
                runtime.state.hoveredTerritoryId = null;
                runtime.state.hoveredSiteId = null;
                lastHoverEmitId = null;
                runtime.callbacks.onTerritoryOut?.();
            }
            return;
        }

        const now = typeof performance !== 'undefined' ? performance.now() : Date.now();
        if ((now - lastHoverCheckMs) < 40) {
            return;
        }
        lastHoverCheckMs = now;

        const rect = readCanvasRect();
        const sx = event.clientX - rect.left;
        const sy = event.clientY - rect.top;
        const hitFlag = runtime.pickFlagAtScreen(sx, sy);
        const planePos = runtime.pickPlaneAtScreen(sx, sy);
        runtime.state.hoveredPlanePos = planePos;
        runtime.state.civicHoverScreen = event.pointerType === 'touch' ? null : [sx,sy];
        const hoveredSite = runtime.isPixelSandboxMesh
            ? pickSiteAtScreen(runtime, sx, sy, planePos)
            : null;
        const hoveredSiteId = hoveredSite?.id || null;
        if (hoveredSiteId !== runtime.state.hoveredSiteId) {
            runtime.state.hoveredSiteId = hoveredSiteId;
        }
        const hitTileId = runtime.isTacticalTileMesh ? runtime.pickTileAtScreen(sx, sy) : null;
        if (hitTileId !== runtime.state.hoveredTileId) {
            runtime.state.hoveredTileId = hitTileId;
        }
        const regionId = hitFlag?.territoryId
            || (hitTileId ? runtime.state.data?.campaignMap?.tilesById?.[hitTileId]?.stateId : null)
            || hoveredSite?.regionId
            || runtime.pickRegionAtScreen(sx, sy);
        const regionChanged = regionId !== runtime.state.hoveredTerritoryId;
        if (regionChanged) {
            runtime.state.hoveredTerritoryId = regionId;
        }
        if (runtime.state.armedBuildSiteKind || runtime.state.sandboxEditTool) {
            inputEl.style.cursor = 'crosshair';
        } else if (hitFlag || hoveredSiteId || (regionId && runtime.state.selectedFormationId)) {
            inputEl.style.cursor = 'pointer';
        } else {
            inputEl.style.cursor = 'grab';
        }
        if (regionId || hoveredSiteId) {
            const movedDist = Math.hypot(sx - lastHoverEmitX, sy - lastHoverEmitY);
            const hoverTag = `${regionId || ''}|${hitTileId || ''}|${hoveredSiteId || ''}`;
            if (hoverTag !== lastHoverEmitId || movedDist >= 28) {
                lastHoverEmitId = hoverTag;
                lastHoverEmitX = sx;
                lastHoverEmitY = sy;
                runtime.callbacks.onTerritoryHover?.(event, regionId, planePos, hitTileId, hoveredSiteId);
            }
        } else if (lastHoverEmitId !== null) {
            lastHoverEmitId = null;
            runtime.callbacks.onTerritoryOut?.();
        }
    };

    const clearDrag = () => {
        runtime.dragState = null;
        runtime.marqueeBox = null;
        runtime.frontlineDraft = null;
        inputEl.style.cursor = runtime.state.sandboxEditTool ? 'crosshair' : 'grab';
    };

    runtime.handlePointerCancel = (event) => {
        if (runtime.dragState && runtime.dragState.pointerId === event.pointerId) clearDrag();
    };

    runtime.handlePointerUp = (event) => {
        const drag = runtime.dragState;
        if (!drag || event.pointerId !== drag.pointerId) return;
        const { button, mode, armedEditTool } = drag;
        const moved = drag.moved || Math.hypot(event.clientX - drag.startX, event.clientY - drag.startY) > 4;
        const box = runtime.marqueeBox;
        const draftLine = runtime.frontlineDraft;
        clearDrag();
        if (mode === 'frontline' && draftLine?.fromPlane && draftLine?.toPlane) {
            const dist = Math.hypot(
                draftLine.toPlane[0] - draftLine.fromPlane[0],
                draftLine.toPlane[1] - draftLine.fromPlane[1],
            );
            const autonomous = runtime.state.sandboxOrderTool === 'hold_line';
            if (dist >= (autonomous ? 0.0015 : 0.012)) {
                runtime.callbacks.onSandboxGarrisonLine?.({
                    fromPlaneX: draftLine.fromPlane[0],
                    fromPlaneY: draftLine.fromPlane[1],
                    toPlaneX: draftLine.toPlane[0],
                    toPlaneY: draftLine.toPlane[1],
                    autonomous,
                });
            }
            return;
        }
        if (mode === 'marquee' && moved && box) {
            const minX = Math.min(box.x0, box.x1);
            const maxX = Math.max(box.x0, box.x1);
            const minY = Math.min(box.y0, box.y1);
            const maxY = Math.max(box.y0, box.y1);
            const factions = runtime.state.data?.factions || {};
            const entitiesById = runtime.state.data?.totalWarSandbox?.entities?.byId || {};
            const humanIds = new Set(
                runtime.state.humanFactionId
                    ? [runtime.state.humanFactionId]
                    : Object.values(factions).filter((f) => f?.isHuman).map((f) => f.id),
            );
            const matched = [];
            (runtime.flagHitBoxes || []).forEach((b) => {
                if (!b?.id) return;
                const cx = b.x + b.w * 0.5;
                const cy = b.y + b.h * 0.5;
                if (cx < minX || cx > maxX || cy < minY || cy > maxY) return;
                const ent = entitiesById[b.id];
                if (!ent || ent.state === 'dead' || !isFormationEntity(ent)) return;
                if (humanIds.size > 0 && !humanIds.has(ent.factionId)) return;
                if (!matched.includes(b.id)) matched.push(b.id);
            });
            if (matched.length > 0) {
                runtime.setSelectedFormationIds?.(matched);
                const firstEnt = entitiesById[matched[0]];
                if (firstEnt?.territoryId) {
                    runtime.callbacks.onTerritoryClick?.(firstEnt.territoryId, firstEnt.tileId || null);
                }
            }
            return;
        }
        if (moved) {
            runtime.emitDebug();
            return;
        }
        if (button === 2) {
            if (runtime.isPixelSandboxMesh && (armedEditTool || runtime.state.sandboxEditTool)) {
                // A stationary right click cancels the tool it began with. A camera drag,
                // release outside the canvas, or newly equipped tool must not cancel it.
                if (event.target === inputEl && armedEditTool && runtime.state.sandboxEditTool === armedEditTool) {
                    runtime.state.sandboxEditTool = null;
                    runtime.state.hoveredPlanePos = null;
                    inputEl.style.cursor = 'grab';
                    runtime.callbacks.onCancelSandboxEdit?.(armedEditTool);
                }
                return;
            }
            if (runtime.isPixelSandboxMesh) {
                const rect = readCanvasRect(true);
                const plane = runtime.pickPlaneAtScreen(event.clientX - rect.left, event.clientY - rect.top);
                if (plane && (runtime.state.selectedCorpsId !== null || runtime.state.sandboxOrderTool === 'assault')) {
                    runtime.callbacks.onSandboxAssault?.({
                        targetPlaneX: plane[0],
                        targetPlaneY: plane[1],
                        corpsId: runtime.state.selectedCorpsId ?? null,
                    });
                    return;
                }
                if (runtime.state.selectedCorpsId !== null) {
                    runtime.callbacks.onCorpsSelect?.(null);
                    return;
                }
            }
            const hasSel = Boolean(runtime.state.selectedFormationId || (runtime.state.selectedFormationIds?.length > 0));
            if (hasSel) {
                const rect = readCanvasRect(true);
                const ordered = runtime.handleCanvasClick(event.clientX - rect.left, event.clientY - rect.top, {
                    rightClickQuickOrderOnly: true,
                });
                if (!ordered) {
                    runtime.setSelectedFormationId(null);
                }
            } else {
                runtime.setSelectedFormationId(null);
            }
            return;
        }
        if (button === 0) {
            const rect = readCanvasRect(true);
            runtime.handleCanvasClick(event.clientX - rect.left, event.clientY - rect.top, {
                multiToggle: Boolean(event.ctrlKey || event.metaKey || event.shiftKey),
                pointerType: event.pointerType,
            });
        }
    };

    runtime.handleContextMenu = (event) => {
        event.preventDefault();
    };

    runtime.handleKeyDown = (event) => {
        const tag = document.activeElement?.tagName;
        if (tag === 'INPUT' || tag === 'TEXTAREA' || document.activeElement?.isContentEditable) return;
        if (event.key === 'r' || event.key === 'R') {
            runtime.resetView();
        }
    };

    inputEl.addEventListener('wheel', runtime.handleWheel, { passive: false });
    inputEl.addEventListener('pointerdown', runtime.handlePointerDown);
    inputEl.addEventListener('contextmenu', runtime.handleContextMenu);
    window.addEventListener('pointermove', runtime.handlePointerMove);
    window.addEventListener('pointerup', runtime.handlePointerUp);
    window.addEventListener('pointercancel', runtime.handlePointerCancel);
    window.addEventListener('keydown', runtime.handleKeyDown);
}

export function handleCanvasClick(runtime, sx, sy, { multiToggle = false, rightClickQuickOrderOnly = false, pointerType = 'mouse' } = {}) {
    const editTool = runtime.isPixelSandboxMesh ? runtime.state.sandboxEditTool : null;
    if (editTool && !rightClickQuickOrderOnly) {
        const plane = runtime.pickPlaneAtScreen(sx, sy);
        const picksUnit = editTool.target === 'unit' || (editTool.target === 'unit_then_point' && !editTool.unitUid);
        const unit = picksUnit
            ? (pickUnitAtScreen(runtime, sx, sy)
                ?? (plane ? resolveLiveBattlefieldSim(runtime)?.pickUnitAtPlane(plane[0], plane[1], 0.0035) : null))
            : null;
        const site = editTool.target === 'site' ? pickSiteAtScreen(runtime, sx, sy, plane) : null;
        const civic = civicClickPlacement(runtime,plane,site?.id,[sx,sy],pointerType);
        const input = civic?.input ?? plane;
        const regionId = input ? querySovereigntyAtPlane(runtime.state.data, input[0], input[1]).regionId : null;
        runtime.callbacks.onSandboxEdit?.({ planeX: input?.[0], planeY: input?.[1], territoryId: regionId,
            unitUid: unit?.unitUid, siteId: site?.id, ...(civic?.quoteKey ? {civicQuoteKey:civic.quoteKey} : {}) });
        return true;
    }
    const canSelectModel = !rightClickQuickOrderOnly && !runtime.state.sandboxOrderTool && !runtime.state.armedBuildSiteKind;
    const clickPlane = runtime.pickPlaneAtScreen(sx, sy);
    if (canSelectModel && !runtime.isTacticalTileMesh) {
        const siteHit = pickSiteAtScreen(runtime, sx, sy, clickPlane, { includeUnbuiltCity: runtime.isPixelSandboxMesh });
        if (siteHit?.id) {
            if (runtime.state.selectedFormationId) runtime.setSelectedFormationId(null);
            runtime.callbacks.onUnitSelect?.(null);
            runtime.callbacks.onCorpsSelect?.(null);
            runtime.callbacks.onSiteSelect?.(siteHit.id);
            return true;
        }
        if (runtime.state.selectedSiteId) runtime.callbacks.onSiteSelect?.(null);
    }
    if (!multiToggle && !rightClickQuickOrderOnly) {
        const hitBubble = pickBubbleAtScreen(runtime, sx, sy);
        if (hitBubble?.territoryId) {
            runtime.setSelectedFormationId(null);
            runtime.callbacks.onTerritoryClick?.(hitBubble.territoryId, null);
            return;
        }
    }

    const hitFlag = runtime.pickFlagAtScreen(sx, sy);

    // 动态像素沙盒：
    // 1) 点击军团小牌子 -> 选中军团并在左侧展开军团详情；
    // 2) 直接点击沙盘上任意个体单位（步兵/坦克/工人/平民/炮兵/丧尸/队长等）-> 选中该个体并在左侧展开详细属性面板！
    if (runtime.isPixelSandboxMesh) {
        if (!rightClickQuickOrderOnly && hitFlag?.kind === 'corps') {
            const nextId = runtime.state.selectedCorpsId === hitFlag.corpsId ? null : hitFlag.corpsId;
            if (runtime.state.selectedFormationId) runtime.setSelectedFormationId(null);
            runtime.callbacks.onUnitSelect?.(null);
            runtime.callbacks.onCorpsSelect?.(nextId);
            return true;
        }
        if (canSelectModel) {
            const formation = hitFlag?.id && runtime.unitsLayer?.renderedFormationIds.has(hitFlag.id)
                ? hitFlag
                : pickFormationAtScreen(runtime, sx, sy);
            if (formation) {
                if (runtime.state.selectedUnit) runtime.callbacks.onUnitSelect?.(null);
                if (runtime.state.selectedCorpsId !== null) runtime.callbacks.onCorpsSelect?.(null);
                if (multiToggle) runtime.toggleSelectedFormationId(formation.id);
                else runtime.setSelectedFormationId(formation.id);
                runtime.callbacks.onTerritoryClick?.(formation.territoryId, formation.tileId || null);
                return true;
            }
            const pickedUnit = pickUnitAtScreen(runtime, sx, sy);
            if (pickedUnit) {
                if (runtime.state.selectedFormationId) runtime.setSelectedFormationId(null);
                runtime.callbacks.onCorpsSelect?.(null);
                runtime.callbacks.onUnitSelect?.({
                    unitIdx: pickedUnit.unitIdx,
                    unitUid: pickedUnit.unitUid,
                });
                return true;
            }
            const captainCorpsId = pickCaptainCorpsAtScreen(runtime, sx, sy);
            if (captainCorpsId !== null) {
                const nextId = runtime.state.selectedCorpsId === captainCorpsId ? null : captainCorpsId;
                if (runtime.state.selectedFormationId) runtime.setSelectedFormationId(null);
                runtime.callbacks.onUnitSelect?.(null);
                runtime.callbacks.onCorpsSelect?.(nextId);
                return true;
            }
            if (runtime.state.selectedUnit) {
                runtime.callbacks.onUnitSelect?.(null);
            }
            if (runtime.state.selectedCorpsId !== null) {
                runtime.callbacks.onCorpsSelect?.(null);
            }
        }
        if (!rightClickQuickOrderOnly && runtime.state.sandboxOrderTool === 'assault' && clickPlane) {
            runtime.callbacks.onSandboxAssault?.({
                targetPlaneX: clickPlane[0],
                targetPlaneY: clickPlane[1],
                corpsId: runtime.state.selectedCorpsId ?? null,
            });
            return true;
        }
        if (!rightClickQuickOrderOnly && runtime.state.sandboxOrderTool === 'patrol' && clickPlane) {
            runtime.callbacks.onSandboxPatrol?.({
                centerPlaneX: clickPlane[0],
                centerPlaneY: clickPlane[1],
            });
            return true;
        }
        if (!rightClickQuickOrderOnly && runtime.state.sandboxOrderTool === 'found_city' && clickPlane) {
            runtime.callbacks.onSandboxFoundCity?.({
                targetPlaneX: clickPlane[0],
                targetPlaneY: clickPlane[1],
            });
            return true;
        }
        if (!rightClickQuickOrderOnly && runtime.state.sandboxOrderTool === 'logistics' && clickPlane) {
            runtime.callbacks.onSandboxLogistics?.({
                targetPlaneX: clickPlane[0],
                targetPlaneY: clickPlane[1],
                corpsId: runtime.state.selectedCorpsId ?? null,
            });
            return true;
        }
        const roadTroops = runtime.state.sandboxOrderTool === 'road_troops';
        if (!rightClickQuickOrderOnly && (runtime.state.sandboxOrderTool === 'airdrop' || roadTroops) && clickPlane) {
            runtime.callbacks.onSandboxAirdrop?.({
                targetPlaneX: clickPlane[0],
                targetPlaneY: clickPlane[1],
                ...(roadTroops ? { road: true } : {}),
            });
            return true;
        }
    }
    if (!runtime.isPixelSandboxMesh && canSelectModel && !hitFlag) {
        const formation = pickFormationAtScreen(runtime, sx, sy);
        if (formation) {
            if (multiToggle) runtime.toggleSelectedFormationId(formation.id);
            else runtime.setSelectedFormationId(formation.id);
            runtime.callbacks.onTerritoryClick?.(formation.territoryId, formation.tileId || null);
            return true;
        }
    }
    const rayTileId = runtime.isTacticalTileMesh ? runtime.pickTileAtScreen(sx, sy) : null;
    const rayRegionId = (rayTileId && runtime.state.data?.campaignMap?.tilesById?.[rayTileId]?.stateId)
        || runtime.pickRegionAtScreen(sx, sy);

    // 路线 A 前线战术微地块工事建造：选中工事类型后点击己方任意战术微地块落成
    if (!rightClickQuickOrderOnly && runtime.state.armedBuildSiteKind && runtime.isTacticalTileMesh && rayTileId) {
        runtime.callbacks.onBuildTileDefense?.({
            kind: runtime.state.armedBuildSiteKind,
            tileId: rayTileId,
            stateId: rayRegionId,
        });
        return true;
    }

    // 兼容旧版自由坐标设施建设工具（仅非战术微地块地图使用）
    if (!rightClickQuickOrderOnly && runtime.state.armedBuildSiteKind && !runtime.isTacticalTileMesh && clickPlane) {
        const clickedSite = runtime.isPixelSandboxMesh ? pickSiteAtScreen(runtime, sx, sy, clickPlane) : null;
        const upgrade = clickedSite?.kind === runtime.state.armedBuildSiteKind
            && clickedSite.ownerFactionId === runtime.state.humanFactionId;
        runtime.callbacks.onBuildAtPoint?.({
            kind: runtime.state.armedBuildSiteKind,
            planeX: upgrade ? clickedSite.planeX : clickPlane[0],
            planeY: upgrade ? clickedSite.planeY : clickPlane[1],
            regionId: upgrade ? clickedSite.regionId : rayRegionId,
        });
        return true;
    }

    const selectedIds = Array.isArray(runtime.state.selectedFormationIds) && runtime.state.selectedFormationIds.length > 0
        ? runtime.state.selectedFormationIds
        : (runtime.state.selectedFormationId ? [runtime.state.selectedFormationId] : []);
    const prevSelectedFormationId = runtime.state.selectedFormationId || selectedIds[0] || null;
    const entitiesById = runtime.state.data?.totalWarSandbox?.entities?.byId || {};
    const activeFormation = prevSelectedFormationId ? (entitiesById[prevSelectedFormationId] || entitiesById[selectedIds[0]] || null) : null;
    const adjacencyById = runtime.state.data?.campaignMap?.adjacencyById || {};
    const territoriesMap = runtime.state.data?.territories || {};
    const campaignMap = runtime.state.data?.campaignMap || null;
    const tacticalTiles = runtime.state.data?.tacticalTiles || null;
    const sovereigntyField = runtime.state.data?.sovereigntyField || null;
    const simLite = {
        campaignMap,
        tacticalTiles,
        sovereigntyField,
        territories: territoriesMap,
        factions: runtime.state.data?.factions || {},
        diplomaticTies: runtime.state.data?.diplomaticTies || {},
        coalitionTarget: runtime.state.data?.coalitionTarget || null,
        totalWarSandbox: runtime.state.data?.totalWarSandbox,
    };

    // 路线 A 战术微地块指挥：选中陆军编队点击/右键任意微地块执行精确机动、单格突击或集团军多角度战线推进
    const hitFlagEntity = hitFlag?.id ? (entitiesById[hitFlag.id] || null) : null;
    const hitFlagTileId = (hitFlagEntity?.tileId && campaignMap?.tilesById?.[hitFlagEntity.tileId])
        ? hitFlagEntity.tileId
        : ((hitFlag?.tileId && campaignMap?.tilesById?.[hitFlag.tileId]) ? hitFlag.tileId : null);
    const effectiveOrderTileId = (
        hitFlag
        && activeFormation
        && hitFlag.factionId !== activeFormation.factionId
        && hitFlagTileId
    )
        ? hitFlagTileId
        : rayTileId;
    const effectiveOrderStateId = (effectiveOrderTileId && campaignMap?.tilesById?.[effectiveOrderTileId]?.stateId) || rayRegionId;

    if (!multiToggle && runtime.isTacticalTileMesh && tacticalTiles?.ownerByTileId && selectedIds.length > 0 && activeFormation && effectiveOrderTileId) {
        const clickedOtherFriendlyFlag = Boolean(
            hitFlag
            && !selectedIds.includes(hitFlag.id)
            && hitFlag.factionId === activeFormation.factionId,
        );
        const groundFormations = selectedIds
            .map((id) => entitiesById[id])
            .filter((f) => (
                f
                && f.state !== 'dead'
                && f.factionId === activeFormation.factionId
                && isFormationEntity(f)
                && !isAirFormation(f)
                && !isNavalFormation(f)
            ));
        const allOnSameTile = groundFormations.length > 0 && groundFormations.every((f) => f.tileId === effectiveOrderTileId);
        if (!clickedOtherFriendlyFlag && !allOnSameTile && groundFormations.length > 0 && runtime.callbacks.onTileOrder) {
            const allies = getAlliedFactionIds(simLite, activeFormation.factionId);
            const targetIsFriendly = isTileControlledByFactionOrAlly(simLite, effectiveOrderTileId, activeFormation.factionId, allies);

            // 跨海两栖判定：若目标格为敌方沿海格且所有选中陆军均无陆地连通六角路径，交由下方两栖登陆通道处理
            let fallbackToAmphibious = false;
            if (!targetIsFriendly && effectiveOrderStateId && isTerritoryCoastal(simLite, effectiveOrderStateId)) {
                const anyLandReachable = groundFormations.some((f) => Boolean(
                    f.tileId && findFriendlyTilePath(simLite, f.tileId, effectiveOrderTileId, activeFormation.factionId, {
                        alliedIds: allies,
                        allowTargetTile: true,
                        maxSteps: 64,
                    }),
                ));
                if (!anyLandReachable) {
                    const anyAmphibiousCapable = groundFormations.some((f) => (
                        f.territoryId
                        && territoryHasNavalBaseOrFleet(simLite, activeFormation.factionId, f.territoryId)
                        && isWithinAmphibiousRange(simLite, f.territoryId, effectiveOrderStateId)
                    ));
                    if (anyAmphibiousCapable) {
                        fallbackToAmphibious = true;
                    }
                }
            }

            if (!fallbackToAmphibious) {
                const useFrontlineAdvance = !targetIsFriendly && Boolean(runtime.state.frontlineOrderMode);
                const missionType = targetIsFriendly
                    ? 'MOVE_TO_TILE'
                    : (useFrontlineAdvance ? 'FRONTLINE_ADVANCE' : 'ASSAULT_TILE');
                runtime.lastClickTrace = {
                    sx: Math.round(sx),
                    sy: Math.round(sy),
                    mode: 'tactical_tile_order',
                    missionType,
                    targetTileId: effectiveOrderTileId,
                    targetStateId: effectiveOrderStateId,
                    targetOwner: getTileOwner(simLite, effectiveOrderTileId),
                    formationCount: groundFormations.length,
                    willOrder: true,
                };
                runtime.callbacks.onTileOrder({
                    missionType,
                    formationIds: groundFormations.map((f) => f.id),
                    targetTileId: effectiveOrderTileId,
                    targetStateId: effectiveOrderStateId,
                });
                runtime.setSelectedFormationId(null);
                return true;
            }
        }
    }

    // 纯自由坐标行军与战线推进（A1）：启用上层主权场时，地面编队可点击/右键任意陆地坐标移动或推进战线
    if (!multiToggle && sovereigntyField?.chunks && selectedIds.length > 0 && activeFormation && clickPlane) {
        const clickedOtherFriendlyFlag = Boolean(
            hitFlag
            && !selectedIds.includes(hitFlag.id)
            && hitFlag.factionId === activeFormation.factionId,
        );
        const groundFormations = selectedIds
            .map((id) => entitiesById[id])
            .filter((f) => (
                f
                && f.state !== 'dead'
                && f.factionId === activeFormation.factionId
                && isFormationEntity(f)
                && !isAirFormation(f)
                && !isNavalFormation(f)
            ));
        if (!clickedOtherFriendlyFlag && groundFormations.length > 0 && runtime.callbacks.onPointOrder) {
            const probe = querySovereigntyAtPlane(simLite, clickPlane[0], clickPlane[1]);
            if (probe.isLand) {
                const allies = getAlliedFactionIds(simLite, activeFormation.factionId);
                const targetOwner = probe.ownerFactionId;
                const isFriendlyPoint = targetOwner === activeFormation.factionId
                    || (targetOwner && allies.includes(targetOwner));
                const missionType = isFriendlyPoint ? 'MOVE_TO_POINT' : 'ADVANCE_TO_POINT';
                runtime.lastClickTrace = {
                    sx: Math.round(sx),
                    sy: Math.round(sy),
                    mode: 'spatial_point_order',
                    missionType,
                    targetPlaneX: clickPlane[0],
                    targetPlaneY: clickPlane[1],
                    targetRegionId: probe.regionId,
                    targetOwner,
                    formationCount: groundFormations.length,
                    willOrder: true,
                };
                runtime.callbacks.onPointOrder({
                    missionType,
                    formationIds: groundFormations.map((f) => f.id),
                    targetPlaneX: clickPlane[0],
                    targetPlaneY: clickPlane[1],
                    targetRegionId: probe.regionId,
                    targetOwner,
                });
                runtime.setSelectedFormationId(null);
                return true;
            }
        }
    }
    const isReachableOrderForFormation = (f, dstId) => {
        if (!f || !dstId || f.territoryId === dstId) return false;
        if (isAirFormation(f)) return isWithinAirRange(simLite, f.territoryId, dstId, f);
        if (isNavalFormation(f)) return isTerritoryCoastal(simLite, f.territoryId) && isTerritoryCoastal(simLite, dstId) && isWithinNavalRange(simLite, f.territoryId, dstId);
        const dstT = territoriesMap[dstId];
        if (canShareTerritoryAccess(simLite, f.factionId, dstT)) {
            return Boolean(findFriendlyLandPath(
                f.territoryId,
                dstId,
                f.factionId,
                territoriesMap,
                adjacencyById,
                { allowStrandedStart: true, campaignMap, alliedFactionIds: getAlliedFactionIds(simLite, f.factionId) },
            ));
        }
        if ((adjacencyById[f.territoryId] || []).includes(dstId)) return true;
        return (
            !canShareTerritoryAccess(simLite, f.factionId, dstT)
            && isTerritoryCoastal(simLite, dstId)
            && territoryHasNavalBaseOrFleet(simLite, f.factionId, f.territoryId)
            && isWithinAmphibiousRange(simLite, f.territoryId, dstId)
        );
    };

    // 若已选中己方军团且射线直击目标战区，不能让自身宽兵牌的边缘误劫持目标地块
    const rayTargetsAdjacentOrder = Boolean(
        !multiToggle
        && activeFormation
        && rayRegionId
        && isReachableOrderForFormation(activeFormation, rayRegionId)
        && (!hitFlag || selectedIds.includes(hitFlag.id) || hitFlag.factionId !== activeFormation.factionId),
    );
    const clickedRegionId = rayTargetsAdjacentOrder
        ? rayRegionId
        : ((hitFlag && !hitFlag.isFrontline && !hitFlag.isMoving)
            ? (hitFlag.territoryId || rayRegionId)
            : (rayRegionId || hitFlag?.territoryId || null));

    if (multiToggle && hitFlag) {
        runtime.toggleSelectedFormationId(hitFlag.id);
        runtime.callbacks.onTerritoryClick?.(clickedRegionId || hitFlag.territoryId, hitFlagTileId || rayTileId || null);
        return;
    }

    if (selectedIds.length > 0 && clickedRegionId) {
        const clickedOtherFriendlyFlag = Boolean(
            hitFlag
            && !selectedIds.includes(hitFlag.id)
            && hitFlag.factionId === activeFormation?.factionId,
        );
        const orderableFormations = selectedIds
            .map((id) => entitiesById[id])
            .filter((f) => (
                f
                && activeFormation
                && f.factionId === activeFormation.factionId
                && isReachableOrderForFormation(f, clickedRegionId)
            ));
        const isAdj = Boolean(activeFormation && orderableFormations.length > 0);
        const willOrder = Boolean(
            activeFormation
            && orderableFormations.length > 0
            && !clickedOtherFriendlyFlag
            && isAdj,
        );
        runtime.lastClickTrace = {
            sx: Math.round(sx),
            sy: Math.round(sy),
            hitFlagId: hitFlag?.id || null,
            clickedRegionId,
            prevSelectedFormationId,
            selectedCount: selectedIds.length,
            activeTerritoryId: activeFormation?.territoryId || null,
            clickedOtherFriendlyFlag,
            isAdj,
            willOrder,
        };
        if (willOrder) {
            const targetT = territoriesMap[clickedRegionId];
            const lead = orderableFormations[0];
            let missionType;
            if (isAirFormation(lead)) {
                missionType = 'AIR_SORTIE';
            } else if (isNavalFormation(lead)) {
                missionType = 'NAVAL_OPERATION';
            } else if (canShareTerritoryAccess(simLite, activeFormation.factionId, targetT)) {
                missionType = 'MOVE_TO_TERRITORY';
            } else if ((adjacencyById[lead.territoryId] || []).includes(clickedRegionId)) {
                missionType = 'ASSAULT_TERRITORY';
            } else {
                missionType = 'AMPHIBIOUS_ASSAULT';
            }
            const sameDomain = orderableFormations.filter((formation) => (
                isAirFormation(formation) === isAirFormation(lead) && isNavalFormation(formation) === isNavalFormation(lead)
            ));
            const axesMap = new Map();
            sameDomain.forEach((f) => {
                if (!axesMap.has(f.territoryId)) axesMap.set(f.territoryId, []);
                axesMap.get(f.territoryId).push(f.id);
            });
            const ordersByAxis = Array.from(axesMap.entries()).map(([fromId, entityIds]) => ({
                fromTerritoryId: fromId,
                toTerritoryId: clickedRegionId,
                entityIds,
            }));
            runtime.callbacks.onQuickOrder?.({
                missionType,
                formationId: lead.id,
                formationIds: sameDomain.map((f) => f.id),
                ordersByAxis,
                fromTerritoryId: lead.territoryId,
                toTerritoryId: clickedRegionId,
            });
            runtime.setSelectedFormationId(null);
            return true;
        }
    } else {
        runtime.lastClickTrace = {
            sx: Math.round(sx),
            sy: Math.round(sy),
            hitFlagId: hitFlag?.id || null,
            clickedRegionId,
            prevSelectedFormationId,
            willOrder: false,
        };
    }

    if (rightClickQuickOrderOnly) {
        return false;
    }

    if (hitFlag) {
        runtime.setSelectedFormationId(hitFlag.id);
        runtime.callbacks.onTerritoryClick?.(clickedRegionId || hitFlag.territoryId, hitFlagTileId || rayTileId || null);
        return false;
    }

    runtime.setSelectedFormationId(null);
    runtime.callbacks.onTerritoryClick?.(clickedRegionId || null, rayTileId || null);
    return false;
}
