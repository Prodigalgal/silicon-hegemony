import assert from 'node:assert/strict';
import { existsSync, readdirSync } from 'node:fs';
import { mkdir, writeFile } from 'node:fs/promises';
import { resolve } from 'node:path';
import { RealtimeSimulationEngine } from '../../silicon-hegemony-core/src/engine/RealtimeSimulationEngine.js';
import { createInitialGameState } from '../../silicon-hegemony-core/src/game/utils.js';
import { ERA_IDS } from '../../silicon-hegemony-core/src/game/eraCatalog.js';
import { WORLD_SITE_KINDS as SITE } from '../../silicon-hegemony-core/src/game/sovereignty/worldSiteCatalog.js';
import { SOVEREIGNTY_W, SOVEREIGNTY_H, withSandboxTerrainEdits } from '../../silicon-hegemony-core/src/game/sovereignty/sovereigntyRaster.js';
import { CIVIC_FACTORY_LINES } from '../../silicon-hegemony-core/src/game/civilFactoryDispatch.js';
import { advanceEconomySimulation } from '../../silicon-hegemony-core/src/game/economyResourceSystem.js';
import { buildSavePayload, buildSaveSummary } from '../../silicon-hegemony-core/src/services/saveGameStorage.js';

const url = new URL(process.env.BASE_URL ?? 'http://127.0.0.1:5261/silicon-hegemony');
assert.ok(['127.0.0.1','localhost'].includes(url.hostname));
const out = resolve(process.argv[2] ?? '.codex/p1-civic-economy-1217');
const FACTION = 'faction_1';
const PLANT = 'economy-power_plant';
const state = new RealtimeSimulationEngine().initializeState(createInitialGameState(
    [{ name:'Harbor',isHuman:true },{ name:'Hill',isHuman:false }], {
        startMode:'PROCEDURAL_CAMPAIGN', mapSeed:'MOTOR-POOL-LOOP-01', archetype:'continental', regionCount:44,
        startingEra:ERA_IDS.SILICON, frontierFounding:true,pixelSandbox:true,
    }));
