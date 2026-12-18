/**
 * @file worldSiteCatalog.js
 * @description 自由坐标城池与设施字典、造价映射、归一化别名、容器克隆与势力资产汇总。
 */

import { COSTS } from '../constants.js';
import { getSiteFootprint, isDenseSiteWorld, siteFootprintDistance } from './worldSiteGeometry.js';
import { INDUSTRY_SITE_KINDS, INDUSTRY_SITE_PROFILES } from '../industryCatalog.js';
import { SANDTABLE_WORLD_W, SANDTABLE_WORLD_H } from '../physicalScale.js';

export const WORLD_SITE_KINDS = Object.freeze({
    ...INDUSTRY_SITE_KINDS,
    CITY: 'city',
    MILITARY_FACTORY: 'military_factory',
    CIVILIAN_FACTORY: 'civilian_factory',
    SUPPLY_DEPOT: 'supply_depot',
    FORTIFICATION: 'fortification',
    TIMBER_BARRICADE: 'timber_barricade',
    SANDBAG_WALL: 'sandbag_wall',
    CITY_WALL: 'city_wall',
    SANDBAG_EMPLACEMENT: 'sandbag_emplacement',
    CONCRETE_BUNKER: 'concrete_bunker',
    LANDMINE: 'landmine',
    SERVER_NODE: 'server_node',
    PROPAGANDA_TOWER: 'propaganda_tower',
    AIRBASE: 'airbase',
    NAVAL_BASE: 'naval_base',
    MOTOR_POOL: 'motor_pool',
    AIR_DEFENSE_SITE: 'air_defense_site',
    AA_MG_TURRET: 'aa_mg_turret',
    MISSILE_SILO: 'missile_silo',
    FARMSTEAD: 'farmstead',
    GRANARY: 'granary',
    MATERIAL_WAREHOUSE: 'material_warehouse',
    AMMO_DEPOT: 'ammo_depot',
    FUEL_DEPOT: 'fuel_depot',
    BARRACKS: 'barracks',
    RESIDENTIAL_BLOCK: 'residential_block',
    HOSPITAL: 'hospital',
    REPAIR_WORKSHOP: 'repair_workshop',
    FARMLAND: 'farmland',
});

export const WAREHOUSE_SITE_KINDS = Object.freeze(new Set([
    WORLD_SITE_KINDS.MATERIAL_WAREHOUSE,
    WORLD_SITE_KINDS.GRANARY,
    WORLD_SITE_KINDS.AMMO_DEPOT,
    WORLD_SITE_KINDS.FUEL_DEPOT,
    WORLD_SITE_KINDS.SUPPLY_DEPOT,
]));

export function isWaterfrontSiteKind(kind) {
    return normalizeSiteKind(kind) === WORLD_SITE_KINDS.NAVAL_BASE;
}

export const BUILDABLE_SITE_COST_MAP = Object.freeze({
    ...Object.fromEntries(Object.entries(INDUSTRY_SITE_PROFILES).map(([id, profile]) => [id, profile.cost])),
    [WORLD_SITE_KINDS.FARMSTEAD]: 160,
    [WORLD_SITE_KINDS.GRANARY]: 180,
    [WORLD_SITE_KINDS.MATERIAL_WAREHOUSE]: 200,
    [WORLD_SITE_KINDS.AMMO_DEPOT]: 220,
    [WORLD_SITE_KINDS.FUEL_DEPOT]: 210,
    [WORLD_SITE_KINDS.BARRACKS]: 260,
    [WORLD_SITE_KINDS.RESIDENTIAL_BLOCK]: 170,
    [WORLD_SITE_KINDS.HOSPITAL]: 290,
    [WORLD_SITE_KINDS.REPAIR_WORKSHOP]: 310,
    [WORLD_SITE_KINDS.MILITARY_FACTORY]: COSTS.BUILD_FACTORY ?? 500,
    [WORLD_SITE_KINDS.CIVILIAN_FACTORY]: COSTS.BUILD_CIVILIAN_FACTORY ?? 300,
    [WORLD_SITE_KINDS.SUPPLY_DEPOT]: COSTS.BUILD_SUPPLY_DEPOT ?? 200,
    [WORLD_SITE_KINDS.FORTIFICATION]: COSTS.BUILD_FORTIFICATION ?? 250,
    [WORLD_SITE_KINDS.TIMBER_BARRICADE]: 85,
    [WORLD_SITE_KINDS.SANDBAG_WALL]: 95,
    [WORLD_SITE_KINDS.CITY_WALL]: 130,
    [WORLD_SITE_KINDS.SANDBAG_EMPLACEMENT]: 145,
    [WORLD_SITE_KINDS.CONCRETE_BUNKER]: 240,
    [WORLD_SITE_KINDS.LANDMINE]: 45,
    [WORLD_SITE_KINDS.SERVER_NODE]: 350,
    [WORLD_SITE_KINDS.PROPAGANDA_TOWER]: COSTS.BUILD_PROPAGANDA_TOWER ?? 400,
    [WORLD_SITE_KINDS.AIRBASE]: COSTS.BUILD_AIRBASE ?? 420,
    [WORLD_SITE_KINDS.NAVAL_BASE]: 240,
    [WORLD_SITE_KINDS.MOTOR_POOL]: 190,
    [WORLD_SITE_KINDS.AIR_DEFENSE_SITE]: 340,
    [WORLD_SITE_KINDS.AA_MG_TURRET]: 220,
    [WORLD_SITE_KINDS.MISSILE_SILO]: 600,
});

export const BUILDABLE_SITE_MATERIAL_COST_MAP = Object.freeze({
    [WORLD_SITE_KINDS.LANDMINE]: 25,
});

