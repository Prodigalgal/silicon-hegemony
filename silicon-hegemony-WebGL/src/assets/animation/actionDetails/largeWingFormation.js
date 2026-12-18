import { FLIGHT_PHASES as P } from '@silicon-hegemony/core/game/missions/airNaval/flightTimeline.js';
import { AIR_MISSION_MODES } from '@silicon-hegemony/core/game/missions/airNaval/theaterControl.js';
import { MISSION_TYPES } from '@silicon-hegemony/core/game/totalWarSandboxSchema.js';
import { METRES_PER_WORLD_UNIT } from '@silicon-hegemony/core/game/physicalScale.js';

export function largeWingDetailAllowed(mission, aircraft, target, phase) {
    const factionId = aircraft?.factionId;
    const metadata = mission?.metadata;
    if (!aircraft?.id || typeof factionId !== 'string' || !factionId.trim()
        || mission?.type !== MISSION_TYPES.AIR_SORTIE || mission.status !== 'running' || mission.factionId !== factionId
        || metadata?.airMission !== AIR_MISSION_MODES.AIR_SUPERIORITY || !metadata.airFlightPlansById?.[aircraft.id]) return false;
    if (target?.owner === factionId) return true;
    // A recall can be acknowledged while the original outbound leg is still being drawn.
    return metadata.airRecall === true && (phase === P.INBOUND || phase === P.FINAL);
}

