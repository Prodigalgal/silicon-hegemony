import { CAPTURE_MODES } from './frontlineResolutionSystem.js';
import { appendFrontCombatEvent, routSurvivingDefendersOnCollapse } from './frontlineAttrition.js';
import {
    evacuateForeignUnitsAfterCapture,
    reassignCapitalIfLost,
    reconcileCompetingAssaultsAfterCapture,
    refreshFactionSupplyLines,
    withdrawNonHostileAssaultMission,
} from './frontlineEvacuation.js';
import { inheritCapturedTerritoryFieldSupply } from '../supplyLineRules.js';
import { BATTLE_SATISFACTION_MODIFIERS, CONQUERED_SATISFACTION_START } from '../constants.js';
import {
    COMBAT_EVENT_TYPES,
    ENTITY_CATEGORIES,
    ENTITY_STATES,
    MISSION_STATUSES,
    OCCUPATION_STATUSES,
    createOccupationState,
    indexMissions,
    indexWorldEntities,
} from '../totalWarSandboxSchema.js';
import { syncTerritoryArmyFromLiveFormations } from '../formations/formationApRules.js';
import { FORMATION_STANCES, getFormationStance, isAirFormation, isNavalFormation } from '../formations/formationCatalog.js';
import { buildTerritoryFacilitiesSnapshot, syncSettlementIndustryFromFacilities } from '../formations/territoryFacilities.js';
import { isAssaultMissionType } from '../missions/airNavalMission.js';
import { moveAssignedEntitiesToTarget, releaseMissionEntities } from '../missions/missionMovement.js';
import { buildMissionBattleReport, mergeMissionBattleReport } from '../missions/missionBattleReport.js';
import { areFactionsAllied, isTerritoryPartitioned } from '../diplomacySystem.js';
import { queueWorldEvent } from '../../engine/realtime/realtimeWorldEvents.js';
import { BROADCAST_CATEGORIES, recordBroadcastBubble } from '../broadcastBubbles.js';
import {
    CHRONICLE_CATEGORIES,
    incrementFactionChronicleStat,
    recordChronicleMilestone,
} from '../matchChronicleAnalytics.js';
import { cloneTacticalTilesForMutation } from '../tactical/tacticalTileState.js';
import { damageRailAtTile } from '../tactical/tacticalRailNetwork.js';
import { enforceFormationTileBounds } from '../tactical/tacticalTilePathfinding.js';

