/**
 * @file transportFleet.js
 * @description 交通工具实体资产与建造队列系统：
 * - 所有交通工具（公路马车/卡车、铁路专列、跨岛轮渡船只、重型运输机）均属于有限的实体物资资产，必须花费资金与工期在对应设施建造后方可使用；
 * - 每次发运物理占用 1 单位空闲载具，安全返程/卸货后归还运力池；
 * - 若在战区被敌方防空火力或地面炮火击毁，则永久扣除总保有量（total -= 1, destroyed += 1）；当所有载具均被击毁（total === 0）时，该运输方式彻底停摆，必须重新建造！
 */

import { getEraDefinition, getFactionEraIndex } from '../eraCatalog.js';
import { WORLD_SITE_KINDS } from '../sovereignty/worldSiteCatalog.js';
import { INDUSTRY_SITE_PROFILES, getIndustryResearchStatus } from '../industryCatalog.js';
import { findOperationalFactory, getTransportMaterialCost, isOperationalFactory, TRANSPORT_FACTORY_KINDS } from './logistics/equipmentFactoryRules.js';
import { canSpendSettlementCargo, getSettlementCargoEndpoint, spendSettlementCargo } from './logistics/settlementCargo.js';
import { getTransportCrewStations } from './equipmentCrewCatalog.js';
import { recordEquipmentObjectiveResult } from './autonomy/autonomyGoalPolicy.js';

export const TRANSPORT_MODES = Object.freeze(['road', 'rail', 'sea', 'air']);

export const TRANSPORT_VEHICLE_SPECS = Object.freeze({
    road: Object.freeze({
        mode: 'road',
        unlockEra: 0,
        maxFleet: 14,
        unitZh: '辆',
        requiredSiteKinds: Object.freeze([
            WORLD_SITE_KINDS.MOTOR_POOL,
        ]),
        requiredSiteLabelZh: '已完工停车场/车马驿站',
        requiredSiteLabelEn: 'Operational Parking Lot / Motor Pool',
        getEraProfile(eraIndex = 0) {
            const e = Math.max(0, Math.min(4, Math.floor(eraIndex ?? 0)));
            if (e <= 1) {
                return { labelZh: '马拉木车', labelEn: 'Wooden Cart', cost: 75, buildSec: 5.5 };
            }
            if (e === 2) {
                return { labelZh: '蒸汽货车', labelEn: 'Steam Truck', cost: 105, buildSec: 6.2 };
            }
            return { labelZh: '货运卡车', labelEn: 'Cargo Truck', cost: 120, buildSec: 6.5 };
        },
    }),
    rail: Object.freeze({
        mode: 'rail',
        unlockEra: 2,
        maxFleet: 8,
        unitZh: '列',
        requiredSiteKinds: Object.freeze([
            WORLD_SITE_KINDS.CITY,
            WORLD_SITE_KINDS.CIVILIAN_FACTORY,
            WORLD_SITE_KINDS.MILITARY_FACTORY,
            WORLD_SITE_KINDS.SUPPLY_DEPOT,
        ]),
        requiredSiteLabelZh: '主城/工厂/补给站',
        requiredSiteLabelEn: 'City / Factory / Depot',
        getEraProfile(eraIndex = 2) {
            const e = Math.max(2, Math.min(4, Math.floor(eraIndex ?? 2)));
            if (e === 2) {
                return { labelZh: '蒸汽专列', labelEn: 'Steam Train', cost: 195, buildSec: 8.5 };
            }
            return { labelZh: '重载货运专列', labelEn: 'Freight Train', cost: 220, buildSec: 9.2 };
        },
    }),
    sea: Object.freeze({
        mode: 'sea',
        unlockEra: 0,
        maxFleet: 10,
        unitZh: '艘',
        requiredSiteKinds: Object.freeze([
            WORLD_SITE_KINDS.NAVAL_BASE,
        ]),
        requiredSiteLabelZh: '已完工沿海码头/渡口',
        requiredSiteLabelEn: 'Operational Coastal Dock',
        getEraProfile(eraIndex = 0) {
            const e = Math.max(0, Math.min(4, Math.floor(eraIndex ?? 0)));
            if (e === 0) {
                return { labelZh: '独木帆船', labelEn: 'Canoe Ferry', cost: 125, buildSec: 6.5 };
            }
            if (e === 1) {
                return { labelZh: '木帆渡船', labelEn: 'Sail Ferry', cost: 145, buildSec: 7.2 };
            }
            if (e === 2) {
                return { labelZh: '蒸汽轮渡', labelEn: 'Steam Ferry', cost: 195, buildSec: 8.0 };
            }
            return { labelZh: '滚装渡轮', labelEn: 'Ro-Ro Ferry', cost: 230, buildSec: 8.5 };
        },
    }),
    air: Object.freeze({
        mode: 'air',
        unlockEra: 3,
        maxFleet: 8,
        unitZh: '架',
        requiredSiteKinds: Object.freeze([
            WORLD_SITE_KINDS.AIRBASE,
        ]),
        requiredSiteLabelZh: '已完工空军基地/机场',
        requiredSiteLabelEn: 'Operational Airbase',
        getEraProfile(eraIndex = 3) {
            const e = Math.max(3, Math.min(4, Math.floor(eraIndex ?? 3)));
            if (e >= 4) {
                return { labelZh: '空天运输机', labelEn: 'Aero Transport', cost: 340, buildSec: 11.5 };
            }
            return { labelZh: '重型运输机', labelEn: 'Cargo Plane', cost: 300, buildSec: 10.5 };
        },
    }),
});

