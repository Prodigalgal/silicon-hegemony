import { AMMUNITION_RESOURCE_TYPES, divideAmmunitionBudget } from '../../economyResourceCatalog.js';
import { getFactionEraIndex } from '../../eras/eraIndex.js';
import { getTileBuildingList, hasTacticalTileMap, isImpassableObstacleTile, isTileControlledByFactionOrAlly } from '../tacticalTileState.js';
import { getAlliedFactionIds } from '../../diplomacySystem.js';
import { hasNavalBaseFacility, isSeaSupplyPortBlocked } from '../../supplyLineRules.js';
import { findFriendlyRailPath, isRailEntryIntact } from '../tacticalRailNetwork.js';
import { hexDistance } from '../../campaignMap/hexGridMath.js';
import { findFriendlyTilePath, isLiveGroundFormationEntity } from '../tacticalTilePathfinding.js';

export const SUPPLY_TRANSPORT_MODES = Object.freeze({
    RAIL: 'rail',
    ROAD: 'road',
    AIR: 'air',
});

export const RAIL_TRAIN_BASE_SPEED_TILES_PER_SEC = 0.44;

export const ROAD_CONVOY_BASE_SPEED_TILES_PER_SEC = 0.21;

export const AIR_TRANSPORT_BASE_SPEED_TILES_PER_SEC = 1.28;

export const RAIL_TRAIN_AUTO_DISPATCH_INTERVAL_MS = 3400;

export const RAIL_TRAIN_MAX_PER_FACTION = 6;

export const TERRAIN_RAIL_SPEED_MULT = Object.freeze({
    PLAINS: 1.05,
    URBAN: 1.05,
    DESERT: 0.90,
    FOREST: 0.84,
    SWAMP: 0.72,
    MOUNTAINS: 0.62,
    MOUNTAIN: 0.62,
});

export const TERRAIN_ROAD_SPEED_MULT = Object.freeze({
    PLAINS: 1.00,
    URBAN: 1.08,
    DESERT: 0.82,
    FOREST: 0.72,
    SWAMP: 0.58,
    MOUNTAINS: 0.50,
    MOUNTAIN: 0.50,
});

const MODE_BASE_CARGO = Object.freeze({
    rail: Object.freeze({ supply: 180, ammoBudget: 34, fuel: 30, food: 26 }),
    road: Object.freeze({ supply: 110, ammoBudget: 20, fuel: 18, food: 16 }),
    air: Object.freeze({ supply: 140, ammoBudget: 28, fuel: 22, food: 22 }),
});

/**
 * 依据单次运输的物资总量计算动态视觉规格：
 * - 铁路列车：1~6 节挂车（默认标准铁路运量 450 对应 3 节编组：弹药+油罐+口粮）
 * - 公路车队：1~3 辆卡车，且卡车模型按运量动态缩放 0.78x ~ 1.46x
 * - 空中运输机：飞机模型按运量动态缩放 0.78x ~ 1.62x
 */
export function computeTransportLoadMetrics(cargo = {}, transportMode = SUPPLY_TRANSPORT_MODES.RAIL) {
    const supply = Math.max(0, Number(cargo?.supply) || 0);
    const ammo = AMMUNITION_RESOURCE_TYPES.reduce((sum, id) => sum + wholeCargoUnits(cargo?.[id]), 0);
    const fuel = Math.max(0, Number(cargo?.fuel) || 0);
    const food = Math.max(0, Number(cargo?.food) || 0);
    const weightedLoad = Math.round(supply + ammo * 3 + fuel * 3 + food * 3);

    const railCarCount = weightedLoad < 240
        ? 1
        : (weightedLoad < 360
            ? 2
            : (weightedLoad <= 520
                ? 3
                : (weightedLoad <= 680
                    ? 4
                    : (weightedLoad <= 840 ? 5 : 6))));

    const roadLoadFactor = Math.max(0, Math.min(1, (weightedLoad - 135) / 425));
    const roadTruckCount = weightedLoad < 210 ? 1 : (weightedLoad < 385 ? 2 : 3);
    const roadTruckScale = Number((0.78 + roadLoadFactor * 0.68).toFixed(3));

    const airLoadFactor = Math.max(0, Math.min(1, (weightedLoad - 165) / 540));
    const airPlaneScale = Number((0.78 + airLoadFactor * 0.84).toFixed(3));

    const modeFactor = transportMode === SUPPLY_TRANSPORT_MODES.ROAD
        ? roadLoadFactor
        : (transportMode === SUPPLY_TRANSPORT_MODES.AIR
            ? airLoadFactor
            : Math.max(0, Math.min(1, (weightedLoad - 180) / 720)));

    const sizeTier = modeFactor < 0.25
        ? 'light'
        : (modeFactor < 0.58 ? 'medium' : (modeFactor < 0.85 ? 'heavy' : 'massive'));

    const vehicleScale = transportMode === SUPPLY_TRANSPORT_MODES.ROAD
        ? roadTruckScale
        : (transportMode === SUPPLY_TRANSPORT_MODES.AIR ? airPlaneScale : Number((0.92 + modeFactor * 0.16).toFixed(3)));

    return {
        weightedLoad,
        loadFactor: Number(modeFactor.toFixed(3)),
        sizeTier,
        railCarCount,
        roadTruckCount,
        roadTruckScale,
        airPlaneScale,
        vehicleScale,
    };
}

