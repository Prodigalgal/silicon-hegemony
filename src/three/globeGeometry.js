import { Color } from 'three';
import { ensureClosedRing, isCoordinate, lonLatToVector3 } from './globeMath.js';

const DEFAULT_MAX_BOUNDARY_VERTICES = 900000;
const DEFAULT_BOUNDARY_RADIUS = 1.006;
const DEFAULT_CENTER_RADIUS = 1.018;

export function buildGpuGlobeGeometry(territoryCatalog, options = {}) {
    const featuresById = territoryCatalog?.featuresById || {};
    const definitionsById = territoryCatalog?.definitionsById || {};
    const targetMaxBoundaryVertices = options.targetMaxBoundaryVertices || DEFAULT_MAX_BOUNDARY_VERTICES;
    const boundaryRadius = options.boundaryRadius || DEFAULT_BOUNDARY_RADIUS;
    const centerRadius = options.centerRadius || DEFAULT_CENTER_RADIUS;
    const ringsByTerritory = [];
    let estimatedBoundaryVertices = 0;

    Object.entries(featuresById).forEach(([territoryId, feature]) => {
        const rings = extractOuterRings(feature);
        if (rings.length === 0) {
            return;
        }

        ringsByTerritory.push({ territoryId, rings });
        rings.forEach((ring) => {
            estimatedBoundaryVertices += Math.max(0, ring.length - 1) * 2;
        });
    });

    const boundaryStep = Math.max(1, Math.ceil(estimatedBoundaryVertices / targetMaxBoundaryVertices));
    const boundaryPositions = [];
    const centerPositions = [];
    const centerTerritoryIds = [];

    ringsByTerritory.forEach(({ rings }) => {
        rings.forEach((ring) => {
            appendRingSegments(boundaryPositions, ring, boundaryStep, boundaryRadius);
        });
    });

    Object.entries(definitionsById).forEach(([territoryId, definition]) => {
        if (!Number.isFinite(definition.longitude) || !Number.isFinite(definition.latitude)) {
            return;
        }

        const vector = lonLatToVector3(definition.longitude, definition.latitude, centerRadius);
        centerPositions.push(vector.x, vector.y, vector.z);
        centerTerritoryIds.push(territoryId);
    });

    return {
        boundaryPositions: new Float32Array(boundaryPositions),
        centerPositions: new Float32Array(centerPositions),
        centerTerritoryIds,
        meta: {
            boundaryStep,
            estimatedBoundaryVertices,
            actualBoundaryVertices: boundaryPositions.length / 3,
        },
    };
}

export function buildCenterColorBuffer(centerTerritoryIds, territories, factions, mapMode, selectedTerritoryId) {
    const colors = new Float32Array(centerTerritoryIds.length * 3);
    writeCenterColorBuffer(colors, centerTerritoryIds, territories, factions, mapMode, selectedTerritoryId);
    return colors;
}

export function writeCenterColorBuffer(target, centerTerritoryIds, territories, factions, mapMode, selectedTerritoryId) {
    const color = new Color();

    centerTerritoryIds.forEach((territoryId, index) => {
        const territory = territories?.[territoryId];
        const owner = territory?.owner ? factions?.[territory.owner] : null;
        const isSelected = selectedTerritoryId === territoryId;
        color.setHex(resolveTerritoryColor(territory, owner, mapMode, isSelected));
        color.toArray(target, index * 3);
    });
}

function appendRingSegments(target, ring, step, radius) {
    if (!ring || ring.length < 2) {
        return;
    }

    let previous = ring[0];
    for (let index = step; index < ring.length; index += step) {
        const current = ring[index];
        appendSegment(target, previous, current, radius);
        previous = current;
    }

    const last = ring[ring.length - 1];
    if (previous !== last) {
        appendSegment(target, previous, last, radius);
    }
}

function appendSegment(target, start, end, radius) {
    if (!isCoordinate(start) || !isCoordinate(end)) {
        return;
    }

    const startVector = lonLatToVector3(start[0], start[1], radius);
    const endVector = lonLatToVector3(end[0], end[1], radius);
    target.push(startVector.x, startVector.y, startVector.z, endVector.x, endVector.y, endVector.z);
}

function extractOuterRings(feature) {
    const geometry = feature?.geometry || {};

    if (geometry.type === 'Polygon') {
        return geometry.coordinates?.[0] ? [ensureClosedRing(geometry.coordinates[0])] : [];
    }

    if (geometry.type === 'MultiPolygon') {
        return (geometry.coordinates || [])
            .map((polygon) => polygon?.[0] ? ensureClosedRing(polygon[0]) : [])
            .filter((ring) => ring.length > 0);
    }

    return [];
}

export function resolveTerritoryColor(territory, owner, mapMode, isSelected) {
    if (isSelected) {
        return 0xffd700;
    }

    if (!territory) {
        return 0x5d6978;
    }

    if (mapMode === 'CYBER') {
        return territory.server_node_level > 0 ? 0x00e5ff : 0x163047;
    }

    if (mapMode === 'MILITARY') {
        const totalArmy = (territory.army?.regulars || 0) + (territory.army?.militia || 0);
        return totalArmy > 0 ? 0xff385f : 0x58616d;
    }

    if (mapMode === 'SUPPLY') {
        if (territory.has_supply_shortage) return 0xff3d00;
        if (territory.is_supplied) return 0x00e676;
        return 0x58616d;
    }

    if (mapMode === 'ECONOMIC') {
        const intensity = Math.min(1, (territory.money_yield || 0) / 260);
        return intensity > 0.68 ? 0xfff176 : intensity > 0.35 ? 0xffb300 : 0x795548;
    }

    return owner?.color ? Number.parseInt(owner.color.replace('#', ''), 16) : 0x6d7887;
}
