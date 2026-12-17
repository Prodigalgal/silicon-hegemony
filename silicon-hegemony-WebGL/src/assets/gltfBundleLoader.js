/**
 * @file gltfBundleLoader.js
 * @description 外部 GLB/glTF 3D 美术资产加载与 InstancedMesh 槽位提取适配器：
 * - 允许美术团队在 Blender / Maya / Houdini 中制作任意写实或风格化 3D 模型并导出 .glb；
 * - 自动按节点/网格名称前缀将多部件模型归类至标准槽位（如 hull / accent / dark、natural / accent / glow、primary / secondary / accent、horseLegsA / cargoGrain 等）；
 * - 将材质底色自动烘焙进顶点色（兼容 vertexColors: true），合并为每个槽位单一 BufferGeometry，保证接入外部高精度模型依然零额外 DrawCall！
 */

import * as THREE from 'three';
import { ASSET_SLOT_SCHEMAS, validateGeometryBundle } from './artAssetContracts.js';
import { importUnitRig, mergeRigChannels } from './rig/importUnitRig.js';

let cachedGltfLoaderPromise = null;

async function getGltfLoader() {
    if (!cachedGltfLoaderPromise) {
        cachedGltfLoaderPromise = import('three/examples/jsm/loaders/GLTFLoader.js')
            .then((mod) => new mod.GLTFLoader());
    }
    return cachedGltfLoaderPromise;
}

const SLOT_MATCH_PATTERNS = Object.freeze({
    // unit_voxel
    hull: /(^|[_\-.])(hull|body|chassis|torso|main|base)($|[_\-.])/i,
    accent: /(^|[_\-.])(accent|turret|head|helmet|banner|flag|canopy|trim|wing|arm|emblem)($|[_\-.])/i,
    dark: /(^|[_\-.])(dark|track|wheel|weapon|gun|barrel|lance|spear|rifle|boots|chassis_dark)($|[_\-.])/i,
    // site_pbr
    natural: /(^|[_\-.])(natural|building|wall|roof|stone|wood|structure|body|main)($|[_\-.])/i,
    glow: /(^|[_\-.])(glow|emissive|light|window|holo|energy|neon)($|[_\-.])/i,
    // vehicle_tri
    primary: /(^|[_\-.])(primary|hull|body|chassis|fuselage|main)($|[_\-.])/i,
    secondary: /(^|[_\-.])(secondary|trim|cargo|wheel|track|frame|horse|wood)($|[_\-.])/i,
    // horse_cart 专属动态槽位
    horseLegsA: /(horse[_-]?legs[_-]?a|legs[_-]?a|trot[_-]?a)/i,
    horseLegsB: /(horse[_-]?legs[_-]?b|legs[_-]?b|trot[_-]?b)/i,
    cargoGrain: /(cargo[_-]?grain|grain|wheat|food)/i,
    cargoMaterials: /(cargo[_-]?mat|materials|timber|wood_cargo|stone_cargo)/i,
    cargoAmmo: /(cargo[_-]?ammo|ammo|supply|munitions|barrel)/i,
    cargoTrade: /(cargo[_-]?trade|trade|silk|merchant)/i,
    cargoRefugee: /(cargo[_-]?refugee|refugee|civilian_cargo)/i,
    // airdrop_crate 专属槽位
    crate: /(^|[_\-.])(crate|box|supply|chest|container)($|[_\-.])/i,
    parachute: /(^|[_\-.])(parachute|chute|canopy|shroud)($|[_\-.])/i,
    beacon: /(^|[_\-.])(beacon|flare|marker|signal)($|[_\-.])/i,
    // missile_tri 专属槽位
    body: /(^|[_\-.])(body|fuselage|airframe|nose|fin|warhead|nozzle)($|[_\-.])/i,
    thruster: /(^|[_\-.])(thruster|flame|plume|exhaust|afterburner|mach)($|[_\-.])/i,
});

function classifyMeshSlot(meshName, materialName, schemaName) {
    const schema = ASSET_SLOT_SCHEMAS[schemaName];
    if (!schema) return null;
    const allSlots = [...schema.required, ...schema.optional];
    const probe = `${meshName || ''} ${materialName || ''}`.trim();

    // 1. 优先精确槽位名匹配（最清晰的美术命名规范，例如 slot_accent / accent_turret）
    for (let i = 0; i < allSlots.length; i += 1) {
        const slot = allSlots[i];
        const lowerSlot = slot.toLowerCase();
        const lowerProbe = probe.toLowerCase();
        if (lowerProbe === lowerSlot || lowerProbe.includes(`slot_${lowerSlot}`) || lowerProbe.startsWith(`${lowerSlot}_`)) {
            return slot;
        }
    }

    // 2. 语义关键词匹配（优先匹配非主槽位，避免主槽位吞掉特殊部件）
    for (let i = allSlots.length - 1; i >= 0; i -= 1) {
        const slot = allSlots[i];
        const rx = SLOT_MATCH_PATTERNS[slot];
        if (rx && rx.test(probe)) {
            return slot;
        }
    }

    // 3. 兜底归入首个主槽位（hull / natural / primary）
    return schema.required[0];
}

