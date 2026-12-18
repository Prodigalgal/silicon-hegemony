/**
 * @file tacticalRailLogistics.js
 * @description 三栖多模实时补给物流引擎（公路货运车队 / 铁路补给专列 / 空中运输机空运）：
 *
 * 核心规则：
 * 1. 运输不强制依赖铁路，支持三种各具优劣的运输方式：
 *    - 公路车队 (`road`)：只要存在己方/盟友连通陆路即可直接发车，无需铁轨；速度较慢（~0.21 格/秒），载量中等，受地形起伏影响大；
 *    - 铁路专列 (`rail`)：沿已建成完好铁路干线行驶，速度较快（~0.44 格/秒，约公路 2.1x），单列运力最大，适合大宗持续补给；
 *    - 空中运输 (`air`)：速度最快（~1.28 格/秒，约铁路 2.9x、公路 6x），可跨越海峡/敌占区/合围圈直飞，但严格要求出发地与目的地均建有完好空军基地（机场）。
 * 2. 动态运量体量映射：单次运载的补给/弹药/燃油/口粮总量越大，对应实体在 3D 沙盘中动态变大/加长
 *    （铁路列车动态挂编 1~6 节车厢；公路车队动态调整卡车尺寸 0.78x~1.46x 与 1~3 辆编组；运输机动态缩放 0.78x~1.62x）。
 * 3. AI 与参谋长自动物流统一评估公路/铁路/空运三模目标，不再局限于单一铁路运输；富裕 AI 亦会主动修筑前沿空军基地以开通空运航线。
 * 4. 途中敌军截断处理：
 *    - 地面车队/专列所在格遭敌占领或交火 -> 被伏击摧毁（敌方缴获 45% 物资）；
 *    - 前方路径受阻 -> 自动改道（铁路断轨优先改道备用铁轨，无路则就近安全格紧急卸载 75% 物资）；
 *    - 空运目标机场中途失守 -> 运输机紧急返航并在出发机场卸载 80% 物资。
 */

import {
    cloneTacticalTilesForMutation,
    hasTacticalTileMap,
    isImpassableObstacleTile,
    isTileControlledByFactionOrAlly,
    pickSpreadTileForBuilding,
    syncMacroStatesFromTacticalTiles,
} from './tacticalTileState.js';
import { getAlliedFactionIds } from '../diplomacySystem.js';
import {
    AIR_TRANSPORT_BASE_SPEED_TILES_PER_SEC,
    buildDynamicCargo,
    computeFlightDistanceTiles,
    computeTacticalRailSupplyReachability,
    computeTransportLoadMetrics,
    estimateRouteEtaMs,
    getOperationalAirbaseTileIds,
    getRailSupplyOriginTileIds,
    RAIL_TRAIN_AUTO_DISPATCH_INTERVAL_MS,
    RAIL_TRAIN_BASE_SPEED_TILES_PER_SEC,
    RAIL_TRAIN_MAX_PER_FACTION,
    resolveAirbaseTileForTarget,
    resolveRouteForMode,
    ROAD_CONVOY_BASE_SPEED_TILES_PER_SEC,
    SUPPLY_TRANSPORT_MODES,
    TERRAIN_RAIL_SPEED_MULT,
    TERRAIN_ROAD_SPEED_MULT,
} from './logistics/tacticalTransportRoutes.js';
import {
    constructTacticalTileDefense,
    constructTacticalTileRailway,
    deductFactionResource,
    getAvailableFactionResource,
    TACTICAL_DEFENSE_CATALOG,
} from './tacticalTileOrders.js';
import { AMMUNITION_RESOURCE_TYPES, RESOURCE_TYPES } from '../economyResourceCatalog.js';
import { FIELD_SUPPLY_MAX } from '../supplyLineRules.js';
import { findFriendlyTilePath, isLiveGroundFormationEntity } from './tacticalTilePathfinding.js';
import {
    findFriendlyRailPath,
    isRailEntryBuilt,
    isRailEntryIntact,
    isRailEntryUnderConstruction,
    RAIL_TILE_BUILD_COST,
    RAIL_TILE_REPAIR_COST,
    rebuildRailEdges,
} from './tacticalRailNetwork.js';
import { buildCameraHint, queueWorldEvent } from '../../engine/realtime/realtimeWorldEvents.js';

export { SUPPLY_TRANSPORT_MODES, RAIL_TRAIN_BASE_SPEED_TILES_PER_SEC, ROAD_CONVOY_BASE_SPEED_TILES_PER_SEC, AIR_TRANSPORT_BASE_SPEED_TILES_PER_SEC, RAIL_TRAIN_AUTO_DISPATCH_INTERVAL_MS, RAIL_TRAIN_MAX_PER_FACTION, computeTransportLoadMetrics, resolveAirbaseTileForTarget, getOperationalAirbaseTileIds, computeTacticalRailSupplyReachability, getTileSupplyDispatchOptions } from './logistics/tacticalTransportRoutes.js';

/**
 * 编组并签发一趟战略补给运输（支持自动择优或指定 `rail` 铁路专列 / `road` 公路车队 / `air` 空中运输机）。
 */
