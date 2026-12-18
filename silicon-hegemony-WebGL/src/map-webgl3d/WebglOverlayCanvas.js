/**
 * @file WebglOverlayCanvas.js
 * @description 同步叠加在 Three.js WebGL 画布上的高分 2D HUD Canvas 图层：
 *              将三维地标投影到屏幕，绘制无锯齿中英文地名（碰撞避让）、高清势力兵牌棋子、
 *              实时战线侵蚀与韧性状态胶囊、突破捷报脉冲与悬停 AP 消耗提示。
 */

import { getTerrainElevation, planeToWorld, planeXToWorldX, planeYToWorldZ } from './webglSandtableLayout.js';
import { _projOutScratch, drawFrontlineBattleBubble, drawMapBroadcastBubbles } from './overlay/webglOverlayBubbles.js';
import { drawFloatingPill, drawRegionHubsAndLabels } from './overlay/webglOverlayLabels.js';
import { renderStrategicFormationFlags } from '@silicon-hegemony/core/strategic/strategicMapFlagsRenderer.js';
import { drawPixelSandboxOverlay } from './webglBattlefieldOverlay.js';
import { computeQuadraticControlPoint, sampleQuadraticBezier } from '@silicon-hegemony/core/strategic/strategicMapProjection.js';
import { getTileBuildingSlotUsage, isImpassableObstacleTile } from '@silicon-hegemony/core/game/tactical/tacticalTileState.js';
import { canFoundProvinceAtTile, getProvinceFoundingQuote } from '@silicon-hegemony/core/game/tactical/tacticalProvinceFounding.js';
import { isRailEntryBuilt, isRailEntryIntact, isRailEntryUnderConstruction, resolveRailConstructionQuote } from '@silicon-hegemony/core/game/tactical/tacticalRailNetwork.js';
import { TACTICAL_DEFENSE_CATALOG } from '@silicon-hegemony/core/game/tactical/tacticalTileOrders.js';
import { resolveBuildingTileSynergy } from '@silicon-hegemony/core/game/terrainProductionBonuses.js';
import { drawSpatialCoordinatePreviews } from './webglSpatialOverlay.js';
import { mapSmokeVisualKey, projectMapSmokeMarks } from '@silicon-hegemony/core/game/mapSmokeItem.js';
import { drawMapSmokeScreens } from './overlay/drawMapSmokeScreens.js';
import { drawCivicFreightLink } from './overlay/drawCivicFreightLink.js';

