/**
 * @file territoryFacilities.js
 * @description 领地内融合战略设施目录：将指挥部/工厂/补给枢纽/防空网/导弹井直接融合到领地本身加成中。
 */

import {
    BUILDING_ENTITY_TYPES,
    createWorldEntity,
} from '../totalWarSandboxSchema.js';

export const FACILITY_KEYS = Object.freeze({
    COMMAND_CENTER: 'commandCenter',
    MILITARY_FACTORY: 'militaryFactory',
    CIVILIAN_FACTORY: 'civilianFactory',
    SUPPLY_DEPOT: 'supplyDepot',
    FORTIFICATION: 'fortification',
    AIR_DEFENSE: 'airDefense',
    MISSILE_SILO: 'missileSilo',
    AIRBASE: 'airbase',
    NAVAL_BASE: 'navalBase',
    SERVER_NODE: 'serverNode',
    PROPAGANDA_TOWER: 'propagandaTower',
});

export const FACILITY_BUILDING_TYPE_MAP = Object.freeze({
    [FACILITY_KEYS.COMMAND_CENTER]: BUILDING_ENTITY_TYPES.COMMAND_CENTER,
    [FACILITY_KEYS.MILITARY_FACTORY]: BUILDING_ENTITY_TYPES.MILITARY_FACTORY,
    [FACILITY_KEYS.CIVILIAN_FACTORY]: BUILDING_ENTITY_TYPES.CIVILIAN_FACTORY,
    [FACILITY_KEYS.SUPPLY_DEPOT]: BUILDING_ENTITY_TYPES.SUPPLY_DEPOT,
    [FACILITY_KEYS.FORTIFICATION]: BUILDING_ENTITY_TYPES.FORTIFICATION,
    [FACILITY_KEYS.AIR_DEFENSE]: BUILDING_ENTITY_TYPES.AIR_DEFENSE_SITE,
    [FACILITY_KEYS.MISSILE_SILO]: BUILDING_ENTITY_TYPES.MISSILE_SILO,
    [FACILITY_KEYS.AIRBASE]: BUILDING_ENTITY_TYPES.AIRBASE,
    [FACILITY_KEYS.NAVAL_BASE]: BUILDING_ENTITY_TYPES.NAVAL_BASE,
    [FACILITY_KEYS.SERVER_NODE]: BUILDING_ENTITY_TYPES.SERVER_NODE,
});

const ANCHOR_FACILITY_TYPES = new Set([
    BUILDING_ENTITY_TYPES.COMMAND_CENTER,
    BUILDING_ENTITY_TYPES.AIR_DEFENSE_SITE,
    BUILDING_ENTITY_TYPES.MISSILE_SILO,
    BUILDING_ENTITY_TYPES.AIRBASE,
    BUILDING_ENTITY_TYPES.NAVAL_BASE,
]);

export function buildTerritoryFacilitiesSnapshot(territory = {}) {
    const existing = territory.facilities && typeof territory.facilities === 'object'
        ? territory.facilities
        : {};
    const hubTier = Number(territory.hubTier) || 1;
    const isOwned = Boolean(territory.owner);

    return {
        commandCenter: normalizeLevel(existing.commandCenter ?? (territory.is_capital ? 1 : 0)),
        militaryFactory: normalizeLevel(existing.militaryFactory ?? territory.factories ?? 0),
        civilianFactory: normalizeLevel(existing.civilianFactory ?? territory.civilian_factories ?? 0),
        supplyDepot: normalizeLevel(existing.supplyDepot ?? territory.supply_depots ?? 0),
        fortification: normalizeLevel(existing.fortification ?? territory.fort_level ?? 0),
        airDefense: normalizeLevel(
            existing.airDefense ?? (isOwned && (territory.is_capital || (territory.fort_level || 0) >= 2 || hubTier >= 3) ? 1 : 0),
        ),
        missileSilo: normalizeLevel(
            existing.missileSilo ?? (isOwned && (territory.is_capital || (territory.factories || 0) >= 2) ? 1 : 0),
        ),
        airbase: normalizeLevel(
            existing.airbase ?? territory.airbases ?? (isOwned && territory.is_capital ? 1 : 0),
        ),
        navalBase: normalizeLevel(
            existing.navalBase ?? territory.naval_bases ?? 0,
        ),
        serverNode: normalizeLevel(existing.serverNode ?? territory.server_node_level ?? 0),
        propagandaTower: normalizeLevel(existing.propagandaTower ?? territory.propaganda_towers ?? 0),
    };
}

export function syncTerritoryFieldsFromFacilities(territory, facilities) {
    if (!territory || !facilities) return;
    territory.facilities = { ...facilities };
    territory.factories = facilities.militaryFactory;
    territory.civilian_factories = facilities.civilianFactory;
    territory.supply_depots = facilities.supplyDepot;
    territory.fort_level = facilities.fortification;
    territory.airbases = facilities.airbase ?? 0;
    territory.naval_bases = facilities.navalBase ?? 0;
    territory.server_node_level = facilities.serverNode;
    territory.propaganda_towers = facilities.propagandaTower;
}

