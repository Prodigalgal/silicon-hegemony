import { AMMO_WORKSHOP_TYPES, listProductionLineProfiles, PRODUCTION_LINE_TYPES, PRODUCTION_LINE_TYPE_VALUES } from './productionLineCatalog.js';

export const PRODUCTION_FOCUS_PRESETS = Object.freeze({
    BALANCED: 'balanced',
    WAR_SUPPLY: 'war_supply',
    LOGISTICS_FUEL: 'logistics_fuel',
    DIGITAL_COMPUTE: 'digital_compute',
    CIVILIAN_RELIEF: 'civilian_relief',
});

export const PRODUCTION_FOCUS_VALUES = Object.freeze(Object.values(PRODUCTION_FOCUS_PRESETS));
export const CIVIC_PRODUCTION_FOCUS_VALUES = Object.freeze([
    PRODUCTION_FOCUS_PRESETS.BALANCED, PRODUCTION_FOCUS_PRESETS.CIVILIAN_RELIEF,
    PRODUCTION_FOCUS_PRESETS.LOGISTICS_FUEL, PRODUCTION_FOCUS_PRESETS.DIGITAL_COMPUTE,
]);

const PRODUCTION_FOCUS_ALIASES = Object.freeze({
    civilian: PRODUCTION_FOCUS_PRESETS.CIVILIAN_RELIEF,
    military: PRODUCTION_FOCUS_PRESETS.WAR_SUPPLY,
    power: PRODUCTION_FOCUS_PRESETS.LOGISTICS_FUEL,
    logistics: PRODUCTION_FOCUS_PRESETS.LOGISTICS_FUEL,
    technology: PRODUCTION_FOCUS_PRESETS.DIGITAL_COMPUTE,
});

const FOCUS_LINE_WEIGHTS = Object.freeze({
    [PRODUCTION_FOCUS_PRESETS.BALANCED]: Object.freeze({}),
    [PRODUCTION_FOCUS_PRESETS.WAR_SUPPLY]: Object.freeze({
        [PRODUCTION_LINE_TYPES.FOOD_PROCESSING]: 0.8,
        [PRODUCTION_LINE_TYPES.POWER_GRID]: 0.95,
        [PRODUCTION_LINE_TYPES.FUEL_REFINING]: 1.2,
        [PRODUCTION_LINE_TYPES.MATERIALS_PLANT]: 1,
        ...Object.fromEntries(AMMO_WORKSHOP_TYPES.map(id => [id, 1.6])),
        [PRODUCTION_LINE_TYPES.MEDICAL_SUPPLY]: 0.8,
        [PRODUCTION_LINE_TYPES.CHIP_FAB]: 0.7,
        [PRODUCTION_LINE_TYPES.DATA_CENTER]: 0.7,
    }),
    [PRODUCTION_FOCUS_PRESETS.LOGISTICS_FUEL]: Object.freeze({
        [PRODUCTION_LINE_TYPES.FOOD_PROCESSING]: 0.9,
        [PRODUCTION_LINE_TYPES.POWER_GRID]: 1.25,
        [PRODUCTION_LINE_TYPES.FUEL_REFINING]: 1.55,
        [PRODUCTION_LINE_TYPES.MATERIALS_PLANT]: 1.1,
        ...Object.fromEntries(AMMO_WORKSHOP_TYPES.map(id => [id, 0.9])),
        [PRODUCTION_LINE_TYPES.MEDICAL_SUPPLY]: 0.8,
        [PRODUCTION_LINE_TYPES.CHIP_FAB]: 0.7,
        [PRODUCTION_LINE_TYPES.DATA_CENTER]: 0.75,
    }),
    [PRODUCTION_FOCUS_PRESETS.DIGITAL_COMPUTE]: Object.freeze({
        [PRODUCTION_LINE_TYPES.FOOD_PROCESSING]: 0.75,
        [PRODUCTION_LINE_TYPES.POWER_GRID]: 1.15,
        [PRODUCTION_LINE_TYPES.FUEL_REFINING]: 0.8,
        [PRODUCTION_LINE_TYPES.MATERIALS_PLANT]: 0.85,
        ...Object.fromEntries(AMMO_WORKSHOP_TYPES.map(id => [id, 0.75])),
        [PRODUCTION_LINE_TYPES.MEDICAL_SUPPLY]: 0.8,
        [PRODUCTION_LINE_TYPES.CHIP_FAB]: 1.55,
        [PRODUCTION_LINE_TYPES.DATA_CENTER]: 1.65,
    }),
    [PRODUCTION_FOCUS_PRESETS.CIVILIAN_RELIEF]: Object.freeze({
        [PRODUCTION_LINE_TYPES.FOOD_PROCESSING]: 1.45,
        [PRODUCTION_LINE_TYPES.POWER_GRID]: 1.05,
        [PRODUCTION_LINE_TYPES.FUEL_REFINING]: 0.8,
        [PRODUCTION_LINE_TYPES.MATERIALS_PLANT]: 0.95,
        ...Object.fromEntries(AMMO_WORKSHOP_TYPES.map(id => [id, 0.65])),
        [PRODUCTION_LINE_TYPES.MEDICAL_SUPPLY]: 1.5,
        [PRODUCTION_LINE_TYPES.CHIP_FAB]: 0.75,
        [PRODUCTION_LINE_TYPES.DATA_CENTER]: 0.8,
    }),
});

