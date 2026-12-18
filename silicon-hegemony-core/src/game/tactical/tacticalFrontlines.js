/**
 * @file tacticalFrontlines.js
 * @description 细粒度战线拓扑提取、集团军多角度自动分兵布防与侧翼包抄/合围修正：
 *              直接解决多角度进攻兵力调配、战线自动分段、侧翼钳击加成与河道/工事/包围判定。
 */

import { getAlliedFactionIds, isAtWar } from '../diplomacySystem.js';
import { getTerrainProfile } from '../constants.js';
import {
    getTileOwner,
    hasTacticalTileMap,
    isImpassableObstacleTile,
    isTileControlledByFactionOrAlly,
} from './tacticalTileState.js';
import { findFriendlyTilePath, isLiveGroundFormationEntity } from './tacticalTilePathfinding.js';

/**
 * 提取某势力当前所有接敌/拓展前沿战线（按连通边界聚簇为独立战线段落）。
 */
export function extractFactionFrontlines(state, factionId, {
    targetFactionId = null,
    targetStateId = null,
    includeNeutral = true,
} = {}) {
    if (!hasTacticalTileMap(state) || !factionId) return [];
    const { tileBorders = [], tilesById = {} } = state.campaignMap;
    const allies = getAlliedFactionIds(state, factionId);
    const frontierEdges = [];

    for (let i = 0; i < tileBorders.length; i += 1) {
        const b = tileBorders[i];
        const lFriendly = isTileControlledByFactionOrAlly(state, b.leftId, factionId, allies);
        const rFriendly = isTileControlledByFactionOrAlly(state, b.rightId, factionId, allies);
        if (lFriendly === rFriendly) continue;

        const ownTileId = lFriendly ? b.leftId : b.rightId;
        const enemyTileId = lFriendly ? b.rightId : b.leftId;
        const enemyOwner = getTileOwner(state, enemyTileId);
        const enemyTile = tilesById[enemyTileId];
        if (!enemyTile || isImpassableObstacleTile(enemyTile) || isImpassableObstacleTile(tilesById[ownTileId])) continue;

        if (targetStateId && enemyTile.stateId !== targetStateId) continue;
        if (targetFactionId && enemyOwner !== targetFactionId) continue;

        if (enemyOwner) {
            if (!isAtWar(state, factionId, enemyOwner)) continue;
        } else if (!includeNeutral) {
            continue;
        }

        frontierEdges.push({
            ownTileId,
            enemyTileId,
            enemyOwner,
            enemyStateId: enemyTile.stateId,
            isRiver: Boolean(b.isRiver),
            a: b.a,
            b: b.b,
        });
    }

    if (frontierEdges.length === 0) return [];

    // 按 ownTileId 邻接性把前沿线段聚簇成若干连续战线
    const adj = state.campaignMap.tileAdjacencyById || {};
    const edgeIdxByOwnTile = new Map();
    frontierEdges.forEach((edge, idx) => {
        if (!edgeIdxByOwnTile.has(edge.ownTileId)) edgeIdxByOwnTile.set(edge.ownTileId, []);
        edgeIdxByOwnTile.get(edge.ownTileId).push(idx);
    });

    const visited = new Uint8Array(frontierEdges.length);
    const frontlines = [];

    for (let i = 0; i < frontierEdges.length; i += 1) {
        if (visited[i]) continue;
        const queue = [i];
        visited[i] = 1;
        const ownTileSet = new Set();
        const enemyTileSet = new Set();
        const enemyFactionSet = new Set();
        const segments = [];

        while (queue.length > 0) {
            const idx = queue.shift();
            const edge = frontierEdges[idx];
            ownTileSet.add(edge.ownTileId);
            enemyTileSet.add(edge.enemyTileId);
            if (edge.enemyOwner) enemyFactionSet.add(edge.enemyOwner);
            segments.push(edge);

            const expandTiles = [edge.ownTileId, ...(adj[edge.ownTileId] || [])];
            for (let t = 0; t < expandTiles.length; t += 1) {
                const indices = edgeIdxByOwnTile.get(expandTiles[t]);
                if (!indices) continue;
                for (let k = 0; k < indices.length; k += 1) {
                    const nextIdx = indices[k];
                    if (!visited[nextIdx]) {
                        visited[nextIdx] = 1;
                        queue.push(nextIdx);
                    }
                }
            }
        }

        frontlines.push({
            id: `frontline:${factionId}:${frontlines.length + 1}`,
            factionId,
            ownTileIds: [...ownTileSet],
            enemyTileIds: [...enemyTileSet],
            enemyFactionIds: [...enemyFactionSet],
            segments,
        });
    }

    frontlines.sort((a, b) => b.segments.length - a.segments.length);
    return frontlines;
}

/**
 * 统计驻扎在指定微地块上的某方敌对活体陆军战斗力权重。
 */
