/**
 * @file tacticalTileOrders.js
 * @description 路线 A 战术微地块指令签发与前线工事建设：
 *              统一承接玩家操作、本地 AI、LLM AI、战区参谋长与 MCP 外部代理：
 *              - MOVE_TO_TILE：沿己方/盟友微地块最短陆路调动；
 *              - ASSAULT_TILE：指定进攻某敌方或中立微地块（若未紧贴则先机动至最佳接敌口再进攻）；
 *              - FRONTLINE_ADVANCE：多编队集团军自动沿战线多方向分兵推进目标行政省/敌军阵线；
 *              - BUILD_TILE_DEFENSE：在己方任意微地块一键建造前线工事/补给站/野战防空。
 */

import {
    addOrUpgradeTileBuildingInMap,
    cloneTacticalTilesForMutation,
    getTileBuildingList,
    getTileBuildingSlotUsage,
    getTileOwner,
    hasTacticalTileMap,
    isImpassableObstacleTile,
    pickTileAtPlane,
    syncMacroStatesFromTacticalTiles,
} from './tacticalTileState.js';
import { makeHexKey } from '../campaignMap/hexGridMath.js';
import { deductRailMaterials, getAvailableRailMaterials } from './orders/tacticalConstructionResources.js';
import {
    findShortestFriendlyHexPathToRailNetwork,
    isRailEntryBuilt,
    isRailEntryIntact,
    isRailEntryUnderConstruction,
    rebuildRailEdges,
    resolveRailConstructionQuote,
} from './tacticalRailNetwork.js';
import { querySovereigntyAtPlane } from '../sovereignty/sovereigntyField.js';
import { TACTICAL_BUILDING_ALIASES, TACTICAL_DEFENSE_CATALOG } from './orders/tacticalConstructionCatalog.js';

export { TACTICAL_DEFENSE_CATALOG, TACTICAL_BUILDING_CATALOG, TACTICAL_LANDMARK_CATALOG } from './orders/tacticalConstructionCatalog.js';
export { getAvailableFactionResource, deductFactionResource, addFactionResource, getAvailableRailMaterials, deductRailMaterials } from './orders/tacticalConstructionResources.js';
export { createTacticalTileMission } from './orders/tacticalTileMovementOrders.js';

/**
 * 在己方实控六角格修筑/抢修铁路，需投入资金、大量工程物资与施工工期；
 * 支持 `autoConnectCorridor` 一键把选中格接通回己方铁路网，支持 `repairAllInState` 一键抢修本省所有损毁铁轨。
 */