function getTileAirbaseLevel(state, tileId) {
    if (!state?.tacticalTiles || !tileId) return 0;
    const list = getTileBuildingList(state.tacticalTiles, tileId);
    let lv = 0;
    for (let i = 0; i < list.length; i += 1) {
        if (list[i]?.kind === 'airbase') {
            lv = Math.max(lv, Number(list[i].level) || 1);
        }
    }
    return lv;
}

/**
 * 判断目标微地块（或其所属行政省）是否具备可用于起降空运的完好友方空军基地，并返回实际机场跑道微地块 ID。
 */
export function resolveAirbaseTileForTarget(state, tileId, factionId, alliedIds = null) {
    if (!hasTacticalTileMap(state) || !tileId || !factionId) return null;
    const tt = state.tacticalTiles;
    const { tilesById = {}, regionsById = {} } = state.campaignMap;
    const combatByTileId = tt.combatByTileId || {};
    const allies = Array.isArray(alliedIds) ? alliedIds : getAlliedFactionIds(state, factionId);

    const tile = tilesById[tileId];
    if (!tile) return null;
    if (!isTileControlledByFactionOrAlly(state, tileId, factionId, allies)) return null;

    if (getTileAirbaseLevel(state, tileId) > 0 && !combatByTileId[tileId]) {
        return tileId;
    }

    // 若选中格是同省其他格，但该省内某己方/盟友实控格建有机场，自动锁定到该省机场跑道格
    const reg = tile.stateId ? regionsById[tile.stateId] : null;
    if (reg && Array.isArray(reg.tileIds)) {
        for (let i = 0; i < reg.tileIds.length; i += 1) {
            const tid = reg.tileIds[i];
            if (getTileAirbaseLevel(state, tid) > 0
                && !combatByTileId[tid]
                && isTileControlledByFactionOrAlly(state, tid, factionId, allies)) {
                return tid;
            }
        }
    }

    // 兼容仅存在宏观省域 airbases 字段的旧存档/测试场景
    const terr = tile.stateId ? state.territories?.[tile.stateId] : null;
    const macroAirbases = Number(terr?.airbases ?? terr?.facilities?.airbase ?? 0);
    if (macroAirbases > 0) {
        const fallbackHub = reg?.hubTileId && isTileControlledByFactionOrAlly(state, reg.hubTileId, factionId, allies) && !combatByTileId[reg.hubTileId]
            ? reg.hubTileId
            : (!combatByTileId[tileId] ? tileId : null);
        return fallbackHub;
    }
    return null;
}

/**
 * 列出该势力（及盟友）当前全部可用的起降机场微地块，按己方直属、首都枢纽、机场等级与仓储丰裕度排序。
 */
