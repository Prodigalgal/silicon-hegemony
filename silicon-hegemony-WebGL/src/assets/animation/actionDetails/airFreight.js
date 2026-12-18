import { movementSpeedMetres } from '@silicon-hegemony/core/game/battlefield/unitLocomotion.js';

// Game engine altitude coordinates, not real flight units. Retraction in the cargo renderer
// completes around .0052; leave a margin on both sides of the interpolated render pose.
export const FREIGHT_DETAIL_CLEARANCE_Z = .006;
const K = (id, span, ...knots) => ({ id, span, keys: [[0,0,0,0,0], ...knots, [1,0,0,0,0]] });
// [beat, body pitch, heel, local elevator, local aileron]. Authored secondary gestures;
// the route, contact, doors, gear, wheel positions, and simulation are not changed.
const scores = {
    lift: K('clear-of-runway',.54,[.19,-.033,.004,.048,0],[.47,-.012,-.006,.022,-.006],[.74,.010,.003,-.019,.004]),
    join: K('join-main-air-leg',.61,[.15,.022,-.018,-.034,-.011],[.42,-.014,-.026,.010,-.030],[.65,.008,.010,.015,.012],[.82,.003,-.007,-.004,-.008]),
    levelClimb: K('finish-the-lift',.77,[.26,.026,.005,-.045,.008],[.49,.018,-.012,.006,-.018],[.69,-.013,.007,.029,.013],[.83,.005,0,-.006,0]),
    bankRight: K('take-the-right-arc',.82,[.18,-.009,-.043,.011,-.061],[.38,.018,-.021,-.020,-.025],[.67,-.012,.015,.007,.018]),
    bankLeft: K('roll-the-left-shoulder',.87,[.15,.018,.020,-.012,.044],[.32,-.013,.044,.020,.057],[.59,.006,.027,-.011,.009],[.79,-.004,-.009,.006,-.023]),
    longBank: K('hold-a-banked-trim',1.07,[.17,.008,.022,-.019,.037],[.33,-.028,.005,.030,.005],[.56,-.011,-.014,.012,-.025],[.81,.013,.004,-.014,.006]),
    yawStop: K('course-lock-tail-check',.43,[.20,.014,.005,.033,.004],[.40,-.017,.008,-.046,.009],[.61,.008,-.004,.021,-.006],[.80,-.003,0,-.006,0]),
    bankOut: K('wings-back-on-level',.78,[.18,-.010,-.026,-.011,-.039],[.44,.022,.036,.024,.054],[.69,-.009,-.008,-.006,-.018]),
    steadySpeed: K('settle-to-even-speed',.87,[.25,.027,.012,-.034,.008],[.51,-.015,.018,.015,.027],[.73,.004,-.010,.009,-.016]),
    speedUp: K('take-up-the-speed-again',.68,[.17,-.018,.007,.031,-.014],[.38,-.030,-.014,.046,-.021],[.65,.016,.006,-.024,.008],[.82,.006,.004,-.009,.004]),
    approach: K('set-up-on-final',.52,[.16,.014,-.025,-.022,-.033],[.38,-.018,.019,.036,.032],[.68,.009,.005,-.014,.007]),
    sink: K('hold-the-established-descent',.51,[.19,.031,.006,-.038,.008],[.43,.018,-.006,-.020,-.014],[.66,-.012,.009,.015,.012],[.86,.005,0,-.004,0]),
    raise: K('ease-the-nose-before-contact',.44,[.16,-.030,.008,.055,.013],[.43,-.019,-.005,.024,-.010],[.67,.006,.002,-.021,.004]),
};
const still = [
    K('quiet-flight-elevator-balance',1.39,[.18,.007,-.004,.024,-.006],[.38,-.017,.005,-.038,.008],[.68,.014,-.006,.028,-.009],[.85,-.004,.002,-.010,.004]),
    K('quiet-flight-wing-balance',1.73,[.25,.001,.027,.004,.048],[.53,-.006,.018,.011,.020],[.73,.004,-.023,-.012,-.037],[.87,.001,.006,-.003,.012]),
    K('quiet-flight-nose-bob',1.42,[.17,-.025,.009,.034,.008],[.36,.016,.012,-.024,.015],[.59,.021,-.009,-.033,-.016],[.80,-.009,-.004,.011,-.006]),
    K('quiet-flight-oblique-trim',1.57,[.14,.011,-.022,-.016,-.027],[.36,-.024,-.018,.032,-.041],[.61,-.002,.023,.009,.051],[.79,.010,.010,-.011,.010]),
    K('quiet-flight-soft-double-check',1.61,[.13,.018,.012,.025,-.008],[.32,-.011,.004,-.029,-.011],[.49,.021,-.014,.033,.024],[.67,-.013,.014,-.019,.009],[.84,.004,-.005,.009,-.013]),
];
const turn = [
    K('steady-arc-tail-settle',1.61,[.19,.012,.013,.035,.007],[.34,-.016,.008,-.030,.021],[.61,.014,-.023,.014,-.034],[.79,.006,.010,-.009,.012]),
    K('steady-arc-wing-relief',1.86,[.16,-.006,-.019,-.012,-.031],[.42,-.011,.025,.010,.044],[.58,.020,.015,-.019,.016],[.77,-.006,-.013,.008,-.022]),
    K('steady-arc-diagonal-settle',1.44,[.21,-.021,.011,.029,.031],[.35,.021,-.031,-.019,-.043],[.57,.012,-.014,-.021,-.024],[.82,-.007,.013,.015,.027]),
];