const K=(id,seconds,...knots)=>({id,seconds,knots:[[0,0,0,0,0,0],...knots,[1,0,0,0,0,0]]});
// [beat, pitch, heel, heave, tail piece, wing pieces]. These are additive artwork
// poses, not new flight mechanics. Gear, hatches and contact have no additive channels.
const clip={
    clear:K('raise-the-heavy-hull',1.35,[.16,-.033,.007,.016,.051,-.018],[.40,-.027,-.008,.018,.037,.022],
        [.66,.015,.009,-.006,-.026,-.014],[.86,.003,-.003,.003,-.009,.009]),
    retract:K('settle-after-the-wheel-state-changes',1.16,[.22,.028,-.006,-.012,-.044,.018],[.43,-.018,.017,.011,.035,.029],
        [.67,-.009,-.012,.008,.015,-.028],[.83,.006,.005,-.004,-.008,.013]),
    yieldUp:K('climb-cabin-relief',1.23,[.15,.019,.015,-.009,-.032,.035],[.39,.035,-.016,.010,-.054,-.025],
        [.63,-.018,.011,.008,.030,.018],[.85,.005,-.006,-.003,-.012,-.009]),
    levelUp:K('lift-levels-under-a-long-wing',1.42,[.18,-.020,.009,.010,.039,.021],[.46,.022,.018,.016,-.032,.024],
        [.64,.011,-.017,-.008,-.013,-.032],[.85,-.006,.006,.003,.012,.011]),
    outbound:K('long-wing-leaves-the-apron-leg',1.47,[.19,.026,.016,-.006,-.038,.024],[.44,-.020,.021,.014,.037,.043],
        [.63,.006,-.019,.006,-.014,-.039],[.84,-.004,.005,-.002,.011,.011]),
    renewedLift:K('gather-lift-on-the-open-leg',1.24,[.15,-.019,.007,.014,.041,-.012],[.39,-.032,-.016,.012,.056,-.027],
        [.62,.017,.011,-.008,-.032,.022],[.82,.005,.004,.003,-.011,.007]),
    turnWest:K('slow-left-wing-loading',1.25,[.15,-.013,-.025,.008,.022,-.052],[.42,.023,-.037,.012,-.033,-.062],
        [.65,-.008,.013,-.005,.019,.029],[.86,.004,.006,.003,-.010,.009]),
    turnEast:K('hold-the-right-shoulder',1.19,[.17,.016,.030,.008,-.024,.052],[.38,-.021,.015,-.007,.039,.034],
        [.57,.009,.025,.009,-.016,.042],[.78,-.006,-.010,.004,.010,-.023]),
    turnCounter:K('check-the-crossing-bank',1.11,[.14,.012,-.018,.007,-.022,-.035],[.33,-.021,.025,-.008,.035,.046],
        [.57,.013,.013,.012,-.016,.019],[.77,-.008,-.010,-.004,.011,-.016]),
    holdBank:K('loaded-bank-balance',1.37,[.15,-.010,.018,.010,.020,.037],[.39,.022,.012,.012,-.036,.025],
        [.61,-.017,-.018,-.008,.027,-.039],[.84,.005,.006,.004,-.010,.011]),
    turnRelease:K('bring-the-span-back-to-level',1.18,[.18,.019,-.019,-.007,-.031,-.039],[.43,-.017,.026,.011,.027,.051],
        [.63,-.008,.011,.003,.012,.018],[.82,.004,-.007,-.004,-.009,-.012]),
    home:K('long-return-balance',1.53,[.18,-.019,.024,.006,.030,.041],[.43,.027,.017,.014,-.045,.031],
        [.61,.008,-.021,-.009,-.017,-.045],[.85,-.006,.007,.002,.012,.014]),
    down:K('long-wing-downward-trim',1.27,[.15,.032,-.009,-.010,-.052,-.017],[.42,.020,-.018,-.004,-.031,-.028],
        [.66,-.017,.015,.009,.027,.023],[.85,.006,-.004,-.002,-.010,-.008]),
    downEase:K('let-the-descent-gentle',1.12,[.17,-.019,.021,.013,.032,.043],[.39,.027,-.017,-.004,-.046,-.036],
        [.61,.008,.012,.008,-.013,.021],[.84,-.007,-.006,-.003,.014,-.013]),
    approach:K('heavy-span-on-final',1.36,[.17,.017,-.026,.009,-.027,-.049],[.43,-.022,.020,-.007,.040,.041],
        [.61,.014,.010,.010,-.020,.018],[.83,-.005,-.006,-.003,.013,-.013]),
    forwardCheck:K('check-the-heavy-forward-slide',1.19,[.21,.036,.012,-.016,-.059,.019],[.48,.014,-.019,.004,-.022,-.036],
        [.70,-.017,.011,.010,.035,.021],[.87,.006,-.005,-.003,-.011,-.009]),
    extend:K('balanced-during-gear-extension',.87,[.16,-.019,-.018,.011,.039,-.038],[.39,.023,.012,-.010,-.044,.024],
        [.66,.009,.008,.006,-.017,.019],[.83,-.005,-.004,-.003,.011,-.010]),
};
const cruise=[
    K('quiet-span-nose-balance',1.73,[.18,-.026,.006,.015,.046,.012],[.41,-.010,-.012,.018,.023,-.023],
        [.64,.021,.012,-.007,-.038,.025],[.84,-.005,.004,.003,.011,.008]),
    K('quiet-span-port-relief',1.97,[.21,.012,-.027,.006,-.019,-.052],[.49,-.015,-.013,.014,.028,-.025],
        [.70,-.006,.018,-.007,.015,.037],[.86,.007,.005,.003,-.013,.010]),
    K('quiet-span-double-check',1.61,[.14,.019,.011,.008,-.033,.021],[.33,-.015,-.007,-.009,.026,-.016],
        [.51,.017,.013,.012,-.029,.026],[.69,-.013,-.010,-.004,.025,-.017],[.85,.004,.005,.002,-.009,.011]),
    K('quiet-span-right-side-settle',1.89,[.17,-.013,.024,.008,.027,.045],[.40,.020,.015,-.007,-.037,.027],
        [.67,.012,-.017,.010,-.021,-.038],[.82,-.004,-.006,.003,.010,-.011]),
    K('quiet-span-shallow-diagonal',2.08,[.16,.014,-.021,-.007,-.022,-.041],[.36,-.025,-.006,.016,.042,-.010],
        [.60,.007,.022,.005,-.013,.047],[.84,.007,.005,-.004,-.012,.010]),
];
const blend=p=>{const x=Math.max(0,Math.min(1,p));return x*x*(3-2*x);};
const gain=(n,d)=>Math.max(0,Math.min(1.65,Math.abs((n??d)/d)));
const keys=['pitch','roll','heave','tail','wing'];
const neutral={pitch:0,roll:0,heave:0,tail:0,wing:0};
const bankCue=new Set([clip.turnWest,clip.turnEast,clip.turnCounter,clip.holdBank,clip.turnRelease]);
const inRoute=p=>p===P.OUTBOUND||p===P.INBOUND;

