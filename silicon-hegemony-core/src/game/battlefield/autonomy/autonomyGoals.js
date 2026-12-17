import { canWorkOnConstruction } from '../../sovereignty/siteConstructionWork.js';
import { WORLD_SITE_KINDS as SITE } from '../../sovereignty/worldSiteCatalog.js';
import { getOperationalSettlementWarehouse, getSettlementCargoEndpoint } from '../logistics/settlementCargo.js';
import { releaseGoalFreightPlan } from '../logistics/goalFreightExecution.js';
import { movementDistanceMetres } from '../unitLocomotion.js';
import { isAvailableForReserveAssault } from '../simulation/battlefieldOrders.js';
import { isHoldingDefensiveLine, isOccupiedGarrisonPost } from '../simulation/garrisonPosts.js';
import { UNIT_ORDER_MODES } from '../battlefieldCatalog.js';
import { FREIGHT_RESOURCE_TYPES, resolveUnreservedStorageCap } from '../../economyResourceCatalog.js';
import { hasMedicalMovementOverride } from '../simulation/medicalWounds.js';
import { AUTONOMY_GOAL_KINDS as KIND, describeAutonomyGoal, isActiveAutonomyGoal,
    readAutonomyGoalCommand, recordAutonomyAttempt, setAutonomyGoalStatus, settlementAutonomyGoal } from './autonomyGoalPolicy.js';
import { AREA_SUPPORT_GOALS, defaultObjectiveBudget, planRegionalGuardLine, readRegionalObjective, REGIONAL_GUARD_GOALS, REGIONAL_WORK_GOALS,
    stepEquipmentObjective, stepRegionalInfrastructure, stepRegionalMovement, stepRegionalSupport } from './regionalObjectives.js';
import { ownsRegionPoint, reconcileDecommissionPlans, stepConstructionObjective, stepDemolitionObjective } from './strategicWorksites.js';
import { RETUNABLE_CIVIL_OUTPUTS, readProductionGoalScope, stepProductionObjective } from './productionObjectives.js';
import { strategicGoalError } from './strategicCommandPolicy.js';
import { goalDeadlineAt, resumableCivicSites, civicProjectPaused } from './civicWorkPolicy.js';

const MAX_ACTIVE_GOALS = 24;
const MAX_FINISHED_GOALS = 8;
const UPDATE_STEPS = 5;
const POST_REACH_METRES = 8;
const WORLD_OBJECTIVE_INTERVAL_SEC = 4;
const RUNTIME_GOAL_RECEIPT_LIMIT = 512;

function validatePolicy(command, goal = {}) {
    const kind = goal.kind ?? command.kind;
    const standing = REGIONAL_GUARD_GOALS.has(kind) || kind === KIND.PRODUCTION_TARGET;
    const priority = command.priority ?? goal.priority ?? 2;
    const deadlineSeconds = command.deadlineSeconds ?? goal.deadlineSeconds ?? (standing ? null : 900);
    const moneyBudget = command.moneyBudget ?? goal.moneyBudget ?? 0;
    const cargoBudget = command.cargoBudget ?? goal.cargoBudget ?? 96;
    const holdSeconds = command.holdSeconds ?? goal.holdSeconds ?? 120;
    const foodTarget = command.foodTarget ?? goal.foodTarget ?? 16;
    if (!Number.isInteger(priority) || priority < 1 || priority > 3
        || (deadlineSeconds != null && (!Number.isInteger(deadlineSeconds) || deadlineSeconds < 5 || deadlineSeconds > 7200))
        || !Number.isInteger(moneyBudget) || moneyBudget < (goal.moneyUsed ?? 0) || moneyBudget > 100_000
        || !Number.isInteger(cargoBudget) || cargoBudget < (goal.cargoUsed ?? 0) || cargoBudget > 100_000
        || !Number.isInteger(holdSeconds) || holdSeconds < 1 || holdSeconds > 7200
        || ((kind === KIND.HOLD_LINE || REGIONAL_GUARD_GOALS.has(kind)) && deadlineSeconds != null && holdSeconds > deadlineSeconds)
        || !Number.isInteger(foodTarget) || foodTarget < 1 || foodTarget > 1_000) return null;
    return { priority, deadlineSeconds, moneyBudget, cargoBudget, holdSeconds, foodTarget };
}

