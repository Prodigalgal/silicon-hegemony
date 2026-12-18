import { LIMB_IDS as L } from './rigConstants.js';

// Cart coordinates, +Z along the shafts. The leg origin sits between the four sockets.
export const DRAFT_HORSE = Object.freeze({
    rootY: 0.34, rootZ: 0.72, hipX: 0.10, shoulderZ: 0.22, hipZ: -0.20,
    upper: 0.17, lower: 0.12, hoof: 0.05, soleZ: 0.008,
    soleWidth: 0.071, soleLength: 0.087,
    neck: Object.freeze([0, 0.48, 0.94]), reinStart: 0.373, reinEnd: 1.218,
});

// State Z: 0 legacy built-in driver, 1 empty, 2..3 independent driver
// taking up the reins from the pair of pegs. Y/Z motion shares the
// procedural arm's rotation about the old shoulder pivot.
export const REIN_PEG = [0.14, 0.545, 0.244];
export const REIN_GRIP = [0.102, 0.659, 0.34];

// One end travels with the hand and the other with the cheek strap.
export function evaluateDraftHarness(pos, pivot, joint, limb, anim, time, accent) {
    const [phase, moving] = anim;
    const nod = (0.055 + Math.sin(phase - 0.65) * 0.15) * moving + (1 - moving) * Math.sin(time * 1.9) * 0.045 + (accent?.[0] ?? 0);
    const pull = (0.038 * Math.sin(phase - 0.88) + (limb === L.LEFT_ARM ? 1 : -1) * 0.017 * Math.cos(phase)) * moving;
    const rotated = (point, angle) => {
        const y = pos[1] - point[1], z = pos[2] - point[2];
        return [pos[0], point[1] + y * Math.cos(angle) - z * Math.sin(angle),
            point[2] + y * Math.sin(angle) + z * Math.cos(angle)];
    };
    const atCheek = center => {
        const p = rotated(center, nod);
        const yaw = accent?.[1] ?? 0, roll = accent?.[2] ?? 0;
        if (!yaw && !roll) return p;
        const dx=p[0]-center[0], dy=p[1]-center[1], dz=p[2]-center[2];
        const x=dx*Math.cos(roll)-dy*Math.sin(roll);
        return [center[0]+x*Math.cos(yaw)+dz*Math.sin(yaw), center[1]+dx*Math.sin(roll)+dy*Math.cos(roll),
            center[2]+dz*Math.cos(yaw)-x*Math.sin(yaw)];
    };
    if (limb === L.HORSE_HEAD) return atCheek(pivot);
    const atHand = rotated(pivot, pull);
    if (joint[3] !== -2) return atHand;
    if (anim[2] >= 2) {
        const f = anim[2] - 2;
        const sign = limb === L.LEFT_ARM ? -1 : 1;
        atHand[0] += sign * (REIN_PEG[0] + f * (REIN_GRIP[0] - REIN_PEG[0]) - 0.114);
        atHand[1] += REIN_PEG[1] + f * (REIN_GRIP[1] - REIN_PEG[1]) - 0.591;
        atHand[2] += REIN_PEG[2] + f * (REIN_GRIP[2] - REIN_PEG[2]) - DRAFT_HORSE.reinStart;
    }
    const { reinStart, reinEnd } = DRAFT_HORSE;
    const t = Math.max(0, Math.min(1, (pos[2] - reinStart) / (reinEnd - reinStart)));
    const atHead = atCheek(joint);
    return atHand.map((v, i) => v + t * (atHead[i] - v));
}

// The two instance channels hold shoulder pitch, signed knee/hock flexion and
// the local Y/Z translation of each joint. The sole counter-rotates at the fetlock.
export function evaluateDraftLeg(pos, pivot, joint, kneeDrop, pose, contact, offset, sole) {
    const [pitch, flex, dy = 0, dz = 0] = pose;
    const lateral = contact?.[offset] ?? 0, yaw = contact?.[offset + 1] ?? 0;
    const hoof = joint[3] === 2;
    let y = hoof ? joint[1] : pos[1], z = hoof ? joint[2] : pos[2];
    const rotate = (cy, cz, angle) => {
        const c = Math.cos(angle), s = Math.sin(angle);
        const v = y - cy, w = z - cz;
        y = cy + v * c - w * s;
        z = cz + v * s + w * c;
    };
    if (kneeDrop > 0) rotate(pivot[1] - kneeDrop, pivot[2], flex);
    rotate(pivot[1], pivot[2], pitch);
    const u = (hoof ? joint[0] : pos[0]) - pivot[0], v = y - pivot[1];
    const x = pivot[0] + u * Math.cos(lateral) - v * Math.sin(lateral);
    y = pivot[1] + u * Math.sin(lateral) + v * Math.cos(lateral) + dy;
    if (!hoof) return [x, y, z + dz];
    const tilt = sole?.[offset] ?? 0, bank = sole?.[offset + 1] ?? 0;
    const px = pos[0] - joint[0], py = pos[1] - joint[1] + DRAFT_HORSE.hoof, pz = pos[2] - joint[2] - DRAFT_HORSE.soleZ;
    const fx = px * Math.cos(bank) - py * Math.sin(bank);
    const ry = px * Math.sin(bank) + py * Math.cos(bank);
    const fy = ry * Math.cos(tilt) - pz * Math.sin(tilt);
    const fz = pz * Math.cos(tilt) + ry * Math.sin(tilt);
    return [x + fx * Math.cos(yaw) + fz * Math.sin(yaw), y + fy - DRAFT_HORSE.hoof,
        z + dz + DRAFT_HORSE.soleZ + fz * Math.cos(yaw) - fx * Math.sin(yaw)];
}

