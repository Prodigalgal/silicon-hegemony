/**
 * @file economyResourceSystem.js
 * @description First modern economy tick: resource production, consumption, stockpiles, and shortage events.
 */

import { settlementAmmunitionDemand } from './settlementAmmunitionDemand.js';
import { indexAdmissionHold } from './battlefield/simulation/medicalAdmissionCommitments.js';
import { dispatchCivilianGridPower } from './civilianPowerGrid.js';
import { civilianInputOrder, describeCivilianProvision, nextFullMillCycles } from './civilianProvisionPolicy.js';
import { isComputeEraActive } from './eras/eraIndex.js';
import { civilianFoodMedicineCrisisBuffer } from './civilianTechnologyEffects.js';
import {
    AMMUNITION_RESOURCE_TYPES,
    RESOURCE_PROFILES,
    RESOURCE_TYPES,
    RESOURCE_TYPE_VALUES,
    resolveSettlementStorageCap,
    resolveUnreservedStorageCap,
    normalizeResourceStockpile,
} from './economyResourceCatalog.js';
import {
    calculateSettlementProductionLineSummary,
    computeEffectivePopulationUnits,
    summarizeProductionLineState,
} from './productionLineSystem.js';
import { isWinterAffectedTerritory } from './mapUtils.js';
import { resolveGlobalCrisisModifiers } from './crisisCatalog.js';
import { indexOperationalProductionSites } from './industrialProducers.js';
import { FOOD_PER_PERSON, synchronizeLivingPopulation } from './sandboxRations.js';
import { constructionCommitments } from './battlefield/logistics/constructionCommitments.js';
import { indexProductionObjectives, observeProductionObjectives, PRODUCTION_WINDOW_CYCLES } from './battlefield/autonomy/productionObjectives.js';
import { usesStrategicCommand } from './battlefield/autonomy/strategicCommandPolicy.js';

const ECONOMY_EVENT_LIMIT = 64;
const SHORTAGE_EVENT_COOLDOWN_MS = 60000;
const SUMMARY_NUMBER_DIGITS = 2;
const AIR_DEFENSE_ENTITY_TYPE = 'air_defense_site';
const STRATEGIC_INTERCEPTOR_DEFAULT_AMMO = 4;

const STOCKPILE_DECAY_RATES = Object.freeze({
    [RESOURCE_TYPES.FOOD]: 0.025,
    [RESOURCE_TYPES.GRAIN]: 0.015,
    [RESOURCE_TYPES.POWER]: 0.045,
    [RESOURCE_TYPES.FUEL]: 0.015,
    [RESOURCE_TYPES.INDUSTRIAL_MATERIALS]: 0.012,
    [RESOURCE_TYPES.MEDICINE]: 0.022,
    [RESOURCE_TYPES.CHIPS]: 0.015,
    [RESOURCE_TYPES.COMPUTE]: 0.038,
});

export { resolveSettlementStorageCap };

// Round the quantity remaining at each boundary. Rounding the two losses
// independently can report a hundredth more or less than actually left storage.
export function settleStoredResource(resource, remainder, cap) {
    const raw = Math.max(0, remainder);
    const loss = Math.max(0, raw - cap * 0.70) * (STOCKPILE_DECAY_RATES[resource] ?? 0.015);
    const usable = roundNumber(raw - loss);
    const after = Math.min(cap, usable);
    return { after, decay: roundNumber(roundNumber(raw) - usable), overflow: roundNumber(usable - after) };
}
// 与 strategicWeaponCatalog.STRATEGIC_LAUNCHER_ENTITY_TYPES 保持一致。
// 这里用字面量而非导入，避免 economyResourceSystem -> strategicCoverage -> strategicWeaponCatalog
// -> totalWarSandboxSchema -> economyResourceSystem 的循环导入。
const STRATEGIC_LAUNCHER_ENTITY_TYPE_VALUES = ['mobile_missile_launcher', 'missile_silo'];
const STRATEGIC_LAUNCHER_DEFAULT_MISSILE_STOCKPILE = 3;
export const DEFAULT_SETTLEMENT_TRANSFER_AMOUNT = 8;

export function createEmptyEconomyRoot() {
    return {
        bySettlementId: {},
        byFactionId: {},
        recent: [],
        lastTickAtMs: null,
    };
}

export function normalizeEconomyRoot(input = {}) {
    const source = input && typeof input === 'object' ? input : {};
    return {
        bySettlementId: normalizeEconomyRecordMap(source.bySettlementId),
        byFactionId: normalizeEconomyRecordMap(source.byFactionId),
        recent: Array.isArray(source.recent)
            ? source.recent.filter((item) => item && typeof item === 'object').map((item) => ({ ...item }))
            : [],
        lastTickAtMs: Number.isFinite(source.lastTickAtMs) ? Math.max(0, source.lastTickAtMs) : null,
    };
}

export function isEconomyRootReady(input) {
    return Boolean(input && typeof input === 'object' && !Array.isArray(input)
        && input.bySettlementId && typeof input.bySettlementId === 'object' && !Array.isArray(input.bySettlementId)
        && input.byFactionId && typeof input.byFactionId === 'object' && !Array.isArray(input.byFactionId)
        && Array.isArray(input.recent));
}

export function cloneEconomyRoot(input = {}) {
    const economy = isEconomyRootReady(input) ? input : createEmptyEconomyRoot();
    return {
        ...economy,
        bySettlementId: cloneRecord(economy.bySettlementId),
        byFactionId: cloneRecord(economy.byFactionId),
        recent: Array.isArray(economy.recent) ? economy.recent.map((event) => ({ ...event })) : [],
    };
}

