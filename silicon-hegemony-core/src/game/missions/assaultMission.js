import { isCampaignFormationGame } from '../formations/missionFormationAdapter.js';
import { formatMissionTypeLabel } from '../formatters/combatTextFormatter.js';
import { moveAssignedEntitiesToTarget, releaseMissionEntities } from './missionMovement.js';
import {
    COMBAT_EVENT_TYPES,
    ENTITY_STATES,
    MISSION_STATUSES,
    OCCUPATION_STATUSES,
    createOccupationState,
    indexWorldEntities,
} from '../totalWarSandboxSchema.js';
import { markPendingRenderEntityDelta } from '../../engine/renderDeltaTracker.js';
import { getDefendingCombatEntities, resolveAssaultExchange } from './missionCombat.js';
import {
    buildAssaultAmmunitionReadiness,
    buildAssaultFuelReadiness,
    buildDefenderAmmunitionReadiness,
    buildDefenderFuelReadiness,
} from './missionLogistics.js';
import { resolveCombatModifiers } from '../unifiedModifiers.js';
import { CONQUERED_SATISFACTION_START } from '../constants.js';
import { buildTerritoryFacilitiesSnapshot, syncSettlementIndustryFromFacilities } from '../formations/territoryFacilities.js';
import { buildMissionBattleReport, mergeMissionBattleReport } from './missionBattleReport.js';
import { resolveFrontlineBattleStep, settleIdleOccupationIfUnengaged } from '../combat/frontlineResolutionSystem.js';
import { hasActiveAssaultOnTerritory } from '../combat/frontlineTerritoryControl.js';
import {
    evacuateForeignUnitsAfterCapture,
    reassignCapitalIfLost,
    reconcileCompetingAssaultsAfterCapture,
    refreshFactionSupplyLines,
    withdrawNonHostileAssaultMission,
} from '../combat/frontlineEvacuation.js';
import { areFactionsAllied, hasTerritoryControlShare, isAtWar, isTerritoryPartitioned } from '../diplomacySystem.js';
import { isAssaultMissionType, resolveTheaterAirNavalCombatModifiers } from './airNavalMission.js';
import { inheritCapturedTerritoryFieldSupply } from '../supplyLineRules.js';
import { appendCombatEvent, appendMissionEvent } from './missionState.js';
import { FORMATION_SHATTERED_HP_RATIO, syncTerritoryArmyFromLiveFormations } from '../formations/formationApRules.js';
import { ENTITY_CATEGORIES } from '../totalWarSandboxSchema.js';

export const COMBAT_EVENT_LIMIT = 80;

const ASSAULT_OCCUPATION_PROGRESS_STEP = 0.45;

const ASSAULT_ENGAGEMENT_PROGRESS = 0.55;

const ASSAULT_RETREAT_HEALTH_RATIO = 0.3;

const ASSAULT_RETREAT_LOSS_RATIO = 0.5;

