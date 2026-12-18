import { civicGranaryShift } from './civicGranaryMachinery.js';
/**
 * @file productionLineSystem.js
 * @description Settlement production line runtime: slots, inputs, outputs, efficiency, and bottlenecks.
 */

import { factoryProductionAssignments } from './civilFactoryDispatch.js';
import { civilianFoodMedicineCrisisBuffer } from './civilianTechnologyEffects.js';
import { ammunitionBudgetShares, RESOURCE_TYPES, RESOURCE_TYPE_VALUES, normalizeResourceStockpile, resolveUnreservedStorageCap } from './economyResourceCatalog.js';
import { AMMO_WORKSHOP_TYPES, PRODUCTION_LINE_TYPES, listProductionLineProfilesReadOnly } from './productionLineCatalog.js';
import {
    buildProductionFocusSummary,
    getProductionFocusWeightFromWeights,
    resolveProductionFocusWeights,
} from './productionFocusSystem.js';
import { resolveEconomyModifiers } from './unifiedModifiers.js';
import { resolveGlobalCrisisModifiers } from './crisisCatalog.js';
import { INDUSTRY_SITE_KINDS, getIndustryResearchStatus } from './industryCatalog.js';
import { getFactionEraIndex } from './eraCatalog.js';
import { indexOperationalProductionSites, primaryMaterialOutput } from './industrialProducers.js';
import { fitProductionToStorage, fitProductionToSupplies, recipeYield, sandboxRecipe } from './sandboxProduction.js';
import {
    getLineTerrainProductionMultiplier,
    resolveTerritoryTerrainProductionProfile,
} from './terrainProductionBonuses.js';

const OUTPUT_DIGITS = 2;
const MAX_LINE_EFFICIENCY = 2.15;

// 每类物资生产所需的对应科研：未完成研究时只能低效生产，完成研究后恢复满产。
// 基础采集/食物加工不设门槛，确保补给链不会被科研彻底锁死。
const LINE_RESEARCH_RULES = Object.freeze({
    [PRODUCTION_LINE_TYPES.METAL_SMELTING]: {
        ids: ['prim_bronze_hearth', 'clas_blast_iron', 'ind_laboratory_assay', 'mod_industrial_inventory', 'sil_energy_audit'],
        penalty: 0.6,
    },
    [PRODUCTION_LINE_TYPES.MASONRY]: {
        ids: ['prim_bronze_hearth', 'clas_blast_iron', 'ind_workshop_gauges', 'mod_industrial_inventory', 'sil_energy_audit'],
        penalty: 0.65,
    },
    [PRODUCTION_LINE_TYPES.POWER_GRID]: {
        ids: ['ind_grid_radio', 'mod_industrial_inventory', 'sil_energy_audit'],
        penalty: 0.7,
    },
    [PRODUCTION_LINE_TYPES.FUEL_REFINING]: {
        ids: ['ind_tracked_armor', 'mod_industrial_inventory', 'sil_microgrid_mesh'],
        penalty: 0.4,
    },
    [PRODUCTION_LINE_TYPES.MATERIALS_PLANT]: {
        ids: ['ind_workshop_gauges', 'mod_industrial_inventory', 'sil_civic_automation'],
        penalty: 0.6,
    },
    [PRODUCTION_LINE_TYPES.MACHINE_PARTS]: {
        ids: ['ind_workshop_gauges', 'mod_industrial_inventory', 'sil_civic_automation'],
        penalty: 0.35,
    },
    [PRODUCTION_LINE_TYPES.AMMUNITION_WORKSHOP]: {
        ids: ['prim_bow_chariot', 'clas_torsion_siege', 'ind_rifled_ordnance', 'mod_combined_mechanized', 'sil_joint_simulation'],
        penalty: 0.4,
    },
    [PRODUCTION_LINE_TYPES.INFANTRY_EQUIPMENT]: {
        ids: ['prim_bow_chariot', 'clas_torsion_siege', 'ind_rifled_ordnance', 'mod_combined_mechanized', 'sil_joint_simulation'],
        penalty: 0.4,
    },
    [PRODUCTION_LINE_TYPES.MEDICAL_SUPPLY]: {
        ids: ['ind_laboratory_assay', 'mod_industrial_inventory', 'sil_energy_audit'],
        penalty: 0.55,
    },
    [PRODUCTION_LINE_TYPES.CHIP_FAB]: {
        ids: ['mod_distributed_dispatch', 'mod_industrial_inventory', 'sil_federated_compute'],
        penalty: 0.3,
    },
    [PRODUCTION_LINE_TYPES.DATA_CENTER]: {
        ids: ['mod_distributed_dispatch', 'sil_federated_compute', 'sil_resilient_command'],
        penalty: 0.3,
    },
});

