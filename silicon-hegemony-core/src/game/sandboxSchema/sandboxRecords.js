import {
    CIVILIAN_AGENT_ROLES,
    CIVILIAN_AGENT_ROLE_SET,
    CIVILIAN_AGENT_STATES,
    CIVILIAN_AGENT_STATE_SET,
    CIVILIAN_JOB_STATUSES,
    CIVILIAN_JOB_STATUS_SET,
    CIVILIAN_JOB_TYPES,
    CIVILIAN_JOB_TYPE_SET,
    COMMAND_INTENT_TYPES,
    COMMAND_INTENT_TYPE_SET,
    ENTITY_DEFAULT_STATS,
    ENTITY_STATES,
    ENTITY_TYPE_CATEGORIES,
    MISSION_STATUSES,
    MISSION_STATUS_SET,
    MISSION_TYPE_SET,
    OCCUPATION_STATUSES,
} from './sandboxTypes.js';
import { normalizeProductionLineFocus } from '../productionFocusSystem.js';
import { normalizeResourceStockpile } from '../economyResourceCatalog.js';

export function resolveEntityCategory(type) {
    return ENTITY_TYPE_CATEGORIES[type] ?? null;
}

export function createWorldEntity(input = {}) {
    const id = normalizeRequiredString(input.id, 'WorldEntity.id');
    const type = normalizeRequiredString(input.type, 'WorldEntity.type');
    const resolvedCategory = resolveEntityCategory(type);

    if (!resolvedCategory) {
        throw new Error(`Unsupported WorldEntity.type: ${type}`);
    }

    const category = input.category ?? resolvedCategory;
    if (category !== resolvedCategory) {
        throw new Error(`WorldEntity.category mismatch for ${type}: expected ${resolvedCategory}, received ${category}`);
    }

    const defaultStats = ENTITY_DEFAULT_STATS[type] ?? { hp: 1, maxHp: 1 };
    const maxHp = normalizePositiveNumber(input.maxHp, defaultStats.maxHp);
    const hp = clampNumber(normalizeFiniteNumber(input.hp, defaultStats.hp), 0, maxHp);
    const state = input.state ?? ENTITY_STATES.IDLE;

    return {
        id,
        type,
        category,
        factionId: normalizeNullableString(input.factionId),
        territoryId: normalizeNullableString(input.territoryId),
        position: normalizeEntityPosition(input.position),
        heading: normalizeFiniteNumber(input.heading, 0),
        state,
        hp,
        maxHp,
        missionId: normalizeNullableString(input.missionId),
        createdAtMs: normalizeNonNegativeNumber(input.createdAtMs, 0),
        metadata: input.metadata && typeof input.metadata === 'object' ? { ...input.metadata } : {},
    };
}

export function createMission(input = {}) {
    const id = normalizeRequiredString(input.id, 'Mission.id');
    const type = normalizeRequiredString(input.type, 'Mission.type');

    if (!MISSION_TYPE_SET.has(type)) {
        throw new Error(`Unsupported Mission.type: ${type}`);
    }

    const status = input.status ?? MISSION_STATUSES.QUEUED;
    if (!MISSION_STATUS_SET.has(status)) {
        throw new Error(`Unsupported Mission.status: ${status}`);
    }

    return {
        id,
        type,
        factionId: normalizeRequiredString(input.factionId, 'Mission.factionId'),
        status,
        sourceTerritoryIds: normalizeUniqueStringList(input.sourceTerritoryIds),
        targetTerritoryId: normalizeNullableString(input.targetTerritoryId),
        assignedEntityIds: normalizeUniqueStringList(input.assignedEntityIds),
        createdBy: input.createdBy ?? 'system',
        intentSummary: typeof input.intentSummary === 'string' ? input.intentSummary : '',
        startedAtMs: normalizeNullableNonNegativeNumber(input.startedAtMs),
        progress: clampNumber(normalizeFiniteNumber(input.progress, 0), 0, 1),
        failureReason: normalizeNullableString(input.failureReason),
        createdAtMs: normalizeNonNegativeNumber(input.createdAtMs, 0),
        metadata: input.metadata && typeof input.metadata === 'object' ? { ...input.metadata } : {},
    };
}

