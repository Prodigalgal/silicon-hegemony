/**
 * @file eraProgressionSystem.js
 * @description 各势力独立、全自动自然演进引擎（WorldBox 风格）：
 * - 时代晋升须先完成至少 20 项本时代科研策略，同时满足人口、建筑、产值与时代沉淀门槛；
 * - 下一时代允许预研，成果和奖励在进入所属时代时生效。
 * - 晋升瞬间：首都爆发金色冲天光环、推送高优世界事件与地图战报气泡、刷新 worldSites.revision 以切换 3D 时代建筑模型！
 */

import { isComputeEraActive } from './eras/eraIndex.js';
import { readFactionLivingPeople } from './sandboxRations.js';
import { computeFactionShortageEffects } from './resourceShortageEffects.js';
import { formatCivicPrerequisiteError, getCivicConstructionStatus, getCivicResearchFacilityStatus,
    hasCivicConstructionRequirements } from './civicPrerequisites.js';
import { shouldPlanFactionLocally } from '../ai/policy/aiControlSwitches.js';
import {
    ERA_CATALOG,
    ERA_IDS,
    ERA_ORDER,
    MAX_ERA_INDEX,
    getEraDefinition,
    getEraStrategicPlanById,
    getEraStrategicPlans,
    normalizeEraId,
    resolveEraIndex,
} from './eraCatalog.js';
import { ERA_ADVANCE_PLAN_COUNT, ERA_PLAN_RESEARCH_SPEED_SCALE, getEraProjectEfficiency } from './eraResearchCatalog.js';
import { WORLD_SITE_KINDS } from './sovereignty/worldSiteCatalog.js';
import { queueWorldEvent } from '../engine/realtime/realtimeWorldEvents.js';
import { BROADCAST_CATEGORIES, recordBroadcastBubble } from './broadcastBubbles.js';
import { IMPACT_KINDS } from './battlefield/projectilePool.js';
import { UNIT_INTENT_KINDS } from './battlefield/battlefieldCatalog.js';
import { refitBattlefieldUnit } from './battlefield/unitEraRefit.js';

export function createInitialEraPlansState(eraIndex = 0) {
    return {
        eraIndex,
        activePlanId: getEraStrategicPlans(eraIndex)[0]?.id ?? null,
        completedIds: [],
        progressById: {},
        lastTickAtMs: 0,
    };
}

function getCompletedPlans(plans, eraIndex) {
    const recorded = new Set();
    for (const id of Array.isArray(plans?.completedIds) ? plans.completedIds : []) {
        const plan = getEraStrategicPlanById(id);
        if (!plan || !getEraProjectEfficiency(eraIndex, plan)) continue;
        const progress = plans.progressById?.[id];
        // 旧存档仅写入完成 ID 时按已经结算处理。
        if (progress == null || (Number.isFinite(progress) && progress >= plan.cost)) {
            recorded.add(id);
        }
    }
    const result = new Set();
    // 目录按前置顺序排列，存档中的完成记录也须满足同一棵树。
    for (const index of [eraIndex, eraIndex + 1]) {
        if (index > MAX_ERA_INDEX) break;
        for (const plan of getEraStrategicPlans(index)) {
            if (recorded.has(plan.id) && hasPlanPrerequisites(plan, result)) result.add(plan.id);
        }
    }
    return result;
}

function hasPlanPrerequisites(plan, completed) {
    return plan.prerequisites.every((id) => completed.has(id));
}

function nextCurrentEraPlan(eraIndex, completed, isEligible = () => true) {
    return getEraStrategicPlans(eraIndex).find((plan) => (
        !completed.has(plan.id) && hasPlanPrerequisites(plan, completed) && isEligible(plan)
    ))?.id ?? null;
}

function normalizeEraPlans(eraIndex, source, nowMs) {
    const completed = getCompletedPlans(source, eraIndex);
    const progressById = {};
    for (const [id, progress] of Object.entries(source?.progressById ?? {})) {
        const plan = getEraStrategicPlanById(id);
        if (plan && progress > 0 && Number.isFinite(progress) && getEraProjectEfficiency(eraIndex, plan)) {
            progressById[id] = Math.min(plan.cost, progress);
        }
    }
    for (const id of completed) progressById[id] = getEraStrategicPlanById(id).cost;
    const active = getEraStrategicPlanById(source?.activePlanId);
    const activePlanId = active && getEraProjectEfficiency(eraIndex, active)
        && !completed.has(active.id) && hasPlanPrerequisites(active, completed)
        ? active.id
        : nextCurrentEraPlan(eraIndex, completed);
    return { eraIndex, activePlanId, completedIds: [...completed], progressById, lastTickAtMs: nowMs,
        ...(activePlanId === source?.activePlanId && source?.activePlanExplicit ? { activePlanExplicit: true } : {}),
        ...(activePlanId === source?.activePlanId && source?.activePlanOrigin === 'civic_support'
            ? { activePlanOrigin: source.activePlanOrigin } : {}),
        ...(activePlanId === source?.activePlanId && source?.activePlanPhase === 'waiting_prerequisites'
            ? { activePlanPhase: source.activePlanPhase } : {}) };
}

