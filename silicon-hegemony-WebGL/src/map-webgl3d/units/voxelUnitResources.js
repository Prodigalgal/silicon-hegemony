import * as THREE from 'three';
import { createMountPalette, describeMount } from '../../assets/rig/mountedRig.js';
import { BATTLEFIELD_ROLES, MAX_BATTLEFIELD_UNITS, SANDBOX_NEUTRAL_FACTION_ID, ZOMBIE_FACTION_ID } from '@silicon-hegemony/core/game/battlefield/battlefieldCatalog.js';
import { resolveUnitBodyScale } from './voxelUnitMatrices.js';
import { embeddedWorkModes } from '../../assets/rig/actionEquipment.js';
import { createBipedPoseBuffers, describeBipedLegs } from './groundedBipedPose.js';
import { createAttentionBuffers } from './humanPresence.js';
import { describeUnitHands } from './unitCarriedCargo.js';
import { buildCargoCrate } from '../../assets/people/cargoCrate.js';
import {
    applyLimbRigShader,
    attachAnimStateAttribute,
    createAnimStateAttribute,
    detachAnimStateAttribute,
} from '../../assets/rigAssetCatalog.js';

export const MAX_CARRIED_CRATES = 420;

export const MAX_RALLY_RINGS = 32;

export const MAX_DEATH_ANIMS = 96;

export const BRACKET_HALF_SIZE = 0.36;

const CONTACT_SHADOW_VERT = /* glsl */ `
varying vec2 vUv;
void main() {
    vUv = uv;
    gl_Position = projectionMatrix * modelViewMatrix * instanceMatrix * vec4(position, 1.0);
}
`;

const CONTACT_SHADOW_FRAG = /* glsl */ `
precision highp float;
varying vec2 vUv;
void main() {
    vec2 p = vUv * 2.0 - 1.0;
    float r2 = dot(p, p);
    if (r2 > 1.0) discard;
    float a = exp(-r2 * 3.6) * (1.0 - r2) * 0.44;
    if (a <= 0.005) discard;
    gl_FragColor = vec4(0.04, 0.05, 0.08, a);
}
`;

