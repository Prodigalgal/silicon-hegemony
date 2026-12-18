/**
 * @file tacticalTileState.js
 * @description 路线 A 细粒度战术微地块主权状态管理器：
 *              1. 每个微地块 (Tactical Tile) 仅归属唯一实控势力（或中立 null），杜绝模糊占比与串色；
 *              2. 稀疏存储战术工事 (fortByTileId)、前线补给站 (depotByTileId)、野战防空 (airDefByTileId)
 *                 与正在交火的格子进度 (combatByTileId)，保持增量网络同步极小；
 *              3. 自动从微地块实控反推宏观行政大省 (Macro State) 归属、多方分治份额与包抄断补孤岛。
 */

import { getAlliedFactionIds } from '../diplomacySystem.js';
import { OCCUPATION_STATUSES, createOccupationState } from '../totalWarSandboxSchema.js';
import { pickHexTileAtPlane } from '../campaignMap/hexGridMath.js';
import { isImpassableObstacleTile, isMountainTerrain } from '../campaignMap/hexPathing.js';
import { isSeaSupplyPortBlocked } from '../supplyLineRules.js';
import { reassignCapitalIfLost } from '../combat/frontlineEvacuation.js';

export { isImpassableObstacleTile, isMountainTerrain };
import {
    createInitialRailNetwork,
    damageRailAtTile,
    isRailEntryIntact,
    rebuildRailEdges,
} from './tacticalRailNetwork.js';
import {
    buildTerritoryFacilitiesSnapshot,
    syncSettlementIndustryFromFacilities,
    syncTerritoryFieldsFromFacilities,
} from '../formations/territoryFacilities.js';
import { resolveBuildingTileSynergy } from '../terrainProductionBonuses.js';

export const MAX_BUILDINGS_PER_TILE = 2;
export const MAX_BUILDINGS_PER_HUB_TILE = 3;

export function getTileBuildingList(tacticalTiles, tileId) {
    if (!tacticalTiles?.buildingsByTileId || !tileId) return [];
    const list = tacticalTiles.buildingsByTileId[tileId];
    return Array.isArray(list) ? list : [];
}

/**
 * 统计单个微地块已占用的建筑槽位（铁路属于线性路网，不占用建筑槽位；同种建筑升级不重复占槽）。
 */
export function getTileBuildingSlotUsage(tacticalTiles, tileIdOrObj, tile = null) {
    const resolvedTile = tile || (tileIdOrObj && typeof tileIdOrObj === 'object' ? tileIdOrObj : null);
    const tileId = typeof tileIdOrObj === 'string' ? tileIdOrObj : resolvedTile?.id;
    const max = resolvedTile?.isHub ? MAX_BUILDINGS_PER_HUB_TILE : MAX_BUILDINGS_PER_TILE;
    if (!tacticalTiles || !tileId) return { used: 0, max, entries: [] };
    const entries = [];
    const rawList = getTileBuildingList(tacticalTiles, tileId);
    for (let i = 0; i < rawList.length; i += 1) {
        const b = rawList[i];
        // 主城 (main_city) 为行省开拓默认地标核心建筑，不占用普通工业/军事建造槽位
        if (b?.kind && b.kind !== 'main_city' && (Number(b.level) || 0) > 0) {
            entries.push({ kind: b.kind, level: Number(b.level) || 1 });
        }
    }
    const fortLv = Number(tacticalTiles.fortByTileId?.[tileId]) || 0;
    if (fortLv > 0) entries.push({ kind: 'fortification', level: fortLv });
    const depotLv = Number(tacticalTiles.depotByTileId?.[tileId]) || 0;
    if (depotLv > 0) entries.push({ kind: 'supply_depot', level: depotLv });
    const airDefLv = Number(tacticalTiles.airDefByTileId?.[tileId]) || 0;
    if (airDefLv > 0) entries.push({ kind: 'air_defense_site', level: airDefLv });
    return { used: entries.length, max, entries };
}

/**
 * 在省内按策略挑选最分散且未满槽的微地块，用于开局布放设施或宏观建造自动分散落地。
 */
export function pickSpreadTileForBuilding(campaignMap, tacticalTiles, stateId, kind, ownerId = null) {
    const reg = campaignMap?.regionsById?.[stateId];
    const tilesById = campaignMap?.tilesById || {};
    if (!reg || !Array.isArray(reg.tileIds) || reg.tileIds.length === 0) return null;
    const ownerMap = tacticalTiles?.ownerByTileId || {};
    const railMap = tacticalTiles?.railByTileId || {};
    const adj = campaignMap?.tileAdjacencyById || {};

    let candidates = reg.tileIds.filter((tid) => {
        const tile = tilesById[tid];
        if (!tile || isImpassableObstacleTile(tile)) return false;
        if (ownerId && ownerMap[tid] !== ownerId) return false;
        if (kind === 'naval_base' && !tile.isCoast) return false;
        return true;
    });
    if (candidates.length === 0) {
        candidates = reg.tileIds.filter((tid) => (
            Boolean(tilesById[tid])
            && !isImpassableObstacleTile(tilesById[tid])
            && (kind !== 'naval_base' || tilesById[tid].isCoast)
        ));
    }
    if (candidates.length === 0) return null;

    const scoreTile = (tid) => {
        const tile = tilesById[tid];
        const usage = getTileBuildingSlotUsage(tacticalTiles, tid, tile);
        const alreadyHasKind = usage.entries.some((e) => e.kind === kind);
        const isFull = usage.used >= usage.max && !alreadyHasKind;
        let score = (isFull ? -1000 : 0) - usage.used * 32;
        if (alreadyHasKind) score -= 18; // 尽量分摊到不同微地块，除非全满才升级同格
        const terrain = String(tile.terrain || 'PLAINS').toUpperCase();
        if (kind === 'naval_base') {
            score += tile.isCoast ? 40 : -500;
            if (!tile.isHub) score += 10;
        } else if (kind === 'airbase') {
            if (!tile.isHub) score += 16;
            if (terrain === 'PLAINS' || terrain === 'DESERT') score += 14;
            if (terrain === 'MOUNTAINS') score -= 16;
        } else if (kind === 'military_factory' || kind === 'civilian_factory') {
            if (!tile.isHub) score += 12;
            if (isRailEntryIntact(railMap[tid])) score += 10;
        } else if (kind === 'server_node') {
            if (tile.isHub || terrain === 'URBAN') score += 10;
        } else if (kind === 'missile_silo') {
            if (!tile.isHub) score += 18;
            if (terrain === 'MOUNTAINS' || terrain === 'FOREST') score += 12;
        } else if (kind === 'fortification') {
            const isBorder = (adj[tid] || []).some((nb) => tilesById[nb]?.stateId !== stateId);
            if (isBorder) score += 18;
        } else if (kind === 'supply_depot') {
            if (isRailEntryIntact(railMap[tid])) score += 18;
        }
        const terrainSynergy = resolveBuildingTileSynergy(tile, kind);
        if (terrainSynergy?.bonus) {
            score += Math.round(terrainSynergy.bonus * 75);
        }
        return score;
    };

    candidates.sort((a, b) => scoreTile(b) - scoreTile(a) || String(a).localeCompare(String(b)));
    return candidates[0] || null;
}

