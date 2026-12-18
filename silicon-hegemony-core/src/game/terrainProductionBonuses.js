/**
 * @file terrainProductionBonuses.js
 * @description 不同地块/地形区域的差异化生产加成与建筑选址协同配置（单一事实来源）：
 *              - 平原 (PLAINS)：粮仓沃土（粮食 +35%，农贸税收 +8%，民工/机场协同）
 *              - 森林 (FOREST)：林木建材与隐蔽工坊（工业建材 +30%，医药 +20%，民工/工事协同）
 *              - 山地 (MOUNTAINS)：矿冶重工与水电（工业建材 +40%，弹药 +28%，电力 +18%，军工/要塞/导弹井协同；粮食 -28%）
 *              - 荒漠 (DESERT)：油气开采与光伏电站（燃油 +48%，电力 +32%，补给炼油/机场/绿电算力协同；粮食 -32%）
 *              - 沼泽 (SWAMP)：生物医药与水网渔农（医药 +42%，粮食 +14%，燃油 +12%；建材 -15%）
 *              - 都会 (URBAN)：金融税收与高精芯片算力（芯片 +38%，算力 +35%，税收 +28%，弹药 +15%，造兵提速 +15%；粮食 -15%）
 *              - 沿海 (COAST)：海贸航运叠加（税收 +14%，粮食 +18%，燃油 +12%，海军军港协同 +25%）
 */

import { AMMUNITION_RESOURCE_TYPES, RESOURCE_TYPES, RESOURCE_TYPE_VALUES } from './economyResourceCatalog.js';
import { PRODUCTION_LINE_TYPES } from './productionLineCatalog.js';