function getLineResearchEfficiency(faction, lineType, eraIndex = 3) {
    const rule = LINE_RESEARCH_RULES[lineType];
    if (!rule) return 1;
    // 前工业时代是手工/作坊生产，不受科研门槛影响；工业与军工产线才需要对应研究。
    if (eraIndex < 2) return 1;
    const plans = faction?.era?.plans;
    const archived = faction?.industryResearchIds ?? [];
    const completed = plans?.completedIds ?? [];
    if (!archived.length && !completed.length) return rule.penalty;
    return rule.ids.some((id) => archived.includes(id) || completed.includes(id)) ? 1 : rule.penalty;
}

/**
 * 跨地图人口对数/幂次归一化因子 [0.35 .. 4.8]：
 * 让 40 万程序战区与 1 亿人口真实大省落在同一可玩量纲，杜绝亿级人口把粮食/医疗需求撑爆 50 倍。
 */
export function computeEffectivePopulationUnits(population = 500000) {
    const people = Math.max(0, Number(population) || 0);
    return people === 0 ? 0 : clampNumber(Math.pow(people / 1000000, 0.42), 0.14, 5.2);
}

function calculatePrimaryProduction(settlement, territory, siteLevels, terrainProfile) {
    const population = computeEffectivePopulationUnits(settlement.population ?? territory.population);
    if (population === 0) return createResourceVector();
    const raw = primaryMaterialOutput(territory, population, siteLevels);
    return createResourceVector({
        ...raw,
        [RESOURCE_TYPES.FOOD]: raw[RESOURCE_TYPES.FOOD] * (terrainProfile?.resourceMults?.[RESOURCE_TYPES.FOOD] ?? 1),
        [RESOURCE_TYPES.POWER]: roundNumber(0.9 + (settlement.industry?.power ?? 0) * 0.8 + population * 0.42),
    });
}

