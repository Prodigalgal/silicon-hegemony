import { Vector3 } from 'three';
import { ACTION_TYPES } from '@silicon-hegemony/core/game/constants.js';
import { lonLatToVector3 } from './globeMath.js';

const DEFAULT_OVERLAY_RADIUS = 1.018;
const DEFAULT_CAPITAL_MARKER_RADIUS = DEFAULT_OVERLAY_RADIUS;
const DEFAULT_MARKER_COLOR = '#dffbff';
const BASE_MARKER_PIXEL_SIZE = 14;
const NODE_LEVEL_MARKER_PIXEL_SIZE = 1.5;
const DEFAULT_ACTION_ANIMATION_RADIUS = DEFAULT_OVERLAY_RADIUS;
const DEFAULT_ACTION_PATH_SEGMENTS = 48;
const DEFAULT_ACTION_PATH_LIFT = 0.018;
const DEFAULT_ACTION_DURATION_MS = 980;
const DEFAULT_GAMEPLAY_ICON_RADIUS = DEFAULT_OVERLAY_RADIUS;
const DEFAULT_GAMEPLAY_ICON_LIMIT = 220;
const DEFAULT_MILITARY_ICON_ARMY_THRESHOLD = 35000;
const MILITARY_MODE_ARMY_THRESHOLD = 8000;
const GAMEPLAY_ICON_KIND_CODE = Object.freeze({
    military: 0,
    industry: 1,
    defense: 2,
    supply: 3,
    cyber: 4,
});
const GAMEPLAY_ICON_CONFIG = Object.freeze({
    military: {
        color: '#ff6b7a',
        label: 'Military concentration',
        pixelSize: 12,
        priority: 82,
    },
    industry: {
        color: '#ffd166',
        label: 'Industrial capacity',
        pixelSize: 10,
        priority: 48,
    },
    defense: {
        color: '#c7d2fe',
        label: 'Fortification',
        pixelSize: 10,
        priority: 56,
    },
    supply: {
        color: '#ffb703',
        label: 'Supply warning',
        pixelSize: 12,
        priority: 98,
    },
    cyber: {
        color: '#4deeea',
        label: 'Cyber node',
        pixelSize: 11,
        priority: 62,
    },
});
const MAP_MODE_ICON_PRIORITY_BOOST = Object.freeze({
    CYBER: { cyber: 48 },
    ECONOMIC: { industry: 42 },
    MILITARY: { military: 42, defense: 20 },
    POLITICAL: {},
    SUPPLY: { supply: 52 },
});
const DEFAULT_GAMEPLAY_ICON_KIND_LIMITS = Object.freeze({
    cyber: 52,
    defense: 44,
    industry: 56,
    military: 28,
    supply: 64,
});
const MILITARY_MODE_ICON_KIND_LIMITS = Object.freeze({
    cyber: 34,
    defense: 72,
    industry: 36,
    military: 180,
    supply: 48,
});
const ACTION_TYPE_CONFIG = {
    [ACTION_TYPES.ATTACK]: {
        color: '#ff4d6d',
        durationMs: 1180,
        effectCode: 0,
        effectKind: 'attack',
        kind: 'attackPath',
        pathStyle: 'solid',
        pulsePixelSize: 54,
        targetEffect: 'impact',
    },
    [ACTION_TYPES.MOVE]: {
        color: '#8bd3ff',
        durationMs: 980,
        effectCode: 3,
        effectKind: 'move',
        kind: 'movePath',
        pathStyle: 'solid',
        pulsePixelSize: 42,
        targetEffect: 'march',
    },
    [ACTION_TYPES.MOVE_SUPPLY]: {
        color: '#59e8ff',
        durationMs: 1040,
        effectCode: 5,
        effectKind: 'supply',
        kind: 'supplyPath',
        pathStyle: 'solid',
        pulsePixelSize: 44,
        targetEffect: 'node',
    },
    [ACTION_TYPES.SCOUT]: {
        color: '#4deeea',
        durationMs: 1120,
        effectCode: 1,
        effectKind: 'scout',
        kind: 'scoutPath',
        pathStyle: 'solid',
        pulsePixelSize: 48,
        targetEffect: 'scan',
    },
    [ACTION_TYPES.ESPIONAGE]: {
        color: '#9d7cff',
        durationMs: 1260,
        effectCode: 2,
        effectKind: 'espionage',
        kind: 'espionagePath',
        pathStyle: 'dashed',
        pulsePixelSize: 46,
        targetEffect: 'stealth',
    },
    [ACTION_TYPES.BUILD_FACTORY]: {
        color: '#ffd166',
        durationMs: 1080,
        effectCode: 4,
        effectKind: 'build',
        kind: 'buildTarget',
        pathStyle: 'none',
        pulsePixelSize: 42,
        targetEffect: 'construct',
    },
    [ACTION_TYPES.BUILD_CIVILIAN_FACTORY]: {
        color: '#ffd166',
        durationMs: 1080,
        effectCode: 4,
        effectKind: 'build',
        kind: 'buildTarget',
        pathStyle: 'none',
        pulsePixelSize: 42,
        targetEffect: 'construct',
    },
    [ACTION_TYPES.BUILD_SUPPLY_DEPOT]: {
        color: '#59e8ff',
        durationMs: 1080,
        effectCode: 5,
        effectKind: 'supplyBuild',
        kind: 'buildTarget',
        pathStyle: 'none',
        pulsePixelSize: 42,
        targetEffect: 'node',
    },
    [ACTION_TYPES.BUILD_FORTIFICATION]: {
        color: '#c7d2fe',
        durationMs: 1080,
        effectCode: 4,
        effectKind: 'fortify',
        kind: 'buildTarget',
        pathStyle: 'none',
        pulsePixelSize: 42,
        targetEffect: 'construct',
    },
    [ACTION_TYPES.RECRUIT]: {
        color: '#ffb703',
        durationMs: 1020,
        effectCode: 6,
        effectKind: 'recruit',
        kind: 'recruitTarget',
        pathStyle: 'none',
        pulsePixelSize: 40,
        targetEffect: 'muster',
    },
    [ACTION_TYPES.CYBER_ATTACK_BLACKOUT]: {
        color: '#00e5ff',
        durationMs: 1180,
        effectCode: 7,
        effectKind: 'cyber',
        kind: 'cyberPath',
        pathStyle: 'dashed',
        pulsePixelSize: 48,
        targetEffect: 'arc',
    },
    [ACTION_TYPES.CYBER_ATTACK_HEIST]: {
        color: '#00e5ff',
        durationMs: 1180,
        effectCode: 7,
        effectKind: 'cyber',
        kind: 'cyberPath',
        pathStyle: 'dashed',
        pulsePixelSize: 48,
        targetEffect: 'arc',
    },
    [ACTION_TYPES.CYBER_ATTACK_DEEPFAKE]: {
        color: '#00e5ff',
        durationMs: 1180,
        effectCode: 7,
        effectKind: 'cyber',
        kind: 'cyberPath',
        pathStyle: 'dashed',
        pulsePixelSize: 48,
        targetEffect: 'arc',
    },
};

