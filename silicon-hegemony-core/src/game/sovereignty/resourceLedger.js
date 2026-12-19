/**
 * @file resourceLedger.js
 * @description 势力及定居点的库存、产出与消耗明细账本。
 */

import { settlementAmmunitionDemand } from '../settlementAmmunitionDemand.js';
import {
    AMMUNITION_RESOURCE_TYPES,
    RESOURCE_PROFILES,
    RESOURCE_TYPES,
    RESOURCE_TYPE_VALUES,
    normalizeResourceStockpile,
    reservedWorkStock,
} from '../economyResourceCatalog.js';
import {
    calculateSettlementProductionLineSummary,
    computeEffectivePopulationUnits,
} from '../productionLineSystem.js';
import { resolveSettlementStorageCap, settleStoredResource } from '../economyResourceSystem.js';
import { RESOURCE_SHORTAGE_METADATA } from '../resourceShortageEffects.js';
import { isWinterAffectedTerritory } from '../mapUtils.js';
import { resolveGlobalCrisisModifiers } from '../crisisCatalog.js';
import { summarizeFactionOwnedSites } from './worldSites.js';
import { isComputeEraActive } from '../eras/eraIndex.js';

const LINE_LABELS = Object.freeze({
    sawmill: { zh: '锯木加工', en: 'Sawmill' },
    metal_smelting: { zh: '矿石冶炼', en: 'Metal Smelting' },
    masonry: { zh: '砖石窑', en: 'Masonry Kiln' },
    machine_parts: { zh: '机械零件厂', en: 'Machine Works' },
    infantry_equipment: { zh: '步兵装备制造', en: 'Infantry Equipment' },
    food_processing: { zh: '农牧食品加工线', en: 'Food Processing' },
    power_grid: { zh: '区域发电电网', en: 'Power Grid' },
    civic_power_plant: { zh: '民用发电站', en: 'Civic Power Plant' },
    fuel_refining: { zh: '石化炼油产线', en: 'Fuel Refining' },
    materials_plant: { zh: '重工材料冶炼厂', en: 'Materials Plant' },
    ammunition_workshop: { zh: '子弹产线', en: 'Bullet line' },
    shell_workshop: { zh: '炮弹产线', en: 'Shell line' },
    missile_workshop: { zh: '导弹产线', en: 'Missile line' },
    arrow_ammunition_workshop: { zh: '箭矢产线', en: 'Arrow line' },
    javelin_ammunition_workshop: { zh: '标枪产线', en: 'Javelin line' },
    stone_ammunition_workshop: { zh: '投石产线', en: 'Stone projectile line' },
    pellet_ammunition_workshop: { zh: '早期弹丸产线', en: 'Early shot line' },
    medical_supply: { zh: '医药卫生生产线', en: 'Medical Supply' },
    chip_fab: { zh: '半导体芯片晶圆厂', en: 'Chip Fab' },
    data_center: { zh: '智算数据中心', en: 'Data Center' },
});