export function airFreightPhase(convoy) {
    if (convoy.mode !== 'air' || convoy.purpose !== 'transfer' || convoy.airMissionType !== 'hub_transfer'
        || convoy.status !== 'enroute' || !convoy.takeoffRunwayPlan || !convoy.landingRunwayPlan
        || !Array.isArray(convoy.waypoints) || convoy.waypoints.length < 4) return null;
    const n = convoy.waypoints.length, i = convoy.waypointIdx;
    return i === 1 ? 'lift' : i === n - 2 ? 'final' : i === n - 1 ? 'rollout'
        : Number.isInteger(i) && i > 1 && i < n - 2 ? 'route' : null;
}

function choose(state, phase, speed, accel, z, vz, bank, pitch, pitchRate, rate, now) {
    if (!state.active && phase === 'lift') return [scores.lift, 'airborne after actual runway clearance'];
    if (state.phase !== phase) {
        if (phase === 'route') return [scores.join, 'begin the main leg after launch'];
        if (phase === 'final') return [scores.approach, 'enter the planned final leg'];
    }
    if (phase === 'route') {
        if (state.vz > .007 && vz <= .007 && z > .027) return [scores.levelClimb, 'measured climb rate settles at height'];
        if (bank > .47 && state.bank <= .47) return [scores.bankLeft, 'actual left bank develops in flight'];
        if (bank < -.47 && state.bank >= -.47) return [scores.bankRight, 'actual right bank develops in flight'];
        if (Math.abs(rate) < .025 && Math.abs(state.rate) >= .08 && Math.abs(bank) > .13)
            return [scores.yawStop, 'heading stops rotating while the wings remain banked'];
        if (Math.abs(bank) < .09 && Math.abs(state.bank) >= .09)
            return [scores.bankOut, 'actual flight bank unwinds'];
        if (Math.abs(bank) > .38 && now >= state.bankSince + .94 && state.time < state.bankSince + .94)
            return [scores.longBank, 'a real, sustained turn reaches a stable bank'];
        if (speed > 25 && Math.abs(accel) <= .7 && state.accel > .7)
            return [scores.steadySpeed, 'forward ground-tracked speed actually evens out'];
        if (speed > 30 && accel > 2.4 && Math.abs(state.accel) < .7)
            return [scores.speedUp, 'forward acceleration resumes after a steady interval'];
    }
    if (phase === 'final') {
        if (vz < -.017 && state.vz >= -.017) return [scores.sink, 'measured final descent settles'];
        if (pitch > .09 && pitchRate < -.075 && state.pitchRate >= -.075 && vz < -.008)
            return [scores.raise, 'approach body attitude begins easing before gear contact'];
    }
    return null;
}