function mergeBakedGeometries(geos) {
    if (!geos || geos.length === 0) return null;
    let totalVerts = 0;
    let hasAnyColor = false;
    const normalized = [];

    for (let i = 0; i < geos.length; i += 1) {
        const g = geos[i];
        const pos = g.getAttribute('position');
        if (!pos || pos.count <= 0) {
            continue;
        }
        if (!g.getAttribute('normal')) g.computeVertexNormals();
        if (g.getAttribute('color')) hasAnyColor = true;
        totalVerts += pos.count;
        normalized.push(g);
    }

    if (normalized.length === 0 || totalVerts === 0) return null;

    const positions = new Float32Array(totalVerts * 3);
    const normals = new Float32Array(totalVerts * 3);
    const colors = hasAnyColor ? new Float32Array(totalVerts * 3) : null;

    let offset = 0;
    for (let i = 0; i < normalized.length; i += 1) {
        const g = normalized[i];
        const pos = g.getAttribute('position');
        const norm = g.getAttribute('normal');
        const col = g.getAttribute('color');
        const count = pos.count;

        for (let v = 0; v < count; v += 1) {
            const o3 = (offset + v) * 3;
            positions[o3] = pos.getX(v);
            positions[o3 + 1] = pos.getY(v);
            positions[o3 + 2] = pos.getZ(v);
            normals[o3] = norm ? norm.getX(v) : 0;
            normals[o3 + 1] = norm ? norm.getY(v) : 1;
            normals[o3 + 2] = norm ? norm.getZ(v) : 0;
            if (colors) {
                if (col) {
                    colors[o3] = col.getX(v);
                    colors[o3 + 1] = col.getY(v);
                    colors[o3 + 2] = col.getZ(v);
                } else {
                    colors[o3] = 1;
                    colors[o3 + 1] = 1;
                    colors[o3 + 2] = 1;
                }
            }
        }
        offset += count;
    }

    const out = new THREE.BufferGeometry();
    out.setAttribute('position', new THREE.BufferAttribute(positions, 3));
    out.setAttribute('normal', new THREE.BufferAttribute(normals, 3));
    mergeRigChannels(out, normalized);
    if (colors) {
        out.setAttribute('color', new THREE.BufferAttribute(colors, 3));
    }
    out.computeBoundingBox();
    out.computeBoundingSphere();
    return out;
}

function createTinyDegeneratePlaceholder() {
    const geo = new THREE.BufferGeometry();
    geo.setAttribute('position', new THREE.Float32BufferAttribute([0, 0, 0, 0.0001, 0, 0, 0, 0.0001, 0], 3));
    geo.setAttribute('normal', new THREE.Float32BufferAttribute([0, 1, 0, 0, 1, 0, 0, 1, 0], 3));
    geo.setAttribute('color', new THREE.Float32BufferAttribute([1, 1, 1, 1, 1, 1, 1, 1, 1], 3));
    return geo;
}

/**
 * 从任意 Three.js Object3D / GLTF Scene 提取标准 InstancedMesh 槽位几何体包：
 * - 自动烘焙节点层级矩阵与清单配置的 scale / rotationY / offsetY；
 * - 若外部模型子网格无顶点色但带材质 baseColor，自动烘焙为顶点色以便零 DrawCall 合批！
 */
