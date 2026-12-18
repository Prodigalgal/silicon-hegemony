import * as THREE from 'three';
import {
    buildTotalWarCombatEffectLayerSignature,
    buildTotalWarDescriptorSignature,
    buildTotalWarEntityLayerSignature,
    buildTotalWarMarchTrailLayerSignature,
} from './mapV2LayerSignatures.js';
import { buildTotalWarSandboxDescriptors } from '../three/totalWarSandboxDescriptors.js';

const MAP_V2_BOUNDARY_OPACITY = 0.9;

const MAP_V2_CENTER_POINT_SIZE = 0.024;

const MAP_V2_CENTER_POINT_OPACITY = 0.98;

const TOTAL_WAR_ENTITY_POINT_SIZE = 0.026;

const TOTAL_WAR_ENTITY_POINT_OPACITY = 0.94;

const TOTAL_WAR_TRAIL_RADIUS = 1.031;

const TOTAL_WAR_TRAIL_OPACITY = 0.94;

const TOTAL_WAR_TRAIL_COMPLETED_BLEND = 0.28;

const TOTAL_WAR_TRAIL_PENDING_BLEND = 0.58;

const TOTAL_WAR_TRAIL_HIGHLIGHT_COLOR = new THREE.Color('#fff2c2');

const TOTAL_WAR_TRAIL_CYBER_HIGHLIGHT_COLOR = new THREE.Color('#efffff');

const TOTAL_WAR_TRAIL_PENDING_COLOR = new THREE.Color('#0d1926');

const TOTAL_WAR_COMBAT_EFFECT_LIMIT = 48;

const TOTAL_WAR_COMBAT_EFFECT_LINE_OPACITY = 0.96;

const TOTAL_WAR_COMBAT_EFFECT_POINT_SIZE = 0.04;

const TOTAL_WAR_COMBAT_EFFECT_POINT_OPACITY = 0.96;

const TOTAL_WAR_COMBAT_EFFECT_RADIUS = 1.034;

const TOTAL_WAR_COMBAT_EFFECT_KINDS = new Set([
    'building_damaged',
    'destroyed',
    'impact',
    'miss',
    'missile_intercept',
    'missile_launch',
    'occupation',
    'out_of_range',
    'projectile',
    'retreat',
    'strategic_impact',
]);

const TOTAL_WAR_STRATEGIC_MISSILE_EFFECT_KINDS = new Set([
    'missile_intercept',
    'missile_launch',
    'strategic_impact',
]);

export function createTotalWarMarchTrailLayer(runtime) {
    runtime.totalWarMarchTrailGeometry = new THREE.BufferGeometry();
    runtime.totalWarMarchTrailMaterial = new THREE.LineBasicMaterial({
        color: 0x7df8ff,
        depthWrite: false,
        opacity: 0.78,
        transparent: true,
        vertexColors: true,
    });
    runtime.totalWarMarchTrails = new THREE.LineSegments(
        runtime.totalWarMarchTrailGeometry,
        runtime.totalWarMarchTrailMaterial,
    );
    runtime.totalWarMarchTrails.renderOrder = 3.5;
    runtime.globeGroup.add(runtime.totalWarMarchTrails);
}

export function createTotalWarEntityLayer(runtime) {
    runtime.totalWarEntityGeometry = new THREE.BufferGeometry();
    runtime.totalWarEntityMaterial = new THREE.PointsMaterial({
        depthWrite: false,
        opacity: 0.78,
        size: TOTAL_WAR_ENTITY_POINT_SIZE,
        sizeAttenuation: true,
        transparent: true,
        vertexColors: true,
    });
    runtime.totalWarEntities = new THREE.Points(runtime.totalWarEntityGeometry, runtime.totalWarEntityMaterial);
    runtime.totalWarEntities.renderOrder = 4;
    runtime.globeGroup.add(runtime.totalWarEntities);
}

