import {
    ACTIVE_MISSION_STATUSES,
    BUILDER_ENTITY_TYPES,
    BUILDING_COST_BY_TYPE,
    COMBAT_ENTITY_TYPES,
    RECON_ENTITY_TYPES,
    buildIntentId,
    countActiveMissions,
    countIdleEntities,
    countReadyEntitiesForMission,
    getOwnedTerritories,
} from './local/localPlannerWorld.js';
import { resolveFactionPersonality } from '../policy/aiPersonalityProfiles.js';
import { buildScoredIntentCandidates, countEnemyMobileDefenders, selectSecondaryWartimeAssaultIntent } from './local/localPlannerCandidates.js';
import { clamp01, clampNumber, linearCurve, scoreConsiderations, selectWithHysteresis } from '../decisions/aiUtilityScoring.js';
import { resolveCurrentCommitment, roundUtilityNumber, summarizeUtilityBreakdown } from './local/localPlannerUtility.js';
import { TECHNOLOGY_IDS, TECHNOLOGY_PROFILES } from '../../game/technologyCatalog.js';
import {
    BUILDING_ENTITY_TYPES,
    COMMAND_INTENT_TYPES,
    ENTITY_STATES,
    MISSION_TYPES,
    UNIT_ENTITY_TYPES,
    VEHICLE_ENTITY_TYPES,
} from '../../game/totalWarSandboxSchema.js';
import { ACTION_TYPES } from '../../game/constants.js';
import { AMMUNITION_RESOURCE_TYPES, RESOURCE_TYPES } from '../../game/economyResourceCatalog.js';
import { getAdjacentTerritories } from '../../game/mapUtils.js';
import {
    DIPLOMACY_STATES,
    WAR_GOAL_TYPES,
    areFactionsAllied,
    canLaunchStrategicStrike,
    evaluateSanctionsEffects,
    normalizeWarGoalType,
    summarizeDiplomacy,
} from '../../game/diplomacySystem.js';
import { selectStrategicWeaponProfileForEntity } from '../../game/strategicWeaponCatalog.js';
import { getStrategicLauncherStockpile } from '../../game/strategicCoverage.js';
import { evaluateAreaAirDefenseCoverage } from '../../game/totalWarSandboxMissionSystem.js';
import { getFormationProfile, getFormationStance, isAirFormation, isFormationEntity, isNavalFormation } from '../../game/formations/formationCatalog.js';
import {
    getFactionDoctrineLevel,
    resolveDoctrineNextLevelCost,
    resolveRecruitGeneralCost,
} from '../../game/unifiedModifiers.js';
import { hasTacticalTileMap } from '../../game/tactical/tacticalTileState.js';
import { assessFactionStrategicSituation } from './sandboxStrategicAi.js';
import { normalizeResponseLanguage } from '../policy/responseLanguage.js';
import { chooseCoordinatedCivicStep } from './planning/civilianPriorityCoordination.js';
import { civilResearchPriority, isCurrentCivicResearchRow } from './civilResearchPriority.js';
import { getLocalPlannerCopy } from './local/localPlannerCopy.js';

export { shouldDeclareWarOnTarget } from './local/localPlannerUtility.js';
export { normalizeResponseLanguage, getLocalPlannerCopy };
export { factionHasTechnology } from './local/localPlannerWorld.js';

const HIGH_VALUE_STRATEGIC_TARGET_TYPES = new Set([
    BUILDING_ENTITY_TYPES.AIR_DEFENSE_SITE,
    BUILDING_ENTITY_TYPES.MISSILE_SILO,
    BUILDING_ENTITY_TYPES.COMMAND_CENTER,
    BUILDING_ENTITY_TYPES.MILITARY_FACTORY,
    BUILDING_ENTITY_TYPES.SERVER_NODE,
    BUILDING_ENTITY_TYPES.FORTIFICATION,
]);

const SEVERE_SHORTAGE_THRESHOLD = 0.55;
const STRIKE_MAX_ACCEPTABLE_INTERCEPT_CHANCE = 0.55;
const STRIKE_DOMESTIC_COLLAPSE_THRESHOLD = 0.75;

const RESOURCE_TO_BUILDING_HINT = Object.freeze({
    ...Object.fromEntries(AMMUNITION_RESOURCE_TYPES.map((id) => [id, 'military_factory'])),
    [RESOURCE_TYPES.FUEL]: 'supply_depot',
    [RESOURCE_TYPES.POWER]: 'civilian_factory',
    [RESOURCE_TYPES.FOOD]: 'civilian_factory',
    [RESOURCE_TYPES.MEDICINE]: 'civilian_factory',
    [RESOURCE_TYPES.INDUSTRIAL_MATERIALS]: 'civilian_factory',
    [RESOURCE_TYPES.COMPUTE]: 'server_node',
    [RESOURCE_TYPES.CHIPS]: 'server_node',
});

const RESOURCE_TO_PRODUCTION_FOCUS = Object.freeze({
    ...Object.fromEntries(AMMUNITION_RESOURCE_TYPES.map((id) => [id, 'war_supply'])),
    [RESOURCE_TYPES.FUEL]: 'war_supply',
    [RESOURCE_TYPES.FOOD]: 'civilian_welfare',
    [RESOURCE_TYPES.MEDICINE]: 'civilian_welfare',
    [RESOURCE_TYPES.COMPUTE]: 'compute_research',
    [RESOURCE_TYPES.CHIPS]: 'compute_research',
    [RESOURCE_TYPES.POWER]: 'industrial_growth',
    [RESOURCE_TYPES.INDUSTRIAL_MATERIALS]: 'industrial_growth',
});

const ALL_TRACKED_SHORTAGE_RESOURCES = Object.freeze([
    ...AMMUNITION_RESOURCE_TYPES,
    RESOURCE_TYPES.FUEL,
    RESOURCE_TYPES.POWER,
    RESOURCE_TYPES.FOOD,
    RESOURCE_TYPES.MEDICINE,
    RESOURCE_TYPES.INDUSTRIAL_MATERIALS,
    RESOURCE_TYPES.COMPUTE,
    RESOURCE_TYPES.CHIPS,
    RESOURCE_TYPES.GRAIN,
]);

/**
 * 统一汇总势力的民用与军用资源短缺、产线瓶颈与制裁压力，
 * 让建设、生产、补给、科研与进攻抑制共享同一份短缺信号。
 */
export function summarizeFactionShortageProfile(gameState, factionId) {
    return factionShortageProfile(gameState, factionId, false);
}

