// Read-only postprocessing of the production Worker fixture. Counts real receipts,
// not manifest promises, and distinguishes zero stock from a missed ration.
import assert from 'node:assert/strict';
import {createHash} from 'node:crypto';
import {readFileSync,writeFileSync} from 'node:fs';
const args=process.argv.slice(2);
assert.equal(args.length,3,'Use: analyze-civic-milling.mjs <015 evidence> <023 evidence> <summary JSON>');
const round=x=>Math.round(x*1000)/1000;
const sum=(a,fn)=>round(a.reduce((n,x)=>n+(fn(x)||0),0));
function read(file,id) {
    const bytes=readFileSync(file),e=JSON.parse(bytes),p=e.probe,region='sector_'+id;
    const towns=Object.values(p.rows).filter(r=>r.region===region).sort((a,b)=>a.t-b.t);
    const shipments=Object.values(p.receipts).filter(r=>r.target===region);
    const localReceipts=shipments.filter(r=>r.delivered.food>0||r.delivered.grain>0);
    const summary=(rows,limit)=>{
        const s=shipments.filter(r=>r.at<=limit);
        return {throughMs:limit,ticks:rows.length,lastTownTickMs:rows.at(-1)?.t??null,zeroStock:rows.filter(r=>!(r.after.food>0)).length,
            unmetTicks:rows.filter(r=>(r.demand.food??0)-(r.used.food??0)>.011).length,
            requested:sum(rows,r=>r.demand.food),used:sum(rows,r=>r.used.food),produced:sum(rows,r=>r.produced.food),
            milledGrain:sum(rows,r=>r.lines.find(l=>l.id==='food_processing')?.in.grain),
            harvestedGrain:sum(rows,r=>r.harvest.grain),receivedFood:sum(s,r=>r.delivered.food),
            receivedGrain:sum(s,r=>r.delivered.grain),endFood:rows.at(-1)?.after.food,endGrain:rows.at(-1)?.after.grain};
    };
    const us=Object.values(p.units);
    const maxTime=p.lastFrame;
    const jobs=Object.values(p.sites).filter(s=>s.region===region&&s.kind==='granary');
    assert.ok(towns.length>0);
    return {seed:e.meta.seed,region,localFactions:Object.keys(e.meta.factions).length,inputs:e.meta.controls,
        evidenceSha256:createHash('sha256').update(bytes).digest('hex'),duration:e.finished??null,
        worker:e.workers,clock:e.lastClock?.source,pageErrors:e.appErrors,workerErrors:p.errors,fatal:p.workerFatal,
        blockedExternal:e.blockedExternal,modelRequests:e.blockedModelCalls,
        terminalTown:p.stocks['settlement:'+region]?{faction:p.stocks['settlement:'+region].factionId,
            food:p.stocks['settlement:'+region].stock.food,grain:p.stocks['settlement:'+region].stock.grain}:null,
        first180:summary(towns.filter(r=>r.t<=1_800_000),1_800_000),
        all:summary(towns,towns.at(-1).t),everLong:us.filter(u=>u.maxStationaryWithGoalSec>=120).map(u=>({uid:u.uid,maxSec:round(u.maxStationaryWithGoalSec),record:u.records?.find(r=>r.unchanged>=119)||null})),
        terminalLong:us.filter(u=>u.stationaryGoalSec>=120&&maxTime-u.last?.sec<=3).map(u=>u.uid),
        units:us.length,decisions:Object.keys(p.decisions).length,goals:Object.values(p.goals).filter(g=>g.territoryId===region&&g.siteKind==='granary'),
        granaries:jobs,timeline:Object.fromEntries(Object.entries(p.granaryTimeline??{}).filter(([,v])=>v.some(x=>x.region===region))),
        loadedRecovery:Object.values(p.civilianRecovery??{}).filter(r=>r.reason==='loaded_work_approach_stalled'),
        deliveries:localReceipts.map(r=>({at:r.at,origin:r.origin,food:r.delivered.food??0,grain:r.delivered.grain??0})),
        unreceived:shipments.filter(r=>!r.delivered.food&&!r.delivered.grain&&(r.returned.food||r.lost.food||r.returned.grain||r.lost.grain))
            .map(r=>({at:r.at,origin:r.origin,reason:r.reason,returned:r.returned,lost:r.lost})),
        foodRows:towns.map(r=>({t:r.t,owner:r.factionId,food:r.after.food,grain:r.after.grain,fullMillCycles:r.fullMillCycles,
            produced:r.produced.food,used:r.used.food,demand:r.demand.food,rawInputs:r.lines.find(l=>l.id==='food_processing')?.in.grain}))};
}
const data=['015','023'].map((r,i)=>read(args[i],r));
writeFileSync(args[2],JSON.stringify(data,null,2)+'\n');