export function createTotalWarCombatEffectLayer(runtime) {
    runtime.totalWarCombatEffects = new THREE.Group();
    runtime.totalWarCombatEffects.renderOrder = 4.5;

    runtime.totalWarCombatEffectLineGeometry = new THREE.BufferGeometry();
    runtime.totalWarCombatEffectLineMaterial = new THREE.LineBasicMaterial({
        color: 0xffcf66,
        depthWrite: false,
        opacity: 0.86,
        transparent: true,
        vertexColors: true,
    });
    runtime.totalWarCombatEffectLines = new THREE.LineSegments(
        runtime.totalWarCombatEffectLineGeometry,
        runtime.totalWarCombatEffectLineMaterial,
    );
    runtime.totalWarCombatEffectLines.renderOrder = 4.6;
    runtime.totalWarCombatEffects.add(runtime.totalWarCombatEffectLines);

    runtime.totalWarCombatEffectPointGeometry = new THREE.BufferGeometry();
    runtime.totalWarCombatEffectPointMaterial = new THREE.PointsMaterial({
        depthWrite: false,
        opacity: 0.88,
        size: TOTAL_WAR_COMBAT_EFFECT_POINT_SIZE,
        sizeAttenuation: true,
        transparent: true,
        vertexColors: true,
    });
    runtime.totalWarCombatEffectPoints = new THREE.Points(
        runtime.totalWarCombatEffectPointGeometry,
        runtime.totalWarCombatEffectPointMaterial,
    );
    runtime.totalWarCombatEffectPoints.renderOrder = 4.7;
    runtime.totalWarCombatEffects.add(runtime.totalWarCombatEffectPoints);
    runtime.globeGroup.add(runtime.totalWarCombatEffects);
}

export function resolveTotalWarDescriptors(runtime, data = {}, territoryCatalog = null, mapMode = 'POLITICAL') {
    const signature = buildTotalWarDescriptorSignature(data, territoryCatalog, mapMode);
    if (signature === runtime.totalWarDescriptorSignature && runtime.totalWarDescriptors) {
        return runtime.totalWarDescriptors;
    }

    runtime.totalWarDescriptorSignature = signature;
    runtime.totalWarDescriptors = buildTotalWarSandboxDescriptors(
        data?.totalWarSandbox,
        data?.territories,
        data?.factions,
        territoryCatalog,
        {
            combatEffectRadius: TOTAL_WAR_COMBAT_EFFECT_RADIUS,
            marchTrailRadius: TOTAL_WAR_TRAIL_RADIUS,
            maxCombatEffects: TOTAL_WAR_COMBAT_EFFECT_LIMIT,
        },
    );
    return runtime.totalWarDescriptors;
}

export function updateTotalWarMarchTrailLayer(runtime, descriptors = {}, mapMode = 'POLITICAL') {
    const trails = descriptors.marchTrailDescriptors || [];
    const signature = buildTotalWarMarchTrailLayerSignature(trails, mapMode);
    if (signature === runtime.totalWarMarchTrailSignature) {
        return;
    }

    runtime.totalWarMarchTrailSignature = signature;
    runtime.totalWarMarchTrailGeometry.dispose();
    runtime.totalWarMarchTrailGeometry = new THREE.BufferGeometry();
    const buffers = buildMapV2MarchTrailBuffers(trails, mapMode);
    runtime.totalWarMarchTrailCount = buffers.trailCount;

    if (buffers.trailCount > 0) {
        runtime.totalWarMarchTrailGeometry.setAttribute('position', new THREE.BufferAttribute(buffers.positions, 3));
        runtime.totalWarMarchTrailGeometry.setAttribute('color', new THREE.BufferAttribute(buffers.colors, 3));
        runtime.totalWarMarchTrailGeometry.computeBoundingSphere();
    }
    runtime.totalWarMarchTrails.geometry = runtime.totalWarMarchTrailGeometry;
}

export function updateTotalWarEntityLayer(runtime, descriptors = {}, mapMode = 'POLITICAL') {
    const signature = buildTotalWarEntityLayerSignature(descriptors.entityDescriptors || [], mapMode);
    if (signature === runtime.totalWarEntitySignature) {
        return;
    }

    runtime.totalWarEntitySignature = signature;
    const entities = descriptors.entityDescriptors || [];
    runtime.totalWarEntityCount = entities.length;
    runtime.totalWarEntityGlyphSummary = summarizeMapV2TotalWarEntityGlyphs(entities);

    runtime.totalWarEntityGeometry.dispose();
    runtime.totalWarEntityGeometry = new THREE.BufferGeometry();
    if (entities.length > 0) {
        const positions = new Float32Array(entities.length * 3);
        const colors = new Float32Array(entities.length * 3);
        const color = new THREE.Color();
        entities.forEach((entity, index) => {
            positions.set(entity.position, index * 3);
            color.set(resolveTotalWarEntityColor(entity, mapMode));
            color.toArray(colors, index * 3);
        });
        runtime.totalWarEntityGeometry.setAttribute('position', new THREE.BufferAttribute(positions, 3));
        runtime.totalWarEntityGeometry.setAttribute('color', new THREE.BufferAttribute(colors, 3));
        runtime.totalWarEntityGeometry.computeBoundingSphere();
    }
    runtime.totalWarEntities.geometry = runtime.totalWarEntityGeometry;
}

