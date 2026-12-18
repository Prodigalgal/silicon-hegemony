/**
 * @file StrategicCampaignMapRuntime.js
 * @description 双主题参谋态势素板地图总控引擎：HiDPI Canvas、惯性平移缩放、点击兵牌直接指派态势箭头、自动离屏缓存。
 */

import {
    createViewportMetrics,
    percentToZoom,
    pickCampaignRegionAtPlane,
    planeToScreen,
    screenToPlane,
    zoomToPercent,
} from '@silicon-hegemony/core/strategic/strategicMapProjection.js';
import { STRATEGIC_MAP_THEMES, getStrategicTheme } from '@silicon-hegemony/core/strategic/strategicMapThemes.js';
import { buildStaticMapSignature, renderStrategicMapBase } from './strategicMapBaseLayer.js';
import { renderDynamicContestedFrontlines } from './strategicMapFrontSplit.js';
import { StrategicMotionTracker } from '@silicon-hegemony/core/strategic/strategicMapMotion.js';
import { renderStrategicArrowsAndOverlays } from './strategicMapArrowsLayer.js';
import { renderStrategicFormationFlags } from '@silicon-hegemony/core/strategic/strategicMapFlagsRenderer.js';
import { resolveFormationMissionApCost } from '@silicon-hegemony/core/game/formations/formationApRules.js';
import { isFormationEntity } from '@silicon-hegemony/core/game/formations/formationCatalog.js';

export class StrategicCampaignMapRuntime {
    constructor({
        container,
        onTerritoryClick,
        onTerritoryHover,
        onTerritoryOut,
        onFormationSelect,
        onQuickOrder,
        onDebugChange,
    }) {
        this.container = container;
        this.callbacks = {
            onTerritoryClick,
            onTerritoryHover,
            onTerritoryOut,
            onFormationSelect,
            onQuickOrder,
            onDebugChange,
        };
        this.canvas = document.createElement('canvas');
        this.canvas.style.width = '100%';
        this.canvas.style.height = '100%';
        this.canvas.style.display = 'block';
        this.canvas.style.cursor = 'grab';
        this.container.appendChild(this.canvas);
        this.ctx = this.canvas.getContext('2d');

        this.baseCacheCanvas = document.createElement('canvas');
        this.baseCacheCtx = this.baseCacheCanvas.getContext('2d');
        this.baseCacheSignature = '';
        this.dataSignature = '';
        this.baseCacheRenderCount = 0;

        this.camera = { zoom: 1.04, panX: 0, panY: 0 };
        this.width = Math.max(300, container.clientWidth || 1280);
        this.height = Math.max(240, container.clientHeight || 800);
        this.dpr = Math.min(2, window.devicePixelRatio || 1);

        this.state = {
            data: {},
            mapMode: 'POLITICAL',
            selectedTerritoryId: null,
            selectedFormationId: null,
            hoveredTerritoryId: null,
            themeKey: STRATEGIC_MAP_THEMES.PAPER_STAFF,
            language: 'zh',
        };

        this.flagHitBoxes = [];
        this.motionTracker = new StrategicMotionTracker();
        this.dragState = null;
        this.rafId = null;
        this.startTimestamp = performance.now();
        this.lastRenderedArrowCount = 0;

        this.bindEvents();
        this.resize();
        this.installDebugHook();
        this.startLoop();
    }

