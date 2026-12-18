import assert from 'node:assert/strict';
import { existsSync, readdirSync } from 'node:fs';
import { mkdir, writeFile } from 'node:fs/promises';
import { resolve } from 'node:path';
import { RealtimeSimulationEngine } from '../../silicon-hegemony-core/src/engine/RealtimeSimulationEngine.js';
import { createInitialGameState } from '../../silicon-hegemony-core/src/game/utils.js';
import { ERA_IDS } from '../../silicon-hegemony-core/src/game/eraCatalog.js';
import { WORLD_SITE_KINDS as SITE } from '../../silicon-hegemony-core/src/game/sovereignty/worldSiteCatalog.js';
import { buildSavePayload, buildSaveSummary } from '../../silicon-hegemony-core/src/services/saveGameStorage.js';


const url = new URL(process.env.BASE_URL ?? 'http://127.0.0.1:5274/silicon-hegemony');
assert.ok(['127.0.0.1','localhost'].includes(url.hostname));
const out = resolve(process.argv[2] ?? '.codex/p10-map-visuals-1217');
const FACTION='faction_1';
const state=new RealtimeSimulationEngine().initializeState(createInitialGameState(
    [{name:'Harbor',isHuman:true},{name:'Hill',isHuman:false}],{
        startMode:'PROCEDURAL_CAMPAIGN',mapSeed:'MOTOR-POOL-LOOP-01',archetype:'continental',
        regionCount:44,startingEra:ERA_IDS.SILICON,frontierFounding:true,pixelSandbox:true,
    }));
