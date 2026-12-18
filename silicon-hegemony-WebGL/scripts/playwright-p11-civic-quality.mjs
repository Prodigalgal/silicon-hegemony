// Production QA. Real UI interactions and application WebGL context, no network or time injection.
import assert from 'node:assert/strict';
import {existsSync,readdirSync} from 'node:fs';
import {mkdir,writeFile} from 'node:fs/promises';
import {resolve} from 'node:path';
import {RealtimeSimulationEngine} from '@silicon-hegemony/core/engine/RealtimeSimulationEngine.js';
import {createInitialGameState} from '@silicon-hegemony/core/game/utils.js';
import {buildSavePayload,buildSaveSummary} from '@silicon-hegemony/core/services/saveGameStorage.js';
import {constructWorldSiteAtPoint} from '@silicon-hegemony/core/game/sovereignty/worldSites.js';
import {SANDTABLE_WORLD_W,SANDTABLE_WORLD_H} from '@silicon-hegemony/core/game/sovereignty/worldSiteCatalog.js';
import {offsetInPlane} from '@silicon-hegemony/core/game/battlefield/navigation/planarCourse.js';

const url=new URL(process.env.BASE_URL??'http://127.0.0.1:5278/silicon-hegemony');
assert.equal(url.hostname,'127.0.0.1');
const out=resolve(process.argv[2]??'.codex/p11-civic-quality-1217');
await mkdir(out,{recursive:true});
const state=new RealtimeSimulationEngine().initializeState(createInitialGameState([
    {name:'Haven',isHuman:true},{name:'Orchard',isHuman:false},
],{startMode:'PROCEDURAL_CAMPAIGN',mapSeed:'MOTOR-POOL-LOOP-01',archetype:'continental',regionCount:44,
    startingEra:'modern',frontierFounding:true,pixelSandbox:true}));
state.aiControls={worldAutonomyEnabled:false,localFactionPlannerEnabled:false,llmStrategyEnabled:false};
const city=Object.values(state.worldSites.byId).find(site=>site.kind==='city'&&site.ownerFactionId==='faction_1');
// The benchmark includes a lawful already-operating civilian factory, so the medium
// profile actually has a source. It is saved game data, not a mocked effect emitter.
let factory;
for(const dist of [24,31,40,55]){
    for(let step=0;step<24&&!factory;step++){
        const [planeX,planeY]=offsetInPlane([city.planeX,city.planeY],step*Math.PI/12,dist);
        const placed=constructWorldSiteAtPoint(state,{factionId:'faction_1',kind:'civilian_factory',planeX,planeY,
            chargeCost:false,immediateOperational:true,placement:{onlyNew:true,allowOccupyFarmland:false}});
        if(placed.ok)factory=placed.site;
    }
    if(factory)break;
}
assert.ok(factory?.status==='operational','Fixture must have a real, operating civilian factory');
if(process.env.P11_FIXTURE_ONLY==='1'){console.log(JSON.stringify({factory:factory.id,status:factory.status}));process.exit(0);}

const folders=['node_modules/playwright-core/.local-browsers','../silicon-hegemony/node_modules/playwright-core/.local-browsers'];
const chrome=process.env.CHROME_PATH??folders.filter(existsSync).flatMap(folder=>readdirSync(folder).map(dir=>
    resolve(folder,dir,dir.startsWith('chromium_headless_shell-')?'chrome-headless-shell-win64/chrome-headless-shell.exe':'chrome-win64/chrome.exe'))).find(existsSync);
if(!chrome)process.env.PLAYWRIGHT_BROWSERS_PATH='0';
const {chromium}=await import('playwright');
const isSwift=process.env.P11_SOFTWARE==='1';
const browser=await chromium.launch({headless:true,...(chrome?{executablePath:chrome}:{}),
    args:isSwift?['--enable-unsafe-swiftshader','--use-angle=swiftshader','--enable-webgl','--ignore-gpu-blocklist']
        :['--enable-gpu','--use-angle=d3d11','--enable-webgl','--ignore-gpu-blocklist']});
