import { AMMUNITION_RESOURCE_TYPES, RESOURCE_TYPE_VALUES, RESOURCE_TYPES } from './economyResourceCatalog.js';

export function normalizeCargoResourceType(resourceType) {
    const normalized = String(resourceType || '').trim().toLowerCase();
    return RESOURCE_TYPE_VALUES.includes(normalized) ? normalized : null;
}

// Shared labels for game ledgers and reports; none of these labels is a fallback SKU.
export const AMMO_LABELS = Object.freeze({
    [RESOURCE_TYPES.BULLET_AMMUNITION]: Object.freeze({ en: 'bullets', zh: '子弹' }),
    [RESOURCE_TYPES.SHELL_AMMUNITION]: Object.freeze({ en: 'shells', zh: '炮弹' }),
    [RESOURCE_TYPES.MISSILE_AMMUNITION]: Object.freeze({ en: 'missiles', zh: '导弹' }),
    [RESOURCE_TYPES.ARROW_AMMUNITION]: Object.freeze({ en: 'arrows', zh: '箭矢' }),
    [RESOURCE_TYPES.JAVELIN_AMMUNITION]: Object.freeze({ en: 'javelins', zh: '标枪' }),
    [RESOURCE_TYPES.STONE_AMMUNITION]: Object.freeze({ en: 'stones', zh: '石弹' }),
    [RESOURCE_TYPES.PELLET_AMMUNITION]: Object.freeze({ en: 'pellets', zh: '弹丸' }),
});

function severity(records, id) {
    const raw = records?.[id];
    const value = Number(raw?.maxSeverity ?? raw?.severity ?? raw);
    return Number.isFinite(value) ? Math.max(0, Math.min(1, value)) : 0;
}

export function ammunitionShortageBins(records) {
    return Object.fromEntries(AMMUNITION_RESOURCE_TYPES.map((id) => [id, severity(records, id)]));
}

// Read-only group indicator for existing summary consumers; never a storage key.
export function ammunitionShortagePeak(records) {
    return Math.max(...AMMUNITION_RESOURCE_TYPES.map((id) => severity(records, id)));
}
