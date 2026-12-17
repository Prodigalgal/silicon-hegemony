import { WORLD_SITE_KINDS } from '../sovereignty/worldSiteCatalog.js';
import { resolveEraIndex } from './eraIndex.js';

/**
 * 建筑随时代本地化称谓覆盖（未列出的则沿用 worldSiteCatalog 默认称谓）。
 */
const ERA_SITE_LABEL_OVERRIDES = Object.freeze({
    [WORLD_SITE_KINDS.CITY]: [
        { zh: '篝火聚落', en: 'Campfire Village' },
        { zh: '石砌城邦', en: 'Stone Keep' },
        { zh: '工业城镇', en: 'Industrial City' },
        { zh: '现代都会', en: 'Modern City' },
        { zh: '硅基光城', en: 'Silicon Spire' },
    ],
    [WORLD_SITE_KINDS.RESIDENTIAL_BLOCK]: [
        { zh: '草棚聚落', en: 'Thatched Huts' },
        { zh: '石木民居', en: 'Stone Cottages' },
        { zh: '红砖宿舍', en: 'Brick Tenement' },
        { zh: '现代居民楼', en: 'Residential Block' },
        { zh: '生态方舟社区', en: 'Arcology Block' },
    ],
    [WORLD_SITE_KINDS.FARMSTEAD]: [
        { zh: '原始农棚', en: 'Forager Plot' },
        { zh: '铁犁庄园', en: 'Iron Manor' },
        { zh: '机械农场', en: 'Steam Farmstead' },
        { zh: '集体农庄', en: 'Collective Farm' },
        { zh: '垂直水培塔', en: 'Hydroponic Tower' },
    ],
    [WORLD_SITE_KINDS.FARMLAND]: [
        { zh: '刀耕火田', en: 'Slash-Burn Plot' },
        { zh: '精耕梯田', en: 'Irrigated Field' },
        { zh: '机耕农田', en: 'Mechanized Field' },
        { zh: '高产农田', en: 'High-Yield Farm' },
        { zh: '合成生态田', en: 'Bio-Synth Field' },
    ],
    [WORLD_SITE_KINDS.GRANARY]: [
        { zh: '贮粮地窖', en: 'Grain Pit' },
        { zh: '石砌粮仓', en: 'Stone Granary' },
        { zh: '筒仓粮库', en: 'Rail Granary' },
        { zh: '储备粮仓', en: 'Granary' },
        { zh: '智能营养库', en: 'Bio-Food Vault' },
    ],
    [WORLD_SITE_KINDS.MATERIAL_WAREHOUSE]: [
        { zh: '木石堆场', en: 'Timber Yard' },
        { zh: '工匠石料坊', en: 'Mason Depot' },
        { zh: '钢铁建材库', en: 'Steel Yard' },
        { zh: '建材仓库', en: 'Material Warehouse' },
        { zh: '纳米材储站', en: 'Nano-Mat Hub' },
    ],
    [WORLD_SITE_KINDS.FORTIFICATION]: [
        { zh: '木栅哨塔', en: 'Timber Palisade' },
        { zh: '石砌箭堡', en: 'Stone Bastion' },
        { zh: '堑壕机枪堡', en: 'Trench Pillbox' },
        { zh: '永备工事', en: 'Fortification' },
        { zh: '护盾棱堡', en: 'Aegis Bastion' },
    ],
    [WORLD_SITE_KINDS.CITY_WALL]: [
        { zh: '夯土城墙', en: 'Earthen Wall' },
        { zh: '石砌城墙', en: 'Stone City Wall' },
        { zh: '砖石城墙', en: 'Masonry Wall' },
        { zh: '防爆城墙', en: 'Blast Wall' },
        { zh: '能量城墙', en: 'Aegis Wall' },
    ],
    [WORLD_SITE_KINDS.SANDBAG_WALL]: [
        { zh: '土袋沙包', en: 'Earth Sandbags' },
        { zh: '麻袋沙包', en: 'Burlap Sandbags' },
        { zh: '野战沙包墙', en: 'Sandbag Wall' },
        { zh: '加固沙包墙', en: 'Fortified Sandbags' },
        { zh: '复合沙包垒', en: 'Composite Sandbags' },
    ],
    [WORLD_SITE_KINDS.SANDBAG_EMPLACEMENT]: [
        { zh: '土工掩体', en: 'Earth Dugout' },
        { zh: '胸墙掩体', en: 'Parapet Cover' },
        { zh: '野战战壕', en: 'Field Trench' },
        { zh: '加固战壕', en: 'Reinforced Trench' },
        { zh: '智能掩体', en: 'Smart Emplacement' },
    ],
    [WORLD_SITE_KINDS.LANDMINE]: [
        { zh: '原始地雷', en: 'Crude Landmine' },
        { zh: '铁壳地雷', en: 'Iron Landmine' },
        { zh: '触发地雷', en: 'Trigger Landmine' },
        { zh: '反装甲地雷', en: 'AT/AP Landmine' },
        { zh: '智能感应地雷', en: 'Smart Landmine' },
    ],
    [WORLD_SITE_KINDS.BARRACKS]: [
        { zh: '勇士营地', en: 'Warrior Camp' },
        { zh: '演武校场', en: 'Iron Barracks' },
        { zh: '征兵军营', en: 'Infantry Barracks' },
        { zh: '合成征兵营', en: 'Barracks' },
        { zh: '外骨骼整备营', en: 'Exo Barracks' },
    ],
    [WORLD_SITE_KINDS.NAVAL_BASE]: [
        { zh: '独木舟渡口', en: 'Canoe Landing' },
        { zh: '木帆码头', en: 'Wooden Dock' },
        { zh: '蒸汽船坞', en: 'Steam Shipyard' },
        { zh: '军港码头', en: 'Naval Base' },
        { zh: '无人舰港', en: 'Autonomous Port' },
    ],
    [WORLD_SITE_KINDS.MOTOR_POOL]: [
        { zh: '车马驿站', en: 'Cart Yard' },
        { zh: '马车驿场', en: 'Carriage Depot' },
        { zh: '蒸汽车库', en: 'Steam Motor Pool' },
        { zh: '货运停车场', en: 'Freight Parking Lot' },
        { zh: '无人智能车库', en: 'Auto-Fleet Bay' },
    ],
    [WORLD_SITE_KINDS.CIVILIAN_FACTORY]: [
        { zh: '部落手工作坊', en: 'Tribal Workshop' },
        { zh: '铁匠工坊', en: 'Iron Smithy' },
        { zh: '蒸汽民用工厂', en: 'Steam Mill' },
        { zh: '现代工业厂房', en: 'Civilian Factory' },
        { zh: '智能无人工厂', en: 'Auto-Fab Plant' },
    ],
    [WORLD_SITE_KINDS.MILITARY_FACTORY]: [
        { zh: '石矛作坊', en: 'Weapon Hut' },
        { zh: '锻甲兵坊', en: 'Armory Forge' },
        { zh: '蒸汽兵工厂', en: 'Steam Arsenal' },
        { zh: '重装军工厂', en: 'Military Factory' },
        { zh: '磁轨无人军工', en: 'Silicon Foundry' },
    ],
    [WORLD_SITE_KINDS.AMMO_DEPOT]: [
        { zh: '箭矢储棚', en: 'Arrow Cache' },
        { zh: '武库箭房', en: 'Iron Armory' },
        { zh: '黑火药弹药库', en: 'Munitions Depot' },
        { zh: '战备弹药军械库', en: 'Ammo Depot' },
        { zh: '高能弹药储阵', en: 'Plasma Munitions Hub' },
    ],
    [WORLD_SITE_KINDS.SUPPLY_DEPOT]: [
        { zh: '部落驿站', en: 'Tribal Outpost' },
        { zh: '驿马转运站', en: 'Caravan Post' },
        { zh: '铁路货运站', en: 'Rail Freight Depot' },
        { zh: '立体后勤补给站', en: 'Supply Depot' },
        { zh: '全自动物流枢纽', en: 'Autonomous Logistics Hub' },
    ],
    [WORLD_SITE_KINDS.FUEL_DEPOT]: [
        { zh: '薪柴堆站', en: 'Firewood Stack' },
        { zh: '炭火储场', en: 'Charcoal Yard' },
        { zh: '燃煤焦炭库', en: 'Coal Bunker' },
        { zh: '战备油料库', en: 'Fuel Depot' },
        { zh: '聚变能源电池阵', en: 'Fusion Cell Bank' },
    ],
    [WORLD_SITE_KINDS.AIRBASE]: [
        { zh: '高台瞭望坪', en: 'Signal Mesa' },
        { zh: '鹰隼驯养场', en: 'Falconry Keep' },
        { zh: '飞艇起降场', en: 'Airship Field' },
        { zh: '现代空军基地', en: 'Airbase' },
        { zh: '无人蜂群航空港', en: 'Silicon UCAV Airbase' },
    ],
    [WORLD_SITE_KINDS.AIR_DEFENSE_SITE]: [
        { zh: '木架望楼', en: 'Watchtower' },
        { zh: '弩炮防卫塔', en: 'Ballista Tower' },
        { zh: '高射炮防空阵地', en: 'Flak Battery' },
        { zh: '防空导弹雷达阵地', en: 'SAM Missile Battery' },
        { zh: '天盾防空导弹塔', en: 'Aegis SAM Spire' },
    ],
    [WORLD_SITE_KINDS.AA_MG_TURRET]: [
        { zh: '瞭望箭塔', en: 'Arrow Tower' },
        { zh: '连弩防空塔', en: 'Repeater Tower' },
        { zh: '高射机枪阵地', en: 'AA Flak Gun Pit' },
        { zh: '防空机枪阵地', en: 'AA MG Turret' },
        { zh: '脉冲近防机炮塔', en: 'Pulse CIWS Turret' },
    ],
    [WORLD_SITE_KINDS.SERVER_NODE]: [
        { zh: '祭司刻石坛', en: 'Rune Stone' },
        { zh: '典籍藏书阁', en: 'Archive Hall' },
        { zh: '电报调度所', en: 'Telegraph Hub' },
        { zh: '指挥数据中心', en: 'Data Center' },
        { zh: '硅基算力光塔', en: 'Silicon Compute Node' },
    ],
    [WORLD_SITE_KINDS.PROPAGANDA_TOWER]: [
        { zh: '图腾柱广场', en: 'Totem Plaza' },
        { zh: '钟楼宣令台', en: 'Belfry Herald' },
        { zh: '广播宣传塔', en: 'Radio Tower' },
        { zh: '信息战广播塔', en: 'Broadcast Tower' },
        { zh: '全息认知信号塔', en: 'Cognitive Spire' },
    ],
    [WORLD_SITE_KINDS.MISSILE_SILO]: [
        { zh: '巨石投掷台', en: 'Siege Platform' },
        { zh: '重型攻城炮垒', en: 'Bombard Redoubt' },
        { zh: '列车重炮阵地', en: 'Railgun Battery' },
        { zh: '战略导弹发射井', en: 'Missile Silo' },
        { zh: '战略导弹发射井', en: 'Strategic Missile Silo' },
    ],
});