export const SITE_MAX_HP_MAP = Object.freeze({
    [WORLD_SITE_KINDS.CITY]: 600,
    [WORLD_SITE_KINDS.FARMSTEAD]: 180,
    [WORLD_SITE_KINDS.GRANARY]: 240,
    [WORLD_SITE_KINDS.MATERIAL_WAREHOUSE]: 280,
    [WORLD_SITE_KINDS.AMMO_DEPOT]: 260,
    [WORLD_SITE_KINDS.FUEL_DEPOT]: 240,
    [WORLD_SITE_KINDS.BARRACKS]: 320,
    [WORLD_SITE_KINDS.RESIDENTIAL_BLOCK]: 220,
    [WORLD_SITE_KINDS.HOSPITAL]: 325,
    [WORLD_SITE_KINDS.REPAIR_WORKSHOP]: 330,
    [WORLD_SITE_KINDS.FARMLAND]: 100,
    [WORLD_SITE_KINDS.MILITARY_FACTORY]: 380,
    [WORLD_SITE_KINDS.CIVILIAN_FACTORY]: 300,
    [WORLD_SITE_KINDS.SUPPLY_DEPOT]: 260,
    [WORLD_SITE_KINDS.FORTIFICATION]: 520,
    [WORLD_SITE_KINDS.TIMBER_BARRICADE]: 165,
    [WORLD_SITE_KINDS.SANDBAG_WALL]: 210,
    [WORLD_SITE_KINDS.CITY_WALL]: 480,
    [WORLD_SITE_KINDS.SANDBAG_EMPLACEMENT]: 260,
    [WORLD_SITE_KINDS.CONCRETE_BUNKER]: 440,
    [WORLD_SITE_KINDS.LANDMINE]: 60,
    [WORLD_SITE_KINDS.SERVER_NODE]: 260,
    [WORLD_SITE_KINDS.PROPAGANDA_TOWER]: 220,
    [WORLD_SITE_KINDS.AIRBASE]: 360,
    [WORLD_SITE_KINDS.NAVAL_BASE]: 380,
    [WORLD_SITE_KINDS.MOTOR_POOL]: 280,
    [WORLD_SITE_KINDS.AIR_DEFENSE_SITE]: 300,
    [WORLD_SITE_KINDS.AA_MG_TURRET]: 280,
    [WORLD_SITE_KINDS.MISSILE_SILO]: 440,
});

export const SITE_BUILD_DELIVERIES_MAP = Object.freeze({
    ...Object.fromEntries(Object.entries(INDUSTRY_SITE_PROFILES).map(([id, profile]) => [id, profile.deliveries])),
    [WORLD_SITE_KINDS.FARMSTEAD]: 2,
    [WORLD_SITE_KINDS.GRANARY]: 3,
    [WORLD_SITE_KINDS.MATERIAL_WAREHOUSE]: 3,
    [WORLD_SITE_KINDS.AMMO_DEPOT]: 3,
    [WORLD_SITE_KINDS.FUEL_DEPOT]: 3,
    [WORLD_SITE_KINDS.BARRACKS]: 4,
    [WORLD_SITE_KINDS.RESIDENTIAL_BLOCK]: 2,
    [WORLD_SITE_KINDS.FARMLAND]: 1,
    [WORLD_SITE_KINDS.MILITARY_FACTORY]: 5,
    [WORLD_SITE_KINDS.CIVILIAN_FACTORY]: 4,
    [WORLD_SITE_KINDS.SUPPLY_DEPOT]: 3,
    [WORLD_SITE_KINDS.FORTIFICATION]: 4,
    [WORLD_SITE_KINDS.TIMBER_BARRICADE]: 1,
    [WORLD_SITE_KINDS.SANDBAG_WALL]: 1,
    [WORLD_SITE_KINDS.CITY_WALL]: 2,
    [WORLD_SITE_KINDS.SANDBAG_EMPLACEMENT]: 2,
    [WORLD_SITE_KINDS.CONCRETE_BUNKER]: 3,
    [WORLD_SITE_KINDS.LANDMINE]: 1,
    [WORLD_SITE_KINDS.SERVER_NODE]: 4,
    [WORLD_SITE_KINDS.PROPAGANDA_TOWER]: 3,
    [WORLD_SITE_KINDS.AIRBASE]: 5,
    [WORLD_SITE_KINDS.NAVAL_BASE]: 3,
    [WORLD_SITE_KINDS.MOTOR_POOL]: 3,
    [WORLD_SITE_KINDS.AIR_DEFENSE_SITE]: 4,
    [WORLD_SITE_KINDS.AA_MG_TURRET]: 3,
    [WORLD_SITE_KINDS.MISSILE_SILO]: 6,
});

export { SANDTABLE_WORLD_W, SANDTABLE_WORLD_H };

/**
 * 各类设施在 3D 沙盘世界坐标系 (168 x 105) 下的基准占地半径（严格与 WebglWorldSitesLayer 实际 3D 几何体外轮廓 1:1 对齐，基准 scaleMult = 0.62）：
 * - 用于建造选址防堆叠、悬停命中与自动清树。
 */
export const SITE_WORLD_RADIUS_MAP = Object.freeze({
    [WORLD_SITE_KINDS.CITY]: 0.72,
    [WORLD_SITE_KINDS.FARMSTEAD]: 0.36,
    [WORLD_SITE_KINDS.AIRBASE]: 0.34,
    [WORLD_SITE_KINDS.NAVAL_BASE]: 0.32,
    [WORLD_SITE_KINDS.MOTOR_POOL]: 0.30,
    [WORLD_SITE_KINDS.MILITARY_FACTORY]: 0.28,
    [WORLD_SITE_KINDS.CIVILIAN_FACTORY]: 0.25,
    [WORLD_SITE_KINDS.MATERIAL_WAREHOUSE]: 0.32,
    [WORLD_SITE_KINDS.BARRACKS]: 0.32,
    [WORLD_SITE_KINDS.RESIDENTIAL_BLOCK]: 0.30,
    [WORLD_SITE_KINDS.HOSPITAL]: 0.48,
    [WORLD_SITE_KINDS.REPAIR_WORKSHOP]: 0.51,
    [WORLD_SITE_KINDS.FARMLAND]: 0.34,
    [WORLD_SITE_KINDS.FORTIFICATION]: 0.36,
    [WORLD_SITE_KINDS.TIMBER_BARRICADE]: 0.42,
    [WORLD_SITE_KINDS.SANDBAG_WALL]: 0.48,
    [WORLD_SITE_KINDS.CITY_WALL]: 0.60,
    [WORLD_SITE_KINDS.SANDBAG_EMPLACEMENT]: 0.51,
    [WORLD_SITE_KINDS.CONCRETE_BUNKER]: 0.63,
    [WORLD_SITE_KINDS.LANDMINE]: 0.24,
    [WORLD_SITE_KINDS.GRANARY]: 0.28,
    [WORLD_SITE_KINDS.SUPPLY_DEPOT]: 0.24,
    [WORLD_SITE_KINDS.AMMO_DEPOT]: 0.28,
    [WORLD_SITE_KINDS.FUEL_DEPOT]: 0.29,
    [WORLD_SITE_KINDS.SERVER_NODE]: 0.20,
    [WORLD_SITE_KINDS.PROPAGANDA_TOWER]: 0.20,
    [WORLD_SITE_KINDS.AIR_DEFENSE_SITE]: 0.24,
    [WORLD_SITE_KINDS.AA_MG_TURRET]: 0.22,
    [WORLD_SITE_KINDS.MISSILE_SILO]: 0.22,
});

