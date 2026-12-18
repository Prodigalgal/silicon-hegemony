import {
    MISSION_STATUSES,
    MISSION_TYPES,
    indexMissions,
    isTotalWarSandboxStateReady,
    normalizeTotalWarSandboxState,
} from '../totalWarSandboxSchema.js';
import { COMBAT_EVENT_LIMIT } from './assaultMission.js';

export const DEFAULT_MISSION_DURATION_MS = 12000;

export const MISSION_EVENT_LIMIT = 80;

export const TERMINAL_MISSION_STATUSES = new Set([
    MISSION_STATUSES.COMPLETED,
    MISSION_STATUSES.FAILED,
    MISSION_STATUSES.CANCELLED,
]);

export const ADVANCING_MISSION_STATUSES = new Set([
    MISSION_STATUSES.QUEUED,
    MISSION_STATUSES.PREPARING,
    MISSION_STATUSES.RUNNING,
]);

export function shouldReindexEntitiesAfterMissionAdvance(missions = [], effectiveDelta = 0) {
    return missions.some((mission) => {
        if (!mission?.id || !ADVANCING_MISSION_STATUSES.has(mission.status)) {
            return false;
        }
        if (mission.type === MISSION_TYPES.ASSAULT_TERRITORY || mission.type === MISSION_TYPES.AMPHIBIOUS_ASSAULT) {
            return true;
        }
        if (mission.type === MISSION_TYPES.STRATEGIC_STRIKE || mission.type === MISSION_TYPES.AIR_SORTIE || mission.type === MISSION_TYPES.NAVAL_OPERATION) {
            const durationMs = Math.max(1, mission.metadata?.durationMs ?? DEFAULT_MISSION_DURATION_MS);
            return mission.status === MISSION_STATUSES.RUNNING
                && Math.min(1, mission.progress + (effectiveDelta / durationMs)) >= 1;
        }
        if (mission.status === MISSION_STATUSES.PREPARING) {
            return false;
        }

        const durationMs = Math.max(1, mission.metadata?.durationMs ?? DEFAULT_MISSION_DURATION_MS);
        return Math.min(1, mission.progress + (effectiveDelta / durationMs)) >= 1;
    });
}

export function ensureTotalWarSandbox(state) {
    state.totalWarSandbox = isTotalWarSandboxStateReady(state.totalWarSandbox)
        ? state.totalWarSandbox
        : normalizeTotalWarSandboxState(state.totalWarSandbox);
    state.realtime = state.realtime || {};
    state.realtime.nextMissionId = state.realtime.nextMissionId ?? 1;
}

export function upsertMission(sandbox, mission) {
    sandbox.missions.byId[mission.id] = mission;
    sandbox.missions = indexMissions(Object.values(sandbox.missions.byId || {}));
}

export function appendMissionEvent(sandbox, event) {
    sandbox.missionEvents.recent = [
        {
            id: event.id || `${event.type}:${event.missionId}:${event.occurredAtMs ?? 0}`,
            ...event,
        },
        ...(sandbox.missionEvents.recent || []),
    ].slice(0, MISSION_EVENT_LIMIT);
}

export function appendCombatEvent(sandbox, event) {
    const combatEvent = {
        id: event.id || `${event.type}:${event.missionId}:${event.targetEntityId ?? event.territoryId ?? 'world'}:${event.occurredAtMs ?? 0}`,
        ...event,
    };
    sandbox.combatEvents.recent = [
        combatEvent,
        ...(sandbox.combatEvents.recent || []),
    ].slice(0, COMBAT_EVENT_LIMIT);
    return combatEvent;
}
