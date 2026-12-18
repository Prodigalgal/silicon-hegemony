// Run against this worktree's static export only. No real saves, accounts or endpoints.
import assert from 'node:assert/strict';
import { createServer } from 'node:http';
import { readFile } from 'node:fs/promises';
import { extname, resolve, sep } from 'node:path';
import { chromium } from 'playwright';
import { RealtimeSimulationEngine } from '../../silicon-hegemony-core/src/engine/RealtimeSimulationEngine.js';
import { buildProceduralCampaignGameState } from '../../silicon-hegemony-core/src/game/campaignMap/campaignGameInitializer.js';
import { buildSavePayload, buildSaveSummary } from '../../silicon-hegemony-core/src/services/saveGameStorage.js';

const root=resolve('out'), base='/silicon-hegemony';
const mime={'.html':'text/html','.js':'application/javascript','.css':'text/css','.wasm':'application/wasm',
    '.json':'application/json','.png':'image/png','.svg':'image/svg+xml','.webp':'image/webp','.woff2':'font/woff2'};
await readFile(resolve(root,'index.html')); // fail before opening anything if not built
const server=createServer(async (req,res)=>{
    try {
        const url=new URL(req.url,'http://localhost');
        if (url.pathname==='/fixture') {res.writeHead(200,{'Content-Type':'text/html'});res.end('<!doctype html>');return;}
        if(!url.pathname.startsWith(base+'/')){res.writeHead(404);res.end();return;}
        const tail=decodeURIComponent(url.pathname.slice(base.length+1)) || 'index.html';
        const path=resolve(root,tail);
        if(!path.startsWith(root+sep)){res.writeHead(403);res.end();return;}
        const data=await readFile(path);res.writeHead(200,{'Content-Type':mime[extname(path)]??'application/octet-stream'});res.end(data);
    }catch{res.writeHead(404);res.end();}
});
await new Promise(done=>server.listen(0,'127.0.0.1',done));
const origin='http://127.0.0.1:'+server.address().port;
let browser;
try{
    browser=await chromium.launch({headless:true, ...(process.env.CHROME_PATH?{executablePath:process.env.CHROME_PATH}:{}),
        args:['--enable-unsafe-swiftshader','--use-angle=swiftshader','--enable-webgl']});
    for(const [era,lang] of [['industrial','en'],['modern','zh']]){
        const game=new RealtimeSimulationEngine().initializeState(buildProceduralCampaignGameState([
            {name:'Local',isHuman:true},{name:'Neighbor',isHuman:false}],{pixelSandbox:true,
            startingEra:era,frontierFounding:false,regionCount:48,archetype:'coastal_rim',mapSeed:'MAP-SMOKE-ITEM'}));
        game.aiControls={worldAutonomyEnabled:false,localFactionPlannerEnabled:false,llmStrategyEnabled:false};
        // Seed incomplete progress, not a completion flag: the real research order and a live economy tick must finish it.
        if(era==='modern')game.factions.faction_1.technology.progressByTechnologyId.smoke_projection=89;
        const payload=buildSavePayload({state:{game:{game}},language:lang});
        const slot={id:'slot_1',name:'Map fixture',savedAt:payload.savedAt,summary:buildSaveSummary(payload.game),payloadVersion:payload.payloadVersion,payload};
        const context=await browser.newContext({viewport:{width:1440,height:900},reducedMotion:'reduce',serviceWorkers:'block'});
        try{
            await context.route('**/*',r=>new URL(r.request().url()).origin===origin?r.continue():r.abort());
            await context.routeWebSocket('**/*',ws=>ws.close());
            const page=await context.newPage();const errors=[];
            page.on('pageerror',e=>errors.push(e.message));
            await page.goto(origin+'/fixture');
            await page.evaluate(async ({slot,lang})=>{
                localStorage.setItem('SILICON_HEGEMONY_LANGUAGE',lang);
                const op=indexedDB.open('silicon-hegemony-saves',1);
                op.onupgradeneeded=()=>op.result.createObjectStore('slots',{keyPath:'id'});
                const db=await new Promise((ok,fail)=>{op.onsuccess=()=>ok(op.result);op.onerror=()=>fail(op.error);});
                await new Promise((ok,fail)=>{const tx=db.transaction('slots','readwrite');tx.objectStore('slots').put(slot);
                    tx.oncomplete=ok;tx.onerror=()=>fail(tx.error);});db.close();
            },{slot,lang});
            await page.addInitScript(()=>{
                window.__siliconHegemonySuspendAiSchedulerForTest=true;
                const fills=new WeakSet(), add=CanvasGradient.prototype.addColorStop, paint=CanvasRenderingContext2D.prototype.fillRect;
                CanvasGradient.prototype.addColorStop=function(at,color){if(at===0 && color==='#c6ced5')fills.add(this);return add.call(this,at,color);};
                CanvasRenderingContext2D.prototype.fillRect=function(...args){
                    const rv=paint.apply(this,args);
                    if(fills.has(this.fillStyle)){
                        const m=this.getTransform();
                        if (m.e>=0 && m.f>=0 && m.e<this.canvas.width && m.f<this.canvas.height) window.__observedSmokePaint=true;
                    }return rv;
                };
            });
            await page.goto(origin+base+'/');
            const id=name=>page.getByTestId(name), tab=async name=>{
                const button=id('rail-tab-'+name); if(await button.getAttribute('aria-pressed')!=='true')await button.click();
            };
            await id('load-operation-btn').click({timeout:45000});
            await id('save-slot-slot_1').getByRole('button',{name:/Load|读取|载入|加载/}).click();
            await page.waitForFunction(()=>window.__siliconHegemonyMapSandboxTools?.read()?.localSimulation?.ready,null,{timeout:45000});
            await tab('command');assert(await id('map-smoke-item-use').isDisabled());
            assert.match(await id('map-smoke-item-state').textContent(),era==='modern'?/研发/:/Modern/);
            await tab('overview');await id('hud-jump-full-tech').click();
            await id('full-tech-node-smoke_projection').click();
            if(era==='industrial'){
                assert.match(await id('full-tech-lock-smoke_projection-era_locked').textContent(),/Modern/);
                assert.equal(await id('full-tech-start-smoke_projection').count(),0);
            }else{
                await id('full-tech-start-smoke_projection').click();
                await tab('command');await page.locator('button[value="4"]').first().click();
                await id('map-smoke-region').waitFor({timeout:45000});
                await page.locator('button[value="pause"]').first().click();
                await id('map-smoke-region').selectOption({index:1});
                const use=id('map-smoke-item-use');assert(await use.isEnabled());await use.click();
                await page.waitForFunction(()=>document.querySelector('[data-testid="map-smoke-item-state"]')?.textContent.includes('补充中'));
                await page.waitForFunction(()=>window.__observedSmokePaint===true,null,{timeout:10000});
                assert(await use.isDisabled());
                console.log('Modern zh: live research completion, region selection, use, in-viewport reduced-motion canvas paint and charge lock.');
            }
            assert.deepEqual(errors,[]);console.log(era,lang,'PASS');
        }finally{await context.close();}
    }
}finally{await browser?.close();await new Promise(done=>server.close(done));}
