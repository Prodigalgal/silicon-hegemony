import { findLandHexPath } from '../../game/campaignMap/hexPathing.js';
import { computeAdvanceDirection, resolveAllContestedOccupations, resolveBestContestedOccupation } from '../strategicMapFrontMath.js';
import { findFriendlyLandPath } from '../../game/mapUtils.js';
import { computeQuadraticControlPoint, sampleQuadraticBezier } from '../strategicMapProjection.js';

export const ACTIVE_MISSION_STATUSES = new Set(['queued', 'preparing', 'running', 'paused']);

// 仅真实地面兵团机动/突击会移动师级兵牌；侦察(RECON)与后勤车队(SUPPLY_CONVOY)为独立出动，绝不把主力师兵牌漂移进敌境
export const MOBILE_FLAG_MISSION_TYPES = new Set([
    'ASSAULT_TERRITORY',
    'AMPHIBIOUS_ASSAULT',
    'MOVE_TO_TERRITORY',
]);

const SECTOR_FRAC_POSITIONS = Object.freeze([0.16, 0.33, 0.50, 0.67, 0.84]);

const REGION_RADIUS_CACHE = new WeakMap();

const HEX_MOVE_ROUTE_CACHE = new Map();

function getCachedHexMoveRoute(campaignMap, startTid, endTid, factionId, tacticalTiles) {
    const ownerByTileId = tacticalTiles?.ownerByTileId || null;
    const ownerRev = Number(tacticalTiles?.ownerRevision ?? tacticalTiles?.revision) || 0;
    const cacheKey = `${campaignMap?.seed || ''}|${startTid}|${endTid}|${factionId || ''}|${ownerRev}`;
    if (HEX_MOVE_ROUTE_CACHE.has(cacheKey)) {
        return HEX_MOVE_ROUTE_CACHE.get(cacheKey);
    }
    let hexRoute = null;
    if (factionId && ownerByTileId) {
        hexRoute = findLandHexPath(campaignMap, startTid, endTid, {
            allowedPredicate: (tid) => tid === startTid || tid === endTid || ownerByTileId[tid] === factionId,
            preferRail: true,
            maxSteps: 64,
        });
    }
    if (!hexRoute && !ownerByTileId) {
        hexRoute = findLandHexPath(campaignMap, startTid, endTid, { preferRail: true, maxSteps: 64 });
    }
    if (HEX_MOVE_ROUTE_CACHE.size > 160) {
        HEX_MOVE_ROUTE_CACHE.clear();
    }
    HEX_MOVE_ROUTE_CACHE.set(cacheKey, hexRoute);
    return hexRoute;
}

function hashUnitIndex(id) {
    let h = 2166136261;
    const s = String(id || '');
    for (let i = 0; i < s.length; i += 1) {
        h ^= s.charCodeAt(i);
        h = Math.imul(h, 16777619);
    }
    return (h >>> 0) % 5;
}

function sampleFrontCurveAtU(realFront, rawU = 0.5) {
    const samples = realFront?.curveSamples;
    const u = Math.max(0.08, Math.min(0.92, Number(rawU) || 0.5));
    if (Array.isArray(samples) && samples.length >= 2) {
        for (let i = 0; i < samples.length - 1; i += 1) {
            const a = samples[i];
            const b = samples[i + 1];
            if (u <= b.u || i === samples.length - 2) {
                const span = Math.max(1e-5, b.u - a.u);
                const t = Math.max(0, Math.min(1, (u - a.u) / span));
                const nx = a.nx + (b.nx - a.nx) * t;
                const ny = a.ny + (b.ny - a.ny) * t;
                const nLen = Math.hypot(nx, ny) || 1;
                return {
                    px: a.px + (b.px - a.px) * t,
                    py: a.py + (b.py - a.py) * t,
                    nx: nx / nLen,
                    ny: ny / nLen,
                };
            }
        }
    }
    if (realFront?.anchorPlane) {
        const nx = realFront.anchorNormal?.[0] ?? 0;
        const ny = realFront.anchorNormal?.[1] ?? -1;
        const nLen = Math.hypot(nx, ny) || 1;
        return {
            px: realFront.anchorPlane[0],
            py: realFront.anchorPlane[1],
            nx: nx / nLen,
            ny: ny / nLen,
        };
    }
    return null;
}

