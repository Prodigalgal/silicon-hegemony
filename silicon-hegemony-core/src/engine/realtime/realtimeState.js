import { getTerritoryCatalog, setTerritoryCatalog } from '../../game/territoryCatalog.js';
import { buildCampaignCatalogAdapter } from '../../game/campaignMap/campaignMapGenerator.js';
import {
    ENTITY_STATES,
    MISSION_STATUSES,
    indexMissions,
    indexWorldEntities,
    isTotalWarSandboxStateReady,
    normalizeTotalWarSandboxState,
} from '../../game/totalWarSandboxSchema.js';
import { formatSimDay, getAliveFactionIds, getOperationIdsByStatus } from './realtimeSelectors.js';
import { BASE_ACTION_POINTS, REALTIME_RESOURCE_TUNING } from '../../game/constants.js';
import { ensureFactionTechnologyState } from '../../game/technologySystem.js';
import { calculateAllFactionTotals } from '../../game/utils.js';
import { countLivingPeople } from '../../game/sandboxRations.js';
import { queueWorldEvent } from './realtimeWorldEvents.js';
import {
    CHRONICLE_CATEGORIES,
    ensureMatchChronicle,
    recordChronicleMilestone,
} from '../../game/matchChronicleAnalytics.js';

import { enableStrategicCommand } from '../../game/battlefield/autonomy/strategicCommandPolicy.js';
import { retirePixelGroundFormations } from '../../game/formations/retirePixelGroundFormations.js';

