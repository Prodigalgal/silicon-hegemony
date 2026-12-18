/**
 * @file economyResourceCatalog.js
 * @description Modern economy resource catalog used by settlements, production, logistics, and future tech systems.
 */

export const RESOURCE_TYPES = Object.freeze({
    FOOD: 'food',
    GRAIN: 'grain',
    POWER: 'power',
    FUEL: 'fuel',
    METAL: 'metal',
    WOOD: 'wood',
    LOGS: 'logs',
    ORE: 'ore',
    STONE: 'stone',
    CRUDE_OIL: 'crude_oil',
    COAL: 'coal',
    MASONRY: 'masonry',
    MACHINE_PARTS: 'machine_parts',
    INFANTRY_EQUIPMENT: 'infantry_equipment',
    INDUSTRIAL_MATERIALS: 'industrial_materials',
    // Not an inventory SKU. Kept as an identifier for retired callers until all branches are joined.
    AMMUNITION: 'ammunition',
    BULLET_AMMUNITION: 'bullet_ammunition',
    SHELL_AMMUNITION: 'shell_ammunition',
    MISSILE_AMMUNITION: 'missile_ammunition',
    EARLY_AMMUNITION: 'early_ammunition',
    MEDICINE: 'medicine',
    CHIPS: 'chips',
    COMPUTE: 'compute',
});

export const AMMUNITION_RESOURCE_TYPES = Object.freeze([
    RESOURCE_TYPES.BULLET_AMMUNITION, RESOURCE_TYPES.SHELL_AMMUNITION, RESOURCE_TYPES.MISSILE_AMMUNITION,
    RESOURCE_TYPES.EARLY_AMMUNITION,
]);

export function isAmmunitionResource(resource) {
    return AMMUNITION_RESOURCE_TYPES.includes(resource);
}

// Stock and workshop slots are game-economy budgets, never interchangeable inventory.
// Separate early budgets keep modern game items out of pre-modern production.
const AMMO_SHARES = Object.freeze([
    Object.freeze([0, 0, 0, 1]), Object.freeze([0.7, 0.3, 0, 0]), Object.freeze([0.5, 0.3, 0.2, 0]),
]);

export function ammunitionBudgetShares(eraIndex = 3) {
    return AMMO_SHARES[eraIndex < 2 ? 0 : eraIndex < 3 ? 1 : 2];
}

// Distribute in integer ledger ticks. Use rounded cumulative boundaries so credits
// always add up to the one budget, even when a new town starts with only one unit.
export function divideAmmunitionBudget(value, eraIndex = 3, digits = 2) {
    const scale = 10 ** digits;
    const ticks = Math.round(Math.max(0, Number(value) || 0) * scale);
    const shares = ammunitionBudgetShares(eraIndex);
    let allocated = 0;
    let fraction = 0;
    return Object.fromEntries(AMMUNITION_RESOURCE_TYPES.map((resource, i) => {
        fraction += shares[i];
        const end = i === shares.length - 1 ? ticks : Math.round(ticks * fraction);
        const amount = (end - allocated) / scale;
        allocated = end;
        return [resource, amount];
    }));
}

