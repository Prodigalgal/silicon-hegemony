import { getUnitProductionResearch } from '../../eras/unitProductionResearch.js';
import { RESOURCE_TYPES as R } from '../../economyResourceCatalog.js';
import { getFactionEraIndex } from '../../eraCatalog.js';
import { getIndustryResearchStatus, INDUSTRY_SITE_KINDS as INDUSTRY } from '../../industryCatalog.js';
import { metresToWorld } from '../../physicalScale.js';
import { getSiteFootprint, getSiteFootprintWorkPoint } from '../../sovereignty/worldSiteGeometry.js';
import { BATTLEFIELD_ROLES as ROLE } from '../battlefieldCatalog.js';
import { isPassablePlanePoint } from '../continuousPathfinding.js';
import { attachGroundEquipmentCrew } from '../simulation/equipmentCrew.js';
import { canSpendSettlementCargo, getSettlementCargoEndpoint, spendSettlementCargo } from './settlementCargo.js';
import { findOperationalFactory } from './equipmentFactoryRules.js';
import { unitAmmunitionResource } from './fieldAmmunition.js';
import { recordEquipmentObjectiveResult } from '../autonomy/autonomyGoalPolicy.js';

const equipmentProfiles = [
    ['tank', '坦克', 'Tank', ROLE.TANK, INDUSTRY.TANK_FACTORY, 2, 260, 26, { [R.METAL]: 18, [R.MACHINE_PARTS]: 3, [R.INDUSTRIAL_MATERIALS]: 9, [R.FUEL]: 8 }, 6],
    ['chariot', '战车', 'Chariot', ROLE.CHARIOT, INDUSTRY.VEHICLE_FACTORY, 0, 100, 14, { [R.WOOD]: 10, [R.METAL]: 2, [R.FOOD]: 2 }],
    ['artillery', '火炮', 'Artillery', ROLE.ARTILLERY, INDUSTRY.ARTILLERY_FACTORY, 1, 200, 23, { [R.METAL]: 10, [R.WOOD]: 5, [R.INDUSTRIAL_MATERIALS]: 6 }, 5],
    ['anti_tank_gun', '反坦克炮', 'Anti-tank gun', ROLE.ANTI_TANK_GUN, INDUSTRY.ARTILLERY_FACTORY, 2, 168, 19, { [R.METAL]: 9, [R.MACHINE_PARTS]: 1, [R.INDUSTRIAL_MATERIALS]: 5 }, 6],
    ['howitzer', '牵引榴弹炮', 'Towed howitzer', ROLE.HOWITZER, INDUSTRY.ARTILLERY_FACTORY, 2, 235, 27, { [R.METAL]: 13, [R.MACHINE_PARTS]: 2, [R.INDUSTRIAL_MATERIALS]: 7 }, 8],
    ['aa_vehicle', '防空车', 'AA Vehicle', ROLE.AA_VEHICLE, INDUSTRY.ARTILLERY_FACTORY, 2, 226, 26, { [R.METAL]: 13, [R.MACHINE_PARTS]: 2, [R.INDUSTRIAL_MATERIALS]: 7, [R.FUEL]: 5 }, 5],
    ['sam_vehicle', '防空导弹车', 'SAM Vehicle', ROLE.SAM_VEHICLE, INDUSTRY.MISSILE_FACTORY, 3, 275, 29, { [R.METAL]: 17, [R.MACHINE_PARTS]: 3, [R.INDUSTRIAL_MATERIALS]: 9, [R.FUEL]: 6 }, 7],
];

export const GROUND_EQUIPMENT_PROFILES = Object.freeze(Object.fromEntries(equipmentProfiles.map(
    ([mode, zh, en, role, kind, minEra, money, duration, materials, ammoCost = 0]) => [mode, Object.freeze({
        zh, en, role, kind, minEra, money, duration, materials: Object.freeze(materials), ammoCost,
    })],
)));

function getGroundEquipmentBaseMaterials(mode, era, profile) {
    if (mode === 'artillery' && era >= 3) return { ...profile.materials, [R.FUEL]: 4, [R.MACHINE_PARTS]: 1 };
    if (mode === 'chariot' && era >= 2) return { [R.METAL]: 10, [R.MACHINE_PARTS]: 2, [R.INDUSTRIAL_MATERIALS]: 5, [R.FUEL]: 6 };
    return profile.materials;
}

function getGroundEquipmentAmmoCost(mode, era, profile) {
    return mode === 'chariot' && era >= 2 ? 6 : profile.ammoCost;
}

export function getGroundEquipmentMaterials(mode, era) {
    const profile = GROUND_EQUIPMENT_PROFILES[mode];
    if (!profile) return null;
    const materials = getGroundEquipmentBaseMaterials(mode, era, profile);
    const ammoCost = getGroundEquipmentAmmoCost(mode, era, profile);
    if (!ammoCost) return materials;
    const ammoResource = unitAmmunitionResource(profile.role, era);
    return ammoResource ? { ...materials, [ammoResource]: ammoCost } : null;
}

