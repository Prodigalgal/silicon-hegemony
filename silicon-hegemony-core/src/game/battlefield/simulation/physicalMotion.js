import { METRES_PER_WORLD_UNIT, metresToWorld } from '../../physicalScale.js';
import { hasHorseGait, mountedCycles } from '../mountedGait.js';
import { SANDTABLE_WORLD_H, SANDTABLE_WORLD_W } from '../../sovereignty/worldSiteCatalog.js';
import { getSurfaceConvoyBodyScale } from '../battlefieldVehicleBounds.js';
import { ROAD_WHEELS } from '../logistics/roadLoadingLayout.js';
import { roadLoadFraction } from '../logistics/roadPayload.js';
import { BATTLEFIELD_ROLES, CARRY_KINDS, isVehicleTargetRole } from '../battlefieldCatalog.js';
import { getBipedStrideMetres, movementSpeedMetres } from '../unitLocomotion.js';
import { getRoadConvoyWheelbase, getRoadDriveProfile, signedAngle } from './groundVehicleMotion.js';
import { updateTruckSuspension } from './roadSuspensionMotion.js';

const TURN = Math.PI * 2;
const EARLY_WHEEL_TRAVEL = metresToWorld(3.1);
const TRACK_TRAVEL = metresToWorld(1.6);

function signedArcTravel(dx, dz, yaw, turn) {
    const midYaw = yaw - turn * 0.5;
    const chord = dx * Math.sin(midYaw) + dz * Math.cos(midYaw);
    return Math.abs(turn) > 1e-5 ? chord * (turn * 0.5) / Math.sin(turn * 0.5) : chord;
}

export function updateUnitStridePhases(sim) {
    for (let a = 0; a < sim.aliveListLen; a += 1) {
        const i = sim.aliveIndices[a];
        if (!sim.alive[i]) continue;
        const dx = (sim.x[i] - sim.prevX[i]) * SANDTABLE_WORLD_W;
        const dz = (sim.y[i] - sim.prevY[i]) * SANDTABLE_WORLD_H;
        const distance = Math.hypot(dx, dz);
        const mountedOrWheeled = isVehicleTargetRole(sim.role[i], sim.unitEra[i]);
        const turn = mountedOrWheeled ? signedAngle(sim.yaw[i] - sim.prevYaw[i]) : 0;
        if (hasHorseGait(sim.role[i], sim.unitEra[i])) {
            const cycles = mountedCycles(distance * METRES_PER_WORLD_UNIT, turn, movementSpeedMetres(sim.vx[i], sim.vy[i]));
            sim.stridePhase[i] = (sim.prevStridePhase[i] + TURN * cycles) % TURN;
            if (cycles > 0) {
                sim.groundTravel[i] += signedArcTravel(dx, dz, sim.yaw[i], turn);
                if (sim.role[i] === BATTLEFIELD_ROLES.CHARIOT) sim.groundTurn[i] += turn;
            }
            continue;
        }
        const cycleLength = mountedOrWheeled ? (sim.unitEra[i] <= 1 ? EARLY_WHEEL_TRAVEL : TRACK_TRAVEL) : metresToWorld(
            getBipedStrideMetres(sim.role[i], movementSpeedMetres(sim.vx[i], sim.vy[i]),
                Boolean(sim.carryKind?.[i] && sim.carryKind[i] !== CARRY_KINDS.NONE), sim.suppression?.[i] >= 0.55),
        );
        // Displacements caused by a teleport/redeployment must not advance gait by many cycles.
        const localStep = distance <= cycleLength * 2;
        const cycles = localStep ? distance / cycleLength : 0;
        sim.stridePhase[i] = (sim.prevStridePhase[i] + TURN * cycles) % TURN;
        if (mountedOrWheeled && localStep) {
            sim.groundTravel[i] += signedArcTravel(dx, dz, sim.yaw[i], turn);
            // Inner and outer wheels cover different arcs even on an ordinary axle.
            if (sim.groundTurn) sim.groundTurn[i] += turn;
        }
    }
}