export function createSettlement(input = {}) {
    const id = normalizeRequiredString(input.id, 'Settlement.id');
    const population = normalizeNonNegativeNumber(input.population, 0);
    const housingCapacity = Math.max(population, normalizeNonNegativeNumber(input.housingCapacity, population));

    return {
        id,
        factionId: normalizeNullableString(input.factionId),
        territoryId: normalizeRequiredString(input.territoryId, 'Settlement.territoryId'),
        name: typeof input.name === 'string' && input.name.trim() ? input.name.trim() : id,
        population,
        housingCapacity,
        storage: normalizeSettlementStorage(input.storage),
        ...(input.workReservations?.factionId && input.workReservations.factionId === input.factionId
            && input.workReservations.orders ? { workReservations: {
                factionId: input.factionId,
                orders: Object.fromEntries(Object.entries(input.workReservations.orders)
                    .filter(([key, cargo]) => /^(?:\d+:\d+|relay:goal_\d+:\d+)$/.test(key) && cargo && typeof cargo === 'object')
                    .map(([key, cargo]) => {
                        const quantities = normalizeResourceStockpile(cargo);
                        return [key, key.startsWith('relay:')
                            ? Object.fromEntries(Object.entries(quantities).filter(([, amount]) => amount > 0)) : quantities];
                    })),
            } } : {}),
        ...(input.harvestReceipts?.factionId && input.harvestReceipts.factionId === input.factionId ? {
            harvestReceipts: {
                factionId: input.factionId,
                grain: normalizeNonNegativeNumber(input.harvestReceipts.grain, 0),
                food: normalizeNonNegativeNumber(input.harvestReceipts.food, 0),
            },
        } : {}),
        industry: normalizeSettlementIndustry(input.industry),
        productionLineFocus: normalizeProductionLineFocus(input.productionLineFocus ?? input.productionFocus),
        safety: clampNumber(normalizeFiniteNumber(input.safety, 70), 0, 100),
        expansionPressure: clampNumber(normalizeFiniteNumber(input.expansionPressure, 0), 0, 100),
        jobCapacity: normalizePositiveInteger(input.jobCapacity, 2),
        createdAtMs: normalizeNonNegativeNumber(input.createdAtMs, 0),
        updatedAtMs: normalizeNonNegativeNumber(input.updatedAtMs, 0),
    };
}

export function createCivilianAgent(input = {}) {
    const role = input.role ?? CIVILIAN_AGENT_ROLES.WORKER;
    const state = input.state ?? CIVILIAN_AGENT_STATES.IDLE;

    if (!CIVILIAN_AGENT_ROLE_SET.has(role)) {
        throw new Error(`Unsupported CivilianAgent.role: ${role}`);
    }

    if (!CIVILIAN_AGENT_STATE_SET.has(state)) {
        throw new Error(`Unsupported CivilianAgent.state: ${state}`);
    }

    return {
        id: normalizeRequiredString(input.id, 'CivilianAgent.id'),
        factionId: normalizeNullableString(input.factionId),
        territoryId: normalizeNullableString(input.territoryId),
        settlementId: normalizeRequiredString(input.settlementId, 'CivilianAgent.settlementId'),
        role,
        state,
        jobId: normalizeNullableString(input.jobId),
        needs: normalizeAgentNeeds(input.needs),
        productivity: clampNumber(normalizeFiniteNumber(input.productivity, 1), 0.1, 3),
        createdAtMs: normalizeNonNegativeNumber(input.createdAtMs, 0),
        updatedAtMs: normalizeNonNegativeNumber(input.updatedAtMs, 0),
    };
}

