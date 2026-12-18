import { RESOURCE_TYPES as R, RESOURCE_TYPE_VALUES } from '../../economyResourceCatalog.js';
import { WORLD_SITE_KINDS as SITE } from '../../sovereignty/worldSiteCatalog.js';
import { getSettlementCargoEndpoint } from '../logistics/settlementCargo.js';
import { AUTONOMY_GOAL_KINDS as GOAL, isActiveAutonomyGoal, setAutonomyGoalStatus } from './autonomyGoalPolicy.js';
import { compareCivicGoals, goalDeadlineAt } from './civicWorkPolicy.js';
import { openObjectiveWorksite } from './strategicWorksites.js';

export const PRODUCTION_WINDOW_CYCLES = 3;
export const STRATEGIC_PRODUCTION_RESOURCES = RESOURCE_TYPE_VALUES;
export const RETUNABLE_CIVIL_OUTPUTS = Object.freeze([R.FOOD,R.GRAIN,R.MEDICINE,R.POWER,R.FUEL,R.WOOD,
    R.METAL,R.MASONRY,R.INDUSTRIAL_MATERIALS,R.MACHINE_PARTS,R.CHIPS,R.COMPUTE]);

const SITE_BY_OUTPUT = Object.freeze({
    [R.FOOD]: SITE.FARMSTEAD, [R.GRAIN]: SITE.FARMSTEAD, [R.LOGS]: SITE.FORESTRY_CAMP, [R.ORE]: SITE.ORE_MINE,
    [R.STONE]: SITE.QUARRY, [R.COAL]: SITE.COAL_MINE, [R.CRUDE_OIL]: SITE.OIL_WELL,
    [R.WOOD]: SITE.SAWMILL, [R.METAL]: SITE.SMELTER, [R.FUEL]: SITE.REFINERY,
    [R.MASONRY]: SITE.MASONRY_KILN, [R.INDUSTRIAL_MATERIALS]: SITE.CIVILIAN_FACTORY,
    [R.MACHINE_PARTS]: SITE.MACHINE_WORKS, [R.INFANTRY_EQUIPMENT]: SITE.MILITARY_FACTORY,
    [R.BULLET_AMMUNITION]: SITE.MILITARY_FACTORY, [R.SHELL_AMMUNITION]: SITE.MILITARY_FACTORY,
    [R.MISSILE_AMMUNITION]: SITE.MILITARY_FACTORY, [R.PELLET_AMMUNITION]: SITE.MILITARY_FACTORY,
    [R.ARROW_AMMUNITION]: SITE.CITY, [R.JAVELIN_AMMUNITION]: SITE.CITY, [R.STONE_AMMUNITION]: SITE.CITY, [R.MEDICINE]: SITE.HOSPITAL,
    [R.CHIPS]: SITE.SERVER_NODE, [R.COMPUTE]: SITE.SERVER_NODE,
});

const round = value => Math.round(value * 100) / 100;

export function allowGrainHarvest(sim, state, factionId, territoryId, amount) {
    const goal = [...(sim.autonomyGoals?.values() ?? [])].filter(item => item.kind === GOAL.PRODUCTION_TARGET && item.resourceType === R.GRAIN
        && item.factionId === factionId && item.regionIds.includes(territoryId)
        && isActiveAutonomyGoal(item) && sim.simTimeSec < goalDeadlineAt(item)).sort(compareCivicGoals)[0];
    if (goal?.mode !== 'reduce') return true;
    const cycle = state.totalWarSandbox?.economy?.lastTickAtMs ?? 0;
    if (goal.grainCycle !== cycle) {
        goal.grainCycle = cycle;
        goal.grainScheduled = 0;
    }
    if (goal.grainScheduled + amount > goal.targetOutput) return false;
    goal.grainScheduled += amount;
    return true;
}

export function readProductionGoalScope(state, command, regionIds) {
    const resourceType = command.resourceType;
    if (!STRATEGIC_PRODUCTION_RESOURCES.includes(resourceType) || (command.targetOutput == null) === (command.outputDelta == null)
        || (command.allowNewCapacity != null && typeof command.allowNewCapacity !== 'boolean')) return null;
    const rows = regionIds.map(id => {
        const endpoint = getSettlementCargoEndpoint(state, id);
        const summary = state.totalWarSandbox.economy?.bySettlementId?.[endpoint?.settlement?.id];
        return summary?.producedHistory ?? [];
    });
    if (command.outputDelta != null && rows.some(history => history.length < PRODUCTION_WINDOW_CYCLES)) {
        return { error: '需要三个已结算经济周期才能设定相对增减量。可先下达绝对产量。' };
    }
    const baselines = rows.map(history => history.reduce((sum, tick) => sum + (tick[resourceType] ?? 0), 0)
        / Math.max(1, history.length));
    const baselineOutput = round(baselines.reduce((sum, output) => sum + output, 0));
    const targetOutput = command.targetOutput ?? baselineOutput + command.outputDelta;
    if (!Number.isFinite(targetOutput) || targetOutput < 0 || targetOutput > 100_000
        || (command.outputDelta != null && !Number.isFinite(command.outputDelta))) return null;
    return {
        resourceType, baselineOutput, targetOutput: round(targetOutput), observedOutput: baselineOutput,
        baselines, mode: targetOutput < baselineOutput || targetOutput === 0 ? 'reduce' : 'increase',
        baselineAtMs: state.totalWarSandbox.economy?.lastTickAtMs ?? null,
        allowNewCapacity: command.allowNewCapacity === true, productionSamples: [], siteIds: [],
    };
}

