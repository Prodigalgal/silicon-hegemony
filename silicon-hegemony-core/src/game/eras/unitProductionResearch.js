import { ROLE_CODE_BY_KEY, ROLE_SPEC_BY_CODE } from '../battlefield/battlefieldCatalog.js';
import { getEraRoleSpec } from './eraUnitSpecifications.js';
import { ERA_ORDER, getFactionEraIndex } from './eraIndex.js';

// Normal game recruitment, training and dedicated ground factories. Medieval cavalry
// is a scenario/refit variant, not an order in the (industrial+) tank factory.
const GROUND_FIRST_ERA = Object.freeze({
    militia: 0, rifleman: 0, archer: 0, vanguard: 0, rocket_trooper: 0, pioneer: 0,
    chariot: 0, mg_trooper: 1, artillery: 1, tank: 2, anti_tank_gun: 2, howitzer: 2,
    aa_vehicle: 2, sam_vehicle: 3,
});
// A shipyard/aircraft factory license is not a license for every model it builds.
const FORMATIONS = [
    ['missile_brigade', 3, '机动发射车', 'Mobile Launcher'],
    ['fighter_wing', 3, '战斗机', 'Fighter'], ['strike_wing', 3, '攻击机', 'Strike Aircraft'],
    ['helicopter_wing', 3, '直升机', 'Helicopter'], ['naval_fleet', 3, '近海巡逻舰', 'Coastal Patrol Ship'],
    ['destroyer', 3, '驱逐舰', 'Destroyer'], ['submarine', 3, '潜艇', 'Submarine'],
    ['anti_submarine_ship', 3, '反潜舰', 'Escort Ship'],
    ['carrier_fighter', 4, '舰载战斗机', 'Carrier Fighter'], ['carrier', 4, '航母', 'Aircraft Carrier'],
    ['strategic_ship', 4, '战略舰', 'Strategic Ship'], ['heavy_event_carrier', 3, '重型发射车', 'Heavy Carrier'],
];
const prefix = ['prim', 'clas', 'ind', 'mod', 'sil'];
const emptyPlans = Object.freeze([]);
const foundation = ['prim_bronze_hearth', 'clas_blast_iron', 'ind_high_pressure_rail', 'mod_combined_mechanized', 'sil_neuromorphic_lab'];
const unitPrerequisites = foundation.map(id => Object.freeze([id]));
const equipment = new Set(['chariot', 'artillery', 'tank', 'anti_tank_gun', 'howitzer', 'aa_vehicle', 'sam_vehicle']);

function makePlan(eraIndex, key, zh, en, personnel) {
    const verb = personnel ? '训练' : '制造';
    return Object.freeze({
        id: `${prefix[eraIndex]}_unit_${key}`, eraIndex, productionKey: key, unitZh: zh, unitEn: en, branch: 'defense',
        ...(key === 'heavy_event_carrier' && eraIndex === 3 ? { minResearchEra: 3 } : {}),
        zh: `${zh}${verb}`, en: `${en} ${personnel ? 'Training' : 'Fabrication'}`,
        descZh: `解锁本势力当前时代的${zh}${verb}。已有单位不受影响。`,
        descEn: `Unlocks ${en} production for this faction in this era. Existing units are unchanged.`,
        cost: [95, 140, 195, 260, 295][eraIndex], prerequisites: unitPrerequisites[eraIndex],
        bonus: Object.freeze({ unlocksUnit: key }),
    });
}

const byEra = ERA_ORDER.map((_, era) => {
    const ground = Object.entries(GROUND_FIRST_ERA).filter(([, first]) => era >= first).map(([key]) => {
        const role = getEraRoleSpec(ROLE_CODE_BY_KEY[key], era);
        return makePlan(era, key, role.zh, role.en, !equipment.has(key));
    });
    return Object.freeze([...ground, ...FORMATIONS.filter(([, first]) => era >= first)
        .map(([key, , zh, en]) => makePlan(era, key, zh, en, false))]);
});
const byKey = byEra.map(plans => new Map(plans.map(plan => [plan.productionKey, plan])));

export function listUnitProductionPlans(era) { return byEra[era] ?? emptyPlans; }
export function getUnitProductionPlan(key, era) {
    const id = Number.isInteger(key) ? ROLE_SPEC_BY_CODE[key]?.key : key;
    return byKey[era]?.get(id) ?? null;
}
export function hasUnitProductionResearch(faction, key) {
    const plan = getUnitProductionPlan(key, getFactionEraIndex(faction));
    if (!faction || !plan) return false;
    const ledger = faction.era?.plans;
    const progress = ledger?.progressById?.[plan.id];
    // Never reinterpret explicitly unfinished progress as a license, even with a stale archive entry.
    if (progress != null && (!Number.isFinite(progress) || progress < plan.cost)) return false;
    return Boolean(faction.industryResearchIds?.includes(plan.id) || ledger?.completedIds?.includes(plan.id));
}

export function getUnitProductionResearch(faction, key) {
    const plan = getUnitProductionPlan(key, getFactionEraIndex(faction));
    if (!plan) return { ok: false, plan: null, reason: 'unit_unavailable_in_era',
        error: '该兵种在本时代不可生产。', errorEn: 'This unit is not produced in this era.' };
    if (!hasUnitProductionResearch(faction, key)) return { ok: false, plan, reason: 'unit_research_required',
        error: `需先完成科研：${plan.zh}。`, errorEn: `Research required: ${plan.en}.` };
    return { ok: true, plan, reason: 'researched' };
}
