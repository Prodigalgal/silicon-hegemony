import { TOTAL_WAR_SANDBOX_SCHEMA_VERSION } from './sandboxSchema/sandboxTypes.js';
import { createEmptyEconomyRoot, isEconomyRootReady, normalizeEconomyRoot } from './economyResourceSystem.js';
import { createEmptyDiplomacyRoot, normalizeDiplomacyRoot } from './diplomacySystem.js';
import { createInitialRenderRoot, normalizeRenderRoot } from '../engine/renderDeltaTracker.js';
import {
    indexCivilianAgents,
    indexCivilianJobs,
    indexMissions,
    indexSettlements,
    indexWorldEntities,
} from './sandboxSchema/sandboxIndexes.js';
import {
    createCivilianAgent,
    createCivilianJob,
    createMission,
    createOccupationState,
    createSettlement,
    createWorldEntity,
    isNonEmptyString,
    normalizeNullableNonNegativeNumber,
} from './sandboxSchema/sandboxRecords.js';

export { TOTAL_WAR_SANDBOX_SCHEMA_VERSION } from './sandboxSchema/sandboxTypes.js';
export { ENTITY_CATEGORIES } from './sandboxSchema/sandboxTypes.js';
export { UNIT_ENTITY_TYPES } from './sandboxSchema/sandboxTypes.js';
export { VEHICLE_ENTITY_TYPES } from './sandboxSchema/sandboxTypes.js';
export { BUILDING_ENTITY_TYPES } from './sandboxSchema/sandboxTypes.js';
export { ENTITY_STATES } from './sandboxSchema/sandboxTypes.js';
export { MISSION_TYPES } from './sandboxSchema/sandboxTypes.js';
export { MISSION_STATUSES } from './sandboxSchema/sandboxTypes.js';
export { COMBAT_EVENT_TYPES } from './sandboxSchema/sandboxTypes.js';
export { OCCUPATION_STATUSES } from './sandboxSchema/sandboxTypes.js';
export { COMMAND_INTENT_TYPES } from './sandboxSchema/sandboxTypes.js';
export { CIVILIAN_AGENT_ROLES } from './sandboxSchema/sandboxTypes.js';
export { CIVILIAN_AGENT_STATES } from './sandboxSchema/sandboxTypes.js';
export { CIVILIAN_JOB_TYPES } from './sandboxSchema/sandboxTypes.js';
export { CIVILIAN_JOB_STATUSES } from './sandboxSchema/sandboxTypes.js';
export { ENTITY_TYPE_CATEGORIES } from './sandboxSchema/sandboxTypes.js';
export { ENTITY_DEFAULT_STATS } from './sandboxSchema/sandboxTypes.js';
export { resolveEntityCategory } from './sandboxSchema/sandboxRecords.js';
export { createWorldEntity } from './sandboxSchema/sandboxRecords.js';
export { createMission } from './sandboxSchema/sandboxRecords.js';
export { createSettlement } from './sandboxSchema/sandboxRecords.js';
export { createCivilianAgent } from './sandboxSchema/sandboxRecords.js';
export { createCivilianJob } from './sandboxSchema/sandboxRecords.js';
export { updateWorldEntityInIndexes } from './sandboxSchema/sandboxIndexes.js';
export { indexWorldEntities } from './sandboxSchema/sandboxIndexes.js';
export { indexMissions } from './sandboxSchema/sandboxIndexes.js';
export { indexSettlements } from './sandboxSchema/sandboxIndexes.js';
export { indexCivilianAgents } from './sandboxSchema/sandboxIndexes.js';
export { indexCivilianJobs } from './sandboxSchema/sandboxIndexes.js';
export { summarizeTerritoryEntities } from './sandboxSchema/sandboxSummaries.js';
export { summarizeSettlementForTerritory } from './sandboxSchema/sandboxSummaries.js';
export { createOccupationState } from './sandboxSchema/sandboxRecords.js';
export { validateCommandIntentShape } from './sandboxSchema/sandboxRecords.js';

function createEmptySupplyLogisticsRootForSchema() {
    return {
        recent: [],
        lastTickAtMs: null,
    };
}

