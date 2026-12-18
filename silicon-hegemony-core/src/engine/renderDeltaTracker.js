export const RENDER_DELTA_LOG_LIMIT = 64;
export const RENDER_DELTA_ENTITY_BUDGET = 2048;

/**
 * 创建初始渲染修订根对象。
 */
export function createInitialRenderRoot() {
  return {
    descriptorVersion: 1,
    lastBuiltAtMs: null,
    entityRevision: 0,
    missionRevision: 0,
    territoryRevision: 0,
    settlementRevision: 0,
    fullEntitySyncRev: 0,
    entityDeltaLog: [],
  };
}

/**
 * 规范化读档/快照中的渲染修订根对象。
 */
export function normalizeRenderRoot(sourceRender = {}) {
  const source = sourceRender && typeof sourceRender === 'object' ? sourceRender : {};
  const entityRevision = normalizeNonNegativeInt(source.entityRevision, 0);
  return {
    descriptorVersion: normalizePositiveInt(source.descriptorVersion, 1),
    lastBuiltAtMs: normalizeNullableNonNegativeNumber(source.lastBuiltAtMs),
    entityRevision,
    missionRevision: normalizeNonNegativeInt(source.missionRevision, 0),
    territoryRevision: normalizeNonNegativeInt(source.territoryRevision, 0),
    settlementRevision: normalizeNonNegativeInt(source.settlementRevision, 0),
    fullEntitySyncRev: entityRevision,
    entityDeltaLog: [],
  };
}

/**
 * 推进渲染修订号并记录本步变更的实体 ID（供 SoA RenderDataPlane 做 O(k) 增量同步）。
 */
export function advanceRenderRevisions(
  renderRoot = {},
  {
    entityIds = null,
    fullEntitySync = false,
    missionChanged = false,
    territoryChanged = false,
    settlementChanged = false,
  } = {},
) {
  const base = renderRoot && typeof renderRoot === 'object' ? renderRoot : {};
  const prevEntityRev = normalizeNonNegativeInt(base.entityRevision, 0);
  const prevMissionRev = normalizeNonNegativeInt(base.missionRevision, 0);
  const prevTerritoryRev = normalizeNonNegativeInt(base.territoryRevision, 0);
  const prevSettlementRev = normalizeNonNegativeInt(base.settlementRevision, 0);
  const prevFullSyncRev = normalizeNonNegativeInt(base.fullEntitySyncRev, 0);
  const prevLog = Array.isArray(base.entityDeltaLog) ? base.entityDeltaLog : [];

  const normalizedIds = toUniqueIdArray(entityIds);
  const hasEntityDelta = fullEntitySync || normalizedIds.length > 0;
  const nextEntityRev = prevEntityRev + (hasEntityDelta ? 1 : 0);

  let nextFullSyncRev = prevFullSyncRev;
  let nextDeltaLog = prevLog;

  if (hasEntityDelta) {
    if (fullEntitySync || normalizedIds.length > RENDER_DELTA_ENTITY_BUDGET) {
      nextFullSyncRev = nextEntityRev;
      nextDeltaLog = [];
    } else {
      const entry = { rev: nextEntityRev, ids: normalizedIds };
      const appended = prevLog.length >= RENDER_DELTA_LOG_LIMIT
        ? [...prevLog.slice(prevLog.length - RENDER_DELTA_LOG_LIMIT + 1), entry]
        : [...prevLog, entry];
      nextDeltaLog = appended;
    }
  }

  return {
    descriptorVersion: normalizePositiveInt(base.descriptorVersion, 1),
    lastBuiltAtMs: base.lastBuiltAtMs ?? null,
    entityRevision: nextEntityRev,
    missionRevision: prevMissionRev + (missionChanged ? 1 : 0),
    territoryRevision: prevTerritoryRev + (territoryChanged ? 1 : 0),
    settlementRevision: prevSettlementRev + (settlementChanged ? 1 : 0),
    fullEntitySyncRev: nextFullSyncRev,
    entityDeltaLog: nextDeltaLog,
  };
}

/**
 * 从 renderRoot 收集自 `sinceRevision` 以来变更的实体 ID。
 * 若跨度超出环形日志窗口或发生过全量重建，返回 `{ mode: 'full' }`。
 */