export const TERRAIN_PRODUCTION_PROFILES = Object.freeze({
    PLAINS: Object.freeze({
        key: 'PLAINS',
        zhTag: '粮仓沃土',
        enTag: 'Breadbasket',
        taxMult: 1.08,
        trainSpeedMult: 1.05,
        resourceMults: Object.freeze({
            [RESOURCE_TYPES.FOOD]: 1.35,
            [RESOURCE_TYPES.POWER]: 1.00,
            [RESOURCE_TYPES.FUEL]: 0.96,
            [RESOURCE_TYPES.INDUSTRIAL_MATERIALS]: 1.00,
            ...Object.fromEntries(AMMUNITION_RESOURCE_TYPES.map(id => [id, 1.00])),
            [RESOURCE_TYPES.MEDICINE]: 1.04,
            [RESOURCE_TYPES.CHIPS]: 0.96,
            [RESOURCE_TYPES.COMPUTE]: 0.98,
        }),
    }),
    FOREST: Object.freeze({
        key: 'FOREST',
        zhTag: '林木建材',
        enTag: 'Timber & Herb',
        taxMult: 1.00,
        trainSpeedMult: 1.00,
        resourceMults: Object.freeze({
            [RESOURCE_TYPES.FOOD]: 0.95,
            [RESOURCE_TYPES.POWER]: 1.02,
            [RESOURCE_TYPES.FUEL]: 0.96,
            [RESOURCE_TYPES.INDUSTRIAL_MATERIALS]: 1.30,
            ...Object.fromEntries(AMMUNITION_RESOURCE_TYPES.map(id => [id, 1.05])),
            [RESOURCE_TYPES.MEDICINE]: 1.22,
            [RESOURCE_TYPES.CHIPS]: 0.95,
            [RESOURCE_TYPES.COMPUTE]: 0.96,
        }),
    }),
    MOUNTAINS: Object.freeze({
        key: 'MOUNTAINS',
        zhTag: '矿冶重工',
        enTag: 'Ore & Hydro',
        taxMult: 0.95,
        trainSpeedMult: 1.12,
        resourceMults: Object.freeze({
            [RESOURCE_TYPES.FOOD]: 0.72,
            [RESOURCE_TYPES.POWER]: 1.18,
            [RESOURCE_TYPES.FUEL]: 0.95,
            [RESOURCE_TYPES.INDUSTRIAL_MATERIALS]: 1.40,
            ...Object.fromEntries(AMMUNITION_RESOURCE_TYPES.map(id => [id, 1.28])),
            [RESOURCE_TYPES.MEDICINE]: 0.92,
            [RESOURCE_TYPES.CHIPS]: 1.06,
            [RESOURCE_TYPES.COMPUTE]: 1.04,
        }),
    }),
    DESERT: Object.freeze({
        key: 'DESERT',
        zhTag: '油气光伏',
        enTag: 'Oil & Solar',
        taxMult: 0.94,
        trainSpeedMult: 0.96,
        resourceMults: Object.freeze({
            [RESOURCE_TYPES.FOOD]: 0.68,
            [RESOURCE_TYPES.POWER]: 1.32,
            [RESOURCE_TYPES.FUEL]: 1.48,
            [RESOURCE_TYPES.INDUSTRIAL_MATERIALS]: 1.05,
            ...Object.fromEntries(AMMUNITION_RESOURCE_TYPES.map(id => [id, 1.02])),
            [RESOURCE_TYPES.MEDICINE]: 0.88,
            [RESOURCE_TYPES.CHIPS]: 1.04,
            [RESOURCE_TYPES.COMPUTE]: 1.12,
        }),
    }),
    SWAMP: Object.freeze({
        key: 'SWAMP',
        zhTag: '医药水网',
        enTag: 'Bio & Marsh',
        taxMult: 0.92,
        trainSpeedMult: 0.92,
        resourceMults: Object.freeze({
            [RESOURCE_TYPES.FOOD]: 1.14,
            [RESOURCE_TYPES.POWER]: 0.96,
            [RESOURCE_TYPES.FUEL]: 1.12,
            [RESOURCE_TYPES.INDUSTRIAL_MATERIALS]: 0.85,
            ...Object.fromEntries(AMMUNITION_RESOURCE_TYPES.map(id => [id, 0.90])),
            [RESOURCE_TYPES.MEDICINE]: 1.42,
            [RESOURCE_TYPES.CHIPS]: 0.90,
            [RESOURCE_TYPES.COMPUTE]: 0.92,
        }),
    }),
    URBAN: Object.freeze({
        key: 'URBAN',
        zhTag: '都会智算',
        enTag: 'Metro & Silicon',
        taxMult: 1.28,
        trainSpeedMult: 1.15,
        resourceMults: Object.freeze({
            [RESOURCE_TYPES.FOOD]: 0.85,
            [RESOURCE_TYPES.POWER]: 1.12,
            [RESOURCE_TYPES.FUEL]: 0.98,
            [RESOURCE_TYPES.INDUSTRIAL_MATERIALS]: 1.10,
            ...Object.fromEntries(AMMUNITION_RESOURCE_TYPES.map(id => [id, 1.15])),
            [RESOURCE_TYPES.MEDICINE]: 1.14,
            [RESOURCE_TYPES.CHIPS]: 1.38,
            [RESOURCE_TYPES.COMPUTE]: 1.35,
        }),
    }),
});

export const COAST_PRODUCTION_BONUS = Object.freeze({
    taxDelta: 0.14,
    resourceDeltas: Object.freeze({
        [RESOURCE_TYPES.FOOD]: 0.18,
        [RESOURCE_TYPES.FUEL]: 0.12,
    }),
});

const LINE_TO_RESOURCE = Object.freeze({
    [PRODUCTION_LINE_TYPES.FOOD_PROCESSING]: RESOURCE_TYPES.FOOD,
    [PRODUCTION_LINE_TYPES.POWER_GRID]: RESOURCE_TYPES.POWER,
    [PRODUCTION_LINE_TYPES.FUEL_REFINING]: RESOURCE_TYPES.FUEL,
    [PRODUCTION_LINE_TYPES.MATERIALS_PLANT]: RESOURCE_TYPES.INDUSTRIAL_MATERIALS,
    [PRODUCTION_LINE_TYPES.AMMUNITION_WORKSHOP]: RESOURCE_TYPES.BULLET_AMMUNITION,
    [PRODUCTION_LINE_TYPES.SHELL_WORKSHOP]: RESOURCE_TYPES.SHELL_AMMUNITION,
    [PRODUCTION_LINE_TYPES.MISSILE_WORKSHOP]: RESOURCE_TYPES.MISSILE_AMMUNITION,
    [PRODUCTION_LINE_TYPES.ARROW_WORKSHOP]: RESOURCE_TYPES.ARROW_AMMUNITION,
    [PRODUCTION_LINE_TYPES.JAVELIN_WORKSHOP]: RESOURCE_TYPES.JAVELIN_AMMUNITION,
    [PRODUCTION_LINE_TYPES.STONE_WORKSHOP]: RESOURCE_TYPES.STONE_AMMUNITION,
    [PRODUCTION_LINE_TYPES.PELLET_WORKSHOP]: RESOURCE_TYPES.PELLET_AMMUNITION,
    [PRODUCTION_LINE_TYPES.MEDICAL_SUPPLY]: RESOURCE_TYPES.MEDICINE,
    [PRODUCTION_LINE_TYPES.CHIP_FAB]: RESOURCE_TYPES.CHIPS,
    [PRODUCTION_LINE_TYPES.DATA_CENTER]: RESOURCE_TYPES.COMPUTE,
});

