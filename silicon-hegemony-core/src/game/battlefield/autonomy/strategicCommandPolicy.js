import { CIVILIAN_TECH_IDS } from '../../technologyCatalog.js';
import { CIVIC_PRODUCTION_FOCUS_VALUES } from '../../productionFocusSystem.js';
import { ACTION_TYPES as A } from '../../constants.js';
import { AUTONOMY_GOAL_KINDS as GOAL } from './autonomyGoalPolicy.js';

export const STRATEGIC_COMMAND_VERSION = 1;
export const STRATEGIC_COMMAND_REQUIRED = '当前对局仅接收战略目标和势力政策，请通过地域、目标值和预算下令。';

// The mode is authoritative. A missing, stale or caller-supplied wire version
// must never turn an old save / a direct engine entry back into a tactical game.
export function usesStrategicCommand(state) {
    return Boolean(state?.pixelSandboxEnabled);
}

export function enableStrategicCommand(state) {
    if (usesStrategicCommand(state) && state.strategicCommandVersion !== STRATEGIC_COMMAND_VERSION) {
        state.strategicCommandVersion = STRATEGIC_COMMAND_VERSION;
    }
    return state;
}

// Only policies with real operation handlers can go through the old job queue.
// Staff grants, preflight plans and event choices are immediate player actions.
const TARGET = ['target_faction_id', 'to_faction_id', 'targetFactionId'];
const OPERATION_FIELDS = new Map([
    [A.DECLARE_WAR, TARGET], [A.PROPOSE_CEASEFIRE, TARGET], [A.PROPOSE_ALLIANCE, TARGET],
    [A.PROPOSE_NON_AGGRESSION_PACT, TARGET], [A.PROPOSE_TRADE_AGREEMENT, TARGET],
    [A.RESEARCH_TECHNOLOGY, ['technologyId', 'technology_id']], [A.RESEARCH_ATTACK, []],
    [A.CHOOSE_DOCTRINE, ['doctrine', 'doctrineId', 'doctrineName', 'strategy']],
    [A.RESEARCH_DOCTRINE, []], [A.SET_TAX_RATE, ['rate']],
]);
const POLICY_FIELDS = new Map([
    ...OPERATION_FIELDS,
    [A.RESPOND_DIPLOMACY, ['from_faction_id', 'fromFactionId', 'proposal_type', 'proposalType', 'response']],
    [A.SEND_DIPLOMATIC_CABLE, ['to_faction_ids', 'toFactionIds', 'to_faction_id', 'subject', 'message',
        'stance', 'reply_to_id', 'replyToId']],
    [A.CONFIGURE_THEATER_STAFF, ['enabled', 'posture', 'directive', 'managed_territory_ids',
        'managedTerritoryIds', 'endpointPlanScopes']],
    [A.APPLY_FACTION_PLAN, ['selection', 'endpoint']],
    [A.RESOLVE_THEATER_EVENT, ['event_id', 'eventId', 'option_id', 'optionId']],
    [A.SANDBOX_SELECT_ERA_PLAN, ['plan_id', 'planId']],
]);
const LIST_FIELDS = new Set(['regionIds', 'managed_territory_ids', 'managedTerritoryIds', 'endpointPlanScopes',
    'to_faction_ids', 'toFactionIds']);
const PLAN_FIELDS = ['factionId', 'sessionId', 'issuedAtMs', 'expiresAtMs', 'endpointGrantRevision',
    'optionId', 'order', 'reasoningSummary'];
const GOAL_FIELDS = ['type', 'intentId', 'reason', 'requestId', 'operation', 'goalId', 'expectedRevision',
    'kind', 'priority', 'deadlineSeconds', 'moneyBudget', 'cargoBudget'];
const KIND_FIELDS = new Map([
    [GOAL.BUILD_STRUCTURES, ['siteKind', 'count']], [GOAL.FORTIFY_REGION, ['siteKind', 'count']],
    [GOAL.DEMOLISH_STRUCTURES, ['siteKind', 'count']], [GOAL.EQUIPMENT_TARGET, ['equipmentKind', 'count']],
    [GOAL.RESTORE_SETTLEMENT, ['foodTarget']], [GOAL.STOCKPILE_TARGET, ['stockTarget', 'resourceType']],
    [GOAL.PRODUCTION_TARGET, ['resourceType', 'targetOutput', 'outputDelta', 'allowNewCapacity']],
    [GOAL.HOLD_REGION, ['holdSeconds']], [GOAL.PATROL_REGION, ['holdSeconds']],
    [GOAL.ASSAULT_REGION, []], [GOAL.WITHDRAW_REGION, []], [GOAL.FOUND_SETTLEMENT, []],
    [GOAL.CONNECT_RAIL, []], [GOAL.AIR_PATROL_REGION, []], [GOAL.NAVAL_PATROL_REGION, []], [GOAL.RECON_REGION, []],
]);