export function updateTotalWarCombatEffectLayer(runtime, descriptors = {}, mapMode = 'POLITICAL') {
    const effects = descriptors.combatEffectDescriptors || [];
    const signature = buildTotalWarCombatEffectLayerSignature(effects, mapMode);
    if (signature === runtime.totalWarCombatEffectSignature) {
        return;
    }

    runtime.totalWarCombatEffectSignature = signature;
    const buffers = buildMapV2CombatEffectBuffers(effects, mapMode);
    runtime.totalWarCombatEffectCount = buffers.effectCount;
    runtime.totalWarCombatEffectLineCount = buffers.lineCount;
    runtime.totalWarCombatEffectPointCount = buffers.pointCount;

    runtime.totalWarCombatEffectLineGeometry.dispose();
    runtime.totalWarCombatEffectLineGeometry = new THREE.BufferGeometry();
    if (buffers.lineCount > 0) {
        runtime.totalWarCombatEffectLineGeometry.setAttribute(
            'position',
            new THREE.BufferAttribute(buffers.linePositions, 3),
        );
        runtime.totalWarCombatEffectLineGeometry.setAttribute(
            'color',
            new THREE.BufferAttribute(buffers.lineColors, 3),
        );
        runtime.totalWarCombatEffectLineGeometry.computeBoundingSphere();
    }
    runtime.totalWarCombatEffectLines.geometry = runtime.totalWarCombatEffectLineGeometry;

    runtime.totalWarCombatEffectPointGeometry.dispose();
    runtime.totalWarCombatEffectPointGeometry = new THREE.BufferGeometry();
    if (buffers.pointCount > 0) {
        runtime.totalWarCombatEffectPointGeometry.setAttribute(
            'position',
            new THREE.BufferAttribute(buffers.pointPositions, 3),
        );
        runtime.totalWarCombatEffectPointGeometry.setAttribute(
            'color',
            new THREE.BufferAttribute(buffers.pointColors, 3),
        );
        runtime.totalWarCombatEffectPointGeometry.computeBoundingSphere();
    }
    runtime.totalWarCombatEffectPoints.geometry = runtime.totalWarCombatEffectPointGeometry;
}

function resolveTotalWarEntityColor(entity, mapMode) {
    if (mapMode === 'CYBER' && entity?.category === 'building') {
        return '#48f4ff';
    }

    if (entity?.category === 'vehicle') {
        return '#ffd166';
    }

    if (entity?.category === 'building') {
        return '#dffbff';
    }

    return entity?.color || '#7df8ff';
}

function resolveTotalWarTrailColor(trail, mapMode) {
    if (mapMode === 'CYBER') {
        return '#9ffbff';
    }

    return trail?.color || '#7df8ff';
}

function resolveTotalWarCombatEffectColor(effect, mapMode) {
    if (mapMode === 'CYBER' && effect?.effectKind === 'missile_intercept') {
        return '#9ffbff';
    }

    if (TOTAL_WAR_STRATEGIC_MISSILE_EFFECT_KINDS.has(effect?.effectKind)) {
        return effect?.color || '#ffcf66';
    }

    if (effect?.effectKind === 'impact') {
        return effect?.color || '#ff4d6d';
    }

    return effect?.color || '#ffd166';
}

export function summarizeMapV2TotalWarEntityGlyphs(entities = []) {
    return entities.reduce((summary, entity) => {
        const next = {
            ...summary,
            total: summary.total + 1,
        };

        if (entity.category === 'unit') {
            next.units += 1;
        } else if (entity.category === 'vehicle') {
            next.vehicles += 1;
        } else if (entity.category === 'building') {
            next.buildings += 1;
        } else {
            next.unknown += 1;
        }

        if (entity.missionId) {
            next.withMission += 1;
        }
        if (entity.state === 'moving') {
            next.moving += 1;
        } else if (entity.state === 'attacking') {
            next.attacking += 1;
        } else if (entity.state === 'building') {
            next.constructing += 1;
        } else if (entity.state === 'disabled') {
            next.disabled += 1;
        }

        if (entity.hpRatio < 1) {
            next.damaged += 1;
        }
        if (entity.hpRatio > 0 && entity.hpRatio <= 0.35) {
            next.lowHp += 1;
        }

        return next;
    }, createEmptyTotalWarEntityGlyphSummary());
}

