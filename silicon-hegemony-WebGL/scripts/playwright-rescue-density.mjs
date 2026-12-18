// Live local rescue exercise. Never load or mutate the user's browser profile.
import assert from 'node:assert/strict';
import { existsSync,readdirSync } from 'node:fs';
import { mkdir,writeFile } from 'node:fs/promises';
import { resolve } from 'node:path';
import { performance } from 'node:perf_hooks';
import { RealtimeSimulationEngine } from '@silicon-hegemony/core/engine/RealtimeSimulationEngine.js';
import { createInitialGameState } from '@silicon-hegemony/core/game/utils.js';
import { ensureBattlefieldSimulation,getBattlefieldSimulation,disposeBattlefieldSimulation } from '@silicon-hegemony/core/game/battlefield/battlefieldRegistry.js';
import gameReducer,{gameLoadedFromSave,setPaused} from '@silicon-hegemony/core/store/gameSlice.js';
import { BATTLEFIELD_ROLES as ROLE } from '@silicon-hegemony/core/game/battlefield/battlefieldCatalog.js';
import { WORLD_SITE_KINDS as SITE } from '@silicon-hegemony/core/game/sovereignty/worldSiteCatalog.js';
import { SOVEREIGNTY_W as W,SOVEREIGNTY_H as H,withSandboxTerrainEdits } from '@silicon-hegemony/core/game/sovereignty/sovereigntyRaster.js';
import { recordMedicalTrauma,LIMB_INJURY } from '@silicon-hegemony/core/game/battlefield/simulation/medicalWounds.js';
import { flushMedicalStateWrites } from '@silicon-hegemony/core/game/battlefield/simulation/medicalService.js';
import { buildSavePayload,buildSaveSummary } from '@silicon-hegemony/core/services/saveGameStorage.js';