export function addOrUpgradeTileBuildingInMap(buildingsByTileId, tileId, kind, maxLevel = 3) {
    const curList = Array.isArray(buildingsByTileId[tileId]) ? buildingsByTileId[tileId].map((b) => ({ ...b })) : [];
    const idx = curList.findIndex((b) => b.kind === kind);
    if (idx >= 0) {
        const nextLv = Math.min(maxLevel, (Number(curList[idx].level) || 1) + 1);
        curList[idx] = { ...curList[idx], level: nextLv };
        buildingsByTileId[tileId] = curList;
        return nextLv;
    }
    curList.push({ kind, level: 1 });
    buildingsByTileId[tileId] = curList;
    return 1;
}

const TILE_SPATIAL_GRID_CACHE = new WeakMap();
const GRID_DIM = 24;

function pointInPolygon(px, py, polygon) {
    if (!Array.isArray(polygon) || polygon.length < 3) return false;
    let inside = false;
    for (let i = 0, j = polygon.length - 1; i < polygon.length; j = i, i += 1) {
        const xi = polygon[i][0];
        const yi = polygon[i][1];
        const xj = polygon[j][0];
        const yj = polygon[j][1];
        const intersects = ((yi > py) !== (yj > py))
            && (px < ((xj - xi) * (py - yi)) / ((yj - yi) || 1e-12) + xi);
        if (intersects) inside = !inside;
    }
    return inside;
}

function getTileSpatialIndex(campaignMap) {
    if (!campaignMap?.tilesById) return null;
    const cached = TILE_SPATIAL_GRID_CACHE.get(campaignMap);
    if (cached) return cached;

    const buckets = Array.from({ length: GRID_DIM * GRID_DIM }, () => []);
    const tiles = Object.values(campaignMap.tilesById);
    for (let i = 0; i < tiles.length; i += 1) {
        const tile = tiles[i];
        const poly = tile?.polygon;
        if (!Array.isArray(poly) || poly.length < 3) continue;
        let minX = 1;
        let maxX = 0;
        let minY = 1;
        let maxY = 0;
        for (let k = 0; k < poly.length; k += 1) {
            const [x, y] = poly[k];
            if (x < minX) minX = x;
            if (x > maxX) maxX = x;
            if (y < minY) minY = y;
            if (y > maxY) maxY = y;
        }
        const c0 = Math.max(0, Math.min(GRID_DIM - 1, Math.floor(minX * GRID_DIM)));
        const c1 = Math.max(0, Math.min(GRID_DIM - 1, Math.floor(maxX * GRID_DIM)));
        const r0 = Math.max(0, Math.min(GRID_DIM - 1, Math.floor(minY * GRID_DIM)));
        const r1 = Math.max(0, Math.min(GRID_DIM - 1, Math.floor(maxY * GRID_DIM)));
        for (let r = r0; r <= r1; r += 1) {
            for (let c = c0; c <= c1; c += 1) {
                buckets[r * GRID_DIM + c].push(tile);
            }
        }
    }

    const index = { buckets };
    TILE_SPATIAL_GRID_CACHE.set(campaignMap, index);
    return index;
}

/**
 * O(1) 网格加速的归一化平面坐标 -> 战术微地块查询。
 */
export function pickTileAtPlane(campaignMap, px, py) {
    if (!campaignMap?.tilesById || !Number.isFinite(px) || !Number.isFinite(py)) return null;
    if (campaignMap.hexGrid?.tileIdByHexKey) {
        const directHex = pickHexTileAtPlane(campaignMap, px, py);
        if (directHex) return directHex;
    }
    const index = getTileSpatialIndex(campaignMap);
    if (!index) return null;
    const c = Math.max(0, Math.min(GRID_DIM - 1, Math.floor(px * GRID_DIM)));
    const r = Math.max(0, Math.min(GRID_DIM - 1, Math.floor(py * GRID_DIM)));
    const list = index.buckets[r * GRID_DIM + c];
    for (let i = 0; i < list.length; i += 1) {
        const tile = list[i];
        if (pointInPolygon(px, py, tile.polygon)) {
            return tile;
        }
    }
    // 边缘极小容差回退：取同一格桶内距离中心最近的微地块
    let best = null;
    let bestD2 = 0.0018;
    for (let i = 0; i < list.length; i += 1) {
        const tile = list[i];
        const dx = tile.planeX - px;
        const dy = tile.planeY - py;
        const d2 = dx * dx + dy * dy;
        if (d2 < bestD2) {
            bestD2 = d2;
            best = tile;
        }
    }
    return best;
}