export function completeAssaultMission(state, mission, now) {
    const sandbox = state.totalWarSandbox;
    const isCampaign = isCampaignFormationGame(state);
    if (!isCampaign) {
        moveAssignedEntitiesToTarget(sandbox, state.territories, mission);
    }
    mission.assignedEntityIds.forEach((entityId) => {
        const entity = sandbox.entities.byId?.[entityId];
        if (!entity || entity.state === ENTITY_STATES.DEAD) {
            return;
        }
        sandbox.entities.byId[entityId] = {
            ...entity,
            state: ENTITY_STATES.ATTACKING,
        };
        markPendingRenderEntityDelta(sandbox.render, entityId);
    });

    const attackers = mission.assignedEntityIds
        .map((entityId) => sandbox.entities.byId?.[entityId])
        .filter((entity) => entity && entity.state !== ENTITY_STATES.DEAD);
    const defenders = getDefendingCombatEntities(sandbox, mission, state);
    if (attackers.length > 0 && defenders.length > 0) {
        const targetT = state.territories?.[mission.targetTerritoryId];
        const combatMods = resolveCombatModifiers(state, {
            attackerFactionId: mission.factionId,
            defenderFactionId: targetT?.owner ?? null,
            sourceTerritoryId: mission.sourceTerritoryIds?.[0] ?? null,
            targetTerritoryId: mission.targetTerritoryId,
            terrain: targetT?.terrain,
        });
        const theaterMods = resolveTheaterAirNavalCombatModifiers(state, {
            attackerFactionId: mission.factionId,
            defenderFactionId: targetT?.owner ?? null,
            targetTerritoryId: mission.targetTerritoryId,
            sourceTerritoryIds: mission.sourceTerritoryIds || [],
            isAmphibious: mission.type === 'AMPHIBIOUS_ASSAULT',
            now,
        });
        const combatReport = resolveAssaultExchange(sandbox, mission, attackers, defenders, now, {
            attackerAmmunitionReadiness: buildAssaultAmmunitionReadiness(state, mission, attackers),
            attackerFuelReadiness: buildAssaultFuelReadiness(state, mission, attackers),
            defenderAmmunitionReadiness: buildDefenderAmmunitionReadiness(state, mission, defenders),
            defenderFuelReadiness: buildDefenderFuelReadiness(state, mission, defenders),
            attackerFactionModifier: combatMods.attackerMult * theaterMods.attackerMult,
            defenderFactionModifier: combatMods.defenderMult * theaterMods.defenderMult,
        });
        mergeMissionBattleReport(mission, combatReport, now);
    }

    const retreat = resolveAssaultRetreat(sandbox, mission, getDefendingCombatEntities(sandbox, mission, state));
    if (retreat.shouldRetreat) {
        return retreatAssaultMission(state, mission, retreat, now);
    }

    updateOccupationAfterAssault(state, mission, now);
    if (isCampaign && mission.metadata?.battleReport?.captured) {
        moveAssignedEntitiesToTarget(sandbox, state.territories, mission);
    }
    const battleReport = buildMissionBattleReport(mission, now);
    mission.metadata = {
        ...(mission.metadata || {}),
        battleReport,
    };
    sandbox.entities = indexWorldEntities(Object.values(sandbox.entities.byId || {}));
    return mission;
}

