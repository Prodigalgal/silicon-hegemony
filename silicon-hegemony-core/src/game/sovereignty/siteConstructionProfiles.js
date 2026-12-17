import { RESOURCE_TYPES as R } from '../economyResourceCatalog.js';
import { METRES_PER_WORLD_UNIT } from '../physicalScale.js';
import { WORLD_SITE_KINDS as K, SITE_BUILD_DELIVERIES_MAP } from './worldSiteCatalog.js';
import { getAirfieldApron } from './sites/airfieldApronGeometry.js';

// Labour seconds, delivery batches, and material quantities per batch.
// Early and industrial variants describe what each model is built from.
const RULES = {
    [K.CITY]: [112, 6, { [R.WOOD]: 2, [R.STONE]: 2 }, { [R.MASONRY]: 3, [R.METAL]: 2, [R.INDUSTRIAL_MATERIALS]: 1 }],
    [K.FARMLAND]: [18, 1, { [R.WOOD]: 1 }],
    [K.FARMSTEAD]: [30, 2, { [R.LOGS]: 2, [R.STONE]: 1 }],
    [K.RESIDENTIAL_BLOCK]: [44, 2, { [R.LOGS]: 2, [R.STONE]: 1 }, { [R.WOOD]: 2, [R.MASONRY]: 3 }, 62],
    [K.HOSPITAL]: [72, 4, { [R.LOGS]: 3, [R.STONE]: 2, [R.WOOD]: 1 },
        { [R.MASONRY]: 3, [R.METAL]: 1, [R.WOOD]: 2 }, 113],
    [K.REPAIR_WORKSHOP]: [68, 4, { [R.LOGS]: 3, [R.STONE]: 2, [R.WOOD]: 1 },
        { [R.MASONRY]: 2, [R.METAL]: 3, [R.MACHINE_PARTS]: 1 }, 105],
    [K.GRANARY]: [42, 3, { [R.LOGS]: 1, [R.WOOD]: 2 }, { [R.MASONRY]: 2, [R.WOOD]: 2 }],
    [K.MATERIAL_WAREHOUSE]: [48, 3, { [R.LOGS]: 2, [R.STONE]: 1 }, { [R.MASONRY]: 2, [R.METAL]: 2 }],
    [K.AMMO_DEPOT]: [54, 3, { [R.STONE]: 3, [R.WOOD]: 1 }, { [R.MASONRY]: 3, [R.METAL]: 1 }],
    [K.FUEL_DEPOT]: [65, 4, { [R.METAL]: 3, [R.INDUSTRIAL_MATERIALS]: 1 }],
    [K.BARRACKS]: [63, 4, { [R.WOOD]: 2, [R.STONE]: 2 }, { [R.INDUSTRIAL_MATERIALS]: 3 }],
    [K.SUPPLY_DEPOT]: [49, 3, { [R.LOGS]: 2, [R.WOOD]: 1 }, { [R.MASONRY]: 2, [R.WOOD]: 1 }],
    [K.FORTIFICATION]: [75, 5, { [R.STONE]: 3, [R.LOGS]: 1 }, { [R.MASONRY]: 3, [R.METAL]: 2 }],
    [K.TIMBER_BARRICADE]: [15, 1, { [R.LOGS]: 2, [R.WOOD]: 1 }],
    [K.SANDBAG_WALL]: [18, 1, { [R.STONE]: 2, [R.INDUSTRIAL_MATERIALS]: 1 }],
    [K.SANDBAG_EMPLACEMENT]: [26, 2, { [R.STONE]: 2, [R.WOOD]: 1, [R.INDUSTRIAL_MATERIALS]: 1 }],
    [K.CITY_WALL]: [41, 3, { [R.STONE]: 3, [R.LOGS]: 1 }, { [R.MASONRY]: 3, [R.METAL]: 1 }],
    [K.CONCRETE_BUNKER]: [62, 4, { [R.MASONRY]: 3, [R.METAL]: 2 }],
    [K.LANDMINE]: [12, 1, {}],
    // The first factory must be buildable before a town can produce industrial materials.
    [K.CIVILIAN_FACTORY]: [91, 5, { [R.WOOD]: 2, [R.STONE]: 3 }, { [R.MASONRY]: 2, [R.METAL]: 2, [R.WOOD]: 2 }],
    [K.MILITARY_FACTORY]: [102, 6, { [R.WOOD]: 2, [R.STONE]: 2, [R.METAL]: 1 }, { [R.MASONRY]: 2, [R.METAL]: 3, [R.INDUSTRIAL_MATERIALS]: 1 }],
    [K.MOTOR_POOL]: [71, 4, { [R.MASONRY]: 2, [R.METAL]: 2 }],
    [K.AIRBASE]: [204, 10, { [R.STONE]: 3, [R.MASONRY]: 3, [R.METAL]: 2, [R.INDUSTRIAL_MATERIALS]: 2 }],
    [K.NAVAL_BASE]: [82, 5, { [R.LOGS]: 3, [R.STONE]: 2 }, { [R.MASONRY]: 3, [R.METAL]: 3 }, 127],
    [K.AIR_DEFENSE_SITE]: [77, 5, { [R.MASONRY]: 2, [R.METAL]: 2, [R.MACHINE_PARTS]: 1 }],
    [K.AA_MG_TURRET]: [48, 3, { [R.STONE]: 2, [R.METAL]: 1 }],
    [K.MISSILE_SILO]: [165, 8, { [R.MASONRY]: 4, [R.METAL]: 3, [R.MACHINE_PARTS]: 1 }],
    [K.SERVER_NODE]: [80, 4, { [R.METAL]: 2, [R.MASONRY]: 2, [R.CHIPS]: 1 }],
    [K.PROPAGANDA_TOWER]: [62, 4, { [R.WOOD]: 2, [R.STONE]: 1 }, { [R.MASONRY]: 2, [R.METAL]: 2 }],
    [K.FORESTRY_CAMP]: [27, 2, { [R.LOGS]: 2, [R.STONE]: 1 }],
    [K.QUARRY]: [37, 3, { [R.LOGS]: 2, [R.WOOD]: 1 }],
    [K.ORE_MINE]: [55, 4, { [R.LOGS]: 2, [R.STONE]: 2 }, { [R.WOOD]: 2, [R.STONE]: 2 }],
    [K.COAL_MINE]: [77, 5, { [R.WOOD]: 2, [R.METAL]: 2, [R.STONE]: 1 }],
    [K.OIL_WELL]: [81, 6, { [R.METAL]: 3, [R.MASONRY]: 2, [R.INDUSTRIAL_MATERIALS]: 1 }],
    [K.SAWMILL]: [50, 4, { [R.LOGS]: 3, [R.STONE]: 1 }, { [R.LOGS]: 2, [R.METAL]: 2 }],
    [K.MASONRY_KILN]: [43, 3, { [R.STONE]: 3, [R.LOGS]: 1 }],
    [K.SMELTER]: [84, 6, { [R.STONE]: 3, [R.WOOD]: 2 }, { [R.STONE]: 3, [R.MASONRY]: 2, [R.WOOD]: 1 }],
    [K.MACHINE_WORKS]: [109, 7, { [R.MASONRY]: 2, [R.METAL]: 3, [R.INDUSTRIAL_MATERIALS]: 2 }],
    [K.POWER_PLANT]: [96, 5, { [R.MASONRY]: 2, [R.METAL]: 2, [R.WOOD]: 1 }],
    [K.REFINERY]: [137, 8, { [R.MASONRY]: 2, [R.METAL]: 3, [R.MACHINE_PARTS]: 2 }],
    [K.ARTILLERY_FACTORY]: [85, 6, { [R.STONE]: 2, [R.WOOD]: 3, [R.METAL]: 1 }, { [R.MASONRY]: 2, [R.METAL]: 3, [R.MACHINE_PARTS]: 1 }, 126],
    [K.TANK_FACTORY]: [157, 8, { [R.MASONRY]: 3, [R.METAL]: 4, [R.MACHINE_PARTS]: 2 }],
    [K.VEHICLE_FACTORY]: [57, 4, { [R.LOGS]: 2, [R.WOOD]: 2, [R.STONE]: 1 }, { [R.MASONRY]: 2, [R.METAL]: 3, [R.MACHINE_PARTS]: 1 }, 103],
    [K.RAIL_WORKS]: [138, 8, { [R.MASONRY]: 3, [R.METAL]: 4, [R.MACHINE_PARTS]: 1 }],
    [K.SHIPYARD]: [76, 6, { [R.LOGS]: 3, [R.WOOD]: 2, [R.STONE]: 1 }, { [R.MASONRY]: 3, [R.METAL]: 4, [R.MACHINE_PARTS]: 1 }, 162],
    [K.AIRCRAFT_FACTORY]: [180, 9, { [R.MASONRY]: 3, [R.METAL]: 4, [R.MACHINE_PARTS]: 3 }],
    [K.MISSILE_FACTORY]: [189, 9, { [R.MASONRY]: 3, [R.METAL]: 4, [R.MACHINE_PARTS]: 3, [R.CHIPS]: 1 }],
};

