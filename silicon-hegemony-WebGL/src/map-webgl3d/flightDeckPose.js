import { Quaternion, Vector3 } from 'three';
import { CARRIER_DECK } from '@silicon-hegemony/core/game/missions/airNaval/carrierDeck.js';
import { SHIP_MOTION_PROFILES } from '@silicon-hegemony/core/game/formations/physicalFormationProfiles.js';
import { metresToWorld } from '@silicon-hegemony/core/game/physicalScale.js';
import { SEA_LEVEL_Y } from './webglSandtableLayout.js';

const up = new Vector3(0, 1, 0);
const local = new Vector3();
const relative = new Quaternion();
const attitude = new Quaternion();
const deckY = metresToWorld(SHIP_MOTION_PROFILES.carrier.draft + CARRIER_DECK.height);
const stillDeckY = SEA_LEVEL_Y + metresToWorld(CARRIER_DECK.height);
export const FLIGHT_DECK_COUPLING_HEIGHT = metresToWorld(9);

export function captureDeckFrame(root, yaw) {
    return { origin: root.position.clone(), orientation: root.quaternion.clone(), yaw };
}

// Apply the same interpolated ship transform as the visible deck, including
// heave, heel and pitch. Fade out the coupling smoothly after wheel lift.
export function followFlightDeck(root, pose, ship) {
    if (!ship || pose.heightAbovePad >= FLIGHT_DECK_COUPLING_HEIGHT) return;
    const fraction = Math.max(0, pose.heightAbovePad / FLIGHT_DECK_COUPLING_HEIGHT);
    const weight = 1 - fraction * fraction * (3 - 2 * fraction);
    const height = deckY + root.position.y - stillDeckY;
    if (pose.deckBay) {
        local.set(metresToWorld(CARRIER_DECK.parkingX), height, metresToWorld(CARRIER_DECK.stands[pose.deckBay - 1]));
        relative.setFromAxisAngle(up, Math.PI);
        pose.yaw = ship.yaw + Math.PI;
    } else {
        const undoYaw = relative.setFromAxisAngle(up, -ship.yaw);
        local.set(root.position.x - ship.origin.x, height, root.position.z - ship.origin.z).applyQuaternion(undoYaw);
        relative.multiply(root.quaternion);
    }
    local.applyQuaternion(ship.orientation).add(ship.origin);
    root.position.lerp(local, weight);
    root.quaternion.slerp(attitude.multiplyQuaternions(ship.orientation, relative), weight);
    pose.wx = root.position.x;
    pose.wy = root.position.y;
    pose.wz = root.position.z;
}