export function processRunningAssaultMission(state, mission, deltaMs, now) {
    const targetTerritoryEarly = state.territories?.[mission.targetTerritoryId];
    const targetOwnerEarly = targetTerritoryEarly?.owner ?? null;
    if (
        targetOwnerEarly
        && targetOwnerEarly !== mission.factionId
        && !hasTerritoryControlShare(targetTerritoryEarly, mission.factionId)
        && mission.metadata?.initialTargetOwner === null
        && !isAtWar(state, mission.factionId, targetOwnerEarly)
    ) {
        return withdrawNonHostileAssaultMission(state, mission, mission.targetTerritoryId, targetOwnerEarly, now, {
            reindexMissions: false,
        });
    }

    const isAmphibious = mission.type === 'AMPHIBIOUS_ASSAULT';
    // 陆路进攻任务若全部出发省均已失守（或势力已战败），立刻中止攻势并清算撤退/围歼，绝不留在敌控省界上挂幽灵兵牌！
    if (
        !isAmphibious
        && mission.factionId
        && (
            state.factions?.[mission.factionId]?.isDefeated
            || (
                Array.isArray(mission.sourceTerritoryIds)
                && mission.sourceTerritoryIds.length > 0
                && mission.sourceTerritoryIds.every((sid) => {
                    const st = state.territories?.[sid];
                    if (!st) return true;
                    if (hasTerritoryControlShare(st, mission.factionId)) return false;
                    if (st.owner && areFactionsAllied(state, mission.factionId, st.owner)) return false;
                    return true;
                })
            )
        )
    ) {
        const liveAssignedIds = (mission.assignedEntityIds || []).filter((eid) => {
            const e = state.totalWarSandbox?.entities?.byId?.[eid];
            return e && e.state !== ENTITY_STATES.DEAD;
        });
        return retreatAssaultMission(state, mission, {
            shouldRetreat: true,
            reason: state.factions?.[mission.factionId]?.isDefeated ? '所属势力已战败' : '出发领地已失守，攻势被迫中止',
            retreatedEntityIds: liveAssignedIds,
        }, now);
    }

    const engageThreshold = state?.campaignMap
        ? (isAmphibious ? 0.42 : 0.08)
        : ASSAULT_ENGAGEMENT_PROGRESS;
    if (mission.progress < engageThreshold) {
        return mission;
    }

    const sandbox = state.totalWarSandbox;
    const attackers = mission.assignedEntityIds
        .map((entityId) => sandbox.entities.byId?.[entityId])
        .filter((entity) => entity && entity.state !== ENTITY_STATES.DEAD);
    const defenders = getDefendingCombatEntities(sandbox, mission, state);

    const isCampaignFormations = isCampaignFormationGame(state);
    const preCombatRetreat = resolveAssaultRetreat(sandbox, mission, defenders, {
        isCampaignFormations,
        phase: 'pre_combat',
    });
    if (preCombatRetreat.shouldRetreat) {
        return retreatAssaultMission(state, mission, preCombatRetreat, now);
    }

    const targetOwner = state.territories?.[mission.targetTerritoryId]?.owner ?? null;
    const activeExternalAttackers = new Set(
        Object.values(sandbox.missions?.byId || {})
            .filter((m) => (
                m
                && isAssaultMissionType(m.type)
                && m.status === MISSION_STATUSES.RUNNING
                && m.targetTerritoryId === mission.targetTerritoryId
            ))
            .map((m) => m.factionId)
            .filter(Boolean),
    );
    if (mission.factionId) activeExternalAttackers.add(mission.factionId);
    const hasStationedForeignHostile = (sandbox.entities?.byTerritoryId?.[mission.targetTerritoryId] || [])
        .map((id) => sandbox.entities?.byId?.[id])
        .some((e) => (
            e
            && e.state !== ENTITY_STATES.DEAD
            && e.factionId
            && e.factionId !== targetOwner
            && !(targetOwner && areFactionsAllied(state, targetOwner, e.factionId))
            && (e.category === ENTITY_CATEGORIES.UNIT || e.category === ENTITY_CATEGORIES.VEHICLE)
        ));
    // 多方同时攻防混战或有驻留外军混战时，由 multiFactionCombatSystem 在同一 tick 内对全部敌对势力同步交叉火力结算
    if (activeExternalAttackers.size >= 2 || hasStationedForeignHostile) {
        return mission;
    }

    const ammoReadiness = buildAssaultAmmunitionReadiness(state, mission, attackers);
    const fuelReadiness = buildAssaultFuelReadiness(state, mission, attackers);
    const defAmmoReadiness = buildDefenderAmmunitionReadiness(state, mission, defenders);
    const defFuelReadiness = buildDefenderFuelReadiness(state, mission, defenders);
    const targetTForMod = state.territories?.[mission.targetTerritoryId];
    const combatMods = resolveCombatModifiers(state, {
        attackerFactionId: mission.factionId,
        defenderFactionId: targetTForMod?.owner ?? null,
        sourceTerritoryId: mission.sourceTerritoryIds?.[0] ?? null,
        targetTerritoryId: mission.targetTerritoryId,
        terrain: targetTForMod?.terrain,
    });
    const theaterMods = resolveTheaterAirNavalCombatModifiers(state, {
        attackerFactionId: mission.factionId,
        defenderFactionId: targetTForMod?.owner ?? null,
        targetTerritoryId: mission.targetTerritoryId,
        sourceTerritoryIds: mission.sourceTerritoryIds || [],
        isAmphibious: mission.type === 'AMPHIBIOUS_ASSAULT',
        now,
    });
    const combatReport = defenders.length > 0
        ? resolveAssaultExchange(sandbox, mission, attackers, defenders, now, {
            attackerAmmunitionReadiness: ammoReadiness,
            attackerFuelReadiness: fuelReadiness,
            defenderAmmunitionReadiness: defAmmoReadiness,
            defenderFuelReadiness: defFuelReadiness,
            attackerFactionModifier: combatMods.attackerMult * theaterMods.attackerMult,
            defenderFactionModifier: combatMods.defenderMult * theaterMods.defenderMult,
            damageScale: isCampaignFormations ? 0.025 : 1,
            normalizeVolley: isCampaignFormations,
        })
        : null;

    let nextMission = {
        ...mission,
        metadata: {
            ...(mission.metadata || {}),
            lastCombatAtMs: now,
            lastCombatDeltaMs: deltaMs,
        },
    };
    if (combatReport) {
        mergeMissionBattleReport(nextMission, combatReport, now);
    }

    if (isCampaignFormationGame(state)) {
        const frontResult = resolveFrontlineBattleStep(state, nextMission, {
            attackers: nextMission.assignedEntityIds
                .map((id) => sandbox.entities.byId?.[id])
                .filter((e) => e && e.state !== ENTITY_STATES.DEAD),
            defenders: getDefendingCombatEntities(sandbox, nextMission, state),
            combatReport,
            deltaMs,
            now,
            readiness: { ammo: ammoReadiness, fuel: fuelReadiness },
        });
        if (frontResult.bonusDamageDealt || frontResult.bonusDamageTaken || frontResult.destroyedEntityIds?.length) {
            mergeMissionBattleReport(nextMission, {
                damageDealt: frontResult.bonusDamageDealt || 0,
                damageTaken: frontResult.bonusDamageTaken || 0,
                destroyedEntityIds: frontResult.destroyedEntityIds || [],
            }, now);
        }
        if (frontResult.captured) {
            moveAssignedEntitiesToTarget(sandbox, state.territories, nextMission);
            if (!Object.isFrozen(state.territories?.[nextMission.targetTerritoryId])) {
                syncTerritoryArmyFromLiveFormations(state, nextMission.targetTerritoryId);
            }
            (nextMission.sourceTerritoryIds || []).forEach((sid) => {
                if (!Object.isFrozen(state.territories?.[sid])) {
                    syncTerritoryArmyFromLiveFormations(state, sid);
                }
            });
            mergeMissionBattleReport(nextMission, {
                captured: true,
                contested: false,
                collapsed: Boolean(frontResult.collapsed),
                collapseReason: frontResult.collapseReason || null,
                occupationProgress: 1,
                controllerFactionId: nextMission.factionId,
            }, now);
            nextMission = {
                ...nextMission,
                status: MISSION_STATUSES.COMPLETED,
                progress: 1,
            };
            nextMission.metadata.battleReport = buildMissionBattleReport(nextMission, now);
            releaseMissionEntities(sandbox, nextMission);
            appendMissionEvent(sandbox, {
                type: 'mission_completed',
                missionId: nextMission.id,
                factionId: nextMission.factionId,
                territoryIds: [nextMission.targetTerritoryId, ...nextMission.sourceTerritoryIds].filter(Boolean),
                message: frontResult.collapsed
                    ? `守军防线在持续抗战后崩溃！${nextMission.factionId} 突破占领目标战区。`
                    : `${formatMissionTypeLabel(nextMission.type, 'zh')}突破并占领目标战区。`,
                occurredAtMs: now,
            });
            sandbox.entities = indexWorldEntities(Object.values(sandbox.entities.byId || {}));
            return nextMission;
        }
        if (frontResult.occupation) {
            mergeMissionBattleReport(nextMission, {
                contested: Boolean(frontResult.occupation.contested),
                occupationProgress: frontResult.occupation.progressByFactionId?.[nextMission.factionId] ?? 0,
                defenderCohesion: frontResult.occupation.cohesion,
                controllerFactionId: frontResult.occupation.controllerFactionId,
            }, now);
        }
    }

    sandbox.entities = indexWorldEntities(Object.values(sandbox.entities.byId || {}));

    const postCombatRetreat = resolveAssaultRetreat(sandbox, nextMission, getDefendingCombatEntities(sandbox, nextMission, state), {
        isCampaignFormations,
        phase: 'post_combat',
    });
    if (postCombatRetreat.shouldRetreat) {
        return retreatAssaultMission(state, nextMission, postCombatRetreat, now);
    }

    return nextMission;
}