const RESOURCE_LABELS = Object.freeze({
    [RESOURCE_TYPES.FOOD]: { zh: '粮食', en: 'Food' },
    [RESOURCE_TYPES.POWER]: { zh: '电力', en: 'Power' },
    [RESOURCE_TYPES.FUEL]: { zh: '燃油', en: 'Fuel' },
    [RESOURCE_TYPES.INDUSTRIAL_MATERIALS]: { zh: '建材', en: 'Mat' },
    [RESOURCE_TYPES.BULLET_AMMUNITION]: { zh: '军需产线', en: 'Ordnance lines' },
    [RESOURCE_TYPES.MEDICINE]: { zh: '医药', en: 'Med' },
    [RESOURCE_TYPES.CHIPS]: { zh: '芯片', en: 'Chips' },
    [RESOURCE_TYPES.COMPUTE]: { zh: '算力', en: 'Comp' },
});

/**
 * 特定建筑落在匹配地形微地块时提供的额外专项协同增产（用于鼓励玩家按地形精准选址！）
 */
export const BUILDING_TERRAIN_SYNERGIES = Object.freeze({
    civilian_factory: Object.freeze({
        PLAINS: { bonus: 0.22, resource: RESOURCE_TYPES.FOOD, taxDelta: 0.08, zh: '沃土轻工 +22%粮食/+8%税', en: 'Plains +22% Food/+8% Tax' },
        FOREST: { bonus: 0.26, resource: RESOURCE_TYPES.INDUSTRIAL_MATERIALS, taxDelta: 0.05, zh: '林区加工 +26%建材', en: 'Forest +26% Mat' },
        SWAMP: { bonus: 0.24, resource: RESOURCE_TYPES.MEDICINE, taxDelta: 0.04, zh: '生化制药 +24%医药', en: 'Swamp +24% Med' },
        URBAN: { bonus: 0.20, resource: RESOURCE_TYPES.INDUSTRIAL_MATERIALS, taxDelta: 0.14, zh: '都会商工 +14%税收', en: 'Urban +14% Tax' },
    }),
    military_factory: Object.freeze({
        MOUNTAINS: { bonus: 0.30, resources: AMMUNITION_RESOURCE_TYPES, trainDelta: 0.10, zh: '山岭矿冶 +30%军工/+10%造兵', en: 'Mtns +30% Ammo/+10% Train' },
        URBAN: { bonus: 0.20, resources: AMMUNITION_RESOURCE_TYPES, trainDelta: 0.08, zh: '精密兵工 +20%弹药', en: 'Urban +20% Ammo' },
        FOREST: { bonus: 0.14, resource: RESOURCE_TYPES.INDUSTRIAL_MATERIALS, zh: '林区隐蔽工坊 +14%建材', en: 'Forest +14% Mat' },
    }),
    server_node: Object.freeze({
        URBAN: { bonus: 0.32, resource: RESOURCE_TYPES.COMPUTE, taxDelta: 0.08, zh: '智算枢纽 +32%算力芯片', en: 'Urban +32% Compute' },
        DESERT: { bonus: 0.22, resource: RESOURCE_TYPES.POWER, zh: '光伏绿电 +22%电力算力', en: 'Desert +22% Green Power' },
        MOUNTAINS: { bonus: 0.18, resource: RESOURCE_TYPES.COMPUTE, zh: '山洞冷源 +18%算力散热', en: 'Mtns +18% Cooling' },
    }),
    supply_depot: Object.freeze({
        DESERT: { bonus: 0.30, resource: RESOURCE_TYPES.FUEL, zh: '油田储运 +30%燃油', en: 'Desert +30% Fuel' },
        PLAINS: { bonus: 0.16, resource: RESOURCE_TYPES.FOOD, zh: '粮仓转运 +16%粮储', en: 'Plains +16% Food' },
        FOREST: { bonus: 0.14, resource: RESOURCE_TYPES.INDUSTRIAL_MATERIALS, zh: '林木建材站 +14%建材', en: 'Forest +14% Mat' },
    }),
    naval_base: Object.freeze({
        COAST: { bonus: 0.25, resource: RESOURCE_TYPES.FUEL, taxDelta: 0.12, zh: '深水良港 +12%海贸/+25%造舰', en: 'Port +12% Trade/+25% Fleet' },
    }),
    airbase: Object.freeze({
        PLAINS: { bonus: 0.18, resource: RESOURCE_TYPES.FUEL, zh: '平坦净空 +18%整备效率', en: 'Plains +18% Air Ops' },
        DESERT: { bonus: 0.18, resource: RESOURCE_TYPES.FUEL, zh: '晴空基地 +18%起降效率', en: 'Desert +18% Clear Sky' },
    }),
    fortification: Object.freeze({
        MOUNTAINS: { bonus: 0.30, zh: '险峰要塞 +30%筑垒收益', en: 'Mtns +30% Fort' },
        FOREST: { bonus: 0.20, zh: '林区暗堡 +20%隐蔽防卫', en: 'Forest +20% Conceal' },
        SWAMP: { bonus: 0.16, zh: '湿地阻滞 +16%防御收益', en: 'Swamp +16% Bog' },
    }),
    missile_silo: Object.freeze({
        MOUNTAINS: { bonus: 0.24, zh: '山体加固井 +24%抗毁掩蔽', en: 'Mtns +24% Hardened' },
        DESERT: { bonus: 0.16, zh: '戈壁发射场 +16%隐蔽机动', en: 'Desert +16% Range' },
    }),
});