export function getOperationalAirbaseTileIds(state, factionId, alliedIds = null) {
    if (!hasTacticalTileMap(state) || !factionId) return [];
    const tt = state.tacticalTiles;
    const { tilesById = {}, regionsById = {} } = state.campaignMap;
    const ownerByTileId = tt.ownerByTileId || {};
    const combatByTileId = tt.combatByTileId || {};
    const allies = Array.isArray(alliedIds) ? alliedIds : getAlliedFactionIds(state, factionId);
    const seen = new Set();
    const candidates = [];

    const addAirport = (tid, level) => {
        if (!tid || seen.has(tid) || combatByTileId[tid]) return;
        if (!isTileControlledByFactionOrAlly(state, tid, factionId, allies)) return;
        const tile = tilesById[tid];
        if (!tile) return;
        seen.add(tid);
        const terr = tile.stateId ? state.territories?.[tile.stateId] : null;
        const isOwn = ownerByTileId[tid] === factionId;
        const isCapital = Boolean(terr?.is_capital);
        const supplyScore = Number(terr?.supply) || 0;
        candidates.push({
            tileId: tid,
            stateId: tile.stateId,
            level: Math.max(1, Number(level) || 1),
            isOwn,
            isCapital,
            score: (isOwn ? 100 : 20) + (isCapital ? 60 : 0) + level * 15 + Math.min(40, supplyScore * 0.08),
        });
    };

    const bMap = tt.buildingsByTileId || {};
    for (const tid in bMap) {
        if (!Object.hasOwn(bMap, tid)) continue;
        const lv = getTileAirbaseLevel(state, tid);
        if (lv > 0) addAirport(tid, lv);
    }

    // 兼容宏观 airbases 字段（若该省尚未登记任何微地块 airbase）
    const coveredStates = new Set(candidates.map((c) => c.stateId));
    Object.values(state.territories || {}).forEach((terr) => {
        if (!terr?.id || coveredStates.has(terr.id)) return;
        const macroLv = Number(terr.airbases ?? terr.facilities?.airbase ?? 0);
        if (macroLv <= 0) return;
        const hubTid = regionsById[terr.id]?.hubTileId;
        if (hubTid) addAirport(hubTid, macroLv);
    });

    candidates.sort((a, b) => b.score - a.score);
    return candidates;
}

export function getRailSupplyOriginTileIds(state, factionId, nowMs = 0) {
    const tt = state?.tacticalTiles;
    const { tilesById = {}, regionsById = {} } = state?.campaignMap || {};
    const ownerByTileId = tt?.ownerByTileId || {};
    const railByTileId = tt?.railByTileId || {};
    const depotByTileId = tt?.depotByTileId || {};
    const allies = getAlliedFactionIds(state, factionId);
    const origins = [];
    const seen = new Set();

    const pushOrigin = (tileId, isCapital, hasRail, priority = 0) => {
        if (!tileId || seen.has(tileId)) return;
        seen.add(tileId);
        origins.push({ tileId, isCapital, hasRail, priority });
    };

    for (const tid in ownerByTileId) {
        if (!Object.hasOwn(ownerByTileId, tid)) continue;
        if (ownerByTileId[tid] !== factionId) continue;
        const tile = tilesById[tid];
        if (!tile || isImpassableObstacleTile(tile)) continue;
        const st = state.territories?.[tile.stateId];
        if (!st) continue;
        const isCapHub = Boolean(st.is_capital && regionsById[tile.stateId]?.hubTileId === tid);
        const isPort = Boolean(
            tile.isCoast
            && (hasNavalBaseFacility(st) || st.is_capital)
            && !isSeaSupplyPortBlocked(state, tile.stateId, factionId, nowMs),
        );
        const hasRail = isRailEntryIntact(railByTileId[tid]);
        if (isCapHub) {
            pushOrigin(tid, true, hasRail, 100);
        } else if (isPort && hasRail) {
            pushOrigin(tid, false, true, 70);
        } else if (isPort) {
            pushOrigin(tid, false, false, 45);
        } else if ((Number(depotByTileId[tid]) || 0) > 0 && tile.isHub) {
            pushOrigin(tid, false, hasRail, hasRail ? 62 : 40);
        }
    }

    // 若首都格尚无标记（例如迁都瞬间），取该势力任一拥有完好铁路的己方枢纽格作为后备源头
    if (origins.length === 0) {
        for (const tid in railByTileId) {
            if (!Object.hasOwn(railByTileId, tid)) continue;
            if (!isRailEntryIntact(railByTileId[tid])) continue;
            if (!isTileControlledByFactionOrAlly(state, tid, factionId, allies)) continue;
            pushOrigin(tid, false, true, 30);
            if (origins.length >= 2) break;
        }
    }

    // 若该势力所有铁路均被炸毁或尚未修轨，仍允许从任意己方行政省核心格发公路货运车队
    if (origins.length === 0) {
        for (const tid in ownerByTileId) {
            if (!Object.hasOwn(ownerByTileId, tid)) continue;
            if (ownerByTileId[tid] !== factionId) continue;
            const tile = tilesById[tid];
            if (!tile) continue;
            if (tile.isHub) {
                pushOrigin(tid, Boolean(state.territories?.[tile.stateId]?.is_capital), false, 20);
                if (origins.length >= 2) break;
            }
        }
    }

    origins.sort((a, b) => Number(b.isCapital) - Number(a.isCapital) || (b.priority - a.priority));
    return origins;
}

