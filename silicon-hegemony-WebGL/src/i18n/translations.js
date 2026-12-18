/**
 * @file translations.js
 * @description WebGL UI bilingual translations (ZH/EN) and defensive IA view-model formatters
 *              covering full-domain technology graphs, diplomacy (war goals, sanctions, ceasefire),
 *              strategic weapons readiness/risk summaries, audio categories, and VFX quality tiers.
 */

import {
    LANGUAGES,
    LANGUAGE_STORAGE_KEY,
    interpolateTranslation,
    translations as coreTranslations,
} from '@silicon-hegemony/core/i18n/translations.js';
import {
    DIPLOMACY_STATES,
    areFactionsAllied,
    buildRelationKey,
} from '@silicon-hegemony/core/game/diplomacySystem.js';
import {
    getStrategicWeaponProfile,
    isStrategicLauncherEntity,
    listStrategicWeaponProfiles,
    selectStrategicWeaponProfileForEntity,
} from '@silicon-hegemony/core/game/strategicWeaponCatalog.js';
import { getStrategicLauncherStockpile } from '@silicon-hegemony/core/game/strategicCoverage.js';
import { evaluateAreaAirDefenseCoverage } from '@silicon-hegemony/core/game/totalWarSandboxMissionSystem.js';
import { buildStrategicStrikeDiagnosticCandidates } from '@silicon-hegemony/core/services/gameDiagnostics.js';
import {
    BUILDING_ENTITY_TYPES,
    ENTITY_STATES,
    VEHICLE_ENTITY_TYPES,
} from '@silicon-hegemony/core/game/totalWarSandboxSchema.js';

export { LANGUAGES, LANGUAGE_STORAGE_KEY, interpolateTranslation };