export function renderWebglOverlayFrame(ctx, {
    width,
    height,
    dpr,
    camera,
    campaignMap,
    regionElevById = {},
    tileElevById = {},
    territories = {},
    factions = {},
    sandbox = {},
    tacticalTiles = null,
    simulationTimeMs = 0,
    selectedTerritoryId = null,
    selectedFormationId = null,
    selectedFormationIds = [],
    hoveredTargetPreview = null,
    hoveredPlanePos = null,
    hoveredTileId = null,
    hoveredSiteId = null,
    armedBuildSiteKind = null,
    sovereigntyField = null,
    worldSites = null,
    diplomaticTies = null,
    coalitionTarget = null,
    motionState = null,
    frontlineField = null,
    sovereigntyAnchors = null,
    unitsLayer = null,
    cardSmoothingMap = null,
    bubbleSmoothingMap = null,
    dt = 0.016,
    theme,
    language = 'zh',
    mapMode: _mapMode = 'POLITICAL',
    elapsedSec = 0,
    broadcastBubbles = [],
    showAiBubbles = true,
    visibleTerritoryIds = null,
    visibleTileIds = null,
    humanFactionId = null,
    civicFreightRoute = null,
    civicFreightTelemetry = null,
    marqueeBox = null,
    eventWallClockByKey = null,
    outBubbleHitBoxes = null,
    pixelSandboxEnabled = false,
    battlefieldSim = null,
    sampleSurfaceElev = null,
    selectedCorpsId = null,
    sandboxOrderTool = null,
    frontlineDraft = null,
    overlayCache = null,
    isPaused = false,
}) {
    if (!campaignMap?.regionsById || !camera) {
        if (civicFreightTelemetry) civicFreightTelemetry.drawn = false;
        ctx.setTransform(1, 0, 0, 1, 0, 0);
        ctx.clearRect(0, 0, width * dpr, height * dpr);
        ctx.setTransform(dpr, 0, 0, dpr, 0, 0);
        return [];
    }

    const smokeMarks = pixelSandboxEnabled
        ? projectMapSmokeMarks(factions, simulationTimeMs, campaignMap.regionsById, visibleTerritoryIds) : [];

    // 暂停态全帧脏检测快路径：镜头未动且悬停/选中/仿真步/建筑均无变化时跳过整屏 2D Canvas 重绘（零 clearRect / 零文字排版！）
    if (isPaused && overlayCache && !marqueeBox && !frontlineDraft && (!broadcastBubbles || broadcastBubbles.length === 0)) {
        const smokeKey = mapSmokeVisualKey(smokeMarks);
        const hoverPxKey = hoveredPlanePos ? `${Math.round(hoveredPlanePos.x * 400)}:${Math.round(hoveredPlanePos.y * 400)}` : '';
        const pausedFullSig = `${Math.round(width * dpr)}|${Math.round(height * dpr)}|${camera._poseVersion ?? -1}|${battlefieldSim?.stepCount ?? 0}|${battlefieldSim?.summaryRevision ?? 0}|${worldSites?.structureRevision ?? worldSites?.revision ?? 0}|${selectedTerritoryId || ''}|${selectedFormationId || ''}|${selectedFormationIds?.length || 0}|${selectedCorpsId ?? ''}|${hoveredTileId || ''}|${hoveredSiteId || ''}|${hoverPxKey}|${armedBuildSiteKind || ''}|${sandboxOrderTool || ''}|${civicFreightRoute?.id ?? ''}:${civicFreightRoute?.from ?? ''}:${civicFreightRoute?.to ?? ''}:${civicFreightRoute?.waiting ?? ''}:${civicFreightRoute?.returned ?? ''}|${theme?.key || ''}|${language}`;
        if (
            overlayCache.pausedFullSig === pausedFullSig
            && overlayCache.pausedSmokeKey === smokeKey
            && overlayCache.pausedCampaignRef === campaignMap
            && overlayCache.pausedTerritoriesRef === territories
            && overlayCache.pausedFactionsRef === factions
            && Array.isArray(overlayCache.lastHitBoxes)
        ) {
            return overlayCache.lastHitBoxes;
        }
        overlayCache.pausedFullSig = pausedFullSig;
        overlayCache.pausedSmokeKey = smokeKey;
        overlayCache.pausedCampaignRef = campaignMap;
        overlayCache.pausedTerritoriesRef = territories;
        overlayCache.pausedFactionsRef = factions;
    } else if (overlayCache) {
        overlayCache.pausedFullSig = '';
    }

    ctx.setTransform(1, 0, 0, 1, 0, 0);
    ctx.clearRect(0, 0, width * dpr, height * dpr);
    ctx.setTransform(dpr, 0, 0, dpr, 0, 0);

    const isDenseWorld = (campaignMap.regionCount || 0) > 260 || Object.keys(campaignMap.regionsById).length > 260;
    const isHexTileMap = Boolean(campaignMap?.tileShape === 'hex' && campaignMap?.tilesById);
    const projectRegionScreen = (region, yExtra = 0.14) => {
        const hubTile = isHexTileMap && region?.hubTileId ? campaignMap.tilesById[region.hubTileId] : null;
        const ax = hubTile ? hubTile.planeX : region.planeX;
        const ay = hubTile ? hubTile.planeY : region.planeY;
        const elev = (hubTile ? tileElevById?.[hubTile.id] : null)
            ?? (regionElevById?.[region.id] ?? getTerrainElevation(region, { isDenseWorld }));
        const pt = camera.projectWorldToScreen(planeXToWorldX(ax), elev + yExtra, planeYToWorldZ(ay), width, height, _projOutScratch);
        if (!pt.visible) return null;
        return { x: pt.x, y: pt.y, scale: pt.depthScale };
    };

    // 1. 中心城市圆环与智能避让地名（离屏静态层缓存：相机未移动且状态未变时 1 次 drawImage 零文字排版开销！）
    const canOffscreenCache = Boolean(overlayCache && typeof document !== 'undefined' && typeof ctx.drawImage === 'function');
    if (canOffscreenCache) {
        const pw = Math.round(width * dpr);
        const ph = Math.round(height * dpr);
        const camVer = camera._poseVersion ?? -1;
        const airRef = sandbox?.theaterControl?.airByTerritoryId || null;
        const seaRef = sandbox?.theaterControl?.seaByTerritoryId || null;
        const needsRedraw = !overlayCache.hubsCanvas
            || overlayCache.hubsW !== pw
            || overlayCache.hubsH !== ph
            || overlayCache.camVer !== camVer
            || overlayCache.campaignMapRef !== campaignMap
            || overlayCache.territoriesRef !== territories
            || overlayCache.factionsRef !== factions
            || overlayCache.airRef !== airRef
            || overlayCache.seaRef !== seaRef
            || overlayCache.themeKey !== (theme?.key || '')
            || overlayCache.language !== language
            || overlayCache.selectedTerritoryId !== selectedTerritoryId;
        if (needsRedraw) {
            if (!overlayCache.hubsCanvas) {
                overlayCache.hubsCanvas = document.createElement('canvas');
                overlayCache.hubsCtx = overlayCache.hubsCanvas.getContext('2d');
            }
            if (overlayCache.hubsW !== pw || overlayCache.hubsH !== ph) {
                overlayCache.hubsCanvas.width = pw;
                overlayCache.hubsCanvas.height = ph;
                overlayCache.hubsW = pw;
                overlayCache.hubsH = ph;
            }
            const hCtx = overlayCache.hubsCtx;
            hCtx.setTransform(1, 0, 0, 1, 0, 0);
            hCtx.clearRect(0, 0, pw, ph);
            hCtx.setTransform(dpr, 0, 0, dpr, 0, 0);
            drawRegionHubsAndLabels(hCtx, {
                width,
                height,
                camera,
                campaignMap,
                regionElevById,
                territories,
                factions,
                sandbox,
                simulationTimeMs,
                theme,
                language,
                selectedTerritoryId,
            });
            overlayCache.camVer = camVer;
            overlayCache.campaignMapRef = campaignMap;
            overlayCache.territoriesRef = territories;
            overlayCache.factionsRef = factions;
            overlayCache.airRef = airRef;
            overlayCache.seaRef = seaRef;
            overlayCache.themeKey = theme?.key || '';
            overlayCache.language = language;
            overlayCache.selectedTerritoryId = selectedTerritoryId;
        }
        ctx.drawImage(overlayCache.hubsCanvas, 0, 0, width, height);
    } else {
        drawRegionHubsAndLabels(ctx, {
            width,
            height,
            camera,
            campaignMap,
            regionElevById,
            territories,
            factions,
            sandbox,
            simulationTimeMs,
            theme,
            language,
            selectedTerritoryId,
        });
    }

    // 已移除抽象补给线/合围断补概念，不再在地图上绘制断补孤立口袋圆环警示

    // 1c. 工兵开拓队行军路线与建省进度徽标（仅非像素沙盒六角微地块模式使用；像素沙盒统一由 3D 体素工兵与 battlefieldSim.pioneerMissions 驱动！）
    if (!pixelSandboxEnabled && Array.isArray(tacticalTiles?.pioneers) && tacticalTiles.pioneers.length > 0 && campaignMap?.tilesById) {
        const tilesMap = campaignMap.tilesById;
        const isEn = language === 'en';
        tacticalTiles.pioneers.forEach((pioneer) => {
            if (!pioneer || !pioneer.targetTileId) return;
            const fColor = factions?.[pioneer.factionId]?.color || '#d4a94f';
            const route = Array.isArray(pioneer.routeTileIds) && pioneer.routeTileIds.length > 0
                ? pioneer.routeTileIds
                : [pioneer.currentTileId || pioneer.targetTileId];
            const isFounding = pioneer.status === 'founding';
            const rawStepIdx = isFounding
                ? route.length - 1
                : (Number.isFinite(Number(pioneer.currentStepIndex))
                    ? Number(pioneer.currentStepIndex)
                    : (Number(pioneer.stepIndex) || 0));
            const stepIdx = Math.max(0, Math.min(route.length - 1, rawStepIdx));
            const curTile = tilesMap[route[stepIdx]] || tilesMap[pioneer.currentTileId] || tilesMap[pioneer.targetTileId];
            const nextTile = isFounding
                ? curTile
                : (tilesMap[route[Math.min(route.length - 1, stepIdx + 1)]] || curTile);
            if (!curTile) return;
            const frac = (!isFounding && pioneer.status === 'marching' && stepIdx < route.length - 1)
                ? Math.max(0, Math.min(1, Number(pioneer.stepProgress) || 0))
                : 0;
            const smoothPioPos = unitsLayer?.getSmoothedUnitWorldPos?.(`pioneer:${pioneer.id}`);
            let wx;
            let wy;
            let wz;
            if (smoothPioPos) {
                wx = smoothPioPos.wx;
                wy = smoothPioPos.wy + 0.34;
                wz = smoothPioPos.wz;
            } else {
                const px = curTile.planeX + ((nextTile?.planeX ?? curTile.planeX) - curTile.planeX) * frac;
                const py = curTile.planeY + ((nextTile?.planeY ?? curTile.planeY) - curTile.planeY) * frac;
                const elev = (tileElevById?.[curTile.id] ?? regionElevById?.[curTile.stateId] ?? 0.65) + 0.34;
                [wx, wy, wz] = planeToWorld(px, py, elev);
            }
            const pt = camera.projectWorldToScreen(wx, wy, wz, width, height);
            if (!pt.visible) return;

            const buildProg = Number.isFinite(Number(pioneer.buildProgress))
                ? Number(pioneer.buildProgress)
                : (Number(pioneer.foundProgress) || 0);

            ctx.save();
            const rad = 11;
            ctx.fillStyle = 'rgba(11, 22, 39, 0.94)';
            ctx.beginPath();
            ctx.arc(pt.x, pt.y, rad + 2, 0, Math.PI * 2);
            ctx.fill();

            ctx.fillStyle = fColor;
            ctx.beginPath();
            ctx.arc(pt.x, pt.y, rad - 1.5, 0, Math.PI * 2);
            ctx.fill();

            // 建省进度弧环
            ctx.strokeStyle = '#f0d38a';
            ctx.lineWidth = 2.2;
            const prog = isFounding
                ? Math.max(0.06, Math.min(1, buildProg))
                : 1;
            ctx.beginPath();
            ctx.arc(pt.x, pt.y, rad + 0.5, -Math.PI * 0.5, -Math.PI * 0.5 + Math.PI * 2 * prog);
            ctx.stroke();

            // 工兵旗标菱形徽记
            ctx.fillStyle = '#f8f4ea';
            ctx.beginPath();
            ctx.moveTo(pt.x, pt.y - 4.5);
            ctx.lineTo(pt.x + 4.5, pt.y);
            ctx.lineTo(pt.x, pt.y + 4.5);
            ctx.lineTo(pt.x - 4.5, pt.y);
            ctx.closePath();
            ctx.fill();
            ctx.restore();

            const pct = Math.round(buildProg * 100);
            const hopsLeft = Math.max(1, route.length - 1 - stepIdx);
            const tag = isFounding
                ? (isEn ? `Founding ${pct}%` : `工兵建省 ${pct}%`)
                : (isEn ? `Pioneer (${hopsLeft}h)` : `工兵开拓 (${hopsLeft}格)`);
            drawFloatingPill(ctx, width, pt.x, pt.y - 20, tag, '#d4a94f', theme, 0.96);
        });
    }

    // 2. 高清 NATO 师级兵团旗帜与兵牌卡（已彻底移除空中虚线航线）
    const projectPlanePoint = (anchor, region) => {
        const eh = anchor.elevHint;
        let elev = (anchor.anchorTileId ? tileElevById?.[anchor.anchorTileId] : null)
            ?? regionElevById?.[anchor.anchorRegionId]
            ?? getTerrainElevation(region, { isDenseWorld });
        if (Number.isFinite(anchor.modelElevation)) {
            elev = anchor.modelElevation;
        } else if (eh && eh.fromId && eh.toId && eh.fromId !== eh.toId) {
            const rFrom = campaignMap.regionsById[eh.fromId];
            const rTo = campaignMap.regionsById[eh.toId];
            const y0 = regionElevById?.[eh.fromId] ?? (rFrom ? getTerrainElevation(rFrom, { isDenseWorld }) : elev);
            const y1 = regionElevById?.[eh.toId] ?? (rTo ? getTerrainElevation(rTo, { isDenseWorld }) : elev);
            const lift = eh.arcLift ? Math.sin(eh.t * Math.PI) * eh.arcLift : 0;
            elev = y0 + (y1 - y0) * eh.t + lift;
        }
        const [wx, wy, wz] = planeToWorld(anchor.planeX, anchor.planeY, elev + 0.45);
        const pt = camera.projectWorldToScreen(wx, wy, wz, width, height);
        if (!pt.visible) return null;
        return { x: pt.x, y: pt.y, scale: pt.depthScale };
    };

    const vpLike = { width, height, zoom: camera.getDetailScale() };
    let effectiveSandboxForFlags = sandbox;
    if (!pixelSandboxEnabled && (visibleTileIds || visibleTerritoryIds) && sandbox?.entities?.byId) {
        const filteredById = {};
        const filteredByTerritory = {};
        Object.entries(sandbox.entities.byId).forEach(([eid, ent]) => {
            if (!ent) return;
            const visible = (humanFactionId && ent.factionId === humanFactionId)
                || (visibleTileIds && ent.tileId ? visibleTileIds.has(ent.tileId) : false)
                || (!visibleTileIds && (!ent.territoryId || !visibleTerritoryIds || visibleTerritoryIds.has(ent.territoryId)));
            if (!visible) return;
            filteredById[eid] = ent;
            if (ent.territoryId) {
                if (!filteredByTerritory[ent.territoryId]) filteredByTerritory[ent.territoryId] = [];
                filteredByTerritory[ent.territoryId].push(eid);
            }
        });
        effectiveSandboxForFlags = {
            ...sandbox,
            entities: {
                ...sandbox.entities,
                byId: filteredById,
                byTerritoryId: filteredByTerritory,
            },
        };
    }
    let mergedFrontlineAnchors = frontlineField?.activeFrontMetaByTerritoryId || null;
    if (sovereigntyAnchors && sovereigntyAnchors.size > 0) {
        mergedFrontlineAnchors = new Map(mergedFrontlineAnchors || []);
        sovereigntyAnchors.forEach((val, key) => {
            mergedFrontlineAnchors.set(key, val);
        });
    }
    const hitBoxes = pixelSandboxEnabled
        ? []
        : renderStrategicFormationFlags(ctx, vpLike, {
            campaignMap,
            territories,
            factions,
            sandbox: effectiveSandboxForFlags,
            tacticalTiles,
            selectedFormationId,
            selectedFormationIds,
            selectedTerritoryId,
            motionState,
            frontlineAnchors: mergedFrontlineAnchors,
            cardSmoothingMap,
            dt,
            elapsedSec,
            theme,
            language,
            projectRegionScreen: (region) => projectRegionScreen(region, 0.42),
            projectPlanePoint,
            resolveSmoothedPlane: unitsLayer ? (eid) => unitsLayer.getSmoothedUnitPlane(eid) : null,
            detailScale: camera.getDetailScale(),
        });

    if (civicFreightTelemetry) civicFreightTelemetry.drawn=false;
    if (pixelSandboxEnabled) {
        const drawn=drawCivicFreightLink(ctx,{route:civicFreightRoute,humanFactionId,worldSites,territories,camera,width,height,sampleSurfaceElev});
        if (civicFreightTelemetry) civicFreightTelemetry.drawn=drawn;
        drawPixelSandboxOverlay(ctx, {
            width,
            height,
            camera,
            campaignMap,
            sovereigntyField,
            worldSites,
            factions,
            battlefieldSim,
            sampleSurfaceElev,
            selectedCorpsId,
            sandboxOrderTool,
            frontlineDraft,
            hoveredPlanePos,
            hoveredSiteId,
            theme,
            language,
            elapsedSec,
            showAiBubbles,
            hitBoxes,
        });
    }

    // 3. HOI4 + Eastory 紧凑交火战况圆环（仅在非像素沙盒模式真实交火时显现；停火或撤退后立即在 0.22s 内平滑隐去）
    const regionsById = campaignMap.regionsById;
    const tilesById = campaignMap?.tilesById || null;
    if (!pixelSandboxEnabled) {
    const occByTerritory = sandbox?.occupation?.byTerritoryId || {};
    const contestedOccEntries = [];
    for (const tid in occByTerritory) {
        if (Object.hasOwn(occByTerritory, tid) && occByTerritory[tid]?.contested) {
            contestedOccEntries.push([tid, occByTerritory[tid]]);
        }
    }
    const bubbleFadeStep = Math.min(1, Math.max(0.016, dt || 0.016) / 0.22);
    const activeBubbleIds = new Set();

    // 3a. 路线 A 微地块精确交火圆环（优先锚定在真实动态战线曲面上，避免飘在敌后或压住守军兵牌；动态像素沙盒模式下由实体弹道与军团战旗取代）
    const tileCombats = tacticalTiles?.combatByTileId || null;
    const hasTileCombats = Boolean(tilesById && tileCombats && Object.keys(tileCombats).length > 0);
    const tileCombatStateIds = new Set();
    if (hasTileCombats) {
        Object.entries(tileCombats).forEach(([tileId, c]) => {
            const tile = tilesById[tileId];
            if (!tile || !c?.attackerFactionId) return;
            if (tile.stateId) tileCombatStateIds.add(tile.stateId);
            const ratio = Math.max(0.04, Math.min(0.99, Number(c.progress) || 0.08));
            const tileFrontMeta = frontlineField?.activeFrontMetaByTerritoryId?.get(`tile:${tileId}|${c.attackerFactionId}`)
                || frontlineField?.activeFrontMetaByTerritoryId?.get(`tile:${tileId}`)
                || null;
            const srcTid = Array.isArray(c.sourceTileIds) && c.sourceTileIds[0] ? c.sourceTileIds[0] : null;
            const srcTile = srcTid ? tilesById[srcTid] : null;
            const bxPlane = tileFrontMeta?.anchorPlane
                ? tileFrontMeta.anchorPlane[0]
                : (srcTile ? (srcTile.planeX + tile.planeX) * 0.5 : tile.planeX);
            const byPlane = tileFrontMeta?.anchorPlane
                ? tileFrontMeta.anchorPlane[1]
                : (srcTile ? (srcTile.planeY + tile.planeY) * 0.5 : tile.planeY);
            const tileElev = tileElevById?.[tileId] ?? regionElevById?.[tile.stateId] ?? 0.65;
            const srcElev = srcTile ? (tileElevById?.[srcTile.id] ?? regionElevById?.[srcTile.stateId] ?? tileElev) : tileElev;
            const elev = Math.max(tileElev, srcElev) + 0.30;
            const [wx, wy, wz] = planeToWorld(bxPlane, byPlane, elev);
            const proj = camera.projectWorldToScreen(wx, wy, wz, width, height);
            if (!proj.visible || proj.x < -30 || proj.x > width + 30 || proj.y < -30 || proj.y > height + 30) return;

            const ownerId = tacticalTiles?.ownerByTileId?.[tileId] ?? null;
            const attackerColor = factions[c.attackerFactionId]?.color || theme.assaultArrow || '#dc2626';
            const defenderColor = (ownerId && factions[ownerId]?.color) || '#64748b';
            const contenderColors = [];
            if (c.contendersByFactionId && typeof c.contendersByFactionId === 'object') {
                Object.keys(c.contendersByFactionId).forEach((fid) => {
                    if (fid && Number(c.contendersByFactionId[fid]?.progress) > 0.02) {
                        contenderColors.push(factions[fid]?.color || '#38bdf8');
                    }
                });
            }
            if (contenderColors.length === 0) {
                contenderColors.push(attackerColor);
            }
            contenderColors.push(defenderColor);
            const trend = (c.momentum ?? 0) > 0.08 ? 'advancing' : ((c.momentum ?? 0) < -0.08 ? 'pushed_back' : 'stalemate');
            const bKey = `tile:${tileId}`;
            activeBubbleIds.add(bKey);
            let alpha = 1;
            let sx = proj.x;
            let sy = proj.y;
            if (bubbleSmoothingMap) {
                const prev = bubbleSmoothingMap.get(bKey);
                alpha = prev ? Math.min(1, prev.alpha + bubbleFadeStep) : 0.16;
                sx = prev ? prev.sx + (proj.x - prev.sx) * 0.55 : proj.x;
                sy = prev ? prev.sy + (proj.y - prev.sy) * 0.55 : proj.y;
                bubbleSmoothingMap.set(bKey, {
                    alpha,
                    sx,
                    sy,
                    ratio,
                    cohesion: Math.max(0.2, 1 - ratio * 0.72),
                    trend,
                    attackerColor,
                    defenderColor,
                    contenderColors,
                });
            }
            drawFrontlineBattleBubble(ctx, {
                sx,
                sy,
                ratio,
                cohesion: Math.max(0.2, 1 - ratio * 0.72),
                trend,
                attackerColor,
                defenderColor,
                contenderColors,
                elapsedSec,
                alpha,
            });
        });
    }

    if (!pixelSandboxEnabled && (contestedOccEntries.length > 0 || (motionState?.fronts?.size ?? 0) > 0)) {
        const activeAssaultTargets = new Set();
        const missionsById = sandbox?.missions?.byId || {};
        for (const mId in missionsById) {
            if (!Object.hasOwn(missionsById, mId)) continue;
            const m = missionsById[mId];
            if (m && (m.type === 'ASSAULT_TERRITORY' || m.type === 'AMPHIBIOUS_ASSAULT') && (m.status === 'running' || m.status === 'preparing') && m.targetTerritoryId) {
                activeAssaultTargets.add(m.targetTerritoryId);
            }
        }

        contestedOccEntries.forEach(([tid, occ]) => {
            if (tileCombatStateIds.has(tid)) return;
            const reg = regionsById[tid];
            if (!reg) return;

            const front = motionState?.fronts?.get(tid);
            const frontMeta = frontlineField?.activeFrontMetaByTerritoryId?.get(tid);
            const isLiveBattle = Boolean(
                front ? front.hasActiveCombat : (frontMeta ? frontMeta.isActiveCombat : activeAssaultTargets.has(tid)),
            );
            if (!isLiveBattle) return;
        const progressMap = occ.progressByFactionId || {};
        const ownerId = territories?.[tid]?.owner ?? null;
        let bestId = front?.invaderId || frontMeta?.invaderId || null;
        let bestRatio = front ? (front.visualRatio ?? front.ratio) : (frontMeta?.ratio ?? 0);
        if (!bestId) {
            Object.entries(progressMap).forEach(([fid, val]) => {
                if (fid !== ownerId && Number(val) > bestRatio) {
                    bestRatio = Number(val);
                    bestId = fid;
                }
            });
        }
        if (!bestId || bestRatio < 0.03 || bestRatio >= 0.995) return;

        let pt = null;
        const resolvedFrontMeta = (bestId && frontlineField?.activeFrontMetaByTerritoryId?.get(`${tid}|${bestId}`))
            || frontMeta;
        if (resolvedFrontMeta?.anchorPlane) {
            const elev = (regionElevById?.[tid] ?? getTerrainElevation(reg, { isDenseWorld })) + 0.28;
            const [wx, wy, wz] = planeToWorld(resolvedFrontMeta.anchorPlane[0], resolvedFrontMeta.anchorPlane[1], elev);
            const proj = camera.projectWorldToScreen(wx, wy, wz, width, height);
            if (proj.visible) pt = proj;
        }
        if (!pt) {
            pt = projectRegionScreen(reg, 0.24);
        }
        if (!pt || pt.x < -30 || pt.x > width + 30 || pt.y < -30 || pt.y > height + 30) return;

        const cohesion = front ? front.cohesion : (Number.isFinite(occ.cohesion) ? occ.cohesion : 1);
        const trend = front?.trend || occ.frontTrend || 'advancing';
        const attackerColor = factions[bestId]?.color || theme.assaultArrow || '#dc2626';
        const defenderColor = (ownerId && factions[ownerId]?.color) || '#3b6ea5';
        const activeContenders = Object.entries(progressMap)
            .filter(([, val]) => Number(val) >= 0.03)
            .map(([fid]) => (factions[fid]?.color || '#38bdf8'));
        const contenderColors = ownerId && !progressMap[ownerId]
            ? [...activeContenders, defenderColor]
            : (!ownerId && activeContenders.length >= 2 ? [...activeContenders, '#94a3b8'] : activeContenders);

        activeBubbleIds.add(tid);
        let bubbleAlpha = 1;
        if (bubbleSmoothingMap) {
            const prev = bubbleSmoothingMap.get(tid);
            const nextAlpha = prev ? Math.min(1, prev.alpha + bubbleFadeStep) : 0.12;
            const smoothSx = prev ? prev.sx + (pt.x - prev.sx) * 0.52 : pt.x;
            const smoothSy = prev ? prev.sy + (pt.y - prev.sy) * 0.52 : pt.y;
            bubbleSmoothingMap.set(tid, {
                alpha: nextAlpha,
                sx: smoothSx,
                sy: smoothSy,
                ratio: bestRatio,
                cohesion,
                trend,
                attackerColor,
                defenderColor,
                contenderColors,
            });
            bubbleAlpha = nextAlpha;
            pt = { x: smoothSx, y: smoothSy };
        }

            drawFrontlineBattleBubble(ctx, {
                sx: pt.x,
                sy: pt.y,
                ratio: bestRatio,
                cohesion,
                trend,
                attackerColor,
                defenderColor,
                contenderColors,
                elapsedSec,
                alpha: bubbleAlpha,
            });
        });
    }

    if (bubbleSmoothingMap && bubbleSmoothingMap.size > 0) {
        for (const [tid, entry] of bubbleSmoothingMap.entries()) {
            if (activeBubbleIds.has(tid)) continue;
            entry.alpha = Math.max(0, entry.alpha - bubbleFadeStep);
            if (entry.alpha <= 0.02) {
                bubbleSmoothingMap.delete(tid);
            } else {
                drawFrontlineBattleBubble(ctx, {
                    sx: entry.sx,
                    sy: entry.sy,
                    ratio: entry.ratio,
                    cohesion: entry.cohesion,
                    trend: entry.trend,
                    attackerColor: entry.attackerColor,
                    defenderColor: entry.defenderColor,
                    contenderColors: entry.contenderColors,
                    elapsedSec,
                    alpha: entry.alpha,
                });
            }
        }
    }
    }

    // 4. 近期突破 / 全歼 / 溃退 / 导弹命中拦截柔滑脉冲气泡（带渐入 + 飘升渐隐）
    if (!pixelSandboxEnabled && Array.isArray(sandbox?.combatEvents?.recent) && sandbox.combatEvents.recent.length > 0) sandbox.combatEvents.recent.forEach((ev) => {
        if (!ev?.territoryId && !ev?.tileId) return;
        const evTile = ev.tileId && tilesById?.[ev.tileId] ? tilesById[ev.tileId] : null;
        const reg = ev.territoryId ? regionsById[ev.territoryId] : null;
        if (!evTile && !reg) return;
        let pt = null;
        if (evTile) {
            const elev = (tileElevById?.[evTile.id] ?? regionElevById?.[evTile.stateId] ?? 0.65) + 0.55;
            const [wx, wy, wz] = planeToWorld(evTile.planeX, evTile.planeY, elev);
            const proj = camera.projectWorldToScreen(wx, wy, wz, width, height);
            if (proj.visible) pt = proj;
        } else {
            pt = projectRegionScreen(reg, 0.55);
        }
        if (!pt) return;
        const evKey = `${ev.at ?? ev.occurredAtMs ?? ''}:${ev.tileId || ev.territoryId}:${ev.type}`;
        const legacyKey = `${ev.at ?? ev.occurredAtMs ?? ''}:${ev.territoryId}:${ev.type}`;
        const wallTs = Number.isFinite(ev.at)
            ? ev.at
            : (eventWallClockByKey?.get?.(evKey) || eventWallClockByKey?.get?.(legacyKey) || 0);
        const ageMs = Date.now() - wallTs;
        if (ageMs < 0 || ageMs > 3000) return;
        const tLife = ageMs / 3000;
        const fadeIn = Math.min(1, tLife / 0.12);
        const fadeOut = Math.min(1, (1 - tLife) / 0.28);
        const pillAlpha = fadeIn * fadeOut;
        const floatY = Math.pow(tLife, 0.72) * 18;
        const isEn = language === 'en';
        let label = null;
        let accent = '#f59e0b';
        if (ev.type === 'formation_annihilated') {
            label = ev.reason === 'encircled'
                ? (isEn ? 'ENCIRCLED WIPE!' : '合围全歼!')
                : (isEn ? 'UNIT WIPED!' : '部队全歼!');
            accent = '#ef4444';
        } else if (ev.type === 'missile_intercepted') {
            label = isEn ? 'INTERCEPTED!' : '防空拦截!';
            accent = '#38bdf8';
        } else if (ev.type === 'strategic_impact') {
            label = isEn ? 'STRIKE HIT!' : '导弹命中!';
            accent = '#ef4444';
        } else if (ev.type === 'occupation_changed' && ev.collapsed) {
            label = isEn ? 'LINE COLLAPSE!' : '防线崩塌!';
            accent = '#f59e0b';
        } else if (ev.type === 'occupation_changed' && ev.isTileCapture && !ev.stateFlipped) {
            label = isEn ? 'HEX CAPTURED!' : '攻克要地!';
            accent = '#38bdf8';
        } else if (ev.type === 'occupation_changed') {
            label = isEn ? 'SECTOR CAPTURED!' : '全境占领!';
            accent = '#22c55e';
        } else if (ev.type === 'air_superiority_established') {
            label = isEn ? 'AIR CONTROL!' : '制空夺取!';
            accent = '#38bdf8';
        } else if (ev.type === 'air_strike_impact') {
            label = isEn ? 'AIR STRIKE!' : '空袭命中!';
            accent = '#f97316';
        } else if (ev.type === 'air_intercepted') {
            label = isEn ? 'AIR INTERCEPTED!' : '防空截击!';
            accent = '#38bdf8';
        } else if (ev.type === 'naval_engagement') {
            label = isEn ? 'NAVAL CLASH!' : '海上交锋!';
            accent = '#0284c7';
        } else if (ev.type === 'naval_bombardment') {
            label = isEn ? 'SHORE BARRAGE!' : '舰炮轰击!';
            accent = '#f59e0b';
        } else if (ev.type === 'naval_blockade_active') {
            label = isEn ? 'SEA BLOCKADE!' : '海上封锁!';
            accent = '#6366f1';
        } else if (ev.type === 'amphibious_landing') {
            label = isEn ? 'AMPHIBIOUS LANDING!' : '两栖登陆!';
            accent = '#ec4899';
        } else if (ev.type === 'airborne_drop') {
            label = isEn ? 'AIRBORNE DROP!' : '敌后空降!';
            accent = '#f59e0b';
        } else if (ev.type === 'province_founded') {
            label = isEn ? 'PROVINCE FOUNDED!' : '新行省落成!';
            accent = '#d4a94f';
        } else if (ev.type === 'rail_constructed') {
            label = isEn ? 'RAIL COMPLETE!' : '铁路竣工通车!';
            accent = '#34d399';
        } else if (ev.type === 'infrastructure_bombed') {
            label = isEn ? 'INFRA DAMAGED!' : '设施遭轰炸摧毁!';
            accent = '#ef4444';
        } else if (ev.type === 'BREAKTHROUGH' || ev.type === 'COLLAPSE' || ev.type === 'DEFENDED') {
            label = ev.type === 'BREAKTHROUGH'
                ? (isEn ? 'BREAKTHROUGH!' : '突破崩塌!')
                : (ev.type === 'COLLAPSE'
                    ? (isEn ? 'FRONT SHATTERED!' : '阵线瓦解!')
                    : (isEn ? 'ASSAULT REPELLED!' : '阵地击退!'));
            accent = ev.type === 'DEFENDED' ? '#16a34a' : '#f59e0b';
        }
        if (!label) return;
        drawFloatingPill(ctx, width, pt.x, pt.y - 26 - floatY, label, accent, theme, pillAlpha);
    });

    // 5. 悬停目标的 AP / 战术指令预览胶囊（优先支持路线 A 微地块真实六角路径中点锚定）
    if (
        hoveredTargetPreview?.activeTarget
        && hoveredTargetPreview.fromTileId
        && hoveredTargetPreview.toTileId
        && tilesById?.[hoveredTargetPreview.fromTileId]
        && tilesById?.[hoveredTargetPreview.toTileId]
    ) {
        const srcTile = tilesById[hoveredTargetPreview.fromTileId];
        const dstTile = tilesById[hoveredTargetPreview.toTileId];
        const isHostile = Boolean(hoveredTargetPreview.activeTarget.isHostile);
        const routeTileIds = Array.isArray(hoveredTargetPreview.activeTarget.routeTileIds)
            ? hoveredTargetPreview.activeTarget.routeTileIds.filter((tid) => Boolean(tilesById[tid]))
            : null;
        let midX;
        let midY;
        let yMid;
        if (routeTileIds && routeTileIds.length >= 2) {
            const midIdx = Math.floor((routeTileIds.length - 1) * 0.5);
            const segA = tilesById[routeTileIds[midIdx]];
            const segB = tilesById[routeTileIds[Math.min(routeTileIds.length - 1, midIdx + 1)]];
            const localT = routeTileIds.length % 2 === 1 ? 0 : 0.5;
            midX = segA.planeX + (segB.planeX - segA.planeX) * localT;
            midY = segA.planeY + (segB.planeY - segA.planeY) * localT;
            const eA = tileElevById?.[segA.id] ?? 0.65;
            const eB = tileElevById?.[segB.id] ?? 0.65;
            yMid = eA + (eB - eA) * localT + 0.55;
        } else {
            midX = (srcTile.planeX + dstTile.planeX) * 0.5;
            midY = (srcTile.planeY + dstTile.planeY) * 0.5;
            yMid = ((tileElevById?.[srcTile.id] ?? 0.65) + (tileElevById?.[dstTile.id] ?? 0.65)) * 0.5 + 0.55;
        }
        const [wx, wy, wz] = planeToWorld(midX, midY, yMid);
        const pt = camera.projectWorldToScreen(wx, wy, wz, width, height);
        if (pt.visible) {
            const breathe = Math.sin(elapsedSec * 4.5) * 1.5;
            drawFloatingPill(
                ctx,
                width,
                pt.x,
                pt.y - 8 - breathe,
                hoveredTargetPreview.activeTarget.label,
                isHostile ? theme.assaultArrow : theme.moveArrow,
                theme,
            );
        }
    } else if (hoveredTargetPreview?.activeTarget && hoveredTargetPreview.fromTerritoryId && hoveredTargetPreview.toTerritoryId) {
        const src = regionsById[hoveredTargetPreview.fromTerritoryId];
        const dst = regionsById[hoveredTargetPreview.toTerritoryId];
        if (src && dst) {
            const isHostile = hoveredTargetPreview.activeTarget.isHostile;
            const routeIds = Array.isArray(hoveredTargetPreview.activeTarget.routeTerritoryIds)
                ? hoveredTargetPreview.activeTarget.routeTerritoryIds.filter((tid) => Boolean(regionsById[tid]))
                : null;
            let mid;
            let yMid;
            if (!isHostile && routeIds && routeIds.length >= 2) {
                const midIdx = Math.floor((routeIds.length - 1) * 0.5);
                const segA = regionsById[routeIds[midIdx]];
                const segB = regionsById[routeIds[Math.min(routeIds.length - 1, midIdx + 1)]];
                const localT = routeIds.length % 2 === 1 ? 0 : 0.5;
                mid = [
                    segA.planeX + (segB.planeX - segA.planeX) * localT,
                    segA.planeY + (segB.planeY - segA.planeY) * localT,
                ];
                const yA = regionElevById[segA.id] ?? 0.65;
                const yB = regionElevById[segB.id] ?? 0.65;
                yMid = yA + (yB - yA) * localT + 0.65;
            } else {
                const ctrl = computeQuadraticControlPoint(src.planeX, src.planeY, dst.planeX, dst.planeY, 0.14);
                mid = sampleQuadraticBezier([src.planeX, src.planeY], ctrl, [dst.planeX, dst.planeY], 0.54);
                const y0 = regionElevById[src.id] ?? 0.65;
                const y1 = regionElevById[dst.id] ?? 0.65;
                yMid = (y0 + y1) * 0.5 + 0.35 + (isHostile ? 3.8 : 1.1);
            }
            const [wx, wy, wz] = planeToWorld(mid[0], mid[1], yMid);
            const pt = camera.projectWorldToScreen(wx, wy, wz, width, height);
            if (pt.visible) {
                const breathe = Math.sin(elapsedSec * 4.5) * 1.5;
                drawFloatingPill(
                    ctx,
                    width,
                    pt.x,
                    pt.y - 8 - breathe,
                    hoveredTargetPreview.activeTarget.label,
                    isHostile ? theme.assaultArrow : theme.moveArrow,
                    theme,
                );
            }
        }
    }

    // 5b. 路线 A 微地块工程建造 / 铁路铺设与抢修 / 工兵开拓建省落点预览
    if (tacticalTiles && armedBuildSiteKind && hoveredTileId && tilesById?.[hoveredTileId]) {
        const hTile = tilesById[hoveredTileId];
        const ownerId = tacticalTiles.ownerByTileId?.[hoveredTileId] ?? null;
        const isEn = language === 'en';
        const elev = (tileElevById?.[hoveredTileId] ?? regionElevById?.[hTile.stateId] ?? 0.65) + 0.16;
        const [wx, wy, wz] = planeToWorld(hTile.planeX, hTile.planeY, elev);
        const pt = camera.projectWorldToScreen(wx, wy, wz, width, height);
        if (pt.visible) {
            let canPlace = false;
            let accent = '#ef4444';
            let label = '';

            if (isImpassableObstacleTile(hTile)) {
                canPlace = false;
                accent = '#ef4444';
                label = isEn ? 'Mountain Obstacle · Impassable / Unbuildable' : '山脉障碍 · 不可通行/建筑/占领';
            } else if (armedBuildSiteKind === 'found_province') {
                const foundCtx = { campaignMap, tacticalTiles, territories, factions, totalWarSandbox: sandbox };
                const check = canFoundProvinceAtTile(foundCtx, humanFactionId, hoveredTileId);
                const quote = getProvinceFoundingQuote(foundCtx, humanFactionId, hoveredTileId, check.originTileId || null);
                canPlace = Boolean(check.ok && quote.affordable);
                accent = canPlace ? '#d4a94f' : '#ef4444';
                const popK = Math.round(quote.populationCost / 1000);
                const secStr = (quote.buildDurationMs / 1000).toFixed(1);
                label = canPlace
                    ? (isEn
                        ? `Found ($${quote.moneyCost}+${quote.materialsCost}m+${quote.foodCost}f+${quote.fuelCost}o+${popK}k · ${secStr}s)`
                        : `派工兵开拓 ($${quote.moneyCost}·${quote.materialsCost}材·${quote.foodCost}粮·${quote.fuelCost}油·${popK}k人 · ${secStr}s)`)
                    : (!check.ok
                        ? (check.error || check.reason || (isEn ? 'Cannot found here' : '此处无法建省'))
                        : (quote.shortfallReason || (isEn ? 'Insufficient resources' : '开拓资源不足')));
            } else if (armedBuildSiteKind === 'railway') {
                const railEntry = tacticalTiles.railByTileId?.[hoveredTileId];
                if (!humanFactionId || ownerId !== humanFactionId) {
                    canPlace = false;
                    accent = '#ef4444';
                    label = isEn ? 'Must be own tile' : '需选己方微地块';
                } else if (isRailEntryUnderConstruction(railEntry)) {
                    canPlace = false;
                    accent = '#d4a94f';
                    const pct = Math.round((Number(railEntry.buildProgress) || 0) * 100);
                    label = isEn ? `Rail building ${pct}%` : `铁路施工中 ${pct}%`;
                } else if (isRailEntryBuilt(railEntry) && !isRailEntryIntact(railEntry)) {
                    const q = resolveRailConstructionQuote(hTile, { isRepair: true });
                    canPlace = true;
                    accent = '#f59e0b';
                    label = isEn
                        ? `Repair Rail ($${q.moneyCost}+${q.supplyCost} mat · ${(q.durationMs / 1000).toFixed(1)}s)`
                        : `抢修损毁铁轨 ($${q.moneyCost}+${q.supplyCost}物 · ${(q.durationMs / 1000).toFixed(1)}s)`;
                } else if (isRailEntryIntact(railEntry)) {
                    canPlace = false;
                    accent = '#52a8c8';
                    label = isEn ? 'Rail already intact' : '已有完好铁路';
                } else {
                    const q = resolveRailConstructionQuote(hTile, { isRepair: false });
                    canPlace = true;
                    accent = '#d4a94f';
                    label = isEn
                        ? `Lay Rail ($${q.moneyCost}+${q.supplyCost} mat · ${(q.durationMs / 1000).toFixed(1)}s)`
                        : `铺设铁路 ($${q.moneyCost}+${q.supplyCost}物 · ${(q.durationMs / 1000).toFixed(1)}s)`;
                }
            } else {
                const profile = TACTICAL_DEFENSE_CATALOG[armedBuildSiteKind];
                const slotUsage = getTileBuildingSlotUsage(tacticalTiles, hTile.id, hTile);
                const kindLabel = isEn ? (profile?.en || armedBuildSiteKind) : (profile?.zh || armedBuildSiteKind);
                if (!humanFactionId || ownerId !== humanFactionId) {
                    canPlace = false;
                    accent = '#ef4444';
                    label = isEn ? 'Must be own tile' : '需选己方微地块';
                } else if (profile?.requireCoast && !hTile.isCoast) {
                    canPlace = false;
                    accent = '#ef4444';
                    label = isEn ? 'Requires coastal tile' : '需选择沿海微地块';
                } else if (profile?.usesSlot && slotUsage.used >= slotUsage.max) {
                    canPlace = false;
                    accent = '#ef4444';
                    label = isEn ? `Tile full (${slotUsage.used}/${slotUsage.max})` : `该微地块槽位已满 (${slotUsage.used}/${slotUsage.max})，请选相邻微地块`;
                } else {
                    canPlace = true;
                    const syn = resolveBuildingTileSynergy(hTile, armedBuildSiteKind);
                    accent = syn ? '#d4a94f' : '#2ec486';
                    const synSuffix = syn ? ` · ★${isEn ? syn.en : syn.zh}` : '';
                    label = profile?.usesSlot
                        ? (isEn ? `Build ${kindLabel} $${profile.costMoney} (${slotUsage.used}/${slotUsage.max})${synSuffix}` : `建造${kindLabel} $${profile.costMoney} (槽位 ${slotUsage.used}/${slotUsage.max})${synSuffix}`)
                        : (isEn ? `Build ${kindLabel} $${profile?.costMoney || 0}${synSuffix}` : `建造${kindLabel} $${profile?.costMoney || 0}${synSuffix}`);
                }
            }

            const pulse = 0.5 + 0.5 * Math.sin(elapsedSec * 4.2);
            const br = 12 + pulse * 2.2;
            const ba = 5;
            const cs = [[-1, -1], [1, -1], [1, 1], [-1, 1]];
            ctx.save();
            ctx.strokeStyle = accent;
            ctx.lineWidth = 2.0;
            ctx.beginPath();
            for (let k = 0; k < 4; k += 1) {
                const sx = cs[k][0];
                const sy = cs[k][1];
                ctx.moveTo(pt.x + sx * br - sx * ba, pt.y + sy * br);
                ctx.lineTo(pt.x + sx * br, pt.y + sy * br);
                ctx.lineTo(pt.x + sx * br, pt.y + sy * br - sy * ba);
            }
            ctx.stroke();
            ctx.restore();
            drawFloatingPill(ctx, width, pt.x, pt.y - 24, label, accent, theme);
        }
    } else if (tacticalTiles && hoveredTileId && tilesById?.[hoveredTileId] && isImpassableObstacleTile(tilesById[hoveredTileId]) && (selectedFormationId || selectedFormationIds.length > 0)) {
        const hTile = tilesById[hoveredTileId];
        const isEn = language === 'en';
        const elev = (tileElevById?.[hoveredTileId] ?? regionElevById?.[hTile.stateId] ?? 1.45) + 0.42;
        const [wx, wy, wz] = planeToWorld(hTile.planeX, hTile.planeY, elev);
        const pt = camera.projectWorldToScreen(wx, wy, wz, width, height);
        if (pt.visible) {
            drawFloatingPill(
                ctx,
                width,
                pt.x,
                pt.y - 18,
                isEn ? 'Mountain Obstacle · Land Detour Required' : '山脉障碍 · 不可占领/陆军需绕行',
                '#ef4444',
                theme,
            );
        }
    } else if (
        sovereigntyField
        && hoveredPlanePos
        && ((armedBuildSiteKind && humanFactionId) || selectedFormationId || selectedFormationIds.length > 0)
    ) {
        drawSpatialCoordinatePreviews(ctx, {
            width,
            height,
            camera,
            campaignMap,
            sovereigntyField,
            regionElevById,
            factions,
            territories,
            sandbox,
            diplomaticTies,
            coalitionTarget,
            selectedFormationIds: selectedFormationIds.length > 0
                ? selectedFormationIds
                : (selectedFormationId ? [selectedFormationId] : []),
            hoveredPlanePos,
            armedBuildSiteKind,
            humanFactionId,
            theme,
            language,
            elapsedSec,
        });
    }

    // 6. 地图锚定 AI 战略心理 / 外交宣言悬浮气泡（动态像素沙盒下彻底取消地图漂浮大气泡，保持视野清爽！）
    if (showAiBubbles !== false && !pixelSandboxEnabled) {
        drawMapBroadcastBubbles(ctx, {
            width,
            height,
            campaignMap,
            broadcastBubbles,
            obstacleRects: hitBoxes,
            projectRegionScreen,
            theme,
            language,
            elapsedSec,
            outBubbleHitBoxes,
        });
    }

    // A stationary, board-space veil occupies the overlay above map art, below selection UI.
    if (smokeMarks.length) drawMapSmokeScreens(ctx, { smokeMarks, campaignMap, regionElevById,
        camera, width, height, sampleSurfaceElev });

    // 7. Shift+拖拽 框选编队选框
    if (marqueeBox && Number.isFinite(marqueeBox.x0) && Number.isFinite(marqueeBox.x1)) {
        const mx = Math.min(marqueeBox.x0, marqueeBox.x1);
        const my = Math.min(marqueeBox.y0, marqueeBox.y1);
        const mw = Math.abs(marqueeBox.x1 - marqueeBox.x0);
        const mh = Math.abs(marqueeBox.y1 - marqueeBox.y0);
        if (mw > 4 || mh > 4) {
            ctx.save();
            ctx.fillStyle = 'rgba(245, 158, 11, 0.14)';
            ctx.strokeStyle = 'rgba(251, 191, 36, 0.92)';
            ctx.lineWidth = 1.5;
            ctx.fillRect(mx, my, mw, mh);
            ctx.strokeRect(mx, my, mw, mh);
            ctx.restore();
        }
    }

    if (overlayCache) {
        overlayCache.lastHitBoxes = hitBoxes;
    }
    return hitBoxes;
}
