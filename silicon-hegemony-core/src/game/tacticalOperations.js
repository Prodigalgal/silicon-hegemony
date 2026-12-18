/**
 * @file tacticalOperations.js
 * @description 大纵深战术行动模块：
 *              1. 敌后空降破袭（AIRBORNE_DROP）：空降旅越过防线突袭敌后空虚重镇/补给枢纽，瘫痪后勤或制造敌后突出部；
 *              2. 焦土撤退（SCORCHED_EARTH）：主动爆破己方濒危要地的部分工业与补给库，留给敌军持续 90s 的焦土滞缓带（推进速度 -30%）。
 */

import {
    COMBAT_EVENT_TYPES,
    ENTITY_STATES,
    MISSION_STATUSES,
    OCCUPATION_STATUSES,
    createOccupationState,
    indexWorldEntities,
} from './totalWarSandboxSchema.js';
import { isAirFormation, isNavalFormation } from './formations/formationCatalog.js';
import { syncTerritoryArmyFromLiveFormations } from './formations/formationApRules.js';
import { appendCombatEvent } from './missions/missionState.js';
import { moveAssignedEntitiesToTarget, releaseMissionEntities } from './missions/missionMovement.js';
import { queueWorldEvent } from '../engine/realtime/realtimeWorldEvents.js';
import { BROADCAST_CATEGORIES, recordBroadcastBubble } from './broadcastBubbles.js';
import {
    CHRONICLE_CATEGORIES,
    incrementFactionChronicleStat,
    recordChronicleMilestone,
} from './matchChronicleAnalytics.js';
import { markPendingRenderEntityDelta } from '../engine/renderDeltaTracker.js';

export const SCORCHED_EARTH_DURATION_MS = 180_000;

export function applyScorchedEarth(state, factionId, { territoryId, nowMs = null } = {}) {
    const faction = state?.factions?.[factionId];
    const origTerritory = state?.territories?.[territoryId];
    if (!faction || !origTerritory) {
        return { ok: false, error: '目标领土或势力不存在。' };
    }
    if (origTerritory.owner !== factionId) {
        return { ok: false, error: '只能在己方控制的领土上执行焦土撤退。' };
    }
    const timeMs = Number.isFinite(Number(nowMs)) ? Number(nowMs) : (Number(state.simulationTimeMs) || 0);
    if (Number(origTerritory.scorchedUntilMs) > timeMs) {
        return { ok: false, error: `${origTerritory.name || territoryId} 已处于焦土状态，无需重复执行。` };
    }

    // 不可变安全替换：确保冻结的 territories 快照绝不被原地篡改
    const territory = {
        ...origTerritory,
        factories: Math.max(0, Math.floor((origTerritory.factories ?? 0) * 0.5)),
        civilian_factories: Math.max(0, Math.floor((origTerritory.civilian_factories ?? 0) * 0.5)),
        supply_depots: Math.max(0, (origTerritory.supply_depots ?? 0) - 1),
        field_supply: Math.min(origTerritory.field_supply ?? 50, 15),
        sabotaged_turns: Math.max(origTerritory.sabotaged_turns ?? 0, 4),
        satisfaction: Math.max(10, (origTerritory.satisfaction ?? 65) - 12),
        scorchedUntilMs: timeMs + SCORCHED_EARTH_DURATION_MS,
        scorchedByFactionId: factionId,
    };
    if (Object.isFrozen(state.territories)) {
        state.territories = { ...state.territories, [territoryId]: territory };
    } else {
        state.territories[territoryId] = territory;
    }

    incrementFactionChronicleStat(state, factionId, 'scorchedEarthCount', 1);
    const tName = territory.name || territoryId;
    const fName = faction.name || factionId;
    recordChronicleMilestone(state, {
        dedupeKey: `scorched:${territoryId}:${Math.round(timeMs / 10000)}`,
        category: CHRONICLE_CATEGORIES.COMBAT,
        severity: 'warning',
        title: `焦土撤退：${tName} 战略爆破`,
        summary: `${fName} 在 ${tName} 炸毁军工与补给枢纽，形成 ${Math.round(SCORCHED_EARTH_DURATION_MS / 1000)} 秒焦土迟滞带（敌军推进速度 -30%）。`,
        factionIds: [factionId],
        territoryId,
        timeMs,
    });
    queueWorldEvent(state, {
        category: 'combat',
        severity: 'warning',
        factionIds: [factionId],
        territoryIds: [territoryId],
        dedupeKey: `scorched_earth:${territoryId}:${timeMs}`,
        watchPriority: 76,
        title: `${tName} 启动焦土策略`,
        summary: `${fName} 爆破当地设施并焚毁后勤库存，敌军强攻该地将承受显著迟滞与断补压力。`,
        occurredAtMs: timeMs,
    });
    if (Array.isArray(state.log) && !Object.isFrozen(state.log)) {
        state.log.unshift({
            turn: Math.max(1, Math.floor(timeMs / 60000) + 1),
            factionId,
            message: `焦土撤退生效！${tName} 设施与库存已毁坏，敌军推进效率降低 30%。`,
        });
    }

    return { ok: true, territoryId, scorchedUntilMs: territory.scorchedUntilMs };
}

