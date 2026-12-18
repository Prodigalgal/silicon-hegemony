import assert from 'node:assert/strict';
import { mkdir,writeFile } from 'node:fs/promises';
import { resolve } from 'node:path';
import { chromium } from 'playwright';
import { openCivicRoadShuttleFixture } from '../../silicon-hegemony-core/tests/fixtures/civicRoadShuttleFixture.mjs';
import { buildSavePayload,buildSaveSummary } from '../../silicon-hegemony-core/src/services/saveGameStorage.js';
const base=new URL(process.env.BASE_URL??'http://127.0.0.1:5410/silicon-hegemony/');
assert.equal(base.hostname,'127.0.0.1');
assert.equal(base.pathname,'/silicon-hegemony/');
const output=resolve(process.argv[2]??'.codex/civic-post-merge/shuttle');
await mkdir(output,{recursive:true});
const browser=await chromium.launch({headless:true,executablePath:process.env.CHROME_PATH??'C:/Program Files/Google/Chrome/Application/chrome.exe',
    args:['--disable-background-timer-throttling','--disable-renderer-backgrounding','--no-sandbox']});
const reports=[];
try{
    for(const [era,label,assist] of [['classical','cart',true],['industrial','steam',false],['modern','road',false],['silicon','silicon',false]]){
        if(process.env.SHUTTLE_ERA&&process.env.SHUTTLE_ERA!==era)continue;
        const fixture=openCivicRoadShuttleFixture(era,assist);
        const {state,origin,dest,route}=fixture;
        const payload=buildSavePayload({state:{game:{game:state}},language:'zh'});
        fixture.dispose();
        const slot={id:'slot_1',name:'居民接驳验收',savedAt:payload.savedAt,summary:buildSaveSummary(payload.game),payloadVersion:payload.payloadVersion,payload};
        const context=await browser.newContext({viewport:{width:1440,height:900},serviceWorkers:'block'});
        const report={era,label,assist,pageErrors:[],consoleErrors:[],samples:[],origin:origin.id,destination:dest.id};
        reports.push(report);
        await context.routeWebSocket('**/*',socket=>socket.close());
        await context.route('**/*',r=>{
            const u=new URL(r.request().url());
            if(u.origin!==base.origin)return r.abort();
            if(u.pathname==='/shuttle-acceptance-seed')return r.fulfill({contentType:'text/html',body:'<!doctype html>'});
            if(u.pathname.includes('/api/'))return r.fulfill({json:{ok:false}});
            return r.continue();
        });
        const allowMain=process.env.SHUTTLE_ALLOW_MAIN==='1';
        const page=await context.newPage();
        page.on('pageerror',e=>report.pageErrors.push(e.message));
        page.on('console',m=>{if((m.type()==='error'||m.text().startsWith('[LocalSimulation]'))&&report.consoleErrors.length<20)report.consoleErrors.push(m.text());});
        await page.addInitScript(()=>{window.__siliconHegemonySuspendAiSchedulerForTest=true;});
        try{
            await page.goto(new URL('/shuttle-acceptance-seed',base).href);
            await page.evaluate(async slot=>{
                localStorage.setItem('SILICON_HEGEMONY_LANGUAGE','zh');
                const db=await new Promise((yes,no)=>{
                    const req=indexedDB.open('silicon-hegemony-saves',1);
                    req.onupgradeneeded=()=>req.result.createObjectStore('slots',{keyPath:'id'});
                    req.onsuccess=()=>yes(req.result);req.onerror=()=>no(req.error);
                });
                await new Promise((yes,no)=>{
                    const tx=db.transaction('slots','readwrite');tx.objectStore('slots').put(slot);
                    tx.oncomplete=yes;tx.onerror=()=>no(tx.error);
                });
                db.close();
            },slot);
            await page.goto(base.href,{waitUntil:'domcontentloaded'});
            await page.getByTestId('load-operation-btn').click({timeout:45000});
            await page.getByTestId('save-slot-slot_1').getByRole('button',{name:/读|载入|Load/i}).click();
            await page.waitForFunction(allow=>{const m=window.__siliconHegemonyMapSandboxTools?.read();return m?.localSimulation?.ready||(allow&&m?.actionClock?.source&&!m?.localSimulation);},allowMain,{timeout:40000});
            const focus=point=>page.evaluate(point=>window.__siliconHegemonyMapSandboxTools.focusPlane(...point),point);
            await focus([origin.planeX,origin.planeY]);
            await page.evaluate(()=>{const m=window.__siliconHegemonyMapSandboxTools;for(let i=0;i<4;i++)m.zoomByPercent(120);});
            await page.waitForTimeout(450);
            await focus([origin.planeX,origin.planeY]);
            await page.waitForTimeout(750);
            const panel=page.getByTestId('civic-shuttle-dispatch');
            for(const [dx,dy] of [[0,0],[0,-12],[-12,0],[12,0],[0,12],[0,-25],[0,23]]){
                if(await panel.isVisible())break;
                const bound=await page.locator('canvas').first().boundingBox();
                await page.mouse.click(bound.x+bound.width/2+dx,bound.y+bound.height/2+dy);
                await page.waitForTimeout(140);
            }
            await panel.waitFor({timeout:5000});
            await panel.getByRole('combobox').selectOption(dest.id);
            if(assist)await panel.getByRole('checkbox').check();
            await panel.getByTestId('civic-shuttle-send').press('Enter');
            await panel.getByTestId('civic-shuttle-receipt').getByText(/已安排接驳/).waitFor({timeout:7000});
            await page.getByRole('button',{name:'1x',exact:true}).click();
            await focus(route.home);
            await page.waitForFunction(variant=>{
                const m=window.__siliconHegemonyMapSandboxTools?.read()?.renderedCivicShuttles;
                return Boolean(m?.[variant]&&m.ramps);
            },label,{timeout:19000});
            await page.screenshot({path:resolve(output,era+'-boarding.png'),clip:{x:650,y:225,width:730,height:455}});
            await page.getByRole('button',{name:'4x',exact:true}).click();
            for(let i=0;i<50;i++){
                const row=await page.evaluate(()=>{
                    const tools=window.__siliconHegemonyMapSandboxTools;
                    const m=tools?.read();
                    const sim=[...(window.__SILICON_HEGEMONY_BATTLEFIELD_SESSIONS__?.values()??[])].find(v=>v.isLocalWorkerReplica||v.societyStats?._civicShuttleService);
                    const s=sim?.societyStats?._civicShuttleService;
                    const c=s?.active?.[0]??sim?.civicShuttleFrame?.rows?.[0];
                    const receipt=s?.history?.at(-1)??tools?.getBattlefieldSummary()?.civicShuttles?.find(r=>r.phase==='completed');
                    return {clock:m?.actionClock?.source,view:m?.renderedCivicShuttles,sec:sim?.simTimeSec,phase:c?.shuttlePhase??receipt?.phase,
                        people:c?.carriedUnitCount??receipt?.count,receipt:receipt??null};
                });
                if(report.samples.at(-1)?.phase!==row.phase)report.samples.push(row);
                if(row.receipt?.phase==='completed'){
                    assert.equal(row.receipt.arrivedAsPlanned,true);
                    assert.equal(row.receipt.count,2);
                    assert.equal(row.receipt.paid,era==='classical'?0:1);
                    assert.ok(row.clock==='worker'||(allowMain&&row.clock),row.clock);
                    report.clock=row.clock;
                    report.completed=row.receipt;
                    break;
                }
                await page.waitForTimeout(700);
            }
            assert.ok(report.completed,'No successful passenger receipt');
            assert.deepEqual(report.pageErrors,[]);
        } catch(error) {
            report.failure=String(error);
            report.localSimulation=await page.evaluate(()=>window.__siliconHegemonyMapSandboxTools?.read()?.localSimulation??null).catch(()=>null);
            await page.screenshot({path:resolve(output,era+'-failure.png')}).catch(()=>{});
        }finally{await context.close();}
    }
}finally{
    await browser.close();
    await writeFile(resolve(output,'browser-shuttle.json'),JSON.stringify(reports,null,2));
}
assert.ok(reports.length&&reports.every(r=>r.completed),JSON.stringify(reports));
console.log(JSON.stringify(reports.map(r=>({era:r.era,completed:r.completed,stages:r.samples.map(s=>s.phase)})),null,2));