export function ensureFactionEraPlans(faction, nowMs = 0) {
    const era = faction?.era;
    const eraIndex = resolveEraIndex(era?.index, 3);
    const current = era?.plans;
    const plans = normalizeEraPlans(eraIndex, current, Number.isFinite(current?.lastTickAtMs) ? current.lastTickAtMs : nowMs);
    if (era && !Object.isFrozen(faction) && !Object.isFrozen(era)) era.plans = plans;
    return plans;
}

/** 玩家与 AI 通过同一入口选择本时代策略或下一时代的预研策略。 */
export function selectFactionEraPlan(state, factionId, planId) {
    const rawFaction = state?.factions?.[factionId];
    if (!rawFaction) return { ok: false, error: '势力不存在' };
    const faction = Object.isFrozen(rawFaction)
        ? (state.factions[factionId] = { ...rawFaction })
        : rawFaction;
    if (faction.era && Object.isFrozen(faction.era)) {
        faction.era = { ...faction.era };
    }
    const era = ensureFactionEraState(faction, normalizeEraId(state?.startLocationConfig?.startingEra, ERA_IDS.MODERN), state?.simulationTimeMs || 0);
    const plans = era.plans;
    const target = getEraStrategicPlanById(planId);
    const efficiency = target ? getEraProjectEfficiency(era.index, target) : 0;
    if (target && era.index < (target.minResearchEra ?? 0)) {
        const required = getEraDefinition(target.minResearchEra);
        return { ok: false, code: 'research_era_required', error: `需进入${required.zh}才能研发该项目。`,
            errorEn: `Research starts in the ${required.en}.` };
    }
    if (!efficiency) return { ok: false, code: 'era_out_of_range', error: '只能选择本时代或下一时代的科研策略' };
    const completed = new Set(plans.completedIds);
    if (completed.has(planId)) return { ok: false, code: 'completed', error: '该科研策略已完成' };
    if (!hasPlanPrerequisites(target, completed)) {
        const missing = target.prerequisites.filter((id) => !completed.has(id));
        return {
            ok: false,
            code: 'missing_prerequisites',
            missingPrerequisites: missing,
            error: `尚未完成前置策略：${missing.map((id) => getEraStrategicPlanById(id).zh).join('、')}`,
        };
    }
    const facilities = getCivicResearchFacilityStatus(state, factionId, planId);
    if (!facilities.ready) return { ok: false, code: 'missing_facilities', missingFacilities: facilities.missing,
        error: formatCivicPrerequisiteError(facilities.missing) };
    plans.activePlanId = planId;
    plans.activePlanExplicit = true;
    delete plans.activePlanOrigin;
    delete plans.activePlanPhase;
    return { ok: true, activePlanId: planId, plan: target, efficiency };
}

function applyEraPlanReward(faction, plan) {
    const history = faction.industryResearchIds ?? [];
    if (!history.includes(plan.id)) faction.industryResearchIds = [...history, plan.id];
    const bonus = plan.bonus;
    if (bonus.treasuryBonus) {
        faction.money = Math.round((Number(faction.money) || 0) + bonus.treasuryBonus);
    }
    if (bonus.attackBonus) {
        const awarded = Number(faction.eraPlanAttackBonus) || 0;
        const increase = Math.min(bonus.attackBonus, Math.max(0, 0.45 - awarded));
        faction.eraPlanAttackBonus = Math.min(0.45, Number((awarded + increase).toFixed(3)));
        faction.attack_bonus = Number(((Number(faction.attack_bonus) || 0) + increase).toFixed(3));
    }
    if (bonus.researchSpeed) {
        const speed = Math.max(0, Number(faction.eraPlanSpeedBonus) || 0);
        faction.eraPlanSpeedBonus = Math.max(speed, Math.min(0.65, Number((speed + bonus.researchSpeed).toFixed(3))));
    }
    const output = bonus.economicOutput || (bonus.gdpMult ? Math.round(plan.cost * 1.4) : 0);
    if (output > 0) {
        faction.eraPlanEconomicOutput = (Number(faction.eraPlanEconomicOutput) || 0) + output;
    }
}

