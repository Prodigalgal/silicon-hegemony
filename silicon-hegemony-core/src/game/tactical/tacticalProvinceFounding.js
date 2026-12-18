/**
 * @file tacticalProvinceFounding.js
 * @description 文明风「开局核心单省 + 工兵开拓队建省 + 自动抓取周边微地块」系统：
 *              1. 开局各势力（含 AI）仅拥有 1 座核心首都行省，广袤大陆其余六角格为自然未开拓荒野地形；
 *              2. 玩家与 AI 可耗费资金与工程物资，向合格荒野六角格派出「工兵开拓队 (Engineer Pioneer)」；
 *              3. 工兵队沿陆路真实行军（己方铁路加速 2.1x）并在目的地施工筑城，竣工后建立新行省，
 *                 自动纳管周边 1~2 圈未归属微地块、建立定居点与初始民用设施、自动连通邻省拓扑！
 */

import { getAlliedFactionIds } from '../diplomacySystem.js';
import { hexDistance } from '../campaignMap/hexGridMath.js';
import { planeToLonLat } from '../campaignMap/campaignMapGenerator.js';
import { divideAmmunitionBudget, RESOURCE_TYPES } from '../economyResourceCatalog.js';
import { getFactionEraIndex } from '../eras/eraIndex.js';
import {
    OCCUPATION_STATUSES,
    createOccupationState,
    createSettlement,
    indexSettlements,
} from '../totalWarSandboxSchema.js';
import {
    buildTerritoryFacilitiesSnapshot,
    syncSettlementIndustryFromFacilities,
    syncTerritoryFieldsFromFacilities,
} from '../formations/territoryFacilities.js';
import { buildCameraHint, queueWorldEvent } from '../../engine/realtime/realtimeWorldEvents.js';
import {
    addOrUpgradeTileBuildingInMap,
    cloneTacticalTilesForMutation,
    hasTacticalTileMap,
    isImpassableObstacleTile,
    syncMacroStatesFromTacticalTiles,
} from './tacticalTileState.js';
import { isRailEntryIntact } from './tacticalRailNetwork.js';
import {
    addFactionResource,
    deductFactionResource,
    deductRailMaterials,
    getAvailableFactionResource,
    getAvailableRailMaterials,
} from './tacticalTileOrders.js';

export const PROVINCE_FOUND_COST_MONEY = 420;
export const PROVINCE_FOUND_EXTRA_MONEY_STEP = 120;
export const PROVINCE_FOUND_MAX_MONEY = 1140;
export const PROVINCE_FOUND_COST_SUPPLIES = 65;
export const PROVINCE_FOUND_COST_FOOD = 45;
export const PROVINCE_FOUND_COST_FUEL = 24;
export const PROVINCE_FOUND_COST_POPULATION = 35000;
export const PROVINCE_FOUND_MIN_ORIGIN_POP = 60000;
export const PROVINCE_FOUND_BUILD_TIME_MS = 6500;
export const PIONEER_BASE_SPEED_TILES_PER_SEC = 0.48;
export const PIONEER_RAIL_SPEED_MULT = 2.0;
export const PROVINCE_FOUND_MIN_HUB_HEX_DIST = 2;
export const PROVINCE_FOUND_MAX_AUTO_CLAIM_TILES = 7;

const TERRAIN_FOUND_MODIFIERS = Object.freeze({
    PLAINS: Object.freeze({ matMult: 1.0, foodMult: 1.0, fuelMult: 1.0, timeMult: 1.0 }),
    URBAN: Object.freeze({ matMult: 1.0, foodMult: 1.0, fuelMult: 1.0, timeMult: 1.0 }),
    FOREST: Object.freeze({ matMult: 1.10, foodMult: 1.0, fuelMult: 1.10, timeMult: 1.15 }),
    DESERT: Object.freeze({ matMult: 1.05, foodMult: 1.15, fuelMult: 1.15, timeMult: 1.20 }),
    SWAMP: Object.freeze({ matMult: 1.18, foodMult: 1.05, fuelMult: 1.18, timeMult: 1.30 }),
    MOUNTAINS: Object.freeze({ matMult: 1.25, foodMult: 1.10, fuelMult: 1.25, timeMult: 1.40 }),
    MOUNTAIN: Object.freeze({ matMult: 1.25, foodMult: 1.10, fuelMult: 1.25, timeMult: 1.40 }),
});

const FRONTIER_PROVINCE_NAMES = Object.freeze([
    ['星港', 'Starport'],
    ['苍岩', 'Cangyan'],
    ['青原', 'Qingyuan'],
    ['铁关', 'Ironpass'],
    ['明州', 'Mingzhou'],
    ['朔方', 'Shuofang'],
    ['玉门', 'Yumen'],
    ['临川', 'Linchuan'],
    ['白沙', 'Baisha'],
    ['松岭', 'Songling'],
    ['云泽', 'Yunze'],
    ['龙湾', 'Longwan'],
    ['望海', 'Wanghai'],
    ['安平', 'Anping'],
    ['永宁', 'Yongning'],
    ['赤崖', 'Redcliff'],
    ['金沙', 'Goldensand'],
    ['北庭', 'Beiting'],
    ['海安', 'Haian'],
    ['石桥', 'Stonebridge'],
    ['竹林', 'Bamboo Grove'],
    ['枫渡', 'Mapleford'],
    ['清河', 'Qinghe'],
    ['兴隆', 'Xinglong'],
]);

function tileHexDist(tileA, tileB) {
    if (!tileA || !tileB) return 999;
    if (Number.isInteger(tileA.q) && Number.isInteger(tileA.r) && Number.isInteger(tileB.q) && Number.isInteger(tileB.r)) {
        return hexDistance(tileA, tileB);
    }
    const r = Math.max(0.012, Number(tileA.radius) || Number(tileB.radius) || 0.02);
    return Math.round(Math.hypot((tileA.planeX ?? 0) - (tileB.planeX ?? 0), (tileA.planeY ?? 0) - (tileB.planeY ?? 0)) / (r * 1.75));
}