function factionShortageProfile(gameState, factionId, forCivicResearch) {
    const shortagesByResource = {};
    const bottleneckTerritoryIds = [];
    if (!gameState || !factionId) {
        return {
            shortagesByResource,
            bottleneckTerritoryIds,
            dominantResource: null,
            maxSeverity: 0,
            militaryShortage: 0,
            civilianShortage: 0,
            severeShortage: false,
            sanctionsDrag: 0,
            effectiveEconomicPressure: 0,
            recommendedBuildingType: null,
            recommendedProductionFocus: 'balanced',
        };
    }

    const settlementsById = gameState.totalWarSandbox?.settlements?.byId ?? {};
    const economyBySettlementId = gameState.totalWarSandbox?.economy?.bySettlementId ?? {};

    Object.keys(settlementsById).forEach((key) => {
        const settlement = settlementsById[key];
        if (!settlement?.territoryId) return;
        const territory = gameState.territories?.[settlement.territoryId];
        if (!territory || territory.owner !== factionId) return;
        if (settlement.factionId && settlement.factionId !== factionId) return;

        // Older town records can omit their embedded id. Research follows the
        // canonical map key, as civilResearchPriority does, even for those saves.
        const economyRow = economyBySettlementId[forCivicResearch ? key : settlement.id] ?? {};
        if (forCivicResearch && !isCurrentCivicResearchRow(economyRow, factionId, settlement.id ?? key, settlement.territoryId)) return;
        let settlementMax = 0;
        ALL_TRACKED_SHORTAGE_RESOURCES.forEach((resourceType) => {
            const fromSettlement = clamp01(settlement.resourceShortages?.[resourceType]?.severity);
            const fromEconomy = clamp01(economyRow.shortages?.[resourceType]?.severity);
            const severity = Math.max(fromSettlement, fromEconomy);
            if (severity > (shortagesByResource[resourceType] ?? 0)) {
                shortagesByResource[resourceType] = roundUtilityNumber(severity);
            }
            if (severity > settlementMax) {
                settlementMax = severity;
            }
        });

        const bottleneckResources = settlement.productionLineSummary?.bottleneckResources ?? [];
        if (Array.isArray(bottleneckResources)) {
            bottleneckResources.forEach((resourceType) => {
                if (typeof resourceType !== 'string') return;
                const boosted = Math.max(shortagesByResource[resourceType] ?? 0, 0.45);
                shortagesByResource[resourceType] = roundUtilityNumber(boosted);
                settlementMax = Math.max(settlementMax, boosted);
            });
        }

        if (settlementMax >= 0.25) {
            bottleneckTerritoryIds.push(settlement.territoryId);
        }
    });

    const getSeverity = (resourceType) => shortagesByResource[resourceType] ?? 0;
    const militaryShortage = roundUtilityNumber(Math.max(
        ...AMMUNITION_RESOURCE_TYPES.map((id) => getSeverity(id)),
        getSeverity(RESOURCE_TYPES.FUEL),
        getSeverity(RESOURCE_TYPES.POWER) * 0.85,
    ));
    const civilianShortage = roundUtilityNumber(Math.max(
        getSeverity(RESOURCE_TYPES.FOOD),
        getSeverity(RESOURCE_TYPES.MEDICINE),
        getSeverity(RESOURCE_TYPES.POWER),
        getSeverity(RESOURCE_TYPES.INDUSTRIAL_MATERIALS),
        getSeverity(RESOURCE_TYPES.COMPUTE),
        getSeverity(RESOURCE_TYPES.CHIPS),
        getSeverity(RESOURCE_TYPES.GRAIN) * 0.85,
    ));

    let dominantResource = null;
    let maxSeverity = 0;
    Object.entries(shortagesByResource)
        .sort(([leftKey, leftVal], [rightKey, rightVal]) => rightVal - leftVal || leftKey.localeCompare(rightKey))
        .forEach(([resourceType, severity]) => {
            if (severity > maxSeverity) {
                maxSeverity = severity;
                dominantResource = resourceType;
            }
        });

    const sanctionsEffects = evaluateSanctionsEffects(gameState, factionId);
    const sanctionsDrag = roundUtilityNumber(sanctionsEffects.economyOutputPenalty ?? 0);
    const effectiveEconomicPressure = roundUtilityNumber(clamp01(Math.max(maxSeverity, sanctionsDrag * 2)));

    return {
        shortagesByResource,
        bottleneckTerritoryIds: [...new Set(bottleneckTerritoryIds)].sort(),
        dominantResource,
        maxSeverity: roundUtilityNumber(maxSeverity),
        militaryShortage,
        civilianShortage,
        severeShortage: maxSeverity >= SEVERE_SHORTAGE_THRESHOLD,
        sanctionsDrag,
        effectiveEconomicPressure,
        recommendedBuildingType: dominantResource ? (RESOURCE_TO_BUILDING_HINT[dominantResource] ?? 'civilian_factory') : null,
        recommendedProductionFocus: dominantResource ? (RESOURCE_TO_PRODUCTION_FOCUS[dominantResource] ?? 'balanced') : 'balanced',
    };
}

export function createLocalRuleCommandDecision(factionId, gameState, options = {}) {
    const copy = getLocalPlannerCopy(options.responseLanguage);
    const faction = gameState.factions?.[factionId];
    const proposals = buildStrategicAndCommandProposals(factionId, gameState, options);

    // 动态像素沙盒模式下直接由多层态势评估引擎生成原生高层战略指令与自然语言推演摘要
    const isPixelSandbox = Boolean(gameState.pixelSandboxEnabled);
    const civicResearch = isPixelSandbox ? civilResearchPriority(gameState, faction) : null;
    const researchSelection = resolveLocalResearchChoice(faction, gameState, civicResearch);
    const crisisContext = civicResearch?.reason === 'civil_crisis_stability'
        ? (normalizeResponseLanguage(options.responseLanguage) === 'en'
            ? 'Prioritize Crisis Diplomacy: a civilian crisis is putting pressure on welfare in our settlements.'
            : '优先研究危机治理：本方城镇民生正在承受危机压力。')
        : '';
    const withCrisisContext = summary => crisisContext ? [summary, crisisContext].filter(Boolean).join(' ') : summary;
    if (isPixelSandbox && gameState.battlefieldSummary) {
        // 自动远征统一由战役协调器按当前阶段下令，避免旧快照在阶段切换后再次发兵。
        let civicRanked = null;
        const sit = assessFactionStrategicSituation(gameState, factionId, gameState.battlefieldSummary, null, {
            includeOffensiveDirectives: false,
            collectCivicRanking: ranked => { civicRanked = ranked; },
        });
        if (sit) {
            const isEn = normalizeResponseLanguage(options.responseLanguage) === 'en';
            const directives = (sit.recommendedDirectives || []).map((dir, idx) => ensureCommandIntentReason({
                ...dir,
                ...(dir.type === 'AUTONOMY_GOAL' ? {} : { createdBy: 'local_rules' }),
                priority: dir.type === 'AUTONOMY_GOAL' ? dir.priority ?? 2 : 82 - idx * 6,
            }, factionId, gameState, options));
            const selected = civicRanked && chooseCoordinatedCivicStep(civicRanked,civicResearch,faction);
            const rawIntents = selected?.goal ? [selected.goal] : selected?.researchSelection ? [] : directives;
            const currentIntents = rawIntents.map((item) => ensureCommandIntentReason(item, factionId, gameState, options));
            const currentResearch = selected ? selected.researchSelection : researchSelection;
            const topReason = currentIntents[0]?.reason || (selected?.researchSelection && (isEn
                ? 'Research the most urgent civilian bottleneck.' : '优先研究当前最紧迫的民用瓶颈。')) || (isEn
                ? `Maintain ${sit.posture} posture and strengthen infrastructure.`
                : `维持${sit.postureLabelZh}态势，统筹军备与民生发展。`);
            const smartSummary = isEn
                ? `[${sit.personality.archetype} · ${sit.posture}] Power ${sit.ownPower}: ${topReason}`
                : `【${sit.personality.labelZh}·${sit.postureLabelZh}】军力 ${sit.ownPower}：${topReason}`;
            // 动态像素沙盒模式下优先展示可读的态势推演结论，不被通用的“已关闭 LLM 策略”模板文案覆盖
            const rawOverride = typeof options.reasoningSummary === 'string' ? options.reasoningSummary.trim() : '';
            const isGenericFallbackText = !rawOverride
                || /已关闭\s*LLM|本地规则\s*command\s*intent|local rules/i.test(rawOverride);
            const summaryText = isGenericFallbackText ? smartSummary : rawOverride;
            return {
                commandIntents: currentIntents,
                proposals,
                researchSelection: currentResearch,
                memoryPatch: {
                    shortTermObjective: topReason,
                    sandboxPosture: sit.posture,
                },
                reasoningSummary: currentResearch===civicResearch?.technologyId ? withCrisisContext(summaryText) : summaryText,
            };
        }
    }

    const shortageProfile = summarizeFactionShortageProfile(gameState, factionId);
    const diplomacySummary = summarizeDiplomacy(gameState, factionId, { verbose: true });
    const strikeAssessment = isPixelSandbox
        ? null
        : evaluateLocalStrategicStrikeGate(factionId, gameState, {
            ...options,
            diplomacy: diplomacySummary,
            shortageProfile,
        });
    const intent = isPixelSandbox
        ? null
        : selectLocalRuleCommandIntent(factionId, gameState, {
            ...options,
            diplomacy: diplomacySummary,
            shortageProfile,
            strikeAssessment,
        });
    const tacticalExtras = (isPixelSandbox ? [] : buildWartimeFormationTacticalIntents(factionId, gameState))
        .map((item) => ensureCommandIntentReason(item, factionId, gameState, options));
    if (!intent) {
        return {
            commandIntents: tacticalExtras,
            proposals,
            researchSelection,
            shortageSummary: shortageProfile,
            strikeAssessment,
            memoryPatch: { shortTermObjective: copy.waitObjective },
            reasoningSummary: withCrisisContext(options.reasoningSummary || copy.noIntent),
        };
    }

    // 首选命令获准后，承诺随 aiMemories 持久化，供下一轮决策保持战略取向。
    const commitmentId = resolveCommitmentIdForIntent(intent);
    const secondaryAssault = intent.type === COMMAND_INTENT_TYPES.ASSAULT && !shortageProfile.severeShortage
        ? selectSecondaryWartimeAssaultIntent(factionId, gameState, options, intent)
        : null;
    const translateGroundIntentForTacticalTiles = (rawIntent) => {
        if (!rawIntent || !hasTacticalTileMap(gameState)) return rawIntent;
        if (rawIntent.type === COMMAND_INTENT_TYPES.ASSAULT && rawIntent.targetTerritory) {
            return {
                ...rawIntent,
                type: COMMAND_INTENT_TYPES.FRONTLINE_ADVANCE,
                targetStateId: rawIntent.targetTerritory,
                entityIds: Array.isArray(rawIntent.entityPolicy?.entityIds) ? rawIntent.entityPolicy.entityIds : [],
            };
        }
        if (rawIntent.type === COMMAND_INTENT_TYPES.MOVE && rawIntent.targetTerritory) {
            return {
                ...rawIntent,
                type: COMMAND_INTENT_TYPES.MOVE_TO_TILE,
                targetStateId: rawIntent.targetTerritory,
                entityIds: Array.isArray(rawIntent.entityPolicy?.entityIds) ? rawIntent.entityPolicy.entityIds : [],
            };
        }
        return rawIntent;
    };

    const commandIntents = [
        translateGroundIntentForTacticalTiles(intent),
        ...(secondaryAssault ? [translateGroundIntentForTacticalTiles(secondaryAssault)] : []),
        ...tacticalExtras,
    ].map((item) => ensureCommandIntentReason(item, factionId, gameState, options));

    return {
        commandIntents,
        proposals,
        localPlannerPrimaryIntentId: intent.intentId,
        // 科技不占 Mission 队列：作为决策的附带选择，由引擎直接落地。
        researchSelection,
        shortageSummary: shortageProfile,
        strikeAssessment,
        memoryPatch: {
            shortTermObjective: resolveObjectiveForIntent(intent, copy),
            localPlannerCommitment: commitmentId,
            localPlannerUtilityScore: Number.isFinite(intent.utilityScore) ? intent.utilityScore : null,
        },
        reasoningSummary: options.reasoningSummary || copy.plannerSummary,
    };
}