function trimFinished(sim, factionId, state) {
    const completed = [...sim.autonomyGoals.values()].filter(goal => goal.factionId === factionId && !isActiveAutonomyGoal(goal)
        && resumableCivicSites(goal, state?.worldSites?.byId).length === 0);
    for (const old of completed.slice(0, -MAX_FINISHED_GOALS)) sim.autonomyGoals.delete(old.id);
}

function acceptGoal(sim, state, factionId, command) {
    const { kind } = command;
    if (!Object.values(KIND).includes(kind)) return { ok: false, error: '未知目标类型。' };
    let scope;
    if (kind === KIND.RESTORE_SETTLEMENT || kind === KIND.STOCKPILE_TARGET) {
        const territoryId = command.territoryId ?? (command.regionIds?.length === 1 ? command.regionIds[0] : null);
        if (command.regionIds != null && (!Array.isArray(command.regionIds) || command.regionIds.length !== 1 || command.regionIds[0] !== territoryId)) {
            return { ok: false, error: '请选择一个定居点。' };
        }
        const destination = getSettlementCargoEndpoint(state, territoryId);
        if (destination?.territory.owner !== factionId) return { ok: false, error: '请选择己方有定居点的地块。' };
        if (kind === KIND.RESTORE_SETTLEMENT && settlementAutonomyGoal(sim, factionId, territoryId)) {
            return { ok: false, error: '该定居点已有正在执行的后勤目标。' };
        }
        // Restoring a settlement includes its most advanced unfinished project.
        // Choose it locally; a client cannot select a particular site.
        const worksite = kind === KIND.RESTORE_SETTLEMENT && Object.values(state.worldSites?.byId ?? {})
            .filter(site => site?.ownerFactionId === factionId && site.regionId === territoryId
                && site.status === 'constructing' && !civicProjectPaused(sim, site))
            .sort((a, b) => (b.buildProgress ?? 0) - (a.buildProgress ?? 0) || a.id.localeCompare(b.id))[0];
        scope = { territoryId, siteId: worksite?.id ?? null };
        if (kind === KIND.STOCKPILE_TARGET) {
            const { resourceType, stockTarget } = command;
            const cap = resolveUnreservedStorageCap(resourceType, destination.settlement, destination.territory);
            if (!FREIGHT_RESOURCE_TYPES.includes(resourceType) || !Number.isInteger(stockTarget) || stockTarget < 1 || stockTarget > cap) {
                return { ok: false, error: '请指定可运输物资，库存目标须在当前仓容内。' };
            }
            const conflict = [...sim.autonomyGoals.values()].some(goal => isActiveAutonomyGoal(goal)
                && goal.factionId === factionId && goal.territoryId === territoryId
                && (goal.resourceType === resourceType || (resourceType === 'food' && goal.kind === KIND.RESTORE_SETTLEMENT)));
            if (conflict) return { ok: false, error: '该定居点已有相同物资的保障目标。' };
            Object.assign(scope, { resourceType, stockTarget, currentStock: destination.settlement.storage[resourceType] ?? 0 });
        }
    } else {
        scope = readRegionalObjective(sim, state, factionId, command);
        if (scope.error) return { ok: false, error: scope.error };
    }
    const regional = kind !== KIND.RESTORE_SETTLEMENT && kind !== KIND.STOCKPILE_TARGET;
    const policy = validatePolicy({
        ...command,
        moneyBudget: command.moneyBudget ?? defaultObjectiveBudget(state, factionId, command, scope),
        cargoBudget: command.cargoBudget ?? (regional && (REGIONAL_WORK_GOALS.has(kind) || kind === KIND.EQUIPMENT_TARGET) ? 1_000 : 96),
    });
    if (!policy) return { ok: false, error: '目标优先级、时限或预算无效。' };
    const goal = {
        id: `goal_${sim.nextAutonomyGoalId++}`, kind, factionId, ...scope, ...policy,
        status: 'active', reason: 'accepted', createdAtSec: sim.simTimeSec, updatedAtSec: sim.simTimeSec,
        source: command.createdBy === 'player' ? 'player' : 'agent',
        issuer: command.createdBy, requestId: command.requestId, grantRevision: command.grantRevision,
        revision: 1,
        moneyUsed: 0, cargoUsed: 0, attempts: [],
    };
    sim.autonomyGoals.set(goal.id, goal);
    sim.summaryRevision++;
    return { ok: true, goalId: goal.id, goal: describeAutonomyGoal(goal) };
}