/**
 * 单位物理碰撞时设施的 1:1 刚性模型半径（严格等于 WebglWorldSitesLayer 渲染出的真实 3D 模型底面外接半径，绝不产生宽大“空气墙”）：
 * - 首都八角基座 r=1.06*0.62≈0.64；普通城镇 r=0.88*0.62≈0.54；粮仓双筒 r=0.40*0.62≈0.24；军工厂 r=0.35*0.62≈0.21；居民楼 r=0.39*0.62≈0.24。
 */
export const SITE_SOLID_WORLD_RADIUS_MAP = Object.freeze({
    [WORLD_SITE_KINDS.CITY]: 0.64,
    [WORLD_SITE_KINDS.FARMSTEAD]: 0.17,
    [WORLD_SITE_KINDS.AIRBASE]: 0.26,
    [WORLD_SITE_KINDS.NAVAL_BASE]: 0.25,
    [WORLD_SITE_KINDS.MOTOR_POOL]: 0.22,
    [WORLD_SITE_KINDS.MILITARY_FACTORY]: 0.21,
    [WORLD_SITE_KINDS.CIVILIAN_FACTORY]: 0.19,
    [WORLD_SITE_KINDS.MATERIAL_WAREHOUSE]: 0.25,
    [WORLD_SITE_KINDS.BARRACKS]: 0.25,
    [WORLD_SITE_KINDS.RESIDENTIAL_BLOCK]: 0.24,
    [WORLD_SITE_KINDS.HOSPITAL]: 0.36,
    [WORLD_SITE_KINDS.REPAIR_WORKSHOP]: 0.39,
    [WORLD_SITE_KINDS.FARMLAND]: 0.0,
    [WORLD_SITE_KINDS.FORTIFICATION]: 0.32,
    [WORLD_SITE_KINDS.TIMBER_BARRICADE]: 0.42,
    [WORLD_SITE_KINDS.SANDBAG_WALL]: 0.48,
    [WORLD_SITE_KINDS.CITY_WALL]: 0.60,
    [WORLD_SITE_KINDS.SANDBAG_EMPLACEMENT]: 0.51,
    [WORLD_SITE_KINDS.CONCRETE_BUNKER]: 0.63,
    [WORLD_SITE_KINDS.LANDMINE]: 0.0,
    [WORLD_SITE_KINDS.GRANARY]: 0.24,
    [WORLD_SITE_KINDS.SUPPLY_DEPOT]: 0.20,
    [WORLD_SITE_KINDS.AMMO_DEPOT]: 0.24,
    [WORLD_SITE_KINDS.FUEL_DEPOT]: 0.25,
    [WORLD_SITE_KINDS.SERVER_NODE]: 0.14,
    [WORLD_SITE_KINDS.PROPAGANDA_TOWER]: 0.14,
    [WORLD_SITE_KINDS.AIR_DEFENSE_SITE]: 0.17,
    [WORLD_SITE_KINDS.AA_MG_TURRET]: 0.16,
    [WORLD_SITE_KINDS.MISSILE_SILO]: 0.16,
});

export function getSiteWorldRadius(kind, site = null, { isDenseWorld = false } = {}) {
    const base = SITE_WORLD_RADIUS_MAP[kind] ?? 0.28;
    const denseScale = isDenseWorld ? (0.40 / 0.62) : 1.0;
    const lvBoost = site ? (1 + Math.min(3, Math.max(0, (Number(site.level) || 1) - 1)) * 0.14) : 1.0;
    const cityScale = (kind === WORLD_SITE_KINDS.CITY && site && !site.isCapital) ? 0.85 : 1.0;
    return base * denseScale * lvBoost * cityScale;
}

export function getSiteSolidWorldRadius(kind, site = null, { isDenseWorld = false } = {}) {
    if (kind === WORLD_SITE_KINDS.FARMLAND || kind === WORLD_SITE_KINDS.LANDMINE) return 0;
    const denseScale = isDenseWorld ? (0.40 / 0.62) : 1.0;
    if (site?.status === 'ruined') {
        return 0.21 * denseScale;
    }
    const base = SITE_SOLID_WORLD_RADIUS_MAP[kind] ?? 0.22;
    const lvBoost = site ? (1 + Math.min(3, Math.max(0, (Number(site.level) || 1) - 1)) * 0.14) : 1.0;
    const cityScale = (kind === WORLD_SITE_KINDS.CITY && site && !site.isCapital) ? 0.84 : 1.0;
    return base * denseScale * lvBoost * cityScale;
}

export function computeWorldDistBetweenPlane(x1, y1, x2, y2) {
    const dx = ((Number(x1) || 0) - (Number(x2) || 0)) * SANDTABLE_WORLD_W;
    const dy = ((Number(y1) || 0) - (Number(y2) || 0)) * SANDTABLE_WORLD_H;
    return Math.hypot(dx, dy);
}

/**
 * 两座坐标建筑中心点在世界空间下的最小允许间距（真实模型半径之和 + 0.56 世界单位街道通道，紧致自然且绝不堆叠）。
 */
export function getMinSiteSpacingWorld(kindA, kindB) {
    return getSiteWorldRadius(kindA) + getSiteWorldRadius(kindB) + 0.56;
}

