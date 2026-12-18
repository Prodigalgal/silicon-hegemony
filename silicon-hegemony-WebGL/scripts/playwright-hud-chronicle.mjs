import assert from 'node:assert/strict';
import { existsSync,readdirSync } from 'node:fs';
import { mkdir,writeFile } from 'node:fs/promises';
import { resolve } from 'node:path';
import { RealtimeSimulationEngine } from '../../silicon-hegemony-core/src/engine/RealtimeSimulationEngine.js';
import { queueWorldEvent } from '../../silicon-hegemony-core/src/engine/realtime/realtimeWorldEvents.js';
import { createInitialGameState } from '../../silicon-hegemony-core/src/game/utils.js';
import { ERA_IDS } from '../../silicon-hegemony-core/src/game/eraCatalog.js';
import { buildSavePayload,buildSaveSummary } from '../../silicon-hegemony-core/src/services/saveGameStorage.js';

const url=new URL(process.env.BASE_URL??'http://127.0.0.1:5251/silicon-hegemony');
assert.ok(['127.0.0.1','localhost'].includes(url.hostname));
const out=resolve(process.argv[2]??'.codex/hud-chronicle-1217');
const folders=['node_modules/playwright-core/.local-browsers','../silicon-hegemony/node_modules/playwright-core/.local-browsers'];
const chrome=process.env.CHROME_PATH??folders.filter(existsSync).flatMap(folder=>readdirSync(folder).map(dir=>
    resolve(folder,dir,dir.startsWith('chromium_headless_shell-')?'chrome-headless-shell-win64/chrome-headless-shell.exe':'chrome-win64/chrome.exe')))
    .find(existsSync);
if(!chrome) process.env.PLAYWRIGHT_BROWSERS_PATH='0';
const {chromium}=await import('playwright');
const browser=await chromium.launch({headless:true,...(chrome?{executablePath:chrome}:{}),
    args:['--enable-unsafe-swiftshader','--use-angle=swiftshader','--enable-webgl','--ignore-gpu-blocklist']});

function fixture(language) {
    const state=new RealtimeSimulationEngine().initializeState(createInitialGameState([{name:'Harbor',isHuman:true},{name:'Hill',isHuman:false}],{
        startMode:'PROCEDURAL_CAMPAIGN',mapSeed:'MOTOR-POOL-LOOP-01',archetype:'continental',regionCount:44,
        startingEra:ERA_IDS.MODERN,frontierFounding:true,pixelSandbox:true,
    }));
    state.aiControls={worldAutonomyEnabled:false,localFactionPlannerEnabled:false,llmStrategyEnabled:false};
    state.worldEvents=[];
    const en=language==='en';
    const titles=en?['Civil cargo delivered','Energy research completed','Trade income restored']
        :['民用物资已入库','能源科研已完成','贸易红利已恢复'];
    const descriptions=en?['The receiving warehouse booked the actual arrival.','The civilian grid can now receive spare power.','Existing relief and stock were not changed.']
        :['仓库只在货物真正抵达后入账。','民用电网现在可以接收余电。','现有救援与库存没有被改动。'];
    ['economy','technology','diplomacy'].forEach((category,i)=>{
        state.simulationTimeMs=1000+i*1000;
        queueWorldEvent(state,{category,title:titles[i],summary:descriptions[i],severity:'info'});
    });
    const payload=buildSavePayload({state:{game:{game:state}},language});
    return { titles,descriptions,slot:{id:'slot_1',name:'Civic chronicle fixture',savedAt:payload.savedAt,summary:buildSaveSummary(payload.game),
        payloadVersion:payload.payloadVersion,payload} };
}