/**
 * 计算势力基于“已建成完好铁路网 + 铁路站末梢卡车接驳（1 格 / 补给站 2 格）”的六角格补给可达性。
 */
export function computeTacticalRailSupplyReachability(state, factionId, nowMs = 0) {
    const railDirectTiles = new Set();
    const truckFedTiles = new Set();
    const allSuppliedTiles = new Set();
    if (!hasTacticalTileMap(state) || !factionId) {
        return { railDirectTiles, truckFedTiles, allSuppliedTiles, originTileIds: [] };
    }

    const tt = state.tacticalTiles;
    const { tileAdjacencyById = {}, tilesById = {} } = state.campaignMap;
    const railByTileId = tt.railByTileId || {};
    const depotByTileId = tt.depotByTileId || {};
    const combatByTileId = tt.combatByTileId || {};
    const allies = getAlliedFactionIds(state, factionId);
    const origins = getRailSupplyOriginTileIds(state, factionId, nowMs);
    const originTileIds = origins.map((o) => o.tileId);

    // 1. 主干铁路网 BFS：仅沿己方/盟友实控 + 完好建成 + 非交火铁轨格推进
    const railQueue = [];
    for (let i = 0; i < origins.length; i += 1) {
        const oid = origins[i].tileId;
        allSuppliedTiles.add(oid);
        if (isRailEntryIntact(railByTileId[oid])) {
            railDirectTiles.add(oid);
            railQueue.push(oid);
        }
    }

    for (let head = 0; head < railQueue.length; head += 1) {
        const cur = railQueue[head];
        const nbs = tileAdjacencyById[cur] || [];
        for (let i = 0; i < nbs.length; i += 1) {
            const nb = nbs[i];
            if (railDirectTiles.has(nb)) continue;
            if (isImpassableObstacleTile(tilesById[nb])) continue;
            if (!isRailEntryIntact(railByTileId[nb])) continue;
            if (!isTileControlledByFactionOrAlly(state, nb, factionId, allies)) continue;
            if (combatByTileId[nb]) continue;
            railDirectTiles.add(nb);
            allSuppliedTiles.add(nb);
            railQueue.push(nb);
        }
    }

    // 2. 铁路站点与港口末梢野战接驳（普通铁路格辐射 1 格；建有前沿补给站或首都核心格辐射 2 格；不可穿越山脉障碍）
    const feederSeeds = new Set([...railDirectTiles, ...originTileIds]);
    const feederQueue = [];
    const bestRemHops = new Map();
    feederSeeds.forEach((sid) => {
        const tile = tilesById[sid];
        const st = tile?.stateId ? state.territories?.[tile.stateId] : null;
        const radius = ((Number(depotByTileId[sid]) || 0) > 0 || Boolean(st?.is_capital)) ? 2 : 1;
        bestRemHops.set(sid, radius);
        feederQueue.push(sid);
    });

    for (let head = 0; head < feederQueue.length; head += 1) {
        const cur = feederQueue[head];
        const rem = bestRemHops.get(cur) || 0;
        if (rem <= 0) continue;
        const nbs = tileAdjacencyById[cur] || [];
        for (let i = 0; i < nbs.length; i += 1) {
            const nb = nbs[i];
            if (isImpassableObstacleTile(tilesById[nb])) continue;
            if (!isTileControlledByFactionOrAlly(state, nb, factionId, allies)) continue;
            const nextRem = rem - 1;
            if ((bestRemHops.get(nb) ?? -1) >= nextRem) continue;
            bestRemHops.set(nb, nextRem);
            allSuppliedTiles.add(nb);
            if (!railDirectTiles.has(nb)) {
                truckFedTiles.add(nb);
            }
            if (nextRem > 0) {
                feederQueue.push(nb);
            }
        }
    }

    return { railDirectTiles, truckFedTiles, allSuppliedTiles, originTileIds };
}

