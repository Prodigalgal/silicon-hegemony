import { WORLD_UNITS_PER_METRE as M } from '@silicon-hegemony/core/game/physicalScale.js';
import { RESIDENTIAL_DOOR_TIMING as TIMING } from '@silicon-hegemony/core/game/battlefield/society/residentialVisits.js';

export const DOOR_HANDLE = Object.freeze([0.866, 0.501, 1.43]);
export const DOOR_THICKNESS = 0.047 * M;
const smooth = t => t <= 0 ? 0 : t >= 1 ? 1 : t * t * (3 - 2 * t);

export function doorAngle(yaw, progress) {
    return yaw + 1.62 * smooth(progress);
}

export function visitProgress(visit, alpha) {
    const current = visit.doorOpen ?? 0;
    const previous = visit.prevDoorOpen ?? current;
    return previous + (current - previous) * alpha;
}

export function sampleHandle(out, anchor, angle, inside = false) {
    const radius = anchor.width * DOOR_HANDLE[0], depth = (inside ? -1 : 1) * DOOR_THICKNESS * DOOR_HANDLE[2];
    return out.set(anchor.wx + Math.cos(angle) * radius + Math.sin(angle) * depth,
        anchor.wy + anchor.height * DOOR_HANDLE[1], anchor.wz - Math.sin(angle) * radius + Math.cos(angle) * depth);
}

// The leaf opens inward, beyond reach of the hand on the outside. Catch
// it only once it swings back within reach, follow the latch, then let go.
export function doorReachWeight(phase, distance, progress, age = 0) {
    if (phase === 'walkToInnerLatch') return 0.42 * (1 - smooth(distance / (0.51 * M)));
    if (phase === 'settleInside') return 0.42 + 0.58 * smooth(age / TIMING.settle);
    if (phase === 'openToExit') return 1 - smooth((progress - 0.15) / 0.35);
    if (phase === 'walkToDoor') return 0.44 * (1 - smooth(distance / (0.51 * M)));
    if (phase === 'alignToEnter') return 0.44 + 0.56 * smooth(age / TIMING.settle);
    if (phase === 'open') return 1 - smooth((progress - 0.16) / 0.33);
    if (phase === 'close') return 1 - smooth((progress - 0.10) / 0.32);
    if (phase === 'releaseLatch') return 1 - smooth(age / TIMING.release);
    return 0;
}
