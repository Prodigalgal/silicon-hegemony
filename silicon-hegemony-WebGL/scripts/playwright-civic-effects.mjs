// Production Chromium smoke: isolated save and browser preferences, no external endpoints.
import assert from 'node:assert/strict';
import { existsSync, readdirSync } from 'node:fs';
import { resolve } from 'node:path';
import { RealtimeSimulationEngine } from '@silicon-hegemony/core/engine/RealtimeSimulationEngine.js';
import { createInitialGameState } from '@silicon-hegemony/core/game/utils.js';
import { buildSavePayload, buildSaveSummary } from '@silicon-hegemony/core/services/saveGameStorage.js';

const base = new URL(process.env.BASE_URL ?? 'http://127.0.0.1:5231/silicon-hegemony');
assert.ok(['127.0.0.1','localhost'].includes(base.hostname));
const folders=['node_modules/playwright-core/.local-browsers','../silicon-hegemony/node_modules/playwright-core/.local-browsers'];
const chrome=process.env.CHROME_PATH ?? folders.filter(existsSync).flatMap(folder=>readdirSync(folder).map(dir=>
    resolve(folder,dir,dir.startsWith('chromium_headless_shell-')?'chrome-headless-shell-win64/chrome-headless-shell.exe':'chrome-win64/chrome.exe'))).find(existsSync);
if(!chrome) process.env.PLAYWRIGHT_BROWSERS_PATH='0';
const { chromium }=await import('playwright');
const browser=await chromium.launch({headless:true,...(chrome?{executablePath:chrome}:{}),
    args:['--enable-unsafe-swiftshader','--use-angle=swiftshader','--enable-webgl','--ignore-gpu-blocklist']});