export function ensureFactionPalette(voxelRenderer, battlefieldSim, factions) {
    const fCount = battlefieldSim.factionIds.length;
    const assetRev = voxelRenderer.assetRegistry.revision ?? 0;
    if (
        fCount === voxelRenderer._paletteFCount
        && factions === voxelRenderer._paletteFactionsRef
        && assetRev === voxelRenderer._paletteAssetRev
        && voxelRenderer._facRgb.length >= fCount * 3
    ) {
        return;
    }
    voxelRenderer._paletteFCount = fCount;
    voxelRenderer._paletteFactionsRef = factions;
    voxelRenderer._paletteAssetRev = assetRev;
    const size = Math.max(1, fCount) * 3;
    if (voxelRenderer._facRgb.length < size) {
        voxelRenderer._facRgb = new Float32Array(size);
        voxelRenderer._indRgb = new Float32Array(size);
        voxelRenderer._silRgb = new Float32Array(size);
        voxelRenderer._civRgb = new Float32Array(size);
        voxelRenderer._wrkRgb = new Float32Array(size);
        voxelRenderer._milRgb = new Float32Array(size);
    }
    const pal = voxelRenderer.assetRegistry.getUnitPaletteProfiles();
    const indTint = new THREE.Color(pal.industrialTint || '#78716c');
    const silTint = new THREE.Color(pal.siliconTint || '#22d3ee');
    const indLerp = pal.industrialLerp ?? 0.16;
    const silLerp = pal.siliconLerp ?? 0.24;
    const civBase = new THREE.Color(pal.civilianBase || '#e0f2fe');
    const civLerp = pal.civilianFactionLerp ?? 0.18;
    const workerBase = new THREE.Color(pal.workerBase || '#f97316');
    const workerLerp = pal.workerFactionLerp ?? 0.22;
    const militiaBase = new THREE.Color(pal.militiaBase || '#9ca37c');
    const militiaLerp = pal.militiaFactionLerp ?? 0.46;
    const base = new THREE.Color();
    const tmp = new THREE.Color();

    for (let f = 0; f < fCount; f += 1) {
        const fid = battlefieldSim.factionIds[f];
        const isZombieFid = fid === ZOMBIE_FACTION_ID;
        base.set(isZombieFid ? '#65a30d' : (fid === SANDBOX_NEUTRAL_FACTION_ID ? '#94a3b8' : factions?.[fid]?.color || '#dc2626'));
        const o = f * 3;
        voxelRenderer._facRgb[o] = base.r; voxelRenderer._facRgb[o + 1] = base.g; voxelRenderer._facRgb[o + 2] = base.b;

        tmp.copy(base);
        if (!isZombieFid) tmp.lerp(indTint, indLerp);
        voxelRenderer._indRgb[o] = tmp.r; voxelRenderer._indRgb[o + 1] = tmp.g; voxelRenderer._indRgb[o + 2] = tmp.b;

        tmp.copy(base);
        if (!isZombieFid) tmp.lerp(silTint, silLerp);
        voxelRenderer._silRgb[o] = tmp.r; voxelRenderer._silRgb[o + 1] = tmp.g; voxelRenderer._silRgb[o + 2] = tmp.b;

        tmp.copy(civBase).lerp(base, civLerp);
        voxelRenderer._civRgb[o] = tmp.r; voxelRenderer._civRgb[o + 1] = tmp.g; voxelRenderer._civRgb[o + 2] = tmp.b;

        tmp.copy(workerBase).lerp(base, workerLerp);
        voxelRenderer._wrkRgb[o] = tmp.r; voxelRenderer._wrkRgb[o + 1] = tmp.g; voxelRenderer._wrkRgb[o + 2] = tmp.b;

        tmp.copy(militiaBase).lerp(base, militiaLerp);
        voxelRenderer._milRgb[o] = tmp.r; voxelRenderer._milRgb[o + 1] = tmp.g; voxelRenderer._milRgb[o + 2] = tmp.b;
    }
}

export function syncPaletteColors(voxelRenderer) {
    const pal = voxelRenderer.assetRegistry.getUnitPaletteProfiles();
    voxelRenderer._grainColor.set(pal.grainCrate || '#facc15');
    voxelRenderer._matCrateColor.set(pal.materialCrate || '#d97706');
    voxelRenderer._hitFlashColor.set(pal.hitFlash || '#fffbeb');
    voxelRenderer._energyFlashColor.set(pal.energyFlash || '#67e8f9');
    voxelRenderer._emberColor.set(pal.emberGlow || '#f97316');
    voxelRenderer._charColor.set(pal.charWreck || '#181b20');
}

function syncAuthoredColors(mesh, fallback, emissive) {
    const authored = Boolean(mesh.geometry.userData.authoredColors && mesh.geometry.getAttribute('color'));
    const material = mesh.material;
    if (material.vertexColors !== authored) {
        material.vertexColors = authored;
        material.needsUpdate = true;
    }
    material.color.setHex(authored ? 0xffffff : fallback);
    material.emissive.setHex(authored ? 0 : emissive ?? 0);
}