function getFoundedHubTileIds(state) {
    const regionsById = state?.campaignMap?.regionsById || {};
    const territories = state?.territories || {};
    const hubs = [];
    for (const sid in regionsById) {
        if (!Object.hasOwn(regionsById, sid)) continue;
        const t = territories[sid];
        if (!t) continue;
        const isFounded = Boolean(t.owner || t.founded === true || t.isWilderness === false);
        if (!isFounded && t.isWilderness === true) continue;
        if (!t.owner && t.isWilderness === true) continue;
        const hid = regionsById[sid]?.hubTileId;
        if (hid) hubs.push(hid);
    }
    return hubs;
}

function findPioneerPassablePath(state, startTileId, targetTileId, factionId, maxSteps = 48) {
    const tilesById = state?.campaignMap?.tilesById || {};
    const adj = state?.campaignMap?.tileAdjacencyById || {};
    const ownerMap = state?.tacticalTiles?.ownerByTileId || {};
    if (!tilesById[startTileId] || !tilesById[targetTileId]) return null;
    if (isImpassableObstacleTile(tilesById[startTileId]) || isImpassableObstacleTile(tilesById[targetTileId])) {
        return null;
    }
    if (startTileId === targetTileId) return [startTileId];
    const allies = new Set(getAlliedFactionIds(state, factionId));

    const parent = new Map([[startTileId, null]]);
    const dist = new Map([[startTileId, 0]]);
    const queue = [startTileId];
    for (let head = 0; head < queue.length; head += 1) {
        const cur = queue[head];
        const d = dist.get(cur) || 0;
        if (d >= maxSteps) continue;
        const nbs = adj[cur] || [];
        for (let i = 0; i < nbs.length; i += 1) {
            const nb = nbs[i];
            if (parent.has(nb)) continue;
            // 山脉为不可通行天然障碍，工兵队必须绕山行进
            if (isImpassableObstacleTile(tilesById[nb])) continue;
            const owner = ownerMap[nb] ?? null;
            // 工兵队可穿过己方/盟友实控格与无主荒野格，不可穿越敌对或第三方实控领土
            if (owner && owner !== factionId && !allies.has(owner)) continue;
            parent.set(nb, cur);
            dist.set(nb, d + 1);
            if (nb === targetTileId) {
                const path = [];
                let ptr = nb;
                while (ptr) {
                    path.push(ptr);
                    ptr = parent.get(ptr);
                }
                path.reverse();
                return path;
            }
            queue.push(nb);
        }
    }
    return null;
}

function getFactionOriginHubIds(state, factionId) {
    const regionsById = state?.campaignMap?.regionsById || {};
    const territories = state?.territories || {};
    const ownerMap = state?.tacticalTiles?.ownerByTileId || {};
    const origins = [];
    Object.values(territories).forEach((t) => {
        if (!t || t.owner !== factionId) return;
        const reg = regionsById[t.id];
        if (!reg) return;
        const hid = (reg.hubTileId && ownerMap[reg.hubTileId] === factionId)
            ? reg.hubTileId
            : (reg.tileIds || []).find((tid) => ownerMap[tid] === factionId);
        if (hid) origins.push({ tileId: hid, isCapital: Boolean(t.is_capital) });
    });
    origins.sort((a, b) => Number(b.isCapital) - Number(a.isCapital));
    return origins.map((o) => o.tileId);
}

/**
 * 校验目标微地块是否允许由工兵开拓队建立新行省。
 */
export function canFoundProvinceAtTile(state, factionId, targetTileId) {
    const fail = (msg) => ({ ok: false, reason: msg, error: msg });
    if (!hasTacticalTileMap(state) || !factionId || !targetTileId) {
        return fail('当前地图不支持工兵建省。');
    }
    const tilesById = state.campaignMap.tilesById || {};
    const tile = tilesById[targetTileId];
    if (!tile) {
        return fail('未选择有效陆地微地块。');
    }
    if (isImpassableObstacleTile(tile)) {
        return fail('山脉属于不可通行的天然障碍地块，无法建造、占领或开拓新行省。');
    }
    const owner = state.tacticalTiles.ownerByTileId?.[targetTileId] ?? null;
    if (owner && owner !== factionId) {
        return fail('该微地块已被其他势力占领，无法派遣工兵建省。');
    }
    const parentT = tile.stateId ? state.territories?.[tile.stateId] : null;
    if (owner === factionId && parentT && !parentT.isWilderness && state.campaignMap.regionsById?.[tile.stateId]?.hubTileId === targetTileId) {
        return fail(`${tile.name} 已是行省首府中心。`);
    }

    const foundedHubs = getFoundedHubTileIds(state);
    for (let i = 0; i < foundedHubs.length; i += 1) {
        const hubTile = tilesById[foundedHubs[i]];
        if (!hubTile) continue;
        const d = tileHexDist(tile, hubTile);
        if (d < PROVINCE_FOUND_MIN_HUB_HEX_DIST) {
            return fail(`距离既有行省首府过近（至少间隔 ${PROVINCE_FOUND_MIN_HUB_HEX_DIST} 格）才能新建行省。`);
        }
    }

    const activePioneers = Array.isArray(state.tacticalTiles?.pioneers) ? state.tacticalTiles.pioneers : [];
    for (let i = 0; i < activePioneers.length; i += 1) {
        const p = activePioneers[i];
        if (!p || !p.targetTileId) continue;
        const pt = tilesById[p.targetTileId];
        if (pt && tileHexDist(tile, pt) < PROVINCE_FOUND_MIN_HUB_HEX_DIST) {
            return fail('附近已有工兵开拓队正在建省，请另选开拓点。');
        }
    }

    const origins = getFactionOriginHubIds(state, factionId);
    if (origins.length === 0) {
        return fail('没有可派出工兵队的己方核心行省。');
    }
    let bestRoute = null;
    let bestOrigin = null;
    for (let i = 0; i < origins.length; i += 1) {
        const candidate = findPioneerPassablePath(state, origins[i], targetTileId, factionId);
        if (candidate && candidate.length >= 2 && (!bestRoute || candidate.length < bestRoute.length)) {
            bestRoute = candidate;
            bestOrigin = origins[i];
        }
    }
    if (!bestRoute) {
        return fail('工兵队无法经陆路通行至该开拓点（可能被海洋或敌军封锁）。');
    }

    return { ok: true, originTileId: bestOrigin, routeTileIds: bestRoute };
}

