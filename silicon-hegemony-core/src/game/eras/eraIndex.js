export const ERA_IDS = Object.freeze({
    PRIMITIVE: 'primitive',
    CLASSICAL: 'classical',
    INDUSTRIAL: 'industrial',
    MODERN: 'modern',
    SILICON: 'silicon',
});

export const ERA_ORDER = Object.freeze([
    ERA_IDS.PRIMITIVE,
    ERA_IDS.CLASSICAL,
    ERA_IDS.INDUSTRIAL,
    ERA_IDS.MODERN,
    ERA_IDS.SILICON,
]);

export const ERA_INDEX_BY_ID = Object.freeze({
    [ERA_IDS.PRIMITIVE]: 0,
    [ERA_IDS.CLASSICAL]: 1,
    [ERA_IDS.INDUSTRIAL]: 2,
    [ERA_IDS.MODERN]: 3,
    [ERA_IDS.SILICON]: 4,
});

export const MAX_ERA_INDEX = ERA_ORDER.length - 1;

export function normalizeEraId(rawEra, fallback = ERA_IDS.MODERN) {
    if (typeof rawEra === 'number' && Number.isInteger(rawEra)) {
        const clamped = Math.max(0, Math.min(MAX_ERA_INDEX, rawEra));
        return ERA_ORDER[clamped];
    }
    const key = String(rawEra || '').trim().toLowerCase();
    if (key in ERA_INDEX_BY_ID) return key;
    return fallback;
}

export function resolveEraIndex(rawEra, fallbackIndex = ERA_INDEX_BY_ID[ERA_IDS.MODERN]) {
    if (typeof rawEra === 'number' && Number.isFinite(rawEra)) {
        return Math.max(0, Math.min(MAX_ERA_INDEX, Math.floor(rawEra)));
    }
    if (rawEra && typeof rawEra === 'object') {
        if (Number.isFinite(rawEra.index)) {
            return Math.max(0, Math.min(MAX_ERA_INDEX, Math.floor(rawEra.index)));
        }
        if (typeof rawEra.id === 'string' && rawEra.id in ERA_INDEX_BY_ID) {
            return ERA_INDEX_BY_ID[rawEra.id];
        }
    }
    const key = String(rawEra || '').trim().toLowerCase();
    if (key in ERA_INDEX_BY_ID) return ERA_INDEX_BY_ID[key];
    return fallbackIndex;
}

export function getFactionEraIndex(faction, fallbackIndex = ERA_INDEX_BY_ID[ERA_IDS.MODERN]) {
    if (!faction) return fallbackIndex;
    if (faction.era && Number.isFinite(faction.era.index)) {
        return Math.max(0, Math.min(MAX_ERA_INDEX, Math.floor(faction.era.index)));
    }
    if (typeof faction.eraId === 'string' && faction.eraId in ERA_INDEX_BY_ID) {
        return ERA_INDEX_BY_ID[faction.eraId];
    }
    return fallbackIndex;
}

export function isComputeEraActive(faction) {
    return resolveEraIndex(faction?.era, getFactionEraIndex(faction)) >= ERA_INDEX_BY_ID[ERA_IDS.MODERN];
}