function resolveFormationSectorIndex(formation, { role = 'attacker', front = null, occBest = null, realFront = null } = {}) {
    const assign = realFront?.sectorAssignments || front?.sectorAssignments || occBest?.sectorAssignments || null;
    const map = role === 'defender' ? assign?.defenderSectorByEntityId : assign?.attackerSectorByEntityId;
    const mapped = map?.[formation?.id];
    if (Number.isInteger(mapped) && mapped >= 0 && mapped < SECTOR_FRAC_POSITIONS.length) {
        return mapped;
    }
    return hashUnitIndex(formation?.id);
}

export function estimateRegionPlaneRadius(region) {
    if (!region || typeof region !== 'object') return 0.032;
    const cached = REGION_RADIUS_CACHE.get(region);
    if (cached !== undefined) return cached;
    const rings = Array.isArray(region.polygons) && region.polygons.length > 0
        ? region.polygons
        : (Array.isArray(region.polygon) ? [region.polygon] : []);
    const primary = rings[0];
    let radius = 0.032;
    if (Array.isArray(primary) && primary.length > 0 && Number.isFinite(region.planeX) && Number.isFinite(region.planeY)) {
        const dists = [];
        for (let i = 0; i < primary.length; i += 1) {
            dists.push(Math.hypot(primary[i][0] - region.planeX, primary[i][1] - region.planeY));
        }
        dists.sort((a, b) => a - b);
        radius = Math.max(0.015, dists[Math.floor(dists.length * 0.54)] ?? 0.032);
    }
    REGION_RADIUS_CACHE.set(region, radius);
    return radius;
}

function computeFrontlineAxisCut(ratio) {
    const rClamped = Math.max(0.02, Math.min(0.98, Number(ratio) || 0));
    const wedgeNose = 0.34 * Math.max(0.24, Math.min(1.12 - rClamped * 0.50, 1.0));
    return (-0.62 + 1.58 * rClamped) + wedgeNose;
}

function sampleGroundedRoutePlane(routeIds, regionsById, tMove) {
    const pts = routeIds
        .map((id) => ({ id, reg: regionsById[id] }))
        .filter((item) => item.reg && Number.isFinite(item.reg.planeX) && Number.isFinite(item.reg.planeY));
    if (pts.length === 0) {
        return { planeX: 0.5, planeY: 0.5, fromId: routeIds[0], toId: routeIds[routeIds.length - 1], localT: tMove, anchorRegionId: routeIds[0] };
    }
    if (pts.length === 1) {
        return { planeX: pts[0].reg.planeX, planeY: pts[0].reg.planeY, fromId: pts[0].id, toId: pts[0].id, localT: 0, anchorRegionId: pts[0].id };
    }
    const segLens = [];
    let totalLen = 0;
    for (let i = 0; i < pts.length - 1; i += 1) {
        const len = Math.max(1e-5, Math.hypot(pts[i + 1].reg.planeX - pts[i].reg.planeX, pts[i + 1].reg.planeY - pts[i].reg.planeY));
        segLens.push(len);
        totalLen += len;
    }
    let targetDist = Math.max(0, Math.min(1, tMove)) * totalLen;
    let segIdx = 0;
    while (segIdx < segLens.length - 1 && targetDist > segLens[segIdx]) {
        targetDist -= segLens[segIdx];
        segIdx += 1;
    }
    const localT = Math.max(0, Math.min(1, targetDist / Math.max(1e-5, segLens[segIdx])));
    const a = pts[segIdx];
    const b = pts[segIdx + 1];
    return {
        planeX: a.reg.planeX + (b.reg.planeX - a.reg.planeX) * localT,
        planeY: a.reg.planeY + (b.reg.planeY - a.reg.planeY) * localT,
        fromId: a.id,
        toId: b.id,
        localT,
        anchorRegionId: localT < 0.5 ? a.id : b.id,
    };
}