export function completeAirborneDropMission(state, mission, now) {
    const sandbox = state.totalWarSandbox;
    const targetId = mission.targetTerritoryId;
    const origTarget = state.territories?.[targetId];
    if (!origTarget) {
        releaseMissionEntities(sandbox, mission);
        return { ...mission, status: MISSION_STATUSES.FAILED, failureReason: '空降目标地块不存在' };
    }

    const paratroops = (mission.assignedEntityIds || [])
        .map((eid) => sandbox.entities?.byId?.[eid])
        .filter((e) => e && e.state !== ENTITY_STATES.DEAD);
    if (paratroops.length === 0) {
        releaseMissionEntities(sandbox, mission);
        return { ...mission, status: MISSION_STATUSES.FAILED, failureReason: '空降部队已全损' };
    }

    const target = Object.isFrozen(origTarget) ? { ...origTarget } : origTarget;
    if (Object.isFrozen(state.territories)) {
        state.territories = { ...state.territories, [targetId]: target };
    } else {
        state.territories[targetId] = target;
    }

    const previousOwnerId = target.owner ?? null;
    const defenders = (sandbox.entities?.byTerritoryId?.[targetId] || [])
        .map((eid) => sandbox.entities?.byId?.[eid])
        .filter((e) => (
            e
            && e.state !== ENTITY_STATES.DEAD
            && e.factionId !== mission.factionId
            && !isAirFormation(e)
            && !isNavalFormation(e)
            && (e.category === 'unit' || e.category === 'vehicle')
        ));

    // 无论有无守军，敌后空降均立刻破坏当地补给链并制造后勤混乱
    target.sabotaged_turns = Math.max(target.sabotaged_turns ?? 0, 3);
    target.field_supply = Math.max(10, Math.round((target.field_supply ?? 70) - 40));
    incrementFactionChronicleStat(state, mission.factionId, 'airborneDrops', 1);

    const factionName = state.factions?.[mission.factionId]?.name || mission.factionId;
    const tName = target.name || targetId;

    if (defenders.length === 0) {
        // 敌后空虚重镇：伞兵闪电奇袭夺控！
        target.owner = mission.factionId;
        target.field_supply = 85;
        target.satisfaction = Math.min(target.satisfaction ?? 55, 40);
        const sid = sandbox.settlements?.byTerritoryId?.[targetId];
        if (sid && sandbox.settlements?.byId?.[sid] && !Object.isFrozen(sandbox.settlements.byId[sid])) {
            sandbox.settlements.byId[sid].factionId = mission.factionId;
        }
        sandbox.occupation.byTerritoryId[targetId] = createOccupationState({
            territoryId: targetId,
            controllerFactionId: mission.factionId,
            status: OCCUPATION_STATUSES.CONTROLLED,
            contested: false,
            progressByFactionId: { [mission.factionId]: 1 },
            cohesion: 0.72,
            updatedAtMs: now,
        });
        moveAssignedEntitiesToTarget(sandbox, state.territories, mission);
        [...(mission.sourceTerritoryIds || []), targetId].filter(Boolean).forEach((tid) => {
            if (!Object.isFrozen(state.territories?.[tid])) {
                syncTerritoryArmyFromLiveFormations(state, tid);
            }
        });
        incrementFactionChronicleStat(state, mission.factionId, 'territoriesCaptured', 1);
        if (previousOwnerId && previousOwnerId !== mission.factionId) {
            incrementFactionChronicleStat(state, previousOwnerId, 'territoriesLost', 1);
        }
        const msg = `${factionName} 发起敌后空降破袭，闪电奇袭夺占空虚的 ${tName}！`;
        appendCombatEvent(sandbox, {
            type: COMBAT_EVENT_TYPES.AIRBORNE_DROP,
            missionId: mission.id,
            factionId: mission.factionId,
            sourceTerritoryId: mission.sourceTerritoryIds?.[0] ?? null,
            territoryId: targetId,
            at: Date.now(),
            occurredAtMs: now,
            message: msg,
        });
        recordChronicleMilestone(state, {
            dedupeKey: `airborne_cap:${mission.id}`,
            category: CHRONICLE_CATEGORIES.COMBAT,
            severity: 'important',
            title: `敌后奇袭：空降夺占 ${tName}`,
            summary: msg,
            factionIds: [mission.factionId, previousOwnerId].filter(Boolean),
            territoryId: targetId,
            timeMs: now,
        });
        recordBroadcastBubble(state, {
            factionId: mission.factionId,
            territoryId: targetId,
            category: BROADCAST_CATEGORIES.COMBAT,
            priority: 86,
            title: '敌后空降奇袭',
            text: msg,
            createdAtMs: now,
        });
        return mission;
    }

    // 目标有守军：伞兵强降承受 15% 落地战损，震撼敌方防线（韧性 -0.25）并在敌后建立 28% 突出部
    paratroops.forEach((entity) => {
        const nextHp = Math.max(Math.round((entity.maxHp ?? 100) * 0.12), Math.round((entity.hp ?? entity.maxHp ?? 100) * 0.85));
        sandbox.entities.byId[entity.id] = {
            ...entity,
            hp: nextHp,
        };
        markPendingRenderEntityDelta(sandbox.render, entity.id);
    });
    sandbox.entities = indexWorldEntities(Object.values(sandbox.entities.byId || {}));

    const prevOcc = sandbox.occupation?.byTerritoryId?.[targetId] || createOccupationState({
        territoryId: targetId,
        controllerFactionId: previousOwnerId,
        status: previousOwnerId ? OCCUPATION_STATUSES.CONTROLLED : OCCUPATION_STATUSES.NEUTRAL,
        progressByFactionId: previousOwnerId ? { [previousOwnerId]: 1 } : {},
    });
    sandbox.occupation.byTerritoryId[targetId] = createOccupationState({
        ...prevOcc,
        territoryId: targetId,
        controllerFactionId: previousOwnerId,
        status: OCCUPATION_STATUSES.CONTESTED,
        contested: true,
        progressByFactionId: {
            ...(prevOcc.progressByFactionId || {}),
            [mission.factionId]: Math.max(Number(prevOcc.progressByFactionId?.[mission.factionId]) || 0, 0.28),
        },
        cohesion: Number(Math.max(0.2, (Number(prevOcc.cohesion) || 1) - 0.25).toFixed(3)),
        frontSourceByFactionId: {
            ...(prevOcc.frontSourceByFactionId || {}),
            ...(mission.sourceTerritoryIds?.[0] ? { [mission.factionId]: mission.sourceTerritoryIds[0] } : {}),
        },
        updatedAtMs: now,
    });
    const msg = `${factionName} 伞兵空降突袭 ${tName}，瘫痪敌后补给并撕开敌后空降阵地！`;
    appendCombatEvent(sandbox, {
        type: COMBAT_EVENT_TYPES.AIRBORNE_DROP,
        missionId: mission.id,
        factionId: mission.factionId,
        sourceTerritoryId: mission.sourceTerritoryIds?.[0] ?? null,
        territoryId: targetId,
        at: Date.now(),
        occurredAtMs: now,
        message: msg,
    });
    recordChronicleMilestone(state, {
        dedupeKey: `airborne_raid:${mission.id}`,
        category: CHRONICLE_CATEGORIES.COMBAT,
        severity: 'warning',
        title: `敌后空降破袭：${tName}`,
        summary: msg,
        factionIds: [mission.factionId, previousOwnerId].filter(Boolean),
        territoryId: targetId,
        timeMs: now,
    });
    return mission;
}
