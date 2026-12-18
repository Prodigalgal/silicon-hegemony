import { AMMO_LABELS, ammunitionShortageBins, ammunitionShortagePeak } from './strategicAmmunitionLedger.js';
/**
 * @file resourceShortageEffects.js
 * @description 八大现代战略物资的差异化短缺机制（单一真相源）：
 * - 彻底打破“任何短缺都无脑扣部队血量/人员”的粗糙设计：
 *   1. food（粮食）/ 彻底断线孤立 / 严重超载 -> 部队非战斗饥饿减员 + 民心大跌 + 人口停滞/下滑；
 *   2. medicine（医疗）-> 不扣满血部队人员，但大幅减缓伤兵整补、加重战斗伤亡率、重伤未愈编队恶化；
 *   3. ammunition（弹药）-> 和平期零减员，但前线火力/攻防战力大跌（炮兵/导弹/防空尤甚）且工事压制衰减；
 *   4. fuel（燃料）-> 和平期零减员，但装甲/空海/炮兵 AP 恢复与机动耗时暴跌、机械化战力大降（纯步兵几乎不受影响）；
 *   5. power（电力）-> 和平期零减员，但工业产线与税收大跌、算力产出与防空雷达/电战降效；
 *   6. industrial_materials（工业建材）-> 和平期零减员，但建筑施工大幅延缓、装甲/炮兵/空海等重装备补损极慢；
 *   7. chips（芯片）-> 和平期零减员，但科技研发变慢、空军/侦察/导弹/防空等精确高科技编制战力下降；
 *   8. compute（算力）-> 和平期零减员，但战略算力产出与科研变慢、侦察/战略打击制导耗时延长、AI 调度延迟。
 */

import { getFactionEraIndex, isComputeEraActive } from './eras/eraIndex.js';
import { AMMUNITION_RESOURCE_TYPES, RESOURCE_TYPES } from './economyResourceCatalog.js';
import { FORMATION_BRANCHES } from './formations/formationCatalog.js';
import { resolveTerritoryFieldSupplyState } from './supplyLineRules.js';

let cachedBranchSets = null;

function getBranchSets() {
    if (cachedBranchSets) return cachedBranchSets;
    cachedBranchSets = {
        mechanizedOrFuelHeavy: new Set([
            FORMATION_BRANCHES.ARMORED_DIVISION,
            FORMATION_BRANCHES.ARTILLERY_BRIGADE,
            FORMATION_BRANCHES.MISSILE_BRIGADE,
            FORMATION_BRANCHES.AIR_DEFENSE_BRIGADE,
            FORMATION_BRANCHES.LOGISTICS_CORPS,
            FORMATION_BRANCHES.RECON_WING,
            FORMATION_BRANCHES.FIGHTER_WING,
            FORMATION_BRANCHES.CARRIER_FIGHTER,
            FORMATION_BRANCHES.STRIKE_WING,
            FORMATION_BRANCHES.HELICOPTER_WING,
            FORMATION_BRANCHES.NAVAL_FLEET,
            FORMATION_BRANCHES.STRATEGIC_SHIP,
            FORMATION_BRANCHES.DESTROYER,
            FORMATION_BRANCHES.SUBMARINE,
            FORMATION_BRANCHES.CARRIER,
            FORMATION_BRANCHES.ANTI_SUBMARINE_SHIP,
        ]),
        heavyEquipment: new Set([
            FORMATION_BRANCHES.ARMORED_DIVISION,
            FORMATION_BRANCHES.ARTILLERY_BRIGADE,
            FORMATION_BRANCHES.MISSILE_BRIGADE,
            FORMATION_BRANCHES.AIR_DEFENSE_BRIGADE,
            FORMATION_BRANCHES.RECON_WING,
            FORMATION_BRANCHES.FIGHTER_WING,
            FORMATION_BRANCHES.CARRIER_FIGHTER,
            FORMATION_BRANCHES.STRIKE_WING,
            FORMATION_BRANCHES.HELICOPTER_WING,
            FORMATION_BRANCHES.NAVAL_FLEET,
            FORMATION_BRANCHES.STRATEGIC_SHIP,
            FORMATION_BRANCHES.DESTROYER,
            FORMATION_BRANCHES.SUBMARINE,
            FORMATION_BRANCHES.CARRIER,
            FORMATION_BRANCHES.ANTI_SUBMARINE_SHIP,
        ]),
        ammoIntensive: new Set([
            FORMATION_BRANCHES.ARTILLERY_BRIGADE,
            FORMATION_BRANCHES.MISSILE_BRIGADE,
            FORMATION_BRANCHES.AIR_DEFENSE_BRIGADE,
            FORMATION_BRANCHES.STRIKE_WING,
            FORMATION_BRANCHES.HELICOPTER_WING,
            FORMATION_BRANCHES.NAVAL_FLEET,
            FORMATION_BRANCHES.STRATEGIC_SHIP,
            FORMATION_BRANCHES.DESTROYER,
            FORMATION_BRANCHES.SUBMARINE,
            FORMATION_BRANCHES.CARRIER,
            FORMATION_BRANCHES.ANTI_SUBMARINE_SHIP,
        ]),
        highTechChip: new Set([
            FORMATION_BRANCHES.RECON_WING,
            FORMATION_BRANCHES.FIGHTER_WING,
            FORMATION_BRANCHES.CARRIER_FIGHTER,
            FORMATION_BRANCHES.STRIKE_WING,
            FORMATION_BRANCHES.HELICOPTER_WING,
            FORMATION_BRANCHES.MISSILE_BRIGADE,
            FORMATION_BRANCHES.AIR_DEFENSE_BRIGADE,
            FORMATION_BRANCHES.STRATEGIC_SHIP,
            FORMATION_BRANCHES.SUBMARINE,
            FORMATION_BRANCHES.CARRIER,
            FORMATION_BRANCHES.ANTI_SUBMARINE_SHIP,
        ]),
    };
    return cachedBranchSets;
}

