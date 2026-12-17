import {
    HOTSPOT_LIMIT,
    LOG_ENTRY_LIMIT,
    SEVERITY_WEIGHT,
    WORLD_EVENT_DEDUPE_WINDOW_MS,
    WORLD_EVENT_LIMIT,
} from './realtimeConstants.js';
import { formatSimDay, getActionPrimaryTerritoryId } from './realtimeSelectors.js';
import { ACTION_TYPES } from '../../game/constants.js';

export function pushLimited(list, item, limit = WORLD_EVENT_LIMIT) {
  const next = Array.isArray(list) ? [item, ...list] : [item];
  return next.slice(0, limit);
}

export function getWorldEventRevisionSignature(state) {
  return (state.worldEvents ?? [])
    .slice(0, 5)
    .map((event) => `${event.id}:${event.lastOccurredAtMs ?? event.timeMs ?? 0}:${event.repeatCount ?? 1}`)
    .join('|');
}

function getSeverityWeight(severity) {
  return SEVERITY_WEIGHT[String(severity ?? '').toLowerCase()] ?? 1;
}

export function queueWorldEvent(state, event) {
  const now = state.simulationTimeMs ?? 0;
  const watchPriority = Number.isFinite(Number(event.watchPriority))
    ? Number(event.watchPriority)
    : getSeverityWeight(event.severity) * 10;
  if (event.dedupeKey) {
    const existing = (state.worldEvents ?? []).find((item) =>
      item.dedupeKey === event.dedupeKey
      && now - (item.lastOccurredAtMs ?? item.timeMs ?? 0) <= WORLD_EVENT_DEDUPE_WINDOW_MS,
    );
    if (existing) {
      existing.lastOccurredAtMs = now;
      existing.repeatCount = (existing.repeatCount ?? 1) + 1;
      existing.watchPriority = Math.max(existing.watchPriority ?? 0, watchPriority);
      if (watchPriority >= (existing.watchPriority ?? 0)) {
        existing.title = event.title ?? existing.title;
        existing.summary = event.summary ?? existing.summary;
        existing.severity = event.severity ?? existing.severity;
        existing.cameraHint = event.cameraHint ?? existing.cameraHint;
        existing.details = event.details ?? existing.details ?? null;
      }
      return existing;
    }
  }

  const id = `event_${String(state.realtime.nextEventId ?? 1).padStart(5, '0')}`;
  state.realtime.nextEventId = (state.realtime.nextEventId ?? 1) + 1;
  const worldEvent = {
    id,
    timeMs: now,
    occurredAtMs: now,
    lastOccurredAtMs: now,
    day: formatSimDay(state.simulationTimeMs),
    category: event.category ?? 'system',
    severity: event.severity ?? 'info',
    factionIds: event.factionIds ?? [],
    territoryIds: event.territoryIds ?? [],
    operationId: event.operationId ?? null,
    decisionRecordId: event.decisionRecordId ?? null,
    sourceSystem: event.sourceSystem ?? event.category ?? 'system',
    watchPriority,
    dedupeKey: event.dedupeKey ?? null,
    cameraHint: event.cameraHint ?? buildCameraHint(state, event.territoryIds ?? []),
    repeatCount: 1,
    title: event.title,
    summary: event.summary ?? '',
    details: event.details ?? null,
  };
  state.worldEvents = pushLimited(state.worldEvents, worldEvent);
  state.log = Array.isArray(state.log) ? state.log : [];
  state.log.unshift({
    turn: worldEvent.day,
    factionId: worldEvent.factionIds[0],
      message: `[${worldEvent.category}] ${worldEvent.title}${worldEvent.summary ? `：${worldEvent.summary}` : ''}`,
  });
  if (state.log.length > LOG_ENTRY_LIMIT) {
    state.log = state.log.slice(0, LOG_ENTRY_LIMIT);
  }
  return worldEvent;
}

export function buildCameraHint(state, territoryIds = []) {
  const territoryId = territoryIds.find((id) => state.territories?.[id]);
  if (!territoryId) return null;
  const territory = state.territories[territoryId];
  if (!Number.isFinite(territory.longitude) || !Number.isFinite(territory.latitude)) {
    return { territoryId };
  }
  return {
    territoryId,
    longitude: territory.longitude,
    latitude: territory.latitude,
    zoom: 1.6,
  };
}

