import * as THREE from 'three';

export function bindConstructionReveal(mesh, capacity) {
    const cutoff = new THREE.InstancedBufferAttribute(new Float32Array(capacity), 1);
    cutoff.setUsage(THREE.DynamicDrawUsage);
    mesh.geometry.setAttribute('aConstructionCutoff', cutoff);
    mesh.material.customProgramCacheKey = () => 'construction-geometry-reveal';
    mesh.material.onBeforeCompile = (shader) => {
        shader.vertexShader = 'attribute float aConstructionCutoff;\nvarying float vConstructionDistance;\n' + shader.vertexShader;
        shader.vertexShader = shader.vertexShader.replace('#include <begin_vertex>',
            '#include <begin_vertex>\nvConstructionDistance = aConstructionCutoff - position.y;');
        shader.fragmentShader = 'varying float vConstructionDistance;\n' + shader.fragmentShader;
        shader.fragmentShader = shader.fragmentShader.replace('#include <clipping_planes_fragment>',
            '#include <clipping_planes_fragment>\nif (vConstructionDistance < 0.0) discard;');
    };
}