function clamp01(value) {
    const num = Number(value);
    if (!Number.isFinite(num)) return 0;
    return Math.max(0, Math.min(1, num));
}

function round3(value) {
    return Math.round((Number(value) || 0) * 1000) / 1000;
}

export const RESOURCE_SHORTAGE_METADATA = Object.freeze({
    [RESOURCE_TYPES.FOOD]: Object.freeze({
        labelZh: '粮食',
        labelEn: 'Food',
        effectZh: '部队饥饿减员 · 民心与人口下滑',
        effectEn: 'Troop starvation attrition · satisfaction & pop decline',
        tone: 'danger',
    }),
    [RESOURCE_TYPES.MEDICINE]: Object.freeze({
        labelZh: '医疗',
        labelEn: 'Medicine',
        effectZh: '伤兵整补大减 · 战损加重（满血部队不减员）',
        effectEn: 'Slow wounded recovery · higher combat casualties',
        tone: 'warning',
    }),
    ...Object.fromEntries(AMMUNITION_RESOURCE_TYPES.map((id) => [id, Object.freeze({
        labelZh: AMMO_LABELS[id].zh,
        labelEn: AMMO_LABELS[id].en,
        effectZh: '该品类供应不足，可能降低火力',
        effectEn: 'Shortage of this ammunition type can reduce firepower',
        tone: 'warning',
    })])),
    [RESOURCE_TYPES.FUEL]: Object.freeze({
        labelZh: '燃料',
        labelEn: 'Fuel',
        effectZh: '装甲/空海 AP 与机动暴跌（步兵几无影响）',
        effectEn: 'Mechanized/air/naval AP & speed drop (infantry mostly unaffected)',
        tone: 'warning',
    }),
    [RESOURCE_TYPES.POWER]: Object.freeze({
        labelZh: '电力',
        labelEn: 'Power',
        effectZh: '税收/工业/算力与防空雷达效能下降',
        effectEn: 'Tax, industry, compute & radar efficiency drop',
        tone: 'warning',
    }),
    [RESOURCE_TYPES.INDUSTRIAL_MATERIALS]: Object.freeze({
        labelZh: '工业建材',
        labelEn: 'Materials',
        effectZh: '施工延缓 · 重装备编队补损缓慢',
        effectEn: 'Slower construction · slow heavy-equipment replenishment',
        tone: 'warning',
    }),
    [RESOURCE_TYPES.CHIPS]: Object.freeze({
        labelZh: '芯片',
        labelEn: 'Chips',
        effectZh: '科研放缓 · 空军/导弹/防空制导效能下降',
        effectEn: 'Slower research · precision/air/SAM guidance penalty',
        tone: 'info',
    }),
    [RESOURCE_TYPES.COMPUTE]: Object.freeze({
        labelZh: '算力',
        labelEn: 'Compute',
        effectZh: '战略算力与科研下滑 · 侦察/打击制导变慢',
        effectEn: 'Lower compute/research · slower recon & strike guidance',
        tone: 'info',
    }),
});