// Actor and grant come from the trusted entry point, never the order body.
export function executeAutonomyGoal(sim, state, factionId, input, { actor = 'agent', grantRevision = 0 } = {}) {
    const faction = state.factions?.[factionId];
    if (!state.pixelSandboxEnabled || state.gameStatus === 'finished' || !faction || faction.isDefeated || faction.eliminated || !sim || sim.isRemoteReplica) {
        return { ok: false, error: '当前势力无法在实体沙盘执行目标。' };
    }
    const type = actor === 'player' && input?.type === 'SANDBOX_AUTONOMY_GOAL' ? input.type : 'AUTONOMY_GOAL';
    const error = strategicGoalError({ type, ...input }, type);
    if (error) return { ok: false, error };
    const command = { ...readAutonomyGoalCommand(input), createdBy: actor, grantRevision };
    // Local calls have no transport. Give them an engine-scoped ID; wire
    // producers attach stable request IDs before the first transmission.
    command.requestId ??= command.goalId != null
        ? `local:${command.goalId}:${sim.autonomyGoals.get(command.goalId)?.revision ?? 1}:${command.operation ?? 'set'}`
        : `local:create:${sim.nextAutonomyGoalId}`;
    if (command.requestId != null && (typeof command.requestId !== 'string' || !/^[A-Za-z0-9._:-]{1,120}$/.test(command.requestId))) {
        return { ok: false, error: '请求编号无效。' };
    }
    const key = command.requestId != null ? JSON.stringify([factionId, command.createdBy ?? 'agent', command.requestId]) : null;
    const payload = key ? JSON.stringify(readAutonomyGoalCommand(command)) : null;
    const receipts = sim.autonomyGoalReceipts;
    const previous = key && receipts?.get(key);
    if (previous) return previous.payload === payload ? structuredClone(previous.result)
        : { ok: false, error: '请求编号已用于其他目标或修改。' };
    const result = applyAutonomyGoalCommand(sim, state, factionId, command);
    if (key && receipts && result.ok) {
        receipts.set(key, { payload, result: structuredClone(result) });
        if (receipts.size > RUNTIME_GOAL_RECEIPT_LIMIT) receipts.delete(receipts.keys().next().value);
    }
    return result;
}