const results=[];
try {
    for(const [lang,viewport,mobile] of [['zh',{width:1440,height:900},false],['en',{width:390,height:844},true]]
        .filter(([lng])=>!process.env.P11_CASE||process.env.P11_CASE===lng)) {
        const context=await browser.newContext({viewport,hasTouch:mobile,reducedMotion:'no-preference',serviceWorkers:'block'});
        await context.route('**/*',route=>{
            const target=new URL(route.request().url());
            if(target.origin!==url.origin||target.pathname.includes('/api/'))return route.abort('blockedbyclient');
            if(target.pathname==='/p11-seed')return route.fulfill({contentType:'text/html',body:'<!doctype html>'});
            return route.continue();
        });
        await context.routeWebSocket('**/*',socket=>socket.close());
        const page=await context.newPage(), errors=[];
        page.on('pageerror',error=>errors.push(String(error)));
        const snap=name=>page.screenshot({path:resolve(out,lang+'-'+name+'.png')});
        try {
            await page.goto(new URL('/p11-seed',url).href);
            const payload=buildSavePayload({state:{game:{game:state}},language:lang});
            const slot={id:'slot_1',name:'Civic VFX benchmark fixture',savedAt:payload.savedAt,summary:buildSaveSummary(payload.game),
                payloadVersion:payload.payloadVersion,payload};
            await page.evaluate(async ({slot,lang})=>{
                localStorage.setItem('SILICON_HEGEMONY_LANGUAGE',lang);
                const db=await new Promise((done,fail)=>{
                    const open=indexedDB.open('silicon-hegemony-saves',1);
                    open.onupgradeneeded=()=>open.result.createObjectStore('slots',{keyPath:'id'});
                    open.onsuccess=()=>done(open.result);open.onerror=fail;
                });
                await new Promise((done,fail)=>{
                    const tx=db.transaction('slots','readwrite');tx.objectStore('slots').put(slot);
                    tx.oncomplete=done;tx.onerror=fail;
                });
                db.close();
            },{slot,lang});
            await page.addInitScript(()=>{
                window.__siliconHegemonySuspendAiSchedulerForTest=true;
                const contexts=new Set(), sources=new WeakSet(), programs=new WeakSet(), current=new WeakMap();
                const canvas=HTMLCanvasElement.prototype, proto=WebGL2RenderingContext.prototype;
                const get=canvas.getContext, source=proto.shaderSource, attach=proto.attachShader,
                    use=proto.useProgram, draw=proto.drawArrays;
                let sampling=null;
                canvas.getContext=function(kind,...args) {
                    const result=get.call(this,kind,...args);
                    if(result && (kind==='webgl2'||kind==='webgl'))contexts.add(result);
                    return result;
                };
                proto.shaderSource=function(shader,code) {
                    if(code.includes('texture2D(uMask, gl_PointCoord.xy)'))sources.add(shader);
                    return source.call(this,shader,code);
                };
                proto.attachShader=function(program,shader) {
                    if(sources.has(shader))programs.add(program);
                    return attach.call(this,program,shader);
                };
                proto.useProgram=function(program) {current.set(this,program);return use.call(this,program);};
                proto.drawArrays=function(kind,first,count) {
                    if(sampling && kind===this.POINTS && count>0 && programs.has(current.get(this))) {
                        sampling.draws++;sampling.maxPoints=Math.max(sampling.maxPoints,count);
                    }
                    return draw.call(this,kind,first,count);
                };
                window.__civicQualityBench={
                    device(){
                        const list=[...contexts];
                        return list.map(gl=>{
                            const debug=gl.getExtension('WEBGL_debug_renderer_info');
                            return {vendor:debug?gl.getParameter(debug.UNMASKED_VENDOR_WEBGL):gl.getParameter(gl.VENDOR),
                                renderer:debug?gl.getParameter(debug.UNMASKED_RENDERER_WEBGL):gl.getParameter(gl.RENDERER)};
                        });
                    },
                    start(){
                        const sample={start:performance.now(),last:null,times:[],draws:0,maxPoints:0};
                        sampling=sample;
                        const frame=t=>{
                            if(sampling!==sample)return;
                            if(sample.last!=null && t>sample.last)sample.times.push(t-sample.last);
                            sample.last=t;
                            requestAnimationFrame(frame);
                        };
                        requestAnimationFrame(frame);
                    },
                    end(){
                        const result=sampling;
                        const sorted=result.times.slice().sort((a,b)=>a-b);
                        const pct=p=>sorted[Math.max(0,Math.ceil(sorted.length*p)-1)]??null;
                        sampling=null;
                        return {elapsedMs:performance.now()-result.start,frames:sorted.length,p50Ms:pct(.5),p95Ms:pct(.95),
                            ambientDraws:result.draws,maxPoints:result.maxPoints};
                    },
                };
            });
            const read=()=>page.evaluate(()=>JSON.parse(window.render_map_to_text()));
            const click=loc=>mobile?loc.tap():loc.click();
            const device=()=>page.evaluate(()=>({gl:window.__civicQualityBench.device(),cores:navigator.hardwareConcurrency,
                coarse:matchMedia('(pointer: coarse)').matches,reduced:matchMedia('(prefers-reduced-motion: reduce)').matches}));
            const load=async()=>{
                await page.goto(url.href,{waitUntil:'domcontentloaded'});
                await page.getByTestId('load-operation-btn').waitFor({timeout:45000});
                await click(page.getByTestId('load-operation-btn'));
                await click(page.getByTestId('save-slot-slot_1').getByRole('button',{name:/读取|载入|加载|Load/i}));
                await page.waitForFunction(()=>window.__siliconHegemonyMapSandboxTools?.read()?.localSimulation?.ready,null,{timeout:48000});
                if(await page.getByTestId('right-command-drawer').getAttribute('aria-hidden')==='false')
                    await click(page.getByTestId('right-drawer-collapse-btn'));
                await page.getByTestId('paused-banner').waitFor();
                await page.evaluate(()=>{
                    const map=window.__siliconHegemonyMapSandboxTools;
                    for(let i=0;i<4;i++)map.zoomByPercent(100);
                });
                await page.waitForFunction(()=>JSON.parse(window.render_map_to_text()).civicMapCameraSettled===true,null,{timeout:20000});
                await page.evaluate(([x,y])=>window.__siliconHegemonyMapSandboxTools.focusPlane(x,y),[factory.planeX,factory.planeY]);
                await page.waitForFunction(({x,z})=>{
                    const value=JSON.parse(window.render_map_to_text());
                    return value.civicMapCameraSettled&&Math.hypot(value.civicMapCameraPan[0]/100-x,value.civicMapCameraPan[1]/100-z)<.1;
                },{x:(factory.planeX-.5)*SANDTABLE_WORLD_W,z:(factory.planeY-.5)*SANDTABLE_WORLD_H},{timeout:20000});
                assert.equal(await page.evaluate(id=>window.__siliconHegemonyMapSandboxTools.getWorldSitesSnapshot()[id]?.status,factory.id),'operational');
            };
            const rows=[];
            let browserDevice, expectedSaved=null, liveOffRelease=null;
            for(const requested of ['low','medium','high','off']) {
                await load();
                if(!browserDevice) {
                    browserDevice=await device();
                    console.log(lang,'actual WebGL:',JSON.stringify(browserDevice));
                }
                assert.ok(browserDevice.gl.length>0 && browserDevice.gl.some(gl=>gl.renderer));
                const constrained=browserDevice.coarse||browserDevice.cores<=4||browserDevice.reduced;
                const expected=requested==='off'?'off':constrained?'low':requested;
                await click(page.getByTestId('open-settings-btn'));
                const settings=page.getByTestId('settings-drawer');
                const select=settings.getByTestId('civic-effects-quality');
                const resolved=settings.getByTestId('civic-effects-effective');
                await select.waitFor();
                if(expectedSaved) assert.equal(await select.inputValue(),expectedSaved,'choice must be persisted between normal loads');
                await select.selectOption(requested);
                assert.equal(await select.inputValue(),requested);
                expectedSaved=requested;
                await page.waitForFunction(({requested,expected})=>{
                    const e=document.querySelector('[data-testid="civic-effects-effective"]');
                    return e?.dataset.requested===requested && e.dataset.effective===expected;
                },{requested,expected});
                const explanation=(await resolved.textContent()).trim();
                if(constrained && requested==='high')assert.match(explanation,/static cues|静态提示/i);
                if(requested==='high'||requested==='off')await snap(requested+'-settings');
                if(mobile) await click(settings.getByRole('button',{name:'Close',exact:true}).first());
                else await page.keyboard.press('Escape');
                await settings.waitFor({state:'hidden'});
                await click(page.locator('button[value="1"]').first());
                const ready=(await read()).actionClock;
                assert.equal(ready.source,'worker');
                await page.waitForFunction(s=>JSON.parse(window.render_map_to_text()).actionClock.steps>s,ready.steps);
                await page.waitForTimeout(850);
                const before=await read();
                assert.equal(before.civicFxStats.effective,expected);
                const lens=page.locator('[data-testid="map-runtime-webgl3d"] canvas').first();
                const b=await lens.boundingBox();
                const x=Math.round(b.x+b.width*.49), y=Math.round(b.y+b.height*.49), dx=mobile?28:34, dy=10;
                assert.ok(await page.evaluate(({x,y})=>Boolean(document.elementFromPoint(x,y)?.closest('[data-testid="map-runtime-webgl3d"]')),{x,y}));
                await page.evaluate(()=>window.__civicQualityBench.start());
                const zoomIn=page.getByTestId('camera-zoom-in');
                await click((await zoomIn.isEnabled())?zoomIn:page.getByTestId('camera-zoom-out'));
                if(mobile) {
                    const cdp=await context.newCDPSession(page);
                    await cdp.send('Input.dispatchTouchEvent',{type:'touchStart',touchPoints:[{x,y,id:1}]});
                    for(let i=1;i<=9;i++){
                        await cdp.send('Input.dispatchTouchEvent',{type:'touchMove',touchPoints:[{x:x+dx*i/9,y:y+dy*i/9,id:1}]});
                        await page.waitForTimeout(30);
                    }
                    await cdp.send('Input.dispatchTouchEvent',{type:'touchEnd',touchPoints:[]});
                    await cdp.detach();
                } else {
                    await page.mouse.move(x,y);
                    await page.mouse.down();
                    for(let i=1;i<=9;i++) {await page.mouse.move(x+dx*i/9,y+dy*i/9);await page.waitForTimeout(30);}
                    await page.mouse.up();
                }
                await page.waitForFunction(()=>JSON.parse(window.render_map_to_text()).civicMapCameraSettled===true,null,{timeout:15000});
                await page.waitForTimeout(1250);
                const frame=await page.evaluate(()=>window.__civicQualityBench.end()), after=await read();
                assert.ok(frame.frames>=6,JSON.stringify(frame));
                assert.ok(after.actionClock.steps>before.actionClock.steps);
                assert.notEqual(after.zoomPercent,before.zoomPercent);
                assert.notDeepEqual(after.civicMapCameraPan,before.civicMapCameraPan,'native drag must move the camera');
                assert.equal(after.civicFxStats.effective,expected);
                const budgets={off:[0,0,0],low:[2,0,0],medium:[4,24,16],high:[8,72,64]}[expected];
                assert.deepEqual([after.civicFxStats.markerLimit,after.civicFxStats.ambientPointLimit,after.civicFxStats.ambientTexturePx],budgets);
                assert.ok(frame.maxPoints<=budgets[1]);
                if(budgets[1]===0) {
                    assert.equal(frame.ambientDraws,0);
                    assert.equal(after.civicFxStats.ambientDrawnPoints,0);
                } else if(expected==='high') {
                    assert.ok(frame.ambientDraws>0 && frame.maxPoints>0,JSON.stringify(frame));
                }
                if(expected==='off'){
                    assert.equal(after.civicFxStats.markers+after.civicFxStats.trailDrawnSegments,0);
                    assert.equal(after.civicFxStats.markerResident,0);
                    assert.equal(after.civicFxStats.ambientTextureResidentPx,0);
                    assert.equal(after.civicFxStats.trailResidentVertices,0);
                }
                const row={requested,effective:expected,explanation,frame,gpu:after.civicFxStats,
                    workerSteps:after.actionClock.steps-before.actionClock.steps,
                    workerSeconds:after.actionClock.seconds-before.actionClock.seconds,
                    zoomDelta:after.zoomPercent-before.zoomPercent,
                    dragDelta:Math.hypot(after.civicMapCameraPan[0]-before.civicMapCameraPan[0],
                        after.civicMapCameraPan[1]-before.civicMapCameraPan[1])};
                console.log(lang,requested,JSON.stringify(row));
                rows.push(row);
                if(requested==='high') {
                    await click(page.getByTestId('open-settings-btn'));
                    await settings.getByTestId('civic-effects-quality').selectOption('off');
                    expectedSaved='off';
                    await page.waitForFunction(()=>{
                        const v=JSON.parse(window.render_map_to_text()).civicFxStats;
                        return v?.effective==='off' && v.ambientTextureResidentPx===0 && v.trailResidentVertices===0
                            && v.markerResident===0 && v.ambientDrawnPoints===0;
                    },null,{timeout:10000});
                    if(mobile) await click(settings.getByRole('button',{name:'Close',exact:true}).first());
                    else await page.keyboard.press('Escape');
                    await settings.waitFor({state:'hidden'});
                    await page.waitForFunction(before=>JSON.parse(window.render_map_to_text()).actionClock.steps>=before+12,
                        after.actionClock.steps,{timeout:12000});
                    const released=await read();
                    liveOffRelease={before:after.civicFxStats,after:released.civicFxStats,
                        workerStillActive:released.actionClock.steps>after.actionClock.steps};
                    assert.ok(liveOffRelease.workerStillActive);
                    console.log(lang,'live transition to off',JSON.stringify(liveOffRelease));
                    if(expected==='high')assert.ok(liveOffRelease.before.ambientTextureResidentPx>0);
                }
            }
            await load();
            await click(page.getByTestId('open-settings-btn'));
            assert.equal(await page.getByTestId('civic-effects-quality').inputValue(),'off');
            assert.deepEqual(errors,[]);
            const summary={lang,viewport,mobile,device:browserDevice,rows,liveOffRelease,persisted:'off',errors};
            await writeFile(resolve(out,'p11-civic-quality-case-'+lang+'.json'),JSON.stringify(summary,null,2));
            results.push(summary);
        } catch(error) {
            await snap('error').catch(()=>{});
            console.log(JSON.stringify({lang,error:String(error),state:await page.evaluate(()=>({
                renderer:window.__civicQualityBench?.device(),stats:JSON.parse(window.render_map_to_text?.()??'{}').civicFxStats,
                zoom:JSON.parse(window.render_map_to_text?.()??'{}').zoomPercent,
                pan:JSON.parse(window.render_map_to_text?.()??'{}').civicMapCameraPan,
                quality:document.querySelector('[data-testid="civic-effects-effective"]')?.outerHTML,
                display:document.documentElement.dataset.civicFxQuality,
            })).catch(()=>null)}));
            throw error;
        } finally {await context.close();}
    }
    const tag=process.env.P11_CASE?'-'+process.env.P11_CASE:'';
    await writeFile(resolve(out,'p11-civic-quality'+tag+'.json'),JSON.stringify(results,null,2));
    console.log(JSON.stringify(results,null,2));
} finally {await browser.close();}