export function resolveTerritoryResourceShortages(state, territoryOrId) {
    const territory = typeof territoryOrId === 'string'
        ? state?.territories?.[territoryOrId]
        : territoryOrId;
    const tid = territory?.id || (typeof territoryOrId === 'string' ? territoryOrId : null);
    const sandbox = state?.totalWarSandbox;
    const settlementId = tid ? sandbox?.settlements?.byTerritoryId?.[tid] : null;
    const settlement = settlementId ? sandbox?.settlements?.byId?.[settlementId] : null;
    const econShortages = settlementId ? sandbox?.economy?.bySettlementId?.[settlementId]?.shortages : null;
    const rawShortages = econShortages || settlement?.resourceShortages || territory?.resource_shortages || {};

    return {
        food: clamp01(rawShortages[RESOURCE_TYPES.FOOD]?.severity ?? rawShortages.food),
        medicine: clamp01(rawShortages[RESOURCE_TYPES.MEDICINE]?.severity ?? rawShortages.medicine),
        ...ammunitionShortageBins(rawShortages),
        ammunition: ammunitionShortagePeak(rawShortages),
        fuel: clamp01(rawShortages[RESOURCE_TYPES.FUEL]?.severity ?? rawShortages.fuel),
        power: clamp01(rawShortages[RESOURCE_TYPES.POWER]?.severity ?? rawShortages.power),
        industrial_materials: clamp01(rawShortages[RESOURCE_TYPES.INDUSTRIAL_MATERIALS]?.severity ?? rawShortages.industrial_materials),
        chips: clamp01(rawShortages[RESOURCE_TYPES.CHIPS]?.severity ?? rawShortages.chips),
        compute: clamp01(rawShortages[RESOURCE_TYPES.COMPUTE]?.severity ?? rawShortages.compute),
    };
}

export function resolveFactionResourceShortages(state, factionId) {
    const sandbox = state?.totalWarSandbox;
    const factionEcon = sandbox?.economy?.byFactionId?.[factionId];
    const computeActive = isComputeEraActive(state?.factions?.[factionId]);
    if (factionEcon && factionEcon.shortages) {
        const shortages = factionEcon.shortages;
        return {
            food: clamp01(shortages[RESOURCE_TYPES.FOOD]?.maxSeverity ?? shortages[RESOURCE_TYPES.FOOD]?.severity),
            medicine: clamp01(shortages[RESOURCE_TYPES.MEDICINE]?.maxSeverity ?? shortages[RESOURCE_TYPES.MEDICINE]?.severity),
            ...ammunitionShortageBins(shortages),
            ammunition: ammunitionShortagePeak(shortages),
            fuel: clamp01(shortages[RESOURCE_TYPES.FUEL]?.maxSeverity ?? shortages[RESOURCE_TYPES.FUEL]?.severity),
            power: clamp01(shortages[RESOURCE_TYPES.POWER]?.maxSeverity ?? shortages[RESOURCE_TYPES.POWER]?.severity),
            industrial_materials: clamp01(
                shortages[RESOURCE_TYPES.INDUSTRIAL_MATERIALS]?.maxSeverity
                ?? shortages[RESOURCE_TYPES.INDUSTRIAL_MATERIALS]?.severity,
            ),
            chips: clamp01(shortages[RESOURCE_TYPES.CHIPS]?.maxSeverity ?? shortages[RESOURCE_TYPES.CHIPS]?.severity),
            compute: computeActive
                ? clamp01(shortages[RESOURCE_TYPES.COMPUTE]?.maxSeverity ?? shortages[RESOURCE_TYPES.COMPUTE]?.severity)
                : 0,
        };
    }

    const aggregated = {
        food: 0,
        medicine: 0,
        ...ammunitionShortageBins(),
        ammunition: 0,
        fuel: 0,
        power: 0,
        industrial_materials: 0,
        chips: 0,
        compute: 0,
    };
    const settlementIds = sandbox?.settlements?.byFactionId?.[factionId] ?? [];
    for (const sid of settlementIds) {
        const settlement = sandbox?.settlements?.byId?.[sid];
        if (!settlement) continue;
        if (settlement.territoryId && state?.territories && state.territories[settlement.territoryId]?.owner !== factionId) {
            continue;
        }
        const raw = sandbox?.economy?.bySettlementId?.[sid]?.shortages || settlement.resourceShortages || {};
        aggregated.food = Math.max(aggregated.food, clamp01(raw[RESOURCE_TYPES.FOOD]?.severity ?? raw.food));
        aggregated.medicine = Math.max(aggregated.medicine, clamp01(raw[RESOURCE_TYPES.MEDICINE]?.severity ?? raw.medicine));
        const ammoBins = ammunitionShortageBins(raw);
        for (const id of AMMUNITION_RESOURCE_TYPES) aggregated[id] = Math.max(aggregated[id], ammoBins[id]);
        aggregated.ammunition = Math.max(aggregated.ammunition, ...Object.values(ammoBins));
        aggregated.fuel = Math.max(aggregated.fuel, clamp01(raw[RESOURCE_TYPES.FUEL]?.severity ?? raw.fuel));
        aggregated.power = Math.max(aggregated.power, clamp01(raw[RESOURCE_TYPES.POWER]?.severity ?? raw.power));
        aggregated.industrial_materials = Math.max(
            aggregated.industrial_materials,
            clamp01(raw[RESOURCE_TYPES.INDUSTRIAL_MATERIALS]?.severity ?? raw.industrial_materials),
        );
        aggregated.chips = Math.max(aggregated.chips, clamp01(raw[RESOURCE_TYPES.CHIPS]?.severity ?? raw.chips));
        if (computeActive) {
            aggregated.compute = Math.max(aggregated.compute, clamp01(raw[RESOURCE_TYPES.COMPUTE]?.severity ?? raw.compute));
        }
    }
    return aggregated;
}

