import { getTerrainElevation, planeToWorld } from '../webglSandtableLayout.js';
import { findLandHexPath } from '@silicon-hegemony/core/game/campaignMap/hexPathing.js';
import { findFriendlyLandPath } from '@silicon-hegemony/core/game/mapUtils.js';
import { INDICATOR_MODES } from '../webglIndicatorModes.js';
import {
    build3dBeveledArrowGeometry,
    buildGroundedPathfindingArrowGeometry,
    buildRouteWaypointNodes,
    buildTargetReticle,
    createArrowMaterial,
    sampleArrowCurveWorld,
} from '../webglIndicatorGeometry.js';
import * as THREE from 'three';
import { pickPreferredSeaRouteBend } from '@silicon-hegemony/core/game/missions/airNavalMission.js';

export function mapTileIdsToWaypoints(tileIds, tilesById, tileElevById, regionElevById) {
    return (Array.isArray(tileIds) ? tileIds : [])
        .map((tid) => {
            const tile = tilesById?.[tid];
            if (!tile || !Number.isFinite(tile.planeX) || !Number.isFinite(tile.planeY)) return null;
            return {
                id: tid,
                planeX: tile.planeX,
                planeY: tile.planeY,
                elev: tileElevById?.[tid] ?? regionElevById?.[tile.stateId] ?? getTerrainElevation(tile),
            };
        })
        .filter(Boolean);
}

/**
 * 为六角格地图上的陆路行动/补给/突击解析严格的六边形步进路径 (tileIds)：
 * 优先使用任务自带的 `explicitTileIds`，否则沿 `tileAdjacencyById` 搜索真实陆地六角格路径（绝不跨海切直弦）。
 */
export function resolveHexGroundRouteTileIds({
    explicitTileIds = null,
    originTileId = null,
    targetTileId = null,
    srcRegionId = null,
    dstRegionId = null,
    factionId = null,
    campaignMap = null,
    tacticalTiles = null,
    allowHostileTarget = false,
}) {
    const tilesById = campaignMap?.tilesById;
    const tileAdj = campaignMap?.tileAdjacencyById;
    if (!tilesById || !tileAdj || Object.keys(tilesById).length === 0) return null;

    if (Array.isArray(explicitTileIds) && explicitTileIds.length >= 2) {
        const clean = explicitTileIds.filter((tid) => Boolean(tilesById[tid]));
        if (clean.length >= 2) {
            // 校验相邻步进，若首尾跨多格未展开则自动补全中间六角格
            let contiguous = true;
            for (let i = 0; i < clean.length - 1; i += 1) {
                if (!(tileAdj[clean[i]] || []).includes(clean[i + 1])) {
                    contiguous = false;
                    break;
                }
            }
            if (contiguous) return clean;
            const repaired = findLandHexPath(campaignMap, clean[0], clean[clean.length - 1], {
                preferRail: true,
                allowTargetTile: true,
                maxSteps: 64,
            });
            if (repaired && repaired.length >= 2) return repaired;
            return clean;
        }
    }

    const srcReg = srcRegionId ? campaignMap.regionsById?.[srcRegionId] : null;
    const dstReg = dstRegionId ? campaignMap.regionsById?.[dstRegionId] : null;
    const startTid = (originTileId && tilesById[originTileId])
        ? originTileId
        : (srcReg?.hubTileId || srcReg?.tileIds?.[0] || null);
    let endTid = (targetTileId && tilesById[targetTileId])
        ? targetTileId
        : (dstReg?.hubTileId || dstReg?.tileIds?.[0] || null);

    // 若是跨省陆地突击，优先选取目标省与己方六角格紧邻的前线微地块作为箭头落点
    if (allowHostileTarget && !targetTileId && startTid && dstReg?.tileIds?.length > 0 && srcReg?.tileIds?.length > 0) {
        const srcSet = new Set(srcReg.tileIds);
        const ownerMap = tacticalTiles?.ownerByTileId || null;
        let bestPair = null;
        let bestDist = Infinity;
        for (let i = 0; i < dstReg.tileIds.length; i += 1) {
            const dTid = dstReg.tileIds[i];
            if (factionId && ownerMap && ownerMap[dTid] === factionId) continue;
            const nbs = tileAdj[dTid] || [];
            for (let k = 0; k < nbs.length; k += 1) {
                const sTid = nbs[k];
                if (!srcSet.has(sTid)) continue;
                const d = Math.hypot((tilesById[dTid]?.planeX || 0) - (tilesById[startTid]?.planeX || 0), (tilesById[dTid]?.planeY || 0) - (tilesById[startTid]?.planeY || 0));
                if (d < bestDist) {
                    bestDist = d;
                    bestPair = [sTid, dTid];
                }
            }
        }
        if (bestPair) {
            endTid = bestPair[1];
            if (bestPair[0] !== startTid) {
                const approach = findLandHexPath(campaignMap, startTid, bestPair[0], { preferRail: true, maxSteps: 36 });
                if (approach && approach.length >= 1) {
                    return [...approach, bestPair[1]];
                }
            }
            return bestPair;
        }
    }

    if (!startTid || !endTid || startTid === endTid) return null;

    const ownerByTileId = tacticalTiles?.ownerByTileId || null;
    if (factionId && ownerByTileId) {
        const friendlyPath = findLandHexPath(campaignMap, startTid, endTid, {
            allowedPredicate: (tid) => tid === startTid || ownerByTileId[tid] === factionId,
            allowTargetTile: allowHostileTarget,
            preferRail: true,
            maxSteps: 64,
        });
        if (friendlyPath && friendlyPath.length >= 2) return friendlyPath;
        if (!allowHostileTarget) {
            const friendlyOrNeutralPath = findLandHexPath(campaignMap, startTid, endTid, {
                allowedPredicate: (tid) => tid === startTid || !ownerByTileId[tid] || ownerByTileId[tid] === factionId,
                allowTargetTile: true,
                preferRail: true,
                maxSteps: 64,
            });
            if (friendlyOrNeutralPath && friendlyOrNeutralPath.length >= 2) return friendlyOrNeutralPath;
        }
    }

    return findLandHexPath(campaignMap, startTid, endTid, {
        preferRail: true,
        allowTargetTile: true,
        maxSteps: 64,
    });
}

