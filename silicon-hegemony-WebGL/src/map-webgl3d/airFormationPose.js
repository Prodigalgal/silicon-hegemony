import { metresToWorld, METRES_PER_WORLD_UNIT } from '@silicon-hegemony/core/game/physicalScale.js';
import { FLIGHT_PHASES, sampleFormationFlight } from '@silicon-hegemony/core/game/missions/airNaval/flightTimeline.js';
import { planeToWorld, SEA_LEVEL_Y } from './webglSandtableLayout.js';
import { CARRIER_DECK } from '@silicon-hegemony/core/game/missions/airNaval/carrierDeck.js';
import { FLIGHT_DECK_COUPLING_HEIGHT } from './flightDeckPose.js';

const AIRBORNE_DETAIL_PHASES = new Set([FLIGHT_PHASES.CLIMB, FLIGHT_PHASES.OUTBOUND, FLIGHT_PHASES.INBOUND,
    FLIGHT_PHASES.FINAL, FLIGHT_PHASES.VERTICAL_TAKEOFF, FLIGHT_PHASES.HOVER, FLIGHT_PHASES.VERTICAL_LANDING]);
// Keep the picture still slightly beyond the timeline's first gear retraction height (2.6 game metres).
const WHEEL_CONTACT_MARGIN = metresToWorld(3);

export function followAircraftCourse(pose, anchor, mission, bucket, ground, dt, speedScale, paused, sampleSurfaceElev) {
    const plan = anchor.flightPlan;
    const advancing = plan && !paused && mission.status === 'running' && !mission.metadata.airGroundedUnitIds?.includes(pose.entityId);
    const key = plan ? `${mission.id}:${mission.metadata.airRecall ? 'return' : 'outbound'}` : null;
    let sample = anchor;
    if (plan) {
        if (key !== pose.flightKey || !advancing || anchor.elapsed <= 0) pose.flightElapsed = anchor.elapsed;
        else {
            const step = speedScale * dt;
            const catchUp = Math.max(0, anchor.elapsed - pose.flightElapsed) * Math.min(1, dt * 6);
            pose.flightElapsed = Math.min(anchor.elapsed + speedScale * 0.09, pose.flightElapsed + step + catchUp);
        }
        sample = sampleFormationFlight(plan, pose.flightElapsed);
        pose.secondsFromStation = pose.flightElapsed - plan.onStationSec;
    } else {
        pose.secondsFromStation = null;
    }
    pose.flightKey = key;
    // Expose the already sampled mission phase to visual details only.
    pose.detailFlightPhase = sample.phase;
    pose.detailOnPad = sample.onGround === true;
    pose.detailFlightSpeed = sample.speedMetres;
    pose.detailVerticalSpeed = sample.verticalSpeed;
    pose.yaw = sample.yaw ?? pose.yaw;
    pose.airPitch = sample.pitch ?? 0;
    pose.bankRoll = sample.bank ?? 0;
    pose.flightGear = sample.gear ?? 0;
    pose.wingFold = sample.wingFold ?? 0;
    pose.hook = sample.hook ?? 0;
    pose.flightRotorSpeed = sample.rotorSpeed ?? 0;
    pose.heightAbovePad = metresToWorld(sample.altitudeMetres ?? 0);
    pose.isPhysicallyMoving = Boolean(advancing && sample.phase !== 'parked');
    pose.wheelTravel = plan ? (pose.flightWheelOrigin ?? 0) + metresToWorld(sample.wheelMetres) : pose.wheelTravel;
    if (!plan) pose.flightWheelOrigin = pose.wheelTravel;
    const wheel = bucket.landingGear?.geometry.userData.mainWheelContact;
    let contactOffset = 0;
    if (wheel && bucket.metric && pose.flightGear < 1) {
        const y = wheel[0] * bucket.metric.scale.y;
        const z = wheel[1] * bucket.metric.scale.z;
        const tiltedY = Math.cos(pose.airPitch) * y - Math.sin(pose.airPitch) * z;
        contactOffset = (y - tiltedY) * (1 - pose.flightGear);
    }
    const wheelbase = wheel && bucket.metric ? (wheel[2] - wheel[1]) * bucket.metric.scale.z * METRES_PER_WORLD_UNIT : 0;
    pose.steer = sample.onGround ? Math.atan((sample.curvature ?? 0) * wheelbase) : 0;
    const departure = plan?.stand ?? anchor;
    const arrival = plan?.endStand ?? departure;
    const blend = sample.datumBlend ?? 0;
    const deckSurface = SEA_LEVEL_Y + metresToWorld(CARRIER_DECK.height);
    if (departure.carrierId) ground = deckSurface;
    if (plan?.endGroundDatum && blend > 0) {
        const end = arrival.carrierId ? deckSurface : sampleSurfaceElev?.(...plan.endGroundDatum);
        ground += ((Number.isFinite(end) ? end : ground + metresToWorld(plan.gradeDelta)) - ground) * blend;
    }
    pose.carrierId = (blend > 0.5 ? arrival : departure).carrierId;
    // The assigned carrier is also the altitude datum far from the ship. It is not a contact flag.
    // Leave the existing heave/heel coupling and parked wheel/gear poses entirely alone.
    const nearDeck = pose.carrierId && pose.heightAbovePad < FLIGHT_DECK_COUPLING_HEIGHT;
    const nearWheels = pose.flightGear < 1 && pose.heightAbovePad < WHEEL_CONTACT_MARGIN;
    pose.detailFlightContact = sample.onGround !== false || !Number.isFinite(sample.altitudeMetres)
        || !AIRBORNE_DETAIL_PHASES.has(sample.phase) || Boolean(nearDeck || nearWheels);
    pose.deckBay = !plan ? anchor.deckBay : null;
    [pose.wx, pose.wy, pose.wz] = planeToWorld(sample.planeX, sample.planeY,
        ground + pose.heightAbovePad + (bucket.metric?.groundOffset ?? 0) + contactOffset + 0.004);
}
