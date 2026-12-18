import { getCivicRoadShuttles } from '@silicon-hegemony/core/game/battlefield/logistics/civicShuttleState.js';

// Only public vehicle pose and boarding geometry reach the render replica.
// Save data, passenger identities, route decisions and economy remain authoritative.
export function makeCivicShuttleFrame(sim) {
    return getCivicRoadShuttles(sim).map(c=>{
        const source=c.passengerTransfer?.ramp;
        const ramp=source?{deck:source.deck,shore:source.shore,deckHeight:source.deckHeight,
            width:source.width,deployment:source.deployment}:null;
        return {id:c.id,x:c.x,y:c.y,yaw:c.yaw,eraIndex:c.eraIndex,mode:c.mode,
            factionId:c.factionId,shuttlePhase:c.shuttlePhase,carriedUnitCount:c.carriedUnitCount,
            passengerTransfer:ramp?{ramp}:null};
    });
}

export function applyCivicShuttleFrame(sim, rows, receivedAt, paused) {
    const prior=sim.civicShuttleFrame;
    sim.civicShuttleFrame={rows:Array.isArray(rows)?rows:[],receivedAt,paused,
        previous:new Map((prior?.rows??[]).map(row=>[row.id,row]))};
}
export function getDisplayedCivicShuttles(sim, now = performance.now()) {
    if(!sim?.isLocalWorkerReplica)return getCivicRoadShuttles(sim);
    const frame=sim.civicShuttleFrame;
    if(!frame)return [];
    const progress=frame.paused?1:Math.max(0,Math.min(1,(now-frame.receivedAt)/95));
    if(progress===1)return frame.rows;
    return frame.rows.map(row=>{
        const was=frame.previous.get(row.id);
        if(!was)return row;
        const delta=(angle)=>Math.atan2(Math.sin(angle),Math.cos(angle));
        return {...row,x:was.x+(row.x-was.x)*progress,y:was.y+(row.y-was.y)*progress,
            yaw:was.yaw+delta(row.yaw-was.yaw)*progress};
    });
}