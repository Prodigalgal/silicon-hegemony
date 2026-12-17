/**
 * @file earthLocaleNames.js
 * @description 预采样地球图集常用国家与重点行政区中文化映射及短名规范化，
 *              消除界面上 `Qinghai, China`、`Anhui, China` 等原始带国名复合 ID 暴露。
 */

const COUNTRY_ZH_MAP = Object.freeze({
    China: '中国',
    'United States of America': '美国',
    'United States': '美国',
    Russia: '俄罗斯',
    'Russian Federation': '俄罗斯',
    Japan: '日本',
    Germany: '德国',
    France: '法国',
    'United Kingdom': '英国',
    India: '印度',
    Brazil: '巴西',
    Canada: '加拿大',
    Australia: '澳大利亚',
    Italy: '意大利',
    Spain: '西班牙',
    Poland: '波兰',
    Ukraine: '乌克兰',
    Turkey: '土耳其',
    'South Korea': '韩国',
    'North Korea': '朝鲜',
    Iran: '伊朗',
    'Saudi Arabia': '沙特阿拉伯',
    Egypt: '埃及',
    'South Africa': '南非',
    Mexico: '墨西哥',
    Argentina: '阿根廷',
    Indonesia: '印度尼西亚',
    Vietnam: '越南',
    Thailand: '泰国',
    Pakistan: '巴基斯坦',
    Nigeria: '尼日利亚',
    Sweden: '瑞典',
    Norway: '挪威',
    Finland: '芬兰',
    Israel: '以色列',
    Kazakhstan: '哈萨克斯坦',
    Mongolia: '蒙古',
    Myanmar: '缅甸',
    Philippines: '菲律宾',
    Malaysia: '马来西亚',
    Singapore: '新加坡',
    'New Zealand': '新西兰',
    Netherlands: '荷兰',
    Belgium: '比利时',
    Switzerland: '瑞士',
    Austria: '奥地利',
    Czechia: '捷克',
    'Czech Republic': '捷克',
    Hungary: '匈牙利',
    Romania: '罗马尼亚',
    Greece: '希腊',
    Portugal: '葡萄牙',
    Ireland: '爱尔兰',
    Denmark: '丹麦',
    Colombia: '哥伦比亚',
    Peru: '秘鲁',
    Chile: '智利',
    Venezuela: '委内瑞拉',
    Ethiopia: '埃塞俄比亚',
    Kenya: '肯尼亚',
    Algeria: '阿尔及利亚',
    Morocco: '摩洛哥',
    Iraq: '伊拉克',
    Syria: '叙利亚',
    Afghanistan: '阿富汗',
    Bangladesh: '孟加拉国',
    Taiwan: '中国台湾',
    'Hong Kong S.A.R.': '中国香港',
    'Hong Kong': '中国香港',
});

const CHINA_PROVINCE_ZH_MAP = Object.freeze({
    Beijing: '北京',
    Tianjin: '天津',
    Shanghai: '上海',
    Chongqing: '重庆',
    Hebei: '河北',
    Shanxi: '山西',
    Liaoning: '辽宁',
    Jilin: '吉林',
    Heilongjiang: '黑龙江',
    Jiangsu: '江苏',
    Zhejiang: '浙江',
    Anhui: '安徽',
    Fujian: '福建',
    Jiangxi: '江西',
    Shandong: '山东',
    Henan: '河南',
    Hubei: '湖北',
    Hunan: '湖南',
    Guangdong: '广东',
    Hainan: '海南',
    Sichuan: '四川',
    Guizhou: '贵州',
    Yunnan: '云南',
    Shaanxi: '陕西',
    Gansu: '甘肃',
    Qinghai: '青海',
    Taiwan: '台湾',
    'Inner Mongolia': '内蒙古',
    'Inner Mongol': '内蒙古',
    'Nei Mongol': '内蒙古',
    'Paracel Islands': '西沙群岛',
    Guangxi: '广西',
    'Guangxi Zhuang': '广西',
    Tibet: '西藏',
    Xizang: '西藏',
    Ningxia: '宁夏',
    'Ningxia Hui': '宁夏',
    Xinjiang: '新疆',
    'Xinjiang Uygur': '新疆',
    'Hong Kong': '香港',
    Macau: '澳门',
    Macao: '澳门',
});

export function localizeCountryName(countryName, language = 'zh') {
    const raw = String(countryName || '').trim();
    if (!raw) return '';
    if (language === 'en') return raw;
    return COUNTRY_ZH_MAP[raw] || raw;
}

export function formatEarthRegionShortName(regionName, countryName = '', rawId = '', language = 'zh') {
    let base = String(regionName || '').trim();
    if (!base && rawId) {
        base = String(rawId).split(',')[0].trim();
    }
    if (!base) return String(rawId || '');

    // 去除冗余 `, Country` 后缀
    if (countryName && base.endsWith(`, ${countryName}`)) {
        base = base.slice(0, base.length - countryName.length - 2).trim();
    }

    if (language !== 'en' && (countryName === 'China' || CHINA_PROVINCE_ZH_MAP[base])) {
        if (CHINA_PROVINCE_ZH_MAP[base]) {
            return CHINA_PROVINCE_ZH_MAP[base];
        }
    }
    return base;
}