export function handleAssetUpdate(voxelRenderer, evt) {
    if (!evt) return;
    voxelRenderer._syncPaletteColors();
    const updatedSet = Array.isArray(evt.assetIds) && evt.assetIds.length > 0 ? new Set(evt.assetIds) : null;
    const swapBucket = (bucket) => {
        if (!bucket || !bucket.assetId) return;
        if (updatedSet && !updatedSet.has(bucket.assetId)) return;
        const nextBundle = voxelRenderer.assetRegistry.acquireGeometryBundle(bucket.assetId);
        if (!nextBundle) return;
        const prevHull = bucket.hullMesh.geometry;
        const prevAccent = bucket.accentMesh.geometry;
        const prevDark = bucket.darkMesh.geometry;
        detachAnimStateAttribute(prevHull);
        detachAnimStateAttribute(prevAccent);
        detachAnimStateAttribute(prevDark);
        bindUnitJoints(nextBundle, bucket.animStateAttr, bucket.rigStateAttr, bucket.rigControlsAttr, bucket.leftFootAttr, bucket.rightFootAttr);
        bucket.hullMesh.geometry = nextBundle.hull;
        bucket.accentMesh.geometry = nextBundle.accent;
        bucket.darkMesh.geometry = nextBundle.dark;
        syncAuthoredColors(bucket.accentMesh, bucket.cfg.accentHex, bucket.cfg.emissiveHex);
        syncAuthoredColors(bucket.darkMesh, bucket.cfg.darkHex);
        Object.assign(bucket, resolveUnitBodyScale(nextBundle, bucket.cfg, bucket.eraIndex));
        if (bucket.mount) {
            bucket.mount.rig = describeMount(nextBundle, bucket);
            bucket.mount.count.value = 0;
            bucket.mount.tracks.clear();
        }
        bucket.independentWeaponJoints = hasIndependentWeaponJoints(nextBundle);
        bucket.legs = bucket.reachData ? describeBipedLegs(nextBundle) : null;
        bucket.hands = bucket.reachData ? describeUnitHands(nextBundle, bucket) : null;
        bucket.embeddedTools = bucket.reachData ? embeddedWorkModes(nextBundle) : null;
        delete bucket.ragdollSkeleton;
        bucket.rigProfile = voxelRenderer.assetRegistry.getUnitRigProfile(bucket.rigProfileId);
        prevHull?.dispose?.();
        prevAccent?.dispose?.();
        prevDark?.dispose?.();
    };
    if (evt.type === 'manifest_updated') {
        for (const bucket of voxelRenderer._allBuckets ?? []) {
            const registry = voxelRenderer.assetRegistry;
            const cfg = registry.resolveUnitArchetype(bucket.cfg.role, bucket.eraIndex);
            bucket.rigProfileId = cfg?.rigProfileId ?? bucket.rigProfileId;
            bucket.rigProfile = registry.getUnitRigProfile(bucket.rigProfileId);
            bucket.animation = registry.getUnitAnimation(bucket.assetId);
        }
    }
    if (evt.type === 'asset_override' || (evt.type === 'manifest_updated' && updatedSet)) {
        const list = voxelRenderer._allBuckets || [];
        for (let i = 0; i < list.length; i += 1) {
            swapBucket(list[i]);
        }
    }
}

export function allocAnimBuffers(voxelRenderer, cap) {
    voxelRenderer._unitBuckets = new Array(cap);
    voxelRenderer._unitSlots = new Uint16Array(cap);
    voxelRenderer._bipedPose = createBipedPoseBuffers(cap);
    voxelRenderer._attention = createAttentionBuffers(cap);
    voxelRenderer._animPhase = new Float32Array(cap);
    voxelRenderer._animBlend = new Float32Array(cap);
    voxelRenderer._spawnAge = new Float32Array(cap);
    voxelRenderer._wasAlive = new Uint8Array(cap);
    voxelRenderer._prevHp = new Float32Array(cap);
    voxelRenderer._hitFlinch = new Float32Array(cap);
    voxelRenderer._prevRenderYaw = new Float32Array(cap);
    voxelRenderer._turnBank = new Float32Array(cap);
    voxelRenderer._prevSpeed = new Float32Array(cap);
    voxelRenderer._accelPitch = new Float32Array(cap);
    voxelRenderer._slopePitch = new Float32Array(cap);
    voxelRenderer._slopeRoll = new Float32Array(cap);
    voxelRenderer._steerAngle = new Float32Array(cap);
    voxelRenderer._suppBlend = new Float32Array(cap);
    voxelRenderer._lastWx = new Float32Array(cap);
    voxelRenderer._lastWy = new Float32Array(cap);
    voxelRenderer._lastWz = new Float32Array(cap);
    voxelRenderer._lastRole = new Uint8Array(cap);
    voxelRenderer._lastEra = new Uint8Array(cap);
    voxelRenderer._lastFIdx = new Uint8Array(cap);
    voxelRenderer._lastScale = new Float32Array(cap);
    voxelRenderer._lastTurretYaw = new Float32Array(cap);
    voxelRenderer._hitDirX = new Float32Array(cap);
    voxelRenderer._hitDirZ = new Float32Array(cap);
    voxelRenderer._hitPower = new Float32Array(cap);
    voxelRenderer._hitIsEnergy = new Uint8Array(cap);
    voxelRenderer._elevCacheX = new Float32Array(cap);
    voxelRenderer._elevCacheY = new Float32Array(cap);
    voxelRenderer._elevCacheVal = new Float32Array(cap);
    voxelRenderer._elevCacheValid = new Uint8Array(cap);
    voxelRenderer._trackedAliveSlots = new Int16Array(cap);
    voxelRenderer._inTrackedList = new Uint8Array(cap);
    voxelRenderer._trackedAliveCount = 0;
    for (let i = 0; i < cap; i += 1) {
        voxelRenderer._animPhase[i] = (i * 1.6180339) % (Math.PI * 2);
        voxelRenderer._spawnAge[i] = 1.0;
    }
}