export function getTransportVehicleProfile(mode, eraIndex = 0) {
    const spec = TRANSPORT_VEHICLE_SPECS[mode] || TRANSPORT_VEHICLE_SPECS.road;
    const factory = INDUSTRY_SITE_PROFILES[TRANSPORT_FACTORY_KINDS[spec.mode]];
    const cart = spec.mode === 'road' && eraIndex < 2;
    return {
        ...spec,
        ...spec.getEraProfile(eraIndex),
        requiredSiteLabelZh: cart ? '车马驿站或车辆工坊' : factory.zh,
        requiredSiteLabelEn: cart ? 'Cart yard or vehicle workshop' : factory.en,
        materials: getTransportMaterialCost(spec.mode, eraIndex),
        crewSize: getTransportCrewStations(spec.mode, eraIndex).length,
    };
}

function createEmptyModeBucket() {
    return {
        total: 0,
        destroyed: 0,
        built: 0,
        crewManaged: 0,
    };
}

export function ensureFactionTransportFleet(sim, factionId) {
    if (!sim || !factionId) return null;
    if (!sim.transportFleetByFaction) {
        sim.transportFleetByFaction = new Map();
    }
    let fleet = sim.transportFleetByFaction.get(factionId);
    if (!fleet) {
        fleet = {
            road: createEmptyModeBucket(),
            rail: createEmptyModeBucket(),
            sea: createEmptyModeBucket(),
            air: createEmptyModeBucket(),
            buildQueue: [],
            nextOrderId: 1,
        };
        sim.transportFleetByFaction.set(factionId, fleet);
    }
    return fleet;
}

/**
 * 统计某势力当前真正在地图上执行任务中的载具数量（直算 sim.convoys，彻底杜绝 inUse 计数泄漏）。
 */
export function countActiveVehiclesInUse(sim, factionId, mode) {
    if (!sim || !Array.isArray(sim.convoys)) return 0;
    let count = 0;
    for (let i = 0; i < sim.convoys.length; i += 1) {
        const cv = sim.convoys[i];
        if (!cv || cv.factionId !== factionId || cv.mode !== mode) continue;
        if (!cv.vehicleReserved || cv.vehicleLossRecorded) continue;
        if (cv.status === 'crashing') continue;
        count += 1;
    }
    return count;
}

export function getFactionVehicleAvailability(sim, factionId, mode) {
    const fleet = ensureFactionTransportFleet(sim, factionId);
    if (!fleet || !fleet[mode]) {
        return { total: 0, inUse: 0, available: 0, building: 0, destroyed: 0, built: 0 };
    }
    const bucket = fleet[mode];
    const inUse = countActiveVehiclesInUse(sim, factionId, mode);
    const building = fleet.buildQueue.filter((o) => o.mode === mode).length;
    return {
        total: bucket.total,
        inUse,
        available: Math.max(0, bucket.total - inUse),
        building,
        destroyed: bucket.destroyed,
        built: bucket.built,
    };
}

/**
 * 为指定运输方式查找一座本国已完工且可用的建造设施（码头造船、机场造飞机、主城/仓库/工厂造车与专列）。
 */
