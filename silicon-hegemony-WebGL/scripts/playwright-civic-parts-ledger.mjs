import assert from 'node:assert/strict';
import { mkdir,writeFile } from 'node:fs/promises';
import { resolve } from 'node:path';
import { chromium } from 'playwright';
import { RealtimeSimulationEngine } from '../../silicon-hegemony-core/src/engine/RealtimeSimulationEngine.js';
import { buildProceduralCampaignGameState } from '../../silicon-hegemony-core/src/game/campaignMap/campaignGameInitializer.js';
import { findNonOverlappingSiteSpot } from '../../silicon-hegemony-core/src/game/sovereignty/worldSites.js';
import { ownsRegionPoint } from '../../silicon-hegemony-core/src/game/battlefield/autonomy/strategicWorksites.js';
import { buildSavePayload,buildSaveSummary } from '../../silicon-hegemony-core/src/services/saveGameStorage.js';
import { disposeBattlefieldSimulation } from '../../silicon-hegemony-core/src/game/battlefield/battlefieldRegistry.js';

const base=new URL(process.env.BASE_URL??'http://127.0.0.1:5423/silicon-hegemony/');
assert.equal(base.hostname,'127.0.0.1');
assert.equal(base.pathname,'/silicon-hegemony/');
const dir=resolve(process.argv[2]??'.codex/civic-p0-p1/browser-ledger');
await mkdir(dir,{recursive:true});
const cases=[];
const openState=(hasParts,cityReserve)=>{
    const F='faction_1';
    const state=new RealtimeSimulationEngine().initializeState(buildProceduralCampaignGameState(
        [{name:'Mill District',isHuman:true},{name:'River'}],
        {pixelSandbox:true,startingEra:'silicon',frontierFounding:false,regionCount:48,
            archetype:'coastal_rim',mapSeed:'LEGACY-ROTATION-AUDIT'}));
    state.aiControls={worldAutonomyEnabled:false,localFactionPlannerEnabled:false,llmStrategyEnabled:false};
    state.factions[F].technology.completed=['modular_city_services'];
    const city=Object.values(state.worldSites.byId).find(s=>s.kind==='city'&&s.ownerFactionId===F);
    const region=city.regionId;
    const spot=findNonOverlappingSiteSpot(state,{kind:'granary',factionId:F,existingSites:Object.values(state.worldSites.byId),
        desiredX:city.planeX,desiredY:city.planeY,maxRingWorld:14,acceptSpot:(x,y)=>ownsRegionPoint(state,F,region,x,y)});
    assert.ok(spot);
    const granary=state.worldSites.byId['civic-ledger-fixture-granary']={id:'civic-ledger-fixture-granary',kind:'granary',regionId:region,
        ownerFactionId:F,planeX:spot[0],planeY:spot[1],status:'operational',level:1,eraTier:4,hp:100,maxHp:100,buildProgress:1};
    assert.equal(granary.status,'operational');
    if(cityReserve) delete state.worldSites.byId[granary.id];
    state.worldSites.structureRevision++;
    const town=state.totalWarSandbox.settlements.byId['settlement:'+region];
    if(cityReserve)town.population=3_000_000;
    Object.assign(town.storage,{food:cityReserve?0:20,grain:100,power:70,machine_parts:hasParts?4:0});
    const payload=buildSavePayload({state:{game:{game:state}},language:'zh'});
    disposeBattlefieldSimulation(state.battlefieldSessionId);
    return {city,region,slot:{id:'slot_1',name:'备件磨粮验收',savedAt:payload.savedAt,payloadVersion:payload.payloadVersion,
        summary:buildSaveSummary(payload.game),payload}};
};
const browser=await chromium.launch({headless:true,executablePath:process.env.CHROME_PATH??'C:/Program Files/Google/Chrome/Application/chrome.exe'});
try{
    const matrix=[{caseId:'waiting',hasParts:false,cityReserve:false},{caseId:'staffed',hasParts:true,cityReserve:false},
        ...(process.env.CIVIC_LEDGER_INCLUDE_RESERVE==='1'?[{caseId:'reserve',hasParts:true,cityReserve:true}]:[])];
    for(const {caseId,hasParts,cityReserve} of matrix){
        if(process.env.CIVIC_LEDGER_CASE&&process.env.CIVIC_LEDGER_CASE!==caseId)continue;
        const {city,region,slot}=openState(hasParts,cityReserve);
        const context=await browser.newContext({viewport:{width:1440,height:900},serviceWorkers:'block'});
        const log={caseId,hasParts,cityReserve,region,errors:[],worker:[],fixture:'Only the starting stock differs. No later inventory injection.'};
        cases.push(log);
        try{
            await context.routeWebSocket('**/*',s=>s.close());
            await context.route('**/*',r=>{
                const u=new URL(r.request().url());
                if(u.origin!==base.origin)return r.abort();
                if(u.pathname==='/civilian-milling-fixture-seed')return r.fulfill({contentType:'text/html',body:'<!doctype html>'});
                if(u.pathname.includes('/api/'))return r.fulfill({json:{ok:false}});
                return r.continue();
            });
            await context.addInitScript(()=>{
                window.__siliconHegemonySuspendAiSchedulerForTest=true;
                const WorkerClass=window.Worker;
                window.Worker=new Proxy(WorkerClass,{construct(C,args,newTarget){
                    const worker=Reflect.construct(C,args,newTarget);
                    worker.addEventListener('message',({data:d})=>{
                        if(d?.type==='commit'&&d.values?.totalWarSandbox?.economy?.bySettlementId)
                            window.civicLedgerLastCommit=d.values.totalWarSandbox.economy.bySettlementId;
                    });
                    return worker;
                }});
            });
            const page=await context.newPage();
            page.on('pageerror',e=>log.errors.push(e.message));
            page.on('worker',w=>log.worker.push(new URL(w.url()).pathname));
            await page.goto(new URL('/civilian-milling-fixture-seed',base).href);
            await page.evaluate(async entry=>{
                localStorage.setItem('SILICON_HEGEMONY_LANGUAGE','zh');
                const db=await new Promise((ok,no)=>{const req=indexedDB.open('silicon-hegemony-saves',1);
                    req.onupgradeneeded=()=>req.result.createObjectStore('slots',{keyPath:'id'});
                    req.onsuccess=()=>ok(req.result);req.onerror=()=>no(req.error);});
                await new Promise((ok,no)=>{const tx=db.transaction('slots','readwrite');tx.objectStore('slots').put(entry);
                    tx.oncomplete=ok;tx.onerror=()=>no(tx.error);});
                db.close();
            },slot);
            await page.goto(base.href,{waitUntil:'domcontentloaded'});
            await page.getByTestId('load-operation-btn').click({timeout:45000});
            await page.getByTestId('save-slot-slot_1').getByRole('button',{name:/读|载入|Load/i}).click();
            await page.waitForFunction(()=>window.__siliconHegemonyMapSandboxTools?.read()?.localSimulation?.ready,null,{timeout:45000});
            await page.getByRole('button',{name:'4x',exact:true}).click();
            await page.waitForFunction(({id,cityReserve})=>window.civicLedgerLastCommit?.[id]?.productionLines?.lines
                ?.some(l=>l.type==='food_processing'&&l.civicGranary&&(!cityReserve||l.civicGranary.cityReserve===1)),
            {id:'settlement:'+region,cityReserve},{timeout:34000});
            await page.locator('button[value="pause"]').first().click();
            await page.getByTestId('paused-banner').waitFor();
            await page.evaluate(point=>{
                const m=window.__siliconHegemonyMapSandboxTools;
                m.focusPlane(...point);for(let i=0;i<4;i++)m.zoomByPercent(115);
            },[city.planeX,city.planeY]);
            await page.waitForTimeout(850);
            await page.evaluate(point=>window.__siliconHegemonyMapSandboxTools.focusPlane(...point),[city.planeX,city.planeY]);
            await page.waitForTimeout(800);
            const bound=await page.locator('canvas').first().boundingBox();
            const regionPanel=page.getByTestId('regional-production-dispatch');
            for(const [x,y]of [[0,0],[0,-15],[-15,0],[15,0],[0,13],[0,-30]]){
                if(await regionPanel.isVisible())break;
                await page.mouse.click(bound.x+bound.width/2+x,bound.y+bound.height/2+y);
                await page.waitForTimeout(160);
            }
            await regionPanel.waitFor({timeout:6000});
            await regionPanel.locator('summary').press('Enter');
            const line=page.getByTestId('civic-granary-machinery');
            await line.waitFor({timeout:7000});
            log.text=await line.textContent();
            log.clock=await page.evaluate(()=>window.__siliconHegemonyMapSandboxTools.read().actionClock.source);
            log.summary=await page.evaluate(id=>{
                const latest=window.civicLedgerLastCommit[id];
                const shift=latest.productionLines.lines.find(l=>l.type==='food_processing').civicGranary;
                return {shift,partsBefore:latest.stockpileBefore.machine_parts,partsAfter:latest.stockpileAfter.machine_parts};
            },'settlement:'+region);
            if(hasParts){
                assert.match(log.text,/实耗/);
                assert.ok(log.summary.shift.food>0&&log.summary.shift.parts>0);
                if(cityReserve)assert.equal(log.summary.shift.cityReserve,1);
                assert.ok(Math.abs(log.summary.partsBefore-log.summary.partsAfter-log.summary.shift.parts)<.015);
            }else{
                assert.match(log.text,/未开额外磨粮班/);
                assert.equal(log.summary.shift.food,0);assert.equal(log.summary.partsAfter,0);
            }
            assert.equal(log.clock,'worker');
            assert.deepEqual(log.errors,[]);
            await line.screenshot({path:resolve(dir,caseId+'-mill-cycle.png')});
            log.pass=true;
        }catch(error){log.failure=String(error);}
        finally{await context.close();}
    }
}finally{
    await browser.close();
    await writeFile(resolve(dir,'worker-parts-ledger.json'),JSON.stringify(cases,null,2));
}
assert.ok(cases.length&&cases.every(x=>x.pass),JSON.stringify(cases));
console.log(JSON.stringify(cases,null,2));