export function normalizeTerrainKey(rawTerrain) {
    const k = String(rawTerrain || 'PLAINS').trim().toUpperCase();
    if (k === 'MOUNTAIN' || k === 'MOUNTAINS') return 'MOUNTAINS';
    return TERRAIN_PRODUCTION_PROFILES[k] ? k : 'PLAINS';
}

export function getTileTerrainProductionProfile(tile = {}) {
    const key = normalizeTerrainKey(tile?.terrain);
    const base = TERRAIN_PRODUCTION_PROFILES[key] || TERRAIN_PRODUCTION_PROFILES.PLAINS;
    const isCoast = Boolean(tile?.isCoast);
    const resourceMults = { ...base.resourceMults };
    let taxMult = base.taxMult;
    if (isCoast) {
        taxMult = Number((taxMult + COAST_PRODUCTION_BONUS.taxDelta).toFixed(3));
        Object.entries(COAST_PRODUCTION_BONUS.resourceDeltas).forEach(([res, delta]) => {
            resourceMults[res] = Number(((resourceMults[res] ?? 1) + delta).toFixed(3));
        });
    }
    return {
        terrainKey: key,
        isCoast,
        zhTag: base.zhTag,
        enTag: base.enTag,
        taxMult,
        trainSpeedMult: base.trainSpeedMult,
        resourceMults,
    };
}

export function resolveBuildingTileSynergy(tile = null, kind = '') {
    if (!tile || !kind) return null;
    const table = BUILDING_TERRAIN_SYNERGIES[kind];
    if (!table) return null;
    if (kind === 'naval_base' && tile.isCoast && table.COAST) {
        return table.COAST;
    }
    const key = normalizeTerrainKey(tile.terrain);
    return table[key] || null;
}

/**
 * 综合一个行政省下属微地块的地形分布 + 微地块定向建筑协同，解析该省真实生产倍率。
 * 兼容无微地块地图（直接回退到 territory.terrain / territory.isCoast）。
 */