/**
 * 每座已完工建筑在 240×150 主权栅格中投影的领土扩张半径（格数）：
 * - 只有永久建筑拥有领土投影扩张能力（自垦耕地为 0，仅产粮不扩土）；
 * - 建筑施工中或被摧毁成废墟（ruined）时不投影领土，修复占领后立即恢复并归属占领方。
 */
export const SITE_TERRITORY_RADIUS_CELLS = Object.freeze({
    [WORLD_SITE_KINDS.CITY]: 15.5,
    [WORLD_SITE_KINDS.FORTIFICATION]: 11.0,
    [WORLD_SITE_KINDS.TIMBER_BARRICADE]: 0,
    [WORLD_SITE_KINDS.SANDBAG_WALL]: 0,
    [WORLD_SITE_KINDS.CITY_WALL]: 0,
    [WORLD_SITE_KINDS.SANDBAG_EMPLACEMENT]: 0,
    [WORLD_SITE_KINDS.CONCRETE_BUNKER]: 0,
    [WORLD_SITE_KINDS.LANDMINE]: 0,
    [WORLD_SITE_KINDS.BARRACKS]: 10.5,
    [WORLD_SITE_KINDS.MILITARY_FACTORY]: 10.5,
    [WORLD_SITE_KINDS.AIRBASE]: 11.0,
    [WORLD_SITE_KINDS.NAVAL_BASE]: 10.5,
    [WORLD_SITE_KINDS.MOTOR_POOL]: 9.0,
    [WORLD_SITE_KINDS.RESIDENTIAL_BLOCK]: 9.0,
    [WORLD_SITE_KINDS.HOSPITAL]: 8.8,
    [WORLD_SITE_KINDS.REPAIR_WORKSHOP]: 8.5,
    [WORLD_SITE_KINDS.MATERIAL_WAREHOUSE]: 9.0,
    [WORLD_SITE_KINDS.SUPPLY_DEPOT]: 9.5,
    [WORLD_SITE_KINDS.GRANARY]: 8.5,
    [WORLD_SITE_KINDS.AMMO_DEPOT]: 9.0,
    [WORLD_SITE_KINDS.FUEL_DEPOT]: 9.0,
    [WORLD_SITE_KINDS.FARMSTEAD]: 8.5,
    [WORLD_SITE_KINDS.CIVILIAN_FACTORY]: 9.0,
    [WORLD_SITE_KINDS.SERVER_NODE]: 9.0,
    [WORLD_SITE_KINDS.PROPAGANDA_TOWER]: 11.5,
    [WORLD_SITE_KINDS.AIR_DEFENSE_SITE]: 9.5,
    [WORLD_SITE_KINDS.AA_MG_TURRET]: 8.8,
    [WORLD_SITE_KINDS.MISSILE_SILO]: 9.5,
    [WORLD_SITE_KINDS.FARMLAND]: 0,
});

export function getSiteTerritoryRadiusCells(kind) {
    return SITE_TERRITORY_RADIUS_CELLS[kind] ?? 8.5;
}

/**
 * 判断一条 worldSites 记录在沙盘地面上是否真正存在实体建筑：
 * - 未归属任何势力且非工兵拓建、非废墟、非施工中的城池记录（如未开拓荒野地区地名锚点）没有地面实体建筑，
 *   因此不应产生“空气墙”碰撞体积、不应清树、也不应阻挡建造或触发建筑悬停卡片！
 */
export function hasPhysicalWorldSiteBuilding(site) {
    if (!site) return false;
    if (site.kind === WORLD_SITE_KINDS.CITY) {
        return Boolean(
            site.ownerFactionId
            || site.isMainCity
            || site.status === 'ruined'
            || site.status === 'constructing'
        );
    }
    return true;
}

/**
 * 在 168×105 沙盘世界坐标系下，命中检测鼠标悬停坐标下的实体建筑（优先非耕地永久建筑，按最近中心返回）。
 */
export function findHoveredWorldSite(worldSites, planeX, planeY, {
    extraMarginWorld = 0.24,
    campaignMap = null,
    getSiteEraIndex = null,
    includeUnbuiltCity = false,
} = {}) {
    const sitesById = worldSites?.byId;
    if (!sitesById || !Number.isFinite(planeX) || !Number.isFinite(planeY)) return null;
    let bestPermanent = null;
    let bestPermanentDist = Infinity;
    let bestFarmland = null;
    let bestFarmlandDist = Infinity;
    const footprintOptions = { campaignMap, isDenseWorld: isDenseSiteWorld(campaignMap) };
    for (const id in sitesById) {
        if (!Object.hasOwn(sitesById, id)) continue;
        const s = sitesById[id];
        // 悬停保持严格物理过滤；点击时可显式 includeUnbuiltCity 以查看未建造/中立城市详情。
        if (!hasPhysicalWorldSiteBuilding(s) && !(includeUnbuiltCity && s.kind === WORLD_SITE_KINDS.CITY)) continue;
        footprintOptions.eraIndex = getSiteEraIndex?.(s);
        const footprint = getSiteFootprint(s, footprintOptions);
        if (!footprint || siteFootprintDistance(footprint, planeX, planeY) > extraMarginWorld) continue;
        const d = computeWorldDistBetweenPlane(planeX, planeY, footprint.x, footprint.y);
        if (s.kind === WORLD_SITE_KINDS.FARMLAND) {
            if (d < bestFarmlandDist) {
                bestFarmlandDist = d;
                bestFarmland = s;
            }
        } else if (d < bestPermanentDist) {
            bestPermanentDist = d;
            bestPermanent = s;
        }
    }
    return bestPermanent || bestFarmland;
}