export function initContactShadows(voxelRenderer) {
    const geo = new THREE.PlaneGeometry(1.0, 1.0);
    geo.rotateX(-Math.PI / 2);
    const mat = new THREE.ShaderMaterial({
        vertexShader: CONTACT_SHADOW_VERT,
        fragmentShader: CONTACT_SHADOW_FRAG,
        transparent: true,
        depthWrite: false,
        polygonOffset: true,
        polygonOffsetFactor: -1,
    });
    voxelRenderer.contactShadowMesh = new THREE.InstancedMesh(geo, mat, MAX_BATTLEFIELD_UNITS);
    voxelRenderer.contactShadowMesh.instanceMatrix.setUsage(THREE.DynamicDrawUsage);
    voxelRenderer.contactShadowMesh.frustumCulled = false;
    voxelRenderer.contactShadowMesh.renderOrder = 3;
    voxelRenderer.contactShadowMesh.count = 0;
    voxelRenderer.group.add(voxelRenderer.contactShadowMesh);
}

function bindUnitJoints(bundle, anim, state, controls, leftFoot, rightFoot) {
    for (const slot of ['hull', 'accent', 'dark']) {
        const geometry = bundle[slot];
        attachAnimStateAttribute(geometry, anim, state, controls);
        if (leftFoot && rightFoot) {
            geometry.setAttribute('aLeftFoot', leftFoot);
            geometry.setAttribute('aRightFoot', rightFoot);
        }
    }
}

function hasIndependentWeaponJoints(bundle) {
    return ['hull', 'accent', 'dark'].some((slot) => bundle[slot].userData.independentWeaponJoints);
}

