/**
 * @file campaignSandboxInitializer.js
 * @description 战役模式开局编组与定居点初始化：使用师/军团级编制（含行动点）+ 领地融合设施，彻底替代上万像素小人。
 */

import { divideAmmunitionBudget, RESOURCE_TYPES } from '../economyResourceCatalog.js';
import { getFactionEraIndex, isSiteKindUnlockedForEra } from '../eraCatalog.js';
import {
    BUILDING_ENTITY_TYPES,
    createEmptyTotalWarSandboxState,
    createOccupationState,
    createSettlement,
    createWorldEntity,
    indexSettlements,
    indexWorldEntities,
} from '../totalWarSandboxSchema.js';
import {
    FORMATION_BRANCHES,
    buildFormationDisplayLabel,
    getFormationProfile,
    isAirFormation,
    isNavalFormation,
    isFormationUnlockedInEra,
} from './formationCatalog.js';
import {
    buildTerritoryFacilitiesSnapshot,
    buildTerritoryFacilityAnchors,
    syncTerritoryFieldsFromFacilities,
} from './territoryFacilities.js';
import { FORMATION_STANCES } from './formationManagement.js';
import { isPixelFormationProfile, toPixelModeledUnit } from './pixelFormationRules.js';

export function buildCampaignTotalWarSandboxState(territories = {}, factions = {}, options = {}) {
    const sandbox = createEmptyTotalWarSandboxState();
    const factionOrdinals = {};
    const allEntities = [];
    const allSettlements = [];

    const territoryList = Array.isArray(options?.territoryIds) && options.territoryIds.length > 0
        ? options.territoryIds.map((id) => territories[id]).filter((t) => t?.id)
        : Object.values(territories || {}).filter((t) => t?.id);

    const isGlobalDense = territoryList.length > 260;
    const pixelSandbox = options.pixelSandbox === true;
    if (pixelSandbox) sandbox.pixelGroundFormationsRetired = true;
    const adjacencyById = options?.adjacencyById || {};

    // 为每个拥有沿海领地的势力选定 1 座开局军港母港（首都沿海优先，其次经济/枢纽最高沿海）
    const navalHomeTerritoryIdByFaction = {};
    const bestNavalCandidateByFaction = {};
    territoryList.forEach((t) => {
        if (!t?.owner || !t.isCoast) return;
        const score = (t.is_capital ? 10000 : 0) + (Number(t.hubTier) || 1) * 80 + (Number(t.money_yield) || 0);
        const prev = bestNavalCandidateByFaction[t.owner];
        if (!prev || score > prev.score) {
            bestNavalCandidateByFaction[t.owner] = { id: t.id, score };
        }
    });
    Object.entries(bestNavalCandidateByFaction).forEach(([fid, rec]) => {
        navalHomeTerritoryIdByFaction[fid] = rec.id;
    });
    const navalHomeIds = new Set(Object.values(navalHomeTerritoryIdByFaction));

    let selectedFormationTerritoryIds = null;
    if (isGlobalDense) {
        selectedFormationTerritoryIds = new Set();
        const rankTerritory = (territory) => pixelSandbox ? territory.money_yield || 0 : territory.population || 0;
        const ownedByFaction = {};
        const neutralCandidates = [];

        territoryList.forEach((t) => {
            if (t.owner) {
                if (!ownedByFaction[t.owner]) ownedByFaction[t.owner] = [];
                ownedByFaction[t.owner].push(t);
            } else if ((t.server_node_level || 0) >= 2 || (t.money_yield || 0) >= 95) {
                neutralCandidates.push(t);
            }
        });

        Object.entries(ownedByFaction).forEach(([factionId, ownedList]) => {
            ownedList.sort((a, b) => {
                const capA = a.is_capital ? 1 : 0;
                const capB = b.is_capital ? 1 : 0;
                if (capB !== capA) return capB - capA;
                const navA = navalHomeIds.has(a.id) ? 1 : 0;
                const navB = navalHomeIds.has(b.id) ? 1 : 0;
                if (navB !== navA) return navB - navA;
                const borderA = (adjacencyById[a.id] || []).some((nb) => territories[nb]?.owner !== factionId) ? 1 : 0;
                const borderB = (adjacencyById[b.id] || []).some((nb) => territories[nb]?.owner !== factionId) ? 1 : 0;
                if (borderB !== borderA) return borderB - borderA;
                return rankTerritory(b) - rankTerritory(a);
            });
            ownedList.slice(0, 16).forEach((t) => selectedFormationTerritoryIds.add(t.id));
        });

        neutralCandidates
            .sort((a, b) => rankTerritory(b) - rankTerritory(a))
            .slice(0, 96)
            .forEach((t) => selectedFormationTerritoryIds.add(t.id));
    }

    const nextOrdinal = (factionId) => {
        const key = factionId || '_neutral';
        factionOrdinals[key] = (factionOrdinals[key] || 0) + 1;
        return factionOrdinals[key];
    };

    territoryList.forEach((territory) => {
        const isNavalHome = navalHomeIds.has(territory.id);
        const eraIndex = getFactionEraIndex(factions[territory.owner]);
        const facilities = buildTerritoryFacilitiesSnapshot(territory);
        if (eraIndex < getFormationProfile(FORMATION_BRANCHES.FIGHTER_WING).minEraIndex) {
            facilities.airbase = 0;
        } else if (territory.owner && territory.is_capital && facilities.airbase < 1) {
            facilities.airbase = 1;
        }
        if (!isSiteKindUnlockedForEra(BUILDING_ENTITY_TYPES.MISSILE_SILO, eraIndex)) {
            facilities.missileSilo = 0;
        }
        if (territory.owner && isNavalHome && facilities.navalBase < 1) {
            facilities.navalBase = 1;
        }
        syncTerritoryFieldsFromFacilities(territory, facilities);

        if (territory.owner) {
            const settlement = buildCampaignSettlement(territory, facilities, pixelSandbox, eraIndex);
            if (settlement) allSettlements.push(settlement);
            allEntities.push(...buildTerritoryFacilityAnchors(territory));
        }

        const allowFormations = (!territory.isWilderness || Boolean(territory.owner))
            && (!pixelSandbox || Boolean(territory.owner))
            && (!selectedFormationTerritoryIds || selectedFormationTerritoryIds.has(territory.id));
        const formations = allowFormations
            ? buildInitialTerritoryFormations(territory, nextOrdinal, { isGlobalDense, isNavalHome, eraIndex, pixelSandbox })
            : [];
        allEntities.push(...formations);
        if (pixelSandbox) {
            territory.population = 0;
            territory.army = { regulars: 0, militia: 0 };
        } else if (formations.length > 0) {
            syncTerritoryArmyCountsFromFormations(territory, formations);
        }

        sandbox.occupation.byTerritoryId[territory.id] = createOccupationState({
            territoryId: territory.id,
            controllerFactionId: territory.owner ?? null,
            status: territory.owner ? 'controlled' : 'neutral',
            progressByFactionId: territory.owner ? { [territory.owner]: 1 } : {},
        });
    });

    sandbox.entities = indexWorldEntities(pixelSandbox ? allEntities.map(toPixelModeledUnit) : allEntities);
    sandbox.settlements = indexSettlements(allSettlements);
    // 战役模式不在地图上派发微观打工小人（保留计算内核）
    sandbox.agents = { byId: {}, bySettlementId: {}, byFactionId: {} };
    return sandbox;
}

