import { FLIGHT_PHASES as P } from '@silicon-hegemony/core/game/missions/airNaval/flightTimeline.js';
import { METRES_PER_WORLD_UNIT } from '@silicon-hegemony/core/game/physicalScale.js';

const score=(id,span,...frames)=>({id,span,keys:[[0,0,0,0,0,0],...frames,[1,0,0,0,0,0]]});
// The five tracks are visual body pitch, heel, vertical accent, and two independent
// angles on the existing main disk. They never alter the actual rotor spin, route or ground pose.
const A={
    lift:score('clear-the-skids',1.02,[.15,-.026,.006,.023,.030,-.018],[.38,-.033,-.008,.016,.049,.019],
        [.63,.010,.008,-.008,-.025,-.010],[.82,.004,-.003,.003,-.009,0]),
    liftGather:score('rise-gathers-the-cabin',1.15,[.21,.020,.015,.015,-.031,.019],[.49,-.014,.022,-.004,.042,.030],
        [.69,-.012,-.009,.006,.020,-.028],[.86,.004,.003,.002,-.008,.008]),
    liftEase:score('climb-weight-releases',1.22,[.13,.021,-.013,-.007,-.025,-.032],[.32,.033,.017,.020,-.040,.018],
        [.61,-.023,.012,.012,.025,.032],[.81,.006,-.005,-.004,-.010,-.014]),
    liftTop:score('high-level-arrival',.73,[.19,-.017,-.009,.012,.036,-.021],[.42,.024,.004,-.007,-.042,.013],
        [.69,-.007,.006,.004,.018,.017]),
    riseYaw:score('turn-while-the-skids-rise',.96,[.15,.009,.023,.007,.018,.039],[.39,-.014,.022,.010,-.026,.045],
        [.62,.008,-.017,-.004,.020,-.034],[.82,-.004,.005,.002,-.007,.009]),
    outbound:score('lean-onto-the-outbound-leg',1.10,[.19,-.034,.013,.005,.038,.027],[.42,-.025,-.017,.014,.057,-.035],
        [.68,.016,.007,-.008,-.025,.019],[.84,-.003,-.006,.003,.007,-.005]),
    forward:score('forward-slide-gathers',1.19,[.17,-.022,-.022,.007,.031,-.042],[.37,-.038,.016,.016,.056,.023],
        [.64,.013,.005,-.006,-.030,.014],[.82,.006,-.007,.003,-.013,-.008]),
    cruise:score('balance-the-established-cruise',1.30,[.16,.027,.010,-.009,-.042,.017],[.43,-.017,.025,.008,.028,.043],
        [.57,.012,-.013,.010,-.021,-.029],[.81,-.006,.006,-.005,.009,.012]),
    outboundBrake:score('check-forward-travel',1.02,[.15,.031,-.009,-.010,-.057,-.017],[.38,.022,.014,.011,-.038,.032],
        [.66,-.016,-.008,.005,.029,-.015],[.85,.005,.005,-.002,-.008,.012]),
    lowSpeed:score('gather-over-the-station',.82,[.19,-.018,.013,.016,.029,.033],[.39,.024,.016,-.009,-.038,.023],
        [.65,.006,-.012,.007,-.013,-.024],[.84,-.006,.002,0,.014,.008]),
    hover:score('settle-into-the-in-service-hover',1.08,[.17,.012,-.018,-.008,-.031,-.034],[.47,-.023,.010,.014,.037,.018],
        [.68,-.007,.014,.007,.021,.025],[.86,.005,-.006,-.003,-.009,-.008]),
    hoverTurn:score('hold-the-hovering-arc',1.04,[.16,-.014,.028,.008,.023,.059],[.36,.023,.013,-.006,-.040,.025],
        [.60,.011,-.015,.010,-.017,-.031],[.82,-.007,.005,-.004,.012,.012]),
    hoverEase:score('unwind-the-hover-arc',.91,[.21,.020,.017,.010,-.037,.042],[.39,-.008,-.025,-.009,.014,-.048],
        [.64,-.010,.011,.004,.018,.021],[.81,.004,-.003,.003,-.006,-.009]),
    hoverAlign:score('seat-the-new-homeward-heading',.66,[.16,.012,-.024,.006,-.020,-.044],[.36,.016,.015,-.006,-.026,.034],
        [.61,-.009,.009,.003,.018,.016],[.84,.004,-.004,.001,-.009,-.010]),
    inbound:score('pull-off-the-hover-homeward',1.19,[.18,-.031,-.016,-.007,.045,-.026],[.48,-.010,.023,.014,.029,.043],
        [.62,.018,.010,.008,-.035,.018],[.81,-.006,-.008,-.004,.011,-.016]),
    homeGather:score('gain-homeward-room',1.09,[.14,.016,.014,.008,-.029,.022],[.35,-.027,-.016,.004,.047,-.033],
        [.58,-.017,.023,-.005,.029,.040],[.80,.006,-.009,.004,-.012,-.016]),
    homeBrake:score('soft-homeward-check',1.11,[.23,.027,.023,-.011,-.043,.046],[.48,.008,-.021,.018,-.015,-.036],
        [.65,-.015,.004,.008,.025,.013],[.84,.004,.007,-.004,-.007,.010]),
    landing:score('start-the-vertical-return',1.00,[.17,.018,-.008,-.015,-.031,-.022],[.44,-.020,.017,.010,.035,.029],
        [.69,.012,.008,-.007,-.019,.013],[.86,-.004,-.004,.003,.008,-.009]),
    sink:score('carry-the-measured-descent',1.18,[.20,.023,.011,-.015,-.038,.025],[.44,.030,-.008,-.008,-.051,-.016],
        [.66,-.018,-.013,.009,.031,-.027],[.86,.007,.005,-.003,-.012,.009]),
    cushion:score('sink-eases-above-the-pad',.88,[.18,-.018,.021,.009,.035,.035],[.38,.016,-.012,.016,-.027,-.021],
        [.65,.007,.004,-.007,-.014,.012],[.83,-.004,-.006,.003,.010,-.010]),
    landYaw:score('keep-the-descending-cabin-aligned',.94,[.13,-.012,.028,.006,.017,.049],[.33,.019,.009,-.010,-.032,.023],
        [.58,.009,-.019,.008,-.016,-.033],[.78,-.007,.007,-.002,.014,.014]),
};
const calm=[
    score('quiet-flight-roof-sway',1.67,[.21,.003,.027,.014,-.008,.046],[.45,-.009,.013,.006,.019,.022],
        [.70,.007,-.025,-.007,-.013,-.042],[.85,.002,.006,.004,-.006,.013]),
    score('quiet-flight-nose-check',1.51,[.14,-.027,.006,.009,.046,.014],[.38,-.009,-.008,.018,.021,-.023],
        [.63,.021,.012,-.006,-.035,.027],[.82,-.007,.004,.004,.012,.009]),
    score('quiet-flight-diagonal-settle',1.82,[.15,.012,-.022,-.009,-.026,-.039],[.38,-.019,-.014,.015,.032,-.024],
        [.59,-.011,.020,.008,.023,.034],[.83,.008,.009,-.005,-.016,.018]),
    score('quiet-flight-double-balance',1.60,[.13,.019,.012,.011,-.029,.025],[.30,-.014,-.014,-.007,.019,-.034],
        [.49,.017,-.012,.009,-.028,-.023],[.68,-.013,.009,.006,.024,.015],[.84,.005,.004,-.004,-.008,.009]),
];
const holding=[
    score('steady-hover-height-relief',1.26,[.18,-.008,.015,.017,-.009,.028],[.42,.013,.010,-.011,-.025,.018],
        [.62,-.008,-.021,.006,.019,-.032],[.83,.004,.004,.003,-.009,.010]),
];

