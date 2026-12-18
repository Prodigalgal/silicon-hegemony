import {
    BUILDING_TYPE_BY_INTENT,
    COMMAND_TO_MISSION_TYPE,
    getMissionEntityEligibility,
    nextMissionId,
    normalizeBuildingType,
    normalizeInterceptionPolicy,
    normalizeStrategicSalvoSize,
    normalizeWeaponType,
    recordCommandIntent,
    recordRejectedCommandIntent,
    reserveMissionCost,
    resolveNow,
    resolveSourceTerritoryIds,
    resolveTargetTerritoryId,
    selectAssignableEntities,
    validateAssignment,
    validateCommandIntent,
} from './missions/missionOrders.js';
import {
    ADVANCING_MISSION_STATUSES,
    DEFAULT_MISSION_DURATION_MS,
    TERMINAL_MISSION_STATUSES,
    appendMissionEvent,
    ensureTotalWarSandbox,
    shouldReindexEntitiesAfterMissionAdvance,
    upsertMission,
} from './missions/missionState.js';
import { applyCampaignFacilityConstruction, applyCampaignMissionApDeduction, isCampaignFormationGame, resolveCampaignMissionAssignment } from './formations/missionFormationAdapter.js';
import { syncTerritoryArmyFromLiveFormations } from './formations/formationApRules.js';
import { formatMissionTypeLabel } from './formatters/combatTextFormatter.js';
import { findFriendlyEscapeTerritory } from './combat/frontlineAttrition.js';
import {
    applySupplyConvoyCargoTransfer,
    buildMissionCargoManifest,
    buildMissionLogisticsModifiers,
    resolveMissionDurationMs,
    roundMissionNumber,
} from './missions/missionLogistics.js';
import {
    BUILDING_ENTITY_TYPES,
    ENTITY_CATEGORIES,
    ENTITY_STATES,
    MISSION_STATUSES,
    MISSION_TYPES,
    createMission,
    createWorldEntity,
    indexMissions,
    indexWorldEntities,
    updateWorldEntityInIndexes,
} from './totalWarSandboxSchema.js';
import { findFriendlyLandPath, getAdjacentTerritories } from './mapUtils.js';
import {
    WAR_GOAL_TYPES,
    areFactionsAllied,
    canShareTerritoryAccess,
    escalateHostilitiesToWar,
    evaluateStrategicStrikeLegality,
    getAlliedFactionIds,
    getTerritoryControllerIds,
} from './diplomacySystem.js';
import {
    applyMissionEntityAssignment,
    buildEntityOriginsById,
    moveAssignedEntitiesToTarget,
    releaseMissionEntities,
    updateAssignedEntityPositions,
} from './missions/missionMovement.js';
import { completeAssaultMission, processRunningAssaultMission } from './missions/assaultMission.js';
import {
    completeAirSortieMission,
    completeNavalOperationMission,
    isAssaultMissionType,
    normalizeAirMissionMode,
    normalizeNavalMissionMode,
} from './missions/airNavalMission.js';
import { settleIdleOccupationIfUnengaged } from './combat/frontlineResolutionSystem.js';
import { completeAirborneDropMission } from './tacticalOperations.js';
import { appendCombatEvent } from './missions/missionState.js';
import { COMBAT_EVENT_TYPES } from './totalWarSandboxSchema.js';
import { incrementFactionChronicleStat } from './matchChronicleAnalytics.js';
import { markPendingRenderEntityDelta } from '../engine/renderDeltaTracker.js';
import { isRetiredGroundIntent, isRetiredGroundMission, PIXEL_GROUND_FORMATION_ERROR } from './formations/pixelFormationRules.js';
import { planNavalRecall, planPhysicalNavalMission } from './missions/airNaval/navalMissionMotion.js';
import { planPhysicalAirMission } from './missions/airNaval/airMissionMotion.js';
import { advancePhysicalAirSortie, canCancelTransfer, recallPhysicalAirSortie } from './missions/airNaval/formationAirOperations.js';
import { reconcileCarrierFlights, reconcileParkedAircraft } from './missions/airNaval/flightDiversions.js';
import { RESOURCE_TYPES } from './economyResourceCatalog.js';
import {
    calculateStrategicInterceptionChance,
    isStrategicInterceptorEntity,
    selectStrategicWeaponProfileForEntity,
} from './strategicWeaponCatalog.js';
import {
    STRATEGIC_COVERAGE_RADII,
    STRATEGIC_INTERCEPTOR_DEFAULT_AMMO,
    STRATEGIC_INTERCEPTOR_DEFAULT_COOLDOWN_MS,
    STRATEGIC_INTERCEPTOR_MAX_ENGAGEMENTS_PER_STRIKE,
    buildStrategicInterceptionPowerReadiness,
    buildStrategicRadarPowerQuality,
    consumeStrategicLauncherMissile,
    getStrategicLauncherStockpile,
    isStrategicInterceptorReady,
    selectStrategicInterceptorCoverageEntries,
    selectStrategicRadarCoverageEntries,
    strategicMapPositionFromLonLat,
} from './strategicCoverage.js';
import { appendUniqueLimited, buildMissionBattleReport, mergeMissionBattleReport } from './missions/missionBattleReport.js';
import {
    applyEntityDamage,
    deterministicCombatRoll,
    getCombatProfile,
    updateEntityWeaponCooldown,
} from './missions/missionCombat.js';
import { resolveLogisticsAndAirDefenseModifiers } from './unifiedModifiers.js';
import { damageTacticalTileInfrastructure, hasTacticalTileMap } from './tactical/tacticalTileState.js';
import { damageWorldSite } from './sovereignty/worldSites.js';
import { isStrategicLauncherOperational } from './strategicLauncherSites.js';

const MISSION_PREPARE_MS = 1000;
const AMPHIBIOUS_PREPARE_MS = 5000;
export const STRATEGIC_COMPUTE_SHORTAGE_THRESHOLD = 0.15;
export const STRATEGIC_COMPUTE_SHORTAGE_MIN_MODIFIER = 0.55;
export const AREA_AIR_DEFENSE_OVERLAP_BONUS_PER_SITE = 0.05;
export const AREA_AIR_DEFENSE_MAX_SITE_OVERLAP_BONUS = 0.15;
export const AREA_AIR_DEFENSE_MULTI_TERRITORY_BONUS = 0.04;