export function computeFactionShortageEffects(state, factionId) {
    const faction = state?.factions?.[factionId];
    const eraIndex = getFactionEraIndex(faction, 3);
    const powerEraActive = eraIndex >= 2;
    const s = resolveFactionResourceShortages(state, factionId);
    const chipResearchMult = s.chips >= 0.25 ? Math.max(0.70, 1 - s.chips * 0.30) : 1.0;
    const computeResearchMult = s.compute >= 0.25 ? Math.max(0.72, 1 - s.compute * 0.28) : 1.0;
    const powerResearchMult = powerEraActive && s.power >= 0.25 ? Math.max(0.76, 1 - s.power * 0.24) : 1.0;
    const researchShortageMult = round3(chipResearchMult * computeResearchMult * powerResearchMult);
    const powerComputeMult = s.power >= 0.25 ? Math.max(0.55, 1 - s.power * 0.42) : 1.0;
    const computeGainMult = s.compute >= 0.25 ? Math.max(0.65, 1 - s.compute * 0.35) : 1.0;
    const ammoFirepowerMult = s.ammunition >= 0.20 ? Math.max(0.45, 1 - s.ammunition * 0.55) : 1.0;
    const fuelLogisticsDurationMult = s.fuel >= 0.20 ? Math.min(2.0, 1 + s.fuel) : 1.0;
    const powerIndustryMult = powerEraActive && s.power >= 0.25 ? Math.max(0.62, 1 - s.power * 0.38) : 1.0;

    return {
        shortages: s,
        chipResearchMult: round3(chipResearchMult),
        computeResearchMult: round3(computeResearchMult),
        powerResearchMult: round3(powerResearchMult),
        researchShortageMult,
        powerComputeMult: round3(powerComputeMult),
        computeGainMult: round3(computeGainMult),
        ammoFirepowerMult: round3(ammoFirepowerMult),
        fuelLogisticsDurationMult: round3(fuelLogisticsDurationMult),
        powerIndustryMult: round3(powerIndustryMult),
    };
}

export function isFuelHeavyEntity(entity) {
    const branch = entity?.metadata?.formationBranch;
    if (branch && getBranchSets().mechanizedOrFuelHeavy.has(branch)) return true;
    return entity?.category === 'vehicle' || entity?.type === 'tank' || entity?.type === 'drone';
}

export function isHeavyEquipmentEntity(entity) {
    const branch = entity?.metadata?.formationBranch;
    if (branch && getBranchSets().heavyEquipment.has(branch)) return true;
    return entity?.category === 'vehicle' || entity?.type === 'tank' || entity?.type === 'drone';
}

export function isAmmoIntensiveEntity(entity) {
    const branch = entity?.metadata?.formationBranch;
    return Boolean(branch && getBranchSets().ammoIntensive.has(branch));
}