export const SITE_KIND_INFO = Object.freeze({
    [WORLD_SITE_KINDS.CITY]: {
        categoryZh: '政务中枢',
        categoryEn: 'Civic Hub',
        descZh: '核心城池与行政征召枢纽，持续产出财政税收、自然繁衍群众，并向四周强力投影大范围领土。',
        descEn: 'Administrative & recruitment hub generating tax income, baseline civilian growth, and major territory projection.',
    },
    [WORLD_SITE_KINDS.RESIDENTIAL_BLOCK]: {
        categoryZh: '民生住房',
        categoryEn: 'Housing',
        descZh: '多层居民公寓，显著提高群众自然增长率（+0.16 人/秒/级）并扩容住房上限（+10/级），同时向外扩张领土。',
        descEn: 'Residential housing that boosts natural civilian growth (+0.16/s per Lv) and housing cap (+10/Lv), while expanding territory.',
    },
    [WORLD_SITE_KINDS.MATERIAL_WAREHOUSE]: {
        categoryZh: '物资仓库',
        categoryEn: 'Logistics',
        descZh: '储存建筑与工程建材，供周边工人搬运修建新建筑、抢修受损设施以及修复占领敌方废墟。',
        descEn: 'Stores construction materials hauled by workers to build new sites, repair damage, and capture ruined buildings.',
    },
    [WORLD_SITE_KINDS.GRANARY]: {
        categoryZh: '粮食仓库',
        categoryEn: 'Logistics',
        descZh: '平民在仓边卸下原粮后结算收入。粮仓用库存原粮加工口粮，工业时代起还需要电力。',
        descEn: 'Civilians earn income by unloading grain here. The granary mills stored grain into food and needs power from the Industrial Era onward.',
    },
    [WORLD_SITE_KINDS.FARMSTEAD]: {
        categoryZh: '农业农庄',
        categoryEn: 'Agriculture',
        descZh: '平民在农庄外围分工收割，抱箱送仓后才增加原粮库存。农庄还提供食品加工能力并扩展周边领土。',
        descEn: 'Civilians work separate plots and carry grain to storage. Farmsteads also process food and expand local control.',
    },
    [WORLD_SITE_KINDS.FARMLAND]: {
        categoryZh: '自垦耕地',
        categoryEn: 'Cropland',
        descZh: '平民开垦的三条田垄分别成熟。收割后需要重新生长，冬季较慢。耕地不扩张领土，可被永久建筑占用。',
        descEn: 'Three rows mature separately. Crops regrow more slowly in winter. Farmland does not expand control and can be built over.',
    },
    [WORLD_SITE_KINDS.BARRACKS]: {
        categoryZh: '军事训练',
        categoryEn: 'Military',
        descZh: '民兵动员与正规军换装核心营地，物资充足时群众可在此转民兵、民兵升级为正规军，同时扩张前沿领土。',
        descEn: 'Mobilization hub where civilians enlist into militias and militias promote into regular troops.',
    },
    [WORLD_SITE_KINDS.AMMO_DEPOT]: {
        categoryZh: '军械仓储',
        categoryEn: 'Military',
        descZh: '储备前线枪弹炮弹，加速民兵换装正规军与三栖补给线装弹周转，并巩固周边控制领土。',
        descEn: 'Ammunition storage supporting rapid mobilization and frontline resupply.',
    },
    [WORLD_SITE_KINDS.FUEL_DEPOT]: {
        categoryZh: '油料仓储',
        categoryEn: 'Logistics',
        descZh: '保障装甲坦克、自行火炮与机械化运输车队的机动燃料供应，同时投影周边领土。',
        descEn: 'Fuel reserve sustaining armor, artillery, and logistics convoys.',
    },
    [WORLD_SITE_KINDS.MILITARY_FACTORY]: {
        categoryZh: '国防工业',
        categoryEn: 'Industry',
        descZh: '重型军工产线，持续征召并装配步兵、坦克与火炮，同时允许民兵换装升级为重装部队。',
        descEn: 'Heavy defense plant recruiting regulars and equipping militias into armor & artillery.',
    },
    [WORLD_SITE_KINDS.CIVILIAN_FACTORY]: {
        categoryZh: '民用工业',
        categoryEn: 'Industry',
        descZh: '提供稳定工业 GDP 与建设产能，工人可在仓库与工厂间穿梭搬运产生额外财政收益。',
        descEn: 'Civilian industrial plant producing steady GDP and supporting logistics throughput.',
    },
    [WORLD_SITE_KINDS.SUPPLY_DEPOT]: {
        categoryZh: '后勤枢纽',
        categoryEn: 'Logistics',
        descZh: '综合军需补给站，同时提供前线弹药补给网络连通节点与工人建材取料点。',
        descEn: 'Combined supply hub serving frontline ammo supply chains and worker material pickup.',
    },
    [WORLD_SITE_KINDS.FORTIFICATION]: {
        categoryZh: '野战工事',
        categoryEn: 'Defense',
        descZh: '高耐久前沿筑垒要塞，拥有大范围领土投影半径与高抗打击能力，是稳固战线的桥头堡。',
        descEn: 'High-HP frontline fortification with wide territory projection to anchor defensive lines.',
    },
    [WORLD_SITE_KINDS.TIMBER_BARRICADE]: {
        categoryZh: '掩体',
        categoryEn: 'Cover',
        descZh: '所有己方单位均可迅速架起木栅掩体。完工后步兵能在背敌一侧择位架枪或放箭。',
        descEn: 'Any friendly unit can assemble this timber barrier. Infantry can fire from sheltered positions behind it.',
    },
    [WORLD_SITE_KINDS.SANDBAG_WALL]: {
        categoryZh: '掩体',
        categoryEn: 'Cover',
        descZh: '所有己方单位均可就地堆筑的野战沙包墙，部署快捷，有效削减正面敌军火力。',
        descEn: 'Field sandbag wall constructible by all friendly units for fast frontal fire protection.',
    },
    [WORLD_SITE_KINDS.CITY_WALL]: {
        categoryZh: '掩体',
        categoryEn: 'Cover',
        descZh: '高耐久坚固城墙掩体，所有己方单位均可协助筑城；完工后可提供强力定向火力遮蔽并阻挡推进。',
        descEn: 'High-durability defensive wall constructible by all friendly units, offering strong directional cover.',
    },
    [WORLD_SITE_KINDS.SANDBAG_EMPLACEMENT]: {
        categoryZh: '掩体',
        categoryEn: 'Cover',
        descZh: '加固沙袋阵地用于保护前沿步兵，所有己方单位均可协助修建。防护随敌火来向变化。',
        descEn: 'Reinforced sandbag emplacement constructible by all friendly units to shelter frontline infantry.',
    },
    [WORLD_SITE_KINDS.CONCRETE_BUNKER]: {
        categoryZh: '掩体',
        categoryEn: 'Cover',
        descZh: '混凝土掩体提供更耐久的遮挡，所有己方单位均可协助修建。步兵会沿墙边分散占位。',
        descEn: 'A durable concrete barrier constructible by all friendly units with several sheltered infantry slots.',
    },
    [WORLD_SITE_KINDS.LANDMINE]: {
        categoryZh: '雷区陷阱',
        categoryEn: 'Minefield',
        descZh: '耗费战略物资并由工人埋设的地雷阵。友军可安全通过，敌方步兵、骑兵或坦克踩踏后立即剧烈引爆并造成范围高伤。',
        descEn: 'Material-costing minefield laid by workers. Friendly forces pass safely; hostile ground units trigger heavy AoE blast damage.',
    },
    [WORLD_SITE_KINDS.SERVER_NODE]: {
        categoryZh: '算力基建',
        categoryEn: 'Tech',
        descZh: '战略级 AI 指挥与算力中枢，提升情报与决策响应效率并维护周边控制区。',
        descEn: 'Strategic compute node enhancing AI command readiness and local control.',
    },
    [WORLD_SITE_KINDS.PROPAGANDA_TOWER]: {
        categoryZh: '认知宣传',
        categoryEn: 'Civic',
        descZh: '广播宣传塔，稳定民心、降低叛乱动荡风险，并具备广域领土文化投影半径。',
        descEn: 'Broadcast tower bolstering stability and projecting broad territorial influence.',
    },
    [WORLD_SITE_KINDS.AIRBASE]: {
        categoryZh: '航空基地',
        categoryEn: 'Air Power',
        descZh: '支撑空运补给与空中作战投送的战略机场，同步投影大范围控制领土。',
        descEn: 'Strategic airfield enabling airlift resupply and air operations.',
    },
    [WORLD_SITE_KINDS.NAVAL_BASE]: {
        categoryZh: '海运码头',
        categoryEn: 'Maritime Dock',
        descZh: '沿海渡口与海运码头，建成后立即开通跨岛轮渡航线：支持军团士兵登船跨海突击、工兵渡海拓城与物资商船跨岛转运！',
        descEn: 'Coastal ferry dock enabling cross-island sea transport for troops, pioneers, and supply/trade ferries.',
    },
    [WORLD_SITE_KINDS.MOTOR_POOL]: {
        categoryZh: '车马停放',
        categoryEn: 'Motor Pool',
        descZh: '公路货运停车场与车马驿站：所有公路马车/货运卡车必须在此建造与停放；发运时从停车场驶往装货点→卸货点，卸货后就近停入停车场或返回原停车场。',
        descEn: 'Road freight parking depot where all carts and trucks are built, dispatched to pickup/dropoff hubs, and parked at the nearest lot after unloading.',
    },
    [WORLD_SITE_KINDS.AIR_DEFENSE_SITE]: {
        categoryZh: '防空导弹',
        categoryEn: 'SAM Defense',
        descZh: '远程防空导弹与追踪雷达阵地（专发追踪防空导弹与硅基激光，绝不发射机枪子弹），优先拦截无人机与来袭导弹，无空情时兼顾对地导弹打击。',
        descEn: 'Long-range SAM radar battery firing dedicated anti-air missiles (and Era 4 lasers); prioritizes aircraft and incoming missiles, engaging ground hostiles when skies are clear.',
    },
    [WORLD_SITE_KINDS.AA_MG_TURRET]: {
        categoryZh: '近防机枪',
        categoryEn: 'AA Autocannon',
        descZh: '独立建造的防空速射机枪与高炮近防阵地（专发防空机枪曳光子弹与高炮弹幕，绝不发射导弹），优先拦截低空敌机与来袭导弹，无空情时兼顾对地平射压制。',
        descEn: 'Dedicated rapid-fire AA machine-gun & flak turret bunker; prioritizes low-altitude aircraft and missiles, suppressing nearby ground hostiles when skies are clear.',
    },
    [WORLD_SITE_KINDS.MISSILE_SILO]: {
        categoryZh: '战略导弹',
        categoryEn: 'Strategic',
        descZh: '远程战略导弹发射井，提供威慑与远程精确打击能力。',
        descEn: 'Strategic missile silo providing long-range strike deterrence.',
    },
});