function buildCampaignSettlement(territory, facilities, pixelSandbox, eraIndex) {
    const population = pixelSandbox ? 0 : Math.max(100000, Number(territory.population) || 500000);
    // Physical scenarios get a fixed initial provisioning grant before the roster is seeded.
    const stockScale = pixelSandbox ? 1.5 : Math.max(0.5, Math.min(4.8, Math.pow(population / 1000000, 0.36)));
    return createSettlement({
        id: `settlement:${territory.id}`,
        factionId: territory.owner,
        territoryId: territory.id,
        name: `${territory.name || territory.id}`,
        population,
        housingCapacity: Math.round(population * 1.25),
        storage: {
            [RESOURCE_TYPES.FOOD]: Math.min(440, Math.round(75 + stockScale * 40)),
            // 原粮必须靠农田收获/运输入库：仅在高级开局首都象征性给一次磨坊启动料。
            [RESOURCE_TYPES.GRAIN]: pixelSandbox && eraIndex >= 3 && territory.is_capital ? 144 : 0,
            [RESOURCE_TYPES.POWER]: Math.min(240, Math.round(62 + facilities.civilianFactory * 14 + facilities.serverNode * 14)),
            [RESOURCE_TYPES.FUEL]: Math.min(280, Math.round(58 + facilities.militaryFactory * 16 + facilities.supplyDepot * 18 + stockScale * 10)),
            [RESOURCE_TYPES.WOOD]: territory.is_capital ? 52 : 24,
            [RESOURCE_TYPES.METAL]: territory.is_capital ? 56 : 22,
            [RESOURCE_TYPES.LOGS]: territory.is_capital ? 28 : 12,
            [RESOURCE_TYPES.ORE]: territory.is_capital ? 30 : 14,
            [RESOURCE_TYPES.STONE]: territory.is_capital ? 28 : 12,
            [RESOURCE_TYPES.CRUDE_OIL]: territory.is_capital ? 22 : 8,
            [RESOURCE_TYPES.COAL]: territory.is_capital ? 24 : 10,
            [RESOURCE_TYPES.MASONRY]: territory.is_capital ? 24 : 9,
            [RESOURCE_TYPES.MACHINE_PARTS]: territory.is_capital ? 18 : 6,
            [RESOURCE_TYPES.INFANTRY_EQUIPMENT]: territory.is_capital ? 24 : 8,
            [RESOURCE_TYPES.INDUSTRIAL_MATERIALS]: Math.min(540, Math.round(88 + facilities.civilianFactory * 26 + (territory.is_capital ? 45 : 0) + stockScale * 16)),
            ...divideAmmunitionBudget(Math.min(340, Math.round(56 + facilities.militaryFactory * 20 + (territory.is_capital ? 38 : 16))), eraIndex, 0),
            [RESOURCE_TYPES.MEDICINE]: Math.min(190, Math.round(36 + stockScale * 18)),
            [RESOURCE_TYPES.CHIPS]: Math.min(150, Math.round(20 + facilities.serverNode * 10 + (territory.is_capital ? 18 : 6))),
            [RESOURCE_TYPES.COMPUTE]: Math.min(260, Math.round(28 + facilities.serverNode * 18 + (territory.is_capital ? 28 : 8))),
        },
        industry: {
            civilian: facilities.civilianFactory,
            military: facilities.militaryFactory,
            logistics: facilities.supplyDepot,
            power: territory.is_capital ? 2 : 1,
            data: facilities.serverNode,
            chip: facilities.serverNode > 0 ? 1 : 0,
        },
        safety: Math.max(45, Math.min(100, 64 + facilities.fortification * 10)),
        expansionPressure: 0,
        jobCapacity: territory.is_capital ? 3 : 2,
    });
}

