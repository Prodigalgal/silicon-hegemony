// Local-only production playback: no hooks advance time or submit AI decisions.
import assert from 'node:assert/strict';
import {existsSync,readdirSync} from 'node:fs';
import {mkdir,writeFile} from 'node:fs/promises';
import {resolve} from 'node:path';
import {RealtimeSimulationEngine} from '../../silicon-hegemony-core/src/engine/RealtimeSimulationEngine.js';
import {buildProceduralCampaignGameState} from '../../silicon-hegemony-core/src/game/campaignMap/campaignGameInitializer.js';
import {getBattlefieldSimulation} from '../../silicon-hegemony-core/src/game/battlefield/battlefieldRegistry.js';
import {findContinuousLandPath} from '../../silicon-hegemony-core/src/game/battlefield/continuousPathfinding.js';
import {queueTransportVehicleBuild} from '../../silicon-hegemony-core/src/game/battlefield/transportFleet.js';
import {dispatchSettlementSupplyOrder} from '../../silicon-hegemony-core/src/game/battlefield/logistics/settlementSupplyOrders.js';
import {buildSavePayload,buildSaveSummary} from '../../silicon-hegemony-core/src/services/saveGameStorage.js';

const base=new URL(process.env.BASE_URL??'http://127.0.0.1:5263/silicon-hegemony');
assert.equal(base.hostname,'127.0.0.1');
const out=resolve(process.argv[2]??'.codex/p6-civic-reviews-1217'), fid='faction_1';
const engine=new RealtimeSimulationEngine();
const state=engine.initializeState(buildProceduralCampaignGameState([{name:'Orchard',isHuman:false},{name:'Haven',isHuman:true}],{
    pixelSandbox:true,startingEra:'silicon',frontierFounding:false,regionCount:48,archetype:'coastal_rim',mapSeed:'LEGACY-ROTATION-AUDIT',
}));
const sim=getBattlefieldSimulation(state.battlefieldSessionId);
state.aiControls={worldAutonomyEnabled:false,localFactionPlannerEnabled:true,llmStrategyEnabled:false};
state.factions[fid].money=2800;
const owned=Object.values(state.worldSites.byId).filter(s=>s.kind==='city'&&s.ownerFactionId===fid);
const reachable=(a,b)=>a!==b&&findContinuousLandPath(state.campaignMap,a.planeX,a.planeY,b.planeX,b.planeY,{maxExpansions:5000}).ok;
let trip;
for(const a of owned)for(const b of owned)for(const c of owned)if(!trip&&a!==c&&reachable(a,b)&&reachable(b,c))trip=[a,b,c];
assert.ok(trip);
const [origin,first,second]=trip;
const town=s=>state.totalWarSandbox.settlements.byId[state.totalWarSandbox.settlements.byTerritoryId[s.regionId]];
for(const site of owned){
    const s=town(site);
    Object.assign(s.storage,{food:240,grain:130,medicine:30,fuel:0,power:55,compute:0,chips:0,
        industrial_materials:90,wood:60,masonry:60,metal:60,coal:0});
}
town(origin).storage.fuel=30;
town(first).storage.food=22;
town(second).storage.food=0;
town(second).storage.grain=0;
town(second).storage.power=0;
town(second).storage.coal=1.7;
town(second).industry={...town(second).industry,data:6,chip:1,power:0};
state.worldSites.byId['fixture-unpowered-center']={...second,id:'fixture-unpowered-center',kind:'server_node',eraTier:4,level:3,hp:100,name:'Orchard Data'};
state.worldSites.byId['fixture-housing-ruin']={...first,id:'fixture-housing-ruin',kind:'residential_block',status:'ruined',hp:0,planeX:first.planeX+.003};
state.worldSites.structureRevision=(state.worldSites.structureRevision??0)+1;
const made=queueTransportVehicleBuild(sim,state,fid,'road',{immediate:true,chargeCost:false,count:2});
assert.ok(made.ok,made.error);
const road=dispatchSettlementSupplyOrder(sim,state,fid,{originTerritory:origin.regionId,targetTerritory:first.regionId,
    resource:'food',amount:9,transportMode:'road',keepReserve:true,civicFollowUp:{territoryId:second.regionId,amount:6}});
assert.ok(road.ok,road.error);
assert.equal(road.convoy.shipment.circuitNext?.targetTerritory,second.regionId);
assert.equal(town(second).storage.food,0);
const folders=['node_modules/playwright-core/.local-browsers','../silicon-hegemony/node_modules/playwright-core/.local-browsers'];
const chrome=process.env.CHROME_PATH??folders.filter(existsSync).flatMap(folder=>readdirSync(folder).map(dir=>
    resolve(folder,dir,dir.startsWith('chromium_headless_shell-')?'chrome-headless-shell-win64/chrome-headless-shell.exe':'chrome-win64/chrome.exe'))).find(existsSync);
if(!chrome)process.env.PLAYWRIGHT_BROWSERS_PATH='0';
const {chromium}=await import('playwright');
const browser=await chromium.launch({headless:true,...(chrome?{executablePath:chrome}:{}),
    args:process.env.P6_REAL_GPU==='1'?['--enable-gpu','--use-angle=d3d11']:['--enable-unsafe-swiftshader','--use-angle=swiftshader','--enable-webgl','--ignore-gpu-blocklist']});