function hasPendingProposalOperation(gameState, factionId, opType) {
    return Object.values(gameState?.operations ?? {}).some(
        (op) => op && op.factionId === factionId && op.type === opType && (op.status === 'queued' || op.status === 'running'),
    );
}

function choosePersonalityDoctrine(commanderName = '') {
    const name = String(commanderName || '').toLowerCase();
    if (name.includes('aggressive') || name.includes('warlord')) {
        return 'INDUSTRIAL_WARFARE';
    }
    if (name.includes('schemer') || name.includes('defensive') || name.includes('cyber')) {
        return 'CYBER_INSURGENCY';
    }
    return 'TECHNOCRACY';
}

function buildStrategicAndCommandProposals(factionId, gameState, options = {}) {
    if (!gameState?.campaignMap && !options?.enableStrategicProposals) return [];
    const faction = gameState?.factions?.[factionId];
    if (!faction || faction.isDefeated) return [];
    const availableMoney = Math.max(0, (faction.money ?? 0) - (faction.reservedMoney ?? 0));
    const availableAp = Number(faction.actionPoints ?? 0);
    const proposals = [];

    if (!faction.doctrine && !hasPendingProposalOperation(gameState, factionId, ACTION_TYPES.CHOOSE_DOCTRINE)) {
        const doctrine = choosePersonalityDoctrine(options?.aiConfig?.commanderName);
        proposals.push({
            operationType: ACTION_TYPES.CHOOSE_DOCTRINE,
            priority: 82,
            params: { doctrine },
            reason: `根据指挥官性格确立国家战略路线：${doctrine}。`,
        });
        return proposals;
    }

    const docLevel = getFactionDoctrineLevel(faction);
    if (faction.doctrine && docLevel < 4 && availableAp >= 1 && !hasPendingProposalOperation(gameState, factionId, ACTION_TYPES.RESEARCH_DOCTRINE)) {
        const nextCost = resolveDoctrineNextLevelCost(faction);
        if (availableMoney >= nextCost * 1.35) {
            proposals.push({
                operationType: ACTION_TYPES.RESEARCH_DOCTRINE,
                priority: 64,
                params: {},
                reason: `财政充裕，推进战略学说至 Lv.${docLevel + 1}。`,
            });
            return proposals;
        }
    }

    if (gameState.pixelSandboxEnabled) return proposals;
    const owned = getOwnedTerritories(gameState, factionId);
    const currentGenerals = Array.isArray(faction.generals) ? faction.generals.length : 0;
    const generalCap = Math.min(3, owned.length);
    if (currentGenerals < generalCap && availableAp >= 1 && !hasPendingProposalOperation(gameState, factionId, ACTION_TYPES.RECRUIT_GENERAL)) {
        const genCost = resolveRecruitGeneralCost(faction);
        if (availableMoney >= genCost * 1.4) {
            const candidate = owned.find((t) => !t.generalId && getAdjacentTerritories(t.id).some((n) => gameState.territories?.[n]?.owner !== factionId))
                || owned.find((t) => t.is_capital && !t.generalId)
                || owned.find((t) => !t.generalId);
            if (candidate) {
                proposals.push({
                    operationType: ACTION_TYPES.RECRUIT_GENERAL,
                    priority: 58,
                    params: { territory_id: candidate.id },
                    reason: `于枢纽/前线领土 ${candidate.name || candidate.id} 招募统帅将领。`,
                });
            }
        }
    }

    return proposals;
}

function buildWartimeFormationTacticalIntents(factionId, gameState) {
    const sandbox = gameState?.totalWarSandbox;
    if (!sandbox?.entities?.byId || !gameState?.campaignMap) return [];
    const atWarSet = new Set(summarizeDiplomacy(gameState, factionId)?.atWarWith ?? []);
    if (atWarSet.size === 0) return [];

    const intents = [];
    const owned = getOwnedTerritories(gameState, factionId);
    for (const territory of owned) {
        const touchesWarEnemy = getAdjacentTerritories(territory.id).some(
            (adjId) => atWarSet.has(gameState.territories?.[adjId]?.owner),
        );
        if (!touchesWarEnemy) continue;

        const idleCorps = (sandbox.entities.byTerritoryId?.[territory.id] || [])
            .map((id) => sandbox.entities.byId[id])
            .filter((e) => (
                e
                && e.factionId === factionId
                && isFormationEntity(e)
                && !isAirFormation(e)
                && !isNavalFormation(e)
                && e.state === ENTITY_STATES.IDLE
                && !e.missionId
            ));

        if (idleCorps.length >= 2) {
            const smallCorps = idleCorps.filter((e) => {
                const profile = getFormationProfile(e.metadata?.formationBranch || e.type);
                const maxHp = Math.max(1, e.maxHp || profile.hp);
                const strength = Math.round((Number(e.metadata?.representedCount) || profile.baseStrength) * ((e.hp ?? maxHp) / maxHp));
                return strength < 6000;
            });
            if (smallCorps.length >= 2) {
                intents.push({
                    type: COMMAND_INTENT_TYPES.MERGE_FORMATIONS,
                    formationIds: smallCorps.slice(0, 2).map((e) => e.id),
                    priority: 62,
                    reason: `整合 ${territory.name || territory.id} 小股兵力为合成主力突击集团。`,
                });
                break;
            }
        }

        const spearhead = idleCorps.find((e) => {
            const hpRatio = e.maxHp > 0 ? (e.hp ?? e.maxHp) / e.maxHp : 1;
            return hpRatio >= 0.6 && getFormationStance(e) === 'defend';
        });
        if (spearhead) {
            intents.push({
                type: COMMAND_INTENT_TYPES.SET_STANCE,
                formationId: spearhead.id,
                stance: 'attack',
                priority: 60,
                reason: `战时在前线 ${territory.name || territory.id} 切换主力姿态为进攻突穿。`,
            });
            break;
        }
    }
    return intents;
}

/**
 * 用 Utility AI 取代固定优先级链。
 *
 * 旧实现是 `supply || assault || build || recon || muster`，会机械地"只要缺弹药就先运补给"，
 * 且四种指挥官原型在本地规则下行为完全一致。现在改为：为每个候选意图计算连续效用分，
 * 再取最高分（带迟滞，避免在分数接近时反复横跳）。
 *
 * 效用 = 考虑因素的加权几何平均 × 性格权重 × 战略目标乘数。
 * 性格只调整权重、不改变合法性判断，因此不会产生非法行动。
 */
function resolveLocalResearchChoice(faction, state, civicResearch) {
    if (state?.pixelSandboxEnabled && faction?.technology?.researching) return null;
    return civicResearch?.technologyId ?? selectNextTechnologyId(faction, state);
}

export function selectNextTechnologyForFaction(faction, state = null) {
    return resolveLocalResearchChoice(faction, state, civilResearchPriority(state, faction));
}

