/**
 * @file artAssetContracts.js
 * @description 美术资产、骨骼资源与渲染/玩法系统解耦的核心契约层：
 * - 定义跨系统稳定的逻辑资产 ID（5 时代单位 / 建筑设施 / 阵地炮塔 / 载具与货载 / 3D 发射物 / 战略设施 / 战术编组 / 骨骼 / VFX 配方）；
 * - 定义每类 InstancedMesh 渲染槽位 Schema，保证程序化几何体与外部 GLB/glTF 美术模型 100% 互通；
 * - 提供几何体与骨骼关节属性完整性校验，确保后续更换任意 3D 建模时游戏逻辑、碰撞与动画零错乱。
 */

import { validateRigAttributes } from './rigAssetCatalog.js';
import { VEHICLE_PART_SLOTS } from './rig/vehiclePartSlots.js';

export const ASSET_DOMAINS = Object.freeze({
    UNIT: 'unit',
    RIG: 'rig',
    SITE: 'site',
    SITE_TURRET: 'site_turret',
    CONVOY: 'convoy',
    PROJECTILE: 'projectile',
    TACTICAL_UNIT: 'tactical_unit',
    STRUCTURE: 'structure',
    VFX: 'vfx',
});

export const ASSET_SLOT_SCHEMAS = Object.freeze({
    unit_voxel: Object.freeze({
        required: Object.freeze(['hull', 'accent', 'dark']),
        optional: Object.freeze([]),
    }),
    site_pbr: Object.freeze({
        required: Object.freeze(['natural']),
        optional: Object.freeze(['accent', 'glow']),
    }),
    turret_pair: Object.freeze({
        required: Object.freeze(['turret', 'barrel']),
        optional: Object.freeze(['access']),
    }),
    vehicle_tri: Object.freeze({
        required: Object.freeze(['primary', 'secondary', 'accent']),
        optional: VEHICLE_PART_SLOTS,
    }),
    horse_cart: Object.freeze({
        required: Object.freeze([
            'primary',
            'secondary',
            'accent',
            'horseLegsA',
            'horseLegsB',
            'cargoGrain',
            'cargoMaterials',
            'cargoAmmo',
            'cargoTrade',
            'cargoRefugee',
        ]),
        optional: Object.freeze([]),
    }),
    airdrop_crate: Object.freeze({
        required: Object.freeze(['crate', 'parachute', 'beacon']),
        optional: Object.freeze([]),
    }),
    missile_tri: Object.freeze({
        required: Object.freeze(['body', 'accent', 'thruster']),
        optional: Object.freeze([]),
    }),
    projectile_single: Object.freeze({
        required: Object.freeze(['body']),
        optional: Object.freeze([]),
    }),
});