/**
 * 计算工兵队开拓新建行省的多资源实时报价（随已有行省数递进 + 地形施工难度系数）：
 * 消耗资金、工业建材、粮食、燃油与出发省移民人口。
 */
export function getProvinceFoundingQuote(state, factionId, targetTileId = null, originTileId = null) {
    const faction = state?.factions?.[factionId] || null;
    const territories = state?.territories || {};
    const tilesById = state?.campaignMap?.tilesById || {};
    const ownedProvinces = Object.values(territories).filter((t) => t && t.owner === factionId);
    const ownedCount = Math.max(1, ownedProvinces.length);
    const extraCount = Math.max(0, ownedCount - 1);

    const targetTile = targetTileId ? tilesById[targetTileId] : null;
    const terrKey = String(targetTile?.terrain || 'PLAINS').toUpperCase();
    const tMod = TERRAIN_FOUND_MODIFIERS[terrKey] || TERRAIN_FOUND_MODIFIERS.PLAINS;

    const moneyCost = Math.min(PROVINCE_FOUND_MAX_MONEY, PROVINCE_FOUND_COST_MONEY + extraCount * PROVINCE_FOUND_EXTRA_MONEY_STEP);
    const materialsCost = Math.min(180, Math.round((PROVINCE_FOUND_COST_SUPPLIES + extraCount * 20) * tMod.matMult));
    const foodCost = Math.min(130, Math.round((PROVINCE_FOUND_COST_FOOD + extraCount * 15) * tMod.foodMult));
    const fuelCost = Math.min(80, Math.round((PROVINCE_FOUND_COST_FUEL + extraCount * 8) * tMod.fuelMult));
    const populationCost = Math.min(85000, PROVINCE_FOUND_COST_POPULATION + extraCount * 8000);
    const buildDurationMs = Math.round(PROVINCE_FOUND_BUILD_TIME_MS * tMod.timeMult);

    const originTile = originTileId ? tilesById[originTileId] : null;
    const preferredOriginT = (originTile?.stateId && territories[originTile.stateId]?.owner === factionId)
        ? territories[originTile.stateId]
        : null;
    const sortedOrigins = [...ownedProvinces].sort((a, b) => (
        (Number(b.population) || 0) - (Number(a.population) || 0)
    ));
    const originTerritory = (preferredOriginT && ((Number(preferredOriginT.population) || 0) - PROVINCE_FOUND_MIN_ORIGIN_POP) >= populationCost)
        ? preferredOriginT
        : (sortedOrigins[0] || preferredOriginT || null);

    const availMoney = faction
        ? Math.max(0, Math.floor((Number(faction.money) || 0) - (Number(faction.reservedMoney) || 0)))
        : 0;
    const availMaterials = factionId ? getAvailableRailMaterials(state, factionId) : 0;
    const availFood = factionId ? getAvailableFactionResource(state, factionId, RESOURCE_TYPES.FOOD) : 0;
    const availFuel = factionId ? getAvailableFactionResource(state, factionId, RESOURCE_TYPES.FUEL) : 0;
    const availPop = originTerritory
        ? Math.max(0, Math.floor((Number(originTerritory.population) || 0) - PROVINCE_FOUND_MIN_ORIGIN_POP))
        : 0;

    let shortfallReason = null;
    if (availMoney < moneyCost) {
        shortfallReason = `资金不足：开拓新行省需 $${moneyCost}（当前可用 $${availMoney}）。`;
    } else if (availMaterials < materialsCost) {
        shortfallReason = `工业建材不足：开拓新行省需 ${materialsCost} 建材（当前可用 ${availMaterials}）。`;
    } else if (availFood < foodCost) {
        shortfallReason = `粮食储备不足：拓荒补给需 ${foodCost} 粮食（当前可用 ${availFood}）。`;
    } else if (availFuel < fuelCost) {
        shortfallReason = `燃油储备不足：工程车队需 ${fuelCost} 燃油（当前可用 ${availFuel}）。`;
    } else if (availPop < populationCost) {
        shortfallReason = `可调遣拓荒人口不足：需 ${Math.round(populationCost / 1000)}k 移民（当前可调 ${Math.round(availPop / 1000)}k）。`;
    }

    return {
        moneyCost,
        materialsCost,
        foodCost,
        fuelCost,
        populationCost,
        buildDurationMs,
        ownedProvinceCount: ownedCount,
        originTerritoryId: originTerritory?.id || null,
        terrainKey: terrKey,
        affordable: !shortfallReason,
        shortfallReason,
        available: {
            money: availMoney,
            materials: availMaterials,
            food: availFood,
            fuel: availFuel,
            population: availPop,
        },
    };
}

function pickUniqueProvinceName(state, seq) {
    const used = new Set(Object.values(state.territories || {}).map((t) => t?.name).filter(Boolean));
    for (let i = 0; i < FRONTIER_PROVINCE_NAMES.length; i += 1) {
        const idx = (seq + i) % FRONTIER_PROVINCE_NAMES.length;
        const [zh, en] = FRONTIER_PROVINCE_NAMES[idx];
        if (!used.has(zh)) {
            return { name: zh, enName: en };
        }
    }
    const base = FRONTIER_PROVINCE_NAMES[seq % FRONTIER_PROVINCE_NAMES.length];
    return { name: `${base[0]}${seq}`, enName: `${base[1]} ${seq}` };
}