export function createCivilianJob(input = {}) {
    const type = input.type ?? CIVILIAN_JOB_TYPES.GATHER_MATERIALS;
    const status = input.status ?? CIVILIAN_JOB_STATUSES.QUEUED;

    if (!CIVILIAN_JOB_TYPE_SET.has(type)) {
        throw new Error(`Unsupported CivilianJob.type: ${type}`);
    }

    if (!CIVILIAN_JOB_STATUS_SET.has(status)) {
        throw new Error(`Unsupported CivilianJob.status: ${status}`);
    }

    return {
        id: normalizeRequiredString(input.id, 'CivilianJob.id'),
        type,
        status,
        factionId: normalizeNullableString(input.factionId),
        settlementId: normalizeRequiredString(input.settlementId, 'CivilianJob.settlementId'),
        territoryId: normalizeRequiredString(input.territoryId, 'CivilianJob.territoryId'),
        assignedAgentIds: normalizeUniqueStringList(input.assignedAgentIds),
        priority: normalizeFiniteNumber(input.priority, 0),
        progress: clampNumber(normalizeFiniteNumber(input.progress, 0), 0, 1),
        durationMs: normalizePositiveNumber(input.durationMs, 12000),
        createdAtMs: normalizeNonNegativeNumber(input.createdAtMs, 0),
        startedAtMs: normalizeNullableNonNegativeNumber(input.startedAtMs),
        completedAtMs: normalizeNullableNonNegativeNumber(input.completedAtMs),
        metadata: input.metadata && typeof input.metadata === 'object' ? { ...input.metadata } : {},
    };
}

export function createOccupationState(input = {}) {
    const status = input.status ?? OCCUPATION_STATUSES.NEUTRAL;
    return {
        territoryId: normalizeRequiredString(input.territoryId, 'OccupationState.territoryId'),
        controllerFactionId: normalizeNullableString(input.controllerFactionId),
        status,
        contested: Boolean(input.contested),
        progressByFactionId: normalizeFactionProgress(input.progressByFactionId),
        partitionSharesByFactionId: normalizePartitionShares(input.partitionSharesByFactionId),
        cohesion: clampNumber(normalizeFiniteNumber(input.cohesion, 1), 0, 1),
        resistanceIntensity: clampNumber(normalizeFiniteNumber(input.resistanceIntensity, 0), 0, 1),
        frontMomentum: clampNumber(normalizeFiniteNumber(input.frontMomentum, 0), -1, 1),
        frontTrend: typeof input.frontTrend === 'string' && input.frontTrend ? input.frontTrend : null,
        frontSourceByFactionId: normalizeFrontSources(input.frontSourceByFactionId),
        frontSourcesByFactionId: normalizeFrontSourcesList(input.frontSourcesByFactionId, input.frontSourceByFactionId),
        frontSectorsByFactionId: normalizeFrontSectors(input.frontSectorsByFactionId),
        frontSectorTrendsByFactionId: normalizeFrontSectorTrends(input.frontSectorTrendsByFactionId),
        frontSectorAssignmentsByFactionId: normalizeFrontSectorAssignments(input.frontSectorAssignmentsByFactionId),
        encirclementSummary: normalizeEncirclementSummary(input.encirclementSummary),
        battleBreakdown: normalizeBattleBreakdown(input.battleBreakdown),
        collapsedAtMs: normalizeNullableNonNegativeNumber(input.collapsedAtMs),
        collapseReason: normalizeNullableString(input.collapseReason),
        captureMode: normalizeNullableString(input.captureMode),
        updatedAtMs: normalizeNonNegativeNumber(input.updatedAtMs, 0),
    };
}

