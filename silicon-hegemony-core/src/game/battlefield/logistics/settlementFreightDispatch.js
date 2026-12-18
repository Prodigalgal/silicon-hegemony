import { civicRationPickupPenalty } from './civilianFoodRelief.js';
import { isCivicWarehouseRoadJob } from './civicWarehouseHandoff.js';
import { areFactionsAllied } from '../../diplomacySystem.js';
import { AMMUNITION_RESOURCE_TYPES, FREIGHT_RESOURCE_TYPES, RESOURCE_TYPES, isAmmunitionResource, resolveUnreservedStorageCap } from '../../economyResourceCatalog.js';
import { indexAdmissionHold } from '../simulation/medicalAdmissionCommitments.js';
import { essentialReserve } from '../../civilianProvisionPolicy.js';
import { getAllowedConvoyModesForEra, getFactionEraIndex } from '../../eraCatalog.js';
import { querySovereigntyAtPlane } from '../../sovereignty/sovereigntyField.js';
import { WORLD_SITE_KINDS } from '../../sovereignty/worldSiteCatalog.js';
import { MATERIALS, WORK_MATERIAL_UNITS } from '../society/workMaterialLedger.js';
import { collectFactionCities, collectOperationalDocks } from './logisticsFacilities.js';
import { ammunitionTotal, packAmmunition } from './fieldAmmunition.js';
import { collectRoadCargoWarehouses } from './roadCargoWarehouses.js';
import { canSpendSettlementCargo, getHeldSettlementCargo, getOperationalSettlementWarehouse, getSettlementCargoEndpoint,
    spendSettlementCargo } from './settlementCargo.js';
import { dispatchSandboxSupplyConvoy } from './supplyConvoyDispatch.js';
import { circuitRoadPath } from './civilianRoadCircuit.js';
import { freightLegEtaSec, roughSupplyEtaSec } from './settlementSupplyForecast.js';
import { liveFreightArrivals } from './civicFreightForecast.js';


const { FOOD, FUEL } = RESOURCE_TYPES;
const ROUTE_RETRY_DELAY_SEC = 12;
const CARGO_CAPACITY = {
    road: { [FOOD]: 16, [FUEL]: 18 },
    rail: { [FOOD]: 26, [FUEL]: 30 },
    air: { [FOOD]: 22, [FUEL]: 22 },
    sea: { [FOOD]: 38, [FUEL]: 46 },
};
const AMMO_CAPACITY = { road: 20, rail: 34, air: 28, sea: 42 };
const BULK_CAPACITY = { road: 24, rail: 40, air: 18, sea: 58 };
const CIVIC_ROAD_FUEL = 1;
const CIVIC_ROAD_GOODS = new Set([
    RESOURCE_TYPES.FOOD, RESOURCE_TYPES.GRAIN, RESOURCE_TYPES.MEDICINE, RESOURCE_TYPES.FUEL,
    RESOURCE_TYPES.WOOD, RESOURCE_TYPES.LOGS, RESOURCE_TYPES.STONE, RESOURCE_TYPES.MASONRY,
    RESOURCE_TYPES.METAL, RESOURCE_TYPES.ORE, RESOURCE_TYPES.CRUDE_OIL,
    RESOURCE_TYPES.COAL, RESOURCE_TYPES.INDUSTRIAL_MATERIALS, RESOURCE_TYPES.MACHINE_PARTS, RESOURCE_TYPES.CHIPS,
]);

function findInterruptedShipmentRoutes(sim, factionId, targetId, resource) {
    const interrupted = new Set();
    for (const convoy of sim.convoys) {
        if (convoy.factionId === factionId && convoy.shipment?.targetTerritory === targetId && convoy.shipmentRecovery) {
            interrupted.add(`${convoy.shipment.originSiteId}:${convoy.mode}`);
        }
    }
    for (const entry of sim.settlementShipmentHistory?.[factionId] ?? []) {
        // A released, unboarded coal/other civilian box is not a failed ration
        // route once the physical berth is free. Real ration returns keep the
        // existing cool-off and do not immediately re-reserve the same stock.
        if (entry.mode==='road' && entry.reason==='pickup_handler_stalled'
            && (resource===FOOD || resource===RESOURCE_TYPES.GRAIN)
            && entry.returnedCargo && !(entry.returnedCargo[FOOD]>0 || entry.returnedCargo[RESOURCE_TYPES.GRAIN]>0)) continue;
        if (entry.targetTerritory === targetId && (entry.status === 'returned' || entry.status === 'failed')
            && sim.simTimeSec - entry.settledAtSec < (entry.reason === 'pickup_handler_stalled' && (resource === FOOD || resource === RESOURCE_TYPES.GRAIN) ? 90 : ROUTE_RETRY_DELAY_SEC)) {
            interrupted.add(`${entry.originSiteId}:${entry.mode}`);
        }
    }
    return interrupted;
}

