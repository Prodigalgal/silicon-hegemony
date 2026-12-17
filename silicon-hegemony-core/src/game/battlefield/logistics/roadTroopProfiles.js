import { METRES_PER_WORLD_UNIT, metresToWorld, SANDTABLE_WORLD_W, SANDTABLE_WORLD_H } from '../../physicalScale.js';
import { ROAD_LOADING } from './roadLoadingLayout.js';

const PROFILES = [
    ['部落运兵车', 'Tribal Troop Cart', 4, 3.1, 78, 4.6],
    ['古典运兵马车', 'Troop Wagon', 6, 4.3, 102, 5.1],
    ['工业运兵卡车', 'Troop Lorry', 10, 8.4, 138, 6.4],
    ['轮式装甲运兵车', 'Armoured Personnel Carrier', 12, 11.6, 194, 7.1],
    ['硅基轮式运兵车', 'Silicon Personnel Carrier', 16, 14.0, 238, 7.8],
].map(([zh, en, seats, speed, hp, length], era) => Object.freeze({
    zh, en, seats, speed, hp, length,
    scale: metresToWorld(length) / (era <= 1 ? 2.1483 : 0.845),
}));

// Coordinates of the rear step in the two underlying chassis meshes.
export const ROAD_TROOP_CART_DECK = Object.freeze({ y: ROAD_LOADING.cart.topY, z: -ROAD_LOADING.cart.rear, groundOffset: 0 });
export const ROAD_TROOP_TRUCK_DECK = Object.freeze({ y: ROAD_LOADING.tailgate.topY, z: -ROAD_LOADING.tailgate.rear, groundOffset: 0 });

export function getRoadTroopProfile(era = 3) {
    return PROFILES[era] ?? PROFILES[3];
}

// Preserve the normalized speed field on saved convoys. Trucks use the
// historical fixed road scale, carts use the map's geometric mean.
export function roadSpeedScale(era) {
    return (era <= 1 ? Math.sqrt(SANDTABLE_WORLD_W * SANDTABLE_WORLD_H) : 151) * METRES_PER_WORLD_UNIT;
}

export function roadTransportSpeed(era) {
    return getRoadTroopProfile(era).speed / roadSpeedScale(era);
}