export function constructTacticalTileRailway(state, {
    factionId,
    tileId = null,
    stateId = null,
    q = null,
    r = null,
    planeX = null,
    planeY = null,
    autoConnectCorridor = false,
    repairAllInState = false,
    instant = false,
    nowMs = 0,
} = {}) {
    if (!hasTacticalTileMap(state)) {
        return { ok: false, error: '当前地图未启用六角格铁路系统。' };
    }
    const faction = state.factions?.[factionId];
    if (!faction) {
        return { ok: false, error: '无效势力。' };
    }
    const hexLookupTid = (q !== null && r !== null && Number.isInteger(Number(q)) && Number.isInteger(Number(r)))
        ? state.campaignMap.hexGrid?.tileIdByHexKey?.[makeHexKey(Number(q), Number(r))]
        : null;
    let tile = tileId
        ? state.campaignMap.tilesById?.[tileId]
        : (hexLookupTid
            ? state.campaignMap.tilesById?.[hexLookupTid]
            : (Number.isFinite(Number(planeX)) && Number.isFinite(Number(planeY))
                ? pickTileAtPlane(state.campaignMap, Number(planeX), Number(planeY))
                : null));

    const tt = cloneTacticalTilesForMutation(state.tacticalTiles);
    const railMap = { ...(tt.railByTileId || {}) };
    const availableMoney = Math.max(0, (Number(faction.money) || 0) - (Number(faction.reservedMoney) || 0));
    const availableMaterials = getAvailableRailMaterials(state, factionId);

    // 省域一键抢修全部损毁铁路
    if (repairAllInState) {
        const targetState = stateId || tile?.stateId;
        const reg = targetState ? state.campaignMap.regionsById?.[targetState] : null;
        if (!reg || !Array.isArray(reg.tileIds)) {
            return { ok: false, error: '未定位到需要抢修铁路的行政省。' };
        }
        const damagedIds = reg.tileIds.filter((tid) => (
            getTileOwner(state, tid) === factionId
            && isRailEntryBuilt(railMap[tid])
            && !isRailEntryIntact(railMap[tid])
            && !isRailEntryUnderConstruction(railMap[tid])
        ));
        if (damagedIds.length === 0) {
            return { ok: false, error: '该省目前没有需要抢修的损毁铁路。' };
        }
        let totalMoney = 0;
        let totalSupplies = 0;
        let maxDuration = 0;
        const repairedIds = [];
        for (let i = 0; i < damagedIds.length; i += 1) {
            const tid = damagedIds[i];
            const tObj = state.campaignMap.tilesById?.[tid];
            const quote = resolveRailConstructionQuote(tObj, { isRepair: true });
            if (totalMoney + quote.moneyCost > availableMoney || totalSupplies + quote.supplyCost > availableMaterials) {
                break;
            }
            totalMoney += quote.moneyCost;
            totalSupplies += quote.supplyCost;
            maxDuration = Math.max(maxDuration, quote.durationMs);
            railMap[tid] = instant
                ? { level: Math.max(1, Number(railMap[tid]?.level) || 1), damaged: false }
                : {
                    level: Math.max(1, Number(railMap[tid]?.level) || 1),
                    damaged: true,
                    underConstruction: true,
                    isRepair: true,
                    buildProgress: 0,
                    buildDurationMs: quote.durationMs,
                    builderFactionId: factionId,
                    startedAtMs: nowMs,
                };
            repairedIds.push(tid);
        }
        if (repairedIds.length === 0) {
            const firstQuote = resolveRailConstructionQuote(state.campaignMap.tilesById?.[damagedIds[0]], { isRepair: true });
            return {
                ok: false,
                error: `资金或物资不足，抢修损毁铁路每段需 $${firstQuote.moneyCost} + ${firstQuote.supplyCost} 物资（当前可用物资 ${availableMaterials}）。`,
            };
        }
        state.factions = {
            ...state.factions,
            [factionId]: {
                ...faction,
                money: Number(((Number(faction.money) || 0) - totalMoney).toFixed(2)),
            },
        };
        deductRailMaterials(state, factionId, totalSupplies, targetState, nowMs);
        tt.railByTileId = railMap;
        tt.railEdges = rebuildRailEdges(railMap, state.campaignMap.tileAdjacencyById || {});
        tt.revision = (Number(tt.revision) || 0) + 1;
        tt.structureRevision = (Number(tt.structureRevision) || 0) + 1;
        tt.railRevision = (Number(tt.railRevision) || 0) + 1;
        state.tacticalTiles = tt;
        syncMacroStatesFromTacticalTiles(state, nowMs, { targetStateIds: [targetState] });
        return {
            ok: true,
            repaired: true,
            underConstruction: !instant,
            tileId: repairedIds[0],
            tileIds: repairedIds,
            builtCount: repairedIds.length,
            tileName: state.territories?.[targetState]?.name || targetState,
            stateId: targetState,
            kind: 'railway',
            level: 1,
            cost: totalMoney,
            supplyCost: totalSupplies,
            durationMs: instant ? 0 : maxDuration,
        };
    }

    if (!tile) {
        return { ok: false, error: '未选中有效的陆地六角格。' };
    }
    const isContinuousMountain = Boolean(
        state?.pixelSandboxEnabled
        && Number.isFinite(tile.planeX)
        && Number.isFinite(tile.planeY)
        && querySovereigntyAtPlane(state, tile.planeX, tile.planeY).isMountain,
    );
    if (isImpassableObstacleTile(tile) || isContinuousMountain) {
        return { ok: false, error: '山脉地块属于天然障碍，无法修筑铁路，请绕山铺轨。' };
    }
    if (getTileOwner(state, tile.id) !== factionId) {
        return { ok: false, error: '仅可在己方实控六角格修筑或抢修铁路。' };
    }

    const existing = railMap[tile.id];

    if (isRailEntryUnderConstruction(existing)) {
        const pct = Math.round((Number(existing.buildProgress) || 0) * 100);
        return { ok: false, error: `${tile.name} 的铁路工程正在施工中（进度 ${pct}%）。` };
    }

    // 抢修损毁铁轨
    if (isRailEntryBuilt(existing) && !isRailEntryIntact(existing)) {
        const quote = resolveRailConstructionQuote(tile, { isRepair: true });
        if (availableMoney < quote.moneyCost) {
            return { ok: false, error: `资金不足，抢修损毁铁路需要 $${quote.moneyCost}（另需 ${quote.supplyCost} 物资）。` };
        }
        if (availableMaterials < quote.supplyCost) {
            return { ok: false, error: `工程物资不足，抢修损毁铁路需要 ${quote.supplyCost} 物资（当前可用 ${availableMaterials}）。` };
        }
        state.factions = {
            ...state.factions,
            [factionId]: {
                ...faction,
                money: Number(((Number(faction.money) || 0) - quote.moneyCost).toFixed(2)),
            },
        };
        deductRailMaterials(state, factionId, quote.supplyCost, tile.stateId, nowMs);
        railMap[tile.id] = instant
            ? { level: Math.max(1, Number(existing.level) || 1), damaged: false }
            : {
                level: Math.max(1, Number(existing.level) || 1),
                damaged: true,
                underConstruction: true,
                isRepair: true,
                buildProgress: 0,
                buildDurationMs: quote.durationMs,
                builderFactionId: factionId,
                startedAtMs: nowMs,
            };
        tt.railByTileId = railMap;
        tt.railEdges = rebuildRailEdges(railMap, state.campaignMap.tileAdjacencyById || {});
        tt.revision = (Number(tt.revision) || 0) + 1;
        tt.structureRevision = (Number(tt.structureRevision) || 0) + 1;
        tt.railRevision = (Number(tt.railRevision) || 0) + 1;
        state.tacticalTiles = tt;
        syncMacroStatesFromTacticalTiles(state, nowMs, { targetStateIds: [tile.stateId] });
        return {
            ok: true,
            repaired: true,
            underConstruction: !instant,
            tileId: tile.id,
            tileIds: [tile.id],
            builtCount: 1,
            tileName: tile.name,
            stateId: tile.stateId,
            kind: 'railway',
            level: 1,
            cost: quote.moneyCost,
            supplyCost: quote.supplyCost,
            durationMs: instant ? 0 : quote.durationMs,
        };
    }

    if (isRailEntryIntact(existing)) {
        return { ok: false, error: `${tile.name} 已建成完好铁路。` };
    }

    let targetsToBuild = [tile.id];
    if (autoConnectCorridor) {
        const corridor = findShortestFriendlyHexPathToRailNetwork(state, tile.id, factionId);
        if (Array.isArray(corridor) && corridor.length > 0) {
            targetsToBuild = corridor;
        }
    }

    const builtIds = [];
    let totalCost = 0;
    let totalSupplies = 0;
    let maxDurationMs = 0;
    for (let i = 0; i < targetsToBuild.length; i += 1) {
        const tid = targetsToBuild[i];
        const entry = railMap[tid];
        if (isRailEntryIntact(entry) || isRailEntryUnderConstruction(entry)) continue;
        const targetTileObj = state.campaignMap.tilesById?.[tid] || tile;
        const isRepairStep = isRailEntryBuilt(entry);
        const quote = resolveRailConstructionQuote(targetTileObj, { isRepair: isRepairStep });
        if (totalCost + quote.moneyCost > availableMoney || totalSupplies + quote.supplyCost > availableMaterials) {
            break;
        }
        totalCost += quote.moneyCost;
        totalSupplies += quote.supplyCost;
        maxDurationMs = Math.max(maxDurationMs, quote.durationMs);
        railMap[tid] = instant
            ? { level: 1, damaged: false }
            : {
                level: 1,
                damaged: isRepairStep,
                underConstruction: true,
                isRepair: isRepairStep,
                buildProgress: 0,
                buildDurationMs: quote.durationMs,
                builderFactionId: factionId,
                startedAtMs: nowMs,
            };
        builtIds.push(tid);
    }

    if (builtIds.length === 0) {
        const firstQuote = resolveRailConstructionQuote(tile, { isRepair: false });
        if (availableMoney < firstQuote.moneyCost) {
            return { ok: false, error: `资金不足，铺设铁路需要 $${firstQuote.moneyCost} + ${firstQuote.supplyCost} 物资（工期 ${(firstQuote.durationMs / 1000).toFixed(1)}s）。` };
        }
        return { ok: false, error: `工程物资不足，铺设铁路需要 ${firstQuote.supplyCost} 物资（当前可用 ${availableMaterials}，资金需 $${firstQuote.moneyCost}）。` };
    }

    state.factions = {
        ...state.factions,
        [factionId]: {
            ...faction,
            money: Number(((Number(faction.money) || 0) - totalCost).toFixed(2)),
        },
    };
    deductRailMaterials(state, factionId, totalSupplies, tile.stateId, nowMs);
    tt.railByTileId = railMap;
    tt.railEdges = rebuildRailEdges(railMap, state.campaignMap.tileAdjacencyById || {});
    tt.revision = (Number(tt.revision) || 0) + 1;
    tt.structureRevision = (Number(tt.structureRevision) || 0) + 1;
    tt.railRevision = (Number(tt.railRevision) || 0) + 1;
    state.tacticalTiles = tt;
    const touchedStateIds = builtIds
        .map((tid) => state.campaignMap.tilesById?.[tid]?.stateId)
        .filter(Boolean);
    syncMacroStatesFromTacticalTiles(state, nowMs, { targetStateIds: touchedStateIds });

    return {
        ok: true,
        repaired: false,
        underConstruction: !instant,
        tileId: tile.id,
        tileIds: builtIds,
        builtCount: builtIds.length,
        tileName: tile.name,
        stateId: tile.stateId,
        kind: 'railway',
        level: 1,
        cost: totalCost,
        supplyCost: totalSupplies,
        durationMs: instant ? 0 : maxDurationMs,
    };
}