function operationalCities(state, factionId) {
    return collectFactionCities(state, factionId).filter((site) => site.status === 'operational'
        && querySovereigntyAtPlane(state, site.planeX, site.planeY).ownerFactionId === factionId);
}

function resolveOrderTerritory(state, factionId, tileId, territoryId, allowAllies) {
    if (!tileId) return territoryId;
    const tile = state.campaignMap.tilesById?.[tileId];
    if (!tile || (territoryId && territoryId !== tile.stateId)) return null;
    const probe = querySovereigntyAtPlane(state, tile.planeX, tile.planeY);
    const owner = probe.ownerFactionId;
    return probe.isPassable && (owner === factionId || (allowAllies && areFactionsAllied(state, factionId, owner)))
        ? tile.stateId
        : null;
}

export function civicRoadDepartureFuel(state, era, resource) {
    return state.pixelSandboxEnabled && era >= 2 && CIVIC_ROAD_GOODS.has(resource) ? CIVIC_ROAD_FUEL : 0;
}

export function settlementFreightCapacity(mode, resource) {
    return isAmmunitionResource(resource) ? AMMO_CAPACITY[mode] ?? 0 : CARGO_CAPACITY[mode]?.[resource] ?? BULK_CAPACITY[mode] ?? 0;
}

export function availableSettlementFreight(state, settlement, resource, keepReserve = true, mixedCargo = false, careHold = null) {
    const demand = state.totalWarSandbox.economy?.bySettlementId?.[settlement.id]?.demand?.[resource] ?? 0;
    const reserve = !mixedCargo && resource === FOOD ? getFoodReserve(state, settlement)
        : !mixedCargo && resource === MATERIALS ? Math.max(WORK_MATERIAL_UNITS * 2, keepReserve ? demand * 2 : 0)
            : keepReserve ? Math.max(demand * 2, essentialReserve(resource, demand)) : 0;
    return Math.max(0, (settlement.storage[resource] ?? 0) - reserve - (careHold?.[resource] ?? 0));
}

function loadCargo(state, source, destination, mode, scale, resource, amountLimit, incoming, {
    keepReserve, heldCargo, routeQuote, careHold, loadFuel = 0,
}) {
    const ammoSlots = AMMO_CAPACITY[mode] ?? 0;
    const capacity = resource ? { [resource]: settlementFreightCapacity(mode, resource) }
        : { ...CARGO_CAPACITY[mode], ...Object.fromEntries(AMMUNITION_RESOURCE_TYPES.map(kind => [kind, ammoSlots])) };
    const availableBins = {};
    const cargo = {};
    let total = 0;
    let base = 0;
    for (const [cargoResource, baseAmount] of Object.entries(capacity)) {
        const available = routeQuote ? amountLimit : heldCargo ? (heldCargo[cargoResource] ?? 0)
            : Math.max(0, availableSettlementFreight(state, source.settlement, cargoResource, keepReserve, !resource, careHold)
                - (cargoResource === RESOURCE_TYPES.FUEL ? loadFuel : 0));
        const cap = resolveUnreservedStorageCap(cargoResource, destination.settlement, destination.territory);
        const headroom = cap - (destination.settlement.storage[cargoResource] ?? 0) - (incoming[cargoResource] ?? 0);
        const amount = Math.floor(Math.min(baseAmount * scale, available, headroom, amountLimit - total));
        if (!resource && isAmmunitionResource(cargoResource)) {
            availableBins[cargoResource] = Math.max(0, amount);
            continue;
        }
        base += baseAmount;
        if (amount <= 0) continue;
        cargo[cargoResource] = amount;
        total += amount;
    }
    if (!resource) {
        // A mixed truck has one ammo allowance shared by the distinct stock cards.
        const packed = packAmmunition(availableBins, Math.min(ammoSlots * scale, amountLimit - total));
        Object.assign(cargo, packed);
        total += ammunitionTotal(packed);
        base += ammoSlots;
    }
    return { cargo, total, loadScale: total / base };
}

