import { sampleCourseLeg } from '../../battlefield/navigation/planarCourse.js';
import { sampleCourseTime } from './courseTiming.js';

export const FLIGHT_PHASES = Object.freeze({
    PARKED: 'parked',
    WAITING_FOR_CLEARANCE: 'waiting_for_clearance',
    TAXI_OUT: 'taxi_out',
    HOLD_SHORT: 'hold_short',
    LINE_UP: 'line_up',
    UNFOLD: 'unfold_wings',
    FOLD: 'fold_wings',
    TAKEOFF_ROLL: 'takeoff_roll',
    CLIMB: 'climb',
    OUTBOUND: 'outbound',
    HOVER: 'hover',
    INBOUND: 'inbound',
    FINAL: 'final',
    ROLLOUT: 'rollout',
    TAXI_IN: 'taxi_in',
    TURNAROUND: 'turnaround',
    SPOOL: 'spool',
    VERTICAL_TAKEOFF: 'vertical_takeoff',
    VERTICAL_LANDING: 'vertical_landing',
    SHUTDOWN: 'shutdown',
});

const clamp = (t) => Math.min(1, Math.max(0, t));
export const smooth = (t) => { const u = clamp(t); return u * u * (3 - 2 * u); };
const smoothDerivative = (t) => { const u = clamp(t); return 6 * u * (1 - u); };

export function travelPhase(phase, legs, entrySpeed, exitSpeed, fields = {}) {
    const length = legs.reduce((sum, leg) => sum + leg.length, 0);
    const durationSec = 2 * length / (entrySpeed + exitSpeed);
    return { phase, legs, durationSec, length, entrySpeed, acceleration: (exitSpeed - entrySpeed) / durationSec, ...fields };
}

export function assembleFlight(phases, fields) {
    let totalSec = 0;
    let wheelMetres = 0;
    let onStationSec = 0;
    const itinerary = phases.map((phase) => {
        const stage = { ...phase, startSec: totalSec, wheelMetres };
        totalSec += stage.durationSec;
        if (stage.onGround) wheelMetres += stage.length ?? stage.course?.totalMetres ?? 0;
        if (stage.phase === FLIGHT_PHASES.OUTBOUND) onStationSec = totalSec;
        return stage;
    });
    return { ...fields, itinerary, totalSec, onStationSec, wheelMetres };
}

function sampleStageHorizontal(stage, elapsed) {
    if (stage.course) {
        const { leg, along, speed } = sampleCourseTime(stage.course, elapsed);
        return { ...sampleCourseLeg(leg, along), speed, curvature: leg.curvature, travelled: leg.startMetres + along };
    }
    if (stage.point) {
        const angle = stage.yawTravel ?? 0;
        return { planeX: stage.point[0], planeY: stage.point[1], yaw: stage.yaw + angle * smooth(elapsed / stage.durationSec),
            speed: 0, curvature: 0, travelled: 0 };
    }
    const travelled = Math.max(0, Math.min(stage.length, elapsed * (stage.entrySpeed + elapsed * stage.acceleration * 0.5)));
    let remaining = travelled;
    for (const leg of stage.legs) {
        if (remaining <= leg.length + 1e-8 || leg === stage.legs.at(-1)) {
            const along = Math.min(remaining, leg.length);
            return { ...sampleCourseLeg(leg, along), speed: Math.max(0, stage.entrySpeed + elapsed * stage.acceleration), travelled,
                curvature: leg.curvature, turnBlend: smooth(along / 48) * smooth((leg.length - along) / 48) };
        }
        remaining -= leg.length;
    }
}

function sampleHeight(from, to, elapsed, durationSec) {
    if (durationSec <= 0) return [to, 0];
    const phase = elapsed / durationSec;
    return [from + (to - from) * smooth(phase), (to - from) / durationSec * smoothDerivative(phase)];
}

function sampleStageHeight(plan, stage, elapsed) {
    if (!stage.highRoute) return sampleHeight(stage.fromHeight ?? 0, stage.toHeight ?? 0, elapsed, stage.durationSec);
    const high = plan.highRoute;
    const segmentTime = stage.startSec + elapsed - high.startSec;
    if (segmentTime < high.climbSec) return sampleHeight(high.initial, high.height, segmentTime, high.climbSec);
    if (segmentTime > high.durationSec - high.descentSec) {
        return sampleHeight(high.height, high.final, segmentTime - (high.durationSec - high.descentSec), high.descentSec);
    }
    return [high.height, 0];
}

