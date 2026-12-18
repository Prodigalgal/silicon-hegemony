/**
 * @file productionLineCatalog.js
 * @description Modern production line catalog for city industry, logistics, and strategic stockpiles.
 */

import { AMMUNITION_RESOURCE_TYPES, RESOURCE_TYPES } from './economyResourceCatalog.js';

export const PRODUCTION_LINE_TYPES = Object.freeze({
    FOOD_PROCESSING: 'food_processing',
    SAWMILL: 'sawmill',
    METAL_SMELTING: 'metal_smelting',
    MASONRY: 'masonry',
    POWER_GRID: 'power_grid',
    CIVIC_POWER_PLANT: 'civic_power_plant',
    FUEL_REFINING: 'fuel_refining',
    MATERIALS_PLANT: 'materials_plant',
    MACHINE_PARTS: 'machine_parts',
    INFANTRY_EQUIPMENT: 'infantry_equipment',
    AMMUNITION_WORKSHOP: 'ammunition_workshop', // bullet line; existing focus id
    SHELL_WORKSHOP: 'shell_workshop',
    MISSILE_WORKSHOP: 'missile_workshop',
    ARROW_WORKSHOP: 'arrow_ammunition_workshop',
    JAVELIN_WORKSHOP: 'javelin_ammunition_workshop',
    STONE_WORKSHOP: 'stone_ammunition_workshop',
    PELLET_WORKSHOP: 'pellet_ammunition_workshop',
    MEDICAL_SUPPLY: 'medical_supply',
    CHIP_FAB: 'chip_fab',
    DATA_CENTER: 'data_center',
});

const LINE = PRODUCTION_LINE_TYPES;
export const AMMO_WORKSHOP_TYPES = Object.freeze([
    LINE.AMMUNITION_WORKSHOP, LINE.SHELL_WORKSHOP, LINE.MISSILE_WORKSHOP,
    LINE.ARROW_WORKSHOP, LINE.JAVELIN_WORKSHOP, LINE.STONE_WORKSHOP, LINE.PELLET_WORKSHOP,
]);

// These game SKUs share a single capacity budget, but each line has its own bin and cap.
function ammunitionWorkshop(id, resource) {
    return Object.freeze({
        id, nameKey: 'productionLines.' + id + '.name', category: 'military',
        outputModifierKey: 'ammunitionEfficiency',
        earlyInputPerSlot: { [RESOURCE_TYPES.WOOD]: 1.5, [RESOURCE_TYPES.METAL]: 0.48 },
        inputPerSlot: {
            [RESOURCE_TYPES.POWER]: 1.0,
            [RESOURCE_TYPES.FUEL]: 0.18,
            [RESOURCE_TYPES.INDUSTRIAL_MATERIALS]: 1.25,
            [RESOURCE_TYPES.METAL]: 0.82,
        },
        outputPerSlot: { [resource]: 4.2 },
    });
}