export function commitCaptureBreakthrough(state, targetTerritory, mission, prevOcc, {
    env,
    collapsed = false,
    captureMode = CAPTURE_MODES.DEFENDERS_WIPED,
    collapseReason = null,
    defenders = [],
    attrition = { bonusDamageDealt: 0, bonusDamageTaken: 0, destroyedIds: [], annihilatedIds: [], routedIds: [] },
    powerRatio = 1,
    now = 0,
}) {
    const sandbox = state.totalWarSandbox;
    const routInfo = collapsed
        ? routSurvivingDefendersOnCollapse(state, targetTerritory, mission, defenders, now, { powerRatio })
        : { escapeTerritoryId: null, routedIds: [], shatteredIds: [] };

    const prevOwner = targetTerritory.owner ?? null;
    const wasCapital = Boolean(targetTerritory.is_capital);
    const competeRes = reconcileCompetingAssaultsAfterCapture(state, targetTerritory.id, mission.factionId, now, {
        prevOwnerFactionId: prevOwner,
        prevOcc,
    });
    const hasHostileChallengers = Object.keys(competeRes.hostileProgressByFactionId).length > 0;
    targetTerritory.owner = mission.factionId;
    targetTerritory.partitionByFactionId = null;
    targetTerritory.is_capital = false;

    // 同步宏观占领至微地块实控归属，避免动态战线与铁路建造权限失步
    const capturedRegTiles = state.campaignMap?.regionsById?.[targetTerritory.id]?.tileIds;
    if (state.tacticalTiles?.ownerByTileId && Array.isArray(capturedRegTiles) && capturedRegTiles.length > 0) {
        const nextTt = cloneTacticalTilesForMutation(state.tacticalTiles);
        let anyTileFlipped = false;
        for (let i = 0; i < capturedRegTiles.length; i += 1) {
            const tid = capturedRegTiles[i];
            if (nextTt.ownerByTileId[tid] !== mission.factionId) {
                nextTt.ownerByTileId[tid] = mission.factionId;
                damageRailAtTile(nextTt, tid);
                anyTileFlipped = true;
            }
        }
        if (anyTileFlipped) {
            nextTt.revision = (Number(nextTt.revision) || 0) + 1;
            nextTt.ownerRevision = (Number(nextTt.ownerRevision) || 0) + 1;
            state.tacticalTiles = nextTt;
            enforceFormationTileBounds(state, now);
        }
    }
    targetTerritory.unrest_ticks = 0;
    targetTerritory.is_suppressed = false;
    targetTerritory.satisfaction = Math.max(
        CONQUERED_SATISFACTION_START,
        Math.min(60, Math.round((targetTerritory.satisfaction ?? 60) * 0.65)),
    );

    // 同步定居点归属与工业产能，确保占领方立刻接管当地粮食/电力/燃料/弹药/芯片产线
    const capSid = sandbox.settlements?.byTerritoryId?.[targetTerritory.id];
    const capSettlement = capSid ? sandbox.settlements?.byId?.[capSid] : null;
    if (capSettlement && !Object.isFrozen(capSettlement)) {
        capSettlement.factionId = mission.factionId;
        syncSettlementIndustryFromFacilities(capSettlement, buildTerritoryFacilitiesSnapshot(targetTerritory));
    }

    // 战果士气反馈（BATTLE_SATISFACTION_MODIFIERS）
    const victoryBoost = powerRatio >= 2.5
        ? BATTLE_SATISFACTION_MODIFIERS.CRUSHING_VICTORY
        : BATTLE_SATISFACTION_MODIFIERS.NORMAL_VICTORY;
    const srcBoostId = env?.sourceId || Object.values(state.territories || {}).find((t) => t?.owner === mission.factionId && t.is_capital)?.id;
    const atkBoostTerritory = srcBoostId ? state.territories?.[srcBoostId] : null;
    if (atkBoostTerritory && atkBoostTerritory.owner === mission.factionId && !Object.isFrozen(atkBoostTerritory)) {
        atkBoostTerritory.satisfaction = Math.min(100, Math.round((atkBoostTerritory.satisfaction ?? 70) + victoryBoost * 0.6));
    }
    if (prevOwner && prevOwner !== mission.factionId) {
        const prevCapital = Object.values(state.territories || {}).find((t) => t?.owner === prevOwner && t.is_capital && t.id !== targetTerritory.id);
        if (prevCapital && !Object.isFrozen(prevCapital)) {
            prevCapital.satisfaction = Math.max(0, Math.round((prevCapital.satisfaction ?? 65) + Math.round(BATTLE_SATISFACTION_MODIFIERS.DEFEAT * 0.75)));
        }
    }

    const nextOcc = createOccupationState({
        territoryId: targetTerritory.id,
        controllerFactionId: mission.factionId,
        status: hasHostileChallengers ? OCCUPATION_STATUSES.CONTESTED : OCCUPATION_STATUSES.OCCUPIED,
        contested: hasHostileChallengers,
        progressByFactionId: {
            [mission.factionId]: 1,
            ...competeRes.hostileProgressByFactionId,
        },
        cohesion: 0.72,
        resistanceIntensity: 0,
        frontSourceByFactionId: {
            ...(env.sourceId ? { [mission.factionId]: env.sourceId } : {}),
            ...competeRes.hostileFrontSources,
        },
        frontSourcesByFactionId: {
            ...(env.sourceId ? { [mission.factionId]: [env.sourceId] } : {}),
            ...(competeRes.hostileFrontSourcesList || {}),
        },
        collapsedAtMs: collapsed ? now : (prevOcc.collapsedAtMs ?? null),
        collapseReason: collapsed ? collapseReason : null,
        captureMode,
        updatedAtMs: now,
    });
    sandbox.occupation.byTerritoryId[targetTerritory.id] = nextOcc;

    // 若原领主 (prevOwner) 曾从刚被攻陷的 targetTerritory 向攻方出发省推进过突出部，其进攻出发基地已失守，同步清空该孤立反向突出部
    if (prevOwner && prevOwner !== mission.factionId && Array.isArray(mission.sourceTerritoryIds)) {
        mission.sourceTerritoryIds.forEach((sid) => {
            if (!sid || state.territories?.[sid]?.owner !== mission.factionId) return;
            const srcOcc = sandbox.occupation?.byTerritoryId?.[sid];
            if (!srcOcc) return;
            const prevSalient = Number(srcOcc.progressByFactionId?.[prevOwner]) || 0;
            const recFrom = srcOcc.frontSourceByFactionId?.[prevOwner] ?? null;
            if (prevSalient > 0 && (!recFrom || recFrom === targetTerritory.id)) {
                const nextSrcProg = { ...(srcOcc.progressByFactionId || {}) };
                const nextSrcSec = { ...(srcOcc.frontSectorsByFactionId || {}) };
                const nextSrcFrom = { ...(srcOcc.frontSourceByFactionId || {}) };
                delete nextSrcProg[prevOwner];
                delete nextSrcSec[prevOwner];
                delete nextSrcFrom[prevOwner];
                const stillEnemy = Object.entries(nextSrcProg).some(([fid, p]) => fid !== mission.factionId && p >= 0.005);
                if (!stillEnemy) nextSrcProg[mission.factionId] = 1;
                sandbox.occupation.byTerritoryId[sid] = createOccupationState({
                    ...srcOcc,
                    contested: stillEnemy,
                    status: stillEnemy ? OCCUPATION_STATUSES.CONTESTED : OCCUPATION_STATUSES.CONTROLLED,
                    progressByFactionId: nextSrcProg,
                    frontSectorsByFactionId: nextSrcSec,
                    frontSourceByFactionId: nextSrcFrom,
                    frontMomentum: 0,
                    frontTrend: stillEnemy ? 'holding' : null,
                    updatedAtMs: now,
                });
            }
        });
    }

    const destroyed = [...(attrition.destroyedIds || []), ...routInfo.shatteredIds];
    // 占领完成后无条件强制撤离（或无退路合围全歼）领地内残留的原守军与任何第三方势力部队，并自动转移失陷首都
    const evac = evacuateForeignUnitsAfterCapture(state, targetTerritory.id, mission.factionId, mission, now, {
        powerRatio,
        prevOwnerFactionId: prevOwner,
    });
    if (prevOwner && prevOwner !== mission.factionId) {
        reassignCapitalIfLost(state, prevOwner);
    }
    inheritCapturedTerritoryFieldSupply(state, targetTerritory, mission);
    refreshFactionSupplyLines(state, [mission.factionId, prevOwner]);
    const mergedRoutedIds = [...new Set([...routInfo.routedIds, ...(evac.routedIds || [])])];
    const mergedAnnihilatedIds = [...new Set([...(attrition.annihilatedIds || []), ...routInfo.shatteredIds, ...(evac.annihilatedIds || [])])];
    if (sandbox.entities?.byId) {
        sandbox.entities = indexWorldEntities(Object.values(sandbox.entities.byId));
    }
    if (!Object.isFrozen(targetTerritory)) {
        syncTerritoryArmyFromLiveFormations(state, targetTerritory.id);
    }

    incrementFactionChronicleStat(state, mission.factionId, 'territoriesCaptured', 1);
    if (prevOwner && prevOwner !== mission.factionId) {
        incrementFactionChronicleStat(state, prevOwner, 'territoriesLost', 1);
    }
    if (mission?.type === 'AMPHIBIOUS_ASSAULT' || mission?.type === 'amphibious_assault' || mission?.metadata?.isAmphibious) {
        incrementFactionChronicleStat(state, mission.factionId, 'amphibiousCaptures', 1);
        const atkName = state.factions?.[mission.factionId]?.name ?? mission.factionId;
        const cityName = targetTerritory.name || targetTerritory.id;
        recordChronicleMilestone(state, {
            dedupeKey: `amphibious_capture:${mission.factionId}:${targetTerritory.id}:${Math.floor(now / 60000)}`,
            category: CHRONICLE_CATEGORIES.COMBAT,
            severity: 'important',
            title: `跨海两栖夺占：${cityName}`,
            summary: `${atkName} 登陆部队突破岸防滩头，成功跨海夺占 ${cityName}！`,
            factionIds: [mission.factionId, prevOwner].filter(Boolean),
            territoryId: targetTerritory.id,
            timeMs: now,
        });
    }

    if (wasCapital && prevOwner && prevOwner !== mission.factionId) {
        const atkName = state.factions?.[mission.factionId]?.name ?? mission.factionId;
        const defName = state.factions?.[prevOwner]?.name ?? prevOwner;
        const cityName = targetTerritory.name || targetTerritory.id;
        incrementFactionChronicleStat(state, mission.factionId, 'capitalsCaptured', 1);
        incrementFactionChronicleStat(state, prevOwner, 'capitalsLost', 1);
        recordChronicleMilestone(state, {
            dedupeKey: `capital_fall:${targetTerritory.id}:${now}`,
            category: CHRONICLE_CATEGORIES.CAPITAL,
            severity: 'critical',
            title: `首都陷落：${cityName}`,
            summary: `${atkName} 攻克 ${defName} 首都 ${cityName}，战局天平发生重大倾斜！`,
            factionIds: [mission.factionId, prevOwner],
            territoryId: targetTerritory.id,
            timeMs: now,
        });
        recordBroadcastBubble(state, {
            factionId: mission.factionId,
            territoryId: targetTerritory.id,
            category: BROADCAST_CATEGORIES.COMBAT,
            priority: 94,
            title: '首都易手',
            text: `我军已攻占 ${defName} 首都 ${cityName}！`,
            createdAtMs: now,
        });
    }

    const actorName = state.factions?.[mission.factionId]?.name || mission.factionId;
    const cityName = targetTerritory.name || targetTerritory.id;
    appendFrontCombatEvent(sandbox, {
        type: COMBAT_EVENT_TYPES.OCCUPATION_CHANGED,
        missionId: mission.id,
        factionId: mission.factionId,
        previousOwnerId: prevOwner,
        wasCapital,
        territoryId: targetTerritory.id,
        progress: 1,
        controllerFactionId: mission.factionId,
        contested: false,
        collapsed,
        captureMode,
        collapseReason,
        routedEntityIds: mergedRoutedIds,
        annihilatedEntityIds: mergedAnnihilatedIds,
        escapeTerritoryId: routInfo.escapeTerritoryId,
        at: Date.now(),
        message: collapsed
            ? `${actorName} 夺占 ${cityName}（${collapseReason || captureMode}）！`
            : `${actorName} 清空守军并占领 ${cityName}。`,
        occurredAtMs: now,
    });

    return {
        captured: true,
        collapsed,
        captureMode,
        collapseReason,
        routedEntityIds: mergedRoutedIds,
        annihilatedEntityIds: mergedAnnihilatedIds,
        escapeTerritoryId: routInfo.escapeTerritoryId,
        occupation: nextOcc,
        bonusDamageDealt: attrition.bonusDamageDealt,
        bonusDamageTaken: attrition.bonusDamageTaken,
        destroyedEntityIds: [...new Set([...destroyed, ...(evac.annihilatedIds || [])])],
    };
}

