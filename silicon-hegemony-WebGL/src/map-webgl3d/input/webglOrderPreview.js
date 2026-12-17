import { isAirFormation, isNavalFormation } from '@silicon-hegemony/core/game/formations/formationCatalog.js';
import { canShareTerritoryAccess, getAlliedFactionIds } from '@silicon-hegemony/core/game/diplomacySystem.js';
import { isImpassableObstacleTile, isTileControlledByFactionOrAlly } from '@silicon-hegemony/core/game/tactical/tacticalTileState.js';
import { computeRouteRailCoverage } from '@silicon-hegemony/core/game/tactical/tacticalRailNetwork.js';
import { evaluateFormationCombatReadiness, resolveFormationMissionApCost } from '@silicon-hegemony/core/game/formations/formationApRules.js';
import {
    isTerritoryCoastal,
    isWithinAirRange,
    isWithinAmphibiousRange,
    isWithinNavalRange,
    territoryHasNavalBaseOrFleet,
} from '@silicon-hegemony/core/game/missions/airNavalMission.js';
import { findFriendlyLandPath } from '@silicon-hegemony/core/game/mapUtils.js';

export function buildHoverOrderPreview(runtime, formation) {
    const campaignMap = runtime.state.data?.campaignMap;
    const territories = runtime.state.data?.territories || {};
    const tacticalTiles = runtime.state.data?.tacticalTiles || null;
    const totalWarSandbox = runtime.state.data?.totalWarSandbox;
    const simLite = {
        campaignMap,
        tacticalTiles,
        territories,
        factions: runtime.state.data?.factions || {},
        diplomaticTies: runtime.state.data?.diplomaticTies || {},
        coalitionTarget: runtime.state.data?.coalitionTarget || null,
        totalWarSandbox,
    };

    // 路线 A 战术微地块悬停可达高亮（严格沿六角格逐格 BFS，计算完整 hex tilePath 供 3D 贴地折线箭头预览）
    if (
        runtime.isTacticalTileMesh
        && tacticalTiles?.ownerByTileId
        && formation?.tileId
        && campaignMap?.tilesById?.[formation.tileId]
        && !isAirFormation(formation)
        && !isNavalFormation(formation)
    ) {
        const alliedIds = getAlliedFactionIds(simLite, formation.factionId);
        const tileAdj = campaignMap.tileAdjacencyById || {};
        const isEn = runtime.state.language === 'en';
        const reachableTargets = [];
        const visited = new Set([formation.tileId]);
        const parentByTileId = new Map([[formation.tileId, null]]);
        const queue = [[formation.tileId, 0]];
        let head = 0;

        const buildTilePath = (endTid) => {
            const path = [];
            let cur = endTid;
            while (cur !== null && cur !== undefined) {
                path.unshift(cur);
                cur = parentByTileId.get(cur) ?? null;
            }
            return path;
        };

        while (head < queue.length) {
            const [curTid, dist] = queue[head];
            head += 1;
            const nbs = tileAdj[curTid] || [];
            for (let i = 0; i < nbs.length; i += 1) {
                const nbTid = nbs[i];
                if (visited.has(nbTid)) continue;
                // 山脉地块为不可通行障碍，悬停可达集合严格排除，强制绕山寻路
                if (isImpassableObstacleTile(campaignMap.tilesById[nbTid])) continue;
                const friendly = isTileControlledByFactionOrAlly(simLite, nbTid, formation.factionId, alliedIds);
                if (friendly) {
                    visited.add(nbTid);
                    parentByTileId.set(nbTid, curTid);
                    const tilePath = buildTilePath(nbTid);
                    const railCov = computeRouteRailCoverage(simLite, tilePath, formation.factionId);
                    const railSuffix = railCov.isRailCorridor
                        ? (isEn ? ` · Rail ${railCov.speedMult}x (-50% AP)` : ` · 铁路快运 ${railCov.speedMult}x · 省50%AP`)
                        : '';
                    reachableTargets.push({
                        tileId: nbTid,
                        territoryId: campaignMap.tilesById[nbTid]?.stateId || null,
                        missionType: 'MOVE_TO_TILE',
                        isHostile: false,
                        routeTileIds: tilePath,
                        apCost: railCov.apCost,
                        label: isEn ? `Hex March (${dist + 1} hex)${railSuffix}` : `机动 · ${dist + 1}格${railSuffix}`,
                    });
                    if (dist < 20) queue.push([nbTid, dist + 1]);
                } else if (dist <= 10) {
                    // 支持直接突击紧邻敌/中立格，或沿己方六角格接敌后发起突击（悬停即显示完整六角格接敌+进攻折线）
                    visited.add(nbTid);
                    parentByTileId.set(nbTid, curTid);
                    const tilePath = buildTilePath(nbTid);
                    const hopTag = dist > 0 ? (isEn ? ` (${dist + 1} hex)` : ` · ${dist + 1}格接敌`) : '';
                    reachableTargets.push({
                        tileId: nbTid,
                        territoryId: campaignMap.tilesById[nbTid]?.stateId || null,
                        missionType: runtime.state.frontlineOrderMode ? 'FRONTLINE_ADVANCE' : 'ASSAULT_TILE',
                        isHostile: true,
                        routeTileIds: tilePath,
                        apCost: 0,
                        label: runtime.state.frontlineOrderMode
                            ? (isEn ? `Frontline Advance${hopTag}` : `战线多路推进${hopTag}`)
                            : (isEn ? `Assault Hex${hopTag}` : `六角格突击${hopTag}`),
                    });
                }
            }
        }
        const hoveredTid = runtime.state.hoveredTileId;
        const activeTarget = reachableTargets.find((item) => item.tileId === hoveredTid) || null;
        return {
            fromTerritoryId: formation.territoryId,
            toTerritoryId: runtime.state.hoveredTerritoryId,
            fromTileId: formation.tileId,
            toTileId: hoveredTid,
            reachableTargets,
            activeTarget,
        };
    }
    const alliedIds = getAlliedFactionIds(simLite, formation.factionId);
    const fromId = formation.territoryId;
    const fromT = territories[fromId];
    const neighbors = campaignMap?.adjacencyById?.[fromId] || [];
    const readiness = evaluateFormationCombatReadiness(formation);
    const isEn = runtime.state.language === 'en';

    let candidateTargets = [];
    if (isAirFormation(formation)) {
        candidateTargets = Object.keys(territories)
            .filter((tid) => tid !== fromId && isWithinAirRange(simLite, fromId, tid, formation))
            .map((tid) => ({ id: tid, missionType: 'AIR_SORTIE' }));
    } else if (isNavalFormation(formation)) {
        if (isTerritoryCoastal(simLite, fromId)) {
            candidateTargets = Object.keys(territories)
                .filter((tid) => tid !== fromId && isTerritoryCoastal(simLite, tid) && isWithinNavalRange(simLite, fromId, tid))
                .map((tid) => ({ id: tid, missionType: 'NAVAL_OPERATION' }));
        }
    } else {
        const landIds = new Set(neighbors);
        candidateTargets = neighbors.map((nbId) => {
            const isFriendlyAccess = canShareTerritoryAccess(simLite, formation.factionId, territories[nbId]);
            return {
                id: nbId,
                missionType: isFriendlyAccess ? 'MOVE_TO_TERRITORY' : 'ASSAULT_TERRITORY',
                routeTerritoryIds: isFriendlyAccess ? [fromId, nbId] : null,
            };
        });
        // 允许地面部队沿己方与同盟国连通陆路进行多格寻路调动与协防增援（自动绕开敌占区），悬停即显示完整贴地绕行路径预览
        const adjMap = campaignMap?.adjacencyById || {};
        if (canShareTerritoryAccess(simLite, formation.factionId, territories[fromId])) {
            const bfsQueue = [fromId];
            const visitedFriendly = new Set([fromId]);
            let head = 0;
            while (head < bfsQueue.length) {
                const curId = bfsQueue[head];
                head += 1;
                const nextIds = adjMap[curId] || [];
                for (let i = 0; i < nextIds.length; i += 1) {
                    const nextId = nextIds[i];
                    if (visitedFriendly.has(nextId)) continue;
                    if (!canShareTerritoryAccess(simLite, formation.factionId, territories[nextId])) continue;
                    visitedFriendly.add(nextId);
                    bfsQueue.push(nextId);
                    if (!landIds.has(nextId)) {
                        const routePath = findFriendlyLandPath(
                            fromId,
                            nextId,
                            formation.factionId,
                            territories,
                            adjMap,
                            { campaignMap, alliedFactionIds: alliedIds },
                        );
                        if (routePath && routePath.length >= 2) {
                            candidateTargets.push({
                                id: nextId,
                                missionType: 'MOVE_TO_TERRITORY',
                                routeTerritoryIds: routePath,
                            });
                        }
                    }
                }
            }
        }
        if (territoryHasNavalBaseOrFleet(simLite, formation.factionId, fromId)) {
            Object.keys(territories).forEach((tid) => {
                if (
                    tid !== fromId
                    && !landIds.has(tid)
                    && !canShareTerritoryAccess(simLite, formation.factionId, territories[tid]?.owner)
                    && isTerritoryCoastal(simLite, tid)
                    && isWithinAmphibiousRange(simLite, fromId, tid)
                ) {
                    candidateTargets.push({ id: tid, missionType: 'AMPHIBIOUS_ASSAULT' });
                }
            });
        }
    }

    const reachableTargets = candidateTargets.map(({ id: nbId, missionType, routeTerritoryIds = null }) => {
        const toT = territories[nbId];
        const isFriendlyAccess = canShareTerritoryAccess(simLite, formation.factionId, toT);
        const isAllyTile = isFriendlyAccess && toT?.owner !== formation.factionId && !(Number(toT?.partitionByFactionId?.[formation.factionId]) > 0.01);
        const isHostile = !isFriendlyAccess;
        const { apCost, durationMultiplier, reasonTags } = resolveFormationMissionApCost({
            missionType,
            fromTerritory: fromT,
            toTerritory: toT,
            formation,
            campaignMap,
        });
        let verb;
        if (missionType === 'AIR_SORTIE') {
            verb = isEn ? 'Air Sortie' : '空军出击';
        } else if (missionType === 'NAVAL_OPERATION') {
            verb = isEn ? 'Naval Op' : '海军行动';
        } else if (missionType === 'AMPHIBIOUS_ASSAULT') {
            verb = isEn ? 'Amphibious' : '两栖登陆';
        } else if (isAllyTile) {
            verb = isEn ? 'Reinforce Ally' : '协防盟友';
        } else {
            verb = isHostile ? (isEn ? 'Assault' : '突击') : (isEn ? 'Move' : '机动');
        }
        const hopCount = Array.isArray(routeTerritoryIds) && routeTerritoryIds.length >= 2
            ? routeTerritoryIds.length - 1
            : 1;
        const hopTag = missionType === 'MOVE_TO_TERRITORY' && hopCount > 1
            ? (isEn ? ` · ${hopCount} Hops` : `·${hopCount}步寻路`)
            : '';
        const terrainTag = reasonTags.includes('river')
            ? (isEn ? ' · River' : '·渡河')
            : (reasonTags.includes('rail')
                ? (isEn ? ' · Rail' : '·铁路提速')
                : (durationMultiplier > 1.15 && missionType !== 'AMPHIBIOUS_ASSAULT' ? (isEn ? ' · Mountain' : '·山地缓进') : ''));
        let label = `${verb} -${apCost} AP${hopTag}${terrainTag}`;
        if (readiness.ap < apCost) {
            label = isEn
                ? `Low AP (Need ${apCost} / Have ${Math.floor(readiness.ap)})`
                : `机动不足 (需 ${apCost} / 余 ${Math.floor(readiness.ap)})`;
        } else if ((isHostile || missionType === 'AMPHIBIOUS_ASSAULT') && missionType !== 'AIR_SORTIE' && missionType !== 'NAVAL_OPERATION' && readiness.isShattered) {
            label = isEn
                ? `${verb} -${apCost} AP · Battered (High Risk)`
                : `${verb} -${apCost} AP · 残编高危(强攻易覆灭)`;
        }
        return {
            territoryId: nbId,
            missionType,
            isHostile: isHostile || missionType === 'AIR_SORTIE' || missionType === 'NAVAL_OPERATION',
            routeTerritoryIds,
            apCost,
            label,
        };
    });

    const hoveredId = runtime.state.hoveredTerritoryId;
    const activeTarget = reachableTargets.find((t) => t.territoryId === hoveredId) || null;
    return {
        fromTerritoryId: fromId,
        toTerritoryId: hoveredId,
        reachableTargets,
        activeTarget,
    };
}
