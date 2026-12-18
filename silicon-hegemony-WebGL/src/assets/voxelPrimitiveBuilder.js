/**
 * @file voxelPrimitiveBuilder.js
 * @description 共享程序化体素建模与 GPU 骨骼关节烘焙工具集（位于 `src/assets/`，完全独立于渲染业务层）：
 * - 支持 box / cyl / cone / dodeca 原语组合并自动烘焙 `aLimbPivot` 与 `aLimbMeta`；
 * - 提供标准人形屈膝双腿、战马四拍奔腾腿、辐条木轮、装甲越野胎、履带负重轮与磁浮推进裙构造器。
 */

import * as THREE from 'three';
import { LIMB_IDS } from './rig/rigConstants.js';
import { roadWheelJoint } from './rig/vehicleJoints.js';
import { trackLoopPose } from './rig/trackLoop.js';
import { facetedSolid } from './facetedSolid.js';

function buildPrimitiveGeometry(sp) {
    let geo;
    if (sp.type === 'faceted') {
        geo = facetedSolid(sp);
    } else if (sp.type === 'cyl') {
        geo = new THREE.CylinderGeometry(
            sp.rt ?? sp.r ?? 0.1,
            sp.rb ?? sp.r ?? 0.1,
            sp.h ?? 0.2,
            sp.seg ?? 10,
        );
    } else if (sp.type === 'dodeca') {
        geo = new THREE.DodecahedronGeometry(sp.r ?? 0.12, 0);
        if (sp.sx || sp.sy || sp.sz) {
            geo.scale(sp.sx ?? 1, sp.sy ?? 1, sp.sz ?? 1);
        }
    } else if (sp.type === 'cone') {
        geo = new THREE.ConeGeometry(sp.r ?? 0.12, sp.h ?? 0.24, sp.seg ?? 7);
    } else {
        geo = new THREE.BoxGeometry(sp.w, sp.h, sp.d);
    }
    if (sp.rx || sp.ry || sp.rz) {
        const mat = new THREE.Matrix4().makeRotationFromEuler(
            new THREE.Euler(sp.rx || 0, sp.ry || 0, sp.rz || 0),
        );
        geo.applyMatrix4(mat);
    }
    geo.translate(sp.x || 0, sp.y || 0, sp.z || 0);
    return geo;
}

// Resolve once at bind time. Tapered, faceted ends can sit inside the nominal box.
function projectilePoint(sp, positions) {
    const origin = new THREE.Vector3(sp.x, sp.y, sp.z);
    if (sp.projectileSocket === 'center') return origin.toArray();
    const direction = new THREE.Vector3();
    if (sp.projectileSocket === 'front') direction.z = 1;
    else if (sp.projectileSocket === 'top') direction.y = 1;
    else if (sp.projectileSocket === 'bottom') direction.y = -1;
    else throw new RangeError(`Unknown projectile socket "${sp.projectileSocket}"`);
    direction.applyEuler(new THREE.Euler(sp.rx || 0, sp.ry || 0, sp.rz || 0));
    const ray = new THREE.Ray(origin, direction), triangle = new THREE.Triangle(), hit = new THREE.Vector3();
    for (let i = 0; i < positions.count; i += 3) {
        triangle.setFromAttributeAndIndices(positions, i, i + 1, i + 2);
        if (ray.intersectTriangle(triangle.a, triangle.b, triangle.c, false, hit)) return hit.toArray();
    }
    throw new Error('Projectile socket misses its primitive');
}

