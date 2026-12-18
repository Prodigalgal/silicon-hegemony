import assert from 'node:assert/strict';
import { createHash } from 'node:crypto';
import { readFileSync, writeFileSync } from 'node:fs';
const [out,...paths]=process.argv.slice(2);
assert.ok(out&&paths.length,'Pass an output JSON and one or more completed Worker evidence files');
const round=x=>Math.round(x*100)/100;
const sum=(items,field)=>round(items.reduce((n,x)=>n+(field(x)||0),0));
const prefix=Number(process.env.CIVIC_COMPARE_SIM_MS??1800000);
assert.ok(Number.isFinite(prefix)&&prefix>=60000);
const report=paths.map(path=>{
    const source=readFileSync(path);
    const e=JSON.parse(source);
    assert.equal(e.lastClock.source,'worker');
    assert.ok(e.finished.deltaMs>=prefix);
    const p=e.probe;
    const towns=Object.values(p.rows).filter(r=>r.t<=prefix).sort((a,b)=>a.t-b.t);
    const deliveries=Object.values(p.receipts).filter(r=>r.at<=prefix);
    const groups=Object.groupBy(towns,t=>t.region);
    const clips=Object.fromEntries(['sector_015','sector_023'].map(region=>{
        const rows=groups[region]??[];
        const d=deliveries.filter(r=>r.target===region);
        return [region,{observedTicks:rows.length,observedFrom:rows[0]?.t??null,observedUntil:rows.at(-1)?.t??null,
            zeroTicks:rows.length?rows.filter(r=>!(r.after.food>0)).length:null,
            unmetTicks:rows.length?rows.filter(r=>(r.demand.food??0)>(r.used.food??0)+.011).length:null,
            endFood:rows.at(-1)?.after.food??null,endGrain:rows.at(-1)?.after.grain??null,
            receiptFood:sum(d,r=>r.delivered?.food),receiptGrain:sum(d,r=>r.delivered?.grain),
            ownerAtEnd:p.stocks['settlement:'+region]?.factionId??null}];
    }));
    const units=Object.values(p.units);
    const long=units.filter(u=>u.maxStationaryWithGoalSec>=120);
    const suspicious=long.map(u=>({uid:u.uid,maximumSeconds:round(u.maxStationaryWithGoalSec),
        reason:u.records?.find(r=>r.unchanged>=119)?.reason??null,
        terminal:u.stationaryGoalSec>=120&&p.lastFrame-u.last?.sec<=3}));
    return {seed:e.meta.seed,era:e.meta.era,duration:e.finished,worker:e.workers.at(-1),factions:Object.keys(e.meta.factions),
        sha256:createHash('sha256').update(source).digest('hex'),economicReceiptsAtMatchedHorizon:deliveries.length,
        source:e.lastClock.source,matchedHorizonMs:prefix,errors:{page:e.appErrors,worker:p.errors,fatal:p.workerFatal,modelRequests:e.blockedModelCalls},
        simDecisions:Object.keys(p.decisions).length,byTown:clips,
        resources:{
            food:{produced:sum(towns,r=>r.produced.food),used:sum(towns,r=>r.used.food),arrived:sum(deliveries,r=>r.delivered?.food)},
            grain:{harvested:sum(towns,r=>r.harvest.grain),used:sum(towns,r=>r.used.grain),arrived:sum(deliveries,r=>r.delivered?.grain)},
            machineParts:{produced:sum(towns,r=>r.produced.machine_parts),used:sum(towns,r=>r.used.machine_parts),endStock:sum(Object.values(p.stocks),r=>r.stock.machine_parts)},
        },
        units:{total:units.length,atRisk:suspicious},
    };
});
writeFileSync(out,JSON.stringify(report,null,2)+'\n');
console.log(JSON.stringify(report,null,2));