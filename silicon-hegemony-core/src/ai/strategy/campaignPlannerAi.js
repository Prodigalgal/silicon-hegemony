/**
 * @file campaignPlannerAi.js
 * @description L2 本地智能参谋部多阶段战役规划器（轻量 HTN 状态机 + 跨时代非对称作战学说）：
 * - 摆脱单一"见敌就 A 上去"的短视逻辑，为每个本地 AI 势力维护持久化战役阶段：
 *   PREPARE（战备集结）→ FEINT_AND_PIN（声东击西牵制）→ MAIN_STRIKE（主力钳击突破）→ EXPLOIT_REBUILD（扩大战果与固守整补）；
 * - 跨时代非对称学说（ASYMMETRIC_GUERRILLA）：
 *   当敌我时代差 >= 2（如原始/古典遭遇现代装甲与火炮），严禁冷兵器正面送头，
 *   改为死守山口咽喉工事 + 专挑敌方无防备后勤农庄/仓库实施游击袭扰，同时加速冲刺时代里程碑！
 */

import { WORLD_SITE_KINDS } from '../../game/sovereignty/worldSiteCatalog.js';
import { SANDBOX_POSTURES } from './sandboxStrategicAi.js';

export const CAMPAIGN_PHASES = Object.freeze({
    IDLE: 'IDLE',
    PREPARE: 'PREPARE',
    FEINT_AND_PIN: 'FEINT_AND_PIN',
    MAIN_STRIKE: 'MAIN_STRIKE',
    EXPLOIT_REBUILD: 'EXPLOIT_REBUILD',
    ASYMMETRIC_GUERRILLA: 'ASYMMETRIC_GUERRILLA',
});

const PHASE_LABEL_ZH = Object.freeze({
    [CAMPAIGN_PHASES.IDLE]: '常态戒备',
    [CAMPAIGN_PHASES.PREPARE]: '战备集结',
    [CAMPAIGN_PHASES.FEINT_AND_PIN]: '声东击西',
    [CAMPAIGN_PHASES.MAIN_STRIKE]: '主力突击',
    [CAMPAIGN_PHASES.EXPLOIT_REBUILD]: '扩张固防',
    [CAMPAIGN_PHASES.ASYMMETRIC_GUERRILLA]: '非对称游击',
});

export function getCampaignPhaseLabelZh(phase) {
    return PHASE_LABEL_ZH[phase] || '常态戒备';
}

export function getFactionCampaignPlan(sim, factionId) {
    if (!sim?._campaignPlanByFaction || !factionId) return null;
    return sim._campaignPlanByFaction.get(factionId) || null;
}

/**
 * 评估目标势力是否处于严重跨时代劣势（敌方主力领先 2 个及以上时代，或敌方已进入火炮装甲时代而我方仍处冷兵器）。
 */
export function evaluateEraAsymmetry(sit) {
    if (!sit || !Array.isArray(sit.warEnemies) || sit.warEnemies.length === 0) {
        return { isOutclassed: false, maxEraGap: 0, strongestEnemyEra: sit?.eraIndex ?? 0 };
    }
    const ownEra = Number(sit.eraIndex) || 0;
    let maxEraGap = 0;
    let strongestEnemyEra = ownEra;
    for (let i = 0; i < sit.warEnemies.length; i += 1) {
        const enemyEra = Number(sit.warEnemies[i].eraIndex ?? ownEra);
        if (enemyEra > strongestEnemyEra) strongestEnemyEra = enemyEra;
        const gap = enemyEra - ownEra;
        if (gap > maxEraGap) maxEraGap = gap;
    }
    const isOutclassed = maxEraGap >= 2 || (ownEra <= 1 && strongestEnemyEra >= 3);
    return { isOutclassed, maxEraGap, strongestEnemyEra };
}

/**
 * 为单个 AI 势力推进 HTN 多阶段战役规划，返回结构化战役计划供 tacticalDoctrineCoordinator 执行。
 */