export function mergeBoxSpecs(specs = [], vertexColors = false) {
    const positions = [];
    const normals = [];
    const limbPivots = [];
    const limbMetas = [];
    const limbJoints = [];
    const handAnchors = [];
    const projectileSockets = [];
    let farCount = null;
    let mediumCount = null;
    const colors = vertexColors ? [] : null;
    const tint = vertexColors ? new THREE.Color() : null;
    let footprintRadiusSq = 0;
    const rearAxle = specs.reduce((nearest, part) => part.limb === LIMB_IDS.ROAD_WHEEL
        ? Math.min(nearest, part.pivot[2]) : nearest, Infinity);

    for (let s = 0; s < specs.length; s += 1) {
        const sp = specs[s];
        if (sp.detail >= 1) farCount ??= positions.length / 3;
        if (sp.detail >= 2) mediumCount ??= positions.length / 3;
        const geo = buildPrimitiveGeometry(sp);
        const nonIdx = geo.index ? geo.toNonIndexed() : geo;
        const pos = nonIdx.getAttribute('position');
        const norm = nonIdx.getAttribute('normal');
        const limbId = sp.limb ?? LIMB_IDS.RIGID;
        const [px, py, pz] = sp.pivot ?? [0, 0, 0];
        const amp = sp.amp ?? 1.0;
        const phaseOff = sp.phaseOff ?? 0.0;
        const kneeDrop = sp.equipment ?? sp.kneeDrop ?? 0;
        const wheelbase = limbId === LIMB_IDS.ROAD_WHEEL && phaseOff > 0 ? pz - rearAxle : 0;
        const [jx, jy, jz, jointKind] = sp.joint ?? [0, 0, 0, wheelbase];
        if (sp.projectileSocket) {
            projectileSockets.push({
                point: projectilePoint(sp, pos), pivot: [px, py, pz],
                meta: [limbId, amp, phaseOff, kneeDrop], joint: [jx, jy, jz, jointKind],
            });
        }
        if (tint) tint.setHex(sp.color ?? 0xffffff);

        for (let i = 0; i < pos.count; i += 1) {
            const x = pos.getX(i), y = pos.getY(i), z = pos.getZ(i);
            const nx = norm.getX(i), ny = norm.getY(i), nz = norm.getZ(i);
            const normalLength = Math.hypot(nx, ny, nz) || 1;
            positions.push(x, y, z);
            normals.push(nx / normalLength, ny / normalLength, nz / normalLength);
            if (colors) colors.push(tint.r, tint.g, tint.b);
            limbPivots.push(px, py, pz);
            limbMetas.push(limbId, amp, phaseOff, kneeDrop);
            limbJoints.push(jx, jy, jz, jointKind);
            if (!sp.decorative) footprintRadiusSq = Math.max(footprintRadiusSq, x * x + z * z);
        }
        if (sp.handAnchor && (limbId === LIMB_IDS.LEFT_ARM || limbId === LIMB_IDS.RIGHT_ARM ||
            limbId === LIMB_IDS.SHIELD_ARM || limbId === LIMB_IDS.BOW_DRAW_ARM)) {
            const [x, y, z] = sp.handAnchor;
            handAnchors.push({
                point: [x, y, z], pivot: [px, py, pz],
                meta: [limbId, amp, phaseOff, kneeDrop], joint: [jx, jy, jz, jointKind],
            });
        }
        geo.dispose();
        if (nonIdx !== geo) nonIdx.dispose();
    }

    const out = new THREE.BufferGeometry();
    out.setAttribute('position', new THREE.Float32BufferAttribute(positions, 3));
    out.setAttribute('normal', new THREE.Float32BufferAttribute(normals, 3));
    out.setAttribute('aLimbPivot', new THREE.Float32BufferAttribute(limbPivots, 3));
    out.setAttribute('aLimbMeta', new THREE.Float32BufferAttribute(limbMetas, 4));
    out.setAttribute('aLimbJoint', new THREE.Float32BufferAttribute(limbJoints, 4));
    if (colors) out.setAttribute('color', new THREE.Float32BufferAttribute(colors, 3));
    out.userData.battlefieldFootprintRadius = Math.sqrt(footprintRadiusSq);
    if (farCount != null) out.userData.detailVertexCounts = [farCount, mediumCount ?? positions.length / 3, positions.length / 3];
    if (handAnchors.length) out.userData.handAnchors = handAnchors;
    if (projectileSockets.length) out.userData.projectileSockets = projectileSockets;
    out.userData.independentWeaponJoints = specs.some(({ limb, joint }) => limb === LIMB_IDS.TURRET
        || limb === LIMB_IDS.BARREL || (limb === LIMB_IDS.ROTARY_BARREL && joint));
    out.computeBoundingSphere();
    return out;
}

export function makeArticulatedHorseLegs({
    xOff = 0.16,
    zFront = 0.30,
    zRear = -0.30,
    topY = 0.36,
    w = 0.105,
    d = 0.12,
    amp = 1.0,
    decorative = false,
} = {}) {
    const kneeDrop = topY * 0.48;
    const upperH = topY * 0.54;
    const upperY = topY - upperH * 0.46;
    const lowerH = topY * 0.42;
    const lowerY = topY * 0.29;
    const hoofH = Math.max(0.055, topY * 0.16);
    const hoofY = hoofH * 0.5;

    const oneLeg = (x, z, limbId, isRear) => {
        const pv = [x, topY, z];
        const uw = isRear ? w * 1.06 : w;
        const ud = isRear ? d * 1.12 : d;
        return [
            { x, y: upperY, z, w: uw, h: upperH, d: ud, limb: limbId, pivot: pv, amp, decorative },
            { x, y: lowerY, z: isRear ? z - 0.01 : z, w: w * 0.74, h: lowerH, d: d * 0.76, limb: limbId, pivot: pv, amp, kneeDrop, decorative },
            { x, y: hoofY, z: z + 0.012, w: w * 0.88, h: hoofH, d: d * 0.94, limb: limbId, pivot: pv, amp, kneeDrop, decorative, joint: [x, hoofH, z, 2] },
        ];
    };

    return [
        ...oneLeg(-xOff, zFront, LIMB_IDS.HORSE_FL, false),
        ...oneLeg(xOff, zFront, LIMB_IDS.HORSE_FR, false),
        ...oneLeg(-xOff, zRear, LIMB_IDS.HORSE_BL, true),
        ...oneLeg(xOff, zRear, LIMB_IDS.HORSE_BR, true),
    ];
}