const MIN_FOCUS_WEIGHT = 0.25;
const MAX_FOCUS_WEIGHT = 3;

export function resolveProductionFocusPreset(value) {
    const normalized = String(value || '').trim().toLowerCase();
    const candidate = PRODUCTION_FOCUS_ALIASES[normalized] ?? normalized;
    return PRODUCTION_FOCUS_VALUES.includes(candidate) ? candidate : null;
}

export function isKnownProductionFocusPreset(value) {
    return resolveProductionFocusPreset(value) != null;
}

export function normalizeProductionFocusPreset(value) {
    return resolveProductionFocusPreset(value) ?? PRODUCTION_FOCUS_PRESETS.BALANCED;
}

export function normalizeProductionLineFocus(input = {}) {
    const source = input && typeof input === 'object' && !Array.isArray(input)
        ? input
        : { preset: input };
    const preset = normalizeProductionFocusPreset(source.preset ?? source.type);
    const presetWeights = FOCUS_LINE_WEIGHTS[preset] || FOCUS_LINE_WEIGHTS[PRODUCTION_FOCUS_PRESETS.BALANCED];
    const customWeights = normalizeProductionFocusWeights(source.weightsByLineType);
    const weightsByLineType = {
        ...presetWeights,
        ...customWeights,
    };

    return {
        preset,
        weightsByLineType,
        signature: buildProductionFocusSignature(preset, weightsByLineType),
        updatedAtMs: Number.isFinite(Number(source.updatedAtMs)) ? Math.max(0, Number(source.updatedAtMs)) : null,
        updatedByFactionId: typeof source.updatedByFactionId === 'string' ? source.updatedByFactionId : null,
    };
}

export const normalizeSettlementProductionFocus = normalizeProductionLineFocus;

/**
 * 只解析出 weightsByLineType，不构建 signature / 时间戳等诊断字段。
 *
 * `normalizeProductionLineFocus` 每次都会展开对象并计算签名；经济 tick 需要对每个
 * settlement、每条生产线取权重，若逐次调用完整归一化会重复计算约 18 次/定居点。
 * 热路径请使用本函数，并在拿到 focus 后复用同一份 weights。
 */
export function resolveProductionFocusWeights(input = {}) {
    const source = input && typeof input === 'object' && !Array.isArray(input)
        ? input
        : { preset: input };
    const preset = normalizeProductionFocusPreset(source.preset ?? source.type);
    const presetWeights = FOCUS_LINE_WEIGHTS[preset] || FOCUS_LINE_WEIGHTS[PRODUCTION_FOCUS_PRESETS.BALANCED];
    const customWeights = normalizeProductionFocusWeights(source.weightsByLineType);

    return Object.keys(customWeights).length > 0
        ? { ...presetWeights, ...customWeights }
        : presetWeights;
}

export function getProductionFocusWeightFromWeights(weightsByLineType, lineType) {
    return Number(weightsByLineType?.[lineType]) || 1;
}

export function getProductionFocusLineWeight(focusInput, lineType) {
    const focus = normalizeProductionLineFocus(focusInput);
    return Number(focus.weightsByLineType?.[lineType]) || 1;
}

export function buildProductionFocusSummary(focusInput) {
    const focus = normalizeProductionLineFocus(focusInput);
    const weightsByLineType = Object.fromEntries(
        PRODUCTION_LINE_TYPE_VALUES.map((lineType) => [
            lineType,
            getProductionFocusWeightFromWeights(focus.weightsByLineType, lineType),
        ]),
    );

    return {
        ...focus,
        weightsByLineType,
        slotMultipliers: weightsByLineType,
    };
}

function normalizeProductionFocusWeights(weightsByLineType = {}) {
    if (!weightsByLineType || typeof weightsByLineType !== 'object' || Array.isArray(weightsByLineType)) {
        return {};
    }

    const knownLineTypes = new Set(listProductionLineProfiles().map((profile) => profile.id));
    return Object.fromEntries(
        Object.entries(weightsByLineType)
            .filter(([lineType]) => knownLineTypes.has(lineType))
            .map(([lineType, weight]) => [
                lineType,
                clampNumber(weight, MIN_FOCUS_WEIGHT, MAX_FOCUS_WEIGHT),
            ]),
    );
}

function buildProductionFocusSignature(preset, weightsByLineType = {}) {
    const pairs = listProductionLineProfiles()
        .map((profile) => `${profile.id}:${Number(weightsByLineType[profile.id] ?? 1).toFixed(2)}`)
        .join('|');
    return `${preset}|${pairs}`;
}

function clampNumber(value, min, max) {
    const numericValue = Number(value);
    if (!Number.isFinite(numericValue)) {
        return 1;
    }
    return Math.max(min, Math.min(max, numericValue));
}