await mkdir(out,{recursive:true});
const records=[];
const cases=[['zh',{width:1320,height:900},false],['en',{width:390,height:844},true]];
try {
    for(const [language,viewport,hasTouch] of cases) {
        const context=await browser.newContext({viewport,hasTouch,serviceWorkers:'block',reducedMotion:'reduce'});
        const errors=[];
        const blockedLive=[];
        const page=await context.newPage();
        let loaded=false;
        try {
            await context.route('**/*',route=>{
                const url=new URL(route.request().url());
                if(url.origin!==base.origin) return route.abort('blockedbyclient');
                if(url.pathname==='/p6-review-seed') return route.fulfill({contentType:'text/html',body:'<!doctype html>'});
                if(url.pathname.includes('/api/')){
                    if(loaded && /\/llm\//.test(url.pathname) && route.request().method()!=='GET') blockedLive.push(url.pathname);
                    return route.abort('blockedbyclient');
                }
                return route.continue();
            });
            await context.routeWebSocket('**/*',socket=>socket.close());
            page.on('pageerror',error=>errors.push(String(error)));
            await page.goto(new URL('/p6-review-seed',base).href);
            const payload=buildSavePayload({state:{game:{game:state}},language});
            const slot={id:'slot_1',name:'Civic review authority fixture',savedAt:payload.savedAt,summary:buildSaveSummary(payload.game),
                payloadVersion:payload.payloadVersion,payload};
            await page.evaluate(async ({slot,language})=>{
                localStorage.setItem('SILICON_HEGEMONY_LANGUAGE',language);
                const db=await new Promise((ok,err)=>{const q=indexedDB.open('silicon-hegemony-saves',1);
                    q.onupgradeneeded=()=>q.result.createObjectStore('slots',{keyPath:'id'});q.onsuccess=()=>ok(q.result);q.onerror=err;});
                await new Promise((ok,err)=>{const tx=db.transaction('slots','readwrite');tx.objectStore('slots').put(slot);
                    tx.oncomplete=ok;tx.onerror=err;});
                db.close();
            },{slot,language});
            await page.goto(base.href,{waitUntil:'domcontentloaded'});
            await page.getByTestId('load-operation-btn').click({timeout:45000});
            await page.getByTestId('save-slot-slot_1').getByRole('button',{name:/读取|载入|加载|Load/}).click();
            await page.waitForFunction(()=>window.__siliconHegemonyMapSandboxTools?.read?.()?.localSimulation?.ready===true,null,{timeout:35000});
            await page.getByTestId('rail-tab-ai').click();
            const sub=page.getByTestId('ai-subtab-civic');
            await sub.click();
            const review=page.getByTestId('local-civic-reviews');
            await review.getByTestId('local-civic-reviews-empty').waitFor();
            loaded=true;
            await page.getByRole('button',{name:'4x',exact:true}).click();
            await page.waitForFunction(()=>JSON.parse(window.render_game_to_text()).simulationSpeed===4,null,{timeout:12000});
            await review.locator('[data-kind="stockpile_target"][data-status="accepted"],[data-kind="restore_settlement"][data-status="accepted"]').first().waitFor({timeout:30000});
            await review.locator('[data-kind="research"][data-status="accepted"]').first().waitFor({timeout:45000});
            await page.locator('button[value="pause"]').first().click();
            const info=await review.getByTestId('civic-review-item').allTextContents();
            assert.ok(info.every(text=>text.includes('Orchard')));
            assert.ok(info.some(text=>/food|粮食|供给/i.test(text)),JSON.stringify(info));
            assert.ok(info.some(text=>/Smart Grid|城市服务|City Services|智能电网/i.test(text)),JSON.stringify(info));
            assert.deepEqual(errors,[]);
            assert.deepEqual(blockedLive,[]);
            const bounds=await review.evaluate(el=>({width:el.clientWidth,scroll:el.scrollWidth,left:el.getBoundingClientRect().left,right:el.getBoundingClientRect().right}));
            assert.ok(bounds.left>=0&&bounds.right<=viewport.width&&bounds.scroll<=bounds.width+2,JSON.stringify(bounds));
            const timing=await page.evaluate(()=>({ms:JSON.parse(window.render_game_to_text()).simulationTimeMs,
                worker:window.__siliconHegemonyMapSandboxTools.read().actionClock.source}));
            assert.equal(timing.worker,'worker');
            records.push({language,hasTouch,...timing,info,errors,blockedLive});
            await page.screenshot({path:resolve(out,language+'-civic-review.png')});
        } catch(error) {
            await page.screenshot({path:resolve(out,language+'-error.png')}).catch(()=>{});
            console.error(await page.getByTestId('local-civic-reviews').allTextContents().catch(()=>[]));
            console.error(await page.evaluate(()=>{
                const raw=JSON.parse(window.render_game_to_text?.()??'{}');
                return {time:raw.simulationTimeMs,speed:raw.simulationSpeed,paused:raw.isPaused,ai:raw.aiStates?.faction_1?.status,
                    decisions:(raw.latestAiDecisionRecords??[]).slice(0,8).map(({id,source,status,civicReview,acceptedCount,researchSelection})=>
                        ({id,source,status,civicReview,acceptedCount,researchSelection}))};
            }).catch(()=>null));
            throw error;
        } finally {await context.close();}
    }
    await writeFile(resolve(out,'p6-civic-review-browser.json'),JSON.stringify(records,null,2));
    console.log(JSON.stringify(records,null,2));
} finally { await browser.close(); }