/**
 * 工兵开拓队抵达目标格完成建省：建立/激活新行省，并自动抓取周边 1~2 圈未归属微地块归入该省。
 */
export function completeProvinceFounding(state, tt, pioneer, nowMs = 0) {
    const targetTileId = pioneer.targetTileId;
    const factionId = pioneer.factionId;
    const oldMap = state.campaignMap;
    const oldTile = oldMap?.tilesById?.[targetTileId];
    if (!oldTile || isImpassableObstacleTile(oldTile)) return null;

    const adj = oldMap.tileAdjacencyById || {};
    const ownerMap = tt.ownerByTileId || {};
    const foundedHubSet = new Set(getFoundedHubTileIds(state));

    // 1. 自动抓取附近未归属的可通行微地块（目标格 + 紧邻 1 圈 + 若干 2 圈，严格排除山脉障碍格，总计 <= 7 格）
    const grabbedIds = [targetTileId];
    const grabbedSet = new Set(grabbedIds);
    const ring1 = (adj[targetTileId] || []).filter((nb) => {
        if (grabbedSet.has(nb) || foundedHubSet.has(nb)) return false;
        if (isImpassableObstacleTile(oldMap.tilesById?.[nb])) return false;
        const o = ownerMap[nb] ?? null;
        return o === null;
    });
    ring1.forEach((nb) => {
        if (grabbedIds.length < PROVINCE_FOUND_MAX_AUTO_CLAIM_TILES) {
            grabbedIds.push(nb);
            grabbedSet.add(nb);
        }
    });

    if (grabbedIds.length < PROVINCE_FOUND_MAX_AUTO_CLAIM_TILES) {
        const ring2Map = new Map();
        ring1.forEach((r1) => {
            (adj[r1] || []).forEach((nb) => {
                if (grabbedSet.has(nb) || foundedHubSet.has(nb)) return;
                if (isImpassableObstacleTile(oldMap.tilesById?.[nb])) return;
                if ((ownerMap[nb] ?? null) !== null) return;
                // 不抢占距离其他既有首府仅 1 格的核心圈地块
                const nbTile = oldMap.tilesById[nb];
                let tooCloseToOtherHub = false;
                foundedHubSet.forEach((hid) => {
                    if (tileHexDist(nbTile, oldMap.tilesById[hid]) <= 1) {
                        tooCloseToOtherHub = true;
                    }
                });
                if (tooCloseToOtherHub) return;
                ring2Map.set(nb, (ring2Map.get(nb) || 0) + 1);
            });
        });
        const ring2Ranked = [...ring2Map.entries()]
            .sort((a, b) => b[1] - a[1] || String(a[0]).localeCompare(String(b[0])));
        for (let i = 0; i < ring2Ranked.length && grabbedIds.length < PROVINCE_FOUND_MAX_AUTO_CLAIM_TILES; i += 1) {
            const tid = ring2Ranked[i][0];
            grabbedIds.push(tid);
            grabbedSet.add(tid);
        }
    }

    // 2. 确定新行省 ID 与名称（优先复用该荒野区 ID 保持省列表简洁，若原省已存在他主则新建动态行省 ID）
    const seq = Number(tt.foundedProvinceSeq) || 1;
    tt.foundedProvinceSeq = seq + 1;
    const origStateId = oldTile.stateId;
    const origTerritory = origStateId ? state.territories?.[origStateId] : null;
    const reuseWildernessId = Boolean(origTerritory && origTerritory.isWilderness === true && !origTerritory.owner);
    const provinceId = reuseWildernessId ? origStateId : `province_${factionId}_${String(seq).padStart(3, '0')}`;
    const pickedNames = reuseWildernessId && origTerritory?.name
        ? { name: origTerritory.name, enName: origTerritory.enName || origTerritory.name }
        : pickUniqueProvinceName(state, seq);

    // 3. 写时复制更新 campaignMap（tilesById / regionsById / adjacencyById）
    const nextTilesById = { ...(oldMap.tilesById || {}) };
    const nextRegionsById = { ...(oldMap.regionsById || {}) };
    const affectedOldStates = new Set();

    grabbedIds.forEach((tid, idx) => {
        const prevT = nextTilesById[tid];
        if (!prevT) return;
        if (prevT.stateId && prevT.stateId !== provinceId) {
            affectedOldStates.add(prevT.stateId);
        }
        const isHub = tid === targetTileId;
        nextTilesById[tid] = {
            ...prevT,
            stateId: provinceId,
            isHub,
            name: isHub ? `${pickedNames.name}·城心` : `${pickedNames.name}·${idx + 1}区`,
            enName: isHub ? `${pickedNames.enName} Core` : `${pickedNames.enName} #${idx + 1}`,
        };
        ownerMap[tid] = factionId;
    });

    // 从被分走的旧荒野省中剥离已被新行省纳管的微地块
    affectedOldStates.forEach((oldSid) => {
        const oldReg = nextRegionsById[oldSid];
        if (!oldReg) return;
        const remTiles = (oldReg.tileIds || []).filter((tid) => !grabbedSet.has(tid));
        nextRegionsById[oldSid] = {
            ...oldReg,
            tileIds: remTiles,
            hubTileId: remTiles.includes(oldReg.hubTileId) ? oldReg.hubTileId : (remTiles[0] || null),
        };
    });

    const hasCoast = grabbedIds.some((tid) => Boolean(nextTilesById[tid]?.isCoast));
    const lonLat = planeToLonLat(oldTile.planeX, oldTile.planeY);
    const prevProvReg = nextRegionsById[provinceId] || {};
    nextRegionsById[provinceId] = {
        ...prevProvReg,
        id: provinceId,
        name: pickedNames.name,
        enName: pickedNames.enName,
        regionName: pickedNames.name,
        sectorCode: prevProvReg.sectorCode || `F-${String(seq).padStart(2, '0')}`,
        countryName: 'Theater',
        terrain: oldTile.terrain || 'PLAINS',
        isCoast: hasCoast,
        hubTier: Math.max(1, Number(prevProvReg.hubTier) || 1),
        planeX: oldTile.planeX,
        planeY: oldTile.planeY,
        longitude: lonLat.longitude,
        latitude: lonLat.latitude,
        tileIds: grabbedIds,
        hubTileId: targetTileId,
        polygon: oldTile.polygon || prevProvReg.polygon || [],
    };

    // 刷新受影响行省的邻接关系
    const nextAdjacencyById = { ...(oldMap.adjacencyById || {}) };
    const neighborStateSet = new Set();
    grabbedIds.forEach((tid) => {
        (adj[tid] || []).forEach((nbTid) => {
            const nbSid = nextTilesById[nbTid]?.stateId;
            if (nbSid && nbSid !== provinceId) {
                neighborStateSet.add(nbSid);
            }
        });
    });
    nextAdjacencyById[provinceId] = [...neighborStateSet];
    neighborStateSet.forEach((nbSid) => {
        const curAdj = Array.isArray(nextAdjacencyById[nbSid]) ? nextAdjacencyById[nbSid] : [];
        if (!curAdj.includes(provinceId)) {
            nextAdjacencyById[nbSid] = [...curAdj, provinceId];
        }
    });

    state.campaignMap = {
        ...oldMap,
        tilesById: nextTilesById,
        regionsById: nextRegionsById,
        adjacencyById: nextAdjacencyById,
        regionCount: Object.keys(nextRegionsById).length,
    };

    // 4. 创建/激活开发中的前沿新行省 territories 与定居点 settlements（杜绝“倒赚资源+白送工厂”漏洞！）
    const settledPop = Math.max(0, Number(pioneer?.costs?.population) || PROVINCE_FOUND_COST_POPULATION);
    const basePop = 135000 + grabbedIds.length * 22000 + settledPop;
    const baseYield = 28 + grabbedIds.length * 3;
    const newTerritory = {
        ...(origTerritory || {}),
        id: provinceId,
        name: pickedNames.name,
        enName: pickedNames.enName,
        sectorCode: nextRegionsById[provinceId].sectorCode,
        owner: factionId,
        founded: true,
        isWilderness: false,
        terrain: oldTile.terrain || 'PLAINS',
        latitude: lonLat.latitude,
        longitude: lonLat.longitude,
        planeX: oldTile.planeX,
        planeY: oldTile.planeY,
        hubTier: 1,
        isCoast: hasCoast,
        hasRail: grabbedIds.some((tid) => isRailEntryIntact(tt.railByTileId?.[tid])),
        server_node_level: 0,
        population: basePop,
        army: { regulars: 0, militia: 0 },
        satisfaction: 74,
        money_yield: baseYield,
        factories: 0,
        civilian_factories: 0,
        fort_level: 0,
        propaganda_towers: 0,
        lobbying_fatigue: 0,
        is_capital: false,
        is_supplied: true,
        supply: 120,
        field_supply: 100,
        has_supply_shortage: false,
        supply_depots: 0,
        airbases: 0,
        naval_bases: 0,
        generalId: null,
        is_blackout: false,
        partitionByFactionId: null,
    };
    const fac = buildTerritoryFacilitiesSnapshot(newTerritory);
    syncTerritoryFieldsFromFacilities(newTerritory, fac);
    state.territories = {
        ...(state.territories || {}),
        [provinceId]: newTerritory,
    };
    if (Array.isArray(state.playableTerritoryIds) && !state.playableTerritoryIds.includes(provinceId)) {
        state.playableTerritoryIds = [...state.playableTerritoryIds, provinceId];
    }
    if (Array.isArray(state.mapDisplayTerritoryIds) && !state.mapDisplayTerritoryIds.includes(provinceId)) {
        state.mapDisplayTerritoryIds = [...state.mapDisplayTerritoryIds, provinceId];
    }

    // 同步定居点与占领态（仅携带有限的拓荒启动物资，严格低于建省总投入，需后续筑城投产回本）
    const sandbox = state.totalWarSandbox;
    if (sandbox?.settlements?.byId) {
        const settleId = sandbox.settlements.byTerritoryId?.[provinceId] || `settlement:${provinceId}`;
        const existingS = sandbox.settlements.byId[settleId];
        const nextS = existingS
            ? { ...existingS, factionId, name: pickedNames.name, population: basePop, updatedAtMs: nowMs }
            : createSettlement({
                id: settleId,
                factionId,
                territoryId: provinceId,
                name: pickedNames.name,
                population: basePop,
                housingCapacity: Math.round(basePop * 1.25),
                storage: {
                    [RESOURCE_TYPES.FOOD]: 20,
                    [RESOURCE_TYPES.POWER]: 28,
                    [RESOURCE_TYPES.FUEL]: 12,
                    [RESOURCE_TYPES.INDUSTRIAL_MATERIALS]: 22,
                    ...divideAmmunitionBudget(10, getFactionEraIndex(state.factions?.[factionId], 3), 0),
                    [RESOURCE_TYPES.MEDICINE]: 14,
                    [RESOURCE_TYPES.CHIPS]: 4,
                    [RESOURCE_TYPES.COMPUTE]: 6,
                },
                updatedAtMs: nowMs,
            });
        syncSettlementIndustryFromFacilities(nextS, fac);
        const allSettlements = Object.values({
            ...sandbox.settlements.byId,
            [settleId]: nextS,
        });
        sandbox.settlements = indexSettlements(allSettlements);
    }
    if (sandbox?.occupation?.byTerritoryId) {
        sandbox.occupation = {
            ...sandbox.occupation,
            byTerritoryId: {
                ...sandbox.occupation.byTerritoryId,
                [provinceId]: createOccupationState({
                    territoryId: provinceId,
                    controllerFactionId: factionId,
                    status: OCCUPATION_STATUSES.CONTROLLED,
                    contested: false,
                    progressByFactionId: { [factionId]: 1 },
                    updatedAtMs: nowMs,
                }),
            },
        };
    }

    // 工兵开拓队占领新地块建立行省后，默认在核心落脚格产出一座「主城 Lv.1」地标建筑（不占用常规经济建筑槽位）
    if (!tt.buildingsByTileId) tt.buildingsByTileId = {};
    addOrUpgradeTileBuildingInMap(tt.buildingsByTileId, targetTileId, 'main_city', 3);

    tt.ownerByTileId = ownerMap;
    tt.revision = (Number(tt.revision) || 0) + 1;
    tt.ownerRevision = (Number(tt.ownerRevision) || 0) + 1;
    tt.structureRevision = (Number(tt.structureRevision) || 0) + 1;

    const fName = state.factions?.[factionId]?.name || factionId;
    queueWorldEvent(state, {
        category: 'settlement',
        severity: 'important',
        factionIds: [factionId],
        territoryIds: [provinceId],
        tileId: targetTileId,
        watchPriority: 80,
        cameraHint: buildCameraHint(state, [provinceId]),
        dedupeKey: `province_founded:${provinceId}`,
        title: `新行省「${pickedNames.name}」正式建立！`,
        summary: `${fName} 的工兵开拓队建成新行省「${pickedNames.name}」，默认落成主城建筑并纳管周边 ${grabbedIds.length} 块微地块！`,
        occurredAtMs: nowMs,
    });

    return { provinceId, name: pickedNames.name, claimedTileIds: grabbedIds, mainCityTileId: targetTileId };
}