export function advanceEconomySimulation(state, options = {}) {
    const sandbox = state?.totalWarSandbox;
    if (!sandbox) {
        return { events: [] };
    }

    sandbox.economy = isEconomyRootReady(sandbox.economy)
        ? sandbox.economy
        : createEmptyEconomyRoot();

    const nowMs = Number.isFinite(options.nowMs) ? options.nowMs : state.simulationTimeMs ?? 0;
    const eventsBefore = sandbox.economy.recent.length;
    const summaries = [];
    const strategic = usesStrategicCommand(state);
    const productionObjectives = strategic ? indexProductionObjectives(state, options.battlefield) : null;
    const productionSites = state.pixelSandboxEnabled ? indexOperationalProductionSites(state) : null;
    const peopleByTown = synchronizeLivingPopulation(state, options.battlefield);
    const admissionHolds = state.pixelSandboxEnabled ? indexAdmissionHold(options.battlefield, state) : null;
    const gridDispatch=dispatchCivilianGridPower(state,nowMs);
    const commitments = state.pixelSandboxEnabled
        ? constructionCommitments(state, options.battlefield, Object.values(state.worldSites?.byId ?? {})) : null;

    Object.values(sandbox.settlements?.byId ?? {}).forEach((settlement) => {
        if (!settlement?.id) {
            return;
        }

        const territory = state.territories?.[settlement.territoryId] ?? {};
        // 领地易手（含被叛乱、外交割让或非标准夺占）后，防御性同步 settlement 归属，防止旧领主继续获取失地资源
        if (territory?.id && !Object.isFrozen(settlement) && settlement.factionId !== (territory.owner ?? null)) {
            settlement.factionId = territory.owner ?? null;
        }
        if (!settlement.factionId) {
            return;
        }
        const livingPopulation = peopleByTown.get(settlement.id);
        const previousSummary = sandbox.economy.bySettlementId?.[settlement.id] ?? null;
        // 同一 settlement 的实体列表被需求计算与防空补给各用一次，这里解析一次并复用。
        const territoryEntities = resolveTerritoryEntities(sandbox, settlement.territoryId);
        const materialCommitment = commitments?.get(settlement.territoryId);
        const careHold = admissionHolds?.get(settlement.territoryId);
        const held = careHold ? addResourceVectors(materialCommitment ?? {}, careHold) : materialCommitment;
        const summary = calculateSettlementEconomySummary(state, settlement, territory, previousSummary, territoryEntities,
            productionSites?.get(settlement.territoryId) ?? {}, livingPopulation,
            held, productionObjectives?.get(settlement.territoryId));
        const interceptorResupply = resupplyStrategicInterceptorsForSettlement(state, settlement, summary, nowMs, territoryEntities);

        applySettlementResourceDeltas(settlement, summary);
        // Harvest receipts describe deliveries already included in stockpileBefore.
        // Consume the receipt once for reporting, never add it to production again.
        if (settlement.harvestReceipts) delete settlement.harvestReceipts;
        if (interceptorResupply.resuppliedEntityIds.length > 0) {
            settlement.interceptorResupplySummary = interceptorResupply;
        } else {
            delete settlement.interceptorResupplySummary;
        }
        sandbox.economy.bySettlementId[settlement.id] = {
            ...summary,
            ...(livingPopulation !== undefined ? { livingPopulation } : {}),
            ...(gridDispatch.has(settlement.id)?{civilianGrid:gridDispatch.get(settlement.id)}:{}),
            interceptorResupply,
            updatedAtMs: nowMs,
            ...(strategic ? { producedHistory: [
                ...(previousSummary?.producedHistory ?? []).slice(-(PRODUCTION_WINDOW_CYCLES - 1)),
                summarizeRealizedProduction(summary),
            ] } : {}),
        };
        summaries.push(sandbox.economy.bySettlementId[settlement.id]);
        queueInterceptorResupplyEvent(sandbox, settlement, interceptorResupply, nowMs, summary);
        queueProductionFocusAppliedEvent(sandbox, settlement, summary, previousSummary, nowMs);
        queueShortageEvents(sandbox, settlement, summary, previousSummary, nowMs);
    });

    sandbox.economy.byFactionId = buildFactionEconomySummaries(summaries);
    sandbox.economy.lastTickAtMs = nowMs;
    if (strategic) observeProductionObjectives(options.battlefield, state, summaries, nowMs);
    trimEconomyEvents(sandbox.economy);

    const nextLength = sandbox.economy.recent.length;
    const newEventCount = Math.max(0, nextLength - eventsBefore);
    return {
        events: sandbox.economy.recent.slice(0, newEventCount),
    };
}

export function summarizeEconomyState(totalWarSandboxState) {
    const economy = isEconomyRootReady(totalWarSandboxState?.economy)
        ? totalWarSandboxState.economy
        : createEmptyEconomyRoot();
    const settlementSummaries = Object.values(economy.bySettlementId || {});
    const shortageCountsByResource = {};
    let settlementShortageCount = 0;

    settlementSummaries.forEach((summary) => {
        const shortages = summary.shortages || {};
        const shortageResourceTypes = Object.keys(shortages).filter((resourceType) => (shortages[resourceType]?.severity ?? 0) > 0);
        if (shortageResourceTypes.length > 0) {
            settlementShortageCount += 1;
        }
        shortageResourceTypes.forEach((resourceType) => {
            shortageCountsByResource[resourceType] = (shortageCountsByResource[resourceType] ?? 0) + 1;
        });
    });
    const productionLines = summarizeProductionLineState(totalWarSandboxState);

    return {
        settlementCount: settlementSummaries.length,
        settlementShortageCount,
        shortageCountsByResource,
        productionLineCount: productionLines.activeLineCount,
        productionLineSlots: productionLines.totalSlots,
        productionLineBottleneckCount: productionLines.bottleneckCount,
        productionLineBottlenecksByResource: productionLines.bottlenecksByResource,
        factionCount: Object.keys(economy.byFactionId || {}).length,
        latestEvents: (economy.recent || []).slice(0, 6),
        lastTickAtMs: economy.lastTickAtMs ?? null,
    };
}

