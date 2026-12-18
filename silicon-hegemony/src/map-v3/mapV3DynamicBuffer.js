import * as THREE from 'three';
import {
    MAP_V3_DYNAMIC_BOUNDS_RADIUS,
    MAP_V3_DYNAMIC_BUFFER_MIN_VERTICES,
} from './mapV3Constants.js';

export function nextPowerOfTwo(value) {
    let power = 1;
    while (power < value) {
        power *= 2;
    }
    return power;
}

export function markMapV3AttributeUpdated(attribute, componentCount) {
    if (!attribute) {
        return;
    }
    attribute.clearUpdateRanges?.();
    if (componentCount > 0) {
        attribute.addUpdateRange?.(0, componentCount);
        attribute.needsUpdate = true;
    }
}

export function ensureMapV3DynamicBufferCapacity(buffer, requiredVertices = 0) {
    const requiredVertexCapacity = Math.max(
        MAP_V3_DYNAMIC_BUFFER_MIN_VERTICES,
        Math.ceil(Math.max(0, requiredVertices)),
    );
    if (buffer.vertexCapacity >= requiredVertexCapacity && buffer.positionAttribute && buffer.colorAttribute) {
        return false;
    }

    buffer.vertexCapacity = nextPowerOfTwo(requiredVertexCapacity);
    buffer.positionArray = new Float32Array(buffer.vertexCapacity * 3);
    buffer.colorArray = new Float32Array(buffer.vertexCapacity * 3);
    buffer.positionAttribute = new THREE.BufferAttribute(buffer.positionArray, 3);
    buffer.colorAttribute = new THREE.BufferAttribute(buffer.colorArray, 3);
    buffer.positionAttribute.setUsage(THREE.DynamicDrawUsage);
    buffer.colorAttribute.setUsage(THREE.DynamicDrawUsage);
    buffer.geometry.setAttribute('position', buffer.positionAttribute);
    buffer.geometry.setAttribute('color', buffer.colorAttribute);
    Object.keys(buffer.scalarAttributes || {}).forEach((name) => {
        buffer.scalarArrays[name] = new Float32Array(buffer.vertexCapacity);
        buffer.scalarAttributes[name] = new THREE.BufferAttribute(buffer.scalarArrays[name], 1);
        buffer.scalarAttributes[name].setUsage(THREE.DynamicDrawUsage);
        buffer.geometry.setAttribute(name, buffer.scalarAttributes[name]);
    });
    return true;
}

export function createMapV3DynamicBufferGeometry(initialVertexCapacity = 0, scalarAttributeNames = []) {
    const geometry = new THREE.BufferGeometry();
    geometry.boundingSphere = new THREE.Sphere(new THREE.Vector3(0, 0, 0), MAP_V3_DYNAMIC_BOUNDS_RADIUS);
    const scalarArrays = {};
    const scalarAttributes = {};
    scalarAttributeNames.forEach((name) => {
        scalarArrays[name] = null;
        scalarAttributes[name] = null;
    });
    const buffer = {
        colorArray: null,
        colorAttribute: null,
        geometry,
        positionArray: null,
        positionAttribute: null,
        scalarArrays,
        scalarAttributes,
        vertexCapacity: 0,
        vertexCount: 0,
    };
    ensureMapV3DynamicBufferCapacity(buffer, initialVertexCapacity);
    geometry.setDrawRange(0, 0);
    return buffer;
}

export function updateMapV3DynamicBufferGeometry(buffer, { colors, positions, scalars = {}, vertexCount } = {}) {
    if (!buffer?.geometry) {
        return { reallocated: false, vertexCount: 0 };
    }

    const safeVertexCount = Math.max(0, Math.floor(Number(vertexCount) || 0));
    const reallocated = ensureMapV3DynamicBufferCapacity(buffer, safeVertexCount);
    const activeFloats = safeVertexCount * 3;

    if (activeFloats > 0 && positions && colors) {
        buffer.positionArray.set(positions.subarray(0, activeFloats));
        buffer.colorArray.set(colors.subarray(0, activeFloats));
        markMapV3AttributeUpdated(buffer.positionAttribute, activeFloats);
        markMapV3AttributeUpdated(buffer.colorAttribute, activeFloats);
        Object.entries(buffer.scalarAttributes || {}).forEach(([name, attribute]) => {
            const source = scalars[name];
            if (source) {
                buffer.scalarArrays[name].set(source.subarray(0, safeVertexCount));
                markMapV3AttributeUpdated(attribute, safeVertexCount);
            }
        });
    }

    buffer.vertexCount = safeVertexCount;
    buffer.geometry.setDrawRange(0, safeVertexCount);
    return { reallocated, vertexCount: safeVertexCount };
}

/**
 * 将 SoA 数据平面按需拷贝到动态 GPU BufferGeometry（支持只拷贝前 safeVertexCount 个有效槽位，
 * 若源数组本身就是稳定 TypedArray 则 zero intermediate array allocations）。
 */
export function syncMapV3SoAToDynamicBuffer(buffer, soaArrays, vertexCount) {
    if (!buffer?.geometry || !soaArrays) {
        return { reallocated: false, vertexCount: 0 };
    }

    const safeVertexCount = Math.max(0, Math.floor(Number(vertexCount) || 0));
    const reallocated = ensureMapV3DynamicBufferCapacity(buffer, safeVertexCount);
    const activeFloats = safeVertexCount * 3;

    if (activeFloats > 0) {
        buffer.positionArray.set(soaArrays.positions.subarray(0, activeFloats));
        buffer.colorArray.set(soaArrays.colors.subarray(0, activeFloats));
        markMapV3AttributeUpdated(buffer.positionAttribute, activeFloats);
        markMapV3AttributeUpdated(buffer.colorAttribute, activeFloats);
        const scalarNames = Object.keys(buffer.scalarAttributes || {});
        for (let i = 0; i < scalarNames.length; i += 1) {
            const name = scalarNames[i];
            const source = soaArrays.scalarMap?.[name];
            if (source) {
                buffer.scalarArrays[name].set(source.subarray(0, safeVertexCount));
                markMapV3AttributeUpdated(buffer.scalarAttributes[name], safeVertexCount);
            }
        }
    }

    buffer.vertexCount = safeVertexCount;
    buffer.geometry.setDrawRange(0, safeVertexCount);
    return { reallocated, vertexCount: safeVertexCount };
}