export function dispatchRailSupplyTrain(state, {
    factionId,
    originTileId = null,
    targetTileId = null,
    cargo = null,
    transportMode = 'auto',
    cargoScale = null,
    nowMs = 0,
    createdBy = 'auto',
} = {}) {
    if (!hasTacticalTileMap(state) || !factionId || !targetTileId) {
        return { ok: false, error: '无效的物资补给运输参数。' };
    }
    const tt = state.tacticalTiles;
    const { tilesById = {} } = state.campaignMap;
    const targetTile = tilesById[targetTileId];
    if (!targetTile) {
        return { ok: false, error: '未找到有效的目标六角格。' };
    }
    if (isImpassableObstacleTile(targetTile)) {
        return { ok: false, error: '山脉地块属于不可通行障碍，无法作为补给目的地。' };
    }

    const allies = getAlliedFactionIds(state, factionId);
    if (!isTileControlledByFactionOrAlly(state, targetTileId, factionId, allies)) {
        return { ok: false, error: '仅可向己方或盟友实控的微地块发车/空运补给。' };
    }

    const requested = String(transportMode || 'auto').toLowerCase();
    let plan = null;
    if (requested === SUPPLY_TRANSPORT_MODES.RAIL
        || requested === SUPPLY_TRANSPORT_MODES.ROAD
        || requested === SUPPLY_TRANSPORT_MODES.AIR) {
        plan = resolveRouteForMode(state, { factionId, originTileId, targetTileId, mode: requested, allies, nowMs });
        if (!plan.ok) {
            return { ok: false, error: plan.error };
        }
    } else {
        // auto 智能择优：优先已联通完好铁路；若无完好铁路但双向有机场则空运；否则公路车队直发！
        const isEncircled = Boolean(tt.encircledTileIds?.includes(targetTileId));
        if (isEncircled) {
            const airTry = resolveRouteForMode(state, { factionId, originTileId, targetTileId, mode: SUPPLY_TRANSPORT_MODES.AIR, allies, nowMs });
            if (airTry.ok) plan = airTry;
        }
        if (!plan) {
            const railTry = resolveRouteForMode(state, { factionId, originTileId, targetTileId, mode: SUPPLY_TRANSPORT_MODES.RAIL, allies, nowMs });
            if (railTry.ok) {
                plan = railTry;
            } else {
                const airTry = resolveRouteForMode(state, { factionId, originTileId, targetTileId, mode: SUPPLY_TRANSPORT_MODES.AIR, allies, nowMs });
                const roadTry = resolveRouteForMode(state, { factionId, originTileId, targetTileId, mode: SUPPLY_TRANSPORT_MODES.ROAD, allies, nowMs });
                if (roadTry.ok) {
                    // 陆路可达且距离较近时默认走公路车队；若双方有机场且距离 >= 4 格或受阻，优先高速空运
                    plan = (airTry.ok && (airTry.flightDistanceTiles >= 4 || roadTry.route.length >= 6)) ? airTry : roadTry;
                } else if (airTry.ok) {
                    plan = airTry;
                } else {
                    return { ok: false, error: roadTry.error || railTry.error };
                }
            }
        }
    }

    const mode = plan.transportMode;
    const trainCargo = buildDynamicCargo(state, factionId, plan.resolvedTargetTileId, mode, cargo, cargoScale, createdBy);
    if (cargo != null && (typeof cargo !== 'object' || Array.isArray(cargo)
        || Object.keys(cargo).some((id) => !['supply', 'fuel', 'food', ...AMMUNITION_RESOURCE_TYPES].includes(id)))) {
        return { ok: false, error: '货单含无效品类，弹药必须指定具体品类。' };
    }
    const originStateId = tilesById[plan.originTileId]?.stateId;
    const source = findCargoSettlement(state, originStateId, [factionId]);
    const debits = {};
    let requestedUnits = 0;
    let loadedUnits = 0;
    for (const id of AMMUNITION_RESOURCE_TYPES) {
        requestedUnits += trainCargo[id];
        const available = Number(source?.storage?.[id]);
        const loaded = Math.min(trainCargo[id], Number.isFinite(available) ? Math.max(0, Math.floor(available)) : 0);
        if (loaded > 0) debits[id] = available - loaded;
        trainCargo[id] = loaded;
        loadedUnits += loaded;
    }
    if (cargo && !requestedUnits && !trainCargo.supply && !trainCargo.fuel && !trainCargo.food) {
        return { ok: false, error: '空货单不能发车。' };
    }
    if (cargo && requestedUnits > 0 && loadedUnits === 0) {
        return { ok: false, error: '出发地没有货单指定品类的弹药。' };
    }
    if (loadedUnits > 0) writeCargoStock(state, source, { ...source.storage, ...debits }, nowMs);
    const loadMetrics = computeTransportLoadMetrics(trainCargo, mode);

    // 空运消耗少量起飞航空燃油（不硬卡死无油边缘，优先从出发省扣减）
    if (mode === SUPPLY_TRANSPORT_MODES.AIR) {
        const airFuelBurn = Math.max(4, Math.min(18, Math.round(loadMetrics.weightedLoad * 0.022)));
        const availFuel = getAvailableFactionResource(state, factionId, RESOURCE_TYPES.FUEL);
        if (availFuel >= airFuelBurn) {
            deductFactionResource(state, factionId, RESOURCE_TYPES.FUEL, airFuelBurn, tilesById[plan.originTileId]?.stateId || null, nowMs);
        }
    }

    const workingTt = cloneTacticalTilesForMutation(tt);
    const seq = Number(workingTt.trainSeq) || 1;
    workingTt.trainSeq = seq + 1;
    const etaMs = estimateRouteEtaMs(plan.route, tilesById, {
        transportMode: mode,
        railByTileId: workingTt.railByTileId,
        flightDistanceTiles: plan.flightDistanceTiles,
    });
    const finalDstTile = tilesById[plan.resolvedTargetTileId] || targetTile;
    const idPrefix = mode === SUPPLY_TRANSPORT_MODES.AIR
        ? 'airlift'
        : (mode === SUPPLY_TRANSPORT_MODES.ROAD ? 'convoy' : 'train');

    const train = {
        id: `${idPrefix}_${factionId}_${seq}`,
        factionId,
        transportMode: mode,
        status: 'running',
        createdBy,
        originTileId: plan.originTileId,
        targetTileId: plan.resolvedTargetTileId,
        targetStateId: finalDstTile.stateId,
        routeTileIds: plan.route,
        flightDistanceTiles: plan.flightDistanceTiles,
        currentStepIndex: 0,
        stepProgress: 0,
        cargo: trainCargo,
        loadMetrics,
        startedAtMs: nowMs,
        etaMs,
        reroutedCount: 0,
    };

    workingTt.railTrains = [...(workingTt.railTrains || []), train];
    state.tacticalTiles = workingTt;
    return { ok: true, train };
}

