import { resolveAllContestedOccupations, resolvePartitionedOccupations } from '@silicon-hegemony/core/strategic/strategicMapFrontMath.js';
import { getTerrainElevation, parseHexRgb255 } from '../webglSandtableLayout.js';

export const NEUTRAL_THEATER_KEY = '__neutral__';

export function collectActiveRegionFronts({frontline, sandbox, motionState, territories, factions}) {
    const occByTerritory = sandbox?.occupation?.byTerritoryId || {};
    const missionsById = sandbox?.missions?.byId || {};
    const regionsById = frontline.campaignMap?.regionsById || {};

    // 0. 外提活跃突击任务映射与多攻方前线索引（O(M + F) 单次遍历，支持同省多势力同时推进）
    const assaultSourcesByTargetInvader = new Map();
    const assaultInvadersByTarget = new Map();
    for (const missionId in missionsById) {
        if (!Object.hasOwn(missionsById, missionId)) continue;
        const m = missionsById[missionId];
        if (
            m
            && (m.type === 'ASSAULT_TERRITORY' || m.type === 'AMPHIBIOUS_ASSAULT')
            && (m.status === 'running' || m.status === 'preparing')
            && m.targetTerritoryId
            && m.factionId
        ) {
            const key = `${m.targetTerritoryId}|${m.factionId}`;
            let bucket = assaultSourcesByTargetInvader.get(key);
            if (!bucket) {
                bucket = new Set();
                assaultSourcesByTargetInvader.set(key, bucket);
            }
            let invSet = assaultInvadersByTarget.get(m.targetTerritoryId);
            if (!invSet) {
                invSet = new Set();
                assaultInvadersByTarget.set(m.targetTerritoryId, invSet);
            }
            invSet.add(m.factionId);
            const srcs = m.sourceTerritoryIds;
            if (Array.isArray(srcs)) {
                for (let si = 0; si < srcs.length; si += 1) {
                    if (srcs[si]) bucket.add(srcs[si]);
                }
            }
        }
    }

    const frontsByRegionId = new Map();
    if (motionState?.frontsByKey instanceof Map) {
        motionState.frontsByKey.forEach((fObj, compositeKey) => {
            if (!fObj || !fObj.invaderId) return;
            const tid = fObj.territoryId || String(compositeKey).split('|')[0];
            if (!tid) return;
            let mapForRegion = frontsByRegionId.get(tid);
            if (!mapForRegion) {
                mapForRegion = new Map();
                frontsByRegionId.set(tid, mapForRegion);
            }
            mapForRegion.set(fObj.invaderId, fObj);
        });
    } else if (motionState?.fronts instanceof Map) {
        motionState.fronts.forEach((fObj, tid) => {
            if (!fObj || !fObj.invaderId) return;
            let mapForRegion = frontsByRegionId.get(tid);
            if (!mapForRegion) {
                mapForRegion = new Map();
                frontsByRegionId.set(tid, mapForRegion);
            }
            mapForRegion.set(fObj.invaderId, fObj);
        });
    }

    // 1. 收集所有当前有活跃推进/拉锯的省份条目（同省最多同时保留 2 个主要攻方前线）
    const activeEntries = [];
    const activePairsSet = new Set();
    const entryCountByRIdx = frontline._entryCountByRIdx;
    entryCountByRIdx.fill(0);

    for (let rIdx = 0; rIdx < frontline.regionIds.length; rIdx += 1) {
        const id = frontline.regionIds[rIdx];
        const t = territories[id];
        const ownerId = t?.owner || null;
        const occ = occByTerritory[id];
        const regionFronts = frontsByRegionId.get(id) || null;
        const occList = resolveAllContestedOccupations(occ, ownerId);
        const occByInvader = new Map();
        for (let oi = 0; oi < occList.length; oi += 1) {
            occByInvader.set(occList[oi].invaderId, occList[oi]);
        }

        const candidateInvaders = new Set();
        if (regionFronts) {
            regionFronts.forEach((_, invId) => candidateInvaders.add(invId));
        }
        occByInvader.forEach((_, invId) => candidateInvaders.add(invId));
        const liveInvSet = assaultInvadersByTarget.get(id);
        if (liveInvSet) {
            liveInvSet.forEach((invId) => candidateInvaders.add(invId));
        }
        const rankedCandidates = [];
        candidateInvaders.forEach((invaderId) => {
            if (!invaderId || (ownerId && invaderId === ownerId)) return;
            const front = regionFronts?.get(invaderId) || null;
            const contested = occByInvader.get(invaderId) || null;
            const rawRatio = front ? (front.visualRatio ?? front.ratio) : (contested ? contested.ratio : 0);
            if (rawRatio <= 0.015 || rawRatio >= 0.995) return;

            const liveAssaultSources = assaultSourcesByTargetInvader.get(`${id}|${invaderId}`);
            const hasLiveAssaultMission = Boolean(liveAssaultSources);
            const isActiveCombat = Boolean(front ? front.hasActiveCombat : hasLiveAssaultMission);
            rankedCandidates.push({
                invaderId,
                front,
                contested,
                rawRatio,
                liveAssaultSources,
                isActiveCombat,
            });
        });

        if (rankedCandidates.length === 0) {
            // 检查和平分治领土（非交火态）：按实控占比收录全部共管势力，绘制纯净实色分治区块与和平国界线
            const partitionedList = resolvePartitionedOccupations(occ, t);
            if (partitionedList.length < 2) continue;
            const keptPart = partitionedList.slice(0, 4);
            const elev = frontline.regionElevById[id] ?? getTerrainElevation(regionsById[id]);
            for (let rank = 0; rank < keptPart.length; rank += 1) {
                const part = keptPart[rank];
                const sourceIndices = [];
                (part.sourceTerritoryIds || []).forEach((sId) => {
                    const sIdx = frontline.regionIndexById.get(sId);
                    if (Number.isInteger(sIdx) && sIdx !== rIdx && !sourceIndices.includes(sIdx)) {
                        sourceIndices.push(sIdx);
                    }
                });
                // 若历史记录缺失出发省，自动沿邻接表补齐该共管方相邻本土作为推进方向锚点
                if (sourceIndices.length === 0 && frontline._neighborsByRIdx[rIdx]) {
                    frontline._neighborsByRIdx[rIdx].forEach((nbIdx) => {
                        const nbT = territories[frontline.regionIds[nbIdx]];
                        if (nbT && (nbT.owner === part.factionId || Number(nbT.partitionByFactionId?.[part.factionId]) > 0.01)) {
                            sourceIndices.push(nbIdx);
                        }
                    });
                }
                const invHex = factions[part.factionId]?.color || '#dc2626';
                entryCountByRIdx[rIdx] += 1;
                activeEntries.push({
                    id,
                    rIdx,
                    invaderRank: rank,
                    sourceIndices,
                    invaderId: part.factionId,
                    ownerId: null,
                    isPartitioned: true,
                    isActiveCombat: false,
                    ratio: Math.max(0.02, Math.min(0.98, part.share)),
                    sectorRatios: part.sectorRatios,
                    sectorAssignments: null,
                    cohesion: 1,
                    momentum: 0,
                    trend: 'holding',
                    intensity: 0.10,
                    invaderRgb: parseHexRgb255(invHex),
                    defenderRgb: [0, 0, 0],
                    elev,
                });
            }
            continue;
        }
        rankedCandidates.sort((a, b) => {
            if (b.isActiveCombat !== a.isActiveCombat) return (b.isActiveCombat ? 1 : 0) - (a.isActiveCombat ? 1 : 0);
            return b.rawRatio - a.rawRatio || String(a.invaderId).localeCompare(String(b.invaderId));
        });

        const kept = rankedCandidates.slice(0, 4);
        const defenderHex = (ownerId && factions[ownerId]?.color) || '#2f5d8a';
        const defenderRgb = parseHexRgb255(defenderHex);
        const elev = frontline.regionElevById[id] ?? getTerrainElevation(regionsById[id]);

        for (let rank = 0; rank < kept.length; rank += 1) {
            const cand = kept[rank];
            const { invaderId, front, contested, rawRatio, liveAssaultSources, isActiveCombat } = cand;

            const sourceIds = new Set();
            const primarySrc = front?.sourceTerritoryId || contested?.sourceTerritoryId || occ?.frontSourceByFactionId?.[invaderId];
            if (primarySrc) sourceIds.add(primarySrc);
            const multiOccSources = occ?.frontSourcesByFactionId?.[invaderId] || contested?.sourceTerritoryIds;
            if (Array.isArray(multiOccSources)) {
                for (let ms = 0; ms < multiOccSources.length; ms += 1) {
                    if (multiOccSources[ms]) sourceIds.add(multiOccSources[ms]);
                }
            }
            if (Array.isArray(front?.sourceTerritoryIds)) {
                for (let fs = 0; fs < front.sourceTerritoryIds.length; fs += 1) {
                    if (front.sourceTerritoryIds[fs]) sourceIds.add(front.sourceTerritoryIds[fs]);
                }
            }
            if (liveAssaultSources) {
                liveAssaultSources.forEach((sId) => sourceIds.add(sId));
            }

            const sourceIndices = [];
            sourceIds.forEach((sId) => {
                const sIdx = frontline.regionIndexById.get(sId);
                if (Number.isInteger(sIdx) && sIdx !== rIdx) {
                    sourceIndices.push(sIdx);
                    const a = Math.min(rIdx, sIdx);
                    const b = Math.max(rIdx, sIdx);
                    activePairsSet.add(`${a}:${b}`);
                }
            });

            const cohesion = front ? front.cohesion : (contested ? contested.cohesion : 1);
            const momentum = isActiveCombat ? (front?.momentum ?? contested?.frontMomentum ?? 0.25) : 0;
            const trend = isActiveCombat
                ? (front?.trend || contested?.frontTrend || (momentum < -0.08 ? 'pushed_back' : (Math.abs(momentum) < 0.08 ? 'stalemate' : 'advancing')))
                : 'holding';
            const intensity = isActiveCombat ? (front?.intensity ?? Math.max(0.35, contested?.resistanceIntensity || 0.45)) : 0;
            const invaderHex = factions[invaderId]?.color || front?.invaderColor || '#dc2626';

            const rawSectorRatios = front?.visualSectorRatios
                || front?.sectorRatios
                || contested?.sectorRatios
                || occ?.frontSectorsByFactionId?.[invaderId]
                || null;
            const sectorRatios = Array.isArray(rawSectorRatios) && rawSectorRatios.length >= 2
                ? rawSectorRatios.map((sv) => Math.max(0.018, Math.min(0.985, Number(sv) || rawRatio)))
                : null;
            const sectorAssignments = front?.sectorAssignments
                || contested?.sectorAssignments
                || occ?.frontSectorAssignmentsByFactionId?.[invaderId]
                || null;

            entryCountByRIdx[rIdx] += 1;
            activeEntries.push({
                id,
                rIdx,
                invaderRank: rank,
                sourceIndices,
                invaderId,
                ownerId,
                isPartitioned: false,
                isActiveCombat,
                ratio: Math.max(0.018, Math.min(0.985, rawRatio)),
                sectorRatios,
                sectorAssignments,
                cohesion,
                momentum,
                trend,
                intensity,
                invaderRgb: parseHexRgb255(invaderHex),
                defenderRgb,
                elev,
            });
        }
    }

    // 1.25 对冲战线单线折叠兜底：若同一对直接接壤的敌对省份 (A <-> B) 恰好同时出现相向推进条目（A 攻入 B 且 B 攻入 A），
    // 绝不渲染双平行夹心条带，而是按净推进强度折叠为唯一一条主导战线（相邻不同省组合如 A1->C1 + C2->A2 不受影响，仍合成连续 S 形战线）
    if (activeEntries.length > 1) {
        const suppressed = new Uint8Array(activeEntries.length);
        for (let i = 0; i < activeEntries.length; i += 1) {
            if (suppressed[i]) continue;
            const e1 = activeEntries[i];
            if (!e1.ownerId || !e1.invaderId || e1.ownerId === e1.invaderId) continue;
            for (let j = i + 1; j < activeEntries.length; j += 1) {
                if (suppressed[j]) continue;
                const e2 = activeEntries[j];
                if (e1.rIdx === e2.rIdx) continue;
                if (e1.invaderId !== e2.ownerId || e1.ownerId !== e2.invaderId) continue;
                const e1FromE2 = e1.sourceIndices.includes(e2.rIdx);
                const e2FromE1 = e2.sourceIndices.includes(e1.rIdx);
                const isReciprocalHeadOn = (e1FromE2 && e2FromE1)
                    || (e1FromE2 && e2.sourceIndices.length === 0)
                    || (e2FromE1 && e1.sourceIndices.length === 0);
                if (!isReciprocalHeadOn) continue;

                const e1Score = e1.ratio + (e1.isActiveCombat ? 0.001 : 0);
                const e2Score = e2.ratio + (e2.isActiveCombat ? 0.001 : 0);
                const e1Wins = e1Score > e2Score || (e1Score === e2Score && e1.invaderId < e2.invaderId);
                const winner = e1Wins ? e1 : e2;
                const loser = e1Wins ? e2 : e1;
                const winnerIdx = e1Wins ? i : j;
                const loserIdx = e1Wins ? j : i;

                const loserOtherSources = loser.sourceIndices.filter((sIdx) => sIdx !== winner.rIdx);
                if (loserOtherSources.length > 0) {
                    // 败方还从其他非对冲邻省发起进攻：仅剥离对冲来源，保留其他方向战线
                    loser.sourceIndices = loserOtherSources;
                } else {
                    suppressed[loserIdx] = 1;
                    const netRatio = winner.ratio - loser.ratio;
                    if (netRatio < 0.02) {
                        // 双方净推进几乎相等：在省界正中僵持，交由静态交战边界绘制唯一清晰战线
                        suppressed[winnerIdx] = 1;
                        break;
                    }
                    const scale = netRatio / Math.max(0.02, winner.ratio);
                    winner.ratio = Math.max(0.02, Math.min(0.985, netRatio));
                    if (Array.isArray(winner.sectorRatios)) {
                        winner.sectorRatios = winner.sectorRatios.map((sv) => Math.max(0.018, Math.min(0.985, sv * scale)));
                    }
                }
            }
        }

        if (suppressed.some((v) => v === 1)) {
            const keptEntries = [];
            entryCountByRIdx.fill(0);
            activePairsSet.clear();
            for (let i = 0; i < activeEntries.length; i += 1) {
                if (suppressed[i]) continue;
                const e = activeEntries[i];
                e.invaderRank = entryCountByRIdx[e.rIdx];
                entryCountByRIdx[e.rIdx] += 1;
                e.sourceIndices.forEach((sIdx) => {
                    const a = Math.min(e.rIdx, sIdx);
                    const b = Math.max(e.rIdx, sIdx);
                    activePairsSet.add(`${a}:${b}`);
                });
                keptEntries.push(e);
            }
            activeEntries.length = 0;
            keptEntries.forEach((e) => activeEntries.push(e));
        }
    }
    return { activeEntries, activePairsSet, entryCountByRIdx };
}