const RESOURCE_META = Object.freeze({
    [RESOURCE_TYPES.FOOD]: { zh: '粮食', en: 'Food', icon: 'grain' },
    [RESOURCE_TYPES.GRAIN]: { zh: '原粮', en: 'Unmilled grain', icon: 'grain' },
    [RESOURCE_TYPES.POWER]: { zh: '电力', en: 'Power', icon: 'bolt' },
    [RESOURCE_TYPES.FUEL]: { zh: '油料', en: 'Fuel', icon: 'oil' },
    [RESOURCE_TYPES.METAL]: { zh: '铁材', en: 'Metal', icon: 'factory' },
    [RESOURCE_TYPES.WOOD]: { zh: '木材', en: 'Timber', icon: 'factory' },
    [RESOURCE_TYPES.LOGS]: { zh: '原木', en: 'Logs', icon: 'factory' },
    [RESOURCE_TYPES.ORE]: { zh: '矿石', en: 'Ore', icon: 'factory' },
    [RESOURCE_TYPES.STONE]: { zh: '原石', en: 'Quarried Stone', icon: 'factory' },
    [RESOURCE_TYPES.CRUDE_OIL]: { zh: '原油', en: 'Crude Oil', icon: 'oil' },
    [RESOURCE_TYPES.COAL]: { zh: '煤炭', en: 'Coal', icon: 'factory' },
    [RESOURCE_TYPES.MASONRY]: { zh: '砖石建材', en: 'Masonry', icon: 'factory' },
    [RESOURCE_TYPES.MACHINE_PARTS]: { zh: '机械零件', en: 'Machine Parts', icon: 'factory' },
    [RESOURCE_TYPES.INFANTRY_EQUIPMENT]: { zh: '步兵装备', en: 'Infantry Equipment', icon: 'ammo' },
    [RESOURCE_TYPES.INDUSTRIAL_MATERIALS]: { zh: '工业材料', en: 'Materials', icon: 'factory' },
    [RESOURCE_TYPES.BULLET_AMMUNITION]: { zh: '子弹', en: 'Bullets', icon: 'ammo' },
    [RESOURCE_TYPES.SHELL_AMMUNITION]: { zh: '炮弹', en: 'Shells', icon: 'ammo' },
    [RESOURCE_TYPES.MISSILE_AMMUNITION]: { zh: '导弹', en: 'Missiles', icon: 'ammo' },
    [RESOURCE_TYPES.ARROW_AMMUNITION]: { zh: '箭矢', en: 'Arrows', icon: 'ammo' },
    [RESOURCE_TYPES.JAVELIN_AMMUNITION]: { zh: '标枪', en: 'Javelins', icon: 'ammo' },
    [RESOURCE_TYPES.STONE_AMMUNITION]: { zh: '投石', en: 'Stones', icon: 'ammo' },
    [RESOURCE_TYPES.PELLET_AMMUNITION]: { zh: '早期弹丸', en: 'Early shot', icon: 'ammo' },
    [RESOURCE_TYPES.MEDICINE]: { zh: '医疗', en: 'Medicine', icon: 'med' },
    [RESOURCE_TYPES.CHIPS]: { zh: '芯片', en: 'Chips', icon: 'chip' },
    [RESOURCE_TYPES.COMPUTE]: { zh: '算力', en: 'Compute', icon: 'compute' },
});

const PRIMARY_SOURCE = Object.freeze({
    food: ['本地农产', 'Local Farming'],
    power: ['本地电源', 'Local Generation'],
    logs: ['林场', 'Forestry Camp'],
    ore: ['采矿场', 'Ore Mine'],
    stone: ['采石场及矿场', 'Quarry & Mine'],
    crude_oil: ['油井', 'Oil Well'],
    coal: ['煤矿', 'Coal Mine'],
});

function round2(v) {
    return Math.round((Number(v) || 0) * 100) / 100;
}

function addItemToMap(map, key, labelZh, labelEn, amount) {
    const val = Number(amount) || 0;
    if (val <= 0.005) return;
    const prev = map.get(key);
    if (prev) {
        prev.amount = round2(prev.amount + val);
    } else {
        map.set(key, { key, labelZh, labelEn, amount: round2(val) });
    }
}

function resolveSettlementEntityBreakdown(sandbox, territoryId) {
    const ids = sandbox?.entities?.byTerritoryId?.[territoryId] || [];
    const byId = sandbox?.entities?.byId || {};
    let hasFormations = false;
    let infantryDiv = 0;
    let mechDiv = 0;
    let totalDiv = 0;
    let damagedDiv = 0;
    let nonFormUnits = 0;
    let nonFormVeh = 0;
    let nonFormDamaged = 0;
    let buildings = 0;
    let drones = 0;
    let launchers = 0;
    let airDefense = 0;
    let strategicBuildings = 0;

    for (let i = 0; i < ids.length; i += 1) {
        const e = byId[ids[i]];
        if (!e) continue;
        const isDead = e.state === 'dead';
        const isForm = Boolean(e.metadata?.isFormation);
        const isDamaged = Number.isFinite(e.hp) && Number.isFinite(e.maxHp) && e.hp < e.maxHp;
        if (e.category === 'unit' && !isForm) nonFormUnits += 1;
        if (e.category === 'vehicle' && !isForm) nonFormVeh += 1;
        if (e.category === 'building') buildings += 1;
        if (e.type === 'drone') drones += 1;
        if (e.type === 'mobile_missile_launcher') launchers += 1;
        if (e.type === 'air_defense_site') airDefense += 1;
        if (e.type === 'missile_silo' || e.type === 'air_defense_site' || e.type === 'server_node') strategicBuildings += 1;
        if (isDamaged && !isForm) nonFormDamaged += 1;

        if (isForm && !isDead) {
            hasFormations = true;
            const maxHp = Math.max(1, Number(e.maxHp) || 1);
            const hp = Math.max(0, Math.min(maxHp, Number(e.hp ?? maxHp)));
            const rep = Math.max(100, Number(e.metadata?.representedCount) || (e.category === 'vehicle' ? 3200 : 10000));
            const divEq = (rep * (hp / maxHp)) / 10000;
            totalDiv += divEq;
            if (e.category === 'vehicle') mechDiv += divEq;
            else infantryDiv += divEq;
            if (hp < maxHp) {
                damagedDiv += Math.max(0.15, (rep * ((maxHp - hp) / maxHp)) / 10000);
            }
        }
    }

    return {
        hasFormations,
        infantryDiv,
        mechDiv,
        totalDiv,
        damagedDiv,
        nonFormUnits,
        nonFormVeh,
        nonFormDamaged,
        buildings,
        drones,
        launchers,
        airDefense,
        strategicBuildings,
    };
}