/**
 * 严格战略打击（STRIKE）克制评估：
 * 无合法外交授权（战争/报复/威慑）、无侦察可信度、无高价值目标、
 * 或目标区域防空网未被压制（拦截概率过高）时，绝不自动发起战略导弹打击。
 */
export function evaluateLocalStrategicStrikeGate(factionId, gameState, options = {}) {
    const emptyResult = (blockedReasons, extra = {}) => ({
        allowed: false,
        blockedReasons: [...new Set(blockedReasons)],
        targetTerritoryId: null,
        targetEntityId: null,
        weaponType: null,
        diplomacyAuthorization: null,
        reconConfirmed: false,
        reconConfidence: 0,
        highValueTargetIds: [],
        estimatedInterceptionChance: null,
        seadRequired: false,
        areaAirDefense: null,
        candidateIntent: null,
        summary: blockedReasons.join(', '),
        ...extra,
    });

    if (!factionId || !gameState?.factions?.[factionId]) {
        return emptyResult(['invalid_faction']);
    }

    const faction = gameState.factions[factionId];
    const nowMs = Number.isFinite(Number(options.nowMs)) ? Number(options.nowMs) : (gameState.simulationTimeMs ?? 0);
    const diplomacy = options.diplomacy ?? summarizeDiplomacy(gameState, factionId, { verbose: true });
    const shortageProfile = options.shortageProfile ?? summarizeFactionShortageProfile(gameState, factionId);
    const entitiesById = gameState.totalWarSandbox?.entities?.byId ?? {};
    const entitiesByTerritoryId = gameState.totalWarSandbox?.entities?.byTerritoryId ?? {};

    const readyLaunchers = Object.values(entitiesById)
        .filter((entity) => (
            entity
            && entity.factionId === factionId
            && entity.state === ENTITY_STATES.IDLE
            && !entity.missionId
            && entity.territoryId
            && gameState.territories?.[entity.territoryId]?.owner === factionId
            && getStrategicLauncherStockpile(entity) > 0
            && Boolean(selectStrategicWeaponProfileForEntity(entity))
        ))
        .sort((left, right) => left.id.localeCompare(right.id));

    if (readyLaunchers.length === 0) {
        return emptyResult(['no_ready_launcher_or_stockpile']);
    }

    if (shortageProfile.maxSeverity >= STRIKE_DOMESTIC_COLLAPSE_THRESHOLD) {
        return emptyResult(['severe_shortage_restraint']);
    }

    const activeStrikeGoals = (diplomacy.activeWarGoals ?? []).filter((goal) => {
        const goalType = normalizeWarGoalType(goal.type);
        return goalType === WAR_GOAL_TYPES.FACILITY_STRIKE || goalType === WAR_GOAL_TYPES.DETERRENCE;
    });
    const goalTargetTerritoryIds = new Set(activeStrikeGoals.flatMap((goal) => goal.targetTerritoryIds ?? []));
    const goalTargetFactionIds = new Set(activeStrikeGoals.map((goal) => (
        goal.role === 'attacker' ? goal.defenderFactionId : goal.attackerFactionId
    )).filter(Boolean));

    const scoutedSet = new Set(faction.scouted_territories ?? []);
    const candidateTargets = Object.values(gameState.territories ?? {})
        .filter((territory) => territory?.owner && territory.owner !== factionId)
        .sort((left, right) => (
            Number(goalTargetTerritoryIds.has(right.id)) - Number(goalTargetTerritoryIds.has(left.id))
            || Number(goalTargetFactionIds.has(right.owner)) - Number(goalTargetFactionIds.has(left.owner))
            || Number(scoutedSet.has(right.id)) - Number(scoutedSet.has(left.id))
            || left.id.localeCompare(right.id)
        ));

    if (candidateTargets.length === 0) {
        return emptyResult(['no_enemy_target_territory']);
    }

    const maxAcceptableIntercept = Number.isFinite(Number(options.maxAcceptableInterceptChance))
        ? clamp01(options.maxAcceptableInterceptChance)
        : STRIKE_MAX_ACCEPTABLE_INTERCEPT_CHANCE;
    const launcher = readyLaunchers[0];
    const weaponProfile = selectStrategicWeaponProfileForEntity(launcher, options.weaponType || 'cruise_missile')
        ?? selectStrategicWeaponProfileForEntity(launcher);
    const copy = getLocalPlannerCopy(options.responseLanguage);

    let closestFailure = null;
    for (const target of candidateTargets) {
        const reasons = [];
        const legality = canLaunchStrategicStrike(gameState, factionId, target.owner, { nowMs });
        if (!legality.ok) {
            reasons.push(legality.reason || 'strike_requires_war_retaliation_or_deterrence');
        }

        const hasMandate = goalTargetTerritoryIds.has(target.id)
            || goalTargetFactionIds.has(target.owner)
            || legality.authorization === 'retaliation'
            || legality.authorization === 'deterrence';
        if (legality.ok && !hasMandate) {
            reasons.push('no_strategic_strike_mandate');
        }

        const hasAdjacentReconAsset = getAdjacentTerritories(target.id).some((adjId) => (
            gameState.territories?.[adjId]?.owner === factionId
            && (entitiesByTerritoryId[adjId] || []).some((eid) => {
                const entity = entitiesById[eid];
                return entity
                    && entity.factionId === factionId
                    && entity.state !== ENTITY_STATES.DEAD
                    && (entity.type === UNIT_ENTITY_TYPES.RECON || entity.type === VEHICLE_ENTITY_TYPES.DRONE);
            })
        ));
        const reconConfirmed = scoutedSet.has(target.id) || hasAdjacentReconAsset;
        const reconConfidence = scoutedSet.has(target.id) ? 1 : (hasAdjacentReconAsset ? 0.8 : 0.2);
        if (!reconConfirmed) {
            reasons.push('missing_recon_confidence');
        }

        const highValueTargets = (entitiesByTerritoryId[target.id] || [])
            .map((eid) => entitiesById[eid])
            .filter((entity) => (
                entity
                && entity.factionId === target.owner
                && entity.state !== ENTITY_STATES.DEAD
                && HIGH_VALUE_STRATEGIC_TARGET_TYPES.has(entity.type)
            ))
            .sort((left, right) => rankLocalHighValueTarget(left) - rankLocalHighValueTarget(right) || left.id.localeCompare(right.id));
        if (highValueTargets.length === 0) {
            reasons.push('no_high_value_target');
        }

        const airDefenseEval = evaluateAreaAirDefenseCoverage(
            gameState,
            target.id,
            factionId,
            weaponProfile,
            { nowMs },
        );
        const estimatedInterceptionChance = airDefenseEval.estimatedInterceptionChance;
        const seadRequired = estimatedInterceptionChance > maxAcceptableIntercept;
        if (seadRequired) {
            reasons.push('air_defense_not_suppressed');
        }

        const evaluationSnapshot = {
            targetTerritoryId: target.id,
            targetEntityId: highValueTargets[0]?.id ?? null,
            weaponType: weaponProfile?.id ?? null,
            diplomacyAuthorization: legality.authorization ?? null,
            reconConfirmed,
            reconConfidence,
            highValueTargetIds: highValueTargets.map((entity) => entity.id),
            estimatedInterceptionChance,
            seadRequired,
            areaAirDefense: airDefenseEval.areaAirDefense,
        };

        if (reasons.length === 0) {
            const primaryTarget = highValueTargets[0];
            const isEn = normalizeResponseLanguage(options.responseLanguage) === 'en';
            const strikeReason = isEn
                ? `Authorized strategic strike (${legality.authorization}) on verified high-value target ${primaryTarget.type} in ${target.name ?? target.id} (intercept risk ${Math.round(estimatedInterceptionChance * 100)}%).`
                : `经侦察确认并获 ${legality.authorization} 授权，对 ${target.name ?? target.id} 的高价值目标 ${primaryTarget.type} 发起受控战略打击（预计拦截率 ${Math.round(estimatedInterceptionChance * 100)}%）。`;

            return {
                ...evaluationSnapshot,
                allowed: true,
                blockedReasons: [],
                candidateIntent: {
                    type: COMMAND_INTENT_TYPES.STRIKE,
                    factionId,
                    createdBy: 'local_rules',
                    sourceTerritories: [launcher.territoryId],
                    targetTerritory: target.id,
                    targetEntityId: primaryTarget.id,
                    weaponType: weaponProfile.id,
                    strikeJustification: legality.authorization,
                    entityPolicy: { count: 1, assignment: 'auto' },
                    priority: 78,
                    intentId: buildIntentId('local_strike', factionId, gameState),
                    reason: strikeReason || copy.plannerSummary,
                },
                summary: strikeReason,
            };
        }

        if (!closestFailure || reasons.length < closestFailure.blockedReasons.length) {
            closestFailure = emptyResult(reasons, evaluationSnapshot);
        }
    }

    return closestFailure ?? emptyResult(['strike_restrained']);
}