export function transferSettlementResources(state, options = {}) {
    const sandbox = state?.totalWarSandbox;
    if (!sandbox?.settlements) {
        return createSettlementTransferResult({ errors: ['totalWarSandbox.settlements is not available'] });
    }

    const resourceType = normalizeTransferResourceType(options.resourceType);
    const requestedAmount = normalizeTransferAmount(options.amount);
    const sourceSettlement = resolveSettlementForTransfer(sandbox, {
        settlementId: options.sourceSettlementId,
        territoryId: options.sourceTerritoryId,
    });
    const targetSettlement = resolveSettlementForTransfer(sandbox, {
        settlementId: options.targetSettlementId,
        territoryId: options.targetTerritoryId,
    });
    const errors = [];

    if (!resourceType) errors.push('unknown freight resource type');
    if (!sourceSettlement) {
        errors.push('source settlement is not available');
    }
    if (!targetSettlement) {
        errors.push('target settlement is not available');
    }
    if (sourceSettlement?.id && targetSettlement?.id && sourceSettlement.id === targetSettlement.id) {
        errors.push('source and target settlements are identical');
    }
    if (errors.length > 0) {
        return createSettlementTransferResult({
            errors,
            requestedAmount,
            resourceType,
            sourceSettlement,
            targetSettlement,
        });
    }

    sourceSettlement.storage = normalizeResourceStockpile(sourceSettlement.storage);
    targetSettlement.storage = normalizeResourceStockpile(targetSettlement.storage);

    const sourceBefore = normalizeResourceStockpile(sourceSettlement.storage);
    const targetBefore = normalizeResourceStockpile(targetSettlement.storage);
    const availableAmount = Math.floor(Number(sourceBefore[resourceType]) || 0);
    const targetTerritory = state?.territories?.[targetSettlement.territoryId] ?? {};
    const storageCap = resolveUnreservedStorageCap(resourceType, targetSettlement, targetTerritory);
    const targetCapacityRemaining = Math.max(0, storageCap - (Number(targetBefore[resourceType]) || 0));
    const transferredAmount = roundNumber(Math.min(requestedAmount, availableAmount, targetCapacityRemaining));

    if (transferredAmount <= 0) {
        return createSettlementTransferResult({
            errors: ['no transferable resource amount is available'],
            requestedAmount,
            resourceType,
            sourceSettlement,
            targetSettlement,
            sourceStockpileBefore: sourceBefore,
            sourceStockpileAfter: sourceBefore,
            targetStockpileBefore: targetBefore,
            targetStockpileAfter: targetBefore,
            transferredAmount: 0,
        });
    }

    sourceSettlement.storage[resourceType] = roundNumber(Math.max(0, sourceBefore[resourceType] - transferredAmount));
    targetSettlement.storage[resourceType] = roundNumber(Math.min(storageCap, targetBefore[resourceType] + transferredAmount));

    const nowMs = Number.isFinite(options.nowMs) ? Math.max(0, options.nowMs) : null;
    if (nowMs != null) {
        sourceSettlement.updatedAtMs = nowMs;
        targetSettlement.updatedAtMs = nowMs;
    }

    return createSettlementTransferResult({
        ok: true,
        requestedAmount,
        resourceType,
        sourceSettlement,
        targetSettlement,
        sourceStockpileBefore: sourceBefore,
        sourceStockpileAfter: sourceSettlement.storage,
        targetStockpileBefore: targetBefore,
        targetStockpileAfter: targetSettlement.storage,
        transferredAmount,
    });
}

/**
 * 解析某地块的实体列表。economic tick 会在同一 settlement 上多次需要该列表，
 * 因此允许调用方传入已解析结果以避免重复的 map/filter 分配。
 */
function resolveTerritoryEntities(sandbox, territoryId, resolved = null) {
    if (resolved) {
        return resolved;
    }

    const entityIds = sandbox?.entities?.byTerritoryId?.[territoryId] ?? [];
    const entities = [];
    for (let index = 0; index < entityIds.length; index += 1) {
        const entity = sandbox.entities?.byId?.[entityIds[index]];
        if (entity) {
            entities.push(entity);
        }
    }
    return entities;
}

function summarizeRealizedProduction(summary) {
    return {
        ...summary.production,
        [RESOURCE_TYPES.GRAIN]: summary.harvestReceipts?.grain ?? 0,
        [RESOURCE_TYPES.FOOD]: roundNumber((summary.production.food ?? 0) + (summary.harvestReceipts?.food ?? 0)),
    };
}

function calculateSettlementEconomySummary(state, settlement, territory, previousSummary, territoryEntities, siteLevels, livingPopulation, committed, productionObjectives) {
    const stockpileBefore = normalizeResourceStockpile(settlement.storage);
    const directDemand = calculateDemand(state, settlement, territory, territoryEntities, livingPopulation, siteLevels);
    const inputOrder = civilianInputOrder(state, stockpileBefore, directDemand);
    const productionLines = calculateSettlementProductionLineSummary(state, settlement, territory, stockpileBefore,
        siteLevels, committed, directDemand[RESOURCE_TYPES.INDUSTRIAL_MATERIALS], productionObjectives, inputOrder);
    const production = productionLines.production;
    const demand = addResourceVectors(directDemand, productionLines.demand);
    const stockpileAfter = {};
    const storageLosses = {};
    const consumed = {};
    const deltas = {};
    const shortages = {};

    RESOURCE_TYPE_VALUES.forEach((resourceType) => {
        const industrialUse = productionLines.inputConsumed[resourceType];
        const available = Math.max(0, stockpileBefore[resourceType] + production[resourceType] - industrialUse);
        const demandValue = demand[resourceType];
        const held = committed?.[resourceType] ?? 0;
        const directUse = Math.min(Math.max(0, available - held), directDemand[resourceType]);
        consumed[resourceType] = roundNumber(industrialUse + directUse);
        // A mill stopped by missing grain did not run out of electricity too.
        const supplied = state.pixelSandboxEnabled ? Math.max(0, roundNumber(stockpileBefore[resourceType] + production[resourceType] - held))
            : consumed[resourceType];
        const shortageAmount = Math.max(0, demandValue - supplied);
        const severity = demandValue > 0 ? shortageAmount / demandValue : 0;
        const cap = resolveUnreservedStorageCap(resourceType, settlement, territory);
        const { after, decay, overflow } = settleStoredResource(resourceType, available - directUse, cap);
        if (decay || overflow) storageLosses[resourceType] = { decay, overflow };
        stockpileAfter[resourceType] = after;
        deltas[resourceType] = roundNumber(stockpileAfter[resourceType] - stockpileBefore[resourceType]);

        if (severity > 0) {
            shortages[resourceType] = {
                amount: roundNumber(shortageAmount),
                severity: roundNumber(severity),
                lastEventAtMs: previousSummary?.shortages?.[resourceType]?.lastEventAtMs ?? null,
            };
        }
    });

    const provision = state.pixelSandboxEnabled ? describeCivilianProvision(stockpileAfter, directDemand, consumed,
        inputOrder.filter(type => productionLines.lines.some(line => line.type === type && line.slots > 0))) : null;
    if (provision) {
        const previous = previousSummary?.factionId === settlement.factionId ? previousSummary.civilianProvision?.food?.fullMillCycles : 0;
        provision.food.fullMillCycles = nextFullMillCycles(previous, provision.food,
            productionLines.lines.find(line => line.type === 'food_processing'), stockpileAfter);
    }
    return {
        settlementId: settlement.id,
        territoryId: settlement.territoryId,
        factionId: settlement.factionId,
        stockpileBefore,
        stockpileAfter,
        storageLosses,
        harvestReceipts: settlement.harvestReceipts?.factionId === settlement.factionId
            ? { grain: settlement.harvestReceipts.grain ?? 0, food: settlement.harvestReceipts.food ?? 0 } : null,
        production,
        demand,
        consumed,
        deltas,
        shortages,
        productionLines,
        ...(provision ? { civilianProvision: provision } : {}),
    };
}

