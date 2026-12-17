/**
 * @file supplyLineRules.js
 * @description 补给线连通判定（陆路 + 沿海海港/制海海上补给线）与部队随军补给缓冲机制（防止登陆战与刚夺取飞地瞬间触发断补减益）。
 *              零循环依赖：仅依赖 mapUtils.js，避免与 airNavalMission.js / formationApRules.js 形成环引用。
 */

import { getAdjacentTerritories } from './mapUtils.js';
import { isRailEntryIntact } from './tactical/tacticalRailNetwork.js';

export const FIELD_SUPPLY_MAX = 100;
export const FIELD_SUPPLY_LOW_THRESHOLD = 35;
export const FIELD_SUPPLY_REFILL_PER_TICK = 40;
export const FIELD_SUPPLY_IDLE_DRAIN_PER_TICK = 16;
export const FIELD_SUPPLY_CONTESTED_DRAIN_PER_TICK = 25;
export const FIELD_SUPPLY_COMBAT_STEP_DRAIN_PER_SEC = 1.6;

export function hasNavalBaseFacility(territory) {
    return (Number(territory?.naval_bases) || 0) > 0
        || (Number(territory?.facilities?.navalBase) || 0) > 0;
}

export function isTerritoryCoastFlag(state, territoryId) {
    if (!territoryId) return false;
    const t = state?.territories?.[territoryId];
    const reg = state?.campaignMap?.regionsById?.[territoryId];
    if (typeof t?.isCoast === 'boolean') return t.isCoast;
    if (typeof reg?.isCoast === 'boolean') return reg.isCoast;
    return hasNavalBaseFacility(t);
}

export function isSeaSupplyPortBlocked(state, territoryId, factionId, nowMs = null) {
    if (!territoryId || !factionId) return false;
    const entry = state?.totalWarSandbox?.theaterControl?.seaByTerritoryId?.[territoryId];
    if (!entry || !entry.factionId || entry.factionId === factionId) return false;
    const simNow = Number.isFinite(nowMs) ? nowMs : (Number(state?.simulationTimeMs) || 0);
    if (Number.isFinite(entry.expiresAtMs) && simNow > entry.expiresAtMs) return false;
    const mission = entry.mission || entry.mode;
    return mission === 'blockade' || mission === 'sea_control';
}

export function hasFriendlySeaControlAtTerritory(state, territoryId, factionId, nowMs = null) {
    if (!territoryId || !factionId) return false;
    const entry = state?.totalWarSandbox?.theaterControl?.seaByTerritoryId?.[territoryId];
    if (!entry || entry.factionId !== factionId) return false;
    const simNow = Number.isFinite(nowMs) ? nowMs : (Number(state?.simulationTimeMs) || 0);
    if (Number.isFinite(entry.expiresAtMs) && simNow > entry.expiresAtMs) return false;
    const mission = entry.mission || entry.mode;
    return mission === 'sea_control' || mission === 'shore_bombardment';
}

export function hasFriendlyStationedFleet(state, territoryId, factionId) {
    if (!territoryId || !factionId) return false;
    const sandbox = state?.totalWarSandbox;
    const ids = sandbox?.entities?.byTerritoryId?.[territoryId] || [];
    return ids.some((eid) => {
        const e = sandbox?.entities?.byId?.[eid];
        if (!e || e.factionId !== factionId || e.state === 'dead' || (e.hp ?? 1) <= 0) return false;
        return e.type === 'warship' || e.metadata?.formationBranch === 'naval_fleet';
    });
}

function getNeighbors(territoryId, adjacencyById = null) {
    if (adjacencyById && Array.isArray(adjacencyById[territoryId])) {
        return adjacencyById[territoryId];
    }
    return getAdjacentTerritories(territoryId);
}