export function getSiteConstructionPlan(kind, eraIndex = 3, {
    upgrading = false, modelExpansion = 1, runwayLength = 0, runway = null,
} = {}) {
    const [seconds, batches, earlyCargo, modernCargo, modernSeconds] = RULES[kind]
        ?? [50, SITE_BUILD_DELIVERIES_MAP[kind] ?? 3, { [R.INDUSTRIAL_MATERIALS]: 3 }];
    const advanced = eraIndex >= 2;
    const expansionFactor = upgrading ? 0.72 + (Math.max(1, modelExpansion) - 1) * 0.16 : 1;
    const stripLength = runway?.length ?? runwayLength;
    const runwayFactor = kind === K.AIRBASE && stripLength > 0 ? 0.6 + stripLength * METRES_PER_WORLD_UNIT / 480 : 1;
    const apron = kind === K.AIRBASE && !upgrading ? getAirfieldApron(runway) : null;
    const apronArea = apron ? (apron.end - apron.start) * (apron.outside - apron.inside) : 0;
    const pavingFactor = runwayFactor * (1 + apronArea / 52000);
    return {
        constructionLaborSeconds: Math.round((advanced ? modernSeconds ?? seconds : seconds) * expansionFactor * pavingFactor),
        materialsRequired: Math.max(1, Math.ceil(batches * expansionFactor * pavingFactor)),
        constructionRecipe: { ...(advanced ? modernCargo ?? earlyCargo : earlyCargo) },
    };
}

export function getConstructionCargoTotal(recipe, batches) {
    return Object.fromEntries(Object.entries(recipe ?? {}).map(([resource, amount]) => [resource, amount * batches]));
}