export function buildGameplayIconDescriptors(territories, factions, territoryCatalog, options = {}) {
    const definitionsById = territoryCatalog?.definitionsById || {};
    const radius = options.radius || DEFAULT_GAMEPLAY_ICON_RADIUS;
    const anchorsByTerritoryId = options.anchorsByTerritoryId || null;
    const preserveAnchorRadius = options.preserveAnchorRadius === true;
    const allowedTerritoryIds = normalizeAllowedTerritoryIds(options.allowedTerritoryIds);
    const maxIcons = Number.isFinite(options.maxIcons)
        ? Math.max(0, Math.floor(options.maxIcons))
        : DEFAULT_GAMEPLAY_ICON_LIMIT;
    const mapMode = options.mapMode || 'POLITICAL';
    const modeBoost = MAP_MODE_ICON_PRIORITY_BOOST[mapMode] || {};
    const kindLimits = options.kindLimits || (
        mapMode === 'MILITARY'
            ? MILITARY_MODE_ICON_KIND_LIMITS
            : DEFAULT_GAMEPLAY_ICON_KIND_LIMITS
    );

    if (maxIcons === 0) {
        return [];
    }

    const descriptors = Object.values(territories || {})
        .map((territory) => {
            if (!territory?.id) {
                return null;
            }

            if (!isTerritoryAllowed(territory.id, allowedTerritoryIds)) {
                return null;
            }

            const candidates = buildTerritoryGameplayIconCandidates(territory, modeBoost, mapMode);
            if (candidates.length === 0) {
                return null;
            }

            const primary = candidates.sort(compareIconCandidates)[0];
            const position = resolveTerritoryPosition(
                territory.id,
                territories,
                definitionsById,
                radius,
                anchorsByTerritoryId,
                { preserveAnchorRadius },
            );
            if (!position) {
                return null;
            }
            const owner = factions?.[territory.owner] || null;

            return {
                color: primary.color,
                factionColor: normalizeMarkerColor(owner?.color),
                factionId: territory.owner || null,
                iconKind: primary.kind,
                iconKindCode: GAMEPLAY_ICON_KIND_CODE[primary.kind],
                id: `${primary.kind}:${territory.id}`,
                label: primary.label,
                pixelSize: primary.pixelSize,
                position: [position.x, position.y, position.z],
                priority: primary.priority,
                territoryId: territory.id,
                value: primary.value,
            };
        })
        .filter(Boolean)
        .sort((left, right) => (
            right.priority - left.priority
            || left.iconKind.localeCompare(right.iconKind)
            || left.territoryId.localeCompare(right.territoryId)
        ));

    return applyGameplayIconKindLimits(descriptors, kindLimits)
        .slice(0, maxIcons)
        .sort((left, right) => left.id.localeCompare(right.id));
}

