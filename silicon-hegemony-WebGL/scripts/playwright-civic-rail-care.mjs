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
function careScene(assisted) {
    const {state,city,sim}=make('modern');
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
            const ramp=getRoadPassengerRamp(state,car);
            assert.ok(ramp);
            site('fixture:kiosk','material_warehouse',ramp.shore);
            hospital.decommission={draining:true};
            state.worldSites.structureRevision++;
            closed=true;
        }
        if(car.medicalStage==='seek_exit') {
            assert.equal(sim.embarkedFerryId[patient],car.id);
            assert.equal(getMedicalWound(sim,patient).roadTransportId,car.id);
            const heldStock={fuel:stock().fuel,food:stock().food,medicine:stock().medicine};
            assert.deepEqual(heldStock,{fuel:9,food:40,medicine:40});
            return {slot:save(state,'民用接驳中断'),point:[car.x,car.y], patient, medic, rear, carId:car.id,heldStock};
        }
    }
    throw Error('medical egress fixture was not reached');
}
const ready = railScene(false), pausedRail=railScene(true), care=careScene(false), stretcher=careScene(true);
const browser=await chromium.launch({headless:true,executablePath:chrome,
    args:['--enable-webgl','--ignore-gpu-blocklist','--disable-dev-shm-usage']});
const results=[];
try {
    for(const [name,fixture] of [['rail-ready',ready],['rail-waiting',pausedRail],['medical-egress',care],['medical-stretcher',stretcher]]) {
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
                await page.screenshot({path:resolve(OUT,name+'-loaded.png')});
                await page.locator('button[value="2"]').first().click();
                const trace=[];
                const began=Date.now(); let off=false, opened=false, parked=null, peak=0, model=0, handoff=false;
                while(Date.now()-began<30000) {
                    const row=await page.evaluate(({patient,medic,rear,id})=>{
                        const sim=[...(window.__SILICON_HEGEMONY_BATTLEFIELD_SESSIONS__?.values()??[])].find(s=>s.isLocalWorkerReplica);
                        const car=sim?.convoys.find(c=>c.id===id);
                        const pt=car?.passengerTransfer;
                        const metrics=JSON.parse(window.render_map_to_text?.()??'{}');
                        const handoff=car?.medicalStretcherTransfer;
                        return { stage:car?.medicalStage, car:car?.status, p:sim?.embarkedFerryId[patient], m:sim?.embarkedFerryId[medic],
                            rear:rear===null ? -1 : sim?.embarkedFerryId[rear], sec:sim?.simTimeSec,
                            ramp:pt?.ramp?.deployment??handoff?.ramp?.deployment??0, badges:metrics.renderedMedicalOffloadSigns??0,
                            model:metrics.renderedCivicMedicalCoachwork??0, transfer:handoff?.phase,
                            crew:pt?.passengers?.map(k=>k.phase)??[], position:car?[car.x,car.y]:null };
                    },{patient:fixture.patient,medic:fixture.medic,rear:fixture.rear,id:fixture.carId});
                    peak=Math.max(peak,row.badges); model=Math.max(model,row.model);
                    handoff ||= row.transfer === 'sliding';
                    if(trace.at(-1)?.stage!==row.stage||trace.at(-1)?.crew?.join(',')!==row.crew.join(',')||trace.at(-1)?.transfer!==row.transfer)trace.push(row);
                    if(row.ramp>=1 && !opened) {
                        opened=true;
                        await page.locator('button[value="pause"]').first().click();
                        if (row.position) await page.evaluate(point=>window.__siliconHegemonyMapSandboxTools.focusPlane(...point),row.position);
                        await page.waitForTimeout(950);
                        await page.screenshot({path:resolve(OUT,name+'-ramp.png')});
                        await page.locator('button[value="2"]').first().click();
                    }
                    if(row.p===-1 && row.m===-1 && row.rear===-1){ off=true; parked=row; if(opened&&peak>0&&model>0 && (fixture.rear===null||handoff))break; }
                    await page.waitForTimeout(100);
                }
                assert.ok(off&&opened&&peak>0&&model>0&&(fixture.rear===null||handoff),JSON.stringify({off,opened,peak,model,handoff,trace,parked}));
                results.push({name,trace,peak,model,off,handoff,heldStock:fixture.heldStock});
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