export const UNIT_ASSET_IDS = Object.freeze({
    // ─── Era 0：原始部落专属模型（保持既有 ANCIENT 资产 ID 100% 向后兼容） ───
    SPEARMAN_ANCIENT: 'unit.spearman.ancient',
    ARCHER_ANCIENT: 'unit.archer.ancient',
    CHARIOT_ANCIENT: 'unit.chariot.ancient',
    JAVELIN_ANCIENT: 'unit.javelin.ancient',
    SHIELDBEARER_ANCIENT: 'unit.shieldbearer.ancient',
    CLUB_MILITIA_ANCIENT: 'unit.club_militia.ancient',
    TRIBAL_CHIEF_ANCIENT: 'unit.tribal_chief.ancient',
    PIONEER_PRIMITIVE: 'unit.pioneer.primitive',
    WORKER_PRIMITIVE: 'unit.worker.primitive',
    CIVILIAN_PRIMITIVE: 'unit.civilian.primitive',

    // ─── Era 1：古典铁器专属模型 ───
    HOPLITE_CLASSICAL: 'unit.hoplite.classical',
    LONGBOW_CLASSICAL: 'unit.longbow.classical',
    CROSSBOW_CLASSICAL: 'unit.crossbow.classical',
    WAR_CHARIOT_CLASSICAL: 'unit.war_chariot.classical',
    PELTAST_CLASSICAL: 'unit.peltast.classical',
    TOWER_SHIELD_CLASSICAL: 'unit.tower_shield.classical',
    CAVALRY_ANCIENT: 'unit.cavalry.ancient',
    CATAPULT_ANCIENT: 'unit.catapult.ancient',
    LEVY_MILITIA_CLASSICAL: 'unit.levy_militia.classical',
    SAPPER_CLASSICAL: 'unit.sapper.classical',
    CENTURION_CLASSICAL: 'unit.centurion.classical',
    MASON_CLASSICAL: 'unit.mason.classical',
    PEASANT_CLASSICAL: 'unit.peasant.classical',

    // ─── Era 2：蒸汽工业专属模型 ───
    RIFLEMAN_INDUSTRIAL: 'unit.rifleman.industrial',
    SHARPSHOOTER_INDUSTRIAL: 'unit.sharpshooter.industrial',
    MAXIM_MG_INDUSTRIAL: 'unit.maxim_mg.industrial',
    ARMORED_CAR_INDUSTRIAL: 'unit.armored_car.industrial',
    AT_GRENADIER_INDUSTRIAL: 'unit.at_grenadier.industrial',
    STORMTROOPER_INDUSTRIAL: 'unit.stormtrooper.industrial',
    LANDSHIP_INDUSTRIAL: 'unit.landship.industrial',
    HOWITZER_INDUSTRIAL: 'unit.howitzer.industrial',
    FIELD_HOWITZER: 'unit.howitzer.towed',
    FIELD_HOWITZER_INDUSTRIAL: 'unit.howitzer.towed.industrial',
    FIELD_HOWITZER_SILICON: 'unit.howitzer.towed.silicon',
    MEDIC_EARLY: 'unit.medic.early',
    MEDIC_CLASSICAL: 'unit.medic.classical',
    REPAIR_TECHNICIAN_PRIMITIVE: 'unit.repair_technician.primitive',
    REPAIR_TECHNICIAN_CLASSICAL: 'unit.repair_technician.classical',
    REPAIR_TECHNICIAN_INDUSTRIAL: 'unit.repair_technician.industrial',
    REPAIR_TECHNICIAN_SILICON: 'unit.repair_technician.silicon',
    ZOMBIE_HORDE_PRIMITIVE: 'unit.zombie_horde.primitive',
    ZOMBIE_HORDE_CLASSICAL: 'unit.zombie_horde.classical',
    ZOMBIE_HORDE_INDUSTRIAL: 'unit.zombie_horde.industrial',
    ZOMBIE_HORDE_SILICON: 'unit.zombie_horde.silicon',
    MEDIC_INDUSTRIAL: 'unit.medic.industrial',
    MEDIC_MODERN: 'unit.medic.modern',
    MEDIC_SILICON: 'unit.medic.silicon',
    REPAIR_TECHNICIAN: 'unit.repair_technician',
    ANTI_TANK_GUN: 'unit.anti-tank-gun.towed',
    ANTI_TANK_GUN_INDUSTRIAL: 'unit.anti-tank-gun.towed.industrial',
    ANTI_TANK_GUN_SILICON: 'unit.anti-tank-gun.towed.silicon',
    FLAK_TRUCK_INDUSTRIAL: 'unit.flak_truck.industrial',
    SAM_INDUSTRIAL: 'unit.sam_vehicle.industrial',
    MILITIA_INDUSTRIAL: 'unit.militia.industrial',
    PIONEER_INDUSTRIAL: 'unit.pioneer.industrial',
    OFFICER_INDUSTRIAL: 'unit.officer.industrial',
    WORKER_INDUSTRIAL: 'unit.worker.industrial',
    CIVILIAN_INDUSTRIAL: 'unit.civilian.industrial',

    // ─── Era 3：现代机械化专属模型 ───
    RIFLEMAN_MODERN: 'unit.rifleman.modern',
    MG_TROOPER_MODERN: 'unit.mg_trooper.modern',
    TANK_MODERN: 'unit.tank.modern',
    ARTILLERY_MODERN: 'unit.artillery.modern',
    AA_VEHICLE_MODERN: 'unit.aa_vehicle.modern',
    PIONEER_MODERN: 'unit.pioneer.modern',
    CAPTAIN_MODERN: 'unit.captain.modern',
    WORKER_MODERN: 'unit.worker.modern',
    CIVILIAN_MODERN: 'unit.civilian.modern',
    MILITIA_MODERN: 'unit.militia.modern',
    SNIPER_MODERN: 'unit.sniper.modern',
    IFV_MODERN: 'unit.ifv.modern',
    ROCKET_TROOPER_MODERN: 'unit.rocket_trooper.modern',
    BREACHER_MODERN: 'unit.breacher.modern',
    SAM_VEHICLE_MODERN: 'unit.sam_vehicle.modern',

    // ─── Era 4：硅基霸权专属模型 ───
    RIFLEMAN_SILICON: 'unit.rifleman.silicon',
    SNIPER_SILICON: 'unit.sniper.silicon',
    MG_TROOPER_SILICON: 'unit.mg_trooper.silicon',
    IFV_SILICON: 'unit.ifv.silicon',
    ROCKET_TROOPER_SILICON: 'unit.rocket_trooper.silicon',
    VANGUARD_SILICON: 'unit.vanguard.silicon',
    TANK_SILICON: 'unit.tank.silicon',
    ARTILLERY_SILICON: 'unit.artillery.silicon',
    AA_VEHICLE_SILICON: 'unit.aa_vehicle.silicon',
    SAM_VEHICLE_SILICON: 'unit.sam_vehicle.silicon',
    MILITIA_SILICON: 'unit.militia.silicon',
    PIONEER_SILICON: 'unit.pioneer.silicon',
    CAPTAIN_SILICON: 'unit.captain.silicon',
    WORKER_SILICON: 'unit.worker.silicon',
    CIVILIAN_SILICON: 'unit.civilian.silicon',

    // ─── 全球危机特殊单位 ───
    ZOMBIE_HORDE: 'unit.zombie_horde',
});