export function resolveTerritoryTerrainProductionProfile(state = null, territory = {}) {
    const tid = territory?.id;
    const reg = tid ? state?.campaignMap?.regionsById?.[tid] : null;
    const tilesById = state?.campaignMap?.tilesById || null;
    const ownerByTileId = state?.tacticalTiles?.ownerByTileId || null;
    const buildingsByTileId = state?.tacticalTiles?.buildingsByTileId || null;
    const depotByTileId = state?.tacticalTiles?.depotByTileId || null;

    const tileIds = (reg && Array.isArray(reg.tileIds) && tilesById)
        ? reg.tileIds.filter((id) => {
            if (!tilesById[id]) return false;
            if (territory.owner && ownerByTileId && ownerByTileId[id] && ownerByTileId[id] !== territory.owner) {
                return false;
            }
            return true;
        })
        : [];

    if (tileIds.length === 0) {
        const single = getTileTerrainProductionProfile({
            terrain: territory?.terrain,
            isCoast: Boolean(territory?.isCoast),
        });
        return {
            ...single,
            dominantTerrain: single.terrainKey,
            tileCount: 0,
            synergyCount: 0,
            lineMults: mapResourceMultsToLines(single.resourceMults),
        };
    }

    const resAcc = {};
    RESOURCE_TYPE_VALUES.forEach((r) => { resAcc[r] = 0; });
    let taxAcc = 0;
    let trainAcc = 0;
    let totalWeight = 0;
    let hasCoast = Boolean(territory?.isCoast);
    const terrainCounts = {};
    let synergyCount = 0;
    const extraResBonus = {};
    let extraTaxBonus = 0;
    let extraTrainBonus = 0;

    for (let i = 0; i < tileIds.length; i += 1) {
        const tile = tilesById[tileIds[i]];
        const tKey = normalizeTerrainKey(tile.terrain);
        terrainCounts[tKey] = (terrainCounts[tKey] || 0) + 1;
        if (tile.isCoast) hasCoast = true;
        const prof = TERRAIN_PRODUCTION_PROFILES[tKey] || TERRAIN_PRODUCTION_PROFILES.PLAINS;
        const w = tile.isHub ? 1.5 : 1.0;
        totalWeight += w;
        taxAcc += prof.taxMult * w;
        trainAcc += prof.trainSpeedMult * w;
        Object.entries(prof.resourceMults).forEach(([r, m]) => {
            resAcc[r] += m * w;
        });

        // 建筑落在高协同地形微地块时给予额外定向增产！
        const list = buildingsByTileId?.[tile.id];
        if (Array.isArray(list)) {
            for (let bIdx = 0; bIdx < list.length; bIdx += 1) {
                const b = list[bIdx];
                if (!b?.kind) continue;
                const syn = resolveBuildingTileSynergy(tile, b.kind);
                if (!syn) continue;
                const lvScale = 1 + Math.min(2, Math.max(0, (Number(b.level) || 1) - 1)) * 0.35;
                synergyCount += 1;
                for (const resource of syn.resources ?? (syn.resource ? [syn.resource] : [])) {
                    if (syn.bonus) extraResBonus[resource] = Math.min(0.45, (extraResBonus[resource] || 0) + syn.bonus * 0.48 * lvScale);
                }
                if (syn.taxDelta) {
                    extraTaxBonus = Math.min(0.28, extraTaxBonus + syn.taxDelta * 0.6 * lvScale);
                }
                if (syn.trainDelta) {
                    extraTrainBonus = Math.min(0.30, extraTrainBonus + syn.trainDelta * lvScale);
                }
            }
        }
        const depotLv = Number(depotByTileId?.[tile.id]) || 0;
        if (depotLv > 0) {
            const syn = resolveBuildingTileSynergy(tile, 'supply_depot');
            if (syn?.resource && syn.bonus) {
                synergyCount += 1;
                extraResBonus[syn.resource] = Math.min(0.45, (extraResBonus[syn.resource] || 0) + syn.bonus * 0.45);
            }
        }
    }

    const invW = totalWeight > 0 ? 1 / totalWeight : 1;
    const resourceMults = {};
    Object.keys(resAcc).forEach((r) => {
        const coastAdd = hasCoast ? (COAST_PRODUCTION_BONUS.resourceDeltas[r] || 0) * 0.75 : 0;
        resourceMults[r] = Number(Math.max(0.55, Math.min(2.0, resAcc[r] * invW + coastAdd + (extraResBonus[r] || 0))).toFixed(3));
    });
    const coastTaxAdd = hasCoast ? COAST_PRODUCTION_BONUS.taxDelta * 0.75 : 0;
    const taxMult = Number(Math.max(0.75, Math.min(1.85, taxAcc * invW + coastTaxAdd + extraTaxBonus)).toFixed(3));
    const trainSpeedMult = Number(Math.max(0.80, Math.min(1.65, trainAcc * invW + extraTrainBonus)).toFixed(3));

    const dominantTerrain = Object.entries(terrainCounts)
        .sort((a, b) => b[1] - a[1] || a[0].localeCompare(b[0]))[0]?.[0]
        || normalizeTerrainKey(territory?.terrain);
    const domProf = TERRAIN_PRODUCTION_PROFILES[dominantTerrain] || TERRAIN_PRODUCTION_PROFILES.PLAINS;

    return {
        terrainKey: dominantTerrain,
        dominantTerrain,
        isCoast: hasCoast,
        zhTag: domProf.zhTag,
        enTag: domProf.enTag,
        taxMult,
        trainSpeedMult,
        resourceMults,
        lineMults: mapResourceMultsToLines(resourceMults),
        tileCount: tileIds.length,
        synergyCount,
    };
}