export function ensureRealtimeState(state) {
  enableStrategicCommand(state);
  if (state?.campaignMap && getTerritoryCatalog()?.seed !== state.campaignMap.seed) {
    setTerritoryCatalog(buildCampaignCatalogAdapter(state.campaignMap));
  }
  const nextGameStatus = state.gameStatus === 'finished' ? 'finished' : 'realtime_running';
  if (state.gameStatus !== nextGameStatus) state.gameStatus = nextGameStatus;
  if (state.simulationTimeMs === undefined) state.simulationTimeMs = 0;
  if (state.simulationSpeed === undefined) state.simulationSpeed = 1;
  if (state.isPaused === undefined) state.isPaused = false;
  if (!state.worldEvents) state.worldEvents = [];
  if (!state.operations) state.operations = {};
  if (!state.jobs) state.jobs = {};
  if (!state.aiStates) state.aiStates = {};
  if (!state.aiMemories) state.aiMemories = {};
  if (!state.aiDecisionRecords) state.aiDecisionRecords = {};
  if (!state.hotspots) state.hotspots = [];
  if (!state.deferredCandidates) state.deferredCandidates = {};
  if (!state.rejectedProposals) state.rejectedProposals = {};
  if (state.playerOperationFeedback === undefined) state.playerOperationFeedback = null;
  if (!Array.isArray(state.broadcastBubbles) && !Object.isFrozen(state)) state.broadcastBubbles = [];
  ensureMatchChronicle(state);
  if (!isTotalWarSandboxStateReady(state.totalWarSandbox)) {
    state.totalWarSandbox = normalizeTotalWarSandboxState(state.totalWarSandbox);
  }
  retirePixelGroundFormations(state);
  state.realtime = {
    lastActionPointTickMs: 0,
    lastEconomyTickMs: 0,
    lastResearchTickMs: 0,
    lastSupplyTickMs: 0,
    lastFormationApTickMs: 0,
    nextOperationId: 1,
    nextJobId: 1,
    nextEventId: 1,
    nextDecisionRecordId: 1,
    nextMissionId: 1,
    nextCivilianJobId: 1,
    operationArchives: [],
    jobArchives: [],
    maxConcurrentAiThinking: null,
    ...(state.realtime ?? {}),
  };
  if (state.turn?.phase !== 'realtime' || state.turn?.factionId !== null || state.turn?.number === undefined) {
    state.turn = {
      number: formatSimDay(state.simulationTimeMs),
      season: 0,
      ...(state.turn ?? {}),
      factionId: null,
      phase: 'realtime',
    };
  }

  Object.values(state.factions ?? {}).forEach((faction, index) => {
    if (!Object.isFrozen(faction)) {
      if (faction.actionPoints === undefined) faction.actionPoints = BASE_ACTION_POINTS;
      if (faction.actionPointCap === undefined) faction.actionPointCap = REALTIME_RESOURCE_TUNING.actionPointCap;
      if (faction.operationSlots === undefined) faction.operationSlots = REALTIME_RESOURCE_TUNING.initialOperationSlots;
      if (faction.commandQueueCap === undefined) faction.commandQueueCap = REALTIME_RESOURCE_TUNING.commandQueueCap;
      if (faction.reservedMoney === undefined) faction.reservedMoney = 0;
      if (faction.reservedComputingPower === undefined) faction.reservedComputingPower = 0;
      if (faction.warExhaustion === undefined) faction.warExhaustion = 0;
      if (faction.stability === undefined) faction.stability = 82;
      if (faction.unrest === undefined) faction.unrest = 0;
      if (faction.doctrineLevel === undefined) faction.doctrineLevel = faction.doctrine ? (faction.techLevel ?? 0) : 0;
      ensureFactionTechnologyState(faction);
    }

    if (!state.aiStates[faction.id] && !Object.isFrozen(state.aiStates)) {
      state.aiStates[faction.id] = {
        factionId: faction.id,
        status: 'idle',
        queuePosition: null,
        cooldownUntilMs: 1500 + index * 1200,
        activeOperationIds: [],
        queuedOperationIds: [],
        lastThinkAtMs: null,
        startedThinkingAtMs: null,
        lastDecisionSummary: '',
        lastError: null,
        activeRequest: null,
        lastDecisionSource: null,
        lastModel: null,
        lastProviderLabel: null,
        lastReasoningEffort: null,
        lastLatencyMs: null,
        lastThinkingTrace: '',
        lastFallbackKind: null,
      };
    }

    if (!state.aiMemories[faction.id] && !Object.isFrozen(state.aiMemories)) {
      state.aiMemories[faction.id] = {
        longTermGoal: faction.longTermGoal || '',
        shortTermObjective: faction.shortTermObjective || '',
        notes: [],
        updatedAtMs: state.simulationTimeMs ?? 0,
      };
    }
    if (!state.deferredCandidates[faction.id] && !Object.isFrozen(state.deferredCandidates)) {
      state.deferredCandidates[faction.id] = [];
    }
    if (!state.rejectedProposals[faction.id] && !Object.isFrozen(state.rejectedProposals)) {
      state.rejectedProposals[faction.id] = [];
    }
  });
  if (!Object.isFrozen(state.aiStates)) {
    refreshAllAiOperationLists(state);
  }
}

export function refreshAllAiOperationLists(state) {
  const aiStates = state.aiStates;
  if (!aiStates) return;
  const activeByFid = {};
  const queuedByFid = {};
  for (const fid in aiStates) {
    if (!Object.hasOwn(aiStates, fid)) continue;
    activeByFid[fid] = [];
    queuedByFid[fid] = [];
  }
  const ops = state.operations;
  if (ops) {
    for (const opId in ops) {
      if (!Object.hasOwn(ops, opId)) continue;
      const op = ops[opId];
      if (!op || !op.factionId) continue;
      if (op.status === 'running') {
        if (activeByFid[op.factionId]) activeByFid[op.factionId].push(op.id);
      } else if (op.status === 'queued') {
        if (queuedByFid[op.factionId]) queuedByFid[op.factionId].push(op.id);
      }
    }
  }
  for (const fid in aiStates) {
    if (!Object.hasOwn(aiStates, fid)) continue;
    const aiState = aiStates[fid];
    if (!aiState || Object.isFrozen(aiState)) continue;
    aiState.activeOperationIds = activeByFid[fid];
    aiState.queuedOperationIds = queuedByFid[fid];
  }
}