export function refreshHotspots(state) {
  const byKey = new Map();
  const addHotspot = (hotspot) => {
    if (!hotspot?.territoryId || !state.territories?.[hotspot.territoryId]) return;
    const territory = state.territories[hotspot.territoryId];
    const key = `${hotspot.category}:${hotspot.territoryId}:${hotspot.factionId ?? 'world'}`;
    const existing = byKey.get(key);
    const next = {
      id: key,
      territoryId: hotspot.territoryId,
      tileId: hotspot.tileId ?? null,
      factionId: hotspot.factionId ?? territory.owner ?? null,
      operationId: hotspot.operationId ?? null,
      decisionRecordId: hotspot.decisionRecordId ?? null,
      eventId: hotspot.eventId ?? null,
      category: hotspot.category ?? 'world',
      title: hotspot.title ?? territory.name,
      summary: hotspot.summary ?? '',
      score: hotspot.score ?? 1,
      longitude: territory.longitude,
      latitude: territory.latitude,
      updatedAtMs: state.simulationTimeMs ?? 0,
    };

    if (!existing || next.score > existing.score) {
      byKey.set(key, { ...existing, ...next, score: Math.max(existing?.score ?? 0, next.score) });
    }
  };

  (state.worldEvents ?? []).slice(0, 24).forEach((event) => {
    const territoryId = event.cameraHint?.territoryId || event.territoryIds?.[0];
    const ageMs = Math.max(0, (state.simulationTimeMs ?? 0) - (event.timeMs ?? 0));
    const recency = Math.max(0.25, 1 - ageMs / 120000);
    const score = ((event.watchPriority ?? getSeverityWeight(event.severity) * 10) + getSeverityWeight(event.severity) * 4) * recency;
    addHotspot({
      territoryId,
      tileId: event.details?.tileId ?? event.tileId ?? null,
      factionId: event.factionIds?.[0],
      operationId: event.operationId,
      decisionRecordId: event.decisionRecordId,
      eventId: event.id,
      category: event.category,
      title: event.title,
      summary: event.summary,
      score,
    });
  });

  // 实时汇总正在交火的六角格微地块战线，确保观战热点反映最新一线战况
  const tileCombats = state.tacticalTiles?.combatByTileId;
  const tilesById = state.campaignMap?.tilesById;
  if (tileCombats && tilesById) {
    Object.entries(tileCombats).forEach(([tileId, combat]) => {
      const tile = tilesById[tileId];
      if (!tile?.stateId || !combat?.attackerFactionId) return;
      const atkName = state.factions?.[combat.attackerFactionId]?.name || combat.attackerFactionId;
      const defOwner = state.tacticalTiles?.ownerByTileId?.[tileId] ?? null;
      const defName = defOwner ? (state.factions?.[defOwner]?.name || defOwner) : '中立守军';
      const pct = Math.round((Number(combat.progress) || 0) * 100);
      addHotspot({
        territoryId: tile.stateId,
        tileId,
        factionId: combat.attackerFactionId,
        category: 'frontline',
        title: `前线激战：${tile.name || tileId}`,
        summary: `${atkName} 正向 ${defName} 发起突击（推进 ${pct}%${(combat.flankDirections || 1) >= 2 ? ` · ${combat.flankDirections}路钳击` : ''}）`,
        score: 88 + Math.min(8, (combat.flankDirections || 1) * 2),
      });
    });
  }

  Object.values(state.operations ?? {})
    .filter((operation) => operation.status === 'running')
    .forEach((operation) => {
      const territoryId = getActionPrimaryTerritoryId(operation.action);
      addHotspot({
        territoryId,
        factionId: operation.factionId,
        operationId: operation.id,
        decisionRecordId: operation.decisionRecordId,
        category: operation.type === ACTION_TYPES.ATTACK ? 'frontline' : 'operation',
        title: operation.objective || operation.type,
        summary: operation.reason || operation.expectedOutcome || '',
        score: operation.type === ACTION_TYPES.ATTACK ? 82 : 52,
      });
    });

  state.hotspots = [...byKey.values()]
    .filter((hotspot) => Number.isFinite(hotspot.longitude) && Number.isFinite(hotspot.latitude))
    .sort((left, right) => right.score - left.score || left.id.localeCompare(right.id))
    .slice(0, HOTSPOT_LIMIT);
}