const faction='faction_1', other='faction_2';
const mixed=process.env.RESCUE_MODEL_MATRIX==='1';
const scarce=process.env.RESCUE_SCARCE==='1';
const compact=process.env.RESCUE_COMPACT==='1';
const viewport=compact?{width:820,height:600}:{width:1280,height:780};
const base=new URL(process.env.BASE_URL ?? 'http://127.0.0.1:5242/silicon-hegemony');
assert.equal(base.hostname,'127.0.0.1');
const out=resolve(process.argv[2] ?? '.codex/rescue-density');
function makeFixture() {
    const state=new RealtimeSimulationEngine().initializeState(createInitialGameState([
        {name:'救护演练',isHuman:true},{name:'远地居民',isHuman:false},
    ],{startMode:'PROCEDURAL_CAMPAIGN',mapSeed:'MOTOR-POOL-LOOP-01',archetype:'continental',regionCount:44,
        startingEra:'modern',frontierFounding:true,pixelSandbox:true}));
    state.aiControls={ worldAutonomyEnabled:false,localFactionPlannerEnabled:false,llmStrategyEnabled:false };
    state.diplomaticTies={ ...state.diplomaticTies,[faction]:{[other]:{type:'NON_AGGRESSION_PACT'}},[other]:{[faction]:{type:'NON_AGGRESSION_PACT'}} };
    const sim=ensureBattlefieldSimulation(state);
    for(let i=0;i<sim.capacity;i++) if(sim.alive[i]) sim.killUnit(i,-1);
    sim.aliveListLen=0;
    sim.ragdollEvents.length=0;
    sim.humanCostByFaction.clear();
    sim._lastSocietyConvertSec=10_000;
    sim._lastCivilianBirthSec=10_000;
    const home=Object.values(state.worldSites.byId).find(s=>s.kind===SITE.CITY && s.ownerFactionId===faction);
    const gx=Math.floor((home.planeX+.035)*W)+6,gy=Math.floor(home.planeY*H)+7;
    const coord=(x,y)=>[(gx+x+.5)/W,(gy+y+.5)/H];
    const terrain={};
    for(let y=-6;y<=7;y++)for(let x=-6;x<=9;x++)terrain[(gy+y)*W+gx+x]={kind:'land',regionId:home.regionId};
    state.campaignMap=withSandboxTerrainEdits(state.campaignMap,terrain);
    const clinics=[];
    function clinic(id,x,y) {
        const [planeX,planeY]=coord(x,y);
        const site={id,name:'训练收治站 '+id,kind:SITE.HOSPITAL,ownerFactionId:faction,regionId:home.regionId,
            planeX,planeY,level:1,hp:325,maxHp:325,status:'operational'};
        state.worldSites.byId[id]=site;
        sim.medicalHospitals.set(id,{nextStaffAt:10000});
        clinics.push(site);
    }
    clinic('clinic-density-a',1.12,-1.08);
    clinic('clinic-density-b',1.12,1.08);
    state.worldSites.structureRevision=(state.worldSites.structureRevision??0)+1;
    const spawn=(role,x,y,eraIndex=3)=>{
        const [px,py]=coord(x,y);
        const id=sim.spawnUnit({factionId:faction,role,x:px,y:py,campaignMap:state.campaignMap,exactPosition:true,ignoreFactionLimit:true,eraIndex,lockEra:mixed});
        assert.ok(id>=0);
        sim.aliveIndices[sim.aliveListLen++]=id;
        return id;
    };
    const patients=[];
    sim._lastStateRef=state;
    for(const [n,y] of [-1.76,-.58,.58,1.76].entries()){
        const era=mixed?[1,2,3,3][n]:3;
        const role=mixed?[ROLE.CIVILIAN,ROLE.WORKER,ROLE.REPAIR_TECHNICIAN,ROLE.CIVILIAN][n]:ROLE.CIVILIAN;
        const i=spawn(role,0,y,era);
        patients.push(i);
        spawn(ROLE.MEDIC,-.12,y+.10,era);
        spawn(ROLE.MEDIC,-.16,y-.10,era);
        sim.hp[i]=sim.maxHp[i]*.40;
        const wound=recordMedicalTrauma(sim,i,sim.maxHp[i]*.60);
        assert.ok(wound);
        Object.assign(wound,{fieldKit:0,requested:true,missingLimbs:LIMB_INJURY.LEFT_LEG|LIMB_INJURY.RIGHT_LEG});
    }
    for(let n=0;n<56;n++){
        const side=n%2;
        const k=n>>1;
        spawn(ROLE.CIVILIAN,-.5+(k%7)*.31,side ? 2.37+Math.floor(k/7)*.22 : -2.37-Math.floor(k/7)*.22);
    }
    const storage=state.totalWarSandbox.settlements.byId['settlement:'+home.regionId].storage;
    Object.assign(storage,{medicine:scarce?0:64,food:115,wood:40,fuel:0});
    assert.equal(sim.activeCount,68);
    const payload=buildSavePayload({state:{game:{game:state}},language:'zh'});
    return { state,sim,patients,patientUids:patients.map(i=>sim.unitUid[i]),focus:coord(.4,0),
        slot:{id:'slot_1',name:'本机密集救护演练',savedAt:payload.savedAt,summary:buildSaveSummary(payload.game),payloadVersion:payload.payloadVersion,payload} };
}
const fixture=makeFixture();
if(process.argv.includes('--preflight') || process.argv.includes('--preflight-full') || process.argv.includes('--preflight-cold')){
    let {sim,patients}=fixture;
    let state=fixture.state;
    const cold=process.argv.includes('--preflight-cold');
    if(cold){
        disposeBattlefieldSimulation(state.battlefieldSessionId);
        state=gameReducer(gameReducer(undefined,gameLoadedFromSave(JSON.parse(JSON.stringify(fixture.slot.payload)))),setPaused(false)).game;
        sim=getBattlefieldSimulation(state.battlefieldSessionId);
    }
    const full=cold || process.argv.includes('--preflight-full');
    const engine=new RealtimeSimulationEngine();
    const phases=new Map(patients.map(i=>[i,new Set()]));
    let concurrent=0;
    for(let n=0;n<1500;n++){
        if(full) state=engine.advanceSimulation(state,250);
        else {
            sim._fixedStep(.05,state,{deferStateWrites:true});
            flushMedicalStateWrites(sim,state);
        }
        const running=[...sim.medicalResponders.values()].filter(r=>r.job && patients.includes(r.job.patient));
        concurrent=Math.max(concurrent,new Set(running.map(r=>r.job.patient)).size);
        for(const r of running) phases.get(r.job.patient).add(r.job.phase);
        if(sim.humanCostByFaction.get(faction)?.totals.civilians.admitted===4)break;
    }
    console.log(JSON.stringify({simulationSec:sim.simTimeSec,concurrent,phases:[...phases.values()].map(s=>[...s]),ledger:sim.humanCostByFaction.get(faction)?.totals}));
    assert.ok(concurrent>=3);
    assert.ok(scarce ? sim.humanCostByFaction.get(faction)?.totals.civilians.admitted===0
        : sim.humanCostByFaction.get(faction)?.totals.civilians.admitted>=3);
    process.exit(0);
}
const cache=['node_modules/playwright-core/.local-browsers','../silicon-hegemony/node_modules/playwright-core/.local-browsers'];
const chrome=process.env.CHROME_PATH ?? cache.filter(existsSync).flatMap(f=>readdirSync(f).map(dir=>
    resolve(f,dir,dir.startsWith('chromium_headless_shell-')?'chrome-headless-shell-win64/chrome-headless-shell.exe':'chrome-win64/chrome.exe'))).find(existsSync);