export function commitPeacefulNeutralPartition(state, targetTerritory, contenders = [], partitionShares = {}, prevOcc = null, {
    frontSourceByFactionId = {},
    frontSourcesByFactionId = {},
    frontSectorsByFactionId = {},
    now = 0,
} = {}) {
    const sandbox = state?.totalWarSandbox;
    if (!sandbox || !targetTerritory || !Array.isArray(contenders) || contenders.length < 2) {
        return null;
    }
    const tid = targetTerritory.id;
    const ranked = [...contenders].sort((a, b) => (
        (Number(partitionShares[b.fKey]) || 0) - (Number(partitionShares[a.fKey]) || 0)
        || (b.power || 0) - (a.power || 0)
        || String(a.fKey).localeCompare(String(b.fKey))
    ));
    const majorityFactionId = ranked[0]?.fKey || null;
    if (!majorityFactionId) return null;

    const cleanShares = {};
    let shareSum = 0;
    ranked.forEach((p, idx) => {
        if (idx === ranked.length - 1) {
            cleanShares[p.fKey] = Number(Math.max(0.01, Math.min(0.99, 1 - shareSum)).toFixed(4));
        } else {
            const val = Number(Math.max(0.01, Math.min(0.99, Number(partitionShares[p.fKey]) || 0)).toFixed(4));
            cleanShares[p.fKey] = val;
            shareSum += val;
        }
    });

    if (!Object.isFrozen(targetTerritory)) {
        targetTerritory.owner = majorityFactionId;
        targetTerritory.partitionByFactionId = cleanShares;
        targetTerritory.is_capital = false;
        targetTerritory.unrest_ticks = 0;
        targetTerritory.is_suppressed = false;
        targetTerritory.satisfaction = Math.max(
            CONQUERED_SATISFACTION_START,
            Math.min(65, Math.round((targetTerritory.satisfaction ?? 60) * 0.78)),
        );
    }

    const capSid = sandbox.settlements?.byTerritoryId?.[tid];
    const capSettlement = capSid ? sandbox.settlements?.byId?.[capSid] : null;
    if (capSettlement && !Object.isFrozen(capSettlement)) {
        capSettlement.factionId = majorityFactionId;
        syncSettlementIndustryFromFacilities(capSettlement, buildTerritoryFacilitiesSnapshot(targetTerritory));
    }

    const nextOcc = createOccupationState({
        territoryId: tid,
        controllerFactionId: majorityFactionId,
        status: OCCUPATION_STATUSES.PARTITIONED,
        contested: false,
        progressByFactionId: { ...cleanShares },
        partitionSharesByFactionId: { ...cleanShares },
        cohesion: 0.86,
        resistanceIntensity: 0,
        frontMomentum: 0,
        frontTrend: null,
        frontSourceByFactionId,
        frontSourcesByFactionId,
        frontSectorsByFactionId,
        collapsedAtMs: prevOcc?.collapsedAtMs ?? null,
        collapseReason: '非敌对势力按推进实控占比和平分治',
        captureMode: 'peaceful_partition',
        updatedAtMs: now,
    });
    sandbox.occupation.byTerritoryId[tid] = nextOcc;

    const coHolderSet = new Set(Object.keys(cleanShares));
    const touchedTerritories = new Set([tid]);

    // 全部参与分治的非敌对势力突击任务和平完结，部队按各自所占区域进驻防卫（绝不驱逐或取消！）
    ranked.forEach((side) => {
        (side.missions || []).forEach((m) => {
            if (!m?.id) return;
            moveAssignedEntitiesToTarget(sandbox, state.territories, m);
            const updated = {
                ...m,
                status: MISSION_STATUSES.COMPLETED,
                progress: 1,
                metadata: {
                    ...(m.metadata || {}),
                    partitionShare: cleanShares[side.fKey],
                    peacefulPartition: true,
                },
            };
            mergeMissionBattleReport(updated, {
                captured: true,
                contested: false,
                collapsed: false,
                occupationProgress: cleanShares[side.fKey],
                controllerFactionId: side.fKey,
            }, now);
            updated.metadata.battleReport = buildMissionBattleReport(updated, now);
            sandbox.missions.byId[m.id] = updated;
            releaseMissionEntities(sandbox, updated);
            (m.sourceTerritoryIds || []).forEach((sid) => {
                if (sid) touchedTerritories.add(sid);
            });
        });
    });

    // 若还有其他尚未接触战线的非敌对第三方正在集结突击该中立省，有序撤回；已在场分治各方不受影响
    if (sandbox.missions?.byId) {
        const activeSet = new Set([MISSION_STATUSES.QUEUED, MISSION_STATUSES.PREPARING, MISSION_STATUSES.RUNNING, MISSION_STATUSES.PAUSED]);
        Object.values(sandbox.missions.byId).forEach((m) => {
            if (
                !m
                || !isAssaultMissionType(m.type)
                || !activeSet.has(m.status)
                || m.targetTerritoryId !== tid
                || coHolderSet.has(m.factionId)
            ) {
                return;
            }
            withdrawNonHostileAssaultMission(state, m, tid, majorityFactionId, now, {
                reindexMissions: false,
                reason: '目标中立领地已完成多方和平分治，后发部队有序撤回原阵地',
            });
        });
        sandbox.missions = indexMissions(Object.values(sandbox.missions.byId));
    }

    if (sandbox.entities?.byId) {
        sandbox.entities = indexWorldEntities(Object.values(sandbox.entities.byId));
    }
    const leadMission = ranked[0]?.primaryMission || null;
    inheritCapturedTerritoryFieldSupply(state, targetTerritory, leadMission);
    refreshFactionSupplyLines(state, [...coHolderSet]);
    touchedTerritories.forEach((syncTid) => {
        if (!Object.isFrozen(state.territories?.[syncTid])) {
            syncTerritoryArmyFromLiveFormations(state, syncTid);
        }
    });

    const cityName = targetTerritory.name || tid;
    const shareText = ranked
        .map((p) => `${state.factions?.[p.fKey]?.name || p.fKey} ${Math.round((cleanShares[p.fKey] || 0) * 100)}%`)
        .join(' / ');

    ranked.forEach((p) => {
        incrementFactionChronicleStat(state, p.fKey, 'territoriesCaptured', Number((cleanShares[p.fKey] || 0).toFixed(2)));
    });
    recordChronicleMilestone(state, {
        dedupeKey: `peaceful_partition:${tid}:${now}`,
        category: CHRONICLE_CATEGORIES.DIPLOMACY || CHRONICLE_CATEGORIES.COMBAT,
        severity: 'important',
        title: `${cityName} 和平分治`,
        summary: `非敌对各方按实控占比划界分治 ${cityName}：${shareText}。`,
        factionIds: ranked.map((p) => p.fKey),
        territoryId: tid,
        timeMs: now,
    });
    if (state?.realtime) {
        queueWorldEvent(state, {
            category: 'diplomacy',
            severity: 'info',
            factionIds: ranked.map((p) => p.fKey),
            territoryIds: [tid],
            dedupeKey: `peaceful_partition:${tid}`,
            watchPriority: 64,
            title: `${cityName} 和平分治落定`,
            summary: `未宣战各方按实控面积和平划界分治 ${cityName}（${shareText}），各自驻军留守并享有对应权益。`,
        });
    }
    appendFrontCombatEvent(sandbox, {
        type: COMBAT_EVENT_TYPES.OCCUPATION_CHANGED,
        missionId: leadMission?.id ?? null,
        factionId: majorityFactionId,
        previousOwnerId: null,
        territoryId: tid,
        progress: 1,
        controllerFactionId: majorityFactionId,
        contested: false,
        partitionSharesByFactionId: cleanShares,
        captureMode: 'peaceful_partition',
        at: Date.now(),
        occurredAtMs: now,
        message: `${cityName} 由非敌对势力按实控比例和平分治（${shareText}）。`,
    });

    return {
        partitioned: true,
        majorityFactionId,
        partitionSharesByFactionId: cleanShares,
        occupation: nextOcc,
    };
}