export function extractGeometryBundleFromObject3D(rootObject, schemaName, {
    assetId = 'external.asset',
    transform = null,
    bakeMaterialColor = true,
    fallbackBundle = null,
    rigSockets = null,
    skeleton = fallbackBundle?.hull?.userData.figureSkeleton ?? fallbackBundle?.hull?.userData.vehicleSkeleton,
} = {}) {
    const schema = ASSET_SLOT_SCHEMAS[schemaName];
    if (!schema || !rootObject) {
        throw new Error(`[gltfBundleLoader] invalid schema "${schemaName}" or empty rootObject for ${assetId}`);
    }

    rootObject.updateMatrixWorld(true);
    const rootTransform = new THREE.Matrix4();
    if (transform && typeof transform === 'object') {
        const q = new THREE.Quaternion().setFromEuler(new THREE.Euler(
            Number(transform.rotationX) || 0,
            Number(transform.rotationY) || 0,
            Number(transform.rotationZ) || 0,
            'YXZ',
        ));
        const sc = Number.isFinite(transform.scale) ? transform.scale : 1;
        const pos = new THREE.Vector3(
            Number(transform.offsetX) || 0,
            Number(transform.offsetY) || 0,
            Number(transform.offsetZ) || 0,
        );
        rootTransform.compose(pos, q, new THREE.Vector3(sc, sc, sc));
    }

    const slotBuckets = {};
    for (const slot of [...schema.required, ...schema.optional]) {
        slotBuckets[slot] = [];
    }

    const tmpMatrix = new THREE.Matrix4();
    const expectedNodes = schemaName === 'unit_voxel' ? new Set(Object.keys(rigSockets ?? {})) : new Set();
    const collect = (node) => {
        if (!node.isMesh || !node.geometry) return;
        if ((schemaName === 'unit_voxel' || schemaName === 'vehicle_tri') && node.isSkinnedMesh) {
            throw new TypeError(`Unsupported skinned unit mesh "${node.name}". Export rigid parts with named sockets or baked limb channels.`);
        }
        const mat = Array.isArray(node.material) ? node.material[0] : node.material;
        const slot = classifyMeshSlot(node.name, mat?.name, schemaName);
        if (!slot || !slotBuckets[slot]) return;

        const cloned = node.geometry.index ? node.geometry.toNonIndexed() : node.geometry.clone();
        cloned.userData = { ...node.geometry.userData };
        tmpMatrix.multiplyMatrices(rootTransform, node.matrixWorld);
        cloned.applyMatrix4(tmpMatrix);
        slotBuckets[slot].push(cloned);
        if (schemaName === 'unit_voxel') importUnitRig(cloned, node, tmpMatrix, skeleton, rigSockets);
        expectedNodes.delete(node.name);
        if (!cloned.getAttribute('normal')) cloned.computeVertexNormals();

        if (bakeMaterialColor && !cloned.getAttribute('color')) {
            const c = mat?.color?.isColor ? mat.color : new THREE.Color(0xffffff);
            const count = cloned.getAttribute('position').count;
            const colArr = new Float32Array(count * 3);
            for (let v = 0; v < count; v += 1) {
                colArr[v * 3] = c.r;
                colArr[v * 3 + 1] = c.g;
                colArr[v * 3 + 2] = c.b;
            }
            cloned.setAttribute('color', new THREE.BufferAttribute(colArr, 3));
        }

    };
    try {
        rootObject.traverse(collect);
        if (expectedNodes.size) throw new Error(`Unknown rig mesh: ${[...expectedNodes].join(', ')}`);
        if (!Object.values(slotBuckets).some((parts) => parts.length)) throw new Error(`Empty model for "${assetId}"`);
    } catch (error) {
        for (const parts of Object.values(slotBuckets)) for (const part of parts) part.dispose();
        throw error;
    }

    const bundle = {};
    for (const slot of [...schema.required, ...schema.optional]) {
        const merged = mergeBakedGeometries(slotBuckets[slot]);
        for (let i = 0; i < slotBuckets[slot].length; i += 1) {
            slotBuckets[slot][i].dispose();
        }
        if (merged) {
            if (merged.userData.figureSkeleton) merged.userData.authoredColors = merged.hasAttribute('color');
            if (schemaName === 'vehicle_tri' && fallbackBundle?.[slot]?.userData.vehiclePart) {
                merged.userData.vehiclePart = structuredClone(fallbackBundle[slot].userData.vehiclePart);
            }
            bundle[slot] = merged;
        } else if (schema.required.includes(slot)) {
            bundle[slot] = fallbackBundle?.[slot]
                ? fallbackBundle[slot].clone()
                : createTinyDegeneratePlaceholder();
        }
    }

    const check = validateGeometryBundle(assetId, bundle, schemaName);
    if (!check.valid) {
        Object.values(bundle).forEach((g) => g?.dispose?.());
        throw new Error(`[gltfBundleLoader] validation failed: ${check.errors.join('; ')}`);
    }
    return bundle;
}

/**
 * 异步加载外部 .glb/.gltf 模型并自动转为标准槽位 GeometryBundle。
 */
export async function loadGltfGeometryBundle(url, schemaName, options = {}) {
    const loader = await getGltfLoader();
    const gltf = await loader.loadAsync(url);
    try {
        return extractGeometryBundleFromObject3D(gltf.scene || gltf.scenes?.[0], schemaName, options);
    } finally {
        const resources = new Set();
        for (const root of gltf.scenes ?? [gltf.scene]) root?.traverse((node) => {
            if (!node.isMesh) return;
            resources.add(node.geometry);
            for (const mat of Array.isArray(node.material) ? node.material : [node.material]) {
                if (!mat) continue;
                resources.add(mat);
                for (const v of Object.values(mat)) if (v?.isTexture) resources.add(v);
            }
        });
        for (const resource of resources) resource?.dispose();
    }
}