function mapResourceMultsToLines(resourceMults = {}) {
    const out = {};
    Object.entries(LINE_TO_RESOURCE).forEach(([lineType, res]) => {
        out[lineType] = resourceMults[res] ?? 1.0;
    });
    return out;
}

export function getLineTerrainProductionMultiplier(profile, lineType) {
    if (!profile) return 1.0;
    if (profile.lineMults && Number.isFinite(profile.lineMults[lineType])) {
        return profile.lineMults[lineType];
    }
    const res = LINE_TO_RESOURCE[lineType];
    return res && Number.isFinite(profile.resourceMults?.[res]) ? profile.resourceMults[res] : 1.0;
}

/**
 * 提取用于在 Tooltip / 面板显示的精简地形加成标签列表（按影响幅度排序）。
 */
export function formatTerrainBonusBadges(profile, lang = 'zh', maxCount = 4) {
    if (!profile) return [];
    const isEn = lang === 'en';
    const items = [];
    const taxDelta = Math.round(((Number(profile.taxMult) || 1) - 1) * 100);
    if (Math.abs(taxDelta) >= 6) {
        items.push({
            key: 'tax',
            delta: taxDelta,
            label: isEn
                ? `Tax ${taxDelta > 0 ? '+' : ''}${taxDelta}%`
                : `税收 ${taxDelta > 0 ? '+' : ''}${taxDelta}%`,
            tone: taxDelta > 0 ? 'success' : 'warning',
        });
    }
    const trainDelta = Math.round(((Number(profile.trainSpeedMult) || 1) - 1) * 100);
    if (Math.abs(trainDelta) >= 8) {
        items.push({
            key: 'train',
            delta: trainDelta,
            label: isEn
                ? `Train ${trainDelta > 0 ? '+' : ''}${trainDelta}%`
                : `募兵 ${trainDelta > 0 ? '+' : ''}${trainDelta}%`,
            tone: trainDelta > 0 ? 'info' : 'warning',
        });
    }
    Object.entries(profile.resourceMults || {}).forEach(([res, mult]) => {
        const delta = Math.round(((Number(mult) || 1) - 1) * 100);
        if (Math.abs(delta) < 10) return;
        const lbl = RESOURCE_LABELS[res];
        if (!lbl) return;
        items.push({
            key: res,
            delta,
            label: `${isEn ? lbl.en : lbl.zh} ${delta > 0 ? '+' : ''}${delta}%`,
            tone: delta > 0 ? 'success' : 'warning',
        });
    });
    items.sort((a, b) => (b.delta > 0 ? 1 : 0) - (a.delta > 0 ? 1 : 0) || Math.abs(b.delta) - Math.abs(a.delta));
    return items.slice(0, maxCount);
}