export const SITE_KIND_LABELS = Object.freeze({
    ...Object.fromEntries(Object.entries(INDUSTRY_SITE_PROFILES).map(([id, profile]) => [id, { zh: profile.zh, en: profile.en }])),
    [WORLD_SITE_KINDS.CITY]: { zh: '核心城池', en: 'City Hub' },
    [WORLD_SITE_KINDS.FARMSTEAD]: { zh: '集体农庄', en: 'Farmstead' },
    [WORLD_SITE_KINDS.GRANARY]: { zh: '粮食仓库', en: 'Granary' },
    [WORLD_SITE_KINDS.MATERIAL_WAREHOUSE]: { zh: '建材仓库', en: 'Material Warehouse' },
    [WORLD_SITE_KINDS.AMMO_DEPOT]: { zh: '弹药军械库', en: 'Ammo Depot' },
    [WORLD_SITE_KINDS.FUEL_DEPOT]: { zh: '油料储罐库', en: 'Fuel Depot' },
    [WORLD_SITE_KINDS.BARRACKS]: { zh: '征兵训练营', en: 'Barracks' },
    [WORLD_SITE_KINDS.RESIDENTIAL_BLOCK]: { zh: '居民楼', en: 'Residential Block' },
    [WORLD_SITE_KINDS.HOSPITAL]: { zh: '医院', en: 'Hospital' },
    [WORLD_SITE_KINDS.REPAIR_WORKSHOP]: { zh: '维修站', en: 'Repair Workshop' },
    [WORLD_SITE_KINDS.FARMLAND]: { zh: '自垦耕地', en: 'Farmland' },
    [WORLD_SITE_KINDS.MILITARY_FACTORY]: { zh: '军工厂', en: 'Military Factory' },
    [WORLD_SITE_KINDS.CIVILIAN_FACTORY]: { zh: '民用工厂', en: 'Civilian Factory' },
    [WORLD_SITE_KINDS.SUPPLY_DEPOT]: { zh: '补给枢纽', en: 'Supply Depot' },
    [WORLD_SITE_KINDS.FORTIFICATION]: { zh: '野战要塞', en: 'Fortification' },
    [WORLD_SITE_KINDS.TIMBER_BARRICADE]: { zh: '木栅掩体', en: 'Timber Barricade' },
    [WORLD_SITE_KINDS.SANDBAG_WALL]: { zh: '沙包墙', en: 'Sandbag Wall' },
    [WORLD_SITE_KINDS.CITY_WALL]: { zh: '城墙', en: 'City Wall' },
    [WORLD_SITE_KINDS.SANDBAG_EMPLACEMENT]: { zh: '沙袋掩体', en: 'Sandbag Emplacement' },
    [WORLD_SITE_KINDS.CONCRETE_BUNKER]: { zh: '混凝土掩体', en: 'Concrete Bunker' },
    [WORLD_SITE_KINDS.LANDMINE]: { zh: '地雷阵', en: 'Landmine' },
    [WORLD_SITE_KINDS.SERVER_NODE]: { zh: '算力节点', en: 'Server Node' },
    [WORLD_SITE_KINDS.PROPAGANDA_TOWER]: { zh: '宣传塔', en: 'Propaganda Tower' },
    [WORLD_SITE_KINDS.AIRBASE]: { zh: '空军基地', en: 'Airbase' },
    [WORLD_SITE_KINDS.NAVAL_BASE]: { zh: '海军军港', en: 'Naval Base' },
    [WORLD_SITE_KINDS.MOTOR_POOL]: { zh: '货运停车场', en: 'Parking Lot' },
    [WORLD_SITE_KINDS.AIR_DEFENSE_SITE]: { zh: '防空导弹阵地', en: 'SAM Battery' },
    [WORLD_SITE_KINDS.AA_MG_TURRET]: { zh: '防空机枪阵地', en: 'AA MG Turret' },
    [WORLD_SITE_KINDS.MISSILE_SILO]: { zh: '导弹发射井', en: 'Missile Silo' },
});

