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
function evidence(rows,wallMs=9000){
    const opening={turnSeed:5,battlefieldSeed:7,rngCursor:9,stepCount:0,simTimeSec:0,gameTimeMs:0};
    return {meta:{seed,era:'silicon',intakeOutageFixture:false,fixture:{format:'silicon-hegemony-civic-soak/1',
        fileSha256:'1'.repeat(64),slotSha256:'2'.repeat(64),config:{map:{seed,startingEra:'silicon'}},opening}},
        fixtureReadback:{verified:true,slotSha256:'2'.repeat(64),turnSeed:5,
            worker:{battlefieldSeed:7,rngCursor:9,stepCount:0,simTimeSec:0,paused:true}},
        started:{ms:0,steps:0},finished:{deltaMs:60000,wallMs},lastClock:{source:'worker'},
        appErrors:[],blockedModelCalls:[],workerErrors:[],
        probe:{errors:[],workerFatal:null,rows:Object.fromEntries(rows.map((r,i)=>['tick'+i,r])),receipts:{},
            civicOwnershipTimeline:{[region]:[{at:0,owner}]}}};
}
function report(t,scenes){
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
        files.push(path); writeFileSync(path,JSON.stringify(scene)); args.push(label,region,path);
    }
    const p=spawnSync(process.execPath,[script,...args],{encoding:'utf8',windowsHide:true,env:{...process.env,CIVIC_AUDIT_WINDOW_MS:'60000'}});
    assert.equal(p.status,0,p.stderr);
    const records=Object.fromEntries(JSON.parse(readFileSync(out,'utf8')).map(x=>[x.record.label,x.record]));
    const displayed=Object.fromEntries(JSON.parse(p.stdout).map(x=>[x.label,x]));
    return {records,displayed};
}

test('verified exact same opening: count only shared, visible cycles with matching territorial and economy owner and actual intake',t=>{
    const a=evidence([row(10000,2),row(20000,1),row(30000,0),row(40000,0,'faction_4'),row(50000,1),row(60000,0)]);
    const b=evidence([row(10000,1),row(30000,2),row(40000,0),row(50000,0),row(60000,2)],10000);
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