export const WEBGL_UI_TRANSLATIONS = Object.freeze({
    zh: Object.freeze({
        // Research & Full-Domain Tech Graph (P2.2)
        'research.mode.era': '时代路线',
        'research.mode.tech': '全领域科技',
        'research.category.all': '全部',
        'research.category.civilian': '民生',
        'research.category.industrial': '工业',
        'research.category.military': '军事',
        'research.category.strategic': '战略',
        'research.domain.civilian_city': '民生城镇',
        'research.domain.industry_logistics': '工业物流',
        'research.domain.compute_ai': '算力与 AI',
        'research.domain.cyber_ew': '赛博电子战',
        'research.domain.conventional_military': '常规军事',
        'research.domain.strategic_weapons': '战略武器',
        'research.domain.diplomacy_governance': '外交治理',
        'research.status.completed': '已完成',
        'research.status.researching': '研究中',
        'research.status.paused': '等待设施',
        'research.status.available': '可研究',
        'research.status.waiting': '排队等待',
        'research.status.locked': '待解锁',
        'research.prerequisites': '前置',
        'research.leadsTo': '后续',
        'research.effects': '效果',
        'research.risks': '风险',
        'research.costLabel': '成本 {cost}',
        'research.startBtn': '开始研究',
        'research.selectPlanBtn': '切换研究',
        'research.detailOpen': '详情',
        'research.detailClose': '收起',
        'research.noActiveProject': '当前无活跃科技研究',
        'research.noNodesInFilter': '当前筛选条件下没有科技节点。',
        'research.lock.missingPrereq': '缺少前置：{names}',
        'research.lock.missingFacility': '缺少设施：{names}',
        'research.lock.slotBusy': '单槽位排队中，请先完成：{name}',
        'research.lock.eraLocked': '需进入 {era}',
        'research.lock.aheadPenalty': '超前研究速度 {percent}%',
        'research.modifier.civilianStability': '民生稳定',
        'research.modifier.foodProduction': '粮食产出',
        'research.modifier.medicineProduction': '药品产出',
        'research.modifier.medicineDemand': '药品需求',
        'research.modifier.powerProduction': '电力产出',
        'research.modifier.materialsProduction': '工业材料产出',
        'research.modifier.fuelProduction': '燃料产出',
        'research.modifier.fuelDemand': '燃料消耗',
        'research.modifier.missionLogistics': '任务后勤效率',
        'research.modifier.researchOutput': '科研产出',
        'research.modifier.commandThroughput': '行动点上限',
        'research.modifier.chipProduction': '芯片产出',
        'research.modifier.computeProduction': '算力产出',
        'research.modifier.cyberDefense': '赛博防御',
        'research.modifier.reconPower': '侦察效能',
        'research.modifier.attackBonus': '作战攻击',
        'research.modifier.ammunitionEfficiency': '弹药效率',
        'research.modifier.airDefenseCoverage': '防空覆盖',
        'research.modifier.escalationControl': '升级管控',
        'research.modifier.interceptCoordination': '协同拦截',
        'research.modifier.diplomacyBuffer': '外交缓冲',
        'research.modifier.commandQueueCap': '指挥队列上限',
        'research.risk.automation_overreach': '自动化需人工复核',
        'research.risk.supply_chain_target': '依赖电力与原料供应链',
        'research.risk.cyber_grid_dependency': '依赖电网连通与供电',
        'research.risk.power_dependency': '断电将削弱效能',
        'research.risk.electronic_warfare_exposure': '易受电子战干扰',
        'research.risk.arms_race_pressure': '加剧军备升级风险',

        // Diplomacy IA (P7/P8)
        'diplomacy.state.alliance': '同盟',
        'diplomacy.state.sanctions': '制裁',
        'diplomacy.badge.allied': '军事同盟',
        'diplomacy.badge.sanctionsActive': '制裁生效',
        'diplomacy.badge.sanctionsImposed': '我方制裁',
        'diplomacy.badge.sanctionsTarget': '遭其制裁',
        'diplomacy.badge.sanctionsMutual': '双向制裁',
        'diplomacy.sanctionsSection': '制裁态势',
        'diplomacy.sanctionsCount': '制裁 {count}',
        'diplomacy.noSanctions': '当前无生效制裁。',
        'diplomacy.sanctionsPenalty': '贸易减益 -{percent}%',
        'diplomacy.ceasefireSection': '停火与降级',
        'diplomacy.ceasefireRemaining': '停火余 {remaining}',
        'diplomacy.ceasefireEligible': '满足停火条件',
        'diplomacy.ceasefireCount': '停火 {count}',
        'diplomacy.warDuration': '已交战 {duration}',
        'diplomacy.goalStatus.active': '进行中',
        'diplomacy.goalStatus.achieved': '已达成',
        'diplomacy.goalStatus.completed': '已完成',
        'diplomacy.goalStatus.failed': '未达成',
        'diplomacy.goalStatus.expired': '已终止',
        'diplomacy.goalReasonLabel': '依据：{reason}',
        'diplomacy.recentOutcomes': '近期目标与停火记录',
        'diplomacy.reason.hostile_offensive': '军事进攻升级',
        'diplomacy.reason.border_pressure': '边境施压',
        'diplomacy.reason.resource_claim': '争夺资源产区',
        'diplomacy.reason.facility_strike': '打击关键设施',
        'diplomacy.reason.defense': '防御反击',
        'diplomacy.reason.deterrence': '战略威慑',
        'diplomacy.reason.war_goal_achieved': '战争目标已达成',
        'diplomacy.reason.war_goal_failed': '战争目标未能达成',
        'diplomacy.reason.high_casualties': '战损过高寻求停火',
        'diplomacy.reason.war_exhaustion': '厌战度过高',
        'diplomacy.reason.ceasefire_agreed': '双方同意停火',
        'diplomacy.reason.ceasefire_expired': '停火窗口到期',
        'diplomacy.reason.ceasefire_active': '停火期禁止开火',
        'diplomacy.reason.not_at_war': '未处于战争状态',
        'diplomacy.reason.sanctions_imposed': '实施经济制裁',
        'diplomacy.reason.sanctions_lifted': '解除经济制裁',
        'diplomacy.reason.treaty_broken': '条约被撕毁',
        'diplomacy.reason.escalation_control': '控制冲突升级',
        'diplomacy.reason.mutual_exhaustion': '双方消耗过重',
        'diplomacy.reason.retaliation': '报复性回应',
        'diplomacy.reason.trade_pause': '暂停民用贸易协定',

        // Strategic Weapons & Military Overview IA (P5/P8)
        'strategic.title': '战略武器态势',
        'strategic.navButton': '战略武器',
        'strategic.techNavButton': '全领域科技',
        'strategic.launchers': '发射平台',
        'strategic.launchersSummary': '{ready}/{total} 就绪',
        'strategic.silosCount': '导弹井 {count}',
        'strategic.mobileCount': '发射车 {count}',
        'strategic.stockpile': '弹药库存',
        'strategic.missilesReady': '导弹 {count}',
        'strategic.ammoReserve': '导弹库存 {count}',
        'strategic.weaponTypes': '可用载荷',
        'strategic.noWeapons': '需部署发射井或移动发射车',
        'strategic.targetRisk': '目标拦截风险',
        'strategic.noTargets': '暂无可评估的敌对打击目标。',
        'strategic.interceptPct': '预计拦截 {percent}%',
        'strategic.interceptBase': '基础 {percent}%',
        'strategic.airDefenseSites': '防空 {count}',
        'strategic.powerDegraded': '敌供电受损',
        'strategic.radarTracked': '雷达锁定',
        'strategic.radarUnassisted': '近程火控',
        'strategic.risk.low': '低风险',
        'strategic.risk.medium': '中风险',
        'strategic.risk.high': '高风险',
        'strategic.recentEvents': '近期战略事件',
        'strategic.noRecentEvents': '暂无近期导弹发射或拦截记录。',
        'strategic.event.missile_launched': '导弹发射',
        'strategic.event.missile_intercepted': '防空拦截',
        'strategic.event.strategic_impact': '战略命中',
        'strategic.openStrikeBtn': '配置战略打击',
        'strategic.quickPickTarget': '选择目标',
        'strategic.readinessTitle': '发射就绪与防空评估',

        // Resource Ledger Filters
        'ledger.filter.all': '全部',
        'ledger.filter.civilian': '民生',
        'ledger.filter.strategic': '工业军工',

        // Audio & VFX Quality Labels
        'audio.category.ui': '界面',
        'audio.category.action': '指令',
        'audio.category.combat': '战斗',
        'audio.category.cyber': '赛博',
        'audio.category.system': '系统',
        'audio.category.crisis': '危机',
        'vfx.tier.off': '关闭',
        'vfx.tier.low': '低',
        'vfx.tier.medium': '中',
        'vfx.tier.high': '高',
    }),
    en: Object.freeze({
        // Research & Full-Domain Tech Graph (P2.2)
        'research.mode.era': 'Era Plans',
        'research.mode.tech': 'Full Tech Tree',
        'research.category.all': 'All',
        'research.category.civilian': 'Civilian',
        'research.category.industrial': 'Industrial',
        'research.category.military': 'Military',
        'research.category.strategic': 'Strategic',
        'research.domain.civilian_city': 'Civic Services',
        'research.domain.industry_logistics': 'Industry & Logistics',
        'research.domain.compute_ai': 'Compute & AI',
        'research.domain.cyber_ew': 'Cyber & EW',
        'research.domain.conventional_military': 'Conventional Military',
        'research.domain.strategic_weapons': 'Strategic Weapons',
        'research.domain.diplomacy_governance': 'Diplomacy & Governance',
        'research.status.completed': 'Completed',
        'research.status.researching': 'Researching',
        'research.status.paused': 'Paused',
        'research.status.available': 'Ready',
        'research.status.waiting': 'Queued',
        'research.status.locked': 'Locked',
        'research.prerequisites': 'Requires',
        'research.leadsTo': 'Leads to',
        'research.effects': 'Effects',
        'research.risks': 'Risks',
        'research.costLabel': 'Cost {cost}',
        'research.startBtn': 'Start Research',
        'research.selectPlanBtn': 'Select Plan',
        'research.detailOpen': 'Details',
        'research.detailClose': 'Hide',
        'research.noActiveProject': 'No active technology research',
        'research.noNodesInFilter': 'No technology nodes in this filter.',
        'research.lock.missingPrereq': 'Missing prerequisite: {names}',
        'research.lock.missingFacility': 'Missing facility: {names}',
        'research.lock.slotBusy': 'Single slot busy; finish {name} first',
        'research.lock.eraLocked': 'Requires {era}',
        'research.lock.aheadPenalty': 'Ahead-of-time rate {percent}%',
        'research.modifier.civilianStability': 'Civic stability',
        'research.modifier.foodProduction': 'Food output',
        'research.modifier.medicineProduction': 'Medicine output',
        'research.modifier.medicineDemand': 'Medicine demand',
        'research.modifier.powerProduction': 'Power output',
        'research.modifier.materialsProduction': 'Materials output',
        'research.modifier.fuelProduction': 'Fuel output',
        'research.modifier.fuelDemand': 'Fuel demand',
        'research.modifier.missionLogistics': 'Mission logistics',
        'research.modifier.researchOutput': 'Research output',
        'research.modifier.commandThroughput': 'AP cap',
        'research.modifier.chipProduction': 'Chip output',
        'research.modifier.computeProduction': 'Compute output',
        'research.modifier.cyberDefense': 'Cyber defense',
        'research.modifier.reconPower': 'Recon power',
        'research.modifier.attackBonus': 'Attack bonus',
        'research.modifier.ammunitionEfficiency': 'Ammo efficiency',
        'research.modifier.airDefenseCoverage': 'Air defense coverage',
        'research.modifier.escalationControl': 'Escalation control',
        'research.modifier.interceptCoordination': 'Intercept coordination',
        'research.modifier.diplomacyBuffer': 'Diplomacy buffer',
        'research.modifier.commandQueueCap': 'Command queue cap',
        'research.risk.automation_overreach': 'Automation still needs oversight',
        'research.risk.supply_chain_target': 'Depends on power & materials chain',
        'research.risk.cyber_grid_dependency': 'Depends on connected power grid',
        'research.risk.power_dependency': 'Power outages degrade effectiveness',
        'research.risk.electronic_warfare_exposure': 'Vulnerable to electronic warfare',
        'research.risk.arms_race_pressure': 'Raises arms-race escalation pressure',

        // Diplomacy IA (P7/P8)
        'diplomacy.state.alliance': 'Alliance',
        'diplomacy.state.sanctions': 'Sanctions',
        'diplomacy.badge.allied': 'Allied',
        'diplomacy.badge.sanctionsActive': 'Sanctions active',
        'diplomacy.badge.sanctionsImposed': 'Sanctioning',
        'diplomacy.badge.sanctionsTarget': 'Sanctioned',
        'diplomacy.badge.sanctionsMutual': 'Mutual sanctions',
        'diplomacy.sanctionsSection': 'Sanctions',
        'diplomacy.sanctionsCount': '{count} Sanctions',
        'diplomacy.noSanctions': 'No active sanctions.',
        'diplomacy.sanctionsPenalty': 'Trade -{percent}%',
        'diplomacy.ceasefireSection': 'Ceasefire & De-escalation',
        'diplomacy.ceasefireRemaining': 'Ceasefire {remaining}',
        'diplomacy.ceasefireEligible': 'Ceasefire eligible',
        'diplomacy.ceasefireCount': '{count} Ceasefire',
        'diplomacy.warDuration': 'War {duration}',
        'diplomacy.goalStatus.active': 'Active',
        'diplomacy.goalStatus.achieved': 'Achieved',
        'diplomacy.goalStatus.completed': 'Completed',
        'diplomacy.goalStatus.failed': 'Failed',
        'diplomacy.goalStatus.expired': 'Ended',
        'diplomacy.goalReasonLabel': 'Basis: {reason}',
        'diplomacy.recentOutcomes': 'Recent Goal & Ceasefire Outcomes',
        'diplomacy.reason.hostile_offensive': 'Hostile offensive',
        'diplomacy.reason.border_pressure': 'Border pressure',
        'diplomacy.reason.resource_claim': 'Resource claim',
        'diplomacy.reason.facility_strike': 'Facility strike',
        'diplomacy.reason.defense': 'Defensive response',
        'diplomacy.reason.deterrence': 'Strategic deterrence',
        'diplomacy.reason.war_goal_achieved': 'War goal achieved',
        'diplomacy.reason.war_goal_failed': 'War goal failed',
        'diplomacy.reason.high_casualties': 'High war casualties',
        'diplomacy.reason.war_exhaustion': 'High war exhaustion',
        'diplomacy.reason.ceasefire_agreed': 'Ceasefire agreed',
        'diplomacy.reason.ceasefire_expired': 'Ceasefire expired',
        'diplomacy.reason.ceasefire_active': 'Ceasefire active',
        'diplomacy.reason.not_at_war': 'Not at war',
        'diplomacy.reason.sanctions_imposed': 'Economic sanctions imposed',
        'diplomacy.reason.sanctions_lifted': 'Economic sanctions lifted',
        'diplomacy.reason.treaty_broken': 'Treaty broken',
        'diplomacy.reason.escalation_control': 'Escalation control',
        'diplomacy.reason.mutual_exhaustion': 'Mutual exhaustion',
        'diplomacy.reason.retaliation': 'Retaliatory response',
        'diplomacy.reason.trade_pause': 'Civilian trade paused',

        // Strategic Weapons & Military Overview IA (P5/P8)
        'strategic.title': 'Strategic Weapons',
        'strategic.navButton': 'Strategic Weapons',
        'strategic.techNavButton': 'Full Tech Tree',
        'strategic.launchers': 'Launchers',
        'strategic.launchersSummary': '{ready}/{total} Ready',
        'strategic.silosCount': 'Silos {count}',
        'strategic.mobileCount': 'TELs {count}',
        'strategic.stockpile': 'Stockpile',
        'strategic.missilesReady': 'Missiles {count}',
        'strategic.ammoReserve': 'Missile stock {count}',
        'strategic.weaponTypes': 'Available Payloads',
        'strategic.noWeapons': 'Deploy a silo or mobile launcher first',
        'strategic.targetRisk': 'Target Intercept Risk',
        'strategic.noTargets': 'No hostile strike targets to assess.',
        'strategic.interceptPct': 'Est. Intercept {percent}%',
        'strategic.interceptBase': 'Base {percent}%',
        'strategic.airDefenseSites': 'SAM {count}',
        'strategic.powerDegraded': 'Enemy Power Degraded',
        'strategic.radarTracked': 'Radar Track',
        'strategic.radarUnassisted': 'Local FC',
        'strategic.risk.low': 'Low Risk',
        'strategic.risk.medium': 'Med Risk',
        'strategic.risk.high': 'High Risk',
        'strategic.recentEvents': 'Recent Strategic Events',
        'strategic.noRecentEvents': 'No recent missile launches or intercepts.',
        'strategic.event.missile_launched': 'Missile Launch',
        'strategic.event.missile_intercepted': 'Intercepted',
        'strategic.event.strategic_impact': 'Strategic Impact',
        'strategic.openStrikeBtn': 'Configure Strike',
        'strategic.quickPickTarget': 'Target',
        'strategic.readinessTitle': 'Launch Readiness & Intercept Risk',

        // Resource Ledger Filters
        'ledger.filter.all': 'All',
        'ledger.filter.civilian': 'Civilian',
        'ledger.filter.strategic': 'Industry & Military',

        // Audio & VFX Quality Labels
        'audio.category.ui': 'UI',
        'audio.category.action': 'Action',
        'audio.category.combat': 'Combat',
        'audio.category.cyber': 'Cyber',
        'audio.category.system': 'System',
        'audio.category.crisis': 'Crisis',
        'vfx.tier.off': 'Off',
        'vfx.tier.low': 'Low',
        'vfx.tier.medium': 'Medium',
        'vfx.tier.high': 'High',
    }),
});

