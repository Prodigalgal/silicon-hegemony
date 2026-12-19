/**
 * @file armyProductionSystem.js
 * @description 实时军队生产/整训队列系统：
 *              1. 生产任意兵种编队均需消耗真实资金 + 领地人口兵员 + 工业建材（以及本地燃油/弹药储备）；
 *              2. 具备按兵种复杂度分级的真实整训工期，并受当地军工兵工厂等级、地形重工/都市加成与空军基地/海军军港加速；
 *              3. 实时推进整训进度，竣工后在指定微地块或省城心/沿海港自动成军，支持中途取消（返还 75% 资金与兵员）
 *                 及 AI 自主按经济实力排产扩军。
 */

import { getStrategicProductionAmmunitionResource, isStrategicProductionAmmunitionProfile } from './formationAmmunitionResource.js';
import { getUnitProductionResearch, hasUnitProductionResearch } from '../eras/unitProductionResearch.js';
import { RESOURCE_TYPES, normalizeResourceStockpile } from '../economyResourceCatalog.js';
import {
    FORMATION_BRANCHES,
    buildFormationDisplayLabel,
    getFormationProfile,
    isAirFormation,
    isFormationEntity,
    isPhysicalStrategicUnit,
    isNavalFormation,
    isFormationUnlockedInEra,
} from './formationCatalog.js';
import {
    FORMATION_STANCES,
    MAX_FORMATIONS_PER_FACTION_PER_TERRITORY,
} from './formationManagement.js';
import { syncTerritoryArmyFromLiveFormations } from './formationApRules.js';
import { resolveEconomyModifiers } from '../unifiedModifiers.js';
import { resolveTerritoryTerrainProductionProfile } from '../terrainProductionBonuses.js';
import {
    ENTITY_STATES,
    createWorldEntity,
    isTotalWarSandboxStateReady,
    normalizeTotalWarSandboxState,
    updateWorldEntityInIndexes,
} from '../totalWarSandboxSchema.js';
import { hasTacticalTileMap } from '../tactical/tacticalTileState.js';
import { deductRailMaterials, getAvailableRailMaterials } from '../tactical/tacticalTileOrders.js';
import { getEraDefinition, getFactionEraIndex } from '../eraCatalog.js';
import { WORLD_SITE_KINDS } from '../sovereignty/worldSiteCatalog.js';
import { markPendingRenderEntityDelta } from '../../engine/renderDeltaTracker.js';
import { buildCameraHint, queueWorldEvent } from '../../engine/realtime/realtimeWorldEvents.js';
import { getPixelModeledUnitName, isPixelFormationProfile, PIXEL_GROUND_FORMATION_ERROR, toPixelModeledUnit } from './pixelFormationRules.js';
import { INDUSTRY_SITE_PROFILES } from '../industryCatalog.js';
import { findOperationalFactory, getStrategicCrewRequirement, getStrategicFactoryKind, getStrategicMaterialCost } from '../battlefield/logistics/equipmentFactoryRules.js';
import { canSpendSettlementCargo, getSettlementCargoEndpoint, spendSettlementCargo } from '../battlefield/logistics/settlementCargo.js';
import { AIRCRAFT_MOTION_PROFILES } from './physicalFormationProfiles.js';
import { airfieldHasRunwayForProfile } from '../missions/airNaval/formationFlightPlans.js';
import { parkAircraftAtAssignedBay } from '../missions/airNaval/airfieldParking.js';

export const MAX_TRAINING_QUEUE_PER_TERRITORY = 3;
export const MAX_TRAINING_QUEUE_PER_FACTION = 8;
export const MIN_PROVINCE_RESERVE_POPULATION = 30000;
const MIN_TRAIN_DURATION_MS = 2500;
const AI_AUTO_TRAIN_INTERVAL_MS = 14000;
const PRODUCTION_FACILITIES = Object.freeze({
    militaryFactory: { kind: WORLD_SITE_KINDS.MILITARY_FACTORY, territoryField: 'factories', zh: '军工厂', en: 'military factory' },
    airbase: { kind: WORLD_SITE_KINDS.AIRBASE, territoryField: 'airbases', zh: '空军基地', en: 'airbase' },
    navalBase: { kind: WORLD_SITE_KINDS.NAVAL_BASE, territoryField: 'naval_bases', zh: '军港', en: 'naval base' },
});

function getServiceFacility(state, profile) {
    if (!state.pixelSandboxEnabled) return profile.productionFacility;
    if (profile.domain === 'naval') return 'navalBase';
    if (profile.domain === 'air') return 'airbase';
    return null;
}