export function queueGroundEquipmentProduction(sim, state, factionId, mode, count, siteId = null, goalId = null) {
    const profile = GROUND_EQUIPMENT_PROFILES[mode];
    if (!profile) return { ok: false, error: '未知的装备类型。' };
    const faction = state.factions?.[factionId];
    const era = getFactionEraIndex(faction, 3);
    if (!faction || era < profile.minEra) return { ok: false, error: `当前时代尚未解锁${profile.zh}。` };
    const authorization = getUnitProductionResearch(faction, mode);
    if (!authorization.ok) return authorization;
    const license = getIndustryResearchStatus(faction, profile.kind, era);
    if (!license.unlocked) return { ok: false, error: `尚未完成${profile.zh}制造科研。` };
    const site = findOperationalFactory(state, factionId, profile.kind, { siteId });
    if (!site) return { ok: false, error: `生产${profile.zh}需要己方已完工的专用工厂。` };
    const amount = Math.max(1, Math.min(5, Math.floor(Number(count) || 1)));
    if (sim.groundEquipmentOrders.filter((order) => order.siteId === site.id).length + amount > 5) {
        return { ok: false, error: '该工厂的生产队列已满。' };
    }
    const endpoint = getSettlementCargoEndpoint(state, site.regionId);
    const cost = profile.money * amount;
    const materials = getGroundEquipmentMaterials(mode, era);
    if (!materials) return { ok: false, reason: 'unit_production_inventory_unconfigured', error: '该装配方案未配置对应的库存类别。' };
    const kit = Object.fromEntries(Object.entries(materials).map(([key, value]) => [key, value * amount]));
    if (endpoint?.territory.owner !== factionId || !canSpendSettlementCargo(endpoint, kit)) {
        return { ok: false, error: `工厂仓库的${profile.zh}制造材料不足。` };
    }
    if ((Number(faction.money) || 0) < cost) return { ok: false, error: `需要 ${cost} 资金。` };
    if (!spendSettlementCargo(state, endpoint, kit)) return { ok: false, error: '工厂库存已变更。' };
    if (Object.isFrozen(faction) || Object.isFrozen(state.factions)) {
        state.factions = { ...state.factions, [factionId]: { ...faction, money: faction.money - cost } };
    } else {
        faction.money -= cost;
    }
    const duration = profile.duration / Math.min(1.5, 1 + Math.max(0, (site.level ?? 1) - 1) * 0.15);
    for (let index = 0; index < amount; index += 1) {
        sim.groundEquipmentOrders.push({ id: sim.nextGroundEquipmentOrderId++, mode, factionId, siteId: site.id, eraIndex: era, elapsed: 0, duration,
            ...(goalId ? { goalId } : {}) });
    }
    sim.summaryRevision += 1;
    return { ok: true, mode, labelZh: profile.zh, labelEn: profile.en, cost, buildSec: duration, siteId: site.id };
}

export function stepGroundEquipmentProduction(sim, state, dt) {
    const usedSites = new Set();
    let retained = 0;
    for (const order of sim.groundEquipmentOrders) {
        const profile = GROUND_EQUIPMENT_PROFILES[order.mode];
        const site = state.worldSites?.byId?.[order.siteId];
        if (!profile || !site || site.ownerFactionId !== order.factionId || site.status === 'ruined') {
            recordEquipmentObjectiveResult(sim, order.goalId, false);
            sim.summaryRevision += 1;
            continue;
        }
        if (usedSites.has(site.id) || site.status !== 'operational') {
            sim.groundEquipmentOrders[retained++] = order;
            continue;
        }
        usedSites.add(site.id);
        order.elapsed = Math.min(order.duration, order.elapsed + dt);
        if (sim.stepCount % 10 === 0) sim.summaryRevision += 1;
        if (order.elapsed >= order.duration) {
            const footprint = getSiteFootprint(site, { campaignMap: state.campaignMap, eraIndex: order.eraIndex });
            const heading = Math.atan2(footprint.cos, footprint.sin);
            let position = null;
            for (const angle of [heading, heading + Math.PI / 2, heading - Math.PI / 2, heading + Math.PI]) {
                const point = getSiteFootprintWorkPoint(footprint, angle, metresToWorld(5.8));
                if (isPassablePlanePoint(state.campaignMap, ...point)) {
                    position = point;
                    break;
                }
            }
            if (position) {
                const index = sim.spawnUnit({
                    factionId: order.factionId, role: profile.role, eraIndex: order.eraIndex,
                    x: position[0], y: position[1], campaignMap: state.campaignMap, exactPosition: true,
                });
                if (index >= 0) {
                    attachGroundEquipmentCrew(sim, index, site.id);
                    const materials = getGroundEquipmentBaseMaterials(order.mode, order.eraIndex, profile);
                    const provision = getGroundEquipmentAmmoCost(order.mode, order.eraIndex, profile) || materials[R.WOOD] || 0;
                    sim.unitFuel[index] = materials[R.FUEL] ?? 0;
                    sim.ammo[index] = Math.min(sim.maxAmmo[index], provision * 2);
                    recordEquipmentObjectiveResult(sim, order.goalId, true);
                    sim.summaryRevision += 1;
                    continue;
                }
            }
        }
        sim.groundEquipmentOrders[retained++] = order;
    }
    sim.groundEquipmentOrders.length = retained;
}