export function createMissionFromCommandIntent(state, intent = {}, options = {}) {
    const errors = state?.pixelSandboxEnabled && (isRetiredGroundIntent(intent.type) || isRetiredGroundMission(intent.missionType))
        ? [PIXEL_GROUND_FORMATION_ERROR]
        : validateCommandIntent(state, intent);
    if (errors.length > 0) {
        recordRejectedCommandIntent(state, intent, errors, options);
        return { ok: false, errors };
    }

    ensureTotalWarSandbox(state);
    const sandbox = state.totalWarSandbox;
    const missionType = COMMAND_TO_MISSION_TYPE[intent.type] ?? intent.missionType;
    const sourceTerritoryIds = resolveSourceTerritoryIds(intent);
    const targetTerritoryId = resolveTargetTerritoryId(intent);
    const now = resolveNow(state, options);

    let strikeAuthorization = null;
    if (missionType === MISSION_TYPES.STRATEGIC_STRIKE && targetTerritoryId) {
        const effectiveCreatedBy = options.createdBy || intent.createdBy || 'command_intent';
        const attackerFaction = state.factions?.[intent.factionId];
        const strikeLegality = evaluateStrategicStrikeLegality(state, intent, {
            nowMs: now,
            allowUndeclared: options.allowUndeclared === true,
            retaliation: options.retaliation === true || intent.strikeJustification === 'retaliation',
            deterrence: options.deterrence === true || intent.strikeJustification === 'deterrence',
        });
        const enforceStrictDiplomacy = Boolean(
            options.enforceDiplomacy === true
            || intent.enforceDiplomacy === true
            || state.totalWarSandbox?.diplomacy?.strictStrikeGating === true
            || effectiveCreatedBy === 'ai'
            || effectiveCreatedBy === 'local_rules'
            || (attackerFaction && !attackerFaction.isHuman),
        );
        const hardDiplomacyBlock = strikeLegality.reason === 'target_is_allied'
            || strikeLegality.reason === 'ceasefire_active';
        if (!strikeLegality.ok && (enforceStrictDiplomacy || hardDiplomacyBlock)) {
            const errorMessage = `${strikeLegality.reason}: ${strikeLegality.message}`;
            recordRejectedCommandIntent(state, intent, [errorMessage], options);
            return {
                ok: false,
                errors: [errorMessage],
                diplomacyRejection: strikeLegality,
            };
        }
        strikeAuthorization = strikeLegality.authorization ?? (strikeLegality.ok ? 'authorized' : 'sandbox_override');
    }
    const isEligible = getMissionEntityEligibility(state, intent, missionType, targetTerritoryId);
    const defaultCandidates = selectAssignableEntities(sandbox, intent.factionId, sourceTerritoryIds, missionType, intent.entityPolicy, isEligible);
    const campaignAssignment = resolveCampaignMissionAssignment({
        state,
        sandbox,
        factionId: intent.factionId,
        sourceTerritoryIds,
        targetTerritoryId,
        missionType,
        entityPolicy: intent.entityPolicy,
        defaultCandidates,
        isEligible,
    });
    const assignedEntityIds = campaignAssignment.entityIds;
    const assignmentError = campaignAssignment.error
        || (campaignAssignment.bypassEntityRequirement ? null : validateAssignment(missionType, assignedEntityIds));
    if (assignmentError) {
        recordRejectedCommandIntent(state, intent, [assignmentError], options);
        return { ok: false, errors: [assignmentError] };
    }
    const navalPlan = missionType === MISSION_TYPES.NAVAL_OPERATION
        ? planPhysicalNavalMission(state, assignedEntityIds, targetTerritoryId) : null;
    const airPlan = missionType === MISSION_TYPES.AIR_SORTIE
        ? planPhysicalAirMission(state, assignedEntityIds, targetTerritoryId, intent) : null;
    const routeError = navalPlan?.error ?? airPlan?.error;
    if (routeError) {
        recordRejectedCommandIntent(state, intent, [routeError], options);
        return { ok: false, errors: [routeError] };
    }
    const logisticsModifiers = buildMissionLogisticsModifiers(state, missionType, sourceTerritoryIds, assignedEntityIds);
    const formationApSpent = applyCampaignMissionApDeduction({
        state,
        sandbox,
        missionType,
        assignedEntityIds,
        targetTerritoryId,
    });

    let effectiveSourceTerritoryIds = sourceTerritoryIds;
    if (effectiveSourceTerritoryIds.length === 0 && missionType === MISSION_TYPES.RECON) {
        const fromEntities = [...new Set(assignedEntityIds.map((id) => sandbox.entities.byId?.[id]?.territoryId).filter(Boolean))];
        if (fromEntities.length > 0) {
            effectiveSourceTerritoryIds = fromEntities;
        } else if (targetTerritoryId) {
            const adjOwned = getAdjacentTerritories(targetTerritoryId)
                .find((tid) => state.territories?.[tid]?.owner === intent.factionId);
            const fallbackOwned = adjOwned
                || Object.values(state.territories || {}).find((t) => t?.owner === intent.factionId)?.id
                || null;
            effectiveSourceTerritoryIds = fallbackOwned ? [fallbackOwned] : [];
        }
    }

    const initialTargetOwner = targetTerritoryId ? (state.territories?.[targetTerritoryId]?.owner ?? null) : null;
    reserveMissionCost(state, intent, missionType);
    // 发起跨境突击、两栖登陆、敌后空降或战略打击敌对势力领土时，自动进入正式交战（WAR）状态并建立战争目标
    if (
        (
            isAssaultMissionType(missionType)
            || missionType === MISSION_TYPES.AIRBORNE_DROP
            || missionType === MISSION_TYPES.STRATEGIC_STRIKE
        )
        && targetTerritoryId
    ) {
        const targetTerritory = state.territories?.[targetTerritoryId];
        const targetControllers = getTerritoryControllerIds(targetTerritory);
        targetControllers.forEach((ctrlId) => {
            if (ctrlId && ctrlId !== intent.factionId && state.factions?.[ctrlId] && !areFactionsAllied(state, intent.factionId, ctrlId)) {
                escalateHostilitiesToWar(state, intent.factionId, ctrlId, {
                    nowMs: now,
                    targetTerritoryId,
                    goalType: missionType === MISSION_TYPES.STRATEGIC_STRIKE
                        ? WAR_GOAL_TYPES.FACILITY_STRIKE
                        : WAR_GOAL_TYPES.BORDER_PRESSURE,
                    reason: missionType === MISSION_TYPES.STRATEGIC_STRIKE
                        ? 'strategic_strike'
                        : (missionType === MISSION_TYPES.AIRBORNE_DROP
                            ? 'airborne_drop'
                            : (missionType === MISSION_TYPES.AMPHIBIOUS_ASSAULT ? 'amphibious_assault' : 'border_assault')),
                });
            }
        });
    }
    const baseMissionDurationMs = resolveMissionDurationMs(intent, missionType, logisticsModifiers);
    const edgeDurationMult = Number.isFinite(campaignAssignment.durationMultiplier) && campaignAssignment.durationMultiplier > 0
        ? campaignAssignment.durationMultiplier
        : 1;
    let routeTerritoryIds = null;
    if (
        (missionType === MISSION_TYPES.MOVE_TO_TERRITORY || missionType === MISSION_TYPES.SUPPLY_CONVOY)
        && effectiveSourceTerritoryIds.length > 0
        && targetTerritoryId
    ) {
        const adjacencyById = state?.campaignMap?.adjacencyById || null;
        const alliedFactionIds = getAlliedFactionIds(state, intent.factionId);
        for (const srcId of effectiveSourceTerritoryIds) {
            const foundPath = findFriendlyLandPath(
                srcId,
                targetTerritoryId,
                intent.factionId,
                state.territories,
                adjacencyById,
                { allowStrandedStart: true, campaignMap: state?.campaignMap || null, alliedFactionIds },
            );
            if (foundPath && foundPath.length >= 2) {
                routeTerritoryIds = foundPath;
                break;
            }
        }
        if (!routeTerritoryIds && effectiveSourceTerritoryIds[0] !== targetTerritoryId) {
            routeTerritoryIds = [effectiveSourceTerritoryIds[0], targetTerritoryId];
        }
    }
    const routeHops = Array.isArray(routeTerritoryIds) && routeTerritoryIds.length >= 2
        ? (routeTerritoryIds.length - 1)
        : 1;
    const multiHopDurationMult = routeHops > 1 ? Math.min(4.5, 1 + (routeHops - 1) * 0.55) : 1;
    const requestedDurationMs = Number.isFinite(intent.durationMs) && intent.durationMs > 0
        ? baseMissionDurationMs
        : Math.round(baseMissionDurationMs * edgeDurationMult * multiHopDurationMult);
    const effectiveMissionDurationMs = Math.max(requestedDurationMs, navalPlan?.minDurationMs ?? 0, airPlan?.minDurationMs ?? 0);
    const assignedEntitiesSnapshot = assignedEntityIds
        .map((id) => sandbox.entities.byId?.[id])
        .filter((e) => e && e.state !== ENTITY_STATES.DEAD);
    const initTotalHp = assignedEntitiesSnapshot.reduce((s, e) => s + (e.hp ?? e.maxHp ?? 0), 0);
    const initTotalMaxHp = assignedEntitiesSnapshot.reduce((s, e) => s + Math.max(1, e.maxHp ?? e.hp ?? 1), 0);
    const initialAttackHealthRatio = initTotalMaxHp > 0 ? Number((initTotalHp / initTotalMaxHp).toFixed(3)) : 1;

    const mission = createMission({
        id: options.id || nextMissionId(state),
        type: missionType,
        factionId: intent.factionId,
        status: MISSION_STATUSES.PREPARING,
        sourceTerritoryIds: effectiveSourceTerritoryIds,
        targetTerritoryId,
        assignedEntityIds,
        createdBy: options.createdBy || intent.createdBy || 'command_intent',
        intentSummary: intent.reason || intent.intentSummary || '',
        createdAtMs: now,
        startedAtMs: now,
        metadata: {
            airMission: normalizeAirMissionMode(intent.airMission),
            ...(airPlan && { airFlightPlansById: airPlan.flights }),
            apCostSpent: formationApSpent,
            buildingType: normalizeBuildingType(intent.buildingType),
            cargoManifest: buildMissionCargoManifest(intent, missionType),
            commandIntentType: intent.type,
            durationMs: effectiveMissionDurationMs,
            entityOriginsById: buildEntityOriginsById(sandbox, assignedEntityIds),
            initialAttackHealthRatio,
            initialTargetOwner,
            interceptionPolicy: normalizeInterceptionPolicy(intent.interceptionPolicy),
            isAmphibious: missionType === MISSION_TYPES.AMPHIBIOUS_ASSAULT,
            logisticsModifiers,
            navalMission: normalizeNavalMissionMode(intent.navalMission),
            ...(navalPlan && { navalVoyagesById: navalPlan.voyages, navalContactProgress: navalPlan.contactProgress }),
            prepareUntilMs: now + (missionType === MISSION_TYPES.AMPHIBIOUS_ASSAULT ? AMPHIBIOUS_PREPARE_MS : MISSION_PREPARE_MS),
            routeTerritoryIds,
            salvoSize: normalizeStrategicSalvoSize(intent.salvoSize),
            ...(strikeAuthorization ? { strikeAuthorization } : {}),
            targetEntityId: intent.targetEntityId || null,
            weaponType: normalizeWeaponType(intent.weaponType),
        },
    });

    applyMissionEntityAssignment(sandbox, mission, MISSION_STATUSES.PREPARING);
    upsertMission(sandbox, mission);
    appendMissionEvent(sandbox, {
        type: 'mission_created',
        missionId: mission.id,
        factionId: mission.factionId,
        territoryIds: [...mission.sourceTerritoryIds, mission.targetTerritoryId].filter(Boolean),
        message: `${formatMissionTypeLabel(mission.type, 'zh')}任务已创建。`,
        occurredAtMs: now,
    });
    if (missionType === MISSION_TYPES.AMPHIBIOUS_ASSAULT && targetTerritoryId) {
        incrementFactionChronicleStat(state, mission.factionId, 'amphibiousLandings', 1);
        appendCombatEvent(sandbox, {
            type: COMBAT_EVENT_TYPES.AMPHIBIOUS_LANDING,
            missionId: mission.id,
            factionId: mission.factionId,
            sourceTerritoryId: effectiveSourceTerritoryIds[0] ?? null,
            territoryId: targetTerritoryId,
            at: Date.now(),
            occurredAtMs: now,
            message: `${state.factions?.[mission.factionId]?.name || mission.factionId} 发起跨海两栖登陆 ${state.territories?.[targetTerritoryId]?.name || targetTerritoryId}！`,
        });
    }
    recordCommandIntent(state, intent, { missionId: mission.id, status: 'accepted' }, options);

    return { ok: true, mission };
}

