import { getIndustryResearchStatus } from '../../../game/industryCatalog.js';
import { getCivicConstructionStatus } from '../../../game/civicPrerequisites.js';
import { getSiteConstructionPlan } from '../../../game/sovereignty/siteConstructionProfiles.js';
import { WORLD_SITE_KINDS as K } from '../../../game/sovereignty/worldSiteCatalog.js';

// Prerequisites here describe continuous local supply, not additional player unlock rules.
const BASIC = [
    [K.FORESTRY_CAMP, 150, [], '先建林场，为后续农庄和住宅持续供应原木'],
    [K.QUARRY, 149, [], '开设采石场，补充本地施工所需石料'],
    [K.SAWMILL, 148, [K.FORESTRY_CAMP], '建设锯木厂，将原木加工为木材'],
    [K.ORE_MINE, 94, [K.FORESTRY_CAMP, K.QUARRY], '建设采矿场，持续供应矿石'],
    [K.SMELTER, 93, [K.ORE_MINE, K.QUARRY], '将矿石加工为金属，补充建设库存'],
    [K.MASONRY_KILN, 90, [K.FORESTRY_CAMP, K.QUARRY], '把石料加工为砖石，为后续建设备料'],
];

const INDUSTRIAL = [
    ...BASIC.slice(0, 2),
    [K.MASONRY_KILN, 148, [K.QUARRY, K.FORESTRY_CAMP], '烧制砖石，供应厂房建设'],
    [K.ORE_MINE, 147, [K.QUARRY], '补齐冶炼所需的本地矿石供应'],
    [K.SMELTER, 146, [K.ORE_MINE, K.MASONRY_KILN], '冶炼金属，供应后续工业建设'],
    [K.SAWMILL, 145, [K.FORESTRY_CAMP], '将原木加工成厂房和车间所需木材'],
    [K.COAL_MINE, 144, [K.QUARRY], '持续供应砖窑和电网所需的煤炭'],
    [K.CIVILIAN_FACTORY, 143, [K.MASONRY_KILN, K.SMELTER, K.SAWMILL], '用本地木材、砖石和金属生产工业材料'],
    [K.OIL_WELL, 142, [K.CIVILIAN_FACTORY, K.SMELTER], '开采原油供炼油厂加工'],
    [K.REFINERY, 141, [K.OIL_WELL, K.CIVILIAN_FACTORY], '把原油加工为可用燃料'],
    [K.MACHINE_WORKS, 140, [K.SMELTER, K.REFINERY], '加工机械零件，补充设备生产和维修库存'],
];

export const SUPPLY_SITES = new Set(INDUSTRIAL.map(([kind]) => kind));

// Vehicle assembly spends the factory region's own stock. Unlike a mine or a
// sawmill, a factory on a neighbouring wilderness plot cannot use town stock.
export function planRoadFreight(stocks, ownSites, faction, eraIndex, threatened, add) {
    if (!stocks?.size || !getIndustryResearchStatus(faction, K.VEHICLE_FACTORY, eraIndex).unlocked) return;
    const early = eraIndex < 2;
    const hasFactory = ownSites.some(site => (site.kind === K.VEHICLE_FACTORY || (early && site.kind === K.MOTOR_POOL)) && stocks.has(site.regionId)
        && (site.status === 'constructing' || (site.status === 'operational' && (site.hp ?? 1) > 0)));
    if (hasFactory) return;
    add(early ? K.MOTOR_POOL : K.VEHICLE_FACTORY, threatened ? 76 : early ? 147 : 139,
        early ? '建设车马驿站，用本地木材和金属造车并发运货物' : '建设车辆工厂，用本地零件和燃料生产货车');
}

export function planIndustry(stocks, faction, eraIndex, threatened, add, state) {
    if (!stocks?.size) return;
    for (const stock of stocks.values()) {
        const city = stock.warehouses.find(site => site.kind === K.CITY);
        if (!city && stocks.size > 1) continue;
        for (const [kind, score, suppliers, reason] of eraIndex >= 2 ? INDUSTRIAL : BASIC) {
            if (stock.producers.has(kind) || stock.planned.has(kind)) continue;
            if (!suppliers.every(source => stock.producers.has(source))) continue;
            if (state ? !getCivicConstructionStatus(state, faction.id, kind, eraIndex, city?.regionId).ready
                : !getIndustryResearchStatus(faction, kind, eraIndex).unlocked) continue;
            add(kind, threatened ? Math.min(82, score - 68) : score, reason, false, false, city);
        }
    }
}

// Do not let optional projects exhaust the metal required to start the first
// mill and coal mine while the town is still waiting for research.
export function hasIndustryBudget(stock, kind, plan, eraIndex) {
    if (eraIndex < 2 || !stock.producers || SUPPLY_SITES.has(kind)) return true;
    const cost = plan.constructionRecipe;
    const left = resource => (stock.available[resource] ?? 0) - (cost[resource] ?? 0) * plan.materialsRequired;
    const missing = type => !stock.producers.has(type) && !stock.planned.has(type);
    if (cost.metal && missing(K.SMELTER) && left('metal') < 18) return false;
    if (cost.masonry && missing(K.MASONRY_KILN) && left('masonry') < 12) return false;
    if (cost.wood && missing(K.SAWMILL) && left('wood') < 18) return false;
    if (cost.machine_parts && missing(K.REFINERY)) {
        const refinery = getSiteConstructionPlan(K.REFINERY, eraIndex);
        if (left('machine_parts') < refinery.materialsRequired * refinery.constructionRecipe.machine_parts) return false;
    }
    return true;
}
