import { ERA_ORDER, getFactionEraIndex, normalizeEraId } from './eraCatalog.js';

export function resolveWorldEventEra(state) {
    const fallbackEra = normalizeEraId(state?.startLocationConfig?.startingEra);
    const fallbackIndex = ERA_ORDER.indexOf(fallbackEra);
    const eras = Object.values(state?.factions ?? {})
        .filter((faction) => faction && !faction.isDefeated)
        .map((faction) => getFactionEraIndex(faction, fallbackIndex))
        .sort((left, right) => left - right);

    // 偶数势力取较低的中位时代，少数超前势力不足以改变全球环境。
    return ERA_ORDER[eras[Math.floor((eras.length - 1) / 2)] ?? fallbackIndex];
}

export function pickWorldEventProfile(profiles, roll, previousId) {
    const candidates = profiles.length > 1 && previousId
        ? profiles.filter((profile) => profile.id !== previousId)
        : profiles;
    return candidates[Math.floor(roll * candidates.length)] ?? null;
}