export function advanceTotalWarSandboxMissions(state, deltaMs, options = {}) {
    ensureTotalWarSandbox(state);
    const sandbox = state.totalWarSandbox;
    const now = resolveNow(state, options);
    const effectiveDelta = Math.max(0, Number(deltaMs) || 0);
    const missions = Object.values(sandbox.missions.byId || {});
    const hasAdvancingMission = missions.some((mission) => mission?.id && ADVANCING_MISSION_STATUSES.has(mission.status));
    if (state.pixelSandboxEnabled) reconcileParkedAircraft(sandbox, now);
    if (!hasAdvancingMission) {
        return state;
    }
    const shouldReindexEntities = shouldReindexEntitiesAfterMissionAdvance(missions, effectiveDelta);

    const updatedMissions = missions.map((mission) => {
        if (
            !mission?.id
            || TERMINAL_MISSION_STATUSES.has(mission.status)
            || mission.status === MISSION_STATUSES.PAUSED
            || mission.type === MISSION_TYPES.MOVE_TO_POINT
            || mission.type === MISSION_TYPES.ADVANCE_TO_POINT
            || mission.type === MISSION_TYPES.MOVE_TO_TILE
            || mission.type === MISSION_TYPES.ASSAULT_TILE
            || mission.type === MISSION_TYPES.FRONTLINE_ADVANCE
        ) {
            return mission;
        }

        if (mission.status === MISSION_STATUSES.PREPARING) {
            const prepareUntilMs = mission.metadata?.prepareUntilMs ?? mission.startedAtMs ?? now;
            if (now < prepareUntilMs) {
                return mission;
            }
            const runningMission = {
                ...mission,
                status: MISSION_STATUSES.RUNNING,
                startedAtMs: mission.startedAtMs ?? now,
                metadata: {
                    ...mission.metadata,
                    runningStartedAtMs: now,
                },
            };
            applyMissionEntityAssignment(sandbox, runningMission, MISSION_STATUSES.RUNNING);
            appendMissionEvent(sandbox, {
                type: 'mission_started',
                missionId: mission.id,
                factionId: mission.factionId,
                territoryIds: [mission.targetTerritoryId, ...mission.sourceTerritoryIds].filter(Boolean),
                message: `${formatMissionTypeLabel(mission.type, 'zh')}任务开始执行。`,
                occurredAtMs: now,
            });
            return runningMission;
        }

        const recovery = reconcileCarrierFlights(state, mission, now);
        if (recovery !== mission) {
            mission = recovery;
            sandbox.missions.byId[mission.id] = recovery;
        }
        const durationMs = Math.max(1, mission.metadata?.durationMs ?? DEFAULT_MISSION_DURATION_MS);
        const rawNextProgress = Math.min(1, mission.progress + (effectiveDelta / durationMs));
        const runningElapsedMs = Math.max(0, now - (mission.metadata?.runningStartedAtMs ?? mission.startedAtMs ?? now));
        // 战役模式突击任务由真实战线交火（占领/防线崩塌/战损撤退）驱动，配合 10x 拟真战争拉长节律，允许持久拉锯战不被超时强行打断
        const maxSustainMs = mission.type === MISSION_TYPES.AMPHIBIOUS_ASSAULT ? 1800000 : 1200000;
        const sustainCampaignAssault = (
            isCampaignFormationGame(state)
            && isAssaultMissionType(mission.type)
            && rawNextProgress >= 0.92
            && runningElapsedMs < maxSustainMs
        );
        const nextProgress = sustainCampaignAssault ? 0.92 : rawNextProgress;
        if (mission.metadata?.airFlightPlansById) {
            return advancePhysicalAirSortie(state, { ...mission, progress: nextProgress }, now);
        }
        if (!mission.metadata?.navalRecall && mission.metadata?.navalContactProgress > 0 && nextProgress >= mission.metadata.navalContactProgress
            && mission.metadata.navalActionResolvedAtMs == null) {
            const engaged = completeNavalOperationMission(state, {
                ...mission, progress: mission.metadata.navalContactProgress,
            }, now, { continueVoyage: true });
            if (TERMINAL_MISSION_STATUSES.has(engaged.status)) return engaged;
            const continuing = { ...engaged, progress: nextProgress };
            return nextProgress >= 1 ? completeMission(state, continuing, now) : continuing;
        }
        if (nextProgress < 1) {
            // 地面机动与补给车队行进中实时校验后续寻路路径：若途中经过地块或目的地被敌军占领，绝不允许穿过敌占区，优先动态绕行否则就近友区停驻
            if (mission.type === MISSION_TYPES.MOVE_TO_TERRITORY || mission.type === MISSION_TYPES.SUPPLY_CONVOY) {
                const routeCheck = reconcileFriendlyTransitRoute(state, mission, nextProgress, now);
                if (routeCheck.abortedMission) {
                    return routeCheck.abortedMission;
                }
                const effectiveMission = routeCheck.mission;
                const effectiveProgress = routeCheck.progress;
                updateAssignedEntityPositions(sandbox, state.territories, effectiveMission, effectiveProgress);
                return {
                    ...effectiveMission,
                    progress: effectiveProgress,
                };
            }
            updateAssignedEntityPositions(sandbox, state.territories, mission, nextProgress);
            if (isAssaultMissionType(mission.type)) {
                return processRunningAssaultMission(state, {
                    ...mission,
                    progress: nextProgress,
                }, effectiveDelta, now);
            }
            return {
                ...mission,
                progress: nextProgress,
            };
        }

        const completedMission = completeMission(state, mission, now);
        return completedMission;
    });

    sandbox.missions = indexMissions(updatedMissions);
    if (shouldReindexEntities) {
        sandbox.entities = indexWorldEntities(Object.values(sandbox.entities.byId || {}));
    }
    return state;
}

export function cancelMission(state, missionId, reason = 'mission cancelled', { immediate = false } = {}) {
    ensureTotalWarSandbox(state);
    const sandbox = state.totalWarSandbox;
    const mission = sandbox.missions.byId?.[missionId];
    if (!mission || TERMINAL_MISSION_STATUSES.has(mission.status)) {
        return { ok: false, errors: ['mission is not cancellable'] };
    }
    if (!canCancelTransfer(mission)) return { ok: false, errors: ['转场飞机已进入起飞流程，完成降落后才能重新调度。'] };
    const recalledAirSortie = recallPhysicalAirSortie(mission, reason);
    if (recalledAirSortie) {
        upsertMission(sandbox, recalledAirSortie);
        return { ok: true, mission: recalledAirSortie };
    }
    if (!immediate && mission.progress > 0 && mission.metadata?.navalVoyagesById) {
        if (mission.metadata.navalRecall) return { ok: true, mission };
        const returnPlan = planNavalRecall(state, mission);
        const recalled = {
            ...mission,
            status: MISSION_STATUSES.RUNNING,
            progress: returnPlan ? 0 : mission.progress,
            metadata: { ...mission.metadata, ...returnPlan, navalRecall: true, navalRecallReason: reason },
        };
        upsertMission(sandbox, recalled);
        return { ok: true, mission: recalled };
    }

    const cancelled = {
        ...mission,
        status: MISSION_STATUSES.CANCELLED,
        failureReason: reason,
    };
    releaseMissionEntities(sandbox, cancelled);
    upsertMission(sandbox, cancelled);
    if (isAssaultMissionType(mission.type) && mission.targetTerritoryId) {
        settleIdleOccupationIfUnengaged(sandbox, mission.targetTerritoryId, mission.id, 0);
    }
    appendMissionEvent(sandbox, {
        type: 'mission_cancelled',
        missionId,
        factionId: mission.factionId,
        territoryIds: [mission.targetTerritoryId, ...mission.sourceTerritoryIds].filter(Boolean),
        message: reason,
        occurredAtMs: 0,
    });
    return { ok: true, mission: cancelled };
}