export function hasTacticalTileMap(state) {
    return Boolean(state?.campaignMap?.tilesById && state?.tacticalTiles?.ownerByTileId);
}

export function getTileOwner(state, tileId) {
    if (!tileId || !state?.tacticalTiles?.ownerByTileId) return null;
    return state.tacticalTiles.ownerByTileId[tileId] ?? null;
}

export function isTileControlledByFactionOrAlly(state, tileId, factionId, alliedIds = null) {
    if (!tileId || !factionId) return false;
    const owner = getTileOwner(state, tileId);
    if (!owner) return false;
    if (owner === factionId) return true;
    const allies = Array.isArray(alliedIds) ? alliedIds : getAlliedFactionIds(state, factionId);
    return allies.includes(owner);
}

/**
 * 依据初始行政大省归属构建细粒度战术微地块初始状态。
 */
export function createInitialTacticalTiles(campaignMap, territories = {}) {
    if (!campaignMap?.tilesById) return null;
    const ownerByTileId = {};
    const fortByTileId = {};
    const depotByTileId = {};
    const airDefByTileId = {};
    const buildingsByTileId = {};

    const tileIds = Array.isArray(campaignMap.tileIds)
        ? campaignMap.tileIds
        : Object.keys(campaignMap.tilesById);

    for (let i = 0; i < tileIds.length; i += 1) {
        const tid = tileIds[i];
        const tile = campaignMap.tilesById[tid];
        if (!tile) continue;
        // 山脉属于天然障碍地块，永不可占领归属任何势力
        if (isImpassableObstacleTile(tile)) {
            ownerByTileId[tid] = null;
            continue;
        }
        const stateT = territories[tile.stateId];
        const owner = stateT?.owner ?? null;
        ownerByTileId[tid] = owner;
    }

    const initialRail = createInitialRailNetwork(campaignMap, territories, ownerByTileId);
    const tempTt = {
        ownerByTileId,
        fortByTileId,
        depotByTileId,
        airDefByTileId,
        buildingsByTileId,
        railByTileId: initialRail.railByTileId,
    };

    // 将开局各行政省初始设施自动分散布防至不同微地块（不再全部扎堆省会单格）
    const regionsById = campaignMap.regionsById || {};
    Object.keys(regionsById).forEach((sid) => {
        const stateT = territories[sid];
        if (!stateT || !stateT.owner) return;
        const regObj = regionsById[sid];
        const hubTid = regObj?.hubTileId && !isImpassableObstacleTile(campaignMap.tilesById[regObj.hubTileId])
            ? regObj.hubTileId
            : (regObj?.tileIds || []).find((tid) => ownerByTileId[tid] === stateT.owner && !isImpassableObstacleTile(campaignMap.tilesById[tid]));
        if (hubTid) {
            addOrUpgradeTileBuildingInMap(buildingsByTileId, hubTid, 'main_city', 3);
        }
        const fac = buildTerritoryFacilitiesSnapshot(stateT);
        const placeDefense = (fieldMap, kind, count, maxLv) => {
            const total = Math.min(3, Math.max(0, Math.floor(Number(count) || 0)));
            for (let c = 0; c < total; c += 1) {
                const tid = pickSpreadTileForBuilding(campaignMap, tempTt, sid, kind, stateT.owner);
                if (!tid) break;
                fieldMap[tid] = Math.min(maxLv, (Number(fieldMap[tid]) || 0) + 1);
            }
        };
        const placeBuilding = (kind, count, maxLv) => {
            const total = Math.min(4, Math.max(0, Math.floor(Number(count) || 0)));
            for (let c = 0; c < total; c += 1) {
                const tid = pickSpreadTileForBuilding(campaignMap, tempTt, sid, kind, stateT.owner);
                if (!tid) break;
                addOrUpgradeTileBuildingInMap(buildingsByTileId, tid, kind, maxLv);
            }
        };
        placeBuilding('naval_base', fac.navalBase, 2);
        placeBuilding('airbase', fac.airbase, 2);
        placeBuilding('military_factory', fac.militaryFactory, 3);
        placeBuilding('civilian_factory', fac.civilianFactory, 3);
        placeBuilding('server_node', fac.serverNode, 3);
        placeBuilding('missile_silo', fac.missileSilo, 2);
        placeDefense(depotByTileId, 'supply_depot', fac.supplyDepot, 2);
        placeDefense(fortByTileId, 'fortification', fac.fortification, 3);
        placeDefense(airDefByTileId, 'air_defense_site', fac.airDefense, 2);
    });

    return {
        version: 1,
        revision: 1,
        ownerRevision: 1,
        structureRevision: 1,
        combatRevision: 1,
        railRevision: 1,
        ownerByTileId,
        fortByTileId,
        depotByTileId,
        airDefByTileId,
        buildingsByTileId,
        railByTileId: initialRail.railByTileId,
        railEdges: initialRail.railEdges,
        railTrains: [],
        lastTrainDispatchAtMs: 0,
        trainSeq: 1,
        pioneers: [],
        pioneerSeq: 1,
        foundedProvinceSeq: 1,
        combatByTileId: {},
        encircledTileIds: [],
        lastEncirclementRevision: 1,
    };
}

/**
 * 写时浅拷贝：确保 Redux 冻结状态下可安全修改且耗时 < 0.05ms。
 */