export const RESOURCE_PROFILES = Object.freeze({
    [RESOURCE_TYPES.FOOD]: Object.freeze({
        id: RESOURCE_TYPES.FOOD,
        labelKey: 'resources.food',
        category: 'civilian',
        defaultStorageCap: 600,
        shortageThreshold: 0.2,
    }),
    [RESOURCE_TYPES.GRAIN]: Object.freeze({
        id: RESOURCE_TYPES.GRAIN, labelKey: 'resources.grain', category: 'raw',
        defaultStorageCap: 480, shortageThreshold: 0.20,
    }),
    [RESOURCE_TYPES.POWER]: Object.freeze({
        id: RESOURCE_TYPES.POWER,
        labelKey: 'resources.power',
        category: 'infrastructure',
        defaultStorageCap: 260,
        shortageThreshold: 0.15,
    }),
    [RESOURCE_TYPES.FUEL]: Object.freeze({
        id: RESOURCE_TYPES.FUEL,
        labelKey: 'resources.fuel',
        category: 'logistics',
        defaultStorageCap: 360,
        shortageThreshold: 0.2,
    }),
    [RESOURCE_TYPES.METAL]: Object.freeze({
        id: RESOURCE_TYPES.METAL,
        labelKey: 'resources.metal',
        category: 'industry',
        defaultStorageCap: 440,
        shortageThreshold: 0.2,
    }),
    [RESOURCE_TYPES.WOOD]: Object.freeze({
        id: RESOURCE_TYPES.WOOD,
        labelKey: 'resources.wood',
        category: 'industry',
        defaultStorageCap: 360,
        shortageThreshold: 0.2,
    }),
    [RESOURCE_TYPES.LOGS]: Object.freeze({ id: RESOURCE_TYPES.LOGS, labelKey: 'resources.logs', category: 'raw', defaultStorageCap: 420, shortageThreshold: 0.20 }),
    [RESOURCE_TYPES.ORE]: Object.freeze({ id: RESOURCE_TYPES.ORE, labelKey: 'resources.ore', category: 'raw', defaultStorageCap: 520, shortageThreshold: 0.20 }),
    [RESOURCE_TYPES.STONE]: Object.freeze({ id: RESOURCE_TYPES.STONE, labelKey: 'resources.stone', category: 'raw', defaultStorageCap: 480, shortageThreshold: 0.20 }),
    [RESOURCE_TYPES.CRUDE_OIL]: Object.freeze({ id: RESOURCE_TYPES.CRUDE_OIL, labelKey: 'resources.crude_oil', category: 'raw', defaultStorageCap: 460, shortageThreshold: 0.20 }),
    [RESOURCE_TYPES.COAL]: Object.freeze({ id: RESOURCE_TYPES.COAL, labelKey: 'resources.coal', category: 'raw', defaultStorageCap: 480, shortageThreshold: 0.20 }),
    [RESOURCE_TYPES.MASONRY]: Object.freeze({ id: RESOURCE_TYPES.MASONRY, labelKey: 'resources.masonry', category: 'industry', defaultStorageCap: 450, shortageThreshold: 0.20 }),
    [RESOURCE_TYPES.MACHINE_PARTS]: Object.freeze({ id: RESOURCE_TYPES.MACHINE_PARTS, labelKey: 'resources.machine_parts', category: 'industry', defaultStorageCap: 280, shortageThreshold: 0.20 }),
    [RESOURCE_TYPES.INFANTRY_EQUIPMENT]: Object.freeze({ id: RESOURCE_TYPES.INFANTRY_EQUIPMENT, labelKey: 'resources.infantry_equipment', category: 'military', defaultStorageCap: 260, shortageThreshold: 0.20 }),
    [RESOURCE_TYPES.INDUSTRIAL_MATERIALS]: Object.freeze({
        id: RESOURCE_TYPES.INDUSTRIAL_MATERIALS,
        labelKey: 'resources.industrial_materials',
        category: 'industry',
        defaultStorageCap: 720,
        shortageThreshold: 0.2,
    }),
    [RESOURCE_TYPES.BULLET_AMMUNITION]: Object.freeze({
        id: RESOURCE_TYPES.BULLET_AMMUNITION, labelKey: 'resources.bullet_ammunition', category: 'military',
        defaultStorageCap: 210, shortageThreshold: 0.2,
    }),
    [RESOURCE_TYPES.SHELL_AMMUNITION]: Object.freeze({
        id: RESOURCE_TYPES.SHELL_AMMUNITION, labelKey: 'resources.shell_ammunition', category: 'military',
        defaultStorageCap: 126, shortageThreshold: 0.2,
    }),
    [RESOURCE_TYPES.MISSILE_AMMUNITION]: Object.freeze({
        id: RESOURCE_TYPES.MISSILE_AMMUNITION, labelKey: 'resources.missile_ammunition', category: 'military',
        defaultStorageCap: 84, shortageThreshold: 0.2,
    }),
    [RESOURCE_TYPES.EARLY_AMMUNITION]: Object.freeze({
        id: RESOURCE_TYPES.EARLY_AMMUNITION, labelKey: 'resources.early_ammunition', category: 'military',
        defaultStorageCap: 420, shortageThreshold: 0.2,
    }),
    [RESOURCE_TYPES.MEDICINE]: Object.freeze({
        id: RESOURCE_TYPES.MEDICINE,
        labelKey: 'resources.medicine',
        category: 'civilian',
        defaultStorageCap: 220,
        shortageThreshold: 0.25,
    }),
    [RESOURCE_TYPES.CHIPS]: Object.freeze({
        id: RESOURCE_TYPES.CHIPS,
        labelKey: 'resources.chips',
        category: 'digital',
        defaultStorageCap: 180,
        shortageThreshold: 0.25,
    }),
    [RESOURCE_TYPES.COMPUTE]: Object.freeze({
        id: RESOURCE_TYPES.COMPUTE,
        labelKey: 'resources.compute',
        category: 'digital',
        defaultStorageCap: 360,
        shortageThreshold: 0.2,
    }),
});