export function updateRoadVehicleMotion(convoy, dt) {
    const dx = (convoy.x - convoy.prevX) * SANDTABLE_WORLD_W;
    const dz = (convoy.y - convoy.prevY) * SANDTABLE_WORLD_H;
    const length = Math.hypot(dx, dz);
    const yaw = convoy.yaw ?? 0;
    const priorYaw = convoy.prevYaw ?? yaw;
    const dYaw = signedAngle(yaw - priorYaw);
    const cart = convoy.eraIndex <= 1;
    const profile = cart ? ROAD_WHEELS.cart : ROAD_WHEELS.truck;
    const scale = getSurfaceConvoyBodyScale(convoy);
    const radius = profile.radius * scale;
    const drive = getRoadDriveProfile(convoy.eraIndex);
    const wheelbase = metresToWorld(getRoadConvoyWheelbase(convoy));
    const grounded = length > 0.00001 && length < 1;
    const travel = grounded ? signedArcTravel(dx, dz, yaw, dYaw) : 0;
    if (cart && dt > 0 && length < 1) {
        const pace = Math.abs(travel) / (metresToWorld(1) * dt);
        const effort = Math.max(0, pace - 1.6) * (0.002 + 0.001 * roadLoadFraction(convoy));
        const recovery = pace < 0.15 ? 0.022 : Math.max(0, 1.6 - pace) * 0.003;
        convoy.draftFatigue = Math.max(0, Math.min(1, (convoy.draftFatigue ?? 0) + (effort - recovery) * dt));
    }
    const steer = Math.abs(travel) > 0.00001 ? Math.max(-drive.steerLimit, Math.min(drive.steerLimit,
        Math.atan(dYaw * wheelbase / travel))) : 0;
    const previous = convoy.wheelAngle ?? 0;
    const angle = (previous + travel / radius) % TURN;
    convoy.prevWheelAngle = previous;
    convoy.wheelAngle = angle;
    // Positive yaw shortens the right arc. Steering wheels also cover the lateral
    // displacement at the front axle. Accumulate distance here, never from render time.
    const offset = profile.halfTrack * scale;
    const turn = grounded ? dYaw : 0;
    if (!cart) updateTruckSuspension(convoy, travel, turn, dt, !(length < 1));
    else if (convoy.suspension) delete convoy.suspension;
    const sideways = wheelbase * turn;
    const count = cart ? 2 : 4;
    if (convoy.axleAngles?.length !== count) convoy.axleAngles = Array(count).fill(previous);
    if (convoy.prevAxleAngles?.length !== count) convoy.prevAxleAngles = convoy.axleAngles.slice();
    const phases = convoy.axleAngles, prior = convoy.prevAxleAngles;
    for (let i = 0; i < phases.length; i++) {
        const arc = travel + (i % 2 === 0 ? offset : -offset) * turn;
        const distance = i < 2 ? arc : Math.sign(travel) * Math.hypot(arc, sideways);
        prior[i] = phases[i];
        phases[i] = (phases[i] + distance / radius) % TURN;
    }
    convoy.prevSteerAngle = convoy.steerAngle ?? 0;
    convoy.steerAngle = convoy.prevSteerAngle + (steer - convoy.prevSteerAngle) * Math.min(1, dt * 12);
}

export function updateCargoDoorMotion(convoy, dt) {
    const handling = convoy.cargoHandling;
    const handlingActively = handling && handling.operation === convoy.status
        && handling.phase !== 'complete' && handling.phase !== 'waiting';
    const unloading = (convoy.mode === 'rail' || convoy.mode === 'air') && convoy.status === 'unloading';
    const gateGoal = handlingActively || unloading || convoy.pickupOpen ? 1 : 0;
    convoy.prevGateProgress = convoy.gateProgress ?? 0;
    const remaining = gateGoal - convoy.prevGateProgress;
    convoy.gateProgress = convoy.prevGateProgress + Math.sign(remaining) * Math.min(dt * 3.5, Math.abs(remaining));
}

export function updateRailVehicleMotion(convoy) {
    const dx = (convoy.x - convoy.prevX) * SANDTABLE_WORLD_W;
    const dz = (convoy.y - convoy.prevY) * SANDTABLE_WORLD_H;
    const distance = Math.hypot(dx, dz);
    if (distance > 0.5) return;
    const yaw = convoy.yaw ?? 0;
    const forward = dx * Math.sin(yaw) + dz * Math.cos(yaw);
    convoy.railTravel = (convoy.prevRailTravel ?? 0) + Math.sign(forward) * distance;
}