function civicBootstrapPlans(state, sim, factionId, eraIndex) {
    if (!state.pixelSandboxEnabled) return [];
    const active = [...(sim?.autonomyGoals?.values() ?? [])].filter(goal =>
        goal.factionId === factionId && goal.kind === 'build_structures'
        && (goal.status === 'active' || goal.status === 'blocked') && hasCivicConstructionRequirements(goal.siteKind))
        .sort((a, b) => Number(b.source === 'player') - Number(a.source === 'player')
            || (b.priority ?? 0) - (a.priority ?? 0) || a.id.localeCompare(b.id));
    // The active goal publishes authoritative missing facilities. Check
    // their licenses again here; don't trust a stale goal snapshot.
    const targets = new Set();
    const add = (kind, regionId) => {
        const site = getCivicConstructionStatus(state, factionId, kind, eraIndex, regionId);
        for (const row of site.missing) {
            if (row.type === 'research_any') for (const id of row.ids) targets.add(id);
        }
    };
    for (const goal of active) {
        if (goal.siteKind === WORLD_SITE_KINDS.RAIL_WORKS) {
            for (const regionId of goal.regionIds) if (state.territories?.[regionId]?.owner === factionId) add(goal.siteKind, regionId);
        }
        for (const row of goal.missingPrerequisites ?? []) {
            if (row.type === 'facility' && row.status === 'missing'
                && row.regionId && state.territories?.[row.regionId]?.owner === factionId) add(row.id, row.regionId);
        }
    }
    if (shouldPlanFactionLocally(state, factionId)) {
        const location = getCivicResearchFacilityStatus(state, factionId, 'civic_materials_standards');
        if (location.regionId && location.missing.length === 1 && location.missing[0].id === WORLD_SITE_KINDS.MASONRY_KILN
            && location.missing[0].status === 'missing') add(WORLD_SITE_KINDS.MASONRY_KILN, location.regionId);
    }
    return [...targets];
}

function nextCivicEraPlan(eraIdx, completed, targets, facilitiesReady) {
    function next(id, visited) {
        if (completed.has(id) || visited.has(id)) return null;
        visited.add(id);
        const plan = getEraStrategicPlanById(id);
        if (!plan || plan.eraIndex !== eraIdx || !facilitiesReady(plan)) return null;
        if (hasPlanPrerequisites(plan, completed)) return plan.id;
        for (const prerequisite of plan.prerequisites) {
            const ready = next(prerequisite, visited);
            if (ready) return ready;
        }
        return null;
    }
    for (const id of targets) {
        const ready = next(id, new Set());
        if (ready) return ready;
    }
    return null;
}

function resolveResearchPopulation(state, simulation, faction) {
    if (state.pixelSandboxEnabled) {
        return readFactionLivingPeople(state, simulation, faction.id) ?? simulation?.countFactionUnits?.(faction.id) ?? 0;
    }
    return simulation?.countFactionUnits?.(faction.id) ?? Math.round((Number(faction.totalPopulation) || 0) / 15000);
}