function fieldError(command, fields) {
    if (!command || typeof command !== 'object' || Array.isArray(command)) return STRATEGIC_COMMAND_REQUIRED;
    for (const [key, value] of Object.entries(command)) {
        if (value === undefined) continue;
        if (!fields.includes(key)) return `战略指挥不接受字段 ${key}。`;
        if (LIST_FIELDS.has(key)) {
            if (!Array.isArray(value) || value.some(item => typeof item !== 'string' || !item.trim())) {
                return `字段 ${key} 必须是标识符列表。`;
            }
        } else if (key === 'selection') {
            const error = fieldError(value, PLAN_FIELDS);
            if (error) return error;
        } else if (key === 'order' && value != null) {
            const error = strategicGoalError(value);
            if (error) return error;
        } else if (value != null && typeof value === 'object') return `字段 ${key} 不接受嵌套指令。`;
    }
    return null;
}

export function isStrategicFactionPolicy(action) {
    return POLICY_FIELDS.has(action?.type);
}

export function strategicOperationError(action) {
    const fields = OPERATION_FIELDS.get(action?.type);
    return fields ? fieldError(action, ['type', ...fields]) : STRATEGIC_COMMAND_REQUIRED;
}

// Validate the original payload, before adapters discard coordinates, identity
// claims, nested commands or optional switches. The engine supplies the actor.
export function strategicGoalError(action, type = 'AUTONOMY_GOAL') {
    if (action?.type !== type) return STRATEGIC_COMMAND_REQUIRED;
    if (action.goalId != null) {
        if (typeof action.goalId !== 'string' || !action.goalId) return '目标编号无效。';
        if (!Number.isInteger(action.expectedRevision) || action.expectedRevision < 1) return '修改或撤回目标需要当前版本 expectedRevision。';
        const allowed = action.operation === 'cancel' || action.operation === 'resume'
            ? ['type', 'intentId', 'reason', 'requestId', 'operation', 'goalId', 'expectedRevision']
            : [...GOAL_FIELDS, 'count', 'holdSeconds', 'foodTarget', 'targetOutput'];
        return fieldError(action, allowed);
    }
    const fields = KIND_FIELDS.get(action.kind);
    if (!fields) return `不支持的战略目标 kind：${String(action.kind)}。请按区域下达目标。`;
    if (action.expectedRevision != null || action.operation === 'cancel' || action.operation === 'resume') return '修改或撤回目标需要 goalId。';
    return fieldError(action, [...GOAL_FIELDS, 'territoryId', 'regionIds', ...fields]);
}

export function isStrategicGoalInput(action, type = 'AUTONOMY_GOAL') {
    return !strategicGoalError(action, type);
}

export function strategicPlayerActionError(action) {
    if (action?.type === A.SANDBOX_AUTONOMY_GOAL) return strategicGoalError(action, A.SANDBOX_AUTONOMY_GOAL);
    if (action?.type === A.SANDBOX_USE_SMOKE_ITEM) {
        return fieldError(action, ['type', 'territory_id', 'expectedRevision'])
            || (typeof action.territory_id === 'string' && action.territory_id.trim()
                && Number.isSafeInteger(action.expectedRevision) && action.expectedRevision >= 0
                ? null : '请选择己方地区，并刷新道具状态。');
    }
    if (action?.type===A.SANDBOX_CIVIC_SHUTTLE) {
        return fieldError(action,['type','origin_site_id','destination_site_id','withAssistant','requestId']);
    }
    if (action?.type===A.SANDBOX_SET_CIVIC_TRADE) {
        return fieldError(action,['type','target_faction_id','mode','expectedRevision']);
    }
    if (action?.type===A.SANDBOX_SET_CIVIL_FACTORY_MODE) {
        return fieldError(action,['type','site_id','mode','expectedRevision']);
    }
    if (action?.type === A.SANDBOX_SET_CIVIC_PRODUCTION_FOCUS) {
        return fieldError(action, ['type','territory_id','focus_preset'])
            || (typeof action.territory_id === 'string' && action.territory_id.trim()
                && CIVIC_PRODUCTION_FOCUS_VALUES.includes(action.focus_preset) ? null : '须选择目标地区及民用生产取向。');
    }
    if (action?.type === A.SANDBOX_SELECT_CIVILIAN_TECH) {
        return fieldError(action, ['type','technology_id'])
            || (CIVILIAN_TECH_IDS.includes(action.technology_id) ? null : '请选择可用的民生科研节点。');
    }
    if (action?.type === A.USE_BOARD_PIECE_CHARGE || action?.type === A.RESUPPLY_BOARD_PIECE_CHARGE) {
        return fieldError(action, ['type', 'unit_id', 'territory_id', 'produced_at_ms', 'charge_version'])
            || (Number.isFinite(action.produced_at_ms) && action.produced_at_ms >= 0
                && Number.isSafeInteger(action.charge_version) && action.charge_version >= 0
                && typeof action.unit_id === 'string' && action.unit_id.trim()
                && typeof action.territory_id === 'string' && action.territory_id.trim()
                ? null : '请选择己方地区中的单位。');
    }
    const fields = POLICY_FIELDS.get(action?.type);
    return fields ? fieldError(action, ['type', ...fields]) : STRATEGIC_COMMAND_REQUIRED;
}

export function isStrategicPlayerAction(action) {
    return !strategicPlayerActionError(action);
}