export function syncSettlementIndustryFromFacilities(settlement, facilities) {
    if (!settlement || !facilities) return;
    settlement.industry = {
        ...(settlement.industry || {}),
        civilian: facilities.civilianFactory,
        military: facilities.militaryFactory,
        logistics: facilities.supplyDepot,
        power: Math.max(settlement.industry?.power || 0, facilities.commandCenter > 0 ? 1 : 0),
        data: facilities.serverNode,
        chip: facilities.commandCenter > 0 && facilities.serverNode > 0 ? 1 : settlement.industry?.chip || 0,
    };
}

/**
 * 为防空、雷达覆盖与导弹井维持唯一一个轻量化战略节点锚点（不渲染小房子精灵），
 * 使 strategicCoverage 与 supplyLogisticsSys 与既有多维规则完全同步运行。
 */
export function buildTerritoryFacilityAnchors(territory = {}) {
    if (!territory?.id || !territory.owner) return [];
    const facilities = buildTerritoryFacilitiesSnapshot(territory);
    syncTerritoryFieldsFromFacilities(territory, facilities);

    const anchors = [];
    const mapping = [
        [FACILITY_KEYS.COMMAND_CENTER, BUILDING_ENTITY_TYPES.COMMAND_CENTER],
        [FACILITY_KEYS.AIR_DEFENSE, BUILDING_ENTITY_TYPES.AIR_DEFENSE_SITE],
        [FACILITY_KEYS.MISSILE_SILO, BUILDING_ENTITY_TYPES.MISSILE_SILO],
        [FACILITY_KEYS.AIRBASE, BUILDING_ENTITY_TYPES.AIRBASE],
        [FACILITY_KEYS.NAVAL_BASE, BUILDING_ENTITY_TYPES.NAVAL_BASE],
    ];

    mapping.forEach(([key, entityType]) => {
        const level = facilities[key] || 0;
        if (level <= 0 || !ANCHOR_FACILITY_TYPES.has(entityType)) return;
        anchors.push(createWorldEntity({
            id: `facility_anchor:${territory.id}:${entityType}`,
            type: entityType,
            factionId: territory.owner,
            territoryId: territory.id,
            position: {
                longitude: territory.longitude ?? 0,
                latitude: territory.latitude ?? 0,
                localX: 0.5,
                localY: 0.5,
            },
            hp: 1000 * level,
            maxHp: 1000 * level,
            metadata: {
                isFacilityAnchor: true,
                facilityKey: key,
                facilityLevel: level,
                representedCount: level,
            },
        }));
    });

    return anchors;
}

export function summarizeFacilityIcons(territory = {}) {
    const f = buildTerritoryFacilitiesSnapshot(territory);
    const items = [];
    if (f.commandCenter > 0) items.push({ key: 'commandCenter', badge: 'HQ', labelZh: '指挥部', labelEn: 'Command HQ', level: f.commandCenter });
    if (f.militaryFactory > 0) items.push({ key: 'militaryFactory', badge: 'MF', labelZh: '兵工厂', labelEn: 'Mil. Factory', level: f.militaryFactory });
    if (f.civilianFactory > 0) items.push({ key: 'civilianFactory', badge: 'CF', labelZh: '民工厂', labelEn: 'Civ. Factory', level: f.civilianFactory });
    if (f.supplyDepot > 0) items.push({ key: 'supplyDepot', badge: 'SUP', labelZh: '补给枢纽', labelEn: 'Supply Depot', level: f.supplyDepot });
    if (f.airDefense > 0) items.push({ key: 'airDefense', badge: 'AA', labelZh: '防空网', labelEn: 'Air Defense', level: f.airDefense });
    if (f.missileSilo > 0) items.push({ key: 'missileSilo', badge: 'MSL', labelZh: '导弹阵地', labelEn: 'Missile Silo', level: f.missileSilo });
    if (f.airbase > 0) items.push({ key: 'airbase', badge: 'AIR', labelZh: '空军基地', labelEn: 'Airbase', level: f.airbase });
    if (f.navalBase > 0) items.push({ key: 'navalBase', badge: 'NAV', labelZh: '军港', labelEn: 'Naval Base', level: f.navalBase });
    if (f.fortification > 0) items.push({ key: 'fortification', badge: 'FT', labelZh: '要塞防线', labelEn: 'Fortification', level: f.fortification });
    if (f.serverNode > 0) items.push({ key: 'serverNode', badge: 'CPU', labelZh: '算力节点', labelEn: 'Compute Node', level: f.serverNode });
    if (f.propagandaTower > 0) items.push({ key: 'propagandaTower', badge: 'PROP', labelZh: '宣传塔', labelEn: 'Propaganda Tower', level: f.propagandaTower });
    return items;
}

function normalizeLevel(value) {
    const num = Math.floor(Number(value) || 0);
    return Math.max(0, Math.min(8, num));
}