export const SITE_ASSET_IDS = Object.freeze({
    CAPITAL_PRIMITIVE: 'site.capital.primitive',
    CAPITAL_CLASSICAL: 'site.capital.classical',
    CAPITAL_MODERN: 'site.capital.modern',
    CAPITAL_SILICON: 'site.capital.silicon',
    TOWN_ANCIENT: 'site.town.ancient',
    TOWN_MODERN: 'site.town.modern',
    TOWN_SILICON: 'site.town.silicon',
    FARMSTEAD_ANCIENT: 'site.farmstead.ancient',
    FARMSTEAD_SILICON: 'site.farmstead.silicon',
    GRANARY_ANCIENT: 'site.granary.ancient',
    GRANARY_MODERN: 'site.granary.modern',
    WAREHOUSE_ANCIENT: 'site.warehouse.ancient',
    WAREHOUSE_MODERN: 'site.warehouse.modern',
    RESIDENTIAL_ANCIENT: 'site.residential.ancient',
    RESIDENTIAL_MODERN: 'site.residential.modern',
    RESIDENTIAL_SILICON: 'site.residential.silicon',
    FORT_ANCIENT: 'site.fort.ancient',
    FORT_MODERN: 'site.fort.modern',
    FORT_SILICON: 'site.fort.silicon',
    TIMBER_BARRICADE: 'site.timber_barricade',
    SANDBAG_WALL: 'site.sandbag_wall',
    CITY_WALL: 'site.city_wall',
    SANDBAG_EMPLACEMENT: 'site.sandbag_emplacement',
    CONCRETE_BUNKER: 'site.concrete_bunker',
    LANDMINE: 'site.landmine',
    BARRACKS: 'site.barracks',
    MIL_FACTORY: 'site.mil_factory',
    CIV_FACTORY: 'site.civ_factory',
    AMMO_DEPOT: 'site.ammo_depot',
    FUEL_DEPOT: 'site.fuel_depot',
    SUPPLY_DEPOT: 'site.supply_depot',
    AIRBASE: 'site.airbase',
    AIRFIELD_APRON: 'site.airfield_apron',
    NAVAL_BASE_ANCIENT: 'site.naval_base.ancient',
    NAVAL_BASE: 'site.naval_base',
    SERVER_NODE: 'site.server_node',
    MISSILE_SILO: 'site.missile_silo',
    AIR_DEFENSE_SAM: 'site.air_defense_sam',
    AA_MG_TURRET: 'site.aa_mg_turret',
    MOTOR_POOL: 'site.motor_pool',
    HOSPITAL: 'site.hospital',
    REPAIR_WORKSHOP: 'site.repair_workshop',
    FARMLAND: 'site.farmland',
    RUIN_RUBBLE: 'site.ruin_rubble',
});

export const SITE_TURRET_ASSET_IDS = Object.freeze({
    AA_MG: 'site_turret.aa_mg',
    SAM: 'site_turret.sam',
    MISSILE_SILO: 'site_turret.missile_silo',
});

export const CONVOY_ASSET_IDS = Object.freeze({
    WOODEN_CART: 'convoy.cart.wooden',
    SUPPORT_TRUCK: 'convoy.truck.support',
    LOCOMOTIVE: 'convoy.rail.locomotive',
    CARGO_WAGON: 'convoy.rail.cargo_wagon',
    FUEL_TANKER: 'convoy.rail.fuel_tanker',
    MUNITIONS_BOXCAR: 'convoy.rail.munitions_boxcar',
    CARGO_PLANE: 'convoy.air.cargo_plane',
    STRIKE_DRONE: 'convoy.air.strike_drone',
    AIRDROP_CRATE: 'convoy.airdrop.crate',
    WOODEN_FERRY: 'convoy.sea.wooden_ferry',
    MODERN_FERRY: 'convoy.sea.modern_ferry',
});

export const PROJECTILE_ASSET_IDS = Object.freeze({
    TACTICAL_MISSILE: 'projectile.missile.tactical',
    SAM_MISSILE: 'projectile.missile.sam',
    ARROW_SHAFT: 'projectile.arrow.wood',
    CROSSBOW_BOLT: 'projectile.crossbow.bolt',
    JAVELIN_SPEAR: 'projectile.javelin.spear',
    BOULDER_ROCK: 'projectile.boulder.rock',
    AT_ROCKET_ROUND: 'projectile.rocket.at',
    RAILGUN_SLUG: 'projectile.railgun.slug',
});

