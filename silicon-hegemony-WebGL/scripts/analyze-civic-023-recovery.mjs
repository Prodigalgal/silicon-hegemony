import assert from 'node:assert/strict';
import { createHash } from 'node:crypto';
import { readFileSync, writeFileSync } from 'node:fs';
import { isDeepStrictEqual } from 'node:util';

const isRecord=v=>v!==null&&typeof v==='object'&&!Array.isArray(v);
const text=v=>typeof v==='string'&&v.length>0;
const positiveInt=v=>Number.isSafeInteger(v)&&v>0;
const isSHA256=v=>typeof v==='string'&&/^[a-f0-9]{64}$/.test(v);
const empty=v=>Array.isArray(v)&&!v.length;
const digest=bytes=>createHash('sha256').update(bytes).digest('hex');
// Compare JSON content independently of formatting or object-key order;
// array order remains meaningful, e.g. for seat lists and timelines.
const contentDigest=value=>digest(JSON.stringify(value,(_,v)=>isRecord(v)
    ?Object.fromEntries(Object.keys(v).sort().map(k=>[k,v[k]])):v));

function confirmedConfiguration(meta,config) {
    const {map,controls,localRuleFactions,run}=config??{};
    if(!isRecord(map)||!text(meta.seed)||map.seed!==meta.seed||!text(meta.era)||map.startingEra!==meta.era
        ||!positiveInt(map.regionCount)||!text(map.archetype)||!text(map.requestedArchetype)
        ||map.pixelSandbox!==true||map.frontierFounding!==false||meta.intakeOutageFixture!==false)return false;
    if(!isRecord(controls)||!isDeepStrictEqual(controls,meta.controls)||controls.localFactionPlannerEnabled!==true
        ||controls.worldAutonomyEnabled!==false||controls.llmStrategyEnabled!==false
        ||!Array.isArray(localRuleFactions)||localRuleFactions.length!==3||!localRuleFactions.every(text)
        ||!isRecord(meta.factions)||!isDeepStrictEqual([...localRuleFactions].sort(),Object.keys(meta.factions).sort()))return false;
    return isRecord(run)&&positiveInt(run.runMs)&&run.runMs>=60_000&&run.runMs<=3_600_000
        &&meta.requestedSimMs===run.runMs&&Number.isSafeInteger(run.comparisonMs)&&run.comparisonMs>=0&&run.comparisonMs<=run.runMs
        &&positiveInt(run.wallLimitMs)&&Number.isFinite(run.speed)&&run.speed>0
        &&typeof run.traceRoad==='boolean'&&typeof run.traceFarm==='boolean'
        &&positiveInt(run.viewport?.width)&&positiveInt(run.viewport?.height)&&text(run.reducedMotion)
        &&(meta.granaryLossTrace===undefined||meta.granaryLossTrace==='worker-checkpoint-v1');
}

function completionGap(e) {
    const {finished,probe,afterPause}=e;
    if(finished.deltaMs<e.meta.requestedSimMs)return 'run-incomplete';
    if(e.failure||e.workerFailure||probe.workerFatal!==null
        ||![e.appErrors,e.workerErrors,probe.errors,e.blockedModelCalls].every(empty)
        ||(afterPause&&(afterPause.workerFatal!==null||!empty(afterPause.errors))))return 'run-not-clean';
    // These fields are captured together from the terminal poll, then checked
    // again after pause. A comparison-prefix file is not a completed run.
    if(!positiveInt(finished.steps)||probe.currentMs!==finished.deltaMs||probe.lastStep!==finished.steps
        ||!Number.isFinite(afterPause?.simMs)||afterPause.simMs<probe.currentMs
        ||!positiveInt(afterPause.lastStep)||afterPause.lastStep<probe.lastStep
        ||!isDeepStrictEqual(e.lastClock,afterPause.clock))return 'final-worker-unconfirmed';
    return null;
}

// The producer validates actual fixture bytes and records both IndexedDB and
// paused Worker readback. This analyzer checks the producer's reports for
// agreement; it does not authenticate those reports or attest artifact bytes.
function openingEvidence(e) {
    const f=e.meta.fixture, read=e.fixtureReadback, o=f?.opening, w=read?.worker;
    if(!f)return {reason:'no-paired-fixture'};
    if(f.format!=='silicon-hegemony-civic-soak/1'||!positiveInt(f.fileBytes)
        ||![f.fileSha256,f.bodySha256,f.slotSha256].every(isSHA256))return {reason:'invalid-fixture-identity'};
    if(!confirmedConfiguration(e.meta,f.config))return {reason:'invalid-fixture-configuration'};
    if(read?.verified!==true||read.slotSha256!==f.slotSha256||w?.paused!==true
        ||!o||![o.turnSeed,o.battlefieldSeed,o.rngCursor].every(positiveInt)
        ||o.turnSeed!==read.turnSeed||o.battlefieldSeed!==w.battlefieldSeed||o.rngCursor!==w.rngCursor
        ||[o.stepCount,o.simTimeSec,o.gameTimeMs,w.stepCount,w.simTimeSec,e.started?.ms,e.started?.steps].some(v=>v!==0))
        return {reason:'opening-not-confirmed'};
    const gap=completionGap(e);
    if(gap)return {reason:gap};
    return {fileBytes:f.fileBytes,fileSha256:f.fileSha256,bodySha256:f.bodySha256,slotSha256:f.slotSha256,
        turnSeed:o.turnSeed,battlefieldSeed:o.battlefieldSeed,rngCursor:o.rngCursor,
        configSHA256:contentDigest([f.config,e.meta.granaryLossTrace??null])};
}

