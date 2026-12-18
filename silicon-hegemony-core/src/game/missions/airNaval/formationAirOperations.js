import { MISSION_STATUSES } from '../../sandboxSchema/sandboxTypes.js';
import { completeAirSortieMission } from '../airNavalMission.js';
import { buildMissionBattleReport } from '../missionBattleReport.js';
import { releaseMissionEntities } from '../missionMovement.js';
import { appendMissionEvent } from '../missionState.js';
import { assembleFlight, FLIGHT_PHASES as PHASE } from './flightTimeline.js';

export function advancePhysicalAirSortie(state, mission, now) {
    const sandbox = state.totalWarSandbox;
    const ids = mission.assignedEntityIds;
    const metadata = mission.metadata;
    const elapsed = mission.progress * metadata.durationMs / 1000;
    let current = mission;
    const transfer = metadata.airMission === 'transfer';
    if (!metadata.airRecall && !transfer && !metadata.airRecovery) {
        const processed = new Set(metadata.airResolvedUnitIds);
        const due = ids.flatMap((id) => {
            if (processed.has(id)) return [];
            const plan = metadata.airFlightPlansById[id];
            const contact = plan ? plan.launchAfterSec + plan.onStationSec : metadata.durationMs / 1000;
            return elapsed + 1e-7 >= contact ? [{ id, contact }] : [];
        }).sort((a, b) => a.contact - b.contact);
        for (const { id } of due) {
            const sortie = completeAirSortieMission(state, { ...current, assignedEntityIds: [id] }, now, { continueFlight: true });
            processed.add(id);
            current = { ...sortie, assignedEntityIds: ids, metadata: { ...sortie.metadata, airResolvedUnitIds: [...processed] } };
        }
    }

    const anySurvivors = ids.some((id) => {
        const unit = sandbox.entities.byId[id];
        return unit?.factionId === mission.factionId && unit.missionId === mission.id && unit.hp > 0;
    });
    if (mission.progress < 1 && anySurvivors) return current;

    const status = !anySurvivors || metadata.airRecovery ? MISSION_STATUSES.FAILED
        : metadata.airRecall ? MISSION_STATUSES.CANCELLED
            : transfer || current.metadata.airActionSucceeded ? MISSION_STATUSES.COMPLETED : MISSION_STATUSES.FAILED;
    const completed = { ...current, status, progress: 1,
        failureReason: status === MISSION_STATUSES.COMPLETED ? null
            : status === MISSION_STATUSES.CANCELLED ? metadata.airRecallReason
                : metadata.airRecoveryReason ?? current.metadata.airActionFailure ?? '无可用飞机执行出击。' };
    if (!transfer && (current.metadata.battleReport || (!metadata.airRecovery && status !== MISSION_STATUSES.CANCELLED))) {
        completed.metadata = { ...current.metadata, battleReport: buildMissionBattleReport(completed, now) };
    }
    releaseMissionEntities(sandbox, completed);
    const completedMessage = status === MISSION_STATUSES.CANCELLED ? '已中止起飞或出击，飞机安全返场。'
        : transfer ? '舰载机转场完成，已滑入目的地机位。' : '空军出击已完成，飞机安全返场。';
    appendMissionEvent(sandbox, {
        type: `mission_${status}`, missionId: mission.id, factionId: mission.factionId,
        territoryIds: [mission.targetTerritoryId, ...mission.sourceTerritoryIds].filter(Boolean),
        message: status === MISSION_STATUSES.FAILED ? completed.failureReason : completedMessage, occurredAtMs: now,
    });
    return completed;
}

export function canCancelTransfer(mission) {
    if (mission?.metadata?.airRecovery) return false;
    if (mission?.metadata?.airMission !== 'transfer' || mission.progress <= 0 || mission.metadata.airRecall) return true;
    const elapsed = mission.progress * mission.metadata.durationMs / 1000;
    return Object.values(mission.metadata.airFlightPlansById ?? {}).every((plan) => {
        const lineUp = plan.itinerary.find((stage) => stage.phase === PHASE.LINE_UP);
        return elapsed <= plan.launchAfterSec + (plan.groundReturn && lineUp ? lineUp.startSec : 0);
    });
}

export function recallPhysicalAirSortie(mission, reason) {
    const metadata = mission.metadata;
    if (!metadata?.airFlightPlansById || mission.progress <= 0) return null;
    if (metadata.airRecall) return mission;
    const elapsedMs = mission.progress * metadata.durationMs;
    const plans = Object.entries(metadata.airFlightPlansById);
    const moving = plans.flatMap(([id, plan]) => {
        const elapsed = elapsedMs / 1000 - plan.launchAfterSec;
        if (elapsed <= 0 || elapsed >= plan.totalSec) return [];
        const lineUp = plan.itinerary.findIndex((stage) => stage.phase === PHASE.LINE_UP);
        if (plan.groundReturn && lineUp >= 0 && elapsed <= plan.itinerary[lineUp].startSec) {
            const itinerary = [...plan.itinerary.slice(0, lineUp), plan.groundReturn];
            return [[id, assembleFlight(itinerary, { ...plan, groundRecall: true })]];
        }
        return [[id, plan]];
    });
    if (!moving.length) return null;
    const durationMs = Math.ceil(Math.max(...moving.map(([, plan]) => (plan.launchAfterSec + plan.totalSec) * 1000)));
    const airGroundedUnitIds = plans.filter(([, plan]) => elapsedMs <= plan.launchAfterSec * 1000).map(([id]) => id);
    return { ...mission, status: MISSION_STATUSES.RUNNING, progress: elapsedMs / durationMs, metadata: {
        ...metadata, durationMs, airRecall: true, airRecallReason: reason, airGroundedUnitIds,
        airFlightPlansById: { ...metadata.airFlightPlansById, ...Object.fromEntries(moving) },
    } };
}
