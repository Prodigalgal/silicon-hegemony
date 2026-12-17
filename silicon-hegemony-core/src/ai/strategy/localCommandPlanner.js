import { COMBAT_ENTITY_TYPES, countActiveMissions, getOwnedTerritories } from './local/localPlannerWorld.js';
import { resolveFactionPersonality } from '../policy/aiPersonalityProfiles.js';
import { buildScoredIntentCandidates, selectSecondaryWartimeAssaultIntent } from './local/localPlannerCandidates.js';
import { selectWithHysteresis } from '../decisions/aiUtilityScoring.js';
import { resolveCurrentCommitment, roundUtilityNumber, summarizeUtilityBreakdown } from './local/localPlannerUtility.js';
import { TECHNOLOGY_PROFILES } from '../../game/technologyCatalog.js';
import { BUILDING_ENTITY_TYPES, COMMAND_INTENT_TYPES, ENTITY_STATES } from '../../game/totalWarSandboxSchema.js';
import { ACTION_TYPES } from '../../game/constants.js';
import { getAdjacentTerritories } from '../../game/mapUtils.js';
import { summarizeDiplomacy } from '../../game/diplomacySystem.js';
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
import { civilResearchPriority } from './civilResearchPriority.js';
import { getLocalPlannerCopy } from './local/localPlannerCopy.js';

export { shouldDeclareWarOnTarget } from './local/localPlannerUtility.js';
export { normalizeResponseLanguage, getLocalPlannerCopy };
export { factionHasTechnology } from './local/localPlannerWorld.js';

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
            const directives = (sit.recommendedDirectives || []).map((dir, idx) => ({
                ...dir,
                ...(dir.type === 'AUTONOMY_GOAL' ? {} : { createdBy: 'local_rules' }),
                priority: dir.type === 'AUTONOMY_GOAL' ? dir.priority ?? 2 : 82 - idx * 6,
            }));
            const selected = civicRanked && chooseCoordinatedCivicStep(civicRanked,civicResearch,faction);
            const currentIntents = selected?.goal ? [selected.goal] : selected?.researchSelection ? [] : directives;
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

    const intent = isPixelSandbox ? null : selectLocalRuleCommandIntent(factionId, gameState, options);
    const tacticalExtras = isPixelSandbox ? [] : buildWartimeFormationTacticalIntents(factionId, gameState);
    if (!intent) {
        return {
            commandIntents: tacticalExtras,
            proposals,
            researchSelection,
            memoryPatch: { shortTermObjective: copy.waitObjective },
            reasoningSummary: withCrisisContext(options.reasoningSummary || copy.noIntent),
        };
    }

    // 首选命令获准后，承诺随 aiMemories 持久化，供下一轮决策保持战略取向。
    const commitmentId = resolveCommitmentIdForIntent(intent);
    const secondaryAssault = intent.type === COMMAND_INTENT_TYPES.ASSAULT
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
    ];

    return {
        commandIntents,
        proposals,
        localPlannerPrimaryIntentId: intent.intentId,
        // 科技不占 Mission 队列：作为决策的附带选择，由引擎直接落地。
        researchSelection,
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
    return civicResearch?.technologyId ?? selectNextTechnologyId(faction);
}

export function selectNextTechnologyForFaction(faction, state = null) {
    return resolveLocalResearchChoice(faction, state, civilResearchPriority(state, faction));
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
    const candidates = buildScoredIntentCandidates(factionId, gameState, options, personality);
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

    // 把分数与明细带回 intent，供 UI / 调试解释"为什么这么做"。
    return {
        ...selected.intent,
        utilityScore: roundUtilityNumber(selected.score),
        utilityBreakdown: summarizeUtilityBreakdown(selected.breakdown),
        commitmentSwitched: switched,
    };
}

/**
 * 选择下一项科技：在可研究（前置已满足）且未完成的节点里按成本升序取第一项。
 *
 * 科技不通过 Mission 链路执行（研发是即时状态变更，不是部队行动），
 * 因此这里只负责"选哪一项"，由引擎在决策落地时直接调用科技系统开始研究。
 */
function selectNextTechnologyId(faction) {
    const technology = faction?.technology ?? {};
    const completed = new Set(technology.completed ?? []);
    // 正在研究的那一项也要排除：否则会反复选中同一项，
    // 既浪费决策也掩盖"当前研究是否已停滞"的判断。
    const inProgressId = technology.researching?.technologyId ?? null;
    const candidates = Object.values(TECHNOLOGY_PROFILES)
        .filter((profile) => profile?.id && !completed.has(profile.id) && profile.id !== inProgressId)
        .filter((profile) => (profile.prerequisites ?? []).every((requiredId) => completed.has(requiredId)))
        .sort((left, right) => (left.cost ?? 0) - (right.cost ?? 0) || String(left.id).localeCompare(String(right.id)));

    return candidates[0]?.id ?? null;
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
    };
    return typeToCommitment[intent?.type] ?? null;
}

function resolveObjectiveForIntent(intent, copy) {
    if (intent.type === COMMAND_INTENT_TYPES.SUPPLY) {
        return copy.supplyObjective;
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
