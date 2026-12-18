import React, { useEffect, useMemo, useRef } from 'react';
import {
    AdditiveBlending,
    BufferAttribute,
    BufferGeometry,
    Color,
    DoubleSide,
    Vector3,
} from 'three';
import {
    TOTAL_WAR_CONSTRUCTION_FRAGMENT_SHADER,
    TOTAL_WAR_CONSTRUCTION_VERTEX_SHADER,
    TOTAL_WAR_ENTITY_FRAGMENT_SHADER,
    TOTAL_WAR_ENTITY_VERTEX_SHADER,
} from './globeShaders.js';
import { TOTAL_WAR_CONSTRUCTION_PIXEL_SIZE, TOTAL_WAR_ENTITY_PIXEL_SIZE, TOTAL_WAR_MARCH_RIBBON_WIDTH } from './globeSettings.js';
import { ActionAnimationPrimitive } from './GlobeActionAnimations.jsx';

export const TotalWarEntityLayer = React.memo(({ entities, isInteracting, mapMode, pixelRatio, visible }) => {
    const geometry = useMemo(() => {
        const entityColor = new Color();
        const positions = new Float32Array(entities.length * 3);
        const colors = new Float32Array(entities.length * 3);
        const pointSizes = new Float32Array(entities.length);
        const kindCodes = new Float32Array(entities.length);
        const stateCodes = new Float32Array(entities.length);
        const hpRatios = new Float32Array(entities.length);

        entities.forEach((entity, index) => {
            positions.set(entity.position, index * 3);
            entityColor.set(resolveEntityPointColor(entity, mapMode));
            entityColor.toArray(colors, index * 3);
            pointSizes[index] = resolveEntityPointSize(entity) * pixelRatio;
            kindCodes[index] = Number.isFinite(entity.categoryCode) ? entity.categoryCode : 0;
            stateCodes[index] = Number.isFinite(entity.stateCode) ? entity.stateCode : 0;
            hpRatios[index] = Number.isFinite(entity.hpRatio) ? Math.max(0, Math.min(1, entity.hpRatio)) : 1;
        });

        const entityGeometry = new BufferGeometry();
        entityGeometry.setAttribute('position', new BufferAttribute(positions, 3));
        entityGeometry.setAttribute('color', new BufferAttribute(colors, 3));
        entityGeometry.setAttribute('markerSize', new BufferAttribute(pointSizes, 1));
        entityGeometry.setAttribute('entityKindCode', new BufferAttribute(kindCodes, 1));
        entityGeometry.setAttribute('entityStateCode', new BufferAttribute(stateCodes, 1));
        entityGeometry.setAttribute('entityHpRatio', new BufferAttribute(hpRatios, 1));
        entityGeometry.computeBoundingSphere();

        return entityGeometry;
    }, [entities, mapMode, pixelRatio]);

    useEffect(() => () => {
        geometry.dispose();
    }, [geometry]);

    const opacity = isInteracting ? 0.34 : mapMode === 'CYBER' ? 0.78 : 0.72;
    const materialRef = useRef(null);
    const materialArgs = useMemo(() => [{
        blending: AdditiveBlending,
        depthWrite: false,
        fragmentShader: TOTAL_WAR_ENTITY_FRAGMENT_SHADER,
        transparent: true,
        uniforms: {
            uOpacity: { value: 0.72 },
        },
        vertexColors: true,
        vertexShader: TOTAL_WAR_ENTITY_VERTEX_SHADER,
    }], []);

    useEffect(() => {
        if (materialRef.current) {
            materialRef.current.uniforms.uOpacity.value = opacity;
        }
    }, [opacity]);

    if (entities.length === 0) {
        return null;
    }

    return (
        <points geometry={geometry} raycast={() => null} renderOrder={5} visible={visible}>
            <shaderMaterial
                ref={materialRef}
                args={materialArgs}
                blending={AdditiveBlending}
                depthWrite={false}
                transparent
                vertexColors
            />
        </points>
    );
});

