/**
 * @file combatTextFormatter.js
 * @description 战斗日志、任务类型与实体名称的统一本地化格式化器，
 *              彻底杜绝 `formation:neutral:...` 与原始英文枚举泄漏到战报、日志与观战热点。
 */

import { getFormationProfile } from '../formations/formationCatalog.js';

const MISSION_TYPE_LABELS = Object.freeze({
    MOVE_TO_TILE: { zh: '六角格机动', en: 'Hex March' },
    ASSAULT_TILE: { zh: '微地块突击', en: 'Hex Assault' },
    FRONTLINE_ADVANCE: { zh: '战线多路推进', en: 'Frontline Advance' },
    MOVE_TO_TERRITORY: { zh: '部队调动', en: 'Force Move' },
    ASSAULT_TERRITORY: { zh: '战区进攻', en: 'Sector Assault' },
    AMPHIBIOUS_ASSAULT: { zh: '两栖登陆', en: 'Amphibious Landing' },
    AIRBORNE_DROP: { zh: '敌后空降', en: 'Airborne Drop' },
    AIR_SORTIE: { zh: '空军出击', en: 'Air Sortie' },
    NAVAL_OPERATION: { zh: '海军行动', en: 'Naval Operation' },
    STRATEGIC_STRIKE: { zh: '战略打击', en: 'Strategic Strike' },
    SUPPLY_CONVOY: { zh: '补给车队', en: 'Supply Convoy' },
    CONSTRUCT_BUILDING: { zh: '设施建设', en: 'Construct Facility' },
    RECON: { zh: '战区侦察', en: 'Reconnaissance' },
    PATROL: { zh: '区域巡逻', en: 'Patrol' },
});

const NOISY_SHOT_EVENT_TYPES = new Set([
    'shot_fired',
    'miss',
    'out_of_range',
    'hit',
]);

export function isNoisyMicroCombatEvent(eventType) {
    return NOISY_SHOT_EVENT_TYPES.has(String(eventType || '').toLowerCase());
}

export function formatMissionTypeLabel(missionType, language = 'zh') {
    const entry = MISSION_TYPE_LABELS[String(missionType || '').toUpperCase()];
    if (!entry) return String(missionType || '任务');
    return language === 'en' ? entry.en : entry.zh;
}

export function formatEntityDisplayName(entity, state = null, language = 'zh') {
    let resolvedState = state;
    let resolvedLang = language;
    if (typeof state === 'string') {
        resolvedLang = state;
        resolvedState = null;
    }
    const isEn = resolvedLang === 'en';
    if (!entity) return isEn ? 'Unknown Unit' : '未知编队';
    const factionName = entity.factionId
        ? (resolvedState?.factions?.[entity.factionId]?.name || entity.factionId)
        : (isEn ? 'Neutral' : '中立');

    const metaName = isEn
        ? (entity.metadata?.formationEnName || entity.metadata?.formationName)
        : (entity.metadata?.formationName || entity.metadata?.formationEnName);
    if (metaName) {
        return `${factionName}·${metaName}`;
    }

    const isNeutralGarrison = !entity.factionId && (
        entity.metadata?.formationBranch === 'garrison_brigade'
        || entity.type === 'militia'
        || String(entity.id || '').includes(':gar:')
    );
    const territoryName = entity.territoryId
        ? (resolvedState?.territories?.[entity.territoryId]?.name || '')
        : '';

    if (isNeutralGarrison) {
        if (territoryName) {
            return isEn ? `${territoryName} Garrison` : `${territoryName}守军`;
        }
        return isEn ? 'Neutral Garrison' : '中立守军';
    }

    const branch = entity.metadata?.formationBranch || entity.type;
    const profile = getFormationProfile(branch);
    const branchLabel = isEn
        ? (profile?.enTitle || profile?.enName || profile?.zhTitle || entity.type || 'Unit')
        : (profile?.zhTitle || profile?.name || entity.type || '作战单位');
    return territoryName
        ? `${factionName}·${territoryName}${branchLabel}`
        : `${factionName}·${branchLabel}`;
}