function applyAutonomyGoalCommand(sim, state, factionId, command) {
    const operation = command.operation ?? 'set';
    const goal = sim.autonomyGoals.get(command.goalId);
    const resuming = operation === 'resume' && command.createdBy === 'player' && resumableCivicSites(goal, state.worldSites?.byId).length > 0;
    if (command.goalId != null && (goal?.factionId !== factionId || (!isActiveAutonomyGoal(goal) && !resuming)
        || (goal.source === 'player' && command.createdBy !== 'player'))) {
        return { ok: false, error: '目标不存在、已结束或无修改权限。' };
    }
    if (goal && command.createdBy !== 'player' && goal.issuer && goal.issuer !== command.createdBy) {
        return { ok: false, error: '只能修改本指挥来源创建的目标。' };
    }
    if (goal && command.expectedRevision !== (goal.revision ?? 1)) {
        return { ok: false, error: `目标已更新，当前版本 ${goal.revision ?? 1}，请刷新后再提交。`, goal: describeAutonomyGoal(goal) };
    }
    if (resuming) {
        if ([...sim.autonomyGoals.values()].filter(other => other.factionId === factionId && isActiveAutonomyGoal(other)).length >= MAX_ACTIVE_GOALS) {
            return { ok: false, error: '目标容量已满，不能复工。' };
        }
        const pausedFor = Math.max(0, sim.simTimeSec - goal.updatedAtSec);
        if (goal.deadlineSeconds != null) goal.pausedDurationSec = (goal.pausedDurationSec ?? 0) + pausedFor;
        goal.revision = (goal.revision ?? 1) + 1;
        goal.worldRetryAtSec = sim.simTimeSec;
        if (goal.kind === KIND.PRODUCTION_TARGET) {
            goal.productionSamples = [];
            goal.maintaining = false;
            goal.lastSampleMs = state.totalWarSandbox?.economy?.lastTickAtMs ?? -1;
        }
        setAutonomyGoalStatus(sim, goal, 'active', 'construction_resuming');
        return { ok: true, goalId: goal.id, goal: describeAutonomyGoal(goal) };
    }
    if (operation === 'cancel' && goal) {
        goal.revision = (goal.revision ?? 1) + 1;
        finishGoal(sim, state, goal, 'cancelled', 'order_cancelled');
        return { ok: true, goalId: goal.id, goal: describeAutonomyGoal(goal) };
    }
    if (operation !== 'set') return { ok: false, error: '目标操作必须是设置、撤回或恢复可复工的民用工程。' };
    if (goal) {
        if ((command.kind != null && command.kind !== goal.kind) || command.from != null || command.to != null
            || command.forceRatio != null || (command.territoryId != null && command.territoryId !== goal.territoryId)
            || (command.siteId !== undefined && command.siteId !== goal.siteId) || command.regionIds != null
            || command.siteKind != null || command.resourceType != null || command.equipmentKind != null
            || command.outputDelta != null || command.allowNewCapacity != null || command.stockTarget != null) {
            return { ok: false, error: '可调整优先级、时限和预算，调整地点或对象请新建目标。' };
        }
        if (command.count != null && (!Number.isInteger(command.count) || goal.count == null || command.count > 30
            || command.count < Math.max(1, (goal.completedCount ?? 0) + (goal.pendingCount ?? 0)))) {
            return { ok: false, error: '数量不可低于已完成及执行中的数量。' };
        }
        let outputScope = null;
        if (command.targetOutput != null) {
            if (goal.kind !== KIND.PRODUCTION_TARGET || command.createdBy !== 'player'
                || !RETUNABLE_CIVIL_OUTPUTS.includes(goal.resourceType) || !goal.regionIds.every(id => state.territories?.[id]?.owner === factionId)) {
                return { ok:false, error:'只能调整己方既有民生产线的产量目标。' };
            }
            outputScope = readProductionGoalScope(state,{
                resourceType:goal.resourceType, targetOutput:command.targetOutput, allowNewCapacity:goal.allowNewCapacity,
            },goal.regionIds);
            if (!outputScope || outputScope.error) return { ok:false, error:'产量目标必须在允许范围内。' };
        }
        const policy = validatePolicy(command, goal);
        if (!policy) return { ok: false, error: '时限或预算无效，额度不可低于已用额度。' };
        if (outputScope) {
            const keeps = goal.siteIds;
            Object.assign(goal,outputScope,{siteIds:keeps,maintaining:false,worldRetryAtSec:sim.simTimeSec,
                lastSampleMs:state.totalWarSandbox?.economy?.lastTickAtMs ?? -1});
            setAutonomyGoalStatus(sim,goal,'active','measuring_production');
        }
        Object.assign(goal, policy, { updatedAtSec: sim.simTimeSec, revision: (goal.revision ?? 1) + 1 });
        if (command.count != null) goal.count = command.count;
        if (command.createdBy === 'player') Object.assign(goal, { source: 'player', issuer: 'player', grantRevision: 0 });
        sim.summaryRevision++;
        return { ok: true, goalId: goal.id, goal: describeAutonomyGoal(goal) };
    }
    if ([...sim.autonomyGoals.values()].filter(item => item.factionId === factionId && isActiveAutonomyGoal(item)).length >= MAX_ACTIVE_GOALS) {
        return { ok: false, error: `该势力正在执行的目标已达上限（${MAX_ACTIVE_GOALS}）。` };
    }
    return acceptGoal(sim, state, factionId, command);
}