export function planFactionCampaign(sim, state, factionId, sit, summary, preOwnCorps = null) {
    if (!sim || !state || !factionId || !sit) return null;
    const nowSec = Number(sim.simTimeSec) || 0;
    const ownCorps = preOwnCorps || (summary?.corps || []).filter((c) => c.factionId === factionId);
    const activeAssaults = [];
    for (let i = 0; i < ownCorps.length; i += 1) {
        const c = ownCorps[i];
        if (c.orderType === 'assault' && (c.state === 'rallying' || c.state === 'advancing' || c.state === 'engaging')) {
            activeAssaults.push(c);
        }
    }
    const fTotals = summary?.factionTotals?.[factionId] || { regulars: 0, loose: 0 };

    let plan = sim._campaignPlanByFaction.get(factionId);
    if (!plan) {
        plan = {
            factionId,
            phase: CAMPAIGN_PHASES.IDLE,
            phaseEnteredSec: nowSec,
            primaryTarget: null,
            feintTarget: null,
            guerrillaTarget: null,
            chokepointPos: null,
            _chokeKey: '',
            eraGap: 0,
            avoidFrontalArmor: false,
            feintDispatched: false,
            mainStrikeDispatched: false,
            doctrineNote: '常态防务整备',
        };
        sim._campaignPlanByFaction.set(factionId, plan);
    }

    const asymmetry = evaluateEraAsymmetry(sit);
    plan.eraGap = asymmetry.maxEraGap;
    plan.avoidFrontalArmor = asymmetry.isOutclassed;

    // 计算朝向最近强敌的山口咽喉防守位（修复传参并按锚点+敌方位键缓存，消除每 1.5s 750 格全扫！）
    const rivalPos = sit.homelandThreats?.[0]?.pos || sit.nearestRival?.nearestCityPos || null;
    if (rivalPos && sim.influenceField && typeof sim.influenceField.findBestChokepointNear === 'function') {
        const chokeKey = `${sit.primaryAnchor[0]}|${sit.primaryAnchor[1]}|${rivalPos[0]}|${rivalPos[1]}`;
        if (plan._chokeKey !== chokeKey) {
            plan._chokeKey = chokeKey;
            const choke = sim.influenceField.findBestChokepointNear(
                sit.primaryAnchor[0],
                sit.primaryAnchor[1],
                rivalPos[0],
                rivalPos[1],
            );
            plan.chokepointPos = choke
                ? [Math.round(choke[0] * 10000) * 0.0001, Math.round(choke[1] * 10000) * 0.0001]
                : null;
        }
    }

    // 和平期归位 IDLE
    if (!sit.warEnemies || sit.warEnemies.length === 0) {
        plan.phase = CAMPAIGN_PHASES.IDLE;
        plan.primaryTarget = null;
        plan.feintTarget = null;
        plan.guerrillaTarget = null;
        plan.feintDispatched = false;
        plan.mainStrikeDispatched = false;
        plan.doctrineNote = '和平建设与时代演进冲刺';
        return plan;
    }

    if (sit.posture !== SANDBOX_POSTURES.WAR_OFFENSE && sit.posture !== SANDBOX_POSTURES.COUNTER_ATTACK) {
        if (plan.phase !== CAMPAIGN_PHASES.PREPARE) plan.phaseEnteredSec = nowSec;
        plan.phase = CAMPAIGN_PHASES.PREPARE;
        plan.primaryTarget = null;
        plan.feintTarget = null;
        plan.guerrillaTarget = null;
        plan.feintDispatched = false;
        plan.mainStrikeDispatched = false;
        plan.doctrineNote = '保卫本土，积蓄预备队与弹药';
        return plan;
    }

    const targets = sit.priorityTargets || [];
    const warPowerRatio = sit.warPowerRatio ?? sit.bestWarRatio;
    const elapsed = nowSec - plan.phaseEnteredSec;

    // 分支 A：跨时代代差非对称作战学说（避免原始/古典单位正面撞现代坦克送死）
    const unverifiedEraAdvantage = asymmetry.isOutclassed && sit.warEnemies.some((enemy) =>
        enemy.eraIndex - sit.eraIndex >= 2 && ['estimate', 'last_seen'].includes(enemy.forceIntel?.source));
    if (asymmetry.isOutclassed && (warPowerRatio < 1.35 || unverifiedEraAdvantage)) {
        if (plan.phase !== CAMPAIGN_PHASES.ASYMMETRIC_GUERRILLA) {
            plan.phase = CAMPAIGN_PHASES.ASYMMETRIC_GUERRILLA;
            plan.phaseEnteredSec = nowSec;
            plan.feintDispatched = false;
            plan.mainStrikeDispatched = false;
        }
        // 优先考虑后勤目标，并避开已发现重兵把守的区域。
        const rearRaid = targets.find((t) => (
            (t.nearbyEnemyUnits === null || t.nearbyEnemyUnits <= 4)
            && (
                t.kind === WORLD_SITE_KINDS.FARMSTEAD
                || t.kind === WORLD_SITE_KINDS.GRANARY
                || t.kind === WORLD_SITE_KINDS.MATERIAL_WAREHOUSE
                || t.kind === WORLD_SITE_KINDS.SUPPLY_DEPOT
                || t.kind === WORLD_SITE_KINDS.CIVILIAN_FACTORY
                || t.kind === WORLD_SITE_KINDS.AMMO_DEPOT
            )
        )) || targets.find((t) => t.defenseIntel === 'observed' && t.nearbyEnemyUnits <= 4) || null;
        plan.guerrillaTarget = rearRaid;
        plan.primaryTarget = rearRaid;
        plan.feintTarget = null;
        plan.doctrineNote = rearRaid
            ? `代差落后 ${asymmetry.maxEraGap} 级，死守山口避开正面装甲并游击袭扰${rearRaid.name}`
            : `代差落后 ${asymmetry.maxEraGap} 级，据守山口要塞避免正面硬拼，全速追赶时代科技`;
        return plan;
    }

    // 分支 B：势均力敌或占优时的标准 4 阶段 HTN 战役循环
    const primary = targets[0] || null;
    const secondary = primary
        ? (targets.find((t) => (
            t.siteId !== primary.siteId
            && Math.hypot(t.pos[0] - primary.pos[0], t.pos[1] - primary.pos[1]) >= 0.062
        )) || null)
        : null;
    plan.primaryTarget = primary;
    plan.feintTarget = secondary;
    plan.guerrillaTarget = null;

    if (plan.phase === CAMPAIGN_PHASES.IDLE || plan.phase === CAMPAIGN_PHASES.ASYMMETRIC_GUERRILLA) {
        plan.phase = CAMPAIGN_PHASES.PREPARE;
        plan.phaseEnteredSec = nowSec;
        plan.feintDispatched = false;
        plan.mainStrikeDispatched = false;
    }

    if (plan.phase === CAMPAIGN_PHASES.PREPARE) {
        plan.doctrineNote = primary ? `集结兵力筹划进攻${primary.name}` : '集结兵力等待战机';
        if ((fTotals.loose || 0) >= 12 && primary) {
            if (secondary && (fTotals.loose || 0) >= 16 && warPowerRatio >= 1.05) {
                plan.phase = CAMPAIGN_PHASES.FEINT_AND_PIN;
                plan.phaseEnteredSec = nowSec;
                plan.feintDispatched = false;
                plan.mainStrikeDispatched = false;
                plan.doctrineNote = `先遣佯攻${secondary.name}牵制敌军，为主力创造破口`;
            } else {
                plan.phase = CAMPAIGN_PHASES.MAIN_STRIKE;
                plan.phaseEnteredSec = nowSec;
                plan.mainStrikeDispatched = false;
                plan.doctrineNote = `集中主力直插核心目标${primary.name}`;
            }
        }
    } else if (plan.phase === CAMPAIGN_PHASES.FEINT_AND_PIN) {
        plan.doctrineNote = secondary
            ? `声东击西牵制${secondary.name}，待机投入主力突击${primary?.name || '目标'}`
            : `转向主力突击${primary?.name || '目标'}`;
        if (!secondary || (plan.feintDispatched && elapsed >= 5.5) || elapsed >= 9.0) {
            plan.phase = CAMPAIGN_PHASES.MAIN_STRIKE;
            plan.phaseEnteredSec = nowSec;
            plan.mainStrikeDispatched = false;
        }
    } else if (plan.phase === CAMPAIGN_PHASES.MAIN_STRIKE) {
        plan.doctrineNote = primary ? `主力总攻${primary.name}` : '巩固战线';
        if ((plan.mainStrikeDispatched && elapsed >= 16.0 && activeAssaults.length === 0) || elapsed >= 26.0) {
            plan.phase = CAMPAIGN_PHASES.EXPLOIT_REBUILD;
            plan.phaseEnteredSec = nowSec;
        }
    } else if (plan.phase === CAMPAIGN_PHASES.EXPLOIT_REBUILD) {
        plan.doctrineNote = '扩大战果、补给休整并构筑新防线';
        if (elapsed >= 8.0) {
            plan.phase = CAMPAIGN_PHASES.PREPARE;
            plan.phaseEnteredSec = nowSec;
            plan.feintDispatched = false;
            plan.mainStrikeDispatched = false;
        }
    }

    return plan;
}