export function computeFlightDistanceTiles(origTile, dstTile) {
    if (!origTile || !dstTile) return 2;
    if (Number.isInteger(origTile.q) && Number.isInteger(origTile.r)
        && Number.isInteger(dstTile.q) && Number.isInteger(dstTile.r)) {
        return Math.max(1, hexDistance(origTile, dstTile));
    }
    const dist = Math.hypot((dstTile.planeX - origTile.planeX) * 28, (dstTile.planeY - origTile.planeY) * 28);
    return Math.max(1, Number(dist.toFixed(2)));
}

export function estimateRouteEtaMs(routeTileIds, tilesById, {
    transportMode = SUPPLY_TRANSPORT_MODES.RAIL,
    railByTileId = null,
    flightDistanceTiles = null,
} = {}) {
    if (transportMode === SUPPLY_TRANSPORT_MODES.AIR) {
        const origTile = tilesById?.[routeTileIds[0]];
        const dstTile = tilesById?.[routeTileIds[routeTileIds.length - 1]];
        const dist = Number.isFinite(Number(flightDistanceTiles))
            ? Math.max(1, Number(flightDistanceTiles))
            : computeFlightDistanceTiles(origTile, dstTile);
        return Math.round((dist / AIR_TRANSPORT_BASE_SPEED_TILES_PER_SEC) * 1000);
    }

    let totalSec = 0;
    for (let i = 0; i < routeTileIds.length - 1; i += 1) {
        const tid = routeTileIds[i];
        const terrain = String(tilesById?.[tid]?.terrain || 'PLAINS').toUpperCase();
        if (transportMode === SUPPLY_TRANSPORT_MODES.ROAD) {
            const onRailBoost = railByTileId && isRailEntryIntact(railByTileId[tid]) ? 1.26 : 1.0;
            const speed = ROAD_CONVOY_BASE_SPEED_TILES_PER_SEC * (TERRAIN_ROAD_SPEED_MULT[terrain] ?? 0.9) * onRailBoost;
            totalSec += 1 / Math.max(0.08, speed);
        } else {
            const speed = RAIL_TRAIN_BASE_SPEED_TILES_PER_SEC * (TERRAIN_RAIL_SPEED_MULT[terrain] ?? 1.0);
            totalSec += 1 / Math.max(0.15, speed);
        }
    }
    return Math.round(totalSec * 1000);
}

function wholeCargoUnits(value) {
    const n = Number(value);
    return Number.isFinite(n) ? Math.max(0, Math.floor(n)) : 0;
}

export function buildDynamicCargo(state, factionId, targetTileId, transportMode, explicitCargo = null, cargoScale = null, createdBy = 'auto') {
    if (explicitCargo && typeof explicitCargo === 'object') {
        return {
            supply: wholeCargoUnits(explicitCargo.supply),
            ...Object.fromEntries(AMMUNITION_RESOURCE_TYPES.map((id) => [id, wholeCargoUnits(explicitCargo[id])])),
            fuel: wholeCargoUnits(explicitCargo.fuel),
            food: wholeCargoUnits(explicitCargo.food),
        };
    }

    const base = MODE_BASE_CARGO[transportMode] || MODE_BASE_CARGO.rail;
    let mult = 1.0;
    if (Number.isFinite(Number(cargoScale)) && Number(cargoScale) > 0) {
        mult = Math.max(0.45, Math.min(2.25, Number(cargoScale)));
    } else if (createdBy === 'auto') {
        const { tilesById = {}, tileAdjacencyById = {} } = state.campaignMap || {};
        const tt = state.tacticalTiles;
        const tile = tilesById[targetTileId];
        const st = tile?.stateId ? state.territories?.[tile.stateId] : null;
        const depotLv = Number(tt?.depotByTileId?.[targetTileId]) || 0;
        const airLv = getTileAirbaseLevel(state, targetTileId);
        const entitiesById = state.totalWarSandbox?.entities?.byId || {};
        const nbs = new Set([targetTileId, ...(tileAdjacencyById[targetTileId] || [])]);
        let localTroops = 0;
        for (const eid in entitiesById) {
            if (!Object.hasOwn(entitiesById, eid)) continue;
            const e = entitiesById[eid];
            if (!isLiveGroundFormationEntity(e) || e.factionId !== factionId || !e.tileId) continue;
            if (nbs.has(e.tileId)) localTroops += 1;
        }
        const shortage = Boolean(st?.has_supply_shortage || (Number(st?.field_supply) || 100) < 75);
        const isEncircled = Boolean(tt?.encircledTileIds?.includes(targetTileId));
        mult = 0.58
            + Math.min(0.85, localTroops * 0.16)
            + (shortage ? 0.38 : 0)
            + (isEncircled ? 0.35 : 0)
            + depotLv * 0.14
            + (transportMode === SUPPLY_TRANSPORT_MODES.AIR ? airLv * 0.12 : 0);
        mult = Math.max(0.55, Math.min(2.10, mult));
    }

    return {
        supply: Math.max(30, Math.round(base.supply * mult)),
        ...divideAmmunitionBudget(Math.max(6, Math.round(base.ammoBudget * mult)), getFactionEraIndex(state.factions?.[factionId]), 0),
        fuel: Math.max(6, Math.round(base.fuel * mult)),
        food: Math.max(6, Math.round(base.food * mult)),
    };
}