export const TotalWarMarchTrailLayer = React.memo(({ trails, isInteracting, mapMode, visible }) => {
    const geometry = useMemo(() => {
        const ribbonGeometry = buildTotalWarMarchRibbonGeometry(
            trails,
            {
                mapMode,
                width: TOTAL_WAR_MARCH_RIBBON_WIDTH,
            },
        );
        const trailGeometry = new BufferGeometry();
        trailGeometry.setAttribute('position', new BufferAttribute(ribbonGeometry.positions, 3));
        trailGeometry.setAttribute('color', new BufferAttribute(ribbonGeometry.colors, 3));
        trailGeometry.setIndex(new BufferAttribute(ribbonGeometry.indices, 1));
        trailGeometry.computeBoundingSphere();

        return trailGeometry;
    }, [mapMode, trails]);

    useEffect(() => () => {
        geometry.dispose();
    }, [geometry]);

    if (trails.length === 0) {
        return null;
    }

    return (
        <mesh geometry={geometry} raycast={() => null} renderOrder={4} visible={visible}>
            <meshBasicMaterial
                blending={AdditiveBlending}
                depthWrite={false}
                opacity={isInteracting ? 0.34 : 0.78}
                side={DoubleSide}
                transparent
                vertexColors={true}
            />
        </mesh>
    );
});

export const TotalWarConstructionSiteLayer = React.memo(({ sites, isInteracting, pixelRatio, visible }) => {
    const geometry = useMemo(() => {
        const siteColor = new Color();
        const positions = new Float32Array(sites.length * 3);
        const colors = new Float32Array(sites.length * 3);
        const pointSizes = new Float32Array(sites.length);
        const progressValues = new Float32Array(sites.length);
        const buildingTypeCodes = new Float32Array(sites.length);
        sites.forEach((site, index) => {
            positions.set(site.position, index * 3);
            siteColor.set(site.color || '#7df8ff');
            siteColor.toArray(colors, index * 3);
            pointSizes[index] = TOTAL_WAR_CONSTRUCTION_PIXEL_SIZE * pixelRatio;
            progressValues[index] = Number.isFinite(site.progress) ? Math.max(0, Math.min(1, site.progress)) : 0;
            buildingTypeCodes[index] = Number.isFinite(site.buildingTypeCode) ? site.buildingTypeCode : -1;
        });

        const siteGeometry = new BufferGeometry();
        siteGeometry.setAttribute('position', new BufferAttribute(positions, 3));
        siteGeometry.setAttribute('color', new BufferAttribute(colors, 3));
        siteGeometry.setAttribute('markerSize', new BufferAttribute(pointSizes, 1));
        siteGeometry.setAttribute('constructionProgress', new BufferAttribute(progressValues, 1));
        siteGeometry.setAttribute('buildingTypeCode', new BufferAttribute(buildingTypeCodes, 1));
        siteGeometry.computeBoundingSphere();

        return siteGeometry;
    }, [pixelRatio, sites]);

    useEffect(() => () => {
        geometry.dispose();
    }, [geometry]);

    const opacity = isInteracting ? 0.34 : 0.82;
    const materialRef = useRef(null);
    const materialArgs = useMemo(() => [{
        blending: AdditiveBlending,
        depthWrite: false,
        fragmentShader: TOTAL_WAR_CONSTRUCTION_FRAGMENT_SHADER,
        transparent: true,
        uniforms: {
            uOpacity: { value: 0.82 },
        },
        vertexColors: true,
        vertexShader: TOTAL_WAR_CONSTRUCTION_VERTEX_SHADER,
    }], []);

    useEffect(() => {
        if (materialRef.current) {
            materialRef.current.uniforms.uOpacity.value = opacity;
        }
    }, [opacity]);

    if (sites.length === 0) {
        return null;
    }

    return (
        <points geometry={geometry} raycast={() => null} renderOrder={5.5} visible={visible}>
            <shaderMaterial
                ref={materialRef}
                args={materialArgs}
                blending={AdditiveBlending}
                depthWrite={false}
                transparent
                vertexColors
            />
        </points>
    );
});

export const TotalWarCombatEffectLayer = React.memo(({ effects, pixelRatio }) => {
    if (effects.length === 0) {
        return null;
    }

    return (
        <>
            {effects.map((effect) => (
                <ActionAnimationPrimitive
                    animation={{
                        ...effect,
                        queueKey: null,
                    }}
                    key={effect.id}
                    onComplete={null}
                    pixelRatio={pixelRatio}
                    showPulse
                />
            ))}
        </>
    );
});

function resolveEntityPointSize(entity) {
    if (entity?.category === 'building') {
        return TOTAL_WAR_ENTITY_PIXEL_SIZE * 1.16;
    }

    if (entity?.category === 'vehicle') {
        return TOTAL_WAR_ENTITY_PIXEL_SIZE * 1.24;
    }

    if (entity?.state === 'attacking') {
        return TOTAL_WAR_ENTITY_PIXEL_SIZE * 1.12;
    }

    return TOTAL_WAR_ENTITY_PIXEL_SIZE;
}

