import { TACTICAL_UNIT_ASSET_IDS as T } from '../../artAssetContracts.js';
// Opt in only the assets whose actual rig and routed motion have been checked.
const QUALIFIED = new Set([T.AIRCRAFT,T.CARRIER_FIGHTER,T.SUBMARINE]);
export const hasQualifiedFormationDetail = assetId => QUALIFIED.has(assetId);

// Artist-authored secondary motion. A key is [beat, pitch, roll, heave, secondary linked surface].
// In-service idle/glide gestures are explicitly ambient, not fabricated wind, contacts or navigation.
const scored=(id,duration,...frames)=>Object.freeze({id:'service/'+id,duration,frames:[[0,0,0,0,0],...frames,[1,0,0,0,0]]});
const air={
    climb:scored('leave-the-ground',1.12,[.18,-.043,.012,0,.05],[.47,.014,-.018,.009,-.04],[.72,-.007,.01,0,.018]),
    outbound:scored('level-outbound',1.24,[.19,.029,.024,0,-.034],[.42,.018,.044,0,-.02],[.59,-.018,-.014,.005,.017],[.82,.002,.01,0,.008]),
    inbound:scored('homeward-gather',1.27,[.20,-.012,-.047,0,.012],[.53,.028,-.021,0,-.028],[.74,.009,.024,.004,-.012]),
    final:scored('approach-settle',1.18,[.17,.051,.006,-.004,-.042],[.31,.030,-.015,0,.021],[.67,-.017,.002,.006,.024]),
    unloadClimb:scored('ease-out-of-steep-climb',.89,[.15,.046,-.004,.012,-.035],[.34,.018,.019,.007,-.020],
        [.57,-.025,.008,-.003,.032],[.80,.007,-.004,0,-.009]),
    hookSet:scored('steady-with-hook-set',.81,[.12,.004,.040,-.002,.022],[.31,.026,-.016,-.006,-.036],
        [.63,-.020,-.006,.004,.018],[.81,.003,.011,.002,-.005]),
    stowed:scored('balance-after-gear-stows',.96,[.20,-.029,-.009,.004,.027],[.34,.024,.007,-.003,.017],[.66,.008,-.004,0,-.019]),
    extending:scored('balance-as-gear-opens',1.03,[.14,.018,.024,-.004,-.031],[.39,.046,-.012,-.008,-.022],[.58,-.021,-.006,.002,.024]),
    vertical_takeoff:scored('leave-hover-pad',1.09,[.12,-.011,-.023,.006,0],[.31,-.033,.016,.016,0],[.59,.022,-.011,.007,0],[.81,-.008,.003,0,0]),
    hover:scored('set-hover-attitude',1.27,[.21,.041,.009,-.003,0],[.45,-.011,-.027,.012,0],[.73,.010,.018,.006,0]),
    vertical_landing:scored('near-hover-pad',1.08,[.17,-.019,-.028,-.006,0],[.41,.024,-.009,.003,0],[.72,-.009,.013,-.002,0]),
    top:scored('vertical-motion-levels',1.03,[.16,.033,-.004,-.004,.024],[.47,.011,.018,.005,.004],[.72,-.010,.009,0,-.027]),
    down:scored('ease-into-lower-air',1.08,[.24,-.017,.038,0,-.011],[.45,.029,.016,-.004,.036],[.82,.011,-.010,.002,.012]),
};
const sea={
    station:scored('station-turn-trim',1.42,[.15,.006,.044,0,-.019],[.44,-.028,.067,.015,.063],[.67,.013,-.021,.009,-.032],[.85,.003,.012,0,.01]),
    submerge:scored('meet-the-waterline',1.44,[.23,-.038,.017,-.006,.038],[.46,-.012,-.015,-.013,.018],[.75,.012,.008,0,-.026]),
    level:scored('settle-at-depth',1.22,[.18,.036,-.009,0,-.027],[.42,-.018,-.014,.004,.032],[.75,.010,.012,0,.004]),
    ascend:scored('rise-from-depth',1.38,[.21,.041,-.013,.007,-.048],[.49,.020,.017,.016,-.016],[.73,-.012,.009,.008,.021]),
    surface:scored('surface-settle',1.58,[.15,-.019,.028,.004,.028],[.39,.030,.009,.014,-.02],[.62,-.017,-.016,.004,.007],[.84,.007,.005,0,0]),
    loose:scored('berth-release-trim',1.22,[.16,-.026,-.011,0,.019],[.33,.012,-.039,.004,.024],[.63,.017,.013,.010,-.017]),
    moor:scored('end-of-voyage-trim',1.43,[.19,.038,-.004,-.001,-.015],[.49,.012,.029,.005,-.031],[.76,-.012,-.011,.003,.008]),
};
// Distinct authored silhouettes used only while genuinely still afloat, in sustained
// level travel, or in a stationary airborne hover. Do not count these as manoeuvres.
const idleSea=[
 scored('afloat-bow-nod',2.3,[.19,.042,0,.009,0],[.43,-.026,.007,.011,0],[.73,.013,-.004,.002,0]),
 scored('afloat-beam-rock',2.7,[.21,.006,-.052,.005,0],[.48,-.007,.037,0,0],[.78,.002,-.012,-.003,0]),
 scored('afloat-stern-settle',2.62,[.16,-.031,-.011,-.007,0],[.41,-.043,.009,-.011,0],[.68,.019,.015,.004,0]),
 scored('afloat-corner-righting',2.53,[.20,.029,.039,.007,0],[.34,-.013,.034,.005,0],[.64,-.02,-.029,-.004,0],[.82,.009,-.009,.002,0]),
];
const glideSea=[
 scored('level-water-long-trim',2.57,[.20,-.032,.007,.006,0],[.48,.012,-.014,.012,0],[.76,.017,.008,.003,0]),
 scored('level-water-shoulder-roll',2.42,[.15,.008,.038,.004,0],[.38,-.019,.045,.011,0],[.67,.015,-.021,0,0],[.85,.006,.004,0,0]),
 scored('level-water-stern-ripple',2.47,[.13,-.022,-.008,.004,0],[.31,.031,-.011,-.003,0],[.55,-.018,.024,.008,0],[.79,.010,.006,.002,0]),
];
const hoverAir=[
 scored('hover-central-settle',2.05,[.20,.014,.022,-.006,0],[.43,-.027,.008,.008,0],[.71,.008,-.017,0,0]),
 scored('hover-side-sway',2.22,[.18,-.018,-.025,.003,0],[.48,.012,.034,-.007,0],[.75,.004,-.009,.004,0]),
 scored('hover-rise-and-check',1.92,[.15,.023,.007,.012,0],[.43,.006,-.021,.017,0],[.67,-.019,.013,-.003,0],[.83,.005,.001,.002,0]),
];
// These are separate airborne rest gestures, not claimed turbulence, altitude changes, or flap/hook events.
const cruiseAir=[
    scored('quiet-flight-nose-check',1.87,[.16,-.031,.004,.006,.037],[.39,-.019,-.008,.012,.022],
        [.67,.013,.004,-.004,-.031]),
    scored('quiet-flight-wing-relief',1.64,[.22,.003,.044,.004,-.006],[.53,-.007,.018,.001,.011],
        [.72,.004,-.028,-.004,.016],[.88,.002,.009,0,-.006]),
    scored('quiet-flight-tail-tremble',1.73,[.13,.020,-.007,0,-.045],[.25,-.023,.008,0,.033],
        [.45,.016,.014,.005,-.022],[.63,-.010,-.009,.002,.014],[.83,.004,.004,0,-.007]),
];
const phase=['climb','outbound','inbound','final','vertical_takeoff','hover','vertical_landing'];
const CRUISE_PHASES = new Set(['outbound', 'inbound']);
const sample=(score,t,output)=>{
    const ks=score.frames;let i=1;while(i<ks.length-1&&ks[i][0]<t)++i;
    const a=ks[i-1],b=ks[i],u=Math.max(0,Math.min(1,(t-a[0])/(b[0]-a[0]))),v=u*u*(3-2*u);
    output.pitch=a[1]+(b[1]-a[1])*v;output.roll=a[2]+(b[2]-a[2])*v;output.heave=a[3]+(b[3]-a[3])*v;
    output.trim=a[4]+(b[4]-a[4])*v;return output;
};
export function sampleFormationService(state,s,uid,t){
    if(!Number.isFinite(t)||(!s.flight&&!s.water))return null;
    const reset=state.uid!==uid||!Number.isFinite(state.t)||t<state.t||t-state.t>1.5;
    if(reset){state.uid=uid;state.t=NaN;state.clip=null;state.ambient={};state.category='';state.stableAt=t;}
    if(state.t!==t){
        let next=null,event=null;
        const was=!reset && Number.isFinite(state.t);
        if(was && !s.protectedPose && !s.reducedMotion){
            if(s.flight){
                if(s.phase!==state.phase&&phase.includes(s.phase)){next=air[s.phase];event='flight phase: '+s.phase;}
                else if(!s.rotor && s.gear>.98 && state.gear<=.98){next=air.stowed;event='real gear reaches retracted range';}
                else if(!s.rotor && s.gear<.8 && state.gear>=.8){next=air.extending;event='real gear released from stowed range';}
                else if(s.phase==='final' && s.hook>.88 && state.hook<=.88){next=air.hookSet;event='airborne trim after the existing hook has deployed';}
                else if(s.phase==='climb' && s.gear>=.98 && s.climbRate>0 && s.vertical<s.climbRate*.64
                    && state.vertical>=s.climbRate*.64){next=air.unloadClimb;event='the actual cleared climb unloads';}
                else if(s.vertical<-1&&state.vertical>=-1){next=air.down;event='measured descent begins';}
                else if(Math.abs(s.vertical)<.5 && state.vertical>=.5){next=air.top;event='actual climb levels';}
            }else{
                if(s.station && !state.station){next=sea.station;event='voyage passes actual designated station';}
                else if(s.depth>.15 && state.depth<=.15){next=sea.submerge;event='submersible crosses below surface';}
                else if(s.depth<=.15 && state.depth>.15){next=sea.surface;event='submersible crosses up to surface';}
                else if(s.depth>1 && s.divePitch<-.015 && state.divePitch>=-.015){next=sea.ascend;event='submersible starts coming up';}
                else if(s.depth>1 && Math.abs(s.divePitch)<.004 && state.divePitch>.012){next=sea.level;event='submersible levels at depth';}
                else if(s.voyage && !state.voyage){next=sea.loose;event='underway voyage begins';}
                else if(!s.voyage && state.voyage){next=sea.moor;event='voyage finishes';}
            }
        }
        let group='';
        if (!s.protectedPose && !s.reducedMotion) {
            if (s.flight) {
                if (s.rotor && s.phase === 'hover') group='hover';
                else if (!s.rotor && CRUISE_PHASES.has(s.phase) && s.gear >= .99 && Math.abs(s.bank) < .08
                    && Math.abs(s.speed - (state.speed ?? s.speed)) < .025
                    && Math.abs(s.vertical - (state.vertical ?? s.vertical)) < .15) group='quiet flight';
            } else if (!(s.depth > .1)) {
                if (!s.moving) group='afloat';
                else if (Math.abs(s.turnRate || 0) < .003 && Math.abs(s.speed - (state.speed ?? s.speed)) < .035) group='glide';
            }
        }
        if(group!==state.category){
            if(state.clip && state.event?.startsWith('ambient'))state.clip=null;
            state.category=group;state.stableAt=t;
        }
        if(!next&&group&&was&&t-state.stableAt>(group==='quiet flight'?1.8:2.6)
            && (!state.clip||t-state.since>state.clip.duration+(group==='quiet flight'?.75:1.3))){
            const options=group==='afloat'?idleSea:group==='glide'?glideSea:group==='quiet flight'?cruiseAir:hoverAir;
            const index=state.ambient[group]??0; state.ambient[group]=index+1;
            next=options[index%options.length];event='ambient: '+group;
        }
        if(next){state.clip=next;state.since=t;state.event=event;}
        state.t=t;state.phase=s.phase;state.gear=s.gear;state.hook=s.hook;state.vertical=s.vertical;state.station=s.station;
        state.depth=s.depth;state.divePitch=s.divePitch;state.voyage=s.voyage;state.speed=s.speed;
    }
    if(s.reducedMotion||s.protectedPose){state.clip=null;return null;}
    if(!state.clip || t-state.since>=state.clip.duration)return null;
    const out=state.out??={};
    out.id=state.clip.id;out.cue=state.event;out.ambient=state.event.startsWith('ambient');
    return sample(state.clip,(t-state.since)/state.clip.duration,out);
}