export function sampleAirFreightDetail(state, convoy, time, renderZ, blocked, reducedMotion) {
    const phase = airFreightPhase(convoy);
    const z = convoy.z, pitch = convoy.pitch, bank = convoy.roll;
    if (!phase || !Number.isFinite(time) || convoy.id == null || ![z, pitch, bank, convoy.vx, convoy.vy, convoy.yaw].every(Number.isFinite)) {
        state.id = null;
        state.time = NaN;
        state.clip = null;
        return null;
    }
    const reset = state.id !== convoy.id || !Number.isFinite(state.time) || time < state.time || time - state.time > 1;
    if (reset) {
        state.id=convoy.id; state.time=NaN; state.clip=null; state.active=false; state.phase=null;
        state.bankSince=Infinity; state.stableSince=time; state.group=''; state.still=state.turn=0;
    }
    const seen = Number.isFinite(state.time);
    // Store authoritative eligibility independently of interpolation or a preference toggle.
    // If the render pose is still between a runway and an airborne sample, only drawing waits.
    const active = phase !== 'rollout' && z > FREIGHT_DETAIL_CLEARANCE_Z && !blocked;
    const enabled = active && !reducedMotion;
    if (!enabled) state.clip = null;
    if(state.time !== time) {
        const dt = time - state.time;
        const speed = movementSpeedMetres(convoy.vx, convoy.vy), accel = seen ? (speed - state.speed) / dt : 0;
        const vz = seen ? (z - state.z) / dt : 0, pitchRate = seen ? (pitch - state.pitch) / dt : 0;
        const dy = seen ? convoy.yaw - state.yaw : 0, rate = seen ? Math.atan2(Math.sin(dy),Math.cos(dy)) / dt : 0;
        if (Math.abs(bank) > .38) { if (!seen || Math.abs(state.bank ?? 0) <= .38) state.bankSince = time; }
        else state.bankSince = Infinity;
        let next = enabled && seen && speed > 4 ? choose(state,phase,speed,accel,z,vz,bank,pitch,pitchRate,rate,time) : null;
        let group = '';
        if(enabled && phase === 'route' && speed > 23 && z > .030 && Math.abs(vz) < .0018 && Math.abs(accel) < 1) {
            if (Math.abs(bank) < .07 && Math.abs(rate) < .06) group='still';
            else if (Math.abs(bank) > .38 && Math.abs(bank - state.bank) < .025 && Math.abs(rate - state.rate) < .075) group='turn';
        }
        if (group !== state.group) {
            if (state.cue?.startsWith('ambient:')) state.clip=null;
            state.stableSince=time; state.group=group;
        }
        if (!next && group && time-state.stableSince > 1.0 && (!state.clip || time-state.since > state.clip.span+.43)) {
            const motions=group==='still'?still:turn;
            next=[motions[state[group]++%motions.length],group==='still'?'ambient: level freight cruise':'ambient: sustained curved leg'];
        }
        if (next) { [state.clip,state.cue]=next; state.since=time; }
        state.time=time; state.phase=phase; state.active=active; state.speed=speed; state.accel=accel;
        state.z=z; state.vz=vz; state.yaw=convoy.yaw; state.rate=rate; state.bank=bank; state.pitch=pitch; state.pitchRate=pitchRate;
    }
    if (!enabled || !(renderZ > FREIGHT_DETAIL_CLEARANCE_Z) || !state.clip || time-state.since >= state.clip.span) return null;
    const age=(time-state.since)/state.clip.span, keys=state.clip.keys;
    let n=1;
    while(n<keys.length-1 && age>keys[n][0]) n++;
    const a=keys[n-1],b=keys[n],u=Math.max(0,Math.min(1,(age-a[0])/(b[0]-a[0]))),w=u*u*(3-2*u);
    const out=state.pose??={};
    out.id=state.clip.id;out.cue=state.cue;
    out.pitch=a[1]+(b[1]-a[1])*w;out.roll=a[2]+(b[2]-a[2])*w;
    out.elevator=a[3]+(b[3]-a[3])*w;out.aileron=a[4]+(b[4]-a[4])*w;
    return out;
}
