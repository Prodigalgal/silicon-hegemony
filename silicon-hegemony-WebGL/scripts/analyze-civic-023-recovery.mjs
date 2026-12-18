import assert from 'node:assert/strict';
import { createHash } from 'node:crypto';
import { readFileSync, writeFileSync } from 'node:fs';

const [output,...args]=process.argv.slice(2);
assert.ok(output&&args.length&&args.length%3===0,'Expected output followed by label, region, file triples');
const round=n=>Math.round(n*100)/100;
const sum=(rows,fn)=>round(rows.reduce((n,r)=>n+(fn(r)??0),0));
const unmet=r=>r.demand.food>r.used.food+.011;
const maxMs=Number(process.env.CIVIC_AUDIT_WINDOW_MS??1800000);
const runs=[];
for(let i=0;i<args.length;i+=3){
    const [label,region,path]=args.slice(i,i+3);
    const bytes=readFileSync(path);
    const e=JSON.parse(bytes),p=e.probe;
    assert.equal(e.lastClock.source,'worker');
    assert.ok(e.finished.deltaMs>=60000);
    const rows=Object.values(p.rows).filter(r=>r.region===region&&r.t<=maxMs).sort((a,b)=>a.t-b.t);
    const road=Object.values(p.receipts).filter(r=>r.target===region&&r.at<=maxMs);
    const track=p.farmTrace?.[region];
    const loaded=new Map();
    for(const w of track?.rowWindows??[]){
        if(w.at*1000>maxMs)continue;
        for(const [key,x]of Object.entries(w.loads))if(x.grain>0){
            const prev=loaded.get(key)??{firstSec:round(w.at),lastSec:0,grain:x.grain,
                source:x.sourceRegion,pathChanges:[]};
            prev.lastSec=round(w.at);
            if(!prev.pathChanges.length||prev.pathChanges.at(-1).desiredRegion!==x.intakeRegion
                ||prev.pathChanges.at(-1).activeTargetRegion!==x.target)
                prev.pathChanges.push({timeSec:round(w.at),desiredRegion:x.intakeRegion,activeTargetRegion:x.target});
            loaded.set(key,prev);
        }
    }
    const ledger=track?.landLedger?.filter(s=>s.at<=maxMs)??null;
    const siteTimeline=Object.fromEntries(Object.entries(track?.sites??{}).map(([site,events])=>[site,events.filter(x=>x.at<=maxMs)]));
    const record={label,region,seed:e.meta.seed,controlledClosure:e.meta.intakeOutageFixture??false,
        clock:e.finished,sourceSHA256:createHash('sha256').update(bytes).digest('hex'),
        errors:{page:e.appErrors,worker:e.workerErrors,probe:p.errors,fatal:p.workerFatal,external:e.blockedModelCalls},
        observed:rows.length,firstMs:rows[0]?.t??null,lastMs:rows.at(-1)?.t??null,missed:rows.filter(unmet).length,
        commonAvailableMs:null,territoryEvents:p.civicOwnershipTimeline?.[region]??null,authorityLedger:ledger,siteTimeline,
        firstCropLoad:Math.min(...[...loaded.values()].map(l=>l.firstSec)),
        carriedBoxes:[...loaded.values()],townFoodUsed:sum(rows,r=>r.used.food),townFoodProduced:sum(rows,r=>r.produced.food),
        townLocalHarvestReceived:sum(rows,r=>r.harvest.grain),
        actualFoodRoad:sum(road,r=>r.delivered?.food),actualGrainRoad:sum(road,r=>r.delivered?.grain),
        returnsNoReceiver:road.filter(r=>r.reason==='destination_unavailable').map(r=>({ms:r.at,food:r.returned?.food,grain:r.returned?.grain})),
        finalVisibleFood:rows.at(-1)?.after.food??null,finalVisibleGrain:rows.at(-1)?.after.grain??null,
        farmGroupAtWindows:track?.rowWindows?.filter((x,i)=>x.at*1000<=maxMs&&i%13===0).map(w=>({timeSec:round(w.at),homes:w.home,nearCity:w.present,cropRows:w.rows}))??null};
    if(!loaded.size)record.firstCropLoad=null;
    runs.push({record,economicSamples:rows.map(r=>({ms:r.t,owner:r.factionId,unmet:unmet(r),actualGrainHarvest:r.harvest.grain,
        grainInStore:r.after.grain,actualFoodMade:r.produced.food,actualFoodConsumed:r.used.food,foodAfter:r.after.food}))});
}
// Aligned, mutually visible 10-second periods only; missing observations are
// never converted into a healthy or hungry settlement.
for(const a of runs){
    a.record.comparisons=runs.filter(b=>a!==b&&b.record.region===a.record.region&&b.record.seed===a.record.seed
        &&b.record.controlledClosure===a.record.controlledClosure).map(b=>{
        const m=new Map(b.economicSamples.map(s=>[s.ms,s]));
        const shared=a.economicSamples.filter(s=>m.get(s.ms)?.owner===s.owner);
        return {against:b.record.label,commonCycles:shared.length,
            thisUnmet:shared.filter(s=>s.unmet).length,otherUnmet:shared.filter(s=>m.get(s.ms).unmet).length};
    });
}
writeFileSync(output,JSON.stringify(runs,null,2)+'\n');
console.log(JSON.stringify(runs.map(({record:r})=>({label:r.label,region:r.region,seed:r.seed,clock:r.clock,observed:r.observed,
    missed:r.missed,comparisons:r.comparisons,ownership:r.territoryEvents,firstCropLoad:r.firstCropLoad,grainReceivedFromHarvest:r.townLocalHarvestReceived,
    produced:r.townFoodProduced,road:[r.actualFoodRoad,r.actualGrainRoad],last:[r.finalVisibleFood,r.finalVisibleGrain],faults:r.errors,
    intake:Object.values(r.siteTimeline).flat().filter(x=>['city','granary'].includes(x.kind))})),null,2));