export function cloneTacticalTilesForMutation(tacticalTiles) {
    if (!tacticalTiles) return null;
    const combatClone = {};
    const rawCombat = tacticalTiles.combatByTileId || {};
    for (const tid in rawCombat) {
        if (Object.hasOwn(rawCombat, tid) && rawCombat[tid]) {
            combatClone[tid] = {
                ...rawCombat[tid],
                sourceTileIds: Array.isArray(rawCombat[tid].sourceTileIds)
                    ? [...rawCombat[tid].sourceTileIds]
                    : [],
                ...(rawCombat[tid].contendersByFactionId
                    ? { contendersByFactionId: { ...rawCombat[tid].contendersByFactionId } }
                    : {}),
            };
        }
    }
    const railClone = {};
    const rawRail = tacticalTiles.railByTileId || {};
    for (const tid in rawRail) {
        if (Object.hasOwn(rawRail, tid) && rawRail[tid]) {
            railClone[tid] = typeof rawRail[tid] === 'object' ? { ...rawRail[tid] } : rawRail[tid];
        }
    }
    const buildingsClone = {};
    const rawBuildings = tacticalTiles.buildingsByTileId || {};
    for (const tid in rawBuildings) {
        if (Object.hasOwn(rawBuildings, tid) && Array.isArray(rawBuildings[tid])) {
            buildingsClone[tid] = rawBuildings[tid].map((b) => ({ ...b }));
        }
    }
    return {
        ...tacticalTiles,
        ownerRevision: Number(tacticalTiles.ownerRevision) || Number(tacticalTiles.revision) || 1,
        structureRevision: Number(tacticalTiles.structureRevision) || Number(tacticalTiles.revision) || 1,
        combatRevision: Number(tacticalTiles.combatRevision) || Number(tacticalTiles.revision) || 1,
        railRevision: Number(tacticalTiles.railRevision) || Number(tacticalTiles.structureRevision) || 1,
        ownerByTileId: { ...(tacticalTiles.ownerByTileId || {}) },
        fortByTileId: { ...(tacticalTiles.fortByTileId || {}) },
        depotByTileId: { ...(tacticalTiles.depotByTileId || {}) },
        airDefByTileId: { ...(tacticalTiles.airDefByTileId || {}) },
        buildingsByTileId: buildingsClone,
        railByTileId: railClone,
        railEdges: Array.isArray(tacticalTiles.railEdges) ? [...tacticalTiles.railEdges] : [],
        railTrains: Array.isArray(tacticalTiles.railTrains)
            ? tacticalTiles.railTrains.map((tr) => ({
                ...tr,
                routeTileIds: Array.isArray(tr.routeTileIds) ? [...tr.routeTileIds] : [],
                cargo: tr.cargo ? { ...tr.cargo } : {},
            }))
            : [],
        lastTrainDispatchAtMs: Number(tacticalTiles.lastTrainDispatchAtMs) || 0,
        trainSeq: Number(tacticalTiles.trainSeq) || 1,
        pioneers: Array.isArray(tacticalTiles.pioneers)
            ? tacticalTiles.pioneers.map((p) => ({
                ...p,
                routeTileIds: Array.isArray(p.routeTileIds) ? [...p.routeTileIds] : [],
            }))
            : [],
        pioneerSeq: Number(tacticalTiles.pioneerSeq) || 1,
        foundedProvinceSeq: Number(tacticalTiles.foundedProvinceSeq) || 1,
        combatByTileId: combatClone,
        encircledTileIds: Array.isArray(tacticalTiles.encircledTileIds)
            ? [...tacticalTiles.encircledTileIds]
            : [],
    };
}

/**
 * 基于微地块图 BFS 检测被包围断补孤岛（从己方首都核心格、未被海上封锁的真实沿海港口格出发）。
 * 注意：前沿补给站只能提升补给容量与半径，绝不可在四面受敌的孤岛里凭空无限产粮。
 */
export function computeTacticalPocketEncirclements(state) {
    if (!hasTacticalTileMap(state)) return [];
    const tt = state.tacticalTiles;
    const { tilesById, tileAdjacencyById = {}, regionsById = {} } = state.campaignMap;
    const ownerByTileId = tt.ownerByTileId;
    const encircled = [];
    const simNow = Number(state?.simulationTimeMs) || 0;

    const factionIds = Object.keys(state.factions || {});
    for (let f = 0; f < factionIds.length; f += 1) {
        const fid = factionIds[f];
        if (!fid || state.factions[fid]?.isDefeated) continue;
        const allies = new Set(getAlliedFactionIds(state, fid));
        const isFriendlyTile = (tid) => {
            const o = ownerByTileId[tid];
            return Boolean(o && (o === fid || allies.has(o)));
        };

        const ownedTiles = [];
        const supplySources = [];
        for (const tid in ownerByTileId) {
            if (!Object.hasOwn(ownerByTileId, tid)) continue;
            if (ownerByTileId[tid] !== fid) continue;
            ownedTiles.push(tid);
            const tile = tilesById[tid];
            if (!tile) continue;
            const st = state.territories?.[tile.stateId];
            const isCapitalHub = Boolean(st?.is_capital && regionsById[tile.stateId]?.hubTileId === tid);
            const hasNavalFacility = (Number(st?.naval_bases) || 0) > 0 || (Number(st?.facilities?.navalBase) || 0) > 0;
            const isUnblockedPort = Boolean(
                tile.isCoast
                && hasNavalFacility
                && !isSeaSupplyPortBlocked(state, tile.stateId, fid, simNow),
            );
            if (isCapitalHub || isUnblockedPort) {
                supplySources.push(tid);
            }
        }
        if (ownedTiles.length === 0) continue;
        if (supplySources.length === 0) {
            // 若首都与军港均丢失，以剩余最大连通块为主核心，避免无首都市瞬间全图断补
            const visitedComp = new Set();
            let largestSeed = ownedTiles[0];
            let largestSize = 0;
            for (let i = 0; i < ownedTiles.length; i += 1) {
                const seed = ownedTiles[i];
                if (visitedComp.has(seed)) continue;
                const q = [seed];
                visitedComp.add(seed);
                let qh = 0;
                while (qh < q.length) {
                    const cur = q[qh];
                    qh += 1;
                    const nbs = tileAdjacencyById[cur] || [];
                    for (let k = 0; k < nbs.length; k += 1) {
                        const nb = nbs[k];
                        if (!visitedComp.has(nb) && ownerByTileId[nb] === fid) {
                            visitedComp.add(nb);
                            q.push(nb);
                        }
                    }
                }
                if (q.length > largestSize) {
                    largestSize = q.length;
                    largestSeed = seed;
                }
            }
            supplySources.push(largestSeed);
        }

        const reached = new Set(supplySources);
        const queue = [...supplySources];
        let head = 0;
        while (head < queue.length) {
            const cur = queue[head];
            head += 1;
            const nbs = tileAdjacencyById[cur] || [];
            for (let k = 0; k < nbs.length; k += 1) {
                const nb = nbs[k];
                if (!reached.has(nb) && isFriendlyTile(nb)) {
                    reached.add(nb);
                    queue.push(nb);
                }
            }
        }

        for (let i = 0; i < ownedTiles.length; i += 1) {
            if (!reached.has(ownedTiles[i])) {
                encircled.push(ownedTiles[i]);
            }
        }
    }

    tt.encircledTileIds = encircled;
    tt.lastEncirclementRevision = tt.ownerRevision ?? tt.revision;
    return encircled;
}