export function estimateTileDefenderWeight(state, tileId, attackerFactionId) {
    const entitiesById = state?.totalWarSandbox?.entities?.byId || {};
    const allies = new Set(getAlliedFactionIds(state, attackerFactionId));
    let weight = 0;
    let count = 0;
    for (const id in entitiesById) {
        if (!Object.hasOwn(entitiesById, id)) continue;
        const e = entitiesById[id];
        if (!isLiveGroundFormationEntity(e) || e.tileId !== tileId) continue;
        if (e.factionId === attackerFactionId || (e.factionId && allies.has(e.factionId))) continue;
        const hpRatio = Math.max(0.1, (Number(e.hp) || 1) / Math.max(1, Number(e.maxHp) || 1));
        weight += ((Number(e.metadata?.representedCount) || 5000) / 5000) * hpRatio;
        count += 1;
    }
    return { weight, count };
}

/**
 * 多角度集团军战线自动分兵算法：
 * 给定多支选中的编队与目标行政省/目标微地块，
 * 自动找出面向目标的所有合法接敌进攻口（stagingTileId -> targetTileId），
 * 按“距离最近 + 敌防权重均衡 + 多方向钳击优先”把各师自然分配到不同战线口同步展开推进！
 */
export function allocateFormationsAcrossFrontline(state, factionId, formationIds = [], {
    targetStateId = null,
    targetTileId = null,
    enemyFactionId = null,
} = {}) {
    if (!hasTacticalTileMap(state) || !factionId) return [];
    const { tilesById = {}, tileAdjacencyById = {}, regionsById = {} } = state.campaignMap;
    const allies = getAlliedFactionIds(state, factionId);
    const entitiesById = state?.totalWarSandbox?.entities?.byId || {};

    const formations = formationIds
        .map((id) => entitiesById[id])
        .filter((e) => isLiveGroundFormationEntity(e) && e.factionId === factionId && e.tileId);
    if (formations.length === 0) return [];

    const resolvedStateId = targetStateId || (targetTileId ? tilesById[targetTileId]?.stateId : null);

    // 收集目标微地块集合：目标省内所有非己方且可合法进攻（中立或交战、且非山脉障碍）的微地块
    const candidateTargetTiles = new Set();
    if (targetTileId && tilesById[targetTileId] && !isImpassableObstacleTile(tilesById[targetTileId])) {
        const o = getTileOwner(state, targetTileId);
        if (!isTileControlledByFactionOrAlly(state, targetTileId, factionId, allies) && (!o || isAtWar(state, factionId, o))) {
            candidateTargetTiles.add(targetTileId);
        }
    }
    if (resolvedStateId && regionsById[resolvedStateId]) {
        (regionsById[resolvedStateId].tileIds || []).forEach((tid) => {
            if (isImpassableObstacleTile(tilesById[tid])) return;
            const o = getTileOwner(state, tid);
            if (isTileControlledByFactionOrAlly(state, tid, factionId, allies)) return;
            if (o && !isAtWar(state, factionId, o)) return;
            if (enemyFactionId && o && o !== enemyFactionId) return;
            candidateTargetTiles.add(tid);
        });
    }

    // 构建全部合法攻击轴 (stagingTileId -> targetTileId)
    const attackAxes = [];
    candidateTargetTiles.forEach((dstTid) => {
        const nbs = tileAdjacencyById[dstTid] || [];
        const defInfo = estimateTileDefenderWeight(state, dstTid, factionId);
        nbs.forEach((srcTid) => {
            if (!isTileControlledByFactionOrAlly(state, srcTid, factionId, allies)) return;
            attackAxes.push({
                stagingTileId: srcTid,
                targetTileId: dstTid,
                defenderWeight: defInfo.weight,
                assignedCount: 0,
            });
        });
    });

    // 若目标省暂未与己方直接接壤，找离目标最近的己方前沿格作为行军突破口
    if (attackAxes.length === 0 && targetTileId && tilesById[targetTileId]) {
        const dst = tilesById[targetTileId];
        const frontlines = extractFactionFrontlines(state, factionId, {
            targetFactionId: enemyFactionId,
            includeNeutral: true,
        });
        const allSegs = frontlines.flatMap((fl) => fl.segments);
        allSegs.sort((a, b) => {
            const ta = tilesById[a.enemyTileId];
            const tb = tilesById[b.enemyTileId];
            const da = ta ? Math.hypot(ta.planeX - dst.planeX, ta.planeY - dst.planeY) : 9;
            const db = tb ? Math.hypot(tb.planeX - dst.planeX, tb.planeY - dst.planeY) : 9;
            return da - db;
        });
        allSegs.slice(0, Math.max(3, formations.length)).forEach((seg) => {
            attackAxes.push({
                stagingTileId: seg.ownTileId,
                targetTileId: seg.enemyTileId,
                defenderWeight: estimateTileDefenderWeight(state, seg.enemyTileId, factionId).weight,
                assignedCount: 0,
            });
        });
    }

    if (attackAxes.length === 0) return [];

    // 贪心均衡分派：优先让每支部队走最短路到达不同进攻口，形成天然多方向钳击战线
    const usedStagingCount = new Map();
    const usedTargetCount = new Map();
    const assignments = [];

    for (let i = 0; i < formations.length; i += 1) {
        const unit = formations[i];
        const uTile = tilesById[unit.tileId];
        if (!uTile) continue;

        let bestAxis = null;
        let bestPath = null;
        let bestScore = Infinity;

        for (let k = 0; k < attackAxes.length; k += 1) {
            const axis = attackAxes[k];
            const sTile = tilesById[axis.stagingTileId];
            if (!sTile) continue;
            const path = findFriendlyTilePath(state, unit.tileId, axis.stagingTileId, factionId, {
                alliedIds: allies,
                maxSteps: 48,
            });
            if (!path) continue;

            const hops = path.length - 1;
            const stagingLoad = usedStagingCount.get(axis.stagingTileId) || 0;
            const targetLoad = usedTargetCount.get(axis.targetTileId) || 0;
            // 重防格允许 2 支编队合力主攻，轻防格优先分散覆盖更多战线缺口
            const desiredWeight = Math.max(1, Math.ceil(axis.defenderWeight));
            const overloadPenalty = stagingLoad * 2.4 + Math.max(0, targetLoad - desiredWeight + 1) * 1.8;
            const priorityBonus = axis.targetTileId === targetTileId ? -0.9 : 0;
            const score = hops * 0.85 + overloadPenalty + priorityBonus;

            if (score < bestScore) {
                bestScore = score;
                bestAxis = axis;
                bestPath = path;
            }
        }

        if (bestAxis && bestPath) {
            bestAxis.assignedCount += 1;
            usedStagingCount.set(bestAxis.stagingTileId, (usedStagingCount.get(bestAxis.stagingTileId) || 0) + 1);
            usedTargetCount.set(bestAxis.targetTileId, (usedTargetCount.get(bestAxis.targetTileId) || 0) + 1);
            assignments.push({
                formationId: unit.id,
                fromTileId: unit.tileId,
                stagingTileId: bestAxis.stagingTileId,
                targetTileId: bestAxis.targetTileId,
                targetStateId: resolvedStateId || tilesById[bestAxis.targetTileId]?.stateId || null,
                pathToStaging: bestPath,
            });
        }
    }

    return assignments;
}

