import assert from 'node:assert/strict';
import {existsSync,readdirSync} from 'node:fs';
import {mkdir,writeFile} from 'node:fs/promises';
import {resolve} from 'node:path';
import {buildSavePayload,buildSaveSummary} from '../../silicon-hegemony-core/src/services/saveGameStorage.js';
import {makeCivicFreightTrailFixture} from './fixtures/civic-freight-trail-fixture.mjs';

const base=new URL(process.env.BASE_URL??'http://127.0.0.1:5274/silicon-hegemony');
assert.equal(base.hostname,'127.0.0.1');
const path=resolve(process.argv[2]??'.codex/p10-map-visuals-1217');
await mkdir(path,{recursive:true});
const {state,convoyId,point,dispose}=makeCivicFreightTrailFixture();
const payload=buildSavePayload({state:{game:{game:state}},language:'zh'});
dispose();
const slot={id:'slot_1',name:'Civic freight visual fixture',savedAt:payload.savedAt,summary:buildSaveSummary(payload.game),
    payloadVersion:payload.payloadVersion,payload};
const roots=['node_modules/playwright-core/.local-browsers','../silicon-hegemony/node_modules/playwright-core/.local-browsers'];
const chrome=process.env.CHROME_PATH??roots.filter(existsSync).flatMap(folder=>readdirSync(folder).map(dir=>
    resolve(folder,dir,dir.startsWith('chromium_headless_shell-')?'chrome-headless-shell-win64/chrome-headless-shell.exe':'chrome-win64/chrome.exe'))).find(existsSync);
if(!chrome)process.env.PLAYWRIGHT_BROWSERS_PATH='0';
const {chromium}=await import('playwright');
const browser=await chromium.launch({headless:true,...(chrome?{executablePath:chrome}:{}),
    args:['--enable-unsafe-swiftshader','--use-angle=swiftshader','--enable-webgl','--ignore-gpu-blocklist']});