/**
 * 将细粒度战术微地块控制权精确汇总到宏观行政大省 (territories + occupation + settlements)：
 * - 完整占领：纯单势力控制；
 * - 活跃交火：occupation.status = CONTESTED；
 * - 多方和平瓜分（无活跃交火）：自动写入 partitionByFactionId 与 PARTITIONED 状态，
 *   省会枢纽格归属者担任名义省府控制器，经济税收按实控微地块比例自然分配！
 */
export function syncMacroStatesFromTacticalTiles(state, nowMs = 0, { targetStateIds = null } = {}) {
    if (!hasTacticalTileMap(state)) return { changedStateIds: [] };
    const { regionsById = {} } = state.campaignMap;
    const tt = state.tacticalTiles;
    const ownerByTileId = tt.ownerByTileId;
    const combatByTileId = tt.combatByTileId || {};
    const occByTid = state.totalWarSandbox?.occupation?.byTerritoryId;
    const settlementsByTid = state.totalWarSandbox?.settlements?.byTerritoryId;
    const changedStateIds = [];

    const ownerRev = tt.ownerRevision ?? tt.revision;
    if (tt.lastEncirclementRevision !== ownerRev) {
        computeTacticalPocketEncirclements(state);
    }

    const lostCapitalFactions = new Set();
    const regionIds = Array.isArray(targetStateIds) && targetStateIds.length > 0
        ? [...new Set(targetStateIds)].filter((sid) => Boolean(regionsById[sid]))
        : Object.keys(regionsById);
    let territoriesCloned = false;
    let settlementsCloned = false;
    for (let i = 0; i < regionIds.length; i += 1) {
        const sid = regionIds[i];
        const reg = regionsById[sid];
        const rawT = state.territories?.[sid];
        if (!reg || !rawT || !Array.isArray(reg.tileIds) || reg.tileIds.length === 0) continue;

        const countsByFaction = {};
        let totalOwnedTiles = 0;
        let hasActiveCombat = false;
        let primaryCombat = null;

        for (let k = 0; k < reg.tileIds.length; k += 1) {
            const tid = reg.tileIds[k];
            const o = ownerByTileId[tid];
            if (o) {
                countsByFaction[o] = (countsByFaction[o] || 0) + 1;
                totalOwnedTiles += 1;
            }
            const c = combatByTileId[tid];
            if (c) {
                hasActiveCombat = true;
                if (!primaryCombat || (c.progress ?? 0) > (primaryCombat.progress ?? 0)) {
                    primaryCombat = c;
                }
            }
        }

        const passableTileIds = reg.tileIds.filter((tid) => !isImpassableObstacleTile(state.campaignMap.tilesById?.[tid]));
        const totalTiles = Math.max(1, passableTileIds.length || reg.tileIds.length);
        const hubOwner = reg.hubTileId ? (ownerByTileId[reg.hubTileId] ?? null) : null;
        const rankedOwners = Object.entries(countsByFaction)
            .sort((a, b) => b[1] - a[1] || String(a[0]).localeCompare(String(b[0])));

        const sharesByFaction = {};
        rankedOwners.forEach(([fid, cnt]) => {
            sharesByFaction[fid] = Number((cnt / totalTiles).toFixed(3));
        });

        let nextOwner = null;
        let nextPartition = null;
        if (rankedOwners.length === 1 && rankedOwners[0][1] === totalTiles) {
            nextOwner = rankedOwners[0][0];
            nextPartition = null;
        } else if (rankedOwners.length >= 2) {
            nextOwner = hubOwner || rankedOwners[0][0];
            nextPartition = sharesByFaction;
        } else if (rankedOwners.length === 1) {
            // 部分推进至中立省内部：若已拿下省会核心格或 >=50% 地块，归属该势力，同时保留真实控制份额
            const [onlyFid, onlyCnt] = rankedOwners[0];
            nextOwner = (hubOwner === onlyFid || onlyCnt >= totalTiles * 0.5) ? onlyFid : null;
            nextPartition = onlyCnt < totalTiles ? sharesByFaction : null;
        }

        let ownerFort = 0;
        let ownerDepot = 0;
        let ownerAirDef = 0;
        let ownerIntactRailCount = 0;
        let ownerCivFactory = 0;
        let ownerMilFactory = 0;
        let ownerAirbase = 0;
        let ownerNavalBase = 0;
        let ownerServerNode = 0;
        let ownerMissileSilo = 0;
        for (let k = 0; k < reg.tileIds.length; k += 1) {
            const tid = reg.tileIds[k];
            const o = ownerByTileId[tid] ?? null;
            if (nextOwner && o !== nextOwner) continue;
            ownerFort += Number(tt.fortByTileId?.[tid]) || 0;
            ownerDepot += Number(tt.depotByTileId?.[tid]) || 0;
            ownerAirDef += Number(tt.airDefByTileId?.[tid]) || 0;
            if (isRailEntryIntact(tt.railByTileId?.[tid])) {
                ownerIntactRailCount += 1;
            }
            const bList = tt.buildingsByTileId?.[tid];
            if (Array.isArray(bList)) {
                for (let bi = 0; bi < bList.length; bi += 1) {
                    const b = bList[bi];
                    const lv = Number(b?.level) || 0;
                    if (lv <= 0) continue;
                    if (b.kind === 'civilian_factory') ownerCivFactory += lv;
                    else if (b.kind === 'military_factory') ownerMilFactory += lv;
                    else if (b.kind === 'airbase') ownerAirbase += lv;
                    else if (b.kind === 'naval_base') ownerNavalBase += lv;
                    else if (b.kind === 'server_node') ownerServerNode += lv;
                    else if (b.kind === 'missile_silo') ownerMissileSilo += lv;
                }
            }
        }

        const prevOwner = rawT.owner ?? null;
        const prevPartKey = rawT.partitionByFactionId ? JSON.stringify(rawT.partitionByFactionId) : '';
        const nextPartKey = nextPartition ? JSON.stringify(nextPartition) : '';
        const prevCombatFlag = Boolean(occByTid?.[sid]?.contested);
        const targetFort = Math.min(5, Math.max(Number(rawT.fort_level) || 0, ownerFort));
        const targetDepot = Math.min(5, Math.max(Number(rawT.supply_depots) || 0, ownerDepot));
        const prevAirDef = Number(rawT.facilities?.airDefense ?? rawT.air_defense_level ?? 0);
        const targetAirDef = Math.min(5, Math.max(prevAirDef, ownerAirDef));
        const targetCivFactory = Math.min(8, Math.max(Number(rawT.civilian_factories) || 0, ownerCivFactory));
        const targetMilFactory = Math.min(8, Math.max(Number(rawT.factories) || 0, ownerMilFactory));
        const targetAirbase = Math.min(5, Math.max(Number(rawT.airbases) || 0, ownerAirbase));
        const targetNavalBase = Math.min(5, Math.max(Number(rawT.naval_bases) || 0, ownerNavalBase));
        const targetServerNode = Math.min(6, Math.max(Number(rawT.server_node_level) || 0, ownerServerNode));
        const prevSilo = Number(rawT.facilities?.missileSilo ?? 0);
        const targetSilo = Math.min(5, Math.max(prevSilo, ownerMissileSilo));
        const nextHasRail = ownerIntactRailCount > 0;
        const nextRailLevel = ownerIntactRailCount > 0 ? Math.min(3, Math.max(1, Math.ceil(ownerIntactRailCount / 2))) : 0;
        const railChanged = Boolean(rawT.hasRail) !== nextHasRail || (Number(rawT.rail_level) || 0) !== nextRailLevel;
        const buildingsChanged = targetCivFactory !== (Number(rawT.civilian_factories) || 0)
            || targetMilFactory !== (Number(rawT.factories) || 0)
            || targetAirbase !== (Number(rawT.airbases) || 0)
            || targetNavalBase !== (Number(rawT.naval_bases) || 0)
            || targetServerNode !== (Number(rawT.server_node_level) || 0)
            || targetSilo !== prevSilo;
        const defensesChanged = targetFort !== (Number(rawT.fort_level) || 0)
            || targetDepot !== (Number(rawT.supply_depots) || 0)
            || targetAirDef !== prevAirDef
            || buildingsChanged
            || railChanged;

        if (prevOwner !== nextOwner || prevPartKey !== nextPartKey || prevCombatFlag !== hasActiveCombat || defensesChanged) {
            if (!territoriesCloned) {
                state.territories = { ...(state.territories || {}) };
                territoriesCloned = true;
            }
            const writableT = { ...rawT };
            writableT.owner = nextOwner;
            writableT.partitionByFactionId = nextPartition;
            writableT.tacticalControl = {
                totalTiles,
                ownedTiles: totalOwnedTiles,
                hubOwner,
                countsByFaction,
                sharesByFaction,
            };
            writableT.fort_level = targetFort;
            writableT.hasRail = nextHasRail;
            writableT.rail_level = nextRailLevel;
            writableT.supply_depots = targetDepot;
            writableT.civilian_factories = targetCivFactory;
            writableT.factories = targetMilFactory;
            writableT.airbases = targetAirbase;
            writableT.naval_bases = targetNavalBase;
            writableT.server_node_level = targetServerNode;
            if (targetAirDef > 0 || buildingsChanged || writableT.facilities) {
                writableT.air_defense_level = targetAirDef;
                writableT.facilities = {
                    ...(writableT.facilities || {}),
                    fortification: targetFort,
                    supplyDepot: targetDepot,
                    airDefense: targetAirDef,
                    civilianFactory: targetCivFactory,
                    militaryFactory: targetMilFactory,
                    airbase: targetAirbase,
                    navalBase: targetNavalBase,
                    serverNode: targetServerNode,
                    missileSilo: targetSilo,
                };
            }
            if (prevOwner && prevOwner !== nextOwner && writableT.is_capital) {
                writableT.is_capital = false;
                lostCapitalFactions.add(prevOwner);
            }
            state.territories[sid] = writableT;
            if (prevOwner !== nextOwner || prevPartKey !== nextPartKey) {
                changedStateIds.push(sid);
            }

            // 同步行政定居点控制者与工业设施（写时复制保护上一帧快照）
            const settleId = settlementsByTid?.[sid];
            const curSettlementsById = state.totalWarSandbox?.settlements?.byId;
            if (settleId && curSettlementsById?.[settleId] && (curSettlementsById[settleId].factionId !== nextOwner || buildingsChanged)) {
                if (!settlementsCloned) {
                    state.totalWarSandbox.settlements = {
                        ...state.totalWarSandbox.settlements,
                        byId: { ...curSettlementsById },
                    };
                    settlementsCloned = true;
                }
                const prevS = state.totalWarSandbox.settlements.byId[settleId];
                const nextS = { ...prevS, factionId: nextOwner };
                if (buildingsChanged) {
                    syncSettlementIndustryFromFacilities(nextS, buildTerritoryFacilitiesSnapshot(writableT));
                }
                state.totalWarSandbox.settlements.byId[settleId] = nextS;
            }
        }

        if (occByTid) {
            const prevOcc = occByTid[sid];
            const stateOwnersChanged = prevOwner !== nextOwner || prevPartKey !== nextPartKey;
            // 保护传统省域 ASSAULT_TERRITORY 交火态：当本省未发生微地块战事或易主时，绝不覆写既有交火进度与前线来源
            if (!hasActiveCombat && !stateOwnersChanged && prevOcc?.contested) {
                continue;
            }
            const nextStatus = hasActiveCombat
                ? OCCUPATION_STATUSES.CONTESTED
                : (rankedOwners.length >= 2
                    ? OCCUPATION_STATUSES.PARTITIONED
                    : (nextOwner ? OCCUPATION_STATUSES.CONTROLLED : OCCUPATION_STATUSES.NEUTRAL));
            const progressMap = { ...sharesByFaction };
            if (primaryCombat?.attackerFactionId && !progressMap[primaryCombat.attackerFactionId]) {
                progressMap[primaryCombat.attackerFactionId] = Number(((primaryCombat.progress ?? 0) / totalTiles).toFixed(3));
            }
            if (
                !prevOcc
                || prevOcc.status !== nextStatus
                || Boolean(prevOcc.contested) !== hasActiveCombat
                || prevOcc.controllerFactionId !== nextOwner
            ) {
                occByTid[sid] = createOccupationState({
                    ...(prevOcc || {}),
                    territoryId: sid,
                    controllerFactionId: nextOwner,
                    status: nextStatus,
                    contested: hasActiveCombat,
                    progressByFactionId: progressMap,
                    cohesion: hasActiveCombat ? Math.max(0.25, 1 - (primaryCombat?.progress ?? 0) * 0.65) : 1,
                    frontMomentum: hasActiveCombat ? (primaryCombat?.momentum ?? 0) : 0,
                    updatedAtMs: nowMs,
                });
            }
        }
    }

    if (lostCapitalFactions.size > 0) {
        lostCapitalFactions.forEach((fid) => {
            reassignCapitalIfLost(state, fid);
        });
    }

    return { changedStateIds };
}

