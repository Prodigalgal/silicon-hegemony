import assert from 'node:assert/strict';
import { existsSync, readdirSync } from 'node:fs';
import { mkdir, writeFile } from 'node:fs/promises';
import { resolve } from 'node:path';
import { RealtimeSimulationEngine } from '../../silicon-hegemony-core/src/engine/RealtimeSimulationEngine.js';
import { createInitialGameState } from '../../silicon-hegemony-core/src/game/utils.js';
import { ERA_IDS } from '../../silicon-hegemony-core/src/game/eraCatalog.js';
import { WORLD_SITE_KINDS as SITE } from '../../silicon-hegemony-core/src/game/sovereignty/worldSiteCatalog.js';
import { offsetInPlane, planeDistanceMetres } from '../../silicon-hegemony-core/src/game/battlefield/navigation/planarCourse.js';
import { CIVIC_UNIT_PRICE, previewCivicSite } from '../../silicon-hegemony-core/src/engine/realtime/civilSandboxPlacement.js';
import { BATTLEFIELD_ROLES as ROLE } from '../../silicon-hegemony-core/src/game/battlefield/battlefieldCatalog.js';
import { querySovereigntyAtPlane } from '../../silicon-hegemony-core/src/game/sovereignty/sovereigntyField.js';
import { buildSavePayload, buildSaveSummary } from '../../silicon-hegemony-core/src/services/saveGameStorage.js';

import { quoteCivicUnitPlacement } from '../../silicon-hegemony-core/src/engine/realtime/civicUnitPlacement.js';

const url = new URL(process.env.BASE_URL ?? 'http://127.0.0.1:5267/silicon-hegemony');
assert.ok(['127.0.0.1','localhost'].includes(url.hostname));
const out = resolve(process.argv[2] ?? '.codex/civic-placement-quotes-1217');
const FACTION='faction_1';
const state=new RealtimeSimulationEngine().initializeState(createInitialGameState(
    [{name:'Harbor',isHuman:true},{name:'Hill',isHuman:false}],{
        startMode:'PROCEDURAL_CAMPAIGN',mapSeed:'MOTOR-POOL-LOOP-01',archetype:'continental',
        regionCount:44,startingEra:ERA_IDS.MODERN,frontierFounding:true,pixelSandbox:true,
    }));
state.aiControls={worldAutonomyEnabled:false,localFactionPlannerEnabled:false,llmStrategyEnabled:false};
state.factions[FACTION].money=9600;
const city=Object.values(state.worldSites.byId).find(site=>site.kind===SITE.CITY&&site.ownerFactionId===FACTION);
const center=[city.planeX,city.planeY];
const stock=state.totalWarSandbox.settlements.byId[state.totalWarSandbox.settlements.byTerritoryId[city.regionId]].storage;
Object.assign(stock,{metal:150,industrial_materials:240,wood:240,fuel:40,stone:170,masonry:150});
const roleQuote=(role,p,count=2,spreadMetres=8)=>quoteCivicUnitPlacement(state,FACTION,p,{unitRole:role,count,spreadMetres});
const nearby=(radiusList, test, earlier=null)=>{
    for(const distance of radiusList) for(let index=0;index<32;index++) {
        const point=offsetInPlane(center,Math.PI*index/16,distance);
        if(earlier && planeDistanceMetres(point,earlier)<14)continue;
        if(test(point))return point;
    }
    return null;
};
const unitRadius=[44,35,27,21,16];
const medic=nearby(unitRadius,p=>roleQuote(ROLE.MEDIC,p).count===2);
const repair=nearby(unitRadius,p=>roleQuote(ROLE.REPAIR_TECHNICIAN,p).count===2,medic);
const facility=nearby([55,49,42,35,27,21],p=>querySovereigntyAtPlane(state,...p).ownerFactionId===FACTION
    && previewCivicSite(state,{buildingType:SITE.GRANARY,placementMode:'challenge'},FACTION,p).ok,repair);
assert.ok(medic&&repair&&facility,JSON.stringify({medic,repair,facility}));
function save(language) {
    const payload=buildSavePayload({state:{game:{game:state}},language});
    return {id:'slot_1',name:'Civic placement authority fixture',savedAt:payload.savedAt,summary:buildSaveSummary(payload.game),payloadVersion:payload.payloadVersion,payload};
}
const folders=['node_modules/playwright-core/.local-browsers','../silicon-hegemony/node_modules/playwright-core/.local-browsers'];
const chrome=process.env.CHROME_PATH??folders.filter(existsSync).flatMap(folder=>readdirSync(folder).map(dir=>
    resolve(folder,dir,dir.startsWith('chromium_headless_shell-')?'chrome-headless-shell-win64/chrome-headless-shell.exe':'chrome-win64/chrome.exe')))
    .find(existsSync);