function collectActiveAssaultFactionsByTerritory(sandbox) {
    const map = new Map();
    Object.values(sandbox?.missions?.byId || {}).forEach((m) => {
        if (
            m
            && isAssaultMissionType(m.type)
            && (m.status === MISSION_STATUSES.RUNNING || m.status === MISSION_STATUSES.PREPARING)
            && m.targetTerritoryId
            && m.factionId
        ) {
            let set = map.get(m.targetTerritoryId);
            if (!set) {
                set = new Set();
                map.set(m.targetTerritoryId, set);
            }
            set.add(m.factionId);
        }
    });
    return map;
}

function getTerritoryLiveDefendersInfo(state, territoryId, ownerId) {
    const sandbox = state?.totalWarSandbox;
    const ids = sandbox?.entities?.byTerritoryId?.[territoryId] || [];
    let liveDefenderCount = 0;
    let hasDefendStance = false;
    for (let i = 0; i < ids.length; i += 1) {
        const e = sandbox?.entities?.byId?.[ids[i]];
        if (!e || e.state === ENTITY_STATES.DEAD || (e.hp ?? 1) <= 0) continue;
        if (e.category !== ENTITY_CATEGORIES.UNIT && e.category !== ENTITY_CATEGORIES.VEHICLE) continue;
        if (isAirFormation(e) || isNavalFormation(e)) continue;
        const defendsOwner = ownerId
            ? (e.factionId === ownerId || (e.factionId && areFactionsAllied(state, ownerId, e.factionId)))
            : !e.factionId;
        if (!defendsOwner) continue;
        liveDefenderCount += 1;
        const stance = getFormationStance(e);
        if (stance === FORMATION_STANCES.DEFEND || stance === FORMATION_STANCES.COUNTERATTACK) {
            hasDefendStance = true;
        }
    }
    return { liveDefenderCount, hasDefendStance };
}