function findCargoSettlement(state, stateId, permittedOwners) {
    const owner = state.territories?.[stateId]?.owner;
    const settlements = state.totalWarSandbox?.settlements;
    const id = settlements?.byTerritoryId?.[stateId];
    const settlement = id ? settlements.byId?.[id] : null;
    return owner && permittedOwners.includes(owner) && settlement?.factionId === owner
        && settlement.territoryId === stateId && settlement.id === id ? settlement : null;
}

function writeCargoStock(state, settlement, storage, nowMs) {
    const sandbox = state.totalWarSandbox;
    sandbox.settlements = {
        ...sandbox.settlements,
        byId: {
            ...sandbox.settlements.byId,
            [settlement.id]: { ...settlement, storage, updatedAtMs: nowMs },
        },
    };
}

function applyCargoToTerritory(state, stateId, cargo, scale, nowMs, permittedOwners) {
    if (!stateId || !cargo) return false;
    const rawT = state.territories?.[stateId];
    // Field rations still follow the tile's control; paid warehouse bins follow current settlement ownership.
    if (rawT && Number(cargo.supply) > 0) {
        const supplyGain = Math.round((Number(cargo.supply) || 0) * scale);
        const cap = Math.max(120, Number(rawT.supply_capacity) || 400);
        const nextT = {
            ...rawT,
            supply: Math.min(cap * 1.4, Math.round((Number(rawT.supply) || 0) + supplyGain)),
            field_supply: Math.min(FIELD_SUPPLY_MAX, Math.round((Number(rawT.field_supply) || 0) + 32 * scale)),
            has_supply_shortage: false,
        };
        state.territories = { ...(state.territories || {}), [stateId]: nextT };
    }
    const settlement = findCargoSettlement(state, stateId, permittedOwners);
    if (!settlement) return false;
    const storage = { ...settlement.storage };
    // Freight uses its paid manifest. Arrival/acquisition never chooses a substitute bin.
    for (const id of [...AMMUNITION_RESOURCE_TYPES, RESOURCE_TYPES.FUEL, RESOURCE_TYPES.FOOD]) {
        const units = Number(cargo[id]);
        if (Number.isFinite(units) && units > 0) {
            storage[id] = (Number(storage[id]) || 0) + Math.round(units * scale);
        }
    }
    writeCargoStock(state, settlement, storage, nowMs);
    return true;
}

function deliverTrainCargo(state, train, destination, allies, nowMs) {
    if (applyCargoToTerritory(state, destination, train.cargo, 1, nowMs, [train.factionId, ...allies])) return;
    // A changed owner/index cannot claim the manifest. Return the paid bins once to the original owner, if still present.
    const origin = state.campaignMap.tilesById[train.originTileId]?.stateId;
    const source = findCargoSettlement(state, origin, [train.factionId]);
    if (!source) return;
    const storage = { ...source.storage };
    for (const id of AMMUNITION_RESOURCE_TYPES) {
        if (train.cargo[id] > 0) storage[id] = (Number(storage[id]) || 0) + train.cargo[id];
    }
    writeCargoStock(state, source, storage, nowMs);
}

/**
 * 三栖智能补给目标规划器（供 AI 与自动后勤调度）：
 * 不再只扫描铁路直达格！同步评估 空中运输(双方有机场) + 铁路专列(完好干线) + 公路车队(无铁路友方陆路)，
 * 并引入多模均衡加权，让 AI 依据战局灵活混合运用公路车队、铁路列车与高速空运！
 */