/** 按统一的模拟时间推进当前研究，完成时将该步剩余时间交给下一项。 */
function advanceFactionEraPlanProgress(state, bfSim, factionId, dtSec) {
    const faction = state?.factions?.[factionId];
    if (!faction || Object.isFrozen(faction) || !faction.era || Object.isFrozen(faction.era)) return null;
    const eraIdx = resolveEraIndex(faction.era.index, 3);
    const nowMs = Number(state?.simulationTimeMs) || 0;
    const plans = faction.era.plans;
    const popUnits = resolveResearchPopulation(state, bfSim, faction);
    let opSites = 0;
    const sitesById = state?.worldSites?.byId || null;
    if (sitesById) {
        for (const sid in sitesById) {
            if (!Object.hasOwn(sitesById, sid)) continue;
            const s = sitesById[sid];
            if (s && s.ownerFactionId === factionId && s.status !== 'ruined' && s.status !== 'constructing') {
                opSites += 1;
            }
        }
    }
    const compBonus = isComputeEraActive(faction) ? Math.max(0, Math.min(0.45, (Number(faction.computing_power) || 0) / 280)) : 0;
    const siteScale = Math.min(0.65, opSites * 0.028);
    const popScale = Math.min(0.45, popUnits * 0.006);
    const baseRate = 3.10 + eraIdx * 0.75;
    const completed = new Set(plans.completedIds);
    let secondsLeft = dtSec;
    plans.lastTickAtMs = nowMs;

    const facilitiesReady = plan => getCivicResearchFacilityStatus(state, factionId, plan.id).ready;
    const supportTargets = civicBootstrapPlans(state, bfSim, factionId, eraIdx);
    const selectAutomaticPlan = (fallback = true) => {
        const preferred = nextCivicEraPlan(eraIdx, completed, supportTargets, facilitiesReady);
        if (preferred) {
            plans.activePlanId = preferred;
            plans.activePlanOrigin = 'civic_support';
        } else if (fallback) {
            delete plans.activePlanOrigin;
            plans.activePlanId = nextCurrentEraPlan(eraIdx, completed, facilitiesReady) ?? nextCurrentEraPlan(eraIdx, completed);
        }
    };
    if (!plans.activePlanExplicit && !(plans.progressById[plans.activePlanId] > 0)) {
        selectAutomaticPlan(!plans.activePlanId || plans.activePlanOrigin === 'civic_support');
    }
    while (plans.activePlanId && secondsLeft > 0) {
        const activePlan = getEraStrategicPlanById(plans.activePlanId);
        if (!facilitiesReady(activePlan)) {
            // Don't stop the default era queue on an unstarted elective item.
            // Explicit selections and credited work always keep their slot.
            if (!plans.activePlanExplicit && !(plans.progressById[activePlan.id] > 0)) {
                const fallback = nextCurrentEraPlan(eraIdx, completed, facilitiesReady);
                if (fallback) { delete plans.activePlanOrigin; plans.activePlanId = fallback; continue; }
            }
            plans.activePlanPhase = 'waiting_prerequisites';
            break;
        }
        delete plans.activePlanPhase;
        const efficiency = getEraProjectEfficiency(eraIdx, activePlan);
        const speedBonus = Math.max(0, Math.min(0.65, Number(faction.eraPlanSpeedBonus) || 0));
        const techResearchBonus = Math.max(0, Math.min(0.50, Number(faction.technology?.modifiers?.researchOutput) || 0));
        const { researchShortageMult } = computeFactionShortageEffects(state, factionId);
        const rate = baseRate * (1 + siteScale + popScale + compBonus + speedBonus + techResearchBonus)
            * efficiency * researchShortageMult * ERA_PLAN_RESEARCH_SPEED_SCALE;
        const progress = plans.progressById[activePlan.id] ?? 0;
        const secondsToFinish = (activePlan.cost - progress) / rate;
        if (secondsLeft < secondsToFinish) {
            plans.progressById[activePlan.id] = progress + secondsLeft * rate;
            break;
        }

        secondsLeft -= secondsToFinish;
        plans.progressById[activePlan.id] = activePlan.cost;
        plans.completedIds.push(activePlan.id);
        completed.add(activePlan.id);
        if (activePlan.eraIndex === eraIdx) applyEraPlanReward(faction, activePlan);
        delete plans.activePlanExplicit;
        selectAutomaticPlan();
        if (state.realtime) {
            const owningEra = getEraDefinition(activePlan.eraIndex);
            queueWorldEvent(state, {
                category: 'tech',
                severity: 'notice',
                factionIds: [factionId],
                dedupeKey: `era_plan_done:${factionId}:${activePlan.id}`,
                watchPriority: 68,
                title: `${efficiency < 1 ? '超前策略研究' : '策略研究'}完成：${activePlan.zh}`,
                summary: `${faction.name || factionId} 完成${owningEra.zh}时代策略。${efficiency < 1 ? '成果将在进入该时代时生效。' : ''}`,
            });
        }
    }
}

export function createInitialFactionEraState(startingEra = ERA_IDS.MODERN, enteredAtMs = 0) {
    const id = normalizeEraId(startingEra, ERA_IDS.MODERN);
    const index = resolveEraIndex(id, 3);
    const nextEraId = index < MAX_ERA_INDEX ? ERA_ORDER[index + 1] : null;
    const unlockedAtMsByEra = {};
    for (let e = 0; e <= index; e += 1) {
        unlockedAtMsByEra[e] = enteredAtMs;
    }
    return {
        index,
        id,
        enteredAtMs,
        progress: index >= MAX_ERA_INDEX ? 1 : 0,
        nextEraId,
        milestones: null,
        plans: createInitialEraPlansState(index),
        unlockedAtMsByEra,
    };
}