function cue(h,s) {
    const {phase,vz,bank,gear,speed,accelerating,time}=s;
    if (phase===P.CLIMB && !h.open && vz>.5) return [clip.clear,'actual runway clearance while climbing'];
    if (phase!==h.phase) {
        if(phase===P.OUTBOUND)return [clip.outbound,'actual outbound flight leg begins'];
        if(phase===P.INBOUND)return [clip.home,'actual flight plan turns onto its return leg'];
        if(phase===P.FINAL)return [clip.approach,'the actual final approach entry'];
    }
    if (gear>=.97 && h.gear<.97 && vz>.8) return [clip.retract,'measured old gear retraction reaches stowed state'];
    if (gear<.87 && h.gear>=.87 && phase===P.FINAL) return [clip.extend,'real gear extension aloft, before contact'];
    if (phase===P.CLIMB && vz<s.climb*.69&&h.vz>=s.climb*.69) return [clip.yieldUp,'vertical climb begins to ease'];
    if (Math.abs(vz)<.45 && h.vz>=.45) return [clip.levelUp,'actual climb levels into flight'];
    if (inRoute(phase) && vz>s.climb*.44 && h.vz<=s.climb*.44) return [clip.renewedLift,'measured rise builds on the open leg'];
    if (bank<-.21 && h.bank>=-.21) {
        if(h.direction===1 && time-h.turnAt<1.2)return [clip.turnCounter,'a real left-to-right bank reversal'];
        return [clip.turnEast,'the actual right bank deepens'];
    }
    if (bank>.21 && h.bank<=.21) {
        if(h.direction===-1 && time-h.turnAt<1.2)return [clip.turnCounter,'a real right-to-left bank reversal'];
        return [clip.turnWest,'the actual left bank deepens'];
    }
    if (Math.abs(bank)>.31 && time>=h.bankAt+1.04&&h.time<h.bankAt+1.04)
        return [clip.holdBank,'genuine sustained bank holds under the route turn'];
    if (Math.abs(bank)<.075 && Math.abs(h.bank)>=.075) return [clip.turnRelease,'measured bank unwinds'];
    if (vz< -s.sink*.45 && h.vz>= -s.sink*.45) return [clip.down,'actual descent builds on the route'];
    if (vz> -s.sink*.58 && h.vz<= -s.sink*.58) return [clip.downEase,'actual vertical descent slackens'];
    if (phase===P.FINAL && speed>s.cruise*.47 && accelerating<-1.1 && h.accelerating>=-1.1)
        return [clip.forwardCheck,'measured speed loss on the final approach'];
    return null;
}