function resolveSettlementForTransfer(sandbox, options = {}) {
    if (options.settlementId && sandbox.settlements?.byId?.[options.settlementId]) {
        return sandbox.settlements.byId[options.settlementId];
    }

    const settlementId = options.territoryId
        ? sandbox.settlements?.byTerritoryId?.[options.territoryId]
        : null;
    return settlementId ? sandbox.settlements?.byId?.[settlementId] : null;
}

function normalizeTransferResourceType(resourceType) {
    const normalized = String(resourceType || '').trim().toLowerCase();
    // Direct economic transfers also cover power/compute; physical freight selectors use FREIGHT_RESOURCE_TYPES.
    return RESOURCE_TYPE_VALUES.includes(normalized) ? normalized : null;
}

function normalizeTransferAmount(amount) {
    const numericAmount = Number(amount);
    return Number.isFinite(numericAmount) && numericAmount > 0
        ? Math.max(1, Math.floor(numericAmount))
        : DEFAULT_SETTLEMENT_TRANSFER_AMOUNT;
}

function createSettlementTransferResult(input = {}) {
    const sourceSettlement = input.sourceSettlement ?? null;
    const targetSettlement = input.targetSettlement ?? null;
    return {
        ok: Boolean(input.ok),
        errors: input.errors || [],
        resourceType: input.resourceType ?? null,
        requestedAmount: input.requestedAmount ?? DEFAULT_SETTLEMENT_TRANSFER_AMOUNT,
        transferredAmount: roundNumber(input.transferredAmount ?? 0),
        sourceSettlementId: sourceSettlement?.id ?? null,
        sourceTerritoryId: sourceSettlement?.territoryId ?? null,
        targetSettlementId: targetSettlement?.id ?? null,
        targetTerritoryId: targetSettlement?.territoryId ?? null,
        sourceStockpileBefore: input.sourceStockpileBefore ? normalizeResourceStockpile(input.sourceStockpileBefore) : null,
        sourceStockpileAfter: input.sourceStockpileAfter ? normalizeResourceStockpile(input.sourceStockpileAfter) : null,
        targetStockpileBefore: input.targetStockpileBefore ? normalizeResourceStockpile(input.targetStockpileBefore) : null,
        targetStockpileAfter: input.targetStockpileAfter ? normalizeResourceStockpile(input.targetStockpileAfter) : null,
    };
}