function deterministicUnitVariance(seedText) {
    let h = 2166136261;
    const str = String(seedText || '');
    for (let i = 0; i < str.length; i += 1) {
        h ^= str.charCodeAt(i);
        h = Math.imul(h, 16777619);
    }
    return ((h >>> 0) % 1000) / 1000;
}

/**
 * 综合地区人口、经济产出、工业设施、枢纽等级与要塞评估地区综合防卫实力指数 (0..1)
 */
export function computeRegionalDefensePowerScore(territory = {}) {
    const pop = Math.max(50000, Number(territory.population) || 500000);
    // 对数人口归一化：10 万 ~ 1.2 亿映射到 0..1
    const popScore = Math.max(0, Math.min(1, (Math.log10(pop) - 5.0) / 3.10));

    const moneyYield = Math.max(10, Number(territory.money_yield) || 45);
    const econScore = Math.max(0, Math.min(1, (moneyYield - 20) / 215));

    const hubTier = Math.max(1, Math.min(3, Number(territory.hubTier) || 1));
    const hubScore = (hubTier - 1) / 2;

    const econTier = Math.max(0, Math.min(3, Number(territory.economicTier) || 1));
    const tierScore = econTier / 3;

    const infraCount = (Number(territory.factories) || 0)
        + (Number(territory.civilian_factories) || 0)
        + (Number(territory.server_node_level) || 0)
        + (Number(territory.fort_level) || 0);
    const infraScore = Math.max(0, Math.min(1, infraCount / 6));

    const terrain = String(territory.terrain || 'PLAINS').toUpperCase();
    const urbanBonus = terrain === 'URBAN' ? 0.14 : 0;
    const frontierPenalty = (terrain === 'DESERT' || terrain === 'MOUNTAIN' || terrain === 'MOUNTAINS') && econScore < 0.35
        ? -0.09
        : 0;

    const weighted = popScore * 0.28
        + econScore * 0.34
        + hubScore * 0.12
        + tierScore * 0.14
        + infraScore * 0.12
        + urbanBonus
        + frontierPenalty;
    return Math.max(0.05, Math.min(1, Number(weighted.toFixed(3))));
}