/**
 * 检查是否存在已被击退/无活跃攻势、但仍残留敌方突出部且守军存活的地块，用于驱动防守方将战线平滑回推至原省界。
 */
export function hasPendingDefenderRollback(state) {
    const occByTerritory = state?.totalWarSandbox?.occupation?.byTerritoryId;
    if (!occByTerritory) return false;
    const activeByTid = collectActiveAssaultFactionsByTerritory(state.totalWarSandbox);
    for (const [tid, occ] of Object.entries(occByTerritory)) {
        if (!occ || occ.status === OCCUPATION_STATUSES.PARTITIONED) continue;
        const territory = state.territories?.[tid];
        if (!territory || isTerritoryPartitioned(territory)) continue;
        const ownerId = territory.owner ?? null;
        const activeSet = activeByTid.get(tid);
        const hasUnengagedSalient = Object.entries(occ.progressByFactionId || {}).some(
            ([fid, prog]) => fid && fid !== ownerId && Number(prog) >= 0.015 && (!activeSet || !activeSet.has(fid)),
        );
        if (!hasUnengagedSalient) continue;
        const { liveDefenderCount } = getTerritoryLiveDefendersInfo(state, tid, ownerId);
        if (liveDefenderCount > 0) {
            return true;
        }
    }
    return false;
}