export function ensureFactionEraState(faction, fallbackEra = ERA_IDS.MODERN, nowMs = 0) {
    if (!faction || Object.isFrozen(faction)) return faction?.era || createInitialFactionEraState(fallbackEra, nowMs);
    if (!faction.era || !Number.isFinite(faction.era.index)) {
        faction.era = createInitialFactionEraState(fallbackEra, nowMs);
    } else {
        const clamped = resolveEraIndex(faction.era.index, 3);
        faction.era.index = clamped;
        faction.era.id = ERA_ORDER[clamped];
        faction.era.nextEraId = clamped < MAX_ERA_INDEX ? ERA_ORDER[clamped + 1] : null;
        ensureFactionEraPlans(faction, nowMs);
    }
    return faction.era;
}

export function ensureAllFactionsEraState(state) {
    if (!state?.factions) return;
    const defaultEra = normalizeEraId(state.startLocationConfig?.startingEra, ERA_IDS.MODERN);
    const nowMs = Number(state.simulationTimeMs) || 0;
    for (const fid in state.factions) {
        if (!Object.hasOwn(state.factions, fid)) continue;
        ensureFactionEraState(state.factions[fid], defaultEra, nowMs);
    }
}

function countFactionResearchedTechs(faction) {
    const unlocked = faction?.technology?.completed ?? faction?.technology?.unlocked;
    if (Array.isArray(unlocked)) return unlocked.length;
    if (unlocked && typeof unlocked === 'object') return Object.keys(unlocked).length;
    return 0;
}

/**
 * 评估单个势力距离下一时代的研究、建设与社会发展门槛。
 */