function haltTransitMissionAtFriendlyTerritory(state, mission, safeTerritoryId, reason, now) {
    const sandbox = state.totalWarSandbox;
    const safeDest = (safeTerritoryId && state.territories?.[safeTerritoryId]?.owner === mission.factionId)
        ? state.territories[safeTerritoryId]
        : findFriendlyEscapeTerritory(state, safeTerritoryId || mission.sourceTerritoryIds?.[0] || mission.targetTerritoryId, mission.factionId);
    if (safeDest) {
        (mission.assignedEntityIds || []).forEach((eid, idx) => {
            const e = sandbox.entities?.byId?.[eid];
            if (!e || e.state === ENTITY_STATES.DEAD) return;
            sandbox.entities.byId[eid] = {
                ...e,
                territoryId: safeDest.id,
                state: ENTITY_STATES.IDLE,
                missionId: null,
                position: {
                    longitude: safeDest.longitude ?? 0,
                    latitude: safeDest.latitude ?? 0,
                    localX: 0.36 + (idx % 3) * 0.14,
                    localY: 0.48,
                    altitude: 0,
                },
            };
            markPendingRenderEntityDelta(sandbox.render, eid);
        });
        sandbox.entities = indexWorldEntities(Object.values(sandbox.entities.byId || {}));
        [...(mission.sourceTerritoryIds || []), safeDest.id].filter(Boolean).forEach((tid) => {
            if (!Object.isFrozen(state.territories?.[tid])) {
                syncTerritoryArmyFromLiveFormations(state, tid);
            }
        });
    } else {
        releaseMissionEntities(sandbox, mission);
    }
    appendMissionEvent(sandbox, {
        type: 'mission_failed',
        missionId: mission.id,
        factionId: mission.factionId,
        territoryIds: [safeDest?.id, mission.targetTerritoryId].filter(Boolean),
        message: reason,
        occurredAtMs: now,
    });
    return {
        ...mission,
        status: MISSION_STATUSES.FAILED,
        failureReason: reason,
    };
}

function reconcileFriendlyTransitRoute(state, mission, nextProgress, now) {
    const rawRoute = Array.isArray(mission.metadata?.routeTerritoryIds) && mission.metadata.routeTerritoryIds.length >= 2
        ? mission.metadata.routeTerritoryIds
        : [mission.sourceTerritoryIds?.[0], mission.targetTerritoryId].filter(Boolean);
    if (rawRoute.length < 2) {
        return { mission, progress: nextProgress, abortedMission: null };
    }

    const segCount = rawRoute.length - 1;
    const prevProgress = Math.max(0, Math.min(0.9999, Number(mission.progress) || 0));
    const currentIdx = Math.min(segCount - 1, Math.floor(prevProgress * segCount));
    const upcomingNodes = rawRoute.slice(currentIdx + 1);
    const blockedNode = upcomingNodes.find((tid) => !canShareTerritoryAccess(state, mission.factionId, state.territories?.[tid]));
    if (!blockedNode) {
        return { mission, progress: nextProgress, abortedMission: null };
    }

    // 定位当前已到达的最后一个己方或同盟安全节点（绝不跨入敌占节点）
    let anchorTid = null;
    for (let i = currentIdx; i >= 0; i -= 1) {
        const candidateId = rawRoute[i];
        if (canShareTerritoryAccess(state, mission.factionId, state.territories?.[candidateId])) {
            anchorTid = candidateId;
            break;
        }
    }
    const targetTerritory = state.territories?.[mission.targetTerritoryId];
    const adjacencyById = state?.campaignMap?.adjacencyById || null;
    const alliedFactionIds = getAlliedFactionIds(state, mission.factionId);

    // 若目的地仍属己方或同盟且存在另一条友方绕行路线，实时平滑切换绕行路线
    if (anchorTid && canShareTerritoryAccess(state, mission.factionId, targetTerritory) && anchorTid !== mission.targetTerritoryId) {
        const newRoute = findFriendlyLandPath(
            anchorTid,
            mission.targetTerritoryId,
            mission.factionId,
            state.territories,
            adjacencyById,
            { campaignMap: state?.campaignMap || null, alliedFactionIds },
        );
        if (newRoute && newRoute.length >= 2) {
            const newHops = newRoute.length - 1;
            const baseSingleHopMs = Math.max(6000, Math.round((mission.metadata?.durationMs ?? DEFAULT_MISSION_DURATION_MS) / Math.max(1, segCount)));
            const newDurationMs = Math.round(baseSingleHopMs * Math.min(4.5, 1 + (newHops - 1) * 0.55));
            const reroutedMission = {
                ...mission,
                sourceTerritoryIds: [anchorTid],
                metadata: {
                    ...(mission.metadata || {}),
                    routeTerritoryIds: newRoute,
                    durationMs: newDurationMs,
                    reroutedAtMs: now,
                },
            };
            return {
                mission: reroutedMission,
                progress: Math.min(0.08, Math.max(0.02, nextProgress - prevProgress)),
                abortedMission: null,
            };
        }
    }

    const reason = !canShareTerritoryAccess(state, mission.factionId, targetTerritory)
        ? '目的地在机动途中易手，部队已自动回撤至友好后方。'
        : '行军路线被敌军截断，部队已在友方区域停止推进。';
    return {
        mission,
        progress: prevProgress,
        abortedMission: haltTransitMissionAtFriendlyTerritory(state, mission, anchorTid, reason, now),
    };
}

function completeMission(state, mission, now) {
    const sandbox = state.totalWarSandbox;
    if (mission.metadata?.navalRecall) {
        const recalled = { ...mission, status: MISSION_STATUSES.CANCELLED, progress: 1,
            failureReason: mission.metadata.navalRecallReason };
        releaseMissionEntities(sandbox, recalled);
        appendMissionEvent(sandbox, {
            type: 'mission_cancelled', missionId: mission.id, factionId: mission.factionId,
            territoryIds: mission.sourceTerritoryIds, message: '舰船已按航线安全返港。', occurredAtMs: now,
        });
        return recalled;
    }
    const effectedMission = applyMissionCompletionEffect(state, mission, now) || mission;
    if (TERMINAL_MISSION_STATUSES.has(effectedMission.status)) {
        return effectedMission;
    }
    const completed = {
        ...effectedMission,
        status: MISSION_STATUSES.COMPLETED,
        progress: 1,
    };
    releaseMissionEntities(sandbox, completed);
    appendMissionEvent(sandbox, {
        type: 'mission_completed',
        missionId: mission.id,
        factionId: mission.factionId,
        territoryIds: [mission.targetTerritoryId, ...mission.sourceTerritoryIds].filter(Boolean),
        message: `${formatMissionTypeLabel(mission.type, 'zh')}任务已完成。`,
        occurredAtMs: now,
    });
    return completed;
}