export function sampleFormationFlight(plan, elapsedSec) {
    if (plan.airborneStart && elapsedSec <= 0) return { ...plan.airborneStart };
    if (elapsedSec <= 0 || elapsedSec >= plan.totalSec) {
        const arrived = elapsedSec > 0 && plan.endStand && !plan.groundRecall;
        return { ...(arrived ? plan.endStand : plan.stand), phase: FLIGHT_PHASES.PARKED,
            ...(plan.transfer && { datumBlend: arrived ? 1 : 0 }), altitudeMetres: 0, verticalSpeed: 0, speedMetres: 0,
            pitch: 0, bank: 0, gear: 0, rotorSpeed: 0, onGround: true, wheelMetres: elapsedSec > 0 ? plan.wheelMetres : 0 };
    }
    const stage = plan.itinerary.find(({ startSec, durationSec }) => elapsedSec < startSec + durationSec) ?? plan.itinerary.at(-1);
    const elapsed = Math.min(stage.durationSec, elapsedSec - stage.startSec);
    const fraction = elapsed / stage.durationSec;
    const motion = sampleStageHorizontal(stage, elapsed);
    const profile = plan.profile;
    const [height, verticalSpeed] = sampleStageHeight(plan, stage, elapsed);
    const datumBlend = plan.transfer && !plan.groundRecall
        ? smooth((elapsedSec - plan.highRoute.startSec) / plan.highRoute.durationSec) : 0;
    const altitudeMetres = stage.highRoute ? height - (plan.gradeDelta ?? 0) * datumBlend : height;
    let pitch = stage.rotate
        ? -profile.rotationPitch * smooth((fraction - 0.79) / 0.21)
        : stage.flare
            ? -Math.atan2(verticalSpeed, motion.speed) - profile.rotationPitch * smooth((fraction - 0.68) / 0.32) * 0.56
            : stage.phase === FLIGHT_PHASES.ROLLOUT
                ? -profile.rotationPitch * (1 - smooth(fraction * 6)) * 0.56
                : -Math.atan2(verticalSpeed, Math.max(1, motion.speed));
    if (stage.phase === FLIGHT_PHASES.CLIMB) pitch -= profile.rotationPitch * (1 - smooth(fraction * 2.8));
    if (profile.vertical) {
        const thrust = Math.min(1, motion.speed / profile.cruise);
        pitch = stage.course ? thrust * 0.135 * smooth(fraction / 0.15) * smooth((1 - fraction) / 0.15) : 0;
    }
    const bank = stage.onGround ? 0 : -Math.atan(motion.curvature * motion.speed ** 2 / 9.81) * (motion.turnBlend ?? 1);
    const rotorSpeed = (profile.rotorRate ?? 0) * (stage.phase === FLIGHT_PHASES.SPOOL ? smooth(fraction)
        : stage.phase === FLIGHT_PHASES.SHUTDOWN ? 1 - smooth(fraction) : 1);
    const gear = profile.vertical ? 0 : smooth((altitudeMetres - 2.6) / Math.max(1, profile.bayHeight - 2.6));
    const landingOnDeck = (plan.endStand ?? plan.stand).carrierId;
    const hook = !landingOnDeck ? 0 : stage.phase === FLIGHT_PHASES.FINAL ? smooth(elapsed / profile.hookSec)
        : stage.phase === FLIGHT_PHASES.ROLLOUT ? smooth((stage.durationSec - elapsed) / profile.hookSec) : 0;
    const wingFold = stage.phase === FLIGHT_PHASES.UNFOLD ? 1 - smooth(fraction)
        : stage.phase === FLIGHT_PHASES.FOLD ? smooth(fraction) : stage.wingFold ?? 0;
    const output = { planeX: motion.planeX, planeY: motion.planeY, yaw: motion.yaw, phase: stage.phase, altitudeMetres, verticalSpeed,
        ...(profile.carrierCapable && { hook, wingFold }), ...(plan.transfer && { datumBlend }),
        speedMetres: motion.speed, pitch, bank, gear, rotorSpeed, onGround: Boolean(stage.onGround), curvature: motion.curvature,
        wheelMetres: stage.wheelMetres + (stage.onGround ? motion.travelled : 0) };
    if (plan.airborneStart && elapsedSec < 1.4) {
        const weight = 1 - smooth(elapsedSec / 1.4);
        for (const key of ['pitch', 'bank', 'gear', 'hook']) {
            output[key] += ((plan.airborneStart[key] ?? 0) - output[key]) * weight;
        }
    }
    return output;
}