function pickFrontlineSupplyTargets(state, factionId, originTileIds, nowMs) {
    const tt = state.tacticalTiles;
    const { tilesById = {}, tileAdjacencyById = {} } = state.campaignMap;
    const ownerByTileId = tt.ownerByTileId || {};
    const railByTileId = tt.railByTileId || {};
    const depotByTileId = tt.depotByTileId || {};
    const combatByTileId = tt.combatByTileId || {};
    const encircledSet = new Set(tt.encircledTileIds || []);
    const originSet = new Set(originTileIds);
    const activeForFaction = (tt.railTrains || []).filter((tr) => tr && tr.factionId === factionId);
    const activeTargetSet = new Set(activeForFaction.map((tr) => tr.targetTileId));

    const activeByMode = { rail: 0, road: 0, air: 0 };
    activeForFaction.forEach((tr) => {
        const m = tr.transportMode || SUPPLY_TRANSPORT_MODES.RAIL;
        if (activeByMode[m] !== undefined) activeByMode[m] += 1;
    });

    const troopCountByTile = new Map();
    const entitiesById = state.totalWarSandbox?.entities?.byId || {};
    for (const eid in entitiesById) {
        if (!Object.hasOwn(entitiesById, eid)) continue;
        const e = entitiesById[eid];
        if (!isLiveGroundFormationEntity(e) || e.factionId !== factionId || !e.tileId) continue;
        troopCountByTile.set(e.tileId, (troopCountByTile.get(e.tileId) || 0) + 1);
    }

    const allies = getAlliedFactionIds(state, factionId);
    const reach = computeTacticalRailSupplyReachability(state, factionId, nowMs);
    const airports = getOperationalAirbaseTileIds(state, factionId, allies);
    const canRunAir = airports.length >= 2;
    const primaryAirOriginId = airports[0]?.tileId || null;

    const scored = [];

    // 1. 空中运输候选（所有拥有完好机场的目的地，跨海/被合围/远距前线极高优先级）
    if (canRunAir) {
        for (let i = 0; i < airports.length; i += 1) {
            const ap = airports[i];
            const tid = ap.tileId;
            if (tid === primaryAirOriginId || activeTargetSet.has(tid) || combatByTileId[tid]) continue;
            const tile = tilesById[tid];
            if (!tile) continue;
            const st = state.territories?.[tile.stateId];
            const nearFront = (tileAdjacencyById[tid] || []).some((nb) => ownerByTileId[nb] !== factionId);
            const troopsHere = troopCountByTile.get(tid) || 0;
            const troopsNearby = (tileAdjacencyById[tid] || []).reduce((s, nb) => s + (troopCountByTile.get(nb) || 0), 0);
            const shortageBoost = (st?.has_supply_shortage || (Number(st?.field_supply) || 100) < 88) ? 55 : 0;
            const encircledBoost = encircledSet.has(tid) ? 95 : 0;
            const offRailBoost = !reach.railDirectTiles.has(tid) ? 35 : 0;
            const airDiversityBoost = activeByMode.air === 0 ? 36 : (activeByMode.air < 2 ? 12 : -20);
            const dist = computeFlightDistanceTiles(tilesById[primaryAirOriginId], tile);
            const score = 26
                + (nearFront ? 34 : 0)
                + troopsHere * 22
                + troopsNearby * 10
                + shortageBoost
                + encircledBoost
                + offRailBoost
                + Math.min(24, dist * 4)
                + airDiversityBoost;
            if (score > 10) {
                scored.push({ tileId: tid, mode: SUPPLY_TRANSPORT_MODES.AIR, score });
            }
        }
    }

    // 2. 铁路专列候选（所有通过完好铁路直连源头的己方微地块）
    reach.railDirectTiles.forEach((tid) => {
        if (originSet.has(tid) || activeTargetSet.has(tid) || combatByTileId[tid]) return;
        if (!isRailEntryIntact(railByTileId[tid])) return;
        const tile = tilesById[tid];
        if (!tile) return;
        const st = state.territories?.[tile.stateId];
        const nearFront = (tileAdjacencyById[tid] || []).some((nb) => ownerByTileId[nb] !== factionId);
        const troopsHere = troopCountByTile.get(tid) || 0;
        const troopsNearby = (tileAdjacencyById[tid] || []).reduce((s, nb) => s + (troopCountByTile.get(nb) || 0), 0);
        const depotLv = Number(depotByTileId[tid]) || 0;
        const shortageBoost = (st?.has_supply_shortage || (Number(st?.field_supply) || 100) < 85) ? 45 : 0;
        const railDiversityBoost = activeByMode.rail === 0 ? 24 : (activeByMode.rail >= 2 ? -18 : 0);
        const score = (nearFront ? 35 : 0)
            + troopsHere * 22
            + troopsNearby * 10
            + depotLv * 18
            + (tile.isHub ? 14 : 0)
            + shortageBoost
            + railDiversityBoost;
        if (score > 0) {
            scored.push({ tileId: tid, mode: SUPPLY_TRANSPORT_MODES.RAIL, score });
        }
    });

    // 3. 公路卡车车队候选（无完好铁路直连的新拓行省、前沿防线、驻军点与断轨区，照常直接发车！）
    const roadDiversityBoost = activeByMode.road === 0 ? 32 : (activeByMode.road === 1 ? 8 : -22);
    for (const tid in ownerByTileId) {
        if (!Object.hasOwn(ownerByTileId, tid)) continue;
        if (ownerByTileId[tid] !== factionId) continue;
        if (originSet.has(tid) || activeTargetSet.has(tid) || combatByTileId[tid]) continue;
        if (reach.railDirectTiles.has(tid)) continue; // 已有完好铁路直连的由铁路承担
        const tile = tilesById[tid];
        if (!tile || isImpassableObstacleTile(tile)) continue;
        const st = state.territories?.[tile.stateId];
        const nearFront = (tileAdjacencyById[tid] || []).some((nb) => ownerByTileId[nb] !== factionId);
        const troopsHere = troopCountByTile.get(tid) || 0;
        const troopsNearby = (tileAdjacencyById[tid] || []).reduce((s, nb) => s + (troopCountByTile.get(nb) || 0), 0);
        const depotLv = Number(depotByTileId[tid]) || 0;
        const shortageBoost = (st?.has_supply_shortage || (Number(st?.field_supply) || 100) < 90) ? 42 : 0;
        const frontierHubBoost = (tile.isHub && !st?.is_capital) ? 28 : 0;
        const damagedRailBoost = (isRailEntryBuilt(railByTileId[tid]) && !isRailEntryIntact(railByTileId[tid])) ? 22 : 0;
        const baseNeed = (nearFront ? 28 : 0)
            + troopsHere * 24
            + troopsNearby * 9
            + depotLv * 16
            + frontierHubBoost
            + shortageBoost
            + damagedRailBoost;
        if (baseNeed <= 0) continue;
        scored.push({ tileId: tid, mode: SUPPLY_TRANSPORT_MODES.ROAD, score: baseNeed + roadDiversityBoost });
    }

    scored.sort((a, b) => b.score - a.score);
    return scored;
}