// A settlement ledger can outlive a change in jurisdiction. Keep only unique
// observations whose own faction agrees with the territory at that timestamp.
function ownedCycles(samples,timeline,endMs) {
    const cycles=new Map(), events=[], seen=new Set();
    for(const e of timeline??[]) {
        if(!Number.isFinite(e?.at)||e.at<0)
            return {cycles,reason:'invalid-territory-timeline'};
        if(e.at>endMs)continue;
        if(e.owner!==null&&!text(e.owner))return {cycles,reason:'invalid-territory-timeline'};
        const prev=events.at(-1);
        if(prev&&e.at<prev.at)return {cycles,reason:'invalid-territory-timeline'};
        if(prev?.at===e.at) {
            if(prev.owner!==e.owner)return {cycles,reason:'ambiguous-territory-timeline'};
            continue;
        }
        events.push(e);
    }
    let event=0, owner=null;
    for(const s of samples) {
        if(!Number.isSafeInteger(s.ms)||s.ms<=0||s.ms>endMs)continue;
        while(event<events.length&&events[event].at<=s.ms)owner=events[event++].owner;
        if(seen.has(s.ms)){cycles.delete(s.ms); continue;}
        seen.add(s.ms);
        if(text(owner)&&s.owner===owner&&typeof s.unmet==='boolean')cycles.set(s.ms,s);
    }
    return {cycles};
}