export function calculateSettlementProductionLineSummary(state, settlement, territory = {}, stockpileBefore = {}, siteLevels = null, committed = null, materialUpkeep = 0, productionObjectives = null, inputOrder = []) {
    const normalizedStockpile = normalizeResourceStockpile(stockpileBefore);
    const modifiers = readFactionTechnologyModifiers(state, settlement?.factionId);
    const econMods = resolveEconomyModifiers(state, settlement?.factionId, settlement?.territoryId ?? territory?.id);
    const terrainProductionProfile = resolveTerritoryTerrainProductionProfile(state, territory);
    const levels = siteLevels ?? (state?.pixelSandboxEnabled ? indexOperationalProductionSites(state).get(settlement?.territoryId) ?? {} : {});
    const faction = state?.factions?.[settlement?.factionId];
    const eraIndex = getFactionEraIndex(faction, 3);
    const modernCity = state?.pixelSandboxEnabled && eraIndex >= 3 && levels.city;
    // The economy settles upkeep once, after production. Keep it available
    // alongside construction orders even when this tick replenishes the stock.
    const reserved = modernCity && materialUpkeep > 0 ? {
        ...committed,
        [RESOURCE_TYPES.INDUSTRIAL_MATERIALS]: (committed?.[RESOURCE_TYPES.INDUSTRIAL_MATERIALS] ?? 0) + materialUpkeep,
    } : committed;
    // 权重只解析一次并复用。旧实现为每条生产线各调一次归一化，含重复的对象展开与签名构建。
    const focusWeights = resolveProductionFocusWeights(
        settlement?.productionLineFocus ?? settlement?.productionFocus,
    );
    const townAmmunitionFallback = state?.pixelSandboxEnabled && eraIndex >= 3 && !levels.military_factory;
    // A town workshop has only the bullet line, which receives its full capacity.
    const ammoShares = townAmmunitionFallback ? [1] : ammunitionBudgetShares(eraIndex);
    const productionLineBases = listProductionLineProfilesReadOnly().map((profile) => {
        const ammoIndex = AMMO_WORKSHOP_TYPES.indexOf(profile.id);
        const family = ammoIndex < 0 ? profile.id : PRODUCTION_LINE_TYPES.AMMUNITION_WORKSHOP;
        const capacity = calculateLineSlots(family, settlement, territory, levels, state?.pixelSandboxEnabled, faction, eraIndex);
        const baseSlots = ammoIndex < 0 ? capacity : capacity * (ammoShares[ammoIndex] ?? 0);
        const priorityWeight = productionObjectives ? Math.max(1, ...Object.keys(profile.outputPerSlot)
            .map(resource => productionObjectives[resource]?.boost ?? 1)) : 1;
        return {
            profile,
            baseSlots,
            focusWeight: getProductionFocusWeightFromWeights(focusWeights, profile.id) * priorityWeight,
        };
    });
    const baseTotalSlots = productionLineBases.reduce((sum, item) => sum + item.baseSlots, 0);
    const weightedTotalSlots = productionLineBases.reduce((sum, item) => sum + (item.baseSlots * item.focusWeight), 0);
    const slotNormalizationFactor = weightedTotalSlots > 0 && baseTotalSlots > 0
        ? baseTotalSlots / weightedTotalSlots
        : 1;
    const primaryProduction = roundResourceVector(calculatePrimaryProduction(settlement, territory, levels, terrainProductionProfile));
    // In the physical world the delivery mutation is the only farm output.
    if (state?.pixelSandboxEnabled) primaryProduction[RESOURCE_TYPES.FOOD] = 0;
    for (const [resource, objective] of Object.entries(productionObjectives ?? {})) {
        primaryProduction[resource] = Math.min(primaryProduction[resource], objective.cap);
    }
    const civicCrisisBuffer = civilianFoodMedicineCrisisBuffer(state,settlement?.factionId,settlement?.territoryId ?? territory.id);
    const production = { ...primaryProduction };
    const demand = createResourceVector();
    const inputConsumed = createResourceVector();
    const inputStockpile = { ...normalizedStockpile };
    addResourceVectorInto(inputStockpile, primaryProduction);
    const slotAllocations = productionLineBases.map(({ profile, baseSlots, focusWeight }) => ({
        profile,
        baseSlots,
        focusWeight,
        focusMultiplier: focusWeight * slotNormalizationFactor,
        slots: roundNumber(baseSlots * focusWeight * slotNormalizationFactor),
    }));
    adjustSlotRoundingDrift(slotAllocations, baseTotalSlots);
    const sitePriorities=Object.entries(levels.civicFactories??{}).filter(([,sites])=>sites.some(site=>site.mode==='priority')).map(([type])=>type);
    // Funded plants produce before municipal backup and before fallbacks compete for their fuel.
    const prerequisitePower = levels.power_plant ? [PRODUCTION_LINE_TYPES.CIVIC_POWER_PLANT, PRODUCTION_LINE_TYPES.POWER_GRID]
        : state?.pixelSandboxEnabled && eraIndex >= 2 && levels.city ? [PRODUCTION_LINE_TYPES.POWER_GRID] : [];
    inputOrder=[...new Set([...prerequisitePower,...inputOrder,...sitePriorities])];
    const catalogIndex = inputOrder.length ? new Map(slotAllocations.map(({profile}, at) => [profile.id, at])) : null;
    const inputPriority = inputOrder.length ? new Map(inputOrder.map((line, at) => [line, at])) : null;
    const scheduledLines = inputOrder.length ? [...slotAllocations].sort((a,b) =>
        (inputPriority.get(a.profile.id) ?? Infinity) - (inputPriority.get(b.profile.id) ?? Infinity)
        || catalogIndex.get(a.profile.id) - catalogIndex.get(b.profile.id)) : slotAllocations;
    const lines = scheduledLines.map(({ profile, baseSlots, focusWeight, focusMultiplier, slots }) => {
        const milling = state?.pixelSandboxEnabled && profile.id === PRODUCTION_LINE_TYPES.FOOD_PROCESSING;
        // Re-evaluate after each upstream line. Newly smelted metal must also
        // be available for a builder waiting on the last delivery.
        const spendable = reserved ? { ...inputStockpile } : inputStockpile;
        if (reserved) {
            for (const key in reserved) spendable[key] = Math.max(0, inputStockpile[key] - reserved[key]);
        }
        const inputSpec = state?.pixelSandboxEnabled ? sandboxRecipe(profile, eraIndex, levels, spendable)
            : eraIndex <= 1 ? profile.earlyInputPerSlot ?? profile.inputPerSlot : profile.inputPerSlot;
        const outputModifier = Number(modifiers[profile.outputModifierKey]) || 0;
        const satisfaction = Number.isFinite(Number(territory?.satisfaction)) ? Number(territory.satisfaction) : 70;
        // 领地民心稳定性对工业效率提供 [-12% .. +10%] 的真实生产力反馈
        const stabilityFactor = 0.88 + clampNumber(satisfaction / 100, 0, 1) * 0.22;
        const blackoutFactor = territory?.is_blackout ? 0.62 : 1.0;
        const unlocked = state?.factions?.[settlement?.factionId]?.technology?.unlocked || [];
        const civilianUnlockMult = profile.category === 'civilian' && unlocked.includes('settlement_job_efficiency') ? 1.12 : 1.0;
        const autumnHarvestMult = Number(state?.turn?.season) === 2 && profile.id === PRODUCTION_LINE_TYPES.FOOD_PROCESSING ? 1.12 : 1.0;
        const prodDocMult = (Number(econMods?.supplyProdMult) || 1.0) * (Number(econMods?.sabotagedIncomeMult) || 1.0);
        const family = AMMO_WORKSHOP_TYPES.includes(profile.id) ? PRODUCTION_LINE_TYPES.AMMUNITION_WORKSHOP : profile.id;
        const rawCrisisLineMult = resolveGlobalCrisisModifiers(state).lineEfficiencyMults?.[family] ?? 1.0;
        const civicProvisionLine = profile.id === PRODUCTION_LINE_TYPES.FOOD_PROCESSING || profile.id === PRODUCTION_LINE_TYPES.MEDICAL_SUPPLY;
        const crisisLineMult = rawCrisisLineMult
            + (civicProvisionLine ? Math.max(0,1-rawCrisisLineMult)*civicCrisisBuffer : 0);
        const terrainLineMult = getLineTerrainProductionMultiplier(terrainProductionProfile, profile.id);
        const yieldFactor = (1 + outputModifier) * stabilityFactor * blackoutFactor * prodDocMult * civilianUnlockMult
            * autumnHarvestMult * crisisLineMult * terrainLineMult * recipeYield(inputSpec);
        let scheduled = slots;
        let afterResearch = slots, afterReserves = slots, afterStorage = slots;
        const protectedInputs = new Set();
        // 不同物资的产线需要对应科研支撑：未研究时仅能低效小规模生产。
        const researchEfficiency = getLineResearchEfficiency(faction, family, eraIndex);
        if (milling) {
            const room = resolveUnreservedStorageCap(RESOURCE_TYPES.FOOD, settlement, territory) - inputStockpile[RESOURCE_TYPES.FOOD];
            afterResearch = afterReserves = slots * researchEfficiency;
            afterStorage = scheduled = Math.min(slots, Math.max(0, room) / inputSpec[RESOURCE_TYPES.GRAIN]) * researchEfficiency;
        } else if (state?.pixelSandboxEnabled) {
            const scaledSlots = slots * researchEfficiency;
            const availableSlots = eraIndex >= 2
                ? fitProductionToSupplies(profile, inputSpec, scaledSlots, modernCity ? spendable : inputStockpile, levels, eraIndex, protectedInputs) : scaledSlots;
            afterResearch = scaledSlots;
            afterReserves = availableSlots;
            afterStorage = scheduled = fitProductionToStorage(profile, availableSlots, Math.min(MAX_LINE_EFFICIENCY, yieldFactor),
                inputStockpile, settlement, territory, levels, eraIndex);
        } else {
            scheduled = AMMO_WORKSHOP_TYPES.includes(profile.id)
                ? fitProductionToStorage(profile, slots, Math.min(MAX_LINE_EFFICIENCY,yieldFactor),
                    inputStockpile, settlement, territory, {}, eraIndex) : slots;
        }
        if (productionObjectives) {
            for (const [resource, rate] of Object.entries(profile.outputPerSlot)) {
                const cap = productionObjectives[resource]?.cap;
                const yieldPerSlot = rate * Math.min(MAX_LINE_EFFICIENCY, yieldFactor);
                if (Number.isFinite(cap) && yieldPerSlot > 0) {
                    scheduled = Math.min(scheduled, Math.max(0, cap - production[resource]) / yieldPerSlot);
                }
            }
        }
        const inputDemand = scaleResourceVector(inputSpec, scheduled);
        const baseOutput = scaleResourceVector(profile.outputPerSlot, slots);
        const bottlenecks = buildLineBottlenecks(inputDemand, spendable);
        const inputFulfillment = calculateInputFulfillment(spendable, inputDemand);
        const consumed = scaleResourceVector(inputDemand, inputFulfillment);
        const civilianTrace = state?.pixelSandboxEnabled && profile.category !== 'military' && slots > 0;
        const missingInputs = civilianTrace ? Object.entries(inputSpec).flatMap(([resource, rate]) => {
            const needed = roundNumber(rate * scheduled);
            const available = roundNumber(spendable[resource] ?? 0);
            return needed - available > 0.001 ? [{ resource, needed, available }] : [];
        }) : null;
        for (const [resource, quantity] of Object.entries(consumed)) inputStockpile[resource] = Math.max(0, inputStockpile[resource] - quantity);
        let efficiency = slots > 0
            ? clampNumber(inputFulfillment * yieldFactor, 0, MAX_LINE_EFFICIENCY) * (scheduled / slots)
            : 0;
        if (milling) {
            // Yield bonuses reduce losses. No bonus can create more food than grain consumed.
            const nominal = baseOutput[RESOURCE_TYPES.FOOD];
            efficiency = nominal > 0 ? Math.min(efficiency, consumed[RESOURCE_TYPES.GRAIN] / nominal) : 0;
        }
        const output = scaleResourceVector(baseOutput, efficiency);
        let civicGranary = null;
        if (milling) {
            const stockRoom=resolveUnreservedStorageCap(RESOURCE_TYPES.FOOD, settlement, territory)
                - inputStockpile[RESOURCE_TYPES.FOOD] - output[RESOURCE_TYPES.FOOD];
            const objectiveRoom=Number.isFinite(productionObjectives?.food?.cap)
                ? productionObjectives.food.cap-production.food-output.food : Infinity;
            const afterBase={grain:Math.max(0,inputStockpile.grain-(reserved?.grain??0)),
                power:Math.max(0,inputStockpile.power-(reserved?.power??0)),machine_parts:inputStockpile.machine_parts};
            const previousFood=state.totalWarSandbox?.economy?.bySettlementId?.[settlement.id];
            const localRationGap=previousFood?.factionId===settlement.factionId
                ? Math.max(0,(previousFood.civilianProvision?.food?.requested??0)
                    - normalizedStockpile.food - output.food) : 0;
            civicGranary=civicGranaryShift(state,faction,levels,eraIndex,afterBase,{
                baseFood:output.food,baseGrain:consumed.grain,stockRoom:Math.max(0,Math.min(stockRoom,objectiveRoom)),
                partReserves:reserved?.machine_parts??0,localRationGap,
            });
            if(civicGranary){
                const {grain,power,parts,food,wantedParts,missingParts}=civicGranary;
                inputDemand.machine_parts+=wantedParts;
                inputDemand.grain+=grain;
                inputDemand.power+=power;
                for(const [resource,amount] of [['grain',grain],['power',power],['machine_parts',parts]]){
                    inputStockpile[resource]=Math.max(0,inputStockpile[resource]-amount);
                    consumed[resource]+=amount;
                }
                output.food+=food;
                if(missingParts>.001){
                    const available=Math.max(0,afterBase.machine_parts-(reserved?.machine_parts??0));
                    const missing=buildLineBottlenecks({machine_parts:wantedParts},{machine_parts:available});
                    bottlenecks.push(...missing);
                    missingInputs?.push({resource:'machine_parts',needed:roundNumber(wantedParts),available:roundNumber(available)});
                }
            }
        }

        addResourceVectorInto(production, output);
        addResourceVectorInto(inputStockpile, output);
        addResourceVectorInto(demand, inputDemand);
        addResourceVectorInto(inputConsumed, consumed);

        return {
            type: profile.id,
            nameKey: profile.nameKey,
            category: profile.category,
            baseSlots,
            focusWeight: roundNumber(focusWeight),
            focusMultiplier: roundNumber(focusMultiplier),
            slots,
            efficiency: roundNumber(efficiency),
            civilUtilizedSlots: Math.min(slots,scheduled*inputFulfillment),
            terrainMult: roundNumber(terrainLineMult),
            ...(civicGranary ? { civicGranary: Object.fromEntries(Object.entries(civicGranary).map(([key,n])=>[key,roundNumber(n)])) } : {}),
            inputDemand,
            inputConsumed: consumed,
            output,
            bottlenecks,
            // Explain reductions at the exact stage where they took effect. These fields
            // report the previous cycle; they do not change allocations or demand totals.
            ...(civilianTrace ? {
                schedulingLimits: {
                    research: slots - afterResearch > 0.001,
                    reservedInputs: [...protectedInputs],
                    storage: afterReserves - afterStorage > 0.001,
                    objective: afterStorage - scheduled > 0.001,
                    missingInputs,
                },
            } : {}),
        };
    });
    if (inputOrder.length) lines.sort((a,b) => catalogIndex.get(a.type ?? a.id) - catalogIndex.get(b.type ?? b.id));
    const activeLines = lines.filter((line) => line.slots > 0);
    const bottlenecksByResource = summarizeBottlenecks(activeLines);

    return {
        settlementId: settlement?.id ?? null,
        territoryId: settlement?.territoryId ?? territory?.id ?? null,
        factionId: settlement?.factionId ?? null,
        focus: {
            ...buildProductionFocusSummary(settlement?.productionLineFocus ?? settlement?.productionFocus),
            baseTotalSlots: roundNumber(baseTotalSlots),
            slotNormalizationFactor: roundNumber(slotNormalizationFactor),
        },
        activeLineCount: activeLines.length,
        totalSlots: roundNumber(activeLines.reduce((sum, line) => sum + line.slots, 0)),
        bottleneckCount: activeLines.filter((line) => line.bottlenecks.length > 0).length,
        bottlenecksByResource,
        factoryAssignments:factoryProductionAssignments(levels.civicFactories,lines),
        production: roundResourceVector(production),
        primaryProduction,
        demand: roundResourceVector(demand),
        inputConsumed: roundResourceVector(inputConsumed),
        terrainProductionProfile,
        lines: activeLines.map((line) => ({
            ...line,
            inputDemand: roundResourceVector(line.inputDemand),
            inputConsumed: roundResourceVector(line.inputConsumed),
            output: roundResourceVector(line.output),
        })),
    };
}