export function evaluateFactionEraMilestones(state, bfSim, factionId) {
    const faction = state?.factions?.[factionId];
    if (!faction) return null;
    const curIndex = resolveEraIndex(faction.era?.index, 3);
    const curDef = getEraDefinition(curIndex);
    const req = curDef.nextRequirements;

    if (!req || curIndex >= MAX_ERA_INDEX) {
        return {
            eraIndex: MAX_ERA_INDEX,
            eraId: ERA_IDS.SILICON,
            nextEraId: null,
            progress: 1,
            readyToAdvance: false,
            milestones: {
                population: { cur: 1, req: 1, ratio: 1, met: true },
                buildings: { cur: 1, req: 1, ratio: 1, met: true, keyBuildingMet: true },
                economy: { cur: 1, req: 1, ratio: 1, met: true },
                maturity: { cur: 1, req: 1, ratio: 1, met: true },
            },
        };
    }

    // 1. 活体人口与社会单位规模（兼容无 pixelSandbox 时按宏观领地人口折算）
    const popUnits = resolveResearchPopulation(state, bfSim, faction);

    // 2. 运营建筑与群众自垦耕地数（+ 时代关键设施检查）
    let operationalSites = 0;
    const ownedKindSet = new Set();
    const sitesById = state?.worldSites?.byId || null;
    if (state.pixelSandboxEnabled && sitesById) {
        for (const sid in sitesById) {
            if (!Object.hasOwn(sitesById, sid)) continue;
            const s = sitesById[sid];
            if (!s || s.ownerFactionId !== factionId) continue;
            if (s.status === 'ruined' || s.status === 'constructing') continue;
            operationalSites += 1;
            ownedKindSet.add(s.kind);
        }
    } else if (state?.territories) {
        // 兼容非 worldSites 场景
        Object.values(state.territories).forEach((t) => {
            if (!t || t.owner !== factionId) return;
            operationalSites += 1
                + (Number(t.factories) || 0)
                + (Number(t.civilian_factories) || 0)
                + (Number(t.supply_depots) || 0)
                + (Number(t.fort_level) || 0);
            if ((Number(t.factories) || 0) > 0) ownedKindSet.add(WORLD_SITE_KINDS.MILITARY_FACTORY);
            if ((Number(t.civilian_factories) || 0) > 0) ownedKindSet.add(WORLD_SITE_KINDS.CIVILIAN_FACTORY);
            if ((Number(t.airbases) || 0) > 0) ownedKindSet.add(WORLD_SITE_KINDS.AIRBASE);
            if (t.is_capital || (Number(t.barracks ?? t.facilities?.barracks) || 0) > 0) ownedKindSet.add(WORLD_SITE_KINDS.BARRACKS);
        });
    }

    const reqKinds = Array.isArray(req.requiredSiteKinds) ? req.requiredSiteKinds : [];
    let keyBuildingMet = true;
    if (reqKinds.length > 0) {
        keyBuildingMet = req.anyRequiredSiteKinds
            ? reqKinds.some((k) => ownedKindSet.has(k))
            : reqKinds.every((k) => ownedKindSet.has(k));
    }

    // 3. 累计产值与科技实力（真实农耕交粮 GDP + 工人交付 + 建成设施/开垦耕地 + 算力与科研折算，不靠开局初始国库白嫖升级！）
    const socStats = bfSim?.societyStats?.[factionId] || null;
    const gdpGenerated = Number(socStats?.gdpGenerated) || 0;
    const deliveriesScore = (Number(socStats?.workerDeliveries) || 0) * 18
        + (Number(socStats?.sitesBuilt) || 0) * 45
        + (Number(socStats?.farmlandsReclaimed) || 0) * 35;
    const surplusTreasury = Math.max(0, (Number(faction.money) || 0) - 1000) * 0.35;
    const researchedTechs = countFactionResearchedTechs(faction);
    const computeContrib = curIndex >= 3
        ? Math.max(0, Number(faction.computing_power) || 0) * 6 + researchedTechs * 1400
        : 0;
    const planOutput = Number(faction.eraPlanEconomicOutput) || 0;
    const economyScore = Math.round(gdpGenerated + deliveriesScore + surplusTreasury + computeContrib + planOutput);

    // 4. 时代科研策略计划（通过多项分阶段策略研究实质拉长每个时代的演进体验！）
    const planCatalog = getEraStrategicPlans(curIndex);
    const reqPlans = Math.max(ERA_ADVANCE_PLAN_COUNT, Number(req.minCompletedPlans) || 0);
    const curPlansState = faction.era?.plans && faction.era.plans.eraIndex === curIndex
        ? faction.era.plans
        : createInitialEraPlansState(curIndex);
    const completedPlanIds = getCompletedPlans(curPlansState, curIndex);
    const completedPlansCount = planCatalog.filter((plan) => completedPlanIds.has(plan.id)).length;
    const activePlan = getEraStrategicPlanById(curPlansState.activePlanId);
    const activePlanPartial = activePlan
        ? Math.max(0, Math.min(0.99, (Number(curPlansState.progressById?.[activePlan.id]) || 0) / activePlan.cost))
        : 0;
    const planRatio = reqPlans > 0
        ? Math.min(1, (completedPlansCount + (activePlan?.eraIndex === curIndex ? activePlanPartial : 0)) / reqPlans)
        : 1;
    const plansMet = completedPlansCount >= reqPlans;

    // 5. 时代沉淀时间（实时模拟秒数；1 游戏日 = 60 秒）
    const nowMs = Number(state?.simulationTimeMs) || 0;
    const enteredAtMs = Number(faction.era?.enteredAtMs) || 0;
    const dwellSec = Math.max(0, (nowMs - enteredAtMs) / 1000);

    const popRatio = Math.min(1, popUnits / Math.max(1, req.populationUnits));
    const rawBuildRatio = Math.min(1, operationalSites / Math.max(1, req.operationalSites));
    const buildRatio = keyBuildingMet ? rawBuildRatio : Math.min(0.85, rawBuildRatio);
    const techOverrideMet = req.minResearchedTechs > 0 && researchedTechs >= req.minResearchedTechs;
    const econRatio = techOverrideMet
        ? 1
        : Math.min(1, economyScore / Math.max(1, req.economyScore));
    const matRatio = Math.min(1, dwellSec / Math.max(1, req.minDwellSec));

    const popMet = popUnits >= req.populationUnits;
    const buildMet = operationalSites >= req.operationalSites && keyBuildingMet;
    const econMet = techOverrideMet || economyScore >= req.economyScore;
    const matMet = dwellSec >= req.minDwellSec;

    const readyToAdvance = popMet && buildMet && econMet && plansMet && matMet;
    const weightedProgress = (popRatio + buildRatio + econRatio + planRatio + matRatio) * 0.20;
    const progress = readyToAdvance ? 1 : Math.min(0.99, Number(weightedProgress.toFixed(3)));

    return {
        eraIndex: curIndex,
        eraId: curDef.id,
        nextEraId: ERA_ORDER[curIndex + 1] || null,
        progress,
        readyToAdvance,
        milestones: {
            population: { cur: popUnits, req: req.populationUnits, ratio: Number(popRatio.toFixed(3)), met: popMet },
            buildings: {
                cur: operationalSites,
                req: req.operationalSites,
                ratio: Number(buildRatio.toFixed(3)),
                met: buildMet,
                keyBuildingMet,
                requiredSiteKinds: reqKinds,
            },
            economy: {
                cur: economyScore,
                req: req.economyScore,
                ratio: Number(econRatio.toFixed(3)),
                met: econMet,
                researchedTechs,
                minResearchedTechs: req.minResearchedTechs || 0,
            },
            plans: {
                cur: completedPlansCount,
                req: reqPlans,
                total: planCatalog.length,
                activePlanId: curPlansState.activePlanId || null,
                activePlanPct: Math.round(activePlanPartial * 100),
                activePlanEfficiency: activePlan ? getEraProjectEfficiency(curIndex, activePlan) : 1,
                ratio: Number(planRatio.toFixed(3)),
                met: plansMet,
            },
            maturity: {
                cur: Math.round(dwellSec),
                req: req.minDwellSec,
                curDays: Number((dwellSec / 60).toFixed(1)),
                reqDays: Math.round(req.minDwellSec / 60),
                ratio: Number(matRatio.toFixed(3)),
                met: matMet,
            },
        },
    };
}

