import { ACTIVE_MISSION_STATUSES, ALIVE_FACTION_SCAN_THRESHOLD, TERMINAL_STATUSES } from './realtimeConstants.js';
import { ACTION_POINT_COSTS } from '../../game/constants.js';
import { hasTerritoryControlShare } from '../../game/diplomacySystem.js';

export function getAliveFactionIds(state) {
  const factions = Object.values(state.factions ?? {});
  const territoryCount = Object.keys(state.territories ?? {}).length;
  const hasTerritoryCounts = factions.every((faction) => Number.isFinite(faction?.controlledTerritoryCount));
  if (territoryCount > ALIVE_FACTION_SCAN_THRESHOLD && hasTerritoryCounts) {
    return factions
      .filter((faction) => !faction.isDefeated && (faction.controlledTerritoryCount ?? 0) > 0)
      .map((faction) => faction.id);
  }

  return Object.keys(state.factions ?? {}).filter((factionId) =>
    Object.values(state.territories ?? {}).some((territory) => hasTerritoryControlShare(territory, factionId)),
  );
}

export function formatSimDay(simulationTimeMs) {
  return Math.floor((simulationTimeMs ?? 0) / 60000) + 1;
}

export function getOperationIdsByStatus(state, factionId, status) {
  return Object.values(state.operations ?? {})
    .filter((operation) => operation.factionId === factionId && operation.status === status)
    .map((operation) => operation.id);
}

function getRunningOperationCount(state, factionId) {
  return getOperationIdsByStatus(state, factionId, 'running').length;
}

export function getQueuedOperationCount(state, factionId) {
  return getOperationIdsByStatus(state, factionId, 'queued').length;
}

function getActiveOperationCount(state, factionId) {
  return getRunningOperationCount(state, factionId) + getQueuedOperationCount(state, factionId);
}

export function getFactionTerritories(state, factionId) {
  return Object.values(state.territories ?? {}).filter((territory) => hasTerritoryControlShare(territory, factionId));
}

export function getActionPrimaryTerritoryId(action = {}) {
  return action.to_territory_id
    || action.target_territory_id
    || action.territory_id
    || action.from_territory_id
    || null;
}

export function resolveCombatWorldEventTitle(eventType) {
  if (eventType === 'occupation_changed') {
    return '占领状态变化';
  }
  if (eventType === 'retreat') {
    return '战斗撤退';
  }
  if (eventType === 'missile_launched') {
    return '导弹发射';
  }
  if (eventType === 'missile_intercepted') {
    return '导弹被拦截';
  }
  if (eventType === 'strategic_impact') {
    return '战略打击命中';
  }
  return '实体交战';
}

export function getTerminalTimestamp(record = {}) {
  return record.completedAtMs ?? record.endsAtMs ?? record.startedAtMs ?? record.createdAtMs ?? 0;
}

export function isTerminalRecord(record = {}) {
  return TERMINAL_STATUSES.has(record.status);
}

export function getAiThinkingCapacity(state) {
  const configured = state.realtime?.maxConcurrentAiThinking;
  if (configured === null || configured === undefined || configured === Number.POSITIVE_INFINITY) {
    return Number.POSITIVE_INFINITY;
  }
  if (Number.isFinite(configured) && configured > 0) {
    return Math.floor(configured);
  }

  return Number.POSITIVE_INFINITY;
}

export function buildActionSummary(action = {}) {
  return {
    type: action.type ?? null,
    territory_id: action.territory_id ?? null,
    from_territory_id: action.from_territory_id ?? null,
    to_territory_id: action.to_territory_id ?? null,
    target_territory_id: action.target_territory_id ?? null,
  };
}

export function getPlayerMissionActionPointCost(action = {}) {
  return ACTION_POINT_COSTS[action.type] ?? 1;
}

function countActiveMissions(state, factionId) {
  return Object.values(state.totalWarSandbox?.missions?.byId ?? {})
    .filter((mission) => mission?.factionId === factionId && ACTIVE_MISSION_STATUSES.has(mission.status))
    .length;
}

export function getActiveCommandCount(state, factionId) {
  return getActiveOperationCount(state, factionId) + countActiveMissions(state, factionId);
}