function resolveAssaultRetreat(sandbox, mission, defenders = [], options = {}) {
    const isCampaignFormations = Boolean(options?.isCampaignFormations);
    const phase = options?.phase || 'post_combat';
    const assignedAttackers = mission.assignedEntityIds
        .map((entityId) => sandbox.entities.byId?.[entityId])
        .filter(Boolean);
    const liveAttackers = assignedAttackers
        .filter((entity) => entity.state !== ENTITY_STATES.DEAD);
    const retreatedEntityIds = liveAttackers.map((entity) => entity.id);

    if (assignedAttackers.length === 0) {
        return {
            shouldRetreat: true,
            reason: 'assault force unavailable',
            retreatedEntityIds,
        };
    }

    if (liveAttackers.length === 0) {
        return {
            shouldRetreat: true,
            reason: 'assault force destroyed',
            retreatedEntityIds,
        };
    }

    if (defenders.length === 0) {
        return {
            shouldRetreat: false,
            reason: null,
            retreatedEntityIds,
        };
    }

    // 战役模式：绝不在接敌前把残血部队无伤撤回（杜绝 365 人残军无限无伤骚扰循环）；
    // 且本身就是残编（初始血量 <25%）强攻有守军防线时死战到底，该覆灭就覆灭！
    if (isCampaignFormations) {
        if (phase === 'pre_combat') {
            return {
                shouldRetreat: false,
                reason: null,
                retreatedEntityIds,
            };
        }
        const initialRatio = Number(mission?.metadata?.initialAttackHealthRatio);
        if (Number.isFinite(initialRatio) && initialRatio < 0.25) {
            return {
                shouldRetreat: false,
                reason: null,
                retreatedEntityIds,
            };
        }
    }

    const liveRatio = liveAttackers.length / assignedAttackers.length;
    if (liveRatio <= ASSAULT_RETREAT_LOSS_RATIO) {
        return {
            shouldRetreat: true,
            reason: `assault force combat strength fell to ${Math.round(liveRatio * 100)}%`,
            retreatedEntityIds,
        };
    }

    const totalHp = liveAttackers.reduce((sum, entity) => sum + (entity.hp ?? entity.maxHp ?? 0), 0);
    const totalMaxHp = liveAttackers.reduce((sum, entity) => sum + Math.max(1, entity.maxHp ?? entity.hp ?? 1), 0);
    const healthRatio = totalMaxHp > 0 ? totalHp / totalMaxHp : 0;
    const retreatHealthThreshold = isCampaignFormations ? 0.18 : ASSAULT_RETREAT_HEALTH_RATIO;

    if (healthRatio <= retreatHealthThreshold) {
        return {
            shouldRetreat: true,
            reason: `assault force health fell to ${Math.round(healthRatio * 100)}%`,
            retreatedEntityIds,
        };
    }

    return {
        shouldRetreat: false,
        reason: null,
        retreatedEntityIds,
    };
}

