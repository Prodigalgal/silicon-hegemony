import { CARRIER_DECK as DECK } from '@silicon-hegemony/core/game/missions/airNaval/carrierDeck.js';
import { SHIP_MOTION_PROFILES } from '@silicon-hegemony/core/game/formations/physicalFormationProfiles.js';
import { addShipPropellers } from '../../assets/rig/shipPropellers.js';
import { setVehiclePart } from '../../assets/rig/vehiclePartSlots.js';
import { box, cyl, extrudePoly2D, makeBundle, mergeBufferGeometries } from './detailedGeometryParts.js';

const hull = SHIP_MOTION_PROFILES.carrier;
const [beam, height, length] = hull.dimensions;
const top = DECK.height + hull.draft;
const base = (points, y, depth) => extrudePoly2D(points, depth, { y: y - depth / 2, rx: Math.PI / 2 });
const stripe = (x, z, width, depth, rise = 0.035) => box(width, 0.035, depth, { x, y: top + rise, z });

export function createCarrierBundle() {
    const half = length / 2, edge = beam / 2;
    const primary = [
        base([[-18, -126], [18, -126], [21, -77], [21, 68], [15, 113], [0, 130],
            [-15, 113], [-21, 68], [-21, -77]], top - 2.2, top - 2.2),
        base([[-24, -half], [24, -half], [30, -105], [17, -105], [17, -80], [edge, -80],
            [edge, 67], [21, half], [-21, half], [-edge, 69], [-edge, -72]], top, 2.2),
        box(10.6, 7.2, 31, { x: 22.3, y: top + 3.6, z: 56 }),
        box(9.9, 3.5, 18, { x: 22.3, y: top + 9.55, z: 56 }),
        cyl(0.48, 1.16, height - top - 12, 9, { x: 22.3, y: (height + top + 10.5) / 2, z: 54 }),
    ];
    const secondary = [
        box(11.6, 0.87, 30, { x: 22.3, y: top + 7.38, z: 56 }),
        box(8, 2.2, 5.3, { x: 22.4, y: top + 3.85, z: 40 }),
        stripe(DECK.stripX, 0, 17.8, 240, 0.003),
        stripe(DECK.taxiX, 0, 0.48, 175),
    ];
    const accent = [
        box(10.1, 1.09, 18.2, { x: 22.3, y: top + 9.47, z: 56 }),
        stripe(DECK.stripX, DECK.lineUpZ, 17, 0.64),
        stripe(DECK.stripX, DECK.liftZ, 12, 0.52),
    ];
    for (const side of [-1, 1]) {
        accent.push(stripe(DECK.stripX + side * 8.48, 0, 0.34, 238));
        for (let z = -108; z <= 104; z += 14) {
            secondary.push(box(2.4, 1.23, 5.8, { x: side * 21.1, y: top - 4.3, z }));
        }
    }
    for (let z = -112; z < 118; z += 11) accent.push(stripe(DECK.stripX, z, 0.62, 5.6, 0.05));
    for (let i = 0; i < 3; i++) {
        accent.push(stripe(DECK.stripX, DECK.touchdownZ + i * 5.1, 16, 0.26, 0.07));
    }
    for (const z of DECK.stands) {
        for (const side of [-1, 1]) {
            accent.push(stripe(DECK.parkingX + side * 5.5, z, 0.31, 20));
        }
        accent.push(stripe(DECK.parkingX, z + 10, 11.3, 0.31), stripe(DECK.parkingX, z - 3.2, 4, 0.45));
    }
    const bundle = makeBundle(primary, secondary, accent);
    bundle.articulated = setVehiclePart(box(10.1, 1.5, 1.5, { x: 22.3, y: height - 0.75, z: 54 }),
        'radar', 'y', [22.3, height - 0.75, 54]);
    bundle.control = setVehiclePart(base([[17.1, -104.9], [30, -104.9], [31.95, -80.1], [17.1, -80.1]], top, 1.3),
        'deckLift', 'y', [0, 0, 0], { slide: true, amount: -4.8 });
    bundle.access = setVehiclePart(mergeBufferGeometries([
        box(1.94, 2.24, 0.24, { x: 22.35, y: top + 1.12, z: 40.42 }),
        box(0.4, 0.11, 0.18, { x: 23.01, y: top + 1.17, z: 40.24 }),
    ]), 'access', 'y', [21.38, top + 1.12, 40.42], { amount: 1.42 });
    bundle.drive = setVehiclePart(box(1, 5.6, 6, { y: 4.2, z: -127.8 }), 'rudder', 'y', [0, 4.2, -125]);
    addShipPropellers(bundle, { spread: 10.4, y: 4.36, z: -127.6, radius: 3.95 });
    return bundle;
}