function finishGoal(sim, state, goal, status, reason, deferStateWrites = false) {
    releaseGoalFreightPlan(sim, state, goal, deferStateWrites);
    setAutonomyGoalStatus(sim, goal, status, reason);
    const corps = sim.corpsById.get(goal.corpsId);
    if (corps?.autonomyGoalId === goal.id
        && (isHoldingDefensiveLine(corps) || REGIONAL_GUARD_GOALS.has(goal.kind) || goal.kind === KIND.ASSAULT_REGION)) {
        sim.disperseCorps(corps.id);
    }
    trimFinished(sim, goal.factionId, state);
}

function stepHoldGoal(sim, state, goal, elapsed, deferStateWrites) {
    const regional = REGIONAL_GUARD_GOALS.has(goal.kind);
    if (regional && state.territories?.[goal.territoryId]?.owner !== goal.factionId) {
        finishGoal(sim, state, goal, 'failed', 'region_lost', deferStateWrites);
        return;
    }
    const corps = sim.corpsById.get(goal.corpsId);
    if (corps && (!isHoldingDefensiveLine(corps) || corps.autonomyGoalId !== goal.id || corps.factionId !== goal.factionId)) {
        if (regional) {
            goal.corpsId = null;
            setAutonomyGoalStatus(sim, goal, 'blocked', 'taking_posts');
        } else finishGoal(sim, state, goal, 'cancelled', 'corps_reassigned', deferStateWrites);
        return;
    }
    if (!corps) {
        if (sim.simTimeSec < (goal.retryAtSec ?? 0)) return;
        goal.retryAtSec = sim.simTimeSec + 3;
        if (regional) goal.line = planRegionalGuardLine(state, goal);
        if (!goal.line) {
            setAutonomyGoalStatus(sim, goal, 'blocked', 'no_regional_posts');
            return;
        }
        const result = sim.issueGarrisonLineOrder(state, goal.factionId, ...goal.line[0], ...goal.line[1], {
            forceRatio: goal.forceRatio ?? (goal.kind === KIND.PATROL_REGION ? 0.24 : 0.35),
            acceptCandidate: unit => isAvailableForReserveAssault(sim, unit),
            keepReserve: true,
            acceptPost: regional ? (x, y) => ownsRegionPoint(state, goal.factionId, goal.territoryId, x, y) : null,
        });
        if (!result.ok) {
            recordAutonomyAttempt(sim, goal, 'assign_guard', 'no_reserves_or_route');
            setAutonomyGoalStatus(sim, goal, 'blocked', 'no_reserves_or_route');
            return;
        }
        goal.corpsId = result.corpsId;
        const assigned = sim.corpsById.get(goal.corpsId);
        assigned.autonomyGoalId = goal.id;
        if (goal.kind === KIND.PATROL_REGION) assigned.orderType = 'patrol';
        recordAutonomyAttempt(sim, goal, 'assign_guard', 'assigned', goal.corpsId);
        setAutonomyGoalStatus(sim, goal, 'active', 'taking_posts');
        return;
    }
    const posts = corps.defense.posts;
    goal.mannedPosts = posts.filter(post => [post, post.relief].some(candidate => {
        if (!candidate || !isOccupiedGarrisonPost(sim, corps, candidate)) return false;
        const unit = candidate.unitIndex;
        return sim.embarkedFerryId[unit] < 0 && sim.orderMode[unit] !== UNIT_ORDER_MODES.ROUTING
            && !hasMedicalMovementOverride(sim, unit) && movementDistanceMetres(sim.x[unit] - post.x, sim.y[unit] - post.y) <= POST_REACH_METRES;
    })).length;
    goal.requiredPosts = Math.max(1, Math.ceil(posts.length * 0.6));
    const holding = goal.mannedPosts >= goal.requiredPosts;
    goal.heldSeconds = holding ? Math.min(goal.holdSeconds, (goal.heldSeconds ?? 0) + elapsed) : (goal.heldSeconds ?? 0);
    if (!regional && goal.heldSeconds >= goal.holdSeconds) finishGoal(sim, state, goal, 'completed', 'line_held', deferStateWrites);
    else setAutonomyGoalStatus(sim, goal, holding ? 'active' : 'blocked', holding
        ? (regional && goal.heldSeconds >= goal.holdSeconds ? 'region_guarded' : 'line_manned') : 'taking_posts');
}