function calculateDemand(state, settlement, territory, territoryEntities, livingPopulation, siteLevels) {
    const sandbox = state.totalWarSandbox ?? {};
    const territoryId = settlement.territoryId;
    const entities = resolveTerritoryEntities(sandbox, territoryId, territoryEntities);
    const missionIds = sandbox.missions?.byTerritoryId?.[territoryId] ?? [];
    const activeMissions = missionIds
        .map((missionId) => sandbox.missions?.byId?.[missionId])
        .filter((mission) => mission && !['completed', 'failed', 'cancelled'].includes(mission.status));
    const activeMissionCount = activeMissions.length;
    const population = Math.max(0, Number(settlement.population ?? territory.population) || 0);
    const popUnits = computeEffectivePopulationUnits(population);
    const industry = settlement.industry ?? {};
    const serverNodeLevel = state.pixelSandboxEnabled ? Math.min(6, siteLevels.server_node ?? 0)
        : Number(territory.server_node_level ?? territory.serverNodeLevel ?? 0) || 0;
    const counts = countEntities(entities, state.pixelSandboxEnabled);
    const modifiers = readFactionTechnologyModifiers(state, settlement.factionId);
    const isContested = Boolean(sandbox?.occupation?.byTerritoryId?.[territoryId]?.contested);
    const combatSurge = isContested ? 1.45 : 1.0;

    const entityRations = counts.hasFormations
        ? counts.totalArmyDivEquiv * 0.95 + counts.nonFormationUnits * 0.16
        : counts.units * 0.16;
    const foodDemand = livingPopulation === undefined
        ? popUnits * 2.5 + entityRations : livingPopulation * FOOD_PER_PERSON;
    const fuelDemand = counts.hasFormations
        ? (counts.mechanizedDivEquiv * 0.85 + counts.infantryDivEquiv * 0.12 + counts.nonFormationVehicles * 0.48 + activeMissionCount * 0.45 + (industry.military ?? 0) * 0.22) * combatSurge
        : (counts.vehicles * 0.48 + activeMissionCount * 0.45 + (industry.military ?? 0) * 0.22) * combatSurge;
    const ammunition = settlementAmmunitionDemand(state, settlement, entities, activeMissions, combatSurge);
    const medicineDemand = counts.hasFormations
        ? (popUnits * 0.56 + counts.damagedDivEquiv * 0.70 + counts.nonFormationDamaged * 0.25) * (isContested ? 1.25 : 1.0)
        : (popUnits * 0.56 + counts.damaged * 0.25) * (isContested ? 1.25 : 1.0);

    const propagandaTowers = Math.max(
        Number(territory.propaganda_towers) || 0,
        Number(territory.facilities?.propagandaTower) || 0,
    );
    const seasonIndex = Number(state.turn?.season ?? 0);
    const winterAffected = isWinterAffectedTerritory(territory, seasonIndex);
    const crisisMods = resolveGlobalCrisisModifiers(state);
    const demandMults = crisisMods.demandMults || {};
    const foodCrisisMult = demandMults.food ?? 1;
    const civicCrisisBuffer = civilianFoodMedicineCrisisBuffer(state,settlement.factionId,territoryId);
    const winterFoodMult = (winterAffected ? 1.12 : 1.0)
        * (foodCrisisMult - Math.max(0,foodCrisisMult-1)*civicCrisisBuffer);
    const winterPowerMult = (winterAffected ? 1.18 : 1.0) * (demandMults.power ?? 1.0);
    const crisisFuelMult = demandMults.fuel ?? 1.0;
    const crisisMedMult = demandMults.medicine ?? 1.0;
    const crisisChipsMult = demandMults.chips ?? 1.0;

    const demand = createResourceVector({
        [RESOURCE_TYPES.FOOD]: foodDemand * winterFoodMult,
        [RESOURCE_TYPES.POWER]: ((industry.civilian ?? 0) * 2.4 + (industry.military ?? 0) * 3.2 + (industry.logistics ?? 0) * 1.6 + serverNodeLevel * 3.8 + counts.strategicBuildings * 1.8 + propagandaTowers * 0.8) * winterPowerMult,
        [RESOURCE_TYPES.FUEL]: fuelDemand * crisisFuelMult,
        [RESOURCE_TYPES.INDUSTRIAL_MATERIALS]: counts.buildings * 0.10 + (industry.civilian ?? 0) * 0.32 + (industry.military ?? 0) * 0.42,
        ...ammunition.totals,
        [RESOURCE_TYPES.MEDICINE]: medicineDemand * crisisMedMult,
        [RESOURCE_TYPES.CHIPS]: (counts.drones * 0.25 + counts.launchers * 0.35 + serverNodeLevel * 0.38) * crisisChipsMult,
        [RESOURCE_TYPES.COMPUTE]: isComputeEraActive(state.factions?.[settlement.factionId])
            ? serverNodeLevel * 1.35 + counts.drones * 0.25 + counts.airDefense * 0.35 + activeMissionCount * 0.35 : 0,
    });
    return applyDemandModifiers(demand, modifiers);
}

function applySettlementResourceDeltas(settlement, summary) {
    settlement.storage = normalizeResourceStockpile(summary.stockpileAfter);
    settlement.resourceDeltas = { ...summary.deltas };
    settlement.resourceShortages = { ...summary.shortages };
    // 仅在定居点保留精简产线摘要（完整产线数组已存于 economy.bySettlementId），消除联机增量中双倍重复传输
    const pl = summary.productionLines;
    settlement.productionLineSummary = pl
        ? {
            activeLineCount: pl.activeLineCount ?? 0,
            totalSlots: pl.totalSlots ?? 0,
            bottleneckCount: pl.bottleneckCount ?? 0,
            bottlenecksByResource: clonePlainObject(pl.bottlenecksByResource),
            focus: pl.focus ? { ...pl.focus } : null,
        }
        : {};
}

function resupplyStrategicInterceptorsForSettlement(state, settlement, summary, nowMs, territoryEntities) {
    const sandbox = state.totalWarSandbox ?? {};
    const territoryId = settlement.territoryId;
    const resuppliedEntityIds = [];
    let ammunitionSpent = 0;

    // 单遍收集符合条件的防空阵地，替代原来的 map + 两次 filter + sort 中间数组。
    const airDefenseEntities = resolveTerritoryEntities(
        sandbox,
        territoryId,
        territoryEntities,
    ).filter((entity) => (
        entity
        && entity.type === AIR_DEFENSE_ENTITY_TYPE
        && entity.factionId === settlement.factionId
        && entity.state !== 'dead'
        && entity.state !== 'disabled'
    ));
    airDefenseEntities.sort((left, right) => left.id.localeCompare(right.id));

    airDefenseEntities
        .forEach((entity) => {
            const cooldownUntilMs = Number(entity.metadata?.interceptorCooldownUntilMs);
            if (Number.isFinite(cooldownUntilMs) && cooldownUntilMs > nowMs) {
                return;
            }

            const currentAmmo = getStrategicInterceptorAmmoForEconomy(entity);
            const missingAmmo = Math.max(0, STRATEGIC_INTERCEPTOR_DEFAULT_AMMO - currentAmmo);
            const availableAmmo = Math.floor(Number(summary.stockpileAfter?.[RESOURCE_TYPES.MISSILE_AMMUNITION]) || 0);
            const resupplyAmount = Math.min(missingAmmo, availableAmmo);
            if (resupplyAmount <= 0) {
                return;
            }

            summary.stockpileAfter[RESOURCE_TYPES.MISSILE_AMMUNITION] = roundNumber(
                Math.max(0, summary.stockpileAfter[RESOURCE_TYPES.MISSILE_AMMUNITION] - resupplyAmount),
            );
            summary.consumed[RESOURCE_TYPES.MISSILE_AMMUNITION] = roundNumber(
                (summary.consumed[RESOURCE_TYPES.MISSILE_AMMUNITION] || 0) + resupplyAmount,
            );
            summary.deltas[RESOURCE_TYPES.MISSILE_AMMUNITION] = roundNumber(
                summary.stockpileAfter[RESOURCE_TYPES.MISSILE_AMMUNITION] - summary.stockpileBefore[RESOURCE_TYPES.MISSILE_AMMUNITION],
            );
            entity.metadata = {
                ...(entity.metadata || {}),
                interceptorAmmo: currentAmmo + resupplyAmount,
                interceptorAmmoSourceSettlementId: settlement.id,
                interceptorResuppliedAtMs: nowMs,
            };
            ammunitionSpent += resupplyAmount;
            resuppliedEntityIds.push(entity.id);
        });

    const launcherResupply = resupplyStrategicLaunchersForSettlement(
        sandbox,
        settlement,
        summary,
        nowMs,
        territoryEntities,
    );

    return {
        ammunitionSpent: roundNumber(ammunitionSpent + launcherResupply.ammunitionSpent),
        resuppliedEntityIds,
        launcherResuppliedEntityIds: launcherResupply.resuppliedEntityIds,
        resourceType: RESOURCE_TYPES.MISSILE_AMMUNITION,
    };
}