const SITE_KIND_ALIASES = Object.freeze({
    factory: WORLD_SITE_KINDS.MILITARY_FACTORY,
    military_factory: WORLD_SITE_KINDS.MILITARY_FACTORY,
    militaryfactory: WORLD_SITE_KINDS.MILITARY_FACTORY,
    civilian_factory: WORLD_SITE_KINDS.CIVILIAN_FACTORY,
    civilianfactory: WORLD_SITE_KINDS.CIVILIAN_FACTORY,
    supply_depot: WORLD_SITE_KINDS.SUPPLY_DEPOT,
    supplydepot: WORLD_SITE_KINDS.SUPPLY_DEPOT,
    depot: WORLD_SITE_KINDS.SUPPLY_DEPOT,
    fortification: WORLD_SITE_KINDS.FORTIFICATION,
    fort: WORLD_SITE_KINDS.FORTIFICATION,
    timber_barricade: WORLD_SITE_KINDS.TIMBER_BARRICADE,
    sandbag_wall: WORLD_SITE_KINDS.SANDBAG_WALL,
    sandbag: WORLD_SITE_KINDS.SANDBAG_WALL,
    city_wall: WORLD_SITE_KINDS.CITY_WALL,
    stone_wall: WORLD_SITE_KINDS.CITY_WALL,
    wall: WORLD_SITE_KINDS.CITY_WALL,
    sandbag_emplacement: WORLD_SITE_KINDS.SANDBAG_EMPLACEMENT,
    concrete_bunker: WORLD_SITE_KINDS.CONCRETE_BUNKER,
    landmine: WORLD_SITE_KINDS.LANDMINE,
    mine: WORLD_SITE_KINDS.LANDMINE,
    minefield: WORLD_SITE_KINDS.LANDMINE,
    server_node: WORLD_SITE_KINDS.SERVER_NODE,
    servernode: WORLD_SITE_KINDS.SERVER_NODE,
    propaganda_tower: WORLD_SITE_KINDS.PROPAGANDA_TOWER,
    propagandatower: WORLD_SITE_KINDS.PROPAGANDA_TOWER,
    airbase: WORLD_SITE_KINDS.AIRBASE,
    naval_base: WORLD_SITE_KINDS.NAVAL_BASE,
    navalbase: WORLD_SITE_KINDS.NAVAL_BASE,
    motor_pool: WORLD_SITE_KINDS.MOTOR_POOL,
    motorpool: WORLD_SITE_KINDS.MOTOR_POOL,
    parking_lot: WORLD_SITE_KINDS.MOTOR_POOL,
    parking: WORLD_SITE_KINDS.MOTOR_POOL,
    garage: WORLD_SITE_KINDS.MOTOR_POOL,
    air_defense: WORLD_SITE_KINDS.AIR_DEFENSE_SITE,
    air_defense_site: WORLD_SITE_KINDS.AIR_DEFENSE_SITE,
    sam_site: WORLD_SITE_KINDS.AIR_DEFENSE_SITE,
    aa_mg_turret: WORLD_SITE_KINDS.AA_MG_TURRET,
    aa_mg: WORLD_SITE_KINDS.AA_MG_TURRET,
    aa_turret: WORLD_SITE_KINDS.AA_MG_TURRET,
    flak_turret: WORLD_SITE_KINDS.AA_MG_TURRET,
    missile_silo: WORLD_SITE_KINDS.MISSILE_SILO,
    farmstead: WORLD_SITE_KINDS.FARMSTEAD,
    farm: WORLD_SITE_KINDS.FARMSTEAD,
    granary: WORLD_SITE_KINDS.GRANARY,
    food_warehouse: WORLD_SITE_KINDS.GRANARY,
    grain_depot: WORLD_SITE_KINDS.GRANARY,
    material_warehouse: WORLD_SITE_KINDS.MATERIAL_WAREHOUSE,
    warehouse: WORLD_SITE_KINDS.MATERIAL_WAREHOUSE,
    materials_depot: WORLD_SITE_KINDS.MATERIAL_WAREHOUSE,
    ammo_depot: WORLD_SITE_KINDS.AMMO_DEPOT,
    armory: WORLD_SITE_KINDS.AMMO_DEPOT,
    arsenal: WORLD_SITE_KINDS.AMMO_DEPOT,
    fuel_depot: WORLD_SITE_KINDS.FUEL_DEPOT,
    oil_depot: WORLD_SITE_KINDS.FUEL_DEPOT,
    barracks: WORLD_SITE_KINDS.BARRACKS,
    training_camp: WORLD_SITE_KINDS.BARRACKS,
    residential_block: WORLD_SITE_KINDS.RESIDENTIAL_BLOCK,
    hospital: WORLD_SITE_KINDS.HOSPITAL,
    repair_workshop: WORLD_SITE_KINDS.REPAIR_WORKSHOP,
    aid_station: WORLD_SITE_KINDS.HOSPITAL,
    residential: WORLD_SITE_KINDS.RESIDENTIAL_BLOCK,
    housing: WORLD_SITE_KINDS.RESIDENTIAL_BLOCK,
    apartment: WORLD_SITE_KINDS.RESIDENTIAL_BLOCK,
    farmland: WORLD_SITE_KINDS.FARMLAND,
    cropland: WORLD_SITE_KINDS.FARMLAND,
    city: WORLD_SITE_KINDS.CITY,
});

