/**
 * @file campaignMapNamer.js
 * @description 为程序生成的战区分配富有军事地理感的战役地区与枢纽名称。
 */

const ZH_PREFIX = [
    '平', '辽', '徐', '淮', '晋', '冀', '豫', '鲁', '津', '沈',
    '锦', '宣', '云', '宛', '洛', '襄', '江', '皖', '青', '沧',
    '绥', '雁', '石', '太', '衡', '岳', '东', '西', '南', '北',
    '镇', '铁', '岚', '朔', '龙', '虎', '凤', '松', '柏', '赤',
];

const ZH_SUFFIX_PLAIN = ['州', '野', '川', '泽', '阳', '阴', '原', '甸', '田', '堡', '镇', '店', '庄', '屯'];
const ZH_SUFFIX_HUB = ['市', '津', '京', '都', '枢', '城', '埠'];
const ZH_SUFFIX_MOUNTAIN = ['关', '岭', '隘', '山口', '寨', '谷', '峪', '峰'];
const ZH_SUFFIX_COAST = ['港', '湾', '沽', '浦', '岛', '口', '澳'];

const EN_PREFIX = [
    'Alder', 'Vanguard', 'Kestrel', 'Oakhaven', 'Iron', 'Sable', 'Silver', 'High',
    'Red', 'East', 'North', 'Frost', 'Sun', 'Ash', 'Stone', 'Dawn', 'Crest', 'River',
    'Deep', 'Salt', 'Gale', 'Pine', 'Crown', 'Amber', 'Flint', 'Wolf', 'Star', 'Verdant',
];
const EN_SUFFIX = ['burg', 'ford', 'pass', 'haven', 'stead', 'field', 'port', 'watch', 'reach', 'mark', 'garde', 'crest'];

export function createCampaignNameAssigner(rng) {
    const usedZh = new Set();
    const usedEn = new Set();

    return (index, { isCoast = false, terrain = 'PLAINS', hubTier = 1 } = {}) => {
        const suffixPool = hubTier >= 3
            ? ZH_SUFFIX_HUB
            : terrain === 'MOUNTAINS'
                ? ZH_SUFFIX_MOUNTAIN
                : isCoast
                    ? ZH_SUFFIX_COAST
                    : ZH_SUFFIX_PLAIN;

        let zhName = '';
        for (let attempt = 0; attempt < 24; attempt += 1) {
            const pre = ZH_PREFIX[Math.floor(rng() * ZH_PREFIX.length)];
            const suf = suffixPool[Math.floor(rng() * suffixPool.length)];
            const candidate = `${pre}${suf}`;
            if (!usedZh.has(candidate)) {
                zhName = candidate;
                usedZh.add(candidate);
                break;
            }
        }
        if (!zhName) {
            zhName = `${ZH_PREFIX[index % ZH_PREFIX.length]}${suffixPool[index % suffixPool.length]}${index + 1}`;
            usedZh.add(zhName);
        }

        let enName = '';
        for (let attempt = 0; attempt < 24; attempt += 1) {
            const pre = EN_PREFIX[Math.floor(rng() * EN_PREFIX.length)];
            const suf = EN_SUFFIX[Math.floor(rng() * EN_SUFFIX.length)];
            const candidate = `${pre}${suf}`;
            if (!usedEn.has(candidate)) {
                enName = candidate;
                usedEn.add(candidate);
                break;
            }
        }
        if (!enName) {
            enName = `Sector-${index + 1}`;
        }

        const sectorCode = `${terrain === 'MOUNTAINS' ? 'M' : isCoast ? 'C' : 'S'}-${String(index + 1).padStart(2, '0')}`;
        return {
            name: zhName,
            enName,
            sectorCode,
        };
    };
}
