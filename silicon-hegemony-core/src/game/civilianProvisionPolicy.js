import { RESOURCE_TYPES as R } from './economyResourceCatalog.js';
import { PRODUCTION_LINE_TYPES as LINE } from './productionLineCatalog.js';

const ESSENTIAL = [R.FOOD, R.MEDICINE];
const BUFFER_FLOOR = { [R.FOOD]: 12, [R.MEDICINE]: 4 };
const PRODUCT = { [R.FOOD]: LINE.FOOD_PROCESSING, [R.MEDICINE]: LINE.MEDICAL_SUPPLY };

export function essentialReserve(resource, demand = 0) {
    return ESSENTIAL.includes(resource) ? Math.max(BUFFER_FLOOR[resource], Math.ceil(Math.max(0, demand) * 2)) : 0;
}

export function civilianInputOrder(state, stockpile, demand) {
    if (!state?.pixelSandboxEnabled || !demand) return [];
    const essential = ESSENTIAL.filter(resource => demand[resource] > 0
        && (stockpile[resource] ?? 0) < essentialReserve(resource, demand[resource]));
    return essential.length ? [LINE.POWER_GRID, ...essential.map(resource => PRODUCT[resource])] : [];
}

// Count measured cycles, never planner invocations. Read the line actually run,
// not a hypothetical yield from the grain stock.
export function nextFullMillCycles(previous, provision, line, stock) {
    const limits = line?.schedulingLimits;
    // A short-term city shift consumes actual parts and helps this ration
    // period, but does not add a permanent slot or replace granary planning.
    const reserve = line?.civicGranary?.cityReserve === 1 ? line.civicGranary : null;
    const slottedFood = (line?.output?.food ?? 0) - (reserve?.food ?? 0);
    const slottedGrain = (line?.inputConsumed?.grain ?? 0) - (reserve?.grain ?? 0);
    const missingBaseInput = limits?.missingInputs?.some(entry => !reserve || entry.resource !== R.MACHINE_PARTS);
    if (!(provision?.requested > slottedFood + .05)
        || !(line?.slots > 0 && line.civilUtilizedSlots >= line.slots - .001)
        || !(slottedGrain > .001 && slottedFood > .001)
        || !(stock.grain >= provision.requested && stock.food < 2 * provision.requested)
        || limits?.storage || limits?.objective || limits?.research || missingBaseInput) return 0;
    return Math.min(9, (Number.isInteger(previous) && previous >= 0 ? previous : 0) + 1);
}

export function describeCivilianProvision(stockpile, demand, consumed, prioritizedLines) {
    return Object.fromEntries(ESSENTIAL.map(resource => {
        const needed = Math.round((demand[resource] ?? 0) * 1000) / 1000;
        const used = Math.min(needed, consumed[resource] ?? 0);
        return [resource, { requested: needed, used, unmet: Math.round((needed - used) * 1000) / 1000,
            reserve: essentialReserve(resource, needed), stock: stockpile[resource] ?? 0,
            productionPrioritized: prioritizedLines.includes(PRODUCT[resource]) }];
    }));
}
