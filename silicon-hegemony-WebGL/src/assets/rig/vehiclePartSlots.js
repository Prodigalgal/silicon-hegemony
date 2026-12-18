export const VEHICLE_PART_SLOTS = Object.freeze([
    'articulated', 'control', 'sensor', 'access', 'landingGear', 'drive', 'leftControl', 'rightControl', 'portPropeller', 'starboardPropeller',
    'leftBayDoor', 'rightBayDoor', 'portWing', 'starboardWing', 'tailHook',
]);

export function setVehiclePart(geometry, channel, axis, pivot, { amount = 1, slide = false, parent = null } = {}) {
    geometry.userData.vehiclePart = { channel, axis, pivot, amount, slide, parent };
    return geometry;
}