function createUnitBucketFromConfig(voxelRenderer, cfg, eraIndex) {
    if (!voxelRenderer._limbTimeUniform) {
        voxelRenderer._limbTimeUniform = { value: 0 };
    }
    const limbTimeUniform = voxelRenderer._limbTimeUniform;
    const isAncient = eraIndex <= 1;
    const isSilicon = eraIndex >= 4;
    const bundle = voxelRenderer.assetRegistry.acquireGeometryBundle(cfg.assetId);
    const animStateAttr = createAnimStateAttribute(cfg.maxCount);
    const rigStateAttr = createAnimStateAttribute(cfg.maxCount);
    const rigControlsAttr = createAnimStateAttribute(cfg.maxCount, 4);
    const rigProfileId = cfg.rigProfileId || 'biped_modern';
    const rigProfile = voxelRenderer.assetRegistry.getUnitRigProfile(rigProfileId);
    const usesFootRig = !rigProfile.isVehicle && !rigProfile.isMounted;
    const mount = rigProfile.isMounted ? createMountPalette(cfg.maxCount) : null;
    // The same two vec4 slots are available to non-mounted chassis.
    const axles = Boolean(rigProfile.isVehicle && !rigProfile.isMounted);
    const leftFootAttr = usesFootRig || axles ? createAnimStateAttribute(cfg.maxCount) : null;
    const rightFootAttr = usesFootRig || axles ? createAnimStateAttribute(cfg.maxCount) : null;
    bindUnitJoints(bundle, animStateAttr, rigStateAttr, rigControlsAttr, leftFootAttr, rightFootAttr);

    const hullMat = applyLimbRigShader(new THREE.MeshStandardMaterial({
        color: 0xffffff,
        roughness: cfg.roughness ?? (isAncient ? 0.68 : (isSilicon ? 0.34 : 0.62)),
        metalness: cfg.metalness ?? (isAncient ? 0.12 : (isSilicon ? 0.62 : 0.14)),
        flatShading: true,
    }), limbTimeUniform, voxelRenderer._ragdollUniform, usesFootRig, voxelRenderer._hands.uniform, mount, axles);

    const accentMatOpts = {
        color: cfg.accentHex,
        roughness: isSilicon ? 0.28 : 0.56,
        metalness: cfg.role === BATTLEFIELD_ROLES.CAPTAIN ? (isAncient ? 0.35 : 0.45) : (isSilicon ? 0.42 : (isAncient ? 0.18 : 0.12)),
        flatShading: true,
    };
    if (cfg.emissiveHex) {
        accentMatOpts.emissive = new THREE.Color(cfg.emissiveHex);
        accentMatOpts.emissiveIntensity = 0.65;
    }
    const accentMat = applyLimbRigShader(new THREE.MeshStandardMaterial(accentMatOpts), limbTimeUniform, voxelRenderer._ragdollUniform, usesFootRig, voxelRenderer._hands.uniform, mount, axles);

    const darkMat = applyLimbRigShader(new THREE.MeshStandardMaterial({
        color: cfg.darkHex,
        roughness: isAncient ? 0.84 : (isSilicon ? 0.46 : 0.78),
        metalness: isAncient ? 0.14 : (isSilicon ? 0.52 : 0.24),
        flatShading: true,
    }), limbTimeUniform, voxelRenderer._ragdollUniform, usesFootRig, voxelRenderer._hands.uniform, mount, axles);

    const hullMesh = new THREE.InstancedMesh(bundle.hull, hullMat, cfg.maxCount);
    const accentMesh = new THREE.InstancedMesh(bundle.accent, accentMat, cfg.maxCount);
    const darkMesh = new THREE.InstancedMesh(bundle.dark, darkMat, cfg.maxCount);
    syncAuthoredColors(accentMesh, cfg.accentHex, cfg.emissiveHex);
    syncAuthoredColors(darkMesh, cfg.darkHex);
    const dimensions = resolveUnitBodyScale(bundle, cfg, eraIndex);
    if (mount) mount.rig = describeMount(bundle, dimensions);

    hullMesh.instanceMatrix.setUsage(THREE.DynamicDrawUsage);
    accentMesh.instanceMatrix.setUsage(THREE.DynamicDrawUsage);
    darkMesh.instanceMatrix.setUsage(THREE.DynamicDrawUsage);
    const hullColAttr = new THREE.InstancedBufferAttribute(new Float32Array(cfg.maxCount * 3), 3);
    hullColAttr.setUsage(THREE.DynamicDrawUsage);
    hullMesh.instanceColor = hullColAttr;
    hullMesh.frustumCulled = false;
    accentMesh.frustumCulled = false;
    darkMesh.frustumCulled = false;
    hullMesh.count = 0;
    accentMesh.count = 0;
    darkMesh.count = 0;
    hullMesh.visible = false;
    accentMesh.visible = false;
    darkMesh.visible = false;

    voxelRenderer.group.add(hullMesh, accentMesh, darkMesh);
    const bucket = {
        cfg,
        eraIndex,
        assetId: cfg.assetId,
        rigProfileId,
        rigProfile,
        animation: voxelRenderer.assetRegistry.getUnitAnimation(cfg.assetId),
        ...dimensions,
        animStateAttr,
        rigStateAttr,
        rigControlsAttr,
        leftFootAttr,
        rightFootAttr,
        legs: usesFootRig ? describeBipedLegs(bundle) : null,
        mount,
        hands: usesFootRig ? describeUnitHands(bundle, dimensions) : null,
        embeddedTools: usesFootRig ? embeddedWorkModes(bundle) : null,
        reachData: usesFootRig ? voxelRenderer._hands.data : null,
        independentWeaponJoints: hasIndependentWeaponJoints(bundle),
        hullMesh,
        accentMesh,
        darkMesh,
        unitIndices: new Int16Array(cfg.maxCount),
        unitUids: new Uint32Array(cfg.maxCount),
        cursor: 0,
        liveCount: 0,
    };
    voxelRenderer._allBuckets.push(bucket);
    return bucket;
}