/**
 * 构建单个定居点的资源生产与消耗明细。
 */
export function buildSettlementResourceLedger(state, settlementOrTerritoryId, territory = {}) {
    let settlement = settlementOrTerritoryId;
    if (typeof settlementOrTerritoryId === 'string') {
        const sid = state?.totalWarSandbox?.settlements?.byTerritoryId?.[settlementOrTerritoryId];
        settlement = sid ? state?.totalWarSandbox?.settlements?.byId?.[sid] : null;
        if (!territory || !territory.id) {
            territory = state?.territories?.[settlementOrTerritoryId] || {};
        }
    }
    if (!settlement?.id) return null;
    const sandbox = state?.totalWarSandbox ?? {};
    const territoryId = settlement.territoryId ?? territory.id;
    const econSummary = sandbox.economy?.bySettlementId?.[settlement.id] || null;
    const stockpile = normalizeResourceStockpile(settlement.storage);
    const prodSummary = econSummary?.productionLines?.lines?.length
        ? econSummary.productionLines
        : calculateSettlementProductionLineSummary(state, settlement, territory, stockpile);

    const sourcesByRes = {};
    const sinksByRes = {};
    RESOURCE_TYPE_VALUES.forEach((r) => {
        sourcesByRes[r] = new Map();
        sinksByRes[r] = new Map();
    });
    for (const [resource, [zh, en]] of Object.entries(PRIMARY_SOURCE)) {
        addItemToMap(sourcesByRes[resource], 'primary', zh, en, prodSummary.primaryProduction?.[resource]);
    }

    // 1. 生产线产出（生产来源）与原料投入（消耗去向）
    (prodSummary?.lines || []).forEach((line) => {
        const label = LINE_LABELS[line.type] || { zh: line.type, en: line.type };
        RESOURCE_TYPE_VALUES.forEach((res) => {
            const outAmt = Number(line.output?.[res]) || 0;
            if (outAmt > 0) {
                addItemToMap(sourcesByRes[res], `line:${line.type}`, label.zh, label.en, outAmt);
            }
            const inAmt = Number((line.inputConsumed ?? line.inputDemand)?.[res]) || 0;
            if (inAmt > 0) {
                addItemToMap(
                    sinksByRes[res],
                    `input:${line.type}`,
                    `${label.zh}原料投入`,
                    `${label.en} Input`,
                    inAmt,
                );
            }
        });
    });

    // 2. 民生、驻军、作战、设施与算力节点消耗拆解
    const counts = resolveSettlementEntityBreakdown(sandbox, territoryId);
    const missionIds = sandbox.missions?.byTerritoryId?.[territoryId] || [];
    const activeMissions = missionIds
        .map((mid) => sandbox.missions?.byId?.[mid])
        .filter((m) => m && !['completed', 'failed', 'cancelled'].includes(m.status));
    const activeMissionCount = activeMissions.length;
    const population = state.pixelSandboxEnabled ? (econSummary?.livingPopulation ?? 0)
        : Math.max(0, Number(settlement.population ?? territory.population) || 0);
    const popUnits = computeEffectivePopulationUnits(population);
    const industry = settlement.industry || {};
    const serverNodeLevel = Number(territory.server_node_level ?? territory.serverNodeLevel ?? 0) || 0;
    const propagandaTowers = Math.max(Number(territory.propaganda_towers) || 0, Number(territory.facilities?.propagandaTower) || 0);
    const isContested = Boolean(sandbox.occupation?.byTerritoryId?.[territoryId]?.contested);
    const combatSurge = isContested ? 1.45 : 1.0;

    const seasonIndex = Number(state?.turn?.season ?? 0);
    const winterAffected = isWinterAffectedTerritory(territory, seasonIndex);
    const crisisMods = resolveGlobalCrisisModifiers(state);
    const dMult = crisisMods.demandMults || {};
    const techMods = state?.factions?.[settlement.factionId]?.technology?.modifiers || {};

    const winterFoodMult = (winterAffected ? 1.12 : 1.0) * (dMult.food ?? 1.0);
    const winterPowerMult = (winterAffected ? 1.18 : 1.0) * (dMult.power ?? 1.0);
    const fuelTechMult = (1 + (Number(techMods.fuelDemand) || 0)) * (dMult.fuel ?? 1.0);
    const ammoTechMult = 1 - (Number(techMods.ammunitionEfficiency) || 0);
    const medTechMult = (1 + (Number(techMods.medicineDemand) || 0)) * (dMult.medicine ?? 1.0);
    const chipCrisisMult = dMult.chips ?? 1.0;

    // 粮食
    if (state.pixelSandboxEnabled) {
        addItemToMap(sinksByRes.food, 'living_rations', '在世人员口粮', 'Living Personnel Rations',
            econSummary?.livingPopulation === undefined ? 0 : econSummary.civilianProvision?.food?.requested);
    } else {
        addItemToMap(sinksByRes.food, 'pop', '人口民生消费', 'Civilian Population', popUnits * 1.65 * winterFoodMult);
        const armyFood = counts.hasFormations
            ? (counts.totalDiv * 0.95 + counts.nonFormUnits * 0.16) * winterFoodMult
            : counts.nonFormUnits * 0.16 * winterFoodMult;
        addItemToMap(sinksByRes.food, 'army', '驻军军粮补给', 'Stationed Troops', armyFood);
    }

    // 电力
    addItemToMap(sinksByRes.power, 'civ_ind', '民用工厂用电', 'Civilian Industry', (industry.civilian ?? 0) * 2.4 * winterPowerMult);
    addItemToMap(sinksByRes.power, 'mil_ind', '军工产线用电', 'Military Industry', (industry.military ?? 0) * 3.2 * winterPowerMult);
    addItemToMap(sinksByRes.power, 'logi_ind', '补给枢纽运维', 'Logistics Depots', (industry.logistics ?? 0) * 1.6 * winterPowerMult);
    addItemToMap(sinksByRes.power, 'server', '算力节点供电', 'Server Nodes', serverNodeLevel * 3.8 * winterPowerMult);
    addItemToMap(sinksByRes.power, 'strat', '防空/导弹/宣传设施', 'Strategic Facilities', (counts.strategicBuildings * 1.8 + propagandaTowers * 0.8) * winterPowerMult);

    // 油料
    const mechFuel = counts.hasFormations
        ? (counts.mechDiv * 0.85 + counts.infantryDiv * 0.12 + counts.nonFormVeh * 0.48) * combatSurge * fuelTechMult
        : counts.nonFormVeh * 0.48 * combatSurge * fuelTechMult;
    addItemToMap(sinksByRes.fuel, 'forces', '装甲与部队机动耗油', 'Forces & Mechanized', mechFuel);
    addItemToMap(sinksByRes.fuel, 'missions', '活跃军事任务油耗', 'Active Missions', activeMissionCount * 0.45 * combatSurge * fuelTechMult);
    addItemToMap(sinksByRes.fuel, 'mil_ind', '军工厂能源配套', 'Military Plants', (industry.military ?? 0) * 0.22 * combatSurge * fuelTechMult);

    // 工业材料
    addItemToMap(sinksByRes.industrial_materials, 'civ_ind', '民用工业维护', 'Civilian Upkeep', (industry.civilian ?? 0) * 0.32);
    addItemToMap(sinksByRes.industrial_materials, 'mil_ind', '军工装备维修', 'Military Upkeep', (industry.military ?? 0) * 0.42);
    addItemToMap(sinksByRes.industrial_materials, 'bldg', '城防基础设施维护', 'Buildings Upkeep', counts.buildings * 0.10);

    // 弹药
    const roster = (sandbox.entities?.byTerritoryId?.[territoryId] ?? []).map(id => sandbox.entities?.byId?.[id]);
    const ammo = settlementAmmunitionDemand(state, settlement, roster, activeMissions, combatSurge);
    for (const id of AMMUNITION_RESOURCE_TYPES) {
        addItemToMap(sinksByRes[id], 'forces', '驻军日常训练与警戒', 'Garrison & Readiness', ammo.forces[id] * ammoTechMult);
        addItemToMap(sinksByRes[id], 'missions', '行动消耗', 'Operations', ammo.operations[id] * ammoTechMult);
        addItemToMap(sinksByRes[id], 'mil_ind', '军工产线开销', 'Industry Upkeep', ammo.industry[id] * ammoTechMult);
    }
    const interceptorSpent = Number(econSummary?.interceptorResupply?.ammunitionSpent) || 0;
    if (interceptorSpent > 0) {
        addItemToMap(sinksByRes[RESOURCE_TYPES.MISSILE_AMMUNITION], 'interceptors', '防空拦截弹与导弹补弹', 'Interceptor/Missile Resupply', interceptorSpent);
    }

    // 医疗
    addItemToMap(sinksByRes.medicine, 'pop', '城市公共医疗', 'Public Healthcare', popUnits * 0.56 * (isContested ? 1.25 : 1.0) * medTechMult);
    const woundedMed = counts.hasFormations
        ? (counts.damagedDiv * 0.70 + counts.nonFormDamaged * 0.25) * (isContested ? 1.25 : 1.0) * medTechMult
        : counts.nonFormDamaged * 0.25 * (isContested ? 1.25 : 1.0) * medTechMult;
    addItemToMap(sinksByRes.medicine, 'wounded', '前线伤员救治消耗', 'Wounded Care', woundedMed);

    // 芯片
    addItemToMap(sinksByRes.chips, 'server', '算力节点硬件迭代', 'Server Hardware', serverNodeLevel * 0.38 * chipCrisisMult);
    addItemToMap(sinksByRes.chips, 'weapons', '无人机与制导武器', 'Drones & Guided Systems', (counts.drones * 0.25 + counts.launchers * 0.35) * chipCrisisMult);

    // 算力
    const computeActive = isComputeEraActive(state?.factions?.[settlement.factionId]);
    if (computeActive) {
        addItemToMap(sinksByRes.compute, 'server', '数据节点自耗与加密', 'Node Overhead', serverNodeLevel * 1.35);
        addItemToMap(sinksByRes.compute, 'c2', '防空/无人机/作战指挥', 'Air Defense & C2', counts.drones * 0.25 + counts.airDefense * 0.35 + activeMissionCount * 0.35);
    }

    const rows = {};
    RESOURCE_TYPE_VALUES.forEach((res) => {
        const cap = resolveSettlementStorageCap(res, settlement, territory);
        const curStock = round2(stockpile[res] ?? 0);
        const reserved = round2(reservedWorkStock(res, settlement));
        const prodTotal = round2(econSummary?.production?.[res] ?? prodSummary?.production?.[res] ?? 0);
        const demandTotal = round2(
            econSummary?.demand?.[res]
            ?? [...sinksByRes[res].values()].reduce((s, item) => s + item.amount, 0),
        );
        const harvestReceived = econSummary?.harvestReceipts?.[res] ?? 0;
        addItemToMap(sourcesByRes[res], 'harvest', '平民交粮实收', 'Harvest delivered', harvestReceived);
        // Old summaries have no breakdown. Use their opening balance, never
        // the live stock, which may include later deliveries or withdrawals.
        const legacy = !econSummary?.storageLosses && econSummary?.stockpileBefore?.[res] != null;
        const { decay = 0, overflow = 0 } = legacy
            ? settleStoredResource(res, econSummary.stockpileBefore[res] + prodTotal - (econSummary.consumed?.[res] ?? 0), cap)
            : (econSummary?.storageLosses?.[res] ?? {});
        addItemToMap(sinksByRes[res], 'decay', '高库存仓储损耗', 'Storage decay', decay);
        addItemToMap(sinksByRes[res], 'overflow', '超出仓容损失', 'Storage overflow', overflow);
        const netRate = round2(prodTotal + harvestReceived - demandTotal - decay - overflow);
        const shortage = res !== RESOURCE_TYPES.COMPUTE || computeActive
            ? econSummary?.shortages?.[res] || settlement.resourceShortages?.[res] || null : null;
        const shortageMeta = RESOURCE_SHORTAGE_METADATA[res] || null;
        const meta = RESOURCE_META[res] || { zh: res, en: res };

        rows[res] = {
            resourceType: res,
            labelZh: meta.zh,
            labelEn: meta.en,
            stockpile: curStock,
            storageCap: cap,
            reserved,
            fillRatio: cap > 0 ? Math.min(1, (curStock + reserved) / cap) : 0,
            production: prodTotal,
            harvestReceived,
            decay,
            overflow,
            demand: demandTotal,
            consumed: round2(econSummary?.consumed?.[res] ?? Math.min(curStock + prodTotal, demandTotal)),
            netRate,
            actualDelta: econSummary?.deltas?.[res] == null ? netRate : round2(econSummary.deltas[res] + harvestReceived),
            ticksToEmpty: netRate < -0.05 ? Math.ceil(curStock / Math.abs(netRate)) : null,
            shortageSeverity: round2(shortage?.severity ?? 0),
            shortageEffectZh: shortage?.severity > 0 ? (shortageMeta?.effectZh || '') : '',
            shortageEffectEn: shortage?.severity > 0 ? (shortageMeta?.effectEn || '') : '',
            productionSources: [...sourcesByRes[res].values()].sort((a, b) => b.amount - a.amount),
            consumptionSinks: [...sinksByRes[res].values()].sort((a, b) => b.amount - a.amount),
        };
    });

    return {
        settlementId: settlement.id,
        territoryId,
        factionId: settlement.factionId,
        rows,
    };
}