    bindEvents() {
        this.handleResize = () => this.resize();
        window.addEventListener('resize', this.handleResize);
        this.resizeObserver = typeof ResizeObserver !== 'undefined'
            ? new ResizeObserver(() => this.resize())
            : null;
        this.resizeObserver?.observe(this.container);

        this.handleWheel = (event) => {
            event.preventDefault();
            const rect = this.canvas.getBoundingClientRect();
            const mx = event.clientX - rect.left;
            const my = event.clientY - rect.top;
            const beforeVp = createViewportMetrics(this.width, this.height, this.camera);
            const [planeX, planeY] = screenToPlane(mx, my, beforeVp);

            const factor = event.deltaY < 0 ? 1.12 : 0.89;
            const nextZoom = Math.max(0.65, Math.min(4.5, this.camera.zoom * factor));
            this.camera.zoom = nextZoom;

            const afterVp = createViewportMetrics(this.width, this.height, { zoom: nextZoom, panX: 0, panY: 0 });
            const [newScreenX, newScreenY] = planeToScreen(planeX, planeY, afterVp);
            this.camera.panX = mx - newScreenX;
            this.camera.panY = my - newScreenY;
            this.baseCacheSignature = '';
            this.emitDebug();
        };

        this.handlePointerDown = (event) => {
            if (event.button === 2) {
                this.setSelectedFormationId(null);
                return;
            }
            if (event.button !== 0) return;
            this.dragState = {
                startX: event.clientX,
                startY: event.clientY,
                panX: this.camera.panX,
                panY: this.camera.panY,
                moved: false,
            };
            this.canvas.style.cursor = 'grabbing';
        };

        this.handlePointerMove = (event) => {
            const rect = this.canvas.getBoundingClientRect();
            const sx = event.clientX - rect.left;
            const sy = event.clientY - rect.top;

            if (this.dragState) {
                const dx = event.clientX - this.dragState.startX;
                const dy = event.clientY - this.dragState.startY;
                if (Math.hypot(dx, dy) > 5) {
                    this.dragState.moved = true;
                    this.camera.panX = this.dragState.panX + dx;
                    this.camera.panY = this.dragState.panY + dy;
                    this.baseCacheSignature = '';
                }
                return;
            }

            // 鼠标位于右侧命令中心、左下详情卡或工具栏等 HUD 浮层之上时不触发底层地图悬停提示
            if (event.target !== this.canvas) {
                if (this.state.hoveredTerritoryId !== null) {
                    this.state.hoveredTerritoryId = null;
                    this.callbacks.onTerritoryOut?.();
                }
                return;
            }

            const hitFlag = this.pickFlagAtScreen(sx, sy);
            const vp = createViewportMetrics(this.width, this.height, this.camera);
            const [px, py] = screenToPlane(sx, sy, vp);
            const regionId = hitFlag?.territoryId || pickCampaignRegionAtPlane(this.state.data?.campaignMap, px, py);

            this.canvas.style.cursor = hitFlag ? 'pointer' : (regionId ? 'pointer' : 'grab');
            if (regionId !== this.state.hoveredTerritoryId) {
                this.state.hoveredTerritoryId = regionId;
            }
            if (regionId) {
                this.callbacks.onTerritoryHover?.(event, regionId);
            } else {
                this.callbacks.onTerritoryOut?.();
            }
        };

        this.handlePointerUp = (event) => {
            if (!this.dragState) return;
            const wasClick = !this.dragState.moved;
            this.dragState = null;
            this.canvas.style.cursor = 'grab';
            if (!wasClick) {
                this.emitDebug();
                return;
            }

            const rect = this.canvas.getBoundingClientRect();
            const sx = event.clientX - rect.left;
            const sy = event.clientY - rect.top;
            this.handleCanvasClick(sx, sy);
        };

        this.handleContextMenu = (event) => {
            event.preventDefault();
            this.setSelectedFormationId(null);
        };

        this.canvas.addEventListener('wheel', this.handleWheel, { passive: false });
        this.canvas.addEventListener('pointerdown', this.handlePointerDown);
        window.addEventListener('pointermove', this.handlePointerMove);
        window.addEventListener('pointerup', this.handlePointerUp);
        this.canvas.addEventListener('contextmenu', this.handleContextMenu);
    }

