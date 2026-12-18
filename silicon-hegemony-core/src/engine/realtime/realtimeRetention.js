import { buildActionSummary, getTerminalTimestamp, isTerminalRecord } from './realtimeSelectors.js';
import {
    DECISION_RECORD_LIMIT,
    JOB_ARCHIVE_LIMIT,
    LOG_ENTRY_LIMIT,
    OPERATION_ARCHIVE_LIMIT,
    TERMINAL_JOB_RETAIN_LIMIT,
    TERMINAL_OPERATION_RETAIN_LIMIT,
} from './realtimeConstants.js';

function buildOperationArchiveEntry(operation = {}) {
  return {
    id: operation.id,
    type: operation.type,
    status: operation.status,
    factionId: operation.factionId,
    proposalId: operation.proposalId ?? null,
    decisionRecordId: operation.decisionRecordId ?? null,
    objective: operation.objective ?? null,
    expectedOutcome: operation.expectedOutcome ?? null,
    riskSummary: operation.riskSummary ?? null,
    reason: operation.reason ?? null,
    priority: operation.priority ?? 0,
    action: buildActionSummary(operation.action),
    createdAtMs: operation.createdAtMs ?? null,
    startedAtMs: operation.startedAtMs ?? null,
    completedAtMs: operation.completedAtMs ?? null,
  };
}

function buildJobArchiveEntry(job = {}) {
  return {
    id: job.id,
    operationId: job.operationId,
    factionId: job.factionId,
    status: job.status,
    action: buildActionSummary(job.action),
    createdAtMs: job.createdAtMs ?? null,
    startedAtMs: job.startedAtMs ?? null,
    endsAtMs: job.endsAtMs ?? null,
    completedAtMs: job.completedAtMs ?? job.endsAtMs ?? null,
    durationMs: job.durationMs ?? null,
  };
}

function prependArchiveEntries(existingList = [], newEntries = [], limit = 180) {
  if (!newEntries.length) {
    if (!Array.isArray(existingList)) return [];
    return existingList.length <= limit ? existingList : existingList.slice(0, limit);
  }

  const byId = new Map();
  [...newEntries, ...(Array.isArray(existingList) ? existingList : [])].forEach((entry) => {
    if (entry?.id && !byId.has(entry.id)) {
      byId.set(entry.id, entry);
    }
  });

  return [...byId.values()]
    .sort((left, right) => getTerminalTimestamp(right) - getTerminalTimestamp(left))
    .slice(0, limit);
}

export function trimDecisionRecords(state) {
  const records = state.aiDecisionRecords;
  if (!records) return;
  const keys = Object.keys(records);
  if (keys.length <= DECISION_RECORD_LIMIT) return;
  const entries = keys.reverse().map((k) => records[k])
    .sort((left, right) => (right.createdAtMs ?? 0) - (left.createdAtMs ?? 0));
  const summary = state.battlefieldSummary;
  const shipmentIds = new Set((summary?.convoys ?? []).filter((convoy) => convoy.shipment).map((convoy) => convoy.id));
  for (const history of Object.values(summary?.settlementShipmentHistory ?? {})) {
    for (const outcome of history) shipmentIds.add(outcome.convoyId);
  }
  for (let i = DECISION_RECORD_LIMIT; i < entries.length; i += 1) {
    const entry = entries[i];
    if (entry.source === 'mcp' && entry.accepted?.some((outcome) => shipmentIds.has(outcome.convoyId))) continue;
    delete records[entry.id];
  }
}

export function trimRealtimeRetainedState(state) {
  const newOpArchives = trimTerminalRecordMap(
    state.operations,
    TERMINAL_OPERATION_RETAIN_LIMIT,
    buildOperationArchiveEntry,
  );
  if (newOpArchives.length > 0 || (Array.isArray(state.realtime.operationArchives) && state.realtime.operationArchives.length > OPERATION_ARCHIVE_LIMIT)) {
    state.realtime.operationArchives = prependArchiveEntries(
      state.realtime.operationArchives,
      newOpArchives,
      OPERATION_ARCHIVE_LIMIT,
    );
  }
  const newJobArchives = trimTerminalRecordMap(
    state.jobs,
    TERMINAL_JOB_RETAIN_LIMIT,
    buildJobArchiveEntry,
  );
  if (newJobArchives.length > 0 || (Array.isArray(state.realtime.jobArchives) && state.realtime.jobArchives.length > JOB_ARCHIVE_LIMIT)) {
    state.realtime.jobArchives = prependArchiveEntries(
      state.realtime.jobArchives,
      newJobArchives,
      JOB_ARCHIVE_LIMIT,
    );
  }

  if (Array.isArray(state.log) && state.log.length > LOG_ENTRY_LIMIT) {
    state.log = state.log.slice(0, LOG_ENTRY_LIMIT);
  }
}

function trimTerminalRecordMap(recordMap, retainLimit, archiveBuilder) {
  if (!recordMap || typeof recordMap !== 'object') {
    return [];
  }

  let terminalCount = 0;
  for (const id in recordMap) {
    if (!Object.hasOwn(recordMap, id)) continue;
    if (isTerminalRecord(recordMap[id])) terminalCount += 1;
  }
  if (terminalCount <= retainLimit) {
    return [];
  }

  const terminalRecords = [];
  for (const id in recordMap) {
    if (!Object.hasOwn(recordMap, id)) continue;
    const rec = recordMap[id];
    if (isTerminalRecord(rec)) terminalRecords.push(rec);
  }
  terminalRecords.sort((left, right) => getTerminalTimestamp(right) - getTerminalTimestamp(left));

  const archived = terminalRecords.slice(retainLimit);
  for (let i = 0; i < archived.length; i += 1) {
    delete recordMap[archived[i].id];
  }

  return archived.map(archiveBuilder);
}