export function findVehicleProductionSite(state, factionId, mode, {
    nearX = null, nearY = null, scenario = false, siteId = null,
    eraIndex = getFactionEraIndex(state?.factions?.[factionId], 3), cargo = null, allowDraining = false,
} = {}) {
    if (!scenario) {
        const kind = TRANSPORT_FACTORY_KINDS[mode];
        if (mode !== 'road' || eraIndex >= 2) return findOperationalFactory(state, factionId, kind, { siteId, allowDraining });
        const faction = state.factions?.[factionId];
        if (!faction || !getIndustryResearchStatus(faction, kind, eraIndex).unlocked) return null;
        const sites = state.worldSites?.byId ?? {};
        const eligible = site => isOperationalFactory(state, site, factionId, WORLD_SITE_KINDS.MOTOR_POOL, allowDraining)
            || isOperationalFactory(state, site, factionId, kind, allowDraining);
        if (siteId) return eligible(sites[siteId]) ? sites[siteId] : null;
        const candidates = Object.values(sites).filter(eligible);
        return (cargo && candidates.find(site => canSpendSettlementCargo(getSettlementCargoEndpoint(state, site.regionId), cargo)))
            || candidates[0] || null;
    }
    const spec = TRANSPORT_VEHICLE_SPECS[mode];
    if (!spec || !state?.worldSites?.byId || !factionId) return null;
    const byId = state.worldSites.byId;
    const allowed = spec.requiredSiteKinds;
    let best = null;
    let bestScore = Infinity;
    for (const sid in byId) {
        if (!Object.hasOwn(byId, sid)) continue;
        const s = byId[sid];
        if (siteId && s?.id !== siteId) continue;
        if (!s || s.ownerFactionId !== factionId) continue;
        if (s.status === 'constructing' || s.status === 'ruined') continue;
        const kindIdx = allowed.indexOf(s.kind);
        if (kindIdx < 0) continue;
        const dist = (Number.isFinite(nearX) && Number.isFinite(nearY))
            ? Math.hypot(s.planeX - nearX, s.planeY - nearY)
            : 0;
        const score = kindIdx * 0.05 + dist;
        if (score < bestScore) {
            bestScore = score;
            best = s;
        }
    }
    return best;
}

/**
 * 校验并扣减 1 单位空闲交通工具以投入发运；若全部被击毁或尚未建造/全部在途中，返回明确报错原因。
 */
export function checkAndReserveTransportVehicle(sim, state, factionId, mode) {
    const fleet = ensureFactionTransportFleet(sim, factionId);
    if (!fleet || !fleet[mode]) {
        return { ok: false, error: `未知的交通工具类型：${mode}` };
    }
    const factionEra = getFactionEraIndex(state?.factions?.[factionId], 3);
    const prof = getTransportVehicleProfile(mode, factionEra);
    const avail = getFactionVehicleAvailability(sim, factionId, mode);
    if (avail.total <= 0) {
        if (avail.destroyed > 0) {
            return {
                ok: false,
                reason: 'all_vehicles_destroyed',
                error: `所有${prof.labelZh}均已被击毁（战损 ${avail.destroyed} ${prof.unitZh}），当前无可用载具，请先在${prof.requiredSiteLabelZh}重新建造！`,
            };
        }
        if (avail.building > 0) {
            return {
                ok: false,
                reason: 'vehicles_building',
                error: `${prof.labelZh}正在建造中（${avail.building} ${prof.unitZh}待完工），完工后即可投入运输！`,
            };
        }
        return {
            ok: false,
            reason: 'no_vehicles_built',
            error: `本国尚未建造${prof.labelZh}（保有 0 ${prof.unitZh}），请先在「车船机队」于${prof.requiredSiteLabelZh}建造后再发运！`,
        };
    }
    if (avail.available <= 0) {
        return {
            ok: false,
            reason: 'all_vehicles_busy',
            error: `全部 ${avail.total} ${prof.unitZh}${prof.labelZh}正在执行运输任务，请等待返程或建造更多！`,
        };
    }
    const managed = fleet[mode].crewManaged ?? (state.pixelSandboxEnabled ? avail.total : 0);
    const legacyInUse = sim.convoys.filter((convoy) => convoy.factionId === factionId && convoy.mode === mode
        && convoy.vehicleReserved && !convoy.vehicleLossRecorded && !convoy.crewKey && convoy.status !== 'crashing').length;
    return { ok: true, availableAfter: avail.available - 1, requiresCrew: avail.total - managed <= legacyInUse };
}