    handleCanvasClick(sx, sy) {
        const hitFlag = this.pickFlagAtScreen(sx, sy);
        const vp = createViewportMetrics(this.width, this.height, this.camera);
        const [px, py] = screenToPlane(sx, sy, vp);
        const rayRegionId = pickCampaignRegionAtPlane(this.state.data?.campaignMap, px, py);
        const clickedRegionId = (hitFlag && !hitFlag.isFrontline && !hitFlag.isMoving)
            ? (hitFlag.territoryId || rayRegionId)
            : (rayRegionId || hitFlag?.territoryId || null);

        // 若当前已选中己方编制，且点击了一个邻接目标地区（点击空区或敌方棋子均可下达快捷命令；点另一枚己方棋子则切换选中）
        const prevSelectedFormationId = this.state.selectedFormationId || null;
        if (prevSelectedFormationId && clickedRegionId) {
            const activeFormation = this.state.data?.totalWarSandbox?.entities?.byId?.[prevSelectedFormationId];
            const clickedOtherFriendlyFlag = hitFlag
                && hitFlag.id !== activeFormation?.id
                && hitFlag.factionId === activeFormation?.factionId;
            const adj = activeFormation
                ? (this.state.data?.campaignMap?.adjacencyById?.[activeFormation.territoryId] || [])
                : [];
            const isAdj = Boolean(activeFormation && adj.includes(clickedRegionId));
            this.lastClickTrace = {
                sx: Math.round(sx),
                sy: Math.round(sy),
                hitFlagId: hitFlag?.id || null,
                clickedRegionId,
                prevSelectedFormationId,
                activeTerritoryId: activeFormation?.territoryId || null,
                clickedOtherFriendlyFlag,
                isAdj,
                willOrder: Boolean(activeFormation && activeFormation.territoryId !== clickedRegionId && !clickedOtherFriendlyFlag && isAdj),
            };
            if (this.lastClickTrace.willOrder) {
                const targetT = this.state.data?.territories?.[clickedRegionId];
                const missionType = targetT?.owner === activeFormation.factionId
                    ? 'MOVE_TO_TERRITORY'
                    : 'ASSAULT_TERRITORY';
                this.callbacks.onQuickOrder?.({
                    missionType,
                    formationId: activeFormation.id,
                    fromTerritoryId: activeFormation.territoryId,
                    toTerritoryId: clickedRegionId,
                });
                this.setSelectedFormationId(null);
                return;
            }
        } else {
            this.lastClickTrace = {
                sx: Math.round(sx),
                sy: Math.round(sy),
                hitFlagId: hitFlag?.id || null,
                clickedRegionId,
                prevSelectedFormationId,
                willOrder: false,
            };
        }

        if (hitFlag) {
            this.setSelectedFormationId(hitFlag.id);
            this.callbacks.onTerritoryClick?.(clickedRegionId || hitFlag.territoryId);
            return;
        }

        this.setSelectedFormationId(null);
        this.callbacks.onTerritoryClick?.(clickedRegionId || null);
    }

    pickFlagAtScreen(sx, sy) {
        for (let i = this.flagHitBoxes.length - 1; i >= 0; i -= 1) {
            const b = this.flagHitBoxes[i];
            if (sx >= b.x && sx <= b.x + b.w && sy >= b.y && sy <= b.y + b.h) {
                return b;
            }
        }
        return null;
    }

    setSelectedFormationId(formationId) {
        this.state.selectedFormationId = formationId || null;
        this.callbacks.onFormationSelect?.(this.state.selectedFormationId);
    }

    resize() {
        const rect = this.container.getBoundingClientRect();
        this.width = Math.max(300, Math.round(rect.width || this.container.clientWidth || 1280));
        this.height = Math.max(240, Math.round(rect.height || this.container.clientHeight || 800));
        this.dpr = Math.min(2, window.devicePixelRatio || 1);

        this.canvas.width = Math.round(this.width * this.dpr);
        this.canvas.height = Math.round(this.height * this.dpr);
        this.baseCacheCanvas.width = this.canvas.width;
        this.baseCacheCanvas.height = this.canvas.height;
        this.baseCacheSignature = '';
        this.emitDebug();
    }

    update({ data, mapMode = 'POLITICAL', selectedTerritoryId = null, themeKey, language = 'zh', selectedFormationId } = {}) {
        const prevSeed = this.state.data?.campaignMap?.seed || null;
        if (data !== undefined) this.state.data = data;
        const nextSeed = this.state.data?.campaignMap?.seed || null;
        if (prevSeed && nextSeed && prevSeed !== nextSeed) {
            this.motionTracker.reset();
        }
        if (mapMode) this.state.mapMode = mapMode;
        if (selectedTerritoryId !== undefined) this.state.selectedTerritoryId = selectedTerritoryId;
        if (themeKey) this.state.themeKey = themeKey;
        if (language) this.state.language = language;
        if (selectedFormationId !== undefined) this.state.selectedFormationId = selectedFormationId;
        this.dataSignature = this.state.data?.campaignMap
            ? buildStaticMapSignature({
                campaignMap: this.state.data.campaignMap,
                territories: this.state.data.territories,
                factions: this.state.data.factions,
                mapMode: this.state.mapMode,
                selectedTerritoryId: this.state.selectedTerritoryId,
                themeKey: this.state.themeKey,
                language: this.state.language,
            })
            : '';
        this.emitDebug();
    }

