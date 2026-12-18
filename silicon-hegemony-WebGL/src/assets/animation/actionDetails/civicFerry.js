import { movementSpeedMetres } from '@silicon-hegemony/core/game/battlefield/unitLocomotion.js';
import { SANDTABLE_WORLD_W as W, SANDTABLE_WORLD_H as H } from '@silicon-hegemony/core/game/sovereignty/worldSiteCatalog.js';
import { METRES_PER_WORLD_UNIT } from '@silicon-hegemony/core/game/physicalScale.js';

const K = (id, span, ...samples) => ({ id, span, keys: [[0,0,0,0,0,0,0], ...samples, [1,0,0,0,0,0,0]] });
// [beat, hull pitch, heel, heave in hull units, rudder, port oar, starboard oar].
// Modern vessels consume only the first four pose channels. Neither variety alters a door, the dock,
// authoritative motion or the original stroke cycle; these are contact-safe secondary shapes.
const score = {
    departure:K('cast-off-trim',.93,[.18,-.032,.008,.013,-.034,.074,-.043],[.41,-.016,-.021,.006,.023,-.045,.076],[.73,.011,.010,-.004,.011,.020,-.021]),
    stretch:K('settle-onto-the-leg',1.11,[.22,.024,-.016,.008,.070,.031,.042],[.46,-.016,-.005,-.006,-.039,.067,-.025],[.75,.008,.013,.002,-.010,-.029,-.014]),
    steadySpeed:K('level-the-running-trim',1.22,[.15,.029,.008,-.008,-.063,-.040,.078],[.35,-.010,.014,.011,.041,.075,-.051],[.64,-.015,-.012,.004,.015,.032,-.025],[.83,.004,.004,-.002,-.017,-.029,.013]),
    buildSpeed:K('regather-way',1.07,[.20,-.022,-.015,.011,.026,-.082,.020],[.39,-.036,.014,.018,-.023,-.032,.078],[.65,.007,.012,-.004,-.011,.053,-.027],[.83,.009,-.004,-.001,.011,-.017,-.005]),
    easeSpeed:K('ease-way-underfoot',1.12,[.17,.038,.006,-.012,.039,.084,.019],[.43,.012,.021,-.007,-.068,.021,-.039],[.65,-.014,-.017,.006,.021,-.031,-.040],[.81,.006,.004,.003,.008,.016,.015]),
    left:K('port-shoulder-leads',.90,[.13,.008,-.026,.005,-.074,.073,-.015],[.32,-.020,-.038,.011,-.102,.106,.027],[.60,.012,-.012,-.005,.015,-.033,.048],[.82,-.005,.008,.002,.023,-.017,-.022]),
    right:K('starboard-arc-reaches',1.06,[.21,.018,.033,.006,.086,-.065,-.049],[.42,-.010,.019,.010,.041,.016,-.087],[.68,-.014,-.010,-.005,-.046,.079,.045],[.81,.003,.008,.004,-.012,-.019,.016]),
    heel:K('hold-the-corner-heel',1.18,[.16,-.014,.020,.012,.036,.042,-.055],[.36,-.021,-.010,.004,-.060,-.064,.032],[.64,.019,.018,-.006,.055,.073,-.009],[.86,-.007,-.006,.002,-.016,-.009,.018]),
    align:K('heading-first-stern-follows',.81,[.20,.006,.014,0,.094,-.024,.056],[.42,-.012,-.015,.004,-.065,.060,-.031],[.69,.009,.002,-.002,.027,-.031,-.013]),
    level:K('hull-stands-back-upright',1.01,[.21,-.014,-.021,-.006,-.035,.078,.033],[.41,.019,.033,.010,.072,-.046,-.072],[.68,.005,-.004,.002,-.024,-.027,.046],[.86,-.006,-.005,-.002,.009,.012,-.012]),
    reversal:K('counter-curve-stern-settle',.92,[.13,.016,-.012,.004,.078,-.063,-.014],[.33,-.011,.021,-.007,-.085,.083,.059],[.55,.012,.015,.010,-.038,-.014,-.047],[.76,-.006,-.006,-.003,.027,.021,-.010]),
    reachHarbor:K('line-up-for-harbor',1.04,[.17,-.018,.017,.006,.041,.038,-.061],[.38,.020,-.016,-.010,-.079,-.070,.030],[.63,.013,.011,-.003,.021,.076,.032],[.84,-.006,-.005,.003,.013,-.022,-.012]),
    harborEase:K('harbor-run-in-trim',.88,[.16,.031,.010,-.010,-.048,-.044,.034],[.34,.010,-.018,-.005,.049,.079,-.018],[.59,-.020,-.006,.008,.021,-.023,-.028],[.81,.007,.006,-.002,-.015,.012,.018]),
    slowPier:K('little-check-outside-the-berth',.74,[.14,-.012,.017,.004,.064,-.033,.055],[.37,.023,-.012,-.007,-.054,.043,-.055],[.65,-.009,.007,.003,.037,-.018,.021]),
};
const calm = [
    K('quiet-underway-bow-and-tail',1.73,[.16,-.019,.006,.011,-.027,.040,-.022],[.38,-.009,-.008,.014,.033,-.015,.051],[.63,.016,.010,-.005,-.019,.023,-.026],[.85,-.003,-.002,.003,.014,-.015,.012]),
    K('quiet-underway-beam-check',1.81,[.23,.008,.024,.009,.053,-.057,-.018],[.48,-.007,.007,-.003,.024,.045,.064],[.74,.004,-.021,-.007,-.061,.029,-.044],[.88,.003,.005,.002,.012,-.017,.008]),
    K('quiet-underway-double-righting',1.59,[.14,-.012,.011,.004,-.057,.019,-.064],[.29,.020,-.007,-.008,.049,.058,.039],[.48,-.015,.012,.013,-.040,-.076,-.024],[.66,.009,-.011,-.006,.026,.033,.024],[.83,-.002,.006,.002,-.014,-.018,.010]),
    K('quiet-underway-diagonal-hold',2.01,[.18,.022,-.018,-.006,.062,-.048,.029],[.44,-.018,-.025,.008,.033,-.036,.052],[.65,.006,.015,.011,-.045,.054,-.030],[.84,.003,.007,-.003,-.013,.009,-.021]),
    K('quiet-underway-stern-lift',1.65,[.15,.016,-.007,.008,-.041,.035,.029],[.36,.025,.007,.004,-.055,-.045,.065],[.60,-.019,-.011,-.010,.064,.058,-.035],[.78,-.006,.004,.004,-.017,-.015,-.015]),
];
const arc = [
    K('steady-curve-keel-gathers',1.69,[.17,-.018,.009,.007,.040,-.043,.039],[.39,.013,.024,-.008,.063,.069,-.041],[.62,.008,-.017,.008,-.057,-.037,.057],[.84,-.006,-.005,.002,-.017,.015,-.016]),
    K('steady-curve-aft-release',1.88,[.21,.017,-.023,-.004,-.065,.031,-.068],[.46,-.024,.009,.012,.056,.055,.031],[.66,-.009,.016,.006,.028,-.037,.028],[.85,.008,-.006,-.005,-.016,-.020,.010]),
    K('steady-curve-double-trim',1.75,[.15,.011,.019,.008,.050,.076,-.026],[.32,-.007,-.018,-.009,-.047,-.066,.063],[.53,.016,.013,.011,.043,.051,-.018],[.70,-.009,-.006,-.006,-.037,-.029,.026],[.86,.004,.005,.002,.012,.013,-.015]),
];