function stepSettlementGoal(sim, state, goal, deferStateWrites) {
    const endpoint = getSettlementCargoEndpoint(state, goal.territoryId);
    if (endpoint?.territory.owner !== goal.factionId) {
        finishGoal(sim, state, goal, 'failed', 'settlement_lost', deferStateWrites);
        return;
    }
    if (goal.kind === KIND.STOCKPILE_TARGET) {
        goal.currentStock = endpoint.settlement.storage[goal.resourceType] ?? 0;
        if (goal.currentStock >= goal.stockTarget) finishGoal(sim, state, goal, 'completed', 'stockpile_reached', deferStateWrites);
        else setAutonomyGoalStatus(sim, goal, goal.dispatchIssue ? 'blocked' : 'active', goal.dispatchIssue ?? 'waiting_stockpile');
        return;
    }
    const site = goal.siteId ? state.worldSites?.byId?.[goal.siteId] : null;
    if (goal.siteId && (site?.ownerFactionId !== goal.factionId || site.status === 'ruined')) {
        finishGoal(sim, state, goal, 'failed', 'worksite_lost', deferStateWrites);
        return;
    }
    goal.foodStock = endpoint.settlement.storage.food ?? 0;
    const foodReady = goal.foodStock >= goal.foodTarget && (
        (sim.settlementShipmentHistory[goal.factionId] ?? []).some(shipment =>
            shipment.targetTerritory === goal.territoryId && shipment.settledAtSec >= goal.createdAtSec && shipment.deliveredCargo.food > 0)
        || Object.values(state.worldSites?.byId ?? {}).some(receiver => receiver.regionId === goal.territoryId
            && (receiver.kind === SITE.CITY || receiver.kind === SITE.GRANARY || receiver.kind === SITE.SUPPLY_DEPOT)
            && getOperationalSettlementWarehouse(state, receiver.id, goal.factionId, { territoryId: goal.territoryId }))
    );
    goal.constructionProgress = site?.buildProgress ?? null;
    if (foodReady && (!site || site.status === 'operational')) finishGoal(sim, state, goal, 'completed', 'settlement_restored', deferStateWrites);
    else if (goal.dispatchIssue && goal.cargoUsed >= goal.cargoBudget) setAutonomyGoalStatus(sim, goal, 'blocked', 'cargo_budget_exhausted');
    else if (!foodReady) setAutonomyGoalStatus(sim, goal, 'blocked', goal.dispatchIssue ?? 'waiting_food');
    else {
        const ready = site?.status === 'constructing' && canWorkOnConstruction(site);
        const working = ready && Number.isFinite(site.constructionLastWorkSec) && sim.simTimeSec - site.constructionLastWorkSec < 5;
        setAutonomyGoalStatus(sim, goal, working ? 'active' : 'blocked',
            working ? 'construction_resuming' : ready ? 'waiting_workers' : goal.dispatchIssue ?? 'waiting_construction_materials');
    }
}