try {
    const context=await browser.newContext({viewport:{width:1440,height:850}});
    await context.route('**/*',route=>{
        const url=new URL(route.request().url());
        if(url.origin!==base.origin || url.pathname.includes('/api/')) return route.abort('blockedbyclient');
        if(url.pathname==='/civic-fx-seed') return route.fulfill({contentType:'text/html',body:'<!doctype html>'});
        return route.continue();
    });
    const state=new RealtimeSimulationEngine().initializeState(createInitialGameState([
        {name:'Haven',isHuman:true},{name:'Orchard',isHuman:false},
    ],{startMode:'PROCEDURAL_CAMPAIGN',mapSeed:'MOTOR-POOL-LOOP-01',archetype:'continental',regionCount:44,
        startingEra:'modern',frontierFounding:true,pixelSandbox:true}));
    state.aiControls={worldAutonomyEnabled:false,localFactionPlannerEnabled:false,llmStrategyEnabled:false};
    const home=Object.values(state.worldSites.byId).find(site=>site.kind==='city'&&site.ownerFactionId==='faction_1');
    const payload=buildSavePayload({state:{game:{game:state}},language:'zh'});
    const slot={id:'slot_1',name:'民用特效验收',payload,payloadVersion:payload.payloadVersion,
        savedAt:payload.savedAt,summary:buildSaveSummary(payload.game)};
    const page=await context.newPage(), errors=[];
    page.on('pageerror',error=>errors.push(String(error)));
    await page.goto(new URL('/civic-fx-seed',base).href);
    await page.evaluate(async row=>{
        localStorage.setItem('SILICON_HEGEMONY_LANGUAGE','zh');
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
    },slot);
    await page.addInitScript(()=>{
        window.__siliconHegemonySuspendAiSchedulerForTest=true;
        Object.defineProperty(navigator,'hardwareConcurrency',{value:12,configurable:true});
        const attrs=WebGL2RenderingContext.prototype, shaders=new WeakSet(), programs=new WeakSet(), current=new WeakMap();
        window.__civicAmbientDraws={samples:0,peak:0,shaders:0};
        const shaderSource=attrs.shaderSource,attachShader=attrs.attachShader,useProgram=attrs.useProgram,drawArrays=attrs.drawArrays;
        attrs.shaderSource=function(shader,source){
            if(source.includes('texture2D(uMask, gl_PointCoord.xy)')) {shaders.add(shader);window.__civicAmbientDraws.shaders++;}
            return shaderSource.call(this,shader,source);
        };
        attrs.attachShader=function(program,shader){
            if(shaders.has(shader)) programs.add(program);
            return attachShader.call(this,program,shader);
        };
        attrs.useProgram=function(program){
            current.set(this,program);
            return useProgram.call(this,program);
        };
        attrs.drawArrays=function(mode,first,count){
            if(mode===this.POINTS && count>0 && programs.has(current.get(this))){
                const data=window.__civicAmbientDraws;
                data.samples++;
                data.peak=Math.max(data.peak,count);
            }
            return drawArrays.call(this,mode,first,count);
        };
    });
    const load=async()=>{
        await page.goto(base.href,{waitUntil:'domcontentloaded'});
        await page.getByTestId('load-operation-btn').click({timeout:45000});
        await page.getByTestId('save-slot-slot_1').getByRole('button',{name:/读取|载入|加载|Load/}).click();
        await page.getByTestId('paused-banner').waitFor();
        await page.getByTestId('open-settings-btn').click({timeout:30000});
        return page.getByTestId('civic-effects-quality');
    };
    let select=await load();
    assert.equal(await select.inputValue(),'medium');
    await select.selectOption('high');
    await page.waitForFunction(()=>document.documentElement.dataset.civicFxQuality==='high');
    await page.keyboard.press('Escape');
    await page.waitForFunction(()=>typeof window.__siliconHegemonyMapSandboxTools?.focusPlane==='function',null,{timeout:30000});
    await page.evaluate(([x,y])=>window.__siliconHegemonyMapSandboxTools.focusPlane(x,y),[home.planeX,home.planeY]);
    await page.getByTestId('paused-banner').click();
    const canvas=await page.locator('canvas').evaluateAll(nodes=>nodes.map(n=>n.getBoundingClientRect().toJSON()).sort((a,b)=>b.width*b.height-a.width*a.height)[0]);
    await page.mouse.move(canvas.x+canvas.width/2,canvas.y+canvas.height/2);
    await page.evaluate(()=>{
        const map=window.__siliconHegemonyMapSandboxTools;
        map.zoomByPercent(100);
        map.zoomByPercent(100);
        map.zoomByPercent(100);
    });
    await page.waitForFunction(()=>window.__civicAmbientDraws.peak>0,null,{timeout:18000}).catch(async error=>{
        console.error('ambient WebGL smoke',await page.evaluate(()=>({
            draws:window.__civicAmbientDraws,quality:document.documentElement.dataset.civicFxQuality,
            reduced:document.documentElement.dataset.reducedMotion,cores:navigator.hardwareConcurrency,
            coarse:matchMedia('(pointer: coarse)').matches, state:window.__siliconHegemonyMapSandboxTools.read()?.actionClock,
        })),errors);
        throw error;
    });
    const ambientHigh=await page.evaluate(()=>window.__civicAmbientDraws.peak);
    assert.ok(ambientHigh>0 && ambientHigh<=72);
    await page.getByTestId('open-settings-btn').click();
    select=page.getByTestId('civic-effects-quality');
    for(const quality of ['high','low','off']) {
        await select.selectOption(quality);
        await page.waitForFunction(q=>document.documentElement.dataset.civicFxQuality===q,quality);
    }
    select=await load();
    assert.equal(await select.inputValue(),'off');
    assert.equal(await page.evaluate(()=>document.documentElement.dataset.civicFxQuality),'off');
    await page.keyboard.press('Escape');
    await page.waitForFunction(()=>Boolean(window.__siliconHegemonyMapSandboxTools?.read?.()?.actionClock),null,{timeout:30000});
    const read=()=>page.evaluate(()=>window.__siliconHegemonyMapSandboxTools.read().actionClock);
    const before=await read();
    await page.getByTestId('paused-banner').click();
    await page.waitForFunction(steps=>window.__siliconHegemonyMapSandboxTools.read().actionClock.steps>steps,before.steps,{timeout:15000});
    const after=await read();
    assert.equal(await page.evaluate(()=>window.__civicAmbientDraws.samples),0);
    assert.deepEqual(errors,[]);
    console.log(JSON.stringify({settings:['medium','high','low','off'], persisted:'off',source:after.source,
        simulationAdvanced:after.steps>before.steps,ambientHighGpuPoints:ambientHigh,ambientOffGpuDraws:0,pageErrors:errors.length}));
} finally {
    await browser.close();
}