export const translations = Object.freeze({
    zh: Object.freeze({ ...(coreTranslations?.zh ?? {}), ...WEBGL_UI_TRANSLATIONS.zh }),
    en: Object.freeze({ ...(coreTranslations?.en ?? {}), ...WEBGL_UI_TRANSLATIONS.en }),
});

export function translateUi(language, key, params = {}, fallback = null) {
    const lang = language === 'en' ? 'en' : 'zh';
    const template = WEBGL_UI_TRANSLATIONS[lang]?.[key]
        ?? coreTranslations?.[lang]?.[key]
        ?? WEBGL_UI_TRANSLATIONS.zh?.[key]
        ?? coreTranslations?.zh?.[key]
        ?? fallback
        ?? key;
    return interpolateTranslation(template, params);
}

export function translateReasonCode(language, code, fallback = '') {
    if (!code || typeof code !== 'string') return fallback;
    const trimmed = code.trim();
    if (!trimmed) return fallback;
    const normalized = trimmed.toLowerCase().replace(/[\s-]+/g, '_');
    const key = `diplomacy.reason.${normalized}`;
    const lang = language === 'en' ? 'en' : 'zh';
    if (Object.hasOwn(WEBGL_UI_TRANSLATIONS[lang], key)) {
        return WEBGL_UI_TRANSLATIONS[lang][key];
    }
    return trimmed;
}