export function computeFactionSupplyNetworkSnapshot(state, factionId, nowMs = null) {
    const landConnectedIds = new Set();
    const seaConnectedIds = new Set();
    const allConnectedIds = new Set();
    const territories = state?.territories || {};
    if (!factionId) {
        return { landConnectedIds, seaConnectedIds, allConnectedIds, capitalId: null };
    }

    const hasFactionHold = (t) => Boolean(t && (t.owner === factionId || Number(t.partitionByFactionId?.[factionId]) > 0.01));
    const owned = Object.values(territories).filter(hasFactionHold);
    if (owned.length === 0) {
        return { landConnectedIds, seaConnectedIds, allConnectedIds, capitalId: null };
    }

    const capital = owned.find((t) => Boolean(t.is_capital && t.owner === factionId)) || null;
    if (!capital) {
        owned.forEach((t) => {
            landConnectedIds.add(t.id);
            allConnectedIds.add(t.id);
        });
        return { landConnectedIds, seaConnectedIds, allConnectedIds, capitalId: null };
    }

    const adjacencyById = state?.campaignMap?.adjacencyById || null;
    const simNow = Number.isFinite(nowMs) ? nowMs : (Number(state?.simulationTimeMs) || 0);

    // 六角格战术微地块模式：严格依赖已建成的完好铁路网 + 铁路枢纽末梢短途接驳（1 格 / 补给站 2 格）+ 未封锁海港
    const tilesById = state?.campaignMap?.tilesById || null;
    const tileAdj = state?.campaignMap?.tileAdjacencyById || null;
    const ownerByTileId = state?.tacticalTiles?.ownerByTileId || null;
    if (tilesById && tileAdj && ownerByTileId && Object.keys(ownerByTileId).length > 0) {
        const regionsById = state.campaignMap.regionsById || {};
        const railByTileId = state?.tacticalTiles?.railByTileId || null;
        const depotByTileId = state?.tacticalTiles?.depotByTileId || {};
        const combatByTileId = state?.tacticalTiles?.combatByTileId || {};
        const useRailDrivenSupply = Boolean(railByTileId && Object.keys(railByTileId).length > 0);
        const isFriendlyTile = (tid) => ownerByTileId[tid] === factionId;
        const capReg = regionsById[capital.id];
        const capTileSeeds = (capReg?.tileIds || []).filter(isFriendlyTile);
        const capHubTid = capReg?.hubTileId && isFriendlyTile(capReg.hubTileId) ? capReg.hubTileId : capTileSeeds[0];

        if (capTileSeeds.length > 0) {
            const reachableLandTiles = new Set();
            const railDirectTiles = new Set();

            if (useRailDrivenSupply) {
                // Phase 1: 沿首都枢纽出发的完好己方建成铁轨 BFS
                const railQueue = [];
                for (let i = 0; i < capTileSeeds.length; i += 1) {
                    const tid = capTileSeeds[i];
                    reachableLandTiles.add(tid);
                    if (isRailEntryIntact(railByTileId[tid])) {
                        railDirectTiles.add(tid);
                        railQueue.push(tid);
                    }
                }
                for (let qHead = 0; qHead < railQueue.length; qHead += 1) {
                    const curTid = railQueue[qHead];
                    const nbs = tileAdj[curTid] || [];
                    for (let i = 0; i < nbs.length; i += 1) {
                        const nbTid = nbs[i];
                        if (railDirectTiles.has(nbTid) || !isFriendlyTile(nbTid)) continue;
                        if (!isRailEntryIntact(railByTileId[nbTid]) || combatByTileId[nbTid]) continue;
                        railDirectTiles.add(nbTid);
                        reachableLandTiles.add(nbTid);
                        railQueue.push(nbTid);
                    }
                }
                // Phase 2: 铁路站 / 首都末梢野战卡车短途辐射（普通铁路格 1 格；前沿补给站或首都核心格 2 格）
                const feederSeeds = new Set([...railDirectTiles, ...(capHubTid ? [capHubTid] : capTileSeeds)]);
                const bestRem = new Map();
                const fQueue = [];
                feederSeeds.forEach((sid) => {
                    const r = ((Number(depotByTileId[sid]) || 0) > 0 || sid === capHubTid) ? 2 : 1;
                    bestRem.set(sid, r);
                    fQueue.push(sid);
                });
                for (let qHead = 0; qHead < fQueue.length; qHead += 1) {
                    const curTid = fQueue[qHead];
                    const rem = bestRem.get(curTid) || 0;
                    if (rem <= 0) continue;
                    const nbs = tileAdj[curTid] || [];
                    for (let i = 0; i < nbs.length; i += 1) {
                        const nbTid = nbs[i];
                        if (!isFriendlyTile(nbTid)) continue;
                        const nextRem = rem - 1;
                        if ((bestRem.get(nbTid) ?? -1) >= nextRem) continue;
                        bestRem.set(nbTid, nextRem);
                        reachableLandTiles.add(nbTid);
                        if (nextRem > 0) fQueue.push(nbTid);
                    }
                }
            } else {
                const tileQueue = [...capTileSeeds];
                capTileSeeds.forEach((tid) => reachableLandTiles.add(tid));
                for (let qHead = 0; qHead < tileQueue.length; qHead += 1) {
                    const curTid = tileQueue[qHead];
                    const nbs = tileAdj[curTid] || [];
                    for (let i = 0; i < nbs.length; i += 1) {
                        const nbTid = nbs[i];
                        if (reachableLandTiles.has(nbTid) || !isFriendlyTile(nbTid)) continue;
                        reachableLandTiles.add(nbTid);
                        tileQueue.push(nbTid);
                    }
                }
            }

            reachableLandTiles.forEach((tid) => {
                const sId = tilesById[tid]?.stateId;
                if (sId && hasFactionHold(territories[sId])) {
                    landConnectedIds.add(sId);
                    allConnectedIds.add(sId);
                }
            });

            // 本土六角格陆路/铁路网是否存在未封锁沿海海港/首都海口/驻泊舰队
            let capitalHasSeaOutlet = false;
            for (const tid of reachableLandTiles) {
                const tile = tilesById[tid];
                if (!tile?.isCoast) continue;
                const t = territories[tile.stateId];
                if (!t || isSeaSupplyPortBlocked(state, t.id, factionId, simNow)) continue;
                if (hasNavalBaseFacility(t) || t.is_capital || hasFriendlyStationedFleet(state, t.id, factionId)) {
                    capitalHasSeaOutlet = true;
                    break;
                }
            }

            if (capitalHasSeaOutlet) {
                const portSeeds = [];
                const allTileIds = Object.keys(ownerByTileId);
                for (let i = 0; i < allTileIds.length; i += 1) {
                    const tid = allTileIds[i];
                    if (!isFriendlyTile(tid) || reachableLandTiles.has(tid)) continue;
                    const tile = tilesById[tid];
                    const ct = tile?.stateId ? territories[tile.stateId] : null;
                    if (
                        tile?.isCoast
                        && ct
                        && !isSeaSupplyPortBlocked(state, ct.id, factionId, simNow)
                        && (hasNavalBaseFacility(ct) || hasFriendlySeaControlAtTerritory(state, ct.id, factionId, simNow))
                    ) {
                        portSeeds.push(tid);
                    }
                }
                if (portSeeds.length > 0) {
                    const seaReached = new Set(portSeeds);
                    if (useRailDrivenSupply) {
                        const sRailQ = [];
                        portSeeds.forEach((pid) => {
                            if (isRailEntryIntact(railByTileId[pid])) sRailQ.push(pid);
                        });
                        const sRailSet = new Set(sRailQ);
                        for (let h = 0; h < sRailQ.length; h += 1) {
                            const cur = sRailQ[h];
                            const nbs = tileAdj[cur] || [];
                            for (let k = 0; k < nbs.length; k += 1) {
                                const nb = nbs[k];
                                if (sRailSet.has(nb) || !isFriendlyTile(nb) || !isRailEntryIntact(railByTileId[nb]) || combatByTileId[nb]) continue;
                                sRailSet.add(nb);
                                seaReached.add(nb);
                                sRailQ.push(nb);
                            }
                        }
                        const sFeedQ = [...seaReached];
                        const sRem = new Map();
                        seaReached.forEach((sid) => sRem.set(sid, (Number(depotByTileId[sid]) || 0) > 0 ? 2 : 1));
                        for (let h = 0; h < sFeedQ.length; h += 1) {
                            const cur = sFeedQ[h];
                            const r = sRem.get(cur) || 0;
                            if (r <= 0) continue;
                            const nbs = tileAdj[cur] || [];
                            for (let k = 0; k < nbs.length; k += 1) {
                                const nb = nbs[k];
                                if (!isFriendlyTile(nb) || (sRem.get(nb) ?? -1) >= r - 1) continue;
                                sRem.set(nb, r - 1);
                                seaReached.add(nb);
                                if (r - 1 > 0) sFeedQ.push(nb);
                            }
                        }
                    } else {
                        const sQ = [...portSeeds];
                        for (let h = 0; h < sQ.length; h += 1) {
                            const cur = sQ[h];
                            const nbs = tileAdj[cur] || [];
                            for (let k = 0; k < nbs.length; k += 1) {
                                const nb = nbs[k];
                                if (!isFriendlyTile(nb) || reachableLandTiles.has(nb) || seaReached.has(nb)) continue;
                                seaReached.add(nb);
                                sQ.push(nb);
                            }
                        }
                    }
                    seaReached.forEach((tid) => {
                        const sId = tilesById[tid]?.stateId;
                        if (sId && hasFactionHold(territories[sId]) && !landConnectedIds.has(sId)) {
                            seaConnectedIds.add(sId);
                            allConnectedIds.add(sId);
                        }
                    });
                }
            }

            return {
                landConnectedIds,
                seaConnectedIds,
                allConnectedIds,
                railDirectTileIds: railDirectTiles,
                reachableTileIds: reachableLandTiles,
                capitalId: capital.id,
            };
        }
    }

    // 1. 从首都沿己方（含和平分治共管）陆地相邻省份做 BFS 连通分析
    const queue = [capital.id];
    landConnectedIds.add(capital.id);
    allConnectedIds.add(capital.id);
    while (queue.length > 0) {
        const curId = queue.shift();
        const neighbors = getNeighbors(curId, adjacencyById);
        for (const neighborId of neighbors) {
            const nt = territories[neighborId];
            if (!hasFactionHold(nt) || landConnectedIds.has(neighborId)) continue;
            landConnectedIds.add(neighborId);
            allConnectedIds.add(neighborId);
            queue.push(neighborId);
        }
    }

    // 2. 本土补给网是否存在未遭封锁的沿海出海口（军港 / 沿海首都 / 驻泊舰队）
    let capitalHasSeaOutlet = false;
    for (const tid of landConnectedIds) {
        const t = territories[tid];
        if (!t || !isTerritoryCoastFlag(state, tid)) continue;
        if (isSeaSupplyPortBlocked(state, tid, factionId, simNow)) continue;
        if (hasNavalBaseFacility(t) || t.is_capital || hasFriendlyStationedFleet(state, tid, factionId)) {
            capitalHasSeaOutlet = true;
            break;
        }
    }

    if (!capitalHasSeaOutlet) {
        return { landConnectedIds, seaConnectedIds, allConnectedIds, capitalId: capital.id };
    }

    // 3. 将未与首都陆路相连的海外飞地/登陆滩头按陆地连通分量分组，只要某分组拥有未被封锁的沿海港口或制海权登陆点即可接入海上补给网
    const visitedDisconnected = new Set();
    for (const t of owned) {
        if (landConnectedIds.has(t.id) || visitedDisconnected.has(t.id)) continue;
        const component = [];
        const compQueue = [t.id];
        visitedDisconnected.add(t.id);
        let hasValidSeaPort = false;

        while (compQueue.length > 0) {
            const cid = compQueue.shift();
            component.push(cid);
            const ct = territories[cid];
            if (
                ct
                && isTerritoryCoastFlag(state, cid)
                && !isSeaSupplyPortBlocked(state, cid, factionId, simNow)
                && (hasNavalBaseFacility(ct) || hasFriendlySeaControlAtTerritory(state, cid, factionId, simNow))
            ) {
                hasValidSeaPort = true;
            }
            const neighbors = getNeighbors(cid, adjacencyById);
            for (const neighborId of neighbors) {
                const nt = territories[neighborId];
                if (!hasFactionHold(nt) || landConnectedIds.has(neighborId) || visitedDisconnected.has(neighborId)) {
                    continue;
                }
                visitedDisconnected.add(neighborId);
                compQueue.push(neighborId);
            }
        }

        if (hasValidSeaPort) {
            component.forEach((cid) => {
                seaConnectedIds.add(cid);
                allConnectedIds.add(cid);
            });
        }
    }

    return { landConnectedIds, seaConnectedIds, allConnectedIds, capitalId: capital.id };
}

