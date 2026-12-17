import { REALTIME_RESOURCE_TUNING } from '../../game/constants.js';
import { MISSION_STATUSES } from '../../game/totalWarSandboxSchema.js';

export const ACTION_POINT_TICK_MS = REALTIME_RESOURCE_TUNING.actionPointTickMs;

export const ECONOMY_TICK_MS = REALTIME_RESOURCE_TUNING.economyTickMs;

export const RESEARCH_TICK_MS = REALTIME_RESOURCE_TUNING.researchTickMs;

export const SUPPLY_TICK_MS = 30000;

export const FORMATION_AP_TICK_MS = 10000;

export const AI_COOLDOWN_MS = 8000;

export const WORLD_EVENT_LIMIT = 80;

export const DECISION_RECORD_LIMIT = 40;

export const HOTSPOT_LIMIT = 8;

export const WORLD_EVENT_DEDUPE_WINDOW_MS = 20000;

export const LOG_ENTRY_LIMIT = 200;

export const TERMINAL_OPERATION_RETAIN_LIMIT = 80;

export const TERMINAL_JOB_RETAIN_LIMIT = 80;

export const OPERATION_ARCHIVE_LIMIT = 180;

export const JOB_ARCHIVE_LIMIT = 180;

export const ALIVE_FACTION_SCAN_THRESHOLD = 256;

export const PLAYER_DEPLOY_LOCAL_POSITIONS = Object.freeze([
  [0.30, 0.34],
  [0.50, 0.32],
  [0.70, 0.36],
  [0.36, 0.54],
  [0.58, 0.54],
  [0.78, 0.58],
  [0.42, 0.76],
  [0.62, 0.78],
]);

export const PLAYER_DEPLOY_COUNT_MAX = 5;

export const PLAYER_CONTROL_GUARD_REASON = '玩家指令只能提交给人类控制势力。';

export const REALTIME_RETENTION_LIMITS = {
  jobArchive: JOB_ARCHIVE_LIMIT,
  operationArchive: OPERATION_ARCHIVE_LIMIT,
  terminalJobs: TERMINAL_JOB_RETAIN_LIMIT,
  terminalOperations: TERMINAL_OPERATION_RETAIN_LIMIT,
  worldEvents: WORLD_EVENT_LIMIT,
  logEntries: LOG_ENTRY_LIMIT,
};

export const SEVERITY_WEIGHT = {
  info: 1,
  notice: 2,
  warning: 3,
  important: 4,
  critical: 6,
  era_defining: 8,
};

export const TERMINAL_STATUSES = new Set(['completed', 'failed', 'cancelled']);

export const ACTIVE_MISSION_STATUSES = new Set([
  MISSION_STATUSES.QUEUED,
  MISSION_STATUSES.PREPARING,
  MISSION_STATUSES.RUNNING,
  MISSION_STATUSES.PAUSED,
]);