    zoomByPercent(delta) {
        this.setZoomPercent(this.getZoomPercent() + delta);
    }

    setZoomPercent(pct) {
        this.camera.zoom = percentToZoom(pct);
        this.baseCacheSignature = '';
        this.emitDebug();
    }

    getZoomPercent() {
        return zoomToPercent(this.camera.zoom);
    }

    resetView() {
        this.camera = { zoom: 1.04, panX: 0, panY: 0 };
        this.baseCacheSignature = '';
        this.emitDebug();
    }

    startLoop() {
        const tick = (now) => {
            this.renderFrame((now - this.startTimestamp) / 1000);
            this.rafId = window.requestAnimationFrame(tick);
        };
        this.rafId = window.requestAnimationFrame(tick);
    }

    renderFrame(elapsedSec) {
        if (!this.ctx || !this.state.data?.campaignMap) return;
        const vp = createViewportMetrics(this.width, this.height, this.camera);
        const theme = getStrategicTheme(this.state.themeKey);
        const baseSig = `${this.width}x${this.height}:${vp.zoom.toFixed(3)}:${vp.panX.toFixed(1)},${vp.panY.toFixed(1)}::${this.dataSignature}`;

        if (baseSig !== this.baseCacheSignature) {
            this.baseCacheSignature = baseSig;
            this.baseCacheRenderCount += 1;
            this.baseCacheCtx.setTransform(this.dpr, 0, 0, this.dpr, 0, 0);
            renderStrategicMapBase(this.baseCacheCtx, vp, {
                campaignMap: this.state.data.campaignMap,
                territories: this.state.data.territories,
                factions: this.state.data.factions,
                mapMode: this.state.mapMode,
                selectedTerritoryId: this.state.selectedTerritoryId,
                theme,
                language: this.state.language,
            });
        }

        const motionState = this.motionTracker.step(elapsedSec, this.state.data);

        this.ctx.setTransform(1, 0, 0, 1, 0, 0);
        this.ctx.clearRect(0, 0, this.canvas.width, this.canvas.height);
        this.ctx.drawImage(this.baseCacheCanvas, 0, 0);

        this.ctx.setTransform(this.dpr, 0, 0, this.dpr, 0, 0);
        if (this.state.mapMode === 'POLITICAL') {
            renderDynamicContestedFrontlines(this.ctx, vp, {
                campaignMap: this.state.data.campaignMap,
                territories: this.state.data.territories,
                factions: this.state.data.factions,
                motionState,
                theme,
                elapsedSec,
                isDenseWorld: (this.state.data.campaignMap?.regionCount || 0) > 260,
            });
        }

        const selectedFormation = this.resolveActiveSelectedFormation();
        const hoveredTargetPreview = selectedFormation
            ? this.buildHoverOrderPreview(selectedFormation)
            : null;

        this.lastRenderedArrowCount = renderStrategicArrowsAndOverlays(this.ctx, vp, {
            campaignMap: this.state.data.campaignMap,
            territories: this.state.data.territories,
            factions: this.state.data.factions,
            sandbox: this.state.data.totalWarSandbox,
            selectedTerritoryId: this.state.selectedTerritoryId,
            selectedFormation,
            hoveredTargetPreview,
            motionState,
            theme,
            elapsedSec,
        });

        this.flagHitBoxes = renderStrategicFormationFlags(this.ctx, vp, {
            campaignMap: this.state.data.campaignMap,
            territories: this.state.data.territories,
            factions: this.state.data.factions,
            sandbox: this.state.data.totalWarSandbox,
            selectedFormationId: selectedFormation?.id || null,
            selectedTerritoryId: this.state.selectedTerritoryId,
            motionState,
            elapsedSec,
            theme,
        });
    }

    resolveActiveSelectedFormation() {
        const id = this.state.selectedFormationId;
        if (!id) return null;
        const entity = this.state.data?.totalWarSandbox?.entities?.byId?.[id];
        if (!entity || !isFormationEntity(entity)) return null;
        const faction = this.state.data?.factions?.[entity.factionId];
        return faction?.isHuman ? entity : null;
    }

