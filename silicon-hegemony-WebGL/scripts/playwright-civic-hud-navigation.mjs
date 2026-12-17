import assert from 'node:assert/strict';
import { existsSync, readdirSync } from 'node:fs';
import { mkdir, writeFile } from 'node:fs/promises';
import { resolve } from 'node:path';
import { RealtimeSimulationEngine } from '../../silicon-hegemony-core/src/engine/RealtimeSimulationEngine.js';
import { createInitialGameState } from '../../silicon-hegemony-core/src/game/utils.js';
import { ERA_IDS } from '../../silicon-hegemony-core/src/game/eraCatalog.js';
import { WORLD_SITE_KINDS as SITE } from '../../silicon-hegemony-core/src/game/sovereignty/worldSiteCatalog.js';
import { SOVEREIGNTY_W, SOVEREIGNTY_H, withSandboxTerrainEdits } from '../../silicon-hegemony-core/src/game/sovereignty/sovereigntyRaster.js';
import { BATTLEFIELD_ROLES as ROLE } from '../../silicon-hegemony-core/src/game/battlefield/battlefieldCatalog.js';
import { buildSavePayload, buildSaveSummary } from '../../silicon-hegemony-core/src/services/saveGameStorage.js';

const url = new URL(process.env.BASE_URL ?? 'http://127.0.0.1:5244/silicon-hegemony');
assert.ok(['127.0.0.1','localhost'].includes(url.hostname));
const out = resolve(process.argv[2] ?? '.codex/civic-hud-1217');
const FACTION = 'faction_1';
const PLANT = 'hud-power-fixture';
const state = new RealtimeSimulationEngine().initializeState(createInitialGameState(
    [{ name:'Harbor',isHuman:true },{ name:'Hill',isHuman:false }], {
        startMode:'PROCEDURAL_CAMPAIGN', mapSeed:'MOTOR-POOL-LOOP-01', archetype:'continental', regionCount:44,
        startingEra:ERA_IDS.MODERN, frontierFounding:true,pixelSandbox:true,
    }));
state.aiControls = { worldAutonomyEnabled:true, localFactionPlannerEnabled:false, llmStrategyEnabled:false };
const city=Object.values(state.worldSites.byId).find(site=>site.kind===SITE.CITY && site.ownerFactionId===FACTION);
const gx=Math.floor((city.planeX+.035)*SOVEREIGNTY_W)+6, gy=Math.floor(city.planeY*SOVEREIGNTY_H)+7;
const paint={};
for(let y=-7;y<=7;y++) for(let x=-12;x<=12;x++) paint[(gy+y)*SOVEREIGNTY_W+gx+x]={kind:'land',regionId:city.regionId};
state.campaignMap=withSandboxTerrainEdits(state.campaignMap,paint);
const point=(x,y)=>[(gx+x+.5)/SOVEREIGNTY_W,(gy+y+.5)/SOVEREIGNTY_H];
const [planeX,planeY]=point(4,-2);
state.worldSites.byId[PLANT]={ id:PLANT, name:'港湾发电站',enName:'Harbor station',kind:SITE.POWER_PLANT,ownerFactionId:FACTION,
    regionId:city.regionId,planeX,planeY,level:1,eraTier:3,hp:325,maxHp:325,status:'operational' };
