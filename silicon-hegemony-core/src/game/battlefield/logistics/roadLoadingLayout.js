// Asset-local coordinates use +Z toward the cab. The lowered gate is the common
// contact reference for chassis clearance, walking, the hinge and package placement.
function platform(halfWidth, front, hingeY, hingeZ, gateHeight, topOffset, halfWheelbase, lateral) {
    return Object.freeze({ halfWidth, front, hingeY, hingeZ, gateHeight, topY: hingeY + topOffset,
        rear: -hingeZ + gateHeight, halfWheelbase, lateral });
}

export const ROAD_LOADING = Object.freeze({
    cart: platform(0.425, 1.348, 0.265, -0.61, 0.125, 0.0525, 0.36, 0.23),
    tailgate: platform(0.188, 0.475, 0.1685, -0.357, 0.105, 0.012, 0.28, 0.54),
});

// Metres of standing room beyond the open edge, including a carried package.
export const GATE_STANDOFF = 0.605;

// Same local dimensions drive the procedural mesh, the wheel encoder and gait.
export const ROAD_WHEELS = Object.freeze({
    cart: Object.freeze({ radius: 0.23, halfTrack: 0.37, axleZ: -0.22 }),
    truck: Object.freeze({ radius: 0.065, halfTrack: 0.16, axleZ: Object.freeze([0.28, -0.08, -0.26]) }),
});