export function createEmptyTotalWarEntityGlyphSummary() {
    return {
        attacking: 0,
        buildings: 0,
        constructing: 0,
        damaged: 0,
        disabled: 0,
        lowHp: 0,
        moving: 0,
        total: 0,
        units: 0,
        unknown: 0,
        vehicles: 0,
        withMission: 0,
    };
}

export function buildMapV2MarchTrailBuffers(trails = [], mapMode = 'POLITICAL') {
    const validTrails = trails.filter((trail) => (
        trail?.pathPositions
        && trail.pathPositions.length >= 9
        && Array.from(trail.pathPositions).slice(0, 9).every(Number.isFinite)
    ));
    const positions = new Float32Array(validTrails.length * 12);
    const colors = new Float32Array(validTrails.length * 12);
    const color = new THREE.Color();

    validTrails.forEach((trail, index) => {
        const offset = index * 12;
        const path = trail.pathPositions;
        positions.set([
            path[0], path[1], path[2],
            path[3], path[4], path[5],
            path[3], path[4], path[5],
            path[6], path[7], path[8],
        ], offset);
        color.set(resolveTotalWarTrailColor(trail, mapMode));
        for (let vertex = 0; vertex < 4; vertex += 1) {
            color.toArray(colors, offset + vertex * 3);
        }
    });

    return {
        colors,
        positions,
        trailCount: validTrails.length,
    };
}

export function buildMapV2CombatEffectBuffers(effects = [], mapMode = 'POLITICAL') {
    const renderableEffects = [];
    let lineCount = 0;
    let pointCount = 0;

    effects.forEach((effect) => {
        if (!isSupportedTotalWarCombatEffect(effect)) {
            return;
        }

        const hasPoint = isFiniteVector3(effect.targetPosition);
        const hasLine = effect.pathStyle !== 'none' && isFiniteCombatEffectPath(effect.pathPositions);
        if (!hasPoint && !hasLine) {
            return;
        }

        renderableEffects.push({
            effect,
            hasLine,
            hasPoint,
        });
        if (hasLine) {
            lineCount += 1;
        }
        if (hasPoint) {
            pointCount += 1;
        }
    });

    const linePositions = new Float32Array(lineCount * 6);
    const lineColors = new Float32Array(lineCount * 6);
    const pointPositions = new Float32Array(pointCount * 3);
    const pointColors = new Float32Array(pointCount * 3);
    const color = new THREE.Color();
    let lineOffset = 0;
    let pointOffset = 0;

    renderableEffects.forEach(({ effect, hasLine, hasPoint }) => {
        color.set(resolveTotalWarCombatEffectColor(effect, mapMode));

        if (hasLine) {
            const path = effect.pathPositions;
            linePositions[lineOffset] = path[0];
            linePositions[lineOffset + 1] = path[1];
            linePositions[lineOffset + 2] = path[2];
            linePositions[lineOffset + 3] = path[3];
            linePositions[lineOffset + 4] = path[4];
            linePositions[lineOffset + 5] = path[5];
            color.toArray(lineColors, lineOffset);
            color.toArray(lineColors, lineOffset + 3);
            lineOffset += 6;
        }

        if (hasPoint) {
            pointPositions[pointOffset] = effect.targetPosition[0];
            pointPositions[pointOffset + 1] = effect.targetPosition[1];
            pointPositions[pointOffset + 2] = effect.targetPosition[2];
            color.toArray(pointColors, pointOffset);
            pointOffset += 3;
        }
    });

    return {
        effectCount: renderableEffects.length,
        lineColors,
        lineCount,
        linePositions,
        pointColors,
        pointCount,
        pointPositions,
    };
}

function isSupportedTotalWarCombatEffect(effect) {
    return Boolean(effect?.id && TOTAL_WAR_COMBAT_EFFECT_KINDS.has(effect.effectKind));
}

function isFiniteCombatEffectPath(pathPositions) {
    return Boolean(
        pathPositions
        && pathPositions.length >= 6
        && Number.isFinite(pathPositions[0])
        && Number.isFinite(pathPositions[1])
        && Number.isFinite(pathPositions[2])
        && Number.isFinite(pathPositions[3])
        && Number.isFinite(pathPositions[4])
        && Number.isFinite(pathPositions[5]),
    );
}

function isFiniteVector3(vector) {
    return Boolean(
        vector
        && vector.length >= 3
        && Number.isFinite(vector[0])
        && Number.isFinite(vector[1])
        && Number.isFinite(vector[2]),
    );
}