function resolveEntityPointColor(entity, mapMode) {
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

function buildTotalWarMarchRibbonGeometry(trails, options = {}) {
    const positions = [];
    const colors = [];
    const indices = [];
    const width = Number.isFinite(options.width) ? options.width : TOTAL_WAR_MARCH_RIBBON_WIDTH;
    const coolColor = new Color(options.mapMode === 'CYBER' ? '#9ffbff' : '#e7fbff');
    const futureColor = new Color('#162433');
    const trailColor = new Color();
    const completedColor = new Color();
    const pendingColor = new Color();

    trails.forEach((trail) => {
        const path = trail.pathPositions;
        if (!path || path.length < 9) {
            return;
        }

        const from = new Vector3(path[0], path[1], path[2]);
        const current = new Vector3(path[3], path[4], path[5]);
        const target = new Vector3(path[6], path[7], path[8]);
        if (!isUsableTrailPoint(from) || !isUsableTrailPoint(current) || !isUsableTrailPoint(target)) {
            return;
        }

        trailColor.set(trail.color || '#7df8ff');
        completedColor.copy(trailColor).lerp(coolColor, 0.18);
        pendingColor.copy(trailColor).lerp(futureColor, 0.62);

        appendMarchRibbonSegment(positions, colors, indices, from, current, width, completedColor, 1);
        appendMarchRibbonSegment(positions, colors, indices, current, target, width * 0.66, pendingColor, 0.72);
        appendMarchRibbonArrow(positions, colors, indices, current, target, width, completedColor);
    });

    return {
        colors: new Float32Array(colors),
        indices: positions.length / 3 > 65535 ? new Uint32Array(indices) : new Uint16Array(indices),
        positions: new Float32Array(positions),
    };
}

function appendMarchRibbonSegment(positions, colors, indices, start, end, width, color, brightness) {
    if (start.distanceToSquared(end) <= 0.0000004) {
        return;
    }

    const startNormal = start.clone().normalize();
    const endNormal = end.clone().normalize();
    const direction = end.clone().sub(start);
    const startSide = new Vector3().crossVectors(startNormal, direction).normalize().multiplyScalar(width);
    const endSide = new Vector3().crossVectors(endNormal, direction).normalize().multiplyScalar(width);
    if (!Number.isFinite(startSide.x) || !Number.isFinite(endSide.x)) {
        return;
    }

    const vertexIndex = positions.length / 3;
    const vertices = [
        start.clone().add(startSide),
        start.clone().sub(startSide),
        end.clone().add(endSide),
        end.clone().sub(endSide),
    ];
    appendMarchRibbonVertices(positions, colors, vertices, color, brightness);
    indices.push(vertexIndex, vertexIndex + 1, vertexIndex + 2, vertexIndex + 2, vertexIndex + 1, vertexIndex + 3);
}

function appendMarchRibbonArrow(positions, colors, indices, current, target, width, color) {
    const direction = target.clone().sub(current);
    if (direction.lengthSq() <= 0.0000004) {
        return;
    }

    const normal = current.clone().normalize();
    const side = new Vector3().crossVectors(normal, direction).normalize();
    if (!Number.isFinite(side.x)) {
        return;
    }

    const radius = current.length();
    const arrowLength = width * 3.2;
    const tip = current.clone().add(direction.normalize().multiplyScalar(arrowLength)).normalize().multiplyScalar(radius);
    const baseCenter = current.clone().add(tip).multiplyScalar(0.5).normalize().multiplyScalar(radius);
    const baseHalfWidth = width * 1.5;
    const vertices = [
        tip,
        baseCenter.clone().add(side.clone().multiplyScalar(baseHalfWidth)),
        baseCenter.clone().sub(side.clone().multiplyScalar(baseHalfWidth)),
    ];
    const vertexIndex = positions.length / 3;
    appendMarchRibbonVertices(positions, colors, vertices, color, 1.16);
    indices.push(vertexIndex, vertexIndex + 1, vertexIndex + 2);
}

function appendMarchRibbonVertices(positions, colors, vertices, color, brightness) {
    const vertexColor = color.clone().multiplyScalar(brightness);
    vertices.forEach((vertex) => {
        positions.push(vertex.x, vertex.y, vertex.z);
        colors.push(vertexColor.r, vertexColor.g, vertexColor.b);
    });
}

function isUsableTrailPoint(point) {
    return Number.isFinite(point.x)
        && Number.isFinite(point.y)
        && Number.isFinite(point.z)
        && point.lengthSq() > 0.000001;
}