function applyGameplayIconKindLimits(descriptors, kindLimits) {
    const countsByKind = new Map();

    return descriptors.filter((descriptor) => {
        const limit = kindLimits?.[descriptor.iconKind];
        if (!Number.isFinite(limit)) {
            return true;
        }

        const currentCount = countsByKind.get(descriptor.iconKind) || 0;
        if (currentCount >= limit) {
            return false;
        }

        countsByKind.set(descriptor.iconKind, currentCount + 1);
        return true;
    });
}

function buildTerritoryGameplayIconCandidates(territory, modeBoost, mapMode) {
    const totalArmy = getTotalArmy(territory);
    const factories = Math.max(0, territory.factories || 0);
    const civilianFactories = Math.max(0, territory.civilian_factories || 0);
    const supplyDepots = Math.max(0, territory.supply_depots || 0);
    const fortLevel = Math.max(0, territory.fort_level || 0);
    const nodeLevel = Math.max(0, territory.server_node_level || 0);
    const hasSupplyWarning = territory.has_supply_shortage === true
        || (territory.owner && territory.is_supplied === false && totalArmy > 0);
    const candidates = [];

    if (hasSupplyWarning) {
        candidates.push(createGameplayIconCandidate('supply', totalArmy || 1, modeBoost));
    }

    const militaryThreshold = mapMode === 'MILITARY'
        ? MILITARY_MODE_ARMY_THRESHOLD
        : DEFAULT_MILITARY_ICON_ARMY_THRESHOLD;
    if (totalArmy >= militaryThreshold || (territory.is_capital && totalArmy >= MILITARY_MODE_ARMY_THRESHOLD)) {
        candidates.push(createGameplayIconCandidate('military', totalArmy, modeBoost, Math.min(34, totalArmy / 3000)));
    }

    if (factories + civilianFactories + supplyDepots > 0) {
        const industryValue = factories * 2 + civilianFactories + supplyDepots;
        candidates.push(createGameplayIconCandidate('industry', industryValue, modeBoost, Math.min(28, industryValue * 4)));
    }

    if (fortLevel > 0) {
        candidates.push(createGameplayIconCandidate('defense', fortLevel, modeBoost, Math.min(24, fortLevel * 6)));
    }

    if (nodeLevel > 0) {
        candidates.push(createGameplayIconCandidate('cyber', nodeLevel, modeBoost, Math.min(30, nodeLevel * 7)));
    }

    return candidates;
}

function createGameplayIconCandidate(kind, value, modeBoost, valuePriority = 0) {
    const config = GAMEPLAY_ICON_CONFIG[kind];
    return {
        color: config.color,
        kind,
        label: config.label,
        pixelSize: config.pixelSize + Math.min(4, Math.log10(Math.max(1, value)) * 1.2),
        priority: config.priority + (modeBoost[kind] || 0) + valuePriority,
        value,
    };
}

function compareIconCandidates(left, right) {
    return right.priority - left.priority || left.kind.localeCompare(right.kind);
}

function getTotalArmy(territory) {
    return Math.max(0, territory?.army?.regulars || 0) + Math.max(0, territory?.army?.militia || 0);
}