/**
 * 当进攻方失利撤退、被击溃或中止攻势后，若领土内有存活守军（尤其是处于防守/反攻姿态的驻军），
 * 实时平滑将残留敌方战线回推收复至原本的省界线（0%），彻底告别攻势失败后战线冻结不动的问题。
 */
export function advanceDefenderFrontlineRollback(state, deltaMs = 500, now = 0) {
    const sandbox = state?.totalWarSandbox;
    const occByTerritory = sandbox?.occupation?.byTerritoryId;
    if (!occByTerritory) return 0;

    const sec = Math.max(0.05, Math.min(4.0, (Number(deltaMs) || 500) / 1000));
    const activeByTid = collectActiveAssaultFactionsByTerritory(sandbox);
    let updated = 0;

    Object.entries(occByTerritory).forEach(([tid, occ]) => {
        if (!occ || occ.status === OCCUPATION_STATUSES.PARTITIONED) return;
        const territory = state.territories?.[tid];
        if (!territory || isTerritoryPartitioned(territory)) return;
        const ownerId = territory.owner ?? null;
        const activeSet = activeByTid.get(tid);
        const entries = Object.entries(occ.progressByFactionId || {});
        const hasUnengagedSalient = entries.some(
            ([fid, prog]) => fid && fid !== ownerId && Number(prog) >= 0.015 && (!activeSet || !activeSet.has(fid)),
        );
        if (!hasUnengagedSalient) return;

        const { liveDefenderCount, hasDefendStance } = getTerritoryLiveDefendersInfo(state, tid, ownerId);
        if (liveDefenderCount <= 0) return;

        // 防守/反攻姿态守军在敌方攻势失利后，主动沿失地推进收复至原本边界线（约 4~6 秒平滑肉眼可见推回原省界）
        const baseRate = hasDefendStance ? 0.055 : 0.038;
        const supplyFactor = territory.has_supply_shortage ? 0.65 : 1.0;
        const step = baseRate * supplyFactor * sec;

        const nextProgressMap = {};
        const nextSectorsMap = { ...(occ.frontSectorsByFactionId || {}) };
        const nextSectorTrendsMap = { ...(occ.frontSectorTrendsByFactionId || {}) };
        const nextFrontSourceMap = { ...(occ.frontSourceByFactionId || {}) };
        const nextFrontSourcesListMap = { ...(occ.frontSourcesByFactionId || {}) };
        const nextAssignmentsMap = { ...(occ.frontSectorAssignmentsByFactionId || {}) };
        let stillContested = false;
        let anyReceding = false;

        entries.forEach(([fid, rawProg]) => {
            const prog = Number(rawProg) || 0;
            if (fid === ownerId) {
                nextProgressMap[fid] = prog;
                return;
            }
            if (activeSet?.has(fid)) {
                nextProgressMap[fid] = prog;
                if (prog >= 0.015) stillContested = true;
                return;
            }
            const nextVal = Math.max(0, Number((prog - step).toFixed(4)));
            if (nextVal >= 0.018) {
                nextProgressMap[fid] = nextVal;
                const oldSectors = occ.frontSectorsByFactionId?.[fid];
                if (Array.isArray(oldSectors) && oldSectors.length > 0) {
                    const scale = prog > 0.001 ? nextVal / prog : 0;
                    nextSectorsMap[fid] = oldSectors.map((sv) => Math.max(0.015, Number((sv * scale).toFixed(4))));
                    nextSectorTrendsMap[fid] = oldSectors.map(() => 'pushed_back');
                }
                stillContested = true;
                anyReceding = true;
            } else {
                delete nextSectorsMap[fid];
                delete nextSectorTrendsMap[fid];
                delete nextFrontSourceMap[fid];
                delete nextFrontSourcesListMap[fid];
                delete nextAssignmentsMap[fid];
                anyReceding = true;
            }
        });

        if (ownerId && !stillContested) {
            nextProgressMap[ownerId] = 1;
        }
        const prevCohesion = Number.isFinite(occ.cohesion) ? occ.cohesion : 1;
        const nextCohesion = Math.min(1, Number((prevCohesion + 0.08 * sec).toFixed(4)));

        occByTerritory[tid] = createOccupationState({
            ...occ,
            controllerFactionId: ownerId,
            status: stillContested
                ? OCCUPATION_STATUSES.CONTESTED
                : (ownerId ? OCCUPATION_STATUSES.CONTROLLED : OCCUPATION_STATUSES.NEUTRAL),
            contested: stillContested,
            progressByFactionId: nextProgressMap,
            frontSourceByFactionId: stillContested ? nextFrontSourceMap : {},
            frontSourcesByFactionId: stillContested ? nextFrontSourcesListMap : {},
            frontSectorsByFactionId: stillContested ? nextSectorsMap : {},
            frontSectorTrendsByFactionId: stillContested ? nextSectorTrendsMap : {},
            frontSectorAssignmentsByFactionId: stillContested ? nextAssignmentsMap : {},
            cohesion: nextCohesion,
            resistanceIntensity: 0,
            frontMomentum: stillContested && anyReceding ? -0.58 : 0,
            frontTrend: stillContested ? (anyReceding ? 'pushed_back' : 'holding') : null,
            updatedAtMs: now || occ.updatedAtMs || 0,
        });
        updated += 1;
    });

    return updated;
}