function getProductionFacilityLevel(state, territory, facilityId) {
    const facility = PRODUCTION_FACILITIES[facilityId];
    if (state.pixelSandboxEnabled) {
        let level = 0;
        for (const site of Object.values(state.worldSites?.byId ?? {})) {
            if (site?.regionId === territory.id && site.kind === facility.kind
                && site.ownerFactionId === territory.owner && site.status === 'operational' && (site.hp ?? 1) > 0) {
                level += Number(site.level) || 1;
            }
        }
        return level;
    }
    return Math.max(Number(territory[facility.territoryField]) || 0, Number(territory.facilities?.[facilityId]) || 0);
}

function getProductionFacilitySite(state, territory, facilityId, profile) {
    const kind = PRODUCTION_FACILITIES[facilityId]?.kind;
    if (!kind || !state.pixelSandboxEnabled) return null;
    const operating = Object.values(state.worldSites?.byId ?? {}).filter((site) => (
        site?.regionId === territory.id && site.kind === kind && site.ownerFactionId === territory.owner
        && site.status === 'operational' && (site.hp ?? 1) > 0
    ));
    const airframe = AIRCRAFT_MOTION_PROFILES[profile.entityType];
    if (airframe && !airframe.vertical) {
        const suitable = operating.find((site) => airfieldHasRunwayForProfile(site, airframe));
        if (suitable) return suitable;
    }
    return operating[0] ?? null;
}

export function listTerritoryProductionOrders(sandbox, territoryId) {
    const queue = Array.isArray(sandbox?.productionQueue) ? sandbox.productionQueue : [];
    if (!territoryId) return queue;
    return queue.filter((order) => order && order.territoryId === territoryId);
}

export function listFactionProductionOrders(sandbox, factionId) {
    const queue = Array.isArray(sandbox?.productionQueue) ? sandbox.productionQueue : [];
    if (!factionId) return queue;
    return queue.filter((order) => order && order.factionId === factionId);
}

function countLiveAndQueuedFormations(sandbox, territoryId, factionId) {
    let live = 0;
    const ids = sandbox?.entities?.byTerritoryId?.[territoryId] || [];
    for (let i = 0; i < ids.length; i += 1) {
        const e = sandbox.entities?.byId?.[ids[i]];
        if (e?.factionId === factionId && (isFormationEntity(e) || isPhysicalStrategicUnit(e))) {
            live += 1;
        }
    }
    const queued = listTerritoryProductionOrders(sandbox, territoryId)
        .filter((o) => o.factionId === factionId)
        .length;
    return { live, queued, total: live + queued };
}

function resolveSettlementForTerritory(sandbox, territoryId) {
    const sid = sandbox?.settlements?.byTerritoryId?.[territoryId];
    return sid ? (sandbox.settlements?.byId?.[sid] || null) : null;
}

function resolveSpawnTile(state, territory, factionId, requestedTileId, profile) {
    if (!hasTacticalTileMap(state) || !territory?.id) return null;
    const tilesById = state.campaignMap.tilesById || {};
    const ownerMap = state.tacticalTiles.ownerByTileId || {};
    const isNaval = profile?.domain === 'naval' || profile?.id === FORMATION_BRANCHES.NAVAL_FLEET;

    if (requestedTileId && tilesById[requestedTileId]) {
        const reqTile = tilesById[requestedTileId];
        if (reqTile.stateId === territory.id && ownerMap[requestedTileId] === factionId && (!isNaval || reqTile.isCoast)) {
            return reqTile;
        }
    }
    const reg = state.campaignMap.regionsById?.[territory.id];
    const ownedTileIds = (reg?.tileIds || []).filter((tid) => tilesById[tid] && ownerMap[tid] === factionId);
    if (isNaval) {
        const coastTile = ownedTileIds.map((tid) => tilesById[tid]).find((t) => t.isCoast);
        return coastTile ?? null;
    }
    if (reg?.hubTileId && ownerMap[reg.hubTileId] === factionId && tilesById[reg.hubTileId]) {
        return tilesById[reg.hubTileId];
    }
    return ownedTileIds[0] ? tilesById[ownedTileIds[0]] : null;
}

/**
 * 计算在指定领土生产某一兵种的实时报价（金钱、兵员、工业物资、燃油弹药、工期与加速倍率）。
 */