state.aiControls = { worldAutonomyEnabled:true, localFactionPlannerEnabled:false, llmStrategyEnabled:false };
const city=Object.values(state.worldSites.byId).find(site=>site.kind===SITE.CITY && site.ownerFactionId===FACTION);
const gx=Math.floor((city.planeX+.035)*SOVEREIGNTY_W)+6, gy=Math.floor(city.planeY*SOVEREIGNTY_H)+7;
const paint={};
for(let y=-7;y<=7;y++) for(let x=-12;x<=12;x++) paint[(gy+y)*SOVEREIGNTY_W+gx+x]={kind:'land',regionId:city.regionId};
state.campaignMap=withSandboxTerrainEdits(state.campaignMap,paint);
const point=(x,y)=>[(gx+x+.5)/SOVEREIGNTY_W,(gy+y+.5)/SOVEREIGNTY_H];
const [planeX,planeY]=point(4,-2);
const kinds=Object.keys(CIVIC_FACTORY_LINES);
for (const [i,kind] of kinds.entries()) {
    const [x,y]=kind===SITE.POWER_PLANT?[planeX,planeY]:point(i-6,-2+(i%3)*2);
    const id='economy-'+kind;
    state.worldSites.byId[id]={ id, name:'Fixture '+kind,enName:'Fixture '+kind,kind,ownerFactionId:FACTION,
        regionId:city.regionId,planeX:x,planeY:y,level:1,eraTier:4,hp:325,maxHp:325,status:'operational' };
}
const townId=state.totalWarSandbox.settlements.byTerritoryId[city.regionId];
const town=state.totalWarSandbox.settlements.byId[townId];
town.industry={...town.industry,chip:2,data:2};
town.storage={grain:5,logs:1,coal:0.85,fuel:0,metal:0,stone:20,power:0,industrial_materials:0,chips:0};
advanceEconomySimulation(state,{nowMs:20000});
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
                await page.waitForTimeout(600);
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
            const play = page.locator('button[value="pause"]').first();
            await play.click();
            await page.waitForFunction(() => JSON.parse(window.render_game_to_text()).isPaused);
            await schedule.getByRole('button',{name:language==='en'?'Pause':'停产',exact:true}).click({timeout:8000});
            await page.waitForFunction(id=>window.__siliconHegemonyMapSandboxTools.getWorldSitesSnapshot()[id]?.civilDispatch?.mode==='paused',PLANT);
            const bounds=await site.evaluate(el=>({ width:el.clientWidth,scroll:el.scrollWidth,left:el.getBoundingClientRect().left,
                right:el.getBoundingClientRect().right,top:el.getBoundingClientRect().top }));
            assert.ok(bounds.left>=0&&bounds.right<=viewport.width&&bounds.top>=0&&bounds.scroll<=bounds.width+1,JSON.stringify(bounds));

            await page.waitForFunction(() => document.querySelector('[data-testid="site-dispatch-output"]')
                ?.textContent.includes(document.querySelector('[data-testid="site-dispatch-output"]').textContent.includes('Last-cycle') ? 'before the latest' : '当前模式修改前'));
            await snap('power-station');
            const inspectTown = async () => {
                await site.getByTestId('site-inspect-town').click();
                assert.equal(await site.getAttribute('data-site-id'),city.id);
            };
            await inspectTown();
            const regional=site.getByTestId('regional-production-dispatch');
            await regional.locator('summary').click();
            for (const type of ['food_processing','medical_supply','power_grid','chip_fab']) {
                await regional.getByTestId('regional-plant-'+type).waitFor();
            }
            const pickFocus=regional.getByRole('button',{name:language==='en'?'Civilian relief':'民生保供',exact:true});
            if(mobile) await pickFocus.tap(); else await pickFocus.press('Space');
            const receipt=regional.getByRole('status');
            await page.waitForFunction(() => document.querySelector('[data-testid="regional-production-dispatch"] [role="status"]')?.textContent?.trim());
            assert.match(await receipt.textContent(), /updated|已更新/);
            assert.equal(await page.evaluate(() => JSON.parse(window.render_game_to_text()).isPaused), true);
            await regional.getByTestId('regional-focus-civilian_relief').and(regional.locator('[aria-pressed="true"]')).waitFor({timeout:8000});
            await snap('regional');
            const checked=[];
            for (const kind of kinds) {
                const id='economy-'+kind;
                const list=site.getByTestId('site-civic-facilities');
                await list.locator('summary').click();
                await list.getByTestId('site-drilldown-'+id).click();
                assert.equal(await site.getAttribute('data-site-id'),id);
                const actual=await schedule.getByTestId('site-dispatch-output').textContent();
                const warning=await schedule.locator('[data-testid^="civic-line-limits-"]').allTextContents();
                assert.equal(await schedule.getByRole('button').count(),3);
                if (kind!=='power_plant') {
                    await schedule.getByRole('button',{name:language==='en'?'Priority':'优先',exact:true}).click();
                    await page.waitForFunction(id=>window.__siliconHegemonyMapSandboxTools.getWorldSitesSnapshot()[id]?.civilDispatch?.mode==='priority',id);
                }
                const targets=await schedule.getByRole('button').evaluateAll(els=>els.map(el=>el.getBoundingClientRect().height));
                assert.ok(targets.every(h=>h >= (mobile?44:24)));
                checked.push({kind,actual,warning});
                await inspectTown();
            }
            assert.ok(checked.some(({warning})=>warning.some(v=>/投入短缺|Input shortfall/.test(v))),JSON.stringify(checked));
            assert.deepEqual(errors,[]);
            records.push({language,mobile,workerReady:true,regionalFocus:'civilian_relief',checked,pageErrors:errors});
        } finally { await context.close(); }
    }
    await writeFile(resolve(out,'p1-browser-report.json'),JSON.stringify(records,null,2));
    console.log(JSON.stringify(records,null,2));
} finally { await browser.close(); }