function applyMissionCompletionEffect(state, mission, now) {
    if (mission.type === MISSION_TYPES.CONSTRUCT_BUILDING) {
        if (mission.metadata?.buildingType === BUILDING_ENTITY_TYPES.MISSILE_SILO
            && state.territories?.[mission.targetTerritoryId]?.owner !== mission.factionId) {
            const sandbox = state.totalWarSandbox;
            const failureReason = '施工行省已失去控制，发射井未能完工。';
            releaseMissionEntities(sandbox, mission);
            appendMissionEvent(sandbox, {
                type: 'mission_failed',
                missionId: mission.id,
                factionId: mission.factionId,
                territoryIds: [mission.targetTerritoryId],
                message: failureReason,
                occurredAtMs: now,
            });
            return { ...mission, status: MISSION_STATUSES.FAILED, failureReason };
        }
        completeBuildingMission(state, mission);
    } else if (isAssaultMissionType(mission.type)) {
        return completeAssaultMission(state, mission, now);
    } else if (mission.type === MISSION_TYPES.AIRBORNE_DROP) {
        return completeAirborneDropMission(state, mission, now);
    } else if (mission.type === MISSION_TYPES.AIR_SORTIE) {
        return completeAirSortieMission(state, mission, now);
    } else if (mission.type === MISSION_TYPES.NAVAL_OPERATION) {
        if (mission.metadata?.navalActionResolvedAtMs != null) return mission;
        return completeNavalOperationMission(state, mission, now);
    } else if (mission.type === MISSION_TYPES.STRATEGIC_STRIKE) {
        return completeStrategicStrikeWithAreaDefense(state, mission, now);
    } else if (mission.type === MISSION_TYPES.MOVE_TO_TERRITORY || mission.type === MISSION_TYPES.SUPPLY_CONVOY) {
        const destTerritory = state.territories?.[mission.targetTerritoryId];
        // 防御行军途中目的地已易手：允许进驻己方、分治共管区与军事同盟领土协防，否则绝不将 MOVE 部队塞入敌占区
        if (mission.type === MISSION_TYPES.MOVE_TO_TERRITORY && destTerritory && !canShareTerritoryAccess(state, mission.factionId, destTerritory)) {
            const originId = mission.sourceTerritoryIds?.[0];
            const safeDest = (originId && canShareTerritoryAccess(state, mission.factionId, state.territories?.[originId]))
                ? state.territories[originId]
                : findFriendlyEscapeTerritory(state, mission.targetTerritoryId, mission.factionId);
            if (safeDest) {
                mission.assignedEntityIds.forEach((eid, idx) => {
                    const e = state.totalWarSandbox.entities?.byId?.[eid];
                    if (!e || e.state === ENTITY_STATES.DEAD) return;
                    state.totalWarSandbox.entities.byId[eid] = {
                        ...e,
                        territoryId: safeDest.id,
                        state: ENTITY_STATES.IDLE,
                        missionId: null,
                        position: {
                            longitude: safeDest.longitude ?? 0,
                            latitude: safeDest.latitude ?? 0,
                            localX: 0.36 + (idx % 3) * 0.14,
                            localY: 0.48,
                            altitude: 0,
                        },
                    };
                    markPendingRenderEntityDelta(state.totalWarSandbox.render, eid);
                });
                state.totalWarSandbox.entities = indexWorldEntities(Object.values(state.totalWarSandbox.entities.byId || {}));
                if (!Object.isFrozen(safeDest)) syncTerritoryArmyFromLiveFormations(state, safeDest.id);
            } else {
                releaseMissionEntities(state.totalWarSandbox, mission);
            }
            return {
                ...mission,
                status: MISSION_STATUSES.FAILED,
                failureReason: '目的地在机动途中易手，部队已自动回撤至友好后方。',
            };
        }
        moveAssignedEntitiesToTarget(state.totalWarSandbox, state.territories, mission);
        [...(mission.sourceTerritoryIds || []), mission.targetTerritoryId].filter(Boolean).forEach((tid) => {
            if (!Object.isFrozen(state.territories?.[tid])) {
                syncTerritoryArmyFromLiveFormations(state, tid);
            }
        });
        if (mission.type === MISSION_TYPES.SUPPLY_CONVOY) {
            incrementFactionChronicleStat(state, mission.factionId, 'supplyConvoys', 1);
            applySupplyConvoyCargoTransfer(state, mission, now);
        }
    } else if (mission.type === MISSION_TYPES.RECON) {
        markTargetScouted(state, mission);
    }
    return mission;
}

function completeBuildingMission(state, mission) {
    const territory = state.territories?.[mission.targetTerritoryId];
    const sandbox = state.totalWarSandbox;
    const buildingType = BUILDING_TYPE_BY_INTENT[mission.metadata?.buildingType] || BUILDING_ENTITY_TYPES.HOUSE;
    if (!territory) {
        return;
    }

    if (isCampaignFormationGame(state)) {
        applyCampaignFacilityConstruction(state, mission, buildingType);
        return;
    }

    if (buildingType === BUILDING_ENTITY_TYPES.CIVILIAN_FACTORY) {
        territory.civilian_factories = (territory.civilian_factories ?? 0) + 1;
    } else if (buildingType === BUILDING_ENTITY_TYPES.MILITARY_FACTORY) {
        territory.factories = (territory.factories ?? 0) + 1;
    } else if (buildingType === BUILDING_ENTITY_TYPES.FORTIFICATION) {
        territory.fort_level = (territory.fort_level ?? 0) + 1;
    } else if (buildingType === BUILDING_ENTITY_TYPES.SUPPLY_DEPOT) {
        territory.supply_depots = (territory.supply_depots ?? 0) + 1;
    } else if (buildingType === BUILDING_ENTITY_TYPES.SERVER_NODE) {
        territory.server_node_level = (territory.server_node_level ?? 0) + 1;
    }

    const building = createWorldEntity({
        id: `${mission.id}:building:${buildingType}`,
        type: buildingType,
        factionId: mission.factionId,
        territoryId: mission.targetTerritoryId,
        position: {
            longitude: territory.longitude,
            latitude: territory.latitude,
            localX: 0.5,
            localY: 0.5,
        },
        createdAtMs: mission.createdAtMs,
        metadata: {
            source: 'mission_completion',
            missionId: mission.id,
        },
    });
    sandbox.entities.byId[building.id] = building;
    updateWorldEntityInIndexes(sandbox.entities, null, building);
    markPendingRenderEntityDelta(sandbox.render, building.id);
}

function markTargetScouted(state, mission) {
    const faction = state.factions?.[mission.factionId];
    if (!faction || !mission.targetTerritoryId) {
        return;
    }
    const scouted = new Set(faction.scouted_territories || []);
    scouted.add(mission.targetTerritoryId);
    faction.scouted_territories = [...scouted];
}

function resolveTerritoryComputeShortage(state, territoryId) {
    const sandbox = state?.totalWarSandbox ?? {};
    const settlementId = territoryId ? sandbox.settlements?.byTerritoryId?.[territoryId] : null;
    const settlement = settlementId ? sandbox.settlements?.byId?.[settlementId] : null;
    if (!settlement) {
        return {
            settlementId: null,
            territoryId: territoryId ?? null,
            severity: 0,
        };
    }

    const fromSettlement = Number(settlement.resourceShortages?.[RESOURCE_TYPES.COMPUTE]?.severity);
    const fromEconomy = Number(sandbox.economy?.bySettlementId?.[settlement.id]?.shortages?.[RESOURCE_TYPES.COMPUTE]?.severity);
    return {
        settlementId: settlement.id,
        territoryId: territoryId ?? settlement.territoryId ?? null,
        severity: Math.max(
            0,
            Number.isFinite(fromSettlement) ? fromSettlement : 0,
            Number.isFinite(fromEconomy) ? fromEconomy : 0,
        ),
    };
}

/**
 * 评估区域防空与雷达网所在聚落的算力短缺降级系数。
 * 电力短缺影响雷达与发射供电，算力短缺影响多阵地协同火控与目标解算。
 */
export function buildStrategicInterceptionComputeReadiness(state, interceptorCoverageEntries = []) {
    const territoryIds = [
        ...new Set(
            interceptorCoverageEntries.flatMap((entry) => [
                entry.sourceTerritoryId ?? entry.entity?.territoryId,
                ...(entry.detectionCoverage?.radarSourceTerritoryIds || []),
            ]).filter(Boolean),
        ),
    ];
    const shortageRecords = territoryIds
        .map((territoryId) => resolveTerritoryComputeShortage(state, territoryId))
        .filter((record) => record.settlementId || record.territoryId);
    const activeShortages = shortageRecords
        .filter((record) => record.severity >= STRATEGIC_COMPUTE_SHORTAGE_THRESHOLD);
    const maxSeverity = Math.max(0, ...activeShortages.map((record) => record.severity));
    const modifier = activeShortages.length > 0
        ? Math.max(
            STRATEGIC_COMPUTE_SHORTAGE_MIN_MODIFIER,
            Math.min(1, 1 - (maxSeverity * 0.45)),
        )
        : 1;

    return {
        applies: activeShortages.length > 0,
        modifier: roundMissionNumber(modifier),
        resourceType: RESOURCE_TYPES.COMPUTE,
        severity: roundMissionNumber(maxSeverity),
        sourceSettlementIds: [...new Set(activeShortages.map((record) => record.settlementId).filter(Boolean))],
        sourceTerritoryIds: [...new Set(activeShortages.map((record) => record.territoryId).filter(Boolean))],
    };
}

function resolveEffectiveAirDefenseRadius(state, entity) {
    const explicitRadius = Number(entity?.metadata?.airDefenseRadius);
    const baseRadius = Number.isFinite(explicitRadius) && explicitRadius > 0
        ? explicitRadius
        : STRATEGIC_COVERAGE_RADII.airDefense;
    const techCoverageBonus = Math.min(
        0.45,
        Math.max(0, Number(state?.factions?.[entity?.factionId]?.technology?.modifiers?.airDefenseCoverage) || 0),
    );
    return roundMissionNumber(baseRadius * (1 + techCoverageBonus));
}

/**
 * 选取覆盖目标地块的区域防空阵地列表：
 * - 兼容既有 `selectStrategicInterceptorCoverageEntries`（本地火控 + 跨地块雷达网络授权）；
 * - 支持阵地级自定义区域防空半径（`metadata.airDefenseRadius`）与一体化防空科技（`airDefenseCoverage`）拓展覆盖半径。
 */
