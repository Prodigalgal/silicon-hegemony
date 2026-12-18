// Production Chromium smoke: first genuinely depleted city economy tick and its local WebGL notice.
import assert from 'node:assert/strict';
import { mkdirSync, writeFileSync } from 'node:fs';
import { resolve } from 'node:path';
import { chromium } from 'playwright';
import { buildProceduralCampaignGameState } from '@silicon-hegemony/core/game/campaignMap/campaignGameInitializer.js';
import { RealtimeSimulationEngine } from '@silicon-hegemony/core/engine/RealtimeSimulationEngine.js';
import { ECONOMY_TICK_MS } from '@silicon-hegemony/core/engine/realtime/realtimeConstants.js';
import { getSettlementCargoEndpoint } from '@silicon-hegemony/core/game/battlefield/logistics/settlementCargo.js';
import { buildSavePayload, buildSaveSummary } from '@silicon-hegemony/core/services/saveGameStorage.js';

const base=new URL(process.env.BASE_URL ?? 'http://127.0.0.1:5276/silicon-hegemony');
assert.equal(base.hostname,'127.0.0.1');
const out=resolve(process.env.SHORTAGE_ARTIFACT_DIR ?? '.codex/p10-civic-shortage');
mkdirSync(out,{recursive:true});
const scenario=new RealtimeSimulationEngine().initializeState(buildProceduralCampaignGameState([
    {name:'Haven',isHuman:true},{name:'Orchard',isHuman:false},
], {pixelSandbox:true,startingEra:'modern',frontierFounding:false,regionCount:48,
    archetype:'coastal_rim',mapSeed:'LEGACY-ROTATION-AUDIT'}));
const territoryId='sector_002';
const city=scenario.worldSites.byId['site:city:'+territoryId];
assert.equal(city.ownerFactionId,'faction_1');
const endpoint=getSettlementCargoEndpoint(scenario,territoryId);
endpoint.settlement.storage.food=0;
assert.ok(!scenario.worldEvents.some(event=>event.dedupeKey?.startsWith('resource_shortage:')));
const waitSimMs=Math.min(3500,ECONOMY_TICK_MS-100);
scenario.simulationTimeMs=scenario.realtime.lastEconomyTickMs+ECONOMY_TICK_MS-waitSimMs;
scenario.aiControls={worldAutonomyEnabled:false,localFactionPlannerEnabled:false,llmStrategyEnabled:false};
const payload=buildSavePayload({state:{game:{game:scenario}},language:'zh'});
const slot={id:'slot_1',name:'独立民用短缺验证',payload,payloadVersion:payload.payloadVersion,
    savedAt:payload.savedAt,summary:buildSaveSummary(payload.game)};
const browser=await chromium.launch({headless:true,
    executablePath:process.env.CHROME_PATH ?? 'C:/Program Files (x86)/Microsoft/Edge/Application/msedge.exe',
    args:['--enable-gpu','--use-angle=d3d11','--enable-webgl']});