export function resolveRouteForMode(state, {
    factionId,
    originTileId = null,
    targetTileId,
    mode,
    allies,
    nowMs = 0,
}) {
    const tt = state.tacticalTiles;
    const { tilesById = {} } = state.campaignMap;
    const targetTile = tilesById[targetTileId];

    if (mode === SUPPLY_TRANSPORT_MODES.AIR) {
        const dstAirTileId = resolveAirbaseTileForTarget(state, targetTileId, factionId, allies);
        if (!dstAirTileId) {
            return { ok: false, error: `${targetTile?.name || targetTileId} 所在区域未建成空军基地（机场），无法执行空运补给。` };
        }
        let srcAirTileId = null;
        if (originTileId) {
            srcAirTileId = resolveAirbaseTileForTarget(state, originTileId, factionId, allies);
            if (!srcAirTileId) {
                return { ok: false, error: '出发地未建成空军基地（机场），无法起飞空运运输机。' };
            }
            if (srcAirTileId === dstAirTileId) {
                return { ok: false, error: '空运起飞机场与降落机场不能为同一座机场。' };
            }
        } else {
            const airports = getOperationalAirbaseTileIds(state, factionId, allies)
                .filter((a) => a.tileId !== dstAirTileId);
            const dstStateId = tilesById[dstAirTileId]?.stateId;
            // 优先选不同省的己方高优先级机场，其次同省另一座机场
            const crossState = airports.find((a) => a.stateId !== dstStateId);
            srcAirTileId = (crossState || airports[0])?.tileId || null;
            if (!srcAirTileId) {
                return { ok: false, error: '我方需要至少两座完好空军基地（出发机场与目的机场）才能开通空运航线。' };
            }
        }
        const flightDistanceTiles = computeFlightDistanceTiles(tilesById[srcAirTileId], tilesById[dstAirTileId]);
        return {
            ok: true,
            transportMode: SUPPLY_TRANSPORT_MODES.AIR,
            originTileId: srcAirTileId,
            resolvedTargetTileId: dstAirTileId,
            route: [srcAirTileId, dstAirTileId],
            flightDistanceTiles,
        };
    }

    if (mode === SUPPLY_TRANSPORT_MODES.RAIL) {
        if (!isRailEntryIntact(tt.railByTileId?.[targetTileId])) {
            return { ok: false, error: `${targetTile?.name || targetTileId} 尚未建成完好铁路，可改用公路车队发车或先铺设铁路。` };
        }
        let route = null;
        let chosenOrigin = originTileId;
        if (originTileId) {
            route = findFriendlyRailPath(state, originTileId, targetTileId, factionId, { alliedIds: allies });
        } else {
            const origins = getRailSupplyOriginTileIds(state, factionId, nowMs);
            for (let i = 0; i < origins.length; i += 1) {
                const oid = origins[i].tileId;
                if (oid === targetTileId || !isRailEntryIntact(tt.railByTileId?.[oid])) continue;
                const candidate = findFriendlyRailPath(state, oid, targetTileId, factionId, { alliedIds: allies });
                if (candidate && candidate.length >= 2 && (!route || candidate.length < route.length)) {
                    route = candidate;
                    chosenOrigin = oid;
                }
            }
        }
        if (!route || route.length < 2) {
            return { ok: false, error: `暂无通往 ${targetTile?.name || targetTileId} 的连续己方完好铁路干线。` };
        }
        return {
            ok: true,
            transportMode: SUPPLY_TRANSPORT_MODES.RAIL,
            originTileId: chosenOrigin,
            resolvedTargetTileId: targetTileId,
            route,
            flightDistanceTiles: null,
        };
    }

    // ROAD 模式：沿己方/盟友连通陆路微地块直发卡车补给车队（无需铁轨！）
    let route = null;
    let chosenOrigin = originTileId;
    if (originTileId) {
        route = findFriendlyTilePath(state, originTileId, targetTileId, factionId, {
            alliedIds: allies,
            allowTargetTile: false,
            preferRail: true,
        });
    } else {
        const origins = getRailSupplyOriginTileIds(state, factionId, nowMs);
        for (let i = 0; i < origins.length; i += 1) {
            const oid = origins[i].tileId;
            if (oid === targetTileId) continue;
            const candidate = findFriendlyTilePath(state, oid, targetTileId, factionId, {
                alliedIds: allies,
                allowTargetTile: false,
                preferRail: true,
            });
            if (candidate && candidate.length >= 2 && (!route || candidate.length < route.length)) {
                route = candidate;
                chosenOrigin = oid;
            }
        }
    }
    if (!route || route.length < 2) {
        return { ok: false, error: `暂无通往 ${targetTile?.name || targetTileId} 的连续己方陆路通道（若跨海或被合围，可建机场启用空运）。` };
    }
    return {
        ok: true,
        transportMode: SUPPLY_TRANSPORT_MODES.ROAD,
        originTileId: chosenOrigin,
        resolvedTargetTileId: targetTileId,
        route,
        flightDistanceTiles: null,
    };
}