export function hasActiveAssaultOnTerritory(sandbox, territoryId, excludeMissionId = null) {
    if (!sandbox?.missions?.byId || !territoryId) return false;
    return Object.values(sandbox.missions.byId).some((m) => (
        m
        && m.id !== excludeMissionId
        && isAssaultMissionType(m.type)
        && (m.status === 'running' || m.status === 'preparing')
        && m.targetTerritoryId === territoryId
    ));
}

export function settleIdleOccupationIfUnengaged(sandbox, territoryId, excludeMissionId = null, now = 0) {
    if (!sandbox?.occupation?.byTerritoryId || !territoryId) return false;
    if (hasActiveAssaultOnTerritory(sandbox, territoryId, excludeMissionId)) return false;
    const occ = sandbox.occupation.byTerritoryId[territoryId];
    if (!occ || !occ.contested) return false;
    sandbox.occupation.byTerritoryId[territoryId] = createOccupationState({
        ...occ,
        resistanceIntensity: 0,
        frontMomentum: 0,
        frontTrend: 'holding',
        updatedAtMs: now || occ.updatedAtMs || 0,
    });
    return true;
}

export function consolidatePeacetimeOccupationTick(state, now = 0) {
    const sandbox = state?.totalWarSandbox;
    const occByTerritory = sandbox?.occupation?.byTerritoryId;
    if (!occByTerritory) return 0;

    const activeAssaultTargets = new Set();
    Object.values(sandbox?.missions?.byId || {}).forEach((m) => {
        if (m && isAssaultMissionType(m.type) && (m.status === 'running' || m.status === 'preparing')) {
            if (m.targetTerritoryId) activeAssaultTargets.add(m.targetTerritoryId);
        }
    });

    const nextByTerritory = { ...occByTerritory };
    let updated = 0;
    Object.entries(occByTerritory).forEach(([territoryId, occ]) => {
        if (!occ || activeAssaultTargets.has(territoryId)) return;
        const territory = state.territories?.[territoryId];
        if (!territory) return;

        // 和平分治领土的划界占比是永久国界，和平整顿期间绝不衰减分治份额，仅恢复防线韧性
        if (occ.status === OCCUPATION_STATUSES.PARTITIONED || isTerritoryPartitioned(territory)) {
            const prevCohesion = Number.isFinite(occ.cohesion) ? occ.cohesion : 1;
            if (prevCohesion < 0.99 && !territory.has_supply_shortage) {
                nextByTerritory[territoryId] = createOccupationState({
                    ...occ,
                    cohesion: Math.min(1, Number((prevCohesion + 0.045).toFixed(4))),
                    updatedAtMs: now,
                });
                updated += 1;
            }
            return;
        }

        // 若本 tick 已由 advanceDefenderFrontlineRollback 推进了平滑回退，跳过重复扣减避免瞬时跳变
        if (now > 0 && occ.updatedAtMs === now) return;

        const ownerId = territory.owner ?? null;
        const prevCohesion = Number.isFinite(occ.cohesion) ? occ.cohesion : 1;
        const hasEnemyShare = Object.entries(occ.progressByFactionId || {}).some(
            ([fid, prog]) => fid !== ownerId && prog > 0.01,
        );

        if (!occ.contested && !hasEnemyShare && prevCohesion >= 0.99) return;

        const nextCohesion = territory.has_supply_shortage
            ? prevCohesion
            : Math.min(1, Number((prevCohesion + 0.045).toFixed(4)));

        const nextProgressMap = {};
        const nextSectorsMap = {};
        let stillContested = false;
        const { liveDefenderCount: liveGarrisonCount, hasDefendStance } = getTerritoryLiveDefendersInfo(state, territoryId, ownerId);

        Object.entries(occ.progressByFactionId || {}).forEach(([fid, prog]) => {
            if (fid === ownerId) {
                nextProgressMap[fid] = prog;
                return;
            }
            // 攻势结束后只要守军仍在当地驻防（尤其是防守/反攻姿态），主动稳步将战线收复回原省界；
            // 仅当领土内无任何守军驻防且对方前沿仍有兵力时才极缓慢整顿。
            const recoveryStep = liveGarrisonCount > 0
                ? (territory.has_supply_shortage ? 0.05 : (hasDefendStance ? 0.14 : 0.10))
                : 0.012;
            const nextVal = Math.max(0, Number((prog - recoveryStep).toFixed(4)));
            if (nextVal >= 0.02) {
                nextProgressMap[fid] = nextVal;
                const oldSectors = occ.frontSectorsByFactionId?.[fid];
                if (Array.isArray(oldSectors) && oldSectors.length > 0) {
                    const scale = prog > 0.001 ? nextVal / prog : 1;
                    nextSectorsMap[fid] = oldSectors.map((sv) => Math.max(0.015, Number((sv * scale).toFixed(4))));
                }
                stillContested = true;
            }
        });
        if (ownerId && !stillContested) {
            nextProgressMap[ownerId] = 1;
        }

        nextByTerritory[territoryId] = createOccupationState({
            ...occ,
            controllerFactionId: ownerId,
            status: stillContested
                ? OCCUPATION_STATUSES.CONTESTED
                : (ownerId ? OCCUPATION_STATUSES.CONTROLLED : OCCUPATION_STATUSES.NEUTRAL),
            contested: stillContested,
            progressByFactionId: nextProgressMap,
            frontSectorsByFactionId: stillContested ? nextSectorsMap : {},
            frontSectorTrendsByFactionId: stillContested ? occ.frontSectorTrendsByFactionId : {},
            frontSectorAssignmentsByFactionId: stillContested ? occ.frontSectorAssignmentsByFactionId : {},
            cohesion: nextCohesion,
            resistanceIntensity: 0,
            frontMomentum: stillContested && liveGarrisonCount > 0 ? -0.45 : 0,
            frontTrend: stillContested ? (liveGarrisonCount > 0 ? 'pushed_back' : 'holding') : null,
            updatedAtMs: now,
        });
        updated += 1;
    });

    if (updated > 0) {
        sandbox.occupation = {
            ...sandbox.occupation,
            byTerritoryId: nextByTerritory,
        };
    }

    return updated;
}