export function getEraSiteLabel(kind, eraIndex, lang = 'zh', fallbackLabel = null) {
    const idx = resolveEraIndex(eraIndex, 3);
    const list = ERA_SITE_LABEL_OVERRIDES[kind];
    if (list && list[idx]) {
        return lang === 'en' ? list[idx].en : list[idx].zh;
    }
    if (fallbackLabel) {
        if (typeof fallbackLabel === 'string') return fallbackLabel;
        return lang === 'en' ? (fallbackLabel.en || kind) : (fallbackLabel.zh || kind);
    }
    return kind;
}

/**
 * 为建筑生成随所属势力当前时代动态演进的展示名称：
 * - 城池保留地名本体（如「凤都」），非城池设施自动把旧时代后缀（如「松市·原始农棚」）演进为新时代名称（如「松市·垂直水培塔」）。
 */
export function formatEraSiteDisplayName(site, eraIndex, lang = 'zh', fallbackLabel = null) {
    if (!site) return '';
    const isEn = lang === 'en';
    const eraLbl = getEraSiteLabel(site.kind, eraIndex, lang, fallbackLabel);
    if (site.kind === WORLD_SITE_KINDS.CITY) {
        const rawCity = isEn
            ? (site.enName || site.name || eraLbl)
            : (site.name || eraLbl);
        if (!isEn && rawCity.endsWith('·主城')) {
            const prefix = rawCity.slice(0, -3);
            return `${prefix}·${eraLbl}`;
        }
        if (isEn && rawCity.endsWith(' Main City')) {
            const prefix = rawCity.slice(0, -10);
            return `${prefix} ${eraLbl}`;
        }
        return rawCity;
    }
    const raw = isEn ? (site.enName || site.name || '') : (site.name || '');
    if (!isEn) {
        const dotIdx = raw.indexOf('·');
        if (dotIdx > 0) {
            const regionPrefix = raw.slice(0, dotIdx);
            return `${regionPrefix}·${eraLbl}`;
        }
        return eraLbl;
    }
    const knownLabels = (ERA_SITE_LABEL_OVERRIDES[site.kind] || []).map((e) => e.en);
    if (fallbackLabel?.en) knownLabels.push(fallbackLabel.en);
    for (let i = 0; i < knownLabels.length; i += 1) {
        const suffix = knownLabels[i];
        if (suffix && raw.endsWith(` ${suffix}`)) {
            return `${raw.slice(0, raw.length - suffix.length)}${eraLbl}`;
        }
    }
    return eraLbl;
}
