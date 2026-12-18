import assert from 'node:assert/strict';
import { mkdir, writeFile } from 'node:fs/promises';
import { resolve } from 'node:path';
import { chromium } from 'playwright';
import { RealtimeSimulationEngine } from '../../silicon-hegemony-core/src/engine/RealtimeSimulationEngine.js';
import { createInitialGameState } from '../../silicon-hegemony-core/src/game/utils.js';
import { buildSavePayload, buildSaveSummary } from '../../silicon-hegemony-core/src/services/saveGameStorage.js';
import { ensureBattlefieldSimulation } from '../../silicon-hegemony-core/src/game/battlefield/battlefieldRegistry.js';
import { ensureFactionTransportFleet } from '../../silicon-hegemony-core/src/game/battlefield/transportFleet.js';
import { BATTLEFIELD_ROLES as ROLE } from '../../silicon-hegemony-core/src/game/battlefield/battlefieldCatalog.js';
import { LIMB_INJURY, recordMedicalTrauma, getMedicalWound } from '../../silicon-hegemony-core/src/game/battlefield/simulation/medicalWounds.js';
import { flushMedicalStateWrites } from '../../silicon-hegemony-core/src/game/battlefield/simulation/medicalService.js';
import { getRoadPassengerRamp } from '../../silicon-hegemony-core/src/game/battlefield/logistics/passengerRampTransfer.js';

import { SOVEREIGNTY_W, SOVEREIGNTY_H, withSandboxTerrainEdits } from '../../silicon-hegemony-core/src/game/sovereignty/sovereigntyRaster.js';
import { findNonOverlappingSiteSpot } from '../../silicon-hegemony-core/src/game/sovereignty/worldSites.js';
import { ownsRegionPoint } from '../../silicon-hegemony-core/src/game/battlefield/autonomy/strategicWorksites.js';