export function validateCommandIntentShape(intent = {}) {
    const errors = [];

    if (!intent || typeof intent !== 'object' || Array.isArray(intent)) {
        return { ok: false, errors: ['intent must be an object'] };
    }

    if (!COMMAND_INTENT_TYPE_SET.has(intent.type)) {
        errors.push('intent.type is unsupported');
    }

    if (!isNonEmptyString(intent.factionId)) {
        errors.push('intent.factionId is required');
    }

    if ([
        COMMAND_INTENT_TYPES.ASSAULT,
        COMMAND_INTENT_TYPES.AMPHIBIOUS_ASSAULT,
        COMMAND_INTENT_TYPES.AIR_SORTIE,
        COMMAND_INTENT_TYPES.NAVAL_OP,
        COMMAND_INTENT_TYPES.MOVE,
        COMMAND_INTENT_TYPES.STRIKE,
        COMMAND_INTENT_TYPES.SUPPLY,
    ].includes(intent.type)) {
        if (!isNonEmptyString(intent.targetTerritory)) {
            errors.push('intent.targetTerritory is required');
        }
        if (!Array.isArray(intent.sourceTerritories) || intent.sourceTerritories.filter(isNonEmptyString).length === 0) {
            errors.push('intent.sourceTerritories must contain at least one territory id');
        }
    }

    if (intent.type === COMMAND_INTENT_TYPES.BUILD) {
        if (!isNonEmptyString(intent.territoryId)) {
            errors.push('intent.territoryId is required');
        }
        if (!isNonEmptyString(intent.buildingType)) {
            errors.push('intent.buildingType is required');
        }
    }

    if (intent.type === COMMAND_INTENT_TYPES.REPAIR && !isNonEmptyString(intent.targetEntityId)) {
        errors.push('intent.targetEntityId is required');
    }

    return {
        ok: errors.length === 0,
        errors,
    };
}

function normalizeEntityPosition(position = {}) {
    const source = position && typeof position === 'object' ? position : {};

    return {
        longitude: normalizeNullableFiniteNumber(source.longitude),
        latitude: normalizeNullableFiniteNumber(source.latitude),
        localX: clampNumber(normalizeFiniteNumber(source.localX, 0.5), 0, 1),
        localY: clampNumber(normalizeFiniteNumber(source.localY, 0.5), 0, 1),
        altitude: normalizeFiniteNumber(source.altitude, 0),
    };
}

function normalizeFactionProgress(progressByFactionId = {}) {
    return Object.entries(progressByFactionId || {}).reduce((acc, [factionId, progress]) => {
        if (isNonEmptyString(factionId)) {
            acc[factionId] = clampNumber(normalizeFiniteNumber(progress, 0), 0, 1);
        }
        return acc;
    }, {});
}

function normalizePartitionShares(partitionSharesByFactionId = {}) {
    if (!partitionSharesByFactionId || typeof partitionSharesByFactionId !== 'object') {
        return {};
    }
    const entries = Object.entries(partitionSharesByFactionId)
        .filter(([factionId, share]) => isNonEmptyString(factionId) && Number.isFinite(Number(share)) && Number(share) > 0.001)
        .map(([factionId, share]) => [factionId, Number(share)]);
    if (entries.length < 2) {
        return {};
    }
    const total = entries.reduce((sum, [, share]) => sum + share, 0);
    if (total <= 0) return {};
    const normalized = {};
    let running = 0;
    entries.forEach(([factionId, share], idx) => {
        if (idx === entries.length - 1) {
            normalized[factionId] = Number(Math.max(0.01, Math.min(0.99, 1 - running)).toFixed(4));
        } else {
            const val = Number(Math.max(0.01, Math.min(0.99, share / total)).toFixed(4));
            normalized[factionId] = val;
            running += val;
        }
    });
    return normalized;
}

function normalizeFrontSources(frontSourceByFactionId = {}) {
    return Object.entries(frontSourceByFactionId || {}).reduce((acc, [factionId, sourceId]) => {
        if (isNonEmptyString(factionId) && isNonEmptyString(sourceId)) {
            acc[factionId] = sourceId;
        }
        return acc;
    }, {});
}