export const ferryContactClearance = wooden => wooden ? 11 : 23;

const validRoute = c => c.mode === 'sea' && c.purpose === 'transfer' && c.shipment
    && c.originDockSiteId && c.destDockSiteId && c.originDockSiteId !== c.destDockSiteId
    && Array.isArray(c.waypoints) && c.waypoints.length >= 2;
export function ferryArrivalDistance(c) {
    const last = c.waypoints?.at(-1);
    return last ? METRES_PER_WORLD_UNIT * Math.hypot((last[0]-c.x)*W,(last[1]-c.y)*H) : Infinity;
}
function cue(state, sample) {
    const { harbor, slow, speed, accel, rate, heel, distance, moved, time }=sample;
    if (speed < .16) return null;
    if (speed >= .68 && state.speed < .68 && moved < 12)
        return [score.departure,'real first push off the sailing berth'];
    if (distance < harbor && state.distance >= harbor)
        return [score.reachHarbor,'actual final routed approach enters the harbor'];
    if (distance < harbor && speed > 2 && accel < -.56 && state.accel >= -.56)
        return [score.harborEase,'measured braking during the final approach'];
    if (distance < harbor && speed < slow && state.speed >= slow)
        return [score.slowPier,'still underway but now below berthing speed'];
    if (moved >= 22 && state.moved < 22 && distance > harbor)
        return [score.stretch,'hull actually clears the origin dock reach'];
    if (rate < -.048 && state.rate >= -.048) {
        if (state.turnDir===1 && time-state.turnAt < 3) return [score.reversal,'course reverses into a measured counter-curve'];
        return [score.left,'actual port turn develops'];
    }
    if (rate > .048 && state.rate <= .048) {
        if (state.turnDir===-1 && time-state.turnAt < 3) return [score.reversal,'course reverses into a measured counter-curve'];
        return [score.right,'actual starboard turn develops'];
    }
    if (Math.abs(rate) < .022 && Math.abs(state.rate) >= .022 && Math.abs(heel) > .025)
        return [score.align,'heading stabilizes while the stern is still heeled'];
    if (Math.abs(heel) < .019 && Math.abs(state.heel) >= .019)
        return [score.level,'measured heel finally comes level'];
    if (Math.abs(heel) > .056 && time >= state.heelAt + .75 && state.time < state.heelAt + .75)
        return [score.heel,'real corner holds a heel long enough for a balance movement'];
    if (state.recovery && time-state.cornerAt<6 && distance>harbor && speed-state.cornerLow>2
        && Math.abs(rate)<.022 && Math.abs(heel)<.018 && accel>.42) {
        state.recovery=false;
        return [score.buildSpeed,'speed really recovers after the held curve'];
    }
    // A turn's corner-speed solver can make observed acceleration seesaw at each raster sample.
    // The true turning/heel cues own that phase rather than repeatedly faking speed corrections.
    if (distance > harbor && speed > 3 && Math.abs(rate) < .055 && Math.abs(heel) < .043) {
        if (Math.abs(accel) < .24 && state.accel >= .24) return [score.steadySpeed,'real forward acceleration settles'];
        if (accel > .45 && state.accel <= .45) return [score.buildSpeed,'the route regains measurable forward speed'];
        if (accel < -.50 && state.accel >= -.50) return [score.easeSpeed,'measured in-water slowdown before the berth'];
    }
    return null;
}