export function getFormationProductionQuote(state, factionId, territoryId, branchOrEntityType, tileId = null) {
    const profile = getFormationProfile(branchOrEntityType, { strict: true });
    const territory = state?.territories?.[territoryId];
    const faction = state?.factions?.[factionId];
    if (!profile || !territory || !faction) {
        return { ok: false, error: '无效的兵种、势力或目标行省。' };
    }
    if (state.pixelSandboxEnabled && !isPixelFormationProfile(profile)) {
        return { ok: false, profile, error: PIXEL_GROUND_FORMATION_ERROR };
    }
    if (territory.owner !== factionId) {
        return { ok: false, error: '只能在己方实控行省内训练生产新军。' };
    }
    const eraIndex = getFactionEraIndex(faction);
    if (!isFormationUnlockedInEra(profile, eraIndex)) {
        const era = getEraDefinition(profile.minEraIndex);
        const zh = state.pixelSandboxEnabled ? getPixelModeledUnitName(profile, 'zh') : profile.zhTitle;
        const en = state.pixelSandboxEnabled ? getPixelModeledUnitName(profile, 'en') : profile.enTitle;
        return { ok: false, profile, error: `${zh}需达到${era.zh}。`, errorEn: `${en} requires the ${era.en}.` };
    }
    if (isPixelFormationProfile(profile)) {
        const authorization = getUnitProductionResearch(faction, profile.id);
        if (!authorization.ok) return { ...authorization, profile };
    }
    const isNaval = profile.domain === 'naval';
    const isAir = profile.domain === 'air';
    const reg = state?.campaignMap?.regionsById?.[territoryId];
    const hasCoastalTile = Boolean(
        territory.isCoast
        || reg?.isCoast
        || (reg?.tileIds || []).some((tid) => state?.campaignMap?.tilesById?.[tid]?.isCoast),
    );
    if (isNaval && !hasCoastalTile) {
        return { ok: false, profile, error: '舰船必须在沿海行省生产。', errorEn: 'Ships require a coastal province.' };
    }
    const factoryKind = state.pixelSandboxEnabled ? getStrategicFactoryKind(profile) : null;
    const factory = factoryKind ? findOperationalFactory(state, factionId, factoryKind, { territoryId }) : null;
    if (factoryKind && !factory) {
        const facility = INDUSTRY_SITE_PROFILES[factoryKind];
        return { ok: false, profile, error: `本省需要完成对应科研并建成${facility.zh}。`,
            errorEn: `This province requires the relevant research and an operational ${facility.en}.` };
    }
    const requiredFacilityId = getServiceFacility(state, profile);
    const requiredFacilityLevel = requiredFacilityId ? getProductionFacilityLevel(state, territory, requiredFacilityId) : null;
    if (requiredFacilityId && !requiredFacilityLevel) {
        const facility = PRODUCTION_FACILITIES[requiredFacilityId];
        return {
            ok: false,
            profile,
            error: `${profile.zhTitle}需要本省一座已完工的${facility.zh}。`,
            errorEn: `${profile.enTitle} requires an operational ${facility.en} in this province.`,
        };
    }
    const spawnTile = resolveSpawnTile(state, territory, factionId, tileId, profile);
    if (isNaval && !state.pixelSandboxEnabled && hasTacticalTileMap(state) && !spawnTile) {
        return { ok: false, profile, error: '本省需要实控的沿海地块以部署舰船。', errorEn: 'Fleet deployment requires an owned coastal tile.' };
    }

    const econMods = resolveEconomyModifiers(state, factionId, territoryId);
    const terrainProf = resolveTerritoryTerrainProductionProfile(state, territory);
    const milFactories = requiredFacilityId === 'militaryFactory' ? requiredFacilityLevel : Math.max(Number(territory.factories) || 0, Number(territory.facilities?.militaryFactory) || 0);
    const airbaseLv = requiredFacilityId === 'airbase' ? requiredFacilityLevel : Math.max(Number(territory.airbases) || 0, Number(territory.facilities?.airbase) || 0);
    const navalBaseLv = requiredFacilityId === 'navalBase' ? requiredFacilityLevel : Math.max(Number(territory.naval_bases) || 0, Number(territory.facilities?.navalBase) || 0);

    const moneyCost = Math.max(80, Math.round((Number(profile.deployCostMoney) || 320) * (econMods.buildCostMult ?? 1.0)));
    const crewRequired = factory ? getStrategicCrewRequirement(profile) : null;
    const manpowerCost = state.pixelSandboxEnabled ? 0
        : Math.max(800, Math.round(Number(profile.manpowerCost) || Math.round((profile.baseStrength || 5000) * 0.78)));
    const materialsCost = Math.max(10, Math.round((Number(profile.materialsCost) || 32) * (econMods.buildCostMult ?? 1.0)));
    const fuelCost = Math.max(0, Math.round(Number(profile.fuelCost) || 0));
    const listedAmmo = Math.max(0, Math.round(Number(profile.ammoCost) || 0));
    const ammoResource = listedAmmo > 0 ? getStrategicProductionAmmunitionResource(profile, eraIndex) : null;
    if (listedAmmo > 0 && !ammoResource && !isStrategicProductionAmmunitionProfile(profile)) {
        return { ok: false, profile, reason: 'unit_production_inventory_unconfigured',
            error: '该装配方案未配置对应的库存类别。', errorEn: 'This production recipe has no matching inventory category.' };
    }
    const ammoCost = ammoResource ? listedAmmo : 0;
    const cargoCost = factory ? getStrategicMaterialCost(profile, eraIndex, { materials: materialsCost, fuel: fuelCost, ammunition: ammoCost }) : null;

    // 军工工厂每级提速 +20%（最高 +100%）、地形重工/都市提速、空/海军基地对口加速 +25%
    const factorySpeedMult = 1 + Math.min(1.0, (factory?.level ?? milFactories) * 0.20);
    const domainFacilityMult = (isAir && airbaseLv > 0)
        ? (1 + Math.min(0.45, airbaseLv * 0.25))
        : ((isNaval && navalBaseLv > 0) ? (1 + Math.min(0.45, navalBaseLv * 0.25)) : 1.0);
    const settlement = resolveSettlementForTerritory(state.totalWarSandbox, territoryId);
    const localFuel = Number(settlement?.storage?.[RESOURCE_TYPES.FUEL]) || 0;
    const localAmmo = ammoResource ? Number(settlement?.storage?.[ammoResource]) || 0 : 0;
    const lacksFuelOrAmmo = (fuelCost > 0 && localFuel < fuelCost) || (ammoCost > 0 && localAmmo < ammoCost);
    const supplyDelayMult = lacksFuelOrAmmo ? 1.25 : 1.0;

    const totalSpeedMult = Number((factorySpeedMult * domainFacilityMult * (terrainProf.trainSpeedMult || 1.0)).toFixed(2));
    const baseDurationMs = Math.max(3500, Number(profile.trainDurationMs) || 7000) * (factory ? 3 : 1);
    const durationMs = Math.max(MIN_TRAIN_DURATION_MS, Math.round((baseDurationMs / totalSpeedMult) * supplyDelayMult));

    const counts = countLiveAndQueuedFormations(state.totalWarSandbox, territoryId, factionId);
    const factionQueueCount = listFactionProductionOrders(state.totalWarSandbox, factionId).length;
    const availableMoney = Math.max(0, (Number(faction.money) || 0) - (Number(faction.reservedMoney) || 0));
    const availableMaterials = factory ? settlement?.storage?.[RESOURCE_TYPES.INDUSTRIAL_MATERIALS] : getAvailableRailMaterials(state, factionId);
    const availablePop = Math.max(0, (Number(territory.population) || 0) - MIN_PROVINCE_RESERVE_POPULATION);

    let error = null;
    if (counts.queued >= MAX_TRAINING_QUEUE_PER_TERRITORY) {
        error = `该省训练营排产已满 (${counts.queued}/${MAX_TRAINING_QUEUE_PER_TERRITORY})。`;
    } else if (factionQueueCount >= MAX_TRAINING_QUEUE_PER_FACTION) {
        error = `全国军事整训总队列已满 (${factionQueueCount}/${MAX_TRAINING_QUEUE_PER_FACTION})。`;
    } else if (counts.total >= MAX_FORMATIONS_PER_FACTION_PER_TERRITORY) {
        error = `该省驻军与在训编制之和已达上限 (${MAX_FORMATIONS_PER_FACTION_PER_TERRITORY})。`;
    } else if (availableMoney < moneyCost) {
        error = `资金不足，编练${profile.zhTitle}需 $${moneyCost}（当前可用 $${Math.floor(availableMoney)}）。`;
    } else if (cargoCost && !canSpendSettlementCargo(getSettlementCargoEndpoint(state, territoryId), cargoCost)) {
        error = '本省工厂仓库的制造材料、油料或弹药不足。';
    } else if (!factory && availableMaterials < materialsCost) {
        error = `工业物资不足，编练${profile.zhTitle}需 ${materialsCost} 物资（当前可用 ${availableMaterials}）。`;
    } else if (availablePop < manpowerCost) {
        error = `该省可征兵员不足（需 ${manpowerCost.toLocaleString()} 人，当前可征 ${availablePop.toLocaleString()} 人）。`;
    }

    return {
        ok: !error,
        error,
        profile,
        territoryId,
        tileId: spawnTile?.id ?? null,
        moneyCost,
        manpowerCost,
        crewRequired,
        materialsCost,
        fuelCost,
        ammoCost,
        ammoResource,
        cargoCost,
        factorySiteId: factory?.id ?? null,
        durationMs,
        totalSpeedMult,
        lacksFuelOrAmmo,
        counts,
    };
}