/**
 * 计算单格攻防的多角度钳击加成、断补包围惩罚、江河渡河惩罚与战术工事防御加成。
 */
export function computeTacticalBattleModifiers(state, targetTileId, attackerFactionId, sourceTileIds = []) {
    const tile = state?.campaignMap?.tilesById?.[targetTileId];
    const tt = state?.tacticalTiles;
    const terrain = getTerrainProfile(tile?.terrain || 'PLAINS');
    const uniqueSources = [...new Set((sourceTileIds || []).filter(Boolean))];

    // 1. 多角度钳击加成：>=2 个不同邻接微地块同时进攻，每多 1 个方向 +15%，最高 +45%
    const flankDirections = Math.max(1, uniqueSources.length);
    const flankingMult = 1 + Math.min(0.45, (flankDirections - 1) * 0.15);

    // 2. 包围断补惩罚：目标格处于合围孤岛时，守军战力 -40%
    const isEncircled = Array.isArray(tt?.encircledTileIds) && tt.encircledTileIds.includes(targetTileId);
    const encirclementDefMult = isEncircled ? 0.60 : 1.0;

    // 3. 跨河强渡惩罚：若全部进攻轴均跨越江河，攻方 -18%
    const tileBorders = state?.campaignMap?.tileBorders || [];
    let allCrossRiver = uniqueSources.length > 0;
    for (let i = 0; i < uniqueSources.length; i += 1) {
        const src = uniqueSources[i];
        const pk = src < targetTileId ? `${src}|${targetTileId}` : `${targetTileId}|${src}`;
        const border = tileBorders.find((b) => b.pairKey === pk);
        if (!border?.isRiver) {
            allCrossRiver = false;
            break;
        }
    }
    const riverAttackMult = allCrossRiver ? 0.82 : 1.0;

    // 4. 微地块战术工事防线（0..3 级，每级 +20% 防御）
    const fortLevel = Math.max(0, Math.min(3, Number(tt?.fortByTileId?.[targetTileId]) || 0));
    const fortDefMult = 1 + fortLevel * 0.20;

    return {
        flankDirections,
        flankingMult,
        isEncircled,
        encirclementDefMult,
        allCrossRiver,
        riverAttackMult,
        fortLevel,
        fortDefMult,
        terrainAttackMult: terrain.attack_mod ?? 1.0,
        terrainDefenseMult: terrain.defend_mod ?? 1.0,
        attackerTotalMult: Number((flankingMult * riverAttackMult * (terrain.attack_mod ?? 1.0)).toFixed(3)),
        defenderTotalMult: Number((encirclementDefMult * fortDefMult * (terrain.defend_mod ?? 1.0)).toFixed(3)),
    };
}