export function formatSimDurationShort(ms, language = 'zh') {
    const clamped = Math.max(0, Number(ms) || 0);
    const totalSec = Math.ceil(clamped / 1000);
    if (totalSec < 60) {
        return language === 'en' ? `${totalSec}s` : `${totalSec}秒`;
    }
    const mins = Math.floor(totalSec / 60);
    const remSec = totalSec % 60;
    if (language === 'en') {
        return remSec > 0 ? `${mins}m ${remSec}s` : `${mins}m`;
    }
    return remSec > 0 ? `${mins}分${remSec}秒` : `${mins}分`;
}

function readSanctionRecord(diplomacyRoot, relation, viewerId, otherId, nowMs) {
    const key = buildRelationKey(viewerId, otherId);
    const direct = relation?.sanctions && typeof relation.sanctions === 'object' ? relation.sanctions : null;
    const rootByPair = (key && (
        diplomacyRoot?.sanctions?.[key]
        ?? diplomacyRoot?.sanctionsByPair?.[key]
    )) || null;
    const listMatch = Array.isArray(diplomacyRoot?.activeSanctions)
        ? diplomacyRoot.activeSanctions.find((entry) => (
            (entry?.fromFactionId === viewerId && entry?.toFactionId === otherId)
            || (entry?.fromFactionId === otherId && entry?.toFactionId === viewerId)
            || (entry?.sourceFactionId === viewerId && entry?.targetFactionId === otherId)
            || (entry?.sourceFactionId === otherId && entry?.targetFactionId === viewerId)
            || (entry?.relationKey && entry.relationKey === key)
        ))
        : null;
    const raw = direct ?? rootByPair ?? listMatch;
    const flagActive = Boolean(
        relation?.state === 'sanctions'
        || relation?.sanctioned
        || relation?.sanctionsActive
        || (raw && raw.active !== false && (!Number.isFinite(raw.untilMs) || raw.untilMs > nowMs)),
    );
    if (!flagActive) {
        return { active: false, direction: 'none', imposedBy: [], tradePenaltyPct: 0, remainingMs: 0, reason: '' };
    }

    const imposedBy = [];
    if (Array.isArray(raw?.imposedBy)) {
        imposedBy.push(...raw.imposedBy);
    } else if (typeof raw?.imposedBy === 'string') {
        imposedBy.push(raw.imposedBy);
    } else if (typeof raw?.fromFactionId === 'string') {
        imposedBy.push(raw.fromFactionId);
    } else if (typeof raw?.sourceFactionId === 'string') {
        imposedBy.push(raw.sourceFactionId);
    }
    if (raw?.byFaction?.[viewerId]?.active || relation?.sanctionedBy?.[viewerId]) {
        if (!imposedBy.includes(viewerId)) imposedBy.push(viewerId);
    }
    if (raw?.byFaction?.[otherId]?.active || relation?.sanctionedBy?.[otherId]) {
        if (!imposedBy.includes(otherId)) imposedBy.push(otherId);
    }

    let direction = 'active';
    const byViewer = imposedBy.includes(viewerId);
    const byOther = imposedBy.includes(otherId);
    if (byViewer && byOther) direction = 'mutual';
    else if (byViewer) direction = 'imposed';
    else if (byOther) direction = 'target';

    const rawPenalty = Number(raw?.tradePenalty ?? raw?.penalty ?? raw?.tradeReduction ?? 0);
    const tradePenaltyPct = rawPenalty > 0 && rawPenalty <= 1
        ? Math.round(rawPenalty * 100)
        : Math.max(0, Math.round(rawPenalty));
    const remainingMs = Number.isFinite(raw?.untilMs) ? Math.max(0, raw.untilMs - nowMs) : 0;
    const reason = raw?.reason ?? relation?.sanctionReason ?? '';

    return {
        active: true,
        direction,
        imposedBy,
        tradePenaltyPct,
        remainingMs,
        reason,
    };
}