export const PRODUCTION_LINE_PROFILES = Object.freeze({
    [PRODUCTION_LINE_TYPES.SAWMILL]: Object.freeze({
        id: PRODUCTION_LINE_TYPES.SAWMILL,
        nameKey: 'productionLines.sawmill.name',
        category: 'industry',
        inputPerSlot: { [RESOURCE_TYPES.LOGS]: 3 },
        outputPerSlot: { [RESOURCE_TYPES.WOOD]: 2.3 },
    }),
    [PRODUCTION_LINE_TYPES.METAL_SMELTING]: Object.freeze({
        id: PRODUCTION_LINE_TYPES.METAL_SMELTING,
        nameKey: 'productionLines.metal_smelting.name',
        category: 'industry',
        inputPerSlot: { [RESOURCE_TYPES.ORE]: 2.8, [RESOURCE_TYPES.POWER]: 0.45 },
        earlyInputPerSlot: { [RESOURCE_TYPES.ORE]: 2.8, [RESOURCE_TYPES.LOGS]: 0.8 },
        outputPerSlot: { [RESOURCE_TYPES.METAL]: 1.9 },
    }),
    [PRODUCTION_LINE_TYPES.FOOD_PROCESSING]: Object.freeze({
        id: PRODUCTION_LINE_TYPES.FOOD_PROCESSING,
        nameKey: 'productionLines.food_processing.name',
        category: 'civilian',
        outputModifierKey: 'foodProduction',
        harvestInputPerSlot: { [RESOURCE_TYPES.GRAIN]: 4, [RESOURCE_TYPES.POWER]: 0.40 },
        manualHarvestInputPerSlot: { [RESOURCE_TYPES.GRAIN]: 4 },
        inputPerSlot: {
            [RESOURCE_TYPES.POWER]: 0.40,
        },
        outputPerSlot: {
            [RESOURCE_TYPES.FOOD]: 3.1,
        },
    }),
    [PRODUCTION_LINE_TYPES.POWER_GRID]: Object.freeze({
        id: PRODUCTION_LINE_TYPES.POWER_GRID,
        nameKey: 'productionLines.power_grid.name',
        category: 'infrastructure',
        outputModifierKey: 'powerProduction',
        inputPerSlot: {
            [RESOURCE_TYPES.FUEL]: 0.22,
            [RESOURCE_TYPES.INDUSTRIAL_MATERIALS]: 0.15,
        },
        outputPerSlot: {
            [RESOURCE_TYPES.POWER]: 11.5,
        },
    }),
    [PRODUCTION_LINE_TYPES.CIVIC_POWER_PLANT]: Object.freeze({
        id: PRODUCTION_LINE_TYPES.CIVIC_POWER_PLANT,
        nameKey: 'productionLines.civic_power_plant.name',
        category: 'infrastructure',
        outputModifierKey: 'powerProduction',
        inputPerSlot: Object.freeze({ [RESOURCE_TYPES.FUEL]:0.22, [RESOURCE_TYPES.INDUSTRIAL_MATERIALS]:0.15 }),
        outputPerSlot: Object.freeze({ [RESOURCE_TYPES.POWER]:7.2 }),
    }),
    [PRODUCTION_LINE_TYPES.MASONRY]: Object.freeze({
        id: PRODUCTION_LINE_TYPES.MASONRY,
        nameKey: 'productionLines.masonry.name',
        category: 'industry',
        inputPerSlot: { [RESOURCE_TYPES.STONE]: 3, [RESOURCE_TYPES.COAL]: 0.8 },
        earlyInputPerSlot: { [RESOURCE_TYPES.STONE]: 3, [RESOURCE_TYPES.LOGS]: 0.8 },
        outputPerSlot: { [RESOURCE_TYPES.MASONRY]: 2.6 },
    }),
    [PRODUCTION_LINE_TYPES.FUEL_REFINING]: Object.freeze({
        id: PRODUCTION_LINE_TYPES.FUEL_REFINING,
        nameKey: 'productionLines.fuel_refining.name',
        category: 'logistics',
        outputModifierKey: 'fuelProduction',
        inputPerSlot: {
            [RESOURCE_TYPES.POWER]: 0.65,
            [RESOURCE_TYPES.INDUSTRIAL_MATERIALS]: 0.22,
            [RESOURCE_TYPES.CRUDE_OIL]: 2.0,
        },
        outputPerSlot: {
            [RESOURCE_TYPES.FUEL]: 4.8,
        },
    }),
    [PRODUCTION_LINE_TYPES.MATERIALS_PLANT]: Object.freeze({
        id: PRODUCTION_LINE_TYPES.MATERIALS_PLANT,
        nameKey: 'productionLines.materials_plant.name',
        category: 'industry',
        outputModifierKey: 'materialsProduction',
        inputPerSlot: {
            [RESOURCE_TYPES.POWER]: 0.85,
            [RESOURCE_TYPES.METAL]: 0.72,
            [RESOURCE_TYPES.MASONRY]: 1.8,
            [RESOURCE_TYPES.WOOD]: 0.75,
        },
        earlyInputPerSlot: { [RESOURCE_TYPES.STONE]: 2.2, [RESOURCE_TYPES.WOOD]: 1.1 },
        outputPerSlot: {
            [RESOURCE_TYPES.INDUSTRIAL_MATERIALS]: 5.4,
        },
    }),
    [PRODUCTION_LINE_TYPES.MACHINE_PARTS]: Object.freeze({
        id: PRODUCTION_LINE_TYPES.MACHINE_PARTS,
        nameKey: 'productionLines.machine_parts.name',
        category: 'industry',
        inputPerSlot: { [RESOURCE_TYPES.METAL]: 2.6, [RESOURCE_TYPES.POWER]: 0.85, [RESOURCE_TYPES.FUEL]: 0.46 },
        outputPerSlot: { [RESOURCE_TYPES.MACHINE_PARTS]: 1.9 },
    }),
    [PRODUCTION_LINE_TYPES.INFANTRY_EQUIPMENT]: Object.freeze({
        id: PRODUCTION_LINE_TYPES.INFANTRY_EQUIPMENT,
        nameKey: 'productionLines.infantry_equipment.name',
        category: 'military',
        inputPerSlot: { [RESOURCE_TYPES.WOOD]: 0.72, [RESOURCE_TYPES.METAL]: 1.75, [RESOURCE_TYPES.POWER]: 0.55 },
        earlyInputPerSlot: { [RESOURCE_TYPES.WOOD]: 1.5, [RESOURCE_TYPES.METAL]: 0.8 },
        outputPerSlot: { [RESOURCE_TYPES.INFANTRY_EQUIPMENT]: 2.8 },
    }),
    ...Object.fromEntries(AMMO_WORKSHOP_TYPES.map((id, i) => [id, ammunitionWorkshop(id, AMMUNITION_RESOURCE_TYPES[i])])),
    [PRODUCTION_LINE_TYPES.MEDICAL_SUPPLY]: Object.freeze({
        id: PRODUCTION_LINE_TYPES.MEDICAL_SUPPLY,
        nameKey: 'productionLines.medical_supply.name',
        category: 'civilian',
        outputModifierKey: 'medicineProduction',
        inputPerSlot: {
            [RESOURCE_TYPES.POWER]: 0.40,
            [RESOURCE_TYPES.INDUSTRIAL_MATERIALS]: 0.45,
        },
        outputPerSlot: {
            [RESOURCE_TYPES.MEDICINE]: 1.65,
        },
    }),
    [PRODUCTION_LINE_TYPES.CHIP_FAB]: Object.freeze({
        id: PRODUCTION_LINE_TYPES.CHIP_FAB,
        nameKey: 'productionLines.chip_fab.name',
        category: 'digital',
        outputModifierKey: 'chipProduction',
        inputPerSlot: {
            [RESOURCE_TYPES.POWER]: 1.5,
            [RESOURCE_TYPES.INDUSTRIAL_MATERIALS]: 1.0,
            [RESOURCE_TYPES.METAL]: 0.24,
        },
        outputPerSlot: {
            [RESOURCE_TYPES.CHIPS]: 2.5,
        },
    }),
    [PRODUCTION_LINE_TYPES.DATA_CENTER]: Object.freeze({
        id: PRODUCTION_LINE_TYPES.DATA_CENTER,
        nameKey: 'productionLines.data_center.name',
        category: 'digital',
        outputModifierKey: 'computeProduction',
        inputPerSlot: {
            [RESOURCE_TYPES.POWER]: 1.9,
            [RESOURCE_TYPES.CHIPS]: 0.24,
        },
        outputPerSlot: {
            [RESOURCE_TYPES.COMPUTE]: 4.6,
        },
    }),
});

export const PRODUCTION_LINE_TYPE_VALUES = Object.freeze(Object.values(PRODUCTION_LINE_TYPES));

/**
 * 冻结后的 profile 只读列表。
 *
 * `listProductionLineProfiles()` 会为每个 profile 生成浅拷贝，适合需要独立副本的调用方；
 * 但经济 tick 会对每个 settlement 遍历全部生产线类型，拷贝会变成显著的无谓分配。
 * 消费方只读 profile 时请使用本列表，避免重复分配。
 */
export const PRODUCTION_LINE_PROFILE_LIST = Object.freeze(Object.values(PRODUCTION_LINE_PROFILES));

export function listProductionLineProfiles() {
    return PRODUCTION_LINE_TYPE_VALUES.map((lineType) => ({ ...PRODUCTION_LINE_PROFILES[lineType] }));
}

export function listProductionLineProfilesReadOnly() {
    return PRODUCTION_LINE_PROFILE_LIST;
}

export function getProductionLineProfile(lineType) {
    const profile = PRODUCTION_LINE_PROFILES[lineType];
    return profile ? { ...profile } : null;
}