export function buildCapitalMarkerDescriptors(territories, factions, territoryCatalog, options = {}) {
    const markerRadius = options.markerRadius || DEFAULT_CAPITAL_MARKER_RADIUS;
    const definitionsById = territoryCatalog?.definitionsById || {};
    const anchorsByTerritoryId = options.anchorsByTerritoryId || null;
    const preserveAnchorRadius = options.preserveAnchorRadius === true;
    const allowedTerritoryIds = normalizeAllowedTerritoryIds(options.allowedTerritoryIds);

    return Object.values(territories || {})
        .filter((territory) => territory?.is_capital && territory.owner)
        .filter((territory) => isTerritoryAllowed(territory.id, allowedTerritoryIds))
        .map((territory) => {
            const position = resolveTerritoryPosition(
                territory.id,
                territories,
                definitionsById,
                markerRadius,
                anchorsByTerritoryId,
                { preserveAnchorRadius },
            );
            if (!position) {
                return null;
            }

            const owner = factions?.[territory.owner];
            const nodeLevel = Number.isFinite(territory.server_node_level)
                ? territory.server_node_level
                : definitionsById[territory.id]?.serverNodeLevel || 0;

            return {
                color: normalizeMarkerColor(owner?.color),
                factionId: territory.owner,
                id: `${territory.owner}:${territory.id}`,
                pixelSize: BASE_MARKER_PIXEL_SIZE + Math.max(0, nodeLevel) * NODE_LEVEL_MARKER_PIXEL_SIZE,
                position: [position.x, position.y, position.z],
                territoryId: territory.id,
            };
        })
        .filter(Boolean)
        .sort((left, right) => (
            left.factionId.localeCompare(right.factionId)
            || left.territoryId.localeCompare(right.territoryId)
        ));
}

function normalizeMarkerColor(color) {
    return typeof color === 'string' && /^#[0-9a-f]{6}$/i.test(color)
        ? color
        : DEFAULT_MARKER_COLOR;
}

export function buildActionAnimationDescriptors(
    animationQueue,
    territories,
    factions,
    territoryCatalog,
    options = {},
) {
    const definitionsById = territoryCatalog?.definitionsById || {};
    const radius = options.radius || DEFAULT_ACTION_ANIMATION_RADIUS;
    const anchorsByTerritoryId = options.anchorsByTerritoryId || null;
    const preserveAnchorRadius = options.preserveAnchorRadius === true;
    const allowedTerritoryIds = normalizeAllowedTerritoryIds(options.allowedTerritoryIds);
    const pathSegments = Number.isFinite(options.pathSegments)
        ? Math.max(8, Math.floor(options.pathSegments))
        : DEFAULT_ACTION_PATH_SEGMENTS;

    return (animationQueue || [])
        .map((animation, index) => {
            if (!animation || !animation.type) {
                return null;
            }

            const fromTerritoryId = animation.from || animation.fromTerritoryId || null;
            const targetTerritoryId = animation.to
                || animation.target
                || animation.toTerritoryId
                || animation.targetTerritoryId
                || null;
            if (!fromTerritoryId && !targetTerritoryId) {
                return null;
            }

            if (!isTerritoryAllowed(targetTerritoryId, allowedTerritoryIds)) {
                return null;
            }

            const targetPosition = resolveTerritoryPosition(
                targetTerritoryId,
                territories,
                definitionsById,
                radius,
                anchorsByTerritoryId,
                { preserveAnchorRadius },
            );
            if (!targetPosition) {
                return null;
            }

            const fromPosition = isTerritoryAllowed(fromTerritoryId, allowedTerritoryIds)
                ? resolveTerritoryPosition(
                    fromTerritoryId,
                    territories,
                    definitionsById,
                    radius,
                    anchorsByTerritoryId,
                    { preserveAnchorRadius },
                )
                : null;
            const factionColor = normalizeMarkerColor(factions?.[animation.factionId]?.color);
            const config = ACTION_TYPE_CONFIG[animation.type] || {};
            const color = normalizeMarkerColor(config.color || factionColor);
            const hasPath = Boolean(fromPosition && targetPosition);
            const rawPathPositions = hasPath && config.pathStyle !== 'none'
                ? buildGreatCirclePositions(fromPosition, targetPosition, {
                    radius,
                    segments: pathSegments,
                })
                : null;
            const pathPositions = rawPathPositions && config.pathStyle === 'dashed'
                ? buildDashedPathPositions(rawPathPositions)
                : rawPathPositions;

            return {
                color,
                durationMs: Number.isFinite(animation.durationMs)
                    ? Math.max(120, animation.durationMs)
                    : config.durationMs || DEFAULT_ACTION_DURATION_MS,
                effectCode: Number.isFinite(config.effectCode) ? config.effectCode : 0,
                effectKind: config.effectKind || (hasPath ? 'path' : 'target'),
                factionId: animation.factionId || null,
                fromPosition: fromPosition ? vectorToArray(fromPosition) : null,
                fromTerritoryId,
                id: animation.key || `${animation.type}-${animation.factionId || 'neutral'}-${targetTerritoryId}-${index}`,
                kind: hasPath ? config.kind || 'path' : 'targetPulse',
                pathStyle: config.pathStyle || (hasPath ? 'solid' : 'none'),
                pathPositions,
                pulsePixelSize: config.pulsePixelSize || 40,
                queueKey: animation.key || null,
                targetPosition: vectorToArray(targetPosition),
                targetEffect: config.targetEffect || 'ring',
                targetTerritoryId,
                type: animation.type,
            };
        })
        .filter(Boolean)
        .sort((left, right) => left.id.localeCompare(right.id));
}