export function summarizeProductionLineState(totalWarSandboxState) {
    const settlementSummaries = Object.values(totalWarSandboxState?.economy?.bySettlementId ?? {});
    const bottlenecksByResource = {};
    let activeLineCount = 0;
    let bottleneckCount = 0;
    let totalSlots = 0;

    settlementSummaries.forEach((summary) => {
        const productionLines = summary.productionLines ?? {};
        activeLineCount += productionLines.activeLineCount ?? 0;
        bottleneckCount += productionLines.bottleneckCount ?? 0;
        totalSlots += productionLines.totalSlots ?? 0;
        Object.entries(productionLines.bottlenecksByResource ?? {}).forEach(([resourceType, item]) => {
            const existing = bottlenecksByResource[resourceType] ?? {
                count: 0,
                maxSeverity: 0,
            };
            bottlenecksByResource[resourceType] = {
                count: existing.count + (item.count ?? 0),
                maxSeverity: roundNumber(Math.max(existing.maxSeverity, item.maxSeverity ?? 0)),
            };
        });
    });

    return {
        activeLineCount,
        bottleneckCount,
        totalSlots: roundNumber(totalSlots),
        bottlenecksByResource,
    };
}

function calculateLineSlots(lineType, settlement = {}, territory = {}, sites = {}, pixel = false, faction = null, eraIndex = 3) {
    const industry = settlement.industry ?? {};
    const serverNodeLevel = Number(territory.server_node_level ?? territory.serverNodeLevel ?? 0) || 0;
    const militaryFactories = Number(territory.factories ?? 0) || 0;
    const civilianFactories = Number(territory.civilian_factories ?? 0) || 0;
    const supplyDepots = Number(territory.supply_depots ?? 0) || 0;
    const capitalBonus = territory.is_capital ? 1 : 0;
    const popUnits = computeEffectivePopulationUnits(settlement.population ?? territory.population ?? 500000);
    // 建筑时代等级：新时代产线必须由已翻新到相应时代的高级建筑承载，光有势力时代不够。
    const eraTierOf = (kind, fallback) => {
        const map = sites?.eraTierByKind;
        return map && Number.isFinite(map[kind]) ? map[kind] : fallback;
    };

    // Before industrial research, inhabited towns have a small local supply line.
    if (pixel && eraIndex < 2 && (lineType === PRODUCTION_LINE_TYPES.AMMUNITION_WORKSHOP
        || lineType === PRODUCTION_LINE_TYPES.INFANTRY_EQUIPMENT)) {
        if (!sites.city || (settlement.population ?? territory.population ?? 0) <= 0) return 0;
        return sites.barracks ? 0.95 : 0.60;
    }
    switch (lineType) {
        case PRODUCTION_LINE_TYPES.SAWMILL:
            return sites[INDUSTRY_SITE_KINDS.SAWMILL] ?? 0;
        case PRODUCTION_LINE_TYPES.METAL_SMELTING:
            return sites[INDUSTRY_SITE_KINDS.SMELTER] ?? 0;
        case PRODUCTION_LINE_TYPES.MASONRY:
            return sites[INDUSTRY_SITE_KINDS.MASONRY_KILN] ?? 0;
        case PRODUCTION_LINE_TYPES.MACHINE_PARTS:
            return sites[INDUSTRY_SITE_KINDS.MACHINE_WORKS] ?? 0;
        case PRODUCTION_LINE_TYPES.FOOD_PROCESSING:
            if (pixel) return roundNumber((sites.city ?? 0) * 0.75 + (sites.granary ?? 0) * 1.25
                + (sites.farmstead ?? 0) * 0.6 + (sites.material_warehouse ?? 0) * 0.35);
            return roundNumber(Math.max(1, 0.55 + popUnits * 0.42 + (industry.civilian ?? 0) * 0.65 + civilianFactories * 0.30));
        case PRODUCTION_LINE_TYPES.CIVIC_POWER_PLANT:
            return pixel && eraIndex >= 2 ? sites.power_plant ?? 0 : 0;
        case PRODUCTION_LINE_TYPES.POWER_GRID:
            return roundNumber(Math.max(1, 1 + capitalBonus * 0.9 + (industry.power ?? 0) * 0.95 + (industry.civilian ?? 0) * 0.32 + serverNodeLevel * 0.42));
        case PRODUCTION_LINE_TYPES.FUEL_REFINING:
            if (pixel) {
                if (eraTierOf(INDUSTRY_SITE_KINDS.REFINERY, 2) < 2) return 0;
                return (sites[INDUSTRY_SITE_KINDS.REFINERY] ?? 0) * 1.25;
            }
            return roundNumber(Math.max(0.55, 0.50 + capitalBonus * 0.40 + (industry.logistics ?? 0) * 0.95 + supplyDepots * 0.65 + (industry.civilian ?? 0) * 0.22 + militaryFactories * 0.12));
        case PRODUCTION_LINE_TYPES.MATERIALS_PLANT:
            if (pixel) {
                if (eraTierOf('civilian_factory', 2) < 2) return 0;
                return sites.civilian_factory ?? 0;
            }
            return roundNumber(Math.max(0.60, 0.50 + (industry.civilian ?? 0) * 0.75 + (industry.military ?? 0) * 0.35 + civilianFactories * 0.25));
        case PRODUCTION_LINE_TYPES.AMMUNITION_WORKSHOP:
        case PRODUCTION_LINE_TYPES.INFANTRY_EQUIPMENT:
            if (pixel) {
                // 弹药与制式装备属于蒸汽时代后的军工产线：需军事工厂翻新到 E2+。
                if (eraTierOf('military_factory', 2) < 2) return 0;
                const armoryResearch = getIndustryResearchStatus(faction, 'military_factory', eraIndex);
                const factorySlots = sites.military_factory ?? 0;
                const ammoStock = Number(settlement.storage?.[RESOURCE_TYPES.BULLET_AMMUNITION]) || 0;
                const matStock = Number(settlement.storage?.[RESOURCE_TYPES.INDUSTRIAL_MATERIALS]) || 0;
                if (factorySlots <= 0) {
                    // 现代城镇手工复装：仅在弹药见底时小规模开工，配方改用木材，不抢占工业材料。
                    return eraIndex >= 3 && (sites.city ?? 0) > 0 && ammoStock < 24 ? 0.25 : 0;
                }
                // 工业材料枯竭且弹药告急时，军工体系改用木材副产复装，避免永久断弹。
                if (eraIndex >= 3 && matStock < 4 && ammoStock < 24) return Math.min(factorySlots, 0.4);
                return factorySlots * (armoryResearch.unlocked ? 1.3 : 1.0);
            }
            return roundNumber((industry.military ?? 0) * 0.85 + militaryFactories * 0.35);
        case PRODUCTION_LINE_TYPES.MEDICAL_SUPPLY:
            return roundNumber(Math.max(0.42, 0.28 + popUnits * 0.20 + (industry.civilian ?? 0) * 0.30 + civilianFactories * 0.15));
        case PRODUCTION_LINE_TYPES.CHIP_FAB:
        case PRODUCTION_LINE_TYPES.DATA_CENTER: {
            if (eraIndex < 3 && (pixel || lineType === PRODUCTION_LINE_TYPES.DATA_CENTER)) return 0;
            // Pixel settlements cannot manufacture chips or compute from an old regional counter.
            const capacity = pixel ? Math.min(6, sites.server_node ?? 0) : serverNodeLevel;
            if (pixel && capacity <= 0) return 0;
            if (lineType === PRODUCTION_LINE_TYPES.CHIP_FAB) {
                return roundNumber((industry.chip ?? 0) * 0.85 + Math.max(0, capacity - 1) * 0.35 + capitalBonus * 0.30);
            }
            return roundNumber((industry.data ?? 0) * 0.75 + capacity * 0.40);
        }
        default:
            return 0;
    }
}