/**
 * 交通工具在战区被敌方火力（防空/炮火/直射）击毁时，永久扣减该国实体载具保有量！
 */
export function recordTransportVehicleDestroyed(sim, convoy) {
    if (!sim || !convoy || !convoy.factionId || !convoy.mode) return false;
    if (!convoy.vehicleReserved || convoy.vehicleLossRecorded) return false;
    convoy.vehicleLossRecorded = true;
    const fleet = ensureFactionTransportFleet(sim, convoy.factionId);
    const bucket = fleet?.[convoy.mode];
    if (!bucket) return false;
    bucket.total = Math.max(0, bucket.total - 1);
    if (convoy.crewKey) bucket.crewManaged = Math.max(0, (bucket.crewManaged ?? 0) - 1);
    bucket.destroyed += 1;
    sim.summaryRevision += 1;
    return true;
}

/**
 * 下单建造一辆/列/艘/架交通工具（需扣除资金并在对应已完工设施经历真实建造工期）。
 * 可传入 `immediate: true`（仅用于剧本初始化/单元测试快速布设）。
 */
export function queueTransportVehicleBuild(sim, state, factionId, mode, {
    count = 1,
    chargeCost = true,
    immediate = false,
    siteId = null,
    goalId = null,
} = {}) {
    if (!sim || !state?.factions?.[factionId]) {
        return { ok: false, error: '缺少战场上下文或势力不存在' };
    }
    const cleanMode = String(mode || '').toLowerCase();
    const spec = TRANSPORT_VEHICLE_SPECS[cleanMode];
    if (!spec) {
        return { ok: false, error: `不支持的交通工具类型：${mode}` };
    }

    const faction = state.factions[factionId];
    const factionEra = getFactionEraIndex(faction, 3);
    if (factionEra < spec.unlockEra) {
        const reqEra = getEraDefinition(spec.unlockEra);
        return {
            ok: false,
            error: `建造${spec.getEraProfile(spec.unlockEra).labelZh}需文明演进至【${reqEra.zh}时代】`,
        };
    }

    const prof = getTransportVehicleProfile(cleanMode, factionEra);
    const scenario = immediate && !chargeCost;
    const qty = Math.max(1, Math.min(5, Math.floor(Number(count) || 1)));
    const cargo = Object.fromEntries(Object.entries(prof.materials).map(([resource, amount]) => [resource, amount * qty]));
    const prodSite = findVehicleProductionSite(state, factionId, cleanMode, { siteId, scenario, cargo })
        || findVehicleProductionSite(state, factionId, cleanMode, { siteId, scenario });

    if (!prodSite) {
        return {
            ok: false,
            error: `生产${prof.labelZh}需要完成对应科研并建成${prof.requiredSiteLabelZh}。`,
        };
    }

    const fleet = ensureFactionTransportFleet(sim, factionId);
    const bucket = fleet[cleanMode];
    const queuedForMode = fleet.buildQueue.filter((o) => o.mode === cleanMode).length;
    if (bucket.total + queuedForMode + qty > spec.maxFleet) {
        return {
            ok: false,
            error: `${prof.labelZh}编队已达上限（${spec.maxFleet} ${prof.unitZh}）`,
        };
    }

    const totalCost = prof.cost * qty;
    if (chargeCost && (Number(faction.money) || 0) < totalCost) {
        return {
            ok: false,
            error: `资金不足，建造 ${qty} ${prof.unitZh}${prof.labelZh}需要 $${totalCost}`,
        };
    }
    if (!scenario) {
        if (!spendSettlementCargo(state, getSettlementCargoEndpoint(state, prodSite.regionId), cargo)) {
            return { ok: false, error: `${prof.requiredSiteLabelZh}所在城市的制造材料库存不足。` };
        }
    }
    if (chargeCost) {
        state.factions = { ...state.factions, [factionId]: { ...faction, money: Math.round(faction.money - totalCost) } };
    }

    const createdOrders = [];
    for (let k = 0; k < qty; k += 1) {
        if (immediate) {
            bucket.total += 1;
            bucket.built += 1;
            if (state.pixelSandboxEnabled && !scenario) bucket.crewManaged = (bucket.crewManaged ?? 0) + 1;
        } else {
            const order = {
                id: fleet.nextOrderId,
                mode: cleanMode,
                siteId: prodSite.id,
                siteX: prodSite.planeX,
                siteY: prodSite.planeY,
                cost: prof.cost,
                totalSec: prof.buildSec,
                elapsedSec: 0,
                eraIndex: factionEra,
                factoryRequired: !scenario,
                requiresCrew: state.pixelSandboxEnabled && !scenario,
                ...(goalId ? { goalId } : {}),
            };
            fleet.nextOrderId += 1;
            fleet.buildQueue.push(order);
            createdOrders.push(order);
        }
    }
    sim.summaryRevision += 1;
    return {
        ok: true,
        mode: cleanMode,
        labelZh: prof.labelZh,
        labelEn: prof.labelEn,
        cost: totalCost,
        buildSec: prof.buildSec,
        siteId: prodSite.id,
        orders: createdOrders,
        immediate: Boolean(immediate),
    };
}