const F ='faction_1', OUT=resolve(process.argv[2]??'.codex/civic-rail-care-slice');
const dest = new URL(process.env.BASE_URL ?? 'http://127.0.0.1:5392/silicon-hegemony');
assert.ok(['127.0.0.1','localhost'].includes(dest.hostname));
const chrome = process.env.CHROME_PATH ?? 'C:/Program Files/Google/Chrome/Application/chrome.exe';
await mkdir(OUT,{recursive:true});
function make(era) {
    const state = new RealtimeSimulationEngine().initializeState(createInitialGameState(
        [{name:'河畔',isHuman:true},{name:'北城',isHuman:false}],{
            startMode:'PROCEDURAL_CAMPAIGN', mapSeed:'MOTOR-POOL-LOOP-01', archetype:'continental',
            regionCount:44, startingEra:era, frontierFounding:true, pixelSandbox:true,
        }));
    state.aiControls={worldAutonomyEnabled:false,localFactionPlannerEnabled:false,llmStrategyEnabled:false};
    const city=Object.values(state.worldSites.byId).find(s=>s.kind==='city' && s.ownerFactionId===F);
    return {state, city, sim:ensureBattlefieldSimulation(state)};
}
function save(state,name) {
    const payload=buildSavePayload({state:{game:{game:state}},language:'zh'});
    return {id:'slot_1',name,savedAt:payload.savedAt,summary:buildSaveSummary(payload.game),payloadVersion:payload.payloadVersion,payload};
}
function railScene(waiting) {
    const {state,city}=make('industrial'), id=city.regionId;
    const projects={};
    function place(kind, extra={}) {
        const p=findNonOverlappingSiteSpot(state,{ factionId:F, kind, desiredX:city.planeX,desiredY:city.planeY,
            existingSites:Object.values(state.worldSites.byId),maxRingWorld:18,acceptSpot:(x,y)=>ownsRegionPoint(state,F,id,x,y),
            allowOccupyFarmland:false });
        assert.ok(p,kind);
        const site={id:'fixture:'+kind,kind,regionId:id,ownerFactionId:F,status:'operational',
            level:1,hp:250,maxHp:250,buildProgress:1,eraTier:2,planeX:p[0],planeY:p[1], ...extra};
        state.worldSites.byId[site.id]=site; projects[kind]=site;
        return site;
    }
    state.factions[F].industryResearchIds=['ind_high_pressure_rail','ind_workshop_gauges','prim_bronze_hearth','ind_laboratory_assay'];
    const rail=place('rail_works',waiting?{status:'constructing',materialsRequired:8,materialsDelivered:3,buildProgress:.41}:null);
    place('smelter');
    const machine=place('machine_works',waiting?{civilDispatch:{mode:'paused',revision:1}}:null);
    if (!waiting) {
        place('power_plant');
        const stock=state.totalWarSandbox.settlements.byId['settlement:'+id].storage;
        Object.assign(stock,{ore:90,coal:90,wood:90,metal:90,industrial_materials:90,food:90});
    }
    state.worldSites.structureRevision++;
    return {slot:save(state,'铁路站点'),point:[rail.planeX,rail.planeY],railId:rail.id, machineId:machine.id};
}
function careScene(assisted,{era='modern',branch='egress'}={}) {
    const {state,city,sim}=make(era);
    const gx=Math.floor((city.planeX+.035)*SOVEREIGNTY_W)+6, gy=Math.floor(city.planeY*SOVEREIGNTY_H)+7;
    const coords = (x,y) => [(gx+x+.5)/SOVEREIGNTY_W,(gy+y+.5)/SOVEREIGNTY_H];
    const ground={};
    for(let dy=-4;dy<=4;dy++) for(let dx=-6;dx<=12;dx++)
        ground[(gy+dy)*SOVEREIGNTY_W+gx+dx]={kind:'land',regionId:city.regionId};
    state.campaignMap=withSandboxTerrainEdits(state.campaignMap,ground);
    function site(id,kind,p) {
        return state.worldSites.byId[id]={id,kind,ownerFactionId:F,regionId:city.regionId,level:1,
            planeX:p[0],planeY:p[1],hp:325,maxHp:325,status:'operational'};
    }
    const hospital=site('fixture:clinic','hospital',coords(8,0));
    const backup=branch==='alternate'?site('fixture:backup','hospital',coords(5.8,2.8)):null;
    if(backup){backup.disabled=true;sim.medicalHospitals.set(backup.id,{nextStaffAt:10000});}
    site('fixture:yard','motor_pool',coords(-2,-1));
    state.worldSites.structureRevision++;
    const stock=()=>state.totalWarSandbox.settlements.byId['settlement:'+city.regionId].storage;
    Object.assign(stock(),{medicine:40,food:40,fuel:10,wood:40});
    assert.ok(sim.buildTransportVehicle(state,F,'road',{immediate:true,chargeCost:false}).ok);
    ensureFactionTransportFleet(sim,F).road.crewManaged=1;
    function spawn(role,p) {
        const i=sim.spawnUnit({factionId:F,role,x:p[0],y:p[1],campaignMap:state.campaignMap,exactPosition:true,ignoreFactionLimit:true});
        assert.ok(i>=0); sim.aliveIndices[sim.aliveListLen++]=i;
        return i;
    }
    const patient=spawn(ROLE.CIVILIAN,coords(0,0));
    const medic=spawn(ROLE.MEDIC,coords(.12,.09));
    const rear=assisted ? spawn(ROLE.MEDIC,coords(-.14,.09)) : null;
    spawn(ROLE.CIVILIAN,coords(-1.55,-1));
    sim.hp[patient]=sim.maxHp[patient]*.55;
    Object.assign(recordMedicalTrauma(sim,patient,sim.maxHp[patient]*.45),{fieldKit:0,requested:true,
        ...(assisted && {missingLimbs:LIMB_INJURY.LEFT_LEG|LIMB_INJURY.RIGHT_LEG})});
    sim.medicalHospitals.set(hospital.id,{nextStaffAt:10000});
    let closed=false;
    for(let i=0;i<1400;i++) {
        sim._fixedStep(.05,state,{deferStateWrites:true});
        flushMedicalStateWrites(sim,state);
        const car=sim.convoys.find(c=>c.purpose==='medical_evacuation');
        if(!car)continue;
        if(!closed && car.medicalStage==='drive') {
            if(backup){hospital.disabled=true;backup.disabled=false;}
            else {
                const ramp=getRoadPassengerRamp(state,car);
                assert.ok(ramp);
                site('fixture:kiosk','material_warehouse',ramp.shore);
                hospital.decommission={draining:true};
                if(branch==='sealed'){
                    const occupied=Math.floor(car.y*SOVEREIGNTY_H)*SOVEREIGNTY_W+Math.floor(car.x*SOVEREIGNTY_W);
                    const water=Object.fromEntries(Object.keys(ground).filter(id=>Number(id)!==occupied)
                        .map(id=>[id,{kind:'water',regionId:city.regionId}]));
                    state.campaignMap=withSandboxTerrainEdits(state.campaignMap,water);
                }
            }
            state.worldSites.structureRevision++;
            closed=true;
        }
        const target=branch==='alternate'?car.medicalStage==='drive'&&car.medicalHospitalId===backup.id
            : car.medicalStage===(branch==='sealed'?'hold_exit':'seek_exit');
        if(closed&&target) {
            assert.equal(sim.embarkedFerryId[patient],car.id);
            assert.equal(getMedicalWound(sim,patient).roadTransportId,car.id);
            const heldStock={fuel:stock().fuel,food:stock().food,medicine:stock().medicine};
            assert.deepEqual(heldStock,{fuel:9,food:40,medicine:40});
            return {slot:save(state,'民用接驳中断'),point:[car.x,car.y], patient, medic, rear, carId:car.id,heldStock,
                branch,era,backup:backup?.id??null,variant:era==='industrial'?'steam':era==='silicon'?'silicon':'road'};
        }
    }
    throw Error('medical egress fixture was not reached');
}
async function independentPausedRead(browser, fixture, primary, primaryContext) {
    const clone=await browser.newContext({viewport:{width:960,height:640},reducedMotion:'reduce',serviceWorkers:'block'});
    const snapshot=page=>page.evaluate(({id,patient,medic})=>{
        const m=window.__siliconHegemonyMapSandboxTools;
        const sim=[...(window.__SILICON_HEGEMONY_BATTLEFIELD_SESSIONS__?.values()??[])].find(s=>s.isLocalWorkerReplica);
        const car=sim?.convoys.find(c=>c.id===id);
        return {t:sim?.simTimeSec, step:sim?.stepCount, source:m?.read()?.actionClock?.source,
            seat:[sim?.embarkedFerryId[patient],sim?.embarkedFerryId[medic]], stage:car?.medicalStage,
            position:car?[car.x,car.y]:null};
    },{id:fixture.carId,patient:fixture.patient,medic:fixture.medic});
    const pause=page=>page.locator('button[value="pause"]').first().click();
    const ready=page=>page.waitForFunction(()=>window.__siliconHegemonyMapSandboxTools?.read()?.localSimulation?.ready,null,{timeout:25000});
    const dev=await primaryContext.newCDPSession(primary);
    try {
        await clone.routeWebSocket('**/*',q=>q.close());
        await clone.route('**/*',route=>{
            const u=new URL(route.request().url());
            if(u.origin!==dest.origin)return route.abort('blockedbyclient');
            if(u.pathname==='/measured-fixture-seed')return route.fulfill({contentType:'text/html',body:'<!doctype html>'});
            if(u.pathname.endsWith('/api/mp/status'))return route.fulfill({json:{ok:false}});
            if(u.pathname.includes('/api/llm/'))return route.fulfill({json:{data:[]}});
            return route.continue();
        });
        await clone.addInitScript(()=>{window.__siliconHegemonySuspendAiSchedulerForTest=true;});
        const other=await clone.newPage();
        await other.goto(new URL('/measured-fixture-seed',dest).href);
        await other.evaluate(async slot=>{
            localStorage.setItem('SILICON_HEGEMONY_LANGUAGE','zh');
            const open=indexedDB.open('silicon-hegemony-saves',1);
            open.onupgradeneeded=()=>open.result.createObjectStore('slots',{keyPath:'id'});
            const db=await new Promise((ok,fail)=>{open.onsuccess=()=>ok(open.result);open.onerror=()=>fail(open.error);});
            try{
                await new Promise((ok,fail)=>{const tx=db.transaction('slots','readwrite');tx.objectStore('slots').put(slot);
                    tx.oncomplete=ok;tx.onerror=()=>fail(tx.error);});
            }finally{db.close();}
        },fixture.slot);
        await other.goto(dest.href,{waitUntil:'domcontentloaded'});
        await other.getByTestId('load-operation-btn').click({timeout:30000});
        await other.getByTestId('save-slot-slot_1').getByRole('button',{name:/读取|载入|加载|Load/i}).click();
        await ready(other);
        await pause(other);
        await other.getByTestId('paused-banner').waitFor();
        const initialOther=await snapshot(other), initialOne=await snapshot(primary);
        assert.equal(initialOther.stage,'hold_exit'); assert.equal(initialOne.stage,'hold_exit');
        assert.equal(initialOne.t,initialOther.t);
        assert.deepEqual(initialOne.seat,initialOther.seat);
        await primary.bringToFront();
        await dev.send('Emulation.setCPUThrottlingRate',{rate:4});
        await primary.locator('button[value="1"]').first().click();
        const frameMeasure=await primary.evaluate(async ()=>{
            let count=0,running=true;
            const tick=()=>{count++;if(running)requestAnimationFrame(tick);};
            const started=performance.now();requestAnimationFrame(tick);
            await new Promise(ok=>setTimeout(ok,5100));running=false;
            return {frames:count,wall:(performance.now()-started)/1000};
        });
        await pause(primary);
        const oneAfter=await snapshot(primary), otherAfter=await snapshot(other);
        const advance=oneAfter.t-initialOne.t;
        assert.equal(oneAfter.source,'worker');assert.equal(otherAfter.source,'worker');
        assert.ok(advance>=3.4&&advance<9,JSON.stringify({advance,frameMeasure,initialOne,oneAfter}));
        assert.equal(otherAfter.step,initialOther.step);
        assert.deepEqual(oneAfter.seat,initialOne.seat);
        assert.deepEqual(oneAfter.position,initialOne.position);
        return {device:'same desktop; Chrome CPU throttling proxy', rate:4,
            frameMeasure,primarySimSeconds:advance,primary:oneAfter,pausedPeer:otherAfter,peerStepsAdvanced:0};
    } finally {
        await dev.send('Emulation.setCPUThrottlingRate',{rate:1}).catch(()=>{});
        await dev.detach().catch(()=>{});
        await clone.close();
    }
}