if(!chrome)process.env.PLAYWRIGHT_BROWSERS_PATH='0';
const {chromium}=await import('playwright');
const hardware=process.env.RESCUE_HARDWARE==='1';
const browser=await chromium.launch({headless:true,...(chrome?{executablePath:chrome}:{}),
    args:hardware?['--enable-gpu','--use-angle=d3d11','--enable-webgl','--ignore-gpu-blocklist']
        :['--enable-unsafe-swiftshader','--use-angle=swiftshader','--enable-webgl','--ignore-gpu-blocklist']});
await mkdir(out,{recursive:true});
const started=performance.now(), errors=[];
let diagnosticPage;
try {
    const context=await browser.newContext({viewport,deviceScaleFactor:1,reducedMotion:compact?'reduce':'no-preference',hasTouch:compact,isMobile:compact});
    await context.route('**/*',route=>{
        const url=new URL(route.request().url());
        if(url.origin!==base.origin || url.pathname.includes('/api/'))return route.abort('blockedbyclient');
        if(url.pathname==='/rescue-density-seed')return route.fulfill({contentType:'text/html',body:'<!doctype html>'});
        return route.continue();
    });
    const page=await context.newPage();
    diagnosticPage=page;
    page.on('pageerror',error=>errors.push(String(error)));
    await page.goto(new URL('/rescue-density-seed',base).href);
    await page.evaluate(async slot=>{
        localStorage.setItem('SILICON_HEGEMONY_LANGUAGE','zh');
        await new Promise((resolve,reject)=>{
            const req=indexedDB.open('silicon-hegemony-saves',1);
            req.onupgradeneeded=()=>req.result.createObjectStore('slots',{keyPath:'id'});
            req.onerror=reject;
            req.onsuccess=()=>{
                const transaction=req.result.transaction('slots','readwrite');
                transaction.objectStore('slots').put(slot);
                transaction.oncomplete=resolve;
                transaction.onerror=reject;
            };
        });
    },fixture.slot);
    await page.addInitScript(({uids,factionId})=>{
        window.__siliconHegemonySuspendAiSchedulerForTest=true;
        const trace=window.rescueDensity={worker:[],render:{baseline:[],active:[]},backend:null,segment:null,visible:{baseline:[],active:[]},poses:{},maxStretchers:0};
        const attrs=HTMLCanvasElement.prototype, original=attrs.getContext;
        attrs.getContext=function(type,...args){
            const gl=original.call(this,type,...args);
            if(gl && type==='webgl2' && !trace.backend){
                const debug=gl.getExtension('WEBGL_debug_renderer_info');
                trace.backend={ version:gl.getParameter(gl.VERSION),renderer:gl.getParameter(debug?.UNMASKED_RENDERER_WEBGL ?? gl.RENDERER),
                    vendor:gl.getParameter(debug?.UNMASKED_VENDOR_WEBGL ?? gl.VENDOR) };
            }
            return gl;
        };
        const native=window.Worker;
        window.Worker=class extends native {
            constructor(url,options) {
                super(url,options);
                this.addEventListener('message',({data})=>{
                    const f=data?.frame;
                    if(data.type!=='frame' || !f?.state?.maps?.medicalWoundsByUnit) return;
                    const arr=(key,C)=>new C(f.units[key].buffer,f.units[key].byteOffset,f.unitLength);
                    const ids=arr('unitUid',Uint32Array),xx=arr('x',Float32Array),yy=arr('y',Float32Array);
                    const activity=new Map(f.state.maps.medicalWoundsByUnit);
                    const jobs=new Map(f.state.maps.medicalResponders);
                    const ledger=new Map(f.state.maps.humanCostByFaction).get(factionId);
                    trace.worker.push({time:f.state.simTimeSec,steps:f.state.stepCount,wall:performance.now(),
                        cases:uids.map(uid=>{
                            const i=ids.indexOf(uid), w=activity.get(i);
                            const job=w?.responder!=null ? jobs.get(w.responder)?.job : null;
                            return {uid,x:xx[i],y:yy[i],job:job?.patientUid===uid ? job.phase : null,transport:w?.transport??null,
                                admitted:w?.inHospital??null,recoveredAt:w?.recoveredAt??null,waiting:w?.careBlock??null};
                        }),ledger:ledger?.totals??null,recent:ledger?.recent??[]});
                });
            }
        };
        let lastSegment,lastFrame=performance.now(),nextVisibleAt=0;
        const track=time=>{
            const tag=trace.segment;
            if(tag){
                if(tag===lastSegment)trace.render[tag].push(time-lastFrame);
                if(time>=nextVisibleAt){
                    const debug=window.__siliconHegemonyMapSandboxTools?.read?.();
                    if(debug){
                        trace.visible[tag].push([debug.renderedVoxelUnits,debug.drawCalls]);
                        for(const [key,n] of Object.entries(debug.presentedMedicalModes??{})) trace.poses[key]=Math.max(n,trace.poses[key]??0);
                        trace.maxStretchers=Math.max(trace.maxStretchers,debug.renderedMedicalStretchers??0);
                    }
                    nextVisibleAt=time+120;
                }
            }
            lastSegment=tag;
            lastFrame=time;
            requestAnimationFrame(track);
        };
        requestAnimationFrame(track);
    },{uids:fixture.patientUids,factionId:faction});
    await page.goto(base.href,{waitUntil:'domcontentloaded'});
    await page.getByTestId('load-operation-btn').click({timeout:45000});
    await page.getByTestId('save-slot-slot_1').getByRole('button',{name:/读取|载入|加载|Load/}).click();
    await page.getByTestId('paused-banner').waitFor();
    await page.waitForFunction(()=>Boolean(window.__siliconHegemonyMapSandboxTools?.read?.()?.actionClock?.source==='worker'
        && window.rescueDensity.backend && window.rescueDensity.worker.length),null,{timeout:45000});
    await page.evaluate(([x,y])=>{
        const map=window.__siliconHegemonyMapSandboxTools;
        map.focusPlane(x,y);
        map.zoomByPercent(100);
        map.zoomByPercent(60);
    },fixture.focus);
    await page.waitForTimeout(2400);
    await page.evaluate(()=>{window.rescueDensity.segment='baseline';});
    await page.waitForTimeout(5500);
    await page.evaluate(()=>{window.rescueDensity.segment='active';});
    await page.getByTestId('paused-banner').click();
    console.log('Authoritative browser Worker running');
    await page.waitForFunction(short=>window.rescueDensity.worker.some(f=>short?
        f.ledger?.civilians?.stabilized>=3 :
        f.cases.filter(p=>['treat','lift','carry','lower'].includes(p.job) || ['back','stretcher'].includes(p.transport)).length>=3),
        scarce,{timeout:40_000});
    console.log(scarce?'Three field stabilizations observed':'Three parallel medical actions observed');
    await page.screenshot({path:resolve(out,'01-rescue-active.png')});
    await page.waitForFunction(short=>{
        const last=window.rescueDensity.worker.at(-1);
        return short ? last?.cases.filter(p=>p.waiting==='hospital_no_bed_or_supplies').length===4
            : last?.ledger?.civilians?.recovered===4;
    },scarce,{timeout:70_000});
    await page.waitForTimeout(3000);
    await page.evaluate(()=>{window.rescueDensity.segment=null;});
    const trace=await page.evaluate(()=>window.rescueDensity);
    await page.screenshot({path:resolve(out,scarce?'02-supplies-unavailable.png':'02-after-admission.png')});
    const workers=trace.worker.filter((row,i,a)=>i===0||row.steps>a[i-1].steps);
    const tail=workers.at(-1);
    if(hardware) assert.ok(/NVIDIA|AMD|Intel/i.test(trace.backend.renderer) && !/swiftshader|software/i.test(trace.backend.renderer),JSON.stringify(trace.backend));
    const moves=[];
    for(let i=1;i<workers.length;i++){
        const a=workers[i-1],b=workers[i],dt=b.time-a.time;
        for(const [j,q] of b.cases.entries()){
            const p=a.cases[j];
            if(!(dt>0) || p.admitted || q.admitted || p.recoveredAt!==q.recoveredAt || !q.transport || !p.transport)continue;
            const meters=Math.hypot((q.x-p.x)*224*16,(q.y-p.y)*140*16);
            moves.push({uid:q.uid,dt,meters});
        }
    }
    const normalized=(value)=>Number(value.toFixed(3));
    function frameStats(series){
        const values=series.filter(t=>t>0).sort((a,b)=>a-b);
        const read=p=>normalized(values[Math.min(values.length-1,Math.floor(values.length*p))]);
        assert.ok(values.length>=12,JSON.stringify(values));
        return {count:values.length,medianMs:read(.5),p95Ms:read(.95),maxMs:read(1)};
    }
    if(!scarce) assert.ok(moves.length>=8);
    assert.ok(moves.every(m=>m.meters<=.4+4.5*m.dt),JSON.stringify(moves.filter(m=>m.meters>.4+4.5*m.dt)));
    assert.equal(tail.ledger.admissionMedicine,2*tail.ledger.civilians.admitted);
    assert.equal(tail.ledger.admissionFood,2*tail.ledger.civilians.admitted);
    assert.equal(tail.ledger.civilians.deceased,0);
    assert.equal(tail.recent.filter(e=>e.kind==='admitted').length,tail.ledger.civilians.admitted);
    assert.equal(new Set(tail.recent.map(e=>e.id)).size,tail.recent.length);
    const operationPerUnit=fixture.patientUids.map(uid=>{
        const rows=workers.map(f=>f.cases.find(p=>p.uid===uid));
        const visits=rows.filter((p,i,a)=>p.admitted && !a[i-1]?.admitted).length;
        assert.ok(visits<=1);
        assert.ok(scarce ? rows.some(p=>p.waiting==='hospital_no_bed_or_supplies') : rows.some(p=>p.recoveredAt!=null));
        return {uid,observedInHospitalTransitions:visits,recoveryConfirmed:rows.some(p=>p.recoveredAt!=null),waitingConfirmed:rows.some(p=>p.waiting==='hospital_no_bed_or_supplies'),phases:[...new Set(rows.map(p=>p.job).filter(Boolean))]};
    });
    const visible=Object.fromEntries(Object.entries(trace.visible).map(([k,rows])=>[k,{
        min:Math.min(...rows.map(r=>r[0])),max:Math.max(...rows.map(r=>r[0])),maxDrawCalls:Math.max(...rows.map(r=>r[1])),
    }]));
    assert.ok(visible.baseline.max>=(compact?38:60) && visible.active.max>=(compact?38:60),JSON.stringify(visible));
    const peak=Math.max(...workers.map(f=>f.cases.filter(p=>['treat','lift','carry','lower'].includes(p.job) || ['back','stretcher'].includes(p.transport)).length));
    if(scarce) {
        assert.equal(tail.ledger.civilians.admitted,0);
        assert.equal(tail.ledger.civilians.recovered,0);
        assert.equal(tail.ledger.civilians.stabilized,4);
    } else assert.ok(peak>=3);
    if(mixed){
        const roleEras=new Set(Object.keys(trace.poses).map(key=>key.split(':').slice(0,2).join(':')));
        assert.ok(roleEras.size>=4,JSON.stringify(trace.poses));
        assert.ok(Object.keys(trace.poses).some(key=>key.endsWith(':48')),JSON.stringify(trace.poses));
        if(!scarce) assert.ok(trace.maxStretchers>=1);
    }
    assert.deepEqual(errors,[]);
    const report={viewport,compact,reducedMotion:compact,mixed,scarce,presentedPoses:trace.poses,maxStretchers:trace.maxStretchers,freshProfile:true,workerFrames:workers.length,backend:trace.backend,
        peakConcurrent:peak,admitted:tail.ledger.civilians.admitted,
        medicine:tail.ledger.admissionMedicine,food:tail.ledger.admissionFood,operationPerUnit,
        groundContinuity:{samples:moves.length,maxMeters:moves.length?normalized(Math.max(...moves.map(v=>v.meters))):null},
        wallSeconds:normalized((performance.now()-started)/1000),simulationSeconds:normalized(tail.time),
        frames:{baseline:frameStats(trace.render.baseline),active:frameStats(trace.render.active)},visible,errors};
    await writeFile(resolve(out,'rescue-density-evidence.json'),JSON.stringify(report,null,2));
    console.log(JSON.stringify(report));
} catch(error) {
    if(diagnosticPage) {
        const diagnostic=await diagnosticPage.evaluate(()=>({
            trace:window.rescueDensity, app:window.__siliconHegemonyMapSandboxTools?.read?.(),
        })).catch(()=>null);
        await writeFile(resolve(out,'failure-trace.json'),JSON.stringify({diagnostic,errors},null,2));
        if(diagnostic) console.log('Density failure',JSON.stringify({
            backend:diagnostic.trace?.backend,last:diagnostic.trace?.worker.at(-1),
            max:Math.max(...(diagnostic.trace?.worker??[]).map(f=>f.cases.filter(p=>p.job||p.transport).length)),
            count:diagnostic.trace?.worker.length,clock:diagnostic.app?.actionClock,errors,
        }));
    }
    throw error;
} finally {
    await browser.close();
}
