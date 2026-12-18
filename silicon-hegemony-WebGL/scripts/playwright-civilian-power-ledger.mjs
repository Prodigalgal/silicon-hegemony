// Real Pixel Sandbox Worker, seeded physical loads, no direct tick/stock writes after loading.
import assert from 'node:assert/strict';
import { existsSync,readdirSync } from 'node:fs';
import { mkdir,writeFile } from 'node:fs/promises';
import { resolve } from 'node:path';
import { RealtimeSimulationEngine } from '../../silicon-hegemony-core/src/engine/RealtimeSimulationEngine.js';
import { buildProceduralCampaignGameState } from '../../silicon-hegemony-core/src/game/campaignMap/campaignGameInitializer.js';
import { hasClearLandLine } from '../../silicon-hegemony-core/src/game/battlefield/continuousPathfinding.js';
import { buildSavePayload,buildSaveSummary } from '../../silicon-hegemony-core/src/services/saveGameStorage.js';

const base=new URL(process.env.BASE_URL??'http://127.0.0.1:4316/silicon-hegemony');
assert.equal(base.hostname,'127.0.0.1');
const out=resolve(process.argv[2]??'.codex/p1-electric'), fid='faction_1';
const state=new RealtimeSimulationEngine().initializeState(buildProceduralCampaignGameState(
    [{name:'Haven',isHuman:true},{name:'Orchard',isHuman:false}],
    {pixelSandbox:true,startingEra:'silicon',frontierFounding:false,regionCount:48,archetype:'coastal_rim',mapSeed:'LEGACY-ROTATION-AUDIT'}));
state.aiControls={worldAutonomyEnabled:false,localFactionPlannerEnabled:false,llmStrategyEnabled:false};
state.factions[fid].technology.completed=['smart_grid'];
const cities=Object.values(state.worldSites.byId).filter(s=>s.kind==='city'&&s.ownerFactionId===fid);
const connected=(a,b)=>a!==b&&state.campaignMap.adjacencyById[a.regionId]?.includes(b.regionId)
    &&hasClearLandLine(state.campaignMap,a.planeX,a.planeY,b.planeX,b.planeY,0);
const donor=cities.find(a=>cities.some(b=>connected(a,b)));
const receiver=cities.find(b=>connected(donor,b));
assert.ok(donor&&receiver,'Existing same-owner dry power link required');
donor.level=receiver.level=2;
const world=state.totalWarSandbox;
const town=s=>world.settlements.byId[world.settlements.byTerritoryId[s.regionId]];
for(const city of cities){
    Object.assign(town(city).storage,{power:140,fuel:0,coal:0,food:60,medicine:30,grain:0});
}
const source=town(donor),load=town(receiver);
Object.assign(source.storage,{power:75,coal:60,industrial_materials:50});
Object.assign(load.storage,{power:0,coal:0,fuel:0,ore:120,metal:20,chips:20,compute:0,industrial_materials:0,logs:0});
load.population=0;
load.industry={power:0,civilian:1.1,data:1,chip:0,logistics:0,military:0};
const extraSite=(city,id,kind,level,mode=null)=>({
    ...city,id,kind,level,eraTier:4,hp:150,maxHp:150,status:'operational',isCapital:false,
    planeX:city.planeX+.005,planeY:city.planeY+.004,...(mode?{civilDispatch:{mode,revision:0}}:{})});
state.worldSites.byId['fixture-generator']=extraSite(donor,'fixture-generator','power_plant',2);
state.worldSites.byId['fixture-server']=extraSite(receiver,'fixture-server','server_node',1);
state.worldSites.byId['fixture-smelter']=extraSite(receiver,'fixture-smelter','smelter',5,'priority');
state.worldSites.structureRevision=(state.worldSites.structureRevision??0)+1;
// Force the first dispatch forecast to come from a real simulated economic tick, not a staged shortage object.
world.economy.bySettlementId={};
world.economy.byFactionId={};
world.economy.lastTickAtMs=null;
const payload=buildSavePayload({state:{game:{game:state}},language:'zh'});
const slot={id:'slot_1',name:'P1 民用电力台账',savedAt:payload.savedAt,summary:buildSaveSummary(payload.game),payloadVersion:payload.payloadVersion,payload};
if(process.argv.includes('--fixture-only')) { console.log(JSON.stringify({donor:donor.regionId,receiver:receiver.regionId,stock:load.storage.power}));process.exit(0); }