function maybeAutoExpandAiLogistics(state, nowMs) {
    // 动态像素沙盒模式下由连续避山三栖物流 (sandboxLogistics.js) 接管，严禁旧六角格铁路 AI 越过连续山脉盲目铺轨！
    if (state?.pixelSandboxEnabled) return;
    const tt = state.tacticalTiles;
    const lastExpand = Number(tt.lastAiRailExpandAtMs) || 0;
    if (nowMs - lastExpand < 12000) return;
    tt.lastAiRailExpandAtMs = nowMs;

    const { tilesById = {}, tileAdjacencyById = {} } = state.campaignMap;
    const ownerByTileId = tt.ownerByTileId || {};
    const railByTileId = tt.railByTileId || {};
    const staffRoot = state.theaterStaffByFactionId || {};
    const airbaseCost = TACTICAL_DEFENSE_CATALOG.airbase?.costMoney || 380;

    Object.values(state.factions || {}).forEach((faction) => {
        if (!faction?.id || faction.isDefeated) return;
        const staffEnabled = Boolean(staffRoot[faction.id]?.enabled);
        if (faction.isHuman && !staffEnabled) return;
        const availableMoney = Math.max(0, (Number(faction.money) || 0) - (Number(faction.reservedMoney) || 0));
        if (availableMoney < (faction.isHuman ? 760 : 620)) return;

        // 1. 优先抢修己方损毁铁轨（跳过已在抢修施工中的格）
        for (const tid in railByTileId) {
            if (!Object.hasOwn(railByTileId, tid)) continue;
            if (ownerByTileId[tid] !== faction.id) continue;
            const entry = railByTileId[tid];
            if (isRailEntryBuilt(entry) && !isRailEntryIntact(entry) && !isRailEntryUnderConstruction(entry)) {
                if (availableMoney >= RAIL_TILE_REPAIR_COST + 120) {
                    const res = constructTacticalTileRailway(state, { factionId: faction.id, tileId: tid, nowMs });
                    if (res.ok) return;
                }
            }
        }

        // 2. 当势力拥有 >= 2 座行省且财力充裕、但机场少于 2 座时，主动建空军基地开通空运快线
        const ownedProvinces = Object.values(state.territories || {}).filter((t) => t?.owner === faction.id);
        const existingAirports = getOperationalAirbaseTileIds(state, faction.id, []).filter((a) => a.isOwn);
        if (ownedProvinces.length >= 2 && existingAirports.length < 2 && availableMoney >= airbaseCost + 560) {
            const airportStates = new Set(existingAirports.map((a) => a.stateId));
            // 优先首都建第一座机场，其次在尚未有机场的新拓/前线行省建第二座机场
            const targetProv = ownedProvinces.find((p) => p.is_capital && !airportStates.has(p.id))
                || ownedProvinces.find((p) => !airportStates.has(p.id));
            if (targetProv) {
                const siteTileId = pickSpreadTileForBuilding(state.campaignMap, state.tacticalTiles, targetProv.id, 'airbase', faction.id);
                if (siteTileId) {
                    const airRes = constructTacticalTileDefense(state, {
                        factionId: faction.id,
                        tileId: siteTileId,
                        kind: 'airbase',
                        nowMs,
                    });
                    if (airRes.ok) return;
                }
            }
        }

        // 3. 沿现有完好铁路网向有驻军或接敌前线的相邻友格延伸 1 格铁路（属重战略投资，需充裕资金与物资）
        if (availableMoney < RAIL_TILE_BUILD_COST + 360) return;
        const candidates = [];
        for (const tid in railByTileId) {
            if (!Object.hasOwn(railByTileId, tid)) continue;
            if (ownerByTileId[tid] !== faction.id || !isRailEntryIntact(railByTileId[tid])) continue;
            const nbs = tileAdjacencyById[tid] || [];
            for (let i = 0; i < nbs.length; i += 1) {
                const nb = nbs[i];
                if (ownerByTileId[nb] !== faction.id || isRailEntryBuilt(railByTileId[nb])) continue;
                const nbTile = tilesById[nb];
                if (!nbTile || isImpassableObstacleTile(nbTile)) continue;
                const bordersEnemy = (tileAdjacencyById[nb] || []).some((n2) => ownerByTileId[n2] && ownerByTileId[n2] !== faction.id);
                const bordersNeutral = (tileAdjacencyById[nb] || []).some((n2) => !ownerByTileId[n2]);
                const score = (nbTile.isHub ? 36 : 0) + (bordersEnemy ? 30 : 0) + (bordersNeutral ? 12 : 0) + (nbTile.isCoast ? 8 : 0);
                if (score > 0) {
                    candidates.push({ tileId: nb, score });
                }
            }
        }
        if (candidates.length > 0) {
            candidates.sort((a, b) => b.score - a.score);
            constructTacticalTileRailway(state, { factionId: faction.id, tileId: candidates[0].tileId, nowMs });
        }
    });
}

/**
 * 实时推进所有在途三栖补给（铁路专列 / 公路车队 / 空中运输机）、处理截断改道并定期多模自动发车。
 */