/**
 * 将新的军队生产/整训订单写入实时排产队列，并立即扣除资金、兵员与工业物资。
 */
export function enqueueArmyProduction(state, factionId, {
    territoryId,
    tileId = null,
    branch = null,
    entityType = null,
    createdBy = 'player',
    nowMs = null,
    goalId = null,
} = {}) {
    state.totalWarSandbox = isTotalWarSandboxStateReady(state.totalWarSandbox)
        ? state.totalWarSandbox
        : normalizeTotalWarSandboxState(state.totalWarSandbox);

    const quote = getFormationProductionQuote(state, factionId, territoryId, branch || entityType, tileId);
    if (!quote.ok) {
        return { ok: false, errors: [quote.error || '无法启动军队生产。'] };
    }

    const simNow = Number.isFinite(Number(nowMs)) ? Number(nowMs) : (Number(state.simulationTimeMs) || 0);
    const faction = state.factions[factionId];
    const territory = state.territories[territoryId];
    if (quote.cargoCost && !spendSettlementCargo(state, getSettlementCargoEndpoint(state, territoryId), quote.cargoCost)) {
        return { ok: false, errors: ['本省工厂库存已变更。'] };
    }

    // 1. 写时复制扣减资金与兵员人口
    state.factions = {
        ...state.factions,
        [factionId]: {
            ...faction,
            money: Math.max(0, Math.round((Number(faction.money) || 0) - quote.moneyCost)),
        },
    };
    const nextPop = quote.manpowerCost > 0
        ? Math.max(MIN_PROVINCE_RESERVE_POPULATION, Math.round((Number(territory.population) || 0) - quote.manpowerCost)) : null;
    if (nextPop !== null) {
        state.territories = {
            ...state.territories,
            [territoryId]: { ...territory, population: nextPop },
        };
    }

    // 2. 扣减工业建材（及本地可用燃油与弹药）
    if (!quote.cargoCost) deductRailMaterials(state, factionId, quote.materialsCost, territoryId, simNow);
    const sandbox = state.totalWarSandbox;
    const settlementId = sandbox.settlements?.byTerritoryId?.[territoryId];
    const rawSettlement = settlementId ? sandbox.settlements?.byId?.[settlementId] : null;
    if (rawSettlement) {
        const nextStorage = normalizeResourceStockpile(rawSettlement.storage);
        if (!quote.cargoCost && quote.fuelCost > 0) {
            nextStorage[RESOURCE_TYPES.FUEL] = Math.max(0, Number(((nextStorage[RESOURCE_TYPES.FUEL] || 0) - Math.min(nextStorage[RESOURCE_TYPES.FUEL] || 0, quote.fuelCost)).toFixed(2)));
        }
        if (!quote.cargoCost && quote.ammoResource) {
            const stock = nextStorage[quote.ammoResource] ?? 0;
            nextStorage[quote.ammoResource] = Math.max(0, Number((stock - quote.ammoCost).toFixed(2)));
        }
        sandbox.settlements = {
            ...sandbox.settlements,
            byId: {
                ...sandbox.settlements.byId,
                [settlementId]: {
                    ...rawSettlement,
                    ...(nextPop !== null ? { population: nextPop } : {}),
                    storage: nextStorage,
                    updatedAtMs: simNow,
                },
            },
        };
    }

    // 3. 写入实时整训队列
    const seq = (Number(sandbox.productionQueueSeq) || 0) + 1;
    sandbox.productionQueueSeq = seq;
    const order = {
        id: `train:${factionId}:${territoryId}:${String(seq).padStart(4, '0')}`,
        factionId,
        territoryId,
        tileId: quote.tileId,
        branch: quote.profile.id,
        entityType: quote.profile.entityType,
        ...(quote.factorySiteId ? { factorySiteId: quote.factorySiteId } : {}),
        zhTitle: state.pixelSandboxEnabled ? getPixelModeledUnitName(quote.profile, 'zh') : quote.profile.zhTitle,
        enTitle: state.pixelSandboxEnabled ? getPixelModeledUnitName(quote.profile, 'en') : quote.profile.enTitle,
        status: 'training',
        startedAtMs: simNow,
        durationMs: quote.durationMs,
        elapsedMs: 0,
        progress: 0,
        speedMult: quote.totalSpeedMult,
        lacksFuelOrAmmo: quote.lacksFuelOrAmmo,
        costs: {
            money: quote.moneyCost,
            manpower: quote.manpowerCost,
            materials: quote.materialsCost,
            fuel: quote.fuelCost,
            ammo: quote.ammoCost,
            ...(quote.cargoCost ? { cargo: quote.cargoCost } : {}),
        },
        createdBy,
        ...(goalId ? { goalId } : {}),
    };
    const prevQueue = Array.isArray(sandbox.productionQueue) ? sandbox.productionQueue : [];
    sandbox.productionQueue = [...prevQueue, order];

    queueWorldEvent(state, {
        category: 'operation',
        severity: 'info',
        factionIds: [factionId],
        territoryIds: [territoryId],
        tileId: order.tileId,
        watchPriority: 46,
        cameraHint: buildCameraHint(state, [territoryId]),
        dedupeKey: `army_train_started:${order.id}`,
        title: quote.factorySiteId ? `开始制造${order.zhTitle}` : `兵团整训开工：${order.zhTitle}`,
        summary: `${faction.name || factionId} 在 ${territory.name || territoryId} 下达${order.zhTitle}订单，预计 ${(quote.durationMs / 1000).toFixed(1)} 秒完成。`,
        occurredAtMs: simNow,
    });

    return { ok: true, order, quote };
}