function findFactionCapitalPlane(state, factionId) {
    const sitesById = state?.worldSites?.byId;
    if (sitesById) {
        let fallbackCity = null;
        for (const sid in sitesById) {
            if (!Object.hasOwn(sitesById, sid)) continue;
            const s = sitesById[sid];
            if (!s || s.ownerFactionId !== factionId || s.status === 'ruined') continue;
            if (s.kind === WORLD_SITE_KINDS.CITY && s.isCapital) {
                return [s.planeX, s.planeY, s.regionId || null];
            }
            if (s.kind === WORLD_SITE_KINDS.CITY && !fallbackCity) {
                fallbackCity = [s.planeX, s.planeY, s.regionId || null];
            }
        }
        if (fallbackCity) return fallbackCity;
    }
    return null;
}

/**
 * 执行指定势力的时代晋升（也可供测试/导演事件显式调用）。
 */
export function advanceFactionToEra(state, bfSim, factionId, targetEraIndex = null) {
    const faction = state?.factions?.[factionId];
    if (!faction || Object.isFrozen(faction)) return { ok: false, advanced: false };
    ensureFactionEraState(faction, normalizeEraId(state?.startLocationConfig?.startingEra, ERA_IDS.MODERN), state?.simulationTimeMs || 0);

    const prevIndex = faction.era.index;
    const nextIndex = targetEraIndex !== null && targetEraIndex !== undefined
        ? resolveEraIndex(targetEraIndex, prevIndex + 1)
        : Math.min(MAX_ERA_INDEX, prevIndex + 1);
    if (nextIndex <= prevIndex) return { ok: false, advanced: false };

    const nowMs = Number(state?.simulationTimeMs) || 0;
    const nextDef = getEraDefinition(nextIndex);
    faction.industryResearchIds = [...new Set([...(faction.industryResearchIds ?? []),
        ...[...getCompletedPlans(faction.era.plans, prevIndex)].filter((id) => getEraStrategicPlanById(id)?.eraIndex <= prevIndex)])];
    const research = normalizeEraPlans(nextIndex, faction.era.plans, nowMs);
    for (const id of research.completedIds) {
        const plan = getEraStrategicPlanById(id);
        if (plan.eraIndex === nextIndex) applyEraPlanReward(faction, plan);
    }
    const unlockedAtMsByEra = { ...(faction.era.unlockedAtMsByEra || {}) };
    for (let e = prevIndex + 1; e <= nextIndex; e += 1) {
        unlockedAtMsByEra[e] = nowMs;
    }

    faction.era = {
        index: nextIndex,
        id: nextDef.id,
        enteredAtMs: nowMs,
        progress: nextIndex >= MAX_ERA_INDEX ? 1 : 0,
        nextEraId: nextIndex < MAX_ERA_INDEX ? ERA_ORDER[nextIndex + 1] : null,
        milestones: null,
        plans: research,
        unlockedAtMsByEra,
    };
    faction.techLevel = Math.max(Number(faction.techLevel) || 0, nextIndex);

    // 时代晋升只解锁更高等级，不等于既有建筑自动升级：建筑保留自身时代等级与名称，需单独付费翻新。
    if (state.worldSites && !Object.isFrozen(state.worldSites)) {
        state.worldSites.revision = (Number(state.worldSites.revision) || 0) + 1;
    }

    // 现役单位只沿连续装备谱系换装，原有编制、军衔和战备比例跟随个体。
    const capPt = findFactionCapitalPlane(state, factionId);
    if (bfSim) {
        const fIdx = bfSim.registerFaction ? bfSim.registerFaction(factionId) : 0;
        if (bfSim._factionEraByIdx && fIdx >= 0 && fIdx < bfSim._factionEraByIdx.length) {
            bfSim._factionEraByIdx[fIdx] = nextIndex;
        }
        if (bfSim.alive && bfSim.unitEra) {
            for (let i = 0; i < bfSim.capacity; i += 1) {
                if (!bfSim.alive[i] || bfSim.factionIdx[i] !== fIdx) continue;
                const refitted = refitBattlefieldUnit(bfSim, i, nextIndex);
                if (refitted && capPt && bfSim.intentKind && bfSim.intentTimer) {
                    const d = Math.hypot(bfSim.x[i] - capPt[0], bfSim.y[i] - capPt[1]);
                    if (d < 0.065) {
                        bfSim.intentKind[i] = UNIT_INTENT_KINDS.RALLY_PROMOTE;
                        bfSim.intentTimer[i] = Math.max(bfSim.intentTimer[i], 3.2);
                    }
                }
            }
        }
        if (capPt && bfSim.projectiles?.spawnImpact) {
            bfSim.projectiles.spawnImpact({
                kind: IMPACT_KINDS.ERA_ASCEND,
                factionIdx: fIdx,
                x: capPt[0],
                y: capPt[1],
                z: 0.008,
                duration: 2.2,
                radius: 0.042,
            });
        }
        bfSim.summaryRevision = (bfSim.summaryRevision || 0) + 1;
    }

    const fName = faction.name || factionId;
    if (state.realtime) {
        queueWorldEvent(state, {
            category: 'tech',
            severity: 'important',
            factionIds: [factionId],
            territoryIds: capPt?.[2] ? [capPt[2]] : [],
            dedupeKey: `era_advance:${factionId}:${nextDef.id}`,
            watchPriority: 88,
            title: `文明跃迁：${fName} 迈入【${nextDef.zh}时代】`,
            summary: `${fName} 自然演进进入【${nextDef.zh}时代】（Era ${nextIndex}）！${nextDef.descZh}`,
        });
    }
    if (!Object.isFrozen(state)) {
        recordBroadcastBubble(state, {
            factionId,
            category: BROADCAST_CATEGORIES.STRATEGY,
            priority: 92,
            modelBadge: `ERA ${nextIndex}`,
            title: `文明跃迁 · ${nextDef.zh}`,
            text: `${fName} 已自然迈入【${nextDef.zh}时代】！既有建筑焕新升级，新时代兵种与设施全面解锁！`,
            territoryId: capPt?.[2] || null,
        });
    }

    return { ok: true, advanced: true, prevIndex, nextIndex, eraId: nextDef.id };
}

