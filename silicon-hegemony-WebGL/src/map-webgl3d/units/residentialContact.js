import { Vector3 } from 'three';
import { WORLD_UNITS_PER_METRE as M } from '@silicon-hegemony/core/game/physicalScale.js';
import { doorAngle, doorReachWeight, sampleHandle, visitProgress } from '../../assets/animation/doorContact.js';
import { SANDTABLE_DEPTH as D, SANDTABLE_WIDTH as W } from '../webglSandtableLayout.js';
import { reachHands } from './handInteractions.js';
import { sampleHandPositions } from './unitCarriedCargo.js';

const left = new Vector3(), right = new Vector3();

export function prepareDoorReach(target, visit, anchor, x, y, alpha, yaw = visit.entrance?.yaw + Math.PI) {
    if (!anchor || !visit.entrance?.handle) return 0;
    const inside = ['walkToInnerLatch', 'settleInside', 'openToExit'].includes(visit.phase);
    const [a, b] = (inside ? visit.entrance.innerLatch : null) ?? visit.entrance.handle;
    const progress = anchor.progress ?? visitProgress(visit, alpha);
    const distance = Math.hypot((x - a) * W, (y - b) * D);
    const facing = Math.cos(yaw - anchor.yaw - (inside ? 0 : Math.PI));
    const weight = doorReachWeight(visit.phase, distance, progress, visit.age) * Math.max(0, Math.min(1, (facing - 0.65) / 0.3))
        * Math.max(0, Math.min(1, 1 - Math.max(0, distance / (0.66 * M) - 0.20)));
    if (weight > 0) sampleHandle(target, anchor, doorAngle(anchor.yaw, progress), inside);
    return weight;
}

export function placeDoorHand(system, bucket, slot, clock, weight) {
    if (!sampleHandPositions(bucket, slot, clock, left, right, true)) return;
    // Approaching from outside, the latch is on the visitor's left.
    const hand = bucket.rigControlsAttr.getX(slot) & 1 ? right : left;
    hand.lerp(system.handle, weight);
    reachHands(system, bucket, slot, left, right);
}