function normalizeFrontSourcesList(frontSourcesByFactionId = {}, fallbackPrimaryMap = {}) {
    const acc = {};
    Object.entries(frontSourcesByFactionId || {}).forEach(([factionId, list]) => {
        if (!isNonEmptyString(factionId)) return;
        const clean = Array.isArray(list) ? [...new Set(list.filter(isNonEmptyString))] : [];
        if (clean.length > 0) acc[factionId] = clean;
    });
    Object.entries(fallbackPrimaryMap || {}).forEach(([factionId, sourceId]) => {
        if (!isNonEmptyString(factionId) || !isNonEmptyString(sourceId)) return;
        if (!acc[factionId]) acc[factionId] = [sourceId];
        else if (!acc[factionId].includes(sourceId)) acc[factionId].unshift(sourceId);
    });
    return acc;
}

function normalizeEncirclementSummary(raw = null) {
    if (!raw || typeof raw !== 'object' || Array.isArray(raw)) return null;
    return {
        totalAxes: normalizeNonNegativeNumber(raw.totalAxes, 1),
        attackerCount: normalizeNonNegativeNumber(raw.attackerCount, 1),
        isEncircled: Boolean(raw.isEncircled),
        isAlliedJoint: Boolean(raw.isAlliedJoint),
        alliedDefendersCount: normalizeNonNegativeNumber(raw.alliedDefendersCount, 0),
    };
}

function normalizeBattleBreakdown(raw = null) {
    if (!raw || typeof raw !== 'object' || Array.isArray(raw)) return null;
    return {
        attackerFactionId: normalizeNullableString(raw.attackerFactionId),
        defenderFactionId: normalizeNullableString(raw.defenderFactionId),
        attackerPower: normalizeNonNegativeNumber(raw.attackerPower, 0),
        defenderPower: normalizeNonNegativeNumber(raw.defenderPower, 0),
        powerRatio: normalizeNonNegativeNumber(raw.powerRatio, 1),
        pushRatePctPerSec: normalizeFiniteNumber(raw.pushRatePctPerSec, 0),
        terrain: typeof raw.terrain === 'string' ? raw.terrain : 'PLAINS',
        isMultiFaction: Boolean(raw.isMultiFaction),
        factors: Array.isArray(raw.factors) ? raw.factors.slice(0, 12).map((f) => ({
            side: f?.side === 'atk' || f?.side === 'def' ? f.side : 'both',
            label: String(f?.label || ''),
            mult: normalizeFiniteNumber(f?.mult, 1),
        })) : [],
        units: Array.isArray(raw.units) ? raw.units.slice(0, 16).map((u) => ({
            id: String(u?.id || ''),
            name: String(u?.name || ''),
            factionId: normalizeNullableString(u?.factionId),
            branch: typeof u?.branch === 'string' ? u.branch : '',
            strength: normalizeNonNegativeNumber(u?.strength, 0),
            hpPct: clampNumber(normalizeFiniteNumber(u?.hpPct, 100), 0, 100),
            stance: typeof u?.stance === 'string' ? u.stance : 'defend',
            role: u?.role === 'attacker' ? 'attacker' : 'defender',
            powerIndex: normalizeNonNegativeNumber(u?.powerIndex, 0),
        })) : [],
    };
}

function normalizeFrontSectors(frontSectorsByFactionId = {}) {
    return Object.entries(frontSectorsByFactionId || {}).reduce((acc, [factionId, sectors]) => {
        if (isNonEmptyString(factionId) && Array.isArray(sectors) && sectors.length > 0) {
            acc[factionId] = sectors.map((val) => clampNumber(normalizeFiniteNumber(val, 0), 0, 1));
        }
        return acc;
    }, {});
}