function retreatAssaultMission(state, mission, retreat, now) {
    const sandbox = state.totalWarSandbox;
    const retreatedEntityIds = retreat.retreatedEntityIds || [];
    moveRetreatingEntitiesToSource(state, sandbox, state.territories, mission, retreatedEntityIds, now);
    const retreatEvent = appendCombatEvent(sandbox, {
        type: COMBAT_EVENT_TYPES.RETREAT,
        missionId: mission.id,
        factionId: mission.factionId,
        territoryId: mission.targetTerritoryId,
        sourceEntityIds: retreatedEntityIds,
        reason: retreat.reason,
        retreatedEntityIds,
        message: retreatedEntityIds.length > 0
            ? `${mission.factionId} retreated from ${mission.targetTerritoryId} with ${retreatedEntityIds.length} surviving entities.`
            : `${mission.factionId} assault force was routed at ${mission.targetTerritoryId}.`,
        occurredAtMs: now,
    });
    const existingOcc = sandbox.occupation?.byTerritoryId?.[mission.targetTerritoryId];
    const hasSalient = Boolean(isCampaignFormationGame(state) && existingOcc?.contested);
    mergeMissionBattleReport(mission, {
        retreated: true,
        retreatReason: retreat.reason,
        retreatedEntityIds,
        combatEventIds: [retreatEvent.id],
        captured: false,
        contested: hasSalient,
        occupationProgress: hasSalient ? (existingOcc.progressByFactionId?.[mission.factionId] ?? 0) : undefined,
    }, now);

    const failedDraft = {
        ...mission,
        status: MISSION_STATUSES.FAILED,
        failureReason: retreat.reason,
        metadata: {
            ...(mission.metadata || {}),
            retreatedAtMs: now,
            retreatSourceTerritoryId: mission.sourceTerritoryIds[0] ?? null,
            retreatedEntityIds,
        },
    };
    failedDraft.metadata.battleReport = buildMissionBattleReport(failedDraft, now);
    releaseMissionEntities(sandbox, failedDraft);
    // 进攻败退后：若守军仍在当地防守且该攻方无其他持续攻势，立即把失败任务落盘，
    // 由同一 tick 的 advanceDefenderFrontlineRollback 平滑将战线推回原本边界线（避免同帧双重回退）
    const occOnRetreat = sandbox.occupation?.byTerritoryId?.[mission.targetTerritoryId];
    if (occOnRetreat?.contested && !hasActiveAssaultOnTerritory(sandbox, mission.targetTerritoryId, mission.id)) {
        const targetT = state.territories?.[mission.targetTerritoryId];
        if (targetT && !isTerritoryPartitioned(targetT)) {
            if (sandbox.missions?.byId?.[mission.id]) {
                sandbox.missions.byId[mission.id] = failedDraft;
            }
            const hasLiveDefenders = getDefendingCombatEntities(sandbox, failedDraft, state).length > 0;
            if (!hasLiveDefenders && occOnRetreat.frontTrend !== 'pushed_back') {
                settleIdleOccupationIfUnengaged(sandbox, mission.targetTerritoryId, mission.id, now);
            }
        } else if (occOnRetreat.frontTrend !== 'pushed_back') {
            settleIdleOccupationIfUnengaged(sandbox, mission.targetTerritoryId, mission.id, now);
        }
    }
    appendMissionEvent(sandbox, {
        type: 'mission_failed',
        missionId: mission.id,
        factionId: mission.factionId,
        territoryIds: [mission.targetTerritoryId, ...mission.sourceTerritoryIds].filter(Boolean),
        message: `${formatMissionTypeLabel(mission.type, 'zh')}失败：${retreat.reason}。`,
        occurredAtMs: now,
    });
    sandbox.entities = indexWorldEntities(Object.values(sandbox.entities.byId || {}));
    return failedDraft;
}