/**
 * 给同地块的发射平台补充导弹库存。
 * 与防空拦截弹共用 settlement 的 missile_ammunition 库存，因此发射能力同样受经济和后勤约束；
 * 地块弹药耗尽时发射平台会保持空仓，直到补给到位。
 */
function resupplyStrategicLaunchersForSettlement(sandbox, settlement, summary, nowMs, territoryEntities) {
    const resuppliedEntityIds = [];
    let ammunitionSpent = 0;
    const launchers = resolveTerritoryEntities(sandbox, settlement.territoryId, territoryEntities)
        .filter((entity) => (
            entity
            && STRATEGIC_LAUNCHER_ENTITY_TYPE_VALUES.includes(entity.type)
            && entity.factionId === settlement.factionId
            && entity.state !== 'dead'
            && entity.state !== 'disabled'
        ));
    launchers.sort((left, right) => left.id.localeCompare(right.id));

    launchers.forEach((entity) => {
        const currentStockpile = getStrategicLauncherStockpileForEconomy(entity);
        const missingMissiles = Math.max(0, STRATEGIC_LAUNCHER_DEFAULT_MISSILE_STOCKPILE - currentStockpile);
        const availableAmmunition = Math.floor(Number(summary.stockpileAfter?.[RESOURCE_TYPES.MISSILE_AMMUNITION]) || 0);
        const resupplyAmount = Math.min(missingMissiles, availableAmmunition);
        if (resupplyAmount <= 0) {
            return;
        }

        summary.stockpileAfter[RESOURCE_TYPES.MISSILE_AMMUNITION] = roundNumber(
            Math.max(0, summary.stockpileAfter[RESOURCE_TYPES.MISSILE_AMMUNITION] - resupplyAmount),
        );
        summary.consumed[RESOURCE_TYPES.MISSILE_AMMUNITION] = roundNumber(
            (summary.consumed[RESOURCE_TYPES.MISSILE_AMMUNITION] || 0) + resupplyAmount,
        );
        summary.deltas[RESOURCE_TYPES.MISSILE_AMMUNITION] = roundNumber(
            summary.stockpileAfter[RESOURCE_TYPES.MISSILE_AMMUNITION] - summary.stockpileBefore[RESOURCE_TYPES.MISSILE_AMMUNITION],
        );
        entity.metadata = {
            ...(entity.metadata || {}),
            missileStockpile: currentStockpile + resupplyAmount,
            missileStockpileSourceSettlementId: settlement.id,
            missileStockpileResuppliedAtMs: nowMs,
        };
        ammunitionSpent += resupplyAmount;
        resuppliedEntityIds.push(entity.id);
    });

    return {
        ammunitionSpent: roundNumber(ammunitionSpent),
        resuppliedEntityIds,
    };
}

function getStrategicInterceptorAmmoForEconomy(entity = {}) {
    const value = Number(entity.metadata?.interceptorAmmo);
    return Number.isFinite(value)
        ? Math.max(0, Math.floor(value))
        : STRATEGIC_INTERCEPTOR_DEFAULT_AMMO;
}

function getStrategicLauncherStockpileForEconomy(entity = {}) {
    const value = Number(entity.metadata?.missileStockpile);
    return Number.isFinite(value)
        ? Math.max(0, Math.floor(value))
        : STRATEGIC_LAUNCHER_DEFAULT_MISSILE_STOCKPILE;
}

function queueShortageEvents(sandbox, settlement, summary, previousSummary, nowMs) {
    Object.entries(summary.shortages).forEach(([resourceType, shortage]) => {
        const profile = RESOURCE_PROFILES[resourceType];
        const threshold = profile?.shortageThreshold ?? 0.2;
        const previousShortage = previousSummary?.shortages?.[resourceType];
        const previousEventAtMs = Number.isFinite(previousShortage?.lastEventAtMs)
            ? previousShortage.lastEventAtMs
            : null;
        const shouldEmit = shortage.severity >= threshold
            && (
                !previousShortage
                || (previousShortage.severity ?? 0) < threshold
                || previousEventAtMs == null
                || nowMs - previousEventAtMs >= SHORTAGE_EVENT_COOLDOWN_MS
            );

        if (!shouldEmit) {
            return;
        }

        shortage.lastEventAtMs = nowMs;
        sandbox.economy.recent = [
            createEconomyEvent({
                type: 'resource_shortage',
                resourceType,
                settlement,
                shortage,
                nowMs,
            }),
            ...(sandbox.economy.recent ?? []),
        ];
    });
}

function queueInterceptorResupplyEvent(sandbox, settlement, interceptorResupply, nowMs, summary) {
    if ((interceptorResupply?.ammunitionSpent ?? 0) <= 0) {
        return;
    }

    sandbox.economy.recent = [
        createEconomyEvent({
            type: 'interceptor_resupply',
            resourceType: interceptorResupply.resourceType ?? RESOURCE_TYPES.MISSILE_AMMUNITION,
            settlement,
            interceptorResupply,
            nowMs,
            stockpileAfter: summary.stockpileAfter,
            stockpileBefore: summary.stockpileBefore,
        }),
        ...(sandbox.economy.recent ?? []),
    ];
}

