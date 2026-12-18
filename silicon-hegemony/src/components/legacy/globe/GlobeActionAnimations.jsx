import React, { useEffect, useMemo, useRef } from 'react';
import {
    AdditiveBlending,
    BufferAttribute,
    BufferGeometry,
    Color,
} from 'three';
import { useFrame } from '@react-three/fiber';
import { ACTION_PULSE_FRAGMENT_SHADER, ACTION_PULSE_VERTEX_SHADER } from './globeShaders.js';

export const ActionAnimationLayer = React.memo(({ animations, onComplete, pixelRatio, showPulse = true }) => {
    if (animations.length === 0) {
        return null;
    }

    return (
        <>
            {animations.map((animation) => (
                <ActionAnimationPrimitive
                    animation={animation}
                    key={animation.id}
                    onComplete={onComplete}
                    pixelRatio={pixelRatio}
                    showPulse={showPulse}
                />
            ))}
        </>
    );
});

export const ActionAnimationPrimitive = React.memo(({ animation, onComplete, pixelRatio, showPulse }) => {
    const lineGeometry = useMemo(() => {
        if (!animation.pathPositions) {
            return null;
        }

        const geometry = new BufferGeometry();
        geometry.setAttribute('position', new BufferAttribute(animation.pathPositions, 3));
        geometry.setDrawRange(0, 2);
        geometry.computeBoundingSphere();
        return geometry;
    }, [animation.pathPositions]);
    const pulseGeometry = useMemo(() => {
        const geometry = new BufferGeometry();
        const color = new Color(animation.color);
        geometry.setAttribute('position', new BufferAttribute(new Float32Array(animation.targetPosition), 3));
        geometry.setAttribute('color', new BufferAttribute(new Float32Array(color.toArray()), 3));
        geometry.computeBoundingSphere();
        return geometry;
    }, [animation.color, animation.targetPosition]);
    const lineMaterialRef = useRef(null);
    const pulseMaterialRef = useRef(null);
    const startedAtRef = useRef(null);
    const completedRef = useRef(false);

    useEffect(() => () => {
        lineGeometry?.dispose();
        pulseGeometry.dispose();
    }, [lineGeometry, pulseGeometry]);

    useFrame(({ clock, invalidate }) => {
        if (completedRef.current) {
            return;
        }

        const now = clock.getElapsedTime() * 1000;
        if (startedAtRef.current === null) {
            startedAtRef.current = now;
        }

        const progress = Math.min(1, (now - startedAtRef.current) / animation.durationMs);
        if (lineGeometry && animation.pathPositions) {
            const vertexCount = animation.pathPositions.length / 3;
            lineGeometry.setDrawRange(0, Math.max(2, Math.ceil(vertexCount * progress)));
        }

        if (lineMaterialRef.current) {
            lineMaterialRef.current.opacity = Math.max(0, 0.82 * (1 - Math.max(0, progress - 0.72) / 0.28));
        }

        if (pulseMaterialRef.current) {
            pulseMaterialRef.current.uniforms.uProgress.value = progress;
            pulseMaterialRef.current.uniforms.uOpacity.value = Math.max(0, 0.9 * (1 - Math.max(0, progress - 0.82) / 0.18));
        }

        if (progress >= 1) {
            completedRef.current = true;
            onComplete?.(animation.queueKey);
            return;
        }

        invalidate();
    });

    return (
        <>
            {lineGeometry && animation.pathStyle === 'dashed' ? (
                <lineSegments geometry={lineGeometry} raycast={() => null} renderOrder={8}>
                    <lineBasicMaterial
                        ref={lineMaterialRef}
                        blending={AdditiveBlending}
                        color={animation.color}
                        depthWrite={false}
                        opacity={0.82}
                        transparent
                    />
                </lineSegments>
            ) : lineGeometry ? (
                <line geometry={lineGeometry} raycast={() => null} renderOrder={8}>
                    <lineBasicMaterial
                        ref={lineMaterialRef}
                        blending={AdditiveBlending}
                        color={animation.color}
                        depthWrite={false}
                        opacity={0.82}
                        transparent
                    />
                </line>
            ) : null}
            {showPulse ? (
                <points geometry={pulseGeometry} raycast={() => null} renderOrder={9}>
                    <shaderMaterial
                        ref={pulseMaterialRef}
                        args={[{
                            blending: AdditiveBlending,
                            depthWrite: false,
                            fragmentShader: ACTION_PULSE_FRAGMENT_SHADER,
                            transparent: true,
                            uniforms: {
                                uOpacity: { value: 0.9 },
                                uEffectCode: { value: animation.effectCode || 0 },
                                uPointSize: { value: animation.pulsePixelSize * pixelRatio },
                                uProgress: { value: 0 },
                            },
                            vertexShader: ACTION_PULSE_VERTEX_SHADER,
                            vertexColors: true,
                        }]}
                        blending={AdditiveBlending}
                        depthWrite={false}
                        transparent
                        vertexColors
                    />
                </points>
            ) : null}
        </>
    );
});