export function normalizeSiteKind(raw) {
    const key = String(raw || '').trim().toLowerCase();
    return Object.hasOwn(INDUSTRY_SITE_PROFILES, key) ? key : (SITE_KIND_ALIASES[key] || null);
}

export function createEmptyWorldSitesRoot() {
    return {
        byId: {},
        nextSiteSeq: 1,
        revision: 1,
        structureRevision: 1,
        hpRevision: 1,
    };
}

export function cloneWorldSitesForMutation(worldSites) {
    if (!worldSites?.byId) return createEmptyWorldSitesRoot();
    const byId = {};
    for (const id in worldSites.byId) {
        if (Object.hasOwn(worldSites.byId, id)) {
            byId[id] = { ...worldSites.byId[id] };
        }
    }
    return {
        byId,
        nextSiteSeq: worldSites.nextSiteSeq ?? 1,
        ...(worldSites.airfieldLayoutVersion ? { airfieldLayoutVersion: worldSites.airfieldLayoutVersion } : {}),
        revision: worldSites.revision ?? 1,
        structureRevision: worldSites.structureRevision ?? worldSites.revision ?? 1,
        hpRevision: worldSites.hpRevision ?? 1,
    };
}

export function createEmptyFacilityBag() {
    return {
        militaryFactory: 0,
        civilianFactory: 0,
        supplyDepot: 0,
        fortification: 0,
        serverNode: 0,
        propagandaTower: 0,
        airbase: 0,
        navalBase: 0,
        motorPool: 0,
        airDefense: 0,
        aaMgTurret: 0,
        missileSilo: 0,
        farmstead: 0,
        granary: 0,
        materialWarehouse: 0,
        ammoDepot: 0,
        fuelDepot: 0,
        barracks: 0,
        residentialBlock: 0,
        farmland: 0,
    };
}

export function addSiteToFacilityBag(bag, site, { includeConstructing = false } = {}) {
    if (!includeConstructing && site?.status === 'constructing') return;
    const lv = Math.max(1, Number(site?.level) || 1);
    switch (site?.kind) {
        case WORLD_SITE_KINDS.MILITARY_FACTORY: bag.militaryFactory += lv; break;
        case WORLD_SITE_KINDS.CIVILIAN_FACTORY: bag.civilianFactory += lv; break;
        case WORLD_SITE_KINDS.SUPPLY_DEPOT: bag.supplyDepot += lv; break;
        case WORLD_SITE_KINDS.FORTIFICATION: bag.fortification += lv; break;
        case WORLD_SITE_KINDS.SERVER_NODE: bag.serverNode += lv; break;
        case WORLD_SITE_KINDS.PROPAGANDA_TOWER: bag.propagandaTower += lv; break;
        case WORLD_SITE_KINDS.AIRBASE: bag.airbase += lv; break;
        case WORLD_SITE_KINDS.NAVAL_BASE: bag.navalBase += lv; break;
        case WORLD_SITE_KINDS.MOTOR_POOL: bag.motorPool = (bag.motorPool || 0) + lv; break;
        case WORLD_SITE_KINDS.AIR_DEFENSE_SITE: bag.airDefense += lv; break;
        case WORLD_SITE_KINDS.AA_MG_TURRET: bag.aaMgTurret = (bag.aaMgTurret || 0) + lv; break;
        case WORLD_SITE_KINDS.MISSILE_SILO: bag.missileSilo += lv; break;
        case WORLD_SITE_KINDS.FARMSTEAD: bag.farmstead += lv; break;
        case WORLD_SITE_KINDS.GRANARY: bag.granary += lv; break;
        case WORLD_SITE_KINDS.MATERIAL_WAREHOUSE: bag.materialWarehouse += lv; break;
        case WORLD_SITE_KINDS.AMMO_DEPOT: bag.ammoDepot += lv; break;
        case WORLD_SITE_KINDS.FUEL_DEPOT: bag.fuelDepot += lv; break;
        case WORLD_SITE_KINDS.BARRACKS: bag.barracks += lv; break;
        case WORLD_SITE_KINDS.RESIDENTIAL_BLOCK: bag.residentialBlock += lv; break;
        case WORLD_SITE_KINDS.FARMLAND: bag.farmland += lv; break;
        default: break;
    }
}

/**
 * 汇总某个势力当前所有实控坐标设施的数量（直接按坐标实控归属，绝不因周边地块易手而误算）。
 */
export function summarizeFactionOwnedSites(state, factionId) {
    const totals = { cities: 0, ...createEmptyFacilityBag() };
    const sitesById = state?.worldSites?.byId;
    if (!sitesById || !factionId) return totals;

    for (const id in sitesById) {
        if (!Object.hasOwn(sitesById, id)) continue;
        const s = sitesById[id];
        if (!s || s.ownerFactionId !== factionId) continue;
        if (s.kind === WORLD_SITE_KINDS.CITY) {
            totals.cities += 1;
        } else {
            addSiteToFacilityBag(totals, s, { includeConstructing: true });
        }
    }
    return totals;
}