/**
 * Defensive Diplomacy IA summary helper.
 * Reads both existing diplomacySystem state AND optional P7 extensions
 * (sanctions, alliance state, ceasefire reasons, war-goal outcomes/progress reasons)
 * without ever crashing on missing fields.
 */
export function buildDiplomacyIaSummary(game, viewerFactionId, options = {}) {
    const language = options.language === 'en' ? 'en' : 'zh';
    const factions = game?.factions ?? {};
    const territories = game?.territories ?? {};
    const nowMs = Number.isFinite(game?.simulationTimeMs) ? game.simulationTimeMs : 0;
    const root = game?.totalWarSandbox?.diplomacy ?? {};
    const rawRelations = root.relations && typeof root.relations === 'object' ? root.relations : {};
    const rawGoals = root.warGoals && typeof root.warGoals === 'object' ? root.warGoals : {};
    const recentEvents = Array.isArray(root.recentEvents) ? root.recentEvents : [];

    const factionName = (id) => factions[id]?.name || id || '';
    const territoryName = (id) => territories[id]?.name || id || '';

    const relationsByFactionId = {};
    const sanctionsList = [];
    const activeCeasefires = [];

    if (viewerFactionId) {
        for (const otherId of Object.keys(factions)) {
            if (otherId === viewerFactionId) continue;
            const key = buildRelationKey(viewerFactionId, otherId);
            const raw = (key && rawRelations[key]) || {};
            const state = raw.state ?? DIPLOMACY_STATES.PEACE;
            const allied = state === 'alliance' || areFactionsAllied(game, viewerFactionId, otherId);
            const sanctions = readSanctionRecord(root, raw, viewerFactionId, otherId, nowMs);
            const ceasefireRemainingMs = state === DIPLOMACY_STATES.CEASEFIRE && Number.isFinite(raw.ceasefireUntilMs)
                ? Math.max(0, raw.ceasefireUntilMs - nowMs)
                : 0;
            const warDurationMs = state === DIPLOMACY_STATES.WAR && Number.isFinite(raw.warStartedAtMs)
                ? Math.max(0, nowMs - raw.warStartedAtMs)
                : 0;
            const rawReason = raw.ceasefireReason ?? raw.statusReason ?? raw.lastChangeReason ?? '';
            const reasonText = translateReasonCode(language, rawReason, '');
            const ceasefireEligible = Boolean(
                raw.ceasefireEligible
                || (Number.isFinite(raw.lossRatio) && raw.lossRatio >= 1.6),
            );

            const entry = {
                factionId: otherId,
                factionName: factionName(otherId),
                relationKey: key,
                state,
                allied,
                atWar: state === DIPLOMACY_STATES.WAR,
                tension: Math.round(Number(raw.tension) || 0),
                warDurationMs,
                warDurationText: warDurationMs > 0 ? formatSimDurationShort(warDurationMs, language) : '',
                ceasefireUntilMs: raw.ceasefireUntilMs ?? null,
                ceasefireRemainingMs,
                ceasefireRemainingText: ceasefireRemainingMs > 0 ? formatSimDurationShort(ceasefireRemainingMs, language) : '',
                ceasefireEligible,
                lastChangeReason: rawReason,
                reasonText,
                sanctions: {
                    ...sanctions,
                    reasonText: translateReasonCode(language, sanctions.reason, ''),
                    remainingText: sanctions.remainingMs > 0 ? formatSimDurationShort(sanctions.remainingMs, language) : '',
                },
            };

            relationsByFactionId[otherId] = entry;

            if (sanctions.active) {
                sanctionsList.push({
                    relationKey: key,
                    factionId: otherId,
                    factionName: factionName(otherId),
                    direction: sanctions.direction,
                    tradePenaltyPct: sanctions.tradePenaltyPct,
                    remainingMs: sanctions.remainingMs,
                    remainingText: entry.sanctions.remainingText,
                    reason: sanctions.reason,
                    reasonText: entry.sanctions.reasonText,
                });
            }
            if (state === DIPLOMACY_STATES.CEASEFIRE) {
                activeCeasefires.push({
                    relationKey: key,
                    factionId: otherId,
                    factionName: factionName(otherId),
                    remainingMs: ceasefireRemainingMs,
                    remainingText: entry.ceasefireRemainingText,
                    reason: rawReason,
                    reasonText,
                });
            }
        }
    }

    const goalList = Object.values(rawGoals).filter(Boolean).map((goal) => {
        const targets = Array.isArray(goal.targetTerritoryIds) ? goal.targetTerritoryIds : [];
        const controlled = Number.isFinite(goal.controlledCount)
            ? goal.controlledCount
            : targets.filter((tid) => territories[tid]?.owner === goal.attackerFactionId).length;
        const rawProgress = Number.isFinite(goal.progress)
            ? (goal.progress <= 1 ? Math.round(goal.progress * 100) : Math.round(goal.progress))
            : (targets.length > 0 ? Math.round((controlled / targets.length) * 100) : 0);
        const progress = Math.max(0, Math.min(100, rawProgress));
        const satisfied = Boolean(goal.satisfied || (targets.length > 0 && controlled >= targets.length));
        const rawReason = goal.outcomeReason
            ?? goal.resolutionReason
            ?? goal.progressReason
            ?? goal.failureReason
            ?? goal.statusReason
            ?? goal.reason
            ?? '';
        return {
            id: goal.id,
            type: goal.type || 'border',
            status: goal.status || 'active',
            attackerFactionId: goal.attackerFactionId ?? null,
            attackerName: factionName(goal.attackerFactionId),
            defenderFactionId: goal.defenderFactionId ?? null,
            defenderName: factionName(goal.defenderFactionId),
            role: viewerFactionId && goal.attackerFactionId === viewerFactionId ? 'attacker' : 'defender',
            progress,
            satisfied,
            controlledCount: controlled,
            targetCount: targets.length,
            targetNames: targets.map(territoryName),
            reason: rawReason,
            reasonText: translateReasonCode(language, rawReason, ''),
            ceasefireTrigger: Boolean(goal.ceasefireTrigger || satisfied),
            resolvedAtMs: goal.resolvedAtMs ?? null,
        };
    });

    const goalMetaById = Object.fromEntries(goalList.map((g) => [g.id, g]));

    const resolvedOutcomes = [
        ...goalList
            .filter((g) => g.status !== 'active' && (!viewerFactionId
                || g.attackerFactionId === viewerFactionId
                || g.defenderFactionId === viewerFactionId))
            .map((g) => ({
                id: `goal:${g.id}`,
                kind: g.status,
                title: `${g.attackerName} → ${g.defenderName}`,
                reasonText: g.reasonText || translateUi(language, `diplomacy.goalStatus.${g.status}`, {}, g.status),
                atMs: g.resolvedAtMs ?? 0,
            })),
        ...recentEvents
            .filter((ev) => ev && [
                'war_goal_achieved', 'war_goal_failed', 'ceasefire_agreed',
                'ceasefire_expired', 'sanctions_imposed', 'sanctions_lifted', 'war_declared',
            ].includes(ev.type))
            .filter((ev) => !viewerFactionId || !Array.isArray(ev.factionIds) || ev.factionIds.includes(viewerFactionId)
                || ev.factionAId === viewerFactionId || ev.factionBId === viewerFactionId)
            .map((ev, index) => {
                const pair = Array.isArray(ev.factionIds)
                    ? ev.factionIds.map(factionName).join(' · ')
                    : [ev.factionAId, ev.factionBId].filter(Boolean).map(factionName).join(' · ');
                return {
                    id: ev.id || `dip-ev:${ev.type}:${ev.occurredAtMs ?? ev.atMs ?? index}`,
                    kind: ev.type,
                    title: pair || translateReasonCode(language, ev.type, ev.type),
                    reasonText: translateReasonCode(language, ev.reason || ev.type, ev.type),
                    atMs: ev.occurredAtMs ?? ev.atMs ?? 0,
                };
            }),
    ]
        .sort((a, b) => (b.atMs ?? 0) - (a.atMs ?? 0))
        .slice(0, 6);

    return {
        relationsByFactionId,
        goalMetaById,
        sanctionsList,
        activeCeasefires,
        resolvedOutcomes,
        sanctionCount: sanctionsList.length,
        ceasefireCount: activeCeasefires.length,
    };
}

