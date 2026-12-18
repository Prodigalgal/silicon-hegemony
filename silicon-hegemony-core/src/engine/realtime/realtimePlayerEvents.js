import { buildCameraHint, queueWorldEvent } from './realtimeWorldEvents.js';
import { getActionTerritoryIds } from './realtimeOperations.js';

export function queuePlayerAdmissionEvents(state, factionId, result, decisionRecordId) {
  const factionName = state.factions[factionId]?.name ?? factionId;
  if (result.accepted.length > 0) {
    queueWorldEvent(state, {
      category: 'player',
      severity: 'notice',
      factionIds: [factionId],
      decisionRecordId,
      operationId: result.accepted[0]?.operationId,
      territoryIds: result.accepted.flatMap((item) => getActionTerritoryIds(item.proposal.action)),
      watchPriority: Math.min(88, 54 + result.accepted.length * 8),
      cameraHint: buildCameraHint(
        state,
        result.accepted.flatMap((item) => getActionTerritoryIds(item.proposal.action)),
      ),
      dedupeKey: `player_admitted:${factionId}:${decisionRecordId}`,
      title: `${factionName} 提交 ${result.accepted.length} 个玩家指令`,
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
      watchPriority: result.rejected.length > 0 ? 66 : 52,
      cameraHint: buildCameraHint(
        state,
        [...result.deferred, ...result.rejected].flatMap((item) =>
          getActionTerritoryIds(item.proposal?.action ?? {}),
        ),
      ),
      dedupeKey: `player_admission_feedback:${factionId}:${decisionRecordId}`,
      title: `${factionName} 有玩家指令未进入执行队列`,
      summary: `accepted: ${result.accepted.length}, deferred: ${result.deferred.length}, rejected: ${result.rejected.length}`,
    });
  }
}

export function queuePlayerDirectActionEvents(state, factionId, directResult, decisionRecordId) {
  const factionName = state.factions[factionId]?.name ?? factionId;
  if (directResult.accepted.length > 0) {
    const goalIds = directResult.acceptedDirectOps.map(op => op.goalId).filter(Boolean);
    const territoryIds = directResult.accepted
      .map((item) => item.entity?.territoryId ?? item.productionFocus?.territoryId ?? item.formationOp?.territoryId)
      .filter(Boolean);
    const deployCount = directResult.accepted.filter((item) => item.entity?.id).length;
    const focusCount = directResult.accepted.filter((item) => item.productionFocus).length;
    const formationOpCount = directResult.accepted.filter((item) => item.formationOp).length;
    queueWorldEvent(state, {
      category: 'player',
      severity: 'notice',
      factionIds: [factionId],
      decisionRecordId,
      territoryIds,
      watchPriority: Math.min(90, 62 + directResult.accepted.length * 6),
      cameraHint: buildCameraHint(state, territoryIds),
      dedupeKey: `player_direct_action:${factionId}:${decisionRecordId}:${directResult.acceptedEntityIds.join(',')}:${directResult.acceptedProductionFocuses.map((item) => item.settlementId).join(',')}:${formationOpCount}`,
      title: goalIds.length === directResult.accepted.length
        ? `${factionName} 更新 ${goalIds.length} 个战略目标`
        : focusCount > 0 && deployCount === 0 && formationOpCount === 0
        ? `${factionName} 调整 ${focusCount} 个城市生产线`
        : deployCount > 0 && focusCount === 0 && formationOpCount === 0
          ? `${factionName} 投放 ${deployCount} 个实体`
        : formationOpCount > 0 && deployCount === 0 && focusCount === 0
          ? `${factionName} 调整兵团编制或战术姿态 (${formationOpCount})`
        : `${factionName} 执行 ${directResult.accepted.length} 个直接动作`,
      summary: directResult.reasoningSummary,
      details: {
        ...(goalIds.length ? { goalIds } : {}),
        entityIds: directResult.acceptedEntityIds,
        productionFocuses: directResult.acceptedProductionFocuses,
      },
    });
  }

  if (directResult.rejected.length > 0) {
    const territoryIds = directResult.rejected
      .map((item) => item.directAction.territoryId)
      .filter(Boolean);
    queueWorldEvent(state, {
      category: 'player',
      severity: 'warning',
      factionIds: [factionId],
      decisionRecordId,
      territoryIds,
      watchPriority: 68,
      cameraHint: buildCameraHint(state, territoryIds),
      dedupeKey: `player_direct_deploy_rejected:${factionId}:${decisionRecordId}`,
      title: `${factionName} 有指令被拒绝`,
      summary: directResult.rejectedReasons.join('; '),
    });
  }
}

export function queuePlayerMissionEvents(state, factionId, missionResult, decisionRecordId) {
  const factionName = state.factions[factionId]?.name ?? factionId;
  if (missionResult.accepted.length > 0) {
    const territoryIds = missionResult.accepted.flatMap((item) => [
      item.mission.targetTerritoryId,
      ...item.mission.sourceTerritoryIds,
    ].filter(Boolean));
    queueWorldEvent(state, {
      category: 'player',
      severity: 'notice',
      factionIds: [factionId],
      decisionRecordId,
      territoryIds,
      watchPriority: Math.min(92, 60 + missionResult.accepted.length * 8),
      cameraHint: buildCameraHint(state, territoryIds),
      dedupeKey: `player_mission_admitted:${factionId}:${decisionRecordId}:${missionResult.acceptedMissionIds.join(',')}`,
      title: `${factionName} 创建 ${missionResult.accepted.length} 个 Mission`,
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
      ...(item.intent.sourceTerritories || []),
    ].filter(Boolean));
    queueWorldEvent(state, {
      category: 'mission',
      severity: 'warning',
      factionIds: [factionId],
      decisionRecordId,
      territoryIds,
      watchPriority: 68,
      cameraHint: buildCameraHint(state, territoryIds),
      dedupeKey: `player_mission_rejected:${factionId}:${decisionRecordId}:${state.simulationTimeMs ?? 0}`,
      title: `${factionName} 有玩家 Mission 指令被拒绝`,
      summary: missionResult.rejectedReasons.join('; '),
    });
  }
}
