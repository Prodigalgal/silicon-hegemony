// Each row is [largest physical ground span in metres, height above grade in
// metres, authored height above the model's grade]. The outline supplies the
// other horizontal dimension and includes yards, pads and docks as authored.
export const INDUSTRY_SITE_MODEL_DIMENSIONS = Object.freeze({
    forestry_camp: [16, 4.6, 1], ore_mine: [21, 9, 1], quarry: [24, 5.5, 1], coal_mine: [23, 12, 1],
    oil_well: [18, 11, 1], sawmill: [19, 6.5, 1], masonry_kiln: [15, 7, 1], smelter: [23, 13, 1],
    power_plant: [28, 14, 1], refinery: [37, 18, 1], machine_works: [27, 9, 1], artillery_factory: [33, 10, 1], tank_factory: [46, 13, 1],
    vehicle_factory: [31, 9, 1], rail_works: [49, 13, 1], shipyard: [53, 18, 1], aircraft_factory: [64, 18, 1],
    missile_factory: [32, 13, 1],
});

export const AIRBASE_MODEL_SCALE = 0.4;

export const SITE_MODEL_DIMENSIONS = Object.freeze({
    ...Object.fromEntries(Object.entries(INDUSTRY_SITE_MODEL_DIMENSIONS).map(([kind, dimensions]) => [`site.${kind}`, dimensions])),
    'site.capital.primitive': [22, 8, 1.132],
    'site.capital.classical': [34, 16, 1.732],
    'site.capital.modern': [42, 28, 1.56],
    'site.capital.silicon': [46, 37, 2.004],
    'site.town.ancient': [18, 7.5, 1.372],
    'site.town.modern': [30, 17, 1.512],
    'site.town.silicon': [32, 21, 1.341],
    'site.farmstead.ancient': [15, 4.7, 0.712],
    'site.farmstead.silicon': [17, 5.5, 0.455],
    'site.granary.ancient': [8, 5.5, 0.892],
    'site.granary.modern': [18, 8.5, 0.755],
    'site.warehouse.ancient': [8.6, 4.7, 0.732],
    'site.warehouse.modern': [16, 6.5, 0.562],
    'site.residential.ancient': [9, 4.4, 0.52],
    'site.residential.modern': [16, 13.2, 0.745],
    'site.residential.silicon': [17, 18, 0.8725],
    'site.fort.ancient': [13, 9, 1.152],
    'site.fort.modern': [14, 5.5, 0.672],
    'site.fort.silicon': [15, 6.2, 0.58],
    'site.timber_barricade': [3.2, 1.35, 0.41],
    'site.sandbag_wall': [3.6, 0.85, 0.265],
    'site.city_wall': [8.5, 4.2, 0.59],
    'site.sandbag_emplacement': [4, 1.14, 0.353],
    'site.concrete_bunker': [4.8, 2.45, 0.4],
    'site.barracks': [14, 5.8, 0.822],
    'site.mil_factory': [25, 12, 0.82],
    'site.civ_factory': [20, 9, 0.66],
    'site.ammo_depot': [12, 4.7, 0.552],
    'site.fuel_depot': [15, 6.3, 0.435],
    'site.supply_depot': [14, 6, 0.652],
    'site.airbase': [44 * AIRBASE_MODEL_SCALE, 10 * AIRBASE_MODEL_SCALE, 0.67],
    'site.naval_base.ancient': [18, 5, 0.632],
    'site.naval_base': [31, 9, 0.675],
    'site.server_node': [16, 11, 1.048],
    'site.missile_silo': [10, 4, 0.375],
    'site.air_defense_sam': [11, 5.5, 0.665],
    'site.aa_mg_turret': [5.5, 2.8, 0.512],
    'site.motor_pool': [23, 6, 0.672],
    'site.hospital': [17, 7.2, 0.458],
    'site.repair_workshop': [18.3, 7.5, 0.474],
    'site.farmland': [12, 1.5, 0.17],
    'site.landmine': [0.35, 0.065, 0.102],
    'site.ruin_rubble': [8, 1.3, 0.2857],
});

export function getSiteExpansionSteps(site) {
    if (site?.status === 'ruined') return 0;
    // Levels predating construction footprints described economic upgrades.
    return Math.max(0, Math.min(3, Math.trunc(Number(site?.modelExpansion) || 0)));
}