function buildInitialTerritoryFormations(territory, nextOrdinal, { isGlobalDense = false, isNavalHome = false, eraIndex = 3, pixelSandbox = false } = {}) {
    const formations = [];
    const owner = territory.owner ?? null;

    const addFormation = (branch, overrides = {}) => {
        const profile = getFormationProfile(branch);
        if ((pixelSandbox && !isPixelFormationProfile(profile)) || !isFormationUnlockedInEra(profile, eraIndex)) return;
        const ord = nextOrdinal(owner);
        const suffix = String(ord).padStart(2, '0');
        const id = `formation:${owner || 'neutral'}:${territory.id}:${profile.codePrefix.toLowerCase()}:${suffix}`;
        const hp = Math.max(240, Math.round(overrides.hp ?? profile.hp));
        const representedCount = Math.max(1200, Math.round(overrides.representedCount ?? profile.baseStrength));
        const zhName = overrides.customZhName || buildFormationDisplayLabel(ord, profile, 'zh');
        const enName = overrides.customEnName || buildFormationDisplayLabel(ord, profile, 'en');
        formations.push(createWorldEntity({
            id,
            type: profile.entityType,
            factionId: owner,
            territoryId: territory.id,
            position: {
                longitude: territory.longitude ?? 0,
                latitude: territory.latitude ?? 0,
                localX: 0.5,
                localY: 0.5,
            },
            hp,
            maxHp: hp,
            metadata: {
                isFormation: true,
                formationBranch: profile.id,
                formationName: zhName,
                formationEnName: enName,
                formationCode: `${ord}${profile.codePrefix}`,
                ap: profile.maxAp,
                maxAp: profile.maxAp,
                representedCount,
                role: profile.role,
                stance: overrides.stance || FORMATION_STANCES.DEFEND,
                entrenched: Boolean(overrides.entrenched),
                neutralDefenseTier: overrides.neutralDefenseTier || null,
            },
        }));
    };

    if (!owner) {
        // 中立地区按人口、经济、工业与地形差异化生成地方武装，彻底告别全图千篇一律的 6k 模板
        const powerScore = computeRegionalDefensePowerScore(territory);
        const variance = 0.88 + deterministicUnitVariance(territory.id) * 0.24; // 0.88 ~ 1.12
        const terrain = String(territory.terrain || 'PLAINS').toUpperCase();
        const isMountainOrFort = terrain === 'MOUNTAINS' || terrain === 'MOUNTAIN' || (territory.fort_level || 0) >= 1;
        const shortName = territory.name || territory.id;

        if (isGlobalDense) {
            // 全球 4500+ 密集模式保持单编制缩放，兼顾性能与地区强弱差异 (2k ~ 16k)
            const scaledStrength = Math.round((2200 + powerScore * 13800) * variance);
            const scaledHp = Math.round((460 + powerScore * 1240) * variance);
            addFormation(FORMATION_BRANCHES.GARRISON_BRIGADE, {
                representedCount: scaledStrength,
                hp: scaledHp,
                entrenched: isMountainOrFort,
                neutralDefenseTier: powerScore >= 0.72 ? 'heavy_hub' : (powerScore >= 0.42 ? 'regional' : 'frontier'),
            });
            return formations;
        }

        if (powerScore < 0.30) {
            // 边疆/低人口地区：轻型守备团 (1.8k ~ 3.8k)
            const strength = Math.round((1900 + powerScore * 5200) * variance);
            const hp = Math.round((620 + powerScore * 780) * variance);
            addFormation(FORMATION_BRANCHES.GARRISON_BRIGADE, {
                representedCount: strength,
                hp,
                customZhName: `${shortName}边防守备团`,
                customEnName: `${shortName} Frontier Militia`,
                entrenched: isMountainOrFort,
                neutralDefenseTier: 'frontier',
            });
        } else if (powerScore < 0.56) {
            // 中等内陆省区：标准地方防卫旅 (4.8k ~ 8.6k)
            const strength = Math.round((4200 + (powerScore - 0.25) * 13500) * variance);
            const hp = Math.round((760 + (powerScore - 0.25) * 1250) * variance);
            addFormation(FORMATION_BRANCHES.GARRISON_BRIGADE, {
                representedCount: strength,
                hp,
                customZhName: `${shortName}地方防卫旅`,
                customEnName: `${shortName} Defense Brig`,
                entrenched: isMountainOrFort,
                neutralDefenseTier: 'regional',
            });
        } else if (powerScore < 0.76) {
            // 人口与经济大省：地方主力防卫师 + 炮兵/守备支援旅 (总计 11.5k ~ 17k)
            const mainStrength = Math.round((7800 + (powerScore - 0.50) * 11500) * variance);
            const mainHp = Math.round((1050 + (powerScore - 0.50) * 1100) * variance);
            addFormation(FORMATION_BRANCHES.INFANTRY_DIVISION, {
                representedCount: mainStrength,
                hp: mainHp,
                customZhName: `${shortName}省防主力师`,
                customEnName: `${shortName} Regional Div`,
                entrenched: isMountainOrFort,
                neutralDefenseTier: 'provincial_core',
            });
            const supportBranch = isMountainOrFort
                ? FORMATION_BRANCHES.ARTILLERY_BRIGADE
                : FORMATION_BRANCHES.GARRISON_BRIGADE;
            addFormation(supportBranch, {
                representedCount: Math.round((3600 + powerScore * 2400) * variance),
                hp: Math.round((680 + powerScore * 420) * variance),
                customZhName: isMountainOrFort ? `${shortName}山地重炮旅` : `${shortName}警备支援旅`,
                customEnName: isMountainOrFort ? `${shortName} Artillery Brig` : `${shortName} Guard Brig`,
                entrenched: true,
                neutralDefenseTier: 'provincial_core',
            });
        } else {
            // 核心大都会/富裕沿海重镇：主力卫戍师 + 机械化装甲旅 + 炮兵防卫旅 (总计 18k ~ 25k)
            addFormation(FORMATION_BRANCHES.INFANTRY_DIVISION, {
                representedCount: Math.round((10200 + (powerScore - 0.72) * 8500) * variance),
                hp: Math.round((1250 + (powerScore - 0.72) * 900) * variance),
                customZhName: `${shortName}卫戍主力师`,
                customEnName: `${shortName} Garrison Div`,
                entrenched: true,
                neutralDefenseTier: 'heavy_hub',
            });
            addFormation(FORMATION_BRANCHES.ARMORED_DIVISION, {
                representedCount: Math.round((5400 + (powerScore - 0.72) * 4500) * variance),
                hp: Math.round((1380 + (powerScore - 0.72) * 750) * variance),
                customZhName: `${shortName}机械化快反旅`,
                customEnName: `${shortName} Mech Brig`,
                entrenched: false,
                neutralDefenseTier: 'heavy_hub',
            });
            if (isMountainOrFort || powerScore >= 0.88) {
                addFormation(FORMATION_BRANCHES.ARTILLERY_BRIGADE, {
                    representedCount: Math.round(4200 * variance),
                    hp: Math.round(860 * variance),
                    customZhName: `${shortName}城防炮兵旅`,
                    customEnName: `${shortName} Fortress Arty`,
                    entrenched: true,
                    neutralDefenseTier: 'heavy_hub',
                });
            }
        }
        return formations;
    }

    if (territory.is_capital) {
        addFormation(FORMATION_BRANCHES.INFANTRY_DIVISION);
        addFormation(FORMATION_BRANCHES.ARMORED_DIVISION);
        addFormation(FORMATION_BRANCHES.FIGHTER_WING);
        if (isNavalHome) {
            addFormation(FORMATION_BRANCHES.NAVAL_FLEET);
        }
        addFormation(FORMATION_BRANCHES.MISSILE_BRIGADE);
        addFormation(FORMATION_BRANCHES.LOGISTICS_CORPS);
        return formations;
    }

    addFormation(FORMATION_BRANCHES.INFANTRY_DIVISION);
    if (isNavalHome) {
        addFormation(FORMATION_BRANCHES.NAVAL_FLEET);
    }
    if ((territory.hubTier || 1) >= 2 || (territory.factories || 0) >= 1) {
        addFormation(FORMATION_BRANCHES.ARMORED_DIVISION);
    } else if (territory.terrain === 'MOUNTAINS' || territory.terrain === 'MOUNTAIN') {
        addFormation(FORMATION_BRANCHES.ARTILLERY_BRIGADE);
    }
    return formations;
}

function syncTerritoryArmyCountsFromFormations(territory, formations) {
    let regulars = 0;
    let militia = 0;
    formations.forEach((f) => {
        if (isAirFormation(f) || isNavalFormation(f)) return;
        const strength = Number(f.metadata?.representedCount) || 5000;
        if (f.metadata?.formationBranch === FORMATION_BRANCHES.GARRISON_BRIGADE) {
            militia += strength;
        } else {
            regulars += strength;
        }
    });
    territory.army = { regulars, militia };
}