export const DRAFT_LEG_GLSL = /* glsl */ `
#ifdef VOXEL_DRAFT_CONTACT
attribute vec4 aDraftContact;
attribute vec4 aDraftSole;
#endif
#ifdef VOXEL_DRAFT_ACCENTS
attribute vec4 aDraftAccent;
#endif
vec3 rotateDraftCheek(vec3 v, float nod, float weight) {
    v = voxelRotX(v, nod);
#ifdef VOXEL_DRAFT_ACCENTS
    if (weight > 0.0 && (aDraftAccent.y != 0.0 || aDraftAccent.z != 0.0))
        v = voxelRotY(voxelRotZ(v, aDraftAccent.z * weight), aDraftAccent.y * weight);
#endif
    return v;
}
void applyDraftHarness(inout vec3 p, inout vec3 n, float limb) {
    float phase = aAnimState.x, moving = aAnimState.y;
    float nod = (0.055 + sin(phase - 0.65) * 0.15) * moving + (1.0 - moving) * sin(uLimbTime * 1.9) * 0.045;
    float pull = (0.038 * sin(phase - 0.88) + (limb == ${L.LEFT_ARM}.0 ? 1.0 : -1.0) * 0.017 * cos(phase)) * moving;
#ifdef VOXEL_DRAFT_ACCENTS
    nod += aDraftAccent.x;
#endif
    if (limb == ${L.HORSE_HEAD}.0) {
        p = aLimbPivot + rotateDraftCheek(p - aLimbPivot, nod, 1.0);
        n = rotateDraftCheek(n, nod, 1.0);
        return;
    }
    vec3 start = aLimbPivot + voxelRotX(p - aLimbPivot, pull);
    if (aLimbJoint.w == -2.0) {
        if (aAnimState.z >= 2.0) {
            vec3 grip = mix(vec3(${REIN_PEG.join(',')}), vec3(${REIN_GRIP.join(',')}), aAnimState.z - 2.0);
            start += (grip - vec3(0.114, 0.591, ${DRAFT_HORSE.reinStart})) *
                vec3(limb == ${L.LEFT_ARM}.0 ? -1.0 : 1.0, 1.0, 1.0);
        }
        float t = clamp((p.z - ${DRAFT_HORSE.reinStart}) / (${DRAFT_HORSE.reinEnd} - ${DRAFT_HORSE.reinStart}), 0.0, 1.0);
        p = mix(start, aLimbJoint.xyz + rotateDraftCheek(p - aLimbJoint.xyz, nod, 1.0), t);
        n = rotateDraftCheek(n, mix(pull, nod, t), t);
    } else {
        p = start;
        n = voxelRotX(n, pull);
    }
}

void applyDraftLeg(inout vec3 p, inout vec3 n, vec4 pose) {
    vec2 angles = vec2(0.0);
    vec2 tilt = vec2(0.0);
    #ifdef VOXEL_DRAFT_CONTACT
    angles = aLimbMeta.x <= ${L.HORSE_FR}.0 ? aDraftContact.xy : aDraftContact.zw;
    tilt = aLimbMeta.x <= ${L.HORSE_FR}.0 ? aDraftSole.xy : aDraftSole.zw;
    #endif
    bool hoof = aLimbJoint.w == 2.0;
    vec3 sole = vec3(0.0, -${DRAFT_HORSE.hoof}, ${DRAFT_HORSE.soleZ});
    vec3 foot = p - aLimbJoint.xyz - sole;
    if (hoof) p = aLimbJoint.xyz;
    if (aLimbMeta.w > 0.0) {
        vec3 knee = aLimbPivot - vec3(0.0, aLimbMeta.w, 0.0);
        p = knee + voxelRotX(p - knee, pose.y);
        if (!hoof) n = voxelRotX(n, pose.y);
    }
    p = aLimbPivot + voxelRotZ(voxelRotX(p - aLimbPivot, pose.x), angles.x);
    if (hoof) {
        p += sole + voxelRotY(voxelRotX(voxelRotZ(foot, tilt.y), tilt.x), angles.y);
        n = voxelRotY(voxelRotX(voxelRotZ(n, tilt.y), tilt.x), angles.y);
    } else n = voxelRotZ(voxelRotX(n, pose.x), angles.x);
    p.yz += pose.zw;
}
`;