/**
 * 取消正在整训的军队订单，返还 75% 资金与兵员人口。
 */
export function cancelArmyProduction(state, factionId, orderId) {
    const sandbox = state?.totalWarSandbox;
    const queue = Array.isArray(sandbox?.productionQueue) ? sandbox.productionQueue : [];
    const target = queue.find((o) => o && o.id === orderId && o.factionId === factionId);
    if (!target) {
        return { ok: false, errors: ['未找到可取消的己方军队生产任务。'] };
    }
    const refundMoney = Math.round((Number(target.costs?.money) || 0) * 0.75);
    const refundPop = state.pixelSandboxEnabled ? 0 : Math.round((Number(target.costs?.manpower) || 0) * 0.75);
    const faction = state.factions?.[factionId];
    if (faction && refundMoney > 0) {
        state.factions = {
            ...state.factions,
            [factionId]: {
                ...faction,
                money: Math.round((Number(faction.money) || 0) + refundMoney),
            },
        };
    }
    const territory = state.territories?.[target.territoryId];
    if (territory && territory.owner === factionId && refundPop > 0) {
        state.territories = {
            ...state.territories,
            [target.territoryId]: {
                ...territory,
                population: Math.round((Number(territory.population) || 0) + refundPop),
            },
        };
    }
    sandbox.productionQueue = queue.filter((o) => o.id !== orderId);
    return { ok: true, cancelledOrderId: orderId, refundMoney, refundPop };
}