    buildHoverOrderPreview(formation) {
        const campaignMap = this.state.data?.campaignMap;
        const territories = this.state.data?.territories || {};
        const fromId = formation.territoryId;
        const fromT = territories[fromId];
        const neighbors = campaignMap?.adjacencyById?.[fromId] || [];

        const reachableTargets = neighbors.map((nbId) => {
            const toT = territories[nbId];
            const isHostile = toT?.owner !== formation.factionId;
            const missionType = isHostile ? 'ASSAULT_TERRITORY' : 'MOVE_TO_TERRITORY';
            const { apCost, reasonTags } = resolveFormationMissionApCost({
                missionType,
                fromTerritory: fromT,
                toTerritory: toT,
                formation,
                campaignMap,
            });
            const verb = isHostile ? '突击' : '移动';
            const riverNote = reasonTags.includes('river') ? '·渡河' : reasonTags.includes('rail') ? '·铁路' : '';
            return {
                territoryId: nbId,
                isHostile,
                apCost,
                label: `${verb} -${apCost} AP${riverNote}`,
            };
        });

        const hoveredId = this.state.hoveredTerritoryId;
        const activeTarget = reachableTargets.find((t) => t.territoryId === hoveredId) || null;
        return {
            fromTerritoryId: fromId,
            toTerritoryId: hoveredId,
            reachableTargets,
            activeTarget,
        };
    }

    getRegionScreenPoint(territoryId) {
        const region = this.state.data?.campaignMap?.regionsById?.[territoryId];
        if (!region) return null;
        const rect = this.canvas.getBoundingClientRect();
        const vp = createViewportMetrics(this.width, this.height, this.camera);
        const [sx, sy] = planeToScreen(region.planeX, region.planeY, vp);
        return { x: Math.round(rect.left + sx), y: Math.round(rect.top + sy), localX: Math.round(sx), localY: Math.round(sy) };
    }

    getFlagHitBoxes() {
        const rect = this.canvas.getBoundingClientRect();
        return this.flagHitBoxes.map((b) => ({
            ...b,
            cx: Math.round(rect.left + b.x + b.w * 0.5),
            cy: Math.round(rect.top + b.y + b.h * 0.5),
        }));
    }

    readDebug() {
        const entities = Object.values(this.state.data?.totalWarSandbox?.entities?.byId || {});
        const formationCount = entities.filter((e) => isFormationEntity(e)).length;
        const occValues = Object.values(this.state.data?.totalWarSandbox?.occupation?.byTerritoryId || {});
        const contestedCount = occValues.filter((o) => Boolean(o?.contested)).length;
        return {
            mapRuntime: 'strategic',
            mapRenderCount: this.baseCacheRenderCount,
            themeKey: this.state.themeKey,
            seed: this.state.data?.campaignMap?.seed || null,
            archetype: this.state.data?.campaignMap?.archetype || null,
            regionCount: this.state.data?.campaignMap?.regionCount || 0,
            riverCount: this.state.data?.campaignMap?.rivers?.length || 0,
            railCount: this.state.data?.campaignMap?.rails?.length || 0,
            formationCount,
            contestedCount,
            renderedFlagCards: this.flagHitBoxes.length,
            renderedArrows: this.lastRenderedArrowCount,
            zoomPercent: this.getZoomPercent(),
            selectedTerritoryId: this.state.selectedTerritoryId,
            selectedFormationId: this.state.selectedFormationId,
            lastClickTrace: this.lastClickTrace || null,
        };
    }

    emitDebug() {
        this.callbacks.onDebugChange?.(this.readDebug());
    }

    installDebugHook() {
        if (typeof window === 'undefined') return;
        this.debugHook = () => JSON.stringify(this.readDebug(), null, 2);
        window.render_map_to_text = this.debugHook;
    }

    dispose() {
        if (this.rafId !== null) window.cancelAnimationFrame(this.rafId);
        window.removeEventListener('resize', this.handleResize);
        window.removeEventListener('pointermove', this.handlePointerMove);
        window.removeEventListener('pointerup', this.handlePointerUp);
        this.resizeObserver?.disconnect();
        this.canvas.removeEventListener('wheel', this.handleWheel);
        this.canvas.removeEventListener('pointerdown', this.handlePointerDown);
        this.canvas.removeEventListener('contextmenu', this.handleContextMenu);
        if (typeof window !== 'undefined' && window.render_map_to_text === this.debugHook) {
            delete window.render_map_to_text;
        }
        this.canvas.remove();
    }
}
