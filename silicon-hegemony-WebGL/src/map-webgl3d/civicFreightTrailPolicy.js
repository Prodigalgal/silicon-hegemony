import { planeDistanceMetres } from '@silicon-hegemony/core/game/battlefield/navigation/planarCourse.js';

const GOODS=new Set(['food','grain','medicine','wood','logs','stone','metal','masonry','machine_parts','industrial_materials','chips']);
const LIFE_MS=1250, MIN_STEP_MS=125, MIN_SEGMENT_M=.55, MAX_SEGMENT_M=9;
export const CIVIC_TRAIL_MAX_SEGMENTS=64;
const POINT_LIMIT=9;
const inBounds=(p,b)=>p.x>=b.minPx&&p.x<=b.maxPx&&p.y>=b.minPy&&p.y<=b.maxPy;

function isCivicRoad(c,faction){
    const cargo=c?.shipment?.cargo;
    return c?.id!=null && c.mode==='road' && c.purpose==='transfer' && c.factionId===faction &&
        c.status==='enroute' && !c.payloadDelivered && !c.shipmentRecovery &&
        Number.isFinite(c.x) && Number.isFinite(c.y) &&
        cargo && Object.keys(cargo).length>0 &&
        Object.entries(cargo).every(([name,amount])=>GOODS.has(name)&&Number.isFinite(amount)&&amount>0);
}

export function makeCivicFreightTrailObserver() {
    let owner,world,previousMs,lastClock=null;
    const tracks=new Map();
    const pointVisible=(p,b,vis)=>inBounds(p,b)&&(!vis||vis.has(p.region));
    return ({convoys,stateKey,factionId,tickMs,paused=false,bounds,visibility,profile,regionOf,civicOwner})=>{
        const valid=Number.isFinite(tickMs);
        const slots=profile?.motion?Math.max(0,Math.min(8,profile.slots||0)):0;
        if(!valid||!bounds||!factionId||!slots){
            tracks.clear();previousMs=undefined;lastClock=null;
            return {roads:0,segments:[],clock:null,enabled:false};
        }
        if(owner!==factionId||world!==stateKey||tickMs<previousMs){tracks.clear();lastClock=null;}
        owner=factionId;world=stateKey;
        const now=paused?(lastClock??tickMs):tickMs;
        const advanced=!paused&&now!==lastClock;
        if(!paused)lastClock=now;
        previousMs=tickMs;

        const centerX=(bounds.minPx+bounds.maxPx)*.5, centerY=(bounds.minPy+bounds.maxPy)*.5;
        const visible=(convoys??[]).filter(c=>isCivicRoad(c,factionId)&&inBounds(c,bounds))
            .sort((a,b)=>Math.hypot(a.x-centerX,a.y-centerY)-Math.hypot(b.x-centerX,b.y-centerY)||(String(a.id)<String(b.id)?-1:String(a.id)===String(b.id)?0:1));
        const current=new Set();
        for(const c of visible){
            const region=regionOf(c.x,c.y);
            if(!region||(visibility&&!visibility.has(region))||!civicOwner(region)) continue;
            current.add(c.id);
            const entry={x:c.x,y:c.y,region,at:now};
            if(advanced){
                let track=tracks.get(c.id);
                if(!track){tracks.set(c.id,[entry]);track=[entry];}
                const last=track.at(-1);
                if(now-last.at>=MIN_STEP_MS){
                    const d=planeDistanceMetres([last.x,last.y],[entry.x,entry.y]);
                    if(d>MAX_SEGMENT_M || now-last.at>LIFE_MS) tracks.set(c.id,[entry]);
                    else if(d>=MIN_SEGMENT_M){
                        track.push(entry);
                        if(track.length>POINT_LIMIT)track.shift();
                    }
                }
            }
            if(current.size>=slots)break;
        }
        for(const id of tracks.keys())if(!current.has(id))tracks.delete(id);

        const segments=[];
        for(const points of tracks.values()){
            let prev=null;
            for(const point of points){
                const stillVisible=now-point.at<LIFE_MS && pointVisible(point,bounds,visibility) && civicOwner(point.region);
                if(!stillVisible){prev=null;continue;}
                if(prev){
                    const a=.70*(1-(now-prev.at)/LIFE_MS), b=.70*(1-(now-point.at)/LIFE_MS);
                    if(segments.length<CIVIC_TRAIL_MAX_SEGMENTS)segments.push({a:prev,b:point,opacity:[a,b]});
                }
                prev=point;
            }
        }
        return {roads:current.size,segments,clock:now,enabled:true};
    };
}

/** Actual render data only; paused rendering does not need a new GPU upload. */
export function needsCivicTrailUpload(previous, next, oldTerrain, newTerrain) {
    if (!previous || previous.length !== next.length || oldTerrain !== newTerrain) return true;
    return next.some((s,index)=>{
        const p=previous[index];
        return p.a.x!==s.a.x || p.a.y!==s.a.y || p.b.x!==s.b.x || p.b.y!==s.b.y
            || p.opacity[0]!==s.opacity[0] || p.opacity[1]!==s.opacity[1];
    });
}