/**
 * 派遣工兵开拓队前往指定微地块建立新行省。
 */
export function dispatchProvincePioneer(state, {
    factionId,
    targetTileId = null,
    planeX = null,
    planeY = null,
    nowMs = 0,
    createdBy = 'player',
    instant = false,
} = {}) {
    if (!hasTacticalTileMap(state)) {
        return { ok: false, error: '当前地图未启用六角格工兵建省系统。' };
    }
    const faction = state.factions?.[factionId];
    if (!faction || faction.isDefeated) {
        return { ok: false, error: '无效或已战败势力。' };
    }
    let resolvedTileId = targetTileId;
    if (!resolvedTileId && Number.isFinite(Number(planeX)) && Number.isFinite(Number(planeY))) {
        const tiles = Object.values(state.campaignMap.tilesById || {});
        let best = null;
        let bestD = Infinity;
        for (let i = 0; i < tiles.length; i += 1) {
            const d = Math.hypot(tiles[i].planeX - Number(planeX), tiles[i].planeY - Number(planeY));
            if (d < bestD) { bestD = d; best = tiles[i]; }
        }
        resolvedTileId = best?.id || null;
    }

    const check = canFoundProvinceAtTile(state, factionId, resolvedTileId);
    if (!check.ok) {
        return { ok: false, error: check.reason };
    }

    const quote = getProvinceFoundingQuote(state, factionId, resolvedTileId, check.originTileId);
    if (!quote.affordable) {
        return { ok: false, error: quote.shortfallReason || '资源不足，无法派遣工兵开拓队。' };
    }

    // 写时复制扣减资金、建材、粮食、燃油与出发省移民人口
    state.factions = {
        ...state.factions,
        [factionId]: {
            ...faction,
            money: Number(((Number(faction.money) || 0) - quote.moneyCost).toFixed(2)),
        },
    };
    deductRailMaterials(state, factionId, quote.materialsCost, quote.originTerritoryId, nowMs);
    deductFactionResource(state, factionId, RESOURCE_TYPES.FOOD, quote.foodCost, quote.originTerritoryId, nowMs);
    deductFactionResource(state, factionId, RESOURCE_TYPES.FUEL, quote.fuelCost, quote.originTerritoryId, nowMs);

    if (quote.originTerritoryId && state.territories?.[quote.originTerritoryId]) {
        const originT = state.territories[quote.originTerritoryId];
        const nextOriginPop = Math.max(
            PROVINCE_FOUND_MIN_ORIGIN_POP,
            Math.round((Number(originT.population) || 0) - quote.populationCost),
        );
        state.territories = {
            ...state.territories,
            [quote.originTerritoryId]: {
                ...originT,
                population: nextOriginPop,
            },
        };
        const settleId = state.totalWarSandbox?.settlements?.byTerritoryId?.[quote.originTerritoryId];
        const rawS = settleId ? state.totalWarSandbox?.settlements?.byId?.[settleId] : null;
        if (rawS && state.totalWarSandbox?.settlements?.byId) {
            state.totalWarSandbox.settlements = {
                ...state.totalWarSandbox.settlements,
                byId: {
                    ...state.totalWarSandbox.settlements.byId,
                    [settleId]: { ...rawS, population: nextOriginPop, updatedAtMs: nowMs },
                },
            };
        }
    }

    const tt = cloneTacticalTilesForMutation(state.tacticalTiles);
    const seq = Number(tt.pioneerSeq) || 1;
    tt.pioneerSeq = seq + 1;
    const pioneer = {
        id: `pioneer_${factionId}_${seq}`,
        factionId,
        status: 'marching',
        createdBy,
        originTileId: check.originTileId,
        originTerritoryId: quote.originTerritoryId,
        currentTileId: check.routeTileIds[0] || check.originTileId,
        targetTileId: resolvedTileId,
        routeTileIds: check.routeTileIds,
        currentStepIndex: 0,
        stepProgress: 0,
        buildProgress: 0,
        buildDurationMs: quote.buildDurationMs,
        costs: {
            money: quote.moneyCost,
            materials: quote.materialsCost,
            food: quote.foodCost,
            fuel: quote.fuelCost,
            population: quote.populationCost,
        },
        startedAtMs: nowMs,
    };

    if (instant) {
        const founded = completeProvinceFounding(state, tt, pioneer, nowMs);
        state.tacticalTiles = tt;
        if (founded?.provinceId) {
            syncMacroStatesFromTacticalTiles(state, nowMs, { targetStateIds: [founded.provinceId] });
        }
        return { ok: true, pioneer, founded, quote };
    }

    tt.pioneers = [...(tt.pioneers || []), pioneer];
    state.tacticalTiles = tt;

    const targetTile = state.campaignMap.tilesById?.[resolvedTileId];
    const fName = faction.name || factionId;
    queueWorldEvent(state, {
        category: 'settlement',
        severity: 'notice',
        factionIds: [factionId],
        territoryIds: [targetTile?.stateId].filter(Boolean),
        tileId: resolvedTileId,
        watchPriority: 56,
        cameraHint: buildCameraHint(state, [targetTile?.stateId].filter(Boolean)),
        dedupeKey: `pioneer_sent:${pioneer.id}`,
        title: '工兵开拓队出发建省',
        summary: `${fName} 投入 $${quote.moneyCost}、${quote.materialsCost}建材、${quote.foodCost}粮、${quote.fuelCost}油及 ${Math.round(quote.populationCost / 1000)}k 移民，派出工兵开拓队前往 ${targetTile?.name || resolvedTileId}（约 ${check.routeTileIds.length - 1} 格路程）。`,
        occurredAtMs: nowMs,
    });

    return {
        ok: true,
        pioneer,
        quote,
        cost: quote.moneyCost,
        supplyCost: quote.materialsCost,
        foodCost: quote.foodCost,
        fuelCost: quote.fuelCost,
        populationCost: quote.populationCost,
        hops: check.routeTileIds.length - 1,
    };
}