const bothLegs=phase=>phase===P.OUTBOUND||phase===P.INBOUND;
const smooth=x=>{const u=Math.max(0,Math.min(1,x));return u*u*(3-2*u);};
const gain=(actual,base)=>Math.max(0,Math.min(1.6,Math.abs((actual??base)/base)));
const neutral={ pitch:0, roll:0, heave:0, diskPitch:0, diskRoll:0 };
const channels=['pitch','roll','heave','diskPitch','diskRoll'];
const yawAccents=new Set([A.riseYaw,A.hoverTurn,A.hoverEase,A.hoverAlign,A.landYaw]);

function cue(h,s) {
    const {phase,vz,speed,turn,accel,cruise,climb,sink}=s;
    if (phase===P.VERTICAL_TAKEOFF) {
        if(!h.clear&&vz>.35) return [A.lift,'actual skid clearance during the vertical takeoff'];
        if (vz>=climb*.72 && h.vz<climb*.72) return [A.liftGather,'measured rise gains vertical speed'];
        if (vz<climb*.68 && h.vz>=climb*.68) return [A.liftEase,'measured climb slackens before level flight'];
        if (vz<.52 && h.vz>=.52) return [A.liftTop,'actual vertical rise levels out'];
        if (Math.abs(turn)>.15&&Math.abs(h.turn)<=.15) return [A.riseYaw,'real heading turns while still climbing'];
    }
    if (bothLegs(phase)) {
        const out=phase===P.OUTBOUND;
        if (h.phase!==phase) return [out?A.outbound:A.inbound,out?'real departure onto the outbound course':'actual departure from hover onto the home course'];
        if (speed>cruise*.30 && h.speed<=cruise*.30 && accel>.75)
            return [out?A.forward:A.homeGather,out?'measured forward travel gathers outbound':'measured forward travel gathers after hover'];
        if (speed>cruise*.90 && Math.abs(accel)<.32 && h.accel>=.32) return [A.cruise,'forward acceleration actually levels into cruise speed'];
        if (speed>cruise*.40 && accel<-.75 && h.accel>=-.75)
            return [out?A.outboundBrake:A.homeBrake,out?'measured braking toward station':'actual braking toward home'];
        if (out && speed<cruise*.15 && h.speed>=cruise*.15 && accel<-.55) return [A.lowSpeed,'forward translation tails off before station hover'];
    }
    if (phase===P.HOVER && speed<.4) {
        if(h.phase!==phase) return [A.hover,'genuine airborne station hover after travel'];
        if(Math.abs(turn)>.34&&Math.abs(h.turn)<=.34) return [A.hoverTurn,'station yaw rate rises during a real hover turn'];
        if(Math.abs(turn)<.43&&Math.abs(h.turn)>=.43) return [A.hoverEase,'actual hover turn begins to slow'];
        if(Math.abs(turn)<.10&&Math.abs(h.turn)>=.10) return [A.hoverAlign,'measured hover turn settles on the new heading'];
    }
    if (phase===P.VERTICAL_LANDING) {
        if(h.phase!==phase) return [A.landing,'real airframe begins the vertical landing phase'];
        if(vz< -sink*.66 && h.vz>= -sink*.66) return [A.sink,'measured descent gains speed well above contact'];
        if(vz> -sink*.77 && h.vz<= -sink*.77) return [A.cushion,'actual descent slows before touching down'];
        if(Math.abs(turn)>.17&&Math.abs(h.turn)<=.17) return [A.landYaw,'real heading correction during the descending approach'];
    }
    return null;
}