export function sampleLargeWingDetail(h,pose,profile,motion,uid,time,locked,reduced) {
    const {flightKey,detailFlightPhase:phase,detailVerticalSpeed:vz,detailFlightSpeed:speed,bankRoll:bank,flightGear:gear}=pose;
    if(!flightKey||!profile||!Number.isFinite(time)||![vz,speed,bank,gear].every(Number.isFinite)) {
        h.key=null;h.clip=null;return null;
    }
    const height=pose.heightAbovePad*METRES_PER_WORLD_UNIT;
    const fresh=h.uid!==uid||h.key!==flightKey||!Number.isFinite(h.time)||time<h.time||time-h.time>1;
    if(fresh){
        h.uid=uid;h.key=flightKey;h.clip=null;h.time=NaN;h.open=false;h.phase=null;h.stable=NaN;h.nextIdle=0;
        h.direction=0;h.turnAt=-Infinity;h.bankAt=Infinity;h.raw??={};h.old??={};
        Object.assign(h.raw,neutral);Object.assign(h.old,neutral);
    }
    const eligible=!locked&&!pose.detailFlightContact&&height>3;
    if(!eligible||reduced){ h.clip=null;Object.assign(h.raw,neutral); }
    if(h.time!==time){
        const observed=Number.isFinite(h.time),dt=time-h.time,accelerating=observed?(speed-h.speed)/dt:0;
        if(Math.abs(bank)>.31){if(!observed||Math.abs(h.bank)<=.31)h.bankAt=time;}
        else h.bankAt=Infinity;
        let next=eligible&&!reduced&&observed?cue(h,{phase,vz,speed,bank,gear,accelerating,time,
            climb:profile.climbRate,sink:profile.sinkRate,cruise:profile.cruise}):null;
        const steady=eligible&&!reduced&&inRoute(phase)&&speed>profile.cruise*.78&&Math.abs(bank)<.07
            &&Math.abs(vz)<.60&&Math.abs(accelerating)<.22;
        if(!steady){
            h.stable=NaN;
            if(h.ambient&&!next){h.clip=null;Object.assign(h.raw,neutral);}
        }else{
            if(!Number.isFinite(h.stable))h.stable=time;
            if(!next&&time-h.stable>2.2&&(!h.clip||time-h.since>h.clip.seconds+.62))
                next=[cruise[h.nextIdle++%cruise.length],'ambient: truly steady level cruise'];
        }
        if(next){
            [h.clip,h.cue]=next;h.ambient=h.cue.startsWith('ambient: ');h.since=time;
            Object.assign(h.old,h.raw);
        }
        if(Math.abs(bank)>.21){h.direction=Math.sign(bank);h.turnAt=time;}
        h.time=time;h.open=eligible;h.phase=phase;h.speed=speed;h.accelerating=accelerating;h.gear=gear;h.bank=bank;h.vz=vz;
    }
    if(!eligible||reduced||!h.clip)return null;
    const elapsed=time-h.since,p=elapsed/h.clip.seconds;
    if(p>=1){Object.assign(h.raw,neutral);return null;}
    const ks=h.clip.knots;
    let i=1;while(i<ks.length-1&&p>ks[i][0])i++;
    const a=ks[i-1],b=ks[i],w=blend((p-a[0])/(b[0]-a[0])),carry=1-blend(elapsed/.18);
    keys.forEach((key,j)=>{h.raw[key]=a[j+1]+(b[j+1]-a[j+1])*w+carry*(h.old[key]??0);});
    const bodyPitch=gain(motion?.climb,.12),bodyRoll=gain(motion?.bank,.24),clear=blend((height-3)/5);
    const turnGain=bankCue.has(h.clip)?gain(motion?.turnBank,.12):1;
    const r=h.out??={};
    r.id=h.clip.id;r.cue=h.cue;
    r.pitch=h.raw.pitch*clear*bodyPitch;r.roll=h.raw.roll*clear*bodyRoll*turnGain;
    r.heave=h.raw.heave*clear*Math.max(bodyPitch,bodyRoll);
    // Exact zero on the existing live gain stops this additive axis without touching the old motion.
    r.tail=h.raw.tail*clear*gain(motion?.elevator,.68);
    r.wing=h.raw.wing*clear*gain(motion?.aileron,.80)*turnGain;
    return keys.some(key=>r[key]!==0)?r:null;
}
