import assert from 'node:assert/strict';
import { createHash } from 'node:crypto';
import { readFileSync,writeFileSync } from 'node:fs';
const [destination,...sources]=process.argv.slice(2);
const horizon=Number(process.env.CIVIC_COMPARE_SIM_MS??720000);
assert.ok(destination&&sources.length&&Number.isFinite(horizon)&&horizon>=60000);
const total=(xs,fn)=>Math.round(xs.reduce((sum,x)=>sum+(fn(x)||0),0)*100)/100;
const regions=['sector_015','sector_023'];
const isUnmet=r=>(r.demand.food??0)>(r.used.food??0)+.011;
const runOf=(xs,predicate)=>{
    let maximum=0,run=0,last=-Infinity;
    for(const x of xs){run=predicate(x)?(x.t-last===10000?run+1:1):0; maximum=Math.max(run,maximum);last=x.t;}
    return maximum;
};
const results=sources.map(source=>{
    const bytes=readFileSync(source),e=JSON.parse(bytes),p=e.probe;
    assert.equal(e.lastClock?.source,'worker');
    assert.ok(e.finished.deltaMs>=horizon);
    const periods=Object.values(p.rows).filter(row=>row.t<=horizon).sort((a,b)=>a.t-b.t);
    const receipts=Object.values(p.receipts).filter(row=>row.at<=horizon);
    const families=Object.groupBy(periods,row=>row.region);
    const closures=Object.fromEntries(regions.map(region=>{
        const rows=families[region]??[];
        const received=receipts.filter(r=>r.target===region);
        const failedAdmissions=received.filter(r=>r.reason==='pickup_handler_stalled'&&r.mode==='road');
        const gates=Object.values(p.granaryTimeline??{}).flat().filter(s=>s.region===region&&s.ms<=horizon);
        const realParts=rows.map(r=>r.lines?.find(l=>l.id==='food_processing'));
        return [region,{
            coverage:{observedCycles:rows.length,firstMs:rows[0]?.t??null,lastMs:rows.at(-1)?.t??null,
                expectedCycles:Math.floor(horizon/10000),ownershipLog:p.civicOwnershipTimeline?.[region]?.filter(x=>x.at<=horizon)??null},
            lastObserved:{food:rows.at(-1)?.after.food??null,grain:rows.at(-1)?.after.grain??null},
            zeroFoodCycles:rows.length?rows.filter(r=>!(r.after.food>0)).length:null,
            unmetRationCycles:rows.length?rows.filter(isUnmet).length:null,
            longestUnmetStreakCycles:rows.length?runOf(rows,isUnmet):null,
            firstFoodArrivalMs:received.filter(r=>r.delivered?.food>0).sort((a,b)=>a.at-b.at)[0]?.at??null,
            releasedUnserviceableSource:received.filter(r=>r.mode==='road'&&r.reason==='waiting_civic_loading_berth')
                .map(r=>({origin:r.origin,at:r.at,returned:r.returned})),
            demand:total(rows,r=>r.demand.food),actuallyUsed:total(rows,r=>r.used.food),producedFood:total(rows,r=>r.produced.food),
            physicallyHarvested:total(rows,r=>r.harvest.grain),locallyMilledGrain:total(realParts,r=>r?.in?.grain),
            partsUsedInMilling:total(realParts,r=>r?.in?.machine_parts),
            actualReceipts:{food:total(received,r=>r.delivered?.food),grain:total(received,r=>r.delivered?.grain),
                machineParts:total(received,r=>r.delivered?.machine_parts)},
            failedBeforeLoading:failedAdmissions.map(r=>({origin:r.origin,at:r.at,returned:r.returned})),
            unreceivedFood:total(received,r=>r.lost?.food),granary:gates,
        }];
    }));
    return {file:source.split(/[\\/]/).slice(-2).join('/'),sha256:createHash('sha256').update(bytes).digest('hex'),seed:e.meta.seed,
       horizonMs:horizon,duration:e.finished,worker:e.workers.at(-1),factions:Object.keys(e.meta.factions),
       errors:{page:e.appErrors,worker:p.errors,fatal:p.workerFatal,externalModels:e.blockedModelCalls},closures,
       foodTotal:{produced:total(periods,r=>r.produced.food),arrived:total(receipts,r=>r.delivered?.food),used:total(periods,r=>r.used.food)},
       partsTotal:{produced:total(periods,r=>r.produced.machine_parts),delivered:total(receipts,r=>r.delivered?.machine_parts),
           usedByMill:total(periods,r=>r.lines?.find(l=>l.id==='food_processing')?.in.machine_parts)},
       counts:{actualReceipts:receipts.length,atRiskWithTravelGoal:Object.values(p.units).filter(u=>u.maxStationaryWithGoalSec>=120).length}};
});
writeFileSync(destination,JSON.stringify(results,null,2)+'\n');
console.log(JSON.stringify(results.map(e=>({file:e.file,duration:e.duration,closures:e.closures,parts:e.partsTotal,counts:e.counts})),null,2));