function spawnCompletedFormation(state, order, nowMs) {
    const sandbox = state.totalWarSandbox;
    const territory = state.territories?.[order.territoryId];
    const faction = state.factions?.[order.factionId];
    if (!territory || !faction || faction.isDefeated || territory.owner !== order.factionId) {
        return null;
    }

    const profile = getFormationProfile(order.branch || order.entityType);
    const spawnTile = resolveSpawnTile(state, territory, order.factionId, order.tileId, profile);
    const facilitySite = getProductionFacilitySite(state, territory, getServiceFacility(state, profile), profile)
        ?? state.worldSites?.byId?.[order.factorySiteId];
    const spawnX = profile.domain === 'naval' ? (facilitySite?.waterX ?? facilitySite?.planeX) : facilitySite?.planeX;
    const spawnY = profile.domain === 'naval' ? (facilitySite?.waterY ?? facilitySite?.planeY) : facilitySite?.planeY;
    const spawnPosition = Number.isFinite(spawnX) && Number.isFinite(spawnY)
        ? { planeX: spawnX, planeY: spawnY, headingX: 1, headingY: 0 }
        : null;
    const byId = sandbox.entities?.byId || {};
    let ord = Object.values(byId).filter((e) => e?.factionId === order.factionId && (isFormationEntity(e) || isPhysicalStrategicUnit(e))).length + 1;
    let entityId = `trained:${order.factionId}:${order.territoryId}:${profile.codePrefix.toLowerCase()}:${String(ord).padStart(3, '0')}`;
    while (byId[entityId]) {
        ord += 1;
        entityId = `trained:${order.factionId}:${order.territoryId}:${profile.codePrefix.toLowerCase()}:${String(ord).padStart(3, '0')}`;
    }

    let entity = createWorldEntity({
        id: entityId,
        type: profile.entityType,
        factionId: order.factionId,
        territoryId: spawnTile?.stateId || territory.id,
        hp: profile.hp,
        maxHp: profile.hp,
        position: {
            longitude: territory.longitude ?? 0,
            latitude: territory.latitude ?? 0,
            localX: 0.5,
            localY: 0.5,
        },
        createdAtMs: nowMs,
        metadata: {
            source: 'army_production',
            isFormation: true,
            formationBranch: profile.id,
            formationName: buildFormationDisplayLabel(ord, profile, 'zh'),
            formationEnName: buildFormationDisplayLabel(ord, profile, 'en'),
            formationCode: `${ord}${profile.codePrefix}`,
            ap: Math.max(2, Math.min(profile.maxAp, profile.maxAp - 1)),
            maxAp: profile.maxAp,
            representedCount: profile.baseStrength,
            role: profile.role,
            stance: FORMATION_STANCES.DEFEND,
            producedAtMs: nowMs,
            ...(profile.gameUseCapacity === 1 ? { gameUsesLeft: 1, gameChargeVersion: 0 } : {}),
        },
    });
    if (state.pixelSandboxEnabled) {
        entity = toPixelModeledUnit(entity);
        if (entity.metadata.physicalUnit && order.factorySiteId && facilitySite) {
            entity.metadata.crewAssemblySiteId = facilitySite.id;
        }
    }
    if (spawnTile) entity.tileId = spawnTile.id;
    const spatial = spawnPosition ?? (spawnTile ? { planeX: spawnTile.planeX, planeY: spawnTile.planeY, headingX: 1, headingY: 0 } : null);
    if (spatial) entity.spatial = spatial;
    if (state.pixelSandboxEnabled && profile.domain === 'air') {
        entity = parkAircraftAtAssignedBay(entity, state.campaignMap, state.worldSites, sandbox);
    }

    // 确保 entities 容器已克隆（写时复制安全）
    sandbox.entities = {
        byId: { ...sandbox.entities.byId, [entity.id]: entity },
        byTerritoryId: { ...sandbox.entities.byTerritoryId },
        byFactionId: { ...sandbox.entities.byFactionId },
    };
    updateWorldEntityInIndexes(sandbox.entities, null, entity);
    if (sandbox.render) {
        markPendingRenderEntityDelta(sandbox.render, entity.id);
    }
    if (!Object.isFrozen(state.territories?.[entity.territoryId])) {
        syncTerritoryArmyFromLiveFormations(state, entity.territoryId);
    }

    queueWorldEvent(state, {
        category: 'operation',
        severity: 'notice',
        factionIds: [order.factionId],
        territoryIds: [entity.territoryId],
        tileId: spawnTile?.id ?? null,
        watchPriority: 64,
        cameraHint: buildCameraHint(state, [entity.territoryId]),
        dedupeKey: `army_train_done:${entity.id}`,
        title: state.pixelSandboxEnabled ? `${entity.metadata.formationName}制造完成` : `新军成军：${entity.metadata.formationName}`,
        summary: entity.metadata.crewAssemblySiteId
            ? `${faction.name || order.factionId} 的${entity.metadata.formationName}已在 ${territory.name || territory.id} 完成制造，等待乘员到位。`
            : `${faction.name || order.factionId} 的${entity.metadata.formationName}已在 ${territory.name || territory.id} 投入战备。`,
        occurredAtMs: nowMs,
    });
    return entity;
}