function refundAbortedPioneer(state, pioneer, nowMs = 0) {
    const factionId = pioneer?.factionId;
    const faction = factionId ? state.factions?.[factionId] : null;
    if (!faction || faction.isDefeated || !pioneer?.costs) return;
    const refundMoney = Math.round((Number(pioneer.costs.money) || 0) * 0.5);
    const refundMat = Math.round((Number(pioneer.costs.materials) || 0) * 0.5);
    const refundFood = Math.round((Number(pioneer.costs.food) || 0) * 0.5);
    const refundFuel = Math.round((Number(pioneer.costs.fuel) || 0) * 0.5);
    const refundPop = Math.round((Number(pioneer.costs.population) || 0) * 0.7);
    if (refundMoney > 0) {
        state.factions = {
            ...state.factions,
            [factionId]: {
                ...faction,
                money: Number(((Number(faction.money) || 0) + refundMoney).toFixed(2)),
            },
        };
    }
    const prefState = pioneer.originTerritoryId || null;
    if (refundMat > 0) addFactionResource(state, factionId, RESOURCE_TYPES.INDUSTRIAL_MATERIALS, refundMat, prefState, nowMs);
    if (refundFood > 0) addFactionResource(state, factionId, RESOURCE_TYPES.FOOD, refundFood, prefState, nowMs);
    if (refundFuel > 0) addFactionResource(state, factionId, RESOURCE_TYPES.FUEL, refundFuel, prefState, nowMs);
    if (refundPop > 0 && prefState && state.territories?.[prefState]?.owner === factionId) {
        const originT = state.territories[prefState];
        state.territories = {
            ...state.territories,
            [prefState]: {
                ...originT,
                population: Math.round((Number(originT.population) || 0) + refundPop),
            },
        };
    }
}