export function resolveTerritoryFieldSupplyState(territory) {
    const lineDisconnected = territory?.supply_line_connected === false;
    const rawField = Number(territory?.field_supply);
    const fieldSupply = Number.isFinite(rawField)
        ? Math.max(0, Math.min(FIELD_SUPPLY_MAX, rawField))
        : null;
    const isCutOff = Boolean(territory?.is_supplied === false);
    const runningOnFieldSupply = Boolean(lineDisconnected && !isCutOff && fieldSupply !== null && fieldSupply > 0);
    const isLowFieldSupply = Boolean(runningOnFieldSupply && fieldSupply < FIELD_SUPPLY_LOW_THRESHOLD);
    const supplySource = territory?.supply_source
        || (isCutOff ? 'none' : (runningOnFieldSupply ? 'field' : 'land'));
    return {
        lineDisconnected,
        fieldSupply,
        runningOnFieldSupply,
        isLowFieldSupply,
        isCutOff,
        supplySource,
    };
}

export function readEntityFieldSupply(entity, fallbackTerritory = null) {
    const metaVal = Number(entity?.metadata?.fieldSupply);
    if (Number.isFinite(metaVal)) {
        return Math.max(0, Math.min(FIELD_SUPPLY_MAX, metaVal));
    }
    const terVal = Number(fallbackTerritory?.field_supply);
    if (Number.isFinite(terVal)) {
        return Math.max(0, Math.min(FIELD_SUPPLY_MAX, terVal));
    }
    if (fallbackTerritory?.is_supplied === false) {
        return 0;
    }
    return FIELD_SUPPLY_MAX;
}