function rankLocalHighValueTarget(entity) {
    if (entity.type === BUILDING_ENTITY_TYPES.AIR_DEFENSE_SITE) return 0;
    if (entity.type === BUILDING_ENTITY_TYPES.MISSILE_SILO) return 1;
    if (entity.type === BUILDING_ENTITY_TYPES.COMMAND_CENTER) return 2;
    if (entity.type === BUILDING_ENTITY_TYPES.MILITARY_FACTORY) return 3;
    if (entity.type === BUILDING_ENTITY_TYPES.SERVER_NODE) return 4;
    return 5;
}

export function selectLocalRuleCommandIntent(factionId, gameState, options = {}) {
    if (!factionId || !gameState?.factions?.[factionId]) {
        return null;
    }

    const faction = gameState.factions[factionId];
    if (countActiveMissions(gameState, factionId) >= (faction.commandQueueCap ?? 4)) {
        return null;
    }

    const personality = resolveFactionPersonality(options.aiConfig ?? {});
    const diplomacy = options.diplomacy ?? summarizeDiplomacy(gameState, factionId, { verbose: true });
    const shortageProfile = options.shortageProfile ?? summarizeFactionShortageProfile(gameState, factionId);
    const strikeAssessment = options.strikeAssessment ?? evaluateLocalStrategicStrikeGate(factionId, gameState, {
        ...options,
        diplomacy,
        shortageProfile,
    });

    const rawCandidates = buildScoredIntentCandidates(factionId, gameState, options, personality);
    const augmentedCandidates = augmentGrandStrategyCandidates(
        rawCandidates,
        factionId,
        gameState,
        options,
        personality,
        { diplomacy, shortageProfile, strikeAssessment },
    );
    const candidates = refineGrandStrategyUtilityScores(
        augmentedCandidates,
        factionId,
        gameState,
        options,
        personality,
        { diplomacy, shortageProfile },
    );

    if (candidates.length === 0) {
        return null;
    }

    const { selected, switched } = selectWithHysteresis(
        candidates,
        resolveCurrentCommitment(factionId, gameState),
        Number(options.switchMargin) || undefined,
    );

    if (!selected) {
        return null;
    }

    // 把分数与明细带回 intent，供 UI / 调试解释"为什么这么做"，并保证每条 intent 都有非空 reason。
    return ensureCommandIntentReason({
        ...selected.intent,
        utilityScore: roundUtilityNumber(selected.score),
        utilityBreakdown: summarizeUtilityBreakdown(selected.breakdown),
        commitmentSwitched: switched,
    }, factionId, gameState, options);
}

function augmentGrandStrategyCandidates(baseCandidates, factionId, gameState, options, personality, context) {
    const candidates = baseCandidates.map((entry) => ({
        ...entry,
        intent: { ...entry.intent },
        breakdown: Array.isArray(entry.breakdown) ? entry.breakdown.map((item) => ({ ...item })) : [],
    }));
    const { diplomacy, shortageProfile, strikeAssessment } = context;
    const copy = getLocalPlannerCopy(options.responseLanguage);
    const isEn = normalizeResponseLanguage(options.responseLanguage) === 'en';
    const faction = gameState.factions?.[factionId];
    const isCampaign = Boolean(gameState?.campaignMap);
    const owned = getOwnedTerritories(gameState, factionId);

    // 1. 战争目标驱动：若存在活跃的边境/资源/缓冲区战争目标，优先对齐可执行的进攻或侦察目标
    const activeGoals = diplomacy?.activeWarGoals ?? [];
    const offensiveGoal = activeGoals.find((goal) => {
        const type = normalizeWarGoalType(goal.type);
        return goal.role === 'attacker'
            && (type === WAR_GOAL_TYPES.BORDER_PRESSURE || type === WAR_GOAL_TYPES.RESOURCE_CLAIM || type === WAR_GOAL_TYPES.DEFENSIVE_BUFFER)
            && (goal.targetTerritoryIds?.length ?? 0) > 0;
    });
    if (offensiveGoal) {
        const goalTargets = new Set(offensiveGoal.targetTerritoryIds);
        const existingAssault = candidates.find((entry) => entry.id === 'assault');
        if (!existingAssault || !goalTargets.has(existingAssault.intent.targetTerritory)) {
            const directGoalAttack = findExecutableWarGoalAssault(factionId, gameState, offensiveGoal);
            if (directGoalAttack) {
                const goalLabel = normalizeWarGoalType(offensiveGoal.type);
                const goalIntent = {
                    type: COMMAND_INTENT_TYPES.ASSAULT,
                    factionId,
                    createdBy: 'local_rules',
                    sourceTerritories: [directGoalAttack.source.id],
                    targetTerritory: directGoalAttack.target.id,
                    entityPolicy: {
                        count: directGoalAttack.defenderCount === 0
                            ? Math.min(2, directGoalAttack.readyCount)
                            : Math.min(3, directGoalAttack.readyCount),
                        assignment: 'auto',
                    },
                    priority: 86,
                    intentId: buildIntentId('local_wargoal_assault', factionId, gameState),
                    reason: isEn
                        ? `Advance active war goal (${goalLabel}) from ${directGoalAttack.source.name ?? directGoalAttack.source.id} into ${directGoalAttack.target.name ?? directGoalAttack.target.id}.`
                        : `围绕活跃战争目标（${goalLabel}），从 ${directGoalAttack.source.name ?? directGoalAttack.source.id} 推进夺取 ${directGoalAttack.target.name ?? directGoalAttack.target.id}。`,
                };
                if (existingAssault) {
                    existingAssault.intent = goalIntent;
                    existingAssault.score = Math.max(existingAssault.score, 0.72);
                } else {
                    const scored = scoreConsiderations([
                        { name: 'availableForce', value: linearCurve(directGoalAttack.readyCount, 0.5, 4) * 0.4 + 0.6, weight: 1.4 },
                        { name: 'warGoalAlignment', value: 1, weight: 1.4 },
                        { name: 'supplyReadiness', value: clamp01(1 - shortageProfile.maxSeverity), weight: 1.1, personalityKey: 'logistics' },
                        { name: 'powerAdvantage', value: 0.85, weight: 1.1, personalityKey: 'aggression' },
                    ], personality);
                    candidates.push({ id: 'assault', intent: goalIntent, score: scored.score, breakdown: scored.breakdown });
                }
            }
        }
    }

    // 2. 设施打击/威慑目标侦察前置：若目标尚未侦察且有空闲侦察单元，生成针对该战争目标的侦察候选
    const strikeGoal = activeGoals.find((goal) => {
        const type = normalizeWarGoalType(goal.type);
        return (type === WAR_GOAL_TYPES.FACILITY_STRIKE || type === WAR_GOAL_TYPES.DETERRENCE)
            && (goal.targetTerritoryIds?.length ?? 0) > 0;
    });
    if (strikeGoal) {
        const scoutedSet = new Set(faction?.scouted_territories ?? []);
        const activeReconTargets = new Set(
            Object.values(gameState.totalWarSandbox?.missions?.byId ?? {})
                .filter((m) => m && m.factionId === factionId && m.type === MISSION_TYPES.RECON && ACTIVE_MISSION_STATUSES.has(m.status))
                .map((m) => m.targetTerritoryId)
                .filter(Boolean),
        );
        const unscoutedGoalTargetId = strikeGoal.targetTerritoryIds.find((tid) => (
            gameState.territories?.[tid]
            && gameState.territories[tid].owner !== factionId
            && !scoutedSet.has(tid)
            && !activeReconTargets.has(tid)
        ));
        const reconSource = owned.find((t) => isCampaign || countIdleEntities(gameState, factionId, t.id, RECON_ENTITY_TYPES) > 0);
        if (unscoutedGoalTargetId && reconSource) {
            const targetName = gameState.territories[unscoutedGoalTargetId]?.name ?? unscoutedGoalTargetId;
            const reconIntent = {
                type: COMMAND_INTENT_TYPES.RECON,
                factionId,
                createdBy: 'local_rules',
                sourceTerritories: [reconSource.id],
                targetTerritory: unscoutedGoalTargetId,
                entityPolicy: { count: 1, assignment: 'auto' },
                priority: 74,
                intentId: buildIntentId('local_goal_recon', factionId, gameState),
                reason: isEn
                    ? `Confirm target intelligence for active ${normalizeWarGoalType(strikeGoal.type)} war goal over ${targetName} before any strike.`
                    : `执行 ${normalizeWarGoalType(strikeGoal.type)} 战争目标前的侦察确认，核实 ${targetName} 守备与高价值设施。`,
            };
            const existingRecon = candidates.find((entry) => entry.id === 'recon');
            if (existingRecon) {
                existingRecon.intent = reconIntent;
            } else {
                const scored = scoreConsiderations([
                    { name: 'intelGap', value: 0.92, weight: 1.4 },
                    { name: 'warGoalAlignment', value: 0.95, weight: 1.3 },
                    { name: 'caution', value: 0.72, weight: 0.8, personalityKey: 'fortification' },
                ], personality);
                candidates.push({ id: 'recon', intent: reconIntent, score: scored.score, breakdown: scored.breakdown });
            }
        }
    }

    // 3. 严重资源短缺时：即使基础工厂数已达下限，也优先补充对口产能/后勤设施
    if (shortageProfile.severeShortage && shortageProfile.recommendedBuildingType) {
        const existingBuild = candidates.find((entry) => entry.id === 'build');
        const neededBuilding = shortageProfile.recommendedBuildingType;
        const cost = BUILDING_COST_BY_TYPE[neededBuilding] ?? 350;
        if ((faction?.money ?? 0) >= cost) {
            const bottleneckSet = new Set(shortageProfile.bottleneckTerritoryIds);
            const buildTerritory = owned.find((t) => (
                bottleneckSet.has(t.id)
                && (isCampaign || countIdleEntities(gameState, factionId, t.id, BUILDER_ENTITY_TYPES) > 0)
            )) ?? owned.find((t) => isCampaign || countIdleEntities(gameState, factionId, t.id, BUILDER_ENTITY_TYPES) > 0);
            if (buildTerritory) {
                const reason = isEn
                    ? `Severe ${shortageProfile.dominantResource} shortage (${Math.round(shortageProfile.maxSeverity * 100)}%): prioritize constructing ${neededBuilding} in ${buildTerritory.name ?? buildTerritory.id} to recover supply.`
                    : `严重${shortageProfile.dominantResource}短缺（${Math.round(shortageProfile.maxSeverity * 100)}%）：优先在 ${buildTerritory.name ?? buildTerritory.id} 建设 ${neededBuilding} 恢复产能与补给。`;
                const shortageBuildIntent = {
                    type: COMMAND_INTENT_TYPES.BUILD,
                    factionId,
                    createdBy: 'local_rules',
                    territoryId: buildTerritory.id,
                    buildingType: neededBuilding,
                    priority: 88,
                    intentId: buildIntentId('local_shortage_build', factionId, gameState),
                    reason: reason || copy.buildReason(buildTerritory.name ?? buildTerritory.id, neededBuilding),
                };
                if (existingBuild) {
                    existingBuild.intent = shortageBuildIntent;
                } else {
                    const scored = scoreConsiderations([
                        { name: 'shortageRecovery', value: shortageProfile.maxSeverity, weight: 1.8, personalityKey: 'industry' },
                        { name: 'buildingNeed', value: 0.9, weight: 1.4 },
                        { name: 'logisticsDoctrine', value: 0.82, weight: 0.9, personalityKey: 'logistics' },
                    ], personality);
                    candidates.push({ id: 'build', intent: shortageBuildIntent, score: scored.score, breakdown: scored.breakdown });
                }
            }
        }
    }

    // 4. 受控战略打击候选：仅当全部严格门槛（合法外交 + 侦察确认 + 高价值目标 + 防空评估通过）满足时才入池
    if (strikeAssessment?.allowed && strikeAssessment.candidateIntent) {
        const penetration = clamp01(1 - (strikeAssessment.estimatedInterceptionChance ?? 0));
        const scored = scoreConsiderations([
            { name: 'reconConfidence', value: strikeAssessment.reconConfidence ?? 1, weight: 1.3 },
            { name: 'airDefensePenetration', value: Math.max(0.35, penetration), weight: 1.3 },
            { name: 'warGoalAlignment', value: 0.96, weight: 1.4 },
            { name: 'strategicStrikeDoctrine', value: 0.85, weight: 1.0, personalityKey: 'aggression' },
        ], personality);
        candidates.push({
            id: 'strike',
            intent: strikeAssessment.candidateIntent,
            score: scored.score,
            breakdown: scored.breakdown,
        });
    }

    return candidates;
}