/**
 * 城市间发运使用定居点仓储，车上货物只在实体抵达后进入收货地库存。
 * 前线弹药补给继续使用军团或坐标指令。
 */
export function dispatchSettlementSupplyOrder(sim, state, factionId, {
    originTileId = null,
    originTerritory = null,
    targetTileId = null,
    targetTerritory = null,
    transportMode = 'auto',
    cargoScale = 1,
    foodOnly = false,
    resource = foodOnly ? FOOD : null,
    amount = null,
    keepReserve = false,
    foodForecast = null,
    goalId = null,
    routeQuote = false,
    relayReservation = null,
    relayIntermediate = false,
    relayFinal = false,
    originSiteId = null,
    receivingSiteId = null,
    civicFollowUp = null,
} = {}) {
    if (!sim || !state.campaignMap) return { ok: false, error: '当前战局没有可用的像素沙盘运输系统' };
    if (resource != null && !FREIGHT_RESOURCE_TYPES.includes(resource)) {
        return { ok: false, error: '请选择可装载的实体物资。' };
    }
    const amountLimit = amount == null ? Infinity : Math.floor(Number(amount));
    if (!(amountLimit > 0)) return { ok: false, error: '调拨数量至少为 1。' };
    const targetId = resolveOrderTerritory(state, factionId, targetTileId, targetTerritory, true);
    const destination = getSettlementCargoEndpoint(state, targetId);
    const targetFactionId = destination?.territory.owner;
    if (!destination || (targetFactionId !== factionId && !areFactionsAllied(state, factionId, targetFactionId))) {
        return { ok: false, error: '请选择己方或盟友实控且有库存的目的地' };
    }
    const originId = resolveOrderTerritory(state, factionId, originTileId, originTerritory, false);
    if ((originTileId || originTerritory) && (!originId || originId === targetId)) {
        return { ok: false, error: '请选择己方实控且与目的地不同的出发省' };
    }
    const heldCargo = relayReservation && getHeldSettlementCargo(state, relayReservation);
    if (relayReservation && (!heldCargo || relayReservation.territoryId !== originId || relayReservation.factionId !== factionId)) {
        return { ok: false, reason: 'relay_stock_unavailable', error: '中转仓预留的货物已失效。' };
    }
    const allowed = getAllowedConvoyModesForEra(getFactionEraIndex(state.factions?.[factionId], 3));
    const modes = transportMode === 'auto' ? ['rail', 'road', 'sea', 'air'].filter((mode) => allowed.includes(mode)) : [transportMode];
    if (modes.some((mode) => !CARGO_CAPACITY[mode] || !allowed.includes(mode))) {
        return { ok: false, error: '当前时代无法使用所选的城际运输方式' };
    }
    const ownCities = operationalCities(state, factionId);
    const destCities = targetFactionId === factionId ? ownCities : operationalCities(state, targetFactionId);
    const anchor = destCities.find((site) => site.regionId === targetId);
    const roadRations = resource === FOOD || resource === RESOURCE_TYPES.GRAIN;
    const roadDestinations = modes.includes('road') ? collectRoadCargoWarehouses(state, targetFactionId, {
        territoryId: targetId, settlementId: destination.settlement.id, resource, requireEnabled: roadRations,
    }).map(({ site }) => site) : [];
    roadDestinations.sort((a, b) => Number(b.id === anchor?.id) - Number(a.id === anchor?.id));
    const destinationDocks = modes.includes('sea') ? collectOperationalDocks(state, targetFactionId)
        .filter((site) => getOperationalSettlementWarehouse(state, site.id, targetFactionId, { territoryId: targetId })) : [];
    const destinationByMode = { road: roadDestinations, air: anchor ? [anchor] : [], rail: anchor ? [anchor] : [], sea: destinationDocks };
    const destSite = anchor ?? roadDestinations[0] ?? destinationDocks[0];
    if (!destSite || (roadRations && modes.length === 1 && modes[0] === 'road' && !roadDestinations.length)) {
        return { ok: false, reason: 'no_receiving_site', error: '目的地需要可用的接收设施' };
    }

    const cityOrigins = ownCities.map((site) => ({ ...getSettlementCargoEndpoint(state, site.regionId), site }));
    const roadOrigins = modes.includes('road') ? collectRoadCargoWarehouses(state, factionId, { territoryId: originId, resource })
        .filter(({ site }) => site.kind !== WORLD_SITE_KINDS.CITY) : [];
    const seaOrigins = modes.includes('sea') ? collectOperationalDocks(state, factionId)
        .map((site) => getOperationalSettlementWarehouse(state, site.id, factionId, { territoryId: originId })).filter(Boolean) : [];
    const distance = (site) => Math.hypot(site.planeX - destSite.planeX, site.planeY - destSite.planeY);
    const origins = [...cityOrigins, ...roadOrigins, ...seaOrigins].filter(({ territory }) => (
        territory?.owner === factionId && territory.id !== targetId && (!originId || originId === territory.id)
    )).sort((a, b) => Number(b.site.kind === WORLD_SITE_KINDS.CITY) - Number(a.site.kind === WORLD_SITE_KINDS.CITY)
        || distance(a.site) - distance(b.site));
    if (origins.length === 0) return { ok: false, reason: 'no_origin_warehouse', error: '没有可用的己方出发城市或仓储' };

    const scale = Math.max(0.5, Math.min(2.2, Number(cargoScale) || 1));
    const interruptedRoutes = resource ? findInterruptedShipmentRoutes(sim, factionId, targetId, resource) : null;
    // One ordinary civic terminal worker can serve only one physical pickup.
    // A second ration order should try a different valid counter or wait
    // without occupying a vehicle, berth, fuel or donor stock.
    const occupiedRationBays = state.pixelSandboxEnabled && foodForecast && !routeQuote
        && (resource===FOOD || resource===RESOURCE_TYPES.GRAIN) ? new Set(
        sim.convoys.filter(c=>c.factionId===factionId && isCivicWarehouseRoadJob(state,c)
            && ['pickup','loading'].includes(c.status) && !c.payloadDelivered)
            .map(c=>c.shipment.originSiteId),
    ) : null;
    const incoming = {};
    for (const convoy of sim.convoys) {
        if (convoy.payloadDelivered || convoy.shipmentRecovery || convoy.status === 'crashing' || convoy.shipment?.constructionSiteId) continue;
        const legs = resource === FOOD || resource === RESOURCE_TYPES.GRAIN
            ? liveFreightArrivals(state, convoy).map(row => row.leg)
            : [convoy.shipment, convoy.shipment?.circuitNext];
        for (const leg of legs) {
            if (leg?.targetSettlementId !== destination.settlement.id) continue;
            for (const [type,quantity] of Object.entries(leg.cargo)) incoming[type]=(incoming[type]??0)+quantity;
        }
    }
    let failure = null;
    const candidates = [];
    const rationHistory = state.pixelSandboxEnabled && foodForecast && (resource===FOOD || resource===RESOURCE_TYPES.GRAIN)
        ? sim.settlementShipmentHistory?.[factionId] : null;
    const admissionHolds = indexAdmissionHold(sim, state);
    const era = getFactionEraIndex(state.factions?.[factionId], 3);
    for (const source of origins) {
        const { site } = source;
        if (originSiteId && site.id !== originSiteId) continue;
        for (const mode of modes) {
            const destinations = destinationByMode[mode];
            if (!destinations.length || (mode === 'sea' ? site.kind !== WORLD_SITE_KINDS.NAVAL_BASE
                : mode === 'road' ? site.kind === WORLD_SITE_KINDS.NAVAL_BASE : site.kind !== WORLD_SITE_KINDS.CITY)
                || interruptedRoutes?.has(`${site.id}:${mode}`)) continue;
            if (mode==='road' && occupiedRationBays?.has(site.id)) {
                failure ??= {ok:false,reason:'waiting_civic_loading_berth',error:'该出货点正在装另一单，未预扣粮、燃料或车辆。'};
                continue;
            }
            const loadFuel = !routeQuote && mode === 'road' ? civicRoadDepartureFuel(state, era, resource) : 0;
            if (loadFuel && (source.settlement.storage[RESOURCE_TYPES.FUEL] ?? 0) < loadFuel) {
                failure ??= { ok: false, reason: 'waiting_civic_transport_fuel', error: '出发仓缺少公路货运燃料，未装货扣款。' };
                continue;
            }
            const { cargo, total, loadScale } = loadCargo(state, source, destination, mode, scale, resource, amountLimit, incoming,
                { keepReserve, heldCargo, routeQuote, careHold: admissionHolds.get(source.territory.id), loadFuel });
            if (!total) continue;
            const pickupPenalty = rationHistory && mode==='road' ? civicRationPickupPenalty(rationHistory,{
                sourceTerritory:source.territory.id,siteId:site.id,targetTerritory:targetId,nowSec:sim.simTimeSec,
            }) : 0;
            for (const receiver of destinations) {
                if (receivingSiteId && receiver.id !== receivingSiteId) continue;
                const nominalEta = foodForecast || routeQuote ? roughSupplyEtaSec(mode, era, site, receiver) : null;
                const etaSec = foodForecast?.relief ? freightLegEtaSec({ etaSec: nominalEta, transportMode: mode,
                    originSiteId: site.id, targetTerritory: targetId }, sim.settlementShipmentHistory?.[factionId] ?? [])
                    : nominalEta;
                if (foodForecast && (etaSec >= foodForecast.nextEtaSec || foodForecast.inboundModes.has(mode))) continue;
                candidates.push({ source, site, mode, receiver, cargo, total, loadScale, etaSec, loadFuel, pickupPenalty,
                    receiverRank: Number(Boolean(anchor) && receiver.id !== anchor.id && mode !== 'sea') });
            }
        }
    }
    if (foodForecast) candidates.sort(foodForecast.relief
        ? (a, b) => a.etaSec + a.pickupPenalty - b.etaSec - b.pickupPenalty || b.total - a.total || a.receiverRank - b.receiverRank
        : (a, b) => a.receiverRank - b.receiverRank || a.etaSec + a.pickupPenalty - b.etaSec - b.pickupPenalty || b.total - a.total);
    if (routeQuote) candidates.sort((a, b) => a.etaSec - b.etaSec || b.total - a.total || a.receiverRank - b.receiverRank);
    const considered = routeQuote ? candidates.slice(0, 3) : candidates;
    for (const { source, site, mode, receiver, cargo, total, loadScale, etaSec, loadFuel } of considered) {
        let next=null,firstCargo=cargo;
        if(mode==='road' && resource===FOOD && !routeQuote && !relayReservation && !goalId && targetFactionId===factionId
            && civicFollowUp?.territoryId && civicFollowUp.territoryId!==targetId && civicFollowUp.territoryId!==source.territory.id) {
            const target= getSettlementCargoEndpoint(state,civicFollowUp.territoryId);
            const firstAmount=Math.max(1,Math.min(total,Number.isFinite(civicFollowUp.firstTarget)?Math.floor(civicFollowUp.firstTarget):total));
            if (target?.territory.owner===factionId) {
                const promised = sim.convoys.reduce((n,c) => c.factionId === factionId
                    ? n + liveFreightArrivals(state,c).reduce((sum,{leg}) => sum
                        + (leg.targetSettlementId === target.settlement.id ? (leg.cargo[FOOD] ?? 0) : 0), 0) : n, 0);
                const room=resolveUnreservedStorageCap(FOOD,target.settlement,target.territory)-(target.settlement.storage[FOOD]??0)-promised;
                const amount=Math.floor(Math.min(room,Math.max(0,civicFollowUp.amount-promised),
                    availableSettlementFreight(state,source.settlement,FOOD,true,false,admissionHolds.get(source.territory.id))-firstAmount,settlementFreightCapacity('road',FOOD)*scale-firstAmount,8));
                if(amount>=2) {
                    const nearby=collectRoadCargoWarehouses(state,factionId,{territoryId:target.territory.id,resource:FOOD,requireEnabled:true})
                        .map(row=>row.site).find(site=>circuitRoadPath(state,receiver.planeX,receiver.planeY,site));
                    if(nearby){
                        firstCargo={[FOOD]:firstAmount};
                        next={receivingSiteId:nearby.id,targetTerritory:target.territory.id,targetSettlementId:target.settlement.id,
                            targetFactionId:factionId,cargo:{[FOOD]:amount}};
                    }
                }
            }
        }
        const outboundGoods = relayReservation ? {} : next ? { [FOOD]: firstCargo[FOOD] + next.cargo[FOOD] } : cargo;
        const debit = loadFuel
            ? { ...outboundGoods, [RESOURCE_TYPES.FUEL]: (outboundGoods[RESOURCE_TYPES.FUEL] ?? 0) + loadFuel }
            : outboundGoods;
        // Quote-only calls report the route without admitting or billing it.
        if (loadFuel && !canSpendSettlementCargo(source, debit)) {
            failure ??= { ok: false, reason: 'waiting_civic_transport_fuel', error: '没有可同时装货和加油的库存。' };
            continue;
        }
        const res = dispatchSandboxSupplyConvoy(sim, state, factionId, {
            originX: site.planeX,
            originY: site.planeY,
            targetX: receiver.planeX,
            targetY: receiver.planeY,
            targetSiteId: receiver.id,
            targetFactionId,
            mode,
            cargoScale:next?(firstCargo[FOOD]+next.cargo[FOOD])/settlementFreightCapacity('road',FOOD):loadScale,
            routeQuote,
            ignoreRunwayCooldown: routeQuote,
            cargoKind: (cargo[FOOD] ?? 0) + (cargo[RESOURCE_TYPES.GRAIN] ?? 0) >= total / 2 ? 'grain' : isAmmunitionResource(resource) ? 'ammo' : resource ? 'materials' : 'goods',
            purpose: 'transfer',
            shipment: {
                cargo:firstCargo,
                ...(loadFuel ? { departureFuel: loadFuel } : {}),
                ...(next?{circuitNext:next,circuitLeg:0}:{}),
                originSiteId: site.id,
                originTerritory: source.territory.id,
                originSettlementId: source.settlement.id,
                targetTerritory: targetId,
                targetSettlementId: destination.settlement.id,
                targetFactionId,
                ...(foodForecast ? { dispatchReason: foodForecast.relief ?? 'food_stock_forecast', estimatedTravelSec: Math.round(etaSec) } : {}),
                ...(goalId ? { goalId, dispatchReason: 'settlement_goal' } : {}),
                ...(relayIntermediate ? { relayIntermediate: true } : {}),
                ...(relayFinal ? { relayFinal: true } : {}),
                ...(relayReservation ? { relayReservation } : {}),
            },
        });
        if (res.ok) {
            if (routeQuote) return { ok: true, etaSec: res.etaSec, capacity: total, originTerritory: source.territory.id,
                targetTerritory: targetId, transportMode: mode, originSiteId: site.id, receivingSiteId: receiver.id };
            if (!relayReservation && relayIntermediate) {
                const reservationKey = `relay:${goalId}:${res.convoy.id}`;
                const reservation = {
                    territoryId: source.territory.id, settlementId: source.settlement.id, factionId, reservationKey,
                };
                spendSettlementCargo(state, source, debit, reservationKey, cargo);
                res.convoy.shipment.relayReservation = reservation;
            } else if (loadFuel || !relayReservation) {
                spendSettlementCargo(state, source, debit);
            }
            return res;
        }
        if (!failure || mode === 'road') failure = res;
    }
    return failure ?? { ok: false, reason: 'no_available_stock_or_capacity', error: '出发仓库没有可调拨的存货，或目的地库容已满' };
}

function getFoodDemand(state, settlement) {
    return state.totalWarSandbox.economy?.bySettlementId?.[settlement.id]?.demand?.[FOOD] ?? 0;
}

function getFoodReserve(state, settlement) {
    return Math.max(24, getFoodDemand(state, settlement) * 3);
}

