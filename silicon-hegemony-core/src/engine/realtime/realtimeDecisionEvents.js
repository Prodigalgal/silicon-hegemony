import { buildCameraHint, queueWorldEvent } from './realtimeWorldEvents.js';
import { getActionTerritoryIds } from './realtimeOperations.js';

export function queueAdmissionEvents(state, factionId, result, decisionRecordId) {
  const factionName = state.factions[factionId]?.name ?? factionId;
  if (result.accepted.length > 0) {
    queueWorldEvent(state, {
      category: 'ai',
      severity: 'info',
      factionIds: [factionId],
      decisionRecordId,
      operationId: result.accepted[0]?.operationId,
      territoryIds: result.accepted.flatMap((item) => getActionTerritoryIds(item.proposal.action)),
      watchPriority: Math.min(88, 46 + result.accepted.length * 8),
      cameraHint: buildCameraHint(
        state,
        result.accepted.flatMap((item) => getActionTerritoryIds(item.proposal.action)),
      ),
      dedupeKey: `ai_admitted:${factionId}:${decisionRecordId}`,
      title: `${factionName} 提交 ${result.accepted.length} 个 operation`,
      summary: result.batch.reasoningSummary,
    });
  }
  if (result.deferred.length > 0 || result.rejected.length > 0) {
    queueWorldEvent(state, {
      category: 'admission',
      severity: result.rejected.length > 0 ? 'warning' : 'info',
      factionIds: [factionId],
      decisionRecordId,
      territoryIds: [...result.deferred, ...result.rejected].flatMap((item) =>
        getActionTerritoryIds(item.proposal?.action ?? {}),
      ),
      watchPriority: result.rejected.length > 0 ? 62 : 48,
      cameraHint: buildCameraHint(
        state,
        [...result.deferred, ...result.rejected].flatMap((item) =>
          getActionTerritoryIds(item.proposal?.action ?? {}),
        ),
      ),
      dedupeKey: `ai_admission_feedback:${factionId}:${decisionRecordId}`,
      title: `${factionName} 有 proposal 未进入执行队列`,
      summary: `deferred: ${result.deferred.length}, rejected: ${result.rejected.length}`,
    });
  }
}

export function queueAiMissionEvents(state, factionId, missionResult, decisionRecordId) {
  const factionName = state.factions[factionId]?.name ?? factionId;
  const objectives = missionResult.accepted.filter(item => item.directResult?.goalId);
  if (objectives.length) {
    queueWorldEvent(state, {
      category: 'ai', severity: 'notice', factionIds: [factionId], decisionRecordId,
      territoryIds: objectives.flatMap(({ directResult: { goal } }) => goal.regionIds ?? [goal.territoryId]).filter(Boolean),
      title: `${factionName} 登记 ${objectives.length} 个战略目标`,
      summary: missionResult.reasoningSummary, details: { goalIds: objectives.map(item => item.directResult.goalId) },
      dedupeKey: `ai_goals:${factionId}:${decisionRecordId}`,
    });
  }
  const admittedMissions = (missionResult.accepted || []).filter((item) => Boolean(item.mission));
  if (admittedMissions.length > 0) {
    const territoryIds = admittedMissions.flatMap((item) => [
      item.mission.targetTerritoryId,
      ...(item.mission.sourceTerritoryIds || []),
    ].filter(Boolean));
    queueWorldEvent(state, {
      category: 'mission',
      severity: 'notice',
      factionIds: [factionId],
      decisionRecordId,
      territoryIds,
      watchPriority: Math.min(90, 58 + admittedMissions.length * 8),
      cameraHint: buildCameraHint(state, territoryIds),
      dedupeKey: `ai_mission_admitted:${factionId}:${decisionRecordId}:${missionResult.acceptedMissionIds.join(',')}`,
      title: `${factionName} 创建 ${admittedMissions.length} 个 Mission`,
      summary: missionResult.reasoningSummary,
      details: {
        missionIds: missionResult.acceptedMissionIds,
      },
    });
  }

  if (missionResult.rejected.length > 0) {
    const territoryIds = missionResult.rejected.flatMap((item) => [
      item.intent.targetTerritory,
      item.intent.territoryId,
      ...(Array.isArray(item.intent.sourceTerritories) ? item.intent.sourceTerritories : []),
    ].filter(Boolean));
    queueWorldEvent(state, {
      category: 'mission',
      severity: 'warning',
      factionIds: [factionId],
      decisionRecordId,
      territoryIds,
      watchPriority: 68,
      cameraHint: buildCameraHint(state, territoryIds),
      dedupeKey: `ai_mission_rejected:${factionId}:${decisionRecordId}:${state.simulationTimeMs ?? 0}`,
      title: state.pixelSandboxEnabled ? `${factionName} 有 AI 指令被拒绝` : `${factionName} 有 AI Mission 指令被拒绝`,
      summary: missionResult.rejectedReasons.join('; '),
    });
  }
}