export function sampleCivicFerryDetail(state, convoy, time, wooden, blocked, reduced) {
    if (!validRoute(convoy) || convoy.id == null || !Number.isFinite(time)
        || ![convoy.x,convoy.y,convoy.yaw,convoy.vx,convoy.vy].every(Number.isFinite)) {
        state.id=null; state.time=NaN; state.clip=null; return null;
    }
    const first=convoy.waypoints[0], distance=ferryArrivalDistance(convoy), clearance=ferryContactClearance(wooden);
    const fresh=state.id!==convoy.id || !Number.isFinite(state.time) || time<state.time || time-state.time>1;
    if (fresh) {
        state.id=convoy.id; state.time=NaN; state.clip=null; state.heelAt=Infinity;
        state.turnDir=0; state.turnAt=-Infinity; state.cornerAt=-Infinity; state.recovery=false; state.group=''; state.stableAt=time; state.calm=state.arc=0;
    }
    const speed=movementSpeedMetres(convoy.vx,convoy.vy);
    const onRun=convoy.status==='enroute' && !blocked && distance>clearance && speed>.15;
    if (!onRun || reduced) state.clip=null;
    if (state.time!==time) {
        const observed=Number.isFinite(state.time), dt=time-state.time;
        const accel=observed?(speed-state.speed)/dt:0;
        const yaw=convoy.yaw, dy=observed?yaw-state.yaw:0;
        const rate=observed?Math.atan2(Math.sin(dy),Math.cos(dy))/dt:0;
        const heel=Number.isFinite(convoy.roll)?convoy.roll:0;
        const moved=METRES_PER_WORLD_UNIT*Math.hypot((convoy.x-first[0])*W,(convoy.y-first[1])*H);
        if (Math.abs(heel)>.056) {if (!observed || Math.abs(state.heel)<=.056) state.heelAt=time;}
        else state.heelAt=Infinity;
        if (Math.abs(heel)>.052 && Math.abs(rate)>.045) {
            state.cornerLow=time-state.cornerAt<.35?Math.min(state.cornerLow,speed):speed;
            state.cornerAt=time;state.recovery=true;
        }
        const harbor=wooden?68:92, slow=wooden?4.6:8.4;
        let next=onRun && !reduced && observed ? cue(state,{ harbor,slow,speed,accel,rate,heel,distance,moved,time }) : null;
        if (next && next[0]===state.clip && time<state.since+state.clip.span) next=null;
        let group='';
        if (onRun && !reduced && observed && speed>2.4 && distance>harbor) {
            // Steady *heading* and propulsion, not constant speed. Mild, uninterrupted acceleration
            // during the open crossing can host a detail; a brake transition or a changed arc cannot.
            if (Math.abs(rate)<.020 && Math.abs(heel)<.025 && accel>-.38 && Math.abs(accel-state.accel)<.16) group='calm';
            else if (Math.abs(heel)>.038 && heel*state.heel>0 && Math.abs(heel-state.heel)<.021
                && ((state.group==='arc' && Math.abs(rate)>.026) || (Math.abs(rate)>.035 && rate*state.rate>0))) group='arc';
        }
        if (group!==state.group) {
            if (state.ambient) state.clip=null;
            state.group=group;state.stableAt=time;
        }
        if (!next && group && time-state.stableAt>(group==='arc'?1.15:1.6)
            && (!state.clip || time>=state.since+state.clip.span+.36)) {
            const bank=group==='arc'?arc:calm;
            next=[bank[state[group]++%bank.length],group==='arc'?'ambient: genuinely sustained sea arc':'ambient: smooth forward way on a steady heading'];
        }
        if (next) { [state.clip,state.reason]=next;state.since=time;state.ambient=state.reason.startsWith('ambient: '); }
        if (Math.abs(rate)>.048) { state.turnDir=Math.sign(rate);state.turnAt=time; }
        state.time=time;state.speed=speed;state.accel=accel;state.rate=rate;state.yaw=yaw;state.heel=heel;
        state.distance=distance;state.moved=moved;
    }
    if (!onRun || reduced || !state.clip) return null;
    const age=(time-state.since)/state.clip.span;
    if (age>=1) return null;
    const keys=state.clip.keys;
    let i=1;
    while(i<keys.length-1 && age>keys[i][0]) i++;
    const a=keys[i-1],b=keys[i],u=Math.max(0,Math.min(1,(age-a[0])/(b[0]-a[0]))),w=u*u*(3-2*u);
    const dockFade=Math.min(1,(distance-clearance)/(wooden?7:12));
    const sample=j=>(a[j]+(b[j]-a[j])*w)*dockFade, out=state.pose??={};
    // Rated steel hulls carry less body accent; their only added local movement is the actual rudder.
    out.pitch=sample(1)*(wooden?1:.70);out.roll=sample(2)*(wooden?1:.66);out.heave=sample(3)*(wooden?1:.59);
    out.rudder=sample(4);
    out.port=wooden?sample(5):0;out.starboard=wooden?sample(6):0;
    return out;
}