function pairingBlock(a,b) {
    if(a.openingEvidence.reason||b.openingEvidence.reason)return a.openingEvidence.reason??b.openingEvidence.reason;
    if(a.sourceContentSHA256===b.sourceContentSHA256)return 'duplicate-evidence';
    if(['fileBytes','fileSha256','bodySha256','slotSha256','turnSeed','battlefieldSeed','rngCursor']
        .some(k=>a.openingEvidence[k]!==b.openingEvidence[k]))return 'different-opening';
    // The candidate assets and observed wall times can differ. The input
    // configuration, including the measurement settings, cannot.
    if(a.openingEvidence.configSHA256!==b.openingEvidence.configSHA256)return 'different-run-configuration';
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
assert.ok(Number.isFinite(maxMs)&&maxMs>0,'Expected a positive audit window');
const runs=[];
for(let i=0;i<args.length;i+=3){
    const [label,region,path]=args.slice(i,i+3);
    const bytes=readFileSync(path);
    const e=JSON.parse(bytes),p=e.probe;
    assert.equal(e.lastClock.source,'worker');
    assert.ok(Number.isFinite(e.finished?.deltaMs)&&e.finished.deltaMs>=60_000,'Expected at least 60,000 ms of measured Worker time');
    const analysisThroughMs=Math.min(maxMs,e.finished.deltaMs);
    const within=at=>quantity(at)&&at<=analysisThroughMs;
    const rows=Object.values(p.rows).filter(r=>r.region===region&&within(r.t)).sort((a,b)=>a.t-b.t);
    const observedFoodCycles=rows.filter(r=>unmet(r)!==null).length;
    const road=Object.values(p.receipts).filter(r=>r.target===region&&within(r.at));
    const track=p.farmTrace?.[region], rowWindows=(track?.rowWindows??[]).filter(w=>within(w.at*1000));
    const loaded=new Map();
    for(const w of rowWindows){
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
    const ledger=track?.landLedger?.filter(s=>within(s.at))??null;
    const siteTimeline=Object.fromEntries(Object.entries(track?.sites??{}).map(([site,events])=>[site,events.filter(x=>within(x.at))]));
    const timeline=p.civicOwnershipTimeline?.[region];
    // Retain malformed times for the ambiguity check, but exclude events
    // recorded after the descriptive window.
    const territoryEvents=Array.isArray(timeline)?timeline.filter(x=>!Number.isFinite(x?.at)||x.at<=analysisThroughMs):null;
    const record={label,region,seed:e.meta.seed,controlledClosure:e.meta.intakeOutageFixture??false,
        clock:e.finished,requestedSimMs:e.meta.requestedSimMs??null,analysisThroughMs,openingEvidence:openingEvidence(e),
        sourceSHA256:digest(bytes),sourceContentSHA256:contentDigest(e),
        errors:{page:e.appErrors,worker:e.workerErrors,probe:p.errors,fatal:p.workerFatal,external:e.blockedModelCalls,
            afterPause:e.afterPause?.errors,fatalAtPause:e.afterPause?.workerFatal},
        observed:rows.length,observedFoodCycles,firstMs:rows[0]?.t??null,lastMs:rows.at(-1)?.t??null,missed:observedFoodCycles?rows.filter(unmet).length:null,
        commonAvailableMs:null,territoryEvents,authorityLedger:ledger,siteTimeline,
        firstCropLoad:Math.min(...[...loaded.values()].map(l=>l.firstSec)),
        carriedBoxes:[...loaded.values()],townFoodUsed:completeSum(rows,r=>r.used?.food),townFoodProduced:completeSum(rows,r=>r.produced?.food),
        townLocalHarvestReceived:completeSum(rows,r=>r.harvest?.grain),
        actualFoodRoad:sum(road,r=>r.delivered?.food),actualGrainRoad:sum(road,r=>r.delivered?.grain),
        returnsNoReceiver:road.filter(r=>r.reason==='destination_unavailable').map(r=>({ms:r.at,food:r.returned?.food,grain:r.returned?.grain})),
        finalVisibleFood:rows.at(-1)?.after?.food??null,finalVisibleGrain:rows.at(-1)?.after?.grain??null,
        farmGroupAtWindows:track?rowWindows.filter((_,i)=>i%13===0).map(w=>({timeSec:round(w.at),homes:w.home,nearCity:w.present,cropRows:w.rows})):null};
    if(!loaded.size)record.firstCropLoad=null;
    runs.push({record,economicSamples:rows.map(r=>({ms:r.t,owner:r.factionId,unmet:unmet(r),actualGrainHarvest:r.harvest?.grain??null,
        grainInStore:r.after?.grain??null,actualFoodMade:r.produced?.food??null,actualFoodConsumed:r.used?.food??null,foodAfter:r.after?.food??null}))});
}
// Preserve historical single-run descriptions. Paired comparisons end no
// later than the agreed horizon, regardless of how far either run overshot.
const eligible=new Map(runs.filter(({record})=>!record.openingEvidence.reason).map(run=>{
    const {record,economicSamples}=run;
    return [run,ownedCycles(economicSamples,record.territoryEvents,Math.min(record.analysisThroughMs,record.requestedSimMs))];
}));
for(const a of runs) {
    a.record.comparisons=[];
    a.record.unpairedComparisons=[];
    for(const b of runs) {
        if(a===b||a.record.region!==b.record.region||a.record.seed!==b.record.seed
            ||a.record.controlledClosure!==b.record.controlledClosure)continue;
        const against=b.record.label, mine=eligible.get(a), theirs=eligible.get(b);
        const reason=pairingBlock(a.record,b.record)??mine?.reason??theirs?.reason;
        if(reason){a.record.unpairedComparisons.push({against,reason}); continue;}
        let commonCycles=0, thisUnmet=0, otherUnmet=0;
        for(const [ms,s] of mine.cycles) {
            const other=theirs.cycles.get(ms);
            if(!other||other.owner!==s.owner)continue;
            commonCycles++; thisUnmet+=Number(s.unmet); otherUnmet+=Number(other.unmet);
        }
        if(commonCycles)a.record.comparisons.push({against,commonCycles,thisUnmet,otherUnmet});
        else a.record.unpairedComparisons.push({against,reason:'no-common-owned-cycles'});
    }
}
writeFileSync(output,JSON.stringify(runs,null,2)+'\n');
console.log(JSON.stringify(runs.map(({record:r})=>({label:r.label,region:r.region,seed:r.seed,clock:r.clock,
    requestedSimMs:r.requestedSimMs,analysisThroughMs:r.analysisThroughMs,openingEvidence:r.openingEvidence,
    observed:r.observed,observedFoodCycles:r.observedFoodCycles,missed:r.missed,comparisons:r.comparisons,
    unpairedComparisons:r.unpairedComparisons,ownership:r.territoryEvents,firstCropLoad:r.firstCropLoad,grainReceivedFromHarvest:r.townLocalHarvestReceived,
    produced:r.townFoodProduced,road:[r.actualFoodRoad,r.actualGrainRoad],last:[r.finalVisibleFood,r.finalVisibleGrain],faults:r.errors,
    intake:Object.values(r.siteTimeline).flat().filter(x=>['city','granary'].includes(x.kind))})),null,2));