export function createEmptyTotalWarSandboxState() {
    return {
        schemaVersion: TOTAL_WAR_SANDBOX_SCHEMA_VERSION,
        entities: {
            byId: {},
            byTerritoryId: {},
            byFactionId: {},
        },
        missions: {
            byId: {},
            byFactionId: {},
            byTerritoryId: {},
        },
        combatEvents: {
            recent: [],
        },
        missionEvents: {
            recent: [],
        },
        occupation: {
            byTerritoryId: {},
        },
        commandIntents: {
            recent: [],
        },
        settlements: {
            byId: {},
            byTerritoryId: {},
            byFactionId: {},
        },
        agents: {
            byId: {},
            bySettlementId: {},
            byFactionId: {},
        },
        civilianJobs: {
            byId: {},
            bySettlementId: {},
            byFactionId: {},
        },
        civilianEvents: {
            recent: [],
        },
        economy: createEmptyEconomyRoot(),
        diplomacy: createEmptyDiplomacyRoot(),
        supplyLogistics: createEmptySupplyLogisticsRootForSchema(),
        theaterControl: {
            airByTerritoryId: {},
            seaByTerritoryId: {},
        },
        render: createInitialRenderRoot(),
    };
}

export function isTotalWarSandboxStateReady(input) {
    if (!input || typeof input !== 'object' || input.schemaVersion !== TOTAL_WAR_SANDBOX_SCHEMA_VERSION) {
        return false;
    }

    return hasRecordIndex(input.entities, ['byId', 'byTerritoryId', 'byFactionId'])
        && hasRecordIndex(input.missions, ['byId', 'byFactionId', 'byTerritoryId'])
        && hasRecordIndex(input.settlements, ['byId', 'byTerritoryId', 'byFactionId'])
        && hasRecordIndex(input.agents, ['byId', 'bySettlementId', 'byFactionId'])
        && hasRecordIndex(input.civilianJobs, ['byId', 'bySettlementId', 'byFactionId'])
        && hasRecordIndex(input.occupation, ['byTerritoryId'])
        && hasRecentList(input.combatEvents)
        && hasRecentList(input.missionEvents)
        && hasRecentList(input.commandIntents)
        && hasRecentList(input.civilianEvents)
        && isEconomyRootReady(input.economy)
        && hasRecord(input.render);
}

export function normalizeTotalWarSandboxState(input = {}) {
    const source = input && typeof input === 'object' ? input : {};
    const normalized = createEmptyTotalWarSandboxState();
    const entities = readRecordValues(source.entities?.byId ?? source.entities)
        .map((entity) => safeCreateWorldEntity(entity))
        .filter(Boolean);
    const missions = readRecordValues(source.missions?.byId ?? source.missions)
        .map((mission) => safeCreateMission(mission))
        .filter(Boolean);
    const settlements = readRecordValues(source.settlements?.byId ?? source.settlements)
        .map((settlement) => safeCreateSettlement(settlement))
        .filter(Boolean);
    const agents = readRecordValues(source.agents?.byId ?? source.agents)
        .map((agent) => safeCreateCivilianAgent(agent))
        .filter(Boolean);
    const civilianJobs = readRecordValues(source.civilianJobs?.byId ?? source.civilianJobs)
        .map((job) => safeCreateCivilianJob(job))
        .filter(Boolean);

    normalized.entities = indexWorldEntities(entities);
    normalized.missions = indexMissions(missions);
    normalized.combatEvents.recent = normalizeRecentObjects(source.combatEvents?.recent);
    normalized.missionEvents.recent = normalizeRecentObjects(source.missionEvents?.recent);
    normalized.occupation.byTerritoryId = normalizeOccupationStates(source.occupation?.byTerritoryId);
    normalized.commandIntents.recent = normalizeRecentObjects(source.commandIntents?.recent);
    normalized.settlements = indexSettlements(settlements);
    normalized.agents = indexCivilianAgents(agents);
    normalized.civilianJobs = indexCivilianJobs(civilianJobs);
    normalized.civilianEvents.recent = normalizeRecentObjects(source.civilianEvents?.recent);
    normalized.economy = normalizeEconomyRoot(source.economy);
    // 旧存档没有 diplomacy 根，补默认值，保证读档后外交查询可用。
    normalized.diplomacy = normalizeDiplomacyRoot(source.diplomacy);
    normalized.supplyLogistics = normalizeSupplyLogisticsRootForSchema(source.supplyLogistics);
    normalized.theaterControl = normalizeTheaterControlRoot(source.theaterControl);
    normalized.render = normalizeRenderRoot(source.render);
    if (Array.isArray(source.productionQueue)) {
        normalized.productionQueue = source.productionQueue.filter((order) => isNonEmptyString(order?.id)).map((order) => ({ ...order }));
        normalized.productionQueueSeq = normalizeNullableNonNegativeNumber(source.productionQueueSeq) ?? 0;
    }
    if (source.lastAiArmyTrainAtMs !== undefined) {
        normalized.lastAiArmyTrainAtMs = normalizeNullableNonNegativeNumber(source.lastAiArmyTrainAtMs) ?? 0;
    }
    if (source.pixelGroundFormationsRetired === true) normalized.pixelGroundFormationsRetired = true;
    if (Number.isInteger(source.pixelUnitSchemaVersion)) normalized.pixelUnitSchemaVersion = source.pixelUnitSchemaVersion;

    return normalized;
}