function queueProductionFocusAppliedEvent(sandbox, settlement, summary, previousSummary, nowMs) {
    const focus = summary.productionLines?.focus;
    const previousFocus = previousSummary?.productionLines?.focus;
    if (!focus?.signature || focus.signature === previousFocus?.signature) {
        return;
    }
    if (!previousSummary && focus.preset === 'balanced') {
        return;
    }

    sandbox.economy.recent = [
        createEconomyEvent({
            type: 'production_focus_applied',
            settlement,
            focus,
            previousFocus,
            nowMs,
        }),
        ...(sandbox.economy.recent ?? []),
    ];
}

function createEconomyEvent(payload) {
    const { type, resourceType, settlement, shortage, nowMs } = payload;
    if (type === 'interceptor_resupply') {
        return createInterceptorResupplyEconomyEvent(payload);
    }
    if (type === 'production_focus_applied') {
        return createProductionFocusAppliedEconomyEvent(payload);
    }

    return {
        id: `economy:${type}:${settlement.id}:${resourceType}:${Math.round(nowMs)}`,
        type,
        resourceType,
        settlementId: settlement.id,
        territoryId: settlement.territoryId,
        factionId: settlement.factionId,
        shortageAmount: shortage.amount,
        shortageSeverity: shortage.severity,
        occurredAtMs: nowMs,
        message: `${settlement.name} ${resourceType} shortage ${Math.round(shortage.severity * 100)}%.`,
    };
}

function createProductionFocusAppliedEconomyEvent({
    settlement,
    focus,
    previousFocus,
    nowMs,
}) {
    return {
        id: `economy:production_focus_applied:${settlement.id}:${focus.signature}:${Math.round(nowMs)}`,
        type: 'production_focus_applied',
        settlementId: settlement.id,
        territoryId: settlement.territoryId,
        factionId: settlement.factionId,
        focusPreset: focus.preset,
        previousFocusPreset: previousFocus?.preset ?? null,
        focusSignature: focus.signature,
        previousFocusSignature: previousFocus?.signature ?? null,
        occurredAtMs: nowMs,
        message: `${settlement.name} production focus applied: ${focus.preset}.`,
    };
}

function createInterceptorResupplyEconomyEvent({
    resourceType,
    settlement,
    interceptorResupply,
    nowMs,
    stockpileAfter,
    stockpileBefore,
}) {
    const spent = interceptorResupply?.ammunitionSpent ?? 0;
    const resuppliedEntityIds = interceptorResupply?.resuppliedEntityIds || [];
    return {
        id: `economy:interceptor_resupply:${settlement.id}:${Math.round(nowMs)}`,
        type: 'interceptor_resupply',
        resourceType,
        settlementId: settlement.id,
        territoryId: settlement.territoryId,
        factionId: settlement.factionId,
        ammunitionSpent: spent,
        resuppliedEntityIds,
        stockpileAfterAmmunition: stockpileAfter?.[RESOURCE_TYPES.MISSILE_AMMUNITION] ?? null,
        stockpileBeforeAmmunition: stockpileBefore?.[RESOURCE_TYPES.MISSILE_AMMUNITION] ?? null,
        occurredAtMs: nowMs,
        message: `${settlement.name} resupplied ${resuppliedEntityIds.length} interceptor sites with ${spent} ammunition.`,
    };
}

function buildFactionEconomySummaries(settlementSummaries) {
    const byFactionId = {};
    settlementSummaries.forEach((summary) => {
        const factionId = summary.factionId;
        if (!factionId) {
            return;
        }

        if (!byFactionId[factionId]) {
            byFactionId[factionId] = {
                factionId,
                settlementCount: 0,
                production: createResourceVector(),
                demand: createResourceVector(),
                stockpile: createResourceVector(),
                shortages: {},
                productionLineCount: 0,
                productionLineSlots: 0,
                productionLineBottleneckCount: 0,
                productionLineBottlenecks: {},
            };
        }

        const factionSummary = byFactionId[factionId];
        factionSummary.settlementCount += 1;
        RESOURCE_TYPE_VALUES.forEach((resourceType) => {
            factionSummary.production[resourceType] = roundNumber(factionSummary.production[resourceType] + (summary.production[resourceType] ?? 0));
            factionSummary.demand[resourceType] = roundNumber(factionSummary.demand[resourceType] + (summary.demand[resourceType] ?? 0));
            factionSummary.stockpile[resourceType] = roundNumber(factionSummary.stockpile[resourceType] + (summary.stockpileAfter[resourceType] ?? 0));
            if (summary.shortages?.[resourceType]) {
                factionSummary.shortages[resourceType] = {
                    count: (factionSummary.shortages[resourceType]?.count ?? 0) + 1,
                    maxSeverity: Math.max(
                        factionSummary.shortages[resourceType]?.maxSeverity ?? 0,
                        summary.shortages[resourceType].severity ?? 0,
                    ),
                };
            }
        });
        factionSummary.productionLineCount += summary.productionLines?.activeLineCount ?? 0;
        factionSummary.productionLineSlots = roundNumber(factionSummary.productionLineSlots + (summary.productionLines?.totalSlots ?? 0));
        factionSummary.productionLineBottleneckCount += summary.productionLines?.bottleneckCount ?? 0;
        Object.entries(summary.productionLines?.bottlenecksByResource ?? {}).forEach(([resourceType, item]) => {
            const existing = factionSummary.productionLineBottlenecks[resourceType] ?? {
                count: 0,
                maxSeverity: 0,
            };
            factionSummary.productionLineBottlenecks[resourceType] = {
                count: existing.count + (item.count ?? 0),
                maxSeverity: roundNumber(Math.max(existing.maxSeverity, item.maxSeverity ?? 0)),
            };
        });
    });

    return byFactionId;
}