export function updateFactionTotals(state) {
  const factionIds = Object.keys(state.factions || {});
  const allTotals = calculateAllFactionTotals(factionIds, state.territories, state.totalWarSandbox);
  for (let i = 0; i < factionIds.length; i += 1) {
    const factionId = factionIds[i];
    const faction = state.factions[factionId];
    if (!faction || Object.isFrozen(faction)) continue;
    Object.assign(faction, allTotals[factionId]);
    const fieldArmy = state.pixelSandboxEnabled ? state.battlefieldSummary?.factionTotals?.[factionId] : null;
    if (state.pixelSandboxEnabled) faction.totalPopulation = countLivingPeople(fieldArmy);
    if (fieldArmy) faction.totalArmy = { regulars: fieldArmy.regulars, militia: fieldArmy.militia };
  }
  refreshAllAiOperationLists(state);
}

export function refreshAiOperationLists(state, factionId) {
  const aiState = state.aiStates?.[factionId];
  if (!aiState) return;
  aiState.activeOperationIds = getOperationIdsByStatus(state, factionId, 'running');
  aiState.queuedOperationIds = getOperationIdsByStatus(state, factionId, 'queued');
}

export function checkForEliminatedFactions(state) {
  const ownerByTileId = state?.tacticalTiles?.ownerByTileId || null;
  // 单遍扫描领土、微地块与主城建立存活集（O(T + S) 替代 O(F * (T + S))）
  const hasTerritorySet = new Set();
  const territories = state.territories;
  if (territories) {
    for (const tid in territories) {
      if (!Object.hasOwn(territories, tid)) continue;
      const owner = territories[tid]?.owner;
      if (owner) hasTerritorySet.add(owner);
    }
  }
  const hasTileSet = ownerByTileId ? new Set() : null;
  if (ownerByTileId) {
    for (const tid in ownerByTileId) {
      if (!Object.hasOwn(ownerByTileId, tid)) continue;
      const owner = ownerByTileId[tid];
      if (owner) hasTileSet.add(owner);
    }
  }
  const hasCitySiteSet = (state?.pixelSandboxEnabled && state?.worldSites?.byId) ? new Set() : null;
  if (hasCitySiteSet) {
    const sitesById = state.worldSites.byId;
    for (const sid in sitesById) {
      if (!Object.hasOwn(sitesById, sid)) continue;
      const s = sitesById[sid];
      if (s && s.ownerFactionId && s.kind === 'city') {
        hasCitySiteSet.add(s.ownerFactionId);
      }
    }
  }

  Object.keys(state.factions).forEach((factionId) => {
    const hasOwnedTerritory = hasTerritorySet.has(factionId);
    const hasOwnedTile = hasTileSet ? hasTileSet.has(factionId) : false;
    const hasOwnedCitySite = hasCitySiteSet
      && (!ownerByTileId || state.factions?.[factionId]?.isRebelFaction)
      ? hasCitySiteSet.has(factionId)
      : false;
    if (!hasOwnedTerritory && !hasOwnedTile && !hasOwnedCitySite) {
      const faction = state.factions[factionId];
      const wasDefeated = Boolean(faction.isDefeated);
      faction.isDefeated = true;
      const aiState = state.aiStates[factionId];
      if (aiState) aiState.status = 'defeated';

      // 战败势力彻底清理：清除一切残余前线兵牌、未完成作战任务、交火进度与在途列车，绝不残留幽灵兵牌！
      const sandbox = state.totalWarSandbox;
      if (sandbox?.entities?.byId) {
        let entitiesTouched = false;
        const nextById = { ...sandbox.entities.byId };
        for (const eid in nextById) {
          if (!Object.hasOwn(nextById, eid)) continue;
          const e = nextById[eid];
          if (!e || e.factionId !== factionId || e.state === ENTITY_STATES.DEAD) continue;
          nextById[eid] = { ...e, hp: 0, state: ENTITY_STATES.DEAD, missionId: null };
          entitiesTouched = true;
        }
        if (entitiesTouched) {
          sandbox.entities = indexWorldEntities(Object.values(nextById));
        }
      }
      if (sandbox?.missions?.byId) {
        let missionsTouched = false;
        const nextMissions = { ...sandbox.missions.byId };
        for (const mid in nextMissions) {
          if (!Object.hasOwn(nextMissions, mid)) continue;
          const m = nextMissions[mid];
          if (!m || m.factionId !== factionId) continue;
          if (m.status === MISSION_STATUSES.COMPLETED || m.status === MISSION_STATUSES.FAILED || m.status === MISSION_STATUSES.CANCELLED) continue;
          nextMissions[mid] = { ...m, status: MISSION_STATUSES.CANCELLED, failureReason: '所属势力已覆灭。' };
          missionsTouched = true;
        }
        if (missionsTouched) {
          sandbox.missions = indexMissions(Object.values(nextMissions));
        }
      }
      if (sandbox?.occupation?.byTerritoryId) {
        const occMap = sandbox.occupation.byTerritoryId;
        for (const tid in occMap) {
          if (!Object.hasOwn(occMap, tid)) continue;
          const occ = occMap[tid];
          if (occ?.progressByFactionId && Object.hasOwn(occ.progressByFactionId, factionId)) {
            const nextProg = { ...occ.progressByFactionId };
            delete nextProg[factionId];
            const remaining = Object.keys(nextProg).filter((fid) => fid !== occ.controllerFactionId && Number(nextProg[fid]) > 0.02);
            occMap[tid] = {
              ...occ,
              progressByFactionId: nextProg,
              contested: remaining.length > 0,
            };
          }
        }
      }
      if (state.tacticalTiles) {
        let ttChanged = false;
        const nextCombat = { ...(state.tacticalTiles.combatByTileId || {}) };
        for (const tid in nextCombat) {
          if (!Object.hasOwn(nextCombat, tid)) continue;
          if (nextCombat[tid]?.attackerFactionId === factionId) {
            delete nextCombat[tid];
            ttChanged = true;
          }
        }
        const prevTrains = Array.isArray(state.tacticalTiles.railTrains) ? state.tacticalTiles.railTrains : [];
        const nextTrains = prevTrains.filter((tr) => tr?.factionId !== factionId);
        if (nextTrains.length !== prevTrains.length) ttChanged = true;
        if (ttChanged) {
          state.tacticalTiles = {
            ...state.tacticalTiles,
            combatByTileId: nextCombat,
            railTrains: nextTrains,
            revision: (Number(state.tacticalTiles.revision) || 0) + 1,
            combatRevision: (Number(state.tacticalTiles.combatRevision) || 0) + 1,
          };
        }
      }

      if (!wasDefeated) {
        recordChronicleMilestone(state, {
          dedupeKey: `eliminated:${factionId}`,
          category: CHRONICLE_CATEGORIES.ELIMINATION,
          severity: 'important',
          title: `${faction.name ?? factionId} 全境覆灭`,
          summary: `${faction.name ?? factionId} 失去最后一块实控领土，正式退出霸权角逐。`,
          factionIds: [factionId],
        });
      }
    }
  });
}

export function checkWinCondition(state) {
  const aliveFactionIds = getAliveFactionIds(state);
  if (aliveFactionIds.length <= 1 && state.gameStatus !== 'finished') {
    state.gameStatus = 'finished';
    state.winner = aliveFactionIds.length === 1 ? state.factions[aliveFactionIds[0]] : null;
    recordChronicleMilestone(state, {
      dedupeKey: `victory:${state.winner?.id || 'draw'}`,
      category: CHRONICLE_CATEGORIES.VICTORY,
      severity: 'critical',
      title: state.winner ? `${state.winner.name} 确立硅基霸权终局胜利` : '所有势力均已失去控制区',
      summary: state.winner
        ? `${state.winner.name} 完成全局战略统合，战局编年史封卷。`
        : '全局陷入无人控场状态，模拟终止。',
      factionIds: aliveFactionIds,
    });
    queueWorldEvent(state, {
      category: 'system',
      severity: 'critical',
      factionIds: aliveFactionIds,
      title: state.winner ? `${state.winner.name} 取得最终胜利` : '所有势力均已失去控制区',
      summary: '实时制模拟结束。',
    });
  }
}