export const RESOURCE_TYPE_VALUES = Object.freeze(Object.keys(RESOURCE_PROFILES));

export const FREIGHT_RESOURCE_TYPES = Object.freeze(RESOURCE_TYPE_VALUES.filter(
    (resource) => resource !== RESOURCE_TYPES.POWER && resource !== RESOURCE_TYPES.COMPUTE,
));

export function listResourceProfiles() {
    return RESOURCE_TYPE_VALUES.map((resourceType) => RESOURCE_PROFILES[resourceType]);
}

export function getResourceProfile(resourceType) {
    return RESOURCE_PROFILES[resourceType] ?? null;
}

export function resolveSettlementStorageCap(resourceType, settlement = {}, territory = {}) {
    const baseCap = RESOURCE_PROFILES[resourceType]?.defaultStorageCap ?? 500;
    const depots = Math.max(
        Number(territory?.supply_depots) || 0,
        Number(territory?.facilities?.supplyDepot) || 0,
        Number(settlement?.industry?.logistics) || 0,
    );
    if (depots <= 0) {
        return baseCap;
    }
    const bonusMult = 1 + Math.min(1.25, depots * 0.25);
    return Math.round(baseCap * bonusMult);
}

// Stock set aside for workers is unavailable to consumers but still occupies
// the issuing store until the box actually leaves the counter.
export function reservedWorkStock(resource, settlement) {
    const held = settlement?.workReservations;
    if (!held || held.factionId !== settlement.factionId) return 0;
    let total = 0;
    for (const key in held.orders) {
        const amount = held.orders[key]?.[resource];
        if (Number.isFinite(amount) && amount > 0) total += amount;
    }
    return total;
}

export function resolveUnreservedStorageCap(resource, settlement, territory) {
    return Math.max(0, resolveSettlementStorageCap(resource, settlement, territory) - reservedWorkStock(resource, settlement));
}

export function normalizeResourceStockpile(stockpile = {}) {
    const source = stockpile && typeof stockpile === 'object' ? stockpile : {};
    return RESOURCE_TYPE_VALUES.reduce((acc, resourceType) => {
        const legacyValue = resourceType === RESOURCE_TYPES.INDUSTRIAL_MATERIALS
            ? source.materials
            : undefined;
        const value = Number.isFinite(source[resourceType]) ? source[resourceType] : legacyValue;
        acc[resourceType] = Math.max(0, Number.isFinite(value) ? value : 0);
        return acc;
    }, {});
}

export function createResourceStockpile(overrides = {}) {
    return normalizeResourceStockpile(overrides);
}

export function summarizeResourceStockpile(stockpile = {}) {
    const normalized = normalizeResourceStockpile(stockpile);
    return RESOURCE_TYPE_VALUES.reduce((summary, resourceType) => {
        summary.total += normalized[resourceType] ?? 0;
        summary.byType[resourceType] = normalized[resourceType] ?? 0;
        return summary;
    }, {
        total: 0,
        byType: {},
    });
}