const records=[];
try {
    const requested=(process.env.SHORTAGE_PROFILES??'normal,reduced,off').split(',');
    for (const profile of requested) {
        const quality=profile==='off'?'off':'high', reduce=profile==='reduced';
        const context=await browser.newContext({viewport:{width:1440,height:850},reducedMotion:reduce?'reduce':'no-preference'});
        try {
            await context.route('**/*',route=>{
                const url=new URL(route.request().url());
                if (url.origin!==base.origin || url.pathname.includes('/api/')) return route.abort('blockedbyclient');
                if (url.pathname==='/p10-shortage-fixture') return route.fulfill({contentType:'text/html',body:'<!doctype html>'});
                return route.continue();
            });
            const page=await context.newPage(), errors=[];
            page.on('pageerror',error=>errors.push(String(error)));
            await page.goto(new URL('/p10-shortage-fixture',base).href);
            await page.evaluate(async ({row,quality,reducedMotion})=>{
                localStorage.setItem('SILICON_HEGEMONY_LANGUAGE','zh');
                localStorage.setItem('SH_AX_PREFS_V1',JSON.stringify({civicFxQuality:quality,reducedMotion}));
                await new Promise((ready,error)=>{
                    const request=indexedDB.open('silicon-hegemony-saves',1);
                    request.onupgradeneeded=()=>request.result.createObjectStore('slots',{keyPath:'id'});
                    request.onerror=error;
                    request.onsuccess=()=>{
                        const tx=request.result.transaction('slots','readwrite');
                        tx.objectStore('slots').put(row);
                        tx.oncomplete=ready;
                        tx.onerror=error;
                    };
                });
            },{row:slot,quality,reducedMotion:reduce});
            await page.addInitScript(()=>{
                window.__siliconHegemonySuspendAiSchedulerForTest=true;
                Object.defineProperty(navigator,'hardwareConcurrency',{value:12,configurable:true});
            });
            await page.goto(base.href,{waitUntil:'domcontentloaded'});
            await page.getByTestId('load-operation-btn').click({timeout:45000});
            await page.getByTestId('save-slot-slot_1').getByRole('button',{name:/读取|载入|加载|Load/}).click();
            await page.getByTestId('paused-banner').waitFor();
            await page.waitForFunction(()=>typeof window.render_map_to_text==='function'
                && !!JSON.parse(window.render_map_to_text()).civicEventVfx,null,{timeout:30000});
            await page.waitForFunction(()=>typeof window.__siliconHegemonyMapSandboxTools?.focusPlane==='function');
            await page.evaluate(([x,y])=>{
                const map=window.__siliconHegemonyMapSandboxTools;
                map.focusPlane(x,y);

            },[city.planeX,city.planeY]);
            const prefs=await page.evaluate(()=>{
                const {civicFxQuality,reducedMotion}=document.documentElement.dataset;
                return {civicFxQuality,reducedMotion};
            });
            assert.deepEqual(prefs,{civicFxQuality:quality,reducedMotion:String(reduce)});
            const read=()=>page.evaluate(()=>{
                const data=JSON.parse(window.render_map_to_text());
                return {clock:data.actionClock, vfx:data.civicEventVfx,notice:document.querySelector('[data-testid=civic-event-status]')?.textContent};
            });
            const before=await read();
            const camera=await page.evaluate(territory=>({point:window.__siliconHegemonyMapSandboxTools.getRegionScreenPoint(territory),size:[innerWidth,innerHeight],zoom:JSON.parse(window.render_map_to_text()).zoomPercent}),territoryId);
            assert.ok(camera?.point?.visible!==false && camera.point.localX>0 && camera.point.localY>0,JSON.stringify(camera));
            console.log(profile,JSON.stringify({before,camera}));
            assert.equal(before.vfx.notice,null);
            await page.getByTestId('paused-banner').click();
            // Observe the entire first economy-tick window; no event is injected in the browser.
            await page.evaluate(()=>{
                window.__p10ShortageSamples=[];
                const start=performance.now();
                function sample() {
                    const map=JSON.parse(window.render_map_to_text());
                    const dom=document.querySelector('[data-testid=civic-event-status]');
                    const live=JSON.parse(window.render_game_to_text());
                    window.__p10ShortageSamples.push({clock:map.actionClock, worldTime:live.simulationTimeMs, vfx:map.civicEventVfx,
                        events:[...(live.latestEconomyEvents??[]),...(live.latestEvents??[])]
                            .filter(e=>e.category==='economy' && e.details?.resourceType==='food').map(e=>({id:e.id,timeMs:e.timeMs,ter:e.territoryIds,sev:e.severity,by:e.factionIds,dedupe:e.dedupeKey})),
                        notice:dom?.textContent??'', elapsed:Math.round(performance.now()-start)});
                    if(performance.now()-start<18000)setTimeout(sample,65);
                }
                sample();
            });
            let seen=null;
            if (profile!=='off') {
                const found=await page.waitForFunction(()=>window.__p10ShortageSamples.find(s=>s.vfx.markers.includes('civicShortage')
                    && s.notice.includes('粮食严重短缺')),null,{timeout:20000,polling:75}).catch(async error=>{
                    const samples=await page.evaluate(()=>window.__p10ShortageSamples);
                    console.error(profile,JSON.stringify({before,camera,end:samples.at(-1),notable:samples.filter(s=>s.vfx.notice||s.events.length).slice(0,4),errors}));
                    writeFileSync(resolve(out,profile+'-failure.json'),JSON.stringify(samples,null,2));
                    throw error;
                });
                seen=await found.jsonValue();
                assert.ok(seen.notice.includes(scenario.territories[territoryId].name));
                assert.equal(seen.vfx.notice,'civicShortage');
                await page.screenshot({path:resolve(out,profile+'.png'),timeout:15000});
            }
            await page.waitForFunction(()=>window.__p10ShortageSamples.at(-1)?.elapsed>=17900,null,{timeout:20000});
            const {record,end}=await page.evaluate(region=>{
                const samples=window.__p10ShortageSamples;
                return {end:samples.at(-1),record:{
                    n:samples.length,authority:samples.flatMap(s=>s.events).find(e=>e.ter?.includes(region)&&e.sev==='warning'),markers:samples.filter(s=>s.vfx.markers.includes('civicShortage')).length,
                    notices:samples.filter(s=>s.notice.includes('粮食严重短缺')).length,
                }};
            },territoryId);
            assert.ok(record.authority,JSON.stringify({before,end}));
            assert.ok(end.clock.steps>before.clock.steps,JSON.stringify({before,end}));
            assert.match(String(end.clock.source),/worker/i);
            assert.equal(end.vfx.notice,null);
            if(profile==='off') assert.deepEqual([record.markers,record.notices],[0,0]);
            assert.deepEqual(errors,[]);
            records.push({profile,prefs,territoryId,before,seen,end,...record,pageErrors:errors.length});
            writeFileSync(resolve(out,'evidence.json'),JSON.stringify({note:'Depleted civilian city on genuine production local Worker; no injected events',records},null,2));
            console.log(profile,JSON.stringify(records.at(-1)));
        } finally { await context.close(); }
    }
} finally { await browser.close(); }