export function selectAreaAirDefenseCoverageEntries(state, targetTerritoryId, attackerFactionId, options = {}) {
    const sandbox = state?.totalWarSandbox;
    const territories = state?.territories || {};
    const targetTerritory = territories[targetTerritoryId] ?? null;
    if (!sandbox || !targetTerritory) {
        return [];
    }

    const nowMs = Number.isFinite(Number(options.nowMs)) ? Number(options.nowMs) : (state?.simulationTimeMs ?? 0);
    const missionStub = {
        factionId: attackerFactionId,
        targetTerritoryId,
        createdAtMs: nowMs,
    };
    const baseEntries = selectStrategicInterceptorCoverageEntries(sandbox, missionStub, territories, { nowMs });
    const seenIds = new Set(baseEntries.map((entry) => entry.entity.id));
    const radarEntries = selectStrategicRadarCoverageEntries(sandbox, missionStub, territories);
    const targetPosition = strategicMapPositionFromLonLat(targetTerritory.longitude, targetTerritory.latitude);

    const extendedEntries = [];
    if (targetPosition) {
        Object.values(sandbox.entities?.byId || {}).forEach((entity) => {
            if (
                !entity?.id
                || seenIds.has(entity.id)
                || !entity.factionId
                || entity.factionId === attackerFactionId
                || entity.state === ENTITY_STATES.DEAD
                || entity.state === ENTITY_STATES.DISABLED
                || !isStrategicInterceptorEntity(entity)
                || !isStrategicInterceptorReady(entity, nowMs)
            ) {
                return;
            }
            const effectiveRadius = resolveEffectiveAirDefenseRadius(state, entity);
            if (effectiveRadius <= STRATEGIC_COVERAGE_RADII.airDefense) {
                return;
            }
            const sourceTerritory = territories[entity.territoryId];
            if (!sourceTerritory) return;
            const sourcePosition = strategicMapPositionFromLonLat(sourceTerritory.longitude, sourceTerritory.latitude);
            if (!sourcePosition) return;
            const distance = Math.hypot(sourcePosition.x - targetPosition.x, sourcePosition.y - targetPosition.y);
            if (distance > effectiveRadius) return;

            const matchingRadars = radarEntries.filter((radar) => radar.entity.factionId === entity.factionId);
            if (matchingRadars.length === 0) {
                return;
            }
            seenIds.add(entity.id);
            extendedEntries.push({
                distance,
                radius: effectiveRadius,
                sameTerritory: false,
                sourceTerritoryId: sourceTerritory.id ?? entity.territoryId,
                targetTerritoryId: targetTerritory.id,
                detectionCoverage: {
                    radarEntityIds: matchingRadars.map((entry) => entry.entity.id),
                    radarSourceTerritoryIds: [...new Set(matchingRadars.map((entry) => entry.sourceTerritoryId))],
                    radarTrackCount: matchingRadars.length,
                    detected: true,
                    detectionKind: 'radar_network',
                },
                entity,
            });
        });
    }

    return [...baseEntries, ...extendedEntries]
        .map((entry) => ({
            ...entry,
            effectiveRadius: resolveEffectiveAirDefenseRadius(state, entry.entity),
            coverageMode: entry.sameTerritory ? 'local_point_defense' : 'area_umbrella',
        }))
        .sort((left, right) => (
            Number(right.sameTerritory) - Number(left.sameTerritory)
            || left.distance - right.distance
            || left.entity.id.localeCompare(right.entity.id)
        ));
}

/**
 * 统一区域防空拦截评估：
 * - 单阵地保持精确基础拦截率（与既有单阵地电力/雷达测试 100% 对齐）；
 * - 2+ 阵地形成区域重叠防空网时获得协同拦截加成（跨地块多层防空伞再额外加成）；
 * - 完整计入防守方聚落电力、算力与雷达供电就绪度降级以及饱和攻击系数。
 */
export function evaluateAreaAirDefenseCoverage(state, targetTerritoryId, attackerFactionId, weaponProfile, options = {}) {
    const nowMs = Number.isFinite(Number(options.nowMs)) ? Number(options.nowMs) : (state?.simulationTimeMs ?? 0);
    const allEntries = selectAreaAirDefenseCoverageEntries(state, targetTerritoryId, attackerFactionId, { nowMs });
    const applyLimit = options.applyEngagementLimit !== false;
    const engagedEntries = applyLimit
        ? allEntries.slice(0, STRATEGIC_INTERCEPTOR_MAX_ENGAGEMENTS_PER_STRIKE)
        : allEntries;
    const interceptors = engagedEntries.map((entry) => entry.entity);
    const interceptorEntityIds = interceptors.map((entity) => entity.id);
    const distinctTerritoryIds = [
        ...new Set(engagedEntries.map((entry) => entry.sourceTerritoryId ?? entry.entity?.territoryId).filter(Boolean)),
    ];
    const localSiteCount = engagedEntries.filter((entry) => entry.sameTerritory).length;
    const crossTerritorySiteCount = engagedEntries.filter((entry) => !entry.sameTerritory).length;
    const overlappingCoverage = engagedEntries.length >= 2;
    const multiTerritoryUmbrella = distinctTerritoryIds.length >= 2;

    const baseInterceptionChance = calculateStrategicInterceptionChance(weaponProfile, interceptors);
    const overlappingBonus = weaponProfile?.interceptable && engagedEntries.length >= 2
        ? roundMissionNumber(
            Math.min(
                AREA_AIR_DEFENSE_MAX_SITE_OVERLAP_BONUS,
                (engagedEntries.length - 1) * AREA_AIR_DEFENSE_OVERLAP_BONUS_PER_SITE,
            ) + (multiTerritoryUmbrella ? AREA_AIR_DEFENSE_MULTI_TERRITORY_BONUS : 0),
        )
        : 0;
    const overlapAdjustedBaseChance = engagedEntries.length > 0 && weaponProfile?.interceptable
        ? roundMissionNumber(Math.min(0.92, baseInterceptionChance + overlappingBonus))
        : baseInterceptionChance;

    const powerReadiness = buildStrategicInterceptionPowerReadiness(state, engagedEntries);
    const computeReadiness = buildStrategicInterceptionComputeReadiness(state, engagedEntries);
    const radarPowerQuality = buildStrategicRadarPowerQuality(state, engagedEntries);
    const radarDetection = buildAreaRadarDetectionReport(engagedEntries);
    const interceptSaturation = buildAreaInterceptionSaturationReport(options.salvoSize, interceptors);
    const readinessModifier = roundMissionNumber(
        powerReadiness.modifier * computeReadiness.modifier * radarPowerQuality.modifier,
    );

    const defenderOwnerId = state?.territories?.[targetTerritoryId]?.owner
        ?? interceptors[0]?.factionId
        ?? null;
    const defenderAirMods = (options.includeUnifiedModifiers !== false && defenderOwnerId && state?.factions?.[defenderOwnerId])
        ? resolveLogisticsAndAirDefenseModifiers(state, defenderOwnerId, targetTerritoryId)
        : null;

    const rawChance = overlapAdjustedBaseChance
        * interceptSaturation.modifier
        * powerReadiness.modifier
        * computeReadiness.modifier
        * radarPowerQuality.modifier;
    const estimatedInterceptionChance = roundMissionNumber(
        interceptors.length > 0 && rawChance > 0
            ? Math.min(0.95, Math.max(0, rawChance * (defenderAirMods?.airDefenseMult ?? 1) + (defenderAirMods?.airDefenseInterceptBonus ?? 0)))
            : rawChance,
    );

    return {
        coverageEntries: engagedEntries,
        allCoverageCount: allEntries.length,
        interceptors,
        interceptorEntityIds,
        interceptorTerritoryIds: distinctTerritoryIds,
        baseInterceptionChance,
        overlappingBonus,
        overlapAdjustedBaseChance,
        estimatedInterceptionChance,
        interceptSaturation,
        powerReadiness,
        computeReadiness,
        radarDetection,
        radarPowerQuality,
        readinessModifier,
        areaAirDefense: {
            covered: engagedEntries.length > 0,
            siteCount: engagedEntries.length,
            localSiteCount,
            crossTerritorySiteCount,
            distinctTerritoryCount: distinctTerritoryIds.length,
            distinctTerritoryIds,
            overlappingCoverage,
            multiTerritoryUmbrella,
            overlappingBonus,
            degraded: Boolean(powerReadiness.applies || computeReadiness.applies || radarPowerQuality.applies),
            readinessModifier,
            powerReadiness,
            computeReadiness,
            radarPowerQuality,
        },
    };
}

function buildAreaRadarDetectionReport(interceptorCoverageEntries = []) {
    const detectionCoverages = interceptorCoverageEntries
        .map((entry) => entry.detectionCoverage)
        .filter(Boolean);
    const radarEntityIds = appendUniqueLimited(
        [],
        detectionCoverages.flatMap((coverage) => coverage.radarEntityIds || []),
    );
    const radarSourceTerritoryIds = appendUniqueLimited(
        [],
        detectionCoverages.flatMap((coverage) => coverage.radarSourceTerritoryIds || []),
    );
    const localFireControlEntityIds = interceptorCoverageEntries
        .filter((entry) => entry.detectionCoverage?.detectionKind === 'local_fire_control')
        .map((entry) => entry.entity.id);
    const detectionKinds = appendUniqueLimited(
        [],
        detectionCoverages.map((coverage) => coverage.detectionKind).filter(Boolean),
    );

    return {
        detected: interceptorCoverageEntries.length > 0,
        detectionKinds,
        localFireControlEntityIds,
        radarEntityIds,
        radarSourceTerritoryIds,
        radarTrackCount: detectionCoverages.reduce(
            (sum, coverage) => sum + (coverage.radarTrackCount || 0),
            0,
        ),
    };
}