export function resolveFriendlyGroundRouteIds(explicitRouteIds, srcId, dstId, factionId, campaignMap, territories) {
    const regionsById = campaignMap?.regionsById || {};
    if (Array.isArray(explicitRouteIds) && explicitRouteIds.length >= 2) {
        const filtered = explicitRouteIds.filter((tid) => Boolean(regionsById[tid]));
        if (filtered.length >= 2) {
            return filtered;
        }
    }
    if (factionId && territories && Object.keys(territories).length > 0 && campaignMap?.adjacencyById) {
        const computed = findFriendlyLandPath(
            srcId,
            dstId,
            factionId,
            territories,
            campaignMap.adjacencyById,
            { allowStrandedStart: true, campaignMap },
        );
        if (computed && computed.length >= 2) {
            const filtered = computed.filter((tid) => Boolean(regionsById[tid]));
            if (filtered.length >= 2) {
                return filtered;
            }
        }
    }
    return [srcId, dstId];
}

export function mapRouteIdsToWaypoints(routeIds, regionsById, regionElevById) {
    return routeIds
        .map((tid) => {
            const reg = regionsById[tid];
            if (!reg) return null;
            return {
                id: tid,
                planeX: reg.planeX,
                planeY: reg.planeY,
                elev: regionElevById[tid] ?? getTerrainElevation(reg),
            };
        })
        .filter(Boolean);
}