export function inheritCapturedTerritoryFieldSupply(state, targetTerritory, mission = null) {
    if (!targetTerritory || Object.isFrozen(targetTerritory)) return;
    const sandbox = state?.totalWarSandbox;
    const srcId = mission?.sourceTerritoryIds?.[0] ?? null;
    const srcT = srcId ? state?.territories?.[srcId] : null;
    const assignedIds = Array.isArray(mission?.assignedEntityIds) ? mission.assignedEntityIds : [];
    const liveAssigned = assignedIds
        .map((id) => sandbox?.entities?.byId?.[id])
        .filter((e) => e && e.state !== 'dead');

    let carried;
    if (liveAssigned.length > 0) {
        const sum = liveAssigned.reduce((acc, e) => acc + readEntityFieldSupply(e, srcT), 0);
        carried = sum / liveAssigned.length;
    } else if (srcT) {
        const srcField = Number(srcT.field_supply);
        carried = Number.isFinite(srcField)
            ? srcField
            : (srcT.is_supplied === false ? 0 : FIELD_SUPPLY_MAX);
    } else {
        carried = FIELD_SUPPLY_MAX;
    }

    if (mission?.type === 'AMPHIBIOUS_ASSAULT' && (!srcT || srcT.is_supplied !== false)) {
        carried = Math.max(85, carried);
    }

    const nextField = Math.max(0, Math.min(FIELD_SUPPLY_MAX, Math.round(carried)));
    targetTerritory.field_supply = nextField;
    targetTerritory.is_supplied = nextField > 0;
    targetTerritory.supply_source = nextField > 0 ? 'field' : 'none';
    if (nextField > 0 && (Number(targetTerritory.supply) || 0) <= 0) {
        targetTerritory.supply = Math.max(40, Math.round(nextField));
    }
    if ((Number(targetTerritory.supply_load_ratio) || 0) >= 1.9) {
        targetTerritory.supply_load_ratio = 0.85;
    }
    targetTerritory.has_supply_shortage = false;
    targetTerritory.supply_shortage_severity = 0;
}

export function drainTerritoryFieldSupply(territory, amount = 0) {
    if (!territory || Object.isFrozen(territory) || territory.supply_line_connected !== false) {
        return;
    }
    const prev = Number.isFinite(Number(territory.field_supply)) ? Number(territory.field_supply) : 0;
    const next = Math.max(0, Math.round((prev - Math.max(0, Number(amount) || 0)) * 10) / 10);
    territory.field_supply = next;
    if (next <= 0) {
        territory.field_supply = 0;
        territory.is_supplied = false;
        territory.supply_source = 'none';
        territory.supply_load_ratio = 2.0;
        territory.supply_shortage_severity = 1.0;
        territory.has_supply_shortage = true;
        territory.supply = 0;
    } else {
        territory.is_supplied = true;
        territory.supply_source = 'field';
    }
}
