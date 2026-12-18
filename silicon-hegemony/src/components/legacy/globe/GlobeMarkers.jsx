import React, { useEffect, useMemo, useRef } from 'react';
import {
    AdditiveBlending,
    BufferAttribute,
    BufferGeometry,
    Color,
} from 'three';
import {
    CAPITAL_BADGE_FRAGMENT_SHADER,
    CAPITAL_BADGE_VERTEX_SHADER,
    GAMEPLAY_ICON_FRAGMENT_SHADER,
    GAMEPLAY_ICON_VERTEX_SHADER,
    ROUND_POINT_FRAGMENT_SHADER,
    ROUND_POINT_VERTEX_SHADER,
} from './globeShaders.js';
import { CENTER_POINT_INTERACTING_PIXEL_SIZE, CENTER_POINT_PIXEL_SIZE } from './globeSettings.js';
import { resolveCenterPointOpacity } from './globeViewMath.js';

export const CenterPointLayer = React.memo(({ cameraDistance, geometry, isInteracting, mapMode, pixelRatio, visible }) => {
    const materialRef = useRef(null);
    const materialArgs = useMemo(() => [{
        blending: AdditiveBlending,
        depthWrite: false,
        fragmentShader: ROUND_POINT_FRAGMENT_SHADER,
        transparent: true,
        uniforms: {
            uOpacity: { value: 0.34 },
            uPointSize: { value: CENTER_POINT_PIXEL_SIZE },
        },
        vertexColors: true,
        vertexShader: ROUND_POINT_VERTEX_SHADER,
    }], []);

    useEffect(() => {
        if (!materialRef.current) {
            return;
        }

        materialRef.current.uniforms.uOpacity.value = resolveCenterPointOpacity(mapMode, isInteracting, cameraDistance);
        materialRef.current.uniforms.uPointSize.value = (isInteracting ? CENTER_POINT_INTERACTING_PIXEL_SIZE : CENTER_POINT_PIXEL_SIZE) * pixelRatio;
    }, [cameraDistance, isInteracting, mapMode, pixelRatio]);

    return (
        <points geometry={geometry} visible={visible}>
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

export const CapitalMarkerLayer = React.memo(({ isInteracting, mapMode, markers, pixelRatio, visible }) => {
    const geometry = useMemo(() => {
        const markerColor = new Color();
        const positions = new Float32Array(markers.length * 3);
        const colors = new Float32Array(markers.length * 3);
        const pointSizes = new Float32Array(markers.length);

        markers.forEach((marker, index) => {
            positions.set(marker.position, index * 3);
            markerColor.set(marker.color);
            markerColor.toArray(colors, index * 3);
            pointSizes[index] = marker.pixelSize * pixelRatio;
        });

        const markerGeometry = new BufferGeometry();
        markerGeometry.setAttribute('position', new BufferAttribute(positions, 3));
        markerGeometry.setAttribute('color', new BufferAttribute(colors, 3));
        markerGeometry.setAttribute('markerSize', new BufferAttribute(pointSizes, 1));

        return markerGeometry;
    }, [markers, pixelRatio]);

    useEffect(() => () => {
        geometry.dispose();
    }, [geometry]);

    const opacity = isInteracting ? 0.48 : mapMode === 'CYBER' ? 0.98 : 0.9;
    const materialRef = useRef(null);
    const materialArgs = useMemo(() => [{
        blending: AdditiveBlending,
        depthWrite: false,
        fragmentShader: CAPITAL_BADGE_FRAGMENT_SHADER,
        transparent: true,
        uniforms: {
            uOpacity: { value: 0.9 },
        },
        vertexColors: true,
        vertexShader: CAPITAL_BADGE_VERTEX_SHADER,
    }], []);

    useEffect(() => {
        if (materialRef.current) {
            materialRef.current.uniforms.uOpacity.value = opacity;
        }
    }, [opacity]);

    if (markers.length === 0) {
        return null;
    }

    return (
        <points geometry={geometry} raycast={() => null} renderOrder={7} visible={visible}>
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

export const GameplayIconLayer = React.memo(({ icons, isInteracting, mapMode, pixelRatio, visible }) => {
    const geometry = useMemo(() => {
        const iconColor = new Color();
        const positions = new Float32Array(icons.length * 3);
        const colors = new Float32Array(icons.length * 3);
        const pointSizes = new Float32Array(icons.length);
        const iconKinds = new Float32Array(icons.length);

        icons.forEach((icon, index) => {
            positions.set(icon.position, index * 3);
            iconColor.set(icon.color);
            iconColor.toArray(colors, index * 3);
            pointSizes[index] = icon.pixelSize * pixelRatio;
            iconKinds[index] = icon.iconKindCode;
        });

        const iconGeometry = new BufferGeometry();
        iconGeometry.setAttribute('position', new BufferAttribute(positions, 3));
        iconGeometry.setAttribute('color', new BufferAttribute(colors, 3));
        iconGeometry.setAttribute('iconSize', new BufferAttribute(pointSizes, 1));
        iconGeometry.setAttribute('iconKindCode', new BufferAttribute(iconKinds, 1));
        iconGeometry.computeBoundingSphere();

        return iconGeometry;
    }, [icons, pixelRatio]);

    useEffect(() => () => {
        geometry.dispose();
    }, [geometry]);

    const opacity = isInteracting ? 0.36 : mapMode === 'POLITICAL' ? 0.82 : 0.92;
    const materialRef = useRef(null);
    const materialArgs = useMemo(() => [{
        blending: AdditiveBlending,
        depthWrite: false,
        fragmentShader: GAMEPLAY_ICON_FRAGMENT_SHADER,
        transparent: true,
        uniforms: {
            uOpacity: { value: 0.9 },
        },
        vertexColors: true,
        vertexShader: GAMEPLAY_ICON_VERTEX_SHADER,
    }], []);

    useEffect(() => {
        if (materialRef.current) {
            materialRef.current.uniforms.uOpacity.value = opacity;
        }
    }, [opacity]);

    if (icons.length === 0) {
        return null;
    }

    return (
        <points geometry={geometry} raycast={() => null} renderOrder={6} visible={visible}>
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