function normalizeAllowedTerritoryIds(territoryIds) {
    if (!Array.isArray(territoryIds) || territoryIds.length === 0) {
        return null;
    }

    return new Set(territoryIds);
}

function isTerritoryAllowed(territoryId, allowedTerritoryIds) {
    if (!allowedTerritoryIds) {
        return true;
    }

    return Boolean(territoryId && allowedTerritoryIds.has(territoryId));
}

function resolveTerritoryPosition(territoryId, territories, definitionsById, radius, anchorsByTerritoryId = null, options = {}) {
    if (!territoryId) {
        return null;
    }

    const anchor = getAnchorPosition(anchorsByTerritoryId, territoryId, radius, options);
    if (anchor) {
        return anchor;
    }

    const definition = definitionsById[territoryId] || territories?.[territoryId];
    if (!Number.isFinite(definition?.longitude) || !Number.isFinite(definition?.latitude)) {
        return null;
    }

    return lonLatToVector3(definition.longitude, definition.latitude, radius);
}

function getAnchorPosition(anchorsByTerritoryId, territoryId, radius, options = {}) {
    const anchor = anchorsByTerritoryId instanceof Map
        ? anchorsByTerritoryId.get(territoryId)
        : anchorsByTerritoryId?.[territoryId];
    if (!anchor || anchor.length < 3) {
        return null;
    }

    const vector = new Vector3(anchor[0], anchor[1], anchor[2]);
    if (vector.lengthSq() <= 0.000001) {
        return null;
    }

    if (options.preserveAnchorRadius === true) {
        return vector;
    }

    return vector.normalize().multiplyScalar(radius);
}

function buildGreatCirclePositions(fromPosition, targetPosition, options = {}) {
    const radius = options.radius || DEFAULT_ACTION_ANIMATION_RADIUS;
    const segments = Number.isFinite(options.segments)
        ? Math.max(8, Math.floor(options.segments))
        : DEFAULT_ACTION_PATH_SEGMENTS;
    const from = new Vector3(fromPosition.x, fromPosition.y, fromPosition.z).normalize();
    const target = new Vector3(targetPosition.x, targetPosition.y, targetPosition.z).normalize();
    const dot = Math.max(-1, Math.min(1, from.dot(target)));
    const omega = Math.acos(dot);
    const sinOmega = Math.sin(omega);
    const positions = new Float32Array((segments + 1) * 3);
    const point = new Vector3();

    for (let index = 0; index <= segments; index += 1) {
        const t = index / segments;
        if (Math.abs(sinOmega) < 0.000001) {
            point.copy(from).lerp(target, t).normalize();
        } else {
            point
                .copy(from)
                .multiplyScalar(Math.sin((1 - t) * omega) / sinOmega)
                .addScaledVector(target, Math.sin(t * omega) / sinOmega)
                .normalize();
        }

        const lift = Math.sin(Math.PI * t) * DEFAULT_ACTION_PATH_LIFT;
        point.multiplyScalar(radius + lift);
        positions[index * 3] = point.x;
        positions[index * 3 + 1] = point.y;
        positions[index * 3 + 2] = point.z;
    }

    return positions;
}

function buildDashedPathPositions(pathPositions) {
    const sourceVertexCount = pathPositions.length / 3;
    if (sourceVertexCount < 2) {
        return pathPositions;
    }

    const dashed = [];
    for (let index = 0; index < sourceVertexCount - 1; index += 2) {
        const startOffset = index * 3;
        const endOffset = (index + 1) * 3;
        dashed.push(
            pathPositions[startOffset],
            pathPositions[startOffset + 1],
            pathPositions[startOffset + 2],
            pathPositions[endOffset],
            pathPositions[endOffset + 1],
            pathPositions[endOffset + 2],
        );
    }

    return new Float32Array(dashed);
}

function vectorToArray(vector) {
    return [vector.x, vector.y, vector.z];
}