const MODE_BIT_MAP = Object.freeze({
    road: 1,
    rail: 2,
    sea: 4,
    air: 8,
});

/**
 * 每步推进所有势力的交通工具建造队列（对应造船厂/机场/车坊被摧毁时自动切换同国其他同类完工设施；若全毁则暂停等待重建）。
 */
export function stepTransportFleetProduction(sim, state, dt) {
    if (!sim?.transportFleetByFaction || !state?.worldSites?.byId) return;
    const byId = state.worldSites.byId;
    const siteIdxValid = sim._siteIndex
        && sim._siteIndex.ref === byId
        && sim._siteIndex.rev === (Number(state.worldSites.revision) || 0);

    sim.transportFleetByFaction.forEach((fleet, fid) => {
        if (!fleet || !Array.isArray(fleet.buildQueue) || fleet.buildQueue.length === 0) return;
        // 每种载具同一时间并行推进 1 条产线（用 4-bit 位掩码替代 new Set()，零 GC）
        let progressedMask = 0;
        const fBucket = siteIdxValid ? sim._siteIndex.byFaction.get(fid) : null;
        for (let i = 0; i < fleet.buildQueue.length; i += 1) {
            const order = fleet.buildQueue[i];
            if (!order) continue;
            const modeBit = MODE_BIT_MAP[order.mode] || 0;
            if (modeBit && (progressedMask & modeBit) !== 0) continue;
            const spec = TRANSPORT_VEHICLE_SPECS[order.mode];
            if (!spec) {
                recordEquipmentObjectiveResult(sim, order.goalId, false);
                fleet.buildQueue.splice(i, 1);
                i -= 1;
                continue;
            }
            let site = order.siteId ? byId[order.siteId] : null;
            const siteValid = Boolean(
                site
                && site.ownerFactionId === fid
                && site.status !== 'constructing'
                && site.status !== 'ruined'
                && (order.factoryRequired ? Boolean(findVehicleProductionSite(state, fid, order.mode, { siteId: site.id, eraIndex: order.eraIndex, allowDraining: true }))
                    : spec.requiredSiteKinds.includes(site.kind)),
            );
            if (!siteValid) {
                if (!order.factoryRequired && siteIdxValid && (!fBucket || (fBucket.prodMask & modeBit) === 0)) {
                    continue; // O(1) 确认无可用建造设施，跳过全表扫描！
                }
                site = findVehicleProductionSite(state, fid, order.mode, { scenario: !order.factoryRequired, eraIndex: order.eraIndex });
                if (!site) continue; // 无可用建造设施，暂停施工等待重修
                order.siteId = site.id;
                order.siteX = site.planeX;
                order.siteY = site.planeY;
            }
            progressedMask |= modeBit;
            order.elapsedSec = (Number(order.elapsedSec) || 0) + dt;
            if ((sim.stepCount % 5) === 0) {
                sim.summaryRevision += 1;
            }
            if (order.elapsedSec >= Math.max(0.5, Number(order.totalSec) || 6)) {
                const bucket = fleet[order.mode];
                if (bucket) {
                    bucket.total += 1;
                    bucket.built += 1;
                    if (order.requiresCrew ?? state.pixelSandboxEnabled) {
                        bucket.crewManaged = (bucket.crewManaged ?? bucket.total - 1) + 1;
                    }
                }
                fleet.buildQueue.splice(i, 1);
                i -= 1;
                recordEquipmentObjectiveResult(sim, order.goalId, Boolean(bucket));
                sim.summaryRevision += 1;
            }
        }
    });
}