const context=await browser.newContext({viewport:{width:1440,height:900},reducedMotion:'no-preference'});
await context.route('**/*',route=>{
    const url=new URL(route.request().url());
    if(url.origin!==base.origin||url.pathname.includes('/api/'))return route.abort('blockedbyclient');
    if(url.pathname==='/p10-freight-trail-fixture')return route.fulfill({contentType:'text/html',body:'<!doctype html>'});
    return route.continue();
});
await context.routeWebSocket('**/*',socket=>socket.close());
const page=await context.newPage(), errors=[];
page.on('pageerror',e=>errors.push(String(e)));
const snap=name=>page.screenshot({path:resolve(path,'freight-'+name+'.png')});
try {
    await page.goto(new URL('/p10-freight-trail-fixture',base).href);
    await page.evaluate(async row=>{
        localStorage.setItem('SILICON_HEGEMONY_LANGUAGE','zh');
        const db=await new Promise((done,fail)=>{const r=indexedDB.open('silicon-hegemony-saves',1);
            r.onupgradeneeded=()=>r.result.createObjectStore('slots',{keyPath:'id'});
            r.onsuccess=()=>done(r.result);r.onerror=fail;});
        await new Promise((done,fail)=>{const tx=db.transaction('slots','readwrite');tx.objectStore('slots').put(row);
            tx.oncomplete=done;tx.onerror=fail;});
        db.close();
    },slot);
    await page.addInitScript(()=>{
        window.__siliconHegemonySuspendAiSchedulerForTest=true;
        const gl=WebGL2RenderingContext.prototype, shaders=new WeakSet(), programs=new WeakSet(), current=new WeakMap();
        const source=gl.shaderSource,attach=gl.attachShader,use=gl.useProgram,draw=gl.drawArrays;
        const stats=window.__civicTrailGpuDraw={count:0,vertices:0};
        gl.shaderSource=function(shader,code){
            if(code.includes('gl_FragColor=vec4(.45,.79,.87,vOpacity)'))shaders.add(shader);
            return source.call(this,shader,code);
        };
        gl.attachShader=function(program,shader){if(shaders.has(shader))programs.add(program);return attach.call(this,program,shader);};
        gl.useProgram=function(program){current.set(this,program);return use.call(this,program);};
        gl.drawArrays=function(kind,first,count){
            if(kind===this.LINES&&count>0&&programs.has(current.get(this))) {stats.count++;stats.vertices=Math.max(stats.vertices,count);}
            return draw.call(this,kind,first,count);
        };
    });
    await page.goto(base.href,{waitUntil:'domcontentloaded'});
    await page.getByTestId('load-operation-btn').click({timeout:45000});
    await page.getByTestId('save-slot-slot_1').getByRole('button',{name:/读取|载入|加载|Load/i}).click();
    await page.waitForFunction(()=>window.__siliconHegemonyMapSandboxTools?.read()?.localSimulation?.ready,null,{timeout:45000});
    if(await page.getByTestId('right-command-drawer').getAttribute('aria-hidden')==='false') {
        await page.getByTestId('right-drawer-collapse-btn').click();
    }
    const setup=await page.evaluate(()=>({cpu:navigator.hardwareConcurrency,coarse:matchMedia('(pointer: coarse)').matches,
        reduced:document.documentElement.dataset.reducedMotion}));
    if(setup.cpu<=4) throw new Error(JSON.stringify({reason:'Test host automatically constrained',setup}));
    await page.evaluate(([x,y])=>{
        const map=window.__siliconHegemonyMapSandboxTools;
        map.zoomByPercent(100);map.zoomByPercent(100);map.focusPlane(x,y);
    },point);
    await page.waitForTimeout(850);
    const read=()=>page.evaluate(()=>JSON.parse(window.render_map_to_text()));
    assert.equal((await read()).civicFreightTrail?.segments??0,0);
    const clock=()=>page.evaluate(()=>JSON.parse(window.render_game_to_text()).simulationTimeMs);
    const atStart=await clock();
    await page.locator('button[value="1"]').first().click();
    await page.waitForFunction(()=>{
        const report=JSON.parse(window.render_map_to_text()).civicFreightTrail;
        return report?.segments>0 && report.drawnSegments>0 && window.__civicTrailGpuDraw.count>0;
    },null,{timeout:24000});
    const motion=(await read()).civicFreightTrail;
    const gpu=await page.evaluate(()=>window.__civicTrailGpuDraw);
    assert.ok(gpu.vertices>=2);
    assert.ok(motion.active && motion.roadVehicles>0);
    await snap('01-moving');
    await page.locator('button[value="pause"]').first().click();
    await page.getByTestId('paused-banner').waitFor();
    await page.waitForTimeout(140);
    const paused=(await read()).civicFreightTrail;
    await page.waitForTimeout(660);
    assert.deepEqual((await read()).civicFreightTrail,paused);
    assert.ok(paused.segments>0 && paused.drawnSegments>0);
    await snap('02-paused');

    await page.getByTestId('open-settings-btn').click();
    const settings=page.getByTestId('settings-drawer');
    const motionToggle=settings.getByTestId('ax-reduced-motion-switch').getByRole('switch');
    await motionToggle.click();
    await page.waitForFunction(()=>document.documentElement.dataset.reducedMotion==='true');
    await page.keyboard.press('Escape');
    await settings.waitFor({state:'hidden'});
    await page.waitForFunction(()=>JSON.parse(window.render_map_to_text()).civicFreightTrail?.segments===0);
    assert.equal((await read()).civicFreightTrail.active,false);
    await snap('03-reduced');

    await page.getByTestId('open-settings-btn').click();
    await settings.getByTestId('civic-effects-quality').selectOption('off');
    await motionToggle.click();
    await page.waitForFunction(()=>document.documentElement.dataset.reducedMotion==='false'
        && document.documentElement.dataset.civicFxQuality==='off');
    await page.keyboard.press('Escape');
    await settings.waitFor({state:'hidden'});
    const beforeOff=await page.evaluate(()=>window.__civicTrailGpuDraw.count);
    await page.locator('button[value="1"]').first().click();
    const offStart=await clock();
    await page.waitForFunction(ms=>JSON.parse(window.render_game_to_text()).simulationTimeMs>=ms+1900,offStart,{timeout:10000});
    const off=(await read()).civicFreightTrail;
    assert.equal(off.segments,0);
    assert.equal(off.drawnSegments,0);
    assert.equal(off.active,false);
    assert.equal(await page.evaluate(()=>window.__civicTrailGpuDraw.count),beforeOff);
    const afterOff=await clock();
    assert.ok(afterOff>offStart && offStart>atStart);
    assert.deepEqual(errors,[]);
    const evidence={fixture:{convoyId,cargo:'7 food'},setup,motion,gpu,paused,reducedSegments:0,
        off:{...off,extraGpuDraws:0,simulationAdvancedMs:afterOff-offStart},errors};
    await writeFile(resolve(path,'p10-freight-trail.json'),JSON.stringify(evidence,null,2));
    console.log(JSON.stringify(evidence,null,2));
} catch(error) {
    await snap('error').catch(()=>{});
    console.log(JSON.stringify(await page.evaluate(()=>({gpu:window.__civicTrailGpuDraw,
        trail:JSON.parse(window.render_map_to_text?.()??'{}').civicFreightTrail,
        prefs:{r:document.documentElement.dataset.reducedMotion,q:document.documentElement.dataset.civicFxQuality}
    })).catch(()=>null)));
    throw error;
} finally {await browser.close();}