const BUILDING_KIND_LABELS_ZH = Object.freeze({
    main_city: '主城',
    civilian_factory: '民用工厂',
    military_factory: '军工兵工厂',
    airbase: '空军基地',
    naval_base: '海军军港',
    server_node: '算力中心',
    missile_silo: '导弹发射井',
    fortification: '战壕工事',
    supply_depot: '前沿补给站',
    air_defense_site: '防空阵地',
});

/**
 * 战略轰炸 / 导弹打击 / 空袭精确摧毁微地块上的铁路与关键建筑设施，并同步扣减行政省设施等级。
 */
export function damageTacticalTileInfrastructure(state, {
    territoryId,
    tileId = null,
    targetPriority = 'all',
    maxRailHits = 1,
    maxBuildingHits = 1,
    hitRatio = 1,
    nowMs = 0,
} = {}) {
    if (!hasTacticalTileMap(state) || !territoryId) {
        return { damagedRailTileIds: [], destroyedBuildings: [], summaryText: '' };
    }
    const reg = state.campaignMap?.regionsById?.[territoryId];
    if (!reg || !Array.isArray(reg.tileIds) || reg.tileIds.length === 0) {
        return { damagedRailTileIds: [], destroyedBuildings: [], summaryText: '' };
    }
    const tt = cloneTacticalTilesForMutation(state.tacticalTiles);
    const tilesById = state.campaignMap.tilesById || {};
    const orderedTileIds = tileId && reg.tileIds.includes(tileId)
        ? [tileId, ...reg.tileIds.filter((id) => id !== tileId)]
        : [...reg.tileIds];

    const damagedRailTileIds = [];
    const destroyedBuildings = [];
    let railMutated = false;
    let structMutated = false;

    const effectiveRailHits = hitRatio >= 0.35 ? Math.max(0, Math.round(maxRailHits)) : 0;
    const effectiveBuildingHits = hitRatio >= 0.45 ? Math.max(0, Math.round(maxBuildingHits)) : 0;

    // 1. 优先炸毁目标格或省内完好铁路干线（及中断在建铁路）
    if (effectiveRailHits > 0 && targetPriority !== 'buildings_only') {
        for (let i = 0; i < orderedTileIds.length && damagedRailTileIds.length < effectiveRailHits; i += 1) {
            const tid = orderedTileIds[i];
            const entry = tt.railByTileId?.[tid];
            if (!entry) continue;
            if (isRailEntryIntact(entry)) {
                if (damageRailAtTile(tt, tid)) {
                    damagedRailTileIds.push(tid);
                    railMutated = true;
                }
            } else if (typeof entry === 'object' && entry.underConstruction) {
                delete tt.railByTileId[tid];
                damagedRailTileIds.push(tid);
                railMutated = true;
            }
        }
    }

    // 2. 摧毁/降级目标微地块或省内关键建筑（优先高价值设施：补给站/工厂/机场/防空/导弹井/工事）
    const priorityOrder = targetPriority === 'logistics'
        ? ['supply_depot', 'military_factory', 'civilian_factory', 'airbase', 'naval_base', 'air_defense_site', 'fortification', 'missile_silo', 'server_node']
        : (targetPriority === 'defense'
            ? ['air_defense_site', 'fortification', 'missile_silo', 'airbase', 'supply_depot', 'military_factory', 'naval_base', 'civilian_factory', 'server_node']
            : ['military_factory', 'airbase', 'supply_depot', 'missile_silo', 'civilian_factory', 'air_defense_site', 'naval_base', 'server_node', 'fortification']);

    if (effectiveBuildingHits > 0 && targetPriority !== 'rail_only') {
        for (let hit = 0; hit < effectiveBuildingHits; hit += 1) {
            let picked = null;
            for (let p = 0; p < priorityOrder.length && !picked; p += 1) {
                const wantKind = priorityOrder[p];
                for (let i = 0; i < orderedTileIds.length; i += 1) {
                    const tid = orderedTileIds[i];
                    if (wantKind === 'fortification' && (Number(tt.fortByTileId?.[tid]) || 0) > 0) {
                        picked = { tid, kind: wantKind, mode: 'fortByTileId' };
                        break;
                    }
                    if (wantKind === 'supply_depot' && (Number(tt.depotByTileId?.[tid]) || 0) > 0) {
                        picked = { tid, kind: wantKind, mode: 'depotByTileId' };
                        break;
                    }
                    if (wantKind === 'air_defense_site' && (Number(tt.airDefByTileId?.[tid]) || 0) > 0) {
                        picked = { tid, kind: wantKind, mode: 'airDefByTileId' };
                        break;
                    }
                    const list = tt.buildingsByTileId?.[tid];
                    if (Array.isArray(list)) {
                        const idx = list.findIndex((b) => b?.kind === wantKind && (Number(b.level) || 0) > 0);
                        if (idx >= 0) {
                            picked = { tid, kind: wantKind, mode: 'buildingsByTileId', idx };
                            break;
                        }
                    }
                }
            }
            if (!picked) break;

            if (picked.mode === 'buildingsByTileId') {
                const list = [...tt.buildingsByTileId[picked.tid]];
                const prevLv = Number(list[picked.idx].level) || 1;
                if (prevLv <= 1) {
                    list.splice(picked.idx, 1);
                } else {
                    list[picked.idx] = { ...list[picked.idx], level: prevLv - 1 };
                }
                if (list.length === 0) {
                    delete tt.buildingsByTileId[picked.tid];
                } else {
                    tt.buildingsByTileId[picked.tid] = list;
                }
            } else {
                const map = tt[picked.mode];
                const prevLv = Number(map[picked.tid]) || 1;
                if (prevLv <= 1) {
                    delete map[picked.tid];
                } else {
                    map[picked.tid] = prevLv - 1;
                }
            }
            destroyedBuildings.push({
                tileId: picked.tid,
                tileName: tilesById[picked.tid]?.name || picked.tid,
                kind: picked.kind,
                labelZh: BUILDING_KIND_LABELS_ZH[picked.kind] || picked.kind,
            });
            structMutated = true;
        }
    }

    if (railMutated || structMutated) {
        if (railMutated) {
            tt.railEdges = rebuildRailEdges(tt.railByTileId, state.campaignMap.tileAdjacencyById || {});
            tt.railRevision = (Number(tt.railRevision) || 0) + 1;
        }
        tt.structureRevision = (Number(tt.structureRevision) || 0) + 1;
        tt.revision = (Number(tt.revision) || 0) + 1;
        state.tacticalTiles = tt;

        // 同步下调行政省对应建筑设施计数与定居点产能（写时复制）
        const rawT = state.territories?.[territoryId];
        if (rawT) {
            const fac = buildTerritoryFacilitiesSnapshot(rawT);
            destroyedBuildings.forEach(({ kind }) => {
                if (kind === 'civilian_factory') fac.civilianFactory = Math.max(0, fac.civilianFactory - 1);
                else if (kind === 'military_factory') fac.militaryFactory = Math.max(0, fac.militaryFactory - 1);
                else if (kind === 'supply_depot') fac.supplyDepot = Math.max(0, fac.supplyDepot - 1);
                else if (kind === 'fortification') fac.fortification = Math.max(0, fac.fortification - 1);
                else if (kind === 'air_defense_site') fac.airDefense = Math.max(0, fac.airDefense - 1);
                else if (kind === 'airbase') fac.airbase = Math.max(0, fac.airbase - 1);
                else if (kind === 'naval_base') fac.navalBase = Math.max(0, fac.navalBase - 1);
                else if (kind === 'server_node') fac.serverNode = Math.max(0, fac.serverNode - 1);
                else if (kind === 'missile_silo') fac.missileSilo = Math.max(0, fac.missileSilo - 1);
            });
            const writableT = { ...rawT };
            syncTerritoryFieldsFromFacilities(writableT, fac);
            const intactRailsInState = reg.tileIds.filter((tid) => isRailEntryIntact(tt.railByTileId?.[tid])).length;
            writableT.hasRail = intactRailsInState > 0;
            writableT.rail_level = intactRailsInState > 0 ? Math.min(3, Math.max(1, Math.ceil(intactRailsInState / 2))) : 0;
            state.territories = { ...(state.territories || {}), [territoryId]: writableT };

            const settleId = state.totalWarSandbox?.settlements?.byTerritoryId?.[territoryId];
            const rawSettlement = settleId ? state.totalWarSandbox?.settlements?.byId?.[settleId] : null;
            if (rawSettlement) {
                const nextS = { ...rawSettlement, updatedAtMs: nowMs };
                syncSettlementIndustryFromFacilities(nextS, fac);
                state.totalWarSandbox.settlements = {
                    ...state.totalWarSandbox.settlements,
                    byId: { ...state.totalWarSandbox.settlements.byId, [settleId]: nextS },
                };
            }
        }
    }

    const parts = [];
    if (damagedRailTileIds.length > 0) {
        parts.push(`炸断 ${damagedRailTileIds.length} 段铁路`);
    }
    if (destroyedBuildings.length > 0) {
        parts.push(`摧毁 ${destroyedBuildings.map((b) => b.labelZh).join('、')}`);
    }

    return {
        damagedRailTileIds,
        destroyedBuildings,
        summaryText: parts.join('并'),
    };
}
