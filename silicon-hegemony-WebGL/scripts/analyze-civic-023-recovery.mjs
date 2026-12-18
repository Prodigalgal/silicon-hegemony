import assert from 'node:assert/strict';
import { createHash } from 'node:crypto';
import { readFileSync, writeFileSync } from 'node:fs';

// Only the paired runner records both the exact fixture hashes and a paused
// Worker readback. The map label alone does not fix the strategic RNG or save.
function openingEvidence(e) {
    const f=e.meta.fixture, read=e.fixtureReadback, o=f?.opening, w=read?.worker;
    const hash=s=>typeof s==='string'&&/^[a-f0-9]{64}$/.test(s);
    if(!f)return {reason:'no-paired-fixture'};
    if(f.format!=='silicon-hegemony-civic-soak/1'||!hash(f.fileSha256)||!hash(f.slotSha256)
        ||!e.meta.seed||f.config?.map?.seed!==e.meta.seed||!e.meta.era||f.config.map.startingEra!==e.meta.era)
        return {reason:'invalid-fixture-identity'};
    if(read?.verified!==true||read.slotSha256!==f.slotSha256||w?.paused!==true
        ||!o||![o.turnSeed,o.battlefieldSeed,o.rngCursor].every(x=>Number.isSafeInteger(x)&&x>0)
        ||o.turnSeed!==read.turnSeed||o.battlefieldSeed!==w.battlefieldSeed||o.rngCursor!==w.rngCursor
        ||[o.stepCount,o.simTimeSec,o.gameTimeMs,w.stepCount,w.simTimeSec,e.started?.ms,e.started?.steps].some(v=>v!==0))
        return {reason:'opening-not-confirmed'};
    if(e.failure||e.workerFailure||e.probe.workerFatal!==null
        ||![e.appErrors,e.workerErrors,e.probe.errors,e.blockedModelCalls].every(v=>Array.isArray(v)&&!v.length))
        return {reason:'run-not-clean'};
    return {fileSha256:f.fileSha256,slotSha256:f.slotSha256,turnSeed:o.turnSeed,battlefieldSeed:o.battlefieldSeed,rngCursor:o.rngCursor};
}

// A settlement ledger can outlive a change in jurisdiction. Keep only unique
// observations whose own faction agrees with the territory at that timestamp.
function ownedCycles(samples,timeline,endMs) {
    const matched=new Map(), seen=new Set();
    if(!Array.isArray(timeline)||!timeline.length||timeline.some((r,i)=>!Number.isFinite(r?.at)
        ||r.at<0||(i>0&&r.at<timeline[i-1].at)))return matched;
    let event=0, owner=null;
    for(const s of samples) {
        if(!Number.isSafeInteger(s.ms)||s.ms<=0||s.ms>endMs)continue;
        while(event<timeline.length&&timeline[event].at<=s.ms)owner=timeline[event++].owner;
        if(seen.has(s.ms)){matched.delete(s.ms); continue;}
        seen.add(s.ms);
        if(typeof owner==='string'&&owner.length&&s.owner===owner&&typeof s.unmet==='boolean')matched.set(s.ms,s);
    }
    return matched;
}