function moveRetreatingEntitiesToSource(state, sandbox, territories, mission, entityIds, now) {
    const sourceTerritoryId = mission.sourceTerritoryIds[0];
    const source = territories?.[sourceTerritoryId];
    const factionDefeated = Boolean(mission.factionId && state?.factions?.[mission.factionId]?.isDefeated);

    entityIds.forEach((entityId, index) => {
        const entity = sandbox.entities.byId?.[entityId];
        if (!entity || entity.state === ENTITY_STATES.DEAD) {
            return;
        }

        const maxHp = Math.max(1, entity.maxHp ?? entity.hp ?? 1);
        const curHp = Math.max(0, entity.hp ?? maxHp);
        const hpRatio = curHp / maxHp;
        const sourceLost = Boolean(factionDefeated || (source && source.owner !== mission.factionId && !(source.owner && areFactionsAllied(state, mission.factionId, source.owner))));
        // 战役编制撤退途中若出发地已失守、所属势力战败或残血<=10%，判定遭追击/断路全歼（该覆灭就覆灭，不留 1% 僵尸）
        if (factionDefeated || (entity.metadata?.isFormation && (sourceLost || hpRatio <= 0.10))) {
            const reason = factionDefeated ? 'faction_defeated' : (sourceLost ? 'encircled' : 'pursuit_wiped');
            sandbox.entities.byId[entityId] = {
                ...entity,
                hp: 0,
                state: ENTITY_STATES.DEAD,
                missionId: null,
                metadata: {
                    ...(entity.metadata || {}),
                    shattered: true,
                    annihilatedReason: reason,
                    annihilatedAtMs: now,
                },
            };
            appendCombatEvent(sandbox, {
                type: COMBAT_EVENT_TYPES.FORMATION_ANNIHILATED,
                missionId: mission.id,
                factionId: territories?.[mission.targetTerritoryId]?.owner ?? null,
                victimFactionId: entity.factionId ?? mission.factionId,
                territoryId: mission.targetTerritoryId,
                targetEntityId: entity.id,
                reason,
                at: Date.now(),
                occurredAtMs: now,
                message: `${entity.metadata?.formationName || entity.id} 撤退受阻/伤亡过重，已全军覆灭！`,
            });
            markPendingRenderEntityDelta(sandbox.render, entityId);
            return;
        }
        const isShattered = hpRatio < FORMATION_SHATTERED_HP_RATIO;

        let nextTileId = entity.tileId ?? null;
        let nextSpatial = entity.spatial ?? null;
        const targetRetreatId = sourceTerritoryId || entity.territoryId;
        if (targetRetreatId && state?.campaignMap?.tilesById && state?.tacticalTiles?.ownerByTileId) {
            const srcReg = state.campaignMap.regionsById?.[targetRetreatId];
            const ownerMap = state.tacticalTiles.ownerByTileId;
            const curTileValid = entity.tileId
                && state.campaignMap.tilesById[entity.tileId]?.stateId === targetRetreatId
                && ownerMap[entity.tileId] === entity.factionId;
            if (!curTileValid && srcReg) {
                const retTileId = (srcReg.hubTileId && ownerMap[srcReg.hubTileId] === entity.factionId)
                    ? srcReg.hubTileId
                    : ((srcReg.tileIds || []).find((tid) => ownerMap[tid] === entity.factionId) || srcReg.hubTileId || srcReg.tileIds?.[0] || null);
                const retTile = retTileId ? state.campaignMap.tilesById[retTileId] : null;
                if (retTile) {
                    nextTileId = retTile.id;
                    nextSpatial = {
                        planeX: retTile.planeX,
                        planeY: retTile.planeY,
                        headingX: entity.spatial?.headingX ?? 1,
                        headingY: entity.spatial?.headingY ?? 0,
                    };
                }
            }
        }

        sandbox.entities.byId[entityId] = {
            ...entity,
            territoryId: targetRetreatId,
            ...(nextTileId ? { tileId: nextTileId } : {}),
            ...(nextSpatial ? { spatial: nextSpatial } : {}),
            position: source
                ? {
                    longitude: source.longitude,
                    latitude: source.latitude,
                    localX: 0.34 + (index % 3) * 0.12,
                    localY: 0.58 + (Math.floor(index / 3) % 3) * 0.12,
                    altitude: 0,
                }
                : entity.position,
            metadata: {
                ...(entity.metadata || {}),
                shattered: isShattered,
                lastRetreatMissionId: mission.id,
                lastRetreatedAtMs: now,
                retreatFromTerritoryId: mission.targetTerritoryId,
            },
        };
        markPendingRenderEntityDelta(sandbox.render, entityId);
    });
    sandbox.entities = indexWorldEntities(Object.values(sandbox.entities.byId || {}));
}

