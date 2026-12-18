import { AIRCRAFT_MOTION_PROFILES, SHIP_MOTION_PROFILES } from '../../formations/physicalFormationProfiles.js';
import { isPhysicalStrategicUnit } from '../../formations/formationCatalog.js';
import { VEHICLE_ENTITY_TYPES as TYPE, ENTITY_STATES } from '../../sandboxSchema/sandboxTypes.js';
import { offsetInPlane, curvedCourseLeg, straightCourseLeg } from '../../battlefield/navigation/planarCourse.js';
import { findNavalBerth, sampleNavalVoyage } from './navalVoyage.js';
import { timeCourse } from './courseTiming.js';
import { lateralTaxiLegs } from './fixedWingTaxiCourse.js';
import { FLIGHT_PHASES as PHASE } from './flightTimeline.js';

// Metres from the vessel centre, +z bow, +x starboard. Shared with the mesh.
export const CARRIER_DECK = Object.freeze({
    height: 11.6, stripX: -12, taxiX: 7, parkingX: 22, stands: Object.freeze([-62, -34, -6, 22]),
    lineUpZ: -92, liftZ: 62, touchdownZ: -101, arrestZ: -31, turnZ: 88,
});
const D = CARRIER_DECK;
const hull = SHIP_MOTION_PROFILES[TYPE.CARRIER];
const active = new Set(['queued', 'preparing', 'running', 'paused']);
const berths = new WeakMap();

export function carrierBerth(campaignMap, carrier) {
    const home = campaignMap?.regionsById?.[carrier.territoryId];
    const { planeX, planeY, yaw } = carrier.spatial ?? home ?? {};
    if (!campaignMap || !Number.isFinite(planeX) || !Number.isFinite(planeY)) return null;
    if (!berths.has(campaignMap)) berths.set(campaignMap, new Map());
    const cache = berths.get(campaignMap);
    const key = [planeX, planeY, yaw].join(',');
    if (!cache.has(key)) {
        const berth = findNavalBerth(campaignMap, planeX, planeY, hull, yaw);
        if (cache.size > 256) cache.clear();
        cache.set(key, berth && { planeX: berth[0], planeY: berth[1],
            yaw: Number.isFinite(yaw) ? yaw : Math.abs(berth[0] - 0.5) > 0.35 ? 0 : Math.PI / 2 });
    }
    return cache.get(key);
}

export function resolveCarrierDeck(campaignMap, sandbox, id, factionId) {
    const ship = sandbox?.entities?.byId?.[id];
    if (ship?.type !== TYPE.CARRIER || ship.factionId !== factionId || !isPhysicalStrategicUnit(ship)
        || ship.hp <= 0 || ship.state === ENTITY_STATES.DEAD) return null;
    const mission = sandbox.missions?.byId?.[ship.missionId];
    const voyage = active.has(mission?.status) && mission.metadata?.navalVoyagesById?.[id];
    const pose = voyage ? sampleNavalVoyage(voyage, mission.progress ?? 0, hull) : carrierBerth(campaignMap, ship);
    return pose && { id, regionId: ship.territoryId, ...pose,
        available: !ship.missionId && ship.state === ENTITY_STATES.IDLE };
}

export function deckPoint(deck, x, z) {
    const along = offsetInPlane([deck.planeX, deck.planeY], deck.yaw, z);
    return offsetInPlane(along, deck.yaw + Math.PI / 2, x);
}

export function deckStand(deck, deckBay) {
    if (!deck || !Number.isInteger(deckBay) || deckBay < 1 || deckBay > D.stands.length) return null;
    const [planeX, planeY] = deckPoint(deck, D.parkingX, D.stands[deckBay - 1]);
    return { planeX, planeY, yaw: deck.yaw + Math.PI, carrierId: deck.id, deckBay, wingFold: 1 };
}

export function deckReservations(sandbox, id) {
    const bays = new Map();
    let busy = false;
    for (const aircraft of Object.values(sandbox?.entities?.byId ?? {})) {
        if (!(aircraft.hp > 0) || !AIRCRAFT_MOTION_PROFILES[aircraft.type]?.carrierCapable) continue;
        const mission = sandbox.missions?.byId?.[aircraft.missionId];
        const inFlight = active.has(mission?.status);
        const destination = inFlight && mission.metadata?.airFlightPlansById?.[aircraft.id]?.endStand;
        for (const stand of [aircraft.spatial, destination]) {
            if (stand?.carrierId !== id) continue;
            bays.set(stand.deckBay, aircraft.id);
            busy ||= inFlight;
        }
    }
    return { bays, busy, capacity: D.stands.length };
}

export function deckGroundCourse(deck, bay, profile) {
    const stand = deckStand(deck, bay);
    const radius = profile.groundTurnRadius;
    const turnRadius = (D.taxiX - D.stripX) / 2;
    const shift = D.parkingX - D.taxiX;
    if (!stand || !profile.carrierCapable || shift <= radius * 2 || turnRadius < radius
        || profile.foldedSpan + 2 > shift || profile.dimensions[0] + 2 > 2 * turnRadius) return null;
    const at = (x, z) => deckPoint(deck, x, z);
    const z = D.stands[bay - 1];
    const back = deck.yaw + Math.PI;
    const hold = at(D.taxiX, D.lineUpZ);
    const start = at(D.stripX, D.lineUpZ);
    const stop = at(D.stripX, D.arrestZ);
    const taxi = (phase, legs) => {
        const course = timeCourse(legs, { ...profile.taxi, cruise: 3.65, turningSpeed: 2.15 });
        return { phase, durationSec: course.totalSec, onGround: true, course, wingFold: 1 };
    };
    const toLaunch = taxi(PHASE.TAXI_OUT, [
        ...lateralTaxiLegs([stand.planeX, stand.planeY], back, 1, radius, shift),
        straightCourseLeg(at(D.taxiX, z - 2 * radius), hold),
    ]);
    const toBay = [
        straightCourseLeg(at(D.taxiX, D.turnZ), at(D.taxiX, z + 2 * radius)),
        ...lateralTaxiLegs(at(D.taxiX, z + 2 * radius), back, -1, radius, shift),
    ];
    const fromStrip = (point) => [
        straightCourseLeg(point, at(D.stripX, D.turnZ)),
        curvedCourseLeg(at(D.stripX, D.turnZ), deck.yaw, Math.PI, turnRadius), ...toBay,
    ];
    const align = curvedCourseLeg(hold, back, Math.PI, turnRadius);
    return {
        siteId: deck.id, datum: [deck.planeX, deck.planeY], grade: D.height, stand,
        start, lift: at(D.stripX, D.liftZ), climbLength: 102, heading: deck.yaw,
        touchdown: at(D.stripX, D.touchdownZ), stop, arrivalYaw: deck.yaw,
        departure: [toLaunch,
            { phase: PHASE.HOLD_SHORT, point: hold, yaw: back, durationSec: 2, onGround: true, wingFold: 1 },
            taxi(PHASE.LINE_UP, [align]),
            { phase: PHASE.UNFOLD, point: start, yaw: deck.yaw, durationSec: profile.foldSec, onGround: true }],
        arrival: [
            { phase: PHASE.FOLD, point: stop, yaw: deck.yaw, durationSec: profile.foldSec, onGround: true },
            taxi(PHASE.TAXI_IN, fromStrip(stop)),
        ],
        groundReturn: taxi(PHASE.TAXI_IN, [align, ...fromStrip(start)]),
    };
}