/**
 * 1 Hz 全自动文明自然演进检查入口（各势力完全独立评估与晋升）。
 */
export function stepAutonomousEraProgression(state, bfSim = null, { force = false } = {}) {
    if (!state?.factions || Object.isFrozen(state)) return [];

    const nowMs = Number(state.simulationTimeMs) || 0;
    const lastCheckMs = state.realtime?.lastEraCheckAtMs ?? -9999;
    if (!force && nowMs - lastCheckMs < 950) {
        return [];
    }
    ensureAllFactionsEraState(state);
    const elapsedPlanSec = lastCheckMs >= 0
        ? Math.max(0, Math.min(30, (nowMs - lastCheckMs) / 1000))
        : 0;
    if (state.realtime && !Object.isFrozen(state.realtime)) {
        state.realtime.lastEraCheckAtMs = nowMs;
    }

    const advancements = [];
    const factionIds = Object.keys(state.factions).sort();
    for (let i = 0; i < factionIds.length; i += 1) {
        const fid = factionIds[i];
        const faction = state.factions[fid];
        if (!faction || faction.eliminated || faction.isDefeated || Object.isFrozen(faction)) continue;
        if (elapsedPlanSec > 0) {
            advanceFactionEraPlanProgress(state, bfSim, fid, elapsedPlanSec);
        }
        const evalRes = evaluateFactionEraMilestones(state, bfSim, fid);
        if (!evalRes) continue;
        if (faction.era && !Object.isFrozen(faction.era)) {
            faction.era.progress = evalRes.progress;
            faction.era.milestones = evalRes.milestones;
            faction.era.nextEraId = evalRes.nextEraId;
        }
        if (evalRes.readyToAdvance) {
            const adv = advanceFactionToEra(state, bfSim, fid, evalRes.eraIndex + 1);
            if (adv.advanced) {
                advancements.push({ factionId: fid, ...adv });
                // 刷新新阶段的里程碑基线
                const nextEval = evaluateFactionEraMilestones(state, bfSim, fid);
                if (nextEval && faction.era && !Object.isFrozen(faction.era)) {
                    faction.era.progress = nextEval.progress;
                    faction.era.milestones = nextEval.milestones;
                    faction.era.nextEraId = nextEval.nextEraId;
                }
            }
        }
    }

    return advancements;
}