state.worldSites.structureRevision = (state.worldSites.structureRevision ?? 0)+1;
function save(language) {
    const payload=buildSavePayload({state:{game:{game:state}},language});
    return {id:'slot_1',name:'Civic HUD fixture',savedAt:payload.savedAt,summary:buildSaveSummary(payload.game),payloadVersion:payload.payloadVersion,payload};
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
const records=[];
const cases=[{language:'zh',viewport:{width:1440,height:900},mobile:false},{language:'en',viewport:{width:390,height:844},mobile:true}];
try {
    for(const {language,viewport,mobile} of cases) {
        const context=await browser.newContext({viewport,hasTouch:mobile});
        const errors=[];
        try {
            await context.route('**/*',route=>{
                const request=new URL(route.request().url());
                if(request.origin!==url.origin) return route.abort('blockedbyclient');
                if(request.pathname==='/civic-hud-fixture-seed') return route.fulfill({contentType:'text/html',body:'<!doctype html>'});
                if(request.pathname.endsWith('/api/mp/status')) return route.fulfill({json:{ok:false}});
                if(request.pathname.endsWith('/api/llm/openai')) return route.fulfill({json:{data:[]}});
                return route.continue();
            });
            const page=await context.newPage();
            page.on('pageerror',err=>errors.push(String(err)));
            await page.goto(new URL('/civic-hud-fixture-seed',url).href);
            await page.evaluate(async ({language,slot})=>{
                localStorage.setItem('SILICON_HEGEMONY_LANGUAGE',language);
                const open=indexedDB.open('silicon-hegemony-saves',1);
                open.onupgradeneeded=()=>open.result.createObjectStore('slots',{keyPath:'id'});
                const db=await new Promise((done,fail)=>{open.onsuccess=()=>done(open.result);open.onerror=()=>fail(open.error);});
                await new Promise((done,fail)=>{
                    const tx=db.transaction('slots','readwrite');tx.objectStore('slots').put(slot);
                    tx.oncomplete=done;tx.onerror=()=>fail(tx.error);
                });db.close();
            },{language,slot:save(language)});
            await page.addInitScript(()=>{window.__siliconHegemonySuspendAiSchedulerForTest=true;});
            await page.goto(url.href,{waitUntil:'domcontentloaded'});
            await page.getByTestId('load-operation-btn').click({timeout:45000});
            await page.getByTestId('save-slot-slot_1').getByRole('button',{name:/读取|载入|加载|Load/i}).click();
            await page.waitForFunction(()=>window.__siliconHegemonyMapSandboxTools?.read()?.localSimulation?.ready,{},{timeout:35000});
            const drawer=page.getByTestId('right-command-drawer');
            await page.waitForFunction(mb=>document.querySelector('[data-testid="right-command-drawer"]')?.getAttribute('aria-hidden')===String(mb),mobile);
            const center=async()=>{
                const rect=await page.locator('[data-testid="map-runtime-webgl3d"] canvas').first().boundingBox();
                return {x:rect.x+rect.width/2,y:rect.y+rect.height/2};
            };
            const focus=async(pos)=>{
                await page.evaluate(([x,y])=>{
                    const map=window.__siliconHegemonyMapSandboxTools;
                    for(let i=0;i<5;i++) map.zoomByPercent(100);
                    map.focusPlane(x,y);
                },pos);
                await page.waitForFunction(()=>JSON.parse(window.render_map_to_text()).zoomPercent>=2000,null,{timeout:15000});
                await page.waitForTimeout(350);
            };
            const tap=(x,y)=>mobile?page.touchscreen.tap(x,y):page.mouse.click(x,y);
            const snap=(name)=>page.screenshot({path:resolve(out,language+'-'+name+'.png')});
            const site=page.getByTestId('site-detail-panel');
            const schedule=page.getByTestId('factory-dispatch');
            await focus([planeX,planeY]);
            const mapCenter=await center();
            for(const dy of [-12,0,-25,18,-48]) {
                if(await schedule.isVisible()) break;
                await tap(mapCenter.x,mapCenter.y+dy);
                await page.waitForTimeout(250);
            }
            await schedule.waitFor({timeout:9000});
            assert.equal(await site.getAttribute('data-site-id'),PLANT);
            assert.equal(await drawer.getAttribute('aria-hidden'),'true');
            await schedule.getByRole('button',{name:language==='en'?'Pause':'停产',exact:true}).click({timeout:8000});
            await page.waitForFunction(id=>window.__siliconHegemonyMapSandboxTools.getWorldSitesSnapshot()[id]?.civilDispatch?.mode==='paused',PLANT);
            const bounds=await site.evaluate(el=>({ width:el.clientWidth,scroll:el.scrollWidth,left:el.getBoundingClientRect().left,
                right:el.getBoundingClientRect().right,top:el.getBoundingClientRect().top }));
            assert.ok(bounds.left>=0&&bounds.right<=viewport.width&&bounds.top>=0&&bounds.scroll<=bounds.width+1,JSON.stringify(bounds));
            await snap('site');
            await site.getByTestId('site-inspect-town').click();
            assert.equal(await site.getAttribute('data-site-id'),city.id);
            const facilities=site.getByTestId('site-civic-facilities');
            await facilities.locator('summary').click();
            await facilities.getByTestId('site-drilldown-'+PLANT).click();
            assert.equal(await site.getAttribute('data-site-id'),PLANT);
            await site.getByTestId('site-settlement-stock').locator('summary').click();
            assert.equal(await site.getByTestId('site-settlement-stock').getAttribute('open'),'');
            await page.getByTestId('rail-tab-ai').click();
            await site.waitFor({state:'hidden'});
            const ai=page.getByTestId('ai-controls-summary');
            await ai.waitFor();
            await page.waitForFunction(()=>{
                const r=document.querySelector('[data-testid="right-command-drawer"]')?.getBoundingClientRect();
                const header=document.querySelector('[data-testid="top-command-bar"]')?.getBoundingClientRect();
                return r && header && r.right <= innerWidth && r.top >= header.bottom && r.left >= 0;
            });
            assert.deepEqual(await ai.locator('dd').allTextContents(),language==='en'?['On','Off','Off']:['开启','关闭','关闭']);
            await snap('ai');
            await ai.getByTestId('ai-controls-open-settings').click();
            await page.getByTestId('settings-drawer').waitFor();
            await page.keyboard.press('Escape');
            await page.getByTestId('settings-drawer').waitFor({state:'hidden'});
            await page.getByTestId('right-drawer-collapse-btn').click();
            await site.waitFor();
            await site.getByRole('button',{name:language==='en'?'Close':'关闭',exact:true}).click();
            await site.waitFor({state:'hidden'});

            await page.getByTestId('sandbox-toolbar-expand-btn').click();
            const toolbar=page.getByTestId('sandbox-toolbar');
            await toolbar.getByRole('button',{name:language==='en'?'Paid civic':'计费民生',exact:true}).click();
            const worker=toolbar.getByTestId('sandbox-tool-unit:'+ROLE.WORKER);
            await worker.click();
            const cancel=toolbar.getByTestId('sandbox-cancel-tool');
            await cancel.waitFor();
            const pp=point(-7,4);
            await focus(pp);
            const pick=await center();
            const balance=()=>page.evaluate(f=>window.__siliconHegemonyMapSandboxTools.getFactionsSnapshot()[f]?.money,FACTION);
            const before=await balance();
            if (mobile) await cancel.tap();
            else {
                await page.mouse.move(pick.x,pick.y);
                await page.mouse.down({button:'right'});
                await page.mouse.move(pick.x+45,pick.y+20,{steps:6});
                await page.mouse.up({button:'right'});
                assert.equal(await cancel.isVisible(),true);
                await page.mouse.click(pick.x,pick.y,{button:'right'});
            }
            await cancel.waitFor({state:'hidden'});
            assert.equal(await balance(),before);
            let applied;
            if (!mobile) {
                await worker.click();
                await focus(pp);
                const chosen=await center();
                await tap(chosen.x,chosen.y);
                await page.waitForFunction(({f,m})=>window.__siliconHegemonyMapSandboxTools.getFactionsSnapshot()[f]?.money===m-160,{f:FACTION,m:before},{timeout:12000});
                applied=before-await balance();
            }
            assert.deepEqual(errors,[]);
            records.push({language,viewport,mobile,directSite:true,isolatedFactoryPause:true,townDrilldown:true,
                noHorizontalOverflow:bounds.scroll<=bounds.width+1,settingsLink:true,aiStates:[true,false,false],cancelHadNoCharge:true,
                rightDragKeptTool:!mobile,paidPlacementCost:applied??null});
        } finally { await context.close(); }
        await writeFile(resolve(out,'browser-trace.json'),JSON.stringify(records,null,2));
        console.log(JSON.stringify(records.at(-1)));
    }
} finally { await browser.close(); }