if(!chrome) process.env.PLAYWRIGHT_BROWSERS_PATH='0';
const {chromium}=await import('playwright');
const browser=await chromium.launch({headless:true,...(chrome?{executablePath:chrome}:{}),
    args:['--enable-unsafe-swiftshader','--use-angle=swiftshader','--enable-webgl','--ignore-gpu-blocklist']});
await mkdir(out,{recursive:true});


const cases=[['zh',{width:1440,height:900},false],['en',{width:390,height:844},true]];
const evidence=[];
try {
    for(const [lang,viewport,mobile] of cases) {
        const context=await browser.newContext({viewport,hasTouch:mobile,serviceWorkers:'block',reducedMotion:'reduce'});
        const errors=[];
        const page=await context.newPage();
        const snap=name=>page.screenshot({path:resolve(out,lang+'-'+name+'.png')});
        try {
            await context.route('**/*',route=>{
                const destination=new URL(route.request().url());
                if(destination.origin!==url.origin || destination.pathname.includes('/api/'))return route.abort('blockedbyclient');
                if(destination.pathname==='/p7-placements-fixture')return route.fulfill({contentType:'text/html',body:'<!doctype html>'});
                return route.continue();
            });
            await context.routeWebSocket('**/*',socket=>socket.close());
            page.on('pageerror',error=>errors.push(String(error)));
            await page.goto(new URL('/p7-placements-fixture',url).href);
            await page.evaluate(async ({lang,slot})=>{
                localStorage.setItem('SILICON_HEGEMONY_LANGUAGE',lang);
                const open=indexedDB.open('silicon-hegemony-saves',1);
                open.onupgradeneeded=()=>open.result.createObjectStore('slots',{keyPath:'id'});
                const db=await new Promise((done,fail)=>{open.onsuccess=()=>done(open.result);open.onerror=()=>fail(open.error);});
                await new Promise((done,fail)=>{const tx=db.transaction('slots','readwrite');tx.objectStore('slots').put(slot);
                    tx.oncomplete=done;tx.onerror=()=>fail(tx.error);});db.close();
            },{lang,slot:save(lang)});
            await page.addInitScript(()=>{window.__siliconHegemonySuspendAiSchedulerForTest=true;});
            await page.goto(url.href);
            await page.getByTestId('load-operation-btn').click({timeout:45000});
            await page.getByTestId('save-slot-slot_1').getByRole('button',{name:/读取|载入|加载|Load/i}).click();
            await page.waitForFunction(()=>window.__siliconHegemonyMapSandboxTools?.read()?.localSimulation?.ready,null,{timeout:35000});
            if(await page.getByTestId('right-command-drawer').getAttribute('aria-hidden')==='false') await page.getByTestId('right-drawer-collapse-btn').click();
            await page.getByTestId('sandbox-toolbar-expand-btn').click();
            const toolbar=page.getByTestId('sandbox-toolbar');
            const clickElement=async el=>mobile?el.tap():el.click();
            await clickElement(toolbar.getByRole('button',{name:lang==='en'?'Paid civic':'计费民生',exact:true}));
            await clickElement(toolbar.getByTestId('sandbox-placement-continuous'));
            await clickElement(toolbar.locator('.game-sandbox-count-button[value="2"]'));
            const quoteText=toolbar.getByTestId('civic-placement-quote');
            const reopen=async()=>{
                if(mobile) await clickElement(toolbar.getByTestId('sandbox-civic-adjust'));
            };
            const expectArmedMap=async()=>{
                if(mobile) {
                    await page.getByTestId('sandbox-civic-compact').waitFor();
                    assert.ok(await toolbar.getAttribute('data-active-tool'));
                }
            };
            const receipt=()=>page.evaluate(()=>JSON.parse(window.render_game_to_text()).latestCivicSandboxToolOutcome);
            const treasury=()=>page.evaluate(id=>window.__siliconHegemonyMapSandboxTools.getFactionsSnapshot()[id].money,FACTION);
            const preview=()=>page.evaluate(()=>JSON.parse(window.render_map_to_text()).civicPlacementPreview);
            const clock=()=>page.evaluate(()=>JSON.parse(window.render_game_to_text()).simulationTimeMs);
            const closeReceiptNotice=async()=>{
                const notification=page.locator('.MuiSnackbar-root').getByRole('alert');
                const close=notification.getByRole('button',{name:'Close',exact:true});
                // A receipt can be dismissed normally. On the compact layout its toast occupies
                // the same top-left row as the clock until the player dismisses it.
                if(await close.isVisible()) await clickElement(close);
                await notification.waitFor({state:'hidden'});
            };
            const releaseCooldown=async()=>{
                await closeReceiptNotice();
                const start=await clock();
                await page.locator('button[value="1"]').first().click();
                await page.waitForFunction(start=>JSON.parse(window.render_game_to_text()).simulationTimeMs>=start+2050,start,{timeout:18000});
                await page.locator('button[value="pause"]').first().click();
                await page.getByTestId('paused-banner').waitFor();
            };
            const go=async(point,type)=>{
                await page.evaluate(([x,y])=>{
                    const map=window.__siliconHegemonyMapSandboxTools;
                    for(let i=0;i<6;i++) map.zoomByPercent(100);
                    map.focusPlane(x,y);
                },point);
                await page.waitForFunction(()=>JSON.parse(window.render_map_to_text()).zoomPercent>=2600,null,{timeout:16000});
                await page.waitForTimeout(650);
                const b=await page.locator('[data-testid="map-runtime-webgl3d"] canvas').first().boundingBox();
                const c={x:b.x+b.width/2,y:b.y+b.height/2};
                const hit=await page.evaluate(({x,y})=>{
                    const target=document.elementFromPoint(x,y);
                    return {canvas:Boolean(target?.closest('[data-testid="map-runtime-webgl3d"]')),target:target?.outerHTML.slice(0,150)};
                },c);
                assert.ok(hit.canvas,JSON.stringify(hit));
                if(type&&!mobile) {
                    await page.mouse.move(c.x-12,c.y-10);
                    await page.mouse.move(c.x,c.y);
                    await page.waitForFunction(kind=>JSON.parse(window.render_map_to_text()).civicPlacementPreview?.type===kind,type);
                }
                return c;
            };
            const choosePoint=(p)=>mobile?page.touchscreen.tap(p.x,p.y):page.mouse.click(p.x,p.y);
            const afterReceipt=async(action,ok,previous=null)=>{
                await page.waitForFunction(({action,ok,previous})=>{
                    const now=JSON.parse(window.render_game_to_text()).latestCivicSandboxToolOutcome;
                    return now?.action===action&&now.ok===ok&&JSON.stringify(now)!==previous;
                },{action,ok,previous:JSON.stringify(previous)},{timeout:12000});
                return receipt();
            };
            const roleUnits=code=>page.evaluate(({code,faction})=>{
                const sim=[...(window.__SILICON_HEGEMONY_BATTLEFIELD_SESSIONS__?.values()??[])].find(item=>item.isLocalWorkerReplica);
                const fidx=sim?.factionIdxById.get(faction);
                if(fidx==null) return [];
                return [...sim.aliveIndices.subarray(0,sim.aliveListLen)].flatMap(i=>sim.alive[i]&&sim.factionIdx[i]===fidx&&sim.role[i]===code
                    ? [{id:sim.unitUid?.[i]??i,x:sim.x[i],y:sim.y[i]}] : []);
            },{code,faction:FACTION});
            const roles=[];
            for(const [role,point] of [[ROLE.MEDIC,medic],[ROLE.REPAIR_TECHNICIAN,repair]]) {
                if(roles.length) await reopen();
                await clickElement(toolbar.getByTestId('sandbox-tool-unit:'+role));
                await expectArmedMap();
                const pos=await go(point,'place_unit');
                let shown=null;
                if(!mobile) {
                    await quoteText.and(toolbar.locator('[data-count="2"][data-valid="true"]')).waitFor();
                    shown=await preview();
                    assert.equal(shown.spots.length,2);
                    assert.equal(shown.cost,CIVIC_UNIT_PRICE[role]*2);
                    if(role===ROLE.MEDIC) await snap('exact-medic-quote');
                }
                const previous=await receipt();
                const previousUnits=new Set((await roleUnits(role)).map(unit=>unit.id));
                const before=await treasury();
                await choosePoint(pos);
                const placed=await afterReceipt('place_unit',true,previous);
                const spent=before-await treasury();
                assert.equal(placed.count,2);
                assert.equal(spent,placed.cost);
                assert.equal(spent,CIVIC_UNIT_PRICE[role]*placed.count);
                if(shown) assert.equal(shown.cost,placed.cost);
                let newUnits=[];
                for (let tries=0;tries<12 && newUnits.length<2;tries++) {
                    newUnits=(await roleUnits(role)).filter(unit=>!previousUnits.has(unit.id));
                    if(newUnits.length<2) await page.waitForTimeout(125);
                }
                assert.equal(newUnits.length,2,JSON.stringify(newUnits));
                if (shown) for (const point of shown.spots) {
                    assert.ok(newUnits.some(unit=>planeDistanceMetres([unit.x,unit.y],point)<.04));
                }
                // Simulation stays paused; a second real click must be rejected by the authority, not simply hidden by the UI.
                const after=await treasury();
                await choosePoint(pos);
                const denied=await afterReceipt('place_unit',false,placed);
                assert.equal(denied.cost,0);
                assert.equal(await treasury(),after);
                if(!mobile) await quoteText.and(toolbar.locator('[data-reason="cooldown"]')).waitFor();
                if(mobile) await page.locator('.MuiSnackbar-root').getByRole('alert').getByText('Placement is cooling down',{exact:true}).waitFor();
                roles.push({role,quantity:placed.count,paid:spent,workerUnitDelta:newUnits.length,matchingExactPreview:shown?true:null,cooldownRejected:true});
                await releaseCooldown();
            }
            await reopen();
            await clickElement(toolbar.getByRole('button',{name:lang==='en'?'Civic facilities':'民用设施',exact:true}));
            await clickElement(toolbar.getByTestId('sandbox-tool-site:'+SITE.GRANARY));
            await expectArmedMap();
            if(mobile) await snap('compact-granary-armed');
            const sitePoint=await go(facility,'place_site');
            let foundation=null;
            if(!mobile) {
                await quoteText.and(toolbar.locator('[data-valid="true"]')).waitFor();
                foundation=await preview();
                assert.ok(foundation.footprints.some(p=>p.length>=3));
                await snap('granary-foundation');
            }
            const existingSites=await page.evaluate(()=>Object.keys(window.__siliconHegemonyMapSandboxTools.getWorldSitesSnapshot()));
            const preFacility=await treasury();
            await choosePoint(sitePoint);
            const built=await afterReceipt('place_site',true);
            assert.equal(built.constructionStatus,'constructing');
            const fee=preFacility-await treasury();
            assert.equal(fee,built.cost);
            if(foundation)assert.equal(foundation.cost,fee);
            await page.waitForFunction(({kind,fid,existingSites})=>Object.values(window.__siliconHegemonyMapSandboxTools.getWorldSitesSnapshot())
                .some(item=>item.kind===kind&&item.ownerFactionId===fid&&item.status==='constructing'&&!existingSites.includes(item.id)),
                {kind:SITE.GRANARY,fid:FACTION,existingSites});
            const site=await page.evaluate(({kind,fid,existingSites})=>Object.values(window.__siliconHegemonyMapSandboxTools.getWorldSitesSnapshot())
                .find(item=>item.kind===kind&&item.ownerFactionId===fid&&item.status==='constructing'&&!existingSites.includes(item.id)),
                {kind:SITE.GRANARY,fid:FACTION,existingSites});
            assert.ok(site);
            if(foundation) assert.ok(planeDistanceMetres([site.planeX,site.planeY],foundation.anchor)<.02,
                JSON.stringify({shown:foundation.anchor,actual:[site.planeX,site.planeY]}));
            await releaseCooldown();
            const same=await go([site.planeX,site.planeY],'place_site');
            if(!mobile) await quoteText.and(toolbar.locator('[data-reason="construction_pending"],[data-reason="site_exists"]')).first().waitFor();
            const beforeAgain=await treasury();
            await choosePoint(same);
            const duplicate=await afterReceipt('place_site',false,built);
            assert.equal(duplicate.cost,0);
            assert.equal(await treasury(),beforeAgain);
            if(mobile) await page.locator('.MuiSnackbar-root').getByRole('alert')
                .getByText(/facility is still being built|matching facility is already here/i).waitFor();
            await snap('granary-duplicate-refused');
            assert.deepEqual(errors,[]);
            const worker=await page.evaluate(()=>window.__siliconHegemonyMapSandboxTools.read().actionClock.source);
            assert.equal(worker,'worker');
            evidence.push({lang,mobile,roles,granary:{fee,physicalFoundation:true,status:built.constructionStatus,duplicateRejected:true},
                worker,errors});
        } catch(error) {
            await snap('error').catch(()=>{});
            console.log({lang,quote:await page.getByTestId('civic-placement-quote').allTextContents().catch(()=>[]),
                diagnostic:await page.evaluate(()=>JSON.parse(window.render_game_to_text?.()??'{}').latestCivicSandboxToolOutcome).catch(()=>null)});
            throw error;
        } finally {await context.close();}
    }
    await writeFile(resolve(out,'civic-placement-quotes.json'),JSON.stringify(evidence,null,2));
    console.log(JSON.stringify(evidence,null,2));
} finally {await browser.close();}