export function sampleRotorFormationDetail(state, pose, profile, motion, uid, time, locked, reducedMotion) {
    const { flightKey, detailFlightPhase:phase, detailVerticalSpeed:vz, detailFlightSpeed:speed, yaw }=pose;
    if (!flightKey || ![time,vz,speed,yaw].every(Number.isFinite) || !profile?.vertical) {
        state.key=null;state.clip=null;return null;
    }
    const height=pose.heightAbovePad*METRES_PER_WORLD_UNIT;
    const fresh=state.key!==flightKey || state.uid!==uid || !Number.isFinite(state.time) || time<state.time || time-state.time>1;
    if (fresh) {
        state.key=flightKey;state.uid=uid;state.clip=null;state.time=NaN;state.phase=null;state.clear=false;
        state.stableAt=time;state.group='';state.calm=state.hold=0;state.raw??={};state.residual??={};
        Object.assign(state.raw,neutral);Object.assign(state.residual,neutral);
    }
    const open=!locked && height>3 && !pose.detailFlightContact;
    if (!open || reducedMotion) { state.clip=null;Object.assign(state.raw,neutral); }
    if (state.time!==time) {
        const observed=Number.isFinite(state.time),dt=time-state.time;
        const dy=observed?yaw-state.yaw:0,turn=observed?Math.atan2(Math.sin(dy),Math.cos(dy))/dt:0;
        const accel=observed?(speed-state.speed)/dt:0;
        let next=open&&!reducedMotion&&observed?cue(state,{phase,vz,speed,turn,accel,
            cruise:profile.cruise,climb:profile.climbRate,sink:profile.sinkRate}):null;
        const group=!open||reducedMotion?'':bothLegs(phase)&&speed>profile.cruise*.70&&Math.abs(accel)<.18?
            'calm':phase===P.HOVER&&speed<.20&&Math.abs(turn)>.18?'hold':'';
        if (group!==state.group) {
            state.group=group;state.stableAt=time;
            if(state.ambient) {state.clip=null;Object.assign(state.raw,neutral);}
        }
        if (!next&&group&&observed&&time-state.stableAt>(group==='hold'?1.35:1.8)
            && (!state.clip||time-state.since>state.clip.span+.49)) {
            const idle=group==='hold'?holding:calm;
            next=[idle[state[group]++%idle.length],group==='hold'?'ambient: real aerial hover arc':'ambient: real sustained forward flight'];
        }
        if (next) {
            [state.clip,state.reason]=next;
            state.ambient=state.reason.startsWith('ambient: ');
            Object.assign(state.residual,state.raw);state.since=time;
        }
        state.time=time;state.yaw=yaw;state.phase=phase;state.clear=open;state.speed=speed;
        state.turn=turn;state.accel=accel;state.vz=vz;
    }
    if (!open||reducedMotion||!state.clip) return null;
    const elapsed=time-state.since, p=elapsed/state.clip.span;
    if (p>=1) { Object.assign(state.raw,neutral);return null; }
    const keys=state.clip.keys;
    let i=1;
    while(i<keys.length-1 && p>keys[i][0]) i++;
    const a=keys[i-1],b=keys[i],w=smooth((p-a[0])/(b[0]-a[0])),old=1-smooth(elapsed/.14);
    for(let j=0;j<channels.length;j++){
        const k=channels[j], v=j+1;
        state.raw[k]=a[v]+(b[v]-a[v])*w+old*(state.residual[k]??0);
    }
    const wClear=smooth((height-3)/4), bodyPitch=gain(motion?.climb,-.065), bodyRoll=gain(motion?.bank,.26);
    const amount=state.raw,r=state.output??={};
    const turnWeight=yawAccents.has(state.clip)?gain(motion?.turnBank,.10):1;
    r.id=state.clip.id;r.reason=state.reason;
    r.pitch=amount.pitch*bodyPitch*wClear;r.roll=amount.roll*bodyRoll*turnWeight*wClear;
    r.heave=amount.heave*Math.max(bodyPitch,bodyRoll)*wClear;
    r.diskPitch=amount.diskPitch*bodyPitch*gain(motion?.elevator,.68)*wClear;
    r.diskRoll=amount.diskRoll*bodyRoll*turnWeight*gain(motion?.aileron,.80)*wClear;
    return channels.some(key=>r[key]!==0)?r:null;
}