export function stepAutonomyGoals(sim, state, dt, deferStateWrites = false) {
    if (!sim.autonomyGoals.size) return;
    for (const goal of sim.autonomyGoals.values()) {
        if (!isActiveAutonomyGoal(goal) || (sim.stepCount + Number(goal.id.slice(5))) % UPDATE_STEPS !== 0) continue;
        if (!state.factions?.[goal.factionId] || state.factions[goal.factionId].isDefeated || state.factions[goal.factionId].eliminated) {
            finishGoal(sim, state, goal, 'failed', 'faction_lost', deferStateWrites);
        } else if (goal.deadlineSeconds != null && sim.simTimeSec >= goalDeadlineAt(goal)) {
            const achieved = (REGIONAL_GUARD_GOALS.has(goal.kind) && goal.heldSeconds >= goal.holdSeconds) || goal.maintaining;
            finishGoal(sim, state, goal, achieved ? 'completed' : 'failed', achieved ? 'objective_term_completed' : 'deadline_reached', deferStateWrites);
        } else if (goal.kind === KIND.HOLD_LINE || REGIONAL_GUARD_GOALS.has(goal.kind)) {
            stepHoldGoal(sim, state, goal, dt * UPDATE_STEPS, deferStateWrites);
        } else if (goal.kind === KIND.RESTORE_SETTLEMENT || goal.kind === KIND.STOCKPILE_TARGET) {
            stepSettlementGoal(sim, state, goal, deferStateWrites);
        }
    }
}

// This phase commits site and inventory changes from the authoritative world tick.
export function stepStrategicWorldObjectives(sim, state) {
    if (!sim.autonomyGoals.size || sim.isRemoteReplica) return false;
    const startRevision = state.worldSites?.structureRevision;
    reconcileDecommissionPlans(sim, state);
    const due = [...sim.autonomyGoals.values()].filter(goal => isActiveAutonomyGoal(goal)
        && goal.regionIds && !REGIONAL_GUARD_GOALS.has(goal.kind) && sim.simTimeSec >= (goal.worldRetryAtSec ?? 0))
        .sort((a, b) => b.priority - a.priority || a.createdAtSec - b.createdAtSec);
    for (const goal of due) {
        goal.worldRetryAtSec = sim.simTimeSec + WORLD_OBJECTIVE_INTERVAL_SEC;
        let result;
        if (goal.kind === KIND.ASSAULT_REGION || goal.kind === KIND.WITHDRAW_REGION) result = stepRegionalMovement(sim, state, goal);
        else if (AREA_SUPPORT_GOALS.has(goal.kind)) result = stepRegionalSupport(sim, state, goal);
        else if (goal.kind === KIND.FOUND_SETTLEMENT) result = stepRegionalInfrastructure(sim, state, goal);
        else if (!goal.regionIds.some(id => state.territories?.[id]?.owner === goal.factionId)) result = ['failed', 'region_lost'];
        else if (goal.kind === KIND.DEMOLISH_STRUCTURES) result = stepDemolitionObjective(sim, state, goal);
        else if (REGIONAL_WORK_GOALS.has(goal.kind)) result = stepConstructionObjective(sim, state, goal);
        else if (goal.kind === KIND.PRODUCTION_TARGET) result = stepProductionObjective(sim, state, goal);
        else if (goal.kind === KIND.EQUIPMENT_TARGET) result = stepEquipmentObjective(sim, state, goal);
        else if (goal.kind === KIND.CONNECT_RAIL) result = stepRegionalInfrastructure(sim, state, goal);
        if (!result) continue;
        if (result[0] === 'completed' || result[0] === 'failed') finishGoal(sim, state, goal, ...result);
        else setAutonomyGoalStatus(sim, goal, ...result);
    }
    return state.worldSites?.structureRevision !== startRevision;
}
