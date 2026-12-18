import { getTerrainElevation, planeToWorld } from './webglSandtableLayout.js';
import * as THREE from 'three';
import {
    drawActiveOrderIndicators,
    mapRouteIdsToWaypoints,
    mapTileIdsToWaypoints,
    resolveFriendlyGroundRouteIds,
    resolveHexGroundRouteTileIds,
} from './indicators/activeOrderIndicators.js';
import {
    build3dBeveledArrowGeometry,
    buildGroundedPathfindingArrowGeometry,
    buildRouteWaypointNodes,
    buildTargetReticle,
    createArrowMaterial,
} from './webglIndicatorGeometry.js';
import { INDICATOR_MODES } from './webglIndicatorModes.js';
import { pickPreferredSeaRouteBend } from '@silicon-hegemony/core/game/missions/airNavalMission.js';

export function rebuildIndicators(runtime, {
    campaignMap,
    regionElevById,
    tileElevById = {},
    factions,
    territories = {},
    sandbox,
    tacticalTiles = null,
    selectedTerritoryId,
    hoveredTargetPreview,
    items,
    theme,
    retainFadeGhosts = false,
    elapsedSec = 0,
}) {
    runtime.clearGroup({ retainFadeGhosts, elapsedSec });
    runtime.lastDebugArrows = [];
    const regionsById = campaignMap?.regionsById || {};
    const tilesById = campaignMap?.tilesById || {};

    // 1. 选定含防空/导弹发射井的战区时展示贴地战术防空覆盖边界环（移除遮挡半张地图的巨型铁丝网球壳）
    if (selectedTerritoryId && sandbox?.entities?.byTerritoryId) {
        const ids = sandbox.entities.byTerritoryId[selectedTerritoryId] || [];
        const hasSam = ids.some((id) => {
            const e = sandbox.entities.byId?.[id];
            return e && (e.type === 'air_defense_site' || e.type === 'missile_silo' || e.type === 'mobile_missile_launcher');
        });
        const reg = regionsById[selectedTerritoryId];
        if (hasSam && reg) {
            const elev = regionElevById[reg.id] ?? getTerrainElevation(reg);
            const [wx, , wz] = planeToWorld(reg.planeX, reg.planeY, elev);
            const domeGeo = new THREE.RingGeometry(13.4, 13.75, 64);
            domeGeo.rotateX(-Math.PI / 2);
            const domeMat = new THREE.MeshBasicMaterial({
                color: new THREE.Color(theme.defenseLineColor),
                transparent: true,
                opacity: 0.28,
                side: THREE.DoubleSide,
                depthWrite: false,
            });
            const dome = new THREE.Mesh(domeGeo, domeMat);
            dome.position.set(wx, elev + 0.08, wz);
            runtime.radarDome = dome;
            runtime.group.add(dome);

            const beamGeo = new THREE.CircleGeometry(13.5, 24, 0, Math.PI * 0.22);
            beamGeo.rotateX(-Math.PI / 2);
            const beamMat = new THREE.MeshBasicMaterial({
                color: new THREE.Color(theme.defenseLineColor),
                transparent: true,
                opacity: 0.10,
                side: THREE.DoubleSide,
                depthWrite: false,
            });
            const beam = new THREE.Mesh(beamGeo, beamMat);
            beam.position.set(wx, elev + 0.09, wz);
            runtime.radarBeam = beam;
            runtime.group.add(beam);
        }
    }

    const borderColorHex = theme.key === 'paper_staff' ? '#1e293b' : '#f8fafc';

    // 2. 选中编制并悬停可行动敌/友区（或路线 A 战术微地块）时绘制战术预览箭头
    const hasTileHoverPreview = Boolean(
        hoveredTargetPreview?.activeTarget
        && hoveredTargetPreview?.fromTileId
        && hoveredTargetPreview?.toTileId
        && hoveredTargetPreview.fromTileId !== hoveredTargetPreview.toTileId
        && tilesById[hoveredTargetPreview.fromTileId]
        && tilesById[hoveredTargetPreview.toTileId],
    );
    if (hasTileHoverPreview) {
        const srcTile = tilesById[hoveredTargetPreview.fromTileId];
        const dstTile = tilesById[hoveredTargetPreview.toTileId];
        const isHostile = Boolean(hoveredTargetPreview.activeTarget.isHostile);
        const y1 = tileElevById[dstTile.id] ?? regionElevById[dstTile.stateId] ?? 0.65;
        const baseCol = isHostile ? theme.assaultArrow : theme.moveArrow;
        const hlCol = isHostile ? theme.assaultHighlight : '#e0f2fe';
        const previewTileIds = resolveHexGroundRouteTileIds({
            explicitTileIds: hoveredTargetPreview.activeTarget.routeTileIds,
            originTileId: srcTile.id,
            targetTileId: dstTile.id,
            factionId: tacticalTiles?.ownerByTileId?.[srcTile.id] || null,
            campaignMap,
            tacticalTiles,
            allowHostileTarget: isHostile,
        }) || [srcTile.id, dstTile.id];
        const hexWps = mapTileIdsToWaypoints(previewTileIds, tilesById, tileElevById, regionElevById);
        const { arrowGeo, routeLengthWorld, headStartU, waypointWorldPts } = buildGroundedPathfindingArrowGeometry(hexWps, {
            shaftHalfW: isHostile ? 0.21 : 0.16,
            headHalfW: isHostile ? 0.60 : 0.46,
            headLenWorld: isHostile ? 1.32 : 1.15,
            trimStartWorld: 0.48,
            trimEndWorld: 0.42,
            groundOffset: 0.095,
        });
        const mat = createArrowMaterial(
            baseCol,
            hlCol,
            borderColorHex,
            1,
            0.88,
            isHostile ? INDICATOR_MODES.ASSAULT : INDICATOR_MODES.MOVE,
            { routeLength: routeLengthWorld, headStart: headStartU },
        );
        const arrowMesh = new THREE.Mesh(arrowGeo, mat);
        arrowMesh.renderOrder = 20;
        runtime.group.add(arrowMesh);
        const wpNodes = buildRouteWaypointNodes(waypointWorldPts, baseCol, borderColorHex);
        if (wpNodes) runtime.group.add(wpNodes);
        runtime.animatedMaterials.push({ mat, missionId: null, bornAtSec: elapsedSec - 0.16 });
        const [dx, , dz] = planeToWorld(dstTile.planeX, dstTile.planeY, y1);
        const ret = buildTargetReticle(dx, y1, dz, baseCol, isHostile);
        ret.scale.setScalar(0.68);
        runtime.animatedReticles.push(ret);
        runtime.group.add(ret);
    } else if (hoveredTargetPreview?.fromTerritoryId && hoveredTargetPreview?.toTerritoryId && hoveredTargetPreview?.activeTarget && hoveredTargetPreview.fromTerritoryId !== hoveredTargetPreview.toTerritoryId) {
        const src = regionsById[hoveredTargetPreview.fromTerritoryId];
        const dst = regionsById[hoveredTargetPreview.toTerritoryId];
        if (src && dst) {
            const isHostile = hoveredTargetPreview.activeTarget.isHostile;
            const previewMissionType = hoveredTargetPreview.activeTarget.missionType || (isHostile ? 'ASSAULT_TERRITORY' : 'MOVE_TO_TERRITORY');
            const isAirPreview = previewMissionType === 'AIR_SORTIE';
            const isNavalPreview = previewMissionType === 'NAVAL_OPERATION';
            const isAmphPreview = previewMissionType === 'AMPHIBIOUS_ASSAULT';
            const y0 = regionElevById[src.id] ?? 0.65;
            const y1 = regionElevById[dst.id] ?? 0.65;
            const previewMode = isAirPreview
                ? INDICATOR_MODES.AIR_SORTIE
                : (isNavalPreview
                    ? INDICATOR_MODES.NAVAL_OP
                    : (isAmphPreview
                        ? INDICATOR_MODES.AMPHIBIOUS
                        : (isHostile ? INDICATOR_MODES.ASSAULT : INDICATOR_MODES.MOVE)));
            const baseCol = isAirPreview
                ? '#0284c7'
                : (isNavalPreview
                    ? '#0e7490'
                    : (isAmphPreview ? '#e11d48' : (isHostile ? theme.assaultArrow : theme.moveArrow)));
            const hlCol = isAirPreview
                ? '#7dd3fc'
                : (isNavalPreview ? '#67e8f9' : (isAmphPreview ? '#fda4af' : (isHostile ? theme.assaultHighlight : '#e0f2fe')));

            if (previewMode === INDICATOR_MODES.MOVE) {
                // 部队移动预览改为贴地寻路路线箭头，清晰展现绕行敌占区的实际路线
                const previewFactionId = territories?.[src.id]?.owner || null;
                const previewRouteIds = resolveFriendlyGroundRouteIds(
                    hoveredTargetPreview.activeTarget.routeTerritoryIds,
                    src.id,
                    dst.id,
                    previewFactionId,
                    campaignMap,
                    territories,
                );
                const routeWps = mapRouteIdsToWaypoints(previewRouteIds, regionsById, regionElevById);
                const { arrowGeo, routeLengthWorld, headStartU, waypointWorldPts } = buildGroundedPathfindingArrowGeometry(routeWps, {
                    shaftHalfW: 0.17,
                    headHalfW: 0.54,
                    headLenWorld: 1.38,
                    trimStartWorld: 1.05,
                    trimEndWorld: 1.15,
                    groundOffset: 0.095,
                });
                const mat = createArrowMaterial(baseCol, hlCol, borderColorHex, 1, 0.88, INDICATOR_MODES.MOVE, {
                    routeLength: routeLengthWorld,
                    headStart: headStartU,
                });
                const arrowMesh = new THREE.Mesh(arrowGeo, mat);
                arrowMesh.renderOrder = 20;
                runtime.group.add(arrowMesh);
                const wpNodes = buildRouteWaypointNodes(waypointWorldPts, baseCol, borderColorHex);
                if (wpNodes) runtime.group.add(wpNodes);
                runtime.animatedMaterials.push({ mat, missionId: null, bornAtSec: elapsedSec - 0.16 });
            } else {
                const { arrowGeo, shadowGeo } = build3dBeveledArrowGeometry(
                    [src.planeX, src.planeY],
                    [dst.planeX, dst.planeY],
                    y0,
                    y1,
                    isAirPreview
                        ? { bend: 0.14, arcLift: 3.8, tailHalfW: 0.12, neckHalfW: 0.18, headHalfW: 0.56, headSplit: 0.78, shape: 'standard' }
                        : (isNavalPreview
                            ? { bend: pickPreferredSeaRouteBend(campaignMap, src.id, dst.id, 0.16), arcLift: 0.65, tailHalfW: 0.13, neckHalfW: 0.20, headHalfW: 0.58, headSplit: 0.76, shape: 'standard' }
                            : { bend: isAmphPreview ? pickPreferredSeaRouteBend(campaignMap, src.id, dst.id, 0.14) : 0.11, arcLift: isAmphPreview ? 1.15 : 0.22, tailHalfW: 0.20, neckHalfW: 0.36, headHalfW: 1.05, headSplit: 0.68, shape: 'spearhead' }),
                );
                const mat = createArrowMaterial(baseCol, hlCol, borderColorHex, 1, 0.78, previewMode);
                const arrowMesh = new THREE.Mesh(arrowGeo, mat);
                arrowMesh.renderOrder = 20;
                const shadowMesh = new THREE.Mesh(shadowGeo, new THREE.MeshBasicMaterial({
                    color: 0x000000,
                    transparent: true,
                    opacity: 0.10,
                    depthWrite: false,
                }));
                shadowMesh.renderOrder = 1;
                runtime.group.add(shadowMesh, arrowMesh);
                runtime.animatedMaterials.push({ mat, missionId: null, bornAtSec: elapsedSec - 0.16 });
            }

            const [dx, , dz] = planeToWorld(dst.planeX, dst.planeY, y1);
            const ret = buildTargetReticle(dx, y1, dz, baseCol, isHostile || isAirPreview || isNavalPreview || isAmphPreview);
            runtime.animatedReticles.push(ret);
            runtime.group.add(ret);
        }
    }

    drawActiveOrderIndicators({ items, regionsById, tileElevById, regionElevById, factions, runtime, elapsedSec, tilesById, campaignMap, tacticalTiles, theme, borderColorHex, sandbox, territories });

    // 4. 战区制空圈 (CAP/CAS 3D 战机盘旋) 与 战区制海/封锁圈 (近海 3D 舰艇巡弋)
    const airControlByTid = sandbox?.theaterControl?.airByTerritoryId || {};
    Object.entries(airControlByTid)
        .filter(([tid, ctrl]) => ctrl && ctrl.factionId && regionsById[tid])
        .slice(0, 8)
        .forEach(([tid, ctrl], idx) => {
            const reg = regionsById[tid];
            const yReg = regionElevById[reg.id] ?? getTerrainElevation(reg);
            const [wx, , wz] = planeToWorld(reg.planeX, reg.planeY, yReg);
            const isCas = ctrl.mode === 'cas';
            const fColor = factions?.[ctrl.factionId]?.color || (isCas ? '#f97316' : '#38bdf8');
            runtime._spawnOrbitPatrolActor?.({
                kindLabel: isCas ? 'cas_orbit_aircraft' : 'cap_orbit_aircraft',
                wx,
                wy: yReg,
                wz,
                radius: 1.05,
                altitude: 1.35,
                colorHex: isCas ? '#fb923c' : '#38bdf8',
                accentHex: fColor,
                speed: isCas ? 1.45 : 1.72,
                phase: idx * 1.1,
                size: 0.19,
                shape: 'aircraft',
            });
        });

    const seaControlByTid = sandbox?.theaterControl?.seaByTerritoryId || {};
    Object.entries(seaControlByTid)
        .filter(([tid, ctrl]) => ctrl && ctrl.factionId && regionsById[tid])
        .slice(0, 8)
        .forEach(([tid, ctrl], idx) => {
            const reg = regionsById[tid];
            const yReg = regionElevById[reg.id] ?? getTerrainElevation(reg);
            const [wx, , wz] = planeToWorld(reg.planeX, reg.planeY, yReg);
            const isBlockade = ctrl.mode === 'blockade';
            const fColor = factions?.[ctrl.factionId]?.color || (isBlockade ? '#6366f1' : '#06b6d4');
            runtime._spawnOrbitPatrolActor?.({
                kindLabel: isBlockade ? 'blockade_patrol_ship' : 'sea_patrol_ship',
                wx,
                wy: yReg,
                wz,
                radius: 1.28,
                altitude: 0.20,
                colorHex: isBlockade ? '#818cf8' : '#22d3ee',
                accentHex: fColor,
                speed: 0.85,
                phase: idx * 1.3 + 0.5,
                size: 0.21,
                shape: 'ship',
            });
        });
}