/**
 * Defensive Strategic Weapons & Military Overview IA summary helper.
 * Reads launcher counts, missile stockpiles, available payload profiles,
 * diagnostic target intercept probabilities/risk bands, and recent strategic events.
 */
export function buildStrategicWeaponsIaSummary(game, factionId, options = {}) {
    const language = options.language === 'en' ? 'en' : 'zh';
    const selectedWeaponType = options.weaponType || null;
    const selectedTargetId = options.targetTerritoryId || null;

    const emptyResult = {
        launchers: { total: 0, ready: 0, busy: 0, emptyStockpile: 0, silos: 0, mobile: 0 },
        stockpile: { totalMissiles: 0, missileAmmunition: 0 },
        availableWeapons: [],
        targetAssessments: [],
        selectedTargetAssessment: null,
        maxInterceptChance: 0,
        recentEvents: [],
    };
    if (!game || !factionId) return emptyResult;

    const territories = game.territories ?? {};
    const sandbox = game.totalWarSandbox ?? {};
    const entitiesById = sandbox.entities?.byId ?? {};
    const allEntities = Object.values(entitiesById);

    const ownedLaunchers = allEntities.filter((entity) => (
        entity
        && entity.factionId === factionId
        && entity.state !== ENTITY_STATES.DEAD
        && isStrategicLauncherEntity(entity)
    ));

    let silos = 0;
    let mobile = 0;
    let ready = 0;
    let busy = 0;
    let emptyStockpile = 0;
    let totalMissiles = 0;

    for (const launcher of ownedLaunchers) {
        if (launcher.type === BUILDING_ENTITY_TYPES.MISSILE_SILO) silos += 1;
        else if (launcher.type === VEHICLE_ENTITY_TYPES.MOBILE_MISSILE_LAUNCHER) mobile += 1;
        const stock = getStrategicLauncherStockpile(launcher);
        totalMissiles += stock;
        const isIdle = launcher.state === ENTITY_STATES.IDLE && !launcher.missionId;
        if (!isIdle) {
            busy += 1;
        } else if (stock <= 0) {
            emptyStockpile += 1;
        } else {
            ready += 1;
        }
    }

    const ammoStockpile = Math.round(
        Number(sandbox.economy?.byFactionId?.[factionId]?.stockpile?.missile_ammunition) || 0,
    );

    const availableWeapons = listStrategicWeaponProfiles().map((profile) => {
        const compatible = ownedLaunchers.filter((launcher) => selectStrategicWeaponProfileForEntity(launcher, profile.id));
        const readyLaunchers = compatible.filter((launcher) => (
            launcher.state === ENTITY_STATES.IDLE
            && !launcher.missionId
            && getStrategicLauncherStockpile(launcher) > 0
        ));
        return {
            id: profile.id,
            category: profile.category,
            rangeBand: profile.rangeBand,
            damage: profile.damage,
            evasion: profile.evasion,
            compatibleCount: compatible.length,
            readyCount: readyLaunchers.length,
            requiresSiloOnly: profile.requiresLauncherTypes.length === 1
                && profile.requiresLauncherTypes[0] === BUILDING_ENTITY_TYPES.MISSILE_SILO,
            available: compatible.length > 0,
        };
    });

    const classifyRisk = (chance) => {
        if (chance >= 0.6) return 'high';
        if (chance >= 0.25) return 'medium';
        return 'low';
    };

    const assessTarget = (targetTerritoryId, weaponTypeId) => {
        const target = territories[targetTerritoryId];
        if (!target) return null;
        const profile = getStrategicWeaponProfile(weaponTypeId || 'cruise_missile')
            ?? getStrategicWeaponProfile('cruise_missile');
        const assessment = evaluateAreaAirDefenseCoverage(
            game,
            targetTerritoryId,
            factionId,
            profile,
            { nowMs: game.simulationTimeMs ?? 0 },
        );
        const baseChance = assessment.baseInterceptionChance;
        const estimatedChance = assessment.estimatedInterceptionChance;
        return {
            targetTerritoryId,
            targetName: target.name || targetTerritoryId,
            targetOwner: target.owner || null,
            weaponType: profile?.id ?? 'cruise_missile',
            interceptorCount: assessment.interceptorEntityIds.length,
            baseInterceptionChance: Math.round(baseChance * 1000) / 1000,
            estimatedInterceptionChance: estimatedChance,
            estimatedInterceptPct: Math.round(estimatedChance * 100),
            baseInterceptPct: Math.round(baseChance * 100),
            powerModifier: assessment.powerReadiness.modifier,
            powerDegraded: assessment.powerReadiness.applies || assessment.radarPowerQuality.applies,
            radarDetected: (assessment.radarDetection?.radarTrackCount ?? 0) > 0,
            riskBand: classifyRisk(estimatedChance),
            riskLabel: translateUi(language, `strategic.risk.${classifyRisk(estimatedChance)}`),
        };
    };

    // Defensively consume buildStrategicStrikeDiagnosticCandidates when applicable
    let diagnosticCandidates = [];
    try {
        const raw = buildStrategicStrikeDiagnosticCandidates(game);
        if (Array.isArray(raw)) {
            diagnosticCandidates = raw.filter((cand) => (
                cand?.fromTerritoryId
                && territories[cand.fromTerritoryId]?.owner === factionId
            ));
        }
    } catch {
        diagnosticCandidates = [];
    }

    const byTarget = new Map();
    for (const cand of diagnosticCandidates) {
        if (!cand?.toTerritoryId || byTarget.has(cand.toTerritoryId)) continue;
        const est = Number(cand.estimatedInterceptionChance) || 0;
        const base = Number(cand.baseInterceptionChance) || 0;
        const powerDegraded = Boolean(cand.powerReadiness?.applies || cand.radarPowerQuality?.applies);
        const radarDetected = Boolean((cand.radarDetection?.radarTrackCount ?? 0) > 0);
        const riskBand = classifyRisk(est);
        byTarget.set(cand.toTerritoryId, {
            fromTerritoryId: cand.fromTerritoryId,
            fromName: cand.fromName || territories[cand.fromTerritoryId]?.name || cand.fromTerritoryId,
            targetTerritoryId: cand.toTerritoryId,
            targetName: cand.toName || territories[cand.toTerritoryId]?.name || cand.toTerritoryId,
            targetOwner: cand.targetOwner || territories[cand.toTerritoryId]?.owner || null,
            weaponType: cand.weaponType || 'cruise_missile',
            interceptorCount: cand.interceptorEntityIds?.length ?? 0,
            baseInterceptionChance: base,
            estimatedInterceptionChance: est,
            estimatedInterceptPct: Math.round(est * 100),
            baseInterceptPct: Math.round(base * 100),
            powerModifier: cand.powerReadiness?.modifier ?? 1,
            powerDegraded,
            radarDetected,
            riskBand,
            riskLabel: translateUi(language, `strategic.risk.${riskBand}`),
        });
    }

    // Fallback: if diagnostics returned empty (e.g. online non-first-human or idle launchers with 0 stock)
    // still assess hostile territories so risk hints remain available!
    if (byTarget.size === 0) {
        const hostileTerritories = Object.values(territories)
            .filter((terr) => terr?.id && terr.owner && terr.owner !== factionId)
            .slice(0, 8);
        for (const terr of hostileTerritories) {
            const assessed = assessTarget(terr.id, selectedWeaponType);
            if (assessed) byTarget.set(terr.id, assessed);
        }
    }

    const targetAssessments = [...byTarget.values()]
        .sort((a, b) => (
            b.interceptorCount - a.interceptorCount
            || b.estimatedInterceptionChance - a.estimatedInterceptionChance
            || a.targetTerritoryId.localeCompare(b.targetTerritoryId)
        ))
        .slice(0, 6);

    const selectedTargetAssessment = selectedTargetId
        ? assessTarget(selectedTargetId, selectedWeaponType)
        : (targetAssessments[0] ?? null);

    const maxInterceptChance = targetAssessments.reduce(
        (max, item) => Math.max(max, item.estimatedInterceptionChance || 0),
        0,
    );

    const STRATEGIC_EVENT_TYPES = new Set(['missile_launched', 'missile_intercepted', 'strategic_impact']);
    const combatRecent = Array.isArray(sandbox.combatEvents?.recent) ? sandbox.combatEvents.recent : [];
    const recentEvents = combatRecent
        .filter((ev) => ev && STRATEGIC_EVENT_TYPES.has(ev.type))
        .slice(-6)
        .reverse()
        .slice(0, 4)
        .map((ev, idx) => ({
            id: ev.id || `strat-ev:${ev.type}:${ev.occurredAtMs ?? ev.at ?? idx}`,
            type: ev.type,
            label: translateUi(language, `strategic.event.${ev.type}`, {}, ev.type),
            targetTerritoryId: ev.territoryId ?? ev.targetTerritoryId ?? null,
            targetName: territories[ev.territoryId ?? ev.targetTerritoryId]?.name
                ?? ev.territoryId
                ?? ev.targetTerritoryId
                ?? '',
            occurredAtMs: ev.occurredAtMs ?? ev.at ?? 0,
        }));

    return {
        launchers: {
            total: ownedLaunchers.length,
            ready,
            busy,
            emptyStockpile,
            silos,
            mobile,
        },
        stockpile: {
            totalMissiles,
            missileAmmunition: ammoStockpile,
        },
        availableWeapons,
        targetAssessments,
        selectedTargetAssessment,
        maxInterceptChance,
        recentEvents,
    };
}