const cases=process.env.CIVIC_CARE_MATRIX==='1'?[
    ['medical-industrial-backup',()=>careScene(false,{era:'industrial',branch:'alternate'})],
    ['medical-silicon-backup',()=>careScene(true,{era:'silicon',branch:'alternate'})],
    ['medical-modern-sealed',()=>careScene(false,{branch:'sealed'})],
]:[
    ['rail-ready',()=>railScene(false)],['rail-waiting',()=>railScene(true)],
    ['medical-egress',()=>careScene(false)],['medical-stretcher',()=>careScene(true)],
];
const browser=await chromium.launch({headless:true,executablePath:chrome,
    args:['--enable-webgl','--ignore-gpu-blocklist','--disable-dev-shm-usage']});
const results=[];
try {
    for(const [name,prepare] of cases) {
        if (process.env.CIVIC_SCENE && process.env.CIVIC_SCENE !== name) continue;
        const fixture=prepare();
        const context=await browser.newContext({viewport:{width:1440,height:900},reducedMotion:name==='rail-ready'?'no-preference':'reduce'});
        const errors=[], external=[];
        try {
            await context.route('**/*',route=>{
                const u=new URL(route.request().url());
                if(u.origin!==dest.origin){ external.push(u.origin);return route.abort('blockedbyclient'); }
                if(u.pathname==='/civic-fixture-seed')return route.fulfill({contentType:'text/html',body:'<!doctype html>'});
                if(u.pathname.endsWith('/api/mp/status'))return route.fulfill({json:{ok:false}});
                return route.continue();
            });
            const page=await context.newPage();
            page.on('pageerror',e=>errors.push(e.message));
            await page.goto(new URL('/civic-fixture-seed',dest).href);
            await page.evaluate(async slot=>{
                localStorage.setItem('SILICON_HEGEMONY_LANGUAGE','zh');
                const open=indexedDB.open('silicon-hegemony-saves',1);
                open.onupgradeneeded=()=>open.result.createObjectStore('slots',{keyPath:'id'});
                const db=await new Promise((done,fail)=>{open.onsuccess=()=>done(open.result);open.onerror=()=>fail(open.error);});
                await new Promise((done,fail)=>{const tx=db.transaction('slots','readwrite');tx.objectStore('slots').put(slot);
                    tx.oncomplete=done;tx.onerror=()=>fail(tx.error);});db.close();
            },fixture.slot);
            await page.addInitScript(()=>{
                window.__siliconHegemonySuspendAiSchedulerForTest=true;
                const observe=()=>{
                    if(typeof window.render_map_to_text==='function') {
                        const s=JSON.parse(window.render_map_to_text()??'{}');
                        window.__peakCivicOffload=Math.max(window.__peakCivicOffload??0,s.renderedMedicalOffloadSigns??0);
                    }
                    requestAnimationFrame(observe);
                };
                requestAnimationFrame(observe);
            });
            await page.goto(dest.href,{waitUntil:'domcontentloaded'});
            await page.getByTestId('load-operation-btn').click({timeout:45000});
            await page.getByTestId('save-slot-slot_1').getByRole('button',{name:/读取|载入|加载|Load/i}).click();
            await page.waitForFunction(()=>window.__siliconHegemonyMapSandboxTools?.read()?.localSimulation?.ready,null,{timeout:35000});
            await page.locator('button[value="pause"]').first().click();
            await page.evaluate(point=>{
                const m=window.__siliconHegemonyMapSandboxTools;
                m.focusPlane(...point); for(let i=0;i<4;i++)m.zoomByPercent(100);
            },fixture.point);
            await page.waitForTimeout(900);
            await page.evaluate(point=>window.__siliconHegemonyMapSandboxTools.focusPlane(...point),fixture.point);
            await page.waitForTimeout(1500);
            await page.waitForFunction(()=>JSON.parse(window.render_map_to_text?.()??'{}').zoomPercent>=900,null,{timeout:15000});
            const read=()=>page.evaluate(()=>JSON.parse(window.render_map_to_text()));
            if(name.startsWith('medical-')) {
                await page.screenshot({path:resolve(OUT,name+'-loaded.png'),clip:{x:450,y:270,width:490,height:335}});
                const twoLocal=fixture.branch==='sealed'&&process.env.CIVIC_DUAL_PERF==='1'
                    ? await independentPausedRead(browser,fixture,page,context):null;
                await page.locator('button[value="2"]').first().click();
                const trace=[];
                const began=Date.now();
                let off=false, opened=false, parked=null, peak=0, model=0, variant=0, handoff=false, complete=false,
                    arrival=false, held=false, first=null;
                while(Date.now()-began<(fixture.branch==='alternate'?55000:30000)) {
                    const row=await page.evaluate(({patient,medic,rear,id,variant,backup})=>{
                        const sim=[...(window.__SILICON_HEGEMONY_BATTLEFIELD_SESSIONS__?.values()??[])].find(s=>s.isLocalWorkerReplica);
                        const car=sim?.convoys.find(c=>c.id===id);
                        const pt=car?.passengerTransfer;
                        const metrics=JSON.parse(window.render_map_to_text?.()??'{}');
                        const handoff=car?.medicalStretcherTransfer;
                        const wound=sim?.medicalWoundsByUnit?.get(patient);
                        return { stage:car?.medicalStage, car:car?.status, p:sim?.embarkedFerryId[patient], m:sim?.embarkedFerryId[medic],
                            rear:rear===null ? -1 : sim?.embarkedFerryId[rear], sec:sim?.simTimeSec,
                            ramp:pt?.ramp?.deployment??handoff?.ramp?.deployment??0, badges:metrics.renderedMedicalOffloadSigns??0,
                            model:metrics.renderedCivicMedicalCoachwork??0, transfer:handoff?.phase, travel:handoff?.travel??0,
                            variant:metrics.renderedCivicMedicalVariants?.[variant]??0,
                            complete:!car?.medicalOffload && wound?.roadTransportId==null,
                            enrolled:Boolean(backup&&wound?.inHospital===backup), queued:sim?.medicalResponders?.get(medic)?.job?.hospitalId,
                            targetClinic:car?.medicalHospitalId,
                            crew:pt?.passengers?.map(k=>k.phase)??[], position:car?[car.x,car.y]:null };
                    },{patient:fixture.patient,medic:fixture.medic,rear:fixture.rear,id:fixture.carId,variant:fixture.variant,backup:fixture.backup});
                    peak=Math.max(peak,row.badges); model=Math.max(model,row.model);variant=Math.max(variant,row.variant);
                    handoff ||= row.transfer === 'sliding';
                    arrival ||= row.enrolled;
                    if(fixture.branch==='sealed' && row.position){
                        first??=row;
                        assert.equal(row.stage,'hold_exit');
                        assert.equal(row.p,fixture.carId);assert.equal(row.m,fixture.carId);
                        assert.equal(row.ramp,0);
                        assert.deepEqual(row.position,first.position);
                        if(row.sec-first.sec>=4 && peak>0 && variant>0){
                            trace.push(first,row);
                            held=true;
                            await page.locator('button[value="pause"]').first().click();
                            await page.screenshot({path:resolve(OUT,name+'-stationary.png'),clip:{x:450,y:250,width:540,height:360}});
                            break;
                        }
                    }

                    if(trace.at(-1)?.stage!==row.stage||trace.at(-1)?.crew?.join(',')!==row.crew.join(',')||trace.at(-1)?.transfer!==row.transfer)trace.push(row);
                    if(row.ramp>=1 && !opened && (fixture.rear===null || row.travel>=4.25)) {
                        opened=true;
                        await page.locator('button[value="pause"]').first().click();
                        if (row.position) await page.evaluate(point=>{const m=window.__siliconHegemonyMapSandboxTools;
                            m.focusPlane(...point);m.zoomByPercent(65);},row.position);
                        await page.waitForTimeout(850);
                        if (row.position) await page.evaluate(point=>window.__siliconHegemonyMapSandboxTools.focusPlane(...point),row.position);
                        await page.waitForTimeout(850);
                        await page.screenshot({path:resolve(OUT,name+'-ramp.png'),clip:{x:450,y:250,width:540,height:360}});
                        await page.locator('button[value="2"]').first().click();
                    }
                    if(row.p===-1 && row.m===-1 && row.rear===-1){
                        off=true;parked=row;complete ||= row.complete;
                        if(complete&&opened&&model>0&&variant>0&&(fixture.rear===null||handoff)
                            &&(fixture.branch==='alternate'?arrival:peak>0))break;
                    }
                    await page.waitForTimeout(100);
                }
                if(fixture.branch==='sealed')assert.ok(held,JSON.stringify({held,trace,peak,variant}));
                else assert.ok(off&&opened&&model>0&&variant>0&&complete&&(fixture.rear===null||handoff)
                    &&(fixture.branch==='alternate'?arrival:peak>0),JSON.stringify({off,opened,peak,model,variant,arrival,handoff,trace,parked}));
                results.push({name,era:fixture.era,branch:fixture.branch,trace,peak,model,variant,off,handoff,complete,arrival,held,
                    heldStock:fixture.heldStock,...(twoLocal?{twoLocal}:null)});
            } else {
                const lane = name==='rail-waiting'?'waiting':'ready';
                await page.waitForFunction(key=>(JSON.parse(window.render_map_to_text?.()??'{}').civicIndustryStates?.[key]??0)>0,
                    lane,{timeout:20000});
                if (lane==='ready') {
                    await page.locator('button[value="4"]').first().click();
                    await page.waitForFunction(()=>(JSON.parse(window.render_map_to_text?.()??'{}').civicIndustryStates?.working??0)>0,
                        null,{timeout:23000});
                    await page.locator('button[value="pause"]').first().click();
                }
                const metrics=await read();
                const site=await page.evaluate(id=>window.__siliconHegemonyMapSandboxTools.getWorldSitesSnapshot()[id],fixture.railId);
                await page.screenshot({path:resolve(OUT,name+'.png')});
                assert.equal(site.status,lane==='ready'?'operational':'constructing');
                assert.equal(site.buildProgress,lane==='ready'?1:.41);
                results.push({name,state:site.status,progress:site.buildProgress,rendered:metrics.civicIndustryStates});
            }
            assert.deepEqual(errors,[]);
            results.at(-1).worker=true;
            results.at(-1).pageErrors=errors;
            results.at(-1).blockedExternalOrigins=[...new Set(external)];
        } finally { await context.close(); }
    }
} finally {
    await browser.close();
    await writeFile(resolve(OUT,'browser-report.json'),JSON.stringify(results,null,2));
}
console.log(JSON.stringify(results,null,2));