function maybeAutoExpandAiProvinces(state, nowMs) {
    const tt = state.tacticalTiles;
    const lastCheck = Number(tt.lastAiPioneerAtMs) || 0;
    if (nowMs - lastCheck < 22000) return;
    tt.lastAiPioneerAtMs = nowMs;

    const tilesById = state.campaignMap?.tilesById || {};
    const adj = state.campaignMap?.tileAdjacencyById || {};
    const ownerMap = tt.ownerByTileId || {};
    const staffRoot = state.theaterStaffByFactionId || {};

    // 仅在开拓模式（存在未开垦荒野地块）时自动派 AI 工兵建省
    const hasWilderness = Object.values(state.territories || {}).some((t) => Boolean(t?.isWilderness && !t?.owner));
    if (!hasWilderness) return;

    Object.values(state.factions || {}).forEach((faction) => {
        if (!faction?.id || faction.isDefeated) return;
        const staffEnabled = Boolean(staffRoot[faction.id]?.enabled);
        if (faction.isHuman && !staffEnabled) return;

        const activeCount = (state.tacticalTiles.pioneers || []).filter((p) => p.factionId === faction.id).length;
        if (activeCount >= 1) return;

        const ownedProvinceCount = Object.values(state.territories || {}).filter((t) => t?.owner === faction.id).length;
        if (ownedProvinceCount >= 8) return;

        const baseQuote = getProvinceFoundingQuote(state, faction.id, null);
        if (!baseQuote.affordable) return;
        if (baseQuote.available.money < baseQuote.moneyCost + 240) return;
        if (baseQuote.available.materials < baseQuote.materialsCost + 30) return;
        if (baseQuote.available.food < baseQuote.foodCost + 25) return;
        if (baseQuote.available.fuel < baseQuote.fuelCost + 15) return;

        const ownedTiles = Object.keys(ownerMap).filter((tid) => ownerMap[tid] === faction.id);
        if (ownedTiles.length === 0) return;

        // BFS 扫描距离己方实控边 1~4 格内的荒野候选格，挑最肥沃紧凑的建省位置
        const visited = new Set(ownedTiles);
        const queue = ownedTiles.map((tid) => [tid, 0]);
        const candidates = [];
        for (let head = 0; head < queue.length; head += 1) {
            const [cur, d] = queue[head];
            if (d >= 4) continue;
            const nbs = adj[cur] || [];
            for (let i = 0; i < nbs.length; i += 1) {
                const nb = nbs[i];
                if (visited.has(nb)) continue;
                visited.add(nb);
                const tile = tilesById[nb];
                if (!tile || isImpassableObstacleTile(tile)) continue;
                if ((ownerMap[nb] ?? null) !== null) continue;
                const nextD = d + 1;
                if (nextD >= 1 && nextD <= 4) {
                    const unclaimedNbs = (adj[nb] || []).filter((n2) => !isImpassableObstacleTile(tilesById[n2]) && (ownerMap[n2] ?? null) === null).length;
                    const terr = String(tile.terrain || 'PLAINS').toUpperCase();
                    const terrScore = terr === 'PLAINS' ? 24 : (terr === 'FOREST' ? 18 : (terr === 'DESERT' ? 8 : 12));
                    const distScore = nextD === 2 ? 26 : (nextD === 3 ? 20 : 10);
                    const coastBonus = tile.isCoast ? 12 : 0;
                    candidates.push({ tileId: nb, score: unclaimedNbs * 9 + terrScore + distScore + coastBonus });
                }
                queue.push([nb, nextD]);
            }
        }

        candidates.sort((a, b) => b.score - a.score);
        for (let i = 0; i < Math.min(12, candidates.length); i += 1) {
            const check = canFoundProvinceAtTile(state, faction.id, candidates[i].tileId);
            if (check.ok) {
                dispatchProvincePioneer(state, {
                    factionId: faction.id,
                    targetTileId: candidates[i].tileId,
                    nowMs,
                    createdBy: 'ai',
                });
                break;
            }
        }
    });
}