/**
 * 为 HUD 与 AI 评估某个目标格当前可用的全部三种补给运输方式（空运 / 铁路 / 公路）与预估耗时。
 */
export function getTileSupplyDispatchOptions(state, factionId, targetTileId, nowMs = 0) {
    const empty = {
        rail: { ok: false, etaMs: 0, reason: '' },
        road: { ok: false, etaMs: 0, reason: '' },
        air: { ok: false, etaMs: 0, reason: '' },
        recommendedMode: null,
    };
    if (!hasTacticalTileMap(state) || !factionId || !targetTileId) return empty;
    const { tilesById = {} } = state.campaignMap;
    const allies = getAlliedFactionIds(state, factionId);
    if (!isTileControlledByFactionOrAlly(state, targetTileId, factionId, allies)) return empty;

    const railRes = resolveRouteForMode(state, { factionId, targetTileId, mode: SUPPLY_TRANSPORT_MODES.RAIL, allies, nowMs });
    const roadRes = resolveRouteForMode(state, { factionId, targetTileId, mode: SUPPLY_TRANSPORT_MODES.ROAD, allies, nowMs });
    const airRes = resolveRouteForMode(state, { factionId, targetTileId, mode: SUPPLY_TRANSPORT_MODES.AIR, allies, nowMs });

    const railEta = railRes.ok
        ? estimateRouteEtaMs(railRes.route, tilesById, { transportMode: SUPPLY_TRANSPORT_MODES.RAIL })
        : 0;
    const roadEta = roadRes.ok
        ? estimateRouteEtaMs(roadRes.route, tilesById, { transportMode: SUPPLY_TRANSPORT_MODES.ROAD, railByTileId: state.tacticalTiles.railByTileId })
        : 0;
    const airEta = airRes.ok
        ? estimateRouteEtaMs(airRes.route, tilesById, { transportMode: SUPPLY_TRANSPORT_MODES.AIR, flightDistanceTiles: airRes.flightDistanceTiles })
        : 0;

    const recommendedMode = railRes.ok
        ? SUPPLY_TRANSPORT_MODES.RAIL
        : (airRes.ok ? SUPPLY_TRANSPORT_MODES.AIR : (roadRes.ok ? SUPPLY_TRANSPORT_MODES.ROAD : null));

    return {
        rail: { ok: railRes.ok, etaMs: railEta, hops: railRes.ok ? railRes.route.length - 1 : 0, reason: railRes.error || '' },
        road: { ok: roadRes.ok, etaMs: roadEta, hops: roadRes.ok ? roadRes.route.length - 1 : 0, reason: roadRes.error || '' },
        air: { ok: airRes.ok, etaMs: airEta, hops: airRes.ok ? Math.round(airRes.flightDistanceTiles) : 0, reason: airRes.error || '' },
        recommendedMode,
    };
}