export function isHighTechChipEntity(entity) {
    const branch = entity?.metadata?.formationBranch;
    if (branch && getBranchSets().highTechChip.has(branch)) return true;
    return entity?.type === 'drone';
}

/**
 * 计算某个领土（及可选具体编制）在当前各物资缺口下的精确差异化影响。
 */
export function computeTerritoryShortageEffects(state, territory, entity = null) {
    const s = resolveTerritoryResourceShortages(state, territory);
    const evaluatedSupply = Boolean(territory?.has_supply_shortage || Number.isFinite(Number(territory?.supply_capacity)));
    const fieldState = territory ? resolveTerritoryFieldSupplyState(territory) : { isCutOff: false, isLowFieldSupply: false, runningOnFieldSupply: false };
    const isCutOff = Boolean(evaluatedSupply && fieldState.isCutOff);
    const loadRatio = Number(territory?.supply_load_ratio);
    const isOverloaded = Boolean(Number.isFinite(loadRatio) && loadRatio > 1.05);
    const hasSpecificNonFoodShortage = (
        s.ammunition >= 0.25
        || s.fuel >= 0.25
        || s.power >= 0.25
        || s.industrial_materials >= 0.25
        || s.chips >= 0.25
        || s.compute >= 0.25
        || s.medicine >= 0.25
    );
    // 兼容仅手工置位 territory.has_supply_shortage=true（未挂载具体资源缺口）的传统断粮场景
    const legacyGenericStarvation = Boolean(territory?.has_supply_shortage && !hasSpecificNonFoodShortage);

    // 1. 人员饥饿非战斗减员：仅在彻底断线孤立、严重补给超载、或粮食缺口 >= 0.35（及传统无分类断补）时发生！
    //    单纯缺弹药/燃料/电力/建材/芯片/算力绝不让和平驻军莫名掉血减员！
    const foodStarvation = s.food >= 0.35;
    const causesStarvationAttrition = Boolean(isCutOff || isOverloaded || foodStarvation || legacyGenericStarvation);
    const starvationSeverity = causesStarvationAttrition
        ? Math.max(
            isCutOff ? 1.0 : 0,
            isOverloaded ? Math.min(1.0, (loadRatio - 1.0) / 0.85) : 0,
            foodStarvation ? s.food : 0,
            legacyGenericStarvation ? Math.max(0.35, Number(territory?.supply_shortage_severity) || 0.5) : 0,
        )
        : 0;

    // 2. 医疗短缺：不扣满血部队，但大幅拖慢伤兵补员（-45%~-75%），加重战斗伤亡率（+12%~+32%），重伤未愈编队轻度恶化
    const medActive = s.medicine >= 0.25;
    const manpowerHealMult = medActive ? Math.max(0.22, 1 - s.medicine * 0.72) : 1.0;
    const combatAttritionTakenMult = medActive ? (1 + s.medicine * 0.32) : 1.0;
    const woundedDecayFrac = s.medicine >= 0.65 ? (0.012 + (s.medicine - 0.65) * 0.045) : 0;

    // 3. 工业建材短缺：拖慢施工（最高 1.8x）且重装备编制（装甲/炮兵/空海/导弹/防空）补损变慢，步兵几乎不受影响
    const matActive = s.industrial_materials >= 0.25;
    const constructDurationMult = matActive ? Math.min(1.80, 1 + s.industrial_materials * 0.80) : 1.0;
    const heavyEquip = entity ? isHeavyEquipmentEntity(entity) : false;
    const equipmentHealMult = (matActive && heavyEquip)
        ? Math.max(0.28, 1 - s.industrial_materials * 0.68)
        : 1.0;

    // 4. 燃料短缺：装甲/机械化/空海/炮兵 AP 恢复与战力暴跌；纯步兵影响极小；绝不扣血减员
    const fuelActive = s.fuel >= 0.25;
    const fuelHeavy = entity ? isFuelHeavyEntity(entity) : true;
    const fuelApRegenMult = fuelActive
        ? (fuelHeavy ? Math.max(0.28, 1 - s.fuel * 0.68) : Math.max(0.85, 1 - s.fuel * 0.14))
        : 1.0;
    const fuelCombatMult = fuelActive
        ? (fuelHeavy ? Math.max(0.56, 1 - s.fuel * 0.42) : Math.max(0.95, 1 - s.fuel * 0.05))
        : 1.0;

    // 5. 弹药短缺：直接削弱火力与攻防战力（炮兵/导弹/防空尤甚）与要塞压制；绝不扣和平人员
    const ammoActive = s.ammunition >= 0.20;
    const ammoIntensive = entity ? isAmmoIntensiveEntity(entity) : false;
    const ammoCombatMult = ammoActive
        ? (ammoIntensive ? Math.max(0.42, 1 - s.ammunition * 0.56) : Math.max(0.54, 1 - s.ammunition * 0.44))
        : 1.0;
    const ammoFortMult = ammoActive ? Math.max(0.58, 1 - s.ammunition * 0.40) : 1.0;

    // 6. 电力短缺：拖累产线/税收、算力与防空雷达/指挥调度；绝不扣和平人员
    const powerActive = Boolean(territory?.is_blackout || s.power >= 0.25);
    const powerSev = territory?.is_blackout ? Math.max(0.85, s.power) : s.power;
    const powerApRegenMult = powerActive ? Math.max(0.62, 1 - powerSev * 0.35) : 1.0;
    const powerTaxMult = territory?.is_blackout
        ? 0.65
        : (s.power >= 0.30 ? Math.max(0.68, 1 - s.power * 0.32) : 1.0);
    const powerRadarMult = powerActive ? Math.max(0.75, 1 - powerSev * 0.25) : 1.0;

    // 7. 芯片短缺：高科技精确编制战力降效 + 拖慢科研；绝不扣和平人员
    const chipsActive = s.chips >= 0.25;
    const highTech = entity ? isHighTechChipEntity(entity) : false;
    const chipsCombatMult = (chipsActive && highTech)
        ? Math.max(0.72, 1 - s.chips * 0.28)
        : 1.0;

    // 8. 算力短缺：拖慢战略侦察/导弹制导（+15%~+35%）、削弱战略算力产出与科研；绝不扣和平人员
    const computeActive = s.compute >= 0.25 && isComputeEraActive(state?.factions?.[territory?.owner ?? entity?.factionId]);
    const reconStrikeDurationMult = computeActive ? Math.min(1.38, 1 + s.compute * 0.36) : 1.0;

    // 9. 粮食短缺士气与韧性影响
    const foodCombatMult = foodStarvation ? Math.max(0.76, 1 - s.food * 0.22) : 1.0;
    const foodCohesionStressMult = foodStarvation ? (1 + s.food * 0.45) : 1.0;

    const unitCombatResourceMult = round3(
        ammoCombatMult * fuelCombatMult * chipsCombatMult * foodCombatMult,
    );

    return {
        shortages: s,
        isCutOff,
        isOverloaded,
        causesStarvationAttrition,
        starvationSeverity: round3(starvationSeverity),
        manpowerHealMult: round3(manpowerHealMult),
        equipmentHealMult: round3(equipmentHealMult),
        combatAttritionTakenMult: round3(combatAttritionTakenMult),
        woundedDecayFrac: round3(woundedDecayFrac),
        constructDurationMult: round3(constructDurationMult),
        fuelApRegenMult: round3(fuelApRegenMult),
        powerApRegenMult: round3(powerApRegenMult),
        fuelCombatMult: round3(fuelCombatMult),
        ammoCombatMult: round3(ammoCombatMult),
        ammoFortMult: round3(ammoFortMult),
        chipsCombatMult: round3(chipsCombatMult),
        foodCombatMult: round3(foodCombatMult),
        foodCohesionStressMult: round3(foodCohesionStressMult),
        powerTaxMult: round3(powerTaxMult),
        powerRadarMult: round3(powerRadarMult),
        reconStrikeDurationMult: round3(reconStrikeDurationMult),
        unitCombatResourceMult,
    };
}

/**
 * 为 HUD 地块详卡与 MCP 态势快照生成可读的分类短缺标签列表。
 */
export function describeTerritoryShortageEffects(state, territory) {
    if (!territory) return [];
    const s = resolveTerritoryResourceShortages(state, territory);
    const items = [];
    for (const [resourceType, meta] of Object.entries(RESOURCE_SHORTAGE_METADATA)) {
        const sev = s[resourceType] || 0;
        if (sev >= 0.25) {
            items.push({
                resourceType,
                severity: round3(sev),
                severityPct: Math.round(sev * 100),
                labelZh: meta.labelZh,
                labelEn: meta.labelEn,
                effectZh: meta.effectZh,
                effectEn: meta.effectEn,
                tone: meta.tone,
            });
        }
    }
    items.sort((a, b) => b.severity - a.severity);
    return items;
}