export function ensureUnitEraBucket(voxelRenderer, role, eraIndex = 3) {
    const era = Math.max(0, Math.min(4, Number.isFinite(eraIndex) ? (eraIndex | 0) : 3));
    const eraArr = voxelRenderer.eraBuckets[era];
    if (eraArr && eraArr[role]) return eraArr[role];
    const cfg = voxelRenderer.assetRegistry.resolveUnitArchetype(role, era);
    if (!cfg) {
        return voxelRenderer.buckets[role] || voxelRenderer.ancientBuckets[role] || null;
    }
    const bucket = createUnitBucketFromConfig(voxelRenderer, cfg, era);
    if (eraArr) eraArr[role] = bucket;
    return bucket;
}

export function initBuckets(voxelRenderer) {
    if (!voxelRenderer._limbTimeUniform) {
        voxelRenderer._limbTimeUniform = { value: 0 };
    }
    voxelRenderer.eraBuckets = [
        new Array(voxelRenderer.buckets.length),
        new Array(voxelRenderer.buckets.length),
        new Array(voxelRenderer.buckets.length),
        new Array(voxelRenderer.buckets.length),
        new Array(voxelRenderer.buckets.length),
    ];
    voxelRenderer._allBuckets = [];

    // 预构建 Era 3 现代基准桶并挂载至 this.buckets（保证向后兼容与热替换即刻生效）
    const eraSpecs = voxelRenderer.assetRegistry.getUnitEraArchetypeSpecs();
    const era3List = eraSpecs?.[3] || voxelRenderer.assetRegistry.getUnitBucketSpecs().modern;
    for (let i = 0; i < era3List.length; i += 1) {
        const cfg = era3List[i];
        const b = createUnitBucketFromConfig(voxelRenderer, cfg, 3);
        voxelRenderer.eraBuckets[3][cfg.role] = b;
        voxelRenderer.buckets[cfg.role] = b;
    }

    // 预构建 Era 0/1 古代核心桶并挂载至 this.ancientBuckets（兼容既有古代桶直接引用）
    const ancList = voxelRenderer.assetRegistry.getUnitBucketSpecs().ancient;
    for (let i = 0; i < ancList.length; i += 1) {
        const cfg = ancList[i];
        const primaryEra = (
            cfg.role === BATTLEFIELD_ROLES.TANK
            || cfg.role === BATTLEFIELD_ROLES.ARTILLERY
            || cfg.role === BATTLEFIELD_ROLES.MG_TROOPER
        ) ? 1 : 0;
        const b = createUnitBucketFromConfig(voxelRenderer, cfg, primaryEra);
        voxelRenderer.eraBuckets[primaryEra][cfg.role] = b;
        voxelRenderer.ancientBuckets[cfg.role] = b;
    }
}