function normalizeFrontSectorTrends(frontSectorTrendsByFactionId = {}) {
    return Object.entries(frontSectorTrendsByFactionId || {}).reduce((acc, [factionId, trends]) => {
        if (isNonEmptyString(factionId) && Array.isArray(trends) && trends.length > 0) {
            acc[factionId] = trends.map((val) => (typeof val === 'string' && val ? val : 'stalemate'));
        }
        return acc;
    }, {});
}

function normalizeFrontSectorAssignments(frontSectorAssignmentsByFactionId = {}) {
    return Object.entries(frontSectorAssignmentsByFactionId || {}).reduce((acc, [factionId, record]) => {
        if (!isNonEmptyString(factionId) || !record || typeof record !== 'object') {
            return acc;
        }
        const cleanMap = (mapObj) => Object.entries(mapObj || {}).reduce((inner, [entityId, idx]) => {
            if (isNonEmptyString(entityId) && Number.isFinite(Number(idx))) {
                inner[entityId] = Math.max(0, Math.floor(Number(idx)));
            }
            return inner;
        }, {});
        acc[factionId] = {
            attackerSectorByEntityId: cleanMap(record.attackerSectorByEntityId),
            defenderSectorByEntityId: cleanMap(record.defenderSectorByEntityId),
        };
        return acc;
    }, {});
}

function normalizeSettlementStorage(storage = {}) {
    return normalizeResourceStockpile(storage);
}

function normalizeSettlementIndustry(industry = {}) {
    const source = industry && typeof industry === 'object' ? industry : {};
    return {
        civilian: normalizeNonNegativeNumber(source.civilian, 0),
        military: normalizeNonNegativeNumber(source.military, 0),
        logistics: normalizeNonNegativeNumber(source.logistics, 0),
        power: normalizeNonNegativeNumber(source.power, 0),
        data: normalizeNonNegativeNumber(source.data, 0),
        chip: normalizeNonNegativeNumber(source.chip, 0),
    };
}

function normalizeAgentNeeds(needs = {}) {
    const source = needs && typeof needs === 'object' ? needs : {};
    return {
        food: clampNumber(normalizeFiniteNumber(source.food, 80), 0, 100),
        housing: clampNumber(normalizeFiniteNumber(source.housing, 80), 0, 100),
        safety: clampNumber(normalizeFiniteNumber(source.safety, 80), 0, 100),
        rest: clampNumber(normalizeFiniteNumber(source.rest, 80), 0, 100),
    };
}

function normalizeUniqueStringList(items) {
    if (!Array.isArray(items)) {
        return [];
    }

    return [...new Set(items.filter(isNonEmptyString))];
}

function normalizeRequiredString(value, fieldName) {
    if (!isNonEmptyString(value)) {
        throw new Error(`${fieldName} is required`);
    }
    return value;
}

function normalizeNullableString(value) {
    return isNonEmptyString(value) ? value : null;
}

function normalizeFiniteNumber(value, fallback) {
    return Number.isFinite(value) ? value : fallback;
}

function normalizeNullableFiniteNumber(value) {
    return Number.isFinite(value) ? value : null;
}

function normalizePositiveNumber(value, fallback) {
    const normalized = normalizeFiniteNumber(value, fallback);
    return normalized > 0 ? normalized : fallback;
}

function normalizePositiveInteger(value, fallback) {
    const normalized = Math.floor(normalizeFiniteNumber(value, fallback));
    return normalized > 0 ? normalized : fallback;
}

function normalizeNonNegativeNumber(value, fallback) {
    return Math.max(0, normalizeFiniteNumber(value, fallback));
}

export function normalizeNullableNonNegativeNumber(value) {
    return Number.isFinite(value) ? Math.max(0, value) : null;
}

function clampNumber(value, min, max) {
    return Math.max(min, Math.min(max, value));
}

export function isNonEmptyString(value) {
    return typeof value === 'string' && value.trim().length > 0;
}