function pairingBlock(a,b) {
    if(a.openingEvidence.reason||b.openingEvidence.reason)return a.openingEvidence.reason??b.openingEvidence.reason;
    if(a.sourceSHA256===b.sourceSHA256)return 'duplicate-evidence';
    if(['fileSha256','slotSha256','turnSeed','battlefieldSeed','rngCursor'].some(k=>a.openingEvidence[k]!==b.openingEvidence[k]))
        return 'different-opening';
    return null;
}
const [output,...args]=process.argv.slice(2);
assert.ok(output&&args.length&&args.length%3===0,'Expected output followed by label, region, file triples');
const round=n=>Math.round(n*100)/100;
const sum=(rows,fn)=>round(rows.reduce((n,r)=>n+(fn(r)??0),0));
const quantity=v=>Number.isFinite(v)&&v>=0;
const completeSum=(rows,fn)=>rows.length>0&&rows.every(r=>quantity(fn(r)))?sum(rows,fn):null;
const unmet=r=>[r.demand?.food,r.used?.food].every(quantity)?r.demand.food>r.used.food+.011:null;
const maxMs=Number(process.env.CIVIC_AUDIT_WINDOW_MS??1800000);
const runs=[];
for(let i=0;i<args.length;i+=3){
    const [label,region,path]=args.slice(i,i+3);
    const bytes=readFileSync(path);
    const e=JSON.parse(bytes),p=e.probe;
    assert.equal(e.lastClock.source,'worker');
    assert.ok(e.finished.deltaMs>=60000);
    const rows=Object.values(p.rows).filter(r=>r.region===region&&r.t<=maxMs).sort((a,b)=>a.t-b.t);
    const observedFoodCycles=rows.filter(r=>unmet(r)!==null).length;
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
        clock:e.finished,openingEvidence:openingEvidence(e),sourceSHA256:createHash('sha256').update(bytes).digest('hex'),
        errors:{page:e.appErrors,worker:e.workerErrors,probe:p.errors,fatal:p.workerFatal,external:e.blockedModelCalls},
        observed:rows.length,observedFoodCycles,firstMs:rows[0]?.t??null,lastMs:rows.at(-1)?.t??null,missed:observedFoodCycles?rows.filter(unmet).length:null,
        commonAvailableMs:null,territoryEvents:p.civicOwnershipTimeline?.[region]??null,authorityLedger:ledger,siteTimeline,
        firstCropLoad:Math.min(...[...loaded.values()].map(l=>l.firstSec)),
        carriedBoxes:[...loaded.values()],townFoodUsed:completeSum(rows,r=>r.used?.food),townFoodProduced:completeSum(rows,r=>r.produced?.food),
        townLocalHarvestReceived:completeSum(rows,r=>r.harvest?.grain),
        actualFoodRoad:sum(road,r=>r.delivered?.food),actualGrainRoad:sum(road,r=>r.delivered?.grain),
        returnsNoReceiver:road.filter(r=>r.reason==='destination_unavailable').map(r=>({ms:r.at,food:r.returned?.food,grain:r.returned?.grain})),
        finalVisibleFood:rows.at(-1)?.after?.food??null,finalVisibleGrain:rows.at(-1)?.after?.grain??null,
        farmGroupAtWindows:track?.rowWindows?.filter((x,i)=>x.at*1000<=maxMs&&i%13===0).map(w=>({timeSec:round(w.at),homes:w.home,nearCity:w.present,cropRows:w.rows}))??null};
    if(!loaded.size)record.firstCropLoad=null;
    runs.push({record,economicSamples:rows.map(r=>({ms:r.t,owner:r.factionId,unmet:unmet(r),actualGrainHarvest:r.harvest?.grain??null,
        grainInStore:r.after?.grain??null,actualFoodMade:r.produced?.food??null,actualFoodConsumed:r.used?.food??null,foodAfter:r.after?.food??null}))});
}
// The old reports still describe their own runs. Never present two such
// reports as a paired result without the producer's exact-opening evidence.
const eligible=new Map(runs.map(run=>[run,ownedCycles(run.economicSamples,run.record.territoryEvents,run.record.clock.deltaMs)]));
for(const a of runs) {
    a.record.comparisons=[];
    a.record.unpairedComparisons=[];
    for(const b of runs) {
        if(a===b||a.record.region!==b.record.region||a.record.seed!==b.record.seed
            ||a.record.controlledClosure!==b.record.controlledClosure)continue;
        const against=b.record.label, reason=pairingBlock(a.record,b.record);
        if(reason){a.record.unpairedComparisons.push({against,reason}); continue;}
        const mine=eligible.get(a), theirs=eligible.get(b);
        let commonCycles=0, thisUnmet=0, otherUnmet=0;
        for(const [ms,s] of mine) {
            const other=theirs.get(ms);
            if(!other||other.owner!==s.owner)continue;
            commonCycles++; thisUnmet+=Number(s.unmet); otherUnmet+=Number(other.unmet);
        }
        if(commonCycles)a.record.comparisons.push({against,commonCycles,thisUnmet,otherUnmet});
        else a.record.unpairedComparisons.push({against,reason:'no-common-owned-cycles'});
    }
}
writeFileSync(output,JSON.stringify(runs,null,2)+'\n');
console.log(JSON.stringify(runs.map(({record:r})=>({label:r.label,region:r.region,seed:r.seed,clock:r.clock,
    openingEvidence:r.openingEvidence,observed:r.observed,observedFoodCycles:r.observedFoodCycles,
    missed:r.missed,comparisons:r.comparisons,unpairedComparisons:r.unpairedComparisons,ownership:r.territoryEvents,firstCropLoad:r.firstCropLoad,grainReceivedFromHarvest:r.townLocalHarvestReceived,
    produced:r.townFoodProduced,road:[r.actualFoodRoad,r.actualGrainRoad],last:[r.finalVisibleFood,r.finalVisibleGrain],faults:r.errors,
    intake:Object.values(r.siteTimeline).flat().filter(x=>['city','granary'].includes(x.kind))})),null,2));