function summarizeFactionTacticalDefenses(state, factionId) {
    const tt = state?.tacticalTiles;
    const summary = {
        totalSites: 0,
        fortification: 0,
        supplyDepot: 0,
        airDefense: 0,
    };
    if (!tt?.ownerByTileId || !factionId) return summary;
    for (const tid in tt.fortByTileId || {}) {
        if (Object.hasOwn(tt.fortByTileId, tid) && tt.ownerByTileId[tid] === factionId) {
            const lvl = Number(tt.fortByTileId[tid]) || 0;
            if (lvl > 0) {
                summary.fortification += lvl;
                summary.totalSites += 1;
            }
        }
    }
    for (const tid in tt.depotByTileId || {}) {
        if (Object.hasOwn(tt.depotByTileId, tid) && tt.ownerByTileId[tid] === factionId) {
            const lvl = Number(tt.depotByTileId[tid]) || 0;
            if (lvl > 0) {
                summary.supplyDepot += lvl;
                summary.totalSites += 1;
            }
        }
    }
    for (const tid in tt.airDefByTileId || {}) {
        if (Object.hasOwn(tt.airDefByTileId, tid) && tt.ownerByTileId[tid] === factionId) {
            const lvl = Number(tt.airDefByTileId[tid]) || 0;
            if (lvl > 0) {
                summary.airDefense += lvl;
                summary.totalSites += 1;
            }
        }
    }
    return summary;
}

