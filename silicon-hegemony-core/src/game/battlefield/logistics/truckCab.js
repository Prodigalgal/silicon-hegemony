// Local +Z is forward. The model, approach point, door arc and hand contact use
// the same dimensions. Scale is world units per local unit, including troop variants.
export const TRUCK_CAB = Object.freeze({
    hinge: Object.freeze([-0.15, 0.21, 0.316]),
    handle: Object.freeze([-0.171, 0.183, 0.164]),
    seat: Object.freeze([-0.083, 0.163, 0.196]),
    lowerStep: 0.064, upperStep: 0.114, floor: 0.14,
    swing: 1.21, openSeconds: 1.02, climbSeconds: 1.62,
});

export const easeCab = t => t <= 0 ? 0 : t >= 1 ? 1 : t * t * (3 - 2 * t);

export function cabHandle(open) {
    const { hinge, handle, swing } = TRUCK_CAB;
    const angle = open * swing;
    const x = handle[0] - hinge[0], z = handle[2] - hinge[2];
    return [hinge[0] + x * Math.cos(angle) + z * Math.sin(angle), handle[1],
        hinge[2] - x * Math.sin(angle) + z * Math.cos(angle)];
}

// Stand behind the free edge of the outward-swinging door. Shift weight
// back as the latch moves, then turn toward the steps rather than the truck centre.
export function cabDoorPose(open) {
    const [x, , z] = cabHandle(open);
    const side = 0.063 - open * 0.037, aft = 0.045 + open * 0.031;
    return { x: x - side, z: z - aft, yaw: Math.atan2(side, aft) };
}

const start = cabDoorPose(1);
const steps = [
    [0, start.x, start.z, 0, start.yaw],
    [0.24, -0.242, 0.162, 0, 1.56],
    [0.49, -0.191, 0.162, TRUCK_CAB.lowerStep, 1.42],
    [0.77, -0.148, 0.179, TRUCK_CAB.upperStep, 1.12],
    [1, TRUCK_CAB.seat[0], TRUCK_CAB.seat[2], TRUCK_CAB.floor, 0],
];

export function cabClimbPose(progress) {
    let i = 1;
    while (i < steps.length - 1 && progress > steps[i][0]) i++;
    const a = steps[i - 1], b = steps[i];
    const t = easeCab((progress - a[0]) / (b[0] - a[0]));
    const sample = index => a[index] + t * (b[index] - a[index]);
    return { x: sample(1), z: sample(2), y: sample(3), yaw: sample(4) };
}