function calculateInputFulfillment(stockpile, inputDemand) {
    const requirements = Object.entries(inputDemand || {}).filter(([, required]) => required > 0);
    if (requirements.length === 0) {
        return 1;
    }

    return requirements.reduce((minFulfillment, [resourceType, required]) => {
        const available = Number(stockpile[resourceType]) || 0;
        return Math.min(minFulfillment, clampNumber(available / Math.max(0.01, required), 0, 1));
    }, 1);

}

function buildLineBottlenecks(inputDemand, stockpile) {
    return Object.entries(inputDemand || {})
        .filter(([, required]) => required > 0)
        .map(([resourceType, required]) => {
            const available = Number(stockpile[resourceType]) || 0;
            const severity = 1 - clampNumber(available / Math.max(0.01, required), 0, 1);
            return {
                resourceType,
                required: roundNumber(required),
                available: roundNumber(available),
                severity: roundNumber(severity),
            };
        })
        .filter((item) => item.severity > 0);
}

function summarizeBottlenecks(lines) {
    return lines.reduce((acc, line) => {
        line.bottlenecks.forEach((bottleneck) => {
            const existing = acc[bottleneck.resourceType] ?? {
                count: 0,
                maxSeverity: 0,
            };
            acc[bottleneck.resourceType] = {
                count: existing.count + 1,
                maxSeverity: roundNumber(Math.max(existing.maxSeverity, bottleneck.severity)),
            };
        });
        return acc;
    }, {});
}