function createResourceVector(overrides = {}) {
    return RESOURCE_TYPE_VALUES.reduce((acc, resourceType) => {
        acc[resourceType] = roundNumber(Math.max(0, Number(overrides[resourceType]) || 0));
        return acc;
    }, {});
}

function addResourceVectors(left = {}, right = {}) {
    return RESOURCE_TYPE_VALUES.reduce((acc, resourceType) => {
        acc[resourceType] = roundNumber((Number(left[resourceType]) || 0) + (Number(right[resourceType]) || 0));
        return acc;
    }, {});
}

function applyDemandModifiers(demand, modifiers = {}) {
    return createResourceVector({
        ...demand,
        [RESOURCE_TYPES.FUEL]: demand[RESOURCE_TYPES.FUEL] * (1 + (Number(modifiers.fuelDemand) || 0)),
        ...Object.fromEntries(AMMUNITION_RESOURCE_TYPES.map(resource =>
            [resource, demand[resource] * (1 - (Number(modifiers.ammunitionEfficiency) || 0))])),
        [RESOURCE_TYPES.MEDICINE]: demand[RESOURCE_TYPES.MEDICINE] * (1 + (Number(modifiers.medicineDemand) || 0)),
    });
}

function readFactionTechnologyModifiers(state, factionId) {
    if (!factionId) {
        return {};
    }
    return state?.factions?.[factionId]?.technology?.modifiers ?? {};
}

function countEntities(entities = [], physical = false) {
    return entities.reduce((counts, entity) => {
        const isDead = entity.state === 'dead';
        if (physical && isDead) return counts;
        counts.total += 1;
        const isFormation = Boolean(entity.metadata?.isFormation);
        const isDamaged = Number.isFinite(entity.hp) && Number.isFinite(entity.maxHp) && entity.hp < entity.maxHp;
        if (entity.category === 'unit') {
            counts.units += 1;
            if (!isFormation) counts.nonFormationUnits += 1;
        }
        const parked = physical && entity.metadata?.physicalUnit && (entity.state === 'idle' || entity.state === 'disabled');
        if (entity.category === 'vehicle' && !parked) {
            counts.vehicles += 1;
            if (!isFormation) counts.nonFormationVehicles += 1;
        }
        if (entity.category === 'building') {
            counts.buildings += 1;
        }
        if (entity.type === 'drone') {
            counts.drones += 1;
        }
        if (entity.type === 'mobile_missile_launcher') {
            counts.launchers += 1;
        }
        if (entity.type === 'air_defense_site') {
            counts.airDefense += 1;
        }
        if (entity.type === 'missile_silo' || entity.type === 'air_defense_site' || entity.type === 'server_node') {
            counts.strategicBuildings += 1;
        }
        if (isDamaged) {
            counts.damaged += 1;
            if (!isFormation) counts.nonFormationDamaged += 1;
        }
        if (isFormation && !isDead) {
            counts.hasFormations = true;
            const maxHp = Math.max(1, Number(entity.maxHp) || 1);
            const hp = Math.max(0, Math.min(maxHp, Number(entity.hp ?? maxHp)));
            const rep = Math.max(100, Number(entity.metadata?.representedCount) || (entity.category === 'vehicle' ? 3200 : 10000));
            const liveStrength = rep * (hp / maxHp);
            const divEquiv = liveStrength / 10000;
            counts.totalArmyDivEquiv += divEquiv;
            if (entity.category === 'vehicle') {
                counts.mechanizedDivEquiv += divEquiv;
            } else {
                counts.infantryDivEquiv += divEquiv;
            }
            if (hp < maxHp) {
                counts.damagedDivEquiv += Math.max(0.15, (rep * ((maxHp - hp) / maxHp)) / 10000);
            }
        }
        return counts;
    }, {
        total: 0,
        units: 0,
        vehicles: 0,
        buildings: 0,
        drones: 0,
        launchers: 0,
        airDefense: 0,
        strategicBuildings: 0,
        damaged: 0,
        nonFormationUnits: 0,
        nonFormationVehicles: 0,
        nonFormationDamaged: 0,
        hasFormations: false,
        infantryDivEquiv: 0,
        mechanizedDivEquiv: 0,
        totalArmyDivEquiv: 0,
        damagedDivEquiv: 0,
    });
}

function trimEconomyEvents(economy) {
    economy.recent = (economy.recent ?? []).slice(0, ECONOMY_EVENT_LIMIT);
}

function normalizeEconomyRecordMap(record = {}) {
    if (!record || typeof record !== 'object' || Array.isArray(record)) {
        return {};
    }
    return Object.fromEntries(
        Object.entries(record)
            .filter(([, value]) => value && typeof value === 'object' && !Array.isArray(value))
            .map(([key, value]) => [key, { ...value }]),
    );
}

/**
 * 手写深克隆替代 structuredClone。
 * 经济根每 tick 都要克隆，且内容已确认是 plain 数据；实测手写遍历比 structuredClone 快数倍。
 * 遇到非 plain 类型（自定义原型）时回退 structuredClone，保持语义一致。
 */
function deepClonePlain(value) {
    if (value === null || typeof value !== 'object') {
        return value;
    }

    if (Array.isArray(value)) {
        const cloned = new Array(value.length);
        for (let index = 0; index < value.length; index += 1) {
            cloned[index] = deepClonePlain(value[index]);
        }
        return cloned;
    }

    if (Object.getPrototypeOf(value) !== Object.prototype) {
        return structuredClone(value);
    }

    const cloned = {};
    for (const key in value) {
        if (Object.hasOwn(value, key)) {
            cloned[key] = deepClonePlain(value[key]);
        }
    }
    return cloned;
}

function cloneRecord(record = {}) {
    const cloned = {};
    for (const key in record) {
        if (Object.hasOwn(record, key)) {
            cloned[key] = deepClonePlain(record[key]);
        }
    }
    return cloned;
}

function clonePlainObject(value = {}) {
    if (!value || typeof value !== 'object') {
        return {};
    }
    return deepClonePlain(value);
}

function roundNumber(value) {
    return Number((Number(value) || 0).toFixed(SUMMARY_NUMBER_DIGITS));
}