state.aiControls={worldAutonomyEnabled:false,localFactionPlannerEnabled:false,llmStrategyEnabled:false};
state.factions[FACTION].money=9600;
state.factions[FACTION].technology.progressByTechnologyId.smart_grid=92;
const city=Object.values(state.worldSites.byId).find(site=>site.kind===SITE.CITY&&site.ownerFactionId===FACTION);
const stock=state.totalWarSandbox.settlements.byId[state.totalWarSandbox.settlements.byTerritoryId[city.regionId]].storage;
Object.assign(stock,{metal:150,industrial_materials:240,wood:240,fuel:40,stone:170,masonry:150});
function save(language) {
    const payload=buildSavePayload({state:{game:{game:state}},language});
    return {id:'slot_1',name:'Civic visual fixture',savedAt:payload.savedAt,summary:buildSaveSummary(payload.game),payloadVersion:payload.payloadVersion,payload};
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
    for(const [lang,viewport,mobile] of cases.filter(([lang])=>!process.env.P10_CASE || process.env.P10_CASE===lang)) {
        const context=await browser.newContext({viewport,hasTouch:mobile,serviceWorkers:'block',reducedMotion:mobile?'reduce':'no-preference'});
        const errors=[];
        const page=await context.newPage();
        const snap=name=>page.screenshot({path:resolve(out,lang+'-'+name+'.png')});
        try {
            await context.route('**/*',route=>{
                const destination=new URL(route.request().url());
                if(destination.origin!==url.origin || destination.pathname.includes('/api/'))return route.abort('blockedbyclient');
                if(destination.pathname==='/p10-visual-fixture')return route.fulfill({contentType:'text/html',body:'<!doctype html>'});
                return route.continue();
            });
            await context.routeWebSocket('**/*',socket=>socket.close());
            page.on('pageerror',error=>errors.push(String(error)));
            await page.goto(new URL('/p10-visual-fixture',url).href);
            await page.evaluate(async ({lang,slot})=>{
                localStorage.setItem('SILICON_HEGEMONY_LANGUAGE',lang);
                const open=indexedDB.open('silicon-hegemony-saves',1);
                open.onupgradeneeded=()=>open.result.createObjectStore('slots',{keyPath:'id'});
                const db=await new Promise((done,fail)=>{open.onsuccess=()=>done(open.result);open.onerror=()=>fail(open.error);});
                await new Promise((done,fail)=>{const tx=db.transaction('slots','readwrite');tx.objectStore('slots').put(slot);
                    tx.oncomplete=done;tx.onerror=()=>fail(tx.error);});db.close();
            },{lang,slot:save(lang)});
            await page.addInitScript(()=>{
                window.__siliconHegemonySuspendAiSchedulerForTest=true;
                window.__civicLensAnimations=[];
                document.addEventListener('animationstart',ev=>{
                    if(ev.target?.getAttribute('data-testid')==='civic-map-active-mode') {
                        window.__civicLensAnimations.push({mode:ev.target.dataset.mode,name:ev.animationName});
                    }
                });
            });
            await page.goto(url.href);
            await page.getByTestId('load-operation-btn').click({timeout:45000});
            await page.getByTestId('save-slot-slot_1').getByRole('button',{name:/读取|载入|加载|Load/i}).click();
            await page.waitForFunction(()=>window.__siliconHegemonyMapSandboxTools?.read()?.localSimulation?.ready,null,{timeout:35000});
            if(await page.getByTestId('right-command-drawer').getAttribute('aria-hidden')==='false') await page.getByTestId('right-drawer-collapse-btn').click();
            


            const click=loc=>mobile?loc.tap():loc.click();
            const controls=page.getByTestId('map-mode-controls');
            const label=controls.getByTestId('civic-map-active-mode');
            const read=()=>page.evaluate(()=>JSON.parse(window.render_map_to_text()));
            const prefs=()=>page.evaluate(()=>({os:matchMedia('(prefers-reduced-motion: reduce)').matches,
                game:document.documentElement.dataset.reducedMotion,fx:document.documentElement.dataset.civicFxQuality}));
            const animations=()=>page.evaluate(()=>window.__civicLensAnimations.length);
            const fxAnimation=()=>label.evaluate(el=>getComputedStyle(el,'::before').animationName);
            const report={};
            await page.getByTestId('paused-banner').waitFor();
            await page.waitForFunction(()=>JSON.parse(window.render_map_to_text()).civicMapPoliticalUniform===1);
            assert.equal(await label.getAttribute('data-mode'),'POLITICAL');
            await page.evaluate(([x,y])=>{
                const camera=window.__siliconHegemonyMapSandboxTools;
                camera.focusPlane(x,y);
                camera.zoomByPercent(80);
            },[city.planeX,city.planeY]);
            await page.waitForFunction(()=>JSON.parse(window.render_map_to_text()).civicMapCameraSettled===true,null,{timeout:15000});
            const region={x:Math.round(viewport.width/2)-70,y:Math.round(viewport.height/2)-54,width:140,height:108};
            const frame=()=>page.screenshot({clip:region});
            const compare=async(a,b)=>page.evaluate(async ({a,b})=>{
                const decode=async png=>createImageBitmap(new Blob([Uint8Array.from(atob(png),ch=>ch.charCodeAt(0))],{type:'image/png'}));
                const images=await Promise.all([decode(a),decode(b)]);
                const [first]=images;
                const canvas=new OffscreenCanvas(first.width,first.height), ctx=canvas.getContext('2d',{willReadFrequently:true});
                const pixels=images.map(image=>{ctx.drawImage(image,0,0);return ctx.getImageData(0,0,canvas.width,canvas.height).data;});
                let changed=0,overall=0;
                for(let i=0;i<pixels[0].length;i+=4) {
                    const delta=Math.abs(pixels[0][i]-pixels[1][i])+Math.abs(pixels[0][i+1]-pixels[1][i+1])+Math.abs(pixels[0][i+2]-pixels[1][i+2]);
                    if(delta>=12) changed++;
                    overall+=delta;
                }
                return {fraction:changed/(canvas.width*canvas.height), mean:overall/(canvas.width*canvas.height*3)};
            },{a:a.toString('base64'),b:b.toString('base64')});
            const before=await read(), political=await frame();
            await snap('01-political');
            const switchTo=async(mode, previous, expectedAnimation)=>{
                const index=await animations();
                const button=controls.locator('[data-civic-map-mode="'+mode+'"]');
                const name=await button.getAttribute('aria-label');
                assert.ok(name && !['supply','economic','political'].includes(name));
                await click(button);
                await page.waitForFunction(kind=>{
                    const v=JSON.parse(window.render_map_to_text());
                    return v.renderedCivicMapMode===kind && v.civicMapPoliticalUniform===0;
                },mode);
                await page.waitForFunction(version=>JSON.parse(window.render_map_to_text()).civicMapStateTextureVersion>version,
                    previous.civicMapStateTextureVersion);
                assert.equal(await button.getAttribute('aria-pressed'),'true');
                assert.equal(await label.getAttribute('data-mode'),mode);
                assert.match(await label.textContent(),new RegExp(name));
                if(expectedAnimation) {
                    await page.waitForFunction(({mode,index})=>window.__civicLensAnimations.slice(index)
                        .some(event=>event.mode===mode && /civicLensCue/i.test(event.name)),{mode,index});

                } else {
                    await page.waitForTimeout(350);
                    assert.equal(await animations(),index);
                    assert.equal(await fxAnimation(),'none');
                }
                await page.waitForTimeout(220);
                const state=await read();
                assert.equal(state.actionClock.steps,before.actionClock.steps);
                assert.equal(state.zoomPercent,before.zoomPercent);
                assert.ok(Math.abs(state.cameraPitchDeg-before.cameraPitchDeg)<1);
                assert.ok(Math.abs(state.cameraAzimuthDeg-before.cameraAzimuthDeg)<1);
                return state;
            };
            const setReduce=async enabled=>{
                await click(page.getByTestId('open-settings-btn'));
                const settings=page.getByTestId('settings-drawer');
                const reduce=settings.getByTestId('ax-reduced-motion-switch').getByRole('switch');
                assert.equal(await reduce.isChecked(),!enabled);
                await click(reduce);
                await page.waitForFunction(val=>document.documentElement.dataset.reducedMotion===String(val),enabled);
                await page.keyboard.press('Escape');
                await settings.waitFor({state:'hidden'});
            };
            assert.equal((await prefs()).os,mobile);
            const economicState=await switchTo('ECONOMIC',before,!mobile), economic=await frame();
            await snap('02-economic');
            const economicDelta=await compare(political,economic);
            assert.ok(economicDelta.fraction>.08 && economicDelta.mean>.6,JSON.stringify(economicDelta));
            if(!mobile) await setReduce(true);
            assert.equal((await prefs()).game,'true');
            const supplyState=await switchTo('SUPPLY',economicState,false), supply=await frame();
            const supplyDelta=await compare(economic,supply);
            assert.ok(supplyDelta.fraction>.04 && supplyDelta.mean>.35,JSON.stringify(supplyDelta));
            await snap('03-supply-static');
            report.lenses={politicalToEconomicPixels:economicDelta,supplyToEconomicPixels:supplyDelta,
                textureVersions:[before.civicMapStateTextureVersion,economicState.civicMapStateTextureVersion,supplyState.civicMapStateTextureVersion],
                animations:await animations(),clockSteps:before.actionClock.steps,zoom:before.zoomPercent,prefs:await prefs()};

            if(!mobile) {
                const beforeRestore=await animations();
                await setReduce(false);
                await page.waitForTimeout(290);
                assert.equal(await animations(),beforeRestore,'restoring motion must not replay an old lens cue');
            }
            console.log(lang,'lenses',JSON.stringify(report.lenses));
            const researchTab=page.getByTestId('faction-subtab-research');
            const tree=page.getByTestId('civilian-technology-tree');
            if(!await researchTab.isVisible()) await click(page.getByTestId('rail-tab-faction'));
            if(!await tree.isVisible()) await click(researchTab);
            await tree.waitFor({timeout:10000});
            await click(tree.getByTestId('civil-tech-smart_grid'));
            await click(tree.getByTestId('civil-tech-detail').getByRole('button',
                {name:lang==='en'?'Start research':'开始研究',exact:true}));
            await tree.getByTestId('civil-tech-progress').waitFor();
            const notice=page.locator('[data-testid="civic-event-status"][data-civic-kind="civicResearch"][data-civic-technology="smart_grid"]');
            assert.equal(await notice.isVisible(),false);
            if(await page.getByTestId('right-command-drawer').getAttribute('aria-hidden')==='false')
                await click(page.getByTestId('right-drawer-collapse-btn'));
            const toast=page.locator('.MuiSnackbar-root');
            const close=toast.getByRole('button',{name:'Close',exact:true});
            if(await close.isVisible()) {
                await (mobile?close.tap({timeout:950}):close.click({timeout:950})).catch(()=>{});
                await toast.waitFor({state:'hidden',timeout:6500});
            }
            await click(page.locator('button[value="1"]').first());
            await notice.waitFor({timeout:42000});
            const live=await read();
            assert.equal(live.actionClock.source,'worker');
            assert.ok(live.actionClock.steps>before.actionClock.steps);
            assert.match((await notice.textContent()).trim(),/Research|科研|研究|科技|电网/i);
            assert.equal(live.civicEventVfx.notice,'civicResearch');
            assert.equal((live.civicEventVfx.markers??[]).includes('civicResearch'),false);
            await snap('04-research-visual');
            await click(page.locator('button[value="pause"]').first());
            await page.getByTestId('paused-banner').waitFor();
            const pauseTime=await page.evaluate(()=>JSON.parse(window.render_game_to_text()).simulationTimeMs);
            await notice.waitFor({state:'hidden'});
            await click(page.locator('button[value="1"]').first());
            await page.waitForFunction(before=>JSON.parse(window.render_game_to_text()).simulationTimeMs>=before+1500,pauseTime);
            assert.equal(await notice.isVisible(),false);
            assert.deepEqual(errors,[]);
            report.research={event:live.civicEventVfx.notice,technology:'smart_grid',clock:live.actionClock,pauseTime,noReplay:true,motion:await prefs()};
            evidence.push({lang,mobile,report,errors});
        } catch(error) {
            await snap('error').catch(()=>{});
            console.log(JSON.stringify({lang,detail:await page.evaluate(()=>({
                mode:JSON.parse(window.render_map_to_text?.()??'{}').renderedCivicMapMode,
                label:document.querySelector('[data-testid="civic-map-active-mode"]')?.outerHTML,
                prefs:{motion:document.documentElement.dataset.reducedMotion,quality:document.documentElement.dataset.civicFxQuality},
                lensed:window.__civicLensAnimations,
                notice:document.querySelector('[data-testid="civic-event-status"]')?.outerHTML
            })).catch(()=>null)}));
            throw error;
        } finally {await context.close();}
    }
    const tag=process.env.P10_CASE?'-'+process.env.P10_CASE:'';
    await writeFile(resolve(out,'p10-map-visuals'+tag+'.json'),JSON.stringify(evidence,null,2));
    console.log(JSON.stringify(evidence,null,2));
} finally {await browser.close();}
