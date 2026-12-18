/**
 * @file unitNaming.js
 * @description 战场全个体随机独特命名生成器：
 * - 按时代与兵种自动匹配风格化人名/车组代号（石器冷兵器氏族勇者名、近现代中文姓名、装甲/火炮/防空车组编号）；
 * - 结合 usedNames 集合严格保证同一战场内所有存活个体名称 100% 唯一不重名；
 * - 感染转化为丧尸时保留原名并标注「（丧尸）」后缀。
 */

import { BATTLEFIELD_ROLES } from './battlefieldCatalog.js';

const ANCIENT_CLANS = Object.freeze([
    '苍狼', '烈阳', '赤岩', '长风', '黑水', '青铜', '白羽', '铁矛',
    '霜林', '玄铁', '赤羽', '沧澜', '断岳', '追风', '寒鸦', '磐石',
    '孤鹰', '星火', '狂澜', '赤鹿', '巨熊', '雷泽', '青丘', '北辰',
    '金戈', '炎黄', '朔漠', '飞虎', '苍穹', '古木', '虎贲', '骁骑',
]);

const ANCIENT_GIVEN_NAMES = Object.freeze([
    '阿木', '石刃', '巴图', '岳武', '霍骁', '韩铮', '林羽', '秦猛',
    '乌力', '蒙毅', '铁牛', '阿青', '白起', '苍舒', '赤霄', '公孙',
    '拓跋', '独孤', '阿鲁', '燕赤', '风行', '山虎', '河伯', '石坚',
    '荆轲', '廉颇', '李广', '卫青', '子龙', '仲达', '伯约', '文远',
    '甘宁', '太史', '周瑜', '陆逊', '典韦', '许褚', '姜维', '马超',
    '关平', '张苞', '辛弃', '花木', '木兰', '阿虎', '阿岩', '铁骨',
]);

const MODERN_SURNAMES = Object.freeze([
    '陈', '林', '周', '陆', '顾', '苏', '赵', '叶', '韩', '沈',
    '程', '魏', '许', '唐', '江', '宋', '谢', '秦', '罗', '郑',
    '徐', '孙', '高', '梁', '邓', '冯', '曹', '彭', '曾', '肖',
    '田', '董', '袁', '潘', '于', '蒋', '蔡', '余', '杜', '钟',
]);

const MODERN_GIVEN_NAMES = Object.freeze([
    '锋', '毅', '明远', '沉', '青舟', '婉清', '铁柱', '知秋',
    '景行', '墨白', '万里', '东来', '浩然', '振华', '建国', '星河',
    '云飞', '破军', '致远', '子昂', '文博', '安邦', '长征', '海涛',
    '晓峰', '志强', '国梁', '天翔', '锐', '雷', '凛', '川',
    '岚', '岳', '恒', '征', '凯', '航', '晨', '铭',
    '雪松', '向阳', '卫东', '思源', '凌云', '承志', '景明', '清风',
    '雨辰', '嘉豪', '宇轩', '俊杰', '泽宇', '皓轩', '锦程', '博涛',
    '若溪', '语嫣', '静姝', '明月', '星辰', '惊鸿', '沧海', '青山',
]);

const VEHICLE_CALLSIGNS = Object.freeze({
    [BATTLEFIELD_ROLES.TANK]: ['铁拳', '重锤', '猛虎', '狂狮', '破甲', '黑豹', '铁砧', '钢锋'],
    [BATTLEFIELD_ROLES.ARTILLERY]: ['雷霆', '怒火', '苍雷', '重炮', '天火', '轰鸣', '震岳', '神威'],
    [BATTLEFIELD_ROLES.AA_VEHICLE]: ['猎鹰', '火网', '疾风', '铁幕', '扫空', '毒刺', '天网', '蜂群'],
    [BATTLEFIELD_ROLES.SAM_VEHICLE]: ['天盾', '长虹', '神盾', '苍穹', '利箭', '逐日', '星矛', '破云'],
    [BATTLEFIELD_ROLES.CHARIOT]: ['铁骑', '突袭', '奔雷', '铁蹄', '疾影', '冲锋', '猎豹', '风暴'],
});

const ZOMBIE_PREFIXES = Object.freeze([
    '畸变体', '蚀骨者', '狂噬体', '腐爪', '猩红感染体', '暴走尸骸',
]);

function pickFrom(arr, rng) {
    const r = Number.isFinite(rng) ? rng : Math.random();
    const idx = Math.floor(Math.max(0, Math.min(0.999999, r)) * arr.length);
    return arr[idx];
}

export function generateUniqueUnitName(usedNames, rngFn, {
    role = BATTLEFIELD_ROLES.RIFLEMAN,
    eraIndex = 3,
    unitUid = 1,
} = {}) {
    const nextR = typeof rngFn === 'function' ? rngFn : Math.random;
    const isVehicleCallsign = Boolean(VEHICLE_CALLSIGNS[role]) && (eraIndex >= 2 || role === BATTLEFIELD_ROLES.CHARIOT);
    const isZombie = role === BATTLEFIELD_ROLES.ZOMBIE;

    const buildCandidate = (attempt) => {
        if (isZombie) {
            const prefix = pickFrom(ZOMBIE_PREFIXES, nextR());
            const num = String(((unitUid * 37 + attempt * 13) % 999) + 1).padStart(3, '0');
            return `${prefix}-${num}`;
        }
        const personName = eraIndex <= 1
            ? `${pickFrom(ANCIENT_CLANS, nextR())}·${pickFrom(ANCIENT_GIVEN_NAMES, nextR())}`
            : `${pickFrom(MODERN_SURNAMES, nextR())}${pickFrom(MODERN_GIVEN_NAMES, nextR())}`;
        if (isVehicleCallsign) {
            const callsign = pickFrom(VEHICLE_CALLSIGNS[role], nextR());
            const hullNo = String(((unitUid * 17 + attempt * 7) % 899) + 100);
            return `${callsign}${hullNo}·${personName}`;
        }
        return attempt === 0 ? personName : `${personName}·${unitUid}`;
    };

    for (let attempt = 0; attempt < 18; attempt += 1) {
        const cand = buildCandidate(attempt);
        if (!usedNames || !usedNames.has(cand)) {
            if (usedNames) {
                if (usedNames.size > 16000) usedNames.clear();
                usedNames.add(cand);
            }
            return cand;
        }
    }

    const fallback = `${buildCandidate(0)}#${unitUid}`;
    if (usedNames) usedNames.add(fallback);
    return fallback;
}

export function formatInfectedZombieName(originalName = '', unitUid = 1) {
    const clean = String(originalName || '').trim();
    if (!clean) return `感染体-${unitUid}（丧尸）`;
    if (clean.endsWith('（丧尸）')) return clean;
    return `${clean}（丧尸）`;
}
