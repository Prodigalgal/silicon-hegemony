import { normalizeResourceStockpile, RESOURCE_TYPES } from '../../economyResourceCatalog.js';

/**
 * 统计势力在所有己方实控行省定居点中的指定战略资源可用总量（如粮食、燃油、工业建材）。
 */
export function getAvailableFactionResource(state, factionId, resourceType) {
    if (!state || !factionId || !resourceType) return 0;
    const ownedIds = Object.values(state.territories || {})
        .filter((t) => t && t.owner === factionId)
        .map((t) => t.id);
    let total = 0;
    const settlementsByTid = state.totalWarSandbox?.settlements?.byTerritoryId || {};
    const settlementsById = state.totalWarSandbox?.settlements?.byId || {};
    for (let i = 0; i < ownedIds.length; i += 1) {
        const settleId = settlementsByTid[ownedIds[i]];
        const s = settleId ? settlementsById[settleId] : null;
        if (s?.storage) {
            total += Math.max(0, Number(s.storage[resourceType]) || 0);
        }
    }
    return Math.round(total);
}

/**
 * 写时复制扣减势力指定战略资源（优先从出发省及首都定居点扣除）。
 */
export function deductFactionResource(state, factionId, resourceType, amount, preferStateId = null, nowMs = 0) {
    let remaining = Math.max(0, Math.round(Number(amount) || 0));
    if (remaining <= 0) return true;
    const sandbox = state?.totalWarSandbox;
    const settlementsByTid = sandbox?.settlements?.byTerritoryId || {};
    const curSettlementsById = sandbox?.settlements?.byId || null;
    if (!curSettlementsById) return false;

    const ownedTerritories = Object.values(state.territories || {})
        .filter((t) => t && t.owner === factionId)
        .sort((a, b) => {
            if (a.id === preferStateId) return -1;
            if (b.id === preferStateId) return 1;
            if (a.is_capital !== b.is_capital) return Number(Boolean(b.is_capital)) - Number(Boolean(a.is_capital));
            return (Number(b.population) || 0) - (Number(a.population) || 0);
        });

    let nextSettlementsById = null;
    for (let i = 0; i < ownedTerritories.length && remaining > 0; i += 1) {
        const settleId = settlementsByTid[ownedTerritories[i].id];
        const rawS = settleId ? curSettlementsById[settleId] : null;
        if (!rawS?.storage) continue;
        const avail = Math.max(0, Number(rawS.storage[resourceType]) || 0);
        if (avail <= 0) continue;
        const take = Math.min(avail, remaining);
        const nextStorage = normalizeResourceStockpile(rawS.storage);
        nextStorage[resourceType] = Math.max(0, Number((avail - take).toFixed(2)));
        if (!nextSettlementsById) nextSettlementsById = { ...curSettlementsById };
        nextSettlementsById[settleId] = { ...rawS, storage: nextStorage, updatedAtMs: nowMs };
        remaining -= take;
    }

    if (nextSettlementsById && sandbox?.settlements) {
        sandbox.settlements = { ...sandbox.settlements, byId: nextSettlementsById };
    }
    return remaining <= 0;
}

/**
 * 写时复制向势力返还指定战略资源（用于工兵队中止/订单取消退费）。
 */
export function addFactionResource(state, factionId, resourceType, amount, preferStateId = null, nowMs = 0) {
    const addAmt = Math.max(0, Math.round(Number(amount) || 0));
    if (addAmt <= 0) return false;
    const sandbox = state?.totalWarSandbox;
    const settlementsByTid = sandbox?.settlements?.byTerritoryId || {};
    const curSettlementsById = sandbox?.settlements?.byId || null;
    if (!curSettlementsById) return false;

    const ownedTerritories = Object.values(state.territories || {})
        .filter((t) => t && t.owner === factionId)
        .sort((a, b) => {
            if (a.id === preferStateId) return -1;
            if (b.id === preferStateId) return 1;
            return Number(Boolean(b.is_capital)) - Number(Boolean(a.is_capital));
        });
    const targetT = ownedTerritories[0];
    if (!targetT) return false;
    const settleId = settlementsByTid[targetT.id];
    const rawS = settleId ? curSettlementsById[settleId] : null;
    if (!rawS?.storage) return false;

    const nextStorage = normalizeResourceStockpile(rawS.storage);
    nextStorage[resourceType] = Number(((Number(nextStorage[resourceType]) || 0) + addAmt).toFixed(2));
    sandbox.settlements = {
        ...sandbox.settlements,
        byId: {
            ...curSettlementsById,
            [settleId]: { ...rawS, storage: nextStorage, updatedAtMs: nowMs },
        },
    };
    return true;
}