function findExecutableWarGoalAssault(factionId, gameState, warGoal) {
    const owned = getOwnedTerritories(gameState, factionId);
    const targets = warGoal.targetTerritoryIds ?? [];
    let best = null;
    for (const source of owned) {
        if (countIdleEntities(gameState, factionId, source.id, COMBAT_ENTITY_TYPES) <= 0) continue;
        const adjSet = new Set(getAdjacentTerritories(source.id));
        for (const targetId of targets) {
            if (!adjSet.has(targetId)) continue;
            const target = gameState.territories?.[targetId];
            if (!target || target.owner === factionId) continue;
            if (target.owner && areFactionsAllied(gameState, factionId, target.owner)) continue;
            const readyCount = countReadyEntitiesForMission(
                gameState,
                factionId,
                source,
                target,
                MISSION_TYPES.ASSAULT_TERRITORY,
                COMBAT_ENTITY_TYPES,
            );
            if (readyCount <= 0) continue;
            const defenderCount = countEnemyMobileDefenders(gameState, factionId, target.id);
            const score = readyCount * 10 - defenderCount * 4;
            if (!best || score > best.score) {
                best = { source, target, readyCount, defenderCount, score };
            }
        }
    }
    return best;
}

function refineGrandStrategyUtilityScores(candidates, factionId, gameState, options, personality, context) {
    const { diplomacy, shortageProfile } = context;
    const isEn = normalizeResponseLanguage(options.responseLanguage) === 'en';
    const relationsById = new Map((diplomacy?.relations ?? []).map((rel) => [rel.factionId, rel]));
    const activeGoals = diplomacy?.activeWarGoals ?? [];
    const underSanctions = (diplomacy?.sanctionedBy?.length ?? 0) > 0;
    const offensiveIds = new Set(['assault', 'amphibious', 'air_sortie', 'naval_op', 'strike']);

    return candidates
        .map((entry) => {
            const targetTerritoryId = entry.intent.targetTerritory ?? entry.intent.territoryId ?? null;
            const targetOwnerId = targetTerritoryId ? gameState.territories?.[targetTerritoryId]?.owner : null;
            const relation = targetOwnerId ? relationsById.get(targetOwnerId) : null;

            // 外交硬约束：绝不对军事同盟或处于停火协议窗口内的势力自动下达敌对军事任务
            if (offensiveIds.has(entry.id) && targetOwnerId && targetOwnerId !== factionId) {
                if (areFactionsAllied(gameState, factionId, targetOwnerId) || relation?.state === DIPLOMACY_STATES.CEASEFIRE) {
                    return null;
                }
            }

            let score = entry.score;
            const breakdown = [...entry.breakdown];
            let reason = entry.intent.reason || '';

            // A. 严重短缺时优先补给与产能恢复，显著压低盲目进攻意愿
            if (shortageProfile.severeShortage) {
                if (entry.id === 'supply') {
                    score = clamp01(score + 0.14 + shortageProfile.maxSeverity * 0.14);
                    breakdown.push({
                        name: 'shortageRecovery',
                        raw: shortageProfile.maxSeverity,
                        weight: roundUtilityNumber(1.6 * (personality.logistics ?? 1)),
                        personalityWeight: personality.logistics ?? 1,
                    });
                } else if (entry.id === 'build') {
                    const recoveryBonus = 0.18 + shortageProfile.maxSeverity * 0.18;
                    score = clamp01(score + recoveryBonus);
                    breakdown.push({
                        name: 'shortageRecovery',
                        raw: shortageProfile.maxSeverity,
                        weight: roundUtilityNumber(1.5 * (personality.industry ?? 1)),
                        personalityWeight: personality.industry ?? 1,
                    });
                } else if (offensiveIds.has(entry.id)) {
                    const basePenalty = clampNumber(1 - (shortageProfile.maxSeverity - 0.28) * 0.88, 0.26, 1);
                    const militaryPenalty = shortageProfile.militaryShortage >= SEVERE_SHORTAGE_THRESHOLD ? 0.78 : 1;
                    score = clamp01(score * basePenalty * militaryPenalty);
                    breakdown.push({
                        name: 'shortageRestraint',
                        raw: clamp01(1 - shortageProfile.maxSeverity),
                        weight: roundUtilityNumber(1.4 * (personality.logistics ?? 1)),
                        personalityWeight: personality.logistics ?? 1,
                    });
                }
            }

            // B. 活跃战争目标对任务选择的引导
            if (activeGoals.length > 0) {
                const goalAdjustment = computeWarGoalUtilityAdjustment(entry, activeGoals, gameState, factionId);
                if (goalAdjustment.delta !== 0) {
                    score = clamp01(score + goalAdjustment.delta);
                    breakdown.push({
                        name: 'warGoalDirective',
                        raw: goalAdjustment.raw,
                        weight: 1.35,
                        personalityWeight: 1,
                    });
                    if (goalAdjustment.matchedGoalType && reason && !reason.includes(goalAdjustment.matchedGoalType)) {
                        reason = isEn
                            ? `${reason} [War goal: ${goalAdjustment.matchedGoalType}]`
                            : `${reason}（战争目标：${goalAdjustment.matchedGoalType}）`;
                    }
                }
            }

            // C. 制裁压力下适度抬高内生经济/补给建设权重
            if (underSanctions && entry.id === 'build' && ['civilian_factory', 'supply_depot'].includes(entry.intent.buildingType)) {
                score = clamp01(score + 0.08);
                breakdown.push({
                    name: 'sanctionsResilience',
                    raw: clamp01(shortageProfile.sanctionsDrag * 2.5 + 0.4),
                    weight: roundUtilityNumber(0.9 * (personality.industry ?? 1)),
                    personalityWeight: personality.industry ?? 1,
                });
            }

            return {
                ...entry,
                score,
                breakdown,
                intent: {
                    ...entry.intent,
                    reason,
                },
            };
        })
        .filter((entry) => entry && Number.isFinite(entry.score) && entry.score > 0);
}