function buildAreaInterceptionSaturationReport(salvoSize, interceptors = []) {
    const incomingMissiles = normalizeStrategicSalvoSize(salvoSize);
    const readyInterceptors = interceptors.length;
    let modifier = 1;
    if (incomingMissiles > 1) {
        const coverageRatio = readyInterceptors / incomingMissiles;
        modifier = coverageRatio >= 1
            ? 1
            : Math.max(0.28, Math.min(1, 0.45 + (coverageRatio * 0.55)));
    }
    return {
        incomingMissiles,
        modifier,
        readyInterceptors,
        saturated: readyInterceptors < incomingMissiles,
    };
}

function completeStrategicStrikeWithAreaDefense(state, mission, now) {
    const sandbox = state.totalWarSandbox;
    const launcher = mission.assignedEntityIds
        .map((entityId) => sandbox.entities.byId?.[entityId])
        .find((entity) => entity?.factionId === mission.factionId && isStrategicLauncherOperational(state, entity)
            && (!entity.metadata?.worldSiteId || entity.missionId === mission.id));
    const weaponProfile = selectStrategicWeaponProfileForEntity(launcher, mission.metadata?.weaponType);

    if (!launcher || !weaponProfile) {
        const failed = {
            ...mission,
            status: MISSION_STATUSES.FAILED,
            failureReason: 'strategic launcher has no compatible weapon',
        };
        failed.metadata = {
            ...(failed.metadata || {}),
            battleReport: {
                ...buildMissionBattleReport(failed, now),
                strategicStrike: true,
                weaponType: mission.metadata?.weaponType ?? null,
            },
        };
        releaseMissionEntities(sandbox, failed);
        appendMissionEvent(sandbox, {
            type: 'mission_failed',
            missionId: mission.id,
            factionId: mission.factionId,
            territoryIds: [mission.targetTerritoryId, ...mission.sourceTerritoryIds].filter(Boolean),
            message: `${formatMissionTypeLabel(mission.type, 'zh')}失败：${failed.failureReason}。`,
            occurredAtMs: now,
        });
        return failed;
    }

    const firingLauncher = { ...launcher };
    if (!consumeStrategicLauncherMissile(firingLauncher)) {
        const failed = {
            ...mission,
            status: MISSION_STATUSES.FAILED,
            failureReason: 'strategic launcher has no missile stockpile',
        };
        failed.metadata = {
            ...(failed.metadata || {}),
            battleReport: {
                ...buildMissionBattleReport(failed, now),
                strategicStrike: true,
                weaponType: weaponProfile.id,
                missileStockpileAfter: 0,
                failureReason: 'no_missile_stockpile',
            },
        };
        releaseMissionEntities(sandbox, failed);
        appendMissionEvent(sandbox, {
            type: 'mission_failed',
            missionId: mission.id,
            factionId: mission.factionId,
            territoryIds: [mission.targetTerritoryId, ...mission.sourceTerritoryIds].filter(Boolean),
            message: `${launcher.id} 导弹库存不足，无法发射 ${weaponProfile.id}。`,
            occurredAtMs: now,
        });
        return failed;
    }

    sandbox.entities.byId[launcher.id] = firingLauncher;
    updateEntityWeaponCooldown(sandbox, firingLauncher, now);
    const missileStockpileAfter = getStrategicLauncherStockpile(firingLauncher);
    const targetCandidates = selectStrategicStrikeTargets(sandbox, mission);
    const primaryTarget = targetCandidates[0] ?? null;
    const launchSourceTerritoryId = launcher.territoryId || mission.sourceTerritoryIds?.[0] || null;
    const launchEvent = appendCombatEvent(sandbox, {
        type: COMBAT_EVENT_TYPES.MISSILE_LAUNCHED,
        missionId: mission.id,
        factionId: mission.factionId,
        territoryId: mission.targetTerritoryId,
        sourceTerritoryId: launchSourceTerritoryId,
        sourceEntityIds: [launcher.id],
        targetEntityId: primaryTarget?.id ?? null,
        weaponType: weaponProfile.id,
        rangeBand: weaponProfile.rangeBand,
        damage: 0,
        missileStockpileAfter,
        message: `${launcher.id} launched ${weaponProfile.id} toward ${mission.targetTerritoryId}.`,
        occurredAtMs: now,
    });

    const airDefenseEval = evaluateAreaAirDefenseCoverage(
        state,
        mission.targetTerritoryId,
        mission.factionId,
        weaponProfile,
        {
            nowMs: now,
            salvoSize: mission.metadata?.salvoSize,
        },
    );
    const {
        interceptors,
        interceptorEntityIds,
        interceptorTerritoryIds,
        estimatedInterceptionChance: interceptChance,
        interceptSaturation,
        powerReadiness,
        computeReadiness,
        radarDetection,
        radarPowerQuality,
        areaAirDefense,
    } = airDefenseEval;

    const interceptRoll = resolveAreaStrategicInterceptionRoll(mission, launcher, weaponProfile, interceptors, now);
    const combatEventIds = [launchEvent.id];
    const interceptorAmmoSpent = interceptorEntityIds.length;

    if (interceptors.length > 0 && interceptRoll <= interceptChance) {
        consumeAreaStrategicInterceptorAmmo(sandbox, interceptors, mission, now);
        const interceptEvent = appendCombatEvent(sandbox, {
            type: COMBAT_EVENT_TYPES.MISSILE_INTERCEPTED,
            missionId: mission.id,
            factionId: mission.factionId,
            territoryId: mission.targetTerritoryId,
            sourceTerritoryId: launchSourceTerritoryId,
            interceptorTerritoryIds,
            sourceEntityIds: [launcher.id, ...interceptorEntityIds],
            interceptorEntityIds,
            targetEntityId: primaryTarget?.id ?? null,
            weaponType: weaponProfile.id,
            interceptorAmmoSpent,
            interceptChance,
            interceptSaturation,
            powerReadiness,
            computeReadiness,
            radarDetection,
            radarPowerQuality,
            areaAirDefense,
            roll: interceptRoll,
            damage: 0,
            message: `${weaponProfile.id} was intercepted over ${mission.targetTerritoryId}.`,
            occurredAtMs: now,
        });
        combatEventIds.push(interceptEvent.id);
        mergeMissionBattleReport(mission, {
            strategicStrike: true,
            strikeAuthorization: mission.metadata?.strikeAuthorization ?? null,
            weaponType: weaponProfile.id,
            intercepted: true,
            interceptorEntityIds,
            interceptorAmmoSpent,
            interceptChance,
            interceptSaturation,
            powerReadiness,
            computeReadiness,
            radarDetection,
            radarPowerQuality,
            areaAirDefense,
            missileStockpileAfter,
            combatEventIds,
            shotsFired: 1,
            misses: 1,
            maxRange: 1,
        }, now);
        mission.metadata.battleReport = buildMissionBattleReport(mission, now);
        sandbox.entities = indexWorldEntities(Object.values(sandbox.entities.byId || {}));
        return mission;
    }

    consumeAreaStrategicInterceptorAmmo(sandbox, interceptors, mission, now);
    const attackerUnlocks = state?.factions?.[mission.factionId]?.technology?.unlocked || [];
    const precisionMult = attackerUnlocks.includes('fire_mission_bonus') ? 1.12 : 1.0;
    const strikeReport = applyAreaStrategicStrikeDamage(
        state,
        mission,
        weaponProfile,
        targetCandidates,
        now,
        precisionMult,
        launchSourceTerritoryId,
    );
    let infraDamage = { damagedRailTileIds: [], destroyedBuildings: [], summaryText: '' };
    if (hasTacticalTileMap(state) && mission.targetTerritoryId) {
        const blast = Math.max(1, Number(weaponProfile.blastRadius) || 1);
        const isHeavy = blast >= 2 || (Number(weaponProfile.damage) || 0) >= 260;
        infraDamage = damageTacticalTileInfrastructure(state, {
            territoryId: mission.targetTerritoryId,
            tileId: mission.metadata?.targetTileId || null,
            targetPriority: 'all',
            maxRailHits: isHeavy ? 2 : 1,
            maxBuildingHits: isHeavy ? 2 : 1,
            hitRatio: 1,
            nowMs: now,
        });
        if (infraDamage.summaryText) {
            const infraEvent = appendCombatEvent(sandbox, {
                type: COMBAT_EVENT_TYPES.BUILDING_DAMAGED,
                missionId: mission.id,
                factionId: mission.factionId,
                territoryId: mission.targetTerritoryId,
                tileId: infraDamage.damagedRailTileIds[0] || infraDamage.destroyedBuildings[0]?.tileId || null,
                sourceEntityIds: [...mission.assignedEntityIds],
                weaponType: weaponProfile.id,
                damagedRailTileIds: infraDamage.damagedRailTileIds,
                destroyedBuildings: infraDamage.destroyedBuildings,
                message: `战略导弹命中 ${state.territories?.[mission.targetTerritoryId]?.name || mission.targetTerritoryId}，${infraDamage.summaryText}！`,
                occurredAtMs: now,
            });
            strikeReport.combatEventIds.push(infraEvent.id);
        }
    }
    combatEventIds.push(...strikeReport.combatEventIds);
    mergeMissionBattleReport(mission, {
        strategicStrike: true,
        strikeAuthorization: mission.metadata?.strikeAuthorization ?? null,
        weaponType: weaponProfile.id,
        intercepted: false,
        interceptorEntityIds,
        interceptorAmmoSpent,
        interceptChance,
        interceptSaturation,
        powerReadiness,
        computeReadiness,
        radarDetection,
        radarPowerQuality,
        areaAirDefense,
        missileStockpileAfter,
        shotsFired: 1,
        hits: strikeReport.hits,
        damageDealt: strikeReport.damageDealt,
        destroyedEntityIds: strikeReport.destroyedEntityIds,
        damagedBuildingIds: strikeReport.damagedBuildingIds,
        damagedRailTileIds: infraDamage.damagedRailTileIds,
        destroyedTileBuildings: infraDamage.destroyedBuildings,
        combatEventIds,
        maxRange: 1,
    }, now);
    mission.metadata.battleReport = buildMissionBattleReport(mission, now);
    sandbox.entities = indexWorldEntities(Object.values(sandbox.entities.byId || {}));
    return mission;
}