function maybeAutoTrainAiArmies(state, nowMs) {
    if (!state?.campaignMap || !state?.totalWarSandbox?.entities?.byId) return;
    const sandbox = state.totalWarSandbox;
    const lastCheck = Number(sandbox.lastAiArmyTrainAtMs) || 0;
    if (nowMs - lastCheck < AI_AUTO_TRAIN_INTERVAL_MS) return;
    sandbox.lastAiArmyTrainAtMs = nowMs;

    const factions = state.factions || {};
    const territories = state.territories || {};
    const entitiesById = sandbox.entities.byId;

    Object.values(factions).forEach((faction) => {
        if (!faction?.id || faction.isDefeated || faction.isHuman) return;
        const owned = Object.values(territories).filter((t) => t && t.owner === faction.id);
        if (owned.length === 0) return;

        const activeQueue = listFactionProductionOrders(sandbox, faction.id);
        if (activeQueue.length >= 2) return;

        const liveFormations = Object.values(entitiesById).filter(
            (e) => e?.factionId === faction.id && (isFormationEntity(e) || isPhysicalStrategicUnit(e)),
        );
        const desiredCap = Math.min(18, Math.max(4, owned.length * 3 + 1));
        if (liveFormations.length + activeQueue.length >= desiredCap) return;

        const availMoney = Math.max(0, (Number(faction.money) || 0) - (Number(faction.reservedMoney) || 0));
        if (availMoney < 520) return;

        // 选择军工或人口最优行省排产
        const rankedProvinces = [...owned].sort((a, b) => (
            ((Number(b.factories) || 0) * 100 + (b.is_capital ? 80 : 0) + (Number(b.population) || 0) * 0.0001)
            - ((Number(a.factories) || 0) * 100 + (a.is_capital ? 80 : 0) + (Number(a.population) || 0) * 0.0001)
        ));
        const home = rankedProvinces[0];
        if (!home) return;

        const armorCount = liveFormations.filter((e) => e.metadata?.formationBranch === FORMATION_BRANCHES.ARMORED_DIVISION).length;
        const artyCount = liveFormations.filter((e) => e.metadata?.formationBranch === FORMATION_BRANCHES.ARTILLERY_BRIGADE).length;
        const airCount = liveFormations.filter((e) => isAirFormation(e)).length;
        const navalCount = liveFormations.filter((e) => isNavalFormation(e)).length;

        const eraIndex = getFactionEraIndex(faction);
        let chosenBranch = state.pixelSandboxEnabled ? null : FORMATION_BRANCHES.INFANTRY_DIVISION;
        let productionTerritoryId = home.id;
        if (!state.pixelSandboxEnabled && availMoney >= 780 && armorCount < Math.max(1, Math.floor(liveFormations.length / 3))) {
            chosenBranch = FORMATION_BRANCHES.ARMORED_DIVISION;
        } else if (!state.pixelSandboxEnabled && availMoney >= 640 && artyCount < Math.max(1, Math.floor(liveFormations.length / 4))) {
            chosenBranch = FORMATION_BRANCHES.ARTILLERY_BRIGADE;
        } else if (eraIndex >= 3 && availMoney >= 720 && airCount < 1
            && hasUnitProductionResearch(faction, FORMATION_BRANCHES.FIGHTER_WING) && getProductionFacilityLevel(state, home, 'airbase') > 0) {
            chosenBranch = FORMATION_BRANCHES.FIGHTER_WING;
        } else if (availMoney >= 860 && navalCount < 2
            && hasUnitProductionResearch(faction, FORMATION_BRANCHES.DESTROYER)
            && isFormationUnlockedInEra(getFormationProfile(FORMATION_BRANCHES.DESTROYER), eraIndex)) {
            const port = rankedProvinces.find((province) => province.isCoast && getProductionFacilityLevel(state, province, 'navalBase') > 0);
            if (port) {
                chosenBranch = FORMATION_BRANCHES.DESTROYER;
                productionTerritoryId = port.id;
            }
        }

        if (!chosenBranch) return;
        enqueueArmyProduction(state, faction.id, {
            territoryId: productionTerritoryId,
            branch: chosenBranch,
            createdBy: 'ai',
            nowMs,
        });
    });
}