export function drawActiveOrderIndicators({
    items,
    regionsById,
    tileElevById,
    regionElevById,
    factions,
    runtime,
    elapsedSec,
    tilesById,
    campaignMap,
    tacticalTiles,
    theme,
    borderColorHex,
    sandbox,
    territories,
}) {
    // 3. 统一渲染按 mission / operation 类型分化样式与动态 3D 实体的指示器
    items.forEach((item) => {
        const isPointOrder = Array.isArray(item.originPlane) && Array.isArray(item.targetPlane);
        const src = regionsById[item.srcId] || null;
        const dst = regionsById[item.dstId] || null;
        if (!isPointOrder && (!src || !dst || src.id === dst.id)) return;

        const srcPlane = isPointOrder ? item.originPlane : [src.planeX, src.planeY];
        const dstPlane = isPointOrder ? item.targetPlane : [dst.planeX, dst.planeY];
        const y0 = (item.originTileId ? tileElevById[item.originTileId] : null) ?? (src ? regionElevById[src.id] : null) ?? 0.65;
        const y1 = (item.targetTileId ? tileElevById[item.targetTileId] : null) ?? (dst ? regionElevById[dst.id] : null) ?? 0.65;
        const isTileOrder = Boolean(item.originTileId || item.targetTileId);
        const laneSign = String(item.originTileId || item.srcId) < String(item.targetTileId || item.dstId) ? 1 : -1;
        const factionColor = factions[item.factionId]?.color;
        const [dx, , dz] = planeToWorld(dstPlane[0], dstPlane[1], y1);

        const itemKey = `${item.sourceKind}:${item.id}`;
        const bornAtSec = runtime.itemBornAtSec.get(itemKey) ?? elapsedSec;
        let actorKind = null;
        let resolvedRouteIds = null;
        let isGroundedPath = false;
        const hasHexTiles = Boolean(tilesById && Object.keys(tilesById).length > 0 && campaignMap?.tileAdjacencyById);
        if (isPointOrder && item.mode === INDICATOR_MODES.MOVE) {
            const hexTileIds = hasHexTiles
                ? resolveHexGroundRouteTileIds({
                    explicitTileIds: item.routeTileIds,
                    originTileId: item.originTileId,
                    targetTileId: item.targetTileId,
                    srcRegionId: item.srcId,
                    dstRegionId: item.dstId,
                    factionId: item.factionId,
                    campaignMap,
                    tacticalTiles,
                    allowHostileTarget: false,
                })
                : null;
            if (hexTileIds && hexTileIds.length >= 2) {
                const moveWps = mapTileIdsToWaypoints(hexTileIds, tilesById, tileElevById, regionElevById);
                const moveCol = factionColor || theme.moveArrow;
                const { arrowGeo, routeLengthWorld, headStartU, waypointWorldPts } = buildGroundedPathfindingArrowGeometry(moveWps, {
                    shaftHalfW: 0.15,
                    headHalfW: 0.46,
                    headLenWorld: 1.16,
                    trimStartWorld: 0.45,
                    trimEndWorld: 0.42,
                    groundOffset: 0.088,
                });
                const mat = createArrowMaterial(moveCol, '#e0f2fe', borderColorHex, 0.85, 0.86, INDICATOR_MODES.MOVE, {
                    routeLength: routeLengthWorld,
                    headStart: headStartU,
                });
                const arrowMesh = new THREE.Mesh(arrowGeo, mat);
                arrowMesh.renderOrder = 16;
                runtime.group.add(arrowMesh);
                const wpNodes = buildRouteWaypointNodes(waypointWorldPts, moveCol, borderColorHex);
                if (wpNodes) runtime.group.add(wpNodes);
                runtime.animatedMaterials.push({ mat, missionId: item.missionId, bornAtSec });
                runtime.lastDebugArrows.push({
                    id: item.id, sourceKind: item.sourceKind, type: item.type, mode: item.mode,
                    actorKind: null, factionId: item.factionId, srcId: item.srcId, dstId: item.dstId,
                    routeIds: hexTileIds, isGroundedPath: true, srcPlane, dstPlane,
                });
                return;
            }
            const { arrowGeo } = build3dBeveledArrowGeometry(srcPlane, dstPlane, y0, y1, {
                bend: laneSign * 0.04,
                arcLift: 0.14,
                tailHalfW: isTileOrder ? 0.11 : 0.14,
                neckHalfW: isTileOrder ? 0.17 : 0.22,
                headHalfW: isTileOrder ? 0.44 : 0.56,
                headSplit: 0.78,
                trimStartWorld: isTileOrder ? 0.35 : 0.6,
                trimEndWorld: isTileOrder ? 0.35 : 0.5,
                shape: 'standard',
            });
            const mat = createArrowMaterial(factionColor || theme.moveArrow, '#e0f2fe', borderColorHex, 0.85, 0.82, INDICATOR_MODES.MOVE);
            const arrowMesh = new THREE.Mesh(arrowGeo, mat);
            arrowMesh.renderOrder = 16;
            runtime.group.add(arrowMesh);
            runtime.animatedMaterials.push({ mat, missionId: item.missionId, bornAtSec });
            runtime.lastDebugArrows.push({
                id: item.id, sourceKind: item.sourceKind, type: item.type, mode: item.mode,
                actorKind: null, factionId: item.factionId, srcId: item.srcId, dstId: item.dstId,
                routeIds: null, isGroundedPath: true, srcPlane, dstPlane,
            });
            return;
        }
        if (item.mode === INDICATOR_MODES.ASSAULT) {
            const hexAssaultTiles = hasHexTiles
                ? resolveHexGroundRouteTileIds({
                    explicitTileIds: item.routeTileIds,
                    originTileId: item.originTileId,
                    targetTileId: item.targetTileId,
                    srcRegionId: item.srcId,
                    dstRegionId: item.dstId,
                    factionId: item.factionId,
                    campaignMap,
                    tacticalTiles,
                    allowHostileTarget: true,
                })
                : null;
            if (hexAssaultTiles && hexAssaultTiles.length >= 2) {
                isGroundedPath = true;
                resolvedRouteIds = hexAssaultTiles;
                const assaultWps = mapTileIdsToWaypoints(hexAssaultTiles, tilesById, tileElevById, regionElevById);
                const assaultCol = factionColor || theme.assaultArrow;
                const { arrowGeo, routeLengthWorld, headStartU, waypointWorldPts } = buildGroundedPathfindingArrowGeometry(assaultWps, {
                    shaftHalfW: isTileOrder ? 0.20 : 0.23,
                    headHalfW: isTileOrder ? 0.58 : 0.68,
                    headLenWorld: isTileOrder ? 1.28 : 1.48,
                    trimStartWorld: isTileOrder ? 0.45 : 0.65,
                    trimEndWorld: isTileOrder ? 0.42 : 0.58,
                    groundOffset: 0.095,
                });
                const mat = createArrowMaterial(
                    assaultCol,
                    theme.assaultHighlight || '#fef08a',
                    borderColorHex,
                    0.88,
                    0.82,
                    INDICATOR_MODES.ASSAULT,
                    { routeLength: routeLengthWorld, headStart: headStartU },
                );
                const arrowMesh = new THREE.Mesh(arrowGeo, mat);
                arrowMesh.renderOrder = 17;
                runtime.group.add(arrowMesh);
                const wpNodes = buildRouteWaypointNodes(waypointWorldPts, assaultCol, borderColorHex);
                if (wpNodes) runtime.group.add(wpNodes);
                runtime.animatedMaterials.push({ mat, missionId: item.missionId, bornAtSec });
            } else {
                const { arrowGeo, shadowGeo } = build3dBeveledArrowGeometry(srcPlane, dstPlane, y0, y1, {
                    bend: laneSign * (isTileOrder ? 0.06 : 0.11),
                    arcLift: isTileOrder ? 0.16 : 0.22,
                    tailHalfW: isTileOrder ? 0.13 : 0.18,
                    neckHalfW: isTileOrder ? 0.23 : 0.34,
                    headHalfW: isTileOrder ? 0.62 : 0.96,
                    headSplit: 0.70,
                    trimStartWorld: isTileOrder ? 0.42 : 2.2,
                    trimEndWorld: isTileOrder ? 0.42 : 2.5,
                    shape: 'spearhead',
                });
                const mat = createArrowMaterial(
                    factionColor || theme.assaultArrow,
                    theme.assaultHighlight || '#fef08a',
                    borderColorHex,
                    0.85,
                    0.70,
                    INDICATOR_MODES.ASSAULT,
                );
                const arrowMesh = new THREE.Mesh(arrowGeo, mat);
                arrowMesh.renderOrder = 3;
                const shadowMesh = new THREE.Mesh(shadowGeo, new THREE.MeshBasicMaterial({
                    color: 0x000000,
                    transparent: true,
                    opacity: 0.08,
                    depthWrite: false,
                }));
                shadowMesh.renderOrder = 1;
                runtime.group.add(shadowMesh, arrowMesh);
                runtime.animatedMaterials.push({ mat, missionId: item.missionId, bornAtSec });
            }
        } else if (item.mode === INDICATOR_MODES.STRIKE) {
            actorKind = 'missile';
            const { arrowGeo, curve } = build3dBeveledArrowGeometry(srcPlane, dstPlane, y0, y1, {
                bend: laneSign * 0.05,
                arcLift: 13.5,
                tailHalfW: 0.12,
                neckHalfW: 0.19,
                headHalfW: 0.60,
                headSplit: 0.82,
                trimStartWorld: 1.1,
                trimEndWorld: 1.2,
                shape: 'standard',
            });
            const mat = createArrowMaterial(theme.strikeArrow, '#fef08a', '#991b1b', 0.85, 0.88, INDICATOR_MODES.STRIKE);
            const arrowMesh = new THREE.Mesh(arrowGeo, mat);
            arrowMesh.renderOrder = 20;
            runtime.group.add(arrowMesh);
            runtime.animatedMaterials.push({ mat, missionId: item.missionId, bornAtSec });

            runtime._spawnCurveActor({
                kindLabel: 'missile',
                curve,
                colorHex: '#fef08a',
                speed: 0.65,
                phase: 0.18,
                size: 0.30,
                shape: 'cone',
                orientAlongCurve: true,
                liftBias: 0.16,
            });
            runtime._spawnCurveActor({
                kindLabel: 'missile_exhaust',
                curve,
                colorHex: '#fb923c',
                speed: 0.65,
                phase: 0.13,
                size: 0.19,
                shape: 'octa',
                orientAlongCurve: false,
                liftBias: 0.14,
            });

            // 探测并绘制防空阵地雷达锁定扇区与高空拦截锁定射线
            const adjDst = new Set([dst.id, ...(campaignMap.adjacencyById?.[dst.id] || [])]);
            const samEntities = Object.values(sandbox?.entities?.byId || {})
                .filter((ent) => (
                    ent
                    && ent.state !== 'dead'
                    && (ent.type === 'air_defense_site' || ent.type === 'missile_silo')
                    && ent.factionId
                    && ent.factionId !== item.factionId
                    && adjDst.has(ent.territoryId)
                ))
                .slice(0, 2);
            const pIntercept = sampleArrowCurveWorld(curve, 0.72);
            samEntities.forEach((samEnt, sIdx) => {
                const samReg = regionsById[samEnt.territoryId];
                if (!samReg) return;
                const ySam = regionElevById[samReg.id] ?? getTerrainElevation(samReg);
                const [sxW, , szW] = planeToWorld(samReg.planeX, samReg.planeY, ySam);
                runtime._spawnTargetScanner({
                    wx: sxW,
                    wy: ySam,
                    wz: szW,
                    colorHex: '#38d9f5',
                    speed: 2.2,
                    hexRing: true,
                });
                const beamPts = [];
                for (let bIdx = 0; bIdx <= 8; bIdx += 1) {
                    const bt = bIdx / 8;
                    const bow = Math.sin(bt * Math.PI) * 0.45;
                    beamPts.push(new THREE.Vector3(
                        sxW + (pIntercept.wx - sxW) * bt,
                        (ySam + 0.32) + (pIntercept.yArc - (ySam + 0.32)) * bt + bow,
                        szW + (pIntercept.wz - szW) * bt,
                    ));
                }
                const beamGeo = new THREE.BufferGeometry().setFromPoints(beamPts);
                const beamMat = new THREE.LineDashedMaterial({
                    color: 0x38d9f5,
                    dashSize: 0.45,
                    gapSize: 0.32,
                    transparent: true,
                    opacity: 0.52,
                    depthWrite: false,
                });
                const beamLine = new THREE.Line(beamGeo, beamMat);
                beamLine.computeLineDistances();
                beamLine.renderOrder = 21;
                runtime.group.add(beamLine);
                runtime.animatedActors.push({
                    kind: 'pulseLine',
                    mesh: beamLine,
                    baseOpacity: 0.52,
                    speed: 4.2,
                    phase: sIdx * 1.4,
                });
            });

            const ret = buildTargetReticle(dx, y1, dz, theme.strikeArrow, true);
            runtime.animatedReticles.push(ret);
            runtime.group.add(ret);
        } else if (item.mode === INDICATOR_MODES.RECON) {
            actorKind = 'radar';
            const { arrowGeo, curve } = build3dBeveledArrowGeometry(srcPlane, dstPlane, y0, y1, {
                bend: laneSign * 0.15,
                arcLift: 1.65,
                tailHalfW: 0.10,
                neckHalfW: 0.14,
                headHalfW: 0.44,
                headSplit: 0.80,
                trimStartWorld: 1.9,
                trimEndWorld: 2.1,
                shape: 'standard',
            });
            const mat = createArrowMaterial(theme.reconArrow || '#d97706', '#fef3c7', borderColorHex, 0.92, 0.78, INDICATOR_MODES.RECON);
            const arrowMesh = new THREE.Mesh(arrowGeo, mat);
            arrowMesh.renderOrder = 18;
            runtime.group.add(arrowMesh);
            runtime.animatedMaterials.push({ mat, missionId: item.missionId, bornAtSec });

            runtime._spawnCurveActor({
                kindLabel: 'recon_uav',
                curve,
                colorHex: '#fde68a',
                speed: 0.62,
                phase: 0.22,
                size: 0.22,
                shape: 'cone',
                orientAlongCurve: true,
                liftBias: 0.12,
            });
            runtime._spawnTargetScanner({ wx: dx, wy: y1, wz: dz, colorHex: theme.reconArrow || '#f59e0b', speed: -1.8, hexRing: false });
        } else if (item.mode === INDICATOR_MODES.SUPPLY) {
            actorKind = 'convoy';
            isGroundedPath = true;
            const col = theme.supplyArrow || '#10b981';
            const hexSupplyTiles = hasHexTiles
                ? resolveHexGroundRouteTileIds({
                    explicitTileIds: item.routeTileIds,
                    originTileId: item.originTileId,
                    targetTileId: item.targetTileId,
                    srcRegionId: src.id,
                    dstRegionId: dst.id,
                    factionId: item.factionId,
                    campaignMap,
                    tacticalTiles,
                    allowHostileTarget: false,
                })
                : null;
            let supplyWps;
            if (hexSupplyTiles && hexSupplyTiles.length >= 2) {
                resolvedRouteIds = hexSupplyTiles;
                supplyWps = mapTileIdsToWaypoints(hexSupplyTiles, tilesById, tileElevById, regionElevById);
            } else {
                resolvedRouteIds = resolveFriendlyGroundRouteIds(
                    item.routeTerritoryIds,
                    src.id,
                    dst.id,
                    item.factionId,
                    campaignMap,
                    territories,
                );
                supplyWps = mapRouteIdsToWaypoints(resolvedRouteIds, regionsById, regionElevById);
            }
            const { arrowGeo, curve, routeLengthWorld, headStartU, waypointWorldPts } = buildGroundedPathfindingArrowGeometry(supplyWps, {
                shaftHalfW: 0.13,
                headHalfW: 0.42,
                headLenWorld: 1.20,
                trimStartWorld: 0.65,
                trimEndWorld: 0.65,
                groundOffset: 0.085,
            });
            const mat = createArrowMaterial(col, '#bbf7d0', borderColorHex, 0.85, 0.80, INDICATOR_MODES.SUPPLY, {
                routeLength: routeLengthWorld,
                headStart: headStartU,
            });
            const arrowMesh = new THREE.Mesh(arrowGeo, mat);
            arrowMesh.renderOrder = 16;
            runtime.group.add(arrowMesh);
            const wpNodes = buildRouteWaypointNodes(waypointWorldPts, col, borderColorHex);
            if (wpNodes) runtime.group.add(wpNodes);
            runtime.animatedMaterials.push({ mat, missionId: item.missionId, bornAtSec });

            runtime._spawnCurveActor({ kindLabel: 'convoy', curve, colorHex: '#d1fae5', speed: 0.42, phase: 0.15, size: 0.16, shape: 'cone', orientAlongCurve: true, liftBias: 0.06 });
            runtime._spawnCurveActor({ kindLabel: 'convoy', curve, colorHex: '#6ee7b7', speed: 0.42, phase: 0.65, size: 0.15, shape: 'cone', orientAlongCurve: true, liftBias: 0.06 });
        } else if (item.mode === INDICATOR_MODES.CYBER) {
            actorKind = 'packet';
            const col = '#a855f7';
            const { arrowGeo, curve } = build3dBeveledArrowGeometry(srcPlane, dstPlane, y0, y1, {
                bend: -laneSign * 0.16,
                arcLift: 2.1,
                tailHalfW: 0.10,
                neckHalfW: 0.15,
                headHalfW: 0.44,
                headSplit: 0.80,
                trimStartWorld: 1.5,
                trimEndWorld: 1.7,
                shape: 'standard',
            });
            const mat = createArrowMaterial(col, '#22d3ee', '#312e81', 0.95, 0.76, INDICATOR_MODES.CYBER);
            const arrowMesh = new THREE.Mesh(arrowGeo, mat);
            arrowMesh.renderOrder = 18;
            runtime.group.add(arrowMesh);
            runtime.animatedMaterials.push({ mat, missionId: item.missionId, bornAtSec });

            runtime._spawnCurveActor({ kindLabel: 'packet', curve, colorHex: '#22d3ee', speed: 0.82, phase: 0.2, size: 0.15, shape: 'cone', orientAlongCurve: true, liftBias: 0.12 });
            runtime._spawnTargetScanner({ wx: dx, wy: y1, wz: dz, colorHex: '#a855f7', speed: 1.5, hexRing: true });
        } else if (item.mode === INDICATOR_MODES.DIPLOMACY) {
            actorKind = 'diplomacy';
            const col = '#f59e0b';
            const { arrowGeo } = build3dBeveledArrowGeometry(srcPlane, dstPlane, y0, y1, {
                bend: laneSign * 0.18,
                arcLift: 1.8,
                tailHalfW: 0.11,
                neckHalfW: 0.16,
                headHalfW: 0.44,
                headSplit: 0.80,
                trimStartWorld: 1.6,
                trimEndWorld: 1.8,
                shape: 'standard',
            });
            const mat = createArrowMaterial(col, '#2dd4bf', borderColorHex, 0.95, 0.74, INDICATOR_MODES.DIPLOMACY);
            const arrowMesh = new THREE.Mesh(arrowGeo, mat);
            arrowMesh.renderOrder = 18;
            runtime.group.add(arrowMesh);
            runtime.animatedMaterials.push({ mat, missionId: item.missionId, bornAtSec });
        } else if (item.mode === INDICATOR_MODES.AIR_SORTIE) {
            actorKind = 'aircraft';
            const isStrikeMode = item.airMission === 'cas' || item.airMission === 'strategic_bombing';
            const col = isStrikeMode ? '#f97316' : '#0284c7';
            const hl = isStrikeMode ? '#fde047' : '#bae6fd';
            const { arrowGeo, curve } = build3dBeveledArrowGeometry(srcPlane, dstPlane, y0, y1, {
                bend: laneSign * 0.14,
                arcLift: 4.8,
                tailHalfW: 0.12,
                neckHalfW: 0.18,
                headHalfW: 0.54,
                headSplit: 0.80,
                trimStartWorld: 1.4,
                trimEndWorld: 1.5,
                shape: 'standard',
            });
            const mat = createArrowMaterial(col, hl, borderColorHex, 0.92, 0.84, INDICATOR_MODES.AIR_SORTIE);
            const arrowMesh = new THREE.Mesh(arrowGeo, mat);
            arrowMesh.renderOrder = 20;
            runtime.group.add(arrowMesh);
            runtime.animatedMaterials.push({ mat, missionId: item.missionId, bornAtSec });

            runtime._spawnCurveActor({
                kindLabel: 'aircraft',
                curve,
                colorHex: isStrikeMode ? '#fb923c' : '#38bdf8',
                accentHex: '#f8fafc',
                speed: 0.78,
                phase: 0.24,
                size: 0.24,
                shape: 'aircraft',
                orientAlongCurve: true,
                liftBias: 0.18,
            });
            runtime._spawnCurveActor({
                kindLabel: 'aircraft_wingman',
                curve,
                colorHex: isStrikeMode ? '#fdba74' : '#7dd3fc',
                accentHex: '#e2e8f0',
                speed: 0.78,
                phase: 0.11,
                size: 0.20,
                shape: 'aircraft',
                orientAlongCurve: true,
                liftBias: 0.28,
            });
            runtime._spawnTargetScanner({ wx: dx, wy: y1, wz: dz, colorHex: col, speed: -2.4, hexRing: false });

            // 防空网 / 敌方防空旅 / 敌方截击机联队对空袭航线的雷达锁定与高空拦截联动射线
            const adjAirDst = new Set([dst.id, ...(campaignMap.adjacencyById?.[dst.id] || [])]);
            const airDefenseEntities = Object.values(sandbox?.entities?.byId || {})
                .filter((ent) => (
                    ent
                    && ent.state !== 'dead'
                    && (ent.type === 'air_defense_site' || ent.type === 'engineer' || ent.type === 'fighter_aircraft')
                    && ent.factionId
                    && ent.factionId !== item.factionId
                    && adjAirDst.has(ent.territoryId)
                ))
                .slice(0, 2);
            const pAirIntercept = sampleArrowCurveWorld(curve, 0.68);
            airDefenseEntities.forEach((aaEnt, sIdx) => {
                const aaReg = regionsById[aaEnt.territoryId];
                if (!aaReg) return;
                const yAa = regionElevById[aaReg.id] ?? getTerrainElevation(aaReg);
                const [axW, , azW] = planeToWorld(aaReg.planeX, aaReg.planeY, yAa);
                const isCapFighter = aaEnt.type === 'fighter_aircraft';
                const lockColorHex = isCapFighter ? '#f59e0b' : '#38d9f5';
                runtime._spawnTargetScanner({
                    wx: axW,
                    wy: yAa,
                    wz: azW,
                    colorHex: lockColorHex,
                    speed: isCapFighter ? 2.8 : 2.2,
                    hexRing: true,
                });
                const beamPts = [];
                for (let bIdx = 0; bIdx <= 8; bIdx += 1) {
                    const bt = bIdx / 8;
                    const bow = Math.sin(bt * Math.PI) * 0.35;
                    beamPts.push(new THREE.Vector3(
                        axW + (pAirIntercept.wx - axW) * bt,
                        (yAa + 0.28) + (pAirIntercept.yArc - (yAa + 0.28)) * bt + bow,
                        azW + (pAirIntercept.wz - azW) * bt,
                    ));
                }
                const beamGeo = new THREE.BufferGeometry().setFromPoints(beamPts);
                const beamMat = new THREE.LineDashedMaterial({
                    color: new THREE.Color(lockColorHex),
                    dashSize: 0.40,
                    gapSize: 0.28,
                    transparent: true,
                    opacity: 0.56,
                    depthWrite: false,
                });
                const beamLine = new THREE.Line(beamGeo, beamMat);
                beamLine.computeLineDistances();
                beamLine.renderOrder = 21;
                runtime.group.add(beamLine);
                runtime.animatedActors.push({
                    kind: 'pulseLine',
                    mesh: beamLine,
                    baseOpacity: 0.56,
                    speed: 4.8,
                    phase: sIdx * 1.3,
                });
            });
        } else if (item.mode === INDICATOR_MODES.AIRBORNE) {
            actorKind = 'aircraft';
            const col = '#f59e0b';
            const hl = '#fef08a';
            const { arrowGeo, curve } = build3dBeveledArrowGeometry(srcPlane, dstPlane, y0, y1, {
                bend: laneSign * 0.10,
                arcLift: 6.2,
                tailHalfW: 0.13,
                neckHalfW: 0.21,
                headHalfW: 0.64,
                headSplit: 0.78,
                trimStartWorld: 1.4,
                trimEndWorld: 1.3,
                shape: 'standard',
            });
            const mat = createArrowMaterial(col, hl, borderColorHex, 0.94, 0.88, INDICATOR_MODES.AIR_SORTIE);
            const arrowMesh = new THREE.Mesh(arrowGeo, mat);
            arrowMesh.renderOrder = 21;
            runtime.group.add(arrowMesh);
            runtime.animatedMaterials.push({ mat, missionId: item.missionId, bornAtSec });

            runtime._spawnCurveActor({
                kindLabel: 'airborne_transport',
                curve,
                colorHex: '#f59e0b',
                accentHex: '#fef08a',
                speed: 0.65,
                phase: 0.2,
                size: 0.28,
                shape: 'aircraft',
                orientAlongCurve: true,
                liftBias: 0.22,
            });
            runtime._spawnTargetScanner({ wx: dx, wy: y1, wz: dz, colorHex: '#f59e0b', speed: -3.0, hexRing: true });
        } else if (item.mode === INDICATOR_MODES.NAVAL_OP) {
            actorKind = 'ship';
            const isBombard = item.navalMission === 'shore_bombardment';
            const col = isBombard ? '#0284c7' : (item.navalMission === 'blockade' ? '#4f46e5' : '#0891b2');
            const hl = isBombard ? '#fde047' : '#67e8f9';
            const { arrowGeo, curve } = build3dBeveledArrowGeometry(srcPlane, dstPlane, y0, y1, {
                bend: pickPreferredSeaRouteBend(campaignMap, src.id, dst.id, 0.16),
                arcLift: 0.62,
                tailHalfW: 0.14,
                neckHalfW: 0.20,
                headHalfW: 0.56,
                headSplit: 0.78,
                trimStartWorld: 1.7,
                trimEndWorld: 1.9,
                shape: 'standard',
            });
            const mat = createArrowMaterial(col, hl, borderColorHex, 0.90, 0.80, INDICATOR_MODES.NAVAL_OP);
            const arrowMesh = new THREE.Mesh(arrowGeo, mat);
            arrowMesh.renderOrder = 17;
            runtime.group.add(arrowMesh);
            runtime.animatedMaterials.push({ mat, missionId: item.missionId, bornAtSec });

            runtime._spawnCurveActor({
                kindLabel: 'ship',
                curve,
                colorHex: '#38bdf8',
                accentHex: '#f8fafc',
                speed: 0.46,
                phase: 0.22,
                size: 0.24,
                shape: 'ship',
                orientAlongCurve: true,
                liftBias: 0.08,
            });
            runtime._spawnTargetScanner({ wx: dx, wy: y1, wz: dz, colorHex: col, speed: 1.6, hexRing: true });
        } else if (item.mode === INDICATOR_MODES.AMPHIBIOUS) {
            actorKind = 'amphibious';
            const col = factionColor || '#e11d48';
            const { arrowGeo, shadowGeo, curve } = build3dBeveledArrowGeometry(srcPlane, dstPlane, y0, y1, {
                bend: pickPreferredSeaRouteBend(campaignMap, src.id, dst.id, 0.14),
                arcLift: 1.45,
                tailHalfW: 0.18,
                neckHalfW: 0.34,
                headHalfW: 0.98,
                headSplit: 0.68,
                trimStartWorld: 1.9,
                trimEndWorld: 2.2,
                shape: 'spearhead',
            });
            const mat = createArrowMaterial(col, '#fda4af', borderColorHex, 0.88, 0.82, INDICATOR_MODES.AMPHIBIOUS);
            const arrowMesh = new THREE.Mesh(arrowGeo, mat);
            arrowMesh.renderOrder = 18;
            const shadowMesh = new THREE.Mesh(shadowGeo, new THREE.MeshBasicMaterial({
                color: 0x000000,
                transparent: true,
                opacity: 0.08,
                depthWrite: false,
            }));
            shadowMesh.renderOrder = 1;
            runtime.group.add(shadowMesh, arrowMesh);
            runtime.animatedMaterials.push({ mat, missionId: item.missionId, bornAtSec });

            runtime._spawnCurveActor({
                kindLabel: 'landing_craft',
                curve,
                colorHex: '#2dd4bf',
                accentHex: '#ffe4e6',
                speed: 0.42,
                phase: 0.34,
                size: 0.22,
                shape: 'ship',
                orientAlongCurve: true,
                liftBias: 0.08,
            });
            runtime._spawnCurveActor({
                kindLabel: 'escort_warship',
                curve,
                colorHex: '#38bdf8',
                accentHex: '#f8fafc',
                speed: 0.42,
                phase: 0.12,
                size: 0.19,
                shape: 'ship',
                orientAlongCurve: true,
                liftBias: 0.10,
            });
            const ret = buildTargetReticle(dx, y1, dz, col, true);
            runtime.animatedReticles.push(ret);
            runtime.group.add(ret);
        } else {
            // INDICATOR_MODES.MOVE: 贴地寻路路线箭头（六角格模式下严格沿六边形陆路步进，零悬空 3D 拱桥）
            isGroundedPath = true;
            const hexMoveTiles = hasHexTiles
                ? resolveHexGroundRouteTileIds({
                    explicitTileIds: item.routeTileIds,
                    originTileId: item.originTileId,
                    targetTileId: item.targetTileId,
                    srcRegionId: src.id,
                    dstRegionId: dst.id,
                    factionId: item.factionId,
                    campaignMap,
                    tacticalTiles,
                    allowHostileTarget: false,
                })
                : null;
            let moveWps;
            if (hexMoveTiles && hexMoveTiles.length >= 2) {
                resolvedRouteIds = hexMoveTiles;
                moveWps = mapTileIdsToWaypoints(hexMoveTiles, tilesById, tileElevById, regionElevById);
            } else {
                resolvedRouteIds = resolveFriendlyGroundRouteIds(
                    item.routeTerritoryIds,
                    src.id,
                    dst.id,
                    item.factionId,
                    campaignMap,
                    territories,
                );
                moveWps = mapRouteIdsToWaypoints(resolvedRouteIds, regionsById, regionElevById);
            }
            const moveCol = factionColor || theme.moveArrow;
            const { arrowGeo, routeLengthWorld, headStartU, waypointWorldPts } = buildGroundedPathfindingArrowGeometry(moveWps, {
                shaftHalfW: 0.16,
                headHalfW: 0.50,
                headLenWorld: 1.32,
                trimStartWorld: 0.65,
                trimEndWorld: 0.65,
                groundOffset: 0.085,
            });
            const mat = createArrowMaterial(moveCol, '#e0f2fe', borderColorHex, 0.85, 0.84, INDICATOR_MODES.MOVE, {
                routeLength: routeLengthWorld,
                headStart: headStartU,
            });
            const arrowMesh = new THREE.Mesh(arrowGeo, mat);
            arrowMesh.renderOrder = 16;
            runtime.group.add(arrowMesh);
            const wpNodes = buildRouteWaypointNodes(waypointWorldPts, moveCol, borderColorHex);
            if (wpNodes) runtime.group.add(wpNodes);
            runtime.animatedMaterials.push({ mat, missionId: item.missionId, bornAtSec });
        }

        runtime.lastDebugArrows.push({
            id: item.id,
            sourceKind: item.sourceKind,
            type: item.type,
            mode: item.mode,
            actorKind,
            factionId: item.factionId,
            srcId: src?.id || item.srcId,
            dstId: dst?.id || item.dstId,
            routeIds: resolvedRouteIds,
            isGroundedPath,
            srcPlane,
            dstPlane,
        });
    });
}