/**
 * 导出供 HUD / AI 态势感知的交通工具资产与建造队列只读快照。
 */
export function buildTransportFleetSnapshot(sim, state = null) {
    const out = {};
    if (!sim) return out;
    const fids = new Set(sim.factionIds || []);
    if (sim.transportFleetByFaction) {
        sim.transportFleetByFaction.forEach((_, fid) => fids.add(fid));
    }

    // 单遍统计全部在途活跃载具（O(C) 替代 O(F * 4 * C)）
    const inUseByFaction = new Map();
    if (Array.isArray(sim.convoys)) {
        for (let i = 0; i < sim.convoys.length; i += 1) {
            const cv = sim.convoys[i];
            if (!cv || !cv.factionId || !cv.mode) continue;
            if (!cv.vehicleReserved || cv.vehicleLossRecorded) continue;
            if (cv.status === 'crashing') continue;
            let row = inUseByFaction.get(cv.factionId);
            if (!row) {
                row = { road: 0, rail: 0, sea: 0, air: 0 };
                inUseByFaction.set(cv.factionId, row);
            }
            if (row[cv.mode] !== undefined) row[cv.mode] += 1;
        }
    }

    const factoryKinds = new Set([...Object.values(TRANSPORT_FACTORY_KINDS), WORLD_SITE_KINDS.MOTOR_POOL]);
    const completedFactories = new Set();
    for (const site of Object.values(state?.worldSites?.byId ?? {})) {
        if (factoryKinds.has(site?.kind) && isOperationalFactory(state, site, site.ownerFactionId, site.kind)) {
            completedFactories.add(`${site.ownerFactionId}:${site.kind}`);
        }
    }

    fids.forEach((fid) => {
        const fleet = ensureFactionTransportFleet(sim, fid);
        const eraIndex = state?.factions?.[fid] ? getFactionEraIndex(state.factions[fid], 3) : 3;
        const inUseRow = inUseByFaction.get(fid);
        const queue = fleet.buildQueue;
        const qLen = queue.length;
        const modes = {};
        for (let m = 0; m < TRANSPORT_MODES.length; m += 1) {
            const mode = TRANSPORT_MODES[m];
            const bucket = fleet[mode];
            const inUse = inUseRow ? (inUseRow[mode] || 0) : 0;
            let building = 0;
            let activeOrder = null;
            for (let qi = 0; qi < qLen; qi += 1) {
                const o = queue[qi];
                if (o && o.mode === mode) {
                    building += 1;
                    if (!activeOrder) activeOrder = o;
                }
            }
            const prof = getTransportVehicleProfile(mode, eraIndex);
            const total = bucket ? bucket.total : 0;
            const factoryKind = TRANSPORT_FACTORY_KINDS[mode];
            const hasWorkshop = completedFactories.has(`${fid}:${factoryKind}`)
                || (mode === 'road' && eraIndex < 2 && completedFactories.has(`${fid}:${WORLD_SITE_KINDS.MOTOR_POOL}`));
            const research = state ? getIndustryResearchStatus(state.factions?.[fid], factoryKind, eraIndex) : null;
            modes[mode] = {
                total,
                inUse,
                available: total > inUse ? total - inUse : 0,
                building,
                destroyed: bucket ? bucket.destroyed : 0,
                built: bucket ? bucket.built : 0,
                maxFleet: prof.maxFleet,
                cost: prof.cost,
                buildSec: prof.buildSec,
                unitZh: prof.unitZh,
                labelZh: prof.labelZh,
                labelEn: prof.labelEn,
                requiredSiteLabelZh: prof.requiredSiteLabelZh,
                requiredSiteLabelEn: prof.requiredSiteLabelEn,
                unlockEra: prof.unlockEra,
                unlocked: eraIndex >= prof.unlockEra,
                hasFacility: !state || (hasWorkshop && research.unlocked),
                requiredResearch: research && !research.unlocked ? research.alternatives.map(({ zh, en }) => ({ zh, en })) : [],
                materials: prof.materials,
                activeBuildProgress: activeOrder
                    ? Math.round(Math.min(1, (activeOrder.elapsedSec || 0) / Math.max(0.5, activeOrder.totalSec || 6)) * 100) * 0.01
                    : 0,
            };
        }
        out[fid] = modes;
    });
    return out;
}