const folders=['node_modules/playwright-core/.local-browsers','../silicon-hegemony/node_modules/playwright-core/.local-browsers'];
const chrome=process.env.CHROME_PATH??folders.filter(existsSync).flatMap(folder=>readdirSync(folder).map(dir=>
    resolve(folder,dir,dir.startsWith('chromium_headless_shell-')?'chrome-headless-shell-win64/chrome-headless-shell.exe':'chrome-win64/chrome.exe'))).find(existsSync);
if(!chrome)process.env.PLAYWRIGHT_BROWSERS_PATH='0';
const {chromium}=await import('playwright');
const browser=await chromium.launch({headless:true,...(chrome?{executablePath:chrome}:{}),
    args:process.env.P1_REAL_GPU==='1'?['--enable-gpu','--use-angle=d3d11']:['--enable-unsafe-swiftshader','--use-angle=swiftshader','--enable-webgl','--ignore-gpu-blocklist']});
await mkdir(out,{recursive:true});
const results={setup:{donor:donor.regionId,receiver:receiver.regionId,initialPower:load.storage.power,
    researchSeeded:'smart_grid',naturalEconomy:true},workers:[],samples:[],pageErrors:[],modelAttempts:[],probeGets:[]};
let phase='startup';
const context=await browser.newContext({viewport:{width:1180,height:740},serviceWorkers:'block',reducedMotion:'reduce'});
const page=await context.newPage();
try {
    await context.routeWebSocket('**/*',ws=>ws.close());
    await context.route('**/*',route=>{
        const uri=new URL(route.request().url());
        if(uri.origin===base.origin&&uri.pathname==='/p1-ephemeral-fixture')return route.fulfill({contentType:'text/html',body:'<!doctype html>'});
        if(/(?:api\/llm|openai\.com|anthropic\.com|generativelanguage|\/chat\/completions)/i.test(uri.href)){
            const method=route.request().method();const row={phase,method,path:uri.pathname};
            if(uri.origin===base.origin&&method==='GET'&&phase==='startup')results.probeGets.push(row);
            else results.modelAttempts.push(row);
            return route.abort('blockedbyclient');
        }
        return uri.origin!==base.origin||uri.pathname.includes('/api/') ?route.abort('blockedbyclient'):route.continue();
    });
    page.on('worker',w=>results.workers.push(new URL(w.url()).pathname));
    page.on('pageerror',e=>results.pageErrors.push(String(e)));
    await page.goto(new URL('/p1-ephemeral-fixture',base).href);
    await page.evaluate(async slot=>{
        localStorage.setItem('SILICON_HEGEMONY_LANGUAGE','zh');
        const db=await new Promise((ok,err)=>{const q=indexedDB.open('silicon-hegemony-saves',1);q.onupgradeneeded=()=>q.result.createObjectStore('slots',{keyPath:'id'});
            q.onsuccess=()=>ok(q.result);q.onerror=err;});
        await new Promise((ok,err)=>{const t=db.transaction('slots','readwrite');t.objectStore('slots').put(slot);t.oncomplete=ok;t.onerror=err;});
        db.close();
    },slot);
    await page.goto(base.href,{waitUntil:'domcontentloaded'});
    await page.getByTestId('load-operation-btn').click({timeout:45000});
    await page.getByTestId('save-slot-slot_1').getByRole('button',{name:/读取|载入|加载|Load/}).click();
    await page.getByTestId('paused-banner').waitFor();
    await page.waitForFunction(()=>window.__siliconHegemonyMapSandboxTools?.read?.()?.localSimulation?.ready===true,null,{timeout:35000});
    phase='live';
    const wall=Date.now();
    let previous=0;
    for(let k=2;k<=5;k++){
        await page.getByRole('button',{name:'4x',exact:true}).click();
        await page.waitForFunction(ms=>JSON.parse(window.render_game_to_text()).economySummary.lastTickAtMs>ms,previous,{timeout:40000});
        await page.locator('button[value="pause"]').click();
        await page.getByTestId('paused-banner').waitFor({timeout:12000});
        assert.equal(await page.evaluate(()=>window.__siliconHegemonyMapSandboxTools.read().actionClock.source),'worker');
        await page.getByTestId('open-settings-btn').click();
        await page.getByTestId('settings-drawer').getByRole('button',{name:/保存游戏|保存存档|Save Game/i}).first().click();
        const slotId='slot_'+k;
        await page.getByTestId('save-slot-'+slotId).getByRole('button',{name:/保存|Save/i,exact:true}).click();
        const checkpoint=await page.waitForFunction(({slotId,regions,previous})=>new Promise(resolve=>{
            const r=indexedDB.open('silicon-hegemony-saves',1);r.onerror=()=>resolve(false);
            r.onsuccess=()=>{const req=r.result.transaction('slots','readonly').objectStore('slots').get(slotId);
                req.onerror=()=>resolve(false);req.onsuccess=()=>{
                    const save=req.result?.payload;
                    r.result.close();
                    const e=save?.game?.totalWarSandbox?.economy;
                    if(!(e?.lastTickAtMs>previous)||!save.battlefield?.state)return resolve(false);
                    const t=save.game.totalWarSandbox.settlements;
                    const rows=regions.map(id=>{
                        const x=e.bySettlementId[t.byTerritoryId[id]];
                        const power=x.productionLines.lines.filter(l=>['power_grid','civic_power_plant','metal_smelting','data_center'].includes(l.type));
                        const grid=x.civilianGrid??{};
                        return {regionId:id,openingAfterDispatch:x.stockpileBefore.power,
                            production:x.production.power,demand:x.demand.power,consumed:x.consumed.power,
                            shortage:x.shortages.power?.amount??0,closing:x.stockpileAfter.power,storedLoss:x.storageLosses.power??null,
                            grid,lines:power.map(l=>({type:l.type,power:l.output.power,powerUsed:l.inputConsumed.power,
                                coalUsed:l.inputConsumed.coal,fuelUsed:l.inputConsumed.fuel,metal:l.output.metal,compute:l.output.compute}))};
                    });
                    resolve({tick:e.lastTickAtMs,simulation:save.game.simulationTimeMs,step:save.battlefield.state.stepCount,rows});
                };};
        }),{slotId,regions:[donor.regionId,receiver.regionId],previous},{timeout:35000});
        const row=await checkpoint.jsonValue();row.wallMs=Date.now()-wall;
        results.samples.push(row);previous=row.tick;
        console.log(JSON.stringify(row));
        await page.keyboard.press('Escape');
        await page.getByTestId('settings-drawer').waitFor({state:'hidden',timeout:6000}).catch(async()=>{
            await page.keyboard.press('Escape');
            await page.getByTestId('settings-drawer').waitFor({state:'hidden',timeout:8000});
        });
    }
    const [initial,...rest]=results.samples;
    assert.equal(initial.rows[1].grid.imported??0,0);
    assert.ok(initial.rows[1].shortage>0,'First real load cycle should be short before the grid has a demand forecast');
    for (const [index,{tick,rows:[from,to]}] of rest.entries()) {
        const prior=results.samples[index];
        assert.equal(tick-prior.tick,10000,'Expected consecutive real economy cycles');
        assert.ok((to.grid.imported??0)>0,'Expected ongoing physical grid receipts');
        const sent=from.grid.links?.find(l=>l.regionId===receiver.regionId&&l.sent>0);
        const received=to.grid.links?.find(l=>l.regionId===donor.regionId&&l.received>0);
        assert.ok(sent&&received,'Receipt must match same real generating city');
        assert.ok(Math.abs(sent.sent-sent.loss-received.received)<0.002);
        assert.ok(to.openingAfterDispatch>=to.grid.imported-0.011);
        assert.ok(Math.abs(prior.rows[0].closing+(from.grid.imported??0)-(from.grid.exported??0)-from.openingAfterDispatch)<0.02,
            'Actual sender stock was not debited exactly once');
        assert.ok(Math.abs(prior.rows[1].closing+(to.grid.imported??0)-(to.grid.exported??0)-to.openingAfterDispatch)<0.02,
            'Receiver used the real import receipt exactly once');
        assert.ok(from.lines.some(x=>x.type==='civic_power_plant'&&x.power>0&&x.coalUsed>0));
        assert.ok(to.consumed>initial.rows[1].consumed,'Imported power should power actual loads');
        const available=to.openingAfterDispatch+to.production;
        assert.ok(to.consumed<=available+0.02,'No phantom consumption');
        const accounted=to.consumed+to.closing+(to.storedLoss?.decay??0)+(to.storedLoss?.overflow??0);
        assert.ok(Math.abs(available-accounted)<0.03,'Closing stock must reconcile to consumed + losses');
    }
    assert.ok(rest.every(s=>s.rows[1].shortage<initial.rows[1].shortage));
    assert.ok(results.workers.some(url=>url.includes('/_next/static/')));
    assert.deepEqual(results.modelAttempts,[]);
    assert.deepEqual(results.pageErrors,[]);
} catch(e){results.error=String(e);throw e;}
finally {
    await writeFile(resolve(out,'browser-result.json'),JSON.stringify(results,null,2));
    await browser.close();
}