function normalizeTheaterControlRoot(input = {}) {
    const source = input && typeof input === 'object' ? input : {};
    const cleanTable = (raw) => {
        if (!raw || typeof raw !== 'object' || Array.isArray(raw)) return {};
        return Object.entries(raw).reduce((acc, [tid, entry]) => {
            if (isNonEmptyString(tid) && entry && typeof entry === 'object' && !Array.isArray(entry)) {
                acc[tid] = { ...entry };
            }
            return acc;
        }, {});
    };
    return {
        airByTerritoryId: cleanTable(source.airByTerritoryId),
        seaByTerritoryId: cleanTable(source.seaByTerritoryId),
    };
}

function normalizeSupplyLogisticsRootForSchema(input = {}) {
    const source = input && typeof input === 'object' ? input : {};
    return {
        recent: normalizeRecentObjects(source.recent),
        lastTickAtMs: normalizeNullableNonNegativeNumber(source.lastTickAtMs),
    };
}

function safeCreateWorldEntity(entity) {
    try {
        const normalized = createWorldEntity(entity);
        if (isNonEmptyString(entity.tileId)) normalized.tileId = entity.tileId;
        if (Number.isFinite(entity.spatial?.planeX) && Number.isFinite(entity.spatial?.planeY)) {
            normalized.spatial = { ...entity.spatial };
        }
        return normalized;
    } catch {
        return null;
    }
}

function safeCreateMission(mission) {
    try {
        return createMission(mission);
    } catch {
        return null;
    }
}

function safeCreateSettlement(settlement) {
    try {
        return createSettlement(settlement);
    } catch {
        return null;
    }
}

function safeCreateCivilianAgent(agent) {
    try {
        return createCivilianAgent(agent);
    } catch {
        return null;
    }
}

function safeCreateCivilianJob(job) {
    try {
        return createCivilianJob(job);
    } catch {
        return null;
    }
}

function normalizeOccupationStates(occupationByTerritoryId = {}) {
    return Object.entries(occupationByTerritoryId || {}).reduce((acc, [territoryId, occupation]) => {
        if (!isNonEmptyString(territoryId) || !occupation || typeof occupation !== 'object') {
            return acc;
        }

        try {
            acc[territoryId] = createOccupationState({
                ...occupation,
                territoryId: occupation.territoryId || territoryId,
            });
        } catch {
            // Ignore malformed legacy occupation records during save migration.
        }
        return acc;
    }, {});
}

function normalizeRecentObjects(items = []) {
    if (!Array.isArray(items)) {
        return [];
    }

    return items
        .filter((item) => item && typeof item === 'object' && !Array.isArray(item))
        .map((item) => ({ ...item }));
}

function hasRecordIndex(value, requiredKeys = []) {
    return hasRecord(value) && requiredKeys.every((key) => hasRecord(value[key]));
}

function hasRecentList(value) {
    return hasRecord(value) && Array.isArray(value.recent);
}

function hasRecord(value) {
    return Boolean(value && typeof value === 'object' && !Array.isArray(value));
}

function readRecordValues(records) {
    if (Array.isArray(records)) {
        return records;
    }
    if (!records || typeof records !== 'object') {
        return [];
    }

    return Object.values(records);
}