function resolveAreaStrategicInterceptionRoll(mission, launcher, weaponProfile, interceptors, now) {
    const policy = mission.metadata?.interceptionPolicy;
    if (policy === 'force_intercept' && interceptors.length > 0 && weaponProfile?.interceptable) {
        return 0;
    }
    if (policy === 'force_impact') {
        return 1;
    }
    return deterministicCombatRoll(mission.id, launcher.id, mission.targetTerritoryId, weaponProfile.id, 'intercept', now);
}

function selectStrategicStrikeTargets(sandbox, mission) {
    const targets = (sandbox.entities?.byTerritoryId?.[mission.targetTerritoryId] || [])
        .map((entityId) => sandbox.entities.byId?.[entityId])
        .filter((entity) => entity && entity.factionId && entity.factionId !== mission.factionId)
        .filter((entity) => entity.state !== ENTITY_STATES.DEAD)
        .sort((left, right) => rankStrategicStrikeTarget(left) - rankStrategicStrikeTarget(right) || left.id.localeCompare(right.id));
    const targetEntityId = mission.metadata?.targetEntityId;
    if (!targetEntityId) {
        return targets;
    }

    const pinnedTarget = targets.find((entity) => entity.id === targetEntityId);
    if (!pinnedTarget) {
        return targets;
    }
    return [
        pinnedTarget,
        ...targets.filter((entity) => entity.id !== targetEntityId),
    ];
}

function rankStrategicStrikeTarget(entity) {
    if (entity.type === BUILDING_ENTITY_TYPES.AIR_DEFENSE_SITE) return 0;
    if (entity.type === BUILDING_ENTITY_TYPES.MISSILE_SILO) return 1;
    if (entity.type === BUILDING_ENTITY_TYPES.COMMAND_CENTER) return 2;
    if (entity.type === BUILDING_ENTITY_TYPES.FORTIFICATION) return 3;
    if (entity.category === ENTITY_CATEGORIES.VEHICLE) return 4;
    if (entity.category === ENTITY_CATEGORIES.UNIT) return 5;
    return 6;
}

function consumeAreaStrategicInterceptorAmmo(sandbox, interceptors = [], mission, now) {
    interceptors.forEach((interceptor) => {
        const current = sandbox.entities.byId?.[interceptor.id] || interceptor;
        const currentAmmo = Number.isFinite(Number(current.metadata?.interceptorAmmo))
            ? Math.max(0, Math.floor(Number(current.metadata.interceptorAmmo)))
            : STRATEGIC_INTERCEPTOR_DEFAULT_AMMO;
        sandbox.entities.byId[interceptor.id] = {
            ...current,
            metadata: {
                ...(current.metadata || {}),
                interceptorAmmo: Math.max(0, currentAmmo - 1),
                interceptorCooldownUntilMs: now + STRATEGIC_INTERCEPTOR_DEFAULT_COOLDOWN_MS,
                lastInterceptMissionId: mission.id,
                lastInterceptedAtMs: now,
            },
        };
        markPendingRenderEntityDelta(sandbox.render, interceptor.id);
    });
}

function applyAreaStrategicStrikeDamage(state, mission, weaponProfile, targets, now, damageMult = 1.0, sourceTerritoryId = null) {
    const sandbox = state.totalWarSandbox;
    const targetLimit = Math.max(1, Math.min(targets.length, Math.round(weaponProfile.blastRadius || 1)));
    const selectedTargets = targets.slice(0, targetLimit);
    const combatEventIds = [];
    const destroyedEntityIds = [];
    const damagedBuildingIds = [];
    let damageDealt = 0;

    const strikeSourceTerritoryId = sourceTerritoryId || mission.sourceTerritoryIds?.[0] || null;
    if (selectedTargets.length === 0) {
        const impactEvent = appendCombatEvent(sandbox, {
            type: COMBAT_EVENT_TYPES.STRATEGIC_IMPACT,
            missionId: mission.id,
            factionId: mission.factionId,
            territoryId: mission.targetTerritoryId,
            sourceTerritoryId: strikeSourceTerritoryId,
            sourceEntityIds: [...mission.assignedEntityIds],
            targetEntityId: null,
            weaponType: weaponProfile.id,
            damage: 0,
            message: `${weaponProfile.id} impacted ${mission.targetTerritoryId} but found no active target.`,
            occurredAtMs: now,
        });
        combatEventIds.push(impactEvent.id);
        return {
            hits: 0,
            damageDealt,
            destroyedEntityIds,
            damagedBuildingIds,
            combatEventIds,
        };
    }

    selectedTargets.forEach((target, index) => {
        const falloff = Math.max(0.35, 1 - index * 0.18);
        const armor = getCombatProfile(target).armor;
        const damage = Math.max(1, Math.round((weaponProfile.damage * falloff * damageMult) - armor));
        const siteId = target.metadata?.worldSiteId;
        if (siteId) damageWorldSite(state, siteId, damage, { attackerFactionId: mission.factionId });
        const damagedTarget = siteId ? (sandbox.entities.byId[target.id] ?? target) : applyEntityDamage(sandbox, target, damage, mission, now);
        damageDealt += damage;
        const impactEvent = appendCombatEvent(sandbox, {
            type: COMBAT_EVENT_TYPES.STRATEGIC_IMPACT,
            missionId: mission.id,
            factionId: mission.factionId,
            territoryId: mission.targetTerritoryId,
            sourceTerritoryId: strikeSourceTerritoryId,
            sourceEntityIds: [...mission.assignedEntityIds],
            targetEntityId: target.id,
            weaponType: weaponProfile.id,
            damage,
            remainingHp: damagedTarget.hp,
            message: `${target.id} took ${damage} strategic strike damage.`,
            occurredAtMs: now,
        });
        combatEventIds.push(impactEvent.id);

        if (target.category === ENTITY_CATEGORIES.BUILDING) {
            damagedBuildingIds.push(target.id);
            const buildingEvent = appendCombatEvent(sandbox, {
                type: COMBAT_EVENT_TYPES.BUILDING_DAMAGED,
                missionId: mission.id,
                factionId: mission.factionId,
                territoryId: mission.targetTerritoryId,
                sourceEntityIds: [...mission.assignedEntityIds],
                targetEntityId: target.id,
                weaponType: weaponProfile.id,
                damage,
                remainingHp: damagedTarget.hp,
                message: `${target.id} building was damaged by ${weaponProfile.id}.`,
                occurredAtMs: now,
            });
            combatEventIds.push(buildingEvent.id);
        }

        if (damagedTarget.state === ENTITY_STATES.DEAD) {
            destroyedEntityIds.push(target.id);
            const destroyedEvent = appendCombatEvent(sandbox, {
                type: COMBAT_EVENT_TYPES.ENTITY_DESTROYED,
                missionId: mission.id,
                factionId: mission.factionId,
                territoryId: mission.targetTerritoryId,
                sourceEntityIds: [...mission.assignedEntityIds],
                targetEntityId: target.id,
                weaponType: weaponProfile.id,
                damage,
                message: `${target.id} was destroyed by ${weaponProfile.id}.`,
                occurredAtMs: now,
            });
            combatEventIds.push(destroyedEvent.id);
        }
    });

    return {
        hits: selectedTargets.length,
        damageDealt,
        destroyedEntityIds,
        damagedBuildingIds,
        combatEventIds,
    };
}