function computeWarGoalUtilityAdjustment(entry, activeGoals, gameState, factionId) {
    const targetTerritoryId = entry.intent.targetTerritory ?? entry.intent.territoryId ?? null;
    let bestDelta = 0;
    let bestRaw = 0.5;
    let matchedGoalType = null;

    for (const goal of activeGoals) {
        const goalType = normalizeWarGoalType(goal.type);
        const targetSet = new Set(goal.targetTerritoryIds ?? []);
        const isGoalTarget = Boolean(targetTerritoryId && targetSet.has(targetTerritoryId));
        let delta = 0;
        let raw = 0.5;

        if (goalType === WAR_GOAL_TYPES.BORDER_PRESSURE || goalType === WAR_GOAL_TYPES.RESOURCE_CLAIM) {
            if ((entry.id === 'assault' || entry.id === 'amphibious') && isGoalTarget) {
                delta = 0.18;
                raw = 1;
            } else if (entry.id === 'recon' && isGoalTarget) {
                delta = 0.14;
                raw = 0.9;
            } else if (entry.id === 'redeploy') {
                delta = 0.08;
                raw = 0.8;
            }
        } else if (goalType === WAR_GOAL_TYPES.DEFENSIVE_BUFFER) {
            const isBorderBuild = entry.id === 'build'
                && targetTerritoryId
                && getAdjacentTerritories(targetTerritoryId).some((adjId) => gameState.territories?.[adjId]?.owner !== factionId);
            if (isBorderBuild && ['fortification', 'supply_depot', 'air_defense_site'].includes(entry.intent.buildingType)) {
                delta = 0.18;
                raw = 0.95;
            } else if (entry.id === 'redeploy') {
                delta = 0.12;
                raw = 0.88;
            } else if (entry.id === 'assault' && isGoalTarget) {
                delta = 0.14;
                raw = 0.92;
            } else if (entry.id === 'assault' && !isGoalTarget && targetSet.size > 0) {
                delta = -0.12;
                raw = 0.35;
            }
        } else if (goalType === WAR_GOAL_TYPES.FACILITY_STRIKE) {
            if (entry.id === 'recon' && isGoalTarget) {
                delta = 0.22;
                raw = 0.96;
            } else if (entry.id === 'strike' && isGoalTarget) {
                delta = 0.2;
                raw = 1;
            } else if (entry.id === 'air_sortie' && isGoalTarget) {
                delta = 0.16;
                raw = 0.92;
            }
        } else if (goalType === WAR_GOAL_TYPES.DETERRENCE) {
            if (entry.id === 'strike' && (isGoalTarget || targetSet.size === 0)) {
                delta = 0.18;
                raw = 0.96;
            } else if (entry.id === 'recon' && isGoalTarget) {
                delta = 0.16;
                raw = 0.9;
            } else if (entry.id === 'build' && ['fortification', 'air_defense_site', 'supply_depot'].includes(entry.intent.buildingType)) {
                delta = 0.14;
                raw = 0.88;
            }
        }

        if (Math.abs(delta) > Math.abs(bestDelta)) {
            bestDelta = delta;
            bestRaw = raw;
            matchedGoalType = delta > 0 ? goalType : null;
        }
    }

    return { delta: bestDelta, raw: bestRaw, matchedGoalType };
}

function ensureCommandIntentReason(intent, factionId, gameState, options = {}) {
    if (!intent || typeof intent !== 'object') {
        return intent;
    }
    if (typeof intent.reason === 'string' && intent.reason.trim().length > 0) {
        return intent;
    }

    const copy = getLocalPlannerCopy(options.responseLanguage);
    const isEn = normalizeResponseLanguage(options.responseLanguage) === 'en';
    const targetId = intent.targetTerritory ?? intent.territoryId ?? intent.targetStateId ?? null;
    const targetName = (targetId && gameState?.territories?.[targetId]?.name) || targetId || (isEn ? 'the theater' : '当前战区');
    const sourceId = intent.sourceTerritories?.[0] ?? null;
    const sourceName = (sourceId && gameState?.territories?.[sourceId]?.name) || sourceId || targetName;

    let fallbackReason = copy.plannerSummary;
    if (intent.type === COMMAND_INTENT_TYPES.SUPPLY) {
        fallbackReason = copy.supplyReason(sourceName, targetName, intent.amount ?? 1, intent.resourceType ?? 'supply');
    } else if (intent.type === COMMAND_INTENT_TYPES.BUILD) {
        fallbackReason = copy.buildReason(targetName, intent.buildingType ?? 'infrastructure');
    } else if (intent.type === COMMAND_INTENT_TYPES.ASSAULT || intent.type === COMMAND_INTENT_TYPES.FRONTLINE_ADVANCE) {
        fallbackReason = copy.assaultReason(sourceName, targetName);
    } else if (intent.type === COMMAND_INTENT_TYPES.RECON) {
        fallbackReason = copy.reconReason(sourceName, targetName);
    } else if (intent.type === COMMAND_INTENT_TYPES.MOVE || intent.type === COMMAND_INTENT_TYPES.MOVE_TO_TILE) {
        fallbackReason = copy.redeployReason(sourceName, targetName);
    } else if (intent.type === COMMAND_INTENT_TYPES.MUSTER) {
        fallbackReason = copy.musterReason(targetName);
    } else if (intent.type === COMMAND_INTENT_TYPES.STRIKE) {
        fallbackReason = isEn
            ? `Authorized strategic strike against verified target in ${targetName}.`
            : `对 ${targetName} 已核实高价值目标执行受控战略打击。`;
    } else if (intent.type === 'AUTONOMY_GOAL') {
        fallbackReason = isEn
            ? `Execute ${intent.kind ?? 'strategic'} goal in ${targetName}.`
            : `在 ${targetName} 执行 ${intent.kind ?? '战略'} 目标。`;
    }

    return {
        ...intent,
        reason: fallbackReason,
    };
}

/**
 * 选择下一项科技：在可研究（前置已满足）且未完成的节点里，
 * 结合民用与军用资源短缺、活跃战争目标、制裁与防空威胁进行统一优先级打分；
 * 无短缺/无状态输入时按成本升序稳定回退。
 */