/**
 * 每 tick 推进全部在训军队生产队列，并在条件满足时驱动 AI 自主排产扩军。
 */
export function advanceArmyProductionQueues(state, deltaMs, nowMs = 0, onGoalResult = null) {
    const sandbox = state?.totalWarSandbox;
    if (!sandbox || !Number.isFinite(deltaMs) || deltaMs <= 0) {
        return { completed: [], cancelled: 0 };
    }
    const rawQueue = Array.isArray(sandbox.productionQueue) ? sandbox.productionQueue : [];
    const surviving = [];
    const completed = [];
    let cancelled = 0;
    const busyFactories = new Set();

    for (let i = 0; i < rawQueue.length; i += 1) {
        const order = { ...rawQueue[i] };
        const territory = state.territories?.[order.territoryId];
        const faction = state.factions?.[order.factionId];
        if (!territory || !faction || faction.isDefeated || territory.owner !== order.factionId) {
            if (order.goalId) onGoalResult?.(order.goalId, false);
            cancelled += 1;
            continue;
        }
        const profile = getFormationProfile(order.branch || order.entityType);
        if (!isFormationUnlockedInEra(profile, getFactionEraIndex(faction))) {
            // Old paid orders keep their materials and progress until the era unlocks.
            surviving.push({ ...order, status: 'paused' });
            continue;
        }
        const requiredFacility = order.factorySiteId ? getServiceFacility(state, profile) : profile.productionFacility;
        if (requiredFacility && !getProductionFacilityLevel(state, territory, requiredFacility)) {
            surviving.push({ ...order, status: 'paused' });
            continue;
        }
        if (order.factorySiteId) {
            const factory = findOperationalFactory(state, order.factionId, getStrategicFactoryKind(profile), {
                siteId: order.factorySiteId, territoryId: territory.id, allowDraining: true,
            });
            if (!factory || busyFactories.has(factory.id)) {
                surviving.push({ ...order, status: factory ? 'queued' : 'paused' });
                continue;
            }
            busyFactories.add(factory.id);
        }
        order.status = 'training';
        const durationMs = Math.max(MIN_TRAIN_DURATION_MS, Number(order.durationMs) || 6000);
        const nextElapsed = (Number(order.elapsedMs) || 0) + deltaMs;
        const progress = Math.min(1, nextElapsed / durationMs);
        order.elapsedMs = Math.round(nextElapsed);
        order.progress = Number(progress.toFixed(4));
        if (progress >= 1) {
            const spawned = spawnCompletedFormation(state, order, nowMs);
            if (order.goalId) onGoalResult?.(order.goalId, Boolean(spawned));
            if (spawned) completed.push(spawned);
        } else {
            surviving.push(order);
        }
    }

    if (rawQueue.length > 0 || completed.length > 0 || cancelled > 0) {
        sandbox.productionQueue = surviving;
    }

    maybeAutoTrainAiArmies(state, nowMs);
    return { completed, cancelled };
}