export function collectChangedEntityIdsSince(renderRoot = null, sinceRevision = null) {
  const currentRev = Number(renderRoot?.entityRevision);
  if (!Number.isFinite(currentRev) || currentRev < 0) {
    return { mode: 'full', toRevision: null };
  }

  if (!Number.isFinite(sinceRevision) || sinceRevision < 0 || sinceRevision > currentRev) {
    return { mode: 'full', toRevision: currentRev };
  }

  if (sinceRevision === currentRev) {
    return { mode: 'unchanged', toRevision: currentRev };
  }

  const fullSyncRev = Number(renderRoot?.fullEntitySyncRev) || 0;
  if (sinceRevision < fullSyncRev) {
    return { mode: 'full', toRevision: currentRev };
  }

  const deltaLog = Array.isArray(renderRoot?.entityDeltaLog) ? renderRoot.entityDeltaLog : [];
  if (deltaLog.length === 0) {
    return { mode: 'full', toRevision: currentRev };
  }

  const firstLoggedRev = Number(deltaLog[0]?.rev);
  const lastLoggedRev = Number(deltaLog[deltaLog.length - 1]?.rev);
  if (
    !Number.isFinite(firstLoggedRev)
    || !Number.isFinite(lastLoggedRev)
    || sinceRevision + 1 < firstLoggedRev
    || lastLoggedRev !== currentRev
  ) {
    return { mode: 'full', toRevision: currentRev };
  }

  const changedIds = new Set();
  let expectedRev = sinceRevision + 1;
  for (let index = 0; index < deltaLog.length; index += 1) {
    const entry = deltaLog[index];
    const entryRev = Number(entry?.rev);
    if (entryRev < expectedRev) {
      continue;
    }
    if (entryRev !== expectedRev || !Array.isArray(entry?.ids)) {
      return { mode: 'full', toRevision: currentRev };
    }
    for (let idIndex = 0; idIndex < entry.ids.length; idIndex += 1) {
      const entityId = entry.ids[idIndex];
      if (typeof entityId === 'string' && entityId.length > 0) {
        changedIds.add(entityId);
      }
    }
    expectedRev += 1;
  }

  if (expectedRev !== currentRev + 1) {
    return { mode: 'full', toRevision: currentRev };
  }

  return {
    mode: 'delta',
    entityIds: changedIds,
    toRevision: currentRev,
  };
}

function toUniqueIdArray(entityIds) {
  if (!entityIds) {
    return [];
  }
  if (entityIds instanceof Set) {
    return Array.from(entityIds).filter((id) => typeof id === 'string' && id.length > 0);
  }
  if (Array.isArray(entityIds)) {
    const unique = new Set();
    for (let index = 0; index < entityIds.length; index += 1) {
      const id = entityIds[index];
      if (typeof id === 'string' && id.length > 0) {
        unique.add(id);
      }
    }
    return Array.from(unique);
  }
  return [];
}

export function markPendingRenderEntityDelta(renderRoot, entityIds) {
  if (!renderRoot || !Array.isArray(renderRoot._pendingEntityIds)) {
    return;
  }
  if (typeof entityIds === 'string' && entityIds.length > 0) {
    renderRoot._pendingEntityIds.push(entityIds);
    return;
  }
  if (Array.isArray(entityIds) || entityIds instanceof Set) {
    for (const id of entityIds) {
      if (typeof id === 'string' && id.length > 0) {
        renderRoot._pendingEntityIds.push(id);
      }
    }
  }
}

export function flushPendingRenderEntityDeltas(renderRoot = {}, extraOptions = {}) {
  const pending = Array.isArray(renderRoot?._pendingEntityIds) ? renderRoot._pendingEntityIds : [];
  const next = advanceRenderRevisions(renderRoot, {
    ...extraOptions,
    entityIds: pending,
  });
  return next;
}

export function normalizePositiveInt(value, fallback) {
  const numeric = Number(value);
  return Number.isInteger(numeric) && numeric > 0 ? numeric : fallback;
}

function normalizeNonNegativeInt(value, fallback) {
  const numeric = Number(value);
  return Number.isFinite(numeric) && numeric >= 0 ? Math.floor(numeric) : fallback;
}

function normalizeNullableNonNegativeNumber(value) {
  const numeric = Number(value);
  return Number.isFinite(numeric) && numeric >= 0 ? numeric : null;
}