/**
 * 每 tick 推进在途与正在筑城建省的工兵开拓队，并驱动 AI 自动派出工兵队开疆建省。
 */
export function advanceTacticalProvinceFounding(state, deltaMs, nowMs = 0) {
    if (!hasTacticalTileMap(state) || !deltaMs || deltaMs <= 0) {
        return { moved: 0, foundedCount: 0, abortedCount: 0 };
    }

    const sec = Math.max(0.01, Math.min(3.0, deltaMs / 1000));
    const tt = cloneTacticalTilesForMutation(state.tacticalTiles);
    const ownerMap = tt.ownerByTileId || {};
    const railMap = tt.railByTileId || {};
    const existing = Array.isArray(tt.pioneers) ? tt.pioneers : [];
    const surviving = [];
    const foundedProvinceIds = [];
    let moved = 0;
    let foundedCount = 0;
    let abortedCount = 0;

    for (let i = 0; i < existing.length; i += 1) {
        const p = {
            ...existing[i],
            routeTileIds: Array.isArray(existing[i]?.routeTileIds) ? [...existing[i].routeTileIds] : [],
        };
        if (!p.id || !p.factionId || state.factions?.[p.factionId]?.isDefeated) {
            abortedCount += 1;
            continue;
        }
        const targetOwner = ownerMap[p.targetTileId] ?? null;
        if (targetOwner && targetOwner !== p.factionId) {
            refundAbortedPioneer(state, p, nowMs);
            abortedCount += 1;
            continue;
        }

        if (p.status === 'founding') {
            p.currentStepIndex = Math.max(0, p.routeTileIds.length - 1);
            p.currentTileId = p.targetTileId;
            p.stepProgress = 0;
            const durMs = Math.max(1000, Number(p.buildDurationMs) || PROVINCE_FOUND_BUILD_TIME_MS);
            const nextProg = Math.min(1, (Number(p.buildProgress) || 0) + (deltaMs / durMs));
            if (nextProg >= 1) {
                const founded = completeProvinceFounding(state, tt, p, nowMs);
                if (founded?.provinceId) {
                    foundedProvinceIds.push(founded.provinceId);
                    foundedCount += 1;
                }
                continue;
            }
            p.buildProgress = Number(nextProg.toFixed(4));
            surviving.push(p);
            continue;
        }

        const curIdx = Math.max(0, Math.min(p.routeTileIds.length - 1, Number(p.currentStepIndex) || 0));
        const curTid = p.routeTileIds[curIdx];
        const curOwner = ownerMap[curTid] ?? null;
        if (curOwner && curOwner !== p.factionId) {
            const allies = getAlliedFactionIds(state, p.factionId);
            if (!allies.includes(curOwner)) {
                refundAbortedPioneer(state, p, nowMs);
                abortedCount += 1;
                continue;
            }
        }

        const onRail = curOwner === p.factionId && isRailEntryIntact(railMap[curTid]);
        const speed = PIONEER_BASE_SPEED_TILES_PER_SEC * (onRail ? PIONEER_RAIL_SPEED_MULT : 1.0);
        p.moveSpeedTilesPerSec = Number(speed.toFixed(4));
        let nextProg = (Number(p.stepProgress) || 0) + sec * speed;
        let nextIdx = curIdx;
        let arrived = p.routeTileIds.length <= 1;

        while (nextProg >= 1 && !arrived) {
            nextProg -= 1;
            nextIdx += 1;
            if (nextIdx >= p.routeTileIds.length - 1) {
                nextIdx = p.routeTileIds.length - 1;
                nextProg = 0;
                arrived = true;
                break;
            }
        }

        if (arrived) {
            p.status = 'founding';
            p.currentStepIndex = Math.max(0, p.routeTileIds.length - 1);
            p.currentTileId = p.targetTileId;
            p.stepProgress = 0;
            p.buildProgress = 0;
        } else {
            p.currentStepIndex = nextIdx;
            p.currentTileId = p.routeTileIds[nextIdx] || curTid;
            p.stepProgress = Number(nextProg.toFixed(4));
            moved += 1;
        }
        surviving.push(p);
    }

    tt.pioneers = surviving;
    state.tacticalTiles = tt;

    if (foundedProvinceIds.length > 0) {
        syncMacroStatesFromTacticalTiles(state, nowMs, { targetStateIds: foundedProvinceIds });
    }

    if (!state.pixelSandboxEnabled) maybeAutoExpandAiProvinces(state, nowMs);

    return { moved, foundedCount, abortedCount };
}