function updateOccupationAfterAssault(state, mission, now) {
    const sandbox = state.totalWarSandbox;
    const targetTerritory = state.territories?.[mission.targetTerritoryId];
    if (!targetTerritory) {
        return;
    }

    const liveAttackers = mission.assignedEntityIds
        .map((entityId) => sandbox.entities.byId?.[entityId])
        .filter((entity) => entity && entity.state !== ENTITY_STATES.DEAD);
    const liveEnemyCombatants = getDefendingCombatEntities(sandbox, mission);

    if (isCampaignFormationGame(state)) {
        const finalStep = resolveFrontlineBattleStep(state, mission, {
            attackers: liveAttackers,
            defenders: liveEnemyCombatants,
            deltaMs: 1400,
            now,
            readiness: {
                ammo: buildAssaultAmmunitionReadiness(state, mission, liveAttackers),
                fuel: buildAssaultFuelReadiness(state, mission, liveAttackers),
            },
        });
        if (!finalStep.captured) {
            // 未垮台前攻势波次结束，保留已侵蚀的突出部控制权并让未阵亡进攻编组回撤原阵地重整；若无其他交战任务则立即转为静止战线
            moveRetreatingEntitiesToSource(state, sandbox, state.territories, mission, liveAttackers.map((e) => e.id), now);
            settleIdleOccupationIfUnengaged(sandbox, mission.targetTerritoryId, mission.id, now);
        }
        const occ = finalStep.occupation || sandbox.occupation?.byTerritoryId?.[mission.targetTerritoryId];
        mergeMissionBattleReport(mission, {
            captured: Boolean(finalStep.captured),
            contested: Boolean(occ?.contested),
            collapsed: Boolean(finalStep.collapsed),
            collapseReason: finalStep.collapseReason || null,
            occupationProgress: occ?.progressByFactionId?.[mission.factionId] ?? (finalStep.captured ? 1 : 0),
            defenderCohesion: occ?.cohesion,
            controllerFactionId: occ?.controllerFactionId ?? targetTerritory.owner ?? null,
        }, now);
        return;
    }

    const previousOccupation = resolveCurrentOccupationState(sandbox, targetTerritory);
    const previousProgress = previousOccupation.progressByFactionId?.[mission.factionId] ?? 0;
    const nextProgress = liveAttackers.length > 0 && liveEnemyCombatants.length === 0
        ? 1
        : Math.min(0.95, previousProgress + (liveAttackers.length > 0 ? ASSAULT_OCCUPATION_PROGRESS_STEP : 0));
    const hasCaptured = nextProgress >= 1 && liveAttackers.length > 0;
    const nextOccupation = createOccupationState({
        territoryId: mission.targetTerritoryId,
        controllerFactionId: hasCaptured ? mission.factionId : previousOccupation.controllerFactionId,
        status: hasCaptured
            ? OCCUPATION_STATUSES.OCCUPIED
            : liveAttackers.length > 0 && liveEnemyCombatants.length > 0
                ? OCCUPATION_STATUSES.CONTESTED
                : previousOccupation.status,
        contested: liveAttackers.length > 0 && liveEnemyCombatants.length > 0,
        progressByFactionId: {
            ...(previousOccupation.progressByFactionId || {}),
            [mission.factionId]: nextProgress,
        },
        updatedAtMs: now,
    });

    sandbox.occupation.byTerritoryId[mission.targetTerritoryId] = nextOccupation;
    let prevOwner = targetTerritory.owner ?? null;
    let wasCapital = false;
    if (hasCaptured) {
        prevOwner = targetTerritory.owner ?? null;
        wasCapital = Boolean(targetTerritory.is_capital);
        reconcileCompetingAssaultsAfterCapture(state, targetTerritory.id, mission.factionId, now, {
            prevOwnerFactionId: prevOwner,
            prevOcc: previousOccupation,
        });
        targetTerritory.owner = mission.factionId;
        targetTerritory.partitionByFactionId = null;
        targetTerritory.is_capital = false;
        targetTerritory.unrest_ticks = 0;
        targetTerritory.is_suppressed = false;
        targetTerritory.satisfaction = Math.max(
            CONQUERED_SATISFACTION_START,
            Math.min(60, Math.round((targetTerritory.satisfaction ?? 60) * 0.65)),
        );
        const capSid = sandbox.settlements?.byTerritoryId?.[targetTerritory.id];
        const capSettlement = capSid ? sandbox.settlements?.byId?.[capSid] : null;
        if (capSettlement && !Object.isFrozen(capSettlement)) {
            capSettlement.factionId = mission.factionId;
            syncSettlementIndustryFromFacilities(capSettlement, buildTerritoryFacilitiesSnapshot(targetTerritory));
        }
        evacuateForeignUnitsAfterCapture(state, targetTerritory.id, mission.factionId, mission, now, {
            prevOwnerFactionId: prevOwner,
        });
        if (prevOwner && prevOwner !== mission.factionId) {
            reassignCapitalIfLost(state, prevOwner);
        }
        inheritCapturedTerritoryFieldSupply(state, targetTerritory, mission);
        refreshFactionSupplyLines(state, [mission.factionId, prevOwner]);
    }

    const actorName = state.factions?.[mission.factionId]?.name || mission.factionId;
    const cityName = targetTerritory.name || mission.targetTerritoryId;
    appendCombatEvent(sandbox, {
        type: COMBAT_EVENT_TYPES.OCCUPATION_CHANGED,
        missionId: mission.id,
        factionId: mission.factionId,
        previousOwnerId: hasCaptured ? prevOwner : targetTerritory.owner ?? null,
        wasCapital,
        territoryId: mission.targetTerritoryId,
        progress: nextProgress,
        controllerFactionId: nextOccupation.controllerFactionId,
        contested: nextOccupation.contested,
        message: hasCaptured
            ? `${actorName} captured ${cityName}.`
            : `${actorName} contested ${cityName}.`,
        occurredAtMs: now,
    });

    mergeMissionBattleReport(mission, {
        captured: hasCaptured,
        contested: nextOccupation.contested,
        occupationProgress: nextProgress,
        controllerFactionId: nextOccupation.controllerFactionId,
    }, now);
}

function resolveCurrentOccupationState(sandbox, targetTerritory) {
    const ownerFactionId = targetTerritory.owner ?? null;
    const stored = sandbox.occupation.byTerritoryId?.[targetTerritory.id];
    const isStoredStateFresh = stored && stored.controllerFactionId === ownerFactionId;

    if (isStoredStateFresh) {
        return stored;
    }

    return createOccupationState({
        territoryId: targetTerritory.id,
        controllerFactionId: ownerFactionId,
        status: ownerFactionId ? OCCUPATION_STATUSES.CONTROLLED : OCCUPATION_STATUSES.NEUTRAL,
        progressByFactionId: ownerFactionId ? { [ownerFactionId]: 1 } : {},
        updatedAtMs: stored?.updatedAtMs ?? 0,
    });
}
