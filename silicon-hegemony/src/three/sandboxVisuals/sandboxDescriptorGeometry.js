import { lonLatToVector3 } from '../globeMath.js';
import { BUILDING_TYPE_CODES } from './sandboxDescriptorSettings.js';
import { BUILDING_ENTITY_TYPES } from '@silicon-hegemony/core/game/totalWarSandboxSchema.js';
import { Vector3 } from 'three';

export function resolveEntityPosition(entity, territories, definitionsById, radius) {
    if (Number.isFinite(entity.position?.longitude) && Number.isFinite(entity.position?.latitude)) {
        const altitude = Number.isFinite(entity.position?.altitude) ? entity.position.altitude : 0;
        return vectorToArray(lonLatToVector3(entity.position.longitude, entity.position.latitude, radius + altitude));
    }

    return resolveTerritoryPosition(entity.territoryId, territories, definitionsById, radius);
}

export function resolveTerritoryPosition(territoryId, territories, definitionsById, radius) {
    if (!territoryId) {
        return null;
    }

    const definition = definitionsById[territoryId] || territories?.[territoryId];
    if (!Number.isFinite(definition?.longitude) || !Number.isFinite(definition?.latitude)) {
        return null;
    }

    return vectorToArray(lonLatToVector3(definition.longitude, definition.latitude, radius));
}

export function normalizeAllowedTerritoryIds(territoryIds) {
    if (!Array.isArray(territoryIds) || territoryIds.length === 0) {
        return null;
    }

    return new Set(territoryIds);
}

export function isTerritoryAllowed(territoryId, allowedTerritoryIds) {
    if (!allowedTerritoryIds) {
        return true;
    }

    return Boolean(territoryId && allowedTerritoryIds.has(territoryId));
}

export function isMissionAllowed(mission, allowedTerritoryIds) {
    if (!allowedTerritoryIds) {
        return true;
    }

    return isTerritoryAllowed(mission.targetTerritoryId, allowedTerritoryIds)
        || mission.sourceTerritoryIds.some((territoryId) => isTerritoryAllowed(territoryId, allowedTerritoryIds));
}

export function normalizeFactionColor(color) {
    return typeof color === 'string' && /^#[0-9a-f]{6}$/i.test(color)
        ? color
        : '#dffbff';
}

export function normalizeCombatEffectColor(preferredColor, factionColor) {
    return typeof preferredColor === 'string' && /^#[0-9a-f]{6}$/i.test(preferredColor)
        ? preferredColor
        : normalizeFactionColor(factionColor);
}

export function normalizeMarchTrailColor(entityColor, factionColor) {
    return normalizeCombatEffectColor(entityColor, factionColor);
}

export function normalizeConstructionColor(factionColor) {
    return normalizeFactionColor(factionColor);
}

export function normalizeBuildingType(buildingType) {
    const normalized = String(buildingType || '').trim().toLowerCase();
    return BUILDING_TYPE_CODES[normalized] === undefined
        ? BUILDING_ENTITY_TYPES.HOUSE
        : normalized;
}

export function normalizeTrailPosition(position, radius) {
    if (!Array.isArray(position) || position.length < 3 || !position.every(Number.isFinite)) {
        return null;
    }

    const vector = new Vector3(position[0], position[1], position[2]);
    if (vector.lengthSq() <= 0.000001) {
        return null;
    }

    return vector.normalize().multiplyScalar(radius).toArray();
}

export function vectorToArray(vector) {
    return [vector.x, vector.y, vector.z];
}