export function resolveFormationAnchorPlane(formation, {
    campaignMap,
    territories = {},
    sandbox = {},
    tacticalTiles = null,
    motionState = null,
    frontlineAnchors = null,
    elapsedSec = 0,
    activeMissionByEntityId = null,
} = {}) {
    const regionsById = campaignMap?.regionsById || {};
    const homeId = formation?.territoryId;
    const homeReg = homeId ? regionsById[homeId] : null;
    if (!homeReg) return null;

    const missionsById = sandbox?.missions?.byId || {};
    const occByTerritory = sandbox?.occupation?.byTerritoryId || {};

    let mission = formation.missionId ? missionsById[formation.missionId] : null;
    if (
        (!mission || !ACTIVE_MISSION_STATUSES.has(mission.status) || !MOBILE_FLAG_MISSION_TYPES.has(mission.type))
        && formation.state !== 'idle'
    ) {
        mission = activeMissionByEntityId?.get(formation.id) || null;
    }

    if (mission && ACTIVE_MISSION_STATUSES.has(mission.status) && MOBILE_FLAG_MISSION_TYPES.has(mission.type)) {
        const srcId = mission.metadata?.entityOriginsById?.[formation.id]?.territoryId
            || mission.sourceTerritoryIds?.[0]
            || homeId;
        const dstId = mission.targetTerritoryId;
        const srcReg = srcId ? regionsById[srcId] : null;
        const dstReg = dstId ? regionsById[dstId] : null;
        // 陆路突击若出发省已易主且非己方分治/驻留格，拒绝将过期任务拉回敌占省界渲染幽灵兵牌
        const srcTerritory = srcId ? territories?.[srcId] : null;
        const srcHostileLost = Boolean(
            mission.type === 'ASSAULT_TERRITORY'
            && formation.factionId
            && srcTerritory?.owner
            && srcTerritory.owner !== formation.factionId
            && !srcTerritory.partitionByFactionId?.[formation.factionId],
        );

        if (srcReg && dstReg && srcReg.id !== dstReg.id && !srcHostileLost) {
            if (mission.type === 'ASSAULT_TERRITORY' || mission.type === 'AMPHIBIOUS_ASSAULT') {
                const invaderFactionId = mission.factionId || formation.factionId || null;
                const frontKey = invaderFactionId ? `${dstReg.id}|${invaderFactionId}` : dstReg.id;
                const candidateFront = motionState?.frontsByKey?.get?.(frontKey) || motionState?.fronts?.get?.(dstReg.id) || null;
                const front = candidateFront && (!invaderFactionId || !candidateFront.invaderId || candidateFront.invaderId === invaderFactionId)
                    ? candidateFront
                    : null;
                const allOcc = resolveAllContestedOccupations(occByTerritory[dstReg.id], territories?.[dstReg.id]?.owner ?? null);
                const occBest = !front
                    ? (invaderFactionId ? allOcc.find((item) => item.invaderId === invaderFactionId) || null : allOcc[0] || null)
                    : null;
                const ratio = front
                    ? (front.visualRatio ?? front.ratio)
                    : (occBest ? occBest.ratio : Math.min(0.11, 0.045 + (Number(mission.progress) || 0) * 0.25));
                const candidateRealFront = frontlineAnchors?.get?.(frontKey) || frontlineAnchors?.get?.(dstReg.id) || null;
                const realFront = candidateRealFront && (!invaderFactionId || !candidateRealFront.invaderId || candidateRealFront.invaderId === invaderFactionId)
                    ? candidateRealFront
                    : null;
                const sectorIdx = resolveFormationSectorIndex(formation, {
                    role: 'attacker',
                    front,
                    occBest,
                    realFront,
                });
                const sectorU = SECTOR_FRAC_POSITIONS[sectorIdx] ?? 0.5;
                const curveSample = sampleFrontCurveAtU(realFront, sectorU);

                let dirX;
                let dirY;
                let frontX;
                let frontY;
                let frontSide = 0;
                let frontNormalPlane = null;
                if (curveSample) {
                    dirX = curveSample.nx;
                    dirY = curveSample.ny;
                    // 直接锚定在真实 Marching Squares 战线对应战段曲线点上，再通过屏幕空间恒定像素距离向攻方侧贴边展开（战线永远在兵牌前方，绝不在兵牌后面！）
                    frontX = curveSample.px;
                    frontY = curveSample.py;
                    frontSide = -1;
                    frontNormalPlane = [dirX, dirY];
                } else {
                    [dirX, dirY] = computeAdvanceDirection(srcReg, dstReg);
                    let rRad = estimateRegionPlaneRadius(dstReg);
                    // 六角格聚簇大省可能没有大轮廓 polygon，按其下属微地块真实跨度估算省半径，防止回退锚点跳进敌城中心
                    if (Array.isArray(dstReg.tileIds) && dstReg.tileIds.length > 0 && campaignMap?.tilesById) {
                        let maxD = 0;
                        for (let ti = 0; ti < dstReg.tileIds.length; ti += 1) {
                            const tt = campaignMap.tilesById[dstReg.tileIds[ti]];
                            if (!tt) continue;
                            const d = Math.hypot(tt.planeX - dstReg.planeX, tt.planeY - dstReg.planeY);
                            if (d > maxD) maxD = d;
                        }
                        if (maxD > 0.01) rRad = Math.max(rRad, maxD * 0.85);
                    }
                    const cutCenter = computeFrontlineAxisCut(ratio);
                    const sAttack = Math.max(-0.96, Math.min(0.45, cutCenter - 0.36));
                    const perpX = -dirY;
                    const perpY = dirX;
                    const lateralShift = (sectorU - 0.5) * rRad * 0.58;
                    frontX = dstReg.planeX + dirX * (sAttack * rRad) + perpX * lateralShift;
                    frontY = dstReg.planeY + dirY * (sAttack * rRad) + perpY * lateralShift;
                    frontSide = -1;
                    frontNormalPlane = [dirX, dirY];
                }

                const deployRaw = motionState?.missions?.get(mission.id)?.deploy;
                const marchT = mission.status === 'preparing'
                    ? Math.max(0.38, Math.min(0.86, 0.35 + (deployRaw ?? 0.5) * 0.52))
                    : (curveSample ? 1.0 : Math.max(0.88, Math.min(1, 0.82 + (deployRaw ?? 1) * 0.18)));
                const isLiveFight = mission.status === 'running' && Boolean(front ? front.hasActiveCombat : true);
                const combatBob = isLiveFight ? Math.sin(elapsedSec * 4.2 + sectorIdx * 1.3) * 0.0005 : 0;

                return {
                    groupKey: curveSample
                        ? `front:${mission.factionId || formation.factionId || 'neutral'}:${dstReg.id}:sec${sectorIdx}`
                        : `front:${mission.factionId || formation.factionId || 'neutral'}:${srcReg.id}->${dstReg.id}:sec${sectorIdx}`,
                    territoryId: homeId,
                    anchorRegionId: marchT > 0.45 ? dstReg.id : srcReg.id,
                    planeX: srcReg.planeX + (frontX - srcReg.planeX) * marchT + dirX * combatBob,
                    planeY: srcReg.planeY + (frontY - srcReg.planeY) * marchT + dirY * combatBob,
                    elevHint: { fromId: srcReg.id, toId: dstReg.id, t: marchT, arcLift: 0 },
                    frontSide,
                    frontNormalPlane,
                    sectorIdx,
                    isMoving: true,
                    isFrontline: true,
                };
            }

            const rawProg = motionState?.missions?.get(mission.id)?.progress ?? mission.progress ?? 0.32;
            const tMove = Math.max(0.05, Math.min(0.95, Number(rawProg) || 0.32));

            // 地面机动(MOVE_TO_TERRITORY)优先沿六角格陆路 tilePath 逐格推进，绝不直线飞跃敌占区或海湾
            if (mission.type === 'MOVE_TO_TERRITORY') {
                const hexTilesById = campaignMap?.tilesById || null;
                if (hexTilesById && campaignMap?.tileAdjacencyById) {
                    const startTid = formation.tileId || srcReg.hubTileId || srcReg.tileIds?.[0] || null;
                    const endTid = dstReg.hubTileId || dstReg.tileIds?.[0] || null;
                    const moverFactionId = mission.factionId || formation.factionId || null;
                    const hexRoute = startTid && endTid
                        ? getCachedHexMoveRoute(campaignMap, startTid, endTid, moverFactionId, tacticalTiles)
                        : null;
                    if (hexRoute && hexRoute.length >= 2) {
                        const hexSample = sampleGroundedRoutePlane(hexRoute, hexTilesById, tMove);
                        const fromStateId = hexTilesById[hexSample.fromId]?.stateId || srcReg.id;
                        const toStateId = hexTilesById[hexSample.toId]?.stateId || dstReg.id;
                        return {
                            groupKey: `mission:${mission.id}`,
                            territoryId: homeId,
                            anchorRegionId: hexTilesById[hexSample.anchorRegionId]?.stateId || homeId,
                            anchorTileId: hexSample.anchorRegionId,
                            planeX: hexSample.planeX,
                            planeY: hexSample.planeY,
                            elevHint: {
                                fromId: fromStateId,
                                toId: toStateId,
                                t: hexSample.localT,
                                arcLift: 0,
                            },
                            isMoving: true,
                            isFrontline: false,
                        };
                    }
                }
                let routeIds = Array.isArray(mission.metadata?.routeTerritoryIds) && mission.metadata.routeTerritoryIds.length >= 2
                    ? mission.metadata.routeTerritoryIds.filter((tid) => Boolean(regionsById[tid]))
                    : null;
                if ((!routeIds || routeIds.length < 2) && territories && Object.keys(territories).length > 0 && campaignMap?.adjacencyById) {
                    const computed = findFriendlyLandPath(
                        srcReg.id,
                        dstReg.id,
                        mission.factionId || formation.factionId,
                        territories,
                        campaignMap.adjacencyById,
                        { allowStrandedStart: true, campaignMap },
                    );
                    if (computed && computed.length >= 2) {
                        routeIds = computed.filter((tid) => Boolean(regionsById[tid]));
                    }
                }
                if (!routeIds || routeIds.length < 2) {
                    routeIds = [srcReg.id, dstReg.id];
                }
                const routeSample = sampleGroundedRoutePlane(routeIds, regionsById, tMove);
                return {
                    groupKey: `mission:${mission.id}`,
                    territoryId: homeId,
                    anchorRegionId: routeSample.anchorRegionId,
                    planeX: routeSample.planeX,
                    planeY: routeSample.planeY,
                    elevHint: {
                        fromId: routeSample.fromId,
                        toId: routeSample.toId,
                        t: routeSample.localT,
                        arcLift: 0,
                    },
                    isMoving: true,
                    isFrontline: false,
                };
            }

            const laneSign = srcReg.id < dstReg.id ? 1 : -1;
            const bend = mission.type === 'SUPPLY_CONVOY'
                ? -laneSign * 0.15
                : (mission.type === 'RECON' ? laneSign * 0.19 : laneSign * 0.12);
            const ctrl = computeQuadraticControlPoint(srcReg.planeX, srcReg.planeY, dstReg.planeX, dstReg.planeY, bend);
            const [px, py] = sampleQuadraticBezier([srcReg.planeX, srcReg.planeY], ctrl, [dstReg.planeX, dstReg.planeY], tMove);

            return {
                groupKey: `mission:${mission.id}`,
                territoryId: homeId,
                anchorRegionId: tMove < 0.5 ? srcReg.id : dstReg.id,
                planeX: px,
                planeY: py,
                elevHint: { fromId: srcReg.id, toId: dstReg.id, t: tMove, arcLift: mission.type === 'RECON' ? 0.55 : 0.35 },
                isMoving: true,
                isFrontline: false,
            };
        }
    }

    const tilesById = campaignMap?.tilesById || null;
    if (tilesById && formation?.tileId && tilesById[formation.tileId]) {
        const homeTile = tilesById[formation.tileId];
        const activeTileMission = formation.missionId ? missionsById[formation.missionId] : null;
        const isTileOp = Boolean(
            activeTileMission
            && ACTIVE_MISSION_STATUSES.has(activeTileMission.status)
            && (
                activeTileMission.type === 'MOVE_TO_TILE'
                || activeTileMission.type === 'ASSAULT_TILE'
                || activeTileMission.type === 'FRONTLINE_ADVANCE'
            ),
        );
        let planeX = homeTile.planeX;
        let planeY = homeTile.planeY;
        let isFrontline = false;
        let frontSide = 0;
        let frontNormalPlane = null;
        const homeNeighbors = campaignMap.tileAdjacencyById?.[homeTile.id] || [];
        if (isTileOp) {
            const dstTid = activeTileMission.metadata?.targetTileId;
            const dstTile = dstTid ? tilesById[dstTid] : null;
            const stepProg = Math.max(0, Math.min(0.95, Number(activeTileMission.metadata?.stepProgress) || 0));
            if (activeTileMission.type === 'MOVE_TO_TILE') {
                const path = activeTileMission.metadata?.unitPathsById?.[formation.id];
                const candidateNext = Array.isArray(path) && path.length >= 2 ? tilesById[path[1]] : dstTile;
                if (candidateNext && candidateNext.id !== homeTile.id && homeNeighbors.includes(candidateNext.id)) {
                    planeX = homeTile.planeX + (candidateNext.planeX - homeTile.planeX) * stepProg * 0.92;
                    planeY = homeTile.planeY + (candidateNext.planeY - homeTile.planeY) * stepProg * 0.92;
                }
            } else if (dstTile && dstTile.id !== homeTile.id) {
                const isAdj = homeNeighbors.includes(dstTile.id);
                if (isAdj) {
                    // 优先锁在动态战线真实曲线的攻方一侧，确保战线永远在进攻兵牌前方！
                    const tileFront = frontlineAnchors?.get?.(`tile:${dstTile.id}|${formation.factionId || ''}`)
                        || frontlineAnchors?.get?.(`tile:${dstTile.id}`)
                        || null;
                    const tSample = tileFront ? sampleFrontCurveAtU(tileFront, SECTOR_FRAC_POSITIONS[hashUnitIndex(formation.id)] ?? 0.5) : null;
                    if (tSample) {
                        planeX = tSample.px;
                        planeY = tSample.py;
                        frontSide = -1;
                        frontNormalPlane = [tSample.nx, tSample.ny];
                    } else {
                        const dx = dstTile.planeX - homeTile.planeX;
                        const dy = dstTile.planeY - homeTile.planeY;
                        const dLen = Math.hypot(dx, dy) || 1;
                        const pushFrac = 0.18 + Math.min(0.18, (Number(activeTileMission.progress) || 0) * 0.18);
                        planeX = homeTile.planeX + dx * pushFrac;
                        planeY = homeTile.planeY + dy * pushFrac;
                        frontSide = -1;
                        frontNormalPlane = [dx / dLen, dy / dLen];
                    }
                    isFrontline = true;
                } else {
                    const path = activeTileMission.metadata?.unitPathsById?.[formation.id];
                    const nextTile = Array.isArray(path) && path.length >= 2 ? tilesById[path[1]] : null;
                    if (nextTile && nextTile.id !== homeTile.id && homeNeighbors.includes(nextTile.id)) {
                        planeX = homeTile.planeX + (nextTile.planeX - homeTile.planeX) * stepProg * 0.90;
                        planeY = homeTile.planeY + (nextTile.planeY - homeTile.planeY) * stepProg * 0.90;
                    }
                }
            }
        }
        return {
            groupKey: isTileOp
                ? `tile:${homeTile.id}:${formation.factionId || 'neutral'}:${activeTileMission.id}`
                : `tile:${homeTile.id}:${formation.factionId || 'neutral'}:idle`,
            territoryId: homeTile.stateId || homeId,
            tileId: homeTile.id,
            anchorTileId: homeTile.id,
            anchorRegionId: homeTile.stateId || homeId,
            planeX,
            planeY,
            elevHint: null,
            frontSide,
            frontNormalPlane,
            isMoving: isTileOp,
            isFrontline,
        };
    }

    if (
        Number.isFinite(formation?.spatial?.planeX)
        && Number.isFinite(formation?.spatial?.planeY)
        && (!mission || mission.type === 'MOVE_TO_POINT' || mission.type === 'ADVANCE_TO_POINT')
    ) {
        const sx = formation.spatial.planeX;
        const sy = formation.spatial.planeY;
        const cellKeyX = Math.round(sx * 45);
        const cellKeyY = Math.round(sy * 30);
        const isPointActive = Boolean(mission && ACTIVE_MISSION_STATUSES.has(mission.status));
        return {
            groupKey: `spatial:${formation.factionId || 'neutral'}:${cellKeyX}:${cellKeyY}`,
            territoryId: homeId,
            anchorRegionId: homeId,
            planeX: sx,
            planeY: sy,
            elevHint: null,
            isMoving: isPointActive,
            isFrontline: Boolean(isPointActive && mission?.type === 'ADVANCE_TO_POINT'),
        };
    }

    // 和平分治领土（非交火态）：按各势力实控像素质心将兵牌精准摆放在对应实控区块正中，绝不挤在省中心或他人区块里
    const partitionAnchor = formation.factionId
        ? frontlineAnchors?.get?.(`partition:${homeId}|${formation.factionId}`)
        : null;
    if (partitionAnchor && Number.isFinite(partitionAnchor.planeX) && Number.isFinite(partitionAnchor.planeY)) {
        return {
            groupKey: `part:${homeId}:${formation.factionId}`,
            territoryId: homeId,
            anchorRegionId: homeId,
            planeX: partitionAnchor.planeX,
            planeY: partitionAnchor.planeY,
            elevHint: null,
            isMoving: false,
            isFrontline: false,
        };
    }

    // HOI4 持续防线原则：只要本省仍处于交火或存在 >=3% 的敌占突出部，守军/地方防卫旅始终顶在对应战段守方一侧布防，
    // 绝不在攻势间歇期瞬移回被敌军占领的省中心！
    const motionFront = motionState?.fronts?.get(homeId) || null;
    const realDefFront = frontlineAnchors?.get?.(homeId) || null;
    const isActivelyUnderAttack = Boolean(
        motionFront?.hasActiveCombat
        || realDefFront?.isActiveCombat
        || Object.values(sandbox?.missions?.byId || {}).some((m) => (
            m && (m.type === 'ASSAULT_TERRITORY' || m.type === 'AMPHIBIOUS_ASSAULT')
            && (m.status === 'running' || m.status === 'preparing')
            && m.targetTerritoryId === homeId
        )),
    );
    const rawContestedFront = motionFront || resolveBestContestedOccupation(occByTerritory[homeId], territories?.[homeId]?.owner ?? null);
    const hasPersistentSalient = Boolean(
        rawContestedFront && (rawContestedFront.visualRatio ?? rawContestedFront.ratio ?? 0) >= 0.03,
    );
    const contestedFront = (isActivelyUnderAttack || hasPersistentSalient)
        ? rawContestedFront
        : null;
    if (contestedFront && (!formation.factionId || formation.factionId !== contestedFront.invaderId)) {
        const defSectorIdx = resolveFormationSectorIndex(formation, {
            role: 'defender',
            front: motionFront,
            occBest: contestedFront,
            realFront: realDefFront,
        });
        const defU = SECTOR_FRAC_POSITIONS[defSectorIdx] ?? 0.5;
        const defSample = sampleFrontCurveAtU(realDefFront, defU);
        if (defSample) {
            return {
                groupKey: `defend:${homeId}:${formation.factionId ? 'f' : 'n'}:sec${defSectorIdx}`,
                territoryId: homeId,
                anchorRegionId: homeId,
                planeX: defSample.px,
                planeY: defSample.py,
                elevHint: { fromId: homeId, toId: homeId, t: 1, arcLift: 0 },
                frontSide: 1,
                frontNormalPlane: [defSample.nx, defSample.ny],
                sectorIdx: defSectorIdx,
                isMoving: false,
                isFrontline: true,
            };
        }
        const invSrcReg = contestedFront.sourceTerritoryId ? regionsById[contestedFront.sourceTerritoryId] : null;
        if (invSrcReg && invSrcReg.id !== homeReg.id) {
            const [dirX, dirY] = computeAdvanceDirection(invSrcReg, homeReg);
            const rRad = estimateRegionPlaneRadius(homeReg);
            const ratio = contestedFront.visualRatio ?? contestedFront.ratio;
            const cutCenter = computeFrontlineAxisCut(ratio);
            const sDefend = Math.min(0.92, Math.max(0.20, cutCenter + 0.24));
            const perpX = -dirY;
            const perpY = dirX;
            const lateralShift = (defU - 0.5) * rRad * 0.65;
            return {
                groupKey: `defend:${homeId}:${formation.factionId ? 'f' : 'n'}:sec${defSectorIdx}`,
                territoryId: homeId,
                anchorRegionId: homeId,
                planeX: homeReg.planeX + dirX * (sDefend * rRad) + perpX * lateralShift,
                planeY: homeReg.planeY + dirY * (sDefend * rRad) + perpY * lateralShift,
                elevHint: { fromId: homeId, toId: homeId, t: 1, arcLift: 0 },
                sectorIdx: defSectorIdx,
                isMoving: false,
                isFrontline: true,
            };
        }
    }

    return {
        groupKey: `home:${homeId}`,
        territoryId: homeId,
        anchorRegionId: homeId,
        planeX: homeReg.planeX,
        planeY: homeReg.planeY,
        elevHint: null,
        isMoving: false,
        isFrontline: false,
    };
}