await mkdir(out,{recursive:true});
const result=[];
try {
    for(const [language,viewport,touch] of [['zh',{width:1440,height:900},false],['en',{width:390,height:844},true]]) {
        const context=await browser.newContext({viewport,hasTouch:touch});
        try {
            await context.route('**/*',route=>{
                const request=new URL(route.request().url());
                if(request.origin!==url.origin)return route.abort('blockedbyclient');
                if(request.pathname==='/chronicle-fixture-seed')return route.fulfill({contentType:'text/html',body:'<!doctype html>'});
                if(request.pathname.endsWith('/api/mp/status'))return route.fulfill({json:{ok:false}});
                if(request.pathname.endsWith('/api/llm/openai'))return route.fulfill({json:{data:[]}});
                return route.continue();
            });
            const page=await context.newPage(),errors=[];
            page.on('pageerror',error=>errors.push(String(error)));
            const f=fixture(language);
            await page.goto(new URL('/chronicle-fixture-seed',url).href);
            await page.evaluate(async({language,slot})=>{
                localStorage.setItem('SILICON_HEGEMONY_LANGUAGE',language);
                const request=indexedDB.open('silicon-hegemony-saves',1);
                request.onupgradeneeded=()=>request.result.createObjectStore('slots',{keyPath:'id'});
                const database=await new Promise((done,failed)=>{request.onsuccess=()=>done(request.result);request.onerror=()=>failed(request.error);});
                await new Promise((done,failed)=>{const tx=database.transaction('slots','readwrite');tx.objectStore('slots').put(slot);
                    tx.oncomplete=done;tx.onerror=()=>failed(tx.error);});
                database.close();
            },{language,slot:f.slot});
            await page.addInitScript(()=>{window.__siliconHegemonySuspendAiSchedulerForTest=true;});
            await page.goto(url.href,{waitUntil:'domcontentloaded'});
            await page.getByTestId('load-operation-btn').click({timeout:45000});
            await page.getByTestId('save-slot-slot_1').getByRole('button',{name:/读取|载入|加载|Load/}).click();
            await page.waitForFunction(()=>window.__siliconHegemonyMapSandboxTools?.read()?.localSimulation?.ready,undefined,{timeout:30000});
            const drawer=page.getByTestId('right-command-drawer');
            const railOverview=page.getByTestId('rail-tab-overview');
            if(await drawer.getAttribute('aria-hidden')==='true')await railOverview.click();
            await page.getByTestId('hud-jump-resources').click();
            await page.getByTestId('faction-subtab-resources').and(page.locator('[aria-selected="true"], [aria-pressed="true"]')).waitFor();
            await railOverview.click();
            await page.getByTestId('hud-jump-actions').click();
            await page.getByTestId('overview-subtab-ops').and(page.locator('[aria-selected="true"], [aria-pressed="true"]')).waitFor();
            await page.getByTestId('overview-subtab-situation').click();
            await page.getByTestId('hud-jump-chronicle').click();
            const panel=page.getByTestId('command-chronicle');
            const rows=panel.getByTestId('command-chronicle-rows').locator('li');
            await panel.getByText(f.titles[0],{exact:true}).waitFor();
            assert.equal(await rows.count(),3);
            assert.equal(await panel.getByText(f.descriptions[1],{exact:true}).isVisible(),false);
            await panel.getByTestId('chronicle-filter-research').click();
            assert.equal(await rows.count(),1);
            assert.equal(await rows.locator('.sh-mono').textContent(),'00:02');
            await rows.locator('summary').focus();
            await page.keyboard.press('Enter');
            await panel.getByText(f.descriptions[1],{exact:true}).waitFor();
            const panelWidth=await panel.evaluate(el=>({width:el.clientWidth,scroll:el.scrollWidth}));
            assert.ok(panelWidth.width>50 && panelWidth.scroll<=panelWidth.width+1);
            await page.screenshot({path:resolve(out,language+'-chronicle.png')});
            await page.getByTestId('right-drawer-collapse-btn').click();
            const camera=page.getByTestId('camera-and-map-controls');
            await camera.getByTestId('camera-zoom-in').waitFor();
            const before=parseInt(await camera.getByTestId('camera-zoom-percent').textContent(),10);
            if(touch)await camera.getByTestId('camera-zoom-in').tap();
            else await camera.getByTestId('camera-zoom-in').click();
            await page.waitForFunction(before=>parseInt(document.querySelector('[data-testid="camera-zoom-percent"]')?.textContent,10)>before,before);
            const layer=camera.getByTestId('toggle-territory-overlay');
            if(touch) {
                assert.equal(await layer.isVisible(),false);
                await camera.getByTestId('camera-layers-disclosure').tap();
            }
            const pressed=await layer.getAttribute('aria-pressed');
            await layer.click();
            assert.notEqual(await layer.getAttribute('aria-pressed'),pressed);
            const cameraBox=await camera.boundingBox();
            assert.ok(cameraBox.x>=0 && cameraBox.x+cameraBox.width<=viewport.width+1);
            assert.ok(cameraBox.height<=viewport.height*.12);
            const zoomTarget=await camera.getByTestId('camera-zoom-in').boundingBox();
            if(touch)assert.ok(zoomTarget.height>=44 && zoomTarget.width>=44);
            await page.screenshot({path:resolve(out,language+'-map-controls.png')});
            assert.deepEqual(errors,[]);
            result.push({language,viewport,touch,resourceShortcut:true,actionShortcut:true,initialLogRows:3,filteredRows:1,
                detailsOpenedWithKeyboard:true,logOverflow:false,cameraFits:true,zoomWorked:true,layerToggleWorked:true,
                cameraHeight:cameraBox.height,zoomTarget:[zoomTarget.width,zoomTarget.height],errors});
        } finally { await context.close(); }
    }
    await writeFile(resolve(out,'browser-trace.json'),JSON.stringify(result,null,2));
    console.log(JSON.stringify(result));
} finally { await browser.close(); }