/**
 * 在己方实控微地块上建造或升级全品类战略/战术建筑（每格有建筑槽位上限，避免所有建筑扎堆单格）。
 */
export function constructTacticalTileDefense(state, {
    factionId,
    tileId = null,
    stateId = null,
    q = null,
    r = null,
    planeX = null,
    planeY = null,
    kind = 'fortification',
    autoConnectCorridor = false,
    repairAllInState = false,
    instant = false,
    nowMs = 0,
} = {}) {
    if (!hasTacticalTileMap(state)) {
        return { ok: false, error: '当前地图未启用战术微地块建造。' };
    }
    const rawKind = String(kind || '').trim().toLowerCase();
    const cleanKind = TACTICAL_BUILDING_ALIASES[rawKind] || rawKind;
    if (cleanKind === 'railway') {
        return constructTacticalTileRailway(state, {
            factionId,
            tileId,
            stateId,
            q,
            r,
            planeX,
            planeY,
            autoConnectCorridor,
            repairAllInState,
            instant,
            nowMs,
        });
    }
    const profile = TACTICAL_DEFENSE_CATALOG[cleanKind];
    if (!profile) {
        return { ok: false, error: `不支持的微地块建筑类型：${kind}` };
    }
    const faction = state.factions?.[factionId];
    if (!faction) {
        return { ok: false, error: '无效势力。' };
    }
    const hexLookupTid = (q !== null && r !== null && Number.isInteger(Number(q)) && Number.isInteger(Number(r)))
        ? state.campaignMap.hexGrid?.tileIdByHexKey?.[makeHexKey(Number(q), Number(r))]
        : null;
    const tile = tileId
        ? state.campaignMap.tilesById?.[tileId]
        : (hexLookupTid
            ? state.campaignMap.tilesById?.[hexLookupTid]
            : (Number.isFinite(Number(planeX)) && Number.isFinite(Number(planeY))
                ? pickTileAtPlane(state.campaignMap, Number(planeX), Number(planeY))
                : null));
    if (!tile) {
        return { ok: false, error: '未选中有效的陆地微地块。' };
    }
    const isContinuousMountain = Boolean(
        state?.pixelSandboxEnabled
        && Number.isFinite(tile.planeX)
        && Number.isFinite(tile.planeY)
        && querySovereigntyAtPlane(state, tile.planeX, tile.planeY).isMountain,
    );
    if (isImpassableObstacleTile(tile) || isContinuousMountain) {
        return { ok: false, error: `山脉属于不可通行与不可建造的天然障碍地块，无法修筑${profile.zh}。` };
    }
    if (getTileOwner(state, tile.id) !== factionId) {
        return { ok: false, error: `仅可在己方实控微地块修筑${profile.zh}。` };
    }
    if (profile.requireCoast && !tile.isCoast) {
        return { ok: false, error: `${tile.name} 非沿海微地块，请选择濒海六角格建造${profile.zh}。` };
    }

    const tt = cloneTacticalTilesForMutation(state.tacticalTiles);
    const isGenericBuilding = profile.storageMode === 'building';
    let curLevel = 0;
    if (isGenericBuilding) {
        const list = getTileBuildingList(tt, tile.id);
        const existing = list.find((b) => b.kind === profile.kind);
        curLevel = Number(existing?.level) || 0;
    } else {
        const map = tt[profile.field] || {};
        curLevel = Number(map[tile.id]) || 0;
    }

    if (curLevel >= profile.maxLevel) {
        return { ok: false, error: `${tile.name} 的${profile.zh}已达最高等级 Lv.${profile.maxLevel}。` };
    }

    // 检查单格建筑槽位上限（同格升级已有建筑不额外占槽；新建建筑受单格槽位上限约束，防止全部扎堆！）
    const usage = getTileBuildingSlotUsage(tt, tile.id, tile);
    if (profile.usesSlot && curLevel === 0 && usage.used >= usage.max) {
        return {
            ok: false,
            error: `${tile.name} 建筑槽位已满（${usage.used}/${usage.max}），请选择本省其他微地块建造${profile.zh}。`,
        };
    }

    const cost = Math.round(profile.costMoney * (1 + curLevel * 0.45));
    const availableMoney = Math.max(0, (Number(faction.money) || 0) - (Number(faction.reservedMoney) || 0));
    if (availableMoney < cost) {
        return { ok: false, error: `资金不足，建造${profile.zh}需要 $${cost}。` };
    }

    state.factions = {
        ...state.factions,
        [factionId]: {
            ...faction,
            money: Number(((Number(faction.money) || 0) - cost).toFixed(2)),
        },
    };
    let nextLevel = curLevel + 1;
    if (isGenericBuilding) {
        nextLevel = addOrUpgradeTileBuildingInMap(tt.buildingsByTileId, tile.id, profile.kind, profile.maxLevel);
    } else {
        const map = tt[profile.field] || {};
        map[tile.id] = nextLevel;
        tt[profile.field] = map;
    }
    tt.revision = (Number(tt.revision) || 0) + 1;
    tt.structureRevision = (Number(tt.structureRevision) || 0) + 1;
    state.tacticalTiles = tt;

    syncMacroStatesFromTacticalTiles(state, nowMs, { targetStateIds: [tile.stateId] });
    return {
        ok: true,
        tileId: tile.id,
        tileName: tile.name,
        stateId: tile.stateId,
        kind: profile.kind,
        level: nextLevel,
        cost,
        slotUsed: curLevel === 0 ? usage.used + 1 : usage.used,
        slotMax: usage.max,
    };
}
