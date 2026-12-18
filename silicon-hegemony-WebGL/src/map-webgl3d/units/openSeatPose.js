import { Euler, Matrix4, Vector3 } from 'three';
import { getMedicalWound } from '@silicon-hegemony/core/game/battlefield/simulation/medicalWounds.js';
import { WORLD_UNITS_PER_METRE as m, SANDTABLE_WORLD_W as W, SANDTABLE_WORLD_H as H } from '@silicon-hegemony/core/game/physicalScale.js';
import { ANIM_ACTION_MODES as MODE, LIMB_IDS } from '../../assets/rig/rigConstants.js';
import { stowedPoint } from '../../assets/rig/stowedGear.js';
import { reachHands } from './handInteractions.js';
import { writeGroundedBipedPose } from './groundedBipedPose.js';
const torso = new Matrix4(), rotation = new Euler(), position = new Vector3(), scale = new Vector3(), normal = new Vector3();
const feet = [new Vector3(), new Vector3()], hands = [new Vector3(), new Vector3()];
const gear = new Vector3();
const deckNormal = (_x, _z, out) => normal.toArray(out);

function groundDelta(p, surface) {
    const y = surface?.(p.x / W + 0.5, p.z / H + 0.5);
    return Number.isFinite(y) ? y - p.y : 0;
}

export function positionRider(layer, sim, bucket, slot, deck, member, body, surface, plane, sole, grips) {
    normal.setFromMatrixColumn(plane, 1).normalize();
    const index = member.index, seat = member.seat;
    const { widthScale: sx, heightScale: sy, lengthScale: sz } = bucket;
    const roots = bucket.hullMesh.instanceMatrix.array;
    const off = slot * 16;
    position.set(body.x, 0, body.z).applyMatrix4(plane);
    const terrain = body.t < 0.5 ? groundDelta(position, surface) * Math.max(0, 1 - 2 * body.t) : 0;
    position.set(body.x, body.height, body.z).applyMatrix4(plane);
    position.y += terrain + bucket.groundOffset;
    torso.makeRotationFromEuler(rotation.set(body.lean, body.yaw, 0, 'YXZ')).premultiply(plane)
        .scale(scale.set(sx / m, sy / m, sz / m)).setPosition(position);
    if (bucket.legs) {
        // Anchor the forward bend at the hips so it does not pull the
        // weight-bearing knee away from the rear step.
        const hip = bucket.legs[0].hip[1];
        position.addScaledVector(normal, sy * hip);
        position.addScaledVector(scale.setFromMatrixColumn(torso, 1), -hip);
        torso.setPosition(position);
    }
    torso.toArray(roots, off);
    const sizes = bucket.hullMesh.geometry.userData.figureSkeleton?.sizes;
    const reach = sizes ? (sizes.elbow - sizes.grip - 0.051) / (sizes.shoulder - sizes.elbow) : 0;
    bucket.rigStateAttr.setXYZW(slot, reach, 0, 0, 0);
    bucket.rigControlsAttr.setXYZW(slot, getMedicalWound(sim, index)?.missingLimbs ?? 0, 0, body.look ?? 0, body.pitch ?? 0);
    const { stowHands, leftGearWidth = 0 } = bucket.hullMesh.geometry.userData;
    bucket.animStateAttr.setXYZW(slot, leftGearWidth, 0, body.stow, stowHands ? MODE.STOW_GEAR : MODE.CARRY_CRATE);
    if (bucket.legs && bucket.leftFootAttr) {
        for (const [side, p] of feet.entries()) {
            const ground = sole(p, deck, seat, side, body.t, body.turnOut);
            const lift = p.y;
            p.y = 0;
            p.applyMatrix4(plane);
            if (ground) p.y += groundDelta(p, surface) * ground;
            p.addScaledVector(normal, lift * m);
        }
        writeGroundedBipedPose({ layer, sim, bucket, unit: index, slot, root: roots,
            phase: 0, move: 0, speed: 0, run: 0, carry: false, suppressed: false,
            yawSin: 0, yawCos: 1, sx, sy, sz, baseElev: position.y, surfaceNormal: deckNormal, soleTargets: feet });
    }
    for (const mesh of [bucket.accentMesh, bucket.darkMesh]) {
        mesh.instanceMatrix.array.set(roots.subarray(off, off + 16), off);
    }
    if (body.release < 1) torso.fromArray(roots, off);
    for (const [side, p] of hands.entries()) {
        grips(p, deck, seat, body, side);
        p.applyMatrix4(plane);
        const hand = bucket.hands?.anchors[side];
        if (body.release < 1 && hand) {
            const carry = stowHands?.[side];
            const anchor = carry ? stowedPoint(hand.point, hand.pivot, hand.meta[0], body.stow, leftGearWidth) : hand.point;
            gear.fromArray(anchor).applyMatrix4(torso);
            p.lerp(gear, 1 - (carry ? body.release : body.stow));
            if (carry && body.release > 0) {
                // Bring the empty palm around the ribcage, not through it.
                const clearance = hand.meta[0] === LIMB_IDS.SHIELD_ARM ? 0.147 : 0.054;
                const arc = 4 * body.release * (1 - body.release);
                p.addScaledVector(scale.setFromMatrixColumn(torso, 0), (side ? 1 : -1) * clearance * arc);
                p.addScaledVector(scale.setFromMatrixColumn(torso, 2), -0.042 * arc);
            }
        }
    }
    reachHands(layer._hands, bucket, slot, hands[0], hands[1]);
}