export function advanceTacticalRailLogistics(state, deltaMs, nowMs = 0) {
    if (!hasTacticalTileMap(state) || !deltaMs || deltaMs <= 0) {
        return { moved: 0, delivered: 0, intercepted: 0, rerouted: 0, completedRails: 0 };
    }

    const { tilesById = {}, tileAdjacencyById = {} } = state.campaignMap;
    const sec = Math.max(0.01, Math.min(3.0, deltaMs / 1000));
    let tt = cloneTacticalTilesForMutation(state.tacticalTiles);
    const ownerByTileId = tt.ownerByTileId || {};
    const railByTileId = tt.railByTileId || {};
    const combatByTileId = tt.combatByTileId || {};
    const sandbox = state.totalWarSandbox;

    // 0. 推进在建/抢修中的铁路工期（工期随地形而异；遇交火暂停施工，被敌占领则工程报废）
    let completedRails = 0;
    let railBuildTopologyChanged = false;
    const completedRailStateIds = new Set();
    for (const tid in railByTileId) {
        if (!Object.hasOwn(railByTileId, tid)) continue;
        const entry = railByTileId[tid];
        if (!isRailEntryUnderConstruction(entry)) continue;
        const builderId = entry.builderFactionId || null;
        const curOwner = ownerByTileId[tid] ?? null;
        if (builderId && curOwner !== builderId) {
            const allies = getAlliedFactionIds(state, builderId);
            if (!curOwner || !allies.includes(curOwner)) {
                if (entry.isRepair) {
                    railByTileId[tid] = { level: Math.max(1, Number(entry.level) || 1), damaged: true };
                } else {
                    delete railByTileId[tid];
                }
                railBuildTopologyChanged = true;
                continue;
            }
        }
        if (combatByTileId[tid]) continue;
        const durMs = Math.max(1000, Number(entry.buildDurationMs) || 7500);
        const nextProg = Math.min(1, (Number(entry.buildProgress) || 0) + (deltaMs / durMs));
        if (nextProg >= 1) {
            railByTileId[tid] = { level: Math.max(1, Number(entry.level) || 1), damaged: false };
            completedRails += 1;
            railBuildTopologyChanged = true;
            const tile = tilesById[tid];
            if (tile?.stateId) completedRailStateIds.add(tile.stateId);
            const fName = builderId ? (state.factions?.[builderId]?.name || builderId) : '工兵部队';
            queueWorldEvent(state, {
                category: 'logistics',
                severity: 'info',
                factionIds: [builderId].filter(Boolean),
                territoryIds: [tile?.stateId].filter(Boolean),
                tileId: tid,
                watchPriority: 48,
                cameraHint: buildCameraHint(state, [tile?.stateId].filter(Boolean)),
                dedupeKey: `rail_done:${tid}:${nowMs}`,
                title: entry.isRepair ? '损毁铁路抢修通车' : '铁路干线竣工通车',
                summary: `${fName} 在 ${tile?.name || tid} ${entry.isRepair ? '完成铁路抢修并恢复通车' : '建成新铁路干线，现可通行高速补给专列与兵力快运'}。`,
                occurredAtMs: nowMs,
            });
        } else {
            railByTileId[tid] = { ...entry, buildProgress: Number(nextProg.toFixed(4)) };
        }
    }
    if (railBuildTopologyChanged) {
        tt.railByTileId = railByTileId;
        tt.railEdges = rebuildRailEdges(railByTileId, tileAdjacencyById);
        tt.revision = (Number(tt.revision) || 0) + 1;
        tt.structureRevision = (Number(tt.structureRevision) || 0) + 1;
        tt.railRevision = (Number(tt.railRevision) || 0) + 1;
    }

    const survivingTrains = [];
    let moved = 0;
    let delivered = 0;
    let intercepted = 0;
    let rerouted = 0;

    const processedTrainIds = new Set();
    const existingTrains = Array.isArray(tt.railTrains) ? tt.railTrains : [];
    for (let i = 0; i < existingTrains.length; i += 1) {
        const train = {
            ...existingTrains[i],
            transportMode: existingTrains[i]?.transportMode || SUPPLY_TRANSPORT_MODES.RAIL,
            routeTileIds: Array.isArray(existingTrains[i]?.routeTileIds) ? [...existingTrains[i].routeTileIds] : [],
            cargo: existingTrains[i]?.cargo ? { ...existingTrains[i].cargo } : {},
        };
        if (!train.id || train.routeTileIds.length < 2 || processedTrainIds.has(train.id)) continue;
        processedTrainIds.add(train.id);

        const mode = train.transportMode;
        const allies = getAlliedFactionIds(state, train.factionId);

        // === 分支 A：空中运输机（高空直线飞越，不惧地面封锁，但要求降落机场仍由己方/盟友控制） ===
        if (mode === SUPPLY_TRANSPORT_MODES.AIR) {
            const dstAirOk = Boolean(resolveAirbaseTileForTarget({ ...state, tacticalTiles: tt }, train.targetTileId, train.factionId, allies));
            if (!dstAirOk) {
                // 目标机场失守 -> 返航并在出发机场卸载 80% 物资
                const origTile = tilesById[train.originTileId];
                if (origTile?.stateId) {
                    applyCargoToTerritory(state, origTile.stateId, train.cargo, 0.8, nowMs, [train.factionId, ...allies]);
                }
                const fName = state.factions?.[train.factionId]?.name || train.factionId;
                queueWorldEvent(state, {
                    category: 'logistics',
                    severity: 'warning',
                    factionIds: [train.factionId],
                    territoryIds: [origTile?.stateId].filter(Boolean),
                    tileId: train.originTileId,
                    watchPriority: 68,
                    cameraHint: buildCameraHint(state, [origTile?.stateId].filter(Boolean)),
                    dedupeKey: `airlift_abort:${train.id}`,
                    title: '目标机场失守·空运返航',
                    summary: `${fName} 空中补给运输机因降落机场失守或遭摧毁，已紧急返航卸载 80% 物资。`,
                    occurredAtMs: nowMs,
                });
                continue;
            }
            const origTile = tilesById[train.routeTileIds[0]];
            const dstTile = tilesById[train.routeTileIds[train.routeTileIds.length - 1]];
            const flightDist = Math.max(1, Number(train.flightDistanceTiles) || computeFlightDistanceTiles(origTile, dstTile));
            const progDelta = (sec * AIR_TRANSPORT_BASE_SPEED_TILES_PER_SEC) / flightDist;
            const nextProg = (Number(train.stepProgress) || 0) + progDelta;
            if (nextProg >= 1) {
                delivered += 1;
                deliverTrainCargo(state, train, dstTile?.stateId || train.targetStateId, allies, nowMs);
                continue;
            }
            train.currentStepIndex = 0;
            train.stepProgress = Number(nextProg.toFixed(4));
            survivingTrains.push(train);
            moved += 1;
            continue;
        }

        // === 分支 B：地面运输（铁路专列 / 公路货运车队） ===
        const curIdx = Math.max(0, Math.min(train.routeTileIds.length - 1, Number(train.currentStepIndex) || 0));
        const curTileId = train.routeTileIds[curIdx];
        const curTile = tilesById[curTileId];
        const curOwner = ownerByTileId[curTileId] ?? null;
        const curFriendly = isTileControlledByFactionOrAlly({ ...state, tacticalTiles: tt }, curTileId, train.factionId, allies);
        const curInCombat = Boolean(combatByTileId[curTileId]);
        const modeLabel = mode === SUPPLY_TRANSPORT_MODES.ROAD ? '公路补给车队' : '铁路补给专列';

        // 1. 截断情形 A：所在微地块已被敌方占领或陷入交火 -> 遭敌伏击截获/摧毁！
        if (!curFriendly || curInCombat) {
            intercepted += 1;
            const captorId = curInCombat
                ? (combatByTileId[curTileId]?.attackerFactionId || (curOwner !== train.factionId ? curOwner : null))
                : curOwner;
            if (captorId && state.factions?.[captorId]) {
                const bootyMoney = mode === SUPPLY_TRANSPORT_MODES.ROAD ? 38 : 55;
                const prevCaptor = state.factions[captorId];
                state.factions = {
                    ...state.factions,
                    [captorId]: {
                        ...prevCaptor,
                        money: Number(((Number(prevCaptor.money) || 0) + bootyMoney).toFixed(2)),
                    },
                };
                if (curTile?.stateId) {
                    applyCargoToTerritory(state, curTile.stateId, train.cargo, 0.45, nowMs, [captorId]);
                }
            }
            const victimName = state.factions?.[train.factionId]?.name || train.factionId;
            const captorName = captorId ? (state.factions?.[captorId]?.name || captorId) : '敌军';
            const placeName = curTile?.name || curTileId;
            const msg = `${victimName} 的${modeLabel}在 ${placeName} 遭 ${captorName} 截断摧毁，45% 物资被缴获！`;

            if (sandbox?.combatEvents && Array.isArray(sandbox.combatEvents.recent)) {
                const evObj = {
                    id: `rail_cut_${nowMs}_${train.id}`,
                    type: 'rail_train_intercepted',
                    transportMode: mode,
                    factionId: captorId || train.factionId,
                    victimFactionId: train.factionId,
                    territoryId: curTile?.stateId || train.targetStateId,
                    tileId: curTileId,
                    message: msg,
                    occurredAtMs: nowMs,
                    at: Date.now(),
                };
                sandbox.combatEvents = {
                    ...sandbox.combatEvents,
                    recent: [evObj, ...sandbox.combatEvents.recent].slice(0, 80),
                };
            }
            queueWorldEvent(state, {
                category: 'logistics',
                severity: 'important',
                factionIds: [train.factionId, captorId].filter(Boolean),
                territoryIds: [curTile?.stateId].filter(Boolean),
                tileId: curTileId,
                watchPriority: 84,
                cameraHint: buildCameraHint(state, [curTile?.stateId].filter(Boolean)),
                dedupeKey: `rail_intercept:${train.id}`,
                title: `${modeLabel}被截断！`,
                summary: msg,
                occurredAtMs: nowMs,
            });
            continue;
        }

        // 2. 截断情形 B：前方路线中某格被敌占、交火或（铁路模式）铁轨损毁 -> 自动改道，无路则安全格紧急卸载
        let aheadBlocked = false;
        for (let k = curIdx + 1; k < train.routeTileIds.length; k += 1) {
            const aheadTid = train.routeTileIds[k];
            const railBroken = mode === SUPPLY_TRANSPORT_MODES.RAIL && !isRailEntryIntact(railByTileId[aheadTid]);
            if (
                railBroken
                || !isTileControlledByFactionOrAlly({ ...state, tacticalTiles: tt }, aheadTid, train.factionId, allies)
                || Boolean(combatByTileId[aheadTid])
            ) {
                aheadBlocked = true;
                break;
            }
        }
        if (aheadBlocked) {
            const detour = mode === SUPPLY_TRANSPORT_MODES.RAIL
                ? findFriendlyRailPath({ ...state, tacticalTiles: tt }, curTileId, train.targetTileId, train.factionId, { alliedIds: allies })
                : findFriendlyTilePath({ ...state, tacticalTiles: tt }, curTileId, train.targetTileId, train.factionId, { alliedIds: allies, allowTargetTile: false });
            if (detour && detour.length >= 2) {
                train.routeTileIds = detour;
                train.currentStepIndex = 0;
                train.stepProgress = 0;
                train.status = 'rerouted';
                train.reroutedCount = (Number(train.reroutedCount) || 0) + 1;
                train.etaMs = estimateRouteEtaMs(detour, tilesById, { transportMode: mode, railByTileId });
                rerouted += 1;
                const fName = state.factions?.[train.factionId]?.name || train.factionId;
                queueWorldEvent(state, {
                    category: 'logistics',
                    severity: 'notice',
                    factionIds: [train.factionId],
                    territoryIds: [curTile?.stateId].filter(Boolean),
                    tileId: curTileId,
                    watchPriority: 64,
                    cameraHint: buildCameraHint(state, [curTile?.stateId].filter(Boolean)),
                    dedupeKey: `rail_reroute:${train.id}:${train.reroutedCount}`,
                    title: mode === SUPPLY_TRANSPORT_MODES.ROAD ? '前方受阻·车队改道' : '前方铁轨中断·专列改道',
                    summary: `${fName} ${modeLabel}因前方线路受阻，已在 ${curTile?.name || curTileId} 自动改道绕行。`,
                    occurredAtMs: nowMs,
                });
            } else {
                if (curTile?.stateId) {
                    applyCargoToTerritory(state, curTile.stateId, train.cargo, 0.75, nowMs, [train.factionId, ...allies]);
                }
                const fName = state.factions?.[train.factionId]?.name || train.factionId;
                queueWorldEvent(state, {
                    category: 'logistics',
                    severity: 'warning',
                    factionIds: [train.factionId],
                    territoryIds: [curTile?.stateId].filter(Boolean),
                    tileId: curTileId,
                    watchPriority: 74,
                    cameraHint: buildCameraHint(state, [curTile?.stateId].filter(Boolean)),
                    dedupeKey: `rail_cut_unload:${train.id}`,
                    title: `${modeLabel}前方切断·紧急卸货`,
                    summary: `前方通道被切断且无绕行路线，${fName} ${modeLabel}已在 ${curTile?.name || curTileId} 紧急就近卸载 75% 物资。`,
                    occurredAtMs: nowMs,
                });
                continue;
            }
        }

        // 3. 按模式与真实地形速度逐格推进
        const terrainKey = String(curTile?.terrain || 'PLAINS').toUpperCase();
        const speed = mode === SUPPLY_TRANSPORT_MODES.ROAD
            ? ROAD_CONVOY_BASE_SPEED_TILES_PER_SEC
                * (TERRAIN_ROAD_SPEED_MULT[terrainKey] ?? 0.9)
                * (isRailEntryIntact(railByTileId[curTileId]) ? 1.26 : 1.0)
            : RAIL_TRAIN_BASE_SPEED_TILES_PER_SEC * (TERRAIN_RAIL_SPEED_MULT[terrainKey] ?? 1.0);

        let nextProg = (Number(train.stepProgress) || 0) + sec * speed;
        let nextIdx = Number(train.currentStepIndex) || 0;
        let reachedGoal = false;

        while (nextProg >= 1) {
            nextProg -= 1;
            nextIdx += 1;
            if (nextIdx >= train.routeTileIds.length - 1) {
                reachedGoal = true;
                break;
            }
        }

        if (reachedGoal) {
            delivered += 1;
            const dstTile = tilesById[train.targetTileId];
            deliverTrainCargo(state, train, dstTile?.stateId || train.targetStateId, allies, nowMs);
            continue;
        }

        train.currentStepIndex = nextIdx;
        train.stepProgress = Number(nextProg.toFixed(4));
        survivingTrains.push(train);
        moved += 1;
    }

    tt.railTrains = survivingTrains;
    state.tacticalTiles = tt;
    if (completedRailStateIds.size > 0) {
        syncMacroStatesFromTacticalTiles(state, nowMs, { targetStateIds: [...completedRailStateIds] });
    }

    // 4. 定时多模自动编组物流（公路车队 / 铁路专列 / 空中运输机混合调度）
    const lastDispatch = Number(tt.lastTrainDispatchAtMs) || 0;
    const dueFirstRun = lastDispatch === 0 && nowMs >= 800;
    if (!state.pixelSandboxEnabled && (dueFirstRun || nowMs - lastDispatch >= RAIL_TRAIN_AUTO_DISPATCH_INTERVAL_MS)) {
        tt.lastTrainDispatchAtMs = nowMs;
        Object.values(state.factions || {}).forEach((faction) => {
            if (!faction?.id || faction.isDefeated) return;
            const activeCount = (state.tacticalTiles.railTrains || []).filter((tr) => tr.factionId === faction.id).length;
            if (activeCount >= RAIL_TRAIN_MAX_PER_FACTION) return;
            const origins = getRailSupplyOriginTileIds(state, faction.id, nowMs);
            const targets = pickFrontlineSupplyTargets(state, faction.id, origins.map((o) => o.tileId), nowMs);
            for (let tIdx = 0; tIdx < Math.min(3, targets.length); tIdx += 1) {
                const pick = targets[tIdx];
                const res = dispatchRailSupplyTrain(state, {
                    factionId: faction.id,
                    targetTileId: pick.tileId,
                    transportMode: pick.mode,
                    nowMs,
                    createdBy: 'auto',
                });
                if (res.ok) break;
            }
        });
    }

    // 5. AI 与开启参谋长托管的势力智能延伸铁路网与建设前沿空军基地
    if (!state.pixelSandboxEnabled) maybeAutoExpandAiLogistics(state, nowMs);

    return { moved, delivered, intercepted, rerouted, completedRails };
}