export function makeSpokedWheel(x, y, z, { w = 0.09, r = 0.22, seg = 10, amp = 1.0, decorative = false, physical = false, steer = false } = {}) {
    const pv = [x, y, z];
    const spokeSpan = r * 1.88;
    const spokeThick = Math.max(0.04, r * 0.22);
    const rig = physical ? roadWheelJoint(pv, r, steer) : { limb: LIMB_IDS.WHEEL, pivot: pv, amp };
    return [
        { type: 'cyl', x, y, z, r, h: w, seg, rz: Math.PI * 0.5, decorative, ...rig },
        { x, y, z, w: w + 0.025, h: spokeSpan, d: spokeThick, decorative, ...rig },
        { x, y, z, w: w + 0.025, h: spokeThick, d: spokeSpan, decorative, ...rig },
    ];
}

export function makeArmoredWheel(x, y, z, { w = 0.13, r = 0.125, steer = false, decorative = false } = {}) {
    const rig = roadWheelJoint([x, y, z], r, steer);
    const lugSpan = r * 1.92;
    const lugThick = Math.max(0.036, r * 0.32);
    return [
        { type: 'cyl', x, y, z, r, h: w, seg: 8, rz: Math.PI * 0.5, decorative, ...rig },
        { x, y, z, w: w + 0.022, h: lugSpan, d: lugThick, decorative, ...rig },
        { x, y, z, w: w + 0.022, h: lugThick, d: lugSpan, decorative, ...rig },
    ];
}

function makeTrackRoadWheels(trackX, outerX, zList, y, r) {
    const out = [];
    const width = 0.040;
    for (let i = 0; i < zList.length; i += 1) {
        const z = zList[i];
        const rig = roadWheelJoint([outerX, y, z], r, false, trackX);
        out.push(
            { type: 'cyl', x: outerX, y, z, r, h: width, rz: Math.PI * 0.5, seg: 8, ...rig },
            { x: outerX, y, z, w: width + 0.018, h: r * 1.75, d: 0.024, decorative: true, ...rig },
            { x: outerX, y, z, w: width + 0.018, h: 0.024, d: r * 1.75, decorative: true, ...rig },
        );
    }
    return out;
}

export function makeTrackedUndercarriage({
    halfTrack, width, height, radius, rear, front, thickness, roadZ, roadY, roadRadius,
}) {
    const out = [];
    const perimeter = 2 * (front - rear + Math.PI * radius);
    const linkCount = Math.round(perimeter / 0.083);
    const pitch = perimeter / linkCount;
    for (const side of [-1, 1]) {
        const x = side * halfTrack;
        out.push(
            { x, y: height, z: (front + rear) * 0.5, w: width * 0.76, h: radius * 1.56, d: front - rear + radius },
            ...makeTrackRoadWheels(x, x + side * width * 0.38, roadZ, roadY, roadRadius),
        );
        for (let link = 0; link < linkCount; link += 1) {
            const distance = link * pitch;
            const [y, z, angle] = trackLoopPose(distance, radius, height, rear, front);
            out.push({
                x, y, z, w: width, h: thickness, d: pitch * 0.87, rx: angle,
                limb: LIMB_IDS.TRACK_LINK, pivot: [x, y, z], joint: [height, rear, front, angle],
                amp: radius, phaseOff: distance, kneeDrop: x,
            });
        }
    }
    return out;
}

export function makeHoverThrusterPods(xOff, zList, y = 0.12, r = 0.11) {
    const out = [];
    for (let i = 0; i < zList.length; i += 1) {
        const z = zList[i];
        for (const sx of [-1, 1]) {
            const x = sx * xOff;
            const pv = [x, y + 0.06, z];
            out.push(
                { type: 'cyl', x, y, z, rt: r * 1.1, rb: r * 0.72, h: 0.12, seg: 8, limb: LIMB_IDS.HOVER_THRUSTER, pivot: pv, amp: 1.0, phaseOff: i * 0.7 + sx * 0.4, decorative: true },
            );
        }
    }
    return out;
}

export function mergeColoredPrimitives(specs = []) {
    return mergeBoxSpecs(specs, true);
}