function selectNextTechnologyId(faction, state = null) {
    const technology = faction?.technology ?? {};
    const completed = new Set(technology.completed ?? []);
    // 正在研究的那一项也要排除：否则会反复选中同一项，
    // 既浪费决策也掩盖"当前研究是否已停滞"的判断。
    const inProgressId = technology.researching?.technologyId ?? null;
    const available = Object.values(TECHNOLOGY_PROFILES)
        .filter((profile) => profile?.id && !completed.has(profile.id) && profile.id !== inProgressId)
        .filter((profile) => (profile.prerequisites ?? []).every((requiredId) => completed.has(requiredId)));

    if (available.length === 0) {
        return null;
    }

    if (!state || !faction?.id) {
        available.sort((left, right) => (left.cost ?? 0) - (right.cost ?? 0) || String(left.id).localeCompare(String(right.id)));
        return available[0]?.id ?? null;
    }

    const shortageProfile = factionShortageProfile(state, faction.id, state.pixelSandboxEnabled === true);
    const shortages = shortageProfile.shortagesByResource;
    const s = (resourceType) => shortages[resourceType] ?? 0;
    const diplomacy = summarizeDiplomacy(state, faction.id, { verbose: true });
    const atWar = (diplomacy.atWarWith?.length ?? 0) > 0;
    const activeGoalTypes = new Set((diplomacy.activeWarGoals ?? []).map((goal) => normalizeWarGoalType(goal.type)));
    const hasDeterrenceOrStrikeGoal = activeGoalTypes.has(WAR_GOAL_TYPES.FACILITY_STRIKE) || activeGoalTypes.has(WAR_GOAL_TYPES.DETERRENCE);
    const hasDefensiveGoal = activeGoalTypes.has(WAR_GOAL_TYPES.DEFENSIVE_BUFFER);
    const enemyHasStrategicLaunchers = Object.values(state.totalWarSandbox?.entities?.byId ?? {}).some((entity) => (
        entity
        && entity.factionId
        && entity.factionId !== faction.id
        && entity.state !== ENTITY_STATES.DEAD
        && (entity.type === BUILDING_ENTITY_TYPES.MISSILE_SILO || entity.type === VEHICLE_ENTITY_TYPES.MOBILE_MISSILE_LAUNCHER)
    ));
    const hasBlackout = Object.values(state.territories ?? {}).some((territory) => (
        territory?.owner === faction.id && territory.is_blackout
    ));
    const warExhaustion = Number(faction.warExhaustion) || 0;
    const underSanctions = (diplomacy.sanctionedBy?.length ?? 0) > 0;

    const scoreProfile = (profile) => {
        let urgency = 0;
        switch (profile.id) {
        case TECHNOLOGY_IDS.MODULAR_CITY_SERVICES:
            urgency = Math.max(s(RESOURCE_TYPES.FOOD), s(RESOURCE_TYPES.MEDICINE)) * 1.25;
            break;
        case TECHNOLOGY_IDS.SMART_GRID:
            urgency = Math.max(
                s(RESOURCE_TYPES.POWER) * 1.24,
                !completed.has(TECHNOLOGY_IDS.SMART_GRID) ? s(RESOURCE_TYPES.FUEL) * 0.78 : 0,
            );
            break;
        case TECHNOLOGY_IDS.AUTOMATED_LOGISTICS:
            urgency = Math.max(
                s(RESOURCE_TYPES.FUEL) * 1.28,
                s(RESOURCE_TYPES.INDUSTRIAL_MATERIALS) * 0.85,
                Math.max(...AMMUNITION_RESOURCE_TYPES.map((id) => s(id))) * 0.55,
            );
            break;
        case TECHNOLOGY_IDS.CIVIC_MATERIALS_STANDARDS:
            urgency = s(RESOURCE_TYPES.INDUSTRIAL_MATERIALS) * 1.18;
            break;
        case TECHNOLOGY_IDS.AI_COMMAND_ASSIST:
            urgency = Math.max(s(RESOURCE_TYPES.COMPUTE), s(RESOURCE_TYPES.CHIPS)) * 0.92;
            break;
        case TECHNOLOGY_IDS.SEMICONDUCTOR_FABRICATION:
            urgency = Math.max(s(RESOURCE_TYPES.COMPUTE), s(RESOURCE_TYPES.CHIPS)) * 1.26;
            break;
        case TECHNOLOGY_IDS.PRECISION_FIRES:
            urgency = Math.max(Math.max(...AMMUNITION_RESOURCE_TYPES.map((id) => s(id))) * 1.25, atWar ? 0.56 : 0);
            break;
        case TECHNOLOGY_IDS.DRONE_COORDINATION:
            urgency = Math.max(
                Math.max(...AMMUNITION_RESOURCE_TYPES.map((id) => s(id))) * 0.82,
                hasDeterrenceOrStrikeGoal ? 0.68 : 0,
                atWar ? 0.42 : 0,
            );
            break;
        case TECHNOLOGY_IDS.INTEGRATED_AIR_DEFENSE:
            urgency = (hasDefensiveGoal ? 0.76 : 0)
                + (enemyHasStrategicLaunchers ? 0.52 : 0)
                + (hasDeterrenceOrStrikeGoal ? 0.44 : 0)
                + (atWar ? 0.16 : 0);
            break;
        case TECHNOLOGY_IDS.STRATEGIC_DETERRENCE_PROTOCOL:
            urgency = (hasDeterrenceOrStrikeGoal ? 0.96 : 0)
                + (enemyHasStrategicLaunchers ? 0.36 : 0);
            break;
        case TECHNOLOGY_IDS.CRISIS_DIPLOMACY:
            urgency = (underSanctions ? 0.72 : 0)
                + (warExhaustion >= 40 ? 0.78 : 0);
            break;
        case TECHNOLOGY_IDS.CYBER_DEFENSE_MESH:
            urgency = hasBlackout ? 0.92 : 0;
            break;
        default:
            urgency = 0;
        }
        return urgency;
    };

    const ranked = available
        .map((profile) => ({
            profile,
            urgency: scoreProfile(profile),
        }))
        .sort((left, right) => (
            (right.urgency - left.urgency)
            || ((left.profile.cost ?? 0) - (right.profile.cost ?? 0))
            || String(left.profile.id).localeCompare(String(right.profile.id))
        ));

    return ranked[0]?.profile?.id ?? null;
}

/**
 * 把 intent 类型映射为承诺 id。承诺用于迟滞判断：
 * 分数接近时不轻易改变战略取向，避免势力行为反复横跳。
 */
function resolveCommitmentIdForIntent(intent) {
    const typeToCommitment = {
        [COMMAND_INTENT_TYPES.SUPPLY]: 'supply',
        [COMMAND_INTENT_TYPES.ASSAULT]: 'assault',
        [COMMAND_INTENT_TYPES.AMPHIBIOUS_ASSAULT]: 'amphibious',
        [COMMAND_INTENT_TYPES.AIR_SORTIE]: 'air_sortie',
        [COMMAND_INTENT_TYPES.NAVAL_OP]: 'naval_op',
        [COMMAND_INTENT_TYPES.MOVE]: 'redeploy',
        [COMMAND_INTENT_TYPES.BUILD]: 'build',
        [COMMAND_INTENT_TYPES.RECON]: 'recon',
        [COMMAND_INTENT_TYPES.MUSTER]: 'muster',
        [COMMAND_INTENT_TYPES.STRIKE]: 'strike',
    };
    return typeToCommitment[intent?.type] ?? null;
}

function resolveObjectiveForIntent(intent, copy) {
    if (intent.type === COMMAND_INTENT_TYPES.SUPPLY) {
        return copy.supplyObjective;
    }
    if (intent.type === COMMAND_INTENT_TYPES.STRIKE) {
        return intent.reason || copy.plannerSummary;
    }
    if (intent.type === COMMAND_INTENT_TYPES.ASSAULT) {
        return copy.assaultObjective;
    }
    if (intent.type === COMMAND_INTENT_TYPES.AMPHIBIOUS_ASSAULT) {
        return copy.amphibiousObjective;
    }
    if (intent.type === COMMAND_INTENT_TYPES.AIR_SORTIE) {
        return copy.airSortieObjective;
    }
    if (intent.type === COMMAND_INTENT_TYPES.NAVAL_OP) {
        return copy.navalOpObjective;
    }
    if (intent.type === COMMAND_INTENT_TYPES.BUILD) {
        return copy.buildObjective;
    }
    if (intent.type === COMMAND_INTENT_TYPES.RECON) {
        return copy.reconObjective;
    }
    if (intent.type === COMMAND_INTENT_TYPES.MOVE) {
        return copy.redeployObjective;
    }
    if (intent.type === COMMAND_INTENT_TYPES.MUSTER) {
        return copy.musterObjective;
    }
    return copy.waitObjective;
}

export const LOCAL_COMMAND_PLANNER_BUILDINGS = Object.freeze({
    CIVILIAN_FACTORY: 'civilian_factory',
    MILITARY_FACTORY: 'military_factory',
    FORTIFICATION: 'fortification',
    SUPPLY_DEPOT: 'supply_depot',
});

export const LOCAL_COMMAND_PLANNER_MODERN_ENTITY_TYPES = Object.freeze({
    BUILDINGS: BUILDING_ENTITY_TYPES,
    COMBAT: [...COMBAT_ENTITY_TYPES],
});