export const TACTICAL_UNIT_ASSET_IDS = Object.freeze({
    INFANTRY: 'tactical_unit.infantry',
    ARMOR: 'tactical_unit.armor',
    ARTILLERY: 'tactical_unit.artillery',
    SUPPORT: 'tactical_unit.support',
    BOARD_EVENT_CARRIER: 'tactical_unit.board_event_carrier',
    AIRCRAFT: 'tactical_unit.aircraft',
    CARRIER_FIGHTER: 'tactical_unit.carrier_fighter',
    BOMBER: 'tactical_unit.bomber',
    NAVAL: 'tactical_unit.naval',
    STRATEGIC_SHIP: 'tactical_unit.strategic_ship',
    DESTROYER: 'tactical_unit.destroyer',
    SUBMARINE: 'tactical_unit.submarine',
    CARRIER: 'tactical_unit.carrier',
    ANTI_SUBMARINE_SHIP: 'tactical_unit.anti_submarine_ship',
    HELICOPTER: 'tactical_unit.helicopter',
    MOBILE_MISSILE_LAUNCHER: 'tactical_unit.mobile_missile_launcher',
});

export const STRUCTURE_ASSET_IDS = Object.freeze({
    CAPITAL_CITADEL: 'structure.capital_citadel',
    FORTIFICATION: 'structure.fortification',
    AIR_DEFENSE: 'structure.air_defense',
    MISSILE_SILO: 'structure.missile_silo',
    MILITARY_FACTORY: 'structure.military_factory',
    CIVILIAN_FACTORY: 'structure.civilian_factory',
    SUPPLY_DEPOT: 'structure.supply_depot',
    SERVER_NODE: 'structure.server_node',
    AIRBASE: 'structure.airbase',
    NAVAL_BASE: 'structure.naval_base',
    URBAN_DISTRICT: 'structure.urban_district',
    RAIL_STATION: 'structure.rail_station',
});

/**
 * 解析静态美术资产 URL（支持绝对 HTTP URL、相对路径、以及 Next.js basePath=/silicon-hegemony）。
 */
export function resolvePublicAssetUrl(assetPath) {
    if (!assetPath || typeof assetPath !== 'string') return '';
    if (/^https?:\/\//i.test(assetPath) || assetPath.startsWith('data:') || assetPath.startsWith('blob:')) {
        return assetPath;
    }
    const envBase = globalThis?.process?.env?.NEXT_PUBLIC_BASE_PATH;
    const basePath = envBase ? String(envBase).replace(/\/+$/, '') : '/silicon-hegemony';
    const normalized = assetPath.startsWith('/') ? assetPath : `/${assetPath}`;
    if (basePath && normalized.startsWith(`${basePath}/`)) {
        return normalized;
    }
    return `${basePath}${normalized}`;
}

/**
 * 校验几何体包是否满足目标槽位与骨骼契约（无缺失必需槽位、无空顶点、无 NaN/Infinity、合法 limbId）。
 */
export function validateGeometryBundle(assetId, bundle, schemaName) {
    const errors = [];
    if (!bundle || typeof bundle !== 'object') {
        return { valid: false, errors: [`[${assetId}] bundle must be a non-null object`] };
    }
    const schema = ASSET_SLOT_SCHEMAS[schemaName];
    if (!schema) {
        return { valid: false, errors: [`[${assetId}] unknown asset slot schema: ${schemaName}`] };
    }

    const checkGeo = (slot, geo, required) => {
        if (!geo) {
            if (required) errors.push(`[${assetId}] missing required geometry slot "${slot}"`);
            return;
        }
        const pos = geo.getAttribute?.('position');
        if (!pos || !pos.array || pos.count <= 0) {
            errors.push(`[${assetId}] slot "${slot}" has empty position attribute`);
            return;
        }
        const arr = pos.array;
        for (let i = 0; i < arr.length; i += 1) {
            if (!Number.isFinite(arr[i])) {
                errors.push(`[${assetId}] slot "${slot}" has non-finite vertex at index ${i}`);
                break;
            }
        }
        const rigCheck = validateRigAttributes(assetId, geo, slot);
        if (!rigCheck.valid) {
            errors.push(...rigCheck.errors);
        }
    };

    for (let i = 0; i < schema.required.length; i += 1) {
        const slot = schema.required[i];
        checkGeo(slot, bundle[slot], true);
    }
    for (let i = 0; i < schema.optional.length; i += 1) {
        const slot = schema.optional[i];
        if (bundle[slot] !== undefined && bundle[slot] !== null) {
            checkGeo(slot, bundle[slot], false);
        }
    }

    return { valid: errors.length === 0, errors };
}