export function indexProductionObjectives(state, sim) {
    const policies = new Map();
    for (const goal of [...(sim?.autonomyGoals?.values() ?? [])].sort(compareCivicGoals)) {
        if (!isActiveAutonomyGoal(goal) || goal.kind !== GOAL.PRODUCTION_TARGET
            || sim.simTimeSec >= goalDeadlineAt(goal)) continue;
        const owned = goal.regionIds.filter(id => state.territories[id]?.owner === goal.factionId);
        if (!owned.length) continue;
        const selectedBaselines = owned.map(id => goal.baselines[goal.regionIds.indexOf(id)]);
        const observed = selectedBaselines.reduce((total, n) => total + n, 0);
        owned.forEach((id, i) => {
            const old = selectedBaselines[i];
            const portion = observed > 0 ? old / observed : 1 / owned.length;
            const policy = policies.get(id) ?? {};
            if (policy[goal.resourceType]) return;
            policy[goal.resourceType] = {
                cap: goal.mode === 'reduce' ? goal.targetOutput * portion : Infinity,
                boost: goal.mode === 'increase' ? 1 + Math.min(4, Math.max(0, goal.targetOutput / Math.max(1, observed) - 1)) : 1,
            };
            policies.set(id, policy);
        });
    }
    return policies;
}

export function observeProductionObjectives(sim, state, summaries, tickMs) {
    if (!sim?.autonomyGoals?.size) return;
    const byRegion = new Map(summaries.map(summary => [summary.territoryId, summary]));
    for (const goal of sim.autonomyGoals.values()) {
        if (goal.kind !== GOAL.PRODUCTION_TARGET || !isActiveAutonomyGoal(goal) || tickMs <= (goal.lastSampleMs ?? -1)) continue;
        const quantity = goal.regionIds.reduce((sum, id) => {
            const row = byRegion.get(id);
            return sum + (row?.factionId === goal.factionId ? row.producedHistory.at(-1)?.[goal.resourceType] ?? 0 : 0);
        }, 0);
        goal.productionSamples.push(round(quantity));
        if (goal.productionSamples.length > PRODUCTION_WINDOW_CYCLES) goal.productionSamples.shift();
        goal.lastSampleMs = tickMs;
        goal.observedOutput = round(goal.productionSamples.reduce((sum, n) => sum + n, 0) / goal.productionSamples.length);
        const tolerance = 0.03;
        goal.maintaining = goal.productionSamples.length === PRODUCTION_WINDOW_CYCLES && goal.productionSamples.every(n => (
            goal.mode === 'reduce' ? n <= goal.targetOutput + tolerance : n >= goal.targetOutput - tolerance
        ));
        const runningTrial = goal.productionSamples.length < PRODUCTION_WINDOW_CYCLES;
        const hasProject = goal.siteIds.some(id => state.worldSites?.byId?.[id]?.status === 'constructing');
        setAutonomyGoalStatus(sim, goal, goal.maintaining || runningTrial || hasProject ? 'active' : 'blocked',
            goal.maintaining ? 'production_maintained' : runningTrial ? 'measuring_production'
                : hasProject ? 'building_capacity' : 'production_shortfall');
        sim.summaryRevision++;
    }
}

export function stepProductionObjective(sim, state, goal) {
    if (goal.maintaining || goal.mode !== 'increase' || !goal.allowNewCapacity
        || goal.productionSamples.length < PRODUCTION_WINDOW_CYCLES) return null;
    const producer = SITE_BY_OUTPUT[goal.resourceType];
    if (!producer) return ['blocked', 'no_expansion_available'];
    const sites = state.worldSites?.byId ?? {};
    if (goal.siteIds.some(id => sites[id]?.status === 'constructing' && sites[id].ownerFactionId === goal.factionId)) {
        return ['active', 'building_capacity'];
    }
    const finishedAt = goal.siteIds.reduce((latest, id) => Math.max(latest, sites[id]?.updatedAtMs ?? sites[id]?.builtAtMs ?? 0), 0);
    if (finishedAt && (goal.lastSampleMs ?? 0) < finishedAt + 30_000) return ['active', 'measuring_production'];
    const failure = openObjectiveWorksite(sim, state, goal, producer, goal.regionIds);
    return failure ? ['blocked', failure] : ['active', 'building_capacity'];
}