/**
 * 构建单个势力的全 8 类物资生产来源、消耗去向、净收支、库存与重点产耗城市账本。
 */
export function buildFactionResourceLedger(state, factionId) {
    if (!state || !factionId) return null;
    const sandbox = state.totalWarSandbox ?? {};
    const settlementsById = sandbox.settlements?.byId || {};

    const agg = {};
    RESOURCE_TYPE_VALUES.forEach((res) => {
        const meta = RESOURCE_META[res] || { zh: res, en: res };
        agg[res] = {
            resourceType: res,
            labelZh: meta.zh,
            labelEn: meta.en,
            stockpile: 0,
            reserved: 0,
            storageCap: 0,
            production: 0,
            demand: 0,
            consumed: 0,
            harvestReceived: 0,
            decay: 0,
            overflow: 0,
            netRate: 0,
            actualDelta: 0,
            shortageSettlementCount: 0,
            maxShortageSeverity: 0,
            sourceMap: new Map(),
            sinkMap: new Map(),
            producers: [],
            consumers: [],
        };
    });

    let settlementCount = 0;
    Object.values(settlementsById).forEach((settlement) => {
        if (!settlement || settlement.factionId !== factionId) return;
        const territory = state.territories?.[settlement.territoryId] || {};
        const local = buildSettlementResourceLedger(state, settlement, territory);
        if (!local) return;
        settlementCount += 1;
        const placeName = territory.name || settlement.name || settlement.territoryId;

        RESOURCE_TYPE_VALUES.forEach((res) => {
            const row = local.rows[res];
            const bucket = agg[res];
            bucket.stockpile = round2(bucket.stockpile + row.stockpile);
            bucket.reserved = round2(bucket.reserved + row.reserved);
            bucket.storageCap = round2(bucket.storageCap + row.storageCap);
            bucket.production = round2(bucket.production + row.production);
            bucket.demand = round2(bucket.demand + row.demand);
            bucket.consumed = round2(bucket.consumed + row.consumed);
            bucket.harvestReceived = round2(bucket.harvestReceived + row.harvestReceived);
            bucket.decay = round2(bucket.decay + row.decay);
            bucket.overflow = round2(bucket.overflow + row.overflow);
            bucket.actualDelta = round2(bucket.actualDelta + row.actualDelta);
            if (row.shortageSeverity > 0) {
                bucket.shortageSettlementCount += 1;
                bucket.maxShortageSeverity = Math.max(bucket.maxShortageSeverity, row.shortageSeverity);
            }
            row.productionSources.forEach((s) => addItemToMap(bucket.sourceMap, s.key, s.labelZh, s.labelEn, s.amount));
            row.consumptionSinks.forEach((s) => addItemToMap(bucket.sinkMap, s.key, s.labelZh, s.labelEn, s.amount));
            if (row.production > 0.1) {
                bucket.producers.push({ territoryId: settlement.territoryId, name: placeName, amount: row.production, netRate: row.netRate });
            }
            if (row.demand > 0.1) {
                bucket.consumers.push({ territoryId: settlement.territoryId, name: placeName, amount: row.demand, netRate: row.netRate });
            }
        });
    });

    const ownedSites = state.worldSites
        ? summarizeFactionOwnedSites(state, factionId)
        : summarizeFactionTacticalDefenses(state, factionId);
    const items = RESOURCE_TYPE_VALUES.map((res) => {
        const b = agg[res];
        const netRate = round2(b.production + b.harvestReceived - b.demand - b.decay - b.overflow);
        const shortageMeta = RESOURCE_SHORTAGE_METADATA[res] || null;
        return {
            resourceType: res,
            labelZh: b.labelZh,
            labelEn: b.labelEn,
            stockpile: b.stockpile,
            storageCap: b.storageCap,
            reserved: b.reserved,
            fillRatio: b.storageCap > 0 ? Math.min(1, (b.stockpile + b.reserved) / b.storageCap) : 0,
            production: b.production,
            harvestReceived: b.harvestReceived,
            decay: b.decay,
            overflow: b.overflow,
            demand: b.demand,
            consumed: b.consumed,
            netRate,
            actualDelta: b.actualDelta,
            ticksToEmpty: netRate < -0.1 ? Math.ceil(b.stockpile / Math.abs(netRate)) : null,
            shortageSettlementCount: b.shortageSettlementCount,
            maxShortageSeverity: round2(b.maxShortageSeverity),
            shortageEffectZh: b.maxShortageSeverity > 0 ? (shortageMeta?.effectZh || '') : '',
            shortageEffectEn: b.maxShortageSeverity > 0 ? (shortageMeta?.effectEn || '') : '',
            defaultCap: RESOURCE_PROFILES[res]?.defaultStorageCap ?? 500,
            productionSources: [...b.sourceMap.values()].sort((a, c) => c.amount - a.amount),
            consumptionSinks: [...b.sinkMap.values()].sort((a, c) => c.amount - a.amount),
            topProducers: b.producers.sort((a, c) => c.amount - a.amount).slice(0, 3),
            topConsumers: b.consumers.sort((a, c) => c.amount - a.amount).slice(0, 3),
        };
    });

    return {
        factionId,
        settlementCount,
        ownedSites,
        items,
        byResource: Object.fromEntries(items.map((item) => [item.resourceType, item])),
    };
}