export function initRallyRings(voxelRenderer) {
    // 4 角战术选框 + 前方行军方向尖括号（彻底删除旧版平面黄圆环，还原真实 RTS 硬朗指挥美学！）
    const positions = [];
    const indices = [];
    const addQuad = (ax, az, bx, bz, cx, cz, dx, dz, y = 0.02) => {
        const base = positions.length / 3;
        positions.push(ax, y, az, bx, y, bz, cx, y, cz, dx, y, dz);
        indices.push(base, base + 1, base + 2, base, base + 2, base + 3);
    };
    const r = BRACKET_HALF_SIZE;
    const arm = 0.14;
    const t = 0.036;
    // 四个 L 形拐角战术括号（精致紧凑，贴合 RTS 军官脚底）
    const corners = [
        [-1, -1],
        [1, -1],
        [1, 1],
        [-1, 1],
    ];
    for (let c = 0; c < 4; c += 1) {
        const sx = corners[c][0];
        const sz = corners[c][1];
        const ox = sx * r;
        const oz = sz * r;
        // 沿 X 臂
        addQuad(ox, oz, ox - sx * arm, oz, ox - sx * arm, oz - sz * t, ox, oz - sz * t);
        // 沿 Z 臂
        addQuad(ox, oz, ox - sx * t, oz, ox - sx * t, oz - sz * arm, ox, oz - sz * arm);
    }
    // 正前方双层方向行军尖箭头（沿 +Z 指向军团推进方向！）
    addQuad(0, 0.54, -0.15, 0.38, -0.10, 0.35, 0, 0.46);
    addQuad(0, 0.54, 0, 0.46, 0.10, 0.35, 0.15, 0.38);

    const bracketGeo = new THREE.BufferGeometry();
    bracketGeo.setAttribute('position', new THREE.Float32BufferAttribute(positions, 3));
    bracketGeo.setIndex(indices);
    bracketGeo.computeVertexNormals();

    const bracketMat = new THREE.MeshBasicMaterial({
        color: 0xffffff,
        transparent: true,
        opacity: 0.76,
        side: THREE.DoubleSide,
        depthWrite: false,
        blending: THREE.AdditiveBlending,
    });
    voxelRenderer.rallyRingMesh = new THREE.InstancedMesh(bracketGeo, bracketMat, MAX_RALLY_RINGS);
    voxelRenderer.rallyRingMesh.instanceMatrix.setUsage(THREE.DynamicDrawUsage);
    const rallyColAttr = new THREE.InstancedBufferAttribute(new Float32Array(MAX_RALLY_RINGS * 3), 3);
    rallyColAttr.setUsage(THREE.DynamicDrawUsage);
    voxelRenderer.rallyRingMesh.instanceColor = rallyColAttr;
    voxelRenderer.rallyRingMesh.frustumCulled = false;
    voxelRenderer.rallyRingMesh.renderOrder = 7;
    voxelRenderer.rallyRingMesh.count = 0;
    voxelRenderer.rallyRingMesh.visible = false;
    voxelRenderer.rallyBracketMesh = voxelRenderer.rallyRingMesh;
    voxelRenderer.group.add(voxelRenderer.rallyRingMesh);
}

export function initCarryCrates(voxelRenderer) {
    const boxGeo = buildCargoCrate();
    const boxMat = new THREE.MeshStandardMaterial({
        vertexColors: true,
        color: 0xffffff,
        roughness: 0.68,
        metalness: 0.12,
        flatShading: true,
    });
    voxelRenderer.carryCrateMesh = new THREE.InstancedMesh(boxGeo, boxMat, MAX_CARRIED_CRATES);
    voxelRenderer.carryCrateMesh.instanceMatrix.setUsage(THREE.DynamicDrawUsage);
    const crateColAttr = new THREE.InstancedBufferAttribute(new Float32Array(MAX_CARRIED_CRATES * 3), 3);
    crateColAttr.setUsage(THREE.DynamicDrawUsage);
    voxelRenderer.carryCrateMesh.instanceColor = crateColAttr;
    voxelRenderer.carryCrateMesh.frustumCulled = false;
    voxelRenderer.carryCrateMesh.count = 0;
    voxelRenderer.carryCrateMesh.visible = false;
    voxelRenderer.group.add(voxelRenderer.carryCrateMesh);
}
