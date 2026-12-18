import { TRUCK_CAB, cabDoorPose, easeCab } from '@silicon-hegemony/core/game/battlefield/logistics/truckCab.js';

const start = cabDoorPose(1);
const { lowerStep, upperStep, floor, seat } = TRUCK_CAB;
// Time, lateral, vertical and forward coordinates at each sole plant.
// Duplicate coordinates hold the planted foot while its partner swings.
const plants = [
    [[0, start.x + 0.016, 0, start.z + 0.007],
        [0.14, -0.243, 0, 0.184], [0.22, -0.243, 0, 0.184],
        [0.41, -0.172, lowerStep, 0.177], [0.62, -0.172, lowerStep, 0.177],
        [0.82, -0.114, floor, 0.221], [0.9, -0.114, floor, 0.221], [1, seat[0] - 0.016, floor, 0.26]],
    [[0, start.x - 0.016, 0, start.z - 0.007], [0.105, start.x - 0.016, 0, start.z - 0.007],
        [0.26, -0.235, 0, 0.138], [0.37, -0.235, 0, 0.138],
        [0.605, -0.164, upperStep, 0.142], [0.735, -0.164, upperStep, 0.142],
        [0.98, seat[0] + 0.016, floor, 0.26], [1, seat[0] + 0.016, floor, 0.26]],
];

export function cabSole(out, progress, side) {
    const track = plants[side];
    let i = 1;
    while (i < track.length - 1 && progress > track[i][0]) i++;
    const a = track[i - 1], b = track[i];
    const t = Math.max(0, Math.min(1, (progress - a[0]) / (b[0] - a[0])));
    const swing = easeCab(t);
    const mix = n => a[n] + (b[n] - a[n]) * swing;
    const lift = (a[1] !== b[1] || a[3] !== b[3]) ? Math.sin(Math.PI * t) * (b[2] > a[2] ? 0.017 : 0.01) : 0;
    const height = a[2] + (b[2] - a[2]) * easeCab(t * 1.52);
    return out.set(mix(1), height + lift, mix(3));
}
