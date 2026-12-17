// Summarize the read-only Worker soak evidence. No live game access.
import assert from 'node:assert/strict';
import { readFileSync,writeFileSync } from 'node:fs';

const [source,destination]=process.argv.slice(2);
assert.ok(source,'Pass the acceptance or progress JSON');
const e=JSON.parse(readFileSync(source,'utf8'));
const p=e.probe;
const traits=e.meta;
const ids=Object.keys(traits.factions);
const resources=traits.resources;
const round=n=>Math.round(n*100)/100;
const add=(o,k,n)=>{o[k]=(o[k]??0)+(Number(n)||0);};
const zero=()=>({produced:0,harvested:0,consumed:0,demand:0,delivered:0,returned:0,lostInTransit:0,
    initialTickStock:0,finalStock:0,overflow:0,decay:0,shortageTownTicks:0,gridImported:0,gridExported:0,gridLoss:0});
const book=Object.fromEntries(ids.map(fid=>[fid,Object.fromEntries(resources.map(r=>[r,zero()]))]));
const byTown={};
const lineStats={};
const rowMissReasons={};
for(const row of Object.values(p.rows).sort((a,b)=>a.t-b.t)){
    const rbook=book[row.factionId];
    if(!rbook)continue;
    const first=!byTown[row.id];
    const entry=byTown[row.id]??={factionId:row.factionId,territory:row.region,start:row.before,end:row.after,
        shortages:{},received:{},t:row.t,ticks:0};
    entry.end=row.after; entry.t=row.t; entry.ticks++;
    for(const key of resources){
        const r=rbook[key];
        if(first) add(r,'initialTickStock',row.before[key]);
        add(r,'produced',row.produced[key]);add(r,'harvested',row.harvest[key]);
        add(r,'consumed',row.used[key]);add(r,'demand',row.demand[key]);
        add(r,'decay',row.decay[key]);add(r,'overflow',row.overflow[key]);
    }
    for(const s of row.shortages){
        if(!(s.r in rbook)||s.severity<=0)continue;
        add(rbook[s.r],'shortageTownTicks',1);add(entry.shortages,s.r,1);
        if(s.reason){const m=rowMissReasons[s.r]??={};add(m,s.reason,1);}
    }
    if(row.grid){
        add(rbook.power,'gridImported',row.grid.imported);
        add(rbook.power,'gridExported',row.grid.exported);
        add(rbook.power,'gridLoss',row.grid.loss);
    }
    for(const l of row.lines){
        if(!l.id)continue;
        if((l.capacity??0)<=0&&!Object.values(l.out).some(n=>n>0))continue;
        const detail=lineStats[l.id]??={samples:0,utilized:0,capacity:0,outputs:{},inputs:{},
            limitedBy:{research:0,storage:0,objective:0,reservedInputs:{},missingInputs:{}}};
        detail.samples++;
        detail.utilized+=l.scheduled??0;
        detail.capacity+=l.capacity??0;
        for(const [r,n] of Object.entries(l.out))add(detail.outputs,r,n);
        for(const [r,n] of Object.entries(l.in))add(detail.inputs,r,n);
        const limit=l.limited;
        if(limit){
            for(const k of ['research','storage','objective'])if(limit[k])detail.limitedBy[k]++;
            for(const k of ['reservedInputs','missingInputs'])for(const r of limit[k]??[])add(detail.limitedBy[k],r,1);
        }
    }
}
const endStocks=Object.values(p.stocks);
for(const row of endStocks)for(const r of resources)add(book[row.factionId][r],'finalStock',row.stock[r]);
for(const receipt of Object.values(p.receipts)){
    const rbook=book[receipt.factionId];
    const town=Object.values(byTown).find(t=>t.factionId===receipt.factionId&&t.territory===receipt.target);
    for(const r of resources){
        add(rbook[r],'delivered',receipt.delivered[r]);add(rbook[r],'returned',receipt.returned[r]);
        add(rbook[r],'lostInTransit',receipt.lost[r]);
        if(town && receipt.delivered[r]>0)add(town.received,r,receipt.delivered[r]);
    }
}
const totals=Object.fromEntries(resources.map(r=>{
    const v=zero();
    for(const fid of ids)for(const k of Object.keys(v))add(v,k,book[fid][r][k]);
    return [r,v];
}));
const counts={};
const classes={};
const unitIndividual=[];
for(const u of Object.values(p.units)){
    const c=classes[u.last.kind]??={uidCount:0,worked:0,moved:0,rested:0,idleOrWaitingOnly:0,
        samples:0,workingSamples:0,movingSamples:0,idleSamples:0,restSamples:0,waitingSamples:0,
        stagnant60:0,stagnant120WithTravelTarget:0,phases:{},reasons:{}};
    const group=counts[u.factionId]??={};add(group,u.last.kind,1);
    c.uidCount++;c.samples+=u.samples;
    c.workingSamples+=u.working;c.movingSamples+=u.moving;c.idleSamples+=u.idle;
    c.restSamples+=u.rest;c.waitingSamples+=u.waiting;
    c.worked+=Number(u.working>0);c.moved+=Number(u.moving>0);c.rested+=Number(u.rest>0);
    c.idleOrWaitingOnly+=Number(!u.moving&&!u.working&&!u.rest);
    c.stagnant60+=Number(u.maxUnchangedJobSec>=60);
    c.stagnant120WithTravelTarget+=Number(u.maxStationaryWithGoalSec>=120);
    for(const [k,n] of Object.entries(u.phaseCounts))add(c.phases,k,n);
    for(const [k,n] of Object.entries(u.reasonCounts))add(c.reasons,k,n);
    unitIndividual.push({uid:u.uid,factionId:u.factionId,lastRole:u.last.kind,samples:u.samples,
        firstSec:round(u.firstSec),lastSec:round(u.last.sec),seenRoles:Object.keys(u.classSamples),
        movedSamples:u.moving,jobsObserved:u.working,restSamples:u.rest,waitingSamples:u.waiting,idleSamples:u.idle,
        longestUnchangedJobSec:round(u.maxUnchangedJobSec),longestStationaryWithGoalSec:round(u.maxStationaryWithGoalSec),
        lastPhase:u.last.phase,lastTarget:u.last.target,reason:u.last.reason,
        states:u.phaseCounts,reasons:u.reasonCounts,examples:u.records});
}
const factions=Object.fromEntries(ids.map(id=>{
    const d=Object.values(p.decisions).filter(x=>x.factionId===id);
    const ownedSites=Object.values(p.sites).filter(x=>x.factionId===id);
    const goals=Object.values(p.goals).filter(x=>x.factionId===id);
    return [id,{name:traits.factions[id].name,decisions:d.length,
        decisionSystems:[...new Set(d.map(x=>x.system))],startedResearch:[...new Set(d.map(x=>x.research).filter(x=>typeof x==='string'))],
        acceptedTrackedCivic:d.reduce((n,x)=>n+x.acceptedCivic,0),totalAccepted:d.reduce((n,x)=>n+x.acceptedCount,0),
        civicRequests:d.reduce((n,x)=>n+x.civilianRequests,0),totalRejected:d.reduce((n,x)=>n+x.rejectedCount,0),
        research:p.tech[id],roadShipments:Object.values(p.receipts).filter(v=>v.factionId===id&&v.mode==='road').length,
        receipts:Object.values(p.receipts).filter(v=>v.factionId===id),sites:ownedSites,goals}];
}));
for(const vector of [totals,...Object.values(book)]) for(const v of Object.values(vector))for(const k of Object.keys(v))v[k]=round(v[k]);
const summary={run:e.finished??e.milestones.at(-1),setup:traits,
    errors:{app:e.appErrors,workerProbe:p.errors,workerFailure:e.workerFailure??p.workerFatal??null,
        blockedModelCalls:e.blockedModelCalls,blockedExternal:e.blockedExternal},
    economyTicks:Object.keys(p.economicTicks).length,settlementRows:Object.keys(p.rows).length,
    factions,resources:totals,resourcesByFaction:book,settlements:byTown,lineStats,rowMissReasons,
    units:{unique:unitIndividual.length,classes,counts,individual:unitIndividual,nonCivicPeakByFaction:p.excluded,
        activeShelterVisits:Object.keys(p.shelterVisits).length,repairFactions:Object.keys(p.repairs),medicalFactions:Object.keys(p.medicalEvents),
        sampledConvoys:Object.values(p.convoys),shipmentReceipts:Object.values(p.receipts),
        civilianRecovery:Object.values(p.civilianRecovery??{})}};
if(destination)writeFileSync(destination,JSON.stringify(summary,null,2));
console.log(JSON.stringify({run:summary.run,ticks:summary.economyTicks,rows:summary.settlementRows,
    decisions:Object.fromEntries(ids.map(fid=>[fid,{decisions:factions[fid].decisions,civic:factions[fid].acceptedTrackedCivic,
        research:factions[fid].research,road:factions[fid].roadShipments}])),
    resourceTable:Object.fromEntries(resources.map(r=>[r,[totals[r].produced,totals[r].harvested,totals[r].consumed,
        totals[r].delivered,totals[r].finalStock,totals[r].shortageTownTicks,totals[r].gridImported,totals[r].overflow]])),
    units:unitIndividual.length,classes,refuges:summary.units.activeShelterVisits,medical:summary.units.medicalFactions,repair:summary.units.repairFactions,
    errors:summary.errors},null,2));
