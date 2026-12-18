import { DataTexture, FloatType, NearestFilter, RGBAFormat, Vector3 } from 'three';
import { LIMB_IDS as L } from './rigConstants.js';

// Four articulated chains and an independent rider above the saddle.
export const RIDER_SPINE = 12;
export const REIN_LINKS = 6;
export const FIRST_REIN = RIDER_SPINE + 1;
const BONES = FIRST_REIN + 2 * REIN_LINKS;
const ROW = BONES * 16;

export function describeMount(bundle, dimensions) {
    const legs = Array.from({ length: 4 }, () => ({ min: new Vector3(Infinity, Infinity, Infinity),
        max: new Vector3(-Infinity, -Infinity, -Infinity) }));
    const point = new Vector3();
    for (const mesh of [bundle.hull, bundle.accent, bundle.dark]) {
        const { position, aLimbPivot: pivot, aLimbMeta: meta, aLimbJoint: joint } = mesh.attributes;
        if (!joint || !meta || !pivot) continue;
        for (let n = 0; n < position.count; n++) {
            const leg = legs[meta.getX(n) - L.HORSE_FL];
            if (!leg || joint.getW(n) !== 2) continue;
            if (!leg.hip) {
                leg.hip = new Vector3().fromBufferAttribute(pivot, n);
                leg.knee = leg.hip.clone();
                leg.knee.y -= meta.getW(n);
                leg.ankle = new Vector3().fromBufferAttribute(joint, n);
            }
            point.fromBufferAttribute(position, n);
            leg.min.min(point);
            leg.max.max(point);
        }
    }
    if (legs.some(l => !l.hip || l.knee.y >= l.hip.y || l.ankle.y >= l.knee.y)) return null;
    const { widthScale: sx, heightScale: sy, lengthScale: sz, bodyCenterX, bodyCenterZ } = dimensions;
    for (const leg of legs) {
        leg.sole = leg.min.clone().lerp(leg.max, 0.5);
        leg.sole.y = leg.min.y;
        leg.socket = { x: (leg.sole.x - bodyCenterX) * sx, z: (leg.sole.z - bodyCenterZ) * sz };
        leg.width = (leg.max.x - leg.min.x) * sx;
        leg.depth = (leg.max.z - leg.min.z) * sz;
        // The authored straight leg is a vertical projection. Keep some
        // bend at rest instead of starting both segments at full extension.
        leg.upperBind = (leg.hip.y - leg.knee.y) * sy;
        leg.lowerBind = (leg.knee.y - leg.ankle.y) * sy;
        leg.upper = leg.upperBind * 1.075;
        leg.lower = leg.lowerBind * 1.075;
        leg.socket.limit = (leg.upper + leg.lower) * 0.54;
    }
    const hand = bundle.hull.userData.handAnchors?.find(h => h.meta[0] === L.LEFT_ARM);
    const bones = bundle.hull.userData.vehicleSkeleton?.bones;
    const head = bones?.horseHead;
    const axle = bones?.leftWheel1 && bones.rightWheel1 ? [bones.leftWheel1, bones.rightWheel1] : null;
    const straps = bundle.dark.userData.reinSockets;
    const reins = (hand || axle) && head && straps ? { hand, head, straps } : null;
    return { legs, reins, axle, scale: new Vector3(sx, sy, sz) };
}

export function createMountPalette(capacity) {
    const data = new Float32Array(capacity * ROW);
    const texture = new DataTexture(data, BONES * 4, capacity, RGBAFormat, FloatType);
    texture.magFilter = texture.minFilter = NearestFilter;
    texture.needsUpdate = true;
    return { texture: { value: texture }, count: { value: 0 }, data, tracks: new Map(), rig: null };
}

export function mountRow(bucket, slot) {
    const mount = bucket.mount;
    return mount?.rig && slot < bucket.liveCount ? boneRow(mount, slot) : null;
}

export function boneRow(mount, slot) {
    return mount.data.subarray(slot * ROW, (slot + 1) * ROW);
}

export function writeMountBone(mount, slot, bone, matrix) {
    matrix.toArray(mount.data, slot * ROW + bone * 16);
}

export function mountedPoint(pos, row, bone) {
    const i = bone * 16;
    return [0, 1, 2].map(axis => row[i + axis] * pos[0] + row[i + 4 + axis] * pos[1]
        + row[i + 8 + axis] * pos[2] + row[i + 12 + axis]);
}

export const MOUNT_GLSL = /* glsl */ `
#ifdef VOXEL_MOUNT
uniform highp sampler2D uMountBones;
uniform int uMountCount;
void transformMount(inout vec3 p, inout vec3 n, int bone) {
    ivec2 at = ivec2(bone * 4, gl_InstanceID);
    mat4 pose = mat4(texelFetch(uMountBones, at, 0), texelFetch(uMountBones, at + ivec2(1,0), 0),
        texelFetch(uMountBones, at + ivec2(2,0), 0), texelFetch(uMountBones, at + ivec2(3,0), 0));
    p = (pose * vec4(p, 1.0)).xyz;
    n = transpose(inverse(mat3(pose))) * n;
}
#endif
`;