function adjustSlotRoundingDrift(slotAllocations, expectedTotalSlots) {
    const roundedExpectedTotal = roundNumber(expectedTotalSlots);
    const currentTotal = roundNumber(slotAllocations.reduce((sum, item) => sum + item.slots, 0));
    const drift = roundNumber(roundedExpectedTotal - currentTotal);
    if (drift === 0 || slotAllocations.length === 0) {
        return;
    }

    const target = slotAllocations.reduce((best, item) => (item.slots > best.slots ? item : best), slotAllocations[0]);
    target.slots = roundNumber(Math.max(0, target.slots + drift));
}

function readFactionTechnologyModifiers(state, factionId) {
    if (!factionId) {
        return {};
    }
    return state?.factions?.[factionId]?.technology?.modifiers ?? {};
}

function scaleResourceVector(vector = {}, multiplier = 1) {
    return RESOURCE_TYPE_VALUES.reduce((acc, resourceType) => {
        acc[resourceType] = roundNumber((Number(vector[resourceType]) || 0) * multiplier);
        return acc;
    }, {});
}

function addResourceVectorInto(target, source = {}) {
    RESOURCE_TYPE_VALUES.forEach((resourceType) => {
        target[resourceType] = roundNumber((target[resourceType] ?? 0) + (Number(source[resourceType]) || 0));
    });
}

function createResourceVector(values = {}) {
    return RESOURCE_TYPE_VALUES.reduce((acc, resourceType) => {
        acc[resourceType] = values[resourceType] ?? 0;
        return acc;
    }, {});
}

function roundResourceVector(vector = {}) {
    return RESOURCE_TYPE_VALUES.reduce((acc, resourceType) => {
        acc[resourceType] = roundNumber(vector[resourceType] ?? 0);
        return acc;
    }, {});
}

function clampNumber(value, min, max) {
    return Math.max(min, Math.min(max, Number(value) || 0));
}

function roundNumber(value) {
    const factor = 10 ** OUTPUT_DIGITS;
    return Math.round((Number(value) || 0) * factor) / factor;
}