/**
 * 计算势力当前可用于铁路工程的可用物资总量（优先读取工业建材 industrial_goods + 战区富余补给 supply）。
 */
export function getAvailableRailMaterials(state, factionId) {
    if (!state || !factionId) return 0;
    const ownedIds = Object.values(state.territories || {})
        .filter((t) => t && t.owner === factionId)
        .map((t) => t.id);
    let total = 0;
    const settlementsByTid = state.totalWarSandbox?.settlements?.byTerritoryId || {};
    const settlementsById = state.totalWarSandbox?.settlements?.byId || {};
    for (let i = 0; i < ownedIds.length; i += 1) {
        const sid = ownedIds[i];
        const t = state.territories[sid];
        const settleId = settlementsByTid[sid];
        const s = settleId ? settlementsById[settleId] : null;
        if (s?.storage) {
            total += Math.max(0, Number(s.storage[RESOURCE_TYPES.INDUSTRIAL_MATERIALS]) || 0);
        }
        const surplusSupply = Math.max(0, (Number(t?.supply) || 0) - 20);
        total += Math.floor(surplusSupply * 0.65);
    }
    return Math.round(total);
}

/**
 * 写时复制扣减铁路建设物资：优先消耗目标省及首都的工业建材，不足部分从己方领土补给储备中调拨。
 */
export function deductRailMaterials(state, factionId, amount, preferStateId = null, nowMs = 0) {
    let remaining = Math.max(0, Math.round(Number(amount) || 0));
    if (remaining <= 0) return true;
    const ownedTerritories = Object.values(state.territories || {})
        .filter((t) => t && t.owner === factionId)
        .sort((a, b) => {
            if (a.id === preferStateId) return -1;
            if (b.id === preferStateId) return 1;
            if (a.is_capital !== b.is_capital) return Number(Boolean(b.is_capital)) - Number(Boolean(a.is_capital));
            return (Number(b.supply) || 0) - (Number(a.supply) || 0);
        });

    const sandbox = state.totalWarSandbox;
    const settlementsByTid = sandbox?.settlements?.byTerritoryId || {};
    const curSettlementsById = sandbox?.settlements?.byId || null;
    let nextSettlementsById = null;
    let nextTerritories = null;

    // 1. 先扣工业建材（industrial_materials）
    if (curSettlementsById) {
        for (let i = 0; i < ownedTerritories.length && remaining > 0; i += 1) {
            const sid = ownedTerritories[i].id;
            const settleId = settlementsByTid[sid];
            const rawS = settleId ? curSettlementsById[settleId] : null;
            if (!rawS?.storage) continue;
            const availGoods = Math.max(0, Number(rawS.storage[RESOURCE_TYPES.INDUSTRIAL_MATERIALS]) || 0);
            if (availGoods <= 0) continue;
            const take = Math.min(availGoods, remaining);
            const nextStorage = normalizeResourceStockpile(rawS.storage);
            nextStorage[RESOURCE_TYPES.INDUSTRIAL_MATERIALS] = Math.max(0, Number((availGoods - take).toFixed(2)));
            if (!nextSettlementsById) nextSettlementsById = { ...curSettlementsById };
            nextSettlementsById[settleId] = { ...rawS, storage: nextStorage, updatedAtMs: nowMs };
            remaining -= take;
        }
    }

    // 2. 其余从己方领土富余补给储备调拨（保留 20 底线）
    for (let i = 0; i < ownedTerritories.length && remaining > 0; i += 1) {
        const rawT = ownedTerritories[i];
        const curSupply = Number(rawT.supply) || 0;
        const surplusSupply = Math.max(0, curSupply - 20);
        const equiv = Math.floor(surplusSupply * 0.65);
        if (equiv <= 0) continue;
        const takeMat = Math.min(equiv, remaining);
        const drainSupply = Math.min(surplusSupply, Math.ceil(takeMat / 0.65));
        if (!nextTerritories) nextTerritories = { ...(state.territories || {}) };
        nextTerritories[rawT.id] = {
            ...rawT,
            supply: Math.max(20, Math.round(curSupply - drainSupply)),
        };
        remaining -= takeMat;
    }

    if (nextSettlementsById && sandbox?.settlements) {
        sandbox.settlements = { ...sandbox.settlements, byId: nextSettlementsById };
    }
    if (nextTerritories) {
        state.territories = nextTerritories;
    }
    return remaining <= 0;
}
