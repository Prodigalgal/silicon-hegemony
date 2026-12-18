// Synthetic Worker evidence only; exercise the reporting command, not a game save.
import assert from 'node:assert/strict';
import { spawnSync } from 'node:child_process';
import { mkdtempSync, readFileSync, rmdirSync, unlinkSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import test from 'node:test';
import { fileURLToPath } from 'node:url';

const script=fileURLToPath(new URL('../../scripts/analyze-civic-023-recovery.mjs',import.meta.url));
const seed='CIVIC-INTAKE-AUDIT-02',region='sector_023',owner='faction_3';
const row=(t,used,who=owner)=>({t,region,factionId:who,used:{food:used},demand:{food:2},
    harvest:{grain:0},produced:{food:0},after:{food:0,grain:0}});
const controls={worldAutonomyEnabled:false,localFactionPlannerEnabled:true,llmStrategyEnabled:false};
const seats=['faction_2','faction_3','faction_4'];
function evidence(rows,wallMs=9000,deltaMs=60000,worker='baseline'){
    const opening={turnSeed:5,battlefieldSeed:7,rngCursor:9,stepCount:0,simTimeSec:0,gameTimeMs:0};
    const config={map:{seed,startingEra:'silicon',regionCount:48,requestedArchetype:'coastal_rim',archetype:'continental',
        pixelSandbox:true,frontierFounding:false},controls:{...controls},localRuleFactions:[...seats],
        run:{runMs:60000,comparisonMs:0,wallLimitMs:420000,traceRoad:false,traceFarm:true,speed:4,
            viewport:{width:1260,height:800},reducedMotion:'reduce'}};
    const steps=3000, lastClock={source:'worker',seconds:deltaMs/1000+1,steps:steps+1};
    return {meta:{seed,era:'silicon',requestedSimMs:60000,controls:{...controls},
        factions:Object.fromEntries(seats.map(id=>[id,{name:id}])),intakeOutageFixture:false,
        fixture:{format:'silicon-hegemony-civic-soak/1',fileBytes:700,fileSha256:'1'.repeat(64),bodySha256:'3'.repeat(64),
            slotSha256:'2'.repeat(64),config,opening}},
        fixtureReadback:{verified:true,slotSha256:'2'.repeat(64),turnSeed:5,
            worker:{battlefieldSeed:7,rngCursor:9,stepCount:0,simTimeSec:0,paused:true}},
        started:{ms:0,steps:0},finished:{deltaMs,wallMs,steps},lastClock,
        afterPause:{simMs:deltaMs+1000,lastStep:steps+1,workerFatal:null,errors:[],clock:{...lastClock}},
        workers:['/silicon-hegemony/_next/static/'+worker+'.js'],
        appErrors:[],blockedModelCalls:[],workerErrors:[],
        probe:{currentMs:deltaMs,lastStep:steps,errors:[],workerFatal:null,
            rows:Object.fromEntries(rows.map((r,i)=>['tick'+i,r])),receipts:{},
            civicOwnershipTimeline:{[region]:[{at:0,owner}]}}};
}
function report(t,scenes,windowMs=60000){
    const temp=mkdtempSync(join(tmpdir(),'civic-023-report-'));
    const files=[];
    t.after(()=>{
        for(const p of files) {
            try { unlinkSync(p); } catch(error) { if(error.code!=='ENOENT')throw error; }
        }
        rmdirSync(temp);
    });
    const out=join(temp,'report.json'), args=[out];
    files.push(out);
    for(const [label,scene] of Object.entries(scenes)){
        const path=join(temp,label+'.json');
        files.push(path); writeFileSync(path,typeof scene==='string'?scene:JSON.stringify(scene)); args.push(label,region,path);
    }
    const p=spawnSync(process.execPath,[script,...args],{encoding:'utf8',windowsHide:true,env:{...process.env,CIVIC_AUDIT_WINDOW_MS:String(windowMs)}});
    assert.equal(p.status,0,p.stderr);
    const records=Object.fromEntries(JSON.parse(readFileSync(out,'utf8')).map(x=>[x.record.label,x.record]));
    const displayed=Object.fromEntries(JSON.parse(p.stdout).map(x=>[x.label,x]));
    return {records,displayed};
}

test('verified exact same opening: count only shared, visible cycles with matching territorial and economy owner and actual intake',t=>{
    const a=evidence([row(10000,2),row(20000,1),row(30000,0),row(40000,0,'faction_4'),row(50000,1),row(60000,0)]);
    const b=evidence([row(10000,1),row(30000,2),row(40000,0),row(50000,0),row(60000,2)],10000,63000,'candidate');
    b.meta.fixture.config.run=Object.fromEntries(Object.entries(b.meta.fixture.config.run).reverse());
    // The ledger still names the former owner after the territory becomes neutral.
    b.probe.civicOwnershipTimeline[region].push({at:50000,owner:null});
    const {records:{base,candidate},displayed}=report(t,{base:a,candidate:b});
    assert.deepEqual(base.comparisons,[{against:'candidate',commonCycles:2,thisUnmet:1,otherUnmet:1}]);
    assert.deepEqual(candidate.comparisons,[{against:'base',commonCycles:2,thisUnmet:1,otherUnmet:1}]);
    assert.deepEqual(displayed.base.comparisons,base.comparisons);
    // End-period stock is zero even in the fully fed first interval.
    assert.equal(base.finalVisibleFood,0);
    assert.equal(base.observed,6);
});

test('same map label is not a paired run without hash, IndexedDB and matching Worker opening evidence',t=>{
    const base=evidence([row(10000,2)]);
    const alter=(fn)=>{const e=structuredClone(base); fn(e); return e;};
    const {records:{base:r},displayed}=report(t,{
        base, duplicate:base,
        old:alter(e=>{delete e.meta.fixture; delete e.fixtureReadback;}),
        anotherFile:alter(e=>{e.meta.fixture.fileSha256='a'.repeat(64);}),
        anotherSlot:alter(e=>{e.meta.fixture.slotSha256=e.fixtureReadback.slotSha256='b'.repeat(64);}),
        corruptHash:alter(e=>{e.meta.fixture.fileSha256='';}),
        missingReadback:alter(e=>{delete e.fixtureReadback;}),
        hashDisagrees:alter(e=>{e.fixtureReadback.slotSha256='c'.repeat(64);}),
        cursorDisagrees:alter(e=>{e.fixtureReadback.worker.rngCursor++;}),
        workerFailed:alter(e=>{e.probe.workerFatal={message:'synthetic failure'};}),
    });
    assert.deepEqual(r.comparisons,[]);
    assert.deepEqual(r.unpairedComparisons.map(x=>x.against).sort(),['duplicate','old','anotherFile','anotherSlot',
        'corruptHash','missingReadback','hashDisagrees','cursorDisagrees','workerFailed'].sort());
    assert.ok(r.unpairedComparisons.every(x=>typeof x.reason==='string'&&x.reason.length));
    assert.deepEqual(displayed.base.unpairedComparisons,r.unpairedComparisons);
    assert.equal(r.observed,1);
});

test('absent, stale or duplicate economic rows do not create comparison cycles',t=>{
    const a=evidence([row(10000,2),row(20000,1),row(30000,1),row(40000,1),row(50000,2),row(60000,1)]);
    const b=evidence([row(10000,1),row(20000,1),row(30000,2),row(40000,1),row(40000,2),row(50000,2)],8000);
    delete a.probe.rows.tick0.factionId; delete b.probe.rows.tick0.factionId;
    a.probe.rows.tick1.factionId=b.probe.rows.tick1.factionId=null;
    delete b.probe.rows.tick2.used.food;
    // The matching account still exists here, but territory ownership has moved on this side.
    b.probe.civicOwnershipTimeline[region].push({at:45000,owner:'faction_4'});
    const {records:{a:r}}=report(t,{a,b,noTimeline:{...b,probe:{...b.probe,civicOwnershipTimeline:{}}}});
    assert.deepEqual(r.comparisons,[]);
    assert.deepEqual(r.unpairedComparisons.map(x=>x.against).sort(),['b','noTimeline']);
    assert.ok(r.unpairedComparisons.every(x=>x.reason==='no-common-owned-cycles'));
});
test('a missing food measurement stays unknown; an observed zero remains numeric in an unpaired report',t=>{
    const lost=evidence([row(10000,0),row(20000,0)]);
    delete lost.probe.rows.tick0.used;
    delete lost.probe.rows.tick1.demand;
    const zero=evidence([row(10000,0)],8000);
    const mixed=evidence([row(10000,2),row(20000,0)],7000);
    delete mixed.probe.rows.tick1.used.food;
    for(const e of [lost,zero,mixed]){delete e.meta.fixture; delete e.fixtureReadback;}
    const {records:r,displayed:d}=report(t,{lost,zero,mixed});
    assert.deepEqual([r.lost.observed,r.lost.observedFoodCycles,r.lost.missed,r.lost.townFoodUsed],[2,0,null,null]);
    assert.deepEqual([d.lost.observedFoodCycles,d.lost.missed],[0,null]);
    assert.deepEqual([r.zero.observedFoodCycles,r.zero.missed,r.zero.townFoodUsed],[1,1,0]);
    assert.deepEqual([r.mixed.observedFoodCycles,r.mixed.missed,r.mixed.townFoodUsed],[1,0,null]);
    assert.deepEqual(r.zero.comparisons,[]);
});

test('claims of an identical fixture still need the same complete run, map and seat metadata',t=>{
    const base=evidence([row(10000,0)]);
    const other=evidence([row(10000,2)],8000);
    const alter=(fn)=>{const e=structuredClone(other); fn(e); return e;};
    const {records:{base:r}}=report(t,{
        base,
        speed:alter(e=>{e.meta.fixture.config.run.speed=1;}),
        trace:alter(e=>{e.meta.fixture.config.run.traceFarm=false;}),
        unmatchedProbe:alter(e=>{e.meta.granaryLossTrace='worker-checkpoint-v1';}),
        regionCount:alter(e=>{e.meta.fixture.config.map.regionCount=64;}),
        seat:alter(e=>{
            e.meta.fixture.config.localRuleFactions[2]='faction_9';
            e.meta.factions.faction_9=e.meta.factions.faction_4;
            delete e.meta.factions.faction_4;
        }),
        control:alter(e=>{e.meta.controls.llmStrategyEnabled=true;}),
        bodyHash:alter(e=>{e.meta.fixture.bodySha256='4'.repeat(64);}),
        disagreeTarget:alter(e=>{e.meta.requestedSimMs=120000;}),
    });
    assert.deepEqual(r.comparisons,[]);
    const reasons=Object.fromEntries(r.unpairedComparisons.map(x=>[x.against,x.reason]));
    assert.deepEqual(reasons,{speed:'different-run-configuration',trace:'different-run-configuration',
        unmatchedProbe:'different-run-configuration',regionCount:'different-run-configuration',seat:'different-run-configuration',
        control:'invalid-fixture-configuration',bodyHash:'different-opening',disagreeTarget:'invalid-fixture-configuration'});
});

test('a partial run and a Worker failure at pause are descriptive only; post-finish events are excluded',t=>{
    const base=evidence([row(10000,0)]);
    const short=evidence([row(10000,2),row(60000,2),row(70000,0)],8000);
    short.meta.requestedSimMs=short.meta.fixture.config.run.runMs=120000;
    short.probe.receipts={now:{at:60000,target:region,delivered:{food:2}},
        late:{at:70000,target:region,delivered:{food:200}}};
    short.probe.civicOwnershipTimeline[region].push({at:70000,owner:null});
    short.probe.farmTrace={[region]:{landLedger:[{at:60000},{at:70000}],
        sites:{city:[{at:60000,kind:'city'},{at:70000,kind:'city'}]},
        rowWindows:[{at:60,loads:{}},{at:70,loads:{later:{grain:200}}}]}};
    const pausedFault=evidence([row(10000,2)],8000);
    pausedFault.afterPause.workerFatal={message:'synthetic terminal failure'};
    const pausedError=evidence([row(10000,2)],8000);
    pausedError.afterPause.errors=['synthetic terminal error'];
    const openEnded=evidence([row(10000,2)],8000);
    delete openEnded.afterPause;
    const falseTerminal=evidence([row(10000,2)],8000);
    falseTerminal.probe.currentMs=50000;
    const {records:r,displayed:d}=report(t,{base,short,pausedFault,pausedError,openEnded,falseTerminal},180000);
    assert.deepEqual(r.base.comparisons,[]);
    assert.deepEqual(Object.fromEntries(r.base.unpairedComparisons.map(x=>[x.against,x.reason])),{
        short:'run-incomplete',pausedFault:'run-not-clean',pausedError:'run-not-clean',
        openEnded:'final-worker-unconfirmed',falseTerminal:'final-worker-unconfirmed'});
    assert.deepEqual([r.short.observed,r.short.lastMs,r.short.missed,r.short.actualFoodRoad],[2,60000,0,2]);
    assert.equal(d.short.analysisThroughMs,60000);
    assert.deepEqual(r.short.territoryEvents,[{at:0,owner}]);
    assert.deepEqual(r.short.authorityLedger,[{at:60000}]);
    assert.deepEqual(r.short.siteTimeline.city,[{at:60000,kind:'city'}]);
    assert.deepEqual(r.short.carriedBoxes,[]);
});

test('reformatting or key reordering one report does not create an independent run',t=>{
    const base=evidence([row(10000,0)]);
    const rewrite=JSON.stringify(base,(_,v)=>v&&typeof v==='object'&&!Array.isArray(v)
        ?Object.fromEntries(Object.entries(v).reverse()):v,2)+'\n';
    const {records:{base:r,rewrite:copy}}=report(t,{base,rewrite});
    assert.deepEqual(r.comparisons,[]);
    assert.deepEqual(r.unpairedComparisons,[{against:'rewrite',reason:'duplicate-evidence'}]);
    assert.notEqual(r.sourceSHA256,copy.sourceSHA256);
    assert.equal(r.sourceContentSHA256,copy.sourceContentSHA256);
});

test('contradictory ownership at one timestamp is ambiguous even if the last message matches',t=>{
    const base=evidence([row(10000,0)]);
    const ambiguous=evidence([row(10000,2)],8000);
    ambiguous.probe.civicOwnershipTimeline[region].push({at:10000,owner:'faction_4'},{at:10000,owner});
    const {records:{base:r}}=report(t,{base,ambiguous});
    assert.deepEqual(r.comparisons,[]);
    assert.deepEqual(r.unpairedComparisons,[{against:'ambiguous',reason:'ambiguous-territory-timeline'}]);
});

test('paired census stops at the agreed horizon although both reports can describe the measured overshoot',t=>{
    const base=evidence([row(60000,0),row(70000,0)],7900,71000.5);
    const candidate=evidence([row(60000,2),row(70000,2)],8100,72000.1,'candidate');
    // Repeated confirmation of the same ownership is not contradictory.
    candidate.probe.civicOwnershipTimeline[region].push({at:60000,owner},{at:60000,owner});
    const {records:{base:a,candidate:b}}=report(t,{base,candidate},120000);
    assert.deepEqual([a.observed,b.observed,a.lastMs,b.lastMs],[2,2,70000,70000]);
    assert.deepEqual(a.comparisons,[{against:'candidate',commonCycles:1,thisUnmet:1,otherUnmet:0}]);
});
